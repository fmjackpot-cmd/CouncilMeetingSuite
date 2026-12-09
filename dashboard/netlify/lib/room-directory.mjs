import { randomBytes, randomInt, scryptSync, timingSafeEqual } from 'node:crypto';

const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
const pattern = /^[abcdefghjkmnpqrstuvwxyz23456789]{5}$/;
export const json = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const hash = (value, salt) => scryptSync(value, salt, 32).toString('hex');
const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const summary = room => ({ id: room.id, name: room.name, online: Date.now() - room.lastSeen < 120000,
  ...(Array.isArray(room.files) ? { files: room.files } : {}) });

export function createDirectory({ store, registrationKey, adminKey, domain, hashCode = hash, hashOwner = hash, allowAction = () => true }) {
  const read = id => store.getWithMetadata(id, { type: 'json', consistency: 'strong' });
  return async request => {
    if (request.method === 'GET') {
      if (store.listOpenRooms) {
        const rooms = await store.listOpenRooms();
        return json({ rooms: rooms.map(summary) });
      }
      const rooms = [];
      for await (const page of store.list({ paginate: true, prefix: 'open/' })) {
        const entries = await Promise.all(page.blobs.map(({ key }) => read(key)));
        rooms.push(...entries.filter(entry => entry?.data.open && entry.data.lastSeen).map(entry => summary(entry.data)));
      }
      return json({ rooms: rooms.sort((a, b) => a.name.localeCompare(b.name, 'ko')) });
    }
    if (request.method !== 'POST') return json({ error: '허용되지 않은 요청입니다.' }, 405);
    const origin = request.headers.get('origin');
    if (origin && origin !== new URL(request.url).origin) return json({ error: '허용되지 않은 요청입니다.' }, 403);
    const raw = await request.text();
    if (raw.length > 4096) return json({ error: '요청이 너무 큽니다.' }, 413);
    let body;
    try { body = JSON.parse(raw); } catch { return json({ error: '잘못된 요청입니다.' }, 400); }
    if (!body || typeof body !== 'object') return json({ error: '잘못된 요청입니다.' }, 400);
    if (!await allowAction(body.action)) return json({ error: '요청이 너무 많습니다. 잠시 후 다시 시도해주세요.' }, 429);
    const bearer = Buffer.from(request.headers.get('authorization') || '').toString('hex');
    if (body.action === 'create') {
      if (!same(bearer, Buffer.from('Bearer ' + registrationKey).toString('hex'))) return json({ error: '서버 등록 키를 확인해주세요.' }, 401);
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      if (!name || name.length > 64 || typeof body.code !== 'string' || !body.code.trim() ||
          body.code.length > 128 || typeof body.host !== 'string' || !pattern.test(body.host)) {
        return json({ error: '회의 이름, 접속코드, PC 주소를 확인해주세요.' }, 400);
      }
      const salt = randomBytes(16).toString('hex');
      const ownerToken = randomBytes(32).toString('hex');
      const codeHash = await hashCode(body.code, salt);
      const ownerHash = await hashOwner(ownerToken, salt);
      for (let attempt = 0; attempt < 8; attempt++) {
        const id = Array.from({ length: 5 }, () => alphabet[randomInt(alphabet.length)]).join('');
        const room = { id, name, host: body.host, salt, codeHash, ownerHash, open: true, lastSeen: 0 };
        const result = await store.setJSON('open/' + id, room, { onlyIfNew: true });
        if (result.modified) return json({ ...summary(room), ownerToken }, 201);
        if (await store.hasOpenName?.(name)) return json({ error: '같은 이름의 열린 회의가 있습니다.' }, 409);
      }
      return json({ error: '회의 ID를 발급하지 못했습니다.' }, 503);
    }
    const id = typeof body.id === 'string' ? body.id.trim().toLowerCase() : '';
    if (!pattern.test(id)) return json({ error: '회의 ID를 확인해주세요.' }, 400);
    const key = 'open/' + id;
    const entry = await read(key);
    const room = entry?.data;
    const forceClose = body.action === 'force-close';
    const adminJoin = body.action === 'join-admin';
    if (forceClose || adminJoin) {
      if (!adminKey) return json({ error: 'Cloudflare Pages에 회의 관리 코드를 설정해주세요.' }, 503);
      if (!same(bearer, Buffer.from('Bearer ' + adminKey).toString('hex'))) {
        return json({ error: '회의 관리 코드를 확인해주세요.' }, 401);
      }
    }
    if (!room?.open) return json({ error: '열린 회의를 찾을 수 없습니다.' }, 404);
    if (body.action === 'join' || adminJoin) {
      if (!room.lastSeen) return json({ error: '회의 자료를 준비 중입니다.' }, 409);
      if (typeof body.code !== 'string' || !body.code.length || body.code.length > 128 ||
          !same(await hashCode(body.code, room.salt), room.codeHash)) return json({ error: '접속코드를 확인해주세요.' }, 401);
      return json({ ...summary(room), origin: 'https://' + room.host + '.' + domain, lastPage: room.lastPage ?? null,
        ...(adminJoin ? { admin: true } : {}) });
    }
    if (!['heartbeat', 'close', 'force-close'].includes(body.action)) return json({ error: '잘못된 요청입니다.' }, 400);
    const authorization = request.headers.get('authorization') || '';
    if (!forceClose && (!/^Bearer [0-9a-f]{64}$/.test(authorization) || !same(await hashOwner(authorization.slice(7), room.salt), room.ownerHash))) {
      return json({ error: '회의 운영 권한을 확인해주세요.' }, 401);
    }
    const updated = { ...room, open: body.action === 'heartbeat', lastSeen: Date.now() };
    if (body.action === 'heartbeat') {
      if (Number.isSafeInteger(body.lastPage) && body.lastPage > 0) updated.lastPage = body.lastPage;
      if (Array.isArray(body.files)) {
        const names = body.files.slice(0, 9).filter(name => typeof name === 'string')
          .map(name => name.split(/[/\\]/).pop().replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, '').trim())
          .map(name => Array.from(name).slice(0, 180).join(''));
        updated.files = [...new Set(names.filter(Boolean))];
      }
    }
    const result = await store.setJSON(key, updated, { onlyIfMatch: entry.etag });
    return result.modified ? json(summary(updated)) : json({ error: '회의 상태가 변경됐습니다. 다시 시도해주세요.' }, 409);
  };
}
