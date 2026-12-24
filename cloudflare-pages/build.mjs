import { copyFile, cp, mkdir, readFile, writeFile } from 'node:fs/promises';

const output = new URL('./public/', import.meta.url);
const dashboard = new URL('../dashboard/netlify-deploy/', import.meta.url);
const dashboardHtml = await readFile(new URL('index.html', dashboard), 'utf8');
const startScreen = dashboardHtml.match(/<section\b[^>]*\bid="upload-overlay"[^>]*>[\s\S]*?<\/section>/)?.[0];
if (!startScreen || !startScreen.includes('id="start-admin"') || !startScreen.includes('id="start-viewer"')) {
  throw new Error('Dashboard start screen or access buttons are missing');
}

const publicStartScreen = startScreen
  .replace('<strong>회의 개설하기</strong>', '<strong>관리자 접속</strong>')
  .replace('회의 이름과 PDF로<br>새 회의를 개설합니다.', '열려 있는 회의를 선택하고<br>접속코드와 관리코드를 입력합니다.')
  .replace('회의 개설 <i', '관리자 접속 <i')
  .replace('<strong>회의 참여하기</strong>', '<strong>참여자 접속</strong>')
  .replace('열려 있는 회의를 선택하면<br>자료가 자동으로 열립니다.', '열려 있는 회의를 선택하고<br>접속코드를 입력합니다.');

const landing = `<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="theme-color" content="#1e293b">
  <title>예상질의 대시보드</title>
  <link rel="stylesheet" href="vendor/all.min.css">
  <link rel="stylesheet" href="style.css">
  <link rel="stylesheet" href="meeting-files.css?v=1">
  <style>
    #meeting-list form { flex: 1 1 100%; }
    #meeting-list .join-controls { display: flex; align-items: center; gap: 8px; }
    #meeting-directory #status:empty { display: none; }
    #meeting-list .join-controls input { flex: 1; font-size: 16px; }
    @media (max-width: 480px) {
      #meeting-list { max-height: none; overflow: visible; }
    }
    #meeting-list .join-controls button { margin: 0; width: auto; white-space: nowrap; }
  </style>
</head>
<body class="lan">
  ${publicStartScreen}
  <dialog id="meeting-dialog" class="meeting-dialog" aria-labelledby="meeting-heading">
    <div class="meeting-dialog-heading">
      <h2 id="meeting-heading">열린 회의</h2>
      <form method="dialog"><button type="submit">닫기</button></form>
    </div>
    <section id="meeting-directory" aria-label="회의 목록">
      <p id="admin-instruction" hidden>회의 접속코드와 관리코드를 입력하세요.</p>
      <div class="meeting-directory-tools">
        <button id="refresh" type="button">목록 새로고침</button>
      </div>
      <p id="status" role="status" aria-live="polite"></p>
      <div id="meeting-list" role="list"></div>
    </section>
  </dialog>
  <script type="module" src="meetings.js?v=10"></script>
</body>
</html>
`;

const rules = new URL('./toc-rules/', import.meta.url);
const releases = new URL('releases/', rules);
const ruleVersion = (await readFile(new URL('current.txt', rules), 'utf8')).trim();
if (!/^\d{1,6}(?:\.\d{1,6}){2}$/.test(ruleVersion)) throw new Error('Invalid TOC rules version');
const {validateTocRules} = await import('../web/toc-rules.mjs');
const activeRules = validateTocRules(JSON.parse(await readFile(new URL(ruleVersion + '.json', releases), 'utf8')));
if (activeRules.version !== ruleVersion) throw new Error('TOC rule filename and version differ');

await mkdir(new URL('vendor/', output), { recursive: true });
await mkdir(new URL('toc-rules/', output), { recursive: true });
await Promise.all([
  writeFile(new URL('index.html', output), landing),
  cp(releases, new URL('toc-rules/releases/', output), {recursive: true}),
  writeFile(new URL('toc-rules/current.json', output), JSON.stringify(activeRules) + '\n'),
  copyFile(new URL('style.css', dashboard), new URL('style.css', output)),
  copyFile(new URL('vendor/all.min.css', dashboard), new URL('vendor/all.min.css', output)),
  copyFile(new URL('vendor/FONTAWESOME-LICENSE', dashboard), new URL('vendor/FONTAWESOME-LICENSE', output)),
  cp(new URL('vendor/webfonts/', dashboard), new URL('vendor/webfonts/', output), { recursive: true }),
  ...['meetings.html', 'meetings.css', 'meetings.js', 'meeting-files.css', '_headers'].map(name =>
    copyFile(new URL(name, dashboard), new URL(name, output))),
  writeFile(new URL('_routes.json', output), JSON.stringify({
    version: 1,
    include: ['/.netlify/functions/room-directory', '/.netlify/functions/provision-tunnel'],
    exclude: [],
  }, null, 2) + '\n'),
]);
