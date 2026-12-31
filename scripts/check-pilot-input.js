import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { rankField } from '../src/lib/rosters.js';

const file = process.argv[2];
if (!file) throw new Error('Usage: node scripts/check-pilot-input.js path/to/pilot.json');
const { event, golfers, rounds = [], finishes = [] } = JSON.parse(await readFile(file, 'utf8'));
const text = value => typeof value === 'string' && Boolean(value.trim());
const zoned = value => typeof value === 'string' && /(?:Z|[+-]\d\d:\d\d)$/.test(value) && Number.isFinite(Date.parse(value));
assert(text(event?.name) && text(event.source) && zoned(event.opens), 'Provide event name, source and zoned first tee');
assert(Array.isArray(golfers) && golfers.every(g => text(g?.id) && text(g.name) && zoned(g.teeTime)),
  'Give every golfer a stable ID, name and zoned first-round tee time');
const tiers = rankField(golfers.map(({ id, winOdds }) => ({player_id:id,decimal:winOdds})));
const ids = new Set(Object.keys(tiers));
assert.equal(Math.min(...golfers.map(g => Date.parse(g.teeTime))), Date.parse(event.opens),
  'Tournament start must match the earliest listed tee time');

assert(Array.isArray(rounds) && rounds.length <= 4, 'Provide chronological regulation rounds only');
for (const [index, round] of rounds.entries()) {
  assert(text(round?.source) && Array.isArray(round.strokes) && round.strokes.length,
    'Each recorded round needs a source and at least one completed score');
  assert.equal(new Set(round.strokes.map(row => row.id)).size, round.strokes.length, 'Duplicate round score');
  assert(round.strokes.every(row => ids.has(row.id) && Number.isInteger(row.strokes) && row.strokes > 0),
    'Each score must be a positive stroke total for a listed golfer');
  if (round.status !== undefined) {
    assert(Array.isArray(round.status) && round.status.every(row => ids.has(row.id) &&
      ['cut','withdrawn'].includes(row.kind) && text(row.source) && zoned(row.confirmedAt)),
      'Every cut or withdrawal needs a confirmed timestamp and source');
    assert.equal(new Set(round.status.map(row => row.id)).size, round.status.length, 'Duplicate status in round');
  }
  console.log(`Round ${index + 1}: ${round.strokes.length} supplied scores, low ${Math.min(...round.strokes.map(row => row.strokes))}`);
}
assert(Array.isArray(finishes), 'Provide a list of official finishes');
if (finishes.length) {
  assert(rounds.length && finishes.filter(row => row.place === 1).length === 1 &&
    new Set(finishes.map(row => row.id)).size === finishes.length &&
    finishes.every(row => ids.has(row.id) && Number.isInteger(row.place) && row.place > 0 && text(row.source)) &&
    finishes.filter(row => row.place <= 3).every(row => finishes.filter(other => other.place < row.place).length === row.place - 1),
    'Provide official finishing positions and ties with exactly one winner');
}
console.log(['A','B','C'].map(t => `Tier ${t}: ${Object.values(tiers).filter(x => x === t).length}`).join(' | '));
console.log('Intake format passed. Review field completeness and source permission before entering anything in staging.');
