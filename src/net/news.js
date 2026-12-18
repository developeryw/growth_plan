// 새 소식 팝업 내용 읽기 (로비와 관리자 화면이 함께 쓴다)
// DB의 news 가 있으면 그것을, 관리자가 한 번도 올린 적이 없으면 src/data/news.json 을 쓴다.
import { ref, get } from 'firebase/database';
import fileNews from '../data/news.json';

// 지금 띄울 소식: DB(news) → 없으면 파일. 관리자가 [팝업 내리기]를 했으면 hidden
export async function loadNews(db) {
  if (!db) return fileNews;
  try {
    const v = (await get(ref(db, 'news'))).val();
    return v ? { ...v, items: Object.values(v.items || {}) } : fileNews;
  } catch (err) {
    console.warn('새 소식을 불러오지 못했어요 (보안 규칙 확인)', err);
    return fileNews;
  }
}

