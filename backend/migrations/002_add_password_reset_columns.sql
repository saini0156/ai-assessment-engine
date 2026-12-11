-- Migration 002: Add password reset token columns and index to users
-- Safe to run multiple times (idempotent) on Supabase PostgreSQL.

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS password_reset_token VARCHAR(128);

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS password_reset_expires TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS ix_users_password_reset_token
    ON users (password_reset_token);
