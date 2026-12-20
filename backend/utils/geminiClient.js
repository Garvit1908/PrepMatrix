const OpenAI = require("openai");

let cachedClient = null;

function getGeminiClient() {
    if (!cachedClient) {
        cachedClient = new OpenAI({
            apiKey: process.env.GEMINI_API_KEY,
            baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/",
            timeout: Number(process.env.GEMINI_TIMEOUT_MS) || 30000
        });
    }
    return cachedClient;
}

function getModelCandidates() {
    const primary = process.env.GEMINI_MODEL || "gemini-2.5-flash";
    const fallback = process.env.GEMINI_FALLBACK_MODEL || "gemini-2.0-flash-lite";
    return Array.from(new Set([primary, fallback].filter(Boolean)));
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
 * Calls Gemini chat completions with model fallback, timeout, retry/backoff, and token tracking.
 */
async function callGeminiChat({
    messages,
    temperature = 0.25,
    jsonMode = false,
    maxTokens = 1400,
    clientOverride = null
}) {
    const client = clientOverride || getGeminiClient();
    const models = getModelCandidates();
    let lastError = null;

    for (const model of models) {
        for (let attempt = 0; attempt < 2; attempt += 1) {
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
                const retryable = err?.status === 429 || err?.status >= 500 || !err?.status;
                if (!retryable || attempt === 1) break;
                await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
            }
        }
    }

    throw new Error(`Gemini request failed across models (${models.join(", ")}): ${lastError?.message || "Unknown error"}`);
}

module.exports = {
    getGeminiClient,
    getModelCandidates,
    cleanJsonResponse,
    callGeminiChat
};
