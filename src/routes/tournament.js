/** @param {import('fastify').FastifyInstance} app */
export async function buildTournamentRoutes(app) {
  const pool = app.pg.pool;

  // Health
  app.get('/tournament/health', async () => ({ ok: true, where: 'tournament routes' }));

  // List tournaments
  app.get('/tournaments', async (req, reply) => {
    try {
      const { rows } = await pool.query(`
        select *
        from tournaments
        order by case when status='live' then 0 when status='upcoming' then 1 else 2 end,
          case when status='upcoming' then start_date end asc,
          start_date desc nulls last, id
        limit 500
      `);
      return rows;
    } catch (err) {
      app.log.error({ err }, 'tournaments query failed');
      reply.code(500);
      return { error: 'tournaments query failed' };
    }
  });

  // Imported fields remain read-only until every listed player has a supplied tier.
  app.get('/tournament/:id/research', async (req, reply) => {
    const { id } = req.params;
    if (!/^[1-9]\d{0,9}$/.test(id) || Number(id) > 2147483647) {
      return reply.code(404).send({ error: 'tournament not found' });
    }
    const { rows } = await pool.query(
      `SELECT t.id, t.name, t.tour, t.start_date, t.end_date, t.status,
              f.source_url, f.rounds, c.tournament_id AS contest_id, s.season, s.segment,
              CASE WHEN c.tiers IS NULL THEN f.tier ELSE c.tiers->>f.player_id END AS tier,
              c.tee_times->>f.player_id AS tee_time, f.player_id=ANY(c.withdrawn) AS withdrawn, p.player_id, p.name AS player_name, p.country
         FROM tournaments t
         LEFT JOIN ltg_schedule s ON s.tournament_id=t.id
         LEFT JOIN ltg_fields c ON c.tournament_id=t.id
         LEFT JOIN tournament_players f ON f.tournament_id = t.id AND
           (CASE WHEN c.tiers IS NULL THEN f.listed ELSE c.tiers ? f.player_id END)
         LEFT JOIN players p ON p.player_id = f.player_id
        WHERE t.id = $1 ORDER BY p.name, p.player_id`, [id]);
    if (!rows.length) return reply.code(404).send({ error: 'tournament not found' });
    const { name, tour, start_date, end_date, status, source_url } = rows[0];
    return {
      meta: { id: rows[0].id, name, tour, start_date, end_date, status, source_url },
      field_only: !rows.every(row => row.tier?.trim()),
      submission_enabled: Boolean(rows[0].contest_id),
      season: rows[0].season, segment: rows[0].segment,
      player_form: rows.filter(row => row.player_id).map(row => ({
        player_id: row.player_id, name: row.player_name, country: row.country, rounds: row.rounds, tier: row.tier, tee_time: row.tee_time, withdrawn: Boolean(row.withdrawn)
      }))
    };
  });

  // One tournament by id
  app.get('/tournaments/:id', async (req, reply) => {
    const { id } = req.params;
    if (!/^[1-9]\d{0,9}$/.test(id) || Number(id) > 2147483647)
      return reply.code(404).send({ error: 'tournament not found' });
    try {
      const { rows } = await pool.query('select * from tournaments where id = $1', [id]);
      if (rows.length === 0) {
        reply.code(404);
        return { error: 'tournament not found' };
      }
      return rows[0];
    } catch (err) {
      app.log.error({ err, id }, 'tournament by id query failed');
      reply.code(500);
      return { error: 'tournament by id query failed' };
    }
  });
}
export default buildTournamentRoutes;
