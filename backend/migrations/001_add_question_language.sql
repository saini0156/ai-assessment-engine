-- Migration 001: Add language column and Question Bank composite lookup index
-- Safe to run multiple times (idempotent) on Supabase PostgreSQL.

ALTER TABLE questions
    ADD COLUMN IF NOT EXISTS language VARCHAR(40);

CREATE INDEX IF NOT EXISTS ix_questions_language
    ON questions (language);

CREATE INDEX IF NOT EXISTS ix_questions_bank_lookup
    ON questions (subject_id, topic_id, difficulty, language, status, is_active);
