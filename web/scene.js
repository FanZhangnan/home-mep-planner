/* ============================================================================
 * PlannerScene — 水电 + 地暖铺设规划 3D 可视化模块
 * ----------------------------------------------------------------------------
 * 依赖：window.THREE（three.js，版本见 web/three.version，由 index.html 通过 <script> 预先加载）。
 *   经典（非 module）脚本，不使用 examples/jsm；轨道控制在本文件内实现。
 *
 * 坐标约定（与 PlannerCore / *.house.json 完全一致）：
 *   - 全部长度单位 mm，1 个场景单位 = 1mm，不做任何缩放；
 *   - 规划坐标：x 向右，y “向北”（平面图上方），z 向上，地面完成面 z = 0；
 *   - 映射到 three.js 世界坐标：(worldX, worldY, worldZ) = (x, z, -y)。
 *
 * 用法：
 *   <script src="three.min.js"></script>
 *   <script src="core.js"></script>
 *   <script src="scene.js"></script>
 *
 *   var view = PlannerScene.create({
 *     container: document.getElementById('view3d'),
 *     gridStep: rules.grid.stepMm || 50,   // 吸附步长，默认 50mm；
 *                                          // 也可传 function() 动态读取（每次点击/拖动时调用）
 *     heights: rules.heights,              // 可选：未传 resolved 时的点位挂高兜底
 *     materials: (rules.engineering || {}).materials, // 可选：按规格查设计外径
 *     rules: rules,                        // 可选：等价来源（读取 engineering.materials）
 *     onSelectSegment: function (seg, event) {},   // seg = plan.segments[i] 或 null
 *     onSelectPoint:   function (pt, event) {},    // pt = {id,kind,mount,x,y,z,...} 或 null
 *     onMovePoint:     function (id, [x,y], phase) {},  // phase: 'move' | 'end'
 *     onAddPoint:      function ([x,y], event) {}       // add 模式下点击地面
 *   });
 *
 *   view.setHouse(house, resolved);    // resolved 可选（推荐）：
 *                                      //   { points:[{id,x,y,z,mount,kind}], ceilingHeight }
 *   view.setPlan(plan);                // PlannerCore.plan(house, rules) 的返回值
 *   view.setLayer('heating', false);   // 'cold'|'hot'|'power'|'weak'|'heating'
 *   view.setWallsOpacity(0.35);        // 0.05 ~ 1
 *   view.setPointsVisible(false);      // 隐藏 / 显示所有点位球
 *   view.setFittingsVisible(false);    // 隐藏 / 显示所有管件
 *   view.setGridStep(100);             // 覆盖吸附步长（传 null 恢复 options.gridStep）
 *   view.setTopView(true);             // 正交俯视（plan +y 朝屏幕上方）
 *   view.setMode('add');               // 'select' | 'add'（add 时十字准星 + onAddPoint）
 *   view.setSelectedPoint('SW_E');
 *   view.setSelectedSegment('SEG-12');
 *   view.setFlowAnimation(true);       // 冷热水流动粒子（默认开启）
 *   view.setHeatMap(true);             // 地暖热力图（默认开启，8~10s 升温）
 *   view.setPulseAnimation(true);      // 强弱电脉冲（默认开启）
 *   view.setSymbols(true);             // 点位符号（⚡ / 弱 / 配电箱 / 弱电箱，默认开启）
 *   view.setEquipmentMarks([           // 设备标注（电箱/电表/水阀/分集水器…）
 *     { id: 'EQ1', type: 'meter', label: '电表', position: [1000, 9500, 1600] }
 *   ]);                                // 传 [] 或 null 清除
 *   view.resize();
 *   view.resetCamera();
 *   view.dispose();
 *
 * 交互（select 模式）：
 *   左键拖动 = 环绕旋转；右键 / Shift+左键拖动 = 平移；滚轮 = 推拉（俯视时滚轮 = 缩放）。
 *   点击管线 = 选中线段；点击点位球 = 选中点位；拖动点位球 = 移动点位（按 gridStep 吸附）。
 *   俯视（top view）下左键拖动 = 平移，避免破坏“正上方俯视”的约定。
 *   add 模式：点击 z=0 地面，按 gridStep 吸附后回调 onAddPoint，不触发选择。
 *
 * 说明：
 *   1) setHouse(house) 单独调用时无法知道点位经 rules.heights 解析后的挂高，
 *      因此推荐把 resolved 作为第二个参数传入；缺省时依次按 mount（ceiling/floor）、
 *      point.height、options.heights[kind|fixture] 兜底。
 *   2) 支持稳健调用：setHouse / setPlan 之前调用任何方法都不会抛错；
 *      setPlan 可重复调用（会先移除旧的路线组）。
 *   3) 选中拾取：线段与点位都参与射线检测（点位球半径为线段端点上 58mm，
 *      取射线距离更近者，避免管线端点吞掉点位点击）。
 *   4) 解析圆弧管段：seg.geometry = {
 *        type: 'arc', center: [x,y,z], normal: [nx,ny,nz], radiusMm: R, sweepRad: signedAngle
 *      }，from/to 为弧的切点（端点在圆上），length = |sweepRad| × R；
 *      点沿 normal 右手方向由 from 旋转 sweepRad 得到 to。渲染使用真实圆弧
 *      TubeGeometry（不是折线），routeRecords / 水流粒子 / 地暖热力图都用弧采样点，
 *      不用弦线近似。圆弧网格标记 ownedGeometry，setPlan / dispose 时释放。
 *      from/to 为同一位置或半径/扫掠角非法时，该段按旧直线接口渲染（兼容）。
 *   5) 物理管径模式：plan.modelInfo.physicalBendsModeled === true 时按真实设计外径渲染，
 *      外径依次取 seg.outerDiameterMm、seg.geometry.outerDiameterMm、
 *      options.materials / options.rules.engineering.materials[seg.spec]、
 *      spec 尾部数字（如 PPR-20 → 20mm），最后按系统名义外径兜底；
 *      半径 = 外径 / 2，不再使用旧模式的 20~30mm 夸张显示半径。
 *      旧模式（physicalBendsModeled !== true）保持原有显示半径，老接口不变。
 *   6) setLayered 显示错层：默认只对 z ≈ 0 的地面管段做视觉下沉；若 plan.modelInfo
 *      明确声明了真实标高（realZ / zPhysical / zModeled === true），不再叠加错层偏移，
 *      避免“真实 z + 显示偏移”的双重下沉。
 *   7) 相机：resetCamera / 初次加载 / 横竖屏切换时，用房间 + 墙体包围盒（含层高）
 *      的投影自动求相机距离，四边各留 CAMERA_FIT_MARGIN（8%）边距，不再只靠
 *      aspect 经验系数；用户手动缩放/平移后不再自动改变距离（横竖屏切换除外）。
 * ========================================================================== */
(function (root) {
  'use strict';

  var GRID_DEFAULT_MM = 50;
  var FLOOR_TOP_Y = -2;          // 地面完成面 z=0 之下 2mm 放楼板，避免与网格重合
  var FLOOR_THICKNESS = 10;
  var POINT_RADIUS = 58;         // mm
  var FITTING_SIZE = 72;         // mm

  var SYSTEMS = ['cold', 'hot', 'power', 'weak', 'heating'];

  /* 分层显示（埋深示意）：真实工程中地面管线埋在楼地面不同构造层里，
   * 给水管/电管/地暖管不在同一深度。三维视图按下列埋深分层绘制，避免
   * “所有管线叠在一个平面”的错觉。
   * 注意：仅影响显示；PlannerCore 输出的计算坐标仍严格为契约的地面 z=0。 */
  var LAYER_DEPTH = { heating: -40, cold: -90, hot: -105, weak: -165, power: -185, default: 0 };
  var LAYER_FLOOR_OPACITY = 0.30;
  var NO_LAYER_FLOOR_OPACITY = 0.95;
  var LAYER_SLAB_DEPTH = -235;   /* 分层显示时结构楼板顶面（管线位于完成面与楼板之间） */

  /* ---- 动态效果参数（冷热水流动 / 强弱电脉冲 / 地暖热力图 / 点位符号） ----
   * 说明：粒子尺寸/速度按“屏幕可辨识”调过；热力图颜色映射见 fxBuildHeatRoom。 */
  var FLOW_STYLE = {
    cold:  { color: 0x00b0ff, radius: 72, speed: 1050 },
    hot:   { color: 0xff3d00, radius: 72, speed: 1220 },
    power: { color: 0xffb300, radius: 40, speed: 1600 },
    weak:  { color: 0x00e0a4, radius: 40, speed: 1500 }
  };
  /* 放置粒子的最短管段（mm）：太短的管段放粒子会互相重叠 */
  var FLOW_MIN_LEN = { cold: 200, hot: 200, power: 400, weak: 200 };

  var EFFECT_LIMITS = {
    particlesDesktop: 240,    /* 桌面端粒子总数上限 */
    particlesMobile: 120,     /* 手机端粒子数量减半 */
    waterDesktop: 150,        /* 其中冷热水粒子上限 */
    waterMobile: 70,
    heatStepDesktop: 40,      /* 热力图网格分辨率（mm） */
    heatStepMobile: 80,
    heatWarmupMs: 9000,       /* 升温时长 8~10s */
    heatPaintIntervalMs: 170, /* 升温阶段 canvas 重绘间隔（≤6fps） */
    heatAlphaPeak: 0.55       /* 热力图透明度峰值 */
  };
  var HEAT_DEFAULT_SIGMA = 220;   /* mm，温度扩散尺度兜底值 */
  var HEAT_SIGMA_MIN = 180;
  var HEAT_SIGMA_MAX = 250;
  var FX_SYMBOL_LIFT = 210;       /* 符号在点位球上方的抬升（mm） */
  var FX_SYMBOL_ORDER = 42;
  var FX_MARK_ORDER = 46;
  var FX_HEAT_Y = 2;              /* 热力图世界 y（规划 z=+2mm） */
  var FX_HEAT_ORDER = 4;
  var FX_PARTICLE_ORDER = 22;
  var FX_PULSE_ORDER = 24;
  var FX_HEAT_MAX_DIM_DESKTOP = 340;
  var FX_HEAT_MAX_DIM_MOBILE = 170;

  var FX_POWER_KINDS = {
    switch: 1, socket: 1, kitchen_socket: 1, ac_socket: 1, light: 1
  };
  var FX_WEAK_KINDS = { weak_outlet: 1 };

  var FX_SYMBOL_DEF = {
    power:   { w: 190, h: 190, cw: 256, ch: 256 },
    weak:    { w: 190, h: 190, cw: 256, ch: 256 },
    panel:   { w: 520, h: 180, cw: 768, ch: 256 },
    weakBox: { w: 520, h: 180, cw: 768, ch: 256 }
  };

  var FX_MARK_TYPES = {
    panel:       { hex: 0xe53935, css: '#e53935', label: '配电箱' },
    meter:       { hex: 0x1e88e5, css: '#1e88e5', label: '电表' },
    waterValve:  { hex: 0x00acc1, css: '#00acc1', label: '水阀' },
    manifold:    { hex: 0x8d6e63, css: '#8d6e63', label: '分集水器' },
    waterHeater: { hex: 0xf4511e, css: '#f4511e', label: '热水器' },
    weakBox:     { hex: 0x00897b, css: '#00897b', label: '弱电箱' },
    other:       { hex: 0x546e7a, css: '#546e7a', label: '设备' }
  };

  /* 系统颜色 / 显示半径（mm）—— 旧模式（未声明真实圆弧/管径）沿用原有夸张半径 */
  var SYSTEM_STYLE = {
    cold:    { color: 0x2196f3, radius: 30 },
    hot:     { color: 0xe53935, radius: 30 },
    power:   { color: 0xfb8c00, radius: 24 },
    weak:    { color: 0x00897b, radius: 20 },
    heating: { color: 0xc2185b, radius: 26 },
    default: { color: 0x607d8b, radius: 14 }
  };

  /* 物理模式且拿不到设计外径时的名义设计外径（mm），仅作兜底，不代表已核产品尺寸 */
  var FALLBACK_OUTER_DIAMETER = {
    cold: 20, hot: 20, power: 20, weak: 16, heating: 20, default: 20
  };

  /* 相机自动取景：房间 + 墙体包围盒投影后，四边各留 8% 边距（5%~10% 范围内） */
  var CAMERA_FIT_MARGIN = 0.08;
  var CAMERA_FIT_MIN_RADIUS = 400;
  var CAMERA_FIT_MAX_ITER = 60;

  /* 圆弧渲染：按弦高误差控制分段数，保证“看起来是圆弧”且三角形数量可控 */
  var ARC_CHORD_ERROR_MESH = 0.4;    /* mm，渲染网格弦高误差 */
  var ARC_CHORD_ERROR_SAMPLE = 0.8;  /* mm，粒子/热力图采样折线弦高误差 */
  var ARC_TUBULAR_MIN = 4;
  var ARC_TUBULAR_MAX = 64;
  var ARC_RADIAL_SEGMENTS = 8;
  var ARC_SAMPLE_MAX_SEGMENTS = 48;

  var ROOM_COLORS = {
    living:   0xfff7e6,
    bedroom:  0xf0f7ff,
    kitchen:  0xf2fff2,
    bathroom: 0xeef8ff,
    balcony:  0xf7f7f7,
    other:    0xfafafa
  };

  var POINT_KIND_GROUP = {
    panel: 'panel',
    switch: 'switch',
    socket: 'socket',
    kitchen_socket: 'socket',
    ac_socket: 'socket',
    light: 'light',
    weak_box: 'weak',
    weak_outlet: 'weak',
    water_main: 'water',
    water_heater: 'water',
    mixed_tap: 'water',
    cold_tap: 'water',
    hot_tap: 'water',
    manifold: 'manifold'
  };

  var POINT_GROUP_COLORS = {
    panel: 0xd32f2f,
    switch: 0x8e24aa,
    socket: 0xf57c00,
    light: 0xfdd835,
    weak: 0x00897b,
    water: 0x0289d1,
    manifold: 0x6d4c41,
    other: 0x546e7a
  };

  var LABEL_FONT = 'bold 52px "PingFang SC","Microsoft YaHei","Hiragino Sans GB",sans-serif';

  /* --------------------------------------------------------------------------
   * 小工具（ES5 风格）
   * ------------------------------------------------------------------------ */

  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function fallbackNum(v, d) { return isNum(v) ? v : d; }
  function clampNum(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function distance2d(dx, dy) { return Math.sqrt(dx * dx + dy * dy); }

  function snapTo(v, step) {
    if (!isNum(step) || step <= 0) return v;
    var r = Math.round(v / step) * step;
    return r === 0 ? 0 : r;
  }

  function safeCall(fn, a, b, c) {
    if (typeof fn !== 'function') return;
    try {
      if (arguments.length <= 2) fn(a);
      else if (arguments.length === 3) fn(a, b);
      else fn(a, b, c);
    } catch (err) {
      if (root.console && root.console.error) {
        root.console.error('[PlannerScene] 回调执行出错：', err);
      }
    }
  }

  /* --------------------------------------------------------------------------
   * PlannerScene
   * ------------------------------------------------------------------------ */

  var PlannerScene = {};
  var lastView = null;

  PlannerScene.version = '1.0.0';

  /**
   * 创建 3D 视图。
   * @param {Object} options 见文件头注释，至少需要 { container: HTMLElement }
   * @returns {Object} view（若 THREE/container 缺失则返回安全 no-op 桩，避免页面崩溃）
   */
  PlannerScene.create = function (options) {
    options = options || {};

    var THREE = root.THREE;
    /* 必须在创建任何颜色、材质之前关掉：开着的时候 new THREE.Color(0x...) 当场就把色值换算掉了 */
    if (THREE && THREE.ColorManagement) THREE.ColorManagement.enabled = false;
    if (!THREE) {
      return makeStub('未找到 window.THREE，请先通过 <script> 加载 web/three.min.js');
    }

    var doc = root.document || null;
    var container = options.container;
    if (container && container.jquery) container = container[0] || container;
    if (typeof container === 'string' && doc && doc.querySelector) {
      container = doc.querySelector(container);
    }
    if (!container) {
      return makeStub('options.container 缺失或不是有效元素');
    }

    /* ======================================================================
     * 0. 视图状态
     * ==================================================================== */

    var view = null;

    var state = {
      disposed: false,
      width: 800,
      height: 600,
      house: null,
      resolved: null,
      resolvedMap: {},
      plan: null,
      ceiling: 2800,
      gridStepOption: (isNum(options.gridStep) || typeof options.gridStep === 'function')
        ? options.gridStep : GRID_DEFAULT_MM,
      gridStepOverride: null,
      pointsVisible: true,
      fittingsVisible: true,
      heights: options.heights || null,
      materials: options.materials ||
        (options.rules && options.rules.engineering && options.rules.engineering.materials) || null,
      bbox: { minX: -6000, minY: -6000, maxX: 6000, maxY: 6000 },
      hadHouse: false,
      cameraInit: false,
      autoFit: true,          /* 相机是否仍处于“自动取景”状态（用户手动缩放/平移后关闭） */
      aspect: 1,
      orientation: '',
      mode: 'select',
      topView: false,
      wallsOpacity: 1,
      layered: false,
      physicalMode: false,    /* plan.modelInfo.physicalBendsModeled === true */
      planRealZ: false,       /* plan 明确声明 z 为真实标高，错层显示不再二次偏移 */
      layers: { cold: true, hot: true, power: true, weak: true, heating: true },
      selectedPointId: null,
      selectedSegId: null,
      topPanX: 0,
      topPanZ: 0
    };

    /* 场景图 */
    var scene = null;
    var worldGroup = null;
    var gridGroup = null;
    var floorsGroup = null;
    var slabGroup = null;
    var labelsGroup = null;
    var wallsGroup = null;
    var pointsGroup = null;
    var routesRoot = null;
    var fittingsGroup = null;
    var constructionView = null;

    /* 渲染 / 相机 / 拾取 */
    var renderer = null;
    var canvas = null;
    var cameraPersp = null;
    var cameraTop = null;
    var activeCamera = null;
    var raycaster = null;
    var pointerNDC = null;
    var tmpTarget = null;
    var tmpV1 = null;
    var tmpV2 = null;
    var tmpPlane = null;
    var UP = null;

    var persp = {
      target: null,
      radius: 24000,
      theta: -0.6,
      phi: 0.9,
      minRadius: 1000,
      maxRadius: 400000
    };

    /* 共享 GPU 资源 */
    var shared = {
      sphereGeo: null,
      cylinderGeo: null,
      boxGeo: null,
      wallMatNormal: null,
      wallMatBearing: null,
      highlightSegMat: null,
      highlightPointMat: null,
      fittingMat: null,
      floorMats: {},
      segMats: {},
      pointMats: {}
    };

    /* 场景内容索引 */
    var wallMeshes = [];
    var slabMeshes = [];
    var wallLintelMeshes = [];
    var floorMeshes = [];
    var labelCount = 0;
    var pointMeshById = {};
    var pointDataById = {};
    var segmentMeshes = [];
    var segMeshById = {};
    var systemGroups = {};
    var systemCounts = {};
    var segmentCount = 0;
    var arcSegmentCount = 0;       /* 解析圆弧管段数量（真实弧渲染） */
    var arcSampleCount = 0;        /* 圆弧采样点数（供粒子/热力图/调试） */
    var fittingCount = 0;
    var selectedPointMesh = null;
    var selectedSegMesh = null;

    /* 动态效果：场景组 / 实例 / 缓存 */
    var fxRoot = null;
    var flowRoot = null;
    var pulseRoot = null;
    var heatRoot = null;
    var symbolsRoot = null;
    var marksRoot = null;
    var flowSystems = {};
    var pulseSystems = {};
    var heatRooms = [];
    var symbolGroups = {};
    var symbolRecs = [];
    var markRecs = [];
    var routeRecords = [];
    var fx = {
      flow: true,
      heatmap: true,
      pulse: true,
      symbols: true,
      marksExplicit: false,
      marksData: [],
      particleCount: 0,
      waterParticleCount: 0,
      pulseParticleCount: 0,
      symbolCount: 0,
      markCount: 0,
      houseRev: 0,
      planRev: 0,
      heatHouseRev: -1,
      heatPlanRev: -1,
      heatMobile: null,
      heatDirty: true,
      heatTimer: null,
      heatState: null,
      heatFinalized: false,
      heatElapsed: 0,
      lastTs: 0,
      markGeo: null,
      symbolTex: {},
      symbolMats: {}
    };

    /* 指针状态（鼠标 + 触摸统一走 Pointer Events） */
    var ptr = {
      byId: {},
      count: 0,
      primaryId: null,
      mode: 'none',        // 'none' | 'pending' | 'orbit' | 'pan' | 'pinch' | 'pointdrag'
      downX: 0,
      downY: 0,
      moved: 0,
      button: 0,
      panIntent: false,
      dragPointId: null,
      dragLast: null,
      pinch: null,
      pinched: false
    };

    var resizeObserver = null;
    var renderPending = false;

    /* ======================================================================
     * 1. 尺寸 / 渲染器 / 循环
     * ==================================================================== */

    function measureSize() {
      var w = 0, h = 0;
      try {
        w = container.clientWidth || 0;
        h = container.clientHeight || 0;
      } catch (err) { w = 0; h = 0; }
      if (!w || !h) {
        try {
          if (container.getBoundingClientRect) {
            var r = container.getBoundingClientRect();
            if (r && r.width && r.height) { w = r.width; h = r.height; }
          }
        } catch (err2) { /* ignore */ }
      }
      if (!w || w < 1) w = 800;
      if (!h || h < 1) h = 600;
      return { w: Math.floor(w), h: Math.floor(h) };
    }

    /* 配色和灯光是按 three.js 早期的「不做色彩空间换算」的方式调出来的。
     * 新版默认把颜色当 sRGB、在线性空间里算光照再转回 sRGB，同样的色值会变样。
     * 这里明确沿用原来的方式（create() 开头关掉 ColorManagement，这里让输出不再转 sRGB），
     * 升级 three.js 后画面保持不变。 */
    var LEGACY_LIGHT_SCALE = Math.PI;   /* r155 起光照强度不再自动乘 π，这里补回来 */

    function initRenderer() {
      try {
        renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
        if (THREE.LinearSRGBColorSpace) renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
      } catch (err) {
        renderer = null;
        if (root.console && root.console.error) {
          root.console.error('[PlannerScene] WebGLRenderer 初始化失败：', err);
        }
        return;
      }
      try {
        renderer.setPixelRatio(Math.min(root.devicePixelRatio || 1, 2));
        renderer.setClearColor(0x000000, 0);
      } catch (err2) { /* ignore */ }

      canvas = renderer.domElement || null;
      if (!canvas) { renderer = null; return; }
      if (canvas.style) {
        canvas.style.display = 'block';
        canvas.style.width = '100%';
        canvas.style.height = '100%';
        canvas.style.position = 'absolute';
        canvas.style.left = '0';
        canvas.style.top = '0';
        canvas.style.touchAction = 'none';
        canvas.style.cursor = 'default';
      }

      /* 画布用 absolute 铺满 container，需要 container 是定位上下文 */
      try {
        var positioned = false;
        if (container.style && container.style.position) positioned = true;
        if (!positioned && root.getComputedStyle) {
          var cs = root.getComputedStyle(container);
          if (cs && cs.position && cs.position !== 'static') positioned = true;
        }
        if (!positioned && container.style) container.style.position = 'relative';
      } catch (err3) { /* ignore */ }

      try { container.appendChild(canvas); } catch (err4) { /* ignore */ }
    }

    function renderFrame() {
      if (state.disposed || !renderer || !scene || !activeCamera) return;
      try {
        renderer.render(scene, activeCamera);
      } catch (err) {
        if (root.console && root.console.warn) {
          root.console.warn('[PlannerScene] render 出错：', err);
        }
      }
    }

    /* 统一渲染循环：一次 rAF 内先推进动态效果（fxStep），再渲染一帧。
     * 只要还有需要逐帧更新的效果（水流粒子 / 电脉冲 / 热力图升温或呼吸），
     * 就在本帧末尾再次 scheduleRender()，复用同一个 rAF 循环，不另起 ticker。 */
    function scheduleRender() {
      if (state.disposed || renderPending) return;
      renderPending = true;
      var step = function (ts) {
        renderPending = false;
        if (state.disposed) return;
        var hidden = !!(doc && doc.hidden);
        var now = fxNowMs(ts);
        if (hidden) {           /* 页面隐藏时暂停动画与渲染 */
          fx.lastTs = now;
          return;
        }
        var animating = false;
        try {
          if (fxAnimates()) {
            fxStep(now);
            animating = true;
          } else {
            fx.lastTs = now;
          }
        } catch (err) {
          animating = false;
          if (root.console && root.console.warn) {
            root.console.warn('[PlannerScene] 动态效果更新出错：', err);
          }
        }
        renderFrame();
        if (animating) scheduleRender();
      };
      if (root.requestAnimationFrame) {
        root.requestAnimationFrame(step);
      } else {
        setTimeout(function () { step(); }, 16);
      }
    }

    function resizeScene() {
      if (state.disposed) return;
      var s = measureSize();
      state.width = s.w;
      state.height = s.h;
      if (renderer) {
        try {
          renderer.setPixelRatio(Math.min(root.devicePixelRatio || 1, 2));
          renderer.setSize(s.w, s.h, false);
          // Match CSS dimensions to the same integer dimensions used by both cameras.
          // A fractional flex height with 100% canvas sizing otherwise stretches one axis.
          canvas.style.width = s.w + 'px';
          canvas.style.height = s.h + 'px';
        } catch (err) { /* ignore */ }
      }
      if (cameraPersp) {
        cameraPersp.aspect = s.w / Math.max(1, s.h);
        cameraPersp.updateProjectionMatrix();
        /* 尺寸/横竖屏变化：用房间+墙体包围盒投影重新取景，而不是 aspect 经验系数 */
        var prevAspect = state.aspect;
        var prevOrientation = state.orientation;
        var nextAspect = cameraPersp.aspect;
        var nextOrientation = nextAspect >= 1 ? 'landscape' : 'portrait';
        var aspectChanged = isNum(prevAspect) && prevAspect > 0 &&
          Math.abs(prevAspect - nextAspect) > 1e-3;
        var orientationChanged = !!prevOrientation && prevOrientation !== nextOrientation;
        state.aspect = nextAspect;
        state.orientation = nextOrientation;
        if (state.cameraInit && !state.topView) {
          if (orientationChanged) {
            /* 横竖屏切换：强制重新取景（保留用户观察方位角），保证户型完整可见 */
            fitPerspectiveToHouse(true);
          } else if (aspectChanged && state.autoFit) {
            /* 同方向窗口尺寸变化：仅在自动取景状态下重算 */
            fitPerspectiveToHouse(true);
          }
        }
      }
      updateTopFrustum();
      fxOnResize();
      scheduleRender();
    }

    /* ======================================================================
     * 2. 事件绑定
     * ==================================================================== */

    function attachEvents() {
      if (!canvas) return;
      canvas.addEventListener('pointerdown', onPointerDown, false);
      canvas.addEventListener('pointermove', onPointerMove, false);
      canvas.addEventListener('pointerup', onPointerUp, false);
      canvas.addEventListener('pointercancel', onPointerCancel, false);
      canvas.addEventListener('wheel', onWheel, { passive: false });
      canvas.addEventListener('contextmenu', onContextMenu, false);
      if (root.addEventListener) root.addEventListener('resize', onWindowResize, false);
      if (doc && doc.addEventListener) {
        try { doc.addEventListener('visibilitychange', onVisibilityChange, false); } catch (errVis) { /* ignore */ }
      }
      if (root.ResizeObserver && container) {
        try {
          resizeObserver = new root.ResizeObserver(function () { resizeScene(); });
          resizeObserver.observe(container);
        } catch (err) {
          resizeObserver = null;
        }
      }
    }

    function detachEvents() {
      if (canvas) {
        try {
          canvas.removeEventListener('pointerdown', onPointerDown, false);
          canvas.removeEventListener('pointermove', onPointerMove, false);
          canvas.removeEventListener('pointerup', onPointerUp, false);
          canvas.removeEventListener('pointercancel', onPointerCancel, false);
          canvas.removeEventListener('wheel', onWheel, false);
          canvas.removeEventListener('contextmenu', onContextMenu, false);
        } catch (err) { /* ignore */ }
      }
      if (root.removeEventListener) {
        try { root.removeEventListener('resize', onWindowResize, false); } catch (err2) { /* ignore */ }
      }
      if (doc && doc.removeEventListener) {
        try { doc.removeEventListener('visibilitychange', onVisibilityChange, false); } catch (err3) { /* ignore */ }
      }
      if (resizeObserver) {
        try { resizeObserver.disconnect(); } catch (err3) { /* ignore */ }
        resizeObserver = null;
      }
    }

    function onWindowResize() { resizeScene(); }

    /* 页面重新可见时恢复自动渲染（隐藏时 rAF 循环会停止） */
    function onVisibilityChange() {
      if (state.disposed) return;
      if (doc && doc.hidden) return;
      fx.lastTs = 0;
      scheduleRender();
    }

    function onContextMenu(e) {
      if (e && e.preventDefault) e.preventDefault();
    }

    function getPointerIds() {
      var ids = [];
      for (var k in ptr.byId) {
        if (Object.prototype.hasOwnProperty.call(ptr.byId, k)) ids.push(k);
      }
      return ids;
    }

    function buildPinchBaseline() {
      var ids = getPointerIds();
      if (ids.length < 2) return null;
      var a = ptr.byId[ids[0]];
      var b = ptr.byId[ids[1]];
      return {
        dist: Math.max(1, distance2d(a.x - b.x, a.y - b.y)),
        midX: (a.x + b.x) / 2,
        midY: (a.y + b.y) / 2,
        radius: persp.radius,
        zoom: cameraTop ? cameraTop.zoom : 1
      };
    }

    function onPointerDown(e) {
      if (state.disposed || !canvas || !e) return;
      if (ptr.byId[e.pointerId]) return;
      ptr.byId[e.pointerId] = { x: e.clientX, y: e.clientY };
      ptr.count++;

      if (ptr.count === 1) {
        ptr.primaryId = e.pointerId;
        ptr.downX = e.clientX;
        ptr.downY = e.clientY;
        ptr.moved = 0;
        ptr.mode = 'pending';
        ptr.button = (e.button === undefined ? 0 : e.button);
        ptr.panIntent = (ptr.button === 2 || ptr.button === 1 || !!e.shiftKey || state.topView);
        ptr.dragPointId = null;
        ptr.dragLast = null;
        ptr.pinch = null;
        ptr.pinched = false;

        /* 点中点位球 → 准备拖动 */
        if (state.mode === 'select' && ptr.button === 0) {
          var hits = pickPointIntersections(e);
          if (hits.length && hits[0].object && hits[0].object.userData &&
              hits[0].object.userData.pointId) {
            ptr.dragPointId = hits[0].object.userData.pointId;
            ptr.mode = 'pointdrag';
          }
        }
        try {
          if (canvas.setPointerCapture) canvas.setPointerCapture(e.pointerId);
        } catch (err) { /* ignore */ }
      } else if (ptr.count === 2) {
        if (ptr.dragPointId && ptr.dragLast) notifyMove(ptr.dragPointId, ptr.dragLast, 'end');
        ptr.dragPointId = null;
        ptr.dragLast = null;
        ptr.mode = 'pinch';
        ptr.pinched = true;
        ptr.pinch = buildPinchBaseline();
      }

      if (e.preventDefault) e.preventDefault();
    }

    function onPointerMove(e) {
      if (state.disposed || !canvas || !e) return;
      var rec = ptr.byId[e.pointerId];
      if (!rec) return;

      var dx = e.clientX - rec.x;
      var dy = e.clientY - rec.y;
      rec.x = e.clientX;
      rec.y = e.clientY;

      if (ptr.count >= 2) {
        handlePinchMove();
        if (e.preventDefault) e.preventDefault();
        return;
      }
      if (e.pointerId !== ptr.primaryId) return;

      ptr.moved = Math.max(ptr.moved, distance2d(e.clientX - ptr.downX, e.clientY - ptr.downY));

      if (ptr.mode === 'pointdrag' && ptr.dragPointId) {
        if (ptr.moved > 3) doPointDrag(e);
        if (e.preventDefault) e.preventDefault();
        return;
      }

      if (ptr.mode === 'pending' && ptr.moved > 3) {
        ptr.mode = ptr.panIntent ? 'pan' : 'orbit';
        updateCursor();
      }
      if (ptr.mode === 'orbit') {
        orbitBy(dx, dy);
        scheduleRender();
      } else if (ptr.mode === 'pan') {
        panBy(dx, dy);
        scheduleRender();
      }

      if (e.preventDefault) e.preventDefault();
    }

    function finishPointer(e, cancelled) {
      if (!e) return;
      var rec = ptr.byId[e.pointerId];
      if (!rec) return;
      delete ptr.byId[e.pointerId];
      ptr.count = Math.max(0, ptr.count - 1);
      try {
        if (canvas && canvas.releasePointerCapture) canvas.releasePointerCapture(e.pointerId);
      } catch (err) { /* ignore */ }

      if (ptr.count > 0) {
        if (ptr.count === 1) {
          var ids = getPointerIds();
          ptr.primaryId = ids[0];
          ptr.downX = ptr.byId[ids[0]].x;
          ptr.downY = ptr.byId[ids[0]].y;
          ptr.moved = 0;
          ptr.mode = 'pending';
          ptr.panIntent = (ptr.button === 2 || ptr.button === 1 || state.topView);
          ptr.dragPointId = null;
          ptr.dragLast = null;
          ptr.pinch = null;
          ptr.pinched = true;   /* 捏合手势剩余的那一下不算点击 */
        }
        return;
      }

      var dragId = ptr.dragPointId;
      var dragLast = ptr.dragLast;
      var wasMoved = ptr.moved;
      var pinched = ptr.pinched;
      var button = (e.button === undefined ? 0 : e.button);

      if (dragId && dragLast) notifyMove(dragId, dragLast, 'end');

      var isClick = !cancelled && !pinched && wasMoved < 5;
      if (isClick && button === 0 && !(dragId && dragLast)) {
        handleClick(e);
      }

      ptr.mode = 'none';
      ptr.dragPointId = null;
      ptr.dragLast = null;
      ptr.pinched = false;
      ptr.primaryId = null;
      ptr.count = 0;
      updateCursor();
    }

    function onPointerUp(e) { finishPointer(e, false); }
    function onPointerCancel(e) { finishPointer(e, true); }

    function onWheel(e) {
      if (state.disposed || !e) return;
      if (e.preventDefault) e.preventDefault();
      var d = e.deltaY || 0;
      if (e.deltaMode === 1) d *= 16;
      else if (e.deltaMode === 2) d *= 100;
      if (!d) return;

      if (state.topView && cameraTop) {
        cameraTop.zoom = clampNum(cameraTop.zoom * Math.exp(-d * 0.0015), 0.05, 12);
        cameraTop.updateProjectionMatrix();
      } else {
        persp.radius = clampNum(persp.radius * Math.exp(d * 0.0012), persp.minRadius, persp.maxRadius);
        state.autoFit = false;   /* 用户手动缩放后不再由 resize 自动改距离 */
        applyPerspectiveCamera();
      }
      scheduleRender();
    }

    function handlePinchMove() {
      var ids = getPointerIds();
      if (ids.length < 2) return;
      var a = ptr.byId[ids[0]];
      var b = ptr.byId[ids[1]];
      var dist = Math.max(1, distance2d(a.x - b.x, a.y - b.y));
      var midX = (a.x + b.x) / 2;
      var midY = (a.y + b.y) / 2;

      if (!ptr.pinch) {
        ptr.pinch = { dist: dist, midX: midX, midY: midY, radius: persp.radius, zoom: cameraTop ? cameraTop.zoom : 1 };
        return;
      }
      var ratio = ptr.pinch.dist / dist;

      if (state.topView && cameraTop) {
        cameraTop.zoom = clampNum(ptr.pinch.zoom / Math.max(0.0001, ratio), 0.05, 12);
        cameraTop.updateProjectionMatrix();
      } else {
        persp.radius = clampNum(ptr.pinch.radius * ratio, persp.minRadius, persp.maxRadius);
        state.autoFit = false;
        applyPerspectiveCamera();
      }
      var pdx = midX - ptr.pinch.midX;
      var pdy = midY - ptr.pinch.midY;
      if (pdx || pdy) panBy(pdx, pdy);
      ptr.pinch.midX = midX;
      ptr.pinch.midY = midY;
      scheduleRender();
    }

    function updateCursor() {
      if (!canvas || !canvas.style) return;
      var c = 'default';
      if (state.mode === 'add') c = 'crosshair';
      else if (ptr.mode === 'orbit' || ptr.mode === 'pan') c = 'grabbing';
      canvas.style.cursor = c;
    }

    /* 当前吸附步长：view.setGridStep() 覆盖 > options.gridStep（数字或 getter） > 50 */
    function currentGridStep() {
      if (isNum(state.gridStepOverride) && state.gridStepOverride > 0) {
        return state.gridStepOverride;
      }
      var src = state.gridStepOption;
      if (typeof src === 'function') {
        try {
          var live = src();
          if (isNum(live) && live > 0) return live;
        } catch (err) {
          if (root.console && root.console.warn) {
            root.console.warn('[PlannerScene] options.gridStep getter 执行出错：', err);
          }
        }
      }
      if (isNum(src) && src > 0) return src;
      return GRID_DEFAULT_MM;
    }

    function orbitBy(dx, dy) {
      if (state.topView) { panBy(dx, dy); return; }
      persp.theta -= dx * 0.006;
      persp.phi = clampNum(persp.phi - dy * 0.005, 0.05, Math.PI / 2 - 0.02);
      state.autoFit = false;
      applyPerspectiveCamera();
    }

    function panBy(dx, dy) {
      if (!dx && !dy) return;

      if (state.topView && cameraTop) {
        var wppTop = (cameraTop.top - cameraTop.bottom) / Math.max(1, state.height) /
          Math.max(0.01, cameraTop.zoom);
        cameraTop.position.x -= dx * wppTop;
        cameraTop.position.z -= dy * wppTop;
        state.topPanX -= dx * wppTop;
        state.topPanZ -= dy * wppTop;
        cameraTop.updateMatrixWorld();
        return;
      }

      if (!cameraPersp) return;
      cameraPersp.updateMatrixWorld();
      var right = tmpV1.setFromMatrixColumn(cameraPersp.matrixWorld, 0);
      var up = tmpV2.setFromMatrixColumn(cameraPersp.matrixWorld, 1);
      var wpp = 2 * persp.radius * Math.tan((cameraPersp.fov * Math.PI / 180) / 2) /
        Math.max(1, state.height);
      persp.target.x += -right.x * dx * wpp + up.x * dy * wpp;
      persp.target.y += -right.y * dx * wpp + up.y * dy * wpp;
      persp.target.z += -right.z * dx * wpp + up.z * dy * wpp;
      state.autoFit = false;
      applyPerspectiveCamera();
    }

    /* ======================================================================
     * 3. 射线拾取 / 交互逻辑
     * ==================================================================== */

    function setRayFromEvent(e) {
      if (!canvas || !activeCamera || !raycaster) return false;
      var rect = null;
      try { rect = canvas.getBoundingClientRect(); } catch (err) { rect = null; }
      var left = rect ? (rect.left || 0) : 0;
      var top = rect ? (rect.top || 0) : 0;
      var w = (rect && rect.width) ? rect.width : state.width;
      var h = (rect && rect.height) ? rect.height : state.height;
      if (!w || !h) return false;

      pointerNDC.x = ((e.clientX - left) / w) * 2 - 1;
      pointerNDC.y = -((e.clientY - top) / h) * 2 + 1;

      /* 保证世界矩阵是最新的（首帧渲染前 / 无 rAF 环境下也能正确拾取） */
      if (scene && scene.updateMatrixWorld) scene.updateMatrixWorld();
      if (activeCamera.updateMatrixWorld) activeCamera.updateMatrixWorld();
      raycaster.near = 0;
      raycaster.far = 200000;
      raycaster.setFromCamera(pointerNDC, activeCamera);
      return true;
    }

    function pointMeshList() {
      var list = [];
      if (!state.pointsVisible) return list;
      for (var id in pointMeshById) {
        if (Object.prototype.hasOwnProperty.call(pointMeshById, id)) {
          list.push(pointMeshById[id]);
        }
      }
      return list;
    }

    function visibleSegmentList() {
      var list = [];
      for (var i = 0; i < segmentMeshes.length; i++) {
        var m = segmentMeshes[i];
        if (!m || m.visible === false) continue;
        if (m.parent && m.parent.visible === false) continue;
        list.push(m);
      }
      return list;
    }

    function pickPointIntersections(e) {
      if (!setRayFromEvent(e)) return [];
      var list = pointMeshList();
      if (!list.length) return [];
      return raycaster.intersectObjects(list, false);
    }

    /* 屏幕空间最近点位（用于小尺寸点位球的点击吸附） */
    function nearestPointByScreen(e) {
      if (!activeCamera || !canvas || !e) return null;
      var rect = canvas.getBoundingClientRect();
      if (!rect || !rect.width || !rect.height) return null;
      var tmp = new THREE.Vector3();
      var best = null, bestD = 14;
      for (var id in pointDataById) {
        if (!Object.prototype.hasOwnProperty.call(pointDataById, id)) continue;
        var d = pointDataById[id];
        tmp.set(d.x, d.z, -d.y).project(activeCamera);
        if (tmp.z < -1 || tmp.z > 1) continue;
        var sx = rect.left + (tmp.x * 0.5 + 0.5) * rect.width;
        var sy = rect.top + (-tmp.y * 0.5 + 0.5) * rect.height;
        var dist = Math.sqrt((e.clientX - sx) * (e.clientX - sx) + (e.clientY - sy) * (e.clientY - sy));
        if (dist < bestD) { bestD = dist; best = d; }
      }
      return best;
    }

    function handleClick(e) {
      if (state.disposed || !state.house) return;

      /* add 模式：只落点，不选择 */
      if (state.mode === 'add') {
        if (!setRayFromEvent(e)) return;
        tmpPlane.constant = 0;
        var hitFloor = raycaster.ray.intersectPlane(tmpPlane, tmpTarget);
        if (!hitFloor) return;
        var px = snapTo(tmpTarget.x, currentGridStep());
        var py = snapTo(-tmpTarget.z, currentGridStep());
        safeCall(options.onAddPoint, [px, py], e);
        return;
      }

      /* select 模式：线段、点位同时拾取，取射线距离更近者 */
      if (!setRayFromEvent(e)) return;
      var pointHits = [];
      var segHits = [];
      var pList = pointMeshList();
      if (pList.length) pointHits = raycaster.intersectObjects(pList, false);
      /* 点位球在远景下较小：若射线未命中，则按屏幕距离就近吸附（14 像素内） */
      if (!pointHits.length) {
        var screenPt = nearestPointByScreen(e);
        if (screenPt) pointHits = [{ object: pointMeshById[screenPt.id], distance: 0, point: screenPt }];
      }
      var sList = visibleSegmentList();
      if (sList.length) segHits = raycaster.intersectObjects(sList, false);

      var ptHit = pointHits.length ? pointHits[0] : null;
      var segHit = segHits.length ? segHits[0] : null;
      var choose = null;
      if(constructionView&&(!ptHit&&!segHit||e.altKey)){var entities=constructionView.pickable(),entityHits=entities.length?raycaster.intersectObjects(entities,false):[];if(entityHits.length){pointSelectApply(null);segSelectApply(null);constructionView.select(entityHits[0].object.userData.constructionEntityId);return;}}
      if (segHit && ptHit) choose = (ptHit.distance <= segHit.distance + 1) ? 'point' : 'segment';
      else if (segHit) choose = 'segment';
      else if (ptHit) choose = 'point';

      if (choose === 'point') {
        var pdata = ptHit.object.userData.point;
        pointSelectApply(pdata.id);
        segSelectApply(null);
        safeCall(options.onSelectSegment, null, e);
        safeCall(options.onSelectPoint, pdata, e);
      } else if (choose === 'segment') {
        var sdata = segHit.object.userData.seg;
        segSelectApply(sdata.id);
        pointSelectApply(null);
        safeCall(options.onSelectSegment, sdata, e);
        safeCall(options.onSelectPoint, null, e);
      } else {
        pointSelectApply(null);
        segSelectApply(null);
        safeCall(options.onSelectSegment, null, e);
        safeCall(options.onSelectPoint, null, e);
      }
    }

    function doPointDrag(e) {
      var id = ptr.dragPointId;
      if (!id) return;
      var data = pointDataById[id];
      if (!data) return;
      if (!setRayFromEvent(e)) return;

      tmpPlane.constant = -data.z;
      var hit = raycaster.ray.intersectPlane(tmpPlane, tmpTarget);
      if (!hit) return;

      var nx = snapTo(tmpTarget.x, currentGridStep());
      var ny = snapTo(-tmpTarget.z, currentGridStep());
      if (isNum(data.x) && data.x === nx && data.y === ny && ptr.dragLast) return;

      data.x = nx;
      data.y = ny;
      var mesh = pointMeshById[id];
      if (mesh) mesh.position.set(nx, data.z, -ny);
      fxMovePointSymbol(id, nx, ny, data.z);
      ptr.dragLast = [nx, ny];
      notifyMove(id, ptr.dragLast, 'move');
      scheduleRender();
    }

    function notifyMove(id, xy, phase) {
      safeCall(options.onMovePoint, id, [xy[0], xy[1]], phase);
    }

    /* ======================================================================
     * 4. 共享资源（几何 / 材质）
     * ==================================================================== */

    function createSharedResources() {
      shared.sphereGeo = new THREE.SphereGeometry(POINT_RADIUS, 14, 10);
      shared.cylinderGeo = new THREE.CylinderGeometry(1, 1, 1, 8, 1, false);
      shared.boxGeo = new THREE.BoxGeometry(1, 1, 1);

      /* forceSinglePass：新版 three.js 会把「双面 + 半透明」的材质画两遍（先背面再正面），
       * 同一块玻璃、楼板叠两层就变深了。这里保持只画一遍，和原来的观感一致。 */
      shared.slabMat = new THREE.MeshStandardMaterial({
        color: 0xc6ced7, roughness: 0.98, metalness: 0.0,
        transparent: true, opacity: 0.9, side: THREE.DoubleSide, forceSinglePass: true
      });
      shared.wallMatNormal = new THREE.MeshStandardMaterial({
        color: 0x9aa3ad, roughness: 0.95, metalness: 0.02
      });
      shared.wallMatBearing = new THREE.MeshStandardMaterial({
        color: 0x6f7680, roughness: 0.95, metalness: 0.02
      });
      /* 窗扇玻璃（门洞直接留空，不画门扇） */
      shared.windowMat = new THREE.MeshStandardMaterial({
        color: 0x81d4fa, transparent: true, opacity: 0.34,
        roughness: 0.08, metalness: 0.15, side: THREE.DoubleSide, forceSinglePass: true
      });
      applyWallsOpacityToMaterials();

      shared.highlightSegMat = new THREE.MeshStandardMaterial({
        color: 0xffeb3b, emissive: 0xffb300, emissiveIntensity: 0.65,
        roughness: 0.35, metalness: 0.1
      });
      shared.highlightPointMat = new THREE.MeshStandardMaterial({
        color: 0xfff176, emissive: 0xff6f00, emissiveIntensity: 0.65,
        roughness: 0.4, metalness: 0.1
      });
      shared.fittingMat = new THREE.MeshStandardMaterial({
        color: 0xc0ca33, emissive: 0x827717, emissiveIntensity: 0.25,
        roughness: 0.65, metalness: 0.1
      });

      var type;
      for (type in ROOM_COLORS) {
        if (!Object.prototype.hasOwnProperty.call(ROOM_COLORS, type)) continue;
        shared.floorMats[type] = new THREE.MeshStandardMaterial({
          color: ROOM_COLORS[type],
          roughness: 0.95,
          metalness: 0.0,
          transparent: true,
          opacity: 0.95,
          polygonOffset: true,
          polygonOffsetFactor: 2,
          polygonOffsetUnits: 4
        });
      }

      for (var i = 0; i < SYSTEMS.length; i++) {
        var style = SYSTEM_STYLE[SYSTEMS[i]];
        shared.segMats[SYSTEMS[i]] = new THREE.MeshStandardMaterial({
          color: style.color,
          emissive: style.color,
          emissiveIntensity: 0.32,
          roughness: 0.5,
          metalness: 0.15
        });
      }
    }

    function applyLayeredFloorOpacity() {
      if (slabGroup) slabGroup.visible = !!state.layered;
      var buried = state.plan && state.plan.modelInfo && state.plan.modelInfo.realZ && state.plan.segments.some(function(s){return s.from[2]<0 || s.to[2]<0;});
      for (var type in shared.floorMats) {
        if (!Object.prototype.hasOwnProperty.call(shared.floorMats, type)) continue;
        var m = shared.floorMats[type];
        if (!m) continue;
        if (state.layered || buried) {
          // Keep the actual pipe elevations; make the covering floor transparent.
          m.transparent = true; m.opacity = buried && state.topView ? 0.12 : LAYER_FLOOR_OPACITY; m.depthWrite = false;
        } else {
          m.transparent = true; m.opacity = NO_LAYER_FLOOR_OPACITY; m.depthWrite = true;
        }
        m.needsUpdate = true;
      }
    }

    function floorMaterialFor(type) {
      var key = (type && shared.floorMats[type]) ? type : 'other';
      return shared.floorMats[key] || shared.floorMats.other;
    }

    function segMaterialFor(system) {
      var key = (SYSTEM_STYLE[system] ? system : 'default');
      if (key === 'default' && !shared.segMats.default) {
        shared.segMats.default = new THREE.MeshStandardMaterial({
          color: SYSTEM_STYLE.default.color,
          emissive: SYSTEM_STYLE.default.color,
          emissiveIntensity: 0.3,
          roughness: 0.5,
          metalness: 0.15
        });
      }
      return shared.segMats[key] || shared.segMats.default;
    }

    function segRadiusFor(system) {
      var style = SYSTEM_STYLE[system] || SYSTEM_STYLE.default;
      return style.radius;
    }

    /* ---- 物理管径（新解析模式） ---- */

    /* 是否为新几何模式：真实圆弧 / 真实管径。旧模式（缺 modelInfo）完全走旧逻辑。 */
    function planUsesPhysicalGeometry(plan) {
      var mi = plan && plan.modelInfo;
      if (!mi) return false;
      if (mi.physicalBendsModeled === true) return true;
      var rg = mi.routeGeometry;
      return rg === 'explicit-arcs' || rg === 'arcs' || rg === 'physical-arcs';
    }

    /* plan 是否声明了真实 z 标高（用于抑制 setLayered 的显示偏移，避免双重下沉） */
    function planDeclaresRealZ(plan) {
      var mi = plan && plan.modelInfo;
      if (!mi) return false;
      return mi.realZ === true || mi.zPhysical === true || mi.zModeled === true ||
        mi.coordinates === 'mm-physical';
    }

    function materialEntryForSpec(spec) {
      var maps = [state.materials];
      var planMi = state.plan && state.plan.modelInfo;
      if (planMi && planMi.materials) maps.push(planMi.materials);
      if (options && options.materials) maps.push(options.materials);
      for (var m = 0; m < maps.length; m++) {
        var map = maps[m];
        if (!map || !spec) continue;
        var entry = map[String(spec)];
        if (entry && isNum(entry.outerDiameterMm) && entry.outerDiameterMm > 0) {
          return entry.outerDiameterMm;
        }
      }
      return null;
    }

    /* 从规格字符串尾部解析设计外径：PPR-20 → 20，PE-RT-16 → 16，PVC-25 → 25 */
    function specOuterDiameterMm(spec) {
      if (spec === undefined || spec === null) return null;
      var m = /(\d+(?:\.\d+)?)\s*$/.exec(String(spec));
      if (!m) return null;
      var v = Number(m[1]);
      return (isFinite(v) && v > 0) ? v : null;
    }

    /* 管段设计外径（mm）：seg.outerDiameterMm > geometry.outerDiameterMm > 材料表 > spec 尾部数字 > 系统兜底 */
    function segOuterDiameterMm(seg, system) {
      if (!seg) return FALLBACK_OUTER_DIAMETER[system] || 20;
      if (isNum(seg.outerDiameterMm) && seg.outerDiameterMm > 0) return seg.outerDiameterMm;
      if (seg.geometry && isNum(seg.geometry.outerDiameterMm) && seg.geometry.outerDiameterMm > 0) {
        return seg.geometry.outerDiameterMm;
      }
      var od = materialEntryForSpec(seg.spec);
      if (od) return od;
      var specOd = specOuterDiameterMm(seg.spec);
      if (specOd) return specOd;
      return FALLBACK_OUTER_DIAMETER[system] || 20;
    }

    /* 渲染半径：新物理模式按真实外径/2；旧模式保留原有夸张显示半径（兼容旧接口） */
    function segRenderRadius(seg, system) {
      if (state.physicalMode) {
        var od = segOuterDiameterMm(seg, system);
        return Math.max(0.5, od / 2);
      }
      return segRadiusFor(system);
    }

    function pointMaterialFor(kind) {
      var group = POINT_KIND_GROUP[kind] || 'other';
      var color = POINT_GROUP_COLORS[group] || POINT_GROUP_COLORS.other;
      if (!shared.pointMats[group]) {
        shared.pointMats[group] = new THREE.MeshStandardMaterial({
          color: color,
          emissive: color,
          emissiveIntensity: 0.38,
          roughness: 0.42,
          metalness: 0.12
        });
      }
      return shared.pointMats[group];
    }

    /* ======================================================================
     * 5. 相机 / 光照 / 网格
     * ==================================================================== */

    function bboxInfo() {
      var bb = state.bbox;
      var w = Math.max(1000, bb.maxX - bb.minX);
      var h = Math.max(1000, bb.maxY - bb.minY);
      return {
        cx: (bb.minX + bb.maxX) / 2,
        cy: (bb.minY + bb.maxY) / 2,
        w: w,
        h: h,
        diag: Math.sqrt(w * w + h * h)
      };
    }

    function computeHouseBBox(house) {
      var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      var any = false;

      function add(x, y) {
        if (!isNum(x) || !isNum(y)) return;
        any = true;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }

      if (house) {
        var walls = house.walls || [];
        for (var i = 0; i < walls.length; i++) {
          var w = walls[i];
          if (w && w.from) add(w.from[0], w.from[1]);
          if (w && w.to) add(w.to[0], w.to[1]);
        }
        var rooms = house.rooms || [];
        for (var r = 0; r < rooms.length; r++) {
          var poly = rooms[r] && rooms[r].polygon;
          if (!poly) continue;
          for (var p = 0; p < poly.length; p++) add(poly[p][0], poly[p][1]);
        }
        var pts = house.points || [];
        for (var k = 0; k < pts.length; k++) {
          if (pts[k] && pts[k].position) add(pts[k].position[0], pts[k].position[1]);
        }
        var noGo = house.noGoZones || [];
        for (var n = 0; n < noGo.length; n++) {
          var np = noGo[n] && noGo[n].polygon;
          if (!np) continue;
          for (var q = 0; q < np.length; q++) add(np[q][0], np[q][1]);
        }
      }

      if (!any) return { minX: -6000, minY: -6000, maxX: 6000, maxY: 6000 };
      return { minX: minX, minY: minY, maxX: maxX, maxY: maxY };
    }

    function bboxDiffers(prev, next) {
      if (!prev || !next) return true;
      var pw = prev.maxX - prev.minX;
      var ph = prev.maxY - prev.minY;
      var nw = next.maxX - next.minX;
      var nh = next.maxY - next.minY;
      if (!isNum(pw) || !isNum(ph) || pw <= 0 || ph <= 0) return true;
      if (Math.abs(nw - pw) > Math.max(1000, pw * 0.2)) return true;
      if (Math.abs(nh - ph) > Math.max(1000, ph * 0.2)) return true;
      var pcx = (prev.minX + prev.maxX) / 2;
      var pcy = (prev.minY + prev.maxY) / 2;
      var ncx = (next.minX + next.maxX) / 2;
      var ncy = (next.minY + next.maxY) / 2;
      if (distance2d(ncx - pcx, ncy - pcy) > Math.max(1000, pw * 0.25)) return true;
      return false;
    }

    /* 房间 + 墙体（含外皮）围成的包围盒：相机自动取景的几何依据。
     * 只用 rooms / walls（外加层高），不把点位、家具、标注算进去，避免取景被
     * 个别悬空元素拉偏；外墙厚度按最大值 / 2 外扩。 */
    function houseFitBounds() {
      var ceiling = isNum(state.ceiling) ? state.ceiling : 2800;
      var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      var maxThickness = 0;
      var any = false;

      function add(x, y) {
        if (!isNum(x) || !isNum(y)) return;
        any = true;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }

      if (state.house) {
        var rooms = state.house.rooms || [];
        for (var i = 0; i < rooms.length; i++) {
          var poly = rooms[i] && rooms[i].polygon;
          if (!poly) continue;
          for (var p = 0; p < poly.length; p++) add(poly[p][0], poly[p][1]);
        }
        var walls = state.house.walls || [];
        for (var w = 0; w < walls.length; w++) {
          var wall = walls[w];
          if (!wall || !wall.from || !wall.to) continue;
          add(wall.from[0], wall.from[1]);
          add(wall.to[0], wall.to[1]);
          var t = fallbackNum(wall.thickness, 200);
          if (t > maxThickness) maxThickness = t;
        }
      }

      if (!any) {
        var bb = state.bbox || { minX: -6000, minY: -6000, maxX: 6000, maxY: 6000 };
        minX = bb.minX; maxX = bb.maxX;
        minY = bb.minY; maxY = bb.maxY;
        maxThickness = 200;
      }
      var pad = Math.max(0, maxThickness / 2) + 10;
      return {
        minX: minX - pad, maxX: maxX + pad,
        minY: minY - pad, maxY: maxY + pad,
        minZ: 0, maxZ: ceiling
      };
    }

    /* 相机视矩阵基向量：forward = -dir，right = normalize(cross(forward, worldUp))，up = cross(right, forward) */
    function viewBasis(theta, phi) {
      var sinP = Math.sin(phi), cosP = Math.cos(phi);
      var dirX = sinP * Math.sin(theta);
      var dirY = cosP;
      var dirZ = sinP * Math.cos(theta);
      var fx = -dirX, fy = -dirY, fz = -dirZ;
      var rx = -fz, ry = 0, rz = fx;
      var rLen = Math.sqrt(rx * rx + rz * rz);
      if (!(rLen > 1e-9)) { rx = 1; ry = 0; rz = 0; rLen = 1; }
      rx /= rLen; ry /= rLen; rz /= rLen;
      var ux = ry * fz - rz * fy;
      var uy = rz * fx - rx * fz;
      var uz = rx * fy - ry * fx;
      return {
        dirX: dirX, dirY: dirY, dirZ: dirZ,
        fx: fx, fy: fy, fz: fz,
        rx: rx, ry: ry, rz: rz,
        ux: ux, uy: uy, uz: uz
      };
    }

    function fitCornerList() {
      var fit = houseFitBounds();
      var corners = [];
      var xs = [fit.minX, fit.maxX];
      var ys = [fit.minZ, fit.maxZ];
      var zs = [-fit.maxY, -fit.minY];
      for (var a = 0; a < 2; a++) {
        for (var b = 0; b < 2; b++) {
          for (var c = 0; c < 2; c++) corners.push([xs[a], ys[b], zs[c]]);
        }
      }
      return corners;
    }

    /* 房间+墙体包围盒 8 个角点的 NDC 投影范围；allFront=false 表示有角点在相机后方 */
    function projectionBounds(basis, target, radius, tanX, tanY) {
      var corners = fitCornerList();
      var px = target.x + basis.dirX * radius;
      var py = target.y + basis.dirY * radius;
      var pz = target.z + basis.dirZ * radius;
      var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (var i = 0; i < corners.length; i++) {
        var vx = corners[i][0] - px;
        var vy = corners[i][1] - py;
        var vz = corners[i][2] - pz;
        var front = vx * basis.fx + vy * basis.fy + vz * basis.fz;
        if (front <= 1) return { allFront: false, minX: -1, maxX: 1, minY: -1, maxY: 1 };
        var sx = (vx * basis.rx + vy * basis.ry + vz * basis.rz) / front / tanX;
        var sy = (vx * basis.ux + vy * basis.uy + vz * basis.uz) / front / tanY;
        if (sx < minX) minX = sx;
        if (sx > maxX) maxX = sx;
        if (sy < minY) minY = sy;
        if (sy > maxY) maxY = sy;
      }
      return { allFront: true, minX: minX, maxX: maxX, minY: minY, maxY: maxY };
    }

    /* 给定方位角 / 俯仰角，用包围盒 8 角点投影求满足四边 margin 的最小相机距离。
     * 解析投影 + 二分求解，不依赖临时相机对象，reset/初载/横竖屏都能复用。 */
    function computeFitRadius(theta, phi, fovDeg, aspect, margin, target) {
      var fit = houseFitBounds();
      var w = Math.max(1, fit.maxX - fit.minX);
      var h = Math.max(1, fit.maxY - fit.minY);
      var d = Math.max(1, fit.maxZ - fit.minZ);
      var diag = Math.sqrt(w * w + h * h + d * d);
      var limit = 1 - 2 * clampNum(isNum(margin) ? margin : CAMERA_FIT_MARGIN, 0.02, 0.2);
      var asp = (isNum(aspect) && aspect > 0) ? aspect : 1;
      var fov = (isNum(fovDeg) && fovDeg > 0) ? fovDeg : 45;
      var tanY = Math.tan(fov * Math.PI / 360);
      var tanX = tanY * asp;
      var basis = viewBasis(theta, phi);
      var tgt = target || {
        x: (fit.minX + fit.maxX) / 2,
        y: (fit.minZ + fit.maxZ) / 2,
        z: -(fit.minY + fit.maxY) / 2
      };

      function maxNdc(radius) {
        var b = projectionBounds(basis, tgt, radius, tanX, tanY);
        if (!b.allFront) return Infinity;
        var mx = Math.max(Math.abs(b.minX), Math.abs(b.maxX));
        var my = Math.max(Math.abs(b.minY), Math.abs(b.maxY));
        return mx > my ? mx : my;
      }

      var hi = diag * 4;
      var guard = 0;
      while (maxNdc(hi) > limit && guard++ < 48) hi *= 2;
      var lo = Math.max(CAMERA_FIT_MIN_RADIUS, diag * 1e-4);
      for (var it = 0; it < CAMERA_FIT_MAX_ITER; it++) {
        var mid = (lo + hi) / 2;
        if (maxNdc(mid) > limit) lo = mid; else hi = mid;
      }
      return hi;
    }

    /* 把包围盒投影范围平移到画面中心：平移 target（相机随之平移）后再重新求距离，
     * 使限制边距那一轴两边都接近 8%，而不是一边 8%、一边 23%。 */
    function centerPerspectiveTarget(theta, phi) {
      if (!cameraPersp) return;
      var basis = viewBasis(theta, phi);
      var tanY = Math.tan(cameraPersp.fov * Math.PI / 360);
      var tanX = tanY * Math.max(0.01, cameraPersp.aspect);
      for (var it = 0; it < 4; it++) {
        var b = projectionBounds(basis, persp.target, persp.radius, tanX, tanY);
        if (!b.allFront) return;
        var cx = (b.minX + b.maxX) / 2;
        var cy = (b.minY + b.maxY) / 2;
        if (Math.abs(cx) < 1e-4 && Math.abs(cy) < 1e-4) return;
        var depth = Math.max(1, persp.radius);
        var sx = cx * tanX * depth;
        var sy = cy * tanY * depth;
        persp.target.x += basis.rx * sx + basis.ux * sy;
        persp.target.y += basis.ry * sx + basis.uy * sy;
        persp.target.z += basis.rz * sx + basis.uz * sy;
      }
    }

    /* 按当前方位角/屏幕比例自动求距离并居中（reset / 初载 / 横竖屏共用） */
    function applyAutoFitRadius() {
      if (!cameraPersp) return;
      persp.radius = computeFitRadius(
        persp.theta, persp.phi, cameraPersp.fov, cameraPersp.aspect,
        CAMERA_FIT_MARGIN, persp.target
      );
      for (var pass = 0; pass < 3; pass++) {
        centerPerspectiveTarget(persp.theta, persp.phi);
        persp.radius = computeFitRadius(
          persp.theta, persp.phi, cameraPersp.fov, cameraPersp.aspect,
          CAMERA_FIT_MARGIN, persp.target
        );
      }
      persp.radius = clampNum(persp.radius, persp.minRadius, persp.maxRadius);
      state.autoFit = true;
    }

    /* 默认观察方向：从东南上方看向户型中心（与旧版 0.6/0.9/0.9 偏移一致） */
    function defaultViewAngles() {
      var ox = 0.6, oy = 0.9, oz = 0.9;
      var len = Math.sqrt(ox * ox + oy * oy + oz * oz);
      return { theta: Math.atan2(ox, oz), phi: Math.acos(clampNum(oy / len, -1, 1)) };
    }

    function setPerspectiveTarget() {
      var fit = houseFitBounds();
      persp.target.set(
        (fit.minX + fit.maxX) / 2,
        (fit.minZ + fit.maxZ) / 2,
        -(fit.minY + fit.maxY) / 2
      );
      var diag = Math.sqrt(
        Math.pow(fit.maxX - fit.minX, 2) +
        Math.pow(fit.maxY - fit.minY, 2) +
        Math.pow(fit.maxZ - fit.minZ, 2)
      );
      diag = Math.max(6000, diag);
      persp.minRadius = Math.max(CAMERA_FIT_MIN_RADIUS, diag * 0.12);
      persp.maxRadius = Math.max(5000, diag * 10);
    }

    function computeDefaultCamera() {
      var angles = defaultViewAngles();
      persp.theta = angles.theta;
      persp.phi = angles.phi;
      setPerspectiveTarget();
      state.aspect = state.width / Math.max(1, state.height);
      state.orientation = state.aspect >= 1 ? 'landscape' : 'portrait';
      applyAutoFitRadius();

      state.topPanX = 0;
      state.topPanZ = 0;
      if (cameraTop) cameraTop.zoom = 1;
    }

    /* 横竖屏 / 窗口尺寸变化时重新取景；keepOrientation=true 保留用户当前方位角 */
    function fitPerspectiveToHouse(keepOrientation) {
      if (!cameraPersp) return;
      if (!keepOrientation) {
        var angles = defaultViewAngles();
        persp.theta = angles.theta;
        persp.phi = angles.phi;
      }
      persp.phi = clampNum(persp.phi, 0.05, Math.PI / 2 - 0.02);
      setPerspectiveTarget();
      applyAutoFitRadius();
      applyPerspectiveCamera();
    }

    function applyPerspectiveCamera() {
      if (!cameraPersp) return;
      var sp = Math.sin(persp.phi);
      var cp = Math.cos(persp.phi);
      var r = persp.radius;
      cameraPersp.position.set(
        persp.target.x + r * sp * Math.sin(persp.theta),
        persp.target.y + r * cp,
        persp.target.z + r * sp * Math.cos(persp.theta)
      );
      cameraPersp.up.set(0, 1, 0);
      cameraPersp.lookAt(persp.target.x, persp.target.y, persp.target.z);
    }

    function updateTopFrustum() {
      if (!cameraTop) return;
      var fit = houseFitBounds();
      var ceiling = isNum(state.ceiling) ? state.ceiling : 2800;
      var w = Math.max(1000, fit.maxX - fit.minX);
      var h = Math.max(1000, fit.maxY - fit.minY);
      var cx = (fit.minX + fit.maxX) / 2;
      var cy = (fit.minY + fit.maxY) / 2;
      var diag = Math.max(6000, Math.sqrt(w * w + h * h));
      var pad = 1 / Math.max(0.5, 1 - 2 * CAMERA_FIT_MARGIN);
      var halfW = Math.max(1000, w * 0.5 * pad);
      var halfH = Math.max(1000, h * 0.5 * pad);
      var aspect = state.width / Math.max(1, state.height);
      if (halfW / halfH < aspect) halfW = halfH * aspect;
      else halfH = halfW / aspect;

      cameraTop.left = -halfW;
      cameraTop.right = halfW;
      cameraTop.top = halfH;
      cameraTop.bottom = -halfH;
      cameraTop.near = 1;
      cameraTop.far = 200000;
      cameraTop.position.set(
        cx + state.topPanX,
        Math.max(ceiling * 2.5, diag * 1.5, 5000),
        -cy + state.topPanZ
      );
      cameraTop.up.set(0, 0, -1);   /* 屏幕上方 = 世界 -Z = 规划 +y（北） */
      cameraTop.lookAt(cx + state.topPanX, 0, -cy + state.topPanZ);
      if (!isNum(cameraTop.zoom) || cameraTop.zoom <= 0) cameraTop.zoom = 1;
      cameraTop.updateProjectionMatrix();
    }

    var hemiLight = null;
    var dirLight1 = null;
    var dirLight2 = null;

    function initLights() {
      hemiLight = new THREE.HemisphereLight(0xffffff, 0xc8ccd4, 0.7 * LEGACY_LIGHT_SCALE);
      hemiLight.position.set(0, 1, 0);
      scene.add(hemiLight);

      dirLight1 = new THREE.DirectionalLight(0xffffff, 0.55 * LEGACY_LIGHT_SCALE);
      dirLight2 = new THREE.DirectionalLight(0xffffff, 0.35 * LEGACY_LIGHT_SCALE);
      dirLight1.target = new THREE.Object3D();
      dirLight2.target = new THREE.Object3D();
      scene.add(dirLight1.target);
      scene.add(dirLight2.target);
      scene.add(dirLight1);
      scene.add(dirLight2);
      updateLightPositions();
    }

    function updateLightPositions() {
      var b = bboxInfo();
      var d = Math.max(8000, b.diag);
      var cz = -b.cy;
      if (dirLight1) {
        dirLight1.position.set(b.cx + d * 0.75, d * 1.1, cz + d * 0.65);
        dirLight1.target.position.set(b.cx, 0, cz);
        dirLight1.target.updateMatrixWorld();
      }
      if (dirLight2) {
        dirLight2.position.set(b.cx - d * 0.85, d * 0.9, cz - d * 0.8);
        dirLight2.target.position.set(b.cx, 0, cz);
        dirLight2.target.updateMatrixWorld();
      }
    }

    function rebuildGrid() {
      clearGroup(gridGroup, true);
      var b = bboxInfo();
      var extent = Math.max(b.w, b.h);
      var size = Math.max(20000, Math.ceil(Math.max(extent, 10000) / 1000) * 1000 + 4000);
      var divisions = Math.max(10, Math.round(size / 1000));

      var grid = new THREE.GridHelper(size, divisions, 0xc3cbd4, 0xdde3ea);
      grid.position.set(b.cx, 0, -b.cy);
      var mats = Array.isArray(grid.material) ? grid.material : [grid.material];
      for (var i = 0; i < mats.length; i++) {
        if (!mats[i]) continue;
        mats[i].transparent = true;
        mats[i].opacity = 0.9;
        mats[i].depthWrite = false;
      }
      grid.renderOrder = 2;
      grid.userData = { ownedGeometry: true, ownedMaterial: true };
      gridGroup.add(grid);

      var axesSize = Math.max(1000, Math.min(3000, size * 0.05));
      var axes = new THREE.AxesHelper(axesSize);
      /* 放在户型外包框西南角外侧，避免与室内管线混淆（世界 -Z 为南） */
      axes.position.set(b.cx - b.w / 2 - 300, 1, -b.cy + b.h / 2 + 300);
      axes.renderOrder = 3;
      axes.userData = { ownedGeometry: true, ownedMaterial: true };
      gridGroup.add(axes);
    }

    /* ======================================================================
     * 6. 静态几何：地面 / 墙 / 点位 / 房间标签
     * ==================================================================== */

    function clearGroup(group, disposeOwned) {
      if (!group) return;
      var kids = group.children.slice();
      for (var i = 0; i < kids.length; i++) {
        var o = kids[i];
        group.remove(o);
        if (disposeOwned) disposeOwnedObject(o);
      }
    }

    function disposeMaterialValue(mat) {
      if (!mat) return;
      if (Array.isArray(mat)) {
        for (var i = 0; i < mat.length; i++) disposeMaterialValue(mat[i]);
        return;
      }
      if (mat.map && mat.map.dispose) {
        try { mat.map.dispose(); } catch (err) { /* ignore */ }
      }
      if (mat.dispose) {
        try { mat.dispose(); } catch (err2) { /* ignore */ }
      }
    }

    function disposeOwnedObject(obj) {
      if (!obj) return;
      var ud = obj.userData || {};
      if (ud.ownedGeometry && obj.geometry && obj.geometry.dispose && !obj.isSprite) {
        try { obj.geometry.dispose(); } catch (err) { /* ignore */ }
      }
      if (ud.ownedMaterial) disposeMaterialValue(obj.material);
    }

    function buildResolvedMap(resolved) {
      var map = {};
      var arr = null;
      if (!resolved) return map;
      if (Array.isArray(resolved)) arr = resolved;
      else if (Array.isArray(resolved.points)) arr = resolved.points;
      if (arr) {
        for (var i = 0; i < arr.length; i++) {
          var p = arr[i];
          if (p && p.id != null) map[String(p.id)] = p;
        }
      }
      return map;
    }

    function resolvePointZ(raw, mount, rmap) {
      var r = rmap ? rmap[String(raw.id)] : null;
      if (r) {
        if (isNum(r.z)) return r.z;
        if (isNum(r.height)) return r.height;
      }
      if (mount === 'ceiling') return state.ceiling;
      if (mount === 'floor') return 0;
      if (isNum(raw.height)) return raw.height;
      var heights = state.heights;
      if (heights) {
        if (raw.fixture != null && isNum(heights[raw.fixture])) return heights[raw.fixture];
        if (raw.kind != null && isNum(heights[raw.kind])) return heights[raw.kind];
      }
      return 0;
    }

    function addRoomLabel(room, poly) {
      if (!doc || !doc.createElement) return;
      var text = room.name || room.id || '';
      if (!text) return;

      var cv;
      try { cv = doc.createElement('canvas'); } catch (err) { return; }
      if (!cv || !cv.getContext) return;
      cv.width = 512;
      cv.height = 128;
      var g = null;
      try { g = cv.getContext('2d'); } catch (err2) { g = null; }
      if (!g) return;

      g.clearRect(0, 0, 512, 128);
      g.fillStyle = 'rgba(255,255,255,0.84)';
      g.fillRect(10, 26, 492, 76);
      g.strokeStyle = 'rgba(120,144,156,0.55)';
      g.lineWidth = 2;
      g.strokeRect(10, 26, 492, 76);

      var font = LABEL_FONT;
      g.font = font;
      var tw = 0;
      try {
        var m = g.measureText(text);
        tw = m && m.width ? m.width : 0;
      } catch (err3) { tw = 0; }
      if (tw > 460) {
        var fs = Math.max(24, Math.floor(52 * 460 / tw));
        font = 'bold ' + fs + 'px "PingFang SC","Microsoft YaHei","Hiragino Sans GB",sans-serif';
        g.font = font;
      }
      g.fillStyle = '#37474f';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(text, 256, 66);

      var tex = new THREE.CanvasTexture(cv);
      var mat = new THREE.SpriteMaterial({
        map: tex,
        transparent: true,
        depthTest: false,
        depthWrite: false
      });
      var sprite = new THREE.Sprite(mat);

      var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (var i = 0; i < poly.length; i++) {
        if (poly[i][0] < minX) minX = poly[i][0];
        if (poly[i][0] > maxX) maxX = poly[i][0];
        if (poly[i][1] < minY) minY = poly[i][1];
        if (poly[i][1] > maxY) maxY = poly[i][1];
      }
      if (!isFinite(minX)) return;
      sprite.position.set((minX + maxX) / 2, 10, -(minY + maxY) / 2);
      sprite.scale.set(1700, 425, 1);
      sprite.renderOrder = 30;
      sprite.userData = { ownedMaterial: true, roomId: room.id };
      labelsGroup.add(sprite);
      labelCount++;
    }

    function buildFloors() {
      var rooms = (state.house && state.house.rooms) || [];
      for (var i = 0; i < rooms.length; i++) {
        var room = rooms[i];
        var poly = room && room.polygon;
        if (!poly || poly.length < 3) continue;

        var shape = new THREE.Shape();
        shape.moveTo(poly[0][0], poly[0][1]);
        for (var k = 1; k < poly.length; k++) shape.lineTo(poly[k][0], poly[k][1]);
        shape.closePath();

        var geo = new THREE.ExtrudeGeometry(shape, {
          depth: FLOOR_THICKNESS,
          bevelEnabled: false,
          steps: 1,
          curveSegments: 1
        });
        geo.rotateX(-Math.PI / 2);   /* shape(x,y,0) → world(x, 0, -y)，挤出方向 → 世界 +Y */

        var mesh = new THREE.Mesh(geo, floorMaterialFor(room.type));
        mesh.position.y = FLOOR_TOP_Y - FLOOR_THICKNESS;
        mesh.userData = { roomId: room.id, ownedGeometry: true };
        floorsGroup.add(mesh);
        floorMeshes.push(mesh);

        /* 分层显示时补一层“结构楼板”，形成“完成面 / 埋地管线 / 楼板”的构造剖面 */
        if (shared.slabMat) {
          var slabShape = new THREE.Shape();
          slabShape.moveTo(poly[0][0], poly[0][1]);
          for (var sp = 1; sp < poly.length; sp++) slabShape.lineTo(poly[sp][0], poly[sp][1]);
          slabShape.closePath();
          var slabGeo = new THREE.ShapeGeometry(slabShape, 1);
          slabGeo.rotateX(-Math.PI / 2);
          var slab = new THREE.Mesh(slabGeo, shared.slabMat);
          slab.position.y = LAYER_SLAB_DEPTH;
          slab.userData = { roomId: room.id, ownedGeometry: true };
          if (slabGroup) slabGroup.add(slab);
          slabMeshes.push(slab);
        }

        addRoomLabel(room, poly);
      }
    }

    /* 墙体按门窗洞口拆分：门洞整段留空（只保留过梁），窗洞保留窗台墙与过梁，
     * 中间加半透明玻璃。洞口来自 house.openings（同一门洞的 A/B 两侧会去重）。 */
    function buildWalls() {
      var walls = (state.house && state.house.walls) || [];
      var openings = (state.house && state.house.openings) || [];
      var ceiling = isNum(state.ceiling) ? state.ceiling : 2800;

      function addWallPiece(w, ux, uy, t0, t1, z0, z1, thickness, mat, angle, kind) {
        if (t1 - t0 < 0.5 || z1 - z0 < 0.5) return;
        var mesh = new THREE.Mesh(shared.boxGeo, kind === 'glass' ? shared.windowMat : mat);
        mesh.scale.set(t1 - t0, z1 - z0, kind === 'glass' ? Math.max(24, thickness * 0.22) : thickness);
        var mt = (t0 + t1) / 2;
        var mx = w.from[0] + ux * mt;
        var my = w.from[1] + uy * mt;
        mesh.position.set(mx, (z0 + z1) / 2, -my);
        mesh.rotation.y = angle;
        mesh.userData = { wallId: w.id, loadBearing: !!w.loadBearing, part: kind || 'wall' };
        wallsGroup.add(mesh);
        wallMeshes.push(mesh);
        if (kind === 'lintel') wallLintelMeshes.push(mesh);
      }

      for (var i = 0; i < walls.length; i++) {
        var w = walls[i];
        if (!w || !w.from || !w.to) continue;
        var dx = w.to[0] - w.from[0];
        var dy = w.to[1] - w.from[1];
        var len = Math.sqrt(dx * dx + dy * dy);
        if (!isFinite(len) || len < 1) continue;
        var thickness = fallbackNum(w.thickness, 200);
        var mat = w.loadBearing ? shared.wallMatBearing : shared.wallMatNormal;
        var ux = dx / len, uy = dy / len;
        var angle = Math.atan2(dy, dx);

        /* 收集该墙上的洞口（按墙轴投影区间），并去重 A/B 两侧 */
        var holes = [];
        var seen = {};
        for (var k = 0; k < openings.length; k++) {
          var op = openings[k];
          if (!op || op.wallId !== w.id || !op.start || !op.end) continue;
          var px = op.start[0] - w.from[0], py = op.start[1] - w.from[1];
          var qx = op.end[0] - w.from[0], qy = op.end[1] - w.from[1];
          var perp = Math.abs(px * uy - py * ux);
          if (perp > thickness / 2 + 40) continue;
          var t1 = px * ux + py * uy;
          var t2 = qx * ux + qy * uy;
          var ta = Math.max(0, Math.min(t1, t2));
          var tb = Math.min(len, Math.max(t1, t2));
          if (tb - ta < 1) continue;
          var sill = fallbackNum(op.sillHeight, 0);
          var hh = fallbackNum(op.height, op.type === 'door' ? 2100 : 1500);
          var top = Math.min(ceiling, sill + hh);
          var type = op.type || 'door';
          var key = Math.round(ta) + ':' + Math.round(tb) + ':' + Math.round(sill) + ':' + Math.round(top) + ':' + type;
          if (seen[key]) continue;
          seen[key] = true;
          holes.push({ ta: ta, tb: tb, sill: Math.max(0, sill), top: top, type: type });
        }
        holes.sort(function (a, b) { return a.ta - b.ta; });

        var cursor = 0;
        for (var h = 0; h < holes.length; h++) {
          var hole = holes[h];
          if (hole.ta > cursor + 0.5) addWallPiece(w, ux, uy, cursor, hole.ta, 0, ceiling, thickness, mat, angle, 'wall');
          if (hole.sill > 0.5) addWallPiece(w, ux, uy, hole.ta, hole.tb, 0, hole.sill, thickness, mat, angle, 'sill');
          if (hole.top < ceiling - 0.5) addWallPiece(w, ux, uy, hole.ta, hole.tb, hole.top, ceiling, thickness, mat, angle, 'lintel');
          if (hole.type === 'window' && hole.top - hole.sill > 1) {
            addWallPiece(w, ux, uy, hole.ta, hole.tb, hole.sill, hole.top, thickness, mat, angle, 'glass');
          }
          cursor = Math.max(cursor, hole.tb);
        }
        if (cursor < len - 0.5) addWallPiece(w, ux, uy, cursor, len, 0, ceiling, thickness, mat, angle, 'wall');
      }
    }

    function buildPoints() {
      var pts = (state.house && state.house.points) || [];
      var rmap = state.resolvedMap || {};
      for (var i = 0; i < pts.length; i++) {
        var raw = pts[i];
        if (!raw || raw.id == null || !raw.position) continue;
        var x = fallbackNum(raw.position[0], 0);
        var y = fallbackNum(raw.position[1], 0);
        var mount = raw.mount || (raw.kind === 'light' ? 'ceiling' : 'wall');
        var z = resolvePointZ(raw, mount, rmap);

        var mesh = new THREE.Mesh(shared.sphereGeo, pointMaterialFor(raw.kind));
        mesh.position.set(x, z, -y);
        var data = {
          id: String(raw.id),
          kind: raw.kind,
          mount: mount,
          x: x,
          y: y,
          z: z,
          roomId: raw.roomId,
          circuit: raw.circuit || null,
          raw: raw
        };
        mesh.userData = { pointId: data.id, point: data, baseMaterial: mesh.material };
        pointsGroup.add(mesh);
        pointMeshById[data.id] = mesh;
        pointDataById[data.id] = data;
      }
    }

    function rebuildStatic() {
      clearGroup(floorsGroup, true);
      if (slabGroup) clearGroup(slabGroup, true);
      clearGroup(labelsGroup, true);
      clearGroup(wallsGroup, false);
      clearGroup(pointsGroup, false);

      floorMeshes = [];
      slabMeshes = [];
      labelCount = 0;
      wallMeshes = [];
      wallLintelMeshes = [];
      pointMeshById = {};
      pointDataById = {};
      selectedPointMesh = null;

      if (state.house) {
        buildFloors();
        buildWalls();
        buildPoints();
      }
      applyLayeredFloorOpacity();
      if (pointsGroup) pointsGroup.visible = state.pointsVisible;
      rebuildGrid();
      updateLightPositions();
      applyWallViewMode();

      /* 重新应用点位选中态（house 重建后 mesh 是新实例） */
      var keepPointId = state.selectedPointId;
      state.selectedPointId = null;
      if (keepPointId && pointMeshById[keepPointId]) pointSelectApply(keepPointId);

      fxAfterHouseChange();
      scheduleRender();
    }

    /* ======================================================================
     * 7. 路线（管线段）与管件
     * ==================================================================== */

    function ensureSystemGroup(system) {
      var g = systemGroups[system];
      if (!g) {
        g = new THREE.Group();
        g.name = 'system-' + system;
        g.visible = state.layers[system] !== false;
        systemGroups[system] = g;
        if (routesRoot) routesRoot.add(g);
        if (systemCounts[system] === undefined) systemCounts[system] = 0;
      }
      return g;
    }

    function layerDepthFor(system) {
      if (!state.layered) return 0;
      var d = LAYER_DEPTH[system];
      return (d === undefined) ? 0 : d;
    }

    /* 把“地面（z=0）”上的显示坐标按系统埋深下沉；其它高度不动。
     * 注意：新物理模式若 plan 已声明 z 为真实标高（realZ / zPhysical / zModeled），
     * 这里不再叠加显示偏移，否则会出现“真实 z + 视觉下沉”的双重下沉。 */
    function layeredZ(system, z) {
      if (!state.layered) return z;
      if (state.planRealZ) return z;
      if (Math.abs(z) < 0.5) return layerDepthFor(system);
      return z;
    }

    /* ---- 解析圆弧几何 ----
     * seg.geometry = {type:'arc', center:[x,y,z], normal:[nx,ny,nz], radiusMm:R, sweepRad:a}
     * 圆上点：P(t) = C + R·(u·cos(t·a) + v·sin(t·a))，u = normalize(from-C)，
     * v = normalize(normal × u)，即绕 normal 右手旋转；t=0 → from，t=1 → to，
     * 真实弧长 = |a|·R。返回 null 表示该段不是有效圆弧（按旧直线接口兼容）。 */
    function arcBasisOf(seg) {
      var g = seg && seg.geometry;
      if (!g || g.type !== 'arc') return null;
      if (!g.center || !isNum(g.center[0]) || !isNum(g.center[1])) return null;
      if (!isNum(g.radiusMm) || !(g.radiusMm > 0)) return null;
      if (!isNum(g.sweepRad) || !isFinite(g.sweepRad) || Math.abs(g.sweepRad) < 1e-6) return null;
      if (!seg.from || !seg.to) return null;

      var c = [g.center[0], g.center[1], fallbackNum(g.center[2], 0)];
      var u = [
        seg.from[0] - c[0],
        seg.from[1] - c[1],
        fallbackNum(seg.from[2], 0) - c[2]
      ];
      var uLen = Math.sqrt(u[0] * u[0] + u[1] * u[1] + u[2] * u[2]);
      if (!(uLen > 1e-6)) return null;
      u[0] /= uLen; u[1] /= uLen; u[2] /= uLen;

      var n = g.normal;
      var nx = (n && isNum(n[0])) ? n[0] : 0;
      var ny = (n && isNum(n[1])) ? n[1] : 0;
      var nz = (n && isNum(n[2])) ? n[2] : 1;
      var nLen = Math.sqrt(nx * nx + ny * ny + nz * nz);
      if (!(nLen > 1e-9)) { nx = 0; ny = 0; nz = 1; nLen = 1; }
      nx /= nLen; ny /= nLen; nz /= nLen;

      /* 把 u 投影到垂直于 normal 的平面（理论上 from 已在圆上，容错用） */
      var ud = u[0] * nx + u[1] * ny + u[2] * nz;
      u[0] -= nx * ud;
      u[1] -= ny * ud;
      u[2] -= nz * ud;
      var ul2 = Math.sqrt(u[0] * u[0] + u[1] * u[1] + u[2] * u[2]);
      if (!(ul2 > 1e-9)) return null;
      u[0] /= ul2; u[1] /= ul2; u[2] /= ul2;

      /* v = normal × u（右手系） */
      var v = [
        ny * u[2] - nz * u[1],
        nz * u[0] - nx * u[2],
        nx * u[1] - ny * u[0]
      ];

      return {
        center: c,
        u: u,
        v: v,
        normal: [nx, ny, nz],
        radius: g.radiusMm,
        sweep: g.sweepRad,
        length: Math.abs(g.sweepRad) * g.radiusMm
      };
    }

    function arcPlanPoint(basis, t) {
      var angle = basis.sweep * t;
      var ca = Math.cos(angle), sa = Math.sin(angle);
      var R = basis.radius;
      return [
        basis.center[0] + R * (basis.u[0] * ca + basis.v[0] * sa),
        basis.center[1] + R * (basis.u[1] * ca + basis.v[1] * sa),
        basis.center[2] + R * (basis.u[2] * ca + basis.v[2] * sa)
      ];
    }

    /* 按弦高误差把扫掠角拆成若干段：Δθ ≤ sqrt(8·err/R) */
    function arcMeshSegmentCount(basis, chordError) {
      var sweepAbs = Math.abs(basis.sweep);
      var maxStep = Math.sqrt(8 * Math.max(0.05, chordError) / Math.max(1, basis.radius));
      var n = Math.ceil(sweepAbs / Math.max(maxStep, 1e-3));
      return clampNum(n, ARC_TUBULAR_MIN, ARC_TUBULAR_MAX);
    }

    /* 采样圆弧折线（首末点用 seg.from / seg.to 保证与相邻直线连通），
     * 供水流粒子 / 地暖热力图 / 调试检查使用；采样点本身落在真实圆弧上。 */
    function buildArcSamples(seg, basis, layeringOffset) {
      var segs = arcMeshSegmentCount(basis, ARC_CHORD_ERROR_SAMPLE);
      if (segs > ARC_SAMPLE_MAX_SEGMENTS) segs = ARC_SAMPLE_MAX_SEGMENTS;
      var planPts = [], worldPts = [], cum = [];
      var total = 0;
      for (var k = 0; k <= segs; k++) {
        var p;
        if (k === 0) {
          p = [seg.from[0], seg.from[1], fallbackNum(seg.from[2], 0)];
        } else if (k === segs) {
          p = [seg.to[0], seg.to[1], fallbackNum(seg.to[2], 0)];
        } else {
          p = arcPlanPoint(basis, k / segs);
        }
        var w = [p[0], p[2] + layeringOffset, -p[1]];
        if (k > 0) {
          var pw = worldPts[k - 1];
          var dx = w[0] - pw[0], dy = w[1] - pw[1], dz = w[2] - pw[2];
          total += Math.sqrt(dx * dx + dy * dy + dz * dz);
        }
        planPts.push([p[0], p[1], p[2]]);
        worldPts.push(w);
        cum.push(total);
      }
      var denom = total > 1e-9 ? total : 1;
      var cumNorm = [];
      for (var q = 0; q < cum.length; q++) cumNorm.push(cum[q] / denom);
      return { plan: planPts, world: worldPts, cum: cumNorm, polyLength: total };
    }

    /* 精确圆弧曲线（THREE.Curve 子类），供 TubeGeometry 生成真实圆弧网格。
     * 注意：three.js 世界坐标 = (x, z, -y)，先映射再交给 TubeGeometry。 */
    function ArcCurve3(centerWorld, uWorld, vWorld, radius, sweep) {
      /* THREE.Curve 是 ES6 class，不能用 Curve.call(this)。用 Reflect.construct 走它自己的构造函数，
       * 曲线取长要用的字段（arcLengthDivisions 等）由 three.js 自己初始化，换版本也不用跟着改。 */
      var self = Reflect.construct(THREE.Curve, [], ArcCurve3);
      self.center = centerWorld;
      self.u = uWorld;
      self.v = vWorld;
      self.radius = radius;
      self.sweep = sweep;
      return self;
    }
    ArcCurve3.prototype = Object.create(THREE.Curve.prototype);
    ArcCurve3.prototype.constructor = ArcCurve3;
    ArcCurve3.prototype.getPoint = function (t, target) {
      var angle = this.sweep * t;
      var ca = Math.cos(angle), sa = Math.sin(angle);
      var x = this.center[0] + this.radius * (this.u[0] * ca + this.v[0] * sa);
      var y = this.center[1] + this.radius * (this.u[1] * ca + this.v[1] * sa);
      var z = this.center[2] + this.radius * (this.u[2] * ca + this.v[2] * sa);
      if (target) { target.set(x, y, z); return target; }
      return new THREE.Vector3(x, y, z);
    };

    /* 构建圆弧管段网格（TubeGeometry，真实弧、可拾取，几何标记 ownedGeometry） */
    function buildArcSegmentMesh(seg, basis, system, renderRadius, layeringOffset) {
      var tubular = arcMeshSegmentCount(basis, ARC_CHORD_ERROR_MESH);
      var centerW = [basis.center[0], basis.center[2] + layeringOffset, -basis.center[1]];
      var uW = [basis.u[0], basis.u[2], -basis.u[1]];
      var vW = [basis.v[0], basis.v[2], -basis.v[1]];
      var curve = new ArcCurve3(centerW, uW, vW, basis.radius, basis.sweep);
      var radial = renderRadius < 2 ? 5 : ARC_RADIAL_SEGMENTS;
      var radius = Math.max(0.5, renderRadius);
      var geo = new THREE.TubeGeometry(curve, tubular, radius, radial, false);
      var mesh = new THREE.Mesh(geo, segMaterialFor(system));
      mesh.userData = {
        segId: seg.id != null ? String(seg.id) : '',
        seg: seg,
        system: system,
        baseMaterial: mesh.material,
        ownedGeometry: true,
        isArcMesh: true,
        arcRadiusMm: basis.radius,
        arcSweepRad: basis.sweep,
        arcLengthMm: basis.length
      };
      return mesh;
    }

    function buildSegments(segments) {
      for (var i = 0; i < segments.length; i++) {
        var seg = segments[i];
        if (!seg || !seg.from || !seg.to) continue;
        var a = seg.from;
        var b = seg.to;
        var system = seg.system || 'default';
        var group = ensureSystemGroup(system);
        var renderRadius = segRenderRadius(seg, system);
        var az0 = fallbackNum(a[2], 0);
        var bz0 = fallbackNum(b[2], 0);
        var basis = arcBasisOf(seg);
        var mesh = null;
        var route = null;

        if (basis) {
          /* ---- 解析圆弧：真实弧网格 + 弧采样（不是弦线） ---- */
          var az = layeredZ(system, az0);
          var layeringOffset = az - az0;
          mesh = buildArcSegmentMesh(seg, basis, system, renderRadius, layeringOffset);
          var samples = buildArcSamples(seg, basis, layeringOffset);
          route = {
            segId: seg.id != null ? String(seg.id) : '',
            system: system,
            role: seg.role || 'unknown',
            isArc: true,
            r0: [a[0], a[1], az0],
            r1: [b[0], b[1], bz0],
            w0: samples.world[0].slice(),
            w1: samples.world[samples.world.length - 1].slice(),
            len: basis.length,                 /* 真实弧长 |sweep|·R */
            samplesPlan: samples.plan,
            samplesWorld: samples.world,
            sampleCum: samples.cum,
            samplePolyLength: samples.polyLength,
            arcRadiusMm: basis.radius,
            arcSweepRad: basis.sweep,
            outerDiameterMm: state.physicalMode ? segOuterDiameterMm(seg, system) : null,
            renderRadiusMm: renderRadius
          };
          arcSegmentCount++;
          arcSampleCount += samples.world.length;
        } else {
          /* ---- 旧直线接口（保持原有圆柱渲染逻辑与显示半径） ---- */
          var bx0 = b[0], by0 = b[1];
          var ax = a[0], ay = a[1];
          var azL = layeredZ(system, az0);
          var bzL = layeredZ(system, bz0);
          var dirX = bx0 - ax;
          var dirY = bzL - azL;
          var dirZ = -(by0 - ay);
          var dist = Math.sqrt(dirX * dirX + dirY * dirY + dirZ * dirZ);
          if (!isFinite(dist) || dist < 0.5) continue;

          mesh = new THREE.Mesh(shared.cylinderGeo, segMaterialFor(system));
          mesh.position.set((ax + bx0) / 2, (azL + bzL) / 2, -(ay + by0) / 2);
          tmpV1.set(dirX / dist, dirY / dist, dirZ / dist);
          mesh.quaternion.setFromUnitVectors(UP, tmpV1);
          mesh.scale.set(renderRadius, dist, renderRadius);
          mesh.userData = {
            segId: seg.id != null ? String(seg.id) : '',
            seg: seg,
            system: system,
            baseMaterial: mesh.material
          };
          route = {
            segId: seg.id != null ? String(seg.id) : '',
            system: system,
            role: seg.role || 'unknown',
            isArc: false,
            r0: [ax, ay, az0],
            r1: [bx0, by0, bz0],
            w0: [ax, azL, -ay],
            w1: [bx0, bzL, -by0],
            len: dist,
            outerDiameterMm: state.physicalMode ? segOuterDiameterMm(seg, system) : null,
            renderRadiusMm: renderRadius
          };
        }

        group.add(mesh);
        segmentMeshes.push(mesh);
        if (seg.id != null) segMeshById[String(seg.id)] = mesh;
        segmentCount++;
        systemCounts[system] = (systemCounts[system] || 0) + 1;
        routeRecords.push(route);
      }
    }

    function buildFittings(fittings) {
      for (var i = 0; i < fittings.length; i++) {
        var f = fittings[i];
        if (!f || !f.position) continue;
        var p = f.position;
        var fz = fallbackNum(p[2], 0);
        if (state.layered && Math.abs(fz) < 0.5 && !state.planRealZ) {
          var fspec = String(f.spec || '');
          var fsystem = fspec.indexOf('PE-RT') === 0 ? 'heating' : 'cold';
          fz = layerDepthFor(fsystem);
        }
        var mesh = new THREE.Mesh(shared.boxGeo, shared.fittingMat);
        mesh.position.set(
          fallbackNum(p[0], 0),
          fz,
          -fallbackNum(p[1], 0)
        );
        mesh.scale.set(FITTING_SIZE, FITTING_SIZE, FITTING_SIZE);
        mesh.userData = { fittingType: f.type, fittingSpec: f.spec, fitting: f };
        fittingsGroup.add(mesh);
        fittingCount++;
      }
    }

    /* 释放旧路线组里“本文件自己创建”的几何（解析圆弧 TubeGeometry），
     * 共享圆柱/盒子几何不释放。setPlan 可重复调用，不这样做会持续泄漏 GPU 显存。 */
    function disposeRouteOwnedGeometry(group) {
      if (!group || !group.traverse) return;
      group.traverse(function (obj) {
        if (!obj || obj.isSprite) return;
        var ud = obj.userData;
        if (ud && ud.ownedGeometry && obj.geometry && obj.geometry.dispose) {
          try { obj.geometry.dispose(); } catch (err) { /* ignore */ }
        }
      });
    }

    function rebuildRoutes() {
      if (routesRoot) {
        disposeRouteOwnedGeometry(routesRoot);
        if (routesRoot.parent) worldGroup.remove(routesRoot);
      }
      if (fittingsGroup && fittingsGroup.parent) worldGroup.remove(fittingsGroup);

      routesRoot = new THREE.Group();
      routesRoot.name = 'routes';
      worldGroup.add(routesRoot);
      fittingsGroup = new THREE.Group();
      fittingsGroup.name = 'fittings';
      fittingsGroup.visible = state.fittingsVisible;
      worldGroup.add(fittingsGroup);

      systemGroups = {};
      systemCounts = {};
      segmentMeshes = [];
      segMeshById = {};
      segmentCount = 0;
      arcSegmentCount = 0;
      arcSampleCount = 0;
      fittingCount = 0;
      selectedSegMesh = null;
      routeRecords = [];

      for (var i = 0; i < SYSTEMS.length; i++) ensureSystemGroup(SYSTEMS[i]);

      var plan = state.plan;
      if (plan) {
        buildSegments(plan.segments || []);
        buildFittings(plan.fittings || []);
      }

      /* 重新应用线段选中态（SEG-id 稳定时保持选中） */
      var keepSegId = state.selectedSegId;
      state.selectedSegId = null;
      if (keepSegId && segMeshById[keepSegId]) segSelectApply(keepSegId);

      fxAfterPlanChange();
      scheduleRender();
    }

    /* ======================================================================
     * 7.5 动态效果：冷热水流动 / 强弱电脉冲 / 地暖热力图 / 点位符号 / 设备标注
     * --------------------------------------------------------------------
     * 设计要点：
     *   1) 动画复用 scheduleRender() 的同一个 rAF 渲染循环：每帧先 fxStep()
     *      推进动画再 renderFrame()；只要还有逐帧更新的效果，就在回调末尾再次
     *      scheduleRender()，不另起一套 rAF。
     *   2) 粒子使用 InstancedMesh（每个系统 1 个 draw call），总粒子数 ≤ 240
     *      （手机 ≤ 120）。水流方向：以 segment 端点为节点建图（坐标取整到
     *      0.1mm），从水源做 BFS 得到“离水源的层数”，再把层级反转为
     *      “离水源越近层级越高”；粒子沿层级大 → 层级小流动，即真实水流方向
     *      （水源 → 末端）。强弱电同理，源为配电箱 / 弱电箱。
     *   3) 地暖热力图：每个房间一张 CanvasTexture + 半透明平面；距离场只在
     *      setHouse / setPlan 时计算一次（分块扫描，避免逐像素遍历全部管段），
     *      8~10s 升温阶段 ≤6fps 重绘颜色，升温结束后停止重绘（仅保留轻微呼吸）。
     *   4) 所有效果对象挂在 fxRoot 下，重建时统一 dispose，避免内存泄漏与叠加。
     * ==================================================================== */

    /* ---- 通用小工具 ---- */

    function fxNowMs(ts) {
      if (typeof ts === 'number' && isFinite(ts)) return ts;
      if (root.performance && root.performance.now) return root.performance.now();
      return Date.now();
    }

    function fxIsMobile() {
      var w = root.innerWidth || 0;
      return w > 0 && w < 900;
    }

    function fxMakeCanvas(w, h) {
      if (!doc || !doc.createElement) return null;
      var cv = null;
      try { cv = doc.createElement('canvas'); } catch (err) { return null; }
      if (!cv) return null;
      cv.width = Math.max(1, Math.round(w));
      cv.height = Math.max(1, Math.round(h));
      return cv;
    }

    function fxCanvasTexture(cv) {
      var tex = new THREE.CanvasTexture(cv);
      tex.generateMipmaps = false;
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      return tex;
    }

    function fxRoundRect(g, x, y, w, h, r) {
      var rr = Math.min(r, w / 2, h / 2);
      g.beginPath();
      g.moveTo(x + rr, y);
      g.lineTo(x + w - rr, y);
      g.arcTo(x + w, y, x + w, y + rr, rr);
      g.lineTo(x + w, y + h - rr);
      g.arcTo(x + w, y + h, x + w - rr, y + h, rr);
      g.lineTo(x + rr, y + h);
      g.arcTo(x, y + h, x, y + h - rr, rr);
      g.lineTo(x, y + rr);
      g.arcTo(x, y, x + rr, y, rr);
      g.closePath();
    }

    function fxDisposeObject(obj) {
      if (!obj) return;
      var ud = obj.userData || {};
      if (!ud.fxSharedGeometry && obj.geometry && obj.geometry.dispose && !obj.isSprite) {
        try { obj.geometry.dispose(); } catch (err) { /* ignore */ }
      }
      if (ud.fxSharedMaterial) return;
      var mats = obj.material
        ? (Array.isArray(obj.material) ? obj.material : [obj.material])
        : [];
      for (var i = 0; i < mats.length; i++) {
        var m = mats[i];
        if (!m) continue;
        if (m.userData && m.userData.fxShared) continue;
        if (m.map && m.map.dispose) {
          try { m.map.dispose(); } catch (err2) { /* ignore */ }
        }
        if (m.dispose) {
          try { m.dispose(); } catch (err3) { /* ignore */ }
        }
      }
    }

    function fxClearGroup(group, keepMaterials) {
      if (!group) return;
      var kids = group.children.slice();
      for (var i = 0; i < kids.length; i++) {
        var o = kids[i];
        group.remove(o);
        if (o.children && o.children.length) {
          fxClearGroup(o, keepMaterials);
          continue;
        }
        if (!keepMaterials) fxDisposeObject(o);
      }
    }

    /* ---- 粒子：冷热水流动 / 强弱电脉冲 ---- */

    function fxNodeKey(x, y, z) {
      return Math.round(x * 10) + ',' + Math.round(y * 10) + ',' + Math.round(z * 10);
    }

    /* 取水源点位（按 kind 优先级），返回其解析后的三维坐标 */
    function fxSourcePoint(kinds) {
      if (!state.house || !state.house.points) return null;
      var pts = state.house.points;
      for (var k = 0; k < kinds.length; k++) {
        for (var i = 0; i < pts.length; i++) {
          var p = pts[i];
          if (!p || p.kind !== kinds[k] || !p.position) continue;
          var data = pointDataById[String(p.id)];
          return {
            x: data ? data.x : fallbackNum(p.position[0], 0),
            y: data ? data.y : fallbackNum(p.position[1], 0),
            z: data ? data.z : 0,
            id: String(p.id),
            kind: p.kind
          };
        }
      }
      return null;
    }

    function fxGraphFor(system) {
      var recs = [];
      var i;
      for (i = 0; i < routeRecords.length; i++) {
        if (routeRecords[i] && routeRecords[i].system === system) recs.push(routeRecords[i]);
      }
      var nodes = {}, adj = {}, keys = [];
      for (i = 0; i < recs.length; i++) {
        var r = recs[i];
        var k0 = fxNodeKey(r.r0[0], r.r0[1], r.r0[2]);
        var k1 = fxNodeKey(r.r1[0], r.r1[1], r.r1[2]);
        if (!nodes[k0]) { nodes[k0] = r.r0; keys.push(k0); }
        if (!nodes[k1]) { nodes[k1] = r.r1; keys.push(k1); }
        if (!adj[k0]) adj[k0] = [];
        if (!adj[k1]) adj[k1] = [];
        adj[k0].push(k1);
        adj[k1].push(k0);
      }
      return { recs: recs, nodes: nodes, adj: adj, keys: keys };
    }

    function fxFindNearestNode(graph, src) {
      if (!src) return null;
      var exact = fxNodeKey(src.x, src.y, src.z);
      if (graph.nodes[exact]) return exact;
      var best = null, bestD = Infinity;
      for (var i = 0; i < graph.keys.length; i++) {
        var k = graph.keys[i];
        var p = graph.nodes[k];
        var dx = p[0] - src.x, dy = p[1] - src.y, dz = p[2] - src.z;
        var d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (d < bestD) { bestD = d; best = k; }
      }
      return best;
    }

    /* 以水源为根 BFS 分层；返回 { levels, srcKey }，levels[k] 为“离水源越近越大”。 */
    function fxComputeLevels(graph, src) {
      var srcKey = fxFindNearestNode(graph, src);
      if (!srcKey) return null;

      var depth = {};       /* 节点 -> 距水源层数 */
      var visited = {};
      var maxDepth = 0;

      function bfs(rootKey) {
        var q = [rootKey];
        var head = 0;
        visited[rootKey] = 1;
        depth[rootKey] = 0;
        while (head < q.length) {
          var k = q[head++];
          var d = depth[k];
          if (d > maxDepth) maxDepth = d;
          var nb = graph.adj[k] || [];
          for (var i = 0; i < nb.length; i++) {
            var n = nb[i];
            if (visited[n]) continue;
            visited[n] = 1;
            depth[n] = d + 1;
            q.push(n);
          }
        }
      }

      bfs(srcKey);

      /* 其余连通分量：从离水源最近的节点起算，保证孤立管段也有合理方向 */
      for (var i = 0; i < graph.keys.length; i++) {
        var k0 = graph.keys[i];
        if (visited[k0]) continue;
        var comp = [];
        var q = [k0];
        var head = 0;
        var seen = {};
        seen[k0] = 1;
        while (head < q.length) {
          var k = q[head++];
          comp.push(k);
          var nb = graph.adj[k] || [];
          for (var j = 0; j < nb.length; j++) {
            var n = nb[j];
            if (!seen[n]) { seen[n] = 1; q.push(n); }
          }
        }
        var root = comp[0], bestD = Infinity;
        for (var c = 0; c < comp.length; c++) {
          var p = graph.nodes[comp[c]];
          var dx = p[0] - src.x, dy = p[1] - src.y, dz = p[2] - src.z;
          var dd = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (dd < bestD) { bestD = dd; root = comp[c]; }
        }
        bfs(root);
      }

      /* 反转 => 水源层级最高；“层级大 → 层级小” = 从水源流向外侧（真实流向） */
      var levels = {};
      for (var kk in depth) {
        if (Object.prototype.hasOwnProperty.call(depth, kk)) {
          levels[kk] = maxDepth - depth[kk];
        }
      }
      return { levels: levels, srcKey: srcKey };
    }

    function fxPickEven(list, max) {
      if (!(max > 0) || !list || !list.length) return [];
      if (list.length <= max) return list;
      var out = [];
      var stride = list.length / max;
      for (var i = 0; i < max; i++) out.push(list[Math.floor(i * stride)]);
      return out;
    }

    function fxCandidates(system, graph, levels) {
      var minLen = FLOW_MIN_LEN[system] || 200;
      var out = [];
      for (var i = 0; i < graph.recs.length; i++) {
        var r = graph.recs[i];
        if (r.len < minLen) continue;
        var k0 = fxNodeKey(r.r0[0], r.r0[1], r.r0[2]);
        var k1 = fxNodeKey(r.r1[0], r.r1[1], r.r1[2]);
        var l0 = levels ? levels[k0] : undefined;
        var l1 = levels ? levels[k1] : undefined;
        var dir = 1;
        if (l0 !== undefined && l1 !== undefined && l0 !== l1) {
          dir = (l0 > l1) ? 1 : -1;   /* 层级大 → 层级小 */
        }
        out.push({ rec: r, dir: dir });
      }
      return out;
    }

    /* 在归一化弧长 u∈[0,1] 处取折线（圆弧采样）上的点，写入 out=[x,y,z] */
    function fxPolylinePointAt(samples, cumNorm, u, out) {
      var n = samples.length;
      if (!(n > 0)) { out[0] = 0; out[1] = 0; out[2] = 0; return out; }
      if (u <= 0 || n === 1) {
        out[0] = samples[0][0]; out[1] = samples[0][1]; out[2] = samples[0][2];
        return out;
      }
      if (u >= 1) {
        var last = samples[n - 1];
        out[0] = last[0]; out[1] = last[1]; out[2] = last[2];
        return out;
      }
      var lo = 0, hi = n - 1;
      while (hi - lo > 1) {
        var mid = (lo + hi) >> 1;
        if (cumNorm[mid] <= u) lo = mid; else hi = mid;
      }
      var c0 = cumNorm[lo], c1 = cumNorm[hi];
      var f = (c1 - c0) > 1e-12 ? (u - c0) / (c1 - c0) : 0;
      var p0 = samples[lo], p1 = samples[hi];
      out[0] = p0[0] + (p1[0] - p0[0]) * f;
      out[1] = p0[1] + (p1[1] - p0[1]) * f;
      out[2] = p0[2] + (p1[2] - p0[2]) * f;
      return out;
    }

    function fxPlaceParticle(rec, idx) {
      var d = rec.defs[idx];
      var t = d.t;
      var tmp = rec.tmpM || (rec.tmpM = new THREE.Matrix4());
      if (d.arc && d.samples && d.cum) {
        /* 解析圆弧：沿真实弧采样折线插值，不能退回弦线 */
        var u = d.dir >= 0 ? t : 1 - t;
        var out = d.out || (d.out = [0, 0, 0]);
        fxPolylinePointAt(d.samples, d.cum, u, out);
        tmp.makeTranslation(out[0], out[1], out[2]);
      } else {
        tmp.makeTranslation(
          d.x0 + (d.x1 - d.x0) * t,
          d.y0 + (d.y1 - d.y0) * t,
          d.z0 + (d.z1 - d.z0) * t
        );
      }
      rec.mesh.setMatrixAt(idx, tmp);
    }

    function fxBuildParticleSystem(system, picks, isPulse) {
      if (!picks || !picks.length) return null;
      var style = FLOW_STYLE[system];
      if (!style) return null;
      var geo = new THREE.SphereGeometry(style.radius, 10, 8);
      var mat = new THREE.MeshBasicMaterial({
        color: style.color,
        transparent: true,
        opacity: isPulse ? 0.92 : 1,
        depthTest: false,
        depthWrite: false
      });
      var mesh = new THREE.InstancedMesh(geo, mat, picks.length);
      try {
        if (THREE.DynamicDrawUsage) mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      } catch (err) { /* ignore */ }
      mesh.frustumCulled = false;
      mesh.renderOrder = isPulse ? FX_PULSE_ORDER : FX_PARTICLE_ORDER;
      mesh.visible = false;
      mesh.userData = { ownedGeometry: true, ownedMaterial: true, fxSystem: system };

      var rec = {
        system: system,
        mesh: mesh,
        defs: [],
        speed: style.speed,
        isPulse: !!isPulse,
        tmpM: new THREE.Matrix4()
      };
      for (var i = 0; i < picks.length; i++) {
        var r = picks[i].rec;
        var def = {
          len: Math.max(1, r.len),
          dir: picks[i].dir,
          t: (i * 0.618033988749895) % 1
        };
        if (r.isArc && r.samplesWorld && r.samplesWorld.length > 1 && r.sampleCum) {
          /* 圆弧：粒子沿真实弧采样折线运动（不退回弦线） */
          def.arc = true;
          def.samples = r.samplesWorld;
          def.cum = r.sampleCum;
          def.out = [0, 0, 0];
        } else {
          def.x0 = r.w0[0]; def.y0 = r.w0[1]; def.z0 = r.w0[2];
          def.x1 = r.w1[0]; def.y1 = r.w1[1]; def.z1 = r.w1[2];
        }
        rec.defs.push(def);
      }
      for (var j = 0; j < rec.defs.length; j++) fxPlaceParticle(rec, j);
      mesh.instanceMatrix.needsUpdate = true;
      return rec;
    }

    function fxUpdateParticleSystem(rec, dt) {
      if (!rec || !rec.mesh || !rec.mesh.visible) return;
      var defs = rec.defs;
      var speed = rec.speed;
      for (var i = 0; i < defs.length; i++) {
        var d = defs[i];
        d.t += d.dir * speed * dt / d.len;
        if (d.t > 1) d.t -= 1;
        else if (d.t < 0) d.t += 1;
        fxPlaceParticle(rec, i);
      }
      rec.mesh.instanceMatrix.needsUpdate = true;
    }

    function fxRebuildParticles() {
      if (!flowRoot || !pulseRoot) return;
      fxClearGroup(flowRoot, false);
      fxClearGroup(pulseRoot, false);
      flowSystems = {};
      pulseSystems = {};
      fx.waterParticleCount = 0;
      fx.pulseParticleCount = 0;
      fx.particleCount = 0;

      var mobile = fxIsMobile();
      var budget = mobile ? EFFECT_LIMITS.particlesMobile : EFFECT_LIMITS.particlesDesktop;
      var waterBudget = Math.min(budget, mobile ? EFFECT_LIMITS.waterMobile : EFFECT_LIMITS.waterDesktop);

      /* 冷 / 热：水源 -> 末端 */
      var waterCands = { cold: [], hot: [] };
      var waterSystems = ['cold', 'hot'];
      for (var s = 0; s < waterSystems.length; s++) {
        var sys = waterSystems[s];
        var src = fxSourcePoint(sys === 'cold' ? ['water_main', 'water_heater'] : ['water_heater']);
        if (!src) continue;   /* 找不到水源则不显示流动 */
        var graph = fxGraphFor(sys);
        if (!graph.recs.length) continue;
        var lv = fxComputeLevels(graph, src);
        waterCands[sys] = fxCandidates(sys, graph, lv ? lv.levels : null);
      }

      var waterTotal = waterCands.cold.length + waterCands.hot.length;
      var coldTake = 0, hotTake = 0;
      if (waterTotal > 0) {
        if (waterCands.cold.length && waterCands.hot.length) {
          coldTake = Math.round(waterBudget * waterCands.cold.length / waterTotal);
          coldTake = clampNum(coldTake, 1, waterCands.cold.length);
          hotTake = Math.min(waterCands.hot.length, waterBudget - coldTake);
          coldTake = Math.min(waterCands.cold.length, waterBudget - hotTake);
        } else if (waterCands.cold.length) {
          coldTake = Math.min(waterCands.cold.length, waterBudget);
        } else {
          hotTake = Math.min(waterCands.hot.length, waterBudget);
        }
      }
      var coldPicks = fxPickEven(waterCands.cold, coldTake);
      var hotPicks = fxPickEven(waterCands.hot, hotTake);
      var recCold = fxBuildParticleSystem('cold', coldPicks, false);
      if (recCold) { flowRoot.add(recCold.mesh); flowSystems.cold = recCold; }
      var recHot = fxBuildParticleSystem('hot', hotPicks, false);
      if (recHot) { flowRoot.add(recHot.mesh); flowSystems.hot = recHot; }
      fx.waterParticleCount = coldPicks.length + hotPicks.length;

      /* 强 / 弱电：配电箱 / 弱电箱 -> 末端 */
      var remain = Math.max(0, budget - fx.waterParticleCount);
      var pulseCands = { power: [], weak: [] };
      var pulseSystemsList = ['power', 'weak'];
      for (var p = 0; p < pulseSystemsList.length; p++) {
        var psys = pulseSystemsList[p];
        var psrc = fxSourcePoint(psys === 'power' ? ['panel'] : ['weak_box']);
        if (!psrc) continue;
        var pgraph = fxGraphFor(psys);
        if (!pgraph.recs.length) continue;
        var plv = fxComputeLevels(pgraph, psrc);
        pulseCands[psys] = fxCandidates(psys, pgraph, plv ? plv.levels : null);
      }
      var weakTake = Math.min(pulseCands.weak.length, Math.round(remain * 0.22));
      var powerTake = Math.min(pulseCands.power.length, Math.max(0, remain - weakTake));
      var weakPicks = fxPickEven(pulseCands.weak, weakTake);
      var powerPicks = fxPickEven(pulseCands.power, powerTake);
      var recWeak = fxBuildParticleSystem('weak', weakPicks, true);
      if (recWeak) { pulseRoot.add(recWeak.mesh); pulseSystems.weak = recWeak; }
      var recPower = fxBuildParticleSystem('power', powerPicks, true);
      if (recPower) { pulseRoot.add(recPower.mesh); pulseSystems.power = recPower; }
      fx.pulseParticleCount = weakPicks.length + powerPicks.length;
      fx.particleCount = fx.waterParticleCount + fx.pulseParticleCount;

      fxApplyVisibility();
    }

    /* ---- 点位符号（⚡ / 弱 / 配电箱 / 弱电箱） ---- */

    function fxSymbolCanvas(kind) {
      var def = FX_SYMBOL_DEF[kind];
      if (!def) return null;
      var cv = fxMakeCanvas(def.cw, def.ch);
      if (!cv || !cv.getContext) return null;
      var g = null;
      try { g = cv.getContext('2d'); } catch (err) { return null; }
      if (!g) return null;
      var W = cv.width, H = cv.height;
      var CJK = '"PingFang SC","Microsoft YaHei","Hiragino Sans GB",sans-serif';

      if (kind === 'power' || kind === 'weak') {
        var cx = W / 2, cy = H / 2, rad = W * 0.42;
        g.clearRect(0, 0, W, H);
        g.beginPath();
        g.arc(cx, cy, rad, 0, Math.PI * 2);
        g.fillStyle = 'rgba(255,255,255,0.95)';
        g.fill();
        g.lineWidth = Math.max(6, W * 0.07);
        g.strokeStyle = (kind === 'power') ? '#ff9800' : '#00897b';
        g.stroke();
        if (kind === 'power') {
          /* 闪电符号（用路径绘制，避免依赖 emoji 字体） */
          var k = W / 256;
          g.beginPath();
          g.moveTo(146 * k, 38 * k);
          g.lineTo(86 * k, 140 * k);
          g.lineTo(124 * k, 140 * k);
          g.lineTo(106 * k, 220 * k);
          g.lineTo(180 * k, 110 * k);
          g.lineTo(138 * k, 110 * k);
          g.closePath();
          g.fillStyle = '#ff8f00';
          g.fill();
        } else {
          g.fillStyle = '#00695c';
          g.font = 'bold ' + Math.round(W * 0.44) + 'px ' + CJK;
          g.textAlign = 'center';
          g.textBaseline = 'middle';
          g.fillText('弱', cx, cy + H * 0.03);
        }
      } else {
        var accent = (kind === 'panel') ? '#ff8f00' : '#00897b';
        var text = (kind === 'panel') ? '配电箱' : '弱电箱';
        g.clearRect(0, 0, W, H);
        fxRoundRect(g, 8, 8, W - 16, H - 16, H * 0.28);
        g.fillStyle = 'rgba(255,255,255,0.95)';
        g.fill();
        g.lineWidth = Math.max(5, H * 0.05);
        g.strokeStyle = accent;
        g.stroke();
        g.beginPath();
        g.arc(H * 0.32, H / 2, H * 0.11, 0, Math.PI * 2);
        g.fillStyle = accent;
        g.fill();
        g.fillStyle = '#263238';
        g.font = 'bold ' + Math.round(H * 0.40) + 'px ' + CJK;
        g.textAlign = 'left';
        g.textBaseline = 'middle';
        g.fillText(text, H * 0.52, H / 2 + H * 0.02);
      }
      return cv;
    }

    function fxSymbolTexture(kind) {
      if (fx.symbolTex[kind]) return fx.symbolTex[kind];
      var cv = fxSymbolCanvas(kind);
      if (!cv) return null;
      var tex = fxCanvasTexture(cv);
      fx.symbolTex[kind] = tex;
      return tex;
    }

    function fxSymbolMaterial(kind) {
      if (fx.symbolMats[kind]) return fx.symbolMats[kind];
      var tex = fxSymbolTexture(kind);
      if (!tex) return null;
      var mat = new THREE.SpriteMaterial({
        map: tex,
        transparent: true,
        depthTest: false,
        depthWrite: false
      });
      mat.userData = { fxShared: true };
      fx.symbolMats[kind] = mat;
      return mat;
    }

    function fxRebuildSymbols() {
      if (!symbolsRoot) return;
      fxClearGroup(symbolsRoot, true);   /* 共享材质/贴图保留在缓存中 */
      symbolGroups = {};
      symbolRecs = [];
      fx.symbolCount = 0;
      if (!state.house || !state.house.points) { fxApplyVisibility(); return; }

      var pts = state.house.points;
      for (var i = 0; i < pts.length; i++) {
        var p = pts[i];
        if (!p || p.id == null || !p.position) continue;
        var kind = null, sys = null;
        if (p.kind === 'panel') { kind = 'panel'; sys = 'power'; }
        else if (p.kind === 'weak_box') { kind = 'weakBox'; sys = 'weak'; }
        else if (FX_POWER_KINDS[p.kind]) { kind = 'power'; sys = 'power'; }
        else if (FX_WEAK_KINDS[p.kind]) { kind = 'weak'; sys = 'weak'; }
        if (!kind) continue;

        var def = FX_SYMBOL_DEF[kind];
        var mat = fxSymbolMaterial(kind);
        if (!def || !mat) continue;

        var data = pointDataById[String(p.id)];
        var x = data ? data.x : fallbackNum(p.position[0], 0);
        var y = data ? data.y : fallbackNum(p.position[1], 0);
        var z = data ? data.z : resolvePointZ(p, p.mount || 'wall', state.resolvedMap);

        var sprite = new THREE.Sprite(mat);
        sprite.scale.set(def.w, def.h, 1);
        sprite.position.set(x, z + FX_SYMBOL_LIFT, -y);
        sprite.renderOrder = FX_SYMBOL_ORDER;

        var sub = symbolGroups[sys];
        if (!sub) {
          sub = new THREE.Group();
          sub.name = 'fx-symbols-' + sys;
          symbolsRoot.add(sub);
          symbolGroups[sys] = sub;
        }
        sub.add(sprite);
        symbolRecs.push({
          pointId: String(p.id),
          kind: kind,
          system: sys,
          sprite: sprite,
          x: x,
          y: y,
          z: z
        });
      }
      fx.symbolCount = symbolRecs.length;
      fxApplyVisibility();
    }

    /* 拖动点位时同步符号位置（无需整体重建） */
    function fxMovePointSymbol(pointId, x, y, z) {
      if (!symbolRecs.length) return;
      var id = String(pointId);
      for (var i = 0; i < symbolRecs.length; i++) {
        var rec = symbolRecs[i];
        if (rec.pointId !== id || !rec.sprite) continue;
        rec.x = x; rec.y = y; rec.z = z;
        rec.sprite.position.set(x, z + FX_SYMBOL_LIFT, -y);
      }
    }

    /* ---- 设备位置标注（电箱 / 电表 / 水阀 / 分集水器 …） ---- */

    function fxMarkLabelSprite(text, colorCss) {
      var cv = fxMakeCanvas(640, 160);
      if (!cv || !cv.getContext) return null;
      var g = null;
      try { g = cv.getContext('2d'); } catch (err) { return null; }
      if (!g) return null;
      var label = String(text);
      var CJK = '"PingFang SC","Microsoft YaHei","Hiragino Sans GB",sans-serif';
      g.clearRect(0, 0, 640, 160);
      fxRoundRect(g, 6, 6, 628, 148, 42);
      g.fillStyle = 'rgba(255,255,255,0.95)';
      g.fill();
      g.lineWidth = 6;
      g.strokeStyle = 'rgba(96,125,139,0.62)';
      g.stroke();
      g.beginPath();
      g.arc(58, 80, 22, 0, Math.PI * 2);
      g.fillStyle = colorCss;
      g.fill();
      g.font = 'bold 62px ' + CJK;
      var tw = 0;
      try {
        var m = g.measureText(label);
        tw = m && m.width ? m.width : 0;
      } catch (err2) { tw = 0; }
      if (tw > 500) {
        var fs = Math.max(30, Math.floor(62 * 500 / tw));
        g.font = 'bold ' + fs + 'px ' + CJK;
      }
      g.fillStyle = '#263238';
      g.textAlign = 'left';
      g.textBaseline = 'middle';
      g.fillText(label, 102, 82);

      var tex = fxCanvasTexture(cv);
      var mat = new THREE.SpriteMaterial({
        map: tex,
        transparent: true,
        depthTest: false,
        depthWrite: false
      });
      var sprite = new THREE.Sprite(mat);
      sprite.scale.set(960, 240, 1);   /* 世界尺寸 mm */
      sprite.renderOrder = FX_MARK_ORDER + 2;
      return sprite;
    }

    function fxMarkMesh(hex, x, z, y) {
      if (!fx.markGeo) {
        fx.markGeo = new THREE.CylinderGeometry(46, 46, 120, 14);
      }
      var mat = new THREE.MeshStandardMaterial({
        color: hex,
        emissive: hex,
        emissiveIntensity: 0.45,
        roughness: 0.4,
        metalness: 0.1,
        depthTest: false,
        depthWrite: false
      });
      var mesh = new THREE.Mesh(fx.markGeo, mat);
      mesh.position.set(x, z + 60, -y);
      mesh.renderOrder = FX_MARK_ORDER;
      mesh.userData = { fxSharedGeometry: true, ownedMaterial: true };
      return mesh;
    }

    function fxRebuildMarks() {
      if (!marksRoot) return;
      fxClearGroup(marksRoot, false);
      markRecs = [];
      fx.markCount = 0;
      var data = fx.marksData || [];
      for (var i = 0; i < data.length; i++) {
        var m = data[i];
        if (!m || !m.position) continue;
        var type = m.type || 'other';
        var info = FX_MARK_TYPES[type] || FX_MARK_TYPES.other;
        var hex = info.hex;
        var css = info.css;
        if (m.color != null) {
          try {
            var col = new THREE.Color(m.color);
            hex = col.getHex();
            css = '#' + col.getHexString();
          } catch (err) { /* 保留默认色 */ }
        }
        var x = fallbackNum(m.position[0], 0);
        var y = fallbackNum(m.position[1], 0);
        var z = fallbackNum(m.position[2], 0);
        var label = (m.label != null && m.label !== '') ? String(m.label) : info.label;

        var marker = fxMarkMesh(hex, x, z, y);
        marksRoot.add(marker);
        var sprite = fxMarkLabelSprite(label, css);
        if (sprite) {
          sprite.position.set(x, z + 300, -y);
          marksRoot.add(sprite);
        }
        markRecs.push({
          id: (m.id != null) ? String(m.id) : ('mark-' + i),
          type: type,
          label: label,
          layer: (m.layer != null && m.layer !== '') ? String(m.layer) : null,
          mesh: marker,
          sprite: sprite,
          color: css
        });
      }
      fx.markCount = markRecs.length;
    }

    function setEquipmentMarksApply(marks) {
      if (state.disposed) return;
      fx.marksExplicit = true;
      fx.marksData = Array.isArray(marks) ? marks.slice() : [];
      fxRebuildMarks();
      scheduleRender();
    }

    function fxAutoMarks() {
      if (fx.marksExplicit) return;
      var eq = state.house && state.house.equipment;
      if (!Array.isArray(eq) || !eq.length) {
        if (fx.markCount) {
          fx.marksData = [];
          fxRebuildMarks();
        }
        return;
      }
      fx.marksData = eq;
      fxRebuildMarks();
    }

    /* ---- 地暖热力图 ---- */

    function fxPointInPoly(x, y, poly) {
      if (!poly || poly.length < 3) return false;
      var inside = false;
      for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        var xi = poly[i][0], yi = poly[i][1];
        var xj = poly[j][0], yj = poly[j][1];
        if (!isNum(xi) || !isNum(yi) || !isNum(xj) || !isNum(yj)) continue;
        if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) {
          inside = !inside;
        }
      }
      return inside;
    }

    function fxSegBelongsToRoom(seg, room) {
      var poly = room.polygon;
      if (!poly) return false;
      var mx = (seg.x0 + seg.x1) / 2;
      var my = (seg.y0 + seg.y1) / 2;
      if (fxPointInPoly(mx, my, poly)) return true;
      if (fxPointInPoly(seg.x0, seg.y0, poly)) return true;
      if (fxPointInPoly(seg.x1, seg.y1, poly)) return true;
      return false;
    }

    /* 由盘管间距推断温度扩散尺度 σ：取平行管距中位数的 1.2 倍，限制在 180~250mm */
    function fxInferSigma(segs) {
      if (!segs || !segs.length) return HEAT_DEFAULT_SIGMA;
      var xs = {}, ys = {};
      var i;
      for (i = 0; i < segs.length; i++) {
        var s = segs[i];
        var dx = s.x1 - s.x0, dy = s.y1 - s.y0;
        if (Math.abs(dy) < 0.5 && Math.abs(dx) > 150) ys[Math.round(s.y0)] = 1;
        if (Math.abs(dx) < 0.5 && Math.abs(dy) > 150) xs[Math.round(s.x0)] = 1;
      }
      function gapsOf(dict) {
        var vals = [];
        for (var k in dict) {
          if (Object.prototype.hasOwnProperty.call(dict, k)) vals.push(Number(k));
        }
        vals.sort(function (a, b) { return a - b; });
        var out = [];
        for (var j = 1; j < vals.length; j++) {
          var d = vals[j] - vals[j - 1];
          if (d >= 120 && d <= 400) out.push(d);
        }
        return out;
      }
      var gaps = gapsOf(ys).concat(gapsOf(xs));
      if (!gaps.length) return HEAT_DEFAULT_SIGMA;
      gaps.sort(function (a, b) { return a - b; });
      var median = gaps[Math.floor(gaps.length / 2)];
      return clampNum(median * 1.2, HEAT_SIGMA_MIN, HEAT_SIGMA_MAX);
    }

    function fxBuildHeatRoom(room, heating, step, mobile) {
      var poly = room && room.polygon;
      if (!poly || poly.length < 3) return null;

      var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (var i = 0; i < poly.length; i++) {
        var px = poly[i][0], py = poly[i][1];
        if (!isNum(px) || !isNum(py)) continue;
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
      }
      if (!isFinite(minX) || !isFinite(minY)) return null;
      var w = maxX - minX, h = maxY - minY;
      if (w < 200 || h < 200) return null;

      var maxDim = mobile ? FX_HEAT_MAX_DIM_MOBILE : FX_HEAT_MAX_DIM_DESKTOP;
      var useStep = step;
      if (Math.ceil(w / useStep) + 1 > maxDim) useStep = Math.ceil(w / (maxDim - 1));
      if (Math.ceil(h / useStep) + 1 > maxDim) useStep = Math.max(useStep, Math.ceil(h / (maxDim - 1)));
      if (useStep < 20) useStep = 20;

      var gw = Math.ceil(w / useStep) + 1;
      var gh = Math.ceil(h / useStep) + 1;
      var W = gw * useStep, H = gh * useStep;
      var n = gw * gh;

      var cv = fxMakeCanvas(gw, gh);
      if (!cv || !cv.getContext) return null;
      var ctx = null;
      try { ctx = cv.getContext('2d'); } catch (err) { return null; }
      if (!ctx || !ctx.createImageData) return null;

      /* 该房间内的地暖管段（2D 投影） */
      var segs = [];
      for (var s = 0; s < heating.length; s++) {
        if (fxSegBelongsToRoom(heating[s], room)) segs.push(heating[s]);
      }
      var sigma = fxInferSigma(segs);

      var inside = new Uint8Array(n);
      var dist = new Float32Array(n);
      var INF = 1e6;
      var q, row, col, x, y, idx;
      for (q = 0; q < n; q++) dist[q] = INF;

      for (row = 0; row < gh; row++) {
        y = minY + H - (row + 0.5) * useStep;
        var rowOff0 = row * gw;
        for (col = 0; col < gw; col++) {
          x = minX + (col + 0.5) * useStep;
          if (fxPointInPoly(x, y, poly)) inside[rowOff0 + col] = 1;
        }
      }

      /* 距离场：只扫描管段 3σ 影响范围内的像素 */
      var reach = 3 * sigma + useStep;
      for (var si = 0; si < segs.length; si++) {
        var sg = segs[si];
        var sx0 = sg.x0, sy0 = sg.y0, sx1 = sg.x1, sy1 = sg.y1;
        var sdx = sx1 - sx0, sdy = sy1 - sy0;
        var segLen2 = sdx * sdx + sdy * sdy;
        var bx0 = Math.min(sx0, sx1) - reach, bx1 = Math.max(sx0, sx1) + reach;
        var by0 = Math.min(sy0, sy1) - reach, by1 = Math.max(sy0, sy1) + reach;
        var c0 = Math.max(0, Math.floor((bx0 - minX) / useStep));
        var c1 = Math.min(gw - 1, Math.ceil((bx1 - minX) / useStep));
        var r0 = Math.max(0, Math.floor((H - (by1 - minY)) / useStep));
        var r1 = Math.min(gh - 1, Math.ceil((H - (by0 - minY)) / useStep));
        for (row = r0; row <= r1; row++) {
          y = minY + H - (row + 0.5) * useStep;
          var rowOff = row * gw;
          for (col = c0; col <= c1; col++) {
            idx = rowOff + col;
            if (!inside[idx]) continue;
            x = minX + (col + 0.5) * useStep;
            var d;
            if (segLen2 < 1e-6) {
              var ddx = x - sx0, ddy = y - sy0;
              d = Math.sqrt(ddx * ddx + ddy * ddy);
            } else {
              var tt = ((x - sx0) * sdx + (y - sy0) * sdy) / segLen2;
              if (tt < 0) tt = 0;
              else if (tt > 1) tt = 1;
              var qx = sx0 + sdx * tt - x;
              var qy = sy0 + sdy * tt - y;
              d = Math.sqrt(qx * qx + qy * qy);
            }
            if (d < dist[idx]) dist[idx] = d;
          }
        }
      }

      /* 颜色场：steady = 稳态暖色；cool = 升温前的冷色 */
      var steady = new Uint8ClampedArray(n * 4);
      var cool = new Uint8ClampedArray(n * 4);
      var maxD = 3 * sigma;
      var peak = EFFECT_LIMITS.heatAlphaPeak;
      for (q = 0; q < n; q++) {
        if (!inside[q]) continue;
        var dd = dist[q];
        if (dd > maxD) continue;
        var t = dd / maxD;
        if (t > 1) t = 1;
        var rr, gg, bb;
        if (t < 0.34) {
          var k1 = t / 0.34;
          rr = 255; gg = 32 + 144 * k1; bb = 8 + 24 * k1;
        } else if (t < 0.67) {
          var k2 = (t - 0.34) / 0.33;
          rr = 255 - 129 * k2; gg = 176 - 84 * k2; bb = 32 + 203 * k2;
        } else {
          var k3 = (t - 0.67) / 0.33;
          rr = 126 - 96 * k3; gg = 92 - 42 * k3; bb = 235 - 85 * k3;
        }
        var aa = 255 * peak * Math.pow(1 - t, 1.15);
        var o = q * 4;
        steady[o] = rr;
        steady[o + 1] = gg;
        steady[o + 2] = bb;
        steady[o + 3] = aa;
        /* 升温前：冷蓝 / 青，低透明度；随 warm 过渡到稳态色 */
        var ca = 255 * 0.20 * (1 - t);
        cool[o] = 48;
        cool[o + 1] = 138 + 46 * (1 - t);
        cool[o + 2] = 240;
        cool[o + 3] = ca;
      }

      var img = ctx.createImageData(gw, gh);
      var texture = fxCanvasTexture(cv);
      var mat = new THREE.MeshBasicMaterial({
        map: texture,
        transparent: true,
        depthWrite: false,
        depthTest: true,
        side: THREE.DoubleSide, forceSinglePass: true,
        opacity: 1
      });
      var geo = new THREE.PlaneGeometry(W, H);
      var mesh = new THREE.Mesh(geo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(minX + W / 2, FX_HEAT_Y, -(minY + H / 2));
      mesh.renderOrder = FX_HEAT_ORDER;
      mesh.userData = { ownedGeometry: true, ownedMaterial: true, roomId: room.id };

      return {
        roomId: room.id,
        mesh: mesh,
        canvas: cv,
        ctx: ctx,
        imageData: img,
        steady: steady,
        cool: cool,
        gw: gw,
        gh: gh,
        step: useStep,
        sigma: sigma,
        segCount: segs.length,
        minX: minX,
        minY: minY,
        maxX: maxX,
        maxY: maxY,
        W: W,
        H: H
      };
    }

    function fxPaintHeatRoom(rec, warm) {
      if (!rec || !rec.imageData || !rec.ctx) return;
      var data = rec.imageData.data;
      var steady = rec.steady;
      var cool = rec.cool;
      var n = rec.gw * rec.gh;
      var w = warm <= 0 ? 0 : (warm >= 1 ? 1 : warm);
      for (var i = 0; i < n; i++) {
        var o = i * 4;
        var a0 = cool[o + 3];
        var a1 = steady[o + 3];
        if (a0 === 0 && a1 === 0) {
          data[o] = 0; data[o + 1] = 0; data[o + 2] = 0; data[o + 3] = 0;
          continue;
        }
        data[o] = cool[o] + (steady[o] - cool[o]) * w;
        data[o + 1] = cool[o + 1] + (steady[o + 1] - cool[o + 1]) * w;
        data[o + 2] = cool[o + 2] + (steady[o + 2] - cool[o + 2]) * w;
        data[o + 3] = a0 + (a1 - a0) * w;
      }
      try { rec.ctx.putImageData(rec.imageData, 0, 0); } catch (err) { return; }
      var mat = rec.mesh && rec.mesh.material;
      if (mat && mat.map) mat.map.needsUpdate = true;
    }

    function fxPaintHeatRooms(warm) {
      for (var i = 0; i < heatRooms.length; i++) fxPaintHeatRoom(heatRooms[i], warm);
    }

    function fxScheduleHeatmaps() {
      if (state.disposed) return;
      if (fx.heatTimer && root.clearTimeout) {
        try { root.clearTimeout(fx.heatTimer); } catch (err) { /* ignore */ }
      }
      fx.heatTimer = root.setTimeout(function () {
        fx.heatTimer = null;
        if (state.disposed) return;
        fxRebuildHeatmaps();
        scheduleRender();
      }, 90);
    }

    function fxRebuildHeatmaps() {
      if (state.disposed) return;
      if (!heatRoot) return;
      if (!fx.heatmap) { fx.heatDirty = true; return; }
      var mobile = fxIsMobile();
      if (!fx.heatDirty &&
          fx.heatHouseRev === fx.houseRev &&
          fx.heatPlanRev === fx.planRev &&
          fx.heatMobile === mobile) {
        return;
      }
      fx.heatDirty = false;
      fx.heatHouseRev = fx.houseRev;
      fx.heatPlanRev = fx.planRev;
      fx.heatMobile = mobile;

      fxClearGroup(heatRoot, false);
      heatRooms = [];
      fx.heatState = null;
      fx.heatFinalized = false;
      fx.heatElapsed = 0;

      var rooms = (state.house && state.house.rooms) || [];
      if (!rooms.length) { fxApplyVisibility(); return; }

      var heating = [];
      for (var i = 0; i < routeRecords.length; i++) {
        var rr = routeRecords[i];
        if (!rr || rr.system !== 'heating' || rr.role !== 'coil') continue;
        if (rr.isArc && rr.samplesPlan && rr.samplesPlan.length > 1) {
          /* 解析圆弧：用弧采样折线的每一小段做距离场，不能用弦线代替整段弧 */
          for (var si = 1; si < rr.samplesPlan.length; si++) {
            var p0 = rr.samplesPlan[si - 1];
            var p1 = rr.samplesPlan[si];
            heating.push({ x0: p0[0], y0: p0[1], x1: p1[0], y1: p1[1] });
          }
        } else {
          heating.push({ x0: rr.r0[0], y0: rr.r0[1], x1: rr.r1[0], y1: rr.r1[1] });
        }
      }
      /* 没有地暖管段时不显示热力图 */
      if (!heating.length) { fxApplyVisibility(); return; }

      var step = mobile ? EFFECT_LIMITS.heatStepMobile : EFFECT_LIMITS.heatStepDesktop;
      for (var r = 0; r < rooms.length; r++) {
        if (!rooms[r].heating) continue;
        var rec = null;
        try { rec = fxBuildHeatRoom(rooms[r], heating, step, mobile); } catch (err2) { rec = null; }
        if (!rec) continue;
        heatRoot.add(rec.mesh);
        heatRooms.push(rec);
      }

      fx.heatState = { start: fxNowMs(), lastPaint: -1, finalized: false };
      if (heatRooms.length) fxPaintHeatRooms(0);
      fxApplyVisibility();
      scheduleRender();
    }

    function fxRestartHeatWarm() {
      if (!heatRooms.length) return;
      fx.heatState = { start: fxNowMs(), lastPaint: -1, finalized: false };
      fx.heatFinalized = false;
      fx.heatElapsed = 0;
      for (var i = 0; i < heatRooms.length; i++) {
        var m = heatRooms[i].mesh && heatRooms[i].mesh.material;
        if (m) m.opacity = 1;
      }
      fxPaintHeatRooms(0);
      fxApplyVisibility();
      scheduleRender();
    }

    function fxHeatCatchUp() {
      var hs = fx.heatState;
      if (!hs || !heatRooms.length) return;
      var now = fxNowMs();
      var raw = clampNum((now - hs.start) / EFFECT_LIMITS.heatWarmupMs, 0, 1);
      var warm = raw * raw * (3 - 2 * raw);
      if (hs.lastPaint < 0 || now - hs.lastPaint >= EFFECT_LIMITS.heatPaintIntervalMs) {
        fxPaintHeatRooms(warm);
        hs.lastPaint = now;
      }
      if (raw >= 1) hs.finalized = true;
      fx.heatElapsed = now - hs.start;
    }

    function fxUpdateHeat(now) {
      var hs = fx.heatState;
      if (!hs || !heatRooms.length) return;
      var elapsed = now - hs.start;
      fx.heatElapsed = elapsed;
      var raw = clampNum(elapsed / EFFECT_LIMITS.heatWarmupMs, 0, 1);
      var warm = raw * raw * (3 - 2 * raw);
      if (!hs.finalized) {
        if (hs.lastPaint < 0 ||
            now - hs.lastPaint >= EFFECT_LIMITS.heatPaintIntervalMs ||
            raw >= 1) {
          fxPaintHeatRooms(warm);
          hs.lastPaint = now;
        }
        if (raw >= 1) {
          hs.finalized = true;
          fx.heatFinalized = true;
        }
      } else {
        /* 稳态：仅轻微呼吸，不再重绘 canvas */
        var op = 0.955 + 0.045 * Math.sin(now * 0.0011);
        for (var i = 0; i < heatRooms.length; i++) {
          var m = heatRooms[i].mesh && heatRooms[i].mesh.material;
          if (m) m.opacity = op;
        }
      }
    }

    /* ---- 可见性 / 开关 / 步进 ---- */

    function fxApplyVisibility() {
      if (state.disposed) return;
      var sys;
      for (sys in flowSystems) {
        if (!Object.prototype.hasOwnProperty.call(flowSystems, sys)) continue;
        var fr = flowSystems[sys];
        if (fr && fr.mesh) {
          fr.mesh.visible = !!fx.flow && state.layers[sys] !== false;
        }
      }
      for (sys in pulseSystems) {
        if (!Object.prototype.hasOwnProperty.call(pulseSystems, sys)) continue;
        var pr = pulseSystems[sys];
        if (pr && pr.mesh) {
          pr.mesh.visible = !!fx.pulse && state.layers[sys] !== false;
        }
      }
      if (heatRoot) {
        var hv = !!fx.heatmap && state.layers.heating !== false && heatRooms.length > 0;
        heatRoot.visible = hv;
        if (hv) fxHeatCatchUp();
      }
      if (symbolsRoot) {
        symbolsRoot.visible = !!fx.symbols;
        if (symbolGroups.power) symbolGroups.power.visible = state.layers.power !== false;
        if (symbolGroups.weak) symbolGroups.weak.visible = state.layers.weak !== false;
      }
      if (marksRoot) {
        marksRoot.visible = true;
        /* 设备标注若带了 layer 字段，则跟随对应图层隐藏（如电箱跟强电、水阀跟冷水） */
        for (var mi = 0; mi < markRecs.length; mi++) {
          var mr = markRecs[mi];
          var mv = !mr.layer || state.layers[mr.layer] !== false;
          if (mr.mesh) mr.mesh.visible = mv;
          if (mr.sprite) mr.sprite.visible = mv;
        }
      }
    }

    function fxParticlesVisible() {
      var k;
      for (k in flowSystems) {
        if (Object.prototype.hasOwnProperty.call(flowSystems, k) &&
            flowSystems[k].mesh && flowSystems[k].mesh.visible) return true;
      }
      for (k in pulseSystems) {
        if (Object.prototype.hasOwnProperty.call(pulseSystems, k) &&
            pulseSystems[k].mesh && pulseSystems[k].mesh.visible) return true;
      }
      return false;
    }

    function fxAnimates() {
      if (state.disposed) return false;
      if (fxParticlesVisible()) return true;
      return !!(fx.heatmap && heatRoot && heatRoot.visible && heatRooms.length);
    }

    function fxStep(now) {
      if (state.disposed) return false;
      var prev = fx.lastTs || 0;
      var dt = (now - prev) / 1000;
      if (!(dt > 0)) dt = 1 / 60;
      if (dt > 0.08) dt = 0.08;
      fx.lastTs = now;
      var sys;
      if (fx.flow) {
        for (sys in flowSystems) {
          if (Object.prototype.hasOwnProperty.call(flowSystems, sys)) {
            fxUpdateParticleSystem(flowSystems[sys], dt);
          }
        }
      }
      if (fx.pulse) {
        for (sys in pulseSystems) {
          if (Object.prototype.hasOwnProperty.call(pulseSystems, sys)) {
            fxUpdateParticleSystem(pulseSystems[sys], dt);
          }
        }
      }
      if (fx.heatmap && heatRoot && heatRoot.visible) fxUpdateHeat(now);
      return true;
    }

    function fxSetFlag(name, flag) {
      if (state.disposed) return;
      var on = !!flag;
      if (fx[name] === on) {
        fxApplyVisibility();
        scheduleRender();
        return;
      }
      fx[name] = on;
      if (name === 'heatmap') {
        if (on) {
          fx.heatDirty = true;
          fxRebuildHeatmaps();
          fxRestartHeatWarm();
        } else {
          /* 关闭后不参与动画；再次开启会重新从冷色升温 */
          fx.heatDirty = true;
        }
      }
      fxApplyVisibility();
      scheduleRender();
    }

    function fxOnResize() {
      if (state.disposed) return;
      var mobile = fxIsMobile();
      if (fx.heatMobile !== null && fx.heatMobile !== mobile) {
        fxRebuildParticles();
        fx.heatDirty = true;
        fxScheduleHeatmaps();
        scheduleRender();
      }
    }

    function fxAfterHouseChange() {
      if (state.disposed) return;
      fx.houseRev++;
      fxRebuildSymbols();
      fxAutoMarks();
      fxRebuildParticles();
      if (fx.heatHouseRev !== fx.houseRev) fx.heatDirty = true;
      if (state.plan) fxScheduleHeatmaps();
      fxApplyVisibility();
      scheduleRender();
    }

    function fxAfterPlanChange() {
      if (state.disposed) return;
      fxRebuildParticles();
      fxRebuildHeatmaps();
      fxApplyVisibility();
      scheduleRender();
    }

    /* ======================================================================
     * 8. 选中态
     * ==================================================================== */

    function pointSelectApply(idOrNull) {
      if (state.disposed) return;
      var id = (idOrNull === undefined || idOrNull === null || idOrNull === '')
        ? null : String(idOrNull);
      if (state.selectedPointId === id && (id === null || selectedPointMesh)) return;

      if (selectedPointMesh) {
        var oldMat = selectedPointMesh.userData.baseMaterial;
        if (oldMat) selectedPointMesh.material = oldMat;
        selectedPointMesh.scale.set(1, 1, 1);
        selectedPointMesh = null;
      }
      state.selectedPointId = id;
      if (id !== null) {
        var mesh = pointMeshById[id];
        if (mesh) {
          mesh.material = shared.highlightPointMat;
          mesh.scale.set(1.8, 1.8, 1.8);
          selectedPointMesh = mesh;
        }
      }
      scheduleRender();
    }

    function segSelectApply(idOrNull) {
      if (state.disposed) return;
      var id = (idOrNull === undefined || idOrNull === null || idOrNull === '')
        ? null : String(idOrNull);
      if (state.selectedSegId === id && (id === null || selectedSegMesh)) return;

      if (selectedSegMesh) {
        var oldMat = selectedSegMesh.userData.baseMaterial;
        if (oldMat) selectedSegMesh.material = oldMat;
        selectedSegMesh = null;
      }
      state.selectedSegId = id;
      if (id !== null) {
        var mesh = segMeshById[id];
        if (mesh) {
          mesh.material = shared.highlightSegMat;
          selectedSegMesh = mesh;
        }
      }
      scheduleRender();
    }

    /* ======================================================================
     * 9. 对外操作（view 的每个方法都在此实现）
     * ==================================================================== */

    function houseApply(house, resolved) {
      if (state.disposed) return;

      var prevBBox = state.bbox;
      var hadHouse = state.hadHouse;

      state.house = house || null;
      state.resolved = resolved || null;
      state.resolvedMap = buildResolvedMap(resolved);

      var ceiling = null;
      if (resolved && isNum(resolved.ceilingHeight)) ceiling = resolved.ceilingHeight;
      if (ceiling === null && house && house.meta && isNum(house.meta.ceilingHeight)) {
        ceiling = house.meta.ceilingHeight;
      }
      if (ceiling !== null && ceiling > 0) state.ceiling = ceiling;

      var bbox = computeHouseBBox(house);
      var changed = !hadHouse || bboxDiffers(prevBBox, bbox);
      state.bbox = bbox;
      state.hadHouse = !!house;

      rebuildStatic();

      if (!state.cameraInit || changed) {
        computeDefaultCamera();
        applyPerspectiveCamera();
        state.cameraInit = true;
      }
      updateTopFrustum();
      activeCamera = state.topView ? cameraTop : cameraPersp;
      scheduleRender();
    }

    function ensureConstructionView(){
      if(constructionView||!worldGroup||!root.ConstructionScene)return;
      constructionView=root.ConstructionScene.create({THREE:THREE,parent:worldGroup,geometry:root.PlannerCore&&root.PlannerCore.pipeGeometry,getState:function(){return state;},requestRender:scheduleRender,onSelect:function(entity){safeCall(options.onSelectConstructionEntity,entity);},setFloorMode:function(mode){
        if(slabGroup)slabGroup.visible=!!state.layered&&(!mode.physical||mode.slabZMm!==null);
        slabMeshes.forEach(function(mesh){mesh.position.y=mode.physical&&mode.slabZMm!==null?mode.slabZMm:LAYER_SLAB_DEPTH;mesh.userData.displayBasis=mode.physical?'input-structural-slab-top':'legacy-illustration-not-construction';});
        if(slabGroup&&state.planRealZ&&state.plan&&state.plan.levels){slabGroup.visible=!!state.layered;applyRealSlab();}
        floorMeshes.forEach(function(mesh){mesh.visible=!mode.showLayers;});
      }});
    }
    function engineeringApply(plan){
      state.plan=plan||null;state.physicalMode=!!(plan&&planUsesPhysicalGeometry(plan));state.planRealZ=!!(plan&&planDeclaresRealZ(plan));
      var by={};(plan&&plan.segments||[]).forEach(function(s){by[s.id]=s;});segmentMeshes.forEach(function(mesh){if(by[mesh.userData.segId])mesh.userData.seg=by[mesh.userData.segId];});
      ensureConstructionView();if(constructionView)constructionView.update();applyLayeredFloorOpacity();if(constructionView)constructionView.update();scheduleRender();
    }

    /* 新布线引擎给出真实标高：楼板画在真实的地面厚度下面，不再用示意深度 */
    function applyRealSlab() {
      var lv = state.planRealZ && state.plan && state.plan.levels;
      if (lv && lv.floorBuildUpMm) slabMeshes.forEach(function (mesh) { mesh.position.y = -lv.floorBuildUpMm; mesh.userData.displayBasis = 'design-build-up'; });
    }

    function planApply(plan) {
      if (state.disposed) return;
      state.plan = plan || null;
      applyLayeredFloorOpacity();
      state.physicalMode = !!(plan && planUsesPhysicalGeometry(plan));
      state.planRealZ = !!(plan && planDeclaresRealZ(plan));
      applyRealSlab();
      fx.planRev++;          /* 供热力图/粒子缓存判断是否需要重建 */
      rebuildRoutes();
      ensureConstructionView();if(constructionView)constructionView.rebuild();
    }

    function layerApply(system, visible) {
      if (state.disposed) return;
      if (system === undefined || system === null || system === '') return;
      var sys = String(system);
      var vis = !!visible;
      state.layers[sys] = vis;
      var g = systemGroups[sys];
      if (g) g.visible = vis;
      fxApplyVisibility();   /* 图层关闭时同步隐藏水流粒子 / 脉冲 / 符号 / 热力图 */
      scheduleRender();
    }

    /* 俯视图按建筑平面图习惯在 ~1.5m 处剖切：隐藏门/窗上方的过梁，
     * 这样门洞在俯视图中就是留空的；透视视图仍然保留过梁与窗台。 */
    function applyWallViewMode() {
      for (var i = 0; i < wallLintelMeshes.length; i++) {
        var mesh = wallLintelMeshes[i];
        if (mesh) mesh.visible = !state.topView;
      }
    }

    function applyWallsOpacityToMaterials() {
      var list = [shared.wallMatNormal, shared.wallMatBearing];
      for (var i = 0; i < list.length; i++) {
        var m = list[i];
        if (!m) continue;
        m.opacity = state.wallsOpacity;
        m.transparent = state.wallsOpacity < 1;
        m.depthWrite = state.wallsOpacity >= 1;
        m.needsUpdate = true;
      }
    }

    function wallsOpacityApply(alpha) {
      if (state.disposed) return;
      var a = Number(alpha);
      if (!isFinite(a)) return;
      state.wallsOpacity = clampNum(a, 0.05, 1);
      applyWallsOpacityToMaterials();
      scheduleRender();
    }

    function topViewApply(flag) {
      if (state.disposed) return;
      var on = !!flag;
      if (state.topView === on) {
        updateTopFrustum();
        activeCamera = on ? cameraTop : cameraPersp;
        scheduleRender();
        return;
      }
      state.topView = on;
      applyLayeredFloorOpacity();
      ptr.mode = 'none';
      ptr.dragPointId = null;
      ptr.pinch = null;
      if (on) {
        updateTopFrustum();
        activeCamera = cameraTop;
      } else {
        applyPerspectiveCamera();
        activeCamera = cameraPersp;
      }
      applyWallViewMode();
      updateCursor();
      scheduleRender();
    }

    function modeApply(mode) {
      if (state.disposed) return;
      state.mode = (mode === 'add') ? 'add' : 'select';
      ptr.mode = 'none';
      ptr.dragPointId = null;
      ptr.dragLast = null;
      updateCursor();
    }

    function pointsVisibleApply(visible) {
      if (state.disposed) return;
      state.pointsVisible = !!visible;
      if (pointsGroup) pointsGroup.visible = state.pointsVisible;
      if (!state.pointsVisible && ptr.dragPointId) {
        if (ptr.dragLast) notifyMove(ptr.dragPointId, ptr.dragLast, 'end');
        ptr.dragPointId = null;
        ptr.dragLast = null;
      }
      scheduleRender();
    }

    function fittingsVisibleApply(visible) {
      if (state.disposed) return;
      state.fittingsVisible = !!visible;
      if (fittingsGroup) fittingsGroup.visible = state.fittingsVisible;
      scheduleRender();
    }

    function gridStepApply(step) {
      if (state.disposed) return;
      if (step === undefined || step === null) {
        state.gridStepOverride = null;
      } else {
        var v = Number(step);
        if (!isFinite(v) || v <= 0) return;
        state.gridStepOverride = v;
      }
      scheduleRender();
    }

    function resizePublic() {
      resizeScene();
    }

    function cameraReset() {
      if (state.disposed) return;
      computeDefaultCamera();
      applyPerspectiveCamera();
      updateTopFrustum();
      activeCamera = state.topView ? cameraTop : cameraPersp;
      scheduleRender();
    }

    /* ======================================================================
     * 10. 统计 / 调试 / 销毁
     * ==================================================================== */

    function statsGet() {
      var systems = {};
      for (var k in systemCounts) {
        if (Object.prototype.hasOwnProperty.call(systemCounts, k)) {
          systems[k] = systemCounts[k];
        }
      }
      return {
        three: !!THREE,
        canvas: !!canvas,
        renderer: !!renderer,
        walls: wallMeshes.length,
        floors: floorMeshes.length,
        labels: labelCount,
        points: pointMeshById ? Object.keys(pointMeshById).length : 0,
        segments: segmentCount,
        segmentSystems: systems,
        arcSegments: arcSegmentCount,
        arcSamples: arcSampleCount,
        physicalMode: !!state.physicalMode,
        planRealZ: !!state.planRealZ,
        autoFit: !!state.autoFit,
        fittings: fittingCount,
        layers: {
          cold: state.layers.cold !== false,
          hot: state.layers.hot !== false,
          power: state.layers.power !== false,
          weak: state.layers.weak !== false,
          heating: state.layers.heating !== false
        },
        pointsVisible: state.pointsVisible,
        fittingsVisible: state.fittingsVisible,
        mode: state.mode,
        topView: state.topView,
        wallsOpacity: state.wallsOpacity,
        layered: state.layered,
        slabs: slabMeshes.length,
        effects: {
          flow: !!fx.flow,
          heatmap: !!fx.heatmap,
          pulse: !!fx.pulse,
          symbols: !!fx.symbols
        },
        particleCount: fx.particleCount,
        heatMapCount: heatRooms.length,
        symbolCount: fx.symbolCount,
        markCount: fx.markCount,
        selectedPoint: state.selectedPointId,
        selectedSegment: state.selectedSegId,
        ceilingHeight: state.ceiling,
        gridStep: currentGridStep(),
        size: [state.width, state.height],
        disposed: state.disposed,
        ok: !state.disposed && !!canvas
      };
    }

    function debugGet() {
      return {
        scene: scene,
        camera: activeCamera,
        cameraPersp: cameraPersp,
        cameraTop: cameraTop,
        renderer: renderer,
        canvas: canvas,
        groups: {
          world: worldGroup,
          grid: gridGroup,
          floors: floorsGroup,
          labels: labelsGroup,
          walls: wallsGroup,
          points: pointsGroup,
          routes: routesRoot,
          fittings: fittingsGroup
        },
        systemGroups: systemGroups,
        fx: {
          flow: !!fx.flow,
          heatmap: !!fx.heatmap,
          pulse: !!fx.pulse,
          symbols: !!fx.symbols,
          particleCount: fx.particleCount,
          waterParticleCount: fx.waterParticleCount,
          pulseParticleCount: fx.pulseParticleCount,
          flowVisible: {
            cold: !!(flowSystems.cold && flowSystems.cold.mesh.visible),
            hot: !!(flowSystems.hot && flowSystems.hot.mesh.visible)
          },
          pulseVisible: {
            power: !!(pulseSystems.power && pulseSystems.power.mesh.visible),
            weak: !!(pulseSystems.weak && pulseSystems.weak.mesh.visible)
          },
          heatVisible: !!(heatRoot && heatRoot.visible),
          heatFinalized: !!fx.heatFinalized,
          heatElapsed: fx.heatElapsed,
          heatWarmupMs: EFFECT_LIMITS.heatWarmupMs,
          heatMapCount: heatRooms.length,
          heatRooms: heatRooms.map(function (h) {
            return {
              roomId: h.roomId, gw: h.gw, gh: h.gh, step: h.step,
              sigma: h.sigma, segCount: h.segCount
            };
          }),
          symbolCount: fx.symbolCount,
          markCount: fx.markCount,
          /* 调试/自动截图辅助：直接把热力图绘制到指定升温进度（0~1）。
           * 正式动画仍由 fxStep 按 9s 升温驱动，此方法不改变动画逻辑。 */
          paintHeat: function (warm) {
            var w = (typeof warm === 'number') ? clampNum(warm, 0, 1) : 1;
            fxPaintHeatRooms(w);
            if (w >= 1) {
              fx.heatFinalized = true;
              if (fx.heatState) fx.heatState.finalized = true;
              for (var hi = 0; hi < heatRooms.length; hi++) {
                var hm = heatRooms[hi].mesh && heatRooms[hi].mesh.material;
                if (hm) hm.opacity = 1;
              }
            }
            scheduleRender();
          },
          groups: {
            flow: flowRoot,
            pulse: pulseRoot,
            heat: heatRoot,
            symbols: symbolsRoot,
            marks: marksRoot
          }
        },
        shared: shared,
        state: state,
        persp: persp,
        /* 圆弧 / 相机取景调试信息（测试与自动截图核对用） */
        routeRecords: routeRecords,
        constructionEntityCount: constructionView?constructionView.list().length:0,
        constructionSceneAvailable: !!constructionView,
        arcSegmentCount: arcSegmentCount,
        arcSampleCount: arcSampleCount,
        fitBounds: houseFitBounds(),
        cameraFitMargin: CAMERA_FIT_MARGIN,
        autoFit: !!state.autoFit
      };
    }

    function sceneDispose() {
      if (state.disposed) return;
      state.disposed = true;
      if(constructionView){constructionView.dispose();constructionView=null;}
      detachEvents();

      /* 动态效果：清定时器、按组释放 canvas 纹理与实例化几何 */
      if (fx.heatTimer && root.clearTimeout) {
        try { root.clearTimeout(fx.heatTimer); } catch (fxErr0) { /* ignore */ }
        fx.heatTimer = null;
      }
      fxClearGroup(flowRoot, false);
      fxClearGroup(pulseRoot, false);
      fxClearGroup(heatRoot, false);
      fxClearGroup(symbolsRoot, true);
      fxClearGroup(marksRoot, false);
      var fxKey;
      for (fxKey in fx.symbolMats) {
        if (Object.prototype.hasOwnProperty.call(fx.symbolMats, fxKey) &&
            fx.symbolMats[fxKey] && fx.symbolMats[fxKey].dispose) {
          try { fx.symbolMats[fxKey].dispose(); } catch (fxErr1) { /* ignore */ }
        }
      }
      for (fxKey in fx.symbolTex) {
        if (Object.prototype.hasOwnProperty.call(fx.symbolTex, fxKey) &&
            fx.symbolTex[fxKey] && fx.symbolTex[fxKey].dispose) {
          try { fx.symbolTex[fxKey].dispose(); } catch (fxErr2) { /* ignore */ }
        }
      }
      if (fx.markGeo && fx.markGeo.dispose) {
        try { fx.markGeo.dispose(); } catch (fxErr3) { /* ignore */ }
      }
      flowRoot = null;
      pulseRoot = null;
      heatRoot = null;
      symbolsRoot = null;
      marksRoot = null;
      fxRoot = null;
      flowSystems = {};
      pulseSystems = {};
      heatRooms = [];
      symbolGroups = {};
      symbolRecs = [];
      markRecs = [];
      routeRecords = [];
      fx.particleCount = 0;
      fx.symbolCount = 0;
      fx.markCount = 0;

      try {
        if (scene) {
          scene.traverse(function (obj) {
            if (!obj) return;
            if (obj.geometry && obj.geometry.dispose && !obj.isSprite) {
              try { obj.geometry.dispose(); } catch (err) { /* ignore */ }
            }
            if (obj.material) disposeMaterialValue(obj.material);
          });
        }
      } catch (err2) { /* ignore */ }

      /* 共享资源（可能已被 traverse 处理过一次，dispose 幂等） */
      var geoKeys = ['sphereGeo', 'cylinderGeo', 'boxGeo'];
      for (var g = 0; g < geoKeys.length; g++) {
        var geo = shared[geoKeys[g]];
        if (geo && geo.dispose) {
          try { geo.dispose(); } catch (err3) { /* ignore */ }
        }
      }
      var matNames = ['wallMatNormal', 'wallMatBearing', 'windowMat', 'highlightSegMat',
        'highlightPointMat', 'fittingMat'];
      for (var m = 0; m < matNames.length; m++) {
        disposeMaterialValue(shared[matNames[m]]);
      }
      var dicts = [shared.floorMats, shared.segMats, shared.pointMats];
      for (var d = 0; d < dicts.length; d++) {
        for (var key in dicts[d]) {
          if (Object.prototype.hasOwnProperty.call(dicts[d], key)) {
            disposeMaterialValue(dicts[d][key]);
          }
        }
      }

      if (renderer) {
        try { renderer.dispose(); } catch (err4) { /* ignore */ }
        try { if (renderer.forceContextLoss) renderer.forceContextLoss(); } catch (err5) { /* ignore */ }
      }
      if (canvas && canvas.parentNode) {
        try { canvas.parentNode.removeChild(canvas); } catch (err6) { /* ignore */ }
      }

      canvas = null;
      renderer = null;
      scene = null;
      worldGroup = null;
      activeCamera = null;
      cameraPersp = null;
      cameraTop = null;
      raycaster = null;
      ptr.byId = {};
      ptr.count = 0;
      wallMeshes = [];
      wallLintelMeshes = [];
      floorMeshes = [];
      pointMeshById = {};
      pointDataById = {};
      segmentMeshes = [];
      segMeshById = {};
      systemGroups = {};
      selectedPointMesh = null;
      selectedSegMesh = null;
    }

    /* ======================================================================
     * 11. 初始化
     * ==================================================================== */

    /* 场景 */
    scene = new THREE.Scene();
    scene.background = new THREE.Color(0xf5f7fa);
    scene.fog = null;

    worldGroup = new THREE.Group();
    worldGroup.name = 'planner-world';
    scene.add(worldGroup);

    gridGroup = new THREE.Group(); gridGroup.name = 'grid';
    floorsGroup = new THREE.Group(); floorsGroup.name = 'floors';
    slabGroup = new THREE.Group(); slabGroup.name = 'slab';
    labelsGroup = new THREE.Group(); labelsGroup.name = 'labels';
    wallsGroup = new THREE.Group(); wallsGroup.name = 'walls';
    pointsGroup = new THREE.Group(); pointsGroup.name = 'points';
    routesRoot = new THREE.Group(); routesRoot.name = 'routes';
    fittingsGroup = new THREE.Group(); fittingsGroup.name = 'fittings';
    worldGroup.add(gridGroup);
    worldGroup.add(floorsGroup);
    worldGroup.add(slabGroup);
    worldGroup.add(labelsGroup);
    worldGroup.add(wallsGroup);
    worldGroup.add(pointsGroup);
    worldGroup.add(routesRoot);
    worldGroup.add(fittingsGroup);

    /* 动态效果场景组（水流 / 电脉冲 / 热力图 / 点位符号 / 设备标注） */
    fxRoot = new THREE.Group(); fxRoot.name = 'fx-root';
    flowRoot = new THREE.Group(); flowRoot.name = 'fx-flow';
    pulseRoot = new THREE.Group(); pulseRoot.name = 'fx-pulse';
    heatRoot = new THREE.Group(); heatRoot.name = 'fx-heat';
    symbolsRoot = new THREE.Group(); symbolsRoot.name = 'fx-symbols';
    marksRoot = new THREE.Group(); marksRoot.name = 'fx-marks';
    fxRoot.add(flowRoot);
    fxRoot.add(pulseRoot);
    fxRoot.add(heatRoot);
    fxRoot.add(symbolsRoot);
    fxRoot.add(marksRoot);
    worldGroup.add(fxRoot);

    /* 共享资源（必须在任何几何构建之前） */
    createSharedResources();

    /* 相机 */
    persp.target = new THREE.Vector3(0, 1400, 0);
    cameraPersp = new THREE.PerspectiveCamera(45, 1, 1, 200000);
    cameraTop = new THREE.OrthographicCamera(-10000, 10000, 10000, -10000, 1, 200000);
    cameraTop.up.set(0, 0, -1);
    activeCamera = cameraPersp;

    /* 光照 */
    initLights();

    /* 拾取与临时对象 */
    raycaster = new THREE.Raycaster();
    pointerNDC = new THREE.Vector2();
    tmpTarget = new THREE.Vector3();
    tmpV1 = new THREE.Vector3();
    tmpV2 = new THREE.Vector3();
    tmpPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    UP = new THREE.Vector3(0, 1, 0);

    /* 渲染器 */
    initRenderer();

    /* 尺寸 / 相机初始位置 */
    resizeScene();
    computeDefaultCamera();
    applyPerspectiveCamera();
    state.cameraInit = true;
    rebuildGrid();
    updateCursor();
    attachEvents();
    scheduleRender();

    /* ======================================================================
     * 12. 对外 view 对象
     * ==================================================================== */

    view = {
      setHouse: function (house, resolved) { houseApply(house, resolved); return view; },
      setPlan: function (plan) { planApply(plan); return view; },
      updateEngineering: function(plan){engineeringApply(plan);return view;},
      getConstructionEntities: function(){return constructionView?constructionView.list():[];},
      selectConstructionEntity: function(id){return constructionView?constructionView.select(id):null;},
      setConstructionLayer: function(kind,visible){if(constructionView)constructionView.setVisible(kind,visible);return view;},
      /* 动态效果开关（默认全开） */
      setFlowAnimation: function (flag) { fxSetFlag('flow', flag); return view; },
      setHeatMap: function (flag) { fxSetFlag('heatmap', flag); return view; },
      setPulseAnimation: function (flag) { fxSetFlag('pulse', flag); return view; },
      setSymbols: function (flag) { fxSetFlag('symbols', flag); return view; },
      /* 设备标注：marks = [{id, type, label, position:[x,y,z], color?}]，传 [] / null 清除 */
      setEquipmentMarks: function (marks) { setEquipmentMarksApply(marks); return view; },
      setLayer: function (system, visible) { layerApply(system, visible); return view; },
      setWallsOpacity: function (alpha) { wallsOpacityApply(alpha); return view; },
      /* 分层显示开关：false 时所有地面管线回到同一平面（严格按计算坐标显示） */
      setLayered: function (flag) {
        if (state.layered === !!flag) return view;
        state.layered = !!flag;
        applyLayeredFloorOpacity();
        rebuildRoutes();
        if(constructionView)constructionView.update();
        scheduleRender();
        return view;
      },
      setPointsVisible: function (visible) { pointsVisibleApply(visible); return view; },
      setFittingsVisible: function (visible) { fittingsVisibleApply(visible); return view; },
      setGridStep: function (step) { gridStepApply(step); return view; },
      setTopView: function (flag) { topViewApply(flag); return view; },
      setMode: function (mode) { modeApply(mode); return view; },
      setSelectedPoint: function (pointIdOrNull) { pointSelectApply(pointIdOrNull); return view; },
      setSelectedSegment: function (segIdOrNull) { segSelectApply(segIdOrNull); return view; },
      resize: function () { resizePublic(); return view; },
      resetCamera: function () { cameraReset(); return view; },
      dispose: function () { sceneDispose(); },
      _selfTest: function () { return statsGet(); },
      _debug: function () { return debugGet(); }
    };

    lastView = view;
    PlannerScene._lastView = view;
    return view;
  };

  /* --------------------------------------------------------------------------
   * 失败兜底桩：THREE / container 缺失时返回安全 no-op，避免页面整体崩溃
   * ------------------------------------------------------------------------ */

  function makeStub(reason) {
    if (root.console && root.console.error) {
      root.console.error('[PlannerScene] ' + reason);
    }
    var stub = {
      _stub: true,
      error: reason,
      ok: false
    };
    var noop = function () { return stub; };
    var methods = ['setHouse', 'setPlan', 'setLayer', 'setWallsOpacity',
      'setPointsVisible', 'setFittingsVisible', 'setGridStep', 'setTopView',
      'setMode', 'setSelectedPoint', 'setSelectedSegment', 'resize', 'resetCamera', 'dispose',
      'setFlowAnimation', 'setHeatMap', 'setPulseAnimation', 'setSymbols', 'setEquipmentMarks'];
    for (var i = 0; i < methods.length; i++) stub[methods[i]] = noop;
    stub.getConstructionEntities=function(){return [];};stub.selectConstructionEntity=function(){return null;};stub.setConstructionLayer=function(){return stub;};stub.updateEngineering=function(){return stub;};
    stub._selfTest = function () {
      return {
        three: !!root.THREE,
        canvas: false,
        renderer: false,
        walls: 0,
        floors: 0,
        labels: 0,
        points: 0,
        segments: 0,
        segmentSystems: {},
        arcSegments: 0,
        arcSamples: 0,
        physicalMode: false,
        autoFit: true,
        fittings: 0,
        layers: {},
        effects: { flow: false, heatmap: false, pulse: false, symbols: false },
        particleCount: 0,
        heatMapCount: 0,
        symbolCount: 0,
        markCount: 0,
        pointsVisible: true,
        fittingsVisible: true,
        gridStep: GRID_DEFAULT_MM,
        mode: 'select',
        topView: false,
        wallsOpacity: 1,
        selectedPoint: null,
        selectedSegment: null,
        disposed: false,
        stub: true,
        error: reason,
        ok: false
      };
    };
    stub._debug = function () { return null; };
    PlannerScene._lastView = stub;
    return stub;
  }

  /* --------------------------------------------------------------------------
   * 冒烟自检：供 index.html 的 smoke test 使用
   *   PlannerScene._selfTest()          -> 最近一次 create() 的 view 统计
   *   PlannerScene._selfTest(view)      -> 指定 view 的统计
   * ------------------------------------------------------------------------ */

  PlannerScene._selfTest = function (view) {
    var v = view || PlannerScene._lastView || null;
    var out = {
      three: !!(root && root.THREE),
      canvas: false,
      renderer: false,
      walls: 0,
      floors: 0,
      labels: 0,
      points: 0,
      segments: 0,
      segmentSystems: {},
      arcSegments: 0,
      arcSamples: 0,
      physicalMode: false,
      autoFit: true,
      fittings: 0,
      layers: {},
      effects: { flow: false, heatmap: false, pulse: false, symbols: false },
      particleCount: 0,
      heatMapCount: 0,
      symbolCount: 0,
      markCount: 0,
      pointsVisible: true,
      fittingsVisible: true,
      gridStep: GRID_DEFAULT_MM,
      mode: 'select',
      topView: false,
      wallsOpacity: 1,
      selectedPoint: null,
      selectedSegment: null,
      disposed: false,
      ok: false
    };

    if (!out.three) {
      out.reason = 'window.THREE 未加载';
      return out;
    }
    if (!v || typeof v._selfTest !== 'function') {
      out.reason = '尚未调用 PlannerScene.create()';
      return out;
    }

    var s = null;
    try { s = v._selfTest(); } catch (err) { s = null; }
    if (!s) {
      out.reason = '_selfTest() 执行失败';
      return out;
    }
    for (var k in s) {
      if (Object.prototype.hasOwnProperty.call(s, k)) out[k] = s[k];
    }
    out.three = true;
    out.ok = !out.disposed && !!out.canvas;
    return out;
  };

  root.PlannerScene = PlannerScene;

})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
