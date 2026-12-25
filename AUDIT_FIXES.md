# PrepMatrix Audit Fixes & Reliability Tracker

Branch: `fix/audit-reliability-pass` (off `main` at `89b1b6e`)

## Baseline Findings (Phase A)
- **Mongoose `fileHashes` Map bug:** REPRODUCED via real `Repository` model (`Cast to Map failed` on dotted keys like `src/app.js`, `backend/auth.controller.js`).
- **Partial GitHub fetch failures:** Confirmed in `repoIndexer.service.js` — `removedFilePaths` treated failed blob downloads identically to confirmed deletions.
- **Incorrect `totalChunkCount`:** Confirmed in `repoIndexer.service.js` — subtracted `removedFilePaths.length` (file count) instead of summing actual chunk counts per file.
- **Destructive Qdrant replacement:** Confirmed in `vectorStore.service.js` — deleted existing vectors for `changedFilePaths` *before* replacement embeddings/upsert succeeded.
- **Hardcoded / retired Gemini models:** Confirmed `gemini-3.8-flash`/`gemini-3.5-flash-lite` hardcoded in `atsScorer.service.js` and `aiservice.js`; `gemini-2.5-flash` (rerouted since Dec 1, 2026) and `gemini-2.0-flash-lite` (retired) in `geminiClient.js`.
- **Frontend lint baseline:** **13 errors, 58 warnings** (`oxlint`), including early conditional return before hooks in `ProfileSection.jsx`.
- **Backend baseline tests:** 24/24 passing (mocked).
- **Environment:** `backend/.env` and `frontend/.env` absent; Docker daemon not running (`DOCKER_EXIT=1`). Live MongoDB/Qdrant/GitHub/Gemini E2E verification is **UNVERIFIED**.

## Phase Checklist
- [x] Phase A: Inspect repo, git status, reproduce bugs, baseline tests & lint
- [x] Phase B: Fix `indexedFiles` subdocument array, partial GitHub fetch (`partial` state), exact chunk counting, safe versioned Qdrant replacement
- [x] Phase C: Centralize Gemini config (`backend/config/gemini.js`), retry/backoff/jitter/`Retry-After`, strict ATS Zod validation, embedding dimension mismatch guard
- [x] Phase D: Fix 13 React Hooks errors in `ProfileSection.jsx`, resolve all 58 frontend lint warnings (**0 errors, 0 warnings**), add `.badge-orange`, key user-scoped components in `App.jsx`, honest `unavailable`/`fallback_resume` UI badges
- [x] Phase E: Lease-based interview turn lock + heartbeat renewal + stale-worker protection + checkpoint recovery + `pruneThreadCheckpoints` + 7-node LangGraph alignment
- [x] Phase F: Compound DB indexes (no TTL index on `Interview`), backward-compatible cursor pagination (`backend/utils/pagination.js`), 14 new real-Mongoose & regression tests (**38/38 total passing**)
- [x] Phase G: Final verification (`npm test`, `npm run lint`, `npm run build`, module-load check, `git diff --check`), `README.md` & `backend/.env.example` updated

## Live Testing Verification & Additional Bugs Caught
- **CRITICAL BUG CAUGHT (Qdrant SDK v1.19):** `@qdrant/js-client-rest@1.19.0` removed `client.search()`, causing live `TypeError: client.search is not a function`. Fixed via `queryPointsCompat()` in `backend/services/vectorStore.service.js` (uses `client.query()` with `client.search()` fallback for legacy clients/mocks). Added regression test (`searchGitHubCodeChunks supports @qdrant/js-client-rest v1.19 query()`).
- **HIGH BUG CAUGHT (Gemini Timeout Classification):** OpenAI SDK throws `APIConnectionTimeoutError` with `"Request timed out."` which bypassed `msg.includes("timeout")` in `classifyGeminiError()`, blocking retry/fallback to `gemini-3.5-flash-lite` when `gemini-3.8-flash` spiked with `503`/timeout. Fixed in `backend/config/gemini.js` and added regression test.
- **Live MongoDB (`prepmatrix_audit_verify`, dropped after test):** Dotted `indexedFiles` save/reload (`count=5, chunks=20`), duplicate repo `11000`, compound index `IXSCAN=true`, `MongoCheckpointSaver` persistence & `pruneThreadCheckpoints` (`pruned=2`), atomic lease lock contention, zero TTL indexes on `Interview` — **ALL PASSED**.
- **Live Qdrant Docker (`qdrant_vector_db` on `:6333`, temp collection deleted after test):** Existing `prepmatrix_resumes` confirmed `dim=3072` (matches `gemini-embedding-001`). Isolation + `isStaged` exclusion + `setPayload` activation + obsolete cleanup via `client.query()` — **ALL PASSED**.
- **Live Gemini API:** `gemini-3.8-flash` (available, currently returning transient `503` high-demand spikes), `gemini-3.5-flash-lite` (`200 OK` ~1.1s, automatic fallback verified live!), `gemini-embedding-001` (`dim=3072`, ~866ms). Confirmed `gemini-2.0-flash-lite` is retired (`NOT_FOUND`).
- **Backend test suite after live fixes:** **`39/39 passed, 0 failed, 0 skipped`** (`duration_ms 5799.1306`).
- **Local dev stack:** Backend `http://localhost:5050` (`database: "connected"`), Frontend `http://localhost:5174`, Qdrant `http://localhost:6333` (moved off occupied ports `3000`/`4000`/`5173`).

## Final Verification Results
- `backend`: `npm test` → **39/39 passed, 0 failed, 0 skipped**
- `backend`: module-load check → `ALL_MODULES_LOADED_OK` (with `RESEND_API_KEY` set; noted eager `new Resend()` in `backend/utils/sendemail.js`)
- `frontend`: `npm run lint` (`oxlint`) → **0 warnings, 0 errors** (down from 58 warnings, 13 errors)
- `frontend`: `npm run build` (`vite build`) → succeeded in **1.70s** (`dist/assets/index-CySnrwAa.js` 416.19 kB)
- Live MongoDB / Qdrant / Gemini API checks → **PASSED** (isolated test DB & collection cleaned up)
- Full interactive browser E2E (signup OTP, PDF upload, GitHub repo connect, interview room UI, backend restart resume) → **Ready for user testing at `http://localhost:5174`**
