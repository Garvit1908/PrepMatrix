const mongoose = require("mongoose");

const SourceReferenceSchema = new mongoose.Schema(
    {
        repositoryId: { type: String, default: "" },
        repositoryName: { type: String, default: "" },
        projectName: { type: String, default: "" },
        filePath: { type: String, default: "" },
        functionName: { type: String, default: "module" },
        startLine: { type: Number, default: 1 },
        endLine: { type: Number, default: 1 },
        commitSha: { type: String, default: "" },
        url: { type: String, default: "" },
        language: { type: String, default: "text" },
        snippet: { type: String, default: "" }
    },
    { _id: false }
);

const TurnSchema = new mongoose.Schema(
    {
        turnNumber: {
            type: Number,
            required: true
        },
        topicOrProject: {
            type: String,
            default: "General Technical"
        },
        questionType: {
            type: String,
            enum: ["technical", "behavioral"],
            default: "technical"
        },
        difficulty: {
            type: String,
            enum: ["easy", "medium", "hard"],
            default: "medium"
        },
        contextSource: {
            type: String,
            enum: ["resume", "github", "combined", "fallback_resume", "unavailable"],
            default: "resume"
        },
        retrievedContext: {
            type: String,
            default: ""
        },
        sourceReferences: [SourceReferenceSchema],
        question: {
            type: String,
            required: true
        },
        userAnswer: {
            type: String,
            default: ""
        },
        evaluationStatus: {
            type: String,
            enum: ["pending", "completed", "incomplete"],
            default: "pending"
        },
        evaluationError: {
            type: String,
            default: ""
        },
        retryCount: {
            type: Number,
            default: 0
        },
        evaluation: {
            rubricType: {
                type: String,
                enum: ["technical", "behavioral"],
                default: "technical"
            },
            overallScore: {
                type: Number,
                default: null,
                min: 0,
                max: 100
            },
            // Technical weighted rubric (40 / 25 / 20 / 15)
            technicalCorrectness: { type: Number, default: null, min: 0, max: 100 },
            implementationUnderstanding: { type: Number, default: null, min: 0, max: 100 },
            conceptualDepth: { type: Number, default: null, min: 0, max: 100 },
            communicationClarity: { type: Number, default: null, min: 0, max: 100 },
            // Behavioral STAR rubric (preserved for backward compatibility)
            starBreakdown: {
                situation: {
                    score: { type: Number, default: 0 },
                    feedback: { type: String, default: "" }
                },
                task: {
                    score: { type: Number, default: 0 },
                    feedback: { type: String, default: "" }
                },
                action: {
                    score: { type: Number, default: 0 },
                    feedback: { type: String, default: "" }
                },
                result: {
                    score: { type: Number, default: 0 },
                    feedback: { type: String, default: "" }
                }
            },
            strengths: [{ type: String }],
            missingConcepts: [{ type: String }],
            incorrectStatements: [{ type: String }],
            improvementSuggestions: [{ type: String }],
            actionableTips: [{ type: String }],
            idealAnswer: { type: String, default: "" },
            sourceReferences: [SourceReferenceSchema],
            evidenceConfidence: {
                type: String,
                enum: ["high", "medium", "low", "none", ""],
                default: ""
            },
            summary: { type: String, default: "" }
        },
        evaluatedAt: {
            type: Date
        }
    },
    { _id: true }
);

const InterviewSchema = new mongoose.Schema(
    {
        userId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
            index: true
        },
        resumeId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Resume",
            default: null,
            index: true
        },
        repositoryIds: [
            {
                type: mongoose.Schema.Types.ObjectId,
                ref: "Repository"
            }
        ],
        interviewMode: {
            type: String,
            enum: ["resume", "github", "combined"],
            default: "resume"
        },
        difficulty: {
            type: String,
            enum: ["easy", "medium", "hard"],
            default: "medium"
        },
        contextSourcesUsed: [{ type: String }],
        targetRole: {
            type: String,
            required: true,
            trim: true
        },
        status: {
            type: String,
            enum: ["in_progress", "completed", "abandoned"],
            default: "in_progress",
            index: true
        },
        currentTurnIndex: {
            type: Number,
            default: 1
        },
        // Lease-based atomic lock preventing duplicate concurrent submissions & recovering crashed locks
        // (Deliberately NO TTL index so interviews are never auto-deleted on lock expiry.)
        pendingTurnLock: {
            type: Number,
            default: null
        },
        lockId: {
            type: String,
            default: null
        },
        lockedAt: {
            type: Date,
            default: null
        },
        lockExpiresAt: {
            type: Date,
            default: null
        },
        requestId: {
            type: String,
            default: null
        },
        lastSubmissionKey: {
            type: String,
            default: null
        },
        maxTurns: {
            type: Number,
            default: 3
        },
        tokenUsage: {
            promptTokens: { type: Number, default: 0 },
            completionTokens: { type: Number, default: 0 },
            totalTokens: { type: Number, default: 0 }
        },
        turns: [TurnSchema],
        finalReport: {
            averageScore: {
                type: Number,
                default: 0
            },
            verdict: {
                type: String,
                default: ""
            },
            keyStrengths: [{ type: String }],
            priorityImprovements: [{ type: String }],
            areasForPreparation: [{ type: String }],
            incompleteEvaluations: { type: Number, default: 0 },
            topicBreakdown: [
                {
                    topic: String,
                    averageScore: Number,
                    questionsCount: Number
                }
            ],
            contextSourcesUsed: [{ type: String }]
        }
    },
    { timestamps: true }
);

// Deterministic cursor pagination index for interview history
InterviewSchema.index({ userId: 1, createdAt: -1, _id: -1 });

const Interview = mongoose.model("Interview", InterviewSchema);

module.exports = Interview;
