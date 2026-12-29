import uuid
from datetime import datetime, timezone
from decimal import Decimal
from typing import Optional

from sqlalchemy import Boolean, CheckConstraint, DateTime, ForeignKey, Integer, Numeric, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class UserSubscription(Base):
    """Persisted user subscription plans and payment verification records."""

    __tablename__ = "user_subscriptions"

    __table_args__ = (
        CheckConstraint(
            "status IN ('pending', 'active', 'expired', 'cancelled')",
            name="ck_user_subscriptions_status",
        ),
        CheckConstraint(
            "amount_inr >= 0",
            name="ck_user_subscriptions_amount",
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

    plan_id: Mapped[str] = mapped_column(
        String(64),
        nullable=False,
        index=True,
    )

    plan_name: Mapped[str] = mapped_column(
        String(120),
        nullable=False,
    )

    subject_limit: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=1,
    )

    pdf_limit: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=5,
    )

    podcast_limit: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=5,
    )

    billing_cycle: Mapped[str] = mapped_column(
        String(30),
        nullable=False,
    )

    amount_inr: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
    )

    currency: Mapped[str] = mapped_column(
        String(10),
        nullable=False,
        default="INR",
    )

    status: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        default="pending",
        index=True,
    )

    payment_provider: Mapped[str] = mapped_column(
        String(30),
        nullable=False,
        default="razorpay",
    )

    provider_order_id: Mapped[Optional[str]] = mapped_column(
        String(120),
        nullable=True,
        index=True,
    )

    provider_payment_id: Mapped[Optional[str]] = mapped_column(
        String(120),
        nullable=True,
    )

    original_amount_inr: Mapped[Optional[Decimal]] = mapped_column(
        Numeric(10, 2),
        nullable=True,
    )

    discount_amount_inr: Mapped[Decimal] = mapped_column(
        Numeric(10, 2),
        nullable=False,
        default=Decimal("0.00"),
    )

    final_amount_paise: Mapped[Optional[int]] = mapped_column(
        Integer,
        nullable=True,
    )

    discount_entitlement_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        nullable=True,
    )

    is_pro: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
    )

    starts_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )

    expires_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
        index=True,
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


class SubscriptionPlanConfig(Base):
    """Admin-editable subscription package definitions (price, PDF/podcast quotas, visibility)."""

    __tablename__ = "subscription_plans"

    __table_args__ = (
        CheckConstraint("amount_inr >= 1", name="ck_sub_plans_amount"),
        CheckConstraint("pdf_limit >= 1", name="ck_sub_plans_pdf"),
        CheckConstraint("podcast_limit >= 1", name="ck_sub_plans_podcast"),
        CheckConstraint("duration_days >= 1", name="ck_sub_plans_duration"),
    )

    plan_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tier: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    billing_cycle: Mapped[str] = mapped_column(String(30), nullable=False, index=True)
    duration_days: Mapped[int] = mapped_column(Integer, nullable=False, default=30)
    amount_inr: Mapped[int] = mapped_column(Integer, nullable=False, default=50)
    subject_limit: Mapped[int] = mapped_column(Integer, nullable=False, default=999)
    pdf_limit: Mapped[int] = mapped_column(Integer, nullable=False, default=5)
    podcast_limit: Mapped[int] = mapped_column(Integer, nullable=False, default=5)
    popular: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True, index=True)
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    features_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
    )
