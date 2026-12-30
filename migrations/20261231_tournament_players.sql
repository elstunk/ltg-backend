CREATE TABLE tournament_players (
  tournament_id INTEGER NOT NULL REFERENCES tournaments(id),
  player_id TEXT NOT NULL REFERENCES players(player_id),
  source_url TEXT NOT NULL,
  PRIMARY KEY (tournament_id, player_id)
);
