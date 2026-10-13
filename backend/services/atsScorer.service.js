require("dotenv").config();
const OpenAI = require("openai");

const client = new OpenAI({
    apiKey: process.env.GEMINI_API_KEY,
    baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/"
});

/**
 * Evaluates candidate's resume against a target Job Description (JD) using Gemini
 * Computes ATS match score (0-100), matched/missing keywords, and actionable recommendations.
 * 
 * @param {object} params
 * @param {object} params.parsedData - Structured resume data (skills, experience, projects)
 * @param {string} params.rawText - Full raw resume text
 * @param {string} params.jobDescription - Target company job description
 * @returns {Promise<object>} Structured ATS analysis
 */
async function scoreResumeAgainstJD({ parsedData, rawText, jobDescription }) {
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
${JSON.stringify({
    skills: parsedData?.skills || {},
    projects: parsedData?.projects || [],
    experience: parsedData?.experience || []
}, null, 2)}
"""

RAW RESUME EXCERPT:
"""
${rawText ? rawText.slice(0, 3000) : "N/A"}
"""
`;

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
            if (response?.choices?.[0]?.message?.content) {
                break;
            }
        } catch (err) {
            console.warn(`[ATS Scorer] ${modelName} returned error: ${err.message}. Trying fallback...`);
            lastError = err;
            await new Promise(r => setTimeout(r, 1000));
        }
    }

    if (!response) {
        throw new Error(`Failed to calculate ATS score: ${lastError?.message || "All models failed"}`);
    }

    const raw = response.choices[0].message.content || "{}";
    const clean = raw.replace(/```json/gi, "").replace(/```/g, "").trim();
    const parsed = JSON.parse(clean);

    return {
        atsScore: typeof parsed.atsScore === "number" ? Math.min(100, Math.max(0, parsed.atsScore)) : 65,
        matchGrade: parsed.matchGrade || "Moderate Match",
        executiveSummary: parsed.executiveSummary || "Candidate has partial alignment with the target role.",
        skillsAnalysis: {
            matchedTechnicalSkills: Array.isArray(parsed.skillsAnalysis?.matchedTechnicalSkills) ? parsed.skillsAnalysis.matchedTechnicalSkills : [],
            missingTechnicalSkills: Array.isArray(parsed.skillsAnalysis?.missingTechnicalSkills) ? parsed.skillsAnalysis.missingTechnicalSkills : [],
            matchedToolsAndFrameworks: Array.isArray(parsed.skillsAnalysis?.matchedToolsAndFrameworks) ? parsed.skillsAnalysis.matchedToolsAndFrameworks : [],
            missingToolsAndFrameworks: Array.isArray(parsed.skillsAnalysis?.missingToolsAndFrameworks) ? parsed.skillsAnalysis.missingToolsAndFrameworks : []
        },
        experienceRelevanceScore: typeof parsed.experienceRelevanceScore === "number" ? parsed.experienceRelevanceScore : 60,
        formattingAndKeywords: parsed.formattingAndKeywords || { atsReadability: "High", actionVerbUsage: "Average" },
        actionableRecommendations: Array.isArray(parsed.actionableRecommendations) ? parsed.actionableRecommendations : [
            "Highlight core backend frameworks required by the job description.",
            "Quantify engineering outcomes with measurable performance metrics."
        ]
    };
}

module.exports = {
    scoreResumeAgainstJD
};
