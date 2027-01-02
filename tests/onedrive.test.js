import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import Fastify from 'fastify';
import pg from 'pg';
import { createOneDriveSync, isSyncRequest, oneDriveConfig } from '../src/lib/onedrive-sync.js';
import { deriveCareerArchive } from '../src/lib/workbook-career.js';
import { registerLeagues } from '../src/routes/leagues.js';

const oldEvent = {date:'2026-01-08',season:2026,segment:1,kind:'event',name:'Sample Open',winner:'Sample Owner',payoutCents:5000,major:false};
const owner = {manager:'Sample Owner',team:'Example Team',active:true,startDate:'2026-01-08'};
const guest = {manager:'Sample Guest',team:'Other Team',active:true,startDate:'2026-01-08'};
const previous = {snapshotDate:'2026-01-08',teams:[owner,guest],results:[oldEvent],
  salmonHallOfFame:[{manager:'Sample Owner',status:'Record',tournaments:14}],draftValues:[],awards:[{name:'Award',cents:250}]};
const workbook = {
  managers:[[new Date('2026-01-08'),owner.manager,owner.team,,,,,,,,'y'],
    [new Date('2026-01-08'),guest.manager,guest.team,,,,,,,,'y']],
  results:[[2026,new Date('2026-01-08'),oldEvent.name,1,50,owner.manager,1,0,0],
    [2026,new Date('2026-01-15'),'Another Open',1,100,guest.manager,1,0,0]],
  settings:[24,12,.5,50,8],
  hallDates:[{manager:owner.manager,status:'record',tournaments:14,startedOn:'2024-03-01',endedOn:'2024-07-01'}]
};

test('a finalized workbook row refreshes all career data and preserves dated legacy streaks',()=>{
  const next = deriveCareerArchive(workbook,previous,[],'2026-01-15');
  assert.equal(next.results.length,2);
  assert.equal(next.teams[1].tournamentWins,1);
  assert.equal(next.teams[0].lastTournamentWin,1);
  assert.ok(next.teams[1].powerRating>next.teams[0].powerRating);
  assert.deepEqual(next.salmonHallOfFame,[
    {manager:owner.manager,status:'Record',tournaments:14,startedOn:'2024-03-01',endedOn:'2024-07-01'},
    {manager:guest.manager,status:'Complete',tournaments:1,startedOn:'2026-01-08',endedOn:'2026-01-08'},
    {manager:owner.manager,status:'ACTIVE',tournaments:1,startedOn:'2026-01-15'}
  ]);
  assert.deepEqual(next.awards,previous.awards);
  assert.deepEqual(deriveCareerArchive(workbook,next,[],'2026-01-15'),next);
  assert.throws(()=>deriveCareerArchive({...workbook,results:workbook.results.slice(1)},previous,[],'2026-01-15'),
    /missing archived results/);
  assert.throws(()=>deriveCareerArchive({...workbook,results:[workbook.results[0],[...workbook.results[1].slice(0,6),.5,0,0]]},
    previous,[],'2026-01-15'),/one total win credit/);
});

test('commissioner OAuth is single use and downloads the workbook without forwarding the Graph bearer', {
  skip:!process.env.TEST_DATABASE_URL
}, async ()=>{
  const db = new pg.Client({connectionString:process.env.TEST_DATABASE_URL});
  const app = Fastify();
  await db.connect();
  try {
    await db.query('BEGIN');
    const {rows:[user]} = await db.query("INSERT INTO users(email) VALUES ('onedrive@example.invalid') RETURNING id");
    const {rows:[league]} = await db.query("INSERT INTO ltg_leagues(name,commissioner_id) VALUES ('Sync Fixture',$1) RETURNING id",[user.id]);
    await db.query('INSERT INTO ltg_league_members(league_id,user_id,team_name) VALUES ($1,$2,$3)',[league.id,user.id,owner.team]);
    await db.query('INSERT INTO ltg_league_archives(league_id,snapshot) VALUES ($1,$2)',[league.id,previous]);
    const config = oneDriveConfig({
      LTG_ONEDRIVE_CLIENT_ID:'12345678-1234-1234-1234-123456789012',
      LTG_ONEDRIVE_CLIENT_SECRET:'fixture-client-secret',
      LTG_ONEDRIVE_TOKEN_KEY:Buffer.alloc(32,4).toString('base64'),
      LTG_ONEDRIVE_SYNC_KEY:'fixture-job-key-000000000000000000000000',
      LTG_ONEDRIVE_WORKBOOK_PATH:'Golf/Lumber Yard.xlsx',LTG_ONEDRIVE_LEAGUE_ID:String(league.id)
    },'https://staging.example.invalid');
    let challenge,downloads=0,metadataTag='"v2"';
    const authCalls = [];
    const sync = createOneDriveSync(db,config,{readWorkbook:async buffer=>{
      assert.equal(buffer.toString(),'workbook bytes');
      return workbook;
    },fetch:async (href,options)=>{
      const url = new URL(href);
      if (url.hostname==='login.microsoftonline.com') {
        const grant = options.body.get('grant_type');
        authCalls.push(grant);
        assert.equal(options.body.get('scope'),'https://graph.microsoft.com/Files.Read offline_access');
        if (grant==='authorization_code')
          assert.equal(createHash('sha256').update(options.body.get('code_verifier')).digest('base64url'),challenge);
        return Response.json({access_token:'fixture-access',refresh_token:'fixture-refresh'});
      }
      if (url.hostname==='download.example.invalid') {
        assert.equal(options.headers,undefined);
        downloads++;
        return new Response('workbook bytes');
      }
      assert.equal(options.headers.Authorization,'Bearer fixture-access');
      if (url.pathname.includes('/root:/')) return Response.json({id:'fixture-item',file:{},parentReference:{driveId:'fixture-drive'}});
      if (url.pathname.endsWith('/content')) return new Response(null,{status:302,headers:{location:'https://download.example.invalid/workbook'}});
      return Response.json({eTag:metadataTag,size:14});
    }});
    app.decorate('pg',{pool:db});
    registerLeagues(app,req=>req.headers['x-test-commissioner'] && user,sync);
    const path = '/leagues/'+league.id+'/onedrive';
    const inject = (method,url,signed=true) => app.inject({method,url,headers:signed?{'x-test-commissioner':'1'}:{}});
    assert.equal((await inject('POST',path+'/connect',false)).statusCode,401);
    const authorization = new URL((await inject('POST',path+'/connect')).json().url);
    assert.equal(authorization.origin,'https://login.microsoftonline.com');
    challenge = authorization.searchParams.get('code_challenge');
    const callback = path+'/callback?code=fixture-code&state='+authorization.searchParams.get('state');
    assert.match((await inject('GET',callback)).headers.location,/onedrive=connected$/);
    assert.match((await inject('GET',callback)).headers.location,/onedrive=failed$/);
    assert.deepEqual(authCalls,['authorization_code','refresh_token']);
    assert.equal(downloads,1);
    const settings = (await inject('GET','/leagues/'+league.id+'/settings')).json();
    assert.equal(settings.oneDrive.status,'connected');
    assert.ok(settings.oneDrive.syncedAt);
    assert.equal(JSON.stringify(settings).includes('fixture-refresh'),false);
    const archive=(await inject('GET','/leagues/'+league.id+'/history')).json().archive;
    assert.equal(archive.results.length,2);
    assert.equal(archive.powerRanking.asOf,'2026-01-15');
    const stored = (await db.query('SELECT sealed_token FROM ltg_onedrive_connections WHERE league_id=$1',[league.id])).rows[0];
    assert.equal(stored.sealed_token.includes('fixture-refresh'),false);
    await db.query('UPDATE ltg_onedrive_connections SET next_check_at=now() WHERE league_id=$1',[league.id]);
    await sync.refresh(league.id);
    assert.equal(downloads,1);
    assert.equal(isSyncRequest({method:'POST',url:'/pilot/onedrive/refresh',headers:{authorization:'bad'}},config),false);
    assert.equal(isSyncRequest({method:'POST',url:'/pilot/onedrive/refresh',headers:{authorization:'Bearer '+config.syncKey}},config),true);
  } finally {
    await app.close();
    await db.query('ROLLBACK');
    await db.end();
  }
});
