# Security Audit Report — AI Assessment Engine (KP Nexora)

**Audit Date:** 2026-12-22  
**Repository:** `saini0156/ai-assessment-engine` (Current branch: `nitish/backend`)  
**Scope:** Full Phase 1 Inspection — Backend (`backend/`), Frontend (`frontend/`), Database/Storage (`Supabase`), Secrets & Git History, Automated Tests, and Vercel Serverless Readiness.

> [!NOTE]
> All findings below are strictly evidence-backed from direct file reads and command output. No production secrets, passwords, API keys, or credentials are printed in this report.

---

## 1. Repository Architecture & Environment Inventory

### Directory Structure Verified
- **Backend:** `backend/app/` (FastAPI `app.main:app`, SQLAlchemy 2.0 ORM models in `backend/app/models/`, API routers in `backend/app/api/`, services in `backend/app/services/`, SQL migrations in `backend/migrations/001..007`, tests in `backend/tests/`).
- **Frontend:** `frontend/` (Next.js `15.5.29` runtime / `^15.1.0`, React `^19.0.0`, Tailwind CSS `^3.4.17`, API client in `frontend/src/lib/api.ts`, local Next proxy in `frontend/src/app/api/backend/[...path]/route.ts`, token store in `frontend/src/lib/session.ts`).
- **Deployment Configs Present:** None for Render (`render.yaml` absent) or Vercel (`vercel.json` absent at repo/backend root) or GitHub Actions (`.github/` absent).
- **Environment Files & Git History:**
  - `.gitignore` excludes `.env`, `.env.*`, `backend/.env`, `backend/.env.*`, `frontend/.env.local`.
  - Git tracked files: `backend/.env.example`, `frontend/.env.example`, `frontend/next-env.d.ts` only.
  - Historical secret scan (`git log --all` for `AIzaSy`, `gsk_`, `sb_secret`, `rzp_live`, `rzp_test`, and `.env` file history) found **0** committed `.env` files or API key prefixes in tracked commits.
  - Backend env vars referenced (`backend/app/config.py`, `backend/app/`): `APP_NAME`, `ENVIRONMENT`, `DATABASE_URL`, `DB_ECHO`, `DB_POOL_SIZE`, `DB_MAX_OVERFLOW`, `DB_POOL_TIMEOUT`, `DB_USE_NULLPOOL`, `REDIS_URL`, `JWT_SECRET_KEY`, `JWT_ALGORITHM`, `ACCESS_TOKEN_EXPIRE_MINUTES`, `GOOGLE_CLIENT_ID`, `FRONTEND_ORIGINS`, `FRONTEND_URL`, `GEMINI_API_KEY` / `GEMINI_API_KEYS` / `GEMINI_API_KEY_N`, `GROQ_API_KEY` / `GROQ_API_KEYS` / `GROQ_API_KEY_N`, `OPENAI_API_KEY`, `FREELLMAPI_URL`, `FREELLMAPI_KEY`, `DEFAULT_PROVIDER`, `RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_DEV_PRINT_ONLY`, `EMAIL_WEBHOOK_URL`, `EMAIL_WEBHOOK_SECRET`, `SMTP_EMAIL`, `SMTP_APP_PASSWORD`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `QUIZ_RATE_LIMIT_PER_MIN`, `QUIZ_FRESH_RATE_LIMIT_PER_MIN`, `AUTH_LOGIN_RATE_LIMIT_PER_MIN`, `FORGOT_PASSWORD_RATE_LIMIT_PER_MIN`, `TUTOR_RATE_LIMIT_PER_MIN`, `SEED_DEFAULT_USERS`, `DEFAULT_ADMIN_EMAIL`, `DEFAULT_ADMIN_PASSWORD`, `TESTING`.
  - Frontend env vars referenced: `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_USE_MOCK_LEADERBOARD`.

---

## 2. Baseline Verification Results (Pre-Remediation)

| Check | Scope / Command | Outcome | Notes |
|---|---|---|---|
| Full pytest discovery | `cd backend && py -m pytest -q` | **Error (Exit 1)** | Collects `backend/final_test.py` which runs `requests.post("http://localhost:8000/...")` at import time (`WinError 10061`). |
| Backend unit/API suite | `cd backend && py -m pytest tests/ -q` | **107 passed, 8 failed** (`17.42s`) | Failures in `test_admin.py`, `test_auth.py`, `test_quiz_language.py` (2), `test_security_hardening.py`, `test_tutor.py` (3). |
| Frontend dependency audit | `cd frontend && npm audit --json` | **0 vulnerabilities** | `info/low/moderate/high/critical = 0`. |
| Python SAST/dep scanners | `pip-audit`, `bandit`, `semgrep`, `ruff`, `mypy` | **Not installed** locally | Available only after optional install or CI setup. |

---

## 3. Security Audit Findings

### Critical Severity

#### C-1. In-Memory JWT Token Revocation Blocklist Bypassed Across Serverless Instances
- **Status:** Confirmed
- **Affected Files & Lines:**
  - `backend/app/services/auth_service.py` (Lines 39-41, 133-146, 177-180, 668-671)
- **Description:** `revoke_token()` and `is_token_revoked()` store raw revoked tokens exclusively in a process-local Python `set` (`_token_blocklist: Set[str] = set()`). Furthermore, `reset_password_with_token()` (`670-671`) contains only a placeholder comment (`# Note: In production, you'd revoke all refresh tokens here`) and never invalidates prior active JWTs after a password reset or admin password reset.
- **Reproduction Conditions:**
  1. Student signs in on Vercel instance A (`access_token` issued with `jti`).
  2. Student calls `POST /api/v1/auth/logout`, `DELETE /api/v1/auth/me`, or resets their password via `/auth/reset-password`.
  3. Replay the old Bearer token on Vercel instance B (or after cold start).
- **Potential Impact:** Logged-out, password-reset, and self-deleted session JWTs remain valid for up to `ACCESS_TOKEN_EXPIRE_MINUTES` (`1440` minutes / 24h) across serverless invocations.
- **Recommended Remediation:** Persist revoked token `jti` digests + `expires_at` AND per-user `tokens_valid_after` timestamp in PostgreSQL (with fast indexed lookup / optional TTL cache cleanup) so revocation is enforced globally across all instances and immediately invalidates all prior tokens on password reset / password change / admin suspension.

---

### High Severity

#### H-1. Unauthenticated Quiz Session Retrieval (`GET /quiz/{quiz_session_id}`) — IDOR & Private Syllabus Leakage
- **Status:** Confirmed
- **Affected Files & Lines:**
  - `backend/app/api/quiz.py` (Lines 423-451)
- **Description:** `get_quiz_by_id` has **no** `Depends(get_current_user)` authentication dependency and **no** ownership verification (`session_store.get_session()` reconstructs any active `QuizSession` by ID).
- **Reproduction Conditions:** Any unauthenticated caller or another logged-in student sends `GET /api/v1/quiz/{quiz_session_id}` with any valid session ID (`qs_...`).
- **Potential Impact:** Exposes another student's active assessment questions—including questions derived from private/paid uploaded notes—and allows cross-student snooping.
- **Recommended Remediation:** Require `Depends(get_current_user)` and enforce `owner_id == current_user.id` (or `current_user.role == "admin"`), returning `403` otherwise (verify frontend `quiz/[id]/page.tsx` sends Auth token).

#### H-2. Unauthenticated Feedback Retrieval & Unowned/Unauthenticated Feedback Submission
- **Status:** Confirmed
- **Affected Files & Lines:**
  - `backend/app/api/quiz.py` (Lines 509-529)
  - `backend/app/services/feedback_service.py` (Lines 22, 37-112)
  - `backend/app/services/db_service.py` (Lines 2017-2044)
- **Description:**
  - `GET /api/v1/quiz/{quiz_session_id}/feedback` (`quiz.py:526-529`) has **zero authentication or authorization** and returns all feedback records (including `user_id` and `review_text`) for any `quiz_session_id`.
  - `POST /api/v1/quiz/{quiz_session_id}/feedback` (`quiz.py:509-523`) uses `get_optional_current_user`, performs no ownership check on `quiz_session_id`, and has no rate limiting. Note also `QuizFeedbackCreate` (`schemas.py:811`) accepts an arbitrary client-supplied `user_id` field (though overwritten if `current_user` is logged in, an anonymous caller could potentially leave/ignore `user_id` in `data`).
- **Reproduction Conditions:** Send `GET /api/v1/quiz/<any_session_id>/feedback` without an `Authorization` header, or `POST /api/v1/quiz/<any_session_id>/feedback` anonymously.
- **Potential Impact:** Unauthorized read access to user feedback + `user_id` values, feedback spam/storage exhaustion, and serverless write failure (`feedback_service.py:37-55` writes to `backend/data/quiz_feedback.json`).
- **Recommended Remediation:** Require `get_current_user` + session-owner/admin verification on both `POST` and `GET` `/{quiz_session_id}/feedback`, drop client `user_id` from `QuizFeedbackCreate`, enforce rate limiting on `POST`, and remove mandatory local disk writes on read-only serverless runtimes.

#### H-3. Unauthenticated Quiz History Fallback Leaks All Users' Quiz Attempts
- **Status:** Confirmed
- **Affected Files & Lines:**
  - `backend/app/api/quiz.py` (Lines 294-312)
  - `backend/app/services/db_service.py` (Lines 1425-1457)
- **Description:** `GET /api/v1/quiz/history` uses `get_optional_current_user`; when `current_user` is `None`, it calls `db_service.get_quiz_history(limit=limit)` which returns recent `QuizSession` records across **all users and subjects** (including private subjects).
- **Reproduction Conditions:** Send `GET /api/v1/quiz/history` with no `Authorization` header.
- **Potential Impact:** Exposes recent student quiz activity, scores, and private subject names to unauthenticated users.
- **Recommended Remediation:** Require `Depends(get_current_user)` on `GET /api/v1/quiz/history` (or require explicit admin authorization for global cross-user history; keep `my-history` strictly user-scoped). Check frontend callers (no callers of unauthenticated `/quiz/history` were found in `frontend/src/`).

#### H-4. Quiz Session Expiration Not Enforced Server-Side & `"demo-student-id"` Ownership Bypass
- **Status:** Confirmed
- **Affected Files & Lines:**
  - `backend/app/api/quiz.py` (Lines 189-210)
  - `backend/app/services/session_store.py` (Lines 51-53, 179-242)
  - `backend/app/services/db_service.py` (Lines 917, 1024-1169)
- **Description:**
  1. `submit_quiz()` only checks memory `_timestamps` (`ttl_seconds = 6 * 3600` in `SessionStore`), NOT `QuizSession.started_at` / `timer_minutes` in PostgreSQL. Once a session is reconstructed from PostgreSQL (`db_service.get_internal_session` lines 1112-1169), it has no expiration check at all, and DB `status == 'expired'` is not rejected before grading unless checked cleanly.
  2. `quiz.py:193` allows submission if `owner_id == "demo-student-id"` or `owner_id is None`, and `db_service.persist_quiz_submission()` (`1066-1070`) reassigns `session.user_id` during submission.
  3. `session_store.is_submitted()` & `get_submit_lock()` fall back to process-local sets/locks when Redis is unavailable (`session_store.py:164-193`); duplicate submission race protection on PostgreSQL depends on `persist_quiz_submission()` checking `session.status == "submitted"`, which without an atomic `WHERE status = 'in_progress'` update or `SELECT ... FOR UPDATE` can race under concurrent requests across two Vercel instances.
- **Reproduction Conditions:** Generate a quiz session, wait past expiration or switch serverless instance, or fire concurrent `POST /api/v1/quiz/submit` requests without Redis.
- **Potential Impact:** Students can submit expired exams indefinitely; concurrent requests without atomic DB guard risk duplicate `QuizAnswer` inserts or race anomalies.
- **Recommended Remediation:** Persist `expires_at` (or compute server-side from `started_at` + grace window) in `quiz_sessions`, reject expired sessions (`410`/`409`) server-side, remove `"demo-student-id"` ownership bypass, and perform atomic conditional update (`UPDATE quiz_sessions SET status='submitted' ... WHERE id=:id AND status='in_progress'`) inside the DB transaction.

#### H-5. Rate Limiter Is Per-Instance In-Memory Without Redis & Relies on Raw `request.client.host`
- **Status:** Confirmed
- **Affected Files & Lines:**
  - `backend/app/services/rate_limiter.py` (Lines 16-67)
  - `backend/app/api/auth.py` (Lines 183, 412, 469)
  - `backend/app/api/quiz.py` (Lines 103-109, 362-368, 509-523)
  - `backend/app/api/syllabus.py` (Lines 281, 311)
- **Description:**
  1. `SlidingWindowRateLimiter` falls back silently to in-memory `self._hits` whenever `REDIS_URL` is unset or Redis errors (`rate_limiter.py:45-56`). On Vercel serverless, every cold/parallel instance has an empty counter, making memory-only rate limits ineffective against brute force or AI credit abuse.
  2. `auth.py:183`, `auth.py:469`, and `rate_limiter.py:64` read `request.client.host` directly. Behind Vercel/Render proxies, `request.client.host` is typically the reverse proxy IP unless `x-forwarded-for` / `x-vercel-forwarded-for` is parsed safely, risking global bucket collisions or inaccurate audit IP logs.
  3. Several abuse-sensitive routes lack rate limiting: `POST /auth/signup`, `POST /auth/google`, `POST /auth/reset-password`, `POST /syllabus/upload-my-pdf`, and `POST /quiz/{id}/feedback`.
- **Reproduction Conditions:** Deploy without Redis to Vercel serverless, or send >10 failed login requests spread across parallel requests / cold starts.
- **Potential Impact:** Credential-stuffing/brute force on `/auth/login`, `/auth/forgot-password`, and AI/TTS quota drain on unthrottled endpoints.
- **Recommended Remediation:** Implement PostgreSQL-backed shared sliding-window / fixed-window counters (with optional Redis acceleration that does NOT silently bypass limiting if Redis is down), extract client IP from trusted proxy headers safely (`x-vercel-forwarded-for` / first untrusted hop in `x-forwarded-for`), and apply rate limits to signup, Google login, password reset, uploads, and feedback.

#### H-6. Silent In-Memory Fallback for User Accounts (`_in_memory_users`)
- **Status:** Confirmed
- **Affected Files & Lines:**
  - `backend/app/services/auth_service.py` (Lines 37, 204-217, 229-240, 277-289, 445-456)
- **Description:** If inserting a new user fails in PostgreSQL (`create_user` / `get_or_create_google_user`), `auth_service.py` catches `Exception`, rolls back, and stores the user in `_in_memory_users`.
- **Reproduction Conditions:** Any transient DB constraint/connection error during signup or Google login on Vercel.
- **Potential Impact:** Creates phantom users tied to one ephemeral serverless container that vanish on subsequent requests (and masks real DB failures instead of returning `503`/`500`).
- **Recommended Remediation:** Remove `_in_memory_users` silent DB fallback outside `TESTING`; raise explicit HTTP `503`/`500` errors on DB failures.

#### H-7. Plaintext Password Emailed on Admin Reset & Unmigrated Legacy SHA-256 Hashes
- **Status:** Confirmed
- **Affected Files & Lines:**
  - `backend/app/services/auth_service.py` (Lines 62-75, 687-785)
  - `backend/app/services/email_service.py` (Lines 240-284)
- **Description:**
  1. `verify_password()` (`68-71`) accepts legacy unsalted SHA-256 hashes (`hashlib.sha256(...).hexdigest()`), and `authenticate_user()` (`330-337`) never rehashes verified legacy SHA-256 credentials into Argon2id.
  2. `send_admin_password_reset_email()` (`email_service.py:262, 276`) sends raw plaintext passwords inside email bodies when `admin_reset_password` or `manager_set_password` runs.
- **Potential Impact:** Legacy SHA-256 hashes remain vulnerable to fast offline cracking if DB rows leak; plaintext temporary passwords persist in mail logs/inboxes.
- **Recommended Remediation:** Automatically rehash legacy SHA-256 passwords (and outdated Argon2 parameters via `pwd_hasher.check_needs_rehash`) to Argon2id inside `authenticate_user()` upon successful login; replace plaintext password emails with single-use hashed password-reset links (or mark temporary reset flow for immediate change + token expiry).

#### H-8. SQLAlchemy Pool Configuration Risks Supabase Connection Exhaustion on Serverless + Daemon Lifespan Thread
- **Status:** Confirmed
- **Affected Files & Lines:**
  - `backend/app/database.py` (Lines 19, 34-43)
  - `backend/app/config.py` (Lines 40-43)
  - `backend/app/main.py` (Lines 22-26, 212-230)
- **Description:**
  1. When `DATABASE_URL` points to Supabase PostgreSQL without `:6543/` or explicit `DB_USE_NULLPOOL=true`, `database.py:37-41` creates a `QueuePool` of `pool_size=20, max_overflow=30` (up to 50 DB connections per serverless container). Concurrent Vercel function instances can quickly hit PostgreSQL `max_connections`.
  2. `main.py:25` starts `threading.Thread(target=_bootstrap_db_background, daemon=True)` in FastAPI `lifespan`, running `Base.metadata.create_all` and `ALTER TABLE` schema migrations at request cold start. In serverless runtimes, background daemon threads spawned inside `lifespan` can be frozen before finishing when the response returns.
- **Potential Impact:** `FATAL: remaining connection slots are reserved` / pool exhaustion under concurrent serverless load, and incomplete startup migrations on Vercel.
- **Recommended Remediation:** Auto-enable `NullPool` (or minimal `pool_size=1, max_overflow=2`) when running on Vercel (`os.getenv("VERCEL")`), support/prefer Supabase Transaction Pooler (`:6543/` with `prepare_threshold=None`), and guard DDL/seeding behind explicit migration scripts rather than unawaited daemon threads on Vercel.

#### H-9. Unmounted `topics.py` Logs Raw Gemini API Key & Contains Dead Unauthenticated Route
- **Status:** Confirmed (Not mounted in `main.py`, so not reachable over HTTP currently; confirmed in codebase)
- **Affected Files & Lines:**
  - `backend/app/api/topics.py` (Lines 27-28, 65, 74-101, 102-119)
- **Description:** `topics.py:65` passes raw `api_key` into `logger.info(..., extra={"provider": "gemini", "key": key})`, lines `76-100` contain dead code referencing undefined `_call_free_llm`, and `/extract-topics` has no auth or size bounds.
- **Potential Impact:** Secret exposure in logs and open unauthenticated AI proxy if `topics.router` is ever mounted.
- **Recommended Remediation:** Remove/archive unused `topics.py` (or strip raw key logging, add auth, and clean unreachable code).

---

### Medium Severity

#### M-1. Vercel Serverless Hard Incompatibilities (`4.5 MB` Request Body Cap, Commercial Hobby Restriction, Missing MIME Lib, Ephemeral Disk)
- **Status:** Confirmed
- **Affected Files & Lines:**
  - `backend/app/api/syllabus.py` (Lines 30-35, 39, 45-65, 117-129)
  - `backend/app/services/feedback_service.py` (Lines 22, 37-55)
  - `backend/app/services/podcast_service.py` (Lines 8-10, 121-123)
  - `backend/app/services/db_service.py` (Lines 58-109)
  - `backend/app/services/llm_service.py` (Lines 586, 630, 659-663, 714, 806)
- **Description:**
  1. **4.5 MB Upload Body Cap on Vercel Hobby:** `syllabus.py:39` allows 10 MB uploads (`MAX_UPLOAD_SIZE_BYTES = 10 * 1024 * 1024`), exceeding Vercel Hobby's **4.5 MB** serverless body limit (`413 FUNCTION_PAYLOAD_TOO_LARGE`).
  2. **Vercel Hobby Commercial Restriction:** Vercel's Hobby plan explicitly forbids commercial / paid SaaS usage (`subscriptions.py` accepts live Razorpay payments).
  3. **Disabled MIME Detection:** `requirements.txt` does not include `python-magic`; `syllabus.py:34` sets `HAS_MAGIC = False`. Text uploads are only checked by `.txt` extension, and PDFs rely only on `PdfReader` parsing without an explicit `%PDF-` magic header check.
  4. **Local Disk Writes & Ephemeral Memory Caches:** `feedback_service.py:37-55` writes `backend/data/quiz_feedback.json` locally (fails silently on Vercel's read-only deployment bundle); `_TTLCache`, `_cooldowns`, and `DEAD_MODELS` do not persist across serverless instances.
  5. **Timeouts:** Multi-batch quiz generation / podcast `llm_service` + `edge-tts` (`_TTS_TOTAL_TIMEOUT_SECONDS = 45.0`) + OCR can approach proxy/function timeout windows under multiple provider retries. Also verify Vercel serverless Python bundle size (`<500 MB` uncompressed).
- **Recommended Remediation:** Keep upload validation strict (`%PDF-` magic bytes + UTF-8/MIME content check), add direct-to-Supabase-Storage signed upload URL flow for >4 MB PDFs (while keeping multipart upload working for <4.5 MB / local / Render), move feedback/session state strictly to PostgreSQL (only write temp files under `tempfile.gettempdir()` if ever needed), and clearly document Vercel Hobby non-commercial + 4.5 MB restrictions (requiring Vercel Pro for commercial use / 20 MiB opt-in).

#### M-2. JWT Claim Policy (`iss`/`aud`/Algorithm Allowlist) & Incomplete Startup Env Validation
- **Status:** Confirmed
- **Affected Files & Lines:**
  - `backend/app/config.py` (Lines 52-68, 129, 134)
  - `backend/app/services/auth_service.py` (Lines 149-187)
- **Description:**
  - `config.py:53` accepts arbitrary `JWT_ALGORITHM` without enforcing an allowlist (e.g. `HS256`/`HS384`/`HS512`, blocking `none`/asymmetric key confusion).
  - `create_access_token` / `decode_access_token` do not include/verify `iss`, `aud`, or `typ` claims (while maintaining backward-compatible grace handling if desired during migration).
  - Startup validation checks `JWT_SECRET_KEY` length (`>= 32`), but does not warn/fail on `ENVIRONMENT=production` with missing `DATABASE_URL` (falls back silently to `/tmp/quiz_pro_engine.db` ephemeral SQLite in `database.py:21-25`!) or localhost `FRONTEND_URL`/`FRONTEND_ORIGINS`.
- **Potential Impact:** Ephemeral `/tmp` SQLite data loss if `DATABASE_URL` is accidentally omitted in production Vercel env vars.
- **Recommended Remediation:** Pin `JWT_ALGORITHM` to safe HMAC allowlist, add optional/migrated `iss`/`aud` & `typ="access"` validation, and fail fast in `ENVIRONMENT=production` if `DATABASE_URL` is unset or points to localhost SQLite.

#### M-3. Razorpay Webhook Missing Amount/Currency Match & Pending-Status Verification
- **Status:** Confirmed
- **Affected Files & Lines:**
  - `backend/app/api/subscriptions.py` (Lines 288-334)
  - `backend/app/services/db_service.py` (Lines 3435-3448, 3496-3537)
- **Description:** `razorpay_subscription_webhook` verifies the HMAC signature and extracts `order_id`, then calls `activate_subscription_by_order()`. Neither checks `pay_entity.get("amount") >= sub.amount_inr * 100` / `currency == "INR"` nor requires `sub.status == "pending"` inside `activate_subscription_by_order` (line `3510` only skips `status == "active"`, not `cancelled`/`expired`), and `verify_subscription_payment` (`218-241`) does not check Razorpay order payment status when order/payment are already captured.
- **Recommended Remediation:** Enforce `sub.status == "pending"` atomically (`UPDATE ... WHERE status = 'pending'`) during activation and verify `currency == "INR"` and `amount >= expected_paise` in the webhook payload.

#### M-4. Admin Detail Role Serialization Mismatch & Unimplemented `PATCH /admin/feedback/{id}` Caller
- **Status:** Confirmed
- **Affected Files & Lines:**
  - `backend/app/services/db_service.py` (Line 1654)
  - `frontend/src/lib/api.ts` (Lines 1320-1327)
  - `backend/app/api/admin.py` (Lines 304-316)
  - `backend/app/api/auth.py` (Line 136)
- **Description:**
  - `db_service.get_admin_user_detail()` returns `"role": "admin" if u.role == "admin" else "user"` instead of `"student"`.
  - `frontend/src/lib/api.ts:1322` calls `PATCH /admin/feedback/{feedbackId}`, which has no matching FastAPI endpoint in `admin.py` (returns 404/405).
  - `POST /auth/signup` docstring/summary (`auth.py:136`) still says `"Register a new student or admin account"` even though `create_user` enforces `"student"`.
- **Recommended Remediation:** Return canonical role (`u.role`) consistently, implement or guard `/admin/feedback/{id}` status resolution if used, and fix inaccurate summary strings.

#### M-5. `SEED_DEFAULT_USERS=true` Fails Silently Against Password Policy & Unmaintained Root Test Scripts
- **Status:** Confirmed
- **Affected Files & Lines:**
  - `backend/app/services/auth_service.py` (Lines 300-327)
  - `backend/final_test.py` (Line 7)
  - `backend/tests/test_admin.py` (Line 197), `backend/tests/test_auth.py` (Line 186), `backend/tests/test_quiz_language.py` (Lines 247, 369), `backend/tests/test_security_hardening.py` (Line 57), `backend/tests/test_tutor.py` (Lines 143, 169, 198)
- **Description:**
  1. `seed_default_users` uses fallback passwords `"admin123"` / `"student123"`, which fail the 12-character NIST password policy enforced in `create_user`, causing `seed_default_users` to fail silently (`except Exception: pass`) unless `DEFAULT_ADMIN_PASSWORD` is >=12 chars with complexity.
  2. Running plain `pytest` from `backend/` fails during collection on `backend/final_test.py` (top-level network script), and 8 existing tests inside `backend/tests/` fail out of the box (stale tests pre-dating auth hardening + `_ensure_schema_columns` rename + mock/key assumptions in tutor/translation tests).

---

### Low Severity

#### L-1. Weak `ALLOWED_HOSTS` / Request Body Size Middleware Absent on FastAPI + `X-XSS-Protection` Header + `httpx.Timeout` Cleanup
- **Status:** Confirmed
- **Affected Files & Lines:**
  - `backend/app/main.py` (Lines 55-65)
  - `backend/app/services/llm_service.py` (Line 660)
- **Description:**
  - No explicit ASGI request-body max size middleware protects JSON routes before Pydantic parses massive payloads (relying only on Vercel 4.5 MB limit or Starlette memory).
  - `X-XSS-Protection: 1; mode=block` (`main.py:60`) is deprecated on modern browsers (CSP is preferred).
  - `db_service` / `quiz.py` expose PII-safe summary stats, while Pydantic schemas emit 16 deprecation warnings (`Field(..., example=...)`).

---

## 4. Phase 1 Next Steps & Approval Checkpoints

Before modifying application code for Phases 2–14:
1. Create a dedicated feature branch (note: current branch `nitish/backend` has 8 uncommitted frontend UI glassmorphism files — clarify whether to stash/branch cleanly from `main` or preserve them on a new migration branch).
2. Remediate Critical & High findings systematically on the branch (PostgreSQL-backed token revocation & `tokens_valid_after`, PostgreSQL shared rate limiter + trusted proxy IP extraction, endpoint authorization on `/quiz/{id}` / `/quiz/history` / `/quiz/{id}/feedback`, DB-enforced quiz expiration & atomic submission guard, SQLAlchemy `NullPool` / serverless lifecycle, Vercel `api/index.py` + `vercel.json`).
3. Keep `Render` untouched until **Vercel Preview** deployment + all security/regression/integration tests pass and you approve switching `NEXT_PUBLIC_API_URL` in production.
