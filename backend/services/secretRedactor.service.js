const SECRET_FILE_PATTERNS = [
    /(^|\/)\.env(\..+)?$/i,
    /\.pem$/i,
    /\.key$/i,
    /\.p12$/i,
    /\.pfx$/i,
    /\.jks$/i,
    /\.keystore$/i,
    /(^|\/)id_rsa(\.pub)?$/i,
    /(^|\/)id_ed25519(\.pub)?$/i,
    /(^|\/)credentials(\.json)?$/i,
    /(^|\/)service[-_]?account.*\.json$/i,
    /(^|\/)secrets?\.(json|ya?ml|toml|env|txt)$/i,
    /(^|\/)\.npmrc$/i,
    /(^|\/)\.pypirc$/i
];

const REDACTION_RULES = [
    {
        name: "PRIVATE_KEY_BLOCK",
        regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
        replacement: "[REDACTED_PRIVATE_KEY]"
    },
    {
        name: "AWS_ACCESS_KEY",
        regex: /\bAKIA[0-9A-Z]{16}\b/g,
        replacement: "[REDACTED_AWS_KEY]"
    },
    {
        name: "GITHUB_TOKEN",
        regex: /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{20,255}\b/g,
        replacement: "[REDACTED_GITHUB_TOKEN]"
    },
    {
        name: "GITHUB_FINE_GRAINED_TOKEN",
        regex: /\bgithub_pat_[A-Za-z0-9_]{20,255}\b/g,
        replacement: "[REDACTED_GITHUB_TOKEN]"
    },
    {
        name: "GOOGLE_API_KEY",
        regex: /\bAIza[0-9A-Za-z\-_]{35}\b/g,
        replacement: "[REDACTED_GOOGLE_API_KEY]"
    },
    {
        name: "OPENAI_API_KEY",
        regex: /\bsk-[A-Za-z0-9\-_]{20,}\b/g,
        replacement: "[REDACTED_API_KEY]"
    },
    {
        name: "STRIPE_KEY",
        regex: /\b(?:sk|rk)_(?:live|test)_[0-9A-Za-z]{16,}\b/g,
        replacement: "[REDACTED_STRIPE_KEY]"
    },
    {
        name: "RESEND_API_KEY",
        regex: /\bre_[A-Za-z0-9_]{20,}\b/g,
        replacement: "[REDACTED_RESEND_KEY]"
    },
    {
        name: "SLACK_TOKEN",
        regex: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g,
        replacement: "[REDACTED_SLACK_TOKEN]"
    },
    {
        name: "CONNECTION_URI_WITH_CREDENTIALS",
        regex: /\b((?:mongodb(?:\+srv)?|postgres(?:ql)?|mysql|redis|rediss|amqp):\/\/[^:\s'"`]+:)([^@\s'"`]+)(@)/gi,
        replacement: "$1[REDACTED_PASSWORD]$3"
    },
    {
        name: "JWT_TOKEN",
        regex: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
        replacement: "[REDACTED_JWT]"
    },
    {
        name: "GENERIC_SECRET_ASSIGNMENT",
        regex: /(\b(?:api[_-]?key|secret(?:[_-]?key)?|access[_-]?token|refresh[_-]?token|auth[_-]?token|password|passwd|client[_-]?secret|private[_-]?key|webhook[_-]?secret)\b\s*[:=]\s*['"`])([^'"`\r\n]{8,})(['"`])/gi,
        replacement: "$1[REDACTED_SECRET]$3"
    }
];

function isSensitiveFilePath(filePath) {
    if (!filePath || typeof filePath !== "string") return true;
    const normalized = filePath.replace(/\\/g, "/");
    return SECRET_FILE_PATTERNS.some((pattern) => pattern.test(normalized));
}

/**
 * Redacts credentials, tokens, private keys, and connection strings from source code.
 * Must be called before any source code is embedded or sent to an external LLM.
 *
 * @param {string} content
 * @returns {{ redacted: string, redactionCount: number, types: string[] }}
 */
function redactSecrets(content) {
    if (!content || typeof content !== "string") {
        return { redacted: "", redactionCount: 0, types: [] };
    }

    let redacted = content;
    let redactionCount = 0;
    const foundTypes = new Set();

    for (const rule of REDACTION_RULES) {
        const matches = redacted.match(rule.regex);
        if (matches && matches.length > 0) {
            redactionCount += matches.length;
            foundTypes.add(rule.name);
            redacted = redacted.replace(rule.regex, rule.replacement);
        }
    }

    return {
        redacted,
        redactionCount,
        types: Array.from(foundTypes)
    };
}

/**
 * Wraps untrusted repository text so system instructions stay isolated from prompt injection.
 */
function neutralizePromptInjection(text) {
    if (!text || typeof text !== "string") return "";
    return text
        .replace(/<\/?(?:system|instruction|prompt|assistant|developer)[^>]*>/gi, "[TAG_REMOVED]")
        .replace(/```/g, "'''");
}

module.exports = {
    isSensitiveFilePath,
    redactSecrets,
    neutralizePromptInjection
};
