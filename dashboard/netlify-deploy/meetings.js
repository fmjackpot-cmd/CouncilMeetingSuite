const endpoint = '/.netlify/functions/room-directory';
const refresh = document.querySelector('#refresh');
const status = document.querySelector('#status');
const roomDialog = document.querySelector('#meeting-dialog');
const list = document.querySelector(roomDialog ? '#meeting-list' : '#rooms');
const adminInstruction = document.querySelector('#admin-instruction');
let rooms = [];
let listRevision = 0;
const roomRows = new Map();
const params = new URL(location.href).searchParams;
const linkedRoom = params.get('room')?.toLowerCase();
let adminMode = params.get('mode') === 'admin';
adminInstruction.hidden = !adminMode;

function joinForm(room, asAdmin) {
  const form = document.createElement('form');
  const code = document.createElement('input');
  code.type = 'password';
  code.required = true;
  code.maxLength = 128;
  code.placeholder = '접속코드';
  code.setAttribute('aria-label', room.name + ' 접속코드');
  const adminCode = document.createElement('input');
  adminCode.type = 'password';
  adminCode.required = true;
  adminCode.maxLength = 128;
  adminCode.placeholder = '관리코드';
  adminCode.setAttribute('aria-label', room.name + ' 관리코드');
  const submit = document.createElement('button');
  submit.textContent = asAdmin ? '접속' : '참여';
  const feedback = document.createElement('output');
  const controls = document.createElement('div');
  controls.className = 'join-controls';
  controls.append(code);
  if (asAdmin) controls.append(adminCode);
  controls.append(submit);
  form.append(feedback, controls);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    submit.disabled = true;
    feedback.textContent = '';
    try {
      const fields = { id: room.id, code: code.value };
      const headers = { 'Content-Type': 'application/json' };
      const managementCode = adminCode.value.trim();
      if (asAdmin) {
        if (!/^[!-~]{1,128}$/.test(managementCode)) {
          feedback.textContent = '관리코드를 확인해주세요.';
          return;
        }
        headers.Authorization = 'Bearer ' + managementCode;
      }
      const action = asAdmin ? 'join-admin' : 'join';
      const response = await fetch(endpoint, {
        method: 'POST', headers,
        body: JSON.stringify({ action, ...fields }),
      });
      const result = await response.json();
      if (!response.ok) { feedback.textContent = result.error; return; }
      if (!result.online) {
        feedback.textContent = result.lastPage
          ? '자료 연결 끊김 · 마지막 공유 페이지 ' + result.lastPage + '쪽'
          : '자료 연결 끊김 · 잠시 후 다시 참여해주세요.';
        return;
      }
      const target = new URL('/__suite/' + action, result.origin);
      if (target.protocol !== 'https:') throw new Error('Invalid tunnel origin');
      const handoff = document.createElement('form');
      handoff.method = 'POST';
      handoff.action = target.href;
      if (asAdmin) fields.adminCode = managementCode;
      for (const [name, value] of Object.entries(fields)) {
        const input = document.createElement('input');
        Object.assign(input, { type: 'hidden', name, value });
        handoff.append(input);
      }
      document.body.append(handoff);
      handoff.submit();
    } catch {
      feedback.textContent = '회의에 연결하지 못했습니다. 다시 시도해주세요.';
    } finally {
      submit.disabled = false;
    }
  });
  return form;
}
function render() {
  const orderedRooms = [...rooms];
  if (linkedRoom) {
    orderedRooms.sort((a, b) => Number(b.id === linkedRoom) - Number(a.id === linkedRoom));
  }
  const visibleIds = new Set(orderedRooms.map(room => room.id));
  for (const [id, entry] of roomRows) {
    if (!visibleIds.has(id)) {
      entry.row.remove();
      roomRows.delete(id);
    }
  }
  orderedRooms.forEach((room, index) => {
    let entry = roomRows.get(room.id);
    if (!entry) {
      const row = document.createElement(roomDialog ? 'div' : 'li');
      if (roomDialog) {
        row.className = 'meeting-list-row';
        row.setAttribute('role', 'listitem');
      }
      const heading = document.createElement('strong');
      heading.textContent = heading.title = room.name;
      const id = document.createElement('small');
      id.textContent = '회의 ID ' + room.id.toUpperCase();
      const connection = document.createElement('span');
      row.append(heading, id, connection, joinForm(room, adminMode));
      entry = { row, connection };
      roomRows.set(room.id, entry);
    }
    entry.connection.textContent = room.online ? '자료 연결됨' : '자료 연결 끊김';
    const atIndex = list.children[index];
    if (atIndex !== entry.row) list.insertBefore(entry.row, atIndex || null);
  });
  status.textContent = rooms.length ? '' : '열린 회의가 없습니다.';
}

async function loadRooms() {
  const revision = ++listRevision;
  refresh.disabled = true;
  status.textContent = '회의 목록을 불러오는 중입니다.';
  try {
    const response = await fetch(endpoint, { cache: 'no-store' });
    if (!response.ok) throw new Error('Directory temporarily unavailable');
    const result = await response.json();
    if (revision !== listRevision) return;
    rooms = result.rooms;
    render();
  } catch {
    if (revision !== listRevision) return;
    status.textContent = '회의 목록을 불러오지 못했습니다. 자동으로 다시 확인합니다.';
  } finally {
    if (revision === listRevision) refresh.disabled = false;
  }
}

refresh.addEventListener('click', loadRooms);
if (roomDialog) {
  const heading = document.querySelector('#meeting-heading');
  const openRooms = asAdmin => {
    adminMode = asAdmin;
    heading.textContent = asAdmin ? '관리자 접속 · 열린 회의' : '참여자 접속 · 열린 회의';
    adminInstruction.hidden = !asAdmin;
    list.replaceChildren();
    roomRows.clear();
    roomDialog.showModal();
    loadRooms();
  };
  document.querySelector('#start-admin').addEventListener('click', () => openRooms(true));
  document.querySelector('#start-viewer').addEventListener('click', () => openRooms(false));
  if (linkedRoom) openRooms(adminMode);
} else {
  loadRooms();
}

function refreshVisibleRooms() {
  if (!document.hidden && (!roomDialog || roomDialog.open) && !refresh.disabled) loadRooms();
}
document.addEventListener('visibilitychange', refreshVisibleRooms);
window.addEventListener('focus', refreshVisibleRooms);
setInterval(refreshVisibleRooms, 10000);
