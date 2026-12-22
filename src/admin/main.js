// 관리자 화면: 접속자 수, 방 상태, 닉네임 강제 변경, 게시물 삭제, 건의함
// 관리자인지는 보안 규칙이 admins/{uid} 로 확인한다. (이 화면을 열어도 관리자가 아니면 아무것도 읽거나 지울 수 없다)
import { ref, get, set, onValue, update, remove, push, serverTimestamp } from 'firebase/database';
import { connect } from '../net/firebase.js';
import { ROOM_COUNT, ROOM_MAX } from '../net/RoomNet.js';
import { GAME_BY_ID } from '../ui/gameMenu.js';
import { icon } from '../ui/icons.js';
import { loadNews } from '../net/news.js';
import { normalizeAnswer, ROOMS } from '../event/event.js';
import '../ui/pixel.css';
import '../ui/icons.css';

const $ = (id) => document.getElementById(id);
const AREA_NAMES = { lobby: '로비', showcase: '게임 전시관', basement: '지하실', room1: '방 1', room2: '방 2', room3: '방 3', room4: '방 4' };

function el(tag, props = {}, children = []) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'text') e.textContent = v;
    else if (k === 'class') e.className = v;
    else if (k === 'onclick') e.onclick = v;
    else e[k] = v;
  }
  e.append(...children);
  return e;
}

const time = (ms) => (ms ? new Date(ms).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

let db;
const names = new Map(); // uid → 이름 (한 번 읽은 것은 기억)
async function nameOf(uid) {
  if (!uid) return '—';
  if (!names.has(uid)) names.set(uid, get(ref(db, `users/${uid}/name`)).then((s) => s.val() || '(이름 없음)'));
  return names.get(uid);
}

async function main() {
  $('back').href = `../${location.search}`; // ?emu 를 유지
  let conn;
  try {
    conn = await connect();
  } catch (err) {
    console.error(err);
    $('status').textContent = '접속 실패 — 새로고침해 주세요.';
    return;
  }
  if (!conn) {
    $('status').textContent = 'Firebase 설정(src/firebase-config.js)이 비어 있어요.';
    return;
  }
  db = conn.db;
  const { uid } = conn;
  const isAdmin = (await get(ref(db, `admins/${uid}`))).val() === true;
  if (!isAdmin) {
    $('status-box').hidden = true;
    $('not-admin').hidden = false;
    $('my-uid').textContent = uid;
    $('copy-uid').onclick = () => navigator.clipboard?.writeText(uid).then(() => ($('copy-uid').textContent = '복사됨!'));
    // 내 컴퓨터의 에뮬레이터로 테스트할 때만: 버튼 하나로 관리자 지정 (실제 Firebase에는 통하지 않는다)
    if (new URLSearchParams(location.search).has('emu') && ['localhost', '127.0.0.1'].includes(location.hostname)) {
      $('emu-admin-box').hidden = false;
      $('emu-make-admin').onclick = () =>
        fetch(`http://127.0.0.1:9000/admins/${uid}.json?ns=demo-growth-default-rtdb`, { method: 'PUT', headers: { Authorization: 'Bearer owner' }, body: 'true' }).then(() => location.reload());
    }
    return;
  }
  $('status').textContent = '관리자로 접속했어요.';
  $('admin').hidden = false;
  watchPresence();
  watchRooms();
  watchFeedback();
  watchNotices();
  setupNews();
  setupEvent();
  $('load-tree').onclick = loadTree;
  $('clear-tree').onclick = clearTree;
  watchUsers();
  $('load-posts').onclick = loadPosts;
  $('clear-lobby-chat').onclick = () => clearChat('lobby/chat', '로비');
  $('clear-showcase-chat').onclick = () => clearChat('showcase/chat', '게임 전시관');
}

// ── 크리스마스 이벤트 (문제·정답·비밀 문구) ──
async function setupEvent() {
  const [qs, ans, paper, tree, shelf, basement] = await Promise.all(
    ['event/questions', 'event/answers', 'event/secrets/paper', 'event/secrets/treeNote', 'event/secrets/shelf', 'event/secrets/basement'].map((p) =>
      get(ref(db, p))
        .then((s) => s.val() || {})
        .catch(() => ({})),
    ),
  );
  $('event-rooms').replaceChildren(
    ...ROOMS.map((n) =>
      el('div', { class: 'notice-form' }, [
        el('b', { text: `방 ${n}의 책` }),
        el('textarea', { id: `event-q${n}`, rows: 3, maxLength: 500, placeholder: '문제', value: qs[n] || '' }),
        el('input', { id: `event-a${n}`, maxLength: 40, placeholder: '정답', value: ans[n] || '' }),
      ]),
    ),
  );
  $('event-line1').value = paper.line1 || '';
  $('event-line2').value = paper.line2 || '';
  $('event-tree').value = typeof tree === 'string' ? tree : '';
  $('event-shelf-books').value = typeof shelf === 'string' ? shelf : '';
  $('event-shelf-answer').value = ans.shelf || '';
  $('event-welcome').value = basement.welcome || '';
  $('event-form').onsubmit = async (e) => {
    e.preventDefault();
    const changes = {};
    for (const n of ROOMS) {
      const a = normalizeAnswer($(`event-a${n}`).value);
      changes[`questions/${n}`] = $(`event-q${n}`).value.trim().slice(0, 500);
      if (a) changes[`answers/${n}`] = a;
      $(`event-a${n}`).value = a;
    }
    changes['secrets/paper'] = { line1: $('event-line1').value.trim(), line2: $('event-line2').value.trim() };
    changes['secrets/treeNote'] = $('event-tree').value.trim();
    changes['secrets/basement'] = { welcome: $('event-welcome').value.trim() };
    const books = $('event-shelf-books').value.trim();
    const order = $('event-shelf-answer').value.trim();
    // 책 숫자와 비밀번호는 같은 숫자 4개를 순서만 바꾼 것이어야 풀 수 있다
    if (!/^[0-9]{4}$/.test(books) || !/^[0-9]{4}$/.test(order) || [...books].sort().join('') !== [...order].sort().join('')) {
      return ($('event-info').textContent = '책 숫자와 비밀번호는 같은 숫자 4개를 순서만 바꿔서 적어 주세요. (예: 6251 / 2165)');
    }
    changes['secrets/shelf'] = books;
    changes['answers/shelf'] = order;
    try {
      await update(ref(db, 'event'), changes);
      $('event-info').textContent = '저장했어요.';
    } catch (err) {
      console.error(err);
      $('event-info').textContent = `저장하지 못했어요. 보안 규칙을 확인해 주세요. (${err.code || err.message})`;
    }
  };
  $('load-event-progress').onclick = loadEventProgress;
  // 테스트용 파일(.event-local.json)로 칸 채우기 (저장은 [이벤트 내용 저장]을 눌러야 함)
  $('event-file').onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const d = JSON.parse(await file.text());
      for (const n of ROOMS) {
        if (d.questions?.[n] != null) $(`event-q${n}`).value = d.questions[n];
        if (d.answers?.[n] != null) $(`event-a${n}`).value = d.answers[n];
      }
      if (d.paper) {
        $('event-line1').value = d.paper.line1 || '';
        $('event-line2').value = d.paper.line2 || '';
      }
      if (d.treeNote != null) $('event-tree').value = d.treeNote;
      if (d.shelf) {
        $('event-shelf-books').value = d.shelf.books || '';
        $('event-shelf-answer').value = d.shelf.answer || '';
      }
      if (d.basementWelcome != null) $('event-welcome').value = d.basementWelcome;
      $('event-file-info').textContent = '채웠어요! 아래 내용을 확인하고 [이벤트 내용 저장]을 눌러 주세요.';
    } catch (err) {
      console.error(err);
      $('event-file-info').textContent = '파일을 읽지 못했어요. .event-local.json 파일이 맞는지 확인해 주세요.';
    }
  };
}

async function loadEventProgress() {
  const all = (await get(ref(db, 'event/progress'))).val() || {};
  const list = Object.entries(all);
  const solved = (p) => ROOMS.filter((n) => p.rooms?.[n]);
  $('event-progress-info').textContent = `${list.length}명 참여 · 종이 합친 사람 ${list.filter(([, p]) => p.combined).length}명`;
  $('event-progress').replaceChildren(
    ...list.map(([u, p]) =>
      el('tr', {}, [
        el('td', { text: users[u]?.name || u.slice(0, 8) }),
        el('td', { text: `${solved(p).length}/4 (방 ${solved(p).join('·') || '-'})` }),
        el('td', { text: [p.combined && '합침', p.basement && '지하실'].filter(Boolean).join(' · ') }),
        el('td', {}, [
          el('button', {
            type: 'button',
            class: 'danger',
            text: '처음부터',
            onclick: async () => {
              if (!confirm(`${users[u]?.name || u}님의 이벤트 진행을 처음부터 다시 하게 할까요?`)) return;
              await remove(ref(db, `event/progress/${u}`));
              loadEventProgress();
            },
          }),
        ]),
      ]),
    ),
  );
}

// ── 새 소식 팝업 ──
let currentNews = null;
const itemsToText = (items) => (items || []).map((i) => (i.desc ? `${i.name} | ${i.desc}` : i.name)).join('\n');
function textToItems(text) {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 20)
    .map((l) => {
      const [name, ...rest] = l.split('|');
      const desc = rest.join('|').trim().slice(0, 100);
      return desc ? { name: name.trim().slice(0, 40), desc } : { name: name.trim().slice(0, 40) };
    })
    .filter((i) => i.name);
}
async function setupNews() {
  currentNews = await loadNews(db);
  $('news-title').value = currentNews?.title || '';
  $('news-items').value = itemsToText(currentNews?.items);
  $('news-footer').value = currentNews?.footer || '';
  $('news-state').textContent = currentNews?.hidden
    ? '지금 상태: 팝업 내림 (아무에게도 안 떠요)'
    : `지금 상태: 띄우는 중${currentNews?.at ? ` (${time(currentNews.at)} 올림)` : ' (처음 넣어 둔 소식)'}`;
  const save = async (newId, hidden = false) => {
    const title = $('news-title').value.trim();
    if (!title) return ($('news-info').textContent = '제목을 적어 주세요.');
    const value = {
      id: newId ? `news-${Date.now()}` : currentNews?.id || `news-${Date.now()}`,
      title: title.slice(0, 40),
      items: textToItems($('news-items').value),
      footer: $('news-footer').value.trim().slice(0, 200),
      at: serverTimestamp(),
    };
    if (hidden) value.hidden = true;
    try {
      await set(ref(db, 'news'), value);
      $('news-info').textContent = hidden
        ? '팝업을 내렸어요.'
        : newId
          ? '올렸어요! 다음에 로비에 들어오는 사람부터 떠요.'
          : '고쳤어요. (이미 [다시 보지 않기]를 누른 사람에게는 안 떠요)';
      setupNews();
    } catch (err) {
      console.error(err);
      $('news-info').textContent = `저장하지 못했어요. 보안 규칙을 콘솔에 붙여넣었는지 확인해 주세요. (${err.code || err.message})`;
    }
  };
  $('news-form').onsubmit = (e) => {
    e.preventDefault();
    save(true);
  };
  $('news-fix').onclick = () => save(false);
  $('news-hide-all').onclick = () => confirm('새 소식 팝업을 내릴까요? 아무에게도 뜨지 않아요.') && save(false, true);
}

// ── 공지 ──
const NOTICE_MAX = 20;
let notices = []; // [id, 공지] 오래된 것부터
function watchNotices() {
  onValue(ref(db, 'notices'), (snap) => {
    notices = Object.entries(snap.val() || {}).sort((a, b) => (a[1].at || 0) - (b[1].at || 0));
    if (!notices.length) return $('notice-list').replaceChildren(el('p', { class: 'empty', text: '아직 올린 공지가 없어요.' }));
    $('notice-list').replaceChildren(
      ...[...notices].reverse().map(([id, n]) =>
        el('div', { class: 'fb' }, [
          el('div', { class: 'body' }, [el('div', { class: 'meta', text: time(n.at) }), el('b', { text: n.title }), n.text ? `\n${n.text}` : '']),
          el('div', {}, [
            el('button', {
              type: 'button',
              class: 'danger',
              text: '삭제',
              onclick: () => confirm(`'${n.title}' 공지를 삭제할까요?`) && remove(ref(db, `notices/${id}`)),
            }),
          ]),
        ]),
      ),
    );
  });
  $('notice-form').onsubmit = async (e) => {
    e.preventDefault();
    const title = $('notice-title').value.trim();
    const text = $('notice-text').value.trim();
    if (!title) return ($('notice-info').textContent = '제목을 적어 주세요.');
    $('notice-send').disabled = true;
    try {
      // 새 공지 + (20개가 넘으면) 가장 오래된 공지 삭제를 한 번에
      const changes = { [push(ref(db, 'notices')).key]: { title: title.slice(0, 40), text: text.slice(0, 1000), at: serverTimestamp() } };
      for (const [id] of notices.slice(0, Math.max(0, notices.length + 1 - NOTICE_MAX))) changes[id] = null;
      await update(ref(db, 'notices'), changes);
      $('notice-title').value = '';
      $('notice-text').value = '';
      $('notice-info').textContent = '올렸어요! 로비에 있는 사람에게 바로 알림이 가요.';
    } catch (err) {
      console.error(err);
      $('notice-info').textContent = `올리지 못했어요. 보안 규칙을 콘솔에 붙여넣었는지 확인해 주세요. (${err.code || err.message})`;
    } finally {
      $('notice-send').disabled = false;
    }
  };
}

// ── 트리 편지 (누를 때만 불러온다) ──
async function loadTree() {
  const items = Object.entries((await get(ref(db, 'tree/notes'))).val() || {}).sort((a, b) => (b[1].at || 0) - (a[1].at || 0));
  $('tree-info').textContent = `${items.length}장`;
  if (!items.length) return $('tree-admin-list').replaceChildren(el('p', { class: 'empty', text: '붙은 편지가 없어요.' }));
  $('tree-admin-list').replaceChildren(
    ...items.map(([id, n]) => {
      const row = el('div', { class: 'fb' }, [
        el('div', { class: 'body' }, [el('div', { class: 'meta', text: `${n.name} · ${time(n.at)}` }), n.text]),
        el('div', {}, [
          el('button', {
            type: 'button',
            class: 'danger',
            text: '떼어 내기',
            onclick: async () => {
              if (!confirm('이 편지를 떼어 낼까요?')) return;
              await remove(ref(db, `tree/notes/${id}`));
              row.remove();
            },
          }),
        ]),
      ]);
      return row;
    }),
  );
}

async function clearTree() {
  const keys = Object.keys((await get(ref(db, 'tree/notes'))).val() || {});
  if (!keys.length) return ($('tree-info').textContent = '붙은 편지가 없어요.');
  if (!confirm(`트리 편지 ${keys.length}장을 모두 떼어 낼까요? 되돌릴 수 없어요.`)) return;
  try {
    await update(ref(db, 'tree/notes'), Object.fromEntries(keys.map((k) => [k, null])));
    $('tree-info').textContent = `${keys.length}장을 떼어 냈어요.`;
    $('tree-admin-list').replaceChildren();
  } catch (err) {
    console.error(err);
    $('tree-info').textContent = `떼어 내지 못했어요. (${err.code || err.message})`;
  }
}

// ── 채팅 지우기 ──
// 메시지를 하나씩 지운다 (보안 규칙이 메시지 단위 삭제만 허용하므로, 한 번의 update로 각 메시지를 null로)
async function clearChat(path, label) {
  const info = $('chat-info');
  const keys = Object.keys((await get(ref(db, path))).val() || {});
  if (!keys.length) {
    info.textContent = `${label} 채팅이 이미 비어 있어요.`;
    return;
  }
  if (!confirm(`${label} 채팅 ${keys.length}개를 모두 지울까요? 되돌릴 수 없어요.`)) return;
  try {
    await update(ref(db, path), Object.fromEntries(keys.map((k) => [k, null])));
    info.textContent = `${label} 채팅 ${keys.length}개를 지웠어요.`;
  } catch (err) {
    console.error(err);
    info.textContent = `${label} 채팅을 지우지 못했어요. (${err.code || err.message})`;
  }
}

// ── 접속자 ──
let online = {};
function watchPresence() {
  onValue(ref(db, 'presence'), (snap) => {
    online = snap.val() || {};
    renderOnline();
    renderUsers();
  });
}

async function renderOnline() {
  const entries = Object.entries(online);
  $('online-count').textContent = entries.length;
  const byArea = {};
  for (const [, p] of entries) byArea[p.area] = (byArea[p.area] || 0) + 1;
  $('area-chips').replaceChildren(
    ...Object.entries(byArea).map(([a, n]) => el('span', { class: 'chip', text: `${AREA_NAMES[a] || a} ${n}` })),
    ' ',
  );
  const rows = await Promise.all(
    entries
      .sort((a, b) => (a[1].at || 0) - (b[1].at || 0))
      .map(async ([u, p]) => el('tr', {}, [el('td', { text: await nameOf(u) }), el('td', { text: AREA_NAMES[p.area] || p.area }), el('td', { text: time(p.at) })])),
  );
  $('online-list').replaceChildren(...(rows.length ? rows : [el('tr', {}, [el('td', { class: 'empty', text: '접속한 사람이 없어요.', colSpan: 3 })])]));
}

// ── 방 상태 (작은 값들만 구독: 위치·채팅은 받지 않는다) ──
const rooms = {};
function watchRooms() {
  for (let n = 1; n <= ROOM_COUNT; n++) {
    rooms[n] = {};
    for (const key of ['host', 'game', 'state', 'locked']) {
      onValue(ref(db, `rooms/${n}/${key}`), (s) => {
        rooms[n][key] = s.val();
        renderRooms();
      });
    }
  }
  onValue(ref(db, 'lobby/roomMembers'), (s) => {
    const v = s.val() || {};
    for (let n = 1; n <= ROOM_COUNT; n++) rooms[n].count = Object.keys(v[n] || {}).length;
    renderRooms();
  });
}

async function renderRooms() {
  const cards = [];
  for (let n = 1; n <= ROOM_COUNT; n++) {
    const r = rooms[n] || {};
    const count = r.count || 0;
    const lines = [`인원 ${count}/${ROOM_MAX}`];
    if (count) {
      lines.push(`방장 ${await nameOf(r.host)}`);
      lines.push(r.locked ? [icon('lock'), ' 잠김'] : [icon('unlock'), ' 열림']);
      lines.push(r.game ? [icon('dice'), ` ${GAME_BY_ID[r.game.id]?.name || r.game.id}`] : '게임 고르는 중');
      if (r.state === 'disbanded') lines.push('해산 중');
    } else {
      lines.push('비어 있음');
    }
    cards.push(el('div', { class: 'room' }, [el('b', { text: `방 ${n}` }), ...lines.map((t) => (Array.isArray(t) ? el('div', {}, t) : el('div', { text: t })))]));
  }
  $('rooms').replaceChildren(...cards);
}

// ── 닉네임 강제 변경 ──
// ── 전체 사용자 (실시간 구독: 누가 닉네임을 바꾸면 바로 반영) ──
let users = {};
const userRows = new Map(); // uid → 표의 한 줄 (다시 그릴 때 적던 '새 이름'이 지워지지 않도록 줄을 재사용)
const date = (ms) => (ms ? new Date(ms).toLocaleDateString('ko-KR', { year: '2-digit', month: 'numeric', day: 'numeric' }) : '—');
function watchUsers() {
  onValue(
    ref(db, 'users'),
    (snap) => {
      users = snap.val() || {};
      for (const [u, p] of Object.entries(users)) names.set(u, Promise.resolve(p.name || '(이름 없음)'));
      renderUsers();
      renderOnline(); // 접속자 표의 이름도 새로
    },
    (err) => {
      console.error(err);
      $('users-info').textContent = '불러오지 못했어요. 보안 규칙을 콘솔에 붙여넣었는지 확인해 주세요.';
    },
  );
}

function userRow(u) {
  if (userRows.has(u)) return userRows.get(u);
  const input = el('input', { maxLength: 12, placeholder: '새 이름' });
  const save = el('button', {
    type: 'button',
    text: '변경',
    onclick: async () => {
      const name = input.value.trim().slice(0, 12);
      if (!name) return;
      await update(ref(db, `users/${u}`), { name });
      input.value = '';
      save.textContent = '바꿨어요';
      setTimeout(() => (save.textContent = '변경'), 2000);
    },
  });
  const row = { tr: null, name: el('td'), first: el('td'), last: el('td'), state: el('td') };
  row.tr = el('tr', {}, [row.name, row.first, row.last, row.state, el('td', {}, [input]), el('td', {}, [save])]);
  userRows.set(u, row);
  return row;
}

function renderUsers() {
  const list = Object.entries(users).sort(
    ([a, pa], [b, pb]) => Boolean(online[b]) - Boolean(online[a]) || (pb.lastAt || 0) - (pa.lastAt || 0),
  );
  const onlineCount = list.filter(([u]) => online[u]).length;
  $('users-info').textContent = `총 ${list.length}명 · 지금 접속 ${onlineCount}명`;
  for (const u of userRows.keys()) if (!users[u]) userRows.delete(u);
  $('user-list').replaceChildren(
    ...list.map(([u, p]) => {
      const row = userRow(u);
      row.name.textContent = p.name || '(이름 없음)';
      row.first.textContent = date(p.firstAt);
      row.last.textContent = online[u] ? '지금' : p.lastAt ? time(p.lastAt) : '—';
      row.state.className = online[u] ? 'online' : '';
      row.state.replaceChildren(...(online[u] ? [icon('dot'), ` ${AREA_NAMES[online[u].area] || online[u].area}`] : []));
      return row.tr;
    }),
  );
}

// ── 게시판 (불러오기 버튼을 누를 때만 읽는다: 이미지가 커서) ──
async function loadPosts() {
  const posts = Object.entries((await get(ref(db, 'board/posts'))).val() || {}).sort((a, b) => b[1].createdAt - a[1].createdAt);
  if (!posts.length) return $('post-list').replaceChildren(el('p', { class: 'empty', text: '게시물이 없어요.' }));
  $('post-list').replaceChildren(
    ...posts.map(([slot, p]) =>
      el('div', { class: 'post' }, [
        el('img', { src: p.image, alt: '' }),
        el('div', { text: `${p.name} · ${p.date}` }),
        el('button', {
          type: 'button',
          class: 'danger',
          text: '삭제',
          onclick: async () => {
            if (!confirm(`${p.name}님의 글(${p.date})을 삭제할까요?`)) return;
            await update(ref(db, 'board'), { [`posts/${slot}`]: null, [`postSecrets/${slot}`]: null, [`deleteTickets/${slot}`]: null });
            loadPosts();
          },
        }),
      ]),
    ),
  );
}

// ── 건의함 ──
function watchFeedback() {
  onValue(ref(db, 'feedback'), (snap) => {
    const items = Object.entries(snap.val() || {}).sort((a, b) => b[1].at - a[1].at);
    $('fb-count').textContent = `${items.length}건`;
    if (!items.length) return $('fb-list').replaceChildren(el('p', { class: 'empty', text: '아직 건의가 없어요.' }));
    $('fb-list').replaceChildren(
      ...items.map(([id, f]) =>
        el('div', { class: 'fb' }, [
          el('div', { class: 'body' }, [el('div', { class: 'meta', text: `${f.name} · ${time(f.at)}` }), f.text]),
          el('div', {}, [
            el('button', {
              type: 'button',
              class: 'danger',
              text: '삭제',
              onclick: () => confirm('이 건의를 삭제할까요?') && remove(ref(db, `feedback/${id}`)),
            }),
          ]),
        ]),
      ),
    );
  });
}

main();
