/* ============================================================================
 * Procurement — 按“真实买料”算量 (v3.1)
 *   实际用量 → 加损耗 → 应买 → 凑整根/整卷 → 余料 → 金额
 *   硬管(PPR)另做套裁：每段都要能从整根里锯出来，取“加损耗”和“套裁”两者中更多的
 *   地暖管每路必须一根到底，按整卷排列组合
 * 每一项的损耗率、单价、包装长度、已买数量、实付金额都能由用户改。
 * ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Procurement = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  function r2(v) { return Math.round((v + 1e-9) * 100) / 100; }
  function r1(v) { return Math.round((v + 1e-9) * 10) / 10; }
  var PRESETS = {
    safe:   { label: '稳妥', hint: '多备20%，适合第一次装修', waste: { PPR: 20, PVC: 20, wire: 20, weak: 20, heating: 10, board: 5, fitting: 10, box: 5 } },
    normal: { label: '标准', hint: '多备10%，师傅经验足', waste: { PPR: 10, PVC: 10, wire: 10, weak: 10, heating: 8, board: 5, fitting: 5, box: 3 } },
    tight:  { label: '精打细算', hint: '多备5%，附近随时能补货', waste: { PPR: 5, PVC: 5, wire: 5, weak: 5, heating: 5, board: 3, fitting: 0, box: 0 } }
  };
  var WASTE_LABEL = { PPR: '水管', PVC: '穿线管', wire: '电线', weak: '网线', heating: '地暖管', board: '保温板', fitting: '管件小件', box: '底盒' };
  /* 示例参考价，用户应替换成自己的报价 */
  var PRICE = {
    'PPR-20': 8.5, 'PPR-25': 12.5, 'PPR-32': 19.5, 'PPR-40': 30, 'PVC-16': 1.8, 'PVC-20': 2.3, 'PVC-25': 3.4, 'PVC-32': 4.8,
    'BV-1.5': 1.6, 'BV-2.5': 2.5, 'BV-4': 4.1, 'BV-6': 6.2, 'BVR-4': 4.5, 'CAT6': 2.6, 'PE-RT-20': 4.5, 'PE-RT-16': 3.8,
    'elbow-20': 2.2, 'elbow-25': 3.2, 'elbow-32': 5.5, 'tee-20': 3.2, 'tee-25': 4.6, 'tee-32': 7.8, 'elbow-40': 9.5, 'tee-40': 13.5, 'coupling-40': 7, 'coupling-20': 1.6, 'coupling-25': 2.4, 'coupling-32': 4, 'reducer': 3.6,
    'clip-water': 0.8, 'clip-conduit': 0.35, 'clip-heat': 0.08, 'pvc-coupling': 0.5, 'pvc-lock': 0.6, 'heat-sleeve': 3.5,
    'aux.box86': 3.5, 'aux.splashBox': 15, 'aux.femaleElbow': 12, 'aux.doubleFemale': 28, 'aux.angleValve': 22, 'aux.mainValve': 58, 'aux.foilShield': 1.5, 'aux.panelBox': 168, 'aux.mainBreaker': 98, 'aux.mcb': 26, 'aux.rcbo': 68, 'aux.weakBox': 135,
    'aux.switchPanel': 24, 'aux.socket5Panel': 22, 'aux.socket16Panel': 29, 'aux.rj45Panel': 35, 'aux.leb': 32, 'aux.manifoldSet': 680, 'aux.xpsPerM2': 32, 'aux.edgeStrip': 1.2, 'aux.laborHydroM2': 65, 'aux.laborHeatM2': 30
  };

  function config(rules) {
    var p = (rules && rules.procurement) || {}, preset = PRESETS[p.preset] ? p.preset : 'safe';
    return { preset: preset, waste: Object.assign({}, PRESETS[preset].waste, p.waste || {}), items: p.items || {}, custom: p.custom || [], loose: !!p.loose };
  }
  function firstFit(pieces, stick, kerf) {
    var bars = [];
    pieces.slice().sort(function (a, b) { return b - a; }).forEach(function (L) {
      while (L > stick) { bars.push({ left: 0, cuts: [stick] }); L -= stick; }
      if (L < 1) return;
      var b = bars.find(function (x) { return x.left >= L + kerf; });
      if (!b) { b = { left: stick, cuts: [] }; bars.push(b); }
      b.left = Math.max(0, b.left - L - kerf); b.cuts.push(L);
    });
    return bars;
  }
  /* 地暖：选一组卷长（100/200/300m），每路整根不接头，总长 ≥ 用量×(1+损耗)，买得最少 */
  function packRolls(loops, options, minTotal) {
    var list = loops.slice().sort(function (a, b) { return b.length - a.length; }), best = null, max = Math.max.apply(null, options), total = list.reduce(function (s, l) { return s + l.length; }, 0), cap = Math.ceil(minTotal / max) + 2;
    function test(rolls) {
      var R = rolls.map(function (x) { return { stock: x, left: x, cuts: [] }; }).sort(function (a, b) { return a.stock - b.stock; });
      for (var i = 0; i < list.length; i++) { var fit = R.filter(function (r) { return r.left >= list[i].length; }).sort(function (a, b) { return a.left - b.left; })[0]; if (!fit) return null; fit.left -= list[i].length; fit.cuts.push(list[i]); }
      return R;
    }
    (function rec(i, cur, sum) {
      if (best && sum >= best.sum) return;
      if (sum >= minTotal && sum >= total) { var R = test(cur); if (R) { best = { sum: sum, rolls: R }; return; } }
      if (i >= options.length || cur.length > cap + 2) return;
      rec(i, cur.concat(options[i]), sum + options[i]); rec(i + 1, cur, sum);
    })(0, [], 0);
    return best || { sum: 0, rolls: [] };
  }

  /* counts: { box86, splash, switch, dual, socket5, socket16, rj45, mixed, single, heater, main, weakBox, rcbo, mcb, panelBox, mainBreaker, manifolds, manifoldNote, heatedArea, perimeterM, leb, foil, grossArea, labor, craft } */
  function build(plan, rules, counts) {
    var C = config(rules), prices = (rules && rules.prices) || {}, stock = (rules && rules.stock) || {}, rows = [], N = counts || {};
    var stick = function (k, d) { return (stock[k] && stock[k].stickMm) || d; };
    function price(key) {
      var o = C.items[key]; if (o && o.price != null && isFinite(o.price)) return Number(o.price);
      var e = prices[key]; if (e) { if (isFinite(e.perM)) return e.perM; if (isFinite(e.each)) return e.each; }
      return PRICE[key] != null ? PRICE[key] : 0;
    }
    function add(o) {
      var u = C.items[o.key] || {}, w = u.waste != null && isFinite(u.waste) ? Number(u.waste) : (o.cls ? C.waste[o.cls] : 0);
      var need = o.need, should = need * (1 + w / 100), size = u.pack > 0 ? Number(u.pack) : (o.pack || 1), packs;
      if (o.unit !== '米' && o.unit !== '㎡') should = Math.ceil(should - 1e-6);
      if (o.loose && C.loose) size = 1;
      packs = Math.ceil(should / size - 1e-6);
      if (o.minPacks && !(u.pack > 0) && size === o.pack) packs = Math.max(packs, o.minPacks);
      var buy = o.fixedBuy && !(u.pack > 0) ? o.fixedBuy : packs * size, pr = price(o.key);
      rows.push({ key: o.key, group: o.group, name: o.name, spec: o.spec || '', unit: o.unit, cls: o.cls || '', need: r2(need), wastePct: w, wasteQty: r2(should - need), shouldBuy: r2(should), packSize: size, packUnit: o.fixedBuy ? '' : (o.loose && C.loose ? '' : o.packUnit || ''), packs: o.fixedBuy ? null : packs, packText: o.fixedBuy ? o.packText : size > 1 ? packs + ' ' + (o.packUnit || '包') + '×' + size + o.unit : r1(buy) + ' ' + o.unit,
        buy: r2(buy), left: r2(buy - need), price: pr, amount: r2(buy * pr), bought: u.bought != null ? Number(u.bought) : null, paid: u.paid != null ? Number(u.paid) : null, note: o.note || '', cuts: o.cuts || null });
    }

    var bySpec = {};
    plan.segments.forEach(function (s) { var b = bySpec[s.spec] = bySpec[s.spec] || { len: 0, runs: [], system: s.system, horiz: 0 }; b.len += s.length; if (/^PPR/.test(s.spec)) { b.runs.push(s.length); if (s.role === 'run') b.horiz += s.length; } });

    /* 穿线管 */
    Object.keys(bySpec).filter(function (k) { return /^PVC/.test(k); }).sort().forEach(function (k) {
      add({ key: k, group: 'wire', cls: 'PVC', name: '阻燃PVC穿线管', spec: 'Φ' + k.slice(4), unit: '米', need: bySpec[k].len / 1000, pack: stick('PVC', 3000) / 1000, packUnit: '根', note: '转弯用弹簧冷弯，不买弯头' });
    });
    /* 电线：分规格、分颜色 */
    var CORE = { L: ['火线', '红'], N: ['零线', '蓝'], PE: ['地线', '黄绿'], SL: ['灯控线', '白'], DATA: ['网线', ''] }, wires = {}, legs = 0, couplers = 0;
    plan.circuits.forEach(function (c) {
      if (!c.wire) return;
      Object.keys(c.wire).forEach(function (n) { var k = c.wireSpec + '|' + n; wires[k] = (wires[k] || 0) + c.wire[n].net + c.wire[n].reserve; });
      c.legs.forEach(function (l) { legs++; couplers += Math.max(0, Math.ceil(l.length / 3000) - 1); });
    });
    ['BV-1.5', 'BV-2.5', 'BV-4', 'BV-6', 'BV-10', 'CAT6', 'CAT5E'].forEach(function (w) { ['L', 'N', 'PE', 'SL', 'DATA'].forEach(function (n) {
      var v = wires[w + '|' + n]; if (!v) return;
      if (n === 'DATA') add({ key: w, group: 'wire', cls: 'weak', name: '网线', spec: w, unit: '米', need: v / 1000, pack: ((stock.weakCable || {}).rollMm || 305000) / 1000, packUnit: '箱', loose: true, note: '每个网口一根线直达弱电箱' });
      else add({ key: w + (n === 'L' ? '' : '.' + n), group: 'wire', cls: 'wire', name: CORE[n][0] + '（' + CORE[n][1] + '）', spec: w.replace('BV-', 'BV ') + 'mm²', unit: '米', need: v / 1000, pack: ((stock.wire || {}).rollMm || 100000) / 1000, packUnit: '卷', loose: true, note: '含每个底盒、电箱里预留的线头' });
    }); });
    rows.forEach(function (r) { var m = /^(BV-[\d.]+)\.(N|PE|SL)$/.exec(r.key); if (m && !(C.items[r.key] && C.items[r.key].price != null)) { r.price = price(m[1]); r.amount = r2(r.buy * r.price); } });
    if (legs) {
      add({ key: 'pvc-lock', group: 'wire', cls: 'fitting', name: '杯梳/锁扣（管接底盒）', unit: '个', need: legs * 2 });
      if (couplers) add({ key: 'pvc-coupling', group: 'wire', cls: 'fitting', name: 'PVC直接（接长用）', unit: '个', need: couplers });
      var pv = Object.keys(bySpec).filter(function (k) { return /^PVC/.test(k); }).reduce(function (s, k) { return s + bySpec[k].len; }, 0);
      add({ key: 'clip-conduit', group: 'wire', cls: 'fitting', name: '线管卡', unit: '个', need: Math.ceil(pv / 1000), pack: 50, packUnit: '包', note: '约每米一个' });
    }

    /* 水管 */
    var clips = 0, SP = { 20: 450, 25: 525, 32: 600, 40: 700 };
    Object.keys(bySpec).filter(function (k) { return /^PPR/.test(k); }).sort().forEach(function (k) {
      var st = stick('PPR', 4000), bars = firstFit(bySpec[k].runs, st, 5), d = k.slice(4); clips += Math.ceil(bySpec[k].horiz / (SP[d] || 600));
      add({ key: k, group: 'water', cls: 'PPR', name: 'PPR热水管（冷热通用）', spec: 'De' + d + ' S3.2', unit: '米', need: bySpec[k].len / 1000, pack: st / 1000, packUnit: '根', minPacks: bars.length, note: '共锯 ' + bySpec[k].runs.length + ' 段，套裁至少 ' + bars.length + ' 根', cuts: bars.map(function (b) { return b.cuts.map(Math.round); }) });
    });
    var ft = {}; (plan.fittings || []).forEach(function (f) { var d = (/PPR-(\d+)/.exec(f.spec) || [0, '20'])[1], k = f.type === 'reducer' ? 'reducer' : f.type + '-' + d; ft[k] = (ft[k] || 0) + 1; });
    var FN = { elbow: '90°弯头', tee: '三通', coupling: '直接', reducer: '大小头' };
    Object.keys(ft).sort().forEach(function (k) { var a = k.split('-'); add({ key: k, group: 'water', cls: 'fitting', name: 'PPR ' + FN[a[0]], spec: a[1] ? 'De' + a[1] : '', unit: '个', need: ft[k] }); });
    if (clips) add({ key: 'clip-water', group: 'water', cls: 'fitting', name: '水管管卡', unit: '个', need: clips, note: '水平管约每0.45–0.6m一个，热水管取密的' });
    function one(key, group, name, qty, unit, cls, note) { if (qty > 0) add({ key: key, group: group, name: name, unit: unit, need: qty, cls: cls, note: note }); }
    one('aux.doubleFemale', 'water', '连体内丝弯头（中心距150）', (N.mixed || 0) + (N.heater ? 1 : 0), '副', '', '花洒、台盆、水槽、热水器');
    one('aux.femaleElbow', 'water', '内丝弯头', N.single, '个', '', '马桶、洗衣机');
    one('aux.angleValve', 'water', '三角阀', N.angle, '个');
    one('aux.mainValve', 'water', '入户总球阀+活接', N.main, '套');

    /* 电气成品 */
    one('aux.box86', 'elec', '86型底盒', N.box86, '个', 'box', '封墙前会压坏几个，多备一点');
    one('aux.splashBox', 'elec', '防溅盒', N.splash, '个');
    one('aux.panelBox', 'elec', N.panelBoxName || '强电箱', N.panelBox, '台');
    one('aux.mainBreaker', 'elec', N.mainName || '总开关', N.panelBox, '套');
    one('aux.rcbo', 'elec', '1P+N 带30mA漏保空开', N.rcbo, '个', '', N.rcboNote);
    one('aux.mcb', 'elec', '1P+N 空开', N.mcb, '个');
    one('aux.leb', 'elec', '等电位端子箱 LEB', N.leb, '个', '', '每个带淋浴的卫生间一个');
    if (N.leb) add({ key: 'BVR-4', group: 'elec', cls: 'wire', name: '等电位连接线（黄绿）', spec: 'BVR 4mm²', unit: '米', need: N.leb * 6 });
    one('aux.weakBox', 'elec', '弱电箱', N.weakBox, '台');
    one('aux.switchPanel', 'elec', '开关面板' + (N.dual ? '（其中双控 ' + N.dual + ' 个）' : ''), N.switch, '个');
    one('aux.socket5Panel', 'elec', '五孔插座面板', N.socket5, '个');
    one('aux.socket16Panel', 'elec', '16A三孔插座面板', N.socket16, '个');
    one('aux.rj45Panel', 'elec', '网口面板', N.rj45, '个');
    one('aux.foilShield', 'elec', '强弱电交叉铝箔', N.foil, '处');

    /* 地暖 */
    var loops = plan.heatingLoops || [];
    if (loops.length) {
      var hs = loops[0].spec, need = loops.reduce(function (s, l) { return s + l.length; }, 0), wh = C.items[hs] && C.items[hs].waste != null ? Number(C.items[hs].waste) : C.waste.heating;
      var pk = packRolls(loops, ((stock.heating || {}).rollOptionsMm || [100000, 200000, 300000]).slice().sort(function (a, b) { return b - a; }), need * (1 + wh / 100)), cnt = {};
      pk.rolls.forEach(function (r) { cnt[r.stock] = (cnt[r.stock] || 0) + 1; });
      add({ key: hs, group: 'heat', cls: 'heating', name: '地暖管 PE-RT（阻氧）', spec: 'De' + hs.split('-').pop() + '×2.0', unit: '米', need: need / 1000, fixedBuy: pk.sum / 1000, packText: Object.keys(cnt).sort(function (a, b) { return b - a; }).map(function (k) { return cnt[k] + ' 卷×' + k / 1000 + '米'; }).join(' + '), pack: 100, packUnit: '卷', note: '每路一根到底不接头，按卷分配见下料表', cuts: pk.rolls.map(function (r) { return { stockM: r.stock / 1000, leftM: r1(r.left / 1000), loops: r.cuts.map(function (l) { return { id: l.id, name: l.roomName, m: r1(l.length / 1000) }; }) }; }) });
      one('aux.manifoldSet', 'heat', '分集水器（带流量调节）+箱体', N.manifolds, '套', '', N.manifoldNote);
      add({ key: 'aux.xpsPerM2', group: 'heat', cls: 'board', name: '挤塑保温板+反射膜+钢丝网', unit: '㎡', need: N.heatedArea || 0, pack: 0.72, packUnit: '块' });
      add({ key: 'aux.edgeStrip', group: 'heat', cls: 'board', name: '边界保温条', unit: '米', need: N.perimeterM || 0, pack: 50, packUnit: '卷' });
      add({ key: 'clip-heat', group: 'heat', cls: 'fitting', name: '地暖卡钉', unit: '个', need: Math.ceil(need / 500), pack: 500, packUnit: '包', note: '直管约每0.5m一个' });
      add({ key: 'heat-sleeve', group: 'heat', cls: 'fitting', name: '穿墙/出地面套管', unit: '米', need: loops.length * 1.2 });
    }
    (C.custom || []).forEach(function (c, i) { add({ key: 'custom-' + (c.id || i), group: 'custom', name: c.name || '自己加的项目', spec: c.spec || '', unit: c.unit || '个', need: Number(c.need) || 0, pack: Number(c.pack) || 1, packUnit: '份', custom: true }); var r = rows[rows.length - 1], w = Number(c.waste) || 0, sh = r.need * (1 + w / 100); r.wastePct = w; r.shouldBuy = r2(sh); r.wasteQty = r2(sh - r.need); r.packs = Math.ceil(sh / r.packSize - 1e-6); r.buy = r2(r.packs * r.packSize); r.left = r2(r.buy - r.need); r.packText = r.packSize > 1 ? r.packs + ' 份×' + r.packSize + r.unit : r.buy + ' ' + r.unit; r.price = Number(c.price) || 0; r.amount = r2(r.buy * r.price); r.customIndex = i; });
    if (N.labor) {
      one('aux.laborHydroM2', 'labor', '水电人工（开槽、布管、穿线、装面板）', r1(N.grossArea * (N.craft === 'all-ceiling' ? 1.12 : 1)), '㎡', '', '按建筑面积');
      if (loops.length) one('aux.laborHeatM2', 'labor', '地暖人工（铺板、盘管、打压）', N.heatedArea, '㎡', '', '不含回填找平');
    }
    var T = { wire: '电线与穿线管', water: '水管与管件', elec: '箱体、底盒与面板', heat: '地暖', custom: '自己加的', labor: '人工' };
    var groups = Object.keys(T).map(function (g) { var it = rows.filter(function (r) { return r.group === g; }); return { id: g, title: T[g], items: it, subtotal: r2(it.reduce(function (s, r) { return s + r.amount; }, 0)) }; }).filter(function (g) { return g.items.length; });
    var mat = groups.filter(function (g) { return g.id !== 'labor'; }).reduce(function (s, g) { return s + g.subtotal; }, 0), lab = groups.filter(function (g) { return g.id === 'labor'; }).reduce(function (s, g) { return s + g.subtotal; }, 0);
    var netCost = rows.filter(function (r) { return r.group !== 'labor'; }).reduce(function (s, r) { return s + r.need * r.price; }, 0), paidRows = rows.filter(function (r) { return r.paid != null && isFinite(r.paid); });
    return { config: C, rows: rows, groups: groups, materialTotal: r2(mat), laborTotal: r2(lab), grandTotal: r2(mat + lab), spareCost: r2(mat - netCost), paidTotal: r2(paidRows.reduce(function (s, r) { return s + r.paid; }, 0)), paidBudget: r2(paidRows.reduce(function (s, r) { return s + r.amount; }, 0)), paidCount: paidRows.length };
  }
  return { build: build, config: config, PRESETS: PRESETS, WASTE_LABEL: WASTE_LABEL, PRICE: PRICE, firstFit: firstFit, packRolls: packRolls };
});
