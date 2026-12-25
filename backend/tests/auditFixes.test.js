const { test } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const Repository = require("../models/repository.model");
const Interview = require("../models/interview.model");
const Resume = require("../models/resume.model");
const GraphCheckpoint = require("../models/graphCheckpoint.model");
const { indexRepository } = require("../services/repoIndexer.service");
const {
    stageRepositoryChunks,
    activateStagedVersion,
    deleteStagedVersion,
    cleanupObsoleteRepositoryVectors,
    searchGitHubCodeChunks,
    reconcileRepositoryVectors,
    ensureCollection,
    embedDocumentsInBatches,
    GITHUB_COLLECTION
} = require("../services/vectorStore.service");
const { getGeminiConfig, classifyGeminiError, parseRetryAfterMs } = require("../config/gemini");
const { callGeminiChat } = require("../utils/geminiClient");
const { scoreResumeAgainstJD } = require("../services/atsScorer.service");
const { submitAnswer } = require("../controllers/interview.controller");
const { MongoCheckpointSaver } = require("../services/mongoCheckpointer.service");
const { retrieveHybridContext } = require("../services/ragRetriever.service");
const {
    extractAuthToken,
    buildLiveSystemInstruction,
    pairTranscriptTurns
} = require("../services/liveInterview.service");
const {
    parsePaginationParams,
    buildCursorQuery,
    encodeCursor,
    formatCursorPage
} = require("../utils/pagination");

// Helper: in-memory Qdrant mock honoring isStaged, indexVersion, userId, repositoryId, filePath
function createStagedQdrantMock({ vectorSize = 4, failUpsert = false, failSetPayload = false } = {}) {
    const collections = new Map([[GITHUB_COLLECTION, new Map()]]);
    const calls = { upsert: [], setPayload: [], delete: [], search: [], createCollection: [] };

    const matchesFilter = (payload, filter) => {
        const must = filter?.must || [];
        const mustNot = filter?.must_not || [];
        const okMust = must.every((c) => {
            if (c.match?.value !== undefined) return payload[c.key] === c.match.value;
            if (c.match?.any) return c.match.any.includes(payload[c.key]);
            return true;
        });
        const okMustNot = mustNot.every((c) => {
            if (c.match?.value !== undefined) return payload[c.key] !== c.match.value;
            if (c.match?.any) return !c.match.any.includes(payload[c.key]);
            return true;
        });
        return okMust && okMustNot;
    };

    return {
        calls,
        points: () => Array.from(collections.get(GITHUB_COLLECTION).values()),
        getCollections: async () => ({
            collections: Array.from(collections.keys()).map((name) => ({ name }))
        }),
        getCollection: async () => ({
            config: { params: { vectors: { size: vectorSize } } }
        }),
        createCollection: async (name, cfg) => {
            calls.createCollection.push({ name, cfg });
            collections.set(name, new Map());
        },
        createPayloadIndex: async () => {},
        upsert: async (name, { points }) => {
            calls.upsert.push({ name, count: points.length });
            if (failUpsert) throw new Error("Qdrant upsert rejected");
            const store = collections.get(name) || new Map();
            for (const p of points) store.set(p.id, structuredClone(p));
            collections.set(name, store);
        },
        setPayload: async (name, { payload, points }) => {
            calls.setPayload.push({ name, payload, count: points.length });
            if (failSetPayload) throw new Error("Qdrant setPayload failed");
            const store = collections.get(name) || new Map();
            for (const id of points) {
                const existing = store.get(id);
                if (existing) store.set(id, { ...existing, payload: { ...existing.payload, ...payload } });
            }
        },
        delete: async (name, { filter }) => {
            calls.delete.push({ name, filter });
            const store = collections.get(name) || new Map();
            for (const [id, pt] of store.entries()) {
                if (matchesFilter(pt.payload, filter)) store.delete(id);
            }
        },
        search: async (name, { filter, limit }) => {
            calls.search.push({ name, filter, limit });
            const store = collections.get(name) || new Map();
            return Array.from(store.values())
                .filter((pt) => matchesFilter(pt.payload, filter))
                .slice(0, limit)
                .map((pt) => ({ score: 0.9, payload: pt.payload }));
        },
        scroll: async (name, { filter, limit = 100 }) => {
            const store = collections.get(name) || new Map();
            const pts = Array.from(store.values())
                .filter((pt) => matchesFilter(pt.payload, filter))
                .slice(0, limit);
            return { points: pts, next_page_offset: null };
        }
    };
}

function fakeEmbeddings(dim = 4, fail = false) {
    return {
        embedQuery: async () => {
            if (fail) throw new Error("Gemini embedding failed");
            return Array(dim).fill(0.25);
        },
        embedDocuments: async (texts) => {
            if (fail) throw new Error("Gemini embedding failed");
            return texts.map(() => Array(dim).fill(0.25));
        }
    };
}

function makeFakeRepoDoc(overrides = {}) {
    return {
        _id: new mongoose.Types.ObjectId(),
        userId: new mongoose.Types.ObjectId(),
        resumeId: new mongoose.Types.ObjectId(),
        owner: "acme",
        name: "app",
        projectName: "App",
        defaultBranch: "main",
        latestCommitSha: "",
        latestSeenCommitSha: "",
        lastSuccessfulCommitSha: "",
        activeIndexVersion: "",
        status: "pending",
        indexedFiles: [],
        indexedFileCount: 0,
        totalChunkCount: 0,
        failedFilePaths: [],
        processingErrors: [],
        treeTruncated: false,
        save: async function () { return this; },
        ...overrides
    };
}

// =========================================================================
// 1. REAL MONGOOSE SCHEMA TESTS (dotted paths, dedup, legacy compat)
// =========================================================================

test("Mongoose Repository schema validates dotted/nested paths, deduplicates, and computes counts", async () => {
    const dottedPaths = [
        "src/app.js",
        "backend/auth.controller.js",
        "frontend/App.jsx",
        "src/utils/helper.test.ts",
        "src/components/user/Profile.jsx"
    ];

    const repo = new Repository({
        userId: new mongoose.Types.ObjectId(),
        owner: "Garvit1908",
        name: "PrepMatrix",
        repositoryUrl: "https://github.com/Garvit1908/PrepMatrix",
        status: "partial",
        indexedFiles: [
            ...dottedPaths.map((filePath, i) => ({
                filePath,
                contentHash: `hash-${i}`,
                chunkCount: i + 1,
                commitSha: "a".repeat(40),
                indexVersion: "v1"
            })),
            // Duplicate path with updated chunk count should win during pre-validate dedup
            {
                filePath: "src/app.js",
                contentHash: "hash-0-updated",
                chunkCount: 4,
                commitSha: "a".repeat(40),
                indexVersion: "v2"
            }
        ]
    });

    await repo.validate();

    assert.equal(repo.indexedFiles.length, 5);
    assert.equal(repo.indexedFileCount, 5);
    // 4 (deduped src/app.js) + 2 + 3 + 4 + 5 = 18
    assert.equal(repo.totalChunkCount, 18);
    assert.equal(repo.status, "partial");

    // Verify nested path map helper
    const fileMap = repo.getIndexedFilesMap();
    assert.equal(fileMap.get("src/utils/helper.test.ts").chunkCount, 4);
    assert.equal(fileMap.get("src/app.js").contentHash, "hash-0-updated");
});

test("Legacy fileHashes object converts lazily via getIndexedFilesMap without throwing", async () => {
    const legacyRepo = new Repository({
        userId: new mongoose.Types.ObjectId(),
        owner: "Garvit1908",
        name: "LegacyRepo",
        repositoryUrl: "https://github.com/Garvit1908/LegacyRepo",
        latestCommitSha: "b".repeat(40),
        fileHashes: { "controllers/auth.controller.js": "legacy-hash" }
    });

    await legacyRepo.validate();
    const map = legacyRepo.getIndexedFilesMap();
    assert.equal(map.size, 1);
    assert.equal(map.get("controllers/auth.controller.js").contentHash, "legacy-hash");
    assert.equal(map.get("controllers/auth.controller.js").legacy, true);
});

test("Mongoose schemas declare expected compound indexes and NO TTL index on Interview", () => {
    const hasIndex = (schema, expected) =>
        schema.indexes().some(([spec]) => JSON.stringify(spec) === JSON.stringify(expected));

    assert.equal(hasIndex(Interview.schema, { userId: 1, createdAt: -1, _id: -1 }), true);
    assert.equal(hasIndex(Repository.schema, { userId: 1, createdAt: -1, _id: -1 }), true);
    assert.equal(hasIndex(Resume.schema, { userId: 1, createdAt: -1, _id: -1 }), true);
    assert.equal(
        hasIndex(GraphCheckpoint.schema, { threadId: 1, checkpointNs: 1, createdAt: -1, _id: -1 }),
        true
    );

    // CRITICAL: No TTL expireAfterSeconds index on Interview
    const hasTtl = Interview.schema.indexes().some(([, opts]) => opts && opts.expireAfterSeconds !== undefined);
    assert.equal(hasTtl, false);
});

// =========================================================================
// 2 & 3. PARTIAL GITHUB FETCH, TRUNCATED TREE & EXACT CHUNK COUNTING
// =========================================================================

test("repoIndexer preserves failed file vectors, marks partial, retries same commit, then cleans confirmed deletes", async () => {
    const qdrant = createStagedQdrantMock();
    const embeddings = fakeEmbeddings(4);
    const repo = makeFakeRepoDoc();
    const RepoModel = { findById: async () => repo };

    const stageDeps = (args) => stageRepositoryChunks({ ...args, deps: { client: qdrant, embeddings } });
    const actDeps = (u, r, v, ids) => activateStagedVersion(u, r, v, ids, { client: qdrant });
    const delStagedDeps = (u, r, v) => deleteStagedVersion(u, r, v, { client: qdrant });
    const cleanDeps = (args) => cleanupObsoleteRepositoryVectors({ ...args, deps: { client: qdrant } });

    const depsFor = (snapshot) => ({
        RepositoryModel: RepoModel,
        fetchRepositorySnapshot: async () => snapshot,
        stageRepositoryChunks: stageDeps,
        activateStagedVersion: actDeps,
        deleteStagedVersion: delStagedDeps,
        cleanupObsoleteRepositoryVectors: cleanDeps
    });

    // Step 1: Index 3 files cleanly
    const res1 = await indexRepository(repo._id, {
        deps: depsFor({
            owner: "acme",
            name: "app",
            defaultBranch: "main",
            commitSha: "sha-1",
            languages: ["JavaScript"],
            treeTruncated: false,
            files: [
                { filePath: "a.js", content: "function alpha() { return 1; }" },
                { filePath: "b.js", content: "function beta() { return 2; }" },
                { filePath: "c.js", content: "function gamma() { return 3; }" }
            ],
            discoveredFilePaths: ["a.js", "b.js", "c.js"],
            failedFilePaths: [],
            skippedFilePaths: [],
            omittedFilePaths: [],
            errors: []
        })
    });
    assert.equal(res1.status, "completed");
    assert.equal(repo.indexedFiles.length, 3);
    assert.equal(qdrant.points().filter((p) => p.payload.filePath === "b.js").length, 1);

    // Step 2: Simulate b.js download timeout on new commit -> must preserve b.js and mark partial!
    const res2 = await indexRepository(repo._id, {
        deps: depsFor({
            owner: "acme",
            name: "app",
            defaultBranch: "main",
            commitSha: "sha-2",
            languages: ["JavaScript"],
            treeTruncated: false,
            files: [
                { filePath: "a.js", content: "function alpha() { return 1; }" },
                { filePath: "c.js", content: "function gamma() { return 3; }" }
            ],
            discoveredFilePaths: ["a.js", "b.js", "c.js"],
            failedFilePaths: ["b.js"],
            skippedFilePaths: [],
            omittedFilePaths: [],
            errors: ["Failed to download b.js: timeout"]
        })
    });
    assert.equal(res2.status, "partial");
    assert.equal(repo.status, "partial");
    assert.equal(repo.lastSuccessfulCommitSha, "sha-1");
    assert.deepEqual(repo.failedFilePaths, ["b.js"]);
    assert.equal(qdrant.points().filter((p) => p.payload.filePath === "b.js").length, 1, "b.js vector must survive timeout");

    // Step 3: Retry at SAME commit SHA ("sha-2") -> cache must NOT skip partial repo!
    const res3 = await indexRepository(repo._id, {
        deps: depsFor({
            owner: "acme",
            name: "app",
            defaultBranch: "main",
            commitSha: "sha-2",
            languages: ["JavaScript"],
            treeTruncated: false,
            files: [
                { filePath: "a.js", content: "function alpha() { return 1; }" },
                { filePath: "b.js", content: "function betaRecovered() { return 22; }" },
                { filePath: "c.js", content: "function gamma() { return 3; }" }
            ],
            discoveredFilePaths: ["a.js", "b.js", "c.js"],
            failedFilePaths: [],
            skippedFilePaths: [],
            omittedFilePaths: [],
            errors: []
        })
    });
    assert.equal(res3.unchanged, false, "Same-commit cache must NOT skip partial repository");
    assert.equal(res3.status, "completed");
    assert.equal(repo.lastSuccessfulCommitSha, "sha-2");
    assert.deepEqual(repo.failedFilePaths, []);

    // Step 4: Truncated tree must NOT delete missing files from Qdrant
    const res4 = await indexRepository(repo._id, {
        deps: depsFor({
            owner: "acme",
            name: "app",
            defaultBranch: "main",
            commitSha: "sha-3",
            languages: ["JavaScript"],
            treeTruncated: true,
            files: [{ filePath: "a.js", content: "function alpha() { return 1; }" }],
            discoveredFilePaths: ["a.js"],
            failedFilePaths: [],
            skippedFilePaths: [],
            omittedFilePaths: [],
            errors: ["Tree truncated"]
        })
    });
    assert.equal(res4.status, "partial");
    assert.equal(res4.confirmedDeletedFiles, 0);
    assert.equal(qdrant.points().filter((p) => p.payload.filePath === "c.js").length, 1);

    // Step 5: Confirmed deletion removes c.js vectors cleanly
    const res5 = await indexRepository(repo._id, {
        deps: depsFor({
            owner: "acme",
            name: "app",
            defaultBranch: "main",
            commitSha: "sha-4",
            languages: ["JavaScript"],
            treeTruncated: false,
            files: [
                { filePath: "a.js", content: "function alpha() { return 1; }" },
                { filePath: "b.js", content: "function betaRecovered() { return 22; }" }
            ],
            discoveredFilePaths: ["a.js", "b.js"],
            failedFilePaths: [],
            skippedFilePaths: [],
            omittedFilePaths: [],
            errors: []
        })
    });
    assert.equal(res5.status, "completed");
    assert.equal(res5.confirmedDeletedFiles, 1);
    assert.equal(qdrant.points().filter((p) => p.payload.filePath === "c.js").length, 0);
});

test("repoIndexer computes exact totalChunkCount across add, modify, delete, and unchanged runs", async () => {
    const repo = makeFakeRepoDoc();
    const RepoModel = { findById: async () => repo };
    const makeContent = (fnCount, tag) =>
        Array.from({ length: fnCount }, (_, i) => `function ${tag}_${i}() { return "${"x".repeat(120)}${i}"; }`).join("\n\n");

    const runWith = (commitSha, files) =>
        indexRepository(repo._id, {
            deps: {
                RepositoryModel: RepoModel,
                fetchRepositorySnapshot: async () => ({
                    owner: "acme",
                    name: "app",
                    defaultBranch: "main",
                    commitSha,
                    languages: ["JavaScript"],
                    treeTruncated: false,
                    files,
                    discoveredFilePaths: files.map((f) => f.filePath),
                    failedFilePaths: [],
                    skippedFilePaths: [],
                    omittedFilePaths: [],
                    errors: []
                }),
                stageRepositoryChunks: async ({ chunks }) => ({
                    stagedCount: chunks.length,
                    stagedPointIds: chunks.map((_, i) => `${commitSha}-${i}`),
                    embeddingModel: "gemini-embedding-001",
                    embeddingDimension: 4
                }),
                activateStagedVersion: async () => true,
                deleteStagedVersion: async () => true,
                cleanupObsoleteRepositoryVectors: async () => ({ deletedFilesCount: 0 })
            }
        });

    const a3 = makeContent(3, "a");
    const b5 = makeContent(5, "b");
    const c2 = makeContent(2, "c");

    await runWith("c1", [
        { filePath: "A.js", content: a3 },
        { filePath: "B.js", content: b5 },
        { filePath: "C.js", content: c2 }
    ]);
    assert.equal(repo.totalChunkCount, 10);

    // Modify A: 3 -> 6 chunks => total 13
    const a6 = makeContent(6, "amod");
    await runWith("c2", [
        { filePath: "A.js", content: a6 },
        { filePath: "B.js", content: b5 },
        { filePath: "C.js", content: c2 }
    ]);
    assert.equal(repo.totalChunkCount, 13);

    // Delete B (5 chunks) => total 8
    await runWith("c3", [
        { filePath: "A.js", content: a6 },
        { filePath: "C.js", content: c2 }
    ]);
    assert.equal(repo.totalChunkCount, 8);

    // Add D (4 chunks) => total 12
    const d4 = makeContent(4, "d");
    await runWith("c4", [
        { filePath: "A.js", content: a6 },
        { filePath: "C.js", content: c2 },
        { filePath: "D.js", content: d4 }
    ]);
    assert.equal(repo.totalChunkCount, 12);

    // Repeat unchanged commit => remains 12
    await runWith("c4", [
        { filePath: "A.js", content: a6 },
        { filePath: "C.js", content: c2 },
        { filePath: "D.js", content: d4 }
    ]);
    assert.equal(repo.totalChunkCount, 12);
});

// =========================================================================
// 4. SAFE QDRANT REPLACEMENT & RECONCILIATION
// =========================================================================

test("staged Qdrant replacement preserves active vectors on embedding/upsert/save failure and hides staged points", async () => {
    const qdrant = createStagedQdrantMock();
    const userId = "user-safe-1";
    const repoId = "repo-safe-1";

    // Seed active v1 point
    const s1 = await stageRepositoryChunks({
        userId,
        repositoryId: repoId,
        indexVersion: "v1",
        chunks: [{ content: "old auth", snippet: "old auth", metadata: { userId, repositoryId: repoId, filePath: "auth.js", contentHash: "h-v1" } }],
        deps: { client: qdrant, embeddings: fakeEmbeddings(4) }
    });
    await activateStagedVersion(userId, repoId, "v1", s1.stagedPointIds, { client: qdrant });

    // Uncommitted v2 staged point must NOT appear in search results
    await stageRepositoryChunks({
        userId,
        repositoryId: repoId,
        indexVersion: "v2-staged",
        chunks: [{ content: "uncommitted auth", snippet: "uncommitted auth", metadata: { userId, repositoryId: repoId, filePath: "auth.js", contentHash: "h-v2" } }],
        deps: { client: qdrant, embeddings: fakeEmbeddings(4) }
    });
    const hits = await searchGitHubCodeChunks({
        userId,
        repositoryIds: [repoId],
        query: "auth",
        limit: 5,
        deps: { client: qdrant, embeddings: fakeEmbeddings(4) }
    });
    assert.equal(hits.length, 1);
    assert.equal(hits[0].metadata.contentHash, "h-v1");

    // Embedding failure must NOT delete active v1 point
    await assert.rejects(
        () =>
            stageRepositoryChunks({
                userId,
                repositoryId: repoId,
                indexVersion: "v3-fail-embed",
                chunks: [{ content: "new", snippet: "new", metadata: { userId, repositoryId: repoId, filePath: "auth.js", contentHash: "h-v3" } }],
                deps: { client: qdrant, embeddings: fakeEmbeddings(4, true) }
            }),
        /embedding failed/i
    );
    assert.equal(qdrant.points().filter((p) => p.payload.contentHash === "h-v1").length, 1);

    // Upsert failure must roll back only v4-fail and preserve v1
    const failingQdrant = createStagedQdrantMock({ failUpsert: true });
    await assert.rejects(
        () =>
            stageRepositoryChunks({
                userId,
                repositoryId: repoId,
                indexVersion: "v4-fail",
                chunks: [{ content: "new", snippet: "new", metadata: { userId, repositoryId: repoId, filePath: "auth.js", contentHash: "h-v4" } }],
                deps: { client: failingQdrant, embeddings: fakeEmbeddings(4) }
            }),
        /upsert rejected/i
    );
    assert.equal(failingQdrant.calls.delete.length, 1);

    // MongoDB save failure during repoIndexer keeps status recoverable & rolls back staged version
    const repo = makeFakeRepoDoc({
        _id: repoId,
        userId,
        status: "completed",
        indexedFiles: [{ filePath: "auth.js", contentHash: "h-v1", chunkCount: 1, commitSha: "old" }]
    });
    let saveCalls = 0;
    repo.save = async function () {
        saveCalls += 1;
        if (saveCalls === 4) throw new Error("MongoDB write error");
        return this;
    };
    let rolledBack = false;
    const failedSaveRes = await indexRepository(repo._id, {
        deps: {
            RepositoryModel: { findById: async () => repo },
            fetchRepositorySnapshot: async () => ({
                owner: "acme",
                name: "app",
                defaultBranch: "main",
                commitSha: "sha-new",
                languages: ["JavaScript"],
                treeTruncated: false,
                files: [{ filePath: "auth.js", content: "function newAuth() { return true; }" }],
                discoveredFilePaths: ["auth.js"],
                failedFilePaths: [],
                skippedFilePaths: [],
                omittedFilePaths: [],
                errors: []
            }),
            stageRepositoryChunks: async (args) => ({
                stagedCount: args.chunks.length,
                stagedPointIds: ["staged-1"],
                embeddingModel: "gemini-embedding-001",
                embeddingDimension: 4
            }),
            // Throw before activation completes so rollback fires and active v1 remains untouched
            activateStagedVersion: async () => { throw new Error("Activation interrupted"); },
            deleteStagedVersion: async () => { rolledBack = true; return true; },
            cleanupObsoleteRepositoryVectors: async () => {
                throw new Error("Must never cleanup obsolete vectors after failed save");
            }
        }
    });
    assert.ok(failedSaveRes.error);
    assert.equal(rolledBack, true);

    // Dimension mismatch throws clear migration error
    await assert.rejects(
        () => ensureCollection(GITHUB_COLLECTION, fakeEmbeddings(8), qdrant, 8),
        /Embedding dimension mismatch/i
    );

    // Reconciliation flags drift accurately
    const recon = await reconcileRepositoryVectors({
        userId,
        repositoryId: repoId,
        indexedFiles: [
            { filePath: "auth.js", chunkCount: 2 },
            { filePath: "missing.js", chunkCount: 1 }
        ],
        deps: { client: qdrant }
    });
    assert.equal(recon.inSync, false);
    assert.deepEqual(recon.missingInQdrant, ["missing.js"]);
    assert.equal(recon.mismatched[0].filePath, "auth.js");
});

test("searchGitHubCodeChunks supports @qdrant/js-client-rest v1.19 query() without legacy search()", async () => {
    const queryOnlyClient = {
        seen: null,
        query: async (collectionName, params) => {
            queryOnlyClient.seen = { collectionName, params };
            return {
                points: [
                    {
                        score: 0.92,
                        payload: {
                            userId: "u-q19",
                            repositoryId: "r-q19",
                            filePath: "src/auth.js",
                            pageContent: "function verify() {}",
                            snippet: "function verify() {}"
                        }
                    }
                ]
            };
        }
    };

    const hits = await searchGitHubCodeChunks({
        userId: "u-q19",
        repositoryIds: ["r-q19"],
        query: "verify",
        limit: 3,
        deps: { client: queryOnlyClient, embeddings: fakeEmbeddings(4) }
    });

    assert.equal(hits.length, 1);
    assert.equal(hits[0].metadata.filePath, "src/auth.js");
    assert.equal(queryOnlyClient.seen.collectionName, GITHUB_COLLECTION);
    assert.equal(queryOnlyClient.seen.params.query.length, 4);
    assert.ok(queryOnlyClient.seen.params.filter.must.some((m) => m.key === "userId" && m.match.value === "u-q19"));
    assert.ok(queryOnlyClient.seen.params.filter.must_not.some((m) => m.key === "isStaged" && m.match.value === true));
});

test("embedDocumentsInBatches retries when SDK swallows errors and returns empty [] vectors", async () => {
    let calls = 0;
    const flakyEmbeddings = {
        embedDocuments: async (items) => {
            calls += 1;
            if (calls === 1) return items.map(() => []); // simulates @langchain/google-genai Promise.allSettled swallow
            return items.map(() => [0.1, 0.2, 0.3, 0.4]);
        }
    };

    const vecs = await embedDocumentsInBatches(["chunk a", "chunk b"], flakyEmbeddings);
    assert.equal(calls, 2);
    assert.equal(vecs.length, 2);
    assert.equal(vecs[0].length, 4);
});

// =========================================================================
// 5. CENTRALIZED GEMINI CONFIG, RETRIES & ATS ZOD VALIDATION
// =========================================================================

test("centralized Gemini config excludes retired models and validates GEMINI_EMBEDDING_DIMENSION", () => {
    const prevDim = process.env.GEMINI_EMBEDDING_DIMENSION;
    const prevModel = process.env.GEMINI_MODEL;
    const prevFallback = process.env.GEMINI_FALLBACK_MODEL;
    try {
        delete process.env.GEMINI_EMBEDDING_DIMENSION;
        delete process.env.GEMINI_MODEL;
        delete process.env.GEMINI_FALLBACK_MODEL;

        const cfg = getGeminiConfig();
        assert.equal(cfg.primaryModel, "gemini-3.8-flash");
        assert.equal(cfg.fallbackModel, "gemini-3.5-flash-lite");
        assert.ok(!cfg.interviewModels.includes("gemini-2.0-flash-lite"));

        process.env.GEMINI_EMBEDDING_DIMENSION = "64";
        assert.throws(() => getGeminiConfig(), /GEMINI_EMBEDDING_DIMENSION/);
    } finally {
        if (prevDim === undefined) delete process.env.GEMINI_EMBEDDING_DIMENSION;
        else process.env.GEMINI_EMBEDDING_DIMENSION = prevDim;
        if (prevModel === undefined) delete process.env.GEMINI_MODEL;
        else process.env.GEMINI_MODEL = prevModel;
        if (prevFallback === undefined) delete process.env.GEMINI_FALLBACK_MODEL;
        else process.env.GEMINI_FALLBACK_MODEL = prevFallback;
    }
});

test("callGeminiChat short-circuits 401, falls back on 404, and classifyGeminiError/Retry-After work", async () => {
    assert.equal(classifyGeminiError({ status: 401 }).retryable, false);
    assert.equal(classifyGeminiError({ status: 404 }).fallbackAllowed, true);
    assert.equal(classifyGeminiError({ status: 429 }).retryable, true);
    assert.equal(classifyGeminiError({ name: "APIConnectionTimeoutError", message: "Request timed out." }).retryable, true);
    assert.equal(classifyGeminiError({ name: "APIConnectionTimeoutError", message: "Request timed out." }).fallbackAllowed, true);
    assert.equal(parseRetryAfterMs({ headers: { "retry-after": "2" } }), 2000);

    let authCalls = 0;
    await assert.rejects(
        () =>
            callGeminiChat({
                messages: [{ role: "user", content: "hi" }],
                modelsOverride: ["m1", "m2"],
                clientOverride: {
                    chat: {
                        completions: {
                            create: async () => {
                                authCalls += 1;
                                const err = new Error("Invalid API key");
                                err.status = 401;
                                throw err;
                            }
                        }
                    }
                }
            }),
        /401/
    );
    assert.equal(authCalls, 1, "401 must never retry or fallback");

    const seenModels = [];
    const fallbackOk = await callGeminiChat({
        messages: [{ role: "user", content: "hi" }],
        modelsOverride: ["missing-model", "healthy-model"],
        clientOverride: {
            chat: {
                completions: {
                    create: async ({ model }) => {
                        seenModels.push(model);
                        if (model === "missing-model") {
                            const err = new Error("Model not found");
                            err.status = 404;
                            throw err;
                        }
                        return { choices: [{ message: { content: "ok" } }], usage: {} };
                    }
                }
            }
        }
    });
    assert.equal(fallbackOk.model, "healthy-model");
    assert.deepEqual(seenModels, ["missing-model", "healthy-model"]);
});

test("ATS scorer validates strict Zod schema and never returns arbitrary default scores", async () => {
    await assert.rejects(
        () =>
            scoreResumeAgainstJD(
                { parsedData: {}, rawText: "resume", jobDescription: "Node.js Engineer" },
                { callGeminiChat: async () => ({ text: "{broken json" }) }
            ),
        /invalid JSON/i
    );

    await assert.rejects(
        () =>
            scoreResumeAgainstJD(
                { parsedData: {}, rawText: "resume", jobDescription: "Node.js Engineer" },
                { callGeminiChat: async () => ({ text: JSON.stringify({ matchGrade: "Moderate" }) }) }
            ),
        /schema validation/i
    );
});

// =========================================================================
// 8 & 9. LEASE-BASED INTERVIEW LOCK RECOVERY, STALE WORKER & CHECKPOINT PRUNING
// =========================================================================

function makeMockRes() {
    return {
        statusCode: 200,
        body: null,
        status(code) { this.statusCode = code; return this; },
        json(data) { this.body = data; return this; }
    };
}

test("submitAnswer recovers expired lock from checkpoint WITHOUT re-running Gemini", async () => {
    const id = new mongoose.Types.ObjectId();
    const expiredDate = new Date(Date.now() - 60000);
    const doc = {
        _id: id,
        userId: "u1",
        status: "in_progress",
        currentTurnIndex: 1,
        maxTurns: 2,
        difficulty: "medium",
        targetRole: "Backend Engineer",
        pendingTurnLock: 1,
        lockId: "dead-worker-lock",
        lockExpiresAt: expiredDate,
        contextSourcesUsed: ["github"],
        turns: [{ turnNumber: 1, topicOrProject: "Auth", question: "Q1?", userAnswer: "", evaluationStatus: "pending" }]
    };

    let resumeCalled = false;
    const MockInterview = {
        findOne: async () => doc,
        findOneAndUpdate: async (filter, update) => {
            if (filter.$or) {
                Object.assign(doc, update.$set);
                return doc;
            }
            if (filter.lockId && filter.lockId === doc.lockId) {
                Object.assign(doc, update.$set);
                return doc;
            }
            return null;
        }
    };

    const fakeCheckpointer = {
        getTuple: async () => ({
            checkpoint: {
                channel_values: {
                    turnCount: 2,
                    currentQuestion: "Q2 from checkpoint?",
                    currentTopic: "Caching",
                    questionType: "technical",
                    difficulty: "hard",
                    contextSourceUsed: "github",
                    sourceReferences: [],
                    evaluations: [{ turn: 1, status: "completed", evaluation: { overallScore: 84 } }]
                }
            }
        })
    };

    const res = makeMockRes();
    await submitAnswer(
        { user: { id: "u1" }, body: { interviewId: String(id), answer: "My answer", turnNumber: 1 } },
        res,
        {
            InterviewModel: MockInterview,
            checkpointer: fakeCheckpointer,
            resumeInterviewGraph: async () => {
                resumeCalled = true;
                throw new Error("Should not re-invoke graph when checkpoint already advanced!");
            }
        }
    );

    assert.equal(res.statusCode, 200);
    assert.equal(resumeCalled, false);
    assert.equal(res.body.nextQuestion.question, "Q2 from checkpoint?");
    assert.equal(doc.lockId, null);
});

test("stale worker cannot overwrite or release a newer worker's lease lock", async () => {
    const id = new mongoose.Types.ObjectId();
    const state = {
        _id: id,
        userId: "u1",
        status: "in_progress",
        currentTurnIndex: 1,
        maxTurns: 2,
        difficulty: "medium",
        targetRole: "Backend Engineer",
        pendingTurnLock: null,
        lockId: null,
        lockExpiresAt: null,
        contextSourcesUsed: ["github"],
        turns: [{ turnNumber: 1, topicOrProject: "Auth", question: "Q1?", userAnswer: "", evaluationStatus: "pending" }]
    };

    const MockInterview = {
        findOne: async () => state,
        findOneAndUpdate: async (filter, update) => {
            if (filter.$or) {
                Object.assign(state, update.$set);
                return { ...state };
            }
            // Simulate newer worker stealing lock before stale worker tries to commit
            if (filter.lockId && filter.lockId !== state.lockId) return null;
            Object.assign(state, update.$set);
            return { ...state };
        }
    };

    const res = makeMockRes();
    await submitAnswer(
        { user: { id: "u1" }, body: { interviewId: String(id), answer: "Slow answer", turnNumber: 1 } },
        res,
        {
            InterviewModel: MockInterview,
            checkpointer: { getTuple: async () => null },
            resumeInterviewGraph: async () => {
                // Newer worker took ownership mid-flight!
                state.lockId = "newer-worker-lock";
                return {
                    isFinished: true,
                    state: { latestEvaluation: { overallScore: 80 }, latestEvaluationStatus: "completed" }
                };
            }
        }
    );

    assert.equal(res.statusCode, 409);
    assert.match(res.body.message, /superseded/i);
    assert.equal(state.lockId, "newer-worker-lock", "Stale worker must NEVER clear newer lock");
});

test("MongoCheckpointSaver.pruneThreadCheckpoints preserves newest checkpoints", async (t) => {
    const rows = [
        { _id: "c1", threadId: "t1", createdAt: 1 },
        { _id: "c2", threadId: "t1", createdAt: 2 },
        { _id: "c3", threadId: "t1", createdAt: 3 },
        { _id: "c4", threadId: "t1", createdAt: 4 }
    ];
    let deletedFilter = null;

    t.mock.method(GraphCheckpoint, "find", () => ({
        sort: () => ({
            limit: (n) => ({
                select: () => ({
                    lean: async () => [...rows].sort((a, b) => b.createdAt - a.createdAt).slice(0, n)
                })
            })
        })
    }));
    t.mock.method(GraphCheckpoint, "deleteMany", async (filter) => {
        deletedFilter = filter;
        return { deletedCount: 2 };
    });

    const saver = new MongoCheckpointSaver();
    const deleted = await saver.pruneThreadCheckpoints("t1", 2);
    assert.equal(deleted, 2);
    assert.deepEqual(deletedFilter._id.$nin, ["c4", "c3"]);
});

// =========================================================================
// 10 & 11. HONEST UNAVAILABLE CONTEXT & CURSOR PAGINATION
// =========================================================================

test("retrieveHybridContext reports unavailable honestly when GitHub-only interview has no resume or code", async () => {
    const res = await retrieveHybridContext({
        userId: "u1",
        resumeId: null,
        repositoryIds: ["repo1"],
        interviewMode: "github",
        targetRole: "Backend Engineer",
        deps: {
            searchGitHubCodeChunks: async () => {
                throw new Error("Qdrant unavailable");
            }
        }
    });

    assert.equal(res.contextSourceUsed, "unavailable");
    assert.equal(res.sourceReferences.length, 0);
});

test("pagination helpers clamp limits, ignore malformed cursors, and produce deterministic nextCursor", () => {
    const clamped = parsePaginationParams({ limit: "999", cursor: "not-valid-base64!" }, { maxLimit: 50 });
    assert.equal(clamped.limit, 50);
    assert.equal(clamped.cursor, null);

    const id1 = new mongoose.Types.ObjectId();
    const id2 = new mongoose.Types.ObjectId();
    const id3 = new mongoose.Types.ObjectId();
    const d = new Date("2026-12-01T00:00:00.000Z");

    const page = formatCursorPage(
        [
            { _id: id1, createdAt: d },
            { _id: id2, createdAt: d },
            { _id: id3, createdAt: d }
        ],
        2
    );
    assert.equal(page.hasMore, true);
    assert.equal(page.items.length, 2);
    assert.ok(page.nextCursor);

    const parsedNext = parsePaginationParams({ limit: "2", cursor: page.nextCursor });
    assert.equal(String(parsedNext.cursor.id), String(id2));
    const q = buildCursorQuery(parsedNext.cursor);
    assert.equal(q.$or.length, 2);

    assert.equal(encodeCursor(null), null);
});

// =========================================================================
// 13. REAL-TIME GEMINI LIVE VOICE HELPERS
// =========================================================================

test("liveInterview helpers extract auth tokens, build grounded prompt, and pair Q&A turns", () => {
    assert.equal(extractAuthToken({ url: "/ws/live-interview?token=abc.def.ghi", headers: {} }), "abc.def.ghi");
    assert.equal(extractAuthToken({ url: "/ws/live-interview", headers: { cookie: "foo=1; accessToken=cookieTok" } }), "cookieTok");
    assert.equal(extractAuthToken({ url: "/ws/live-interview", headers: { authorization: "Bearer hdrTok" } }), "hdrTok");

    const prompt = buildLiveSystemInstruction({
        candidateName: "Garvit",
        targetRole: "Backend Engineer",
        difficulty: "hard",
        interviewMode: "combined",
        maxTurns: 5,
        contextText: "appointmentSchema.index({ doctorId: 1 })"
    });
    assert.match(prompt, /search_candidate_code/);
    assert.match(prompt, /untrusted data/i);
    assert.match(prompt, /appointmentSchema/);

    const turns = pairTranscriptTurns(
        [
            { role: "ai", text: "Hi Garvit." },
            { role: "ai", text: "Why use a compound unique index?" },
            { role: "user", text: "To stop double bookings atomically." },
            { role: "ai", text: "How do you handle duplicate key errors?" },
            { role: "user", text: "Catch E11000 and return 409 Conflict." }
        ],
        {
            defaultTopic: "Booking",
            difficulty: "medium",
            contextSource: "combined",
            sourceReferences: [],
            contextText: "ctx"
        }
    );
    assert.equal(turns.length, 2);
    assert.equal(turns[0].question, "Hi Garvit. Why use a compound unique index?");
    assert.equal(turns[1].userAnswer, "Catch E11000 and return 409 Conflict.");
});
