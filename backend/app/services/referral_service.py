import json
import logging
import secrets
import string
from datetime import datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
from typing import Any, Dict, List, Optional, Tuple

from fastapi import HTTPException, status
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models.referral import (
    DiscountEntitlement,
    Referral,
    ReferralCode,
    ReferralEarning,
    ReferralMilestone,
    ReferralProgramSettings,
    ReferralPurchaseAttribution,
    ReferralRewardChoice,
    WalletTransaction,
)
from app.models.subscription import UserSubscription
from app.models.user import User

logger = logging.getLogger(__name__)

_CODE_ALPHABET = string.ascii_uppercase + string.digits
_TWO_PLACES = Decimal("0.01")


def _to_decimal(val: Any, default: str = "0.00") -> Decimal:
    if val is None:
        return Decimal(default)
    if isinstance(val, Decimal):
        return val.quantize(_TWO_PLACES, rounding=ROUND_HALF_UP)
    return Decimal(str(val)).quantize(_TWO_PLACES, rounding=ROUND_HALF_UP)


def _normalize_utc(dt: Optional[datetime]) -> Optional[datetime]:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


def get_or_create_program_settings(db: Session) -> ReferralProgramSettings:
    """Fetch singleton Refer & Earn programme settings (creating defaults if absent)."""
    cfg = db.query(ReferralProgramSettings).filter(ReferralProgramSettings.id == 1).first()
    if cfg is not None:
        return cfg
    cfg = ReferralProgramSettings(
        id=1,
        programme_enabled=True,
        new_student_discount_percent=Decimal("10.00"),
        purchases_per_milestone=3,
        cash_reward_amount=Decimal("50.00"),
        referrer_discount_percent=Decimal("20.00"),
        discount_validity_days=30,
        discount_stacking_enabled=False,
        minimum_purchase_amount=Decimal("1.00"),
        maximum_discount_amount=None,
        minimum_withdrawal_amount=Decimal("50.00"),
        refund_review_period_days=0,
        eligible_package_ids_json="[]",
        eligible_purchase_types_json='["subscription"]',
    )
    db.add(cfg)
    try:
        db.commit()
        db.refresh(cfg)
        return cfg
    except Exception:
        db.rollback()
        existing = db.query(ReferralProgramSettings).filter(ReferralProgramSettings.id == 1).first()
        if existing is not None:
            return existing
        raise


def serialize_program_settings(cfg: ReferralProgramSettings) -> Dict[str, Any]:
    try:
        pkg_ids = json.loads(cfg.eligible_package_ids_json or "[]")
        if not isinstance(pkg_ids, list):
            pkg_ids = []
    except Exception:
        pkg_ids = []
    try:
        purchase_types = json.loads(cfg.eligible_purchase_types_json or '["subscription"]')
        if not isinstance(purchase_types, list):
            purchase_types = ["subscription"]
    except Exception:
        purchase_types = ["subscription"]

    return {
        "programme_enabled": bool(cfg.programme_enabled),
        "new_student_discount_percent": float(_to_decimal(cfg.new_student_discount_percent)),
        "purchases_per_milestone": int(cfg.purchases_per_milestone),
        "cash_reward_amount": float(_to_decimal(cfg.cash_reward_amount)),
        "referrer_discount_percent": float(_to_decimal(cfg.referrer_discount_percent)),
        "discount_validity_days": int(cfg.discount_validity_days),
        "discount_stacking_enabled": bool(cfg.discount_stacking_enabled),
        "minimum_purchase_amount": float(_to_decimal(cfg.minimum_purchase_amount)),
        "maximum_discount_amount": (
            float(_to_decimal(cfg.maximum_discount_amount))
            if cfg.maximum_discount_amount is not None
            else None
        ),
        "minimum_withdrawal_amount": float(_to_decimal(cfg.minimum_withdrawal_amount)),
        "refund_review_period_days": int(cfg.refund_review_period_days),
        "eligible_package_ids": [str(x) for x in pkg_ids],
        "eligible_purchase_types": [str(x) for x in purchase_types],
        "updated_at": cfg.updated_at.isoformat() if cfg.updated_at else None,
    }


def get_or_create_referral_code(db: Session, user_id: str) -> ReferralCode:
    """Return the user's active referral code, generating a unique one if needed."""
    existing = (
        db.query(ReferralCode)
        .filter(ReferralCode.user_id == user_id, ReferralCode.is_active == True)
        .order_by(ReferralCode.created_at.desc())
        .first()
    )
    if existing:
        return existing

    for _ in range(10):
        candidate = "KPNX" + "".join(secrets.choice(_CODE_ALPHABET) for _ in range(6))
        collision = db.query(ReferralCode).filter(ReferralCode.code == candidate).first()
        if not collision:
            row = ReferralCode(user_id=user_id, code=candidate, is_active=True)
            db.add(row)
            db.commit()
            db.refresh(row)
            return row

    raise HTTPException(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        detail="Could not generate a unique referral code. Please try again.",
    )


def validate_referral_code(
    db: Session,
    raw_code: str,
    requester_user_id: Optional[str] = None,
) -> Tuple[ReferralCode, ReferralProgramSettings]:
    """Validate referral code existence, active flag, programme status, and self-referral."""
    cfg = get_or_create_program_settings(db)
    if not cfg.programme_enabled:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="The Refer & Earn programme is currently paused.",
        )

    cleaned = (raw_code or "").strip().upper()
    if not cleaned:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Referral code is required.",
        )

    code_row = db.query(ReferralCode).filter(ReferralCode.code == cleaned).first()
    if not code_row or not code_row.is_active:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Invalid or inactive referral code.",
        )

    if requester_user_id and code_row.user_id == requester_user_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Self-referral is not allowed.",
        )

    return code_row, cfg


def apply_referral_for_user(
    db: Session,
    user_id: str,
    raw_code: str,
    *,
    is_new_user: bool = False,
) -> Referral:
    """
    Attribute a referral code to a newly registered student and issue their
    configurable new-student discount entitlement (redeemed only on verified payment).
    """
    code_row, cfg = validate_referral_code(db, raw_code, requester_user_id=user_id)

    existing_ref = db.query(Referral).filter(Referral.referred_user_id == user_id).first()
    if existing_ref:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A referral has already been applied to this account.",
        )

    if not is_new_user:
        prior_sub = (
            db.query(UserSubscription)
            .filter(
                UserSubscription.user_id == user_id,
                UserSubscription.status.in_(["active", "expired"]),
            )
            .first()
        )
        if prior_sub:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Existing customers with prior purchases are not eligible for new-student referral rewards.",
            )

    referral = Referral(
        referrer_id=code_row.user_id,
        referred_user_id=user_id,
        referral_code_id=code_row.id,
        status="pending",
    )
    db.add(referral)
    db.flush()

    new_disc = _to_decimal(cfg.new_student_discount_percent)
    if new_disc > Decimal("0.00"):
        expires_at = datetime.now(timezone.utc) + timedelta(days=max(1, int(cfg.discount_validity_days)))
        ent = DiscountEntitlement(
            user_id=user_id,
            referral_id=referral.id,
            milestone_id=None,
            source_type="new_student",
            discount_type="PERCENT",
            discount_value=new_disc,
            max_discount=cfg.maximum_discount_amount,
            status="active",
            expires_at=expires_at,
        )
        db.add(ent)

    db.commit()
    db.refresh(referral)
    return referral


def _is_package_eligible(cfg: ReferralProgramSettings, plan_id: str, amount_inr: Decimal) -> bool:
    if amount_inr < _to_decimal(cfg.minimum_purchase_amount):
        return False
    try:
        eligible_pkgs = json.loads(cfg.eligible_package_ids_json or "[]")
    except Exception:
        eligible_pkgs = []
    if eligible_pkgs and plan_id not in eligible_pkgs:
        return False
    return True


def _expire_stale_entitlements(db: Session, user_id: str) -> None:
    now = datetime.now(timezone.utc)
    active_rows = (
        db.query(DiscountEntitlement)
        .filter(
            DiscountEntitlement.user_id == user_id,
            DiscountEntitlement.status == "active",
            DiscountEntitlement.expires_at.isnot(None),
        )
        .all()
    )
    changed = False
    for row in active_rows:
        exp = _normalize_utc(row.expires_at)
        if exp and exp <= now:
            row.status = "expired"
            changed = True
    if changed:
        db.flush()


def get_best_active_discount_entitlement(
    db: Session,
    user_id: str,
    requested_entitlement_id: Optional[str] = None,
) -> Optional[DiscountEntitlement]:
    """Return a valid, unexpired, non-redeemed discount entitlement owned by user_id."""
    _expire_stale_entitlements(db, user_id)
    now = datetime.now(timezone.utc)

    if requested_entitlement_id:
        ent = (
            db.query(DiscountEntitlement)
            .filter(
                DiscountEntitlement.id == requested_entitlement_id,
                DiscountEntitlement.user_id == user_id,
            )
            .first()
        )
        if not ent:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Discount entitlement not found.",
            )
        if ent.status == "expired" or (ent.expires_at and _normalize_utc(ent.expires_at) <= now):
            if ent.status == "active":
                ent.status = "expired"
                db.commit()
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="This discount entitlement has expired.",
            )
        if ent.status != "active":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"This discount entitlement cannot be used (status: {ent.status}).",
            )
        return ent

    candidates = (
        db.query(DiscountEntitlement)
        .filter(
            DiscountEntitlement.user_id == user_id,
            DiscountEntitlement.status == "active",
        )
        .order_by(DiscountEntitlement.discount_value.desc(), DiscountEntitlement.issued_at.asc())
        .all()
    )
    for ent in candidates:
        exp = _normalize_utc(ent.expires_at)
        if exp is None or exp > now:
            return ent
    return None


def calculate_discounted_checkout(
    db: Session,
    user_id: str,
    plan_id: str,
    original_amount_inr: Decimal,
    *,
    apply_discount: bool = True,
    requested_entitlement_id: Optional[str] = None,
) -> Tuple[Decimal, Decimal, int, Optional[DiscountEntitlement]]:
    """
    Calculate authoritative backend price for checkout using Decimal arithmetic.
    Enforces non-stacking, caps, package eligibility, and minimum ₹1 (100 paise) Razorpay floor.
    Returns: (final_amount_inr, discount_amount_inr, final_paise, entitlement_or_None)
    """
    orig = _to_decimal(original_amount_inr)
    if not apply_discount:
        return orig, Decimal("0.00"), int((orig * 100).to_integral_value(rounding=ROUND_HALF_UP)), None

    cfg = get_or_create_program_settings(db)
    if not cfg.programme_enabled or not _is_package_eligible(cfg, plan_id, orig):
        if requested_entitlement_id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="This package is not eligible for referral discounts.",
            )
        return orig, Decimal("0.00"), int((orig * 100).to_integral_value(rounding=ROUND_HALF_UP)), None

    ent = get_best_active_discount_entitlement(db, user_id, requested_entitlement_id=requested_entitlement_id)
    if not ent:
        return orig, Decimal("0.00"), int((orig * 100).to_integral_value(rounding=ROUND_HALF_UP)), None

    pct = _to_decimal(ent.discount_value)
    raw_discount = (orig * pct / Decimal("100.00")).quantize(_TWO_PLACES, rounding=ROUND_HALF_UP)

    cap = ent.max_discount if ent.max_discount is not None else cfg.maximum_discount_amount
    if cap is not None:
        raw_discount = min(raw_discount, _to_decimal(cap))

    # Ensure payable amount stays at least ₹1.00 (100 paise) for Razorpay orders
    max_allowed_discount = max(Decimal("0.00"), orig - Decimal("1.00"))
    discount_inr = min(raw_discount, max_allowed_discount).quantize(_TWO_PLACES, rounding=ROUND_HALF_UP)
    final_inr = (orig - discount_inr).quantize(_TWO_PLACES, rounding=ROUND_HALF_UP)
    final_paise = int((final_inr * 100).to_integral_value(rounding=ROUND_HALF_UP))
    return final_inr, discount_inr, final_paise, ent


def reserve_discount_entitlement(db: Session, entitlement_id: str, order_id: str) -> bool:
    """Atomically reserve an active discount entitlement for a pending checkout order."""
    now = datetime.now(timezone.utc)
    updated = (
        db.query(DiscountEntitlement)
        .filter(
            DiscountEntitlement.id == entitlement_id,
            DiscountEntitlement.status == "active",
        )
        .update(
            {
                DiscountEntitlement.status: "reserved",
                DiscountEntitlement.reserved_order_id: order_id,
                DiscountEntitlement.reserved_at: now,
            },
            synchronize_session=False,
        )
    )
    return updated == 1


def redeem_discount_entitlement(db: Session, entitlement_id: Optional[str], order_id: str) -> bool:
    """Mark a discount entitlement redeemed strictly after authoritative payment verification."""
    if not entitlement_id:
        return False
    now = datetime.now(timezone.utc)
    updated = (
        db.query(DiscountEntitlement)
        .filter(
            DiscountEntitlement.id == entitlement_id,
            DiscountEntitlement.status.in_(["active", "reserved"]),
        )
        .update(
            {
                DiscountEntitlement.status: "redeemed",
                DiscountEntitlement.reserved_order_id: order_id,
                DiscountEntitlement.redeemed_at: now,
            },
            synchronize_session=False,
        )
    )
    return updated == 1


def recompute_milestones_for_referrer(db: Session, referrer_id: str) -> List[ReferralMilestone]:
    """
    Recompute repeatable milestones (1..K) from unique qualified purchase attributions.
    Every `purchases_per_milestone` (default 3) qualifying purchases unlocks 1 milestone.
    """
    cfg = get_or_create_program_settings(db)
    threshold = max(1, int(cfg.purchases_per_milestone or 3))

    qualified_count = (
        db.query(func.count(ReferralPurchaseAttribution.id))
        .join(Referral, Referral.id == ReferralPurchaseAttribution.referral_id)
        .filter(
            Referral.referrer_id == referrer_id,
            Referral.status != "rejected",
            ReferralPurchaseAttribution.status == "qualified",
        )
        .scalar()
        or 0
    )
    qualified_count = int(qualified_count)

    existing_milestones = (
        db.query(ReferralMilestone)
        .filter(ReferralMilestone.user_id == referrer_id)
        .order_by(ReferralMilestone.milestone_number.asc())
        .all()
    )
    by_num = {m.milestone_number: m for m in existing_milestones}

    # Ensure all completed milestones exist + 1 active in-progress milestone
    completed_tiers = qualified_count // threshold
    highest_needed = completed_tiers + 1
    now = datetime.now(timezone.utc)

    for num in range(1, highest_needed + 1):
        tier_progress = min(threshold, max(0, qualified_count - ((num - 1) * threshold)))
        m = by_num.get(num)
        if m is None:
            is_done = tier_progress >= threshold
            m = ReferralMilestone(
                user_id=referrer_id,
                milestone_number=num,
                required_purchases=threshold,
                completed_purchases=tier_progress,
                status="completed" if is_done else "in_progress",
                completed_at=now if is_done else None,
            )
            db.add(m)
            by_num[num] = m
        else:
            m.completed_purchases = tier_progress
            if m.status != "reward_selected":
                if tier_progress >= m.required_purchases:
                    m.status = "completed"
                    if m.completed_at is None:
                        m.completed_at = now
                else:
                    m.status = "in_progress"
                    m.completed_at = None

    db.flush()
    return [by_num[k] for k in sorted(by_num.keys())]


def record_qualifying_purchase(
    db: Session,
    subscription: UserSubscription,
    payment_id: str,
) -> Optional[ReferralPurchaseAttribution]:
    """
    Attribute a verified paid purchase to the buyer's referrer (if any) and update milestones.
    Idempotent by purchase_id and payment_id.
    """
    cfg = get_or_create_program_settings(db)
    if not cfg.programme_enabled:
        return None

    # Already attributed?
    existing_attr = (
        db.query(ReferralPurchaseAttribution)
        .filter(
            (ReferralPurchaseAttribution.purchase_id == subscription.id)
            | (ReferralPurchaseAttribution.payment_id == payment_id)
        )
        .first()
    )
    if existing_attr:
        return existing_attr

    referral = (
        db.query(Referral)
        .filter(
            Referral.referred_user_id == subscription.user_id,
            Referral.status != "rejected",
        )
        .first()
    )
    if not referral:
        return None

    if referral.referrer_id == subscription.user_id:
        return None

    paid_amount = (
        _to_decimal(Decimal(subscription.final_amount_paise) / Decimal("100"))
        if subscription.final_amount_paise is not None
        else _to_decimal(subscription.amount_inr)
    )
    if not _is_package_eligible(cfg, subscription.plan_id, paid_amount):
        return None

    now = datetime.now(timezone.utc)
    attr = ReferralPurchaseAttribution(
        referral_id=referral.id,
        referred_user_id=subscription.user_id,
        purchase_id=subscription.id,
        payment_id=payment_id,
        purchase_amount=paid_amount,
        currency=subscription.currency or "INR",
        status="qualified",
        qualified_at=now,
    )
    db.add(attr)

    if referral.status == "pending":
        referral.status = "qualified"
        referral.qualified_at = now

    db.flush()
    recompute_milestones_for_referrer(db, referral.referrer_id)
    return attr


def choose_milestone_reward(
    db: Session,
    user_id: str,
    milestone_id: str,
    selected_reward: str,
) -> Dict[str, Any]:
    """
    Permanently select CASH (₹50) or DISCOUNT (20% for 30 days) for a completed milestone.
    Prevents duplicate selection and cross-user access atomically.
    """
    choice_clean = (selected_reward or "").strip().upper()
    if choice_clean not in {"CASH", "DISCOUNT"}:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="selected_reward must be 'CASH' or 'DISCOUNT'.",
        )

    milestone = db.query(ReferralMilestone).filter(ReferralMilestone.id == milestone_id).first()
    if not milestone:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Milestone not found.")
    if milestone.user_id != user_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You are not authorized to claim this milestone.",
        )

    existing_choice = (
        db.query(ReferralRewardChoice)
        .filter(ReferralRewardChoice.milestone_id == milestone_id)
        .first()
    )
    if existing_choice or milestone.status == "reward_selected":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Reward has already been selected for this milestone.",
        )
    if milestone.status != "completed":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Milestone is not completed yet.",
        )

    # Atomic conditional state transition to prevent race-condition double selection
    locked = (
        db.query(ReferralMilestone)
        .filter(
            ReferralMilestone.id == milestone_id,
            ReferralMilestone.user_id == user_id,
            ReferralMilestone.status == "completed",
        )
        .update({ReferralMilestone.status: "reward_selected"}, synchronize_session=False)
    )
    if locked != 1:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Reward has already been selected for this milestone.",
        )

    cfg = get_or_create_program_settings(db)
    now = datetime.now(timezone.utc)

    if choice_clean == "CASH":
        cash_amt = _to_decimal(cfg.cash_reward_amount)
        reward_choice = ReferralRewardChoice(
            milestone_id=milestone.id,
            user_id=user_id,
            selected_reward="CASH",
            reward_value=cash_amt,
            selected_at=now,
            status="issued",
            issued_at=now,
        )
        db.add(reward_choice)

        review_days = max(0, int(cfg.refund_review_period_days or 0))
        is_immediately_available = review_days == 0
        earning = ReferralEarning(
            user_id=user_id,
            milestone_id=milestone.id,
            amount=cash_amt,
            currency="INR",
            status="available" if is_immediately_available else "pending",
            available_at=now if is_immediately_available else (now + timedelta(days=review_days)),
        )
        db.add(earning)
        db.flush()

        tx = WalletTransaction(
            user_id=user_id,
            transaction_type="CASH_REWARD_CREDIT",
            amount=cash_amt,
            currency="INR",
            reference_type="referral_milestone",
            reference_id=milestone.id,
            status="completed" if is_immediately_available else "pending",
            description=f"Milestone #{milestone.milestone_number} cash reward (₹{cash_amt})",
        )
        db.add(tx)
        db.commit()
        return {
            "milestone_id": milestone.id,
            "milestone_number": milestone.milestone_number,
            "selected_reward": "CASH",
            "reward_value": float(cash_amt),
            "status": "issued",
            "earning_id": earning.id,
            "discount_entitlement_id": None,
            "expires_at": None,
        }

    # OPTION B: 20% DISCOUNT (30-day validity, single-use, non-stackable)
    disc_pct = _to_decimal(cfg.referrer_discount_percent)
    validity_days = max(1, int(cfg.discount_validity_days or 30))
    expires_at = now + timedelta(days=validity_days)

    reward_choice = ReferralRewardChoice(
        milestone_id=milestone.id,
        user_id=user_id,
        selected_reward="DISCOUNT",
        reward_value=disc_pct,
        selected_at=now,
        status="issued",
        issued_at=now,
    )
    db.add(reward_choice)

    ent = DiscountEntitlement(
        user_id=user_id,
        referral_id=None,
        milestone_id=milestone.id,
        source_type="referrer_milestone",
        discount_type="PERCENT",
        discount_value=disc_pct,
        max_discount=cfg.maximum_discount_amount,
        status="active",
        issued_at=now,
        expires_at=expires_at,
    )
    db.add(ent)
    db.commit()
    db.refresh(ent)
    return {
        "milestone_id": milestone.id,
        "milestone_number": milestone.milestone_number,
        "selected_reward": "DISCOUNT",
        "reward_value": float(disc_pct),
        "status": "issued",
        "earning_id": None,
        "discount_entitlement_id": ent.id,
        "expires_at": expires_at.isoformat(),
    }


def handle_payment_refund_or_chargeback(
    db: Session,
    *,
    payment_id: Optional[str] = None,
    order_id: Optional[str] = None,
    reason: str = "refund",
) -> bool:
    """
    Reverse referral purchase attribution on refund/chargeback, recompute milestones,
    and record ledger reversals if a previously completed milestone loses qualification.
    """
    sub = None
    if order_id:
        sub = db.query(UserSubscription).filter(UserSubscription.provider_order_id == order_id).first()
    if sub is None and payment_id:
        sub = db.query(UserSubscription).filter(UserSubscription.provider_payment_id == payment_id).first()

    if sub and sub.status == "active":
        sub.status = "cancelled"

    attr = None
    if payment_id:
        attr = (
            db.query(ReferralPurchaseAttribution)
            .filter(ReferralPurchaseAttribution.payment_id == payment_id)
            .first()
        )
    if attr is None and sub is not None:
        attr = (
            db.query(ReferralPurchaseAttribution)
            .filter(ReferralPurchaseAttribution.purchase_id == sub.id)
            .first()
        )

    if not attr or attr.status == "reversed":
        db.commit()
        return False

    now = datetime.now(timezone.utc)
    attr.status = "reversed"
    attr.reversed_at = now
    db.flush()

    referral = db.query(Referral).filter(Referral.id == attr.referral_id).first()
    if not referral:
        db.commit()
        return True

    # If the referred user has no other qualified purchases, revert referral back to pending
    other_qual = (
        db.query(ReferralPurchaseAttribution)
        .filter(
            ReferralPurchaseAttribution.referral_id == referral.id,
            ReferralPurchaseAttribution.status == "qualified",
        )
        .first()
    )
    if not other_qual and referral.status == "qualified":
        referral.status = "pending"
        referral.qualified_at = None

    # Recompute milestones and reverse any reward whose milestone is no longer >= required_purchases
    milestones = recompute_milestones_for_referrer(db, referral.referrer_id)
    for m in milestones:
        if m.status == "reward_selected" and m.completed_purchases < m.required_purchases:
            choice = db.query(ReferralRewardChoice).filter(ReferralRewardChoice.milestone_id == m.id).first()
            if choice and choice.status == "issued":
                choice.status = "reversed"
            earning = db.query(ReferralEarning).filter(ReferralEarning.milestone_id == m.id).first()
            if earning and earning.status in ("pending", "available"):
                earning.status = "reversed"
                earning.reversed_at = now
                db.add(
                    WalletTransaction(
                        user_id=referral.referrer_id,
                        transaction_type="REFUND_REVERSAL",
                        amount=earning.amount,
                        currency=earning.currency,
                        reference_type="referral_milestone",
                        reference_id=m.id,
                        status="completed",
                        description=f"Reversal due to {reason} on Milestone #{m.milestone_number}",
                    )
                )
            ent = db.query(DiscountEntitlement).filter(DiscountEntitlement.milestone_id == m.id).first()
            if ent and ent.status in ("active", "reserved"):
                ent.status = "revoked"
                ent.revoked_at = now
            m.status = "in_progress"
            m.completed_at = None

    db.commit()
    return True


def get_student_referral_dashboard(db: Session, user_id: str, frontend_url: str) -> Dict[str, Any]:
    """Assemble full student Refer & Earn dashboard data strictly from DB."""
    cfg = get_or_create_program_settings(db)
    code_row = get_or_create_referral_code(db, user_id)
    _expire_stale_entitlements(db, user_id)

    referrals = (
        db.query(Referral)
        .filter(Referral.referrer_id == user_id)
        .order_by(Referral.created_at.desc())
        .all()
    )
    referred_ids = [r.referred_user_id for r in referrals]
    users_by_id = {}
    if referred_ids:
        for u in db.query(User).filter(User.id.in_(referred_ids)).all():
            users_by_id[u.id] = u

    qual_count = (
        db.query(func.count(ReferralPurchaseAttribution.id))
        .join(Referral, Referral.id == ReferralPurchaseAttribution.referral_id)
        .filter(
            Referral.referrer_id == user_id,
            ReferralPurchaseAttribution.status == "qualified",
        )
        .scalar()
        or 0
    )

    milestones = recompute_milestones_for_referrer(db, user_id)
    db.commit()

    choices_by_m = {
        c.milestone_id: c
        for c in db.query(ReferralRewardChoice).filter(ReferralRewardChoice.user_id == user_id).all()
    }
    entitlements = (
        db.query(DiscountEntitlement)
        .filter(DiscountEntitlement.user_id == user_id)
        .order_by(DiscountEntitlement.issued_at.desc())
        .all()
    )
    earnings = (
        db.query(ReferralEarning)
        .filter(ReferralEarning.user_id == user_id)
        .order_by(ReferralEarning.created_at.desc())
        .all()
    )

    def _mask_name(full_name: Optional[str]) -> str:
        parts = (full_name or "Student").strip().split()
        if len(parts) <= 1:
            return parts[0] if parts else "Student"
        return f"{parts[0]} {parts[-1][0].upper()}."

    history_items = [
        {
            "id": r.id,
            "referred_user_name": _mask_name(users_by_id[r.referred_user_id].full_name)
            if r.referred_user_id in users_by_id
            else "Student",
            "status": r.status,
            "created_at": r.created_at.isoformat() if r.created_at else None,
            "qualified_at": r.qualified_at.isoformat() if r.qualified_at else None,
        }
        for r in referrals
    ]

    milestone_items = [
        {
            "id": m.id,
            "milestone_number": m.milestone_number,
            "required_purchases": m.required_purchases,
            "completed_purchases": m.completed_purchases,
            "status": m.status,
            "completed_at": m.completed_at.isoformat() if m.completed_at else None,
            "selected_reward": choices_by_m[m.id].selected_reward if m.id in choices_by_m else None,
            "reward_value": float(_to_decimal(choices_by_m[m.id].reward_value)) if m.id in choices_by_m else None,
        }
        for m in milestones
    ]

    entitlement_items = [
        {
            "id": e.id,
            "source_type": e.source_type,
            "discount_type": e.discount_type,
            "discount_value": float(_to_decimal(e.discount_value)),
            "max_discount": float(_to_decimal(e.max_discount)) if e.max_discount is not None else None,
            "status": e.status,
            "issued_at": e.issued_at.isoformat() if e.issued_at else None,
            "expires_at": e.expires_at.isoformat() if e.expires_at else None,
            "redeemed_at": e.redeemed_at.isoformat() if e.redeemed_at else None,
        }
        for e in entitlements
    ]

    earning_items = [
        {
            "id": er.id,
            "milestone_id": er.milestone_id,
            "amount": float(_to_decimal(er.amount)),
            "currency": er.currency,
            "status": er.status,
            "created_at": er.created_at.isoformat() if er.created_at else None,
            "available_at": er.available_at.isoformat() if er.available_at else None,
            "paid_at": er.paid_at.isoformat() if er.paid_at else None,
        }
        for er in earnings
    ]

    base_url = (frontend_url or "http://localhost:3000").rstrip("/")
    return {
        "programme_enabled": bool(cfg.programme_enabled),
        "referral_code": code_row.code,
        "referral_link": f"{base_url}/signup?ref={code_row.code}",
        "total_referrals": len(referrals),
        "successful_purchases": int(qual_count),
        "pending_referrals": sum(1 for r in referrals if r.status == "pending"),
        "completed_milestones": sum(1 for m in milestones if m.status in ("completed", "reward_selected")),
        "available_reward_choices": sum(1 for m in milestones if m.status == "completed"),
        "purchases_per_milestone": int(cfg.purchases_per_milestone),
        "cash_reward_amount": float(_to_decimal(cfg.cash_reward_amount)),
        "referrer_discount_percent": float(_to_decimal(cfg.referrer_discount_percent)),
        "new_student_discount_percent": float(_to_decimal(cfg.new_student_discount_percent)),
        "discount_validity_days": int(cfg.discount_validity_days),
        "milestones": milestone_items,
        "discount_entitlements": entitlement_items,
        "earnings": earning_items,
        "history": history_items,
    }
