const mongoose = require("mongoose");

function parsePaginationParams(query = {}, { defaultLimit = 20, maxLimit = 100 } = {}) {
    const rawLimit = Number.parseInt(query.limit, 10);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0
        ? Math.min(rawLimit, maxLimit)
        : defaultLimit;

    const rawCursor = typeof query.cursor === "string" ? query.cursor.trim() : "";
    let cursor = null;

    if (rawCursor) {
        try {
            const decoded = JSON.parse(Buffer.from(rawCursor, "base64url").toString("utf8"));
            if (
                decoded &&
                typeof decoded.createdAt === "string" &&
                typeof decoded.id === "string" &&
                mongoose.isValidObjectId(decoded.id)
            ) {
                const date = new Date(decoded.createdAt);
                if (!Number.isNaN(date.getTime())) {
                    cursor = { createdAt: date, id: new mongoose.Types.ObjectId(decoded.id) };
                }
            }
        } catch {
            // Ignore malformed cursor rather than crashing read endpoints
        }
    }

    return { limit, cursor };
}

function buildCursorQuery(cursor) {
    if (!cursor) return {};
    return {
        $or: [
            { createdAt: { $lt: cursor.createdAt } },
            { createdAt: cursor.createdAt, _id: { $lt: cursor.id } }
        ]
    };
}

function encodeCursor(doc) {
    if (!doc || !doc.createdAt || !doc._id) return null;
    return Buffer.from(
        JSON.stringify({
            createdAt: new Date(doc.createdAt).toISOString(),
            id: String(doc._id)
        }),
        "utf8"
    ).toString("base64url");
}

function formatCursorPage(rows, limit) {
    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore && items.length > 0 ? encodeCursor(items[items.length - 1]) : null;
    return { items, nextCursor, hasMore };
}

module.exports = {
    parsePaginationParams,
    buildCursorQuery,
    encodeCursor,
    formatCursorPage
};
