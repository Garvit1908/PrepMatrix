require("dotenv").config();
const crypto = require("crypto");
const { GoogleGenerativeAIEmbeddings } = require("@langchain/google-genai");
const { QdrantVectorStore } = require("@langchain/qdrant");
const { QdrantClient } = require("@qdrant/js-client-rest");
const { Document } = require("@langchain/core/documents");

const QDRANT_URL = process.env.QDRANT_URL || "http://localhost:6333";
const QDRANT_API_KEY = process.env.QDRANT_API_KEY;
const RESUME_COLLECTION = process.env.QDRANT_RESUME_COLLECTION || "prepmatrix_resumes";
const GITHUB_COLLECTION = process.env.QDRANT_GITHUB_COLLECTION || "prepmatrix_github_code";
const EMBEDDING_MODEL = process.env.GEMINI_EMBEDDING_MODEL || "gemini-embedding-001";
const EMBED_BATCH_SIZE = Math.min(Math.max(Number(process.env.EMBEDDING_BATCH_SIZE) || 12, 1), 50);
const EMBED_CONCURRENCY = Math.min(Math.max(Number(process.env.EMBEDDING_CONCURRENCY) || 2, 1), 5);

let cachedClient = null;
let cachedVectorSize = null;

function getQdrantClient() {
    if (!cachedClient) {
        cachedClient = new QdrantClient({
            url: QDRANT_URL,
            ...(QDRANT_API_KEY ? { apiKey: QDRANT_API_KEY } : {}),
            timeout: Number(process.env.QDRANT_TIMEOUT_MS) || 15000
        });
    }
    return cachedClient;
}

function getQdrantConfig(collectionName = RESUME_COLLECTION) {
    return {
        url: QDRANT_URL,
        ...(QDRANT_API_KEY ? { apiKey: QDRANT_API_KEY } : {}),
        collectionName
    };
}

function getEmbeddings() {
    return new GoogleGenerativeAIEmbeddings({
        apiKey: process.env.GEMINI_API_KEY,
        modelName: EMBEDDING_MODEL
    });
}

function makeDeterministicPointId(key) {
    const hash = crypto.createHash("sha256").update(String(key)).digest("hex").slice(0, 32);
    return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-${hash.slice(12, 16)}-${hash.slice(16, 20)}-${hash.slice(20, 32)}`;
}

async function withRetry(fn, retries = 3, baseDelayMs = 500) {
    let lastError;
    for (let attempt = 0; attempt <= retries; attempt += 1) {
        try {
            return await fn();
        } catch (err) {
            lastError = err;
            if (attempt === retries) throw err;
            const delay = Math.min(baseDelayMs * Math.pow(2, attempt), 6000);
            await new Promise((r) => setTimeout(r, delay));
        }
    }
    throw lastError;
}

/**
 * Ensures collection exists with the actual vector dimension returned by the configured embedding model.
 * Never hardcodes dimensions.
 */
async function ensureCollection(collectionName, embeddings, client = getQdrantClient()) {
    const existing = await client.getCollections();
    const exists = (existing?.collections || []).some((c) => c.name === collectionName);

    if (!exists) {
        if (!cachedVectorSize) {
            const sampleVec = await withRetry(() => embeddings.embedQuery("dimension probe"));
            if (!Array.isArray(sampleVec) || sampleVec.length === 0) {
                throw new Error("Embedding model returned an empty vector.");
            }
            cachedVectorSize = sampleVec.length;
        }
        await client.createCollection(collectionName, {
            vectors: {
                size: cachedVectorSize,
                distance: "Cosine"
            }
        });
    }

    // Create payload indexes for fast, strict server-side metadata filtering (ignore if already present)
    const indexFields =
        collectionName === GITHUB_COLLECTION
            ? ["userId", "repositoryId", "resumeId", "filePath", "contentHash"]
            : ["userId", "resumeId", "type"];

    for (const field of indexFields) {
        await client
            .createPayloadIndex(collectionName, {
                field_name: field,
                field_schema: "keyword"
            })
            .catch(() => {});
    }
}

/**
 * Generates embeddings in controlled batches with retry & exponential backoff.
 */
async function embedDocumentsInBatches(texts, embeddings) {
    const batches = [];
    for (let i = 0; i < texts.length; i += EMBED_BATCH_SIZE) {
        batches.push({ start: i, items: texts.slice(i, i + EMBED_BATCH_SIZE) });
    }

    const vectors = new Array(texts.length);
    let cursor = 0;

    async function worker() {
        while (cursor < batches.length) {
            const batch = batches[cursor];
            cursor += 1;
            const res = await withRetry(() => embeddings.embedDocuments(batch.items), 3, 600);
            for (let j = 0; j < res.length; j += 1) {
                vectors[batch.start + j] = res[j];
            }
        }
    }

    await Promise.all(Array.from({ length: Math.min(EMBED_CONCURRENCY, batches.length) }, worker));
    return vectors;
}

/**
 * Ingest candidate's resume projects & experience into Qdrant with userId + resumeId metadata.
 */
async function indexResumeProjects(resumeId, parsedData, rawText = "", userId = null, deps = {}) {
    try {
        const docs = [];
        const rId = resumeId.toString();
        const uId = userId ? userId.toString() : "";

        if (parsedData?.projects && Array.isArray(parsedData.projects)) {
            parsedData.projects.forEach((proj, idx) => {
                if (proj.title || proj.description) {
                    const content = [
                        "Section: Technical Project",
                        `Project Title: ${proj.title || "Untitled Project"}`,
                        `Tech Stack: ${Array.isArray(proj.techStack) ? proj.techStack.join(", ") : proj.techStack || "Not specified"}`,
                        `Architectural Description: ${proj.description || ""}`
                    ].join("\n");

                    docs.push(
                        new Document({
                            pageContent: content,
                            metadata: {
                                userId: uId,
                                resumeId: rId,
                                type: "project",
                                title: proj.title || `Project-${idx + 1}`,
                                sourceType: "resume"
                            }
                        })
                    );
                }
            });
        }

        if (parsedData?.experience && Array.isArray(parsedData.experience)) {
            parsedData.experience.forEach((exp) => {
                if (exp.company || exp.title) {
                    const content = [
                        "Section: Work Experience",
                        `Role: ${exp.title || "Software Engineer"} at ${exp.company || "Company"}`,
                        `Duration: ${exp.duration || "N/A"}`,
                        `Responsibilities & Impact: ${exp.description || ""}`
                    ].join("\n");

                    docs.push(
                        new Document({
                            pageContent: content,
                            metadata: {
                                userId: uId,
                                resumeId: rId,
                                type: "experience",
                                title: `${exp.title} @ ${exp.company}`,
                                sourceType: "resume"
                            }
                        })
                    );
                }
            });
        }

        if (docs.length === 0 && rawText.trim()) {
            docs.push(
                new Document({
                    pageContent: rawText.slice(0, 2000),
                    metadata: {
                        userId: uId,
                        resumeId: rId,
                        type: "raw_profile",
                        title: "Resume Overview",
                        sourceType: "resume"
                    }
                })
            );
        }

        if (docs.length === 0) return false;

        const client = deps.client || getQdrantClient();
        const embeddings = deps.embeddings || getEmbeddings();
        await ensureCollection(RESUME_COLLECTION, embeddings, client);

        // Replace stale chunks for this resume cleanly so re-uploads never duplicate
        await client
            .delete(RESUME_COLLECTION, {
                wait: true,
                filter: {
                    must: [
                        { key: "resumeId", match: { value: rId } },
                        ...(uId ? [{ key: "userId", match: { value: uId } }] : [])
                    ]
                }
            })
            .catch(() => {});

        const vectors = await embedDocumentsInBatches(
            docs.map((d) => d.pageContent),
            embeddings
        );

        const points = docs.map((doc, idx) => ({
            id: makeDeterministicPointId(`resume:${rId}:${idx}:${doc.metadata.title}`),
            vector: vectors[idx],
            payload: {
                pageContent: doc.pageContent,
                ...doc.metadata
            }
        }));

        await client.upsert(RESUME_COLLECTION, { wait: true, points });
        console.log(`[Qdrant] Indexed ${points.length} resume chunks for resume: ${rId}`);
        return true;
    } catch (err) {
        console.warn(`[Qdrant Ingest Warning] Resume indexing skipped (${err.message}).`);
        return false;
    }
}

/**
 * Retrieves resume context using SERVER-SIDE Qdrant metadata filters (user isolation + resume scoping).
 * Never fetches globally and filters afterward.
 */
async function retrieveProjectContext(
    resumeId,
    query = "technical projects",
    parsedDataFallback = null,
    k = 2,
    userId = null,
    deps = {}
) {
    const rId = resumeId.toString();
    const uId = userId ? userId.toString() : null;

    try {
        const client = deps.client || getQdrantClient();
        const embeddings = deps.embeddings || getEmbeddings();
        const queryVector = await withRetry(() => embeddings.embedQuery(query));

        const mustFilters = [{ key: "resumeId", match: { value: rId } }];
        if (uId) {
            mustFilters.push({ key: "userId", match: { value: uId } });
        }

        const results = await client.search(RESUME_COLLECTION, {
            vector: queryVector,
            limit: k,
            with_payload: true,
            filter: { must: mustFilters }
        });

        if (Array.isArray(results) && results.length > 0) {
            return results
                .map((hit) => hit.payload?.pageContent || "")
                .filter(Boolean)
                .join("\n\n---\n\n");
        }
    } catch (err) {
        console.warn(`[Qdrant Retrieval Notice] Resume vector search unavailable (${err.message}). Using parsedData fallback.`);
    }

    if (parsedDataFallback?.projects?.length > 0) {
        return parsedDataFallback.projects
            .slice(0, k)
            .map(
                (p) =>
                    `Project: ${p.title}\nTech Stack: ${Array.isArray(p.techStack) ? p.techStack.join(", ") : p.techStack}\nDescription: ${p.description}`
            )
            .join("\n\n---\n\n");
    }

    return "Candidate has general full-stack engineering background.";
}

/**
 * Indexes GitHub code chunks into the dedicated `prepmatrix_github_code` collection.
 * Supports incremental deletion of stale files and deterministic content-hash IDs to prevent duplicates.
 */
async function upsertRepositoryChunks({
    userId,
    repositoryId,
    chunks,
    removedFilePaths = [],
    changedFilePaths = [],
    deps = {}
}) {
    const client = deps.client || getQdrantClient();
    const embeddings = deps.embeddings || getEmbeddings();
    const uId = String(userId);
    const repoId = String(repositoryId);

    await ensureCollection(GITHUB_COLLECTION, embeddings, client);

    // Delete outdated chunks for removed or modified files scoped strictly to this user + repo
    const filesToDelete = Array.from(new Set([...removedFilePaths, ...changedFilePaths]));
    for (const filePath of filesToDelete) {
        await client.delete(GITHUB_COLLECTION, {
            wait: true,
            filter: {
                must: [
                    { key: "userId", match: { value: uId } },
                    { key: "repositoryId", match: { value: repoId } },
                    { key: "filePath", match: { value: filePath } }
                ]
            }
        });
    }

    if (!chunks || chunks.length === 0) {
        return { upsertedCount: 0, deletedFilesCount: filesToDelete.length };
    }

    // Deduplicate identical contentHashes inside this batch
    const seenHashes = new Set();
    const uniqueChunks = [];
    for (const chunk of chunks) {
        const hash = chunk.metadata.contentHash;
        if (!seenHashes.has(hash)) {
            seenHashes.add(hash);
            uniqueChunks.push(chunk);
        }
    }

    const vectors = await embedDocumentsInBatches(
        uniqueChunks.map((c) => c.content),
        embeddings
    );

    const points = uniqueChunks.map((chunk, idx) => ({
        id: makeDeterministicPointId(`gh:${uId}:${repoId}:${chunk.metadata.contentHash}`),
        vector: vectors[idx],
        payload: {
            pageContent: chunk.content,
            snippet: chunk.snippet || "",
            ...chunk.metadata
        }
    }));

    // Upsert in batches of 64 points
    for (let i = 0; i < points.length; i += 64) {
        await client.upsert(GITHUB_COLLECTION, {
            wait: true,
            points: points.slice(i, i + 64)
        });
    }

    return {
        upsertedCount: points.length,
        deletedFilesCount: filesToDelete.length
    };
}

/**
 * Deletes every vector belonging to a specific candidate repository.
 */
async function deleteRepositoryVectors(userId, repositoryId, deps = {}) {
    const client = deps.client || getQdrantClient();
    try {
        await client.delete(GITHUB_COLLECTION, {
            wait: true,
            filter: {
                must: [
                    { key: "userId", match: { value: String(userId) } },
                    { key: "repositoryId", match: { value: String(repositoryId) } }
                ]
            }
        });
        return true;
    } catch (err) {
        console.warn(`[Qdrant Cleanup Warning] Could not delete repo vectors (${err.message}).`);
        return false;
    }
}

/**
 * Performs server-side filtered semantic search against `prepmatrix_github_code`.
 * Enforces strict userId + repositoryIds isolation INSIDE Qdrant.
 */
async function searchGitHubCodeChunks({
    userId,
    repositoryIds = [],
    query,
    limit = 10,
    deps = {}
}) {
    if (!userId || !query) return [];
    const client = deps.client || getQdrantClient();
    const embeddings = deps.embeddings || getEmbeddings();

    const queryVector = await withRetry(() => embeddings.embedQuery(query));

    const must = [{ key: "userId", match: { value: String(userId) } }];
    if (Array.isArray(repositoryIds) && repositoryIds.length > 0) {
        must.push({
            key: "repositoryId",
            match: { any: repositoryIds.map((id) => String(id)) }
        });
    }

    const hits = await client.search(GITHUB_COLLECTION, {
        vector: queryVector,
        limit,
        with_payload: true,
        filter: { must }
    });

    return (hits || []).map((hit) => ({
        score: hit.score || 0,
        content: hit.payload?.pageContent || "",
        snippet: hit.payload?.snippet || "",
        metadata: {
            userId: hit.payload?.userId,
            resumeId: hit.payload?.resumeId,
            repositoryId: hit.payload?.repositoryId,
            repositoryName: hit.payload?.repositoryName,
            repositoryOwner: hit.payload?.repositoryOwner,
            projectName: hit.payload?.projectName,
            filePath: hit.payload?.filePath,
            fileName: hit.payload?.fileName,
            language: hit.payload?.language,
            functionName: hit.payload?.functionName,
            startLine: hit.payload?.startLine,
            endLine: hit.payload?.endLine,
            commitSha: hit.payload?.commitSha,
            chunkIndex: hit.payload?.chunkIndex,
            contentHash: hit.payload?.contentHash,
            sourceType: "github"
        }
    }));
}

module.exports = {
    RESUME_COLLECTION,
    GITHUB_COLLECTION,
    getQdrantClient,
    getQdrantConfig,
    getEmbeddings,
    ensureCollection,
    embedDocumentsInBatches,
    indexResumeProjects,
    retrieveProjectContext,
    upsertRepositoryChunks,
    deleteRepositoryVectors,
    searchGitHubCodeChunks,
    makeDeterministicPointId
};
