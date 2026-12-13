'use strict';
/**
 * Win32 按键注入（SendInput + 扫描码）
 * 手工构造 INPUT 结构，x64 下每条 40 字节，避开 FFI 结构体对齐坑
 */
const koffi = require('koffi');
const { scancodeOf } = require('./scancode');

const INPUT_KEYBOARD = 1;
const KEYEVENTF_KEYUP = 0x0002;
const KEYEVENTF_SCANCODE = 0x0008;
const INPUT_SIZE = 40;

let user32 = null;
let winmm = null;
let _SendInput = null;
let _timeBeginPeriod = null;
let _timeEndPeriod = null;
let _periodSet = false;
let loaded = false;

function load() {
  if (loaded) return;
  user32 = koffi.load('user32.dll');
  winmm = koffi.load('winmm.dll');
  _SendInput = user32.func('uint32 __stdcall SendInput(uint32 cInputs, void *pInputs, int cbSize)');
  _timeBeginPeriod = winmm.func('uint32 __stdcall timeBeginPeriod(uint32 uPeriod)');
  _timeEndPeriod = winmm.func('uint32 __stdcall timeEndPeriod(uint32 uPeriod)');
  loaded = true;
}

function beginHighResTimer() {
  load();
  if (_periodSet) return;
  const rc = _timeBeginPeriod(1);
  _periodSet = rc === 0;
}

function endHighResTimer() {
  if (!_periodSet) return;
  try {
    _timeEndPeriod(1);
  } catch {}
  _periodSet = false;
}

function writeInput(buf, off, scan, isUp) {
  buf.writeUInt32LE(INPUT_KEYBOARD, off);
  buf.writeUInt16LE(0, off + 8);
  buf.writeUInt16LE(scan, off + 10);
  buf.writeUInt32LE(KEYEVENTF_SCANCODE | (isUp ? KEYEVENTF_KEYUP : 0), off + 12);
  buf.writeUInt32LE(0, off + 16);
  buf.writeBigUInt64LE(0n, off + 24);
}

/**
 * 批量注入
 * @param {Array<{key:string, up:boolean}>} items
 * @returns {number} 实际注入条数
 */
function inject(items) {
  load();
  if (!items || items.length === 0) return 0;
  const buf = Buffer.allocUnsafe(INPUT_SIZE * items.length);
  buf.fill(0);
  let n = 0;
  for (const it of items) {
    const scan = scancodeOf(it.key);
    if (!scan) continue;
    writeInput(buf, n * INPUT_SIZE, scan, !!it.up);
    n++;
  }
  if (n === 0) return 0;
  const sent = _SendInput(n, buf, INPUT_SIZE);
  return sent;
}

/** 单个键：按下 + 抬起 */
function tap(key, holdMs = 20) {
  inject([{ key, up: false }]);
  const until = process.hrtime.bigint() + BigInt(Math.round(holdMs * 1e6));
  while (process.hrtime.bigint() < until) {
    /* spin */
  }
  inject([{ key, up: true }]);
}

/** 释放所有可能被卡住的键 */
function releaseAll(keys) {
  const items = keys.map((k) => ({ key: k, up: true }));
  return inject(items);
}

module.exports = {
  load,
  inject,
  tap,
  releaseAll,
  beginHighResTimer,
  endHighResTimer,
  INPUT_SIZE,
};
