CREATE TABLE IF NOT EXISTS olx_oauth_state (
  state_hash TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_olx_oauth_state_expiry ON olx_oauth_state(expires_at);

CREATE TABLE IF NOT EXISTS olx_credentials (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  encrypted_bundle TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
