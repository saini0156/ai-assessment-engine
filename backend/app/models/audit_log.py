import uuid
from datetime import datetime, timezone
from sqlalchemy import String, Text, DateTime, Index
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class AuditLog(Base):
    """
    Audit log for security-relevant actions.
    Tracks who did what, when, and from where.
    """
    __tablename__ = "audit_logs"

    __table_args__ = (
        Index("ix_audit_logs_actor_id", "actor_id"),
        Index("ix_audit_logs_target_id", "target_id"),
        Index("ix_audit_logs_action", "action"),
        Index("ix_audit_logs_created_at", "created_at"),
    )

    # Unique log entry ID
    id: Mapped[str] = mapped_column(
        String(36),
        primary_key=True,
        default=lambda: str(uuid.uuid4()),
    )

    # Actor who performed the action (admin user ID)
    actor_id: Mapped[str] = mapped_column(
        String(36),
        nullable=False,
        index=True,
    )

    # Action performed
    action: Mapped[str] = mapped_column(
        String(50),
        nullable=False,
        index=True,
    )

    # Target resource/user affected (nullable for system actions)
    target_id: Mapped[str] = mapped_column(
        String(36),
        nullable=True,
        index=True,
    )

    # Previous value (for changes)
    old_value: Mapped[str] = mapped_column(
        Text,
        nullable=True,
    )

    # New value (for changes)
    new_value: Mapped[str] = mapped_column(
        Text,
        nullable=True,
    )

    # Request metadata
    ip_address: Mapped[str] = mapped_column(
        String(45),  # IPv6 max length
        nullable=True,
    )

    user_agent: Mapped[str] = mapped_column(
        Text,
        nullable=True,
    )

    # Additional context as JSON
    metadata_json: Mapped[str] = mapped_column(
        Text,
        nullable=True,
    )

    # Timestamp
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
        index=True,
    )


# Action types for consistency
class AuditAction:
    USER_CREATE = "user_create"
    USER_ROLE_CHANGE = "user_role_change"
    USER_DEACTIVATE = "user_deactivate"
    USER_ACTIVATE = "user_activate"
    SYLLABUS_UPLOAD = "syllabus_upload"
    SYLLABUS_DELETE = "syllabus_delete"
    QUIZ_GENERATE = "quiz_generate"
    QUIZ_SUBMIT = "quiz_submit"
    ADMIN_LOGIN = "admin_login"
    SETTINGS_CHANGE = "settings_change"
    BULK_OPERATION = "bulk_operation"