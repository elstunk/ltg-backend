CREATE TABLE ltg_leagues (
  id serial PRIMARY KEY,
  commissioner_id integer NOT NULL REFERENCES users(id),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  announcement text NOT NULL DEFAULT '' CHECK (length(announcement) <= 500),
  invitations_open boolean NOT NULL DEFAULT true
);

CREATE TABLE ltg_league_members (
  id serial PRIMARY KEY,
  league_id integer NOT NULL REFERENCES ltg_leagues(id),
  user_id integer NOT NULL REFERENCES users(id),
  team_name text NOT NULL CHECK (length(team_name) BETWEEN 1 AND 50),
  joined_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (league_id,user_id)
);

CREATE UNIQUE INDEX ltg_league_team_names ON ltg_league_members(league_id,lower(team_name));
CREATE INDEX ltg_league_members_user ON ltg_league_members(user_id);

CREATE TABLE ltg_league_invites (
  id serial PRIMARY KEY,
  league_id integer NOT NULL REFERENCES ltg_leagues(id),
  email text NOT NULL CHECK (email=lower(trim(email)) AND length(email) BETWEEN 3 AND 254),
  revoked_at timestamptz,
  UNIQUE (league_id,email)
);
CREATE INDEX ltg_league_invites_email ON ltg_league_invites(email) WHERE revoked_at IS NULL;

CREATE TABLE ltg_league_events (
  league_id integer NOT NULL REFERENCES ltg_leagues(id),
  tournament_id integer NOT NULL REFERENCES ltg_schedule(tournament_id),
  enabled boolean NOT NULL DEFAULT true,
  PRIMARY KEY (league_id,tournament_id)
);
