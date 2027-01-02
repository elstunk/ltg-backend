import { standings } from '../lib/season.js';

export function registerSeasons(app, account) {
  const db = app.pg.pool;
  app.get('/seasons', async () => {
    const {rows} = await db.query('SELECT DISTINCT season FROM ltg_schedule ORDER BY season DESC');
    return rows.map(row => row.season);
  });
  app.get('/seasons/:year', async (req,reply) => {
    if (!/^\d{4}$/.test(req.params.year)) return reply.code(400).send({error:'Invalid season'});
    const {rows} = await db.query(`WITH managers AS (
      SELECT m.user_id,min(m.id) AS label FROM ltg_teams m JOIN ltg_schedule s USING(tournament_id)
      WHERE s.season=$1 GROUP BY m.user_id
    ) SELECT s.tournament_id,s.segment,t.name,r.regulation,r.finishes,
      coalesce(jsonb_agg(jsonb_build_object('id',m.id,'manager',a.label,'roster',m.roster,
        'captain',m.captain,'starters',m.starters)) FILTER(WHERE m.id IS NOT NULL),'[]') AS teams
      FROM ltg_schedule s JOIN tournaments t ON t.id=s.tournament_id
      LEFT JOIN ltg_results r ON r.tournament_id=s.tournament_id
      LEFT JOIN ltg_teams m ON m.tournament_id=s.tournament_id AND m.version>0
      LEFT JOIN managers a ON a.user_id=m.user_id
      WHERE s.season=$1 GROUP BY s.tournament_id,t.id,r.tournament_id ORDER BY s.segment,s.slot`,
      [req.params.year]);
    return { boards:standings(rows), events:rows.map(({tournament_id,segment,name,finishes}) =>
      ({id:tournament_id,segment,name,final:Boolean(finishes)})) };
  });

  // Explicit entry in a published season, including for late arrivals.
  app.post('/team/:id/join', async (req,reply) => {
    const user = await account(req);
    if (!user) return reply.code(401).send({error:'Sign in required'});
    if (!/^[1-9]\d{0,8}$/.test(req.params.id)) return reply.code(400).send({error:'Invalid event'});
    const {rows} = await db.query(`INSERT INTO ltg_teams(user_id,tournament_id)
      SELECT $1,f.tournament_id FROM ltg_fields f JOIN ltg_schedule s USING(tournament_id)
      JOIN tournaments t ON t.id=f.tournament_id
      WHERE f.tournament_id=$2 AND f.starts_at>clock_timestamp() AND f.round_no=1
        AND t.status='upcoming'
      ON CONFLICT(user_id,tournament_id) DO NOTHING RETURNING id`,[user.id,req.params.id]);
    if (!rows.length) return reply.code(409).send({error:'Event unavailable or already joined'});
    return {ok:true};
  });
}
