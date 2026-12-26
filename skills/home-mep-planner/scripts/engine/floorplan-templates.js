/* ============================================================================
 * FloorplanEngine — 生产级户型模板库、房间可视化拼装与墙体/门窗/点位自动合成引擎
 * 支持双击 file:// 离线运行，也可在 Node 测试中直接 require。
 * ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FloorplanEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var WALL_THICK = 200;

  /* 18 类面向业主与水电工的真实点位预设（映射到底层 PlannerCore 标准 kind/circuit） */
  var POINT_PRESETS = [
    { presetId: 'socket_5', label: '五孔插座', short: '普插', category: 'power', kind: 'socket', circuit: 'socket', height: 300, boxType: '86型暗盒×1', note: '距地300mm通用插座' },
    { presetId: 'socket_usb', label: '床头五孔+USB', short: '床插', category: 'power', kind: 'socket', circuit: 'socket', height: 650, boxType: '86型暗盒×1', note: '床头柜上方距地650mm' },
    { presetId: 'socket_tv', label: '电视/桌面联排插座', short: '联插', category: 'power', kind: 'socket', circuit: 'socket', height: 400, boxType: '86型联体盒×2', note: '电视柜/书桌距地400mm' },
    { presetId: 'socket_kit_sw', label: '厨房台面带开关插座', short: '厨插', category: 'power', kind: 'kitchen_socket', circuit: 'kitchen', height: 1100, boxType: '86型暗盒×1(带开关)', note: '橱柜台面以上距地1100mm' },
    { presetId: 'socket_under_sink', label: '水槽下电器插座(净水/洗碗机)', short: '厨专', category: 'power', kind: 'kitchen_socket', circuit: 'kitchen', height: 500, boxType: '86型暗盒+防溅盒', note: '水槽柜内距地500mm避开水源正下方' },
    { presetId: 'socket_fridge', label: '冰箱常电独立插座', short: '冰箱', category: 'power', kind: 'kitchen_socket', circuit: 'fridge', height: 500, boxType: '86型暗盒×1(专线)', note: '独立回路，离家断总电不断冰箱' },
    { presetId: 'socket_hood', label: '油烟机/壁挂炉高处插座', short: '烟机', category: 'power', kind: 'kitchen_socket', circuit: 'kitchen', height: 2150, boxType: '86型暗盒×1', note: '吊柜内或烟机罩内距地2150mm' },
    { presetId: 'socket_wet', label: '卫浴防溅插座(智能马桶/吹风)', short: '防溅', category: 'power', kind: 'socket', circuit: 'bathroom', height: 400, boxType: '86型暗盒+IP54防溅盒', note: '湿区防溅保护，马桶侧400/镜旁1300' },
    { presetId: 'socket_ac', label: '16A空调专用插座', short: '空调', category: 'power', kind: 'ac_socket', circuit: 'ac', height: 2200, boxType: '86型暗盒+16A三孔', note: '挂机距地2200mm / 柜机距地300mm独立专线' },
    { presetId: 'switch_1', label: '照明开关(单开/双控)', short: '开关', category: 'switch', kind: 'switch', circuit: 'lighting', height: 1300, boxType: '86型暗盒×1', note: '进门把手侧距门框150~200mm，距地1300mm' },
    { presetId: 'light_main', label: '房间主灯/吸顶灯', short: '主灯', category: 'switch', kind: 'light', circuit: 'lighting', mount: 'ceiling', boxType: '顶面圆盒/预留线头', note: '房间顶面居中，预留200mm灯线' },
    { presetId: 'panel_main', label: '全屋强电配电箱', short: '电箱', category: 'device', kind: 'panel', height: 1800, boxType: '暗装强电箱(16~24回路)', note: '入户门旁或玄关墙面，单排箱底边距地不低于1800mm，双排不低于1600mm' },
    { presetId: 'weak_box', label: '多媒体光纤弱电箱', short: '弱箱', category: 'device', kind: 'weak_box', height: 350, boxType: '400×300多媒体弱电箱', note: '光纤入户汇总箱，旁需配电源插座' },
    { presetId: 'weak_rj45', label: '超六类千兆网络面板', short: '网口', category: 'weak', kind: 'weak_outlet', height: 350, boxType: '86型暗盒+CAT6模块', note: '与强电间距≥300mm，交叉处锡纸屏蔽' },
    { presetId: 'water_main', label: '入户进水总阀+前置预留', short: '总水', category: 'water', kind: 'water_main', height: 450, boxType: 'PPR总球阀+活接', note: '厨卫进水起点，建议预留前置过滤器空间' },
    { presetId: 'water_heater', label: '燃气/电热水器接口', short: '热水器', category: 'water', kind: 'water_heater', height: 1350, boxType: '连体/单内丝弯×2(左热右冷)', note: '燃气热水器冷热接口距地1300~1400mm' },
    { presetId: 'tap_shower', label: '淋浴花洒混水口', short: '花洒', category: 'water', kind: 'mixed_tap', fixture: 'shower', height: 1100, boxType: 'PPR连体内丝弯(中心距150)', note: '严格左热右冷、水平一致，中心距150mm±2mm' },
    { presetId: 'tap_basin', label: '台盆/水槽冷热水口', short: '混水', category: 'water', kind: 'mixed_tap', fixture: 'basin', height: 500, boxType: 'PPR内丝弯×2+三角阀×2', note: '左热右冷间距150mm，墙砖齐平不凸出' },
    { presetId: 'tap_cold', label: '冷水角阀口(马桶/洗衣机)', short: '冷水', category: 'water', kind: 'cold_tap', fixture: 'toilet', height: 250, boxType: 'PPR内丝弯×1+止水角阀', note: '马桶左侧距地250mm / 洗衣机距地1100mm' },
    { presetId: 'manifold', label: '地暖分集水器箱', short: '分水', category: 'heating', kind: 'manifold', height: 400, boxType: '黄铜分集水器+暗装箱', note: '每台不宜超过8路，下方地面引管加波纹护套' }
  ];

  var FURNITURE_PRESETS = [
    { kind: 'bed', label: '双人床 1.8×2.0m', w: 1800, h: 2000, zMax: 550, blockHeating: false },
    { kind: 'wardrobe', label: '定制衣柜 2.0×0.6m', w: 2000, h: 600, zMax: 2400, blockHeating: true },
    { kind: 'cabinet', label: '厨房地柜 2.4×0.6m', w: 2400, h: 600, zMax: 850, blockHeating: true },
    { kind: 'vanity', label: '浴室柜 1.0×0.55m', w: 1000, h: 550, zMax: 820, blockHeating: true },
    { kind: 'sofa', label: '三人沙发 2.6×0.95m', w: 2600, h: 950, zMax: 850, blockHeating: false },
    { kind: 'tv_stand', label: '电视柜 2.2×0.45m', w: 2200, h: 450, zMax: 480, blockHeating: false },
    { kind: 'table', label: '餐桌/书桌 1.4×0.8m', w: 1400, h: 800, zMax: 750, blockHeating: false },
    { kind: 'appliance', label: '洗衣/冰箱位 0.7×0.7m', w: 700, h: 700, zMax: 1800, blockHeating: true }
  ];

  var ROOM_TYPES = [
    { type: 'living', label: '客餐厅/玄关', defaultW: 4200, defaultH: 6000, heating: true },
    { type: 'bedroom', label: '卧室', defaultW: 3400, defaultH: 3800, heating: true },
    { type: 'kitchen', label: '厨房', defaultW: 3000, defaultH: 2400, heating: false },
    { type: 'bathroom', label: '卫生间', defaultW: 2000, defaultH: 2600, heating: true },
    { type: 'balcony', label: '阳台', defaultW: 3800, defaultH: 1500, heating: false },
    { type: 'other', label: '书房/衣帽间/走廊', defaultW: 2600, defaultH: 2800, heating: true }
  ];

  /* 两间房内墙面隔多远还算“共用一堵墙”。同一列房间宽度不一时，隔墙会一段厚一段薄 */
  var MAX_WALL = 450;
  function clone(v) { return JSON.parse(JSON.stringify(v)); }
  function rectPoly(x, y, w, h) {
    return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
  }
  function polyBounds(poly) {
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (var i = 0; i < poly.length; i++) {
      if (poly[i][0] < x0) x0 = poly[i][0];
      if (poly[i][0] > x1) x1 = poly[i][0];
      if (poly[i][1] < y0) y0 = poly[i][1];
      if (poly[i][1] > y1) y1 = poly[i][1];
    }
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0, x1: x1, y1: y1 };
  }

  /* 从 rooms 自动合成标准外墙、隔墙与相邻门窗洞口，让用户改房间尺寸/拖房间后 3D 和算量立即无缝工作 */
  function rebuildWalls(house, options) {
    options = options || {};
    var rooms = house.rooms || [];
    if (!rooms.length) return house;

    /* 承重墙记成“哪个房间的哪面墙、从哪到哪”，房间改尺寸后照样能标回去。options.from 是改动前的房间 */
    var bearing = bearingSpans(house.walls, options.from || rooms);

    var rBoxes = rooms.map(function (r) {
      var b = polyBounds(r.polygon);
      r.polygon = rectPoly(b.x, b.y, b.w, b.h);
      return { id: r.id, room: r, x0: b.x, y0: b.y, x1: b.x1, y1: b.y1, w: b.w, h: b.h };
    });

    var walls = [];
    var wallIdSeq = 1;
    function addWallSeg(ax, ay, bx, by, thick, bearingHint) {
      if (Math.hypot(bx - ax, by - ay) < 80) return null;
      /* 合并共线重叠墙段 */
      var horiz = Math.abs(ay - by) < 1;
      for (var i = 0; i < walls.length; i++) {
        var w = walls[i];
        var wHoriz = Math.abs(w.from[1] - w.to[1]) < 1;
        if (horiz && wHoriz && Math.abs(w.from[1] - ay) <= 5) {
          var lo1 = Math.min(w.from[0], w.to[0]), hi1 = Math.max(w.from[0], w.to[0]);
          var lo2 = Math.min(ax, bx), hi2 = Math.max(ax, bx);
          if (Math.max(lo1, lo2) <= Math.min(hi1, hi2) + 220) {
            w.from = [Math.min(lo1, lo2), w.from[1]];
            w.to = [Math.max(hi1, hi2), w.from[1]];
            w.loadBearing = !!(w.loadBearing || bearingHint);
            return w;
          }
        } else if (!horiz && !wHoriz && Math.abs(w.from[0] - ax) <= 5) {
          var vlo1 = Math.min(w.from[1], w.to[1]), vhi1 = Math.max(w.from[1], w.to[1]);
          var vlo2 = Math.min(ay, by), vhi2 = Math.max(ay, by);
          if (Math.max(vlo1, vlo2) <= Math.min(vhi1, vhi2) + 220) {
            w.from = [w.from[0], Math.min(vlo1, vlo2)];
            w.to = [w.from[0], Math.max(vhi1, vhi2)];
            w.loadBearing = !!(w.loadBearing || bearingHint);
            return w;
          }
        }
      }
      var nw = {
        id: 'W' + String(wallIdSeq++).padStart(2, '0'),
        from: [Math.round(ax), Math.round(ay)],
        to: [Math.round(bx), Math.round(by)],
        thickness: thick || WALL_THICK,
        loadBearing: !!bearingHint
      };
      walls.push(nw);
      return nw;
    }

    /* 对每个房间的四条边：若外侧 WALL_THICK 范围内有邻居，则在中间生成共享内墙并自动确保有门；否则生成外墙 */
    var sharedPairs = [];
    rBoxes.forEach(function (rb, idx) {
      /* 南边 y = y0, 外法向 -y */
      var southShared = false;
      /* 北边 y = y1, 外法向 +y */
      var northShared = false;
      /* 西边 x = x0, 外法向 -x */
      var westShared = false;
      /* 东边 x = x1, 外法向 +x */
      var eastShared = false;

      rBoxes.forEach(function (other, jdx) {
        if (idx === jdx) return;
        /* rb 北边 vs other 南边 */
        var gapN = other.y0 - rb.y1;
        if (gapN >= -10 && gapN <= MAX_WALL) {
          var ox0 = Math.max(rb.x0, other.x0), ox1 = Math.min(rb.x1, other.x1);
          if (ox1 - ox0 >= 400) {
            northShared = true;
            { /* 每对相邻房间只会以“北邻/东邻”出现一次，不能再按序号过滤，否则西侧、南侧房间没有隔墙和门 */
              var wy = Math.round((rb.y1 + other.y0) / 2);
              var wObj = addWallSeg(ox0 - 100, wy, ox1 + 100, wy, Math.max(120, gapN || 200), false);
              sharedPairs.push({ a: rb, b: other, orient: 'h', lo: ox0, hi: ox1, aSide: rb.y1, bSide: other.y0, wall: wObj });
            }
          }
        }
        var gapS = rb.y0 - other.y1;
        if (gapS >= -10 && gapS <= MAX_WALL && Math.min(rb.x1, other.x1) - Math.max(rb.x0, other.x0) >= 400) {
          southShared = true;
        }
        /* rb 东边 vs other 西边 */
        var gapE = other.x0 - rb.x1;
        if (gapE >= -10 && gapE <= MAX_WALL) {
          var oy0 = Math.max(rb.y0, other.y0), oy1 = Math.min(rb.y1, other.y1);
          if (oy1 - oy0 >= 400) {
            eastShared = true;
            { /* 每对相邻房间只会以“北邻/东邻”出现一次，不能再按序号过滤，否则西侧、南侧房间没有隔墙和门 */
              var wx = Math.round((rb.x1 + other.x0) / 2);
              var wObjV = addWallSeg(wx, oy0 - 100, wx, oy1 + 100, Math.max(120, gapE || 200), false);
              sharedPairs.push({ a: rb, b: other, orient: 'v', lo: oy0, hi: oy1, aSide: rb.x1, bSide: other.x0, wall: wObjV });
            }
          }
        }
        var gapW = rb.x0 - other.x1;
        if (gapW >= -10 && gapW <= MAX_WALL && Math.min(rb.y1, other.y1) - Math.max(rb.y0, other.y0) >= 400) {
          westShared = true;
        }
      });

      /* 为未完全被邻居覆盖的外侧边补外墙 */
      addOuterSegments(rb, rBoxes, idx, addWallSeg);
      void southShared; void northShared; void westShared; void eastShared;
    });

    house.walls = walls;

    /* 修正并补齐门窗洞口的 wallId，并在需要时自动生成相邻房间门洞（防止路由断路！） */
    var openings = (house.openings || []).filter(function (op) {
      return rooms.some(function (r) { return r.id === op.roomId; });
    });

    /* 将现有门窗绑定到最近的墙体，且钳制在房间边长内 */
    openings.forEach(function (op) {
      var rb = rBoxes.find(function (x) { return x.id === op.roomId; });
      if (!rb) return;
      snapOpeningToRoomAndWall(op, rb, walls);
    });

    var bathCount = rooms.filter(function (r) { return r.type === 'bathroom'; }).length;
    if (options.autoDoors !== false) {
      /* 检查连通性：确保客餐厅/走廊与相邻房间之间有门洞，使水电管线可跨房间穿行 */
      var adjConnected = {};
      openings.filter(function (o) { return o.type === 'door'; }).forEach(function (o) {
        adjConnected[o.wallId] = true;
      });
      function isPair(sp, id, type) { return (sp.a.id === id && sp.b.room.type === type) || (sp.b.id === id && sp.a.room.type === type); }
      var suite = bathCount >= 2 && sharedPairs.some(function (sp) { return isPair(sp, 'BA1', 'bedroom') && sp.hi - sp.lo >= 850; });
      sharedPairs.forEach(function (sp) {
        if (!sp.wall) return;
        if (suite && isPair(sp, 'BA1', 'living')) return; /* 主卫已从主卧进出，不再向客厅开第二扇门 */
        /* 若两卫相邻或两卧相邻且均已通往客厅，不强行在两卫/两卧间开门 */
        var types = [sp.a.room.type, sp.b.room.type];
        var hasHub = types.indexOf('living') >= 0 || types.indexOf('corridor') >= 0 ||
          (types.indexOf('bedroom') >= 0 && (sp.a.id === 'WIC' || sp.b.id === 'WIC' || ((sp.a.id === 'BA1' || sp.b.id === 'BA1') && bathCount >= 2)));
        var anyDoorOnWall = openings.some(function (o) {
          if (o.type !== 'door') return false;
          if (sp.orient === 'h') {
            var my = (o.start[1] + o.end[1]) / 2;
            var mx = (o.start[0] + o.end[0]) / 2;
            return Math.abs(my - sp.wall.from[1]) <= MAX_WALL / 2 + 20 && mx >= sp.lo && mx <= sp.hi;
          } else {
            var mx2 = (o.start[0] + o.end[0]) / 2;
            var my2 = (o.start[1] + o.end[1]) / 2;
            return Math.abs(mx2 - sp.wall.from[0]) <= MAX_WALL / 2 + 20 && my2 >= sp.lo && my2 <= sp.hi;
          }
        });
        if (!anyDoorOnWall && (hasHub || rBoxes.length <= 3)) {
          var span = sp.hi - sp.lo;
          if (span >= 850) {
            var doorW = (types.indexOf('balcony') >= 0 && span >= 2000) ? 1800 : (types.indexOf('bathroom') >= 0 ? 800 : 900);
            var mid = Math.round(((sp.lo + sp.hi) / 2) / 50) * 50;
            var d0 = Math.max(sp.lo + 100, mid - doorW / 2);
            var d1 = Math.min(sp.hi - 100, d0 + doorW);
            var idBase = 'D_' + sp.a.id + '_' + sp.b.id;
            if (sp.orient === 'h') {
              openings.push({ id: idBase + '_A', roomId: sp.a.id, wallId: sp.wall.id, type: 'door', start: [d0, sp.aSide], end: [d1, sp.aSide], sillHeight: 0, height: 2100 });
              openings.push({ id: idBase + '_B', roomId: sp.b.id, wallId: sp.wall.id, type: 'door', start: [d0, sp.bSide], end: [d1, sp.bSide], sillHeight: 0, height: 2100 });
            } else {
              openings.push({ id: idBase + '_A', roomId: sp.a.id, wallId: sp.wall.id, type: 'door', start: [sp.aSide, d0], end: [sp.aSide, d1], sillHeight: 0, height: 2100 });
              openings.push({ id: idBase + '_B', roomId: sp.b.id, wallId: sp.wall.id, type: 'door', start: [sp.bSide, d0], end: [sp.bSide, d1], sillHeight: 0, height: 2100 });
            }
          }
        }
      });
    }

    house.openings = openings;

    /* 确保所有点位与家具仍在合法房间边界上 */
    (house.points || []).forEach(function (pt) {
      var rb = rBoxes.find(function (x) { return x.id === pt.roomId; }) || rBoxes[0];
      if (!rb) return;
      pt.roomId = rb.id;
      var mount = pt.mount || (pt.kind === 'light' ? 'ceiling' : 'wall');
      if (mount === 'ceiling') {
        pt.position = [
          Math.min(rb.x1 - 150, Math.max(rb.x0 + 150, pt.position[0])),
          Math.min(rb.y1 - 150, Math.max(rb.y0 + 150, pt.position[1]))
        ];
      } else {
        pt.position = snapPointToRoomBox(pt.position, rb);
      }
    });

    (house.fixedFurniture || []).forEach(function (f) {
      var rb = rBoxes.find(function (x) { return x.id === f.roomId; });
      if (!rb) return;
      var fb = polyBounds(f.polygon);
      var fw = Math.min(fb.w, Math.max(400, rb.w - 200));
      var fh = Math.min(fb.h, Math.max(400, rb.h - 200));
      var fx = Math.min(rb.x1 - fw, Math.max(rb.x0, fb.x));
      var fy = Math.min(rb.y1 - fh, Math.max(rb.y0, fb.y));
      f.polygon = rectPoly(fx, fy, fw, fh);
    });

    bearing.forEach(function (q) {
      var rb = rBoxes.find(function (x) { return x.id === q.roomId; });
      if (!rb) return;
      var lo = q.k ? rb.y0 : rb.x0, hi = q.k ? rb.y1 : rb.x1;
      markBearingSpan(house, rb, q.k, q.far, lo + q.a, q.z == null ? hi : Math.min(hi, lo + q.z));
    });
    if (bearing.length) rebindOpenings(house);
    return house;
  }

  /* k = 0 是东西向的墙（南墙、北墙），k = 1 是南北向的墙（西墙、东墙）；far 指北墙或东墙 */
  function bearingSpans(walls, rooms) {
    var out = [];
    (walls || []).forEach(function (w) {
      if (!w.loadBearing) return;
      var k = Math.abs(w.from[1] - w.to[1]) < 1 ? 0 : 1, line = w.from[1 - k], hits = [];
      var lo = Math.min(w.from[k], w.to[k]), hi = Math.max(w.from[k], w.to[k]);
      rooms.forEach(function (r) {
        var b = polyBounds(r.polygon), rlo = k ? b.y : b.x, rhi = k ? b.y1 : b.x1, c = Math.max(lo, rlo), d = Math.min(hi, rhi);
        if (d - c < 100) return;
        [false, true].forEach(function (far) {
          var edge = k ? (far ? b.x1 : b.x) : (far ? b.y1 : b.y), g = (line - edge) * (far ? 1 : -1);
          if (g < -20 || g > MAX_WALL / 2 + 20) return;
          hits.push({ roomId: r.id, k: k, far: far, a: c - rlo <= 20 ? 0 : c - rlo, z: rhi - d <= 20 ? null : d - rlo });
        });
      });
      var full = hits.filter(function (q) { return q.a === 0 && q.z == null; });
      out = out.concat(full.length ? full : hits);
    });
    return out;
  }
  /* 把房间一面墙的 from–to 段标成承重，只切这一段，不牵连隔壁房间的墙。返回命中的墙段数 */
  function markBearingSpan(house, room, k, far, from, to) {
    var b = room.polygon ? polyBounds(room.polygon) : { x: room.x0, y: room.y0, x1: room.x1, y1: room.y1 };
    var lo0 = k ? b.y : b.x, hi0 = k ? b.y1 : b.x1, line = k ? (far ? b.x1 : b.x) : (far ? b.y1 : b.y);
    var a = from <= lo0 ? from - 100 : from, z = to >= hi0 ? to + 100 : to, keep = [], hit = 0;
    house.walls.forEach(function (W) {
      var along = Math.abs(W.from[1 - k] - W.to[1 - k]) < 1, lo = Math.min(W.from[k], W.to[k]), hi = Math.max(W.from[k], W.to[k]), g = (W.from[1 - k] - line) * (far ? 1 : -1);
      var c = Math.max(lo, a), d = Math.min(hi, z);
      if (!along || g < -20 || g > 340 || d - c < 100) { keep.push(W); return; }
      hit++;
      var cuts = [[lo, c, W.loadBearing], [c, d, true], [d, hi, W.loadBearing]].filter(function (x) { return x[1] - x[0] > 1; });
      cuts.forEach(function (x, j) {
        var f = W.from.slice(), t = W.to.slice(); f[k] = x[0]; t[k] = x[1];
        keep.push(Object.assign({}, W, { id: cuts.length > 1 ? W.id + 'abc'[j] : W.id, from: f, to: t, loadBearing: !!x[2] }));
      });
    });
    house.walls = keep;
    return hit;
  }
  /* 墙切过以后，门窗重新认领自己所在的那一段 */
  function rebindOpenings(house) {
    (house.openings || []).forEach(function (o) {
      var k = Math.abs(o.start[1] - o.end[1]) < 1 ? 0 : 1, mid = (o.start[k] + o.end[k]) / 2, c = o.start[1 - k];
      var W = house.walls.filter(function (q) { return Math.abs(q.from[1 - k] - q.to[1 - k]) < 1 && Math.min(q.from[k], q.to[k]) <= mid && Math.max(q.from[k], q.to[k]) >= mid; })
        .sort(function (m, n) { return Math.abs(m.from[1 - k] - c) - Math.abs(n.from[1 - k] - c); })[0];
      if (W) o.wallId = W.id;
    });
  }

  /* ------------------------------------------------------------------
   * 改房间尺寸（毫米，不取整）。西南角不动，往东、往北长。
   * 墙上的点位、门窗、贴墙的柜子跟着墙走；东边、北边的房间整体平移，隔墙厚度保持原样。
   * ---------------------------------------------------------------- */
  function sideOf(pos, b) {
    var d = [Math.abs(pos[1] - b.y), Math.abs(pos[0] - b.x1), Math.abs(pos[1] - b.y1), Math.abs(pos[0] - b.x)], m = Math.min.apply(null, d);
    return m <= 60 ? d.indexOf(m) : -1;
  }
  function followWalls(house, roomId, b0, b1) {
    var shift = [b1.y - b0.y, b1.x1 - b0.x1, b1.y1 - b0.y1, b1.x - b0.x];
    function push(pos, side) { if (side >= 0) pos[side % 2 ? 0 : 1] += shift[side]; }
    (house.points || []).forEach(function (p) {
      if (p.roomId !== roomId) return;
      p.position = p.position.slice();
      if ((p.mount || (p.kind === 'light' ? 'ceiling' : 'wall')) === 'ceiling') {
        /* 原来在正中的灯，改完还在正中 */
        if (Math.abs(p.position[0] - (b0.x + b0.x1) / 2) <= 25) p.position[0] = Math.round((b1.x + b1.x1) / 2);
        if (Math.abs(p.position[1] - (b0.y + b0.y1) / 2) <= 25) p.position[1] = Math.round((b1.y + b1.y1) / 2);
      } else push(p.position, sideOf(p.position, b0));
    });
    (house.openings || []).forEach(function (o) {
      if (o.roomId !== roomId) return;
      var s = sideOf([(o.start[0] + o.end[0]) / 2, (o.start[1] + o.end[1]) / 2], b0);
      o.start = o.start.slice(); o.end = o.end.slice(); push(o.start, s); push(o.end, s);
    });
    [house.fixedFurniture, house.movableFurniture].forEach(function (L) {
      (L || []).forEach(function (f) {
        if (f.roomId !== roomId) return;
        var q = polyBounds(f.polygon), dx = Math.abs(q.x1 - b0.x1) <= 60 && Math.abs(q.x - b0.x) > 60 ? shift[1] : Math.abs(q.x - b0.x) <= 60 ? shift[3] : 0;
        var dy = Math.abs(q.y1 - b0.y1) <= 60 && Math.abs(q.y - b0.y) > 60 ? shift[2] : Math.abs(q.y - b0.y) <= 60 ? shift[0] : 0;
        f.polygon = f.polygon.map(function (v) { return [v[0] + dx, v[1] + dy]; });
      });
    });
  }
  /* 同一个门洞在隔壁房间的那一半 */
  function openingTwin(house, o) {
    var k = Math.abs(o.start[1] - o.end[1]) < 1 ? 0 : 1, lo = Math.min(o.start[k], o.end[k]), hi = Math.max(o.start[k], o.end[k]);
    return (house.openings || []).find(function (q) {
      return q !== o && q.type === o.type && q.roomId !== o.roomId && Math.abs(q.start[1 - k] - q.end[1 - k]) < 1 && Math.abs(q.start[1 - k] - o.start[1 - k]) <= MAX_WALL + 20 &&
        Math.abs(Math.min(q.start[k], q.end[k]) - lo) <= 5 && Math.abs(Math.max(q.start[k], q.end[k]) - hi) <= 5;
    });
  }
  function shiftRooms(house, ids, k, by) {
    if (!by || !ids.length) return;
    function mv(v) { v = v.slice(); v[k] += by; return v; }
    function on(q) { return ids.indexOf(q.roomId) >= 0; }
    var twins = (house.openings || []).filter(on).filter(function (o) { return Math.abs(o.start[1 - k] - o.end[1 - k]) < 1; })
      .map(function (o) { return openingTwin(house, o); }).filter(function (q) { return q && !on(q); });
    house.rooms.forEach(function (r) { if (ids.indexOf(r.id) >= 0) r.polygon = r.polygon.map(mv); });
    (house.points || []).filter(on).forEach(function (p) { p.position = mv(p.position); });
    (house.openings || []).filter(function (o) { return on(o) || twins.indexOf(o) >= 0; }).forEach(function (o) { o.start = mv(o.start); o.end = mv(o.end); });
    [house.fixedFurniture, house.movableFurniture].forEach(function (L) { (L || []).filter(on).forEach(function (f) { f.polygon = f.polygon.map(mv); }); });
  }
  function resizeRoom(house, roomId, w, h) {
    var room = house.rooms.find(function (r) { return r.id === roomId; }), from = clone(house.rooms), pushed = {};
    [Math.round(w), Math.round(h)].forEach(function (size, k) {
      function lo(b, j) { return j ? b.y : b.x; } function hi(b, j) { return j ? b.y1 : b.x1; }
      var b0 = polyBounds(room.polygon), edge = hi(b0, k), box = {}, pairs = [];
      if (size === edge - lo(b0, k)) return;
      house.rooms.forEach(function (r) { box[r.id] = polyBounds(r.polygon); });
      var behind = house.rooms.filter(function (r) { return r !== room && lo(box[r.id], k) >= edge - 10; }).map(function (r) { return r.id; });
      house.rooms.forEach(function (f) {
        if (behind.indexOf(f.id) >= 0) return;
        behind.forEach(function (q) {
          var A = box[f.id], B = box[q], gap = lo(B, k) - hi(A, k);
          if (gap >= -10 && gap <= MAX_WALL && Math.min(hi(A, 1 - k), hi(B, 1 - k)) - Math.max(lo(A, 1 - k), lo(B, 1 - k)) > 10) pairs.push([f.id, q]);
        });
      });
      function thinnest() { return Math.min.apply(null, pairs.map(function (p) { return lo(box[p[1]], k) - hi(box[p[0]], k); })); }
      var g0 = pairs.length ? thinnest() : 0;
      room.polygon = k ? rectPoly(b0.x, b0.y, b0.w, size) : rectPoly(b0.x, b0.y, size, b0.h);
      box[roomId] = polyBounds(room.polygon);
      followWalls(house, roomId, b0, box[roomId]);
      var by = pairs.length ? g0 - thinnest() : 0;
      if (by) { shiftRooms(house, behind, k, by); behind.forEach(function (id) { pushed[id] = true; }); }
    });
    rebuildWalls(house, { autoDoors: false, from: from });
    return { pushed: Object.keys(pushed), overlaps: roomOverlaps(house) };
  }
  function roomOverlaps(house) {
    var out = [], B = (house.rooms || []).map(function (r) { return { r: r, b: polyBounds(r.polygon) }; });
    B.forEach(function (p, i) {
      B.slice(i + 1).forEach(function (q) {
        var w = Math.min(p.b.x1, q.b.x1) - Math.max(p.b.x, q.b.x), h = Math.min(p.b.y1, q.b.y1) - Math.max(p.b.y, q.b.y);
        if (w > 0 && h > 0) out.push([p.r.name, q.r.name]);
      });
    });
    return out;
  }

  function addOuterSegments(rb, allBoxes, selfIdx, addWallSeg) {
    /* 四条边分别扣除与邻居相邻的区间，剩余外露区间加 200mm 外墙 */
    var sides = [
      { dir: 'h', fixed: rb.y0 - 100, roomCoord: rb.y0, lo: rb.x0 - 100, hi: rb.x1 + 100, check: function (o) { return rb.y0 - o.y1 >= -10 && rb.y0 - o.y1 <= MAX_WALL ? [o.x0, o.x1] : null; } },
      { dir: 'h', fixed: rb.y1 + 100, roomCoord: rb.y1, lo: rb.x0 - 100, hi: rb.x1 + 100, check: function (o) { return o.y0 - rb.y1 >= -10 && o.y0 - rb.y1 <= MAX_WALL ? [o.x0, o.x1] : null; } },
      { dir: 'v', fixed: rb.x0 - 100, roomCoord: rb.x0, lo: rb.y0 - 100, hi: rb.y1 + 100, check: function (o) { return rb.x0 - o.x1 >= -10 && rb.x0 - o.x1 <= MAX_WALL ? [o.y0, o.y1] : null; } },
      { dir: 'v', fixed: rb.x1 + 100, roomCoord: rb.x1, lo: rb.y0 - 100, hi: rb.y1 + 100, check: function (o) { return o.x0 - rb.x1 >= -10 && o.x0 - rb.x1 <= MAX_WALL ? [o.y0, o.y1] : null; } }
    ];
    sides.forEach(function (s) {
      var intervals = [[s.lo, s.hi]];
      allBoxes.forEach(function (o, j) {
        if (j === selfIdx) return;
        var cut = s.check(o);
        if (!cut || cut[1] <= cut[0]) return;
        var next = [];
        intervals.forEach(function (iv) {
          if (cut[1] <= iv[0] || cut[0] >= iv[1]) { next.push(iv); return; }
          if (cut[0] > iv[0] + 80) next.push([iv[0], cut[0]]);
          if (cut[1] < iv[1] - 80) next.push([cut[1], iv[1]]);
        });
        intervals = next;
      });
      intervals.forEach(function (iv) {
        if (s.dir === 'h') addWallSeg(iv[0], s.fixed, iv[1], s.fixed, WALL_THICK, false);
        else addWallSeg(s.fixed, iv[0], s.fixed, iv[1], WALL_THICK, false);
      });
    });
  }

  /* 贴到最近的墙面上，精确到 1mm */
  function snapPointToRoomBox(pos, rb) {
    var x = pos[0], y = pos[1];
    var candidates = [
      [Math.min(rb.x1 - 50, Math.max(rb.x0 + 50, x)), rb.y0],
      [Math.min(rb.x1 - 50, Math.max(rb.x0 + 50, x)), rb.y1],
      [rb.x0, Math.min(rb.y1 - 50, Math.max(rb.y0 + 50, y))],
      [rb.x1, Math.min(rb.y1 - 50, Math.max(rb.y0 + 50, y))]
    ];
    var best = candidates[0], bestD = Infinity;
    for (var i = 0; i < candidates.length; i++) {
      var d = Math.hypot(x - candidates[i][0], y - candidates[i][1]);
      if (d < bestD) { bestD = d; best = candidates[i]; }
    }
    return [Math.round(best[0]), Math.round(best[1])];
  }

  function snapOpeningToRoomAndWall(op, rb, walls) {
    var horiz = Math.abs(op.start[1] - op.end[1]) <= Math.abs(op.start[0] - op.end[0]);
    if (horiz) {
      var y = Math.abs(op.start[1] - rb.y0) < Math.abs(op.start[1] - rb.y1) ? rb.y0 : rb.y1;
      var len = Math.min(rb.w - 200, Math.max(600, Math.abs(op.end[0] - op.start[0])));
      var x0 = Math.min(rb.x1 - 100 - len, Math.max(rb.x0 + 100, Math.min(op.start[0], op.end[0])));
      op.start = [Math.round(x0), y];
      op.end = [Math.round(x0 + len), y];
    } else {
      var x = Math.abs(op.start[0] - rb.x0) < Math.abs(op.start[0] - rb.x1) ? rb.x0 : rb.x1;
      var vlen = Math.min(rb.h - 200, Math.max(600, Math.abs(op.end[1] - op.start[1])));
      var y0 = Math.min(rb.y1 - 100 - vlen, Math.max(rb.y0 + 100, Math.min(op.start[1], op.end[1])));
      op.start = [x, Math.round(y0)];
      op.end = [x, Math.round(y0 + vlen)];
    }
    /* 找匹配的墙体 ID */
    var mx = (op.start[0] + op.end[0]) / 2, my = (op.start[1] + op.end[1]) / 2;
    var bestW = null, bestWD = Infinity;
    walls.forEach(function (w) {
      var wHoriz = Math.abs(w.from[1] - w.to[1]) < 1;
      if (wHoriz !== horiz) return;
      var d = horiz ? Math.abs(w.from[1] - my) : Math.abs(w.from[0] - mx);
      var inSpan = horiz
        ? (mx >= Math.min(w.from[0], w.to[0]) - 150 && mx <= Math.max(w.from[0], w.to[0]) + 150)
        : (my >= Math.min(w.from[1], w.to[1]) - 150 && my <= Math.max(w.from[1], w.to[1]) + 150);
      if (inSpan && d < bestWD) { bestWD = d; bestW = w; }
    });
    if (bestW) op.wallId = bestW.id;
  }

  /* 一键为指定房间按功能智能补齐标准水电点位（不重复添加已有同类点位） */
  /* 卧室插座超过 8 个就按左右两半分成两路：一路太长，末端压降会超 5% */
  function splitBedroomSockets(house) {
    var pts = (house.points || []).filter(function (p) { return p.circuit === 'socket' && (p.circuitGroup === 'BR' || p.circuitGroup === 'BR_E'); });
    var by = {}; pts.forEach(function (p) { (by[p.roomId] = by[p.roomId] || []).push(p); });
    var ids = Object.keys(by);
    if (pts.length <= 8 || ids.length < 2) { pts.forEach(function (p) { p.circuitGroup = 'BR'; }); return; }
    function cx(id) { var b = polyBounds(house.rooms.find(function (r) { return r.id === id; }).polygon); return (b.x + b.x1) / 2; }
    ids.sort(function (m, n) { return cx(m) - cx(n); });
    var acc = 0; ids.forEach(function (id) { var g = acc < pts.length / 2 - 0.01 ? 'BR' : 'BR_E'; acc += by[id].length; by[id].forEach(function (p) { p.circuitGroup = g; }); });
  }

  function autoPopulateRoomPoints(house, roomId) {
    var room = (house.rooms || []).find(function (r) { return r.id === roomId; });
    if (!room) return 0;
    var b = polyBounds(room.polygon);
    var existing = (house.points || []).filter(function (p) { return p.roomId === roomId; });
    var added = 0;

    function nextId(prefix) {
      var n = 1;
      while (house.points.some(function (p) { return p.id === prefix + '_' + n; })) n++;
      return prefix + '_' + n;
    }
    function hasKind(k) { return existing.some(function (p) { return p.kind === k; }); }
    function countKind(k) { return existing.filter(function (p) { return p.kind === k; }).length; }
    function round50(v) { return Math.round(v / 50) * 50; }
    function pushPt(spec) {
      var pt = Object.assign({ id: nextId(spec.prefix || 'PT'), roomId: room.id, mount: spec.mount || 'wall' }, spec.data);
      delete pt.prefix;
      house.points.push(pt);
      existing.push(pt);
      added++;
      return pt;
    }

    /* 1. 每个房间必有主灯 + 照明开关 */
    var lightPt = existing.find(function (p) { return p.kind === 'light'; });
    var grp = (room.type === 'bedroom' || room.type === 'bathroom') ? 'B' : 'A';
    if (!lightPt) {
      lightPt = pushPt({
        prefix: 'L_' + room.id,
        mount: 'ceiling',
        data: { kind: 'light', position: [round50(b.x + b.w / 2), round50(b.y + b.h / 2)], circuit: 'lighting', circuitGroup: grp, label: room.name + '主灯' }
      });
    }
    if (!hasKind('switch')) {
      /* 找房间门洞旁 200mm 位置放开关 */
      var door = (house.openings || []).find(function (o) { return o.roomId === room.id && o.type === 'door'; });
      var swPos = [round50(b.x + 300), b.y];
      if (door) {
        if (Math.abs(door.start[1] - door.end[1]) < 5) {
          var sx = Math.max(door.start[0], door.end[0]) + 200;
          if (sx > b.x1 - 150) sx = Math.min(door.start[0], door.end[0]) - 200;
          swPos = [round50(Math.min(b.x1 - 150, Math.max(b.x + 150, sx))), door.start[1]];
        } else {
          var sy = Math.max(door.start[1], door.end[1]) + 200;
          if (sy > b.y1 - 150) sy = Math.min(door.start[1], door.end[1]) - 200;
          swPos = [door.start[0], round50(Math.min(b.y1 - 150, Math.max(b.y + 150, sy)))];
        }
      }
      pushPt({
        prefix: 'SW_' + room.id,
        data: { kind: 'switch', position: swPos, height: 1300, circuit: 'lighting', circuitGroup: grp, controls: [lightPt.id], label: room.name + '照明开关' }
      });
    }

    /* 2. 按房间类型智能配齐强弱电与给水点位 */
    if (room.type === 'living') {
      if (!house.points.some(function (p) { return p.kind === 'panel'; })) {
        pushPt({ prefix: 'PNL', data: { kind: 'panel', position: [round50(b.x + b.w * 0.65), b.y1], height: 1800, label: '全屋强电箱' } });
      }
      if (!house.points.some(function (p) { return p.kind === 'weak_box'; })) {
        pushPt({ prefix: 'WB', data: { kind: 'weak_box', position: [round50(b.x + b.w * 0.52), b.y1], height: 350, label: '光纤弱电箱' } });
        pushPt({ prefix: 'S_WB', data: { kind: 'socket', position: [round50(b.x + b.w * 0.56), b.y1], height: 350, circuit: 'socket', circuitGroup: 'LD', purpose: '弱电箱光猫电源' } });
      }
      if (countKind('socket') < 5) {
        pushPt({ prefix: 'S_TV', data: { kind: 'socket', position: [b.x1, round50(b.y + b.h * 0.42)], height: 400, circuit: 'socket', circuitGroup: 'LD', purpose: '电视墙插座1' } });
        pushPt({ prefix: 'S_TV', data: { kind: 'socket', position: [b.x1, round50(b.y + b.h * 0.48)], height: 400, circuit: 'socket', circuitGroup: 'LD', purpose: '电视墙插座2' } });
        pushPt({ prefix: 'S_SOFA', data: { kind: 'socket', position: [b.x, round50(b.y + b.h * 0.35)], height: 300, circuit: 'socket', circuitGroup: 'LD', purpose: '沙发侧手机充电' } });
        pushPt({ prefix: 'S_SOFA', data: { kind: 'socket', position: [b.x, round50(b.y + b.h * 0.55)], height: 300, circuit: 'socket', circuitGroup: 'LD', purpose: '沙发侧落地灯/扫地机' } });
        pushPt({ prefix: 'S_DIN', data: { kind: 'socket', position: [b.x, round50(b.y + b.h * 0.78)], height: 1100, circuit: 'socket', circuitGroup: 'LD', purpose: '餐边柜咖啡机/火锅插座' } });
      }
      if (!hasKind('weak_outlet')) {
        pushPt({ prefix: 'W_TV', data: { kind: 'weak_outlet', position: [b.x1, round50(b.y + b.h * 0.54)], height: 400, purpose: '电视千兆网口' } });
      }
      if (!hasKind('ac_socket')) {
        pushPt({ prefix: 'AC_LD', data: { kind: 'ac_socket', position: [b.x, round50(b.y + 450)], height: 300, circuit: 'ac', purpose: '客厅立式柜机16A专线' } });
      }
    } else if (room.type === 'bedroom') {
      if (countKind('socket') < 3) {
        pushPt({ prefix: 'S_BEDL', data: { kind: 'socket', position: [b.x1, round50(b.y + b.h * 0.28)], height: 650, circuit: 'socket', circuitGroup: 'BR', purpose: '床头左五孔+USB' } });
        pushPt({ prefix: 'S_BEDR', data: { kind: 'socket', position: [b.x1, round50(b.y + b.h * 0.72)], height: 650, circuit: 'socket', circuitGroup: 'BR', purpose: '床头右五孔+USB' } });
        pushPt({ prefix: 'S_DESK', data: { kind: 'socket', position: [b.x, round50(b.y + b.h * 0.45)], height: 400, circuit: 'socket', circuitGroup: 'BR', purpose: '卧室电视/书桌插座' } });
      }
      /* 床头双控开关 */
      if (countKind('switch') < 2 && lightPt) {
        pushPt({ prefix: 'SW_BED', data: { kind: 'switch', position: [b.x1, round50(b.y + b.h * 0.33)], height: 650, circuit: 'lighting', circuitGroup: grp, controls: [lightPt.id], purpose: '床头双控开关' } });
      }
      if (!hasKind('ac_socket')) {
        pushPt({ prefix: 'AC_' + room.id, data: { kind: 'ac_socket', position: [round50(b.x + 400), b.y], height: 2200, circuit: 'ac', purpose: room.name + '挂机空调16A专线' } });
      }
      if (!hasKind('weak_outlet')) {
        pushPt({ prefix: 'W_' + room.id, data: { kind: 'weak_outlet', position: [b.x, round50(b.y + b.h * 0.52)], height: 400, purpose: room.name + '书桌/AP网口' } });
      }
    } else if (room.type === 'kitchen') {
      if (!house.points.some(function (p) { return p.kind === 'water_main'; })) {
        pushPt({ prefix: 'WM', data: { kind: 'water_main', position: [b.x, round50(b.y1 - 500)], height: 450, purpose: '入户进水总阀' } });
      }
      if (!house.points.some(function (p) { return p.kind === 'water_heater'; })) {
        pushPt({ prefix: 'WH', data: { kind: 'water_heater', position: [round50(b.x + 650), b.y1], height: 1350, purpose: '燃气热水器冷热口' } });
      }
      if (!hasKind('mixed_tap')) {
        pushPt({ prefix: 'TAP_SINK', data: { kind: 'mixed_tap', fixture: 'sink', position: [round50(b.x + b.w * 0.58), b.y1], height: 500, purpose: '厨房水槽混水口' } });
      }
      if (countKind('kitchen_socket') < 5) {
        pushPt({ prefix: 'K_FRIDGE', data: { kind: 'kitchen_socket', position: [b.x, round50(b.y + 600)], height: 500, circuit: 'fridge', circuitGroup: '1', purpose: '冰箱独立常电插座' } });
        pushPt({ prefix: 'K_HOOD', data: { kind: 'kitchen_socket', position: [round50(b.x + b.w * 0.35), b.y1], height: 2150, circuit: 'kitchen', purpose: '抽油烟机插座' } });
        pushPt({ prefix: 'K_SINK', data: { kind: 'kitchen_socket', position: [round50(b.x + b.w * 0.65), b.y1], height: 500, circuit: 'kitchen', purpose: '水槽下净水器/洗碗机插座' } });
        pushPt({ prefix: 'K_CNT1', data: { kind: 'kitchen_socket', position: [round50(b.x + b.w * 0.30), b.y], height: 1100, circuit: 'kitchen', purpose: '厨房台面带开关插座1(电饭煲)' } });
        pushPt({ prefix: 'K_CNT2', data: { kind: 'kitchen_socket', position: [round50(b.x + b.w * 0.65), b.y], height: 1100, circuit: 'kitchen', purpose: '厨房台面带开关插座2(破壁机/蒸烤)' } });
      }
    } else if (room.type === 'bathroom') {
      var noTap = function (f) { return !existing.some(function (p) { return p.kind === 'mixed_tap' && p.fixture === f; }); };
      if (noTap('basin')) pushPt({ prefix: 'TAP_BASIN', data: { kind: 'mixed_tap', fixture: 'basin', position: [b.x, round50(b.y + b.h * 0.42)], height: 500, purpose: room.name + '浴室柜台盆冷热水' } });
      if (noTap('shower')) pushPt({ prefix: 'TAP_SHOWER', data: { kind: 'mixed_tap', fixture: 'shower', position: [b.x1, round50(b.y + b.h * 0.78)], height: 1100, purpose: room.name + '淋浴花洒混水阀' } });
      if (!hasKind('cold_tap')) {
        pushPt({ prefix: 'TAP_WC', data: { kind: 'cold_tap', fixture: 'toilet', position: [round50(b.x + b.w * 0.55), b.y1], height: 250, purpose: room.name + '马桶进水角阀' } });
      }
      if (countKind('socket') < 2) {
        pushPt({ prefix: 'S_WC', data: { kind: 'socket', position: [round50(b.x + b.w * 0.68), b.y1], height: 400, circuit: 'bathroom', circuitGroup: room.id, purpose: room.name + '智能马桶防溅插座' } });
        pushPt({ prefix: 'S_MIR', data: { kind: 'socket', position: [b.x, round50(b.y + b.h * 0.30)], height: 1300, circuit: 'bathroom', circuitGroup: room.id, purpose: room.name + '镜柜吹风机防溅插座' } });
      }
    } else if (room.type === 'balcony') {
      if (!hasKind('cold_tap')) {
        pushPt({ prefix: 'TAP_WASH', data: { kind: 'cold_tap', fixture: 'washer', position: [b.x1, round50(b.y + 450)], height: 1100, purpose: '洗衣机进水龙头' } });
      }
      if (countKind('socket') < 2) {
        pushPt({ prefix: 'S_WASH', data: { kind: 'socket', position: [b.x1, round50(b.y + 650)], height: 1300, circuit: 'appliance', circuitGroup: '1', purpose: '洗衣机防溅插座' } });
        pushPt({ prefix: 'S_DRY', data: { kind: 'socket', position: [b.x1, round50(b.y + 950)], height: 1300, circuit: 'appliance', circuitGroup: '1', purpose: '烘干机/阳台备用插座' } });
      }
    } else {
      if (!hasKind('socket')) {
        pushPt({ prefix: 'S_' + room.id, data: { kind: 'socket', position: [b.x, round50(b.y + b.h * 0.5)], height: 300, circuit: 'socket', circuitGroup: 'BR', purpose: room.name + '备用五孔插座' } });
      }
    }
    splitBedroomSockets(house);
    return added;
  }

  /* 构造生产级默认参数（BV-2.5照明合规、冰箱独立回路、水走顶电走地推荐） */
  /* ------------------------------------------------------------------
   * 点位落位校正：底盒/水口/箱体不能落在门洞、窗玻璃里，也不能互相重叠；
   * 只沿原来那面墙滑动，返回挪动记录，供体检与图纸说明使用。
   * ---------------------------------------------------------------- */
  var DEVICE_SIZE = {   /* [宽, 高]，高度从安装高度往上计；底盒以中心计 */
    panel: [380, 300], weak_box: [420, 320], manifold: [700, 500], water_main: [160, 160], water_heater: [260, 160],
    mixed_tap: [240, 100], hot_tap: [100, 100], cold_tap: [100, 100], box: [92, 92]
  };
  var DEVICE_ORDER = ['panel', 'manifold', 'weak_box', 'water_heater', 'water_main', 'mixed_tap', 'cold_tap', 'hot_tap', 'switch', 'ac_socket', 'kitchen_socket', 'socket', 'weak_outlet'];
  function normalizePoints(house, rules, opt) {
    var H = (rules && rules.heights) || createProductionRules().heights, moves = [];
    function zOf(p) { return p.height != null && isFinite(p.height) ? p.height : (p.fixture && H[p.fixture] != null ? H[p.fixture] : (H[p.kind] != null ? H[p.kind] : 300)); }
    function describe(p) {
      var room = (house.rooms || []).find(function (r) { return r.id === p.roomId; }); if (!room) return null;
      var b = polyBounds(room.polygon), d = [Math.abs(p.position[1] - b.y), Math.abs(p.position[0] - b.x1), Math.abs(p.position[1] - b.y1), Math.abs(p.position[0] - b.x)];
      var side = p._side != null ? p._side : d.indexOf(Math.min.apply(null, d)), hor = side % 2 === 0;
      var sz = DEVICE_SIZE[p.kind] || DEVICE_SIZE.box, z = zOf(p), box = !DEVICE_SIZE[p.kind];
      return { p: p, room: room, side: side, hor: hor, lo: hor ? b.x : b.y, hi: hor ? b.x1 : b.y1, line: side === 0 ? b.y : side === 1 ? b.x1 : side === 2 ? b.y1 : b.x, t: hor ? p.position[0] : p.position[1], w: sz[0], z0: box ? z - sz[1] / 2 : z - (p.kind.indexOf('tap') > 0 ? 50 : 0), z1: box ? z + sz[1] / 2 : z + sz[1] };
    }
    var boxy = {}; (house.rooms || []).forEach(function (r) { boxy[r.id] = r.polygon.length === 4; }); /* 异形房间不自动挪，避免挪出墙外 */
    var list = (house.points || []).filter(function (p) { return boxy[p.roomId] && (p.mount || (p.kind === 'light' ? 'ceiling' : 'wall')) === 'wall'; });
    var keep = (opt && opt.keep) || {}; /* 用户指定的点位先占位置，自动补的让开 */
    list.sort(function (a, b) { return (keep[b.id] ? 1 : 0) - (keep[a.id] ? 1 : 0) || DEVICE_ORDER.indexOf(a.kind) - DEVICE_ORDER.indexOf(b.kind); });
    var placed = [];
    list.forEach(function (p) {
      var D = describe(p); if (!D) return;
      var ops = (house.openings || []).filter(function (o) {
        if (o.roomId !== p.roomId) return false;
        var oh = Math.abs(o.start[1] - o.end[1]) < Math.abs(o.start[0] - o.end[0]);
        return oh === D.hor && Math.abs((oh ? o.start[1] : o.start[0]) - D.line) < 60;
      }).map(function (o) { var k = D.hor ? 0 : 1, sill = o.type === 'door' ? 0 : (o.sillHeight || 0); return { a: Math.min(o.start[k], o.end[k]), b: Math.max(o.start[k], o.end[k]), z0: sill, z1: sill + (o.height || 2100), door: o.type === 'door' }; });
      var showers = list.filter(function (q) { return q.fixture === 'shower' && q.roomId === p.roomId && q !== p; });
      var mod = p.kind === 'mixed_tap' || p.kind === 'water_heater' ? 25 : 0;
      function ok(t, level) {
        if (t - D.w / 2 < D.lo + 40 || t + D.w / 2 > D.hi - 40) return false;
        if (ops.some(function (o) { var pad = o.door ? 100 : 40; return D.z1 > o.z0 && D.z0 < o.z1 && t + D.w / 2 > o.a - pad && t - D.w / 2 < o.b + pad; })) return false;
        /* 与进户门同侧的箱体下方也不能是门洞 */
        if (p.kind === 'panel' && ops.some(function (o) { return o.door && t + D.w / 2 > o.a - 40 && t - D.w / 2 < o.b + 40; })) return false;
        if (placed.some(function (q) {
          if (q.room !== D.room || q.side !== D.side) return false;
          var col = q.p.kind === 'panel' || p.kind === 'panel' || q.p.kind === 'manifold' || p.kind === 'manifold';
          var wet = (/tap|water/.test(q.p.kind) !== /tap|water/.test(p.kind)); /* 电盒不能在水口正下方/正上方的竖管位置 */
          return Math.abs(t - q.t) < (D.w + q.w) / 2 + (wet ? 40 : 0) && (col || wet || (D.z1 > q.z0 && D.z0 < q.z1));
        })) return false;
        var x = D.hor ? t : D.line, y = D.hor ? D.line : t, elec = /socket/.test(p.kind);
        if (elec && level < 1 && showers.some(function (s) { return Math.hypot(s.position[0] - x, s.position[1] - y) < 1200; })) return false;
        if (elec && zOf(p) <= 700 && placed.some(function (q) { return q.p.fixture === 'sink' && q.room === D.room && q.side === D.side && Math.abs(q.t - t) < 350; })) return false;
        return true;
      }
      var best = null, base = Math.round((D.t - mod) / 50) * 50 + mod;
      for (var level = 0; level < 2 && best == null; level++) for (var k = 0; k < 160 && best == null; k++) {
        /* 先用原来的准确位置，放不下才沿墙按 50mm 一格挪 */
        if (!k && !(opt && opt.round) && ok(D.t, level)) { best = D.t; break; }
        var t = base + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 50;
        if (ok(t, level)) best = t;
      }
      if (best == null) { moves.push({ id: p.id, label: p.purpose || p.label || p.id, room: D.room.name, failed: true, by: 0 }); best = D.t; }
      var by = Math.round(best - D.t), nx = D.hor ? best : D.line, ny = D.hor ? D.line : best;
      if (Math.abs(by) > (opt && opt.round ? 60 : 0)) moves.push({ id: p.id, label: p.purpose || p.label || p.id, room: D.room.name, from: p.position.slice(), to: [nx, ny], by: by });
      p.position = [nx, ny]; D.t = best; placed.push(D);
    });
    return moves;
  }

  function createProductionRules(craftMode) {
    var mode = craftMode || 'water-ceiling-power-floor';
    var waterRoute = mode === 'all-floor' ? 'floor' : 'ceiling';
    var powerRoute = mode === 'all-ceiling' ? 'ceiling' : 'floor';
    var weakRoute = mode === 'all-ceiling' ? 'ceiling' : 'floor';
    return {
      grid: { stepMm: 50 },
      routing: {
        water: waterRoute,
        power: powerRoute,
        weak: weakRoute,
        wallChase: { maxHorizontalMm: 0 },
        crossRoom: 'door_or_nonbearing_wall',
        bendPenaltyMm: 80
      },
      heights: {
        panel: 1800,
        socket: 300,
        kitchen_socket: 1100,
        ac_socket: 2200,
        switch: 1300,
        weak_box: 350,
        weak_outlet: 350,
        manifold: 400,
        water_main: 450,
        water_heater: 1350,
        basin: 500,
        sink: 500,
        shower: 1100,
        washer: 1100,
        toilet: 250
      },
      clearance: {
        powerWeakMinMm: 300,
        hotColdMinMm: 150
      },
      power: {
        branchOnlyAtBoxes: true,
        lightingTopology: 'panel-switch-light',
        circuits: {
          lighting:  { wireSpec: 'BV-2.5', cores: ['L', 'N', 'PE'], conduit: 'PVC-16' },
          socket:    { wireSpec: 'BV-2.5', cores: ['L', 'N', 'PE'], conduit: 'PVC-20' },
          kitchen:   { wireSpec: 'BV-4',   cores: ['L', 'N', 'PE'], conduit: 'PVC-20' },
          bathroom:  { wireSpec: 'BV-4',   cores: ['L', 'N', 'PE'], conduit: 'PVC-20' },
          ac:        { wireSpec: 'BV-4',   cores: ['L', 'N', 'PE'], conduit: 'PVC-20', dedicatedPerPoint: true },
          fridge:    { wireSpec: 'BV-2.5', cores: ['L', 'N', 'PE'], conduit: 'PVC-16', dedicatedPerPoint: true },
          appliance: { wireSpec: 'BV-4',   cores: ['L', 'N', 'PE'], conduit: 'PVC-20', dedicatedPerPoint: true }
        }
      },
      weak: { cableSpec: 'CAT6', conduit: 'PVC-16', topology: 'star' },
      water: {
        mainSpec: 'PPR-25',
        coldSpec: 'PPR-20',
        hotSpec: 'PPR-20',
        branchAnywhere: true,
        mixerPortSpacingMm: 150
      },
      heating: {
        pipeSpec: 'PE-RT-20',
        pattern: 'spiral',
        spacingMm: 200,
        edgeOffsetMm: 150,
        maxLoopLengthMm: 100000,
        jointsAllowed: false,
        design: {
          spec: 'PE-RT-20',
          outerDiameterMm: 20,
          spacingMm: 200,
          bendRadiusMm: 160,
          edgeOffsetMm: 180,
          furnitureClearanceMm: 100,
          noGoClearanceMm: 100,
          maxCoilLengthMm: 75000,
          minBendFactor: 8,
          floorZMm: 0
        }
      },
      reserve: {
        boxEndPerCoreMm: 150,
        panelEndPerCoreMm: 500,
        lightEndPerCoreMm: 200,
        manifoldEndMm: 500,
        waterPointMm: 100
      },
      stock: {
        PPR: { stickMm: 4000 },
        PVC: { stickMm: 3000 },
        wire: { rollMm: 100000 },
        weakCable: { rollMm: 305000 },
        heating: { rollOptionsMm: [200000, 300000] },
        kerfMm: 0
      },
      prices: {
        'PPR-20': { perM: 8.5 },
        'PPR-25': { perM: 12.5 },
        'PVC-16': { perM: 1.8 },
        'PVC-20': { perM: 2.3 },
        'BV-1.5': { perM: 1.6 },
        'BV-2.5': { perM: 2.5 },
        'BV-4':   { perM: 4.1 },
        'CAT6':   { perM: 2.6 },
        'PE-RT-20': { perM: 4.5 },
        'PE-RT-16': { perM: 3.8 },
        'elbow':  { each: 2.2 },
        'tee':    { each: 3.2 },
        /* 全案辅材、洁具配件、配电与人工参考单价（业主均可直接编辑） */
        'aux.box86':        { each: 3.5 },
        'aux.splashBox':    { each: 15 },
        'aux.femaleElbow':  { each: 12 },
        'aux.doubleFemale': { each: 28 },
        'aux.angleValve':   { each: 22 },
        'aux.mainValve':    { each: 58 },
        'aux.bridgeBend':   { each: 4.5 },
        'aux.foilShield':   { each: 1.5 },
        'aux.panelBox':     { each: 168 },
        'aux.mainBreaker':  { each: 65 },
        'aux.mcb':          { each: 26 },
        'aux.rcbo':         { each: 68 },
        'aux.weakBox':      { each: 135 },
        'aux.switchPanel':  { each: 24 },
        'aux.socket5Panel': { each: 22 },
        'aux.socket16Panel':{ each: 29 },
        'aux.rj45Panel':    { each: 35 },
        'aux.manifoldSet':  { each: 680 },
        'aux.xpsPerM2':     { each: 32 },
        'aux.laborHydroM2': { each: 65 },
        'aux.laborHeatM2':  { each: 30 }
      }
    };
  }

  /* 构建内置常见真实住宅户型模板库 */
  function buildTemplates(baseT2Discussion) {
    /* 1. 120㎡ 三室两厅两卫 · 现代全屋精配版（基于真实 T2 优化双分集水器与冰箱独立专线、床头双控、家具布局） */
    var apt120 = baseT2Discussion ? clone(baseT2Discussion) : buildFallback120();
    apt120.meta = {
      name: '120㎡ 三室两厅两卫 · 现代精配全屋版',
      unit: 'mm',
      ceilingHeight: 2800,
      grossAreaM2: 120
    };
    /* 厨房与小型衣帽间默认不铺地暖（满铺柜体且防潮受热），单台8路分集水器刚好均衡覆盖全屋 7~8 路 */
    apt120.rooms.forEach(function (r) {
      if (r.id === 'KIT' || r.id === 'BAL' || r.id === 'WIC') r.heating = false;
    });
    /* 将冰箱改为独立常电回路 fridge，清理旧讨论稿占位文案，并将主卧与次卧插座拆分为独立回路 */
    var cleanPurposeMap = {
      ADD_LD0: '客厅沙发角落地灯插座',
      ADD_LD1: '客厅扫地机器人预留插座',
      ADD_LD2: '电视柜游戏机/音箱插座',
      ADD_LD3: '玄关鞋柜烘鞋机插座',
      ADD_BR10: '主卧飘窗/休闲插座',
      ADD_BR11: '主卧梳妆台插座',
      ADD_BR12: '主卧床头右USB五孔',
      ADD_BR20: '次卧床头USB五孔',
      ADD_BR21: '次卧书桌电脑插座',
      ADD_BR30: '书房电脑主机插座',
      ADD_BR31: '书房显示器/台灯插座',
      ADD_BR32: '书房打印机备用插座',
      ADD_BA10: '主卫智能马桶防溅插座',
      ADD_BA11: '主卫电热毛巾架插座',
      ADD_BA20: '公卫智能马桶防溅插座',
      ADD_BA21: '公卫镜柜吹风机插座',
      ADD_WASHER: '阳台洗衣机专用插座',
      ADD_DRYER: '阳台烘干机专用插座',
      ADD_FRIDGE: '厨房冰箱常电独立插座',
      ADD_HOOD: '抽油烟机高处插座',
      ADD_DISH: '嵌入式洗碗机专用插座',
      ADD_OVEN: '嵌入式蒸烤箱专用插座',
      ADD_PURIFIER: '水槽下净水器插座',
      ADD_BOILER: '燃气壁挂炉电源插座',
      ADD_NETWORK_POWER: '弱电箱光猫路由器插座',
      TAP_SINK: '厨房水槽', TAP_WASH: '洗衣机龙头', TAP_BA1_BASIN: '主卫台盆', TAP_BA1_SHOWER: '主卫花洒', TAP_BA1_WC: '主卫马桶', TAP_BA2_BASIN: '公卫台盆', TAP_BA2_SHOWER: '公卫花洒', TAP_BA2_WC: '公卫马桶',
      WM: '入户总水阀', WH: '燃气热水器', MF: '地暖分集水器', S_TV1: '电视墙插座1', S_TV2: '电视墙插座2', S_SF1: '沙发左侧插座', S_SF2: '沙发右侧插座', S_DIN: '餐边柜插座', S_BAL: '阳台备用插座',
      S_BR1a: '主卧床头左插座', S_BR1b: '主卧床头右插座', S_BR1c: '主卧电视插座', S_BR2a: '次卧床头左插座', S_BR2b: '次卧窗边插座', S_BR2c: '次卧电视插座', S_BR3a: '三卧床头插座', S_BR3b: '三卧门侧插座',
      K1: '台面插座1', K2: '台面插座2', K3: '台面插座3', K4: '厨房门侧插座', S_BA1: '主卫镜前插座', S_BA2: '公卫洗衣/备用插座', AC_LIV: '客厅柜机空调', AC_BR1: '主卧空调', AC_BR2: '次卧空调', AC_BR3: '三卧空调',
      W_TV: '电视网口', W_BR1: '主卧网口', W_BR2: '次卧网口', W_BR3: '三卧网口',
      SW_E: '玄关：客厅灯+餐厅灯', SW_BAL: '阳台灯开关', SW_KIT: '厨房灯开关', SW_BA2: '公卫灯开关', SW_BR1: '主卧门口开关', SW_WIC: '衣帽间灯开关', SW_BA1: '主卫灯开关', SW_BR2: '次卧门口开关', SW_BR3: '三卧门口开关',
      L_LIV: '客厅灯', L_DIN: '餐厅灯', L_BAL: '阳台灯', L_KIT: '厨房灯', L_BA2: '公卫灯', L_BR1: '主卧灯', L_WIC: '衣帽间灯', L_BA1: '主卫灯', L_BR2: '次卧灯', L_BR3: '三卧灯'
    };
    var furnNameMap = { cabinet: '厨房地柜', wardrobe: '定制衣柜', vanity: '卫浴镜柜台盆' };
    (apt120.fixedFurniture || []).forEach(function (f) {
      if (!f.label && furnNameMap[f.kind]) f.label = furnNameMap[f.kind];
    });
    apt120.points.forEach(function (p) {
      if (cleanPurposeMap[p.id]) p.purpose = cleanPurposeMap[p.id];
      if (p.id === 'ADD_FRIDGE') p.circuit = 'fridge';
      if (p.circuit === 'socket' && p.roomId === 'BR1') p.circuitGroup = 'BR1';
      if (p.circuit === 'socket' && (p.roomId === 'BR2' || p.roomId === 'BR3')) p.circuitGroup = p.roomId; /* 次卧、三卧各一路，末端压降不超 5% */
      if (p.circuit === 'socket' && p.roomId === 'WIC') p.circuitGroup = 'BR1';
      if (p.circuit === 'socket' && (p.roomId === 'LD' || p.roomId === 'BAL')) {
        /* 客餐厅东墙电视区与西墙餐厨区拆为两路普插，每路不超过6个插座 */
        p.circuitGroup = p.position[0] > 5500 ? 'LD_E' : 'LD_W';
      }
    });
    /* 补充主卧床、床头双控开关与客厅沙发家具参考轮廓（高脚活动家具放入 movableFurniture，不阻挡地暖盘管） */
    var swBr1 = apt120.points.find(function (p) { return p.id === 'SW_BR1'; });
    if (swBr1 && !apt120.points.some(function (p) { return p.id === 'SW_BR1_BED'; })) {
      apt120.points.push({ id: 'SW_BR1_BED', kind: 'switch', roomId: 'BR1', mount: 'wall', position: [11500, 1450], height: 650, circuit: 'lighting', circuitGroup: 'B', controls: ['L_BR1'], purpose: '主卧床头双控开关' });
    }
    if (!apt120.points.some(function (p) { return p.id === 'SW_BR2_BED'; })) {
      apt120.points.push({ id: 'SW_BR2_BED', kind: 'switch', roomId: 'BR2', mount: 'wall', position: [0, 1450], height: 650, circuit: 'lighting', circuitGroup: 'B', controls: ['L_BR2'], purpose: '次卧床头双控开关' });
    }
    if (!apt120.points.some(function (p) { return p.id === 'SW_BR3_BED'; })) {
      apt120.points.push({ id: 'SW_BR3_BED', kind: 'switch', roomId: 'BR3', mount: 'wall', position: [1300, 6900], height: 650, circuit: 'lighting', circuitGroup: 'B', controls: ['L_BR3'], purpose: '三卧床头双控开关' });
    }
    /* v3.1 按实际安装位置修正：避开门洞/窗玻璃/淋浴区，并补齐安装高度 */
    var FIX120 = {
      ADD_LD0: [[3500, 2600], 300], AC_LIV: [[3500, 2050], 300], ADD_LD1: [[3500, 4600], 300], S_BR1b: [[11500, 2900], 650], S_BR1a: [[11500, 1200], 650], ADD_BR12: [[11500, 3100], 650],
      ADD_BR10: [[8900, 0], 300], ADD_BA10: [[11100, 6600], 400], ADD_BA11: [[9700, 6300], 1300], ADD_BA20: [[8700, 6800], 400], ADD_BA21: [[10100, 8100], 1300], S_BA1: [[9700, 5700], 1300], S_BA2: [[10100, 7400], 400],
      ADD_HOOD: [[1200, 7100], 2150], ADD_BOILER: [[550, 9500], 1600], ADD_DRYER: [[7700, 1050], 1300], ADD_WASHER: [[7700, 750], 1300], S_BAL: [[3500, 800], 1300],
      ADD_DISH: [[1900, 7100], 500], ADD_OVEN: [[2400, 7100], 500], ADD_PURIFIER: [[2500, 9500], 500], ADD_FRIDGE: [[0, 8350], 500], K3: [[0, 7900], 1100], S_TV1: [[7700, 5200], 400], S_TV2: [[7700, 5600], 400], W_TV: [[7700, 6000], 400],
      S_BR2a: [[0, 1200], 650], ADD_BR20: [[0, 2700], 650], S_BR2b: [[0, 3000], 300], AC_BR2: [[300, 0], 2200], AC_BR1: [[8200, 0], 2200], AC_BR3: [[0, 4500], 2200], S_BR3a: [[1000, 6900], 650], MF: [[2850, 9500], 400], S_DIN: [[3500, 7300], 1100]
    };
    apt120.points.forEach(function (p) { var f = FIX120[p.id]; if (f) { p.position = f[0].slice(); p.height = f[1]; } });
    apt120.movableFurniture = [
      { id: 'M_BR1_BED', roomId: 'BR1', kind: 'bed', label: '主卧1.8m双人床', polygon: rectPoly(9500, 1200, 2000, 1800) },
      { id: 'M_BR2_BED', roomId: 'BR2', kind: 'bed', label: '次卧1.5m床', polygon: rectPoly(0, 1350, 1950, 1500) },
      { id: 'M_LD_SOFA', roomId: 'LD', kind: 'sofa', label: '客厅三人沙发', polygon: rectPoly(3550, 3800, 920, 2600) },
      { id: 'M_LD_TV', roomId: 'LD', kind: 'tv_stand', label: '电视柜', polygon: rectPoly(7200, 4100, 450, 2200) },
      { id: 'M_LD_DIN', roomId: 'LD', kind: 'table', label: '六人餐桌', polygon: rectPoly(4800, 7400, 1500, 850) }
    ];

    /* 2. 89㎡ 两室两厅一卫 · 刚需紧凑实用版 */
    var apt89 = {
      meta: { name: '89㎡ 两室两厅一卫 · 刚需实用版', unit: 'mm', ceilingHeight: 2800, grossAreaM2: 89 },
      rooms: [
        { id: 'LD',  name: '客餐厅', type: 'living',   polygon: rectPoly(3200, 1500, 3800, 6600), heating: true },
        { id: 'BAL', name: '南阳台', type: 'balcony',  polygon: rectPoly(3200, 0,    3800, 1300), heating: false },
        { id: 'BR1', name: '主卧',   type: 'bedroom',  polygon: rectPoly(7200, 0,    3400, 3900), heating: true },
        { id: 'BA1', name: '卫生间', type: 'bathroom', polygon: rectPoly(7200, 4100, 2200, 2600), heating: true },
        { id: 'BR2', name: '次卧',   type: 'bedroom',  polygon: rectPoly(0,    1500, 3000, 3500), heating: true },
        { id: 'KIT', name: '厨房',   type: 'kitchen',  polygon: rectPoly(0,    5200, 3000, 2900), heating: false }
      ],
      walls: [],
      openings: [
        { id: 'D_ENTRY', roomId: 'LD', wallId: 'W01', type: 'door', start: [5800, 8100], end: [6800, 8100], sillHeight: 0, height: 2100 },
        { id: 'WIN_BR1', roomId: 'BR1', wallId: 'W01', type: 'window', start: [7900, 0], end: [9900, 0], sillHeight: 500, height: 1800 },
        { id: 'WIN_BR2', roomId: 'BR2', wallId: 'W01', type: 'window', start: [600, 1500], end: [2400, 1500], sillHeight: 600, height: 1700 },
        { id: 'WIN_KIT', roomId: 'KIT', wallId: 'W01', type: 'window', start: [700, 8100], end: [2300, 8100], sillHeight: 1100, height: 1200 },
        { id: 'WIN_BAL', roomId: 'BAL', wallId: 'W01', type: 'window', start: [3500, 0], end: [6700, 0], sillHeight: 900, height: 1500 }
      ],
      noGoZones: [],
      fixedFurniture: [
        { id: 'F89_KIT', roomId: 'KIT', kind: 'cabinet', label: '厨房橱柜', polygon: rectPoly(0, 7500, 2600, 600), zMin: 0, zMax: 850 },
        { id: 'F89_BR1', roomId: 'BR1', kind: 'wardrobe', label: '主卧衣柜', polygon: rectPoly(7200, 3300, 2200, 600), zMin: 0, zMax: 2400 },
        { id: 'F89_BA1', roomId: 'BA1', kind: 'vanity', label: '浴室柜', polygon: rectPoly(7200, 4600, 550, 900), zMin: 0, zMax: 820 }
      ],
      points: [
        { id: 'MF_89', kind: 'manifold', roomId: 'KIT', mount: 'wall', position: [2500, 8100], height: 400, purpose: '全屋地暖分集水器' }
      ]
    };
    rebuildWalls(apt89);
    apt89.rooms.forEach(function (r) { autoPopulateRoomPoints(apt89, r.id); });

    /* 3. 143㎡ 四室两厅两卫 · 改善大横厅双卫版 */
    var apt143 = {
      meta: { name: '143㎡ 四室两厅两卫 · 改善大横厅版', unit: 'mm', ceilingHeight: 2900, grossAreaM2: 143 },
      rooms: [
        { id: 'LD',  name: '大横厅客餐厅', type: 'living',   polygon: rectPoly(3400, 1700, 6200, 7600), heating: true },
        { id: 'BAL', name: '南向宽景阳台', type: 'balcony',  polygon: rectPoly(3400, 0,    6200, 1500), heating: false },
        { id: 'BR1', name: '主卧套房',     type: 'bedroom',  polygon: rectPoly(9800, 0,    3800, 4400), heating: true },
        { id: 'BA1', name: '主卫',         type: 'bathroom', polygon: rectPoly(9800, 4600, 2200, 2400), heating: true },
        { id: 'BR4', name: '书房/衣帽间',  type: 'other',    polygon: rectPoly(12200,4600, 1400, 2400), heating: true },
        { id: 'BA2', name: '公卫',         type: 'bathroom', polygon: rectPoly(9800, 7200, 2400, 2100), heating: true },
        { id: 'BR2', name: '南次卧(儿童房)',type: 'bedroom', polygon: rectPoly(0,    0,    3200, 3600), heating: true },
        { id: 'BR3', name: '北次卧(长辈房)',type: 'bedroom', polygon: rectPoly(0,    3800, 3200, 3000), heating: true },
        { id: 'KIT', name: '中西厨房',     type: 'kitchen',  polygon: rectPoly(0,    7000, 3200, 2300), heating: false }
      ],
      walls: [],
      openings: [
        { id: 'D143_ENTRY', roomId: 'LD', wallId: 'W01', type: 'door', start: [8000, 9300], end: [9100, 9300], sillHeight: 0, height: 2200 },
        { id: 'WIN143_BAL', roomId: 'BAL', wallId: 'W01', type: 'window', start: [3800, 0], end: [9200, 0], sillHeight: 800, height: 1700 },
        { id: 'WIN143_BR1', roomId: 'BR1', wallId: 'W01', type: 'window', start: [10400, 0], end: [13000, 0], sillHeight: 500, height: 1900 }
      ],
      noGoZones: [],
      fixedFurniture: [
        { id: 'F143_KIT', roomId: 'KIT', kind: 'cabinet', label: '厨房橱柜', polygon: rectPoly(0, 8700, 2600, 600), zMin: 0, zMax: 850 },
        { id: 'F143_BR1', roomId: 'BR1', kind: 'wardrobe', label: '主卧衣柜', polygon: rectPoly(13000, 800, 600, 2600), zMin: 0, zMax: 2500 }
      ],
      points: [
        { id: 'MF143_W', kind: 'manifold', roomId: 'KIT', mount: 'wall', position: [2800, 9300], height: 400, purpose: '西区分集水器' },
        { id: 'MF143_E', kind: 'manifold', roomId: 'BA2', mount: 'wall', position: [10400, 7200], height: 400, purpose: '东区分集水器' }
      ]
    };
    rebuildWalls(apt143);
    apt143.rooms.forEach(function (r) { autoPopulateRoomPoints(apt143, r.id); });

    /* 4. 55㎡ 一室一厅一厨一卫 · 精致公寓/老房翻新版 */
    var apt55 = {
      meta: { name: '55㎡ 一室一厅一厨一卫 · 公寓/老房翻新版', unit: 'mm', ceilingHeight: 2750, grossAreaM2: 55 },
      rooms: [
        { id: 'LD',  name: '客餐厅', type: 'living',   polygon: rectPoly(0,    1400, 3500, 4800), heating: false },
        { id: 'BAL', name: '生活阳台', type: 'balcony', polygon: rectPoly(0,    0,    3500, 1200), heating: false },
        { id: 'BR1', name: '主卧',   type: 'bedroom',  polygon: rectPoly(3700, 0,    3300, 3800), heating: false },
        { id: 'BA1', name: '卫生间', type: 'bathroom', polygon: rectPoly(3700, 4000, 1800, 2200), heating: false },
        { id: 'KIT', name: '厨房',   type: 'kitchen',  polygon: rectPoly(5700, 4000, 1300, 2200), heating: false }
      ],
      walls: [],
      openings: [
        { id: 'D55_ENTRY', roomId: 'LD', wallId: 'W01', type: 'door', start: [600, 6200], end: [1500, 6200], sillHeight: 0, height: 2100 },
        { id: 'D55_KIT', roomId: 'KIT', wallId: 'W01', type: 'door', start: [5700, 4200], end: [5700, 5000], sillHeight: 0, height: 2100 }
      ],
      noGoZones: [],
      fixedFurniture: [],
      points: []
    };
    /* 让厨房与卫生间/客厅连通：把厨房放在客厅北侧以便开门直通 */
    apt55.rooms[3].polygon = rectPoly(3700, 4000, 3300, 2200); /* 卫生间 3.3x2.2 改 1.9x2.2 + 厨房在北侧 */
    apt55.rooms[3].polygon = rectPoly(3700, 4000, 1900, 2200);
    apt55.rooms[4].polygon = rectPoly(0, 6400, 3500, 2000);
    apt55.openings = [
      { id: 'D55_ENTRY', roomId: 'LD', wallId: 'W01', type: 'door', start: [2400, 6200], end: [3300, 6200], sillHeight: 0, height: 2100 },
      { id: 'WIN55_BAL', roomId: 'BAL', wallId: 'W01', type: 'window', start: [400, 0], end: [3100, 0], sillHeight: 900, height: 1500 },
      { id: 'WIN55_BR1', roomId: 'BR1', wallId: 'W01', type: 'window', start: [4300, 0], end: [6400, 0], sillHeight: 600, height: 1700 }
    ];
    rebuildWalls(apt55);
    apt55.rooms.forEach(function (r) { autoPopulateRoomPoints(apt55, r.id); });

    /* 5. 自定义新建基础起步画布（用户可随时在 2D 编辑器增删房间改开间进深） */
    var aptCustom = {
      meta: { name: '我家新房 · 自定义户型方案', unit: 'mm', ceilingHeight: 2800, grossAreaM2: 100 },
      rooms: [
        { id: 'LD',  name: '客餐厅', type: 'living',   polygon: rectPoly(3200, 0,    4000, 6200), heating: true },
        { id: 'BR1', name: '主卧',   type: 'bedroom',  polygon: rectPoly(7400, 0,    3500, 3800), heating: true },
        { id: 'BA1', name: '卫生间', type: 'bathroom', polygon: rectPoly(7400, 4000, 2200, 2200), heating: true },
        { id: 'KIT', name: '厨房',   type: 'kitchen',  polygon: rectPoly(0,    3600, 3000, 2600), heating: false },
        { id: 'BR2', name: '次卧',   type: 'bedroom',  polygon: rectPoly(0,    0,    3000, 3400), heating: true }
      ],
      walls: [],
      openings: [],
      noGoZones: [],
      fixedFurniture: [],
      points: [
        { id: 'MF_CUST', kind: 'manifold', roomId: 'KIT', mount: 'wall', position: [2500, 6200], height: 400, purpose: '地暖分集水器' }
      ]
    };
    rebuildWalls(aptCustom);
    aptCustom.rooms.forEach(function (r) { autoPopulateRoomPoints(aptCustom, r.id); });

    [apt120, apt89, apt143, apt55, aptCustom].forEach(function (h) { normalizePoints(h, null, { round: true }); });
    return {
      'apt-120-3b2b': apt120,
      'apt-89-2b1b': apt89,
      'apt-143-4b2b': apt143,
      'apt-55-1b1b': apt55,
      'apt-custom': aptCustom
    };
  }

  function buildFallback120() {
    var h = {
      meta: { name: '120㎡ 三室两厅两卫', unit: 'mm', ceilingHeight: 2800, grossAreaM2: 120 },
      rooms: [
        { id: 'LD', name: '客餐厅', type: 'living', polygon: rectPoly(3500, 1700, 4200, 7800), heating: true },
        { id: 'KIT', name: '厨房', type: 'kitchen', polygon: rectPoly(0, 7100, 3300, 2400), heating: false },
        { id: 'BR1', name: '主卧', type: 'bedroom', polygon: rectPoly(7900, 0, 3600, 4200), heating: true },
        { id: 'BA1', name: '主卫', type: 'bathroom', polygon: rectPoly(9700, 4400, 1800, 2200), heating: true }
      ],
      walls: [], openings: [], noGoZones: [], fixedFurniture: [], points: []
    };
    rebuildWalls(h);
    h.rooms.forEach(function (r) { autoPopulateRoomPoints(h, r.id); });
    return h;
  }

  /* 计算户型套内净面积与估算建筑面积 */
  function computeHouseAreas(house) {
    var netM2 = 0, heatM2 = 0;
    (house.rooms || []).forEach(function (r) {
      var b = polyBounds(r.polygon);
      var a = (b.w * b.h) / 1e6;
      netM2 += a;
      if (r.heating) heatM2 += a;
    });
    var grossM2 = (house.meta && house.meta.grossAreaM2) ? house.meta.grossAreaM2 : Math.round(netM2 * 1.22);
    return {
      netAreaM2: Math.round(netM2 * 10) / 10,
      heatedAreaM2: Math.round(heatM2 * 10) / 10,
      grossAreaM2: grossM2
    };
  }

  return {
    POINT_PRESETS: POINT_PRESETS,
    FURNITURE_PRESETS: FURNITURE_PRESETS,
    ROOM_TYPES: ROOM_TYPES,
    polyBounds: polyBounds,
    rectPoly: rectPoly,
    rebuildWalls: rebuildWalls,
    snapPointToRoomBox: snapPointToRoomBox,
    MAX_WALL: MAX_WALL,
    resizeRoom: resizeRoom,
    followWalls: followWalls,
    openingTwin: openingTwin,
    roomOverlaps: roomOverlaps,
    markBearingSpan: markBearingSpan,
    rebindOpenings: rebindOpenings,
    autoPopulateRoomPoints: autoPopulateRoomPoints,
    normalizePoints: normalizePoints,
    createProductionRules: createProductionRules,
    buildTemplates: buildTemplates,
    computeHouseAreas: computeHouseAreas
  };
});
