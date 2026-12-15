-- Migration 006: Add composite performance indexes for fast leaderboard, history, insights, and question bank queries
-- Safe to run multiple times (idempotent) on Supabase PostgreSQL.

CREATE INDEX IF NOT EXISTS ix_quiz_sessions_user_status_submitted
    ON quiz_sessions (user_id, status, submitted_at);

CREATE INDEX IF NOT EXISTS ix_quiz_sessions_status_submitted_qcount
    ON quiz_sessions (status, total_questions, submitted_at);

CREATE INDEX IF NOT EXISTS ix_quiz_answers_sq_correct
    ON quiz_answers (session_question_id, is_correct);

CREATE INDEX IF NOT EXISTS ix_questions_subject_topic_active
    ON questions (subject_id, topic_id, is_active, language);
