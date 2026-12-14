'use strict';

/* 录制模式：照着弹一遍，把按键序列直接变成曲谱，交给编辑器继续微调 */
window.Recorder = (() => {
  const $ = (id) => document.getElementById(id);

  const layer = $('rec');
  const keysBox = $('recKeys');
  const stat = $('recStat');
  const tip = $('recTip');
  const nameInput = $('recName');
  const bpmInput = $('recBpm');
  const btnUndo = $('recUndo');
  const btnClear = $('recClear');
  const btnCancel = $('recCancel');
  const btnDone = $('recDone');
  const badge = layer ? layer.querySelector('.rec-badge') : null;

  let on = false;
  let keymap = [];
  let notes = []; // { t, idx }
  let t0 = 0;
  let started = false;
  let timer = 0;

  function isOpen() {
    return on;
  }

  function setTip(text, warn) {
    if (!tip) return;
    tip.textContent = text || '';
    tip.classList.toggle('is-warn', !!warn);
  }

  function paintStat() {
    if (!stat) return;
    const dur = started ? performance.now() - t0 : notes.length ? notes[notes.length - 1].t : 0;
    stat.textContent = `${notes.length} 音符 · ${(dur / 1000).toFixed(1)}s`;
  }

  function buildKeys() {
    if (!keysBox) return;
    keysBox.textContent = '';
    const frag = document.createDocumentFragment();
    for (let i = 0; i < 15; i++) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'rec-key';
      b.dataset.idx = String(i);

      const ch = document.createElement('span');
      ch.className = 'rec-key-char';
      ch.textContent = keymap[i] || '—';

      const num = document.createElement('span');
      num.className = 'rec-key-num';
      num.textContent = String(i + 1);

      b.append(ch, num);
      frag.appendChild(b);
    }
    keysBox.appendChild(frag);
  }

  function flashKey(idx) {
    const node = keysBox && keysBox.children[idx];
    if (!node) return;
    node.classList.add('is-hit');
    setTimeout(() => node.classList.remove('is-hit'), 130);
  }

  /* 一个音落下：记录相对第一个音的毫秒数 */
  function hit(idx) {
    if (!on) return;
    const now = performance.now();
    if (!started) {
      started = true;
      t0 = now;
      if (badge) badge.classList.add('is-live');
      setTip('录制中… Ctrl+Z 撤销 · Ctrl+Enter 完成');
    }
    const t = Math.max(0, Math.round(now - t0));

    // 同一键 35ms 内的抖动只算一次
    const last = notes[notes.length - 1];
    if (last && last.idx === idx && t - last.t < 35) return;

    notes.push({ t, idx });
    if (notes.length > 8000) notes = notes.slice(-8000);
    flashKey(idx);
    paintStat();
  }

  function onKeyDown(e) {
    if (!on) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cancel();
      return;
    }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      finish();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && String(e.key || '').toLowerCase() === 'z') {
      e.preventDefault();
      undo();
      return;
    }
    if (e.ctrlKey || e.altKey || e.metaKey) return;

    const tag = String((e.target && e.target.tagName) || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea') return;

    const k = String(e.key || '').toLowerCase();
    if (!k) return;
    const idx = keymap.findIndex((x) => String(x).toLowerCase() === k);
    if (idx < 0) return;

    e.preventDefault();
    if (e.repeat) return;
    try {
      window.synth.play(idx);
    } catch {}
    hit(idx);
  }

  function onPointerDown(e) {
    const b = e.target && e.target.closest ? e.target.closest('.rec-key') : null;
    if (!b) return;
    const idx = Number(b.dataset.idx);
    if (!Number.isFinite(idx)) return;
    e.preventDefault();
    try {
      window.synth.play(idx);
    } catch {}
    hit(idx);
  }

  function undo() {
    if (!notes.length) return;
    const lastT = notes[notes.length - 1].t;
    // 同一时刻的和弦整组撤销
    while (notes.length && Math.abs(notes[notes.length - 1].t - lastT) <= 16) notes.pop();
    paintStat();
  }

  function clearAll() {
    notes = [];
    started = false;
    t0 = 0;
    if (badge) badge.classList.remove('is-live');
    setTip('按第一个键开始计时');
    paintStat();
  }

  function close() {
    on = false;
    if (layer) layer.classList.add('is-hidden');
    if (badge) badge.classList.remove('is-live');
    document.removeEventListener('keydown', onKeyDown, true);
    if (timer) {
      clearInterval(timer);
      timer = 0;
    }
    notes = [];
    started = false;
    t0 = 0;
  }

  async function finish() {
    if (!notes.length) {
      setTip('还没有录到音符，先弹一个', true);
      return;
    }
    const name = ((nameInput && nameInput.value) || '').trim() || '未命名录音';
    const bpm = Math.max(30, Math.min(300, Number(bpmInput && bpmInput.value) || 120));

    const flat = [];
    for (const n of notes) flat.push(n.t, n.idx, 1);

    document.removeEventListener('keydown', onKeyDown, true);
    if (timer) {
      clearInterval(timer);
      timer = 0;
    }
    on = false;
    if (layer) layer.classList.add('is-hidden');

    if (window.ScoreEditor && window.ScoreEditor.openFromScore) {
      window.ScoreEditor.openFromScore({ name, author: '', bpm, file: '' }, flat, keymap);
    }
  }

  async function cancel() {
    if (notes.length) {
      if (window.sky && window.sky.app && window.sky.app.confirm) {
        const r = await window.sky.app.confirm({
          title: '放弃这段录制？',
          message: `已经录了 ${notes.length} 个音符，取消后不会保留。`,
          buttons: ['继续录制', '放弃'],
          defaultId: 0,
          cancelId: 0
        });
        if (!r || r.index !== 1) return;
      }
    }
    close();
  }

  const DEFAULT_MAP = ['y','u','i','o','p','h','j','k','l',';','n','m',',','.','/'];

  function open(map, bpm) {
    if (on) close();
    keymap = Array.isArray(map) && map.length >= 15 ? map.slice(0, 15) : DEFAULT_MAP.slice();
    notes = [];
    started = false;
    t0 = 0;
    on = true;

    if (bpmInput) bpmInput.value = String(bpm || 120);
    if (nameInput) nameInput.value = '';
    setTip('按第一个键开始计时');
    buildKeys();
    paintStat();
    if (layer) layer.classList.remove('is-hidden');

    document.addEventListener('keydown', onKeyDown, true);
    if (timer) clearInterval(timer);
    timer = setInterval(paintStat, 120);

    if (keysBox) {
      keysBox.removeEventListener('pointerdown', onPointerDown);
      keysBox.addEventListener('pointerdown', onPointerDown);
    }
    if (btnUndo) btnUndo.onclick = undo;
    if (btnClear) btnClear.onclick = clearAll;
    if (btnCancel) btnCancel.onclick = cancel;
    if (btnDone) btnDone.onclick = finish;

    setTimeout(() => nameInput && nameInput.focus(), 40);
  }

  return { open, close, isOpen, _hit: hit };
})();