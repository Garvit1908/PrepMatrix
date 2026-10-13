require("dotenv").config();
const OpenAI = require("openai");

const client = new OpenAI({
    apiKey: process.env.GEMINI_API_KEY,
    baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/"
});

/**
 * Evaluates candidate answer using STAR methodology returning structured JSON
 * @param {object} params
 * @param {string} params.question
 * @param {string} params.projectContext
 * @param {string} params.userAnswer
 * @returns {Promise<object>}
 */
async function evaluateAnswerSTAR({ question, projectContext, userAnswer }) {
    if (!userAnswer || !userAnswer.trim()) {
        return {
            overallScore: 0,
            starBreakdown: {
                situation: { score: 0, feedback: "No answer provided." },
                task: { score: 0, feedback: "No answer provided." },
                action: { score: 0, feedback: "No answer provided." },
                result: { score: 0, feedback: "No answer provided." }
            },
            strengths: [],
            actionableTips: ["Provide a complete response addressing the technical question."],
            summary: "Candidate provided an empty or incomplete response."
        };
    }

    const systemPrompt = `
You are a Staff Technical Interviewer and Engineering Bar Raiser.
Your role is to rigorously evaluate a candidate's answer using the STAR method:
- Situation (0-10): Context, scope, and engineering problem clarity.
- Task (0-10): Goal definition and candidate's specific ownership.
- Action (0-10): Technical depth, architectural decisions, code/tooling specifics.
- Result (0-10): Measurable business or engineering outcomes, latency, uptime, impact.

Return your evaluation as a STRICT JSON object matching this exact schema:
{
  "overallScore": number (0 to 100),
  "starBreakdown": {
    "situation": {
      "score": number (0 to 10),
      "feedback": "string (1-2 sentences on context)"
    },
    "task": {
      "score": number (0 to 10),
      "feedback": "string (1-2 sentences on ownership/objective)"
    },
    "action": {
      "score": number (0 to 10),
      "feedback": "string (1-2 sentences on technical execution)"
    },
    "result": {
      "score": number (0 to 10),
      "feedback": "string (1-2 sentences on metrics & impact)"
    }
  },
  "strengths": ["string (bullet 1)", "string (bullet 2)"],
  "actionableTips": ["string (bullet 1)", "string (bullet 2)"],
  "summary": "string (executive summary of response)"
}

Rules:
1. Return ONLY pure valid JSON (no markdown backticks, no conversational preamble).
2. Be strict but constructive: If candidate didn't provide quantifiable numbers for Result, penalize the Result score and mention it in actionableTips.
3. Assess technical correctness according to the provided project context.
`;

    const userPrompt = `
Technical Question:
"""${question}"""

Candidate's Resume/Project Context:
"""${projectContext || "General Software Engineering"}"""

Candidate's Answer:
"""${userAnswer}"""
`;

    try {
        const modelsToTry = ["gemini-3.8-flash", "gemini-3.5-flash-lite"];
        let response = null;
        let lastError = null;

    for (const modelName of modelsToTry) {
        try {
            response = await client.chat.completions.create({
                model: modelName,
                messages: [
                    { role: "system", content: systemPrompt },
                    { role: "user", content: userPrompt }
                ],
                response_format: { type: "json_object" },
                temperature: 0.15
            });
            if (response && response.choices?.[0]?.message?.content) {
                break; // Succeeded!
            }
        } catch (apiErr) {
            console.warn(`[STAR Evaluator] ${modelName} returned error: ${apiErr.message}. Trying fallback...`);
            lastError = apiErr;
            // Short backoff before trying fallback
            await new Promise(r => setTimeout(r, 1000));
        }
    }

    if (!response) {
        throw new Error(`Failed to evaluate answer via STAR schema: ${lastError?.message || "All models failed"}`);
    }

        const raw = response.choices[0].message.content || "{}";
        const clean = raw.replace(/```json/gi, "").replace(/```/g, "").trim();
        const parsed = JSON.parse(clean);

        // Fallback normalization in case of missing keys
        return {
            overallScore: typeof parsed.overallScore === "number" ? parsed.overallScore : 70,
            starBreakdown: {
                situation: parsed.starBreakdown?.situation || { score: 7, feedback: "Adequate context provided." },
                task: parsed.starBreakdown?.task || { score: 7, feedback: "Objective understood." },
                action: parsed.starBreakdown?.action || { score: 7, feedback: "Action described." },
                result: parsed.starBreakdown?.result || { score: 6, feedback: "Could emphasize metrics." }
            },
            strengths: Array.isArray(parsed.strengths) ? parsed.strengths : ["Clear articulation"],
            actionableTips: Array.isArray(parsed.actionableTips) ? parsed.actionableTips : ["Quantify performance outcomes with numbers."],
            summary: parsed.summary || "Candidate provided a reasonable technical explanation."
        };

    } catch (error) {
        console.error("STAR Evaluation Error:", error);
        throw new Error(`Failed to evaluate answer via STAR schema: ${error.message}`);
    }
}

module.exports = {
    evaluateAnswerSTAR
};
