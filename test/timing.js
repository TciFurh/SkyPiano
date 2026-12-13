'use strict';
/** 调度精度实测：timeBeginPeriod(1) 生效前后对比 */
const input = require('../src/main/input');
const sleepCell = new Int32Array(new SharedArrayBuffer(4));
const hrtime = process.hrtime.bigint;

function waitUntil(targetNs, marginMs) {
  const remain = Number(targetNs - hrtime()) / 1e6;
  if (remain > marginMs) {
    Atomics.wait(sleepCell, 0, 0, Math.floor(remain - marginMs));
  }
  while (hrtime() < targetNs) {}
}

function measure(label, marginMs, n = 60, gapMs = 20) {
  const errs = [];
  let base = hrtime();
  for (let i = 0; i < n; i++) {
    const target = base + BigInt(Math.round(i * gapMs * 1e6));
    waitUntil(target, marginMs);
    errs.push(Number(hrtime() - target) / 1e6);
  }
  errs.sort((a, b) => a - b);
  const abs = errs.map(Math.abs).sort((a, b) => a - b);
  console.log(
    `  ${label.padEnd(28)} 中位误差=${errs[Math.floor(n / 2)].toFixed(3)}ms  ` +
      `P95绝对值=${abs[Math.floor(n * 0.95)].toFixed(3)}ms  最大=${Math.max(...errs).toFixed(3)}ms`
  );
}

console.log('=== 默认系统定时器（未提精度） ===');
measure('margin 8ms', 8);

console.log('\n=== timeBeginPeriod(1) 生效后 ===');
input.beginHighResTimer();
measure('margin 8ms', 8);
measure('margin 3ms', 3);
measure('margin 0ms (纯自旋)', 0, 20);
input.endHighResTimer();
