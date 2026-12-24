'use strict';
/**
 * SkyStudio 曲谱解析器
 * 兼容格式：
 *   { name, author, bpm, pitchLevel, isEncrypted, songNotes: [{ time, key }] }
 * key 写法： "1Key0" / "2Key11" / "Key7" / 数字
 * time 单位：毫秒
 */
const fs = require('fs');
const path = require('path');

const MAX_KEY = 14; // 光遇琴 15 键 = 0..14

function readTextSmart(p) {
  const buf = fs.readFileSync(p);
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return buf.toString('utf16le', 2);
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return buf.toString('utf8', 3);
  const utf8 = buf.toString('utf8');
  if (!utf8.includes('\ufffd')) return utf8;
  try {
    return new TextDecoder('gbk').decode(buf);
  } catch {
    return utf8;
  }
}

/** 把任意 key 写法归一成 { inst, idx } */
function normalizeKey(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return { inst: 1, idx: Math.trunc(raw) };
  }
  const s = String(raw).trim();
  if (!s) return null;

  let m = /^(\d+)\s*key\s*(\d+)$/i.exec(s);
  if (m) return { inst: parseInt(m[1], 10), idx: parseInt(m[2], 10) };

  m = /^key\s*(\d+)$/i.exec(s);
  if (m) return { inst: 1, idx: parseInt(m[1], 10) };

  m = /^(\d+)\s*[-_:]\s*(\d+)$/.exec(s);
  if (m) return { inst: parseInt(m[1], 10), idx: parseInt(m[2], 10) };

  if (/^-?\d+$/.test(s)) return { inst: 1, idx: parseInt(s, 10) };

  return null;
}

class EncryptedSheetError extends Error {
  constructor(file) {
    super('该曲谱已加密，无法解析');
    this.code = 'ENCRYPTED';
    this.file = file;
  }
}

/**
 * 解析单个曲谱文件
 * @returns {object} score
 */
function parseScore(filePath) {
  const text = readTextSmart(filePath);
  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    const err = new Error('曲谱 JSON 格式错误');
    err.code = 'BAD_JSON';
    err.file = filePath;
    throw err;
  }

  const songs = Array.isArray(data) ? data : [data];
  const sheet = songs.find((s) => s && Array.isArray(s.songNotes)) || songs[0];
  if (!sheet || typeof sheet !== 'object') {
    const err = new Error('未找到 songNotes 字段');
    err.code = 'BAD_SCHEMA';
    err.file = filePath;
    throw err;
  }

  if (sheet.isEncrypted === true) throw new EncryptedSheetError(filePath);

  const notes = [];
  const instruments = new Set();
  let dropped = 0;
  let total = 0;
  let lastTime = 0;

  const list = sheet.songNotes || [];
  for (let i = 0; i < list.length; i++) {
    const n = list[i];
    total++;
    if (!n || typeof n !== 'object') {
      dropped++;
      continue;
    }
    const k = normalizeKey(n.key !== undefined ? n.key : n.pitch);
    const t = Number(n.time);
    if (!k || !Number.isFinite(t) || t < 0 || k.idx < 0 || k.idx > MAX_KEY) {
      dropped++;
      continue;
    }
    instruments.add(k.inst);
    notes.push({ t, inst: k.inst, idx: k.idx });
    if (t > lastTime) lastTime = t;
  }

  // 加密谱的典型特征：全是无法识别的数字/对象
  if (total > 0 && dropped === total) throw new EncryptedSheetError(filePath);

  notes.sort((a, b) => a.t - b.t || a.idx - b.idx);

  const fallbackName = path.basename(filePath).replace(/\.json$/i, '');
  const JUNK = /^(0|1|unknown|none|null|n\/a|n\/a\.|-|无|未知)$/i;
  const clean = (v) => {
    const s = String(v || '').trim();
    return JUNK.test(s) ? '' : s;
  };

  return {
    file: filePath,
    name: clean(sheet.name) || fallbackName,
    author: clean(sheet.author),
    arrangedBy: clean(sheet.arrangedBy),
    transcribedBy: clean(sheet.transcribedBy),
    permission: clean(sheet.permission),
    isComposed: sheet.isComposed !== false,
    bitsPerPage: Number(sheet.bitsPerPage) || 16,
    bpm: Number(sheet.bpm) || 0,
    pitchLevel: Number(sheet.pitchLevel) || 0,
    instruments: [...instruments].sort((a, b) => a - b),
    notes,
    dropped,
    total,
    duration: lastTime,
    noteCount: notes.length,
  };
}

/** 只保留某个声部（光遇一次只能拿一个乐器） */
function pickInstrument(score, inst) {
  if (!inst || score.instruments.length <= 1) return { ...score, activeInstrument: score.instruments[0] || 1 };
  const notes = score.notes.filter((n) => n.inst === inst);
  return {
    ...score,
    notes,
    noteCount: notes.length,
    duration: notes.length ? notes[notes.length - 1].t : 0,
    activeInstrument: inst,
  };
}

/** 把所有声部合并成一条（多乐器谱当单乐器弹） */
function mergeInstruments(score) {
  return { ...score, activeInstrument: 0 };
}

/**
 * 扫描曲库目录，返回轻量索引（不解析全部音符）
 */
function scanLibrary(dir, opts = {}) {
  const out = [];
  const seen = new Set();
  const walk = (d, depth) => {
    if (depth > 4) return;
    let entries;
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) {
        walk(full, depth + 1);
      } else if (/\.json$/i.test(e.name)) {
        if (seen.has(full)) continue;
        seen.add(full);
        const st = safeStat(full);
        out.push({ file: full, name: e.name.replace(/\.json$/i, ''), size: st.size, mtimeMs: st.mtimeMs });
      }
    }
  };
  walk(dir, 0);
  out.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'));
  return out;
}

function safeStat(p) {
  try {
    const st = fs.statSync(p);
    return { size: st.size, mtimeMs: Math.round(st.mtimeMs) };
  } catch {
    return { size: 0, mtimeMs: 0 };
  }
}

module.exports = {
  MAX_KEY,
  normalizeKey,
  parseScore,
  pickInstrument,
  mergeInstruments,
  scanLibrary,
  EncryptedSheetError,
};
