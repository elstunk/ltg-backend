import { createHash } from 'node:crypto';
import { signInDestination } from './pilot-pages.js';

const lifetime = 7 * 24 * 60 * 60;
const format = /^[\w-]{43}$/;

export const sessionDigest = token => createHash('sha256').update(token).digest('hex');

export function pilotSession(origin) {
  const secure = origin.protocol === 'https:';
  const name = secure ? '__Host-ltg_pilot_session' : 'ltg_pilot_session';
  return {
    read(req) {
      const token = (req.headers.cookie ?? '').split(';').map(part => part.trim())
        .find(part => part.startsWith(name + '='))?.slice(name.length + 1);
      return format.test(token ?? '') ? token : '';
    },
    write(reply, token, maxAge = lifetime) {
      reply.header('Set-Cookie', `${name}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`);
    }
  };
}

export function installPilotGate(app, pool, session, origin, invited, isScheduledRequest = () => false) {
  app.decorateRequest('pilotAccount', null);
  app.addHook('onRequest', async (req, reply) => {
    reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer')
      .header('X-Content-Type-Options', 'nosniff').header('X-Frame-Options', 'DENY');
    const path = req.url.split('?')[0];
    const get = req.method === 'GET';
    if (!get && req.headers.origin && req.headers.origin !== origin.origin)
      return reply.code(403).send({error:'Invalid request origin'});
    if (get && (path === '/pilot/health' || path === '/auth/login' || path === '/auth/verify' ||
        /^\/assets\/[\w.-]+\.(js|css)$/.test(path))) return;
    if (req.method === 'POST' && ['/api/auth/request-link', '/api/auth/verify-link'].includes(path)) return;
    if (isScheduledRequest(req)) return;

    const token = session.read(req);
    if (token) {
      const {rows} = await pool.query(`SELECT u.id,u.email FROM ltg_sessions s JOIN users u ON u.id=s.user_id
        WHERE s.digest=$1 AND s.revoked_at IS NULL AND s.expires_at>now() AND u.email=ANY($2::text[])`,
        [sessionDigest(token), invited]);
      if (rows[0]) {
        req.pilotAccount = rows[0];
        return;
      }
      session.write(reply, '', 0);
    }
    if (get && !path.startsWith('/api/')) {
      const next = signInDestination(req.url);
      return reply.redirect(next && next !== '/' ? '/auth/login?' + new URLSearchParams({next}) : '/auth/login');
    }
    return reply.code(401).send({error:'Sign in required'});
  });
}
