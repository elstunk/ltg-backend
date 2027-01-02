import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import Fastify from 'fastify';
import { registerSeasons } from '../src/routes/seasons.js';
import { standings, schedule, availability, validateEvents } from '../src/lib/season.js';

test('one tied minimum per segment, all weeks overall, no manufactured late scores', () => {
  const team = {id:1,manager:4,roster:[...'abcdefgh'],captain:'a',starters:{1:[...'abcd']}};
  const event = (segment, score) => ({segment,teams:[team],regulation:[{a:score,x:60}],finishes:{x:1}});
  const boards = standings([event(1,60),event(1,61),event(1,61),event(2,65),event(2,70),
    {...event(3,60),finishes:null}]);
  assert.deepEqual(boards.map(rows => rows[0]?.total),[82.5,47.5,12.5,undefined]);
  assert.equal(boards[1][0].dropped,22.5);
  assert.equal(boards[0][0].played,5);
  assert.equal(boards[0][0].dropped,0);
});

test('reject incomplete and duplicate schedules', async () => {
  await assert.rejects(schedule(null,2099,[[],[],[]]),/three segments/);
  await assert.rejects(schedule(null,2099,Array(3).fill(Array(7).fill(1))),/distinct/);
});

test('three events per segment even across captain starts, repeated rounds and edits', {
  skip: !process.env.TEST_DATABASE_URL
}, async () => {
  const db = new pg.Client({connectionString:process.env.TEST_DATABASE_URL});
  await db.connect();
  try {
    await db.query('BEGIN');
    const ids = Array.from({length:21},(_,i)=>81000+i);
    await db.query("INSERT INTO tournaments(id,name) SELECT n,'Test '||n FROM unnest($1::int[]) n",[ids]);
    await schedule(db,2098,[ids.slice(0,7),ids.slice(7,14),ids.slice(14)]);
    await db.query("INSERT INTO users(id,email) VALUES(81000,'season@example.invalid')");
    await db.query("INSERT INTO ltg_fields(tournament_id,starts_at,tiers,tee_times) SELECT n,now(),'{}','{}' FROM unnest($1::int[]) n",[ids]);
    const insert = id => db.query(`INSERT INTO ltg_teams(tournament_id,user_id,roster,captain,starters)
      VALUES($1,81000,'{a,b}','b','{"1":["a"],"2":["a"]}')`,[id]);
    for (const n of [0,1,2,7]) await insert(ids[n]);
    const usage = async n => (await availability(db,{user_id:81000,tournament_id:ids[n],starters:{}})).otherStarts;
    assert.deepEqual(await usage(2),{a:2});
    assert.deepEqual(await usage(3),{a:3});
    assert.deepEqual(await usage(8),{a:1});
    await db.query("UPDATE ltg_teams SET starters=starters WHERE tournament_id=$1",[ids[2]]);
    await db.query('SAVEPOINT cap');
    await assert.rejects(insert(ids[3]), {code:'LT003'});
    await db.query('ROLLBACK TO cap');
    await db.query("UPDATE ltg_teams SET starters='{}' WHERE tournament_id=$1",[ids[0]]);
    await insert(ids[3]);
  } finally {
    await db.query('ROLLBACK');
    await db.end();
  }
});

test('equal segment and overall totals stay tied despite different captain points', () => {
  const team = { id:1, manager:1, captain:'a', roster:[...'abcdefgh'], starters:{1:[...'abcd']} };
  const other = { ...team, id:2, manager:2, captain:'e', starters:{1:[...'efgh']} };
  const event = { segment:1, teams:[team,other], finishes:{x:1},
    regulation:[{x:60,a:66,b:60,e:70,f:60,g:65}] };
  const [overall, segment] = standings([event, event]);
  assert.deepEqual(overall.map(r => [r.total,r.rank]), [[60,1],[60,1]]);
  assert.deepEqual(segment.map(r => [r.total,r.rank]), [[30,1],[30,1]]);
});

test('2027 requires the playoffs and excludes team events', () => {
  const playoffs = ['401916404','401916405','401916406'].map(espn_id => ({espn_id}));
  assert.doesNotThrow(() => validateEvents(2027, playoffs));
  for (const event of playoffs)
    assert.throws(() => validateEvents(2027, playoffs.filter(e => e !== event)), /playoff/);
  for (const name of ['Zurich Classic of New Orleans','Ryder Cup'])
    assert.throws(() => validateEvents(2027, [...playoffs,{name}]), /excluded/);
});

test('only 2027 Segment 3 accepts eleven events in the publication helper', async () => {
  const ids = Array.from({length:32}, (_, i) => 82000 + i);
  const segments = [ids.slice(0,10), ids.slice(10,20), ids.slice(20,31)];
  await assert.rejects(schedule(null, 2028, segments), /slot limits/);
  await assert.rejects(schedule(null, 2027, [segments[2], segments[0], segments[1]]), /slot limits/);
  await assert.rejects(schedule(null, 2027, [segments[0], segments[1], ids.slice(20)]), /slot limits/);
  const playoffs = ['401916404','401916405','401916406'].map(espn_id => ({espn_id}));
  for (const espn_id of ['401916376', '401916389', '401916398', '401916400'])
    assert.throws(() => validateEvents(2027, [...playoffs, {espn_id}]), /opposite-field/);
});

test('2027 accepts slot eleven and lists all events in schedule order', {
  skip: !process.env.TEST_DATABASE_URL
}, async () => {
  const db = new pg.Client({connectionString: process.env.TEST_DATABASE_URL});
  const app = Fastify();
  await db.connect();
  try {
    await db.query('BEGIN');
    const ids = Array.from({length:32}, (_, i) => 82000 + i);
    const espnIds = ids.map(String);
    espnIds.splice(28, 3, '401916404', '401916405', '401916406');
    await db.query(`INSERT INTO tournaments(id,name,espn_id)
      SELECT id,'Synthetic Open '||id,espn FROM unnest($1::int[],$2::text[]) AS e(id,espn)`,
      [ids, espnIds]);
    const segments = [ids.slice(0,10), ids.slice(10,20), ids.slice(20,31)];
    await schedule(db, 2027, segments);

    app.decorate('pg', {pool: db});
    registerSeasons(app, async () => undefined);
    const response = await app.inject('/seasons/2027');
    assert.equal(response.statusCode, 200);
    const {events} = response.json();
    assert.deepEqual(events.map(event => event.id), ids.slice(0,31));
    assert.deepEqual(segments.map((_, i) => events.filter(event => event.segment === i + 1).length),
      [10, 10, 11]);

    for (const [year, segment, slot] of [[2027, 1, 11], [2028, 3, 11], [2027, 3, 12]]) {
      await db.query('SAVEPOINT invalid_slot');
      await assert.rejects(db.query('INSERT INTO ltg_schedule VALUES ($1,$2,$3,$4)',
        [ids[31], year, segment, slot]), {code: '23514', constraint: 'ltg_schedule_slot_check'});
      await db.query('ROLLBACK TO SAVEPOINT invalid_slot');
      await db.query('RELEASE SAVEPOINT invalid_slot');
    }
  } finally {
    await app.close();
    await db.query('ROLLBACK');
    await db.end();
  }
});
