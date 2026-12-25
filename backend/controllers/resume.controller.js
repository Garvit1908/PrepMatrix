const { PDFParse } = require("pdf-parse");
const Resume = require("../models/resume.model");
const { extractStructuredResume } = require("../utils/aiservice");
const { scoreResumeAgainstJD } = require("../services/atsScorer.service");
const { parsePaginationParams, buildCursorQuery, formatCursorPage } = require("../utils/pagination");

/**
 * POST /api/v1/resume/upload
 * Memory-safe PDF upload, raw text extraction, and Gemini structured JSON parsing
 */
const uploadResume = async (req, res) => {
    let parser = null;

    try {
        if (!req.file) {
            return res.status(400).json({
                success: false,
                message: "Please upload a resume in PDF format"
            });
        }

        const fileBuffer = req.file.buffer;
        const filename = req.file.originalname;
        const filesize = req.file.size;
        const userId = req.user.id;

        // 1. pdf-parse v2 OOP interface
        parser = new PDFParse({ data: fileBuffer });
        const textResult = await parser.getText();
        const rawText = textResult?.text?.trim() || "";

        // 2. Defensive check against scanned/image-only PDFs
        if (!rawText || rawText.length === 0) {
            return res.status(400).json({
                success: false,
                message: "Could not extract text. Please ensure your PDF is not a scanned image."
            });
        }

        // 3. Gemini LLM Structured Extraction
        let parsedData = {};
        try {
            parsedData = await extractStructuredResume(rawText);
        } catch (aierror) {
            console.warn("AI Parsing Warning:", aierror.message);
        }

        // 4. Save or Update in MongoDB (prevents duplicate same-name resumes)
        let resume = await Resume.findOne({ userId, filename });
        if (resume) {
            resume.filesize = filesize;
            resume.rawText = rawText;
            resume.parsedData = parsedData;
            if (req.body?.jobDescription) {
                resume.targetJobDescription = req.body.jobDescription;
            }
            await resume.save();
        } else {
            resume = await Resume.create({
                userId,
                filename,
                filesize,
                rawText,
                parsedData,
                targetJobDescription: req.body?.jobDescription || null
            });
        }

        return res.status(201).json({
            success: true,
            message: "Resume processed successfully",
            resume: {
                id: resume._id,
                filename: resume.filename,
                filesize: resume.filesize,
                characterCount: rawText.length,
                parsedData: resume.parsedData,
                createdAt: resume.createdAt
            }
        });

    } catch (error) {
        console.error("Resume Upload Error:", error);
        return res.status(500).json({
            success: false,
            message: process.env.NODE_ENV === "production"
                ? "Failed to process resume"
                : (error.message || "Failed to process resume")
        });
    } finally {
        if (parser && typeof parser.destroy === "function") {
            await parser.destroy().catch(() => {});
        }
    }
};

/**
 * GET /api/v1/resume/my-resumes
 * Fetch all resumes belonging to the logged-in user
 */
const getMyResumes = async (req, res) => {
    try {
        const userId = req.user.id;
        const { limit, cursor } = parsePaginationParams(req.query, { defaultLimit: 50, maxLimit: 100 });
        const query = { userId, ...buildCursorQuery(cursor) };

        const rows = await Resume.find(query)
            .select("filename filesize atsScore targetJobDescription createdAt parsedData.personalInfo parsedData.skills")
            .sort({ createdAt: -1, _id: -1 })
            .limit(limit + 1)
            .lean();

        const page = formatCursorPage(rows, limit);

        // Deduplicate in response by filename (keeps the most recent record)
        const seenFilenames = new Set();
        const uniqueResumes = [];
        for (const r of page.items) {
            if (!seenFilenames.has(r.filename)) {
                seenFilenames.add(r.filename);
                uniqueResumes.push(r);
            }
        }

        return res.status(200).json({
            success: true,
            count: uniqueResumes.length,
            resumes: uniqueResumes,
            nextCursor: page.nextCursor,
            hasMore: page.hasMore
        });

    } catch (error) {
        console.error("Get Resumes Error:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to fetch resumes"
        });
    }
};

/**
 * GET /api/v1/resume/:id
 * Fetch detailed structured resume by ID
 */
const getResumeById = async (req, res) => {
    try {
        const userId = req.user.id;
        const resume = await Resume.findOne({ _id: req.params.id, userId });

        if (!resume) {
            return res.status(404).json({
                success: false,
                message: "Resume not found"
            });
        }

        return res.status(200).json({
            success: true,
            resume
        });

    } catch (error) {
        console.error("Get Resume By ID Error:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to fetch resume details"
        });
    }
};

/**
 * POST /api/v1/resume/:id/ats-score
 * Compares candidate's resume with a target Job Description and returns structured ATS score and keyword gap analysis
 */
const analyzeAtsScore = async (req, res) => {
    try {
        const userId = req.user.id;
        const { id } = req.params;
        const { jobDescription } = req.body;

        if (!jobDescription || !jobDescription.trim()) {
            return res.status(400).json({
                success: false,
                message: "Job description text is required"
            });
        }

        const resume = await Resume.findOne({ _id: id, userId });
        if (!resume) {
            return res.status(404).json({
                success: false,
                message: "Resume not found"
            });
        }

        // Call ATS Scoring Service
        const analysis = await scoreResumeAgainstJD({
            parsedData: resume.parsedData,
            rawText: resume.rawText,
            jobDescription: jobDescription.trim()
        });

        // Persist analysis and score in MongoDB
        resume.atsScore = analysis.atsScore;
        resume.targetJobDescription = jobDescription.trim();
        resume.atsAnalysis = {
            ...analysis,
            analyzedAt: new Date()
        };
        await resume.save();

        return res.status(200).json({
            success: true,
            message: "ATS analysis completed successfully",
            resumeId: resume._id,
            atsScore: resume.atsScore,
            analysis
        });

    } catch (error) {
        console.error("ATS Score Analysis Error:", error);
        return res.status(500).json({
            success: false,
            message: process.env.NODE_ENV === "production"
                ? "Failed to calculate ATS score"
                : (error.message || "Failed to calculate ATS score")
        });
    }
};

/**
 * DELETE /api/v1/resume/:id
 * Delete resume record
 */
const deleteResume = async (req, res) => {
    try {
        const userId = req.user.id;
        const result = await Resume.findOneAndDelete({ _id: req.params.id, userId });

        if (!result) {
            return res.status(404).json({
                success: false,
                message: "Resume not found"
            });
        }

        return res.status(200).json({
            success: true,
            message: "Resume deleted successfully"
        });

    } catch (error) {
        console.error("Delete Resume Error:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to delete resume"
        });
    }
};

module.exports = {
    uploadResume,
    getMyResumes,
    getResumeById,
    analyzeAtsScore,
    deleteResume
};
