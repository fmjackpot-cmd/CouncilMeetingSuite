import http from 'node:http';
import { createRelayGate } from './managed-relay.mjs';
import { serveTocAsset } from './toc-assets.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
import { createLocalServer } from './dashboard/scripts/local-server.mjs';

const [port, dataDirectory, keyFile, publicUrl, relayPort] = process.argv.slice(2);
const { server, missing, closeConnections } = createLocalServer({
  lan: true, dataDirectory,
  saveAdminKey: key => writeFileSync(keyFile, key, 'utf8'),
  onShutdown: stop,
});
const publicOrigin = publicUrl ? new URL(publicUrl) : null;
const sessionPath = new URL('./dashboard/netlify-deploy/live-session.js', import.meta.url);
const sessionSource = readFileSync(sessionPath, 'utf8');
const originalShareLink = /const shareLink = room => \{\s*const url = new URL\(location.href\);/;
const originalOwnerMenu = 'const ownerEndpoint = root.DASHBOARD_CONFIG?.meetingOwnerEndpoint;';
if (!originalShareLink.test(sessionSource) || !sessionSource.includes(originalOwnerMenu)) {
  throw new Error('Incompatible dashboard client bundle');
}
const directoryOrigin = process.env.SUITE_DIRECTORY_URL?.replace(/\/$/, '');
const managed = process.env.SUITE_MANAGED_RELAY === '1';
const sessionScript = sessionSource
  .replace(originalShareLink, () => 'const shareLink = room => {\n' +
    (publicOrigin ? '      const url = new URL(' + JSON.stringify((managed && directoryOrigin) || publicOrigin.origin) + ');'
      : "      return '';\n      const url = new URL(location.href);"))
  .replace(originalOwnerMenu, 'const ownerEndpoint = null;')
  .replace("el('start-admin').onclick = () => openMeeting('admin', null, 'create');",
           "el('start-admin').onclick = () => openMeeting('admin');")
  .replace("openMeeting('admin', file, 'create');", "openMeeting('admin');")
  .replace('회의에 연결한 뒤 주소를 복사해주세요.', '외부 접속 주소를 설정하고 회의에 연결한 뒤 복사해주세요.');
const serveDashboard = server.listeners('request')[0];
server.off('request', serveDashboard);
server.on('request', (request, response) => {
  const url = new URL(request.url, 'http://127.0.0.1');
  const { pathname } = url;
  if (serveTocAsset(request, response, pathname)) return;
  if (managed && directoryOrigin && ['GET', 'HEAD'].includes(request.method) &&
      ['/', '/index.html'].includes(pathname) && !url.search) {
    response.writeHead(303, { Location: new URL('/', directoryOrigin).href, 'Cache-Control': 'no-store' }).end();
  } else if (pathname === '/live-session.js' && ['GET', 'HEAD'].includes(request.method)) {
    response.writeHead(200, {'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store'});
    response.end(request.method === 'HEAD' ? undefined : sessionScript);
  } else if (['/server-manager.html', '/server-manager.js', '/__local/owner/info', '/__local/owner/firewall'].includes(pathname)) {
    response.writeHead(404).end();
  } else {
    serveDashboard(request, response);
  }
});
const relayGate = publicOrigin && managed
  ? createRelayGate({ directoryOrigin, publicOrigin: publicOrigin.origin, linkSecret: process.env.SUITE_LINK_SECRET })
  : null;
const relay = publicOrigin ? http.createServer(async (request, response) => {
  if (!request.url.startsWith('/') || request.url.startsWith('//') || request.url.includes('\\')) {
    response.writeHead(400).end();
    return;
  }
  if (relayGate && !await relayGate(request, response)) return;
  const pathname = new URL(request.url, publicOrigin).pathname;
  if (relayGate && pathname === '/dashboard-config.js') {
    response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
    response.end('window.DASHBOARD_CONFIG = ' + JSON.stringify({
      meetingEndpoint: '/.netlify/functions/meeting', meetingDocumentEndpoint: '/.netlify/functions/meeting-document',
      meetingTransport: 'sse', meetingEvents: '/__local/events', meetingInviteAdmin: Boolean(request.suiteAdmin),
    }) + ';');
    return;
  }
  if (relayGate && ['/', '/index.html'].includes(pathname)) {
    const html = readFileSync(new URL('./dashboard/netlify-deploy/index.html', import.meta.url), 'utf8')
      .replaceAll('회의 개설', '관리자로 참여');
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    response.end(request.method === 'HEAD' ? undefined : html);
    return;
  }
  const headers = {...request.headers, host: publicOrigin.host};
  if (relayGate && headers.authorization === 'Bearer suite-invite-admin') {
    if (!request.suiteAdmin) {
      response.writeHead(401).end();
      return;
    }
    headers.authorization = 'Bearer ' + readFileSync(keyFile, 'utf8').trim();
  }
  if (headers.origin === publicOrigin.origin) headers.origin = 'http://' + publicOrigin.host;
  const upstream = http.request({
    hostname: '127.0.0.1', port: Number(port), path: request.url, method: request.method, headers,
  }, result => {
    response.writeHead(result.statusCode, result.headers);
    result.pipe(response);
  });
  upstream.on('error', () => {
    if (response.headersSent) response.destroy();
    else response.writeHead(502).end();
  });
  response.on('close', () => upstream.destroy());
  request.pipe(upstream);
}) : null;
function stop() {
  relay?.close();
  relay?.closeAllConnections();
  server.close();
  closeConnections();
  server.closeAllConnections();
  process.stdin.pause();
}
if (missing.length) throw new Error('Dashboard configuration is incomplete');
process.stdin.resume();
process.stdin.on('end', stop);
server.on('error', error => {
  console.error('Dashboard failed to listen:', error.code);
  process.exit(1);
});
relay?.on('error', error => {
  console.error('Tunnel relay failed to listen:', error.code);
  process.exit(1);
});
server.listen(Number(port), '127.0.0.1', () => {
  if (relay) relay.listen(Number(relayPort), '127.0.0.1', () => console.log('ready'));
  else console.log('ready');
});
