// 게임 전시관 소개 카드: 제목·만든 사람·소개·스크린샷 + [플레이] (새 탭)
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

// 스크린샷: 인터넷 주소(https://...)나 public 폴더 안 경로(assets/showcase/그림.png)
function imageUrl(image) {
  if (!image) return null;
  if (/^https?:/i.test(image)) return safeUrl(image);
  return assetUrl(image.replace(/^\/+/, ''));
}

// 카드를 띄우고, 닫히면 끝나는 Promise
export function openGameCard(game, teamName) {
  finish?.();
  $('showcase-title').textContent = game.title;
  $('showcase-maker').textContent = [teamName, game.maker].filter(Boolean).join(' · ');
  $('showcase-desc').textContent = game.desc || '';
  $('showcase-desc').hidden = !game.desc;
  const img = $('showcase-image');
  const src = imageUrl(game.image);
  img.hidden = !src;
  if (src) {
    img.src = src;
    img.alt = `${game.title} 스크린샷`;
  } else img.removeAttribute('src');

  const url = safeUrl(game.url);
  const play = $('showcase-play');
  play.disabled = !url;
  play.textContent = url ? '▶ 플레이' : '링크 준비 중';
  $('showcase-note').textContent = url ? '새 탭에서 게임이 열려요. 구글 로그인이 필요할 수 있어요.' : '아직 게임 링크가 없어요.';
  // 클릭한 그 순간에 열어야 팝업 차단에 걸리지 않는다
  play.onclick = () => {
    if (!openGameTab(url)) $('showcase-note').textContent = '팝업이 차단됐어요. 주소창 오른쪽의 팝업 허용을 눌러 주세요.';
  };

  m.hidden = false;
  (url ? play : $('showcase-close')).focus();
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

export function closeGameCard() {
  finish?.();
}
