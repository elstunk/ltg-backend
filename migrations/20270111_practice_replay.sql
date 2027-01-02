CREATE TABLE ltg_practice_events (
  league_id integer PRIMARY KEY REFERENCES ltg_leagues(id),
  fixture jsonb NOT NULL CHECK (jsonb_typeof(fixture) = 'object')
);

CREATE TABLE ltg_practice_runs (
  member_id integer PRIMARY KEY REFERENCES ltg_league_members(id),
  version integer NOT NULL CHECK (version > 0),
  progress jsonb NOT NULL CHECK (jsonb_typeof(progress) = 'object')
);
