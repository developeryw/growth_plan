// 로비 타일셋·캐릭터 스프라이트(PNG)와 초기 로비 맵(Tiled JSON)을 만드는 스크립트.
// 실행: npm run art
//   - 그림(PNG)은 매번 새로 만든다.
//   - 맵(lobby.json)은 파일이 없을 때만 만든다. (Tiled에서 고친 맵을 덮어쓰지 않도록)
//     처음 상태로 되돌리려면: npm run art -- --force-map
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = (p) => path.join(ROOT, 'public/assets', p);

// ───────────── 작은 그림판 ─────────────
function hex(c) {
  c = c.replace('#', '');
  const n = parseInt(c.slice(0, 6), 16);
  const a = c.length > 6 ? parseInt(c.slice(6, 8), 16) : 255;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, a];
}

class Img {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.d = new Uint8Array(w * h * 4);
  }
  px(x, y, c) {
    if (!c || x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = (y * this.w + x) * 4;
    const [r, g, b, a] = hex(c);
    if (a === 255) {
      this.d.set([r, g, b, 255], i);
      return;
    }
    const t = a / 255;
    const da = this.d[i + 3] / 255;
    const oa = t + da * (1 - t);
    for (const [k, v] of [[0, r], [1, g], [2, b]]) {
      this.d[i + k] = Math.round((v * t + this.d[i + k] * da * (1 - t)) / oa);
    }
    this.d[i + 3] = Math.round(oa * 255);
  }
  rect(x, y, w, h, c) {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) this.px(i, j, c);
  }
  ellipse(cx, cy, rx, ry, c) {
    for (let y = 0; y < this.h; y++)
      for (let x = 0; x < this.w; x++) {
        const dx = (x + 0.5 - cx) / rx;
        const dy = (y + 0.5 - cy) / ry;
        if (dx * dx + dy * dy <= 1) this.px(x, y, c);
      }
  }
  alpha(x, y) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return 0;
    return this.d[(y * this.w + x) * 4 + 3];
  }
  blit(src, ox, oy) {
    for (let y = 0; y < src.h; y++)
      for (let x = 0; x < src.w; x++) {
        const s = (y * src.w + x) * 4;
        const t = ((oy + y) * this.w + ox + x) * 4;
        this.d.set(src.d.subarray(s, s + 4), t);
      }
  }
}

function mirror(img) {
  const out = new Img(img.w, img.h);
  for (let y = 0; y < img.h; y++)
    for (let x = 0; x < img.w; x++) {
      const s = (y * img.w + x) * 4;
      const t = (y * img.w + (img.w - 1 - x)) * 4;
      out.d.set(img.d.subarray(s, s + 4), t);
    }
  return out;
}

// 시계 방향 90도 회전 (정사각형 타일 전용)
function rotateCW(img) {
  const n = img.w;
  const out = new Img(n, n);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const s = (y * n + x) * 4;
      const t = (x * n + (n - 1 - y)) * 4;
      out.d.set(img.d.subarray(s, s + 4), t);
    }
  return out;
}

// ───────────── PNG 저장 ─────────────
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function savePNG(img, file) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(img.w, 0);
  ihdr.writeUInt32BE(img.h, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  const raw = Buffer.alloc((img.w * 4 + 1) * img.h);
  for (let y = 0; y < img.h; y++) {
    raw[y * (img.w * 4 + 1)] = 0;
    raw.set(img.d.subarray(y * img.w * 4, (y + 1) * img.w * 4), y * (img.w * 4 + 1) + 1);
  }
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, png);
  console.log('저장:', path.relative(ROOT, file));
}

// ───────────── 타일 (16×16) ─────────────
const T = 16;
const SHADOW = '#00000040';

function floor(seed) {
  const im = new Img(T, T);
  im.rect(0, 0, T, T, '#8b5a2b');
  for (let band = 0; band < 4; band++) {
    const y0 = band * 4;
    im.rect(0, y0 + 3, T, 1, '#6b4423');
    const seam = [3, 11, 7, 14][(band + seed) % 4];
    im.rect(seam, y0, 1, 3, '#6b4423');
    im.px((seam + 5) % T, y0 + 1, '#a06b38');
    im.px((seam + 9) % T, y0 + 2, '#a06b38');
  }
  return im;
}

function wallFace() {
  const im = new Img(T, T);
  im.rect(0, 0, T, T, '#5c3b23');
  for (const x of [0, 8]) {
    im.rect(x, 3, 1, 10, '#3f2817');
    im.rect(x + 1, 3, 1, 10, '#6e4a2d');
  }
  im.rect(0, 0, T, 2, '#8a5d36');
  im.rect(0, 2, T, 1, '#3f2817');
  im.rect(0, 12, T, 1, '#2a1a0e');
  im.rect(0, 13, T, 3, '#3a2414');
  return im;
}

function wallTop() {
  const im = new Img(T, T);
  im.rect(0, 0, T, T, '#3a2717');
  im.rect(0, 0, T, 1, '#4a3322');
  im.rect(0, 15, T, 1, '#24170d');
  return im;
}

function lamp() {
  const im = wallFace();
  // 은은한 불빛
  for (let y = 0; y < T; y++)
    for (let x = 0; x < T; x++) {
      const d = Math.hypot(x + 0.5 - 8, y + 0.5 - 6);
      if (d < 7) im.px(x, y, d < 4 ? '#fff2b366' : '#fff2b333');
    }
  // 유럽식 2구 벽등
  im.rect(7, 8, 2, 4, '#c9a040');
  im.rect(4, 8, 8, 1, '#c9a040');
  im.rect(4, 7, 1, 1, '#c9a040');
  im.rect(11, 7, 1, 1, '#c9a040');
  for (const x of [3, 10]) {
    im.rect(x, 3, 3, 4, '#f7d98b');
    im.rect(x, 3, 3, 1, '#c9a040');
    im.px(x + 1, 5, '#fffbe6');
  }
  return im;
}

function bookshelf() {
  const im = new Img(T, T);
  im.rect(0, 0, T, T, '#3f2817');
  im.rect(1, 1, 14, 14, '#2a1a0e');
  const colors = ['#8c2f39', '#2f5d8c', '#c9a227', '#3f7a3a', '#6e3f8c', '#b0643a'];
  let k = 0;
  for (const y0 of [1, 6, 11]) {
    for (let x = 1; x < 15; x += 2) {
      const h = 3 + ((x + y0) % 2);
      im.rect(x, y0 + (4 - h), 2, h, colors[k++ % colors.length]);
    }
    im.rect(0, y0 + 4, T, 1, '#5c3b23');
  }
  return im;
}

function door(right) {
  const im = new Img(T, T);
  im.rect(0, 0, T, T, '#1f140c');
  im.rect(0, 0, T, 4, '#2e2014');
  im.rect(0, 0, 3, T, '#8a5d36');
  im.rect(1, 0, 1, T, '#a87445');
  return right ? mirror(im) : im;
}

function doormat() {
  const im = new Img(T, T);
  im.rect(0, 2, T, 12, '#4a3f28');
  im.rect(1, 3, 14, 10, '#7a6a48');
  for (let y = 4; y < 13; y += 2) im.rect(1, y, 14, 1, '#665838');
  return im;
}

function rug(top, bottom, left, right) {
  const im = new Img(T, T);
  for (let y = 0; y < T; y++)
    for (let x = 0; x < T; x++) {
      let c = '#7a1f2b';
      if ((x + y) % 8 === 0 || (x - y + 64) % 8 === 0) c = '#94303d';
      if (x % 8 === 4 && y % 8 === 4) c = '#d4ad3a';
      const m = Math.min(top ? y : 99, bottom ? 15 - y : 99, left ? x : 99, right ? 15 - x : 99);
      if (m === 0 || m === 2) c = '#4d1219';
      if (m === 1) c = '#d4ad3a';
      im.px(x, y, c);
    }
  return im;
}

// 3인 소파 (가운데를 보도록 아래를 향함). part: 0=왼쪽, 1=가운데, 2=오른쪽
function sofa(part) {
  const im = new Img(T, T);
  im.rect(0, 13, T, 2, SHADOW);
  im.rect(0, 1, T, 5, '#2f5d50');
  im.rect(0, 1, T, 1, '#3f7a69');
  im.rect(0, 6, T, 7, '#4a8a77');
  im.rect(0, 12, T, 1, '#2f5d50');
  if (part > 0) im.rect(0, 6, 1, 6, '#244a40');
  if (part === 0) {
    im.rect(0, 2, 3, 11, '#2f5d50');
    im.rect(0, 2, 3, 1, '#3f7a69');
    im.rect(0, 1, 1, 12, '#1a332c');
  }
  if (part === 2) {
    im.rect(13, 2, 3, 11, '#2f5d50');
    im.rect(13, 2, 3, 1, '#3f7a69');
    im.rect(15, 1, 1, 12, '#1a332c');
  }
  return im;
}

// 빈백 색: [테두리, 본색, 밝은 곳, 움푹 들어간 곳]
const BEANBAG_COLORS = {
  orange: ['#8a3b1b', '#c0582c', '#d9733f', '#a84a22'],
  blue: ['#1f3460', '#2f5aa8', '#4f80d0', '#27498a'],
  purple: ['#45285e', '#7a4aa8', '#9a6ac8', '#663c90'],
};

function beanbag(color = 'orange') {
  const [edge, main, light, dent] = BEANBAG_COLORS[color];
  const im = new Img(T, T);
  im.ellipse(8, 13, 7, 2.5, SHADOW);
  im.ellipse(8, 9, 7, 6, edge);
  im.ellipse(8, 9, 6.2, 5.2, main);
  im.ellipse(7, 7, 3.5, 2.5, light);
  im.ellipse(8, 10, 3, 2, dent);
  return im;
}

// 안마의자. 기본 그림은 아래(down)를 바라봄 → 회전으로 다른 방향 생성
function massageChair(facing) {
  let im = new Img(T, T);
  im.ellipse(8, 9, 7, 7, SHADOW);
  im.rect(3, 1, 10, 6, '#2d2d35');
  im.rect(4, 2, 8, 1, '#45454f');
  im.rect(4, 4, 8, 1, '#45454f');
  im.rect(4, 6, 8, 6, '#3a3a44');
  im.rect(5, 7, 6, 4, '#45454f');
  im.rect(2, 4, 2, 9, '#25252c');
  im.rect(12, 4, 2, 9, '#25252c');
  im.px(12, 6, '#5fb0d0');
  im.rect(5, 12, 6, 3, '#2d2d35');
  im.rect(5, 14, 6, 1, '#1c1c22');
  const turns = { down: 0, left: 1, up: 2, right: 3 }[facing];
  for (let i = 0; i < turns; i++) im = rotateCW(im);
  return im;
}

function hangingChair() {
  const im = new Img(T, T);
  im.ellipse(8, 14, 7, 2, SHADOW);
  im.rect(2, 15, 13, 1, '#7a7a7a');
  im.rect(14, 1, 1, 15, '#8c8c8c');
  im.rect(8, 1, 7, 1, '#8c8c8c');
  im.rect(8, 1, 1, 3, '#8c8c8c');
  im.ellipse(7.5, 9, 5.8, 5.5, '#a88a4f');
  im.ellipse(7.5, 9, 5, 4.8, '#c8a96a');
  for (let y = 4; y < 15; y++)
    for (let x = 2; x < 14; x++) if ((x + y) % 3 === 0 && im.alpha(x, y) === 255) {
      const dx = (x + 0.5 - 7.5) / 5, dy = (y + 0.5 - 9) / 4.8;
      if (dx * dx + dy * dy <= 1) im.px(x, y, '#b09358');
    }
  im.ellipse(7.5, 10, 3.5, 3, '#efe6d2');
  im.ellipse(7, 9.5, 1.5, 1, '#ffffff');
  return im;
}

function plant() {
  const im = new Img(T, T);
  im.ellipse(8, 15, 5, 1.5, SHADOW);
  im.rect(5, 10, 6, 5, '#9a5b3a');
  im.rect(4, 10, 8, 1, '#b06d47');
  im.rect(10, 11, 1, 4, '#7a4429');
  im.ellipse(8, 6, 5, 4.5, '#2f6a2c');
  im.ellipse(6, 5, 3, 3, '#3f7a3a');
  im.ellipse(10, 7, 3, 2.5, '#3f7a3a');
  im.ellipse(8, 3, 2.5, 2, '#5a9a4a');
  im.px(5, 4, '#7fbf6a');
  im.px(9, 2, '#7fbf6a');
  return im;
}

function table() {
  const im = new Img(T, T);
  im.ellipse(8, 10, 7, 5, SHADOW);
  im.ellipse(8, 8, 7, 6.5, '#4a2e16');
  im.ellipse(8, 8, 6.3, 5.8, '#6e4522');
  im.ellipse(6.5, 6.5, 3, 2.5, '#8b5a2b');
  // 테이블 위 보드게임 상자와 주사위
  im.rect(4, 5, 6, 5, '#b03a3a');
  im.rect(5, 6, 4, 3, '#e2d6b5');
  im.rect(11, 9, 2, 2, '#ffffff');
  im.px(11, 9, '#333333');
  return im;
}

// 벽에 난 커튼 문 (단체 게임방 입구). right=true면 오른쪽 벽용
function curtain(right) {
  const im = new Img(T, T);
  im.rect(0, 0, T, T, '#3a2717');
  im.rect(2, 0, 12, T, '#1f140c');
  for (let x = 3; x < 13; x++) im.rect(x, 0, 1, T, x % 3 === 0 ? '#6e1824' : x % 3 === 1 ? '#a83040' : '#8c2030');
  im.rect(3, 7, 10, 2, '#d4ad3a');
  im.px(7, 9, '#d4ad3a');
  im.px(8, 9, '#d4ad3a');
  im.rect(1, 0, 1, T, '#8a5d36');
  im.rect(14, 0, 1, T, '#8a5d36');
  return right ? mirror(im) : im;
}

// 나무 의자. 기본 그림은 아래(down)를 바라봄
function chair(facing) {
  let im = new Img(T, T);
  im.ellipse(8, 9, 6.5, 6.5, SHADOW);
  im.rect(3, 1, 10, 3, '#4a2e16');
  im.rect(4, 1, 8, 1, '#8b5a2b');
  im.rect(3, 4, 10, 9, '#6e4522');
  im.rect(4, 5, 8, 7, '#7a1f2b');
  im.rect(5, 6, 3, 2, '#94303d');
  im.rect(3, 12, 2, 2, '#4a2e16');
  im.rect(11, 12, 2, 2, '#4a2e16');
  const turns = { down: 0, left: 1, up: 2, right: 3 }[facing];
  for (let i = 0; i < turns; i++) im = rotateCW(im);
  return im;
}

// 큰 보드게임 테이블 (가장자리는 나무, 가운데는 초록 펠트)
function bigTable(top, bottom, left, right) {
  const im = new Img(T, T);
  for (let y = 0; y < T; y++)
    for (let x = 0; x < T; x++) {
      const m = Math.min(top ? y : 99, bottom ? 15 - y : 99, left ? x : 99, right ? 15 - x : 99);
      let c = '#2f6a4f';
      if ((x * 7 + y * 3) % 11 === 0) c = '#356f54';
      if (m === 0) c = '#3a2414';
      else if (m === 1) c = '#8b5a2b';
      else if (m <= 3) c = '#6e4522';
      else if (m === 4) c = '#24503b';
      im.px(x, y, c);
    }
  if (bottom) im.rect(0, 15, T, 1, '#2a1a0e');
  return im;
}

function kiosk() {
  const im = new Img(T, T);
  im.ellipse(8, 14, 4, 1.5, SHADOW);
  im.rect(5, 13, 6, 2, '#555a66');
  im.rect(7, 10, 2, 3, '#777c88');
  im.rect(2, 1, 12, 10, '#2b2b33');
  im.rect(3, 2, 10, 8, '#5fb0d0');
  im.rect(4, 3, 8, 1, '#e8f6ff');
  for (const y of [5, 7]) {
    im.rect(4, y, 3, 1, '#d4ad3a');
    im.rect(8, y, 4, 1, '#bfe6f5');
  }
  im.px(7, 11, '#ff6b6b');
  return im;
}

function cola() {
  const im = new Img(T, T);
  im.ellipse(8, 14, 4, 1.5, SHADOW);
  im.rect(9, 0, 1, 5, '#ffffff');
  im.rect(10, 0, 1, 5, '#e05050');
  im.rect(5, 4, 6, 1, '#eeeeee');
  im.rect(5, 5, 6, 9, '#d03030');
  im.rect(6, 5, 1, 9, '#e85a5a');
  im.rect(5, 9, 6, 2, '#ffffff');
  im.rect(5, 13, 6, 1, '#a02020');
  return im;
}

function popcorn() {
  const im = new Img(T, T);
  im.ellipse(8, 14, 5, 1.5, SHADOW);
  for (let y = 7; y < 15; y++) {
    const inset = Math.floor((y - 7) / 4);
    for (let x = 3 + inset; x < 13 - inset; x++) im.px(x, y, Math.floor(x / 2) % 2 ? '#d03030' : '#ffffff');
  }
  im.ellipse(8, 5, 5.5, 3.5, '#fff3c4');
  for (const [x, y] of [[5, 4], [8, 3], [10, 5], [6, 6], [9, 6], [11, 4]]) im.px(x, y, '#f2d27a');
  return im;
}

// 벽에 건 코르크 게시판 (part: 0=왼쪽 끝, 1=가운데, 2=오른쪽 끝)
function corkBoard(part, seed) {
  const im = wallFace();
  const x0 = part === 0 ? 2 : 0;
  const x1 = part === 2 ? 13 : 15;
  im.rect(x0, 2, x1 - x0 + 1, 12, '#6e4522'); // 나무 테
  im.rect(x0 + (part === 0 ? 1 : 0), 3, x1 - x0 + 1 - (part === 0 ? 1 : 0) - (part === 2 ? 1 : 0), 10, '#c49a6c');
  for (let y = 3; y < 13; y++)
    for (let x = x0; x <= x1; x++) if ((x * 5 + y * 3 + seed) % 9 === 0 && im.alpha(x, y)) im.px(x, y, '#b08458');
  // 꽂혀 있는 종이와 압정
  const papers = [[[4, 5], [10, 7]], [[2, 6], [9, 4]], [[3, 4], [8, 7]]][seed % 3];
  for (const [px, py] of papers) {
    const x = Math.min(Math.max(px, x0 + 1), x1 - 4);
    im.rect(x, py, 4, 5, '#fffdf5');
    im.rect(x, py + 4, 4, 1, '#e6dcc4');
    im.px(x + 1, py, '#e04848');
    im.px(x + 2, py, '#e04848');
  }
  return im;
}

// 건의함 우체통
function mailbox() {
  const im = new Img(T, T);
  im.ellipse(8, 15, 5, 1.5, SHADOW);
  im.rect(7, 9, 2, 6, '#5c3b23');
  im.rect(2, 2, 11, 8, '#7a1f2b');
  im.rect(3, 3, 9, 6, '#b03a3a');
  im.rect(3, 3, 9, 1, '#d05050');
  im.rect(5, 5, 5, 1, '#2a1a0e');
  im.rect(13, 1, 1, 5, '#5c3b23');
  im.rect(13, 1, 3, 2, '#d4ad3a');
  return im;
}

// ───────────── 지하실 (크리스마스 이벤트) ─────────────
function stoneFloor(seed) {
  const im = new Img(T, T);
  im.rect(0, 0, T, T, '#4a4550');
  // 돌 바닥: 엇갈린 큰 돌판
  const off = seed % 2 ? 8 : 0;
  im.rect(0, 7, T, 1, '#34303a');
  im.rect(0, 15, T, 1, '#34303a');
  im.rect((4 + off) % T, 0, 1, 7, '#34303a');
  im.rect((12 + off) % T, 8, 1, 7, '#34303a');
  for (const [x, y] of [[2, 3], [10, 2], [6, 11], [14, 12], [9, 5]]) im.px((x + seed * 3) % T, y, '#5a5560');
  im.px((7 + seed) % T, 9, '#3c3842');
  return im;
}
function stoneWallFace() {
  const im = new Img(T, T);
  im.rect(0, 0, T, T, '#3a3540');
  for (const [y, o] of [[0, 0], [4, 5], [8, 2], [12, 7]]) {
    im.rect(0, y + 3, T, 1, '#26222b');
    for (let x = o; x < T; x += 8) im.rect(x, y, 1, 3, '#26222b');
    im.px((o + 3) % T, y + 1, '#4a4550');
  }
  im.rect(0, 13, T, 3, '#2a2630');
  return im;
}
function stoneWallTop() {
  const im = new Img(T, T);
  im.rect(0, 0, T, T, '#25212a');
  im.rect(0, 0, T, 1, '#332e38');
  im.rect(0, 15, T, 1, '#18151c');
  return im;
}
function candleWall() {
  const im = stoneWallFace();
  for (let y = 0; y < T; y++)
    for (let x = 0; x < T; x++) {
      const d = Math.hypot(x + 0.5 - 8, y + 0.5 - 5);
      if (d < 7) im.px(x, y, d < 3.5 ? '#ffb85c55' : '#ffb85c26');
    }
  im.rect(6, 10, 4, 1, '#8a8a92'); // 받침
  im.rect(7, 11, 2, 1, '#8a8a92');
  im.rect(7, 6, 2, 4, '#f3e6c4'); // 초
  im.px(7, 4, '#ffd34d');
  im.px(8, 4, '#ff9a2e');
  im.px(7, 5, '#fff2b3');
  return im;
}
function lightsWall(seed) {
  const im = stoneWallFace();
  // 크리스마스 전구 줄
  const sag = (x) => 3 + Math.round(2 * Math.sin(((x + seed * 8) / T) * Math.PI));
  for (let x = 0; x < T; x++) im.px(x, sag(x), '#1f3a24');
  const colors = ['#ff5c5c', '#ffd34d', '#5cc8ff', '#7cff8a'];
  for (const [i, x] of [2, 6, 10, 14].entries()) {
    im.px(x, sag(x) + 1, colors[(i + seed) % 4]);
    im.px(x, sag(x) + 2, colors[(i + seed) % 4]);
  }
  return im;
}
// 책장으로 들어온 비밀 통로 (지하실 쪽: 열린 책장 뒤 계단)
function passage() {
  const im = new Img(T, T);
  im.rect(0, 0, T, T, '#3f2817');
  im.rect(2, 1, 12, 15, '#120e14');
  for (let i = 0; i < 4; i++) im.rect(3 + i, 12 - i * 3, 10 - i * 2, 1, '#2a2430'); // 위로 올라가는 계단
  im.rect(0, 0, 2, T, '#5c3b23');
  im.rect(14, 0, 2, T, '#5c3b23');
  return im;
}
function barrel() {
  const im = new Img(T, T);
  im.ellipse(8, 15, 6, 1.5, SHADOW);
  im.rect(3, 2, 10, 13, '#6e4522');
  im.rect(2, 4, 12, 9, '#6e4522');
  im.rect(4, 2, 2, 13, '#8b5a2b');
  for (const y of [4, 11]) im.rect(2, y, 12, 1, '#555a66');
  im.ellipse(8, 2.5, 5, 1.5, '#8b5a2b');
  return im;
}
function crate() {
  const im = new Img(T, T);
  im.ellipse(8, 15, 7, 1.5, SHADOW);
  im.rect(1, 3, 14, 12, '#8b6a3a');
  im.rect(2, 4, 12, 10, '#a8854a');
  for (let i = 0; i < 10; i++) im.px(3 + i, 4 + i, '#8b6a3a');
  im.rect(1, 3, 14, 1, '#6e5230');
  return im;
}
// 아이템 옷장 (2칸)
function wardrobe(right) {
  const im = new Img(T, T);
  im.rect(right ? 0 : 1, 0, right ? 15 : 15, 16, '#4a2a18');
  im.rect(right ? 0 : 2, 1, 14, 14, '#7a4a28');
  im.rect(right ? 0 : 2, 1, 14, 1, '#9a6a3a');
  im.rect(right ? 0 : 15, 1, 1, 14, '#4a2a18'); // 문 사이 틈
  im.rect(right ? 2 : 12, 7, 1, 3, '#d4ad3a'); // 손잡이
  // 위쪽 장식 (산타 모자·리본)
  if (!right) im.rect(4, 3, 6, 2, '#c43a3a');
  else im.rect(5, 3, 5, 2, '#2f8a4a');
  return im;
}

// 크리스마스 트리 (로비 가운데, 16×32를 위·아래 두 칸으로 나눠 쓴다)
// 층마다 [맨 위 y, 맨 아래 y, 위쪽 반폭, 아래쪽 반폭]
function drawTreeTiers(im, tiers, cx) {
  for (const [top, bottom, w0, w1] of tiers)
    for (let y = top; y <= bottom; y++) {
      const half = Math.round(w0 + ((w1 - w0) * (y - top)) / Math.max(1, bottom - top));
      im.rect(cx - half - 1, y, half * 2 + 2, 1, '#173d1e'); // 테두리
      im.rect(cx - half, y, half * 2, 1, '#2f7a3a');
      im.rect(cx - half, y, Math.max(1, Math.floor(half / 2)), 1, '#4a9a4a'); // 왼쪽 밝은 면
    }
}
function xmasTreeFull() {
  const im = new Img(T, T * 2);
  im.ellipse(8, 30.5, 7.5, 1.5, SHADOW);
  im.rect(7, 25, 2, 5, '#5c3b23'); // 줄기
  drawTreeTiers(im, [[4, 10, 1, 4], [9, 17, 2, 6], [15, 26, 3, 7]], 8);
  // 반짝이 줄 (금색)
  for (const [x, y] of [[6, 8], [7, 8], [8, 9], [9, 9], [5, 14], [6, 14], [7, 15], [8, 15], [9, 16], [10, 16], [4, 21], [5, 21], [6, 22], [7, 22], [8, 23], [9, 23], [10, 24], [11, 24]])
    if (im.alpha(x, y)) im.px(x, y, '#e8c048');
  // 장식 공
  for (const [x, y, c] of [[9, 6, '#e04848'], [5, 11, '#4f9be8'], [10, 12, '#f7d04a'], [7, 18, '#e04848'], [12, 19, '#a86bd9'], [4, 18, '#f7d04a'], [9, 20, '#4f9be8'], [3, 24, '#e04848'], [12, 25, '#f7d04a'], [6, 25, '#a86bd9']])
    im.px(x, y, c);
  // 꼭대기 별
  im.rect(7, 1, 2, 4, '#f7d04a');
  im.rect(6, 2, 4, 2, '#f7d04a');
  im.px(7, 2, '#fff6c0');
  // 선물 상자
  im.rect(0, 26, 5, 5, '#b03a3a');
  im.rect(2, 26, 1, 5, '#f7d04a');
  im.rect(0, 28, 5, 1, '#f7d04a');
  im.rect(11, 27, 5, 4, '#2f5fa8');
  im.rect(13, 27, 1, 4, '#ffffff');
  im.rect(11, 28, 5, 1, '#ffffff');
  return im;
}
function xmasTree(half) {
  const full = xmasTreeFull();
  const im = new Img(T, T);
  for (let y = 0; y < T; y++)
    for (let x = 0; x < T; x++) {
      const s = ((y + half * T) * T + x) * 4;
      im.d.set(full.d.subarray(s, s + 4), (y * T + x) * 4);
    }
  return im;
}

// 공지판: 나무 다리 위 간판에 노란 공지 종이, 빨간 압정
function noticeStand() {
  const im = new Img(T, T);
  im.ellipse(8, 15, 6, 1.5, SHADOW);
  im.rect(3, 9, 1, 6, '#5c3b23'); // 다리
  im.rect(12, 9, 1, 6, '#5c3b23');
  im.rect(1, 1, 14, 10, '#5c3b23'); // 나무 테
  im.rect(2, 2, 12, 8, '#8a5a32');
  im.rect(4, 3, 8, 6, '#f7e08a'); // 공지 종이
  im.rect(4, 8, 8, 1, '#d9bf62');
  for (const y of [5, 7]) im.rect(5, y, 6, 1, '#8a6a2a'); // 글씨 줄
  im.rect(7, 3, 2, 1, '#e04848'); // 압정
  return im;
}

// 오락기 (게임 전시관). 조마다 몸체 색이 다르다: [어두운 테두리, 몸체, 밝은 면]
const ARCADE_COLORS = [
  ['#5a1620', '#b03a3a', '#d86060'], // 1조 빨강
  ['#5a3a10', '#c98a2c', '#e8b050'], // 2조 주황
  ['#1f4a1f', '#3f8a3a', '#68b860'], // 3조 초록
  ['#1a2f5a', '#2f5fa8', '#5a8ad8'], // 4조 파랑
  ['#3a1f5a', '#7a4aa8', '#a070d0'], // 5조 보라
  ['#5a1f45', '#b04a8a', '#d878b0'], // 6조 분홍
  ['#2e2e34', '#6a6a72', '#9a9aa4'], // 기타 (출처를 모르는 게임) 회색
];
function arcade(team) {
  const [edge, body, light] = ARCADE_COLORS[team];
  const im = new Img(T, T);
  im.ellipse(8, 15, 7, 1.5, SHADOW);
  im.rect(2, 0, 12, 15, edge); // 몸체 테두리
  im.rect(3, 1, 10, 13, body);
  im.rect(3, 1, 10, 2, light); // 위쪽 간판
  im.rect(5, 1, 6, 1, '#fff6c0');
  im.rect(4, 4, 8, 5, '#10141c'); // 화면
  im.rect(5, 5, 6, 3, '#2a6a8a');
  im.rect(5, 5, 2, 1, '#8fe0ff');
  im.px(9, 6, '#f7d04a');
  im.px(7, 7, '#e04848');
  im.rect(2, 10, 12, 3, edge); // 조작판
  im.rect(3, 10, 10, 2, light);
  im.rect(5, 9, 1, 2, '#2b1d14'); // 조이스틱
  im.px(5, 9, '#e04848');
  im.px(9, 11, '#f7d04a'); // 버튼
  im.px(11, 11, '#4f9be8');
  return im;
}

// 로비 위쪽 벽의 게임 전시관 입구 (두 칸짜리, 보라색 네온 테두리)
function galleryDoor(right) {
  const im = new Img(T, T);
  im.rect(0, 0, T, T, '#3a2717');
  im.rect(0, 3, T, 13, '#140f1c'); // 어두운 문간
  im.rect(0, 2, T, 1, '#a070d0'); // 네온 테두리
  im.rect(0, 3, 2, 13, '#7a4aa8');
  im.rect(1, 3, 1, 13, '#c9a0f0');
  for (let x = 4; x < T; x += 4) im.px(x, 0, '#f7d04a'); // 간판 전구
  im.rect(3, 6, 13, 1, '#241a30'); // 안쪽 오락기 그림자
  im.rect(5, 8, 3, 6, '#2f2440');
  im.rect(11, 8, 3, 6, '#2f2440');
  im.px(6, 9, '#8fe0ff');
  im.px(12, 9, '#f7d04a');
  return right ? mirror(im) : im;
}

const TILES = [
  ['floorA', () => floor(0)],
  ['floorB', () => floor(2)],
  ['wallTop', wallTop, true],
  ['wallFace', wallFace, true],
  ['lamp', lamp, true],
  ['bookshelf', bookshelf, true],
  ['doorL', () => door(false), true],
  ['doorR', () => door(true), true],
  ['doormat', doormat],
  ['rugTL', () => rug(1, 0, 1, 0)],
  ['rugT', () => rug(1, 0, 0, 0)],
  ['rugTR', () => rug(1, 0, 0, 1)],
  ['rugL', () => rug(0, 0, 1, 0)],
  ['rugC', () => rug(0, 0, 0, 0)],
  ['rugR', () => rug(0, 0, 0, 1)],
  ['rugBL', () => rug(0, 1, 1, 0)],
  ['rugB', () => rug(0, 1, 0, 0)],
  ['rugBR', () => rug(0, 1, 0, 1)],
  ['sofaL', () => sofa(0), true],
  ['sofaM', () => sofa(1), true],
  ['sofaR', () => sofa(2), true],
  ['beanbag', () => beanbag('orange'), true],
  ['beanbagBlue', () => beanbag('blue'), true],
  ['beanbagPurple', () => beanbag('purple'), true],
  ['massageDown', () => massageChair('down'), true],
  ['massageUp', () => massageChair('up'), true],
  ['massageLeft', () => massageChair('left'), true],
  ['massageRight', () => massageChair('right'), true],
  ['hanging', hangingChair, true],
  ['plant', plant, true],
  ['table', table, true],
  ['curtainL', () => curtain(false)],
  ['curtainR', () => curtain(true)],
  ['exitL', () => door(false)],
  ['exitR', () => door(true)],
  ['chairDown', () => chair('down'), true],
  ['chairUp', () => chair('up'), true],
  ['chairLeft', () => chair('left'), true],
  ['chairRight', () => chair('right'), true],
  ['btTL', () => bigTable(1, 0, 1, 0), true],
  ['btT', () => bigTable(1, 0, 0, 0), true],
  ['btTR', () => bigTable(1, 0, 0, 1), true],
  ['btL', () => bigTable(0, 0, 1, 0), true],
  ['btC', () => bigTable(0, 0, 0, 0), true],
  ['btR', () => bigTable(0, 0, 0, 1), true],
  ['btBL', () => bigTable(0, 1, 1, 0), true],
  ['btB', () => bigTable(0, 1, 0, 0), true],
  ['btBR', () => bigTable(0, 1, 0, 1), true],
  ['kiosk', kiosk],
  ['cola', cola],
  ['popcorn', popcorn],
  ['corkL', () => corkBoard(0, 0), true],
  ['corkM', () => corkBoard(1, 1), true],
  ['corkM2', () => corkBoard(1, 2), true],
  ['corkR', () => corkBoard(2, 0), true],
  ['mailbox', mailbox, true],
  ['noticeStand', noticeStand, true],
  ['treeTop', () => xmasTree(0), true],
  ['treeBottom', () => xmasTree(1), true],
  ...ARCADE_COLORS.map((_, i) => [`arcade${i + 1}`, () => arcade(i), true]),
  ['stoneA', () => stoneFloor(0)],
  ['stoneB', () => stoneFloor(1)],
  ['stoneWallTop', stoneWallTop, true],
  ['stoneWallFace', stoneWallFace, true],
  ['candleWall', candleWall, true],
  ['lightsWallA', () => lightsWall(0), true],
  ['lightsWallB', () => lightsWall(1), true],
  ['passage', passage, true],
  ['barrel', barrel, true],
  ['crate', crate, true],
  ['wardrobeL', () => wardrobe(false), true],
  ['wardrobeR', () => wardrobe(true), true],
  ['galleryDoorL', () => galleryDoor(false)],
  ['galleryDoorR', () => galleryDoor(true)],
];
const COLS = 8;
const GID = Object.fromEntries(TILES.map(([name], i) => [name, i + 1]));

function buildTileset() {
  const rows = Math.ceil(TILES.length / COLS);
  const sheet = new Img(COLS * T, rows * T);
  TILES.forEach(([, draw], i) => sheet.blit(draw(), (i % COLS) * T, Math.floor(i / COLS) * T));
  savePNG(sheet, OUT('tilesets/lobby.png'));
  return sheet;
}

// ───────────── 캐릭터 (16×24) ─────────────
// 시트 구성: 행 = 방향 [down, left, right, up], 열 = 자세 [idle, walk1, walk2, sit]
// body-*.png: 피부·머리·신발·외곽선 / outfit.png: 흰색 점프수트 (게임에서 setTint로 색칠)
const SK = '#f1c7a0', SKS = '#d9a57e', HR = '#4a2c1a', HRH = '#6e4428';
const EYE = '#2b1d14', MOUTH = '#c47a5a', SHOE = '#3b3b3b', LINE = '#2b1d14';
const OM = '#ffffff', OS = '#cfcfcf', OL = '#8a8a8a';

function drawHair(im, gender, dir) {
  const female = gender === 'female';
  if (dir === 'down') {
    if (female) {
      im.rect(2, 4, 2, 10, HR);
      im.rect(12, 4, 2, 10, HR);
    }
    im.rect(4, 1, 8, 3, HR);
    im.rect(3, 2, 1, 6, HR);
    im.rect(12, 2, 1, 6, HR);
    if (female) {
      im.rect(4, 4, 3, 1, HR);
      im.rect(9, 4, 3, 1, HR);
      im.px(4, 5, HR);
      im.px(11, 5, HR);
    } else {
      for (const x of [4, 5, 7, 10, 11]) im.px(x, 4, HR);
    }
    im.rect(6, 2, 3, 1, HRH);
  } else if (dir === 'up') {
    if (female) {
      im.rect(3, 1, 10, 13, HR);
      im.rect(2, 4, 1, 9, HR);
      im.rect(13, 4, 1, 9, HR);
    } else {
      im.rect(4, 1, 8, 9, HR);
      im.rect(3, 2, 1, 7, HR);
      im.rect(12, 2, 1, 7, HR);
    }
    im.rect(6, 2, 3, 1, HRH);
  } else {
    // left (right는 좌우 반전으로 만든다)
    if (female) {
      im.rect(9, 4, 4, 10, HR);
      im.rect(13, 5, 1, 8, HR);
    }
    im.rect(4, 1, 8, 3, HR);
    im.rect(8, 3, 5, 5, HR);
    im.rect(3, 2, 1, 3, HR);
    im.px(4, 4, HR);
    im.rect(6, 2, 3, 1, HRH);
    if (!female) im.rect(9, 6, 1, 2, SKS);
  }
}

function drawBase(im, gender, dir, pose) {
  // 얼굴
  im.rect(4, 3, 8, 7, SK);
  im.rect(5, 10, 6, 1, SK);
  im.rect(6, 11, 4, 1, SKS);
  if (dir === 'left') im.px(3, 7, SK);
  drawHair(im, gender, dir);
  if (dir === 'down') {
    im.px(6, 7, EYE);
    im.px(9, 7, EYE);
    im.rect(7, 9, 2, 1, MOUTH);
  } else if (dir === 'left') {
    im.px(5, 7, EYE);
    im.px(4, 9, MOUTH);
  }

  // 손과 신발
  if (dir === 'down' || dir === 'up') {
    const [l1, l2] = pose === 'walk1' ? [5, 6] : pose === 'walk2' ? [6, 5] : [6, 6];
    im.rect(3, 11 + l1, 2, 1, SK);
    im.rect(11, 11 + l2, 2, 1, SK);
    if (pose === 'sit') {
      if (dir === 'down') {
        im.rect(5, 20, 3, 2, SHOE);
        im.rect(8, 20, 3, 2, SHOE);
      }
    } else {
      const ly = pose === 'walk1' ? 21 : 22;
      const ry = pose === 'walk2' ? 21 : 22;
      im.rect(5, ly, 3, 2, SHOE);
      im.rect(8, ry, 3, 2, SHOE);
    }
  } else {
    const hx = pose === 'walk1' ? 5 : pose === 'walk2' ? 8 : 7;
    im.rect(hx, 17, 2, 1, SK);
    if (pose === 'idle') im.rect(5, 22, 5, 2, SHOE);
    if (pose === 'walk1') {
      im.rect(3, 22, 4, 2, SHOE);
      im.rect(8, 22, 3, 2, SHOE);
    }
    if (pose === 'walk2') {
      im.rect(4, 22, 4, 2, SHOE);
      im.rect(8, 22, 4, 2, SHOE);
    }
    if (pose === 'sit') im.rect(2, 22, 3, 2, SHOE);
  }
}

function drawOutfit(im, dir, pose) {
  // 몸통
  im.rect(5, 11, 6, 7, OM);
  im.rect(10, 11, 1, 7, OS);
  if (dir === 'down') {
    im.rect(7, 11, 2, 1, OL);
    im.rect(5, 13, 2, 2, OS); // 가슴 번호판
  }

  if (dir === 'down' || dir === 'up') {
    const [l1, l2] = pose === 'walk1' ? [5, 6] : pose === 'walk2' ? [6, 5] : [6, 6];
    im.rect(3, 11, 2, l1, OM);
    im.rect(11, 11, 2, l2, OS);
    if (pose === 'sit') {
      if (dir === 'down') {
        im.rect(5, 18, 6, 2, OM);
        im.rect(5, 19, 6, 1, OS);
      }
    } else {
      const lh = pose === 'walk1' ? 3 : 4;
      const rh = pose === 'walk2' ? 3 : 4;
      im.rect(5, 18, 3, lh, OM);
      im.rect(8, 18, 3, rh, OM);
      im.rect(8, 19, 1, rh - 1, OS);
      im.rect(10, 18, 1, rh, OS);
    }
  } else {
    const ax = pose === 'walk1' ? 5 : pose === 'walk2' ? 8 : 7;
    im.rect(ax, 11, 2, 6, OS);
    if (pose === 'idle') {
      im.rect(6, 18, 4, 4, OM);
      im.rect(9, 18, 1, 4, OS);
    }
    if (pose === 'walk1') {
      im.rect(4, 18, 3, 4, OM);
      im.rect(8, 18, 3, 4, OS);
    }
    if (pose === 'walk2') {
      im.rect(5, 18, 3, 4, OS);
      im.rect(8, 18, 3, 4, OM);
    }
    if (pose === 'sit') {
      im.rect(3, 17, 7, 2, OM);
      im.rect(3, 19, 2, 3, OM);
      im.rect(4, 19, 1, 3, OS);
    }
  }
}

// 두 겹을 합친 실루엣 바깥에 어두운 외곽선을 body 층에 그린다
function addOutline(base, outfit) {
  const filled = (x, y) => base.alpha(x, y) > 0 || outfit.alpha(x, y) > 0;
  const marks = [];
  for (let y = 0; y < base.h; y++)
    for (let x = 0; x < base.w; x++) {
      if (filled(x, y)) continue;
      if (filled(x - 1, y) || filled(x + 1, y) || filled(x, y - 1) || filled(x, y + 1)) marks.push([x, y]);
    }
  for (const [x, y] of marks) base.px(x, y, LINE);
}

// 여자 머리핀은 옷 층에 흰색으로 그려서, 옷 색과 같은 색으로 칠해지게 한다
function drawHairpin(im, dir) {
  const x = dir === 'up' ? 10 : 11;
  im.rect(x, 2, 2, 2, OM);
  im.px(x + 1, 3, OS);
}

function buildCharacters() {
  const DIRS = ['down', 'left', 'right', 'up'];
  const POSES = ['idle', 'walk1', 'walk2', 'sit'];
  for (const gender of ['male', 'female']) {
    const bodySheet = new Img(4 * 16, 4 * 24);
    const outfitSheet = new Img(4 * 16, 4 * 24);
    DIRS.forEach((dir, row) =>
      POSES.forEach((pose, col) => {
        const d = dir === 'right' ? 'left' : dir;
        let b = new Img(16, 24);
        let o = new Img(16, 24);
        drawBase(b, gender, d, pose);
        drawOutfit(o, d, pose);
        if (gender === 'female') drawHairpin(o, d);
        if (dir === 'right') {
          b = mirror(b);
          o = mirror(o);
        }
        addOutline(b, o);
        bodySheet.blit(b, col * 16, row * 24);
        outfitSheet.blit(o, col * 16, row * 24);
      }),
    );
    savePNG(bodySheet, OUT(`sprites/body-${gender}.png`));
    savePNG(outfitSheet, OUT(`sprites/outfit-${gender}.png`));
  }
}

// ───────────── 크리스마스 이벤트 꾸미기 아이템 ─────────────
// 아이템 한 칸 = 24×32 (캐릭터 16×24보다 좌우 4px, 위로 8px 넓다 → 머리 장식·날개가 밖으로 나올 수 있게)
// 발밑을 맞춰 그리므로 캐릭터 좌표 (x, y)는 아이템 그림의 (x + 4, y + 8)
// 시트 구성은 캐릭터와 같다: 행 = 방향 [down, left, right, up], 열 = 자세 [idle, walk1, walk2, sit]
const IW = 24, IH = 32, OX = 4, OY = 8;
const CHAR_DIRS = ['down', 'left', 'right', 'up'];
const CHAR_POSES = ['idle', 'walk1', 'walk2', 'sit'];

// 캐릭터 좌표로 그리는 붓
function brush(im) {
  return {
    rect: (x, y, w, h, c) => im.rect(x + OX, y + OY, w, h, c),
    px: (x, y, c) => im.px(x + OX, y + OY, c),
    ellipse: (cx, cy, rx, ry, c) => im.ellipse(cx + OX, cy + OY, rx, ry, c),
    // 글자 지도 (x, y = 왼쪽 위). '.'은 투명
    map: (rows, x0, y0, pal) => rows.forEach((row, j) => [...row].forEach((ch, i) => ch !== '.' && im.px(x0 + i + OX, y0 + j + OY, pal[ch]))),
  };
}

// 캐릭터(남·여 모두)가 차지하는 칸: 몸 뒤에 있는 아이템은 이 칸을 지워서 몸에 가려진 것처럼 만든다
function bodyMask(dir, pose) {
  const filled = new Set();
  for (const gender of ['male', 'female']) {
    const b = new Img(16, 24);
    const o = new Img(16, 24);
    drawBase(b, gender, dir, pose);
    drawOutfit(o, dir, pose);
    for (let y = 0; y < 24; y++) for (let x = 0; x < 16; x++) if (b.alpha(x, y) || o.alpha(x, y)) filled.add(`${x + OX},${y + OY}`);
  }
  return (x, y) => filled.has(`${x},${y}`);
}

function eraseBehind(im, mask) {
  for (let y = 0; y < IH; y++) for (let x = 0; x < IW; x++) if (mask(x, y)) im.d.fill(0, (y * IW + x) * 4, (y * IW + x) * 4 + 4);
}

// 아이템 외곽선: 캐릭터 몸 위에는 긋지 않는다 (머리카락·얼굴을 덮지 않게)
function itemOutline(im, mask) {
  const marks = [];
  for (let y = 0; y < IH; y++)
    for (let x = 0; x < IW; x++)
      if (!im.alpha(x, y) && !mask(x, y) && (im.alpha(x - 1, y) || im.alpha(x + 1, y) || im.alpha(x, y - 1) || im.alpha(x, y + 1))) marks.push([x, y]);
  for (const [x, y] of marks) im.px(x, y, LINE);
}

const WING = ['......ww', '....wwww', '..wwwwww', '.wwwwwww', 'wwwwwwww', 'wsswwwww', '.wwsswww', '..wwwsww', '...wwwww', '....wsww', '......ww'];
const mirrorRows = (rows) => rows.map((r) => [...r].reverse().join(''));
const HEART = ['.rr.rr.', 'rrrrrrr', 'rrRrrrr', '.rrrrr.', '..rrr..', '...r...'];

function headband(b, dir, color) {
  if (dir === 'left') {
    b.rect(4, 2, 7, 1, color);
    b.px(11, 3, color);
  } else {
    b.px(3, 3, color);
    b.rect(4, 2, 8, 1, color);
    b.px(12, 3, color);
  }
}

// 아이템마다: draw(붓, 방향, 자세) + behind(몸 뒤에 있는 방향이면 몸에 가려지게)
// 오른쪽은 왼쪽 그림을 좌우로 뒤집어 만든다
const ITEMS = {
  sunglasses: {
    draw(b, dir) {
      const K = '#16161c', H = '#7a7a90';
      if (dir === 'down') {
        b.rect(4, 6, 8, 1, K);
        b.rect(5, 6, 2, 2, K);
        b.rect(9, 6, 2, 2, K);
        b.px(5, 6, H);
        b.px(9, 6, H);
      } else if (dir === 'left') {
        b.rect(3, 6, 3, 2, K);
        b.px(3, 6, H);
        b.rect(6, 6, 4, 1, K);
      } else {
        b.px(3, 6, K);
        b.px(12, 6, K);
      }
    },
  },
  'band-sunflower': {
    draw(b, dir) {
      headband(b, dir, '#3f8a3a');
      const x = dir === 'left' ? 8 : dir === 'up' ? 4 : 11;
      b.ellipse(x + 0.5, -0.5, 3, 3, '#f7d04a');
      for (const [dx, dy] of [[0, -3], [3, 0], [0, 3], [-3, 0]]) b.px(x + dx, -1 + dy, '#e8b020');
      b.ellipse(x + 0.5, -0.5, 1.4, 1.4, '#7a4a1a');
    },
  },
  'band-pinwheel': {
    draw(b, dir) {
      headband(b, dir, '#4f9be8');
      const x = dir === 'left' ? 9 : dir === 'up' ? 4 : 11;
      b.rect(x, -3, 1, 5, '#9aa0a8'); // 막대
      // 날개 4장이 가운데 핀을 돌아가며 붙은 바람개비
      b.map(['rr..y', '.r.yy', '..w..', 'bb.l.', 'b..ll'], x - 2, -8, { r: '#e04848', y: '#f7d04a', b: '#4f9be8', l: '#6fcf6a', w: '#ffffff' });
    },
  },
  'band-heart': {
    draw(b, dir) {
      headband(b, dir, '#ff8ab0');
      b.map(HEART, dir === 'left' ? 4 : 5, -5, { r: '#ff5c7a', R: '#ffc0cc' });
    },
  },
  tangerine: {
    draw(b, dir) {
      const x = dir === 'left' ? 7.5 : 8;
      b.ellipse(x, -1, 4.2, 3.2, '#f08a3a');
      b.ellipse(x - 1.5, -2, 1.2, 0.8, '#ffb870');
      b.rect(Math.floor(x) - 3, 1, 7, 1, '#c86a20');
      b.px(Math.floor(x), -5, '#5c3b23');
      b.rect(Math.floor(x) + 1, -5, 2, 1, '#2f8a4a');
      b.px(Math.floor(x) + 2, -6, '#2f8a4a');
    },
  },
  wings: {
    behind: ['down', 'left'],
    draw(b, dir) {
      const pal = { w: '#ffffff', s: '#c8d8ec' };
      if (dir === 'left') b.map(mirrorRows(WING), 10, 8, pal);
      else {
        b.map(WING, -3, 9, pal);
        b.map(mirrorRows(WING), 11, 9, pal);
        if (dir === 'up') b.rect(5, 12, 6, 2, '#ffffff');
      }
    },
  },
  backpack: {
    behind: ['down', 'left'],
    draw(b, dir) {
      const M = '#c0504d', D = '#8a3030', P = '#d87060';
      if (dir === 'left') b.rect(9, 11, 5, 7, M);
      else {
        b.rect(4, 11, 8, 7, M);
        b.rect(4, 11, 8, 2, D);
        b.rect(5, 14, 6, 3, P);
        b.px(7, 13, '#d4ad3a');
        b.px(8, 13, '#d4ad3a');
      }
    },
    // 몸 앞에 보이는 어깨끈 (몸 뒤로 지운 다음에 그린다)
    front(b, dir) {
      const S = '#5c3b23';
      if (dir === 'down') {
        b.rect(5, 11, 1, 5, S);
        b.rect(10, 11, 1, 5, S);
      } else if (dir === 'left') b.rect(8, 11, 1, 5, S);
    },
  },
  'santa-hat': {
    draw(b, dir) {
      const R = '#c43a3a', W = '#f3f3f3';
      b.rect(5, 0, 7, 1, R);
      b.rect(6, -1, 6, 1, R);
      b.rect(7, -2, 5, 1, R);
      b.rect(9, -3, 4, 1, R);
      b.rect(11, -4, 3, 1, R);
      b.rect(13, -3, 1, 2, R);
      b.ellipse(14.5, -0.5, 1.8, 1.8, W);
      b.rect(3, 1, 10, 2, W);
      b.px(4, 1, '#ffffff');
    },
  },
  'santa-beard': {
    draw(b, dir) {
      const W = '#f3f3f3', S = '#d0d0d8';
      if (dir === 'down') {
        b.rect(3, 5, 1, 4, W);
        b.rect(12, 5, 1, 4, W);
        b.rect(4, 8, 8, 3, W);
        b.rect(5, 11, 6, 1, W);
        b.rect(6, 12, 4, 1, S);
        b.rect(6, 8, 4, 1, S); // 콧수염 그늘
        b.rect(7, 9, 2, 1, '#c47a5a'); // 입
      } else if (dir === 'left') {
        b.rect(8, 5, 1, 4, W);
        b.rect(2, 8, 6, 2, W);
        b.rect(3, 10, 5, 1, W);
        b.rect(4, 11, 3, 1, S);
      }
    },
  },
  'santa-bag': {
    behind: ['down', 'left'],
    draw(b, dir) {
      const B = '#c9a86a', D = '#9a7a40';
      if (dir === 'up') {
        b.ellipse(9, 13, 5, 5.5, B);
        b.ellipse(10.5, 14.5, 2.5, 3, D);
        b.rect(7, 7, 3, 2, '#c43a3a');
      } else if (dir === 'left') b.ellipse(13, 12, 4, 5, B);
      else {
        b.ellipse(12.5, 9.5, 4, 4.5, B);
        b.rect(11, 5, 3, 2, '#c43a3a');
      }
    },
  },
  'rudolph-antlers': {
    draw(b, dir) {
      const A = '#8a5a32', H = '#b07a48';
      const antler = (x, flip) => {
        b.rect(x, -4, 1, 6, A);
        b.rect(flip ? x + 1 : x - 2, -3, 2, 1, A);
        b.px(flip ? x + 2 : x - 2, -4, H);
        b.rect(flip ? x - 1 : x + 1, -6, 1, 2, A);
        b.px(x, -5, H);
      };
      if (dir === 'left') {
        antler(6, false);
        antler(10, true);
      } else {
        antler(4, false);
        antler(11, true);
      }
    },
  },
  'rudolph-nose': {
    draw(b, dir) {
      if (dir === 'down') {
        b.rect(7, 7, 2, 2, '#e02020');
        b.px(7, 7, '#ff9090');
      } else if (dir === 'left') {
        b.rect(2, 7, 2, 2, '#e02020');
        b.px(2, 7, '#ff9090');
      }
    },
  },
};

function buildItems() {
  fs.mkdirSync(OUT('sprites/items'), { recursive: true });
  for (const [name, item] of Object.entries(ITEMS)) {
    const sheet = new Img(4 * IW, 4 * IH);
    CHAR_DIRS.forEach((dir, row) =>
      CHAR_POSES.forEach((pose, col) => {
        const d = dir === 'right' ? 'left' : dir;
        let im = new Img(IW, IH);
        const b = brush(im);
        const mask = bodyMask(d, pose);
        item.draw(b, d, pose);
        if (item.behind?.includes(d)) eraseBehind(im, mask);
        item.front?.(b, d, pose);
        itemOutline(im, mask);
        if (dir === 'right') im = mirror(im);
        sheet.blit(im, col * IW, row * IH);
      }),
    );
    savePNG(sheet, OUT(`sprites/items/item-${name}.png`));
  }
  // 산타·루돌프 옷: 점프수트와 같은 모양, 색은 고정 (setTint 안 함)
  const SUITS = {
    santa: { main: '#c8383a', shade: '#a02a2c', line: '#7a1a1c', extra: suitSanta },
    rudolph: { main: '#8a5a32', shade: '#6e4522', line: '#4a2e16', extra: suitRudolph },
  };
  for (const [name, pal] of Object.entries(SUITS))
    for (const gender of ['male', 'female']) {
      const sheet = new Img(4 * 16, 4 * 24);
      CHAR_DIRS.forEach((dir, row) =>
        CHAR_POSES.forEach((pose, col) => {
          const d = dir === 'right' ? 'left' : dir;
          let o = new Img(16, 24);
          drawOutfit(o, d, pose);
          if (gender === 'female') drawHairpin(o, d);
          recolor(o, { [OM]: pal.main, [OS]: pal.shade, [OL]: pal.line });
          pal.extra(o, d, pose);
          if (dir === 'right') o = mirror(o);
          sheet.blit(o, col * 16, row * 24);
        }),
      );
      savePNG(sheet, OUT(`sprites/items/suit-${name}-${gender}.png`));
    }
  console.log('저장: public/assets/sprites/items/ (크리스마스 이벤트 아이템)');
}

function recolor(im, map) {
  const want = Object.fromEntries(Object.entries(map).map(([from, to]) => [hex(from).slice(0, 3).join(','), hex(to)]));
  for (let i = 0; i < im.d.length; i += 4) {
    if (!im.d[i + 3]) continue;
    const to = want[`${im.d[i]},${im.d[i + 1]},${im.d[i + 2]}`];
    if (to) im.d.set([to[0], to[1], to[2], 255], i);
  }
}
// 산타 옷: 검은 허리띠 + 금 버클, 흰 털 단
function suitSanta(o, dir) {
  o.rect(5, 15, 6, 1, '#222228');
  if (dir === 'down') {
    o.px(7, 15, '#d4ad3a');
    o.px(8, 15, '#d4ad3a');
    o.rect(7, 11, 2, 4, '#f3f3f3');
  }
  o.rect(5, 17, 6, 1, '#f3f3f3');
}
// 루돌프 옷: 밝은 배
function suitRudolph(o, dir) {
  if (dir === 'down') o.rect(6, 12, 4, 5, '#c9a070');
}

// ───────────── 로비 맵 (Tiled JSON) ─────────────
function buildMap(tilesetImg) {
  const W = 28, H = 20;
  const grid = () => new Array(W * H).fill(0);
  const floorL = grid(), rugL = grid(), wallsL = grid(), furnL = grid();
  const set = (layer, x, y, name) => (layer[y * W + x] = GID[name]);

  for (let y = 1; y < H; y++)
    for (let x = 1; x < W - 1; x++) set(floorL, x, y, (x * 3 + y * 5) % 7 === 0 ? 'floorB' : 'floorA');

  // 벽: 위쪽 2줄(윗면+벽면), 좌우, 아래(입구 문 포함)
  for (let x = 0; x < W; x++) {
    set(wallsL, x, 0, 'wallTop');
    set(wallsL, x, H - 1, 'wallTop');
    if (x > 0 && x < W - 1) set(wallsL, x, 1, 'wallFace');
  }
  for (let y = 0; y < H; y++) {
    set(wallsL, 0, y, 'wallTop');
    set(wallsL, W - 1, y, 'wallTop');
  }
  for (const x of [4, 9, 18, 23]) set(wallsL, x, 1, 'lamp');
  for (const x of [2, 3, 24, 25]) set(wallsL, x, 1, 'bookshelf');
  // 위쪽 가운데: 게시판 (12~15열)
  set(wallsL, 12, 1, 'corkL');
  set(wallsL, 13, 1, 'corkM');
  set(wallsL, 14, 1, 'corkM2');
  set(wallsL, 15, 1, 'corkR');
  set(wallsL, 13, H - 1, 'doorL');
  set(wallsL, 14, H - 1, 'doorR');
  // 단체 게임방 문 4개 (왼쪽 벽 1·2번, 오른쪽 벽 3·4번)
  const roomDoors = [
    [0, 6, 1, 'right'],
    [0, 13, 2, 'right'],
    [W - 1, 6, 3, 'left'],
    [W - 1, 13, 4, 'left'],
  ];
  for (const [x, y, , facing] of roomDoors) set(wallsL, x, y, facing === 'right' ? 'curtainL' : 'curtainR');
  // 게임 전시관 입구 (위쪽 벽 20~21열)
  set(wallsL, 20, 1, 'galleryDoorL');
  set(wallsL, 21, 1, 'galleryDoorR');

  // 가운데 러그 (10~16열, 8~12행)
  for (let y = 8; y <= 12; y++)
    for (let x = 10; x <= 16; x++) {
      const v = y === 8 ? 'T' : y === 12 ? 'B' : '';
      const h = x === 10 ? 'L' : x === 16 ? 'R' : '';
      set(rugL, x, y, 'rug' + (v + h || 'C'));
    }
  set(rugL, 13, H - 2, 'doormat');
  set(rugL, 14, H - 2, 'doormat');

  // 좌석 12개 — 모두 가운데 테이블을 바라본다
  const seats = [
    [12, 6, 'sofa', 'down', 'sofaL'],
    [13, 6, 'sofa', 'down', 'sofaM'],
    [14, 6, 'sofa', 'down', 'sofaR'],
    [8, 8, 'massage', 'right', 'massageRight'],
    [8, 10, 'beanbag', 'right', 'beanbagBlue'],
    [8, 12, 'massage', 'right', 'massageRight'],
    [18, 8, 'hanging', 'left', 'hanging'],
    [18, 10, 'beanbag', 'left', 'beanbagPurple'],
    [18, 12, 'hanging', 'left', 'hanging'],
    [11, 14, 'massage', 'up', 'massageUp'],
    [13, 14, 'hanging', 'up', 'hanging'],
    [15, 14, 'beanbag', 'up', 'beanbag'],
  ];
  for (const [x, y, , , tile] of seats) set(furnL, x, y, tile);
  // 가운데: 크리스마스 트리 (누르면 포스트잇 편지)
  set(furnL, 13, 9, 'treeTop');
  set(furnL, 13, 10, 'treeBottom');
  set(furnL, 17, 17, 'mailbox'); // 입구 오른쪽 건의함
  set(furnL, 10, 17, 'noticeStand'); // 입구 왼쪽 공지판
  for (const [x, y] of [[1, 2], [26, 2], [1, 18], [26, 18]]) set(furnL, x, y, 'plant');

  let objId = 1;
  const objects = [
    { id: objId++, name: 'spawn', type: 'spawn', point: true, x: 14 * T, y: 17 * T + 12, width: 0, height: 0, rotation: 0, visible: true },
    ...seats.map(([x, y, kind, facing], i) => ({
      id: objId++,
      name: `seat-${i + 1}`,
      type: 'seat',
      x: x * T,
      y: y * T,
      width: T,
      height: T,
      rotation: 0,
      visible: true,
      properties: [
        { name: 'facing', type: 'string', value: facing },
        { name: 'kind', type: 'string', value: kind },
      ],
    })),
    // 건의함 우체통
    { id: objId++, name: 'mailbox', type: 'mailbox', x: 17 * T, y: 17 * T, width: T, height: T, rotation: 0, visible: true },
    // 왼쪽 위 책장 2칸 (크리스마스 이벤트: 비밀 책장)
    tiledObject(objId++, 'secret-shelf', 'secret-shelf', 2 * T, T, 2 * T, T),
    // 크리스마스 트리 (위·아래 두 칸)
    { id: objId++, name: 'tree', type: 'tree', x: 13 * T, y: 9 * T, width: T, height: 2 * T, rotation: 0, visible: true },
    // 공지판 (관리자가 올린 공지)
    { id: objId++, name: 'notices', type: 'notices', x: 10 * T, y: 17 * T, width: T, height: T, rotation: 0, visible: true },
    // 게시판 (클릭하거나 근처에서 E)
    { id: objId++, name: 'board', type: 'board', x: 12 * T, y: 1 * T, width: 4 * T, height: T, rotation: 0, visible: true },
    // 단체 게임방 문: facing = 방에서 나왔을 때 바라보는 방향
    ...roomDoors.map(([x, y, room, facing]) => ({
      id: objId++,
      name: `room-door-${room}`,
      type: 'door',
      x: x * T,
      y: y * T,
      width: T,
      height: T,
      rotation: 0,
      visible: true,
      properties: [
        { name: 'facing', type: 'string', value: facing },
        { name: 'room', type: 'int', value: room },
      ],
    })),
    // 게임 전시관 입구: facing = 전시관에서 나왔을 때 바라보는 방향
    tiledObject(objId++, 'showcase-door', 'showcase-door', 20 * T, 1 * T, 2 * T, T, { facing: 'down' }),
  ];

  writeMap('lobby', W, H, [
    ['floor', floorL],
    ['rug', rugL],
    ['walls', wallsL],
    ['furniture', furnL],
  ], objects, tilesetImg);
}

function tiledObject(id, name, type, x, y, w, h, props = {}) {
  const o = { id, name, type, x, y, width: w, height: h, rotation: 0, visible: true };
  if (w === 0) o.point = true;
  const entries = Object.entries(props);
  if (entries.length)
    o.properties = entries.map(([k, v]) => ({ name: k, type: Number.isInteger(v) ? 'int' : 'string', value: v }));
  return o;
}

// 단체 게임방 (4개 방이 같은 맵을 쓴다)
function buildRoomMap(tilesetImg) {
  const W = 16, H = 12;
  const grid = () => new Array(W * H).fill(0);
  const floorL = grid(), rugL = grid(), wallsL = grid(), furnL = grid(), topL = grid();
  const set = (layer, x, y, name) => (layer[y * W + x] = GID[name]);

  for (let y = 1; y < H; y++)
    for (let x = 1; x < W - 1; x++) set(floorL, x, y, (x * 3 + y * 5) % 7 === 0 ? 'floorB' : 'floorA');
  for (let x = 0; x < W; x++) {
    set(wallsL, x, 0, 'wallTop');
    set(wallsL, x, H - 1, 'wallTop');
    if (x > 0 && x < W - 1) set(wallsL, x, 1, 'wallFace');
  }
  for (let y = 0; y < H; y++) {
    set(wallsL, 0, y, 'wallTop');
    set(wallsL, W - 1, y, 'wallTop');
  }
  for (const x of [3, 12]) set(wallsL, x, 1, 'lamp');
  for (const x of [6, 9]) set(wallsL, x, 1, 'bookshelf');
  set(wallsL, 7, H - 1, 'exitL');
  set(wallsL, 8, H - 1, 'exitR');
  set(rugL, 7, H - 2, 'doormat');
  set(rugL, 8, H - 2, 'doormat');

  // 러그 + 4×3 테이블 (6~9열, 5~7행)
  for (let y = 3; y <= 9; y++)
    for (let x = 4; x <= 11; x++) {
      const v = y === 3 ? 'T' : y === 9 ? 'B' : '';
      const h = x === 4 ? 'L' : x === 11 ? 'R' : '';
      set(rugL, x, y, 'rug' + (v + h || 'C'));
    }
  for (let y = 5; y <= 7; y++)
    for (let x = 6; x <= 9; x++) {
      const v = y === 5 ? 'T' : y === 7 ? 'B' : '';
      const h = x === 6 ? 'L' : x === 9 ? 'R' : '';
      set(furnL, x, y, 'bt' + (v + h || 'C'));
    }
  set(topL, 7, 6, 'kiosk');

  const seats = [
    [7, 4, 'down', 'chairDown'],
    [8, 4, 'down', 'chairDown'],
    [5, 6, 'right', 'chairRight'],
    [10, 6, 'left', 'chairLeft'],
    [7, 8, 'up', 'chairUp'],
    [8, 8, 'up', 'chairUp'],
  ];
  for (const [x, y, , tile] of seats) set(furnL, x, y, tile);
  for (const [x, y] of [[1, 2], [14, 2], [1, 10], [14, 10]]) set(furnL, x, y, 'plant');

  let id = 1;
  const objects = [
    tiledObject(id++, 'spawn', 'spawn', 8 * T, 9 * T + 12, 0, 0),
    tiledObject(id++, 'exit', 'exit', 7 * T, (H - 1) * T, 2 * T, T),
    tiledObject(id++, 'kiosk', 'kiosk', 7 * T, 6 * T, T, T),
    // 벽의 책장 2개 (크리스마스 이벤트: 앞에서 R로 책 읽기)
    ...[6, 9].map((x, i) => tiledObject(id++, `bookshelf-${i + 1}`, 'bookshelf', x * T, T, T, T)),
    // 게임이 시작되면 테이블에 놓이는 콜라·팝콘 (frame = 타일셋에서 몇 번째 칸인지)
    tiledObject(id++, 'cola', 'prop', 6 * T + 8, 6 * T + 8, 0, 0, { frame: GID.cola - 1 }),
    tiledObject(id++, 'popcorn', 'prop', 9 * T + 8, 6 * T + 8, 0, 0, { frame: GID.popcorn - 1 }),
    ...seats.map(([x, y, facing], i) => tiledObject(id++, `seat-${i + 1}`, 'seat', x * T, y * T, T, T, { facing, kind: 'chair' })),
  ];
  writeMap('room', W, H, [
    ['floor', floorL],
    ['rug', rugL],
    ['walls', wallsL],
    ['furniture', furnL],
    ['tabletop', topL],
  ], objects, tilesetImg);
}

// 게임 전시관: 윗줄 3대(1~3조), 아랫줄 4대(4~6조 + '기타' 오락기 — 출처를 모르는 게임).
// 오락기 안에 그 조의 게임이 모두 들어 있다.
// 게임 목록은 src/data/showcase.json
function buildShowcaseMap(tilesetImg) {
  const W = 23, H = 14;
  const grid = () => new Array(W * H).fill(0);
  const floorL = grid(), rugL = grid(), wallsL = grid(), furnL = grid();
  const set = (layer, x, y, name) => (layer[y * W + x] = GID[name]);

  for (let y = 1; y < H; y++)
    for (let x = 1; x < W - 1; x++) set(floorL, x, y, (x * 3 + y * 5) % 7 === 0 ? 'floorB' : 'floorA');
  for (let x = 0; x < W; x++) {
    set(wallsL, x, 0, 'wallTop');
    set(wallsL, x, H - 1, 'wallTop');
    if (x > 0 && x < W - 1) set(wallsL, x, 1, 'wallFace');
  }
  for (let y = 0; y < H; y++) {
    set(wallsL, 0, y, 'wallTop');
    set(wallsL, W - 1, y, 'wallTop');
  }
  for (const x of [2, 8, 14, 20]) set(wallsL, x, 1, 'lamp');
  set(wallsL, 11, H - 1, 'exitL');
  set(wallsL, 12, H - 1, 'exitR');
  set(rugL, 11, H - 2, 'doormat');
  set(rugL, 12, H - 2, 'doormat');

  // 오락기 7대 [x, y, 조]: 앞에 3×2 러그(구경하는 자리)
  const machines = [
    [4, 3, 1], [11, 3, 2], [18, 3, 3],
    [3, 8, 4], [8, 8, 5], [14, 8, 6], [19, 8, '기타'],
  ];
  machines.forEach(([mx, my], i) => {
    for (let y = my; y <= my + 2; y++)
      for (let x = mx - 1; x <= mx + 1; x++) {
        const v = y === my ? 'T' : y === my + 2 ? 'B' : '';
        const h = x === mx - 1 ? 'L' : x === mx + 1 ? 'R' : '';
        set(rugL, x, y, 'rug' + (v + h || 'C'));
      }
    set(furnL, mx, my, `arcade${i + 1}`);
  });
  for (const [x, y] of [[1, 2], [21, 2], [1, 11], [21, 11]]) set(furnL, x, y, 'plant');

  let id = 1;
  const objects = [
    tiledObject(id++, 'spawn', 'spawn', 11 * T + 8, (H - 2) * T + 12, 0, 0),
    tiledObject(id++, 'exit', 'exit', 11 * T, (H - 1) * T, 2 * T, T),
    ...machines.map(([mx, my, team], i) => tiledObject(id++, `machine-${i + 1}`, 'machine', mx * T, my * T, T, T, { team })),
  ];
  writeMap('showcase', W, H, [
    ['floor', floorL],
    ['rug', rugL],
    ['walls', wallsL],
    ['furniture', furnL],
  ], objects, tilesetImg);
}

// 지하실 (크리스마스 이벤트): 돌벽·촛불·전구 줄, 위쪽 벽 가운데에 책장 비밀 통로(나가는 길 아님)
function buildBasementMap(tilesetImg) {
  const W = 18, H = 12;
  const grid = () => new Array(W * H).fill(0);
  const floorL = grid(), rugL = grid(), wallsL = grid(), furnL = grid();
  const set = (layer, x, y, name) => (layer[y * W + x] = GID[name]);
  for (let y = 1; y < H; y++) for (let x = 1; x < W - 1; x++) set(floorL, x, y, (x + y) % 2 ? 'stoneA' : 'stoneB');
  for (let x = 0; x < W; x++) {
    set(wallsL, x, 0, 'stoneWallTop');
    set(wallsL, x, H - 1, 'stoneWallTop');
    if (x > 0 && x < W - 1) set(wallsL, x, 1, x % 2 ? 'lightsWallA' : 'lightsWallB');
  }
  for (let y = 0; y < H; y++) {
    set(wallsL, 0, y, 'stoneWallTop');
    set(wallsL, W - 1, y, 'stoneWallTop');
  }
  for (const x of [3, 14]) set(wallsL, x, 1, 'candleWall');
  set(wallsL, 9, 1, 'passage');
  // 가운데 러그
  for (let y = 5; y <= 8; y++)
    for (let x = 6; x <= 11; x++) {
      const v = y === 5 ? 'T' : y === 8 ? 'B' : '';
      const h = x === 6 ? 'L' : x === 11 ? 'R' : '';
      set(rugL, x, y, 'rug' + (v + h || 'C'));
    }
  set(furnL, 2, 2, 'wardrobeL');
  set(furnL, 3, 2, 'wardrobeR');
  for (const [x, y, t] of [[15, 2, 'barrel'], [16, 2, 'barrel'], [16, 3, 'crate'], [1, 10, 'crate'], [2, 10, 'barrel'], [16, 10, 'barrel'], [15, 10, 'crate']]) set(furnL, x, y, t);
  for (const [x, y] of [[1, 2], [12, 2]]) set(furnL, x, y, 'plant');
  let id = 1;
  const objects = [
    tiledObject(id++, 'spawn', 'spawn', 9 * T + 8, 2 * T + 12, 0, 0),
    tiledObject(id++, 'wardrobe', 'wardrobe', 2 * T, 2 * T, 2 * T, T),
  ];
  writeMap('basement', W, H, [
    ['floor', floorL],
    ['rug', rugL],
    ['walls', wallsL],
    ['furniture', furnL],
  ], objects, tilesetImg);
}

function writeMap(name, W, H, tileLayers, objects, tilesetImg) {
  const layers = tileLayers.map(([lname, data], i) => ({
    id: i + 1, name: lname, type: 'tilelayer', data, width: W, height: H, x: 0, y: 0, opacity: 1, visible: true,
  }));
  layers.push({ id: layers.length + 1, name: 'objects', type: 'objectgroup', draworder: 'topdown', objects, x: 0, y: 0, opacity: 1, visible: true });
  const map = {
    type: 'map',
    version: '1.10',
    tiledversion: '1.10.2',
    orientation: 'orthogonal',
    renderorder: 'right-down',
    infinite: false,
    compressionlevel: -1,
    width: W,
    height: H,
    tilewidth: T,
    tileheight: T,
    nextlayerid: layers.length + 1,
    nextobjectid: Math.max(...objects.map((o) => o.id)) + 1,
    layers,
    tilesets: [
      {
        firstgid: 1,
        name: 'lobby',
        image: '../tilesets/lobby.png',
        imagewidth: tilesetImg.w,
        imageheight: tilesetImg.h,
        tilewidth: T,
        tileheight: T,
        columns: COLS,
        tilecount: (tilesetImg.w / T) * (tilesetImg.h / T),
        margin: 0,
        spacing: 0,
        tiles: TILES.map(([, , collides], id) => (collides ? { id, properties: [{ name: 'collides', type: 'bool', value: true }] } : null)).filter(Boolean),
      },
    ],
  };
  const file = OUT(`maps/${name}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(map, null, 1));
  console.log('저장:', path.relative(ROOT, file));
}


// ───────────── 도트 아이콘 (16×16) — 이모지 대신 쓴다 ─────────────
// public/assets/icons.png 한 장에 모으고, src/ui/icons.css 에 위치를 적어 둔다.
const IK = '#2b1d14'; // 외곽선
const IC = {
  k: IK, y: '#f7d04a', Y: '#d9a92c', s: '#f1c7a0', S: '#d9a57e', r: '#e04848', R: '#a82a2a', w: '#ffffff',
  g: '#9aa0a8', G: '#555a66', b: '#4f9be8', B: '#2f5fa8', o: '#f08a3a', n: '#8b5a2b', N: '#5c3b23',
  l: '#6fcf6a', L: '#2f8a4a', d: '#d4ad3a', D: '#a07a1a', c: '#8fe0ff', m: '#a86bd9', p: '#ff8ab0',
};

// 글자 지도로 그리기 ('.'은 투명)
function fromMap(rows, ox = 0, oy = 0, im = new Img(T, T)) {
  rows.forEach((row, y) => [...row].forEach((ch, x) => IC[ch] && im.px(ox + x, oy + y, IC[ch])));
  return im;
}

// 불투명한 픽셀 둘레에 어두운 외곽선
function outline(im) {
  const marks = [];
  for (let y = 0; y < im.h; y++)
    for (let x = 0; x < im.w; x++)
      if (!im.alpha(x, y) && (im.alpha(x - 1, y) || im.alpha(x + 1, y) || im.alpha(x, y - 1) || im.alpha(x, y + 1))) marks.push([x, y]);
  for (const [x, y] of marks) im.px(x, y, IK);
  return im;
}

function line(im, x0, y0, x1, y1, w, c) {
  const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
  for (let i = 0; i <= n; i++) {
    const x = Math.round(x0 + ((x1 - x0) * i) / n);
    const y = Math.round(y0 + ((y1 - y0) * i) / n);
    im.rect(x - Math.floor(w / 2), y - Math.floor(w / 2), w, w, c);
  }
}

const SMALL_HAND = ['.k.k.k.', 'ksksksk', 'ksksksk', 'ksksksk', 'ksssssk', 'kSsssSk', '.kSSSk.', '.kbbbk.', '.kkkkk.'];

function face() {
  const im = new Img(T, T);
  im.ellipse(8, 8, 7, 7, IC.y);
  im.ellipse(9.5, 9.5, 5, 5, IC.y);
  for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) if (im.alpha(x, y) && (x - 8) + (y - 8) > 6) im.px(x, y, IC.Y);
  im.px(5, 4, IC.w);
  im.px(4, 5, IC.w);
  return im;
}

const ICONS = {
  // ── 리액션 10종 ──
  hello: () => {
    const im = fromMap(SMALL_HAND, 5, 4);
    // 흔드는 손짓 선
    for (const [x, y] of [[2, 4], [1, 6], [2, 8], [13, 4], [14, 6], [13, 8], [3, 3], [12, 3]]) im.px(x, y, IC.y);
    return im;
  },
  fighting: () => {
    const im = fromMap(SMALL_HAND, 1, 6);
    fromMap(SMALL_HAND, 8, 6, im);
    for (const [x, y] of [[1, 1], [2, 2], [7, 0], [7, 2], [13, 2], [14, 1], [7, 1]]) im.px(x, y, IC.y);
    return im;
  },
  hand: () =>
    fromMap([
      '................', '..kk.kk.kk.kk...', '.ksskssksskssk..', '.ksskssksskssk..', '.ksskssksskssk..', '.ksskssksskssk..',
      '.ksssssssssssk..', 'kksssssssssssk..', 'ksksssssssssSk..', 'kssksssssssSk...', '.kssssssssSSk....', '..kSsssssSSk....',
      '...kSSSSSSk.....', '...kbbbbbbk.....', '...kbbbbbbk.....', '...kkkkkkkk.....',
    ]),
  win: () => {
    const im = new Img(T, T);
    // 폭죽 고깔 (왼쪽 아래 꼭짓점 → 오른쪽 위로 벌어짐)
    const A = [1, 14], B = [5, 5], C = [10, 10];
    const side = (p, q, x, y) => (q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0]);
    for (let y = 0; y < T; y++)
      for (let x = 0; x < T; x++) {
        const [px, py] = [x + 0.5, y + 0.5];
        const s1 = side(A, B, px, py), s2 = side(B, C, px, py), s3 = side(C, A, px, py);
        if ((s1 >= 0 && s2 >= 0 && s3 >= 0) || (s1 <= 0 && s2 <= 0 && s3 <= 0)) im.px(x, y, (x - y + 32) % 4 < 2 ? IC.o : IC.y);
      }
    outline(im);
    for (const [x, y, c] of [[11, 2, 'r'], [14, 4, 'b'], [9, 1, 'l'], [14, 9, 'm'], [12, 6, 'y'], [7, 2, 'p'], [15, 1, 'y'], [11, 4, 'c'], [13, 11, 'r']]) im.px(x, y, IC[c]);
    return im;
  },
  lose: () => {
    const im = outline(face());
    im.rect(5, 7, 1, 2, IK);
    im.rect(10, 7, 1, 2, IK);
    im.px(4, 5, IK); im.px(5, 5, IK); im.px(10, 5, IK); im.px(11, 5, IK); // 처진 눈썹
    im.px(3, 6, IK); im.px(12, 6, IK);
    im.rect(6, 11, 4, 1, IK);
    im.px(5, 12, IK); im.px(10, 12, IK);
    im.rect(12, 8, 1, 2, IC.c); // 눈물
    return im;
  },
  clap: () => {
    const im = fromMap(SMALL_HAND, 1, 7);
    fromMap(SMALL_HAND, 7, 7, im);
    for (const [x, y] of [[7, 5], [6, 4], [8, 4], [3, 3], [2, 2], [11, 3], [12, 2]]) im.px(x, y, IC.y);
    return im;
  },
  think: () => {
    const im = outline(face());
    im.px(5, 6, IK); im.px(10, 6, IK);
    im.rect(9, 4, 3, 1, IK); // 올라간 눈썹
    im.rect(7, 10, 3, 1, IK);
    // 턱을 괸 손
    fromMap(['.kk...', 'kssk..', 'ksskk.', 'kssssk', 'kSsssk', '.kkkk.'], 2, 10, im);
    return im;
  },
  heart: () =>
    fromMap([
      '................', '................', '..kkkk....kkkk..', '.krrrrk..krrrrk.', 'krrwwrrkkrrrrrRk', 'krrwrrrrrrrrrrRk',
      'krrrrrrrrrrrrrRk', 'krrrrrrrrrrrrrRk', '.krrrrrrrrrrrRk.', '..krrrrrrrrrRk..', '...krrrrrrrRk...', '....krrrrrRk....',
      '.....krrrRk.....', '......krRk......', '.......kk.......', '................',
    ]),
  again: () => {
    const im = fromMap([
      '................', '.....kk.kk......', '....ksskssk.....', '....ksskssk.....', '....ksskssk.....', '....ksskssk.....',
      '...ksssksssk....', '...ksssksssk....', '...kSsskssSk....', '...kSSskSSSk....', '....kbbkbbk.....', '....kbbkbbk.....',
      '....kkkkkkk.....',
    ]);
    for (const [x, y] of [[2, 1], [1, 2], [2, 2], [3, 2], [2, 3], [13, 4], [12, 5], [13, 5], [14, 5], [13, 6]]) im.px(x, y, IC.y);
    return im;
  },
  sleep: () => {
    const im = new Img(T, T);
    im.rect(7, 1, 7, 2, IC.b);
    for (const [y, x] of [[3, 11], [4, 10], [5, 9]]) im.rect(x, y, 2, 1, IC.b);
    im.rect(7, 6, 7, 2, IC.b);
    im.rect(2, 9, 4, 1, IC.c);
    im.px(4, 10, IC.c);
    im.px(3, 11, IC.c);
    im.rect(2, 12, 4, 1, IC.c);
    return outline(im);
  },

  // ── 화면 아이콘 ──
  dice: () => {
    const im = new Img(T, T);
    im.rect(2, 3, 12, 10, IC.w);
    im.rect(3, 2, 10, 12, IC.w);
    im.rect(12, 4, 1, 9, '#d8d8e0');
    im.rect(4, 12, 9, 1, '#d8d8e0');
    for (const [x, y] of [[4, 4], [10, 4], [4, 10], [10, 10]]) im.rect(x, y, 2, 2, IK);
    im.rect(7, 7, 2, 2, IC.r);
    return outline(im);
  },
  crown: () => {
    const im = new Img(T, T);
    for (let x = 2; x <= 13; x++) {
      const dist = Math.min(Math.abs(x - 2), Math.abs(x - 7.5), Math.abs(x - 13));
      const h = 2 + Math.round(5 * Math.max(0, 1 - dist / 2.75));
      im.rect(x, 10 - h, 1, h, IC.d);
    }
    im.rect(2, 10, 12, 3, IC.d);
    im.rect(2, 12, 12, 1, IC.D);
    im.rect(7, 10, 2, 2, IC.r);
    im.px(4, 11, IC.b);
    im.px(11, 11, IC.b);
    outline(im);
    for (const x of [2, 7, 8, 13]) im.px(x, 3, IC.y);
    return im;
  },
  lock: () => {
    const im = new Img(T, T);
    im.rect(4, 2, 1, 6, IC.g); im.rect(11, 2, 1, 6, IC.g); im.rect(5, 1, 6, 1, IC.g);
    im.rect(3, 7, 10, 7, IC.d);
    im.rect(3, 13, 10, 1, IC.D);
    outline(im);
    im.rect(7, 9, 2, 2, IK); im.px(7, 11, IK); im.px(8, 11, IK);
    im.px(4, 8, IC.y);
    return im;
  },
  unlock: () => {
    const im = new Img(T, T);
    im.rect(9, 1, 1, 5, IC.g); im.rect(14, 1, 1, 3, IC.g); im.rect(10, 0, 4, 1, IC.g);
    im.rect(3, 7, 10, 7, IC.d);
    im.rect(3, 13, 10, 1, IC.D);
    outline(im);
    im.rect(7, 9, 2, 2, IK); im.px(7, 11, IK); im.px(8, 11, IK);
    return im;
  },
  pin: () => {
    const im = new Img(T, T);
    im.rect(7, 9, 2, 6, IC.g);
    im.ellipse(8, 5, 4.5, 4.5, IC.r);
    im.ellipse(9, 6, 3, 3, IC.R);
    im.ellipse(7.5, 5, 2.5, 2.5, IC.r);
    outline(im);
    im.px(6, 3, IC.w); im.px(6, 4, IC.w);
    return im;
  },
  mailbox: () => mailbox(),
  notice: () => noticeStand(),
  // 찢어진 종이 (크리스마스 이벤트)
  paper: () => {
    const im = new Img(T, T);
    const edge = [3, 4, 3, 5, 4, 3, 4, 5, 3, 4, 3, 4]; // 오른쪽 찢긴 가장자리
    for (let y = 2; y < 14; y++) im.rect(2, y, 6 + edge[y - 2], 1, '#f3e6c4');
    for (let y = 2; y < 14; y++) im.px(2 + 6 + edge[y - 2] - 1, y, '#c9b48f');
    outline(im);
    for (const y of [5, 8, 11]) im.rect(4, y, 6, 1, '#8a6a3a');
    return im;
  },
  tree: () => {
    const im = new Img(T, T);
    drawTreeTiers(im, [[2, 6, 1, 3], [5, 10, 2, 5], [9, 13, 3, 6]], 8);
    im.rect(7, 14, 2, 2, '#5c3b23');
    im.rect(7, 0, 2, 2, '#f7d04a');
    for (const [x, y, c] of [[9, 5, '#e04848'], [6, 9, '#4f9be8'], [10, 11, '#f7d04a'], [5, 12, '#e04848']]) im.px(x, y, c);
    return im;
  },
  kiosk: () => kiosk(),
  camera: () => {
    const im = new Img(T, T);
    im.rect(3, 3, 4, 2, IC.G);
    im.rect(1, 5, 14, 9, IC.G);
    im.rect(1, 5, 14, 1, IC.g);
    outline(im);
    im.ellipse(8, 9.5, 3.5, 3.5, IK);
    im.ellipse(8, 9.5, 2.5, 2.5, '#2f5f8a');
    im.px(7, 8, IC.c);
    im.rect(12, 7, 2, 1, IC.y);
    return im;
  },
  clipboard: () => {
    const im = new Img(T, T);
    im.rect(3, 2, 10, 13, IC.n);
    im.rect(4, 4, 8, 10, IC.w);
    outline(im);
    for (const y of [6, 8, 10]) im.rect(5, y, 6, 1, IC.g);
    im.rect(6, 1, 4, 3, IC.g);
    im.rect(7, 1, 2, 1, IK);
    return im;
  },
  pointer: () => {
    const im = new Img(T, T);
    for (let y = 3; y <= 13; y++) {
      const w = Math.round(9 * (1 - Math.abs(y - 8) / 5.5));
      im.rect(4, y, w, 1, IC.y);
    }
    im.rect(4, 9, 6, 1, IC.Y);
    return outline(im);
  },
  people: () => {
    const im = new Img(T, T);
    im.ellipse(11, 4.5, 2.5, 2.5, IC.s);
    im.rect(8, 8, 7, 6, IC.m);
    im.ellipse(5, 5.5, 2.5, 2.5, IC.s);
    im.rect(2, 9, 7, 6, IC.b);
    return outline(im);
  },
  door: () => {
    const im = new Img(T, T);
    im.rect(3, 1, 10, 14, IC.n);
    im.rect(5, 3, 6, 4, IC.N);
    im.rect(5, 9, 6, 4, IC.N);
    outline(im);
    im.rect(10, 8, 2, 1, IC.d);
    return im;
  },
  pencil: () => {
    const im = new Img(T, T);
    line(im, 4, 11, 11, 4, 3, IC.y);
    line(im, 11, 4, 13, 2, 3, IC.p);
    line(im, 3, 12, 3, 12, 2, IC.s);
    outline(im);
    im.px(2, 13, IK);
    return im;
  },
  wrench: () => {
    const im = new Img(T, T);
    line(im, 3, 12, 9, 6, 3, IC.g);
    im.ellipse(11, 5, 3.5, 3.5, IC.g);
    im.rect(11, 2, 2, 3, null);
    for (const [x, y] of [[11, 2], [12, 2], [11, 3], [12, 3], [12, 4], [13, 3], [13, 2]]) im.d.set([0, 0, 0, 0], (y * T + x) * 4);
    outline(im);
    im.px(4, 11, IC.w);
    return im;
  },
  arcade: () => {
    const im = new Img(T, T);
    im.rect(3, 1, 10, 14, IC.m);
    im.rect(3, 1, 10, 2, IC.p);
    outline(im);
    im.rect(5, 4, 6, 5, IK);
    im.rect(6, 5, 4, 3, IC.c);
    im.rect(4, 10, 8, 2, IC.p);
    im.px(6, 9, IC.r);
    im.px(9, 11, IC.y);
    return im;
  },
  dot: () => {
    const im = new Img(T, T);
    im.ellipse(8, 8, 4, 4, IC.l);
    im.px(6, 6, '#c8f5c0');
    return outline(im);
  },
};

function buildIcons() {
  const names = Object.keys(ICONS);
  const cols = 8;
  const rows = Math.ceil(names.length / cols);
  const sheet = new Img(cols * T, rows * T);
  const pos = {};
  names.forEach((name, i) => {
    const x = (i % cols) * T, y = Math.floor(i / cols) * T;
    sheet.blit(ICONS[name](), x, y);
    pos[name] = [x, y];
  });
  savePNG(sheet, OUT('icons.png'));

  // 브라우저 탭 아이콘 (주사위 32×32)
  const dice = ICONS.dice();
  const fav = new Img(32, 32);
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
    const s = (Math.floor(y / 2) * T + Math.floor(x / 2)) * 4;
    fav.d.set(dice.d.subarray(s, s + 4), (y * 32 + x) * 4);
  }
  savePNG(fav, path.join(ROOT, 'public/favicon.png'));

  // CSS: <i class="ico ico-dice"></i>, 크게는 style="--s:2"
  const W = cols * T;
  const at = (n) => `calc(${-pos[n][0]}px * var(--s, 1)) calc(${-pos[n][1]}px * var(--s, 1))`;
  const css = [
    '/* 자동 생성 파일 — scripts/make-art.js 가 만든다. 직접 고치지 말 것. */',
    `.ico { display: inline-block; flex: none; width: calc(16px * var(--s, 1)); height: calc(16px * var(--s, 1)); vertical-align: middle;`,
    `  background: url('/assets/icons.png') no-repeat; background-size: calc(${W}px * var(--s, 1)) auto; image-rendering: pixelated; }`,
    ...names.map((n) => `.ico-${n} { background-position: ${at(n)}; }`),
    '/* 방장 이름 앞 왕관 */',
    `.tag.host .name::before { content: ''; display: inline-block; width: 16px; height: 16px; margin-right: 2px; vertical-align: -4px;`,
    `  background: url('/assets/icons.png') no-repeat ${-pos.crown[0]}px ${-pos.crown[1]}px; background-size: ${W}px auto; image-rendering: pixelated; }`,
    '',
  ].join('\n');
  fs.writeFileSync(path.join(ROOT, 'src/ui/icons.css'), css);
  console.log('저장: src/ui/icons.css');
}

const tilesetImg = buildTileset();
buildIcons();
buildCharacters();
buildItems();
const force = process.argv.includes('--force-map');
for (const [name, build] of [['lobby', buildMap], ['room', buildRoomMap], ['showcase', buildShowcaseMap], ['basement', buildBasementMap]]) {
  if (!fs.existsSync(OUT(`maps/${name}.json`)) || force) build(tilesetImg);
  else console.log(`${name} 맵은 이미 있어서 건너뜀 (덮어쓰려면 --force-map)`);
}
