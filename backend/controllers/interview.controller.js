const Interview = require("../models/interview.model");
const Resume = require("../models/resume.model");
const { indexResumeProjects, retrieveProjectContext } = require("../services/vectorStore.service");
const { stepGenerateFirstQuestion, stepProcessAnswerAndAdvance } = require("../services/interviewGraph.service");

/**
 * POST /api/v1/interview/start
 * Initializes a stateful interview session, embeds resume chunks into Qdrant, and generates Question #1 via LangGraph.
 */
const startInterview = async (req, res) => {
    try {
        const userId = req.user.id;
        const { resumeId, targetRole = "Full Stack Engineer", maxTurns = 3 } = req.body;

        // 1. Locate Candidate's Resume
        let resume = null;
        if (resumeId) {
            resume = await Resume.findOne({ _id: resumeId, userId });
        } else {
            // Pick latest uploaded resume for this user
            resume = await Resume.findOne({ userId }).sort({ createdAt: -1 });
        }

        if (!resume) {
            return res.status(404).json({
                success: false,
                message: "No resume found. Please upload a resume first via /api/v1/resume/upload."
            });
        }

        const candidateName = req.user.name || resume.parsedData?.personalInfo?.name || "Candidate";

        // 2. RAG Pipeline: Ingest resume projects into Qdrant (Safe / Non-blocking)
        await indexResumeProjects(resume._id, resume.parsedData, resume.rawText);

        // 3. Retrieve relevant project context based on target role
        const projectContext = await retrieveProjectContext(
            resume._id,
            `Technical architecture and engineering projects for ${targetRole}`,
            resume.parsedData,
            2
        );

        // 4. LangGraph Engine: Generate First Question
        const { question } = await stepGenerateFirstQuestion({
            resumeId: resume._id.toString(),
            candidateName,
            targetRole,
            retrievedContext: projectContext,
            maxTurns: Number(maxTurns) || 3
        });

        // 5. Create Interview Session in MongoDB
        const interview = await Interview.create({
            userId,
            resumeId: resume._id,
            targetRole,
            maxTurns: Number(maxTurns) || 3,
            status: "in_progress",
            currentTurnIndex: 1,
            turns: [
                {
                    turnNumber: 1,
                    topicOrProject: targetRole,
                    retrievedContext: projectContext,
                    question,
                    userAnswer: ""
                }
            ]
        });

        return res.status(201).json({
            success: true,
            message: "Interview session started successfully",
            session: {
                interviewId: interview._id,
                targetRole: interview.targetRole,
                candidateName,
                currentTurn: 1,
                maxTurns: interview.maxTurns,
                question
            }
        });

    } catch (error) {
        console.error("Start Interview Error:", error);
        return res.status(500).json({
            success: false,
            message: error.message || "Failed to start interview session"
        });
    }
};

/**
 * POST /api/v1/interview/submit-answer
 * Submits candidate's answer for the current question, evaluates it via STAR schema,
 * and uses LangGraph to either ask the next question or conclude with a final report.
 */
const submitAnswer = async (req, res) => {
    try {
        const userId = req.user.id;
        const { interviewId, answer } = req.body;

        if (!interviewId || !answer || !answer.trim()) {
            return res.status(400).json({
                success: false,
                message: "interviewId and non-empty answer are required."
            });
        }

        // 1. Fetch Interview Session
        const interview = await Interview.findOne({ _id: interviewId, userId });
        if (!interview) {
            return res.status(404).json({
                success: false,
                message: "Interview session not found."
            });
        }

        if (interview.status === "completed") {
            return res.status(400).json({
                success: false,
                message: "This interview session is already completed."
            });
        }

        const currentTurnIdx = interview.currentTurnIndex - 1;
        const currentTurn = interview.turns[currentTurnIdx];

        if (!currentTurn) {
            return res.status(400).json({
                success: false,
                message: "Invalid turn state."
            });
        }

        // 2. Fetch Resume for contextual metadata
        const resume = await Resume.findById(interview.resumeId);

        // 3. Assemble historical turns for LangGraph memory
        const conversationHistory = interview.turns
            .slice(0, currentTurnIdx)
            .map(t => ({
                question: t.question,
                answer: t.userAnswer,
                score: t.evaluation?.overallScore || 0
            }));

        const existingEvaluations = interview.turns
            .slice(0, currentTurnIdx)
            .map(t => t.evaluation)
            .filter(Boolean);

        // 4. Retrieve next context via Qdrant for dynamic follow-up
        const nextContext = await retrieveProjectContext(
            interview.resumeId,
            `Candidate answered: ${answer}. Retrieve relevant project details for follow up question`,
            resume?.parsedData,
            2
        );

        // 5. Advance LangGraph Step
        const candidateName = req.user.name || "Candidate";
        const graphResult = await stepProcessAnswerAndAdvance({
            targetRole: interview.targetRole,
            candidateName,
            currentQuestion: currentTurn.question,
            userAnswer: answer,
            retrievedContext: currentTurn.retrievedContext || nextContext,
            turnCount: interview.currentTurnIndex,
            maxTurns: interview.maxTurns,
            conversationHistory,
            evaluations: existingEvaluations
        });

        // 6. Update current turn in DB with candidate's answer and STAR score
        currentTurn.userAnswer = answer;
        currentTurn.evaluation = graphResult.latestEvaluation;
        currentTurn.evaluatedAt = new Date();

        // 7. Handle Branching (Completed vs Next Turn)
        if (graphResult.isFinished) {
            interview.status = "completed";
            interview.finalReport = graphResult.finalReport;
            await interview.save();

            return res.status(200).json({
                success: true,
                message: "Interview completed!",
                isFinished: true,
                latestEvaluation: graphResult.latestEvaluation,
                finalReport: graphResult.finalReport
            });
        } else {
            // Append next turn
            interview.currentTurnIndex += 1;
            interview.turns.push({
                turnNumber: interview.currentTurnIndex,
                topicOrProject: interview.targetRole,
                retrievedContext: nextContext,
                question: graphResult.nextQuestion,
                userAnswer: ""
            });

            await interview.save();

            return res.status(200).json({
                success: true,
                message: "Answer evaluated successfully",
                isFinished: false,
                latestEvaluation: graphResult.latestEvaluation,
                nextQuestion: {
                    turnNumber: interview.currentTurnIndex,
                    maxTurns: interview.maxTurns,
                    question: graphResult.nextQuestion
                }
            });
        }

    } catch (error) {
        console.error("Submit Answer Error:", error);
        return res.status(500).json({
            success: false,
            message: error.message || "Failed to process answer"
        });
    }
};

/**
 * GET /api/v1/interview/:id
 * Fetches the full interview session details, including all turns and STAR scores.
 */
const getInterviewSession = async (req, res) => {
    try {
        const userId = req.user.id;
        const interview = await Interview.findOne({ _id: req.params.id, userId })
            .populate("resumeId", "filename parsedData.skills createdAt");

        if (!interview) {
            return res.status(404).json({
                success: false,
                message: "Interview session not found."
            });
        }

        return res.status(200).json({
            success: true,
            interview
        });

    } catch (error) {
        console.error("Get Interview Session Error:", error);
        return res.status(500).json({
            success: false,
            message: error.message || "Failed to fetch interview session"
        });
    }
};

/**
 * GET /api/v1/interview/my-interviews
 * Fetches all interview sessions for the logged-in user
 */
const getMyInterviews = async (req, res) => {
    try {
        const userId = req.user.id;
        const interviews = await Interview.find({ userId })
            .select("targetRole status currentTurnIndex maxTurns finalReport createdAt updatedAt")
            .sort({ createdAt: -1 });

        return res.status(200).json({
            success: true,
            count: interviews.length,
            interviews
        });

    } catch (error) {
        console.error("Get My Interviews Error:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to fetch interviews"
        });
    }
};

/**
 * DELETE /api/v1/interview/:id
 * Delete an interview session
 */
const deleteInterview = async (req, res) => {
    try {
        const userId = req.user.id;
        const result = await Interview.findOneAndDelete({ _id: req.params.id, userId });

        if (!result) {
            return res.status(404).json({
                success: false,
                message: "Interview session not found"
            });
        }

        return res.status(200).json({
            success: true,
            message: "Interview session deleted successfully"
        });

    } catch (error) {
        console.error("Delete Interview Error:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to delete interview session"
        });
    }
};

module.exports = {
    startInterview,
    submitAnswer,
    getInterviewSession,
    getMyInterviews,
    deleteInterview
};

