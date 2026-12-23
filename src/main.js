import Phaser from 'phaser';
import PreloadScene from './scenes/PreloadScene.js';
import LobbyScene from './scenes/LobbyScene.js';
import RoomScene from './scenes/RoomScene.js';
import ShowcaseScene from './scenes/ShowcaseScene.js';
import BasementScene from './scenes/BasementScene.js';
import { connect } from './net/firebase.js';
import Session from './net/Session.js';
import { getProfile, saveProfile, recordVisit } from './data/profile.js';
import { openAvatarDialog } from './ui/avatarDialog.js';
import * as hud from './ui/hud.js';
import { startEvent, onProgress, pieceCount } from './event/event.js';
import './ui/pixel.css';
import './ui/icons.css';
import { SITE_CLOSED } from './siteClosed.js';

async function boot() {
  // 영업 중단 중이면 안내 창만 띄우고 끝 (접속·게임을 시작하지 않으므로 다른 기능은 모두 막힌다)
  if (SITE_CLOSED.on) {
    const box = document.getElementById('closed');
    box.querySelector('p').textContent = SITE_CLOSED.message;
    box.hidden = false;
    return;
  }
  hud.init();
  hud.setStatus('접속 중…');
  let session = null;
  let profile;
  try {
    const conn = await connect();
    profile = conn ? await getProfile(conn.db, conn.uid) : null;
    if (!profile) {
      // 처음 온 사람: 아바타 설정창을 먼저 띄운다
      hud.setStatus('아바타를 만들어 주세요');
      profile = await openAvatarDialog(null);
      if (conn) await saveProfile(conn.db, conn.uid, profile);
    }
    if (conn) {
      recordVisit(conn.db, conn.uid, profile); // 기다리지 않는다
      profile = { name: profile.name, gender: profile.gender, color: profile.color, items: profile.items ?? null };
      session = new Session(conn.db, conn.uid);
      session.start();
      // 크리스마스 이벤트 (기간 중에만): 내 진행 상황 → 찢어진 종이 버튼
      startEvent(session);
      onProgress((p) => hud.setPaperButton(pieceCount(p), Boolean(p.combined)));
    }
  } catch (err) {
    console.error(err);
    hud.setStatus('접속 실패 — 새로고침해 주세요');
    return;
  }

  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent: 'game',
    backgroundColor: '#1e1a16',
    pixelArt: true, // 픽셀 그래픽이 흐려지지 않게
    roundPixels: true,
    scale: {
      mode: Phaser.Scale.RESIZE, // 브라우저 창 크기에 맞춤
    },
    physics: {
      default: 'arcade',
      arcade: { debug: false },
    },
    callbacks: {
      // 장면이 시작되기 전에 접속 정보를 넘겨준다
      preBoot: (g) => {
        g.registry.set('boot', { session });
        g.registry.set('profile', profile);
      },
    },
    scene: [PreloadScene, LobbyScene, RoomScene, ShowcaseScene, BasementScene],
  });
  window.__game = game; // 브라우저 콘솔에서 상태를 살펴볼 때 사용
}

boot();
