const crypto = require("crypto");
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
const { parsePaginationParams, buildCursorQuery, formatCursorPage } = require("../utils/pagination");

const LOCK_LEASE_MS = Math.max(Number(process.env.INTERVIEW_LOCK_LEASE_MS) || 60000, 10000);
const LOCK_RENEW_INTERVAL_MS = Math.max(Math.floor(LOCK_LEASE_MS / 3), 3000);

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
    turnNumber: z.coerce.number().int().min(1, "Explicit turnNumber is required"),
    requestId: z.string().trim().max(100).optional()
});

function recomputeFinalReport(interview) {
    const completed = (interview.turns || []).filter(
        (t) => t.evaluationStatus === "completed" && typeof t.evaluation?.overallScore === "number"
    );
    const incompleteEvaluations = (interview.turns || []).filter(
        (t) => t.evaluationStatus === "incomplete"
    ).length;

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

function serializeSourceFiles(refs = []) {
    return refs.map((r) => ({
        repositoryName: r.repositoryName,
        projectName: r.projectName,
        filePath: r.filePath,
        functionName: r.functionName,
        startLine: r.startLine,
        endLine: r.endLine,
        commitSha: r.commitSha || "",
        url: r.url || ""
    }));
}

function makeSubmissionKey(turnNumber, answer, requestId = "") {
    if (requestId) return `req:${turnNumber}:${requestId}`;
    return `ans:${turnNumber}:${crypto.createHash("sha256").update(answer).digest("hex").slice(0, 24)}`;
}

async function releaseLockIfOwned(InterviewModel, interviewId, userId, lockId) {
    if (!lockId) return;
    await InterviewModel.findOneAndUpdate(
        { _id: interviewId, userId, lockId },
        {
            $set: {
                pendingTurnLock: null,
                lockId: null,
                lockedAt: null,
                lockExpiresAt: null,
                requestId: null
            }
        }
    ).catch(() => {});
}

/**
 * Inspects persisted LangGraph checkpoint state before re-running after an expired lock.
 * Avoids re-invoking evaluation or duplicating questions if the crashed worker already saved progress.
 */
async function inspectCheckpointProgress(checkpointer, threadId, targetTurnNumber) {
    try {
        const tuple = await checkpointer.getTuple({ configurable: { thread_id: String(threadId) } });
        const values = tuple?.checkpoint?.channel_values || {};
        const ckptTurnCount = Number(values.turnCount) || 0;
        const alreadyAdvanced = ckptTurnCount > targetTurnNumber;
        const alreadyFinished = Boolean(values.finalReport);
        const evalRecord = Array.isArray(values.evaluations)
            ? values.evaluations.find((e) => e?.turn === targetTurnNumber)
            : null;
        return {
            found: Boolean(tuple),
            alreadyAdvanced,
            alreadyFinished,
            evalRecord,
            values
        };
    } catch {
        return { found: false, alreadyAdvanced: false, alreadyFinished: false, evalRecord: null, values: {} };
    }
}

/**
 * POST /api/v1/interview/start
 * Executes the compiled 7-node LangGraph (nodes 1 -> 2 -> 3 -> 4 interrupt gate).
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
                .select("_id name owner status latestCommitSha indexedFileCount totalChunkCount")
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
            resume = await Resume.findOne({ userId }).sort({ createdAt: -1, _id: -1 });
        }

        if (interviewMode === "resume" && !resume) {
            return res.status(404).json({
                success: false,
                message: "No resume found. Please upload a resume first via /api/v1/resume/upload."
            });
        }

        if (resume) {
            await indexResumeProjects(resume._id, resume.parsedData, resume.rawText, userId);
        }

        const candidateName = req.user.username || resume?.parsedData?.personalInfo?.name || "Candidate";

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

            const contextSource = qPayload.contextSource || (interviewMode === "github" ? "unavailable" : "resume");
            interview.contextSourcesUsed = [contextSource];
            interview.tokenUsage = graphRun.state?.tokenUsage || interview.tokenUsage;
            interview.turns.push({
                turnNumber: 1,
                topicOrProject: qPayload.topicOrProject || targetRole,
                questionType: qPayload.questionType || "technical",
                difficulty: qPayload.difficulty || difficulty,
                contextSource,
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
                    contextSource,
                    sourceFiles: serializeSourceFiles(qPayload.sourceReferences || []),
                    question: qPayload.question
                }
            });
        } catch (graphErr) {
            await Interview.findByIdAndDelete(interview._id).catch(() => {});
            await getDefaultCheckpointer().deleteThread(interview._id.toString()).catch(() => {});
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
 * Uses a lease-based atomic lock (`lockId` + `lockedAt` + `lockExpiresAt`) with periodic
 * heartbeat renewal, conditional release, and checkpoint recovery for expired locks.
 */
const submitAnswer = async (req, res, deps = {}) => {
    const InterviewModel = deps.InterviewModel || Interview;
    const resumeFn = deps.resumeInterviewGraph || resumeInterviewGraph;
    const checkpointer = deps.checkpointer || getDefaultCheckpointer();
    const leaseMs = deps.leaseMs || LOCK_LEASE_MS;

    let lockedInterviewId = null;
    let activeLockId = null;
    let heartbeat = null;

    try {
        const userId = req.user.id;
        const parsed = submitAnswerSchema.safeParse(req.body || {});
        if (!parsed.success) {
            return res.status(400).json({
                success: false,
                message:
                    parsed.error.issues[0]?.message ||
                    "interviewId, turnNumber, and non-empty answer are required."
            });
        }

        const { interviewId, answer, turnNumber: requestedTurnNumber, requestId = "" } = parsed.data;
        if (!mongoose.isValidObjectId(interviewId)) {
            return res.status(400).json({ success: false, message: "Invalid interviewId" });
        }

        const existing = await InterviewModel.findOne({ _id: interviewId, userId });
        if (!existing) {
            return res.status(404).json({ success: false, message: "Interview session not found." });
        }

        const submissionKey = makeSubmissionKey(requestedTurnNumber, answer, requestId);

        if (existing.status === "completed") {
            return res.status(409).json({
                success: false,
                message: "This interview session is already completed.",
                duplicate: existing.lastSubmissionKey === submissionKey
            });
        }

        if (requestedTurnNumber !== existing.currentTurnIndex) {
            return res.status(409).json({
                success: false,
                message: `Duplicate or stale submission for turn ${requestedTurnNumber}; active turn is ${existing.currentTurnIndex}.`,
                duplicate: existing.lastSubmissionKey === submissionKey
            });
        }

        const now = new Date();
        const lockId = crypto.randomUUID();
        const expiresAt = new Date(now.getTime() + leaseMs);
        const recoveringExpiredLock =
            existing.pendingTurnLock !== null &&
            existing.lockExpiresAt &&
            new Date(existing.lockExpiresAt) <= now;

        // Atomic lease acquisition: acquires if unlocked OR if prior worker's lease expired
        const locked = await InterviewModel.findOneAndUpdate(
            {
                _id: interviewId,
                userId,
                status: "in_progress",
                currentTurnIndex: requestedTurnNumber,
                $or: [
                    { pendingTurnLock: null },
                    { lockExpiresAt: { $lte: now } }
                ]
            },
            {
                $set: {
                    pendingTurnLock: requestedTurnNumber,
                    lockId,
                    lockedAt: now,
                    lockExpiresAt: expiresAt,
                    requestId: requestId || lockId
                }
            },
            { new: true }
        );

        if (!locked) {
            return res.status(409).json({
                success: false,
                message: "An answer for this question is already being processed. Please wait."
            });
        }

        lockedInterviewId = locked._id;
        activeLockId = lockId;

        // Periodic lease renewal during long-running Gemini evaluations (only if we still own lockId)
        heartbeat = setInterval(() => {
            InterviewModel.findOneAndUpdate(
                { _id: lockedInterviewId, userId, lockId: activeLockId },
                { $set: { lockExpiresAt: new Date(Date.now() + leaseMs) } }
            ).catch(() => {});
        }, Math.min(LOCK_RENEW_INTERVAL_MS, Math.max(Math.floor(leaseMs / 2), 1000)));
        if (typeof heartbeat.unref === "function") heartbeat.unref();

        const currentTurn = locked.turns[requestedTurnNumber - 1];
        if (!currentTurn) {
            throw new Error("Invalid interview turn state.");
        }

        let graphRun = null;
        if (recoveringExpiredLock) {
            const ckpt = await inspectCheckpointProgress(
                checkpointer,
                locked._id.toString(),
                requestedTurnNumber
            );
            if (ckpt.alreadyFinished || ckpt.alreadyAdvanced) {
                // Recover directly from persisted checkpoint — do NOT re-run Gemini!
                graphRun = {
                    isFinished: ckpt.alreadyFinished,
                    state: {
                        ...ckpt.values,
                        latestEvaluation: ckpt.evalRecord?.evaluation || ckpt.values.latestEvaluation || null,
                        latestEvaluationStatus: ckpt.evalRecord?.status || ckpt.values.latestEvaluationStatus || "completed",
                        latestEvaluationError: ckpt.values.latestEvaluationError || ""
                    },
                    interrupt: ckpt.alreadyFinished
                        ? null
                        : {
                              turnNumber: ckpt.values.turnCount,
                              question: ckpt.values.currentQuestion,
                              topicOrProject: ckpt.values.currentTopic,
                              questionType: ckpt.values.questionType,
                              difficulty: ckpt.values.difficulty,
                              contextSource: ckpt.values.contextSourceUsed,
                              sourceReferences: ckpt.values.sourceReferences || []
                          }
                };
            }
        }

        if (!graphRun) {
            graphRun = await resumeFn({
                threadId: locked._id.toString(),
                answer,
                checkpointer
            });
        }

        const latestEval = graphRun.state?.latestEvaluation || null;
        const latestStatus = graphRun.state?.latestEvaluationStatus || "completed";
        const latestError = graphRun.state?.latestEvaluationError || "";

        const updatedTurns = locked.turns.map((t, idx) => {
            const obj = typeof t.toObject === "function" ? t.toObject() : { ...t };
            if (idx === requestedTurnNumber - 1) {
                obj.userAnswer = answer;
                obj.evaluationStatus = latestStatus;
                obj.evaluationError = latestError;
                if (latestEval) {
                    obj.evaluation = latestEval;
                    obj.evaluatedAt = new Date();
                }
            }
            return obj;
        });

        const mergedSources = graphRun.state?.contextSourcesUsed
            ? Array.from(new Set([...(locked.contextSourcesUsed || []), ...graphRun.state.contextSourcesUsed]))
            : locked.contextSourcesUsed || [];

        const updateSet = {
            turns: updatedTurns,
            contextSourcesUsed: mergedSources,
            tokenUsage: graphRun.state?.tokenUsage || locked.tokenUsage,
            lastSubmissionKey: submissionKey,
            pendingTurnLock: null,
            lockId: null,
            lockedAt: null,
            lockExpiresAt: null,
            requestId: null
        };

        let nextPayload = null;
        let finalReport = null;

        if (graphRun.isFinished) {
            finalReport =
                graphRun.state?.finalReport ||
                recomputeFinalReport({ turns: updatedTurns, contextSourcesUsed: mergedSources });
            updateSet.status = "completed";
            updateSet.finalReport = finalReport;
        } else {
            nextPayload = graphRun.interrupt;
            const nextTurnNumber = requestedTurnNumber + 1;
            updateSet.currentTurnIndex = nextTurnNumber;
            updateSet.turns = [
                ...updatedTurns,
                {
                    turnNumber: nextTurnNumber,
                    topicOrProject: nextPayload?.topicOrProject || locked.targetRole,
                    questionType: nextPayload?.questionType || "technical",
                    difficulty: nextPayload?.difficulty || locked.difficulty,
                    contextSource: nextPayload?.contextSource || "resume",
                    retrievedContext: graphRun.state?.retrievedContext || "",
                    sourceReferences: nextPayload?.sourceReferences || [],
                    question: nextPayload?.question || "",
                    userAnswer: "",
                    evaluationStatus: "pending"
                }
            ];
        }

        // Conditional final persistence: refuse to commit if our lease was superseded by a newer worker
        const committed = await InterviewModel.findOneAndUpdate(
            { _id: locked._id, userId, lockId: activeLockId },
            { $set: updateSet },
            { new: true }
        );

        if (!committed) {
            return res.status(409).json({
                success: false,
                message: "Processing lease expired and was superseded by a newer request."
            });
        }

        // Mark lock released so catch never touches anything
        activeLockId = null;

        if (graphRun.isFinished) {
            await checkpointer.pruneThreadCheckpoints?.(locked._id.toString(), 2).catch(() => {});
            return res.status(200).json({
                success: true,
                message: "Interview completed!",
                isFinished: true,
                evaluationStatus: latestStatus,
                evaluationError: latestError,
                latestEvaluation: latestEval,
                finalReport,
                turns: committed.turns.map((t) => ({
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
                turnNumber: committed.currentTurnIndex,
                maxTurns: committed.maxTurns,
                topicOrProject: nextPayload?.topicOrProject,
                questionType: nextPayload?.questionType || "technical",
                difficulty: nextPayload?.difficulty || committed.difficulty,
                contextSource: nextPayload?.contextSource || "resume",
                sourceFiles: serializeSourceFiles(nextPayload?.sourceReferences || []),
                question: nextPayload?.question || ""
            }
        });
    } catch (error) {
        if (lockedInterviewId && activeLockId) {
            await releaseLockIfOwned(InterviewModel, lockedInterviewId, req.user.id, activeLockId);
        }
        console.error("Submit Answer Error:", error);
        return res.status(500).json({
            success: false,
            message:
                process.env.NODE_ENV === "production"
                    ? "Failed to process answer"
                    : error.message || "Failed to process answer"
        });
    } finally {
        if (heartbeat) clearInterval(heartbeat);
    }
};

/**
 * POST /api/v1/interview/:id/retry-evaluation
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
        if (!mongoose.isValidObjectId(req.params.id)) {
            return res.status(400).json({ success: false, message: "Invalid interview ID." });
        }
        const userId = req.user.id;
        const interview = await Interview.findOne({ _id: req.params.id, userId })
            .populate("resumeId", "filename parsedData.skills createdAt")
            .populate("repositoryIds", "name owner repositoryUrl languages status latestCommitSha")
            .lean();

        if (!interview) {
            return res.status(404).json({ success: false, message: "Interview session not found." });
        }

        interview.turns = (interview.turns || []).map((t) => {
            if (!t.userAnswer && t.evaluation) {
                return { ...t, evaluation: { ...t.evaluation, idealAnswer: "" } };
            }
            return t;
        });

        return res.status(200).json({ success: true, interview });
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
 * GET /api/v1/interview/my-interviews (supports backward-compatible cursor pagination)
 */
const getMyInterviews = async (req, res) => {
    try {
        const userId = req.user.id;
        const { limit, cursor } = parsePaginationParams(req.query, { defaultLimit: 30, maxLimit: 100 });
        const query = { userId, ...buildCursorQuery(cursor) };

        const rows = await Interview.find(query)
            .select("targetRole interviewMode difficulty contextSourcesUsed status currentTurnIndex maxTurns finalReport createdAt updatedAt")
            .sort({ createdAt: -1, _id: -1 })
            .limit(limit + 1)
            .lean();

        const page = formatCursorPage(rows, limit);

        return res.status(200).json({
            success: true,
            count: page.items.length,
            interviews: page.items,
            nextCursor: page.nextCursor,
            hasMore: page.hasMore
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
        if (!mongoose.isValidObjectId(req.params.id)) {
            return res.status(400).json({ success: false, message: "Invalid interview ID." });
        }
        const userId = req.user.id;
        const result = await Interview.findOneAndDelete({ _id: req.params.id, userId });

        if (!result) {
            return res.status(404).json({ success: false, message: "Interview session not found" });
        }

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
    deleteInterview,
    releaseLockIfOwned,
    inspectCheckpointProgress,
    recomputeFinalReport
};
