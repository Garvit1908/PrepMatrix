require("dotenv").config();
const crypto = require("crypto");
const { GoogleGenerativeAIEmbeddings } = require("@langchain/google-genai");
const { QdrantClient } = require("@qdrant/js-client-rest");
const { Document } = require("@langchain/core/documents");
const {
    getGeminiConfig,
    classifyGeminiError,
    parseRetryAfterMs,
    computeBackoffDelayMs
} = require("../config/gemini");

const QDRANT_URL = process.env.QDRANT_URL || "http://localhost:6333";
const QDRANT_API_KEY = process.env.QDRANT_API_KEY;
const RESUME_COLLECTION = process.env.QDRANT_RESUME_COLLECTION || "prepmatrix_resumes";
const GITHUB_COLLECTION = process.env.QDRANT_GITHUB_COLLECTION || "prepmatrix_github_code";
const EMBED_BATCH_SIZE = Math.min(Math.max(Number(process.env.EMBEDDING_BATCH_SIZE) || 12, 1), 50);
const EMBED_CONCURRENCY = Math.min(Math.max(Number(process.env.EMBEDDING_CONCURRENCY) || 2, 1), 5);

let cachedClient = null;
const collectionVectorSizes = new Map();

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
    const cfg = getGeminiConfig();
    if (!cfg.apiKey) {
        const err = new Error("GEMINI_API_KEY is not configured for embeddings.");
        err.code = "GEMINI_CONFIG_ERROR";
        err.nonRetryable = true;
        throw err;
    }
    return new GoogleGenerativeAIEmbeddings({
        apiKey: cfg.apiKey,
        modelName: cfg.embeddingModel,
        ...(cfg.embeddingDimension ? { dimensions: cfg.embeddingDimension } : {})
    });
}

function makeDeterministicPointId(key) {
    const hash = crypto.createHash("sha256").update(String(key)).digest("hex").slice(0, 32);
    return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-${hash.slice(12, 16)}-${hash.slice(16, 20)}-${hash.slice(20, 32)}`;
}

async function withRetry(fn, maxRetries = null, baseDelayMs = 600) {
    const retries = maxRetries ?? getGeminiConfig().maxRetries;
    let lastError;
    for (let attempt = 0; attempt <= retries; attempt += 1) {
        try {
            return await fn();
        } catch (err) {
            lastError = err;
            const info = classifyGeminiError(err);
            // Never endlessly retry invalid credentials, malformed requests, or unsupported models
            if (err?.nonRetryable || (!info.retryable && attempt >= 0 && info.status !== null)) {
                throw err;
            }
            if (attempt === retries) throw err;
            const delay = computeBackoffDelayMs(attempt, baseDelayMs, parseRetryAfterMs(err));
            await new Promise((r) => setTimeout(r, delay));
        }
    }
    throw lastError;
}

/**
 * Ensures collection exists with verified vector dimensions.
 * Throws a clear migration error if an existing collection's dimension conflicts with
 * the configured embedding model output (never mixes incompatible vector spaces!).
 */
async function ensureCollection(collectionName, embeddings, client = getQdrantClient(), expectedDim = null) {
    const existing = await client.getCollections();
    const exists = (existing?.collections || []).some((c) => c.name === collectionName);

    let vectorSize = expectedDim || collectionVectorSizes.get(collectionName) || null;

    if (!exists) {
        if (!vectorSize) {
            const sampleVec = await withRetry(() => embeddings.embedQuery("dimension probe"));
            if (!Array.isArray(sampleVec) || sampleVec.length === 0) {
                throw new Error("Embedding model returned an empty vector.");
            }
            vectorSize = sampleVec.length;
        }
        await client.createCollection(collectionName, {
            vectors: {
                size: vectorSize,
                distance: "Cosine"
            }
        });
        collectionVectorSizes.set(collectionName, vectorSize);
    } else if (typeof client.getCollection === "function") {
        try {
            const info = await client.getCollection(collectionName);
            const existingSize = info?.config?.params?.vectors?.size;
            if (typeof existingSize === "number" && existingSize > 0) {
                if (expectedDim && expectedDim !== existingSize) {
                    throw new Error(
                        `Embedding dimension mismatch on collection "${collectionName}": existing=${existingSize}, expected=${expectedDim}. Use a new versioned collection (e.g. QDRANT_GITHUB_COLLECTION) and re-index before switching.`
                    );
                }
                collectionVectorSizes.set(collectionName, existingSize);
                vectorSize = existingSize;
            }
        } catch (err) {
            if (err.message.includes("Embedding dimension mismatch")) throw err;
        }
    }

    const indexFields =
        collectionName === GITHUB_COLLECTION
            ? ["userId", "repositoryId", "resumeId", "filePath", "contentHash", "indexVersion", "isStaged", "embeddingModel"]
            : ["userId", "resumeId", "type", "indexVersion", "isStaged"];

    for (const field of indexFields) {
        await client
            .createPayloadIndex(collectionName, {
                field_name: field,
                field_schema: field === "isStaged" ? "bool" : "keyword"
            })
            .catch(() => {});
    }

    return vectorSize;
}

function validateEmbeddingVectors(vectors, expectedCount, expectedDimension = null) {
    if (!Array.isArray(vectors) || vectors.length !== expectedCount) {
        throw new Error(
            `Embedding count mismatch: received ${Array.isArray(vectors) ? vectors.length : 0}, expected ${expectedCount}.`
        );
    }
    let dim = expectedDimension || null;
    for (let i = 0; i < vectors.length; i += 1) {
        const vec = vectors[i];
        if (!Array.isArray(vec) || vec.length === 0) {
            throw new Error(`Invalid empty embedding vector at index ${i}.`);
        }
        if (vec.some((n) => typeof n !== "number" || !Number.isFinite(n))) {
            throw new Error(`Non-finite embedding value at index ${i}.`);
        }
        if (dim === null) dim = vec.length;
        else if (vec.length !== dim) {
            throw new Error(
                `Inconsistent embedding dimensions at index ${i}: received ${vec.length}, expected ${dim}.`
            );
        }
    }
    return dim;
}

async function embedDocumentsInBatches(texts, embeddings) {
    if (texts.length === 0) return [];
    const batches = [];
    for (let i = 0; i < texts.length; i += EMBED_BATCH_SIZE) {
        batches.push({ start: i, items: texts.slice(i, i + EMBED_BATCH_SIZE) });
    }

    const vectors = new Array(texts.length);
    let cursor = 0;
    const batchRetries = Math.max(getGeminiConfig().maxRetries, 3);

    async function worker() {
        while (cursor < batches.length) {
            const batch = batches[cursor];
            cursor += 1;
            const res = await withRetry(
                async () => {
                    const out = await embeddings.embedDocuments(batch.items);
                    if (!Array.isArray(out) || out.length !== batch.items.length) {
                        const err = new Error(
                            `Embedding batch size mismatch: expected ${batch.items.length}, got ${Array.isArray(out) ? out.length : 0}.`
                        );
                        err.status = 503;
                        throw err;
                    }
                    const emptyOffset = out.findIndex((v) => !Array.isArray(v) || v.length === 0);
                    if (emptyOffset !== -1) {
                        // @langchain/google-genai swallows batchEmbedContents errors (e.g. 429 RPM limit)
                        // and fills failed batches with []. Throw so withRetry() backs off and retries.
                        const err = new Error(
                            `Embedding batch starting at index ${batch.start} returned empty vector at index ${batch.start + emptyOffset} (likely rate-limited by Gemini).`
                        );
                        err.status = 429;
                        err.batchEmptyOffset = emptyOffset;
                        throw err;
                    }
                    return out;
                },
                batchRetries,
                2000
            ).catch(async (err) => {
                // If retries still hit swallowed [] errors, probe one failing item to surface the real Gemini error
                if (typeof err?.batchEmptyOffset === "number" && typeof embeddings.embedQuery === "function") {
                    try {
                        await embeddings.embedQuery(batch.items[err.batchEmptyOffset]);
                    } catch (probeErr) {
                        throw new Error(
                            `Embedding failed at index ${batch.start + err.batchEmptyOffset}: ${probeErr.message}`
                        );
                    }
                }
                throw err;
            });

            for (let j = 0; j < res.length; j += 1) {
                vectors[batch.start + j] = res[j];
            }
        }
    }

    await Promise.all(Array.from({ length: Math.min(EMBED_CONCURRENCY, batches.length) }, worker));
    return vectors;
}

/**
 * Ingest candidate's resume projects & experience into Qdrant using safe staged replacement.
 */
async function indexResumeProjects(resumeId, parsedData, rawText = "", userId = null, deps = {}) {
    let client = null;
    const rId = resumeId.toString();
    const uId = userId ? userId.toString() : "";
    const version = `rv-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;

    try {
        const docs = [];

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

        client = deps.client || getQdrantClient();
        const embeddings = deps.embeddings || getEmbeddings();
        const cfg = getGeminiConfig();

        const vectors = await embedDocumentsInBatches(
            docs.map((d) => d.pageContent),
            embeddings
        );
        const dim = validateEmbeddingVectors(vectors, docs.length, cfg.embeddingDimension);
        await ensureCollection(RESUME_COLLECTION, embeddings, client, dim);

        // Upsert new version FIRST (preserve old vectors if embedding or upsert fails)
        const points = docs.map((doc, idx) => ({
            id: makeDeterministicPointId(`resume:${rId}:${version}:${idx}:${doc.metadata.title}`),
            vector: vectors[idx],
            payload: {
                pageContent: doc.pageContent,
                ...doc.metadata,
                indexVersion: version,
                embeddingModel: cfg.embeddingModel,
                isStaged: false
            }
        }));

        await client.upsert(RESUME_COLLECTION, { wait: true, points });

        // Delete older versions only AFTER the new version is safely stored
        await client
            .delete(RESUME_COLLECTION, {
                wait: true,
                filter: {
                    must: [
                        { key: "resumeId", match: { value: rId } },
                        ...(uId ? [{ key: "userId", match: { value: uId } }] : [])
                    ],
                    must_not: [{ key: "indexVersion", match: { value: version } }]
                }
            })
            .catch(() => {});

        console.log(`[Qdrant] Indexed ${points.length} resume chunks for resume: ${rId}`);
        return true;
    } catch (err) {
        if (client) {
            await client
                .delete(RESUME_COLLECTION, {
                    wait: true,
                    filter: {
                        must: [
                            { key: "resumeId", match: { value: rId } },
                            { key: "indexVersion", match: { value: version } }
                        ]
                    }
                })
                .catch(() => {});
        }
        console.warn(`[Qdrant Ingest Warning] Resume indexing skipped (${err.message}).`);
        return false;
    }
}

/**
 * Compatibility wrapper for @qdrant/js-client-rest v1.19+ (`client.query()`)
 * and legacy clients / test mocks (`client.search()`).
 */
async function queryPointsCompat(client, collectionName, { vector, limit, filter, withPayload = true }) {
    if (typeof client.query === "function") {
        const res = await client.query(collectionName, {
            query: vector,
            limit,
            with_payload: withPayload,
            filter
        });
        return Array.isArray(res?.points) ? res.points : [];
    }
    if (typeof client.search === "function") {
        const res = await client.search(collectionName, {
            vector,
            limit,
            with_payload: withPayload,
            filter
        });
        return Array.isArray(res) ? res : [];
    }
    throw new Error("Qdrant client supports neither query() nor search().");
}

/**
 * Retrieves resume context using SERVER-SIDE Qdrant metadata filters (user isolation + resume scoping).
 * Excludes uncommitted staged points.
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

        const results = await queryPointsCompat(client, RESUME_COLLECTION, {
            vector: queryVector,
            limit: k,
            withPayload: true,
            filter: {
                must: mustFilters,
                must_not: [{ key: "isStaged", match: { value: true } }]
            }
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
 * Phase A of safe staged replacement:
 * Generates & validates embeddings FIRST, stages new vectors with `isStaged: true`
 * and a unique `indexVersion` WITHOUT deleting any active vectors.
 * If embedding or any upsert batch fails, cleans up only the failed `indexVersion` and throws.
 */
async function stageRepositoryChunks({
    userId,
    repositoryId,
    indexVersion,
    chunks,
    deps = {}
}) {
    const uId = String(userId);
    const repoId = String(repositoryId);
    const cfg = getGeminiConfig();

    if (!chunks || chunks.length === 0) {
        return {
            stagedCount: 0,
            stagedPointIds: [],
            embeddingModel: cfg.embeddingModel,
            embeddingDimension: cfg.embeddingDimension || collectionVectorSizes.get(GITHUB_COLLECTION) || null
        };
    }

    const client = deps.client || getQdrantClient();
    const embeddings = deps.embeddings || getEmbeddings();

    // Deduplicate identical contentHashes within this staging batch
    const seenHashes = new Set();
    const uniqueChunks = [];
    for (const chunk of chunks) {
        const hash = chunk.metadata.contentHash;
        if (!seenHashes.has(hash)) {
            seenHashes.add(hash);
            uniqueChunks.push(chunk);
        }
    }

    // Generate embeddings BEFORE touching Qdrant so failures never touch active vectors
    const vectors = await embedDocumentsInBatches(
        uniqueChunks.map((c) => c.content),
        embeddings
    );
    const vectorDim = validateEmbeddingVectors(vectors, uniqueChunks.length, cfg.embeddingDimension);

    // Ensure collection matches embedding dimension (throws clear error on mismatch)
    await ensureCollection(GITHUB_COLLECTION, embeddings, client, vectorDim);

    const points = uniqueChunks.map((chunk, idx) => ({
        id: makeDeterministicPointId(`gh:${uId}:${repoId}:${indexVersion}:${chunk.metadata.contentHash}`),
        vector: vectors[idx],
        payload: {
            pageContent: chunk.content,
            snippet: chunk.snippet || "",
            ...chunk.metadata,
            indexVersion,
            embeddingModel: cfg.embeddingModel,
            embeddingDimension: vectorDim,
            isStaged: true
        }
    }));

    try {
        for (let i = 0; i < points.length; i += 64) {
            await client.upsert(GITHUB_COLLECTION, {
                wait: true,
                points: points.slice(i, i + 64)
            });
        }
    } catch (upsertErr) {
        // Roll back only the partially staged points for this failed version
        await deleteStagedVersion(uId, repoId, indexVersion, { client }).catch(() => {});
        throw upsertErr;
    }

    return {
        stagedCount: points.length,
        stagedPointIds: points.map((p) => p.id),
        embeddingModel: cfg.embeddingModel,
        embeddingDimension: vectorDim
    };
}

/**
 * Phase B of safe staged replacement:
 * Marks staged points as active (`isStaged: false`) so retrieval immediately sees them.
 * Falls back gracefully for mock clients without setPayload.
 */
async function activateStagedVersion(userId, repositoryId, indexVersion, pointIds = [], deps = {}) {
    if (!indexVersion || (!pointIds || pointIds.length === 0)) return true;
    const client = deps.client || getQdrantClient();

    if (typeof client.setPayload === "function") {
        await client.setPayload(GITHUB_COLLECTION, {
            wait: true,
            payload: { isStaged: false },
            points: pointIds
        });
    } else {
        // Fallback for minimal clients: no-op if filter handles it
        return false;
    }
    return true;
}

/**
 * Deletes ONLY uncommitted staged points belonging to a failed or rolled-back version.
 */
async function deleteStagedVersion(userId, repositoryId, indexVersion, deps = {}) {
    if (!indexVersion) return false;
    const client = deps.client || getQdrantClient();
    await client.delete(GITHUB_COLLECTION, {
        wait: true,
        filter: {
            must: [
                { key: "userId", match: { value: String(userId) } },
                { key: "repositoryId", match: { value: String(repositoryId) } },
                { key: "indexVersion", match: { value: String(indexVersion) } },
                { key: "isStaged", match: { value: true } }
            ]
        }
    });
    return true;
}

/**
 * Phase C of safe staged replacement:
 * Removes obsolete vectors for confirmed-deleted files and older versions of replaced files
 * ONLY AFTER the new version is activated and MongoDB metadata has been persisted.
 */
async function cleanupObsoleteRepositoryVectors({
    userId,
    repositoryId,
    currentVersion,
    replacedFilePaths = [],
    confirmedDeletedFilePaths = [],
    deps = {}
}) {
    const client = deps.client || getQdrantClient();
    const uId = String(userId);
    const repoId = String(repositoryId);

    for (const filePath of confirmedDeletedFilePaths) {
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

    for (const filePath of replacedFilePaths) {
        await client.delete(GITHUB_COLLECTION, {
            wait: true,
            filter: {
                must: [
                    { key: "userId", match: { value: uId } },
                    { key: "repositoryId", match: { value: repoId } },
                    { key: "filePath", match: { value: filePath } }
                ],
                must_not: [{ key: "indexVersion", match: { value: currentVersion } }]
            }
        });
    }

    return {
        deletedFilesCount: confirmedDeletedFilePaths.length,
        replacedFilesCleanedCount: replacedFilePaths.length
    };
}

/**
 * Backward-compatible helper that runs Stage -> Activate -> Cleanup safely in order.
 * Never deletes active vectors before replacement embeddings & upsert succeed.
 */
async function upsertRepositoryChunks({
    userId,
    repositoryId,
    chunks,
    removedFilePaths = [],
    changedFilePaths = [],
    indexVersion = `v-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`,
    deps = {}
}) {
    const staged = await stageRepositoryChunks({
        userId,
        repositoryId,
        indexVersion,
        chunks,
        deps
    });

    await activateStagedVersion(userId, repositoryId, indexVersion, staged.stagedPointIds, deps);

    await cleanupObsoleteRepositoryVectors({
        userId,
        repositoryId,
        currentVersion: indexVersion,
        replacedFilePaths: changedFilePaths,
        confirmedDeletedFilePaths: removedFilePaths,
        deps
    });

    return {
        upsertedCount: staged.stagedCount,
        deletedFilesCount: Array.from(new Set([...removedFilePaths, ...changedFilePaths])).length,
        indexVersion,
        embeddingModel: staged.embeddingModel,
        embeddingDimension: staged.embeddingDimension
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
 * Non-destructive reconciliation comparing MongoDB indexedFiles metadata against active Qdrant vectors.
 */
async function reconcileRepositoryVectors({ userId, repositoryId, indexedFiles = [], deps = {} }) {
    const client = deps.client || getQdrantClient();
    if (typeof client.scroll !== "function") {
        return { supported: false, message: "Qdrant client does not support scroll." };
    }

    const qdrantCounts = new Map();
    let offset = undefined;
    do {
        const res = await client.scroll(GITHUB_COLLECTION, {
            filter: {
                must: [
                    { key: "userId", match: { value: String(userId) } },
                    { key: "repositoryId", match: { value: String(repositoryId) } }
                ],
                must_not: [{ key: "isStaged", match: { value: true } }]
            },
            limit: 100,
            with_payload: ["filePath"],
            ...(offset !== undefined ? { offset } : {})
        });
        for (const pt of res?.points || []) {
            const fp = pt.payload?.filePath;
            if (fp) qdrantCounts.set(fp, (qdrantCounts.get(fp) || 0) + 1);
        }
        offset = res?.next_page_offset;
    } while (offset);

    const mongoCounts = new Map();
    for (const f of indexedFiles) {
        mongoCounts.set(f.filePath, Number(f.chunkCount) || 0);
    }

    const missingInQdrant = [];
    const mismatched = [];
    for (const [fp, expected] of mongoCounts.entries()) {
        const actual = qdrantCounts.get(fp) || 0;
        if (actual === 0 && expected > 0) missingInQdrant.push(fp);
        else if (actual !== expected) mismatched.push({ filePath: fp, expected, actual });
    }

    const orphanedInQdrant = Array.from(qdrantCounts.keys()).filter((fp) => !mongoCounts.has(fp));

    return {
        supported: true,
        mongoTotalChunks: Array.from(mongoCounts.values()).reduce((a, b) => a + b, 0),
        qdrantTotalChunks: Array.from(qdrantCounts.values()).reduce((a, b) => a + b, 0),
        missingInQdrant,
        mismatched,
        orphanedInQdrant,
        inSync: missingInQdrant.length === 0 && mismatched.length === 0 && orphanedInQdrant.length === 0
    };
}

/**
 * Performs server-side filtered semantic search against `prepmatrix_github_code`.
 * Enforces strict userId + repositoryIds isolation AND excludes uncommitted staged chunks.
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

    const hits = await queryPointsCompat(client, GITHUB_COLLECTION, {
        vector: queryVector,
        limit,
        withPayload: true,
        filter: {
            must,
            must_not: [{ key: "isStaged", match: { value: true } }]
        }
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
            indexVersion: hit.payload?.indexVersion,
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
    validateEmbeddingVectors,
    embedDocumentsInBatches,
    indexResumeProjects,
    retrieveProjectContext,
    stageRepositoryChunks,
    activateStagedVersion,
    deleteStagedVersion,
    cleanupObsoleteRepositoryVectors,
    upsertRepositoryChunks,
    deleteRepositoryVectors,
    reconcileRepositoryVectors,
    searchGitHubCodeChunks,
    makeDeterministicPointId
};
