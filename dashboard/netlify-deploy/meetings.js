const endpoint = '/.netlify/functions/room-directory';
const refresh = document.querySelector('#refresh');
const status = document.querySelector('#status');
const list = document.querySelector('#rooms');
let rooms = [];
const params = new URL(location.href).searchParams;
const linkedRoom = params.get('room')?.toLowerCase();
const adminMode = params.get('mode') === 'admin';
document.querySelector('#admin-instruction').hidden = !adminMode;

function adminForm(room) {
  const form = document.createElement('form');
  const link = document.createElement('input');
  link.type = 'password';
  link.required = true;
  link.autocomplete = 'off';
  link.placeholder = '관리자 링크';
  link.setAttribute('aria-label', room.name + ' 관리자 링크');
  const submit = document.createElement('button');
  submit.textContent = '접속';
  const feedback = document.createElement('output');
  const controls = document.createElement('div');
  controls.className = 'join-controls admin-controls';
  controls.append(link, submit);
  form.append(feedback, controls);
  form.addEventListener('submit', event => {
    event.preventDefault();
    let target;
    try {
      target = new URL(link.value.trim());
    } catch {
      feedback.textContent = '관리자 링크를 확인해주세요.';
      return;
    }
    const ticket = target.searchParams.get('ticket') || '';
    if (target.protocol !== 'https:' || target.username || target.password || target.pathname !== '/__suite/invite' ||
        !/^([a-z2-9]{5})\.admin\.\d{10}\.[a-f0-9]{64}$/.test(ticket) || !ticket.startsWith(room.id + '.')) {
      feedback.textContent = '선택한 회의의 관리자 링크를 입력해주세요.';
      return;
    }
    location.assign(target.href);
  });
  return form;
}

function joinForm(room) {
  const form = document.createElement('form');
  const code = document.createElement('input');
  code.type = 'password';
  code.required = true;
  code.maxLength = 128;
  code.placeholder = '접속코드';
  code.setAttribute('aria-label', room.name + ' 접속코드');
  const submit = document.createElement('button');
  submit.textContent = '참여';
  const feedback = document.createElement('output');
  const controls = document.createElement('div');
  controls.className = 'join-controls';
  controls.append(code, submit);
  form.append(feedback, controls);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    submit.disabled = true;
    feedback.textContent = '';
    try {
      const response = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'join', id: room.id, code: code.value }),
      });
      const result = await response.json();
      if (!response.ok) { feedback.textContent = result.error; return; }
      if (!result.online) {
        feedback.textContent = result.lastPage
          ? '자료 연결 끊김 · 마지막 공유 페이지 ' + result.lastPage + '쪽'
          : '자료 연결 끊김 · 잠시 후 다시 참여해주세요.';
        return;
      }
      const target = new URL('/__suite/join', result.origin);
      if (target.protocol !== 'https:') throw new Error('Invalid tunnel origin');
      const handoff = document.createElement('form');
      handoff.method = 'POST';
      handoff.action = target.href;
      const fields = { id: room.id, code: code.value };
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
  list.replaceChildren(...orderedRooms.map(room => {
    const row = document.createElement('li');
    const heading = document.createElement('strong');
    heading.textContent = room.name;
    const id = document.createElement('small');
    id.textContent = '회의 ID ' + room.id.toUpperCase();
    heading.title = room.name;
    const connection = document.createElement('span');
    connection.textContent = room.online ? '자료 연결됨' : '자료 연결 끊김';
    row.append(heading, id, connection, adminMode ? adminForm(room) : joinForm(room));
    return row;
  }));
  status.textContent = rooms.length ? '' : '열린 회의가 없습니다.';
}

async function loadRooms() {
  refresh.disabled = true;
  status.textContent = '회의 목록을 불러오는 중입니다.';
  try {
    const response = await fetch(endpoint, { cache: 'no-store' });
    if (!response.ok) throw new Error('Directory temporarily unavailable');
    ({ rooms } = await response.json());
    render();
  } catch {
    rooms = [];
    list.replaceChildren();
    status.textContent = '회의 목록을 불러오지 못했습니다. 다시 시도해주세요.';
  } finally {
    refresh.disabled = false;
  }
}

refresh.addEventListener('click', loadRooms);
loadRooms();