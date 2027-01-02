import { scoreTeams } from '../lib/scoring.js';

const seasonYear = value => {
  const year = Number(value);
  return Number.isSafeInteger(year) && year >= 2000 && year <= 2200 ? year : null;
};
const tournamentId = value => Number.isSafeInteger(value) && value > 0 && value <= 2147483647;
const problem = (reply,status,error) => reply.code(status).send({error});

export function cupMatch(left,right,scores) {
  const first = scores.get(left);
  const second = scores.get(right);
  if (!first && !second) return {left,right,winner:null};
  const winner = !second || (first && (first.total > second.total || (first.total === second.total &&
    first.captain_points >= second.captain_points))) ? left : right;
  return {left,right,winner,leftPoints:first?.total ?? null,rightPoints:second?.total ?? null};
}

export function registerCup(app,membership,commissionerFor) {
  const db = app.pg.pool;
  const path = '/leagues/:leagueId/cup';

  app.get(path,async (req,reply) => {
    const league = await membership(req,reply);
    if (!league) return reply;
    const season = seasonYear(req.query.season);
    if (season == null) return problem(reply,400,'Choose a season');
    reply.header('Cache-Control','private, no-store');
    const {rows:[cup]} = await db.query(`SELECT c.*,
      coalesce(f.starts_at>clock_timestamp() AND t.status='upcoming',false) AS open
      FROM ltg_league_cups c JOIN ltg_fields f ON f.tournament_id=c.semifinal_id
      JOIN tournaments t ON t.id=c.semifinal_id WHERE c.league_id=$1 AND c.season=$2`,[league.id,season]);
    if (!cup) return {cup:null};
    const {rows:events} = await db.query(`SELECT t.id,t.name,
      coalesce(e.enabled,false) AS enabled, f.starts_at AS "startsAt",
      CASE WHEN f.starts_at<=clock_timestamp() THEN r.regulation END AS regulation,
      CASE WHEN f.starts_at<=clock_timestamp() THEN r.finishes END AS finishes,
      coalesce(jsonb_agg(jsonb_build_object('id',lm.id,'roster',m.roster,
        'starters',m.starters,'captain',m.captain)) FILTER (WHERE m.id IS NOT NULL),'[]') AS teams
      FROM tournaments t JOIN ltg_fields f ON f.tournament_id=t.id
      LEFT JOIN ltg_league_events e ON e.tournament_id=t.id AND e.league_id=$1
      LEFT JOIN ltg_results r ON r.tournament_id=t.id
      LEFT JOIN ltg_league_members lm ON lm.league_id=$1 AND lm.id=ANY($3::int[]) AND lm.joined_at<=f.starts_at
      LEFT JOIN ltg_teams m ON m.tournament_id=t.id AND m.user_id=lm.user_id AND m.version>0
      WHERE t.id=ANY($2::int[]) GROUP BY t.id,e.enabled,f.tournament_id,r.tournament_id`,
    [league.id,[cup.semifinal_id,cup.final_id],cup.entrants]);
    const semifinal = events.find(row => row.id===cup.semifinal_id);
    const final = events.find(row => row.id===cup.final_id);
    const score = event => new Map(scoreTeams(event.teams,event.regulation,event.finishes)
      .map(result => [result.entry_id,result]));
    const [a,b,c,d] = cup.entrants;
    let semifinals = [], championship = null;
    const canceled = !semifinal?.enabled || !final?.enabled || (!cup.open && cup.entrants.length !== 4);
    if (!canceled && semifinal.finishes) {
      const ranked = score(semifinal);
      semifinals = [cupMatch(a,d,ranked),cupMatch(b,c,ranked)];
      const advancing = semifinals.map(match => match.winner).filter(id => id != null)
        .sort((left,right) => cup.entrants.indexOf(left)-cup.entrants.indexOf(right));
      if (advancing.length === 1) {
        const entry = final.finishes ? score(final).get(advancing[0]) : null;
        championship = {left:advancing[0],right:null,winner:entry ? advancing[0] : null,leftPoints:entry?.total ?? null};
      }
      else if (advancing.length === 2) championship = final.finishes ?
        cupMatch(advancing[0],advancing[1],score(final)) : {left:advancing[0],right:advancing[1],winner:null};
    }
    return {cup:{entrants:cup.entrants,open:cup.open && !canceled,canceled,semifinals,championship,
      complete:Boolean(!canceled && semifinal.finishes && (final.finishes ||
        (semifinals.length && semifinals.every(match => match.winner == null)))),
      semifinal:{id:semifinal?.id,name:semifinal?.name,startsAt:semifinal?.startsAt},
      final:{id:final?.id,name:final?.name,startsAt:final?.startsAt}}};
  });

  app.post(path,async (req,reply) => {
    const league = await commissionerFor(req,reply);
    if (!league) return reply;
    const season = seasonYear(req.body?.season);
    const {semifinal,final} = req.body ?? {};
    if (season == null || !tournamentId(semifinal) || !tournamentId(final) || semifinal === final)
      return problem(reply,400,'Choose two separate league tournaments');
    const {rowCount} = await db.query(`INSERT INTO ltg_league_cups(league_id,season,semifinal_id,final_id)
      SELECT $1,$2,$3,$4
      FROM ltg_league_events e1 JOIN ltg_league_events e2 USING(league_id)
      JOIN ltg_schedule s1 ON s1.tournament_id=e1.tournament_id
      JOIN ltg_schedule s2 ON s2.tournament_id=e2.tournament_id
      JOIN ltg_fields f1 ON f1.tournament_id=e1.tournament_id
      JOIN ltg_fields f2 ON f2.tournament_id=e2.tournament_id
      JOIN tournaments t1 ON t1.id=e1.tournament_id
      JOIN tournaments t2 ON t2.id=e2.tournament_id
      WHERE e1.league_id=$1 AND e1.enabled AND e2.enabled AND s1.season=$2 AND s2.season=$2
        AND e1.tournament_id=$3 AND e2.tournament_id=$4
        AND t1.status='upcoming' AND t2.status='upcoming'
        AND f1.starts_at>clock_timestamp() AND f2.starts_at>f1.starts_at
        AND t1.end_date IS NOT NULL AND t2.start_date>t1.end_date
      ON CONFLICT DO NOTHING`,[league.id,season,semifinal,final]);
    return rowCount ? reply.code(201).send({ok:true}) :
      problem(reply,409,'Use two upcoming league tournaments on separate weeks. Only one Cup can open per season.');
  });

  app.put(path+'/entry',async (req,reply) => {
    const league = await membership(req,reply);
    if (!league) return reply;
    const season = seasonYear(req.body?.season);
    const join = req.body?.join;
    if (season == null || typeof join !== 'boolean') return problem(reply,400,'Choose whether to enter');
    const {rowCount} = await db.query(`UPDATE ltg_league_cups c
      SET entrants=CASE WHEN NOT $4 THEN array_remove(c.entrants,$3)
        WHEN $3=ANY(c.entrants) THEN c.entrants ELSE array_append(c.entrants,$3) END
      FROM ltg_fields f JOIN tournaments t ON t.id=f.tournament_id
      WHERE c.league_id=$1 AND c.season=$2 AND f.tournament_id=c.semifinal_id
        AND f.starts_at>clock_timestamp() AND t.status='upcoming'
        AND (NOT $4 OR $3=ANY(c.entrants) OR cardinality(c.entrants)<4)
        AND (SELECT count(*) FROM ltg_league_events e WHERE e.league_id=c.league_id
          AND e.enabled AND e.tournament_id IN(c.semifinal_id,c.final_id))=2`,[league.id,season,league.team_id,join]);
    return rowCount ? {ok:true} : problem(reply,409,'The Cup is full, closed, or unavailable.');
  });
}
