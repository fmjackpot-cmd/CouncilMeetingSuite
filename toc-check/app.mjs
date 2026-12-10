import {inspectToc} from '/toc-engine/question-parser.mjs';
import {loadTocRules, validateTocRules} from '/toc-engine/toc-rules.mjs';
import {openTocPdf} from '/toc-engine/toc-pdf.mjs';

const form = document.querySelector('#check-form');
const button = document.querySelector('#run');
const status = document.querySelector('#status');
const results = document.querySelector('#results');
const summary = document.querySelector('#summary');
const issues = document.querySelector('#issues');
const rows = document.querySelector('#rows');

let previewUrl;
const sources = {published: '공개 서버', cache: '이전에 받아 둔 규칙', bundled: '기본 규칙', candidate: '비교용 규칙'};
const layouts = { 'grouped-audit': '분류별 번호 표', audit: '감사 질의', officer: '담당자별', dotted: '점선 목차',
  table: '질의 표', general: '일반', budget: '예산 설명자료', receipt: '수감자료', bill: '예산안' };

async function inspect(bytes, kind, rules) {
  const task = openTocPdf(new Uint8Array(bytes.slice(0)));
  try {
    return await inspectToc(await task.promise, kind, rules);
  } finally {
    await task.destroy();
  }
}

function describe(result) {
  const linked = result.items.filter(item => item.startPdfPage && item.endPdfPage && !item.heading).length;
  return '규칙 ' + result.tocRuleVersion + ' (' + sources[result.ruleSource] + ') · ' + layouts[result.layout] +
    ' · 연결 ' + linked + '건 · 검토 ' + result.issues.length + '건';
}

function rangeKey(result) {
  return new Set(result.items.map(item => [item.number, item.category, item.title, item.startPdfPage, item.endPdfPage].join('\u0000')));
}

function display(result, file, comparison, reportIssues) {
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = URL.createObjectURL(file);
  summary.textContent = [file.name, comparison, describe(result),
    '목차 PDF 쪽 ' + (result.tocPages.join(', ') || '없음')].filter(Boolean).join(' · ');
  issues.replaceChildren(...[...reportIssues, ...result.issues].map(message => {
    const item = document.createElement('li');
    item.textContent = message;
    return item;
  }));
  rows.replaceChildren(...result.items.map(item => {
    const row = document.createElement('tr');
    const hasPage = Number.isSafeInteger(item.startPdfPage) && item.startPdfPage > 0;
    for (const label of [item.number ?? item.id, item.title, item.docPage || item.tocPrintedPage || null, null,
      item.heading ? '분류 제목' : item.endPdfPage ? '연결' : '확인 필요']) {
      const cell = document.createElement('td');
      cell.textContent = label ?? '—';
      row.append(cell);
    }
    if (hasPage) {
      const link = document.createElement('a');
      link.href = previewUrl + '#page=' + item.startPdfPage;
      link.target = '_blank';
      link.rel = 'noopener';
      link.textContent = item.endPdfPage && item.endPdfPage !== item.startPdfPage
        ? item.startPdfPage + '–' + item.endPdfPage : String(item.startPdfPage);
      row.cells[3].replaceChildren(link);
    }
    return row;
  }));
  results.hidden = false;
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (button.disabled) return;
  const file = document.querySelector('#pdf').files[0];
  const candidateFile = document.querySelector('#candidate').files[0];
  const kind = document.querySelector('#kind').value;
  button.disabled = true;
  results.hidden = true;
  status.textContent = '규칙을 확인하고 PDF를 읽는 중입니다.';
  try {
    const [bytes, active] = await Promise.all([file.arrayBuffer(), loadTocRules()]);
    let baseline;
    const reportIssues = [];
    try {
      baseline = await inspect(bytes, kind, active);
    } catch (error) {
      if (!candidateFile) throw error;
      reportIssues.push('현재 규칙 ' + active.rules.version + ' 검사 실패: ' + error.message);
    }
    let selected = baseline;
    let comparison = '';
    if (candidateFile) {
      if (candidateFile.size > 12000) throw new Error('비교할 규칙 파일이 너무 큽니다.');
      const rules = validateTocRules(JSON.parse(await candidateFile.text()));
      selected = await inspect(bytes, kind, {rules, source: 'candidate'});
      if (baseline) {
        const current = rangeKey(baseline);
        const next = rangeKey(selected);
        comparison = '현재 규칙 ' + baseline.tocRuleVersion + '과 비교 · 추가 또는 변경 ' +
          [...next].filter(key => !current.has(key)).length + '건 · 기존 목록에서 제외된 행 ' +
          [...current].filter(key => !next.has(key)).length + '건';
      }
    }
    display(selected, file, comparison, reportIssues);
    status.textContent = reportIssues.length || selected.issues.length ? '검토할 항목이 있습니다.' : '검사를 마쳤습니다.';
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});
