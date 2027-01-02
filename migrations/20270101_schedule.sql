ALTER TABLE tournaments ADD COLUMN espn_id text UNIQUE;
ALTER TABLE tournament_players ADD COLUMN rounds jsonb NOT NULL DEFAULT '[]',
  ADD COLUMN listed boolean NOT NULL DEFAULT true;

-- Match only the original verified snapshots.
UPDATE tournaments t SET espn_id = v.event_id
FROM (VALUES ('20260412','401811941'),('20260517','401811947'),
             ('20260621','401811952'),('20260719','401811957')) v(day_key,event_id)
WHERE t.tour='PGA' AND t.end_date=to_date(v.day_key,'YYYYMMDD')
AND EXISTS (SELECT 1 FROM tournament_players f WHERE f.tournament_id=t.id
  AND f.source_url='https://site.api.espn.com/apis/site/v2/sports/golf/pga/scoreboard?dates=' || v.day_key);
