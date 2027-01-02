ALTER TABLE ltg_fields ADD COLUMN round_sheets jsonb NOT NULL DEFAULT '{}';

-- Upcoming opening-round sheets are usable once this migration records them.
UPDATE ltg_fields SET round_sheets=jsonb_build_object('1',jsonb_build_object(
  'openedAt',clock_timestamp(),'teeTimes',tee_times))
WHERE round_no=1 AND starts_at>clock_timestamp();

ALTER TABLE ltg_results ADD COLUMN round_budgets jsonb NOT NULL DEFAULT '{}';

CREATE TABLE ltg_yardage_notes (
  league_id integer NOT NULL,
  tournament_id integer NOT NULL,
  round_no integer NOT NULL CHECK (round_no BETWEEN 1 AND 4),
  member_id integer NOT NULL REFERENCES ltg_league_members(id),
  body text NOT NULL CHECK (length(body) <= 500),
  share boolean NOT NULL DEFAULT false,
  closes_at timestamptz NOT NULL,
  version integer NOT NULL DEFAULT 1,
  PRIMARY KEY (league_id,tournament_id,round_no,member_id),
  FOREIGN KEY (league_id,tournament_id) REFERENCES ltg_league_events(league_id,tournament_id)
);
