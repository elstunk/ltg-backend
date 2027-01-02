// Standalone subprocess for the companion frontend browser test. Loopback only.
import { createInterface } from 'node:readline';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import pg from 'pg';
import { accessRoutes } from '../src/routes/access.js';
import tournament from '../src/routes/tournament.js';
import leaderboard from '../src/routes/leaderboard.js';
import { publish, nextRound, withdrawal, confirmCut } from '../src/lib/field.js';
import { publishResults } from '../src/lib/scoring.js';
import { practiceFixture } from './practice-fixture.js';

const host = process.env.LTG_TEST_SOCKET;
assert(host?.startsWith('/tmp/'));
const db = new pg.Client({host,port:5432,user:process.env.LTG_TEST_USER,database:'ltg_handoff',ssl:false});
const app = Fastify();
const origin = process.env.PREVIEW_URL ?? 'http://127.0.0.1:4218';
assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin));
let link;
await db.connect();
try {
  await db.query('BEGIN');
  const ids = Array.from({length:10},(_,i)=>'fixture'+i);
  const times = Object.fromEntries(ids.map(id=>[id,'2099-01-01T10:00:00Z']));
  for (const id of ids) await db.query('INSERT INTO players(player_id,name) VALUES($1,$1)',[id]);
  for (let n=1;n<=4;n++) {
    await db.query("INSERT INTO tournaments(id,name,status) VALUES($1,$2,'upcoming')",[n,'Local Open '+n]);
    await db.query('INSERT INTO ltg_schedule VALUES($1,2099,1,$1)',[n]);
    await db.query("INSERT INTO tournament_players(tournament_id,player_id,source_url) SELECT $1,id,'fixture' FROM unnest($2::text[]) id",[n,ids]);
    await publish(db,n,ids.map((player_id,i)=>({player_id,decimal:i+2})),times);
  }
  app.decorate('pg',{pool:db});
  await app.register(cors,{origin});
  await app.register(accessRoutes,{prefix:'/api',frontend:origin,send:async (_,url)=>{
    link=url;
    return {ok:true};
  }});
  for (const plugin of [tournament,leaderboard]) await app.register(plugin,{prefix:'/api'});
  app.get('/fixture-link', async (_,reply)=>reply.redirect(link));
  await app.listen({host:'127.0.0.1',port:3318});
  console.log('ready');
  for await (const cmd of createInterface({input:process.stdin})) {
    if (cmd==='stop') break;
    if (cmd==='login') {
      // Keep the fake link in the browser via a single local redirect.
      assert(link);
      console.log('ok');
      continue;
    }
    if (cmd==='league') {
      const {rows:[owner]} = await db.query("SELECT id FROM users WHERE email='mobile@example.invalid'");
      const {rows:[rival]} = await db.query("INSERT INTO users(email) VALUES('rival@example.invalid') RETURNING id");
      await db.query("INSERT INTO ltg_leagues(id,commissioner_id,name) VALUES(100,$1,'Practice League')",[owner.id]);
      await db.query(`INSERT INTO ltg_league_members(league_id,user_id,team_name,joined_at)
        VALUES(100,$1,'My Practice Team',now()-interval '1 day'),
          (100,$2,'Fixture Rival',now()-interval '1 day')`,[owner.id,rival.id]);
      await db.query('INSERT INTO ltg_league_events(league_id,tournament_id) SELECT 100,id FROM tournaments WHERE id BETWEEN 1 AND 4');
      await db.query(`INSERT INTO ltg_teams(tournament_id,user_id,roster,starters,captain,version)
        VALUES(1,$1,$2,'{"1":["fixture2","fixture3","fixture4","fixture8"]}','fixture2',1)`,
      [rival.id,[ids[0],...ids.slice(2,9)]]);
    } else if (cmd==='withdraw') {
      let sent=0;
      await withdrawal(db,1,ids[1],async()=>{sent++;});
      assert.equal(sent,1);
    } else if (cmd==='lock') {
      await db.query("UPDATE tournaments SET status='live' WHERE id=1");
      await db.query(`UPDATE ltg_fields SET starts_at=now()-interval '1 minute',
        tee_times=tee_times || '{"fixture0":"2020-01-01T00:00:00Z"}',revision=revision+1 WHERE tournament_id=1`);
    } else if (cmd==='advance') {
      await publishResults(db,1,[{fixture0:63,fixture2:60}]);
      assert.equal(await confirmCut(db,1,[ids[3]],1),true);
      assert.equal(await confirmCut(db,1,[ids[3]],1),false);
      const { fixture3: omitted, ...nextTimes } = times;
      await nextRound(db,1,2,{...nextTimes, fixture5:'2020-01-01T00:00:00Z'});
    } else if (cmd==='withdraw-live') {
      await withdrawal(db,1,ids[7],async()=>assert.fail('No post-start email'));
      const recorded = await db.query('SELECT player_id FROM ltg_withdrawal_starts WHERE player_id=$1',[ids[7]]);
      assert.equal(recorded.rowCount,1);
    } else if (cmd==='finish') {
      await db.query("UPDATE tournaments SET status='completed' WHERE id=1");
      await publishResults(db,1,[{fixture0:63,fixture2:60},{fixture0:60}],{fixture0:1});
    } else if (cmd==='finish-second') {
      await db.query("UPDATE ltg_fields SET starts_at=now()-interval '1 minute' WHERE tournament_id=2");
      await db.query("UPDATE tournaments SET status='completed' WHERE id=2");
      await publishResults(db,2,[{fixture0:60,fixture2:60}],{fixture2:1});
    } else if (cmd==='practice') {
      const fixture = process.env.LTG_TEST_PRACTICE ?
        JSON.parse(await readFile(process.env.LTG_TEST_PRACTICE,'utf8')) : practiceFixture();
      await db.query('INSERT INTO ltg_practice_events(league_id,fixture) VALUES (100,$1)',[fixture]);
    } else throw new Error('Unknown fixture command');
    console.log('ok');
  }
} finally {
  await app.close();
  await db.query('ROLLBACK');
  await db.end();
}
