import Fastify from 'fastify';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { database } from '../src/lib/database.js';
import { installPilotGate, pilotSession } from '../src/lib/pilot-access.js';
import { accessRoutes, pilotInviteList } from '../src/routes/access.js';
import tournament from '../src/routes/tournament.js';
import leaderboard from '../src/routes/leaderboard.js';
import { golfNewsRoutes } from '../src/routes/golf-news.js';
import { createOneDriveSync, isSyncRequest, oneDriveConfig, syncPath } from '../src/lib/onedrive-sync.js';

const dist = process.env.LTG_PILOT_DIST;
const expectedDatabase = process.env.LTG_PILOT_DATABASE || 'ltg_pilot';
const origin = new URL(process.env.FRONTEND_URL);
const local = ['127.0.0.1', 'localhost'].includes(origin.hostname);
if (process.env.LTG_PILOT_MODE !== '1' || !dist || !process.env.DATABASE_URL ||
    (!local && origin.protocol !== 'https:'))
  throw new Error('Invalid isolated pilot configuration');

const session = pilotSession(origin);
const invited = pilotInviteList(process.env.LTG_PILOT_EMAILS);
const app = Fastify({disableRequestLogging: true, bodyLimit: 16384});
const pool = await database();
const databaseName = (await pool.query('SELECT current_database() AS name')).rows[0].name;
if (databaseName !== expectedDatabase || (!local && databaseName !== 'ltg_pilot'))
  throw new Error('Expected a dedicated pilot database');
await pool.query('SELECT 1 FROM ltg_schedule LIMIT 1');
const driveConfig = oneDriveConfig(process.env,origin);
const oneDrive = createOneDriveSync(pool,driveConfig);
installPilotGate(app, pool, session, origin, invited, req => isSyncRequest(req,driveConfig));
if (driveConfig?.syncKey) {
  app.post(syncPath, async (req,reply) => {
    if (!isSyncRequest(req,driveConfig)) return reply.code(401).send({error:'Sign in required'});
    await oneDrive.refresh(driveConfig.leagueId);
    return reply.code(204).send();
  });
}
if (oneDrive) {
  let interval;
  const refreshCareer = () => { void oneDrive.refresh(driveConfig.leagueId).catch(() => {}); };
  app.addHook('onListen', async () => {
    refreshCareer();
    interval = setInterval(refreshCareer, 60 * 60 * 1000).unref();
  });
  app.addHook('onClose', async () => clearInterval(interval));
}
app.get('/pilot/health', async (_, reply) => {
  try {
    await pool.query('SELECT 1 FROM ltg_schedule LIMIT 1');
    return {ok:true};
  } catch {
    return reply.code(503).send({ok:false});
  }
});
app.decorate('pg', {pool});
app.addHook('onClose', () => pool.end());
await app.register(accessRoutes,{prefix:'/api',pilotMode:true,pilotSession:session,oneDrive});
for (const plugin of [tournament,leaderboard,golfNewsRoutes]) await app.register(plugin,{prefix:'/api'});

const index = await readFile(join(dist,'index.html'));
for (const name of await readdir(join(dist,'assets'))) {
  if (!/^[\w.-]+\.(js|css)$/.test(name)) continue;
  const body = await readFile(join(dist,'assets',name));
  app.get('/assets/' + name, async (_, reply) => reply.type(
    name.endsWith('.js') ? 'text/javascript' : 'text/css').send(body));
}
app.setNotFoundHandler((req, reply) => {
  const path = req.url.split('?')[0];
  if (req.method === 'GET' && (path === '/' || /^\/(season|rules|leagues(?:\/new|\/\d+(?:\/(?:settings|finance|rules|practice|compare)|\/history(?:\/teams\/\d+)?|\/teams\/\d+)?)?|research\/[^/]+|lineup\/[^/]+|leaderboard\/[^/]+|auth\/(login|verify))$/.test(path)))
    return reply.type('text/html').send(index);
  return reply.code(404).send({error:'Not found'});
});
await app.listen({port:Number(process.env.PORT || 3000),host:local ? '127.0.0.1' : '0.0.0.0'});
