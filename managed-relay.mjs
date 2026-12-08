import { randomBytes } from 'node:crypto';

const lifetime = 8 * 60 * 60 * 1000;
const roomPattern = /^[abcdefghjkmnpqrstuvwxyz23456789]{5}$/;
const protectedPaths = new Set(['/__local/events', '/.netlify/functions/meeting', '/.netlify/functions/meeting-document']);
const pagePaths = new Set(['/', '/index.html', '/live-session.js', '/dashboard-config.js', '/style.css',
  '/app.js', '/sha256.js', '/message-media.js', '/manifest.json']);

export function createRelayGate({ directoryOrigin, publicOrigin, fetchDirectory = fetch }) {
  const sessions = new Map();
  return async (request, response) => {
    const url = new URL(request.url, publicOrigin);
    if (request.method === 'GET' && url.pathname === '/__suite/health') {
      response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({ ok: true }));
      return false;
    }
    if (request.method === 'POST' && url.pathname === '/__suite/join') {
      if (!directoryOrigin || request.headers.origin !== directoryOrigin) {
        response.writeHead(403).end();
        return false;
      }
      let size = 0;
      const chunks = [];
      for await (const chunk of request) {
        size += chunk.length;
        if (size > 2048) {
          response.writeHead(413).end();
          return false;
        }
        chunks.push(chunk);
      }
      const form = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
      const id = form.get('id') || '';
      const code = form.get('code') || '';
      if (!roomPattern.test(id) || !code || code.length > 128) {
        response.writeHead(400).end();
        return false;
      }
      try {
        const verified = await fetchDirectory(directoryOrigin + '/.netlify/functions/room-directory', {
          method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'join', id, code }),
        });
        if (verified.status >= 500) throw new Error('Directory unavailable');
        if (!verified.ok || (await verified.json()).origin !== publicOrigin) {
          response.writeHead(403).end();
          return false;
        }
      } catch {
        response.writeHead(503).end();
        return false;
      }
      const now = Date.now();
      for (const [token, session] of sessions) if (session.expires <= now) sessions.delete(token);
      if (sessions.size >= 2048) {
        response.writeHead(503).end();
        return false;
      }
      const token = randomBytes(32).toString('hex');
      sessions.set(token, { id, expires: now + lifetime });
      response.writeHead(303, {
        Location: '/?room=' + id + (form.get('mode') === 'admin' ? '&mode=admin' : ''), 'Cache-Control': 'no-store',
        'Set-Cookie': 'suite_session=' + token + '; Max-Age=28800; Path=/; HttpOnly; Secure; SameSite=Lax',
      }).end();
      return false;
    }
    const cookie = request.headers.cookie?.match(/(?:^|; )suite_session=([a-f0-9]{64})(?:;|$)/);
    const session = cookie && sessions.get(cookie[1]);
    const adminWrite = request.method === 'POST' && url.pathname === '/.netlify/functions/meeting' &&
      request.headers.origin === publicOrigin && request.headers.authorization?.startsWith('Bearer ');
    if (!session || session.expires <= Date.now() || (!['GET', 'HEAD'].includes(request.method) && !adminWrite)) {
      const room = url.searchParams.get('room')?.toLowerCase();
      if (directoryOrigin && request.method === 'GET' && ['/', '/index.html'].includes(url.pathname)) {
        const entry = new URL('/', directoryOrigin);
        if (roomPattern.test(room || '')) {
          entry.searchParams.set('room', room);
          if (url.searchParams.get('mode') === 'admin') entry.searchParams.set('mode', 'admin');
        }
        response.writeHead(303, { Location: entry.href, 'Cache-Control': 'no-store' }).end();
        return false;
      }
      response.writeHead(403, { 'Cache-Control': 'no-store' }).end();
      return false;
    }
    if (protectedPaths.has(url.pathname) ? url.searchParams.get('room') === session.id :
        pagePaths.has(url.pathname) || url.pathname.startsWith('/vendor/')) return true;
    response.writeHead(404).end();
    return false;
  };
}