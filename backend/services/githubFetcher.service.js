const axios = require("axios");
const path = require("path");
const { isSensitiveFilePath } = require("../services/secretRedactor.service");

const GITHUB_API_BASE = "https://api.github.com";

const SUPPORTED_EXTENSIONS = new Set([
    ".js", ".mjs", ".cjs", ".jsx",
    ".ts", ".tsx",
    ".py", ".java", ".cpp", ".cc", ".cxx", ".hpp", ".c", ".h",
    ".go", ".sql", ".html", ".css", ".md", ".json", ".yaml", ".yml", ".toml"
]);

const SPECIAL_FILENAMES = new Set([
    "readme.md",
    "package.json",
    "dockerfile",
    "docker-compose.yml",
    "docker-compose.yaml",
    "makefile",
    "tsconfig.json",
    "pyproject.toml",
    "requirements.txt",
    "go.mod"
]);

const IGNORED_DIRS = [
    "node_modules/",
    "dist/",
    "build/",
    ".git/",
    "coverage/",
    "vendor/",
    "__pycache__/",
    ".next/",
    ".nuxt/",
    "out/",
    "target/",
    ".venv/",
    "venv/",
    ".cache/",
    "public/assets/"
];

const IGNORED_FILES = new Set([
    "package-lock.json",
    "yarn.lock",
    "pnpm-lock.yaml",
    "bun.lockb",
    "composer.lock",
    "poetry.lock",
    "cargo.lock",
    "gemfile.lock"
]);

const IGNORED_EXTENSIONS = new Set([
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".ico", ".bmp",
    ".mp4", ".webm", ".mov", ".avi", ".mp3", ".wav", ".ogg",
    ".zip", ".tar", ".gz", ".7z", ".rar", ".pdf", ".doc", ".docx",
    ".woff", ".woff2", ".ttf", ".eot", ".otf",
    ".csv", ".tsv", ".parquet", ".sqlite", ".db", ".bin", ".exe", ".so", ".dll", ".map"
]);

function getLimits() {
    return {
        maxRepoSizeKb: Number(process.env.GITHUB_MAX_REPO_SIZE_KB) || 100000,
        maxFiles: Number(process.env.GITHUB_MAX_FILES) || 80,
        maxFileBytes: Number(process.env.GITHUB_MAX_FILE_BYTES) || 120 * 1024,
        maxTotalBytes: Number(process.env.GITHUB_MAX_TOTAL_BYTES) || 1500 * 1024,
        concurrency: Math.min(Math.max(Number(process.env.GITHUB_FETCH_CONCURRENCY) || 5, 1), 10),
        timeoutMs: Number(process.env.GITHUB_REQUEST_TIMEOUT_MS) || 15000
    };
}

function getHeaders() {
    const headers = {
        Accept: "application/vnd.github+json",
        "User-Agent": "PrepMatrix-CodeRAG/1.0",
        "X-GitHub-Api-Version": "2022-11-28"
    };
    if (process.env.GITHUB_TOKEN) {
        headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
    }
    return headers;
}

function scoreFilePriority(filePath) {
    const lower = filePath.toLowerCase();
    const base = path.basename(lower);

    if (base === "readme.md") return 100;
    if (base === "package.json" || base === "dockerfile" || base === "docker-compose.yml" || base === "docker-compose.yaml") return 95;
    if (/\/(controllers?|services?|models?|schemas?|routes?|middleware)\//i.test(`/${lower}`)) return 90;
    if (/\.(model|schema|controller|service|route|routes|middleware)\.(js|ts|py|java|go)$/i.test(lower)) return 88;
    if (/\/(auth|payment|db|config|database|api|hooks?|context|store|graph)\//i.test(`/${lower}`)) return 82;
    if (/\/(utils?|helpers?|lib)\//i.test(`/${lower}`)) return 75;
    if (/\/(components?|pages?|views?)\//i.test(`/${lower}`)) return 70;
    if (/\.(test|spec)\./i.test(lower) || /\/tests?\//i.test(`/${lower}`)) return 45;
    if (lower.endsWith(".md") || lower.endsWith(".css") || lower.endsWith(".html")) return 40;
    return 60;
}

function classifyExclusionReason(entry, maxFileBytes) {
    if (!entry || entry.type !== "blob" || !entry.path) return "non_blob";
    if (entry.size === 0) return "empty";
    if (typeof entry.size === "number" && entry.size > maxFileBytes) return "exceeds_file_size";

    const normalized = entry.path.replace(/\\/g, "/");
    const lower = normalized.toLowerCase();
    const base = path.basename(lower);

    if (IGNORED_DIRS.some((dir) => lower.startsWith(dir) || lower.includes(`/${dir}`))) return "ignored_dir";
    if (IGNORED_FILES.has(base)) return "ignored_lockfile";
    if (base.endsWith(".min.js") || base.endsWith(".min.css") || base.endsWith(".bundle.js")) return "minified";
    if (isSensitiveFilePath(normalized)) return "sensitive_file";

    const ext = path.extname(base);
    if (IGNORED_EXTENSIONS.has(ext)) return "ignored_extension";

    if (SPECIAL_FILENAMES.has(base) || SUPPORTED_EXTENSIONS.has(ext)) return null;
    return "unsupported_extension";
}

function shouldIncludeFile(entry, maxFileBytes) {
    return classifyExclusionReason(entry, maxFileBytes) === null;
}

function isBinaryContent(bufferOrString) {
    const sample = String(bufferOrString).slice(0, 1024);
    return sample.includes("\u0000");
}

function createHttpErrorMessage(err, context) {
    const status = err?.response?.status;
    if ([301, 302, 303, 307, 308].includes(status)) {
        return `${context}: GitHub API returned a redirect (${status}), which was blocked for security. Confirm the repository URL has not moved or been renamed.`;
    }
    if (status === 404) return `${context}: Repository or resource not found (ensure it exists and is public).`;
    if (status === 403) {
        const remaining = err.response?.headers?.["x-ratelimit-remaining"];
        const reset = err.response?.headers?.["x-ratelimit-reset"];
        if (remaining === "0") {
            const resetTime = reset ? new Date(Number(reset) * 1000).toISOString() : "later";
            return `${context}: GitHub API rate limit exceeded. Try again after ${resetTime} or configure GITHUB_TOKEN.`;
        }
        return `${context}: Access denied by GitHub API (403).`;
    }
    if (status === 429) return `${context}: GitHub API rate limit hit (429). Please retry shortly.`;
    if (err.code === "ECONNABORTED") return `${context}: Request timed out.`;
    return `${context}: ${err.message}`;
}

async function requestWithRetry(httpClient, url, config, retries = 2) {
    let lastError;
    for (let attempt = 0; attempt <= retries; attempt += 1) {
        try {
            const res = await httpClient.get(url, config);
            if (res && [301, 302, 303, 307, 308].includes(res.status)) {
                const redirectErr = new Error(`Redirect blocked (${res.status})`);
                redirectErr.response = { status: res.status, headers: res.headers || {} };
                throw redirectErr;
            }
            return res;
        } catch (err) {
            lastError = err;
            const status = err?.response?.status;
            const isRedirect = [301, 302, 303, 307, 308].includes(status);
            const retryable = !isRedirect && (status === 429 || status >= 500 || err.code === "ECONNABORTED");
            if (!retryable || attempt === retries) {
                throw err;
            }
            const delay = Math.min(500 * Math.pow(2, attempt), 4000);
            await new Promise((r) => setTimeout(r, delay));
        }
    }
    throw lastError;
}

async function mapWithConcurrency(items, concurrency, worker) {
    const results = new Array(items.length);
    let nextIndex = 0;

    async function runWorker() {
        while (nextIndex < items.length) {
            const current = nextIndex;
            nextIndex += 1;
            results[current] = await worker(items[current], current);
        }
    }

    const workers = Array.from({ length: Math.min(concurrency, items.length) }, runWorker);
    await Promise.all(workers);
    return results;
}

/**
 * Fetches metadata, latest commit SHA, filtered tree, and prioritized source file contents
 * directly in memory via trusted GitHub REST API endpoints. Never clones to disk or executes code.
 * Distinguishes clearly between fetched, skipped/omitted, failed, and confirmed-deleted paths.
 */
async function fetchRepositorySnapshot({
    owner,
    name,
    httpClient = axios,
    limitsOverride = {}
}) {
    const limits = { ...getLimits(), ...limitsOverride };
    const reqConfig = { headers: getHeaders(), timeout: limits.timeoutMs, maxRedirects: 0 };

    // 1. Metadata
    let repoMeta;
    try {
        const res = await requestWithRetry(
            httpClient,
            `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`,
            reqConfig
        );
        repoMeta = res.data;
    } catch (err) {
        const error = new Error(createHttpErrorMessage(err, `Failed to fetch ${owner}/${name}`));
        error.statusCode = err?.response?.status || 502;
        throw error;
    }

    if (repoMeta.private) {
        const error = new Error("Private repositories are not supported yet. Please make the repository public or select another one.");
        error.statusCode = 403;
        throw error;
    }

    if (typeof repoMeta.size === "number" && repoMeta.size > limits.maxRepoSizeKb) {
        const error = new Error(
            `Repository exceeds maximum allowed size (${repoMeta.size} KB > ${limits.maxRepoSizeKb} KB).`
        );
        error.statusCode = 413;
        throw error;
    }

    const defaultBranch = repoMeta.default_branch || "main";

    // 2. Latest commit SHA on default branch
    let latestCommitSha = "";
    try {
        const branchRes = await requestWithRetry(
            httpClient,
            `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/branches/${encodeURIComponent(defaultBranch)}`,
            reqConfig
        );
        latestCommitSha = branchRes.data?.commit?.sha || "";
    } catch (err) {
        if (err?.response?.status === 404 || repoMeta.size === 0) {
            return {
                owner,
                name,
                defaultBranch,
                commitSha: "",
                latestCommitSha: "",
                languages: repoMeta.language ? [repoMeta.language] : [],
                treeTruncated: false,
                complete: true,
                files: [],
                discoveredFilePaths: [],
                failedFilePaths: [],
                skippedFilePaths: [],
                omittedFilePaths: [],
                skippedFilesCount: 0,
                errors: ["Repository appears to be empty (no commits found on default branch)."]
            };
        }
        throw new Error(createHttpErrorMessage(err, "Failed to resolve default branch commit"));
    }

    // 3. Languages (non-fatal)
    let languages = repoMeta.language ? [repoMeta.language] : [];
    try {
        const langRes = await requestWithRetry(
            httpClient,
            `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/languages`,
            reqConfig,
            1
        );
        if (langRes.data && typeof langRes.data === "object") {
            languages = Object.keys(langRes.data).slice(0, 10);
        }
    } catch {
        // Keep primary language fallback
    }

    // 4. Recursive file tree
    let treeData;
    try {
        const treeRes = await requestWithRetry(
            httpClient,
            `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/git/trees/${encodeURIComponent(latestCommitSha)}?recursive=1`,
            reqConfig
        );
        treeData = treeRes.data;
    } catch (err) {
        throw new Error(createHttpErrorMessage(err, "Failed to fetch repository file tree"));
    }

    const allEntries = Array.isArray(treeData?.tree) ? treeData.tree : [];
    const treeTruncated = Boolean(treeData?.truncated);

    const eligible = [];
    const skippedFilePaths = [];
    const discoveredFilePaths = [];

    for (const entry of allEntries) {
        if (!entry || entry.type !== "blob" || !entry.path) continue;
        const normalizedPath = entry.path.replace(/\\/g, "/");
        discoveredFilePaths.push(normalizedPath);

        if (shouldIncludeFile(entry, limits.maxFileBytes)) {
            eligible.push({ ...entry, normalizedPath });
        } else {
            skippedFilePaths.push(normalizedPath);
        }
    }

    eligible.sort((a, b) => scoreFilePriority(b.normalizedPath) - scoreFilePriority(a.normalizedPath));

    const selected = [];
    const omittedFilePaths = [];
    let runningBytes = 0;

    for (const entry of eligible) {
        const size = typeof entry.size === "number" ? entry.size : 0;
        if (selected.length >= limits.maxFiles || runningBytes + size > limits.maxTotalBytes) {
            omittedFilePaths.push(entry.normalizedPath);
            continue;
        }
        selected.push(entry);
        runningBytes += size;
    }

    const errors = [];
    if (treeTruncated) {
        errors.push("GitHub tree response was truncated due to repository size; indexed prioritized subset.");
    }

    const failedFilePaths = [];

    const fetchedResults = await mapWithConcurrency(selected, limits.concurrency, async (entry) => {
        try {
            const blobRes = await requestWithRetry(
                httpClient,
                `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/git/blobs/${encodeURIComponent(entry.sha)}`,
                reqConfig,
                2
            );
            const data = blobRes.data;
            if (!data || !data.content) {
                failedFilePaths.push(entry.normalizedPath);
                errors.push(`Empty blob payload for ${entry.normalizedPath}`);
                return null;
            }

            const decoded =
                data.encoding === "base64"
                    ? Buffer.from(data.content.replace(/\s+/g, ""), "base64").toString("utf8")
                    : String(data.content);

            if (isBinaryContent(decoded)) {
                skippedFilePaths.push(entry.normalizedPath);
                return null;
            }
            if (Buffer.byteLength(decoded, "utf8") > limits.maxFileBytes) {
                omittedFilePaths.push(entry.normalizedPath);
                return null;
            }

            return {
                filePath: entry.normalizedPath,
                sha: entry.sha,
                size: entry.size || Buffer.byteLength(decoded, "utf8"),
                content: decoded
            };
        } catch (err) {
            failedFilePaths.push(entry.normalizedPath);
            errors.push(`Failed to fetch ${entry.normalizedPath}: ${createHttpErrorMessage(err, "blob fetch")}`);
            return null;
        }
    });

    const files = fetchedResults.filter(Boolean);
    const complete = failedFilePaths.length === 0 && !treeTruncated;

    return {
        owner,
        name,
        defaultBranch,
        commitSha: latestCommitSha,
        latestCommitSha,
        languages,
        treeTruncated,
        complete,
        files,
        discoveredFilePaths,
        failedFilePaths,
        skippedFilePaths,
        omittedFilePaths,
        skippedFilesCount: skippedFilePaths.length + omittedFilePaths.length,
        errors
    };
}

module.exports = {
    fetchRepositorySnapshot,
    shouldIncludeFile,
    classifyExclusionReason,
    scoreFilePriority,
    mapWithConcurrency,
    getLimits,
    SUPPORTED_EXTENSIONS,
    IGNORED_DIRS
};
