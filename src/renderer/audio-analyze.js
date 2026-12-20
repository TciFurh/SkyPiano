'use strict';
/**
 * 音频 → 光遇曲谱：起音检测 + 音高识别 + 节拍量化（纯算法，无 DOM 依赖）
 * 输入单声道 Float32 采样（建议 22050Hz），输出 { bpm, notes:[{t, idx}] }
 * 原理：
 *   1. STFT（1024 窗 / 256 跳）求幅度谱
 *   2. 谱通量做起音检测（自适应阈值 + 最小间隔去重）
 *   3. 对每个起音取「后 30ms 帧」，在光遇 15 个候选音高上做谐波求和打分，选最高
 *   4. 自相关估测 BPM，把所有起音量化到 1/16 拍网格
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AudioAnalyze = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const SCALE = [0, 2, 4, 5, 7, 9, 11, 12, 14, 16, 17, 19, 21, 23, 24];
  const BASE = 261.6256; // C4
  const NOTE_FREQ = SCALE.map((s) => BASE * Math.pow(2, s / 12));
  const WIN = 1024;
  const HOP = 256;
  const MAX_NOTE = 128; // 单次最多输出的音符数

  /** 原地 radix-2 FFT */
  function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        let t = re[i];
        re[i] = re[j];
        re[j] = t;
        t = im[i];
        im[i] = im[j];
        im[j] = t;
      }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = (-2 * Math.PI) / len;
      const wr = Math.cos(ang);
      const wi = Math.sin(ang);
      for (let i = 0; i < n; i += len) {
        let cr = 1;
        let ci = 0;
        for (let k = 0; k < len / 2; k++) {
          const ur = re[i + k];
          const ui = im[i + k];
          const vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
          const vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
          re[i + k] = ur + vr;
          im[i + k] = ui + vi;
          re[i + k + len / 2] = ur - vr;
          im[i + k + len / 2] = ui - vi;
          const nr = cr * wr - ci * wi;
          ci = cr * wi + ci * wr;
          cr = nr;
        }
      }
    }
  }

  /**
   * @param {Float32Array|number[]} samples 单声道采样
   * @param {number} sampleRate
   * @param {{sensitivity?:number, maxChord?:number, bpm?:number|null, calMs?:number}} [opts]
   */
  function analyze(samples, sampleRate, opts) {
    opts = opts || {};
    const sr = sampleRate || 22050;
    const sens = Math.max(0, Math.min(1, opts.sensitivity === undefined ? 0.55 : opts.sensitivity));
    const maxChord = Math.max(1, Math.min(3, opts.maxChord || 1));
    const hopSec = HOP / sr;
    const frameSec = WIN / sr;

    const nFrames = Math.max(0, Math.floor((samples.length - WIN) / HOP) + 1);
    if (nFrames < 4) return { bpm: 120, notes: [], onsets: 0, raw: 0, durationMs: (samples.length / sr) * 1000 };

    // 只保留 0 ~ 4.5kHz 的幅度谱（光遇最高音 C6=1046Hz，4 次谐波 ≈ 4.2kHz）
    const K = Math.min(Math.floor((4500 * WIN) / sr) + 2, WIN / 2);
    const spec = new Float32Array(nFrames * K);

    const win = new Float32Array(WIN);
    for (let i = 0; i < WIN; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (WIN - 1));

    const re = new Float64Array(WIN);
    const im = new Float64Array(WIN);

    for (let f = 0; f < nFrames; f++) {
      const off = f * HOP;
      for (let i = 0; i < WIN; i++) {
        re[i] = samples[off + i] * win[i];
        im[i] = 0;
      }
      fft(re, im);
      const base = f * K;
      for (let k = 0; k < K; k++) {
        spec[base + k] = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
      }
    }

    // ── 谱通量（起音包络） ──
    const flux = new Float32Array(nFrames);
    for (let f = 1; f < nFrames; f++) {
      const b = f * K;
      const pb = (f - 1) * K;
      let s = 0;
      for (let k = 1; k < K; k++) {
        const d = spec[b + k] - spec[pb + k];
        if (d > 0) s += d;
      }
      flux[f] = s;
    }

    // 平滑
    const sm = new Float32Array(nFrames);
    for (let f = 0; f < nFrames; f++) {
      const a = flux[Math.max(0, f - 1)];
      const b = flux[f];
      const c = flux[Math.min(nFrames - 1, f + 1)];
      sm[f] = (a + 2 * b + c) / 4;
    }

    // 局部均值（±0.4s）
    const W = Math.max(6, Math.round(0.4 / hopSec));
    const pre = new Float64Array(nFrames + 1);
    for (let f = 0; f < nFrames; f++) pre[f + 1] = pre[f] + sm[f];
    let maxFlux = 0;
    for (let f = 0; f < nFrames; f++) if (sm[f] > maxFlux) maxFlux = sm[f];
    if (maxFlux <= 1e-6) return { bpm: 120, notes: [], onsets: 0, raw: 0, durationMs: (samples.length / sr) * 1000 };

    const minGap = Math.max(3, Math.round(0.085 / hopSec));
    const delta = maxFlux * (0.06 + 0.1 * (1 - sens));
    const peaks = [];
    // 曲首第一个音（t=0 附近没有前一帧可做差，单独判断）
    if (sm[1] >= delta && sm[1] >= sm[2] && sm[1] > sm[0]) peaks.push({ f: 1, v: sm[1] });
    for (let f = 2; f < nFrames - 2; f++) {
      const v = sm[f];
      if (v < delta) continue;
      const l = Math.max(0, f - W);
      const r = Math.min(nFrames, f + W + 1);
      const mean = (pre[r] - pre[l]) / (r - l);
      if (v < mean * (1.75 - 0.75 * sens)) continue;
      if (v < sm[f - 1] || v < sm[f + 1]) continue;
      peaks.push({ f, v });
    }
    // 最小间隔内只留最强的
    peaks.sort((a, b) => a.f - b.f);
    const onsets = [];
    for (const p of peaks) {
      const last = onsets[onsets.length - 1];
      if (last && p.f - last.f < minGap) {
        if (p.v > last.v) onsets[onsets.length - 1] = p;
      } else {
        onsets.push(p);
      }
    }

    // 曲首第一个音：若开头几帧本身就有明显能量（音频从音符正拍开始），补一个起音
    let energyAll = 0;
    for (let f = 0; f < nFrames; f++) {
      let m = 0;
      const b = f * K;
      for (let k = 1; k < K; k++) if (spec[b + k] > m) m = spec[b + k];
      if (m > energyAll) energyAll = m;
    }
    let e1 = 0;
    for (let k = 1; k < K; k++) if (spec[K + k] > e1) e1 = spec[K + k];
    if (energyAll > 0 && e1 > energyAll * 0.15 && !onsets.some((o) => o.f <= minGap + 1)) {
      onsets.unshift({ f: 1, v: sm[1] || energyAll * 0.1 });
    }

    // ── BPM：起音包络自相关 ──
    let bpm = 0;
    if (typeof opts.bpm === 'number' && opts.bpm >= 30 && opts.bpm <= 300) {
      bpm = opts.bpm;
    } else {
      const nPre = new Float32Array(nFrames);
      for (let f = 0; f < nFrames; f++) nPre[f] = sm[f];
      const ac = (lag) => {
        let s = 0;
        const n = nFrames - Math.ceil(lag);
        for (let i = 0; i < n; i++) {
          const j = i + lag;
          const j0 = Math.floor(j);
          const fr = j - j0;
          const y = nPre[j0] * (1 - fr) + nPre[Math.min(nFrames - 1, j0 + 1)] * fr;
          s += nPre[i] * y;
        }
        return n > 0 ? s / n : 0;
      };
      let bestScore = -1;
      for (let cand = 58; cand <= 182; cand += 1) {
        const lag = 60 / cand / hopSec;
        if (lag < 2 || lag > nFrames / 2) continue;
        let score = ac(lag);
        if (cand * 2 <= 182) score += 0.45 * ac(lag / 2);
        if (cand / 2 >= 58) score += 0.25 * ac(lag * 2);
        // 轻微偏向 80~150 的常见区间，降低倍频/半频误判
        const prior = cand < 70 ? 0.8 : cand > 165 ? 0.85 : 1;
        score *= prior;
        if (score > bestScore) {
          bestScore = score;
          bpm = cand;
        }
      }
      if (onsets.length < 3 || bestScore <= 0) bpm = 120;
      // 常见误差修正：太慢的往往实际是半速
      if (bpm < 72) bpm *= 2;
      while (bpm > 182) bpm = Math.round(bpm / 2);
    }
    bpm = Math.max(40, Math.min(240, Math.round(bpm)));

    // ── 每个起音的音高 ──
    const magAtHz = (base, hz) => {
      const bin = (hz * WIN) / sr;
      const k = Math.floor(bin);
      if (k < 0 || k + 1 >= K) return 0;
      const fr = bin - k;
      return spec[base + k] * (1 - fr) + spec[base + k + 1] * fr;
    };
    const HW = [1.0, 0.55, 0.3, 0.15];
    const calMs = typeof opts.calMs === 'number' ? opts.calMs : 0;
    const pitchLag = Math.max(1, Math.round(0.03 / hopSec));
    const thresh = 0.55 - 0.45 * sens;

    const rawNotes = [];
    const debug = opts.debug ? [] : null;
    for (const o of onsets) {
      const pf = Math.min(nFrames - 1, o.f + pitchLag);
      const base = pf * K;
      let maxMag = 0;
      for (let k = 1; k < K; k++) if (spec[base + k] > maxMag) maxMag = spec[base + k];
      if (maxMag <= 1e-6) {
        if (debug) debug.push({ f: o.f, v: +o.v.toFixed(1), silent: true });
        continue;
      }

      const scored = [];
      for (let i = 0; i < NOTE_FREQ.length; i++) {
        const f0 = NOTE_FREQ[i];
        let sc = 0;
        for (let h = 0; h < HW.length; h++) sc += HW[h] * magAtHz(base, f0 * (h + 1));
        scored.push({ idx: i, sc });
      }
      scored.sort((a, b) => b.sc - a.sc);
      const best = scored[0];
      const conf = best.sc / (maxMag * 2.05);
      if (debug) debug.push({ f: o.f, v: +o.v.toFixed(1), bestIdx: best.idx, conf: +conf.toFixed(3), t: +(o.f * hopSec * 1000).toFixed(1) });
      if (conf < thresh) continue;

      const picked = [best];
      for (let j = 1; j < scored.length && picked.length < maxChord; j++) {
        const c = scored[j];
        if (c.sc >= best.sc * 0.76 && c.sc / (maxMag * 2.05) >= thresh) picked.push(c);
      }
      const tRaw = o.f * hopSec * 1000 + calMs;
      for (const p of picked) rawNotes.push({ t: Math.max(0, tRaw), idx: p.idx, conf: p.sc });
    }

    // ── 量化到 1/16 拍 ──
    const grid = 60000 / bpm / 4;
    const byTime = new Map();
    for (const n of rawNotes) {
      const tq = Math.round(n.t / grid) * grid;
      if (!byTime.has(tq)) byTime.set(tq, new Map());
      const slot = byTime.get(tq);
      if (!slot.has(n.idx) || slot.get(n.idx).conf < n.conf) slot.set(n.idx, n);
    }
    const notes = [];
    const times = [...byTime.keys()].sort((a, b) => a - b);
    for (const tq of times) {
      const slot = [...byTime.get(tq).values()].sort((a, b) => b.conf - a.conf).slice(0, maxChord);
      for (const n of slot) notes.push({ t: Math.round(tq), idx: n.idx });
    }
    notes.sort((a, b) => a.t - b.t || a.idx - b.idx);
    const limited = notes.slice(0, MAX_NOTE * 100);

    return {
      bpm,
      notes: limited,
      onsets: onsets.length,
      raw: rawNotes.length,
      durationMs: (samples.length / sr) * 1000,
      grid,
      debug,
    };
  }

  /** 把任意采样率的单声道数据线性插值重采样到 target */
  function resample(samples, fromRate, toRate) {
    if (fromRate === toRate) return samples;
    const ratio = fromRate / toRate;
    const n = Math.floor(samples.length / ratio);
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = i * ratio;
      const x0 = Math.floor(x);
      const fr = x - x0;
      const a = samples[x0] || 0;
      const b = samples[Math.min(samples.length - 1, x0 + 1)] || 0;
      out[i] = a * (1 - fr) + b * fr;
    }
    return out;
  }

  return { analyze, resample, NOTE_FREQ, SCALE, WIN, HOP };
});