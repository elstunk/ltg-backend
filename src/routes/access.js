import { registerSeasons } from './seasons.js';
import { registerLeagues } from './leagues.js';
import { signInDestination } from '../lib/pilot-pages.js';
import { registerTeams } from './teams.js';
import { createHash, randomBytes } from 'node:crypto';

const token = () => randomBytes(32).toString('base64url');
const hash = value => createHash('sha256').update(value).digest('hex');
const bearer = req => hash(/^Bearer ([\w-]{43})$/i.exec(req.headers.authorization)?.[1] || '');
const validEmail = email => email.length <= 254 && /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email);
const unavailable = reply => reply.code(503).send({ error: 'Sign-in unavailable' });

async function deliver(email, link) {
  const { sendMagicLink } = await import('../../lib/email.js');
  return sendMagicLink(email, link);
}

export function pilotInviteList(pilotEmails) {
  const invited = [...new Set((pilotEmails || '').split(',').map(email => email.trim().toLowerCase()))];
  if (invited.length !== 10 || !invited.every(validEmail))
    throw new Error('Pilot mode requires exactly ten distinct valid email addresses');
  return invited;
}

export async function accessRoutes(app, { send = deliver, frontend = process.env.FRONTEND_URL,
  pilotMode = process.env.LTG_PILOT_MODE === '1', pilotEmails = process.env.LTG_PILOT_EMAILS,
  pilotSession = null, oneDrive = null } = {}) {
  const invited = pilotMode ? pilotInviteList(pilotEmails) : null;

  const db = app.pg.pool;
  const limits = new Map();
  app.addHook('onRequest', async (_, reply) => { reply.header('Cache-Control', 'no-store'); });
  app.setErrorHandler((_, req, reply) => unavailable(reply));

  app.post('/auth/request-link', async (req, reply) => {
    if (!frontend || (send === deliver && (!process.env.RESEND_API_KEY || !process.env.RESEND_FROM)))
      return unavailable(reply);
    const origin = new URL(frontend);
    if (origin.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(origin.hostname))
      return unavailable(reply);
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!validEmail(email))
      return reply.code(400).send({ error: 'Valid email required' });
    const now = Date.now();
    for (const [ip, limit] of limits) if (limit.until <= now) limits.delete(ip);
    const bucket = limits.get(req.ip) || { count: 0, until: now + 60000 };
    limits.set(req.ip, bucket);
    if (++bucket.count > 10) return reply.code(429).send({ error: 'Try again later' });

    if (invited && !invited.includes(email)) return { ok: true };

    const secret = token();
    const result = await db.query(`INSERT INTO ltg_links(email,digest) VALUES ($1,$2)
      ON CONFLICT(email) DO UPDATE SET digest=excluded.digest, requested_at=now(), used_at=NULL
      WHERE ltg_links.requested_at < now()-interval '1 minute' RETURNING 1`, [email, hash(secret)]);
    if (result.rows.length) {
      const fragment = new URLSearchParams({ token: secret });
      const next = signInDestination(req.body?.next);
      if (next) fragment.set('next',next);
      const event = req.body?.event;
      if (typeof event === 'string' && /^[1-9][0-9]{0,9}$/.test(event) && Number(event) <= 2147483647)
        fragment.set('event', event);
      const url = new URL('/auth/verify', origin);
      url.hash = fragment.toString();
      const sent = await send(email, url.href);
      if (!sent.ok) return unavailable(reply);
    }
    return { ok: true };
  });

  async function verify(req, reply) {
    const value = req.body?.token ?? req.query?.token;
    if (typeof value !== 'string' || !/^[\w-]{43}$/.test(value))
      return reply.code(400).send({ error: 'Invalid link' });
    const session = token();
    const ttl = Number(process.env.LINK_TTL_MINUTES || 30);
    if (!Number.isSafeInteger(ttl) || ttl < 1 || ttl > 1440) return unavailable(reply);
    const { rows } = await db.query(`WITH consumed AS (
      UPDATE ltg_links SET used_at=now() WHERE digest=$1 AND used_at IS NULL
        AND requested_at > now()-make_interval(mins => $3::integer)
        AND ($4::text[] IS NULL OR email=ANY($4)) RETURNING email
    ), account AS (
      INSERT INTO users(email) SELECT email FROM consumed
      ON CONFLICT(email) DO UPDATE SET email=excluded.email RETURNING id
    ) INSERT INTO ltg_sessions(digest,user_id,expires_at)
      SELECT $2,id,now()+interval '7 days' FROM account RETURNING 1`, [hash(value), hash(session), ttl, invited]);
    if (!rows.length) return reply.code(400).send({ error: 'Expired or used link' });
    pilotSession?.write(reply, session);
    return { ok: true, token: session };
  }
  app.post('/auth/verify-link', verify);
  app.get('/auth/verify-link', verify);

  async function account(req) {
    if (pilotSession) return req.pilotAccount;
    const { rows } = await db.query(`SELECT u.id,u.email FROM ltg_sessions s JOIN users u ON u.id=s.user_id
      WHERE s.digest=$1 AND s.revoked_at IS NULL AND s.expires_at>now()`, [bearer(req)]);
    const user = rows[0];
    if (user && (!invited || invited.includes(user.email))) return user;
  }
  app.get('/me', async (req, reply) => {
    const user = await account(req);
    return user ? { ok: true, user } : reply.code(401).send({ error: 'Sign in required' });
  });
  app.post('/auth/logout', async (req, reply) => {
    const digest = pilotSession ? hash(pilotSession.read(req)) : bearer(req);
    await db.query('UPDATE ltg_sessions SET revoked_at=now() WHERE digest=$1 AND revoked_at IS NULL', [digest]);
    if (pilotSession) {
      pilotSession.write(reply, '', 0);
      return { ok: true, redirectToLogin: true };
    }
    return { ok: true };
  });

  registerTeams(app, account);
  registerSeasons(app, account);
  registerLeagues(app, account, pilotSession ? oneDrive : null);
}
