// 그림·맵 주소 끝에 배포 번호를 붙인다 (예: assets/tilesets/lobby.png?v=1764...).
// 새로 배포하면 주소가 바뀌므로 브라우저가 예전에 저장해 둔 그림 대신 새 그림을 받아 온다.
// __BUILD_ID__는 vite.config.js가 빌드할 때 채워 준다.
export function assetUrl(path) {
  return `${path}?v=${__BUILD_ID__}`;
}
