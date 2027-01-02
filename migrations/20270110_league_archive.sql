CREATE TABLE ltg_league_archives (
  league_id integer PRIMARY KEY REFERENCES ltg_leagues(id),
  snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object')
);

ALTER TABLE ltg_leagues ADD COLUMN buy_in_cents integer CHECK (buy_in_cents BETWEEN 0 AND 99999999);
ALTER TABLE ltg_league_events ADD COLUMN value_cents integer CHECK (value_cents BETWEEN 0 AND 99999999);
