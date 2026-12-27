/* ============================================================================
 * BlueprintSheets — 两套图纸 (v3.1)，全部 A3 横向，单位 mm，按真实比例出图
 *   work 施工图：给工人。回路分色编号、管径标高、左右墙角尺寸、配电系统、下料、验收
 *   home 住户图：给业主。立体总览、开关插座用途、每面墙禁钉范围、地暖分区、花费
 * ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./mep-router.js'));
  else root.BlueprintSheets = factory(root.MepRouter);
})(typeof self !== 'undefined' ? self : this, function (MepRouter) {
  'use strict';
  var PW = 420, PH = 297, INK = '#1c2430', SUB = '#5a6675', LINE = '#aab4c0', FONT = "'PingFang SC','Microsoft YaHei','Noto Sans CJK SC',sans-serif";
  var SYS = { cold: '#1769c2', hot: '#cf2f2f', power: '#c2570c', weak: '#0b8074', heating: '#b0266f' };
  var CIRC = ['#c62828', '#1565c0', '#2e7d32', '#6a1b9a', '#ef6c00', '#00838f', '#ad1457', '#5d4037', '#3949ab', '#827717', '#00695c', '#d81b60', '#455a64', '#7b1fa2', '#bf360c', '#0277bd', '#558b2f', '#4527a0', '#9e2a2b', '#00796b', '#e65100', '#283593', '#8d6e63', '#006064'];

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]; }); }
  function q1(v) { return String(Math.round(v * 10) / 10); }
  function n2(v) { return Math.round(v * 100) / 100; }
  function tw(s, size) {
    var w = 0;
    String(s).split('').forEach(function (c) { w += /[\u2e80-\uffff]/.test(c) ? 1 : /[A-Z0-9mw%@]/.test(c) ? 0.62 : /[il.,:;|' ]/.test(c) ? 0.32 : 0.56; });
    return w * size;
  }
  function wrap(s, size, width, maxLines) {
    var out = [], cur = '';
    (String(s == null ? '' : s).match(/[\u2e80-\uffff]|[^\u2e80-\uffff\s]+|\s/g) || []).forEach(function (tok) {
      if (cur && tw(cur + tok, size) > width && !/^[，。；、）：]/.test(tok)) { out.push(cur); cur = tok.trim() ? tok : ''; } else cur += tok;
    });
    if (cur) out.push(cur);
    if (maxLines && out.length > maxLines) {
      out = out.slice(0, maxLines); var l = out[maxLines - 1];
      while (l && tw(l + '…', size) > width) l = l.slice(0, -1);
      out[maxLines - 1] = l + '…';
    }
    return out.length ? out : [''];
  }
  function T(x, y, s, o) {
    o = o || {}; if (s === '' || s == null) return '';
    return '<text x="' + n2(x) + '" y="' + n2(y) + '" font-size="' + (o.size || 3) + '" fill="' + (o.color || INK) + '"' + (o.bold ? ' font-weight="600"' : '') + (o.anchor ? ' text-anchor="' + o.anchor + '"' : '') +
      (o.rot ? ' transform="rotate(' + o.rot + ' ' + n2(x) + ' ' + n2(y) + ')"' : '') + (o.halo ? ' stroke="#fff" stroke-width="' + (o.halo === true ? 0.9 : o.halo) + '" paint-order="stroke" stroke-linejoin="round"' : '') + '>' + esc(s) + '</text>';
  }
  function R(x, y, w, h, o) { o = o || {}; return '<rect x="' + n2(x) + '" y="' + n2(y) + '" width="' + n2(w) + '" height="' + n2(h) + '" fill="' + (o.fill || 'none') + '"' + (o.stroke ? ' stroke="' + o.stroke + '" stroke-width="' + (o.sw || 0.2) + '"' : '') + (o.rx ? ' rx="' + o.rx + '"' : '') + '/>'; }
  function Ln(x1, y1, x2, y2, o) { o = o || {}; return '<line x1="' + n2(x1) + '" y1="' + n2(y1) + '" x2="' + n2(x2) + '" y2="' + n2(y2) + '" stroke="' + (o.stroke || INK) + '" stroke-width="' + n2(o.sw || 0.2) + '"' + (o.dash ? ' stroke-dasharray="' + o.dash + '"' : '') + (o.cap ? ' stroke-linecap="' + o.cap + '"' : '') + (o.op ? ' opacity="' + o.op + '"' : '') + '/>'; }
  function Ci(x, y, r, o) { o = o || {}; return '<circle cx="' + n2(x) + '" cy="' + n2(y) + '" r="' + n2(r) + '" fill="' + (o.fill || 'none') + '"' + (o.stroke ? ' stroke="' + o.stroke + '" stroke-width="' + (o.sw || 0.2) + '"' : '') + '/>'; }
  function para(x, y, s, w, o) { o = o || {}; var sz = o.size || 3, lh = o.lh || sz * 1.5, L = wrap(s, sz, w, o.max); return { svg: L.map(function (l, i) { return T(x, y + i * lh, l, o); }).join(''), h: L.length * lh }; }
  function polyBox(poly) { var b = { x0: 1e9, x1: -1e9, y0: 1e9, y1: -1e9 }; poly.forEach(function (p) { b.x0 = Math.min(b.x0, p[0]); b.x1 = Math.max(b.x1, p[0]); b.y0 = Math.min(b.y0, p[1]); b.y1 = Math.max(b.y1, p[1]); }); return b; }

  /* 自适应行高表格：返回 {svg, y, rest}，放不下的行放到 rest */
  function table(x, y, cols, rows, o) {
    o = o || {};
    var sz = o.size || 2.7, lh = sz * 1.32, pad = 1, out = [], W = cols.reduce(function (s, c) { return s + c.w; }, 0), maxY = o.maxY || 270, top = y, cx = x, i = 0;
    out.push(R(x, y, W, sz + 3, { fill: '#e9edf2' }));
    cols.forEach(function (c) { out.push(T(c.a === 'r' ? cx + c.w - pad : c.a === 'c' ? cx + c.w / 2 : cx + (c.pl || pad), y + sz + 0.9, c.t, { size: sz, bold: 1, anchor: c.a === 'r' ? 'end' : c.a === 'c' ? 'middle' : '' })); cx += c.w; });
    y += sz + 3;
    for (; i < rows.length; i++) {
      var r = rows[i];
      if (r.section) {
        if (y + 6 + sz * 2 > maxY) break;
        out.push(R(x, y, W, sz + 2.6, { fill: '#f4f6f8' }), T(x + pad, y + sz + 0.7, r.section, { size: sz, bold: 1 }));
        if (r.right) out.push(T(x + W - pad, y + sz + 0.7, r.right, { size: sz, bold: 1, anchor: 'end' }));
        y += sz + 2.6; continue;
      }
      var cells = cols.map(function (c, k) { var v = r[k]; return wrap(v && v.t != null ? v.t : v, sz, c.w - pad - (c.pl || pad) - (v && v.sw ? 4 : 0), c.lines || 2); });
      var h = Math.max(o.minH || 0, Math.max.apply(null, cells.map(function (c) { return c.length; })) * lh + 1.5);
      if (y + h > maxY) break;
      var px = x;
      cells.forEach(function (c, k) {
        var col = cols[k], v = r[k];
        if (v && v.sw) out.push(R(px + pad, y + h / 2 - 1, 3, 2, { fill: v.sw }));
        c.forEach(function (l, q) { out.push(T(col.a === 'r' ? px + col.w - pad : col.a === 'c' ? px + col.w / 2 : px + (col.pl || pad) + (v && v.sw ? 4 : 0), y + (h - c.length * lh) / 2 + sz * 0.98 + q * lh, l, { size: sz, bold: col.b, anchor: col.a === 'r' ? 'end' : col.a === 'c' ? 'middle' : '' })); });
        if (col.box) out.push(R(px + col.w / 2 - 1.3, y + h / 2 - 1.3, 2.6, 2.6, { stroke: SUB }));
        px += col.w;
      });
      y += h; out.push(Ln(x, y, x + W, y, { stroke: '#d5dbe2', sw: 0.12 }));
    }
    out.push(R(x, top, W, y - top, { stroke: LINE, sw: 0.18 }));
    return { svg: out.join(''), y: y, rest: rows.slice(i) };
  }

  /* ----------------------------------------------------------- 上下文与图框 */
  function prepare(ctx) {
    if (ctx._p) return ctx._p;
    var h = ctx.house, PE = ctx.ProductEngine, FE = ctx.FloorplanEngine, P = { house: h, rules: ctx.rules, plan: ctx.plan };
    P.pos = PE.buildPositioningSchedule(h, ctx.rules, ctx.plan); P.panel = PE.buildPanelSchedule(h, ctx.rules, ctx.plan);
    P.budget = PE.buildFullBudget(h, ctx.rules, ctx.plan, FE, { includeLabor: true }); P.check = PE.checkOf(h, ctx.rules, ctx.plan);
    P.date = ctx.date || new Date().toISOString().slice(0, 10); P.L = ctx.plan.levels || {};
    P.rows = {}; P.pos.rooms.forEach(function (r) { r.rows.forEach(function (q) { P.rows[q.pointId] = q; }); });
    P.color = {}; P.panel.circuits.forEach(function (c, i) { P.color[c.circuitId] = CIRC[i % CIRC.length]; });
    P.loopNo = {};
    P.panel.manifolds.forEach(function (m, mi) { m.loops.forEach(function (l) { P.loopNo[l.id] = (P.panel.manifolds.length > 1 ? String.fromCharCode(65 + mi) : '') + l.loopNo; }); });
    var b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    (h.walls || []).forEach(function (w) {
      var t = (w.thickness || 200) / 2;
      b.x0 = Math.min(b.x0, w.from[0] - t, w.to[0] - t); b.x1 = Math.max(b.x1, w.from[0] + t, w.to[0] + t);
      b.y0 = Math.min(b.y0, w.from[1] - t, w.to[1] - t); b.y1 = Math.max(b.y1, w.from[1] + t, w.to[1] + t);
    });
    P.b = b; ctx._p = P; return P;
  }
  function page(P, meta, body, scale) {
    var y = PH - 20, bad = ((P.check || {}).counts || {}).fail || 0;
    return ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 297" width="420mm" height="297mm" font-family="' + FONT + '" data-sheet="' + meta.id + '">',
      R(0, 0, PW, PH, { fill: '#fff' }), R(8, 8, PW - 16, PH - 16, { stroke: INK, sw: 0.5 }), Ln(8, y, PW - 8, y, { sw: 0.35 }),
      T(12, y + 5.2, (P.house.meta && P.house.meta.name) || '住宅', { size: 3.2, bold: 1 }), bad ? T(12, y + 9.6, '草稿：有 ' + bad + ' 项不符合要求，不能照此施工', { size: 2.8, color: '#c62828', bold: 1 })
        : T(12, y + 9.6, (meta.set === 'work' ? '施工图 · 单位 mm · 以现场复尺为准' : '住户图 · 与施工图同一套数据') + ' · 须经持证人员复核后施工', { size: 2.5, color: SUB }),
      T(210, y + 7.6, meta.title, { size: 4.6, bold: 1, anchor: 'middle' }),
      T(330, y + 5.2, '比例 ' + (scale ? '1:' + scale + '（A3）' : '不按比例'), { size: 2.7 }), T(330, y + 9.6, '日期 ' + P.date, { size: 2.7 }), T(PW - 12, y + 8, meta.code, { size: 5, bold: 1, anchor: 'end' }),
      body, '</svg>'].join('');
  }

  /* ----------------------------------------------------------- 平面底图 */
  function planBase(P, box, o) {
    o = o || {};
    var b = P.b, w = b.x1 - b.x0, h = b.y1 - b.y0;
    var scale = [30, 40, 50, 60, 75, 100, 125, 150, 200, 250].find(function (s) { return w / s <= box.w - 22 && h / s <= box.h - 22; }) || 300;
    var ox = box.x + 15 + (box.w - 22 - w / scale) / 2, oy = box.y + 5 + (box.h - 22 - h / scale) / 2;
    var V = { s: scale, X: function (x) { return ox + (x - b.x0) / scale; }, Y: function (y) { return oy + (b.y1 - y) / scale; }, out: [], over: [] }, S = V.out, walls = P.house.walls || [];
    (P.house.rooms || []).forEach(function (r) { S.push('<polygon points="' + r.polygon.map(function (p) { return n2(V.X(p[0])) + ',' + n2(V.Y(p[1])); }).join(' ') + '" fill="' + (o.roomFill ? o.roomFill(r) : '#fff') + '"/>'); });
    (P.house.fixedFurniture || []).concat(o.movable ? P.house.movableFurniture || [] : []).forEach(function (f) { var q = polyBox(f.polygon); S.push(R(V.X(q.x0), V.Y(q.y1), (q.x1 - q.x0) / scale, (q.y1 - q.y0) / scale, { fill: '#f3f4f6', stroke: '#cfd5dc', sw: 0.15 })); });
    /* 承重墙最后画，不能被隔墙的端头盖住 */
    walls.slice().sort(function (m, n) { return (m.loadBearing ? 1 : 0) - (n.loadBearing ? 1 : 0); }).forEach(function (q) {
      var t = (q.thickness || 200) / 2, x0 = Math.min(q.from[0], q.to[0]), x1 = Math.max(q.from[0], q.to[0]), y0 = Math.min(q.from[1], q.to[1]), y1 = Math.max(q.from[1], q.to[1]), hz = y1 - y0 < 1;
      S.push(R(V.X(hz ? x0 : x0 - t), V.Y(hz ? y0 + t : y1), (hz ? x1 - x0 : 2 * t) / scale, (hz ? 2 * t : y1 - y0) / scale, { fill: q.loadBearing ? '#59626e' : '#c6ccd4' }));
    });
    var seen = [];
    (P.house.openings || []).forEach(function (q) {
      var hz = Math.abs(q.start[1] - q.end[1]) < Math.abs(q.start[0] - q.end[0]), k = hz ? 0 : 1;
      var a0 = Math.min(q.start[k], q.end[k]), a1 = Math.max(q.start[k], q.end[k]), c = q.start[1 - k];
      var W = walls.filter(function (z) { return (Math.abs(z.from[1] - z.to[1]) < 1) === hz && Math.min(z.from[k], z.to[k]) <= a0 + 50 && Math.max(z.from[k], z.to[k]) >= a1 - 50; }).sort(function (m, n) { return Math.abs(m.from[1 - k] - c) - Math.abs(n.from[1 - k] - c); })[0];
      if (!W) return;
      var wc = W.from[1 - k], t = (W.thickness || 200) / 2;
      if (Math.abs(wc - c) > 260 || seen.some(function (e) { return e.hz === hz && Math.abs(e.wc - wc) < 60 && Math.abs(e.m - (a0 + a1) / 2) < 200; })) return;
      seen.push({ hz: hz, wc: wc, m: (a0 + a1) / 2 });
      var rx = V.X(hz ? a0 : wc - t), ry = V.Y(hz ? wc + t : a1), rw = (hz ? a1 - a0 : 2 * t) / scale, rh = (hz ? 2 * t : a1 - a0) / scale;
      S.push(R(rx - (hz ? 0 : 0.05), ry - (hz ? 0.05 : 0), rw + (hz ? 0 : 0.1), rh + (hz ? 0.1 : 0), { fill: '#fff' }));
      if (q.type === 'window') [0, 0.5, 1].forEach(function (e) { S.push(hz ? Ln(rx, ry + rh * e, rx + rw, ry + rh * e, { stroke: '#7b8794', sw: 0.18 }) : Ln(rx + rw * e, ry, rx + rw * e, ry + rh, { stroke: '#7b8794', sw: 0.18 })); });
      else if (a1 - a0 <= 1200) {
        var into = c > wc ? 1 : -1, L = (a1 - a0) / scale, hx = V.X(hz ? a0 : c), hy = V.Y(hz ? c : a0), ex = hz ? hx : hx + into * L, ey = hz ? hy - into * L : hy, tx = V.X(hz ? a1 : c), ty = V.Y(hz ? c : a1);
        S.push(Ln(hx, hy, ex, ey, { stroke: '#8c97a4', sw: 0.25 }), '<path d="M ' + n2(ex) + ' ' + n2(ey) + ' A ' + n2(L) + ' ' + n2(L) + ' 0 0 ' + ((hz ? into > 0 : into < 0) ? 1 : 0) + ' ' + n2(tx) + ' ' + n2(ty) + '" fill="none" stroke="#b6bfc9" stroke-width="0.15"/>');
      } else S.push(hz ? Ln(rx, ry + rh / 2, rx + rw, ry + rh / 2, { stroke: '#8c97a4', sw: 0.3 }) : Ln(rx + rw / 2, ry, rx + rw / 2, ry + rh, { stroke: '#8c97a4', sw: 0.3 }));
    });
    if (o.dims !== false) dims(P, V);
    V.lab = labeler(V, P);
    return V;
  }
  function dims(P, V) {
    var b = P.b, rooms = P.house.rooms || [], S = V.out;
    function chain(k) {
      var e = rooms.map(function (r) { var q = polyBox(r.polygon); return k ? { lo: q.y0, hi: q.y1, near: q.x0 } : { lo: q.x0, hi: q.x1, near: q.y0 }; }), pick = [];
      e.sort(function (m, n) { return m.near - n.near || m.lo - n.lo; }).forEach(function (q) { if (!pick.some(function (z) { return q.lo < z.hi - 10 && q.hi > z.lo + 10; })) pick.push(q); });
      return pick;
    }
    function tick(x, y) { S.push(Ln(x - 0.7, y + 0.7, x + 0.7, y - 0.7, { sw: 0.3 })); }
    var yb = V.Y(b.y0) + 5.5, xl = V.X(b.x0) - 5, y2 = yb + 5, x2 = xl - 5, st = { stroke: SUB, sw: 0.15 };
    chain(0).forEach(function (q) { var a = V.X(q.lo), c = V.X(q.hi); S.push(Ln(a, yb, c, yb, st)); tick(a, yb); tick(c, yb); if (c - a > 7) S.push(T((a + c) / 2, yb - 0.8, Math.round(q.hi - q.lo), { size: 2.3, anchor: 'middle', color: SUB })); });
    chain(1).forEach(function (q) { var a = V.Y(q.lo), c = V.Y(q.hi); S.push(Ln(xl, a, xl, c, st)); tick(xl, a); tick(xl, c); if (a - c > 7) S.push(T(xl - 0.8, (a + c) / 2, Math.round(q.hi - q.lo), { size: 2.3, anchor: 'middle', color: SUB, rot: -90 })); });
    S.push(Ln(V.X(b.x0), y2, V.X(b.x1), y2, st), T(V.X((b.x0 + b.x1) / 2), y2 - 0.8, '总宽 ' + Math.round(b.x1 - b.x0), { size: 2.3, anchor: 'middle', color: SUB }));
    S.push(Ln(x2, V.Y(b.y0), x2, V.Y(b.y1), st), T(x2 - 0.8, V.Y((b.y0 + b.y1) / 2), '总深 ' + Math.round(b.y1 - b.y0), { size: 2.3, anchor: 'middle', color: SUB, rot: -90 }));
    tick(V.X(b.x0), y2); tick(V.X(b.x1), y2); tick(x2, V.Y(b.y0)); tick(x2, V.Y(b.y1));
  }

  /* ----------------------------------------------------------- 标签避让 */
  function labeler(V, P) {
    var boxes = [], lines = [];
    (P.house.walls || []).forEach(function (w) {
      var t = (w.thickness || 200) / 2, vt = w.from[0] === w.to[0] ? t : 0, ht = vt ? 0 : t;
      boxes.push({ x0: V.X(Math.min(w.from[0], w.to[0]) - vt), x1: V.X(Math.max(w.from[0], w.to[0]) + vt), y0: V.Y(Math.max(w.from[1], w.to[1]) + ht), y1: V.Y(Math.min(w.from[1], w.to[1]) - ht), w: 40 });
    });
    function hit(a, b) { var x = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), y = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0); return x > 0 && y > 0 ? x * y : 0; }
    function lineHit(a, l) {
      var t0 = 0, t1 = 1, dx = l[2] - l[0], dy = l[3] - l[1], p = [-dx, dx, -dy, dy], q = [l[0] - a.x0, a.x1 - l[0], l[1] - a.y0, a.y1 - l[1]];
      for (var i = 0; i < 4; i++) {
        if (Math.abs(p[i]) < 1e-9) { if (q[i] < 0) return 0; continue; }
        var r = q[i] / p[i];
        if (p[i] < 0) t0 = Math.max(t0, r); else t1 = Math.min(t1, r);
        if (t0 >= t1) return 0;
      }
      return (t1 - t0) * Math.hypot(dx, dy);
    }
    return {
      block: function (x, y, w, h, weight) { boxes.push({ x0: x, y0: y, x1: x + w, y1: y + h, w: weight || 100 }); },
      line: function (a, b, c, d) { lines.push([a, b, c, d]); },
      place: function (x, y, w, h, o) {
        o = o || {}; var best = null;
        (o.radii || [2.4, 3.6, 5, 7, 9.5, 12.5, 16]).forEach(function (r, ri) {
          for (var k = 0; k < 16; k++) {
            var a = k * Math.PI / 8, c = Math.cos(a), s = Math.sin(a), cx = x + c * r + (r ? Math.sign(Math.round(c * 100)) * w / 2 * Math.min(1, Math.abs(c) * 1.3) : 0), cy = y + s * r + (r ? Math.sign(Math.round(s * 100)) * h / 2 * Math.min(1, Math.abs(s) * 1.3) : 0);
            var b = { x0: cx - w / 2, x1: cx + w / 2, y0: cy - h / 2, y1: cy + h / 2 }, sc = ri * 2.2 + (o.dir ? (1 - (c * o.dir[0] + s * o.dir[1])) * 2.5 : 0);
            if (o.bound && (b.x0 < o.bound.x0 || b.x1 > o.bound.x1 || b.y0 < o.bound.y0 || b.y1 > o.bound.y1)) sc += 30;
            boxes.forEach(function (q) { var z = hit(b, q); if (z) sc += q.w * (0.3 + z / (w * h)); });
            lines.forEach(function (l) { var z = lineHit(b, l); if (z) sc += 0.6 + z * 0.35; });
            if (!best || sc < best.sc) best = { sc: sc, x: b.x0, y: b.y0 };
            if (!r) break;
          }
        });
        boxes.push({ x0: best.x - 0.3, y0: best.y - 0.2, x1: best.x + w + 0.3, y1: best.y + h + 0.2, w: 160 });
        return best;
      }
    };
  }
  function tag(V, x, y, s, o) {
    o = o || {};
    var sz = o.size || 2.5, lines = Array.isArray(s) ? s : [s], w = Math.max.apply(null, lines.map(function (l) { return tw(l, sz); })) + (o.fill ? 1.8 : 0.6), h = lines.length * sz * 1.25 + (o.fill ? 0.9 : 0.2);
    var p = V.lab.place(x, y, w, h, o), S = [], ex = Math.max(p.x, Math.min(p.x + w, x)), ey = Math.max(p.y, Math.min(p.y + h, y));
    if (Math.hypot(ex - x, ey - y) > (o.gap || 2.6)) S.push(Ln(x, y, ex, ey, { stroke: o.lead || o.color || SUB, sw: 0.14 }));
    if (o.fill) S.push(R(p.x, p.y, w, h, { fill: o.fill, stroke: o.stroke, sw: 0.2, rx: 0.6 }));
    lines.forEach(function (l, i) { S.push(T(p.x + w / 2, p.y + (o.fill ? 0.45 : 0.1) + sz * 0.98 + i * sz * 1.25, l, { size: sz, anchor: 'middle', color: o.text || o.color, bold: o.bold && i === 0, halo: !o.fill })); });
    V.over.push(S.join(''));
  }
  function roomNames(P, V, o) {
    o = o || {};
    (P.house.rooms || []).forEach(function (r) {
      var q = polyBox(r.polygon);
      tag(V, V.X((q.x0 + q.x1) / 2), V.Y((q.y0 + q.y1) / 2), [r.name].concat(o.area ? [((q.x1 - q.x0) * (q.y1 - q.y0) / 1e6).toFixed(1) + '㎡'] : []), { size: o.size || 3.4, color: o.color || '#7d8896', bold: 1, gap: 99, radii: [0, 2.5, 5, 8, 12, 17], bound: { x0: V.X(q.x0), x1: V.X(q.x1), y0: V.Y(q.y1), y1: V.Y(q.y0) } });
    });
  }

  /* ----------------------------------------------------------- 图例符号 */
  function sym(kind, x, y, col, r) {
    r = r || 1.45; var W = '#fff', q = r * 1.15;
    if (kind === 'light') return Ci(x, y, q, { fill: W, stroke: col, sw: 0.3 }) + Ln(x - r * 0.8, y - r * 0.8, x + r * 0.8, y + r * 0.8, { stroke: col, sw: 0.28 }) + Ln(x - r * 0.8, y + r * 0.8, x + r * 0.8, y - r * 0.8, { stroke: col, sw: 0.28 });
    if (kind === 'switch') return Ci(x, y, r * 0.62, { fill: col }) + Ln(x, y, x + q, y - q, { stroke: col, sw: 0.32 }) + Ln(x + q, y - q, x + r * 1.6, y - r * 0.7, { stroke: col, sw: 0.32 });
    if (/socket/.test(kind)) return Ci(x, y, q, { fill: W, stroke: col, sw: 0.3 }) + '<path d="M ' + n2(x - q) + ' ' + n2(y) + ' A ' + n2(q) + ' ' + n2(q) + ' 0 0 1 ' + n2(x + q) + ' ' + n2(y) + ' Z" fill="' + col + '"/>' + (kind === 'ac_socket' ? T(x, y + r * 0.98, 'K', { size: r * 1.05, anchor: 'middle', color: col, bold: 1 }) : '');
    if (kind === 'panel') return R(x - 2.6, y - 1.3, 5.2, 2.6, { fill: '#b3261e', stroke: INK }) + T(x, y + 0.85, '强', { size: 2.2, anchor: 'middle', color: W, bold: 1 });
    if (kind === 'weak_box') return R(x - 2.6, y - 1.3, 5.2, 2.6, { fill: SYS.weak, stroke: INK }) + T(x, y + 0.85, '弱', { size: 2.2, anchor: 'middle', color: W, bold: 1 });
    if (kind === 'weak_outlet') return '<path d="M ' + n2(x - r * 1.1) + ' ' + n2(y + r) + ' L ' + n2(x + r * 1.1) + ' ' + n2(y + r) + ' L ' + n2(x) + ' ' + n2(y - r * 1.1) + ' Z" fill="' + W + '" stroke="' + col + '" stroke-width="0.3"/>';
    if (kind === 'mixed_tap') return '<path d="M ' + n2(x) + ' ' + n2(y - r) + ' A ' + r + ' ' + r + ' 0 0 0 ' + n2(x) + ' ' + n2(y + r) + ' Z" fill="' + SYS.hot + '"/><path d="M ' + n2(x) + ' ' + n2(y - r) + ' A ' + r + ' ' + r + ' 0 0 1 ' + n2(x) + ' ' + n2(y + r) + ' Z" fill="' + SYS.cold + '"/>';
    if (kind === 'cold_tap') return Ci(x, y, r, { fill: SYS.cold });
    if (kind === 'hot_tap') return Ci(x, y, r, { fill: SYS.hot });
    if (kind === 'water_main') return R(x - 1.6, y - 1.6, 3.2, 3.2, { fill: SYS.cold, stroke: INK }) + T(x, y + 0.85, '阀', { size: 2.2, anchor: 'middle', color: W, bold: 1 });
    if (kind === 'water_heater') return R(x - 2.2, y - 1.6, 4.4, 3.2, { fill: W, stroke: SYS.hot, sw: 0.4 }) + T(x, y + 0.8, '热', { size: 2.2, anchor: 'middle', color: SYS.hot, bold: 1 });
    if (kind === 'manifold') return R(x - 4.6, y - 1.3, 9.2, 2.6, { fill: SYS.heating, stroke: INK }) + T(x, y + 0.75, '分集水器', { size: 2, anchor: 'middle', color: W, bold: 1 });
    return Ci(x, y, r, { fill: col });
  }
  function drawPoint(P, V, p, col, r) {
    var q = P.house.rooms.find(function (z) { return z.id === p.roomId; }), x = V.X(p.position[0]), y = V.Y(p.position[1]), ix = 0, iy = 0, wall = (p.mount || (p.kind === 'light' ? 'ceiling' : 'wall')) === 'wall';
    if (wall && q) { var f = MepRouter.wallFrame(p, q); ix = f.inward[0]; iy = -f.inward[1]; }
    var d = /panel|weak_box|manifold|water_/.test(p.kind) ? 2 : 1.7;
    if (wall) V.over.push(Ln(x, y, x + ix * d, y + iy * d, { stroke: col, sw: 0.25 }));
    x += ix * d; y += iy * d; V.syms = V.syms || [];
    if (wall) for (var g = 0; g < 4 && V.syms.some(function (e) { return Math.abs(e[0] - x) < (e[2] + (d > 1.8 ? 2.6 : 1.7)) * 0.8 && Math.abs(e[1] - y) < 2.7; }); g++) { V.over.push(Ln(x, y, x + ix * 1.5, y + iy * 1.5, { stroke: col, sw: 0.2 })); x += ix * 1.5; y += iy * 1.5; }
    V.syms.push([x, y, d > 1.8 ? 2.6 : 1.7]);
    V.over.push(sym(p.kind, x, y, col, r)); V.lab.block(x - 2, y - 2, 4, 4, 120);
    if (p.kind === 'manifold') V.lab.block(x - 4.6, y - 1.5, 9.2, 3, 120);
    return [x, y, ix, iy];
  }
  function bigFirst(a, b) { var r = /panel|weak_box|manifold|water_/; return (r.test(b.kind) ? 1 : 0) - (r.test(a.kind) ? 1 : 0); }
  function drawSeg(V, s, col, sw, o) {
    o = o || {}; if (s.role === 'riser') return; var g = s.geometry;
    if (g) {
      V.out.push('<path d="M ' + n2(V.X(s.from[0])) + ' ' + n2(V.Y(s.from[1])) + ' A ' + n2(g.radiusMm / V.s) + ' ' + n2(g.radiusMm / V.s) + ' 0 ' + (Math.abs(g.sweepRad) > Math.PI ? 1 : 0) + ' ' + (g.sweepRad >= 0 ? 0 : 1) + ' ' + n2(V.X(s.to[0])) + ' ' + n2(V.Y(s.to[1])) + '" fill="none" stroke="' + col + '" stroke-width="' + sw + '"' + (o.op ? ' opacity="' + o.op + '"' : '') + '/>');
      return;
    }
    if (Math.hypot(s.from[0] - s.to[0], s.from[1] - s.to[1]) < 1) return;
    var a = [V.X(s.from[0]), V.Y(s.from[1]), V.X(s.to[0]), V.Y(s.to[1])];
    V.out.push(Ln(a[0], a[1], a[2], a[3], { stroke: col, sw: sw, cap: o.dash ? '' : 'round', dash: o.dash, op: o.op }));
    if (!o.nolab) V.lab.line(a[0], a[1], a[2], a[3]);
  }
  function longest(segs) { return segs.filter(function (s) { return s.role === 'run' && !s.geometry; }).sort(function (a, b) { return b.length - a.length; })[0]; }
  function finish(V) { return V.out.join('') + V.over.join(''); }
  function notes(x, y, w, title, list, o) {
    o = o || {}; var sz = o.size || 2.8, lh = sz * 1.48, out = [T(x, y, title, { size: o.head || 3.4, bold: 1 })]; y += (o.head || 3.4) + 2.2;
    list.forEach(function (s, i) { var p = para(x + sz * 1.6, y, s, w - sz * 1.6, { size: sz, lh: lh }); out.push(T(x, y, (i + 1) + '.', { size: sz, bold: 1 }), p.svg); y += p.h + 1; });
    return { svg: out.join(''), y: y };
  }
  var MAIN = { x: 10, y: 9, w: 290, h: 266 }, SX = 304, SW = 104;

  /* =========================================================== 施工图 */
  function wIndex(P, meta, list) {
    var o = [], L = P.L, x = 14, y = 19, craft = (P.plan.craft || {}).mode, heat = P.plan.heatingLoops.length > 0;
    o.push(T(x, y, '图纸目录', { size: 4, bold: 1 }));
    var t = table(x, y + 3, [{ t: '图号', w: 22, b: 1 }, { t: '图名', w: 64 }], list.filter(function (s) { return s.set === 'work'; }).map(function (s) { return [s.code, s.title]; }), { size: 2.9, maxY: 130 }), y2 = t.y + 10;
    o.push(t.svg, T(x, y2, '图例', { size: 4, bold: 1 })); y2 += 7;
    [['socket', '#c62828', '五孔插座'], ['ac_socket', '#c62828', '16A空调插座'], ['switch', '#1565c0', '开关'], ['light', '#1565c0', '灯'], ['panel', '', '强电箱'], ['weak_box', '', '弱电箱'], ['weak_outlet', SYS.weak, '网口'], ['mixed_tap', '', '冷热水口，左热右冷'], ['cold_tap', '', '冷水口'], ['water_main', '', '入户总阀'], ['water_heater', '', '热水器'], ['manifold', '', '地暖分集水器']].forEach(function (q, i) {
      var cx = x + 5 + (i % 2) * 44, cy = y2 + Math.floor(i / 2) * 7.4; o.push(sym(q[0], cx, cy, q[1] || INK, 1.6), T(cx + 6.4, cy + 1, q[2], { size: 2.7 }));
    });
    y2 += 48;
    o.push(R(x, y2, 7, 3, { fill: '#59626e' }), T(x + 10, y2 + 2.4, '已标明的承重墙：不准开横槽、不准打断', { size: 2.7 }), R(x, y2 + 6, 7, 3, { fill: '#c6ccd4' }), T(x + 10, y2 + 8.4, '没标明的墙：先对原始结构图，再开槽', { size: 2.7 }));

    /* 地面剖面 */
    var sx = 112, bu = L.buildUp || {}, H = L.floorBuildUpMm || 100, k = 62 / Math.max(H, 90), W = 78, y0 = 26, yy = y0;
    o.push(T(sx, 19, '地面从上到下', { size: 4, bold: 1 }));
    var layers = [['地砖和粘结层', bu.finishMm || 20, '#d9c9b3']].concat(heat ? [['豆石混凝土填充层', bu.fillMm || 50, '#e4e6e8'], ['保温板', bu.insulationMm || 20, '#f7e3ec']] : [['砂浆找平', 20, '#e4e6e8']]);
    layers.push([craft === 'all-floor' ? '电管层和水管层' : craft === 'all-ceiling' ? '找平层' : '电管层', H - layers.reduce(function (s, q) { return s + q[1]; }, 0), '#f2ead9']);
    layers = layers.filter(function (q) { return q[1] > 0.5; });
    layers.forEach(function (q) { var h = q[1] * k; o.push(R(sx, yy, W, h, { fill: q[2], stroke: LINE }), T(sx + W + 3, yy + h / 2 + 1, q[0] + ' ' + Math.round(q[1]), { size: 2.8 })); yy += h; });
    o.push(R(sx, yy, W, 7, { fill: '#8f98a3' }), T(sx + W + 3, yy + 4.6, '结构楼板，不准凿', { size: 2.8 }));
    function dep(z) { return y0 - z * k; }
    if (heat) for (var i = 0; i < 4; i++) o.push(Ci(sx + 11 + i * 18, dep(L.heating), 10 * k, { fill: '#fff', stroke: SYS.heating, sw: 0.7 }));
    if (craft !== 'all-ceiling') {
      o.push(Ln(sx + 2, dep(L.floorElecEW), sx + W - 2, dep(L.floorElecEW), { stroke: '#dba377', sw: 20 * k }));
      [20, 40, 60].forEach(function (d) { o.push(Ci(sx + d, dep(L.floorElecNS), 10 * k, { fill: '#fff', stroke: SYS.power, sw: 0.6 })); });
    }
    if (craft === 'all-floor') o.push(Ci(sx + 28, dep(L.hotFloor), 12.5 * k, { fill: '#fff', stroke: SYS.hot, sw: 0.7 }), Ci(sx + 52, dep(L.coldFloor), 16 * k, { fill: '#fff', stroke: SYS.cold, sw: 0.7 }));
    var pf = para(sx, yy + 13, '合计约 ' + H + 'mm。' + (craft === 'all-ceiling' ? '电管、水管都走顶。' : '东西向电管在上，南北向电管在下，交叉处自然错开，不压扁、不用过桥。'), 122, { size: 2.7 }); o.push(pf.svg);

    /* 吊顶剖面 */
    var cy = yy + 27, ck = 0.2, ce = L.waterCeilingDropMm || L.elecCeilingDropMm || 60, cz0 = (P.house.meta && P.house.meta.ceilingHeight) || 2800;
    o.push(T(sx, cy, '吊顶里从上到下', { size: 4, bold: 1 })); cy += 5;
    o.push(R(sx, cy, W, 6, { fill: '#8f98a3' }), T(sx + W + 3, cy + 4, '楼板底 标高 ' + cz0, { size: 2.8 })); cy += 6;
    o.push(R(sx, cy, W, ce * ck, { fill: '#f7f9fb', stroke: LINE }));
    function cz(z) { return cy + (cz0 - z) * ck; }
    o.push(Ln(sx + 2, cz(L.ceilElecEW), sx + W - 2, cz(L.ceilElecEW), { stroke: '#dba377', sw: 20 * ck }));
    [18, 60].forEach(function (d) { o.push(Ci(sx + d, cz(L.ceilElecNS), 10 * ck, { fill: '#fff', stroke: SYS.power, sw: 0.5 })); });
    o.push(T(sx + W + 3, cz(L.ceilElecNS) + 1.4, '电管 ' + Math.round(L.ceilElecNS) + ' / ' + Math.round(L.ceilElecEW), { size: 2.8, color: SYS.power }));
    if (L.waterCeilingDropMm) o.push(Ci(sx + 28, cz(L.hotCeil), 12.5 * ck, { fill: '#fff', stroke: SYS.hot, sw: 0.8 }), T(sx + W + 3, cz(L.hotCeil) + 1, '热水管中心 ' + Math.round(L.hotCeil), { size: 2.8, color: SYS.hot }), Ci(sx + 50, cz(L.coldCeil), 16 * ck, { fill: '#fff', stroke: SYS.cold, sw: 0.8 }), T(sx + W + 3, cz(L.coldCeil) + 1, '冷水管中心 ' + Math.round(L.coldCeil), { size: 2.8, color: SYS.cold }));
    cy += ce * ck;
    o.push(R(sx, cy, W, 2, { fill: '#cfd6de' }), T(sx + W + 3, cy + 2.6, '吊顶板，内净高至少 ' + ce, { size: 2.8 }), T(sx, cy + 9, '电在上，水在下。热水在上，冷水在下。', { size: 2.7 }));

    /* 说明 */
    var f = P.check, E = f.electrical, nx = 246, nw = 160, n = notes(nx, 19, nw, '开工前先核对', ['先复尺。图上尺寸按录入户型算，墙长差超过 20mm 的房间先改图再放线。', '对照原始结构图，把承重墙、梁、柱、燃气管、烟道标出来。有冲突先停工问设计。', '拉水平线实测：地面厚度不足 ' + H + 'mm' + (L.waterCeilingDropMm ? '、吊顶内净高不足 ' + L.waterCeilingDropMm + 'mm' : '') + ' 的地方先解决。', '用压力表测入户水压。本图按 ' + f.water.inletMPa + 'MPa 计算，低于这个数要重算。', '总开关 2P ' + E.mainA + 'A、入户线 BV ' + E.mainWire + 'mm²，先跟物业确认电表容量。'], { size: 3.2, head: 4 });
    o.push(n.svg);
    n = notes(nx, n.y + 4, nw, '电', ['墙上只开竖槽，底盒到地面或顶面走直线。', '所有插座回路带 30mA 漏保，卫生间灯所在的照明回路也带。', '管内电线占比不超过 40%。管内不准有接头，接头只能在底盒里。', '火线红、零线蓝、地线黄绿、灯控线白，全屋统一。', '网线单独穿管，和电管平行时隔开 300mm；做不到的地方包铝箔。', '带淋浴的卫生间装等电位端子箱（LEB），用 BVR 4mm² 连金属管件和插座地线。'], { size: 3.2, head: 4 }); o.push(n.svg);
    n = notes(nx, n.y + 4, nw, '水', ['面向墙左热右冷，中心距 ' + ((P.rules.water || {}).mixerPortSpacingMm || 150) + 'mm，两口一样高。', '冷热水都用热水级 PPR（S3.2），热熔连接。', '打压不低于 0.6MPa，稳 1 小时压降不超过 0.05MPa；再降到工作压力 1.15 倍稳 2 小时，压降不超过 0.03MPa。'], { size: 3.2, head: 4 }); o.push(n.svg);
    if (heat) { n = notes(nx, n.y + 4, nw, '地暖', ['每一路一根整管，地下不准有接头。破了整根换。', '弯曲半径不小于 160mm。直管每 0.5–0.7m、弯处每 0.2–0.3m 一个卡钉。', '穿墙加硬套管，分集水器下方管子密的地方加柔性套管。', '回填前打压不低于 0.6MPa，稳 1 小时压降不超过 0.05MPa，浇筑时保持带压。'], { size: 3.2, head: 4 }); o.push(n.svg); }
    o.push(T(nx, 264.4, '依据：GB 55038-2025、GB 50054-2011、GB 51348-2019、GB 50096-2011、GB 50015-2019、', { size: 2.3, color: SUB }), T(nx, 268, 'GB 50242-2002、GB 50303-2015、GB 50311-2016、JGJ 142-2012', { size: 2.3, color: SUB }));
    return page(P, meta, o.join(''));
  }

  function elecSheet(P, meta, types, title, notesList) {
    var V = planBase(P, MAIN), cs = P.panel.circuits.filter(function (c) { return types.indexOf(c.type) >= 0; }), ids = {}, pts = P.house.points, dr = {}, many = 0;
    cs.forEach(function (c) { ids[c.circuitId] = 1; });
    P.plan.segments.forEach(function (s) { if (s.system === 'power' && ids[s.circuit]) drawSeg(V, s, P.color[s.circuit], 0.42, { dash: s.surface === 'ceiling' ? '2 0.9' : '' }); });
    pts.forEach(function (p) { if (p.kind === 'panel') dr[p.id] = drawPoint(P, V, p, INK); });
    cs.forEach(function (c) { c.pointIds.forEach(function (id) { var p = pts.find(function (q) { return q.id === id; }); if (p && !dr[id]) dr[id] = drawPoint(P, V, p, P.color[c.circuitId]); }); });
    cs.forEach(function (c) {
      var s = longest(P.plan.segments.filter(function (q) { return q.circuit === c.circuitId; })); if (!s) return;
      tag(V, V.X((s.from[0] + s.to[0]) / 2), V.Y((s.from[1] + s.to[1]) / 2), c.code, { fill: P.color[c.circuitId], text: '#fff', size: 2.5, bold: 1, radii: [0, 1.5, 2.5, 4, 6, 9, 13], gap: 1.8, lead: P.color[c.circuitId] });
    });
    cs.forEach(function (c) { c.pointIds.forEach(function (id) {
      var d = dr[id], q = P.rows[id], p = pts.find(function (z) { return z.id === id; }); if (!d || !q || !p) return;
      tag(V, d[0], d[1], p.kind === 'light' ? [q.code] : [q.code, 'h' + q.heightMm], { size: 2.15, color: P.color[c.circuitId], dir: [d[2], d[3]], bold: 1, gap: 3.2 });
    }); });
    roomNames(P, V);
    P.plan.circuits.forEach(function (c) { if (ids[c.id]) (c.legs || []).forEach(function (l) {
      if (l.bends <= 4 || l.polyline.length < 3) return; many++; var m = l.polyline[Math.floor(l.polyline.length / 2)];
      V.over.push('<path d="M ' + n2(V.X(m[0])) + ' ' + n2(V.Y(m[1]) - 1.5) + ' l 1.4 2.5 l -2.8 0 Z" fill="#fff" stroke="#b3261e" stroke-width="0.35"/>');
    }); });
    var t = table(SX, 19, [{ t: '回路', w: 15, b: 1 }, { t: '名称', w: 36 }, { t: '线 / 管', w: 26 }, { t: '管长m', w: 15, a: 'r' }, { t: '点位', w: 12, a: 'r' }], cs.map(function (c) { return [{ t: c.code, sw: P.color[c.circuitId] }, c.name, '3×' + c.wireSpec.replace('BV-', '') + ' Φ' + c.conduitSpec.slice(4), c.conduitM.toFixed(1), c.pointCount]; }), { size: 2.6, maxY: 200 });
    var nl = notesList.slice(); if (many) nl.push('红三角：这一段转弯超过 4 个。用大弧弯，边敷管边带线。本图 ' + many + ' 处。');
    return page(P, meta, finish(V) + T(SX, 16, title, { size: 3.8, bold: 1 }) + t.svg + notes(SX, t.y + 8, SW, '做法', nl).svg, V.s);
  }

  function weakSheet(P, meta) {
    var V = planBase(P, MAIN), dr = {}, rows = [], c = P.plan.circuits.find(function (q) { return q.id === 'weak'; }), up = (P.rules.routing || {}).weak === 'ceiling' || (P.plan.craft || {}).mode === 'all-ceiling';
    P.plan.segments.forEach(function (s) { if (s.system === 'power' && (s.surface === 'ceiling') === up) drawSeg(V, s, '#d9a27a', 0.18, { nolab: 1 }); });
    P.plan.segments.forEach(function (s) { if (s.system === 'weak') drawSeg(V, s, SYS.weak, 0.55, { dash: s.surface === 'ceiling' ? '2 0.9' : '' }); });
    P.house.points.forEach(function (p) { if (/weak/.test(p.kind) || p.kind === 'panel') dr[p.id] = drawPoint(P, V, p, SYS.weak); });
    P.house.points.forEach(function (p) {
      if (!/weak/.test(p.kind)) return; var q = P.rows[p.id], d = dr[p.id], l = c && c.legs.find(function (z) { return z.to === p.id; });
      tag(V, d[0], d[1], [p.kind === 'weak_box' ? q.code : q.code + ' ' + q.kindName, '左' + q.leftDistMm + ' 高' + q.heightMm], { size: 2.5, color: SYS.weak, bold: 1, dir: [d[2], d[3]] });
      if (l) rows.push([q.code, q.roomName + ' ' + q.kindName, 'CAT6 Φ' + l.conduit.slice(4), (l.length / 1000).toFixed(1)]);
    });
    roomNames(P, V);
    var t = table(SX, 19, [{ t: '编号', w: 16, b: 1 }, { t: '位置', w: 46 }, { t: '线 / 管', w: 26 }, { t: '管长m', w: 16, a: 'r' }], rows, { size: 2.6 });
    return page(P, meta, finish(V) + T(SX, 16, '网线：每个口一根直达弱电箱', { size: 3.8, bold: 1 }) + t.svg + notes(SX, t.y + 8, SW, '做法', ['浅橙色细线是电管，网线管从旁边走，平行时隔开 300mm。', '和电管交叉 ' + P.check.crossings + ' 处，都是垂直交叉，交叉处包一段铝箔。', '网线中间不准接头，两头各留 300mm 以上。', '弱电箱旁必须有插座，光猫和路由器要用。', '穿完线逐根测通断，再封墙。']).svg, V.s);
  }

  function waterSheet(P, meta) {
    var V = planBase(P, MAIN), wd = { 'PPR-20': 0.5, 'PPR-25': 0.75, 'PPR-32': 1.05, 'PPR-40': 1.3 }, dr = {}, L = P.L, by = {};
    ['cold', 'hot'].forEach(function (k) { P.plan.segments.forEach(function (s) { if (s.system === k) drawSeg(V, s, SYS[k], wd[s.spec] || 0.6, { op: 0.9 }); }); });
    P.plan.fittings.forEach(function (f) { if (f.type === 'tee') V.over.push(Ci(V.X(f.position[0]), V.Y(f.position[1]), 0.75, { fill: SYS[f.system] })); });
    P.house.points.forEach(function (p) { if (/tap|water_/.test(p.kind)) dr[p.id] = drawPoint(P, V, p, SYS.cold); });
    P.plan.segments.forEach(function (s) {
      if (s.system !== 'cold' && s.system !== 'hot') return; by[s.spec] = by[s.spec] || { cold: 0, hot: 0 }; by[s.spec][s.system] += s.length / 1000;
      if (s.role === 'run' && s.length > 900) tag(V, V.X((s.from[0] + s.to[0]) / 2), V.Y((s.from[1] + s.to[1]) / 2), 'De' + s.spec.slice(4), { size: 2.3, color: SYS[s.system], gap: 2.4, radii: [1.6, 2.6, 4, 6] });
    });
    P.house.points.forEach(function (p) { var d = dr[p.id], q = P.rows[p.id]; if (d) tag(V, d[0], d[1], [q.code + (q.code === q.kindName ? '' : ' ' + q.kindName), '左' + q.leftDistMm + ' 高' + q.heightMm], { size: 2.4, color: INK, bold: 1, dir: [d[2], d[3]] }); });
    roomNames(P, V);
    var o = [finish(V), T(SX, 16, '给水管', { size: 3.8, bold: 1 })], t = table(SX, 19, [{ t: '管径', w: 26, b: 1 }, { t: '冷水m', w: 26, a: 'r' }, { t: '热水m', w: 26, a: 'r' }, { t: '合计m', w: 26, a: 'r' }], Object.keys(by).sort().map(function (k) { return ['De' + k.slice(4), by[k].cold.toFixed(1), by[k].hot.toFixed(1), (by[k].cold + by[k].hot).toFixed(1)]; }), { size: 2.7 });
    o.push(t.svg, T(SX, t.y + 9, '水压最紧张的几个点（MPa）', { size: 3.2, bold: 1 }));
    t = table(SX, t.y + 12, [{ t: '用水点', w: 44 }, { t: '冷/热', w: 16, a: 'c' }, { t: '剩余', w: 22, a: 'r' }, { t: '需要', w: 22, a: 'r' }], P.check.water.points.slice(0, 6).map(function (q) { return [q.name, q.side, q.residualMPa.toFixed(2), q.needMPa.toFixed(2)]; }), { size: 2.6 });
    var fl = (P.plan.craft || {}).mode === 'all-floor';
    var pn = P.house.points.find(function (p) { return p.kind === 'panel'; }), over = pn && !fl && P.plan.segments.some(function (s) { if (!/cold|hot/.test(s.system) || s.surface !== 'ceiling') return false; var x = Math.max(Math.min(s.from[0], s.to[0]), Math.min(Math.max(s.from[0], s.to[0]), pn.position[0])), y = Math.max(Math.min(s.from[1], s.to[1]), Math.min(Math.max(s.from[1], s.to[1]), pn.position[1])); return Math.hypot(x - pn.position[0], y - pn.position[1]) < 350; });
    o.push(t.svg, notes(SX, t.y + 8, SW, '做法', (over ? ['有水管从强电箱上方的吊顶里经过。这一段用整根管，箱子左右各 500mm 内不留接头，外面加套管。'] : []).concat([fl ? '水平管走地。热水管中心在完成面下 ' + Math.round(-L.hotFloor) + 'mm，冷水管 ' + Math.round(-L.coldFloor) + 'mm。' : '水平管走顶。热水管中心标高 ' + Math.round(L.hotCeil) + '，冷水管 ' + Math.round(L.coldCeil) + '。', '管卡间距：冷水 De20 不超过 600、De25 700、De32 800；热水 De20 300、De25 350、De32 400。', '圆点是三通。线越粗管越大，变径处用大小头。', '热水管包保温套，经过卧室上方的水管包隔音棉。', '出水口用连体内丝弯，装好用水平尺校平。', '入户水压按 ' + P.check.water.inletMPa + 'MPa 假设，实测后重算。'])).svg);
    return page(P, meta, o.join(''), V.s);
  }

  function heatSheet(P, meta, home) {
    var V = planBase(P, MAIN, { dims: !home }), cols = {}, loops = P.plan.heatingLoops, bb = {}, H = P.check.heating;
    loops.forEach(function (l, i) { cols[l.id] = CIRC[i % CIRC.length]; });
    P.plan.segments.forEach(function (s) {
      if (s.system !== 'heating') return; drawSeg(V, s, cols[s.circuit], home ? 0.7 : 0.4, { nolab: 1, op: home ? 0.55 : 1 });
      if (s.role === 'coil') { var q = bb[s.circuit] = bb[s.circuit] || [1e9, -1e9, 1e9, -1e9]; q[0] = Math.min(q[0], s.from[0]); q[1] = Math.max(q[1], s.from[0]); q[2] = Math.min(q[2], s.from[1]); q[3] = Math.max(q[3], s.from[1]); }
    });
    P.house.points.forEach(function (p) { if (p.kind !== 'manifold') return; var d = drawPoint(P, V, p, SYS.heating), q = P.rows[p.id]; if (!home) tag(V, d[0], d[1], [q.code, '左' + q.leftDistMm + ' 高' + q.heightMm], { size: 2.5, bold: 1, dir: [d[2], d[3]], radii: [6, 8, 11, 15] }); });
    loops.forEach(function (l) { var q = bb[l.id]; if (q) tag(V, V.X((q[0] + q[1]) / 2), V.Y((q[2] + q[3]) / 2), home ? ['第' + P.loopNo[l.id] + '路', l.roomName] : ['第' + P.loopNo[l.id] + '路 ' + (l.length / 1000).toFixed(1) + 'm'], { fill: '#fff', stroke: cols[l.id], text: cols[l.id], size: home ? 3.6 : 3, bold: 1, radii: [0, 3, 6, 10], gap: 99 }); });
    if (home) {
      P.house.rooms.forEach(function (r) { if (r.heating) return; var q = polyBox(r.polygon); tag(V, V.X((q.x0 + q.x1) / 2), V.Y((q.y0 + q.y1) / 2), [r.name, '不铺地暖'], { size: 3, color: SUB, fill: '#fff', stroke: '#fff', radii: [0, 4, 8], gap: 99 }); });
      var th = table(SX, 21, [{ t: '第几路', w: 22, b: 1 }, { t: '管哪里', w: 54 }, { t: '面积', w: 28, a: 'r' }], loops.map(function (l) { return [{ t: P.loopNo[l.id], sw: cols[l.id] }, l.roomName, l.areaM2.toFixed(1) + '㎡']; }), { size: 3.4, minH: 7 });
      return page(P, meta, finish(V) + T(SX, 17, '每一路管哪里', { size: 4.6, bold: 1 }) + th.svg + notes(SX, th.y + 11, SW, '住进来以后', ['有彩色管子的地面不能打孔。门吸、浴室隔断用粘的，不用膨胀螺丝。', '管子离地砖面只有约 ' + (Math.round(-P.L.heating) - 10) + 'mm，很浅。', '哪个房间太热或太冷，就在分集水器上拧对应那一路。', '每年第一次开地暖要慢慢升温，每天升几度。', '落地柜子下面没铺管，挪柜子前先看这张图。'], { size: 3.4, head: 4.6 }).svg, V.s);
    }
    var o = [finish(V), T(SX, 16, '地暖环路', { size: 3.8, bold: 1 })], y = 19;
    P.panel.manifolds.forEach(function (m) {
      var t = table(SX, y, [{ t: '路', w: 15, b: 1 }, { t: '房间', w: 33 }, { t: '总长m', w: 18, a: 'r' }, { t: '流量L/h', w: 21, a: 'r' }, { t: '开度', w: 17, a: 'r' }], [{ section: m.location.replace(/ \(.*/, '') + '分集水器 ' + m.branchCount + '路', right: '合计 ' + (H.manifolds[m.manifoldId] || {}).flowLh + ' L/h' }].concat(m.loops.map(function (l) { return [{ t: P.loopNo[l.id], sw: cols[l.id] }, l.roomName, (loops.find(function (z) { return z.id === l.id; }).length / 1000).toFixed(1), l.flowLh, l.valveOpeningPct + '%']; })), { size: 2.7 });
      o.push(t.svg); y = t.y + 4;
    });
    o.push(notes(SX, y + 6, SW, '做法', ['管间距 ' + ((P.rules.heating || {}).spacingMm || 200) + 'mm，误差不超过 10mm。离墙约 100mm。', '引管两根一对平行走，间距 100mm，任何两根都不交叉。', '总长已含分集水器端头各 0.5m。实际用管和图差超过 8% 要停下来查。', '流量按管内流速不低于 0.25m/s 定。开度是初调值，通水后看流量计调。', '管子中心在完成面下 ' + Math.round(-P.L.heating) + 'mm。铺完拍照，再回填。']).svg);
    return page(P, meta, o.join(''), V.s);
  }

  function pointsPlan(P, meta) {
    var V = planBase(P, MAIN, { movable: 1 }), dr = {}, t = P.pos.totals;
    function col(p) { return /tap|water/.test(p.kind) ? SYS.cold : /weak/.test(p.kind) ? SYS.weak : p.kind === 'manifold' ? SYS.heating : p.kind === 'switch' || p.kind === 'light' ? '#1565c0' : '#b3261e'; }
    P.house.points.slice().sort(bigFirst).forEach(function (p) { dr[p.id] = drawPoint(P, V, p, col(p), 1.3); });
    P.house.points.slice().sort(function (a, b) { return a.position[0] - b.position[0]; }).forEach(function (p) { var d = dr[p.id], q = P.rows[p.id]; if (q) tag(V, d[0], d[1], q.code, { size: 2.3, color: col(p), bold: 1, dir: [d[2], d[3]], gap: 2.8 }); });
    roomNames(P, V, { area: 1 });
    var tb = table(SX, 19, [{ t: '类型', w: 70 }, { t: '数量', w: 34, a: 'r' }], [['五孔插座', t.socket5Count], ['16A空调插座', t.socket16Count], ['开关（双控 ' + t.dualSwitchCount + ' 个）', t.switchCount], ['灯', t.lightCount], ['网口', t.rj45Count], ['86型底盒合计', t.box86Count], ['冷热水口', t.mixedTapCount], ['单冷水口', t.singleTapCount]], { size: 2.9 });
    return page(P, meta, finish(V) + T(SX, 16, '全屋点位', { size: 3.8, bold: 1 }) + tb.svg + notes(SX, tb.y + 8, SW, '怎么用', ['按图上编号，到“点位尺寸表”查左右墙角距离和高度。', '站在房间里面对那面墙。距左角从左边墙角量，距右角用来复核。', '两个距离加起来必须等于墙长，对不上先复尺。', '距离量到底盒或水口中心。强弱电箱、分集水器的高度量到箱底。', '灯的位置量到西墙和南墙。']).svg, V.s);
  }
  function pointPages(P) {
    if (P._pp) return P._pp;
    var rows = [], pages = [], cols = [{ t: '编号', w: 17, b: 1, lines: 1 }, { t: '用途', w: 47 }, { t: '墙', w: 12, lines: 1 }, { t: '距左角', w: 18, a: 'r', b: 1, lines: 1 }, { t: '距右角', w: 18, a: 'r', lines: 1 }, { t: '离地高', w: 15, a: 'r', b: 1, lines: 1 }, { t: '回路', w: 12, a: 'c', lines: 1 }, { t: '底盒 / 接口', w: 48 }, { t: '✓', w: 9, a: 'c', box: 1 }];
    P.pos.rooms.forEach(function (r) {
      if (!r.rows.length) return; rows.push({ section: r.roomName + '  净尺寸 ' + r.sizeText });
      r.rows.forEach(function (q) { var c = q.wallName === '顶面'; rows.push([q.code, q.kindName, q.wallName, c ? '西 ' + q.leftDistMm : q.leftDistMm, c ? '南 ' + q.rightDistMm : q.rightDistMm, c ? '顶' : q.heightMm, /^C\d/.test(q.circuitCode) ? q.circuitCode : '—', q.boxSpec.replace(/ ?[(（].*?[)）]/, '').replace('×1', ''), '']); });
    });
    while (rows.length && pages.length < 12) { var a = table(12, 13, cols, rows, { size: 2.6, maxY: 272 }), b = a.rest.length ? table(212, 13, cols, a.rest, { size: 2.6, maxY: 272 }) : { svg: '', rest: [] }; pages.push(a.svg + b.svg); rows = b.rest; }
    return (P._pp = pages);
  }

  function systemSheet(P, meta) {
    var o = [], cs = P.panel.circuits, E = P.check.electrical, x = 78, y = 38, rh = Math.min(10, 212 / Math.max(1, cs.length)), pn = P.house.points.find(function (p) { return p.kind === 'panel'; }) || {};
    o.push(T(14, 19, P.panel.recommendedBox + '，箱底离地 ' + (pn.height || (P.rules.heights || {}).panel || 1800) + 'mm', { size: 3.8, bold: 1 }));
    o.push(Ln(14, y + 6, 32, y + 6, { sw: 0.6 }), T(14, y + 4, '入户线', { size: 2.7 }), T(14, y + 10.5, '3×BV' + E.mainWire, { size: 2.7 }), R(32, y + 1, 26, 10, { stroke: INK, sw: 0.4, fill: '#fdf3e7' }), T(45, y + 5, '总开关 2P', { size: 2.7, anchor: 'middle', bold: 1 }), T(45, y + 9.4, E.mainA + 'A', { size: 3.2, anchor: 'middle', bold: 1 }), Ln(58, y + 6, x, y + 6, { sw: 0.6 }), T(32, y + 16, '同时断开火线和零线', { size: 2.6, color: SUB }), T(32, y + 20, '带过欠压保护', { size: 2.6, color: SUB }), Ln(x, y - 2, x, y + cs.length * rh, { sw: 0.9 }));
    ['总用电估算', '各路相加 ' + E.totalKw + 'kW', '同时系数 ' + E.kx, '计算负荷 ' + E.demandKw + 'kW', '计算电流 ' + E.demandA + 'A'].forEach(function (s, i) { o.push(T(14, y + 34 + i * 5.4, s, { size: i ? 2.8 : 3.2, bold: !i })); });
    o.push(Ln(14, y + 68, 14, y + 84, { stroke: '#2e7d32', sw: 0.9 }), T(17, y + 71, '地线排 PE', { size: 2.8, bold: 1 }), T(17, y + 76.4, '每路地线单独压接', { size: 2.6, color: SUB }), T(17, y + 81.4, '各漏保的零线不混接', { size: 2.6, color: SUB }));
    [[6, '编号'], [21, '空开'], [82, '电线与管'], [140, '用途']].forEach(function (h) { o.push(T(x + h[0], y - 5, h[1], { size: 2.7, bold: 1, color: SUB })); });
    [[220, '点位'], [236, '管长m'], [255, '最远m'], [274, '电流A'], [293, '载流A'], [312, '压降%']].forEach(function (h) { o.push(T(x + h[0], y - 5, h[1], { size: 2.7, bold: 1, color: SUB, anchor: 'end' })); });
    cs.forEach(function (c, i) {
      var yy = y + i * rh + rh / 2, k = P.color[c.circuitId], q = c.calc || {};
      if (i % 2 === 0) o.push(R(x + 1, yy - rh / 2, 318, rh, { fill: '#f7f9fb' }));
      o.push(Ln(x, yy, x + 5, yy, { stroke: k, sw: 0.5 }), T(x + 6, yy + 1, c.code, { size: 3, bold: 1, color: k }), Ln(x + 15, yy, x + 19, yy, { stroke: k, sw: 0.5 }), T(x + 21, yy + 1, c.breaker, { size: 2.8 }), T(x + 82, yy + 1, 'BV 3×' + c.wireSpec.replace('BV-', '') + ' 穿Φ' + c.conduitSpec.slice(4) + (c.plane === 'ceil' ? ' 走顶' : ' 走地'), { size: 2.8 }), T(x + 140, yy + 1, wrap(c.name, 2.8, 66, 1)[0], { size: 2.8 }));
      [c.pointCount, c.conduitM.toFixed(1), q.farthestM, q.Ib, q.Iz, q.dropPct].forEach(function (v, j) { o.push(T(x + [220, 236, 255, 274, 293, 312][j], yy + 1, v == null ? '—' : v, { size: 2.8, anchor: 'end' })); });
    });
    o.push(T(x + 6, y + cs.length * rh + 7, '电流按常见电器估算。载流量按穿管并计 35℃ 折减。照明压降控制在 3%，其他 5%。空开选 C 型，漏保动作电流 30mA。', { size: 2.7, color: SUB }));
    return page(P, meta, o.join(''));
  }

  function materialPages(P) {
    if (P._mp) return P._mp;
    var pr = P.budget.procurement, rows = [], cut = [], cr = [], cols = [{ t: '材料', w: 62, b: 1 }, { t: '规格', w: 23, lines: 1 }, { t: '图上用量', w: 24, a: 'r', lines: 1 }, { t: '损耗', w: 15, a: 'r', lines: 1 }, { t: '应买', w: 24, a: 'r', lines: 1 }, { t: '去店里买', w: 46, b: 1, pl: 4 }];
    var right = [];
    pr.groups.forEach(function (g) { if (g.id === 'labor') return; var into = g.id === 'wire' || g.id === 'elec' ? rows : right; into.push({ section: g.title }); g.items.forEach(function (r) { into.push([r.name, r.spec, q1(r.need) + ' ' + r.unit, r.wastePct ? r.wastePct + '%' : '—', q1(r.shouldBuy) + ' ' + r.unit, r.packText]); }); });
    var a = table(12, 13, cols, rows, { size: 2.7, maxY: 272 }), b = table(212, 13, cols, a.rest.concat(right), { size: 2.7, maxY: 272 });
    if (b.rest.length) { a = table(12, 13, cols, rows, { size: 2.3, maxY: 273 }); b = table(212, 13, cols, a.rest.concat(right), { size: 2.3, maxY: 273 }); }
    if (b.rest.length) throw new Error('采购单放不下：还剩 ' + b.rest.length + ' 行');
    pr.rows.filter(function (r) { return /^PPR/.test(r.key); }).forEach(function (r) {
      cr.push({ section: r.spec + '，4 米一根，买 ' + r.packs + ' 根' });
      r.cuts.forEach(function (c, i) { var real = c.filter(function (v) { return v > 60; }), tiny = c.length - real.length; cr.push(['第 ' + (i + 1) + ' 根', (real.join(' + ') || '备料') + (tiny ? '，另 ' + tiny + ' 处短接' : ''), Math.max(0, Math.round(r.packSize * 1000 - c.reduce(function (s, v) { return s + v; }, 0) - 5 * c.length))]); });
    });
    var t = table(12, 22, [{ t: '管子', w: 20, b: 1 }, { t: '依次锯（mm）', w: 146, lines: 3 }, { t: '剩', w: 22, a: 'r' }], cr, { size: 2.8, maxY: 272 }), y = 22;
    cut.push(T(12, 19, '水管下料：每根怎么锯（锯口按 5mm）', { size: 3.8, bold: 1 }), t.svg);
    var hp = pr.rows.find(function (r) { return /^PE-RT/.test(r.key); });
    if (hp) {
      var hr = []; hp.cuts.forEach(function (c, i) { hr.push({ section: '第 ' + (i + 1) + ' 卷  ' + c.stockM + ' 米', right: '剩 ' + c.leftM + 'm' }); c.loops.forEach(function (l) { hr.push(['第' + P.loopNo[l.id] + '路', l.name, l.m + ' m']); }); });
      t = table(214, y, [{ t: '环路', w: 30, b: 1 }, { t: '房间', w: 106 }, { t: '剪', w: 58, a: 'r', b: 1 }], hr, { size: 2.8, maxY: 180 }); cut.push(T(214, 19, '地暖管下料：整卷怎么分', { size: 3.8, bold: 1 }), t.svg); y = t.y + 12;
    }
    cut.push(notes(214, y, 192, '买料和下料', ['图上用量是净长。应买数加了损耗，再凑成整根整卷。', '多出来的料留着应对转角重切、热熔失败、线被刮伤，不要一开始就用掉。', '水管先锯长的，再用余料锯短的。尺寸是管件中心到中心，热熔插入深度由师傅现场扣减。', '“短接”是两个管件中心距不到 60mm 的地方，管件挨着接，按现场锯短管。', '电线按颜色分卷，火线、零线、地线不混用。', '没拆封的整根整卷留好小票，买之前先问店家能不能退。'], { size: 3 }).svg);
    return (P._mp = [a.svg + (b ? b.svg : ''), cut.join('')]);
  }

  function acceptSheet(P, meta) {
    var o = [], rows = [['点位放线', '逐个点位对尺寸表，量左距和高度', '误差不超过 5mm'], ['开槽', '竖槽横平竖直，承重墙没有横槽', '目测、拍照'], ['线管', '固定牢，弯处不扁，交叉处一上一下', '目测、拍照'], ['穿线', '颜色正确，管内没有接头，线能抽动', '每路抽查 1 段'], ['绝缘电阻', '每个回路测火零、火地、零地', '不低于 0.5MΩ'], ['漏保', '按试验按钮，再用测试仪测动作电流', '不超过 30mA'], ['插座', '用验电器查左零、右火、上地', '全部正确'], ['等电位', '卫生间金属件、插座地线和 LEB 导通', '导通'], ['网线', '逐根测通断', '8 芯全通'], ['水管打压', '不低于 0.6MPa 稳 1 小时，再降到工作压力 1.15 倍稳 2 小时', '压降 ≤0.05，再 ≤0.03MPa'], ['冷热水口', '面向墙左热右冷，用水平尺和卷尺量', '中心距 150，水平差 ≤2mm']];
    if (P.plan.heatingLoops.length) rows.push(['地暖第一次打压', '回填前，不低于 0.6MPa 稳 1 小时', '压降 ≤0.05MPa'], ['地暖第二次打压', '填充层养护后再做一次', '压降 ≤0.05MPa'], ['地暖流量', '通水后逐路调到地暖图上的流量', '每路到位']);
    rows.push(['拍照留底', '封墙、回填前每面墙每块地拍照，照片里放卷尺', '照片齐全']);
    o.push(T(12, 19, '封墙和回填之前，三方到场逐项验收', { size: 4.4, bold: 1 }));
    var t = table(12, 23, [{ t: '序', w: 12, a: 'c' }, { t: '项目', w: 44, b: 1 }, { t: '怎么查', w: 138 }, { t: '合格标准', w: 66 }, { t: '实测值 / 照片编号', w: 78 }, { t: '合格', w: 18, a: 'c', box: 1 }, { t: '日期', w: 40 }], rows.map(function (r, i) { return [i + 1].concat(r, ['', '', '']); }), { size: 3.1, minH: 11, maxY: 215 }), y = t.y + 11;
    o.push(t.svg);
    [['入户水压实测', 'MPa'], ['电表容量', 'A'], ['水管试验压力', 'MPa'], ['地暖试验压力', 'MPa']].forEach(function (q, i) { o.push(T(12 + i * 100, y, q[0], { size: 3.1 }), Ln(12 + i * 100 + 24, y + 0.8, 12 + i * 100 + 60, y + 0.8, { stroke: SUB }), T(12 + i * 100 + 62, y, q[1], { size: 3.1 })); }); y += 9;
    ['业主', '水电工（证号）', '地暖安装（证号）', '监理 / 设计'].forEach(function (q, i) { o.push(R(12 + i * 100, y, 96, 24, { stroke: LINE }), T(15 + i * 100, y + 5.5, q, { size: 3.1, bold: 1 }), T(15 + i * 100, y + 20, '签字', { size: 2.8, color: SUB }), T(62 + i * 100, y + 20, '日期', { size: 2.8, color: SUB })); });
    return page(P, meta, o.join(''));
  }

  /* =========================================================== 住户图 */
  function roomOf(P, kind) { return (P.pos.rooms.find(function (r) { return r.rows.some(function (q) { return q.kind === kind; }); }) || {}).roomName || '入户处'; }

  function axonSheet(P, meta) {
    var b = P.b, c30 = Math.cos(Math.PI / 6), H = (P.house.meta && P.house.meta.ceilingHeight) || 2800, ex = [1e9, -1e9, 1e9, -1e9], o = [], S = P.plan.segments, L = P.L, fl = P.plan.effectiveRules ? P.plan.effectiveRules.routing : P.rules.routing || {};
    function iso(x, y, z) { return [(x - y) * c30, -(x + y) * 0.5 - z]; }
    [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]].forEach(function (p) { [0, H].forEach(function (z) { var q = iso(p[0], p[1], z); ex[0] = Math.min(ex[0], q[0]); ex[1] = Math.max(ex[1], q[0]); ex[2] = Math.min(ex[2], q[1]); ex[3] = Math.max(ex[3], q[1]); }); });
    var k = Math.min(300 / (ex[1] - ex[0]), 256 / (ex[3] - ex[2])), ox = 13 + (300 - (ex[1] - ex[0]) * k) / 2, oy = 13 + (256 - (ex[3] - ex[2]) * k) / 2;
    function pj(x, y, z) { var q = iso(x, y, z); return [n2(ox + (q[0] - ex[0]) * k), n2(oy + (q[1] - ex[2]) * k)]; }
    function poly(a, st) { return '<polygon points="' + a.map(function (q) { return q.join(','); }).join(' ') + '" ' + st + '/>'; }
    function seg(q, sw, op) { o.push('<polyline points="' + (q.geometry ? MepRouter.sample(q, 60) : [q.from, q.to]).map(function (v) { return pj(v[0], v[1], v[2]).join(','); }).join(' ') + '" fill="none" stroke="' + SYS[q.system] + '" stroke-width="' + sw + '" stroke-linecap="round" opacity="' + (op || 1) + '"/>'); }
    P.house.rooms.forEach(function (r) { o.push(poly(r.polygon.map(function (p) { return pj(p[0], p[1], 0); }), 'fill="' + ({ bathroom: '#e6f1f6', kitchen: '#f6f0e2', balcony: '#edf3ea' }[r.type] || '#faf8f4') + '" stroke="#c4ccd5" stroke-width="0.2"')); });
    S.forEach(function (q) { if (q.system === 'heating') seg(q, 0.28, 0.55); });
    S.forEach(function (q) { if (q.system !== 'heating' && q.surface === 'floor') seg(q, 0.38, 0.75); });
    (P.house.walls || []).forEach(function (w) { var a = w.from, d = w.to; o.push(poly([pj(a[0], a[1], 0), pj(d[0], d[1], 0), pj(d[0], d[1], H), pj(a[0], a[1], H)], 'fill="#8b98a8" fill-opacity="0.055" stroke="#8b98a8" stroke-width="0.22"')); });
    S.forEach(function (q) { if (q.surface === 'wall' && q.system !== 'heating') seg(q, 0.45); });
    S.forEach(function (q) { if (q.surface === 'ceiling') seg(q, q.system === 'power' ? 0.38 : 0.85, q.system === 'power' ? 0.8 : 1); });
    P.house.points.forEach(function (p) { var q = pj(p.position[0], p.position[1], MepRouter.pointHeight(p, P.house, P.rules)), sy = /weak/.test(p.kind) ? 'weak' : p.kind === 'cold_tap' || p.kind === 'water_main' ? 'cold' : /tap|water/.test(p.kind) ? 'hot' : p.kind === 'manifold' ? 'heating' : 'power'; o.push(Ci(q[0], q[1], /panel|box|manifold|heater|main/.test(p.kind) ? 1.7 : 0.9, { fill: SYS[sy], stroke: '#fff', sw: 0.25 })); });
    P.house.rooms.forEach(function (r) { var q = polyBox(r.polygon), v = pj((q.x0 + q.x1) / 2, (q.y0 + q.y1) / 2, 0); o.push(T(v[0], v[1] + 1.2, r.name, { size: 4.2, bold: 1, anchor: 'middle', color: '#334155', halo: 1.6 })); });
    var tx = 322, y = 24; o.push(T(tx, y, '你家的管线藏在哪', { size: 5.6, bold: 1 })); y += 10;
    [['cold', '冷水管', fl.water === 'floor' ? '走地面下，到用水点竖着上来' : '走吊顶里，到用水点竖着下来'], ['hot', '热水管', '从热水器出来，跟冷水管走一起'], ['power', '电线管', (fl.power === 'ceiling' ? '全部走吊顶里' : '灯和挂机空调走吊顶，插座走地面下') + '。墙里只有竖直的'], ['weak', '网线管', (fl.weak === 'ceiling' ? '走吊顶里' : '走地面下') + '，每个口单独一根'], ['heating', '地暖管', '铺在地面里，离地砖面约 ' + (Math.round(-L.heating) - 10) + 'mm']].forEach(function (q) {
      if (q[0] === 'heating' && !P.plan.heatingLoops.length) return;
      o.push(R(tx, y - 2.2, 9, 2.2, { fill: SYS[q[0]], rx: 1.1 }), T(tx + 12, y, q[1], { size: 3.8, bold: 1 })); var p = para(tx + 12, y + 5.4, q[2], 72, { size: 3.3, color: SUB }); o.push(p.svg); y += p.h + 10;
    });
    o.push(notes(tx, y + 4, 84, '全家都要知道', ['开关、插座、龙头的正上方和正下方可能有管，不要打孔。', P.plan.heatingLoops.length ? '铺了地暖的地面不能钻。' : '地面下有管，钻地前先看图。', '总水阀在' + roomOf(P, 'water_main') + '，漏水先关它。', '强电箱在' + roomOf(P, 'panel') + '，出事先拉总开关。'], { size: 3.4, head: 4.6 }).svg);
    return page(P, meta, o.join(''));
  }

  function usageSheet(P, meta) {
    var V = planBase(P, MAIN, { dims: false, movable: 1, roomFill: function (r) { return { bathroom: '#eef6f9', kitchen: '#faf7f0', balcony: '#f2f7f0' }[r.type] || '#fff'; } }), dr = {}, pts = P.house.points.filter(function (p) { return !/tap|water|manifold/.test(p.kind); });
    function col(p) { return /weak/.test(p.kind) ? SYS.weak : p.kind === 'switch' || p.kind === 'light' ? '#1565c0' : '#a93c22'; }
    function short(p) {
      var n = P.rows[p.id].kindName, room = (P.house.rooms.find(function (r) { return r.id === p.roomId; }) || {}).name || '';
      if (p.kind === 'panel') return '强电箱'; if (p.kind === 'weak_box') return '弱电箱';
      if (p.kind === 'ac_socket') return '空调'; if (p.kind === 'weak_outlet') return '网口';
      if (p.kind === 'light') return n.replace(/(房间)?主灯|灯$/, '灯').replace(room, '') || '灯';
      var s = n.replace(room, '').replace(/^(主卧|次卧|三卧|书房|客厅|厨房|主卫|公卫|阳台|卧室)/, '').replace(/插座(\d?)$/, '$1').replace(/防溅|专用|嵌入式|备用|五孔|独立|常电|预留|\+USB|USB|带开关|[（(].*?[)）]/g, '').replace(/插座/g, '').replace(/照明开关|灯开关/, '灯').replace(/开关$/, '');
      s = s.replace(/高处$/, '').replace(/备$/, '').replace(/^[\/、]+|[\/、]+$/g, '') + (/USB/.test(n) ? ' USB' : ''); return wrap(s.trim() || n, 2.3, 26, 1)[0];
    }
    pts.forEach(function (p) { if (p.kind === 'switch') (p.controls || []).forEach(function (id) {
      var l = pts.find(function (q) { return q.id === id; }); if (!l) return; var a = [V.X(p.position[0]), V.Y(p.position[1])], b = [V.X(l.position[0]), V.Y(l.position[1])];
      V.out.push('<path d="M ' + n2(a[0]) + ' ' + n2(a[1]) + ' Q ' + n2((a[0] + b[0]) / 2 + (b[1] - a[1]) * 0.12) + ' ' + n2((a[1] + b[1]) / 2 - (b[0] - a[0]) * 0.12) + ' ' + n2(b[0]) + ' ' + n2(b[1]) + '" fill="none" stroke="#6c9bd6" stroke-width="0.28" stroke-dasharray="1.4 1"/>');
    }); });
    pts.slice().sort(bigFirst).forEach(function (p) { dr[p.id] = drawPoint(P, V, p, col(p), 1.35); });
    pts.forEach(function (p) { var d = dr[p.id]; tag(V, d[0], d[1], short(p), { size: 2.5, color: col(p), dir: [d[2], d[3]], gap: 2.9 }); });
    roomNames(P, V, { size: 4, color: '#64748b' });
    var rows = P.pos.rooms.filter(function (r) { return r.rows.length; }).map(function (r) { function n(re) { return r.rows.filter(function (q) { return re.test(q.kind); }).length || '—'; } return [r.roomName, n(/socket/), n(/switch/), n(/weak_outlet/), n(/^light/)]; });
    var t = table(SX, 21, [{ t: '房间', w: 40, b: 1 }, { t: '插座', w: 16, a: 'r' }, { t: '开关', w: 16, a: 'r' }, { t: '网口', w: 16, a: 'r' }, { t: '灯', w: 16, a: 'r' }], rows, { size: 3.3, minH: 6.6 });
    return page(P, meta, finish(V) + T(SX, 17, '每个房间有几个', { size: 4.6, bold: 1 }) + t.svg + notes(SX, t.y + 11, SW, '拿着图在家走一遍', ['蓝色虚线从开关连到它管的灯。两个开关连同一盏灯，就是两头都能关。', '床、沙发、书桌、扫地机放哪，旁边有没有插座？', '厨房逐个对：冰箱、烟机、洗碗机、净水器、电饭煲。', '马桶边、镜子边有没有插座？', '要加要改，封墙前告诉师傅，改完重新出图。'], { size: 3.4, head: 4.6 }).svg, V.s);
  }

  function wallCards(P) {
    if (P._wc) return P._wc;
    var H = P._H = (P.house.meta && P.house.meta.ceilingHeight) || 2800, cards = [];
    P.house.rooms.forEach(function (r) {
      var poly = r.polygon.slice(), a = 0; poly.forEach(function (p, i) { var q = poly[(i + 1) % poly.length]; a += p[0] * q[1] - q[0] * p[1]; }); if (a < 0) poly.reverse();
      poly.forEach(function (p, i) {
        var q = poly[(i + 1) % poly.length], L = Math.hypot(q[0] - p[0], q[1] - p[1]); if (L < 300) return;
        var d = [(q[0] - p[0]) / L, (q[1] - p[1]) / L], n = [-d[1], d[0]], bands = [], pts = [], ops = [];
        function loc(v) { return [(v[0] - p[0]) * d[0] + (v[1] - p[1]) * d[1], (v[0] - p[0]) * n[0] + (v[1] - p[1]) * n[1]]; }
        P.plan.segments.forEach(function (s) {
          if (Math.abs(s.from[2] - s.to[2]) < 100 || Math.hypot(s.from[0] - s.to[0], s.from[1] - s.to[1]) > 1) return;
          var v = loc(s.from); if (v[0] < -10 || v[0] > L + 10 || v[1] > 12 || v[1] < -45) return;
          bands.push({ x: L - v[0], z0: Math.max(0, Math.min(s.from[2], s.to[2])), z1: Math.min(H, Math.max(s.from[2], s.to[2])), sys: s.system });
        });
        P.house.points.forEach(function (t) { if (t.roomId !== r.id || (t.mount || (t.kind === 'light' ? 'ceiling' : 'wall')) !== 'wall') return; var v = loc(t.position); if (Math.abs(v[1]) <= 5 && v[0] >= -5 && v[0] <= L + 5) pts.push({ x: L - v[0], z: MepRouter.pointHeight(t, P.house, P.rules), p: t }); });
        P.house.openings.forEach(function (t) {
          if (t.roomId !== r.id) return; var v = loc(t.start), w = loc(t.end); if (Math.abs(v[1]) > 60 || Math.abs(w[1]) > 60) return;
          var door = t.type === 'door', z0 = door ? 0 : t.sillHeight || 0; ops.push({ x0: L - Math.max(v[0], w[0]), x1: L - Math.min(v[0], w[0]), z0: z0, z1: Math.min(H, z0 + (t.height || 2100)), door: door });
        });
        if (bands.length) cards.push({ room: r.name, wall: n[1] < -0.5 ? '北墙' : n[1] > 0.5 ? '南墙' : n[0] < -0.5 ? '东墙' : '西墙', L: L, bands: bands, pts: pts, ops: ops });
      });
    });
    return (P._wc = cards);
  }
  function wallSheet(P, meta, idx) {
    var cards = wallCards(P).slice(idx * 9, idx * 9 + 9), H = P._H, o = [T(12, 16.5, '面对这面墙看。红色斜纹里有管线：不打孔、不钉钉子、不切割。下面的数字是离左边墙角多少毫米。', { size: 3.7, bold: 1 })];
    o.push('<defs><pattern id="hz' + idx + '" width="1.6" height="1.6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="1.6" height="1.6" fill="#fde4e1"/><line x1="0" y1="0" x2="0" y2="1.6" stroke="#d9433a" stroke-width="0.55"/></pattern></defs>');
    [['power', '电线'], ['weak', '网线'], ['cold', '冷水'], ['hot', '热水']].forEach(function (q, i) { var x = 300 + i * 20; o.push(Ln(x, 15.4, x + 5, 15.4, { stroke: SYS[q[0]], sw: 0.7 }), T(x + 6.4, 16.5, q[1], { size: 3 })); });
    o.push(R(380.5, 14.3, 2.2, 2.2, { fill: '#fff', stroke: INK, sw: 0.32 }), T(384, 16.5, '开关或插座', { size: 3 }));
    cards.forEach(function (c, i) {
      var cx = 12 + (i % 3) * 133, cy = 21 + Math.floor(i / 3) * 84.5, k = Math.min(126 / c.L, 58 / H), w = c.L * k, h = H * k, X = cx + (128 - w) / 2, Y = cy + 65, g = [], late = [], last = [-99, -99, -99, -99, -99];
      o.push(T(cx, cy + 4, c.room + ' ' + c.wall, { size: 4, bold: 1 }), T(cx + 128, cy + 4, '墙宽 ' + Math.round(c.L), { size: 2.8, color: SUB, anchor: 'end' }), R(X, Y - h, w, h, { fill: '#fbfbfa', stroke: '#7b8794', sw: 0.3 }));
      c.ops.forEach(function (q) { o.push(R(X + q.x0 * k, Y - q.z1 * k, (q.x1 - q.x0) * k, (q.z1 - q.z0) * k, { fill: q.door ? '#e8ecf0' : '#e0f0f8', stroke: '#a5b0bc' }), T(X + (q.x0 + q.x1) / 2 * k, Y - (q.z0 + q.z1) / 2 * k + 1, q.door ? '门' : '窗', { size: 3, color: SUB, anchor: 'middle' })); });
      c.bands.sort(function (m, n) { return m.x - n.x; }).forEach(function (q) { var l = g[g.length - 1]; if (l && q.x - l.x1 < 125 && Math.min(l.z1, q.z1) - Math.max(l.z0, q.z0) > -50) { l.x1 = Math.max(l.x1, q.x); l.z0 = Math.min(l.z0, q.z0); l.z1 = Math.max(l.z1, q.z1); } else g.push({ x0: q.x, x1: q.x, z0: q.z0, z1: q.z1 }); });
      g.forEach(function (q) { q.a = Math.round(Math.max(0, q.x0 - 60)); q.b = Math.round(Math.min(c.L, q.x1 + 60)); o.push(R(X + q.a * k, Y - q.z1 * k, (q.b - q.a) * k, (q.z1 - q.z0) * k, { fill: 'url(#hz' + idx + ')' })); });
      c.bands.forEach(function (q) { o.push(Ln(X + q.x * k, Y - q.z0 * k, X + q.x * k, Y - q.z1 * k, { stroke: SYS[q.sys], sw: 0.4 })); });
      c.pts.forEach(function (q) {
        var x = X + q.x * k, y = Y - q.z * k, big = { panel: [380, 300, '强电'], weak_box: [400, 300, '弱电'], manifold: [700, 500, '分集水器'] }[q.p.kind];
        if (big) o.push(R(x - big[0] * k / 2, y - big[1] * k, big[0] * k, big[1] * k, { fill: '#fff', stroke: INK, sw: 0.3 }), T(x, y - big[1] * k / 2 + 0.9, big[2], { size: 2.4, anchor: 'middle' }));
        else if (/tap|water/.test(q.p.kind)) o.push(Ci(x, y, 1.05, { fill: SYS[q.p.kind === 'cold_tap' || q.p.kind === 'water_main' ? 'cold' : 'hot'], stroke: '#fff' }));
        else o.push(R(x - 1, y - 1, 2, 2, { fill: '#fff', stroke: INK, sw: 0.32, rx: 0.3 }));
      });
      g.forEach(function (q) { var s = q.a + '–' + q.b, x = X + (q.a + q.b) / 2 * k, wd = tw(s, 2.6) / 2 + 0.7, rw = [0, 1, 2, 3, 4].find(function (e) { return x - wd > last[e]; }); if (rw == null) rw = 4; last[rw] = x + wd; o.push(Ln(x, Y, x, Y + 0.9 + rw * 3.1, { stroke: '#d9433a', sw: 0.15 })); late.push(T(x, Y + 3.4 + rw * 3.1, s, { size: 2.6, anchor: 'middle', color: '#a62a22', halo: 0.9 })); });
      o.push(late.join(''));
    });
    return page(P, meta, o.join(''));
  }

  function costSheet(P, meta) {
    var B = P.budget, C = B.procurement, w = C.config.waste, y = 26, PC = { wire: SYS.power, water: SYS.cold, elec: '#7a5a3a', heat: SYS.heating, custom: '#5a6675', labor: '#94a0ae' }, mx = Math.max.apply(null, C.groups.map(function (g) { return g.subtotal; }));
    function m(v) { return '¥' + Math.round(v).toLocaleString('en-US'); }
    var o = [T(14, y, P.plan.heatingLoops.length ? '水电和地暖要花多少钱' : '水电要花多少钱', { size: 6, bold: 1 }), T(14, y + 18, m(B.grandTotal), { size: 15, bold: 1 }), T(14, y + 26, '材料 ' + m(B.materialTotal) + '，人工 ' + m(C.laborTotal), { size: 4 }), T(14, y + 33, '单价没改过的都是示例参考价，请换成你拿到的报价再看总数。', { size: 3.4, color: '#a62a22' })];
    y += 47;
    C.groups.forEach(function (g) { o.push(T(14, y, g.title, { size: 3.8, bold: 1 }), T(182, y, m(g.subtotal), { size: 3.8, anchor: 'end', bold: 1 }), R(14, y + 2, 168, 3.6, { fill: '#eef1f4', rx: 1.2 }), R(14, y + 2, Math.max(2, 168 * g.subtotal / mx), 3.6, { fill: PC[g.id], rx: 1.2 })); y += 13.4; });
    var ex = C.rows.find(function (r) { return r.key === 'PVC-20'; }) || C.rows[0];
    o.push(notes(14, y + 6, 168, '为什么买的比图上用的多', ['转角要重切，水管热熔会废几头，电线会被刮伤，所以先加损耗：水管 ' + w.PPR + '%，穿线管 ' + w.PVC + '%，电线 ' + w.wire + '%，地暖管 ' + w.heating + '%。', '店里按整根整卷卖，加完损耗还要凑整。你家的' + ex.name + ex.spec + '：图上 ' + q1(ex.need) + ' 米，加损耗 ' + q1(ex.shouldBuy) + ' 米，买 ' + ex.packText + '。', '多备的料一共约 ' + m(C.spareCost) + '。没拆封的整根整卷常常能退，买之前问清楚。', '没算在里面：回填找平、吊顶、灯具、洁具、热水器、壁挂炉、垃圾清运。'], { size: 3.4, head: 4.4 }).svg);
    var rows = C.rows.filter(function (r) { return r.group !== 'labor'; }).sort(function (a, b) { return b.amount - a.amount; }).slice(0, 28).map(function (r) { return [r.name + (r.spec ? ' ' + r.spec : ''), q1(r.need) + r.unit, r.wastePct ? '+' + r.wastePct + '%' : '—', r.packText, m(r.amount)]; });
    o.push(T(200, 26, '最花钱的材料', { size: 4.6, bold: 1 }), table(200, 30, [{ t: '材料', w: 82, b: 1, lines: 1 }, { t: '图上用量', w: 27, a: 'r', lines: 1 }, { t: '损耗', w: 17, a: 'r', lines: 1 }, { t: '去店里买', w: 53, lines: 1, pl: 4 }, { t: '金额', w: 29, a: 'r', b: 1, lines: 1 }], rows, { size: 3.2, minH: 7.8, maxY: 272 }).svg);
    return page(P, meta, o.join(''));
  }

  /* =========================================================== 目录与入口 */
  function list(ctx) {
    var P = prepare(ctx), L = [], heat = P.plan.heatingLoops.length > 0, types = P.panel.circuits.map(function (c) { return c.type; }), wn = Math.ceil(wallCards(P).length / 9), a = 0, b = 0, up = (P.plan.craft || {}).mode === 'all-ceiling';
    function w(id, title, short, fn) { L.push({ id: id, set: 'work', title: title, short: short, fn: fn }); }
    function h(id, title, short, fn) { L.push({ id: id, set: 'home', title: title, short: short, fn: fn }); }
    function any(ts) { return types.some(function (t) { return ts.indexOf(t) >= 0; }); }
    w('w-index', '说明、图例与构造', '说明', wIndex);
    w('w-points', '点位编号平面图', '点位', pointsPlan);
    pointPages(P).forEach(function (_, i, all) { w('w-size-' + (i + 1), '点位尺寸表' + (all.length > 1 ? '（' + (i + 1) + '/' + all.length + '）' : ''), '尺寸表' + (all.length > 1 ? i + 1 : ''), function (P, m) { return page(P, m, pointPages(P)[i]); }); });
    if (any(['lighting'])) w('w-light', '照明与开关布管图', '照明', function (P, m) { return elecSheet(P, m, ['lighting'], '照明回路，走顶', ['虚线表示管子走在顶面。', '电先进开关盒，再从开关盒上到灯。每盏灯留 200mm 线头。', '双控：两个开关盒之间穿 3 根白色灯控线。', 'h 后面是底盒中心离地高度。门边开关离门套至少 100mm。']); });
    if (any(['socket', 'kitchen', 'bathroom', 'fridge'])) w('w-socket', '普通与厨卫插座布管图', '插座', function (P, m) { return elecSheet(P, m, ['socket', 'kitchen', 'bathroom', 'fridge'], '普通、厨房、卫生间插座', [up ? '虚线走顶面，从顶面竖直下到底盒。' : '实线走地面下，竖直上到底盒。', '东西向的管在上层，南北向的在下层。', 'h 后面是底盒中心离地高度。', '卫生间插座配防溅盒，离花洒 1200mm 以上。']); });
    if (any(['ac', 'appliance'])) w('w-big', '空调与大功率专线布管图', '专线', function (P, m) { return elecSheet(P, m, ['ac', 'appliance'], '一个电器一条线', ['每个点位从电箱单独一根管，中途不接别的插座。', '虚线走顶面，实线走地面下。', '空调用 16A 三孔插座，不要装成五孔。', '电器超过 5kW 时，这一路改 6mm² 线并换空开。']); });
    if (P.plan.segments.some(function (s) { return s.system === 'weak'; })) w('w-weak', '网线布管图', '网线', weakSheet);
    if (P.plan.segments.some(function (s) { return s.system === 'cold'; })) w('w-water', '给水管道图', '给水', waterSheet);
    if (heat) w('w-heat', '地暖盘管图', '地暖', function (P, m) { return heatSheet(P, m, false); });
    if (types.length) w('w-system', '配电系统图', '配电箱', systemSheet);
    w('w-buy', '材料采购单', '买料', function (P, m) { return page(P, m, materialPages(P)[0]); });
    w('w-cut', heat ? '水管与地暖管下料单' : '水管下料单', '下料', function (P, m) { return page(P, m, materialPages(P)[1]); });
    w('w-accept', '隐蔽工程验收单', '验收', acceptSheet);
    h('h-3d', '管线立体总览', '立体总览', axonSheet);
    h('h-use', '开关插座用途图', '开关插座', usageSheet);
    for (var i = 0; i < wn; i++) (function (i) { h('h-wall-' + (i + 1), '墙里有管，别打孔' + (wn > 1 ? '（' + (i + 1) + '/' + wn + '）' : ''), '禁钉墙面' + (wn > 1 ? i + 1 : ''), function (P, m) { return wallSheet(P, m, i); }); })(i);
    if (heat) h('h-heat', '地暖分区图', '地暖分区', function (P, m) { return heatSheet(P, m, true); });
    h('h-cost', '花费一览', '花费', costSheet);
    L.forEach(function (s) { s.code = s.set === 'work' ? '施-' + String(++a).padStart(2, '0') : '户-' + String(++b).padStart(2, '0'); });
    return L;
  }
  function buildSheetSVG(id, ctx) { var L = list(ctx), m = L.find(function (s) { return s.id === id; }) || L[0]; return m.fn(ctx._p, m, L); }
  function buildSet(set, ctx) { return list(ctx).filter(function (s) { return !set || s.set === set; }).map(function (s) { return { meta: s, svg: buildSheetSVG(s.id, ctx) }; }); }
  return { list: list, buildSheetSVG: buildSheetSVG, buildSet: buildSet, SETS: [{ id: 'work', label: '施工图，给工人' }, { id: 'home', label: '住户图，给业主' }] };
});
