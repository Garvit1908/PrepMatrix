const crypto = require("crypto");
const path = require("path");

const DEFAULT_MAX_CHUNK_CHARS = Number(process.env.CODE_CHUNK_MAX_CHARS) || 2600;
const DEFAULT_OVERLAP_LINES = Number(process.env.CODE_CHUNK_OVERLAP_LINES) || 4;
const DEFAULT_MIN_CHUNK_CHARS = 80;

const EXT_LANGUAGE_MAP = {
    ".js": "javascript",
    ".mjs": "javascript",
    ".cjs": "javascript",
    ".jsx": "jsx",
    ".ts": "typescript",
    ".tsx": "tsx",
    ".py": "python",
    ".java": "java",
    ".cpp": "cpp",
    ".cc": "cpp",
    ".cxx": "cpp",
    ".hpp": "cpp",
    ".c": "c",
    ".h": "c",
    ".go": "go",
    ".sql": "sql",
    ".html": "html",
    ".css": "css",
    ".md": "markdown",
    ".json": "json",
    ".yaml": "yaml",
    ".yml": "yaml",
    ".toml": "toml"
};

function detectLanguage(filePath) {
    const base = path.basename(filePath).toLowerCase();
    if (base === "dockerfile") return "dockerfile";
    if (base === "makefile") return "makefile";
    const ext = path.extname(base);
    return EXT_LANGUAGE_MAP[ext] || "text";
}

function sha256(text) {
    return crypto.createHash("sha256").update(String(text)).digest("hex");
}

/**
 * Extracts leading import/require lines for lightweight surrounding context.
 */
function extractImportsHeader(lines, language) {
    const imports = [];
    const limit = Math.min(lines.length, 25);
    for (let i = 0; i < limit; i += 1) {
        const line = lines[i].trim();
        if (
            ["javascript", "jsx", "typescript", "tsx"].includes(language) &&
            (/^(import\s|const\s+.*require\()/.test(line))
        ) {
            imports.push(lines[i]);
        } else if (language === "python" && /^(import\s|from\s+\S+\s+import\s)/.test(line)) {
            imports.push(lines[i]);
        } else if (language === "java" && /^import\s/.test(line)) {
            imports.push(lines[i]);
        } else if (language === "go" && /^(package\s|import\s)/.test(line)) {
            imports.push(lines[i]);
        }
        if (imports.length >= 10) break;
    }
    return imports.join("\n");
}

/**
 * Identifies logical declaration boundaries (functions, classes, routes, React components, headings).
 */
function detectBoundary(line, language) {
    const trimmed = line.trim();
    if (!trimmed) return null;

    if (["javascript", "jsx", "typescript", "tsx"].includes(language)) {
        let m =
            trimmed.match(/^(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s+([A-Za-z0-9_$]+)/) ||
            trimmed.match(/^(?:export\s+(?:default\s+)?)?class\s+([A-Za-z0-9_$]+)/) ||
            trimmed.match(/^(?:export\s+)?(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z0-9_$]+)\s*=>/) ||
            trimmed.match(/^(?:export\s+)?(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*=\s*(?:async\s+)?function/);
        if (m) return m[1];

        m = trimmed.match(/^(?:router|app)\.(get|post|put|patch|delete|use)\s*\(\s*['"`]([^'"`]+)['"`]/);
        if (m) return `${m[1].toUpperCase()} ${m[2]}`;

        m = trimmed.match(/^(?:module\.exports\s*=\s*)?([A-Za-z0-9_$]+)\.(?:index|pre|post|methods|statics)\b/);
        if (m) return `${m[1]} schema`;
    }

    if (language === "python") {
        const m = trimmed.match(/^(?:async\s+)?(?:def|class)\s+([A-Za-z0-9_]+)/);
        if (m) return m[1];
    }

    if (language === "go") {
        const m = trimmed.match(/^func\s+(?:\([^)]*\)\s*)?([A-Za-z0-9_]+)/);
        if (m) return m[1];
    }

    if (["java", "cpp", "c"].includes(language)) {
        const m = trimmed.match(/^(?:public|private|protected|static|\s)*\s*(?:class|interface|struct|enum)\s+([A-Za-z0-9_]+)/);
        if (m) return m[1];
    }

    if (language === "sql") {
        const m = trimmed.match(/^(?:CREATE|ALTER|DROP)\s+(?:TABLE|INDEX|VIEW|FUNCTION|PROCEDURE)\s+(?:IF\s+(?:NOT\s+)?EXISTS\s+)?([A-Za-z0-9_."`]+)/i);
        if (m) return m[1];
    }

    if (language === "markdown") {
        const m = trimmed.match(/^#{1,3}\s+(.+)/);
        if (m) return m[1].trim().slice(0, 60);
    }

    return null;
}

/**
 * Fallback recursive line-window splitter for oversized blocks or unstructured files.
 */
function splitLinesWithOverlap(lines, baseStartLine, maxChars, overlapLines) {
    const blocks = [];
    let cursor = 0;

    while (cursor < lines.length) {
        let end = cursor;
        let charCount = 0;

        while (end < lines.length) {
            const lineLen = lines[end].length + 1;
            if (end > cursor && charCount + lineLen > maxChars) break;
            charCount += lineLen;
            end += 1;
        }

        const slice = lines.slice(cursor, end);
        blocks.push({
            startLine: baseStartLine + cursor,
            endLine: baseStartLine + end - 1,
            content: slice.join("\n")
        });

        if (end >= lines.length) break;
        cursor = Math.max(cursor + 1, end - overlapLines);
    }

    return blocks;
}

/**
 * Splits a single source file into code-aware chunks with full metadata.
 *
 * @param {object} params
 * @returns {Array<{ content: string, metadata: object }>}
 */
function chunkSourceFile({
    content,
    filePath,
    userId,
    resumeId = null,
    repositoryId,
    repositoryName,
    repositoryOwner,
    projectName = "",
    commitSha = "",
    maxChunkChars = DEFAULT_MAX_CHUNK_CHARS,
    overlapLines = DEFAULT_OVERLAP_LINES
}) {
    if (!content || typeof content !== "string" || !content.trim()) return [];

    const language = detectLanguage(filePath);
    const fileName = path.basename(filePath);
    const lines = content.replace(/\r\n/g, "\n").split("\n");
    const importsHeader = extractImportsHeader(lines, language);

    // Build logical segments preserving leading comment lines immediately above each boundary
    const rawSegments = [];
    let segStart = 0;
    let currentName = "module";

    for (let i = 0; i < lines.length; i += 1) {
        const boundaryName = detectBoundary(lines[i], language);
        if (boundaryName && i > segStart) {
            let cut = i;
            // Pull contiguous JSDoc/single-line comments right above declaration into the new block
            while (
                cut > segStart + 1 &&
                /^\s*(\/\/|\*|\/\*|#\s|""")/.test(lines[cut - 1])
            ) {
                cut -= 1;
            }
            const segText = lines.slice(segStart, cut).join("\n");
            if (segText.trim()) {
                rawSegments.push({
                    functionName: currentName,
                    startLine: segStart + 1,
                    endLine: cut,
                    lines: lines.slice(segStart, cut)
                });
            }
            segStart = cut;
            currentName = boundaryName;
        } else if (boundaryName && i === segStart) {
            currentName = boundaryName;
        }
    }

    if (segStart < lines.length) {
        const tailLines = lines.slice(segStart);
        if (tailLines.join("\n").trim()) {
            rawSegments.push({
                functionName: currentName,
                startLine: segStart + 1,
                endLine: lines.length,
                lines: tailLines
            });
        }
    }

    // Merge tiny adjacent segments; split oversized segments with overlap
    const finalized = [];
    let pending = null;

    const pushSegment = (seg) => {
        const body = seg.lines.join("\n").trim();
        if (!body) return;
        if (body.length > maxChunkChars) {
            const subBlocks = splitLinesWithOverlap(seg.lines, seg.startLine, maxChunkChars, overlapLines);
            for (const sub of subBlocks) {
                finalized.push({
                    functionName: seg.functionName,
                    startLine: sub.startLine,
                    endLine: sub.endLine,
                    body: sub.content
                });
            }
        } else {
            finalized.push({
                functionName: seg.functionName,
                startLine: seg.startLine,
                endLine: seg.endLine,
                body
            });
        }
    };

    for (const seg of rawSegments) {
        const segLen = seg.lines.join("\n").length;
        if (!pending) {
            pending = { ...seg, lines: [...seg.lines] };
            continue;
        }

        const pendingLen = pending.lines.join("\n").length;
        if (pendingLen < DEFAULT_MIN_CHUNK_CHARS && pendingLen + segLen + 1 <= maxChunkChars) {
            pending.lines.push(...seg.lines);
            pending.endLine = seg.endLine;
            if (pending.functionName === "module" && seg.functionName !== "module") {
                pending.functionName = seg.functionName;
            }
        } else {
            pushSegment(pending);
            pending = { ...seg, lines: [...seg.lines] };
        }
    }
    if (pending) pushSegment(pending);

    const fileHash = sha256(content);

    return finalized.map((block, chunkIndex) => {
        const includeHeader =
            importsHeader &&
            chunkIndex > 0 &&
            !block.body.includes(importsHeader.split("\n")[0]);

        const contentParts = [
            `Repository: ${repositoryOwner}/${repositoryName}`,
            projectName ? `Project: ${projectName}` : null,
            `File: ${filePath} (${language})`,
            `Symbol: ${block.functionName} | Lines: ${block.startLine}-${block.endLine}`,
            includeHeader ? `\n// File imports context:\n${importsHeader}` : null,
            `\n${block.body}`
        ].filter(Boolean);

        const pageContent = contentParts.join("\n");
        const contentHash = sha256(`${filePath}:${block.startLine}:${block.endLine}:${block.body}`);

        return {
            content: pageContent,
            snippet: block.body.slice(0, 900),
            metadata: {
                userId: String(userId),
                resumeId: resumeId ? String(resumeId) : "",
                repositoryId: String(repositoryId),
                repositoryName,
                repositoryOwner,
                projectName: projectName || repositoryName,
                filePath,
                fileName,
                language,
                functionName: block.functionName,
                startLine: block.startLine,
                endLine: block.endLine,
                commitSha,
                chunkIndex,
                contentHash,
                fileHash,
                sourceType: "github"
            }
        };
    });
}

module.exports = {
    chunkSourceFile,
    detectLanguage,
    sha256
};
