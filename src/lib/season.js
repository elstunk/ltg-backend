import { scoreTeams } from './scoring.js';

const omitted2027 = new Set(['401916376', '401916389', '401916398', '401916400']);

export function segmentSlotLimit(season, segment) {
  return season === 2027 && segment === 3 ? 11 : 10;
}

export function validateEvents(season, events) {
  if (events.some(e => /\b(zurich classic|ryder cup)\b/i.test(e.name) ||
    ['401916385','401921676'].includes(e.espn_id)))
    throw new Error('Zurich Classic and Ryder Cup are excluded from LTG');
  if (season === 2027 && !['401916404','401916405','401916406'].every(id =>
    events.some(e => e.espn_id === id)))
    throw new Error('Include all three 2027 FedExCup playoff events');
  if (season === 2027 && events.some(e => omitted2027.has(e.espn_id) ||
    /\b(puerto rico open|myrtle beach classic|isco championship|corales puntacana championship)\b/i.test(e.name)))
    throw new Error('Four opposite-field events are excluded from the 2027 LTG season');
}

// Private, one-time publication. Never derive assignments from tour dates.
export async function schedule(db, season, segments) {
  if (!Number.isInteger(season) || !Array.isArray(segments) || segments.length !== 3 ||
      segments.some((events, index) => !Array.isArray(events) || events.length < 7 ||
        events.length > segmentSlotLimit(season, index + 1)) ||
      segments.flat().some(id => !Number.isSafeInteger(id) || id < 1) ||
      new Set(segments.flat()).size !== segments.flat().length)
    throw new Error('Expected three segments of distinct tournaments within the season’s slot limits (minimum seven each)');
  const { rows } = await db.query(
    'SELECT name,espn_id FROM tournaments WHERE id=ANY($1::int[])', [segments.flat()]);
  validateEvents(season, rows);
  const slots = segments.flatMap((events,i) => events.map((id,j) =>
    ({ id, segment:i+1, slot:j+1 })));
  return db.query(`INSERT INTO ltg_schedule(season,segment,slot,tournament_id)
    SELECT $1,segment,slot,id FROM jsonb_to_recordset($2) AS e(id int,segment int,slot int)`,
    [season,JSON.stringify(slots)]);
}

export function standings(events, onFinal) {
  const managers = new Map();
  for (const event of events) {
    if (!event.finishes) continue;
    const teams = new Map(event.teams.map(t => [t.id,t]));
    const results = scoreTeams(event.teams,event.regulation,event.finishes);
    onFinal?.(event,results,teams);
    for (const result of results) {
      const manager = teams.get(result.entry_id).manager;
      if (!managers.has(manager)) managers.set(manager,[[],[],[]]);
      managers.get(manager)[event.segment-1].push(result.total);
    }
  }
  // Index 0 is the overall competition. Drop once only in the segment views.
  return [0,1,2,3].map(segment => {
    const rows = [];
    for (const [manager,segments] of managers) {
      const scores = segment ? segments[segment-1] : segments.flat();
      if (!scores.length) continue;
      const dropped = segment ? Math.min(...scores) : 0;
      const total = scores.reduce((sum,n) => sum+n,0) - dropped;
      rows.push({ manager, played:scores.length, dropped, total });
    }
    rows.sort((a,b) => b.total-a.total);
    rows.forEach((row,i) => {
      row.rank = rows[i-1]?.total === row.total ? rows[i-1].rank : i+1;
    });
    return rows;
  });
}

export async function availability(db, team) {
  const {rows} = await db.query(`SELECT s.season,s.segment,u.player_id,count(u.player_id) FILTER (WHERE u.tournament_id<>s.tournament_id) AS used,
    bool_or(u.tournament_id=s.tournament_id) AS included
    FROM ltg_schedule s LEFT JOIN ltg_starts u ON u.season=s.season AND u.segment=s.segment
      AND u.user_id=$1
    WHERE s.tournament_id=$2 GROUP BY s.season,s.segment,u.player_id`,[team.user_id,team.tournament_id]);
  if (!rows.length) return {};
  return { season:rows[0].season,segment:rows[0].segment,
    otherStarts:Object.fromEntries(rows.filter(r=>r.player_id && Number(r.used)>0).map(r=>[r.player_id,Number(r.used)])),
    thisEvent:rows.filter(r => r.included).map(r => r.player_id) };
}

export async function remainingSegmentEvents(db, team) {
  const {rows} = await db.query(`SELECT DISTINCT t.id,t.name,s.slot
    FROM ltg_schedule current_event
    JOIN ltg_schedule s ON s.season=current_event.season AND s.segment=current_event.segment
      AND s.slot>current_event.slot
    JOIN tournaments t ON t.id=s.tournament_id
    JOIN ltg_league_events e ON e.tournament_id=t.id AND e.enabled
    JOIN ltg_league_events own_event ON own_event.league_id=e.league_id
      AND own_event.tournament_id=current_event.tournament_id AND own_event.enabled
    JOIN ltg_league_members m ON m.league_id=e.league_id AND m.user_id=$1
    LEFT JOIN ltg_fields f ON f.tournament_id=t.id
    WHERE current_event.tournament_id=$2 AND t.status='upcoming'
      AND (f.starts_at IS NULL OR f.starts_at>clock_timestamp())
      AND (t.start_date IS NULL OR t.start_date>=CURRENT_DATE OR f.starts_at IS NOT NULL)
    ORDER BY s.slot`, [team.user_id,team.tournament_id]);
  return rows.map(({id,name}) => ({id,name}));
}
