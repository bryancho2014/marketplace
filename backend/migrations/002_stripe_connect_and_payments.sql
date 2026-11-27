ALTER TABLE users
  ADD COLUMN IF NOT EXISTS stripe_account_id VARCHAR(255) UNIQUE,
  ADD COLUMN IF NOT EXISTS stripe_onboarding_complete BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS stripe_transfers_status VARCHAR(50) NOT NULL DEFAULT 'inactive',
  ADD COLUMN IF NOT EXISTS platform_fee_bps INTEGER NOT NULL DEFAULT 1000
    CHECK (platform_fee_bps >= 0 AND platform_fee_bps <= 10000);

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS stripe_payment_intent_id VARCHAR(255) UNIQUE,
  ADD COLUMN IF NOT EXISTS payment_status VARCHAR(30) NOT NULL DEFAULT 'unpaid'
    CHECK (
      payment_status IN (
        'unpaid',
        'requires_payment_method',
        'processing',
        'succeeded',
        'failed',
        'refunded',
        'partially_refunded',
        'disputed'
      )
    );

CREATE TABLE IF NOT EXISTS seller_transfers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  seller_id UUID NOT NULL REFERENCES users(id),
  stripe_account_id VARCHAR(255) NOT NULL,
  gross_amount NUMERIC(12, 2) NOT NULL CHECK (gross_amount >= 0),
  platform_fee_amount NUMERIC(12, 2) NOT NULL CHECK (platform_fee_amount >= 0),
  transfer_amount NUMERIC(12, 2) NOT NULL CHECK (transfer_amount >= 0),
  stripe_transfer_id VARCHAR(255) UNIQUE,
  status VARCHAR(30) NOT NULL DEFAULT 'pending'
    CHECK (
      status IN (
        'pending',
        'blocked_capability',
        'created',
        'failed',
        'reversed'
      )
    ),
  failure_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (order_id, seller_id)
);

CREATE INDEX IF NOT EXISTS idx_seller_transfers_order_id
  ON seller_transfers(order_id);

CREATE INDEX IF NOT EXISTS idx_seller_transfers_seller_id
  ON seller_transfers(seller_id);
