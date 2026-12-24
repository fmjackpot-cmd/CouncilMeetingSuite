const endpoint = '/.netlify/functions/room-directory';
const refresh = document.querySelector('#refresh');
const status = document.querySelector('#status');
const roomDialog = document.querySelector('#meeting-dialog');
const list = document.querySelector(roomDialog ? '#meeting-list' : '#rooms');
const adminInstruction = document.querySelector('#admin-instruction');
let rooms = [];
let listRevision = 0;
const roomRows = new Map();
const filePopup = document.createElement('div');
filePopup.id = 'room-file-popup';
filePopup.setAttribute('popover', 'manual');
filePopup.setAttribute('role', 'tooltip');
(roomDialog || document.body).append(filePopup);
let activeFileButton;

function hideRoomFiles() {
  if (!activeFileButton) return;
  filePopup.hidePopover();
  activeFileButton.removeAttribute('aria-describedby');
  activeFileButton = undefined;
}

function showRoomFiles(button, files) {
  if (activeFileButton !== button) hideRoomFiles();
  filePopup.replaceChildren();
  const heading = document.createElement('strong');
  heading.textContent = '등록된 파일';
  filePopup.append(heading);
  if (files?.length) {
    for (const name of files) {
      const label = document.createElement('div');
      label.textContent = name;
      filePopup.append(label);
    }
  } else {
    const label = document.createElement('div');
    label.textContent = files ? '등록된 파일이 없습니다.' : '파일 정보가 아직 등록되지 않았습니다.';
    filePopup.append(label);
  }
  button.setAttribute('aria-describedby', filePopup.id);
  if (!activeFileButton) filePopup.showPopover();
  activeFileButton = button;
  const anchor = button.getBoundingClientRect();
  const bounds = filePopup.getBoundingClientRect();
  const below = anchor.bottom + bounds.height + 6 <= window.innerHeight - 8;
  filePopup.style.left = Math.max(8, Math.min(anchor.left, window.innerWidth - bounds.width - 8)) + 'px';
  filePopup.style.top = Math.max(8, below ? anchor.bottom + 6 : anchor.top - bounds.height - 6) + 'px';
}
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
      if (activeFileButton === entry.fileButton) hideRoomFiles();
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
      const materials = document.createElement('div');
      materials.className = 'room-materials';
      const fileButton = document.createElement('button');
      fileButton.type = 'button';
      fileButton.className = 'room-file-button';
      fileButton.textContent = '파일';
      fileButton.setAttribute('aria-label', room.name + ' 파일 목록');
      materials.append(connection, fileButton);
      row.append(heading, id, materials, joinForm(room, adminMode));
      entry = { row, connection, fileButton };
      for (const event of ['pointerenter', 'focus', 'click']) {
        fileButton.addEventListener(event, () => showRoomFiles(fileButton, entry.files));
      }
      fileButton.addEventListener('pointerleave', () => {
        if (document.activeElement !== fileButton && activeFileButton === fileButton) hideRoomFiles();
      });
      fileButton.addEventListener('blur', () => {
        if (activeFileButton === fileButton) hideRoomFiles();
      });
      fileButton.addEventListener('keydown', event => {
        if (event.key === 'Escape' && activeFileButton === fileButton) {
          event.preventDefault();
          event.stopPropagation();
          hideRoomFiles();
        }
      });
      roomRows.set(room.id, entry);
    }
    const connectionText = room.online ? '자료 연결됨' : '자료 연결 끊김';
    if (entry.connection.textContent !== connectionText) entry.connection.textContent = connectionText;
    if (activeFileButton === entry.fileButton && JSON.stringify(entry.files) !== JSON.stringify(room.files)) {
      showRoomFiles(entry.fileButton, room.files);
    }
    entry.files = room.files;
    const atIndex = list.children[index];
    if (atIndex !== entry.row) list.insertBefore(entry.row, atIndex || null);
  });
  status.textContent = rooms.length ? '' : '열린 회의가 없습니다.';
}

function editingCode() {
  return list.contains(document.activeElement) && document.activeElement.matches('.join-controls input');
}

async function loadRooms(background = false) {
  const revision = ++listRevision;
  refresh.disabled = true;
  if (!background || !roomRows.size) status.textContent = '회의 목록을 불러오는 중입니다.';
  try {
    const response = await fetch(endpoint, { cache: 'no-store' });
    if (!response.ok) throw new Error('Directory temporarily unavailable');
    const result = await response.json();
    if (revision !== listRevision || (background && editingCode())) return;
    rooms = result.rooms;
    render();
  } catch {
    if (revision !== listRevision || (background && editingCode())) return;
    status.textContent = '회의 목록을 불러오지 못했습니다. 자동으로 다시 확인합니다.';
  } finally {
    if (revision === listRevision) refresh.disabled = false;
  }
}

refresh.addEventListener('click', () => loadRooms());
if (roomDialog) {
  roomDialog.addEventListener('close', hideRoomFiles);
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
  if (!document.hidden && (!roomDialog || roomDialog.open) && !refresh.disabled && !editingCode()) loadRooms(true);
}
document.addEventListener('visibilitychange', refreshVisibleRooms);
window.addEventListener('focus', refreshVisibleRooms);
window.addEventListener('resize', hideRoomFiles);
document.addEventListener('scroll', hideRoomFiles, true);
setInterval(refreshVisibleRooms, 10000);
