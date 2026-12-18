// 로비 공지판: 관리자가 관리자 화면에서 올린 공지(notices/{id})를 최신순으로 보여 준다.
// 이 브라우저에서 마지막으로 읽은 공지 시각을 localStorage에 적어 두고, 그보다 새 공지가 있으면 'NEW'.
const $ = (id) => document.getElementById(id);
const SEEN_KEY = 'gp-notice-seen';
const m = $('announce');
let finish = null;

export function lastSeen() {
  try {
    return Number(localStorage.getItem(SEEN_KEY)) || 0;
  } catch {
    return 0;
  }
}

// 공지 목록 중 가장 최근 시각
export const latestAt = (list) => list.reduce((t, n) => Math.max(t, n.at || 0), 0);

const when = (ms) =>
  ms ? new Date(ms).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';

m.addEventListener('keydown', (e) => {
  e.stopPropagation(); // 누른 키가 게임으로 넘어가지 않게
  if (e.key === 'Escape') finish?.();
});
m.addEventListener('click', (e) => e.target === m && finish?.());
$('announce-ok').onclick = () => finish?.();

// 공지 창을 열고, 닫히면 끝나는 Promise. list = [{ title, text, at }]
export function openNotices(list) {
  const seen = lastSeen();
  const items = [...list].sort((a, b) => (b.at || 0) - (a.at || 0));
  $('announce-list').replaceChildren(
    ...(items.length
      ? items.map((n) => {
          const div = document.createElement('div');
          div.className = 'announce-item';
          const b = document.createElement('b');
          b.textContent = n.title;
          const w = document.createElement('span');
          w.className = 'when';
          w.textContent = when(n.at);
          div.append(b, w);
          if ((n.at || 0) > seen) {
            const nw = document.createElement('span');
            nw.className = 'new';
            nw.textContent = 'NEW';
            div.append(nw);
          }
          if (n.text) {
            const p = document.createElement('p');
            p.textContent = n.text;
            div.append(p);
          }
          return div;
        })
      : [Object.assign(document.createElement('p'), { textContent: '아직 공지가 없어요.' })]),
  );
  // 읽음 표시
  try {
    localStorage.setItem(SEEN_KEY, String(latestAt(list)));
  } catch {
    /* 저장이 막힌 브라우저면 넘어간다 */
  }
  m.hidden = false;
  $('announce-ok').focus();
  return new Promise((resolve) => {
    finish = () => {
      finish = null;
      if (m.contains(document.activeElement)) document.activeElement.blur(); // 닫은 뒤 방향키가 게임으로 가도록
      m.hidden = true;
      resolve();
    };
  });
}

export function closeNotices() {
  finish?.();
}
