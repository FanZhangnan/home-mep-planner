/* ============================================================================
 * AppProduction — 生产级 AI 水电暖全屋规划与施工交底应用主控制器 (v3.1)
 * 同时服务【装修业主】与【一线水电工】，支持 2D 户型搭建/点位弹线 + 3D 漫游 + 施工图/住户图两套 A3 图纸。
 * ========================================================================== */
(function () {
  'use strict';

  var STORAGE_KEY = 'ai_mep_planner_v3_state';
  var PROJECTS_KEY = 'ai_mep_planner_v3_projects';

  var ACCEPTANCE_ITEMS = [
    { id: 'acc_water_press', title: '水管打压：不低于 0.6MPa 稳 1 小时，压降不超过 0.05MPa；再降到工作压力 1.15 倍稳 2 小时，压降不超过 0.03MPa，接头不渗' },
    { id: 'acc_hot_cold',    title: '出水口：面向墙左热右冷，中心距 150mm，水平尺校平' },
    { id: 'acc_chase_wall',  title: '开槽：承重墙没有横槽，线管固定牢，表面留够抹灰厚度' },
    { id: 'acc_wire_pull',   title: '穿线：管内没有接头，电线占比不超过 40%，每路抽查能抽动' },
    { id: 'acc_color_phase', title: '电线颜色：火线红、零线蓝、地线黄绿；插座左零右火上接地' },
    { id: 'acc_weak_shield', title: '网线：和电管平行隔开 300mm，做不到的地方和交叉处包铝箔' },
    { id: 'acc_rcd_test',    title: '配电箱：每路标好名字，绝缘电阻不低于 0.5MΩ，漏保逐个按试验按钮能跳闸' },
    { id: 'acc_bath_equip',  title: '卫生间等电位：金属管件、插座地线和等电位端子箱测导通' },
    { id: 'acc_net_test',    title: '网线逐根测，8 芯全通' },
    { id: 'acc_heat_press',  title: '地暖：每路整管没有接头，回填前打压不低于 0.6MPa 稳 1 小时，压降不超过 0.05MPa，带压回填' }
  ];

  var APP_VERSION = '3.1.0';
  /* 旧版内置模板的指纹：缓存里若是没改过的旧模板，直接换成修好的新模板；改过的只做升级，不丢编辑 */
  var OLD_TEMPLATE_HASH = {"apt-120-3b2b":"jyg0us","apt-89-2b1b":"ozqguq","apt-143-4b2b":"iem2ku","apt-55-1b1b":"146ytgp","apt-custom":"1on807z"};

  var TEMPLATES = FloorplanEngine.buildTemplates(typeof HOUSE_T2_DISCUSSION !== 'undefined' ? HOUSE_T2_DISCUSSION : null);
  /* 兼容保留经典对比户型 */
  if (typeof HOUSE_T2 !== 'undefined') TEMPLATES['legacy-t2'] = JSON.parse(JSON.stringify(HOUSE_T2));
  if (typeof HOUSE_T1 !== 'undefined') TEMPLATES['legacy-t1'] = JSON.parse(JSON.stringify(HOUSE_T1));

  var appState = {
    projectKey: 'apt-120-3b2b',
    role: 'homeowner', /* 'homeowner' | 'electrician' */
    canvasMode: '3d',  /* '3d' | '2d' */
    craftMode: 'water-ceiling-power-floor',
    enableHeating: true,
    includeLabor: true,
    contractorQuote: '',
    house: null,
    rules: null,
    plan: null,
    view3d: null,
    editor2d: null,
    layers: { cold: true, hot: true, power: true, weak: true, heating: true },
    showPoints: true,
    showFittings: true,
    wallOpacity: 0.32,
    topView: false,
    layered: true,
    effects: { flow: true, heatmap: true, symbols: true },
    selectedPointId: null,
    selectedRoomId: null,
    selectedSegmentId: null,
    posRoomFilter: 'ALL',
    posSysFilter: 'ALL',
    activeSheetId: 'w-index',
    budgetView: 'calc',
    bpCtx: null,
    acceptanceChecks: {},
    waterPressureMpa: '',
    heatPressureMpa: '',
    craftComparisonCache: null
  };

  function deepClone(v) { return JSON.parse(JSON.stringify(v)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c];
    });
  }
  function fmtMoney(v) {
    if (v == null || !isFinite(v)) return '—';
    return Number(v).toLocaleString('zh-CN', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  }
  function fmtNum(v, d) {
    if (v == null || !isFinite(v)) return '—';
    var p = Math.pow(10, d == null ? 1 : d); /* 先四舍五入再截位，避免 180.45 显示成 180.4 */
    return (Math.round(Number(v) * p + 1e-7) / p).toFixed(d == null ? 1 : d).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
  }

  /* ==================== 旧数据升级到 3.1 ==================== */
  function fillMissing(dst, src) {
    Object.keys(src).forEach(function (k) {
      if (dst[k] == null) dst[k] = deepClone(src[k]);
      else if (typeof dst[k] === 'object' && !Array.isArray(dst[k]) && src[k] && typeof src[k] === 'object') fillMissing(dst[k], src[k]);
    });
    return dst;
  }
  function houseHash(h) {
    var t = JSON.stringify([h.rooms, h.points, h.openings]), x = 5381;
    for (var i = 0; i < t.length; i++) x = ((x * 33) ^ t.charCodeAt(i)) >>> 0;
    return x.toString(36);
  }
  function upgradeState(house, rules, craftMode, isOld, key) {
    var fresh = FloorplanEngine.createProductionRules(craftMode);
    rules = fillMissing(rules || {}, fresh);
    house.meta = house.meta || {};
    house.openings = house.openings || [];
    if (isOld) {
      if (OLD_TEMPLATE_HASH[key] && TEMPLATES[key] && houseHash(house) === OLD_TEMPLATE_HASH[key]) return { house: deepClone(TEMPLATES[key]), rules: rules, replaced: true };
      if (!(rules.heights.panel >= 1800)) rules.heights.panel = 1800;
      (house.points || []).forEach(function (p) { if (p.kind === 'panel' && p.height != null && p.height < 1800) p.height = 1800; });
      if (!/^legacy|^apt-120/.test(key || '')) FloorplanEngine.rebuildWalls(house, { autoDoors: false });
    }
    if (!house.walls || !house.walls.length) FloorplanEngine.rebuildWalls(house);
    return { house: house, rules: rules, replaced: false };
  }

  /* ==================== 本地持久化与多项目管理 ==================== */
  function saveAutoState() {
    try {
      var payload = {
        v: APP_VERSION,
        projectKey: appState.projectKey,
        role: appState.role,
        craftMode: appState.craftMode,
        enableHeating: appState.enableHeating,
        includeLabor: appState.includeLabor,
        contractorQuote: appState.contractorQuote,
        house: appState.house,
        rules: appState.rules,
        acceptanceChecks: appState.acceptanceChecks,
        waterPressureMpa: appState.waterPressureMpa,
        heatPressureMpa: appState.heatPressureMpa,
        savedAt: new Date().toISOString()
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch (e) { /* file:// 隐私模式降级 */ }
  }

  function loadSavedProjects() {
    try {
      var raw = localStorage.getItem(PROJECTS_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (e) { return {}; }
  }

  function saveNamedProject(name) {
    try {
      var all = loadSavedProjects();
      var id = 'user-' + Date.now().toString(36);
      var houseCopy = deepClone(appState.house);
      houseCopy.meta.name = name;
      all[id] = {
        v: APP_VERSION,
        name: name,
        house: houseCopy,
        rules: deepClone(appState.rules),
        craftMode: appState.craftMode,
        enableHeating: appState.enableHeating,
        updatedAt: new Date().toLocaleString('zh-CN', { hour12: false })
      };
      localStorage.setItem(PROJECTS_KEY, JSON.stringify(all));
      appState.projectKey = id;
      appState.house.meta.name = name;
      populateProjectSelect();
      showToast('已保存项目“' + name + '”到本地浏览器');
    } catch (e) {
      showToast('保存失败：' + e.message, true);
    }
  }

  function populateProjectSelect() {
    var sel = document.getElementById('houseSelect');
    if (!sel) return;
    var saved = loadSavedProjects();
    var html = '<optgroup label="🏠 常见真实住宅户型库（可直接改尺寸）">' +
      '<option value="apt-120-3b2b">120㎡ 三室两厅两卫 · 现代精配版（推荐）</option>' +
      '<option value="apt-89-2b1b">89㎡ 两室两厅一卫 · 刚需实用版</option>' +
      '<option value="apt-143-4b2b">143㎡ 四室两厅两卫 · 改善大横厅版</option>' +
      '<option value="apt-55-1b1b">55㎡ 一室一厅一厨一卫 · 公寓/翻新版</option>' +
      '<option value="apt-custom">自定义新建户型 · 按自家尺寸拼房间</option>' +
      '</optgroup>';
    var savedKeys = Object.keys(saved);
    if (savedKeys.length) {
      html += '<optgroup label="💾 我保存的装修项目">';
      savedKeys.forEach(function (k) {
        html += '<option value="' + esc(k) + '">' + esc(saved[k].name) + '</option>';
      });
      html += '</optgroup>';
    }
    html += '<optgroup label="📐 算量基准对照">' +
      '<option value="legacy-t2">T2 经典基础版（24插座对照）</option>' +
      '<option value="legacy-t1">T1 4×3m 单间算量基准</option>' +
      '</optgroup>';
    if (appState.projectKey === 'imported') {
      html += '<option value="imported">' + esc(appState.house && appState.house.meta.name || '已导入自定义户型') + '</option>';
    }
    sel.innerHTML = html;
    sel.value = appState.projectKey;
  }

  /* ==================== 3D 与 2D 画布初始化 ==================== */
  function resolvedPointsFor3D() {
    var ceil = (appState.house.meta && appState.house.meta.ceilingHeight) || 2800;
    return {
      ceilingHeight: ceil,
      points: (appState.house.points || []).map(function (p) {
        var mount = p.mount || (p.kind === 'light' ? 'ceiling' : 'wall');
        var z = mount === 'ceiling' ? ceil : (mount === 'floor' ? 0 : (p.height != null ? p.height : (appState.rules.heights[p.fixture] || appState.rules.heights[p.kind] || 300)));
        return { id: p.id, x: p.position[0], y: p.position[1], z: z, mount: mount, kind: p.kind };
      })
    };
  }

  function deriveEquipmentMarks() {
    var map = {
      panel: ['panel', '强电箱'],
      weak_box: ['weakBox', '弱电箱'],
      water_main: ['waterValve', '进水总阀'],
      water_heater: ['waterHeater', '热水器'],
      manifold: ['manifold', '分集水器']
    };
    var pts = resolvedPointsFor3D().points;
    var marks = [];
    (appState.house.points || []).forEach(function (p) {
      var m = map[p.kind];
      if (!m) return;
      var rp = pts.find(function (x) { return x.id === p.id; });
      marks.push({ id: 'EQ_' + p.id, type: m[0], label: m[1], position: [p.position[0], p.position[1], rp ? rp.z : 400] });
    });
    return marks;
  }

  function initCanvases() {
    var vp3d = document.getElementById('canvas3dHost');
    var vp2d = document.getElementById('canvas2dHost');

    if (typeof THREE !== 'undefined' && typeof PlannerScene !== 'undefined') {
      try {
        appState.view3d = PlannerScene.create({
          container: vp3d,
          gridStep: 1, /* 拖动点位精确到 1mm */
          onSelectSegment: function (seg) {
            appState.selectedSegmentId = seg ? seg.id : null;
            if (appState.view3d) appState.view3d.setSelectedSegment(appState.selectedSegmentId);
            renderLeftInspector();
          },
          onSelectPoint: function (pt) {
            var raw = pt ? appState.house.points.find(function (x) { return x.id === pt.id; }) : null;
            selectPoint(raw);
          },
          onMovePoint: function (id, pos, phase) {
            var pt = appState.house.points.find(function (x) { return x.id === id; });
            if (!pt) return;
            var rm = appState.house.rooms.find(function (r) { return r.id === pt.roomId; }) || appState.house.rooms[0];
            var rb = FloorplanEngine.polyBounds(rm.polygon);
            if ((pt.mount || 'wall') === 'ceiling') {
              pt.position = [Math.round(Math.min(rb.x1 - 150, Math.max(rb.x + 150, pos[0]))), Math.round(Math.min(rb.y1 - 150, Math.max(rb.y + 150, pos[1])))];
            } else {
              pt.position = FloorplanEngine.snapPointToRoomBox(pos, { x0: rb.x, y0: rb.y, x1: rb.x1, y1: rb.y1 });
            }
            if (phase === 'end') {
              recomputeAndRender();
            }
          },
          onAddPoint: function (pos) {
            var activePreset = appState.editor2d && appState.editor2d.getState().activePreset;
            if (!activePreset) activePreset = FloorplanEngine.POINT_PRESETS[0];
            addPresetPointAt(pos, activePreset);
          }
        });
      } catch (e) {
        vp3d.innerHTML = '<div class="canvasFallback">3D 视图初始化受限（' + esc(e.message) + '），已自动为您提供完整 2D 平面编辑与算量图纸功能。</div>';
      }
    }

    appState.editor2d = Editor2D.create({
      container: vp2d,
      FloorplanEngine: FloorplanEngine,
      ProductEngine: ProductEngine,
      onSelectPoint: function (pt) {
        appState.selectedPointId = pt ? pt.id : null;
        appState.selectedSegmentId = null;
        if (appState.view3d) appState.view3d.setSelectedPoint(appState.selectedPointId);
        renderLeftInspector();
      },
      onPointDragging: function () {
        renderLeftInspector();
      },
      onSelectRoom: function (rm) {
        appState.selectedRoomId = rm ? rm.id : null;
        appState.selectedPointId = null;
        appState.selectedFurniture = null;
        appState.selectedOpening = null;
        renderLeftInspector();
      },
      onSelectFurniture: function (furn, listKind) {
        appState.selectedFurniture = furn ? { item: furn, listKind: listKind } : null;
        appState.selectedPointId = null;
        appState.selectedOpening = null;
        renderLeftInspector();
      },
      onSelectOpening: function (op) {
        appState.selectedOpening = op || null;
        appState.selectedPointId = null;
        appState.selectedFurniture = null;
        renderLeftInspector();
      },
      onChange: function (reason) {
        if (reason === 'visual-only') {
          saveAutoState();
          return;
        }
        appState.craftComparisonCache = null;
        recomputeAndRender();
      }
    });
  }

  function addPresetPointAt(worldPos, preset) {
    /* 复用 2D 编辑器的吸附落点逻辑 */
    var rooms = appState.house.rooms || [];
    if (!rooms.length) return;
    var best = rooms[0], bestD = Infinity;
    rooms.forEach(function (r) {
      var b = FloorplanEngine.polyBounds(r.polygon);
      var cx = Math.min(b.x1, Math.max(b.x, worldPos[0]));
      var cy = Math.min(b.y1, Math.max(b.y, worldPos[1]));
      var d = Math.hypot(worldPos[0] - cx, worldPos[1] - cy);
      if (d < bestD) { bestD = d; best = r; }
    });
    var rb = FloorplanEngine.polyBounds(best.polygon);
    var mount = preset.mount || (preset.kind === 'light' ? 'ceiling' : 'wall');
    var pos = mount === 'ceiling'
      ? [Math.round(Math.min(rb.x1 - 150, Math.max(rb.x + 150, worldPos[0]))), Math.round(Math.min(rb.y1 - 150, Math.max(rb.y + 150, worldPos[1])))]
      : FloorplanEngine.snapPointToRoomBox(worldPos, { x0: rb.x, y0: rb.y, x1: rb.x1, y1: rb.y1 });
    var n = 1, prefix = preset.kind.replace('_', '').slice(0, 3).toUpperCase();
    while (appState.house.points.some(function (p) { return p.id === prefix + '_' + n; })) n++;
    var pt = { id: prefix + '_' + n, kind: preset.kind, roomId: best.id, mount: mount, position: pos, purpose: preset.label };
    if (preset.height != null) pt.height = preset.height;
    if (preset.fixture) pt.fixture = preset.fixture;
    if (preset.circuit) {
      pt.circuit = preset.circuit;
      pt.circuitGroup = preset.circuit === 'lighting' ? 'A' : (preset.circuit === 'bathroom' ? best.id : 'LD');
    }
    if (preset.kind === 'switch') {
      var rl = appState.house.points.find(function (p) { return p.roomId === best.id && p.kind === 'light'; });
      pt.controls = rl ? [rl.id] : [];
    }
    appState.house.points.push(pt);
    selectPoint(pt);
    recomputeAndRender();
  }

  function apply3DSettings() {
    var v = appState.view3d;
    if (!v) return;
    Object.keys(appState.layers).forEach(function (k) { v.setLayer(k, !!appState.layers[k]); });
    if (v.setPointsVisible) v.setPointsVisible(appState.showPoints);
    if (v.setFittingsVisible) v.setFittingsVisible(appState.showFittings);
    if (v.setWallsOpacity) v.setWallsOpacity(appState.wallOpacity);
    if (v.setTopView) v.setTopView(appState.topView);
    if (v.setLayered) v.setLayered(appState.layered);
    if (v.setFlowAnimation) v.setFlowAnimation(appState.effects.flow);
    if (v.setPulseAnimation) v.setPulseAnimation(appState.effects.flow);
    if (v.setHeatMap) v.setHeatMap(appState.effects.heatmap);
    if (v.setSymbols) v.setSymbols(appState.effects.symbols);
    if (v.setEquipmentMarks) v.setEquipmentMarks(deriveEquipmentMarks());
    if (v.setSelectedPoint) v.setSelectedPoint(appState.selectedPointId);
    if (v.setSelectedSegment) v.setSelectedSegment(appState.selectedSegmentId);
  }

  /* ==================== 核心重算与全视图刷新 ==================== */
  function recomputeAndRender(priceOnly) {
    var moved = [];
    try {
      appState.bpCtx = null;
      if (!priceOnly || !appState.plan) {
        /* 点位不能压在门窗上、不能互相重叠、插座要离花洒够远：放错了就近挪开并告诉用户 */
        var keep = {}; if (appState.selectedPointId) keep[appState.selectedPointId] = true;
        moved = FloorplanEngine.normalizePoints(appState.house, appState.rules, { keep: keep });
        if (moved.length) {
          appState.craftComparisonCache = null;
          showToast(movedText(moved), moved.some(function (m) { return m.failed; }));
        }
        appState.plan = ProductEngine.computePlan(PlannerCore, appState.house, appState.rules, {
          mode: appState.craftMode,
          enableHeating: appState.enableHeating,
          curvedCoils: true
        });
        if (appState.view3d) {
          appState.view3d.setHouse(appState.house, resolvedPointsFor3D());
          appState.view3d.setPlan(appState.plan);
          apply3DSettings();
        }
      } else {
        /* 只改价格、损耗、实测参数：管线不变，同步参数并重算校核 */
        ['prices', 'procurement', 'assumptions'].forEach(function (k) { appState.plan.effectiveRules[k] = deepClone(appState.rules[k] || {}); });
        appState.plan._check = null;
      }
      if (appState.editor2d) {
        appState.editor2d.setData(appState.house, appState.rules, appState.plan);
        appState.editor2d.setSelectedPoint(appState.selectedPointId);
        appState.editor2d.setSelectedRoom(appState.selectedRoomId);
      }
      renderTopMetrics();
      renderLeftInspector();
      renderBudgetTab();
      renderPositioningTab();
      renderPanelTab();
      renderAuditTab();
      renderParamsTab();
      saveAutoState();
    } catch (err) {
      console.error(err);
      showToast('计算提示：' + err.message, true);
    }
    return moved;
  }
  function movedText(moved) {
    var stuck = moved.filter(function (m) { return m.failed; });
    if (stuck.length) return stuck[0].room + '的“' + stuck[0].label + '”这面墙放不下，请换一面墙';
    return '已挪开 ' + moved.length + ' 个放不下的点位：' + moved.slice(0, 2).map(function (m) { return m.room + ' ' + m.label; }).join('、') + (moved.length > 2 ? ' 等' : '');
  }
  /* 毫米输入：填成米（4.37）时提醒，不替用户猜 */
  function readMm(id, name, lo, hi) {
    var v = Number(document.getElementById(id).value);
    if (v > 0 && v < 30) { showToast(name + '要按毫米填，' + v + ' 米请写 ' + Math.round(v * 1000), true); return null; }
    if (!(v >= lo && v <= hi)) { showToast(name + '要在 ' + lo + '–' + hi + ' 毫米之间', true); return null; }
    return Math.round(v);
  }

  /* ==================== 顶部指标条与角色/画布切换 ==================== */
  function renderTopMetrics() {
    var el = document.getElementById('liveSummaryStrip');
    if (!el || !appState.plan) return;
    var budget = ProductEngine.buildFullBudget(appState.house, appState.rules, appState.plan, FloorplanEngine, { includeLabor: appState.includeLabor });
    var pos = ProductEngine.buildPositioningSchedule(appState.house, appState.rules, appState.plan);
    var panel = ProductEngine.buildPanelSchedule(appState.house, appState.rules, appState.plan);
    var audit = ProductEngine.auditDesign(appState.house, appState.rules, appState.plan);

    el.innerHTML =
      '<span>🏠 <b>' + esc(appState.house.meta.name || '当前户型') + '</b>（套内 ' + budget.areas.netAreaM2 + '㎡）</span>' +
      '<span class="sep">·</span>' +
      '<span>📍 点位 <b>' + pos.totals.totalPoints + '</b> 个（86暗盒 ' + pos.totals.box86Count + ' 个）</span>' +
      '<span class="sep">·</span>' +
      '<span>⚡ 配电 <b>' + panel.circuits.length + '</b> 回路</span>' +
      (appState.enableHeating && appState.plan.heatingLoops.length
        ? '<span class="sep">·</span><span>🔥 地暖 <b>' + appState.plan.heatingLoops.length + '</b> 路</span>'
        : '') +
      '<span class="sep">·</span>' +
      '<span>💰 主辅材+设备 <b>¥' + fmtMoney(budget.materialTotal) + '</b>' +
      (appState.includeLabor ? '（含人工全案 <b>¥' + fmtMoney(budget.grandTotal) + '</b>）' : '') + '</span>' +
      '<button type="button" class="' + (audit.counts.fail || audit.counts.warn || audit.missingAlerts.length ? 'alertPill' : 'okPill') + '" id="jumpToAuditBtn">' +
      (audit.counts.fail ? audit.counts.fail + ' 项不符合，' : '') + (audit.counts.warn ? audit.counts.warn + ' 项要注意，' : '') + (audit.missingAlerts.length ? audit.missingAlerts.length + ' 个点位建议补，' : '') + (audit.counts.todo || 0) + ' 项等现场实测</button>';

    var jumpBtn = document.getElementById('jumpToAuditBtn');
    if (jumpBtn) jumpBtn.onclick = function () { activateRightTab('tabBtnAudit'); };
  }

  function switchRole(role) {
    appState.role = role === 'electrician' ? 'electrician' : 'homeowner';
    document.querySelectorAll('[data-role-btn]').forEach(function (b) {
      var active = b.getAttribute('data-role-btn') === appState.role;
      b.classList.toggle('active', active);
      b.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    /* 自动定位到该角色最核心的工作标签页 */
    if (appState.role === 'electrician') {
      activateRightTab('tabBtnPos');
      showToast('已切换至【水电工施工视角】：可直接查看分房间左右墙角弹线尺寸、配电箱空开图，并打印给工人的施工图');
    } else {
      activateRightTab('tabBtnBudget');
      showToast('已切换至【业主装修视角】：可以改户型、补点位、调损耗和单价，并打印给自己看的住户图');
    }
    saveAutoState();
  }

  function switchCanvasMode(mode) {
    appState.canvasMode = mode === '2d' ? '2d' : '3d';
    var h3d = document.getElementById('canvas3dHost');
    var h2d = document.getElementById('canvas2dHost');
    var bar2d = document.getElementById('editor2dToolbar');
    var hint = document.getElementById('viewportHint');
    document.querySelectorAll('[data-canvas-btn]').forEach(function (b) {
      var active = b.getAttribute('data-canvas-btn') === appState.canvasMode;
      b.classList.toggle('active', active);
      b.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    if (appState.canvasMode === '2d') {
      h3d.classList.add('hidden');
      h2d.classList.remove('hidden');
      bar2d.classList.remove('hidden');
      hint.textContent = '2D 平面：点击点位查看左右墙角距离并沿墙拖动 · 滚轮缩放 · 右键或空白处拖动平移';
      if (appState.editor2d) appState.editor2d.render();
    } else {
      h2d.classList.add('hidden');
      bar2d.classList.add('hidden');
      h3d.classList.remove('hidden');
      hint.textContent = '3D 实景：左键旋转 · 右键平移 · 滚轮缩放 · 点击管段或点位查看详情与距墙高度';
      if (appState.view3d && appState.view3d.resize) appState.view3d.resize();
    }
  }

  function selectPoint(pt) {
    appState.selectedPointId = pt ? pt.id : null;
    appState.selectedFurniture = null;
    appState.selectedOpening = null;
    if (pt) appState.selectedRoomId = pt.roomId;
    if (appState.view3d) appState.view3d.setSelectedPoint(appState.selectedPointId);
    if (appState.editor2d) appState.editor2d.setSelectedPoint(appState.selectedPointId);
    renderLeftInspector();
  }

  /* ==================== 左侧智能属性与工具面板 ==================== */
  function renderLeftInspector() {
    var box = document.getElementById('contextInspector');
    if (!box || !appState.house) return;

    /* 1. 若选中了点位：展示面向水电工与业主的“左右墙角弹线精调卡” */
    if (appState.selectedPointId) {
      var pt = appState.house.points.find(function (x) { return x.id === appState.selectedPointId; });
      var room = pt && appState.house.rooms.find(function (r) { return r.id === pt.roomId; });
      if (pt && room) {
        var m = ProductEngine.measurePointOnRoom(pt, room, appState.house, appState.rules);
        var km = ProductEngine.KIND_META[pt.kind] || { name: pt.kind };
        var lights = appState.house.points.filter(function (p) { return p.kind === 'light'; });
        var html = '<div class="inspectorCard">' +
          '<div class="inspHead"><strong>📍 点位定位精调</strong><span class="badgeBlue">' + esc(room.name + ' · ' + m.wallName) + '</span></div>' +
          '<div class="fieldRow"><label for="inspPtLabel">用途备注</label>' +
          '<input id="inspPtLabel" name="ptLabel" type="text" value="' + esc(pt.purpose || pt.label || km.name) + '"></div>';

        if (m.isCeiling) {
          html += '<div class="fieldGrid2">' +
            '<div><label for="inspWestMm">距西墙 (mm)</label><input id="inspWestMm" name="westMm" type="number" step="1" value="' + m.leftDistMm + '"></div>' +
            '<div><label for="inspSouthMm">距南墙 (mm)</label><input id="inspSouthMm" name="southMm" type="number" step="1" value="' + m.rightDistMm + '"></div>' +
            '</div>';
        } else {
          html += '<div class="fieldGrid2">' +
            '<div><label for="inspLeftMm">距左内角 (mm)</label><input id="inspLeftMm" name="leftMm" type="number" step="1" min="50" max="' + (m.wallLengthMm - 50) + '" value="' + m.leftDistMm + '"></div>' +
            '<div><label for="inspRightMm">距右内角 (mm)</label><input id="inspRightMm" name="rightMm" type="number" value="' + m.rightDistMm + '" readonly title="由墙总长自动算出"></div>' +
            '</div>';
        }
        html += '<div class="fieldRow"><label for="inspHeightMm">距地标高 (mm)</label>' +
          '<input id="inspHeightMm" name="heightMm" type="number" step="1" min="0" max="' + (appState.house.meta.ceilingHeight || 2800) + '" value="' + m.heightMm + '"></div>' +
          '<div class="quickPills">' +
          [300, 500, 650, 1100, 1300, 2200].map(function (h) {
            return '<button type="button" class="chipBtn" data-quick-h="' + h + '">' + h + '</button>';
          }).join('') +
          '</div>';

        if (pt.circuit) {
          var cOpts = [
            ['socket', '普通插座回路 (2.5mm²)'],
            ['kitchen', '厨房大功率专线 (4mm²)'],
            ['bathroom', '卫生间湿区漏保专线 (4mm²)'],
            ['fridge', '冰箱常电独立专线 (不断电)'],
            ['ac', '空调独立专线 (4mm²)'],
            ['appliance', '洗衣/烘干大功率专线 (4mm²)'],
            ['lighting', '照明回路 (2.5mm²)']
          ];
          html += '<div class="fieldRow" style="margin-top:6px"><label for="inspCircuit">所属回路</label><select id="inspCircuit" name="ptCircuit">' +
            cOpts.map(function (o) { return '<option value="' + o[0] + '"' + (pt.circuit === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') +
            '</select></div>';
        }

        if (pt.kind === 'switch' && lights.length) {
          html += '<div class="subLabel">控制灯具勾选（支持一开多控/双控）：</div><div class="lightBindList">' +
            lights.map(function (l) {
              var lRoom = appState.house.rooms.find(function (r) { return r.id === l.roomId; });
              var checked = Array.isArray(pt.controls) && pt.controls.indexOf(l.id) >= 0;
              return '<label class="chkCompact"><input type="checkbox" data-ctrl-light="' + esc(l.id) + '"' + (checked ? ' checked' : '') + '> ' +
                esc((lRoom ? lRoom.name : '') + ' ' + (l.label || l.id)) + '</label>';
            }).join('') + '</div>';
        }

        html += '<div class="btnRow" style="margin-top:8px">' +
          '<button type="button" class="primaryBtn sm" id="btnApplyPtEdit">保存点位修改</button>' +
          '<button type="button" class="dangerBtn sm" id="btnDelSelectedPt">删除点位</button>' +
          '</div></div>';
        box.innerHTML = html;

        box.querySelectorAll('[data-quick-h]').forEach(function (b) {
          b.onclick = function () {
            document.getElementById('inspHeightMm').value = b.getAttribute('data-quick-h');
            applyPointInspectorEdit(pt, room, m);
          };
        });
        box.querySelectorAll('[data-ctrl-light]').forEach(function (chk) {
          chk.onchange = function () {
            var lid = chk.getAttribute('data-ctrl-light');
            pt.controls = pt.controls || [];
            var i = pt.controls.indexOf(lid);
            if (chk.checked && i < 0) pt.controls.push(lid);
            if (!chk.checked && i >= 0) pt.controls.splice(i, 1);
            recomputeAndRender();
          };
        });
        document.getElementById('btnApplyPtEdit').onclick = function () { applyPointInspectorEdit(pt, room, m); };
        document.getElementById('btnDelSelectedPt').onclick = function () {
          appState.house.points = appState.house.points.filter(function (x) { return x.id !== pt.id; });
          appState.selectedPointId = null;
          recomputeAndRender();
        };
        return;
      }
    }

    /* 2. 若在 3D 中选中了管段 */
    if (appState.selectedSegmentId && appState.plan) {
      var seg = appState.plan.segments.find(function (s) { return s.id === appState.selectedSegmentId; });
      if (seg) {
        var sysNames = { cold: '冷水管', hot: '热水管', power: '强电线管', weak: '弱电网管', heating: '地暖盘管' };
        var surfNames = { ceiling: '吊顶内走顶', floor: '地面构造层', wall: '墙面竖向开槽' };
        box.innerHTML = '<div class="inspectorCard">' +
          '<div class="inspHead"><strong>🔧 管段详情 (' + esc(seg.id) + ')</strong><span class="badgeBlue">' + esc(sysNames[seg.system] || seg.system) + '</span></div>' +
          '<div class="kvCompact">' +
          '<span>管材规格</span><b>' + esc(seg.spec) + '</b>' +
          '<span>敷设位置</span><b>' + esc(surfNames[seg.surface] || seg.surface) + '</b>' +
          '<span>实算段长</span><b>' + fmtNum(seg.length, 0) + ' mm (' + fmtNum(seg.length / 1000, 2) + ' m)</b>' +
          '<span>标高范围</span><b>' + fmtNum(Math.min(seg.from[2], seg.to[2]), 0) + ' ~ ' + fmtNum(Math.max(seg.from[2], seg.to[2]), 0) + ' mm</b>' +
          '</div></div>';
        return;
      }
    }

    /* 2.5 若在 2D 中选中了家具或门窗 */
    if (appState.selectedFurniture && appState.selectedFurniture.item) {
      var sf = appState.selectedFurniture.item;
      var fb = FloorplanEngine.polyBounds(sf.polygon);
      box.innerHTML = '<div class="inspectorCard">' +
        '<div class="inspHead"><strong>🛋️ 家具/柜体调整</strong><span class="badgeBlue">' + (appState.selectedFurniture.listKind === 'fixed' ? '落地避让地暖' : '活动参考家具') + '</span></div>' +
        '<div class="fieldRow"><label for="furnNameInp">名称标注</label><input id="furnNameInp" name="furnName" type="text" value="' + esc(sf.label || sf.kind || '家具') + '"></div>' +
        '<div class="fieldGrid2">' +
        '<div><label for="furnWInp">宽度 (mm)</label><input id="furnWInp" name="furnW" type="number" step="1" min="300" max="8000" value="' + fb.w + '"></div>' +
        '<div><label for="furnHInp">深度 (mm)</label><input id="furnHInp" name="furnH" type="number" step="1" min="300" max="8000" value="' + fb.h + '"></div>' +
        '</div>' +
        '<div class="btnRow">' +
        '<button type="button" class="primaryBtn sm" id="btnApplyFurn">应用尺寸</button>' +
        '<button type="button" class="ghostBtn sm" id="btnRotateFurn">↻ 旋转90°</button>' +
        '<button type="button" class="dangerBtn sm" id="btnDeleteFurn">删除</button>' +
        '</div></div>';
      document.getElementById('btnApplyFurn').onclick = function () {
        var nw = Math.max(300, Number(document.getElementById('furnWInp').value) || fb.w);
        var nh = Math.max(300, Number(document.getElementById('furnHInp').value) || fb.h);
        sf.label = document.getElementById('furnNameInp').value.trim() || sf.label;
        sf.polygon = FloorplanEngine.rectPoly(fb.x, fb.y, nw, nh);
        appState.craftComparisonCache = null;
        recomputeAndRender();
      };
      document.getElementById('btnRotateFurn').onclick = function () {
        sf.polygon = FloorplanEngine.rectPoly(fb.x, fb.y, fb.h, fb.w);
        appState.craftComparisonCache = null;
        recomputeAndRender();
      };
      document.getElementById('btnDeleteFurn').onclick = function () {
        appState.house.fixedFurniture = (appState.house.fixedFurniture || []).filter(function (x) { return x.id !== sf.id; });
        appState.house.movableFurniture = (appState.house.movableFurniture || []).filter(function (x) { return x.id !== sf.id; });
        appState.selectedFurniture = null;
        appState.craftComparisonCache = null;
        recomputeAndRender();
      };
      return;
    }

    if (appState.selectedOpening) {
      var op = appState.selectedOpening;
      var curSpan = Math.round(Math.hypot(op.end[0] - op.start[0], op.end[1] - op.start[1]));
      var opRoom = appState.house.rooms.find(function (r) { return r.id === op.roomId; });
      var omid = ProductEngine.measurePointOnRoom({ kind: 'socket', mount: 'wall', position: [(op.start[0] + op.end[0]) / 2, (op.start[1] + op.end[1]) / 2] }, opRoom, appState.house, appState.rules);
      var curLeft = Math.max(0, Math.round(omid.leftDistMm - curSpan / 2));
      box.innerHTML = '<div class="inspectorCard">' +
        '<div class="inspHead"><strong>🚪 ' + (op.type === 'door' ? '房门洞口调整' : '窗户洞口调整') + '</strong><span class="badgeBlue">' + esc(op.id) + '</span></div>' +
        '<div class="fieldRow"><label for="opLeftInp">' + esc(opRoom.name + omid.wallName) + '，洞边距左内角 (mm)</label><input id="opLeftInp" name="opLeft" type="number" step="1" min="100" value="' + curLeft + '"></div>' +
        '<div class="fieldRow"><label for="opSpanInp">洞口净宽 (mm)</label><input id="opSpanInp" name="opSpan" type="number" step="1" min="600" max="5000" value="' + curSpan + '"></div>' +
        '<div class="btnRow">' +
        '<button type="button" class="primaryBtn sm" id="btnApplyOp">更新门窗</button>' +
        '<button type="button" class="dangerBtn sm" id="btnDeleteOp">删除该' + (op.type === 'door' ? '门' : '窗') + '</button>' +
        '</div></div>';
      document.getElementById('btnApplyOp').onclick = function () {
        var ns = readMm('opSpanInp', '洞口净宽', 600, Math.min(5000, omid.wallLengthMm - 200)); if (ns == null) return;
        var nl = readMm('opLeftInp', '洞边距左内角', 100, omid.wallLengthMm - 100 - ns); if (nl == null) return;
        var k = Math.abs(op.start[1] - op.end[1]) < 1 ? 0 : 1, dir = Math.sign(omid.rightCorner[k] - omid.leftCorner[k]);
        var p1 = omid.leftCorner[k] + dir * nl, p2 = p1 + dir * ns, twin = FloorplanEngine.openingTwin(appState.house, op);
        [op, twin].forEach(function (o) { /* 隔壁房间那一半门洞一起改 */
          if (!o) return;
          o.start = o.start.slice(); o.end = o.end.slice(); o.start[k] = Math.round(Math.min(p1, p2)); o.end[k] = Math.round(Math.max(p1, p2));
        });
        FloorplanEngine.rebuildWalls(appState.house, { autoDoors: false });
        recomputeAndRender();
      };
      document.getElementById('btnDeleteOp').onclick = function () {
        var mx = (op.start[0] + op.end[0]) / 2, my = (op.start[1] + op.end[1]) / 2;
        appState.house.openings = (appState.house.openings || []).filter(function (o) {
          var omx = (o.start[0] + o.end[0]) / 2, omy = (o.start[1] + o.end[1]) / 2;
          return Math.hypot(omx - mx, omy - my) > 260 || o.type !== op.type;
        });
        appState.selectedOpening = null;
        recomputeAndRender();
      };
      return;
    }

    /* 3. 若选中了房间（或默认显示当前房间尺寸编辑卡） */
    var activeRoom = (appState.selectedRoomId && appState.house.rooms.find(function (r) { return r.id === appState.selectedRoomId; })) || appState.house.rooms[0];
    if (activeRoom) {
      var rb = FloorplanEngine.polyBounds(activeRoom.polygon);
      var roomOpts = appState.house.rooms.map(function (r) {
        return '<option value="' + esc(r.id) + '"' + (r.id === activeRoom.id ? ' selected' : '') + '>' + esc(r.name) + '</option>';
      }).join('');
      box.innerHTML = '<div class="inspectorCard">' +
        '<div class="inspHead"><strong>🏠 房间尺寸与配置</strong>' +
        '<select id="quickRoomPicker" aria-label="选择要调整的房间" class="miniSelect">' + roomOpts + '</select></div>' +
        '<div class="fieldRow"><label for="rmEditName">房间名称</label><input id="rmEditName" name="rmName" type="text" value="' + esc(activeRoom.name) + '"></div>' +
        '<div class="fieldGrid2">' +
        '<div><label for="rmEditW">开间宽 (mm)</label><input id="rmEditW" name="rmW" type="number" step="1" min="1000" max="20000" value="' + Math.round(rb.w) + '"></div>' +
        '<div><label for="rmEditH">进深长 (mm)</label><input id="rmEditH" name="rmH" type="number" step="1" min="1000" max="20000" value="' + Math.round(rb.h) + '"></div>' +
        '</div>' +
        '<label class="chkCompact" style="margin:6px 0"><input type="checkbox" id="rmEditHeat"' + (activeRoom.heating ? ' checked' : '') + '> 本房间铺设水地暖</label>' +
        '<div class="btnRow">' +
        '<button type="button" class="primaryBtn sm" id="btnApplyRoomSize">应用尺寸</button>' +
        '<button type="button" class="ghostBtn sm" id="btnAutoRoomPts">✨ 智能配齐点位</button>' +
        '<button type="button" class="ghostBtn sm" id="btnOpenAddRoom">＋ 加房间</button>' +
        (appState.house.rooms.length > 1 ? '<button type="button" class="dangerBtn sm" id="btnDeleteRoom">删房间</button>' : '') +
        '</div></div>';

      document.getElementById('quickRoomPicker').onchange = function (ev) {
        appState.selectedRoomId = ev.target.value;
        renderLeftInspector();
        if (appState.editor2d) appState.editor2d.setSelectedRoom(appState.selectedRoomId);
      };
      document.getElementById('btnApplyRoomSize').onclick = function () {
        var newW = readMm('rmEditW', '开间宽', 1000, 20000); if (newW == null) return;
        var newH = readMm('rmEditH', '进深长', 1000, 20000); if (newH == null) return;
        activeRoom.name = document.getElementById('rmEditName').value.trim() || activeRoom.name;
        activeRoom.heating = document.getElementById('rmEditHeat').checked;
        var res = FloorplanEngine.resizeRoom(appState.house, activeRoom.id, newW, newH);
        appState.craftComparisonCache = null;
        var moved = recomputeAndRender();
        if (res.overlaps.length) showToast(res.overlaps[0].join(' 和 ') + ' 重叠了，请在 2D 图上把房间拖开', true);
        else if (!moved.length) showToast('已更新 ' + activeRoom.name + ' 为 ' + newW + '×' + newH + ' 毫米' + (res.pushed.length ? '，旁边的房间已跟着平移，墙厚不变' : ''));
        else showToast('已更新 ' + activeRoom.name + ' 为 ' + newW + '×' + newH + ' 毫米。' + movedText(moved), moved.some(function (q) { return q.failed; }));
      };
      document.getElementById('rmEditHeat').onchange = function (ev) {
        activeRoom.heating = ev.target.checked;
        appState.craftComparisonCache = null;
        recomputeAndRender();
      };
      document.getElementById('btnAutoRoomPts').onclick = function () {
        var n = FloorplanEngine.autoPopulateRoomPoints(appState.house, activeRoom.id);
        recomputeAndRender();
        showToast(n > 0 ? ('已为 ' + activeRoom.name + ' 补齐 ' + n + ' 个标准水电点位') : (activeRoom.name + ' 标准点位已齐全'));
      };
      document.getElementById('btnOpenAddRoom').onclick = openAddRoomDialog;
      var delRmBtn = document.getElementById('btnDeleteRoom');
      if (delRmBtn) {
        delRmBtn.onclick = function () {
          appState.house.rooms = appState.house.rooms.filter(function (r) { return r.id !== activeRoom.id; });
          appState.house.points = appState.house.points.filter(function (p) { return p.roomId !== activeRoom.id; });
          appState.house.fixedFurniture = (appState.house.fixedFurniture || []).filter(function (f) { return f.roomId !== activeRoom.id; });
          appState.house.movableFurniture = (appState.house.movableFurniture || []).filter(function (f) { return f.roomId !== activeRoom.id; });
          appState.selectedRoomId = appState.house.rooms[0] ? appState.house.rooms[0].id : null;
          FloorplanEngine.rebuildWalls(appState.house);
          recomputeAndRender();
        };
      }
    }
  }

  function applyPointInspectorEdit(pt, room, m) {
    var pos = pt.position, left, west, south;
    if (m.isCeiling) {
      var rb = FloorplanEngine.polyBounds(room.polygon);
      west = readMm('inspWestMm', '距西墙', 150, rb.w - 150); if (west == null) return;
      south = readMm('inspSouthMm', '距南墙', 150, rb.h - 150); if (south == null) return;
      pos = [rb.x + west, rb.y + south];
    } else if (m.leftCorner && m.rightCorner) {
      left = readMm('inspLeftMm', '距左内角', 50, m.wallLengthMm - 50); if (left == null) return;
      pos = [0, 1].map(function (k) { return Math.round(m.leftCorner[k] + (m.rightCorner[k] - m.leftCorner[k]) * left / m.wallLengthMm); });
    }
    pt.position = pos;
    pt.purpose = document.getElementById('inspPtLabel').value.trim();
    var hVal = Number(document.getElementById('inspHeightMm').value);
    if (isFinite(hVal) && hVal >= 0) pt.height = Math.round(hVal);
    var cSel = document.getElementById('inspCircuit');
    if (cSel) {
      pt.circuit = cSel.value;
      if (pt.circuit === 'bathroom') pt.circuitGroup = room.id;
      else if (pt.circuit === 'fridge' || pt.circuit === 'ac' || pt.circuit === 'appliance') pt.circuitGroup = '1';
    }
    var moved = recomputeAndRender(), own = moved.find(function (q) { return q.id === pt.id; });
    if (own && !own.failed) {
      var now = ProductEngine.measurePointOnRoom(pt, room, appState.house, appState.rules);
      showToast('距左角 ' + left + ' 放不下（压着门窗、墙角或离花洒太近），已挪到 ' + now.leftDistMm, true);
    } else if (!moved.length) showToast('已保存：' + (m.isCeiling ? '距西墙 ' + west + '，距南墙 ' + south : '距左角 ' + left + '，离地 ' + pt.height) + ' 毫米');
  }

  function renderPointPalette() {
    var host = document.getElementById('pointPalette');
    if (!host) return;
    var groups = [
      { key: 'power', title: '强电插座' },
      { key: 'switch', title: '开关照明' },
      { key: 'water', title: '给水龙头' },
      { key: 'weak', title: '弱电/电箱/地暖' }
    ];
    var html = '';
    groups.forEach(function (g) {
      var items = FloorplanEngine.POINT_PRESETS.filter(function (p) {
        if (g.key === 'weak') return p.category === 'weak' || p.category === 'device' || p.category === 'heating';
        return p.category === g.key;
      });
      html += '<div class="paletteGroup"><div class="paletteTitle">' + esc(g.title) + '</div><div class="paletteGrid">';
      items.forEach(function (p) {
        html += '<button type="button" class="presetPill" data-preset="' + esc(p.presetId) + '" title="' + esc(p.note) + '">' + esc(p.short) + '</button>';
      });
      html += '</div></div>';
    });
    host.innerHTML = html;

    host.querySelectorAll('[data-preset]').forEach(function (btn) {
      btn.onclick = function () {
        var pid = btn.getAttribute('data-preset');
        var preset = FloorplanEngine.POINT_PRESETS.find(function (x) { return x.presetId === pid; });
        if (!preset) return;
        var already = btn.classList.contains('active');
        host.querySelectorAll('[data-preset]').forEach(function (b) { b.classList.remove('active'); });
        if (already) {
          if (appState.editor2d) appState.editor2d.setTool('select', null);
          if (appState.view3d) appState.view3d.setMode('select');
          return;
        }
        btn.classList.add('active');
        /* 自动切换到更易精准落点的 2D 平面视图进行点选放置 */
        if (appState.canvasMode !== '2d') switchCanvasMode('2d');
        appState.editor2d.setTool('place-point', preset);
        showToast('点击房间墙面即可放置【' + preset.label + '】（再次点击按钮退出放置）');
      };
    });
  }

  /* ==================== 右侧面板 Tab 1：买料与花费 ==================== */
  function pcConfig() {
    var p = appState.rules.procurement = appState.rules.procurement || {};
    p.waste = p.waste || {}; p.items = p.items || {}; p.custom = p.custom || [];
    return p;
  }
  /* 改完一格后稍后再重画，按 Tab 跳到下一格时焦点不会丢 */
  function refreshBudgetSoon(keepCompare) {
    if (!keepCompare) appState.craftComparisonCache = null;
    setTimeout(function () {
      var key = document.activeElement && document.activeElement.getAttribute && document.activeElement.getAttribute('data-fk');
      recomputeAndRender(true);
      if (key) { var el = document.querySelector('[data-fk="' + key + '"]'); if (el) { el.focus(); if (el.select) el.select(); } }
    }, 0);
  }

  function renderBudgetTab() {
    var host = document.getElementById('paneBudgetInner');
    if (!host || !appState.plan) return;
    var budget = ProductEngine.buildFullBudget(appState.house, appState.rules, appState.plan, FloorplanEngine, { includeLabor: appState.includeLabor });
    var pc = budget.procurement, cfg = pc.config, view = appState.budgetView === 'book' ? 'book' : 'calc';

    if (!appState.craftComparisonCache) {
      appState.craftComparisonCache = ProductEngine.compareCraftSchemes(PlannerCore, FloorplanEngine, appState.house, appState.rules, appState.enableHeating);
    }

    var html = '<div class="summaryCards">' +
      '<div class="statCard primary"><span class="scLabel">' + (appState.includeLabor ? '材料加人工' : '只算材料') + '</span>' +
      '<strong class="scVal">¥ ' + fmtMoney(budget.grandTotal) + '</strong>' +
      '<small>建筑面积每平方米约 ¥' + budget.perGrossM2 + '。单价是示例参考价，请改成你的报价。</small></div>' +
      '<div class="statCard"><span class="scLabel">材料</span><strong class="scVal">¥ ' + fmtMoney(budget.materialTotal) + '</strong>' +
      '<small>其中多备的料约 ¥' + fmtMoney(pc.spareCost) + '</small>' +
      '<label class="chkCompact" style="margin-top:4px"><input type="checkbox" id="chkIncludeLabor"' + (appState.includeLabor ? ' checked' : '') + '> 计入人工 ¥' + fmtMoney(budget.laborTotal) + '</label></div>' +
      '</div>';

    /* 损耗设置 */
    html += '<div class="wasteBox"><div class="wasteHead"><b>多买多少备用</b><div class="segBtns" role="group" aria-label="损耗预设">' +
      Object.keys(Procurement.PRESETS).map(function (k) { var p = Procurement.PRESETS[k]; return '<button type="button" data-waste-preset="' + k + '"' + (cfg.preset === k ? ' class="active" aria-pressed="true"' : ' aria-pressed="false"') + ' title="' + esc(p.hint) + '">' + esc(p.label) + '</button>'; }).join('') + '</div></div>' +
      '<p class="subNote">' + esc(Procurement.PRESETS[cfg.preset].hint) + '。算法：图上用量 × (1 + 损耗)，再凑成整根整卷。比如电线图上用 100 米，按 ' + cfg.waste.wire + '% 就要买 ' + fmtNum(100 + Number(cfg.waste.wire), 1) + ' 米。</p>' +
      '<div class="wasteGrid">' + Object.keys(Procurement.WASTE_LABEL).map(function (k) {
        return '<label>' + esc(Procurement.WASTE_LABEL[k]) + '<span><input type="number" min="0" max="100" step="1" inputmode="decimal" data-fk="w-' + k + '" data-waste-cls="' + k + '" value="' + cfg.waste[k] + '">%</span></label>';
      }).join('') + '</div>' +
      '<label class="chkCompact"><input type="checkbox" id="chkLoose"' + (cfg.loose ? ' checked' : '') + '> 电线和网线可以按米零剪，不用整卷买</label></div>';

    /* 三种走线工艺比价 */
    html += '<div class="sectionSubTitle">三种走线方式比一比，点一下就切换</div><div class="craftCompareGrid">';
    appState.craftComparisonCache.forEach(function (c) {
      var active = c.mode === appState.craftMode;
      html += '<button type="button" class="craftCard' + (active ? ' active' : '') + '" data-switch-craft="' + esc(c.mode) + '" aria-pressed="' + (active ? 'true' : 'false') + '">' +
        '<div class="ccTop"><b>' + esc(c.title) + '</b></div>' +
        '<div class="ccPrice">¥ ' + fmtMoney(appState.includeLabor ? c.grandTotal : c.materialTotal) + '</div>' +
        '<div class="ccMeta">地面要留 ' + c.floorMm + 'mm<br>' + (c.ceilMm ? '吊顶要留 ' + c.ceilMm + 'mm' : '水管不占吊顶') + '<br>' + esc(c.pros || '') + '</div>' +
        '</button>';
    });
    html += '</div>';

    /* 报价核对 */
    var quoteVal = Number(appState.contractorQuote), quoteFeedback = '';
    if (appState.contractorQuote !== '' && isFinite(quoteVal) && quoteVal > 0) {
      var diff = quoteVal - budget.grandTotal, pct = Math.round((diff / Math.max(1, budget.grandTotal)) * 100);
      if (pct > 25) quoteFeedback = '<div class="quoteAlert warn">比这里算的高 <b>¥' + fmtMoney(diff) + '（' + pct + '%）</b>。让对方逐项列出米数和单价，重点对三样：同一条槽有没有算两次、电线米数是不是比清单多很多、底盒和打孔是不是另收钱。</div>';
      else if (pct < -20) quoteFeedback = '<div class="quoteAlert warn">比这里算的低 <b>¥' + fmtMoney(Math.abs(diff)) + '（' + Math.abs(pct) + '%）</b>。先问清楚漏了哪些项目，合同里写明电线水管品牌、规格和增项上限。</div>';
      else quoteFeedback = '<div class="quoteAlert ok">和这里算的差 <b>' + (pct >= 0 ? '+' : '') + pct + '%</b>，比较接近。可以把下面的清单附在合同后面。</div>';
      quoteFeedback += '<p class="subNote">比较的前提是下面的单价已经换成当地价格。</p>';
    }
    html += '<details class="pitfallBox"' + (appState.contractorQuote ? ' open' : '') + '><summary>核对装修公司或工长的报价</summary>' +
      '<div class="pitfallInner"><div class="fieldRow"><label for="inpContractorQuote">对方总报价（元）</label>' +
      '<input id="inpContractorQuote" name="contractorQuote" type="number" inputmode="decimal" placeholder="例如 32000" value="' + esc(appState.contractorQuote) + '"></div>' + quoteFeedback + '</div></details>';

    /* 材料表：算料 / 记账 两种看法 */
    html += '<div class="wasteHead" style="margin:4px 0 7px"><b>材料清单</b><div class="segBtns" role="group" aria-label="材料表看法">' +
      '<button type="button" data-budget-view="calc"' + (view === 'calc' ? ' class="active"' : '') + '>算料</button>' +
      '<button type="button" data-budget-view="book"' + (view === 'book' ? ' class="active"' : '') + '>已买记账</button></div></div>';
    if (view === 'book' && pc.paidCount) html += '<div class="quoteAlert ok" style="margin:0 0 8px">已填实付 ' + pc.paidCount + ' 项，共 ¥' + fmtMoney(pc.paidTotal) + '，这几项原来估 ¥' + fmtMoney(pc.paidBudget) + '。</div>';
    html += '<div tabindex="0" role="region" aria-label="材料清单" class="table-wrapper"><table class="prodTable buyTable"><thead><tr>' +
      (view === 'calc' ? '<th class="l">材料</th><th>图上用量</th><th>损耗%</th><th>应买</th><th class="l">去店里买</th><th>单价</th><th>金额</th>' : '<th class="l">材料</th><th>每根/每卷</th><th>要买</th><th>已买</th><th>还差</th><th>实付(元)</th>') + '</tr></thead><tbody>';
    budget.groups.forEach(function (g) {
      html += '<tr class="catRow"><th class="l" colspan="' + (view === 'calc' ? 5 : 4) + '">' + esc(g.title) + '</th><th colspan="2">¥' + fmtMoney(g.subtotal) + '</th></tr>';
      g.items.forEach(function (r) {
        var isCustom = r.group === 'custom', cIdx = isCustom ? cfg.custom.findIndex(function (c, i) { return 'custom-' + (c.id || i) === r.key; }) : -1;
        var nm = '<td class="l"><b>' + esc(r.name) + '</b>' + (r.spec ? ' ' + esc(r.spec) : '') + (r.note ? '<div class="subNote">' + esc(r.note) + '</div>' : '') + (isCustom ? '<button type="button" class="linkBtn" data-del-custom="' + cIdx + '">删除</button>' : '') + '</td>';
        function inp(field, val, step, extra) { return '<input type="number" class="priceInput" min="0" step="' + step + '" inputmode="decimal" data-fk="' + field + '-' + esc(r.key) + '" data-item-key="' + esc(r.key) + '" data-item-field="' + field + '"' + (isCustom ? ' data-custom="' + cIdx + '"' : '') + ' aria-label="' + esc(r.name + (r.spec || '') + (extra || '')) + '" value="' + (val == null ? '' : val) + '">'; }
        if (view === 'calc') {
          html += '<tr>' + nm + '<td>' + fmtNum(r.need, 1) + ' ' + esc(r.unit) + '</td><td>' + (r.group === 'labor' ? '' : inp('waste', r.wastePct, 1, '损耗')) + '</td><td class="numStrong">' + fmtNum(r.shouldBuy, 1) + '</td><td class="l"><b>' + esc(r.packText) + '</b>' + (r.left > 0.05 ? '<div class="subNote">余 ' + fmtNum(r.left, 1) + ' ' + esc(r.unit) + '</div>' : '') + '</td><td>' + inp('price', r.price, 0.1, '单价') + '</td><td class="numStrong">' + fmtMoney(r.amount) + '</td></tr>';
        } else {
          var lack = r.bought == null ? null : Math.max(0, r.buy - r.bought), canPack = r.unit === '米' || r.unit === '㎡' || /^clip/.test(r.key);
          html += '<tr>' + nm + '<td>' + (canPack && !/^PE-RT/.test(r.key) && r.group !== 'labor' ? inp('pack', r.packSize, 0.01, '每包数量') : '') + '</td><td class="numStrong">' + fmtNum(r.buy, 1) + ' ' + esc(r.unit) + '</td><td>' + inp('bought', r.bought, 0.1, '已买数量') + '</td><td>' + (lack == null ? '' : lack > 0.05 ? '<b class="lack">' + fmtNum(lack, 1) + '</b>' : '够了') + '</td><td>' + inp('paid', r.paid, 0.1, '实付金额') + '</td></tr>';
        }
      });
    });
    html += '</tbody></table></div>';

    html += '<form id="customItemForm" class="customForm"><b>加一项自己的材料或费用</b><div class="customGrid">' +
      '<label>名称<input name="name" type="text" required placeholder="例如 垃圾清运"></label><label>单位<input name="unit" type="text" value="项"></label>' +
      '<label>实际用量<input name="need" type="number" min="0" step="0.1" value="1" required></label><label>损耗%<input name="waste" type="number" min="0" step="1" value="0"></label>' +
      '<label>每包数量<input name="pack" type="number" min="0.01" step="0.01" value="1"></label><label>单价(元)<input name="price" type="number" min="0" step="0.1" required></label>' +
      '</div><div class="btnRow"><button type="submit" class="primaryBtn sm">加进清单</button><button type="button" class="ghostBtn sm" id="btnResetProcurement">损耗和单价恢复默认</button></div></form>' +
      '<p class="subNote" style="margin-top:8px">没算在里面：回填找平、吊顶、灯具、洁具、热水器、壁挂炉、垃圾清运。需要的话自己加进来。</p>';
    host.innerHTML = html;

    var chkLab = document.getElementById('chkIncludeLabor');
    chkLab.onchange = function () { appState.includeLabor = chkLab.checked; renderTopMetrics(); renderBudgetTab(); saveAutoState(); };
    document.getElementById('chkLoose').onchange = function (ev) { pcConfig().loose = ev.target.checked; refreshBudgetSoon(); };
    host.querySelectorAll('[data-waste-preset]').forEach(function (b) { b.onclick = function () { var p = pcConfig(); p.preset = b.getAttribute('data-waste-preset'); p.waste = {}; refreshBudgetSoon(); }; });
    host.querySelectorAll('[data-budget-view]').forEach(function (b) { b.onclick = function () { appState.budgetView = b.getAttribute('data-budget-view'); renderBudgetTab(); }; });
    host.querySelectorAll('[data-waste-cls]').forEach(function (el) {
      el.onchange = function () { var v = Number(el.value); if (el.value === '' || !isFinite(v) || v < 0 || v > 100) { showToast('损耗请填 0 到 100', true); renderBudgetTab(); return; } pcConfig().waste[el.getAttribute('data-waste-cls')] = v; refreshBudgetSoon(); };
    });
    host.querySelectorAll('[data-item-field]').forEach(function (el) {
      el.onchange = function () {
        var f = el.getAttribute('data-item-field'), k = el.getAttribute('data-item-key'), v = el.value === '' ? null : Number(el.value), p = pcConfig();
        if (v != null && (!isFinite(v) || v < 0 || (f === 'pack' && v <= 0))) { showToast('请填不小于 0 的数', true); renderBudgetTab(); return; }
        var ci = el.getAttribute('data-custom'), target = ci != null && (f === 'price' || f === 'waste' || f === 'pack') ? p.custom[Number(ci)] : (p.items[k] = p.items[k] || {});
        if (v == null) delete target[f]; else target[f] = v;
        refreshBudgetSoon(f === 'bought' || f === 'paid');
      };
    });
    host.querySelectorAll('[data-del-custom]').forEach(function (b) { b.onclick = function () { pcConfig().custom.splice(Number(b.getAttribute('data-del-custom')), 1); refreshBudgetSoon(); }; });
    document.getElementById('customItemForm').onsubmit = function (ev) {
      ev.preventDefault(); var d = new FormData(ev.target);
      pcConfig().custom.push({ id: Date.now().toString(36), name: String(d.get('name')).trim(), unit: String(d.get('unit')).trim() || '项', need: Number(d.get('need')) || 0, waste: Number(d.get('waste')) || 0, pack: Number(d.get('pack')) || 1, price: Number(d.get('price')) || 0 });
      refreshBudgetSoon(); showToast('已加进清单');
    };
    document.getElementById('btnResetProcurement').onclick = function () {
      if (!confirm('损耗、单价、每包数量恢复默认？已买数量、实付和自己加的项目会保留。')) return;
      var p = pcConfig(); p.preset = 'safe'; p.waste = {}; p.loose = false;
      Object.keys(p.items).forEach(function (k) { ['waste', 'price', 'pack'].forEach(function (f) { delete p.items[k][f]; }); });
      appState.rules.prices = FloorplanEngine.createProductionRules(appState.craftMode).prices;
      refreshBudgetSoon();
    };
    host.querySelectorAll('[data-switch-craft]').forEach(function (btn) {
      btn.onclick = function () {
        appState.craftMode = btn.getAttribute('data-switch-craft');
        var selCraft = document.getElementById('craftSelect'); if (selCraft) selCraft.value = appState.craftMode;
        recomputeAndRender();
      };
    });
    var qInp = document.getElementById('inpContractorQuote');
    qInp.onchange = function () { appState.contractorQuote = qInp.value.trim(); renderBudgetTab(); saveAutoState(); };
  }

  /* ==================== 右侧面板 Tab 2：水电工分房间弹线定位表 ==================== */
  function renderPositioningTab() {
    var host = document.getElementById('panePosInner');
    if (!host || !appState.plan) return;
    var pos = ProductEngine.buildPositioningSchedule(appState.house, appState.rules, appState.plan);
    var t = pos.totals;

    var html = '<div class="posGuideBanner">👷 <b>现场弹线口诀</b>：站在该房间内<b>面向目标墙面</b>，卷尺从<b>左手内墙角</b>量【左距】，或从<b>右手内墙角</b>量【右距】复核（左距+右距=墙净长）。点击任意行可在画布高亮定位。</div>';
    html += '<div class="chipSummaryRow">' +
      '<span>86暗盒 <b>' + t.box86Count + '</b>个</span>' +
      '<span>防溅盒 <b>' + t.splashBoxCount + '</b>个</span>' +
      '<span>连体内丝弯 <b>' + t.mixedTapCount + '</b>副</span>' +
      '<span>单内丝弯 <b>' + t.singleTapCount + '</b>个</span>' +
      '<span>开关 <b>' + t.switchCount + '</b>个</span>' +
      '<span>灯位 <b>' + t.lightCount + '</b>个</span>' +
      '</div>';

    /* 房间筛选条 */
    html += '<div class="filterBar"><select id="posRoomFilter" aria-label="按房间筛选定位表">' +
      '<option value="ALL">全部房间 (' + pos.rooms.length + '间)</option>' +
      pos.rooms.map(function (r) {
        return '<option value="' + esc(r.roomId) + '"' + (appState.posRoomFilter === r.roomId ? ' selected' : '') + '>' + esc(r.roomName + ' (' + r.rows.length + '点)') + '</option>';
      }).join('') + '</select>' +
      '<select id="posSysFilter" aria-label="按工种筛选定位表">' +
      '<option value="ALL"' + (appState.posSysFilter === 'ALL' ? ' selected' : '') + '>全部水电点位</option>' +
      '<option value="elec"' + (appState.posSysFilter === 'elec' ? ' selected' : '') + '>仅看电工 (强弱电/灯控)</option>' +
      '<option value="water"' + (appState.posSysFilter === 'water' ? ' selected' : '') + '>仅看水工 (冷热水/分水器)</option>' +
      '</select></div>';

    html += '<div tabindex="0" role="region" aria-label="分房间水电点位弹线定位表" class="table-wrapper"><table class="prodTable posTable">' +
      '<thead><tr><th class="l">编号 / 点位</th><th>墙面</th><th>面向墙定位 (mm)</th><th>标高</th><th class="l">暗盒/配件与工艺</th></tr></thead><tbody>';

    pos.rooms.forEach(function (rm) {
      if (appState.posRoomFilter !== 'ALL' && rm.roomId !== appState.posRoomFilter) return;
      var filtered = rm.rows.filter(function (r) {
        if (appState.posSysFilter === 'elec') return r.system === 'power' || r.system === 'weak';
        if (appState.posSysFilter === 'water') return r.system === 'cold' || r.system === 'hot' || r.system === 'heating';
        return true;
      });
      if (!filtered.length) return;
      html += '<tr class="catRow"><th class="l" colspan="5">📍 ' + esc(rm.roomName) + '（净尺寸 ' + esc(rm.sizeText) + ' · ' + filtered.length + ' 个点位）</th></tr>';
      filtered.forEach(function (r) {
        var selCls = appState.selectedPointId === r.pointId ? ' class="rowSelected"' : '';
        html += '<tr' + selCls + ' data-focus-pt="' + esc(r.pointId) + '" style="cursor:pointer">' +
          '<td class="l"><b>' + esc(r.code) + '</b> ' + esc(r.kindName) + '<div class="subNote">' + esc(r.circuitCode) + '</div></td>' +
          '<td><span class="wallTag">' + esc(r.wallName) + '</span></td>' +
          '<td class="numStrong">' + (r.wallName === '顶面' ? esc(r.positionText) : ('左 <b>' + r.leftDistMm + '</b> / 右 ' + r.rightDistMm)) + '</td>' +
          '<td><b>' + r.heightMm + '</b></td>' +
          '<td class="l">' + esc(r.boxSpec) + '<div class="subNote">' + esc(r.note) + '</div></td>' +
          '</tr>';
      });
    });
    html += '</tbody></table></div>';
    host.innerHTML = html;

    document.getElementById('posRoomFilter').onchange = function (ev) { appState.posRoomFilter = ev.target.value; renderPositioningTab(); };
    document.getElementById('posSysFilter').onchange = function (ev) { appState.posSysFilter = ev.target.value; renderPositioningTab(); };
    host.querySelectorAll('[data-focus-pt]').forEach(function (tr) {
      tr.onclick = function () {
        var pid = tr.getAttribute('data-focus-pt');
        var pt = appState.house.points.find(function (x) { return x.id === pid; });
        if (pt) {
          selectPoint(pt);
          renderPositioningTab();
        }
      };
    });
  }

  /* ==================== 右侧面板 Tab 3：强电箱空开接线图 & 地暖分水器下料表 ==================== */
  function renderPanelTab() {
    var host = document.getElementById('panePanelInner');
    if (!host || !appState.plan) return;
    var panel = ProductEngine.buildPanelSchedule(appState.house, appState.rules, appState.plan);

    var html = '<div class="panelDiagramBox">' +
      '<div class="pdHeader"><strong>⚡ ' + esc(panel.recommendedBox) + '</strong><span>总进线：' + esc(panel.mainSwitch) + '</span></div>' +
      '<div class="breakerRail">' +
      '<div class="breakerModule main"><span>总开</span><b>2P</b><small>过欠压</small></div>' +
      panel.circuits.map(function (c) {
        return '<div class="breakerModule ' + (c.hasRcd ? 'rcd' : 'mcb') + '" title="' + esc(c.name + ' · ' + c.breaker) + '">' +
          '<span>' + esc(c.code) + '</span><b>' + esc(c.wireSpec.replace('BV-', '') + '²') + '</b><small>' + (c.hasRcd ? '漏保' : '微断') + '</small></div>';
      }).join('') +
      '</div></div>';

    html += '<div tabindex="0" role="region" aria-label="配电箱各回路空开与线缆明细表" class="table-wrapper"><table class="prodTable">' +
      '<thead><tr><th class="l">回路编号与名称</th><th class="l">断路器 / 漏保选型</th><th>线径/穿管</th><th>管长m</th><th>电流A</th><th>能承受A</th><th>压降%</th><th>点位</th></tr></thead><tbody>';
    panel.circuits.forEach(function (c) {
      html += '<tr>' +
        '<td class="l"><b>' + esc(c.code + ' ' + c.name) + '</b></td>' +
        '<td class="l">' + esc(c.breaker) + '</td>' +
        '<td>' + esc(c.wireSpec + ' / ' + c.conduitSpec) + '</td>' +
        '<td>' + fmtNum(c.conduitM, 1) + '</td>' +
        '<td class="numStrong">' + (c.calc ? c.calc.Ib : '—') + '</td><td>' + (c.calc ? c.calc.Iz : '—') + '</td><td>' + (c.calc ? c.calc.dropPct : '—') + '</td>' +
        '<td>' + c.pointCount + '</td>' +
        '</tr>';
    });
    html += '</tbody></table></div>';

    if (panel.manifolds.length) {
      html += '<div class="sectionSubTitle" style="margin-top:14px">地暖每一路剪多长、阀门开多大</div>';
      panel.manifolds.forEach(function (m) {
        html += '<div class="subNote" style="margin-bottom:6px">📍 <b>' + esc(m.location) + '</b> · ' + m.branchCount + ' 路支管 · 最短 ' + m.minLenM + 'm ~ 最长 ' + m.maxLenM + 'm</div>';
        html += '<div tabindex="0" role="region" aria-label="地暖分集水器各环路下料表" class="table-wrapper"><table class="prodTable">' +
          '<thead><tr><th class="l">支路 / 供暖房间</th><th>间距</th><th>盘管净长</th><th>往返引管</th><th>一整根剪多长</th><th>流量L/h</th><th>开度</th></tr></thead><tbody>';
        m.loops.forEach(function (l) {
          html += '<tr>' +
            '<td class="l"><b>第' + l.loopNo + '路 · ' + esc(l.roomName) + '</b></td>' +
            '<td>' + l.spacingMm + 'mm</td>' +
            '<td>' + fmtNum(l.coilM, 1) + 'm</td>' +
            '<td>' + fmtNum(l.leadM, 1) + 'm</td>' +
            '<td class="numStrong">' + fmtNum(l.totalM, 1) + 'm</td>' +
            '<td>' + l.flowLh + '</td><td><span class="valveBadge">' + l.valveOpeningPct + '%</span></td>' +
            '</tr>';
        });
        html += '</tbody></table></div>';
      });

      if (panel.heatingRollCuts.length) {
        html += '<div class="rollCutBox"><b>整卷怎么分，每路一根到底：</b><ul>' +
          panel.heatingRollCuts.map(function (rc) {
            return '<li><b>第 ' + rc.rollNo + ' 卷（整卷 ' + rc.stockM + 'm）</b>：切 ' + esc(rc.cutsText) + ' ＝ 共用 ' + rc.usedM + 'm，卷尾余料 ' + rc.remnantM + 'm</li>';
          }).join('') + '</ul></div>';
      }
    }
    host.innerHTML = html;
  }

  /* ==================== 右侧面板 Tab 4：防后悔漏项体检 + 隐蔽工程完工验收打卡 ==================== */
  function renderAuditTab() {
    var host = document.getElementById('paneAuditInner');
    if (!host || !appState.plan) return;
    var audit = ProductEngine.auditDesign(appState.house, appState.rules, appState.plan);

    var html = '<div class="sectionSubTitle">一、容易漏的点位</div>';
    if (!audit.missingAlerts.length) {
      html += '<div class="quoteAlert ok">马桶、冰箱、水槽下、弱电箱、卧室双控、空调这几类点位都有了。</div>';
    } else {
      audit.missingAlerts.forEach(function (a, idx) {
        html += '<div class="auditItem warn">' +
          '<div class="aiBody"><b>[' + esc(a.roomName) + '] ' + esc(a.title) + '</b><p>' + esc(a.reason) + '</p></div>' +
          '<button type="button" class="primaryBtn sm" data-autofix="' + idx + '">＋ 一键补齐</button>' +
          '</div>';
      });
    }

    var ST = { pass: '通过', warn: '注意', fail: '不符合', todo: '待实测' }, order = { fail: 0, warn: 1, todo: 2, pass: 3 };
    html += '<div class="sectionSubTitle" style="margin-top:14px">二、按国标和实际尺寸逐项核对</div>' +
      '<p class="subNote" style="margin:0 0 8px">通过 ' + audit.counts.pass + '，注意 ' + audit.counts.warn + '，不符合 ' + audit.counts.fail + '，待实测 ' + audit.counts.todo + '。“通过”指按当前图纸和参数算出来符合，不代替现场验收和持证人员签字。</p>';
    ['空间', '电', '水', '暖'].forEach(function (grp) {
      var it = audit.codeChecks.filter(function (c) { return c.group === grp; }).sort(function (a, b) { return order[a.status] - order[b.status]; });
      if (!it.length) return;
      html += '<div class="chkGroup">' + grp + '</div>';
      it.forEach(function (c) {
        html += '<div class="auditItem ' + c.status + '"><div class="aiBody"><b><span class="stTag ' + c.status + '">' + ST[c.status] + '</span>' + esc(c.title) + '</b><p>' + esc(c.detail) +
          (c.url ? ' <a href="' + esc(c.url) + '" target="_blank" rel="noopener">' + esc(c.ref) + '</a>' : '') + '</p></div></div>';
      });
    });

    /* 现场完工验收打卡清单 */
    var doneCount = ACCEPTANCE_ITEMS.filter(function (it) { return !!appState.acceptanceChecks[it.id]; }).length;
    html += '<div class="sectionSubTitle" style="margin-top:14px">三、封墙前验收 (' + doneCount + '/' + ACCEPTANCE_ITEMS.length + ')</div>' +
      '<div class="fieldGrid2" style="margin-bottom:8px">' +
      '<div><label for="accWaterMpa">实测给水打压 (MPa)</label><input id="accWaterMpa" name="waterMpa" type="text" inputmode="decimal" placeholder="填压力表读数" value="' + esc(appState.waterPressureMpa) + '"></div>' +
      '<div><label for="accHeatMpa">实测地暖保压 (MPa)</label><input id="accHeatMpa" name="heatMpa" type="text" inputmode="decimal" placeholder="填压力表读数" value="' + esc(appState.heatPressureMpa) + '"></div>' +
      '</div><div class="acceptanceList">';

    ACCEPTANCE_ITEMS.forEach(function (it) {
      var chk = !!appState.acceptanceChecks[it.id];
      html += '<label class="accRow' + (chk ? ' done' : '') + '"><input type="checkbox" data-acc-id="' + esc(it.id) + '"' + (chk ? ' checked' : '') + '>' +
        '<span>' + esc(it.title) + '</span></label>';
    });
    html += '</div><div class="btnRow" style="margin-top:10px">' +
      '<button type="button" class="primaryBtn" id="btnPrintScheduleSheet">打开验收单图纸</button>' +
      '</div>';

    host.innerHTML = html;

    host.querySelectorAll('[data-autofix]').forEach(function (btn) {
      btn.onclick = function () {
        var a = audit.missingAlerts[Number(btn.getAttribute('data-autofix'))];
        if (!a || !a.fix) return;
        var rm = appState.house.rooms.find(function (r) { return r.id === a.fix.roomId; });
        var rb = rm ? FloorplanEngine.polyBounds(rm.polygon) : null;
        var pos = rb ? FloorplanEngine.snapPointToRoomBox(a.fix.position, { x0: rb.x, y0: rb.y, x1: rb.x1, y1: rb.y1 }) : a.fix.position;
        var seq = 1;
        while (appState.house.points.some(function (p) { return p.id === 'FIX_' + seq; })) seq++;
        var newPt = Object.assign({}, a.fix, { id: 'FIX_' + seq, mount: 'wall', position: pos });
        appState.house.points.push(newPt);
        appState.craftComparisonCache = null;
        selectPoint(newPt);
        recomputeAndRender();
        showToast('已自动补齐：' + a.title);
      };
    });

    host.querySelectorAll('[data-acc-id]').forEach(function (chk) {
      chk.onchange = function () {
        appState.acceptanceChecks[chk.getAttribute('data-acc-id')] = chk.checked;
        saveAutoState();
        renderAuditTab();
      };
    });
    var wMpa = document.getElementById('accWaterMpa');
    var hMpa = document.getElementById('accHeatMpa');
    if (wMpa) wMpa.onchange = function () { appState.waterPressureMpa = wMpa.value.trim(); saveAutoState(); };
    if (hMpa) hMpa.onchange = function () { appState.heatPressureMpa = hMpa.value.trim(); saveAutoState(); };
    var pBtn = document.getElementById('btnPrintScheduleSheet');
    if (pBtn) pBtn.onclick = function () { openBlueprintModal('w-accept'); };
  }

  /* ==================== 右侧面板 Tab 5：工艺规范与标高规格参数 ==================== */
  function renderParamsTab() {
    var host = document.getElementById('paneParamsInner');
    if (!host || !appState.rules) return;
    var r = appState.rules;
    var h = r.heights || {}, A = Object.assign({}, MepCalc.DEFAULTS, r.assumptions || {}), B = Object.assign({ finishMm: 20, fillMm: 50, insulationMm: 20 }, r.buildUp || {});
    var ASSUME = [['assumptions', 'inletMPa', '入户水压 (MPa)', 0.01, 0.05, 1], ['assumptions', 'heatLoadWm2', '每平方米要多少热 (W)', 1, 10, 200], ['assumptions', 'supplyC', '地暖供水温度 (℃)', 1, 25, 60], ['assumptions', 'returnC', '地暖回水温度 (℃)', 1, 20, 55],
      ['buildUp', 'finishMm', '地砖加粘结层 (mm)', 1, 8, 80], ['buildUp', 'fillMm', '地暖填充层 (mm)', 1, 50, 100], ['buildUp', 'insulationMm', '保温板厚 (mm)', 1, 20, 60]];

    host.innerHTML =
      '<form id="paramsForm" aria-label="全屋水电暖工艺与标高参数">' +
      '<fieldset class="paramGroup"><legend>建筑与地暖核心参数</legend>' +
      '<div class="fieldGrid2">' +
      '<div><label for="pmCeil">房屋层高 (mm)</label><input id="pmCeil" name="ceil" type="number" step="1" min="2200" max="5000" value="' + (appState.house.meta.ceilingHeight || 2800) + '"></div>' +
      '<div><label for="pmGross">建筑面积 (㎡)</label><input id="pmGross" name="gross" type="number" step="1" min="20" max="800" value="' + (appState.house.meta.grossAreaM2 || FloorplanEngine.computeHouseAreas(appState.house).grossAreaM2) + '"></div>' +
      '<div><label for="pmHeatSpace">地暖管间距 (mm)</label><select id="pmHeatSpace" name="heatSpace">' +
      [150, 200, 250, 300].map(function (v) { return '<option value="' + v + '"' + (r.heating.spacingMm === v ? ' selected' : '') + '>' + v + 'mm ' + (v === 150 ? '(严寒加密)' : v === 200 ? '(国标常规)' : '') + '</option>'; }).join('') +
      '</select></div>' +
      '<div><label>地暖盘管形式</label><p class="subNote" style="margin:6px 0 0">按房间形状自动排，每路一根、不交叉</p></div></div></fieldset>' +

      '<fieldset class="paramGroup"><legend>现场实测值（现在是假设）</legend>' +
      '<p class="subNote" style="margin:0 0 7px">这几个数决定水压够不够、地暖够不够热、地面要多厚。量到实际值后填进来重算。</p><div class="fieldGrid2">' +
      ASSUME.map(function (a) { return '<div><label for="as_' + a[1] + '">' + a[2] + '</label><input id="as_' + a[1] + '" type="number" step="' + a[3] + '" min="' + a[4] + '" max="' + a[5] + '" required value="' + (a[0] === 'assumptions' ? A[a[1]] : B[a[1]]) + '"></div>'; }).join('') +
      '</div></fieldset>' +

      '<fieldset class="paramGroup"><legend>默认安装距地标高 (mm)</legend>' +
      '<div class="fieldGrid2">' +
      '<div><label for="pmHSocket">普通插座</label><input id="pmHSocket" name="hSocket" type="number" step="1" value="' + (h.socket || 300) + '"></div>' +
      '<div><label for="pmHSwitch">照明开关</label><input id="pmHSwitch" name="hSwitch" type="number" step="1" value="' + (h.switch || 1300) + '"></div>' +
      '<div><label for="pmHKit">厨房台面插座</label><input id="pmHKit" name="hKit" type="number" step="1" value="' + (h.kitchen_socket || 1100) + '"></div>' +
      '<div><label for="pmHAc">挂机空调插座</label><input id="pmHAc" name="hAc" type="number" step="1" value="' + (h.ac_socket || 2200) + '"></div>' +
      '<div><label for="pmHShower">淋浴花洒混水口</label><input id="pmHShower" name="hShower" type="number" step="1" value="' + (h.shower || 1100) + '"></div>' +
      '<div><label for="pmHBasin">台盆/水槽冷热口</label><input id="pmHBasin" name="hBasin" type="number" step="1" value="' + (h.basin || 500) + '"></div>' +
      '</div></fieldset>' +

      '<fieldset class="paramGroup"><legend>管材线规与定尺标准</legend>' +
      '<div class="fieldGrid2">' +
      '<div><label for="pmLightWire">照明电线截面</label><select id="pmLightWire" name="lightWire">' +
      '<option value="BV-2.5"' + (r.power.circuits.lighting.wireSpec === 'BV-2.5' ? ' selected' : '') + '>BV-2.5mm² （住宅分支线最小值）</option>' +
      '<option value="BV-1.5"' + (r.power.circuits.lighting.wireSpec === 'BV-1.5' ? ' selected' : '') + '>BV-1.5mm²（低于住宅国标，仅核对旧线）</option>' +
      '</select></div>' +
      '<div><label for="pmMixerGap">冷热水口中心距</label><select id="pmMixerGap" name="mixerGap">' +
      '<option value="150"' + ((r.water.mixerPortSpacingMm || 150) === 150 ? ' selected' : '') + '>150mm (国标花洒通用)</option>' +
      '<option value="200"' + (r.water.mixerPortSpacingMm === 200 ? ' selected' : '') + '>200mm (宽距混水)</option>' +
      '</select></div></div></fieldset>' +

      '<div class="btnRow"><button type="submit" class="primaryBtn">应用参数并重新算量</button>' +
      '<button type="button" class="ghostBtn" id="btnResetProdRules">恢复推荐标准</button></div>' +
      '</form>';

    document.getElementById('paramsForm').onsubmit = function (ev) {
      ev.preventDefault();
      appState.house.meta.ceilingHeight = Math.max(2200, Number(document.getElementById('pmCeil').value) || 2800);
      appState.house.meta.grossAreaM2 = Math.max(20, Number(document.getElementById('pmGross').value) || 100);
      r.heating.spacingMm = Number(document.getElementById('pmHeatSpace').value) || 200;
      if (Number(document.getElementById('as_returnC').value) >= Number(document.getElementById('as_supplyC').value)) { showToast('回水温度要比供水温度低', true); return; }
      ASSUME.forEach(function (a) { r[a[0]] = r[a[0]] || {}; r[a[0]][a[1]] = Number(document.getElementById('as_' + a[1]).value); });
      r.heights.socket = Number(document.getElementById('pmHSocket').value) || 300;
      r.heights.switch = Number(document.getElementById('pmHSwitch').value) || 1300;
      r.heights.kitchen_socket = Number(document.getElementById('pmHKit').value) || 1100;
      r.heights.ac_socket = Number(document.getElementById('pmHAc').value) || 2200;
      r.heights.shower = Number(document.getElementById('pmHShower').value) || 1100;
      r.heights.basin = r.heights.sink = Number(document.getElementById('pmHBasin').value) || 500;
      r.power.circuits.lighting.wireSpec = document.getElementById('pmLightWire').value;
      r.water.mixerPortSpacingMm = Number(document.getElementById('pmMixerGap').value) || 150;
      appState.craftComparisonCache = null;
      recomputeAndRender();
      showToast('全屋工艺与标高参数已更新');
    };
    document.getElementById('btnResetProdRules').onclick = function () {
      var keepPc = appState.rules.procurement;
      appState.rules = FloorplanEngine.createProductionRules(appState.craftMode);
      if (keepPc) appState.rules.procurement = keepPc;
      appState.craftComparisonCache = null;
      recomputeAndRender();
      showToast('已恢复住宅水电暖推荐标准参数');
    };
  }

  /* ==================== 两套 A3 图纸：预览、打印、下载 ==================== */
  function blueprintContext() {
    if (!appState.bpCtx || appState.bpCtx.plan !== appState.plan) {
      appState.bpCtx = { house: appState.plan.effectiveHouse || appState.house, rules: appState.rules, plan: appState.plan, FloorplanEngine: FloorplanEngine, ProductEngine: ProductEngine };
    }
    return appState.bpCtx;
  }
  function openBlueprintModal(sheetId) {
    if (!appState.plan) return;
    var L = BlueprintSheets.list(blueprintContext());
    var hit = L.find(function (s) { return s.id === sheetId; }) || L.find(function (s) { return s.set === (sheetId || (appState.role === 'electrician' ? 'work' : 'home')); });
    appState.activeSheetId = hit.id;
    var dlg = document.getElementById('blueprintDialog');
    renderActiveBlueprintSheet();
    if (!dlg.open) dlg.showModal();
  }

  function renderActiveBlueprintSheet() {
    var tabsHost = document.getElementById('blueprintSheetTabs'), bodyHost = document.getElementById('blueprintSvgBody');
    if (!tabsHost || !bodyHost) return;
    var L = BlueprintSheets.list(blueprintContext()), cur = L.find(function (s) { return s.id === appState.activeSheetId; }) || L[0];
    appState.activeSheetId = cur.id;
    document.getElementById('blueprintSets').innerHTML = BlueprintSheets.SETS.map(function (s) {
      return '<button type="button" class="setBtn' + (s.id === cur.set ? ' active' : '') + '" aria-pressed="' + (s.id === cur.set) + '" data-sheet-set="' + s.id + '">' + esc(s.label) + '</button>';
    }).join('');
    tabsHost.innerHTML = L.filter(function (s) { return s.set === cur.set; }).map(function (s) {
      return '<button type="button" class="sheetTabBtn' + (s.id === cur.id ? ' active' : '') + '" data-sheet-id="' + esc(s.id) + '">' + esc(s.short) + '</button>';
    }).join('');
    bodyHost.innerHTML = BlueprintSheets.buildSheetSVG(cur.id, blueprintContext());
    bodyHost.scrollTop = 0;
    document.querySelectorAll('[data-sheet-set]').forEach(function (b) { b.onclick = function () { openBlueprintModal(b.getAttribute('data-sheet-set')); }; });
    tabsHost.querySelectorAll('[data-sheet-id]').forEach(function (btn) {
      btn.onclick = function () { appState.activeSheetId = btn.getAttribute('data-sheet-id'); renderActiveBlueprintSheet(); };
    });
  }
  /* 打印内容：默认当前这一页；打印整套时放入该套全部图纸 */
  function fillPrintArea(wholeSet) {
    if (!appState.plan) return;
    var ctx = blueprintContext(), L = BlueprintSheets.list(ctx), cur = L.find(function (s) { return s.id === appState.activeSheetId; }) || L[0];
    var svg = wholeSet ? BlueprintSheets.buildSet(cur.set, ctx).map(function (x) { return x.svg; }).join('') : BlueprintSheets.buildSheetSVG(cur.id, ctx);
    document.getElementById('printArea').innerHTML = svg.replace(/hz(\d)/g, 'pz$1');
  }

  /* ==================== 新增房间与放家具弹窗（原生 <dialog>） ==================== */
  function openAddRoomDialog() {
    var dlg = document.getElementById('addRoomDialog');
    if (!dlg.open) dlg.showModal();
  }

  function confirmAddRoom() {
    var type = document.getElementById('newRmType').value;
    var name = document.getElementById('newRmName').value.trim();
    var wMm = readMm('newRmW', '开间宽', 1000, 20000); if (wMm == null) return;
    var hMm = readMm('newRmH', '进深长', 1000, 20000); if (hMm == null) return;
    var attachDir = document.getElementById('newRmDir').value;
    var autoPts = document.getElementById('newRmAutoPts').checked;

    var rtMeta = FloorplanEngine.ROOM_TYPES.find(function (x) { return x.type === type; }) || FloorplanEngine.ROOM_TYPES[0];
    if (!name) name = rtMeta.label.split('/')[0];

    var anchor = (appState.selectedRoomId && appState.house.rooms.find(function (r) { return r.id === appState.selectedRoomId; })) || appState.house.rooms[0];
    var ab = anchor ? FloorplanEngine.polyBounds(anchor.polygon) : { x: 0, y: 0, w: 4000, h: 5000, x1: 4000, y1: 5000 };
    var nx = ab.x1 + 200, ny = ab.y;
    if (attachDir === 'west') { nx = ab.x - 200 - wMm; ny = ab.y; }
    else if (attachDir === 'north') { nx = ab.x; ny = ab.y1 + 200; }
    else if (attachDir === 'south') { nx = ab.x; ny = ab.y - 200 - hMm; }

    var seq = 1;
    while (appState.house.rooms.some(function (r) { return r.id === 'RM' + seq; })) seq++;
    var newRoom = {
      id: 'RM' + seq,
      name: name,
      type: type,
      polygon: FloorplanEngine.rectPoly(nx, ny, wMm, hMm),
      heating: rtMeta.heating && appState.enableHeating
    };
    appState.house.rooms.push(newRoom);
    FloorplanEngine.rebuildWalls(appState.house);
    if (autoPts) FloorplanEngine.autoPopulateRoomPoints(appState.house, newRoom.id);
    appState.selectedRoomId = newRoom.id;
    appState.craftComparisonCache = null;
    if (appState.canvasMode !== '2d') switchCanvasMode('2d');
    appState.editor2d.setTool('edit-room');
    appState.editor2d.fitView();
    recomputeAndRender();
    showToast('已新增房间“' + name + '”，可在 2D 画布自由拖拽位置与尺寸');
  }

  function addFurnitureToCurrentRoom(preset) {
    var rm = (appState.selectedRoomId && appState.house.rooms.find(function (r) { return r.id === appState.selectedRoomId; })) || appState.house.rooms[0];
    if (!rm) return;
    var rb = FloorplanEngine.polyBounds(rm.polygon);
    var fw = Math.min(preset.w, Math.max(500, rb.w - 300));
    var fh = Math.min(preset.h, Math.max(450, rb.h - 300));
    var fx = Math.round((rb.x + (rb.w - fw) / 2) / 50) * 50;
    var fy = Math.round((rb.y + (rb.h - fh) / 2) / 50) * 50;
    var item = {
      id: 'FURN_' + Date.now().toString(36).slice(-5),
      roomId: rm.id,
      kind: preset.kind,
      label: preset.label.split(' ')[0],
      polygon: FloorplanEngine.rectPoly(fx, fy, fw, fh),
      zMin: 0,
      zMax: preset.zMax || 850
    };
    if (preset.blockHeating) {
      appState.house.fixedFurniture = appState.house.fixedFurniture || [];
      appState.house.fixedFurniture.push(item);
      appState.craftComparisonCache = null;
      recomputeAndRender();
    } else {
      appState.house.movableFurniture = appState.house.movableFurniture || [];
      appState.house.movableFurniture.push(item);
      appState.editor2d.render();
      saveAutoState();
    }
    if (appState.canvasMode !== '2d') switchCanvasMode('2d');
    showToast('已在 ' + rm.name + ' 放入【' + item.label + '】，可在 2D 画布拖动摆放');
  }

  /* ==================== CSV 全套工程交底表格导出 ==================== */
  function exportFullBundleCSV() {
    if (!appState.plan) return;
    var budget = ProductEngine.buildFullBudget(appState.house, appState.rules, appState.plan, FloorplanEngine, { includeLabor: appState.includeLabor });
    var pos = ProductEngine.buildPositioningSchedule(appState.house, appState.rules, appState.plan);
    var panel = ProductEngine.buildPanelSchedule(appState.house, appState.rules, appState.plan);

    function cell(v) {
      if (v == null) return '""';
      var s = String(v);
      if (/^[=+@-]/.test(s)) s = "'" + s;
      return '"' + s.replace(/"/g, '""') + '"';
    }
    var rows = [];
    rows.push(['全屋水电暖材料采购、点位尺寸与回路表', appState.house.meta.name || '']);
    rows.push(['套内净面积(㎡)', budget.areas.netAreaM2, '建筑面积(㎡)', budget.areas.grossAreaM2, '主辅材设备合计(元)', budget.materialTotal, '含人工全案预估(元)', budget.grandTotal]);
    rows.push([]);
    rows.push(['【一、材料和人工（单价未改过的为示例参考价）】']);
    rows.push(['分类', '名称', '规格', '图上用量', '单位', '损耗%', '应买', '去店里买', '实买数量', '余料', '单价(元)', '金额(元)', '已买', '实付(元)', '说明']);
    budget.groups.forEach(function (g) {
      g.items.forEach(function (it) {
        rows.push([g.title, it.name, it.spec, it.need, it.unit, it.wastePct, it.shouldBuy, it.packText, it.buy, it.left, it.price, it.amount, it.bought, it.paid, it.note]);
      });
    });
    rows.push([]);
    rows.push(['【二、水电工分房间现场弹线定位表（面向墙面测量左右内墙角）】']);
    rows.push(['房间', '施工编号', '点位用途', '墙面', '距左内墙角(mm)', '距右内墙角(mm)', '距地标高(mm)', '回路归属', '暗盒/配件规格', '施工交底要点']);
    pos.rooms.forEach(function (rm) {
      rm.rows.forEach(function (r) {
        rows.push([rm.roomName, r.code, r.kindName, r.wallName, r.leftDistMm, r.rightDistMm, r.heightMm, r.circuitCode, r.boxSpec, r.note]);
      });
    });
    rows.push([]);
    rows.push(['【三、强电配电箱回路与断路器配置表】', panel.recommendedBox, panel.mainSwitch]);
    rows.push(['回路编号', '回路名称', '断路器/漏保规格', '电线规格', '穿线管规格', '管长(m)', '电线总长(m)', '计算电流(A)', '允许载流(A)', '压降(%)', '点位数']);
    panel.circuits.forEach(function (c) {
      rows.push([c.code, c.name, c.breaker, c.wireSpec, c.conduitSpec, c.conduitM, c.totalWireM, c.calc && c.calc.Ib, c.calc && c.calc.Iz, c.calc && c.calc.dropPct, c.pointCount]);
    });

    var csvContent = '\ufeff' + rows.map(function (r) { return r.map(cell).join(','); }).join('\r\n');
    downloadFile('水电暖全套清单与弹线表_' + (appState.house.meta.name || '项目').replace(/[^\u4e00-\u9fa5a-zA-Z0-9_-]/g, '_') + '.csv', csvContent, 'text/csv;charset=utf-8');
    showToast('已导出包含【采购清单 + 弹线定位表 + 电箱回路表】的 Excel 兼容 CSV 文件');
  }

  function downloadFile(filename, content, mime) {
    var blob = new Blob([content], { type: mime || 'text/plain;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 250);
  }

  /* ==================== 无障碍标签页与原生 Dialog 轻触关闭增强 ==================== */
  function activateRightTab(tabBtnId) {
    var tablist = document.getElementById('rightTablist');
    if (!tablist) return;
    var tabs = Array.from(tablist.querySelectorAll('[role="tab"]'));
    var selected = document.getElementById(tabBtnId) || tabs[0];
    tabs.forEach(function (tab) {
      var isSel = tab === selected;
      tab.setAttribute('aria-selected', isSel ? 'true' : 'false');
      tab.tabIndex = isSel ? 0 : -1;
      var panelId = tab.getAttribute('data-panel');
      var panel = document.getElementById(panelId);
      if (panel) {
        if (isSel) panel.removeAttribute('hidden');
        else panel.setAttribute('hidden', 'until-found');
      }
    });
    if (selected.scrollIntoView) {
      selected.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }

  function setupAccessibleTabs() {
    var tablist = document.getElementById('rightTablist');
    if (!tablist) return;
    var tabs = Array.from(tablist.querySelectorAll('[role="tab"]'));
    tabs.forEach(function (tab, idx) {
      tab.addEventListener('click', function () { activateRightTab(tab.id); });
      tab.addEventListener('keydown', function (ev) {
        var nextIdx = -1;
        if (ev.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
        else if (ev.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
        else if (ev.key === 'Home') nextIdx = 0;
        else if (ev.key === 'End') nextIdx = tabs.length - 1;
        if (nextIdx >= 0) {
          ev.preventDefault();
          tabs[nextIdx].focus();
          activateRightTab(tabs[nextIdx].id);
        }
      });
      var panel = document.getElementById(tab.getAttribute('data-panel'));
      if (panel) {
        panel.addEventListener('beforematch', function () { activateRightTab(tab.id); });
      }
    });
  }

  function setupDialogFallbacks() {
    document.querySelectorAll('dialog').forEach(function (dlg) {
      dlg.addEventListener('close', function () { dlg.returnValue = ''; });
    });
    /* modern-web-guidance: fallback for browsers without native <dialog closedby="any"> */
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      document.querySelectorAll('dialog[closedby="any"]').forEach(function (dialog) {
        var pressedOutside = false;
        var outside = function (e) {
          var r = dialog.getBoundingClientRect();
          return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
        };
        dialog.addEventListener('pointerdown', function (e) { pressedOutside = outside(e); });
        dialog.addEventListener('pointerup', function (e) { if (pressedOutside && outside(e)) dialog.close(); });
      });
    }
  }

  /* ==================== Toast 状态通知 ==================== */
  var toastTimer = null;
  function showToast(msg, isError) {
    var el = document.getElementById('appToast');
    if (!el) return;
    el.textContent = msg;
    el.className = 'toast show' + (isError ? ' err' : '');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 3400);
  }

  /* ==================== 绑定全部交互控件 ==================== */
  function bindEvents() {
    setupAccessibleTabs();
    setupDialogFallbacks();
    renderPointPalette();

    /* 项目/户型切换 */
    document.getElementById('houseSelect').onchange = function (ev) {
      var key = ev.target.value;
      loadProjectByKey(key);
    };

    /* 角色切换 */
    document.querySelectorAll('[data-role-btn]').forEach(function (btn) {
      btn.onclick = function () { switchRole(btn.getAttribute('data-role-btn')); };
    });

    /* 3D / 2D 视图切换 */
    document.querySelectorAll('[data-canvas-btn]').forEach(function (btn) {
      btn.onclick = function () { switchCanvasMode(btn.getAttribute('data-canvas-btn')); };
    });

    /* 新建/编辑自家户型按钮 */
    document.getElementById('btnEditFloorplan').onclick = function () {
      switchCanvasMode('2d');
      set2DTool('edit-room');
      showToast('已进入【户型编辑模式】：可直接拖动房间蓝色手柄改开间进深，或点击“＋新增房间”');
    };

    /* 2D 顶部工具栏按钮 */
    document.querySelectorAll('[data-2d-tool]').forEach(function (btn) {
      btn.onclick = function () {
        var t = btn.getAttribute('data-2d-tool');
        set2DTool(t);
      };
    });
    document.getElementById('btn2dAddRoom').onclick = openAddRoomDialog;
    document.getElementById('btn2dFurnMenu').onclick = function () {
      var dlg = document.getElementById('furnitureDialog');
      if (!dlg.open) dlg.showModal();
    };
    document.getElementById('btn2dAutoAll').onclick = function () {
      var count = 0;
      appState.house.rooms.forEach(function (r) { count += FloorplanEngine.autoPopulateRoomPoints(appState.house, r.id); });
      appState.craftComparisonCache = null;
      recomputeAndRender();
      showToast(count > 0 ? ('已为全屋智能补齐 ' + count + ' 个标准水电点位') : '全屋各房间基础水电点位已齐全');
    };
    document.getElementById('btn2dFit').onclick = function () { if (appState.editor2d) appState.editor2d.fitView(); };
    var toggle2dPipesBtn = document.getElementById('btn2dTogglePipes');
    if (toggle2dPipesBtn) {
      toggle2dPipesBtn.onclick = function () {
        var cur = appState.editor2d.getState().showRoutesIn2D;
        appState.editor2d.setShowRoutes(!cur);
        toggle2dPipesBtn.classList.toggle('active', !cur);
      };
    }

    /* 工艺与地暖快捷切换 */
    document.getElementById('craftSelect').onchange = function (ev) {
      appState.craftMode = ev.target.value;
      recomputeAndRender();
    };
    document.getElementById('chkEnableHeating').onchange = function (ev) {
      appState.enableHeating = ev.target.checked;
      if (appState.enableHeating && !appState.house.rooms.some(function (r) { return r.heating; })) {
        /* 若当前户型所有房间原本未勾选地暖（如55㎡公寓），开启总开关时自动为起居/卧室/卫浴开启地暖 */
        appState.house.rooms.forEach(function (r) {
          if (r.type !== 'kitchen' && r.type !== 'balcony') r.heating = true;
        });
      }
      appState.craftComparisonCache = null;
      recomputeAndRender();
    };

    /* 施工图中心与导出 */
    document.getElementById('btnOpenBlueprints').onclick = function () { openBlueprintModal(); };
    document.getElementById('btnExportBundleCSV').onclick = exportFullBundleCSV;
    document.getElementById('btnOpenProjectFile').onclick = function () {
      var dlg = document.getElementById('projectManageDialog');
      if (!dlg.open) dlg.showModal();
    };

    /* 图纸弹窗内打印与下载 SVG */
    document.getElementById('btnPrintCurrentSheet').onclick = function () { fillPrintArea(false); appState.printReady = true; window.print(); };
    document.getElementById('btnPrintSheetSet').onclick = function () { fillPrintArea(true); appState.printReady = true; window.print(); };
    document.getElementById('btnDownloadSheetSVG').onclick = function () {
      var meta = BlueprintSheets.list(blueprintContext()).find(function (s) { return s.id === appState.activeSheetId; });
      downloadFile(meta.code + '_' + meta.title + '.svg', BlueprintSheets.buildSheetSVG(meta.id, blueprintContext()), 'image/svg+xml;charset=utf-8');
    };

    /* 新增房间表单确认 */
    var cancelAddRm = document.getElementById('btnCancelAddRoom');
    if (cancelAddRm) cancelAddRm.onclick = function () { document.getElementById('addRoomDialog').close(); };
    document.getElementById('addRoomForm').onsubmit = function (ev) {
      ev.preventDefault();
      document.getElementById('addRoomDialog').close();
      confirmAddRoom();
    };

    /* 家具库弹窗渲染 */
    var furnGrid = document.getElementById('furniturePresetGrid');
    if (furnGrid) {
      furnGrid.innerHTML = FloorplanEngine.FURNITURE_PRESETS.map(function (fp, i) {
        return '<button type="button" class="furnCardBtn" data-furn-idx="' + i + '">' +
          '<b>' + esc(fp.label) + '</b><span>' + (fp.blockHeating ? '落地柜体（地暖自动避让）' : '高脚活动家具（参考插座位置）') + '</span></button>';
      }).join('');
      furnGrid.querySelectorAll('[data-furn-idx]').forEach(function (b) {
        b.onclick = function () {
          var preset = FloorplanEngine.FURNITURE_PRESETS[Number(b.getAttribute('data-furn-idx'))];
          document.getElementById('furnitureDialog').close();
          if (preset) addFurnitureToCurrentRoom(preset);
        };
      });
    }

    /* 项目保存与 JSON 导入导出弹窗 */
    document.getElementById('saveProjectForm').onsubmit = function (ev) {
      ev.preventDefault();
      var nm = document.getElementById('saveProjNameInput').value.trim() || appState.house.meta.name || '我家水电方案';
      saveNamedProject(nm);
      document.getElementById('projectManageDialog').close();
    };
    document.getElementById('btnBackupJSON').onclick = function () {
      var pkg = { version: APP_VERSION, exportedAt: new Date().toISOString(), house: appState.house, rules: appState.rules, craftMode: appState.craftMode, enableHeating: appState.enableHeating };
      downloadFile('水电暖工程备份_' + (appState.house.meta.name || 'house') + '.json', JSON.stringify(pkg, null, 2), 'application/json');
    };
    var shareBtn = document.getElementById('btnCopyShareLink');
    if (shareBtn) {
      shareBtn.onclick = function () {
        generateShareUrl().then(function (url) {
          var urlBox = document.getElementById('shareUrlOutput');
          if (urlBox) { urlBox.value = url; urlBox.classList.remove('hidden'); urlBox.select(); }
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(url).then(function () {
              showToast('已复制在线分享链接！可直接微信发给水电工或家人点开查看');
            }).catch(function () {
              showToast('已生成分享链接，请复制输入框中的网址');
            });
          } else {
            showToast('已生成分享链接，请复制输入框中的网址');
          }
        }).catch(function (err) {
          showToast('生成链接失败：' + err.message, true);
        });
      };
    }
    document.getElementById('btnImportJSONTrigger').onclick = function () { document.getElementById('fileImportJSON').click(); };
    document.getElementById('fileImportJSON').onchange = function (ev) {
      var file = ev.target.files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () {
        try {
          var data = JSON.parse(reader.result);
          var h = data.house || data;
          if (!h || !Array.isArray(h.rooms) || !Array.isArray(h.points)) throw new Error('JSON 文件缺少 rooms 或 points 数组');
          if (data.craftMode) appState.craftMode = data.craftMode;
          var up = upgradeState(h, data.rules || null, appState.craftMode, !/^3\.[1-9]/.test(String(data.version || '')), '');
          appState.house = up.house; appState.rules = up.rules;
          if (typeof data.enableHeating === 'boolean') appState.enableHeating = data.enableHeating;
          appState.projectKey = 'imported';
          appState.craftComparisonCache = null;
          populateProjectSelect();
          document.getElementById('projectManageDialog').close();
          recomputeAndRender();
          showToast('已成功导入户型方案：' + (h.meta && h.meta.name || file.name));
        } catch (err) {
          showToast('导入失败：' + err.message, true);
        }
      };
      reader.readAsText(file, 'utf-8');
      ev.target.value = '';
    };

    /* 左侧图层与 3D 视图控制 */
    var sysList = [
      ['cold', '冷水管', '#0284c7'],
      ['hot', '热水管', '#dc2626'],
      ['power', '强电线管', '#ea580c'],
      ['weak', '弱电网线', '#0d9488'],
      ['heating', '水地暖盘管', '#be185d']
    ];
    var ltBox = document.getElementById('layerToggles');
    ltBox.innerHTML = sysList.map(function (s) {
      return '<label class="chkCompact"><input type="checkbox" data-sys-layer="' + s[0] + '" checked><i class="swatch" style="background:' + s[2] + '"></i>' + s[1] + '</label>';
    }).join('');
    ltBox.querySelectorAll('[data-sys-layer]').forEach(function (inp) {
      inp.onchange = function () {
        var sys = inp.getAttribute('data-sys-layer');
        appState.layers[sys] = inp.checked;
        if (appState.view3d) appState.view3d.setLayer(sys, inp.checked);
        if (appState.editor2d) appState.editor2d.setLayer(sys, inp.checked);
      };
    });

    document.getElementById('wallOpacity').oninput = function (ev) {
      appState.wallOpacity = Number(ev.target.value) / 100;
      document.getElementById('wallOpacityVal').textContent = ev.target.value + '%';
      if (appState.view3d) appState.view3d.setWallsOpacity(appState.wallOpacity);
    };
    document.getElementById('chkFlow').onchange = function (ev) { appState.effects.flow = ev.target.checked; apply3DSettings(); };
    document.getElementById('chkHeatMap').onchange = function (ev) { appState.effects.heatmap = ev.target.checked; apply3DSettings(); };
    document.getElementById('chkTopView').onchange = function (ev) { appState.topView = ev.target.checked; apply3DSettings(); };
    document.getElementById('btnResetCamera').onclick = function () { if (appState.view3d) appState.view3d.resetCamera(); };

    /* 手机端底部导航抽屉 */
    document.querySelectorAll('[data-mobile-nav]').forEach(function (btn) {
      btn.onclick = function () {
        var target = btn.getAttribute('data-mobile-nav');
        var lp = document.getElementById('leftPanel');
        var rp = document.getElementById('rightPanel');
        var mask = document.getElementById('drawerMask');
        lp.classList.remove('open');
        rp.classList.remove('open');
        mask.classList.remove('show');
        document.querySelectorAll('[data-mobile-nav]').forEach(function (b) { b.classList.remove('active'); });
        if (target === 'canvas') return;
        btn.classList.add('active');
        mask.classList.add('show');
        if (target === 'tools') lp.classList.add('open');
        else {
          rp.classList.add('open');
          activateRightTab(target);
        }
      };
    });
    document.querySelectorAll('[data-drawer-close], #drawerMask').forEach(function (el) {
      el.onclick = function () {
        document.getElementById('leftPanel').classList.remove('open');
        document.getElementById('rightPanel').classList.remove('open');
        document.getElementById('drawerMask').classList.remove('show');
      };
    });

    window.addEventListener('beforeprint', function () { if (!appState.printReady) fillPrintArea(false); });
    window.addEventListener('afterprint', function () { appState.printReady = false; document.getElementById('printArea').innerHTML = ''; });
    window.addEventListener('resize', function () {
      if (appState.view3d && appState.canvasMode === '3d') appState.view3d.resize();
    });
  }

  function set2DTool(tool) {
    document.querySelectorAll('[data-2d-tool]').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-2d-tool') === tool);
    });
    document.querySelectorAll('#pointPalette [data-preset]').forEach(function (b) { b.classList.remove('active'); });
    if (appState.editor2d) appState.editor2d.setTool(tool, null);
    var tips = {
      'select': '点击点位查看左右墙角距离并沿墙拖动；滚轮缩放画布',
      'edit-room': '点击房间后拖动蓝色手柄改开间进深，或直接整间拖拽移动（自动生成200mm墙体与门洞）',
      'add-door': '点击任意一面墙体即可在该位置开设 900mm 房门',
      'add-window': '点击外墙即可开设 1500mm 采光窗户',
      'toggle-bearing': '点击任意墙体切换【黑色承重剪力墙（禁横槽）】与【浅灰非承重隔墙】'
    };
    if (tips[tool]) showToast(tips[tool]);
  }

  function loadProjectByKey(key) {
    var saved = loadSavedProjects();
    if (saved[key]) {
      appState.projectKey = key;
      appState.craftMode = saved[key].craftMode || 'water-ceiling-power-floor';
      var upS = upgradeState(deepClone(saved[key].house), deepClone(saved[key].rules), appState.craftMode, !saved[key].v, key);
      appState.house = upS.house; appState.rules = upS.rules;
      appState.enableHeating = saved[key].enableHeating !== false;
    } else {
      appState.projectKey = TEMPLATES[key] ? key : 'apt-120-3b2b';
      appState.house = deepClone(TEMPLATES[appState.projectKey]);
      var keep = appState.rules || {};
      appState.rules = FloorplanEngine.createProductionRules(appState.craftMode);
      /* 换户型时保留你改过的损耗和单价；已买、实付属于上一个户型，不带过来 */
      if (keep.procurement) {
        appState.rules.procurement = deepClone(keep.procurement); appState.rules.procurement.custom = [];
        Object.keys(appState.rules.procurement.items || {}).forEach(function (k) { delete appState.rules.procurement.items[k].bought; delete appState.rules.procurement.items[k].paid; });
      }
      appState.enableHeating = appState.house.rooms.some(function (r) { return r.heating; });
    }
    var houseSel = document.getElementById('houseSelect');
    if (houseSel) houseSel.value = appState.projectKey;
    document.getElementById('craftSelect').value = appState.craftMode;
    document.getElementById('chkEnableHeating').checked = appState.enableHeating;
    appState.selectedPointId = null;
    appState.selectedRoomId = appState.house.rooms[0] ? appState.house.rooms[0].id : null;
    appState.selectedSegmentId = null;
    appState.craftComparisonCache = null;
    if (appState.editor2d) appState.editor2d.fitView();
    recomputeAndRender();
    if (appState.view3d) appState.view3d.resetCamera();
  }

  /* ==================== 免后端在线分享链接编解码（完美适配 Vercel 静态部署与微信转发） ==================== */
  function bytesToBase64Url(bytes) {
    var bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function base64UrlToBytes(str) {
    var b64 = str.replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    var bin = atob(b64);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  async function generateShareUrl() {
    var payload = JSON.stringify({
      v: 3.1,
      c: appState.craftMode,
      h: appState.enableHeating,
      r: appState.role,
      house: appState.house,
      rules: { prices: appState.rules.prices, procurement: appState.rules.procurement, assumptions: appState.rules.assumptions, buildUp: appState.rules.buildUp, heights: appState.rules.heights, heating: appState.rules.heating }
    });
    var raw = new TextEncoder().encode(payload);
    var prefix = 'u.';
    var encoded = raw;
    if (typeof CompressionStream !== 'undefined') {
      var cs = new CompressionStream('deflate-raw');
      var writer = cs.writable.getWriter();
      writer.write(raw);
      writer.close();
      var buf = await new Response(cs.readable).arrayBuffer();
      encoded = new Uint8Array(buf);
      prefix = 'z.';
    }
    var hash = '#s=' + prefix + bytesToBase64Url(encoded);
    var base = location.href.split('#')[0];
    return base + hash;
  }
  async function tryRestoreFromUrlHash() {
    var hash = location.hash || '';
    if (hash.indexOf('#s=') !== 0) return null;
    try {
      var body = hash.slice(3);
      var compressed = body.indexOf('z.') === 0;
      var rawB64 = (compressed || body.indexOf('u.') === 0) ? body.slice(2) : body;
      var bytes = base64UrlToBytes(rawB64);
      if (compressed && typeof DecompressionStream !== 'undefined') {
        var ds = new DecompressionStream('deflate-raw');
        var writer = ds.writable.getWriter();
        writer.write(bytes);
        writer.close();
        var outBuf = await new Response(ds.readable).arrayBuffer();
        bytes = new Uint8Array(outBuf);
      }
      var obj = JSON.parse(new TextDecoder().decode(bytes));
      if (obj && obj.house && Array.isArray(obj.house.rooms)) return obj;
    } catch (e) {
      console.warn('Share hash decode skipped:', e);
    }
    return null;
  }

  /* ==================== 启动入口 ==================== */
  async function boot() {
    initCanvases();
    bindEvents();

    /* 1. 最高优先级：若网址带 #s=... 在线分享参数（如业主从 Vercel 发微信给水电工），直接还原该方案 */
    var shared = await tryRestoreFromUrlHash();
    var restored = false;
    if (shared) {
      appState.projectKey = 'imported';
      appState.craftMode = shared.c || 'water-ceiling-power-floor';
      appState.enableHeating = shared.h !== false;
      appState.role = shared.r || 'electrician';
      var upH = upgradeState(shared.house, shared.rules || (shared.prices ? { prices: shared.prices } : null), appState.craftMode, !(shared.v >= 3.1), '');
      appState.house = upH.house; appState.rules = upH.rules;
      appState.selectedRoomId = appState.house.rooms[0] ? appState.house.rooms[0].id : null;
      restored = true;
      /* 去掉网址里的旧方案。留着的话，改完尺寸一刷新又会变回链接里的样子 */
      try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { location.hash = ''; }
      showToast('已打开分享方案：' + (appState.house.meta && appState.house.meta.name || '自定义户型'));
    }

    /* 2. 次优先级：恢复上次未丢失的本地编辑状态 */
    if (!restored) try {
      var cachedRaw = localStorage.getItem(STORAGE_KEY);
      if (cachedRaw) {
        var cached = JSON.parse(cachedRaw);
        if (cached && cached.house && Array.isArray(cached.house.rooms) && cached.rules) {
          appState.projectKey = cached.projectKey || 'apt-120-3b2b';
          appState.role = cached.role || 'homeowner';
          appState.craftMode = cached.craftMode || 'water-ceiling-power-floor';
          appState.enableHeating = cached.enableHeating !== false;
          appState.includeLabor = cached.includeLabor !== false;
          appState.contractorQuote = cached.contractorQuote || '';
          var upC = upgradeState(cached.house, cached.rules, appState.craftMode, !cached.v, appState.projectKey);
          appState.house = upC.house; appState.rules = upC.rules;
          appState.acceptanceChecks = cached.acceptanceChecks || {};
          appState.waterPressureMpa = cached.v ? cached.waterPressureMpa || '' : '';
          appState.heatPressureMpa = cached.v ? cached.heatPressureMpa || '' : '';
          appState.selectedRoomId = appState.house.rooms[0] ? appState.house.rooms[0].id : null;
          restored = true;
        }
      }
    } catch (e) { restored = false; }

    populateProjectSelect();
    if (!restored) {
      loadProjectByKey('apt-120-3b2b');
    } else {
      var houseSel = document.getElementById('houseSelect');
    if (houseSel) houseSel.value = appState.projectKey;
    document.getElementById('craftSelect').value = appState.craftMode;
      document.getElementById('chkEnableHeating').checked = appState.enableHeating;
      document.querySelectorAll('[data-role-btn]').forEach(function (b) {
        var active = b.getAttribute('data-role-btn') === appState.role;
        b.classList.toggle('active', active);
        b.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      recomputeAndRender();
    }

    /* 供自动化验收与调试使用 */
    window.__PLANNER__ = {
      version: APP_VERSION,
      state: appState,
      getPlan: function () { return appState.plan; },
      getView: function () { return appState.view3d; },
      getEditor2D: function () { return appState.editor2d; },
      loadProjectByKey: loadProjectByKey,
      switchRole: switchRole,
      switchCanvasMode: switchCanvasMode,
      openBlueprintModal: openBlueprintModal,
      generateShareUrl: generateShareUrl,
      recompute: recomputeAndRender
    };
    window.__PLANNER_READY__ = true;
  }

  boot();
})();
