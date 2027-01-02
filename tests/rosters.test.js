import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rankField, current, validate } from '../src/lib/rosters.js';

const odds = Array.from({length:10}, (_,i) => ({player_id:String(i), decimal:2+i}));
const tiers = rankField(odds);
const roster = ['0','1','3','4','5','6','7','8'];
const starters = ['0','3','4','7'];
const team = { captain: "0", roster, starters: {1:starters}, tiers, withdrawn: [], round_no: 2,
  starts_at: new Date(1000), tee_times: Object.fromEntries(roster.map(id => [id,new Date(id==='0' ? 2000 : 3000)])) };
const change = { captain: "0", roster, starters, round: 2 };

test('decimal odds, fractional boundaries and stable ties', () => {
  assert.equal(Object.values(tiers).join(''), 'AAABBBBCCC');
  const ties = odds.map(p => ({...p,decimal:10}));
  assert.deepEqual(rankField(ties), rankField(ties.reverse()));
  assert.throws(() => rankField([...odds,odds[0]]));
});

test('carry forward and lock each side of a swap at the exact tee time', () => {
  assert.deepEqual(current({...team,round_no:4},2000).starters,starters);
  const swap = {...change,starters:['1','3','4','7']};
  assert.equal(validate(team, swap,1999),null);
  assert.ok(validate(team, swap,2000));
  assert.ok(validate({...team,starters:{1:swap.starters}},change,2000));
  assert.equal(validate(team,{...change,starters:['0','5','6','8']},2000),null);
  assert.ok(validate(team,{...change,starters:['0','3','3','8']},2000));
});

test('same-tier replacement before first tee only', () => {
  const before = {...team,round_no:1,withdrawn:['1']};
  const replacement = {...change,round:1,roster:roster.map(id=>id==='1'?'2':id)};
  assert.equal(validate(before,replacement,999),null);
  assert.ok(validate(before,replacement,1000));
  assert.ok(validate(before,{...change,round:1},999));
  assert.equal(validate(before,{...change,round:1},1000),null);
});

test('smaller playoff fields support a complete roster and weekly captain', () => {
  for (const size of [70, 50, 30]) {
    const tiers = rankField(Array.from({length:size}, (_,i) => ({
      player_id: String(i), decimal: 2 + i
    })));
    const byTier = tier => Object.keys(tiers).filter(id => tiers[id] === tier);
    const quarter = Math.round(size / 4);
    assert.deepEqual(['A','B','C'].map(t => byTier(t).length),
      [quarter, size - 2*quarter, quarter]);
    const picks = n => [...byTier('A').slice(0,n), ...byTier('B').slice(0,n*2), ...byTier('C').slice(0,n)];
    const field = {tiers, starts_at:new Date(10000), round_no:1, tee_times:{},
      withdrawn:[], roster:[], starters:{}, version:0, revision:1};
    const change = {roster:picks(2),starters:picks(1),captain:picks(2)[1],
      version:0,revision:1,round:1};
    assert.equal(validate(field,change,0),null);
  }
});

test('only confirmed unavailable starters can leave a later round with no tee time', () => {
  const times = {...team.tee_times};
  delete times['0'];
  const noTime = {...team,tee_times:times};
  const swap = {...change,starters:['1','3','4','7']};
  assert.match(validate(noTime,swap,1500), /no confirmed tee time/);
  assert.equal(validate({...noTime,cut_after_round:{0:1}},swap,1500),null);
  assert.equal(validate({...noTime,withdrawn:['0'],withdrawn_in_round:{0:1}},swap,1500),null);
  assert.match(validate({...noTime,withdrawn:['0'],withdrawn_in_round:{0:2}},swap,1500), /no confirmed tee time/);
  assert.match(validate({...team,cut_after_round:{0:1}},swap,2000), /already locked/);
  assert.match(validate({...noTime,cut_after_round:{0:1}},swap,3000), /already locked/);
  const saved = {...noTime,starters:{1:starters,2:swap.starters},cut_after_round:{0:1}};
  assert.match(validate(saved,change,1500), /cannot be started/);
});
