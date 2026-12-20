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
  - Uses commit SHA caching and per-file SHA-256 content hashes to re-embed only modified or new files and delete stale chunks.
- **Code-Aware Chunking & Hybrid Qdrant Retrieval**
  - Splits code along logical boundaries (functions, classes, routes, React components, SQL DDL, Markdown headings) preserving comments, imports, `startLine`/`endLine`, `functionName`, `commitSha`, and `contentHash`, with an overlapping line-window fallback.
  - Uses two separate Qdrant collections with **server-side metadata filtering** for candidate isolation:
    - `prepmatrix_resumes` (filtered by `userId` + `resumeId`)
    - `prepmatrix_github_code` (filtered by `userId` + `repositoryId`)
  - Detects embedding vector dimensions dynamically from the configured embedding model (never hardcoded).
  - Blends semantic similarity with **camelCase-aware IDF lexical weighting** and Jaccard deduplication so rare identifiers (e.g., `verifyWebhookSignature`) rank above common tokens (`user`, `data`).
  - Gracefully falls back to resume RAG if GitHub retrieval fails or Qdrant is unavailable.
- **Compiled LangGraph Workflow with Durable Pause/Resume**
  - Runs the actual compiled `StateGraph` backed by `MongoCheckpointSaver` (`GraphCheckpoint` collection) so active sessions survive server restarts.
  - Isolates `interrupt()` inside a dedicated, pure **`awaitCandidateAnswer`** node *after* `generateQuestion` persists state — so resuming with `Command({ resume })` **never** re-executes Gemini question generation, avoids duplicate token charges, and guarantees evaluation uses the exact question displayed to the candidate.
  - Prevents duplicate/concurrent or stale answer submissions with an atomic `pendingTurnLock` and optional `turnNumber` check (`409 Conflict`).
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

### LangGraph Execution Flow

```mermaid
flowchart TD
    Start((START)) --> N1["1. prepareInterviewContext"]
    N1 --> N2["2. retrieveContext (Hybrid Resume + GitHub)"]
    N2 --> N3["3. generateQuestion (Gemini + anti-repetition)"]
    N3 --> Gate["awaitCandidateAnswer (pure interrupt() gate)"]
    Gate -->|"Command({ resume: answer })"| N4["4. evaluateAnswer (40/25/20/15 or STAR, Zod)"]
    N4 --> N5["5. determineNextTopic (adaptive difficulty)"]
    N5 -->|"turnCount < maxTurns"| N2
    N5 -->|"turnCount >= maxTurns"| N6["6. generateReport (weighted score + citations)"]
    N6 --> End((END))
```

> **Why `awaitCandidateAnswer` is separate:** LangGraph restarts an interrupted node from line 1 when execution resumes. Putting `interrupt()` in a zero-side-effect node after `generateQuestion` guarantees Gemini is called once per turn and the evaluated question is byte-for-byte identical to the displayed question.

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
│   ├── config/db.js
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
│   │   ├── github.test.js
│   │   ├── langgraph.test.js
│   │   ├── ragAndEvaluator.test.js
│   │   └── regression.test.js
│   ├── utils/
│   │   ├── aiservice.js
│   │   ├── emailTemplates.js
│   │   ├── geminiClient.js
│   │   ├── githubUrl.js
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
| `GET` | `/my-resumes` | Required | List user's resumes |
| `GET` | `/:id` | Required | Get structured resume details |
| `POST` | `/:id/ats-score` | Required | Score resume against a Job Description |
| `DELETE` | `/:id` | Required | Delete resume |

### GitHub Repositories (`/api/v1/repositories`)
| Method | Endpoint | Auth | Purpose |
| --- | --- | --- | --- |
| `POST` | `/` | Required (rate-limited) | Validate public GitHub URL & queue async indexing |
| `GET` | `/` | Required | List connected repos + URLs detected in resumes |
| `GET` | `/:id` | Required | Fetch repository metadata (ownership checked) |
| `GET` | `/:id/status` | Required | Poll indexing status, file/chunk counts, errors |
| `POST` | `/:id/reindex` | Required (rate-limited) | Incremental (or `{ "force": true }` full) re-index |
| `DELETE` | `/:id` | Required | Remove repository record & Qdrant vectors |

### Interviews (`/api/v1/interview`)
| Method | Endpoint | Auth | Purpose |
| --- | --- | --- | --- |
| `POST` | `/start` | Required (rate-limited) | Start compiled LangGraph session |
| `POST` | `/submit-answer` | Required (rate-limited) | Resume graph with candidate answer & optional `turnNumber` |
| `POST` | `/:id/retry-evaluation` | Required (rate-limited) | Retry any turn marked `incomplete` (max 3 retries) |
| `GET` | `/my-interviews` | Required | List past interview sessions |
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
| `GEMINI_MODEL` / `GEMINI_FALLBACK_MODEL` | `gemini-2.5-flash` / `gemini-2.0-flash-lite` | Configurable generation models |
| `GEMINI_EMBEDDING_MODEL` | `gemini-embedding-001` | Embedding model (dimension probed dynamically) |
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
cd backend && npm test       # 24 tests passing
cd frontend && npm run build # Production Vite build
```

Covered areas include:
- Strict GitHub URL parsing, resume URL extraction, commit-pinned `#Lstart-Lend` link generation, and traversal/SHA rejection
- `maxRedirects: 0` enforcement and non-retried `301`/`302` redirect blocking
- Secret detection/redaction, sensitive filename filtering, and prompt-injection sanitization
- Code-aware chunking boundaries, imports, line numbers, and metadata
- Qdrant server-side `userId` isolation, dynamic embedding dimensions, and graceful fallback when Qdrant/GitHub fail
- Commit SHA short-circuiting and incremental file-hash re-indexing
- IDF lexical weighting for rare code identifiers
- Compiled LangGraph execution: **no duplicate Gemini question call on resume**, **exact displayed-vs-evaluated question identity**, **checkpoint recovery across simulated server restarts**, and **concurrent/stale `turnNumber` duplicate submission rejection (`409`)**
- Deterministic `40/25/20/15` technical + STAR behavioral scoring and `incomplete` handling on invalid JSON or Gemini failures

---

## Security Notes & Known Limitations

- **Public repositories only:** Private GitHub repositories are rejected.
- **Untrusted source handling:** Repository content is treated strictly as untrusted data inside delimited evidence blocks; imported code and scripts are never executed.
- **External AI notice:** Selected source code snippets are sent to external embedding/LLM providers strictly for interview generation and evaluation.
- **In-process background work & rate limits:** Repository indexing runs via `setImmediate` and rate limiting is in-memory per process; multi-instance deployments should swap in a persistent queue (e.g., BullMQ/Redis) and a shared rate-limit store.
- **Live verification pending:** Automated suites use mocks; end-to-end verification against live MongoDB, Qdrant, GitHub API, and Gemini credentials should be run after populating `backend/.env`.
