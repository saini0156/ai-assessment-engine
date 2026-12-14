-- Migration 005: Add file_hash column and index on documents for PDF deduplication
-- Safe to run multiple times (idempotent) on Supabase PostgreSQL.

ALTER TABLE documents
    ADD COLUMN IF NOT EXISTS file_hash VARCHAR(64);

CREATE INDEX IF NOT EXISTS ix_documents_file_hash
    ON documents (file_hash);
