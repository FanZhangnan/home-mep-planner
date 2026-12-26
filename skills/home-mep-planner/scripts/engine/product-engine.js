/* ============================================================================
 * ProductEngine — 面向装修业主与一线水电工的生产级算量、弹线定位、配电系统、全案报价与体检引擎
 * 不破坏原有 PlannerCore 回归契约；在此基础上提供真实圆弧盘管、分房间弹线定位卡、
 * 配电箱空开漏保选型表、全案五合一主辅材人工预算及一键补点体检。
 * ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./mep-router.js'), require('./mep-calc.js'), require('./procurement.js'));
  else root.ProductEngine = factory(root.MepRouter, root.MepCalc, root.Procurement);
})(typeof self !== 'undefined' ? self : this, function (MepRouter, MepCalc, Procurement) {
  'use strict';

  function clone(v) { return JSON.parse(JSON.stringify(v)); }
  function r1(v) { return Math.round(v * 10) / 10; }
  function fmtM(mm) { return (mm / 1000).toFixed(3).replace(/0$/, ''); } /* 米，保留到毫米：4.20、4.375 */
  function r2(v) { return Math.round((v + Number.EPSILON) * 100) / 100; }

  var KIND_META = {
    panel:          { name: '强电配电箱', short: '电箱', prefix: '电箱', box: '暗装强电箱底盒', sys: 'power' },
    weak_box:       { name: '多媒体弱电箱', short: '弱箱', prefix: '弱箱', box: '暗装弱电箱底盒', sys: 'weak' },
    socket:         { name: '五孔插座', short: '普插', prefix: '插', box: '86型暗盒×1', sys: 'power' },
    kitchen_socket: { name: '厨房专用插座', short: '厨插', prefix: '厨插', box: '86型暗盒×1', sys: 'power' },
    ac_socket:      { name: '16A空调插座', short: '空调', prefix: '空调', box: '86型暗盒(16A)', sys: 'power' },
    switch:         { name: '照明开关', short: '开关', prefix: '开', box: '86型暗盒×1', sys: 'power' },
    light:          { name: '照明灯位', short: '灯位', prefix: '灯', box: '顶面圆盒/接线盒', sys: 'power' },
    weak_outlet:    { name: '六类网络插座', short: '网口', prefix: '网', box: '86型暗盒×1', sys: 'weak' },
    water_main:     { name: '入户进水总阀', short: '总水', prefix: '总水', box: 'PPR总球阀+活接', sys: 'cold' },
    water_heater:   { name: '热水器冷热口', short: '热水器', prefix: '热源', box: 'PPR内丝弯×2(左热右冷)', sys: 'hot' },
    mixed_tap:      { name: '冷热水混水口', short: '混水', prefix: '混水', box: 'PPR连体内丝弯(间距150)', sys: 'hot' },
    cold_tap:       { name: '冷水出水口', short: '冷水', prefix: '冷水', box: 'PPR单内丝弯×1', sys: 'cold' },
    hot_tap:        { name: '热水出水口', short: '热水', prefix: '热水', box: 'PPR单内丝弯×1', sys: 'hot' },
    manifold:       { name: '地暖分集水器', short: '分水', prefix: '分水', box: '分集水器暗装箱', sys: 'heating' }
  };

  /* 核心入口：运行生产级水电+地暖规划 */
  function computePlan(PlannerCore, house, rules, craftOptions) {
    var craft = Object.assign({
      mode: 'water-ceiling-power-floor',
      enableHeating: true,
      curvedCoils: true
    }, craftOptions || {});

    var workHouse = clone(house);
    var workRules = clone(rules);
    /* 确保不进入 v2.0 外部阻断空管线模式 */
    if (workRules.physicalDesign) workRules.physicalDesign.enabled = false;

    /* 补齐可能新增的冰箱/专用回路配置 */
    workRules.power = workRules.power || {};
    workRules.power.circuits = workRules.power.circuits || {};
    if (!workRules.power.circuits.fridge) {
      workRules.power.circuits.fridge = { wireSpec: 'BV-2.5', cores: ['L', 'N', 'PE'], conduit: 'PVC-16', dedicatedPerPoint: true };
    }
    if (!workRules.power.circuits.appliance) {
      workRules.power.circuits.appliance = { wireSpec: 'BV-4', cores: ['L', 'N', 'PE'], conduit: 'PVC-20', dedicatedPerPoint: true };
    }

    if (craft.mode === 'water-ceiling-power-floor') {
      workRules.routing.water = 'ceiling';
      workRules.routing.power = 'floor';
      workRules.routing.weak = 'floor';
    } else if (craft.mode === 'all-ceiling') {
      workRules.routing.water = 'ceiling';
      workRules.routing.power = 'ceiling';
      workRules.routing.weak = 'ceiling';
    } else if (craft.mode === 'all-floor') {
      workRules.routing.water = 'floor';
      workRules.routing.power = 'floor';
      workRules.routing.weak = 'floor';
    }

    if (craft.enableHeating === false) {
      workHouse.rooms.forEach(function (r) { r.heating = false; });
    } else if (workHouse.rooms.some(function (r) { return r.heating; }) && !workHouse.points.some(function (p) { return p.kind === 'manifold'; })) {
      /* 若户型开启了地暖但尚未放置分集水器，自动在厨房/卫生间/客厅墙边补齐默认分集水器，避免无回路 */
      var mfRoom = workHouse.rooms.find(function (r) { return r.type === 'kitchen'; }) ||
                   workHouse.rooms.find(function (r) { return r.type === 'bathroom'; }) ||
                   workHouse.rooms[0];
      if (mfRoom && mfRoom.polygon && mfRoom.polygon.length) {
        var minX = Infinity, maxX = -Infinity, maxY = -Infinity;
        mfRoom.polygon.forEach(function (v) {
          if (v[0] < minX) minX = v[0];
          if (v[0] > maxX) maxX = v[0];
          if (v[1] > maxY) maxY = v[1];
        });
        workHouse.points.push({
          id: 'MF_AUTO',
          kind: 'manifold',
          roomId: mfRoom.id,
          mount: 'wall',
          position: [Math.round((minX + (maxX - minX) * 0.7) / 50) * 50, maxY],
          height: 400,
          purpose: '自动补齐分集水器'
        });
      }
    }

    var t0 = Date.now();
    var plan = MepRouter.plan(workHouse, workRules, craft);
    plan.computeMs = Date.now() - t0;
    plan.modelInfo = { coordinates: 'mm', routeGeometry: 'explicit-arcs', realZ: true, optimality: 'heuristic', siteVerified: false };
    plan.craft = craft;
    plan.effectiveRules = workRules;
    plan.effectiveHouse = workHouse;
    fillBom(plan, workRules);
    return plan;
  }
  function checkOf(house, rules, plan) {
    if (!plan._check) Object.defineProperty(plan, '_check', { value: MepCalc.check(plan.effectiveHouse || house, plan.effectiveRules || rules, plan), enumerable: false, writable: true });
    return plan._check;
  }
  /* 供 3D 面板与旧接口使用的管线汇总；报价与采购数量统一由 Procurement 计算 */
  function fillBom(plan, rules) {
    var pc = Procurement.build(plan, rules, {});
    plan.bom = pc.rows.filter(function (r) { return r.unit === '米' && /^(PPR|PVC|BV|CAT|PE-RT)/.test(r.key); }).map(function (r) {
      return { spec: r.key.split('.')[0], material: r.name, netLength: r.need * 1000, reserve: r.wasteQty * 1000, purchaseQty: r.buy * 1000, offcut: r.left * 1000, unitPrice: r.price, amount: r.amount };
    });
    plan.cost = { total: pc.materialTotal, byMaterial: {} };
  }

  /* ==========================================================================
   * 1. 水电工现场弹线定位表（按房间、面向墙面计算距左墙角/距右墙角/标高/底盒）
   * ======================================================================== */
  function polyEdgesCCW(poly) {
    /* 确保多边形逆时针（CCW），使站在室内面向墙边 a->b 时：b 为左内墙角，a 为右内墙角 */
    var area = 0;
    for (var i = 0; i < poly.length; i++) {
      var p = poly[i], q = poly[(i + 1) % poly.length];
      area += p[0] * q[1] - q[0] * p[1];
    }
    var pts = area >= 0 ? poly.slice() : poly.slice().reverse();
    var edges = [];
    for (var k = 0; k < pts.length; k++) {
      var a = pts[k], b = pts[(k + 1) % pts.length];
      var dx = b[0] - a[0], dy = b[1] - a[1];
      var len = Math.hypot(dx, dy);
      if (len < 1) continue;
      var nx = dy / len, ny = -dx / len; /* 外法线 */
      var wallName = '墙面';
      if (Math.abs(ny - 1) < 0.2) wallName = '北墙';
      else if (Math.abs(ny + 1) < 0.2) wallName = '南墙';
      else if (Math.abs(nx - 1) < 0.2) wallName = '东墙';
      else if (Math.abs(nx + 1) < 0.2) wallName = '西墙';
      edges.push({ a: a, b: b, len: Math.round(len), dir: [dx / len, dy / len], normal: [nx, ny], wallName: wallName });
    }
    return edges;
  }

  function resolvePointHeight(pt, house, rules) {
    var mount = pt.mount || (pt.kind === 'light' ? 'ceiling' : 'wall');
    if (mount === 'ceiling') return (house.meta && house.meta.ceilingHeight) || 2800;
    if (mount === 'floor') return 0;
    if (pt.height != null && isFinite(pt.height)) return pt.height;
    var hs = (rules && rules.heights) || {};
    if (pt.fixture && hs[pt.fixture] != null) return hs[pt.fixture];
    if (hs[pt.kind] != null) return hs[pt.kind];
    return 300;
  }

  function measurePointOnRoom(pt, room, house, rules) {
    var mount = pt.mount || (pt.kind === 'light' ? 'ceiling' : 'wall');
    var z = resolvePointHeight(pt, house, rules);
    var edges = polyEdgesCCW(room.polygon);
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    room.polygon.forEach(function (v) {
      if (v[0] < minX) minX = v[0];
      if (v[0] > maxX) maxX = v[0];
      if (v[1] < minY) minY = v[1];
      if (v[1] > maxY) maxY = v[1];
    });

    if (mount === 'ceiling') {
      var westDist = Math.round(pt.position[0] - minX);
      var southDist = Math.round(pt.position[1] - minY);
      var centered = Math.abs(westDist - (maxX - minX) / 2) <= 1 && Math.abs(southDist - (maxY - minY) / 2) <= 1;
      return {
        wallName: '顶面',
        wallLengthMm: Math.round(maxX - minX),
        leftDistMm: westDist,
        rightDistMm: southDist,
        positionText: centered ? '房间顶面正中' : ('距西墙 ' + westDist + ' · 距南墙 ' + southDist),
        heightMm: z,
        heightText: '顶装 (' + z + ')',
        leftCorner: [minX, pt.position[1]],
        rightCorner: [pt.position[0], minY],
        isCeiling: true
      };
    }

    var bestEdge = edges[0], bestDist = Infinity, bestT = 0;
    edges.forEach(function (ed) {
      var vx = ed.b[0] - ed.a[0], vy = ed.b[1] - ed.a[1];
      var l2 = vx * vx + vy * vy;
      var t = l2 ? ((pt.position[0] - ed.a[0]) * vx + (pt.position[1] - ed.a[1]) * vy) / l2 : 0;
      t = Math.max(0, Math.min(1, t));
      var px = ed.a[0] + t * vx, py = ed.a[1] + t * vy;
      var d = Math.hypot(pt.position[0] - px, pt.position[1] - py);
      if (d < bestDist) { bestDist = d; bestEdge = ed; bestT = t; }
    });

    /* 站在房间内面向该墙时：bestEdge.b 是左内角，bestEdge.a 是右内角 */
    var distFromA = Math.round(bestT * bestEdge.len);
    var distFromB = Math.max(0, bestEdge.len - distFromA);
    return {
      wallName: bestEdge.wallName,
      wallLengthMm: bestEdge.len,
      leftDistMm: distFromB,
      rightDistMm: distFromA,
      leftCorner: bestEdge.b.slice(),
      rightCorner: bestEdge.a.slice(),
      wallDir: bestEdge.dir,
      normal: bestEdge.normal,
      positionText: '距左角 ' + distFromB + ' · 距右角 ' + distFromA,
      heightMm: z,
      heightText: '距地 ' + z,
      isCeiling: false
    };
  }

  function buildPositioningSchedule(house, rules, plan) {
    var codeSeq = {};
    var pointCodeMap = {};
    var circuitIndexMap = buildCircuitIndexMap(house, rules, plan);

    /* 统计双控灯具（>=2 个开关控制同一盏灯） */
    var lightControllerCount = {};
    (house.points || []).forEach(function (p) {
      if (p.kind === 'switch' && Array.isArray(p.controls)) {
        p.controls.forEach(function (lid) { lightControllerCount[lid] = (lightControllerCount[lid] || 0) + 1; });
      }
    });

    var roomsOut = [];
    var totals = {
      totalPoints: 0,
      box86Count: 0,
      splashBoxCount: 0,
      switchCount: 0,
      dualSwitchCount: 0,
      socket5Count: 0,
      socket16Count: 0,
      rj45Count: 0,
      mixedTapCount: 0,
      singleTapCount: 0,
      lightCount: 0
    };

    var wallSortOrder = { '北墙': 1, '东墙': 2, '南墙': 3, '西墙': 4, '墙面': 5, '顶面': 6 };

    (house.rooms || []).forEach(function (room) {
      var pts = (house.points || []).filter(function (p) { return p.roomId === room.id; });
      var rows = pts.map(function (pt) {
        var km = KIND_META[pt.kind] || { name: pt.kind, short: '点位', prefix: '点', box: '86型暗盒×1', sys: 'power' };
        codeSeq[km.prefix] = (codeSeq[km.prefix] || 0) + 1;
        var code = (km.prefix === '电箱' || km.prefix === '弱箱' || km.prefix === '总水')
          ? km.prefix
          : (km.prefix + String(codeSeq[km.prefix]).padStart(2, '0'));
        pointCodeMap[pt.id] = code;

        var m = measurePointOnRoom(pt, room, house, rules);
        var isWet = room.type === 'bathroom' || (room.type === 'balcony' && pt.kind === 'socket') ||
          (room.type === 'kitchen' && m.heightMm <= 600 && pt.circuit !== 'fridge');
        var isDual = pt.kind === 'switch' && Array.isArray(pt.controls) && pt.controls.some(function (lid) { return (lightControllerCount[lid] || 0) >= 2; });

        /* 统计实装数量 */
        totals.totalPoints++;
        if (['socket', 'kitchen_socket', 'ac_socket', 'switch', 'weak_outlet'].indexOf(pt.kind) >= 0) totals.box86Count++;
        if (isWet && ['socket', 'kitchen_socket'].indexOf(pt.kind) >= 0) totals.splashBoxCount++;
        if (pt.kind === 'switch') { totals.switchCount++; if (isDual) totals.dualSwitchCount++; }
        if (pt.kind === 'socket' || pt.kind === 'kitchen_socket') totals.socket5Count++;
        if (pt.kind === 'ac_socket') totals.socket16Count++;
        if (pt.kind === 'weak_outlet') totals.rj45Count++;
        if (pt.kind === 'mixed_tap') totals.mixedTapCount++;
        if (pt.kind === 'cold_tap' || pt.kind === 'hot_tap') totals.singleTapCount++;
        if (pt.kind === 'light') totals.lightCount++;

        var boxSpec = km.box;
        if (isDual) boxSpec = '86型暗盒×1 (双控开关)';
        else if (isWet && (pt.kind === 'socket' || pt.kind === 'kitchen_socket')) boxSpec = '86型暗盒 + IP54防溅盒';

        var craftNote = pt.purpose || pt.label || '';
        if (pt.kind === 'mixed_tap') {
          craftNote = (craftNote ? craftNote + ' · ' : '') + '左热右冷中心距' + ((rules.water && rules.water.mixerPortSpacingMm) || 150) + 'mm，内丝口出墙与砖齐平';
        } else if (pt.kind === 'water_heater') {
          craftNote = (craftNote ? craftNote + ' · ' : '') + '左热右冷，旁留电源插座与燃气阀位';
        } else if (isDual) {
          craftNote = (craftNote ? craftNote + ' · ' : '') + '双控联动 ' + (pt.controls || []).join('/') + '，两开关间加穿双控控制线';
        } else if (pt.kind === 'weak_outlet') {
          craftNote = (craftNote ? craftNote + ' · ' : '') + '距强电盒≥300mm，单管单线星形直通弱电箱';
        } else if (!craftNote) {
          craftNote = '横平竖直开槽，盒底水平误差≤1mm';
        }

        var cInfo = circuitIndexMap.byPoint[pt.id];
        return {
          pointId: pt.id,
          code: code,
          kind: pt.kind,
          kindName: pt.label || pt.purpose || km.name,
          system: km.sys,
          roomId: room.id,
          roomName: room.name,
          wallName: m.wallName,
          wallLengthMm: m.wallLengthMm,
          leftDistMm: m.leftDistMm,
          rightDistMm: m.rightDistMm,
          positionText: m.positionText,
          heightMm: m.heightMm,
          heightText: m.heightText,
          boxSpec: boxSpec,
          circuitCode: cInfo ? cInfo.code : (km.sys === 'cold' ? '给水冷' : km.sys === 'hot' ? '冷热水' : km.sys === 'weak' ? '弱电星形' : km.sys === 'heating' ? '采暖主干' : '配电主干'),
          circuitLabel: cInfo ? cInfo.name : '',
          note: craftNote,
          isWet: isWet,
          isDual: isDual,
          measure: m
        };
      });

      rows.sort(function (a, b) {
        return (wallSortOrder[a.wallName] || 9) - (wallSortOrder[b.wallName] || 9) || (a.leftDistMm - b.leftDistMm);
      });

      var b = room.polygon.reduce(function (acc, v) {
        return { x0: Math.min(acc.x0, v[0]), x1: Math.max(acc.x1, v[0]), y0: Math.min(acc.y0, v[1]), y1: Math.max(acc.y1, v[1]) };
      }, { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity });

      roomsOut.push({
        roomId: room.id,
        roomName: room.name,
        roomType: room.type,
        sizeText: fmtM(b.x1 - b.x0) + 'm × ' + fmtM(b.y1 - b.y0) + 'm',
        areaM2: r1(((b.x1 - b.x0) * (b.y1 - b.y0)) / 1e6),
        heating: !!room.heating,
        rows: rows
      });
    });

    return {
      rooms: roomsOut,
      pointCodeMap: pointCodeMap,
      totals: totals
    };
  }

  /* ==========================================================================
   * 2. 强电配电箱空开漏保接线表 & 地暖分集水器环路切割表
   * ======================================================================== */
  function buildCircuitIndexMap(house, rules, plan) {
    var byPoint = {};
    var powerRows = [];
    if (!plan || !Array.isArray(plan.circuits)) return { byPoint: byPoint, powerRows: powerRows };

    var powerCircuits = plan.circuits.filter(function (c) { return c.system === 'power'; });
    powerCircuits.sort(function (a, b) {
      var order = { lighting: 1, socket: 2, fridge: 3, kitchen: 4, bathroom: 5, appliance: 6, ac: 7 };
      var ta = String(a.id).split('-')[0], tb = String(b.id).split('-')[0];
      return (order[ta] || 9) - (order[tb] || 9) || a.id.localeCompare(b.id);
    });

    var chk = plan.engine ? checkOf(house, rules, plan) : null;
    var groupTitle = { LD_E: '客餐厅东侧', LD_W: '客餐厅西侧', BR1: '主卧', BR2: '次卧与三卧', A: '公共区', B: '卧室区', LD: '客餐厅', BR: powerCircuits.some(function (c) { return c.id === 'socket-BR_E'; }) ? '西侧卧室' : '卧室区', BR_E: '东侧卧室', BA1: '主卫', BA2: '公卫', network: '弱电专线', '1': '' };

    powerCircuits.forEach(function (c, idx) {
      var code = 'C' + (idx + 1);
      var parts = String(c.id).split('-');
      var cType = parts[0], grp = parts.slice(1).join('-');
      var pt = (house.points || []).find(function (p) { return p.id === grp; });
      var room = pt && (house.rooms || []).find(function (r) { return r.id === pt.roomId; });

      var name = c.id;
      var breaker = '1P+N C20 30mA漏保';
      var rcd = true;
      var maxKw = 4.4;

      if (cType === 'lighting') {
        name = '照明回路' + (groupTitle[grp] ? ' · ' + groupTitle[grp] : '');
        breaker = '1P C16 微型断路器';
        rcd = false;
        maxKw = 3.5;
      } else if (cType === 'socket') {
        var gr = (house.rooms || []).find(function (r) { return r.id === grp; });
        name = '普通插座' + (gr ? ' · ' + gr.name : groupTitle[grp] ? ' · ' + groupTitle[grp] : '');
        breaker = '1P+N C20 30mA漏保';
        rcd = true;
        maxKw = 4.4;
      } else if (cType === 'fridge') {
        name = '冰箱常电独立专线';
        breaker = '1P C16 微断 (不经总漏保防误跳)';
        rcd = false;
        maxKw = 3.5;
      } else if (cType === 'kitchen') {
        name = '厨房大功率插座专线';
        breaker = '1P+N C25 30mA漏保';
        rcd = true;
        maxKw = 5.5;
      } else if (cType === 'bathroom') {
        var baRoom = (house.rooms || []).find(function (r) { return r.id === grp; });
        name = (baRoom ? baRoom.name : (groupTitle[grp] || '卫生间')) + '湿区防溅专线';
        breaker = '1P+N C20 30mA高灵敏漏保';
        rcd = true;
        maxKw = 4.4;
      } else if (cType === 'ac') {
        var isLiving = room && room.type === 'living';
        name = (room ? room.name : '') + (isLiving ? '柜机空调专线' : '挂机空调专线');
        breaker = isLiving ? '2P C25 断路器' : '1P+N C20 漏保/微断';
        rcd = !isLiving;
        maxKw = isLiving ? 5.5 : 4.4;
      } else if (cType === 'appliance') {
        name = (pt && (pt.purpose || pt.label)) ? (pt.purpose || pt.label).replace(/(防溅|专用|嵌入式)?(备用)?插座$/, '') + '专线' : ('大功率电器专线 · ' + (room ? room.name : grp));
        breaker = '1P+N C20 30mA漏保';
        rcd = true;
        maxKw = 4.4;
      }

      var ec = chk && chk.electrical.circuits[c.id];
      if (ec) { breaker = ec.breaker; rcd = ec.rcd; maxKw = r1(ec.In * 0.22); }
      var conduitM = r2((c.length || 0) / 1000);
      var singleWireM = r2(((c.length || 0) + (c.reservePerCore || 0)) / 1000);
      var cores = c.cores || 3;
      var row = {
        code: code,
        circuitId: c.id,
        type: cType,
        name: name,
        wireSpec: c.wireSpec || 'BV-2.5',
        cores: cores,
        conduitSpec: c.conduitSpec || 'PVC-20',
        breaker: breaker,
        hasRcd: rcd,
        calc: ec || null,
        plane: c.plane,
        farthestM: c.farthestM,
        maxKw: maxKw,
        conduitM: conduitM,
        singleCoreWireM: singleWireM,
        totalWireM: c.wireTotalMm != null ? r2(c.wireTotalMm / 1000) : r2(singleWireM * cores),
        pointIds: c.points || [],
        pointCount: (c.points || []).length
      };
      powerRows.push(row);
      (c.points || []).forEach(function (pid) { byPoint[pid] = row; });
    });

    return { byPoint: byPoint, powerRows: powerRows };
  }

  function buildPanelSchedule(house, rules, plan) {
    var indexed = buildCircuitIndexMap(house, rules, plan);
    var rows = indexed.powerRows;
    var rcdCount = rows.filter(function (r) { return r.hasRcd; }).length;
    var mcbCount = rows.length - rcdCount;
    var chk = plan && plan.engine ? checkOf(house, rules, plan) : null;
    var mainAmp = chk ? chk.electrical.mainA : 63, mainWire = chk ? chk.electrical.mainWire : 16;
    var used = 2 + 3 + mcbCount + rcdCount * 2, boxModules = [16, 20, 24, 32, 36, 40, 48, 60, 72].find(function (n) { return n >= used + 3; }) || used + 3;

    /* 地暖分集水器分组与整卷切割表 */
    var manifolds = {};
    (plan && plan.heatingLoops || []).forEach(function (loop) {
      var mid = loop.manifoldId || 'MF';
      if (!manifolds[mid]) {
        var mp = (house.points || []).find(function (p) { return p.id === mid; });
        var mRoom = mp && (house.rooms || []).find(function (r) { return r.id === mp.roomId; });
        manifolds[mid] = {
          manifoldId: mid,
          location: (mRoom ? mRoom.name : '室内') + ' (' + mid + ')',
          loops: []
        };
      }
      manifolds[mid].loops.push(loop);
    });

    var manifoldSchedules = Object.keys(manifolds).map(function (mid) {
      var m = manifolds[mid];
      var maxLen = Math.max.apply(null, m.loops.map(function (l) { return l.length; }).concat([1]));
      var minLen = Math.min.apply(null, m.loops.map(function (l) { return l.length; }));
      var diffPct = maxLen > 0 ? Math.round(((maxLen - minLen) / maxLen) * 1000) / 10 : 0;
      var loopRows = m.loops.map(function (l, i) {
        /* 初调开度：按各环路水头损失差换算，最终以流量计读数为准 */
        var hy = chk && chk.heating.loops[l.id] || {}, valvePct = hy.valvePct || 100;
        return {
          loopNo: i + 1,
          id: l.id,
          roomName: l.roomName,
          spec: l.spec || rules.heating.pipeSpec,
          spacingMm: rules.heating.spacingMm || 200,
          coilM: r2((l.coilLength || 0) / 1000),
          leadM: r2((l.leadLength || 0) / 1000),
          reserveM: r2((l.reserve || 0) / 1000),
          totalM: r2((l.length || 0) / 1000),
          flowLh: hy.flowLh, dpKPa: hy.dpKPa,
          valveOpeningPct: valvePct
        };
      });
      return {
        manifoldId: mid,
        location: m.location,
        branchCount: loopRows.length,
        maxLenM: r2(maxLen / 1000),
        minLenM: r2(minLen / 1000),
        diffPct: diffPct,
        loops: loopRows
      };
    });

    var rollRow = plan && Procurement.build(plan, plan.effectiveRules || rules, {}).rows.find(function (r) { return /^PE-RT/.test(r.key); });
    var rollCuts = (rollRow && rollRow.cuts || []).map(function (r, i) {
      return { rollNo: i + 1, stockM: r.stockM, usedM: r1(r.stockM - r.leftM), remnantM: r.leftM, cutsText: r.loops.map(function (c) { return c.name + ' ' + c.m + 'm'; }).join(' ＋ ') };
    });

    return {
      mainSwitch: '2P ' + mainAmp + 'A 总开关（同时断火线零线）+ 过欠压保护器',
      mainWire: 'BV ' + mainWire + 'mm²',
      demand: chk ? chk.electrical : null,
      recommendedBox: boxModules + '位暗装强电箱（含3位备用）',
      rcdCount: rcdCount,
      mcbCount: mcbCount,
      circuits: rows,
      manifolds: manifoldSchedules,
      heatingRollCuts: rollCuts
    };
  }

  /* ==========================================================================
   * 3. 全案五合一透明材料+设备+人工预算单 & 防坑核价器
   * ======================================================================== */
  function buildFullBudget(house, rules, plan, FloorplanEngine, options) {
    options = options || {};
    var pos = buildPositioningSchedule(house, rules, plan), panel = buildPanelSchedule(house, rules, plan), areas = FloorplanEngine.computeHouseAreas(house), t = pos.totals;
    var pts = house.points || [], has = function (k) { return pts.filter(function (p) { return p.kind === k; }).length; };
    var crossovers = plan ? MepCalc.crossings(plan) : 0, perim = 0;
    (house.rooms || []).filter(function (r) { return r.heating; }).forEach(function (r) { r.polygon.forEach(function (p, i) { var q = r.polygon[(i + 1) % r.polygon.length]; perim += Math.hypot(p[0] - q[0], p[1] - q[1]); }); });
    var budgetRules = Object.assign({}, rules, { heating: (plan.effectiveRules || rules).heating });
    var pc = Procurement.build(plan, budgetRules, {
      box86: t.box86Count, splash: t.splashBoxCount, switch: t.switchCount, dual: t.dualSwitchCount, socket5: t.socket5Count, socket16: t.socket16Count, rj45: t.rj45Count,
      mixed: t.mixedTapCount, single: t.singleTapCount, heater: has('water_heater'), main: has('water_main'), angle: pts.filter(function (p) { return p.kind === 'mixed_tap' && p.fixture !== 'shower'; }).length * 2 + pts.filter(function (p) { return (p.kind === 'cold_tap' || p.kind === 'hot_tap') && p.fixture !== 'washer'; }).length + (has('water_heater') ? 2 : 0),
      panelBox: panel.circuits.length ? 1 : 0, panelBoxName: panel.recommendedBox, mainName: panel.mainSwitch, rcbo: panel.rcdCount, mcb: panel.mcbCount, rcboNote: '规格见配电系统图', leb: pts.filter(function (p) { return p.fixture === 'shower'; }).length ? new Set(pts.filter(function (p) { return p.fixture === 'shower'; }).map(function (p) { return p.roomId; })).size : 0,
      weakBox: has('weak_box'), foil: crossovers, manifolds: panel.manifolds.length, manifoldNote: panel.manifolds.map(function (m) { return m.branchCount + '路'; }).join(' + '), heatedArea: areas.heatedAreaM2, perimeterM: perim / 1000,
      labor: true, grossArea: areas.grossAreaM2, craft: plan.craft && plan.craft.mode
    });
    var includeLabor = options.includeLabor !== false, groups = pc.groups.filter(function (g) { return includeLabor || g.id !== 'labor'; }), grand = r2(pc.materialTotal + (includeLabor ? pc.laborTotal : 0));
    groups.forEach(function (g) { g.items.forEach(function (i) { i.qty = i.buy; i.unitPrice = i.price; i.specNote = i.note; }); });
    return { areas: areas, crossovers: crossovers, procurement: pc, groups: groups, materialTotal: pc.materialTotal, laborTotal: pc.laborTotal, grandTotal: grand, spareCost: pc.spareCost, perGrossM2: r1(grand / Math.max(1, areas.grossAreaM2)) };
  }

  /* ==========================================================================
   * 4. 业主防漏项后悔药体检 + 水电施工规范人话核查
   * ======================================================================== */
  function auditDesign(house, rules, plan) {
    var missingAlerts = [];
    var codeChecks = [];
    var rooms = house.rooms || [];
    var points = house.points || [];

    function roomPts(rid) { return points.filter(function (p) { return p.roomId === rid; }); }

    /* A. 业主装修防后悔漏项扫描（每一项都支持一键自动补点！） */
    var weakBox = points.find(function (p) { return p.kind === 'weak_box'; });
    if (weakBox) {
      var nearPower = points.some(function (p) {
        return (p.kind === 'socket' || p.kind === 'kitchen_socket') &&
          Math.hypot(p.position[0] - weakBox.position[0], p.position[1] - weakBox.position[1]) <= 900;
      });
      if (!nearPower) {
        missingAlerts.push({
          id: 'MISS_WB_PWR',
          severity: 'high',
          roomName: '玄关/客餐厅',
          title: '弱电箱旁未预留光猫/路由器电源插座',
          reason: '光纤猫和主路由必须插电，漏留会导致后期只能拉明线插线板。',
          fix: { roomId: weakBox.roomId, kind: 'socket', circuit: 'socket', circuitGroup: 'LD', height: 350, position: [weakBox.position[0] + 250, weakBox.position[1]], purpose: '弱电箱光猫电源' }
        });
      }
    }

    rooms.forEach(function (r) {
      var rps = roomPts(r.id);
      var b = r.polygon.reduce(function (a, v) {
        return { x0: Math.min(a.x0, v[0]), x1: Math.max(a.x1, v[0]), y0: Math.min(a.y0, v[1]), y1: Math.max(a.y1, v[1]) };
      }, { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity });

      if (r.type === 'bathroom') {
        var wcTap = rps.find(function (p) { return p.kind === 'cold_tap' || p.fixture === 'toilet'; });
        var hasSmartWcSocket = rps.some(function (p) {
          if (p.kind !== 'socket') return false;
          if ((p.height || 300) <= 650) return true;
          return wcTap && Math.hypot(p.position[0] - wcTap.position[0], p.position[1] - wcTap.position[1]) <= 900;
        });
        if (!hasSmartWcSocket) {
          var posWc = wcTap ? [wcTap.position[0] + 300, wcTap.position[1]] : [Math.round((b.x0 + b.x1) / 2), b.y1];
          missingAlerts.push({
            id: 'MISS_WC_' + r.id,
            severity: 'high',
            roomName: r.name,
            title: r.name + '缺少智能马桶防溅插座',
            reason: '即使现在买普通马桶，后期换智能马桶盖也必须有距地400mm防溅插座，返工需砸砖。',
            fix: { roomId: r.id, kind: 'socket', circuit: 'bathroom', circuitGroup: r.id, height: 400, position: posWc, purpose: r.name + '智能马桶防溅插座' }
          });
        }
        var hasMirrorSocket = rps.some(function (p) { return p.kind === 'socket' && (p.height || 300) >= 1000; });
        if (!hasMirrorSocket) {
          missingAlerts.push({
            id: 'MISS_MIR_' + r.id,
            severity: 'medium',
            roomName: r.name,
            title: r.name + '缺少浴室柜电吹风/电动牙刷高处插座',
            reason: '台盆旁建议距地1200~1300mm设五孔插座，方便吹风机和智能除雾镜供电。',
            fix: { roomId: r.id, kind: 'socket', circuit: 'bathroom', circuitGroup: r.id, height: 1300, position: [b.x0, Math.round(b.y0 + (b.y1 - b.y0) * 0.35)], purpose: r.name + '浴室柜吹风机插座' }
          });
        }
      }

      if (r.type === 'kitchen') {
        var hasFridgeDedicated = points.some(function (p) { return p.circuit === 'fridge' || /冰箱/.test(p.purpose || p.label || ''); });
        if (!hasFridgeDedicated) {
          missingAlerts.push({
            id: 'MISS_FRIDGE_' + r.id,
            severity: 'high',
            roomName: r.name,
            title: '冰箱未设独立常电插座',
            reason: '出差旅游拉掉全屋普通插座电闸时，独立冰箱回路可防止整箱食材腐烂发臭。',
            fix: { roomId: r.id, kind: 'kitchen_socket', circuit: 'fridge', circuitGroup: '1', height: 500, position: [b.x0, Math.round(b.y0 + 700)], purpose: '冰箱常电独立专线' }
          });
        }
        var sinkTap = rps.find(function (p) { return p.kind === 'mixed_tap'; });
        var hasUnderSink = rps.some(function (p) { return (p.kind === 'kitchen_socket' || p.kind === 'socket') && (p.height || 1100) <= 650 && p.circuit !== 'fridge'; });
        if (!hasUnderSink) {
          var sinkPos = sinkTap ? [sinkTap.position[0] + 350, sinkTap.position[1]] : [Math.round((b.x0 + b.x1) / 2), b.y1];
          missingAlerts.push({
            id: 'MISS_SINK_' + r.id,
            severity: 'high',
            roomName: r.name,
            title: '厨房水槽下方未留净水器/洗碗机插座',
            reason: '前置反渗透净水器、小厨宝、洗碗机、垃圾处理器均需水槽柜内距地500mm供电。',
            fix: { roomId: r.id, kind: 'kitchen_socket', circuit: 'kitchen', height: 500, position: sinkPos, purpose: '水槽下净水/洗碗机插座' }
          });
        }
      }

      if (r.type === 'bedroom') {
        var swCount = rps.filter(function (p) { return p.kind === 'switch'; }).length;
        var lightPt = rps.find(function (p) { return p.kind === 'light'; });
        if (swCount < 2 && lightPt) {
          missingAlerts.push({
            id: 'MISS_DUAL_' + r.id,
            severity: 'medium',
            roomName: r.name,
            title: r.name + '未设床头双控开关',
            reason: '冬天躺上床不用下地去门口关灯，进门+床头双控是卧室实用刚需。',
            fix: { roomId: r.id, kind: 'switch', circuit: 'lighting', circuitGroup: lightPt.circuitGroup || 'B', height: 650, controls: [lightPt.id], position: [b.x1, Math.round(b.y0 + (b.y1 - b.y0) * 0.35)], purpose: r.name + '床头双控开关' }
          });
        }
        if (!rps.some(function (p) { return p.kind === 'ac_socket'; })) {
          missingAlerts.push({
            id: 'MISS_AC_' + r.id,
            severity: 'high',
            roomName: r.name,
            title: r.name + '未留16A空调专用插座',
            reason: '卧室空调需4平方线+16A大三孔独立回路，普通10A插座无法插空调插头。',
            fix: { roomId: r.id, kind: 'ac_socket', circuit: 'ac', height: 2200, position: [Math.round(b.x0 + 450), b.y0], purpose: r.name + '空调16A专线' }
          });
        }
      }

      if (r.type === 'balcony') {
        if (!rps.some(function (p) { return p.kind === 'socket'; })) {
          missingAlerts.push({
            id: 'MISS_BAL_SOC_' + r.id,
            severity: 'medium',
            roomName: r.name,
            title: r.name + '未留洗衣机/电动晾衣架电源',
            reason: '阳台洗衣机、烘干机、扫地机器人基站均需预留防溅电源。',
            fix: { roomId: r.id, kind: 'socket', circuit: 'appliance', circuitGroup: '1', height: 1100, position: [b.x1, Math.round(b.y0 + 600)], purpose: '阳台洗衣机防溅插座' }
          });
        }
      }
    });

    /* B. 国标校核：全部由 MepCalc 现算，未算或需实测的项单独标明 */
    var chk = plan ? checkOf(house, rules, plan) : { list: [], counts: {} };
    codeChecks = chk.list;

    return {
      missingAlerts: missingAlerts,
      codeChecks: codeChecks,
      counts: chk.counts
    };
  }

  /* 一键对比三种水电走线工艺的真实算量与造价差异 */
  function compareCraftSchemes(PlannerCore, FloorplanEngine, house, rules, enableHeating) {
    var modes = [
      { mode: 'water-ceiling-power-floor', title: '水走顶 · 电走地', tag: '主流推荐', pros: '漏水好修，不影响地暖' },
      { mode: 'all-ceiling', title: '水电全走顶', tag: '高端易修', pros: '地面只有地暖，吊顶要留高' },
      { mode: 'all-floor', title: '水电全走地', tag: '经济省料', pros: '不占吊顶，但地面要加厚' }
    ];
    return modes.map(function (m) {
      var p = computePlan(PlannerCore, house, rules, { mode: m.mode, enableHeating: enableHeating, curvedCoils: false });
      var b = buildFullBudget(house, p.effectiveRules, p, FloorplanEngine, { includeLabor: true });
      var pipeM = 0;
      (p.bom || []).forEach(function (row) {
        if (/^(PPR|PVC)-/.test(row.spec)) pipeM += row.netLength / 1000;
      });
      return {
        mode: m.mode,
        title: m.title,
        tag: m.tag,
        pros: m.pros,
        pipeMeters: r1(pipeM),
        floorMm: p.levels.floorBuildUpMm,
        ceilMm: p.levels.waterCeilingDropMm,
        materialTotal: b.materialTotal,
        grandTotal: b.grandTotal
      };
    });
  }

  return {
    KIND_META: KIND_META,
    computePlan: computePlan,
    checkOf: checkOf,
    measurePointOnRoom: measurePointOnRoom,
    buildPositioningSchedule: buildPositioningSchedule,
    buildPanelSchedule: buildPanelSchedule,
    buildFullBudget: buildFullBudget,
    auditDesign: auditDesign,
    compareCraftSchemes: compareCraftSchemes
  };
});
