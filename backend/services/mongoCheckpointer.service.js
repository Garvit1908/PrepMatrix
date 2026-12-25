const { BaseCheckpointSaver } = require("@langchain/langgraph");
const GraphCheckpoint = require("../models/graphCheckpoint.model");

function serialize(obj) {
    return JSON.parse(JSON.stringify(obj ?? null));
}

/**
 * MongoDB-backed LangGraph checkpoint saver.
 * Keeps thread state isolated per interview session ID and persists across restarts.
 */
class MongoCheckpointSaver extends BaseCheckpointSaver {
    async getTuple(config) {
        const threadId = config?.configurable?.thread_id;
        if (!threadId) return undefined;

        const checkpointNs = config?.configurable?.checkpoint_ns || "";
        const checkpointId = config?.configurable?.checkpoint_id;

        const query = { threadId, checkpointNs };
        if (checkpointId) query.checkpointId = checkpointId;

        const doc = await GraphCheckpoint.findOne(query)
            .sort({ createdAt: -1, _id: -1 })
            .lean();

        if (!doc) return undefined;

        return {
            config: {
                configurable: {
                    thread_id: doc.threadId,
                    checkpoint_ns: doc.checkpointNs,
                    checkpoint_id: doc.checkpointId
                }
            },
            checkpoint: doc.checkpoint,
            metadata: doc.metadata || {},
            parentConfig: doc.parentCheckpointId
                ? {
                      configurable: {
                          thread_id: doc.threadId,
                          checkpoint_ns: doc.checkpointNs,
                          checkpoint_id: doc.parentCheckpointId
                      }
                  }
                : undefined,
            pendingWrites: Array.isArray(doc.pendingWrites) ? doc.pendingWrites : []
        };
    }

    async *list(config, options = {}) {
        const threadId = config?.configurable?.thread_id;
        const checkpointNs = config?.configurable?.checkpoint_ns;
        const limit = options.limit || 20;

        const query = {};
        if (threadId) query.threadId = threadId;
        if (checkpointNs !== undefined) query.checkpointNs = checkpointNs;

        const docs = await GraphCheckpoint.find(query)
            .sort({ createdAt: -1, _id: -1 })
            .limit(limit)
            .lean();

        for (const doc of docs) {
            yield {
                config: {
                    configurable: {
                        thread_id: doc.threadId,
                        checkpoint_ns: doc.checkpointNs,
                        checkpoint_id: doc.checkpointId
                    }
                },
                checkpoint: doc.checkpoint,
                metadata: doc.metadata || {},
                parentConfig: doc.parentCheckpointId
                    ? {
                          configurable: {
                              thread_id: doc.threadId,
                              checkpoint_ns: doc.checkpointNs,
                              checkpoint_id: doc.parentCheckpointId
                          }
                      }
                    : undefined,
                pendingWrites: Array.isArray(doc.pendingWrites) ? doc.pendingWrites : []
            };
        }
    }

    async put(config, checkpoint, metadata) {
        const threadId = config?.configurable?.thread_id;
        const checkpointNs = config?.configurable?.checkpoint_ns || "";
        const parentCheckpointId = config?.configurable?.checkpoint_id || null;
        const checkpointId = checkpoint.id;

        await GraphCheckpoint.findOneAndUpdate(
            { threadId, checkpointNs, checkpointId },
            {
                $set: {
                    parentCheckpointId,
                    checkpoint: serialize(checkpoint),
                    metadata: serialize(metadata || {})
                }
            },
            { upsert: true, new: true }
        );

        return {
            configurable: {
                thread_id: threadId,
                checkpoint_ns: checkpointNs,
                checkpoint_id: checkpointId
            }
        };
    }

    async putWrites(config, writes, taskId) {
        const threadId = config?.configurable?.thread_id;
        const checkpointNs = config?.configurable?.checkpoint_ns || "";
        const checkpointId = config?.configurable?.checkpoint_id;
        if (!threadId || !checkpointId) return;

        const tuples = writes.map(([channel, value]) => [
            taskId,
            channel,
            serialize(value)
        ]);

        await GraphCheckpoint.findOneAndUpdate(
            { threadId, checkpointNs, checkpointId },
            { $push: { pendingWrites: { $each: tuples } } }
        );
    }

    async deleteThread(threadId) {
        if (!threadId) return;
        await GraphCheckpoint.deleteMany({ threadId });
    }

    /**
     * Safely prunes historical checkpoints for a thread while ALWAYS keeping the newest
     * `keepLast` checkpoints (never deletes the active checkpoint).
     */
    async pruneThreadCheckpoints(threadId, keepLast = 3) {
        if (!threadId || keepLast < 1) return 0;
        const recent = await GraphCheckpoint.find({ threadId })
            .sort({ createdAt: -1, _id: -1 })
            .limit(keepLast)
            .select("_id")
            .lean();
        if (recent.length < keepLast) return 0;
        const keepIds = recent.map((d) => d._id);
        const res = await GraphCheckpoint.deleteMany({
            threadId,
            _id: { $nin: keepIds }
        });
        return res?.deletedCount || 0;
    }
}

module.exports = { MongoCheckpointSaver };
