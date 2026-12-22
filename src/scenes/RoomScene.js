// 단체 게임방: 테이블·의자 6석·키오스크, 방장/잠금/해산/위임, 투표, 게임 선택, 초대 공유
import Phaser from 'phaser';
import AreaScene from './AreaScene.js';
import RoomNet, { ROOM_MAX } from '../net/RoomNet.js';
import { GROUP_GAMES, GAME_BY_ID, openGameTab } from '../ui/gameMenu.js';
import * as roomUi from '../ui/roomUi.js';
import * as hud from '../ui/hud.js';
import { ask, closeAsk } from '../ui/ask.js';
import { eventReady } from '../event/event.js';
import { openBook } from '../event/eventUi.js';

const KIOSK_DISTANCE = 48; // 키오스크(테이블 가운데)에서 이 거리 안이면 E로 메뉴판
const EXIT_DEPTH = 6; // 출구 안쪽으로 이만큼(px) 걸어 들어가면 나가기
const AUTO_OPEN_KEY = 'gp-auto-open';

function getAutoOpen() {
  try {
    return localStorage.getItem(AUTO_OPEN_KEY) === '1';
  } catch {
    return false;
  }
}
function setAutoOpen(on) {
  try {
    localStorage.setItem(AUTO_OPEN_KEY, on ? '1' : '0');
  } catch {
    /* 저장이 막힌 브라우저면 이번 접속 동안만 */
  }
}

export default class RoomScene extends AreaScene {
  constructor() {
    super('room');
  }

  // data: { room: 방 번호, joinedAt: 입장 시각 }
  init(data) {
    this.roomNo = data.room;
    this.joinedAt = data.joinedAt;
    this.spawnX = data.x;
  }

  create() {
    this.buildMap('room-map');
    // 책장 (크리스마스 이벤트: 앞에서 R로 책 읽기). 기준점 = 책장 아래쪽 가운데
    this.bookshelves = this.objects.filter((o) => o.type === 'bookshelf').map((o) => ({ x: o.x + o.width / 2, y: o.y + o.height }));
    this.hasSeatMenu = false;
    this.exiting = false;
    this.disbandPending = false;
    // 방 정보 (RoomNet이 채워 준다)
    this.host = null;
    this.locked = false;
    this.game = null;
    this.invite = null;
    this.votes = {};
    this.loaded = { players: false, game: false, invite: false };
    this.members = new Map([[this.session.uid, this.joinedAt]]); // uid → 입장 시각 (방장 승계 순서)

    const spawn = this.objectByName('spawn');
    this.createMe(this.spawnX ?? spawn.x, spawn.y, 'up');

    // 키오스크: 클릭하거나 근처에서 E
    const k = this.objectByName('kiosk');
    this.kiosk = { x: k.x + k.width / 2, y: k.y + k.height / 2 };
    this.add
      .zone(this.kiosk.x, this.kiosk.y, k.width, k.height)
      .setInteractive({ useHandCursor: true })
      .on('pointerdown', () => this.openKiosk());

    // 좌석마다 앞 테이블에 콜라·팝콘 (번갈아). 누가 앉으면 나타나고 일어나면 사라진다
    const frames = this.objects.filter((o) => o.type === 'prop').map((o) => o.props.frame); // [콜라, 팝콘]
    const DIR = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
    this.snacks = this.seats.map((seat, i) => {
      const [dx, dy] = DIR[seat.facing]; // 앉은 사람이 바라보는 쪽 = 테이블
      return { seatId: seat.id, img: this.add.image(seat.cx + dx * 12, seat.cy + dy * 12, 'tile-sprites', frames[i % frames.length]).setDepth(5).setVisible(false) };
    });

    const ex = this.objectByName('exit');
    this.exitRect = { x: ex.x, y: ex.y, w: ex.width, h: ex.height };

    roomUi.showRoomBar({
      onKiosk: () => this.openKiosk(),
      onLock: () => this.toggleLock(),
      onDisband: () => this.disband(),
      onChangeHost: () => this.changeHost(),
      onLeave: () => this.leaveRoom(),
    });
    this.cleanups.push(() => roomUi.hideRoomUi(), closeAsk);

    this.startNet(`rooms/${this.roomNo}`, { joinedAt: this.joinedAt });
    this.roomNet = new RoomNet(this.session, this.roomNo, {
      onHost: (v) => this.onHost(v),
      onLocked: (v) => {
        this.locked = Boolean(v);
        this.renderAll();
      },
      onState: (v) => v === 'disbanded' && this.leaveRoom({ disbanded: true }),
      onGame: (v) => this.onGame(v),
      onInvite: (v) => this.onInvite(v),
      onVotes: (v) => {
        this.votes = v || {};
        this.renderKiosk();
      },
    });
    this.roomNet.start();
    this.cleanups.push(() => this.roomNet.stop());
    this.session.setArea(`room${this.roomNo}`);
    this.renderAll();
  }

  get me() {
    return this.session.uid;
  }

  get isHost() {
    return this.host === this.me;
  }

  areaLabel() {
    return `방 ${this.roomNo}`;
  }

  // ── 방장 ──
  onHost(uid) {
    // 방장을 넘겨받았으면 알려 준다 (처음 들어왔을 때·내가 방을 만들었을 때는 제외)
    if (uid === this.me && this.host && this.host !== this.me) hud.toast('방장이 되었어요!');
    this.host = uid;
    this.renderAll();
    this.checkHost();
  }

  // 방장이 사라졌으면(창을 닫음) 가장 먼저 들어온 사람이 이어받는다
  checkHost() {
    if (!this.loaded.players || this.leaving) return;
    if (this.host && this.members.has(this.host)) return;
    const [first] = [...this.members.entries()].sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1));
    if (first?.[0] === this.me) this.roomNet.claimHost(this.host);
  }

  onPlayersLoaded() {
    this.loaded.players = true;
    this.checkHost();
  }

  onMemberState(uid, state) {
    if (this.members.has(uid)) return;
    this.members.set(uid, state.joinedAt ?? Date.now());
    this.renderAll();
  }

  onMemberLeave(uid) {
    this.members.delete(uid);
    this.renderAll();
    this.checkHost();
  }

  onRemoteReady() {
    this.renderAll();
  }

  onProfileChanged() {
    this.renderAll();
  }

  toggleLock() {
    if (!this.isHost) return;
    // 저장하는 순간 this.locked가 바로 바뀌므로, 바꿀 값을 먼저 정해 두고 그 값으로 안내한다
    const lock = !this.locked;
    this.roomNet.setLocked(lock);
    hud.toast(lock ? '방문을 잠갔어요. 이제 아무도 들어올 수 없어요.' : '방문을 열었어요. 이제 누구나 들어올 수 있어요.');
  }

  // 방장: 언제든 다른 사람에게 방장을 넘긴다
  async changeHost() {
    if (!this.isHost || this.leaving) return;
    const others = [...this.members.keys()].filter((uid) => uid !== this.me);
    if (!others.length) return hud.toast('방장을 넘겨줄 사람이 없어요.');
    this.stopWalk();
    this.player.move(0, 0);
    this.setTyping(true);
    const target = await roomUi.chooseDelegate(
      others.map((uid) => ({ uid, name: this.nameOf(uid) || '?' })),
      { desc: '누구에게 방장을 넘길까요?', cancelText: '취소' },
    );
    if (!this.sys.isActive()) return;
    this.setTyping(false);
    if (!target || !this.isHost || !this.members.has(target)) return;
    await this.roomNet.setHost(target);
    hud.toast(`${this.nameOf(target) || '?'}님에게 방장을 넘겼어요.`);
  }

  resetVotes() {
    if (!this.isHost) return;
    if (!window.confirm('모든 사람의 투표를 초기화할까요?')) return;
    this.roomNet.resetVotes();
  }

  disband() {
    if (!this.isHost) return;
    if (!window.confirm('정말 방을 해산할까요? 모두 로비로 이동해요.')) return;
    this.roomNet.disband();
  }

  // 나가기: 방장이면 다음 방장을 고른 뒤 나간다
  async leaveRoom({ disbanded = false } = {}) {
    if (this.leaving) return;
    if (this.exiting) {
      // '나가시겠습니까?'를 묻는 중에 방이 해산되면 확인창을 닫고 바로 나간다
      if (disbanded) {
        this.disbandPending = true;
        closeAsk();
      }
      return;
    }
    this.exiting = true;
    this.stopWalk();
    this.player.move(0, 0);
    // 해산이 아니면 정말 나갈지 먼저 물어본다 (아니요 → 출구에서 한 발 물러선다)
    if (!disbanded) {
      this.setTyping(true);
      const yes = await ask('로비로 나가시겠습니까?', '나가기', '아니요');
      this.setTyping(false);
      if (!this.sys.isActive() || this.leaving) return;
      if (this.disbandPending) disbanded = true;
      else if (!yes) {
        if (this.nearExit()) {
          const spawn = this.objectByName('spawn');
          this.player.teleport(spawn.x, spawn.y);
        }
        this.exiting = false;
        return;
      }
    }
    const others = [...this.members.keys()].filter((uid) => uid !== this.me);
    if (!disbanded && this.isHost && others.length) {
      const target = await roomUi.chooseDelegate(others.map((uid) => ({ uid, name: this.nameOf(uid) || '?' })));
      if (!target || !this.sys.isActive()) {
        // 취소 → 출구에서 한 발 물러선다
        const spawn = this.objectByName('spawn');
        this.player.teleport(spawn.x, spawn.y);
        this.exiting = false;
        return;
      }
      await this.roomNet.setHost(target);
    }
    this.leaving = true;
    await this.net.leave();
    await this.roomNet.leave({ last: others.length === 0 });
    this.fadeTo('lobby', { fromRoom: this.roomNo, notice: disbanded ? '방장이 방을 해산했어요.' : null });
  }

  // ── 키오스크 메뉴판 · 투표 · 게임 ──
  nearInteraction() {
    const { x, y } = this.player.feet;
    if (Phaser.Math.Distance.Between(x, y, this.kiosk.x, this.kiosk.y) > KIOSK_DISTANCE) return null;
    return { hint: 'E: 메뉴판 보기', action: () => this.openKiosk() };
  }

  // 크리스마스 이벤트: 책장 앞에서 R → 이 방의 책 (문제·답)
  nearRead() {
    if (!eventReady()) return null;
    const { x, y } = this.player.feet;
    const near = this.bookshelves.some((b) => Math.abs(x - b.x) < 14 && y - b.y < 22);
    return near ? { hint: 'R: 책 읽기', action: () => this.withModal(() => openBook(this.roomNo)) } : null;
  }

  openKiosk() {
    if (this.leaving) return;
    roomUi.openKiosk({
      games: GROUP_GAMES,
      onVote: (gameId, on) => this.roomNet.vote(gameId, on),
      onClearVotes: () => this.roomNet.clearMyVotes(),
      onResetVotes: () => this.resetVotes(),
      onPlay: (game) => this.play(game),
    });
    this.renderKiosk();
  }

  // 방장이 [플레이] — 클릭한 그 순간 새 탭을 열고, 모두에게 알린다
  play(game) {
    if (!this.isHost) return;
    const url =
      game.join === 'url-template' && game.template
        ? game.template.replace('{roomId}', `gp-${this.roomNo}-${Date.now()}`)
        : game.url;
    if (!openGameTab(url)) hud.toast('팝업이 차단됐어요. 오른쪽 아래 [게임 열기]를 눌러 주세요.');
    this.roomNet.play(game.id, url);
    roomUi.closeKiosk();
  }

  onGame(game) {
    const first = !this.loaded.game;
    this.loaded.game = true;
    const prev = this.game;
    this.game = game;
    this.renderAll();
    // 방장이 새로 고른 게임 → 팀원에게 알림 (처음 들어왔을 때 이미 진행 중인 게임은 패널에만 표시)
    if (first || !game || this.isHost || prev?.at === game.at) return;
    const def = GAME_BY_ID[game.id];
    if (!def) return;
    // 초대 링크·코드·QR로 들어가는 게임은 사이트 첫 화면을 열어 봐야 방장의 방에 못 들어가므로 묻지 않고,
    // 방장이 링크(코드)를 올릴 때까지 기다리라고만 알린다
    if (def.join === 'invite-link' || def.join === 'qr' || def.join === 'code') {
      hud.toast(`방장이 '${def.name}'을(를) 골랐어요. ${def.join === 'code' ? '참가 코드' : '초대 링크'}를 기다려 주세요.`);
      return;
    }
    // '자동 열기'를 켰으면 바로 열어 보고, 브라우저가 막으면 알림창으로 대신한다
    if (getAutoOpen() && openGameTab(game.url)) return;
    roomUi.showGameModal(def.name, game.url, def.groupNote);
  }

  onInvite(invite) {
    const first = !this.loaded.invite;
    this.loaded.invite = true;
    this.invite = invite;
    this.renderAll();
    if (!first && invite && !this.isHost) hud.toast(invite.type === 'code' ? '방장이 참가 코드를 올렸어요!' : '방장이 초대 링크를 올렸어요!');
  }

  // ── 화면 갱신 ──
  renderAll() {
    if (!this.player) return;
    this.player.setHost(this.isHost);
    for (const r of this.remotes.values()) r.player.setHost(r.uid === this.host);
    roomUi.renderRoomBar({
      n: this.roomNo,
      hostName: this.nameOf(this.host),
      count: this.members.size,
      max: ROOM_MAX,
      locked: this.locked,
      isHost: this.isHost,
    });
    roomUi.renderGamePanel(
      {
        game: this.game ? GAME_BY_ID[this.game.id] : null,
        url: this.game?.url,
        invite: this.invite,
        isHost: this.isHost,
        autoOpen: getAutoOpen(),
      },
      {
        onShareInvite: (inv) => {
          this.roomNet.setInvite(inv);
          hud.toast('팀원들에게 공유했어요.');
        },
        onEndGame: () => this.roomNet.endGame(),
        onAutoOpen: (on) => setAutoOpen(on),
      },
    );
    this.renderKiosk();
  }

  renderKiosk() {
    const names = {};
    for (const uid of this.members.keys()) names[uid] = this.nameOf(uid);
    roomUi.renderKiosk({ votes: this.votes, myUid: this.me, isHost: this.isHost, names, currentGameId: this.game?.id });
  }

  // ── 매 프레임: 출구로 걸어 들어가면 나가기 ──
  areaUpdate() {
    // 앉은 사람 앞에만 콜라·팝콘
    const taken = new Set([this.player.seat?.id, ...[...this.remotes.values()].map((r) => r.player.seat?.id)]);
    for (const s of this.snacks) s.img.setVisible(taken.has(s.seatId));

    if (this.exiting || this.player.isSitting) return;
    if (this.moveDir.vy > 0 && this.nearExit()) this.leaveRoom();
  }

  nearExit() {
    const { x, y } = this.player.feet;
    const r = this.exitRect;
    return x >= r.x && x <= r.x + r.w && y >= r.y - EXIT_DEPTH;
  }
}
