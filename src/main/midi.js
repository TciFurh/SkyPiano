'use strict';
/**
 * 标准 MIDI 文件（SMF）读写 —— 曲谱编辑器「导入 / 导出 MIDI」用
 * 光遇 15 键对应 C 大调两个八度：C4(60) D4 E4 F4 G4 A4 B4 C5 D5 E5 F5 G5 A5 B5 C6(84)
 * 本模块不依赖任何第三方库，纯 Node 可测。
 */

// 光遇 15 键相对 C4 的半音偏移（与 renderer/synth.js 的 SYNTH_SCALE 一致）
const SKY_SEMITONES = [0, 2, 4, 5, 7, 9, 11, 12, 14, 16, 17, 19, 21, 23, 24];
const SKY_MIDI = SKY_SEMITONES.map((s) => 60 + s);
const DIVISION = 480;

/* ───────── 写：VLQ ───────── */
function vlq(n) {
  n = Math.max(0, Math.round(n));
  const out = [n & 0x7f];
  n >>= 7;
  while (n > 0) {
    out.unshift((n & 0x7f) | 0x80);
    n >>= 7;
  }
  return out;
}

function u32(n) {
  return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
}
function u16(n) {
  return [(n >>> 8) & 0xff, n & 0xff];
}

function trackChunk(bytes) {
  return Buffer.concat([Buffer.from('MTrk', 'ascii'), Buffer.from(u32(bytes.length)), Buffer.from(bytes)]);
}

/**
 * 生成单轨（format 0）MIDI：兼容性最好
 * @param {{t:number, idx:number}[]} notes 时间毫秒 + 0..14 键位
 * @param {number} bpm
 * @returns {Buffer}
 */
function buildMidi(notes, bpm) {
  const safeBpm = Math.max(30, Math.min(300, Number(bpm) || 120));
  const usPerQuarter = Math.round(60000000 / safeBpm);
  const tickOf = (ms) => Math.round((ms * DIVISION * safeBpm) / 60000);
  const holdTicks = Math.max(24, Math.round((160 * DIVISION * safeBpm) / 60000)); // 每个音约 160ms

  const list = (notes || [])
    .filter((n) => n && Number.isFinite(n.t) && Number.isInteger(n.idx) && n.idx >= 0 && n.idx < SKY_MIDI.length && n.t >= 0)
    .map((n) => ({ tick: tickOf(n.t), midi: SKY_MIDI[n.idx], idx: n.idx }))
    .sort((a, b) => a.tick - b.tick || a.idx - b.idx);

  const events = []; // { tick, order, data: [..] }
  // 同键下一个音太近时把前一个音的抬起提前，避免叠音
  const nextSame = new Map();
  for (let i = list.length - 1; i >= 0; i--) {
    const n = list[i];
    const nextTick = nextSame.get(n.idx);
    let dur = holdTicks;
    if (nextTick !== undefined && nextTick - n.tick - 1 < dur) dur = Math.max(6, nextTick - n.tick - 1);
    nextSame.set(n.idx, n.tick);
    events.push({ tick: n.tick, order: 1, data: [0x90, n.midi, 100] });
    events.push({ tick: n.tick + dur, order: 0, data: [0x80, n.midi, 0] });
  }
  events.sort((a, b) => a.tick - b.tick || a.order - b.order);

  const trk = [];
  // 速度
  trk.push(0, 0xff, 0x51, 0x03, (usPerQuarter >> 16) & 0xff, (usPerQuarter >> 8) & 0xff, usPerQuarter & 0xff);
  // 拍号 4/4
  trk.push(0, 0xff, 0x58, 0x04, 4, 2, 24, 8);
  let last = 0;
  for (const e of events) {
    trk.push(...vlq(e.tick - last), ...e.data);
    last = e.tick;
  }
  trk.push(0, 0xff, 0x2f, 0x00);

  const header = Buffer.concat([
    Buffer.from('MThd', 'ascii'),
    Buffer.from(u32(6)),
    Buffer.from(u16(0)),
    Buffer.from(u16(1)),
    Buffer.from(u16(DIVISION)),
  ]);
  return Buffer.concat([header, trackChunk(trk)]);
}

/* ───────── 读 ───────── */
function readVLQ(buf, pos) {
  let v = 0;
  for (let i = 0; i < 4; i++) {
    if (pos.p >= buf.length) throw new Error('MIDI 数据截断');
    const b = buf[pos.p++];
    v = (v << 7) | (b & 0x7f);
    if (!(b & 0x80)) return v;
  }
  return v;
}

/**
 * 解析 MIDI（支持 format 0/1，多轨合并，提取速度与音符）
 * @param {Buffer|Uint8Array} input
 */
function parseMidi(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (buf.length < 14 || buf.toString('ascii', 0, 4) !== 'MThd') throw new Error('不是有效的 MIDI 文件');
  const format = buf.readUInt16BE(8);
  const ntrks = buf.readUInt16BE(10);
  const division = buf.readUInt16BE(12);
  if (division & 0x8000) throw new Error('不支持 SMPTE 时基的 MIDI');

  let p = 14;
  const tempos = []; // { tick, us }
  const raw = []; // { tick, midi, vel, on:true/false, ch }
  let maxTick = 0;

  for (let tr = 0; tr < ntrks && p + 8 <= buf.length; tr++) {
    const id = buf.toString('ascii', p, p + 4);
    const len = buf.readUInt32BE(p + 4);
    let q = p + 8;
    const end = Math.min(buf.length, q + len);
    p = q + len;
    if (id !== 'MTrk') continue;

    let tick = 0;
    let running = 0;
    const pos = { p: q };
    while (pos.p < end) {
      tick += readVLQ(buf, pos);
      if (pos.p >= end) break;
      let status = buf[pos.p];
      if (status < 0x80) {
        status = running; // running status：沿用上一个状态字节
      } else {
        pos.p++;
        if (status < 0xf0) running = status;
      }
      if (status === 0xff) {
        const type = buf[pos.p++];
        const size = readVLQ(buf, pos);
        if (type === 0x51 && size === 3 && pos.p + 3 <= end) {
          const us = (buf[pos.p] << 16) | (buf[pos.p + 1] << 8) | buf[pos.p + 2];
          if (us > 0) tempos.push({ tick, us });
        }
        pos.p += size;
      } else if (status === 0xf0 || status === 0xf7) {
        const size = readVLQ(buf, pos);
        pos.p += size;
      } else if (status >= 0xf0) {
        // 系统实时/公共消息，无数据字节
      } else {
        const kind = status & 0xf0;
        const ch = status & 0x0f;
        const need = kind === 0xc0 || kind === 0xd0 ? 1 : 2;
        if (pos.p + need > end) break;
        const d1 = buf[pos.p];
        const d2 = need > 1 ? buf[pos.p + 1] : 0;
        pos.p += need;
        if (kind === 0x90 && d2 > 0) raw.push({ tick, midi: d1, vel: d2, on: true, ch });
        else if (kind === 0x80 || (kind === 0x90 && d2 === 0)) raw.push({ tick, midi: d1, vel: 0, on: false, ch });
      }
      if (tick > maxTick) maxTick = tick;
    }
  }

  // 速度表 → tick 转毫秒
  tempos.sort((a, b) => a.tick - b.tick);
  if (!tempos.length || tempos[0].tick > 0) tempos.unshift({ tick: 0, us: 500000 });
  // 去重同 tick，保留最后一个
  const segs = [];
  for (const t of tempos) {
    if (segs.length && segs[segs.length - 1].tick === t.tick) segs[segs.length - 1] = t;
    else segs.push(t);
  }
  function tickToMs(target) {
    let ms = 0;
    let prevTick = 0;
    let us = segs[0].us;
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      if (s.tick >= target) break;
      if (s.tick > prevTick) ms += ((s.tick - prevTick) * us) / 1000 / division;
      prevTick = s.tick;
      us = s.us;
    }
    if (target > prevTick) ms += ((target - prevTick) * us) / 1000 / division;
    return ms;
  }

  // 配对 note on/off（跳过打击乐通道 9）
  const open = new Map(); // key: ch|midi → tick 队列
  const notes = [];
  raw.sort((a, b) => a.tick - b.tick || (a.on ? 1 : 0) - (b.on ? 1 : 0));
  for (const ev of raw) {
    if (ev.ch === 9) continue;
    const key = ev.ch + '|' + ev.midi;
    if (ev.on) {
      if (!open.has(key)) open.set(key, []);
      open.get(key).push(ev.tick);
    } else {
      const q = open.get(key);
      if (!q || !q.length) continue;
      const s = q.shift();
      if (ev.tick <= s) continue;
      notes.push({ t: tickToMs(s), dur: tickToMs(ev.tick) - tickToMs(s), midi: ev.midi, vel: ev.vel || 80 });
    }
  }
  // 没收尾的音符补一个默认时值
  for (const [key, q] of open) {
    for (const s of q) notes.push({ t: tickToMs(s), dur: 160, midi: Number(key.split('|')[1]), vel: 80 });
  }
  notes.sort((a, b) => a.t - b.t || a.midi - b.midi);

  const bpm = Math.max(30, Math.min(300, Math.round(60000000 / segs[0].us) || 120));
  let duration = 0;
  for (const n of notes) if (n.t > duration) duration = n.t;
  return { format, division, bpm, notes, duration, trackCount: ntrks };
}

/** MIDI 音高 → 光遇键位（选一个整体移调，让最多的音落进 15 键范围；范围外的丢掉） */
function mapMidiToKeys(midiNotes) {
  const list = (midiNotes || []).filter((n) => n && Number.isFinite(n.t) && Number.isFinite(n.midi));
  let best = null;
  for (let shift = -36; shift <= 36; shift++) {
    let hit = 0;
    let diff = 0;
    for (const n of list) {
      const q = n.midi + shift;
      let nearest = 999;
      for (const a of SKY_MIDI) {
        const d = Math.abs(a - q);
        if (d < nearest) nearest = d;
      }
      if (nearest <= 1) {
        hit++;
        diff += nearest;
      }
    }
    const cand = { shift, hit, diff };
    if (
      !best ||
      cand.hit > best.hit ||
      (cand.hit === best.hit && cand.diff < best.diff) ||
      (cand.hit === best.hit && cand.diff === best.diff && Math.abs(cand.shift) < Math.abs(best.shift))
    ) {
      best = cand;
    }
  }
  const shift = best ? best.shift : 0;
  const seen = new Set();
  const notes = [];
  let dropped = 0;
  for (const n of list) {
    const q = n.midi + shift;
    let bi = -1;
    let bd = 999;
    for (let i = 0; i < SKY_MIDI.length; i++) {
      const d = Math.abs(SKY_MIDI[i] - q);
      if (d < bd) {
        bd = d;
        bi = i;
      }
    }
    if (bi < 0 || bd > 1) {
      dropped++;
      continue;
    }
    const t = Math.round(n.t);
    const key = t + ':' + bi;
    if (seen.has(key)) continue;
    seen.add(key);
    notes.push({ t, idx: bi });
  }
  notes.sort((a, b) => a.t - b.t || a.idx - b.idx);
  return { notes, shift, total: list.length, mapped: notes.length, dropped };
}

module.exports = { SKY_SEMITONES, SKY_MIDI, buildMidi, parseMidi, mapMidiToKeys };