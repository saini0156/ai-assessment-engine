# API Compatibility Report — KP Nexora Backend Hardening

**Baseline Reference:** `frontend/src/lib/api.ts` (left completely untouched).  
**Outcome:** All existing frontend-used endpoints keep identical request schemas, URL paths, HTTP methods, and response JSON contracts. Tightened security checks only affect unauthenticated/cross-user abuse cases and intentionally unauthenticated test gaps.

---

## 1. Endpoints With Unchanged Contracts (Verified Compatible)

- **Auth (`/api/v1/auth/*`):**
  - `POST /signup`, `POST /login`, `POST /google`, `POST /forgot-password`, `POST /reset-password`, `GET /me`, `PATCH /me`, `GET /me/export`, `DELETE /me`, `POST /change-password`, `POST /request-email-change`, `POST /verify-email-change`: request/response payloads unchanged.
  - Legacy pre-hardening JWTs without `iss`/`aud` claims remain temporarily accepted while `jti`/`tokens_valid_after` are checked; legacy SHA-256 user password hashes now verify reliably and auto-upgrade to `$argon2id$` on next login.
- **Quiz Generation, Results, Insights & Tutor:**
  - `GET /quiz/languages`, `GET /quiz/config`, `POST /quiz/generate`, `POST /quiz/fix-mistakes`, `GET /quiz/my-history`, `GET /quiz/{id}/results`, `GET /quiz/insights`, `POST /tutor/explain`, `POST /tutor/translate`: request/response shapes unchanged.
  - Note: Legacy 6-key response normalization on single-topic submit (`_serialize_submit_response`) preserved verbatim.
- **Syllabus, Podcast, Subscriptions, Leaderboard & Admin:**
  - `GET /syllabus/subjects`, `POST /syllabus/upload-pdf`, `POST /syllabus/upload-my-pdf`, `GET /syllabus/upload-quota`, `GET /syllabus/documents`, `GET /syllabus/my-documents`, `GET /syllabus/documents/{id}/download-url`, `DELETE /syllabus/documents/{id}`, `GET /syllabus/storage-stats`: shapes unchanged (upload adds strict `%PDF-` / UTF-8 validation and rate limits).
  - `GET /podcast/library`, `GET /podcast/episodes`, `POST /podcast/generate`, `GET /podcast/{id}/audio`, `DELETE /podcast/{id}`: unchanged.
  - `GET /subscriptions/plans`, `GET /subscriptions/me`, `POST /subscriptions/checkout`, `POST /subscriptions/verify`, `POST /subscriptions/webhook`, `/subscriptions/admin/*`: request/response shapes unchanged (`webhook` now strictly requires `amount >= plan_paise` and `currency == "INR"`).
  - `GET /leaderboard`, `GET /leaderboard/{topic}`: intentionally public read-only endpoints with masked student names (`display_name` masking) preserved.

---

## 2. Security Behavior Tightening (Edge-Case & Auth Changes)

| Endpoint | Previous Behavior | New Hardened Behavior | Impact on Next.js Frontend (`frontend/src/lib/api.ts`) |
|---|---|---|---|
| `POST /api/v1/auth/logout` | Accepted unauthenticated requests (`200`), stored revoked JWT only in local RAM set | Requires valid Bearer JWT (`401` if missing); persists revocation in PostgreSQL `revoked_tokens` | **Compatible:** `UserMenu.tsx` / `api.ts` `logout()` attaches stored Bearer token and clears local storage even on HTTP errors. |
| `GET /api/v1/quiz/{quiz_session_id}` | Public/unauthenticated (`200` for any ID), no expiry check | Requires `get_current_user` (`401`) + owner or admin (`403`); returns `410 Gone` if expired | **Compatible:** Quiz player routes operate within authenticated student sessions and enforce session timer. (`frontend/src/lib/api.ts` attaches Bearer token by default on all requests unless `auth: false`.) |
| `POST /api/v1/quiz/submit` | Allowed `owner_id == "demo-student-id"`; no DB expiry check; non-atomic DB guard | Enforces owner/admin strictly (`403`); enforces server-side DB `expires_at` (`410 Gone`); atomic single-winner submit (`409` on duplicate) | **Compatible:** Real logged-in users own their generated quiz sessions. |
| `GET /api/v1/quiz/history` | Unauthenticated fallback returned all users' recent quiz attempts | Requires `get_current_user` (`401`), returns only `current_user.id` history | **Compatible:** Frontend uses `GET /api/v1/quiz/my-history` (authenticated). |
| `POST /api/v1/quiz/{id}/feedback` | Optional auth; accepted anonymous/cross-session submissions; no rate limit | Requires `get_current_user` (`401`), session owner/admin (`403`), rate-limited, always binds `user_id` from JWT | **Compatible:** `submitQuestionFeedback()` in `api.ts` sends `Authorization` header and `{ question_id, review_text }`. |
| `GET /api/v1/quiz/{id}/feedback` | Unauthenticated (`200` for any `quiz_session_id`) | Requires `get_current_user` (`401`) and session owner/admin (`403`) | **Compatible:** Admin feedback console uses `GET /api/v1/admin/feedback`. |
| `GET /api/v1/admin/users/{id}` | Returned `"role": "user"` for non-admin accounts | Returns canonical `u.role` (`"student"` or `"admin"`) | **Compatible:** Matches `UserResponse` and `PATCH /admin/users/{id}/role` (`"student"` / `"admin"`). |
| Global `POST`/`PUT`/`PATCH` | Unbounded request size pre-middleware | Rejects `> 2 MB` JSON bodies and `> 12 MB` upload bodies with `413 PAYLOAD_TOO_LARGE` | **Compatible:** Well above normal JSON payloads and `10 MB` PDF max upload size. |

---

## 3. Intentional Public Endpoints Inventory

Documented intentional unauthenticated endpoints:
- `GET /`, `GET /health`, `HEAD /`, `HEAD /health` — platform liveness & status checks.
- `GET /openapi.json`, `GET /docs`, `GET /redoc` — API schema/docs (consider disabling `/docs` via `docs_url=None` if API concealment is desired later).
- `POST /api/v1/auth/signup`, `POST /api/v1/auth/login`, `POST /api/v1/auth/google`, `POST /api/v1/auth/forgot-password`, `POST /api/v1/auth/reset-password`, `POST /api/v1/auth/verify-email-change` — authentication & account recovery endpoints (rate-limited).
- `GET /api/v1/syllabus/subjects`, `GET /api/v1/quiz/languages`, `GET /api/v1/quiz/config`, `GET /api/v1/tutor/languages`, `GET /api/v1/subscriptions/plans` — public catalog/configuration metadata.
- `GET /api/v1/leaderboard`, `GET /api/v1/leaderboard/{topic}` — public anonymized rankings.
- `POST /api/v1/subscriptions/webhook` — authenticated via Razorpay HMAC-SHA256 `X-Razorpay-Signature`.

---

## 4. Pre-Existing Frontend/Backend Contract Note

- `frontend/src/lib/api.ts:1322` defines `PATCH /admin/feedback/{feedbackId}`, which has no matching endpoint in `backend/app/api/admin.py`. Left out of scope for this security migration; coordinate with Rahul if needed.
