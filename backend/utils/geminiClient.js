const {
    getGeminiConfig,
    getGeminiClient,
    classifyGeminiError,
    parseRetryAfterMs,
    computeBackoffDelayMs
} = require("../config/gemini");

function getModelCandidates(task = "interview") {
    const cfg = getGeminiConfig();
    if (task === "ats") return cfg.atsModels;
    if (task === "resume") return cfg.resumeModels;
    return cfg.interviewModels;
}

function cleanJsonResponse(raw) {
    if (!raw || typeof raw !== "string") return "";
    const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const body = fenced ? fenced[1].trim() : raw.trim();
    const start = body.indexOf("{");
    const end = body.lastIndexOf("}");
    if (start !== -1 && end !== -1 && end > start) {
        return body.slice(start, end + 1);
    }
    return body;
}

/**
 * Calls Gemini chat completions with centralized task-specific model selection,
 * configurable timeout, bounded retries with exponential backoff + jitter,
 * Retry-After support, and non-retryable error short-circuiting.
 */
async function callGeminiChat({
    messages,
    temperature = 0.25,
    jsonMode = false,
    maxTokens = 1400,
    task = "interview",
    modelsOverride = null,
    clientOverride = null
}) {
    const cfg = getGeminiConfig();
    const client = clientOverride || getGeminiClient();
    const models = Array.isArray(modelsOverride) && modelsOverride.length > 0
        ? modelsOverride
        : getModelCandidates(task);
    const maxRetries = cfg.maxRetries;

    let lastError = null;

    for (const model of models) {
        for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
            try {
                const payload = {
                    model,
                    messages,
                    temperature,
                    max_tokens: maxTokens
                };
                if (jsonMode) {
                    payload.response_format = { type: "json_object" };
                }

                const response = await client.chat.completions.create(payload);
                const text = response?.choices?.[0]?.message?.content?.trim();
                if (!text) {
                    throw new Error(`Empty response from ${model}`);
                }

                const usage = response.usage || {};
                return {
                    text,
                    model,
                    usage: {
                        promptTokens: usage.prompt_tokens || 0,
                        completionTokens: usage.completion_tokens || 0,
                        totalTokens: usage.total_tokens || 0
                    }
                };
            } catch (err) {
                lastError = err;
                const info = classifyGeminiError(err);

                // Permanent credential/bad-request error: do NOT retry or silently fallback
                if (!info.retryable && !info.fallbackAllowed) {
                    const finalErr = new Error(
                        `Gemini request failed (${info.status || "error"}): ${err.message}`
                    );
                    finalErr.status = info.status;
                    finalErr.nonRetryable = true;
                    throw finalErr;
                }

                // Unsupported model (404): break straight to fallback model without retrying
                if (!info.retryable && info.fallbackAllowed) {
                    break;
                }

                if (attempt >= maxRetries) {
                    break;
                }

                const delayMs = computeBackoffDelayMs(attempt, 600, parseRetryAfterMs(err));
                await new Promise((r) => setTimeout(r, delayMs));
            }
        }
    }

    const exhausted = new Error(
        `Gemini request failed across models (${models.join(", ")}): ${lastError?.message || "Unknown error"}`
    );
    exhausted.status = lastError?.status || lastError?.response?.status || 502;
    throw exhausted;
}

module.exports = {
    getGeminiClient,
    getModelCandidates,
    cleanJsonResponse,
    callGeminiChat
};
