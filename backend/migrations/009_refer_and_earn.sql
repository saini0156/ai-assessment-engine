-- Migration 009: KP Nexora Refer & Earn System
-- Safe to run multiple times (idempotent) on Supabase PostgreSQL.

ALTER TABLE user_subscriptions
    ADD COLUMN IF NOT EXISTS original_amount_inr NUMERIC(10, 2);

ALTER TABLE user_subscriptions
    ADD COLUMN IF NOT EXISTS discount_amount_inr NUMERIC(10, 2) NOT NULL DEFAULT 0.00;

ALTER TABLE user_subscriptions
    ADD COLUMN IF NOT EXISTS final_amount_paise INTEGER;

ALTER TABLE user_subscriptions
    ADD COLUMN IF NOT EXISTS discount_entitlement_id VARCHAR(36);

CREATE TABLE IF NOT EXISTS referral_codes (
    id VARCHAR(36) PRIMARY KEY,
    user_id VARCHAR(36) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    code VARCHAR(32) NOT NULL UNIQUE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ix_referral_codes_user_id ON referral_codes (user_id);
CREATE INDEX IF NOT EXISTS ix_referral_codes_code ON referral_codes (code);

CREATE TABLE IF NOT EXISTS referrals (
    id VARCHAR(36) PRIMARY KEY,
    referrer_id VARCHAR(36) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    referred_user_id VARCHAR(36) NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    referral_code_id VARCHAR(36) NOT NULL REFERENCES referral_codes(id) ON DELETE RESTRICT,
    status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'qualified', 'rejected')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    qualified_at TIMESTAMPTZ,
    rejected_at TIMESTAMPTZ,
    rejection_reason VARCHAR(300),
    CONSTRAINT ck_referrals_no_self_referral CHECK (referrer_id <> referred_user_id)
);
CREATE INDEX IF NOT EXISTS ix_referrals_referrer_id ON referrals (referrer_id);
CREATE INDEX IF NOT EXISTS ix_referrals_status ON referrals (status);

CREATE TABLE IF NOT EXISTS referral_purchase_attributions (
    id VARCHAR(36) PRIMARY KEY,
    referral_id VARCHAR(36) NOT NULL REFERENCES referrals(id) ON DELETE CASCADE,
    referred_user_id VARCHAR(36) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    purchase_id VARCHAR(36) NOT NULL UNIQUE REFERENCES user_subscriptions(id) ON DELETE CASCADE,
    payment_id VARCHAR(120) UNIQUE,
    purchase_amount NUMERIC(10, 2) NOT NULL DEFAULT 0.00 CHECK (purchase_amount >= 0),
    currency VARCHAR(10) NOT NULL DEFAULT 'INR',
    status VARCHAR(20) NOT NULL DEFAULT 'qualified' CHECK (status IN ('pending', 'qualified', 'reversed')),
    qualified_at TIMESTAMPTZ,
    reversed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ix_ref_purchase_attr_referral_id ON referral_purchase_attributions (referral_id);
CREATE INDEX IF NOT EXISTS ix_ref_purchase_attr_status ON referral_purchase_attributions (status);

CREATE TABLE IF NOT EXISTS referral_milestones (
    id VARCHAR(36) PRIMARY KEY,
    user_id VARCHAR(36) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    milestone_number INTEGER NOT NULL CHECK (milestone_number >= 1),
    required_purchases INTEGER NOT NULL DEFAULT 3 CHECK (required_purchases >= 1),
    completed_purchases INTEGER NOT NULL DEFAULT 0,
    status VARCHAR(24) NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'completed', 'reward_selected')),
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_ref_milestone_user_number UNIQUE (user_id, milestone_number)
);
CREATE INDEX IF NOT EXISTS ix_referral_milestones_user_id ON referral_milestones (user_id);

CREATE TABLE IF NOT EXISTS referral_reward_choices (
    id VARCHAR(36) PRIMARY KEY,
    milestone_id VARCHAR(36) NOT NULL UNIQUE REFERENCES referral_milestones(id) ON DELETE CASCADE,
    user_id VARCHAR(36) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    selected_reward VARCHAR(20) NOT NULL CHECK (selected_reward IN ('CASH', 'DISCOUNT')),
    reward_value NUMERIC(10, 2) NOT NULL,
    selected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    status VARCHAR(20) NOT NULL DEFAULT 'issued' CHECK (status IN ('issued', 'reversed')),
    issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ix_referral_reward_choices_user_id ON referral_reward_choices (user_id);

CREATE TABLE IF NOT EXISTS referral_earnings (
    id VARCHAR(36) PRIMARY KEY,
    user_id VARCHAR(36) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    milestone_id VARCHAR(36) NOT NULL UNIQUE REFERENCES referral_milestones(id) ON DELETE CASCADE,
    amount NUMERIC(10, 2) NOT NULL DEFAULT 50.00 CHECK (amount >= 0),
    currency VARCHAR(10) NOT NULL DEFAULT 'INR',
    status VARCHAR(20) NOT NULL DEFAULT 'available' CHECK (status IN ('pending', 'available', 'paid', 'reversed')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    available_at TIMESTAMPTZ,
    paid_at TIMESTAMPTZ,
    reversed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS ix_referral_earnings_user_id ON referral_earnings (user_id);

CREATE TABLE IF NOT EXISTS discount_entitlements (
    id VARCHAR(36) PRIMARY KEY,
    user_id VARCHAR(36) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    referral_id VARCHAR(36) REFERENCES referrals(id) ON DELETE SET NULL,
    milestone_id VARCHAR(36) UNIQUE REFERENCES referral_milestones(id) ON DELETE SET NULL,
    source_type VARCHAR(30) NOT NULL DEFAULT 'referrer_milestone' CHECK (source_type IN ('new_student', 'referrer_milestone')),
    discount_type VARCHAR(20) NOT NULL DEFAULT 'PERCENT' CHECK (discount_type IN ('PERCENT')),
    discount_value NUMERIC(5, 2) NOT NULL DEFAULT 20.00 CHECK (discount_value > 0 AND discount_value <= 100),
    max_discount NUMERIC(10, 2),
    status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'reserved', 'redeemed', 'expired', 'revoked')),
    reserved_order_id VARCHAR(120),
    issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ,
    reserved_at TIMESTAMPTZ,
    redeemed_at TIMESTAMPTZ,
    revoked_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS ix_discount_entitlements_user_id ON discount_entitlements (user_id);
CREATE INDEX IF NOT EXISTS ix_discount_entitlements_status ON discount_entitlements (status);

CREATE TABLE IF NOT EXISTS wallet_transactions (
    id VARCHAR(36) PRIMARY KEY,
    user_id VARCHAR(36) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    transaction_type VARCHAR(32) NOT NULL CHECK (transaction_type IN ('CASH_REWARD_CREDIT', 'WITHDRAWAL_DEBIT', 'REFUND_REVERSAL', 'ADMIN_ADJUSTMENT')),
    amount NUMERIC(10, 2) NOT NULL,
    currency VARCHAR(10) NOT NULL DEFAULT 'INR',
    reference_type VARCHAR(40),
    reference_id VARCHAR(64),
    status VARCHAR(20) NOT NULL DEFAULT 'completed' CHECK (status IN ('pending', 'completed', 'reversed')),
    description VARCHAR(300),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ix_wallet_transactions_user_id ON wallet_transactions (user_id);

CREATE TABLE IF NOT EXISTS payout_requests (
    id VARCHAR(36) PRIMARY KEY,
    user_id VARCHAR(36) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    amount NUMERIC(10, 2) NOT NULL CHECK (amount > 0),
    payout_method VARCHAR(20) NOT NULL DEFAULT 'upi' CHECK (payout_method IN ('upi', 'bank')),
    payout_destination_masked VARCHAR(120) NOT NULL,
    payout_destination_encrypted TEXT NOT NULL,
    payout_reference VARCHAR(160),
    idempotency_key VARCHAR(64) UNIQUE,
    status VARCHAR(20) NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'approved', 'processing', 'completed', 'failed', 'rejected')),
    requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    approved_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    failure_reason VARCHAR(300)
);
CREATE INDEX IF NOT EXISTS ix_payout_requests_user_id ON payout_requests (user_id);
CREATE INDEX IF NOT EXISTS ix_payout_requests_status ON payout_requests (status);

CREATE TABLE IF NOT EXISTS referral_program_settings (
    id INTEGER PRIMARY KEY DEFAULT 1,
    programme_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    new_student_discount_percent NUMERIC(5, 2) NOT NULL DEFAULT 10.00,
    purchases_per_milestone INTEGER NOT NULL DEFAULT 3,
    cash_reward_amount NUMERIC(10, 2) NOT NULL DEFAULT 50.00,
    referrer_discount_percent NUMERIC(5, 2) NOT NULL DEFAULT 20.00,
    discount_validity_days INTEGER NOT NULL DEFAULT 30,
    discount_stacking_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    minimum_purchase_amount NUMERIC(10, 2) NOT NULL DEFAULT 1.00,
    maximum_discount_amount NUMERIC(10, 2),
    minimum_withdrawal_amount NUMERIC(10, 2) NOT NULL DEFAULT 50.00,
    refund_review_period_days INTEGER NOT NULL DEFAULT 0,
    eligible_package_ids_json TEXT NOT NULL DEFAULT '[]',
    eligible_purchase_types_json TEXT NOT NULL DEFAULT '["subscription"]',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO referral_program_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS payment_webhook_events (
    id VARCHAR(36) PRIMARY KEY,
    provider VARCHAR(30) NOT NULL DEFAULT 'razorpay',
    provider_event_id VARCHAR(128) NOT NULL,
    event_type VARCHAR(80) NOT NULL,
    payload_json TEXT NOT NULL,
    processing_status VARCHAR(20) NOT NULL DEFAULT 'received' CHECK (processing_status IN ('received', 'processed', 'ignored', 'failed')),
    received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    processed_at TIMESTAMPTZ,
    error_message VARCHAR(500),
    CONSTRAINT uq_webhook_provider_event_id UNIQUE (provider, provider_event_id)
);
CREATE INDEX IF NOT EXISTS ix_payment_webhook_events_event_type ON payment_webhook_events (event_type);
