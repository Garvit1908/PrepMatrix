# ⚡ PrepMatrix — AI Placement Prep & Adaptive Mock Interview Engine


---

## 🌟 Key Engineering Features

* 🧠 **GitHub Repository-Based RAG (Alongside Resume RAG):**
  - Connects public GitHub repositories via the REST API (in-memory, zero disk cloning, zero code execution).
  - Secret detection & redaction prior to embedding/LLM calls, code-aware chunking preserving functions/classes/imports/line numbers, and incremental commit-SHA + file-hash re-indexing.
  - Dedicated `prepmatrix_github_code` Qdrant collection with strict server-side `userId` + `repositoryId` metadata filters (fixed resume collection `prepmatrix_resumes` to filter server-side too).
  - Hybrid semantic + filename/function-name/keyword retrieval with graceful fallback to resume RAG.
* 🔄 **Six-Node Compiled LangGraph State Machine (`interrupt()` / `Command({ resume })`):**
  - Nodes: `prepareInterviewContext` → `retrieveContext` → `generateQuestion` (pauses via `interrupt()`) → `evaluateAnswer` → `determineNextTopic` → conditional edge (`retrieveContext` or `generateReport`).
  - Persistent MongoDB checkpointing (`GraphCheckpoint` + `MongoCheckpointSaver`) so sessions survive server restarts.
  - Atomic duplicate-answer lock preventing concurrent submissions from advancing multiple turns.
* 🎯 **Dual-Rubric Code-Grounded Evaluation (Zod Validated):**
  - **Technical questions:** deterministic weighted backend score (`40%` correctness, `25%` implementation understanding, `20%` conceptual depth, `15%` clarity).
  - **Behavioral questions:** STAR methodology (Situation, Task, Action, Result).
  - Failed evaluations are marked `incomplete` with controlled retry (`POST /api/v1/interview/:id/retry-evaluation`) — never assigned fabricated default scores.
* 🔍 **ATS Resume & Job Description Gap Matcher:**
  - In-memory PDF parsing (zero disk leakage) and semantic comparison against target company Job Descriptions.
  - Calculates 0-100 ATS pass score and identifies missing high-priority technical keywords.
* 🔐 **Hardened Dual-Token Authentication:**
  - 15m Access Token + 7d Rotating Refresh Token in `httpOnly` secure cookies with 15s grace window token-theft protection.

### New API Endpoints
```text
POST   /api/v1/repositories                 Connect public GitHub URL & queue async indexing
GET    /api/v1/repositories                 List connected repos + URLs detected in resumes
GET    /api/v1/repositories/:id             Get repository details (ownership checked)
GET    /api/v1/repositories/:id/status      Poll indexing progress
POST   /api/v1/repositories/:id/reindex     Incremental or forced re-index
DELETE /api/v1/repositories/:id             Delete repo record & Qdrant vectors
POST   /api/v1/interview/:id/retry-evaluation  Retry incomplete turn evaluation
```

`POST /api/v1/interview/start` now accepts `{ resumeId, repositoryIds, interviewMode, targetRole, difficulty, maxTurns }` (`interviewMode`: `"resume" | "github" | "combined"`, backward-compatible with resume-only calls).

### Running Tests & Build
```bash
# Backend unit & integration tests (mocked external APIs — zero API credits used)
cd backend && npm test

# Frontend production build
cd frontend && npm run build
```

### Known Limitations
- Public GitHub repositories only (private repositories are rejected).
- Indexing runs asynchronously in-process (`setImmediate`); use a persistent queue (e.g., BullMQ/Redis) for multi-instance deployments.
- Rate limiting is in-memory per process.
- Live MongoDB, Qdrant, GitHub API, and Gemini API verification requires real credentials in `backend/.env`.

---

## 🛠️ Tech Stack

- **Frontend:** React 19, Vite, Vanilla CSS Design System, Lucide Icons, Canvas Confetti
- **Backend Runtime:** Node.js, Express 5
- **AI & Orchestration:** LangGraph, LangChain, Google Gemini 3.8 Flash / 3.5 Flash Lite
- **Vector Database:** Qdrant (Docker Container on Port 6333)
- **Primary Database:** MongoDB Atlas, Mongoose 9
- **Authentication & Security:** JWT (HS256 Locked), Bcrypt, Node.js Native Crypto, Resend Email OTP

---

## 📂 Project Structure

```text
PrepMatrix/
├── backend/
│   ├── config/              # MongoDB connection
│   ├── controllers/         # Auth, Resume, and Interview controllers
│   ├── middleware/          # verifyToken, Multer in-memory, Rate limiters
│   ├── models/              # User, Resume, and Interview Mongoose models
│   ├── routes/              # Express REST API routes
│   ├── services/            # LangGraph StateGraph, Qdrant RAG, STAR Evaluator, ATS Scorer
│   ├── utils/               # Email templates & helpers
│   ├── docker-compose.yaml  # Local Qdrant container config
│   ├── index.js             # Express server entrypoint
│   └── package.json
├── frontend/
│   ├── src/
│   │   ├── components/      # MockInterviewRoom, AtsMatcherRoom, ResumeVault, AuthModal, Navbar
│   │   ├── services/        # Axios API client
│   │   ├── App.jsx          # Root application container
│   │   └── index.css        # Frosted glassmorphism design system
│   ├── index.html
│   └── package.json
├── .gitignore
└── README.md
```

---

## 🚀 Quick Start Guide

### 1. Start Qdrant Vector DB
```bash
cd backend
docker compose up -d
```
Qdrant Web Dashboard will be available at `http://localhost:6333/dashboard`.

### 2. Start Backend Server
```bash
cd backend
npm install
npm start
```
Backend runs on `http://localhost:3000`.

### 3. Start Frontend Client
```bash
cd frontend
npm install
npm run dev
```
Frontend runs on `http://localhost:5173`.
