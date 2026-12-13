CREATE INDEX IF NOT EXISTS idx_villages_index_created_at ON villages_index(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_system_broadcasts_created_at ON system_broadcasts(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_api_tokens_user_created ON api_tokens(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_device_auth_codes_user_created ON device_auth_codes(user_id, created_at DESC);
