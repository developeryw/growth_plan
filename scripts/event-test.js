// 크리스마스 이벤트를 내 컴퓨터에서만 테스트한다: npm run event-test
// 1) Firebase 에뮬레이터(가짜 DB)를 켜고  2) .event-local.json의 문제·정답·비밀 문구를 넣고  3) 사이트를 띄운다
// 실제 사이트·실제 Firebase에는 아무것도 바꾸지 않는다. 끝낼 때는 Ctrl + C
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { normalizeAnswer } from '../src/event/event.js';

const DB = 'http://127.0.0.1:9000';
const NS = 'ns=demo-growth-default-rtdb';
const children = [];
const stopAll = () => {
  for (const c of children) c.kill('SIGINT');
  setTimeout(() => process.exit(0), 1500);
};
process.on('SIGINT', stopAll);

const local = JSON.parse(fs.readFileSync(new URL('../.event-local.json', import.meta.url), 'utf8'));

console.log('🔧 에뮬레이터를 켜는 중… (처음엔 30초쯤 걸려요)');
const emu = spawn('npm', ['run', 'emulators'], { stdio: ['ignore', 'pipe', 'inherit'] });
children.push(emu);
await new Promise((resolve, reject) => {
  emu.stdout.on('data', (d) => {
    if (String(d).includes('All emulators ready')) resolve();
  });
  emu.on('exit', () => reject(new Error('에뮬레이터가 켜지지 않았어요. 위 메시지를 확인해 주세요 (Java 필요).')));
});

// 에뮬레이터 DB에 이벤트 내용 넣기 (owner = 에뮬레이터 전용 관리자 권한)
const put = (path, value) =>
  fetch(`${DB}/${path}.json?${NS}`, { method: 'PUT', headers: { Authorization: 'Bearer owner' }, body: JSON.stringify(value) }).then((r) => {
    if (!r.ok) throw new Error(`${path} 저장 실패 ${r.status}`);
  });
await put('event/questions', local.questions);
await put('event/answers', Object.fromEntries(Object.entries(local.answers).map(([n, a]) => [n, normalizeAnswer(a)])));
await put('event/secrets/paper', local.paper);
await put('event/secrets/treeNote', local.treeNote);
await put('event/secrets/shelf', local.shelf.books);
await put('event/answers/shelf', local.shelf.answer);
await put('event/secrets/basement', { welcome: local.basementWelcome });
console.log('✅ 이벤트 문제·정답·비밀 문구를 테스트용 DB에 넣었어요.');

const vite = spawn('npx', ['vite', '--port', '5173', ...(process.env.NO_OPEN ? [] : ['--open', '/?emu'])], { stdio: 'inherit' });
children.push(vite);
console.log(`
🎄 테스트 사이트:   http://localhost:5173/?emu
🛠  테스트 관리자:   http://localhost:5173/admin/?emu
   (여러 사람처럼 해 보려면 다른 브라우저나 시크릿 창으로 같은 주소를 열어요)
   끝내려면 이 터미널에서 Ctrl + C
`);
