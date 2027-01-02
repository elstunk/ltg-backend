import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import pg from 'pg';
import { registerLeagues } from '../src/routes/leagues.js';
import { publish } from '../src/lib/field.js';
import { publishResults } from '../src/lib/scoring.js';

test('private Cup uses existing lineups, freezes four seeds and leaves standings independent', {
  skip:!process.env.TEST_DATABASE_URL
}, async () => {
  const db = new pg.Client({connectionString:process.env.TEST_DATABASE_URL});
  const app = Fastify();
  await db.connect();
  try {
    await db.query('BEGIN');
    const {rows:users} = await db.query(`INSERT INTO users(email)
      SELECT 'cup-' || n || '@example.invalid' FROM generate_series(0,5) n RETURNING id,email`);
    app.decorate('pg',{pool:db});
    registerLeagues(app,request => users[Number(request.headers['x-cup-user'] ?? -1)]);
    const request = (method,url,user,payload) => app.inject({method,url,payload,
      headers:user == null ? {} : {'x-cup-user':String(user)}});
    const {rows:[created]} = await db.query(`WITH league AS (
      INSERT INTO ltg_leagues(commissioner_id,name) VALUES($1,'The Lumber Yard') RETURNING id
    ) INSERT INTO ltg_league_members(league_id,user_id,team_name)
      SELECT id,$1,$2 FROM league RETURNING league_id AS id`, [users[0].id,'Seed 1']);
    const league = created.id;
    const base = '/leagues/'+league;
    const members = [];
    const {rows:[commissioner]} = await db.query('SELECT id FROM ltg_league_members WHERE league_id=$1',[league]);
    members.push(commissioner.id);
    for (let i=1;i<5;i++) {
      const {rows:[member]} = await db.query(`INSERT INTO ltg_league_members(league_id,user_id,team_name)
        VALUES($1,$2,$3) RETURNING id`,[league,users[i].id,'Seed '+(i+1)]);
      members.push(member.id);
    }

    const events = [];
    const golfers = Array.from({length:8},(_,i) => 'cup-golfer-'+i);
    for (const golfer of golfers) await db.query('INSERT INTO players(player_id,name) VALUES($1,$1)',[golfer]);
    for (const [index,day] of [2,12].entries()) {
      const date = '2092-01-'+String(day).padStart(2,'0');
      const {rows:[event]} = await db.query(`INSERT INTO tournaments(name,start_date,end_date,status)
        VALUES($1,$2,$2,'upcoming') RETURNING id`,['Cup week '+(index+1),date]);
      events.push(event.id);
      await db.query('INSERT INTO ltg_schedule VALUES($1,2092,1,$2)',[event.id,index+1]);
      await db.query(`INSERT INTO tournament_players(tournament_id,player_id,source_url)
        SELECT $1,goal,'fixture' FROM unnest($2::text[]) goal`,[event.id,golfers]);
      await publish(db,event.id,golfers.map((player_id,i) => ({player_id,decimal:i+2})),
        Object.fromEntries(golfers.map(golfer => [golfer,date+'T13:00:00Z'])));
      await db.query('INSERT INTO ltg_league_events(league_id,tournament_id) VALUES($1,$2)',[league,event.id]);
    }
    const [semifinal,final] = events;
    assert.equal((await request('GET',base+'/cup?season=2092',5)).statusCode,404);
    assert.equal((await request('POST',base+'/cup',1,{season:2092,semifinal,final})).statusCode,403);
    assert.equal((await request('POST',base+'/cup',0,{season:2092,semifinal:final,final:semifinal})).statusCode,409);
    assert.equal((await request('POST',base+'/cup',0,{season:2092,semifinal,final})).statusCode,201);
    for (let i=0;i<4;i++)
      assert.equal((await request('PUT',base+'/cup/entry',i,{season:2092,join:true})).statusCode,200);
    assert.equal((await request('PUT',base+'/cup/entry',4,{season:2092,join:true})).statusCode,409);
    assert.deepEqual((await request('GET',base+'/cup?season=2092',0)).json().cup.entrants,members.slice(0,4));

    for (const event of events) {
      for (const user of users.slice(0,4)) await db.query(`INSERT INTO ltg_teams(tournament_id,user_id,roster,starters,captain,version)
        VALUES($1,$2,$3,$4,$5,1)`,[event,user.id,golfers,JSON.stringify({1:[golfers[0],golfers[2],golfers[3],golfers[6]]}),golfers[0]]);
    }
    const budget = base+'/start-budget?season=2092&segment=1';
    assert.equal((await request('GET',budget,5)).statusCode,404);
    const reserved = (await request('GET',budget,0)).json();
    assert.equal(reserved.remaining,2);
    assert.deepEqual(reserved.golfers.find(g => g.id===golfers[0]),
      {id:golfers[0],name:golfers[0],used:0,reserved:2});

    await db.query("UPDATE ltg_league_members SET joined_at=now()-interval '1 day' WHERE league_id=$1",[league]);
    for (const event of events) {
      await db.query("UPDATE ltg_fields SET starts_at=now()-interval '1 hour' WHERE tournament_id=$1",[event]);
      await db.query("UPDATE tournaments SET status='completed' WHERE id=$1",[event]);
      await publishResults(db,event,[Object.fromEntries(golfers.map(golfer => [golfer,70]))],{[golfers[0]]:1});
    }
    assert.equal((await request('PUT',base+'/cup/entry',0,{season:2092,join:false})).statusCode,409);
    const completed = (await request('GET',base+'/cup?season=2092',0)).json().cup;
    assert.equal(completed.complete,true);
    assert.deepEqual(completed.semifinals.map(match => match.winner),members.slice(0,2));
    assert.equal(completed.championship.winner,members[0]);
    assert.equal(completed.championship.leftPoints,completed.championship.rightPoints);
    assert.deepEqual((await request('GET',budget,0)).json().golfers.find(g => g.id===golfers[0]),
      {id:golfers[0],name:golfers[0],used:2,reserved:0});
    const board = (await request('GET',base+'?season=2092',0)).json().boards[1];
    assert(board.every(team => team.rank===1));
    assert.deepEqual(board[0].events.map(event => [event.id,event.dropped]),[[semifinal,true],[final,false]]);
  } finally {
    await app.close();
    await db.query('ROLLBACK');
    await db.end();
  }
});
