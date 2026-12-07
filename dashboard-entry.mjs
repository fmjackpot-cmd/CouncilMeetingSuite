import { writeFileSync } from 'node:fs';
import { createLocalServer } from './dashboard/scripts/local-server.mjs';

const [port, dataDirectory, keyFile] = process.argv.slice(2);
const { server, missing, closeConnections } = createLocalServer({
  lan: true, dataDirectory,
  saveAdminKey: key => writeFileSync(keyFile, key, 'utf8'),
  onShutdown: stop,
});
function stop() {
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
server.listen(Number(port), '0.0.0.0', () => console.log('ready'));
