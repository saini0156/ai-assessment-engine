import uuid
from datetime import datetime, timezone
from typing import Optional

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Integer,
    String,
    Text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class PodcastEpisode(Base):
    """Persisted AI Podcast script + cached Supabase MP3 metadata per document or topic."""

    __tablename__ = "podcast_episodes"

    __table_args__ = (
        CheckConstraint(
            "status IN ('processing', 'ready', 'failed')",
            name="ck_podcast_episodes_status",
        ),
    )

    id: Mapped[str] = mapped_column(
        String(36),
        primary_key=True,
        default=lambda: str(uuid.uuid4()),
    )

    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )

    document_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("documents.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )

    subject_name: Mapped[str] = mapped_column(
        String(150),
        nullable=False,
        index=True,
    )

    topic_name: Mapped[Optional[str]] = mapped_column(
        String(255),
        nullable=True,
    )

    is_private: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        index=True,
    )

    language: Mapped[str] = mapped_column(
        String(40),
        nullable=False,
        default="Hinglish",
    )

    cache_key: Mapped[str] = mapped_column(
        String(64),
        nullable=False,
        unique=True,
        index=True,
    )

    title: Mapped[str] = mapped_column(
        String(255),
        nullable=False,
    )

    summary: Mapped[str] = mapped_column(
        Text,
        nullable=False,
        default="",
    )

    key_takeaways_json: Mapped[str] = mapped_column(
        Text,
        nullable=False,
        default="[]",
    )

    keywords_json: Mapped[str] = mapped_column(
        Text,
        nullable=False,
        default="[]",
    )

    main_sections_json: Mapped[str] = mapped_column(
        Text,
        nullable=False,
        default="[]",
    )

    study_cards_json: Mapped[str] = mapped_column(
        Text,
        nullable=False,
        default="[]",
    )

    dialogue_json: Mapped[str] = mapped_column(
        Text,
        nullable=False,
        default="[]",
    )

    audio_storage_path: Mapped[Optional[str]] = mapped_column(
        String(500),
        nullable=True,
    )

    audio_duration_seconds: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
    )

    audio_bytes: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
    )

    status: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        default="ready",
    )

    error_message: Mapped[Optional[str]] = mapped_column(
        String(500),
        nullable=True,
    )

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
    )

    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
    )
