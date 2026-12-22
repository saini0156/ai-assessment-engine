import uuid
from datetime import datetime, timezone
from typing import Optional

from sqlalchemy import Boolean, CheckConstraint, DateTime, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class User(Base):

    __tablename__ = "users"

    __table_args__ = (
        CheckConstraint(
            "role IN ('admin', 'student')",
            name="ck_users_role",
        ),
    )

    # Unique user ID
    id: Mapped[str] = mapped_column(
        String(36),
        primary_key=True,
        default=lambda: str(uuid.uuid4()),
    )

    # User's full name
    full_name: Mapped[str] = mapped_column(
        String(100),
        nullable=False,
    )

    # Email must be unique
    email: Mapped[str] = mapped_column(
        String(255),
        unique=True,
        index=True,
        nullable=False,
    )

    # Store hashed password, never plain password
    hashed_password: Mapped[str] = mapped_column(
        String(255),
        nullable=False,
    )

    # Default role is student
    role: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        default="student",
    )

    # Account active/inactive status
    is_active: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
    )

    # Account creation timestamp
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
    )

    # Password reset token (stored as SHA-256 hex digest) and UTC expiry
    password_reset_token: Mapped[Optional[str]] = mapped_column(
        String(128),
        nullable=True,
        index=True,
    )
    password_reset_expires: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )

    # User profile fields & verified email-change state
    avatar_url: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    phone: Mapped[Optional[str]] = mapped_column(String(30), nullable=True)
    bio: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    preferred_language: Mapped[Optional[str]] = mapped_column(String(40), nullable=True)
    pending_email: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    email_change_token: Mapped[Optional[str]] = mapped_column(String(128), nullable=True, index=True)
    email_change_expires: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    updated_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    # Invalidate all tokens issued strictly before this timestamp (serverless global logout / reset)
    tokens_valid_after: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)