/* ============================================================================
 * MepRouter — 物理布线引擎 (v3.1)
 * ----------------------------------------------------------------------------
 * 替代 v3.0 “所有管线压在同一个 z=0 平面”的画法。这里的每一根管都有真实标高：
 *   - 地面自上而下：饰面 → 填充层(地暖管) → 绝热层 → 找平层(电管，东西向一层、南北向一层)
 *   - 顶面自上而下：电管(两层，同上) → 热水 → 冷水（电上水下、上热下冷）
 *   - 灯线、开关线永远走顶；插座按工艺走地/走顶，2.2m 高位插座就近走顶
 *   - 电线只在接线盒/灯头盒里分支；PPR 可在任意处用三通分支，管径按设计秒流量定
 *   - 地暖每一路从分水器出发到回到集水器为一根连续管，同一平面内不自交、不互交
 * 单位 mm，+x 东、+y 北、+z 上，完成面 z=0。
 * ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MepRouter = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var STEP = 50;

  function r3(v) { return Math.round(v * 1000) / 1000; }
  function dist2(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1]); }
  function bounds(poly) {
    var b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    poly.forEach(function (p) {
      b.x0 = Math.min(b.x0, p[0]); b.x1 = Math.max(b.x1, p[0]);
      b.y0 = Math.min(b.y0, p[1]); b.y1 = Math.max(b.y1, p[1]);
    });
    return b;
  }
  function insidePoly(poly, x, y) {
    var hit = false;
    for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      var a = poly[i], b = poly[j];
      if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) hit = !hit;
    }
    return hit;
  }
  function edgeDist(poly, x, y) {
    var best = Infinity;
    for (var i = 0; i < poly.length; i++) {
      var a = poly[i], b = poly[(i + 1) % poly.length];
      var vx = b[0] - a[0], vy = b[1] - a[1], l2 = vx * vx + vy * vy || 1;
      var t = Math.max(0, Math.min(1, ((x - a[0]) * vx + (y - a[1]) * vy) / l2));
      best = Math.min(best, Math.hypot(x - a[0] - t * vx, y - a[1] - t * vy));
    }
    return best;
  }
  /* 墙槽里管子中心离墙面的深度。GB 50303-2015 第12.2.3条：暗配导管表面离墙面不小于 15mm；Φ20 管取 30mm，管外还有 20mm */
  var CHASE = 30;
  function inRoom(poly, x, y, inset) {
    var d = edgeDist(poly, x, y);
    if (d < 0.5) return (inset || 0) <= 0;
    return insidePoly(poly, x, y) && d >= (inset || 0) - 0.5;
  }

  /* 二叉堆（键为浮点，值为整数） */
  function Heap() { this.k = []; this.v = []; }
  Heap.prototype.push = function (k, v) {
    var K = this.k, V = this.v, i = K.length;
    K.push(k); V.push(v);
    while (i > 0) {
      var p = (i - 1) >> 1;
      if (K[p] <= k) break;
      K[i] = K[p]; V[i] = V[p]; i = p;
    }
    K[i] = k; V[i] = v;
  };
  Heap.prototype.pop = function () {
    var K = this.k, V = this.v, top = V[0], k = K.pop(), v = V.pop(), n = K.length;
    if (n) {
      var i = 0;
      for (;;) {
        var c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && K[c + 1] < K[c]) c++;
        if (K[c] >= k) break;
        K[i] = K[c]; V[i] = V[c]; i = c;
      }
      K[i] = k; V[i] = v;
    }
    return top;
  };

  /* ------------------------------------------------------------------------
   * 1. 房屋模型
   * ---------------------------------------------------------------------- */
  function pointHeight(p, house, rules) {
    var mount = p.mount || (p.kind === 'light' ? 'ceiling' : 'wall');
    if (mount === 'ceiling') return (house.meta && house.meta.ceilingHeight) || 2800;
    if (mount === 'floor') return 0;
    if (p.height != null && isFinite(p.height)) return p.height;
    var hs = rules.heights || {};
    if (p.fixture && hs[p.fixture] != null) return hs[p.fixture];
    return hs[p.kind] != null ? hs[p.kind] : 300;
  }

  /* 站在室内面向墙：left 为左手方向单位向量 */
  function wallFrame(p, room) {
    var poly = room.polygon.slice(), area = 0, i;
    for (i = 0; i < poly.length; i++) {
      var q = poly[(i + 1) % poly.length];
      area += poly[i][0] * q[1] - q[0] * poly[i][1];
    }
    if (area < 0) poly.reverse();
    var best = null, bd = Infinity;
    for (i = 0; i < poly.length; i++) {
      var a = poly[i], b = poly[(i + 1) % poly.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < 1) continue;
      var d = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
      var t = Math.max(0, Math.min(L, (p.position[0] - a[0]) * d[0] + (p.position[1] - a[1]) * d[1]));
      var e = Math.hypot(a[0] + d[0] * t - p.position[0], a[1] + d[1] * t - p.position[1]);
      if (e < bd) { bd = e; best = { a: a, b: b, len: L, t: t, left: d, inward: [-d[1], d[0]] }; }
    }
    return best;
  }

  function levelsFor(rules, house, craft, hasHeating) {
    var c = (house.meta && house.meta.ceilingHeight) || 2800;
    var L = Object.assign({ finishMm: 20, fillMm: 50, insulationMm: 20, conduitMm: 20, coverMm: 5 }, rules.buildUp || {});
    var heatOD = parseInt((/(\d+)$/.exec((rules.heating || {}).pipeSpec || '20') || [0, 20])[1], 10);
    var top = hasHeating ? -(L.finishMm + L.fillMm + L.insulationMm) : -(L.finishMm + 20);
    var upper = top - L.conduitMm / 2 - 2, lower = upper - L.conduitMm - 2;
    var floorBottom = lower - L.conduitMm / 2;
    var out = {
      heating: -(L.finishMm + L.fillMm - heatOD / 2),
      floorElecEW: upper, floorElecNS: lower,
      ceilElecEW: c - 15, ceilElecNS: c - 37,
      hotCeil: c - 165, coldCeil: c - 225,
      hotFloor: floorBottom - 30, coldFloor: floorBottom - 80
    };
    if (craft.mode === 'all-floor') floorBottom = out.coldFloor - 16;
    /* 水电全走顶时地面里没有电管和水管，只剩面层、填充层、保温板 */
    out.floorBuildUpMm = craft.mode === 'all-ceiling' ? Math.round(-top) : Math.round(-floorBottom + L.coverMm);
    out.waterCeilingDropMm = craft.mode === 'all-floor' ? 0 : 265;
    out.elecCeilingDropMm = 60;
    out.buildUp = L;
    return out;
  }

  function Model(house, rules, craft) {
    var self = this;
    this.house = house; this.rules = rules; this.craft = craft;
    this.rooms = (house.rooms || []).map(function (r) { return { id: r.id, name: r.name, type: r.type, polygon: r.polygon, heating: !!r.heating, b: bounds(r.polygon) }; });
    this.ceiling = (house.meta && house.meta.ceilingHeight) || 2800;
    this.hasHeating = this.rooms.some(function (r) { return r.heating; });
    this.z = levelsFor(rules, house, craft, this.hasHeating);
    this.points = (house.points || []).map(function (p) {
      var room = self.rooms.find(function (r) { return r.id === p.roomId; }) || self.rooms[0];
      var q = Object.assign({}, p);
      q.room = room;
      q.mountType = p.mount || (p.kind === 'light' ? 'ceiling' : 'wall');
      q.z = pointHeight(p, house, rules);
      q.frame = q.mountType === 'wall' && room ? wallFrame(p, room) : null;
      if (q.frame) q.position = [q.frame.a[0] + q.frame.left[0] * q.frame.t, q.frame.a[1] + q.frame.left[1] * q.frame.t];
      return q;
    });
    this.byId = {};
    this.points.forEach(function (p) { self.byId[p.id] = p; });
    this.buildGrid();
    this.segments = []; this.fittings = []; this.circuits = []; this.warnings = []; this.crossings = [];
    this.segNo = 0;
    this.slots = {};
    this.planes = {};
    this.occCost = craft.occCost || 1500;
  }

  function gridLines(vals) {
    var v = vals.slice().sort(function (a, b) { return a - b; }).filter(function (x, i, a) { return !i || x - a[i - 1] > 0.5; }), out = [v[0]];
    for (var i = 1; i < v.length; i++) {
      var D = v[i] - v[i - 1], n = Math.max(1, Math.ceil(D / STEP - 0.2));
      for (var k = 1; k < n; k++) out.push(v[i - 1] + D * k / n);
      out.push(v[i]);
    }
    return out;
  }
  /* 有序数组里离 v 最近的下标 */
  function nearest(A, v) {
    var lo = 0, hi = A.length - 1;
    while (hi - lo > 1) { var m = (lo + hi) >> 1; if (A[m] <= v) lo = m; else hi = m; }
    return v - A[lo] < A[hi] - v ? lo : hi;
  }
  Model.prototype.buildGrid = function () {
    var g = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    this.rooms.forEach(function (r) { g.x0 = Math.min(g.x0, r.b.x0); g.y0 = Math.min(g.y0, r.b.y0); g.x1 = Math.max(g.x1, r.b.x1); g.y1 = Math.max(g.y1, r.b.y1); });
    /* 网格线压在每个房间的真实墙面上，墙面之间再按不超过 60mm 等分；尺寸是 50 的倍数时就是均匀 50mm 网格 */
    var rs = this.rooms;
    g.X = gridLines(rs.map(function (r) { return r.b.x0; }).concat(rs.map(function (r) { return r.b.x1; })));
    g.Y = gridLines(rs.map(function (r) { return r.b.y0; }).concat(rs.map(function (r) { return r.b.y1; })));
    g.nx = g.X.length; g.ny = g.Y.length;
    var n = g.nx * g.ny;
    g.room = new Int16Array(n).fill(-1);   /* 房间序号；-1 墙内/室外 */
    g.edge = new Uint8Array(n);            /* 位于墙面线上 */
    g.pass = new Uint8Array(n);            /* 墙内可穿越方向 1=东西 2=南北 */
    g.wall = new Uint8Array(n);            /* 1 门洞 2 非承重墙 3 承重墙门洞 */
    var walls = this.house.walls || [], openings = (this.house.openings || []).filter(function (o) { return o.type === 'door'; });
    var rooms = this.rooms;
    for (var j = 0; j < g.ny; j++) for (var i = 0; i < g.nx; i++) {
      var k = j * g.nx + i, x = g.X[i], y = g.Y[j], r;
      for (r = 0; r < rooms.length; r++) {
        var b = rooms[r].b;
        if (x < b.x0 - 0.5 || x > b.x1 + 0.5 || y < b.y0 - 0.5 || y > b.y1 + 0.5) continue;
        if (inRoom(rooms[r].polygon, x, y, 0)) { g.room[k] = r; g.edge[k] = edgeDist(rooms[r].polygon, x, y) < 24 ? 1 : 0; break; }
      }
      if (g.room[k] >= 0) continue;
      var hits = 0, axis = 0, bearing = false;
      for (var w = 0; w < walls.length; w++) {
        var W = walls[w], half = (W.thickness || 200) / 2, horiz = Math.abs(W.from[1] - W.to[1]) < 1;
        var lo = horiz ? Math.min(W.from[0], W.to[0]) : Math.min(W.from[1], W.to[1]);
        var hi = horiz ? Math.max(W.from[0], W.to[0]) : Math.max(W.from[1], W.to[1]);
        var across = horiz ? Math.abs(y - W.from[1]) : Math.abs(x - W.from[0]), along = horiz ? x : y;
        if (across <= half + 0.5 && along >= lo - 0.5 && along <= hi + 0.5) { hits++; axis = horiz ? 2 : 1; bearing = bearing || !!W.loadBearing; }
      }
      if (hits !== 1) continue; /* 墙角交汇处与室外不走管 */
      var door = openings.some(function (o) {
        var oh = Math.abs(o.start[1] - o.end[1]) < Math.abs(o.start[0] - o.end[0]);
        if (oh !== (axis === 2)) return false;
        var c = oh ? (o.start[1] + o.end[1]) / 2 : (o.start[0] + o.end[0]) / 2;
        var a0 = oh ? Math.min(o.start[0], o.end[0]) : Math.min(o.start[1], o.end[1]);
        var a1 = oh ? Math.max(o.start[0], o.end[0]) : Math.max(o.start[1], o.end[1]);
        return Math.abs((oh ? y : x) - c) <= 260 && (oh ? x : y) >= a0 + 40 && (oh ? x : y) <= a1 - 40;
      });
      if (bearing && !door) continue;
      g.pass[k] = axis; g.wall[k] = door ? (bearing ? 3 : 1) : 2;
    }
    this.g = g;
    /* 底盒/水口背后的墙体节点：别的管线不能从这里穿墙 */
    var dev = this.dev = {}, me = this;
    this.points.forEach(function (p) {
      if (!p.frame) { var k0 = me.node(p.position[0], p.position[1]); (dev[k0] = dev[k0] || {})[p.id] = 1; return; }
      var half = p.kind === 'panel' ? 450 : 75;
      for (var t = -half; t <= half; t += 25) for (var d = 0; d <= 200; d += 50) {
        var k2 = me.node(p.position[0] + p.frame.left[0] * t - p.frame.inward[0] * d, p.position[1] + p.frame.left[1] * t - p.frame.inward[1] * d);
        if (d && g.room[k2] >= 0) break;
        (dev[k2] = dev[k2] || {})[p.id.split('#')[0]] = 1;
      }
    });
  };
  Model.prototype.node = function (x, y) {
    var g = this.g;
    return nearest(g.Y, y) * g.nx + nearest(g.X, x);
  };
  Model.prototype.xy = function (k) { var g = this.g; return [g.X[k % g.nx], g.Y[Math.floor(k / g.nx)]]; };
  Model.prototype.plane = function (name) {
    if (!this.planes[name]) {
      var n = this.g.nx * this.g.ny;
      this.planes[name] = { occ: [new Uint8Array(n), new Uint8Array(n)], near: {} };
    }
    return this.planes[name];
  };
  /* 记录一段水平管占用：axis 0=东西向 1=南北向；halo 用于平行净距惩罚 */
  Model.prototype.stamp = function (planeName, tag, path, halo) {
    var g = this.g, P = this.plane(planeName), n = g.nx * g.ny;
    if (tag && !P.near[tag]) P.near[tag] = [new Uint8Array(n), new Uint8Array(n)];
    for (var i = 1; i < path.length; i++) {
      var a = path[i - 1], b = path[i], axis = Math.abs(a - b) === 1 ? 0 : 1;
      var A = axis === 0 ? g.Y : g.X, off = axis === 0 ? g.nx : 1, at = axis === 0 ? (b / g.nx) | 0 : b % g.nx;
      for (var dir = -1; dir <= 1; dir += 2) for (var h = dir < 0 ? 0 : 1; at + h * dir >= 0 && at + h * dir < A.length; h++) {
        var gap = Math.abs(A[at + h * dir] - A[at]); if (gap > Math.max(halo || 0, 32) + 0.5) break;
        if (gap < 32) { P.occ[axis][a + h * dir * off] = 1; P.occ[axis][b + h * dir * off] = 1; } /* 相邻网格线挨得太近，放不下第二根管 */
        if (tag && gap <= halo + 0.5) P.near[tag][axis][b + h * dir * off] = 1;
      }
    }
  };

  /* A*：状态 = 节点×方向；starts/goals 为节点数组。返回节点路径（含起终点） */
  Model.prototype.search = function (starts, goals, opt) {
    var g = this.g, n = g.nx * g.ny, rooms = this.rooms;
    if (!this.S) this.S = { d: new Float64Array(n * 2), from: new Int32Array(n * 2), gen: new Int32Array(n * 2), done: new Int32Array(n * 2), id: 0 };
    var S = this.S; S.id++;
    var gid = S.id, heap = new Heap(), P = this.plane(opt.plane);
    var goalSet = {}, gx0 = Infinity, gx1 = -Infinity, gy0 = Infinity, gy1 = -Infinity;
    goals.forEach(function (k) {
      goalSet[k] = 1; var i = g.X[k % g.nx], j = g.Y[Math.floor(k / g.nx)];
      gx0 = Math.min(gx0, i); gx1 = Math.max(gx1, i); gy0 = Math.min(gy0, j); gy1 = Math.max(gy1, j);
    });
    function h(k) {
      var i = g.X[k % g.nx], j = g.Y[(k / g.nx) | 0];
      return Math.max(0, gx0 - i, i - gx1) + Math.max(0, gy0 - j, j - gy1);
    }
    starts.forEach(function (k) {
      for (var a = 0; a < 2; a++) { var s = k * 2 + a; S.d[s] = 0; S.from[s] = -1; S.gen[s] = gid; heap.push(h(k), s); }
    });
    var moves = [[1, 0], [-1, 0], [g.nx, 1], [-g.nx, 1]], near = opt.near || [];
    while (heap.k.length) {
      var s = heap.pop();
      if (S.done[s] === gid) continue;
      S.done[s] = gid;
      var k = s >> 1, ax = s & 1;
      if (goalSet[k]) {
        var path = [];
        for (var c = s; c >= 0; c = S.from[c]) { var kk = c >> 1; if (path[path.length - 1] !== kk) path.push(kk); }
        return path.reverse();
      }
      var ci = k % g.nx, cj = (k / g.nx) | 0;
      for (var m = 0; m < 4; m++) {
        var na = moves[m][1];
        if (m === 0 && ci === g.nx - 1 || m === 1 && ci === 0 || m === 2 && cj === g.ny - 1 || m === 3 && cj === 0) continue;
        var q = k + moves[m][0], room = g.room[q], len = na ? Math.abs(g.Y[(q / g.nx) | 0] - g.Y[cj]) : Math.abs(g.X[q % g.nx] - g.X[ci]), cost = len;
        if (room < 0) {
          if (g.pass[q] !== na + 1) continue;
          cost += g.wall[q] === 2 ? opt.wallCost : (g.wall[q] === 3 ? 260 : 10);
        } else {
          if (g.pass[k] && g.pass[k] !== na + 1) continue;
          cost *= opt.mult(rooms[room], g.edge[q]);
        }
        if (g.pass[k] && na !== ax) continue; /* 墙洞内不转弯 */
        if (na !== ax) cost += opt.bend + (P.occ[0][k] || P.occ[1][k] ? this.occCost : 0); /* 不在别人的管上转弯 */
        { var D0 = this.dev[q]; if (D0) { if (g.edge[q] && g.edge[k]) cost += 700; for (var did in D0) if (!opt.own || !opt.own[did]) { cost += 1200; break; } } }
        if (P.occ[na][q]) cost += this.occCost;                 /* 平行重叠：物理上放不下 */
        else if (P.occ[1 - na][q]) cost += 30;         /* 垂直交叉：上下错层 */
        for (var t = 0; t < near.length; t++) {
          var N = P.near[near[t][0]];
          if (N && N[na][q]) cost += len * near[t][1];
        }
        var ns = q * 2 + na, nd = S.d[s] + cost;
        if (S.gen[ns] !== gid || nd < S.d[ns] - 1e-6) {
          S.gen[ns] = gid; S.d[ns] = nd; S.from[ns] = s;
          heap.push(nd + h(q), ns);
        }
      }
    }
    return null;
  };

  /* 节点路径 → 转角点列 */
  Model.prototype.corners = function (path) {
    var out = [], last = 0;
    for (var i = 0; i < path.length; i++) {
      var d = i < path.length - 1 ? path[i + 1] - path[i] : 0;
      if (i === 0 || i === path.length - 1 || d !== last) out.push(this.xy(path[i]));
      last = d;
    }
    return out;
  };
  Model.prototype.noteCrossings = function (path, system, circuit, planeName) {
    var g = this.g;
    for (var i = 0; i < path.length; i++) {
      if (g.room[path[i]] >= 0 || (i > 0 && g.room[path[i - 1]] < 0)) continue;
      var t = g.wall[path[i]], xy = this.xy(path[i]);
      this.crossings.push({ system: system, circuit: circuit, plane: planeName, position: xy, type: t === 1 ? 'door' : t === 3 ? 'bearing-door' : 'partition' });
    }
  };
  Model.prototype.seg = function (o) {
    var dx = o.to[0] - o.from[0], dy = o.to[1] - o.from[1], dz = o.to[2] - o.from[2];
    var len = o.length != null ? o.length : Math.hypot(dx, dy, dz);
    if (len < 0.5) return 0;
    var s = Object.assign({}, o, { id: 'SEG-' + (++this.segNo), from: o.from.map(r3), to: o.to.map(r3), length: r3(len) });
    this.segments.push(s);
    return len;
  };

  /* 设备/底盒在墙上的出管位：同一底盒多根管沿墙错开 50mm */
  Model.prototype.slot = function (p, dirKey) {
    var SG = this.segments, S = this.slots, plane = dirKey === 'ceil' ? this.ceiling : -120, lo = Math.min(p.z, plane), hi = Math.max(p.z, plane);
    var me = this;
    function take(x, y) {
      var nd = me.node(x, y); if (p.frame && S.list.some(function (q) { return q.nd === nd && q.key === dirKey && Math.min(hi, q.hi) - Math.max(lo, q.lo) > 5; })) return false;
      for (var k = 0; k < S.list.length; k++) { var q = S.list[k]; if (Math.min(hi, q.hi) - Math.max(lo, q.lo) > 5 && Math.hypot(q.x - x, q.y - y) < 45) return false; }
      /* 竖管不能撞上已经敷设的水平管 */
      var nxy = me.xy(nd), cx = p.frame ? x - p.frame.inward[0] * CHASE : x, cy = p.frame ? y - p.frame.inward[1] * CHASE : y;
      for (var si = 0; si < SG.length; si++) {
        var s = SG[si]; if (s.geometry || s.role === 'riser' || Math.min(s.from[2], s.to[2]) > hi - 5 || Math.max(s.from[2], s.to[2]) < lo + 5) continue;
        var vx = s.to[0] - s.from[0], vy = s.to[1] - s.from[1], l2 = vx * vx + vy * vy;
        /* 出管的网格点上已经有别的管在这里换高度，上下两层都占了，换旁边一格 */
        if (l2 < 1) { if (p.frame && s.role === 'jog' && Math.hypot(nxy[0] - s.from[0], nxy[1] - s.from[1]) < (odOf(s) + 20) / 2) return false; continue; }
        var tt = Math.max(0, Math.min(1, ((cx - s.from[0]) * vx + (cy - s.from[1]) * vy) / l2));
        if (Math.hypot(cx - s.from[0] - tt * vx, cy - s.from[1] - tt * vy) < (odOf(s) + 20) / 2 + 3) return false;
      }
      S.list.push({ x: x, y: y, lo: lo, hi: hi, nd: nd, key: dirKey }); return true;
    }
    if (!S.list) S.list = [];
    if (!p.frame) {
      for (var a = 0; a < 25; a++) {
        var o = [((a * 2) % 5 - 2) * 50, (((a / 5) | 0) - 2) * 50]; if (a === 0) o = [0, 0];
        if (take(p.position[0] + o[0], p.position[1] + o[1])) return [p.position[0] + o[0], p.position[1] + o[1]];
      }
      return p.position.slice();
    }
    for (var i = 0; i < 60; i++) {
      var off = (i % 2 ? 1 : -1) * Math.ceil(i / 2) * STEP;
      if (p.frame.t + off < 40 || p.frame.t + off > p.frame.len - 40) continue;
      var sx = p.position[0] + p.frame.left[0] * off, sy = p.position[1] + p.frame.left[1] * off;
      if (take(sx, sy)) return [sx, sy];
    }
    return p.position.slice();
  };

  /* ------------------------------------------------------------------------
   * 2. 电气（强电 + 弱电）
   * ---------------------------------------------------------------------- */
  var CONDUIT_ID = { 'PVC-16': 13.0, 'PVC-20': 16.9, 'PVC-25': 21.4, 'PVC-32': 27.8 };
  var WIRE_OD = { 'BV-1.5': 3.3, 'BV-2.5': 3.9, 'BV-4': 4.4, 'BV-6': 4.9, 'BV-10': 6.4, 'CAT6': 6.2, 'CAT5E': 5.4 };
  function conduitFill(conduit, wire, n) {
    var id = CONDUIT_ID[conduit] || 16.9, od = WIRE_OD[wire] || 4;
    return n * od * od / (id * id);
  }
  function pickConduit(base, wire, n) {
    var list = ['PVC-16', 'PVC-20', 'PVC-25', 'PVC-32'], i = Math.max(0, list.indexOf(base));
    while (i < list.length - 1 && conduitFill(list[i], wire, n) > 0.40) i++;
    return list[i];
  }

  Model.prototype.conduitLeg = function (o) {
    var ceil = o.plane === 'ceil', self = this;
    var zEW = ceil ? this.z.ceilElecEW : this.z.floorElecEW, zNS = ceil ? this.z.ceilElecNS : this.z.floorElecNS;
    var A = this.slot(o.from, o.plane), B = this.slot(o.to, o.plane);
    var own = {}; own[o.from.room.id] = 1; own[o.to.room.id] = 1;
    var mult = ceil
      ? function (r, e) { return (r.type === 'bathroom' && !own[r.id] ? 2.2 : 1) * (e ? 9 : 1); }
      : function (r, e) { return (own[r.id] ? 1 : r.type === 'bathroom' ? 6 : r.type === 'kitchen' ? 2 : 1) * (e ? 9 : 1); };
    var path = this.search([this.node(A[0], A[1])], [this.node(B[0], B[1])], {
      plane: o.plane, own: (function () { var q = {}; q[o.from.id.split('#')[0]] = 1; q[o.to.id] = 1; return q; })(), bend: 420, wallCost: 90, mult: mult,
      near: o.system === 'weak' ? [['power', 2.5], ['hot', 0.6]] : [['weak', 1.6], ['hot', 0.6]]
    });
    if (!path) { this.warnings.push('线管无法敷设：' + o.from.id + ' → ' + o.to.id); return null; }
    this.stamp(o.plane, o.system, path, 300);
    this.noteCrossings(path, o.system, o.circuit, o.plane);
    var pts = this.corners(path), segIds = [], total = 0;
    var base = { system: o.system, circuit: o.circuit, spec: o.conduit, legId: o.legId };
    function add(from, to, surface, role) {
      var L = self.seg(Object.assign({}, base, { from: from, to: to, surface: surface, role: role }));
      if (L) { segIds.push(self.segments[self.segments.length - 1].id); total += L; }
    }
    function level(i) { return Math.abs(pts[i][0] - pts[i + 1][0]) > 0.5 ? zEW : zNS; }
    var first = pts.length > 1 ? level(0) : zEW, last = pts.length > 1 ? level(pts.length - 2) : zEW;
    /* 墙面竖管在墙槽里，不占室内空间 */
    function chase(p, q) { return p.frame ? [q[0] - p.frame.inward[0] * CHASE, q[1] - p.frame.inward[1] * CHASE] : q; }
    var c0 = chase(o.from, A), c1 = chase(o.to, B); /* 竖管落在点位的真实坐标上，和网格的差用一小段接上 */
    add([c0[0], c0[1], o.from.z], [c0[0], c0[1], first], o.from.mountType === 'wall' ? 'wall' : o.plane === 'ceil' ? 'ceiling' : 'floor', 'riser');
    add([c0[0], c0[1], first], [pts[0][0], pts[0][1], first], 'wall', 'jog');
    for (var i = 0; i < pts.length - 1; i++) {
      var z = level(i);
      add([pts[i][0], pts[i][1], z], [pts[i + 1][0], pts[i + 1][1], z], ceil ? 'ceiling' : 'floor', 'run');
      if (i < pts.length - 2 && level(i + 1) !== z) add([pts[i + 1][0], pts[i + 1][1], z], [pts[i + 1][0], pts[i + 1][1], level(i + 1)], ceil ? 'ceiling' : 'floor', 'jog');
    }
    var e = pts[pts.length - 1];
    add([e[0], e[1], last], [c1[0], c1[1], last], 'wall', 'jog');
    add([c1[0], c1[1], last], [c1[0], c1[1], o.to.z], o.to.mountType === 'wall' ? 'wall' : ceil ? 'ceiling' : 'floor', 'riser');
    var bends = Math.max(0, pts.length - 2) + (o.from.mountType === 'wall' ? 1 : 0) + (o.to.mountType === 'wall' ? 1 : 0);
    return { id: o.legId, from: o.from.id, to: o.to.id, plane: o.plane, length: r3(total), bends: bends, cores: o.cores, conduit: o.conduit, segmentIds: segIds, polyline: pts };
  };

  function endReserve(rules, p) {
    var r = rules.reserve || {};
    if (p.kind === 'panel' || p.kind === 'weak_box') return r.panelEndPerCoreMm != null ? r.panelEndPerCoreMm : 500;
    if (p.kind === 'light') return r.lightEndPerCoreMm != null ? r.lightEndPerCoreMm : 200;
    return r.boxEndPerCoreMm != null ? r.boxEndPerCoreMm : 150;
  }

  function planElectrical(m) {
    var rules = m.rules, panel = m.points.find(function (p) { return p.kind === 'panel'; });
    var weakBox = m.points.find(function (p) { return p.kind === 'weak_box'; });
    var cfg = (rules.power || {}).circuits || {};
    var legNo = 0;
    var powerFloor = (rules.routing || {}).power !== 'ceiling', weakFloor = (rules.routing || {}).weak !== 'ceiling';

    /* 2.1 弱电星形，先铺（根数少，给强电留出 300mm 间距带） */
    var weakPts = m.points.filter(function (p) { return p.kind === 'weak_outlet'; });
    if (weakPts.length && !weakBox) m.warnings.push('有网口但没有弱电箱，弱电未布线');
    if (weakPts.length && weakBox) {
      var wc = { id: 'weak', system: 'weak', label: '弱电', wireSpec: (rules.weak || {}).cableSpec || 'CAT6', conduitSpec: (rules.weak || {}).conduit || 'PVC-20', cores: 1, coreNames: ['DATA'], points: [], legs: [], length: 0, reservePerCore: 0, lengthBySpec: {} };
      weakPts.forEach(function (p) {
        var leg = m.conduitLeg({ system: 'weak', circuit: 'weak', from: weakBox, to: p, plane: weakFloor ? 'floor' : 'ceil', conduit: pickConduit(wc.conduitSpec, wc.wireSpec, 1), cores: { DATA: 1 }, legId: 'LEG' + (++legNo) });
        wc.points.push(p.id);
        if (leg) wc.legs.push(leg);
      });
      finishCircuit(wc); m.circuits.push(wc);
    }

    if (!panel) { if (m.points.some(function (p) { return p.circuit; })) m.warnings.push('没有强电箱，强电未布线'); return; }

    /* 2.2 分组 */
    var groups = {}, order = [];
    m.points.forEach(function (p) {
      if (!p.circuit) return;
      var c = cfg[p.circuit] || cfg.socket;
      var label = c && c.dedicatedPerPoint ? p.id : (p.circuitGroup || '1');
      var key = p.circuit + '-' + label;
      if (!groups[key]) { groups[key] = { id: key, type: p.circuit, cfg: c, points: [] }; order.push(key); }
      groups[key].points.push(p);
    });
    /* 从远到近敷设，长回路先占直线 */
    var list = order.map(function (k) { return groups[k]; });
    list.forEach(function (gr) {
      gr.far = Math.max.apply(null, gr.points.map(function (p) { return Math.abs(p.position[0] - panel.position[0]) + Math.abs(p.position[1] - panel.position[1]); }));
      gr.side = gr.points.reduce(function (s, p) { return s + (p.position[0] - panel.position[0]) * (panel.frame ? panel.frame.left[0] : 1) + (p.position[1] - panel.position[1]) * (panel.frame ? panel.frame.left[1] : 0); }, 0) / gr.points.length;
      gr.high = gr.points.every(function (p) { return p.z > m.ceiling / 2; });
      gr.plane = gr.type === 'lighting' || !powerFloor || gr.high ? 'ceil' : 'floor';
    });
    /* 配电箱出管位按去向从左到右排，减少箱口交叉 */
    ['ceil', 'floor'].forEach(function (pl) {
      var L = list.filter(function (g) { return g.plane === pl; }).sort(function (a, b) { return a.side - b.side; });
      L.forEach(function (g, i) { g.slotOff = Math.round((i - (L.length - 1) / 2)) * STEP; });
    });
    var od = m.craft.order; list.sort(function (a, b) { return od === 'near' ? a.far - b.far : od === 'side' ? a.side - b.side : od === 'back' ? b.side - a.side : b.far - a.far; });

    list.forEach(function (gr) {
      var c = gr.cfg, circ = { id: gr.id, system: 'power', type: gr.type, label: gr.id, wireSpec: c.wireSpec, conduitSpec: c.conduit, cores: 3, coreNames: ['L', 'N', 'PE'], plane: gr.plane, points: gr.points.map(function (p) { return p.id; }), legs: [], length: 0, reservePerCore: 0, lengthBySpec: {} };
      var head = Object.assign({}, panel, { id: panel.id + '#' + gr.id });
      if (panel.frame) {
        var t = Math.max(40, Math.min(panel.frame.len - 40, panel.frame.t + gr.slotOff)), off = t - panel.frame.t;
        head.position = [panel.position[0] + panel.frame.left[0] * off, panel.position[1] + panel.frame.left[1] * off];
        head.frame = Object.assign({}, panel.frame, { t: t });
      }
      function run(from, to, cores) {
        var nCores = Object.keys(cores).reduce(function (s, k) { return s + cores[k]; }, 0);
        var leg = m.conduitLeg({ system: 'power', circuit: gr.id, from: from, to: to, plane: gr.plane, conduit: pickConduit(c.conduit, c.wireSpec, nCores), cores: cores, legId: 'LEG' + (++legNo) });
        if (leg) { leg.from = from === head ? panel.id : from.id; circ.legs.push(leg); }
      }
      function metric(a, b) {
        var plane = gr.plane === 'ceil' ? m.ceiling : 0;
        return Math.abs(a.position[0] - b.position[0]) + Math.abs(a.position[1] - b.position[1]) + Math.abs(a.z - plane) + Math.abs(b.z - plane) + (a.room !== b.room ? 500 : 0);
      }
      /* 最小生成树：配电箱只出一根主管；每个底盒最多接 3 根管 */
      function chain(nodes, cap, cores) {
        var used = [head], deg = {}, rest = nodes.slice();
        while (rest.length) {
          var best = null;
          used.forEach(function (u) {
            if (u === head ? deg[u.id] >= 1 : (deg[u.id] || 0) >= cap) return;
            rest.forEach(function (v) { var d = metric(u, v); if (!best || d < best.d) best = { d: d, u: u, v: v }; });
          });
          if (!best) break;
          run(best.u, best.v, cores);
          deg[best.u.id] = (deg[best.u.id] || 0) + 1; deg[best.v.id] = 1;
          used.push(best.v); rest.splice(rest.indexOf(best.v), 1);
        }
      }
      if (gr.type === 'lighting') {
        var sws = gr.points.filter(function (p) { return p.kind === 'switch'; });
        var lights = gr.points.filter(function (p) { return p.kind === 'light'; });
        var other = gr.points.filter(function (p) { return p.kind !== 'switch' && p.kind !== 'light'; });
        /* 每盏灯：高位/门口开关为主控（电源进此盒），其余开关为双控副开关 */
        var main = {}, slaves = [], mainIds = {};
        lights.forEach(function (l) {
          var ctl = sws.filter(function (s) { return (s.controls || []).indexOf(l.id) >= 0; }).sort(function (a, b) { return (b.z - a.z) || (metric(a, l) - metric(b, l)); });
          if (!ctl.length) { m.warnings.push((l.room ? l.room.name : '') + '的灯 ' + l.id + ' 没有开关控制'); main[l.id] = null; return; }
          main[l.id] = ctl[0]; mainIds[ctl[0].id] = 1;
          ctl.slice(1).forEach(function (s) { slaves.push({ from: ctl[0], to: s, light: l }); });
        });
        var primaries = sws.filter(function (s) { return mainIds[s.id] || !slaves.some(function (x) { return x.to === s; }); });
        chain(primaries.concat(other, lights.filter(function (l) { return !main[l.id]; })), 3, { L: 1, N: 1, PE: 1 });
        lights.forEach(function (l) { if (main[l.id]) run(main[l.id], l, { SL: 1, N: 1, PE: 1 }); });
        /* 双控联络：甲、乙两根联络线 + 一根回来的控制线 */
        slaves.forEach(function (s) { run(s.from, s.to, { SL: 3 }); });
        circ.dualControls = slaves.map(function (s) { return { light: s.light.id, main: s.from.id, sub: s.to.id }; });
      } else chain(gr.points, 2, { L: 1, N: 1, PE: 1 });
      finishCircuit(circ);
      circ.farthestM = r3(farthest(circ, panel.id) / 1000);
      m.circuits.push(circ);
    });

    function finishCircuit(c) {
      c.wire = {};
      c.legs.forEach(function (l) {
        c.length = r3(c.length + l.length);
        c.lengthBySpec[l.conduit] = r3((c.lengthBySpec[l.conduit] || 0) + l.length);
        var rs = endReserve(rules, m.byId[l.from]) + endReserve(rules, m.byId[l.to]);
        c.reservePerCore += rs;
        Object.keys(l.cores).forEach(function (k) {
          var w = c.wire[k] || (c.wire[k] = { net: 0, reserve: 0 });
          w.net += l.length * l.cores[k]; w.reserve += rs * l.cores[k];
        });
        l.fill = r3(conduitFill(l.conduit, c.wireSpec, Object.keys(l.cores).reduce(function (s, k) { return s + l.cores[k]; }, 0)));
      });
      c.wireTotalMm = r3(Object.keys(c.wire).reduce(function (s, k) { return s + c.wire[k].net + c.wire[k].reserve; }, 0));
    }
    function farthest(c, rootId) {
      var d = {}, best = 0, changed = true; d[rootId] = 0;
      while (changed) {
        changed = false;
        c.legs.forEach(function (l) { if (d[l.from] != null && d[l.to] == null) { d[l.to] = d[l.from] + l.length; best = Math.max(best, d[l.to]); changed = true; } });
      }
      return best;
    }
  }

  /* ------------------------------------------------------------------------
   * 3. 给水（枝状，管径按 GB 50015 设计秒流量）
   * ---------------------------------------------------------------------- */
  /* [给水当量总, 单冷/单热当量, 额定流量总L/s, 单路L/s, 最低工作压力MPa] */
  var FIXTURE = {
    sink: { name: '厨房水槽', n: 1.0, n1: 0.7, q1: 0.14, q: 0.20, p: 0.10 },
    basin: { name: '洗脸盆', n: 0.75, n1: 0.5, q1: 0.10, q: 0.15, p: 0.10 },
    shower: { name: '淋浴', n: 0.75, n1: 0.5, q1: 0.10, q: 0.15, p: 0.10 },
    toilet: { name: '马桶', n: 0.5, n1: 0.5, q1: 0.10, q: 0.10, p: 0.05 },
    washer: { name: '洗衣机', n: 1.0, n1: 1.0, q1: 0.20, q: 0.20, p: 0.05 }
  };
  /* PPR S3.2 系列：外径→内径、流速上限（GB 50015-2019 表 3.7.13） */
  var PIPE = [
    { spec: 'PPR-20', od: 20, id: 14.4, vmax: 1.0 }, { spec: 'PPR-25', od: 25, id: 18.0, vmax: 1.0 },
    { spec: 'PPR-32', od: 32, id: 23.2, vmax: 1.2 }, { spec: 'PPR-40', od: 40, id: 29.0, vmax: 1.2 }
  ];
  function designFlow(list) {
    var Ng = 0, qmax = 0, sum = 0;
    list.forEach(function (f) { Ng += f.n; qmax = Math.max(qmax, f.q); sum += f.q; });
    if (!Ng) return 0;
    var U = Ng <= 1 ? 1 : (1 + 0.01939 * Math.pow(Ng - 1, 0.49)) / Math.sqrt(Ng);
    return Math.min(sum, Math.max(qmax, 0.2 * Math.min(1, U) * Ng));
  }
  /* 同一龙头的冷、热当量在共用管段上按“总当量”计，不重复相加（GB 50015 表 3.2.12 注） */
  function merged(load) {
    var by = {};
    load.forEach(function (f) { var b = by[f.pid] || (by[f.pid] = {}); b[f.side] = f; });
    return Object.keys(by).map(function (k) { var b = by[k]; return b.c && b.h ? b.c.full : (b.c || b.h); });
  }
  function velocity(q, id) { return q / 1000 / (Math.PI * id * id / 4 / 1e6); }
  function lossPerM(q, id) { return 105 * Math.pow(140, -1.85) * Math.pow(id / 1000, -4.87) * Math.pow(q / 1000, 1.85); } /* kPa/m */

  function planWater(m) {
    var rules = m.rules, floor = (rules.routing || {}).water === 'floor', half = ((rules.water || {}).mixerPortSpacingMm || 150) / 2;
    var main = m.points.find(function (p) { return p.kind === 'water_main'; }), heater = m.points.find(function (p) { return p.kind === 'water_heater'; });
    var taps = m.points.filter(function (p) { return ['mixed_tap', 'cold_tap', 'hot_tap'].indexOf(p.kind) >= 0; });
    if (!main) { if (taps.length) m.warnings.push('有用水点但没有入户总阀，给水未布管'); return; }
    var minDe = {}; ['coldSpec', 'hotSpec'].forEach(function (k) { minDe[k] = Math.max(0, PIPE.findIndex(function (p) { return p.spec === (rules.water || {})[k]; })); });

    function port(p, side) { /* side +1 左(热) -1 右(冷) */
      if (!p.frame || !side) return p.position.slice();
      return [p.position[0] + p.frame.left[0] * half * side, p.position[1] + p.frame.left[1] * half * side];
    }
    function fx(p) { return FIXTURE[p.fixture] || (p.kind === 'cold_tap' ? FIXTURE.toilet : FIXTURE.basin); }

    var hotLoad = [];
    if (heater) taps.forEach(function (p) { if (p.kind !== 'cold_tap') hotLoad.push({ n: fx(p).n1, q: fx(p).q1, pid: p.id, side: 'h', full: fx(p) }); });
    else if (taps.some(function (p) { return p.kind !== 'cold_tap'; })) m.warnings.push('有热水点但没有热水器，热水未布管');

    run('cold', { xy: port(main, 0), z: main.z, id: main.id }, taps.filter(function (p) { return p.kind !== 'hot_tap'; }).map(function (p) {
      return { id: p.id, xy: port(p, p.kind === 'mixed_tap' ? -1 : 0), z: p.z, load: [{ n: p.kind === 'mixed_tap' ? fx(p).n1 : fx(p).n, q: p.kind === 'mixed_tap' ? fx(p).q1 : fx(p).q, full: fx(p), pid: p.id, side: 'c' }], room: p.room };
    }).concat(heater ? [{ id: heater.id, xy: port(heater, -1), z: heater.z, load: hotLoad, room: heater.room, isHeater: true }] : []), floor ? m.z.coldFloor : m.z.coldCeil, minDe.coldSpec);
    if (heater && hotLoad.length) run('hot', { xy: port(heater, 1), z: heater.z, id: heater.id }, taps.filter(function (p) { return p.kind !== 'cold_tap'; }).map(function (p) {
      return { id: p.id, xy: port(p, p.kind === 'mixed_tap' ? 1 : 0), z: p.z, load: [{ n: fx(p).n1, q: fx(p).q1, pid: p.id, side: 'h', full: fx(p) }], room: p.room };
    }), floor ? m.z.hotFloor : m.z.hotCeil, minDe.hotSpec);

    function run(system, src, terms, z, minIdx) {
      if (!terms.length) return;
      var planeName = 'water', own = {};
      terms.forEach(function (t) { own[t.room.id] = 1; });
      var adj = {}, kSrc = m.node(src.xy[0], src.xy[1]), tree = [kSrc], inTree = {}; inTree[kSrc] = 1;
      var rest = terms.map(function (t) { t.k = m.node(t.xy[0], t.xy[1]); return t; });
      function link(a, b) { (adj[a] = adj[a] || {})[b] = 1; (adj[b] = adj[b] || {})[a] = 1; }
      while (rest.length) {
        var hit = rest.filter(function (t) { return inTree[t.k]; });
        if (!hit.length) {
          var path = m.search(tree, rest.map(function (t) { return t.k; }), {
            plane: planeName, own: terms.reduce(function (q, t) { q[t.id] = 1; return q; }, (function () { var q = {}; q[src.id] = 1; return q; })()), bend: 520, wallCost: 130, near: system === 'hot' ? [['cold', 1.2]] : [],
            mult: function (r, e) { return (r.type === 'bedroom' && !own[r.id] ? 3 : r.type === 'living' ? 1.1 : 1) * (e ? 9 : 1); }
          });
          if (!path) { m.warnings.push((system === 'cold' ? '冷水' : '热水') + '无法接到：' + rest.map(function (t) { return t.id; }).join('、')); break; }
          for (var i = 1; i < path.length; i++) { link(path[i - 1], path[i]); if (!inTree[path[i]]) { inTree[path[i]] = 1; tree.push(path[i]); } }
          m.noteCrossings(path, system, system, planeName);
          terms.pathStamp = (terms.pathStamp || []).concat([path]);
          hit = rest.filter(function (t) { return inTree[t.k]; });
        }
        rest = rest.filter(function (t) { return hit.indexOf(t) < 0; });
      }
      (terms.pathStamp || []).forEach(function (p) { m.stamp(planeName, system, p, 100); });
      /* 只在平行时避让；冷热在不同标高，占用表清零避免互锁 */
      m.plane(planeName).occ[0].fill(0); m.plane(planeName).occ[1].fill(0);
      (terms.pathStamp || []).forEach(function (p) { if (z > 0) m.stamp('ceil', system, p, 300); else m.stamp('floor', system, p, 100); });

      /* 有根树：自下而上累计当量 → 管径 */
      var termAt = {}; terms.forEach(function (t) { if (inTree[t.k]) (termAt[t.k] = termAt[t.k] || []).push(t); });
      var edges = [], segsAll = [];
      function important(k, parent) {
        var ns = Object.keys(adj[k] || {}).map(Number);
        if (termAt[k] || k === kSrc || ns.length !== 2) return true;
        return Math.abs(ns[0] - k) !== Math.abs(ns[1] - k);
      }
      function walk(k, parent, parentEdge, inDir) {
        var load = [];
        (termAt[k] || []).forEach(function (t) { load = load.concat(t.load); });
        var kids = Object.keys(adj[k] || {}).map(Number).filter(function (q) { return q !== parent; });
        var outs = [];
        kids.forEach(function (q) {
          var prev = k, cur = q;
          while (!important(cur, prev)) { var nx = Object.keys(adj[cur]).map(Number).filter(function (x) { return x !== prev; })[0]; prev = cur; cur = nx; }
          var e = { a: k, b: cur, parent: parentEdge, len: dist2(m.xy(k), m.xy(cur)), dir: Math.abs(q - k) === 1 ? 0 : 1 };
          edges.push(e); outs.push(e);
          e.load = walk(cur, prev, e, e.dir);
          load = load.concat(e.load);
        });
        nodeInfo[k] = { outs: outs, inEdge: parentEdge, inDir: inDir };
        return load;
      }
      var nodeInfo = {}, all = walk(kSrc, -1, null, null);
      function size(load, floorIdx) {
        var q = designFlow(merged(load)), i = floorIdx || minIdx;
        while (i < PIPE.length - 1 && velocity(q, PIPE[i].id) > PIPE[i].vmax) i++;
        return { q: r3(q), pipe: PIPE[i], idx: i, v: r3(velocity(q, PIPE[i].id)), loss: lossPerM(q, PIPE[i].id) };
      }
      edges.forEach(function (e) { e.s = size(e.load); });
      var c = { id: system, system: system, label: system === 'cold' ? '冷水' : '热水', points: terms.map(function (t) { return t.id; }), length: 0, lengthBySpec: {}, conduitSpec: null, reservePerCore: 0, cores: 1, edges: [], paths: [] };
      function emit(from, to, spec, surface, role, extra) {
        var L = m.seg(Object.assign({ system: system, circuit: system, spec: spec, from: from, to: to, surface: surface, role: role }, extra || {}));
        c.length = r3(c.length + L); c.lengthBySpec[spec] = r3((c.lengthBySpec[spec] || 0) + L);
        return L;
      }
      function fit(type, spec, xy, zz, note) { m.fittings.push({ type: type, spec: spec, system: system, position: [xy[0], xy[1], zz], note: note || '' }); }

      function chaseXY(k, real) {
        var xy = real || m.xy(k), p = m.points.find(function (q) { return q.id === src.id && k === kSrc; }) || m.points.find(function (q) { return (termAt[k] || []).some(function (t) { return t.id === q.id; }); });
        if (!m.slots.list) m.slots.list = [];
        var tz = k === kSrc ? src.z : (termAt[k] || [{ z: 0 }])[0].z; m.slots.list.push({ x: xy[0], y: xy[1], lo: Math.min(tz, z), hi: Math.max(tz, z) });
        return p && p.frame ? [xy[0] - p.frame.inward[0] * CHASE, xy[1] - p.frame.inward[1] * CHASE] : xy;
      }
      var root = size(all), sxy = m.xy(kSrc), swy = chaseXY(kSrc, src.xy);
      c.designFlow = root.q; c.trunkSpec = root.pipe.spec;
      emit([swy[0], swy[1], src.z], [swy[0], swy[1], z], root.pipe.spec, 'wall', 'riser', { flowLps: root.q, velocity: root.v });
      emit([swy[0], swy[1], z], [sxy[0], sxy[1], z], root.pipe.spec, 'wall', 'jog');
      if (nodeInfo[kSrc].outs.length === 1) fit('elbow', root.pipe.spec, sxy, z); else if (nodeInfo[kSrc].outs.length > 1) fit('tee', root.pipe.spec, sxy, z);
      var srcLoss = Math.abs(z - src.z) / 1000 * root.loss;
      edges.forEach(function (e) {
        var a = m.xy(e.a), b = m.xy(e.b);
        emit([a[0], a[1], z], [b[0], b[1], z], e.s.pipe.spec, z > 0 ? 'ceiling' : 'floor', 'run', { flowLps: e.s.q, velocity: e.s.v });
        var up = e.parent ? e.parent.s : root;
        if (up.pipe !== e.s.pipe) fit('reducer', up.pipe.spec + '×' + e.s.pipe.od, a, z);
        for (var i = 1; i < Math.ceil(e.len / 4000); i++) fit('coupling', e.s.pipe.spec, [a[0] + (b[0] - a[0]) * i / Math.ceil(e.len / 4000), a[1] + (b[1] - a[1]) * i / Math.ceil(e.len / 4000)], z);
        e.cum = (e.parent ? e.parent.cum : srcLoss) + e.len / 1000 * e.s.loss;
      });
      Object.keys(nodeInfo).forEach(function (key) {
        var k = Number(key), n = nodeInfo[k], ts = termAt[k] || [], xy = m.xy(k);
        if (k === kSrc) return;
        var spec = n.inEdge.s.pipe.spec, ports = 1 + n.outs.length + ts.length;
        if (ports === 2) { if (ts.length || n.outs[0].dir !== n.inDir) fit('elbow', spec, xy, z); }
        for (var i = 0; i < ports - 2; i++) fit('tee', spec, xy, z);
      });
      terms.forEach(function (t) {
        if (!inTree[t.k]) return;
        var xy = m.xy(t.k), sz = size(t.load), inE = nodeInfo[t.k].inEdge;
        if (inE && inE.s.pipe !== sz.pipe) fit('reducer', inE.s.pipe.spec + '×' + sz.pipe.od, xy, z);
        var wy = chaseXY(t.k, t.xy);
        emit([xy[0], xy[1], z], [wy[0], wy[1], z], sz.pipe.spec, 'wall', 'jog');
        emit([wy[0], wy[1], z], [wy[0], wy[1], t.z], sz.pipe.spec, 'wall', 'riser', { flowLps: sz.q, velocity: sz.v, pointId: t.id });
        c.paths.push({ pointId: t.id, isHeater: !!t.isHeater, lossKPa: r3(((inE ? inE.cum : srcLoss) + Math.abs(t.z - z) / 1000 * sz.loss) * 1.3), riseM: r3((t.z - src.z) / 1000), spec: sz.pipe.spec });
      });
      c.maxVelocity = Math.max.apply(null, m.segments.filter(function (s) { return s.circuit === system; }).map(function (s) { return s.velocity || 0; }));
      m.circuits.push(c);
    }
  }

  /* ------------------------------------------------------------------------
   * 4. 地暖：最小费用流分配互不交叉的引管走廊 + 生成树环绕成回折盘管
   * ---------------------------------------------------------------------- */
  var heatCache = {};
  function planHeating(m) {
    /* 多组排布参数各算一遍，取“无未接通 > 无弯曲半径不足 > 覆盖最全”的一组 */
    var sets = [{ k: 3, far: 700, turn: 1500, dir: 700 }, { k: 1.5, far: 500, turn: 4000, dir: 700 }, { k: 3, far: 900, turn: 4000, dir: 1200 }, { k: 1.5, far: 1200, turn: 1500, dir: 400 }, { k: 6, far: 500, turn: 6000, dir: 1500 }, { k: 2, far: 700, turn: 3000, dir: 2500 }];
    /* 还有接不通的房间时，把引管走廊网格错开几十毫米再试；尺寸不是 200 倍数的房间需要 */
    [[50, 0], [0, 50], [50, 50], [100, 0], [0, 100], [100, 100], [150, 50], [50, 150]].forEach(function (o) { sets.push({ k: 3, far: 700, turn: 1500, dir: 700, ox: o[0], oy: o[1] }); });
    /* 地暖只取决于房间、墙、门、点位和地暖参数；切换走线工艺、改价格时直接复用 */
    var H = m.house, key = JSON.stringify([m.rooms.map(function (r) { return [r.id, r.name, r.polygon, r.type, r.heating]; }), H.walls, H.openings, H.fixedFurniture, H.noGoZones, m.points.map(function (p) { return [p.id, p.kind, p.position, p.z]; }), m.rules.heating, m.rules.buildUp, (m.rules.reserve || {}).manifoldEndMm]);
    if (heatCache.key === key) { Object.assign(m, JSON.parse(heatCache.val)); return; }
    var best = null;
    for (var i = 0; i < sets.length; i++) {
      if (i >= 6 && best && best.un === 0) break;
      m.segments = []; m.circuits = []; m.crossings = []; m.warnings = []; m.segNo = 0; m.heating = null;
      heatingOnce(m, sets[i]);
      var h = m.heating; if (!h || !h.loops.length) return;
      var ids = {}; h.loops.forEach(function (l) { ids[l.id] = 1; });
      var cl = clashes({ segments: m.segments, heatingLoops: h.loops }).length, un = h.unserved.length + m.warnings.length, gap = connected({ segments: m.segments }).length;
      var sc = (un + gap) * 1000 + cl * 500 + h.sharp * 100 + (h.tight || 0) * 10 + (h.rooms || []).reduce(function (q, r) { return q + (1 - r.coverage) * 20; }, 0);
      if (!best || sc < best.sc) best = { sc: sc, un: un + cl + gap, segments: m.segments, circuits: m.circuits, crossings: m.crossings, warnings: m.warnings, segNo: m.segNo, heating: h };
      if (sc < 8) break;
    }
    delete best.sc; delete best.un; heatCache = { key: key, val: JSON.stringify(best) }; Object.assign(m, best);
  }
  function heatingOnce(m, tune) {
    var rules = m.rules, H = rules.heating || {}, s = H.spacingMm || 200;
    var spec = H.pipeSpec || 'PE-RT-20', od = parseInt((/(\d+)$/.exec(spec) || [0, 20])[1], 10), Rmin = 8 * od;
    var LP = 100, GP = 2 * LP, z = m.z.heating, maxLoop = H.maxLoopLengthMm || 100000, target = H.targetCoilMm || 70000;
    var mfs = m.points.filter(function (p) { return p.kind === 'manifold' && p.frame; });
    var heated = m.rooms.filter(function (r) { return r.heating; });
    var out = { loops: [], unserved: [], sharp: 0, minRadius: Rmin };
    m.heating = out;
    var jobs = [];
    if (!heated.length) return;
    if (!mfs.length) { m.warnings.push('开启了地暖但没有分集水器'); return; }
    var cell = 2 * s;
    var solids = (m.house.fixedFurniture || []).map(function (f) { return { b: bounds(f.polygon), pad: 40 }; })
      .concat((m.house.noGoZones || []).filter(function (n) { return n.polygon; }).map(function (n) { return { b: bounds(n.polygon), pad: 100, hard: true }; }));

    /* 4.1 房间盘管方格（每格 2×间距，一去一回两根管） */
    heated.forEach(function (r) {
      var W = r.b.x1 - r.b.x0, D = r.b.y1 - r.b.y0, nx = Math.floor((W - 60) / cell), ny = Math.floor((D - 60) / cell);
      r.cells = {}; r.nx = nx; r.ny = ny; r.ox = r.b.x0 + (W - nx * cell) / 2; r.oy = r.b.y0 + (D - ny * cell) / 2;
      var n = 0;
      for (var j = 0; j < ny; j++) for (var i = 0; i < nx; i++) {
        var c = { i: i, j: j, x0: r.ox + i * cell, y0: r.oy + j * cell }; c.x1 = c.x0 + cell; c.y1 = c.y0 + cell;
        if (!inRoom(r.polygon, c.x0 + 5, c.y0 + 5, 0) || !inRoom(r.polygon, c.x1 - 5, c.y0 + 5, 0) || !inRoom(r.polygon, c.x0 + 5, c.y1 - 5, 0) || !inRoom(r.polygon, c.x1 - 5, c.y1 - 5, 0)) continue;
        if (solids.some(function (o) { return c.x0 + s / 2 < o.b.x1 + o.pad && c.x1 - s / 2 > o.b.x0 - o.pad && c.y0 + s / 2 < o.b.y1 + o.pad && c.y1 - s / 2 > o.b.y0 - o.pad; })) continue;
        r.cells[i + ',' + j] = c; n++;
      }
      r.nCells = n;
      r.k = n ? Math.max(1, Math.ceil(n * 4 * s / target)) : 0;
      if (!n) out.unserved.push({ room: r.name, reason: '房间太小或被固定柜体占满' });
    });

    /* 4.2 引管走廊网格 */
    var gx0 = m.g.x0 - (tune.ox || 0), gy0 = m.g.y0 - (tune.oy || 0), NX = Math.ceil((m.g.x1 - gx0) / GP) + 1, NY = Math.ceil((m.g.y1 - gy0) / GP) + 1;
    var nodes = new Array(NX * NY);
    for (var j = 0; j < NY; j++) for (var i = 0; i < NX; i++) {
      var x = gx0 + 100 + i * GP, y = gy0 + 100 + j * GP, r = null;
      for (var q = 0; q < m.rooms.length; q++) if (inRoom(m.rooms[q].polygon, x, y, 100)) { r = m.rooms[q]; break; }
      if (!r || solids.some(function (o) { return o.hard && x > o.b.x0 - 150 && x < o.b.x1 + 150 && y > o.b.y0 - 150 && y < o.b.y1 + 150; })) continue;
      nodes[j * NX + i] = { k: j * NX + i, x: x, y: y, room: r, wd: edgeDist(r.polygon, x, y), e: [] };
    }
    var framed = m.points.filter(function (p) { return p.frame && p.kind !== 'manifold'; });
    function wallBetween(a, b) {
      if (framed.some(function (p) {
        var vx = b.x - a.x, vy = b.y - a.y, L = Math.hypot(vx, vy), t = ((p.position[0] - a.x) * vx + (p.position[1] - a.y) * vy) / L;
        return t > -20 && t < L + 20 && Math.abs((p.position[0] - a.x) * vy - (p.position[1] - a.y) * vx) / L < 160;
      })) return -1;
      var n = Math.max(2, Math.round((Math.abs(a.x - b.x) + Math.abs(a.y - b.y)) / STEP)), type = 0;
      for (var t = 1; t < n; t++) {
        for (var o = -1; o <= 1; o += 2) {
          var px = a.x + (b.x - a.x) * t / n + (a.x === b.x ? o * 50 : 0), py = a.y + (b.y - a.y) * t / n + (a.y === b.y ? o * 50 : 0);
          var k = m.node(px, py);
          if (m.g.room[k] >= 0) continue;
          if (!m.g.pass[k] || m.g.pass[k] !== (a.y === b.y ? 1 : 2)) return -1;
          type = Math.max(type, m.g.wall[k] === 2 ? 2 : 1);
        }
      }
      return type;
    }
    nodes.forEach(function (a) {
      if (!a) return;
      [[1, 0], [0, 1]].forEach(function (d) {
        for (var t = 1; t <= 4; t++) {
          var ni = a.k % NX + d[0] * t, nj = ((a.k / NX) | 0) + d[1] * t;
          if (ni >= NX || nj >= NY) return;
          var b = nodes[nj * NX + ni];
          if (!b) continue;
          if (b.room === a.room) { if (t === 1) add(a, b, GP, 0); return; }
          var w = wallBetween(a, b);
          if (w >= 0) add(a, b, t * GP, w);
          return;
        }
      });
    });
    function add(a, b, L, w) {
      a.e.push({ to: b, L: L, w: w, dir: a.x !== b.x ? 0 : 1 }); b.e.push({ to: a, L: L, w: w, dir: a.x !== b.x ? 0 : 1 });
    }
    function stepCost(e, dest) {
      var r = e.to.room, own = dest && r === dest;
      var f = own ? 1 : r.type === 'bathroom' ? 3.5 : r.type === 'bedroom' ? 3 : 1;
      return e.L * f * (e.to.wd < 420 ? 0.82 : 1) + (e.w === 2 ? 500 : 0);
    }

    /* 4.3 分集水器出口排 */
    mfs.forEach(function (mf) {
      var inn = mf.frame.inward, lf = mf.frame.left; mf.ports = []; mf.block = {};
      var best = Infinity;
      nodes.forEach(function (n) {
        if (!n || n.room !== mf.room) return;
        var d = (n.x - mf.position[0]) * inn[0] + (n.y - mf.position[1]) * inn[1], t = (n.x - mf.position[0]) * lf[0] + (n.y - mf.position[1]) * lf[1];
        n._d = d; n._t = t;
        if (d >= 440 && Math.abs(t) < 1500) best = Math.min(best, d);
      });
      nodes.forEach(function (n) {
        if (!n || n.room !== mf.room) return;
        if (Math.abs(n._d - best) < 1 && Math.abs(n._t) < 1500) mf.ports.push({ n: n, t: n._t });
        else if (n._d < best && Math.abs(n._t) < 1500) n.fan = mf;
      });
      mf.depth = best;
    });
    var cap = H.maxBranches || 8;

    /* 4.4 分区：大房间沿长边切成 k 带，每带一路 */
    var zones = [];
    heated.forEach(function (r) {
      if (!r.k) return;
      var alongX = r.nx >= r.ny;
      for (var k = 0; k < r.k; k++) zones.push({ room: r, k: k, id: r.id + '-H' + (k + 1), inBand: (function (k) {
        return function (x, y) { var t = alongX ? (x - r.b.x0) / (r.b.x1 - r.b.x0) : (y - r.b.y0) / (r.b.y1 - r.b.y0); return Math.min(r.k - 1, Math.max(0, Math.floor(t * r.k))) === k; };
      })(k) });
    });
    if (zones.length > cap * mfs.length) {
      m.warnings.push('需要 ' + zones.length + ' 路地暖，' + mfs.length + ' 台分集水器最多接 ' + cap * mfs.length + ' 路，请增加分集水器');
    }

    /* 最小费用流（节点容量 1 ⇒ 走廊互不交叉） */
    function flow(zs) {
      var N = NX * NY, V = 2 * N + mfs.length + zs.length + 2, S = V - 2, T = V - 1, E = [], G = [];
      for (var i = 0; i < V; i++) G.push([]);
      function arc(a, b, c, w) { G[a].push(E.length); E.push({ to: b, c: c, w: w }); G[b].push(E.length); E.push({ to: a, c: 0, w: -w }); }
      nodes.forEach(function (n) {
        if (!n || n.fan) return;
        arc(2 * n.k, 2 * n.k + 1, 1, 0);
        n.e.forEach(function (e) { if (!e.to.fan) arc(2 * n.k + 1, 2 * e.to.k, 1, stepCost(e)); });
      });
      mfs.forEach(function (mf, i) { arc(S, 2 * N + i, cap, 0); mf.ports.forEach(function (p) { arc(2 * N + i, 2 * p.n.k, 1, Math.abs(p.t) * tune.k + Math.max(0, Math.abs(p.t) - tune.far) * 10); }); });
      zs.forEach(function (z, i) {
        var v = 2 * N + mfs.length + i; arc(v, T, 1, 0);
        nodes.forEach(function (n) { if (n && !n.fan && n.room === z.room && (z.goal ? z.goal[n.k] : z.inBand(n.x, n.y))) arc(2 * n.k + 1, v, 1, z.goal ? 0 : Math.min(600, n.wd) * 0.1); });
      });
      var pot = new Float64Array(V), got = 0;
      for (;;) {
        var D = new Float64Array(V).fill(Infinity), pe = new Int32Array(V).fill(-1), h = new Heap(); D[S] = 0; h.push(0, S);
        var done = new Uint8Array(V);
        while (h.k.length) {
          var u = h.pop(); if (done[u]) continue; done[u] = 1;
          for (var a = 0; a < G[u].length; a++) {
            var e = E[G[u][a]]; if (!e.c) continue;
            var nd = D[u] + e.w + pot[u] - pot[e.to];
            if (nd < D[e.to] - 1e-7) { D[e.to] = nd; pe[e.to] = G[u][a]; h.push(nd, e.to); }
          }
        }
        if (D[T] === Infinity) break;
        for (var v = 0; v < V; v++) if (D[v] < Infinity) pot[v] += D[v];
        for (var t = T; t !== S; t = E[pe[t] ^ 1].to) { E[pe[t]].c--; E[pe[t] ^ 1].c++; }
        got++;
      }
      /* 取回路径 */
      var res = [];
      mfs.forEach(function (mf, i) {
        G[2 * N + i].forEach(function (a) {
          if ((a & 1) || E[a].c) return;
          var v = E[a].to, path = [], zone = null;
          for (;;) {
            var n = nodes[v >> 1]; path.push(n);
            var nxt = null; G[2 * n.k + 1].forEach(function (b) { if (!(b & 1) && E[b].c === 0) nxt = E[b].to; });
            if (nxt == null) break;
            if (nxt >= 2 * N) { zone = zs[nxt - 2 * N - mfs.length]; break; }
            v = nxt;
          }
          if (zone) res.push({ mf: mf, zone: zone, path: path });
        });
      });
      return res;
    }

    /* 单条走廊拉直：其他走廊固定，转弯代价 + 最小直段 */
    function straighten(rts) {
      var busy = {}; rts.forEach(function (r) { r.path.forEach(function (n) { busy[n.k] = r; }); });
      for (var pass = 0; pass < 2; pass++) rts.forEach(function (rt) {
        var goal = rt.path[rt.path.length - 1], start = rt.path[0], best = {}, h = new Heap(), st = [];
        function push(n, dir, run, c, from) {
          var key = n.k + '|' + dir + '|' + run;
          if (best[key] != null && best[key] <= c) return; best[key] = c;
          st.push({ n: n, dir: dir, run: run, c: c, from: from }); h.push(c, st.length - 1);
        }
        var perp = Math.abs(rt.mf.frame.inward[0]) > 0.5 ? 0 : 1;
        push(start, perp, 1, 0, -1);
        var end = -1;
        while (h.k.length) {
          var q = h.pop(), s0 = st[q]; if (best[s0.n.k + '|' + s0.dir + '|' + s0.run] < s0.c) continue;
          if (s0.n === goal) { end = q; break; }
          s0.n.e.forEach(function (e) {
            if (e.to.fan || (busy[e.to.k] && busy[e.to.k] !== rt)) return;
            if (e.dir !== s0.dir && e.w) return;
            var turn = e.dir !== s0.dir;
            push(e.to, e.dir, turn ? 1 : Math.min(3, s0.run + 1), s0.c + stepCost(e, rt.zone.room) + (turn ? tune.dir + (s0.run < 2 ? tune.turn : 0) : 0), q);
          });
        }
        if (end < 0) return;
        rt.path.forEach(function (n) { delete busy[n.k]; });
        rt.path = []; for (var c = end; c >= 0; c = st[c].from) rt.path.push(st[c].n);
        rt.path.reverse().forEach(function (n) { busy[n.k] = rt; });
      });
    }

    /* 给定走廊，算各房间剩余方格的连通块 */
    function freeCells(rts, room) {
      var rects = [];
      rts.forEach(function (rt) { rt.path.forEach(function (n, i) {
        if (n.room !== room) { var p = rt.path[i - 1]; if (!p || p.room !== room) return; }
        rects.push([n.x - LP, n.y - LP, n.x + LP, n.y + LP]);
      }); });
      mfs.forEach(function (mf) {
        var used = rts.filter(function (r) { return r.mf === mf; }); if (mf.room !== room || !used.length) return;
        var ts = used.map(function (r) { return (r.path[0].x - mf.position[0]) * mf.frame.left[0] + (r.path[0].y - mf.position[1]) * mf.frame.left[1]; }).concat([-used.length * 50, used.length * 50]);
        var t0 = Math.min.apply(null, ts) - 80, t1 = Math.max.apply(null, ts) + 80, f = mf.frame, p = mf.position;
        var c = [[p[0] + f.left[0] * t0, p[1] + f.left[1] * t0], [p[0] + f.left[0] * t1 + f.inward[0] * mf.depth, p[1] + f.left[1] * t1 + f.inward[1] * mf.depth]];
        rects.push([Math.min(c[0][0], c[1][0]), Math.min(c[0][1], c[1][1]), Math.max(c[0][0], c[1][0]), Math.max(c[0][1], c[1][1])]);
      });
      var free = {};
      Object.keys(room.cells).forEach(function (k) {
        var c = room.cells[k];
        if (!rects.some(function (q) { return c.x0 < q[2] - 1 && c.x1 > q[0] + 1 && c.y0 < q[3] - 1 && c.y1 > q[1] + 1; })) free[k] = c;
      });
      return free;
    }
    function comps(free) {
      var seen = {}, res = [];
      Object.keys(free).forEach(function (k) {
        if (seen[k]) return; var st = [k], comp = []; seen[k] = 1;
        while (st.length) {
          var c = free[st.pop()]; comp.push(c);
          [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (d) { var q = (c.i + d[0]) + ',' + (c.j + d[1]); if (free[q] && !seen[q]) { seen[q] = 1; st.push(q); } });
        }
        res.push(comp);
      });
      return res.sort(function (a, b) { return b.length - a.length; });
    }

    /* 走廊末端 → 盘管入口格：末端正对的格子边 */
    var SIDES = [[1, 0], [0, 1], [-1, 0], [0, -1]];
    function rootsFor(rt, free) {
      var res = [], seen = {};
      for (var q = rt.path.length - 1; q >= 0; q--) {
        var E = rt.path[q]; if (E.room !== rt.zone.room) break;
        var prev = rt.path[q - 1], hd = prev ? [Math.sign(E.x - prev.x), Math.sign(E.y - prev.y)] : rt.mf.frame.inward.map(Math.round);
        Object.keys(free).forEach(function (k) {
          var c = free[k], cx = (c.x0 + c.x1) / 2, cy = (c.y0 + c.y1) / 2;
          if (Math.abs(cx - E.x) > cell * 1.6 + 200 || Math.abs(cy - E.y) > cell * 1.6 + 200) return;
          SIDES.forEach(function (d, si) {
            if (free[(c.i + d[0]) + ',' + (c.j + d[1])]) return;
            var mx = cx + d[0] * cell / 2, my = cy + d[1] * cell / 2, vx = mx - E.x, vy = my - E.y;
            var fwd = -(vx * d[0] + vy * d[1]);           /* 沿进入方向的距离 */
            if (fwd < -5) return;
            var lat = Math.abs(vx * d[1]) + Math.abs(vy * d[0]);
            var turn = -(hd[0] * d[0] + hd[1] * d[1]);     /* 1 正对，0 侧转，-1 掉头 */
            if (turn < -0.5 || lat > fwd + 160) return;
            var key = q + '|' + k + '|' + si; if (seen[key]) return; seen[key] = 1;
            res.push({ cell: c, side: d, end: q, cost: fwd + lat * 1.6 + (1 - turn) * 260 + (rt.path.length - 1 - q) * 60 });
          });
        });
      }
      return res.sort(function (a, b) { return a.cost - b.cost; });
    }

    var routes = flow(zones); straighten(routes);
    /* 若某路末端被别的走廊隔在小碎块里，把它的目标改到本房间最大的空闲块旁重算 */
    for (var iter = 0; iter < 5; iter++) {
      var bad = false;
      heated.forEach(function (r) {
        var mine = routes.filter(function (t) { return t.zone.room === r; }); if (!mine.length) return;
        var cs = comps(freeCells(routes, r)).filter(function (c) { return c.length >= Math.max(3, r.nCells * 0.12); }), covered = {};
        mine.forEach(function (rt) {
          var rs = rootsFor(rt, freeCells(routes, r)); rt._ci = -1;
          if (rs.length) cs.forEach(function (c, i) { if (c.indexOf(findCell(c, rs[0].cell)) >= 0 && rs[0]) rt._ci = i; });
          if (rt._ci >= 0) covered[rt._ci] = (covered[rt._ci] || 0) + 1;
        });
        /* 末端贴墙、被同房间另一路引管挡在外面：要求它伸到房间里侧，两路自动换位 */
        var fr = freeCells(routes, r);
        mine.forEach(function (rt) {
          if (rt.zone.deep || rootsFor(rt, fr).some(function (q) { return clearLink(rt, q); })) return;
          var g2 = {}, any = 0; nodes.forEach(function (n) { if (n && !n.fan && n.room === r && n.wd >= 450 && rt.zone.inBand(n.x, n.y)) { g2[n.k] = 1; any++; } });
          if (any) { rt.zone.goal = g2; rt.zone.deep = true; bad = true; }
        });
        if (bad) return;
        cs.forEach(function (c, i) {
          if (covered[i]) return;
          var cand = mine.filter(function (t) { return t._ci < 0 || covered[t._ci] > 1; })[0]; if (!cand) return;
          var goal = {}; nodes.forEach(function (n) { if (n && !n.fan && n.room === r && c.some(function (q) { return Math.abs((q.x0 + q.x1) / 2 - n.x) < cell && Math.abs((q.y0 + q.y1) / 2 - n.y) < cell; })) goal[n.k] = 1; });
          cand.zone.goal = goal; bad = true; if (cand._ci >= 0) covered[cand._ci]--; covered[i] = 1; cand._ci = i;
        });
      });
      if (!bad) break;
      var again = flow(zones); if (again.length < routes.length) break;
      routes = again; straighten(routes);
    }
    function findCell(c, q) { return c.find(function (x) { return x.i === q.i && x.j === q.j; }); }
    zones.forEach(function (zn) { if (!routes.some(function (r) { return r.zone === zn; })) out.unserved.push({ room: zn.room.name, loop: zn.id, reason: '引管走廊排不开' }); });

    /* 4.5 房间内把空闲方格分给各路（按带优先、短者先长） */
    routes.forEach(function (rt) { rt.region = null; });
    heated.forEach(function (r) {
      var mine = routes.filter(function (t) { return t.zone.room === r; }); if (!mine.length) return;
      var free = freeCells(routes, r), owner = {};
      mine.forEach(function (rt) { rt._nc = rootsFor(rt, free).filter(function (q) { return clearLink(rt, q); }).length; });
      mine.sort(function (a, b) { return a._nc - b._nc; });
      mine.forEach(function (rt) {
        var c = rootsFor(rt, free).filter(function (q) { return !owner[q.cell.i + ',' + q.cell.j]; });
        /* 入口连线不得碰到别的走廊 */
        var pick = c.find(function (q) { return clearLink(rt, q); }) || null;
        if (!pick) return;
        rt.root = pick; rt.region = {}; rt.region[pick.cell.i + ',' + pick.cell.j] = pick.cell; owner[pick.cell.i + ',' + pick.cell.j] = rt; rt.n = 1;
        rt.path = rt.path.slice(0, pick.end + 1);
        rt.leadLen = rt.path.reduce(function (s0, n, i) { return s0 + (i ? Math.abs(n.x - rt.path[i - 1].x) + Math.abs(n.y - rt.path[i - 1].y) : mfDepth(rt)); }, 0) * 2 + 2 * Math.abs(rt.mf.z - z);
      });
      var act = mine.filter(function (t) { return t.region; });
      function take(f) { var q = f.i + ',' + f.j; if (owner[q]) return; cur.region[q] = f; owner[q] = cur; cur.n++; }
      var cur = null;
      for (var phase = 0; phase < 2; phase++) {
        var grew = true;
        while (grew) {
          grew = false;
          act.sort(function (a, b) { return (a.n * 4 * s + a.leadLen) - (b.n * 4 * s + b.leadLen); });
          for (var a = 0; a < act.length && !grew; a++) {
            var rt = cur = act[a]; if (rt.n * 4 * s + rt.leadLen + 1000 > maxLoop - 4 * s) continue;
            var best = null;
            Object.keys(rt.region).forEach(function (k) {
              var c = rt.region[k];
              SIDES.forEach(function (d) {
                var q = (c.i + d[0]) + ',' + (c.j + d[1]), f = free[q]; if (!f || owner[q]) return;
                if (c === rt.root.cell && d[0] === rt.root.side[0] && d[1] === rt.root.side[1]) return;
                if (!phase && !rt.zone.inBand((f.x0 + f.x1) / 2, (f.y0 + f.y1) / 2)) return;
                var nb = SIDES.reduce(function (t, e) { return t + (rt.region[(f.i + e[0]) + ',' + (f.j + e[1])] ? 1 : 0); }, 0);
                var score = nb * 3 - (Math.abs(f.i - rt.root.cell.i) + Math.abs(f.j - rt.root.cell.j)) * 0.2;
                if (!best || score > best.score) best = { score: score, q: q, f: f, d: d };
              });
            });
            if (best) {
              take(best.f); grew = true;
              /* 整行一起长，避免两路在交界行一格一格交错 */
              [1, -1].forEach(function (sg) {
                for (var h = 1; h < 60; h++) {
                  var i2 = best.f.i + best.d[1] * sg * h, j2 = best.f.j + best.d[0] * sg * h, q2 = i2 + ',' + j2, f2 = free[q2];
                  if (!f2 || owner[q2] || !rt.region[(i2 - best.d[0]) + ',' + (j2 - best.d[1])]) break;
                  if (!phase && !rt.zone.inBand((f2.x0 + f2.x1) / 2, (f2.y0 + f2.y1) / 2)) break;
                  if (rt.n * 4 * s + rt.leadLen + 1000 > maxLoop - 4 * s) break;
                  take(f2);
                }
              });
            }
          }
        }
      }
      r.heatCells = Object.keys(owner).length;
      r.leadCells = r.nCells - Object.keys(free).length;
      act.forEach(function (rt) { rt.ok = true; });
      mine.filter(function (t) { return !t.region; }).forEach(function (t) { out.unserved.push({ room: r.name, loop: t.zone.id, reason: '走廊末端没有可铺区域' }); });
    });
    routes = routes.filter(function (r) { return r.ok; });
    function mfDepth(rt) { return rt.mf.depth; }
    function clearLink(rt, q) {
      var E = rt.path[q.end], M = [(q.cell.x0 + q.cell.x1) / 2 + q.side[0] * cell / 2, (q.cell.y0 + q.cell.y1) / 2 + q.side[1] * cell / 2];
      return !routes.some(function (o) {
        return o !== rt && o.path.some(function (n) { for (var t = 0; t <= 1; t += 0.2) if (Math.hypot(E.x + (M[0] - E.x) * t - n.x, E.y + (M[1] - E.y) * t - n.y) < 170) return true; return false; });
      });
    }

    /* 4.6 生成真实管线 */
    mfs.forEach(function (mf) {
      var mine = routes.filter(function (r) { return r.mf === mf; });
      function tOf(r) { return (r.path[0].x - mf.position[0]) * mf.frame.left[0] + (r.path[0].y - mf.position[1]) * mf.frame.left[1]; }
      mine.sort(function (a, b) { return tOf(a) - tOf(b); });
      var pitch = 50, n2 = mine.length * 2;
      mine.forEach(function (rt, i) {
        rt.riser = [0, 1].map(function (h) { var t = (i * 2 + h - (n2 - 1) / 2) * pitch; return [mf.position[0] + mf.frame.left[0] * t, mf.position[1] + mf.frame.left[1] * t]; });
      });
    });

    routes.forEach(function (rt) {
      var lf = rt.mf.frame.left, inn = rt.mf.frame.inward;
      var rc = rt.root.cell, sd = rt.root.side, rc0 = rc.i + ',' + rc.j;
      /* 候选盘法逐个生成真实圆弧，选“弯曲半径不足”的处数最少的；仍不足时去掉最里面的小死角格 */
      function variants(region) {
        var b = null;
        [1, -1].forEach(function (hand) { [0, 1, 2].forEach(function (ord) {
          var c = buildCoil(region, hand, ord); c.score = c.stat.sharp * 50 + (c.stat.tight || 0) * 10 + c.leaves;
          if (!b || c.score < b.score) b = c;
        }); });
        return b;
      }
      var bestC = variants(rt.region);
      for (var drop = 0; drop < Math.max(2, rt.n * 0.12) && (bestC.stat.tightAt || []).length; drop++) {
        var cand = null, near = {};
        bestC.stat.tightAt.forEach(function (q) { Object.keys(rt.region).forEach(function (k) { var c = rt.region[k]; if (k !== rc0 && Math.abs((c.x0 + c.x1) / 2 - q[1]) < cell * 1.3 && Math.abs((c.y0 + c.y1) / 2 - q[2]) < cell * 1.3) near[k] = 1; }); });
        Object.keys(near).forEach(function (k) {
          var g = Object.assign({}, rt.region); delete g[k];
          if (!whole(g)) return;
          var v = variants(g); v.key = k; if (!cand || v.score < cand.score) cand = v;
        });
        if (!cand || cand.score >= bestC.score) break;
        delete rt.region[cand.key]; rt.n--; rt.zone.room.heatCells--; bestC = cand;
      }
      function whole(g) {
        var st = [rc0], seen = {}, n = 0; seen[rc0] = 1;
        while (st.length) { var c = g[st.pop()]; n++; SIDES.forEach(function (d) { var q = (c.i + d[0]) + ',' + (c.j + d[1]); if (g[q] && !seen[q]) { seen[q] = 1; st.push(q); } }); }
        return n === Object.keys(g).length;
      }
      var prims = bestC.prims, rl = bestC.rl, rr = bestC.rr, leaves = bestC.leaves;
      function buildCoil(region, hand, ord) {
      var tree = {}, leaves = 0, stat = { sharp: 0 };
      (function () {
          var c0 = rc, h0 = [-sd[0], -sd[1]];
          var V = {}, stack = [{ c: c0, h: h0, k: 0 }]; V[rc0] = 1;
          while (stack.length) {
            var f = stack[stack.length - 1];
            if (f.k > 2) { if (!f.child) leaves++; stack.pop(); continue; }
            var R0 = [f.h[1] * hand, -f.h[0] * hand], S0 = f.h, L0 = [-f.h[1] * hand, f.h[0] * hand];
            var o = (ord === 0 ? [R0, S0, L0] : ord === 1 ? [S0, R0, L0] : (f.c === c0 ? [S0, R0, L0] : [R0, S0, L0]))[f.k]; f.k++;
            var q = (f.c.i + o[0]) + ',' + (f.c.j + o[1]);
            if (!region[q] || V[q]) continue;
            V[q] = 1; f.child = true;
            tree[f.c.i + ',' + f.c.j + '>' + o] = 1; tree[q + '>' + [-o[0], -o[1]]] = 1;
            stack.push({ c: region[q], h: o, k: 0 });
          }
      })();
      /* 环绕生成树一圈（细格中心连线），在入口边剪开 */
      var next = {};
      function fk(c, u, v) { return (2 * c.i + u) + ',' + (2 * c.j + v); }
      function lk(a, b) { (next[a] = next[a] || []).push(b); (next[b] = next[b] || []).push(a); }
      Object.keys(region).forEach(function (k) {
        var c = region[k];
        SIDES.forEach(function (d) {
          var has = tree[k + '>' + d], A, B;
          if (d[0]) { var u = d[0] > 0 ? 1 : 0; A = [u, 0]; B = [u, 1]; } else { var v = d[1] > 0 ? 1 : 0; A = [0, v]; B = [1, v]; }
          if (!has) { if (!(c === rc && d[0] === sd[0] && d[1] === sd[1])) lk(fk(c, A[0], A[1]), fk(c, B[0], B[1])); }
          else if (d[0] > 0 || d[1] > 0) {
            [A, B].forEach(function (p) { var a = fk(c, p[0], p[1]).split(',').map(Number); lk(a.join(','), (a[0] + d[0]) + ',' + (a[1] + d[1])); });
          }
        });
      });
      var ends = sd[0] ? [fk(rc, sd[0] > 0 ? 1 : 0, 0), fk(rc, sd[0] > 0 ? 1 : 0, 1)] : [fk(rc, 0, sd[1] > 0 ? 1 : 0), fk(rc, 1, sd[1] > 0 ? 1 : 0)];
      var coil = [], cur = ends[0], prev = null, guard = 0;
      while (cur && guard++ < 20000) {
        var ij = cur.split(',').map(Number); coil.push([rt.zone.room.ox + (ij[0] + 0.5) * s, rt.zone.room.oy + (ij[1] + 0.5) * s]);
        if (cur === ends[1]) break;
        var nn = (next[cur] || []).filter(function (q) { return q !== prev; })[0]; prev = cur; cur = nn;
      }
      /* 走廊中心线 → 供回两根平行管 */
      var P0 = rt.path[0], line = [[P0.x - inn[0] * 100, P0.y - inn[1] * 100]].concat(rt.path.map(function (n) { return [n.x, n.y]; }));
      line = simplify(line);
      var left = offsetLine(line, LP / 2), right = offsetLine(line, -LP / 2);
      var s0 = sideT(left[0]) < sideT(right[0]) ? 0 : 1;
      function sideT(p) { return (p[0] - rt.mf.position[0]) * lf[0] + (p[1] - rt.mf.position[1]) * lf[1]; }
      var rl = rt.riser[s0], rr = rt.riser[1 - s0];
      var eL = left[left.length - 1], eR = right[right.length - 1], cA = coil[0], cB = coil[coil.length - 1];
      function cost2(a, b) { return dist2(eL, a) + dist2(eR, b) + (segHit(eL, a, eR, b) || segHit(left[left.length - 2], eL, eR, b) || segHit(right[right.length - 2], eR, eL, a) ? 5000 : 0); }
      if (cost2(cA, cB) > cost2(cB, cA)) coil.reverse();
      var nLead = left.length + 1;
      var pts = [rl].concat(left, coil, right.slice().reverse(), [rr]);
      var tagged = pts.map(function (p, i) { return { p: p, role: i < nLead ? 'supplyLead' : i < nLead + coil.length - 1 ? 'coil' : 'returnLead' }; });
      tagged = dedupe(tagged);
      var prims = filletPath(tagged, Rmin, s, stat);
      return { prims: prims, tagged: tagged, rl: rl, rr: rr, stat: stat, leaves: leaves };
      }
      jobs.push({ best: bestC, finish: function () {
      prims = bestC.prims;
      out.sharp += bestC.stat.sharp; out.tight = (out.tight || 0) + (bestC.stat.tight || 0);
      if (bestC.stat.minR) out.minR = Math.min(out.minR || Infinity, bestC.stat.minR);
      out.tightAt = (out.tightAt || []).concat((bestC.stat.tightAt || []).map(function (q) { return q.concat(rt.zone.id); }));
      var ids = [], coilLen = 0, leadLen = 0;
      function push(o) { var L = m.seg(Object.assign({ system: 'heating', circuit: rt.zone.id, spec: spec }, o)); if (L) { ids.push(m.segments[m.segments.length - 1].id); if (o.role === 'coil') coilLen += L; else leadLen += L; } }
      push({ from: [rl[0], rl[1], rt.mf.z], to: [rl[0], rl[1], z], surface: 'wall', role: 'supplyLead' });
      prims.forEach(function (q) {
        push(q.arc ? { from: [q.a[0], q.a[1], z], to: [q.b[0], q.b[1], z], surface: 'floor', role: q.role, length: Math.abs(q.sweep) * q.R, geometry: { type: 'arc', center: [r3(q.c[0]), r3(q.c[1]), z], normal: [0, 0, 1], radiusMm: r3(q.R), sweepRad: q.sweep } }
          : { from: [q.a[0], q.a[1], z], to: [q.b[0], q.b[1], z], surface: 'floor', role: q.role });
      });
      push({ from: [rr[0], rr[1], z], to: [rr[0], rr[1], rt.mf.z], surface: 'wall', role: 'returnLead' });
      var res = 2 * ((rules.reserve || {}).manifoldEndMm != null ? rules.reserve.manifoldEndMm : 500);
      var loop = { id: rt.zone.id, roomId: rt.zone.room.id, roomName: rt.zone.room.name + (rt.zone.room.k > 1 ? (rt.zone.k + 1) + '区' : ''), manifoldId: rt.mf.id, spec: spec, segmentIds: ids, coilLength: r3(coilLen), leadLength: r3(leadLen), reserve: res, length: r3(coilLen + leadLen + res), areaM2: r3(rt.n * cell * cell / 1e6), turns: leaves, supplyPort: [rl[0], rl[1], rt.mf.z], returnPort: [rr[0], rr[1], rt.mf.z] };
      out.loops.push(loop);
      m.circuits.push({ id: loop.id, system: 'heating', label: loop.roomName, conduitSpec: spec, wireSpec: null, cores: 1, points: [], length: loop.length, reservePerCore: 0, lengthBySpec: (function () { var o = {}; o[spec] = r3(coilLen + leadLen); return o; })() });
      rt.path.forEach(function (n, i) { if (i && n.room !== rt.path[i - 1].room) m.crossings.push({ system: 'heating', circuit: loop.id, plane: 'heat', position: [(n.x + rt.path[i - 1].x) / 2, (n.y + rt.path[i - 1].y) / 2], type: wallBetween(rt.path[i - 1], n) === 2 ? 'partition' : 'door' }); });
      } });
    });
    relaxLeads(jobs, Rmin, s, m.house);
    jobs.forEach(function (j) { j.finish(); });
    heated.forEach(function (r) { r.coverage = r.nCells ? r3(((r.heatCells || 0) + (r.leadCells || 0)) / r.nCells) : 0; });
    out.rooms = heated.map(function (r) { return { id: r.id, name: r.name, coverage: r.coverage, cells: r.nCells, coilAreaM2: r3((r.heatCells || 0) * cell * cell / 1e6) }; });
    out.unserved = out.unserved.filter(function (u) { var r = heated.find(function (q) { return q.name === u.room; }); return !u.loop || !r || r.coverage < 0.9; });
    out.loops.sort(function (a, b) { return a.id < b.id ? -1 : 1; });
  }

  function segHit(a, b, c, d) {
    function o(p, q, r) { return (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]); }
    return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
  }
  function simplify(pts) {
    var o = [pts[0]];
    for (var i = 1; i < pts.length - 1; i++) {
      var a = o[o.length - 1], b = pts[i], c = pts[i + 1];
      if (Math.abs((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])) > 1) o.push(b);
    }
    o.push(pts[pts.length - 1]); return o;
  }
  function offsetLine(pts, d) {
    return pts.map(function (p, i) {
      var u = i ? dir(pts[i - 1], p) : dir(p, pts[i + 1]), v = i < pts.length - 1 ? dir(p, pts[i + 1]) : u;
      var n1 = [-u[1], u[0]], n2 = [-v[1], v[0]], k = 1 + n1[0] * n2[0] + n1[1] * n2[1];
      return [p[0] + (n1[0] + n2[0]) * d / k, p[1] + (n1[1] + n2[1]) * d / k];
    });
  }
  function dir(a, b) { var L = dist2(a, b) || 1; return [(b[0] - a[0]) / L, (b[1] - a[1]) / L]; }
  function dedupe(t) {
    var o = [];
    t.forEach(function (q) { if (!o.length || dist2(o[o.length - 1].p, q.p) > 1) o.push(q); });
    for (var i = o.length - 2; i > 0; i--) {
      var a = dir(o[i - 1].p, o[i].p), b = dir(o[i].p, o[i + 1].p);
      if (Math.abs(a[0] * b[1] - a[1] * b[0]) < 1e-6 && a[0] * b[0] + a[1] * b[1] > 0 && o[i].role === o[i - 1].role) o.splice(i, 1);
    }
    return o;
  }

  /* 引管松弛：换道台阶太短、弯不出 R≥8D 时，把附近拐点挪一点或并掉，直到半径够；
   * 挪动后与其他管子（含自己的另一段）中心距不得小于 60mm，也不得更深地进入墙体 */
  function relaxLeads(jobs, R, s, house) {
    var GAP = 60, STEP = 20, SZ = 100;
    function pathPts(prims) {
      var o = [], len = 0;
      prims.forEach(function (q) {
        var L = q.arc ? Math.abs(q.sweep) * q.R : dist2(q.a, q.b), n = Math.max(1, Math.ceil(L / STEP)), a0 = q.arc ? Math.atan2(q.a[1] - q.c[1], q.a[0] - q.c[0]) : 0;
        for (var i = 0; i < n; i++) { var k = i / n; o.push({ x: q.arc ? q.c[0] + q.R * Math.cos(a0 + q.sweep * k) : q.a[0] + (q.b[0] - q.a[0]) * k, y: q.arc ? q.c[1] + q.R * Math.sin(a0 + q.sweep * k) : q.a[1] + (q.b[1] - q.a[1]) * k, l: len + L * k }); }
        len += L;
      });
      return o;
    }
    function grid(pts, g, j) { pts.forEach(function (p) { var k = Math.floor(p.x / SZ) + ',' + Math.floor(p.y / SZ); (g[k] = g[k] || []).push([p, j]); }); return g; }
    var walls = (house.walls || []).map(function (w) { var t = (w.thickness || 200) / 2, v = Math.abs(w.from[0] - w.to[0]) < 1; return { x0: Math.min(w.from[0], w.to[0]) - (v ? t : 0), x1: Math.max(w.from[0], w.to[0]) + (v ? t : 0), y0: Math.min(w.from[1], w.to[1]) - (v ? 0 : t), y1: Math.max(w.from[1], w.to[1]) + (v ? 0 : t), hard: w.loadBearing ? 50 : 1 }; });
    /* 罚分：离别的管子太近的点数 + 落在墙里的点数 */
    function cost(pts, j, others) {
      var own = grid(pts, {}, j), n = 0;
      pts.forEach(function (p) {
        var ci = Math.floor(p.x / SZ), cj = Math.floor(p.y / SZ), bad = false;
        for (var a = -1; a <= 1 && !bad; a++) for (var b = -1; b <= 1 && !bad; b++) {
          var k = (ci + a) + ',' + (cj + b);
          bad = (others[k] || []).some(function (q) { return Math.hypot(q[0].x - p.x, q[0].y - p.y) < GAP; }) || (own[k] || []).some(function (q) { return Math.abs(q[0].l - p.l) > 240 && Math.hypot(q[0].x - p.x, q[0].y - p.y) < GAP; });
        }
        if (bad) n += 1;
        walls.forEach(function (w) { if (p.x > w.x0 && p.x < w.x1 && p.y > w.y0 && p.y < w.y1) n += w.hard * 0.34; });
      });
      return n;
    }
    function lack(st) { return st.sharp * 1000 + (st.tightAt || []).reduce(function (q, t) { return q + R - t[0]; }, 0); }
    function meet(a, b, c, d) { var ux = b[0] - a[0], uy = b[1] - a[1], vx = d[0] - c[0], vy = d[1] - c[1], k = ux * vy - uy * vx; if (Math.abs(k) < 1e-6) return null; var t = ((c[0] - a[0]) * vy - (c[1] - a[1]) * vx) / k; return [a[0] + ux * t, a[1] + uy * t]; }
    var offs = []; [0, 15, 30, 50, 75, 100, 140].forEach(function (a) { [0, 15, 30, 50, 75, 100, 140].forEach(function (b) { if (a || b) [[1, 1], [1, -1], [-1, 1], [-1, -1]].forEach(function (q) { if ((a || q[0] > 0) && (b || q[1] > 0)) offs.push([a * q[0], b * q[1]]); }); }); });
    jobs.forEach(function (job, ji) {
      var B = job.best; if (!(B.stat.tightAt || []).length) return;
      var others = {}; jobs.forEach(function (o, k) { if (k !== ji) grid(pathPts(o.best.prims), others, k); });
      var base = cost(pathPts(B.prims), ji, others);
      for (var round = 0; round < 12 && (B.stat.tightAt || []).length; round++) {
        var t = B.tagged, cands = [], now = lack(B.stat), n = t.length;
        B.stat.tightAt.forEach(function (q) {
          var i = t.findIndex(function (e) { return Math.abs(e.p[0] - q[1]) < 1 && Math.abs(e.p[1] - q[2]) < 1; }); if (i < 0) return;
          [i - 1, i, i + 1].forEach(function (v) {
            if (v < 2 || v > n - 3 || t[v].role === 'coil' && t[v - 1].role === 'coil') return;
            cands.push(t.slice(0, v).concat(t.slice(v + 1)));
            offs.forEach(function (o) { var c = t.slice(); c[v] = { p: [t[v].p[0] + o[0], t[v].p[1] + o[1]], role: t[v].role }; cands.push(c); });
            if (v + 1 <= n - 3) {
              var x = meet(t[v - 1].p, t[v].p, t[v + 1].p, t[v + 2].p);
              if (x && dist2(x, t[v].p) < 260) cands.push(t.slice(0, v).concat([{ p: x, role: t[v].role }], t.slice(v + 2)));
              if (t[v + 1].role !== 'coil') offs.forEach(function (o) { var c = t.slice(); [v, v + 1].forEach(function (e) { c[e] = { p: [t[e].p[0] + o[0], t[e].p[1] + o[1]], role: t[e].role }; }); cands.push(c); });
            }
          });
        });
        var list = cands.map(function (c) { var st = { sharp: 0 }, d = dedupe(c.map(function (e) { return { p: e.p, role: e.role }; })), pr = filletPath(d, R, s, st); return { t: d, prims: pr, stat: st, lack: lack(st) }; }).filter(function (c) { return c.lack < now - 0.5; }).sort(function (a, b) { return a.lack - b.lack; });
        var hit = null;
        for (var q = 0; q < list.length && q < 160; q++) { if (cost(pathPts(list[q].prims), ji, others) <= base + 0.01) { hit = list[q]; break; } }
        if (!hit) break;
        B.tagged = hit.t; B.prims = hit.prims; B.stat = hit.stat;
      }
    });
  }

  /* 转角圆弧化：90° 角用 R≥8D；间距不足 2R 的 180° 掉头用“灯泡弯”（先外扩再收回） */
  function filletPath(t, R, s, stat) {
    var n = t.length, P = t.map(function (q) { return q.p; }), corner = [], i;
    for (i = 0; i < n; i++) corner.push(null);
    for (i = 1; i < n - 1; i++) {
      var u = dir(P[i - 1], P[i]), v = dir(P[i], P[i + 1]), cr = u[0] * v[1] - u[1] * v[0], ang = Math.atan2(cr, u[0] * v[0] + u[1] * v[1]);
      if (Math.abs(ang) > 1e-3) corner[i] = { ang: ang, t: R * Math.tan(Math.min(Math.abs(ang), 2.6) / 2), R: R };
    }
    var bulb = {};
    for (i = 1; i < n - 2; i++) {
      var A = corner[i], B = corner[i + 1], L = dist2(P[i], P[i + 1]);
      /* 小错位 S 弯：两段反向圆弧相切，直接满足最小弯曲半径 */
      if (A && B && !A.bulb && A.ang * B.ang < 0 && Math.abs(A.ang + B.ang) < 0.02 && Math.abs(A.ang) > 0.2 && Math.abs(A.ang) < 1.6 && L < 2 * R * Math.tan(Math.abs(A.ang) / 2)) {
        var lat = L * Math.sin(Math.abs(A.ang)), lon = L * Math.cos(Math.abs(A.ang)), ths = Math.acos(1 - lat / (2 * R));
        bulb[i] = { S: true, th: ths, need: (2 * R * Math.sin(ths) - lon) / 2, sgn: Math.sign(A.ang), a: L / 2 };
        A.t = B.t = bulb[i].need; A.bulb = B.bulb = true; i++; continue;
      }
      if (!A || !B || A.ang * B.ang <= 0 || Math.abs(Math.abs(A.ang) - Math.PI / 2) > 0.01 || Math.abs(Math.abs(B.ang) - Math.PI / 2) > 0.01 || L >= 2 * R - 1) continue;
      var a = L / 2, th = Math.acos((a + R) / (2 * R)), h = 2 * R * Math.sin(th) + R, need = h - Math.min(40, 0.2 * L);
      bulb[i] = { a: a, th: th, h: h, need: need, sgn: Math.sign(A.ang) };
      A.t = need; B.t = need; A.bulb = true; B.bulb = true; i++;
    }
    /* 每段直线两端切线长度不得超过段长 */
    for (var it = 0; it < 6; it++) for (i = 0; i < n - 1; i++) {
      var c1 = corner[i], c2 = corner[i + 1], len = dist2(P[i], P[i + 1]);
      if (c1 && c2 && c1.bulb && c2.bulb && bulb[i]) continue;
      var t1 = c1 ? c1.t : 0, t2 = c2 ? c2.t : 0;
      if (t1 + t2 <= len + 0.01) continue;
      /* 灯泡弯长度不可压缩，优先压缩普通圆角 */
      if (c1 && c1.bulb && !(c2 && c2.bulb) && c2 && len - t1 > 30) c2.t = len - t1;
      else if (c2 && c2.bulb && !(c1 && c1.bulb) && c1 && len - t2 > 30) c1.t = len - t2;
      else {
        [i, i - 1, i + 1].forEach(function (q) { if (bulb[q] && (q === i + 1 && c2 && c2.bulb || q === i - 1 && c1 && c1.bulb)) { var b0 = bulb[q]; corner[q].bulb = corner[q + 1].bulb = false; corner[q].t = corner[q + 1].t = b0.S ? b0.a : b0.a; delete bulb[q]; } });
        t1 = c1 ? c1.t : 0; t2 = c2 ? c2.t : 0;
        if (t1 + t2 > len) { var k = len / (t1 + t2); if (c1) c1.t *= k; if (c2) c2.t *= k; }
      }
    }
    var out = [], cur = P[0];
    function lineTo(p, role) { if (dist2(cur, p) > 0.5) out.push({ a: cur, b: p, role: role }); cur = p; }
    function arcTo(c, r, sweep, role) {
      var a0 = Math.atan2(cur[1] - c[1], cur[0] - c[0]) + sweep, e = [c[0] + r * Math.cos(a0), c[1] + r * Math.sin(a0)];
      out.push({ arc: true, a: cur, b: e, c: c, R: r, sweep: sweep, role: role }); cur = e;
    }
    for (i = 1; i < n - 1; i++) {
      var c = corner[i], role = t[i - 1].role; if (!c) { lineTo(P[i], role); continue; }
      var d0 = dir(P[i - 1], P[i]), d1 = dir(P[i], P[i + 1]);
      if (bulb[i]) {
        var b = bulb[i], sg = b.sgn; lineTo([P[i][0] - d0[0] * b.need, P[i][1] - d0[1] * b.need], role);
        var nrm = [-d0[1] * sg, d0[0] * sg]; /* 指向掉头内侧 */
        if (b.S) {
          var s1 = [cur[0] + nrm[0] * R, cur[1] + nrm[1] * R]; arcTo(s1, R, sg * b.th, role);
          arcTo([cur[0] * 2 - s1[0], cur[1] * 2 - s1[1]], R, -sg * b.th, role); i++; continue;
        }
        var o1 = [cur[0] - nrm[0] * R, cur[1] - nrm[1] * R]; arcTo(o1, R, -sg * b.th, role);
        var o2 = [cur[0] * 2 - o1[0], cur[1] * 2 - o1[1]]; arcTo(o2, R, sg * (Math.PI + 2 * b.th), role);
        var o3 = [cur[0] * 2 - o2[0], cur[1] * 2 - o2[1]]; arcTo(o3, R, -sg * b.th, role);
        i++; continue;
      }
      var r = c.t / Math.tan(Math.min(Math.abs(c.ang), 2.6) / 2);
      lineTo([P[i][0] - d0[0] * c.t, P[i][1] - d0[1] * c.t], role);
      var sg2 = Math.sign(c.ang), ctr = [cur[0] - d0[1] * sg2 * r, cur[1] + d0[0] * sg2 * r];
      if (r < 25) { stat.sharp++; lineTo(P[i], role); lineTo([P[i][0] + d1[0] * c.t, P[i][1] + d1[1] * c.t], role); }
      else { if (r < R - 1) { stat.tight = (stat.tight || 0) + 1; (stat.tightAt = stat.tightAt || []).push([Math.round(r), Math.round(P[i][0]), Math.round(P[i][1]), role]); stat.minR = Math.min(stat.minR || Infinity, Math.round(r)); } arcTo(ctr, r, c.ang, t[i].role === 'coil' || role === 'coil' ? 'coil' : role); }
    }
    lineTo(P[n - 1], t[n - 2].role);
    return out;
  }

  /* ------------------------------------------------------------------------
   * 5. 对外入口与独立几何核验
   * ---------------------------------------------------------------------- */
  function plan(house, rules, craft) {
    craft = craft || { mode: 'water-ceiling-power-floor' };
    /* 先按常规顺序排；有碰撞或接不通时换布线顺序、加重避让再排，取问题最少的一版 */
    var tries = [{}, { occCost: 8000 }, { occCost: 8000, order: 'near' }, { occCost: 8000, order: 'side' }, { occCost: 8000, order: 'back' }, { occCost: 40000, order: 'near' }], best = null;
    for (var i = 0; i < tries.length; i++) {
      var p = planOnce(house, rules, Object.assign({}, craft, tries[i])), bad = p.warnings.length * 100 + clashes(p).length + connected(p).length * 100;
      if (!best || bad < best.bad) best = { bad: bad, plan: p };
      if (!bad) break;
    }
    return best.plan;
  }
  function planOnce(house, rules, craft) {
    var m = new Model(house, rules, craft);
    planHeating(m); planWater(m); planElectrical(m);
    return {
      engine: 'mep-router-3.1', segments: m.segments, fittings: m.fittings, circuits: m.circuits,
      heatingLoops: (m.heating || {}).loops || [], heatingInfo: m.heating, crossings: m.crossings, warnings: m.warnings,
      levels: m.z, planRealZ: true, bom: [], cost: { total: 0, byMaterial: {} }, weakRuns: []
    };
  }

  function odOf(s) { var x = /(\d+)$/.exec(s.spec || ''); return x ? Number(x[1]) : 20; }
  function sample(s, step) {
    var o = [], g = s.geometry, n = Math.max(1, Math.ceil(s.length / step)), i;
    if (g && g.type === 'arc') {
      var a0 = Math.atan2(s.from[1] - g.center[1], s.from[0] - g.center[0]);
      for (i = 0; i <= n; i++) o.push([g.center[0] + g.radiusMm * Math.cos(a0 + g.sweepRad * i / n), g.center[1] + g.radiusMm * Math.sin(a0 + g.sweepRad * i / n), s.from[2]]);
    } else for (i = 0; i <= n; i++) o.push([0, 1, 2].map(function (k) { return s.from[k] + (s.to[k] - s.from[k]) * i / n; }));
    return o;
  }
  /* 逐段三维碰撞：不同回路外表面侵入即报；同一路地暖自碰撞也报 */
  function clashes(p) {
    var B = {}, size = 200, hits = {}, order = {};
    (p.heatingLoops || []).forEach(function (l) { l.segmentIds.forEach(function (id, i) { order[id] = i; }); });
    p.segments.forEach(function (s, si) {
      sample(s, 12).forEach(function (q) { var k = Math.floor(q[0] / size) + ',' + Math.floor(q[1] / size) + ',' + Math.floor(q[2] / size); (B[k] = B[k] || []).push([q, si]); });
    });
    Object.keys(B).forEach(function (k) {
      var c = k.split(',').map(Number), near = [];
      for (var a = 0; a <= 1; a++) for (var b = -1; b <= 1; b++) for (var d = -1; d <= 1; d++) {
        if (a === 0 && (b < 0 || (b === 0 && d < 0))) continue;
        var o = B[(c[0] + a) + ',' + (c[1] + b) + ',' + (c[2] + d)]; if (o) near.push([o, a === 0 && b === 0 && d === 0]);
      }
      B[k].forEach(function (u, ui) {
        near.forEach(function (N) {
          for (var v = N[1] ? ui + 1 : 0; v < N[0].length; v++) {
            var w = N[0][v]; if (w[1] === u[1]) continue;
            var A = p.segments[u[1]], C = p.segments[w[1]];
            var same = A.system === C.system && A.circuit === C.circuit;
            if (same && A.system !== 'heating') continue;
            if (same && Math.abs(order[A.id] - order[C.id]) < 6) continue;
            var need = (odOf(A) + odOf(C)) / 2 - 1.5, dx = u[0][0] - w[0][0], dy = u[0][1] - w[0][1], dz = u[0][2] - w[0][2], d2 = dx * dx + dy * dy + dz * dz;
            if (d2 >= need * need) continue;
            if (A.role === 'riser' && C.role === 'riser' && [A.from, A.to].some(function (e) { return [C.from, C.to].some(function (f) { return Math.abs(e[2] - f[2]) < 1 && Math.abs(e[2] - u[0][2]) < 60 && Math.hypot(e[0] - f[0], e[1] - f[1]) < 60; }); })) continue; /* 同一箱盒内的入口 */
            var key = u[1] < w[1] ? u[1] + '|' + w[1] : w[1] + '|' + u[1], gap = Math.sqrt(d2);
            if (!hits[key] || gap < hits[key].gap) hits[key] = { a: A, b: C, gap: gap, at: u[0], role: (A.role === 'riser' || C.role === 'riser') ? 'riser' : 'run' };
          }
        });
      });
    });
    return Object.keys(hits).map(function (k) { return hits[k]; });
  }
  function connected(p) {
    var bad = [];
    var by = {};
    p.segments.forEach(function (s) { var k = s.system + '|' + (s.legId || s.circuit); (by[k] = by[k] || []).push(s); });
    Object.keys(by).forEach(function (k) {
      var par = {}, f = function (x) { while (par[x] !== x) x = par[x] = par[par[x]]; return x; }, key = function (q) { return q.map(function (v) { return Math.round(v); }).join(','); };
      by[k].forEach(function (s) { [s.from, s.to].forEach(function (q) { var a = key(q); if (par[a] == null) par[a] = a; }); });
      var ends = []; by[k].forEach(function (s) { ends.push([s.from, s.to]); par[f(key(s.from))] = f(key(s.to)); });
      /* 相邻两段端点差 1mm 以内算接上，避免四舍五入落到两侧被误判成断开 */
      Object.keys(par).forEach(function (a) { var q = a.split(',').map(Number); for (var i = -1; i <= 1; i++) for (var j = -1; j <= 1; j++) for (var h = -1; h <= 1; h++) { var b = (q[0] + i) + ',' + (q[1] + j) + ',' + (q[2] + h); if (par[b] != null) par[f(a)] = f(b); } });
      /* 三通在直管中部：端点落在同系统管段上也算连通 */
      Object.keys(par).forEach(function (a) { var q = a.split(',').map(Number); by[k].forEach(function (s) { if (s.geometry) return; var L = s.length, t = [0, 1, 2].reduce(function (x, i) { return x + (q[i] - s.from[i]) * (s.to[i] - s.from[i]); }, 0) / (L * L); if (t < 0 || t > 1) return; if (Math.hypot(q[0] - s.from[0] - t * (s.to[0] - s.from[0]), q[1] - s.from[1] - t * (s.to[1] - s.from[1]), q[2] - s.from[2] - t * (s.to[2] - s.from[2])) < 2) par[f(a)] = f(key(s.from)); }); });
      var roots = {}; Object.keys(par).forEach(function (a) { roots[f(a)] = 1; });
      if (Object.keys(roots).length > 1) bad.push(k);
    });
    return bad;
  }

  return { plan: plan, clashes: clashes, connected: connected, levelsFor: levelsFor, conduitFill: conduitFill, designFlow: designFlow, velocity: velocity, lossPerM: lossPerM, FIXTURE: FIXTURE, PIPE: PIPE, wallFrame: wallFrame, pointHeight: pointHeight, sample: sample, odOf: odOf };
});
