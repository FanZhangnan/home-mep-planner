#!/usr/bin/env node
/* 家装水电地暖命令行。不装依赖，Node 20.11 以上直接跑。 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { loadHouse, HouseError, MODES } from './house-input.mjs';
import { findChrome } from './chrome.mjs';

const require = createRequire(import.meta.url), here = import.meta.dirname;
const FE = require('./engine/floorplan-templates.js'), PE = require('./engine/product-engine.js'), BS = require('./engine/blueprint-sheets.js');
const HELP = `用法：
  node mep.mjs templates                          列出内置户型
  node mep.mjs init <文件.json> [--template 户型]  新建户型文件。不写 --template 给一份简写样例
  node mep.mjs check <文件.json>                   只查户型和国标，不出图
  node mep.mjs run <文件.json|内置户型>             出图纸、采购清单、点位表、核对报告
  node mep.mjs compare <文件.json|内置户型>         三种走线方式比厚度和价钱

选项：
  --craft <方式>   ${Object.keys(MODES).join(' | ')}
  --out <目录>     输出目录，默认 ./输出/<户型名>
  --png            图纸另存一份图片
  --draft          有不符合项也出图，每页标“草稿”
  --json           结果用 JSON 打印，方便程序读

退出码：0 完成；1 文件或环境有问题；2 有不符合国标或装不下的项，没有出正式图`;

const argv = process.argv.slice(2), flags = {}, pos = [];
const VALUE = ['craft', 'out', 'template'], BOOL = ['png', 'draft', 'json', 'help', 'force'];
function fail(msg) { console.error(msg); process.exit(1); }
for (let i = 0; i < argv.length; i++) {
  if (!argv[i].startsWith('--')) { pos.push(argv[i]); continue; }
  const k = argv[i].slice(2);
  if (VALUE.includes(k)) { if (argv[i + 1] == null || argv[i + 1].startsWith('--')) fail('--' + k + ' 后面要写值'); flags[k] = argv[++i]; }
  else if (BOOL.includes(k)) flags[k] = true;
  else fail('不认识的选项 --' + k + '\n\n' + HELP);
}
const [cmd, target] = pos;
const say = s => { if (!flags.json) console.log(s); };
const templates = () => FE.buildTemplates(JSON.parse(fs.readFileSync(path.join(here, 'engine/base-120.house.json'), 'utf8')));

function open(name) {
  if (!name) fail('要写户型文件或内置户型的名字\n\n' + HELP);
  if (!fs.existsSync(name)) {
    const t = templates()[name];
    if (!t) fail('找不到文件，也不是内置户型：' + name + '\n内置户型：' + Object.keys(templates()).join('、'));
    return loadHouse({ house: t }, { mode: flags.craft });
  }
  let data;
  try { data = JSON.parse(fs.readFileSync(name, 'utf8').replace(/^\ufeff/, '')); } catch (e) { fail(name + ' 不是合法的 JSON：' + e.message); }
  return loadHouse(data, { mode: flags.craft });
}
function compute(input) {
  const plan = PE.computePlan(null, input.house, input.rules, { mode: input.mode, enableHeating: input.enableHeating });
  const house = plan.effectiveHouse || input.house;
  return { plan, house, check: PE.checkOf(input.house, input.rules, plan), audit: PE.auditDesign(input.house, input.rules, plan), budget: PE.buildFullBudget(input.house, input.rules, plan, FE, { includeLabor: true }) };
}
const by = (c, s) => c.list.filter(x => x.status === s);
const money = v => '¥' + Math.round(v).toLocaleString('en-US');

function summary(input, r) {
  const c = r.check;
  return {
    name: input.house.meta.name, craft: input.mode, floorHeating: input.enableHeating, rooms: input.house.rooms.length, points: input.house.points.length, circuits: Object.keys(c.electrical.circuits).length, heatingLoops: r.plan.heatingLoops.length,
    counts: c.counts, fail: by(c, 'fail').map(x => ({ id: x.id, title: x.title, detail: x.detail, ref: x.ref, url: x.url })), warn: by(c, 'warn').map(x => ({ id: x.id, title: x.title, detail: x.detail, ref: x.ref, url: x.url })), todo: by(c, 'todo').map(x => ({ id: x.id, title: x.title, detail: x.detail, ref: x.ref, url: x.url })),
    missing: r.audit.missingAlerts.map(x => ({ room: x.roomName, title: x.title, reason: x.reason })), notices: input.notices,
    materialTotal: r.budget.materialTotal, laborTotal: r.budget.laborTotal, grandTotal: r.budget.grandTotal, floorBuildUpMm: r.plan.levels.floorBuildUpMm, waterCeilingDropMm: r.plan.levels.waterCeilingDropMm
  };
}
function printSummary(s) {
  say(s.name + ' · ' + MODES[s.craft] + (s.floorHeating ? ' · 有地暖' : ' · 无地暖'));
  say(`${s.rooms} 个房间，${s.points} 个点位，${s.circuits} 个电路` + (s.heatingLoops ? `，${s.heatingLoops} 路地暖` : ''));
  say(`国标核对：通过 ${s.counts.pass}，注意 ${s.counts.warn}，不符合 ${s.counts.fail}，待实测 ${s.counts.todo}`);
  for (const [k, t] of [['fail', '不符合'], ['warn', '注意']]) s[k].forEach(x => say(`  [${t}] ${x.title}：${x.detail}`));
  s.missing.forEach(x => say('  [可能漏了] ' + x.title));
  if (s.notices.length) { say('程序替你做的假设和改动，请核对：'); s.notices.forEach(n => say('  - ' + n)); }
  say(`材料约 ${money(s.materialTotal)}，含人工约 ${money(s.grandTotal)}（没改过的单价是示例参考价）`);
}

const csv = rows => '\ufeff' + rows.map(r => r.map(v => { let s = v == null ? '' : String(v); if (/^[=+@\-\t\r]/.test(s) && typeof v !== 'number') s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; }).join(',')).join('\r\n') + '\r\n';
function buyCsv(b) {
  const rows = [['编号', '分类', '名称', '规格', '单位', '图上用量', '损耗%', '加损耗后应买', '实际买', '怎么买', '余料', '参考单价', '金额', '说明']];
  b.procurement.groups.forEach(g => g.items.forEach(i => rows.push([i.key, g.title, i.name, i.spec, i.unit, i.need, i.wastePct, i.shouldBuy, i.buy, i.packText, i.left, i.price, i.amount, i.note])));
  return csv(rows.concat([[], ['', '', '材料合计', '', '', '', '', '', '', '', '', '', b.materialTotal], ['', '', '含人工', '', '', '', '', '', '', '', '', '', b.grandTotal]]));
}
function pointCsv(input, plan) {
  const rows = [['图上编号', '房间', '点位', '哪面墙（面向墙站）', '墙长', '距左墙角', '距右墙角', '离地高度', '回路', '底盒', '做法']];
  PE.buildPositioningSchedule(input.house, input.rules, plan).rooms.forEach(r => r.rows.forEach(p => rows.push([p.code, r.roomName, p.kindName, p.wallName, p.wallLengthMm, p.leftDistMm, p.rightDistMm, p.heightText, p.circuitCode, p.boxSpec, p.note])));
  return csv(rows);
}
function report(input, r, s, files) {
  const link = x => x.ref ? `（${x.url ? `[${x.ref}](${x.url})` : x.ref}）` : '', out = ['# ' + s.name + ' · 核对报告', '', '> 这是设计方案，不是经审查的施工图。施工前要现场复尺，由持证电工、水暖工和设计人员复核。', '', `走线方式：${MODES[s.craft]}。${s.floorHeating ? '有地暖。' : '无地暖。'}材料约 ${money(s.materialTotal)}，含人工约 ${money(s.grandTotal)}，没改过的单价是示例参考价。`, ''];
  if (s.counts.fail) out.push(`**有 ${s.counts.fail} 项不符合，不能照此施工。**`, '');
  for (const [k, t] of [['fail', '不符合，必须改'], ['warn', '注意'], ['todo', '现场实测后才能确认']]) if (s[k].length) out.push('## ' + t, '', ...s[k].map(x => `- ${x.title}：${x.detail}${link(x)}`), '');
  if (s.missing.length) out.push('## 可能漏了', '', ...s.missing.map(x => `- ${x.title}。${x.reason}`), '');
  if (s.notices.length) out.push('## 程序替你做的假设和改动', '', ...s.notices.map(x => '- ' + x), '');
  out.push('## 算下来符合', '', ...by(r.check, 'pass').map(x => `- ${x.title}：${x.detail}${link(x)}`), '', '## 文件', '', ...files.map(f => '- ' + f), '');
  return out.join('\n');
}

const PAGE = '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>@page{size:420mm 297mm;margin:0}*{margin:0}svg{display:block;width:420mm;height:296.9mm;break-after:page}svg:last-child{break-after:auto}</style>';
function drawings(input, r, out, name, draft) {
  const chrome = findChrome(), files = [], tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mep-'));
  const run = a => execFileSync(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', ...(process.platform === 'linux' ? ['--no-sandbox'] : []), '--user-data-dir=' + path.join(tmp, 'prof'), ...a], { stdio: 'ignore', timeout: 120000 });
  try {
    for (const [set, title] of [['work', '施工图-给工人'], ['home', '住户图-给业主']]) {
      const sheets = BS.buildSet(set, { house: r.house, rules: input.rules, plan: r.plan, FloorplanEngine: FE, ProductEngine: PE });
      const base = (draft ? '草稿-' : '') + title + '-' + name, html = path.join(chrome ? tmp : out, base + '.html');
      fs.writeFileSync(html, PAGE + sheets.map(s => s.svg).join('') + '</html>');
      if (!chrome) { files.push(base + '.html'); continue; }
      const pdf = path.join(out, base + '.pdf'); fs.rmSync(pdf, { force: true });
      run(['--no-pdf-header-footer', '--print-to-pdf=' + pdf, pathToFileURL(html).href]);
      if (!fs.existsSync(pdf)) throw new Error('Chrome 没有生成 PDF：' + pdf);
      files.push(base + '.pdf');
      if (flags.png) for (const s of sheets) {
        const f = path.join(tmp, s.meta.id + '.html'), png = `图片/${s.meta.code}-${s.meta.title.replace(/[\\/:*?"<>|\s]/g, '')}.png`;
        fs.mkdirSync(path.join(out, '图片'), { recursive: true });
        fs.writeFileSync(f, '<!doctype html><meta charset="utf-8"><style>*{margin:0}svg{width:1680px;height:1188px;display:block}</style>' + s.svg);
        run(['--screenshot=' + path.join(out, png), '--window-size=1680,1188', pathToFileURL(f).href]); files.push(png);
      }
    }
  } finally { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
  if (!chrome) input.notices.push('没找到 Chrome 或 Edge，图纸存成了网页。用浏览器打开后打印，纸张选 A3 横向、边距选无');
  return files;
}

try {
  if (flags.help || !cmd) console.log(HELP);
  else if (cmd === 'templates') { const T = templates(); if (flags.json) console.log(JSON.stringify(Object.fromEntries(Object.entries(T).map(([k, h]) => [k, h.meta.name])))); else Object.entries(T).forEach(([k, h]) => console.log(k.padEnd(16) + h.meta.name)); }
  else if (cmd === 'init') {
    if (!target) fail('要写新文件的名字，例如 node mep.mjs init 我家.json');
    if (fs.existsSync(target) && !flags.force) fail(target + ' 已经存在。换个名字，或加 --force 覆盖');
    let body;
    if (flags.template) { const T = templates()[flags.template]; if (!T) fail('没有这个内置户型：' + flags.template); body = JSON.stringify({ version: '3.1.0', craftMode: flags.craft || 'water-ceiling-power-floor', house: T }, null, 2); }
    else body = fs.readFileSync(path.join(here, '../assets/example-house.json'), 'utf8');
    fs.writeFileSync(target, body); console.log('已生成 ' + target + '。改完后运行：node mep.mjs check ' + target);
  }
  else if (cmd === 'check') { const input = open(target), s = summary(input, compute(input)); if (flags.json) console.log(JSON.stringify(s, null, 2)); else printSummary(s); process.exitCode = s.counts.fail ? 2 : 0; }
  else if (cmd === 'compare') {
    const input = open(target), rows = PE.compareCraftSchemes(null, FE, input.house, input.rules, input.enableHeating);
    if (flags.json) console.log(JSON.stringify(rows, null, 2));
    else rows.forEach(x => console.log(`${x.title}（--craft ${x.mode}）：地面约 ${x.floorMm}mm，水管吊顶内 ${x.ceilMm || 0}mm，材料 ${money(x.materialTotal)}，含人工 ${money(x.grandTotal)}。${x.pros}`));
  }
  else if (cmd === 'run') {
    const input = open(target), r = compute(input), bad = r.check.counts.fail > 0;
    if (bad && !flags.draft) {
      const s = summary(input, r); if (flags.json) console.log(JSON.stringify({ ...s, files: [] }, null, 2)); else { printSummary(s); console.error('\n有不符合项，没有出图。改好再运行；只想先看看，加 --draft'); }
      process.exitCode = 2;
    } else {
      const name = input.house.meta.name.replace(/[\\/:*?"<>|\s]+/g, '-').slice(0, 60), out = path.resolve(flags.out || path.join('输出', name));
      fs.mkdirSync(out, { recursive: true });
      const files = drawings(input, r, out, name, bad), save = (f, t) => { fs.writeFileSync(path.join(out, f), t); files.push(f); };
      save('采购清单.csv', buyCsv(r.budget)); save('点位尺寸.csv', pointCsv(input, r.plan));
      save('工程文件-可导入网页.json', JSON.stringify({ version: '3.1.0', exportedAt: new Date().toISOString(), house: input.house, rules: input.rules, craftMode: input.mode, enableHeating: input.enableHeating }, null, 2));
      const s = summary(input, r); save('核对报告.md', report(input, r, s, files.concat('核对报告.md')));
      if (flags.json) console.log(JSON.stringify({ ...s, out, files }, null, 2)); else { printSummary(s); say('\n已存到 ' + out); files.forEach(f => say('  ' + f)); }
    }
  }
  else fail('不认识的命令 ' + cmd + '\n\n' + HELP);
} catch (e) {
  if (e instanceof HouseError && flags.json) { console.log(JSON.stringify({ error: 'invalid-house', problems: e.problems }, null, 2)); process.exit(1); }
  fail(e instanceof HouseError || /^CHROME /.test(e.message) ? e.message : '出错了：' + (e.stack || e.message));
}
