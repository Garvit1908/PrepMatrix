const mongoose = require("mongoose");

/**
 * Persistent MongoDB checkpoint store for compiled LangGraph execution.
 * Enables human-in-the-loop pause/resume that survives server restarts.
 */
const GraphCheckpointSchema = new mongoose.Schema(
    {
        threadId: {
            type: String,
            required: true,
            index: true
        },
        checkpointNs: {
            type: String,
            default: ""
        },
        checkpointId: {
            type: String,
            required: true
        },
        parentCheckpointId: {
            type: String,
            default: null
        },
        checkpoint: {
            type: mongoose.Schema.Types.Mixed,
            required: true
        },
        metadata: {
            type: mongoose.Schema.Types.Mixed,
            default: {}
        },
        pendingWrites: {
            type: [mongoose.Schema.Types.Mixed],
            default: []
        }
    },
    { timestamps: true }
);

GraphCheckpointSchema.index({ threadId: 1, checkpointNs: 1, checkpointId: 1 }, { unique: true });
// Matches MongoCheckpointSaver.getTuple() sort order for fast latest checkpoint lookup
GraphCheckpointSchema.index({ threadId: 1, checkpointNs: 1, createdAt: -1, _id: -1 });

module.exports = mongoose.model("GraphCheckpoint", GraphCheckpointSchema);
