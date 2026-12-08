import { createProvisioner, json } from '../lib/provision-tunnel.mjs';
export { createProvisioner } from '../lib/provision-tunnel.mjs';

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