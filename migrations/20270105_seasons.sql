CREATE TABLE ltg_schedule (
  tournament_id integer PRIMARY KEY REFERENCES tournaments(id),
  season integer NOT NULL CHECK (season BETWEEN 2000 AND 9999),
  segment integer NOT NULL CHECK (segment BETWEEN 1 AND 3),
  slot integer NOT NULL CHECK (slot BETWEEN 1 AND 10),
  UNIQUE (season,segment,slot)
);

-- A saved future starter reserves availability until changed. Bench and
-- captain designation alone never appear here. Carryover cannot double count.
CREATE VIEW ltg_starts AS
SELECT DISTINCT s.season,s.segment,m.tournament_id,m.user_id,p.player_id
FROM ltg_schedule s JOIN ltg_teams m USING(tournament_id)
CROSS JOIN LATERAL jsonb_each(m.starters) r
CROSS JOIN LATERAL jsonb_array_elements_text(r.value) p(player_id);

CREATE FUNCTION enforce_ltg_uses() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Serialize saves across tournaments for the same manager.
  PERFORM pg_advisory_xact_lock(40815, NEW.user_id);
  IF EXISTS (
    SELECT u.player_id FROM ltg_starts u JOIN ltg_schedule s USING(season,segment)
    WHERE s.tournament_id=NEW.tournament_id AND u.user_id=NEW.user_id
      AND u.tournament_id<>NEW.tournament_id
      AND u.player_id IN (SELECT jsonb_array_elements_text(value) FROM jsonb_each(NEW.starters))
    GROUP BY u.player_id HAVING count(*)>=3
  ) THEN
    RAISE EXCEPTION 'Segment start limit reached' USING ERRCODE='LT003';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER ltg_usage BEFORE INSERT OR UPDATE OF starters ON ltg_teams
FOR EACH ROW EXECUTE FUNCTION enforce_ltg_uses();
