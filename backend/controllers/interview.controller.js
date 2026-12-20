const mongoose = require("mongoose");
const { z } = require("zod");
const Interview = require("../models/interview.model");
const Resume = require("../models/resume.model");
const Repository = require("../models/repository.model");
const { indexResumeProjects } = require("../services/vectorStore.service");
const {
    startInterviewGraph,
    resumeInterviewGraph,
    getDefaultCheckpointer
} = require("../services/interviewGraph.service");
const { evaluateAnswer } = require("../services/starEvaluator.service");

const startInterviewSchema = z.object({
    resumeId: z.string().optional().nullable(),
    repositoryIds: z.array(z.string()).optional().default([]),
    interviewMode: z.enum(["resume", "github", "combined"]).optional().default("resume"),
    targetRole: z.string().trim().min(2).max(120).optional().default("Full Stack Engineer"),
    difficulty: z.enum(["easy", "medium", "hard"]).optional().default("medium"),
    maxTurns: z.coerce.number().int().min(1).max(10).optional().default(3)
});

const submitAnswerSchema = z.object({
    interviewId: z.string().min(1),
    answer: z.string().trim().min(1, "Non-empty answer is required").max(8000),
    turnNumber: z.coerce.number().int().min(1).optional()
});

function recomputeFinalReport(interview) {
    const completed = interview.turns.filter(
        (t) => t.evaluationStatus === "completed" && typeof t.evaluation?.overallScore === "number"
    );
    const incompleteEvaluations = interview.turns.filter((t) => t.evaluationStatus === "incomplete").length;

    const averageScore =
        completed.length > 0
            ? Math.round(completed.reduce((acc, t) => acc + t.evaluation.overallScore, 0) / completed.length)
            : 0;

    let verdict = "Incomplete Evaluation";
    if (completed.length > 0) {
        if (averageScore >= 80) verdict = "Strong Hire (Exceeds Bar)";
        else if (averageScore >= 65) verdict = "Hire (Meets Bar)";
        else if (averageScore >= 50) verdict = "Borderline (Needs More Depth)";
        else verdict = "Needs Improvement";
    }

    const topicMap = new Map();
    for (const t of completed) {
        const key = t.topicOrProject || "General Technical";
        const cur = topicMap.get(key) || { sum: 0, count: 0 };
        cur.sum += t.evaluation.overallScore;
        cur.count += 1;
        topicMap.set(key, cur);
    }

    return {
        averageScore,
        verdict,
        keyStrengths: Array.from(new Set(completed.flatMap((t) => t.evaluation?.strengths || []))).slice(0, 5),
        priorityImprovements: Array.from(
            new Set(
                completed.flatMap(
                    (t) => t.evaluation?.improvementSuggestions || t.evaluation?.actionableTips || []
                )
            )
        ).slice(0, 5),
        areasForPreparation: Array.from(
            new Set(completed.flatMap((t) => t.evaluation?.missingConcepts || []))
        ).slice(0, 6),
        incompleteEvaluations,
        topicBreakdown: Array.from(topicMap.entries()).map(([topic, v]) => ({
            topic,
            averageScore: Math.round(v.sum / v.count),
            questionsCount: v.count
        })),
        contextSourcesUsed: interview.contextSourcesUsed || []
    };
}

/**
 * POST /api/v1/interview/start
 * Executes the compiled 6-node LangGraph (Nodes 1 -> 2 -> 3) and pauses via MongoDB checkpoint.
 */
const startInterview = async (req, res) => {
    try {
        const userId = req.user.id;
        const parsed = startInterviewSchema.safeParse(req.body || {});
        if (!parsed.success) {
            return res.status(400).json({
                success: false,
                message: parsed.error.issues[0]?.message || "Invalid interview configuration"
            });
        }

        const {
            resumeId,
            repositoryIds,
            interviewMode,
            targetRole,
            difficulty,
            maxTurns
        } = parsed.data;

        // 1. Validate repositories (if provided) and enforce ownership
        let validRepos = [];
        if (repositoryIds.length > 0) {
            for (const id of repositoryIds) {
                if (!mongoose.isValidObjectId(id)) {
                    return res.status(400).json({ success: false, message: `Invalid repository ID: ${id}` });
                }
            }
            validRepos = await Repository.find({
                _id: { $in: repositoryIds },
                userId
            })
                .select("_id name owner status latestCommitSha")
                .lean();

            if (validRepos.length !== new Set(repositoryIds).size) {
                return res.status(404).json({
                    success: false,
                    message: "One or more selected repositories were not found."
                });
            }
        }

        if (interviewMode === "github" && validRepos.length === 0) {
            return res.status(400).json({
                success: false,
                message: "Select at least one indexed GitHub repository for GitHub Code-Based mode."
            });
        }

        // 2. Locate candidate's resume (optional in pure GitHub mode)
        let resume = null;
        if (resumeId) {
            if (!mongoose.isValidObjectId(resumeId)) {
                return res.status(400).json({ success: false, message: "Invalid resumeId" });
            }
            resume = await Resume.findOne({ _id: resumeId, userId });
            if (!resume) {
                return res.status(404).json({ success: false, message: "Resume not found." });
            }
        } else if (interviewMode !== "github") {
            resume = await Resume.findOne({ userId }).sort({ createdAt: -1 });
        }

        if (interviewMode === "resume" && !resume) {
            return res.status(404).json({
                success: false,
                message: "No resume found. Please upload a resume first via /api/v1/resume/upload."
            });
        }

        // Ensure resume chunks are indexed with userId metadata when resume is present
        if (resume) {
            await indexResumeProjects(resume._id, resume.parsedData, resume.rawText, userId);
        }

        const candidateName = req.user.username || resume?.parsedData?.personalInfo?.name || "Candidate";

        // 3. Create session document first so its _id becomes the isolated LangGraph thread_id
        const interview = await Interview.create({
            userId,
            resumeId: resume?._id || null,
            repositoryIds: validRepos.map((r) => r._id),
            interviewMode,
            difficulty,
            targetRole,
            maxTurns,
            status: "in_progress",
            currentTurnIndex: 1,
            turns: []
        });

        try {
            // 4. Execute compiled LangGraph (Nodes 1 -> 2 -> 3 -> interrupt)
            const graphRun = await startInterviewGraph({
                threadId: interview._id.toString(),
                initialState: {
                    userId: userId.toString(),
                    resumeId: resume?._id?.toString() || "",
                    repositoryIds: validRepos.map((r) => r._id.toString()),
                    interviewMode,
                    candidateName,
                    targetRole,
                    difficulty,
                    maxTurns,
                    parsedDataFallback: resume?.parsedData || null,
                    turnCount: 0
                }
            });

            const qPayload = graphRun.interrupt;
            if (!qPayload?.question) {
                throw new Error("Interview graph did not produce an initial question.");
            }

            interview.contextSourcesUsed = [qPayload.contextSource || "resume"];
            interview.tokenUsage = graphRun.state?.tokenUsage || interview.tokenUsage;
            interview.turns.push({
                turnNumber: 1,
                topicOrProject: qPayload.topicOrProject || targetRole,
                questionType: qPayload.questionType || "technical",
                difficulty: qPayload.difficulty || difficulty,
                contextSource: qPayload.contextSource || "resume",
                retrievedContext: graphRun.state?.retrievedContext || "",
                sourceReferences: qPayload.sourceReferences || [],
                question: qPayload.question,
                userAnswer: "",
                evaluationStatus: "pending"
            });
            await interview.save();

            return res.status(201).json({
                success: true,
                message: "Interview session started successfully",
                session: {
                    interviewId: interview._id,
                    targetRole: interview.targetRole,
                    interviewMode: interview.interviewMode,
                    difficulty: qPayload.difficulty || difficulty,
                    candidateName,
                    currentTurn: 1,
                    maxTurns: interview.maxTurns,
                    topicOrProject: qPayload.topicOrProject,
                    questionType: qPayload.questionType || "technical",
                    contextSource: qPayload.contextSource || "resume",
                    sourceFiles: (qPayload.sourceReferences || []).map((r) => ({
                        repositoryName: r.repositoryName,
                        projectName: r.projectName,
                        filePath: r.filePath,
                        functionName: r.functionName,
                        startLine: r.startLine,
                        endLine: r.endLine,
                        commitSha: r.commitSha || "",
                        url: r.url || ""
                    })),
                    question: qPayload.question
                }
            });
        } catch (graphErr) {
            await Interview.findByIdAndDelete(interview._id).catch(() => {});
            throw graphErr;
        }
    } catch (error) {
        console.error("Start Interview Error:", error);
        return res.status(500).json({
            success: false,
            message:
                process.env.NODE_ENV === "production"
                    ? "Failed to start interview session"
                    : error.message || "Failed to start interview session"
        });
    }
};

/**
 * POST /api/v1/interview/submit-answer
 * Uses an atomic lock to prevent duplicate submissions from advancing multiple turns.
 * Resumes the paused compiled LangGraph via `Command({ resume: answer })`.
 */
const submitAnswer = async (req, res) => {
    let lockedInterviewId = null;
    try {
        const userId = req.user.id;
        const parsed = submitAnswerSchema.safeParse(req.body || {});
        if (!parsed.success) {
            return res.status(400).json({
                success: false,
                message: parsed.error.issues[0]?.message || "interviewId and non-empty answer are required."
            });
        }

        const { interviewId, answer, turnNumber: requestedTurnNumber } = parsed.data;
        if (!mongoose.isValidObjectId(interviewId)) {
            return res.status(400).json({ success: false, message: "Invalid interviewId" });
        }

        // Atomic duplicate-submission guard
        const existing = await Interview.findOne({ _id: interviewId, userId });
        if (!existing) {
            return res.status(404).json({ success: false, message: "Interview session not found." });
        }
        if (existing.status === "completed") {
            return res.status(400).json({ success: false, message: "This interview session is already completed." });
        }
        if (requestedTurnNumber !== undefined && requestedTurnNumber !== existing.currentTurnIndex) {
            return res.status(409).json({
                success: false,
                message: `Duplicate or stale submission for turn ${requestedTurnNumber}; active turn is ${existing.currentTurnIndex}.`
            });
        }

        const turnNumber = existing.currentTurnIndex;
        const locked = await Interview.findOneAndUpdate(
            {
                _id: interviewId,
                userId,
                status: "in_progress",
                currentTurnIndex: turnNumber,
                pendingTurnLock: null
            },
            { $set: { pendingTurnLock: turnNumber } },
            { new: true }
        );

        if (!locked) {
            return res.status(409).json({
                success: false,
                message: "An answer for this question is already being processed. Please wait."
            });
        }
        lockedInterviewId = locked._id;

        const currentTurn = locked.turns[turnNumber - 1];
        if (!currentTurn) {
            throw new Error("Invalid interview turn state.");
        }

        // Resume compiled LangGraph from MongoDB checkpoint
        const graphRun = await resumeInterviewGraph({
            threadId: locked._id.toString(),
            answer
        });

        const latestEval = graphRun.state?.latestEvaluation || null;
        const latestStatus = graphRun.state?.latestEvaluationStatus || "completed";
        const latestError = graphRun.state?.latestEvaluationError || "";

        currentTurn.userAnswer = answer;
        currentTurn.evaluationStatus = latestStatus;
        currentTurn.evaluationError = latestError;
        if (latestEval) {
            currentTurn.evaluation = latestEval;
            currentTurn.evaluatedAt = new Date();
        }

        if (graphRun.state?.contextSourcesUsed) {
            locked.contextSourcesUsed = Array.from(
                new Set([...(locked.contextSourcesUsed || []), ...graphRun.state.contextSourcesUsed])
            );
        }
        if (graphRun.state?.tokenUsage) {
            locked.tokenUsage = graphRun.state.tokenUsage;
        }
        locked.pendingTurnLock = null;

        if (graphRun.isFinished) {
            locked.status = "completed";
            locked.finalReport = graphRun.state?.finalReport || recomputeFinalReport(locked);
            await locked.save();

            return res.status(200).json({
                success: true,
                message: "Interview completed!",
                isFinished: true,
                evaluationStatus: latestStatus,
                evaluationError: latestError,
                latestEvaluation: latestEval,
                finalReport: locked.finalReport,
                turns: locked.turns.map((t) => ({
                    turnNumber: t.turnNumber,
                    topicOrProject: t.topicOrProject,
                    questionType: t.questionType,
                    difficulty: t.difficulty,
                    contextSource: t.contextSource,
                    sourceReferences: t.sourceReferences,
                    question: t.question,
                    userAnswer: t.userAnswer,
                    evaluationStatus: t.evaluationStatus,
                    evaluationError: t.evaluationError,
                    evaluation: t.evaluation
                }))
            });
        }

        const nextPayload = graphRun.interrupt;
        locked.currentTurnIndex += 1;
        locked.turns.push({
            turnNumber: locked.currentTurnIndex,
            topicOrProject: nextPayload?.topicOrProject || locked.targetRole,
            questionType: nextPayload?.questionType || "technical",
            difficulty: nextPayload?.difficulty || locked.difficulty,
            contextSource: nextPayload?.contextSource || "resume",
            retrievedContext: graphRun.state?.retrievedContext || "",
            sourceReferences: nextPayload?.sourceReferences || [],
            question: nextPayload?.question || "",
            userAnswer: "",
            evaluationStatus: "pending"
        });
        await locked.save();

        return res.status(200).json({
            success: true,
            message:
                latestStatus === "incomplete"
                    ? "Answer saved, but evaluation could not complete. You can retry evaluation."
                    : "Answer evaluated successfully",
            isFinished: false,
            evaluationStatus: latestStatus,
            evaluationError: latestError,
            latestEvaluation: latestEval,
            nextQuestion: {
                turnNumber: locked.currentTurnIndex,
                maxTurns: locked.maxTurns,
                topicOrProject: nextPayload?.topicOrProject,
                questionType: nextPayload?.questionType || "technical",
                difficulty: nextPayload?.difficulty || locked.difficulty,
                contextSource: nextPayload?.contextSource || "resume",
                sourceFiles: (nextPayload?.sourceReferences || []).map((r) => ({
                    repositoryName: r.repositoryName,
                    projectName: r.projectName,
                    filePath: r.filePath,
                    functionName: r.functionName,
                    startLine: r.startLine,
                    endLine: r.endLine,
                    commitSha: r.commitSha || "",
                    url: r.url || ""
                })),
                question: nextPayload?.question || ""
            }
        });
    } catch (error) {
        if (lockedInterviewId) {
            await Interview.findByIdAndUpdate(lockedInterviewId, {
                $set: { pendingTurnLock: null }
            }).catch(() => {});
        }
        console.error("Submit Answer Error:", error);
        return res.status(500).json({
            success: false,
            message:
                process.env.NODE_ENV === "production"
                    ? "Failed to process answer"
                    : error.message || "Failed to process answer"
        });
    }
};

/**
 * POST /api/v1/interview/:id/retry-evaluation
 * Controlled retry for any turn whose AI evaluation failed and was marked `incomplete`.
 */
const retryEvaluation = async (req, res) => {
    try {
        const userId = req.user.id;
        const { id } = req.params;
        const turnNumber = Number(req.body?.turnNumber);

        if (!mongoose.isValidObjectId(id) || !turnNumber) {
            return res.status(400).json({ success: false, message: "Valid interview ID and turnNumber are required." });
        }

        const interview = await Interview.findOne({ _id: id, userId });
        if (!interview) {
            return res.status(404).json({ success: false, message: "Interview session not found." });
        }

        const turn = interview.turns.find((t) => t.turnNumber === turnNumber);
        if (!turn || !turn.userAnswer) {
            return res.status(404).json({ success: false, message: "Answered turn not found." });
        }
        if (turn.retryCount >= 3) {
            return res.status(429).json({ success: false, message: "Maximum evaluation retry limit reached for this turn." });
        }

        turn.retryCount = (turn.retryCount || 0) + 1;

        const evalRes = await evaluateAnswer({
            question: turn.question,
            projectContext: turn.retrievedContext,
            userAnswer: turn.userAnswer,
            questionType: turn.questionType,
            sourceReferences: turn.sourceReferences
        });

        turn.evaluationStatus = evalRes.evaluationStatus;
        turn.evaluationError = evalRes.evaluationError || "";
        if (evalRes.evaluation) {
            turn.evaluation = evalRes.evaluation;
            turn.evaluatedAt = new Date();
        }

        if (interview.status === "completed") {
            interview.finalReport = recomputeFinalReport(interview);
        }

        await interview.save();

        return res.status(200).json({
            success: true,
            evaluationStatus: turn.evaluationStatus,
            evaluationError: turn.evaluationError,
            evaluation: turn.evaluation,
            finalReport: interview.finalReport
        });
    } catch (error) {
        return res.status(500).json({
            success: false,
            message: process.env.NODE_ENV === "production" ? "Retry failed" : error.message
        });
    }
};

/**
 * GET /api/v1/interview/:id
 */
const getInterviewSession = async (req, res) => {
    try {
        const userId = req.user.id;
        const interview = await Interview.findOne({ _id: req.params.id, userId })
            .populate("resumeId", "filename parsedData.skills createdAt")
            .populate("repositoryIds", "name owner repositoryUrl languages status latestCommitSha");

        if (!interview) {
            return res.status(404).json({ success: false, message: "Interview session not found." });
        }

        // Hide idealAnswer for any unanswered turn
        const safeObj = interview.toObject();
        safeObj.turns = (safeObj.turns || []).map((t) => {
            if (!t.userAnswer && t.evaluation) {
                return { ...t, evaluation: { ...t.evaluation, idealAnswer: "" } };
            }
            return t;
        });

        return res.status(200).json({ success: true, interview: safeObj });
    } catch (error) {
        console.error("Get Interview Session Error:", error);
        return res.status(500).json({
            success: false,
            message:
                process.env.NODE_ENV === "production"
                    ? "Failed to fetch interview session"
                    : error.message || "Failed to fetch interview session"
        });
    }
};

/**
 * GET /api/v1/interview/my-interviews
 */
const getMyInterviews = async (req, res) => {
    try {
        const userId = req.user.id;
        const interviews = await Interview.find({ userId })
            .select("targetRole interviewMode difficulty contextSourcesUsed status currentTurnIndex maxTurns finalReport createdAt updatedAt")
            .sort({ createdAt: -1 });

        return res.status(200).json({
            success: true,
            count: interviews.length,
            interviews
        });
    } catch (error) {
        console.error("Get My Interviews Error:", error);
        return res.status(500).json({ success: false, message: "Failed to fetch interviews" });
    }
};

/**
 * DELETE /api/v1/interview/:id
 */
const deleteInterview = async (req, res) => {
    try {
        const userId = req.user.id;
        const result = await Interview.findOneAndDelete({ _id: req.params.id, userId });

        if (!result) {
            return res.status(404).json({ success: false, message: "Interview session not found" });
        }

        // Clean up persisted LangGraph checkpoints for this session
        await getDefaultCheckpointer().deleteThread(result._id.toString()).catch(() => {});

        return res.status(200).json({
            success: true,
            message: "Interview session deleted successfully"
        });
    } catch (error) {
        console.error("Delete Interview Error:", error);
        return res.status(500).json({ success: false, message: "Failed to delete interview session" });
    }
};

module.exports = {
    startInterview,
    submitAnswer,
    retryEvaluation,
    getInterviewSession,
    getMyInterviews,
    deleteInterview
};
