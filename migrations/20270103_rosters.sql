-- Private, explicitly provisioned development teams. No automatic enrollment.
CREATE TABLE ltg_fields (
  tournament_id integer PRIMARY KEY REFERENCES tournaments(id),
  starts_at timestamptz NOT NULL,
  round_no integer NOT NULL DEFAULT 1 CHECK (round_no > 0),
  tiers jsonb NOT NULL,
  tee_times jsonb NOT NULL,
  withdrawn text[] NOT NULL DEFAULT '{}',
  revision integer NOT NULL DEFAULT 1
);
CREATE TABLE ltg_teams (
  id serial PRIMARY KEY,
  tournament_id integer NOT NULL REFERENCES ltg_fields(tournament_id),
  user_id integer NOT NULL REFERENCES users(id),
  roster text[] NOT NULL DEFAULT '{}',
  starters jsonb NOT NULL DEFAULT '{}',
  version integer NOT NULL DEFAULT 0,
  UNIQUE(tournament_id,user_id)
);
CREATE TABLE ltg_withdrawal_alerts (
  team_id integer REFERENCES ltg_teams(id),
  player_id text NOT NULL,
  sent_at timestamptz,
  PRIMARY KEY(team_id,player_id)
);
