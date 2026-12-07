CREATE TABLE IF NOT EXISTS device_auth_codes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL UNIQUE,
  code_hint TEXT NOT NULL,
  token_name TEXT NOT NULL,
  default_persona_id TEXT,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  revoked_at TEXT,
  issued_token_id TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_device_auth_codes_user_id ON device_auth_codes(user_id);
CREATE INDEX IF NOT EXISTS idx_device_auth_codes_expires_at ON device_auth_codes(expires_at);
