import { availability, remainingSegmentEvents } from '../lib/season.js';
import { current, cutCheck, validate } from '../lib/rosters.js';
import { scoreHistoryGolfers } from '../lib/league-stats.js';
import { scoreTeamGolfers } from '../lib/scoring.js';

export function registerTeams(app, account) {
  const db = app.pg.pool;
  async function find(req, reply, includeScores = false) {
    const user = await account(req);
    if (!user) {
      reply.code(401).send({ error: 'Sign in required' });
      return null;
    }
    const id = req.params.id || req.body?.tournament_id;
    if (!/^[1-9]\d{0,9}$/.test(String(id)) || Number(id) > 2147483647) {
      reply.code(400).send({ error: 'Invalid tournament ID' });
      return null;
    }
    const { rows } = await db.query(`SELECT m.*, f.*, t.status, clock_timestamp() AS checked_at
      ${includeScores ? ', r.regulation, r.finishes' : ''}
      FROM ltg_teams m JOIN ltg_fields f USING(tournament_id)
      JOIN tournaments t ON t.id=m.tournament_id
      ${includeScores ? 'LEFT JOIN ltg_results r ON r.tournament_id=m.tournament_id AND m.version>0' : ''}
      WHERE m.tournament_id=$1 AND m.user_id=$2`, [id,user.id]);
    if (!rows.length) reply.code(409).send({ error: 'No active team. Draft retained.' });
    return rows[0];
  }
  async function cutReport(team, lineup, budget) {
    const report = cutCheck(team, lineup, budget);
    if (!report) return null;
    if (!report.cuts.length) return {...report,names:{}};
    const {rows} = await db.query('SELECT player_id,name FROM players WHERE player_id=ANY($1)', [lineup.roster]);
    return {...report, names:Object.fromEntries(rows.map(row => [row.player_id,row.name]))};
  }
  app.get('/team/:id/cut-check', async (req,reply) => {
    const team = await find(req,reply);
    if (!team) return reply;
    reply.header('Cache-Control', 'private, no-store');
    const lineup = current(team, Date.parse(team.checked_at));
    return {cutCheck:lineup.roster.length && lineup.cut.length
      ? await cutReport(team,lineup,await availability(db,team)) : null};
  });
  app.get('/team/:id', async (req,reply) => {
    const team = await find(req,reply,true);
    if (!team) return reply;
    const golferScores = team.regulation?.length ? scoreTeamGolfers({
      id:team.id, roster:team.roster, starters:team.starters, captain:team.captain
    }, team.regulation, team.finishes, {includeDaily:true}).golfers.map(golfer => ({
      id:golfer.id, daily:golfer.daily, rounds:golfer.rounds, points:golfer.points,
      bonus:team.finishes ? golfer.finishBonus : null
    })) : [];
    reply.header('Cache-Control', 'private, no-store');
    const lineup = current(team, Date.parse(team.checked_at));
    const [budget,remainingEvents] = await Promise.all([availability(db,team),remainingSegmentEvents(db,team)]);
    return { ...lineup, ...budget, remainingEvents, golferScores, cutCheck:await cutReport(team,lineup,budget) };
  });
  app.get('/team/golfers/:playerId/history', async (req, reply) => {
    const user = await account(req);
    if (!user) return reply.code(401).send({ error:'Sign in required' });
    const { playerId } = req.params;
    reply.header('Cache-Control', 'private, no-store');
    const { rows } = await db.query(`SELECT t.id,t.name,s.season,s.segment,m.id AS entry_id,
        m.roster,m.starters,m.captain AS captain_id,r.regulation,r.finishes,
        COALESCE((SELECT array_agg(w.player_id) FROM ltg_withdrawal_starts w WHERE w.team_id=m.id),'{}') AS withdrawals
      FROM ltg_teams m JOIN tournaments t ON t.id=m.tournament_id
      JOIN ltg_fields f ON f.tournament_id=t.id
      JOIN ltg_results r ON r.tournament_id=t.id
      LEFT JOIN ltg_schedule s ON s.tournament_id=t.id
      WHERE m.user_id=$1 AND m.version>0 AND $2=ANY(m.roster) AND r.finishes IS NOT NULL
      ORDER BY f.starts_at DESC,t.id DESC`, [user.id,playerId]);
    return { events:rows.map(row => {
      const { id, name, season, segment } = row;
      const { golferResults } = scoreHistoryGolfers(row, row.roster);
      const golfer = golferResults.find(result => result.id === playerId);
      const { id:golferId, ...contribution } = golfer;
      return { eventId:id, name, season, segment, ...contribution };
    }) };
  });
  app.post('/lineup/submit', async (req,reply) => {
    const team = await find(req,reply);
    if (!team) return reply;
    const change = req.body;
    const reason = validate(team, change, Date.parse(team.checked_at));
    if (reason) return reply.code(409).send({ error: reason });
    const {cutProtection = team.cut_protection, cutPriority: requestedPriority} = change;
    const cutPriority = requestedPriority ?? team.cut_priority.filter(id => change.roster.includes(id));
    if (typeof cutProtection !== 'boolean' || !Array.isArray(cutPriority) ||
        cutPriority.length > 8 || new Set(cutPriority).size !== cutPriority.length ||
        cutPriority.some(id => !change.roster.includes(id)))
      return reply.code(400).send({error:'Choose bench priorities from your roster.'});
    const old = current(team, Date.parse(team.checked_at));
    const changed = [...new Set([...old.starters, ...change.starters])]
      .filter(id => old.starters.includes(id) !== change.starters.includes(id));
    const benchWithoutTee = old.noTeeBench.filter(id => old.starters.includes(id) && !change.starters.includes(id));
    // Recheck both sides of swaps and the tournament boundary at write time.
    const result = await db.query(`WITH field AS MATERIALIZED (
      SELECT f.* FROM ltg_fields f WHERE f.tournament_id=$13 AND f.revision=$5 AND f.round_no=$6
      FOR SHARE OF f
    ) UPDATE ltg_teams m SET roster=$1,captain=$9,
      starters=m.starters || jsonb_build_object(f.round_no::text,$2::jsonb),version=m.version+1,
      cut_protection=$11,cut_priority=$12
      FROM field f JOIN tournaments t ON t.id=f.tournament_id
      WHERE m.id=$3 AND m.version=$4 AND f.tournament_id=m.tournament_id AND f.revision=$5
        AND f.round_no=$6 AND t.status IS NOT DISTINCT FROM $7
        AND (clock_timestamp()<f.starts_at OR (m.captain=$9 AND m.roster @> $1 AND m.roster <@ $1))
        AND NOT EXISTS (SELECT FROM unnest($8::text[]) AS p(id)
          WHERE coalesce((f.tee_times->>p.id)::timestamptz,
            CASE WHEN NOT p.id=ANY($10::text[]) THEN f.starts_at END)<=clock_timestamp())
      RETURNING m.id AS entry_id,m.version`, [change.roster, JSON.stringify(change.starters),
      team.id, team.version, team.revision, team.round_no, team.status, changed, change.captain, benchWithoutTee, cutProtection, cutPriority, team.tournament_id]).catch(error => {
      if (error.code === 'LT003') return null;
      throw error;
    });
    if (!result) return reply.code(409).send({error:'Three starts already used in this segment.'});
    const {rows} = result;
    if (!rows.length) return reply.code(409).send({ error: 'Team or tee time changed. Reload.' });
    return { ok: true, ...rows[0], cutProtection, cutPriority, ...await availability(db,team) };
  });
}
