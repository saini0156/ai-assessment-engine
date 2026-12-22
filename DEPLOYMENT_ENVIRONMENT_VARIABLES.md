# Deployment Environment Variables — KP Nexora Backend

**Note:** Never commit `.env` files, API keys, service-role keys, or database passwords into Git. Configure variables in Vercel Project Settings (`Preview` vs `Production` scopes) or Render Environment Settings. Reference template: [backend/.env.example](backend/.env.example).

---

## 1. Core Application, Security & Database (Backend)

| Variable | Required? | Scope | Default / Format | Notes |
|---|---|---|---|---|
| `ENVIRONMENT` | **Yes** | Vercel (`Preview`/`Production`), Render | `development` (`production` on live) | In `production`, server fails fast if `JWT_SECRET_KEY` is weak or `DATABASE_URL` is unset/SQLite; enables HSTS & strips stack traces. |
| `DATABASE_URL` | **Yes** | Vercel (`Preview`/`Production`), Render | Supabase PostgreSQL URL | **Serverless recommendation:** Use Supabase **Transaction Pooler** (`:6543/...?sslmode=require`). Never expose to frontend. |
| `JWT_SECRET_KEY` | **Yes** | Vercel (`Preview`/`Production`), Render | 48+ byte random secret (`>=32` chars) | Generate via `python -c "import secrets; print(secrets.token_urlsafe(48))"`. Rotating invalidates existing logins. |
| `JWT_ALGORITHM` | No | Backend | `HS256` | Restricted to `HS256`, `HS384`, `HS512` (startup rejects others). |
| `JWT_ISSUER` | No | Backend | `kpnexora` | Emitted in new access tokens as `iss`. |
| `JWT_AUDIENCE` | No | Backend | `kpnexora-api` | Emitted in new access tokens as `aud`. |
| `ACCESS_TOKEN_EXPIRE_MINUTES` | No | Backend | `1440` (24h) | Lower (e.g. `60`–`240`) for tighter window once refresh flow is added. |
| `DB_USE_NULLPOOL` | No | Vercel auto=`true`, Render=`false` | `true` on Vercel | Disables client-side queue pooling on serverless functions. |
| `DB_POOL_SIZE` / `DB_MAX_OVERFLOW` / `DB_POOL_TIMEOUT` | No | Render only | `20` / `30` / `30` | Ignored when `NullPool` is active (Vercel or `:6543/`). |
| `DB_ECHO` | No | Dev only | `false` | Keep `false` in production to prevent query/PII log noise. |
| `APP_NAME` | No | Backend | `KPNexora` | Used in OpenAPI metadata and emails. |

---

## 2. CORS, OAuth & Rate Limiting / Limits

| Variable | Required? | Scope | Default / Format | Notes |
|---|---|---|---|---|
| `FRONTEND_ORIGINS` | **Yes** | Vercel, Render | `https://kpnexora.vercel.app` | Comma-separated exact origins (e.g. `https://kpnexora.vercel.app,https://your-preview.vercel.app`). **No wildcards.** |
| `FRONTEND_URL` | **Yes** | Vercel, Render | `https://kpnexora.vercel.app` | Used in password reset & email change verification links. |
| `GOOGLE_CLIENT_ID` | Recommended | Vercel, Render | Google OAuth Web Client ID | Required for real `/api/v1/auth/google` ID token verification (`TESTING=0`). |
| `REDIS_URL` | Optional | Optional shared cache/rate limit | `""` | **Zero-cost default works without Redis** using PostgreSQL `rate_limit_buckets` & `QuizSession`. Only configure if using TLS Redis with verified plan limits. |
| `AUTH_LOGIN_RATE_LIMIT_PER_MIN` | No | Backend | `10` | Per-IP/key sliding limit on `/auth/login` and `/auth/google`. |
| `AUTH_SIGNUP_RATE_LIMIT_PER_MIN` | No | Backend | `6` | Per-IP sliding limit on `/auth/signup`. |
| `FORGOT_PASSWORD_RATE_LIMIT_PER_MIN` | No | Backend | `5` | Limit on `/auth/forgot-password` and `/auth/reset-password`. |
| `QUIZ_RATE_LIMIT_PER_MIN` | No | Backend | `15` | Doubled automatically for active Pro subscribers. |
| `QUIZ_FRESH_RATE_LIMIT_PER_MIN` | No | Backend | `5` | Fresh AI generation rate limit per minute. |
| `TUTOR_RATE_LIMIT_PER_MIN` | No | Backend | `20` | Rate limit on `/tutor/explain` and `/tutor/translate`. |
| `UPLOAD_RATE_LIMIT_PER_MIN` | No | Backend | `6` | Limit on `/syllabus/upload-my-pdf` (`2x` for admin `/upload-pdf`). |
| `FEEDBACK_RATE_LIMIT_PER_MIN` | No | Backend | `15` | Limit on `POST /quiz/{id}/feedback`. |
| `QUIZ_SESSION_TTL_SECONDS` | No | Backend | `21600` (6 hours) | Server-side session expiry stored in `quiz_sessions.expires_at`. |
| `MAX_JSON_BODY_BYTES` | No | Backend | `2097152` (2 MB) | ASGI cap before FastAPI body buffering. |
| `MAX_UPLOAD_BODY_BYTES` | No | Backend | `12582912` (12 MB) | Note: Vercel platform hard-caps serverless bodies at `4.5 MB`. |

---

## 3. AI Providers, Storage, Payments & Email (Server-Side Only)

| Variable | Required? | Scope | Default / Notes |
|---|---|---|---|
| `DEFAULT_PROVIDER` | No | Backend | Auto (`groq` / `gemini` / `mock`). |
| `GEMINI_API_KEY` / `GEMINI_API_KEYS` / `GEMINI_API_KEY_N` | At least one AI key for live mode | Backend secret | Never expose in `NEXT_PUBLIC_*`. |
| `GROQ_API_KEY` / `GROQ_API_KEYS` / `GROQ_API_KEY_N` | Recommended backup | Backend secret | Never expose in `NEXT_PUBLIC_*`. |
| `OPENAI_API_KEY` / `FREELLMAPI_URL` / `FREELLMAPI_KEY` | Optional | Backend secret | Optional extra/fallback providers. |
| `SUPABASE_URL` | Required for cloud PDFs | Backend secret | Project HTTPS URL (`https://<ref>.supabase.co`). |
| `SUPABASE_SERVICE_ROLE_KEY` | Required for cloud PDFs | **Strict backend secret** | **Never put in frontend or `NEXT_PUBLIC_*`.** |
| `SUPABASE_STORAGE_BUCKET` | No | Backend | `markmind-pdfs` |
| `RAZORPAY_KEY_ID` | Required for paid plans | Backend | Test or Live Razorpay key ID. |
| `RAZORPAY_KEY_SECRET` | Required for paid plans | **Strict backend secret** | Used for order auth & HMAC payment verification. |
| `RAZORPAY_WEBHOOK_SECRET` | Required for webhooks | **Strict backend secret** | Used for `X-Razorpay-Signature` HMAC-SHA256 verification. |
| `RESEND_API_KEY` | Required for production email | Backend secret | HTTPS transactional email via Resend. |
| `EMAIL_FROM` | Required for Resend | Backend | Verified sender address (`noreply@...`). |
| `EMAIL_WEBHOOK_URL` / `EMAIL_WEBHOOK_SECRET` | Optional fallback | Backend secret | Google Apps Script HTTPS relay fallback. |
| `SMTP_EMAIL` / `SMTP_APP_PASSWORD` | Optional local fallback | Backend secret | Blocked/slow on some free PaaS; prefer Resend HTTPS. |
| `EMAIL_DEV_PRINT_ONLY` | Dev only | Backend | Keep `false` in production. |

---

## 4. Seed & Test Flags (**Keep Disabled in Production**)

| Variable | Production Value | Purpose |
|---|---|---|
| `TESTING` | **Do NOT set** (or `false`) | Disables auth mock Google hook (`mock_google_*`) and enables strict rate limiting & production guards. |
| `SEED_DEFAULT_USERS` | `false` (or unset) | Never auto-create default demo accounts in production. |
| `DEFAULT_ADMIN_EMAIL` / `DEFAULT_ADMIN_PASSWORD` / `DEFAULT_STUDENT_PASSWORD` | Unset in prod | Only used if `SEED_DEFAULT_USERS=true` in dev. |

---

## 5. Frontend Integration Environment Variables (`frontend/`)

| Variable | Where Configured | Example Preview Value | Production Value (Keep Unchanged Until Approved) |
|---|---|---|---|
| `NEXT_PUBLIC_API_URL` | Vercel Frontend Project Settings | `https://<preview-backend>.vercel.app/api/v1` | Existing Render backend URL (`.../api/v1`) until cutover approval. |
| `NEXT_PUBLIC_USE_MOCK_LEADERBOARD` | Vercel Frontend Project Settings | `false` | `false` |
