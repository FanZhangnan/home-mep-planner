/* ============================================================================
 * Editor2D — 生产级交互式 2D 户型搭建、家具参照与水电点位弹线编辑器
 * 支持：拖拽改房间开间进深、新增/删除房间、点墙加门窗/切换承重墙、摆放床/衣柜/橱柜、
 * 20种水电点位即点即放、沿墙拖拽实时显示“距左内角/距右内角”毫米标尺、开关灯具可视化连线。
 * ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Editor2D = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var SVG_NS = 'http://www.w3.org/2000/svg';

  var POINT_COLOR = {
    panel: '#dc2626',
    weak_box: '#0d9488',
    socket: '#ea580c',
    kitchen_socket: '#d97706',
    ac_socket: '#7c3aed',
    switch: '#2563eb',
    light: '#ca8a04',
    weak_outlet: '#0d9488',
    water_main: '#0284c7',
    water_heater: '#e11d48',
    mixed_tap: '#db2777',
    cold_tap: '#0284c7',
    hot_tap: '#e11d48',
    manifold: '#be185d'
  };

  var POINT_CHAR = {
    panel: '电箱', weak_box: '弱箱', socket: '插', kitchen_socket: '厨',
    ac_socket: '空', switch: '开', light: '灯', weak_outlet: '网',
    water_main: '总水', water_heater: '热', mixed_tap: '混', cold_tap: '冷',
    hot_tap: '热', manifold: '分水'
  };

  var ROOM_FILL = {
    living: '#fffbeb',
    bedroom: '#f0f7ff',
    kitchen: '#f0fdf4',
    bathroom: '#ecfeff',
    balcony: '#f8fafc',
    other: '#faf5ff'
  };

  function create(opts) {
    var container = opts.container;
    var FloorplanEngine = opts.FloorplanEngine;
    var ProductEngine = opts.ProductEngine;

    var state = {
      house: null,
      rules: null,
      plan: null,
      layers: { cold: true, hot: true, power: true, weak: true, heating: true },
      showRoutesIn2D: true,
      showControlArcs: true,
      tool: 'select', /* 'select' | 'place-point' | 'edit-room' | 'add-door' | 'add-window' | 'toggle-bearing' | 'bind-light' */
      activePreset: null,
      selectedPointId: null,
      selectedRoomId: null,
      selectedFurnitureId: null,
      selectedOpeningId: null,
      viewBox: { x: -1200, y: -11000, w: 14500, h: 12500 },
      userZoomed: false,
      drag: null
    };

    var svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'editor2d-svg');
    svg.style.cssText = 'width:100%;height:100%;display:block;touch-action:none;user-select:none;background:#f8fafc;';
    container.appendChild(svg);

    function Y(y) { return -y; }
    function esc(s) {
      return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
        return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c];
      });
    }

    function clientToWorld(clientX, clientY) {
      var rect = svg.getBoundingClientRect();
      if (!rect.width || !rect.height) return [0, 0];
      var vb = state.viewBox;
      var scale = Math.max(vb.w / rect.width, vb.h / rect.height);
      var actualW = rect.width * scale;
      var actualH = rect.height * scale;
      var ox = vb.x - (actualW - vb.w) / 2;
      var oy = vb.y - (actualH - vb.h) / 2;
      var sx = ox + (clientX - rect.left) * scale;
      var sy = oy + (clientY - rect.top) * scale;
      return [Math.round(sx), Math.round(-sy)];
    }

    function fitToHouse() {
      if (!state.house || !state.house.rooms || !state.house.rooms.length) return;
      var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      state.house.rooms.forEach(function (r) {
        r.polygon.forEach(function (p) {
          if (p[0] < minX) minX = p[0];
          if (p[0] > maxX) maxX = p[0];
          if (p[1] < minY) minY = p[1];
          if (p[1] > maxY) maxY = p[1];
        });
      });
      var padX = 1350, padBottom = 1350, padTop = 2450;
      var w = Math.max(3000, maxX - minX + padX * 2);
      var h = Math.max(3000, maxY - minY + padTop + padBottom);
      state.viewBox = { x: minX - padX, y: -(maxY + padTop), w: w, h: h };
      applyViewBox();
    }

    function applyViewBox() {
      var vb = state.viewBox;
      svg.setAttribute('viewBox', vb.x + ' ' + vb.y + ' ' + vb.w + ' ' + vb.h);
      svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    }

    function zoomBy(factor, centerClient) {
      var vb = state.viewBox;
      var anchor = centerClient ? clientToWorld(centerClient[0], centerClient[1]) : [vb.x + vb.w / 2, -(vb.y + vb.h / 2)];
      var ax = anchor[0], ay = Y(anchor[1]);
      var nw = Math.min(45000, Math.max(1800, vb.w * factor));
      var nh = Math.min(45000, Math.max(1800, vb.h * factor));
      var rx = (ax - vb.x) / vb.w;
      var ry = (ay - vb.y) / vb.h;
      state.viewBox = { x: ax - nw * rx, y: ay - nh * ry, w: nw, h: nh };
      state.userZoomed = true;
      applyViewBox();
    }

    function render() {
      var house = state.house;
      if (!house) { svg.innerHTML = ''; return; }
      if (!state.userZoomed) fitToHouse();
      else applyViewBox();

      var out = [];
      /* 图案定义：承重墙斜纹 + 柜体交叉纹 + 500mm/1000mm 网格 */
      out.push('<defs>');
      out.push('<pattern id="grid500" width="500" height="500" patternUnits="userSpaceOnUse">' +
        '<path d="M 500 0 L 0 0 0 500" fill="none" stroke="#e2e8f0" stroke-width="6"/></pattern>');
      out.push('<pattern id="grid1000" width="1000" height="1000" patternUnits="userSpaceOnUse">' +
        '<rect width="1000" height="1000" fill="url(#grid500)"/>' +
        '<path d="M 1000 0 L 0 0 0 1000" fill="none" stroke="#cbd5e1" stroke-width="11"/></pattern>');
      out.push('<pattern id="furnHatch" width="140" height="140" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">' +
        '<line x1="0" y1="0" x2="0" y2="140" stroke="#94a3b8" stroke-width="10" opacity="0.35"/></pattern>');
      out.push('</defs>');

      /* 背景网格 */
      var vb = state.viewBox;
      out.push('<rect x="' + (vb.x - 20000) + '" y="' + (vb.y - 20000) + '" width="' + (vb.w + 40000) + '" height="' + (vb.h + 40000) + '" fill="url(#grid1000)"/>');

      /* 1. 房间面层与尺寸文字 */
      var roomLabels = [];
      var roomHandles = [];
      (house.rooms || []).forEach(function (room) {
        var b = FloorplanEngine.polyBounds(room.polygon);
        var isSel = state.selectedRoomId === room.id;
        var ptsStr = room.polygon.map(function (p) { return p[0] + ',' + Y(p[1]); }).join(' ');
        out.push('<polygon data-room="' + esc(room.id) + '" points="' + ptsStr + '" fill="' + (ROOM_FILL[room.type] || '#ffffff') +
          '" stroke="' + (isSel ? '#2563eb' : '#cbd5e1') + '" stroke-width="' + (isSel ? 28 : 12) + '" style="cursor:' + (state.tool === 'edit-room' ? 'move' : 'pointer') + '"/>');

        var cx = b.x + b.w / 2, cy = b.y + b.h / 2;
        var area = ((b.w * b.h) / 1e6).toFixed(1);
        var sizeStr = Math.round(b.w) + '×' + Math.round(b.h) + ' (' + area + '㎡)';
        roomLabels.push('<g pointer-events="none">' +
          '<rect x="' + (cx - 640) + '" y="' + (Y(cy) - 185) + '" width="1280" height="330" rx="36" fill="#ffffff" fill-opacity="0.82"/>' +
          '<text x="' + cx + '" y="' + (Y(cy) - 30) + '" font-size="135" font-weight="700" text-anchor="middle" fill="#1e293b">' + esc(room.name) + (room.heating ? ' 🔥' : '') + '</text>' +
          '<text x="' + cx + '" y="' + (Y(cy) + 115) + '" font-size="96" text-anchor="middle" fill="#64748b">' + esc(sizeStr) + '</text></g>');

        /* 户型编辑模式下绘制房间四边拖拽手柄 */
        if (state.tool === 'edit-room' && isSel) {
          var hs = [
            { side: 'e', x: b.x1, y: cy, cur: 'ew-resize' },
            { side: 'w', x: b.x,  y: cy, cur: 'ew-resize' },
            { side: 'n', x: cx,   y: b.y1, cur: 'ns-resize' },
            { side: 's', x: cx,   y: b.y,  cur: 'ns-resize' }
          ];
          hs.forEach(function (h) {
            roomHandles.push('<rect data-room-handle="' + esc(room.id + ':' + h.side) + '" x="' + (h.x - 85) + '" y="' + (Y(h.y) - 85) +
              '" width="170" height="170" rx="30" fill="#2563eb" stroke="#ffffff" stroke-width="24" style="cursor:' + h.cur + '"/>');
          });
        }
      });

      /* 2. 固定柜体与参考活动家具 */
      var FURN_CN = { cabinet: '厨房橱柜', wardrobe: '定制衣柜', vanity: '浴室柜', bed: '双人床', sofa: '沙发', tv_stand: '电视柜', table: '餐桌', appliance: '家电位' };
      (house.fixedFurniture || []).forEach(function (f) {
        var b = FloorplanEngine.polyBounds(f.polygon);
        var sel = state.selectedFurnitureId === f.id;
        out.push('<g data-furniture="' + esc(f.id) + '" data-furn-list="fixed" style="cursor:pointer">' +
          '<rect x="' + b.x + '" y="' + Y(b.y1) + '" width="' + b.w + '" height="' + b.h + '" fill="url(#furnHatch)" stroke="' + (sel ? '#2563eb' : '#64748b') + '" stroke-width="' + (sel ? 24 : 14) + '"/>' +
          '<rect x="' + b.x + '" y="' + Y(b.y1) + '" width="' + b.w + '" height="' + b.h + '" fill="#94a3b8" fill-opacity="0.14"/>' +
          '<text x="' + (b.x + b.w / 2) + '" y="' + (Y(b.y + b.h / 2) + 35) + '" font-size="95" text-anchor="middle" fill="#475569" pointer-events="none">' + esc(f.label || FURN_CN[f.kind] || '固定柜体') + '</text></g>');
      });
      (house.movableFurniture || []).forEach(function (f) {
        var b = FloorplanEngine.polyBounds(f.polygon);
        var sel = state.selectedFurnitureId === f.id;
        out.push('<g data-furniture="' + esc(f.id) + '" data-furn-list="movable" style="cursor:pointer">' +
          '<rect x="' + b.x + '" y="' + Y(b.y1) + '" width="' + b.w + '" height="' + b.h + '" rx="32" fill="#e2e8f0" fill-opacity="0.32" stroke="' + (sel ? '#2563eb' : '#94a3b8') + '" stroke-width="14" stroke-dasharray="60,40"/>' +
          '<text x="' + (b.x + b.w / 2) + '" y="' + (Y(b.y + b.h / 2) + 35) + '" font-size="92" text-anchor="middle" fill="#64748b" pointer-events="none">' + esc(f.label || f.kind || '家具') + '</text></g>');
      });

      /* 3. 墙体（深色实心=承重墙，浅灰=非承重墙） */
      (house.walls || []).forEach(function (w) {
        var bearing = !!w.loadBearing;
        out.push('<line data-wall="' + esc(w.id) + '" x1="' + w.from[0] + '" y1="' + Y(w.from[1]) + '" x2="' + w.to[0] + '" y2="' + Y(w.to[1]) +
          '" stroke="' + (bearing ? '#1e293b' : '#94a3b8') + '" stroke-width="' + (w.thickness || 200) + '" stroke-linecap="square" style="cursor:' +
          (['add-door', 'add-window', 'toggle-bearing'].indexOf(state.tool) >= 0 ? 'crosshair' : 'default') + '"/>');
      });

      /* 4. 门窗建筑符号（含真实开门弧线） */
      var drawnOpenKeys = {};
      (house.openings || []).forEach(function (op) {
        var key = op.type + ':' + Math.round((op.start[0] + op.end[0]) / 200) + ':' + Math.round((op.start[1] + op.end[1]) / 200);
        if (drawnOpenKeys[key]) return;
        drawnOpenKeys[key] = true;
        var wObj = (house.walls || []).find(function (w) { return w.id === op.wallId; });
        var horiz = Math.abs(op.start[1] - op.end[1]) < Math.abs(op.start[0] - op.end[0]);
        var cx = wObj && !horiz ? wObj.from[0] : (op.start[0] + op.end[0]) / 2;
        var cy = wObj && horiz ? wObj.from[1] : (op.start[1] + op.end[1]) / 2;
        var sx = horiz ? op.start[0] : cx, sy = horiz ? cy : op.start[1];
        var ex = horiz ? op.end[0] : cx, ey = horiz ? cy : op.end[1];
        var span = Math.hypot(ex - sx, ey - sy);
        var isSelOp = state.selectedOpeningId === op.id;

        out.push('<g data-opening="' + esc(op.id) + '" style="cursor:pointer">');
        out.push('<line x1="' + sx + '" y1="' + Y(sy) + '" x2="' + ex + '" y2="' + Y(ey) + '" stroke="#ffffff" stroke-width="225"/>');
        if (op.type === 'door') {
          out.push('<line x1="' + sx + '" y1="' + Y(sy) + '" x2="' + ex + '" y2="' + Y(ey) + '" stroke="' + (isSelOp ? '#2563eb' : '#94a3b8') + '" stroke-width="14" stroke-dasharray="50,45"/>');
          /* 单开门扇 + 90度开启弧示意 */
          if (span <= 1250) {
            var leafX = horiz ? sx : (sx + span);
            var leafY = horiz ? (sy + span) : sy;
            out.push('<line x1="' + sx + '" y1="' + Y(sy) + '" x2="' + leafX + '" y2="' + Y(leafY) + '" stroke="#475569" stroke-width="18"/>');
            out.push('<path d="M ' + leafX + ' ' + Y(leafY) + ' A ' + span + ' ' + span + ' 0 0 ' + (horiz ? 1 : 0) + ' ' + ex + ' ' + Y(ey) + '" fill="none" stroke="#94a3b8" stroke-width="12" stroke-dasharray="40,35"/>');
          }
        } else {
          /* 建筑双线窗符号 */
          out.push('<line x1="' + sx + '" y1="' + Y(sy) + '" x2="' + ex + '" y2="' + Y(ey) + '" stroke="' + (isSelOp ? '#2563eb' : '#0ea5e9') + '" stroke-width="56" opacity="0.35"/>');
          out.push('<line x1="' + sx + '" y1="' + Y(sy) + '" x2="' + ex + '" y2="' + Y(ey) + '" stroke="#0284c7" stroke-width="14"/>');
        }
        out.push('</g>');
      });

      /* 5. 实时管线叠加投影（2D编辑时适度半透明，突显墙距标尺与点位图标） */
      if (state.showRoutesIn2D && state.plan && Array.isArray(state.plan.segments)) {
        var sysCol = { cold: '#2196f3', hot: '#e53935', power: '#f59e0b', weak: '#0d9488', heating: '#db2777' };
        var routeOpacity = state.selectedPointId ? '0.36' : '0.52';
        state.plan.segments.forEach(function (s) {
          if (!state.layers[s.system]) return;
          if (s.geometry && s.geometry.type === 'arc') {
            var g = s.geometry, r = g.radiusMm;
            var largeArc = Math.abs(g.sweepRad) > Math.PI ? 1 : 0;
            /* SVG Y 取反后右手旋转方向反号 */
            var sweepFlag = g.sweepRad >= 0 ? 0 : 1;
            out.push('<path d="M ' + s.from[0] + ' ' + Y(s.from[1]) + ' A ' + r + ' ' + r + ' 0 ' + largeArc + ' ' + sweepFlag + ' ' + s.to[0] + ' ' + Y(s.to[1]) +
              '" fill="none" stroke="' + sysCol[s.system] + '" stroke-width="24" stroke-opacity="' + routeOpacity + '" pointer-events="none"/>');
            return;
          }
          var dz = Math.abs(s.to[2] - s.from[2]);
          if (dz > 1 && Math.hypot(s.to[0] - s.from[0], s.to[1] - s.from[1]) < 1) return;
          var isCeil = s.surface === 'ceiling';
          out.push('<line x1="' + s.from[0] + '" y1="' + Y(s.from[1]) + '" x2="' + s.to[0] + '" y2="' + Y(s.to[1]) +
            '" stroke="' + sysCol[s.system] + '" stroke-width="' + (s.system === 'heating' ? 24 : 30) + '" stroke-opacity="' + routeOpacity + '"' +
            (isCeil ? ' stroke-dasharray="85,60"' : '') + ' stroke-linecap="round" pointer-events="none"/>');
        });
      }

      /* 6. 开关 -> 灯位控制弧线（直观展示单控/双控关系） */
      if (state.showControlArcs) {
        (house.points || []).forEach(function (sw) {
          if (sw.kind !== 'switch' || !Array.isArray(sw.controls)) return;
          sw.controls.forEach(function (lid) {
            var lp = (house.points || []).find(function (p) { return p.id === lid; });
            if (!lp) return;
            var x1 = sw.position[0], y1 = Y(sw.position[1]), x2 = lp.position[0], y2 = Y(lp.position[1]);
            var mx = (x1 + x2) / 2 - (y2 - y1) * 0.18;
            var my = (y1 + y2) / 2 + (x2 - x1) * 0.18;
            out.push('<path d="M ' + x1 + ' ' + y1 + ' Q ' + mx + ' ' + my + ' ' + x2 + ' ' + y2 +
              '" fill="none" stroke="#2563eb" stroke-width="14" stroke-dasharray="55,45" opacity="0.65" pointer-events="none"/>');
          });
        });
      }

      out = out.concat(roomLabels);

      /* 7. 水电点位符号 */
      (house.points || []).forEach(function (pt) {
        var px = pt.position[0], py = Y(pt.position[1]);
        var col = POINT_COLOR[pt.kind] || '#334155';
        var ch = POINT_CHAR[pt.kind] || '点';
        var isSel = state.selectedPointId === pt.id;
        var isBig = ch.length > 1;
        out.push('<g data-point="' + esc(pt.id) + '" style="cursor:grab">');
        if (isSel) {
          out.push('<circle cx="' + px + '" cy="' + py + '" r="' + (isBig ? 175 : 145) + '" fill="#2563eb" fill-opacity="0.18" stroke="#2563eb" stroke-width="20"/>');
        }
        if (isBig) {
          out.push('<rect x="' + (px - 125) + '" y="' + (py - 90) + '" width="250" height="180" rx="34" fill="' + col + '" stroke="#ffffff" stroke-width="18"/>');
          out.push('<text x="' + px + '" y="' + (py + 34) + '" font-size="90" font-weight="700" text-anchor="middle" fill="#ffffff" pointer-events="none">' + esc(ch) + '</text>');
        } else {
          out.push('<circle cx="' + px + '" cy="' + py + '" r="92" fill="#ffffff" stroke="' + col + '" stroke-width="24"/>');
          out.push('<text x="' + px + '" y="' + (py + 34) + '" font-size="92" font-weight="700" text-anchor="middle" fill="' + col + '" pointer-events="none">' + esc(ch) + '</text>');
        }
        out.push('</g>');
      });

      /* 8. 选中墙装点位时：实时绘制水电工最关心的“距左内角 / 距右内角 / 距地高度”红蓝卷尺标注线！ */
      if (state.selectedPointId) {
        var spt = (house.points || []).find(function (p) { return p.id === state.selectedPointId; });
        var sroom = spt && (house.rooms || []).find(function (r) { return r.id === spt.roomId; });
        if (spt && sroom) {
          var m = ProductEngine.measurePointOnRoom(spt, sroom, house, state.rules);
          if (!m.isCeiling && m.leftCorner && m.rightCorner) {
            var nx = -m.normal[0] * 240, ny = -m.normal[1] * 240; /* 向室内偏移 240mm 绘制尺寸线 */
            var px0 = spt.position[0] + nx, py0 = Y(spt.position[1] + ny);
            var lx = m.leftCorner[0] + nx, ly = Y(m.leftCorner[1] + ny);
            var rx = m.rightCorner[0] + nx, ry = Y(m.rightCorner[1] + ny);
            out.push('<g pointer-events="none">');
            /* 左墙角距离（蓝色） */
            out.push('<line x1="' + lx + '" y1="' + ly + '" x2="' + px0 + '" y2="' + py0 + '" stroke="#1d4ed8" stroke-width="18"/>');
            out.push('<circle cx="' + lx + '" cy="' + ly + '" r="32" fill="#1d4ed8"/>');
            var lmx = (lx + px0) / 2, lmy = (ly + py0) / 2;
            out.push('<rect x="' + (lmx - 290) + '" y="' + (lmy - 75) + '" width="580" height="145" rx="26" fill="#1d4ed8"/>');
            out.push('<text x="' + lmx + '" y="' + (lmy + 30) + '" font-size="88" font-weight="700" text-anchor="middle" fill="#ffffff">左 ' + m.leftDistMm + '</text>');
            /* 右墙角距离（深橙） */
            out.push('<line x1="' + px0 + '" y1="' + py0 + '" x2="' + rx + '" y2="' + ry + '" stroke="#c2410c" stroke-width="18"/>');
            out.push('<circle cx="' + rx + '" cy="' + ry + '" r="32" fill="#c2410c"/>');
            var rmx = (px0 + rx) / 2, rmy = (py0 + ry) / 2;
            out.push('<rect x="' + (rmx - 290) + '" y="' + (rmy - 75) + '" width="580" height="145" rx="26" fill="#c2410c"/>');
            out.push('<text x="' + rmx + '" y="' + (rmy + 30) + '" font-size="88" font-weight="700" text-anchor="middle" fill="#ffffff">右 ' + m.rightDistMm + '</text>');
            /* 标高气泡 */
            out.push('<rect x="' + (px0 - 380) + '" y="' + (py0 - 255) + '" width="760" height="150" rx="30" fill="#0f172a"/>');
            out.push('<text x="' + px0 + '" y="' + (py0 - 150) + '" font-size="86" font-weight="600" text-anchor="middle" fill="#f8fafc">' + esc(m.wallName + ' · 距地' + m.heightMm + 'mm') + '</text>');
            out.push('</g>');
          }
        }
      }

      out = out.concat(roomHandles);
      svg.innerHTML = out.join('');
    }

    /* ==================== 指针交互（拖拽点位、拖拽房间/改尺寸、平移缩放、点选放置） ==================== */
    svg.addEventListener('wheel', function (ev) {
      ev.preventDefault();
      zoomBy(ev.deltaY > 0 ? 1.12 : 0.89, [ev.clientX, ev.clientY]);
    }, { passive: false });

    svg.addEventListener('pointerdown', function (ev) {
      if (!state.house) return;
      var world = clientToWorld(ev.clientX, ev.clientY);
      var target = ev.target;

      /* 右键或中键拖动平移画布 */
      if (ev.button === 1 || ev.button === 2 || ev.shiftKey) {
        state.drag = { kind: 'pan', startClient: [ev.clientX, ev.clientY], startVB: Object.assign({}, state.viewBox) };
        svg.setPointerCapture(ev.pointerId);
        return;
      }

      /* 1. 房间缩放手柄 */
      var handleEl = target.closest('[data-room-handle]');
      if (handleEl) {
        var parts = handleEl.getAttribute('data-room-handle').split(':');
        var hr = state.house.rooms.find(function (r) { return r.id === parts[0]; });
        if (hr) {
          state.drag = { kind: 'resize-room', room: hr, side: parts[1], startClient: [ev.clientX, ev.clientY], startWorld: world, from: JSON.parse(JSON.stringify(state.house.rooms)), origBox: FloorplanEngine.polyBounds(hr.polygon), moved: false };
          svg.setPointerCapture(ev.pointerId);
          return;
        }
      }

      /* 2. 点位点击 / 绑定灯具 / 拖拽移动 */
      var ptEl = target.closest('[data-point]');
      if (ptEl) {
        var pid = ptEl.getAttribute('data-point');
        var pt = state.house.points.find(function (p) { return p.id === pid; });
        if (!pt) return;
        if (state.tool === 'bind-light' && state.selectedPointId) {
          var sw = state.house.points.find(function (p) { return p.id === state.selectedPointId; });
          if (sw && sw.kind === 'switch' && pt.kind === 'light') {
            sw.controls = sw.controls || [];
            var idx = sw.controls.indexOf(pt.id);
            if (idx >= 0) sw.controls.splice(idx, 1);
            else sw.controls.push(pt.id);
            if (opts.onChange) opts.onChange('point-bind');
            render();
            return;
          }
        }
        state.selectedPointId = pt.id;
        state.selectedRoomId = pt.roomId;
        state.selectedFurnitureId = null;
        if (opts.onSelectPoint) opts.onSelectPoint(pt);
        state.drag = { kind: 'move-point', point: pt, startClient: [ev.clientX, ev.clientY], startWorld: world, orig: pt.position.slice(), moved: false };
        svg.setPointerCapture(ev.pointerId);
        render();
        return;
      }

      /* 3. 放置预设点位模式 */
      if (state.tool === 'place-point' && state.activePreset) {
        placePointAt(world, state.activePreset);
        return;
      }

      /* 4. 墙体操作：加门 / 加窗 / 切换承重墙 */
      var wallEl = target.closest('[data-wall]');
      if (wallEl && ['add-door', 'add-window', 'toggle-bearing'].indexOf(state.tool) >= 0) {
        var wid = wallEl.getAttribute('data-wall');
        handleWallAction(wid, world, state.tool);
        return;
      }

      /* 5. 家具选中与拖拽 */
      var furnEl = target.closest('[data-furniture]');
      if (furnEl) {
        var fid = furnEl.getAttribute('data-furniture');
        var listKind = furnEl.getAttribute('data-furn-list');
        var list = listKind === 'fixed' ? (state.house.fixedFurniture || []) : (state.house.movableFurniture || []);
        var fObj = list.find(function (x) { return x.id === fid; });
        if (fObj) {
          state.selectedFurnitureId = fid;
          state.selectedPointId = null;
          if (opts.onSelectFurniture) opts.onSelectFurniture(fObj, listKind);
          state.drag = { kind: 'move-furniture', furn: fObj, listKind: listKind, startClient: [ev.clientX, ev.clientY], startWorld: world, origBox: FloorplanEngine.polyBounds(fObj.polygon), moved: false };
          svg.setPointerCapture(ev.pointerId);
          render();
          return;
        }
      }

      /* 6. 门窗点击选中 */
      var openEl = target.closest('[data-opening]');
      if (openEl) {
        state.selectedOpeningId = openEl.getAttribute('data-opening');
        if (opts.onSelectOpening) {
          var oObj = (state.house.openings || []).find(function (o) { return o.id === state.selectedOpeningId; });
          opts.onSelectOpening(oObj);
        }
        render();
        return;
      }

      /* 7. 房间点击 / 户型编辑拖拽移动房间 */
      var roomEl = target.closest('[data-room]');
      if (roomEl) {
        var rid = roomEl.getAttribute('data-room');
        var rm = state.house.rooms.find(function (r) { return r.id === rid; });
        state.selectedRoomId = rid;
        state.selectedPointId = null;
        state.selectedFurnitureId = null;
        if (opts.onSelectPoint) opts.onSelectPoint(null);
        if (opts.onSelectRoom) opts.onSelectRoom(rm);
        if (state.tool === 'edit-room' && rm) {
          state.drag = { kind: 'move-room', room: rm, startClient: [ev.clientX, ev.clientY], startWorld: world, from: JSON.parse(JSON.stringify(state.house.rooms)), origBox: FloorplanEngine.polyBounds(rm.polygon), moved: false };
          svg.setPointerCapture(ev.pointerId);
        } else {
          state.drag = { kind: 'pan', startClient: [ev.clientX, ev.clientY], startVB: Object.assign({}, state.viewBox) };
          svg.setPointerCapture(ev.pointerId);
        }
        render();
        return;
      }

      /* 空白处拖动 = 平移 */
      state.selectedPointId = null;
      if (opts.onSelectPoint) opts.onSelectPoint(null);
      state.drag = { kind: 'pan', startClient: [ev.clientX, ev.clientY], startVB: Object.assign({}, state.viewBox) };
      svg.setPointerCapture(ev.pointerId);
      render();
    });

    svg.addEventListener('pointermove', function (ev) {
      if (!state.drag || !state.house) return;
      var d = state.drag;
      if (d.kind === 'pan') {
        var rect = svg.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        var scale = Math.max(d.startVB.w / rect.width, d.startVB.h / rect.height);
        var dx = (ev.clientX - d.startClient[0]) * scale;
        var dy = (ev.clientY - d.startClient[1]) * scale;
        state.viewBox.x = d.startVB.x - dx;
        state.viewBox.y = d.startVB.y - dy;
        state.userZoomed = true;
        applyViewBox();
        return;
      }

      /* 手抖不算拖动：精确到毫米以后，点一下也可能悄悄改掉实测尺寸 */
      if (!d.moved && Math.hypot(ev.clientX - d.startClient[0], ev.clientY - d.startClient[1]) < 5) return;
      var world = clientToWorld(ev.clientX, ev.clientY);
      if (d.kind === 'move-point') {
        var pt = d.point;
        world = [d.orig[0] + world[0] - d.startWorld[0], d.orig[1] + world[1] - d.startWorld[1]];
        var hostRoom = findNearestRoom(world) || state.house.rooms[0];
        if (!hostRoom) return;
        pt.roomId = hostRoom.id;
        var rb = FloorplanEngine.polyBounds(hostRoom.polygon);
        var mount = pt.mount || (pt.kind === 'light' ? 'ceiling' : 'wall');
        if (mount === 'ceiling') {
          pt.position = [
            Math.round(Math.min(rb.x1 - 150, Math.max(rb.x + 150, world[0]))),
            Math.round(Math.min(rb.y1 - 150, Math.max(rb.y + 150, world[1])))
          ];
        } else {
          pt.position = FloorplanEngine.snapPointToRoomBox(world, { x0: rb.x, y0: rb.y, x1: rb.x1, y1: rb.y1 });
        }
        d.moved = true;
        if (opts.onPointDragging) opts.onPointDragging(pt);
        render();
      } else if (d.kind === 'resize-room') {
        var b = Object.assign({}, d.origBox);
        /* 精确到 1mm；靠近邻居时吸到“留 200mm 隔墙”或“和邻居对齐”的位置 */
        var hz = d.side === 'e' || d.side === 'w', ax = hz ? 0 : 1, hiSide = d.side === 'e' || d.side === 'n';
        var edge = (hz ? (hiSide ? b.x1 : b.x) : (hiSide ? b.y1 : b.y)) + world[ax] - d.startWorld[ax];
        edge = magnet(edge, d.room.id, ax, hiSide);
        if (d.side === 'e') b.w = Math.max(1000, edge - b.x);
        else if (d.side === 'w') { var nx = Math.min(b.x1 - 1000, edge); b.w = b.x1 - nx; b.x = nx; }
        else if (d.side === 'n') b.h = Math.max(1000, edge - b.y);
        else if (d.side === 's') { var ny = Math.min(b.y1 - 1000, edge); b.h = b.y1 - ny; b.y = ny; }
        d.room.polygon = FloorplanEngine.rectPoly(b.x, b.y, b.w, b.h);
        d.moved = true;
        render();
      } else if (d.kind === 'move-room') {
        var dxR = Math.round(world[0] - d.startWorld[0]);
        var dyR = Math.round(world[1] - d.startWorld[1]);
        var nxR = d.origBox.x + dxR, nyR = d.origBox.y + dyR;
        /* 边线和邻居差不多齐时对齐，免得墙错开几毫米 */
        [0, 1].forEach(function (k) {
          var v = k ? nyR : nxR, size = k ? d.origBox.h : d.origBox.w, best = 41, to = v;
          state.house.rooms.forEach(function (other) {
            if (other.id === d.room.id) return;
            var ob = FloorplanEngine.polyBounds(other.polygon), lo = k ? ob.y : ob.x, hi = k ? ob.y1 : ob.x1;
            [lo, hi - size].forEach(function (c) { if (Math.abs(c - v) < best) { best = Math.abs(c - v); to = c; } });
          });
          if (k) nyR = to; else nxR = to;
        });
        /* 磁吸相邻房间（自动留 200mm 隔墙厚） */
        state.house.rooms.forEach(function (other) {
          if (other.id === d.room.id) return;
          var ob = FloorplanEngine.polyBounds(other.polygon);
          if (Math.abs(nxR - (ob.x1 + 200)) <= 200) nxR = ob.x1 + 200;
          if (Math.abs((nxR + d.origBox.w) - (ob.x - 200)) <= 200) nxR = ob.x - 200 - d.origBox.w;
          if (Math.abs(nyR - (ob.y1 + 200)) <= 200) nyR = ob.y1 + 200;
          if (Math.abs((nyR + d.origBox.h) - (ob.y - 200)) <= 200) nyR = ob.y - 200 - d.origBox.h;
        });
        var shiftX = nxR - FloorplanEngine.polyBounds(d.room.polygon).x;
        var shiftY = nyR - FloorplanEngine.polyBounds(d.room.polygon).y;
        if (shiftX || shiftY) {
          d.room.polygon = FloorplanEngine.rectPoly(nxR, nyR, d.origBox.w, d.origBox.h);
          (state.house.points || []).forEach(function (p) {
            if (p.roomId === d.room.id) p.position = [p.position[0] + shiftX, p.position[1] + shiftY];
          });
          d.moved = true;
          render();
        }
      } else if (d.kind === 'move-furniture') {
        var rmF = state.house.rooms.find(function (r) { return r.id === d.furn.roomId; });
        var rbF = rmF ? FloorplanEngine.polyBounds(rmF.polygon) : null;
        var fdx = Math.round(world[0] - d.startWorld[0]);
        var fdy = Math.round(world[1] - d.startWorld[1]);
        var fx = d.origBox.x + fdx, fy = d.origBox.y + fdy;
        if (rbF) {
          fx = Math.min(rbF.x1 - d.origBox.w, Math.max(rbF.x, fx));
          fy = Math.min(rbF.y1 - d.origBox.h, Math.max(rbF.y, fy));
        }
        d.furn.polygon = FloorplanEngine.rectPoly(fx, fy, d.origBox.w, d.origBox.h);
        d.moved = true;
        render();
      }
    });

    svg.addEventListener('pointerup', function () {
      if (!state.drag) return;
      var d = state.drag;
      state.drag = null;
      if (!d.moved) return;
      if (d.kind === 'resize-room' || d.kind === 'move-room') {
        if (d.kind === 'resize-room') FloorplanEngine.followWalls(state.house, d.room.id, d.origBox, FloorplanEngine.polyBounds(d.room.polygon));
        FloorplanEngine.rebuildWalls(state.house, { from: d.from });
        if (opts.onChange) opts.onChange('house-structure');
      } else if (d.kind === 'move-point') {
        if (opts.onChange) opts.onChange('point-move');
      } else if (d.kind === 'move-furniture') {
        if (d.listKind === 'fixed' && opts.onChange) opts.onChange('furniture-move');
        else if (opts.onChange) opts.onChange('visual-only');
      }
      render();
    });

    svg.addEventListener('contextmenu', function (ev) { ev.preventDefault(); });

    function magnet(edge, roomId, k, hiSide) {
      var best = 41, to = Math.round(edge);
      state.house.rooms.forEach(function (o) {
        if (o.id === roomId) return;
        var b = FloorplanEngine.polyBounds(o.polygon), lo = k ? b.y : b.x, hi = k ? b.y1 : b.x1;
        [hiSide ? lo - 200 : hi + 200, hiSide ? hi : lo].forEach(function (c) { if (Math.abs(c - edge) < best) { best = Math.abs(c - edge); to = c; } });
      });
      return to;
    }

    function findNearestRoom(world) {
      var rooms = state.house.rooms || [];
      for (var i = 0; i < rooms.length; i++) {
        var b = FloorplanEngine.polyBounds(rooms[i].polygon);
        if (world[0] >= b.x && world[0] <= b.x1 && world[1] >= b.y && world[1] <= b.y1) return rooms[i];
      }
      var best = rooms[0], bestD = Infinity;
      rooms.forEach(function (r) {
        var b = FloorplanEngine.polyBounds(r.polygon);
        var cx = Math.min(b.x1, Math.max(b.x, world[0]));
        var cy = Math.min(b.y1, Math.max(b.y, world[1]));
        var dist = Math.hypot(world[0] - cx, world[1] - cy);
        if (dist < bestD) { bestD = dist; best = r; }
      });
      return best;
    }

    function placePointAt(world, preset) {
      var room = findNearestRoom(world);
      if (!room) return;
      var rb = FloorplanEngine.polyBounds(room.polygon);
      var mount = preset.mount || (preset.kind === 'light' ? 'ceiling' : 'wall');
      var pos = mount === 'ceiling'
        ? [Math.round(Math.min(rb.x1 - 200, Math.max(rb.x + 200, world[0]))), Math.round(Math.min(rb.y1 - 200, Math.max(rb.y + 200, world[1])))]
        : FloorplanEngine.snapPointToRoomBox(world, { x0: rb.x, y0: rb.y, x1: rb.x1, y1: rb.y1 });

      var n = 1;
      var prefix = preset.kind.replace('_', '').slice(0, 3).toUpperCase();
      while (state.house.points.some(function (p) { return p.id === prefix + '_' + n; })) n++;
      var pt = {
        id: prefix + '_' + n,
        kind: preset.kind,
        roomId: room.id,
        mount: mount,
        position: pos,
        purpose: preset.label
      };
      if (preset.height != null) pt.height = preset.height;
      if (preset.fixture) pt.fixture = preset.fixture;
      if (preset.circuit) {
        pt.circuit = preset.circuit;
        pt.circuitGroup = preset.circuit === 'lighting'
          ? (room.type === 'bedroom' || room.type === 'bathroom' ? 'B' : 'A')
          : (preset.circuit === 'bathroom' ? room.id : (room.type === 'living' ? 'LD' : (room.type === 'bedroom' ? 'BR1' : '1')));
      }
      if (preset.kind === 'switch') {
        var roomLight = state.house.points.find(function (p) { return p.roomId === room.id && p.kind === 'light'; });
        pt.controls = roomLight ? [roomLight.id] : [];
      }
      state.house.points.push(pt);
      state.selectedPointId = pt.id;
      if (opts.onSelectPoint) opts.onSelectPoint(pt);
      if (opts.onChange) opts.onChange('point-add');
      render();
    }

    function handleWallAction(wallId, world, action) {
      var wall = (state.house.walls || []).find(function (w) { return w.id === wallId; });
      if (!wall) return;
      if (action === 'toggle-bearing') {
        wall.loadBearing = !wall.loadBearing;
        if (opts.onChange) opts.onChange('wall-bearing');
        render();
        return;
      }
      var room = findNearestRoom(world);
      if (!room) return;
      var rb = FloorplanEngine.polyBounds(room.polygon);
      var horiz = Math.abs(wall.from[1] - wall.to[1]) < 1;
      var isDoor = action === 'add-door';
      var span = isDoor ? 900 : 1500;
      var id = (isDoor ? 'D_USR_' : 'WIN_USR_') + Date.now().toString(36).slice(-4);
      if (horiz) {
        var ry = Math.abs(wall.from[1] - rb.y) < Math.abs(wall.from[1] - rb.y1) ? rb.y : rb.y1;
        var x0 = Math.round(Math.min(rb.x1 - span - 100, Math.max(rb.x + 100, world[0] - span / 2)) / 50) * 50;
        state.house.openings.push({
          id: id, roomId: room.id, wallId: wall.id, type: isDoor ? 'door' : 'window',
          start: [x0, ry], end: [x0 + span, ry], sillHeight: isDoor ? 0 : 900, height: isDoor ? 2100 : 1500
        });
      } else {
        var rx = Math.abs(wall.from[0] - rb.x) < Math.abs(wall.from[0] - rb.x1) ? rb.x : rb.x1;
        var y0 = Math.round(Math.min(rb.y1 - span - 100, Math.max(rb.y + 100, world[1] - span / 2)) / 50) * 50;
        state.house.openings.push({
          id: id, roomId: room.id, wallId: wall.id, type: isDoor ? 'door' : 'window',
          start: [rx, y0], end: [rx, y0 + span], sillHeight: isDoor ? 0 : 900, height: isDoor ? 2100 : 1500
        });
      }
      FloorplanEngine.rebuildWalls(state.house, { autoDoors: false });
      if (opts.onChange) opts.onChange('opening-add');
      render();
    }

    return {
      setData: function (house, rules, plan) {
        var houseSwitched = state.house !== house;
        state.house = house;
        state.rules = rules;
        state.plan = plan;
        if (houseSwitched && !state.userZoomed) fitToHouse();
        render();
      },
      setTool: function (tool, preset) {
        state.tool = tool || 'select';
        state.activePreset = preset || null;
        render();
      },
      setSelectedPoint: function (id) {
        state.selectedPointId = id;
        render();
      },
      setSelectedRoom: function (id) {
        state.selectedRoomId = id;
        render();
      },
      setLayer: function (sys, visible) {
        state.layers[sys] = !!visible;
        render();
      },
      setShowRoutes: function (v) {
        state.showRoutesIn2D = !!v;
        render();
      },
      fitView: function () {
        state.userZoomed = false;
        fitToHouse();
        render();
      },
      zoomIn: function () { zoomBy(0.82); },
      zoomOut: function () { zoomBy(1.22); },
      getState: function () { return state; },
      render: render
    };
  }

  return { create: create };
});
