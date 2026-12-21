'use strict';
/**
 * 音频 → 光遇曲谱：调性识别 + 起音检测 + 多音（和弦）识别 + 节拍量化（纯算法，无 DOM 依赖）
 * 输入单声道 Float32 采样（建议 22050Hz），输出 { bpm, key, notes:[{t, idx}], ... }
 *
 * 原理：
 *   1. 1024 窗 / 256 跳 STFT 求谱通量 → 起音检测（自适应阈值 + 最小间隔去重）
 *   2. 2048 窗 / 256 跳 STFT（频率分辨率 ~10.8Hz）用于音高与和弦：
 *        - 用 240~1300Hz 的谱峰统计 12 音级 chroma，匹配 12 个大调音阶，自动识别调性
 *          （光遇 15 键是首调音阶，识别出主音后，所有候选音高按该调的音阶度数映射到 0..14 键。）
 *        - 每个起音取「起音前 3 帧最大值」作基线，与「起音后第 1 帧」做频谱增量，
 *          只把真正新出现（或重新按下）的音算作新音，已按下的延音/衰减不会重复报音。
 *        - 在 15 个候选音阶音上同时取基频与 2~4 次谐波增量打分，贪心取最多 maxChord 个音；
 *          选中低音后按 2/3/4 倍频扣掉它的谐波鬼影，避免八度误判。
 *        - 用基频增量与谐波总分双阈值过滤弱鬼影；默认最多三音（三指和弦）。
 *   3. 用起音脉冲自相关估 BPM，再用 1/16 拍网格拟合精修 BPM 与相位，把所有音对齐到网格并去掉明显离格的伪起音。
 *   4. 量化时同一格内按置信度保留最多 maxChord 个音；开头空白会裁掉，第一个音落在 0ms。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AudioAnalyze = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const SCALE = [0, 2, 4, 5, 7, 9, 11, 12, 14, 16, 17, 19, 21, 23, 24];
  const BASE = 261.6256; // C4（相对调）
  const NOTE_FREQ = SCALE.map((s) => BASE * Math.pow(2, s / 12));
  const KEY_NAMES = ['C', '♭D', 'D', '♭E', 'E', 'F', '♯F', 'G', '♭A', 'A', '♭B', 'B'];
  const WIN = 1024; // 起音检测窗
  const WINP = 2048; // 音高 / 和弦窗（22.05kHz 下频率分辨率约 10.8Hz）
  const HOP = 256;
  const MAX_NOTE = 128; // 单次最多输出的音符数（×100 上限沿用旧版）
  const HW = [1, 0.5, 0.28, 0.15]; // 基频 + 2~4 次谐波权重

  // 和弦判定基准参数（sensitivity=0.55 时）
  const PRE_HOP = 5; // 基线帧 = 起音帧前 5 帧（约 58ms 前），再往前取 3 帧最大值
  const POST_HOP = 1; // 取起音后第 1 帧
  const BASE_SREL = 0.26; // 谐波总分相对阈值
  const BASE_DREL = 0.16; // 基频增量相对最强音的阈值
  const MIN_D1 = 0.025; // 基频增量绝对下限（相对当前帧最大幅度）
  const H2 = 0.35; // 低音的 2 倍频谐波扣除比例
  const H3 = 0.14;
  const H4 = 0.07;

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
   * 计算一帧的幅度谱（只保留到 maxHz 的频点）
   * @returns {Float32Array} 长度 K 的幅度谱
   */
  function frameMag(samples, off, win, N, re, im, K) {
    for (let i = 0; i < N; i++) {
      re[i] = (samples[off + i] || 0) * win[i];
      im[i] = 0;
    }
    fft(re, im);
    const mag = new Float32Array(K);
    for (let k = 0; k < K; k++) mag[k] = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
    return mag;
  }

  /** 自动识别大调主音（返回 0..11，0=C, 2=D） */
  function detectKeyRoot(specP, nFramesP, KP, sr) {
    const chroma = new Float64Array(12);
    const fmin = 240;
    const fmax = 1300;
    const kLo = Math.max(4, Math.floor((fmin * WINP) / sr));
    const kHi = Math.min(KP - 5, Math.ceil((fmax * WINP) / sr));
    let total = 0;
    for (let f = 0; f < nFramesP; f += 2) {
      const b = f * KP;
      for (let k = kLo; k < kHi; k++) {
        const m = specP[b + k];
        if (m < 1e-4) continue;
        if (!(m > specP[b + k - 1] && m >= specP[b + k + 1])) continue;
        if (!(m > specP[b + k - 3] * 1.5 && m > specP[b + k + 3] * 1.5)) continue;
        const a = Math.log(specP[b + k - 1] + 1e-9);
        const bb = Math.log(m + 1e-9);
        const c = Math.log(specP[b + k + 1] + 1e-9);
        const d = (0.5 * (a - c)) / (a - 2 * bb + c) || 0;
        const hz = ((k + d) * sr) / WINP;
        if (!(hz > 0)) continue;
        const midi = 69 + 12 * Math.log2(hz / 440);
        const pc = ((Math.round(midi) % 12) + 12) % 12;
        chroma[pc] += m;
        total += m;
      }
    }
    const MAJOR = [0, 2, 4, 5, 7, 9, 11];
    let bestRoot = 0;
    let bestRatio = -1;
    let secondRatio = -1;
    for (let r = 0; r < 12; r++) {
      let inS = 0;
      let out = 0;
      for (let pc = 0; pc < 12; pc++) {
        const rel = (((pc - r) % 12) + 12) % 12;
        if (MAJOR.includes(rel)) inS += chroma[pc];
        else out += chroma[pc];
      }
      const ratio = inS / (inS + out + 1e-9);
      if (ratio > bestRatio) {
        secondRatio = bestRatio;
        bestRatio = ratio;
        bestRoot = r;
      } else if (ratio > secondRatio) {
        secondRatio = ratio;
      }
    }
    return { root: bestRoot, ratio: bestRatio, margin: bestRatio - Math.max(0, secondRatio), total };
  }

  /**
   * 用起音脉冲自相关粗估 BPM，再用 1/16 拍网格拟合精修 BPM 与相位
   * @returns {{bpm:number, phase:number, rmse:number, grid:number}}
   */
  function estimateBpm(onsets, hopSec, durationSec, manualBpm) {
    const times = onsets.map((o) => o.f * hopSec);
    const fitGrid = (bpm, bins) => {
      const grid = 60 / bpm / 4;
      let bestRmse = 1e9;
      let bestPhase = 0;
      for (let pi = 0; pi < bins; pi++) {
        const phase = (grid * pi) / bins;
        let se = 0;
        for (let i = 0; i < times.length; i++) {
          let d = (times[i] - phase) % grid;
          if (d < 0) d += grid;
          if (d > grid / 2) d -= grid;
          se += d * d;
        }
        const rmse = Math.sqrt(se / times.length);
        if (rmse < bestRmse) {
          bestRmse = rmse;
          bestPhase = phase;
        }
      }
      return { rmse: bestRmse, phase: bestPhase, grid };
    };

    if (typeof manualBpm === 'number' && manualBpm >= 30 && manualBpm <= 300) {
      const g = fitGrid(manualBpm, 64);
      return { bpm: manualBpm, phase: g.phase, rmse: g.rmse, grid: g.grid };
    }

    if (onsets.length < 3) {
      const g = fitGrid(120, 64);
      return { bpm: 120, phase: g.phase, rmse: g.rmse, grid: g.grid };
    }

    // ── 粗估：200Hz 起音脉冲序列的自相关（同时看 1/2 与 2 倍周期） ──
    const rate = 200;
    const N = Math.max(rate, Math.ceil((Math.min(durationSec, times[times.length - 1] + 2) + 1) * rate));
    const sig = new Float32Array(N);
    let maxV = 0;
    for (const o of onsets) if (o.v > maxV) maxV = o.v;
    for (const o of onsets) {
      const idx = Math.round(o.f * hopSec * rate);
      if (idx >= 0 && idx < N) sig[idx] += 0.5 + 0.5 * (o.v / (maxV || 1));
    }
    const acAt = (lagSec) => {
      const lag = lagSec * rate;
      const L = Math.floor(lag);
      if (L < 1 || L + 1 >= N) return 0;
      const fr = lag - L;
      let s = 0;
      let n = 0;
      for (let i = 0; i + L + 1 < N; i++) {
        if (sig[i] === 0) continue;
        s += sig[i] * (sig[i + L] * (1 - fr) + sig[i + L + 1] * fr);
        n++;
      }
      return n ? s / n : 0;
    };
    let coarse = 120;
    let bestScore = -1;
    for (let bpm = 60; bpm <= 180; bpm += 0.5) {
      const lag = 60 / bpm;
      let sc = acAt(lag) + 0.5 * acAt(lag / 2) + 0.5 * acAt(lag * 2);
      const prior = bpm >= 85 && bpm <= 150 ? 1 : bpm >= 70 && bpm <= 165 ? 0.85 : 0.65;
      sc *= prior;
      if (sc > bestScore) {
        bestScore = sc;
        coarse = bpm;
      }
    }

    // ── 精修：在粗估 ±4% 内找使起音最贴合 1/16 网格的 BPM ──
    let fine = coarse;
    let bestRmse = 1e9;
    let bestPhase = 0;
    const lo = Math.max(40, coarse * 0.96);
    const hi = Math.min(200, coarse * 1.04);
    for (let b = lo; b <= hi + 1e-6; b += 0.05) {
      const g = fitGrid(b, 24);
      if (g.rmse < bestRmse) {
        bestRmse = g.rmse;
        bestPhase = g.phase;
        fine = b;
      }
    }
    // 规整到 0.1 BPM，再用最终 BPM 重新对齐相位
    const bpm = Math.round(fine * 10) / 10;
    const g = fitGrid(bpm, 64);
    return { bpm, phase: g.phase, rmse: g.rmse, grid: g.grid };
  }

  /**
   * @param {Float32Array|number[]} samples 单声道采样
   * @param {number} sampleRate
   * @param {{sensitivity?:number, maxChord?:number, bpm?:number|null, key?:number|string|null, calMs?:number, debug?:boolean}} [opts]
   *   key: null/'auto' 自动识别调性；数字 0..11 指定大调主音（0=C, 1=♭D, 2=D ...）；也支持 'D'、'C#'、'Bb' 等名称
   */
  function analyze(samples, sampleRate, opts) {
    opts = opts || {};
    const sr = sampleRate || 22050;
    const sens = Math.max(0, Math.min(1, opts.sensitivity === undefined ? 0.55 : opts.sensitivity));
    const maxChord = Math.max(1, Math.min(3, opts.maxChord || 3));
    const hopSec = HOP / sr;
    const durationMs = (samples.length / sr) * 1000;

    // 不足一帧时补零，保证短音频也能走完流程
    const minLen = WINP + 4 * HOP;
    let x = samples;
    if (samples.length < minLen) {
      x = new Float32Array(minLen);
      x.set(samples);
    }
    const nFrames = Math.max(0, Math.floor((x.length - WIN) / HOP) + 1);
    const nFramesP = Math.max(0, Math.floor((x.length - WINP) / HOP) + 1);
    if (nFrames < 4 || nFramesP < 4) {
      return { bpm: 120, key: 0, keyName: KEY_NAMES[0], keyConfidence: 0, notes: [], onsets: 0, raw: 0, durationMs, grid: 60000 / 120 / 4, debug: opts.debug ? [] : null };
    }

    // 只保留 0 ~ 5kHz 的幅度谱（光遇最高音约 1.2kHz，4 次谐波在 5kHz 内）
    const K = Math.min(Math.floor((5000 * WIN) / sr) + 2, WIN / 2);
    const KP = Math.min(Math.floor((5000 * WINP) / sr) + 2, WINP / 2);

    const win = new Float32Array(WIN);
    for (let i = 0; i < WIN; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (WIN - 1));
    const winP = new Float32Array(WINP);
    for (let i = 0; i < WINP; i++) winP[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (WINP - 1));

    // ── 1024 窗谱（起音检测） ──
    const spec = new Float32Array(nFrames * K);
    {
      const re = new Float64Array(WIN);
      const im = new Float64Array(WIN);
      for (let f = 0; f < nFrames; f++) {
        const off = f * HOP;
        for (let i = 0; i < WIN; i++) {
          re[i] = x[off + i] * win[i];
          im[i] = 0;
        }
        fft(re, im);
        const base = f * K;
        for (let k = 0; k < K; k++) spec[base + k] = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
      }
    }
    // ── 2048 窗谱（调性 + 音高 + 和弦） ──
    const specP = new Float32Array(nFramesP * KP);
    {
      const re = new Float64Array(WINP);
      const im = new Float64Array(WINP);
      for (let f = 0; f < nFramesP; f++) {
        const off = f * HOP;
        for (let i = 0; i < WINP; i++) {
          re[i] = x[off + i] * winP[i];
          im[i] = 0;
        }
        fft(re, im);
        const base = f * KP;
        for (let k = 0; k < KP; k++) specP[base + k] = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
      }
    }

    // ── 谱通量（起音包络） ──
    const flux = new Float32Array(nFrames);
    for (let f = 1; f < nFrames; f++) {
      const b = f * K;
      const pb = (f - 1) * K;
      let s = 0;
      for (let k = 2; k < K; k++) {
        const d = spec[b + k] - spec[pb + k];
        if (d > 0) s += d;
      }
      flux[f] = s;
    }
    const sm = new Float32Array(nFrames);
    for (let f = 0; f < nFrames; f++) {
      const a = flux[Math.max(0, f - 1)];
      const b = flux[f];
      const c = flux[Math.min(nFrames - 1, f + 1)];
      sm[f] = (a + 2 * b + c) / 4;
    }
    const W = Math.max(6, Math.round(0.4 / hopSec));
    const preSum = new Float64Array(nFrames + 1);
    for (let f = 0; f < nFrames; f++) preSum[f + 1] = preSum[f] + sm[f];
    let maxFlux = 0;
    for (let f = 0; f < nFrames; f++) if (sm[f] > maxFlux) maxFlux = sm[f];
    if (maxFlux <= 1e-6) {
      return { bpm: 120, key: 0, keyName: KEY_NAMES[0], keyConfidence: 0, notes: [], onsets: 0, raw: 0, durationMs, grid: 60000 / 120 / 4, debug: opts.debug ? [] : null };
    }

    // ── 起音检测 ──
    const delta = maxFlux * (0.06 + 0.1 * (1 - sens));
    const minGap = Math.max(3, Math.round(0.085 / hopSec));
    const peaks = [];
    for (let f = 2; f < nFrames - 2; f++) {
      const v = sm[f];
      if (v < delta) continue;
      const l = Math.max(0, f - W);
      const r = Math.min(nFrames, f + W + 1);
      const mean = (preSum[r] - preSum[l]) / (r - l);
      if (v < mean * (1.75 - 0.75 * sens)) continue;
      if (v < sm[f - 1] || v < sm[f + 1]) continue;
      peaks.push({ f, v });
    }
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
    // 曲首第一个音：若开头几帧本身就有明显能量，补一个起音
    let globalMax = 0;
    for (let f = 0; f < nFrames; f += 4) {
      const b = f * K;
      for (let k = 1; k < K; k++) if (spec[b + k] > globalMax) globalMax = spec[b + k];
    }
    let e1 = 0;
    for (let k = 1; k < K; k++) if (spec[K + k] > e1) e1 = spec[K + k];
    if (globalMax > 0 && e1 > globalMax * 0.12 && !onsets.some((o) => o.f <= minGap + 2)) {
      onsets.unshift({ f: 1, v: sm[1] || globalMax * 0.1 });
    }

    // ── 调性 ──
    let keyRoot = 0;
    let keyConfidence = 0;
    let keyManual = false;
    let keyOpt = opts.key;
    if (typeof keyOpt === 'string' && keyOpt !== 'auto') {
      const map = { C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11 };
      const m = keyOpt.trim().match(/^([A-Ga-g][#b]?)/);
      if (m && map[m[1][0].toUpperCase() + m[1].slice(1)] !== undefined) {
        keyRoot = map[m[1][0].toUpperCase() + m[1].slice(1)];
        keyManual = true;
      } else if (/^\d+$/.test(keyOpt.trim())) {
        keyRoot = ((Number(keyOpt) % 12) + 12) % 12;
        keyManual = true;
      }
    } else if (typeof keyOpt === 'number' && isFinite(keyOpt)) {
      keyRoot = ((Math.round(keyOpt) % 12) + 12) % 12;
      keyManual = true;
    }
    if (!keyManual) {
      const det = detectKeyRoot(specP, nFramesP, KP, sr);
      keyRoot = det.root;
      keyConfidence = Math.round(det.ratio * 1000) / 1000;
    } else {
      keyConfidence = 1;
    }
    const tonic = BASE * Math.pow(2, keyRoot / 12);
    const freqs = SCALE.map((s) => tonic * Math.pow(2, s / 12));

    // ── BPM 与量化网格 ──
    const bpmInfo = estimateBpm(onsets, hopSec, durationMs / 1000, typeof opts.bpm === 'number' ? opts.bpm : null);
    const bpm = bpmInfo.bpm;
    const gridSec = bpmInfo.grid;
    const gridMs = gridSec * 1000;
    const phase = bpmInfo.phase;
    const tightGrid = bpmInfo.rmse < gridSec * 0.16;

    // ── 每个起音的音高 / 和弦 ──
    const magP = (f, hz) => {
      if (f < 0 || f >= nFramesP || !(hz > 0) || hz >= sr / 2) return 0;
      const bin = (hz * WINP) / sr;
      const k = Math.floor(bin);
      if (k < 1 || k + 1 >= KP) return 0;
      const fr = bin - k;
      const b = f * KP + k;
      return specP[b] * (1 - fr) + specP[b + 1] * fr;
    };

    const tune = 1 + (0.55 - sens) * 0.9; // 灵敏度越高阈值越低
    const sRel = BASE_SREL * tune;
    const dRel = BASE_DREL * tune;
    const minD1 = MIN_D1 * tune;
    const calMs = typeof opts.calMs === 'number' ? opts.calMs : 0;
    const debug = opts.debug ? [] : null;

    const events = [];
    for (const o of onsets) {
      const tSec = o.f * hopSec;
      // 紧网格时：离 1/16 网格太远的起音多为噪声 / 误触发，丢弃
      if (tightGrid) {
        let res = (tSec - phase) % gridSec;
        if (res < 0) res += gridSec;
        if (res > gridSec / 2) res -= gridSec;
        if (Math.abs(res) > gridSec * 0.32) {
          if (debug) debug.push({ f: o.f, v: +o.v.toFixed(1), t: +(tSec * 1000).toFixed(1), offGrid: true });
          continue;
        }
      }
      const preF = o.f - PRE_HOP;
      const postF = Math.min(nFramesP - 1, o.f + POST_HOP);
      if (postF < 0) continue;
      const postBase = postF * KP;
      let postMax = 0;
      for (let k = 1; k < KP; k++) {
        const v = specP[postBase + k];
        if (v > postMax) postMax = v;
      }
      if (postMax <= 1e-6) continue;

      const d1 = new Float64Array(15);
      const sTot = new Float64Array(15);
      for (let j = 0; j < 15; j++) {
        const f0 = freqs[j];
        let dBase = 0;
        for (let h = 0; h < HW.length; h++) {
          const fh = f0 * (h + 1);
          if (fh > 4800) break;
          let pre = 0;
          for (let q = preF - 2; q <= preF; q++) {
            const m = magP(q, fh);
            if (m > pre) pre = m;
          }
          const d = magP(postF, fh) - pre;
          if (d > 0) {
            if (h === 0) dBase = d;
            sTot[j] += HW[h] * d;
          }
        }
        d1[j] = Math.max(0, dBase) / postMax;
        sTot[j] /= postMax;
      }
      let topD1 = 0;
      let topS = 0;
      for (let j = 0; j < 15; j++) {
        if (d1[j] > topD1) topD1 = d1[j];
        if (sTot[j] > topS) topS = sTot[j];
      }
      if (topD1 < 0.02) {
        if (debug) debug.push({ f: o.f, v: +o.v.toFixed(1), t: +(tSec * 1000).toFixed(1), silent: true });
        continue;
      }

      // 贪心选最多 maxChord 个音：先看基频增量与谐波总分双阈值，选中后扣掉它的谐波投影
      const dA = Array.from(d1);
      const sA = Array.from(sTot);
      const picked = [];
      for (let iter = 0; iter < maxChord; iter++) {
        let best = -1;
        let bestScore = -1;
        for (let j = 0; j < 15; j++) {
          if (picked.includes(j)) continue;
          if (dA[j] < Math.max(minD1, topD1 * dRel)) continue;
          if (sA[j] < topS * sRel) continue;
          if (sA[j] > bestScore) {
            bestScore = sA[j];
            best = j;
          }
        }
        if (best < 0) break;
        picked.push(best);
        const base = dA[best];
        for (let k = 0; k < 15; k++) {
          if (picked.includes(k)) continue;
          const ratio = freqs[k] / freqs[best];
          if (Math.abs(ratio - 2) < 0.04) {
            dA[k] = Math.max(0, dA[k] - H2 * base);
            sA[k] = Math.max(0, sA[k] - H2 * base);
          } else if (Math.abs(ratio - 3) < 0.04) {
            dA[k] = Math.max(0, dA[k] - H3 * base);
            sA[k] = Math.max(0, sA[k] - H3 * base);
          } else if (Math.abs(ratio - 4) < 0.04) {
            dA[k] = Math.max(0, dA[k] - H4 * base);
            sA[k] = Math.max(0, sA[k] - H4 * base);
          }
        }
      }
      if (!picked.length) continue;
      const conf = d1[picked[0]] || topD1;

      // 量化到 1/16 拍网格
      const slot = Math.round((tSec - phase) / gridSec);
      const tq = (phase + slot * gridSec) * 1000 + calMs;
      if (debug) debug.push({ f: o.f, v: +o.v.toFixed(1), t: +(tSec * 1000).toFixed(1), tq: +tq.toFixed(1), bestIdx: picked[0], conf: +conf.toFixed(3), picked: picked.slice() });
      for (const idx of picked) {
        events.push({ tq, slot, idx, conf: sTot[idx], onsetF: o.f, first: idx === picked[0] });
      }
    }

    // ── 按量化格合并、按置信度保留最多 maxChord 个音 ──
    const bySlot = new Map();
    for (const ev of events) {
      if (!bySlot.has(ev.slot)) bySlot.set(ev.slot, new Map());
      const slot = bySlot.get(ev.slot);
      const prev = slot.get(ev.idx);
      if (!prev || prev.conf < ev.conf) slot.set(ev.idx, ev);
    }
    let slots = [...bySlot.keys()].sort((a, b) => a - b);
    // 裁掉开头空白：第一格对齐到 0ms
    const minSlot = slots.length ? slots[0] : 0;
    const notes = [];
    for (const s of slots) {
      const arr = [...bySlot.get(s).values()].sort((a, b) => b.conf - a.conf).slice(0, maxChord);
      const t = Math.round((s - minSlot) * gridMs);
      for (const ev of arr) notes.push({ t: Math.max(0, t), idx: ev.idx });
    }
    notes.sort((a, b) => a.t - b.t || a.idx - b.idx);
    const limited = notes.slice(0, MAX_NOTE * 100);

    return {
      bpm,
      key: keyRoot,
      keyName: KEY_NAMES[keyRoot],
      keyConfidence,
      keyManual,
      notes: limited,
      onsets: onsets.length,
      raw: events.length,
      durationMs,
      grid: gridMs,
      bpmRmse: Math.round(bpmInfo.rmse * 10000) / 10,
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

  return { analyze, resample, NOTE_FREQ, KEY_NAMES, SCALE, WIN, WINP, HOP };
});