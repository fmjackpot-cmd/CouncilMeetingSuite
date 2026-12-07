import http from 'node:http';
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
const sessionScript = sessionSource
  .replace(originalShareLink, () => 'const shareLink = room => {\n' +
    (publicOrigin ? '      const url = new URL(' + JSON.stringify(publicOrigin.origin) + ');'
      : "      return '';\n      const url = new URL(location.href);"))
  .replace(originalOwnerMenu, 'const ownerEndpoint = null;')
  .replace('회의에 연결한 뒤 주소를 복사해주세요.', '외부 접속 주소를 설정하고 회의에 연결한 뒤 복사해주세요.');
const serveDashboard = server.listeners('request')[0];
server.off('request', serveDashboard);
server.on('request', (request, response) => {
  const pathname = new URL(request.url, 'http://127.0.0.1').pathname;
  if (pathname === '/live-session.js' && ['GET', 'HEAD'].includes(request.method)) {
    response.writeHead(200, {'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store'});
    response.end(request.method === 'HEAD' ? undefined : sessionScript);
  } else if (['/server-manager.html', '/server-manager.js', '/__local/owner/info', '/__local/owner/firewall'].includes(pathname)) {
    response.writeHead(404).end();
  } else {
    serveDashboard(request, response);
  }
});
const relay = publicOrigin ? http.createServer((request, response) => {
  if (!request.url.startsWith('/') || request.url.startsWith('//') || request.url.includes('\\')) {
    response.writeHead(400).end();
    return;
  }
  const headers = {...request.headers, host: publicOrigin.host};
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
