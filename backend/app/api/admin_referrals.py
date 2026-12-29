import json
from datetime import datetime, timezone
from decimal import Decimal
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.audit_log import AuditAction, AuditLog
from app.models.referral import (
    DiscountEntitlement,
    PayoutRequest,
    Referral,
    ReferralEarning,
    ReferralMilestone,
    ReferralPurchaseAttribution,
    ReferralRewardChoice,
    WalletTransaction,
)
from app.models.user import User
from app.services.auth_service import get_current_admin, get_trusted_client_ip
from app.services.referral_service import (
    get_or_create_program_settings,
    serialize_program_settings,
)
from app.services.wallet_service import update_payout_status

router = APIRouter(prefix="/admin", tags=["Admin Referrals & Wallet"])


class ReferralSettingsUpdateRequest(BaseModel):
    programme_enabled: Optional[bool] = None
    new_student_discount_percent: Optional[Decimal] = Field(default=None, ge=0, le=100)
    purchases_per_milestone: Optional[int] = Field(default=None, ge=1, le=50)
    cash_reward_amount: Optional[Decimal] = Field(default=None, ge=0, le=10000)
    referrer_discount_percent: Optional[Decimal] = Field(default=None, ge=0, le=100)
    discount_validity_days: Optional[int] = Field(default=None, ge=1, le=365)
    discount_stacking_enabled: Optional[bool] = None
    minimum_purchase_amount: Optional[Decimal] = Field(default=None, ge=0, le=100000)
    maximum_discount_amount: Optional[Decimal] = Field(default=None, ge=0, le=100000)
    minimum_withdrawal_amount: Optional[Decimal] = Field(default=None, ge=1, le=100000)
    refund_review_period_days: Optional[int] = Field(default=None, ge=0, le=90)
    eligible_package_ids: Optional[List[str]] = None
    eligible_purchase_types: Optional[List[str]] = None


class ReviewReferralRequest(BaseModel):
    action: str = Field(..., description="'approve' or 'reject'")
    reason: Optional[str] = Field(default=None, max_length=300)


class UpdatePayoutStatusRequest(BaseModel):
    status: str = Field(..., description="approved, processing, completed, failed, rejected")
    payout_reference: Optional[str] = Field(default=None, max_length=160)
    failure_reason: Optional[str] = Field(default=None, max_length=300)


def _audit(db: Session, admin: User, action: str, target_id: str, old_val: str, new_val: str, request: Request) -> None:
    try:
        db.add(
            AuditLog(
                actor_id=admin.id,
                action=action,
                target_id=target_id,
                old_value=old_val,
                new_value=new_val,
                ip_address=get_trusted_client_ip(request),
                user_agent=request.headers.get("user-agent"),
            )
        )
        db.commit()
    except Exception:
        db.rollback()


@router.get("/referrals")
def admin_referrals_overview(
    limit: int = Query(default=100, ge=1, le=500),
    current_admin: User = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    total_referrals = int(db.query(func.count(Referral.id)).scalar() or 0)
    qualified_referrals = int(db.query(func.count(Referral.id)).filter(Referral.status == "qualified").scalar() or 0)
    successful_purchases = int(
        db.query(func.count(ReferralPurchaseAttribution.id))
        .filter(ReferralPurchaseAttribution.status == "qualified")
        .scalar()
        or 0
    )
    completed_milestones = int(
        db.query(func.count(ReferralMilestone.id))
        .filter(ReferralMilestone.status.in_(["completed", "reward_selected"]))
        .scalar()
        or 0
    )
    cash_rewards_issued = int(
        db.query(func.count(ReferralRewardChoice.id))
        .filter(ReferralRewardChoice.selected_reward == "CASH", ReferralRewardChoice.status == "issued")
        .scalar()
        or 0
    )
    discount_rewards_issued = int(
        db.query(func.count(ReferralRewardChoice.id))
        .filter(ReferralRewardChoice.selected_reward == "DISCOUNT", ReferralRewardChoice.status == "issued")
        .scalar()
        or 0
    )

    outstanding_liability = float(
        db.query(func.coalesce(func.sum(ReferralEarning.amount), 0))
        .filter(ReferralEarning.status.in_(["pending", "available"]))
        .scalar()
        or 0
    )
    total_payouts = float(
        db.query(func.coalesce(func.sum(PayoutRequest.amount), 0))
        .filter(PayoutRequest.status == "completed")
        .scalar()
        or 0
    )
    failed_payouts = int(
        db.query(func.count(PayoutRequest.id))
        .filter(PayoutRequest.status.in_(["failed", "rejected"]))
        .scalar()
        or 0
    )

    referrals = db.query(Referral).order_by(Referral.created_at.desc()).limit(limit).all()
    user_ids = {r.referrer_id for r in referrals} | {r.referred_user_id for r in referrals}
    users_map = {u.id: u for u in db.query(User).filter(User.id.in_(list(user_ids))).all()} if user_ids else {}

    conversion_rate = round((qualified_referrals / total_referrals) * 100.0, 2) if total_referrals > 0 else 0.0

    # Simple fraud signal: referrers with unusually high rejected/reversed attributions
    reversed_count = int(
        db.query(func.count(ReferralPurchaseAttribution.id))
        .filter(ReferralPurchaseAttribution.status == "reversed")
        .scalar()
        or 0
    )

    return {
        "metrics": {
            "total_referred_students": total_referrals,
            "qualified_referrals": qualified_referrals,
            "successful_purchases": successful_purchases,
            "conversion_rate_pct": conversion_rate,
            "completed_milestones": completed_milestones,
            "cash_rewards_issued": cash_rewards_issued,
            "discount_rewards_issued": discount_rewards_issued,
            "outstanding_wallet_liability_inr": outstanding_liability,
            "total_payouts_inr": total_payouts,
            "failed_payouts": failed_payouts,
            "reversed_attributions": reversed_count,
        },
        "referrals": [
            {
                "id": r.id,
                "referrer_id": r.referrer_id,
                "referrer_email": users_map[r.referrer_id].email if r.referrer_id in users_map else None,
                "referred_user_id": r.referred_user_id,
                "referred_email": users_map[r.referred_user_id].email if r.referred_user_id in users_map else None,
                "status": r.status,
                "rejection_reason": r.rejection_reason,
                "created_at": r.created_at.isoformat() if r.created_at else None,
                "qualified_at": r.qualified_at.isoformat() if r.qualified_at else None,
            }
            for r in referrals
        ],
    }


@router.get("/referrals/settings")
def admin_get_referral_settings(
    current_admin: User = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    return serialize_program_settings(get_or_create_program_settings(db))


@router.patch("/referrals/settings")
def admin_update_referral_settings(
    payload: ReferralSettingsUpdateRequest,
    request: Request,
    current_admin: User = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    cfg = get_or_create_program_settings(db)
    old_snapshot = json.dumps(serialize_program_settings(cfg))
    updates = payload.model_dump(exclude_unset=True)
    if "eligible_package_ids" in updates:
        cfg.eligible_package_ids_json = json.dumps(updates.pop("eligible_package_ids") or [])
    if "eligible_purchase_types" in updates:
        cfg.eligible_purchase_types_json = json.dumps(updates.pop("eligible_purchase_types") or ["subscription"])
    for k, v in updates.items():
        setattr(cfg, k, v)
    db.commit()
    db.refresh(cfg)
    new_data = serialize_program_settings(cfg)
    _audit(db, current_admin, AuditAction.REFERRAL_SETTINGS_CHANGE, "1", old_snapshot, json.dumps(new_data), request)
    return new_data


@router.get("/referrals/rewards")
def admin_list_referral_rewards(
    limit: int = Query(default=100, ge=1, le=500),
    current_admin: User = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    choices = db.query(ReferralRewardChoice).order_by(ReferralRewardChoice.selected_at.desc()).limit(limit).all()
    user_ids = {c.user_id for c in choices}
    users_map = {u.id: u for u in db.query(User).filter(User.id.in_(list(user_ids))).all()} if user_ids else {}
    return {
        "rewards": [
            {
                "id": c.id,
                "milestone_id": c.milestone_id,
                "user_id": c.user_id,
                "user_email": users_map[c.user_id].email if c.user_id in users_map else None,
                "selected_reward": c.selected_reward,
                "reward_value": float(c.reward_value),
                "status": c.status,
                "selected_at": c.selected_at.isoformat() if c.selected_at else None,
            }
            for c in choices
        ]
    }


@router.post("/referrals/{referral_id}/review")
def admin_review_referral(
    referral_id: str,
    payload: ReviewReferralRequest,
    request: Request,
    current_admin: User = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    ref = db.query(Referral).filter(Referral.id == referral_id).first()
    if not ref:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Referral not found.")
    action = payload.action.strip().lower()
    if action not in {"approve", "reject"}:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="action must be 'approve' or 'reject'.")

    old_status = ref.status
    now = datetime.now(timezone.utc)
    if action == "reject":
        ref.status = "rejected"
        ref.rejected_at = now
        ref.rejection_reason = (payload.reason or "Rejected by admin").strip()[:300]
        # Revoke any unused new-student entitlement
        db.query(DiscountEntitlement).filter(
            DiscountEntitlement.referral_id == ref.id,
            DiscountEntitlement.status.in_(["active", "reserved"]),
        ).update({DiscountEntitlement.status: "revoked", DiscountEntitlement.revoked_at: now}, synchronize_session=False)
    else:
        ref.status = "pending" if ref.qualified_at is None else "qualified"
        ref.rejected_at = None
        ref.rejection_reason = None

    db.commit()
    _audit(db, current_admin, AuditAction.REFERRAL_REVIEW, ref.id, old_status, ref.status, request)
    return {"id": ref.id, "status": ref.status, "rejection_reason": ref.rejection_reason}


@router.get("/wallet/payouts")
def admin_list_payouts(
    limit: int = Query(default=100, ge=1, le=500),
    current_admin: User = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    rows = db.query(PayoutRequest).order_by(PayoutRequest.requested_at.desc()).limit(limit).all()
    user_ids = {r.user_id for r in rows}
    users_map = {u.id: u for u in db.query(User).filter(User.id.in_(list(user_ids))).all()} if user_ids else {}
    return {
        "payouts": [
            {
                "id": p.id,
                "user_id": p.user_id,
                "user_email": users_map[p.user_id].email if p.user_id in users_map else None,
                "user_name": users_map[p.user_id].full_name if p.user_id in users_map else None,
                "amount": float(p.amount),
                "payout_method": p.payout_method,
                "payout_destination_masked": p.payout_destination_masked,
                "payout_reference": p.payout_reference,
                "status": p.status,
                "requested_at": p.requested_at.isoformat() if p.requested_at else None,
                "approved_at": p.approved_at.isoformat() if p.approved_at else None,
                "completed_at": p.completed_at.isoformat() if p.completed_at else None,
                "failure_reason": p.failure_reason,
            }
            for p in rows
        ]
    }


@router.patch("/wallet/payouts/{payout_id}")
def admin_update_payout(
    payout_id: str,
    payload: UpdatePayoutStatusRequest,
    request: Request,
    current_admin: User = Depends(get_current_admin),
    db: Session = Depends(get_db),
):
    payout = update_payout_status(
        db,
        payout_id,
        payload.status,
        payout_reference=payload.payout_reference,
        failure_reason=payload.failure_reason,
    )
    _audit(db, current_admin, AuditAction.PAYOUT_UPDATE, payout.id, "", payout.status, request)
    return {
        "id": payout.id,
        "status": payout.status,
        "payout_reference": payout.payout_reference,
        "completed_at": payout.completed_at.isoformat() if payout.completed_at else None,
        "failure_reason": payout.failure_reason,
    }
