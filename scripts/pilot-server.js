import Fastify from 'fastify';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { database } from '../src/lib/database.js';
import { accessRoutes } from '../src/routes/access.js';
import tournament from '../src/routes/tournament.js';
import leaderboard from '../src/routes/leaderboard.js';

const passcode = process.env.LTG_PILOT_PASSCODE;
const dist = process.env.LTG_PILOT_DIST;
const expectedDatabase = process.env.LTG_PILOT_DATABASE || 'ltg_pilot';
const origin = new URL(process.env.FRONTEND_URL);
const local = ['127.0.0.1', 'localhost'].includes(origin.hostname);
if (process.env.LTG_PILOT_MODE !== '1' || !dist || !process.env.DATABASE_URL ||
    passcode?.length < 32 || !passcode || (!local && origin.protocol !== 'https:'))
  throw new Error('Invalid isolated pilot configuration');

const digest = value => createHash('sha256').update(value).digest();
const matches = (left, right) => timingSafeEqual(digest(left), digest(right));
const cookie = local ? 'ltg_pilot' : '__Host-ltg_pilot';
const lifetime = 7 * 24 * 60 * 60;
const sign = expires => createHmac('sha256', passcode).update('ltg-pilot:' + expires).digest('base64url');
const signin = `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>LumberTier Golf Pilot</title><main><h1>LumberTier Golf Pilot</h1>
<form><label>Pilot access code <input name="code" type="password" required></label> <button>Continue</button></form>
<p role="status"></p></main>
<script>
const form = document.querySelector('form');
form.addEventListener('submit', async event => {
  event.preventDefault();
  const status = document.querySelector('[role=status]');
  try {
    const response = await fetch('/pilot/access', {method:'POST', body:new URLSearchParams(new FormData(form))});
    if (response.ok && response.status === 204) {
      if (location.pathname === '/pilot/access') location.replace('/');
      else location.reload();
    } else status.textContent = 'Access code was not accepted.';
  } catch { status.textContent = 'Could not connect. Please try again.'; }
});
</script></html>`;
const app = Fastify({disableRequestLogging: true, bodyLimit: 16384});
app.addContentTypeParser('application/x-www-form-urlencoded', {parseAs:'string'},
  (_, body, done) => done(null, new URLSearchParams(body)));

app.addHook('onRequest', async (req, reply) => {
  reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer')
    .header('X-Content-Type-Options', 'nosniff').header('X-Frame-Options', 'DENY');
  const path = req.url.split('?')[0];
  if (path === '/pilot/access' || (path === '/pilot/health' && req.method === 'GET')) return;
  const value = (req.headers.cookie ?? '').split(';').map(part => part.trim())
    .find(part => part.startsWith(cookie + '='))?.slice(cookie.length + 1) ?? '';
  const [expires, signature] = value.split('.');
  const authenticated = /^\d{10}$/.test(expires) && Number(expires) > Date.now() / 1000 &&
    typeof signature === 'string' && matches(signature, sign(expires));
  if (authenticated) return;
  if (path.startsWith('/api/')) return reply.code(401).send({error:'Pilot access required'});
  return reply.code(401).type('text/html').send(signin);
});
app.get('/pilot/access', async (_, reply) => reply.type('text/html').send(signin));
app.post('/pilot/access', unlock);
async function unlock(req, reply) {
  const candidate = req.body instanceof URLSearchParams ? req.body.get('code') : '';
  if (!matches(candidate ?? '', passcode)) return reply.code(401).type('text/html').send(signin);
  const expires = String(Math.floor(Date.now() / 1000) + lifetime);
  return reply.header('Set-Cookie', `${cookie}=${expires}.${sign(expires)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${lifetime}${local ? '' : '; Secure'}`)
    .code(204).send();
}

const pool = await database();
const databaseName = (await pool.query('SELECT current_database() AS name')).rows[0].name;
if (databaseName !== expectedDatabase || (!local && databaseName !== 'ltg_pilot'))
  throw new Error('Expected a dedicated pilot database');
await pool.query('SELECT 1 FROM ltg_schedule LIMIT 1');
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
for (const plugin of [accessRoutes,tournament,leaderboard]) await app.register(plugin,{prefix:'/api'});

const index = await readFile(join(dist,'index.html'));
for (const name of await readdir(join(dist,'assets'))) {
  if (!/^[\w.-]+\.(js|css)$/.test(name)) continue;
  const body = await readFile(join(dist,'assets',name));
  app.get('/assets/' + name, async (_, reply) => reply.type(
    name.endsWith('.js') ? 'text/javascript' : 'text/css').send(body));
}
app.setNotFoundHandler((req, reply) => {
  const path = req.url.split('?')[0];
  if (req.method === 'GET' && (path === '/' || /^\/(season|research\/[^/]+|lineup\/[^/]+|leaderboard\/[^/]+|auth\/(login|verify))$/.test(path)))
    return reply.type('text/html').send(index);
  return reply.code(404).send({error:'Not found'});
});
await app.listen({port:Number(process.env.PORT || 3000),host:local ? '127.0.0.1' : '0.0.0.0'});
