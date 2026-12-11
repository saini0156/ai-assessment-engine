-- Migration 004: Add curriculum_translations table for DB-persisted subject & topic translations
-- Safe to run multiple times (idempotent) on Supabase PostgreSQL.

CREATE TABLE IF NOT EXISTS curriculum_translations (
    id VARCHAR(36) PRIMARY KEY,
    entity_type VARCHAR(20) NOT NULL,
    entity_id VARCHAR(36) NOT NULL,
    language VARCHAR(40) NOT NULL,
    translated_name VARCHAR(250) NOT NULL,
    translated_summary TEXT,
    source_hash VARCHAR(64) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_curriculum_translation_entity_lang UNIQUE (entity_type, entity_id, language)
);

CREATE INDEX IF NOT EXISTS ix_curriculum_translations_entity_type
    ON curriculum_translations (entity_type);

CREATE INDEX IF NOT EXISTS ix_curriculum_translations_entity_id
    ON curriculum_translations (entity_id);

CREATE INDEX IF NOT EXISTS ix_curriculum_translations_language
    ON curriculum_translations (language);
