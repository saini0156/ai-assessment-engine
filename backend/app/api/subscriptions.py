import hashlib
import hmac
import logging
import uuid
from typing import List

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, status

from app.config import settings
from app.models.schemas import (
    AdminGrantSubscriptionRequest,
    AdminPaymentItem,
    AdminPlanUpdateRequest,
    SubscriptionCheckoutRequest,
    SubscriptionCheckoutResponse,
    SubscriptionPlanItem,
    SubscriptionVerifyRequest,
    UserEntitlementsResponse,
)
from app.models.user import User
from app.services.auth_service import get_current_admin, get_current_user, get_trusted_client_ip
from app.services.rate_limiter import SlidingWindowRateLimiter
from app.services.subscription_plans import SUBSCRIPTION_PLANS, get_plan_by_id

logger = logging.getLogger(__name__)

try:
    from app.services.db_service import db_service
except ImportError:
    db_service = None

router = APIRouter(prefix="/subscriptions", tags=["Subscriptions"])
subscription_rate_limiter = SlidingWindowRateLimiter(namespace="subscriptions", window_seconds=60.0)


@router.get("/plans", response_model=List[SubscriptionPlanItem])
def list_subscription_plans():
    """Return available subscription plans with live pricing and unlocked Pro perks."""
    if db_service:
        return [SubscriptionPlanItem(**p) for p in db_service.get_subscription_plans(include_inactive=False)]
    return [SubscriptionPlanItem(**p) for p in SUBSCRIPTION_PLANS]


@router.get("/admin/plans", response_model=List[SubscriptionPlanItem])
def admin_list_subscription_plans(
    current_admin: User = Depends(get_current_admin),
):
    """Admin Only: List all subscription packages (including disabled plans) for editing."""
    if not db_service:
        return [SubscriptionPlanItem(**p) for p in SUBSCRIPTION_PLANS]
    return [SubscriptionPlanItem(**p) for p in db_service.get_subscription_plans(include_inactive=True)]


@router.patch("/admin/plans/{plan_id}", response_model=SubscriptionPlanItem)
def admin_update_subscription_plan(
    plan_id: str,
    payload: AdminPlanUpdateRequest,
    current_admin: User = Depends(get_current_admin),
):
    """Admin Only: Update price, PDF limit, podcast limit, name, or visibility of any package."""
    if not db_service:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database service unavailable.",
        )
    updates = payload.model_dump(exclude_unset=True)
    if not updates:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Provide at least one field to update.",
        )
    updated = db_service.update_subscription_plan(plan_id, updates)
    if not updated:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Subscription plan '{plan_id}' not found.",
        )
    return SubscriptionPlanItem(**updated)


@router.get("/admin/payments", response_model=List[AdminPaymentItem])
def admin_list_subscription_payments(
    limit: int = 100,
    current_admin: User = Depends(get_current_admin),
):
    """Admin Only: View all student subscription payments, Razorpay payment IDs, and active statuses."""
    if not db_service:
        return []
    safe_limit = min(max(1, limit), 500)
    return [AdminPaymentItem(**row) for row in db_service.list_admin_payments(limit=safe_limit)]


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
    http_request: Request,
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

    subscription_rate_limiter.check(
        f"checkout:{current_user.id}:{get_trusted_client_ip(http_request)}",
        10,
        "Too many checkout requests. Please wait a minute and try again.",
    )

    plan = db_service.get_subscription_plan(request.plan_id)
    if not plan:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Subscription plan '{request.plan_id}' not found.",
        )

    orig_amount_inr = int(plan["amount_inr"])
    from app.services.db_service import SessionLocal as _get_db_session
    db_sess = _get_db_session()
    try:
        from decimal import Decimal
        from app.services.referral_service import calculate_discounted_checkout

        final_inr, discount_inr, amount_paise, selected_ent = calculate_discounted_checkout(
            db_sess,
            user_id=current_user.id,
            plan_id=plan["plan_id"],
            original_amount_inr=Decimal(orig_amount_inr),
            apply_discount=bool(getattr(request, "apply_referral_discount", True)),
            requested_entitlement_id=getattr(request, "discount_entitlement_id", None),
        )
        amount_inr = max(1, int(round(amount_paise / 100.0)))
        applied_ent_id = selected_ent.id if selected_ent else None
    finally:
        db_sess.close()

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
                        "discount_entitlement_id": applied_ent_id or "",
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
        original_amount_inr=orig_amount_inr,
        discount_amount_inr=discount_inr,
        final_amount_paise=amount_paise,
        discount_entitlement_id=applied_ent_id,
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
        original_amount_inr=float(orig_amount_inr),
        discount_amount_inr=float(discount_inr),
        applied_discount_entitlement_id=applied_ent_id,
        checkout_mode=checkout_mode,
        razorpay_key_id=rzp_key if checkout_mode == "razorpay" else None,
    )


@router.post("/verify", response_model=UserEntitlementsResponse)
def verify_subscription_payment(
    request: SubscriptionVerifyRequest,
    http_request: Request,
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

    subscription_rate_limiter.check(
        f"verify:{current_user.id}:{get_trusted_client_ip(http_request)}",
        10,
        "Too many payment verification attempts. Please wait a minute and try again.",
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
    if sub_row.get("status") not in ("pending", "active"):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This order can no longer be verified.")
    plan = db_service.get_subscription_plan(sub_row["plan_id"], include_inactive=True) or get_plan_by_id(sub_row["plan_id"]) or {"duration_days": 30}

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

    plan = db_service.get_subscription_plan(request.plan_id, include_inactive=True) or get_plan_by_id(request.plan_id)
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


@router.post("/webhook")
async def razorpay_subscription_webhook(request: Request):
    """
    Razorpay Server-to-Server Webhook (payment.captured / order.paid):
    Automatically activates the user's subscription even if they close the browser right after paying.
    """
    if not db_service:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Database unavailable.")

    webhook_secret = getattr(settings, "RAZORPAY_WEBHOOK_SECRET", "") or ""
    if not webhook_secret:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Webhook secret not configured.")

    raw_body = await request.body()
    sig = (request.headers.get("X-Razorpay-Signature") or "").strip()
    expected = hmac.new(webhook_secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
    if not sig or not hmac.compare_digest(expected, sig):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid webhook signature.")

    try:
        event_data = await request.json()
    except Exception:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid JSON payload.")

    event_name = str(event_data.get("event") or "").strip()
    event_id = (
        (request.headers.get("X-Razorpay-Event-Id") or "").strip()
        or str(event_data.get("id") or "").strip()
        or hashlib.sha256(raw_body).hexdigest()
    )

    from datetime import datetime, timezone
    from app.models.referral import PaymentWebhookEvent
    from app.services.referral_service import handle_payment_refund_or_chargeback

    from app.services.db_service import SessionLocal as _get_db_session
    db_evt = _get_db_session()
    evt_row = None
    try:
        existing_evt = (
            db_evt.query(PaymentWebhookEvent)
            .filter(
                PaymentWebhookEvent.provider == "razorpay",
                PaymentWebhookEvent.provider_event_id == event_id,
            )
            .first()
        )
        if existing_evt and existing_evt.processing_status in ("processed", "ignored"):
            return {"status": "duplicate_ignored", "event": event_name, "event_id": event_id}

        if existing_evt is None:
            evt_row = PaymentWebhookEvent(
                provider="razorpay",
                provider_event_id=event_id,
                event_type=event_name or "unknown",
                payload_json=raw_body.decode("utf-8", errors="replace"),
                processing_status="received",
            )
            db_evt.add(evt_row)
            db_evt.commit()
            db_evt.refresh(evt_row)
        else:
            evt_row = existing_evt
    except Exception:
        db_evt.rollback()
        return {"status": "duplicate_ignored", "event": event_name, "event_id": event_id}
    finally:
        db_evt.close()

    def _finish_event(proc_status: str, err_msg: str | None = None) -> None:
        if not evt_row:
            return
        from app.services.db_service import SessionLocal as _get_db_session
        db_u = _get_db_session()
        try:
            row = db_u.query(PaymentWebhookEvent).filter(PaymentWebhookEvent.id == evt_row.id).first()
            if row:
                row.processing_status = proc_status
                row.processed_at = datetime.now(timezone.utc)
                if err_msg:
                    row.error_message = err_msg[:500]
                db_u.commit()
        finally:
            db_u.close()

    pay_entity = (((event_data.get("payload") or {}).get("payment") or {}).get("entity") or {})
    order_entity = (((event_data.get("payload") or {}).get("order") or {}).get("entity") or {})
    refund_entity = (((event_data.get("payload") or {}).get("refund") or {}).get("entity") or {})
    dispute_entity = (((event_data.get("payload") or {}).get("dispute") or {}).get("entity") or {})

    if event_name in {"payment.refunded", "refund.processed", "payment.dispute.created", "payment.dispute.lost"}:
        ref_payment_id = str(
            pay_entity.get("id")
            or refund_entity.get("payment_id")
            or dispute_entity.get("payment_id")
            or ""
        ).strip() or None
        ref_order_id = str(pay_entity.get("order_id") or order_entity.get("id") or "").strip() or None
        from app.services.db_service import SessionLocal as _get_db_session
        db_rev = _get_db_session()
        try:
            reversed_any = handle_payment_refund_or_chargeback(
                db_rev,
                payment_id=ref_payment_id,
                order_id=ref_order_id,
                reason=event_name,
            )
            _finish_event("processed")
            return {"status": "reversed" if reversed_any else "ignored", "event": event_name}
        except Exception as exc:
            db_rev.rollback()
            _finish_event("failed", str(exc))
            raise
        finally:
            db_rev.close()

    if event_name not in {"payment.captured", "order.paid"}:
        _finish_event("ignored")
        return {"status": "ignored", "event": event_name}

    # Never treat authorized-but-uncaptured payments as qualifying purchases
    pay_status = str(pay_entity.get("status") or "").strip().lower()
    if event_name == "payment.captured" and pay_status and pay_status != "captured":
        _finish_event("ignored")
        return {"status": "ignored", "reason": f"payment_status_{pay_status}"}

    order_id = str(pay_entity.get("order_id") or order_entity.get("id") or "").strip()
    payment_id = str(pay_entity.get("id") or "").strip()

    if not order_id or not payment_id:
        _finish_event("ignored")
        return {"status": "ignored", "reason": "missing_order_or_payment_id"}

    if str(pay_entity.get("currency") or "INR").upper() != "INR":
        _finish_event("ignored")
        return {"status": "ignored", "reason": "invalid_currency"}

    sub_row = db_service.get_subscription_by_order(order_id)
    if not sub_row:
        _finish_event("ignored")
        return {"status": "ignored", "reason": "order_not_found"}

    expected_paise = int(
        sub_row.get("final_amount_paise")
        if sub_row.get("final_amount_paise") is not None
        else max(0, int(sub_row.get("amount_inr") or 0)) * 100
    )
    paid_amount = pay_entity.get("amount")
    if expected_paise > 0 and (paid_amount is None or int(paid_amount) < expected_paise):
        logger.warning(
            "Ignored Razorpay webhook underpayment for order %s: expected>=%s got=%s",
            order_id,
            expected_paise,
            paid_amount,
        )
        _finish_event("ignored", "amount_mismatch")
        return {"status": "ignored", "reason": "amount_mismatch"}

    if sub_row.get("status") == "active":
        _finish_event("processed")
        return {"status": "already_active", "order_id": order_id}
    if sub_row.get("status") != "pending":
        _finish_event("ignored")
        return {"status": "ignored", "reason": f"invalid_state_{sub_row.get('status')}"}

    plan = db_service.get_subscription_plan(sub_row["plan_id"], include_inactive=True) or get_plan_by_id(sub_row["plan_id"]) or {"duration_days": 30}
    activated = db_service.activate_subscription_by_order(
        order_id=order_id,
        payment_id=payment_id,
        duration_days=int(plan["duration_days"]),
    )
    _finish_event("processed" if activated else "failed")
    return {"status": "activated" if activated else "failed", "order_id": order_id}
