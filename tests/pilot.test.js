import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import pg from 'pg';
import { accessRoutes } from '../src/routes/access.js';
import { buildLeaderboardRoutes } from '../src/routes/leaderboard.js';
import { preparePilotEvent } from '../src/lib/pilot-intake.js';
import tournament from '../src/routes/tournament.js';
import { installPilotGate, pilotSession } from '../src/lib/pilot-access.js';
import { signInDestination } from '../src/lib/pilot-pages.js';
import { publishResults } from '../src/lib/scoring.js';

test('pilot mode fails closed with an incomplete list', async () => {
  const app = Fastify();
  app.decorate('pg', {pool: {}});
  app.register(accessRoutes, {pilotMode: true, pilotEmails: 'only@example.invalid'});
  await assert.rejects(app.ready(), /exactly ten/);
  await app.close();
});

test('pilot sign-in destinations stay on member pages', () => {
  assert.equal(signInDestination('/leagues/7/compare?event=14&season=2027#rosters'),
    '/leagues/7/compare?event=14&season=2027#rosters');
  for (const invalid of ['//outside.example.invalid','https://outside.example.invalid',
    '/api/leagues/7','/auth/verify','/leagues/7/../settings','/lineup/a\\b']) {
    assert.equal(signInDestination(invalid),null);
  }
});

test('ten invited managers play a disposable pilot event', {
  skip: !process.env.TEST_DATABASE_URL
}, async () => {
  const db = new pg.Client({connectionString: process.env.TEST_DATABASE_URL});
  const app = Fastify();
  const emails = Array.from({length: 10}, (_, i) => `pilot${i}@example.invalid`);
  const players = Array.from({length: 10}, (_, i) => `pilot-golfer-${i}`);
  const links = new Map();
  await db.connect();
  try {
    await db.query('BEGIN');
    const opens = '2096-01-01T10:00:00Z';
    const intake = {
      event: {name:'Local Pilot Open',source:'disposable fixture',opens},
      golfers: players.map((id,index) => ({id,name:id,winOdds:index+2,teeTime:opens}))
    };
    const {id:event,count} = await preparePilotEvent(db,intake);
    assert.equal(count,10);
    await assert.rejects(preparePilotEvent(db,intake), /already registered/);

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
    await app.register(tournament, {prefix:'/api'});
    const post = (url,payload,headers) => app.inject({method:'POST',url:'/api/'+url,payload,headers});
    assert.equal((await app.inject('/api/seasons')).statusCode,401);
    assert.equal((await app.inject('/')).headers.location,'/auth/login');
    const destination = '/leagues/7/compare?event=14&season=2027';
    assert.equal((await app.inject(destination)).headers.location,'/auth/login?' + new URLSearchParams({next:destination}));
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
      assert.equal((await post('auth/request-link', {email, event:String(event),
        next:index===0 ? destination : 'https://outside.example.invalid'})).statusCode, 200);
      const fragment = new URLSearchParams(links.get(email).hash.slice(1));
      assert.equal(fragment.get('next'),index===0 ? destination : null);
      assert.equal(fragment.get('event'),String(event));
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
      if (index === 0) {
        const research = (await app.inject({url:`/api/tournament/${event}/research`,headers})).json();
        assert.equal(research.submission_enabled,true);
        assert.equal(research.meta.name,'Local Pilot Open');
        assert.equal(research.player_form.length,10);
        assert.deepEqual(['A','B','C'].map(tier => research.player_form.filter(p => p.tier === tier).length), [3,4,3]);
      }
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
