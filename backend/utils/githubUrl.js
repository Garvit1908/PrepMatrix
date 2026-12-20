const GITHUB_HOSTNAMES = new Set(["github.com", "www.github.com"]);
const OWNER_REGEX = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const REPO_REGEX = /^[A-Za-z0-9._-]{1,100}$/;

/**
 * Strictly validates and parses a public GitHub repository URL.
 * Rejects non-GitHub hosts, embedded credentials, non-HTTPS protocols, and invalid owner/repo names.
 *
 * @param {string} rawUrl
 * @returns {{ url: string, owner: string, name: string, fullName: string }}
 */
function parseGitHubRepoUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== "string") {
        throw new Error("Repository URL must be a non-empty string.");
    }

    const trimmed = rawUrl.trim();
    let parsed;
    try {
        parsed = new URL(trimmed);
    } catch {
        throw new Error("Invalid repository URL format. Use https://github.com/owner/repo.");
    }

    if (parsed.protocol !== "https:") {
        throw new Error("Only HTTPS GitHub repository URLs are supported.");
    }

    if (parsed.username || parsed.password) {
        throw new Error("Repository URL must not contain embedded credentials.");
    }

    if (!GITHUB_HOSTNAMES.has(parsed.hostname.toLowerCase())) {
        throw new Error("Only github.com repository URLs are supported.");
    }

    const segments = parsed.pathname.split("/").filter(Boolean);
    if (segments.length < 2) {
        throw new Error("Repository URL must include both owner and repository name.");
    }

    // Reject URLs pointing deep into issues/pulls/blobs unless stripped cleanly? Keep strict to root/tree.
    if (segments.length > 2 && !["tree", "blob"].includes(segments[2])) {
        throw new Error("Provide a root GitHub repository URL (https://github.com/owner/repo).");
    }

    const owner = segments[0];
    let name = segments[1].replace(/\.git$/i, "");

    if (!OWNER_REGEX.test(owner) || !REPO_REGEX.test(name) || name === "." || name === "..") {
        throw new Error("Invalid GitHub repository owner or name.");
    }

    const canonicalUrl = `https://github.com/${owner}/${name}`;
    return {
        url: canonicalUrl,
        owner,
        name,
        fullName: `${owner}/${name}`
    };
}

/**
 * Extracts unique, valid GitHub repository URLs from resume raw text or structured profile fields.
 * Skips bare profile links (https://github.com/username).
 *
 * @param {string} text
 * @returns {Array<{ url: string, owner: string, name: string, fullName: string }>}
 */
function extractGitHubUrlsFromText(text) {
    if (!text || typeof text !== "string") return [];

    const regex = /https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?)\/([A-Za-z0-9._-]{1,100})/gi;
    const seen = new Set();
    const results = [];

    let match;
    while ((match = regex.exec(text)) !== null) {
        const candidate = `https://github.com/${match[1]}/${match[2].replace(/[.,;:)>\]]+$/, "")}`;
        try {
            const parsed = parseGitHubRepoUrl(candidate);
            const key = parsed.fullName.toLowerCase();
            if (!seen.has(key)) {
                seen.add(key);
                results.push(parsed);
            }
        } catch {
            // Skip malformed matches
        }
    }

    return results;
}

const COMMIT_SHA_REGEX = /^[a-f0-9]{40}$/i;

/**
 * Builds a strict, commit-pinned GitHub blob URL with #Lstart-Lend line anchors.
 * Returns "" if any component is invalid so untrusted metadata cannot produce unsafe links.
 */
function buildGitHubSourceUrl({
    repositoryOwner,
    repositoryName,
    commitSha,
    filePath,
    startLine,
    endLine
}) {
    if (!repositoryOwner || !repositoryName || !commitSha || !filePath) return "";
    if (!OWNER_REGEX.test(repositoryOwner) || !REPO_REGEX.test(repositoryName)) return "";
    if (!COMMIT_SHA_REGEX.test(commitSha)) return "";

    const normalizedPath = String(filePath).replace(/\\/g, "/").replace(/^\/+/, "");
    if (!normalizedPath || normalizedPath.split("/").some((seg) => seg === ".." || seg === ".")) {
        return "";
    }

    const encodedPath = normalizedPath.split("/").map(encodeURIComponent).join("/");
    const base = `https://github.com/${encodeURIComponent(repositoryOwner)}/${encodeURIComponent(repositoryName)}/blob/${commitSha.toLowerCase()}/${encodedPath}`;

    const start = Number.isInteger(Number(startLine)) && Number(startLine) >= 1 ? Number(startLine) : null;
    const end = Number.isInteger(Number(endLine)) && Number(endLine) >= (start || 1) ? Number(endLine) : start;

    if (!start) return base;
    return end && end !== start ? `${base}#L${start}-L${end}` : `${base}#L${start}`;
}

module.exports = {
    parseGitHubRepoUrl,
    extractGitHubUrlsFromText,
    buildGitHubSourceUrl
};
