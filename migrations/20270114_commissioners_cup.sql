CREATE TABLE ltg_league_cups (
  league_id integer NOT NULL REFERENCES ltg_leagues(id),
  season integer NOT NULL,
  semifinal_id integer NOT NULL REFERENCES tournaments(id),
  final_id integer NOT NULL REFERENCES tournaments(id),
  entrants integer[] NOT NULL DEFAULT '{}',
  PRIMARY KEY (league_id, season),
  CHECK (semifinal_id <> final_id AND cardinality(entrants) <= 4)
);
