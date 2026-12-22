// 크리스마스 이벤트 창들: 방 책장의 책(문제·답), 찢어진 종이 모음·합치기
import { loadQuestion, submitAnswer, hasPiece, pieceCount, getProgress, combinePaper, loadPaperText, ROOMS } from './event.js';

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
    $('book-room').textContent = `방 ${n}의 책`;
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
