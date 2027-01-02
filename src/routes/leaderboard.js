import { scoreTeams } from '../lib/scoring.js';
const safeId = value => typeof value === 'number' ||
  (typeof value === 'string' && /^[a-zA-Z0-9_.:-]+$/.test(value));

export function publicBoard(snapshot) {
  if (!snapshot) return { ok: true, leaderboard: [], updated_at: null };
  const entries = Array.isArray(snapshot.data) ? snapshot.data : snapshot.data?.leaderboard;
  if (!Array.isArray(entries) || entries.some(e => !safeId(e?.entry_id))) return null;
  const leaderboard = entries.map(entry => {
    const name = entry.user?.name;
    const picks = Object.fromEntries(Object.entries(entry.picks || {}).filter(([tier, id]) =>
      /^[A-Z0-9_-]+$/.test(tier) && safeId(id)));
    return {
      entry_id: entry.entry_id,
      user: { name: typeof name === 'string' && !name.includes('@') ? name : 'Anonymous' },
      rank: Number.isFinite(entry.rank) ? entry.rank : null,
      total: Number.isFinite(entry.total) ? entry.total : null,
      tiebreaker: Number.isFinite(entry.tiebreaker) ? entry.tiebreaker : null,
      picks
    };
  });
  return { ok: true, leaderboard, updated_at: snapshot.updated_at };
}

export async function buildLeaderboardRoutes(app) {
  app.get('/leaderboard/health', async () => ({ ok: true, where: 'leaderboard routes' }));
  app.get('/leaderboard/:tournamentId', async (req, reply) => {
    const { tournamentId } = req.params;
    if (!/^[1-9]\d{0,9}$/.test(tournamentId) || Number(tournamentId) > 2147483647)
      return reply.code(400).send({ error: 'Invalid tournament ID' });
    const { rows: scored } = await app.pg.pool.query(
      `SELECT t.name,r.regulation,r.finishes,r.updated_at,
        coalesce(jsonb_agg(jsonb_build_object('id',m.id,'roster',m.roster,
          'captain',m.captain,'starters',m.starters)) FILTER (WHERE m.id IS NOT NULL),'[]') AS teams
       FROM ltg_results r JOIN tournaments t ON t.id=r.tournament_id
       LEFT JOIN ltg_teams m ON m.tournament_id=r.tournament_id AND m.version>0
       WHERE r.tournament_id=$1 GROUP BY r.tournament_id,t.id`, [tournamentId]);
    if (scored.length) {
      const { name, teams, regulation, finishes, updated_at } = scored[0];
      const leaderboard = scoreTeams(teams, regulation, finishes);
      const rounds = regulation.map((round,index) => {
        const scores = Object.values(round);
        const low = Math.min(...scores);
        return {round:index+1, low, completed:scores.length, atLow:scores.filter(score => score===low).length};
      });
      return { ok: true, scoring: 'ltg', final: finishes !== null, updated_at,
        tournament:name, rounds, leaderboard };
    }
    const { rows } = await app.pg.pool.query(
      `SELECT data,updated_at FROM leaderboard WHERE tournament_id=$1
       ORDER BY updated_at DESC NULLS LAST,id DESC LIMIT 1`, [tournamentId]);
    return publicBoard(rows[0]) ?? reply.code(503).send({ error: 'Fantasy standings unavailable' });
  });
}
export default buildLeaderboardRoutes;
