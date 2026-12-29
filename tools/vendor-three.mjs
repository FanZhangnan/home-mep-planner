#!/usr/bin/env node
/* 重新生成 web/three.min.js：从 npm 上的官方 three 包里，只打包本项目用到的那些类。
 *
 * three.js 从 r160 起不再提供能用 <script> 直接加载的全局版本，只发 ES 模块。
 * 这个项目要保持「双击 index.html 就能打开」，所以用 esbuild 把官方模块包成一个
 * 挂在 window.THREE 上的普通脚本，并且只保留用到的类，体积比完整版小。
 *
 * 只有升级 three.js 或者代码里新用了某个 THREE 类时才需要跑，平时构建和测试都不依赖它：
 *   node tools/vendor-three.mjs            # 用 web/three.version 里记的版本
 *   node tools/vendor-three.mjs 0.189.0    # 换版本
 *   node tools/vendor-three.mjs --check    # 只核对代码里用到的类是否都在清单里（不联网）
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..'), web = path.join(root, 'web');
const versionFile = path.join(web, 'three.version'), outFile = path.join(web, 'three.min.js');
const sources = ['scene.js', 'construction-scene.js', 'app-production.js', 'editor-2d.js', 'pipe-geometry.js', 'index.template.html'];

/* 代码里写作 THREE.Xxx 或 T.Xxx（construction-scene.js 里把 THREE 记作 T） */
function usedNames() {
  const names = new Set();
  for (const f of sources) {
    const text = fs.readFileSync(path.join(web, f), 'utf8');
    for (const m of text.matchAll(/\b(?:THREE|T)\.([A-Z][A-Za-z0-9_]*)\b/g)) names.add(m[1]);
  }
  return [...names].sort();
}

function vendoredNames() {
  const text = fs.readFileSync(outFile, 'utf8');
  const m = text.match(/^\/\* three\.js [^\n]*\n \* exports: ([^\n]*)\n/);
  return m ? m[1].split(' ') : [];
}

const args = process.argv.slice(2);
{
  const used = usedNames();
  if (args.includes('--check')) {
    const have = new Set(vendoredNames());
    const missing = used.filter(n => !have.has(n));
    console.log(missing.length ? 'web/three.min.js 里缺少：' + missing.join(' ') + '\n请运行 node tools/vendor-three.mjs' : 'web/three.min.js 包含代码用到的全部 ' + used.length + ' 个类');
    process.exit(missing.length ? 1 : 0);
  }
  const version = args.find(a => /^\d+\.\d+\.\d+$/.test(a)) || fs.readFileSync(versionFile, 'utf8').trim();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vendor-three-'));
  try {
    execFileSync('npm', ['install', '--no-audit', '--no-fund', '--silent', 'three@' + version, 'esbuild@0.28.2'], { cwd: tmp, stdio: 'inherit' });
    const pkg = JSON.parse(fs.readFileSync(path.join(tmp, 'node_modules/three/package.json'), 'utf8'));
    const all = await import(path.join(tmp, 'node_modules/three/build/three.module.js'));
    const unknown = used.filter(n => !(n in all));
    if (unknown.length) throw new Error('three ' + pkg.version + ' 里没有这些导出：' + unknown.join(' '));
    const names = [...new Set(['REVISION', ...used])];
    fs.writeFileSync(path.join(tmp, 'entry.js'), 'export { ' + names.join(', ') + " } from 'three';\n");
    execFileSync(path.join(tmp, 'node_modules/.bin/esbuild'), ['entry.js', '--bundle', '--minify', '--format=iife', '--global-name=THREE',
      '--target=es2020', '--legal-comments=none', '--outfile=out.js'], { cwd: tmp, stdio: 'inherit' });
    const banner = '/* three.js ' + pkg.version + '（r' + all.REVISION + '），由 tools/vendor-three.mjs 从官方 npm 包生成，只含本项目用到的类\n' +
      ' * exports: ' + names.join(' ') + '\n' +
      ' * Copyright 2010-' + new Date().getFullYear() + ' Three.js Authors, SPDX-License-Identifier: MIT，许可全文见 web/THREE-LICENSE.txt */\n';
    fs.writeFileSync(outFile, banner + fs.readFileSync(path.join(tmp, 'out.js'), 'utf8'));
    fs.writeFileSync(versionFile, pkg.version + '\n');
    fs.copyFileSync(path.join(tmp, 'node_modules/three/LICENSE'), path.join(web, 'THREE-LICENSE.txt'));
    console.log('已生成 web/three.min.js：three ' + pkg.version + '，' + used.length + ' 个类，' + Math.round(fs.statSync(outFile).size / 1024) + ' KB');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
