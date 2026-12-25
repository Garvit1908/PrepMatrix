const OpenAI = require("openai");

/**
 * Centralized Gemini API configuration for generation and embedding models.
 * Defaults reflect verified active Gemini API models (Dec 2026):
 * - Generation primary: gemini-3.8-flash (or override via GEMINI_MODEL)
 * - Generation fallback: gemini-3.5-flash-lite (or override via GEMINI_FALLBACK_MODEL)
 * - Embeddings: gemini-embedding-001 (Matryoshka 128-3072 dims; default 3072)
 * Retired models (e.g. gemini-2.0-flash-lite) are deliberately excluded.
 */
function getGeminiConfig() {
    const primaryModel = (process.env.GEMINI_MODEL || "gemini-3.8-flash").trim();
    const fallbackModel = (process.env.GEMINI_FALLBACK_MODEL || "gemini-3.5-flash-lite").trim();
    const atsModel = (process.env.GEMINI_ATS_MODEL || primaryModel).trim();
    const resumeModel = (process.env.GEMINI_RESUME_MODEL || fallbackModel).trim();
    const embeddingModel = (process.env.GEMINI_EMBEDDING_MODEL || "gemini-embedding-001").trim();
    const liveModel = (process.env.GEMINI_LIVE_MODEL || "gemini-3.8-live").trim();
    const liveFallbackModel = (process.env.GEMINI_LIVE_FALLBACK_MODEL || "gemini-2.5-flash-native-audio-latest").trim();
    const liveVoice = (process.env.GEMINI_LIVE_VOICE || "Puck").trim();

    const rawDim = process.env.GEMINI_EMBEDDING_DIMENSION;
    let embeddingDimension = null;
    if (rawDim !== undefined && String(rawDim).trim() !== "") {
        const parsedDim = Number(rawDim);
        if (!Number.isInteger(parsedDim) || parsedDim < 128 || parsedDim > 3072) {
            throw new Error(
                `Invalid GEMINI_EMBEDDING_DIMENSION "${rawDim}". Expected integer between 128 and 3072.`
            );
        }
        embeddingDimension = parsedDim;
    }

    const timeoutMs = Math.max(Number(process.env.GEMINI_TIMEOUT_MS) || 30000, 1000);
    const maxRetries = Math.min(Math.max(Number(process.env.GEMINI_MAX_RETRIES ?? 2), 0), 5);

    const buildModelList = (...models) => Array.from(new Set(models.filter(Boolean)));

    return {
        apiKey: process.env.GEMINI_API_KEY || "",
        baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/",
        primaryModel,
        fallbackModel,
        atsModel,
        resumeModel,
        embeddingModel,
        embeddingDimension,
        liveModel,
        liveFallbackModel,
        liveVoice,
        timeoutMs,
        maxRetries,
        interviewModels: buildModelList(primaryModel, fallbackModel),
        atsModels: buildModelList(atsModel, fallbackModel),
        resumeModels: buildModelList(resumeModel, primaryModel)
    };
}

let cachedClient = null;
let cachedKey = "";
let cachedTimeout = 0;

function getGeminiClient() {
    const cfg = getGeminiConfig();
    if (!cfg.apiKey) {
        const err = new Error("GEMINI_API_KEY is not configured.");
        err.code = "GEMINI_CONFIG_ERROR";
        err.nonRetryable = true;
        throw err;
    }
    if (!cachedClient || cachedKey !== cfg.apiKey || cachedTimeout !== cfg.timeoutMs) {
        cachedClient = new OpenAI({
            apiKey: cfg.apiKey,
            baseURL: cfg.baseURL,
            timeout: cfg.timeoutMs,
            maxRetries: 0 // handled explicitly with jitter & Retry-After
        });
        cachedKey = cfg.apiKey;
        cachedTimeout = cfg.timeoutMs;
    }
    return cachedClient;
}

/**
 * Distinguishes retryable transient failures (429, 5xx, network/timeout) from permanent errors
 * (401/403 bad credentials, 404 unsupported model, 400 malformed request).
 */
function classifyGeminiError(err) {
    const status = err?.status || err?.response?.status || null;
    const msg = String(err?.message || "").toLowerCase();

    if (err?.nonRetryable || status === 400 || status === 401 || status === 403 || status === 404) {
        const fallbackAllowed = status === 404 || msg.includes("model not found") || msg.includes("not supported");
        return { status, retryable: false, fallbackAllowed };
    }

    if (status === 429 || (status >= 500 && status <= 599)) {
        return { status, retryable: true, fallbackAllowed: true };
    }

    if (
        err?.code === "ECONNABORTED" ||
        err?.code === "ETIMEDOUT" ||
        err?.code === "ECONNRESET" ||
        err?.name === "APIConnectionTimeoutError" ||
        err?.name === "APIConnectionError" ||
        err?.name === "AbortError" ||
        msg.includes("timeout") ||
        msg.includes("timed out") ||
        msg.includes("high demand") ||
        msg.includes("rate limit")
    ) {
        return { status, retryable: true, fallbackAllowed: true };
    }

    return { status, retryable: false, fallbackAllowed: false };
}

function parseRetryAfterMs(err) {
    const headers = err?.headers || err?.response?.headers;
    if (!headers) return null;
    const raw =
        typeof headers.get === "function"
            ? headers.get("retry-after")
            : headers["retry-after"] || headers["Retry-After"];
    if (!raw) return null;
    const seconds = Number(raw);
    if (Number.isFinite(seconds) && seconds >= 0) {
        return Math.min(seconds * 1000, 15000);
    }
    const dateMs = Date.parse(raw);
    if (!Number.isNaN(dateMs)) {
        return Math.min(Math.max(dateMs - Date.now(), 0), 15000);
    }
    return null;
}

function computeBackoffDelayMs(attempt, baseMs = 600, retryAfterMs = null) {
    if (retryAfterMs !== null) {
        return Math.min(retryAfterMs, 15000);
    }
    const exp = Math.min(baseMs * Math.pow(2, attempt), 8000);
    const jitter = Math.floor(Math.random() * 250);
    return exp + jitter;
}

module.exports = {
    getGeminiConfig,
    getGeminiClient,
    classifyGeminiError,
    parseRetryAfterMs,
    computeBackoffDelayMs
};
