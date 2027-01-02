import assert from 'node:assert/strict';
import { publish } from './field.js';
import { rankField } from './rosters.js';

const pilotSeason = 2096;
export const hasText = value => typeof value === 'string' && Boolean(value.trim());
export const hasZone = value => typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}T\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(value) &&
  Number.isFinite(Date.parse(value));

export function assertPilotField({event, golfers}) {
  assert(hasText(event?.name) && hasText(event.source) && hasZone(event.opens),
    'Provide event name, source and zoned first tee');
  assert(Array.isArray(golfers) && golfers.every(g => hasText(g?.id) && g.id === g.id.trim() &&
    hasText(g.name) && hasZone(g.teeTime)), 'Give every golfer a stable ID, name and zoned first-round tee time');
  const odds = golfers.map(({id, winOdds}) => ({player_id:id, decimal:winOdds}));
  const tiers = rankField(odds);
  const teeTimes = Object.fromEntries(golfers.map(({id, teeTime}) => [id, teeTime]));
  assert.equal(Math.min(...Object.values(teeTimes).map(Date.parse)), Date.parse(event.opens),
    'Tournament start must match the earliest listed tee time');
  return {odds, tiers, teeTimes};
}

// The caller owns the transaction. The dedicated pilot season never publishes
// a real season schedule. Slot uniqueness rejects concurrent duplicate imports.
export async function preparePilotEvent(db, input) {
  const {event, golfers} = input;
  const {odds, tiers, teeTimes} = assertPilotField(input);
  const existing = await db.query('SELECT 1 FROM ltg_schedule WHERE season=$1 LIMIT 1', [pilotSeason]);
  if (existing.rowCount) throw new Error('A pilot tournament is already registered');
  const {rows:[row]} = await db.query(`INSERT INTO tournaments (name,tour,start_date,status)
    VALUES ($1,'LTG Pilot',$2,'upcoming') RETURNING id`, [event.name.trim(),event.opens.slice(0,10)]);
  const field = golfers.map(({id,name}) => ({id,name:name.trim()}));
  await db.query(`INSERT INTO players(player_id,name)
    SELECT id,name FROM jsonb_to_recordset($1::jsonb) AS field(id text,name text)
    ON CONFLICT(player_id) DO NOTHING`, [JSON.stringify(field)]);
  const {rows:known} = await db.query('SELECT player_id,name FROM players WHERE player_id=ANY($1::text[])',
    [field.map(g => g.id)]);
  const names = new Map(known.map(row => [row.player_id,row.name]));
  if (field.some(g => names.get(g.id) !== g.name)) throw new Error('A golfer ID has a different name in staging');
  await db.query(`INSERT INTO tournament_players(tournament_id,player_id,source_url)
    SELECT $1,id,$2 FROM unnest($3::text[]) AS ids(id)`, [row.id,event.source,golfers.map(g => g.id)]);
  await publish(db,row.id,odds,teeTimes);
  await db.query('INSERT INTO ltg_schedule(tournament_id,season,segment,slot) VALUES ($1,$2,1,1)', [row.id,pilotSeason]);
  return {id:row.id, count:Object.keys(tiers).length};
}
