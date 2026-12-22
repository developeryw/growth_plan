// 지하실 (크리스마스 이벤트): 로비 비밀 책장의 비밀번호를 푼 사람만 들어온다.
// 서로 보이고 채팅도 되지만, 지하실을 연 사람끼리만 (보안 규칙이 확인).
// 나가는 길은 위쪽 [로비로 가기] 버튼뿐 → 로비 입구에 선다 (책장으로 나가면 비밀이 드러나니까)
import AreaScene from './AreaScene.js';
import * as hud from '../ui/hud.js';
import { basementOpen, saveItems } from '../event/event.js';
import { openBasementWelcome, openWardrobe, closeWardrobe, basementWelcomeHidden } from '../event/eventUi.js';

const $ = (id) => document.getElementById(id);
let welcomed = false; // 환영 안내는 접속할 때 한 번

export default class BasementScene extends AreaScene {
  constructor() {
    super('basement');
  }

  create() {
    this.buildMap('basement-map');
    this.hasSeatMenu = false;
    const spawn = this.objectByName('spawn');
    this.createMe(spawn.x + Math.round((Math.random() - 0.5) * 20), spawn.y, 'down');
    const w = this.objectByName('wardrobe');
    this.wardrobe = { x: w.x + w.width / 2, y: w.y + w.height };

    // 비밀을 풀지 않았거나 이벤트가 끝났으면 로비로 돌려보낸다
    if (!this.session || !basementOpen()) {
      this.time.delayedCall(100, () => this.backToLobby());
      return;
    }

    const bar = $('basement-bar');
    bar.hidden = false;
    $('basement-exit').onclick = () => this.backToLobby();
    this.cleanups.push(() => {
      bar.hidden = true;
      $('basement-exit').onclick = null;
      closeWardrobe();
    });

    this.cameras.main.fadeIn(700, 0, 0, 0);
    this.startNet('basement');
    this.session.setArea('basement');
    if (!welcomed && !basementWelcomeHidden()) {
      welcomed = true;
      this.time.delayedCall(800, () => this.withModal(() => openBasementWelcome()));
    }
  }

  areaLabel() {
    return '지하실';
  }

  nearInteraction() {
    const { x, y } = this.player.feet;
    if (Math.abs(x - this.wardrobe.x) < 22 && y - this.wardrobe.y < 18) {
      return { hint: 'E: 옷장 열기', action: () => this.openWardrobe() };
    }
    return null;
  }

  // 옷장: 누를 때마다 내 모습을 바로 바꾸고 저장 → 다른 사람에게도 보인다
  openWardrobe() {
    return this.withModal(() =>
      openWardrobe(this.profile.items, this.profile.gender, (items) => {
        this.profile = { ...this.profile, items };
        this.registry.set('profile', this.profile);
        this.player.setItems(items);
        saveItems(items)
          .then(() => this.net?.send({ profileV: Date.now() }))
          .catch((err) => {
            console.error(err);
            hud.toast('아이템을 저장하지 못했어요.');
          });
      }),
    );
  }

  async backToLobby() {
    if (this.leaving) return;
    this.leaving = true;
    closeWardrobe(); // 옷장 창이 열려 있으면 닫고 나간다
    await this.net?.leave().catch((err) => console.error(err));
    this.fadeTo('lobby', { fromBasement: true });
  }
}
