const Repository = require("../models/repository.model");
const { fetchRepositorySnapshot } = require("./githubFetcher.service");
const { redactSecrets } = require("./secretRedactor.service");
const { chunkSourceFile, sha256 } = require("./codeChunker.service");
const { upsertRepositoryChunks } = require("./vectorStore.service");

const inFlightJobs = new Set();

/**
 * Indexes (or incrementally re-indexes) a GitHub repository asynchronously.
 * Uses commit SHA caching and per-file SHA-256 content hashes to avoid re-embedding unchanged files.
 */
async function indexRepository(repositoryId, { force = false, deps = {} } = {}) {
    const repoKey = String(repositoryId);
    if (inFlightJobs.has(repoKey)) {
        return { skipped: true, reason: "Repository indexing is already in progress." };
    }

    inFlightJobs.add(repoKey);

    const RepoModel = deps.RepositoryModel || Repository;
    const fetchFn = deps.fetchRepositorySnapshot || fetchRepositorySnapshot;
    const upsertFn = deps.upsertRepositoryChunks || upsertRepositoryChunks;

    let repo;
    try {
        repo = await RepoModel.findById(repositoryId);
        if (!repo) {
            return { skipped: true, reason: "Repository record not found." };
        }

        // Phase 1: Fetching from GitHub REST API
        repo.status = "fetching";
        repo.progressMessage = "Fetching repository metadata and source files from GitHub...";
        repo.processingErrors = [];
        await repo.save();

        const snapshot = await fetchFn({
            owner: repo.owner,
            name: repo.name
        });

        repo.defaultBranch = snapshot.defaultBranch;
        repo.languages = snapshot.languages;
        repo.treeTruncated = Boolean(snapshot.treeTruncated);
        repo.skippedFilesCount = snapshot.skippedFilesCount || 0;

        // Commit SHA short-circuit cache for unchanged repositories
        if (
            !force &&
            snapshot.latestCommitSha &&
            repo.latestCommitSha === snapshot.latestCommitSha &&
            repo.totalChunkCount > 0 &&
            repo.status !== "failed"
        ) {
            repo.status = "completed";
            repo.progressMessage = "Repository is already up to date (commit unchanged).";
            repo.lastIndexedAt = new Date();
            await repo.save();
            return { skipped: false, unchanged: true, commitSha: snapshot.latestCommitSha };
        }

        // Phase 2: Secret redaction & code-aware chunking
        repo.status = "chunking";
        repo.progressMessage = `Chunking ${snapshot.files.length} source files and redacting secrets...`;
        await repo.save();

        const previousHashes =
            repo.fileHashes instanceof Map
                ? Object.fromEntries(repo.fileHashes.entries())
                : repo.fileHashes || {};

        const nextHashes = {};
        const changedFilePaths = [];
        const newChunks = [];
        let totalRedactions = 0;

        for (const file of snapshot.files) {
            const { redacted, redactionCount } = redactSecrets(file.content);
            totalRedactions += redactionCount;

            const currentFileHash = sha256(redacted);
            nextHashes[file.filePath] = currentFileHash;

            if (!force && previousHashes[file.filePath] === currentFileHash) {
                continue; // Unchanged file — reuse existing Qdrant embedding!
            }

            if (previousHashes[file.filePath] || force) {
                changedFilePaths.push(file.filePath);
            }

            const fileChunks = chunkSourceFile({
                content: redacted,
                filePath: file.filePath,
                userId: repo.userId,
                resumeId: repo.resumeId,
                repositoryId: repo._id,
                repositoryName: repo.name,
                repositoryOwner: repo.owner,
                projectName: repo.projectName || repo.name,
                commitSha: snapshot.latestCommitSha
            });

            newChunks.push(...fileChunks);
        }

        const removedFilePaths = Object.keys(previousHashes).filter((fp) => !(fp in nextHashes));

        // Phase 3: Batch embedding & Qdrant upsert
        repo.status = "embedding";
        repo.progressMessage =
            newChunks.length > 0
                ? `Generating embeddings for ${newChunks.length} changed/new code chunks...`
                : "Removing outdated chunks...";
        await repo.save();

        const upsertResult = await upsertFn({
            userId: repo.userId,
            repositoryId: repo._id,
            chunks: newChunks,
            removedFilePaths,
            changedFilePaths
        });

        repo.latestCommitSha = snapshot.latestCommitSha;
        repo.fileHashes = new Map(Object.entries(nextHashes));
        repo.indexedFileCount = snapshot.files.length;
        repo.redactedSecretsCount = totalRedactions;
        repo.processingErrors = snapshot.errors || [];
        repo.totalChunkCount =
            force || Object.keys(previousHashes).length === 0
                ? upsertResult.upsertedCount
                : Math.max(
                      (repo.totalChunkCount || 0) -
                          removedFilePaths.length +
                          upsertResult.upsertedCount,
                      upsertResult.upsertedCount
                  );

        repo.status = "completed";
        repo.progressMessage =
            snapshot.files.length === 0
                ? "Indexed repository (no eligible source files found)."
                : `Indexed ${snapshot.files.length} files (${newChunks.length} new/updated chunks).`;
        repo.lastIndexedAt = new Date();
        await repo.save();

        return {
            skipped: false,
            unchanged: false,
            indexedFiles: snapshot.files.length,
            upsertedChunks: upsertResult.upsertedCount,
            removedFiles: removedFilePaths.length,
            redactedSecrets: totalRedactions
        };
    } catch (err) {
        if (repo) {
            repo.status = "failed";
            repo.progressMessage = err.message || "Repository indexing failed.";
            repo.processingErrors = [...(repo.processingErrors || []), err.message];
            await repo.save().catch(() => {});
        }
        return { skipped: false, error: err.message };
    } finally {
        inFlightJobs.delete(repoKey);
    }
}

function enqueueRepositoryIndexing(repositoryId, options = {}) {
    setImmediate(() => {
        indexRepository(repositoryId, options).catch((err) => {
            console.error(`[RepoIndexer] Background job failed for ${repositoryId}:`, err.message);
        });
    });
}

module.exports = {
    indexRepository,
    enqueueRepositoryIndexing
};
