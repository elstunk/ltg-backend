// Generate a reviewable SQL import from the four archived ESPN scoreboard responses.
// Usage: node scripts/major-fields.mjs /path/to/downloads > /tmp/fields.sql
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { join } from 'node:path';

const events = [
  ['20260412', '401811941', 91],
  ['20260517', '401811947', 156],
  ['20260621', '401811952', 156],
  ['20260719', '401811957', 156],
];
const quote = value => "'" + value.replaceAll("'", "''") + "'";
const statements = [];
for (const [date, id, count] of events) {
  const url = 'https://site.api.espn.com/apis/site/v2/sports/golf/pga/scoreboard?dates=' + date;
  const file = join(process.argv[2], 'g' + date + '.json');
  const event = JSON.parse(readFileSync(file)).events.find(e => e.id === id);
  assert(event.status.type.completed && event.name);
  const start = event.date.slice(0, 10);
  const end = event.endDate.slice(0, 10);
  assert.equal(end.replaceAll('-', ''), date);
  const field = event.competitions[0].competitors;
  assert.equal(field.length, count);
  assert.equal(new Set(field.map(p => p.id)).size, count);
  const players = field.map(({ id, athlete }) => {
    assert(/^\d+$/.test(id) && athlete.displayName);
    return '(' + [quote('espn:' + id), quote(athlete.displayName),
      athlete.flag?.alt ? quote(athlete.flag.alt) : 'NULL'].join(',') + ')';
  });
  statements.push(`WITH event AS (
    INSERT INTO tournaments (name,tour,start_date,end_date,status)
    VALUES (${quote(event.name)},'PGA',${quote(start)},${quote(end)},'completed')
    ON CONFLICT (name,tour,start_date) DO NOTHING RETURNING id
  ), field(player_id,name,country) AS (VALUES ${players.join(',')}),
  added AS (
    INSERT INTO players (player_id,name,country)
    SELECT * FROM field ON CONFLICT (player_id) DO NOTHING
  )
  INSERT INTO tournament_players (tournament_id,player_id,source_url)
  SELECT event.id,field.player_id,${quote(url)} FROM event CROSS JOIN field`);
}
console.log(statements.join(';\n') + ';');
