'use strict';
/** 离线校验：曲谱解析 + SendInput 链路（用无副作用的 F24 验证） */
const path = require('path');
const { parseScore, scanLibrary, pickInstrument } = require('../src/main/parser');
const input = require('../src/main/input');

const SAMPLES = [
  'D:\\Downloads\\SkyAutoMusic\\score\\score\\圣诞快乐劳伦斯先生.json',
  'D:\\Downloads\\SkyAutoMusic\\score\\score\\Army Dreamers.json',
  'D:\\Downloads\\SkyAutoMusic\\score\\score\\AURORA-Runaway_Sky Sheet.json',
  'D:\\Downloads\\SkyAutoMusic\\score\\score\\溯.json',
];

console.log('=== 1. 解析用户提供的 4 个曲谱 ===');
for (const f of SAMPLES) {
  try {
    const s = parseScore(f);
    const dur = (s.duration / 1000).toFixed(1);
    console.log(
      `  ${s.name.padEnd(22)} bpm=${String(s.bpm).padEnd(4)} pitch=${String(s.pitchLevel).padEnd(3)} ` +
        `声部=${s.instruments.join('/')} 音符=${String(s.noteCount).padEnd(6)} 时长=${dur}s 丢弃=${s.dropped}`
    );
    const only = pickInstrument(s, s.instruments[0]);
    console.log(`      单声部(乐器${only.activeInstrument}) 音符=${only.noteCount} 时长=${(only.duration / 1000).toFixed(1)}s`);
  } catch (e) {
    console.log(`  ${path.basename(f)} → 失败: [${e.code || 'ERR'}] ${e.message}`);
  }
}

console.log('\n=== 2. 曲库扫描 ===');
const lib = scanLibrary('D:\\Downloads\\SkyAutoMusic\\score\\score');
console.log(`  文件数 ${lib.length}`);
console.log(`  前 3 个: ${lib.slice(0, 3).map((x) => x.name).join(' | ')}`);

console.log('\n=== 3. 加密谱检测 ===');
for (const n of ['伯虎说.json', '星辰大海(慢).json']) {
  try {
    parseScore('D:\\Downloads\\SkyAutoMusic\\score\\score\\' + n);
    console.log(`  ${n} → 未识别为加密（异常）`);
  } catch (e) {
    console.log(`  ${n} → ${e.code || 'ERR'}: ${e.message}`);
  }
}

console.log('\n=== 4. SendInput 链路（F24，无副作用） ===');
try {
  input.load();
  input.beginHighResTimer();
  const n = input.inject([{ key: 'F24', up: false }]);
  input.inject([{ key: 'F24', up: true }]);
  console.log(`  SendInput 返回 ${n}（期望 1）→ ${n === 1 ? 'OK' : '被拦截'}`);
} catch (e) {
  console.log(`  FFI 失败: ${e.message}`);
} finally {
  input.endHighResTimer();
}

console.log('\n=== 5. 定时精度抽样（Atomics.wait 30 次 10ms） ===');
const sleepCell = new Int32Array(new SharedArrayBuffer(4));
const errs = [];
for (let i = 0; i < 30; i++) {
  const t0 = process.hrtime.bigint();
  const target = t0 + 10_000_000n;
  let remain = Number(target - process.hrtime.bigint()) / 1e6;
  if (remain > 4) Atomics.wait(sleepCell, 0, 0, Math.floor(remain - 3));
  while (process.hrtime.bigint() < target) {}
  errs.push(Number(process.hrtime.bigint() - target) / 1e6);
}
errs.sort((a, b) => a - b);
console.log(
  `  延迟误差 中位=${errs[15].toFixed(3)}ms  最大=${errs[29].toFixed(3)}ms（仅含目标后超时，不含提前）`
);
