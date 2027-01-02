import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import pg from 'pg';
import { registerLeagues } from '../src/routes/leagues.js';
import { registerTeams } from '../src/routes/teams.js';
import { scoreTeamGolfers, scoreTeams, publishResults } from '../src/lib/scoring.js';
import { publish } from '../src/lib/field.js';
import { practiceTiers } from '../src/lib/practice.js';
import { practiceFixture } from './practice-fixture.js';
import { benchReceipts, chalkBenchmark } from '../src/lib/league-stats.js';

const roster = ['league-0','league-1','league-3','league-4','league-5','league-6','league-7','league-8'];
const starters = ['league-0','league-3','league-4','league-7'];
const regulation = [{ 'league-0':63,'league-1':60 },{ 'league-1':60 }];
const finishes = { 'league-0':1, 'league-1':2 };
const lineup = {id:1,roster,captain:roster[0],starters:{1:starters,2:['league-1',...starters.slice(1)]}};

test('Bench Receipt uses recorded tee locks, available starts and captain weighting', () => {
  const team = {...lineup,roster:[
    {id:'league-0',name:'Captain',tier:'A'},
    {id:'league-1',name:'Bench A',tier:'A'},
    {id:'league-5',name:'Bench B',tier:'B'}
  ]};
  const scores = [{'league-0':63,'league-1':61,'league-5':60}];
  const sheets = {1:{openedAt:'2099-01-01T11:00:00Z',teeTimes:{
    'league-0':'2099-01-01T12:00:00Z','league-1':'2099-01-01T12:00:00Z','league-5':'2099-01-01T12:00:00Z'
  }}};
  assert.deepEqual(benchReceipts(team,scores,sheets,{1:{'league-1':2}}),[{round:1,verified:true,best:{
    incoming:'Bench A',outgoing:'Captain',gain:0.5,brought:18,replaced:17.5,costsStart:true,remaining:0
  }}]);
  assert.equal(benchReceipts(team,scores,sheets,{1:{'league-1':3}})[0].best,null);
  assert.equal(benchReceipts(team,scores,sheets,{1:{}},{},{'league-1':1})[0].best,null);
  assert.equal(benchReceipts(team,scores,{},{} )[0].verified,false);
  sheets[1].teeTimes['league-1']='2099-01-01T10:30:00Z';
  assert.equal(benchReceipts(team,scores,sheets,{1:{}})[0].best,null);
});

test('Chalk uses most-started golfers by tier and keeps an elected captain across rounds', () => {
  const named = roster.map((id,i)=>({id,name:id,tier:i<2?'A':i<6?'B':'C'}));
  const team = {...lineup,roster:named};
  const comparison = {...team,id:2,starters:{1:starters,2:starters}};
  assert.equal(chalkBenchmark([team],regulation,finishes),null);
  const chalk = chalkBenchmark([team,comparison],regulation,finishes);
  assert.equal(chalk.captain,roster[0]);
  assert.deepEqual(chalk.rounds[0].golfers.map(g=>[g.id,g.votes]),starters.map(id=>[id,2]));
  assert.deepEqual(chalk.rounds[1].golfers.map(g=>g.id),starters);
  assert.equal(chalk.total,42.5);
});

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
  const byRound = scoreTeamGolfers(lineup,regulation,finishes,{includeDaily:true});
  assert.deepEqual(byRound.golfers[0].daily,[17.5,0]);
  assert.equal(byRound.golfers[0].finishBonus,25);
  assert.deepEqual(byRound.golfers.find(g=>g.id==='league-8').daily,[0,0]);
  assert.deepEqual(byRound.golfers[0].rounds,[{strokes:63,started:true},{strokes:null,started:false}]);
  const carried = scoreTeamGolfers(lineup,[...regulation,{'league-1':65}],null,{includeDaily:true});
  assert.deepEqual(carried.golfers[1].rounds,[
    {strokes:60,started:false},{strokes:60,started:true},{strokes:65,started:true}
  ]);
  assert.deepEqual(carried.golfers[1].daily,[0,20,20]);
  assert.deepEqual(carried.golfers.find(g=>g.id==='league-3').rounds[1],{strokes:null,started:true});
});

test('single league, private invitations, tournament selection and team golfer history', {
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
    const {rows:[created]} = await db.query(`WITH league AS (
      INSERT INTO ltg_leagues(commissioner_id,name) VALUES($1,'The Lumber Yard') RETURNING id
    ) INSERT INTO ltg_league_members(league_id,user_id,team_name)
      SELECT id,$1,$2 FROM league RETURNING league_id AS id`, [users[0].id,'Fairway Club']);
    assert.equal((await request('POST','/leagues',0,{name:'Second League',teamName:'Another Team'})).statusCode,404);
    const {rows:[other]} = await db.query(`WITH other AS (
      INSERT INTO ltg_leagues(commissioner_id,name) VALUES($1,'Old Test League') RETURNING id
    ) INSERT INTO ltg_league_members(league_id,user_id,team_name)
      SELECT id,$1,'Old Team' FROM other RETURNING league_id`,[users[0].id]);
    assert.equal((await request('GET','/leagues/'+other.league_id,0)).statusCode,404);
    assert.deepEqual((await request('GET','/leagues',0)).json().leagues.map(league=>league.id),[created.id]);
    const path = '/leagues/' + created.id;
    assert.equal((await request('GET',path,null)).statusCode,401);
    assert.equal((await request('GET',path,2)).statusCode,404);
    assert.equal((await request('POST',path+'/join',2,{teamName:'Uninvited'})).statusCode,404);
    assert.equal((await request('POST',path+'/invitations',0,{email:users[1].email})).statusCode,200);
    assert.equal((await request('GET','/leagues',1)).json().invitations.length,1);
    const joined = await request('POST',path+'/join',1,{teamName:'The Pines'});
    assert.equal(joined.statusCode,201);
    const messages = path+'/messages';
    const post = {key:'12345678-abcd-4abc-8abc-abcdef012345',body:'Good luck this week.'};
    assert.equal((await request('GET',messages,null)).statusCode,401);
    assert.equal((await request('GET',messages,2)).statusCode,404);
    assert.equal((await request('POST',messages,2,post)).statusCode,404);
    assert.equal((await request('POST',messages,1,{...post,body:'   '})).statusCode,400);
    const published = await request('POST',messages,1,post);
    assert.equal(published.statusCode,201);
    assert.equal((await request('POST',messages,1,post)).json().id,published.json().id);
    const boardMessages = await request('GET',messages,0);
    assert.equal(boardMessages.headers['cache-control'],'private, no-store');
    assert.deepEqual(boardMessages.json(),{posts:[published.json()],before:null});
    assert.deepEqual((await request('GET',messages+'?before='+published.json().id,0)).json().posts,[]);
    assert.equal((await request('GET',messages+'?before=0',0)).statusCode,400);
    const logo = 'iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAIAAABt+uBvAAAAj0lEQVR42u3QMQ0AAAgDsMnAASLw7wsHnFxNqqCpaQ5RIEiQIEGCBAkShCBBggQJEiRIEIIECRIkSJAgQQgSJEiQIEGCBAlCkCBBggQJEiQIQYIECRIkSJAgBAkSJEiQIEGCBCFIkCBBggQJEoQgQYIECRIkSBCCBAkSJEiQIEGCECRIkCBBggQJQpAgQX8WTEQpALdWPM0AAAAASUVORK5CYII=';
    const ownTeam = path+'/teams/'+joined.json().id;
    assert.equal((await request('PUT',ownTeam+'/logo',0,{logo})).statusCode,404);
    assert.equal((await request('PUT',ownTeam+'/logo',1,{logo:'not a PNG'})).statusCode,400);
    assert.equal((await request('PUT',ownTeam+'/logo',1,{logo})).statusCode,200);
    const logoView = await request('GET',ownTeam,0);
    assert.equal(logoView.headers['cache-control'],'private, no-store');
    assert.equal(logoView.json().logo,logo);
    assert.equal((await request('GET',ownTeam,2)).statusCode,404);
    const logosPath = path+'/team-logos';
    assert.equal((await request('GET',logosPath,null)).statusCode,401);
    assert.equal((await request('GET',logosPath,2)).statusCode,404);
    const badges = await request('GET',logosPath,0);
    assert.equal(badges.headers['cache-control'],'private, no-store');
    assert.deepEqual(badges.json().logos,{[joined.json().id]:logo});
    assert.equal((await request('GET',path,0)).json().teams.find(team=>team.id===joined.json().id).has_logo,true);
    const replay = path+'/practice';
    const fixture = practiceFixture();
    await db.query('INSERT INTO ltg_practice_events(league_id,fixture) VALUES ($1,$2)',[created.id,fixture]);
    assert.equal((await request('GET',replay,null)).statusCode,401);
    assert.equal((await request('GET',replay,2)).statusCode,404);
    assert.equal((await request('GET',replay,1)).json().teams.length,12);
    assert.deepEqual((await request('GET',replay,1)).json().lows,[]);
    const tiers = practiceTiers(fixture);
    const practiceRoster = ['A','B','C'].flatMap((tier,index) =>
      fixture.golfers.filter(p=>tiers[p.id]===tier).slice(0,[2,4,2][index]).map(p=>p.id));
    const picks = {roster:practiceRoster,starters:[0,2,3,6].map(i=>practiceRoster[i]),captain:practiceRoster[0],round:1,version:0};
    const practiceRound = replay+'/round';
    const practiceLineup = replay+'/lineup';
    assert.equal((await request('POST',practiceRound,1,{...picks,captain:null})).statusCode,409);
    assert.equal((await request('POST',practiceRound,1,{...picks,roster:practiceRoster.slice(0,7)})).statusCode,409);
    assert.equal((await request('POST',practiceRound,1,{...picks,starters:practiceRoster.slice(0,4)})).statusCode,409);
    assert.equal((await request('PUT',practiceLineup,2,picks)).statusCode,404);
    assert.equal((await request('PUT',practiceLineup,1,{...picks,captain:null})).statusCode,409);
    const saved = await request('PUT',practiceLineup,1,picks);
    assert.equal(saved.statusCode,200);
    assert.equal(saved.json().played,0);
    assert.deepEqual(saved.json().leaderboard,[]);
    assert.deepEqual(saved.json().lows,[]);
    assert(saved.json().golfers.every(golfer=>saved.json().golferRounds[golfer.id].length===0));
    assert.deepEqual((await request('GET',replay,1)).json().starters,picks.starters);
    assert.equal((await request('PUT',practiceLineup,1,picks)).statusCode,409);
    const result = await request('POST',practiceRound,1,{...picks,version:saved.json().version});
    assert.equal(result.statusCode,200);
    assert.equal(result.json().leaderboard.length,12);
    assert.deepEqual(result.json().lows,[65]);
    assert.equal(Object.values(result.json().golferPoints).reduce((sum,value)=>sum+value,0),
      result.json().leaderboard.find(row=>row.id===0).total);
    for (const team of result.json().leaderboard) {
      assert.equal(team.roster.reduce((sum,golfer)=>sum+golfer.daily[0],0),team.daily[0]);
      assert(team.roster.every(golfer=>golfer.daily.length===1 && golfer.bonus===null));
      assert.equal(team.roster.filter(golfer=>golfer.rounds[0].started).length,4);
      for (const golfer of team.roster) {
        assert.equal(golfer.rounds.length,1);
        assert.deepEqual(golfer.rounds[0],{strokes:fixture.rounds[0][golfer.id] ?? null,started:golfer.starter});
      }
    }
    assert.equal(result.json().leaderboard.find(row=>row.id===0).name,'The Pines');
    assert.equal((await request('POST',practiceRound,1,picks)).statusCode,409);
    assert.equal((await request('PUT',practiceLineup,1,{...picks,version:result.json().version})).statusCode,409);
    assert.equal((await request('POST',practiceRound,1,{...picks,round:2,version:result.json().version,captain:practiceRoster[1]})).statusCode,409);
    assert.equal((await request('GET',replay,0)).json().played,0);
    const resumed = await request('GET',replay,1);
    assert.equal(resumed.headers['cache-control'],'private, no-store');
    assert.equal(resumed.json().played,1);
    const career = {manager:'Manager',team:'The Pines',active:true,tournaments:70,tournamentWins:12.5,
      turkey:1,carp:0,finalGroup:11.25,powerRating:142.5,phone:'ignored'};
    const unjoined = {manager:'Future Manager',team:'Future Club',active:true,tournaments:70};
    const archivedEvent = {name:'Historic Open',winner:'Manager',date:'2026-04-12',payoutCents:12300,
      kind:'event',segment:2,major:true};
    const sharedEvent = {...archivedEvent,name:'Earlier Open',winner:'Future Manager',date:'2020-06-12',
      season:2020,segment:'Covid',major:false,shared:true};
    const sharedWinner = {...sharedEvent,winner:'Another Manager'};
    const archive = {snapshotDate:'2026-12-30',teams:[career,unjoined],results:[archivedEvent,sharedEvent,sharedWinner],
      salmonHallOfFame:[{manager:'Manager',status:'Record',tournaments:20,startedOn:'2025-01-07',endedOn:'2025-07-17'}],
      powerRanking:{asOf:'2026-04-12',lookbackMonths:24,halfLifeMonths:12,payoutInfluence:0.5,
        payoutBenchmarkCents:5000,stabilizer:8},
      draftValues:[{espnId:'123',name:'League Open',segment:1,valueCents:1000,sourceEvent:'Prior Open',sourceCents:1000}]};
    assert.equal((await request('PUT',path+'/history',1,archive)).statusCode,403);
    assert.equal((await request('PUT',path+'/history',0,{...archive,teams:[{...career,memberId:99999}]})).statusCode,400);
    assert.equal((await request('PUT',path+'/history',0,{...archive,salmonHallOfFame:[
      {...archive.salmonHallOfFame[0],status:'ACTIVE'}]})).statusCode,400);
    assert.equal((await request('PUT',path+'/history',0,archive)).statusCode,200);
    assert.equal((await request('GET',path+'/history',2)).statusCode,404);
    const record = await request('GET',path+'/history',1);
    assert.equal(record.headers['cache-control'],'private, no-store');
    assert.equal(record.json().archive.teams[0].memberId,joined.json().id);
    assert.equal(record.json().archive.teams[0].tournamentWins,12.5);
    assert.equal(record.json().archive.teams[0].powerRating,142.5);
    assert.deepEqual(record.json().archive.powerRanking,archive.powerRanking);
    assert.deepEqual(record.json().archive.salmonHallOfFame,archive.salmonHallOfFame);
    assert.equal('phone' in record.json().archive.teams[0],false);
    assert.deepEqual(record.json().archive.results,[sharedEvent,sharedWinner,archivedEvent]);
    assert.equal((await request('PATCH',path+'/finance',0,{buyInCents:25000})).statusCode,200);
    const draft = path+'/finance/draft/123';
    assert.equal((await request('PATCH',draft,1,{valueCents:4400})).statusCode,403);
    assert.equal((await request('PATCH',draft,0,{valueCents:-1})).statusCode,400);
    assert.equal((await request('PATCH',draft,0,{valueCents:1250})).statusCode,200);
    const finance = await request('GET',path+'/finance',1);
    assert.equal(finance.headers['cache-control'],'private, no-store');
    assert.equal(finance.json().buyInCents,25000);
    assert.equal(finance.json().draftValues[0].valueCents,1250);
    assert.equal(finance.json().draftValues[0].sourceCents,1000);
    assert.equal((await request('GET',path+'/finance',2)).statusCode,404);
    const first = (await request('GET',path,0)).json();
    assert.equal(first.teams.length,2);
    assert.deepEqual(first.archiveTeams,[{
      team:'Future Club',manager:'Future Manager',active:true,memberId:null,record:2
    }]);
    assert.deepEqual(first.events,[]);
    assert(!JSON.stringify(first).includes('@'));
    assert.equal((await request('GET',path+'/settings',1)).statusCode,403);
    await request('PATCH',path+'/settings',0,{announcement:'First tee soon',invitations_open:true});

    const {rows:[{id:event}]} = await db.query("INSERT INTO tournaments(name,status,espn_id) VALUES('League Open','upcoming','123') RETURNING id");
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
    const publishedValue = path+'/finance/events/'+event;
    assert.equal((await request('PATCH',publishedValue,0,{valueCents:5300})).statusCode,200);
    assert.equal((await request('GET',path+'/finance',1)).json().events[0].valueCents,5300);
    assert.equal((await request('PATCH',choose,0,{enabled:false})).statusCode,200);
    assert.equal((await request('PATCH',choose,0,{enabled:true})).statusCode,200);
    assert.equal((await request('GET',path+'/finance',1)).json().events[0].valueCents,5300);
    const selected = (await request('GET',path,1)).json();
    assert.equal(selected.announcement,'First tee soon');
    assert.deepEqual(selected.events.map(row=>row.id),[event]);

    for (const user of [users[1],users[2]])
      await db.query(`INSERT INTO ltg_teams(tournament_id,user_id,roster,starters,captain,version)
        VALUES ($1,$2,$3,$4,$5,1)`, [event,user.id,roster,JSON.stringify(lineup.starters),lineup.captain]);
    const comparison = choose+'/rosters';
    const waiting = await request('GET',comparison,0);
    assert.equal(waiting.headers['cache-control'],'private, no-store');
    assert.equal(waiting.json().revealed,false);
    assert.deepEqual(waiting.json().teams,[]);
    assert.equal((await request('GET',comparison,2)).statusCode,404);
    const teamPath = path+'/teams/'+joined.json().id;
    assert.equal((await request('PATCH',teamPath,1,{name:'Renamed Pines'})).statusCode,200);
    assert.equal((await request('GET',teamPath,0)).json().career.finalGroup,11.25);
    assert.deepEqual((await request('GET',teamPath,0)).json().historicalResults,[archivedEvent]);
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
    const afterTee = (await request('GET',comparison,0)).json();
    assert.equal(afterTee.revealed,true);
    assert.deepEqual(afterTee.teams.map(row=>row.id),[joined.json().id]);
    assert.equal(afterTee.teams[0].total,null);
    assert.equal(afterTee.teams[0].rank,null);
    assert.deepEqual(afterTee.teams[0].daily,[]);
    assert.equal(afterTee.teams[0].bonus,null);
    assert(afterTee.teams[0].roster.every(row=>row.rounds.length===0));
    assert.equal(afterTee.teams[0].roster.find(row=>row.captain).starter,true);
    assert.equal((await request('PATCH',choose,0,{enabled:false})).statusCode,409);
    assert.equal((await request('PATCH',publishedValue,0,{valueCents:1})).statusCode,409);

    await db.query("UPDATE tournaments SET status='completed' WHERE id=$1",[event]);
    await db.query("UPDATE ltg_fields SET round_no=2 WHERE tournament_id=$1",[event]);
    const eagles = [{'league-0':1,'league-1':0},{'league-1':0}];
    await publishResults(db,event,regulation,finishes,{eagles});
    await publishResults(db,event,regulation,finishes);
    await db.query(`INSERT INTO ltg_withdrawal_starts(team_id,player_id)
      SELECT id,'league-8' FROM ltg_teams WHERE tournament_id=$1 AND user_id=$2`, [event,users[1].id]);
    const final = (await request('GET',teamPath,0)).json().entries[0];
    assert.equal(final.points,72.5);
    assert.equal(final.golferResults.find(g=>g.id==='league-0').captainExtra,8.5);
    assert.equal(final.golferResults.find(g=>g.id==='league-8').started,true);
    const compared = (await request('GET',comparison,0)).json();
    assert.equal(compared.final,true);
    assert.equal(compared.trials.taper[0].total,final.points);
    assert.equal(compared.trials.eagle[0].total,final.points+2.5);
    assert.equal(compared.teams[0].total,final.points);
    assert.equal(compared.teams[0].rank,1);
    assert.deepEqual(compared.teams[0].daily,[17.5,20]);
    assert.equal(compared.teams[0].bonus,35);
    assert.equal(compared.teams[0].captainPoints,42.5);
    assert.deepEqual(compared.bench,[]);
    const receipts = (await request('GET',comparison,1)).json().bench;
    assert.equal(receipts[0].verified,true);
    assert.equal(receipts[0].best.gain,2.5);
    assert.equal(receipts[1].verified,false);
    assert.deepEqual(compared.teams[0].roster.find(row=>row.id==='league-0'),{
      id:'league-0',name:'league-0',tier:'A',captain:true,starter:false,points:42.5,daily:[17.5,0],bonus:25,
      rounds:[{strokes:63,started:true},{strokes:null,started:false}]
    });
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
    await publishResults(db,event,[{'league-0':64,'league-1':60},regulation[1]],finishes);
    assert.equal((await request('GET',comparison,0)).json().trials.eagle,null);
  } finally {
    await app.close();
    await db.query('ROLLBACK');
    await db.end();
  }
});
