const mongoose = require("mongoose");

const TurnSchema = new mongoose.Schema({
    turnNumber: {
        type: Number,
        required: true
    },
    topicOrProject: {
        type: String,
        default: "General Technical"
    },
    retrievedContext: {
        type: String,
        default: ""
    },
    question: {
        type: String,
        required: true
    },
    userAnswer: {
        type: String,
        default: ""
    },
    evaluation: {
        overallScore: {
            type: Number,
            default: 0,
            min: 0,
            max: 100
        },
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
        actionableTips: [{ type: String }],
        summary: { type: String, default: "" }
    },
    evaluatedAt: {
        type: Date
    }
}, { _id: true });

const InterviewSchema = new mongoose.Schema({
    userId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true,
        index: true
    },
    resumeId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Resume",
        required: true,
        index: true
    },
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
    maxTurns: {
        type: Number,
        default: 3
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
        priorityImprovements: [{ type: String }]
    }
}, { timestamps: true });

const Interview = mongoose.model("Interview", InterviewSchema);

module.exports = Interview;
