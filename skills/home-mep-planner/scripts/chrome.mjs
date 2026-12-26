/* 找本机的 Chrome / Edge / Chromium，用来把图纸转成 PDF。找不到返回 null。 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export function findChrome() {
  if (process.env.CHROME) {
    if (!fs.existsSync(process.env.CHROME)) throw new Error('CHROME 指向的文件不存在：' + process.env.CHROME);
    return process.env.CHROME;
  }
  const win = ['PROGRAMFILES', 'PROGRAMFILES(X86)', 'LOCALAPPDATA'].map(k => process.env[k]).filter(Boolean);
  const list = {
    darwin: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Chromium.app/Contents/MacOS/Chromium'],
    win32: win.flatMap(d => [path.join(d, 'Google/Chrome/Application/chrome.exe'), path.join(d, 'Microsoft/Edge/Application/msedge.exe')])
  }[process.platform] || [];
  const hit = list.find(p => fs.existsSync(p));
  if (hit || process.platform === 'win32') return hit || null;
  for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge']) {
    try { return execFileSync('which', [name], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { /* 换下一个 */ }
  }
  return null;
}
