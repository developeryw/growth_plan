// 봇 부하 테스트: 가짜 사용자 여러 명이 동시에 접속해서 돌아다니고, 채팅하고, 방·전시관에 들어간다.
// 실제 사이트와 같은 코드(Session, AreaNet, tryEnter, RoomNet)를 그대로 쓴다.
//
// 사용법 (에뮬레이터 전용 — 실제 Firebase에는 접속하지 않는다):
//   1) npm run emulators            (다른 터미널에서 켜 두기)
//   2) npm run bots                 기본: 봇 30명, 2분
//      npm run bots -- --count 50 --minutes 1
//
// 확인하는 것:
//   - 동시 접속 중 오류가 없는지 (모든 저장·구독 실패를 센다)
//   - 같은 방에 여러 명이 동시에 들어가도 6명을 넘지 않는지 (트랜잭션)
//   - 끝나고 나갔을 때 로비·방·거울 데이터가 깨끗이 정리되는지
//   - 한 사람이 로비에서 받는 데이터 양 (무료 다운로드 한도 계산용)
import { initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously, connectAuthEmulator } from 'firebase/auth';
import { getDatabase, connectDatabaseEmulator, ref, get, remove, onChildAdded, onChildChanged, onChildRemoved, goOffline } from 'firebase/database';
import Session from '../src/net/Session.js';
import AreaNet from '../src/net/AreaNet.js';
import RoomNet, { tryEnter, ROOM_MAX } from '../src/net/RoomNet.js';
import { randomProfile, saveProfile } from '../src/data/profile.js';

const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? Number(process.argv[i + 1]) : def;
};
const COUNT = arg('count', 30);
const MINUTES = arg('minutes', 2);
const RUSH = Math.min(COUNT, 10); // 방 1에 동시에 들어가 보는 봇 수
const SHOWCASE = Math.min(Math.max(COUNT - RUSH, 0), 5); // 게임 전시관으로 가는 봇 수
const SPEED = 80; // 캐릭터 걷는 속도 (px/초) — Player.js 와 같게
const CONFIG = { apiKey: 'demo-key', projectId: 'demo-growth', databaseURL: 'http://127.0.0.1:9000?ns=demo-growth-default-rtdb' };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (a, b) => a + Math.random() * (b - a);
const errors = [];
const fail = (where) => (err) => {
  errors.push(`${where}: ${err?.code || err?.message || err}`);
};
process.on('unhandledRejection', fail('처리 안 된 오류'));

// ── 봇 한 명 ──
async function makeBot(i) {
  const app = initializeApp(CONFIG, `bot-${i}`);
  const auth = getAuth(app);
  const db = getDatabase(app);
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectDatabaseEmulator(db, '127.0.0.1', 9000);
  const { user } = await signInAnonymously(auth);
  const profile = { ...randomProfile(), name: `봇${i + 1}` };
  await saveProfile(db, user.uid, profile);
  const session = new Session(db, user.uid);
  session.start();
  return { i, db, uid: user.uid, session, profile, area: null, net: null, roomNet: null, x: 0, y: 0, stop: false };
}

// 영역(로비/전시관/방)에 들어가서 돌아다닌다. 실제 화면처럼 출발·방향 전환·정지 때와 걷는 중 1초마다 위치를 보낸다.
async function enterArea(bot, base, box) {
  bot.area = base;
  bot.x = Math.round(rand(box.x0, box.x1));
  bot.y = Math.round(rand(box.y0, box.y1));
  bot.net = new AreaNet(bot.session, base, { onJoin() {}, onUpdate() {}, onLeave() {}, onChat() {} });
  await bot.net.start({ x: bot.x, y: bot.y, dir: 'down', vx: 0, vy: 0, moving: false, seat: null, reaction: null, reactionAt: 0, playing: null, joinedAt: Date.now() });
  bot.session.setArea(base === 'lobby' ? 'lobby' : base === 'showcase' ? 'showcase' : `room${base.split('/')[1]}`);
  walk(bot, box).catch(fail(`봇${bot.i + 1} 걷기`));
}

async function walk(bot, box) {
  const net = bot.net;
  while (!bot.stop && bot.net === net) {
    // 목표를 하나 정해 8방향으로 걷는다
    const tx = rand(box.x0, box.x1);
    const ty = rand(box.y0, box.y1);
    const vx = Math.sign(Math.round((tx - bot.x) / 16));
    const vy = Math.sign(Math.round((ty - bot.y) / 16));
    const dir = vx < 0 ? 'left' : vx > 0 ? 'right' : vy < 0 ? 'up' : 'down';
    const len = Math.hypot(vx, vy) || 1;
    const ms = Math.min(Math.hypot(tx - bot.x, ty - bot.y) / SPEED, 3) * 1000;
    net.send({ x: Math.round(bot.x), y: Math.round(bot.y), vx, vy, dir, moving: vx !== 0 || vy !== 0 });
    for (let t = 0; t < ms && !bot.stop && bot.net === net; t += 1000) {
      const step = Math.min(1000, ms - t);
      await sleep(step);
      bot.x += ((vx / len) * SPEED * step) / 1000;
      bot.y += ((vy / len) * SPEED * step) / 1000;
      net.send({ x: Math.round(bot.x), y: Math.round(bot.y) }); // 걷는 중 1초마다 위치 보정
    }
    net.send({ x: Math.round(bot.x), y: Math.round(bot.y), vx: 0, vy: 0, moving: false });
    await sleep(rand(1000, 4000)); // 잠깐 멈춰 있기
    if (Math.random() < 0.15) await net.sendChat(bot.profile.name, `안녕하세요 ${Math.floor(rand(1, 100))}`).catch(fail(`봇${bot.i + 1} 채팅`));
    if (Math.random() < 0.1) net.send({ reaction: 'clap', reactionAt: Date.now() });
  }
}

async function leaveArea(bot) {
  const net = bot.net;
  bot.net = null;
  await net?.leave();
}

// ── 로비 한 명 분량의 받는 데이터 재기 (사람 한 명이 로비에 있을 때 받는 양) ──
function measureLobby(db) {
  let bytes = 0;
  const count = (s) => (bytes += JSON.stringify({ [s.key]: s.val() }).length);
  for (const path of ['lobby/players', 'lobby/chat', 'lobby/roomMembers', 'lobby/roomLocks', 'lobby/roomGames']) {
    const r = ref(db, path);
    onChildAdded(r, count, fail(`측정 ${path}`));
    onChildChanged(r, count, fail(`측정 ${path}`));
    onChildRemoved(r, () => (bytes += 20));
  }
  return () => bytes;
}

// ── 실행 ──
const LOBBY = { x0: 40, x1: 400, y0: 60, y1: 290 };
const SHOWCASE_BOX = { x0: 40, x1: 320, y0: 90, y1: 190 };
const ROOM_BOX = { x0: 40, x1: 210, y0: 50, y1: 160 };

console.log(`봇 ${COUNT}명 접속 중… (에뮬레이터)`);
const t0 = Date.now();
const bots = await Promise.all(Array.from({ length: COUNT }, (_, i) => makeBot(i)));
console.log(`- 로그인·프로필 저장: ${((Date.now() - t0) / 1000).toFixed(1)}초`);

// 측정용 관찰자 (로비에 서 있는 사람 1명 역할)
const observer = bots[0];
await Promise.all(bots.map((b) => enterArea(b, 'lobby', LOBBY)));
const lobbyBytes = measureLobby(observer.db);
const measureStart = Date.now();
console.log(`- 로비 입장 완료: ${bots.length}명`);

// 방 1에 RUSH명이 동시에 들어가 본다 → 6명만 성공해야 한다
await sleep(5000);
const rushers = bots.slice(1, 1 + RUSH);
const results = await Promise.all(
  rushers.map((b) =>
    tryEnter(b.session, 1, { x: 128, y: 160, dir: 'up', vx: 0, vy: 0, moving: false, seat: null, joinedAt: Date.now() }).catch((err) => {
      fail(`봇${b.i + 1} 방 입장`)(err);
      return { ok: false, reason: 'error' };
    }),
  ),
);
const entered = rushers.filter((_, k) => results[k].ok);
const reasons = results.filter((r) => !r.ok).map((r) => r.reason);
console.log(`- 방 1 동시 입장 ${RUSH}명 시도 → 성공 ${entered.length}명, 실패 ${reasons.length}명 (${[...new Set(reasons)].join(', ') || '-'})`);
for (const b of entered) {
  await leaveArea(b);
  await enterArea(b, 'rooms/1', ROOM_BOX);
  b.roomNet = new RoomNet(b.session, 1, { onHost() {}, onLocked() {}, onState() {}, onGame() {}, onInvite() {}, onVotes() {} });
  b.roomNet.start();
  b.roomNet.vote('semantle', true).catch(fail('투표'));
  if (Math.random() < 0.5) b.roomNet.vote('murdoku', true).catch(fail('투표'));
}
const roomPlayers = Object.keys((await get(ref(observer.db, 'rooms/1/players'))).val() || {}).length;
const host = (await get(ref(observer.db, 'rooms/1/host'))).val();
console.log(`- 방 1 실제 인원: ${roomPlayers}명 (최대 ${ROOM_MAX}), 방장: ${host ? bots.find((b) => b.uid === host)?.profile.name : '없음'}`);

// 게임 전시관으로 몇 명
const goers = bots.slice(1 + RUSH, 1 + RUSH + SHOWCASE);
for (const b of goers) {
  await leaveArea(b);
  await enterArea(b, 'showcase', SHOWCASE_BOX);
}
console.log(`- 게임 전시관 입장: ${goers.length}명`);

// 방장이 게임을 고르고, 투표를 초기화하고, 방장을 넘겨 본다
const hostBot = entered.find((b) => b.uid === host);
if (hostBot) {
  await hostBot.roomNet.play('semantle', 'https://semantle-ko.newsjel.ly/');
  await hostBot.roomNet.resetVotes();
  const next = entered.find((b) => b !== hostBot);
  if (next) await hostBot.roomNet.setHost(next.uid);
  const newHost = (await get(ref(observer.db, 'rooms/1/host'))).val();
  const mirror = (await get(ref(observer.db, 'lobby/roomGames/1'))).val();
  console.log(`- 방장 기능: 게임 선택(로비 표시: ${mirror}), 투표 초기화, 방장 넘기기 → ${newHost === next?.uid ? '성공' : '실패'}`);
  if (newHost !== next?.uid) errors.push('방장 넘기기 실패');
}

const runMs = MINUTES * 60000;
console.log(`- ${MINUTES}분 동안 돌아다니는 중…`);
await sleep(Math.max(runMs - (Date.now() - measureStart), 5000));

// ── 정리: 모두 나가기 ──
const minutes = (Date.now() - measureStart) / 60000;
const perMinute = lobbyBytes() / minutes;
for (const b of bots) b.stop = true;
for (const b of entered) {
  await leaveArea(b);
  const others = entered.filter((o) => o.roomNet && o !== b).length;
  await b.roomNet.leave({ last: others === 0 });
  b.roomNet = null;
}
await Promise.all(bots.filter((b) => b.net).map((b) => leaveArea(b)));
await sleep(1000);

// 봇이 남긴 것만 센다 (테스트 중에 브라우저로 같이 접속한 사람은 빼고)
const botIds = new Set(bots.map((b) => b.uid));
const left = async (path) => Object.keys((await get(ref(observer.db, path))).val() || {}).filter((k) => botIds.has(k)).length;
const leftover = {
  'lobby/players': await left('lobby/players'),
  'showcase/players': await left('showcase/players'),
  'rooms/1/players': await left('rooms/1/players'),
  'lobby/roomMembers/1': await left('lobby/roomMembers/1'),
};
// 봇 지우기: 프로필(users/{uid})까지 지워서 테스트 흔적을 남기지 않는다
await Promise.all(bots.map((b) => remove(ref(b.db, `users/${b.uid}`)).catch(fail(`봇${b.i + 1} 지우기`))));
// users 전체는 읽을 수 없으므로(보안 규칙) 봇마다 하나씩 확인한다
const usersLeft = (await Promise.all(bots.map((b) => get(ref(observer.db, `users/${b.uid}`))))).filter((snap) => snap.exists()).length;
leftover.users = usersLeft;
for (const b of bots) goOffline(b.db);

console.log('\n── 결과 ──');
console.log(`동시 접속: ${COUNT}명, ${minutes.toFixed(1)}분`);
console.log(`방 1 인원 제한: ${roomPlayers <= ROOM_MAX ? '지켜짐' : '깨짐!'} (${roomPlayers}/${ROOM_MAX})`);
console.log(`나간 뒤 남은 데이터: ${JSON.stringify(leftover)}`);
console.log(`봇 프로필 지우기: ${usersLeft === 0 ? '완료' : `${usersLeft}명 남음`}`);
console.log(`로비 1명이 받은 데이터(대략, 실제보다 많게 잡힘): 분당 약 ${(perMinute / 1024).toFixed(1)}KB (봇 ${COUNT - 1 - RUSH - SHOWCASE + 1}명이 로비에 있을 때)`);
const perDayMB = (perMinute * 60 * 2 * COUNT) / 1024 / 1024;
console.log(`→ ${COUNT}명이 하루 2시간씩 로비에 있으면 약 ${perDayMB.toFixed(0)}MB/일 (무료 한도 약 360MB/일)`);
console.log(`오류: ${errors.length}개`);
for (const e of [...new Set(errors)].slice(0, 20)) console.log(`  - ${e}`);
if (roomPlayers > ROOM_MAX) errors.push('방 인원 초과');
if (Object.values(leftover).some((n) => n > 0)) errors.push('정리 안 된 데이터');
process.exit(errors.length ? 1 : 0);
