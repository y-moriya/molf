CREATE TABLE IF NOT EXISTS village_players (
  village_id TEXT NOT NULL,
  player_id TEXT NOT NULL,
  user_id TEXT,
  display_name TEXT NOT NULL,
  persona_id TEXT,
  participant_kind TEXT NOT NULL,
  PRIMARY KEY (village_id, player_id)
);

CREATE INDEX IF NOT EXISTS idx_village_players_user_id ON village_players(user_id);
