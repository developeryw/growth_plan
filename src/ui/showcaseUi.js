// 게임 전시관 오락기 창: 그 조의 게임 목록 (제목·만든 사람·소개·스크린샷 + [플레이])
import { openGameTab, safeUrl } from './gameMenu.js';
import { assetUrl } from '../assetUrl.js';

const $ = (id) => document.getElementById(id);
const m = $('showcase-card');
let finish = null;

m.addEventListener('keydown', (e) => {
  e.stopPropagation(); // 누른 키가 게임으로 넘어가지 않게
  if (e.key === 'Escape') finish?.();
});
$('showcase-close').onclick = () => finish?.();

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text != null) e.textContent = text; // 글자는 textContent로 (HTML로 해석되지 않게)
  return e;
}

// 스크린샷: 인터넷 주소(https://...)나 public 폴더 안 경로(assets/showcase/그림.png)
function imageUrl(image) {
  if (!image) return null;
  if (/^https?:/i.test(image)) return safeUrl(image);
  return assetUrl(image.replace(/^\/+/, ''));
}

function gameItem(game) {
  const item = el('div', 'sc-item');
  const src = imageUrl(game.image);
  if (src) {
    const img = el('img', 'sc-thumb');
    img.src = src;
    img.alt = `${game.title} 스크린샷`;
    item.append(img);
  }
  const info = el('div', 'sc-info');
  info.append(el('div', 'sc-title', game.title));
  info.append(el('div', 'sc-maker', `만든 사람: ${game.maker || '모름'}`));
  if (game.desc) info.append(el('div', 'sc-desc', game.desc));
  item.append(info);

  const url = safeUrl(game.url);
  const play = el('button', 'primary sc-play', url ? '▶ 플레이' : '준비 중');
  play.type = 'button';
  play.disabled = !url;
  // 클릭한 그 순간에 열어야 팝업 차단에 걸리지 않는다
  play.onclick = () => {
    if (!openGameTab(url)) $('showcase-note').textContent = '팝업이 차단됐어요. 주소창 오른쪽의 팝업 허용을 눌러 주세요.';
  };
  item.append(play);
  return item;
}

// 창을 띄우고, 닫히면 끝나는 Promise
export function openTeamCard(teamName, games) {
  finish?.();
  $('showcase-title').textContent = `${teamName} 오락기`;
  $('showcase-count').textContent = `게임 ${games.length}개`;
  const list = $('showcase-list');
  list.replaceChildren(...(games.length ? games.map(gameItem) : [el('p', null, '아직 전시된 게임이 없어요.')]));
  list.scrollTop = 0;
  $('showcase-note').textContent = '새 탭에서 게임이 열려요. 구글 로그인이 필요할 수 있어요.';

  m.hidden = false;
  $('showcase-close').focus();
  return new Promise((resolve) => {
    finish = () => {
      finish = null;
      // 숨긴 창 안에 키보드 초점이 남으면 방향키가 게임으로 가지 않으므로 초점을 빼 준다
      if (m.contains(document.activeElement)) document.activeElement.blur();
      m.hidden = true;
      resolve();
    };
  });
}

export function closeTeamCard() {
  finish?.();
}
