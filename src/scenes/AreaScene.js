// 로비와 게임방이 함께 쓰는 기본 장면
// 맵 만들기, 내 캐릭터 이동·앉기, 다른 사람 표시(예측+보정), 채팅, 리액션, 아바타 변경, 카메라를 담당한다.
// LobbyScene / RoomScene 이 이 클래스를 이어받아 각자 필요한 것만 더한다.
import Phaser from 'phaser';
import Player from '../objects/Player.js';
import AreaNet from '../net/AreaNet.js';
import { fetchProfile, saveProfile } from '../data/profile.js';
import { openAvatarDialog } from '../ui/avatarDialog.js';
import { GAME_BY_ID } from '../ui/gameMenu.js';
import { REACTIONS, AFK_MS } from '../data/reactions.js';
import * as hud from '../ui/hud.js';
import { openPaper } from '../event/eventUi.js';
import { setIconText } from '../ui/icons.js';
import { buildWalkGrid, findPath, nearestWalkable } from './pathfind.js';

const SIT_DISTANCE = 20; // 이 거리(px) 안에 있는 좌석에 앉을 수 있다
const HEARTBEAT_MS = 1000; // 걷는 중에는 1초마다 위치를 한 번 더 알려 오차를 줄인다
const SNAP_DISTANCE = 48; // 다른 사람 위치가 이만큼 어긋나면 순간이동으로 맞춘다
const CORRECT_MS = 200; // 작은 오차는 이 시간 동안 부드럽게 따라잡는다
// 화면 아래 조작법 안내 (형식: "키: 설명 | 키: 설명")
export const MOVE_HINT = '←↑→↓/클릭: 이동 | Enter: 채팅 | 숫자키: 리액션';
const SIT_HINT = 'E: 일어나기 | Enter: 채팅 | 숫자키: 리액션';
const TILE = 16;
const ARRIVE_PX = 2; // 목표 지점에 이만큼 가까워지면 도착
const STUCK_MS = 600; // 이 시간 동안 거의 못 움직이면 클릭 이동을 멈춘다
const SEAT_NAMES = { sofa: '3인 소파', massage: '안마의자', beanbag: '빈백', hanging: '행잉 체어', chair: '의자' };

const propsOf = (o) => Object.fromEntries((o.properties || []).map((q) => [q.name, q.value]));

export default class AreaScene extends Phaser.Scene {
  // ── 준비 ──
  // 맵을 만들고 objects 레이어를 읽는다
  buildMap(mapKey) {
    const { session } = this.registry.get('boot');
    this.session = session; // 혼자 모드면 null
    this.profile = this.registry.get('profile');
    this.remotes = new Map(); // uid → { uid, player, profile, state, corr }
    this.loading = new Map(); // 프로필을 불러오는 중인 사람의 최신 상태
    // Phaser는 장면 객체를 다시 쓰므로, 지난번에 남은 값을 매번 초기화한다
    this.leaving = false;
    this.cleanups = [];
    this.net = null;
    this.typing = false;
    this.nearSeat = null;
    this.nearThing = null;

    const map = this.make.tilemap({ key: mapKey });
    const tiles = map.addTilesetImage('lobby', 'lobby-tiles');
    this.layers = Object.fromEntries(map.layers.map(({ name }) => [name, map.createLayer(name, tiles)]));
    this.decorateMap(map); // 장면마다 맵에 더 놓을 것 (예: 전시관 오락기)
    this.solidLayers = Object.values(this.layers);
    // Tiled에서 collides=true 로 표시한 타일은 지나갈 수 없다
    for (const layer of this.solidLayers) layer.setCollisionByProperty({ collides: true });
    this.mapSize = { w: map.widthInPixels, h: map.heightInPixels };
    this.walkGrid = buildWalkGrid(map, this.solidLayers); // 클릭 이동 길찾기용
    this.path = null;
    this.moveDir = { vx: 0, vy: 0 };
    this.physics.world.setBounds(0, 0, this.mapSize.w, this.mapSize.h);

    this.objects = map.getObjectLayer('objects').objects.map((o) => ({ ...o, props: propsOf(o) }));
    this.seats = this.objects
      .filter((o) => o.type === 'seat')
      .map((o) => ({ id: o.name, kind: o.props.kind, facing: o.props.facing, cx: o.x + o.width / 2, cy: o.y + o.height / 2 }));
    this.seatById = Object.fromEntries(this.seats.map((s) => [s.id, s]));
    return map;
  }

  // 내 캐릭터, 키 입력, 화면 UI, 카메라
  createMe(x, y, dir) {
    this.player = new Player(this, x, y, { ...this.profile, dir, isMe: true });
    this.setTyping(false);
    this.addColliders(this.player);

    // 가까운 좌석을 깜빡이는 테두리로 표시
    this.seatMarker = this.add.rectangle(0, 0, 18, 18).setStrokeStyle(1, 0xffe08a).setDepth(9).setVisible(false);
    this.tweens.add({ targets: this.seatMarker, alpha: 0.3, duration: 500, yoyo: true, repeat: -1 });

    // 이동은 방향키만 (+ 마우스 클릭)
    this.cursors = this.input.keyboard.createCursorKeys();
    this.input.keyboard.on('keydown-E', () => this.interact());
    // R: 책 읽기 (크리스마스 이벤트 책장)
    this.input.keyboard.on('keydown-R', () => {
      if (this.leaving || this.player.isSitting || !this.nearReadThing) return;
      this.nearReadThing.action();
    });
    this.input.keyboard.on('keydown', (e) => {
      this.lastInputAt = Date.now();
      if (this.player.reaction === 'sleep' && e.key !== '9') this.setReaction(null);
      const r = REACTIONS.find((x) => x.key === e.key);
      if (r) this.setReaction(r.type);
    });
    this.lastInputAt = Date.now();
    // 바닥을 클릭하면 그곳까지 걸어간다 (게시판·키오스크처럼 누를 수 있는 물건을 누른 경우는 제외)
    this.input.on('pointerdown', (pointer, over) => {
      this.lastInputAt = Date.now();
      // 채팅창에 있다가 맵을 누르면 채팅창에서 빠져나와 그대로 걷는다
      // (게임 화면이 클릭을 먼저 받아서, 저절로는 채팅창에서 빠져나오지 않는다)
      if (hud.isChatFocused()) hud.leaveChat();
      if (over.length || this.typing || this.leaving) return;
      this.walkTo(pointer.worldX, pointer.worldY);
    });
    // 클릭한 곳 표시
    this.walkMarker = this.add.circle(0, 0, 3, 0xffe08a, 0.9).setDepth(8).setVisible(false);

    hud.bind({
      onMenu: () => this.onSeatMenu(),
      onAvatar: () => this.editAvatar(),
      onSend: (text) => this.sendChat(text),
      onTyping: (typing) => this.setTyping(typing),
      onPaper: () => this.openEventPaper(),
    });
    hud.clearChatLog();
    hud.showMenuButton(false);
    hud.showAvatarButton(true);

    this.fitCamera();
    this.scale.on('resize', this.fitCamera, this);
    this.cameras.main.fadeIn(250);

    if (this.session) {
      this.cleanups.push(this.session.onKicked(() => this.onKicked()));
      this.cleanups.push(this.session.onProfileChange((p) => this.applyServerProfile(p)));
    }
    this.events.once('shutdown', () => this.shutdownArea());
  }

  // 영역(로비 / rooms/n) 실시간 동기화 시작
  startNet(basePath, extraState = {}) {
    this.updateStatus();
    if (!this.session) return;
    this.lastSent = this.myState();
    this.lastSentAt = 0;
    this.net = new AreaNet(this.session, basePath, {
      onJoin: (uid, s) => this.addRemote(uid, s),
      onUpdate: (uid, s) => this.updateRemote(uid, s),
      onLeave: (uid) => this.removeRemote(uid),
      onLoaded: () => this.onPlayersLoaded(),
      onChat: (msg, isNew) => this.showChat(msg, isNew),
      onChatRemoved: (id) => hud.removeChatLog(id),
    });
    this.net.start({ ...this.lastSent, reaction: null, reactionAt: 0, playing: null, ...extraState }).catch((err) => console.error(err));
  }

  shutdownArea() {
    this.scale.off('resize', this.fitCamera, this);
    this.cleanups.forEach((fn) => fn());
    this.net?.stop();
    for (const uid of [...this.remotes.keys()]) this.removeRemote(uid);
    this.player.destroy();
    hud.setHint('');
  }

  // 다른 장면으로 화면을 어둡게 하며 넘어간다
  fadeTo(key, data) {
    this.cameras.main.fadeOut(250);
    this.cameras.main.once('camerafadeoutcomplete', () => this.scene.start(key, data));
  }

  addColliders(player) {
    this.physics.add.collider(player.anchor, this.solidLayers);
  }

  updateStatus() {
    if (this.session?.kicked) return;
    hud.setStatus(this.session ? `${this.profile.name} · ${this.areaLabel()}` : `${this.profile.name} · 혼자 모드`);
  }

  // ── 하위 장면이 필요하면 바꾸는 부분 ──
  decorateMap() {}
  areaLabel() {
    return '접속됨';
  }
  onSat() {}
  onStood() {}
  onSeatMenu() {}
  onPlayersLoaded() {}
  onMemberState() {}
  onMemberLeave() {}
  // 좌석 말고 E로 쓸 수 있는 것: { hint, action } 또는 null
  nearInteraction() {
    return null;
  }
  // R로 읽을 수 있는 것(이벤트 책장): { hint, action } 또는 null
  nearRead() {
    return null;
  }

  // 찢어진 종이 창 (화면 위쪽 버튼)
  async openEventPaper() {
    if (this.leaving || this.typing) return;
    this.stopWalk();
    this.player.move(0, 0);
    this.setTyping(true);
    await openPaper();
    if (this.sys.isActive()) this.setTyping(false);
  }

  // 창을 띄우는 동안 멈춰 있게 하는 공통 처리
  async withModal(open) {
    if (this.leaving) return;
    this.stopWalk();
    this.player.move(0, 0);
    this.setTyping(true);
    await open();
    if (this.sys.isActive()) this.setTyping(false);
  }
  areaUpdate() {}

  // ── 매 프레임 ──
  update(time) {
    if (this.leaving) return;
    this.updateMe(time);
    for (const r of this.remotes.values()) this.updateRemoteMotion(r, time);
    this.areaUpdate(time);

    // 5분 동안 아무 입력이 없으면 자동으로 졸기
    if (Date.now() - this.lastInputAt > AFK_MS && this.player.reaction !== 'sleep') this.setReaction('sleep');
  }

  // 지금 누르고 있는 방향키 (-1, 0, 1)
  inputDir() {
    if (this.typing) return { vx: 0, vy: 0 };
    const k = this.cursors;
    return {
      vx: (k.right.isDown ? 1 : 0) - (k.left.isDown ? 1 : 0),
      vy: (k.down.isDown ? 1 : 0) - (k.up.isDown ? 1 : 0),
    };
  }

  updateMe(time) {
    let { vx, vy } = this.inputDir();
    // 방향키를 누르면 클릭 이동은 취소, 아니면 클릭한 길을 따라간다
    if (vx || vy) this.stopWalk();
    else if (this.path) ({ vx, vy } = this.followPath(time));
    this.moveDir = { vx, vy }; // 문·출구로 걸어 들어가는지 판단할 때 쓴다

    if (this.player.isSitting) {
      if (vx !== 0 || vy !== 0) this.standUp(); // 방향키를 누르면 자연스럽게 일어남
    } else {
      this.player.move(vx, vy);
      this.nearSeat = this.findNearSeat();
      this.nearThing = this.nearSeat ? null : this.nearInteraction();
      this.nearReadThing = this.nearSeat ? null : this.nearRead();
      if (this.nearSeat) {
        this.seatMarker.setPosition(this.nearSeat.cx, this.nearSeat.cy).setVisible(true);
        hud.setHint(`E: ${SEAT_NAMES[this.nearSeat.kind] || '좌석'}에 앉기 | ${MOVE_HINT}`);
      } else {
        this.seatMarker.setVisible(false);
        const hints = [this.nearThing?.hint, this.nearReadThing?.hint, MOVE_HINT].filter(Boolean);
        hud.setHint(hints.join(' | '));
      }
    }
    this.syncMe(time);
  }

  // ── 마우스 클릭 이동 ──
  // (x, y) 지점까지 길을 찾아 걸어간다. 좌석을 눌렀으면 도착해서 앉는다.
  walkTo(x, y) {
    const tileOf = (px, py) => ({ x: Math.floor(px / TILE), y: Math.floor(py / TILE) });
    const from = tileOf(this.player.feet.x, this.player.feet.y);
    const clicked = tileOf(x, y);
    const seat = this.seats.find((s) => tileOf(s.cx, s.cy).x === clicked.x && tileOf(s.cx, s.cy).y === clicked.y);
    const goal = nearestWalkable(this.walkGrid, clicked, from);
    if (!goal) return;
    const tiles = goal.x === from.x && goal.y === from.y ? [] : findPath(this.walkGrid, from, goal);
    if (!tiles) return;
    if (this.player.isSitting) this.standUp();
    // 칸 가운데를 차례로 지나고, 마지막은 누른 지점 (막힌 칸을 눌렀으면 그 옆 칸 가운데)
    const points = tiles.map((t) => ({ x: t.x * TILE + TILE / 2, y: t.y * TILE + TILE / 2 }));
    const exact = goal.x === clicked.x && goal.y === clicked.y;
    points.push(exact ? { x, y } : { x: goal.x * TILE + TILE / 2, y: goal.y * TILE + TILE / 2 });
    this.path = { points, seat: seat && !this.isSeatTaken(seat) ? seat : null, lastPos: null, lastMoveAt: this.time.now };
    this.walkMarker.setPosition(points[points.length - 1].x, points[points.length - 1].y).setVisible(true).setAlpha(0.9);
  }

  followPath(time) {
    const p = this.path;
    const { x, y } = this.player.feet;
    let target = p.points[0];
    while (target && Math.hypot(target.x - x, target.y - y) <= ARRIVE_PX) {
      p.points.shift();
      target = p.points[0];
    }
    if (!target) {
      const seat = p.seat;
      this.stopWalk();
      // 좌석을 눌렀던 거면 도착해서 바로 앉는다
      if (seat && this.findNearSeat() === seat) {
        this.nearSeat = seat;
        this.interact();
      }
      return { vx: 0, vy: 0 };
    }
    // 오래 못 움직이면(다른 사람에게 막힘 등) 멈춘다
    if (!p.lastPos || Math.hypot(p.lastPos.x - x, p.lastPos.y - y) > 1) {
      p.lastPos = { x, y };
      p.lastMoveAt = time;
    } else if (time - p.lastMoveAt > STUCK_MS) {
      this.stopWalk();
      return { vx: 0, vy: 0 };
    }
    // 8방향으로만 걷는다 (다른 사람 화면에서 예측하기 쉽게)
    const dx = target.x - x;
    const dy = target.y - y;
    return { vx: Math.abs(dx) > 1 ? Math.sign(dx) : 0, vy: Math.abs(dy) > 1 ? Math.sign(dy) : 0 };
  }

  stopWalk() {
    this.path = null;
    this.walkMarker?.setVisible(false);
  }

  isSeatTaken(seat) {
    return [...this.remotes.values()].some((r) => r.player.seat?.id === seat.id);
  }

  // ── 내 상태 전송: 출발·방향 전환·정지·앉기/서기 때만, 걷는 중엔 1초마다 한 번 ──
  myState() {
    const p = this.player;
    return {
      x: Math.round(p.anchor.x),
      y: Math.round(p.anchor.y),
      dir: p.dir,
      vx: p.vx,
      vy: p.vy,
      moving: p.vx !== 0 || p.vy !== 0,
      seat: p.seat ? p.seat.id : null,
    };
  }

  syncMe(time) {
    if (!this.net) return;
    const s = this.myState();
    const last = this.lastSent;
    const changed = s.vx !== last.vx || s.vy !== last.vy || s.seat !== last.seat || s.dir !== last.dir;
    const heartbeat = s.moving && time - this.lastSentAt > HEARTBEAT_MS;
    if (changed || heartbeat) {
      this.net.send(s);
      this.lastSent = s;
      this.lastSentAt = time;
    }
  }

  // ── 다른 사람 ──
  async addRemote(uid, state) {
    this.loading.set(uid, state);
    this.onMemberState(uid, state);
    const profile = await fetchProfile(this.session.db, uid, state.profileV ?? 0);
    // 프로필을 불러오는 사이에 나갔거나, 상태가 바뀌었을 수 있다
    if (!this.loading.has(uid) || this.remotes.has(uid) || !this.sys.isActive()) return;
    const latest = this.loading.get(uid);
    this.loading.delete(uid);
    const player = new Player(this, latest.x, latest.y, { ...profile, dir: latest.dir });
    this.addColliders(player);
    const r = { uid, player, profile, state: latest, corr: null };
    this.remotes.set(uid, r);
    this.applyRemote(r, latest, true);
    this.onRemoteReady(r);
  }

  onRemoteReady() {}

  updateRemote(uid, state) {
    this.onMemberState(uid, state);
    const r = this.remotes.get(uid);
    if (r) this.applyRemote(r, state, false);
    else if (this.loading.has(uid)) this.loading.set(uid, state);
  }

  applyRemote(r, s, first) {
    const p = r.player;
    const prev = r.state;
    r.state = s;
    // 앉기 / 서기
    const seat = s.seat ? this.seatById[s.seat] : null;
    if (seat && p.seat !== seat) {
      if (p.isSitting) p.standUp();
      p.sitOn(seat);
    } else if (!seat && p.isSitting) {
      p.standUp(s.x, s.y);
    }
    // 하고 있는 1인 게임
    if (first || s.playing !== prev.playing) p.setPlaying(GAME_BY_ID[s.playing]?.name ?? null);
    // 아바타를 바꿨으면 프로필을 다시 읽어 모습을 바꾼다
    if (!first && s.profileV !== prev.profileV) {
      fetchProfile(this.session.db, r.uid, s.profileV ?? 0).then((pf) => {
        const cur = this.remotes.get(r.uid);
        if (!cur) return;
        cur.profile = pf;
        cur.player.setLook(pf);
        this.onRemoteReady(cur);
      });
    }
    // 리액션: 누른 시각(reactionAt)이 바뀌었을 때만 새로 보여 준다 (같은 리액션 연속도 OK)
    // 처음 들어올 때 이미 있던 리액션은 '졸기'만 보여 준다
    if (first) {
      if (s.reaction === 'sleep') p.react('sleep');
    } else if (s.reactionAt !== prev.reactionAt) {
      p.react(s.reaction);
    }
    if (seat) return;
    // 위치 보정: 많이 어긋나면 순간이동, 조금이면 잠깐 속도를 더해 따라잡는다
    p.dir = s.dir;
    const dx = s.x - p.anchor.x;
    const dy = s.y - p.anchor.y;
    if (first || Math.hypot(dx, dy) > SNAP_DISTANCE) {
      p.teleport(s.x, s.y);
      r.corr = null;
    } else {
      r.corr = { x: (dx * 1000) / CORRECT_MS, y: (dy * 1000) / CORRECT_MS, until: this.time.now + CORRECT_MS };
    }
    if (!s.moving) p.showIdle();
  }

  // 받은 방향대로 계속 걸어가게 그린다 (다음 소식이 올 때까지 예측)
  updateRemoteMotion(r, time) {
    const p = r.player;
    if (p.isSitting) return;
    const corr = r.corr && time < r.corr.until ? r.corr : undefined;
    p.move(r.state.vx || 0, r.state.vy || 0, corr);
    if (!r.state.moving) {
      p.dir = r.state.dir;
      p.showIdle();
    }
  }

  removeRemote(uid) {
    this.loading.delete(uid);
    const r = this.remotes.get(uid);
    if (r) {
      r.player.destroy();
      this.remotes.delete(uid);
    }
    if (!this.leaving) this.onMemberLeave(uid);
  }

  nameOf(uid) {
    if (uid === this.session?.uid) return this.profile.name;
    return this.remotes.get(uid)?.profile.name;
  }

  // ── 채팅·리액션 ──
  sendChat(text) {
    text = text.slice(0, 100);
    if (this.net) this.net.sendChat(this.profile.name, text);
    else this.showChat({ uid: 'me', name: this.profile.name, text }, true);
  }

  showChat(msg, isNew) {
    const mine = msg.uid === (this.session?.uid ?? 'me');
    hud.addChatLog(msg.name, msg.text, mine, msg.id);
    if (!isNew) return;
    const speaker = mine ? this.player : this.remotes.get(msg.uid)?.player;
    speaker?.say(msg.text);
  }

  setReaction(type) {
    this.player.react(type);
    this.net?.send({ reaction: type, reactionAt: Date.now() });
  }

  // 채팅·설정창 등에 글자를 칠 때는 게임 키 입력을 끈다
  setTyping(typing) {
    this.typing = typing;
    this.lastInputAt = Date.now();
    const kb = this.input.keyboard;
    if (!kb) return;
    kb.enabled = !typing;
    if (typing) kb.disableGlobalCapture();
    else {
      kb.enableGlobalCapture();
      kb.resetKeys();
    }
  }

  // [아바타 변경] → 설정창 → 저장하면 내 모습을 바꾸고 다른 사람에게 알린다
  async editAvatar() {
    this.setTyping(true);
    let profile = await openAvatarDialog(this.profile, { title: '아바타 변경', submitText: '저장', cancellable: true });
    this.setTyping(false);
    if (!profile || !this.sys.isActive()) return;
    // 저장하기 전에 먼저 바꿔 둔다 (내가 저장한 것을 '관리자가 바꿨다'로 착각하지 않도록)
    profile = { ...profile, items: this.profile.items ?? null }; // 입은 아이템은 그대로
    this.profile = profile;
    this.registry.set('profile', profile);
    if (this.session) await saveProfile(this.session.db, this.session.uid, profile);
    this.player.setLook(profile);
    this.updateStatus();
    // 다른 사람들은 profileV가 바뀐 것을 보고 내 프로필을 다시 읽는다
    this.net?.send({ profileV: Date.now() });
    this.onProfileChanged();
  }

  onProfileChanged() {}

  // DB의 내 프로필이 바뀌었을 때 (관리자가 닉네임을 바꾼 경우 등)
  applyServerProfile(p) {
    const cur = this.profile;
    const items = p.items ?? null;
    const key = (o) => JSON.stringify(Object.entries(o || {}).sort()); // 순서와 상관없이 비교
    const same = (a, b) => key(a) === key(b);
    if (p.name === cur.name && p.gender === cur.gender && p.color === cur.color && same(items, cur.items)) return;
    this.profile = { name: p.name, gender: p.gender, color: p.color, items };
    this.registry.set('profile', this.profile);
    this.player.setLook(this.profile);
    this.updateStatus();
    this.net?.send({ profileV: Date.now() });
    this.onProfileChanged();
    if (p.name !== cur.name) hud.toast(`닉네임이 '${p.name}'(으)로 바뀌었어요.`);
  }

  // ── 좌석·상호작용 ──
  findNearSeat() {
    const { x, y } = this.player.feet;
    const taken = new Set([...this.remotes.values()].map((r) => r.player.seat?.id));
    let best = null;
    let bestDist = SIT_DISTANCE;
    for (const seat of this.seats) {
      if (taken.has(seat.id)) continue;
      const d = Phaser.Math.Distance.Between(x, y, seat.cx, seat.cy);
      if (d < bestDist) {
        best = seat;
        bestDist = d;
      }
    }
    return best;
  }

  // E 키: 앉아 있으면 일어나고, 좌석 근처면 앉고, 그 밖의 물건 근처면 그것을 쓴다
  interact() {
    if (this.leaving) return;
    if (this.player.isSitting) {
      this.standUp();
    } else if (this.nearSeat) {
      const seat = this.nearSeat;
      this.player.sitOn(seat);
      this.seatMarker.setVisible(false);
      this.stopWalk();
      hud.setHint(SIT_HINT);
      hud.showMenuButton(this.hasSeatMenu);
      this.onSat(seat);
    } else if (this.nearThing) {
      this.nearThing.action();
    }
  }

  standUp() {
    if (!this.player.isSitting) return;
    this.player.standUp();
    hud.showMenuButton(false);
    this.onStood();
  }

  onKicked() {
    this.leaving = true;
    this.scene.pause();
    for (const uid of [...this.remotes.keys()]) this.removeRemote(uid);
    hud.setStatus('연결 끊김');
    hud.showNotice('다른 탭에서 접속 중이에요.\n이 탭은 연결을 끊었어요.', '이 탭에서 다시 접속', () => location.reload());
  }

  // 창 크기에 맞춰 확대 배율을 정한다. 맵이 화면에 다 들어가면 가운데 고정, 아니면 캐릭터를 따라간다.
  fitCamera() {
    const cam = this.cameras.main;
    const { width, height } = this.scale;
    const zoom = Phaser.Math.Clamp(Math.floor(Math.min(width / this.mapSize.w, height / this.mapSize.h)), 2, 4);
    cam.setZoom(zoom);
    if (this.mapSize.w * zoom <= width && this.mapSize.h * zoom <= height) {
      cam.stopFollow();
      cam.removeBounds();
      cam.centerOn(this.mapSize.w / 2, this.mapSize.h / 2);
    } else {
      cam.setBounds(0, 0, this.mapSize.w, this.mapSize.h);
      cam.startFollow(this.player.anchor, true);
    }
  }

  // 맵 위에 띄우는 HTML 이름표 (장면이 끝나면 지운다)
  makeLabel(className, text, iconName) {
    const el = document.createElement('div');
    el.className = className;
    if (iconName) setIconText(el, iconName, text);
    else el.textContent = text;
    document.getElementById('tags').appendChild(el);
    this.cleanups.push(() => el.remove());
    return el;
  }

  // 이름표를 맵 위 (x, y) 지점에 맞춘다 (매 프레임)
  placeLabel(el, x, y) {
    const p = this.toScreen(x, y);
    el.style.transform = `translate(${Math.round(p.x)}px, ${Math.round(p.y)}px)`;
  }

  // 월드 좌표 → 화면 좌표 (HTML 이름표 등을 맵 위에 띄울 때)
  toScreen(x, y) {
    const cam = this.cameras.main;
    return { x: (x - cam.worldView.x) * cam.zoom, y: (y - cam.worldView.y) * cam.zoom };
  }

  objectByName(name) {
    return this.objects.find((o) => o.name === name);
  }
}
