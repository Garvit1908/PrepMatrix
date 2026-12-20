const { test } = require("node:test");
const assert = require("node:assert/strict");
const { MemorySaver } = require("@langchain/langgraph");
const { buildGitHubSourceUrl } = require("../utils/githubUrl");
const { fetchRepositorySnapshot } = require("../services/githubFetcher.service");
const {
    retrieveHybridContext,
    buildDocumentFrequencyMap,
    scoreCodeChunk
} = require("../services/ragRetriever.service");
const {
    startInterviewGraph,
    resumeInterviewGraph
} = require("../services/interviewGraph.service");
const { MongoCheckpointSaver } = require("../services/mongoCheckpointer.service");
const GraphCheckpoint = require("../models/graphCheckpoint.model");
const Interview = require("../models/interview.model");
const { submitAnswer } = require("../controllers/interview.controller");

const VALID_SHA = "a".repeat(40);

test("buildGitHubSourceUrl creates commit-pinned #Lstart-Lend URLs and blocks unsafe inputs", () => {
    const url = buildGitHubSourceUrl({
        repositoryOwner: "Garvit1908",
        repositoryName: "PrepMatrix",
        commitSha: VALID_SHA,
        filePath: "backend/controllers/auth controller.js",
        startLine: 12,
        endLine: 48
    });
    assert.equal(
        url,
        `https://github.com/Garvit1908/PrepMatrix/blob/${VALID_SHA}/backend/controllers/auth%20controller.js#L12-L48`
    );

    const singleLine = buildGitHubSourceUrl({
        repositoryOwner: "Garvit1908",
        repositoryName: "PrepMatrix",
        commitSha: VALID_SHA,
        filePath: "index.js",
        startLine: 7,
        endLine: 7
    });
    assert.equal(singleLine, `https://github.com/Garvit1908/PrepMatrix/blob/${VALID_SHA}/index.js#L7`);

    // Reject invalid SHA, path traversal, or invalid owner
    assert.equal(
        buildGitHubSourceUrl({
            repositoryOwner: "Garvit1908",
            repositoryName: "PrepMatrix",
            commitSha: "main",
            filePath: "index.js",
            startLine: 1,
            endLine: 2
        }),
        ""
    );
    assert.equal(
        buildGitHubSourceUrl({
            repositoryOwner: "Garvit1908",
            repositoryName: "PrepMatrix",
            commitSha: VALID_SHA,
            filePath: "../secret.env",
            startLine: 1,
            endLine: 2
        }),
        ""
    );
});

test("retrieveHybridContext attaches commit-pinned source URLs and preserves userId filter", async () => {
    let seenUserId = null;
    const res = await retrieveHybridContext({
        userId: "user-isolation-42",
        resumeId: "res-1",
        repositoryIds: ["repo-1"],
        interviewMode: "github",
        targetRole: "Backend Engineer",
        deps: {
            searchGitHubCodeChunks: async ({ userId }) => {
                seenUserId = userId;
                return [
                    {
                        score: 0.91,
                        content: "function verifyWebhook() {}",
                        snippet: "function verifyWebhook() {}",
                        metadata: {
                            userId,
                            repositoryId: "repo-1",
                            repositoryOwner: "Garvit1908",
                            repositoryName: "MediConnect",
                            projectName: "MediConnect",
                            filePath: "controllers/payment.controller.js",
                            functionName: "verifyWebhook",
                            startLine: 18,
                            endLine: 44,
                            commitSha: VALID_SHA,
                            language: "javascript"
                        }
                    }
                ];
            }
        }
    });

    assert.equal(seenUserId, "user-isolation-42");
    assert.equal(res.sourceReferences.length, 1);
    assert.equal(
        res.sourceReferences[0].url,
        `https://github.com/Garvit1908/MediConnect/blob/${VALID_SHA}/controllers/payment.controller.js#L18-L44`
    );
});

test("githubFetcher sets maxRedirects: 0 and fails gracefully on 301/302 without retrying", async () => {
    const observedConfigs = [];
    let callCount = 0;

    await assert.rejects(
        () =>
            fetchRepositorySnapshot({
                owner: "acme",
                name: "moved-repo",
                httpClient: {
                    get: async (_url, config) => {
                        callCount += 1;
                        observedConfigs.push(config);
                        const err = new Error("Moved Permanently");
                        err.response = { status: 301, headers: { location: "https://evil.example/steal" } };
                        throw err;
                    }
                }
            }),
        /redirect \(301\)/i
    );

    assert.equal(observedConfigs[0].maxRedirects, 0);
    assert.equal(callCount, 1, "Redirects must not be retried");

    // Also verify resolved 302 response is blocked cleanly
    let resolvedCalls = 0;
    await assert.rejects(
        () =>
            fetchRepositorySnapshot({
                owner: "acme",
                name: "temp-redirect",
                httpClient: {
                    get: async (_url, config) => {
                        resolvedCalls += 1;
                        assert.equal(config.maxRedirects, 0);
                        return { status: 302, headers: { location: "https://other.example" }, data: {} };
                    }
                }
            }),
        /redirect \(302\)/i
    );
    assert.equal(resolvedCalls, 1);
});

test("IDF lexical weighting ranks rare identifiers higher than common tokens", () => {
    const chunks = [
        {
            score: 0.7,
            content: "function getUserData(user) { return user; }",
            metadata: { filePath: "utils/user.js", functionName: "getUserData" }
        },
        {
            score: 0.7,
            content: "function helperTwo(user) { return user; }",
            metadata: { filePath: "utils/profile.js", functionName: "helperTwo" }
        },
        {
            score: 0.7,
            content: "function verifyWebhookSignature(user) { return true; }",
            metadata: { filePath: "controllers/payment.js", functionName: "verifyWebhookSignature" }
        }
    ];

    const dfMap = buildDocumentFrequencyMap(chunks);
    const rareTokenSet = new Set(["verify", "webhook", "signature"]);
    const commonTokenSet = new Set(["user"]);

    const rareBoost = scoreCodeChunk(chunks[2], rareTokenSet, dfMap, chunks.length) - chunks[2].score;
    const commonBoost = scoreCodeChunk(chunks[1], commonTokenSet, dfMap, chunks.length) - chunks[1].score;
    assert.ok(rareBoost > commonBoost, `Expected rareBoost (${rareBoost}) > commonBoost (${commonBoost})`);

    // Direct head-to-head when query has both rare and common term
    const mixedQuery = new Set(["user", "verify", "webhook"]);
    const paymentScore = scoreCodeChunk(chunks[2], mixedQuery, dfMap, chunks.length);
    const userScore = scoreCodeChunk(chunks[0], mixedQuery, dfMap, chunks.length);
    assert.ok(paymentScore > userScore);
});

test("REGRESSION: resuming LangGraph does NOT regenerate the question or mismatch evaluated question", async () => {
    const checkpointer = new MemorySaver();
    let llmQuestionCalls = 0;
    const evaluatedQuestions = [];

    const deps = {
        retrieveHybridContext: async () => ({
            contextText: "const verifySignature = () => true;",
            sourceReferences: [],
            contextSourceUsed: "github"
        }),
        callGeminiChat: async () => {
            llmQuestionCalls += 1;
            // Distinct technical questions per turn, each with a unique call nonce so any accidental re-run fails immediately!
            const topics = [
                `HMAC signature validation flow across middleware and payment webhook handler (nonce #${llmQuestionCalls})?`,
                `Redis distributed locking versus MongoDB unique compound indexes under concurrent bookings (nonce #${llmQuestionCalls})?`,
                `Unexpected extra regeneration call (nonce #${llmQuestionCalls})?`
            ];
            return {
                text: topics[llmQuestionCalls - 1] || topics[2],
                usage: { promptTokens: 20, completionTokens: 10, totalTokens: 30 }
            };
        },
        evaluateAnswer: async ({ question }) => {
            evaluatedQuestions.push(question);
            return {
                evaluationStatus: "completed",
                evaluationError: "",
                usage: { promptTokens: 15, completionTokens: 10, totalTokens: 25 },
                evaluation: {
                    rubricType: "technical",
                    overallScore: 78,
                    technicalCorrectness: 80,
                    implementationUnderstanding: 78,
                    conceptualDepth: 75,
                    communicationClarity: 78,
                    strengths: ["Good explanation"],
                    missingConcepts: [],
                    incorrectStatements: [],
                    improvementSuggestions: [],
                    actionableTips: [],
                    idealAnswer: "Use HMAC-SHA256.",
                    sourceReferences: [],
                    evidenceConfidence: "high",
                    summary: "Solid."
                }
            };
        }
    };

    const startRes = await startInterviewGraph({
        threadId: "no-regen-thread",
        checkpointer,
        deps,
        initialState: {
            userId: "u1",
            resumeId: "r1",
            repositoryIds: ["repo1"],
            interviewMode: "github",
            candidateName: "Garvit",
            targetRole: "Backend Engineer",
            difficulty: "medium",
            maxTurns: 2
        }
    });

    const displayedQ1 = startRes.interrupt.question;
    assert.equal(llmQuestionCalls, 1, "Start should call Gemini exactly once for Q1");

    const resumeTurn1 = await resumeInterviewGraph({
        threadId: "no-regen-thread",
        answer: "I validate the HMAC signature server-side.",
        checkpointer,
        deps
    });

    // CRITICAL ASSERTIONS:
    // 1. Q1 was evaluated with the EXACT displayed question (NOT a regenerated nonce!)
    assert.equal(evaluatedQuestions[0], displayedQ1);
    // 2. Total Gemini question calls is 2 (one for Q1, one for Q2) — NOT 3!
    assert.equal(llmQuestionCalls, 2, "Resuming Q1 must NOT re-invoke generateQuestion for Q1");

    const displayedQ2 = resumeTurn1.interrupt.question;
    assert.notEqual(displayedQ2, displayedQ1);

    const finalRes = await resumeInterviewGraph({
        threadId: "no-regen-thread",
        answer: "I reject invalid signatures with HTTP 400.",
        checkpointer,
        deps
    });

    assert.equal(finalRes.isFinished, true);
    assert.equal(evaluatedQuestions[1], displayedQ2);
    assert.equal(llmQuestionCalls, 2, "Final resume must NOT re-invoke generateQuestion");
});

test("checkpoint recovery survives simulated backend restart with separate MongoCheckpointSaver instances", async (t) => {
    // Simulated persistent MongoDB collection surviving instance restarts
    const dbStore = new Map();
    const makeKey = (f) => `${f.threadId}|${f.checkpointNs || ""}|${f.checkpointId || ""}`;

    t.mock.method(GraphCheckpoint, "findOneAndUpdate", async (filter, update) => {
        const existing = dbStore.get(makeKey(filter)) || {
            threadId: filter.threadId,
            checkpointNs: filter.checkpointNs || "",
            checkpointId: filter.checkpointId,
            pendingWrites: [],
            createdAt: Date.now()
        };
        if (update.$set) Object.assign(existing, update.$set);
        if (update.$push?.pendingWrites?.$each) {
            existing.pendingWrites = [...(existing.pendingWrites || []), ...update.$push.pendingWrites.$each];
        }
        existing.createdAt = Date.now() + Math.random();
        dbStore.set(makeKey(filter), existing);
        return existing;
    });

    t.mock.method(GraphCheckpoint, "findOne", (query) => ({
        sort: () => ({
            lean: async () => {
                const matches = Array.from(dbStore.values()).filter(
                    (d) =>
                        d.threadId === query.threadId &&
                        d.checkpointNs === (query.checkpointNs || "") &&
                        (!query.checkpointId || d.checkpointId === query.checkpointId)
                );
                matches.sort((a, b) => b.createdAt - a.createdAt);
                return matches[0] || null;
            }
        })
    }));

    let llmCalls = 0;
    let evaluatedQuestion = "";
    const deps = {
        retrieveHybridContext: async () => ({
            contextText: "code",
            sourceReferences: [],
            contextSourceUsed: "github"
        }),
        callGeminiChat: async () => {
            llmCalls += 1;
            return { text: `Restart-safe question #${llmCalls}`, usage: {} };
        },
        evaluateAnswer: async ({ question }) => {
            evaluatedQuestion = question;
            return {
                evaluationStatus: "completed",
                evaluationError: "",
                usage: {},
                evaluation: {
                    rubricType: "technical",
                    overallScore: 90,
                    technicalCorrectness: 90,
                    implementationUnderstanding: 90,
                    conceptualDepth: 90,
                    communicationClarity: 90,
                    strengths: [],
                    missingConcepts: [],
                    incorrectStatements: [],
                    improvementSuggestions: [],
                    actionableTips: [],
                    idealAnswer: "",
                    sourceReferences: [],
                    evidenceConfidence: "high",
                    summary: ""
                }
            };
        }
    };

    // Instance A ("before restart")
    const saverBeforeRestart = new MongoCheckpointSaver();
    const startRes = await startInterviewGraph({
        threadId: "restart-thread-99",
        checkpointer: saverBeforeRestart,
        deps,
        initialState: {
            userId: "u1",
            resumeId: "r1",
            repositoryIds: ["repo1"],
            interviewMode: "github",
            candidateName: "Garvit",
            targetRole: "Backend Engineer",
            difficulty: "medium",
            maxTurns: 1
        }
    });

    assert.equal(llmCalls, 1);
    const savedQ = startRes.interrupt.question;

    // Instance B ("after restart" — completely fresh saver reading only from dbStore)
    const saverAfterRestart = new MongoCheckpointSaver();
    const resumed = await resumeInterviewGraph({
        threadId: "restart-thread-99",
        answer: "Persisted across restart.",
        checkpointer: saverAfterRestart,
        deps
    });

    assert.equal(resumed.isFinished, true);
    assert.equal(llmCalls, 1, "Must not call LLM again after restart");
    assert.equal(evaluatedQuestion, savedQ);
});

test("submitAnswer blocks duplicate concurrent requests and stale turnNumber submissions with 409", async (t) => {
    const validInterviewId = "507f1f77bcf86cd799439011";
    const fakeDoc = {
        _id: validInterviewId,
        status: "in_progress",
        currentTurnIndex: 2,
        pendingTurnLock: 2
    };

    t.mock.method(Interview, "findOne", async () => fakeDoc);
    t.mock.method(Interview, "findOneAndUpdate", async () => null); // simulates lock already held

    const makeRes = () => ({
        statusCode: 200,
        body: null,
        status(code) { this.statusCode = code; return this; },
        json(data) { this.body = data; return this; }
    });

    // 1. Stale turnNumber (client still on turn 1 while server moved to turn 2)
    const staleRes = makeRes();
    await submitAnswer(
        {
            user: { id: "u1" },
            body: { interviewId: validInterviewId, answer: "Double click retry", turnNumber: 1 }
        },
        staleRes
    );
    assert.equal(staleRes.statusCode, 409);
    assert.match(staleRes.body.message, /stale submission/i);

    // 2. Concurrent duplicate request when pendingTurnLock is already held
    const dupRes = makeRes();
    await submitAnswer(
        {
            user: { id: "u1" },
            body: { interviewId: validInterviewId, answer: "Concurrent submit", turnNumber: 2 }
        },
        dupRes
    );
    assert.equal(dupRes.statusCode, 409);
    assert.match(dupRes.body.message, /already being processed/i);
});
