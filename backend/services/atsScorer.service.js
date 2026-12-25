require("dotenv").config();
const { z } = require("zod");
const { callGeminiChat, cleanJsonResponse } = require("../utils/geminiClient");

const AtsResultSchema = z.object({
    atsScore: z.number().min(0).max(100),
    matchGrade: z.string().min(1),
    executiveSummary: z.string().default(""),
    skillsAnalysis: z.object({
        matchedTechnicalSkills: z.array(z.string()).default([]),
        missingTechnicalSkills: z.array(z.string()).default([]),
        matchedToolsAndFrameworks: z.array(z.string()).default([]),
        missingToolsAndFrameworks: z.array(z.string()).default([])
    }).default({
        matchedTechnicalSkills: [],
        missingTechnicalSkills: [],
        matchedToolsAndFrameworks: [],
        missingToolsAndFrameworks: []
    }),
    experienceRelevanceScore: z.number().min(0).max(100),
    formattingAndKeywords: z.object({
        atsReadability: z.string().default("Medium"),
        actionVerbUsage: z.string().default("Average")
    }).default({ atsReadability: "Medium", actionVerbUsage: "Average" }),
    actionableRecommendations: z.array(z.string()).default([])
});

/**
 * Evaluates candidate's resume against a target Job Description (JD) using centralized Gemini config.
 * Validates output strictly with Zod and never fabricates arbitrary fallback scores like 65.
 */
async function scoreResumeAgainstJD({ parsedData, rawText, jobDescription }, deps = {}) {
    if (!jobDescription || !jobDescription.trim()) {
        throw new Error("Job description is required for ATS scoring");
    }

    const systemPrompt = `
You are a Staff Technical Recruiter and Corporate Applicant Tracking System (ATS) Expert (Workday, Greenhouse, Lever).
Your role is to strictly analyze a candidate's resume against a target Job Description (JD).

Return a STRICT JSON object matching this exact schema:
{
  "atsScore": number (0 to 100),
  "matchGrade": "string (Strong Match | Moderate Match | Weak Match)",
  "executiveSummary": "string (2-3 sentences explaining the candidate's alignment with the role)",
  "skillsAnalysis": {
    "matchedTechnicalSkills": ["string"],
    "missingTechnicalSkills": ["string (critical skills from JD not found in resume)"],
    "matchedToolsAndFrameworks": ["string"],
    "missingToolsAndFrameworks": ["string"]
  },
  "experienceRelevanceScore": number (0 to 100),
  "formattingAndKeywords": {
    "atsReadability": "string (High | Medium | Low)",
    "actionVerbUsage": "string (Strong | Average | Needs Improvement)"
  },
  "actionableRecommendations": [
    "string (Recommendation 1 - specific keyword to integrate)",
    "string (Recommendation 2 - project or accomplishment to reframe)",
    "string (Recommendation 3 - quantifiable metrics to add)"
  ]
}

Rules:
1. Return ONLY pure valid JSON (no markdown backticks, no preamble).
2. Be rigorous and objective: If critical technologies in the JD (e.g. Kafka, Docker, Kubernetes) are absent, lower the score accordingly.
3. Recommendations must be actionable, tailored to the specific JD, not generic advice.
`;

    const userPrompt = `
TARGET JOB DESCRIPTION:
"""
${jobDescription.trim()}
"""

CANDIDATE PARSED SKILLS & PROJECTS:
"""
${JSON.stringify(
    {
        skills: parsedData?.skills || {},
        projects: parsedData?.projects || [],
        experience: parsedData?.experience || []
    },
    null,
    2
)}
"""

RAW RESUME EXCERPT:
"""
${rawText ? rawText.slice(0, 3000) : "N/A"}
"""
`;

    const chatFn = deps.callGeminiChat || callGeminiChat;
    const response = await chatFn({
        task: "ats",
        messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt }
        ],
        jsonMode: true,
        temperature: 0.15,
        maxTokens: 1500
    });

    const clean = cleanJsonResponse(response.text);
    let parsedJson;
    try {
        parsedJson = JSON.parse(clean);
    } catch (err) {
        throw new Error(`ATS scorer received invalid JSON from Gemini: ${err.message}`);
    }

    const validated = AtsResultSchema.safeParse(parsedJson);
    if (!validated.success) {
        throw new Error(
            `ATS scorer output failed schema validation: ${validated.error.issues[0]?.message || "invalid fields"}`
        );
    }

    return {
        ...validated.data,
        atsScore: Math.round(validated.data.atsScore),
        experienceRelevanceScore: Math.round(validated.data.experienceRelevanceScore)
    };
}

module.exports = {
    scoreResumeAgainstJD,
    AtsResultSchema
};
