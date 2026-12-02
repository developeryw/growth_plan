// 리액션 (단축키 0~9). 그림은 도트 아이콘 ico-{type} (src/ui/icons.js)
// type은 DB에 저장되는 이름이라 바꾸지 않는다. 화면에 보이는 이름은 label.
export const REACTIONS = [
  { key: '0', type: 'hello', label: '안녕하세요' },
  { key: '1', type: 'fighting', label: '파이팅' },
  { key: '2', type: 'hand', label: '손들기' },
  { key: '3', type: 'win', label: '축하해요' },
  { key: '4', type: 'lose', label: '슬퍼요' },
  { key: '5', type: 'clap', label: '박수' },
  { key: '6', type: 'think', label: '고민돼요' },
  { key: '7', type: 'heart', label: '하트' },
  { key: '8', type: 'again', label: '제발' },
  { key: '9', type: 'sleep', label: '피곤해요' },
];
export const REACTION_BY_TYPE = Object.fromEntries(REACTIONS.map((r) => [r.type, r]));
export const REACTION_MS = 3000; // '피곤해요'를 제외한 리액션 표시 시간
export const AFK_MS = 5 * 60 * 1000; // 5분 동안 입력이 없으면 자동으로 '피곤해요'(졸기)
