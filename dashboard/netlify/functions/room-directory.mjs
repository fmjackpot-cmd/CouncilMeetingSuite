import { createDirectory, json } from '../lib/room-directory.mjs';
export { createDirectory } from '../lib/room-directory.mjs';

export const config = {
  path: '/.netlify/functions/room-directory',
  rateLimit: { windowLimit: 60, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};

export default async request => {
  const registrationKey = process.env.SUITE_REGISTRATION_KEY;
  const domain = process.env.SUITE_TUNNEL_DOMAIN;
  if (!registrationKey || !/^(?:[a-z0-9-]+\.)+[a-z0-9-]+$/.test(domain || '')) {
    return json({ error: '회의 목록 설정이 필요합니다.' }, 503);
  }
  try {
    const { getStore } = await import('@netlify/blobs');
    return await createDirectory({ store: getStore({ name: 'suite-rooms', consistency: 'strong' }), registrationKey, domain })(request);
  } catch (error) {
    console.error('Room directory request failed:', error.name);
    return json({ error: '회의 목록에 접근할 수 없습니다.' }, 503);
  }
};