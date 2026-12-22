// 크리스마스 이벤트 창들: 방 책장의 책(문제·답), 찢어진 종이 모음·합치기
import {
  loadQuestion,
  submitAnswer,
  hasPiece,
  pieceCount,
  getProgress,
  combinePaper,
  loadPaperText,
  loadShelfBooks,
  tryShelfOrder,
  loadBasementWelcome,
  ROOMS,
} from './event.js';
import { ITEMS, SLOT_NAMES, toggleItem } from './items.js';
import { assetUrl } from '../assetUrl.js';

const $ = (id) => document.getElementById(id);

// 창 하나를 띄우고 닫힐 때까지 기다리는 공통 처리
function modal(id, setup) {
  const m = $(id);
  return new Promise((resolve) => {
    let cleanup = null;
    const close = () => {
      m.removeEventListener('keydown', onKey);
      m.removeEventListener('click', onClick);
      cleanup?.();
      if (m.contains(document.activeElement)) document.activeElement.blur(); // 닫은 뒤 방향키가 게임으로 가도록
      m.hidden = true;
      resolve();
    };
    const onKey = (e) => {
      e.stopPropagation(); // 누른 키가 게임으로 넘어가지 않게
      if (e.key === 'Escape') close();
    };
    const onClick = (e) => e.target === m && close();
    m.addEventListener('keydown', onKey);
    m.addEventListener('click', onClick);
    m.hidden = false;
    m.focus();
    cleanup = setup(close);
  });
}

// ── 방 책장의 책: 왼쪽 문제, 오른쪽 답 ──
let lastWrongAt = 0;
export function openBook(n) {
  return modal('book', (close) => {
    $('book-question').textContent = '책을 펼치는 중…';
    $('book-msg').textContent = '';
    $('book-close').onclick = close;
    const showSolved = () => {
      $('book-answer-box').hidden = true;
      $('book-solved').hidden = false;
      $('book-solved-count').textContent = `찢어진 종이 ${pieceCount()}/4`;
      $('book-piece').replaceChildren(pieceEl(n));
      $('book-close').focus(); // 답 칸이 사라져도 Esc·Enter로 책을 덮을 수 있게
    };
    $('book-answer-box').hidden = false;
    $('book-solved').hidden = true;
    if (hasPiece(n)) showSolved();
    loadQuestion(n)
      .then((q) => ($('book-question').textContent = q || '아직 아무것도 적혀 있지 않아요.'))
      .catch(() => ($('book-question').textContent = '책을 펼치지 못했어요.'));
    const input = $('book-input');
    input.value = '';
    if (!hasPiece(n)) setTimeout(() => input.focus(), 0); // R 키 입력이 끝난 뒤에
    $('book-form').onsubmit = async (e) => {
      e.preventDefault();
      if (!input.value.trim()) return ($('book-msg').textContent = '답을 적어 주세요.');
      // 마구 넣어 보는 것을 막기 위해 틀리면 3초 쉬기
      const wait = Math.ceil((lastWrongAt + 3000 - Date.now()) / 1000);
      if (wait > 0) return ($('book-msg').textContent = `${wait}초 뒤에 다시 해 보세요.`);
      $('book-send').disabled = true;
      try {
        if (await submitAnswer(n, input.value)) {
          showSolved();
          $('book-solved').classList.add('pop');
          setTimeout(() => $('book-solved').classList.remove('pop'), 600);
        } else {
          lastWrongAt = Date.now();
          $('book-msg').textContent = '틀렸어요. 다시 생각해 보세요!';
          input.select();
        }
      } catch (err) {
        console.error(err);
        $('book-msg').textContent = '확인하지 못했어요. 잠시 후 다시 해 보세요.';
      } finally {
        $('book-send').disabled = false;
      }
    };
    return () => ($('book-form').onsubmit = null);
  });
}

// ── 찢어진 종이 모양: 한 장을 가운데에서 들쭉날쭉하게 4조각으로 ──
// 세로로 찢긴 선(x가 조금씩 흔들림)과 가로로 찢긴 선(y가 흔들림)이 가운데(50,50)에서 만난다
const V = [[50, 0], [46, 9], [53, 18], [47, 28], [52, 38], [48, 45], [50, 50], [54, 58], [47, 67], [52, 77], [46, 88], [51, 100]];
const H = [[0, 50], [8, 46], [17, 53], [26, 47], [35, 54], [43, 48], [50, 50], [58, 45], [67, 53], [76, 47], [85, 54], [93, 48], [100, 51]];
const vTop = V.slice(0, 7); // 위쪽 절반 (y 0 → 50)
const vBottom = V.slice(6); // 아래쪽 절반 (y 50 → 100)
const hLeft = H.slice(0, 7); // 왼쪽 절반 (x 0 → 50)
const hRight = H.slice(6); // 오른쪽 절반 (x 50 → 100)
const rev = (a) => [...a].reverse();
const SHAPES = {
  1: [[0, 0], ...vTop, ...rev(hLeft)], // 왼쪽 위
  2: [...vTop, ...hRight, [100, 0]], // 오른쪽 위
  3: [...hLeft, ...vBottom, [0, 100]], // 왼쪽 아래
  4: [...hRight, [100, 100], ...rev(vBottom)], // 오른쪽 아래
};
const clip = (n) => `polygon(${SHAPES[n].map(([x, y]) => `${x}% ${y}%`).join(', ')})`;

function pieceEl(n, extraClass = '') {
  const d = document.createElement('div');
  d.className = `torn piece-${n} ${extraClass}`;
  d.style.clipPath = clip(n);
  return d;
}

// ── 찢어진 종이 모음: 4장을 모으면 [합치기] → 비밀 문구 ──
export function openPaper() {
  return modal('paper', (close) => {
    $('paper-close').onclick = close;
    const board = $('paper-board');
    const render = async () => {
      const p = getProgress();
      const count = pieceCount(p);
      board.classList.toggle('joined', Boolean(p.combined));
      board.replaceChildren(...ROOMS.map((n) => pieceEl(n, hasPiece(n) ? '' : 'missing')));
      $('paper-text').hidden = true;
      $('paper-desc').textContent = p.combined
        ? '찢어진 종이를 합쳤어요.'
        : count < 4
          ? `단체 게임방 책장의 책 문제를 풀면 찢어진 종이를 얻을 수 있어요. (${count}/4)`
          : '종이 4장을 모두 모았어요! 합쳐 볼까요?';
      $('paper-join').hidden = Boolean(p.combined);
      $('paper-join').disabled = count < 4;
      if (p.combined) await showText();
    };
    const showText = async () => {
      try {
        const t = await loadPaperText();
        $('paper-line1').textContent = t?.line1 || '';
        $('paper-line2').textContent = t?.line2 || '';
        $('paper-text').hidden = false;
      } catch (err) {
        console.error(err);
        $('paper-desc').textContent = '글씨를 읽지 못했어요. 잠시 후 다시 열어 보세요.';
      }
    };
    $('paper-join').onclick = async () => {
      $('paper-join').disabled = true;
      try {
        await combinePaper();
        board.classList.add('joined'); // 조각이 가운데로 모이는 움직임 (CSS)
        $('paper-join').hidden = true;
        $('paper-desc').textContent = '찢어진 종이를 합쳤어요.';
        setTimeout(showText, 900);
      } catch (err) {
        console.error(err);
        $('paper-desc').textContent = '합치지 못했어요. 잠시 후 다시 해 보세요.';
        $('paper-join').disabled = false;
      }
    };
    render();
    return () => ($('paper-join').onclick = null);
  });
}

// ── 로비 비밀 책장: 가운데 색이 다른 책 4권을 끌어서 순서를 바꾼다 ──
// 순서가 비밀번호와 맞으면(보안 규칙이 확인) true로 끝난다. 그냥 닫으면 false
const SPECIAL_COLORS = ['#c43a3a', '#2f8a4a', '#d4ad3a', '#3a6ac8'];
const DULL = ['#5a3a2a', '#3f4a3a', '#4a3a50', '#5a4a2a', '#3a4450', '#603030', '#4a4030'];
function plainBooks(count, seed) {
  return Array.from({ length: count }, (_, i) => {
    const b = document.createElement('div');
    b.className = 'pbook';
    b.style.background = DULL[(i * 3 + seed) % DULL.length];
    b.style.height = `${78 + ((i * 7 + seed * 5) % 5) * 6}%`;
    b.style.width = `${14 + ((i * 5 + seed) % 3) * 3}px`;
    return b;
  });
}

export function openShelf() {
  let solved = false;
  return modal('shelf', (close) => {
    $('shelf-close').onclick = close;
    $('shelf-msg').textContent = '';
    const row = $('shelf-special');
    row.replaceChildren();
    $('shelf-left').replaceChildren(...plainBooks(7, 1));
    $('shelf-right').replaceChildren(...plainBooks(7, 4));
    let books = []; // [{ digit, color }]
    let lastTried = '';
    let busy = false;

    const render = () => {
      row.replaceChildren(
        ...books.map((b, i) => {
          const el = document.createElement('div');
          el.className = 'sbook';
          el.style.background = b.color;
          el.innerHTML = '<span class="digit"></span><span class="band"></span><span class="band b2"></span>';
          el.querySelector('.digit').textContent = b.digit;
          el.addEventListener('pointerdown', (e) => startDrag(e, el, i));
          return el;
        }),
      );
    };

    const check = async () => {
      const order = books.map((b) => b.digit).join('');
      if (busy || order === lastTried) return;
      lastTried = order;
      busy = true;
      try {
        if (await tryShelfOrder(order)) {
          solved = true;
          $('shelf-msg').textContent = '딸깍…';
          row.classList.add('solved');
          setTimeout(close, 700);
        }
      } catch (err) {
        console.error(err);
      } finally {
        busy = false;
      }
    };

    // 끌기: 누른 책을 좌우로 움직이고, 놓은 자리로 순서를 바꾼다
    const startDrag = (e, el, index) => {
      if (solved) return;
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      const step = el.offsetWidth + 6; // 책 너비 + 간격
      const x0 = e.clientX;
      el.classList.add('dragging');
      const target = (dx) => Math.max(0, Math.min(books.length - 1, index + Math.round(dx / step)));
      const move = (ev) => {
        const dx = ev.clientX - x0;
        el.style.transform = `translate(${dx}px, -6px)`;
        [...row.children].forEach((c, i) => c.classList.toggle('drop-here', c !== el && i === target(dx)));
      };
      const up = (ev) => {
        el.removeEventListener('pointermove', move);
        el.removeEventListener('pointerup', up);
        el.removeEventListener('pointercancel', up);
        const to = target(ev.clientX - x0);
        const [b] = books.splice(index, 1);
        books.splice(to, 0, b);
        render();
        if (to !== index) check();
      };
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    };

    row.classList.remove('solved');
    loadShelfBooks()
      .then((digits) => {
        books = String(digits || '').split('').map((digit, i) => ({ digit, color: SPECIAL_COLORS[i % 4] }));
        lastTried = books.map((b) => b.digit).join('');
        render();
      })
      .catch((err) => {
        console.error(err);
        $('shelf-msg').textContent = '책장을 살펴보지 못했어요.';
      });
    return () => {};
  }).then(() => solved);
}

// ── 지하실 환영 안내 ──
const WELCOME_HIDDEN_KEY = 'gp-basement-welcome-hidden';
export const basementWelcomeHidden = () => localStorage.getItem(WELCOME_HIDDEN_KEY) === '1';

export function openBasementWelcome() {
  return modal('bwelcome', (close) => {
    $('bwelcome-ok').onclick = close;
    // 다시 보지 않기: 이 브라우저에서는 지하실 환영 안내를 더 띄우지 않는다
    $('bwelcome-hide').onclick = () => {
      localStorage.setItem(WELCOME_HIDDEN_KEY, '1');
      close();
    };
    $('bwelcome-text').textContent = '…';
    loadBasementWelcome()
      .then((t) => ($('bwelcome-text').textContent = t || '지하실에 오신 것을 환영합니다!'))
      .catch(() => ($('bwelcome-text').textContent = '지하실에 오신 것을 환영합니다!'));
    setTimeout(() => $('bwelcome-ok').focus(), 0);
    return () => {};
  });
}

// ── 아이템 옷장 (지하실): 누르면 바로 입고 벗는다. onChange(items)로 알린다 ──
let closeWardrobeNow = null;
// 지하실을 나갈 때 옷장 창이 열려 있으면 닫는다
export const closeWardrobe = () => closeWardrobeNow?.();

export function openWardrobe(current, gender, onChange) {
  let items = current || null;
  return modal('wardrobe', (close) => {
    closeWardrobeNow = close;
    $('wardrobe-close').onclick = close;
    const render = () => {
      const groups = ['head', 'face', 'back', 'set'];
      $('wardrobe-list').replaceChildren(
        ...groups.flatMap((slot) => {
          const title = document.createElement('div');
          title.className = 'wardrobe-slot';
          title.textContent = SLOT_NAMES[slot] + (slot === 'head' ? ' (하나만)' : '');
          const grid = document.createElement('div');
          grid.className = 'wardrobe-grid';
          grid.append(
            ...ITEMS.filter((it) => it.slot === slot).map((it) => {
              const b = document.createElement('button');
              b.type = 'button';
              b.className = 'witem' + (items?.[slot] === it.id ? ' on' : '');
              b.append(itemPreview(it, gender));
              const label = document.createElement('span');
              label.textContent = it.name;
              b.append(label);
              b.onclick = () => change(toggleItem(items, it.id));
              return b;
            }),
          );
          return [title, grid];
        }),
      );
    };
    const change = (next) => {
      items = next;
      render();
      onChange(items);
    };
    $('wardrobe-clear').onclick = () => change(null);
    render();
    return () => (closeWardrobeNow = null);
  });
}

// 옷장 그림: 내 아바타(성별)가 그 아이템을 입은 모습. 등 아이템은 뒷모습으로 보여 준다
const imgCache = {};
function loadImg(file) {
  imgCache[file] ??= new Promise((ok) => {
    const im = new Image();
    im.onload = () => ok(im);
    im.src = assetUrl(`assets/sprites/${file}.png`);
  });
  return imgCache[file];
}
function itemPreview(it, gender) {
  const S = 2; // 2배 크기
  const row = it.slot === 'back' ? 3 : 0;
  const c = document.createElement('canvas');
  c.className = 'pic';
  c.width = 24 * S;
  c.height = 32 * S;
  const outfit = it.parts.suit ? `items/suit-${it.parts.suit}-${gender}` : `outfit-${gender}`;
  // 아래 → 위 순서: 몸, 옷, 아이템 (아이템 그림 칸은 몸보다 좌우 4px, 위 8px 크다)
  const layers = [
    [`body-${gender}`, 16, 24, 4, 8],
    [outfit, 16, 24, 4, 8],
    ...['back', 'setFace', 'face', 'head'].filter((k) => it.parts[k]).map((k) => [`items/${it.parts[k]}`, 24, 32, 0, 0]),
  ];
  Promise.all(layers.map((l) => loadImg(l[0]))).then((imgs) => {
    const ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    imgs.forEach((im, i) => {
      const [, w, h, ox, oy] = layers[i];
      ctx.drawImage(im, 0, row * h, w, h, ox * S, oy * S, w * S, h * S);
    });
  });
  return c;
}
