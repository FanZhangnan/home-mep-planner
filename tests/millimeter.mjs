#!/usr/bin/env node
/* 网页改尺寸用到的引擎函数：精确到毫米、墙厚不变、承重墙不丢、改完照样能出图。
 * 用法：node tests/millimeter.mjs [每个内置户型的随机轮数，默认 3] */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url), here = path.resolve(import.meta.dirname, '../skills/home-mep-planner/scripts/engine');
const FE = require(path.join(here, 'floorplan-templates.js')), PE = require(path.join(here, 'product-engine.js')), MR = require(path.join(here, 'mep-router.js'));
const T = FE.buildTemplates(JSON.parse(fs.readFileSync(path.join(here, 'base-120.house.json'), 'utf8')));
const B = r => FE.polyBounds(r.polygon), box = (h, id) => B(h.rooms.find(r => r.id === id));
let n = 0; const test = (name, f) => { f(); n++; console.log('通过', name); };

/* 相邻两房间之间的墙厚 */
function gaps(h) {
  const out = {};
  h.rooms.forEach(a => h.rooms.forEach(b => {
    if (a === b) return;
    const p = B(a), q = B(b);
    for (const [k, g, o] of [['东', q.x - p.x1, Math.min(p.y1, q.y1) - Math.max(p.y, q.y)], ['北', q.y - p.y1, Math.min(p.x1, q.x1) - Math.max(p.x, q.x)]]) if (g >= -10 && g <= 320 && o > 10) out[a.id + k + b.id] = g;
  }));
  return out;
}
const bearingLen = h => h.walls.filter(w => w.loadBearing).reduce((s, w) => s + Math.abs(w.from[0] - w.to[0]) + Math.abs(w.from[1] - w.to[1]), 0);

test('点位贴墙不取整，左右距离加起来等于墙长', () => {
  const h = { rooms: [{ id: 'A', polygon: FE.rectPoly(13, 27, 4373, 3617) }], points: [], openings: [], walls: [] };
  const pos = FE.snapPointToRoomBox([1250, 60], { x0: 13, y0: 27, x1: 4386, y1: 3644 });
  assert.deepEqual(pos, [1250, 27]);
  const m = PE.measurePointOnRoom({ kind: 'socket', position: pos }, h.rooms[0], h, FE.createProductionRules());
  assert.equal(m.leftDistMm + m.rightDistMm, 4373); assert.ok([m.leftDistMm, m.rightDistMm].includes(1237));
});

test('房间按毫米改，尺寸表也写到毫米', () => {
  const h = structuredClone(T['apt-120-3b2b']), id = h.rooms.find(r => r.type === 'living').id;
  FE.resizeRoom(h, id, 4373, 7817);
  assert.deepEqual([box(h, id).w, box(h, id).h], [4373, 7817]);
  const r = FE.createProductionRules(), s = PE.buildPositioningSchedule(h, r, PE.computePlan(null, h, r, { enableHeating: true }));
  assert.ok(JSON.stringify(s).includes('4.373m × 7.817m'));
});

test('整列房间逐个加宽 37mm，墙厚回到原样，不会越推越远', () => {
  const h = structuredClone(T['apt-120-3b2b']), g0 = gaps(h), x0 = Math.min(...h.rooms.map(r => B(r).x));
  const col = h.rooms.filter(r => B(r).x === x0), east = h.rooms.filter(r => B(r).x > x0 + 1000).map(r => [r.id, B(r).x]);
  assert.ok(col.length >= 3);
  for (const r of col) FE.resizeRoom(h, r.id, B(r).w + 37, B(r).h);
  assert.deepEqual(gaps(h), g0);
  east.forEach(([id, x]) => assert.equal(box(h, id).x, x + 37));
  for (const r of col) FE.resizeRoom(h, r.id, B(r).w - 37, B(r).h);
  east.forEach(([id, x]) => assert.equal(box(h, id).x, x)); assert.deepEqual(gaps(h), g0);
});

test('墙上的点位和门洞跟着墙走，两边的门洞保持对齐', () => {
  const h = structuredClone(T['apt-120-3b2b']), r = h.rooms.find(q => q.type === 'living'), b = B(r);
  const onEast = h.points.filter(p => p.roomId === r.id && p.position[0] === b.x1).map(p => [p.id, p.position[1]]);
  const pairs = h.openings.map(o => [o.id, FE.openingTwin(h, o)?.id]).filter(q => q[1]);
  assert.ok(onEast.length && pairs.length);
  FE.resizeRoom(h, r.id, b.w + 173, b.h);
  onEast.forEach(([id, y]) => assert.deepEqual(h.points.find(p => p.id === id).position, [b.x1 + 173, y]));
  pairs.forEach(([a, z]) => assert.equal(FE.openingTwin(h, h.openings.find(o => o.id === a))?.id, z, a));
});

test('承重墙：房间改尺寸、加门窗后标记还在，也不会蔓延到别的墙', () => {
  const h = structuredClone(T['apt-120-3b2b']); FE.rebuildWalls(h, { autoDoors: false });
  const L0 = bearingLen(h); assert.ok(L0 > 1000);
  for (let i = 0; i < 5; i++) FE.rebuildWalls(h, { autoDoors: false });
  assert.equal(bearingLen(h), L0);
  for (const r of h.rooms) { FE.resizeRoom(h, r.id, B(r).w + 53, B(r).h + 41); assert.ok(Math.abs(bearingLen(h) - L0) <= 60 * h.rooms.length, r.name + ' ' + bearingLen(h) + ' / ' + L0); }
  assert.ok(h.openings.every(o => h.walls.some(w => w.id === o.wallId)));
});

/* 随机把每间房改成非整数尺寸，再出完整方案 */
let seed = 20261227; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const rounds = +(process.argv[2] || 3), modes = ['water-ceiling-power-floor', 'all-ceiling', 'all-floor'], bad = []; let total = 0, second = 0;
for (const [key, src] of Object.entries(T)) for (let i = 0; i < rounds; i++) {
  const h = structuredClone(src), mode = modes[i % 3], rules = FE.createProductionRules(mode), want = {}, g0 = Math.min(...Object.values(gaps(h)), 200); total++;
  for (const r of h.rooms) { const b = B(r); want[r.id] = [b.w + Math.round(rnd() * 160 - 40), b.h + Math.round(rnd() * 160 - 40)]; FE.resizeRoom(h, r.id, ...want[r.id]); }
  const why = [];
  h.rooms.forEach(r => { const b = B(r); if (b.w !== want[r.id][0] || b.h !== want[r.id][1]) why.push(r.name + ' 尺寸不对'); });
  if (FE.roomOverlaps(h).length) why.push('重叠 ' + FE.roomOverlaps(h).join('；'));
  const g1 = Math.min(...Object.values(gaps(h)), 200); if (g1 < g0) why.push('墙变薄 ' + g1);
  const moves = FE.normalizePoints(h, rules); if (moves.some(m => m.failed)) why.push('点位放不下 ' + moves.filter(m => m.failed).map(m => m.room + m.label));
  h.points.forEach(p => { if (!p.position.every(Number.isInteger)) why.push(p.id + ' 不是整毫米'); });
  const run = () => { const plan = PE.computePlan(null, h, rules, { mode, enableHeating: h.rooms.some(r => r.heating) }); return [plan, PE.checkOf(h, rules, plan)]; };
  let [plan, c] = run();
  /* 房子改大后地暖可能超过一台分集水器的 8 路。程序必须报出来；照提示在卫生间加一台后要能出图 */
  if (c.list.some(x => x.status === 'fail' && /1 台分集水器最多接 8 路/.test(x.detail))) {
    const b = B(h.rooms.filter(r => r.type === 'bathroom').at(-1)); second++;
    h.points.push({ id: 'MF_2', kind: 'manifold', roomId: h.rooms.filter(r => r.type === 'bathroom').at(-1).id, mount: 'wall', position: [b.x + Math.round(b.w / 2), b.y1], height: 400 });
    FE.normalizePoints(h, rules); [plan, c] = run();
  }
  if (MR.clashes(plan).length) why.push('碰撞 ' + MR.clashes(plan).length);
  if (c.counts.fail) why.push(c.list.filter(x => x.status === 'fail').map(x => x.id + ' ' + x.detail).join('；'));
  if (why.length) bad.push(key + ' ' + mode + ' #' + i + '：' + why.join(' | '));
}
bad.forEach(b => console.log('不合格', b.slice(0, 400)));
console.log(`内置户型改成非整数尺寸后能出图 ${total - bad.length}/${total}，其中 ${second} 套按提示加了第二台分集水器`);
assert.equal(bad.length, 0); console.log(n + ' 组全部通过');
