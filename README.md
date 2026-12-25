# PrepMatrix

AI-powered technical interview platform combining **Resume-Based RAG** and **GitHub Repository-Based RAG** with a compiled **LangGraph** state machine, **MongoDB checkpointing**, **Qdrant** vector search, **Gemini** generation/embeddings, and deterministic weighted scoring.

Candidates can practice against their uploaded resume, their actual public GitHub source code, or both — with commit-pinned source citations (`#Lstart-Lend`), adaptive follow-up questions, and post-interview code reviews.

---

## Core Capabilities

- **Three Interview Modes**
  - **Resume-Based (`resume`):** Questions anchored in uploaded resume projects and experience.
  - **GitHub Code-Based (`github`):** Questions grounded directly in indexed repository files, functions, indexes, middleware, and architecture.
  - **Combined (`combined`):** Hybrid retrieval blending resume context and source code evidence.
- **GitHub Repository Ingestion & Incremental Indexing**
  - Connects public GitHub repositories via the REST API (in-memory only — never clones to disk or executes imported code).
  - Auto-detects repository URLs inside uploaded resumes for one-click import.
  - Enforces strict HTTPS `github.com` URL validation, `maxRedirects: 0` (blocks `3xx` redirects cleanly without leaking `GITHUB_TOKEN`), configurable file/repo/byte limits, and controlled fetch concurrency.
  - Prioritizes architecture-critical files (`README.md`, `package.json`, `Dockerfile`, controllers, services, models, schemas, routes, middleware, hooks, components) and skips lockfiles, binaries, generated/minified bundles, and sensitive filenames (`.env`, `.pem`, `.key`, credentials).
  - Redacts 12 credential/secret patterns inline and sanitizes prompt-injection tags before any text is sent to embeddings or Gemini.
  - Uses commit SHA caching (`lastSuccessfulCommitSha` vs `latestSeenCommitSha`) and per-file SHA-256 content hashes stored in an embedded `indexedFiles` subdocument array (`{ filePath, contentHash, chunkCount, commitSha, indexVersion, lastIndexedAt }`, `_id: false`) — safe for nested and multi-dot file paths in Mongoose.
  - Distinguishes fetched, failed, omitted, skipped, truncated-tree, and confirmed-deleted files; preserves existing vectors on temporary download failures or truncated trees and marks repositories `partial` so the same-commit cache never skips retries.
  - Tracks exact per-file `chunkCount` and derives `totalChunkCount` by summing active subdocuments.
  - Replaces Qdrant vectors safely using **staged versioning** (`isStaged: true` -> activate -> MongoDB save -> obsolete vector cleanup) with rollback on staging failures, plus non-destructive vector reconciliation (`reconcileRepositoryVectors`).
- **Code-Aware Chunking & Hybrid Qdrant Retrieval**
  - Splits code along logical boundaries (functions, classes, routes, React components, SQL DDL, Markdown headings) preserving comments, imports, `startLine`/`endLine`, `functionName`, `commitSha`, and `contentHash`, with an overlapping line-window fallback.
  - Uses two separate Qdrant collections with **server-side metadata filtering** for candidate isolation (and `must_not: [{ key: "isStaged", match: { value: true } }]`):
    - `prepmatrix_resumes` (filtered by `userId` + `resumeId`)
    - `prepmatrix_github_code` (filtered by `userId` + `repositoryId`)
  - Detects and validates embedding vector dimensions dynamically against existing collections (throws a clear migration error on mismatch rather than mixing incompatible vector spaces).
  - Blends semantic similarity with **camelCase-aware IDF lexical weighting** and Jaccard deduplication so rare identifiers (e.g., `verifyWebhookSignature`) rank above common tokens (`user`, `data`).
  - Gracefully falls back to resume RAG if GitHub retrieval fails, and honestly reports `unavailable` when neither GitHub nor resume context exists.
- **Compiled 7-Node LangGraph Workflow with Durable Pause/Resume**
  - Runs the actual compiled `StateGraph` backed by `MongoCheckpointSaver` (`GraphCheckpoint` collection) so active sessions survive server restarts.
  - Isolates `interrupt()` inside a dedicated, pure **`awaitCandidateAnswer` (Node 4)** *after* `generateQuestion` persists state — so resuming with `Command({ resume })` **never** re-executes Gemini question generation, avoids duplicate token charges, and guarantees evaluation uses the exact question displayed to the candidate.
  - Prevents duplicate/concurrent or stale answer submissions with a **lease-based atomic lock** (`pendingTurnLock`, `lockId`, `lockedAt`, `lockExpiresAt`, `requestId`, `lastSubmissionKey`), periodic heartbeat renewal, conditional release/commit checking `lockId`, required explicit `turnNumber`, and checkpoint inspection before recovering expired locks (`409 Conflict`).
  - Prunes historical thread checkpoints after interview completion while preserving the newest checkpoints (`pruneThreadCheckpoints`).
- **Dual-Rubric Code-Grounded Evaluation (Zod Validated)**
  - **Technical questions:** Deterministic weighted score calculated on the backend:
    - Technical correctness: **40%**
    - Implementation understanding: **25%**
    - Conceptual depth: **20%**
    - Communication clarity: **15%**
  - **Behavioral questions:** STAR methodology (Situation, Task, Action, Result).
  - Failed or malformed AI evaluations are never replaced with arbitrary default scores (like `70`); they are marked `incomplete` with a controlled retry endpoint.
  - Ideal answers are stripped before submission and revealed only in the post-interview review alongside commit-pinned GitHub links and code snippets.
- **ATS Resume Matcher & Auth**
  - In-memory PDF parsing (`pdf-parse` v2) and Job Description gap analysis (`0–100` score + matched/missing skills).
  - Dual-token authentication: short-lived `HS256` JWT access token (`15m`) + rotating SHA-256-hashed refresh token (`7d`) in `httpOnly` cookies with a `15s` grace window, email OTP verification, password reset, optional Google OAuth, and per-route in-memory rate limiters.

---

## Architecture

### GitHub RAG Indexing Pipeline

```mermaid
flowchart LR
    A["POST /api/v1/repositories"] --> B["Strict HTTPS URL Validation"]
    B --> C["MongoDB Repository (pending)"]
    C --> D["repoIndexer (async)"]
    D --> E["githubFetcher (in-memory, maxRedirects: 0)"]
    E --> F["secretRedactor (12 rules + file filter)"]
    F --> G["codeChunker (AST-like boundaries + SHA-256 hashes)"]
    G --> H["Batched Gemini Embeddings"]
    H --> I["Qdrant prepmatrix_github_code (userId + repositoryId)"]
```

### LangGraph Execution Flow (7 Nodes)

```mermaid
flowchart TD
    Start((START)) --> N1["1. prepareInterviewContext"]
    N1 --> N2["2. retrieveContext (Hybrid Resume + GitHub)"]
    N2 --> N3["3. generateQuestion (Gemini + anti-repetition)"]
    N3 --> N4["4. awaitCandidateAnswer (pure interrupt() gate)"]
    N4 -->|"Command({ resume: answer })"| N5["5. evaluateAnswer (40/25/20/15 or STAR, Zod)"]
    N5 --> N6["6. determineNextTopic (adaptive difficulty)"]
    N6 -->|"turnCount < maxTurns"| N2
    N6 -->|"turnCount >= maxTurns"| N7["7. generateReport (weighted score + citations)"]
    N7 --> End((END))
```

> **Why Node 4 (`awaitCandidateAnswer`) is separate:** LangGraph restarts an interrupted node from line 1 when execution resumes. Putting `interrupt()` in a zero-side-effect node after `generateQuestion` guarantees Gemini is called once per turn and the evaluated question is byte-for-byte identical to the displayed question.

### Repository Indexing States & Safe Vector Replacement

- **States:** `pending` → `fetching` → `chunking` → `embedding` → `completed` | `partial` | `failed`
- **Partial recovery:** When individual file downloads time out or GitHub returns `treeTruncated: true`, previous file metadata/vectors are retained, `status` becomes `partial`, `lastSuccessfulCommitSha` is not overwritten, and subsequent retries at the same commit SHA re-attempt missing files.
- **Staged Qdrant replacement:** New/modified chunks are embedded and validated first, upserted with `isStaged: true` and a unique `indexVersion`, activated via `setPayload`, persisted to MongoDB (`indexedFiles`), and only then are obsolete vectors deleted. Note that MongoDB and Qdrant do not share a distributed transaction; this staged workflow keeps previously active vectors searchable if embedding, upsert, or activation fails.

### Embedding Model Migration Procedure

Changing `GEMINI_EMBEDDING_MODEL` or `GEMINI_EMBEDDING_DIMENSION` can change vector dimensions or embedding space. `ensureCollection()` refuses to mix mismatched dimensions in an existing collection. To migrate safely without losing data:
1. Point `QDRANT_GITHUB_COLLECTION` (and/or `QDRANT_RESUME_COLLECTION`) to a **new versioned collection name** (e.g., `prepmatrix_github_code_v2`).
2. Update `GEMINI_EMBEDDING_MODEL` and optional `GEMINI_EMBEDDING_DIMENSION`.
3. Re-index repositories (`POST /api/v1/repositories/:id/reindex` with `{ "force": true }`) and resumes against the new collection.
4. Verify retrieval quality before retiring the old collection.

---

## Tech Stack

- **Frontend:** React 19, Vite 8, Axios (with single-flight token refresh), Lucide Icons, Canvas Confetti, custom dark CSS design system
- **Backend:** Node.js 18+, Express 5, Mongoose 9, Zod 4, Axios, Multer, Bcrypt, JWT (`HS256`), Resend, `google-auth-library`, `pdf-parse`
- **AI & Orchestration:** LangGraph (`@langchain/langgraph`), LangChain (`@langchain/core`, `@langchain/google-genai`, `@langchain/qdrant`), Gemini API (OpenAI-compatible endpoint)
- **Data Stores:** MongoDB (users, resumes, repositories, interviews, LangGraph checkpoints), Qdrant (`prepmatrix_resumes` and `prepmatrix_github_code`)

---

## Project Structure

```text
PrepMatrix/
├── backend/
│   ├── config/
│   │   ├── db.js
│   │   └── gemini.js
│   ├── controllers/
│   │   ├── auth.controller.js
│   │   ├── interview.controller.js
│   │   ├── repository.controller.js
│   │   └── resume.controller.js
│   ├── middleware/
│   │   ├── auth.middleware.js
│   │   ├── multer.js
│   │   └── rateLimiter.middleware.js
│   ├── models/
│   │   ├── graphCheckpoint.model.js
│   │   ├── interview.model.js
│   │   ├── repository.model.js
│   │   ├── resume.model.js
│   │   └── user.model.js
│   ├── routes/
│   │   ├── auth.route.js
│   │   ├── interview.route.js
│   │   ├── repository.route.js
│   │   └── resume.route.js
│   ├── services/
│   │   ├── atsScorer.service.js
│   │   ├── codeChunker.service.js
│   │   ├── githubFetcher.service.js
│   │   ├── interviewGraph.service.js
│   │   ├── mongoCheckpointer.service.js
│   │   ├── ragRetriever.service.js
│   │   ├── repoIndexer.service.js
│   │   ├── secretRedactor.service.js
│   │   ├── starEvaluator.service.js
│   │   └── vectorStore.service.js
│   ├── tests/
│   │   ├── auditFixes.test.js
│   │   ├── github.test.js
│   │   ├── langgraph.test.js
│   │   ├── ragAndEvaluator.test.js
│   │   └── regression.test.js
│   ├── utils/
│   │   ├── aiservice.js
│   │   ├── emailTemplates.js
│   │   ├── geminiClient.js
│   │   ├── githubUrl.js
│   │   ├── pagination.js
│   │   └── sendemail.js
│   ├── .env.example
│   ├── docker-compose.yaml
│   └── index.js
└── frontend/
    ├── src/
    │   ├── components/
    │   │   ├── AtsMatcherRoom.jsx
    │   │   ├── AuthModal.jsx
    │   │   ├── GitHubRepositories.jsx
    │   │   ├── InterviewHistory.jsx
    │   │   ├── LandingPage.jsx
    │   │   ├── MockInterviewRoom.jsx
    │   │   ├── Navbar.jsx
    │   │   ├── ProfileSection.jsx
    │   │   └── ResumeVault.jsx
    │   ├── services/api.js
    │   ├── App.jsx
    │   └── index.css
    ├── .env.example
    └── vercel.json
```

---

## API Reference

Base URL: `/api/v1`

### Auth (`/api/v1/auth`)
| Method | Endpoint | Auth | Purpose |
| --- | --- | --- | --- |
| `POST` | `/signup` | Public (rate-limited) | Register user & send email OTP |
| `POST` | `/verify-otp` | Public (rate-limited) | Verify 6-digit email OTP |
| `POST` | `/resend-otp` | Public (rate-limited) | Resend verification OTP |
| `POST` | `/login` | Public (rate-limited) | Sign in & issue auth cookies |
| `POST` | `/refresh-token` | Cookie | Rotate refresh token & reissue access JWT |
| `POST` | `/google` | Public | Google OAuth sign-in |
| `POST` | `/forgot-password` | Public (rate-limited) | Send password reset link |
| `POST` | `/reset-password/:token` | Public (rate-limited) | Reset password |
| `POST` | `/logout` | Public | Clear session & cookies |
| `GET` | `/me` | Required | Fetch current verified user |
| `PUT` | `/profile` | Required | Update candidate profile |
| `PUT` | `/change-password` | Required | Change password |

### Resumes & ATS (`/api/v1/resume`)
| Method | Endpoint | Auth | Purpose |
| --- | --- | --- | --- |
| `POST` | `/upload` | Required | Upload PDF, parse text & structured JSON |
| `GET` | `/my-resumes` | Required | List user's resumes (cursor pagination: `?limit=&cursor=`) |
| `GET` | `/:id` | Required | Get structured resume details |
| `POST` | `/:id/ats-score` | Required | Score resume against a Job Description |
| `DELETE` | `/:id` | Required | Delete resume |

### GitHub Repositories (`/api/v1/repositories`)
| Method | Endpoint | Auth | Purpose |
| --- | --- | --- | --- |
| `POST` | `/` | Required (rate-limited) | Validate public GitHub URL & queue async indexing |
| `GET` | `/` | Required | List connected repos (cursor pagination: `?limit=&cursor=`) + resume URLs |
| `GET` | `/:id` | Required | Fetch repository metadata (ownership checked) |
| `GET` | `/:id/status` | Required | Poll indexing status (`pending`/`fetching`/`chunking`/`embedding`/`completed`/`partial`/`failed`), counts, `failedFilePaths`, errors |
| `POST` | `/:id/reindex` | Required (rate-limited) | Incremental (or `{ "force": true }` full) re-index |
| `DELETE` | `/:id` | Required | Remove repository record & Qdrant vectors |

### Interviews (`/api/v1/interview`)
| Method | Endpoint | Auth | Purpose |
| --- | --- | --- | --- |
| `POST` | `/start` | Required (rate-limited) | Start compiled LangGraph session |
| `POST` | `/submit-answer` | Required (rate-limited) | Resume graph with candidate answer & required explicit `turnNumber` (lease-locked) |
| `POST` | `/:id/retry-evaluation` | Required (rate-limited) | Retry any turn marked `incomplete` (max 3 retries) |
| `GET` | `/my-interviews` | Required | List past interview sessions (cursor pagination: `?limit=&cursor=`) |
| `GET` | `/:id` | Required | Fetch full session (`idealAnswer` hidden on unanswered turns) |
| `DELETE` | `/:id` | Required | Delete session & its LangGraph checkpoints |

Example `POST /api/v1/interview/start` body (backward-compatible with resume-only calls):

```json
{
  "resumeId": "674...",
  "repositoryIds": ["675..."],
  "interviewMode": "combined",
  "targetRole": "Full Stack Engineer",
  "difficulty": "medium",
  "maxTurns": 5
}
```

---

## Local Setup

### Prerequisites
- Node.js 18+
- MongoDB (local or Atlas)
- Qdrant (local via `backend/docker-compose.yaml` or Qdrant Cloud)
- Gemini API key
- Optional: server-side `GITHUB_TOKEN` (increases GitHub REST rate limit from 60 to 5,000 req/hr; never exposed to frontend)
- Optional: Resend API key & Google OAuth Client ID

### 1. Start Qdrant (optional local Docker)
```bash
cd backend
docker compose up -d
```

### 2. Backend
```bash
cd backend
npm install
cp .env.example .env   # Fill in MONGO_URI, secrets, GEMINI_API_KEY, QDRANT_URL, etc.
npm test               # Runs mocked unit, integration, and regression tests
npm run dev            # http://localhost:3000 (health check: /health)
```

### 3. Frontend
```bash
cd frontend
npm install
cp .env.example .env   # Set VITE_API_URL=http://localhost:3000/api/v1
npm run dev            # http://localhost:5173
```

---

## Key Environment Variables

See [backend/.env.example](backend/.env.example) and [frontend/.env.example](frontend/.env.example) for the complete list.

| Variable | Default | Purpose |
| --- | --- | --- |
| `MONGO_URI` | — | MongoDB connection URI |
| `ACCESS_TOKEN_SECRET` / `REFRESH_TOKEN_SECRET` | — | JWT signing secrets |
| `CLIENT_URL` | `http://localhost:5173` | Allowed CORS origin(s), comma-separated |
| `GEMINI_API_KEY` | — | Gemini LLM & embedding API key |
| `GEMINI_MODEL` / `GEMINI_FALLBACK_MODEL` | `gemini-3.8-flash` / `gemini-3.5-flash-lite` | Centralized generation models (`backend/config/gemini.js`) |
| `GEMINI_ATS_MODEL` / `GEMINI_RESUME_MODEL` | `gemini-3.8-flash` / `gemini-3.5-flash-lite` | Task-specific overrides for ATS & resume parsing |
| `GEMINI_EMBEDDING_MODEL` | `gemini-embedding-001` | Embedding model (dimension verified dynamically) |
| `GEMINI_EMBEDDING_DIMENSION` | unset (3072 default) | Optional Matryoshka dimension (`128–3072`); use new collection if changed |
| `GEMINI_TIMEOUT_MS` / `GEMINI_MAX_RETRIES` | `30000` / `2` | Request timeout & bounded retry count with jitter + `Retry-After` |
| `INTERVIEW_LOCK_LEASE_MS` | `60000` | Turn submission lease duration (min `10000` ms) |
| `QDRANT_URL` / `QDRANT_API_KEY` | `http://localhost:6333` | Qdrant endpoint & optional Cloud key |
| `QDRANT_RESUME_COLLECTION` | `prepmatrix_resumes` | Resume vector collection |
| `QDRANT_GITHUB_COLLECTION` | `prepmatrix_github_code` | GitHub code vector collection |
| `GITHUB_TOKEN` | unset | Optional server-side GitHub PAT for higher rate limits |
| `GITHUB_MAX_FILES` | `80` | Max source files indexed per repository |
| `GITHUB_MAX_FILE_BYTES` | `122880` | Max individual file size (120 KB) |
| `GITHUB_MAX_TOTAL_BYTES` | `1536000` | Max total fetched source size (~1.5 MB) |
| `GITHUB_MAX_REPO_SIZE_KB` | `100000` | Max GitHub repository size (~100 MB) |
| `GITHUB_FETCH_CONCURRENCY` | `5` | Concurrent GitHub blob requests |
| `CODE_CHUNK_MAX_CHARS` | `2600` | Target chunk size before fallback split |
| `RAG_GITHUB_TOP_K` | `4` | Code chunks retrieved per question |
| `RAG_CONTEXT_MAX_CHARS` | `9500` | Prompt evidence character budget |

---

## Testing & Verification

Automated tests run via Node's built-in test runner (`node --test tests/*.test.js`) with mocked GitHub, Qdrant, MongoDB, and Gemini APIs — no real API credits are consumed:

```bash
cd backend && npm test       # 38 tests passing
cd frontend && npm run lint  # 0 warnings, 0 errors (oxlint)
cd frontend && npm run build # Production Vite build
```

Covered areas include:
- Real Mongoose `Repository` validation of dotted/nested paths (`indexedFiles` array), deduplication, exact derived counts, legacy `fileHashes` conversion, and compound index checks (confirming no TTL index on `Interview`)
- Partial GitHub fetch recovery, truncated-tree protection, exact chunk counting across add/modify/delete/unchanged runs, and same-commit cache bypass for `partial` repositories
- Safe staged Qdrant replacement (uncommitted `isStaged: true` isolation, rollback on upsert/activation failure, preservation of active vectors, dimension-mismatch error, vector reconciliation)
- Centralized Gemini config (no retired models, dimension validation, `401` short-circuit, `404` fallback, `Retry-After` parsing) and strict Zod ATS validation without arbitrary fallback scores
- Strict GitHub URL parsing, resume URL extraction, commit-pinned `#Lstart-Lend` link generation, and traversal/SHA rejection
- `maxRedirects: 0` enforcement and non-retried `301`/`302` redirect blocking
- Secret detection/redaction, sensitive filename filtering, and prompt-injection sanitization
- Code-aware chunking boundaries, imports, line numbers, and metadata
- Qdrant server-side `userId` isolation and graceful fallback / honest `unavailable` reporting when GitHub/Qdrant fail
- IDF lexical weighting for rare code identifiers
- Compiled 7-node LangGraph execution: **no duplicate Gemini question call on resume**, **exact displayed-vs-evaluated question identity**, **checkpoint recovery across simulated server restarts**, **expired lease-lock recovery from checkpoint**, **stale-worker protection**, **checkpoint pruning**, and **concurrent/stale `turnNumber` duplicate submission rejection (`409`)**
- Deterministic `40/25/20/15` technical + STAR behavioral scoring and `incomplete` handling on invalid JSON or Gemini failures
- Cursor pagination helpers (limit clamping, malformed cursor handling, deterministic sorting)

---

## Security Notes & Known Limitations

- **Public repositories only:** Private GitHub repositories are rejected.
- **Untrusted source handling:** Repository content is treated strictly as untrusted data inside delimited evidence blocks; imported code and scripts are never executed.
- **External AI notice:** Selected source code snippets are sent to external embedding/LLM providers strictly for interview generation and evaluation.
- **In-process background work & rate limits:** Repository indexing runs via `setImmediate` and rate limiting is in-memory per process; multi-instance deployments should swap in a persistent queue (e.g., BullMQ/Redis) and a shared rate-limit store.
- **Email client eager init:** `backend/utils/sendemail.js` instantiates `new Resend(process.env.RESEND_API_KEY)` at module load time, so importing `auth.controller.js` requires `RESEND_API_KEY` to be set.
- **Live verification pending:** `backend/.env`, `frontend/.env`, and a running Docker/MongoDB/Qdrant stack are absent in this environment. Automated suites use mocks and real Mongoose schema validation; end-to-end verification against live MongoDB, Qdrant, GitHub API, and Gemini credentials remains pending.
- **No frontend unit-test runner installed:** Frontend verification covers `oxlint` (`0` errors, `0` warnings) and Vite production build (`npm run build`); component interaction tests remain manual until a test runner (e.g., Vitest + Testing Library) is added.
