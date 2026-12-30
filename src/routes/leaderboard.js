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
    const { rows } = await app.pg.pool.query(
      `SELECT data,updated_at FROM leaderboard WHERE tournament_id=$1
       ORDER BY updated_at DESC NULLS LAST,id DESC LIMIT 1`, [tournamentId]);
    return publicBoard(rows[0]) ?? reply.code(503).send({ error: 'Fantasy standings unavailable' });
  });
}
export default buildLeaderboardRoutes;
