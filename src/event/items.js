// 크리스마스 이벤트 꾸미기 아이템 (지하실 옷장에서 고른다, 색은 바꿀 수 없음)
// 그림은 scripts/make-art.js → public/assets/sprites/items/
//   item-*.png : 24×32 칸 (캐릭터보다 좌우 4px, 위 8px 크다), suit-*.png : 옷 대신 입는 16×24 칸
// 입은 것은 users/{uid}/items = { head, face, back, set } 에 저장 → 다른 사람에게도 보인다
import { isEventOn } from './event.js';

export const ITEMS = [
  { id: 'sunglasses', name: '선글라스', slot: 'face', parts: { face: 'item-sunglasses' } },
  { id: 'band-sunflower', name: '해바라기 머리띠', slot: 'head', parts: { head: 'item-band-sunflower' } },
  { id: 'band-pinwheel', name: '바람개비 머리띠', slot: 'head', parts: { head: 'item-band-pinwheel' } },
  { id: 'band-heart', name: '하트 머리띠', slot: 'head', parts: { head: 'item-band-heart' } },
  { id: 'tangerine', name: '귤', slot: 'head', parts: { head: 'item-tangerine' } },
  { id: 'wings', name: '날개', slot: 'back', parts: { back: 'item-wings' } },
  { id: 'backpack', name: '백팩', slot: 'back', parts: { back: 'item-backpack' } },
  {
    id: 'santa',
    name: '산타복 세트',
    slot: 'set',
    parts: { suit: 'santa', back: 'item-santa-bag', setFace: 'item-santa-beard', head: 'item-santa-hat' },
  },
  { id: 'rudolph', name: '루돌프복 세트', slot: 'set', parts: { suit: 'rudolph', setFace: 'item-rudolph-nose', head: 'item-rudolph-antlers' } },
];
export const ITEM_BY_ID = Object.fromEntries(ITEMS.map((i) => [i.id, i]));
export const SLOT_NAMES = { head: '머리', face: '얼굴', back: '등', set: '세트' };

// 그림 파일 (PreloadScene에서 읽는다)
export const ITEM_SHEETS = [...new Set(ITEMS.flatMap((i) => Object.entries(i.parts).filter(([k]) => k !== 'suit').map(([, v]) => v)))];
export const SUIT_SHEETS = ['santa', 'rudolph'].flatMap((s) => ['male', 'female'].map((g) => `suit-${s}-${g}`));

// 그리는 층 (아래 → 위)
export const LAYERS = ['back', 'setFace', 'face', 'head'];

// 입은 것 → 층마다 그림 이름 { suit, back, setFace, face, head }. 이벤트가 끝나면 아무것도 없음
export function resolveItems(items) {
  if (!items || !isEventOn()) return {};
  const set = ITEM_BY_ID[items.set];
  const pick = (slot) => ITEM_BY_ID[items[slot]]?.parts[slot];
  return {
    suit: set?.parts.suit,
    back: set?.parts.back ?? pick('back'),
    setFace: set?.parts.setFace,
    face: pick('face'),
    head: set?.parts.head ?? pick('head'),
  };
}

// 옷장에서 하나를 눌렀을 때: 입고 있으면 벗고, 아니면 입는다.
// 머리 자리는 하나만 (세트의 모자·뿔도 머리 자리), 산타 세트의 가방은 등 자리를 쓴다
export function toggleItem(items, id) {
  const it = ITEM_BY_ID[id];
  const next = { ...(items || {}) };
  if (next[it.slot] === id) delete next[it.slot];
  else {
    next[it.slot] = id;
    if (it.slot === 'set') {
      if (it.parts.head) delete next.head;
      if (it.parts.back) delete next.back;
    } else {
      const set = ITEM_BY_ID[next.set];
      if (set?.parts[it.slot]) delete next.set; // 세트가 쓰던 자리를 고르면 세트를 벗는다
    }
  }
  return Object.keys(next).length ? next : null;
}
