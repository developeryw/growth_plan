// 사이트 잠시 닫기 스위치
//   on: true  → 첫 화면에 안내 창만 띄우고 게임·접속을 시작하지 않는다 (관리자 화면 /admin/ 은 그대로 열림)
//   on: false → 평소처럼 영업
// 바꾼 뒤 main 브랜치에 push하면 1분쯤 뒤 사이트에 반영된다
export const SITE_CLOSED = {
  on: true,
  message: '운영자 멘탈 이슈로 잠시 영업을 중단합니다.\n곧 만나요~',
};
