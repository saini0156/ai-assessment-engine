import uuid
from datetime import datetime, timezone
from typing import Optional

from sqlalchemy import DateTime, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class CurriculumTranslation(Base):
    """Persistent cache of translated Subject and Topic names/summaries per language."""

    __tablename__ = "curriculum_translations"

    __table_args__ = (
        UniqueConstraint(
            "entity_type",
            "entity_id",
            "language",
            name="uq_curriculum_translation_entity_lang",
        ),
    )

    id: Mapped[str] = mapped_column(
        String(36),
        primary_key=True,
        default=lambda: str(uuid.uuid4()),
    )

    entity_type: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        index=True,
    )

    entity_id: Mapped[str] = mapped_column(
        String(36),
        nullable=False,
        index=True,
    )

    language: Mapped[str] = mapped_column(
        String(40),
        nullable=False,
        index=True,
    )

    translated_name: Mapped[str] = mapped_column(
        String(250),
        nullable=False,
    )

    translated_summary: Mapped[Optional[str]] = mapped_column(
        Text,
        nullable=True,
    )

    source_hash: Mapped[str] = mapped_column(
        String(64),
        nullable=False,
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
