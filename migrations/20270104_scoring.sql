ALTER TABLE ltg_teams ADD COLUMN captain text,
  ADD CONSTRAINT captain_on_roster CHECK (captain IS NULL OR captain = ANY(roster));
CREATE TABLE ltg_results (
  tournament_id integer PRIMARY KEY REFERENCES ltg_fields(tournament_id),
  regulation jsonb NOT NULL,
  finishes jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);
