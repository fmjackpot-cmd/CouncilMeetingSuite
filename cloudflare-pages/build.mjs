import { copyFile, mkdir, writeFile } from 'node:fs/promises';

const output = new URL('./public/', import.meta.url);
const dashboard = new URL('../dashboard/netlify-deploy/', import.meta.url);
await mkdir(output, { recursive: true });
await Promise.all([
  copyFile(new URL('landing.html', import.meta.url), new URL('index.html', output)),
  copyFile(new URL('style.css', dashboard), new URL('dashboard-start.css', output)),
  copyFile(new URL('meetings.html', dashboard), new URL('meetings.html', output)),
  ...['meetings.css', 'meetings.js', '_headers'].map(name =>
    copyFile(new URL(name, dashboard), new URL(name, output))),
  writeFile(new URL('_routes.json', output), JSON.stringify({
    version: 1,
    include: ['/.netlify/functions/room-directory', '/.netlify/functions/provision-tunnel'],
    exclude: [],
  }, null, 2) + '\n'),
]);