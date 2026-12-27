#!/usr/bin/env node
/* 自家户型测试：简写格式的换算、报错、随机户型压力测试、命令行。
 * 用法：node tests/house-input.mjs [随机户型数量，默认 48] */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { loadHouse, HouseError, MODES } from '../skills/home-mep-planner/scripts/house-input.mjs';

const require = createRequire(import.meta.url), skill = path.resolve(import.meta.dirname, '../skills/home-mep-planner');
const E = f => require(path.join(skill, 'scripts/engine', f)), PE = E('product-engine.js'), BS = E('blueprint-sheets.js'), FE = E('floorplan-templates.js');
const cli = path.join(skill, 'scripts/mep.mjs'), example = JSON.parse(fs.readFileSync(path.join(skill, 'assets/example-house.json'), 'utf8'));
let n = 0; const test = (name, f) => { f(); n++; console.log('通过', name); };
const plan = (i) => PE.computePlan(null, i.house, i.rules, { mode: i.mode, enableHeating: i.enableHeating });
const bad = (edit, re) => { const h = structuredClone(example); edit(h); assert.throws(() => loadHouse(h), e => e instanceof HouseError && re.test(e.message), String(re)); };

test('门窗、点位、承重墙按“离墙角多少”准确换算', () => {
  const h = structuredClone(example); h.points[0].offset = 433;
  const i = loadHouse(h), R = id => i.house.rooms.find(r => r.id === id);
  const p = i.house.points.find(q => q.purpose === '扫地机器人插座');
  assert.deepEqual(p.position, [3200, 1600 + 433]);
  const s = PE.buildPositioningSchedule(i.house, i.rules, plan(i)).rooms.flatMap(r => r.rows).find(r => r.pointId === p.id);
  assert.deepEqual([s.leftDistMm, s.rightDistMm].sort((a, b) => a - b), [433, 5800 - 433]);
  const d = i.house.openings.filter(o => o.type === 'door' && ['BR1', 'LD'].includes(o.roomId) && Math.min(o.start[1], o.end[1]) === 2800);
  assert.deepEqual(d.map(o => [o.roomId, o.start[0]]).sort(), [['BR1', 7000], ['LD', 6800]]);
  const lb = i.house.walls.filter(w => w.loadBearing);
  assert.equal(lb.length, 1); assert.ok(Math.max(lb[0].from[1], lb[0].to[1]) <= 4000 + 1, '承重墙不能连到隔壁房间的墙');
  assert.ok(i.house.openings.every(o => i.house.walls.some(w => w.id === o.wallId)));
  assert.equal(R('LD').heating, true); assert.equal(R('KIT').heating, false);
  assert.equal(i.rules.assumptions.inletMPa, 0.28); assert.equal(i.rules.procurement.waste.wire, 15); assert.equal(i.rules.procurement.items['PPR-20'].price, 9.8);
});
test('自定损耗和单价进入买料结果', () => {
  const i = loadHouse(example), b = PE.buildFullBudget(i.house, i.rules, plan(i), FE, { includeLabor: true }).procurement.rows, w = b.find(r => r.key === 'BV-2.5'), q = b.find(r => r.key === 'PPR-20');
  assert.equal(w.wastePct, 15); assert.equal(w.price, 2.6); assert.equal(q.price, 9.8); assert.ok(w.buy >= w.need * 1.15 - 0.02);
});
test('写错的文件会说清楚哪里错', () => {
  bad(h => { h.rooms[0].w = 3.6; h.rooms[0].h = 5.8; }, /单位要用毫米/);
  bad(h => { h.rooms[2].x = 6000; }, /重叠/);
  bad(h => { h.rooms[2].x = 12000; }, /连不上/);
  bad(h => { h.openings[1].offset = 3500; }, /超出墙长/);
  bad(h => { h.openings.push({ type: 'door', room: 'LD', wall: 'east', offset: 1200, width: 900 }); }, /两边都写了/);
  bad(h => { h.points.push({ type: 'socket_9', room: 'LD', wall: 'east', offset: 100 }); }, /socket_9/);
  bad(h => { h.points.push({ type: 'socket_5', room: 'LD', wall: 'east', offset: 9000 }); }, /offset/);
  bad(h => { h.autoPoints = false; }, /强电箱/);
  bad(h => { h.prices.PPR20 = 3; }, /PPR20/);
  bad(h => { h.measured.inletMPa = 25; }, /入户水压/);
  bad(h => { h.loadBearing = []; }, /不认识的字段/);
  bad(h => { h.craft = 'floor'; }, /走线方式/);
  assert.throws(() => loadHouse({}), /rooms/); assert.throws(() => loadHouse([]), HouseError);
});
test('程序补的门、猜的假设都会列出来', () => {
  const h = structuredClone(example); delete h.openings; delete h.bearingWalls; delete h.floorHeating; delete h.measured; delete h.ceilingHeight;
  const t = loadHouse(h).notices.join('\n');
  for (const re of [/补了一扇门/, /没标承重墙/, /有没有地暖/, /没有实测水压/, /没写层高/, /入户门/]) assert.match(t, re);
});
test('异形房间没有墙数据时拒绝，不按外接矩形瞎画', () => {
  const h = { house: { rooms: [{ id: 'A', name: '客厅', type: 'living', polygon: [[0, 0], [4000, 0], [4000, 3000], [2000, 3000], [2000, 5000], [0, 5000]] }], points: [] } };
  assert.throws(() => loadHouse(h), /不是矩形/);
});

test('L 形拆成两个矩形、整面墙是门洞时，自动补的插座换墙而不是报错', () => {
  const i = loadHouse({"name": "L形测试", "ceilingHeight": 2750, "floorHeating": true, "craft": "all-ceiling", "grossArea": 60, "rooms": [{"id": "LD", "name": "客厅", "type": "living", "x": 0, "y": 0, "w": 4100, "h": 5230}, {"id": "DIN", "name": "餐厅", "type": "other", "x": 4220, "y": 2630, "w": 2480, "h": 2600}, {"id": "KIT", "type": "kitchen", "x": 4220, "y": 0, "w": 2480, "h": 2430}, {"id": "BA", "type": "bathroom", "x": 0, "y": 5430, "w": 2310, "h": 1980}, {"id": "BR", "type": "bedroom", "x": 2510, "y": 5430, "w": 4190, "h": 3300}], "openings": [{"type": "door", "room": "LD", "wall": "south", "offset": 300, "width": 1000}, {"type": "door", "room": "DIN", "wall": "west", "offset": 150, "width": 2300, "height": 2600}, {"type": "door", "room": "KIT", "wall": "north", "offset": 700, "width": 800}, {"type": "door", "room": "BA", "wall": "south", "offset": 800, "width": 750}, {"type": "door", "room": "BR", "wall": "south", "offset": 2400, "width": 900}, {"type": "window", "room": "BR", "wall": "north", "offset": 900, "width": 1800, "sill": 900}], "bearingWalls": [{"room": "BR", "wall": "south"}], "autoPoints": true, "points": [{"type": "socket_5", "room": "KIT", "wall": "east", "offset": 1200, "height": 1100, "name": "电热水器", "powerKw": 3, "circuit": "appliance"}, {"type": "light_main", "room": "DIN", "id": "餐灯"}, {"type": "switch_1", "room": "DIN", "wall": "south", "offset": 300, "controls": ["餐灯"]}]});
  assert.ok(i.notices.some(q => /自动换到了/.test(q)));
  assert.equal(PE.checkOf(i.house, i.rules, plan(i)).counts.fail, 0);
});

/* 随机户型：尺寸到 1mm、房间边线互相错开、左右镜像、三种走线、有无地暖、有无承重墙 */
let seed = 20261226; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff, ri = (a, b) => Math.round(a + rnd() * (b - a));
function randomHouse(k) {
  const t = ri(100, 260), W1 = ri(2600, 3800), W2 = ri(3200, 4800), W3 = ri(2800, 3900), Hb = ri(1200, 1700), H1 = ri(3000, 4200), H3 = ri(3000, 4200), Hk = ri(1800, 2800), Hl = Math.max(H1 + t + Hk, H3 + t + 1050);
  const x2 = W1 + t, x3 = x2 + W2 + t, y = Hb + t, two = k % 4 === 1, Ba = two ? ri(1700, 2100) : ri(1800, 2800);
  const h = { name: '随机' + k, ceilingHeight: ri(2600, 3000), grossArea: 90, floorHeating: k % 2 === 0, measured: { inletMPa: 0.3 },
    rooms: [['LD', 'living', x2, y, W2, Hl], ['BAL', 'balcony', x2, 0, W2, Hb], ['BR2', 'bedroom', 0, y, W1, H1], ['KIT', 'kitchen', 0, y + H1 + t, W1, Hk], ['BR1', 'bedroom', x3, y, W3, H3], ['BA1', 'bathroom', x3, y + H3 + t, ri(1700, 2600), Ba]].map(([id, type, x, yy, w, hh]) => ({ id, type, x, y: yy, w, h: hh })),
    openings: [['door', 'LD', 'north', ri(150, 1500), 1000], ['door', 'BR2', 'east', H1 - 1100, 900], ['door', 'BR1', 'west', H3 - 1100, 900], ['door', 'KIT', 'east', 200, 800], ['door', 'BA1', 'west', 150, 750], ['door', 'LD', 'south', 600, 1600], ['window', 'BR1', 'south', 500, 1500]].map(([type, room, wall, offset, width]) => ({ type, room, wall, offset, width, ...(type === 'window' ? { sill: 800, height: 1500 } : {}) })),
    bearingWalls: k % 3 === 0 ? [{ room: 'BR1', wall: 'west' }, { room: 'BR2', wall: 'north' }] : [], autoPoints: true,
    points: [{ id: 'MINE', type: 'socket_5', room: 'BR2', wall: 'west', offset: ri(300, H1 - 300), name: '我指定的插座' }] };
  if (k % 5 === 4) {
    const X = x3 + W3, flip = { east: 'west', west: 'east' };
    h.openings.forEach(o => { if (!flip[o.wall]) o.offset = h.rooms.find(r => r.id === o.room).w - o.offset - o.width; });
    h.rooms.forEach(r => { r.x = X - r.x - r.w; }); [...h.openings, ...h.bearingWalls, ...h.points].forEach(o => { o.wall = flip[o.wall] || o.wall; });
  }
  return h;
}
const total = Number(process.argv[2] || 48), why = {}; let good = 0;
for (let k = 0; k < total; k++) {
  const h = randomHouse(k), mode = Object.keys(MODES)[k % 3], i = loadHouse(h, { mode }), p = plan(i), c = PE.checkOf(i.house, i.rules, p), tag = '随机户型 ' + k;
  const fails = c.list.filter(x => x.status === 'fail');
  if (!fails.length) good++; else fails.forEach(x => { why[x.id] = (why[x.id] || 0) + 1; console.log(tag, mode, x.id, x.detail); });
  /* 以下与引擎自查无关，直接用坐标重算 */
  const b = k2 => i.house.walls.flatMap(w => [w.from[k2], w.to[k2]]), [x0, x1, y0, y1] = [Math.min(...b(0)), Math.max(...b(0)), Math.min(...b(1)), Math.max(...b(1))];
  assert.ok(p.segments.every(s => [s.from, s.to].every(q => q[0] >= x0 - 100 && q[0] <= x1 + 100 && q[1] >= y0 - 100 && q[1] <= y1 + 100)), tag + ' 管线出了外墙');
  for (const w of i.house.walls.filter(q => q.loadBearing)) {
    const a = Math.abs(w.from[1] - w.to[1]) < 1 ? 0 : 1, line = w.from[1 - a], lo = Math.min(w.from[a], w.to[a]), hi = Math.max(w.from[a], w.to[a]);
    for (const s of p.segments) {
      if ((s.from[1 - a] - line) * (s.to[1 - a] - line) >= 0) continue;
      const at = (s.from[a] + s.to[a]) / 2; if (at < lo || at > hi) continue;
      assert.ok(i.house.openings.some(o => o.type === 'door' && Math.abs(o.start[1 - a] - line) < 300 && at >= Math.min(o.start[a], o.end[a]) - 1 && at <= Math.max(o.start[a], o.end[a]) + 1), tag + ' 有管子打穿承重墙');
    }
  }
  /* 混水口冷热竖管中心距必须是 150mm，且落在点位两侧 */
  for (const t of i.house.points.filter(q => q.kind === 'mixed_tap')) {
    const r = ['cold', 'hot'].map(sys => p.segments.find(s => s.system === sys && s.role === 'riser' && s.pointId === t.id));
    if (!r[0] || !r[1]) { assert.ok(fails.length, tag + ' 混水口没接通却没报'); continue; }
    assert.ok(Math.abs(Math.hypot(r[0].to[0] - r[1].to[0], r[0].to[1] - r[1].to[1]) - 150) < 0.1, tag + ' 冷热口中心距不是 150');
    assert.ok(Math.abs((r[0].to[0] + r[1].to[0]) / 2 - t.position[0]) < 31 && Math.abs((r[0].to[1] + r[1].to[1]) / 2 - t.position[1]) < 31, tag + ' 水口没对准点位');
  }
  const mine = i.house.points.find(q => q.id === 'MINE'), want = h.points[0].offset + i.house.rooms.find(r => r.id === 'BR2').polygon[0][1];
  if (Math.abs(mine.position[1] - want) > 1) assert.ok(i.notices.some(q => q.includes('我指定的插座')), tag + ' 指定的点位被挪动却没说');
  if (k < 6) for (const set of ['work', 'home']) BS.buildSet(set, { house: p.effectiveHouse, rules: i.rules, plan: p, FloorplanEngine: FE, ProductEngine: PE }).forEach(s => assert.doesNotMatch(s.svg, /NaN|undefined|Infinity|\[object/, tag + ' ' + s.meta.id));
}
console.log(`随机户型：${good}/${total} 能直接出图`, Object.keys(why).length ? why : '');
assert.ok(good / total >= 0.95, '能直接出图的比例低于 95%'); n++;

test('命令行：样例户型走完 init → check → run，拒绝不合格的', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mep-test-')), run = (...a) => spawnSync(process.execPath, [cli, ...a], { cwd: dir, encoding: 'utf8' });
  try {
    assert.equal(run('init', '家.json').status, 0); assert.equal(run('init', '家.json').status, 1, '不能悄悄覆盖');
    const c = run('check', '家.json', '--json'); assert.equal(c.status, 0, c.stderr); assert.equal(JSON.parse(c.stdout).counts.fail, 0);
    const r = run('run', '家.json', '--out', 'o', '--json'); assert.equal(r.status, 0, r.stderr); const files = JSON.parse(r.stdout).files;
    assert.ok(files.length >= 6); files.forEach(f => assert.ok(fs.statSync(path.join(dir, 'o', f)).size > 500, f));
    const back = run('check', 'o/工程文件-可导入网页.json', '--json'); assert.equal(back.status, 0, back.stderr);
    assert.equal(JSON.parse(back.stdout).materialTotal, JSON.parse(c.stdout).materialTotal, '导出的工程文件再读回来结果要一样');
    assert.match(fs.readFileSync(path.join(dir, 'o/核对报告.md'), 'utf8'), /持证/);
    /* 冰箱功率写成 9kW：空开和电线都扛不住 */
    const h = structuredClone(example); h.points.push({ type: 'socket_fridge', room: 'KIT', wall: 'south', offset: 600, powerKw: 9 }); fs.writeFileSync(path.join(dir, '坏.json'), JSON.stringify(h));
    const b = run('run', '坏.json', '--out', 'bad'); assert.equal(b.status, 2); assert.ok(!fs.existsSync(path.join(dir, 'bad')), '不合格时不能出图');
    const d = run('run', '坏.json', '--out', 'bad', '--draft', '--json'); assert.equal(d.status, 0, d.stderr); assert.ok(JSON.parse(d.stdout).files.some(f => f.startsWith('草稿-')));
    fs.writeFileSync(path.join(dir, 'x.json'), '{'); assert.match(run('check', 'x.json').stderr, /JSON/); assert.equal(run('check', '没有.json').status, 1); assert.equal(run('run', '家.json', '--foo').status, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
console.log(n + ' 组全部通过');
