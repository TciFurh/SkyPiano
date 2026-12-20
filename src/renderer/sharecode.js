'use strict';
/**
 * 曲谱分享码：把曲谱压成纯文本「SKY1:xxxx」，发到聊天窗口即可分享
 * 格式：{v:1, n:曲名, a:作者, b:BPM, t:[t0, idx0, t1, idx1, ...]}
 * 压缩：deflate-raw → base64url；浏览器（Chromium 103+ / Node 18+）原生支持，无需第三方库
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ShareCode = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const PREFIX = 'SKY1:';
  const MAX_NOTES = 20000;

  function bytesToB64u(u8) {
    let s = '';
    const CH = 0x8000;
    for (let i = 0; i < u8.length; i += CH) {
      s += String.fromCharCode.apply(null, u8.subarray(i, i + CH));
    }
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }

  function b64uToBytes(str) {
    if (!/^[A-Za-z0-9\-_]+$/.test(str)) throw new Error('分享码包含非法字符');
    let s = str.replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    const bin = atob(s);
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8;
  }

  async function pipeBytes(u8, transform) {
    const stream = new Blob([u8]).stream().pipeThrough(transform);
    const ab = await new Response(stream).arrayBuffer();
    return new Uint8Array(ab);
  }

  /**
   * @param {{name?:string, author?:string, bpm?:number, notes:Array<{t:number,idx:number}|number[]>}} score
   * @returns {Promise<string>}
   */
  async function encode(score) {
    const notes = (score && score.notes) || [];
    const flat = [];
    let last = 0;
    for (const n of notes) {
      const t = Math.max(0, Math.round(Array.isArray(n) ? n[0] : n.t));
      const idx = Math.round(Array.isArray(n) ? n[1] : n.idx);
      if (!Number.isFinite(t) || idx < 0 || idx > 14) continue;
      flat.push(t - last, idx);
      last = t;
    }
    if (flat.length > MAX_NOTES * 2) throw new Error('曲谱过长，无法生成分享码');
    const payload = {
      v: 1,
      n: String(score.name || '').slice(0, 80),
      a: String(score.author || '').slice(0, 80),
      b: Math.max(30, Math.min(300, Math.round(Number(score.bpm) || 120))),
      t: flat,
    };
    const raw = new TextEncoder().encode(JSON.stringify(payload));
    let bytes = raw;
    try {
      if (typeof CompressionStream === 'function') bytes = await pipeBytes(raw, new CompressionStream('deflate-raw'));
    } catch (e) {
      bytes = raw;
    }
    return PREFIX + bytesToB64u(bytes);
  }

  /**
   * @param {string} code
   * @returns {Promise<{name:string, author:string, bpm:number, notes:Array<{t:number, idx:number}>}>}
   */
  async function decode(code) {
    let s = String(code || '').trim();
    // 容忍聊天里带换行/空格
    s = s.replace(/\s+/g, '');
    if (!s.startsWith(PREFIX)) throw new Error('分享码格式不对（应以 SKY1: 开头）');
    const body = s.slice(PREFIX.length);
    if (!body) throw new Error('分享码内容为空');
    let bytes;
    try {
      bytes = b64uToBytes(body);
    } catch (e) {
      throw new Error('分享码已损坏，请检查是否复制完整');
    }
    let text;
    let obj = null;
    try {
      if (typeof DecompressionStream === 'function') {
        const raw = await pipeBytes(bytes, new DecompressionStream('deflate-raw'));
        text = new TextDecoder().decode(raw);
        obj = JSON.parse(text);
      }
    } catch (e) {
      obj = null;
    }
    if (!obj) {
      // 兼容未压缩的原始 JSON
      try {
        text = new TextDecoder().decode(bytes);
        obj = JSON.parse(text);
      } catch (e) {
        throw new Error('分享码已损坏或不是有效的曲谱');
      }
    }
    if (!obj || obj.v !== 1 || !Array.isArray(obj.t) || obj.t.length % 2 !== 0) throw new Error('分享码内容不是有效的曲谱');
    const notes = [];
    let t = 0;
    for (let i = 0; i < obj.t.length; i += 2) {
      const dt = Number(obj.t[i]);
      const idx = Number(obj.t[i + 1]);
      if (!Number.isFinite(dt) || !Number.isFinite(idx)) throw new Error('分享码音符数据损坏');
      t += dt;
      if (idx < 0 || idx > 14) throw new Error('分享码包含超出光遇键位的音符');
      notes.push({ t: Math.max(0, Math.round(t)), idx: Math.round(idx) });
      if (notes.length > MAX_NOTES) throw new Error('分享码音符数量超出上限');
    }
    if (!notes.length) throw new Error('分享码里没有音符');
    return {
      name: String(obj.n || '分享曲谱').slice(0, 80),
      author: String(obj.a || '未知').slice(0, 80),
      bpm: Math.max(30, Math.min(300, Math.round(Number(obj.b) || 120))),
      notes,
    };
  }

  return { encode, decode, PREFIX };
});