from decimal import Decimal
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_db
from app.models.user import User
from app.services.auth_service import get_current_user, get_optional_current_user, get_trusted_client_ip
from app.services.db_service import db_service
from app.services.rate_limiter import SlidingWindowRateLimiter
from app.services.referral_service import (
    apply_referral_for_user,
    calculate_discounted_checkout,
    choose_milestone_reward,
    get_or_create_referral_code,
    get_student_referral_dashboard,
    validate_referral_code,
)

router = APIRouter(prefix="/referrals", tags=["Refer & Earn"])
referral_rate_limiter = SlidingWindowRateLimiter(namespace="referrals", window_seconds=60.0)


class ValidateReferralRequest(BaseModel):
    code: str = Field(..., min_length=2, max_length=32)


class ApplyReferralRequest(BaseModel):
    code: str = Field(..., min_length=2, max_length=32)


class ChooseRewardRequest(BaseModel):
    selected_reward: str = Field(..., description="CASH or DISCOUNT")


@router.get("/me")
def get_my_referral_dashboard(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Return full student Refer & Earn dashboard (code, link, milestones, entitlements, history)."""
    return get_student_referral_dashboard(db, current_user.id, settings.FRONTEND_URL)


@router.get("/code")
def get_my_referral_code(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Get or generate the authenticated student's unique referral code and share link."""
    code_row = get_or_create_referral_code(db, current_user.id)
    base_url = (settings.FRONTEND_URL or "http://localhost:3000").rstrip("/")
    return {
        "code": code_row.code,
        "is_active": code_row.is_active,
        "referral_link": f"{base_url}/signup?ref={code_row.code}",
    }


@router.post("/validate")
def validate_code_endpoint(
    payload: ValidateReferralRequest,
    request: Request,
    current_user: Optional[User] = Depends(get_optional_current_user),
    db: Session = Depends(get_db),
):
    """Validate a referral code and return configured new-student discount percentage."""
    client_ip = get_trusted_client_ip(request)
    referral_rate_limiter.check(
        f"validate:{client_ip}",
        20,
        "Too many referral validation attempts. Please wait a minute.",
    )
    code_row, cfg = validate_referral_code(
        db,
        payload.code,
        requester_user_id=current_user.id if current_user else None,
    )
    return {
        "valid": True,
        "code": code_row.code,
        "new_student_discount_percent": float(cfg.new_student_discount_percent),
        "discount_validity_days": int(cfg.discount_validity_days),
    }


@router.post("/apply")
def apply_code_endpoint(
    payload: ApplyReferralRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Attribute a referral code to the authenticated student if eligible."""
    referral_rate_limiter.check(
        f"apply:{current_user.id}:{get_trusted_client_ip(request)}",
        10,
        "Too many referral apply attempts. Please wait a minute.",
    )
    referral = apply_referral_for_user(db, current_user.id, payload.code, is_new_user=False)
    return {
        "status": "applied",
        "referral_id": referral.id,
        "referral_status": referral.status,
    }


@router.get("/history")
def get_referral_history(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    data = get_student_referral_dashboard(db, current_user.id, settings.FRONTEND_URL)
    return {"history": data["history"]}


@router.get("/milestones")
def get_referral_milestones(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    data = get_student_referral_dashboard(db, current_user.id, settings.FRONTEND_URL)
    return {
        "successful_purchases": data["successful_purchases"],
        "purchases_per_milestone": data["purchases_per_milestone"],
        "milestones": data["milestones"],
    }


@router.get("/rewards")
def get_referral_rewards(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    data = get_student_referral_dashboard(db, current_user.id, settings.FRONTEND_URL)
    return {
        "cash_reward_amount": data["cash_reward_amount"],
        "referrer_discount_percent": data["referrer_discount_percent"],
        "discount_validity_days": data["discount_validity_days"],
        "milestones": data["milestones"],
        "discount_entitlements": data["discount_entitlements"],
        "earnings": data["earnings"],
    }


@router.post("/milestones/{milestone_id}/choose")
def choose_reward_endpoint(
    milestone_id: str,
    payload: ChooseRewardRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Permanently choose CASH (₹50) or DISCOUNT (20%) for a completed milestone."""
    referral_rate_limiter.check(
        f"choose:{current_user.id}:{get_trusted_client_ip(request)}",
        15,
        "Too many reward selection attempts. Please wait a minute.",
    )
    return choose_milestone_reward(db, current_user.id, milestone_id, payload.selected_reward)


@router.get("/checkout-preview")
def preview_checkout_discount(
    plan_id: str = Query(..., min_length=2, max_length=64),
    discount_entitlement_id: Optional[str] = Query(default=None, max_length=36),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Authoritative backend preview of eligible referral/milestone discount for a plan."""
    if not db_service:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Database unavailable.")
    plan = db_service.get_subscription_plan(plan_id)
    if not plan:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Plan '{plan_id}' not found.")

    orig = Decimal(str(plan["amount_inr"]))
    final_inr, disc_inr, final_paise, ent = calculate_discounted_checkout(
        db,
        user_id=current_user.id,
        plan_id=plan_id,
        original_amount_inr=orig,
        apply_discount=True,
        requested_entitlement_id=discount_entitlement_id,
    )
    return {
        "plan_id": plan_id,
        "original_amount_inr": float(orig),
        "discount_amount_inr": float(disc_inr),
        "final_amount_inr": float(final_inr),
        "final_amount_paise": final_paise,
        "has_discount": ent is not None and disc_inr > Decimal("0.00"),
        "entitlement": (
            {
                "id": ent.id,
                "source_type": ent.source_type,
                "discount_value": float(ent.discount_value),
                "expires_at": ent.expires_at.isoformat() if ent.expires_at else None,
            }
            if ent
            else None
        ),
    }
