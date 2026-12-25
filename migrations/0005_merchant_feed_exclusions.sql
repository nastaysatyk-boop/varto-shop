CREATE TABLE IF NOT EXISTS merchant_feed_exclusions (
  product_id TEXT PRIMARY KEY,
  reason TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_merchant_feed_exclusions_reason ON merchant_feed_exclusions(reason);
