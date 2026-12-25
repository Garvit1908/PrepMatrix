const crypto = require("crypto");
const Repository = require("../models/repository.model");
const { fetchRepositorySnapshot } = require("./githubFetcher.service");
const { redactSecrets } = require("./secretRedactor.service");
const { chunkSourceFile, sha256 } = require("./codeChunker.service");
const {
    stageRepositoryChunks,
    activateStagedVersion,
    deleteStagedVersion,
    cleanupObsoleteRepositoryVectors
} = require("./vectorStore.service");

const inFlightJobs = new Set();

function readPreviousFilesMap(repo) {
    if (typeof repo.getIndexedFilesMap === "function") {
        return repo.getIndexedFilesMap();
    }
    const map = new Map();
    if (Array.isArray(repo.indexedFiles)) {
        for (const entry of repo.indexedFiles) {
            if (entry?.filePath) {
                map.set(entry.filePath, { ...entry });
            }
        }
    }
    return map;
}

/**
 * Safely indexes (or incrementally re-indexes) a GitHub repository.
 * - Uses subdocument array `indexedFiles` (safe for dotted paths in Mongoose).
 * - Never treats failed downloads or truncated/omitted files as deleted.
 * - Tracks exact per-file `chunkCount` and derives `totalChunkCount` by summing active files.
 * - Stages new Qdrant vectors FIRST, activates only after upsert succeeds, persists MongoDB
 *   metadata, and cleans up obsolete vectors last (never deletes valid vectors on failure!).
 *
 * Note: MongoDB and Qdrant do not share a distributed transaction; staged versioning +
 * rollback cleanup makes retries idempotent and preserves previously active searchable vectors.
 */
async function indexRepository(repositoryId, { force = false, deps = {} } = {}) {
    const repoKey = String(repositoryId);
    if (inFlightJobs.has(repoKey)) {
        return { skipped: true, reason: "Repository indexing is already in progress." };
    }

    inFlightJobs.add(repoKey);

    const RepoModel = deps.RepositoryModel || Repository;
    const fetchFn = deps.fetchRepositorySnapshot || fetchRepositorySnapshot;
    const stageFn = deps.stageRepositoryChunks || stageRepositoryChunks;
    const activateFn = deps.activateStagedVersion || activateStagedVersion;
    const deleteStagedFn = deps.deleteStagedVersion || deleteStagedVersion;
    const cleanupFn = deps.cleanupObsoleteRepositoryVectors || cleanupObsoleteRepositoryVectors;

    let repo = null;
    let stagedVersion = null;
    let stageActivated = false;

    try {
        repo = await RepoModel.findById(repositoryId);
        if (!repo) {
            return { skipped: true, reason: "Repository record not found." };
        }

        // Preserve previous authoritative state BEFORE overwriting status with "fetching"
        const previousStatus = repo.status;
        const previousSuccessfulCommitSha = repo.lastSuccessfulCommitSha || repo.latestCommitSha || "";
        const previousFilesMap = readPreviousFilesMap(repo);

        repo.status = "fetching";
        repo.lastAttemptedAt = new Date();
        repo.progressMessage = "Fetching repository metadata and source files from GitHub...";
        repo.processingErrors = [];
        await repo.save();

        const snapshot = await fetchFn({
            owner: repo.owner,
            name: repo.name
        });

        const snapshotCommitSha = snapshot.commitSha || snapshot.latestCommitSha || "";
        const failedSet = new Set(snapshot.failedFilePaths || []);
        const discoveredSet = new Set(
            Array.isArray(snapshot.discoveredFilePaths)
                ? snapshot.discoveredFilePaths
                : (snapshot.files || []).map((f) => f.filePath)
        );
        const omittedSet = new Set(snapshot.omittedFilePaths || []);
        const skippedSet = new Set(snapshot.skippedFilePaths || []);
        const treeTruncated = Boolean(snapshot.treeTruncated);

        repo.defaultBranch = snapshot.defaultBranch || repo.defaultBranch;
        repo.languages = Array.isArray(snapshot.languages) ? snapshot.languages : repo.languages;
        repo.treeTruncated = treeTruncated;
        repo.skippedFilesCount = snapshot.skippedFilesCount || 0;
        repo.latestSeenCommitSha = snapshotCommitSha;
        repo.latestCommitSha = snapshotCommitSha;

        // Same-commit short-circuit cache ONLY when prior indexing completed cleanly!
        if (
            !force &&
            snapshotCommitSha &&
            previousStatus === "completed" &&
            previousSuccessfulCommitSha === snapshotCommitSha &&
            previousFilesMap.size > 0 &&
            failedSet.size === 0 &&
            !treeTruncated
        ) {
            repo.status = "completed";
            repo.failedFilePaths = [];
            repo.progressMessage = "Repository is already up to date (commit unchanged).";
            repo.lastSuccessfulAt = repo.lastSuccessfulAt || new Date();
            repo.lastIndexedAt = new Date();
            await repo.save();
            return { skipped: false, unchanged: true, commitSha: snapshotCommitSha };
        }

        // Phase 2: Secret redaction & code-aware chunking
        repo.status = "chunking";
        repo.progressMessage = `Chunking ${snapshot.files.length} source files and redacting secrets...`;
        await repo.save();

        const nextVersion = `v-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
        const nextFilesMap = new Map();
        const replacedFilePaths = [];
        const newChunks = [];
        let totalRedactions = 0;
        const now = new Date();

        // 2a. Process successfully fetched files
        for (const file of snapshot.files) {
            const { redacted, redactionCount } = redactSecrets(file.content);
            totalRedactions += redactionCount;

            const currentFileHash = sha256(redacted);
            const prev = previousFilesMap.get(file.filePath);

            // Unchanged file with valid non-legacy chunk metadata — reuse existing Qdrant embeddings!
            if (
                !force &&
                prev &&
                !prev.legacy &&
                prev.contentHash === currentFileHash &&
                prev.chunkCount >= 0 &&
                (prev.chunkCount > 0 || file.content.trim().length === 0)
            ) {
                nextFilesMap.set(file.filePath, {
                    ...prev,
                    filePath: file.filePath,
                    contentHash: currentFileHash,
                    chunkCount: Number(prev.chunkCount) || 0,
                    commitSha: prev.commitSha || snapshotCommitSha,
                    indexVersion: prev.indexVersion || repo.activeIndexVersion || "",
                    lastIndexedAt: prev.lastIndexedAt || now
                });
                continue;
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
                commitSha: snapshotCommitSha
            });

            if (prev) {
                replacedFilePaths.push(file.filePath);
            }

            newChunks.push(...fileChunks);
            nextFilesMap.set(file.filePath, {
                filePath: file.filePath,
                contentHash: currentFileHash,
                chunkCount: fileChunks.length,
                commitSha: snapshotCommitSha,
                indexVersion: nextVersion,
                lastIndexedAt: now
            });
        }

        // 2b. Preserve previous metadata & vectors for ANY failed, omitted, or truncated-tree files
        const confirmedDeletedFilePaths = [];
        for (const [prevPath, prevEntry] of previousFilesMap.entries()) {
            if (nextFilesMap.has(prevPath)) continue;

            if (failedSet.has(prevPath)) {
                // Temporary download failure: KEEP old metadata & vectors!
                nextFilesMap.set(prevPath, prevEntry);
                continue;
            }

            if (treeTruncated || omittedSet.has(prevPath)) {
                // Truncated tree or omitted by configured file limits: NOT confirmed deleted!
                nextFilesMap.set(prevPath, prevEntry);
                continue;
            }

            if (!discoveredSet.has(prevPath) || skippedSet.has(prevPath)) {
                // Authoritatively confirmed absent from full tree or newly excluded by policy
                confirmedDeletedFilePaths.push(prevPath);
            }
        }

        // Phase 3: Stage replacement embeddings BEFORE activating or deleting anything
        repo.status = "embedding";
        repo.progressMessage =
            newChunks.length > 0
                ? `Staging embeddings for ${newChunks.length} changed/new code chunks...`
                : confirmedDeletedFilePaths.length > 0
                ? `Removing ${confirmedDeletedFilePaths.length} deleted file(s)...`
                : "Verifying repository state...";
        await repo.save();

        stagedVersion = nextVersion;
        const staged = await stageFn({
            userId: repo.userId,
            repositoryId: repo._id,
            indexVersion: nextVersion,
            chunks: newChunks
        });

        // Activate staged points before committing MongoDB metadata
        if (staged.stagedCount > 0) {
            await activateFn(repo.userId, repo._id, nextVersion, staged.stagedPointIds);
            stageActivated = true;
        }

        // Calculate exact repository counts strictly from active file subdocuments
        const nextIndexedFiles = Array.from(nextFilesMap.values());
        const exactTotalChunkCount = nextIndexedFiles.reduce(
            (sum, f) => sum + (Number(f.chunkCount) || 0),
            0
        );

        const isPartial = failedSet.size > 0 || treeTruncated;

        repo.indexedFiles = nextIndexedFiles;
        repo.indexedFileCount = nextIndexedFiles.length;
        repo.totalChunkCount = exactTotalChunkCount;
        repo.activeIndexVersion = staged.stagedCount > 0 ? nextVersion : repo.activeIndexVersion;
        repo.embeddingModel = staged.embeddingModel || repo.embeddingModel;
        repo.embeddingDimension = staged.embeddingDimension || repo.embeddingDimension;
        repo.redactedSecretsCount = totalRedactions;
        repo.failedFilePaths = Array.from(failedSet);
        repo.processingErrors = snapshot.errors || [];
        repo.lastIndexedAt = now;

        if (isPartial) {
            repo.status = "partial";
            repo.progressMessage =
                failedSet.size > 0
                    ? `Partially indexed ${snapshot.files.length} files (${failedSet.size} failed; previous vectors preserved).`
                    : `Partially indexed ${snapshot.files.length} files (repository tree was truncated).`;
        } else {
            repo.status = "completed";
            repo.lastSuccessfulCommitSha = snapshotCommitSha;
            repo.lastSuccessfulAt = now;
            repo.progressMessage =
                nextIndexedFiles.length === 0
                    ? "Indexed repository (no eligible source files found)."
                    : `Indexed ${nextIndexedFiles.length} files (${exactTotalChunkCount} total chunks).`;
        }

        await repo.save();

        // Phase 4: Clean up obsolete vectors ONLY after MongoDB metadata save succeeds
        let cleanupErrors = [];
        try {
            await cleanupFn({
                userId: repo.userId,
                repositoryId: repo._id,
                currentVersion: nextVersion,
                replacedFilePaths,
                confirmedDeletedFilePaths
            });
        } catch (cleanupErr) {
            cleanupErrors.push(`Vector cleanup deferred: ${cleanupErr.message}`);
            repo.processingErrors = [...(repo.processingErrors || []), ...cleanupErrors];
            await repo.save().catch(() => {});
        }

        return {
            skipped: false,
            unchanged: false,
            status: repo.status,
            indexedFiles: nextIndexedFiles.length,
            totalChunks: exactTotalChunkCount,
            upsertedChunks: staged.stagedCount,
            confirmedDeletedFiles: confirmedDeletedFilePaths.length,
            failedFiles: failedSet.size,
            redactedSecrets: totalRedactions,
            cleanupErrors
        };
    } catch (err) {
        // Roll back uncommitted staged vectors if activation/save failed (never touch old active vectors!)
        if (repo && stagedVersion && !stageActivated) {
            await deleteStagedFn(repo.userId, repo._id, stagedVersion).catch(() => {});
        }
        if (repo) {
            // Re-fetch authoritative counts untouched in DB (preserve previous completed/partial metadata)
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
