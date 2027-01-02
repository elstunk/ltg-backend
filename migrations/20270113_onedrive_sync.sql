CREATE TABLE ltg_onedrive_connections (
  league_id integer PRIMARY KEY REFERENCES ltg_leagues(id) ON DELETE CASCADE,
  drive_id text NOT NULL,
  item_id text NOT NULL,
  sealed_token text NOT NULL,
  etag text,
  checked_at timestamptz,
  synced_at timestamptz,
  next_check_at timestamptz NOT NULL DEFAULT now(),
  lease_id uuid,
  lease_until timestamptz,
  status text NOT NULL DEFAULT 'connected' CHECK (status IN ('connected','retry','reconnect')),
  error text
);

CREATE TABLE ltg_onedrive_authorizations (
  league_id integer PRIMARY KEY REFERENCES ltg_leagues(id) ON DELETE CASCADE,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  state_digest text NOT NULL,
  code_verifier text NOT NULL,
  expires_at timestamptz NOT NULL
);
