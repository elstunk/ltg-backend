CREATE TABLE ltg_links (
  email text PRIMARY KEY,
  digest text UNIQUE NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  used_at timestamptz
);
CREATE TABLE ltg_sessions (
  digest text PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);
ALTER TABLE tournament_players ADD COLUMN tier text;
