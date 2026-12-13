'use strict';
const w = require('../src/main/win32');

const game = w.findGameWindow();
console.log('### 找到的光遇窗口');
console.log(game ? JSON.stringify({ hwnd: String(game.hwnd), title: game.title, exe: game.exe, pid: game.pid }, null, 2) : '(未找到)');

console.log('\n### 当前前台');
console.log(JSON.stringify(w.foregroundInfo(), (k, v) => (typeof v === 'bigint' ? String(v) : v), 2));

if (process.argv.includes('--all')) {
  console.log('\n### 所有可见窗口');
  for (const x of w.listWindows()) {
    console.log(`${String(x.exe).padEnd(24)} ${x.title}`);
  }
}

if (game && process.argv.includes('--focus')) {
  const ok = w.focusWindow(game.hwnd);
  console.log('\n置顶结果:', ok, JSON.stringify(w.foregroundInfo(), (k, v) => (typeof v === 'bigint' ? String(v) : v)));
}
