import http from 'node:http';
import { writeFileSync } from 'node:fs';
import { createLocalServer } from './dashboard/scripts/local-server.mjs';

const [port, dataDirectory, keyFile, publicUrl, relayPort] = process.argv.slice(2);
const { server, missing, closeConnections } = createLocalServer({
  lan: true, dataDirectory,
  saveAdminKey: key => writeFileSync(keyFile, key, 'utf8'),
  onShutdown: stop,
});
const publicOrigin = publicUrl ? new URL(publicUrl) : null;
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
server.listen(Number(port), '0.0.0.0', () => {
  if (relay) relay.listen(Number(relayPort), '127.0.0.1', () => console.log('ready'));
  else console.log('ready');
});
