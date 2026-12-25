const { test } = require("node:test");
const assert = require("node:assert/strict");
const { MemorySaver } = require("@langchain/langgraph");
const {
    startInterviewGraph,
    resumeInterviewGraph,
    isQuestionTooSimilar
} = require("../services/interviewGraph.service");

test("compiled 7-node LangGraph runs end-to-end with interrupt/resume and generates report", async () => {
    const checkpointer = new MemorySaver();
    let questionCounter = 0;

    const deps = {
        retrieveHybridContext: async ({ currentTopic }) => ({
            contextText: `[CODE] appointmentSchema.index({ doctorId: 1, slotDate: 1, slotTime: 1 }, { unique: true }); (${currentTopic})`,
            sourceReferences: [
                {
                    repositoryId: "repo1",
                    repositoryName: "Garvit1908/MediConnect",
                    projectName: "MediConnect",
                    filePath: "models/appointment.model.js",
                    functionName: "appointmentSchema",
                    startLine: 10,
                    endLine: 16,
                    commitSha: "abc1234",
                    language: "javascript",
                    snippet: "appointmentSchema.index({ doctorId: 1, slotDate: 1, slotTime: 1 }, { unique: true });"
                }
            ],
            contextSourceUsed: "combined"
        }),
        callGeminiChat: async () => {
            questionCounter += 1;
            const qs = [
                "In appointment.model.js, why did you enforce a compound unique index at the database level?",
                "How does your auth controller handle two simultaneous refresh token requests?"
            ];
            return {
                text: qs[(questionCounter - 1) % qs.length],
                usage: { promptTokens: 50, completionTokens: 25, totalTokens: 75 }
            };
        },
        evaluateAnswer: async ({ sourceReferences }) => ({
            evaluationStatus: "completed",
            evaluationError: "",
            usage: { promptTokens: 40, completionTokens: 20, totalTokens: 60 },
            evaluation: {
                rubricType: "technical",
                overallScore: 86,
                technicalCorrectness: 88,
                implementationUnderstanding: 85,
                conceptualDepth: 84,
                communicationClarity: 86,
                strengths: ["Clear understanding of race conditions"],
                missingConcepts: ["Mention E11000 handling"],
                incorrectStatements: [],
                improvementSuggestions: ["Handle duplicate key errors cleanly"],
                actionableTips: ["Handle duplicate key errors cleanly"],
                idealAnswer: "Use MongoDB unique compound index to enforce atomicity across concurrent requests.",
                sourceReferences,
                evidenceConfidence: "high",
                summary: "Strong answer."
            }
        })
    };

    // Start: executes Node 1 -> Node 2 -> Node 3 -> interrupt
    const startRes = await startInterviewGraph({
        threadId: "session-test-1",
        checkpointer,
        deps,
        initialState: {
            userId: "user1",
            resumeId: "res1",
            repositoryIds: ["repo1"],
            interviewMode: "combined",
            candidateName: "Garvit",
            targetRole: "Backend Engineer",
            difficulty: "medium",
            maxTurns: 2
        }
    });

    assert.equal(startRes.isFinished, false);
    assert.equal(startRes.interrupt.turnNumber, 1);
    assert.equal(startRes.interrupt.contextSource, "combined");
    assert.equal(startRes.interrupt.sourceReferences[0].filePath, "models/appointment.model.js");

    // Resume Turn 1 -> Node 4 -> Node 5 (difficulty steps up to hard because score >= 82!) -> Node 2 -> Node 3 -> interrupt
    const turn2Res = await resumeInterviewGraph({
        threadId: "session-test-1",
        answer: "Database constraints stay atomic under concurrent requests.",
        checkpointer,
        deps
    });

    assert.equal(turn2Res.isFinished, false);
    assert.equal(turn2Res.interrupt.turnNumber, 2);
    assert.equal(turn2Res.interrupt.difficulty, "hard");

    // Resume Turn 2 -> Node 4 -> Node 5 -> conditional edge -> Node 6 (generateReport) -> END
    const finalRes = await resumeInterviewGraph({
        threadId: "session-test-1",
        answer: "Atomic findOneAndUpdate with a grace window handles concurrent refresh requests.",
        checkpointer,
        deps
    });

    assert.equal(finalRes.isFinished, true);
    assert.equal(finalRes.state.finalReport.averageScore, 86);
    assert.equal(finalRes.state.finalReport.verdict, "Strong Hire (Exceeds Bar)");
    assert.equal(finalRes.state.finalReport.topicBreakdown.length, 2);
    assert.ok(finalRes.state.tokenUsage.totalTokens > 0);
});

test("anti-repetition helper flags near-identical questions", () => {
    const asked = ["Why did you use a compound unique index in appointment.model.js?"];
    assert.equal(isQuestionTooSimilar("Why did you use a compound unique index in appointment.model.js?", asked), true);
    assert.equal(isQuestionTooSimilar("How do you retry failed webhook events in payment.controller.js?", asked), false);
});
