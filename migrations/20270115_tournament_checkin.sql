ALTER TABLE ltg_league_messages
  ADD COLUMN tournament_id integer REFERENCES tournaments(id),
  ADD COLUMN round_no integer,
  ADD CONSTRAINT ltg_league_messages_round_scope CHECK (
    (tournament_id IS NULL AND round_no IS NULL) OR
    (tournament_id IS NOT NULL AND round_no IS NOT NULL AND round_no BETWEEN 1 AND 4)
  );

CREATE INDEX ltg_round_messages ON ltg_league_messages(tournament_id,round_no,id DESC)
  WHERE tournament_id IS NOT NULL;

CREATE TABLE ltg_round_calls (
  league_id integer NOT NULL,
  tournament_id integer NOT NULL,
  round_no integer NOT NULL CHECK (round_no BETWEEN 1 AND 4),
  first_id text NOT NULL REFERENCES players(player_id),
  second_id text NOT NULL REFERENCES players(player_id),
  closes_at timestamptz NOT NULL,
  PRIMARY KEY (league_id,tournament_id,round_no),
  FOREIGN KEY (league_id,tournament_id) REFERENCES ltg_league_events(league_id,tournament_id),
  CHECK (first_id <> second_id)
);

CREATE TABLE ltg_round_call_votes (
  league_id integer NOT NULL,
  tournament_id integer NOT NULL,
  round_no integer NOT NULL,
  member_id integer NOT NULL REFERENCES ltg_league_members(id),
  player_id text NOT NULL REFERENCES players(player_id),
  PRIMARY KEY (league_id,tournament_id,round_no,member_id),
  FOREIGN KEY (league_id,tournament_id,round_no)
    REFERENCES ltg_round_calls(league_id,tournament_id,round_no)
);
