// 캐릭터 한 명 (나 / 다른 사람 공통)
//   anchor = 발밑의 보이지 않는 상자. 물리 충돌과 위치를 담당한다.
//   base   = 피부·머리·신발 그림
//   outfit = 흰색 점프수트 그림 → setTint()로 원하는 색을 입힌다
//   tag    = 머리 위 이름·말풍선·리액션 (HTML이라 글자가 선명하다)
import { REACTION_BY_TYPE, REACTION_MS } from '../data/reactions.js';
import { icon } from '../ui/icons.js';
import { resolveItems, LAYERS } from '../event/items.js';

export const DIRS = ['down', 'left', 'right', 'up'];
export const SPEED = 80; // 초당 픽셀
const SIT_COL = 3; // 시트에서 '앉기' 자세가 있는 열
const BUBBLE_MS = 4000;
const DIR_VEC = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };

// 리액션 모션: 아바타가 위아래(hop)·좌우(sway)로 몇 픽셀 움직인다
//   from→to 를 duration(ms) 동안 오가고 repeat번 반복 (-1이면 리액션이 끝날 때까지), hold면 끝 위치에 멈춰 있음
const MOTIONS = {
  hello: { prop: 'sway', from: -2, to: 2, duration: 140, repeat: 5 }, // 좌우로 흔들흔들
  fighting: { prop: 'hop', from: 0, to: -3, duration: 110, repeat: 3 }, // 힘차게 콩콩
  hand: { prop: 'hop', from: 0, to: -2, duration: 220, repeat: 0 }, // 번쩍 들썩
  win: { prop: 'hop', from: 0, to: -6, duration: 150, repeat: 4 }, // 방방 뛰기
  lose: { prop: 'hop', from: 0, to: 2, duration: 500, hold: true }, // 축 처지기
  clap: { prop: 'hop', from: 0, to: -1, duration: 70, repeat: 9 }, // 빠르게 들썩들썩
  think: { prop: 'sway', from: 0, to: -1, duration: 700, repeat: 1 }, // 갸웃
  heart: { prop: 'hop', from: 0, to: -3, duration: 180, repeat: 1 }, // 콩콩
  again: { prop: 'hop', from: 0, to: 2, duration: 280, repeat: 3 }, // 꾸벅꾸벅 조르기
  sleep: { prop: 'hop', from: 0, to: 1, duration: 900, repeat: -1 }, // 천천히 숨쉬기
};

export function createPlayerAnims(scene) {
  for (const key of ['body-male', 'body-female']) {
    DIRS.forEach((dir, row) => {
      const f = row * 4;
      scene.anims.create({
        key: `${key}-walk-${dir}`,
        frames: scene.anims.generateFrameNumbers(key, { frames: [f + 1, f, f + 2, f] }),
        frameRate: 8,
        repeat: -1,
      });
    });
  }
}

export default class Player {
  constructor(scene, x, y, { name = '', gender = 'male', color = 0xff8a3d, dir = 'down', isMe = false, items = null } = {}) {
    this.scene = scene;
    this.bodyKey = `body-${gender}`;
    this.dir = dir;
    this.seat = null;
    this.vx = 0;
    this.vy = 0;
    this.hop = 0; // 리액션 모션: 위아래로 움직인 거리
    this.sway = 0; // 리액션 모션: 좌우로 움직인 거리

    this.anchor = scene.add.zone(x, y, 10, 6);
    scene.physics.add.existing(this.anchor);
    this.anchor.body.setCollideWorldBounds(true);

    this.base = scene.add.sprite(x, y, this.bodyKey).setOrigin(0.5, 1);
    // 옷 그림은 남/여가 다르다 (여자는 머리핀도 옷 색으로 칠해짐)
    this.outfit = scene.add.sprite(x, y, `outfit-${gender}`).setOrigin(0.5, 1).setTint(color);
    this.gender = gender;
    this.itemSprites = {}; // 크리스마스 이벤트 꾸미기 아이템: 층 이름 → 그림
    this.setItems(items);
    this.showIdle();

    this.tag = document.createElement('div');
    this.tag.className = 'tag' + (isMe ? ' me' : '');
    this.tag.innerHTML =
      '<div class="bubble" hidden></div><div class="reaction" hidden></div><div class="playing" hidden></div><div class="name"></div>';
    this.tag.querySelector('.name').textContent = name;
    document.getElementById('tags').appendChild(this.tag);

    // 물리 계산이 끝난 뒤 그림과 이름표를 발밑 상자에 맞춘다
    scene.events.on('postupdate', this.syncView, this);
  }

  // 성별·옷 색·이름을 바꾼다 (아바타 변경)
  setLook({ name, gender, color, items = null }) {
    this.bodyKey = `body-${gender}`;
    this.gender = gender;
    this.base.setTexture(this.bodyKey);
    this.outfit.setTexture(`outfit-${gender}`).setTint(color);
    this.setItems(items);
    this.tag.querySelector('.name').textContent = name;
    if (this.isSitting) this.base.setFrame(this.frameOf(SIT_COL));
    else this.showIdle();
  }

  // 꾸미기 아이템 입히기 (items = { head, face, back, set } 또는 null)
  setItems(items) {
    const want = resolveItems(items);
    // 산타·루돌프 옷은 점프수트 대신 입는다
    const suitKey = want.suit ? `suit-${want.suit}-${this.gender}` : null;
    this.setLayer('suit', suitKey, 16);
    this.outfit.setVisible(!suitKey);
    for (const layer of LAYERS) this.setLayer(layer, want[layer] || null, 24);
  }

  setLayer(layer, key, size) {
    const cur = this.itemSprites[layer];
    if (!key) {
      cur?.destroy();
      delete this.itemSprites[layer];
      return;
    }
    if (cur && cur.texture.key === key) return;
    cur?.destroy();
    if (!this.scene.textures.exists(key)) return;
    this.itemSprites[layer] = this.scene.add.sprite(this.anchor.x, this.anchor.y, key).setOrigin(0.5, 1);
    this.itemSprites[layer].frameSize = size;
  }

  get feet() {
    return { x: this.anchor.x, y: this.anchor.y };
  }

  get isSitting() {
    return this.seat !== null;
  }

  frameOf(col) {
    return DIRS.indexOf(this.dir) * 4 + col;
  }

  showIdle() {
    this.base.anims.stop();
    this.base.setFrame(this.frameOf(0));
  }

  // vx, vy: -1, 0, 1 (가려는 방향). extra: 위치 보정용 추가 속도
  move(vx, vy, extra = { x: 0, y: 0 }) {
    this.vx = vx;
    this.vy = vy;
    if (this.isSitting) return;
    const len = Math.hypot(vx, vy) || 1;
    this.anchor.body.setVelocity((vx / len) * SPEED + extra.x, (vy / len) * SPEED + extra.y);
    if (vx === 0 && vy === 0) {
      this.showIdle();
      return;
    }
    this.dir = vx < 0 ? 'left' : vx > 0 ? 'right' : vy < 0 ? 'up' : 'down';
    this.base.anims.play(`${this.bodyKey}-walk-${this.dir}`, true);
  }

  sitOn(seat) {
    this.seat = seat;
    this.vx = this.vy = 0;
    this.anchor.body.stop();
    this.anchor.body.enable = false; // 앉아 있는 동안은 가구와 충돌하지 않음
    this.dir = seat.facing;
    this.base.anims.stop();
    this.base.setFrame(this.frameOf(SIT_COL));
    this.anchor.setPosition(seat.cx, seat.cy + 3);
  }

  // 일어날 위치를 정해 주지 않으면 좌석 앞(바라보는 방향으로 한 칸)에 선다.
  // 앞이 테이블처럼 막혀 있으면 뒤 → 옆 순서로 빈칸을 찾는다 (막힌 칸에 서면 가구를 뚫고 지나가게 된다)
  standUp(x, y) {
    const seat = this.seat;
    if (!seat) return;
    this.seat = null;
    this.anchor.body.enable = true;
    if (x == null || y == null) ({ x, y } = this.standSpot(seat));
    this.anchor.body.reset(x, y);
    this.showIdle();
  }

  standSpot(seat) {
    const [dx, dy] = DIR_VEC[seat.facing];
    const grid = this.scene.walkGrid; // 지나갈 수 있는 칸 표 (없으면 앞에 선다)
    const tx = Math.floor(seat.cx / 16);
    const ty = Math.floor(seat.cy / 16);
    for (const [ox, oy] of [[dx, dy], [-dx, -dy], [dy, dx], [-dy, -dx]]) {
      if (!grid || grid[ty + oy]?.[tx + ox]) return { x: seat.cx + ox * 16, y: seat.cy + oy * 16 + 3 };
    }
    return { x: seat.cx + dx * 16, y: seat.cy + dy * 16 + 3 };
  }

  teleport(x, y) {
    this.anchor.body.reset(x, y);
  }

  get name() {
    return this.tag.querySelector('.name').textContent;
  }

  // 방장이면 이름 앞에 왕관
  setHost(isHost) {
    this.tag.classList.toggle('host', isHost);
  }

  // 머리 위 "(주사위) ○○ 하는 중" (null이면 지움)
  setPlaying(gameName) {
    const el = this.tag.querySelector('.playing');
    if (gameName) el.replaceChildren(icon('dice'), ` ${gameName} 하는 중`);
    el.hidden = !gameName;
  }

  say(text) {
    const el = this.tag.querySelector('.bubble');
    el.textContent = text;
    el.hidden = false;
    clearTimeout(this.bubbleTimer);
    this.bubbleTimer = setTimeout(() => (el.hidden = true), BUBBLE_MS);
  }

  // type이 null이면 리액션을 지운다. '졸기'는 풀릴 때까지 계속 표시된다.
  react(type) {
    const el = this.tag.querySelector('.reaction');
    clearTimeout(this.reactionTimer);
    this.hopTween?.stop();
    this.hop = 0;
    this.sway = 0;
    const r = type && REACTION_BY_TYPE[type];
    if (!r) {
      el.hidden = true;
      this.reaction = null;
      return;
    }
    this.reaction = type;
    el.replaceChildren(icon(r.type, 2)); // 32×32 도트 아이콘
    el.hidden = false;
    const m = MOTIONS[type];
    if (m) {
      this[m.prop] = m.from;
      this.hopTween = this.scene.tweens.add({
        targets: this,
        [m.prop]: m.to,
        duration: m.duration,
        yoyo: !m.hold,
        repeat: m.hold ? 0 : m.repeat,
        ease: 'Sine.easeInOut',
        onComplete: () => {
          if (!m.hold) this[m.prop] = 0;
        },
      });
    }
    if (type !== 'sleep') {
      this.reactionTimer = setTimeout(() => this.react(null), REACTION_MS);
    }
  }

  syncView() {
    const { x, y } = this.anchor;
    // 앉아 있을 때는 발 위치 기준이 조금 다르다
    const footY = y + 3 + Math.round(this.hop);
    const drawX = x + Math.round(this.sway);
    this.base.setPosition(drawX, footY);
    this.outfit.setPosition(drawX, footY);
    this.outfit.setFrame(this.base.frame.name);
    // 아래쪽에 있는 사람이 앞에 그려지도록
    const depth = 10 + y / 1000;
    this.base.setDepth(depth);
    this.outfit.setDepth(depth + 0.0001);
    // 아이템: 몸과 같은 칸(방향·자세)을 그린다
    const frame = this.base.frame.name;
    ['suit', ...LAYERS].forEach((layer, i) => {
      const s = this.itemSprites[layer];
      if (!s) return;
      s.setPosition(drawX, footY).setFrame(frame).setDepth(depth + 0.0002 + i * 0.00001);
    });

    // 화면 좌표로 바꿔서 이름표를 머리 위에 둔다
    const cam = this.scene.cameras.main;
    const sx = (x - cam.worldView.x) * cam.zoom;
    const sy = (footY - 24 - cam.worldView.y) * cam.zoom;
    this.tag.style.transform = `translate(${Math.round(sx)}px, ${Math.round(sy)}px)`;
  }

  destroy() {
    this.scene.events.off('postupdate', this.syncView, this);
    clearTimeout(this.bubbleTimer);
    clearTimeout(this.reactionTimer);
    this.hopTween?.stop();
    this.anchor.destroy();
    this.base.destroy();
    this.outfit.destroy();
    for (const s of Object.values(this.itemSprites)) s.destroy();
    this.tag.remove();
  }
}
