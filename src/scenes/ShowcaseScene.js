// 게임 전시관: 조마다 오락기 1대씩 6대. 오락기 안에 그 조 사람들이 만든 게임이 모두 들어 있다.
// 오락기 앞에서 E 또는 오락기 클릭 → 그 조의 게임 목록(제목·만든 사람·소개) → [플레이]로 새 탭에서 게임 열기
// 출처를 모르는 게임은 '기타' 오락기에 (showcase.json에서 team을 "기타"로)
// 게임 목록은 src/data/showcase.json
import Phaser from 'phaser';
import AreaScene from './AreaScene.js';
import showcase from '../data/showcase.json';
import { openTeamCard, closeTeamCard } from '../ui/showcaseUi.js';
import { ask, closeAsk } from '../ui/ask.js';

const EXIT_DEPTH = 6; // 출구 안쪽으로 이만큼(px) 걸어 들어가면 나가기
const NEAR_DISTANCE = 18; // 오락기 앞 이 거리 안이면 E로 보기
const T = 16;

export default class ShowcaseScene extends AreaScene {
  constructor() {
    super('showcase');
  }

  teamName(team) {
    // 숫자는 "1조"처럼, 글자(예: '기타')는 그대로
    return showcase.teams?.[team] || (typeof team === 'number' ? `${team}조` : String(team));
  }

  create() {
    this.buildMap('showcase-map');
    this.hasSeatMenu = false;
    this.exiting = false;
    this.cardOpen = false;
    this.hovered = null;

    const spawn = this.objectByName('spawn');
    this.createMe(spawn.x + Math.round((Math.random() - 0.5) * 24), spawn.y, 'up');

    const ex = this.objectByName('exit');
    this.exitRect = { x: ex.x, y: ex.y, w: ex.width, h: ex.height };

    // 오락기 6대: 위에 "1조 · 게임 6개" 간판, 클릭하면 그 조의 게임 목록
    this.machines = this.objects
      .filter((o) => o.type === 'machine')
      .map((o) => {
        const team = o.props.team;
        const games = showcase.games.filter((g) => g.team === team);
        const m = { team, name: this.teamName(team), games, x: o.x + T / 2, y: o.y + T / 2, front: { x: o.x + T / 2, y: o.y + T + 4 } };
        m.label = this.makeLabel('door-label showcase', `${m.name} · 게임 ${games.length}개`, 'arcade');
        this.add
          .zone(m.x, m.y, T, T)
          .setInteractive({ useHandCursor: true })
          .on('pointerdown', () => this.openCard(m))
          .on('pointerover', () => (this.hovered = m))
          .on('pointerout', () => this.hovered === m && (this.hovered = null));
        return m;
      });

    this.cleanups.push(closeAsk, closeTeamCard);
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
    return m ? { hint: `E: ${m.name} 게임 보기`, action: () => this.openCard(m) } : null;
  }

  async openCard(m) {
    if (this.cardOpen || this.leaving || this.exiting) return;
    this.cardOpen = true;
    this.stopWalk();
    this.player.move(0, 0);
    this.setTyping(true);
    await openTeamCard(m.name, m.games);
    this.cardOpen = false;
    if (this.sys.isActive()) this.setTyping(false);
  }

  // ── 매 프레임: 이름표 위치, 출구로 걸어 들어가면 나가기 ──
  areaUpdate() {
    // 가까이 있거나 마우스를 올린 오락기의 간판을 밝게
    const active = this.hovered || this.nearMachine();
    for (const m of this.machines) {
      this.placeLabel(m.label, m.x, m.y - T / 2);
      m.label.classList.toggle('active', m === active);
    }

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
