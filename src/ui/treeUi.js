// 로비 크리스마스 트리: 포스트잇 편지(50자까지)를 붙이고 읽는다. 데이터는 tree/notes/{id}
// 무료 한도 절약: 트리 창을 열어 둔 동안에만 구독한다.
import { ref, push, remove, onValue, query, limitToLast, serverTimestamp } from 'firebase/database';

const $ = (id) => document.getElementById(id);
export const TREE_TEXT_MAX = 50;
const SHOW_MAX = 120; // 창에 보여 줄 최근 편지 수
export const POSTIT_COLORS = ['#fff3a0', '#ffc8d6', '#c8ecff', '#cff5c0', '#ffd8a8'];
const COLOR_KEY = 'gp-postit-color';
const m = $('tree');
let finish = null;

// 포스트잇 색 고르기 (마지막에 고른 색을 기억)
let color = 0;
try {
  color = Math.min(POSTIT_COLORS.length - 1, Math.max(0, Number(localStorage.getItem(COLOR_KEY)) || 0));
} catch {
  /* 저장이 막힌 브라우저 */
}
function renderSwatches() {
  $('tree-colors').replaceChildren(
    ...POSTIT_COLORS.map((c, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'swatch' + (i === color ? ' on' : '');
      b.style.background = c;
      b.title = '포스트잇 색';
      b.onclick = () => {
        color = i;
        try {
          localStorage.setItem(COLOR_KEY, String(i));
        } catch {
          /* 넘어간다 */
        }
        renderSwatches();
        $('tree-text').focus();
      };
      return b;
    }),
  );
}

m.addEventListener('keydown', (e) => {
  e.stopPropagation(); // 입력한 키가 게임으로 넘어가지 않게
  if (e.key === 'Escape') finish?.();
});
m.addEventListener('click', (e) => e.target === m && finish?.());
$('tree-close').onclick = () => finish?.();
$('tree-text').addEventListener('input', () => ($('tree-len').textContent = `${$('tree-text').value.length}/${TREE_TEXT_MAX}`));
// Enter만 누르면 붙이기 (Shift+Enter는 줄바꿈)
$('tree-text').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    $('tree-form').requestSubmit();
  }
});

function tilt(id) {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return ((Math.abs(h) % 7) - 3) * 0.8;
}

// 크리스마스 이벤트: 종이를 합친 사람에게만 보이는 숨겨진 쪽지 (다른 사람 화면에는 없다)
function secretCard(text) {
  const card = document.createElement('div');
  card.className = 'postit secret';
  const p = document.createElement('p');
  p.textContent = text;
  const from = document.createElement('div');
  from.className = 'from';
  from.textContent = '— 트리 가지 사이에 숨겨진 쪽지';
  card.append(p, from);
  return card;
}

function render(notes, { uid, isAdmin, db, secretNote }) {
  $('tree-count').textContent = notes.length ? `${notes.length}장` : '';
  if (!notes.length && !secretNote) {
    const p = document.createElement('p');
    p.className = 'tree-empty';
    p.textContent = '아직 붙은 편지가 없어요. 첫 번째 편지를 남겨 보세요!';
    return $('tree-list').replaceChildren(p);
  }
  $('tree-list').replaceChildren(
    ...(secretNote ? [secretCard(secretNote)] : []),
    ...notes.map(([id, n]) => {
      const card = document.createElement('div');
      card.className = 'postit';
      card.style.background = POSTIT_COLORS[n.color] || POSTIT_COLORS[0];
      card.style.rotate = `${tilt(id)}deg`;
      const p = document.createElement('p');
      p.textContent = n.text;
      const from = document.createElement('div');
      from.className = 'from';
      from.textContent = `— ${n.name || '익명'}`;
      card.append(p, from);
      // 내 편지(또는 관리자)는 떼어 낼 수 있다
      if (n.uid === uid || isAdmin) {
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'del';
        del.textContent = '×';
        del.title = '떼어 내기';
        del.onclick = () => {
          if (confirm('이 편지를 떼어 낼까요?')) remove(ref(db, `tree/notes/${id}`)).catch((err) => console.error(err));
        };
        card.append(del);
      }
      return card;
    }),
  );
}

// 트리 창을 열고, 닫히면 끝나는 Promise
export function openTree({ db, uid, name, isAdmin = false, secretNote = null }) {
  $('tree-text').value = '';
  $('tree-len').textContent = `0/${TREE_TEXT_MAX}`;
  $('tree-msg').textContent = '';
  $('tree-list').replaceChildren(Object.assign(document.createElement('p'), { className: 'tree-empty', textContent: '불러오는 중…' }));
  renderSwatches();
  const unsub = onValue(
    query(ref(db, 'tree/notes'), limitToLast(SHOW_MAX)),
    (s) => render(Object.entries(s.val() || {}).sort((a, b) => (b[1].at || 0) - (a[1].at || 0)), { uid, isAdmin, db, secretNote }),
    (err) => {
      console.warn('트리 편지를 불러오지 못했어요 (보안 규칙 확인)', err);
      $('tree-list').replaceChildren(Object.assign(document.createElement('p'), { className: 'tree-empty', textContent: '편지를 불러오지 못했어요.' }));
    },
  );
  $('tree-form').onsubmit = async (e) => {
    e.preventDefault();
    const text = $('tree-text').value.trim();
    if (!text) return ($('tree-msg').textContent = '내용을 적어 주세요.');
    $('tree-send').disabled = true;
    try {
      await push(ref(db, 'tree/notes'), { uid, name, text: text.slice(0, TREE_TEXT_MAX), color, at: serverTimestamp() });
      $('tree-text').value = '';
      $('tree-len').textContent = `0/${TREE_TEXT_MAX}`;
      $('tree-msg').textContent = '';
      $('tree-list').scrollTop = 0;
    } catch (err) {
      console.error(err);
      $('tree-msg').textContent = '붙이지 못했어요. 잠시 후 다시 시도해 주세요.';
    } finally {
      $('tree-send').disabled = false;
    }
  };
  m.hidden = false;
  // E 키로 열었을 때 그 'e'가 입력칸에 찍히지 않도록 키 입력이 끝난 뒤에 커서를 옮긴다
  setTimeout(() => $('tree-text').focus(), 0);
  return new Promise((resolve) => {
    finish = () => {
      finish = null;
      unsub();
      $('tree-form').onsubmit = null;
      if (m.contains(document.activeElement)) document.activeElement.blur(); // 닫은 뒤 방향키가 게임으로 가도록
      m.hidden = true;
      resolve();
    };
  });
}

export function closeTree() {
  finish?.();
}
