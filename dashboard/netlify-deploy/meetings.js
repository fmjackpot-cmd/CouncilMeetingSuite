const endpoint = '/.netlify/functions/room-directory';
const search = document.querySelector('#search');
const refresh = document.querySelector('#refresh');
const status = document.querySelector('#status');
const list = document.querySelector('#rooms');
let rooms = [];
const params = new URL(location.href).searchParams;
const linkedRoom = params.get('room')?.toLowerCase();
const adminLink = params.get('mode') === 'admin';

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
  form.append(controls, feedback);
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
      if (adminLink && room.id === linkedRoom) fields.mode = 'admin';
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
  const query = search.value.trim().toLowerCase();
  const matches = rooms.filter(room => room.name.toLowerCase().includes(query));
  if (!query && linkedRoom) {
    matches.sort((a, b) => Number(b.id === linkedRoom) - Number(a.id === linkedRoom));
  }
  list.replaceChildren(...matches.map(room => {
    const row = document.createElement('li');
    const heading = document.createElement('strong');
    heading.textContent = room.name;
    const id = document.createElement('small');
    id.textContent = '회의 ID ' + room.id.toUpperCase();
    heading.title = room.name;
    const connection = document.createElement('span');
    connection.textContent = room.online ? '자료 연결됨' : '자료 연결 끊김';
    row.append(heading, id, connection, joinForm(room));
    return row;
  }));
  status.textContent = matches.length ? '' : query ? '검색 조건과 일치하는 회의가 없습니다.' : '열린 회의가 없습니다.';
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

search.addEventListener('input', () => {
  if (!refresh.disabled && rooms.length) render();
});
refresh.addEventListener('click', loadRooms);
loadRooms();