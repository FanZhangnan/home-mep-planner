/* 读户型文件 → 引擎能用的 house + rules。
 * 支持两种写法：
 *   简写：房间写 x/y/w/h，门窗和点位写“哪个房间、哪面墙、离墙角多少”。见 references/house-format.md
 *   完整：网页“导出工程文件”得到的 JSON，原样使用。
 * 原则：数据有矛盾就报错并说清楚改哪里；程序自己补的、挪的，全部记进 notices，不悄悄改。 */
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const FE = require('./engine/floorplan-templates.js'), { PRICE } = require('./engine/procurement.js');

export const MODES = { 'water-ceiling-power-floor': '水走顶、电走地', 'all-ceiling': '水电全走顶', 'all-floor': '水电全走地' };
const WALLS = { north: '北', south: '南', east: '东', west: '西' }, WALL_CN = { 北: 'north', 南: 'south', 东: 'east', 西: 'west' };
const TYPES = Object.fromEntries(FE.ROOM_TYPES.map(t => [t.type, t]));
const PRESETS = Object.fromEntries(FE.POINT_PRESETS.map(p => [p.presetId, p]));
const FURN = Object.fromEntries(FE.FURNITURE_PRESETS.map(f => [f.kind, f]));
const KINDS = new Set(FE.POINT_PRESETS.map(p => p.kind).concat('hot_tap'));
const WASTE = ['PPR', 'PVC', 'wire', 'weak', 'heating', 'board', 'fitting', 'box'];
const TOP = ['name', 'ceilingHeight', 'grossArea', 'craft', 'floorHeating', 'rooms', 'openings', 'bearingWalls', 'furniture', 'points', 'autoPoints', 'autoDoors', 'measured', 'waste', 'prices', 'note'];
const clone = v => structuredClone(v), isNum = v => typeof v === 'number' && Number.isFinite(v);

export class HouseError extends Error {
  constructor(problems) { super('户型文件有 ' + problems.length + ' 处要改：\n' + problems.map((p, i) => '  ' + (i + 1) + '. ' + p).join('\n')); this.problems = problems; }
}

function fillMissing(dst, src) {
  for (const k of Object.keys(src)) {
    if (dst[k] == null) dst[k] = clone(src[k]);
    else if (typeof dst[k] === 'object' && !Array.isArray(dst[k]) && src[k] && typeof src[k] === 'object') fillMissing(dst[k], src[k]);
  }
  return dst;
}
const box = r => FE.polyBounds(r.polygon);
function isRect(poly) {
  const b = FE.polyBounds(poly);
  return poly.length === 4 && poly.every(p => (p[0] === b.x || p[0] === b.x1) && (p[1] === b.y || p[1] === b.y1));
}
const wallKey = w => WALL_CN[w] || w;
/* 墙在房间里的位置：沿墙坐标轴 k，墙线坐标 line，起止 lo/hi（从西或从南数起） */
function side(b, w) {
  return w === 'south' ? { k: 0, line: b.y, lo: b.x, hi: b.x1 } : w === 'north' ? { k: 0, line: b.y1, lo: b.x, hi: b.x1 }
    : w === 'west' ? { k: 1, line: b.x, lo: b.y, hi: b.y1 } : { k: 1, line: b.x1, lo: b.y, hi: b.y1 };
}
const at = (s, t) => s.k === 0 ? [t, s.line] : [s.line, t];

/* ------------------------------------------------------------------ 总入口 */
export function loadHouse(data, options = {}) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new HouseError(['文件内容应当是一个 JSON 对象']);
  const src = data.house && typeof data.house === 'object' ? data.house : data;
  if (!Array.isArray(src.rooms) || !src.rooms.length) throw new HouseError(['缺少 rooms（房间列表）']);
  const full = src.rooms.every(r => r && Array.isArray(r.polygon));
  const mode = options.mode || data.craft || data.craftMode || 'water-ceiling-power-floor';
  if (!MODES[mode]) throw new HouseError(['走线方式 “' + mode + '” 不认识，可用：' + Object.keys(MODES).join('、')]);
  const out = full ? fromFull(data, src, mode) : fromSimple(data, mode);
  out.mode = mode;

  const err = [];
  checkRooms(out.house, err);
  checkDevices(out.house, out.enableHeating, err, out.notices);
  if (err.length) throw new HouseError(err);

  const shifted = new Set();
  const keep = {}; if (out.autoIds) out.house.points.forEach(p => { if (!out.autoIds.has(p.id)) keep[p.id] = 1; });
  let moves = FE.normalizePoints(out.house, out.rules, { keep });
  /* 自动补的点位在原来那面墙放不下：依次换别的墙 */
  const tried = {}, auto = id => !!(out.autoIds && out.autoIds.has(id));
  for (let k = 0; k < 40; k++) {
    const m = moves.find(q => q.failed && auto(q.id) && (tried[q.id] || []).length < 4); if (!m) break;
    const p = out.house.points.find(q => q.id === m.id), b = box(out.house.rooms.find(r => r.id === p.roomId)), T = tried[m.id] ||= [];
    const spots = { south: [(b.x + b.x1) / 2, b.y], north: [(b.x + b.x1) / 2, b.y1], west: [b.x, (b.y + b.y1) / 2], east: [b.x1, (b.y + b.y1) / 2] };
    if (!T.length) T.push(Object.keys(spots).find(w => { const q = side(b, w); return Math.abs(p.position[1 - q.k] - q.line) < 1; }) || 'none');
    const next = Object.keys(spots).find(w => !T.includes(w));
    T.push(next); p.position = spots[next];
    moves = moves.filter(q => !q.failed).concat(FE.normalizePoints(out.house, out.rules, { keep }));
    if (!moves.some(q => q.id === m.id && q.failed)) out.notices.push(m.room + ' 的“' + m.label + '”原来那面墙放不下，自动换到了' + WALLS[next] + '墙');
  }
  for (const m of moves) {
    if (m.failed) err.push(m.room + ' 的“' + m.label + '”所在的墙放不下，请换一面墙或减少这面墙上的点位');
    else if (auto(m.id)) shifted.add(m.id);
    else out.notices.push(m.room + ' 的“' + m.label + '”压到门窗、别的点位或离花洒太近，沿墙挪了 ' + Math.abs(m.by) + 'mm');
  }
  /* 开关插座被衣柜挡住：不挪，提醒用户自己定 */
  for (const f of (out.house.fixedFurniture || []).filter(q => q.kind === 'wardrobe')) {
    const b = FE.polyBounds(f.polygon), hid = out.house.points.filter(p => p.roomId === f.roomId && /socket|switch|weak_outlet/.test(p.kind) && (p.height ?? 300) < (f.zMax || 2400) && p.position[0] >= b.x - 1 && p.position[0] <= b.x1 + 1 && p.position[1] >= b.y - 1 && p.position[1] <= b.y1 + 1);
    if (hid.length) out.notices.push((f.label || '衣柜') + ' 挡住了 ' + hid.map(p => p.purpose || p.label || p.id).join('、') + '，请挪柜子或点位');
  }
  if (shifted.size) out.notices.push('自动补的点位里有 ' + shifted.size + ' 个为避开门窗、花洒和别的点位挪了位置，最终位置看点位尺寸表');
  delete out.autoIds;
  if (err.length) throw new HouseError(err);
  return out;
}

/* ------------------------------------------------------ 网页导出的完整工程文件 */
function fromFull(data, src, mode) {
  const house = clone(src), notices = [], err = [];
  house.meta = Object.assign({ name: '我家', unit: 'mm', ceilingHeight: 2800 }, house.meta);
  for (const k of ['walls', 'openings', 'points', 'fixedFurniture', 'noGoZones']) { if (house[k] == null) house[k] = []; if (!Array.isArray(house[k])) err.push(k + ' 应当是列表'); }
  house.rooms.forEach(r => { if (r.polygon.length < 3 || !r.polygon.every(p => Array.isArray(p) && isNum(p[0]) && isNum(p[1]))) err.push('房间 ' + (r.name || r.id) + ' 的 polygon 坐标不完整'); });
  if (err.length) throw new HouseError(err);
  const ids = new Set(house.rooms.map(r => r.id));
  house.points.forEach(p => {
    const who = '点位 ' + (p.id || p.purpose || '?');
    if (!KINDS.has(p.kind)) err.push(who + ' 的 kind “' + p.kind + '” 不认识');
    if (!ids.has(p.roomId)) err.push(who + ' 指向不存在的房间 ' + p.roomId);
    if (!Array.isArray(p.position) || !isNum(p.position[0]) || !isNum(p.position[1])) err.push(who + ' 缺少 position 坐标');
  });
  house.openings.forEach(o => { if (!Array.isArray(o.start) || !Array.isArray(o.end) || !ids.has(o.roomId)) err.push('门窗 ' + (o.id || '?') + ' 的房间或坐标不对'); });
  if (err.length) throw new HouseError(err);
  if (!house.walls.length) {
    const odd = house.rooms.filter(r => !isRect(r.polygon));
    if (odd.length) throw new HouseError(odd.map(r => r.name + ' 不是矩形，自动生成墙只支持矩形房间。请拆成几个矩形，或在文件里写好 walls'));
    const had = new Set(house.openings.map(o => o.id));
    FE.rebuildWalls(house, { autoDoors: !house.openings.some(o => o.type === 'door') });
    house.openings.filter(o => !had.has(o.id) && /_A$/.test(o.id)).forEach(o => notices.push('程序补了一扇门：' + o.id.replace(/^D_|_A$/g, '').replace('_', ' 与 ') + ' 之间，请核对'));
  }
  const rules = fillMissing(clone(data.rules || {}), FE.createProductionRules(mode));
  const heat = house.rooms.some(r => r.heating) && data.enableHeating !== false;
  return { house, rules, notices, enableHeating: heat, format: 'full' };
}

/* ------------------------------------------------------------------ 简写格式 */
function fromSimple(data, mode) {
  const err = [], notices = [];
  Object.keys(data).filter(k => !TOP.includes(k)).forEach(k => err.push('不认识的字段 “' + k + '”。可用：' + TOP.join('、')));
  for (const k of ['openings', 'bearingWalls', 'furniture', 'points']) if (data[k] != null && !Array.isArray(data[k])) err.push(k + ' 应当是列表');
  if (err.length) throw new HouseError(err);

  const H = data.ceilingHeight ?? 2800;
  if (!isNum(H) || H < 2200 || H > 6000) err.push('ceilingHeight（楼板到地面净高）应在 2200–6000mm，现在是 ' + H);
  if (data.ceilingHeight == null) notices.push('没写层高，按 2800mm 算');
  if (data.grossArea != null && !(isNum(data.grossArea) && data.grossArea > 0)) err.push('grossArea（建筑面积）应是大于 0 的平方米数');

  /* 房间 */
  const byId = new Map(), heatAsked = data.floorHeating != null || data.rooms.some(r => r && r.heating != null);
  if (!heatAsked) notices.push('没写有没有地暖，按没有地暖算。有的话加 "floorHeating": true');
  const rooms = data.rooms.map((r, i) => {
    const who = '第 ' + (i + 1) + ' 个房间' + (r && r.name ? '“' + r.name + '”' : '');
    if (!r || typeof r !== 'object') { err.push(who + ' 不是对象'); return null; }
    if (!r.id || !/^[A-Za-z][\w-]*$/.test(r.id)) err.push(who + ' 的 id 要用字母开头的英文数字，例如 BR1');
    else if (byId.has(r.id)) err.push(who + ' 的 id “' + r.id + '” 重复了');
    if (!TYPES[r.type]) err.push(who + ' 的 type “' + r.type + '” 不认识，可用：' + Object.keys(TYPES).join('、'));
    const bad = ['x', 'y', 'w', 'h'].filter(k => !isNum(r[k]));
    if (bad.length) { err.push(who + ' 缺少或写错了：' + bad.join('、')); return null; }
    if (r.w < 100 && r.h < 100) { err.push(who + ' 尺寸只有 ' + r.w + '×' + r.h + '，单位要用毫米，3.6 米写 3600'); return null; }
    if (r.w < 700 || r.h < 700) err.push(who + ' 宽或深不到 700mm，请核对');
    const heating = r.heating != null ? !!r.heating : data.floorHeating === true && !!(TYPES[r.type] || {}).heating;
    const room = { id: r.id, name: r.name || (TYPES[r.type] || {}).label || r.id, type: r.type, polygon: FE.rectPoly(r.x, r.y, r.w, r.h), heating };
    byId.set(r.id, room); return room;
  });
  if (err.length) throw new HouseError(err);
  const house = { meta: { name: data.name || '我家', unit: 'mm', ceilingHeight: H }, rooms, walls: [], openings: [], noGoZones: [], fixedFurniture: [], movableFurniture: [], points: [] };
  if (data.grossArea) house.meta.grossAreaM2 = data.grossArea;
  else notices.push('没写建筑面积，按套内面积的 1.22 倍估，人工费按它算');
  checkRooms(house, err);
  if (err.length) throw new HouseError(err);

  const place = (o, who) => {
    const room = byId.get(o.room), w = wallKey(o.wall);
    if (!room) { err.push(who + ' 的 room “' + o.room + '” 不存在'); return null; }
    if (!WALLS[w]) { err.push(who + ' 的 wall 要写 north / south / east / west'); return null; }
    return { room, w, s: side(box(room), w) };
  };

  /* 门窗：offset 从墙的西端（南北墙）或南端（东西墙）的内墙角量到门窗近边 */
  const wanted = [];
  (data.openings || []).forEach((o, i) => {
    const who = '第 ' + (i + 1) + ' 个门窗', p = place(o, who); if (!p) return;
    if (!['door', 'window'].includes(o.type)) { err.push(who + ' 的 type 要写 door 或 window'); return; }
    if (!isNum(o.offset) || !isNum(o.width)) { err.push(who + ' 要写 offset 和 width（毫米）'); return; }
    const L = p.s.hi - p.s.lo, name = p.room.name + ' ' + WALLS[p.w] + '墙的' + (o.type === 'door' ? '门' : '窗');
    if (o.width < 600) { err.push(name + ' 宽 ' + o.width + 'mm，小于 600mm，请核对'); return; }
    if (o.offset < 0 || o.offset + o.width > L) { err.push(name + ' 超出墙长：离墙角 ' + o.offset + ' + 宽 ' + o.width + ' > 墙长 ' + L); return; }
    if (o.width > L - 200) { err.push(name + ' 宽 ' + o.width + 'mm，墙长 ' + L + 'mm，两边至少各留 100mm'); return; }
    let off = Math.max(100, Math.min(o.offset, L - 100 - o.width));
    if (off !== o.offset) notices.push(name + ' 离墙角不足 100mm，按 100mm 画');
    const a = p.s.lo + off, z = a + o.width, sill = o.type === 'door' ? 0 : (o.sill ?? 900), height = o.height ?? (o.type === 'door' ? 2100 : 1500);
    if (o.type === 'window' && o.sill == null) notices.push(name + ' 没写窗台高，按 900mm 算');
    if (sill + height > H) { err.push(name + ' 顶部高 ' + (sill + height) + 'mm，超过层高 ' + H + 'mm'); return; }
    const id = (o.type === 'door' ? 'D' : 'WIN') + (i + 1), base = { wallId: '', type: o.type, sillHeight: sill, height };
    const main = { id: id + '_A', roomId: p.room.id, start: at(p.s, a), end: at(p.s, z), ...base };
    house.openings.push(main); wanted.push([main, clone(main), name]);
    /* 墙另一边如果有房间，同一扇门窗要在那边也开口 */
    const out = p.w === 'north' || p.w === 'east' ? 1 : -1, back = { north: 'south', south: 'north', east: 'west', west: 'east' }[p.w];
    const near = rooms.filter(r => r !== p.room).map(r => ({ r, s: side(box(r), back) })).filter(q => { const g = (q.s.line - p.s.line) * out; return g >= -10 && g <= 320 && Math.min(q.s.hi, z) - Math.max(q.s.lo, a) > 0; });
    const other = near.find(q => a >= q.s.lo + 100 && z <= q.s.hi - 100);
    if (other) {
      if ((data.openings || []).some((q, j) => j !== i && q.room === other.r.id && wallKey(q.wall) === back && q.type === o.type && isNum(q.offset) && Math.min(other.s.lo + q.offset + q.width, z) - Math.max(other.s.lo + q.offset, a) > 0)) {
        err.push(name + ' 在 ' + p.room.name + ' 和 ' + other.r.name + ' 两边都写了，同一扇只写一次'); return;
      }
      house.openings.push({ id: id + '_B', roomId: other.r.id, start: at(other.s, a), end: at(other.s, z), ...clone(base) });
    } else if (near.length) err.push(name + ' 在墙另一边没有完整落在一个房间里（碰到 ' + near.map(q => q.r.name).join('、') + '，且离墙角要有 100mm），请核对位置');
  });

  /* 家具 */
  (data.furniture || []).forEach((f, i) => {
    const who = '第 ' + (i + 1) + ' 件家具', p = place(f, who); if (!p) return;
    const pre = FURN[f.kind]; if (!pre) { err.push(who + ' 的 kind “' + f.kind + '” 不认识，可用：' + Object.keys(FURN).join('、')); return; }
    const len = f.length ?? pre.w, dep = f.depth ?? pre.h, off = f.offset ?? 0, b = box(p.room), deep = p.s.k === 0 ? b.h : b.w;
    if (![len, dep, off].every(isNum) || len <= 0 || dep <= 0 || off < 0 || off + len > p.s.hi - p.s.lo || dep > deep) { err.push(p.room.name + ' 的' + pre.label.split(' ')[0] + ' 放不下，请核对 offset、length、depth'); return; }
    const a = p.s.lo + off, poly = p.w === 'south' ? [a, b.y, len, dep] : p.w === 'north' ? [a, b.y1 - dep, len, dep] : p.w === 'west' ? [b.x, a, dep, len] : [b.x1 - dep, a, dep, len];
    const fixed = f.blockHeating ?? pre.blockHeating;
    house[fixed ? 'fixedFurniture' : 'movableFurniture'].push({ id: 'F' + (i + 1), roomId: p.room.id, kind: f.kind, label: f.name || pre.label.split(' ')[0], polygon: FE.rectPoly(...poly), zMin: 0, zMax: f.height ?? pre.zMax });
  });
  if (err.length) throw new HouseError(err);

  /* 墙和门 */
  const furnBefore = clone(house.fixedFurniture), autoDoors = data.autoDoors ?? !(data.openings || []).some(o => o.type === 'door');
  FE.rebuildWalls(house, { autoDoors });
  house.fixedFurniture = furnBefore;
  wanted.forEach(([o, w, name]) => { if (Math.hypot(o.start[0] - w.start[0], o.start[1] - w.start[1]) > 5 || Math.hypot(o.end[0] - w.end[0], o.end[1] - w.end[1]) > 5) notices.push(name + ' 被挪动了，请核对图纸'); });
  if (autoDoors) house.openings.filter(o => /^D_.*_A$/.test(o.id)).forEach(o => {
    const other = house.openings.find(q => q.id === o.id.replace(/_A$/, '_B'));
    notices.push('程序补了一扇门：' + byId.get(o.roomId).name + ' 与 ' + byId.get(other.roomId).name + ' 之间，宽 ' + Math.round(Math.hypot(o.end[0] - o.start[0], o.end[1] - o.start[1])) + 'mm。位置是猜的，请按实际改');
  });
  rooms.forEach(r => { if (!house.openings.some(o => o.type === 'door' && o.roomId === r.id)) notices.push(r.name + ' 没有门，请核对'); });
  if (rooms.length > 1 && !house.openings.some(o => o.type === 'door' && !house.openings.some(q => q !== o && q.id.slice(0, -2) === o.id.slice(0, -2)))) notices.push('没有画入户门');
  markBearing(data.bearingWalls || [], house, byId, err);
  if (!(data.bearingWalls || []).length) notices.push('没标承重墙，全部墙按可以穿管算。请对照原始结构图补 bearingWalls 后再出正式图');

  /* 点位 */
  const given = data.points || [], fill = data.autoPoints ?? !given.length, seq = {};
  given.forEach((o, i) => {
    const who = '第 ' + (i + 1) + ' 个点位', pre = PRESETS[o.type];
    if (!pre) { err.push(who + ' 的 type “' + o.type + '” 不认识，可用：' + Object.keys(PRESETS).join('、')); return; }
    const ceil = pre.mount === 'ceiling', room = byId.get(o.room);
    if (!room) { err.push(who + ' 的 room “' + o.room + '” 不存在'); return; }
    const b = box(room), pfx = pre.kind.replace('_', '').slice(0, 3).toUpperCase(), id = o.id || pfx + '_' + (seq[pfx] = (seq[pfx] || 0) + 1);
    const pt = { id, kind: pre.kind, roomId: room.id, mount: ceil ? 'ceiling' : 'wall', purpose: o.name || pre.label };
    if (ceil) {
      const x = o.x ?? b.w / 2, y = o.y ?? b.h / 2;
      if (!isNum(x) || !isNum(y) || x < 200 || y < 200 || x > b.w - 200 || y > b.h - 200) { err.push(who + ' 的灯位要在房间里、离墙至少 200mm（x、y 从房间西南角量）'); return; }
      pt.position = [b.x + x, b.y + y];
    } else {
      const p = place(o, who); if (!p) return;
      if (!isNum(o.offset) || o.offset < 0 || o.offset > p.s.hi - p.s.lo) { err.push(who + '（' + room.name + ' ' + pt.purpose + '）的 offset 要在 0 到墙长 ' + (p.s.hi - p.s.lo) + 'mm 之间'); return; }
      pt.position = at(p.s, p.s.lo + o.offset);
      pt.height = o.height ?? pre.height;
      if (!isNum(pt.height) || pt.height < 0 || pt.height > H - 100) { err.push(who + ' 的 height 不对：' + pt.height); return; }
    }
    if (pre.fixture || o.fixture) pt.fixture = o.fixture || pre.fixture;
    if (pre.circuit) { pt.circuit = o.circuit || pre.circuit; pt.circuitGroup = o.group || groupOf(pt.circuit, room); }
    if (o.powerKw != null) { if (!isNum(o.powerKw) || o.powerKw <= 0) err.push(who + ' 的 powerKw 应是大于 0 的千瓦数'); else pt.powerKw = o.powerKw; }
    if (o.controls) pt.controls = o.controls;
    house.points.push(pt);
  });
  if (err.length) throw new HouseError(err);
  const n0 = house.points.length, givenIds = new Set(house.points.map(p => p.id));
  if (givenIds.size !== n0) throw new HouseError(['点位的 id 有重复']);
  if (fill) {
    rooms.forEach(r => FE.autoPopulateRoomPoints(house, r.id));
    notices.push('点位是按常用做法自动补的（' + (house.points.length - n0) + ' 个），请逐个核对用途和位置');
  }
  const lights = house.points.filter(p => p.kind === 'light');
  house.points.filter(p => p.kind === 'switch' && !(p.controls || []).length).forEach(p => { p.controls = lights.filter(l => l.roomId === p.roomId).map(l => l.id); });
  house.points.filter(p => p.kind === 'switch').forEach(p => (p.controls || []).forEach(id => { if (!lights.some(l => l.id === id)) err.push('开关 ' + p.id + ' 控制的灯 “' + id + '” 不存在'); }));
  const heat = rooms.some(r => r.heating);
  if (heat && !house.points.some(p => p.kind === 'manifold')) {
    const r = rooms.find(q => q.type === 'kitchen') || rooms.find(q => q.type === 'bathroom') || rooms[0], b = box(r);
    house.points.push({ id: 'MF_AUTO', kind: 'manifold', roomId: r.id, mount: 'wall', position: [Math.round((b.x + b.w * 0.8) / 50) * 50, b.y1], height: 400, purpose: '地暖分集水器' });
    notices.push('没写分集水器位置，先放在 ' + r.name + ' 北墙，请按实际改');
  }
  if (err.length) throw new HouseError(err);

  return { house, rules: simpleRules(data, mode, err, notices), notices, enableHeating: heat, format: 'simple', autoIds: new Set(house.points.filter(p => !givenIds.has(p.id)).map(p => p.id)) };
}

function groupOf(circuit, room) {
  if (circuit === 'lighting') return room.type === 'bedroom' || room.type === 'bathroom' ? 'B' : 'A';
  if (circuit === 'bathroom') return room.id;
  if (circuit === 'socket') return room.type === 'bedroom' || room.type === 'other' ? 'BR' : 'LD';
  return '1';
}

/* 把承重段从合并的长墙里切出来，只标用户说的那一段 */
function markBearing(list, house, byId, err) {
  list.forEach((q, i) => {
    const room = byId.get(q.room), w = wallKey(q.wall);
    if (!room || !WALLS[w]) { err.push('第 ' + (i + 1) + ' 面承重墙的 room 或 wall 写错了'); return; }
    const s = side(box(room), w), out = w === 'north' || w === 'east' ? 1 : -1, k = s.k;
    const from = s.lo + (q.offset ?? 0), to = q.length != null ? from + q.length : s.hi;
    if (!(isNum(from) && isNum(to)) || from < s.lo || to > s.hi + 1 || to - from < 100) { err.push(room.name + ' ' + WALLS[w] + '墙的承重段超出墙长'); return; }
    const a = from === s.lo ? from - 100 : from, z = to >= s.hi ? to + 100 : to, keep = [];
    let hit = 0;
    house.walls.forEach(W => {
      const along = Math.abs(W.from[1 - k] - W.to[1 - k]) < 1, lo = Math.min(W.from[k], W.to[k]), hi = Math.max(W.from[k], W.to[k]), g = (W.from[1 - k] - s.line) * out;
      const c = Math.max(lo, a), d = Math.min(hi, z);
      if (!along || g < -20 || g > 340 || d - c < 100) { keep.push(W); return; }
      hit++;
      const cuts = [[lo, c, W.loadBearing], [c, d, true], [d, hi, W.loadBearing]].filter(x => x[1] - x[0] > 1);
      cuts.forEach(([m, n, lb], j) => { const f = W.from.slice(), t = W.to.slice(); f[k] = m; t[k] = n; keep.push({ ...W, id: cuts.length > 1 ? W.id + 'abc'[j] : W.id, from: f, to: t, loadBearing: !!lb }); });
    });
    if (!hit) err.push('找不到 ' + room.name + ' 的' + WALLS[w] + '墙');
    house.walls = keep;
  });
  house.openings.forEach(o => {
    const k = Math.abs(o.start[1] - o.end[1]) < 1 ? 0 : 1, mid = (o.start[k] + o.end[k]) / 2, c = o.start[1 - k];
    const W = house.walls.filter(q => Math.abs(q.from[1 - k] - q.to[1 - k]) < 1 && Math.min(q.from[k], q.to[k]) <= mid && Math.max(q.from[k], q.to[k]) >= mid).sort((m, n) => Math.abs(m.from[1 - k] - c) - Math.abs(n.from[1 - k] - c))[0];
    if (W) o.wallId = W.id;
  });
}

function simpleRules(data, mode, err, notices) {
  const rules = FE.createProductionRules(mode), m = data.measured || {}, pc = rules.procurement = { preset: 'safe', waste: {}, items: {}, custom: [] };
  const A = { inletMPa: ['入户水压', 0.05, 1], heatLoadWm2: ['每平方米热负荷', 10, 200], supplyC: ['供水温度', 25, 60], returnC: ['回水温度', 20, 55] };
  const B = { finishMm: ['地砖加粘结层', 8, 80], fillMm: ['地暖填充层', 50, 100], insulationMm: ['保温板厚', 20, 60] };
  rules.assumptions = {}; rules.buildUp = {};
  Object.keys(m).forEach(k => {
    const d = A[k] || B[k];
    if (!d) { err.push('measured 里不认识 “' + k + '”，可用：' + Object.keys({ ...A, ...B }).join('、')); return; }
    if (!isNum(m[k]) || m[k] < d[1] || m[k] > d[2]) { err.push('measured.' + k + '（' + d[0] + '）应在 ' + d[1] + '–' + d[2] + ' 之间'); return; }
    (A[k] ? rules.assumptions : rules.buildUp)[k] = m[k];
  });
  if (m.inletMPa == null) notices.push('没有实测水压，按 0.25MPa 算');
  if (typeof data.waste === 'string') { if (['safe', 'normal', 'tight'].includes(data.waste)) pc.preset = data.waste; else err.push('waste 写 safe、normal、tight，或写成 {"wire": 15}'); }
  else if (data.waste) Object.entries(data.waste).forEach(([k, v]) => { if (!WASTE.includes(k)) err.push('waste 里不认识 “' + k + '”，可用：' + WASTE.join('、')); else if (!isNum(v) || v < 0 || v > 100) err.push('waste.' + k + ' 应是 0–100 的百分数'); else pc.waste[k] = v; });
  Object.entries(data.prices || {}).forEach(([k, v]) => { if (PRICE[k.replace(/^(BV-[\d.]+)\.(N|PE|SL)$/, '$1')] == null) err.push('prices 里不认识 “' + k + '”，可用的名字见 采购清单.csv 的“编号”列'); else if (!isNum(v) || v < 0) err.push('prices.' + k + ' 应是数字'); else pc.items[k] = { price: v }; });
  if (err.length) throw new HouseError(err);
  return rules;
}

/* ------------------------------------------------------------------ 共用检查 */
function checkRooms(house, err) {
  const R = house.rooms.map(r => ({ r, b: box(r) }));
  for (let i = 0; i < R.length; i++) for (let j = i + 1; j < R.length; j++) {
    const a = R[i].b, b = R[j].b, w = Math.min(a.x1, b.x1) - Math.max(a.x, b.x), h = Math.min(a.y1, b.y1) - Math.max(a.y, b.y);
    if (w > 10 && h > 10 && isRect(R[i].r.polygon) && isRect(R[j].r.polygon)) err.push(R[i].r.name + ' 和 ' + R[j].r.name + ' 重叠了 ' + Math.round(w) + '×' + Math.round(h) + 'mm。房间写内墙净尺寸，中间要留出墙厚');
  }
  if (R.length < 2) return;
  const seen = new Set([0]), todo = [0];
  while (todo.length) {
    const a = R[todo.pop()].b;
    R.forEach((q, j) => {
      if (seen.has(j)) return;
      const b = q.b, gx = Math.max(a.x, b.x) - Math.min(a.x1, b.x1), gy = Math.max(a.y, b.y) - Math.min(a.y1, b.y1);
      if ((gx <= 320 && gy <= -400) || (gy <= 320 && gx <= -400)) { seen.add(j); todo.push(j); }
    });
  }
  R.forEach((q, j) => { if (!seen.has(j)) err.push(q.r.name + ' 和其他房间连不上。相邻房间之间的空隙就是墙厚，应在 100–300mm，请核对 x、y'); });
}
function checkDevices(house, heat, err, notices) {
  const has = k => house.points.some(p => p.kind === k), any = re => house.points.some(p => re.test(p.kind));
  if (any(/socket|switch|light/) && !has('panel')) err.push('没有强电箱。加一个 {"type":"panel_main"}，或保留 living 类型的房间并打开 autoPoints');
  if (has('weak_outlet') && !has('weak_box')) err.push('有网口但没有弱电箱，加一个 {"type":"weak_box"}');
  if (any(/_tap$/) && !has('water_main')) err.push('有用水点但没有入户总阀，加一个 {"type":"water_main"}');
  if (any(/^(mixed|hot)_tap$/) && !has('water_heater')) err.push('有热水点但没有热水器，加一个 {"type":"water_heater"}');
  house.points.filter(p => p.kind === 'light' && !house.points.some(s => s.kind === 'switch' && (s.controls || []).includes(p.id))).forEach(p => err.push('灯 ' + (p.purpose || p.label || p.id) + ' 没有开关控制'));
  if (!any(/_tap$/)) notices.push('一个用水点都没有，图纸里不会有给水');
  if (heat && !has('manifold')) err.push('有地暖但没有分集水器，加一个 {"type":"manifold"}');
}
