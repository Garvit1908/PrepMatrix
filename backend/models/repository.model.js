const mongoose = require("mongoose");

const IndexedFileSchema = new mongoose.Schema(
    {
        filePath: {
            type: String,
            required: true,
            trim: true
        },
        contentHash: {
            type: String,
            required: true
        },
        chunkCount: {
            type: Number,
            required: true,
            min: 0,
            default: 0
        },
        commitSha: {
            type: String,
            default: ""
        },
        indexVersion: {
            type: String,
            default: ""
        },
        lastIndexedAt: {
            type: Date,
            default: Date.now
        }
    },
    { _id: false }
);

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
        // Kept synchronized with latestSeenCommitSha for API backward compatibility
        latestCommitSha: {
            type: String,
            default: ""
        },
        latestSeenCommitSha: {
            type: String,
            default: ""
        },
        lastSuccessfulCommitSha: {
            type: String,
            default: ""
        },
        activeIndexVersion: {
            type: String,
            default: ""
        },
        embeddingModel: {
            type: String,
            default: ""
        },
        embeddingDimension: {
            type: Number,
            default: null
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
            enum: ["pending", "fetching", "chunking", "embedding", "completed", "partial", "failed"],
            default: "pending",
            index: true
        },
        progressMessage: {
            type: String,
            default: "Queued for indexing"
        },
        processingErrors: [{ type: String }],
        failedFilePaths: [{ type: String }],
        skippedFilesCount: {
            type: Number,
            default: 0
        },
        redactedSecretsCount: {
            type: Number,
            default: 0
        },
        // Safe subdocument array: supports nested paths and filenames containing multiple dots
        indexedFiles: {
            type: [IndexedFileSchema],
            default: []
        },
        // Read-only legacy compatibility field for lazy conversion from old Map documents
        fileHashes: {
            type: mongoose.Schema.Types.Mixed,
            select: false,
            default: undefined
        },
        treeTruncated: {
            type: Boolean,
            default: false
        },
        lastAttemptedAt: {
            type: Date,
            default: null
        },
        lastSuccessfulAt: {
            type: Date,
            default: null
        },
        lastIndexedAt: {
            type: Date,
            default: null
        }
    },
    { timestamps: true }
);

// Prevent duplicate filePath entries inside indexedFiles and keep derived counts accurate
RepositorySchema.pre("validate", function () {
    if (Array.isArray(this.indexedFiles)) {
        const deduped = new Map();
        for (const entry of this.indexedFiles) {
            if (!entry || !entry.filePath) continue;
            deduped.set(String(entry.filePath).replace(/\\/g, "/"), {
                filePath: String(entry.filePath).replace(/\\/g, "/"),
                contentHash: String(entry.contentHash || ""),
                chunkCount: Math.max(0, Number(entry.chunkCount) || 0),
                commitSha: String(entry.commitSha || ""),
                indexVersion: String(entry.indexVersion || ""),
                lastIndexedAt: entry.lastIndexedAt || new Date()
            });
        }
        this.indexedFiles = Array.from(deduped.values());
        this.indexedFileCount = this.indexedFiles.length;
        this.totalChunkCount = this.indexedFiles.reduce((sum, f) => sum + (Number(f.chunkCount) || 0), 0);
    }
});

RepositorySchema.methods.getIndexedFilesMap = function () {
    const map = new Map();
    if (Array.isArray(this.indexedFiles) && this.indexedFiles.length > 0) {
        for (const entry of this.indexedFiles) {
            if (entry?.filePath) {
                map.set(entry.filePath, {
                    filePath: entry.filePath,
                    contentHash: entry.contentHash || "",
                    chunkCount: Number(entry.chunkCount) || 0,
                    commitSha: entry.commitSha || "",
                    indexVersion: entry.indexVersion || "",
                    lastIndexedAt: entry.lastIndexedAt || null
                });
            }
        }
        return map;
    }

    // Lazy compatibility fallback for pre-upgrade documents storing legacy fileHashes
    if (this.fileHashes) {
        const entries =
            this.fileHashes instanceof Map
                ? Array.from(this.fileHashes.entries())
                : typeof this.fileHashes === "object"
                ? Object.entries(this.fileHashes)
                : [];
        for (const [filePath, contentHash] of entries) {
            map.set(filePath, {
                filePath,
                contentHash: String(contentHash || ""),
                chunkCount: 0,
                commitSha: this.latestCommitSha || "",
                indexVersion: "",
                lastIndexedAt: this.lastIndexedAt || null,
                legacy: true
            });
        }
    }

    return map;
};

// Prevent accidental duplicate repository records for the same candidate + association
RepositorySchema.index({ userId: 1, owner: 1, name: 1, resumeId: 1 }, { unique: true });
// Deterministic cursor pagination index for listing candidate repositories
RepositorySchema.index({ userId: 1, createdAt: -1, _id: -1 });

const Repository = mongoose.model("Repository", RepositorySchema);
module.exports = Repository;
