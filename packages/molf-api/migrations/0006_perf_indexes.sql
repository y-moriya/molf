CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_personas_owner_updated ON personas(owner_user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_api_tokens_user_revoked ON api_tokens(user_id, revoked_at);
DROP INDEX IF EXISTS idx_api_tokens_user_id;
DROP INDEX IF EXISTS idx_device_auth_codes_user_id;
