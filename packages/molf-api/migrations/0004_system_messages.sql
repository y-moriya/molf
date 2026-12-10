CREATE TABLE IF NOT EXISTS system_broadcasts (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  scope TEXT NOT NULL,
  village_id TEXT,
  expires_at TEXT,
  created_by_user_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS system_deliveries (
  broadcast_id TEXT NOT NULL,
  village_id TEXT NOT NULL,
  event_seq INTEGER,
  status TEXT NOT NULL,
  detail TEXT,
  delivered_at TEXT NOT NULL,
  PRIMARY KEY (broadcast_id, village_id)
);
