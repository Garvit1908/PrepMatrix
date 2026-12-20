const mongoose = require("mongoose");

const RepositorySchema = new mongoose.Schema(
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
        projectName: {
            type: String,
            default: "",
            trim: true,
            maxlength: 120
        },
        repositoryUrl: {
            type: String,
            required: true,
            trim: true
        },
        owner: {
            type: String,
            required: true,
            trim: true
        },
        name: {
            type: String,
            required: true,
            trim: true
        },
        defaultBranch: {
            type: String,
            default: "main"
        },
        latestCommitSha: {
            type: String,
            default: ""
        },
        languages: [{ type: String }],
        indexedFileCount: {
            type: Number,
            default: 0
        },
        totalChunkCount: {
            type: Number,
            default: 0
        },
        status: {
            type: String,
            enum: ["pending", "fetching", "chunking", "embedding", "completed", "failed"],
            default: "pending",
            index: true
        },
        progressMessage: {
            type: String,
            default: "Queued for indexing"
        },
        processingErrors: [{ type: String }],
        skippedFilesCount: {
            type: Number,
            default: 0
        },
        redactedSecretsCount: {
            type: Number,
            default: 0
        },
        fileHashes: {
            type: Map,
            of: String,
            default: () => new Map()
        },
        treeTruncated: {
            type: Boolean,
            default: false
        },
        lastIndexedAt: {
            type: Date,
            default: null
        }
    },
    { timestamps: true }
);

// Prevent accidental duplicate repository records for the same candidate + association
RepositorySchema.index({ userId: 1, owner: 1, name: 1, resumeId: 1 }, { unique: true });

const Repository = mongoose.model("Repository", RepositorySchema);
module.exports = Repository;
