// 마우스 클릭 이동용 길찾기 (A* 알고리즘)
// 맵을 16×16 칸으로 보고, 벽·가구(collides 타일)가 없는 칸으로만 8방향으로 걷는 가장 짧은 길을 찾는다.

// 지나갈 수 있는 칸 표: walkable[y][x] = true/false
export function buildWalkGrid(map, layers) {
  const grid = [];
  for (let y = 0; y < map.height; y++) {
    const row = [];
    for (let x = 0; x < map.width; x++) {
      row.push(!layers.some((layer) => layer.getTileAt(x, y)?.collides));
    }
    grid.push(row);
  }
  return grid;
}

const STEPS = [
  [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
  [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2],
];

// start, goal: {x, y} 칸 좌표. 길이 있으면 지나갈 칸 목록(시작 칸 제외), 없으면 null
export function findPath(grid, start, goal, maxNodes = 4000) {
  const h = grid.length;
  const w = grid[0].length;
  const ok = (x, y) => x >= 0 && y >= 0 && x < w && y < h && grid[y][x];
  if (!ok(goal.x, goal.y)) return null;
  const key = (x, y) => y * w + x;
  const dist = (a, b) => {
    const dx = Math.abs(a.x - b.x);
    const dy = Math.abs(a.y - b.y);
    return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy);
  };
  const open = [{ x: start.x, y: start.y, g: 0, f: dist(start, goal) }];
  const came = new Map();
  const best = new Map([[key(start.x, start.y), 0]]);
  let visited = 0;
  while (open.length && visited++ < maxNodes) {
    // 칸 수가 적어서(로비 28×20) 단순히 가장 작은 f를 고른다
    let bi = 0;
    for (let i = 1; i < open.length; i++) if (open[i].f < open[bi].f) bi = i;
    const cur = open.splice(bi, 1)[0];
    if (cur.x === goal.x && cur.y === goal.y) {
      const path = [];
      let k = key(cur.x, cur.y);
      while (came.has(k)) {
        path.unshift({ x: k % w, y: Math.floor(k / w) });
        k = came.get(k);
      }
      return path;
    }
    for (const [dx, dy, cost] of STEPS) {
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      if (!ok(nx, ny)) continue;
      // 대각선은 양옆 칸이 둘 다 비어 있을 때만 (가구 모서리에 걸리지 않게)
      if (dx && dy && (!ok(cur.x + dx, cur.y) || !ok(cur.x, cur.y + dy))) continue;
      const g = cur.g + cost;
      const nk = key(nx, ny);
      if (g >= (best.get(nk) ?? Infinity)) continue;
      best.set(nk, g);
      came.set(nk, key(cur.x, cur.y));
      open.push({ x: nx, y: ny, g, f: g + dist({ x: nx, y: ny }, goal) });
    }
  }
  return null;
}

// 누른 칸이 막혀 있으면(가구 등) 가장 가까운 빈 칸
export function nearestWalkable(grid, tile, from, radius = 2) {
  if (grid[tile.y]?.[tile.x]) return tile;
  let best = null;
  let bestD = Infinity;
  for (let dy = -radius; dy <= radius; dy++)
    for (let dx = -radius; dx <= radius; dx++) {
      const x = tile.x + dx;
      const y = tile.y + dy;
      if (!grid[y]?.[x]) continue;
      // 가까운 칸 중에서도 내가 있는 쪽 칸을 고른다
      const d = Math.hypot(dx, dy) * 10 + Math.hypot(x - from.x, y - from.y);
      if (d < bestD) {
        bestD = d;
        best = { x, y };
      }
    }
  return best;
}
