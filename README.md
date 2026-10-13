# ⚡ PrepMatrix — AI Placement Prep & Adaptive Mock Interview Engine

> **Autonomous technical interview preparation platform powered by LangGraph, Qdrant Vector RAG, Google Gemini 3.8 Flash, and React.**

---

## 🌟 Key Engineering Features

* 🧠 **Cyclic State Machine for Mock Interviews (LangGraph):**
  - Stateful conversational loop asking targeted architectural & coding questions one after another.
  - Generates dynamic follow-ups probing edge cases, concurrency, and trade-offs.
* 📚 **Project-Grounded Vector RAG (LangChain + Qdrant):**
  - Chunks candidate's uploaded resume projects and work history into vector embeddings.
  - Dynamically retrieves specific architectural details so interview questions are anchored in the candidate's actual work.
* 🎯 **Strict STAR Method Answer Scoring (Structured JSON):**
  - Evaluates candidate answers across Situation, Task, Action, and Result (scores 0-10) with constructive recruiter feedback.
* 🔍 **ATS Resume & Job Description Gap Matcher:**
  - In-memory PDF parsing (zero disk leakage) and semantic comparison against target company Job Descriptions.
  - Calculates 0-100 ATS pass score and identifies missing high-priority technical keywords.
* 🔐 **Enterprise-Grade Dual-Token Authentication:**
  - 15m Access Token + 7d Rotating Refresh Token in `httpOnly` secure cookies with 15s grace window token-theft protection.
  - Bcrypt 72-byte truncation mitigation via SHA-256 pre-hashing.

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
