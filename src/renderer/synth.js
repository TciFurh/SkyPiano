'use strict';
/**
 * 界面内试听音效 —— Web Audio 合成，不依赖任何音频文件
 * 光遇琴：C 大调两个八度，15 键 = C4 … C6
 */
const SYNTH_SCALE = [0, 2, 4, 5, 7, 9, 11, 12, 14, 16, 17, 19, 21, 23, 24];
const SYNTH_BASE = 261.6256; // C4
const SKY_NOTE_NAMES = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];

/**
 * 键位 idx(0..14) → 音名 / 简谱：{ name:'C4', jp:"1" 或 "1'", midi, degree, high }
 * 简谱以 C 为 1，高八度在数字后加 '（如 C5 = 1'）
 */
function skyNoteInfo(idx) {
  const i = Math.max(0, Math.min(14, idx | 0));
  const semis = SYNTH_SCALE[i];
  const high = i >= 7;
  const degree = (i % 7) + 1;
  return {
    idx: i,
    midi: 60 + semis,
    name: SKY_NOTE_NAMES[i % 7] + (high ? 5 : 4),
    jp: high ? degree + "'" : String(degree),
    degree,
    high,
  };
}

/** 音色：波形 + 包络 + 谐波层 */
const TIMBRES = {
  piano: {
    label: '钢琴',
    type: 'triangle',
    attack: 0.004,
    decay: 1.2,
    cutoff: 5200,
    harmonics: [
      { m: 2, g: 0.26 },
      { m: 3, g: 0.11 },
    ],
  },
  harp: {
    label: '竖琴',
    type: 'sine',
    attack: 0.002,
    decay: 1.6,
    cutoff: 7200,
    harmonics: [
      { m: 2, g: 0.32 },
      { m: 3, g: 0.15 },
      { m: 4, g: 0.06 },
    ],
  },
  musicbox: {
    label: '八音盒',
    type: 'sine',
    attack: 0.001,
    decay: 0.85,
    cutoff: 9000,
    harmonics: [
      { m: 3, g: 0.38 },
      { m: 5, g: 0.16 },
    ],
  },
  flute: {
    label: '长笛',
    type: 'sine',
    attack: 0.055,
    decay: 0.95,
    cutoff: 3400,
    harmonics: [{ m: 2, g: 0.09 }],
  },
  guitar: {
    label: '吉他',
    type: 'sawtooth',
    attack: 0.005,
    decay: 0.85,
    cutoff: 2600,
    harmonics: [{ m: 2, g: 0.2 }],
  },
  bell: {
    label: '钟',
    type: 'sine',
    attack: 0.001,
    decay: 2.2,
    cutoff: 8200,
    harmonics: [
      { m: 2.76, g: 0.28 },
      { m: 5.4, g: 0.13 },
    ],
  },
};

function Synth() {
  this.ctx = null;
  this.timbre = 'piano';
  this.volume = 0.5;
  this.enabled = true;
}

Synth.prototype.ensure = function () {
  if (!this.ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AC();
  }
  if (this.ctx.state === 'suspended') this.ctx.resume();
  return this.ctx;
};

Synth.prototype.setTimbre = function (name) {
  if (TIMBRES[name]) this.timbre = name;
};

Synth.prototype.play = function (idx, delay, scale) {
  if (!this.enabled) return;
  if (idx < 0 || idx > 14) return;
  const ctx = this.ensure();
  const def = TIMBRES[this.timbre] || TIMBRES.piano;
  const t = ctx.currentTime + (delay || 0);
  const freq = SYNTH_BASE * Math.pow(2, SYNTH_SCALE[idx] / 12);
  const vol = this.volume * (typeof scale === 'number' ? scale : 1);

  const master = ctx.createGain();
  master.gain.setValueAtTime(0.0001, t);
  master.gain.linearRampToValueAtTime(vol, t + def.attack);
  master.gain.exponentialRampToValueAtTime(0.0001, t + def.decay);
  master.connect(ctx.destination);

  const filt = ctx.createBiquadFilter();
  filt.type = 'lowpass';
  filt.frequency.value = def.cutoff;
  filt.connect(master);

  const layers = [{ m: 1, g: 1 }].concat(def.harmonics || []);
  for (let i = 0; i < layers.length; i++) {
    const l = layers[i];
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = def.type;
    osc.frequency.value = freq * l.m;
    g.gain.value = l.g;
    osc.connect(g);
    g.connect(filt);
    osc.start(t);
    osc.stop(t + def.decay + 0.06);
  }
};

const synth = new Synth();
