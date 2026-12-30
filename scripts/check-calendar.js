// Read-only check. Accept a saved ESPN scoreboard response for offline review.
import { readFile } from 'node:fs/promises';
import { validateEvents } from '../src/lib/season.js';
import assert from 'node:assert/strict';

const draft = await readFile(new URL('../SCHEDULE-2027.md', import.meta.url), 'utf8');
const segments = draft.split(/^## Segment \d+$/m).slice(1);
assert.equal(segments.length, 3);
const rows = segments.flatMap((section, index) => {
  const events = section.split(/^## /m, 1)[0].split('\n').filter(line => line.startsWith('| 2027-')).map(line => {
    const [, date, name, espn_id] = line.split('|').map(value => value.trim());
    return { date, name, espn_id };
  });
  const maximum = index === 2 ? 11 : 10; // The owner kept the August 5 event in the 2027 draft.
  assert(events.length >= 7 && events.length <= maximum, 'Check segment ' + (index+1));
  console.log('Segment', index+1, events.length, 'events');
  return events;
});
assert.equal(new Set(rows.map(e => e.espn_id)).size, rows.length);
validateEvents(2027, rows);

async function calendar() {
  if (process.argv[2]) return JSON.parse(await readFile(process.argv[2], 'utf8'));
  const response = await fetch('https://site.api.espn.com/apis/site/v2/sports/golf/pga/scoreboard?dates=2027',
    { signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error('Schedule HTTP ' + response.status);
  return response.json();
}
const { events } = await calendar();
const issues = [];
let previousEnd = '';
for (const row of rows) {
  const actual = events.find(e => e.id === row.espn_id);
  if (!actual) {
    issues.push('Missing event ' + row.name);
    continue;
  }
  const date = actual.date.slice(0,10);
  if (actual.name !== row.name || date !== row.date)
    issues.push(row.espn_id + ' now listed as ' + actual.name + ' on ' + date);
  if (date <= previousEnd) issues.push('Overlapping or out of order: ' + row.name);
  previousEnd = actual.endDate.slice(0,10);
}
if (issues.length) {
  console.error(issues.join('\n'));
  process.exitCode = 1;
} else console.log(rows.length, 'distinct draft events verified. No schedule published.');
