CREATE TABLE ltg_withdrawal_starts (
  team_id integer REFERENCES ltg_teams(id),
  player_id text NOT NULL,
  PRIMARY KEY(team_id,player_id)
);
CREATE OR REPLACE VIEW ltg_starts AS
SELECT s.season,s.segment,m.tournament_id,m.user_id,p.player_id
FROM ltg_schedule s JOIN ltg_teams m USING(tournament_id)
CROSS JOIN LATERAL jsonb_each(m.starters) r
CROSS JOIN LATERAL jsonb_array_elements_text(r.value) p(player_id)
UNION
SELECT s.season,s.segment,m.tournament_id,m.user_id,w.player_id
FROM ltg_schedule s JOIN ltg_teams m USING(tournament_id)
JOIN ltg_withdrawal_starts w ON w.team_id=m.id;
