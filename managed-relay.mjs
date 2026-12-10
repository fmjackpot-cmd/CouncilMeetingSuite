import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { isTocAsset } from './toc-assets.mjs';

const lifetime = 8 * 60 * 60 * 1000;
const roomPattern = /^[abcdefghjkmnpqrstuvwxyz23456789]{5}$/;
const protectedPaths = new Set(['/__local/events', '/.netlify/functions/meeting', '/.netlify/functions/meeting-document']);
const pagePaths = new Set(['/', '/index.html', '/live-session.js', '/dashboard-config.js', '/style.css',
  '/app.js', '/sha256.js', '/message-media.js', '/manifest.json']);

export function createRelayGate({ directoryOrigin, publicOrigin, linkSecret, fetchDirectory = fetch }) {
  const sessions = new Map();
  function startSession(response, id, admin = false, expires = Date.now() + lifetime) {
    const now = Date.now();
    for (const [token, session] of sessions) if (session.expires <= now) sessions.delete(token);
    if (sessions.size >= 2048) {
      response.writeHead(503).end();
      return;
    }
    const token = randomBytes(32).toString('hex');
    sessions.set(token, { id, admin, expires });
    response.writeHead(303, {
      Location: '/?room=' + id,
      'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
      'Set-Cookie': 'suite_session=' + token + '; Max-Age=' + Math.ceil((expires - now) / 1000) +
        '; Path=/; HttpOnly; Secure; SameSite=Lax',
    }).end();
  }
  return async (request, response) => {
    const url = new URL(request.url, publicOrigin);
    if (request.method === 'GET' && url.pathname === '/__suite/health') {
      response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({ ok: true }));
      return false;
    }
    if (request.method === 'GET' && url.pathname === '/__suite/invite') {
      const ticket = url.searchParams.get('ticket') || '';
      const matched = /^([a-z2-9]{5})\.(viewer|admin)\.(\d{10})\.([0-9a-f]{64})$/.exec(ticket);
      if (linkSecret && matched) {
        const [, id, mode, expiry, signature] = matched;
        const expires = Number(expiry) * 1000;
        const expected = createHmac('sha256', linkSecret).update(`${id}.${mode}.${expiry}`).digest();
        if (roomPattern.test(id) && expires > Date.now() && expires <= Date.now() + lifetime &&
            timingSafeEqual(expected, Buffer.from(signature, 'hex'))) {
          startSession(response, id, mode === 'admin', expires);
          return false;
        }
      }
      response.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end('유효하지 않거나 만료된 링크입니다. 운영자에게 새 링크를 요청해주세요.');
      return false;
    }
    const adminJoin = url.pathname === '/__suite/join-admin';
    if (request.method === 'POST' && (adminJoin || url.pathname === '/__suite/join')) {
      const fromDirectory = request.headers.origin === directoryOrigin ||
        (directoryOrigin === 'https://meet.enylyn.stream' && request.headers.origin === 'https://ccmsuite.pages.dev');
      if (!directoryOrigin || !fromDirectory) {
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
      const adminCode = form.get('adminCode') || '';
      if (!roomPattern.test(id) || !code || code.length > 128 ||
          (adminJoin && !/^[!-~]{1,128}$/.test(adminCode))) {
        response.writeHead(400).end();
        return false;
      }
      try {
        const headers = { 'Content-Type': 'application/json', 'User-Agent': 'CouncilMeetingSuite/1.5.15' };
        if (adminJoin) headers.Authorization = 'Bearer ' + adminCode;
        const verified = await fetchDirectory(directoryOrigin + '/.netlify/functions/room-directory', {
          method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000), headers,
          body: JSON.stringify({ action: adminJoin ? 'join-admin' : 'join', id, code }),
        });
        if (verified.status >= 500) throw new Error('Directory unavailable');
        const authorization = verified.ok ? await verified.json() : null;
        if (authorization?.origin !== publicOrigin || (adminJoin && authorization.admin !== true)) {
          response.writeHead(403).end();
          return false;
        }
      } catch {
        response.writeHead(503).end();
        return false;
      }
      startSession(response, id, adminJoin);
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
        }
        response.writeHead(303, { Location: entry.href, 'Cache-Control': 'no-store' }).end();
        return false;
      }
      response.writeHead(403, { 'Cache-Control': 'no-store' }).end();
      return false;
    }
    request.suiteAdmin = session.admin;
    if (protectedPaths.has(url.pathname) ? url.searchParams.get('room') === session.id :
        pagePaths.has(url.pathname) || url.pathname.startsWith('/vendor/') || isTocAsset(url.pathname)) return true;
    response.writeHead(404).end();
    return false;
  };
}