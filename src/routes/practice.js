import { advancePractice, practiceView } from '../lib/practice.js';

export function registerPractice(app, membership) {
  const db = app.pg.pool;
  const path = '/leagues/:leagueId/practice';
  async function load(req, reply) {
    const league = await membership(req,reply);
    if (!league) return;
    reply.header('Cache-Control', 'private, no-store');
    const {rows:[record]} = await db.query(`SELECT e.fixture,r.version,r.progress
      FROM ltg_practice_events e LEFT JOIN ltg_practice_runs r ON r.member_id=$2
      WHERE e.league_id=$1`,[league.id,league.team_id]);
    if (!record) {
      reply.code(404).send({ error:'No practice replay is available for this league.' });
      return;
    }
    return { league, fixture:record.fixture, stored:record.version ? record : null };
  }

  const view = (data, stored = data.stored) => practiceView(data.fixture,stored,data.league.team_name);

  async function persist(data, progress, reply) {
    const {rows:[stored]} = await db.query(`INSERT INTO ltg_practice_runs(member_id,version,progress)
      VALUES ($1,$2+1,$3)
      ON CONFLICT (member_id) DO UPDATE SET version=excluded.version,progress=excluded.progress
      WHERE ltg_practice_runs.version=$2 RETURNING version,progress`,
    [data.league.team_id,data.stored?.version ?? 0,progress]);
    if (!stored) return reply.code(409).send({ error:'This replay changed. Reload before playing again.' });
    return view(data,stored);
  }

  app.get(path, async (req,reply) => {
    const data = await load(req,reply);
    return data ? view(data) : reply;
  });

  app.post(path + '/round', async (req,reply) => {
    const data = await load(req,reply);
    if (!data) return reply;
    const result = advancePractice(data.fixture,data.stored,req.body);
    if (result.error) return reply.code(409).send({ error:result.error });
    return persist(data,result.progress,reply);
  });

  app.put(path + '/lineup', async (req,reply) => {
    const data = await load(req,reply);
    if (!data) return reply;
    const result = advancePractice(data.fixture,data.stored,req.body,{reveal:false});
    if (result.error) return reply.code(409).send({ error:result.error });
    return persist(data,result.progress,reply);
  });

  app.post(path + '/reset', async (req,reply) => {
    const data = await load(req,reply);
    if (!data) return reply;
    if (!data.stored || req.body?.version !== data.stored.version)
      return reply.code(409).send({ error:'This replay changed. Reload before starting over.' });
    return persist(data,{ played:0, roster:[], captain:null, starters:{} },reply);
  });
}
