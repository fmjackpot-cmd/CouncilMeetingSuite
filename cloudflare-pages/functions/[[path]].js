import { createDirectory, json } from '../../dashboard/netlify/lib/room-directory.mjs';
import { createProvisioner } from '../../dashboard/netlify/lib/provision-tunnel.mjs';
import { createRoomStore } from '../lib/d1-room-store.mjs';

const prefix = '/.netlify/functions/';
const encoder = new TextEncoder();
const hex = bytes => Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
const digest = async value => hex(await crypto.subtle.digest('SHA-256', encoder.encode(value)));

async function hashCode(code, salt) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(code), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: encoder.encode(salt), iterations: 100_000 }, key, 256,
  ));
}

async function allowRequest(context, scope, limit) {
  const { env, request } = context;
  const ip = request.headers.get('CF-Connecting-IP') || 'local';
  const key = scope + ':' + await digest(ip);
  const minute = Math.floor(Date.now() / 60000);
  const query = env.SUITE_DB.prepare(`
    INSERT INTO suite_rate_limits (key, minute, attempts) VALUES (?, ?, 1)
    ON CONFLICT(key) DO UPDATE SET minute = excluded.minute,
      attempts = CASE WHEN minute = excluded.minute THEN attempts + 1 ELSE 1 END
    WHERE minute != excluded.minute OR attempts < ?
    RETURNING attempts
  `);
  const count = await query.bind(key, minute, limit).first();
  if (crypto.getRandomValues(new Uint8Array(1))[0] === 0) {
    context.waitUntil(env.SUITE_DB.prepare('DELETE FROM suite_rate_limits WHERE minute < ?')
      .bind(minute - 1440).run().catch(() => {}));
  }
  return Boolean(count);
}

export async function onRequest(context) {
  const { request, env } = context;
  const path = new URL(request.url).pathname;
  if (![prefix + 'room-directory', prefix + 'provision-tunnel'].includes(path)) return context.next();
  const { SUITE_DB: database, SUITE_TUNNEL_DOMAIN: domain, SUITE_REGISTRATION_KEY: registrationKey } = env;
  if (!database || !registrationKey || !/^(?:[a-z0-9-]+\.)+[a-z0-9-]+$/.test(domain || '')) {
    return json({ error: 'Cloudflare Pages 회의 목록 설정이 필요합니다.' }, 503);
  }
  try {
    if (path === prefix + 'room-directory') {
      return await createDirectory({
        store: createRoomStore(database), registrationKey, adminKey: registrationKey, domain, hashCode,
        hashOwner: (owner, salt) => digest(salt + ':' + owner),
        allowAction: action => ['force-close', 'join-admin'].includes(action)
          ? allowRequest(context, 'room-admin', 10)
          : !['join', 'create'].includes(action) || allowRequest(context, 'directory', 60),
      })(request);
    }
    const { CF_ACCOUNT_ID: account, CF_ZONE_ID: zone, CF_TUNNEL_API_TOKEN: apiToken } = env;
    if (!/^[a-f0-9]{32}$/.test(account || '') || !/^[a-f0-9]{32}$/.test(zone || '') || !apiToken) {
      return json({ error: '터널 발급 서버 설정이 필요합니다.' }, 503);
    }
    if (request.method === 'POST' && !await allowRequest(context, 'tunnel', 5)) {
      return json({ error: '요청이 너무 많습니다. 잠시 후 다시 시도해주세요.' }, 429);
    }
    return await createProvisioner({ account, zone, domain, apiToken, registrationKey })(request);
  } catch (error) {
    console.error('Pages meeting function failed:', error.name);
    return json({ error: '회의 서비스에 연결하지 못했습니다.' }, 503);
  }
}