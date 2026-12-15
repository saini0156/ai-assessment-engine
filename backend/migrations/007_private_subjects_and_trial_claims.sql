-- Migration 007: Support private per-user subjects + permanent 1-free-PDF anti-abuse ledger
-- Safe to run multiple times (idempotent) on Supabase PostgreSQL.

ALTER TABLE subjects
    ADD COLUMN IF NOT EXISTS is_private BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS ix_subjects_is_private
    ON subjects (is_private);

CREATE INDEX IF NOT EXISTS ix_subjects_owner_private
    ON subjects (created_by, is_private);

ALTER TABLE subjects
    DROP CONSTRAINT IF EXISTS subjects_name_key;

DROP INDEX IF EXISTS ix_subjects_name;
CREATE INDEX IF NOT EXISTS ix_subjects_name
    ON subjects (name);

CREATE UNIQUE INDEX IF NOT EXISTS uq_subjects_public_name
    ON subjects (lower(name))
    WHERE is_private = FALSE;

CREATE UNIQUE INDEX IF NOT EXISTS uq_subjects_private_owner_name
    ON subjects (created_by, lower(name))
    WHERE is_private = TRUE;

CREATE TABLE IF NOT EXISTS free_trial_claims (
    id VARCHAR(36) PRIMARY KEY,
    phone_hash VARCHAR(64) NOT NULL UNIQUE,
    canonical_email_hash VARCHAR(64) NOT NULL UNIQUE,
    user_id VARCHAR(36),
    first_document_id VARCHAR(36),
    claimed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS ix_free_trial_claims_user_id
    ON free_trial_claims (user_id);
