import {getDocument, GlobalWorkerOptions} from '/pdfjs/build/pdf.min.mjs';

GlobalWorkerOptions.workerSrc = '/pdfjs/build/pdf.worker.min.mjs';

export function openTocPdf(bytes) {
  return getDocument({
    data: bytes,
    cMapUrl: '/pdfjs/cmaps/', cMapPacked: true,
    standardFontDataUrl: '/pdfjs/standard_fonts/', wasmUrl: '/pdfjs/wasm/',
    isEvalSupported: false,
  });
}
