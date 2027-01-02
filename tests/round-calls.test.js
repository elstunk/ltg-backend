import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import pg from 'pg';
import { registerLeagues } from '../src/routes/leagues.js';
import { publish } from '../src/lib/field.js';
import { publishResults } from '../src/lib/scoring.js';

test('votes, round posts and Yardage Book each honor their reveal window', {
  skip:!process.env.TEST_DATABASE_URL
}, async () => {
  const db = new pg.Client({connectionString:process.env.TEST_DATABASE_URL});
  const app = Fastify();
  await db.connect();
  try {
    await db.query('BEGIN');
    const {rows:users} = await db.query(`INSERT INTO users(email)
      VALUES ('call-owner@example.invalid'),('call-member@example.invalid'),('call-outsider@example.invalid') RETURNING id`);
    app.decorate('pg',{pool:db});
    registerLeagues(app,req => users[Number(req.headers['x-call-user'] ?? -1)]);
    const request = (method,url,user,payload) => app.inject({method,url,payload,
      headers:user == null ? {} : {'x-call-user':String(user)}});
    const {rows:[created]} = await db.query(`WITH league AS (
      INSERT INTO ltg_leagues(commissioner_id,name) VALUES($1,'The Lumber Yard') RETURNING id
    ) INSERT INTO ltg_league_members(league_id,user_id,team_name)
      SELECT id,$1,$2 FROM league RETURNING league_id AS id`, [users[0].id,'The Oaks']);
    const league = created.id;
    const base = '/leagues/'+league;
    await db.query('INSERT INTO ltg_league_members(league_id,user_id,team_name) VALUES($1,$2,$3)',
      [league,users[1].id,'Fairway Crew']);
    const {rows:[event]} = await db.query("INSERT INTO tournaments(name,status) VALUES('Call Open','upcoming') RETURNING id");
    const golfers = Array.from({length:8},(_,i) => 'call-golfer-'+i);
    for (const golfer of golfers) await db.query('INSERT INTO players(player_id,name) VALUES($1,$1)',[golfer]);
    await db.query(`INSERT INTO tournament_players(tournament_id,player_id,source_url)
      SELECT $1,p,'fixture' FROM unnest($2::text[]) p`,[event.id,golfers]);
    await publish(db,event.id,golfers.map((player_id,i) => ({player_id,decimal:i+2})),
      Object.fromEntries(golfers.map(id => [id,'2094-06-02T12:00:00Z'])));
    await db.query('INSERT INTO ltg_schedule VALUES($1,2094,1,1)',[event.id]);
    await db.query('INSERT INTO ltg_league_events(league_id,tournament_id) VALUES($1,$2)',[league,event.id]);
    const yardage = base+'/tournaments/'+event.id+'/rounds/1/yardage';
    const original = {body:'Save a start for a major.',share:true,version:0};
    assert.equal((await request('PUT',yardage,0,original)).statusCode,409);
    const lineup = JSON.stringify({1:[golfers[0],golfers[2],golfers[3],golfers[6]]});
    for (const user of users.slice(0,2)) await db.query(`
      INSERT INTO ltg_teams(tournament_id,user_id,roster,starters,captain,version)
      VALUES($1,$2,$3,$4,$5,1)`,[event.id,user.id,golfers,lineup,golfers[0]]);
    assert.equal((await request('GET',yardage,0)).json().editable,true);
    const note = await request('PUT',yardage,0,original);
    assert.deepEqual(note.json().mine,{...original,version:1});
    assert.equal((await request('PUT',yardage,0,original)).statusCode,409);
    assert.equal((await request('PUT',yardage,1,{...original,body:'Keep this private.',share:false})).statusCode,200);
    assert.equal((await request('GET',yardage,2)).statusCode,404);
    assert.deepEqual((await request('GET',yardage,1)).json().shared,[]);
    assert(!JSON.stringify((await request('GET',yardage,1)).json()).includes(original.body));
    const call = base+'/tournaments/'+event.id+'/rounds/1/call';
    const general = base+'/messages';
    const thread = general+'?event='+event.id+'&round=1';
    assert.equal((await request('GET',call,2)).statusCode,404);
    assert.equal((await request('GET',thread,0)).statusCode,404);
    const preview = (await request('GET',call,0)).json().call;
    const pair = golfers.slice(0,2);
    assert(preview.open);
    assert.deepEqual(preview.golfers.map(g => g.id),pair);
    assert.equal((await request('PUT',call,0,{pair:pair.slice().reverse(),player:pair[0]})).statusCode,409);
    assert.equal((await request('PUT',call,0,{pair,player:pair[0]})).statusCode,200);
    assert.equal((await request('PUT',call,1,{pair,player:pair[1]})).statusCode,200);
    for (const user of [0,1]) {
      const pending = (await request('GET',call,user)).json().call;
      assert.equal(pending.pick,pair[user]);
      assert.deepEqual(pending.golfers.map(g => g.votes),[null,null]);
      assert.deepEqual(pending.tally,[]);
    }

    const before = new Date(Date.now()-3600000).toISOString();
    await db.query('UPDATE ltg_fields SET starts_at=$2,tee_times=$3 WHERE tournament_id=$1',
      [event.id,before,JSON.stringify(Object.fromEntries(golfers.map(id => [id,before])))]);
    assert.equal((await request('GET',yardage,0)).json().editable,false);
    assert.equal((await request('PUT',yardage,0,{...original,version:1})).statusCode,409);
    assert.deepEqual((await request('GET',yardage,1)).json().shared,[]);
    const locked = (await request('GET',call,0)).json().call;
    assert.equal(locked.open,false);
    assert.deepEqual(locked.golfers.map(g => g.votes),[1,1]);
    assert.equal((await request('PUT',call,0,{pair,player:pair[1]})).statusCode,409);
    assert.equal((await request('GET',thread,2)).statusCode,404);
    const post = {key:'6ae39727-4496-493b-b697-d657020bd091',body:'Calling it now.'};
    const sent = await request('POST',thread,0,post);
    assert.equal(sent.statusCode,201);
    assert.equal((await request('POST',thread,0,post)).json().id,sent.json().id);
    assert.equal((await request('POST',general,0,post)).statusCode,409);
    assert.deepEqual((await request('GET',general,1)).json().posts,[]);
    assert.equal((await request('GET',thread,1)).json().posts[0].body,post.body);

    await publishResults(db,event.id,[{[pair[0]]:68,[pair[1]]:70}]);
    const publishedNotes = await request('GET',yardage,1);
    assert.equal(publishedNotes.headers['cache-control'],'private, no-store');
    assert.equal(publishedNotes.json().scored,true);
    assert.deepEqual(publishedNotes.json().shared.map(n=>n.body),[original.body]);
    assert(!JSON.stringify((await request('GET',yardage,0)).json()).includes('Keep this private.'));
    const scored = (await request('GET',call,0)).json().call;
    assert.equal(scored.winner,pair[0]);
    assert.deepEqual(scored.golfers.map(g => g.strokes),[68,70]);
    assert.deepEqual(scored.tally.map(team => [team.correct,team.decided]),[[1,1],[0,1]]);
    await publishResults(db,event.id,[{[pair[0]]:68,[pair[1]]:68}]);
    const tied = (await request('GET',call,0)).json().call;
    assert.equal(tied.result,'tie');
    assert.deepEqual(tied.tally,[]);
  } finally {
    await app.close();
    await db.query('ROLLBACK');
    await db.end();
  }
});
