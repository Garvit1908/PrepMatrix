require("dotenv").config();
const { StateGraph, Annotation, START, END } = require("@langchain/langgraph");
const OpenAI = require("openai");
const { evaluateAnswerSTAR } = require("./starEvaluator.service");

const client = new OpenAI({
    apiKey: process.env.GEMINI_API_KEY,
    baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/"
});

/**
 * LangGraph State Annotation Schema
 */
const InterviewStateAnnotation = Annotation.Root({
    resumeId: Annotation(),
    candidateName: Annotation({ default: () => "Candidate" }),
    targetRole: Annotation({ default: () => "Software Engineer" }),
    retrievedContext: Annotation({ default: () => "" }),
    currentQuestion: Annotation({ default: () => "" }),
    userAnswer: Annotation({ default: () => "" }),
    turnCount: Annotation({
        reducer: (prev, next) => (next !== undefined ? next : prev),
        default: () => 0
    }),
    maxTurns: Annotation({ default: () => 3 }),
    conversationHistory: Annotation({
        reducer: (prev, next) => (Array.isArray(next) ? prev.concat(next) : prev),
        default: () => []
    }),
    evaluations: Annotation({
        reducer: (prev, next) => (Array.isArray(next) ? prev.concat(next) : prev),
        default: () => []
    }),
    finalReport: Annotation()
});

/**
 * Node 1: Generate Targeted Technical Question using Gemini API
 */
async function generateQuestionNode(state) {
    const isFirstQuestion = state.turnCount === 0;

    const systemPrompt = `
You are a Principal Software Engineer conducting a high-bar technical interview for a "${state.targetRole}" position.
Your job is to evaluate the candidate's deep technical competence by anchoring questions in their actual projects and experience.

Guidelines:
1. Speak professionally, directly, and like a seasoned technical interviewer.
2. If this is Question 1, ask a targeted architectural question directly grounded in their specific project details:
   - Challenge their system design, data flow, or choice of technologies.
3. If this is a follow-up question (Turn > 1), review their previous answer and conversation history:
   - Drill down into edge cases, scalability bottlenecks, failure modes, or concurrency issues they may have glossed over.
4. Keep the question crisp and focused (2-4 sentences). Do not include conversational fluff like "Hello!" or "Great to meet you". Jump directly into the technical inquiry.
`;

    const userPrompt = `
Candidate Name: ${state.candidateName}
Target Role: ${state.targetRole}
Current Turn: ${state.turnCount + 1} of ${state.maxTurns}

Relevant Resume Project Context (Retrieved via RAG):
"""
${state.retrievedContext || "Full-stack web application with modern backend and database."}
"""

Previous Interview History:
${state.conversationHistory.length > 0 
    ? state.conversationHistory.map((h, i) => `Q${i+1}: ${h.question}\nA${i+1}: ${h.answer}\nScore: ${h.score}/100`).join("\n\n")
    : "No previous questions asked yet."}

Generate Question ${state.turnCount + 1}:
`;

    const modelsToTry = ["gemini-3.8-flash", "gemini-3.5-flash-lite"];
    let response = null;
    let lastError = null;

    for (const modelName of modelsToTry) {
        try {
            response = await client.chat.completions.create({
                model: modelName,
                messages: [
                    { role: "system", content: systemPrompt },
                    { role: "user", content: userPrompt }
                ],
                temperature: 0.3
            });
            if (response && response.choices?.[0]?.message?.content) {
                break;
            }
        } catch (apiErr) {
            console.warn(`[Question Generator] ${modelName} returned error: ${apiErr.message}. Trying fallback...`);
            lastError = apiErr;
            await new Promise(r => setTimeout(r, 1000));
        }
    }

    if (!response) {
        throw new Error(`Failed to generate question: ${lastError?.message || "All models failed"}`);
    }

    const question = response.choices[0].message.content.trim();

    return {
        currentQuestion: question,
        turnCount: state.turnCount + 1
    };
}

/**
 * Node 2: Evaluate Candidate's Answer using STAR Method
 */
async function evaluateAnswerNode(state) {
    if (!state.userAnswer) {
        return {
            evaluations: []
        };
    }

    const evaluation = await evaluateAnswerSTAR({
        question: state.currentQuestion,
        projectContext: state.retrievedContext,
        userAnswer: state.userAnswer
    });

    const historyRecord = {
        question: state.currentQuestion,
        answer: state.userAnswer,
        score: evaluation.overallScore,
        turn: state.turnCount
    };

    return {
        evaluations: [evaluation],
        conversationHistory: [historyRecord]
    };
}

/**
 * Node 3: Compile Final Performance Report
 */
async function generateReportNode(state) {
    const scores = state.evaluations.map(e => e.overallScore || 0);
    const avgScore = scores.length > 0 
        ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) 
        : 0;

    let verdict = "Needs Improvement";
    if (avgScore >= 80) verdict = "Strong Hire (Exceeds Bar)";
    else if (avgScore >= 65) verdict = "Hire (Meets Bar)";
    else if (avgScore >= 50) verdict = "Borderline / Needs More System Depth";

    const allStrengths = state.evaluations.flatMap(e => e.strengths || []).slice(0, 4);
    const allTips = state.evaluations.flatMap(e => e.actionableTips || []).slice(0, 3);

    return {
        finalReport: {
            averageScore: avgScore,
            verdict,
            keyStrengths: allStrengths,
            priorityImprovements: allTips
        }
    };
}

/**
 * Conditional Edge: Check whether to continue interview loop or finish
 */
function routeInterview(state) {
    if (state.turnCount >= state.maxTurns) {
        return "generateReport";
    }
    return "generateQuestion";
}

/**
 * Assemble and Compile the LangGraph
 */
function buildInterviewGraph() {
    const workflow = new StateGraph(InterviewStateAnnotation)
        .addNode("generateQuestion", generateQuestionNode)
        .addNode("evaluateAnswer", evaluateAnswerNode)
        .addNode("generateReport", generateReportNode)
        
        .addEdge(START, "generateQuestion")
        .addEdge("generateQuestion", "evaluateAnswer")
        .addConditionalEdges("evaluateAnswer", routeInterview, {
            generateQuestion: "generateQuestion",
            generateReport: "generateReport"
        })
        .addEdge("generateReport", END);

    return workflow.compile();
}

/**
 * Step-by-Step Helpers for Express Controller Integration
 */
async function stepGenerateFirstQuestion({ resumeId, candidateName, targetRole, retrievedContext, maxTurns = 3 }) {
    const graph = buildInterviewGraph();
    const initialState = {
        resumeId,
        candidateName,
        targetRole,
        retrievedContext,
        maxTurns,
        turnCount: 0,
        conversationHistory: [],
        evaluations: []
    };

    const res = await generateQuestionNode(initialState);
    return {
        question: res.currentQuestion,
        turnCount: res.turnCount
    };
}

async function stepProcessAnswerAndAdvance({
    targetRole,
    candidateName,
    currentQuestion,
    userAnswer,
    retrievedContext,
    turnCount,
    maxTurns,
    conversationHistory = [],
    evaluations = []
}) {
    const currentState = {
        targetRole,
        candidateName,
        currentQuestion,
        userAnswer,
        retrievedContext,
        turnCount,
        maxTurns,
        conversationHistory,
        evaluations
    };

    // 1. Evaluate latest answer via STAR
    const evalResult = await evaluateAnswerNode(currentState);
    const newEvaluations = evaluations.concat(evalResult.evaluations);
    const newHistory = conversationHistory.concat(evalResult.conversationHistory);

    // 2. Check if reached max turns
    if (turnCount >= maxTurns) {
        const report = await generateReportNode({ evaluations: newEvaluations });
        return {
            isFinished: true,
            latestEvaluation: evalResult.evaluations[0],
            finalReport: report.finalReport
        };
    }

    // 3. Generate Next Question
    const nextQState = {
        ...currentState,
        turnCount,
        conversationHistory: newHistory,
        evaluations: newEvaluations
    };

    const nextQ = await generateQuestionNode(nextQState);

    return {
        isFinished: false,
        latestEvaluation: evalResult.evaluations[0],
        nextQuestion: nextQ.currentQuestion,
        turnCount: nextQ.turnCount
    };
}

module.exports = {
    buildInterviewGraph,
    stepGenerateFirstQuestion,
    stepProcessAnswerAndAdvance
};
