import {readFile} from 'node:fs';

const engineFiles = new Set(['question-parser.mjs', 'question-search.mjs', 'toc-rules.mjs', 'toc-pdf.mjs']);
const pdfAsset = /^\/pdfjs\/(?:build\/pdf(?:\.worker)?\.min\.mjs|cmaps\/[\w-]+\.bcmap|standard_fonts\/[\w.-]+\.(?:pfb|ttf)|wasm\/[\w.-]+\.(?:js|wasm))$/;

export function isTocAsset(pathname) {
  return (pathname.startsWith('/toc-engine/') && engineFiles.has(pathname.slice(12))) || pdfAsset.test(pathname);
}

export function serveTocAsset(request, response, pathname) {
  if (!isTocAsset(pathname) || !['GET', 'HEAD'].includes(request.method)) return false;
  const path = pathname.startsWith('/toc-engine/')
    ? './web/' + pathname.slice(12)
    : './node_modules/pdfjs-dist/' + pathname.slice(7);
  const type = pathname.endsWith('.mjs') || pathname.endsWith('.js') ? 'text/javascript; charset=utf-8'
    : pathname.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream';
  readFile(new URL(path, import.meta.url), (error, body) => {
    if (error) { response.writeHead(404).end(); return; }
    response.writeHead(200, {'Content-Type': type, 'Cache-Control': 'no-store'});
    response.end(request.method === 'HEAD' ? undefined : body);
  });
  return true;
}
