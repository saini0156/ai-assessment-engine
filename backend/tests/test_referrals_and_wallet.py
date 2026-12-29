import hashlib
import hmac
import json
import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal

from app.config import settings
from app.models.referral import (
    DiscountEntitlement,
    Referral,
    ReferralCode,
    ReferralMilestone,
    ReferralPurchaseAttribution,
)
from app.models.subscription import UserSubscription
from app.models.user import User
from app.services.auth_service import create_access_token, hash_password


def _mk_user(db, role: str = "student"):
    u = User(
        id=str(uuid.uuid4()),
        full_name=f"Ref {role.title()} {uuid.uuid4().hex[:4]}",
        email=f"ref_{role}_{uuid.uuid4().hex[:8]}@example.com",
        hashed_password=hash_password("StrongPass123!"),
        role=role,
        is_active=True,
    )
    db.add(u)
    db.commit()
    db.refresh(u)
    tok = create_access_token({"sub": u.id, "email": u.email, "role": u.role})
    return u, {"Authorization": f"Bearer {tok}"}


def _sign_rzp_checkout(order_id: str, payment_id: str, secret: str) -> str:
    payload = f"{order_id}|{payment_id}".encode("utf-8")
    return hmac.new(secret.encode("utf-8"), payload, hashlib.sha256).hexdigest()


def _sign_rzp_webhook(raw_body: bytes, secret: str) -> str:
    return hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()


def test_referral_code_validation_self_referral_and_existing_user_guards(client, db):
    referrer, ref_headers = _mk_user(db, "student")
    _, other_headers = _mk_user(db, "student")

    code_res = client.get("/api/v1/referrals/code", headers=ref_headers)
    assert code_res.status_code == 200
    code = code_res.json()["code"]
    assert code.startswith("KPNX")

    # Valid code accepted
    val_ok = client.post("/api/v1/referrals/validate", json={"code": code})
    assert val_ok.status_code == 200
    assert val_ok.json()["valid"] is True

    # Invalid code rejected
    assert client.post("/api/v1/referrals/validate", json={"code": "INVALID999"}).status_code == 404

    # Disabled code rejected
    row = db.query(ReferralCode).filter(ReferralCode.code == code).first()
    row.is_active = False
    db.commit()
    assert client.post("/api/v1/referrals/validate", json={"code": code}).status_code == 404
    row.is_active = True
    db.commit()

    # Self-referral blocked
    assert client.post("/api/v1/referrals/apply", headers=ref_headers, json={"code": code}).status_code == 400

    # Existing user with prior active purchase blocked
    existing_buyer, buyer_headers = _mk_user(db, "student")
    db.add(
        UserSubscription(
            id=str(uuid.uuid4()),
            user_id=existing_buyer.id,
            plan_id="1_subject_monthly",
            plan_name="Starter Pack",
            subject_limit=999,
            pdf_limit=5,
            podcast_limit=5,
            billing_cycle="monthly",
            amount_inr=50,
            status="active",
            payment_provider="razorpay",
        )
    )
    db.commit()
    assert client.post("/api/v1/referrals/apply", headers=buyer_headers, json={"code": code}).status_code == 400

    # Fresh user apply succeeds once, duplicate apply blocked (409)
    assert client.post("/api/v1/referrals/apply", headers=other_headers, json={"code": code}).status_code == 200
    assert client.post("/api/v1/referrals/apply", headers=other_headers, json={"code": code}).status_code == 409


def test_signup_with_referral_applies_configurable_discount_and_razorpay_milestones(client, db, monkeypatch):
    monkeypatch.setattr(settings, "RAZORPAY_KEY_SECRET", "test_rzp_secret_ref")
    monkeypatch.setattr(settings, "RAZORPAY_WEBHOOK_SECRET", "test_rzp_wh_ref")

    referrer, ref_headers = _mk_user(db, "student")
    _, admin_headers = _mk_user(db, "admin")

    # Admin configures custom 15% new-student discount
    upd = client.patch(
        "/api/v1/admin/referrals/settings",
        headers=admin_headers,
        json={"new_student_discount_percent": 15, "purchases_per_milestone": 3, "cash_reward_amount": 50},
    )
    assert upd.status_code == 200
    assert upd.json()["new_student_discount_percent"] == 15.0

    ref_code = client.get("/api/v1/referrals/code", headers=ref_headers).json()["code"]

    # Register 3 new students via /auth/signup with referral_code
    student_tokens = []
    for idx in range(3):
        email = f"new_ref_{idx}_{uuid.uuid4().hex[:6]}@example.com"
        s_res = client.post(
            "/api/v1/auth/signup",
            json={
                "full_name": f"New Student {idx}",
                "email": email,
                "password": "StrongPass123!",
                "referral_code": ref_code,
            },
        )
        assert s_res.status_code == 201
        student_tokens.append(s_res.json()["access_token"])

    # Student 0 checks checkout preview & creates discounted checkout (₹50 - 15% = ₹42.50 -> 4250 paise)
    s0_headers = {"Authorization": f"Bearer {student_tokens[0]}"}
    prev = client.get("/api/v1/referrals/checkout-preview?plan_id=1_subject_monthly", headers=s0_headers)
    assert prev.status_code == 200
    assert prev.json()["discount_amount_inr"] == 7.5
    assert prev.json()["final_amount_paise"] == 4250

    for idx, tok in enumerate(student_tokens):
        sh = {"Authorization": f"Bearer {tok}"}
        co = client.post("/api/v1/subscriptions/checkout", headers=sh, json={"plan_id": "1_subject_monthly"})
        assert co.status_code == 200
        co_data = co.json()
        assert co_data["amount_paise"] == 4250
        order_id = co_data["order_id"]
        pay_id = f"pay_test_{idx}_{uuid.uuid4().hex[:8]}"

        # Invalid signature rejected
        bad_v = client.post(
            "/api/v1/subscriptions/verify",
            headers=sh,
            json={"order_id": order_id, "payment_id": pay_id, "signature": "bad_sig"},
        )
        assert bad_v.status_code == 400

        # Valid signature activates & attributes purchase
        sig = _sign_rzp_checkout(order_id, pay_id, "test_rzp_secret_ref")
        ok_v = client.post(
            "/api/v1/subscriptions/verify",
            headers=sh,
            json={"order_id": order_id, "payment_id": pay_id, "signature": sig},
        )
        assert ok_v.status_code == 200

        # Verify milestone progression after each purchase
        ms = client.get("/api/v1/referrals/milestones", headers=ref_headers).json()
        assert ms["successful_purchases"] == idx + 1

    # Milestone 1 is now completed (3/3)
    dash = client.get("/api/v1/referrals/me", headers=ref_headers).json()
    assert dash["completed_milestones"] == 1
    assert dash["available_reward_choices"] == 1
    m1 = next(m for m in dash["milestones"] if m["milestone_number"] == 1)
    assert m1["status"] == "completed"

    # Other user cannot choose referrer's milestone (403)
    assert (
        client.post(
            f"/api/v1/referrals/milestones/{m1['id']}/choose",
            headers={"Authorization": f"Bearer {student_tokens[0]}"},
            json={"selected_reward": "CASH"},
        ).status_code
        == 403
    )

    # Referrer chooses CASH (₹50)
    choose_res = client.post(
        f"/api/v1/referrals/milestones/{m1['id']}/choose",
        headers=ref_headers,
        json={"selected_reward": "CASH"},
    )
    assert choose_res.status_code == 200
    assert choose_res.json()["selected_reward"] == "CASH"
    assert choose_res.json()["reward_value"] == 50.0

    # Duplicate/changed selection rejected (409)
    assert (
        client.post(
            f"/api/v1/referrals/milestones/{m1['id']}/choose",
            headers=ref_headers,
            json={"selected_reward": "DISCOUNT"},
        ).status_code
        == 409
    )

    # Wallet reflects ₹50 available balance
    wallet = client.get("/api/v1/wallet", headers=ref_headers).json()
    assert wallet["available_balance"] == 50.0

    # Payout validation: below minimum / insufficient balance rejected; valid request succeeds; duplicate blocked
    assert (
        client.post(
            "/api/v1/wallet/payout-requests",
            headers=ref_headers,
            json={"amount": 10, "payout_method": "upi", "payout_destination": "student@upi"},
        ).status_code
        == 400
    )
    assert (
        client.post(
            "/api/v1/wallet/payout-requests",
            headers=ref_headers,
            json={"amount": 100, "payout_method": "upi", "payout_destination": "student@upi"},
        ).status_code
        == 400
    )
    p_ok = client.post(
        "/api/v1/wallet/payout-requests",
        headers=ref_headers,
        json={"amount": 50, "payout_method": "upi", "payout_destination": "student@upi", "idempotency_key": "idem_1"},
    )
    assert p_ok.status_code == 200
    payout_id = p_ok.json()["id"]

    # Duplicate active payout blocked (409)
    assert (
        client.post(
            "/api/v1/wallet/payout-requests",
            headers=ref_headers,
            json={"amount": 50, "payout_method": "upi", "payout_destination": "student@upi"},
        ).status_code
        == 409
    )

    # Admin marks payout completed -> total_withdrawn == 50, available_balance == 0
    done_p = client.patch(
        f"/api/v1/admin/wallet/payouts/{payout_id}",
        headers=admin_headers,
        json={"status": "completed", "payout_reference": "UTR123456"},
    )
    assert done_p.status_code == 200
    w_after = client.get("/api/v1/wallet", headers=ref_headers).json()
    assert w_after["available_balance"] == 0.0
    assert w_after["total_withdrawn"] == 50.0


def test_webhook_idempotency_uncaptured_payment_and_refund_reversal(client, db, monkeypatch):
    monkeypatch.setattr(settings, "RAZORPAY_KEY_SECRET", "test_rzp_secret_wh")
    monkeypatch.setattr(settings, "RAZORPAY_WEBHOOK_SECRET", "test_rzp_wh_secret")

    referrer, ref_headers = _mk_user(db, "student")
    ref_code = client.get("/api/v1/referrals/code", headers=ref_headers).json()["code"]

    # Create 3 referred students + pending orders
    orders = []
    for i in range(3):
        u, uh = _mk_user(db, "student")
        assert client.post("/api/v1/referrals/apply", headers=uh, json={"code": ref_code}).status_code == 200
        co = client.post("/api/v1/subscriptions/checkout", headers=uh, json={"plan_id": "2_subjects_monthly"}).json()
        orders.append((co["order_id"], f"pay_wh_{i}_{uuid.uuid4().hex[:6]}"))

    # Authorized-but-uncaptured payment must NOT qualify
    auth_only_body = json.dumps({
        "id": "evt_auth_only_1",
        "event": "payment.captured",
        "payload": {"payment": {"entity": {"id": orders[0][1], "order_id": orders[0][0], "amount": 7200, "currency": "INR", "status": "authorized"}}},
    }).encode("utf-8")
    r_auth = client.post(
        "/api/v1/subscriptions/webhook",
        content=auth_only_body,
        headers={"X-Razorpay-Signature": _sign_rzp_webhook(auth_only_body, "test_rzp_wh_secret")},
    )
    assert r_auth.status_code == 200
    assert r_auth.json()["status"] == "ignored"

    # Capture all 3 orders via webhook
    for idx, (oid, pid) in enumerate(orders):
        cap_body = json.dumps({
            "id": f"evt_cap_{idx}",
            "event": "payment.captured",
            "payload": {"payment": {"entity": {"id": pid, "order_id": oid, "amount": 7200, "currency": "INR", "status": "captured"}}},
        }).encode("utf-8")
        headers = {"X-Razorpay-Signature": _sign_rzp_webhook(cap_body, "test_rzp_wh_secret")}
        r1 = client.post("/api/v1/subscriptions/webhook", content=cap_body, headers=headers)
        assert r1.status_code == 200
        assert r1.json()["status"] == "activated"

        # Duplicate webhook ignored safely
        r2 = client.post("/api/v1/subscriptions/webhook", content=cap_body, headers=headers)
        assert r2.status_code == 200
        assert r2.json()["status"] == "duplicate_ignored"

    # Milestone 1 completed -> choose DISCOUNT (20%, 30 days)
    dash = client.get("/api/v1/referrals/me", headers=ref_headers).json()
    m1 = next(m for m in dash["milestones"] if m["milestone_number"] == 1)
    assert m1["status"] == "completed"
    disc_res = client.post(
        f"/api/v1/referrals/milestones/{m1['id']}/choose",
        headers=ref_headers,
        json={"selected_reward": "DISCOUNT"},
    )
    assert disc_res.status_code == 200
    ent_id = disc_res.json()["discount_entitlement_id"]

    # Refund on order 0 reverses attribution, drops progress to 2/3, and revokes unredeemed discount
    refund_body = json.dumps({
        "id": "evt_refund_0",
        "event": "payment.refunded",
        "payload": {"payment": {"entity": {"id": orders[0][1], "order_id": orders[0][0]}}},
    }).encode("utf-8")
    r_ref = client.post(
        "/api/v1/subscriptions/webhook",
        content=refund_body,
        headers={"X-Razorpay-Signature": _sign_rzp_webhook(refund_body, "test_rzp_wh_secret")},
    )
    assert r_ref.status_code == 200
    assert r_ref.json()["status"] == "reversed"

    ms_after = client.get("/api/v1/referrals/milestones", headers=ref_headers).json()
    assert ms_after["successful_purchases"] == 2
    ent_row = db.query(DiscountEntitlement).filter(DiscountEntitlement.id == ent_id).first()
    assert ent_row.status == "revoked"


def test_expired_discount_rejected_on_checkout(client, db):
    u, uh = _mk_user(db, "student")
    ent = DiscountEntitlement(
        id=str(uuid.uuid4()),
        user_id=u.id,
        source_type="referrer_milestone",
        discount_type="PERCENT",
        discount_value=Decimal("20.00"),
        status="active",
        expires_at=datetime.now(timezone.utc) - timedelta(days=1),
    )
    db.add(ent)
    db.commit()

    res = client.post(
        "/api/v1/subscriptions/checkout",
        headers=uh,
        json={"plan_id": "1_subject_monthly", "discount_entitlement_id": ent.id},
    )
    assert res.status_code == 400


def test_repeatable_milestones_and_rejected_payout_reversal(client, db, monkeypatch):
    monkeypatch.setattr(settings, "RAZORPAY_KEY_SECRET", "test_rzp_secret_rep")

    referrer, ref_headers = _mk_user(db, "student")
    _, admin_headers = _mk_user(db, "admin")
    ref_code = client.get("/api/v1/referrals/code", headers=ref_headers).json()["code"]

    # 9 qualifying purchases -> Milestones 1, 2, 3 complete
    for i in range(9):
        u, uh = _mk_user(db, "student")
        assert client.post("/api/v1/referrals/apply", headers=uh, json={"code": ref_code}).status_code == 200
        co = client.post("/api/v1/subscriptions/checkout", headers=uh, json={"plan_id": "1_subject_monthly"}).json()
        oid = co["order_id"]
        pid = f"pay_rep_{i}_{uuid.uuid4().hex[:6]}"
        sig = _sign_rzp_checkout(oid, pid, "test_rzp_secret_rep")
        assert (
            client.post(
                "/api/v1/subscriptions/verify",
                headers=uh,
                json={"order_id": oid, "payment_id": pid, "signature": sig},
            ).status_code
            == 200
        )

    dash = client.get("/api/v1/referrals/me", headers=ref_headers).json()
    assert dash["successful_purchases"] == 9
    assert dash["completed_milestones"] == 3
    assert dash["available_reward_choices"] == 3

    m1 = next(m for m in dash["milestones"] if m["milestone_number"] == 1)
    assert (
        client.post(
            f"/api/v1/referrals/milestones/{m1['id']}/choose",
            headers=ref_headers,
            json={"selected_reward": "CASH"},
        ).status_code
        == 200
    )

    p_res = client.post(
        "/api/v1/wallet/payout-requests",
        headers=ref_headers,
        json={"amount": 50, "payout_method": "bank", "payout_destination": "123456789012"},
    )
    assert p_res.status_code == 200
    pid = p_res.json()["id"]
    assert client.get("/api/v1/wallet", headers=ref_headers).json()["available_balance"] == 0.0

    # Admin rejects payout -> ₹50 returns to available_balance
    rej = client.patch(
        f"/api/v1/admin/wallet/payouts/{pid}",
        headers=admin_headers,
        json={"status": "rejected", "failure_reason": "Invalid IFSC"},
    )
    assert rej.status_code == 200
    assert client.get("/api/v1/wallet", headers=ref_headers).json()["available_balance"] == 50.0


def test_discount_single_use_cannot_be_redeemed_twice(client, db, monkeypatch):
    monkeypatch.setattr(settings, "RAZORPAY_KEY_SECRET", "test_rzp_secret_once")
    u, uh = _mk_user(db, "student")
    ent = DiscountEntitlement(
        id=str(uuid.uuid4()),
        user_id=u.id,
        source_type="referrer_milestone",
        discount_type="PERCENT",
        discount_value=Decimal("20.00"),
        status="active",
        expires_at=datetime.now(timezone.utc) + timedelta(days=30),
    )
    db.add(ent)
    db.commit()

    co1 = client.post(
        "/api/v1/subscriptions/checkout",
        headers=uh,
        json={"plan_id": "1_subject_monthly", "discount_entitlement_id": ent.id},
    )
    assert co1.status_code == 200
    assert co1.json()["amount_paise"] == 4000
    oid = co1.json()["order_id"]
    pid = f"pay_once_{uuid.uuid4().hex[:6]}"
    sig = _sign_rzp_checkout(oid, pid, "test_rzp_secret_once")
    assert (
        client.post(
            "/api/v1/subscriptions/verify",
            headers=uh,
            json={"order_id": oid, "payment_id": pid, "signature": sig},
        ).status_code
        == 200
    )

    # Second checkout with same entitlement is rejected (409)
    co2 = client.post(
        "/api/v1/subscriptions/checkout",
        headers=uh,
        json={"plan_id": "1_subject_monthly", "discount_entitlement_id": ent.id},
    )
    assert co2.status_code == 409

