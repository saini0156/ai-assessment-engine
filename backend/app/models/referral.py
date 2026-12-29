import uuid
from datetime import datetime, timezone
from decimal import Decimal
from typing import Optional

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class ReferralCode(Base):
    """Unique referral code owned by a referring student."""

    __tablename__ = "referral_codes"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False, index=True)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True, index=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc)
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
    )


class Referral(Base):
    """One-to-one attribution between a referrer and a newly registered referred student."""

    __tablename__ = "referrals"

    __table_args__ = (
        CheckConstraint("referrer_id <> referred_user_id", name="ck_referrals_no_self_referral"),
        CheckConstraint(
            "status IN ('pending', 'qualified', 'rejected')",
            name="ck_referrals_status",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    referrer_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    referred_user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, unique=True, index=True
    )
    referral_code_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("referral_codes.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="pending", index=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc)
    )
    qualified_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    rejected_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    rejection_reason: Mapped[Optional[str]] = mapped_column(String(300), nullable=True)


class ReferralPurchaseAttribution(Base):
    """Tracks each eligible verified purchase attributed to a referral (at most once per purchase)."""

    __tablename__ = "referral_purchase_attributions"

    __table_args__ = (
        CheckConstraint(
            "status IN ('pending', 'qualified', 'reversed')",
            name="ck_ref_purchase_attr_status",
        ),
        CheckConstraint("purchase_amount >= 0", name="ck_ref_purchase_attr_amount"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    referral_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("referrals.id", ondelete="CASCADE"), nullable=False, index=True
    )
    referred_user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    purchase_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("user_subscriptions.id", ondelete="CASCADE"), nullable=False, unique=True, index=True
    )
    payment_id: Mapped[Optional[str]] = mapped_column(String(120), nullable=True, unique=True, index=True)
    purchase_amount: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False, default=Decimal("0.00"))
    currency: Mapped[str] = mapped_column(String(10), nullable=False, default="INR")
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="qualified", index=True)
    qualified_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    reversed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc)
    )


class ReferralMilestone(Base):
    """Repeatable milestone per N qualifying purchases (default 3 -> Milestone 1, 6 -> 2, etc.)."""

    __tablename__ = "referral_milestones"

    __table_args__ = (
        UniqueConstraint("user_id", "milestone_number", name="uq_ref_milestone_user_number"),
        CheckConstraint("milestone_number >= 1", name="ck_ref_milestone_num"),
        CheckConstraint("required_purchases >= 1", name="ck_ref_milestone_req"),
        CheckConstraint(
            "status IN ('in_progress', 'completed', 'reward_selected')",
            name="ck_ref_milestone_status",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    milestone_number: Mapped[int] = mapped_column(Integer, nullable=False)
    required_purchases: Mapped[int] = mapped_column(Integer, nullable=False, default=3)
    completed_purchases: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="in_progress", index=True)
    completed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc)
    )


class ReferralRewardChoice(Base):
    """Permanent single reward selection (CASH or DISCOUNT) for a completed milestone."""

    __tablename__ = "referral_reward_choices"

    __table_args__ = (
        CheckConstraint("selected_reward IN ('CASH', 'DISCOUNT')", name="ck_ref_reward_choice_type"),
        CheckConstraint("status IN ('issued', 'reversed')", name="ck_ref_reward_choice_status"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    milestone_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("referral_milestones.id", ondelete="CASCADE"), nullable=False, unique=True, index=True
    )
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    selected_reward: Mapped[str] = mapped_column(String(20), nullable=False)
    reward_value: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)
    selected_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc)
    )
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="issued")
    issued_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc)
    )


class ReferralEarning(Base):
    """Cash reward record (default ₹50) linked 1:1 to a milestone."""

    __tablename__ = "referral_earnings"

    __table_args__ = (
        CheckConstraint("amount >= 0", name="ck_ref_earning_amount"),
        CheckConstraint(
            "status IN ('pending', 'available', 'paid', 'reversed')",
            name="ck_ref_earning_status",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    milestone_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("referral_milestones.id", ondelete="CASCADE"), nullable=False, unique=True, index=True
    )
    amount: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False, default=Decimal("50.00"))
    currency: Mapped[str] = mapped_column(String(10), nullable=False, default="INR")
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="available", index=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc)
    )
    available_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    paid_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    reversed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)


class DiscountEntitlement(Base):
    """Single-use, non-stackable percentage discount entitlement for new students or milestone referrers."""

    __tablename__ = "discount_entitlements"

    __table_args__ = (
        CheckConstraint("discount_type IN ('PERCENT')", name="ck_disc_ent_type"),
        CheckConstraint("discount_value > 0 AND discount_value <= 100", name="ck_disc_ent_value"),
        CheckConstraint(
            "source_type IN ('new_student', 'referrer_milestone')",
            name="ck_disc_ent_source",
        ),
        CheckConstraint(
            "status IN ('active', 'reserved', 'redeemed', 'expired', 'revoked')",
            name="ck_disc_ent_status",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    referral_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("referrals.id", ondelete="SET NULL"), nullable=True, index=True
    )
    milestone_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("referral_milestones.id", ondelete="SET NULL"), nullable=True, unique=True, index=True
    )
    source_type: Mapped[str] = mapped_column(String(30), nullable=False, default="referrer_milestone")
    discount_type: Mapped[str] = mapped_column(String(20), nullable=False, default="PERCENT")
    discount_value: Mapped[Decimal] = mapped_column(Numeric(5, 2), nullable=False, default=Decimal("20.00"))
    max_discount: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2), nullable=True)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="active", index=True)
    reserved_order_id: Mapped[Optional[str]] = mapped_column(String(120), nullable=True, index=True)
    issued_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc)
    )
    expires_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True, index=True)
    reserved_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    redeemed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    revoked_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)


class WalletTransaction(Base):
    """Append-only internal wallet ledger (backend-controlled)."""

    __tablename__ = "wallet_transactions"

    __table_args__ = (
        CheckConstraint(
            "transaction_type IN ('CASH_REWARD_CREDIT', 'WITHDRAWAL_DEBIT', 'REFUND_REVERSAL', 'ADMIN_ADJUSTMENT')",
            name="ck_wallet_tx_type",
        ),
        CheckConstraint(
            "status IN ('pending', 'completed', 'reversed')",
            name="ck_wallet_tx_status",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    transaction_type: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    amount: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)
    currency: Mapped[str] = mapped_column(String(10), nullable=False, default="INR")
    reference_type: Mapped[Optional[str]] = mapped_column(String(40), nullable=True)
    reference_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True, index=True)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="completed", index=True)
    description: Mapped[Optional[str]] = mapped_column(String(300), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc), index=True
    )


class PayoutRequest(Base):
    """Student withdrawal request with idempotency, masked display, and encrypted destination."""

    __tablename__ = "payout_requests"

    __table_args__ = (
        CheckConstraint("amount > 0", name="ck_payout_amount"),
        CheckConstraint("payout_method IN ('upi', 'bank')", name="ck_payout_method"),
        CheckConstraint(
            "status IN ('requested', 'approved', 'processing', 'completed', 'failed', 'rejected')",
            name="ck_payout_status",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    amount: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)
    payout_method: Mapped[str] = mapped_column(String(20), nullable=False, default="upi")
    payout_destination_masked: Mapped[str] = mapped_column(String(120), nullable=False)
    payout_destination_encrypted: Mapped[str] = mapped_column(Text, nullable=False)
    payout_reference: Mapped[Optional[str]] = mapped_column(String(160), nullable=True)
    idempotency_key: Mapped[Optional[str]] = mapped_column(String(64), nullable=True, unique=True, index=True)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="requested", index=True)
    requested_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc), index=True
    )
    approved_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    completed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    failure_reason: Mapped[Optional[str]] = mapped_column(String(300), nullable=True)


class ReferralProgramSettings(Base):
    """Admin-configurable Refer & Earn programme parameters (singleton row id=1)."""

    __tablename__ = "referral_program_settings"

    __table_args__ = (
        CheckConstraint("purchases_per_milestone >= 1", name="ck_ref_prog_purchases_per_milestone"),
        CheckConstraint("new_student_discount_percent >= 0 AND new_student_discount_percent <= 100", name="ck_ref_prog_new_disc"),
        CheckConstraint("referrer_discount_percent >= 0 AND referrer_discount_percent <= 100", name="ck_ref_prog_ref_disc"),
        CheckConstraint("cash_reward_amount >= 0", name="ck_ref_prog_cash"),
        CheckConstraint("discount_validity_days >= 1", name="ck_ref_prog_validity"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, default=1)
    programme_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    new_student_discount_percent: Mapped[Decimal] = mapped_column(Numeric(5, 2), nullable=False, default=Decimal("10.00"))
    purchases_per_milestone: Mapped[int] = mapped_column(Integer, nullable=False, default=3)
    cash_reward_amount: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False, default=Decimal("50.00"))
    referrer_discount_percent: Mapped[Decimal] = mapped_column(Numeric(5, 2), nullable=False, default=Decimal("20.00"))
    discount_validity_days: Mapped[int] = mapped_column(Integer, nullable=False, default=30)
    discount_stacking_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    minimum_purchase_amount: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False, default=Decimal("1.00"))
    maximum_discount_amount: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2), nullable=True)
    minimum_withdrawal_amount: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False, default=Decimal("50.00"))
    refund_review_period_days: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    eligible_package_ids_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    eligible_purchase_types_json: Mapped[str] = mapped_column(Text, nullable=False, default='["subscription"]')
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
    )


class PaymentWebhookEvent(Base):
    """Idempotent log of verified payment provider webhook events."""

    __tablename__ = "payment_webhook_events"

    __table_args__ = (
        UniqueConstraint("provider", "provider_event_id", name="uq_webhook_provider_event_id"),
        CheckConstraint(
            "processing_status IN ('received', 'processed', 'ignored', 'failed')",
            name="ck_webhook_proc_status",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    provider: Mapped[str] = mapped_column(String(30), nullable=False, default="razorpay")
    provider_event_id: Mapped[str] = mapped_column(String(128), nullable=False, index=True)
    event_type: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    payload_json: Mapped[str] = mapped_column(Text, nullable=False)
    processing_status: Mapped[str] = mapped_column(String(20), nullable=False, default="received", index=True)
    received_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc)
    )
    processed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    error_message: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
