# KP Nexora — AI-Powered Smart Assessment & Quiz Engine

[![FastAPI](https://img.shields.io/badge/Backend-FastAPI-009688.svg?logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![Next.js](https://img.shields.io/badge/Frontend-Next.js%2015-black.svg?logo=next.js&logoColor=white)](https://nextjs.org/)
[![Python](https://img.shields.io/badge/Python-3.12%2B-3776AB.svg?logo=python&logoColor=white)](https://www.python.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6.svg?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![PostgreSQL](https://img.shields.io/badge/Database-PostgreSQL%20(Supabase)-4169E1.svg?logo=postgresql&logoColor=white)](https://supabase.com/)
[![Storage](https://img.shields.io/badge/Cloud%20Storage-Supabase%20Storage-3ECF8E.svg?logo=supabase&logoColor=white)](https://supabase.com/docs/guides/storage)
[![AI](https://img.shields.io/badge/AI-Gemini%20%2B%20Groq-4285F4.svg)](https://ai.google.dev/)
[![License](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

> An intelligent, multilingual assessment & study platform: automated syllabus and private student PDF ingestion with Supabase cloud storage, Full Syllabus exams (`1–60` questions), zero-leak anti-cheat delivery, multilingual quiz/curriculum grounding, daily study streaks & **"Fix My Mistakes"** revision, global & topic leaderboards, dual authentication (`Argon2id` + Google OAuth), GDPR export/erasure controls, and an interactive **"Explain My Mistake"** AI Tutor.

---

## Table of Contents

- [Overview & Key Features](#overview--key-features)
- [System Architecture](#system-architecture)
- [Tech Stack](#tech-stack)
- [Monorepo Project Structure](#monorepo-project-structure)
- [Getting Started](#getting-started)
  - [Prerequisites](#prerequisites)
  - [1. Backend Setup](#1-backend-setup)
  - [2. Database Migrations (Supabase PostgreSQL)](#2-database-migrations-supabase-postgresql)
  - [3. Frontend Setup](#3-frontend-setup)
- [Environment Configuration](#environment-configuration)
- [API Reference Manual](#api-reference-manual)
- [Security, Privacy & Zero-Leak Anti-Cheat](#security-privacy--zero-leak-anti-cheat)
- [High-Performance Question Engine & Caching](#high-performance-question-engine--caching)
- [Automated Testing & Verification](#automated-testing--verification)
- [Team & Roles](#team--roles)
- [Roadmap](#roadmap)
- [License](#license)

---

## Overview & Key Features

* **Syllabus & Private Student PDF Ingestion (`10 MB` / `150` Pages Cap):**
  * **Admin Curriculum Uploads (`/syllabus/upload-pdf`):** Extracts subjects, topics (`[Pages X-Y]`), and subtopics; stores raw files in Supabase Storage (`syllabi/...`) with SHA-256 `file_hash` chunk deduplication and immediate RAM cleanup.
  * **Private Student Notes (`/syllabus/upload-my-pdf`):** Students upload their own notes privately (`private/{user_id}/...`, `Subject.is_private = True`) with strict per-user isolation across subjects, notes, bank questions, and leaderboards, plus a `FreeTrialClaim` anti-abuse ledger enforcing **1 free PDF** per canonical email + mobile hash.
* **Full Syllabus & Configurable AI Quiz Engine:** Supports topic-wise quizzes (`10 / 15 / 20`), Full Syllabus sharded exams (`30 / 45 / 60`, max `60`), custom `ai_question_count` bank-vs-AI splits, and three modes (`notes`, `hybrid`, `ai`).
* **Multilingual Grounding & Localized Curriculum:** Multi-language quiz generation (`English`, `Hindi`, `Hinglish`, and regional/international languages via `/quiz/languages`) with script, number, and LaTeX integrity validation plus DB-cached localized subject/topic display names (`curriculum_translations`).
* **Zero-Leak Anti-Cheat Delivery:** Answer keys and explanations remain in server-side memory (`session_store.py`) and PostgreSQL snapshots until `POST /quiz/submit`; duplicate and cross-user submissions are blocked (`409` / `403`).
* **Student Retention, Insights & "Fix My Mistakes":** `GET /quiz/insights` computes daily streaks, XP, tier (`Starter` -> `Legend`), weak/strong topic mastery, and pending mistake counts; `POST /quiz/fix-mistakes` builds instant zero-LLM revision quizzes from missed questions.
* **Global & Topic Leaderboards:** Difficulty-weighted scoring with best-attempt anti-farming, privacy-masked display names (`First L.`), and 60s TTL caching.
* **"Explain My Mistake" AI Tutor & Translator:** Analogy-driven mistake breakdowns, memory mnemonics, and multi-language explanations (`/tutor/explain`, `/tutor/translate`).
* **Authentication, Admin Controls & GDPR Compliance:**
  * Argon2id password hashing, HMAC-SHA256 Bearer JWTs with server-side logout revocation, Google Identity Services SSO, and Resend / Apps Script / Gmail password recovery & verified email change.
  * Admin dashboard APIs for role changes, account suspension/activation, password resets, document management, and safe user deletion.
  * GDPR Right of Access (`GET /auth/me/export`) and Right to Erasure (`DELETE /auth/me`).
* **Mobile-First PWA Frontend:** Next.js 15 + React 19 UI with dedicated mobile shell, bottom navigation, Dark Mode, PWA `manifest.json`, celebration confetti, and score-card sharing.

---

## System Architecture

```mermaid
flowchart TD
    Client["Client Layer (Next.js 15 Web & Mobile PWA / Swagger Docs)"]

    subgraph Gateway ["FastAPI API Gateway (:8000 / Render)"]
        CORS["CORS, GZip, Security Headers & Rate Limiter"]
        AuthRoute["/api/v1/auth (Auth, Profile, Recovery, GDPR)"]
        AdminRoute["/api/v1/admin (Users, Roles, Status, Feedback)"]
        SyllabusRoute["/api/v1/syllabus (Public/Private PDFs, Quota, Subjects)"]
        QuizRoute["/api/v1/quiz (Generate, Submit, Insights, Fix-Mistakes)"]
        LeaderRoute["/api/v1/leaderboard (Global & Topic Rankings)"]
        TutorRoute["/api/v1/tutor (Explain, Translate, Languages)"]
    end

    subgraph Services ["Core Services Layer"]
        AuthSvc["auth_service (Argon2id, PyJWT, Token Revocation, Google SSO)"]
        EmailSvc["email_service (Resend / Webhook / SMTP)"]
        LLMSvc["llm_service (Gemini + Groq Multi-Key Failover, Chunking)"]
        PDFSvc["pdf_service (pypdf Bounded Extraction)"]
        StorageSvc["storage_service (Supabase Storage REST Client)"]
        Store["session_store (Zero-Leak Active Quiz Cache)"]
        DBRepo["db_service (Repository, Question Bank, Insights, TTL Caches)"]
    end

    subgraph Persistence ["Persistence & Cloud Storage"]
        PG["PostgreSQL (Supabase Pooler)"]
        SQLite["SQLite Fallback (Local/Tests)"]
        Bucket["Supabase Storage Bucket (markmind-pdfs)"]
    end

    Client -->|HTTPS + Bearer JWT| CORS
    CORS --> AuthRoute & AdminRoute & SyllabusRoute & QuizRoute & LeaderRoute & TutorRoute

    AuthRoute --> AuthSvc & EmailSvc & DBRepo
    AdminRoute --> AuthSvc & DBRepo
    SyllabusRoute --> PDFSvc & StorageSvc & LLMSvc & DBRepo
    QuizRoute --> Store & LLMSvc & DBRepo
    LeaderRoute --> DBRepo
    TutorRoute --> LLMSvc

    StorageSvc --> Bucket
    DBRepo --> PG
    PG -.->|Local Dev / Test Fallback| SQLite
```

---

## Tech Stack

| Layer | Technology | Purpose |
|---|---|---|
| **Frontend** | Next.js 15 (App Router), React 19, TypeScript 5.7, Tailwind CSS 3.4 | Desktop & Mobile PWA UI, Quiz Player, Topic Mastery, Admin Dashboard |
| **Backend** | FastAPI, Python 3.12+, Uvicorn | Async REST API gateway, RBAC, rate limiting, security headers |
| **Database** | PostgreSQL (Supabase Pooler), SQLAlchemy 2.0, `psycopg3`, SQLite | Persistent relational store + idempotent SQL migrations (`001`–`007`) |
| **Cloud Object Storage** | Supabase Storage (`httpx` REST client) | Private cloud storage for uploaded PDFs with short-lived signed URLs |
| **AI / LLM** | Google Gemini (`google-genai`), Groq Cloud, Mock fallback | Multi-provider failover, grounded topic extraction, MCQs, translation, AI Tutor |
| **Auth & Security** | `argon2-cffi`, `PyJWT`, `google-auth`, Sliding-window rate limiter | Password hashing, JWT lifecycle, Google SSO, anti-brute-force guards |
| **Document Parsing** | `pypdf`, optional `python-magic` | Bounded PDF text extraction (150-page limit) and MIME checks |
| **Testing** | `pytest`, `httpx`, in-memory SQLite (`StaticPool`) | Isolated unit & integration test suites |

---

## Monorepo Project Structure

```text
ai-assessment-engine/
├── backend/
│   ├── app/
│   │   ├── api/
│   │   │   ├── admin.py                   # User management, roles, status, feedback
│   │   │   ├── auth.py                    # Signup, login, Google SSO, profile, GDPR, password recovery
│   │   │   ├── leaderboard.py             # Global & topic leaderboards
│   │   │   ├── quiz.py                    # Quiz generate, submit, results, insights, fix-mistakes, feedback
│   │   │   ├── syllabus.py                # Admin & private student PDF uploads, quota, signed URLs, subjects
│   │   │   ├── topics.py                  # Topic extraction helper
│   │   │   └── tutor.py                   # Explain My Mistake, translate, languages
│   │   ├── models/                        # SQLAlchemy ORM models & Pydantic V2 schemas
│   │   ├── prompts/templates.py           # Prompt templates for extraction, quizzes & tutor
│   │   ├── services/
│   │   │   ├── auth_service.py            # Argon2id, JWT, revocation, Google OAuth, profile helpers
│   │   │   ├── db_service.py              # Persistence, Question Bank, Insights, GDPR, TTL caches
│   │   │   ├── email_service.py           # Resend, Google Apps Script webhook & SMTP delivery
│   │   │   ├── feedback_service.py        # Per-question feedback repository
│   │   │   ├── leaderboard_service.py     # Global/topic ranking with 60s TTL cache
│   │   │   ├── llm_service.py             # Gemini/Groq multi-key engine, chunking & translation
│   │   │   ├── mock_data.py               # Offline deterministic fallback generator
│   │   │   ├── pdf_service.py             # Bounded PDF text extraction (<= 150 pages / 150k chars)
│   │   │   ├── rate_limiter.py            # In-memory / Redis sliding-window rate limiter
│   │   │   ├── session_store.py           # Thread-safe Zero-Leak active quiz store
│   │   │   └── storage_service.py         # Supabase Storage REST upload, signed URL & delete
│   │   ├── config.py                      # Environment settings & key pools
│   │   ├── database.py                    # Engine, connection pool & SQLite fallback
│   │   └── main.py                        # FastAPI app, CORS, security headers, startup schema guards
│   ├── migrations/                        # Ordered idempotent SQL migrations (001 through 007)
│   ├── tests/                             # Pytest suites (auth, admin, syllabus, quiz, leaderboard, tutor, etc.)
│   ├── requirements.txt
│   ├── run.py
│   └── .env.example
│
├── frontend/
│   ├── public/manifest.json               # PWA manifest for mobile installation
│   ├── src/
│   │   ├── app/                           # App Router pages (home, auth, quiz, leaderboard, profile, admin, faq, legal)
│   │   ├── components/                    # Desktop & Mobile shell views, insights, confetti, theme toggle, tutor
│   │   ├── lib/api.ts                     # Typed API client
│   │   └── types/index.ts                 # TypeScript contracts mirroring backend DTOs
│   ├── package.json
│   └── tailwind.config.ts
│
├── .gitignore
└── README.md
```

---

## Getting Started

### Prerequisites

* **Python:** 3.12+ recommended
* **Node.js:** 18.18+ (with `npm`)
* **Git**
* *(Optional)* **Gemini / Groq API keys**, **Google OAuth Client ID**, **Supabase PostgreSQL + Storage**, and **Resend / Apps Script email relay**. *(Offline mock mode works without external AI keys for local development.)*

### 1. Backend Setup

```bash
cd ai-assessment-engine/backend

# Create and activate virtual environment
python -m venv venv
# Windows (PowerShell):
.\venv\Scripts\Activate.ps1
# macOS / Linux:
source venv/bin/activate

# Install dependencies
pip install -r requirements.txt

# Copy example env and add JWT_SECRET_KEY (>= 32 chars)
cp .env.example .env

# Run API server (http://localhost:8000)
python run.py
```

* **Interactive Swagger UI:** `http://localhost:8000/docs`
* **ReDoc:** `http://localhost:8000/redoc`

### 2. Database Migrations (Supabase PostgreSQL)

Startup bootstrapping idempotently ensures columns and indexes exist, and all SQL migrations live in `backend/migrations/` (`001`–`007`):
1. `001_add_question_language.sql` — Question language column
2. `002_add_password_reset_columns.sql` — Hashed reset token & expiry columns
3. `003_add_user_profile_columns.sql` — Avatar, phone, bio, preferred language, verified email change
4. `004_add_curriculum_translations.sql` — Cached localized curriculum names/summaries
5. `005_add_document_hash.sql` — `documents.file_hash` SHA-256 deduplication index
6. `006_add_performance_indexes.sql` — Composite indexes on sessions, answers, and questions
7. `007_private_subjects_and_trial_claims.sql` — `subjects.is_private`, scoped subject uniqueness, and `free_trial_claims`

### 3. Frontend Setup

```bash
cd ai-assessment-engine/frontend
npm install
npm run dev
```

* **Web Application:** `http://localhost:3000`

---

## Environment Configuration

### Backend (`backend/.env` / Render)

```env
# Database (Supabase PostgreSQL pooler or local SQLite fallback)
DATABASE_URL=postgresql://postgres.xxx:password@aws-0-ap-south-1.pooler.supabase.com:6543/postgres

# AI Providers (supports multi-key comma separation or _1, _2 suffixes)
GEMINI_API_KEY=
GROQ_API_KEY=
DEFAULT_PROVIDER=mock

# Authentication & JWT Security (minimum 32 chars)
JWT_SECRET_KEY=replace-with-secure-32-plus-char-random-secret
JWT_ALGORITHM=HS256
ACCESS_TOKEN_EXPIRE_MINUTES=1440
GOOGLE_CLIENT_ID=

# CORS & Frontend Redirect URLs
FRONTEND_ORIGINS=http://localhost:3000
FRONTEND_URL=http://localhost:3000

# Email Delivery (Resend / HTTPS Webhook Relay / Gmail SMTP)
RESEND_API_KEY=
EMAIL_FROM=KPNexora <onboarding@resend.dev>
EMAIL_WEBHOOK_URL=
EMAIL_WEBHOOK_SECRET=

# Supabase Cloud Storage (Optional)
SUPABASE_URL=
SUPABASE_SERVICE_ROLE_KEY=
SUPABASE_STORAGE_BUCKET=markmind-pdfs

# Optional Rate-Limit Cache
# REDIS_URL=redis://localhost:6379/0
```

### Frontend (`frontend/.env.local` / Vercel)

```env
NEXT_PUBLIC_API_URL=http://localhost:8000/api/v1
NEXT_PUBLIC_GOOGLE_CLIENT_ID=your-google-client-id.apps.googleusercontent.com
```

---

## API Reference Manual

All routes below are prefixed with `/api/v1` (except `/` and `/health`).

### Authentication, Profile & GDPR (`/api/v1/auth`)
| Method | Endpoint | Description | Auth |
|---|---|---|---|
| `POST` | `/auth/signup` | Register user account (`Argon2id` password policy) | No |
| `POST` | `/auth/login` | Authenticate with email/password (`429` rate-limited) | No |
| `POST` | `/auth/google` | Google ID token verification & SSO | No |
| `GET` | `/auth/me` | Fetch current user profile | Bearer |
| `PATCH` | `/auth/me` | Update full name, avatar, phone, bio, preferred language | Bearer |
| `POST` | `/auth/change-password` | Verify current password and set new password | Bearer |
| `POST` | `/auth/me/email-change` | Initiate verified email change | Bearer |
| `POST` | `/auth/me/confirm-email-change` | Confirm email change using emailed token | Bearer |
| `GET` | `/auth/me/export` | GDPR personal data export (`?download=true` attachment) | Bearer |
| `DELETE` | `/auth/me` | GDPR self-service account & PII deletion + JWT revocation | Bearer |
| `POST` | `/auth/logout` | Revoke current JWT server-side | Bearer |
| `POST` | `/auth/forgot-password` | Request password reset email (`429` rate-limited) | No |
| `POST` | `/auth/reset-password` | Complete password reset with SHA-256 hashed token check | No |

### Admin Controls (`/api/v1/admin` & `/api/v1/auth/admin`)
| Method | Endpoint | Description | Auth |
|---|---|---|---|
| `GET` | `/admin/users` | List users with aggregated quiz metrics | Admin |
| `GET` | `/admin/users/{user_id}` | Get full profile details for one user | Admin |
| `PATCH` | `/admin/users/{user_id}` | Update user profile fields | Admin |
| `PATCH` | `/admin/users/{user_id}/role` | Update role (self & last-admin demotion blocked) | Admin |
| `PATCH` | `/admin/users/{user_id}/status` | Suspend or activate account | Admin |
| `DELETE` | `/admin/users/{user_id}` | Safely delete user and clean/reassign dependencies | Admin |
| `GET` | `/admin/users/{user_id}/history` | View specific user's quiz history | Admin |
| `GET` | `/admin/feedback` | List question feedback across quizzes | Admin |
| `POST` | `/auth/admin/users/{user_id}/reset-password` | Trigger password reset email for a user | Admin |

### Syllabus, Private Notes & Cloud Storage (`/api/v1/syllabus`)
| Method | Endpoint | Description | Auth |
|---|---|---|---|
| `GET` | `/syllabus/subjects` | List public subjects (+ caller's private subjects when authenticated), localized cleanly | Optional |
| `POST` | `/syllabus/upload-pdf` | Upload public syllabus PDF/TXT (`<= 10 MB`, `<= 150` pages) | Admin |
| `GET` | `/syllabus/upload-quota` | Check student 1-free-PDF claim status | Bearer |
| `POST` | `/syllabus/upload-my-pdf` | Upload private personal PDF (requires phone + free-trial check) | Bearer |
| `GET` | `/syllabus/my-documents` | List authenticated user's uploaded documents | Bearer |
| `GET` | `/syllabus/documents` | List all documents (public & student private) for moderation | Admin |
| `GET` | `/syllabus/documents/{document_id}/download-url` | Generate short-lived signed Supabase download URL | Admin or Private Owner |
| `DELETE` | `/syllabus/documents/{document_id}` | Delete document, DB chunks & Supabase blob | Admin or Private Owner |
| `GET` | `/syllabus/storage-stats` | View document/chunk character & deduplication metrics | Admin |

### Quiz, Insights & Fix-My-Mistakes (`/api/v1/quiz`)
| Method | Endpoint | Description | Auth |
|---|---|---|---|
| `GET` | `/quiz/languages` | Supported languages for quiz generation | No |
| `GET` | `/quiz/config` | Preset counts (`topic_counts`, `full_syllabus_counts`, max limits) | No |
| `POST` | `/quiz/generate` | Generate quiz (`1–60` Qs, `notes`/`hybrid`/`ai`, Full Syllabus, Zero-Leak) | Bearer |
| `POST` | `/quiz/submit` | Grade answers, compute topic breakdown, unlock reviews | Bearer |
| `GET` | `/quiz/insights` | Daily streak, XP, tier, accuracy, mistake count, weak/strong topics | Bearer |
| `POST` | `/quiz/fix-mistakes` | Build instant 0-AI revision quiz from unresolved mistakes (`1–30` Qs) | Bearer |
| `GET` | `/quiz/my-history` | Logged-in user's quiz attempt history | Bearer |
| `GET` | `/quiz/history` | Recent quiz attempts snapshot | Optional |
| `GET` | `/quiz/{quiz_session_id}` | Fetch active quiz questions (Zero-Leak) | No |
| `GET` | `/quiz/{quiz_session_id}/results` | Retrieve submitted review & per-topic breakdown (owner-guarded) | Bearer |
| `POST` | `/quiz/{quiz_session_id}/feedback` | Submit per-question feedback | Optional |
| `GET` | `/quiz/{quiz_session_id}/feedback` | List feedback for a quiz session | No |

### Leaderboards & AI Tutor (`/api/v1/leaderboard`, `/api/v1/tutor`)
| Method | Endpoint | Description | Auth |
|---|---|---|---|
| `GET` | `/leaderboard` | Global public leaderboard (`week`, `month`, `all`) with 60s cache | Optional |
| `GET` | `/leaderboard/topic` | Topic-scoped leaderboard for public subjects | Optional |
| `GET` | `/tutor/languages` | Supported AI Tutor languages | No |
| `POST` | `/tutor/explain` | Analogy-driven explanation & mnemonic for missed questions | Bearer |
| `POST` | `/tutor/translate` | Translate explanation/text cleanly with math preservation | Bearer |

---

## Security, Privacy & Zero-Leak Anti-Cheat

* **Zero-Leak Quiz State:** `POST /quiz/generate` and `GET /quiz/{id}` strip `correct_option` and `explanation` completely; answers are graded server-side in `POST /quiz/submit` under per-session submission locks.
* **Strict Private Upload Isolation:** Student personal subjects (`is_private = True`) and storage prefixes (`private/{user_id}/...`) are isolated per owner in subject listing, note retrieval, Question Bank sampling, signed downloads, deletes, and public leaderboards.
* **Anti-Abuse Trial Guard:** `FreeTrialClaim` hashes normalized phone digits and Gmail-canonicalized emails (`SHA-256`) so deleting documents or re-creating accounts cannot bypass the 1-free-PDF limit.
* **HTTP Hardening:** Strict `FRONTEND_ORIGINS` CORS parsing, `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, HSTS in production, and sliding-window rate limits.

---

## High-Performance Question Engine & Caching

```text
Student Requests Quiz / Leaderboard / Insights
   │
   ├─► Memory TTL Caches (60s–120s, auto-invalidated on upload/submit/delete)
   │      ├── Public Subjects & Localized Curriculum
   │      ├── Topic Notes Chunks (scoped by user_id for private notes)
   │      ├── Global & Topic Leaderboards (column-projected queries)
   │      └── Per-User Insights (Streak, XP, Mastery, Mistake Bank)
   │
   └─► 2-Tier Quiz Generation
          ├── Tier 1: Unseen PostgreSQL Question Bank ($0 cost, instant)
          └── Tier 2: Gemini / Groq Multi-Key Parallel Micro-Chunks + Auto-Save
```

---

## Automated Testing & Verification

Backend tests execute in isolation against in-memory SQLite (`TESTING=1`). From `ai-assessment-engine/backend`:

```bash
# Core syllabus, storage, quiz bank, insights, fix-mistakes, performance, leaderboard & feedback suites (38 tests)
python -m pytest tests/test_syllabus.py tests/test_quiz_guard_and_bank.py tests/test_performance_fixes.py tests/test_leaderboard.py tests/test_feedback.py -v

# GDPR, profile, email & password-reset tests
python -m pytest tests/test_auth.py -k "gdpr or email or profile or forgot or change_own" -v
```

---

## Team & Roles

| Contributor | Role | Primary Responsibilities |
|---|---|---|
| **Nitish** | Backend Lead | FastAPI architecture, PostgreSQL & Supabase Storage integration, LLM multi-provider engine, Zero-Leak security, GDPR, Insights/Fix-My-Mistakes & Private Upload anti-abuse guards |
| **Rahul** | Frontend Lead | Next.js 15 desktop & mobile PWA UI, Dark Mode, Quiz Builder/Player/Results, Insights & Leaderboard views, Admin PDF Manager & API integration |

---

## Roadmap

- [x] Argon2id + PyJWT authentication, token revocation, Google OAuth & password recovery
- [x] Dual AI provider failover (Gemini + Groq), multilingual grounding & localized curriculum
- [x] Full Syllabus exams (`30 / 45 / 60`), `ai_question_count` split & unseen Question Bank
- [x] Supabase Cloud Storage (`markmind-pdfs`), 150-page RAM guard & `file_hash` deduplication
- [x] Global & Topic Leaderboards, composite DB indexes & TTL caching
- [x] Student Streak, XP, Weak-Topic Insights & zero-LLM "Fix My Mistakes" quizzes
- [x] GDPR data portability export (`GET /auth/me/export`) & self-deletion (`DELETE /auth/me`)
- [x] Private Student PDF Workspace (`is_private`) & ₹0 1-Free-PDF anti-abuse guard
- [ ] Subject-Tier Subscription Plans (`1 / 2 / 3+` subjects × Monthly/Quarterly/Half-Yearly/Yearly) + UPI/Razorpay checkout
- [ ] ₹0 AI Audio / Podcast Study Mode (`Host + Mentor` cached script player)
- [ ] Shareable Teacher Classroom Quiz Codes & PDF Scorecard downloads

---

## License

This project is licensed under the **MIT License** — see the [LICENSE](LICENSE) file for details.
