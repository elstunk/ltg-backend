import { accessRoutes } from './src/routes/access.js';
// server.js
import Fastify from 'fastify';
import cors from '@fastify/cors';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import { database } from './src/lib/database.js';
import { sync } from './src/lib/schedule.js';
import dotenv from 'dotenv';

import { buildPlayerRoutes } from './src/routes/player.js';
import { buildTournamentRoutes } from './src/routes/tournament.js';
import * as leaderboardMod from './src/routes/leaderboard.js';
import { golfNewsRoutes } from './src/routes/golf-news.js';

dotenv.config();

const app = Fastify({
  disableRequestLogging: true,
  logger: {
    serializers: {
      req: req => ({ method: req.method, path: req.url.split('?')[0] }),
      err: err => ({ name: err.name, code: err.code })
    },
    level: process.env.LOG_LEVEL || 'info',
    transport: process.env.NODE_ENV === 'production' ? undefined : { target: 'pino-pretty' },
  },
});

const pool = await database();
app.setErrorHandler((error, req, reply) => {
  const status = error.statusCode >= 400 && error.statusCode < 500 ? error.statusCode : 500;
  req.log.error({ err: error }, "Request failed");
  reply.code(status).send({ error: status === 500 ? "Service unavailable" : "Invalid request" });
});
app.decorate('pg', { pool });

// Log each route
app.addHook('onRoute', (r) => app.log.info({ method: r.method, url: r.url }, 'route added'));

// Core plugins
await app.register(cors, { origin: true });
await app.register(swagger, { openapi: { info: { title: 'Fantasy Golf API', version: '1.0.0' } } });
await app.register(swaggerUi, { routePrefix: '/docs' });

// Health
app.get('/api/health', async () => ({ ok: true }));

// Routes
await app.register(accessRoutes, { prefix: '/api' });
await app.register(buildPlayerRoutes, { prefix: '/api' });
await app.register(buildTournamentRoutes, { prefix: '/api' });
await app.register(golfNewsRoutes, { prefix: '/api' });

// Leaderboard (default or named)
app.log.info('[boot] resolving leaderboard plugin export');
app.log.info('[boot] leaderboard module keys: ' + Object.keys(leaderboardMod).join(', '));
const leaderboardPlugin = leaderboardMod.default ?? leaderboardMod.buildLeaderboardRoutes;
if (!leaderboardPlugin) throw new Error('src/routes/leaderboard.js must export default or buildLeaderboardRoutes');
await app.register(leaderboardPlugin, { prefix: '/api' });

// Enable on a single always-running instance only. No public sync route.
if (process.env.PGA_DAILY_SYNC === '1') {
  let timer;
  async function refresh() {
    try {
      const events = await sync(pool);
      app.log.info({ events }, 'PGA schedule refreshed');
    } catch (error) {
      app.log.error({ code: error.code || error.name }, 'PGA refresh failed');
    } finally {
      timer = setTimeout(refresh, 86400000);
      timer.unref();
    }
  }
  app.addHook('onClose', async () => clearTimeout(timer));
  void refresh();
}

// Listen
const portBase = Number(process.env.PORT || 3000);
const host = process.env.HOST || '0.0.0.0';
try {
  await app.listen({ port: portBase, host });
  app.log.info({ port: portBase, host }, 'API listening');
} catch (err) {
  if (err?.code === 'EADDRINUSE') {
    const nextPort = portBase + 1;
    app.log.warn(`Port ${portBase} in use — retrying on ${nextPort}`);
    await app.listen({ port: nextPort, host });
    app.log.info({ port: nextPort, host }, 'API listening');
  } else {
    app.log.error(err);
    process.exit(1);
  }
}

app.ready().then(() => {
  app.log.info('--- ROUTES ---');
  app.printRoutes({ includeHooks: false });
});
