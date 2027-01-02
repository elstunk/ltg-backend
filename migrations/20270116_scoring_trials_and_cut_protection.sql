ALTER TABLE ltg_teams ADD COLUMN cut_protection boolean NOT NULL DEFAULT false,
  ADD COLUMN cut_priority text[] NOT NULL DEFAULT '{}',
  ADD COLUMN cut_swaps jsonb NOT NULL DEFAULT '[]';

ALTER TABLE ltg_results ADD COLUMN eagles jsonb;

-- Apply cut protection and advance the field in the same transaction.
CREATE FUNCTION apply_ltg_cut_protection() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  entry record;
  lineup text[];
  outgoing text;
  incoming text;
  swaps jsonb;
BEGIN
  IF NEW.round_no <> OLD.round_no + 1 OR NEW.cut_after_round = '{}'::jsonb THEN
    RETURN NEW;
  END IF;
  FOR entry IN SELECT * FROM ltg_teams
    WHERE tournament_id=NEW.tournament_id AND version>0 AND cut_protection
      AND NOT starters ? NEW.round_no::text
    ORDER BY id FOR UPDATE
  LOOP
    SELECT ARRAY(SELECT jsonb_array_elements_text(value)) INTO lineup
    FROM jsonb_each(entry.starters)
    WHERE key::int < NEW.round_no ORDER BY key::int DESC LIMIT 1;
    IF cardinality(lineup) IS DISTINCT FROM 4 THEN CONTINUE; END IF;
    swaps := '[]';
    PERFORM pg_advisory_xact_lock(40815, entry.user_id);
    FOREACH outgoing IN ARRAY lineup LOOP
      IF NOT NEW.cut_after_round ? outgoing OR outgoing=ANY(NEW.withdrawn) OR
        (NEW.cut_after_round->>outgoing)::int >= NEW.round_no OR
        COALESCE((NEW.tee_times->>outgoing)::timestamptz <= clock_timestamp(),false) THEN
        CONTINUE;
      END IF;
      SELECT candidate.id INTO incoming
      FROM unnest(entry.cut_priority || entry.roster) WITH ORDINALITY AS candidate(id,priority)
      WHERE candidate.id=ANY(entry.roster) AND NOT candidate.id=ANY(lineup)
        AND NOT candidate.id=ANY(NEW.withdrawn) AND NOT NEW.cut_after_round ? candidate.id
        AND NEW.tiers->>candidate.id=NEW.tiers->>outgoing
        AND (NEW.tee_times->>candidate.id)::timestamptz > clock_timestamp()
        AND (SELECT count(*) FROM ltg_schedule s JOIN ltg_starts u USING(season,segment)
          WHERE s.tournament_id=NEW.tournament_id AND u.tournament_id<>s.tournament_id
            AND u.user_id=entry.user_id AND u.player_id=candidate.id) < 3
      ORDER BY candidate.priority LIMIT 1;
      IF incoming IS NOT NULL THEN
        lineup := array_replace(lineup,outgoing,incoming);
        swaps := swaps || jsonb_build_array(jsonb_build_object(
          'round',NEW.round_no,'outgoing',outgoing,'incoming',incoming));
      END IF;
    END LOOP;
    IF swaps <> '[]'::jsonb THEN
      UPDATE ltg_teams SET starters=starters || jsonb_build_object(NEW.round_no::text,to_jsonb(lineup)),
        version=version+1, cut_swaps=cut_swaps || swaps WHERE id=entry.id;
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;

CREATE TRIGGER ltg_cut_protection AFTER UPDATE OF round_no ON ltg_fields
FOR EACH ROW EXECUTE FUNCTION apply_ltg_cut_protection();
