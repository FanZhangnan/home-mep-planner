#!/usr/bin/env node
/* 工程回归：全部户型 × 三种走线工艺。任何一条不满足就以非零退出。
 *   几何：无碰撞、全接通、管线不出房屋外墙；硬校核无 fail；
 *   买料：应买 = 用量×(1+损耗)，实买 ≥ 应买；PPR 每段都能锯出；地暖每路落在一整卷里；
 *   图纸：两套图每页能生成，没有 NaN / undefined。 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url), here = path.resolve(import.meta.dirname, '../skills/home-mep-planner/scripts/engine');
const FE = require('../skills/home-mep-planner/scripts/engine/floorplan-templates.js'), PE = require('../skills/home-mep-planner/scripts/engine/product-engine.js'), BS = require('../skills/home-mep-planner/scripts/engine/blueprint-sheets.js'), PC = require('../skills/home-mep-planner/scripts/engine/procurement.js'), MR = require('../skills/home-mep-planner/scripts/engine/mep-router.js');
const houses = FE.buildTemplates(JSON.parse(fs.readFileSync(path.join(here, 'base-120.house.json'), 'utf8')));
let bad = 0, n = 0;
const ok = (name, cond, extra = '') => { n++; if (!cond) { bad++; console.log('FAIL', name, extra); } };

for (const [key, src] of Object.entries(houses)) for (const mode of ['water-ceiling-power-floor', 'all-ceiling', 'all-floor']) {
  const tag = key + ' / ' + mode, house = structuredClone(src), rules = FE.createProductionRules(mode);
  ok(tag + ' 模板点位无需再挪', FE.normalizePoints(house, rules).length === 0);
  const plan = PE.computePlan(null, house, rules, { mode, enableHeating: house.rooms.some(r => r.heating) });
  const c = PE.checkOf(house, rules, plan);
  ok(tag + ' 碰撞', MR.clashes(plan).length === 0, MR.clashes(plan).length);
  ok(tag + ' 校核', c.counts.fail === 0, c.list.filter(x => x.status === 'fail').map(x => x.id + ' ' + x.detail).join('; '));
  ok(tag + ' 地暖弯半径不小于 160mm', !(plan.heatingInfo && (plan.heatingInfo.tightAt || []).length), JSON.stringify(plan.heatingInfo && plan.heatingInfo.tightAt));
  ok(tag + ' 压降不超限', !c.list.some(x => x.id === 'EL_DROP' && x.status !== 'pass'), c.list.find(x => x.id === 'EL_DROP')?.detail);
  ok(tag + ' 墙里线管表面离墙面不小于 15mm', c.list.find(x => x.id === 'EL_DEPTH')?.status === 'pass', c.list.find(x => x.id === 'EL_DEPTH')?.detail);
  if (mode === 'all-ceiling') ok(tag + ' 全走顶时地面没有水电管', plan.segments.every(s => s.surface !== 'floor' || s.system === 'heating'));
  ok(tag + ' 管线都在地面厚度以内', plan.segments.every(s => Math.min(s.from[2], s.to[2]) >= -plan.levels.floorBuildUpMm), Math.min(...plan.segments.map(s => Math.min(s.from[2], s.to[2]))));
  const linked = new Set(plan.circuits.flatMap(q => (q.legs || []).flatMap(l => [l.from, l.to])));
  ok(tag + ' 电气点位都在回路里', house.points.filter(p => /socket|switch|light|weak_outlet/.test(p.kind)).every(p => linked.has(p.id)));
  const xs = house.walls.flatMap(w => [w.from[0], w.to[0]]), ys = house.walls.flatMap(w => [w.from[1], w.to[1]]);
  ok(tag + ' 管线不出外墙', plan.segments.every(s => [s.from, s.to].every(p => p[0] >= Math.min(...xs) - 100 && p[0] <= Math.max(...xs) + 100 && p[1] >= Math.min(...ys) - 100 && p[1] <= Math.max(...ys) + 100)));

  for (const preset of ['safe', 'normal', 'tight']) {
    const r2 = structuredClone(rules); r2.procurement = { preset, waste: {}, items: {}, custom: [] };
    const b = PE.buildFullBudget(house, r2, Object.assign(plan, { effectiveRules: r2 }), FE, { includeLabor: true });
    for (const r of b.procurement.rows) {
      const want = r.need * (1 + r.wastePct / 100);
      ok(`${tag} ${preset} ${r.key} 应买`, r.shouldBuy >= want - 0.011, `${r.shouldBuy} < ${want}`);
      ok(`${tag} ${preset} ${r.key} 实买`, r.buy >= r.shouldBuy - 0.011, `${r.buy} < ${r.shouldBuy}`);
      ok(`${tag} ${preset} ${r.key} 金额`, Math.abs(r.amount - r.buy * r.price) < 0.02 && r.price > 0);
      if (/^PPR/.test(r.key)) ok(`${tag} ${preset} ${r.key} 套裁`, r.cuts.length <= r.packs && r.cuts.every(x => x.reduce((s, v) => s + v, 0) <= r.packSize * 1000 + 0.5));
      if (/^PE-RT/.test(r.key)) ok(`${tag} ${preset} 地暖整卷`, r.cuts.flatMap(x => x.loops).length === plan.heatingLoops.length && r.cuts.every(x => x.leftM >= 0));
    }
    const sum = b.procurement.rows.reduce((s, r) => s + r.amount, 0);
    ok(`${tag} ${preset} 合计`, Math.abs(sum - b.grandTotal) < 0.5, sum + ' vs ' + b.grandTotal);
  }
  const ctx = { house: plan.effectiveHouse || house, rules, plan, FloorplanEngine: FE, ProductEngine: PE };
  const set = [...BS.buildSet('work', ctx), ...BS.buildSet('home', ctx)];
  ok(tag + ' 图纸内容', set.every(s => !/NaN|undefined|Infinity|\[object/.test(s.svg)), set.filter(s => /NaN|undefined|Infinity|\[object/.test(s.svg)).map(s => s.meta.id + ':' + (/.{30}(NaN|undefined|Infinity|\[object).{20}/.exec(s.svg) || [])[0]).join(','));
  console.log(tag.padEnd(44), '段', plan.segments.length, '图', set.length, 'warn', c.counts.warn, 'todo', c.counts.todo);
}
/* 用户举的例子：图上 100 米，损耗 20%，应买 120 米 */
{
  const plan = { segments: [], circuits: [], fittings: [], heatingLoops: [] }, r = PC.build(plan, { procurement: { custom: [{ name: '例', unit: '米', need: 100, waste: 20, pack: 1, price: 1 }] } }, {}).rows[0];
  ok('100 米加 20% 应买 120 米', r.shouldBuy === 120 && r.buy === 120, JSON.stringify(r));
}
console.log(`${n - bad}/${n} 通过`);
process.exit(bad ? 1 : 0);
