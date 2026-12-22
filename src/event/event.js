// 크리스마스 이벤트: 기간, 내 진행 상황, 문제·정답 확인
// 정답·비밀 문구는 코드에 없다. DB의 event/answers(아무도 못 읽음)와 보안 규칙이 정답인지 확인하고,
// 비밀 문구(event/secrets)는 그 단계를 푼 사람만 읽을 수 있다.
import { ref, get, set, onValue } from 'firebase/database';

// 2026-12-31 23:59까지 (= 2027-01-01 00:00 한국 시간에 끝남). 보안 규칙에도 같은 시각이 있다
export const EVENT_END = Date.UTC(2026, 11, 31, 15, 0, 0);
export const ROOMS = [1, 2, 3, 4];

export const isEventOn = () => Date.now() < EVENT_END;

// 답 비교용: 띄어쓰기·대소문자·문장부호를 무시한다 (관리자 화면에서 정답을 저장할 때도 같은 방식)
export function normalizeAnswer(text) {
  return String(text || '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\s.,!?~'"·\-_]/g, '')
    .slice(0, 40);
}

let session = null;
let progress = {}; // { rooms: { 1: '...', ... }, combined: true }
const listeners = new Set();

// 접속 후 한 번 부른다: 내 진행 상황을 구독 (작은 데이터)
export function startEvent(s) {
  if (!s || !isEventOn()) return;
  session = s;
  onValue(
    ref(s.db, `event/progress/${s.uid}`),
    (snap) => {
      progress = snap.val() || {};
      listeners.forEach((fn) => fn(progress));
    },
    (err) => console.warn('이벤트 진행 상황을 불러오지 못했어요 (보안 규칙 확인)', err),
  );
}

export const eventReady = () => Boolean(session) && isEventOn();
export const getProgress = () => progress;
export const pieceCount = (p = progress) => ROOMS.filter((n) => p.rooms?.[n]).length;
export const hasPiece = (n) => Boolean(progress.rooms?.[n]);

export function onProgress(fn) {
  listeners.add(fn);
  fn(progress);
  return () => listeners.delete(fn);
}

// 방 n의 책에 적힌 문제 (모두 읽을 수 있음)
export async function loadQuestion(n) {
  return (await get(ref(session.db, `event/questions/${n}`))).val();
}

// 답 내기: 보안 규칙이 정답과 같을 때만 저장을 허락한다 → 저장되면 정답
export async function submitAnswer(n, text) {
  const answer = normalizeAnswer(text);
  if (!answer) return false;
  try {
    await set(ref(session.db, `event/progress/${session.uid}/rooms/${n}`), answer);
    return true;
  } catch (err) {
    if (String(err.code || err.message).toLowerCase().includes('permission')) return false;
    throw err;
  }
}

// 찢어진 종이 4장을 합친다 → 합친 사람만 비밀 문구를 읽을 수 있다
export async function combinePaper() {
  await set(ref(session.db, `event/progress/${session.uid}/combined`), true);
}

export async function loadPaperText() {
  return (await get(ref(session.db, 'event/secrets/paper'))).val(); // { line1, line2 }
}

// ── 2단계: 트리 비밀 쪽지, 로비 비밀 책장, 지하실 ──
// 종이를 합친 사람만 읽을 수 있는 트리 쪽지
export async function loadTreeNote() {
  return (await get(ref(session.db, 'event/secrets/treeNote'))).val();
}

// 비밀 책장 가운데 책 4권에 적힌 숫자 (예: "6251")
export async function loadShelfBooks() {
  return (await get(ref(session.db, 'event/secrets/shelf'))).val();
}

// 책을 놓은 순서(예: "2165")가 비밀번호와 같으면 보안 규칙이 저장을 허락한다 → 지하실 열림
export async function tryShelfOrder(order) {
  try {
    await set(ref(session.db, `event/progress/${session.uid}/basement`), order);
    return true;
  } catch (err) {
    if (String(err.code || err.message).toLowerCase().includes('permission')) return false;
    throw err;
  }
}

export const basementOpen = () => isEventOn() && Boolean(progress.basement);

// 지하실을 연 사람만 읽을 수 있는 환영 문구
export async function loadBasementWelcome() {
  return (await get(ref(session.db, 'event/secrets/basement/welcome'))).val();
}

// ── 3단계: 꾸미기 아이템 저장 (users/{uid}/items, 지하실을 연 사람만) ──
export function saveItems(items) {
  return set(ref(session.db, `users/${session.uid}/items`), items || null);
}
