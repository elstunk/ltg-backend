CREATE TABLE ltg_league_messages (
  id serial PRIMARY KEY,
  member_id integer NOT NULL REFERENCES ltg_league_members(id),
  request_id uuid NOT NULL,
  body text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (member_id,request_id)
);

CREATE INDEX ltg_league_messages_member ON ltg_league_messages(member_id,id DESC);

ALTER TABLE ltg_league_members ADD COLUMN logo_png bytea
  CHECK (octet_length(logo_png) BETWEEN 45 AND 40000);
