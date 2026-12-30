import { publishResults } from '../src/lib/scoring.js';
import { publish, withdrawal, nextRound } from '../src/lib/field.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import pg from 'pg';
import { accessRoutes } from '../src/routes/access.js';
import { publicBoard, buildLeaderboardRoutes } from '../src/routes/leaderboard.js';
import { buildTournamentRoutes } from '../src/routes/tournament.js';

test('standings publish only fantasy fields without emails', () => {
  const email = 'private@example.invalid';
  const entry = { entry_id: 4, user: { email, name: email }, total: 0, rank: 1, picks: { A: 'x', B: email } };
  const board = publicBoard({ data: { leaderboard: [entry] } });
  assert.equal(JSON.stringify(board).includes('@'), false);
  assert.equal(board.leaderboard[0].total, 0);
  assert.equal(publicBoard({ data: [{ player_id: 'x', score: 67 }] }), null);
});

test('sign in, prevent replay, protect drafts and revoke access', {
  skip: !process.env.TEST_DATABASE_URL
}, async () => {
  const pool = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
  await pool.connect();
  const app = Fastify();
  const links = [];
  try {
    await pool.query('BEGIN');
    app.decorate('pg', { pool });
    await app.register(accessRoutes, { prefix: '/api', frontend: 'https://example.invalid',
      send: async (_, link) => { links.push(new URL(link)); return { ok: true }; } });
    for (const plugin of [buildLeaderboardRoutes, buildTournamentRoutes])
      await app.register(plugin, { prefix: '/api' });
    const post = (path, payload, headers) => app.inject({ method: 'POST', url: '/api/' + path, payload, headers });
    const email = 'test@example.invalid';
    assert.equal((await post('auth/request-link', { email: 'bad' })).statusCode, 400);
    for (let n = 0; n < 2; n++) assert.equal((await post('auth/request-link', { email, event: '99999' })).statusCode, 200);
    assert.equal(links.length, 1);
    const fragment = new URLSearchParams(links[0].hash.slice(1));
    assert.equal(fragment.get('event'), '99999');
    const token = fragment.get('token');
    const login = await post('auth/verify-link', { token });
    assert.equal(login.statusCode, 200);
    assert.equal((await post('auth/verify-link', { token })).statusCode, 400);
    const headers = { authorization: 'Bearer ' + login.json().token };
    const me = () => app.inject({ url: '/api/me', headers });
    assert.equal((await me()).statusCode, 200);
    await pool.query("INSERT INTO tournaments (id,name) VALUES (99999,'Test')");
    await pool.query("INSERT INTO players (player_id,name) VALUES ('test1','Player')");
    await pool.query("INSERT INTO tournament_players(tournament_id,player_id,source_url,tier) VALUES (99999,'test1','test','A')");
    const field = (await app.inject('/api/tournament/99999/research')).json();
    assert.equal(field.field_only, false);
    assert.equal(field.submission_enabled, false);
    const draft = { tournament_id: '99999', picks: { A: 'test1' } };
    assert.equal((await post('lineup/submit', draft)).statusCode, 401);
    assert.equal((await post('lineup/submit', draft, headers)).statusCode, 409);
    draft.tournament_id = 'invalid';
    assert.equal((await post('lineup/submit', draft, headers)).statusCode, 400);
    assert.equal((await pool.query('SELECT id FROM lineups WHERE tournament_id=99999')).rowCount, 0);
    assert.deepEqual((await app.inject('/api/leaderboard/99999')).json().leaderboard, []);
    await pool.query("INSERT INTO leaderboard(tournament_id,data) VALUES (99999,$1)", [
      JSON.stringify({ leaderboard: [{ entry_id: 7, rank: 1, total: -2, user: { name: 'Test', email } }] })
    ]);
    const standings = await app.inject('/api/leaderboard/99999');
    assert.equal(standings.json().leaderboard[0].total, -2);
    assert.equal(standings.body.includes('@'), false);
    await pool.query("UPDATE tournaments SET status='upcoming' WHERE id=99999");
    const ids = Array.from({length: 10}, (_,i) => 'test'+(i+1));
    for (const id of ids.slice(1)) {
      await pool.query("INSERT INTO players(player_id,name) VALUES($1,$1)",[id]);
      await pool.query("INSERT INTO tournament_players(tournament_id,player_id,source_url) VALUES(99999,$1,'test')",[id]);
    }
    await publish(pool,99999,ids.map((player_id,i)=>({player_id,decimal:i+2})),
      Object.fromEntries(ids.map(id=>[id,'2099-01-01T00:00:00Z'])));
    await pool.query("INSERT INTO ltg_schedule VALUES(99999,2099,3,1)");
    assert.equal((await post('team/99999/join',{},headers)).statusCode,200);
    assert.equal((await post('team/99999/join',{},headers)).statusCode,409);
    const state = (await app.inject({url:'/api/team/99999',headers})).json();
    const payload = {...state,captain:ids[0],tournament_id:99999,roster:[0,1,3,4,5,6,7,8].map(i=>ids[i]),
      starters:[0,3,4,7].map(i=>ids[i])};
    assert.equal((await post('lineup/submit',payload,headers)).statusCode,200);
    assert.equal((await post('lineup/submit',payload,headers)).statusCode,409);
    const sent = [];
    for (let i=0;i<2;i++) await withdrawal(pool,99999,ids[1],async m=>sent.push(m));
    assert.equal(sent.length,1);
    assert.equal(sent[0].to,email);
    await assert.rejects(publish(pool,99999,ids.map((player_id,i)=>({player_id,decimal:20-i})),
      Object.fromEntries(ids.map(id=>[id,'2099-01-01T00:00:00Z']))));
    await pool.query("UPDATE ltg_fields SET starts_at=now()-interval '1 day' WHERE tournament_id=99999");
    await nextRound(pool,99999,2,Object.fromEntries(ids.map(id=>[id,'2099-01-02T00:00:00Z'])));
    await withdrawal(pool,99999,ids[0],async m=>sent.push(m));
    assert.equal(sent.length,1);
    const recorded = await pool.query('SELECT player_id FROM ltg_withdrawal_starts WHERE team_id=$1',[state.teamId]);
    assert.deepEqual(recorded.rows,[{player_id:ids[0]}]);
    const second = (await app.inject({url:'/api/team/99999',headers})).json();
    assert.deepEqual(second.starters,payload.starters);
    assert.equal(second.rosterLocked,true);
    assert.equal(second.captain, ids[0]);
    const changed = {...second,tournament_id:99999,captain:ids[3]};
    assert.equal((await post('lineup/submit',changed,headers)).statusCode,409);
    await publishResults(pool,99999,[{[ids[0]]:63, outside:60}]);
    const points = (await app.inject('/api/leaderboard/99999')).json().leaderboard[0];
    assert.equal(points.total,17.5);
    await pool.query("UPDATE tournaments SET status='completed' WHERE id=99999");
    await publishResults(pool,99999,[{[ids[0]]:63, outside:60}],{[ids[0]]:1});
    const final = (await app.inject('/api/leaderboard/99999')).json();
    assert.equal(final.leaderboard[0].total,42.5);
    assert.equal(final.final,true);
    const season = (await app.inject('/api/seasons/2099')).json();
    assert.equal(season.boards[0][0].total,42.5);
    assert.equal(season.boards[3][0].dropped,42.5);
    assert.equal(JSON.stringify(season).includes('@'),false);
    await post('auth/logout', {}, headers);
    assert.equal((await me()).statusCode, 401);
    await post('auth/request-link', { email: 'expired@example.invalid', event: 'https://other.invalid' });
    await pool.query("UPDATE ltg_links SET requested_at=now()-interval '2 days' WHERE email=$1", ['expired@example.invalid']);
    const expiredFragment = new URLSearchParams(links[1].hash.slice(1));
    assert.equal(links[1].origin, 'https://example.invalid');
    assert.equal(expiredFragment.has('event'), false);
    const expired = expiredFragment.get('token');
    assert.equal((await post('auth/verify-link', { token: expired })).statusCode, 400);
  } finally {
    await pool.query('ROLLBACK');
    await pool.end();
    await app.close();
  }
});
