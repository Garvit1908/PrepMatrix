const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
    upsertRepositoryChunks,
    searchGitHubCodeChunks,
    retrieveProjectContext,
    GITHUB_COLLECTION
} = require("../services/vectorStore.service");
const { retrieveHybridContext } = require("../services/ragRetriever.service");
const { indexRepository } = require("../services/repoIndexer.service");
const {
    evaluateAnswer,
    calculateWeightedTechnicalScore,
    calculateBehavioralScore
} = require("../services/starEvaluator.service");

function createFakeEmbeddings(dim = 4) {
    return {
        embedQuery: async () => Array(dim).fill(0.25),
        embedDocuments: async (texts) => texts.map(() => Array(dim).fill(0.25))
    };
}

function createFakeQdrant() {
    const collections = new Map();
    const calls = { search: [], delete: [], upsert: [] };

    return {
        calls,
        getCollections: async () => ({
            collections: Array.from(collections.keys()).map((name) => ({ name }))
        }),
        createCollection: async (name) => {
            collections.set(name, []);
        },
        createPayloadIndex: async () => {},
        upsert: async (name, { points }) => {
            calls.upsert.push({ name, count: points.length });
            const arr = collections.get(name) || [];
            for (const p of points) {
                const idx = arr.findIndex((x) => x.id === p.id);
                if (idx >= 0) arr[idx] = p;
                else arr.push(p);
            }
            collections.set(name, arr);
        },
        delete: async (name, payload) => {
            calls.delete.push({ name, filter: payload.filter });
        },
        search: async (name, { filter, limit }) => {
            calls.search.push({ name, filter, limit });
            const arr = collections.get(name) || [];
            const must = filter?.must || [];
            return arr
                .filter((p) =>
                    must.every((cond) => {
                        if (cond.match?.value !== undefined) return p.payload[cond.key] === cond.match.value;
                        if (cond.match?.any) return cond.match.any.includes(p.payload[cond.key]);
                        return true;
                    })
                )
                .slice(0, limit)
                .map((p) => ({ score: 0.9, payload: p.payload }));
        }
    };
}

test("Qdrant upsert + search enforces strict server-side user isolation", async () => {
    const client = createFakeQdrant();
    const embeddings = createFakeEmbeddings(6);

    await upsertRepositoryChunks({
        userId: "userA",
        repositoryId: "repoA",
        chunks: [
            {
                content: "const auth = () => {};",
                snippet: "const auth = () => {};",
                metadata: { userId: "userA", repositoryId: "repoA", filePath: "auth.js", contentHash: "h1", sourceType: "github" }
            }
        ],
        deps: { client, embeddings }
    });

    await upsertRepositoryChunks({
        userId: "userB",
        repositoryId: "repoB",
        chunks: [
            {
                content: "const secret = () => {};",
                snippet: "const secret = () => {};",
                metadata: { userId: "userB", repositoryId: "repoB", filePath: "secret.js", contentHash: "h2", sourceType: "github" }
            }
        ],
        deps: { client, embeddings }
    });

    const userAResults = await searchGitHubCodeChunks({
        userId: "userA",
        repositoryIds: ["repoA", "repoB"],
        query: "auth",
        limit: 5,
        deps: { client, embeddings }
    });

    assert.equal(userAResults.length, 1);
    assert.equal(userAResults[0].metadata.userId, "userA");
    // Confirm filter was passed directly into Qdrant search call
    const lastSearch = client.calls.search[client.calls.search.length - 1];
    assert.equal(lastSearch.name, GITHUB_COLLECTION);
    assert.ok(lastSearch.filter.must.some((m) => m.key === "userId" && m.match.value === "userA"));
});

test("retrieveProjectContext falls back gracefully when Qdrant is unavailable", async () => {
    const failingClient = { search: async () => { throw new Error("Qdrant down"); } };
    const ctx = await retrieveProjectContext(
        "res1",
        "auth",
        { projects: [{ title: "MediConnect", techStack: ["Node"], description: "Booking app" }] },
        2,
        "u1",
        { client: failingClient, embeddings: createFakeEmbeddings(4) }
    );
    assert.ok(ctx.includes("MediConnect"));
});

test("retrieveHybridContext falls back to resume when GitHub search fails", async () => {
    const result = await retrieveHybridContext({
        userId: "u1",
        resumeId: "r1",
        repositoryIds: ["repo1"],
        interviewMode: "combined",
        targetRole: "Backend Engineer",
        deps: {
            retrieveProjectContext: async () => "Resume: Built Razorpay webhook verifier.",
            searchGitHubCodeChunks: async () => { throw new Error("Qdrant timeout"); }
        }
    });

    assert.equal(result.contextSourceUsed, "fallback_resume");
    assert.ok(result.contextText.includes("Razorpay"));
    assert.equal(result.sourceReferences.length, 0);
});

test("repoIndexer skips unchanged commits and re-indexes only modified files", async () => {
    const savedState = {
        _id: "repo1",
        userId: "u1",
        resumeId: "r1",
        owner: "acme",
        name: "app",
        projectName: "App",
        defaultBranch: "main",
        latestCommitSha: "same-sha",
        lastSuccessfulCommitSha: "same-sha",
        totalChunkCount: 3,
        status: "completed",
        indexedFiles: [
            {
                filePath: "index.js",
                contentHash: "h-idx",
                chunkCount: 3,
                commitSha: "same-sha",
                indexVersion: "v1"
            }
        ],
        processingErrors: [],
        save: async function () { return this; }
    };

    const MockRepoModel = { findById: async () => savedState };

    const unchangedRes = await indexRepository("repo1", {
        deps: {
            RepositoryModel: MockRepoModel,
            fetchRepositorySnapshot: async () => ({
                owner: "acme",
                name: "app",
                defaultBranch: "main",
                commitSha: "same-sha",
                latestCommitSha: "same-sha",
                languages: ["JavaScript"],
                treeTruncated: false,
                files: [{ filePath: "index.js", content: "console.log(1);" }],
                discoveredFilePaths: ["index.js"],
                failedFilePaths: [],
                skippedFilePaths: [],
                omittedFilePaths: [],
                errors: []
            }),
            stageRepositoryChunks: async () => {
                throw new Error("Should not re-embed unchanged commit");
            }
        }
    });
    assert.equal(unchangedRes.unchanged, true);

    // Now simulate updated commit with one changed file & one confirmed deleted file
    let stagedArgs = null;
    let cleanupArgs = null;
    savedState.indexedFiles = [
        { filePath: "a.js", contentHash: "old-hash", chunkCount: 2, commitSha: "same-sha" },
        { filePath: "deleted.js", contentHash: "del-hash", chunkCount: 1, commitSha: "same-sha" }
    ];
    const updatedRes = await indexRepository("repo1", {
        deps: {
            RepositoryModel: MockRepoModel,
            fetchRepositorySnapshot: async () => ({
                owner: "acme",
                name: "app",
                defaultBranch: "main",
                commitSha: "new-sha",
                latestCommitSha: "new-sha",
                languages: ["JavaScript"],
                treeTruncated: false,
                files: [{ filePath: "a.js", content: "function fresh() { return 42; }" }],
                discoveredFilePaths: ["a.js"],
                failedFilePaths: [],
                skippedFilePaths: [],
                omittedFilePaths: [],
                errors: []
            }),
            stageRepositoryChunks: async (args) => {
                stagedArgs = args;
                return {
                    stagedCount: args.chunks.length,
                    stagedPointIds: args.chunks.map((_, i) => `pt-${i}`),
                    embeddingModel: "gemini-embedding-001",
                    embeddingDimension: 4
                };
            },
            activateStagedVersion: async () => true,
            deleteStagedVersion: async () => true,
            cleanupObsoleteRepositoryVectors: async (args) => {
                cleanupArgs = args;
                return { deletedFilesCount: 1, replacedFilesCleanedCount: 1 };
            }
        }
    });
    assert.equal(updatedRes.unchanged, false);
    assert.deepEqual(cleanupArgs.confirmedDeletedFilePaths, ["deleted.js"]);
    assert.deepEqual(cleanupArgs.replacedFilePaths, ["a.js"]);
    assert.equal(stagedArgs.chunks.length > 0, true);
    assert.equal(savedState.indexedFiles.length, 1);
    assert.equal(savedState.indexedFiles[0].filePath, "a.js");
});

test("deterministic weighted technical and behavioral score calculations", () => {
    const tech = calculateWeightedTechnicalScore({
        technicalCorrectness: 80,
        implementationUnderstanding: 60,
        conceptualDepth: 70,
        communicationClarity: 90
    });
    // 32 + 15 + 14 + 13.5 = 74.5 -> 75
    assert.equal(tech, 75);

    const beh = calculateBehavioralScore({
        situation: { score: 8, feedback: "" },
        task: { score: 8, feedback: "" },
        action: { score: 8, feedback: "" },
        result: { score: 8, feedback: "" }
    });
    assert.equal(beh, 80);
});

test("evaluator marks invalid JSON and Gemini failure as incomplete (never assigns 70)", async () => {
    const badJson = await evaluateAnswer({
        question: "Why compound index?",
        userAnswer: "To prevent double bookings.",
        questionType: "technical",
        deps: {
            callGeminiChat: async () => ({ text: "not valid json {{{", usage: {} })
        }
    });
    assert.equal(badJson.evaluationStatus, "incomplete");
    assert.equal(badJson.evaluation, null);

    const apiFail = await evaluateAnswer({
        question: "Why hash refresh tokens?",
        userAnswer: "To prevent DB leak abuse.",
        questionType: "technical",
        deps: {
            callGeminiChat: async () => { throw new Error("Gemini 503"); }
        }
    });
    assert.equal(apiFail.evaluationStatus, "incomplete");
    assert.equal(apiFail.evaluation, null);
});
