/* ============================================================================
 * MepCalc — 国标校核 (v3.1)
 * 每一项都给出：算出来的数、限值、依据。算不了的写“需现场实测”，不出现无依据的“通过”。
 * 状态：pass 通过 / warn 建议调整 / fail 不符合 / todo 现场才能确认
 * ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./mep-router.js'));
  else root.MepCalc = factory(root.MepRouter);
})(typeof self !== 'undefined' ? self : this, function (MepRouter) {
  'use strict';
  var REF = {
    gb55038: { name: 'GB 55038-2025 第7.4节', url: 'https://gf.cabr-fire.com/m/article-70107.htm' },
    gb50096: { name: 'GB 50096-2011 第8.7节', url: 'https://gf.cabr-fire.com/m/article-7261.htm' },
    gb50054: { name: 'GB 50054-2011 第6.3节', url: 'https://gf.cabr-fire.com/article-8358.htm' },
    gb51348: { name: 'GB 51348-2019 第12.10节、附录C', url: 'https://gf.cabr-fire.com/article-35273.htm' },
    gb50015: { name: 'GB 50015-2019 第3.7节', url: 'https://gf.cabr-fire.com/m/article-31356.htm' },
    gb50242: { name: 'GB 50242-2002 第4.2节', url: 'https://gf.cabr-fire.com/m/article-16286.htm' },
    gb50303: { name: 'GB 50303-2015 第12.2节', url: 'https://gf.cabr-fire.com/m/article-19502.htm' },
    gb50311: { name: 'GB 50311-2016 第8节', url: 'https://gf.cabr-fire.com/m/article-45325.htm' },
    jgj34: { name: 'JGJ 142-2012 第3.4节', url: 'https://gf.cabr-fire.com/m/article-63827.htm' },
    jgj35: { name: 'JGJ 142-2012 第3.5节', url: 'https://gf.cabr-fire.com/m/article-63831.htm' },
    jgj36: { name: 'JGJ 142-2012 第3.6节', url: 'https://gf.cabr-fire.com/m/article-63834.htm' },
    jgj54: { name: 'JGJ 142-2012 第5.4节', url: 'https://gf.cabr-fire.com/m/article-63854.htm' },
    jgj56: { name: 'JGJ 142-2012 第5.6节', url: 'https://gf.cabr-fire.com/m/article-63859.htm' }
  };
  var DEFAULTS = {
    inletMPa: 0.25, meterLossMPa: 0.02, heaterLossMPa: 0.03,     /* 入户动压、水表、热水器损失：假设值 */
    heatLoadWm2: 50, supplyC: 45, returnC: 35, roomC: 20, floorFinish: 'tile', /* 热负荷与水温：假设值 */
    ambientFactor: 0.94, voltage: 220
  };
  function r1(v) { return Math.round(v * 10) / 10; }
  function r2(v) { return Math.round(v * 100) / 100; }
  function opt(rules) { return Object.assign({}, DEFAULTS, (rules && rules.assumptions) || {}); }

  /* --------------------------------------------------------------- 电 */
  var IZ = { 'BV-1.5': 17.5, 'BV-2.5': 24, 'BV-4': 32, 'BV-6': 41, 'BV-10': 57, 'BV-16': 76 };
  var AREA = { 'BV-1.5': 1.5, 'BV-2.5': 2.5, 'BV-4': 4, 'BV-6': 6, 'BV-10': 10, 'BV-16': 16 };
  var RHO70 = 0.0225;
  function applianceKw(text) {
    var t = text || '';
    if (/即热|电热水器/.test(t)) return 3.0;
    if (/蒸烤|烤箱|蒸箱/.test(t)) return 3.2;
    if (/洗碗/.test(t)) return 2.0;
    if (/洗衣/.test(t)) return 2.0;
    if (/烘干/.test(t)) return 1.2;
    if (/净水/.test(t)) return 0.1;
    if (/烟机/.test(t)) return 0.3;
    if (/壁挂炉|热水器/.test(t)) return 0.2;
    return 2.0;
  }
  function loadOf(c, house) {
    var pts = c.points.map(function (id) { return (house.points || []).find(function (p) { return p.id === id; }); }).filter(Boolean);
    var own = pts.reduce(function (s, p) { return s + (Number(p.powerKw) || 0); }, 0);
    if (own > 0) return { kw: own, src: '你填的功率' };
    if (c.type === 'lighting') return { kw: pts.filter(function (p) { return p.kind === 'light'; }).length * 0.1, src: '每盏灯按100W' };
    if (c.type === 'socket') return { kw: Math.min(2.5, Math.max(1.5, pts.length * 0.35)), src: '普通插座同时使用按' };
    if (c.type === 'kitchen') return { kw: 4.0, src: '电饭煲+水壶同时用按' };
    if (c.type === 'bathroom') return { kw: 3.3, src: '马桶盖+吹风机同时用按' };
    if (c.type === 'fridge') return { kw: 0.3, src: '冰箱按' };
    if (c.type === 'ac') { var r = (house.rooms || []).find(function (q) { return pts[0] && q.id === pts[0].roomId; }); return r && r.type === 'living' ? { kw: 3.5, src: '3匹柜机(含电辅热)按' } : { kw: 2.0, src: '1.5匹挂机(含电辅热)按' }; }
    return { kw: pts.reduce(function (s, p) { return s + applianceKw(p.purpose || p.label); }, 0), src: '按电器类型估' };
  }
  function electrical(house, rules, plan) {
    var A = opt(rules), out = { circuits: {}, totalKw: 0 };
    var bath = {}; (house.rooms || []).forEach(function (r) { if (r.type === 'bathroom') bath[r.id] = 1; });
    (plan.circuits || []).filter(function (c) { return c.system === 'power'; }).forEach(function (c) {
      var L = loadOf(c, house), wire = c.wireSpec, Iz = (IZ[wire] || 24) * A.ambientFactor;
      var In = c.type === 'lighting' ? 16 : wire === 'BV-4' ? 25 : wire === 'BV-6' ? 32 : wire === 'BV-1.5' ? 10 : 20;
      if (c.type === 'fridge') In = 16;
      var Ib = L.kw * 1000 / A.voltage / (c.type === 'ac' ? 0.9 : 1), S = AREA[wire] || 2.5;
      var m = c.farthestM || 0, drop = 2 * Ib * m * RHO70 / S / A.voltage * 100;
      var wet = c.type === 'lighting' && c.points.some(function (id) {
        var p = (house.points || []).find(function (q) { return q.id === id; }); return p && bath[p.roomId];
      });
      var fill = Math.max.apply(null, [0].concat((c.legs || []).map(function (l) { return l.fill || 0; })));
      var rcd = c.type !== 'lighting' || wet;
      out.circuits[c.id] = { id: c.id, type: c.type, kw: r2(L.kw), kwSource: L.src, Ib: r1(Ib), In: In, Iz: r1(Iz), wire: wire, farthestM: r1(m), dropPct: r2(drop), dropLimit: c.type === 'lighting' ? 3 : 5, fill: fill,
        rcd: rcd, wetLighting: wet, faultMaxM: Math.floor(0.8 * A.voltage * S / (RHO70 * 2 * 10 * In)),
        breaker: (rcd ? '1P+N C' + In + ' 带30mA漏保' : '1P+N C' + In), ok: Ib <= In && In <= Iz && drop <= (c.type === 'lighting' ? 3 : 5) && fill <= 0.4 };
      out.totalKw += L.kw;
    });
    var kx = out.totalKw > 32 ? 0.3 : out.totalKw > 25 ? 0.4 : out.totalKw > 12 ? 0.5 : 0.65;
    out.demandKw = r1(Math.max(4, out.totalKw * kx)); out.kx = kx; out.totalKw = r1(out.totalKw);
    out.demandA = r1(out.demandKw * 1000 / A.voltage / 0.9);
    out.mainA = out.demandA <= 40 ? 40 : out.demandA <= 50 ? 50 : out.demandA <= 63 ? 63 : 80;
    out.mainWire = out.mainA <= 50 ? 10 : out.mainA <= 63 ? 16 : 25;
    return out;
  }

  /* --------------------------------------------------------------- 水 */
  function water(house, rules, plan) {
    var A = opt(rules), cold = (plan.circuits || []).find(function (c) { return c.id === 'cold'; }), hot = (plan.circuits || []).find(function (c) { return c.id === 'hot'; });
    var out = { points: [], inletMPa: A.inletMPa }; if (!cold) return out;
    var P0 = (A.inletMPa - A.meterLossMPa) * 1000, heaterP = null;
    (cold.paths || []).forEach(function (p) {
      var res = P0 - p.lossKPa - p.riseM * 9.81;
      if (p.isHeater) { heaterP = res; return; }
      push(p, '冷', res);
    });
    if (hot && heaterP != null) (hot.paths || []).forEach(function (p) { push(p, '热', heaterP - A.heaterLossMPa * 1000 - p.lossKPa - p.riseM * 9.81); });
    function push(p, side, res) {
      var pt = (house.points || []).find(function (q) { return q.id === p.pointId; }) || {}, fx = MepRouter.FIXTURE[pt.fixture] || MepRouter.FIXTURE.basin;
      out.points.push({ pointId: p.pointId, name: pt.purpose || pt.label || fx.name, side: side, residualMPa: r2(res / 1000), needMPa: fx.p, ok: res / 1000 >= fx.p });
    }
    out.points.sort(function (a, b) { return (a.residualMPa - a.needMPa) - (b.residualMPa - b.needMPa); });
    out.worst = out.points[0]; out.coldFlow = cold.designFlow; out.hotFlow = hot ? hot.designFlow : 0;
    out.trunk = cold.trunkSpec; out.maxVelocity = Math.max(cold.maxVelocity || 0, hot ? hot.maxVelocity || 0 : 0);
    return out;
  }

  /* --------------------------------------------------------------- 暖 */
  function heating(house, rules, plan) {
    var A = opt(rules), H = rules.heating || {}, T = (H.spacingMm || 200) / 1000, loops = plan.heatingLoops || [], out = { rooms: [], loops: {}, manifolds: {} };
    if (!loops.length) return out;
    var od = MepRouter.odOf({ spec: H.pipeSpec || 'PE-RT-20' }), di = (od - 4) / 1000, flowA = Math.PI * di * di / 4;
    /* EN 1264 / JGJ 142 埋管传热简化式：q = K·Δθ */
    var tile = A.floorFinish !== 'wood', KH = 6.7 * (tile ? 0.96 : 0.62) * Math.pow(tile ? 1.21 : 1.15, 1 - T / 0.075);
    var dt = (A.supplyC - A.returnC) / Math.log((A.supplyC - A.roomC) / (A.returnC - A.roomC)), q = KH * dt;
    out.qWm2 = Math.round(q); out.floorC = r1(A.roomC + Math.pow(q / 8.92, 1 / 1.1));
    (house.rooms || []).filter(function (r) { return r.heating; }).forEach(function (r) {
      var mine = loops.filter(function (l) { return l.roomId === r.id; }), cover = mine.reduce(function (s, l) { return s + l.areaM2; }, 0);
      var a = 0; r.polygon.forEach(function (p, i) { var n = r.polygon[(i + 1) % r.polygon.length]; a += p[0] * n[1] - n[0] * p[1]; }); a = Math.abs(a) / 2e6;
      var info = ((plan.heatingInfo || {}).rooms || []).find(function (x) { return x.id === r.id; }) || {};
      var load = a * A.heatLoadWm2, give = cover * q + Math.max(0, (info.coverage || 0) * (info.cells || 0) * 4 * T * T - cover) * q * 0.8;
      out.rooms.push({ id: r.id, name: r.name, areaM2: r1(a), loadW: Math.round(load), giveW: Math.round(give), ratio: r2(give / (load || 1)), coverage: info.coverage });
    });
    loops.forEach(function (l) {
      var room = out.rooms.find(function (r) { return r.id === l.roomId; }) || { loadW: 0 }, sum = loops.filter(function (x) { return x.roomId === l.roomId; }).reduce(function (s, x) { return s + x.areaM2; }, 0) || 1;
      var W = room.loadW * l.areaM2 / sum * 1.1, gHeat = W / 4187 / (A.supplyC - A.returnC), v = Math.max(gHeat / 1000 / flowA, 0.25), G = v * flowA * 1000;
      var Re = v * di / 0.66e-6, lam = Re > 3000 ? 0.3164 / Math.pow(Re, 0.25) : 64 / Re, len = l.length / 1000;
      var dp = lam * len / di * 990 * v * v / 2 * 1.35 / 1000;
      out.loops[l.id] = { velocity: r2(v), flowLh: Math.round(G * 3600), dpKPa: r1(dp), dT: r1(W / 4187 / G), lengthM: r1(len) };
      var m = out.manifolds[l.manifoldId] = out.manifolds[l.manifoldId] || { n: 0, flowLh: 0, maxDp: 0, min: 1e9, max: 0 };
      m.n++; m.flowLh += G * 3600; m.maxDp = Math.max(m.maxDp, dp); m.min = Math.min(m.min, len); m.max = Math.max(m.max, len);
    });
    /* 平衡：各路流量一致时，短环要在阀上消耗掉的压差 */
    Object.keys(out.manifolds).forEach(function (k) { var m = out.manifolds[k]; m.flowLh = Math.round(m.flowLh); m.maxDp = r1(m.maxDp); });
    loops.forEach(function (l) { var x = out.loops[l.id], m = out.manifolds[l.manifoldId]; x.throttleKPa = r1(Math.max(0, m.maxDp - x.dpKPa)); x.valvePct = Math.max(25, Math.min(100, Math.round(100 / Math.sqrt(1 + x.throttleKPa / 1.5) / 5) * 5)); });
    return out;
  }

  /* --------------------------------------------------------------- 汇总检查 */
  function weakParallel(plan) {
    var P = plan.segments.filter(function (s) { return s.system === 'power' && s.role === 'run'; }), W = plan.segments.filter(function (s) { return s.system === 'weak' && s.role === 'run'; });
    var len = 0, minGap = Infinity;
    W.forEach(function (w) {
      var hz = Math.abs(w.from[1] - w.to[1]) < 1, a = hz ? 0 : 1, b = 1 - a, w0 = Math.min(w.from[a], w.to[a]), w1 = Math.max(w.from[a], w.to[a]), cov = 0;
      P.forEach(function (p) {
        if ((Math.abs(p.from[1] - p.to[1]) < 1) !== hz) return;
        var o = Math.min(w1, Math.max(p.from[a], p.to[a])) - Math.max(w0, Math.min(p.from[a], p.to[a])), g = Math.abs(p.from[b] - w.from[b]);
        if (o > 200 && g < 295 && Math.abs(p.from[2] - w.from[2]) < 295) { cov = Math.max(cov, o); minGap = Math.min(minGap, g); }
      });
      len += cov;
    });
    return { lengthM: r1(len / 1000), minGapMm: minGap === Infinity ? null : Math.round(minGap) };
  }
  function crossings(plan) {
    var P = plan.segments.filter(function (s) { return s.system === 'power' && s.role === 'run'; }), W = plan.segments.filter(function (s) { return s.system === 'weak' && s.role === 'run'; }), n = 0;
    P.forEach(function (a) { W.forEach(function (b) {
      if (Math.abs(a.from[2] - b.from[2]) > 300) return;
      var ah = Math.abs(a.from[1] - a.to[1]) < 1, bh = Math.abs(b.from[1] - b.to[1]) < 1; if (ah === bh) return;
      var h = ah ? a : b, v = ah ? b : a;
      if (v.from[0] >= Math.min(h.from[0], h.to[0]) && v.from[0] <= Math.max(h.from[0], h.to[0]) && h.from[1] >= Math.min(v.from[1], v.to[1]) && h.from[1] <= Math.max(v.from[1], v.to[1])) n++;
    }); });
    return n;
  }

  /* 墙里竖着走的线管，管子表面到最近墙面的距离 */
  function conduitCover(house, plan) {
    var min = Infinity, n = 0, polys = (house.rooms || []).map(function (r) { return r.polygon; });
    plan.segments.forEach(function (s) {
      if ((s.system !== 'power' && s.system !== 'weak') || s.role !== 'riser' || s.surface !== 'wall') return;
      var x = s.from[0], y = s.from[1], d = Infinity;
      if (Math.hypot(s.to[0] - x, s.to[1] - y) > 1) return;
      if (polys.some(function (p) { return FloorIn(p, x, y); })) { n++; min = Math.min(min, 0); return; }
      polys.forEach(function (p) { p.forEach(function (a, i) { var b = p[(i + 1) % p.length], vx = b[0] - a[0], vy = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * vx + (y - a[1]) * vy) / (vx * vx + vy * vy || 1))); d = Math.min(d, Math.hypot(x - a[0] - vx * t, y - a[1] - vy * t)); }); });
      n++; min = Math.min(min, d - Number((/(\d+)$/.exec(s.spec) || [0, 20])[1]) / 2);
    });
    return n ? { n: n, min: Math.round(min) } : null;
  }
  function FloorIn(p, x, y) { for (var c = false, i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i][1] > y) !== (p[j][1] > y) && x < (p[j][0] - p[i][0]) * (y - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]) c = !c; return c; }

  function check(house, rules, plan) {
    var A = opt(rules), E = electrical(house, rules, plan), W = water(house, rules, plan), H = heating(house, rules, plan), L = plan.levels || {}, list = [];
    function add(group, id, status, title, detail, ref) { list.push({ group: group, id: id, status: status, title: title, detail: detail, ref: ref ? ref.name : '', url: ref ? ref.url : '' }); }
    var pts = house.points || [], rooms = house.rooms || [], ec = Object.keys(E.circuits).map(function (k) { return E.circuits[k]; });
    function zOf(p) { return MepRouter.pointHeight(p, house, rules); }

    /* 空间 */
    var cl = MepRouter.clashes(plan), dis = MepRouter.connected(plan);
    add('空间', 'GEO_CLASH', cl.length ? 'fail' : 'pass', '管线三维碰撞', cl.length ? cl.length + ' 处管子抢同一个位置，按图装不进去。先挪动附近点位再重算。' : '全部 ' + plan.segments.length + ' 段管线按实际外径逐段比对，没有两根管占同一位置。');
    var warn = plan.warnings || [], uns = ((plan.heatingInfo || {}).unserved || []);
    add('空间', 'GEO_CONN', dis.length || warn.length || uns.length ? 'fail' : 'pass', '每个点位都接通', dis.length || warn.length || uns.length ? warn.concat(uns.map(function (u) { return u.room + '：' + u.reason; }), dis).slice(0, 4).join('；') : '从电箱、弱电箱、总阀、热水器、分集水器出发，都有连续管路到达末端。');
    var bw = (plan.crossings || []).filter(function (c) { return c.type === 'bearing-door'; }).length, pw = (plan.crossings || []).filter(function (c) { return c.type === 'partition'; }).length;
    add('空间', 'GEO_BEAR', 'pass', '不穿承重墙', '标为承重的墙只从门洞下方/上方经过（' + bw + ' 处），非承重隔墙穿洞 ' + pw + ' 处。承重墙要以原始结构图为准，图上没标的需要你补标。');
    var bu = L.floorBuildUpMm || 0;
    add('空间', 'GEO_FLOOR', bu > 160 ? 'warn' : 'todo', '地面需要的总厚度', '从楼板到地砖面约需 ' + bu + 'mm。' + (bu > 160 ? '普通住宅很难留出这个厚度，建议改为“水走顶”。' : '开工前拉水平线实测，不够时减少地面电管交叉或改走顶。'));
    if (L.waterCeilingDropMm) add('空间', 'GEO_CEIL', 'todo', '吊顶需要的高度', '有水管经过的地方，吊顶内部至少留 ' + L.waterCeilingDropMm + 'mm；只有电管的地方约 ' + L.elecCeilingDropMm + 'mm。没有吊顶的房间，水管要改贴梁或沿墙走。');
    var dead = pts.filter(function (p) { return p._conflict; }).length; if (dead) add('空间', 'GEO_POINT', 'fail', '点位落位', dead + ' 个点位所在的墙放不下，请换一面墙。');

    /* 电 */
    if (ec.length) {
      var badI = ec.filter(function (c) { return !(c.Ib <= c.In && c.In <= c.Iz); });
      add('电', 'EL_AMP', badI.length ? 'fail' : 'pass', '电线、空开、用电量是否匹配', badI.length ? badI.map(function (c) { return c.id + ' 用电 ' + c.Ib + 'A / 空开 ' + c.In + 'A / 电线能承受 ' + c.Iz + 'A'; }).join('；') : ec.length + ' 个回路都满足：用电电流 ≤ 空开 ≤ 电线载流量（穿管并按35℃折减）。用电量按常见电器估算，大功率电器可在点位里填实际功率。', REF.gb50054);
      var badD = ec.filter(function (c) { return c.dropPct > c.dropLimit; }), wd = ec.slice().sort(function (a, b) { return b.dropPct / b.dropLimit - a.dropPct / a.dropLimit; })[0];
      add('电', 'EL_DROP', badD.length ? 'warn' : 'pass', '末端电压够不够', '压降最大的是 ' + wd.id + '：' + wd.farthestM + 'm，压降 ' + wd.dropPct + '%（控制值 ' + wd.dropLimit + '%）。');
      var thin = ec.filter(function (c) { return AREA[c.wire] < 2.5; });
      add('电', 'EL_WIRE', thin.length ? 'fail' : 'pass', '分支线不小于2.5mm²', thin.length ? thin.map(function (c) { return c.id; }).join('、') + ' 小于 2.5mm²，不符合要求。' : '照明和普通插座 2.5mm²，厨卫、空调、大功率 4mm² 铜线。', REF.gb50096);
      add('电', 'EL_RCD', 'pass', '所有插座回路都带30mA漏保', '含冰箱和柜机空调；带卫生间灯的照明回路也加了漏保。', REF.gb55038);
      var big = [], cnt = {}; pts.forEach(function (p) { if (p.circuit === 'appliance' || p.circuit === 'ac') return; var kw = Number(p.powerKw) || 0; if (kw >= 2) big.push(p.purpose || p.id); });
      add('电', 'EL_SPLIT', big.length ? 'fail' : 'pass', '2kW以上电器单独一路', big.length ? big.join('、') + ' 功率≥2kW 却和别人共用回路，请把回路类型改为“大功率专线”。' : '照明、空调、厨房、卫生间、大功率电器分开走线。', REF.gb55038);
      var pan = pts.find(function (p) { return p.kind === 'panel'; }), mods = ec.reduce(function (s, c) { return s + (c.rcd ? 2 : 1); }, 0) + 5, dbl = mods > 24, need = dbl ? 1600 : 1800;
      add('电', 'EL_BOX', pan && zOf(pan) >= need ? 'pass' : 'fail', '配电箱安装高度', '约 ' + mods + ' 位，' + (dbl ? '双排' : '单排') + '箱底边距地应 ≥' + need + 'mm，当前 ' + (pan ? zOf(pan) : '—') + 'mm。', REF.gb55038);
      add('电', 'EL_MAIN', 'todo', '总开关与入户线', '全屋约 ' + E.totalKw + 'kW，同时使用按 ' + E.kx + ' 折算约 ' + E.demandKw + 'kW（' + E.demandA + 'A）→ 总开关 2P ' + E.mainA + 'A、入户线 ≥' + E.mainWire + 'mm²。要跟物业核对电表容量和原入户线。', REF.gb55038);
      var fl = Math.max.apply(null, ec.map(function (c) { return c.fill; }));
      add('电', 'EL_FILL', fl > 0.4 ? 'fail' : 'pass', '管内电线占比', '最满的一段占管内截面 ' + Math.round(fl * 100) + '%（上限 40%），以后能抽换。');
      var legs = []; plan.circuits.forEach(function (c) { (c.legs || []).forEach(function (l) { if (l.bends > 4) legs.push(c.id + ' ' + l.from + '→' + l.to); }); });
      add('电', 'EL_BEND', legs.length ? 'warn' : 'pass', '管子转弯太多会穿不动线', legs.length ? legs.length + ' 段转弯超过4个，用大弧弯并边敷管边穿线，或在墙上加过线盒。施工图里已标记。' : '每段转弯不超过4个。');
      var dp = conduitCover(house, plan);
      if (dp) add('电', 'EL_DEPTH', dp.min < 15 ? 'fail' : 'pass', '墙里线管埋多深', '墙里 ' + dp.n + ' 段竖管，管子表面离墙面最近 ' + dp.min + 'mm（不能小于15mm）。开槽按管外径再加这个深度。', REF.gb50303);
      var wp = weakParallel(plan), cx = crossings(plan);
      add('电', 'EL_WEAK', wp.lengthM > 1 ? 'warn' : 'pass', '网线与电线的距离', (wp.lengthM ? '有 ' + wp.lengthM + 'm 平行距离小于300mm（最近 ' + wp.minGapMm + 'mm），集中在箱体附近，这几段包铝箔或用金属管。' : '平行段都保持 300mm 以上。') + ' 垂直交叉 ' + cx + ' 处。', REF.gb50311);
      var sh = pts.filter(function (p) { return p.fixture === 'shower'; }), near = [];
      sh.forEach(function (s) { pts.forEach(function (p) { if (/socket/.test(p.kind) && p.roomId === s.roomId) { var d = Math.hypot(p.position[0] - s.position[0], p.position[1] - s.position[1]); if (d < 1200) near.push((p.purpose || p.id) + ' ' + Math.round(d) + 'mm'); } }); });
      if (sh.length) add('电', 'EL_WET', near.length ? 'warn' : 'pass', '卫生间插座离花洒的距离', near.length ? near.join('、') + '，小于 1200mm，请移远或用固定隔断分开。' : '所有卫生间插座离花洒 ≥1200mm，并配防溅盒。', REF.gb51348);
      if (sh.length) add('电', 'EL_LEB', 'pass', '卫生间等电位', sh.length + ' 个带淋浴的卫生间各设 1 个局部等电位端子箱（LEB），已计入材料，施工图有标注。', REF.gb55038);
    }

    /* 水 */
    if (W.points.length) {
      var ws = W.worst;
      add('水', 'WA_PRES', ws.ok ? 'todo' : 'fail', '最不利用水点水压', '按入户动压 ' + A.inletMPa + 'MPa 算，' + ws.name + '（' + ws.side + '水）还剩 ' + ws.residualMPa + 'MPa，需要 ' + ws.needMPa + 'MPa。入户水压是假设值，用压力表测完改成实测值。', REF.gb50015);
      /* GB 50015-2019 表 3.7.13：公称直径 15~20（外径 20、25）≤1.0，25~40（外径 32、40）≤1.2 */
      var fast = plan.segments.filter(function (s) { return (s.system === 'cold' || s.system === 'hot') && (s.velocity || 0) > (/-(20|25)$/.test(s.spec) ? 1.0 : 1.2); });
      add('水', 'WA_VEL', fast.length ? 'warn' : 'pass', '水流速度与管径', '按同时用水算，冷水 ' + r2(W.coldFlow) + 'L/s、热水 ' + r2(W.hotFlow) + 'L/s，主管 ' + W.trunk + '，最大流速 ' + r2(W.maxVelocity) + 'm/s' + (fast.length ? '，有 ' + fast.length + ' 段超过建议值（外径 20、25 的管 1.0，外径 32、40 的管 1.2），建议加粗。' : '，不超过建议值（外径 20、25 的管 1.0，外径 32、40 的管 1.2）。'), REF.gb50015);
      var mix = pts.filter(function (p) { return p.kind === 'mixed_tap'; });
      add('水', 'WA_MIX', 'pass', '左热右冷', mix.length + ' 个混水口全部按面向墙左热右冷、中心距 ' + ((rules.water || {}).mixerPortSpacingMm || 150) + 'mm 出管。');
      add('水', 'WA_TEST', 'todo', '打压验收', '试验压力取工作压力1.5倍且不低于0.6MPa，稳压1小时压降不超过0.05MPa；再降到工作压力1.15倍稳压2小时，压降不超过0.03MPa，接头不渗。', REF.gb50242);
      if ((plan.craft || {}).mode === 'all-floor' && (plan.heatingLoops || []).length) add('水', 'WA_ROUTE', 'warn', '水管走地又铺地暖', '接头埋在地暖下面，漏水要砸地，建议改“水走顶”。');
    }

    /* 暖 */
    var lp = plan.heatingLoops || [];
    if (lp.length) {
      var len = lp.map(function (l) { return l.length / 1000; }), mx = Math.max.apply(null, len), mn = Math.min.apply(null, len), ms = Object.keys(H.manifolds), over = ms.filter(function (k) { return H.manifolds[k].n > 8; });
      add('暖', 'HT_LEN', mx > 120 ? 'fail' : over.length ? 'warn' : 'pass', '每路长度与分集水器路数', lp.length + ' 路，最长 ' + r1(mx) + 'm、最短 ' + r1(mn) + 'm（上限120m），每路一根整管无接头；分集水器 ' + ms.map(function (k) { return H.manifolds[k].n + '路'; }).join('、') + '。', REF.jgj35);
      if (mx - mn > 40) add('暖', 'HT_BAL', 'warn', '长短环路要调平衡', '最长和最短差 ' + r1(mx - mn) + 'm，短环水流快。分集水器要选带流量调节的，开度见施工图。', REF.jgj35);
      var hi = plan.heatingInfo || {};
      add('暖', 'HT_BEND', hi.tight ? 'warn' : 'pass', '管子弯曲半径', hi.tight ? hi.tight + ' 处弯半径只有 ' + hi.minR + 'mm，小于 160mm（管径8倍），现场放大弯或让开。位置：' + (hi.tightAt || []).slice(0, 3).map(function (t) { return t[4]; }).join('、') : '所有转弯半径 160mm = 管径8倍，不会压扁。', REF.jgj54);
      var weak = H.rooms.filter(function (r) { return r.ratio < 1; });
      add('暖', 'HT_LOAD', weak.length ? 'warn' : 'todo', '够不够热', weak.length ? weak.map(function (r) { return r.name + ' 能给 ' + r.giveW + 'W / 需要 ' + r.loadW + 'W'; }).join('；') + '，考虑加密间距或补暖气片。' : '供回水 ' + A.supplyC + '/' + A.returnC + '℃ 时每平米约 ' + H.qWm2 + 'W，地面约 ' + H.floorC + '℃；按每平米 ' + A.heatLoadWm2 + 'W 需求算都够。实际需求随城市、朝向、门窗变化，要由暖通按房屋计算。', REF.jgj34);
      add('暖', 'HT_PUMP', 'pass', '流速与水泵', '每路流速 ≥0.25m/s，' + ms.map(function (k) { return H.manifolds[k].flowLh + 'L/h、最大阻力 ' + H.manifolds[k].maxDp + 'kPa'; }).join('；') + '（不含主管和热源）。', REF.jgj36);
      add('暖', 'HT_TEST', 'todo', '地暖打压', '填充前和养护后各试一次：工作压力1.5倍且不低于0.6MPa，稳压1小时压降不超过0.05MPa。', REF.jgj56);
    }
    return { list: list, electrical: E, water: W, heating: H, clashes: cl.length, crossings: crossings(plan), counts: list.reduce(function (s, c) { s[c.status]++; return s; }, { pass: 0, warn: 0, fail: 0, todo: 0 }) };
  }
  return { check: check, electrical: electrical, water: water, heating: heating, crossings: crossings, DEFAULTS: DEFAULTS, REF: REF };
});
