import base64
import hashlib
import hmac
import logging
import secrets
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from typing import Any, Dict, List, Optional

from fastapi import HTTPException, status
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.config import settings
from app.models.referral import PayoutRequest, ReferralEarning, WalletTransaction
from app.services.referral_service import get_or_create_program_settings

logger = logging.getLogger(__name__)

_TWO_PLACES = Decimal("0.01")


def _to_decimal(val: Any, default: str = "0.00") -> Decimal:
    if val is None:
        return Decimal(default)
    if isinstance(val, Decimal):
        return val.quantize(_TWO_PLACES, rounding=ROUND_HALF_UP)
    return Decimal(str(val)).quantize(_TWO_PLACES, rounding=ROUND_HALF_UP)


def _derive_key() -> bytes:
    return hashlib.sha256(f"kpnexora-payout:{settings.JWT_SECRET_KEY}".encode("utf-8")).digest()


def encrypt_payout_destination(plaintext: str) -> str:
    """Encrypt sensitive UPI/bank destination using keyed SHA-256 stream + HMAC tag."""
    key = _derive_key()
    nonce = secrets.token_bytes(16)
    data = plaintext.strip().encode("utf-8")
    stream = bytearray()
    counter = 0
    while len(stream) < len(data):
        block = hashlib.sha256(key + nonce + counter.to_bytes(4, "big")).digest()
        stream.extend(block)
        counter += 1
    cipher = bytes(a ^ b for a, b in zip(data, stream[: len(data)]))
    mac = hmac.new(key, nonce + cipher, hashlib.sha256).digest()
    return base64.urlsafe_b64encode(nonce + mac + cipher).decode("ascii")


def mask_payout_destination(method: str, raw: str) -> str:
    clean = (raw or "").strip()
    if method == "upi" and "@" in clean:
        handle, domain = clean.split("@", 1)
        prefix = handle[:2] if len(handle) >= 2 else handle[:1]
        return f"{prefix}***@{domain}"
    if len(clean) <= 4:
        return "****"
    return f"{'*' * max(4, len(clean) - 4)}{clean[-4:]}"


def get_wallet_summary(db: Session, user_id: str) -> Dict[str, Any]:
    """Compute authoritative wallet balances strictly from wallet_transactions & payout_requests."""
    txs = (
        db.query(WalletTransaction)
        .filter(WalletTransaction.user_id == user_id)
        .order_by(WalletTransaction.created_at.desc())
        .all()
    )

    credits_completed = Decimal("0.00")
    credits_pending = Decimal("0.00")
    debits_completed_or_pending = Decimal("0.00")
    reversals = Decimal("0.00")
    total_withdrawn = Decimal("0.00")

    for tx in txs:
        amt = _to_decimal(tx.amount)
        if tx.transaction_type == "CASH_REWARD_CREDIT":
            if tx.status == "completed":
                credits_completed += amt
            elif tx.status == "pending":
                credits_pending += amt
        elif tx.transaction_type == "ADMIN_ADJUSTMENT":
            if tx.status == "completed":
                credits_completed += amt
        elif tx.transaction_type == "WITHDRAWAL_DEBIT":
            if tx.status in ("pending", "completed"):
                debits_completed_or_pending += amt
            if tx.status == "completed":
                total_withdrawn += amt
        elif tx.transaction_type == "REFUND_REVERSAL":
            if tx.status == "completed":
                reversals += amt

    available = max(Decimal("0.00"), credits_completed - debits_completed_or_pending - reversals).quantize(
        _TWO_PLACES, rounding=ROUND_HALF_UP
    )
    pending = max(Decimal("0.00"), credits_pending).quantize(_TWO_PLACES, rounding=ROUND_HALF_UP)
    total_earned = max(Decimal("0.00"), credits_completed + credits_pending - reversals).quantize(
        _TWO_PLACES, rounding=ROUND_HALF_UP
    )

    cfg = get_or_create_program_settings(db)

    return {
        "currency": "INR",
        "available_balance": float(available),
        "pending_balance": float(pending),
        "total_earned": float(total_earned),
        "total_withdrawn": float(total_withdrawn.quantize(_TWO_PLACES, rounding=ROUND_HALF_UP)),
        "minimum_withdrawal_amount": float(_to_decimal(cfg.minimum_withdrawal_amount)),
        "transactions": [
            {
                "id": t.id,
                "transaction_type": t.transaction_type,
                "amount": float(_to_decimal(t.amount)),
                "currency": t.currency,
                "reference_type": t.reference_type,
                "reference_id": t.reference_id,
                "status": t.status,
                "description": t.description,
                "created_at": t.created_at.isoformat() if t.created_at else None,
            }
            for t in txs[:100]
        ],
    }


def create_payout_request(
    db: Session,
    user_id: str,
    amount: Decimal,
    payout_method: str,
    payout_destination: str,
    idempotency_key: Optional[str] = None,
) -> PayoutRequest:
    """Atomically reserve available wallet balance and create a withdrawal request."""
    method = (payout_method or "").strip().lower()
    if method not in {"upi", "bank"}:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="payout_method must be 'upi' or 'bank'.",
        )
    dest = (payout_destination or "").strip()
    if len(dest) < 5 or len(dest) > 120:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Provide a valid UPI ID or bank account reference.",
        )

    if idempotency_key:
        existing = (
            db.query(PayoutRequest)
            .filter(PayoutRequest.idempotency_key == idempotency_key.strip())
            .first()
        )
        if existing:
            if existing.user_id != user_id:
                raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid idempotency key.")
            return existing

    # Prevent concurrent duplicate pending payouts if user already has an active request
    active_req = (
        db.query(PayoutRequest)
        .filter(
            PayoutRequest.user_id == user_id,
            PayoutRequest.status.in_(["requested", "approved", "processing"]),
        )
        .first()
    )
    if active_req:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="You already have a pending withdrawal request in progress.",
        )

    req_amt = _to_decimal(amount)
    cfg = get_or_create_program_settings(db)
    min_w = _to_decimal(cfg.minimum_withdrawal_amount)
    if req_amt < min_w:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Minimum withdrawal amount is ₹{min_w}.",
        )

    summary = get_wallet_summary(db, user_id)
    available = _to_decimal(summary["available_balance"])
    if req_amt > available:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Insufficient available wallet balance (available: ₹{available}).",
        )

    masked = mask_payout_destination(method, dest)
    encrypted = encrypt_payout_destination(dest)

    payout = PayoutRequest(
        user_id=user_id,
        amount=req_amt,
        payout_method=method,
        payout_destination_masked=masked,
        payout_destination_encrypted=encrypted,
        idempotency_key=idempotency_key.strip() if idempotency_key else None,
        status="requested",
    )
    db.add(payout)
    db.flush()

    debit_tx = WalletTransaction(
        user_id=user_id,
        transaction_type="WITHDRAWAL_DEBIT",
        amount=req_amt,
        currency="INR",
        reference_type="payout_request",
        reference_id=payout.id,
        status="pending",
        description=f"Withdrawal request ({method.upper()} {masked})",
    )
    db.add(debit_tx)
    db.commit()
    db.refresh(payout)
    return payout


_ALLOWED_PAYOUT_TRANSITIONS = {
    "requested": {"approved", "processing", "completed", "rejected"},
    "approved": {"processing", "completed", "failed", "rejected"},
    "processing": {"completed", "failed"},
    "completed": set(),
    "failed": set(),
    "rejected": set(),
}


def update_payout_status(
    db: Session,
    payout_id: str,
    new_status: str,
    *,
    payout_reference: Optional[str] = None,
    failure_reason: Optional[str] = None,
) -> PayoutRequest:
    """Admin-controlled payout workflow state machine with ledger reconciliation."""
    payout = db.query(PayoutRequest).filter(PayoutRequest.id == payout_id).first()
    if not payout:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Payout request not found.")

    target = (new_status or "").strip().lower()
    allowed = _ALLOWED_PAYOUT_TRANSITIONS.get(payout.status, set())
    if target not in allowed:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Cannot transition payout from '{payout.status}' to '{target}'.",
        )

    now = datetime.now(timezone.utc)
    payout.status = target
    if payout_reference:
        payout.payout_reference = payout_reference.strip()[:160]
    if failure_reason:
        payout.failure_reason = failure_reason.strip()[:300]

    if target == "approved" and payout.approved_at is None:
        payout.approved_at = now
    elif target == "completed":
        if payout.approved_at is None:
            payout.approved_at = now
        payout.completed_at = now
        db.query(WalletTransaction).filter(
            WalletTransaction.reference_type == "payout_request",
            WalletTransaction.reference_id == payout.id,
            WalletTransaction.transaction_type == "WITHDRAWAL_DEBIT",
        ).update({WalletTransaction.status: "completed"}, synchronize_session=False)
        # Mark available earnings as paid up to payout amount
        avail_earnings = (
            db.query(ReferralEarning)
            .filter(
                ReferralEarning.user_id == payout.user_id,
                ReferralEarning.status == "available",
            )
            .order_by(ReferralEarning.created_at.asc())
            .all()
        )
        rem = _to_decimal(payout.amount)
        for er in avail_earnings:
            if rem <= Decimal("0.00"):
                break
            er_amt = _to_decimal(er.amount)
            if er_amt <= rem:
                er.status = "paid"
                er.paid_at = now
                rem -= er_amt
    elif target in ("failed", "rejected"):
        db.query(WalletTransaction).filter(
            WalletTransaction.reference_type == "payout_request",
            WalletTransaction.reference_id == payout.id,
            WalletTransaction.transaction_type == "WITHDRAWAL_DEBIT",
        ).update({WalletTransaction.status: "reversed"}, synchronize_session=False)

    db.commit()
    db.refresh(payout)
    return payout
