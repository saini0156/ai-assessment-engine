import hashlib
import hmac
import logging
import uuid
from typing import List

import httpx
from fastapi import APIRouter, Depends, HTTPException, status

from app.config import settings
from app.models.schemas import (
    AdminGrantSubscriptionRequest,
    SubscriptionCheckoutRequest,
    SubscriptionCheckoutResponse,
    SubscriptionPlanItem,
    SubscriptionVerifyRequest,
    UserEntitlementsResponse,
)
from app.models.user import User
from app.services.auth_service import get_current_admin, get_current_user
from app.services.subscription_plans import SUBSCRIPTION_PLANS, get_plan_by_id

logger = logging.getLogger(__name__)

try:
    from app.services.db_service import db_service
except ImportError:
    db_service = None

router = APIRouter(prefix="/subscriptions", tags=["Subscriptions"])


@router.get("/plans", response_model=List[SubscriptionPlanItem])
def list_subscription_plans():
    """Return available Subject & Pro subscription plans with pricing and unlocked Pro perks."""
    return [SubscriptionPlanItem(**p) for p in SUBSCRIPTION_PLANS]


@router.get("/me", response_model=UserEntitlementsResponse)
def get_my_subscription_entitlements(
    current_user: User = Depends(get_current_user),
):
    """Return live Pro status, PDF upload limits, Podcast limits, and unlocked features."""
    if not db_service:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database service unavailable.",
        )
    ent = db_service.get_user_entitlements(current_user.id)
    return UserEntitlementsResponse(**ent)


@router.post("/checkout", response_model=SubscriptionCheckoutResponse)
def create_subscription_checkout(
    request: SubscriptionCheckoutRequest,
    current_user: User = Depends(get_current_user),
):
    """
    Create a subscription checkout order for a selected plan.
    Uses Razorpay Orders API when keys are configured; otherwise issues a local pending order
    ready for UPI / Admin verification.
    """
    if not db_service:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database service unavailable.",
        )

    plan = get_plan_by_id(request.plan_id)
    if not plan:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Subscription plan '{request.plan_id}' not found.",
        )

    amount_inr = int(plan["amount_inr"])
    amount_paise = amount_inr * 100
    rzp_key = getattr(settings, "RAZORPAY_KEY_ID", "") or ""
    rzp_secret = getattr(settings, "RAZORPAY_KEY_SECRET", "") or ""

    order_id = f"order_local_{uuid.uuid4().hex[:14]}"
    checkout_mode = "manual_upi_or_admin"
    provider = "upi_manual"

    if rzp_key and rzp_secret:
        try:
            resp = httpx.post(
                "https://api.razorpay.com/v1/orders",
                auth=(rzp_key, rzp_secret),
                json={
                    "amount": amount_paise,
                    "currency": "INR",
                    "receipt": f"kp_{current_user.id[:8]}_{uuid.uuid4().hex[:6]}",
                    "notes": {
                        "user_id": current_user.id,
                        "plan_id": plan["plan_id"],
                    },
                },
                timeout=15.0,
            )
            if 200 <= resp.status_code < 300:
                order_id = resp.json().get("id") or order_id
                checkout_mode = "razorpay"
                provider = "razorpay"
            else:
                logger.warning("Razorpay order creation failed (%s): %s", resp.status_code, resp.text[:250])
                raise HTTPException(
                    status_code=status.HTTP_502_BAD_GATEWAY,
                    detail="Payment gateway unavailable. Please try again shortly.",
                )
        except HTTPException:
            raise
        except Exception as exc:
            logger.warning("Razorpay checkout error: %s", exc)
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Failed to initialize payment checkout.",
            )

    created = db_service.create_pending_subscription(
        user_id=current_user.id,
        plan=plan,
        order_id=order_id,
        payment_provider=provider,
    )
    if not created:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Could not create subscription checkout record.",
        )

    return SubscriptionCheckoutResponse(
        subscription_id=created["id"],
        order_id=order_id,
        plan_id=plan["plan_id"],
        plan_name=plan["name"],
        amount_inr=amount_inr,
        amount_paise=amount_paise,
        checkout_mode=checkout_mode,
        razorpay_key_id=rzp_key if checkout_mode == "razorpay" else None,
    )


@router.post("/verify", response_model=UserEntitlementsResponse)
def verify_subscription_payment(
    request: SubscriptionVerifyRequest,
    current_user: User = Depends(get_current_user),
):
    """
    Verify Razorpay HMAC-SHA256 payment signature and immediately unlock Pro PDFs,
    AI Podcasts, and all Pro features for the user.
    """
    if not db_service:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database service unavailable.",
        )

    rzp_secret = getattr(settings, "RAZORPAY_KEY_SECRET", "") or ""
    if not rzp_secret:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Online payment gateway is not configured yet. Ask Admin to activate your plan after UPI payment.",
        )

    signed_payload = f"{request.order_id.strip()}|{request.payment_id.strip()}".encode("utf-8")
    expected_sig = hmac.new(rzp_secret.encode("utf-8"), signed_payload, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected_sig, request.signature.strip()):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid payment signature.",
        )

    sub_row = db_service.get_subscription_by_order(request.order_id.strip())
    if not sub_row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Order not found.")
    if sub_row["user_id"] != current_user.id and current_user.role != "admin":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not authorized for this order.")
    plan = get_plan_by_id(sub_row["plan_id"]) or {"duration_days": 30}

    activated = db_service.activate_subscription_by_order(
        order_id=request.order_id.strip(),
        payment_id=request.payment_id.strip(),
        duration_days=int(plan["duration_days"]),
    )
    if not activated:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Order could not be activated.")

    return UserEntitlementsResponse(**db_service.get_user_entitlements(activated["user_id"]))


@router.post("/admin/grant", response_model=UserEntitlementsResponse)
def admin_grant_subscription(
    request: AdminGrantSubscriptionRequest,
    current_admin: User = Depends(get_current_admin),
):
    """Admin Only: Activate a subscription plan for a student (e.g. after UPI/bank verification)."""
    if not db_service:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database service unavailable.",
        )

    plan = get_plan_by_id(request.plan_id)
    if not plan:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Subscription plan '{request.plan_id}' not found.",
        )

    target_user_id = (request.user_id or "").strip() or None
    if not target_user_id and request.email:
        target_user_id = db_service.find_user_id_by_email(request.email)

    if not target_user_id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Provide a valid 'user_id' or registered 'email'.",
        )

    granted = db_service.grant_subscription_to_user(
        user_id=target_user_id,
        plan=plan,
        provider="admin_grant",
        note=request.note,
    )
    if not granted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Target user not found.",
        )

    return UserEntitlementsResponse(**db_service.get_user_entitlements(target_user_id))
