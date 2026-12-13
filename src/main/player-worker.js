'use strict';
/**
 * 演奏调度引擎（worker_thread）
 * 时间轴 = 按下事件 + 抬起事件，用 hrtime + Atomics.wait 校准到亚毫秒
 * 按键注入在本线程内完成，不经过 IPC，避免调度抖动
 */
const { workerData, parentPort } = require('worker_threads');
const input = require('./input');
const win32x = require('./win32');

const RANK = { down: 1, up: 0 };
const MIN_HOLD = 8; // 最短按下时长
const MIN_GAP = 6; // 抬起 → 下一次按下之间至少留的空隙
const FOCUS_TIMEOUT_MS = 3000; // 失焦超过 3 秒就停止；期间暂停时间轴

const {
  notes,
  keymap,
  pressMs = 40,
  speed = 1,
  seekMs = 0,
  ctrl: ctrlBuf,
  gameHwnd = 0,
} = workerData;

const ctrl = new Int32Array(ctrlBuf);
const CTRL_RUN = 0;
const CTRL_PAUSE = 1;
const CTRL_STOP = 2;

const sleepCell = new Int32Array(new SharedArrayBuffer(4));
const hrtime = process.hrtime.bigint;

const STOP = Symbol('stop');
const LOST = Symbol('lost');

function waitUntil(targetNs) {
  const remain = Number(targetNs - hrtime()) / 1e6;
  if (remain > 4) {
    // Atomics.wait 在 Windows 上会略微睡过头，留 2ms 余量交给自旋
    Atomics.wait(sleepCell, 0, 0, Math.floor(remain - 2));
  }
  while (hrtime() < targetNs) {
    /* spin 到目标时刻 */
  }
}

/** 构造按下/抬起时间轴 */
function buildTimeline(srcNotes, holdMs) {
  const byKey = new Map();
  for (const n of srcNotes) {
    if (!byKey.has(n.idx)) byKey.set(n.idx, []);
    byKey.get(n.idx).push(n.t);
  }

  const events = [];
  for (const [idx, times] of byKey) {
    times.sort((a, b) => a - b);
    let prevT = -1;
    for (let i = 0; i < times.length; i++) {
      const t = times[i];
      if (t === prevT) continue; // 同刻重复音符去重
      prevT = t;
      const next = times[i + 1];
      let hold = holdMs;
      if (next !== undefined) {
        const gap = next - t;
        // 必须让「抬起」和「下一次按下」之间留下可观测的间隔，
        // 否则游戏按帧轮询时看不到中间状态，表现为漏音
        const maxHold = gap - MIN_GAP;
        if (hold > maxHold) hold = Math.max(MIN_HOLD, maxHold);
      }
      events.push({ t, idx, up: false });
      events.push({ t: t + hold, idx, up: true });
    }
  }

  events.sort((a, b) => a.t - b.t || RANK[a.up ? 'up' : 'down'] - RANK[b.up ? 'up' : 'down']);
  return events;
}

function main() {
  const timeline = buildTimeline(notes, pressMs);

  let i = 0;
  while (i < timeline.length && timeline[i].t < seekMs - 1) i++;

  input.beginHighResTimer();

  const held = new Set();
  const total = timeline.length;
  let baseNs = hrtime();
  const baseT = seekMs;
  let lastReport = 0;
  let lastT = seekMs;

  const hardStop = () => {
    try {
      input.releaseAll([...held].map((idx) => keymap[idx]).filter(Boolean));
    } catch {}
    held.clear();
    input.endHighResTimer();
  };

  const isGameForeground = () => {
    if (!gameHwnd) return true;
    try {
      return Number(win32x.getForegroundHwnd()) === gameHwnd;
    } catch {
      return true;
    }
  };

  try {
    while (i < timeline.length) {
      // —— 控制位 ——
      const mode = Atomics.load(ctrl, 0);
      if (mode === CTRL_STOP) throw STOP;
      if (mode === CTRL_PAUSE) {
        const pauseStart = hrtime();
        while (Atomics.load(ctrl, 0) === CTRL_PAUSE) {
          Atomics.wait(ctrl, 0, CTRL_PAUSE, 50);
        }
        if (Atomics.load(ctrl, 0) === CTRL_STOP) throw STOP;
        baseNs += hrtime() - pauseStart;
      }

      // —— 失焦保护：前台不是光遇就「暂停时间轴」，焦点回来接着弹 ——
      // 关键：失焦期间必须把 baseNs 同步顺延，否则恢复瞬间会把积压的音一次性补发，被游戏吞掉
      if (!isGameForeground()) {
        const lostAt = hrtime();
        try {
          const info = win32x.foregroundInfo();
          parentPort.postMessage({ type: 'focuslost', title: info.title, exe: info.exe });
        } catch {}
        while (!isGameForeground()) {
          if (Atomics.load(ctrl, 0) === CTRL_STOP) throw STOP;
          Atomics.wait(sleepCell, 0, 0, 40);
          if (Number(hrtime() - lostAt) / 1e6 > FOCUS_TIMEOUT_MS) throw LOST;
        }
        baseNs += hrtime() - lostAt;
        parentPort.postMessage({ type: 'refocus' });
      }

      const ev = timeline[i];
      const targetNs = baseNs + BigInt(Math.round(((ev.t - baseT) / speed) * 1e6));
      waitUntil(targetNs);

      // 同刻事件合并成一次 SendInput（和弦必须一次发完）
      const batch = [];
      const batchT = ev.t;
      while (i < timeline.length && timeline[i].t - batchT < 0.6) {
        batch.push(timeline[i]);
        i++;
      }

      const payload = [];
      const hits = [];
      for (const e of batch) {
        const key = keymap[e.idx];
        if (!key) continue;
        if (e.up) {
          if (held.has(e.idx)) {
            payload.push({ key, up: true });
            held.delete(e.idx);
          }
        } else {
          if (held.has(e.idx)) payload.push({ key, up: true }); // 同键重复：先松
          payload.push({ key, up: false });
          held.add(e.idx);
          hits.push(e.idx);
        }
      }

      if (payload.length) {
        let sent = 0;
        try {
          sent = input.inject(payload);
        } catch {}
        if (sent < payload.length) {
          // SendInput 在高负载下可能被截断，补发一次
          try {
            input.inject(payload);
          } catch {}
        }
        if (hits.length) parentPort.postMessage({ type: 'hit', idx: hits });
      }

      lastT = batchT;
      const now = Number(hrtime() / 1000000n);
      if (now - lastReport > 90) {
        lastReport = now;
        parentPort.postMessage({ type: 'progress', t: batchT, index: i, total });
      }
    }

    // 收尾：抬起所有仍按住的键
    if (held.size) {
      input.inject([...held].map((idx) => ({ key: keymap[idx], up: true })).filter((x) => x.key));
    }
    held.clear();
    parentPort.postMessage({ type: 'done', t: lastT });
  } catch (e) {
    if (e === STOP) {
      parentPort.postMessage({ type: 'stopped', t: lastT });
    } else if (e === LOST) {
      parentPort.postMessage({ type: 'lostfocus', t: lastT });
    } else {
      parentPort.postMessage({ type: 'error', message: e && e.message ? e.message : String(e) });
    }
  } finally {
    hardStop();
  }
}

main();
