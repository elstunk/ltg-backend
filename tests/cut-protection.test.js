import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { confirmCut, nextRound } from '../src/lib/field.js';
import { availability } from '../src/lib/season.js';
import { current, cutCheck } from '../src/lib/rosters.js';

test('round advance applies opt-in cut protection with tier, lock, priority and usage checks', {
  skip:!process.env.TEST_DATABASE_URL
}, async () => {
  const db = new pg.Client({connectionString:process.env.TEST_DATABASE_URL});
  await db.connect();
  try {
    await db.query('BEGIN');
    const {rows:members} = await db.query(`INSERT INTO users(email)
      SELECT 'cut-trial-' || n || '@example.invalid' FROM generate_series(1,3) n RETURNING id`);
    const {rows:[event]} = await db.query(`INSERT INTO tournaments(name,status)
      VALUES('Cut protection fixture','live') RETURNING id`);
    const tiers = {a1:'A',a2:'A',b1:'B',b2:'B',b3:'B',b4:'B',c1:'C',c2:'C'};
    const roster = Object.keys(tiers);
    for (const id of roster) await db.query('INSERT INTO players(player_id,name) VALUES($1,$1)',[id]);
    const starting = ['a1','b1','b2','c1'];
    await db.query(`INSERT INTO ltg_fields(tournament_id,starts_at,round_no,tiers,tee_times)
      VALUES($1,now()-interval '3 days',2,$2,'{}')`,[event.id,JSON.stringify(tiers)]);
    await db.query('INSERT INTO ltg_schedule VALUES($1,2091,1,4)',[event.id]);
    for (let i=1;i<=3;i++) {
      const {rows:[prior]} = await db.query(`INSERT INTO tournaments(name,status) VALUES('Prior cut fixture','completed') RETURNING id`);
      await db.query(`INSERT INTO ltg_fields(tournament_id,starts_at,tiers,tee_times)
        VALUES($1,now()-interval '7 days',$2,'{}')`,[prior.id,JSON.stringify(tiers)]);
      await db.query('INSERT INTO ltg_schedule VALUES($1,2091,1,$2)',[prior.id,i]);
      await db.query(`INSERT INTO ltg_teams(tournament_id,user_id,roster,starters,captain,version)
        VALUES($1,$2,$3,'{"1":["b4"]}','b4',1)`,[prior.id,members[1].id,roster]);
    }
    for (let i=0;i<members.length;i++) await db.query(`
      INSERT INTO ltg_teams(tournament_id,user_id,roster,starters,captain,version,cut_protection,cut_priority)
      VALUES($1,$2,$3,$4,'a1',1,$5,'{b4,b3}')`,
      [event.id,members[i].id,roster,JSON.stringify({1:starting}),i<2]);
    await confirmCut(db,event.id,['a1','b1','c1'],2);
    async function report(user) {
      const {rows:[team]} = await db.query(`SELECT m.*,f.*,t.status FROM ltg_teams m
        JOIN ltg_fields f USING(tournament_id) JOIN tournaments t ON t.id=m.tournament_id
        WHERE m.tournament_id=$1 AND m.user_id=$2`,[event.id,user.id]);
      return cutCheck(team,current(team,Date.now()),await availability(db,team));
    }
    assert((await report(members[2])).cuts.every(cut => cut.starter && !cut.options.length));
    const next = {a2:'2099-10-31T10:00:00Z',b3:'2099-10-31T11:00:00Z',
      b4:'2099-10-31T12:00:00Z',c2:'2020-01-01T10:00:00Z'};
    await nextRound(db,event.id,3,next);
    await assert.rejects(nextRound(db,event.id,3,next),/rejected/);
    const {rows:entries} = await db.query('SELECT * FROM ltg_teams WHERE tournament_id=$1 ORDER BY user_id',[event.id]);
    const [priority,limited,optOut] = entries;
    assert.deepEqual(priority.starters,{1:starting,3:['a2','b4','b2','c1']});
    assert.deepEqual(limited.starters[3],['a2','b3','b2','c1']);
    assert.deepEqual(optOut.starters,{1:starting});
    assert.equal(priority.captain,'a1');
    assert.equal(priority.version,2);
    assert.deepEqual(priority.cut_swaps,[
      {round:3,outgoing:'a1',incoming:'a2'}, {round:3,outgoing:'b1',incoming:'b4'}
    ]);
    assert((await availability(db,priority)).thisEvent.includes('b4'));
    assert(!(await availability(db,limited)).thisEvent.includes('b4'));
    const covered = await report(members[0]);
    assert.equal(covered.cuts.find(cut => cut.id==='b1').protection.incoming,'b4');
    const manual = await report(members[2]);
    assert.deepEqual(manual.cuts.find(cut => cut.id==='a1').options,[{id:'a2',locksAt:'2099-10-31T10:00:00.000Z'}]);
    assert.deepEqual(manual.cuts.find(cut => cut.id==='c1').options,[]);
  } finally {
    await db.query('ROLLBACK');
    await db.end();
  }
});
