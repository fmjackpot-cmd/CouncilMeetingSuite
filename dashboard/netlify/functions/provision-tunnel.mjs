import { randomInt, timingSafeEqual } from 'node:crypto';

const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
const json = (data, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });

export function createProvisioner({ account, zone, domain, apiToken, registrationKey, fetchApi = fetch }) {
  async function cloudflare(path, method, body) {
    const response = await fetchApi('https://api.cloudflare.com/client/v4' + path, {
      method, headers: { Authorization: 'Bearer ' + apiToken, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    const result = await response.json();
    if (!response.ok || !result.success) throw new Error('Cloudflare operation failed');
    return result.result;
  }

  return async request => {
    if (request.method !== 'POST') return json({ error: '허용되지 않은 요청입니다.' }, 405);
    const supplied = Buffer.from(request.headers.get('authorization') || '');
    const expected = Buffer.from('Bearer ' + registrationKey);
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      return json({ error: '서버 등록 키를 확인해주세요.' }, 401);
    }
    const host = Array.from({ length: 5 }, () => alphabet[randomInt(alphabet.length)]).join('');
    const hostname = host + '.' + domain;
    const tunnels = '/accounts/' + account + '/cfd_tunnel';
    const records = '/zones/' + zone + '/dns_records';
    let tunnelId, recordId;
    try {
      const tunnel = await cloudflare(tunnels, 'POST', { name: 'suite-' + hostname, config_src: 'cloudflare' });
      tunnelId = tunnel.id;
      const path = tunnels + '/' + tunnelId;
      await cloudflare(path + '/configurations', 'PUT', {
        config: { ingress: [{ hostname, service: 'http://127.0.0.1:8889' }, { service: 'http_status:404' }] },
      });
      const record = await cloudflare(records, 'POST', {
        type: 'CNAME', name: hostname, content: tunnelId + '.cfargotunnel.com', proxied: true,
      });
      recordId = record.id;
      const token = await cloudflare(path + '/token', 'GET');
      if (typeof token !== 'string' || !token) throw new Error('Tunnel token unavailable');
      return json({ host, url: 'https://' + hostname, token }, 201);
    } catch {
      if (recordId) {
        try { await cloudflare(records + '/' + recordId, 'DELETE'); }
        catch { console.error('Tunnel provisioning DNS cleanup failed', recordId); }
      }
      if (tunnelId) {
        try { await cloudflare(tunnels + '/' + tunnelId, 'DELETE'); }
        catch { console.error('Tunnel provisioning tunnel cleanup failed', tunnelId); }
      }
      return json({ error: '터널을 발급하지 못했습니다.' }, 502);
    }
  };
}

export const config = {
  path: '/.netlify/functions/provision-tunnel',
  rateLimit: { windowLimit: 5, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};

export default request => {
  const { CF_ACCOUNT_ID: account, CF_ZONE_ID: zone, CF_TUNNEL_API_TOKEN: apiToken,
    SUITE_REGISTRATION_KEY: registrationKey, SUITE_TUNNEL_DOMAIN: domain } = process.env;
  const identifier = /^[a-f0-9]{32}$/;
  if (!identifier.test(account || '') || !identifier.test(zone || '') ||
      !apiToken || !registrationKey || !/^(?:[a-z0-9-]+\.)+[a-z0-9-]+$/.test(domain || '')) {
    return json({ error: '터널 발급 서버 설정이 필요합니다.' }, 503);
  }
  return createProvisioner({ account, zone, domain, apiToken, registrationKey })(request);
};