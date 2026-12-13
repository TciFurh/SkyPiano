'use strict';
/** 端到端注入验证：把 15 个键打进当前前台窗口 */
const input = require('../src/main/input');

const keys = ['y', 'u', 'i', 'o', 'p', 'h', 'j', 'k', 'l', ';', 'n', 'm', ',', '.', '/'];

input.beginHighResTimer();
const t0 = process.hrtime.bigint();
let sent = 0;
for (const k of keys) {
  sent += input.tap(k, 35);
}
const ms = Number(process.hrtime.bigint() - t0) / 1e6;
input.endHighResTimer();
console.log(`已发送 ${keys.length} 键，耗时 ${ms.toFixed(0)}ms`);
