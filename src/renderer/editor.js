'use strict';
/**
 * 曲谱编辑器（SkyStudio 风格）
 * · 卷帘所有时间吸附到 BPM 网格（十六分音符），音符间距与背景格严格对齐
 * · 左键点空格加音符 / 点音符删除；拖拽空白 = 移动播放头
 * · 右键拖出一段 = 选定区间并循环预览
 * · 按住空格拖动 = 平移视图；滚轮 = 以鼠标为锚点缩放；Ctrl+Z = 撤销
 * · 可直接编辑曲库里的已有曲谱，保存时覆盖原文件（首次覆盖前留 .bak）
 * · 关闭时若有未保存修改会先确认
 */
window.ScoreEditor = (() => {
  const $ = (id) => document.getElementById(id);
  const ROWS = 15;
  const PAD_L = 36;
  const MIN_BPM = 30;
  const MAX_BPM = 960; // 兼容 SkyStudio 曲谱里 315 / 720 等高 BPM 写法

  let layer = null;
  let els = null;
  let canvas = null;
  let ctx = null;
  let ro = null;
  let rafId = 0;

  const ed = {
    file: '',
    name: '',
    author: '',
    bpm: 120,
    // 保留原曲谱的 SkyStudio 元数据，保存时原样写回
    arrangedBy: '',
    transcribedBy: '',
    permission: '',
    isComposed: true,
    bitsPerPage: 16,
    pitch: 'C',
    pitchLevel: 0,
    // SkyStudio v3 / Sky Music Nightly 扩展字段，编辑已有谱时原样保留
    type: 'composed',
    reverb: false,
    data: null,
    sheetInstruments: null,
    rawColumns: null,
    origNotes: null,
    source: '',
    sourceRepository: '',
    notes: [],
    playhead: 0,
    playing: false,
    loop: false,
    scrollT: 0,
    span: 9000,
    keymap: [],
    lastWall: 0,
    selStart: -1,
    selEnd: -1,
    drag: null,
    dirty: false,
    history: [],
    spaceDown: false,
    spaceUsed: false,
    closing: false
  };

  let open_ = false;
  let clip = null; // { notes: [{dt, idx}], len }
  let toastTimer = 0;

  /* ───────── 网格 ───────── */
  function snapMs() {
    return Math.max(15, (60000 / (ed.bpm || 120)) / 4);
  }

  function snap(t) {
    const s = snapMs();
    return Math.round(t / s) * s;
  }

  /* ───────── 历史 ───────── */
  function snapshot() {
    return ed.notes.map((n) => ({ t: n.t, idx: n.idx }));
  }

  function pushHistory() {
    const s = snapshot();
    const top = ed.history[ed.history.length - 1];
    if (top && top.length === s.length && top.every((n, i) => n.t === s[i].t && n.idx === s[i].idx)) return;
    ed.history.push(s);
    if (ed.history.length > 200) ed.history.shift();
  }

  function undo() {
    if (ed.closing) return;
    const prev = ed.history.pop();
    if (!prev) {
      flashBtn(els.undo, '没有可撤销');
      return;
    }
    ed.notes = prev;
    changed();
    flashBtn(els.undo, '已撤销');
  }

  function flashBtn(btn, text) {
    if (!btn) return;
    if (!btn.dataset.label) btn.dataset.label = btn.textContent;
    btn.textContent = text;
    clearTimeout(btn._t);
    btn._t = setTimeout(() => { btn.textContent = btn.dataset.label; }, 1200);
  }

  function toast(msg) {
    const t = els && els.toast;
    if (!t) return;
    t.textContent = msg;
    t.classList.remove('is-hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.add('is-hidden'), 1400);
  }

  /* ───────── 选区 ───────── */
  function selRange() {
    if (ed.selStart < 0 || ed.selEnd <= ed.selStart) return null;
    return { a: ed.selStart, b: ed.selEnd };
  }

  function selectAll() {
    if (!ed.notes.length) return;
    let last = 0;
    for (const n of ed.notes) if (n.t > last) last = n.t;
    ed.selStart = 0;
    ed.selEnd = snap(last + snapMs());
    draw();
    toast('已全选');
  }

  function copySel(cut) {
    const r = selRange();
    if (!r) { toast('先用右键框选一段'); return false; }
    const picked = ed.notes.filter((n) => n.t >= r.a && n.t < r.b);
    if (!picked.length) { toast('选区里没有音符'); return false; }
    stopPlay();
    clip = {
      notes: picked.map((n) => ({ dt: n.t - r.a, idx: n.idx })),
      len: r.b - r.a,
      origin: r.a
    };
    if (cut) {
      pushHistory();
      ed.notes = ed.notes.filter((n) => n.t < r.a || n.t >= r.b);
      changed();
    }
    toast(`${cut ? '已剪切' : '已复制'} ${picked.length} 个音符 · ${(clip.len / 1000).toFixed(2)}s`);
    return true;
  }

  function pasteSel() {
    if (!clip || !clip.notes.length) { toast('剪贴板是空的'); return; }
    // 播放头就在复制起点时，默认接到原选区后面，方便一段段往后拼
    let at = snap(Math.max(0, ed.playhead));
    if (Math.abs(at - clip.origin) < 1) at = snap(clip.origin + clip.len);
    pushHistory();
    for (const c of clip.notes) ed.notes.push({ t: snap(at + c.dt), idx: c.idx });
    ed.selStart = at;
    ed.selEnd = snap(at + clip.len);
    clip.origin = at;
    ed.playhead = snap(at + clip.len);
    changed();
    els.time.textContent = (ed.playhead / 1000).toFixed(2) + 's';
    draw();
    toast(`已粘贴 ${clip.notes.length} 个音符 → ${(at / 1000).toFixed(2)}s`);
  }

  function deleteSel() {
    const r = selRange();
    if (!r) return false;
    const picked = ed.notes.filter((n) => n.t >= r.a && n.t < r.b);
    if (!picked.length) { toast('选区里没有音符'); return false; }
    pushHistory();
    ed.notes = ed.notes.filter((n) => n.t < r.a || n.t >= r.b);
    changed();
    toast(`已删除 ${picked.length} 个音符`);
    return true;
  }

  /* ───────── 构建 ───────── */
  function build() {
    if (layer) return;
    layer = document.createElement('section');
    layer.className = 'editor is-hidden';
    layer.id = 'editor';
    layer.setAttribute('role', 'dialog');
    layer.setAttribute('aria-modal', 'true');
    layer.innerHTML = [
      '<header class="ed-head">',
      '  <button class="ed-play" id="edPlay" aria-label="播放">',
      '    <svg id="edIcoPlay" viewBox="0 0 24 24" fill="currentColor"><path d="M9 6.4c0-.9 1-1.4 1.7-.9l7.6 5.1c.7.5.7 1.4 0 1.9l-7.6 5.1c-.7.5-1.7 0-1.7-.9z"/></svg>',
      '    <svg id="edIcoPause" class="is-hidden" viewBox="0 0 24 24" fill="currentColor"><rect x="7.4" y="5.8" width="3.4" height="12.4" rx="1.2"/><rect x="13.2" y="5.8" width="3.4" height="12.4" rx="1.2"/></svg>',
      '  </button>',
      '  <button class="ed-rew" id="edRew" aria-label="回到开头" title="回到开头：播放头归零">',
      '    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4.8 10.6A7.7 7.7 0 1 1 6.6 16.6"/><path d="M4.3 4.6v6.3h6.3"/></svg>',
      '  </button>',
      '  <span class="ed-sig" id="edSig">4/4</span>',
      '  <input class="ed-input" id="edName" placeholder="曲名" maxlength="60" />',
      '  <input class="ed-input" id="edAuthor" placeholder="作者" maxlength="40" />',
      '  <label class="ed-bpm">BPM <input class="ed-input ed-input--num" id="edBpm" type="number" min="30" max="960" value="120" /></label>',
      '  <span class="ed-spacer"></span>',
      '  <button class="mini-btn" id="edSave">保存</button>',
      '  <button class="mini-btn" id="edImport" aria-haspopup="menu">导入 ▾</button>',
      '  <button class="mini-btn" id="edExport" aria-haspopup="menu">导出 ▾</button>',
      '  <button class="icon-btn" id="edClose" aria-label="关闭">',
      '    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
      '  </button>',
      '</header>',
      '<div class="ed-roll-wrap"><canvas id="edRoll"></canvas><div class="ed-toast is-hidden" id="edToast"></div></div>',
      '<div class="ed-bottom">',
      '  <div class="ed-info">',
      '    <div class="ed-info-row"><span>Length</span><b id="edLen">0.0s</b></div>',
      '    <div class="ed-info-row"><span>Size</span><b id="edSize">0</b></div>',
      '    <div class="ed-info-row"><span>Grid</span><b id="edGrid">1/16</b></div>',
      '    <div class="ed-info-row"><span>BPM</span><b id="edBpmInfo">120</b></div>',
      '    <div class="ed-info-row"><span>Time</span><b id="edTime">0.00s</b></div>',
      '  </div>',
      '  <div class="ed-keys" id="edKeys"></div>',
      '  <div class="ed-acts">',
      '    <button class="mini-btn" id="edUndo">撤销</button>',
      '    <button class="mini-btn" id="edCopy">复制</button>',
      '    <button class="mini-btn" id="edPaste">粘贴</button>',
      '    <button class="mini-btn" id="edClear">清空</button>',
      '    <button class="mini-btn" id="edLoop">循环</button>',
      '    <button class="mini-btn" id="edZoomOut">缩小</button>',
      '    <button class="mini-btn" id="edZoomIn">放大</button>',
      '  </div>',
      '</div>',
      '<p class="ed-tip">左键加/删音符 · 拖拽空白移动播放头 · 右键框选 · Ctrl+C/X/V 复制剪切粘贴 · Delete 删除选区 · 空格拖动平移 · 滚轮缩放 · Ctrl+Z 撤销</p>',
      '<div class="ed-menu is-hidden" id="edMenuImport" role="menu">',
      '  <button class="ed-menu-item" data-act="import-midi" role="menuitem">导入 MIDI 文件…</button>',
      '  <button class="ed-menu-item" data-act="import-share" role="menuitem">导入分享码…</button>',
      '</div>',
      '<div class="ed-menu is-hidden" id="edMenuExport" role="menu">',
      '  <button class="ed-menu-item" data-act="export-json" role="menuitem">导出曲谱 JSON（另存为）</button>',
      '  <button class="ed-menu-item" data-act="export-midi" role="menuitem">导出 MIDI 文件…</button>',
      '  <button class="ed-menu-item" data-act="export-share" role="menuitem">生成分享码…</button>',
      '</div>',
    ].join('');
    document.body.appendChild(layer);

    canvas = $('edRoll');
    ctx = canvas.getContext('2d');

    els = {
      play: $('edPlay'), icoPlay: $('edIcoPlay'), icoPause: $('edIcoPause'), rew: $('edRew'),
      sig: $('edSig'), name: $('edName'), author: $('edAuthor'), bpm: $('edBpm'),
      save: $('edSave'), export: $('edExport'), importBtn: $('edImport'), close: $('edClose'),
      menuImport: $('edMenuImport'), menuExport: $('edMenuExport'),
      len: $('edLen'), size: $('edSize'), grid: $('edGrid'), bpmInfo: $('edBpmInfo'), time: $('edTime'),
      keys: $('edKeys'),
      undo: $('edUndo'), copy: $('edCopy'), paste: $('edPaste'), clear: $('edClear'), loop: $('edLoop'),
      zoomIn: $('edZoomIn'), zoomOut: $('edZoomOut'),
      toast: $('edToast')
    };

    els.close.addEventListener('click', close);
    els.play.addEventListener('click', togglePlay);
    els.rew.addEventListener('click', () => {
      ed.playhead = 0;
      ed.scrollT = 0;
      els.time.textContent = '0.00s';
      draw();
    });
    els.undo.addEventListener('click', undo);
    if (els.copy) els.copy.addEventListener('click', () => copySel(false));
    if (els.paste) els.paste.addEventListener('click', pasteSel);
    els.clear.addEventListener('click', () => {
      if (!ed.notes.length) return;
      pushHistory();
      ed.notes.length = 0;
      ed.selStart = -1;
      ed.selEnd = -1;
      changed();
    });
    els.loop.addEventListener('click', () => {
      ed.loop = !ed.loop;
      els.loop.classList.toggle('is-on', ed.loop);
    });
    els.zoomIn.addEventListener('click', () => { ed.span = Math.max(1500, ed.span * 0.7); draw(); });
    els.zoomOut.addEventListener('click', () => { ed.span = Math.min(40000, ed.span * 1.4); draw(); });
    els.save.addEventListener('click', () => doSave(false));
    if (els.export) els.export.addEventListener('click', (e) => { e.stopPropagation(); toggleEdMenu(els.export, els.menuExport); });
    if (els.importBtn) els.importBtn.addEventListener('click', (e) => { e.stopPropagation(); toggleEdMenu(els.importBtn, els.menuImport); });
    const onMenu = (e) => {
      const item = e.target.closest('.ed-menu-item');
      if (!item) return;
      closeEdMenu();
      const act = item.dataset.act;
      if (act === 'export-json') doSave(true);
      else if (act === 'export-midi') exportMidi();
      else if (act === 'export-share') exportShare();
      else if (act === 'import-midi') importMidi();
      else if (act === 'import-share') importShare();
    };
    if (els.menuImport) els.menuImport.addEventListener('click', onMenu);
    if (els.menuExport) els.menuExport.addEventListener('click', onMenu);
    document.addEventListener('mousedown', (e) => {
      if (!openMenu) return;
      if (openMenu.contains(e.target)) return;
      if ((els.export && els.export.contains(e.target)) || (els.importBtn && els.importBtn.contains(e.target))) return;
      closeEdMenu();
    });
    els.name.addEventListener('input', () => { ed.name = els.name.value; ed.dirty = true; });
    els.author.addEventListener('input', () => { ed.author = els.author.value; ed.dirty = true; });
    els.bpm.addEventListener('input', () => {
      const v = Math.max(MIN_BPM, Math.min(MAX_BPM, Number(els.bpm.value) || 120));
      ed.bpm = v;
      els.bpmInfo.textContent = String(v);
      const s = snapMs();
      for (const n of ed.notes) n.t = Math.round(n.t / s) * s;
      changed();
    });

    canvas.addEventListener('mousedown', onDown);
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);

    ro = new ResizeObserver(() => draw());
    ro.observe(canvas.parentElement);
  }

  /* ───────── 坐标 ───────── */
  function canvasSize() {
    return { w: canvas.clientWidth || 800, h: canvas.clientHeight || 360 };
  }

  function rowH(h) {
    return h / ROWS;
  }

  function xOf(t, w) {
    return PAD_L + ((t - ed.scrollT) / ed.span) * (w - PAD_L);
  }

  function tOf(x, w) {
    return ed.scrollT + ((x - PAD_L) / (w - PAD_L)) * ed.span;
  }

  function idxOf(y, h) {
    return Math.max(0, Math.min(ROWS - 1, Math.floor(y / rowH(h))));
  }

  function findNoteAt(t, idx) {
    const tol = Math.max(30, snapMs() / 2);
    for (let i = ed.notes.length - 1; i >= 0; i--) {
      const n = ed.notes[i];
      if (n.idx === idx && Math.abs(n.t - t) <= tol) return i;
    }
    return -1;
  }

  /* ───────── 交互 ───────── */
  function pos(e) {
    const r = canvas.getBoundingClientRect();
    return {
      x: e.clientX - r.left,
      y: e.clientY - r.top,
      w: canvas.clientWidth || 800,
      h: canvas.clientHeight || 360
    };
  }

  function onDown(e) {
    const { x, y, w, h } = pos(e);

    // 按住空格：任何时候都能平移视图
    if (ed.spaceDown) {
      ed.drag = { mode: 'pan', startX: x, scrollT0: ed.scrollT };
      canvas.classList.add('is-panning');
      return;
    }
    if (x < PAD_L) return;
    const idx = idxOf(y, h);
    const t = snap(Math.max(0, tOf(x, w)));

    if (e.button === 2) {
      ed.drag = { mode: 'select', startT: t };
      ed.selStart = t;
      ed.selEnd = t;
      draw();
      return;
    }
    if (e.button !== 0) return;

    const hitIdx = findNoteAt(t, idx);
    if (hitIdx >= 0) {
      pushHistory();
      ed.notes.splice(hitIdx, 1);
      changed();
      return;
    }
    ed.drag = { mode: 'seek', startX: x, startT: t, idx, moved: false };
  }

  function onMove(e) {
    if (!ed.drag) return;
    const { x, w } = pos(e);

    if (ed.drag.mode === 'pan') {
      const dx = x - ed.drag.startX;
      if (Math.abs(dx) > 2) ed.spaceUsed = true;
      ed.scrollT = Math.max(0, ed.drag.scrollT0 - (dx / (w - PAD_L)) * ed.span);
      draw();
      return;
    }

    const t = snap(Math.max(0, tOf(x, w)));
    if (ed.drag.mode === 'select') {
      ed.selStart = Math.min(ed.drag.startT, t);
      ed.selEnd = Math.max(ed.drag.startT, t);
      draw();
      return;
    }
    if (Math.abs(x - ed.drag.startX) > 4) {
      ed.drag.moved = true;
      ed.playhead = Math.max(0, t);
      els.time.textContent = (ed.playhead / 1000).toFixed(2) + 's';
      draw();
    }
  }

  function onUp() {
    if (!ed.drag) return;
    const drag = ed.drag;
    ed.drag = null;
    canvas.classList.remove('is-panning');

    if (drag.mode === 'pan') return;

    if (drag.mode === 'select') {
      if (ed.selEnd - ed.selStart < snapMs()) {
        ed.selStart = -1;
        ed.selEnd = -1;
      } else {
        ed.playhead = ed.selStart;
        if (!ed.playing) togglePlay();
      }
      draw();
      return;
    }

    if (!drag.moved) {
      pushHistory();
      ed.notes.push({ t: drag.startT, idx: drag.idx });
      if (typeof synth !== 'undefined') synth.play(drag.idx);
      changed();
    }
  }

  function onWheel(e) {
    e.preventDefault();
    const { x, w } = pos(e);
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      const d = e.deltaX || e.deltaY;
      ed.scrollT = Math.max(0, ed.scrollT + d * (ed.span / 700));
      draw();
      return;
    }
    // 以鼠标所在时间为锚点缩放
    const anchorX = Math.max(PAD_L, Math.min(w, x));
    const anchorT = tOf(anchorX, w);
    const before = ed.span;
    ed.span = Math.max(1500, Math.min(40000, ed.span * (e.deltaY > 0 ? 1.12 : 0.89)));
    if (ed.span !== before) {
      ed.scrollT = Math.max(0, anchorT - ((anchorX - PAD_L) / (w - PAD_L)) * ed.span);
    }
    draw();
  }

  /* ───────── 绘制 ───────── */
  function draw() {
    if (!ctx) return;
    const { w, h } = canvasSize();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    ctx.fillStyle = '#0b0b0c';
    ctx.fillRect(0, 0, w, h);

    const rh = rowH(h);

    for (let r = 0; r < ROWS; r++) {
      const group = Math.floor(r / 5);
      ctx.fillStyle = group % 2 === 0 ? 'rgba(255,255,255,0.022)' : 'rgba(255,255,255,0.008)';
      ctx.fillRect(PAD_L, r * rh, w - PAD_L, rh);
    }

    // 竖向网格：所有线都落在 snap 边界上，和音符完全对齐
    const step = snapMs();
    const pxPerStep = ((w - PAD_L) * step) / ed.span;
    const firstCol = Math.floor(ed.scrollT / step) * step;
    for (let t = firstCol; t <= ed.scrollT + ed.span + step; t += step) {
      const x = xOf(t, w);
      if (x < PAD_L || x > w) continue;
      const n = Math.round(t / step);
      const isBar = n % 16 === 0;
      const isBeat = n % 4 === 0;
      if (!isBar) {
        if (isBeat) { if (pxPerStep * 4 < 15) continue; }
        else if (pxPerStep < 11) continue;
      }
      ctx.strokeStyle = isBar
        ? 'rgba(255,255,255,0.24)'
        : isBeat
          ? 'rgba(255,255,255,0.10)'
          : 'rgba(255,255,255,0.032)';
      ctx.beginPath();
      ctx.moveTo(Math.round(x) + 0.5, 0);
      ctx.lineTo(Math.round(x) + 0.5, h);
      ctx.stroke();
    }

    // 选区
    if (ed.selStart >= 0 && ed.selEnd > ed.selStart) {
      const x0 = Math.max(PAD_L, xOf(ed.selStart, w));
      const x1 = Math.min(w, xOf(ed.selEnd, w));
      ctx.fillStyle = 'rgba(255,255,255,0.075)';
      ctx.fillRect(x0, 0, Math.max(0, x1 - x0), h);
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.beginPath();
      ctx.moveTo(x0 + 0.5, 0);
      ctx.lineTo(x0 + 0.5, h);
      ctx.moveTo(x1 - 0.5, 0);
      ctx.lineTo(x1 - 0.5, h);
      ctx.stroke();
    }

    // 横向行线
    for (let r = 1; r <= ROWS; r++) {
      const y = r * rh;
      const isGroup = r % 5 === 0;
      ctx.strokeStyle = isGroup ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.032)';
      ctx.beginPath();
      ctx.moveTo(PAD_L, Math.round(y) + 0.5);
      ctx.lineTo(w, Math.round(y) + 0.5);
      ctx.stroke();
    }

    // 音符
    const noteW = Math.max(5, Math.min(24, Math.min(rh * 0.7, pxPerStep * 0.86)));
    for (const n of ed.notes) {
      const x = xOf(n.t, w);
      if (x < PAD_L - noteW || x > w + noteW) continue;
      const y = n.idx * rh + rh / 2;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x, y - rh * 0.33, noteW, rh * 0.66, 2.5);
      else ctx.rect(x, y - rh * 0.33, noteW, rh * 0.66);
      ctx.fill();
    }

    // 播放头
    const px = xOf(ed.playhead, w);
    if (px >= PAD_L && px <= w) {
      ctx.strokeStyle = 'rgba(255,255,255,0.8)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, h);
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.moveTo(px - 4, 0);
      ctx.lineTo(px + 4, 0);
      ctx.lineTo(px, 6);
      ctx.closePath();
      ctx.fill();
      ctx.lineWidth = 1;
    }

    // 左侧键名 + 音名简谱
    ctx.font = '9px -apple-system, "Segoe UI", sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const showNote = rh >= 19 && typeof skyNoteInfo === 'function';
    for (let r = 0; r < ROWS; r++) {
      const key = (ed.keymap[r] || '').toUpperCase();
      if (!key) continue;
      const cy = r * rh + rh / 2;
      if (showNote) {
        ctx.fillStyle = 'rgba(255,255,255,0.42)';
        ctx.fillText(key, PAD_L - 8, cy - 4.5);
        const info = skyNoteInfo(r);
        ctx.font = '7px -apple-system, "Segoe UI", sans-serif';
        ctx.fillStyle = 'rgba(255,255,255,0.26)';
        ctx.fillText(`${info.name} ${info.jp}`, PAD_L - 8, cy + 5.5);
        ctx.font = '9px -apple-system, "Segoe UI", sans-serif';
      } else {
        ctx.fillStyle = 'rgba(255,255,255,0.34)';
        ctx.fillText(key, PAD_L - 8, cy);
      }
    }
    ctx.textAlign = 'left';
  }

  /* ───────── 播放 ───────── */
  function togglePlay() {
    if (ed.playing) { stopPlay(); return; }
    if (!ed.notes.length) {
      toast('还没有音符：点格子、按琴键，或从曲库打开一首');
      return;
    }
    if (ed.selStart >= 0 && (ed.playhead < ed.selStart || ed.playhead >= ed.selEnd)) {
      ed.playhead = ed.selStart;
    }
    ed.playing = true;
    ed.lastWall = performance.now();
    els.icoPlay.classList.add('is-hidden');
    els.icoPause.classList.remove('is-hidden');
    rafId = requestAnimationFrame(stepPlay);
  }

  function stopPlay() {
    ed.playing = false;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
    if (els) {
      els.icoPlay.classList.remove('is-hidden');
      els.icoPause.classList.add('is-hidden');
    }
  }

  function endTime() {
    if (ed.selStart >= 0 && ed.selEnd > ed.selStart) return ed.selEnd;
    let m = 0;
    for (const n of ed.notes) if (n.t > m) m = n.t;
    return m + 800;
  }

  function stepPlay() {
    if (!ed.playing) return;
    const now = performance.now();
    const dt = now - ed.lastWall;
    ed.lastWall = now;
    ed.playhead += dt;

    const t = ed.playhead;
    for (const n of ed.notes) {
      if (n.t >= t - dt && n.t < t) {
        if (typeof synth !== 'undefined') synth.play(n.idx);
      }
    }

    if (ed.playhead > ed.scrollT + ed.span * 0.86) {
      ed.scrollT = Math.max(0, ed.playhead - ed.span * 0.3);
    }
    els.time.textContent = (t / 1000).toFixed(2) + 's';
    draw();

    if (ed.playhead >= endTime()) {
      const hasSel = ed.selStart >= 0 && ed.selEnd > ed.selStart;
      if (hasSel || ed.loop) {
        ed.playhead = hasSel ? ed.selStart : 0;
        if (!hasSel) ed.scrollT = 0;
      } else {
        stopPlay();
        return;
      }
    }
    rafId = requestAnimationFrame(stepPlay);
  }

  let openMenu = null;
  function closeEdMenu() {
    if (els && els.menuImport) els.menuImport.classList.add('is-hidden');
    if (els && els.menuExport) els.menuExport.classList.add('is-hidden');
    openMenu = null;
  }
  function toggleEdMenu(btn, menu) {
    if (!btn || !menu) return;
    const was = openMenu === menu;
    closeEdMenu();
    if (was) return;
    menu.classList.remove('is-hidden');
    menu.style.position = 'fixed';
    menu.style.left = '0px';
    menu.style.top = '0px';
    const br = btn.getBoundingClientRect();
    const mr = menu.getBoundingClientRect();
    menu.style.left = Math.round(Math.max(8, Math.min(window.innerWidth - mr.width - 8, br.right - mr.width))) + 'px';
    menu.style.top = Math.round(br.bottom + 6) + 'px';
    openMenu = menu;
  }

  /* ───────── MIDI / 分享码 ───────── */
  async function exportMidi() {
    if (!ed.notes.length) { toast('还没有音符'); return; }
    if (ed.playing) stopPlay();
    const name = (els.name.value || '').trim() || '新曲谱';
    let res;
    try {
      res = await sky.score.exportMidi({ notes: ed.notes.map((n) => ({ t: n.t, idx: n.idx })), bpm: ed.bpm, name });
    } catch (e) {
      res = { ok: false, error: String((e && e.message) || e) };
    }
    if (res && res.ok) toast(`已导出 MIDI · ${res.noteCount} 个音符`);
    else if (res && !res.canceled) toast('导出失败：' + (res.error || '未知错误'));
  }

  async function exportShare() {
    if (!ed.notes.length) { toast('还没有音符'); return; }
    if (ed.playing) stopPlay();
    try {
      const code = await ShareCode.encode({
        name: (els.name.value || '').trim() || '未命名曲谱',
        author: (els.author.value || '').trim(),
        bpm: ed.bpm,
        notes: ed.notes,
      });
      await SkyDialog.showCode({
        title: '曲谱分享码',
        code,
        tip: `已生成 ${code.length} 字符的分享码，复制发给好友；在曲库右键「导入分享码…」或这里「导入 → 导入分享码…」粘贴即可还原。`,
      });
    } catch (e) {
      toast('生成失败：' + ((e && e.message) || e));
    }
  }

  async function importMidi(file) {
    let res;
    try {
      res = await sky.score.importMidi(file || undefined);
    } catch (e) {
      res = { ok: false, error: String((e && e.message) || e) };
    }
    if (!res || !res.ok) {
      if (res && !res.canceled) toast('导入失败：' + (res.error || '未知错误'));
      return;
    }
    const done = await loadExternal({ name: res.name, author: '', bpm: res.bpm, notes: res.notes });
    if (!done) return;
    toast(`已导入 MIDI：${res.mapped} 个音 · 整体移调 ${res.shift >= 0 ? '+' : ''}${res.shift} 半音` + (res.dropped ? ` · 丢弃 ${res.dropped} 个键外音` : ''));
  }

  async function importShare() {
    if (!window.SkyDialog) return;
    const code = await SkyDialog.askShareCode();
    if (!code) return;
    try {
      const sc = await ShareCode.decode(code);
      const done = await loadExternal(sc);
      if (done) toast(`已导入分享码：《${sc.name}》${sc.notes.length} 个音符`);
    } catch (e) {
      toast('分享码无效：' + ((e && e.message) || e));
    }
  }

  /** 外部来源（MIDI / 分享码）载入编辑器；有未保存内容时先确认 */
  async function loadExternal({ name, author, bpm, notes }) {
    if (!notes || !notes.length) { toast('没有可用的音符'); return false; }
    if (open_ && ed.dirty && ed.notes.length) {
      let r = null;
      try {
        r = await sky.app.confirm({
          type: 'warning',
          title: '替换当前曲谱',
          message: '当前曲谱还有未保存的修改，导入会替换编辑器里的内容',
          detail: '',
          buttons: ['继续导入', '取消'],
          defaultId: 1,
          cancelId: 1,
        });
      } catch (_) {
        r = { index: 1 };
      }
      if (!r || r.index !== 0) return false;
    }
    stopPlay();
    ed.file = '';
    ed.name = name || '';
    ed.author = author || '';
    ed.arrangedBy = '';
    ed.transcribedBy = '';
    ed.permission = '';
    ed.isComposed = true;
    ed.bitsPerPage = 16;
    ed.pitch = 'C';
    ed.pitchLevel = 0;
    ed.type = 'composed';
    ed.reverb = false;
    ed.data = null;
    ed.sheetInstruments = null;
    ed.rawColumns = null;
    ed.origNotes = null;
    ed.source = '';
    ed.sourceRepository = '';
    ed.bpm = Math.max(MIN_BPM, Math.min(MAX_BPM, Number(bpm) || 120));
    const s = snapMs();
    const seen = new Set();
    const list = [];
    for (const n of notes) {
      const t = Math.round(Math.max(0, Number(n.t) || 0) / s) * s;
      const idx = Math.round(Number(n.idx));
      if (!Number.isFinite(t) || !(idx >= 0 && idx <= 14)) continue;
      const key = t + ':' + idx;
      if (seen.has(key)) continue;
      seen.add(key);
      list.push({ t, idx });
    }
    if (!list.length) { toast('没有可用的音符'); return false; }
    list.sort((a, b) => a.t - b.t);
    ed.notes = list;
    ed.selStart = -1;
    ed.selEnd = -1;
    ed.history.length = 0;
    ed.playhead = 0;
    ed.scrollT = 0;
    let last = 0;
    for (const n of list) if (n.t > last) last = n.t;
    ed.span = Math.max(6000, Math.min(15000, (last || 9000) * 0.22));
    els.name.value = ed.name;
    els.author.value = ed.author;
    els.bpm.value = String(ed.bpm);
    els.bpmInfo.textContent = String(ed.bpm);
    els.save.textContent = '保存副本';
    ed.dirty = true;
    renderKeys();
    changed();
    draw();
    return true;
  }

  /* ───────── 琴键 ───────── */
  function renderKeys() {
    const frag = document.createDocumentFragment();
    for (let i = 0; i < ROWS; i++) {
      const b = document.createElement('button');
      b.className = 'ed-key';
      b.dataset.idx = String(i);
      let noteHtml = '';
      if (typeof skyNoteInfo === 'function') {
        const info = skyNoteInfo(i);
        noteHtml = `<span class="ed-key-note" title="音名 ${info.name} · 简谱 ${info.jp}">${info.name} · ${info.jp}</span>`;
      }
      b.innerHTML = `<span class="ed-key-char">${ed.keymap[i] || '—'}</span><span class="ed-key-num">${i + 1}</span>${noteHtml}`;
      b.addEventListener('click', () => hit(i));
      frag.appendChild(b);
    }
    els.keys.textContent = '';
    els.keys.appendChild(frag);
  }

  /** 同一位置再按一次 = 撤销刚录的音符 */
  function hit(idx) {
    if (ed.closing) return;
    if (typeof synth !== 'undefined') synth.play(idx);
    const tol = Math.max(30, snapMs() / 2);
    const at = snap(ed.playhead);
    const exist = ed.notes.findIndex((n) => n.idx === idx && Math.abs(n.t - at) <= tol);

    const node = els.keys.children[idx];
    if (node) {
      node.classList.add(exist >= 0 ? 'is-undo' : 'is-hit');
      setTimeout(() => node && node.classList.remove('is-hit', 'is-undo'), 150);
    }

    pushHistory();
    if (exist >= 0) ed.notes.splice(exist, 1);
    else ed.notes.push({ t: at, idx });
    changed();
  }

  function changed() {
    ed.notes.sort((a, b) => a.t - b.t);
    ed.dirty = true;
    els.size.textContent = String(ed.notes.length);
    els.len.textContent = (ed.notes.length ? endTime() / 1000 : 0).toFixed(1) + 's';
    draw();
    updateTitle();
  }

  function updateTitle() {
    if (!els) return;
    els.name.setAttribute('placeholder', ed.dirty ? '曲名 · 未保存' : '曲名');
  }

  /* ───────── 保存 / 导出 ───────── */
  const SKY_PITCHES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
  const SKY_PITCH_ALIAS = { 'C#': 'Db', 'D#': 'Eb', 'F#': 'Gb', 'G#': 'Ab', 'A#': 'Bb' };

  function normalizeSkyPitch(raw) {
    if (raw === null || raw === undefined) return '';
    let s = String(raw).trim();
    if (!s) return '';
    s = s.replace(/♭/g, 'b').replace(/♯/g, '#');
    if (/^[b#][A-Ga-g]$/.test(s)) s = s[1].toUpperCase() + s[0]; // ♭D → bD → Db，♯F → #F → F#
    if (SKY_PITCHES.includes(s)) return s;
    if (SKY_PITCH_ALIAS[s]) return SKY_PITCH_ALIAS[s];
    const canon = s[0].toUpperCase() + s.slice(1).toLowerCase();
    if (SKY_PITCHES.includes(canon)) return canon;
    return SKY_PITCH_ALIAS[canon] || '';
  }

  function defaultSheetInstrument(name) {
    return { name: name || 'Piano', volume: 100, pitch: '', visible: true, icon: 'circle', alias: '', muted: false, reverbOverride: null };
  }

  function buildSheetInstruments() {
    if (Array.isArray(ed.sheetInstruments) && ed.sheetInstruments.length) {
      return ed.sheetInstruments.map((it, i) => {
        if (typeof it === 'string') {
          const obj = defaultSheetInstrument(it);
          obj.icon = ['circle', 'triangle', 'square'][i % 3] || 'circle';
          return obj;
        }
        if (it && typeof it === 'object') return { ...defaultSheetInstrument(it.name || 'Piano'), ...it };
        return defaultSheetInstrument('Piano');
      });
    }
    return [defaultSheetInstrument('Piano')];
  }

  /** 生成 v3 columns 网格：每列 [tempoChanger, [[键位, 层十六进制], ...]] */
  function buildV3Columns(songNotes, bpm) {
    if (!songNotes.length) return [];
    const base = 60000 / (bpm > 0 ? bpm : 120);
    const make = (step, tempo) => {
      const cells = new Map();
      let maxCol = 0;
      for (const n of songNotes) {
        const m = /Key(\d+)$/.exec(n.key);
        if (!m) continue;
        const idx = Number(m[1]);
        const col = Math.max(0, Math.round(n.time / step));
        if (col > maxCol) maxCol = col;
        let arr = cells.get(col);
        if (!arr) { arr = []; cells.set(col, arr); }
        if (!arr.includes(idx)) arr.push(idx);
      }
      const cols = [];
      for (let i = 0; i <= maxCol; i++) {
        const arr = cells.get(i) || [];
        arr.sort((a, b) => a - b);
        cols.push([tempo, arr.map((idx) => [idx, '1'])]);
      }
      return cols;
    };
    // 优先 1 倍列宽（与样本一致）；落在 1/4 细分网格时用 2 号速度倍率 1/4，保证时间精确
    const fits = (step) => songNotes.every((n) => Math.abs(n.time - Math.round(n.time / step) * step) <= 1.6);
    if (fits(base)) return make(base, 0);
    return make(base / 4, 2);
  }

  /** 导出为 SkyStudio / Sky Music Nightly 兼容 JSON：顶层数组 + v3 columns + 1Key{n} */
  function buildJson(name) {
    const seen = new Set();
    const songNotes = [];
    ed.notes
      .slice()
      .sort((a, b) => a.t - b.t || a.idx - b.idx)
      .forEach((n) => {
        const idx = Math.round(Number(n.idx));
        if (!Number.isFinite(idx) || idx < 0 || idx > 14) return;
        const time = Math.max(0, Math.round(Number(n.t) || 0));
        const uid = time + ':' + idx;
        if (seen.has(uid)) return;
        seen.add(uid);
        songNotes.push({ time, key: '1Key' + idx });
      });
    const bpm = Math.max(MIN_BPM, Math.min(MAX_BPM, Math.round(Number(ed.bpm) || 120)));
    let pitch = normalizeSkyPitch(ed.pitch);
    let pitchLevel = Number.isFinite(Number(ed.pitchLevel)) ? Math.round(Number(ed.pitchLevel)) : 0;
    if (pitch) pitchLevel = Math.max(0, SKY_PITCHES.indexOf(pitch));
    else if (pitchLevel >= 0 && pitchLevel < SKY_PITCHES.length) pitch = SKY_PITCHES[pitchLevel];
    else { pitch = SKY_PITCHES[0]; pitchLevel = 0; }

    // 原谱未改音符时保留原始 columns（保留原谱速度倍率、延音等信息）
    let columns = null;
    const orig = ed.origNotes;
    if (Array.isArray(orig) && orig.length === songNotes.length && Array.isArray(ed.rawColumns) && ed.rawColumns.length) {
      let same = true;
      for (let i = 0; i < orig.length; i++) {
        const m = /^1Key(\d+)$/.exec(songNotes[i].key);
        if (!m || orig[i].time !== songNotes[i].time || Number(m[1]) !== orig[i].idx) { same = false; break; }
      }
      if (same) columns = JSON.parse(JSON.stringify(ed.rawColumns));
    }
    if (!columns) columns = buildV3Columns(songNotes, bpm);

    const isComposed = ed.isComposed !== false;
    const srcData = ed.data && typeof ed.data === 'object' && !Array.isArray(ed.data) ? ed.data : {};
    const data = { isComposed, isComposedVersion: isComposed, appName: 'Sky', ...srcData };
    const sheet = {
      name,
      author: (els.author.value || '').trim(),
      arrangedBy: ed.arrangedBy || '',
      transcribedBy: ed.transcribedBy || '',
      permission: ed.permission || '',
      type: ed.type || 'composed',
      bpm,
      pitch,
      version: 3,
      data,
      reverb: ed.reverb === true,
      instruments: buildSheetInstruments(),
      columns,
      pitchLevel,
      isComposed,
      bitsPerPage: Number(ed.bitsPerPage) || 16,
      isEncrypted: false,
      songNotes
    };
    if (ed.source) sheet.source = ed.source;
    if (ed.sourceRepository) sheet.sourceRepository = ed.sourceRepository;
    return JSON.stringify([sheet], null, 2);
  }

  async function doSave(forceAs) {
    if (ed.closing) return false;
    const name = (els.name.value || '').trim() || '新曲谱';
    if (!ed.notes.length) {
      flashBtn(els.save, '没有音符');
      return false;
    }
    const json = buildJson(name);

    if (!forceAs && ed.file) {
      const res = await sky.score.saveTo({ json, file: ed.file });
      if (res && res.ok) {
        ed.dirty = false;
        ed.name = name;
        els.name.value = name;
        flashBtn(els.save, '已保存');
        updateTitle();
        return true;
      }
      flashBtn(els.save, res && res.error ? '原文件失效' : '保存失败');
      // 原文件没了就自动退回另存
      ed.file = '';
      els.save.textContent = '保存副本';
    }

    const res = await sky.score.saveAs({ json, name });
    if (res && res.ok) {
      ed.file = res.file || ed.file;
      ed.dirty = false;
      ed.name = name;
      els.name.value = name;
      flashBtn(els.save, '已保存');
      updateTitle();
      return true;
    }
    if (res && res.canceled) return false;
    flashBtn(els.save, '保存失败');
    return false;
  }

  /* ───────── 键盘 ───────── */
  function inField(el) {
    const tag = String((el && el.tagName) || '').toLowerCase();
    return tag === 'input' || tag === 'textarea' || !!(el && el.isContentEditable);
  }

  function onKeyDown(e) {
    if (!open_) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      if (openMenu) {
        closeEdMenu();
        return;
      }
      close();
      return;
    }
    if (inField(e.target)) return;

    if (e.ctrlKey || e.metaKey) {
      const k = String(e.key || '').toLowerCase();
      if (k === 'z') { e.preventDefault(); undo(); return; }
      if (k === 'y') { e.preventDefault(); undo(); return; }
      if (k === 's') { e.preventDefault(); doSave(false); return; }
      if (k === 'c') { e.preventDefault(); copySel(false); return; }
      if (k === 'x') { e.preventDefault(); copySel(true); return; }
      if (k === 'v') { e.preventDefault(); pasteSel(); return; }
      if (k === 'a') { e.preventDefault(); selectAll(); return; }
      return;
    }
    if (e.altKey) return;

    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (selRange()) { e.preventDefault(); deleteSel(); }
      return;
    }

    if (e.code === 'Space') {
      e.preventDefault();
      if (!ed.spaceDown) {
        ed.spaceDown = true;
        ed.spaceUsed = false;
        canvas.classList.add('is-pan-ready');
      }
      return;
    }

    const k = String(e.key || '').toLowerCase();
    const idx = ed.keymap.findIndex((x) => String(x).toLowerCase() === k);
    if (idx < 0) return;
    e.preventDefault();
    if (e.repeat) return;
    hit(idx);
  }

  function onKeyUp(e) {
    if (!open_) return;
    if (e.code !== 'Space') return;
    if (!ed.spaceDown) return;
    ed.spaceDown = false;
    canvas.classList.remove('is-pan-ready');
    if (!ed.spaceUsed && !inField(e.target)) togglePlay();
    ed.spaceUsed = false;
  }

  /* ───────── 开关 ───────── */
  function resetCommon() {
    try { if (window.__sky && window.__sky.exitCompact) window.__sky.exitCompact(); } catch (_) {}
    closeEdMenu();
    ed.playhead = 0;
    ed.scrollT = 0;
    ed.span = 9000;
    ed.loop = false;
    ed.selStart = -1;
    ed.selEnd = -1;
    ed.drag = null;
    ed.history.length = 0;
    ed.dirty = false;
    ed.closing = false;
    ed.spaceDown = false;
    ed.spaceUsed = false;
    stopPlay();
    els.grid.textContent = '1/16';
    els.loop.classList.remove('is-on');
    els.icoPlay.classList.remove('is-hidden');
    els.icoPause.classList.add('is-hidden');
    els.time.textContent = '0.00s';
  }

  /** 新建空白曲谱 */
  function open(scoreName, keymap) {
    build();
    open_ = true;
    resetCommon();
    ed.file = '';
    ed.keymap = (keymap || []).slice();
    ed.name = scoreName || '';
    ed.author = '';
    ed.arrangedBy = '';
    ed.transcribedBy = '';
    ed.permission = '';
    ed.isComposed = true;
    ed.bitsPerPage = 16;
    ed.pitch = 'C';
    ed.pitchLevel = 0;
    ed.type = 'composed';
    ed.reverb = false;
    ed.data = null;
    ed.sheetInstruments = null;
    ed.rawColumns = null;
    ed.origNotes = null;
    ed.source = '';
    ed.sourceRepository = '';
    ed.bpm = 120;
    ed.notes = [];
    els.name.value = ed.name;
    els.author.value = '';
    els.bpm.value = '120';
    els.bpmInfo.textContent = '120';
    els.save.textContent = '保存';
    renderKeys();
    changed();
    ed.dirty = false;
    updateTitle();
    layer.classList.remove('is-hidden');
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('keyup', onKeyUp, true);
    setTimeout(draw, 40);
  }

  /** 打开曲库里的已有曲谱进行编辑 */
  function openFromScore(meta, notesFlat, keymap) {
    build();
    open_ = true;
    resetCommon();

    const list = [];
    const seen = new Set();
    const orig = [];
    for (let i = 0; i < notesFlat.length; i += 3) {
      const rawT = Number(notesFlat[i]);
      const rawIdx = Math.round(Number(notesFlat[i + 1]));
      if (Number.isFinite(rawT) && Number.isFinite(rawIdx)) orig.push({ time: Math.round(rawT), idx: rawIdx });
      const t = snapTo(notesFlat[i], meta && meta.bpm);
      const idx = notesFlat[i + 1];
      if (!Number.isFinite(t) || !Number.isFinite(idx)) continue;
      const key = t + ':' + idx;
      if (seen.has(key)) continue;
      seen.add(key);
      list.push({ t, idx });
    }
    list.sort((a, b) => a.t - b.t);
    orig.sort((a, b) => a.time - b.time || a.idx - b.idx);

    ed.file = (meta && meta.file) || '';
    ed.keymap = (keymap || []).slice();
    ed.name = (meta && meta.name) || '';
    ed.author = (meta && meta.author) || '';
    ed.arrangedBy = (meta && meta.arrangedBy) || '';
    ed.transcribedBy = (meta && meta.transcribedBy) || '';
    ed.permission = (meta && meta.permission) || '';
    ed.isComposed = !(meta && meta.isComposed === false);
    ed.bitsPerPage = Number(meta && meta.bitsPerPage) || 16;
    ed.type = (meta && meta.type) || 'composed';
    ed.reverb = !!(meta && meta.reverb);
    ed.data = meta && meta.data && typeof meta.data === 'object' ? JSON.parse(JSON.stringify(meta.data)) : null;
    ed.sheetInstruments = meta && Array.isArray(meta.sheetInstruments) ? JSON.parse(JSON.stringify(meta.sheetInstruments)) : null;
    ed.rawColumns = meta && Array.isArray(meta.rawColumns) ? meta.rawColumns : null;
    ed.origNotes = orig;
    ed.source = (meta && meta.source) || '';
    ed.sourceRepository = (meta && meta.sourceRepository) || '';
    ed.pitch = normalizeSkyPitch(meta && meta.pitch);
    ed.pitchLevel = Number.isFinite(Number(meta && meta.pitchLevel)) ? Math.round(Number(meta.pitchLevel)) : NaN;
    if (ed.pitch) ed.pitchLevel = Math.max(0, SKY_PITCHES.indexOf(ed.pitch));
    else if (ed.pitchLevel >= 0 && ed.pitchLevel < SKY_PITCHES.length) ed.pitch = SKY_PITCHES[ed.pitchLevel];
    else { ed.pitch = SKY_PITCHES[0]; ed.pitchLevel = 0; }
    ed.bpm = Math.max(MIN_BPM, Math.min(MAX_BPM, Number(meta && meta.bpm) || 120));
    ed.notes = list;

    let last = 0;
    for (const n of list) if (n.t > last) last = n.t;
    ed.span = Math.max(6000, Math.min(15000, (last || 9000) * 0.22));

    els.name.value = ed.name;
    els.author.value = ed.author;
    els.bpm.value = String(ed.bpm);
    els.bpmInfo.textContent = String(ed.bpm);
    els.save.textContent = ed.file ? '保存' : '保存副本';

    renderKeys();
    changed();
    ed.dirty = false;
    updateTitle();
    layer.classList.remove('is-hidden');
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('keyup', onKeyUp, true);
    setTimeout(draw, 40);
    return list.length;
  }

  function snapTo(t, bpm) {
    const s = Math.max(15, (60000 / (bpm > 20 && bpm <= MAX_BPM ? bpm : 120)) / 4);
    return Math.round(Number(t) / s) * s;
  }

  /** 关闭：有未保存修改先确认 */
  async function close() {
    if (!open_ || ed.closing) return;
    const hasWork = ed.notes.length > 0 || ed.name.trim() || ed.author.trim();
    if (ed.dirty && hasWork) {
      ed.closing = true;
      stopPlay();
      let r = null;
      try {
        r = await sky.app.confirm({
          type: 'warning',
          title: '未保存的曲谱',
          message: `《${ed.name || '未命名'}》还有未保存的修改`,
          detail: '直接退出会丢失这些修改。',
          buttons: ['保存并退出', '不保存退出', '取消'],
          defaultId: 0,
          cancelId: 2
        });
      } catch (_) {
        r = { index: 2 };
      }
      ed.closing = false;
      if (!r || r.index === 2) return;
      if (r.index === 0) {
        const ok = await doSave(false);
        if (!ok) return;
      }
    }
    doClose();
  }

  function doClose() {
    open_ = false;
    ed.closing = false;
    closeEdMenu();
    stopPlay();
    document.removeEventListener('keydown', onKeyDown, true);
    document.removeEventListener('keyup', onKeyUp, true);
    if (layer) layer.classList.add('is-hidden');
  }

  function isOpen() {
    return open_;
  }

  function isDirty() {
    return open_ && ed.dirty;
  }

  /** 调试用：铺一段示例音符 */
  function seedDemo() {
    const seq = [0, 2, 4, 6, 8, 10, 12, 9, 7, 5, 3, 1, 2, 4, 6, 8];
    const s = snapMs();
    ed.notes = seq.map((idx, i) => ({ t: i * s * 2, idx }));
    ed.history.length = 0;
    changed();
    ed.dirty = false;
    updateTitle();
  }

  return { open, openFromScore, close, isOpen, isDirty, seedDemo, importMidi, exportMidi, exportShare, importShare, loadExternal };
})();
