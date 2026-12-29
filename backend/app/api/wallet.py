from decimal import Decimal
from typing import Optional
from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.referral import PayoutRequest
from app.models.user import User
from app.services.auth_service import get_current_user, get_trusted_client_ip
from app.services.rate_limiter import SlidingWindowRateLimiter
from app.services.wallet_service import create_payout_request, get_wallet_summary

router = APIRouter(prefix="/wallet", tags=["Wallet & Payouts"])
wallet_rate_limiter = SlidingWindowRateLimiter(namespace="wallet", window_seconds=60.0)


class CreatePayoutRequestPayload(BaseModel):
    amount: Decimal = Field(..., gt=0, le=100000)
    payout_method: str = Field(..., description="'upi' or 'bank'")
    payout_destination: str = Field(..., min_length=5, max_length=120)
    idempotency_key: Optional[str] = Field(default=None, max_length=64)


def _serialize_payout(p: PayoutRequest) -> dict:
    return {
        "id": p.id,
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


@router.get("")
def get_my_wallet(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Return authoritative wallet balances and transaction history."""
    return get_wallet_summary(db, current_user.id)


@router.get("/payout-requests")
def list_my_payout_requests(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rows = (
        db.query(PayoutRequest)
        .filter(PayoutRequest.user_id == current_user.id)
        .order_by(PayoutRequest.requested_at.desc())
        .all()
    )
    return {"payout_requests": [_serialize_payout(r) for r in rows]}


@router.post("/payout-requests")
def request_withdrawal(
    payload: CreatePayoutRequestPayload,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Create a withdrawal request after validating balance and minimum withdrawal rules."""
    wallet_rate_limiter.check(
        f"payout:{current_user.id}:{get_trusted_client_ip(request)}",
        5,
        "Too many withdrawal requests. Please wait a minute and try again.",
    )
    payout = create_payout_request(
        db,
        user_id=current_user.id,
        amount=payload.amount,
        payout_method=payload.payout_method,
        payout_destination=payload.payout_destination,
        idempotency_key=payload.idempotency_key,
    )
    return _serialize_payout(payout)
