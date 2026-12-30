import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scoreTeams, publishResults } from '../src/lib/scoring.js';

const team = {id:1, captain:'a', roster:[...'abcdefgh'], starters:{1:[...'abcd'], 2:[...'efgh']}};

test('shared field lows, 63 and 73, plus bench exclusion', () => {
  const [row] = scoreTeams([team], [{a:60,b:60,c:60,d:60,e:60}, {e:63,f:73,outside:60}]);
  assert.deepEqual(row.daily,[85,14]);
  assert.equal(row.total,99);
});

test('only starts count, including for bonuses when benched Sunday', () => {
  const [row] = scoreTeams([team], [{a:63,outside:60},{e:60,a:59}], {e:1,b:2,a:3});
  assert.deepEqual(row.daily,[17.5,18]);
  assert.equal(row.bonus,36.25);
  assert.equal(row.total,71.75);
});

test('three T2 finishes, no third, no bench-only bonus, no retroactive cut penalty', () => {
  const [row] = scoreTeams([team], [{a:60,b:61}], {e:1,a:2,b:2,c:2,d:5});
  assert.equal(row.bonus,32.5);
  assert.equal(row.total,75.5);
});

test('carryover, missing round and tied teams', () => {
  const rows = scoreTeams([team,{...team,id:2}], [{a:60},{e:62},{e:60,f:61}]);
  assert.deepEqual(rows[0].daily,[25,20,38]);
  assert.equal(rows[0].rank,rows[1].rank);
});

test('reject tied winners, impossible third place and invalid round scores', async () => {
  await assert.rejects(publishResults(null,1,[{a:70}],{a:1,b:1}), /official/);
  await assert.rejects(publishResults(null,1,[{a:70}],{a:1,b:2,c:2,d:3}), /official/);
  assert.throws(() => scoreTeams([team],[{a:0}]));
});
