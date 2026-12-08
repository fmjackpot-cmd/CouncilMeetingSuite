(function (root) {
  'use strict';
  const imageTypes = ['image/jpeg', 'image/png', 'image/webp'];
  const hash = async (bytes, crypto) => Array.from(new Uint8Array(await (root.DashboardHash ? root.DashboardHash.digest(bytes, crypto) : crypto.subtle.digest('SHA-256', bytes))), b => b.toString(16).padStart(2, '0')).join('');

  function popupGeometry(page, viewportWidth) {
    const width = Math.min(viewportWidth - 24, Math.max(280, page.width * .88));
    const center = Math.max(width / 2 + 12, Math.min(viewportWidth - width / 2 - 12, page.left + page.width / 2));
    return { width, center };
  }

  function popupVerticalGeometry(viewportHeight, contentTop = 0) {
    const top = Math.max(12, Math.min(contentTop + 12, viewportHeight - 120));
    return { top, maxHeight: Math.max(0, viewportHeight - top - 12) };
  }

  function positionMessageDialog(dialog, environment = root) {
    const viewportWidth = environment.innerWidth;
    const pages = Array.from(environment.document.querySelectorAll('.pdf-page-card canvas'));
    const page = pages.map(canvas => canvas.getBoundingClientRect()).find(rect => rect.width && rect.bottom > 80 && rect.top < environment.innerHeight)
      || environment.document.querySelector('.viewer-container')?.getBoundingClientRect()
      || { width: viewportWidth, left: 0 };
    const geometry = popupGeometry(page, viewportWidth);
    dialog.style.setProperty('--message-width', `${geometry.width}px`);
    dialog.style.setProperty('--message-center', `${geometry.center}px`);
    const contentTop = environment.document.querySelector('.pdf-viewport')?.getBoundingClientRect().top || 0;
    const vertical = popupVerticalGeometry(environment.innerHeight, contentTop);
    dialog.style.setProperty('--message-top', `${vertical.top}px`);
    dialog.style.setProperty('--message-max-height', `${vertical.maxHeight}px`);
  }

  async function prepareMessageFile(file, { environment = root } = {}) {
    if (!file?.size || file.size > 50000000) throw new Error('첨부는 한 번에 1개, 최대 50MB까지 선택해주세요.');
    if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) return { file, originalSize: file.size };
    if (!/^image\/(jpeg|png|webp|gif|heic|heif)$/.test(file.type)) throw new Error('이미지 또는 PDF 파일을 선택해주세요.');
    let bitmap;
    let sourceUrl;
    try {
      if (environment.createImageBitmap) bitmap = await environment.createImageBitmap(file, { imageOrientation: 'from-image' });
      else {
        sourceUrl = environment.URL.createObjectURL(file);
        bitmap = new environment.Image();
        bitmap.src = sourceUrl;
        await bitmap.decode();
      }
      const canvas = environment.document.createElement('canvas');
      const width = bitmap.naturalWidth || bitmap.width, height = bitmap.naturalHeight || bitmap.height;
      if (!width || !height) throw new Error('empty image');
      let result;
      for (const edge of [2560, 2048, 1600]) {
        const scale = Math.min(1, edge / Math.max(width, height));
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(height * scale));
        const context = canvas.getContext('2d');
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        result = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', .86));
        if (!result) throw new Error('encode failed');
        if (result.size <= 2000000) break;
      }
      // Keep a smaller original when no resizing is needed. Never upscale an image.
      if (Math.max(width, height) <= 2560 && imageTypes.includes(file.type) && file.size < result.size) result = file;
      if (result.size > 4500000) throw new Error('image too large');
      const extension = result.type === 'image/webp' ? 'webp' : result.type === 'image/jpeg' ? 'jpg' : 'png';
      return { file: result === file ? file : new environment.File([result], file.name.replace(/\.[^.]+$/, '') + '.' + extension, { type: result.type }), originalSize: file.size };
    } catch {
      if (imageTypes.includes(file.type) && file.size <= 4500000) return { file, originalSize: file.size };
      throw new Error('이미지를 처리하지 못했습니다. JPG·PNG로 저장하거나 4.5MB 이하 이미지를 선택해주세요.');
    } finally {
      bitmap?.close?.();
      if (sourceUrl) environment.URL.revokeObjectURL(sourceUrl);
    }
  }

  async function downloadAttachment(descriptor, { endpoint, fetcher = root.fetch.bind(root), crypto = root.crypto, signal } = {}) {
    if (!descriptor || !/^[a-f0-9]{64}$/.test(descriptor.id || '') ||
        !['application/pdf', ...imageTypes].includes(descriptor.mediaType)) throw new Error('첨부 정보가 올바르지 않습니다.');
    const base = new URL(endpoint, root.location?.href);
    const url = new URL(descriptor.url, base);
    if (url.origin !== base.origin || url.pathname !== base.pathname) throw new Error('허용되지 않은 첨부 주소입니다.');
    const parts = descriptor.parts || 1;
    if (!Number.isSafeInteger(descriptor.size) || descriptor.size < 1 || descriptor.size > 50000000 ||
        !Number.isSafeInteger(parts) || parts < 1 || parts > 17 ||
        (descriptor.parts ? parts !== Math.ceil(descriptor.size / 3000000) || descriptor.mediaType !== 'application/pdf' : descriptor.size > 4500000)) throw new Error('첨부 크기가 올바르지 않습니다.');
    const bytes = new Uint8Array(descriptor.size);
    let offset = 0;
    for (let part = 0; part < parts; part++) {
      if (descriptor.parts) url.searchParams.set('part', part);
      const response = await fetcher(url, { cache: 'default', signal });
      if (!response.ok) throw new Error('첨부를 불러오지 못했습니다. 아래 다시 불러오기를 눌러주세요.');
      const chunk = new Uint8Array(await response.arrayBuffer());
      if (chunk.length !== Math.min(descriptor.parts ? 3000000 : descriptor.size, descriptor.size - offset)) throw new Error('첨부 파일 크기가 일치하지 않습니다.');
      bytes.set(chunk, offset); offset += chunk.length;
    }
    if (await hash(bytes, crypto) !== descriptor.id) throw new Error('첨부 파일 검증에 실패했습니다. 다시 불러와주세요.');
    return bytes;
  }

  async function locatePrintedRange(pdf, range, active) {
    const labels = await pdf.getPageLabels?.();
    const printed = new Map();
    const read = async number => {
      if (printed.has(number)) return printed.get(number);
      const page = await pdf.getPage(number);
      const {items} = await page.getTextContent();
      const footer = items.filter(item => item.transform[5] <= 70).map(item => item.str).join(' ');
      const match = footer.match(/[-—–]\s*(\d{1,5})\s*[-—–]/u)
        || footer.match(/(?:^|\s)(\d{1,5})\s*$/u);
      const value = match ? Number(match[1]) : null;
      printed.set(number, value);
      page.cleanup?.();
      return value;
    };
    const length = range.end - range.start;
    const labelled = labels && labels.findIndex((label, index) =>
      label === String(range.start) && labels[index + length] === String(range.end));
    if (labels && labelled >= 0 && labels.some((label, index) => label !== String(index + 1))) {
      return {start: labelled + 1, end: labelled + length + 1};
    }
    let low = 1, high = pdf.numPages;
    while (active() && low <= high) {
      const middle = Math.floor((low + high) / 2);
      const number = await read(middle);
      if (number === null) break;
      const start = middle + range.start - number;
      const end = start + length;
      if (start >= 1 && end <= pdf.numPages && await read(start) === range.start &&
          await read(end) === range.end) return {start, end};
      if (number < range.start) low = middle + 1;
      else high = middle - 1;
    }
    for (let start = 1; active() && start + length <= pdf.numPages; start++) {
      if (await read(start) === range.start && await read(start + length) === range.end) {
        return {start, end: start + length};
      }
    }
    throw new Error('설명자료의 인쇄 쪽 범위를 찾지 못했습니다.');
  }

  function createAttachmentView({ container, dialog, endpoint, toolbar, environment = root }) {
    let generation = 0, abort, objectUrl, pdfTask, observer;
    const prefetched = new Map();
    const prefetchKey = attachment => attachment.url + ':' + attachment.id;
    const resetPrefetch = () => {
      for (const {controller} of prefetched.values()) controller.abort();
      prefetched.clear();
    };
    const prefetch = attachment => {
      const key = prefetchKey(attachment);
      if (prefetched.has(key) || prefetched.size >= 2) return;
      const controller = new environment.AbortController();
      const signal = environment.AbortSignal.any([controller.signal, environment.AbortSignal.timeout(60000)]);
      const promise = downloadAttachment(attachment, {
        endpoint, fetcher: environment.fetch.bind(environment), crypto: environment.crypto, signal,
      }).catch(() => {
        if (prefetched.get(key)?.controller === controller) prefetched.delete(key);
        return null;
      });
      prefetched.set(key, {controller, promise});
    };
    const renderTasks = new Set();
    const clear = () => {
      generation++; abort?.abort();
      observer?.disconnect(); observer = null;
      for (const task of renderTasks) task.cancel();
      renderTasks.clear();
      pdfTask?.destroy()?.catch?.(() => {}); pdfTask = null;
      if (objectUrl) environment.URL.revokeObjectURL(objectUrl);
      objectUrl = null;
      container.replaceChildren();
      toolbar?.replaceChildren();
      container.hidden = true;
      dialog.classList.remove('has-attachment');
    };
    const show = async (attachment, range, printedRange, expandRange) => {
      clear();
      if (!attachment) return;
      const current = generation;
      container.hidden = false;
      dialog.classList.add('has-attachment');
      const make = (tag, text, className) => {
        const node = environment.document.createElement(tag);
        if (text) node.textContent = text;
        if (className) node.className = className;
        return node;
      };
      const status = make('p', '첨부를 불러오는 중…', 'message-media-status');
      status.setAttribute('role', 'status');
      container.append(status);
      const retry = make('button', '다시 불러오기');
      retry.type = 'button'; retry.onclick = () => show(attachment, range, printedRange, expandRange);
      try {
        abort = new environment.AbortController();
        const timeoutSignal = environment.AbortSignal.timeout(60000);
        // Timeout and dismiss both stop a multipart download.
        const controller = abort;
        const timeout = () => controller.abort();
        timeoutSignal.addEventListener('abort', timeout, { once: true });
        let bytes;
        try {
          const cached = await prefetched.get(prefetchKey(attachment))?.promise;
          if (current !== generation) return;
          bytes = cached ? cached.slice() : await downloadAttachment(attachment, {
            endpoint, fetcher: environment.fetch.bind(environment), crypto: environment.crypto, signal: controller.signal,
          });
        }
        finally { timeoutSignal.removeEventListener('abort', timeout); }
        if (current !== generation) return;
        const controls = make('div', null, 'message-media-controls');
        const isImage = attachment.mediaType.startsWith('image/');
        if (isImage) {
          objectUrl = environment.URL.createObjectURL(new environment.Blob([bytes], { type: attachment.mediaType }));
          const link = make('a', attachment.name || '첨부 다운로드');
          link.href = objectUrl; link.download = attachment.name || 'attachment';
          controls.append(link);
        }
        const smaller = make('button', '−'), larger = make('button', '+'), fit = make('button', '너비 맞춤');
        const zoomLabel = make('span', '100%');
        zoomLabel.setAttribute('aria-live', 'polite');
        smaller.type = larger.type = fit.type = 'button';
        smaller.setAttribute('aria-label', '첨부 축소'); larger.setAttribute('aria-label', '첨부 확대');
        controls.append(smaller, zoomLabel, larger, fit);
        const stage = make('div', null, 'message-media-stage');
        stage.tabIndex = 0;
        stage.setAttribute('aria-label', '첨부 미리보기');
        const surface = make('div', null, 'message-media-surface');
        stage.append(surface);
        let zoom = 100;
        const setZoom = value => {
          zoom = Math.max(50, Math.min(200, value));
          surface.style.width = `${zoom}%`;
          zoomLabel.textContent = `${zoom}%`;
          smaller.disabled = zoom === 50; larger.disabled = zoom === 200;
          if (zoom === 100) { stage.scrollLeft = 0; if (isImage) stage.scrollTop = 0; }
        };
        smaller.onclick = () => setZoom(zoom - 25);
        larger.onclick = () => setZoom(zoom + 25);
        fit.onclick = () => setZoom(100);
        setZoom(100);
        if (toolbar) {
          toolbar.replaceChildren(controls);
          container.replaceChildren(stage);
        } else {
          container.replaceChildren(controls, stage);
        }
        if (isImage) {
          const image = make('img');
          image.alt = attachment.name || '관리자가 보낸 이미지';
          image.src = objectUrl;
          surface.append(image);
          image.onerror = () => { if (current === generation) { status.textContent = '이미지를 표시하지 못했습니다.'; stage.replaceChildren(status, retry); } };
        } else {
          if (!environment.pdfjsLib) throw new Error('PDF 뷰어를 불러오지 못했습니다. 새로고침 후 다시 시도해주세요.');
          pdfTask = environment.pdfjsLib.getDocument({ data: bytes, isEvalSupported: false, enableXfa: false });
          const pdf = await pdfTask.promise;
          if (current !== generation) return;
          const printed = await printedRange?.();
          if (current !== generation) return;
          const active = () => current === generation;
          let resolved = printed?.physical ? printed : printed ? await locatePrintedRange(pdf, printed, active) : range;
          if (active() && expandRange && !printed?.physical) resolved = await expandRange(pdf, resolved, attachment, active);
          if (current !== generation) return;
          const first = resolved?.start ?? 1;
          if (first > pdf.numPages) throw new Error('연결된 원자료 쪽이 PDF 범위를 벗어났습니다.');
          const last = Math.min(resolved?.end ?? pdf.numPages, pdf.numPages);
          const firstPage = await pdf.getPage(first);
          if (current !== generation) return;
          const initial = firstPage.getViewport({ scale: 1 });
          const pageNumbers = new Map();
          const nearby = new Set();
          const pending = new Set();
          const render = async sheet => {
            if (pending.has(sheet) || sheet.firstChild || current !== generation) return;
            pending.add(sheet);
            let task;
            try {
              const number = pageNumbers.get(sheet);
              const page = number === first ? firstPage : await pdf.getPage(number);
              if (current !== generation || !nearby.has(sheet)) return;
              const natural = page.getViewport({ scale: 1 });
              const viewport = page.getViewport({ scale: Math.min(2, 1600 / natural.width, 2200 / natural.height) });
              const canvas = make('canvas');
              canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
              task = page.render({ canvasContext: canvas.getContext('2d'), viewport });
              renderTasks.add(task);
              await task.promise;
              if (current === generation && nearby.has(sheet)) {
                sheet.style.aspectRatio = `${natural.width} / ${natural.height}`;
                sheet.append(canvas);
              }
            } catch {
              if (current === generation && nearby.has(sheet)) {
                sheet.append(make('p', 'PDF 쪽을 표시하지 못했습니다.'), retry.cloneNode(true));
                sheet.lastChild.onclick = retry.onclick;
              }
            } finally {
              pending.delete(sheet);
              renderTasks.delete(task);
            }
          };
          for (let number = first; number <= last; number++) {
            const sheet = make('div', null, 'message-media-page');
            sheet.style.aspectRatio = `${initial.width} / ${initial.height}`;
            sheet.setAttribute('aria-label', `PDF ${number}쪽`);
            pageNumbers.set(sheet, number);
            surface.append(sheet);
          }
          observer = new environment.IntersectionObserver(entries => {
            if (current !== generation) return;
            for (const { target, isIntersecting } of entries) {
              if (isIntersecting) {
                nearby.add(target);
                void render(target);
              } else {
                nearby.delete(target);
                target.replaceChildren();
              }
            }
          }, { root: stage, rootMargin: '600px 0px' });
          for (const sheet of pageNumbers.keys()) observer.observe(sheet);
        }
      } catch (error) {
        if (current !== generation) return;
        toolbar?.replaceChildren();
        status.textContent = error.message || '첨부를 표시하지 못했습니다.';
        container.replaceChildren(status, retry);
      }
    };
    return { show, clear, prefetch, resetPrefetch };
  }

  const api = { prepareMessageFile, downloadAttachment, createAttachmentView, popupGeometry, popupVerticalGeometry, positionMessageDialog };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.MessageMedia = api;
})(typeof window !== 'undefined' ? window : globalThis);
