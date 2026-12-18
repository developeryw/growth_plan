// 로비에 들어오면 띄우는 "새 소식" 창.
// 내용은 관리자 화면에서 고친 DB의 news 를 쓰고, 아직 한 번도 올린 적이 없으면 src/data/news.json 을 쓴다.
// [다시 보지 않기]를 누르면 이 브라우저에서는 같은 소식(id)을 다시 띄우지 않는다.
// 관리자가 [새 소식으로 올리기]를 하면 id가 바뀌어, 전에 [다시 보지 않기]를 누른 사람에게도 한 번 다시 뜬다.
import { loadNews } from '../net/news.js';

const $ = (id) => document.getElementById(id);
const HIDE_KEY = 'gp-news-hidden';
const m = $('news');
let finish = null;
let shownThisVisit = false; // 방에 갔다 와도 한 번 접속에 한 번만

function hiddenId() {
  try {
    return localStorage.getItem(HIDE_KEY);
  } catch {
    return null;
  }
}

m.addEventListener('keydown', (e) => {
  e.stopPropagation(); // 누른 키가 게임으로 넘어가지 않게
  if (e.key === 'Escape') finish?.();
});
$('news-ok').onclick = () => finish?.();
$('news-hide').onclick = () => {
  try {
    localStorage.setItem(HIDE_KEY, news.id);
  } catch {
    /* 저장이 막힌 브라우저면 이번만 닫는다 */
  }
  finish?.();
};

let news = null;

// 띄울 소식이 있으면 창을 열고 닫힐 때까지 기다린다. 띄울 게 없으면 바로 false
export async function showNewsIfNeeded(db) {
  if (shownThisVisit) return false;
  shownThisVisit = true; // 불러오는 동안 또 부르지 않도록 먼저 표시
  news = await loadNews(db);
  if (!news?.id || news.hidden || hiddenId() === news.id) return false;
  $('news-title').textContent = news.title;
  $('news-list').replaceChildren(
    ...(news.items || []).map((item) => {
      const li = document.createElement('li');
      const b = document.createElement('b');
      b.textContent = item.name;
      li.append(b);
      if (item.desc) li.append(` — ${item.desc}`);
      return li;
    }),
  );
  $('news-footer').textContent = news.footer || '';
  m.hidden = false;
  $('news-ok').focus();
  return new Promise((resolve) => {
    finish = () => {
      finish = null;
      if (m.contains(document.activeElement)) document.activeElement.blur(); // 닫은 뒤 방향키가 게임으로 가도록
      m.hidden = true;
      resolve(true);
    };
  });
}
