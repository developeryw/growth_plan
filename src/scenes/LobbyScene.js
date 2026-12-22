// 로비: 1인 게임 좌석, 단체 게임방 문 4개
import { ref, onValue, get } from 'firebase/database';
import AreaScene from './AreaScene.js';
import { tryEnter, ROOM_MAX } from '../net/RoomNet.js';
import { openSoloMenu, GAME_BY_ID } from '../ui/gameMenu.js';
import { openBoard } from '../ui/boardUi.js';
import { openFeedback } from '../ui/feedbackUi.js';
import * as hud from '../ui/hud.js';
import { ask } from '../ui/ask.js';
import { showNewsIfNeeded } from '../ui/newsUi.js';
import { openNotices, closeNotices, lastSeen, latestAt } from '../ui/noticeUi.js';
import { openTree, closeTree } from '../ui/treeUi.js';
import { eventReady, getProgress, basementOpen, loadTreeNote } from '../event/event.js';
import { openShelf } from '../event/eventUi.js';

let toastedNoticeAt = 0; // "새 공지" 알림은 같은 공지로 한 번만 (방에 갔다 와도)
import { icon } from '../ui/icons.js';

const DOOR_DEPTH = 6; // 문 안쪽으로 이만큼(px) 걸어 들어가면 입장
const DIR_VEC = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
const ENTER_FAIL = {
  full: '방이 꽉 찼어요 (최대 6명).',
  locked: '방장이 방문을 잠갔어요.',
  disbanded: '방이 해산하는 중이에요. 잠시 후 다시 시도해 주세요.',
  error: '방에 들어가지 못했어요. 다시 시도해 주세요.',
};

export default class LobbyScene extends AreaScene {
  constructor() {
    super('lobby');
  }

  // data.fromRoom: 방에서 나왔다면 그 방 번호 (그 문 앞에서 시작), data.fromShowcase: 전시관에서 나옴
  // data.notice: 띄울 안내
  init(data) {
    this.fromRoom = data?.fromRoom ?? null;
    this.fromShowcase = Boolean(data?.fromShowcase);
    this.fromBasement = Boolean(data?.fromBasement);
    this.notice = data?.notice ?? null;
  }

  create() {
    this.buildMap('lobby-map');
    this.hasSeatMenu = true;
    this.entering = false;
    this.playing = null;
    this.boardOpen = false;

    // 단체 게임방 문 4개 + 게임 전시관 입구
    const doorOf = (o, label) => {
      const [dx, dy] = DIR_VEC[o.props.facing];
      // 위쪽 벽 문은 문 위 이름표와 내 이름표가 겹치지 않게 조금 더 아래에 선다
      const step = o.props.facing === 'down' ? 28 : 16;
      return {
        room: o.props.room ?? null,
        facing: o.props.facing,
        rect: { x: o.x, y: o.y, w: o.width, h: o.height },
        // 문 앞 한 칸 (방에서 나오면 여기 선다)
        spawn: { x: o.x + o.width / 2 + dx * step, y: o.y + o.height / 2 + dy * step + 3 },
        label,
      };
    };
    this.doors = this.objects.filter((o) => o.type === 'door').map((o) => doorOf(o, this.makeDoorLabel(o.props.room)));
    const sd = this.objectByName('showcase-door');
    this.showcaseDoor = doorOf(sd, this.makeLabel('door-label showcase', '게임 전시관', 'arcade'));

    // 게시판: 클릭하거나 근처에서 E
    const b = this.objectByName('board');
    this.board = { x: b.x, y: b.y, w: b.width, h: b.height, label: this.makeLabel('board-label', '게시판', 'pin') };
    this.add
      .zone(b.x + b.width / 2, b.y + b.height / 2, b.width, b.height)
      .setInteractive({ useHandCursor: true })
      .on('pointerdown', () => this.openBoard());

    // 건의함 우체통: 클릭하거나 근처에서 E
    const m = this.objectByName('mailbox');
    this.mailbox = { x: m.x, y: m.y, w: m.width, h: m.height, label: this.makeLabel('board-label', '건의함', 'mailbox') };
    this.add
      .zone(m.x + m.width / 2, m.y + m.height / 2, m.width, m.height)
      .setInteractive({ useHandCursor: true })
      .on('pointerdown', () => this.openFeedback());

    // 크리스마스 트리: 클릭하거나 근처에서 E → 포스트잇 편지
    const tr = this.objectByName('tree');
    this.tree = { x: tr.x, y: tr.y, w: tr.width, h: tr.height }; // 이름표 없이 트리만
    this.add
      .zone(tr.x + tr.width / 2, tr.y + tr.height / 2, tr.width, tr.height)
      .setInteractive({ useHandCursor: true })
      .on('pointerdown', () => this.openTree());
    this.cleanups.push(closeTree);

    // 왼쪽 위 책장 (크리스마스 이벤트 비밀 책장: 종이를 합친 사람에게만 R)
    const ss = this.objectByName('secret-shelf');
    this.secretShelf = { x: ss.x, y: ss.y, w: ss.width, h: ss.height };

    // 공지판 (관리자가 올린 공지): 클릭하거나 근처에서 E
    const nb = this.objectByName('notices');
    this.noticeBoard = { x: nb.x, y: nb.y, w: nb.width, h: nb.height, label: this.makeLabel('board-label', '', 'notice') };
    this.add
      .zone(nb.x + nb.width / 2, nb.y + nb.height / 2, nb.width, nb.height)
      .setInteractive({ useHandCursor: true })
      .on('pointerdown', () => this.openNoticeBoard());
    this.notices = [];
    this.renderNoticeLabel();

    // 시작 위치: 처음이면 입구, 방·전시관에서 나왔으면 그 문 앞
    const door = this.fromShowcase ? this.showcaseDoor : this.doors.find((d) => d.room === this.fromRoom);
    const spawn = door ? door.spawn : this.objectByName('spawn');
    this.createMe(spawn.x, spawn.y, door ? door.facing : 'up');
    this.startNet('lobby');
    this.session?.setArea('lobby');
    this.watchRooms();
    this.watchNotices();
    if (this.notice) hud.toast(this.notice);
    // 새 소식 창 (접속할 때 한 번, [다시 보지 않기]를 누른 소식은 띄우지 않음)
    this.time.delayedCall(500, () => this.showNews());
  }

  async showNews() {
    if (this.leaving || this.session?.kicked) return;
    this.stopWalk();
    this.player.move(0, 0);
    this.setTyping(true);
    const shown = await showNewsIfNeeded(this.session?.db);
    if (this.sys.isActive() && (shown || this.typing)) this.setTyping(false);
  }

  areaLabel() {
    return '로비';
  }

  // ── 문 위 "방 1 · 3/6 (자물쇠)" 표시 ──
  makeDoorLabel() {
    return this.makeLabel('door-label', '');
  }

  // ── 게시판 ──
  nearInteraction() {
    const { x, y } = this.player.feet;
    const b = this.board;
    if (x >= b.x - 8 && x <= b.x + b.w + 8 && y <= b.y + b.h + 28) {
      return { hint: 'E: 게시판 보기', action: () => this.openBoard() };
    }
    const m = this.mailbox;
    if (Math.hypot(x - (m.x + m.w / 2), y - (m.y + m.h / 2)) < 26) {
      return { hint: 'E: 건의하기', action: () => this.openFeedback() };
    }
    const tr = this.tree;
    if (x >= tr.x - 14 && x <= tr.x + tr.w + 14 && y >= tr.y - 10 && y <= tr.y + tr.h + 16) {
      return { hint: 'E: 트리에 편지 남기기', action: () => this.openTree() };
    }
    const nb = this.noticeBoard;
    if (Math.hypot(x - (nb.x + nb.w / 2), y - (nb.y + nb.h / 2)) < 26) {
      return { hint: 'E: 공지 보기', action: () => this.openNoticeBoard() };
    }
    return null;
  }

  // 공지는 몇 개 안 되는 작은 데이터라 로비에 있는 동안 구독한다 (새 공지가 올라오면 바로 알림)
  watchNotices() {
    if (!this.session) return;
    this.cleanups.push(
      closeNotices,
      onValue(
        ref(this.session.db, 'notices'),
        (s) => {
          this.notices = Object.values(s.val() || {});
          this.renderNoticeLabel();
          const latest = latestAt(this.notices);
          if (latest > lastSeen() && latest > toastedNoticeAt) {
            toastedNoticeAt = latest;
            hud.toast('새 공지가 있어요! 입구 왼쪽 공지판을 확인해 주세요.', 5000);
          }
        },
        (err) => console.warn('공지를 불러오지 못했어요 (보안 규칙 확인)', err),
      ),
    );
  }

  renderNoticeLabel() {
    const fresh = latestAt(this.notices) > lastSeen();
    const label = this.noticeBoard.label;
    label.replaceChildren(icon('notice'), ' 공지판');
    if (fresh) {
      const b = document.createElement('span');
      b.className = 'badge-new';
      b.textContent = 'NEW';
      label.append(b);
    }
  }

  async openTree() {
    if (this.boardOpen || this.leaving) return;
    if (!this.session) return hud.toast('혼자 모드에서는 트리 편지를 쓸 수 없어요.');
    this.boardOpen = true;
    this.stopWalk();
    this.player.move(0, 0);
    this.setTyping(true);
    const { db, uid } = this.session;
    // 관리자면 모든 편지에 떼어 내기(×) 버튼 (실제 권한은 보안 규칙이 확인)
    const isAdmin = await get(ref(db, `admins/${uid}`))
      .then((s) => s.val() === true)
      .catch(() => false);
    // 크리스마스 이벤트: 종이를 합친 사람에게만 보이는 숨겨진 쪽지
    const secretNote =
      eventReady() && getProgress().combined ? await loadTreeNote().catch(() => null) : null;
    await openTree({ db, uid, name: this.profile.name, isAdmin, secretNote });
    this.boardOpen = false;
    if (this.sys.isActive()) this.setTyping(false);
  }

  // 크리스마스 이벤트: 비밀 책장 앞에서 R (종이를 합친 사람에게만 안내가 보인다)
  nearRead() {
    if (!eventReady() || !getProgress().combined) return null;
    const { x, y } = this.player.feet;
    const s = this.secretShelf;
    if (x < s.x - 6 || x > s.x + s.w + 6 || y - (s.y + s.h) > 22) return null;
    return { hint: 'R: 책 읽기', action: () => this.readSecretShelf() };
  }

  async readSecretShelf() {
    if (this.leaving || this.entering) return;
    if (basementOpen()) {
      // 이미 비밀번호를 푼 사람은 바로 내려갈 수 있다
      this.stopWalk();
      this.player.move(0, 0);
      this.setTyping(true);
      const yes = await ask('지하실로 내려가시겠습니까?', '내려가기', '아니요');
      this.setTyping(false);
      if (yes && this.sys.isActive()) this.goBasement(false);
      return;
    }
    let solved = false;
    await this.withModal(async () => (solved = await openShelf()));
    if (solved && this.sys.isActive()) this.goBasement(true);
  }

  // 지하실로: 처음 열었을 때는 검은 화면을 조금 더 길게
  async goBasement(slow) {
    if (this.leaving) return;
    this.entering = true;
    this.leaving = true;
    this.setTyping(true);
    await this.net?.leave().catch((err) => console.error(err));
    const cam = this.cameras.main;
    cam.fadeOut(slow ? 900 : 300, 0, 0, 0);
    cam.once('camerafadeoutcomplete', () => this.time.delayedCall(slow ? 900 : 150, () => this.scene.start('basement')));
  }

  async openNoticeBoard() {
    if (this.boardOpen || this.leaving) return;
    if (!this.session) return hud.toast('혼자 모드에서는 공지판을 볼 수 없어요.');
    this.boardOpen = true;
    this.stopWalk();
    this.player.move(0, 0);
    this.setTyping(true);
    await openNotices(this.notices);
    this.boardOpen = false;
    if (!this.sys.isActive()) return;
    this.renderNoticeLabel();
    this.setTyping(false);
  }

  async openFeedback() {
    if (this.boardOpen || this.leaving) return;
    if (!this.session) return hud.toast('혼자 모드에서는 건의함을 쓸 수 없어요.');
    this.boardOpen = true;
    this.setTyping(true);
    const sent = await openFeedback({ db: this.session.db, uid: this.session.uid, name: this.profile.name });
    this.boardOpen = false;
    if (!this.sys.isActive()) return;
    this.setTyping(false);
    if (sent) hud.toast('건의가 전달됐어요. 고마워요!');
  }

  async openBoard() {
    if (this.boardOpen || this.leaving) return;
    if (!this.session) return hud.toast('혼자 모드에서는 게시판을 쓸 수 없어요.');
    this.boardOpen = true;
    this.setTyping(true);
    await openBoard({ db: this.session.db, uid: this.session.uid, name: this.profile.name });
    this.boardOpen = false;
    if (this.sys.isActive()) this.setTyping(false);
  }

  // 로비에서는 rooms/* 대신 작은 거울 데이터만 구독한다 (무료 한도 절약)
  watchRooms() {
    this.roomCounts = {};
    this.roomLocks = {};
    this.roomGames = {};
    this.renderDoorLabels();
    if (!this.session) return;
    const { db } = this.session;
    this.cleanups.push(
      onValue(ref(db, 'lobby/roomMembers'), (s) => {
        const v = s.val() || {};
        this.roomCounts = Object.fromEntries(Object.entries(v).map(([n, m]) => [n, Object.keys(m || {}).length]));
        this.renderDoorLabels();
      }),
      onValue(ref(db, 'lobby/roomLocks'), (s) => {
        this.roomLocks = s.val() || {};
        this.renderDoorLabels();
      }),
      onValue(ref(db, 'lobby/roomGames'), (s) => {
        this.roomGames = s.val() || {};
        this.renderDoorLabels();
      }),
    );
  }

  renderDoorLabels() {
    for (const d of this.doors) {
      const count = this.roomCounts[d.room] || 0;
      const locked = count > 0 && this.roomLocks[d.room];
      d.label.replaceChildren(icon('door'), ` 방 ${d.room} · ${count}/${ROOM_MAX}`, ...(locked ? [' ', icon('lock')] : []));
      // 게임 중이면 둘째 줄에 "(주사위) ○○ 하는 중"
      const game = count > 0 && GAME_BY_ID[this.roomGames[d.room]];
      if (game) {
        const line = document.createElement('span');
        line.className = 'door-game';
        line.append(icon('dice'), ` ${game.name} 하는 중`);
        d.label.append(line);
      }
      d.label.classList.toggle('full', count >= ROOM_MAX || Boolean(locked));
    }
  }

  // ── 매 프레임: 문 이름표 위치, 문으로 들어가는지 확인 ──
  areaUpdate() {
    for (const thing of [this.board, this.mailbox, this.noticeBoard]) {
      const tp = this.toScreen(thing.x + thing.w / 2, thing.y);
      thing.label.style.transform = `translate(${Math.round(tp.x)}px, ${Math.round(tp.y)}px)`;
    }
    for (const d of [...this.doors, this.showcaseDoor]) this.placeLabel(d.label, d.rect.x + d.rect.w / 2, d.rect.y);
    if (this.entering || this.player.isSitting) return;
    const { x, y } = this.player.feet;
    const { vx, vy } = this.moveDir;
    for (const d of [...this.doors, this.showcaseDoor]) {
      const [fx, fy] = DIR_VEC[d.facing]; // 문에서 로비 쪽을 보는 방향 → 들어갈 때는 반대로 걷는다
      const r = d.rect;
      const inside =
        x >= r.x - (fx < 0 ? DOOR_DEPTH : 0) &&
        x <= r.x + r.w + (fx > 0 ? DOOR_DEPTH : 0) &&
        y >= r.y - (fy < 0 ? DOOR_DEPTH : 0) &&
        y <= r.y + r.h + (fy > 0 ? DOOR_DEPTH : 0);
      const walkingIn = (fx !== 0 && vx === -fx) || (fy !== 0 && vy === -fy);
      if (inside && walkingIn) {
        if (d === this.showcaseDoor) this.enterShowcase();
        else this.enterRoom(d);
        return;
      }
    }
  }

  // 게임 전시관: 인원 제한이 없으므로 묻고 바로 들어간다 (혼자 모드에서도 구경 가능)
  async enterShowcase() {
    const door = this.showcaseDoor;
    this.entering = true;
    this.stopWalk();
    this.player.move(0, 0);
    this.setTyping(true);
    const yes = await ask('게임 전시관에 들어가시겠습니까?', '들어가기', '아니요');
    this.setTyping(false);
    if (!this.sys.isActive()) return;
    if (!yes) {
      this.player.teleport(door.spawn.x, door.spawn.y);
      this.entering = false;
      return;
    }
    this.leaving = true;
    await this.net?.leave().catch((err) => console.error(err));
    this.fadeTo('showcase');
  }

  async enterRoom(door) {
    if (!this.session) {
      hud.toast('혼자 모드에서는 게임방에 들어갈 수 없어요.');
      this.stopWalk();
      this.player.teleport(door.spawn.x, door.spawn.y);
      return;
    }
    this.entering = true;
    this.stopWalk();
    this.player.move(0, 0);
    // 정말 들어갈지 먼저 물어본다 (아니요 → 문 앞에 그대로 선다)
    this.setTyping(true);
    const yes = await ask(`방 ${door.room}에 들어가시겠습니까?`, '들어가기', '아니요');
    this.setTyping(false);
    if (!this.sys.isActive()) return;
    if (!yes) {
      this.player.teleport(door.spawn.x, door.spawn.y);
      this.entering = false;
      return;
    }
    // 방 맵의 시작 위치를 미리 알아 두고, 그 자리로 자리를 잡는다
    const roomObjects = this.cache.tilemap.get('room-map').data.layers.find((l) => l.name === 'objects').objects;
    const start = roomObjects.find((o) => o.name === 'spawn');
    const joinedAt = Date.now();
    // 여러 명이 같은 자리에 겹치지 않도록 좌우로 조금씩 흩어서 선다
    const x = start.x + Math.round((Math.random() - 0.5) * 40);
    const state = { x, y: start.y, dir: 'up', vx: 0, vy: 0, moving: false, seat: null, reaction: null, reactionAt: 0, playing: null, joinedAt };
    const result = await tryEnter(this.session, door.room, state);
    if (!this.sys.isActive()) return;
    if (!result.ok) {
      hud.toast(ENTER_FAIL[result.reason] || ENTER_FAIL.error);
      this.player.teleport(door.spawn.x, door.spawn.y);
      this.entering = false;
      return;
    }
    this.leaving = true;
    await this.net.leave();
    this.fadeTo('room', { room: door.room, joinedAt, x });
  }

  // ── 1인 게임 좌석 ──
  onSat() {
    this.chooseGame(); // 앉으면 바로 1인 게임 선택창
  }

  onSeatMenu() {
    this.chooseGame();
  }

  onStood() {
    clearInterval(this.gameTabTimer);
    this.setPlaying(null);
  }

  // 1인 게임 선택창 → 고르면 새 탭이 열리고 머리 위에 "하는 중" 표시
  async chooseGame() {
    if (!this.player.isSitting) return;
    this.setTyping(true);
    const picked = await openSoloMenu(this.playing);
    this.setTyping(false);
    if (!picked || !this.player.isSitting || !this.sys.isActive()) return;
    this.setPlaying(picked.game.id);
    this.watchGameTab(picked.win);
  }

  // 게임 탭을 닫으면 "하는 중" 표시를 지운다 (1초마다 확인)
  // 로비 탭이 뒤에 있어도 돌도록 Phaser 타이머 대신 브라우저 setInterval을 쓴다
  watchGameTab(win) {
    clearInterval(this.gameTabTimer);
    if (!win) return;
    const openedAt = Date.now();
    this.gameTabTimer = setInterval(() => {
      if (!win.closed) return;
      clearInterval(this.gameTabTimer);
      // 열자마자 닫힘으로 보이면, 사이트가 보안 설정으로 연결을 끊은 것일 수 있다 → 표시 유지
      if (Date.now() - openedAt < 1500) return;
      this.setPlaying(null);
    }, 1000);
    this.cleanups.push(() => clearInterval(this.gameTabTimer));
  }

  setPlaying(gameId) {
    if (this.playing === gameId) return;
    this.playing = gameId;
    this.player.setPlaying(GAME_BY_ID[gameId]?.name ?? null);
    this.net?.send({ playing: gameId });
  }
}
