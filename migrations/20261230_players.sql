-- players
CREATE TABLE IF NOT EXISTS players (
  player_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  country TEXT,
  hand TEXT,
  world_rank INT
);
