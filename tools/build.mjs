#!/usr/bin/env node
/* 把界面和引擎合成一个能双击打开的 index.html，并写一份到 dist/ 供静态托管。
 * 引擎只有一份，在 skills/home-mep-planner/scripts/engine/，网页和 skill 都用它。
 * 用法：node tools/build.mjs [--check]   --check 只核对 index.html 是不是最新，不写文件 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..'), web = path.join(root, 'web');
const engine = path.join(root, 'skills/home-mep-planner/scripts/engine');
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');
const safe = s => s.replace(/<\/script/gi, '<\\/script');
let html = read(web, 'index.template.html');
function put(marker, text) {
  if (html.split(marker).length !== 2) throw new Error('模板里缺少或重复：' + marker);
  html = html.replace(marker, () => text);
}

put('href="favicon.svg"', 'href="data:image/svg+xml;base64,' + Buffer.from(read(web, 'favicon.svg')).toString('base64') + '"');
/* web/three.min.js 由 tools/vendor-three.mjs 从官方 npm 包生成，版本记在 web/three.version */
const three = '/* three.js ' + read(web, 'three.version').trim() + '\n' + read(web, 'THREE-LICENSE.txt').trim() + '\n*/\n' + read(web, 'three.min.js');
put('<script src="three.min.js"></script>', '<script>' + safe(three) + '</script>');
put('<script src="core.js"></script>', '<script>' + safe(read(web, 'pipe-geometry.js')) + '\nvar PlannerCore = { pipeGeometry: createPipeGeometry() };\n</script>');
for (const f of ['construction-scene.js', 'scene.js']) put('<script src="' + f + '"></script>', '<script>' + safe(read(web, f)) + '</script>');

for (const [marker, file] of [['__T1_JSON__', path.join(web, 'data/T1.house.json')], ['__T2_JSON__', path.join(web, 'data/T2.house.json')], ['__T2_DISCUSSION_JSON__', path.join(engine, 'base-120.house.json')]])
  put(marker, safe(JSON.stringify(JSON.parse(read(file)))));
for (const [marker, file] of [
  ['__FLOORPLAN_TEMPLATES_JS__', path.join(engine, 'floorplan-templates.js')], ['__MEP_ROUTER_JS__', path.join(engine, 'mep-router.js')],
  ['__MEP_CALC_JS__', path.join(engine, 'mep-calc.js')], ['__PROCUREMENT_JS__', path.join(engine, 'procurement.js')],
  ['__PRODUCT_ENGINE_JS__', path.join(engine, 'product-engine.js')], ['__EDITOR_2D_JS__', path.join(web, 'editor-2d.js')],
  ['__BLUEPRINT_SHEETS_JS__', path.join(engine, 'blueprint-sheets.js')], ['__APP_PRODUCTION_JS__', path.join(web, 'app-production.js')]
]) put(marker, safe(read(file)));

const target = path.join(root, 'index.html');
if (process.argv.includes('--check')) {
  const same = fs.existsSync(target) && fs.readFileSync(target, 'utf8') === html;
  console.log(same ? 'index.html 是最新的' : 'index.html 过期了，请运行 node tools/build.mjs');
  process.exit(same ? 0 : 1);
}
fs.writeFileSync(target, html);
fs.rmSync(path.join(root, 'dist'), { recursive: true, force: true });
fs.mkdirSync(path.join(root, 'dist'));
fs.writeFileSync(path.join(root, 'dist/index.html'), html);
console.log('已生成 index.html 和 dist/index.html，' + Math.round(Buffer.byteLength(html) / 1024) + ' KB');
