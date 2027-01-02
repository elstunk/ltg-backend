import assert from 'node:assert/strict';

const endpoint = 'https://site.api.espn.com/apis/site/v2/sports/golf/pga/scoreboard?dates=';

export function parseEvent(event, key) {
  const { id, name, date, endDate, competitions, status } = event;
  assert(/^\d+$/.test(id) && typeof name === 'string' && name.trim());
  const start = date.slice(0, 10);
  const end = endDate.slice(0, 10);
  for (const day of [start, end]) assert.equal(new Date(day).toISOString().slice(0, 10), day);
  assert(start <= end && [start, end].some(d => d.startsWith(String(key).slice(0, 4))));
  const state = status.type.completed ? 'completed' : { pre: 'upcoming', in: 'live' }[status.type.state];
  assert(state);
  assert(!competitions?.[0]?.competitors || Array.isArray(competitions[0].competitors));
  const members = (competitions?.[0]?.competitors ?? []).map(p => {
    assert(p.type === 'athlete' && /^\d+$/.test(p.id) && p.athlete.displayName);
    const rounds = (p.linescores ?? []).filter(r =>
      Number.isInteger(r.period) && r.period > 0 && Number.isInteger(r.value) && r.value > 0 &&
      r.linescores?.length === 18 && r.linescores.every(h => Number.isInteger(h.value) && h.value > 0) &&
      r.linescores.reduce((sum, h) => sum + h.value, 0) === r.value
    ).map(r => ({ round: r.period, strokes: r.value }));
    return { player_id: 'espn:' + p.id, name: p.athlete.displayName, country: p.athlete.flag?.alt, rounds };
  });
  assert.equal(new Set(members.map(m => m.player_id)).size, members.length);
  return [id, name, start, end, state, endpoint + key, JSON.stringify(members)];
}

// One statement per event so the schedule and its field commit together.
export const upsert = `WITH event AS (
  INSERT INTO tournaments (espn_id,name,tour,start_date,end_date,status)
  VALUES ($1,$2,'PGA',$3,$4,$5)
  ON CONFLICT (espn_id) DO UPDATE SET name=excluded.name, start_date=excluded.start_date,
    end_date=excluded.end_date, status=excluded.status
  WHERE tournaments.status IS DISTINCT FROM 'completed' OR excluded.status='completed'
  RETURNING id
), roster AS (
  SELECT * FROM jsonb_to_recordset($7::jsonb) AS r(player_id text,name text,country text,rounds jsonb)
), added AS (
  INSERT INTO players (player_id,name,country)
  SELECT player_id,name,country FROM roster CROSS JOIN event
  ON CONFLICT (player_id) DO NOTHING
), withdrawn AS (
  UPDATE tournament_players f SET listed=false FROM event
  WHERE f.tournament_id=event.id AND f.player_id LIKE 'espn:%'
    AND (SELECT count(*) FROM roster) >=
        (SELECT count(*) FROM tournament_players old WHERE old.tournament_id=event.id AND old.listed)
    AND NOT EXISTS (SELECT FROM roster r WHERE r.player_id=f.player_id)
)
INSERT INTO tournament_players (tournament_id,player_id,source_url,rounds)
SELECT event.id,player_id,$6,rounds FROM event CROSS JOIN roster
ON CONFLICT (tournament_id,player_id) DO UPDATE SET listed=true, source_url=excluded.source_url,
  rounds=CASE WHEN jsonb_array_length(excluded.rounds) < jsonb_array_length(tournament_players.rounds)
    THEN tournament_players.rounds ELSE excluded.rounds END`;

async function read(key) {
  const response = await fetch(endpoint + key, { signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error('Scoreboard HTTP ' + response.status);
  const json = await response.json();
  assert.equal(json.leagues[0].slug, 'pga');
  return json.events;
}

export async function sync(db, now = new Date(), load = read) {
  const day = offset => new Date(now.getTime() + offset * 86400000).toISOString().slice(0, 10);
  const years = new Set([-7, 90].map(n => day(n).slice(0, 4)));
  let count = 0;
  for (const year of years) {
    for (const event of await load(year)) {
      if (event.endDate.slice(0, 10) < day(-7) || event.date.slice(0, 10) > day(90)) continue;
      let args = parseEvent(event, year);
      if (args[2] <= day(14)) {
        const key = args[3].replaceAll('-', '');
        const detail = (await load(key)).find(e => e.id === event.id);
        if (detail) args = parseEvent(detail, key);
      }
      if (args[2] < day(-7) && args[4] === 'upcoming') continue;
      await db.query(upsert, args);
      count++;
    }
  }
  return count;
}
