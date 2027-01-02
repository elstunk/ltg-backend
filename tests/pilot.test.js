import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import pg from 'pg';
import { accessRoutes } from '../src/routes/access.js';
import { buildLeaderboardRoutes } from '../src/routes/leaderboard.js';
import { publish } from '../src/lib/field.js';
import { installPilotGate, pilotSession } from '../src/lib/pilot-access.js';
import { publishResults } from '../src/lib/scoring.js';

test('pilot mode fails closed with an incomplete list', async () => {
  const app = Fastify();
  app.decorate('pg', {pool: {}});
  app.register(accessRoutes, {pilotMode: true, pilotEmails: 'only@example.invalid'});
  await assert.rejects(app.ready(), /exactly ten/);
  await app.close();
});

test('ten invited managers play a disposable pilot event', {
  skip: !process.env.TEST_DATABASE_URL
}, async () => {
  const db = new pg.Client({connectionString: process.env.TEST_DATABASE_URL});
  const app = Fastify();
  const emails = Array.from({length: 10}, (_, i) => `pilot${i}@example.invalid`);
  const players = Array.from({length: 10}, (_, i) => `pilot-golfer-${i}`);
  const links = new Map();
  const event = 87001;
  await db.connect();
  try {
    await db.query('BEGIN');
    await db.query("INSERT INTO tournaments (id,name,status) VALUES ($1,'Local Pilot Open','upcoming')", [event]);
    await db.query("INSERT INTO players(player_id,name) SELECT id,id FROM unnest($1::text[]) id", [players]);
    await db.query("INSERT INTO tournament_players(tournament_id,player_id,source_url) SELECT $1,id,'pilot fixture' FROM unnest($2::text[]) id", [event, players]);
    await db.query('INSERT INTO ltg_schedule VALUES ($1,2096,1,1)', [event]);
    await publish(db, event, players.map((player_id,i) => ({player_id,decimal:i+2})),
      Object.fromEntries(players.map(id => [id,'2096-01-01T10:00:00Z'])));

    const origin = new URL('https://pilot.example.invalid');
    const session = pilotSession(origin);
    app.decorate('pg', {pool: db});
    installPilotGate(app, db, session, origin, emails);
    app.get('/', async () => ({ok:true}));
    app.get('/auth/login', async () => ({ok:true}));
    await app.register(accessRoutes, {
      prefix: '/api', frontend: origin.href, pilotSession: session,
      pilotMode: true, pilotEmails: emails.join(','),
      send: async (email,url) => { links.set(email,new URL(url)); return {ok:true}; }
    });
    await app.register(buildLeaderboardRoutes, {prefix:'/api'});
    const post = (url,payload,headers) => app.inject({method:'POST',url:'/api/'+url,payload,headers});
    assert.equal((await app.inject('/api/seasons')).statusCode,401);
    assert.equal((await app.inject('/')).headers.location,'/auth/login');
    assert.equal((await app.inject('/auth/login')).statusCode,200);
    assert.equal((await post('auth/request-link', {email:emails[0]}, {origin:'https://outside.example.invalid'})).statusCode,403);
    const outsider = 'outsider@example.invalid';
    const blocked = await app.inject({method:'POST',url:'/api/auth/request-link',
      remoteAddress:'192.0.2.10',payload:{email:outsider}});
    assert.equal(blocked.statusCode, 200);
    assert.equal(links.has(outsider), false);

    const entryIds = [];
    let managerHeaders;
    const roster = [0,1,3,4,5,6,7,8].map(i => players[i]);
    for (const [index,email] of emails.entries()) {
      assert.equal((await post('auth/request-link', {email, event:String(event)})).statusCode, 200);
      const fragment = new URLSearchParams(links.get(email).hash.slice(1));
      const verified = await post('auth/verify-link', {token:fragment.get('token')});
      assert.equal(verified.statusCode,200);
      const cookie = verified.headers['set-cookie'];
      assert.match(cookie,/^__Host-ltg_pilot_session=[\w-]{43};/);
      assert.match(cookie,/HttpOnly/);
      assert.match(cookie,/Secure/);
      const headers = {cookie:cookie.split(';')[0]};
      managerHeaders = headers;
      assert.equal((await app.inject({url:'/api/me',headers})).statusCode,200);
      assert.equal((await app.inject({url:'/api/me',headers:{authorization:'Bearer '+verified.json().token}})).statusCode,401);
      assert.equal((await post(`team/${event}/join`,{},headers)).statusCode,200);
      const team = (await app.inject({url:`/api/team/${event}`,headers})).json();
      const sequence = index % 2 ? [1,4,6,8] : [0,3,5,7];
      const saved = await post('lineup/submit', {...team,tournament_id:event,roster,
        starters:sequence.map(i => players[i]),captain:players[sequence[0]]},headers);
      assert.equal(saved.statusCode,200);
      entryIds.push(saved.json().entry_id);
    }
    assert.equal(links.size,10);
    assert.equal(new Set(entryIds).size,10);
    await db.query("UPDATE ltg_fields SET starts_at=now()-interval '1 day' WHERE tournament_id=$1", [event]);
    await db.query("UPDATE tournaments SET status='completed' WHERE id=$1", [event]);
    await publishResults(db,event,[{[players[0]]:60,[players[1]]:62}],{[players[0]]:1});
    assert.equal((await app.inject('/api/leaderboard/'+event)).statusCode,401);
    const board = (await app.inject({url:'/api/leaderboard/'+event,headers:managerHeaders})).json();
    assert.equal(board.final,true);
    assert.equal(board.leaderboard.length,10);
    assert.equal(board.leaderboard[0].total,50);
    const season = (await app.inject({url:'/api/seasons/2096',headers:managerHeaders})).json();
    assert.equal(season.boards[0].length,10);
    assert.equal(season.boards[1][0].total,0);
    const logout = await post('auth/logout', {}, managerHeaders);
    assert.equal(logout.json().redirectToLogin,true);
    assert.match(logout.headers['set-cookie'],/Max-Age=0/);
    assert.equal((await app.inject({url:'/api/me',headers:managerHeaders})).statusCode,401);
  } finally {
    await app.close();
    await db.query('ROLLBACK');
    await db.end();
  }
});
