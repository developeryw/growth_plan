// 게임 전시관: 교육반이 만든 게임을 조별 부스에 오락기로 전시한다.
// 오락기 앞에서 E 또는 오락기 클릭 → 소개 카드 → [플레이]로 새 탭에서 게임 열기
// 게임 목록은 src/data/showcase.json (부스 하나에 오락기 최대 8대)
import Phaser from 'phaser';
import AreaScene from './AreaScene.js';
import showcase from '../data/showcase.json';
import { openGameCard, closeGameCard } from '../ui/showcaseUi.js';
import * as hud from '../ui/hud.js';
import { ask, closeAsk } from '../ui/ask.js';

const BOOTH_SLOTS = 8; // 부스 하나의 오락기 자리 수
const EXIT_DEPTH = 6; // 출구 안쪽으로 이만큼(px) 걸어 들어가면 나가기
const NEAR_DISTANCE = 18; // 오락기 앞 이 거리 안이면 E로 보기
const T = 16;

export default class ShowcaseScene extends AreaScene {
  constructor() {
    super('showcase');
  }

  // 게임 목록을 보고 부스마다 오락기를 놓는다 (충돌·길찾기에도 들어가도록 맵을 만들 때 놓는다)
  decorateMap(map) {
    const booths = map.getObjectLayer('objects').objects.filter((o) => o.type === 'booth');
    const furniture = this.layers.furniture;
    this.machines = [];
    this.booths = [];
    for (const b of booths) {
      const prop = (name) => b.properties.find((p) => p.name === name).value;
      const team = prop('team');
      const arcadeTile = prop('arcade'); // 이 부스 오락기 그림 (조마다 색이 다르다)
      const games = showcase.games.filter((g) => g.team === team);
      if (games.length > BOOTH_SLOTS) console.warn(`${team}조 게임이 ${BOOTH_SLOTS}개보다 많아서 일부만 전시해요.`);
      const shown = games.slice(0, BOOTH_SLOTS);
      // 부스 가운데에 모아서 놓는다
      const tx0 = b.x / T + Math.floor((BOOTH_SLOTS - shown.length) / 2);
      const ty = b.y / T;
      shown.forEach((game, i) => {
        const tx = tx0 + i;
        furniture.putTileAt(arcadeTile, tx, ty);
        this.machines.push({ game, team, x: tx * T + T / 2, y: ty * T + T / 2, front: { x: tx * T + T / 2, y: (ty + 1) * T + 4 } });
      });
      this.booths.push({ team, name: this.teamName(team), count: shown.length, x: b.x + b.width / 2, y: b.y });
    }
  }

  teamName(team) {
    return showcase.teams?.[team] || `${team}조`;
  }

  create() {
    this.buildMap('showcase-map');
    this.hasSeatMenu = false;
    this.exiting = false;
    this.cardOpen = false;

    const spawn = this.objectByName('spawn');
    this.createMe(spawn.x + Math.round((Math.random() - 0.5) * 40), spawn.y, 'up');

    const ex = this.objectByName('exit');
    this.exitRect = { x: ex.x, y: ex.y, w: ex.width, h: ex.height };

    // 부스 이름표 "1조 · 6개"
    for (const b of this.booths) b.label = this.makeLabel('door-label showcase', `${b.name} · 게임 ${b.count}개`, 'arcade');
    // 가까운 오락기 위에 제목을 띄우는 이름표 (하나만 쓰고 옮겨 다닌다)
    this.machineLabel = this.makeLabel('machine-label', '');
    this.machineLabel.hidden = true;

    // 오락기 클릭 → 소개 카드
    for (const m of this.machines) {
      this.add
        .zone(m.x, m.y, T, T)
        .setInteractive({ useHandCursor: true })
        .on('pointerdown', () => this.openCard(m))
        .on('pointerover', () => (this.hovered = m))
        .on('pointerout', () => this.hovered === m && (this.hovered = null));
    }

    this.cleanups.push(closeAsk, closeGameCard);
    this.startNet('showcase');
    this.session?.setArea('showcase');
  }

  areaLabel() {
    return '게임 전시관';
  }

  // 오락기 앞에 서 있으면 E로 소개 카드
  nearMachine() {
    const { x, y } = this.player.feet;
    let best = null;
    let bestDist = NEAR_DISTANCE;
    for (const m of this.machines) {
      const d = Phaser.Math.Distance.Between(x, y, m.front.x, m.front.y);
      if (d < bestDist) {
        best = m;
        bestDist = d;
      }
    }
    return best;
  }

  nearInteraction() {
    const m = this.nearMachine();
    return m ? { hint: `E: '${m.game.title}' 보기`, action: () => this.openCard(m) } : null;
  }

  async openCard(m) {
    if (this.cardOpen || this.leaving || this.exiting) return;
    this.cardOpen = true;
    this.stopWalk();
    this.player.move(0, 0);
    this.setTyping(true);
    await openGameCard(m.game, this.teamName(m.team));
    this.cardOpen = false;
    if (this.sys.isActive()) this.setTyping(false);
  }

  // ── 매 프레임: 이름표 위치, 출구로 걸어 들어가면 나가기 ──
  areaUpdate() {
    const m = this.hovered || this.nearMachine();
    for (const b of this.booths) {
      this.placeLabel(b.label, b.x, b.y);
      b.label.hidden = m?.team === b.team; // 오락기 이름표와 겹치지 않게 잠깐 숨긴다
    }
    if (m) {
      if (this.machineLabel.dataset.key !== m.game.title + m.team) {
        this.machineLabel.dataset.key = m.game.title + m.team;
        this.machineLabel.textContent = m.game.maker ? `${m.game.title} · ${m.game.maker}` : m.game.title;
      }
      this.placeLabel(this.machineLabel, m.x, m.y - T / 2);
    }
    this.machineLabel.hidden = !m;

    if (this.exiting || this.player.isSitting) return;
    if (this.moveDir.vy > 0 && this.nearExit()) this.leave();
  }

  nearExit() {
    const { x, y } = this.player.feet;
    const r = this.exitRect;
    return x >= r.x && x <= r.x + r.w && y >= r.y - EXIT_DEPTH;
  }

  async leave() {
    if (this.leaving || this.exiting) return;
    this.exiting = true;
    this.stopWalk();
    this.player.move(0, 0);
    this.setTyping(true);
    const yes = await ask('로비로 나가시겠습니까?', '나가기', '아니요');
    this.setTyping(false);
    if (!this.sys.isActive() || this.leaving) return;
    if (!yes) {
      const spawn = this.objectByName('spawn');
      this.player.teleport(spawn.x, spawn.y);
      this.exiting = false;
      return;
    }
    this.leaving = true;
    // 실시간 연결에 문제가 있어도(예: 보안 규칙 미적용) 로비로는 꼭 돌아간다
    await this.net?.leave().catch((err) => console.error(err));
    this.fadeTo('lobby', { fromShowcase: true });
  }
}
