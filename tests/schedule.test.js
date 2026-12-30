import test from 'node:test';
import assert from 'node:assert/strict';
import { parseEvent, sync, upsert } from '../src/lib/schedule.js';

const player = {
  id: '42', type: 'athlete', athlete: { displayName: "Test Player" },
  linescores: [
    { period: 1, value: 72, linescores: Array(18).fill({ value: 4 }) },
    { period: 2, value: 36, linescores: Array(9).fill({ value: 4 }) },
    { period: 3, value: 70, linescores: Array(18).fill({ value: 4 }) }
  ]
};
const event = { id: '123', name: 'Test', date: '2027-01-07', endDate: '2027-01-10',
  status: { type: { state: 'pre' } } };
const field = players => ({ ...event, competitions: [{ competitors: players }] });

test('only complete rounds with matching stroke totals appear', () => {
  assert.deepEqual(JSON.parse(parseEvent(field([player]), 2027)[6])[0].rounds, [{ round: 1, strokes: 72 }]);
  assert.throws(() => parseEvent(field([player, player]), 2027));
  assert.throws(() => parseEvent(field([{}]), 2027));
  assert.equal(parseEvent(event, 2027)[6], '[]');
});

test('year rollover selects the requested field on a shared date', async () => {
  const requests = [];
  const writes = [];
  const total = await sync({ query: async (sql, args) => writes.push(args) }, new Date('2026-12-30'), async key => {
    requests.push(key);
    if (key === '2026') return [];
    if (key === '2027') return [event, { ...event, date: '2027-06-01', endDate: '2027-06-04' }];
    return [{ ...event, id: '456' }, field([player])];
  });
  assert.equal(total, 1);
  assert.deepEqual(requests, ['2026', '2027', '20270110']);
  assert.equal(JSON.parse(writes[0][6])[0].player_id, 'espn:42');
});

test('repeated, empty and partial feeds preserve existing records', {
  skip: !process.env.TEST_DATABASE_URL
}, async () => {
  const { default: pg } = await import('pg');
  const client = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
  await client.connect();
  try {
    await client.query('BEGIN');
    const other = { ...player, id: '43' };
    for (const roster of [[player, other], [player, other], [], [{ ...player, linescores: [] }]]) {
      await client.query(upsert, parseEvent(field(roster), 2027));
    }
    const { rows } = await client.query(`SELECT rounds FROM tournament_players f
      JOIN tournaments t ON t.id=f.tournament_id WHERE espn_id='123' AND listed`);
    assert.equal(rows.length, 2);
    assert(rows.every(r => r.rounds.length === 1));
  } finally {
    await client.query('ROLLBACK');
    await client.end();
  }
});
