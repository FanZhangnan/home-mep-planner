import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { findChrome } from '../skills/home-mep-planner/scripts/chrome.mjs';
import { execFileSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, '.artifacts', 'browser');
fs.mkdirSync(out, { recursive: true });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'planner-prod-v3-'));

const bin = findChrome();
if (!bin) throw new Error('找不到 Chrome，请设置 CHROME 环境变量');
const chrome = spawn(bin, [
  '--headless=new', '--no-sandbox', '--no-first-run', '--no-default-browser-check',
  '--disable-background-networking', '--disable-component-update', '--disable-sync',
  '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'
], { stdio: ['ignore', 'ignore', 'pipe'] });

const sleep = ms => new Promise(r => setTimeout(r, ms));
let stderr = '', socket, seq = 0, session;
const pending = new Map(), events = [], checks = [];
chrome.stderr.on('data', b => { stderr += b.toString(); });

function assertCheck(name, cond, detail = null) {
  checks.push({ name, pass: !!cond, detail });
  if (!cond) console.error('FAIL:', name, detail);
  else console.log('PASS:', name);
}

function send(method, params = {}, sid = session) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('CDP timeout: ' + method)); }, 180000);
    pending.set(id, { resolve, reject, timer });
    socket.send(JSON.stringify({ id, method, params, ...(sid ? { sessionId: sid } : {}) }));
  });
}

async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) {
    throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  }
  return r.result.value;
}

async function settle(ms = 260) {
  await evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
  if (ms) await sleep(ms);
}

async function shot(name) {
  await settle(250);
  const img = await send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
  const file = path.join(out, name + '.png');
  fs.writeFileSync(file, Buffer.from(img.data, 'base64'));
  console.log('SCREENSHOT:', file);
  return file;
}

try {
  for (let i = 0; i < 100 && !/DevTools listening on (ws:\/\/\S+)/.test(stderr); i++) await sleep(100);
  const wsUrl = /DevTools listening on (ws:\/\/\S+)/.exec(stderr)?.[1];
  if (!wsUrl) throw new Error('Chrome DevTools failed to start: ' + stderr.slice(-600));

  socket = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  socket.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id);
      clearTimeout(p.timer);
      pending.delete(m.id);
      m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result || {});
    } else if (m.method) {
      events.push(m);
    }
  });

  const target = await send('Target.createTarget', { url: 'about:blank' }, null);
  const attached = await send('Target.attachToTarget', { targetId: target.targetId, flatten: true }, null);
  session = attached.sessionId;
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Network.setBlockedURLs', { urls: ['http://*', 'https://*'] });
  await send('Emulation.setDeviceMetricsOverride', { width: 1520, height: 960, deviceScaleFactor: 2, mobile: false });

  const entryUrl = pathToFileURL(path.join(root, 'index.html')).href;
  await send('Page.navigate', { url: entryUrl });
  for (let i = 0; i < 100; i++) {
    if (await evaluate('!!window.__PLANNER_READY__')) break;
    await sleep(100);
  }
  await settle(400);

  /* 1. 首屏：业主 3D 管线漫游 + 五合一透明预算与三工艺比价 */
  const bootStats = await evaluate(`(() => {
    const p = window.__PLANNER__.getPlan();
    return {
      ready: !!window.__PLANNER_READY__,
      webglOk: !!window.__PLANNER__.getView()?._selfTest().ok,
      segments: p?.segments?.length || 0,
      arcs: (p?.segments || []).filter(s => s.geometry?.type === 'arc').length,
      loops: p?.heatingLoops?.length || 0,
      craftCards: document.querySelectorAll('.craftCard').length,
      budgetRows: document.querySelectorAll('#paneBudgetInner tbody tr').length
    };
  })()`);
  assertCheck('Offline file:// boots with WebGL 3D, >1000 real segments & curved heating arcs',
    bootStats.ready && bootStats.webglOk && bootStats.segments > 1000 && bootStats.arcs > 100 && bootStats.craftCards === 3 && bootStats.budgetRows > 15,
    bootStats);
  await shot('01-homeowner-3d-budget');

  /* 2. 2D 平面编辑 + 选中墙装点位显示左右墙角卷尺尺寸线 */
  await evaluate(`(() => {
    window.__PLANNER__.switchCanvasMode('2d');
    const pt = window.__PLANNER__.state.house.points.find(p => p.id === 'S_TV1') || window.__PLANNER__.state.house.points[5];
    window.__PLANNER__.getEditor2D().setSelectedPoint(pt.id);
    window.__PLANNER__.state.selectedPointId = pt.id;
    window.__PLANNER__.recompute(true);
  })()`);
  const rulerCheck = await evaluate(`(() => ({
    svgText: document.querySelector('#canvas2dHost svg')?.textContent || '',
    hasLeftInput: !!document.getElementById('inspLeftMm'),
    leftVal: Number(document.getElementById('inspLeftMm')?.value || 0)
  }))()`);
  assertCheck('2D editor renders live Left/Right corner dimensions and point positioning inspector',
    rulerCheck.svgText.includes('左 ') && rulerCheck.svgText.includes('右 ') && rulerCheck.hasLeftInput && rulerCheck.leftVal > 0,
    { leftVal: rulerCheck.leftVal });
  await shot('02-editor-2d-point-ruler');

  /* 3. 水电工施工视角：弹线定位表 + 配电箱空开图 + 防坑一键补点 */
  await evaluate(`window.__PLANNER__.switchRole('electrician')`);
  const posRows = await evaluate(`document.querySelectorAll('#panePosInner tbody tr[data-focus-pt]').length`);
  assertCheck('Electrician positioning schedule lists all room points with wall & left/right distances', posRows >= 50, { posRows });
  await shot('03-electrician-positioning-schedule');

  await evaluate(`document.getElementById('tabBtnPanel').click()`);
  const breakerModules = await evaluate(`document.querySelectorAll('.breakerModule').length`);
  assertCheck('Distribution panel schedule renders visual breaker rail & loop cutting table', breakerModules >= 10, { breakerModules });
  await shot('04-breaker-panel-and-heating');

  await evaluate(`document.getElementById('tabBtnAudit').click()`);
  const fixResult = await evaluate(`(() => {
    const beforePts = window.__PLANNER__.state.house.points.length;
    const btn = document.querySelector('[data-autofix]');
    if (btn) btn.click();
    const acc = document.querySelector('[data-acc-id="acc_water_press"]');
    if (acc) acc.click();
    return { beforePts, afterPts: window.__PLANNER__.state.house.points.length, hadFixBtn: !!btn };
  })()`);
  assertCheck('One-click anti-regret auto-fix adds point and recalculates seamlessly',
    !fixResult.hadFixBtn || fixResult.afterPts === fixResult.beforePts + 1, fixResult);
  await shot('05-audit-and-acceptance');

  /* 4. 损耗买料：界面上把电线损耗改成 20%，应买 = 用量 × 1.2，且凑整卷；自加 100 米的例子应买 120 米 */
  await evaluate(`document.getElementById('tabBtnBudget').click()`);
  await evaluate(`(() => { const e = document.querySelector('[data-waste-cls="wire"]'); e.value = '20'; e.dispatchEvent(new Event('change')); })()`);
  await settle(500);
  await evaluate(`(() => { const f = document.getElementById('customItemForm'); f.name.value; f.elements.name.value = '举例水管'; f.elements.unit.value = '米'; f.elements.need.value = '100'; f.elements.waste.value = '20'; f.elements.price.value = '10'; f.requestSubmit(); })()`);
  await settle(500);
  const buy = await evaluate(`(() => {
    const row = t => [...document.querySelectorAll('.buyTable tbody tr')].find(r => r.textContent.includes(t));
    const n = (r, i) => parseFloat(r.children[i].textContent), w = row('火线（红） BV 2.5'), c = row('举例水管');
    return { wireNeed: n(w, 1), wireBuy: n(w, 3), wirePack: w.children[4].textContent, customBuy: n(c, 3), customAmount: c.children[6].textContent };
  })()`);
  assertCheck('Waste allowance: buy = need x 1.2, rounded up to whole rolls; 100 m example becomes 120 m',
    Math.abs(buy.wireBuy - buy.wireNeed * 1.2) < 0.2 && /卷×100米/.test(buy.wirePack) && buy.customBuy === 120 && /1,200/.test(buy.customAmount), buy);
  const priceKept = await evaluate(`(async () => {
    const q = () => document.querySelector('[data-fk="price-PPR-20"]'), before = window.__PLANNER__.state.plan;
    const e = q(); e.value = '99'; e.dispatchEvent(new Event('change')); await new Promise(r => setTimeout(r, 400));
    const tr = q().closest('tr'), ok = q().value === '99' && before === window.__PLANNER__.state.plan;
    const amt = Number(tr.children[6].textContent.replace(/,/g, '')); document.querySelector('[data-budget-view="book"]').click();
    const b = document.querySelector('[data-fk="bought-PPR-20"]'); b.value = '4'; b.dispatchEvent(new Event('change')); await new Promise(r => setTimeout(r, 300));
    const lack = document.querySelector('[data-fk="bought-PPR-20"]').closest('tr').children[4].textContent; 
    return { ok, amt, lack };
  })()`);
  assertCheck('Editable price and bought quantity update amounts without rerouting pipes', priceKept.ok && priceKept.amt >= 99 * 4 && parseFloat(priceKept.lack) > 0, priceKept);
  await shot('06a-bookkeeping');
  await evaluate(`document.querySelector('[data-budget-view="calc"]').click()`);
  await evaluate(`document.getElementById('tabBtnParams').click()`);
  await shot('06b-params');
  await evaluate(`document.getElementById('tabBtnAudit').click()`);

  /* 5. 两套图纸：逐页打开、检查文字不越出图纸，再打印整套 */
  await evaluate(`window.__PLANNER__.openBlueprintModal('work')`);
  const sheets = await evaluate(`(async () => {
    const out = [];
    for (const set of ['work', 'home']) {
      document.querySelector('[data-sheet-set="' + set + '"]').click();
      const ids = [...document.querySelectorAll('[data-sheet-id]')].map(b => b.dataset.sheetId);
      for (const id of ids) {
        document.querySelector('[data-sheet-id="' + id + '"]').click();
        const svg = document.querySelector('#blueprintSvgBody svg'), T = [...svg.querySelectorAll('text')], over = [];
        const B = T.map(t => ({ t, b: t.getBBox(), rot: t.hasAttribute('transform') }));
        B.forEach(o => { if (o.b.x < 8 || o.b.x + o.b.width > 412.5 || o.b.y < 7 || o.b.y + o.b.height > 290) over.push('越界:' + o.t.textContent); });
        for (let i = 0; i < B.length; i++) for (let j = i + 1; j < B.length; j++) {
          if (B[i].rot || B[j].rot) continue; const a = B[i].b, b = B[j].b;
          const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x), h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
          if (w > 0.6 && h > Math.min(a.height, b.height) * 0.45) over.push(B[i].t.textContent + ' × ' + B[j].t.textContent);
        }
        out.push({ set, id, same: svg.dataset.sheet === id, over });
      }
    }
    return out;
  })()`);
  assertCheck('Work set and home set both render every sheet', sheets.filter(s => s.set === 'work').length >= 12 && sheets.filter(s => s.set === 'home').length >= 5 && sheets.every(s => s.same), sheets.map(s => s.id));
  assertCheck('No sheet text overlaps or leaves the page', sheets.every(s => !s.over.length), sheets.filter(s => s.over.length));
  await evaluate(`document.querySelector('[data-sheet-set="work"]').click(); document.querySelector('[data-sheet-id="w-socket"]').click()`);
  await shot('06-blueprint-work');
  await evaluate(`document.querySelector('[data-sheet-set="home"]').click()`);
  await shot('07-blueprint-home');
  for (const set of ['work', 'home']) {
    await evaluate(`(() => { window.print = () => {}; document.querySelector('[data-sheet-set="${set}"]').click(); document.getElementById('btnPrintSheetSet').click(); })()`);
    const pdf = await send('Page.printToPDF', { printBackground: true, preferCSSPageSize: true });
    const buf = Buffer.from(pdf.data, 'base64'), pages = (buf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
    fs.writeFileSync(path.join(out, 'print-' + set + '.pdf'), buf);
    assertCheck('Browser print of ' + set + ' set gives one page per sheet', pages === sheets.filter(s => s.set === set).length, { pages });
  }
  await evaluate(`document.getElementById('blueprintDialog').close()`);

  /* 6. 测试新增自定义房间工作流 + 切换 89㎡ 户型模板 */
  await evaluate(`(() => {
    window.__PLANNER__.loadProjectByKey('apt-89-2b1b');
    window.__PLANNER__.switchCanvasMode('3d');
    window.__PLANNER__.switchRole('homeowner');
  })()`);
  const apt89Segs = await evaluate(`window.__PLANNER__.getPlan()?.segments?.length || 0`);
  assertCheck('Switching to 89m2 2-bed-1-bath template generates complete 3D routes', apt89Segs > 300, { apt89Segs });
  await shot('08-template-89m2-3d');

  /* 6b. 其他户型与工艺的图纸也逐页查文字重叠 */
  const others = await evaluate(`(async () => {
    const P = window.__PLANNER__, out = [];
    for (const key of ['apt-120-3b2b', 'apt-89-2b1b', 'apt-143-4b2b', 'apt-55-1b1b', 'apt-custom']) for (const mode of ['water-ceiling-power-floor', 'all-ceiling', 'all-floor']) {
      P.state.craftMode = mode; P.loadProjectByKey(key);
      P.openBlueprintModal('work');
      for (const set of ['work', 'home']) {
        document.querySelector('[data-sheet-set="' + set + '"]').click();
        for (const id of [...document.querySelectorAll('[data-sheet-id]')].map(b => b.dataset.sheetId)) {
          document.querySelector('[data-sheet-id="' + id + '"]').click();
          const B = [...document.querySelectorAll('#blueprintSvgBody svg text')].filter(t => !t.hasAttribute('transform')).map(t => ({ t: t.textContent, b: t.getBBox() }));
          for (let i = 0; i < B.length; i++) {
            const a = B[i].b; if (a.x < 8 || a.x + a.width > 412.5 || a.y + a.height > 290) out.push([key, mode, id, '越界 ' + B[i].t]);
            for (let j = i + 1; j < B.length; j++) { const b = B[j].b, w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x), h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y); if (w > 0.6 && h > Math.min(a.height, b.height) * 0.45) out.push([key, mode, id, B[i].t + ' × ' + B[j].t]); }
          }
        }
      }
      document.getElementById('blueprintDialog').close();
    }
    P.state.craftMode = 'water-ceiling-power-floor'; P.loadProjectByKey('apt-89-2b1b'); 
    return out;
  })()`);
  assertCheck('All 5 layouts x 3 routing modes: sheet text has no overlap', others.length === 0, others);

  /* 7. 手机工地视口 (390×844) 无横向溢出核验 */
  await send('Emulation.setDeviceMetricsOverride', {
    width: 390, height: 844, deviceScaleFactor: 2, mobile: true,
    screenOrientation: { type: 'portraitPrimary', angle: 0 }
  });
  await evaluate(`window.dispatchEvent(new Event('resize'))`);
  await settle(400);
  const mobileOverflow = await evaluate(`document.documentElement.scrollWidth <= window.innerWidth`);
  assertCheck('Mobile 390x844 job-site layout has zero horizontal overflow', mobileOverflow);
  await shot('09-mobile-jobsite-390x844');

  await evaluate(`document.querySelector('[data-mobile-nav="tabBtnBudget"]').click()`);
  await shot('10-mobile-budget');

  /* 8. 旧版缓存：未改过的旧模板换成新模板；改过的升级后保留 */
  await evaluate(`(() => { const p = JSON.parse(localStorage.getItem('ai_mep_planner_v3_state')); delete p.v; p.projectKey = 'apt-89-2b1b'; p.house.meta.name = '我改过的家'; p.house.rooms[0].name = '改名客厅'; p.house.points.find(q => q.kind === 'panel').height = 1600; p.waterPressureMpa = '0.80'; window.onbeforeunload = null; localStorage.setItem('ai_mep_planner_v3_state', JSON.stringify(p)); })()`);
  await send('Page.reload');
  await sleep(500);
  for (let i = 0; i < 100; i++) { if (await evaluate('!!window.__PLANNER_READY__')) break; await sleep(100); }
  const mig = await evaluate(`(() => { const s = window.__PLANNER__.state; return { name: s.house.rooms[0].name, panel: s.house.points.find(q => q.kind === 'panel').height, mpa: s.waterPressureMpa, pc: s.plan.segments.length }; })()`);
  assertCheck('Old saved data upgrades in place and keeps user edits', mig.name === '改名客厅' && mig.panel === 1800 && mig.mpa === '' && mig.pc > 300, mig);

  /* 9. 分享链接：带上损耗和单价 */
  const share = await evaluate(`(async () => { window.__PLANNER__.state.rules.procurement = { preset: 'tight', waste: { wire: 33 }, items: {}, custom: [] }; return await window.__PLANNER__.generateShareUrl(); })()`);
  await send('Page.navigate', { url: 'about:blank' });
  await send('Page.navigate', { url: share });
  await sleep(500);
  for (let i = 0; i < 100; i++) { if (await evaluate('!!window.__PLANNER_READY__')) break; await sleep(100); }
  assertCheck('Share link carries waste settings', await evaluate(`window.__PLANNER__.state.rules.procurement?.waste?.wire === 33`));

  /* 10. 命令行导出的工程文件（墙长不是 50 的倍数）导入网页，算出来的钱和管段数要一样 */
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mep-web-')), cli = path.join(root, 'skills/home-mep-planner/scripts/mep.mjs');
  const mine = JSON.parse(fs.readFileSync(path.join(root, 'skills/home-mep-planner/assets/example-house.json'), 'utf8'));
  mine.rooms.find(r => r.id === 'BR1').w = 3333; mine.points[0].offset = 433;
  fs.writeFileSync(path.join(tmp, 'h.json'), JSON.stringify(mine));
  const cliOut = JSON.parse(execFileSync(process.execPath, [cli, 'run', path.join(tmp, 'h.json'), '--out', tmp, '--json'], { encoding: 'utf8' }));
  const project = fs.readFileSync(path.join(tmp, '工程文件-可导入网页.json'), 'utf8');
  const web = await evaluate(`(async () => {
    const dt = new DataTransfer(), el = document.getElementById('fileImportJSON'); dt.items.add(new File([${JSON.stringify(project)}], 'h.json')); el.files = dt.files; el.dispatchEvent(new Event('change'));
    await new Promise(r => setTimeout(r, 4000)); const s = window.__PLANNER__.state, p = s.house.points.find(q => q.purpose === '扫地机器人插座');
    return { name: s.house.meta.name, y: p && p.position[1], total: ProductEngine.buildFullBudget(s.house, s.rules, s.plan, FloorplanEngine, { includeLabor: true }).grandTotal };
  })()`);
  fs.rmSync(tmp, { recursive: true, force: true });
  assertCheck('Project file from the command line imports into the web app with identical cost and exact point position', web.y === 2033 && web.total === cliOut.grandTotal, { web, cli: cliOut.grandTotal });
  await shot('11-imported-own-house');

  /* 11. 网页按毫米录入：全部走真实输入框、按钮和鼠标 */
  await send('Emulation.setDeviceMetricsOverride', { width: 1520, height: 960, deviceScaleFactor: 2, mobile: false });
  await evaluate(`(() => { const P = window.__PLANNER__; P.loadProjectByKey('apt-89-2b1b'); P.switchCanvasMode('2d'); document.getElementById('btnEditFloorplan').click(); })()`);
  await settle(300);
  const mm = await evaluate(`(async () => {
    const P = window.__PLANNER__, S = P.state, $ = id => document.getElementById(id), wait = () => new Promise(r => setTimeout(r, 300));
    const B = id => FloorplanEngine.polyBounds(S.house.rooms.find(r => r.id === id).polygon), out = {};
    const pick = async id => { $('quickRoomPicker').value = id; $('quickRoomPicker').dispatchEvent(new Event('change')); await wait(); };
    await pick('LD'); const e0 = B('LD').x1, br = B('BR1').x, by = B('BR1').y, bh = B('BR1').h; void by; void bh;
    $('rmEditW').value = '4.37'; $('btnApplyRoomSize').click(); await wait(); out.metreRejected = B('LD').x1 === e0;
    $('rmEditW').value = '4373'; $('btnApplyRoomSize').click(); await wait();
    out.w = B('LD').w; out.shown = $('rmEditW').value; out.pushed = B('BR1').x - br === B('LD').x1 - e0; out.label = document.querySelector('#canvas2dHost svg').textContent.includes('4373×');
    const pt = S.house.points.find(p => p.roomId === 'BR1' && p.kind === 'ac_socket'); S.selectedPointId = pt.id; P.recompute(true); await wait();
    $('inspLeftMm').value = Number($('inspLeftMm').value) + 13; $('inspHeightMm').value = 2187; const want = Number($('inspLeftMm').value); $('btnApplyPtEdit').click(); await wait();
    out.pt = [want, Number($('inspLeftMm').value), pt.height];
    const lt = S.house.points.find(p => p.roomId === 'BR1' && p.kind === 'light'); S.selectedPointId = lt.id; P.recompute(true); await wait();
    $('inspWestMm').value = 1437; $('inspSouthMm').value = 1651; $('btnApplyPtEdit').click(); await wait();
    out.light = [lt.position[0] - B('BR1').x, lt.position[1] - B('BR1').y];
    S.selectedPointId = null; S.selectedOpening = S.house.openings.find(o => o.roomId === 'BR1' && o.type === 'door' && FloorplanEngine.openingTwin(S.house, o)); const twin = FloorplanEngine.openingTwin(S.house, S.selectedOpening);
    P.recompute(true); await wait(); $('opSpanInp').value = 867; $('opLeftInp').value = Number($('opLeftInp').value) + 7; const wl = $('opLeftInp').value; $('btnApplyOp').click(); await wait();
    out.door = [Number($('opSpanInp').value), $('opLeftInp').value === wl, !!FloorplanEngine.openingTwin(S.house, S.selectedOpening), Math.hypot(twin.end[0] - twin.start[0], twin.end[1] - twin.start[1])];
    S.selectedOpening = null; P.recompute(true); out.sheet = BlueprintSheets.buildSet('work', { house: S.plan.effectiveHouse || S.house, rules: S.rules, plan: S.plan, FloorplanEngine, ProductEngine }).map(x => x.svg).join('').includes('4.373m');
    out.fail = ProductEngine.auditDesign(S.house, S.rules, S.plan).counts.fail;
    return out;
  })()`);
  assertCheck('Room size, point, light, door all take exact millimetres; metres are rejected; neighbours move with the wall',
    mm.metreRejected && mm.w === 4373 && mm.shown === '4373' && mm.pushed && mm.label && mm.pt[0] === mm.pt[1] && mm.pt[2] === 2187 && mm.light.join() === '1437,1651' && mm.door[0] === 867 && mm.door[1] && mm.door[2] && mm.door[3] === 867 && mm.sheet && mm.fail === 0, mm);
  await shot('12-millimetre-input');
  const spot = await evaluate(`(() => { const P = window.__PLANNER__; P.getEditor2D().setTool('select'); const p = P.state.house.points.find(q => q.roomId === 'BR1' && q.kind === 'ac_socket'), b = document.querySelector('[data-point="' + p.id + '"]').getBoundingClientRect(); return { id: p.id, x: b.x + b.width / 2, y: b.y + b.height / 2, pos: p.position.join() }; })()`);
  const drag = async dx => { for (const [type, x, buttons] of [['mousePressed', spot.x, 1], ['mouseMoved', spot.x + dx, 1], ['mouseReleased', spot.x + dx, 0]]) await send('Input.dispatchMouseEvent', { type, x, y: spot.y, button: 'left', buttons, clickCount: 1 }); await settle(400); return evaluate(`window.__PLANNER__.state.house.points.find(q => q.id === '${spot.id}').position.join()`); };
  const jitter = await drag(3), real = await drag(41);
  assertCheck('A 3px hand jitter keeps the measured position; a real drag still moves the point', jitter === spot.pos && real !== spot.pos, { spot, jitter, real });
  const beforeReload = await evaluate(`JSON.stringify(window.__PLANNER__.state.house)`);
  await send('Page.reload'); await sleep(500);
  for (let i = 0; i < 100; i++) { if (await evaluate('!!window.__PLANNER_READY__')) break; await sleep(100); }
  assertCheck('Millimetre values survive a page reload', await evaluate(`JSON.stringify(window.__PLANNER__.state.house)`) === beforeReload);

  const remoteReqs = events.filter(e => e.method === 'Network.requestWillBeSent' && /^https?:/.test(e.params.request.url));
  const pageErrors = events.filter(e => e.method === 'Runtime.exceptionThrown').map(e => e.params.exceptionDetails.exception?.description || e.params.exceptionDetails.text);
  assertCheck('Zero external network requests (100% offline capable)', remoteReqs.length === 0, remoteReqs);
  assertCheck('Zero uncaught JavaScript runtime exceptions', pageErrors.length === 0, pageErrors);
  const threeOnPage = await evaluate(`(() => ({ revision: window.THREE && THREE.REVISION, colorManagement: window.THREE && THREE.ColorManagement.enabled }))()`);
  const threeVersion = fs.readFileSync(path.join(root, 'web/three.version'), 'utf8').trim();
  const threeWarnings = events.filter(e => e.method === 'Runtime.consoleAPICalled' && ['warning', 'error'].includes(e.params.type))
    .map(e => e.params.args.map(a => a.value ?? a.description ?? '').join(' ')).filter(t => /THREE\./.test(t));
  assertCheck('three.js on the page is the version in web/three.version, with legacy colour handling and no three.js warnings',
    'r' + threeOnPage.revision === 'r' + threeVersion.split('.')[1] && threeOnPage.colorManagement === false && threeWarnings.length === 0,
    { threeOnPage, threeVersion, threeWarnings: threeWarnings.slice(0, 5) });

  fs.writeFileSync(path.join(out, 'verification-report.json'), JSON.stringify({
    verifiedAt: new Date().toISOString(),
    passed: checks.filter(c => c.pass).length,
    failed: checks.filter(c => !c.pass).length,
    checks
  }, null, 2));

  if (checks.some(c => !c.pass)) process.exitCode = 1;
} finally {
  if (socket?.readyState === 1) {
    try { await send('Browser.close', {}, null); } catch {}
  }
  socket?.close();
  if (chrome.exitCode === null) {
    chrome.kill('SIGTERM');
    await new Promise(r => chrome.once('exit', r));
  }
}
