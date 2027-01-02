import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import pg from 'pg';
import { registerLeagues } from '../src/routes/leagues.js';
import { registerTeams } from '../src/routes/teams.js';
import { scoreTeamGolfers, scoreTeams } from '../src/lib/scoring.js';
import { publish } from '../src/lib/field.js';

const roster = ['league-0','league-1','league-3','league-4','league-5','league-6','league-7','league-8'];
const starters = ['league-0','league-3','league-4','league-7'];
const regulation = [{ 'league-0':63,'league-1':60 },{ 'league-1':60 }];
const finishes = { 'league-0':1, 'league-1':2 };
const lineup = {id:1,roster,captain:roster[0],starters:{1:starters,2:['league-1',...starters.slice(1)]}};

test('golfer history reconciles captain and bench finish credits to the scoring engine', () => {
  const details = scoreTeamGolfers(lineup,regulation,finishes);
  const captain = details.golfers[0];
  assert.deepEqual(captain,{
    id:'league-0',started:true,captain:true,points:42.5,roundPoints:17.5,finishBonus:25,captainExtra:8.5
  });
  const total = details.golfers.reduce((sum,golfer) => sum+golfer.points,0);
  assert.equal(total,scoreTeams([lineup],regulation,finishes)[0].total);
  assert.equal(total,72.5);
  assert.equal(details.golfers.find(g => g.id === 'league-8').started,false);
});

test('league creation, private invitations, tournament selection and team golfer history', {
  skip: !process.env.TEST_DATABASE_URL
}, async () => {
  const db = new pg.Client({connectionString:process.env.TEST_DATABASE_URL});
  const app = Fastify();
  await db.connect();
  try {
    await db.query('BEGIN');
    const {rows:users} = await db.query(`INSERT INTO users(email) VALUES
      ('commissioner@example.invalid'),('manager@example.invalid'),('outsider@example.invalid')
      RETURNING id,email`);
    app.decorate('pg', {pool:db});
    const account = req => users[Number(req.headers['x-test-manager'] ?? -1)];
    registerLeagues(app, account);
    registerTeams(app, account);
    const request = (method,url,manager,payload) => app.inject({method,url,payload,
      headers:manager == null ? {} : {'x-test-manager':String(manager)}});
    const created = await request('POST','/leagues',0,{name:'Pine League',teamName:'Fairway Club'});
    assert.equal(created.statusCode,201);
    const path = '/leagues/' + created.json().id;
    assert.equal((await request('GET',path,null)).statusCode,401);
    assert.equal((await request('GET',path,2)).statusCode,404);
    assert.equal((await request('POST',path+'/join',2,{teamName:'Uninvited'})).statusCode,404);
    assert.equal((await request('POST',path+'/invitations',0,{email:users[1].email})).statusCode,200);
    assert.equal((await request('GET','/leagues',1)).json().invitations.length,1);
    const joined = await request('POST',path+'/join',1,{teamName:'The Pines'});
    assert.equal(joined.statusCode,201);
    const first = (await request('GET',path,0)).json();
    assert.equal(first.teams.length,2);
    assert.deepEqual(first.events,[]);
    assert(!JSON.stringify(first).includes('@'));
    assert.equal((await request('GET',path+'/settings',1)).statusCode,403);
    await request('PATCH',path+'/settings',0,{name:'Pine League',announcement:'First tee soon',invitations_open:true});

    const {rows:[{id:event}]} = await db.query("INSERT INTO tournaments(name,status) VALUES('League Open','upcoming') RETURNING id");
    const golfers = Array.from({length:10},(_,i)=>'league-'+i);
    for (const golfer of golfers) {
      await db.query('INSERT INTO players(player_id,name) VALUES ($1,$1)',[golfer]);
      await db.query("INSERT INTO tournament_players(tournament_id,player_id,source_url) VALUES ($1,$2,'fixture')",[event,golfer]);
    }
    await publish(db,event,golfers.map((player_id,i)=>({player_id,decimal:i+2})),
      Object.fromEntries(golfers.map(golfer=>[golfer,'2094-01-01T12:00:00Z'])));
    await db.query('INSERT INTO ltg_schedule VALUES ($1,2094,1,1)',[event]);
    const choose = path+'/tournaments/'+event;
    assert.equal((await request('PATCH',choose,1,{enabled:true})).statusCode,403);
    assert.equal((await request('PATCH',choose,0,{enabled:true})).statusCode,200);
    const selected = (await request('GET',path,1)).json();
    assert.equal(selected.announcement,'First tee soon');
    assert.deepEqual(selected.events.map(row=>row.id),[event]);

    for (const user of [users[1],users[2]])
      await db.query(`INSERT INTO ltg_teams(tournament_id,user_id,roster,starters,captain,version)
        VALUES ($1,$2,$3,$4,$5,1)`, [event,user.id,roster,JSON.stringify(lineup.starters),lineup.captain]);
    const teamPath = path+'/teams/'+joined.json().id;
    const history = '/team/golfers/league-0/history';
    assert.equal((await request('GET',history,null)).statusCode,401);
    assert.deepEqual((await request('GET',history,1)).json().events,[]);
    assert.equal((await request('GET',teamPath,2)).statusCode,404);
    assert.equal((await request('GET',teamPath,0)).json().entries.length,0);
    assert.equal((await request('GET',teamPath,1)).json().entries[0].roster.length,8);
    await db.query("UPDATE ltg_league_members SET joined_at=now()-interval '1 day' WHERE league_id=$1",[first.id]);
    await db.query("UPDATE ltg_fields SET starts_at=now()-interval '1 hour' WHERE tournament_id=$1",[event]);
    const live = (await request('GET',teamPath,0)).json().entries[0];
    assert.equal(live.roster.length,8);
    assert.equal('starters' in live,false);
    assert.deepEqual(live.golferResults,[]);
    assert.equal((await request('PATCH',choose,0,{enabled:false})).statusCode,409);

    await db.query("UPDATE tournaments SET status='completed' WHERE id=$1",[event]);
    await db.query("INSERT INTO ltg_results(tournament_id,regulation,finishes) VALUES ($1,$2,$3)",
      [event,JSON.stringify(regulation),JSON.stringify(finishes)]);
    await db.query(`INSERT INTO ltg_withdrawal_starts(team_id,player_id)
      SELECT id,'league-8' FROM ltg_teams WHERE tournament_id=$1 AND user_id=$2`, [event,users[1].id]);
    const final = (await request('GET',teamPath,0)).json().entries[0];
    assert.equal(final.points,72.5);
    assert.equal(final.golferResults.find(g=>g.id==='league-0').captainExtra,8.5);
    assert.equal(final.golferResults.find(g=>g.id==='league-8').started,true);
    const personal = await request('GET',history,1);
    assert.equal(personal.headers['cache-control'],'private, no-store');
    assert.deepEqual(personal.json().events,[{
      eventId:event,name:'League Open',season:2094,segment:1,started:true,captain:true,points:42.5,
      roundPoints:17.5,finishBonus:25,captainExtra:8.5
    }]);
    assert.deepEqual((await request('GET',history,0)).json().events,[]);
    const withdrawal = (await request('GET','/team/golfers/league-8/history',1)).json().events[0];
    assert.equal(withdrawal.started,true);
    assert.equal(withdrawal.points,0);
    const board = (await request('GET',path,0)).json().boards[0];
    assert.deepEqual(board.map(row=>row.manager),[joined.json().id]);
    assert.equal(board[0].total,final.points);
  } finally {
    await app.close();
    await db.query('ROLLBACK');
    await db.end();
  }
});
