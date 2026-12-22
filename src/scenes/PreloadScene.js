// 그림·맵을 한 번만 불러 두고 로비로 넘어간다
import Phaser from 'phaser';
import { ITEM_SHEETS, SUIT_SHEETS } from '../event/items.js';
import { createPlayerAnims } from '../objects/Player.js';
import { assetUrl } from '../assetUrl.js';

export default class PreloadScene extends Phaser.Scene {
  constructor() {
    super('preload');
  }

  preload() {
    // 앞에 '/'를 붙이지 않아야 GitHub Pages 하위 주소에서도 파일을 찾는다
    this.load.tilemapTiledJSON('lobby-map', assetUrl('assets/maps/lobby.json'));
    this.load.tilemapTiledJSON('room-map', assetUrl('assets/maps/room.json'));
    this.load.tilemapTiledJSON('showcase-map', assetUrl('assets/maps/showcase.json'));
    this.load.tilemapTiledJSON('basement-map', assetUrl('assets/maps/basement.json'));
    this.load.image('lobby-tiles', assetUrl('assets/tilesets/lobby.png'));
    // 크리스마스 이벤트 꾸미기 아이템
    for (const key of ITEM_SHEETS) this.load.spritesheet(key, assetUrl(`assets/sprites/items/${key}.png`), { frameWidth: 24, frameHeight: 32 });
    for (const key of SUIT_SHEETS) this.load.spritesheet(key, assetUrl(`assets/sprites/items/${key}.png`), { frameWidth: 16, frameHeight: 24 });
    // 같은 타일 그림을 한 칸씩 잘라 쓸 수 있게도 불러 둔다 (콜라·팝콘 등)
    this.load.spritesheet('tile-sprites', assetUrl('assets/tilesets/lobby.png'), { frameWidth: 16, frameHeight: 16 });
    for (const key of ['body-male', 'body-female', 'outfit-male', 'outfit-female']) {
      this.load.spritesheet(key, assetUrl(`assets/sprites/${key}.png`), { frameWidth: 16, frameHeight: 24 });
    }
  }

  create() {
    createPlayerAnims(this);
    this.scene.start('lobby');
  }
}
