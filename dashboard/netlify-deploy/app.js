// PDF.js Worker Configuration
if (window.pdfjsLib) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = './vendor/pdf.worker.min.js';
}

// Application State
let currentItems = [];
let currentTocReview = null;
let currentPdfDoc = null;
let currentPdfBytes = null;
let currentPdfFileName = "";
const DEFAULT_SCALE = 1.4;
let currentScale = DEFAULT_SCALE;
let zoomMode = 'manual';
let twoPageView = false;
let singlePageZoom;
let selectedQuestionId = null;
let currentQuestion = null;
let currentViewMode = 'question'; // 'question' | 'toc'
let currentListViewMode = 'grid'; // 'grid' | 'list'
let currentListOrder = 'category'; // 'category' | 'number'
let geminiApiKey = "";
let tocPages = []; // Detected TOC pages
let windowDragCounter = 0;
let viewRenderRevision = 0;
let meetingDocument = { ready: false, hosted: false, id: null };
let pdfLoadQueue = Promise.resolve();
let documentLoadRevision = 0;
let currentDocumentType = 'questions';
let currentDepartment = '';

function announceNavigation(mode, questionId = null) {
  showMeetingReferences();
  const answerPage = mode === 'question' ? currentQuestion?.startPdfPage : undefined;
  const answerTitle = mode === 'question' ? meetingAnswerTitle(currentQuestion) : undefined;
  window.dispatchEvent(new CustomEvent('dashboard-navigation', { detail: { mode, questionId, answerPage, answerTitle } }));
}

function meetingAnswerTitle(question) {
  return question?.title ? Array.from(question.title).slice(0, 180).join('') : undefined;
}

let referenceViewer;
const explanationSections = new Map();
const sharedExplanationIndexes = new Map();

async function loadExplanationIndex(descriptor) {
  if (!descriptor.fileId || !descriptor.url) return [];
  if (sharedExplanationIndexes.has(descriptor.fileId)) return sharedExplanationIndexes.get(descriptor.fileId);
  try {
    const room = new URL(descriptor.url, location.href).searchParams.get('room');
    const endpoint = new URL(window.DASHBOARD_CONFIG?.meetingEndpoint || '/.netlify/functions/meeting', location.href);
    if (!room) return [];
    endpoint.searchParams.set('room', room);
    const response = await fetch(endpoint, {cache: 'no-store'});
    if (!response.ok) return [];
    const {state} = await response.json();
    const document = state?.referenceDocuments?.find(item => item.fileId === descriptor.fileId && item.id === descriptor.id);
    const index = document ? state.referenceIndexes?.[descriptor.fileId] : undefined;
    if (Array.isArray(index)) {
      sharedExplanationIndexes.set(descriptor.fileId, index);
      return index;
    }
  } catch {
    // Older rooms can use the PDF's embedded table of contents.
  }
  return [];
}

async function expandExplanationRange(pdf, range, descriptor, active) {
  if (!range?.start) return range;
  const index = await loadExplanationIndex(descriptor);
  if (!active()) return range;
  const shared = index.filter(row => row[2] <= range.end && row[3] >= range.start && row[3] <= pdf.numPages);
  if (shared.length) return {start: Math.min(range.start, ...shared.map(row => row[2])),
    end: Math.max(range.end, ...shared.map(row => row[3]))};
  let sections = explanationSections.get(descriptor.id);
  if (!sections) {
    const pages = await extractAllPagesText(pdf, false, {labels: {}, active});
    if (!active()) return range;
    try {
      sections = parseBudgetExplanationToc(pages, {})?.items ?? [];
    } catch {
      sections = [];
    }
    explanationSections.set(descriptor.id, sections);
  }
  const related = sections.filter(item => item.endPdfPage != null &&
    item.startPdfPage <= range.end && item.endPdfPage >= range.start);
  if (!related.length) return range;
  return {
    start: Math.min(range.start, related[0].startPdfPage),
    end: Math.max(range.end, related.at(-1).endPdfPage),
  };
}
let referenceDocumentId;
let referenceCatalogue = [];
let savedReferences = {};

function meetingReferencesForView(state) {
  if (state === null || (state?.documentId && state.documentId !== referenceDocumentId)) {
    referenceDocumentId = state?.documentId;
    referenceCatalogue = [];
    referenceViewer?.resetPrefetch?.();
    savedReferences = {};
  }
  if (state?.referenceDocuments) referenceCatalogue = state.referenceDocuments;
  if (state?.referenceLinks) {
    const documents = new Map(referenceCatalogue.map(document => [document.fileId, document]));
    savedReferences = Object.fromEntries(Object.entries(state.referenceLinks).map(([key, links]) => [
      key, links.filter(link => documents.has(link.fileId)).map(link => ({...link, document: documents.get(link.fileId)})),
    ]));
  }
  if (state?.references && (state.answerPage || state.questionId)) {
    const key = state.answerTitle ? state.answerPage + ':' + state.answerTitle : state.answerPage ?? 'question:' + state.questionId;
    savedReferences[key] = state.references;
  }
  if (referenceDocumentId !== meetingDocument.id) return [];
  const page = currentViewMode === 'question' ? currentQuestion?.startPdfPage : undefined;
  const title = meetingAnswerTitle(currentQuestion)?.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const links = currentViewMode === 'question' ? savedReferences[page + ':' + title] ?? savedReferences[page] ?? savedReferences['question:' + currentQuestion?.id] ?? [] : [];
  return [...links, ...referenceCatalogue
    .filter(document => !links.some(link => link.document.fileId === document.fileId))
    .map(document => ({document}))];
}
function ensureReferenceViewer(dialog) {
  if (!referenceViewer) {
    referenceViewer = window.MessageMedia.createAttachmentView({
      container: document.getElementById('meeting-reference-media'), dialog,
      toolbar: document.getElementById('meeting-reference-zoom'),
      endpoint: window.DASHBOARD_CONFIG?.meetingDocumentEndpoint || '/.netlify/functions/meeting-document',
    });
    dialog.addEventListener('close', () => { if (!dialog.open) referenceViewer.clear(); });
  }
  return referenceViewer;
}

function showMeetingReferences(state) {
  if (state?.type === 'reference-popup') {
    if (state.reference?.document) openMeetingReference(state.reference);
    return;
  }
  const controls = document.getElementById('meeting-references');
  const dialog = document.getElementById('meeting-reference-dialog');
  if (!controls || !dialog) return;
  if (dialog.open) dialog.close();
  controls.replaceChildren();
  const references = meetingReferencesForView(state);
  if (state?.referenceDocuments) {
    for (const document of referenceCatalogue) {
      if (document.documentType === 'budget' || /설명\s*자료/u.test(document.name)) {
        ensureReferenceViewer(dialog).prefetch?.(document);
      }
    }
  }
  for (const reference of references) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn-tool';
    const explanation = reference.document.documentType === 'budget' || /설명\s*자료/u.test(reference.document.name);
    button.textContent = explanation ? '설명자료 보기' : '원자료 보기';
    if (explanation) {
      button.className += ' btn-explanation';
      const icon = document.createElement('i');
      icon.className = 'fa-solid fa-file-lines';
      icon.setAttribute('aria-hidden', 'true');
      button.prepend(icon);
    }
    button.title = reference.document.name;
    button.onclick = () => {
      ensureReferenceViewer(dialog);
      document.getElementById('meeting-reference-heading').textContent = reference.document.name;
      dialog.showModal();
      const question = currentViewMode === 'question' ? currentQuestion : null;
      const printedRange = explanation && question ? async () => {
        const page = await currentPdfDoc.getPage(question.startPdfPage);
        const text = (await page.getTextContent()).items.map(item => item.str).join(' ');
        const match = (question.explain || '').match(/^\s*([\d,]+)(?:\s*[-–—~〜～]\s*([\d,]+))?\s*(?:쪽)?\s*$/u)
          || text.match(/설\s*명\s*자\s*료\s*([\d,]+)(?:\s*[-–—~〜～]\s*([\d,]+))?/u);
        if (!match) return null;
        const start = Number(match[1].replaceAll(',', ''));
        const end = Number((match[2] || match[1]).replaceAll(',', ''));
        if (start < 1 || end < start) return null;
        const index = await loadExplanationIndex(reference.document);
        const related = index.filter(row => row[0] <= end && row[1] >= start);
        return related.length ? {start: Math.min(...related.map(row => row[2])),
          end: Math.max(...related.map(row => row[3])), physical: true} : {start, end};
      } : undefined;
      referenceViewer.show(reference.document, reference, printedRange, explanation ? expandExplanationRange : undefined);
    };
    controls.append(button);
  }
  controls.hidden = references.length === 0;
}

function openMeetingReference(reference) {
  const dialog = document.getElementById('meeting-reference-dialog');
  if (!dialog) return;
  ensureReferenceViewer(dialog);
  document.getElementById('meeting-reference-heading').textContent = reference.document.name;
  if (!dialog.open) dialog.showModal();
  referenceViewer.show(reference.document, reference);
}

window.DashboardMeeting = {
  updateTocReview: () => renderTocReview(),
  getDocument: () => ({ ...meetingDocument }),
  getFile: () => currentPdfBytes && meetingDocument.ready ? new File([currentPdfBytes], currentPdfFileName, { type: 'application/pdf' }) : null,
  getTarget: () => currentViewMode === 'question' && currentQuestion?.locationBasis !== 'unresolved'
    ? { mode: 'question', questionId: Number(selectedQuestionId), answerPage: currentQuestion?.startPdfPage, answerTitle: meetingAnswerTitle(currentQuestion) } : { mode: 'toc', questionId: null },
  showReferences: showMeetingReferences,
  showDocument: document => loadSharedPdf(document),
  async showTarget(state) {
    if (state.document && (!meetingDocument.hosted || meetingDocument.id !== state.documentId || meetingDocument.shared?.fileId !== state.document.fileId)) {
      await loadSharedPdf(state.document);
    } else if (!state.document && !meetingDocument.hosted) {
      throw new Error('회의 자료 정보가 없습니다. 관리자가 PDF를 업로드한 뒤 다시 연결해주세요.');
    }
    if (!meetingDocument.ready || meetingDocument.id !== state.documentId) {
      throw new Error('관리자와 PDF 버전이 다릅니다. 같은 배포 주소인지 확인하고 새로고침해주세요.');
    }
    if (state.pdfPage !== undefined) {
      const page = state.pdfPage;
      if (!Number.isSafeInteger(page) || page < 1 || page > currentPdfDoc.numPages) {
        throw new Error('관리자가 선택한 PDF 쪽을 찾지 못했습니다.');
      }
      const candidates = currentItems.filter(item => item.locationBasis !== 'unresolved' &&
        item.startPdfPage <= page && page <= (item.endPdfPage ?? item.startPdfPage));
      const question = (state.answerTitle && candidates.find(item =>
        meetingAnswerTitle(item)?.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '') === state.answerTitle))
        || candidates.find(item => item.startPdfPage === state.answerPage) || candidates[0];
      if (!question) throw new Error('PDF 쪽에 연결된 문항을 찾지 못했습니다.');
      await openQuestion(question.id, true, false);
      document.getElementById('q-page-' + page)?.scrollIntoView({ block: 'nearest' });
    } else if (state.mode === 'toc') await openTocView(true, false);
    else {
      if (!currentItems.some(item => Number(item.id) === state.questionId)) throw new Error('관리자가 선택한 문항을 찾지 못했습니다.');
      if (currentItems.find(item => Number(item.id) === state.questionId)?.locationBasis === 'unresolved') throw new Error('문항의 본문 위치 확인이 필요합니다.');
      await openQuestion(state.questionId, true, false);
    }
    showMeetingReferences(state);
    closeMobileSidebar();
  }
};

// PDF Page Margin Cropping (Independently tuned per user feedback)
const CROP_LEFT = 0.038;   // 왼쪽: 3.8% (글자 잘림 방지)
const CROP_RIGHT = 0.075;  // 오른쪽: 7.5% (여백 최소화)
const CROP_TOP = 0.027;    // 위쪽: 2.7% (상단 표 테두리 보호)
const CROP_BOTTOM = 0.027; // 아래쪽: 2.7% (하단 여백 최소화)

// ==========================================================================
// 1. API KEY MANAGER (.env & localStorage)
// ==========================================================================

async function initApiKey() {
  // 1. Try loading from .env file
  try {
    const res = await fetch('.env');
    if (res.ok) {
      const text = await res.text();
      const match = text.match(/GEMINI_API_KEY\s*=\s*([^\r\n#]+)/i);
      if (match && match[1].trim()) {
        geminiApiKey = match[1].trim();
        updateKeyStatusUI(true, ".env 파일에서 로드됨");
        return;
      }
    }
  } catch (err) {
    console.log(".env fetch skipped or restricted:", err);
  }

  // 2. Try loading from localStorage
  const localKey = localStorage.getItem('GEMINI_API_KEY');
  if (localKey && localKey.trim()) {
    geminiApiKey = localKey.trim();
    updateKeyStatusUI(true, "브라우저 저장소에서 로드됨");
    return;
  }

  if (geminiApiKey) {
    updateKeyStatusUI(true, "기본 API 키 등록됨 (정상 작동)");
  } else {
    updateKeyStatusUI(false, "미설정 (자체 스마트 텍스트 분석기 사용)");
  }
}

function updateKeyStatusUI(isSet, message) {
  const hintEl = document.getElementById('key-status-hint');
  const inputEl = document.getElementById('input-api-key');
  if (hintEl) {
    hintEl.innerText = `현재 상태: ${message}`;
    if (isSet) {
      hintEl.classList.add('active');
    } else {
      hintEl.classList.remove('active');
    }
  }
  if (inputEl && geminiApiKey) {
    inputEl.value = geminiApiKey;
  }
}

function setupApiKeyModal() {
  const modal = document.getElementById('ai-settings-modal');
  const btnOpen = document.getElementById('btn-ai-settings');
  const btnClose = document.getElementById('btn-close-ai-modal');
  const btnCancel = document.getElementById('btn-cancel-ai-key');
  const btnSave = document.getElementById('btn-save-ai-key');
  const inputKey = document.getElementById('input-api-key');

  if (btnOpen && modal) {
    btnOpen.onclick = () => {
      if (inputKey && geminiApiKey) inputKey.value = geminiApiKey;
      modal.style.display = 'flex';
    };
  }

  const closeModal = () => {
    if (modal) modal.style.display = 'none';
  };

  const btnTest = document.getElementById('btn-test-ai-key');
  if (btnTest && inputKey) {
    btnTest.onclick = async () => {
      const keyToTest = inputKey.value.trim() || geminiApiKey;
      if (!keyToTest) {
        alert("테스트할 API 키를 먼저 입력해주세요.");
        return;
      }
      btnTest.disabled = true;
      btnTest.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> 테스트 중...`;
      try {
        const testUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent?key=${keyToTest}`;
        const res = await fetch(testUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: "ping" }] }]
          })
        });
        if (res.ok) {
          alert("✅ 연결 성공!\n구글 Gemini API 서버와 정상적으로 통신되었습니다.\n이 키를 사용할 수 있습니다.");
          updateKeyStatusUI(true, "인증 성공 (정상 작동)");
        } else {
          const errData = await res.json().catch(() => ({}));
          const errMsg = errData.error?.message || res.statusText;
          alert(`❌ 연결 실패 (${res.status})\n구글 서버 응답: ${errMsg}`);
        }
      } catch (err) {
        alert(`❌ 연결 테스트 중 네트워크 오류:\n${err.message}`);
      } finally {
        btnTest.disabled = false;
        btnTest.innerHTML = `<i class="fa-solid fa-vial-circle-check"></i> 연결 테스트`;
      }
    };
  }

  if (btnClose) btnClose.onclick = closeModal;
  if (btnCancel) btnCancel.onclick = closeModal;

  if (btnSave && inputKey) {
    btnSave.onclick = () => {
      const newKey = inputKey.value.trim();
      if (newKey) {
        geminiApiKey = newKey;
        localStorage.setItem('GEMINI_API_KEY', newKey);
        updateKeyStatusUI(true, "브라우저 저장소에 등록 완료");
        alert("Gemini API 키가 저장되었습니다.\n로컬에서 목차를 다 읽지 못한 경우 Gemini를 사용합니다.");
      } else {
        geminiApiKey = "";
        localStorage.removeItem('GEMINI_API_KEY');
        updateKeyStatusUI(false, "키 삭제됨 (내장 분석기 사용)");
        alert("API 키가 삭제되었습니다. 자체 내장 분석기를 사용합니다.");
      }
      closeModal();
    };
  }

  if (modal) {
    modal.onclick = (e) => {
      if (e.target === modal) closeModal();
    };
  }
}

// ==========================================================================
// 2. DOCUMENT STRUCTURE SCANNER & ADAPTIVE LOCATOR
// ==========================================================================

// Global Page Mappings: PDF physical page vs Printed bottom page
let pdfToPrintedMap = {};

// Fast extraction of all pages text and bottom printed page numbers from PDF
async function extractAllPagesText(pdfDoc, detectType = false, referenceScan) {
  const pages = [];
  const maxPages = pdfDoc.numPages;
  const labels = referenceScan ? referenceScan.labels : (pdfToPrintedMap = {});
  const receipt = !referenceScan && currentDocumentType === 'receipt';

  for (let p = 1; p <= maxPages; p++) {
    if (referenceScan && !referenceScan.active()) return pages;
    try {
      const page = await pdfDoc.getPage(p);
      const textContent = await page.getTextContent();
      const unscaled = page.getViewport({ scale: 1.0 });
      const pageHeight = unscaled.height;

      // Extract all text items
      const items = textContent.items || [];
      const str = items.map(it => it.str).join(' ');

      // Bottom footer items (y < 80px or bottom 10% of page)
      const footerItems = items.filter(it => {
        const yFromBottom = it.transform[5];
        return yFromBottom < 80 || (pageHeight > 0 && yFromBottom / pageHeight < 0.10);
      });
      const footerRaw = footerItems.map(it => it.str).join(' ').replace(/\u0000/g, '').trim();

      // Detect printed page number from footer
      // Patterns: "- 1 -", "- 65 -", "[ 1 ]", "1", "1 / 45"
      let detectedPrintedPage = null;
      // Some exported PDFs report misplaced footer coordinates but emit it first.
      const dashMatch = footerRaw.match(/[-—–]\s*(\d{1,4})\s*[-—–]/) ||
        str.match(/^\s*[-—–]\s*(\d{1,4})\s*[-—–](?=\s|$)/);
      if (dashMatch) {
        detectedPrintedPage = parseInt(dashMatch[1], 10);
      } else {
        const standaloneMatch = footerRaw.match(/(?:^|\s)(\d{1,4})(?:\s*$|\s*\/\s*\d+)/);
        if (standaloneMatch) {
          detectedPrintedPage = parseInt(standaloneMatch[1], 10);
        }
      }

      pages.push({
        pageNum: p,
        text: str,
        layout: ((detectType || receipt) && detectedPrintedPage === null) || (/소\s*관\s*부\s*서/.test(str) && /쪽\s*번\s*호/.test(str)) || isGroupedAuditToc(str)
          ? items.filter(it => it.str?.trim()).map(it => ({ text: it.str, x: it.transform[4] / unscaled.width, y: it.transform[5] })) : [],
        footerText: footerRaw,
        printedPage: detectedPrintedPage
      });

      if (detectedPrintedPage !== null && !isNaN(detectedPrintedPage) && detectedPrintedPage > 0) {
        labels[p] = detectedPrintedPage;
      }
      if (referenceScan || detectType || receipt) page.cleanup?.();
    } catch (err) {
      if (receipt) throw new Error(`PDF ${p}쪽을 읽지 못했습니다. 파일을 다시 확인해주세요.`);
      pages.push({ pageNum: p, text: "", footerText: "", printedPage: null });
    }
    if (p % 25 === 0) {
      const progress = !referenceScan && typeof document !== 'undefined' && document.getElementById('ai-loading-desc');
      if (progress) progress.innerText = `PDF 분석 중 · ${p}/${maxPages}쪽`;
      if (typeof setTimeout !== 'undefined') await new Promise(resolve => setTimeout(resolve, 0));
    }
  }

  // Smooth interpolation for missing printed pages between known printed pages
  for (let p = 2; p < maxPages; p++) {
    if (!labels[p] && labels[p - 1] && labels[p + 1]) {
      const prev = labels[p - 1];
      const next = labels[p + 1];
      if (next === prev + 2) {
        const interpolated = prev + 1;
        labels[p] = interpolated;
        if (pages[p - 1]) pages[p - 1].printedPage = interpolated;
      }
    }
  }

  return pages;
}

// Automatically detect cover presence and TOC pages
function analyzeDocumentStructure(pageTexts) {
  const detectedTocPages = [];
  let hasCover = false;

  if (pageTexts.length === 0) {
    return { hasCover: false, tocPages: [] };
  }

  // Check Page 1: Is it a cover or does it have TOC / questions directly?
  const p1Text = pageTexts[0]?.text || "";
  const hasTocWordP1 = /목\s*차|차\s*례|질의\s*순서|질의\s*목록/i.test(p1Text);
  const qCountP1 = (p1Text.match(/[?？]|\b문항\s*\d+|\b질의\s*\d+/g) || []).length;

  // If page 1 has TOC words or multiple questions, there is NO separate cover
  if (!hasTocWordP1 && qCountP1 <= 1) {
    hasCover = true;
  }

  for (let i = 0; i < pageTexts.length; i++) {
    const pageObj = pageTexts[i];
    const text = pageObj.text;
    const hasTocTitle = /목\s*차|차\s*례|질의\s*목록|질의\s*순서/i.test(text);
    const qMatches = text.match(/[?？]|\b문항\s*\d+|\b질의\s*\d+/g) || [];

    // Page is considered TOC if it has TOC title OR has >= 3 questions in a single page
    const isAnswerPage = /【\s*답\s*변\s*】|답\s*변\s*내\s*용/.test(text);
    const leaderRows = hasDottedTocRows(text);
    const tocHeader = /^\s*(?:[-–—]\s*\d+\s*[-–—]\s*)?(?:목\s*차|차\s*례)(?:\s|$)/.test(text);
    const followsToc = detectedTocPages.at(-1) === pageObj.pageNum - 1;
    if (isGroupedAuditToc(text) || (!isAnswerPage && (tocHeader || leaderRows ||
        ((i < 6 || followsToc) && (hasTocTitle || qMatches.length >= 3))))) {
      detectedTocPages.push(pageObj.pageNum);
    }
  }

  return {
    hasCover,
    tocPages: detectedTocPages
  };
}

function hasDottedTocRows(text) {
  return /\d+[.)]\s+.{2,250}?(?:[·.]{3,}|…+)\s*\d+/.test(text);
}

function titleKey(text) {
  return String(text || '').replace(/^\s*\(\s*중기\s*\)/, '').replace(/[^가-힣a-zA-Z0-9]/g, '').toLowerCase();
}

function indexBodyStarts(pages, excluded) {
  const starts = [];
  pages.forEach((page, i) => {
    const pageNum = page.pageNum || i + 1;
    if (excluded.has(pageNum)) return;
    const text = page.text.replace(/^\s*[-—–]\s*\d+\s*[-—–]\s*/, '');
    const pattern = /(?:질\s*의\s*요\s*지|(?:^|\s)질의\s+|[【\[]\s*(\d+)\s*[】\]])\s*([^【】]{1,400}?)\s*(?:【\s*답\s*변\s*】|답\s*변\s*내\s*용|\s답변(?=\s))/g;
    const matches = [...text.matchAll(pattern)];
    for (const match of matches) {
      const title = match[2].split('<')[0].replace(/\s+/g, ' ').trim();
      starts.push({ pageNum, number: Number(match[1]) || null, marked: true, title,
        key: titleKey(title), context: titleKey(match[0]) });
    }
    if (!matches.length && text.trim()) starts.push({ pageNum, key: titleKey(text.slice(0, 320)) });
  });
  return starts;
}

function assignQuestionPageRanges(locatedItems, pdfDoc, pdfToPrintedMap, excluded, receipt) {
  for (let i = 0; i < locatedItems.length; i++) {
    const curr = locatedItems[i];
    const next = locatedItems[i + 1];

    if (!curr.startPdfPage || (next && !next.startPdfPage)) {
      curr.endPdfPage = curr.pageCount = null;
      curr.docPage = String(pdfToPrintedMap[curr.startPdfPage] || '');
      curr.physicalPageLabel = curr.startPdfPage ? '끝 쪽 확인 필요' : '위치 확인 필요';
      continue;
    }
    if (next && next.startPdfPage > curr.startPdfPage) {
      curr.endPdfPage = next.startPdfPage - 1;
    } else if (next && next.startPdfPage === curr.startPdfPage) {
      curr.endPdfPage = curr.startPdfPage;
    } else {
      curr.endPdfPage = pdfDoc.numPages;
    }

    for (let p = curr.startPdfPage + 1; p <= curr.endPdfPage; p++) {
      if (excluded.has(p)) { curr.endPdfPage = p - 1; break; }
    }
    if (receipt) while (curr.endPdfPage > curr.startPdfPage && !pdfToPrintedMap[curr.endPdfPage]) curr.endPdfPage--;
    curr.pageCount = Math.max(1, curr.endPdfPage - curr.startPdfPage + 1);

    // Format docPage based on BOTTOM PRINTED PAGE NUMBER as required
    let startPrinted = pdfToPrintedMap[curr.startPdfPage];
    if (!startPrinted) {
      for (let sp = curr.startPdfPage; sp <= curr.endPdfPage; sp++) {
        if (pdfToPrintedMap[sp]) {
          startPrinted = pdfToPrintedMap[sp];
          break;
        }
      }
    }
    if (!startPrinted) startPrinted = null;

    let endPrinted = pdfToPrintedMap[curr.endPdfPage];
    if (!endPrinted) {
      for (let ep = curr.endPdfPage; ep >= curr.startPdfPage; ep--) {
        if (pdfToPrintedMap[ep]) {
          endPrinted = pdfToPrintedMap[ep];
          break;
        }
      }
    }
    if (!endPrinted) endPrinted = startPrinted;

    if (!startPrinted) {
      curr.docPage = '';
    } else if (startPrinted !== endPrinted) {
      curr.docPage = `${startPrinted}~${endPrinted}`;
    } else {
      curr.docPage = `${startPrinted}`;
    }

    curr.physicalPageLabel = (curr.startPdfPage === curr.endPdfPage)
      ? `PDF ${curr.startPdfPage}p`
      : `PDF ${curr.startPdfPage}~${curr.endPdfPage}p`;
  }
}

const tocRowTitle = Symbol('tocRowTitle');
const physicalPage = Symbol('physicalPage');

function locateQuestionsByContent(items, pdfDoc, pageTexts, detectedTocPages = [], receipt = false) {
  const excluded = new Set(detectedTocPages);
  const starts = indexBodyStarts(pageTexts, excluded);
  const printedPages = new Map();
  const labels = { ...pdfToPrintedMap };
  for (const [i, page] of pageTexts.entries()) {
    const num = page.pageNum || i + 1;
    if (page.printedPage) labels[num] = page.printedPage;
    if (!labels[num] || excluded.has(num)) continue;
    if (!printedPages.has(labels[num])) printedPages.set(labels[num], []);
    printedPages.get(labels[num]).push(num);
  }
  const numbered = items.some(item => item.categoryNumber) && pageTexts.some(page =>
    excluded.has(page.pageNum) && isGroupedAuditToc(page.text)) ? starts.filter(start => start.number) : null;
  if (numbered && (numbered.length !== items.length || items.some((item, i) => item.categoryNumber !== numbered[i].number))) {
    throw new Error(`목차 ${items.length}건과 본문의 대괄호 문항 번호가 일치하지 않습니다. 원본을 확인해주세요.`);
  }
  const rows = items.map(({ [tocRowTitle]: display, ...item }, index) => ({
    ...item, id: Number(item.id) || index + 1, title: display || item.title,
    tocPrintedPage: item.docPage || '', startPdfPage: numbered?.[index].pageNum || item.pageOnly || null,
    locationBasis: numbered ? 'number' : item.pageOnly ? 'page' : 'unresolved'
  }));
  const candidates = rows.map(row => {
    const key = titleKey(row.title);
    const eligible = starts.filter(start => start.pageNum > (row.tocPage || 0));
    const exact = eligible.filter(start => start.marked && start.key === key);
    if (key && exact.length) return exact;
    return eligible.filter(start => key && (start.marked ?
      start.key === key || (start.key.length >= 6 && key.endsWith(start.key)) :
      key.length >= 5 && start.key.startsWith(key)));
  });
  const claims = new Map(), used = new Map();
  numbered?.forEach((start, i) => used.set(start, rows[i]));
  for (const list of candidates) for (const start of list) claims.set(start, (claims.get(start) || 0) + 1);
  const assign = (i, start) => {
    rows[i].startPdfPage = start.pageNum;
    rows[i].locationBasis = 'heading';
    used.set(start, rows[i]);
  };
  candidates.forEach((list, i) => {
    if (!rows[i].startPdfPage && list.length === 1 && claims.get(list[0]) === 1) assign(i, list[0]);
  });
  const conflicts = new Set();
  const anchors = rows.filter(row => row.startPdfPage);
  for (const [i, row] of anchors.entries()) {
    for (const later of anchors.slice(i + 1)) {
      if (row.startPdfPage > later.startPdfPage) { conflicts.add(row); conflicts.add(later); }
    }
  }
  for (const row of conflicts) { row.startPdfPage = null; row.locationBasis = 'unresolved'; }
  rows.forEach((row, i) => {
    if (row.startPdfPage || conflicts.has(row)) return;
    const before = rows.slice(0, i).findLastIndex(other => other.startPdfPage);
    const after = rows.findIndex((other, j) => j > i && other.startPdfPage);
    const low = rows[before]?.startPdfPage || 1;
    const high = rows[after]?.startPdfPage || pdfDoc.numPages;
    let list = candidates[i].filter(start => start.pageNum >= low && start.pageNum <= high && !used.has(start));
    const numbered = list.filter(start => start.number === (row.categoryNumber || row.id));
    if (numbered.length) list = numbered;
    const scoped = list.filter(start => [row.team, row.category, row.officer].some(label => label && start.context?.includes(titleKey(label))));
    if (scoped.length) list = scoped;
    const sameTitle = rows.slice(before + 1, after < 0 ? rows.length : after)
      .filter(other => titleKey(other.title) === titleKey(row.title));
    if (sameTitle.length === list.length && list.length && list.every(start => start.key === titleKey(row.title))) {
      assign(i, list[sameTitle.indexOf(row)]); return;
    }
    if (list.length === 1 && (claims.get(list[0]) === 1 || numbered.length || scoped.length)) {
      assign(i, list[0]); return;
    }
    const printed = parseInt(row.tocPrintedPage, 10);
    const hits = (printedPages.get(printed) || []).filter(page => page >= low && page <= high && page > (row.tocPage || 0));
    const repeatedHint = rows.some(other => other !== row && parseInt(other.tocPrintedPage, 10) === printed);
    const headingOnPage = list.find(start => start.pageNum === hits[0]);
    if (hits.length === 1 && (headingOnPage || (!repeatedHint && !candidates[i].length))) {
      row.startPdfPage = hits[0];
      row.locationBasis = 'printed';
      if (headingOnPage) used.set(headingOnPage, row);
    }
  });
  rows.forEach((row, i) => {
    if (!row.appendix || !row.startPdfPage) return;
    const low = Math.max(row.startPdfPage - 4, (rows[i - 1]?.startPdfPage || 0) + 1, 1);
    const keywords = row.title.split(/\s+/).filter(word => word.length >= 2);
    for (let p = row.startPdfPage - 1; p >= low && !excluded.has(p) && !labels[p]; p--) {
      const text = titleKey(pageTexts[p - 1]?.text);
      if (text && !keywords.some(word => text.includes(word) || word.includes(text))) break;
      row.startPdfPage = p;
    }
  });
  assignQuestionPageRanges(rows, pdfDoc, labels, excluded, receipt);
  const review = receipt ? null : reviewQuestionMatches(rows, starts, candidates, used, conflicts);
  return { rows, review };
}

function reviewQuestionMatches(rows, starts, candidates, used, conflicts) {
  const tocRows = rows.filter(row => !row.appendix && !row.pageOnly);
  const bodyHeadings = starts.filter(start => start.marked && start.key);
  const matchedRows = new Set();
  for (const [start, row] of used) {
    if (row.startPdfPage === start.pageNum) matchedRows.add(row);
  }
  const unmatchedHeadings = bodyHeadings.filter(start => {
    const row = used.get(start);
    return row?.startPdfPage !== start.pageNum || row.appendix || row.pageOnly;
  });
  const reportedHeadings = new Set();
  const issues = [];
  if (!tocRows.length) issues.push('목차에서 질의 제목을 추출하지 못했습니다.');
  rows.forEach((row, index) => {
    if (row.appendix || row.pageOnly) return;
    let reason;
    if (conflicts.has(row)) reason = '목차와 본문의 순서가 다릅니다';
    else if (!row.startPdfPage) reason = candidates[index].length > 1
      ? '일치하는 본문 제목 후보가 여러 개입니다' : '대응하는 본문 위치를 확정하지 못했습니다';
    else if (!matchedRows.has(row)) {
      reason = '인쇄 쪽수로 연결했습니다. 본문 제목을 확인해 주세요';
      const headingsOnPage = unmatchedHeadings.filter(start => start.pageNum === row.startPdfPage);
      if (headingsOnPage.length === 1 && tocRows.filter(item => item.startPdfPage === row.startPdfPage).length === 1) {
        const [heading] = headingsOnPage;
        reportedHeadings.add(heading);
        reason = `인쇄 쪽수로 연결했습니다. PDF ${heading.pageNum}쪽 본문 제목: ${heading.title}`;
      }
    }
    else if (row.locationBasis === 'number' && !candidates[index].some(start => used.get(start) === row)) {
      reason = '문항 번호로 연결했습니다. 본문 제목을 확인해 주세요';
    }
    if (reason) {
      const label = row.tocNumber ? `${row.category} ${row.tocNumber}` : row.id;
      issues.push(`목차 ${label}. ${row.title} — ${reason}`);
    }
  });
  for (const start of unmatchedHeadings) {
    if (!reportedHeadings.has(start)) {
      issues.push(`PDF ${start.pageNum}쪽: ${start.title} — 연결된 목차 항목을 확인해 주세요`);
    }
  }
  return { tocCount: tocRows.length, bodyCount: bodyHeadings.length, issues };
}

// High-Precision Table-format TOC Parser (e.g. Financial Statements, 4-column tables: [순번 | 질의 목록 | 페이지 | 비고])
function parseTableToc(pageTexts, structure) {
  const targetPages = (structure.tocPages && structure.tocPages.length > 0)
    ? structure.tocPages
    : [1, 2, 3, 4].filter(p => p <= pageTexts.length);

  // Combine TOC pages text
  let combined = "";
  for (const p of targetPages) {
    const text = pageTexts[p - 1]?.text || "";
    combined += `\n${text}\n`;
  }

  // Pre-clean TOC text: strip null characters, page numbers like "- 2 -", and header notes
  combined = combined
    .replace(/\u0000/g, '')
    .replace(/[-—–]\s*\d+\s*[-—–]/g, ' ')
    .replace(/※\s*\*.*?(?=(?:\b\d{1,3}\s+[*]?\s*[\uAC00-\uD7AF]))/gs, ' ')
    .replace(/순\s*질의\s*목록\s*페이지\s*비고/g, ' ');

  const items = [];

  // Table row regex:
  // [ID] [Title up to ? or ？] [Page number] [Optional category/remarks]
  const rowPattern = /(?:^|\s)(\d{1,3})\s+([^?？\n\r]{3,250}[?？])\s+(\d{1,3})(?:\s+([\uAC00-\uD7AF\s\<\>]+?))?(?=\s+\d{1,3}\s+[^?？\n\r]{3,250}[?？]|\s+(?:자산|부채|수익|비용|법령|용어)\s+|\s*-\s*\d+\s*-|\s*$)/g;

  let m;
  let lastCategory = "재무결산 질의";
  let lastRowEndIndex = 0;

  while ((m = rowPattern.exec(combined)) !== null) {
    lastRowEndIndex = rowPattern.lastIndex;
    const qId = parseInt(m[1], 10);
    const rawTitle = m[2];
    const docPageStr = m[3].trim();

    const remarks = (m[4] || '').trim().replace(/\s+/g, ' ');

    if (remarks && remarks.length >= 2 && !/^\d+$/.test(remarks)) {
      lastCategory = remarks;
    }

    // Clean title: remove leading '*', '○', '-', and normalize whitespaces
    let cleanTitle = rawTitle.trim()
      .replace(/^[*○●■▶\-·\d\.\s]+/, '')
      .replace(/\s+/g, ' ')
      .trim();

    items.push({
      id: qId,
      team: "재정복지과",
      category: lastCategory || "재무결산 질의",
      officer: "",
      title: cleanTitle,
      docPage: docPageStr,

      tocPage: targetPages[0] || 1,
      settle: "",
      explain: "",
      attach: "",
      opinion: ""
    });
  }

  // Also capture annex/appendix sections (자산, 부채, 수익, 비용, 법령, 용어 등) strictly after questions
  if (items.length >= 10) {
    const appendixText = combined.substring(lastRowEndIndex);
    const sectionRegex = /(자산|부채|수익|비용|법령|용어)\s+([^?？\d\r\n]+?)\s+(\d{1,3})(?=\s+(?:자산|부채|수익|비용|법령|용어)\s+|\s*$)/g;
    let secId = Math.max(...items.map(item => item.id)) + 1;
    while ((m = sectionRegex.exec(appendixText)) !== null) {
      const secType = m[1];
      const secName = (m[1] + ' ' + m[2]).trim().replace(/\s+/g, ' ');
      const secDocPageStr = m[3].trim();
      items.push({
        id: secId++,
        team: "재정복지과",
        category: `참고자료 (${secType})`,
        officer: "",
        title: secName,
        docPage: secDocPageStr,
        appendix: true,
        tocPage: targetPages[targetPages.length - 1] || 1,
        settle: "",
        explain: "",
        attach: "",
        opinion: ""
      });
    }
  }

  return items;
}

// Leader-dot TOCs: team headings (◈), optional subject headings (□), then
// "number. title ··· printed page". Keep this layout separate from table parsers.
function parseDottedToc(pageTexts, structure) {
  const items = [];
  let team = '';
  let category = '';
  let nextNumber = 1;
  let startsTeam = false;
  for (const page of pageTexts.filter(p => (structure.tocPages || []).includes(p.pageNum))) {
    const text = (page.text || '').replace(/\u0000/g, '');
    if (!/(?:[·.]{3,}|…+)\s*\d+/.test(text) && !team) continue;
    let rest = text.replace(/^\s*[-—–]\s*\d+\s*[-—–]\s*/, '')
      .replace(/^\s*(?:목\s*차|차\s*례)\s*/, '')
      .replace(/[-—–]\s*\d+\s*[-—–]\s*$/, '').trim();
    // The detector can also select pages with many question marks.
    if (!/^(?:[◈□]|\d{1,3}\.\s)/.test(rest)) continue;
    while (rest) {
      const heading = /^(◈|□)\s*([^◈□]+?)(?=\s+\d{1,3}\.\s|\s*[◈□]|$)/.exec(rest);
      if (heading) {
        if (heading[1] === '◈') {
          team = heading[2].trim();
          category = team;
          startsTeam = true;
        } else {
          category = heading[2].trim();
        }
        rest = rest.slice(heading[0].length).trim();
        continue;
      }
      // Some rows have a printed page number directly after the question mark.
      // Read those first so a leader on the next row cannot absorb them.
      const row = /^(\d{1,3})\.\s+([^?？◈□]+[?？])\s+(\d{1,4})(?=\s+(?:\d{1,3}\.\s|[◈□])|$)/.exec(rest) ||
        /^(\d{1,3})\.\s+([^◈□]+?)\s*(?:[·.]{3,}|…+)\s*(\d{1,4})(?=\s|$)/.exec(rest);
      if (!row || !team || Number(row[3]) < 1) return [];
      const number = Number(row[1]);
      if (number !== nextNumber && !(startsTeam && number === 1)) return [];
      items.push({
        id: items.length + 1, tocNumber: number, team, category, officer: '', title: row[2].trim(),
        docPage: row[3],
        tocPage: page.pageNum, settle: '', explain: '', attach: '', opinion: ''
      });
      nextNumber = number + 1;
      startsTeam = false;
      rest = rest.slice(row[0].length).trim();
    }
  }
  return items.length >= 2 ? items : [];
}

// Built-in intelligent client-side text parser (when AI key is not set or failed)
// Three-column TOCs have no page column: [번호 | 예상질의·답변 | 담당자].
// Parse complete rows so headers and the previous row's officer cannot enter a title.
function parseOfficerToc(pageTexts, structure) {
  const items = [];
  for (const page of pageTexts.filter(p => (structure.tocPages || []).includes(p.pageNum))) {
    const text = (page.text || '').replace(/\u0000/g, '');
    const header = /번\s*호\s+예\s*상\s*질\s*의\s*[·ㆍ․]?\s*답\s*변\s+담\s*당\s*자/.exec(text);
    if (!header) continue;
    const rowsText = text.slice(header.index + header[0].length)
      .replace(/\s*[-—–]\s*\d+\s*[-—–]\s*$/, '').trim();
    const rowPattern = /(?:^|\s)(\d{1,3})\s*([^?？]{3,250}[?？])\s*([가-힣]{2,4})(?=\s+\d{1,3}\s*|\s*$)/g;
    const rows = [...rowsText.matchAll(rowPattern)];
    // Only accept a fully recognized table; leave other layouts to existing parsers.
    if (!rows.length || rowsText.replace(rowPattern, '').trim()) return [];
    for (const row of rows) {
      const id = Number(row[1]);
      if (items.length && id !== items[items.length - 1].id + 1) return [];
      items.push({
        id, title: row[2].replace(/\s+/g, ' ').trim(), officer: row[3],
        team: '', category: '일반', docPage: '', startPdfPage: null,
        tocPage: page.pageNum, settle: '', explain: '', attach: '', opinion: ''
      });
    }
  }
  return items;
}

// Audit TOCs use numbered bullet rows and explicit category/team/page columns.
// A title may contain several questions, or no question mark at all.
function isGroupedAuditToc(text) {
  return /구\s*분\s+순\s+제\s*목\s+구\s*분\s+쪽\s*수/.test(text || '');
}

// Keep the left merged cells separate from title/status/page columns. The body
// bracket sequence is authoritative when TOC page numbers have become stale.
function parseGroupedAuditToc(pageTexts, structure) {
  const items = [];
  const targets = pageTexts.filter(p => (structure.tocPages || []).includes(p.pageNum) && isGroupedAuditToc(p.text));
  if (!targets.length) return [];
  let category = '';
  for (const page of targets) {
    const layout = page.layout || [];
    const numberHeader = layout.find(it => it.text.trim() === '순');
    if (!numberHeader) throw new Error('목차 표의 위치 정보를 읽지 못했습니다. PDF를 다시 열어주세요.');
    const headers = layout.filter(it => Math.abs(it.y - numberHeader.y) < 3).sort((a, b) => a.x - b.x);
    const statusHeader = headers.filter(it => it.text.replace(/\s/g, '') === '구분').at(-1);
    const pageHeader = headers.find(it => it.text.replace(/\s/g, '') === '쪽수');
    const bookHeader = headers.find(it => it.text.replace(/\s/g, '') === '책자');
    if (!statusHeader || !pageHeader) throw new Error('목차 표의 구분·쪽수 열을 확인하지 못했습니다.');
    const rows = layout.filter(it => Math.abs(it.x - numberHeader.x) < 0.02 && /^\d+$/.test(it.text.trim()) && it.y < numberHeader.y - 3)
      .sort((a, b) => b.y - a.y);
    if (!rows.length) throw new Error('목차 표의 문항 번호를 확인하지 못했습니다.');
    const cellText = cells => cells.sort((a, b) => b.y - a.y || a.x - b.x).map(it => it.text).join(' ').replace(/\s+/g, ' ').trim();
    // Status cells are centered: long labels and 의원 names start left of the header.
    const statusLeft = statusHeader.x - 0.04;
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i], categoryNumber = Number(row.text);
      const top = i ? (rows[i - 1].y + row.y) / 2 : numberHeader.y - 3;
      const bottom = i + 1 < rows.length ? (row.y + rows[i + 1].y) / 2 : row.y - 18;
      if (categoryNumber === 1) {
        let end = i + 1;
        while (end < rows.length && Number(rows[end].text) !== 1) end++;
        const groupBottom = end < rows.length ? (rows[end - 1].y + rows[end].y) / 2 : rows[end - 1].y - 18;
        category = cellText(layout.filter(it => it.x < numberHeader.x - 0.025 && it.y < top && it.y > groupBottom)).replace(/\s/g, '');
      } else if (!items.length || categoryNumber !== items.at(-1).categoryNumber + 1) {
        throw new Error('카테고리별 목차 번호가 연속되지 않습니다. 원본을 확인해주세요.');
      }
      const cells = layout.filter(it => it.y < top && it.y > bottom);
      const title = cellText(cells.filter(it => it.x >= numberHeader.x + 0.03 && it.x < statusLeft)).replace(/^[○●■▶]\s*/, '');
      const officer = cellText(cells.filter(it => it.x >= statusLeft && it.x < pageHeader.x - 0.01));
      const docPage = cellText(cells.filter(it => it.x >= pageHeader.x - 0.01 && it.x < (bookHeader ? bookHeader.x - 0.01 : 1)));
      if (!category || !title) throw new Error('목차의 카테고리 또는 제목을 확인하지 못했습니다.');
      items.push({ id: items.length + 1, categoryNumber, title, category, team: '', officer,
        docPage: /^\d+$/.test(docPage) ? docPage : '', tocPage: page.pageNum,
        settle: '', explain: '', attach: '', opinion: '' });
    }
  }
  return items;
}

function parseAuditToc(pageTexts, structure) {
  const items = [];
  for (const page of pageTexts.filter(p => (structure.tocPages || []).includes(p.pageNum))) {
    const header = /순\s+제\s*목\s+구\s*분\s+팀\s+쪽\s*수/.exec(page.text || '');
    if (!header) return [];
    const rowsText = page.text.slice(header.index + header[0].length).trim();
    const starts = [...rowsText.matchAll(/(?:^|\s)(\d{1,3})\s+○\s*/g)];
    if (!starts.length || rowsText.slice(0, starts[0].index).trim()) return [];
    for (let i = 0; i < starts.length; i++) {
      const id = Number(starts[i][1]);
      if (id !== items.length + 1) return [];
      const row = rowsText.slice(starts[i].index + starts[i][0].length,
        i + 1 < starts.length ? starts[i + 1].index : rowsText.length).trim();
      const columns = /^([\s\S]+?)\s+(?:(?<officer>[가-힣]{2,4}\s+의원)\s+)?(?<category>서면질의|공통\s*요구자료|요구자료|현안|기타|언론)\s+(?<team>[가-힣]+팀)\s+(?<page>\d{1,4})$/.exec(row);
      if (!columns) return [];
      const docPage = columns.groups.page;
      items.push({ id, title: columns[1].replace(/\s+/g, ' ').trim(),
        officer: (columns.groups.officer || '').replace(/\s+/g, ' '),
        category: columns.groups.category.replace(/\s+/g, ' '), team: columns.groups.team,
        docPage,
        tocPage: page.pageNum, settle: '', explain: '', attach: '', opinion: '' });
    }
  }
  return items;
}

function parseExplicitQuestionLayout(pageTexts, structure) {
  const groupedItems = parseGroupedAuditToc(pageTexts, structure);
  if (groupedItems.length) return groupedItems;
  const auditItems = parseAuditToc(pageTexts, structure);
  if (auditItems.length) return auditItems;
  const officerItems = parseOfficerToc(pageTexts, structure);
  if (officerItems.length) return officerItems;
  return parseDottedToc(pageTexts, structure);
}

function parseQuestionsHeuristic(pageTexts, structure) {
  return parseQuestionToc(pageTexts, structure).items;
}

function parseQuestionToc(pageTexts, structure) {
  const explicitItems = parseExplicitQuestionLayout(pageTexts, structure);
  if (explicitItems.length) return { items: explicitItems, missingIds: [] };

  const targetPages = (structure.tocPages && structure.tocPages.length > 0)
    ? pageTexts.filter(p => structure.tocPages.includes(p.pageNum))
    : pageTexts;

  const combinedTocText = targetPages.map(p => p.text || '').join(' ');
  const isTableToc = /순\s*질의\s*목록|질의\s*목록\s*페이지/i.test(combinedTocText) ||
    (/\b\d{1,2}\s+[^?？]{3,}[\?？]\s+\d{1,3}/.test(combinedTocText) && (combinedTocText.match(/[\?？]/g) || []).length >= 5);

  if (isTableToc) {
    const tableItems = parseTableToc(pageTexts, structure);
    if (tableItems.length >= 5) {
      console.log(`Table TOC parser successfully extracted ${tableItems.length} questions.`);
      const questionIds = tableItems.filter(item => !item.appendix).map(item => item.id);
      const missingIds = [];
      // Only infer gaps from a detected TOC with a single increasing sequence.
      if (structure.tocPages.length && questionIds[0] === 1 && questionIds.every(
        (id, i) => Number.isInteger(id) && (i === 0 || id > questionIds[i - 1])
      )) {
        const found = new Set(questionIds);
        for (let id = 2; id < questionIds.at(-1); id++) {
          if (!found.has(id)) missingIds.push(id);
        }
      }
      return { items: tableItems, missingIds };
    }
  }

  return { items: parseGeneralQuestionToc(targetPages, structure), missingIds: [], usedGeneral: true };
}

function parseGeneralQuestionToc(targetPages, structure) {
  const items = [];
  let currentCategory = "일반";
  let currentTeam = "";
  let questionCounter = 1;

  for (const pageObj of targetPages) {
    const text = pageObj.text || "";
    // In numbered leader-dot contents, the row number starts the title even
    // when the preceding row has no page number. Keep the original chunks for
    // page references and metadata, which can occur outside the title.
    const numberedContents = (structure.tocPages || []).includes(pageObj.pageNum) &&
      /(?:[·.]{3,}|…+)/.test(text) && /(?:^|\s)\d{1,3}\.\s+/.test(text);
    // Split into chunks by question marks, bracketed items, or linebreaks
    const chunks = text.split(/(?<=[?？])|(?=\[문항\s*\d+\])|\r?\n/);

    for (let c = 0; c < chunks.length; c++) {
      const chunk = chunks[c];
      const line = chunk.trim();
      if (!line || line.length < 5) continue;

      // Detect team keywords (학생배치팀, 조직관리팀, 법무팀 등)
      const teamMatch = line.match(/([가-힣]{2,6}(?:팀|과|담당))/);
      if (teamMatch) {
        currentTeam = teamMatch[1];
        currentCategory = teamMatch[1];
      }

      // Check if chunk is a question (ends with ? or contains 【X】 or [문항 X])
      const isQuestion = /[?？]$/.test(line) || /【\s*\d+\s*】/.test(line) || /\[문항\s*\d+\]/i.test(line);

      if (isQuestion && line.length >= 6) {
        // Strip table noise, author names, team names, bullet symbols before question title
        const rowStart = numberedContents && new RegExp(`(?:^|\\s)${questionCounter}\\.\\s+`).exec(line);
        let cleanTitle = line;

        // If line has '○', the question starts right after '○'
        if (cleanTitle.includes('○')) {
          cleanTitle = cleanTitle.substring(cleanTitle.indexOf('○') + 1);
        } else if (cleanTitle.includes('【')) {
          cleanTitle = cleanTitle.substring(cleanTitle.indexOf('】') + 1);
        }

        // Cut trailing officer/team noise after question mark if any
        if (cleanTitle.includes('?')) {
          cleanTitle = cleanTitle.substring(0, cleanTitle.lastIndexOf('?') + 1);
        } else if (cleanTitle.includes('？')) {
          cleanTitle = cleanTitle.substring(0, cleanTitle.lastIndexOf('？') + 1);
        }

        // Thoroughly strip ALL leading residual numbers, dots, dashes, brackets, and prefixes (e.g. "4 27. " -> "")
        while (/^[\s\d\.\-\)\/【】\[\]○●■▶문항]+/.test(cleanTitle)) {
          cleanTitle = cleanTitle.replace(/^[\s\d\.\-\)\/【】\[\]○●■▶문항]+/, '').trim();
        }

        cleanTitle = cleanTitle
          .replace(/^[가-힣\s]{2,5}(?:의원|위원|팀장)\s*/, '')
          .replace(/^[가-힣\s]{2,6}(?:팀|과|담당)\s*/, '')
          .trim();

        // Avoid duplicates
        if (cleanTitle.length >= 5 && !items.some(it => it.title === cleanTitle)) {
          // Detect officer/author from original chunk
          let officer = "";
          const officerMatch = line.match(/([가-힣]{2,4}\s*의원|언론|현안)/);
          if (officerMatch) officer = officerMatch[1];

          // Detect docPage number:
          // 1) First check inside the line itself (if not strictly cut at ?)
          let docPage = "";
          const inlineMatch = line.match(/[?？]\s*(?:쪽수|쪽|p|page)?\s*(\d{1,3})(?:\s*[-~]\s*(\d{1,3}))?/i);
          if (inlineMatch) {
            docPage = inlineMatch[2] ? `${inlineMatch[1]}~${inlineMatch[2]}` : inlineMatch[1];
          }

          // 2) If not found, look at the very beginning of the subsequent chunk(s) (table column for docPage)
          if (!docPage && c + 1 < chunks.length) {
            const nextChunk = (chunks[c + 1] || "").trim();
            const nextMatch = nextChunk.match(/^(?:문서|쪽수|쪽|p|page)?\s*(\d{1,3})(?:\s*[-~]\s*(\d{1,3}))?/i);
            if (nextMatch) {
              docPage = nextMatch[2] ? `${nextMatch[1]}~${nextMatch[2]}` : nextMatch[1];
            }
          }

          items.push({
            id: questionCounter++,
            team: currentTeam || "행정과",
            category: currentCategory || "질의 문항",
            officer: officer,
            title: cleanTitle,
            [tocRowTitle]: rowStart ? line.slice(rowStart.index + rowStart[0].length).replace(/\s+/g, " ").trim() : undefined,
            docPage: docPage,
            tocPage: pageObj.pageNum,
            settle: "",
            explain: "",
            attach: "",
            opinion: ""
          });
        }
      }
    }
  }

  return items;
}

function receiptDepartmentInfo(raw) {
  const compact = String(raw || '').replace(/[\s()（）,·ㆍ]/g, '');
  const commonToAllDepartments = /본청각과|본청공통|본청각부서/.test(compact);
  const labels = [...new Set(compact.match(/.*?(?:과|관|센터|단|교육지원청|직속기관)/g) || [compact || '공통'])];
  const departments = labels.filter(label => !/본청각과|본청공통|본청각부서|교육지원청|직속기관|^공통$/.test(label));
  return { departments, commonToAllDepartments, label: labels.join(' · ') };
}

function receiptStartPage(item) {
  return Number(String(item.docPage || '').match(/^\d+/)?.[0]) || item.startPdfPage;
}

function getSidebarItems() {
  if (currentDocumentType !== 'receipt') return currentListOrder === 'number'
    ? [...currentItems].sort((a, b) => sidebarButtonLabel(a) - sidebarButtonLabel(b) || Number(a.id) - Number(b.id))
    : currentItems;
  return currentItems.filter(item => !currentDepartment || item.commonToAllDepartments || item.departments?.includes(currentDepartment))
    .sort((a, b) => receiptStartPage(a) - receiptStartPage(b) || a.startPdfPage - b.startPdfPage);
}

function sidebarButtonLabel(item) {
  if (currentDocumentType === 'receipt') return receiptStartPage(item);
  if (item.tocNumber) return item.tocNumber;
  return currentListOrder === 'category' && item.categoryNumber ? item.categoryNumber : Number(item.id);
}

function parseBudgetExplanationToc(pageTexts, pageLabelMap = pdfToPrintedMap) {
  const overview = new Map();
  const detail = [];
  const toc = new Set();
  const printedToPdf = new Map();
  const coverPages = new Map();
  const sectionPrefix = '[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ]+|[IVX]+|[가-하]\\s*\\.|\\d+\\s*\\)';
  const overviewRow = new RegExp(`(?:^|\\s)(${sectionPrefix})\\s+([^\\d]+?)\\s+(\\d{1,4})(?=\\s|$)`, 'g');
  const coverPrefix = new RegExp(`^\\s*(?:${sectionPrefix})\\s+`);

  for (const page of pageTexts) {
    const compact = page.text.replace(/\s/g, '');
    if (/CONTENTS/i.test(compact) && compact.includes('목차')) {
      const rows = [...page.text.matchAll(overviewRow)].filter(([, , title]) => /[가-힣]/.test(title));
      if (rows.length) toc.add(page.pageNum);
      for (const [, prefix, title, printed] of rows) {
        if (!overview.has(Number(printed))) {
          overview.set(Number(printed), {
            prefix, title: title.replace(/\s+/g, ' ').trim(), printed: Number(printed), tocPage: page.pageNum
          });
        }
      }
    } else if (/목\s*차\s*□/.test(page.text)) {
      const rows = [...page.text.matchAll(/□\s*([^□]+?)\s*(?:[·ㆍ∙.…]\s*){3,}(\d{1,4})(?=\s|$)/g)];
      if (rows.length) toc.add(page.pageNum);
      for (const [, title, printed] of rows) {
        detail.push({ title: title.replace(/\s+/g, ' ').trim(), printed: Number(printed), tocPage: page.pageNum });
      }
    }

    if (page.printedPage && !toc.has(page.pageNum)) printedToPdf.set(page.printedPage, page.pageNum);
    // Section divider pages may have no printed footer.
    if (!page.printedPage && !toc.has(page.pageNum) && page.text.trim()) {
      const cover = titleKey(page.text.replace(coverPrefix, ''));
      const candidates = coverPages.get(cover) || [];
      candidates.push(page.pageNum);
      coverPages.set(cover, candidates);
    }
  }

  if (!overview.size && !detail.length) return null;
  let department = '';
  const items = [];
  const labels = Object.fromEntries([...printedToPdf].map(([printed, pdf]) => [pdf, printed]));
  for (const row of [...overview.values(), ...detail].sort((a, b) => a.printed - b.printed)) {
    if (row.prefix) department = /^\d/.test(row.prefix) ? row.title : '';
    else if (overview.has(row.printed)) continue;
    const covers = row.prefix ? coverPages.get(titleKey(row.title)) : null;
    const startPdfPage = printedToPdf.get(row.printed) || (covers?.length === 1 ? covers[0] : null);
    if (!startPdfPage || (items.length && startPdfPage <= items.at(-1).startPdfPage)) continue;
    labels[startPdfPage] = row.printed;
    items.push({
      id: row.printed, title: row.title, tocPage: row.tocPage, startPdfPage,
      team: department, category: department, departments: department ? [department] : [],
      officer: '', settle: '', explain: '', attach: '', opinion: ''
    });
  }
  if (!items.length) throw new Error('예산 설명자료 목차에 해당하는 본문을 찾지 못했습니다.');
  assignQuestionPageRanges(items, { numPages: pageTexts.at(-1).pageNum }, labels, toc, true);
  Object.assign(pageLabelMap, labels);
  return { items, tocPages: [...toc] };
}

function parseReceiptToc(pageTexts) {
  const rows = [], detectedToc = [];
  for (const page of pageTexts) {
    const compact = page.text.replace(/\s/g, '');
    const header = compact.includes('소관부서') && compact.includes('요구자료') && compact.includes('쪽번호');
    const continuation = detectedToc[detectedToc.length - 1] === page.pageNum - 1 && page.printedPage === null;
    if (!header && !continuation) continue;
    const lines = [];
    for (const item of (page.layout || []).filter(it => it.x >= 0.245 && it.x < 0.79).sort((a, b) => b.y - a.y || a.x - b.x)) {
      let line = lines.find(l => Math.abs(l.y - item.y) < 3);
      if (!line) { line = { y: item.y, items: [] }; lines.push(line); }
      line.items.push(item);
    }
    lines.forEach(line => { line.text = line.items.sort((a, b) => a.x - b.x).map(it => it.text).join(' ').trim(); });
    const starts = lines.filter(line => /^\d+\s*\./.test(line.text));
    if (!starts.length) continue;
    detectedToc.push(page.pageNum);
    starts.forEach((line, index) => {
      const match = line.text.match(/^(\d+)\s*\.\s*(.*)/);
      const lower = starts[index + 1]?.y ?? -Infinity;
      const cell = (page.layout || []).filter(it => it.y <= line.y + 5 && it.y > lower + 5);
      const pageNumber = cell.find(it => it.x >= 0.79 && /^\s*\d+\s*$/.test(it.text));
      if (!pageNumber) throw new Error(`목차 ${match[1]}번의 쪽번호를 확인하지 못했습니다.`);
      const rest = lines.filter(l => l.y < line.y - 3 && l.y > lower + 5 && !/^\d+\s*-\s*\d+\s*\./.test(l.text));
      const subStart = lines.find(l => l.y < line.y - 3 && l.y > lower + 5 && /^\d+\s*-\s*\d+\s*\./.test(l.text))?.y ?? -Infinity;
      const title = [match[2], ...rest.filter(l => l.y > subStart).map(l => l.text)].join(' ').replace(/\s+/g, ' ').trim();
      const deptText = cell.filter(it => it.x >= 0.10 && it.x < 0.245).sort((a, b) => b.y - a.y || a.x - b.x).map(it => it.text).join('').replace(/[\s()（）]/g, '');
      const scope = receiptDepartmentInfo(deptText);
      const printed = Number(pageNumber.text.trim());
      rows.push({ id: Number(match[1]), title, team: scope.label, category: scope.label, departments: scope.departments,
        commonToAllDepartments: scope.commonToAllDepartments, officer: '',
        docPage: String(printed), tocPage: page.pageNum, settle: '', explain: '', attach: '', opinion: '' });
    });
  }
  if (!rows.length) throw new Error('설명자료 목차를 찾지 못했습니다. 자료구분과 PDF 양식을 확인해주세요.');
  const declared = pageTexts.reduce((sum, page) => sum + [...page.text.replace(/\s/g, '').matchAll(/(?:공통요구자료|소관요구자료)\((\d+)건\)/g)].reduce((n, match) => n + Number(match[1]), 0), 0);
  if (declared && rows.length !== declared) throw new Error(`목차에 기재된 ${declared}건 중 ${rows.length}건만 읽었습니다. 원본 양식을 확인해주세요.`);
  rows.sort((a, b) => a.id - b.id);
  const { rows: located } = locateQuestionsByContent(rows, { numPages: pageTexts.at(-1).pageNum }, pageTexts, detectedToc, true);
  const missing = located.find(row => !row.startPdfPage);
  if (missing) throw new Error(`목차 ${missing.id}번의 본문 ${missing.tocPrintedPage}쪽을 찾지 못했습니다.`);
  if (new Set(rows.map(r => r.id)).size !== rows.length || located.some((row, i) => i && row.startPdfPage <= located[i - 1].startPdfPage)) {
    throw new Error('수감자료 목차 순서가 맞지 않습니다. 원본을 확인해주세요.');
  }
  return { items: located, tocPages: detectedToc };
}

// ==========================================================================
// 3. AI-BASED PARSER (Multi-Model Resilient Fallback)
// ==========================================================================

async function parseQuestionsWithGemini(pdfDoc, pageTexts, structure, loadingTitle, loadingDesc, missingIds) {
  const candidateModels = [
    "gemini-3.5-flash-lite",
    "gemini-3.5-flash",
    "gemini-flash-latest"
  ];

  // Use the detected TOC, or the opening pages if its location is unknown.
  const targetPageNums = structure.tocPages.length > 0
    ? structure.tocPages
    : [1, 2, 3, 4].filter(p => p <= pdfDoc.numPages);

  let contextText = "";
  for (const p of targetPageNums) {
    contextText += `\n--- [PDF Page ${p}] ---\n` + (pageTexts[p - 1]?.text || "");
  }
  const sourceTitles = missingIds.length ? targetPageNums.map(p => titleKey(pageTexts[p - 1]?.text)) : [];

  const prompt = `당신은 공공기관/교육청 결산 및 행정감사 질의서 분석 전문가입니다.
제공된 텍스트는 PDF 문서의 앞부분(목차 및 관련 페이지) 텍스트입니다.

[중요 파싱 규칙]:
1. id 필드: 전체 질의의 고유 순번 (1부터 시작하는 정수 1, 2, 3...)을 반드시 부여하세요. 카테고리별 번호가 다시 시작해도 id는 중복되면 안 됩니다.
   categoryNumber 필드: 카테고리별 별도 번호가 있으면 본문 【번호】 또는 [번호]와 대응하는 목차의 원래 번호를 정수로 보존하고, 없으면 null로 두세요. 번호 뒤의 다른 요구자료 번호와 혼동하지 마세요.
2. title 필드: 앞에 붙은 순번(1, 2...), 기호(○, -, ■), 의원명(김남국 의원 등), 팀명 등을 모두 제외하고 오직 순수한 '질의 제목 전문'만 넣으세요.
   (예: "초·중·고등학교의 과밀학급 및 과대학교 현황과 대책은?")
3. category 필드: 목차 표 제일 왼쪽 열의 부서명·주제명(세로 병합 셀 포함)을 우선 사용하세요. 왼쪽에 분류가 없으면 팀명으로 그룹화하세요. 현안·공통·요구자료 등의 질의 유형을 부서·주제 대신 사용하지 마세요.
4. team 필드: 해당 팀명을 넣으세요.
5. officer 필드: 구분/의원명(예: "문정복 의원", "김남국 의원", "언론", "현안" 등)이 있으면 넣고 없으면 빈 문자열 ""로 두세요.
6. docPage 필드: 목차 표의 '쪽수' 컬럼에 명시된 시작 쪽수(예: "1", "6", "8", "9", "11" 등 숫자 문자열)를 추출하세요. 쪽수가 없으면 빈 문자열 ""로 두세요.
7. [매우 중요 - 불필요한 태그 추출 금지]:
   문서 목차에 '결산서 쪽수', '설명자료 쪽수' 등의 명시적인 연관 쪽수 헤더/컬럼이 없는 일반 감사 질의서(국정감사 등)의 경우, 없는 참조 쪽수를 억지로 유추하거나 생성하지 마세요.
   settle, explain, attach, opinion 필드는 목차에 해당 컬럼이 명시되어 있을 때만 추출하고, 없으면 반드시 빈 문자열 ""로 설정하세요.
8. 오직 파싱 가능한 순수 JSON 배열만 반환하세요. 마크다운 코드블록은 제외하세요.
${missingIds.length ? `9. 4열 목차의 빠진 항목만 추출하세요. 대상 번호는 ${missingIds.join(', ')}입니다. 1번 규칙 대신 목차의 '순' 열에 인쇄된 번호를 id로 그대로 쓰세요. 원문에서 확인할 수 있는 행만 반환하세요.` : ''}

[반환 JSON 스키마 예시]:
[
  {
    "id": 1,
    "title": "초·중·고등학교의 과밀학급 및 과대학교 현황과 대책은?",
    "category": "학생배치팀",
    "team": "학생배치팀",
    "officer": "문정복 의원",
    "docPage": "1",
    "settle": "",
    "explain": "",
    "attach": "",
    "opinion": ""
  }
]

[문서 텍스트]:
${contextText}
`;

  for (const modelName of candidateModels) {
    try {
      if (loadingTitle) loadingTitle.innerText = `Gemini AI(${modelName})가 목차 분석 중...`;
      if (loadingDesc) loadingDesc.innerText = "질의 문항, 팀별 카테고리, 담당 의원을 정밀 구조화하고 있습니다.";

      const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${geminiApiKey}`;
      const response = await fetch(apiUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.1,
            responseMimeType: "application/json"
          }
        })
      });

      if (response.ok) {
        const data = await response.json();
        let rawReply = data.candidates?.[0]?.content?.parts?.[0]?.text || "";
        rawReply = rawReply.replace(/```json/gi, '').replace(/```/g, '').trim();
        const parsed = JSON.parse(rawReply);
        if (Array.isArray(parsed)) {
          const items = parsed.filter(item => {
            if (typeof item?.title !== 'string' || !item.title.trim()) return false;
            if (!missingIds.length) return true;
            const key = titleKey(item.title);
            return missingIds.includes(Number(item.id)) && key && sourceTitles.some(text => text.includes(key));
          });
          if (items.length) return items;
        }
      } else {
        console.warn(`Model ${modelName} returned status ${response.status}, trying next model...`);
      }
    } catch (err) {
      console.warn(`Model ${modelName} failed:`, err);
    }
  }
  return [];
}

async function sharedToc(bytes, source, version) {
  const [{inspectToc}, {openTocPdf}, {loadTocRules}] = await Promise.all([
    import('/toc-engine/question-parser.mjs'), import('/toc-engine/toc-pdf.mjs'), import('/toc-engine/toc-rules.mjs'),
  ]);
  const active = await loadTocRules({version});
  const task = openTocPdf(new Uint8Array(bytes.slice(0)));
  try {
    return await inspectToc(await task.promise, source, active);
  } finally {
    await task.destroy();
  }
}

async function parseUploadedPdf(pdfDoc, fileName, detectType = false, tocRuleVersion) {
  const loadingOverlay = document.getElementById('ai-loading-overlay');
  const loadingTitle = document.getElementById('ai-loading-title');
  const loadingDesc = document.getElementById('ai-loading-desc');

  if (loadingOverlay) loadingOverlay.style.display = 'flex';
  if (loadingTitle) loadingTitle.innerText = "PDF 전체 텍스트 및 구조 분석 중...";
  if (loadingDesc) loadingDesc.innerText = "문서의 표지, 목차, 질문 목록 및 본문 쪽수를 정밀 스캔하고 있습니다.";

  currentTocReview = null;
  try {
    const source = detectType ? 'auto' : currentDocumentType === 'receipt' ? 'receipt' : 'questions';
    const result = await sharedToc(currentPdfBytes, source, tocRuleVersion);
    if (tocRuleVersion || !geminiApiKey || !result.missingIds?.length) {
      currentDocumentType = result.kind === 'questions' ? 'questions' : 'receipt';
      currentItems = result.items;
      tocPages = result.tocPages.length ? result.tocPages : currentDocumentType === 'questions' ? [1] : [];
      pdfToPrintedMap = result.printedPages;
      currentTocReview = {tocCount: result.review?.tocCount ?? result.items.length,
        bodyCount: result.review?.bodyCount ?? result.items.filter(row => row.startPdfPage).length, issues: result.issues};
      if (loadingOverlay) loadingOverlay.style.display = 'none';
      return;
    }
  } catch (error) {
    if (tocRuleVersion) throw error;
    console.warn('공용 목차 분석을 완료하지 못했습니다:', error.message);
  }

  // Older deployments and documents that need the dashboard's existing recovery.

  const pageTexts = await extractAllPagesText(pdfDoc, detectType);
  if (detectType) {
    const hasReceiptTable = pageTexts.some(({ text }) => {
      const compact = text.replace(/\s/g, '');
      return compact.includes('소관부서') && compact.includes('요구자료') && compact.includes('쪽번호');
    });
    const hasBudgetToc = pageTexts.some(({ text }) =>
      /목\s*차\s*□[^□]+?(?:[·ㆍ∙.…]\s*){3,}\d+/.test(text) ||
      (/CONTENTS/i.test(text.replace(/\s/g, '')) && /목\s*차/.test(text) && /(?:세입|세출)\s*예산/.test(text)));
    currentDocumentType = hasReceiptTable || hasBudgetToc ? 'receipt' : 'questions';
  }
  if (currentDocumentType === 'receipt') {
    const parsed = parseBudgetExplanationToc(pageTexts) || parseReceiptToc(pageTexts);
    currentItems = parsed.items;
    tocPages = parsed.tocPages;
    if (loadingOverlay) loadingOverlay.style.display = 'none';
    return;
  }

  // 2. Analyze Document Structure (Cover & TOC detection)
  const structure = analyzeDocumentStructure(pageTexts);
  tocPages = structure.tocPages;

  const local = parseQuestionToc(pageTexts, structure);
  let rawParsedItems = local.items;
  if (geminiApiKey && (!rawParsedItems.length || local.missingIds.length)) {
    const aiItems = await parseQuestionsWithGemini(pdfDoc, pageTexts, structure, loadingTitle, loadingDesc, local.missingIds);
    if (!rawParsedItems.length) {
      rawParsedItems = aiItems;
      console.log(`Gemini recovered ${aiItems.length} TOC entries.`);
    } else {
      const recovered = new Map();
      for (const item of aiItems) {
        const id = Number(item.id);
        if (!recovered.has(id)) recovered.set(id, { ...item, id });
      }
      rawParsedItems = [...rawParsedItems, ...recovered.values()].sort((a, b) => a.id - b.id);
      console.log(`Gemini recovered ${recovered.size} of ${local.missingIds.length} missing TOC entries.`);
    }
  }

  // 5. Ultimate Fallback (If no questions could be parsed from TOC or body)
  if (!rawParsedItems || rawParsedItems.length === 0) {
    // Create minimal question items based on pages
    for (let p = 1; p <= pdfDoc.numPages; p++) {
      rawParsedItems.push({
        id: p,
        team: "",
        category: "문서 내용",
        officer: "",
        title: `${p}쪽 내용`,
        docPage: `${p}`,
        [physicalPage]: p,
        endPdfPage: p,
        pageCount: 1,
        settle: "",
        explain: "",
        attach: "",
        opinion: ""
      });
    }
  }

  // 5-1. Normalize and guarantee item.id as valid integers and clean fields
  if (Array.isArray(rawParsedItems)) {
    rawParsedItems = rawParsedItems.map((item, idx) => {
      const rawId = item.id !== undefined ? item.id : (item.no || item.num || item.order);
      const parsedId = parseInt(rawId, 10);
      const validId = (!isNaN(parsedId) && parsedId > 0) ? parsedId : (idx + 1);

      return {
        [tocRowTitle]: item[tocRowTitle],
        id: validId,
        tocNumber: item.tocNumber,
        categoryNumber: Number(item.categoryNumber) || null,
        team: (item.team || item.department || "").trim(),
        category: (item.category || item.team || "일반").trim(),
        officer: (item.officer || item.author || "").trim(),
        title: (item.title || "").trim(),
        docPage: (item.docPage ? String(item.docPage).trim() : ""),
        appendix: item.appendix === true, tocPage: item.tocPage, pageOnly: item[physicalPage],
        settle: (item.settle ? String(item.settle).trim() : ""),
        explain: (item.explain ? String(item.explain).trim() : ""),
        attach: (item.attach ? String(item.attach).trim() : ""),
        opinion: (item.opinion ? String(item.opinion).trim() : "")
      };
    });
  }

  // 6. Content-based Precise Page Location (Matches keywords to actual PDF body pages)
  if (loadingTitle) loadingTitle.innerText = "실제 PDF 본문 페이지 위치 매핑 중...";
  if (loadingDesc) loadingDesc.innerText = "각 문항의 실제 시작 및 끝 페이지를 정밀 매칭하고 있습니다.";

  const { rows, review } = locateQuestionsByContent(rawParsedItems, pdfDoc, pageTexts, structure.tocPages);
  if (local.usedGeneral && local.items.length && pageTexts.some(page => structure.tocPages.includes(page.pageNum) &&
    /[◈□]/.test(page.text) && hasDottedTocRows(page.text))) {
    review.issues.unshift('점선 목차를 일반 방식으로 읽었습니다. 원본의 분류와 문항 순번을 확인해 주세요.');
  }
  currentTocReview = review;
  currentItems = rows;
  if (structure.tocPages.length > 0) {
    tocPages = structure.tocPages;
  } else {
    tocPages = [1];
  }

  if (loadingOverlay) loadingOverlay.style.display = 'none';
}

// ==========================================================================
// 4. SIDEBAR RENDERING (Grid Mode & Title List Mode)
// ==========================================================================

function renderTocReview() {
  const panel = document.getElementById('toc-review');
  if (!panel) return;
  const review = window.MeetingFiles?.isAdmin?.() ? currentTocReview : null;
  panel.hidden = !review?.issues.length;
  if (panel.hidden) {
    panel.open = false;
    return;
  }
  document.getElementById('toc-review-summary').textContent = `목차 점검 ${review.issues.length}건`;
  document.getElementById('toc-review-counts').textContent =
    `목차 ${review.tocCount}개 · 표시가 있는 본문 제목 ${review.bodyCount}개`;
  const list = document.getElementById('toc-review-issues');
  list.replaceChildren(...review.issues.map(issue => {
    const entry = document.createElement('li');
    entry.textContent = issue;
    return entry;
  }));
}

function renderQuestionList() {
  const listEl = document.getElementById('q-list');
  const sidebar = document.getElementById('sidebar');
  if (!listEl) return;
  renderTocReview();
  syncSidebarControls();
  listEl.innerHTML = '';

  if (!currentPdfDoc) {
    listEl.innerHTML = `
      <div style="padding: 24px 12px; text-align: center; color: #94a3b8; font-size: 0.82rem; line-height: 1.5;">
        <i class="fa-solid fa-file-arrow-up" style="font-size: 1.8rem; margin-bottom: 8px; color: #cbd5e1; display: block;"></i>
        PDF 문서를 열면<br>새 파일의 목차가 표시됩니다.
      </div>
    `;
    return;
  }

  if (!currentItems || currentItems.length === 0) {
    listEl.innerHTML = `
      <div style="padding: 30px; text-align: center; color: #94a3b8; font-size: 0.88rem;">
        질의 데이터가 없습니다.
      </div>
    `;
    return;
  }

  // Number order uses one ungrouped list without changing document navigation.
  const categoryOrder = [];
  const groups = Object.create(null);
  const orderedItems = getSidebarItems();
  const grouped = currentDocumentType !== 'receipt' && currentListOrder === 'category';
  orderedItems.forEach(item => {
    const cat = grouped ? (item.category || "일반") : '';
    if (!groups[cat]) {
      groups[cat] = [];
      categoryOrder.push(cat);
    }
    groups[cat].push(item);
  });
  if (!orderedItems.length) {
    listEl.textContent = '선택한 부서에 해당하는 자료가 없습니다.';
    return;
  }

  // Apply CSS class based on active list view mode
  if (currentListViewMode === 'list') {
    listEl.classList.add('mode-title-list');
    if (sidebar) sidebar.classList.add('mode-title-list');
  } else {
    listEl.classList.remove('mode-title-list');
    if (sidebar) sidebar.classList.remove('mode-title-list');
  }

  categoryOrder.forEach(catName => {
    const items = groups[catName];
    if (!items || items.length === 0) return;

    const groupEl = document.createElement('div');
    groupEl.className = 'cat-group';

    if (grouped) {
      const headerEl = document.createElement('div');
      headerEl.className = 'cat-header';
      const titleEl = document.createElement('span');
      titleEl.className = 'cat-title';
      titleEl.textContent = catName;
      headerEl.appendChild(titleEl);
      groupEl.appendChild(headerEl);
    }

    if (currentListViewMode === 'grid') {
      // 1) GRID MODE: Number buttons
      const gridEl = document.createElement('div');
      gridEl.className = 'cat-btn-grid';

      items.forEach((item, idx) => {
        const id = Number(item.id) || (idx + 1);
        const btn = document.createElement('button');
        const isActive = (currentViewMode === 'question' && selectedQuestionId === id);
        btn.className = `btn-q-num ${isActive ? 'active' : ''}`;
        btn.innerText = sidebarButtonLabel(item);
        const officerStr = item.officer ? `\n담당: ${item.officer}` : '';
        const pageStr = item.locationBasis === 'unresolved' ? '위치 확인 필요' : item.docPage ? `문서 ${item.docPage}쪽` : `PDF ${item.startPdfPage}p`;
        const labelCategory = grouped ? catName : item.tocNumber ? item.category : '';
        const tooltipStr = `[${labelCategory ? labelCategory + ' ' : ''}문항 ${sidebarButtonLabel(item)}] ${pageStr} ${item.title}${officerStr}`;
        btn.title = tooltipStr;

        btn.addEventListener('click', () => {
          openQuestion(id);
          closeMobileSidebar();
        });

        gridEl.appendChild(btn);
      });

      groupEl.appendChild(gridEl);
    } else {
      // 2) TITLE LIST MODE: Vertical Detailed Title Cards
      items.forEach((item, idx) => {
        const id = Number(item.id) || (idx + 1);
        const itemEl = document.createElement('div');
        const isActive = (currentViewMode === 'question' && selectedQuestionId === id);
        itemEl.className = `q-title-item ${isActive ? 'active' : ''}`;
        itemEl.id = `sidebar-item-${id}`;

        // Only include reference tags if actual page numbers exist
        const refParts = [];
        if (item.settle && item.settle.trim() && /\d/.test(item.settle)) refParts.push(`결산 ${item.settle.trim()}`);
        if (item.explain && item.explain.trim() && /\d/.test(item.explain)) refParts.push(`설명 ${item.explain.trim()}`);
        if (item.attach && item.attach.trim() && /\d/.test(item.attach)) refParts.push(`첨부 ${item.attach.trim()}`);
        if (item.opinion && item.opinion.trim() && /\d/.test(item.opinion)) refParts.push(`의견 ${item.opinion.trim()}`);

        const refsHtml = refParts.length > 0
          ? `<div class="q-title-refs">${refParts.map(r => `<span class="q-title-ref-tag">${r}</span>`).join('')}</div>`
          : '';

        const pageLabel = item.locationBasis === 'unresolved' ? '위치 확인 필요' : item.docPage ? `문서 ${item.docPage}쪽` : `PDF ${item.startPdfPage}p`;

        itemEl.innerHTML = `
          <div class="q-title-top-row">
            <span class="q-title-badge">${sidebarButtonLabel(item)}</span>
            <span class="q-title-page-hint">${pageLabel}</span>
          </div>
        `;
        const title = document.createElement('div');
        title.className = 'q-title-text';
        title.textContent = title.title = item.title;
        itemEl.appendChild(title);
        if (refsHtml) itemEl.insertAdjacentHTML('beforeend', refsHtml);

        itemEl.addEventListener('click', () => {
          openQuestion(id);
          closeMobileSidebar();
        });

        groupEl.appendChild(itemEl);
      });
    }

    listEl.appendChild(groupEl);
  });

  // Auto scroll to active item in title list mode
  if (currentListViewMode === 'list' && selectedQuestionId) {
    setTimeout(() => {
      const activeEl = document.getElementById(`sidebar-item-${selectedQuestionId}`);
      if (activeEl) {
        activeEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    }, 50);
  }
}

function syncSidebarControls() {
  const receipt = currentDocumentType === 'receipt';
  const filter = document.getElementById('receipt-department-filter');
  const select = document.getElementById('receipt-department');
  if (filter) filter.hidden = !receipt;
  if (receipt && select) {
    const names = [...new Set(currentItems.flatMap(item => item.departments || []))].sort((a, b) => a.localeCompare(b, 'ko'));
    if (currentDepartment && !names.includes(currentDepartment)) currentDepartment = '';
    const signature = JSON.stringify(names);
    if (select.dataset.departments !== signature) {
      select.innerHTML = '';
      for (const name of ['', ...names]) {
        const option = document.createElement('option');
        option.value = name;
        option.textContent = name || '전체 부서';
        select.appendChild(option);
      }
      select.dataset.departments = signature;
    }
    select.value = currentDepartment;
    select.onchange = () => { currentDepartment = select.value; renderQuestionList(); };
    const count = document.getElementById('receipt-filter-count');
    if (count) {
      const common = currentItems.some(item => item.commonToAllDepartments);
      count.textContent = `${getSidebarItems().length}건${common ? ' · 본청 공통 포함' : ''}`;
    }
  }
  const label = document.getElementById('grid-button-label');
  if (label) label.textContent = receipt ? '쪽번호 버튼' : '번호 버튼';
  const grid = document.getElementById('tab-btn-grid');
  if (grid) grid.title = receipt ? '문서 시작 쪽번호로 자료 선택' : '번호 버튼 모드';
  const category = document.getElementById('btn-order-category');
  if (category) category.hidden = receipt;
  const number = document.getElementById('btn-order-number');
  if (number) {
    number.textContent = receipt ? '페이지순' : '번호순';
    number.title = receipt ? '문서 시작 쪽번호 오름차순' : '전체 문항을 번호 오름차순으로 보기';
    number.disabled = receipt;
  }
  for (const [button, active] of [[category, !receipt && currentListOrder === 'category'], [number, receipt || currentListOrder === 'number']]) {
    if (button) { button.classList.toggle('active', active); button.setAttribute('aria-pressed', String(active)); }
  }
}

function setupSidebarTabs() {
  const btnGrid = document.getElementById('tab-btn-grid');
  const btnList = document.getElementById('tab-btn-list');
  const orderButtons = [
    [document.getElementById('btn-order-category'), 'category'],
    [document.getElementById('btn-order-number'), 'number']
  ];
  orderButtons.forEach(([button, order]) => {
    if (!button) return;
    button.onclick = () => {
      if (currentDocumentType === 'receipt') return;
      if (currentListOrder === order) return;
      currentListOrder = order;
      orderButtons.forEach(([candidate, value]) => {
        if (!candidate) return;
        candidate.classList.toggle('active', value === order);
        candidate.setAttribute('aria-pressed', String(value === order));
      });
      renderQuestionList();
      const selected = currentItems.find(item => Number(item.id) === Number(selectedQuestionId));
      const pill = document.getElementById('badge-q-num-pill');
      if (selected && pill && currentViewMode === 'question') pill.innerText = `${sidebarButtonLabel(selected)}`;
    };
  });

  if (btnGrid && btnList) {
    btnGrid.onclick = () => {
      if (currentListViewMode === 'grid') return;
      currentListViewMode = 'grid';
      btnGrid.classList.add('active');
      btnList.classList.remove('active');
      renderQuestionList();
    };

    btnList.onclick = () => {
      if (currentListViewMode === 'list') return;
      currentListViewMode = 'list';
      btnList.classList.add('active');
      btnGrid.classList.remove('active');
      renderQuestionList();
    };
  }
}

// ==========================================================================
// 5. CORE VIEWER & RENDERING ENGINE
// ==========================================================================

async function calcFitScale(samplePdfPageNum) {
  const viewportContainer = document.getElementById('pdf-viewport');
  if (!viewportContainer || !currentPdfDoc) return 1.15;
  try {
    const pageNum = Math.max(1, Math.min(samplePdfPageNum, currentPdfDoc.numPages));
    const page = await currentPdfDoc.getPage(pageNum);
    const unscaledViewport = page.getViewport({ scale: 1.0 });

    const cropLeftPx = unscaledViewport.width * CROP_LEFT;
    const cropRightPx = unscaledViewport.width * CROP_RIGHT;
    const croppedWidth = unscaledViewport.width - cropLeftPx - cropRightPx;

    const isMobile = window.innerWidth <= 640;
    const paddingDeduction = isMobile ? 6 : 24;
    const availableWidth = viewportContainer.clientWidth - paddingDeduction;

    if (availableWidth <= 100 || croppedWidth <= 0) return 1.15;
    const pageWidth = twoPageView ? (availableWidth - 8) / 2 : availableWidth;
    return Math.max(twoPageView ? 0.05 : 0.6, Math.min(3.0, pageWidth / croppedWidth));
  } catch (err) {
    console.error("Error calculating fit scale:", err);
    return 1.15;
  }
}

async function renderQuestionAnswerPage(pageNum, q, container) {
  const card = document.createElement('div');
  card.className = 'pdf-page-card';
  card.id = `q-page-${pageNum}`;

  const tag = document.createElement('div');
  tag.className = 'page-indicator-tag';
  const qNumber = q.tocNumber || Number(q.id) || 1;
  const relPage = (pageNum - q.startPdfPage) + 1;
  const pageCount = q.pageCount || 1;
  const printedPageNum = pdfToPrintedMap[pageNum] || pageNum;
  tag.innerText = q.endPdfPage === null ? `문항 ${qNumber} · PDF ${pageNum}쪽 · 끝 쪽 확인 필요` : `문항 ${qNumber} (${relPage}/${pageCount} 쪽) - 문서 ${printedPageNum}쪽 (PDF ${pageNum}p)`;
  card.appendChild(tag);

  const canvas = document.createElement('canvas');
  card.appendChild(canvas);
  container.appendChild(card);

  const page = await currentPdfDoc.getPage(pageNum);
  const unscaledViewport = page.getViewport({ scale: 1.0 });

  const cropLeftPx = unscaledViewport.width * CROP_LEFT;
  const cropRightPx = unscaledViewport.width * CROP_RIGHT;
  const cropTopPx = unscaledViewport.height * CROP_TOP;
  const cropBottomPx = unscaledViewport.height * CROP_BOTTOM;

  const croppedWidth = unscaledViewport.width - cropLeftPx - cropRightPx;
  const croppedHeight = unscaledViewport.height - cropTopPx - cropBottomPx;

  const finalWidth = Math.floor(croppedWidth * currentScale);
  const finalHeight = Math.floor(croppedHeight * currentScale);

  const viewport = page.getViewport({
    scale: currentScale,
    offsetX: -cropLeftPx * currentScale,
    offsetY: -cropTopPx * currentScale
  });
  const ctx = canvas.getContext('2d');

  canvas.width = finalWidth;
  canvas.height = finalHeight;
  card.style.width = finalWidth + 'px';
  card.style.height = finalHeight + 'px';

  await page.render({ canvasContext: ctx, viewport: viewport }).promise;
}

async function renderCurrentView(autoFit = true) {
  const viewportContainer = document.getElementById('pdf-viewport');
  if (!viewportContainer || !currentPdfDoc || !currentQuestion) return;
  const revision = ++viewRenderRevision;

  currentViewMode = 'question';
  const q = currentQuestion;
  const qId = Number(q.id) || 1;
  selectedQuestionId = qId;

  renderQuestionList();

  if (q.locationBasis === 'unresolved') {
    viewportContainer.textContent = '본문 위치 확인 필요';
    const title = document.getElementById('current-mode-title');
    const pill = document.getElementById('badge-q-num-pill');
    const badge = document.getElementById('current-view-mode-badge');
    if (title) title.textContent = q.title;
    if (pill) {
      pill.textContent = sidebarButtonLabel(q);
      pill.classList.remove('badge-toc-mode');
    }
    if (badge) badge.title = `${q.title} · 본문 위치 확인 필요`;
    return;
  }
  if (autoFit && zoomMode === 'fit') {
    const scale = await calcFitScale(q.startPdfPage);
    if (revision !== viewRenderRevision) return;
    currentScale = scale;
  }
  const zoomLevelEl = document.getElementById('zoom-level');
  if (zoomLevelEl) zoomLevelEl.innerText = Math.round(currentScale * 100) + '%';

  // Update Question Number Pill Badge
  const qNumPill = document.getElementById('badge-q-num-pill');
  if (qNumPill) {
    qNumPill.innerText = `${sidebarButtonLabel(q)}`;
    qNumPill.classList.remove('badge-toc-mode');
  }

  const badgeTitle = document.getElementById('current-mode-title');
  const refParts = [];
  if (q.settle && q.settle.trim() && /\d/.test(q.settle)) refParts.push(`결산서 ${q.settle.trim()}`);
  if (q.explain && q.explain.trim() && /\d/.test(q.explain)) refParts.push(`설명자료 ${q.explain.trim()}`);
  if (q.attach && q.attach.trim() && /\d/.test(q.attach)) refParts.push(`첨부 ${q.attach.trim()}`);
  if (q.opinion && q.opinion.trim() && /\d/.test(q.opinion)) refParts.push(`의견서 ${q.opinion.trim()}`);

  // Only show badge-refs if there are actual valid reference pages!
  const refsHtml = refParts.length > 0
    ? `<span class="badge-refs">${refParts.join(' · ')}</span>`
    : '';

  if (badgeTitle) {
    badgeTitle.innerHTML = `
      <span class="badge-q-title">${q.title}</span>
      ${refsHtml}
    `;
  }
  const modeBadge = document.getElementById('current-view-mode-badge');
  if (modeBadge) {
    const pageLabelStr = q.endPdfPage === null ? q.physicalPageLabel : q.docPage ? `문서 ${q.docPage}쪽 (PDF ${q.startPdfPage}~${q.endPdfPage}p)` : `PDF ${q.startPdfPage}p`;
    const refText = refParts.length > 0 ? ` (${refParts.join(' · ')})` : '';
    modeBadge.title = `[문항 ${qId}] ${pageLabelStr} ${q.title}${refText}`;
  }

  viewportContainer.innerHTML = '';
  viewportContainer.scrollTop = 0;

  for (let p = q.startPdfPage; p <= (q.endPdfPage ?? q.startPdfPage); p++) {
    if (revision !== viewRenderRevision) return;
    await renderQuestionAnswerPage(p, q, viewportContainer);
  }
}

// ==========================================================================
// 6. CONTINUOUS TOC VIEWER (Full Multi-page Vertical Scroll)
// ==========================================================================

async function renderTocPage(pageNum, currentIdx, totalPages, container) {
  const card = document.createElement('div');
  card.className = 'pdf-page-card toc-card';
  card.id = `toc-page-${pageNum}`;

  const tag = document.createElement('div');
  tag.className = 'page-indicator-tag';
  tag.innerText = `전체 목차 (${currentIdx}/${totalPages}) - PDF ${pageNum}쪽`;
  card.appendChild(tag);

  const canvas = document.createElement('canvas');
  card.appendChild(canvas);
  container.appendChild(card);

  const page = await currentPdfDoc.getPage(pageNum);
  const unscaledViewport = page.getViewport({ scale: 1.0 });

  const cropLeftPx = unscaledViewport.width * CROP_LEFT;
  const cropRightPx = unscaledViewport.width * CROP_RIGHT;
  const cropTopPx = unscaledViewport.height * CROP_TOP;
  const cropBottomPx = unscaledViewport.height * CROP_BOTTOM;

  const croppedWidth = unscaledViewport.width - cropLeftPx - cropRightPx;
  const croppedHeight = unscaledViewport.height - cropTopPx - cropBottomPx;

  const finalWidth = Math.floor(croppedWidth * currentScale);
  const finalHeight = Math.floor(croppedHeight * currentScale);

  const viewport = page.getViewport({
    scale: currentScale,
    offsetX: -cropLeftPx * currentScale,
    offsetY: -cropTopPx * currentScale
  });
  const ctx = canvas.getContext('2d');

  canvas.width = finalWidth;
  canvas.height = finalHeight;
  card.style.width = finalWidth + 'px';
  card.style.height = finalHeight + 'px';

  await page.render({ canvasContext: ctx, viewport: viewport }).promise;
}

async function openTocView(autoFit = true, broadcast = true) {
  if (broadcast && window.MeetingFiles?.canNavigate && !window.MeetingFiles.canNavigate()) return;
  if (!currentPdfDoc) {
    alert("먼저 PDF 문서를 열어주세요.");
    return;
  }

  if (!tocPages || tocPages.length === 0) {
    alert("이 문서에는 별도의 목차 페이지가 감지되지 않았습니다.\n첫 번째 문항으로 이동합니다.");
    if (currentItems.length > 0) await openQuestion(currentItems[0].id, true, broadcast);
    return;
  }

  currentViewMode = 'toc';
  selectedQuestionId = null;
  const revision = ++viewRenderRevision;
  if (broadcast && autoFit) announceNavigation('toc');

  renderQuestionList();

  // Status Badge in Toolbar
  const qNumPill = document.getElementById('badge-q-num-pill');
  if (qNumPill) {
    qNumPill.innerText = '목차';
    qNumPill.classList.add('badge-toc-mode');
  }

  const badgeTitle = document.getElementById('current-mode-title');
  if (badgeTitle) {
    badgeTitle.innerHTML = `
      <span class="badge-q-title">📑 전체 목차 열람 모드 (세로 연속 스크롤)</span>
      <span class="badge-refs">${tocPages.length}페이지 전체 표시</span>
    `;
  }

  // Calculate Fit Scale using first TOC page
  const firstTocPage = tocPages[0] || 1;
  if (autoFit && zoomMode === 'fit') {
    const scale = await calcFitScale(firstTocPage);
    if (revision !== viewRenderRevision) return;
    currentScale = scale;
  }
  const zoomLevelEl = document.getElementById('zoom-level');
  if (zoomLevelEl) zoomLevelEl.innerText = Math.round(currentScale * 100) + '%';

  const viewportContainer = document.getElementById('pdf-viewport');
  if (!viewportContainer) return;
  viewportContainer.innerHTML = '';
  viewportContainer.scrollTop = 0;

  // Render all TOC pages continuously
  for (let i = 0; i < tocPages.length; i++) {
    if (revision !== viewRenderRevision) return;
    const pageNum = tocPages[i];
    await renderTocPage(pageNum, i + 1, tocPages.length, viewportContainer);
  }
}

async function openQuestion(questionId, autoFit = true, broadcast = true) {
  if (broadcast && window.MeetingFiles?.canNavigate && !window.MeetingFiles.canNavigate()) return;
  const targetId = Number(questionId);
  const q = currentItems.find(i => Number(i.id) === targetId);
  if (!q) return;

  currentQuestion = q;
  if (broadcast && q.locationBasis !== 'unresolved') announceNavigation('question', targetId);
  await renderCurrentView(autoFit);
}

function toggleTwoPageView() {
  twoPageView = !twoPageView;
  document.getElementById('btn-two-page').setAttribute('aria-pressed', String(twoPageView));
  document.getElementById('pdf-viewport').classList.toggle('two-page', twoPageView);
  if (twoPageView) {
    singlePageZoom = { mode: zoomMode, scale: currentScale };
    zoomMode = 'fit';
  } else {
    zoomMode = singlePageZoom.mode;
    currentScale = singlePageZoom.scale;
  }
  if (!currentPdfDoc) return;
  return currentViewMode === 'toc' ? openTocView(true, false) : renderCurrentView(true);
}

function applyZoom(newScale) {
  zoomMode = 'manual';
  currentScale = Math.max(twoPageView ? 0.05 : 0.6, Math.min(2.5, newScale));
  if (currentViewMode === 'toc') {
    openTocView(false, false);
  } else {
    renderCurrentView(false);
  }
}

// ==========================================================================
// 7. PDF FILE LOADING & DYNAMIC REFRESH PIPELINE
// ==========================================================================

async function loadPdfBuffer(buffer, fileName, hosted = false, documentType = 'auto', tocRuleVersion) {
  const task = pdfLoadQueue.catch(() => {}).then(() => loadPdfBufferNow(buffer, fileName, hosted, documentType, tocRuleVersion));
  pdfLoadQueue = task;
  return task;
}

async function loadPdfBufferNow(buffer, fileName, hosted = false, documentType = 'auto', tocRuleVersion) {
  if (!buffer || buffer.byteLength === 0) {
    alert("선택한 파일이 비어있습니다.");
    return;
  }

  currentPdfBytes = buffer.slice(0);
  ++viewRenderRevision;
  currentDocumentType = documentType === 'receipt' ? 'receipt' : 'questions';
  currentDepartment = '';
  currentListOrder = 'category';
  meetingDocument = { ready: false, hosted, id: null, documentType: currentDocumentType };
  currentPdfFileName = fileName || "결산예상질의_답변서.pdf";

  // Reset items to ensure fresh parse for uploaded file
  currentItems = [];
  currentTocReview = null;
  renderTocReview();
  selectedQuestionId = null;
  currentQuestion = null;

  try {
    if (window.DashboardHash || window.crypto?.subtle) {
      const hash = await (window.DashboardHash ? window.DashboardHash.digest(currentPdfBytes) : window.crypto.subtle.digest('SHA-256', currentPdfBytes));
      meetingDocument.id = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
    }
    const uint8 = new Uint8Array(buffer);
    const loadingTask = pdfjsLib.getDocument({ data: uint8 });
    currentPdfDoc = await loadingTask.promise;

    // Dynamic Adaptive Parsing for Uploaded PDF
    await parseUploadedPdf(currentPdfDoc, fileName, documentType === 'auto', tocRuleVersion);
    meetingDocument.documentType = currentDocumentType;

    // Initial Start: Open Question 1 or TOC
    if (currentItems.length > 0) {
      currentQuestion = currentItems.find(item => item.startPdfPage) || currentItems[0];
      selectedQuestionId = currentQuestion.id;
      renderQuestionList();
      await openQuestion(selectedQuestionId, true, false);
    } else {
      renderQuestionList();
      await openTocView(true, false);
    }
    meetingDocument.ready = true;
    const uploadOverlay = document.getElementById('upload-overlay');
    if (uploadOverlay) uploadOverlay.style.display = 'none';
    window.dispatchEvent(new CustomEvent('dashboard-document-ready'));
    return true;
  } catch (err) {
    console.error("Error loading PDF:", err);
    const loadingOverlay = document.getElementById('ai-loading-overlay');
    if (loadingOverlay) loadingOverlay.style.display = 'none';
    alert("PDF 파일을 불러오는 중 오류가 발생했습니다: " + (err && err.message ? err.message : err));
    return false;
  }
}

function processPdfFile(file) {
  if (!file) return;

  const fileName = file.name || '';
  const fileType = file.type || '';
  const isPdf = fileName.toLowerCase().endsWith('.pdf') || fileType.toLowerCase().includes('pdf');

  if (!isPdf) {
    alert("PDF 형식의 파일(.pdf)만 열 수 있습니다.\nHWP/HWPX 파일은 PDF로 변환 후 열어주세요.");
    return;
  }

  if (window.MeetingFiles?.startWithFile(file)) return;
  if (window.MeetingFiles?.isAdmin()) {
    window.MeetingFiles.share(file).catch(() => {});
    return;
  }

  const reader = new FileReader();
  reader.onload = (ev) => {
    if (ev.target && ev.target.result) {
      loadPdfBuffer(ev.target.result, file.name);
    }
  };
  reader.onerror = (err) => {
    console.error("FileReader error:", err);
    alert("파일을 읽는 도중 오류가 발생했습니다.");
  };
  reader.readAsArrayBuffer(file);
}

// ==========================================================================
// 8. DRAG & DROP PIPELINE (Unified Window & Dropzone)
// ==========================================================================

function resetDragVisuals() {
  windowDragCounter = 0;
  const dropZone = document.getElementById('drop-zone');
  const uploadOverlay = document.getElementById('upload-overlay');
  const globalDragOverlay = document.getElementById('window-drag-overlay');
  if (dropZone) dropZone.classList.remove('dragover');
  if (uploadOverlay) uploadOverlay.classList.remove('dragover');
  if (globalDragOverlay) globalDragOverlay.classList.remove('active');
}

function handleDroppedFiles(dataTransfer) {
  if (!dataTransfer) return;
  let file = null;
  if (dataTransfer.files && dataTransfer.files.length > 0) {
    file = dataTransfer.files[0];
  } else if (dataTransfer.items && dataTransfer.items.length > 0) {
    for (let i = 0; i < dataTransfer.items.length; i++) {
      const item = dataTransfer.items[i];
      if (item.kind === 'file') {
        file = item.getAsFile();
        if (file) break;
      }
    }
  }

  if (file) {
    processPdfFile(file);
  } else {
    console.warn("No file detected in dropped dataTransfer");
  }
}

// Window Drag & Drop Listeners
window.addEventListener('dragenter', (e) => {
  e.preventDefault();
  if (document.getElementById('meeting-compose-dialog')?.open) { resetDragVisuals(); return; }
  windowDragCounter++;

  const uploadOverlay = document.getElementById('upload-overlay');
  const dropZone = document.getElementById('drop-zone');
  const globalDragOverlay = document.getElementById('window-drag-overlay');
  const isOverlayActive = uploadOverlay && uploadOverlay.style.display !== 'none';

  if (isOverlayActive) {
    if (dropZone) dropZone.classList.add('dragover');
    if (uploadOverlay) uploadOverlay.classList.add('dragover');
  } else {
    if (globalDragOverlay) globalDragOverlay.classList.add('active');
  }
}, false);

window.addEventListener('dragover', (e) => {
  e.preventDefault();
  if (e.dataTransfer) {
    e.dataTransfer.dropEffect = 'copy';
  }
}, false);

window.addEventListener('dragleave', (e) => {
  e.preventDefault();
  windowDragCounter--;
  if (windowDragCounter <= 0) {
    resetDragVisuals();
  }
}, false);

window.addEventListener('drop', (e) => {
  e.preventDefault();
  resetDragVisuals();
  if (document.getElementById('meeting-compose-dialog')?.open) return;
  handleDroppedFiles(e.dataTransfer);
}, false);

// ==========================================================================
// 9. INITIALIZATION & EVENT BINDINGS
// ==========================================================================

document.addEventListener('DOMContentLoaded', () => {
  // 1. Initialize API Key from .env or localStorage
  initApiKey();
  setupApiKeyModal();
  setupSidebarTabs();

  // 2. Setup Sidebar Resizers
  setupSidebarResizer(document.getElementById('sidebar-resizer'));
  setupSidebarResizer(document.getElementById('mobile-sidebar-resizer'), true);

  // 3. Zoom Controls
  const btnZoomIn = document.getElementById('btn-zoom-in');
  const btnZoomOut = document.getElementById('btn-zoom-out');
  const btnZoomFit = document.getElementById('btn-zoom-fit');
  document.getElementById('btn-two-page').onclick = toggleTwoPageView;

  if (btnZoomIn) {
    btnZoomIn.onclick = () => applyZoom(currentScale + 0.15);
  }
  if (btnZoomOut) {
    btnZoomOut.onclick = () => applyZoom(currentScale - 0.15);
  }
  if (btnZoomFit) {
    btnZoomFit.onclick = () => {
      zoomMode = 'fit';
      if (currentViewMode === 'toc') {
        openTocView(true, false);
      } else {
        renderCurrentView(true);
      }
    };
  }

  // 5. Fullscreen Toggle
  const btnFullscreen = document.getElementById('btn-fullscreen');
  if (btnFullscreen) {
    btnFullscreen.onclick = () => {
      if (!document.fullscreenElement && !document.webkitFullscreenElement) {
        const docEl = document.documentElement;
        if (docEl.requestFullscreen) docEl.requestFullscreen().catch(() => {});
        else if (docEl.webkitRequestFullscreen) docEl.webkitRequestFullscreen();
      } else {
        if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
        else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
      }
    };

    const updateFullscreenIcon = () => {
      const isFull = !!(document.fullscreenElement || document.webkitFullscreenElement);
      const icon = btnFullscreen.querySelector('i');
      if (icon) {
        icon.className = isFull ? 'fa-solid fa-compress' : 'fa-solid fa-expand';
      }
      btnFullscreen.title = isFull ? '전체화면 종료' : '전체화면 모드 (주소창 숨기기)';
    };

    document.addEventListener('fullscreenchange', updateFullscreenIcon);
    document.addEventListener('webkitfullscreenchange', updateFullscreenIcon);
  }

  // 6. File Selection Inputs
  const fileInput = document.getElementById('file-input');
  if (fileInput) {
    fileInput.addEventListener('change', (e) => {
      if (e.target.files && e.target.files.length > 0) {
        processPdfFile(e.target.files[0]);
      }
      fileInput.value = '';
    });
  }

  const btnSelectFile = document.getElementById('btn-select-file');
  if (btnSelectFile && fileInput) {
    btnSelectFile.onclick = () => fileInput.click();
  }

  const btnSelectDrop = document.getElementById('btn-select-drop');
  if (btnSelectDrop && fileInput) {
    btnSelectDrop.onclick = (e) => {
      e.stopPropagation();
      fileInput.click();
    };
  }

  // Drop Zone Listeners
  const dropZone = document.getElementById('drop-zone');
  if (dropZone) {
    dropZone.addEventListener('dragenter', (e) => {
      e.preventDefault();
      dropZone.classList.add('dragover');
    }, false);

    dropZone.addEventListener('dragover', (e) => {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      dropZone.classList.add('dragover');
    }, false);

    dropZone.addEventListener('dragleave', () => {
      dropZone.classList.remove('dragover');
    }, false);

    dropZone.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation();
      resetDragVisuals();
      handleDroppedFiles(e.dataTransfer);
    }, false);

    dropZone.addEventListener('click', () => {
      if (fileInput) fileInput.click();
    });
  }

  // Upload Overlay Listeners
  const uploadOverlay = document.getElementById('upload-overlay');
  if (uploadOverlay) {
    uploadOverlay.addEventListener('dragenter', (e) => {
      e.preventDefault();
      uploadOverlay.classList.add('dragover');
    }, false);

    uploadOverlay.addEventListener('dragover', (e) => {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      uploadOverlay.classList.add('dragover');
    }, false);

    uploadOverlay.addEventListener('dragleave', () => {
      uploadOverlay.classList.remove('dragover');
    }, false);

    uploadOverlay.addEventListener('drop', (e) => {
      e.preventDefault();
      resetDragVisuals();
      handleDroppedFiles(e.dataTransfer);
    }, false);
  }

  // 7. Window Resize Auto Fit
  let windowResizeTimer;
  window.addEventListener('resize', () => {
    updateSidebarToggle();
    clearTimeout(windowResizeTimer);
    windowResizeTimer = setTimeout(() => {
      if (currentViewMode === 'toc') {
        openTocView(true, false);
      } else {
        renderCurrentView(true);
      }
    }, 120);
  });

  // 8. Mobile Sidebar & Quick Navigation Controls
  setupMobileNavigation();

  // 9. Start without a PDF. Meeting links load their uploaded document through
  // the live-session module; individual use starts with file selection.
  renderQuestionList();
  console.log("대시보드가 초기화 상태로 준비되었습니다. PDF 파일을 선택하거나 회의에 연결해주세요.");
});

async function loadSharedPdf(descriptor) {
  if (!descriptor || !/^[a-f0-9]{64}$/.test(descriptor.id || '')) throw new Error('회의 자료 정보가 올바르지 않습니다.');
  const url = new URL(descriptor.url, window.location.href);
  const endpoint = new URL(window.DASHBOARD_CONFIG?.meetingDocumentEndpoint || '/.netlify/functions/meeting-document', window.location.href);
  if (url.origin !== endpoint.origin || url.pathname !== endpoint.pathname) throw new Error('허용되지 않은 회의 자료 주소입니다.');
  const revision = ++documentLoadRevision;
  const previous = currentPdfBytes ? { bytes: currentPdfBytes.slice(0), name: currentPdfFileName,
    document: { ...meetingDocument }, target: window.DashboardMeeting.getTarget() } : null;
  const overlay = document.getElementById('ai-loading-overlay');
  if (overlay) overlay.style.display = 'flex';
  const title = document.getElementById('ai-loading-title');
  const desc = document.getElementById('ai-loading-desc');
  if (title) title.innerText = '회의 PDF를 불러오는 중...';
  if (desc) desc.innerText = descriptor.name || '회의 자료';
  let loadingStarted = false;
  try {
    const parts = descriptor.parts || 1;
    if (!Number.isSafeInteger(parts) || parts < 1 || parts > 17 || (descriptor.parts && (!Number.isSafeInteger(descriptor.size) || descriptor.size < 1 || descriptor.size > 50000000 || parts !== Math.ceil(descriptor.size / 3000000)))) throw new Error('회의 PDF 크기 정보가 올바르지 않습니다.');
    const chunks = [];
    let total = 0;
    for (let part = 0; part < parts; part++) {
      if (revision !== documentLoadRevision) throw new Error('다른 자료를 불러오는 중입니다.');
      if (descriptor.parts) url.searchParams.set('part', part);
      if (desc) desc.innerText = `${descriptor.name || '회의 자료'} · 다운로드 ${part + 1}/${parts}`;
      const response = await fetch(url, { cache: 'default', signal: AbortSignal.timeout(60000) });
      if (!response.ok) throw new Error('회의 PDF를 다운로드하지 못했습니다. 다시 연결해주세요.');
      const chunk = new Uint8Array(await response.arrayBuffer());
      if (chunk.byteLength > 4500000 || (descriptor.parts && chunk.byteLength !== Math.min(3000000, descriptor.size - total))) throw new Error('회의 PDF 조각 크기가 올바르지 않습니다.');
      total += chunk.byteLength;
      chunks.push(chunk);
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.length; }
    const bytes = merged.buffer;
    const hash = await (window.DashboardHash ? window.DashboardHash.digest(bytes) : window.crypto.subtle.digest('SHA-256', bytes));
    const id = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
    if (id !== descriptor.id) throw new Error('회의 PDF 검증에 실패했습니다. 관리자가 자료를 다시 전송해주세요.');
    if (revision !== documentLoadRevision) throw new Error('다른 자료를 불러오는 중입니다. 다시 시도해주세요.');
    loadingStarted = true;
    if (!await loadPdfBuffer(bytes, descriptor.name, true, descriptor.documentType, descriptor.tocRuleVersion)) throw new Error('회의 PDF를 분석하지 못했습니다.');
    meetingDocument.shared = descriptor;
  } catch (error) {
    if (loadingStarted && previous?.document.ready && revision === documentLoadRevision) {
      await loadPdfBuffer(previous.bytes, previous.name, previous.document.hosted, previous.document.documentType, previous.document.shared?.tocRuleVersion);
      meetingDocument = previous.document;
      if (previous.target.mode === 'question') await openQuestion(previous.target.questionId, true, false);
      else await openTocView(true, false);
    }
    throw error;
  } finally {
    if (overlay) overlay.style.display = 'none';
  }
}

function setupSidebarResizer(handle, mobile = false) {
  const sidebar = document.getElementById('sidebar');
  if (!sidebar || !handle) return;
  let drag = null;

  handle.addEventListener('pointerdown', event => {
    if (event.button !== 0 || drag) return;
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    handle.classList.add('dragging');
    drag = { id: event.pointerId, x: event.clientX, width: sidebar.getBoundingClientRect().width };
  });

  handle.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    const width = drag.width + event.clientX - drag.x;
    if (mobile) {
      sidebar.style.setProperty('--mobile-sidebar-width', `${width}px`);
    } else {
      sidebar.style.width = `${Math.max(160, Math.min(500, width))}px`;
    }
  });

  handle.addEventListener('lostpointercapture', event => {
    if (drag?.id !== event.pointerId) return;
    drag = null;
    handle.classList.remove('dragging');
    if (mobile) return;
    if (currentViewMode === 'toc') openTocView(true, false);
    else renderCurrentView(true);
  });
}

// Mobile Sidebar Drawer Functions
function openMobileSidebar() {
  const sidebar = document.getElementById('sidebar');
  const backdrop = document.getElementById('sidebar-backdrop');
  if (sidebar) sidebar.classList.add('mobile-open');
  if (backdrop) backdrop.classList.add('active');
  updateSidebarToggle();
}

function closeMobileSidebar() {
  const sidebar = document.getElementById('sidebar');
  const backdrop = document.getElementById('sidebar-backdrop');
  if (sidebar) sidebar.classList.remove('mobile-open');
  if (backdrop) backdrop.classList.remove('active');
  updateSidebarToggle();
}

function updateSidebarToggle() {
  const sidebar = document.getElementById('sidebar');
  const button = document.getElementById('btn-toggle-sidebar');
  if (!sidebar || !button) return;
  const mobile = window.innerWidth <= 640;
  const expanded = mobile ? sidebar.classList.contains('mobile-open') : !sidebar.classList.contains('collapsed');
  sidebar.inert = !expanded;
  button.setAttribute('aria-expanded', String(expanded));
  button.title = expanded ? '질의 목록 숨기기' : '질의 목록 보이기';
  button.setAttribute('aria-label', button.title);
  button.querySelector('.btn-text-mobile-menu').textContent = expanded ? '목록 숨기기' : '목록 보이기';
  document.getElementById('sidebar-backdrop')?.classList.toggle('active', mobile && expanded);
}

function toggleSidebar() {
  if (window.innerWidth <= 640) {
    toggleMobileSidebar();
  } else {
    document.getElementById('sidebar')?.classList.toggle('collapsed');
    updateSidebarToggle();
    if (currentViewMode === 'toc') openTocView(true, false);
    else renderCurrentView(true);
  }
}

function toggleMobileSidebar() {
  const sidebar = document.getElementById('sidebar');
  if (sidebar && sidebar.classList.contains('mobile-open')) {
    closeMobileSidebar();
  } else {
    openMobileSidebar();
  }
}

// Previous / Next Question Navigation
function goToPrevQuestion() {
  const items = getSidebarItems();
  if (!items.length) return;
  const currentIdx = items.findIndex(item => Number(item.id) === Number(selectedQuestionId));
  if (currentIdx < 0) {
    openQuestion(items[0].id, true);
    return;
  }
  if (currentIdx > 0) {
    openQuestion(items[currentIdx - 1].id, true);
  }
}

function goToNextQuestion() {
  const items = getSidebarItems();
  if (!items.length) return;
  const currentIdx = items.findIndex(item => Number(item.id) === Number(selectedQuestionId));
  if (currentIdx < 0) {
    openQuestion(items[0].id, true);
    return;
  }
  if (currentIdx < items.length - 1) {
    openQuestion(items[currentIdx + 1].id, true);
  }
}

function setupMobileNavigation() {
  const btnToggle = document.getElementById('btn-toggle-sidebar');
  const btnClose = document.getElementById('btn-close-sidebar');
  const backdrop = document.getElementById('sidebar-backdrop');

  if (btnToggle) btnToggle.onclick = toggleSidebar;
  updateSidebarToggle();
  if (btnClose) btnClose.onclick = closeMobileSidebar;
  if (backdrop) backdrop.onclick = closeMobileSidebar;


  // Keyboard navigation (Left / Right arrow keys)
  window.addEventListener('keydown', (e) => {
    if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
    if (e.key === 'ArrowLeft') {
      goToPrevQuestion();
    } else if (e.key === 'ArrowRight') {
      goToNextQuestion();
    }
  });
}
