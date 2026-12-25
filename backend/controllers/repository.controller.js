const { z } = require("zod");
const mongoose = require("mongoose");
const Repository = require("../models/repository.model");
const Resume = require("../models/resume.model");
const { parseGitHubRepoUrl, extractGitHubUrlsFromText } = require("../utils/githubUrl");
const { enqueueRepositoryIndexing } = require("../services/repoIndexer.service");
const { deleteRepositoryVectors } = require("../services/vectorStore.service");
const { parsePaginationParams, buildCursorQuery, formatCursorPage } = require("../utils/pagination");

const createRepoSchema = z
    .object({
        repositoryUrl: z.string().trim().min(10, "GitHub repository URL is required"),
        resumeId: z.string().optional().nullable(),
        projectName: z.string().trim().max(120).optional().default("")
    })
    .strict();

function sanitizeRepo(repo) {
    const obj = repo.toObject ? repo.toObject() : repo;
    const { fileHashes, ...safe } = obj;
    return safe;
}

/**
 * POST /api/v1/repositories
 * Connects a public GitHub repository and starts asynchronous indexing.
 */
const connectRepository = async (req, res) => {
    try {
        const userId = req.user.id;
        const parsedBody = createRepoSchema.safeParse(req.body);
        if (!parsedBody.success) {
            return res.status(400).json({
                success: false,
                message: parsedBody.error.issues[0]?.message || "Invalid repository payload"
            });
        }

        const { repositoryUrl, resumeId, projectName } = parsedBody.data;
        let parsedUrl;
        try {
            parsedUrl = parseGitHubRepoUrl(repositoryUrl);
        } catch (err) {
            return res.status(400).json({ success: false, message: err.message });
        }

        let validResumeId = null;
        if (resumeId) {
            if (!mongoose.isValidObjectId(resumeId)) {
                return res.status(400).json({ success: false, message: "Invalid resumeId" });
            }
            const resume = await Resume.findOne({ _id: resumeId, userId }).select("_id").lean();
            if (!resume) {
                return res.status(404).json({ success: false, message: "Referenced resume not found" });
            }
            validResumeId = resume._id;
        }

        const existing = await Repository.findOne({
            userId,
            owner: parsedUrl.owner,
            name: parsedUrl.name,
            resumeId: validResumeId
        });

        if (existing) {
            return res.status(409).json({
                success: false,
                message: "This repository is already connected to your account.",
                repository: sanitizeRepo(existing)
            });
        }

        const repo = await Repository.create({
            userId,
            resumeId: validResumeId,
            projectName: projectName || parsedUrl.name,
            repositoryUrl: parsedUrl.url,
            owner: parsedUrl.owner,
            name: parsedUrl.name,
            status: "pending",
            progressMessage: "Queued for indexing..."
        });

        enqueueRepositoryIndexing(repo._id);

        return res.status(201).json({
            success: true,
            message: "Repository connected. Indexing has started in the background.",
            repository: sanitizeRepo(repo)
        });
    } catch (err) {
        if (err.code === 11000) {
            return res.status(409).json({
                success: false,
                message: "This repository is already connected."
            });
        }
        return res.status(500).json({
            success: false,
            message: process.env.NODE_ENV === "production" ? "Failed to connect repository" : err.message
        });
    }
};

/**
 * GET /api/v1/repositories
 * Lists candidate's connected repositories (supports backward-compatible cursor pagination)
 * plus GitHub repo links detected in their resumes.
 */
const listRepositories = async (req, res) => {
    try {
        const userId = req.user.id;
        const { limit, cursor } = parsePaginationParams(req.query, { defaultLimit: 50, maxLimit: 100 });
        const query = { userId, ...buildCursorQuery(cursor) };

        const [rawRepos, resumes] = await Promise.all([
            Repository.find(query)
                .select("-fileHashes -indexedFiles")
                .populate("resumeId", "filename parsedData.projects")
                .sort({ createdAt: -1, _id: -1 })
                .limit(limit + 1)
                .lean(),
            Resume.find({ userId })
                .select("filename rawText parsedData.personalInfo.github parsedData.projects")
                .lean()
        ]);

        const page = formatCursorPage(rawRepos, limit);
        const connectedKeys = new Set(page.items.map((r) => `${r.owner}/${r.name}`.toLowerCase()));
        const detectedFromResumes = [];
        const seenDetected = new Set();

        for (const r of resumes) {
            const textPool = [
                r.rawText || "",
                r.parsedData?.personalInfo?.github || "",
                ...(r.parsedData?.projects || []).map((p) => `${p.title || ""} ${p.description || ""}`)
            ].join("\n");

            const found = extractGitHubUrlsFromText(textPool);
            for (const item of found) {
                const key = item.fullName.toLowerCase();
                if (!seenDetected.has(key)) {
                    seenDetected.add(key);
                    detectedFromResumes.push({
                        ...item,
                        resumeId: r._id,
                        resumeFilename: r.filename,
                        alreadyConnected: connectedKeys.has(key)
                    });
                }
            }
        }

        return res.status(200).json({
            success: true,
            count: page.items.length,
            repositories: page.items,
            nextCursor: page.nextCursor,
            hasMore: page.hasMore,
            detectedFromResumes
        });
    } catch (err) {
        return res.status(500).json({
            success: false,
            message: "Failed to fetch repositories"
        });
    }
};

/**
 * GET /api/v1/repositories/:id
 */
const getRepository = async (req, res) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id)) {
            return res.status(400).json({ success: false, message: "Invalid repository id" });
        }
        const repo = await Repository.findOne({ _id: req.params.id, userId: req.user.id })
            .select("-fileHashes")
            .populate("resumeId", "filename")
            .lean();

        if (!repo) {
            return res.status(404).json({ success: false, message: "Repository not found" });
        }

        return res.status(200).json({ success: true, repository: repo });
    } catch (err) {
        return res.status(500).json({ success: false, message: "Failed to fetch repository" });
    }
};

/**
 * GET /api/v1/repositories/:id/status
 */
const getRepositoryStatus = async (req, res) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id)) {
            return res.status(400).json({ success: false, message: "Invalid repository id" });
        }
        const repo = await Repository.findOne({ _id: req.params.id, userId: req.user.id })
            .select("status progressMessage indexedFileCount totalChunkCount latestCommitSha latestSeenCommitSha lastSuccessfulCommitSha failedFilePaths processingErrors lastAttemptedAt lastSuccessfulAt lastIndexedAt languages skippedFilesCount redactedSecretsCount treeTruncated embeddingModel embeddingDimension")
            .lean();

        if (!repo) {
            return res.status(404).json({ success: false, message: "Repository not found" });
        }

        return res.status(200).json({ success: true, status: repo });
    } catch (err) {
        return res.status(500).json({ success: false, message: "Failed to fetch repository status" });
    }
};

/**
 * POST /api/v1/repositories/:id/reindex
 */
const reindexRepository = async (req, res) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id)) {
            return res.status(400).json({ success: false, message: "Invalid repository id" });
        }
        const repo = await Repository.findOne({ _id: req.params.id, userId: req.user.id });
        if (!repo) {
            return res.status(404).json({ success: false, message: "Repository not found" });
        }

        if (["fetching", "chunking", "embedding"].includes(repo.status)) {
            return res.status(409).json({
                success: false,
                message: "Repository is currently being indexed."
            });
        }

        const force = Boolean(req.body?.force);
        repo.status = "pending";
        repo.progressMessage = force ? "Queued for full re-indexing..." : "Queued for incremental re-indexing...";
        repo.processingErrors = [];
        await repo.save();

        enqueueRepositoryIndexing(repo._id, { force });

        return res.status(202).json({
            success: true,
            message: force ? "Full re-indexing started." : "Incremental re-indexing started.",
            repository: sanitizeRepo(repo)
        });
    } catch (err) {
        return res.status(500).json({ success: false, message: "Failed to start re-indexing" });
    }
};

/**
 * DELETE /api/v1/repositories/:id
 */
const deleteRepository = async (req, res) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id)) {
            return res.status(400).json({ success: false, message: "Invalid repository id" });
        }
        const repo = await Repository.findOneAndDelete({
            _id: req.params.id,
            userId: req.user.id
        });

        if (!repo) {
            return res.status(404).json({ success: false, message: "Repository not found" });
        }

        await deleteRepositoryVectors(req.user.id, repo._id);

        return res.status(200).json({
            success: true,
            message: "Repository and its indexed vectors deleted successfully."
        });
    } catch (err) {
        return res.status(500).json({ success: false, message: "Failed to delete repository" });
    }
};

module.exports = {
    connectRepository,
    listRepositories,
    getRepository,
    getRepositoryStatus,
    reindexRepository,
    deleteRepository
};
