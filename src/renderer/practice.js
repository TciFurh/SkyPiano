'use strict';
/**
 * 练习模式（SkyStudio 风格）
 * · 同一时刻的多个音符合并成一个「组」，组内所有键都要按下才算过
 * · 按错时在琴键上直接标红，跳过以组为单位
 * · 琴键只建一次 DOM，之后只切 class —— 连续按键不会因为重建节点而卡顿或丢事件
 */
window.PracticeMode = (() => {
  const $ = (id) => document.getElementById(id);
  const COLS = 5;
  const ROWS = 3;
  const PAGE = 24;
  const CHORD_MS = 95; // 同一时刻判定阈值：太紧会把和弦拆成两次单击

  const PLAY_SVG = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M9 6.4c0-.9 1-1.4 1.7-.9l7.6 5.1c.7.5.7 1.4 0 1.9l-7.6 5.1c-.7.5-1.7 0-1.7-.9z"/></svg>';
  const PAUSE_SVG = '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="7.4" y="5.8" width="3.4" height="12.4" rx="1.2"/><rect x="13.2" y="5.8" width="3.4" height="12.4" rx="1.2"/></svg>';

  let layer = null;
  let els = null;
  let st = null;
  let demoTimer = null;

  function build() {
    if (layer) return;
    layer = document.createElement('section');
    layer.className = 'practice is-hidden';
    layer.id = 'practice';
    layer.setAttribute('role', 'dialog');
    layer.setAttribute('aria-modal', 'true');
    layer.innerHTML = [
      '<header class="pr-head">',
      '  <button class="pr-play" id="prPlay" aria-label="播放示范" title="播放 / 停止示范">',
      PLAY_SVG,
      '  </button>',
      '  <span class="pr-title" id="prName"></span>',
      '  <span class="pr-page" id="prPage">P1/1</span>',
      '  <span class="pr-acc" id="prAcc"></span>',
      '  <button class="icon-btn" id="prClose" aria-label="退出练习">',
      '    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
      '  </button>',
      '</header>',
      '<div class="pr-score" id="prScore"></div>',
      '<div class="pr-bottom">',
      '  <div class="pr-info">',
      '    <div class="pr-info-row"><span>Length</span><b id="prLen">—</b></div>',
      '    <div class="pr-info-row"><span>Size</span><b id="prSize">—</b></div>',
      '    <div class="pr-info-row"><span>BPM</span><b id="prBpm">—</b></div>',
      '    <div class="pr-info-row"><span>Progress</span><b id="prProg">0 / 0</b></div>',
      '    <div class="pr-big" id="prBig"></div>',
      '  </div>',
      '  <div class="pr-keys" id="prKeys"></div>',
      '  <div class="pr-side">',
      '    <button class="mini-btn" id="prRestart">重来</button>',
      '    <button class="mini-btn" id="prSkip">跳过</button>',
      '    <button class="mini-btn" id="prDemo">示范</button>',
      '    <button class="mini-btn" id="prStat">统计</button>',
      '    <button class="mini-btn" id="prPrev">上一页</button>',
      '    <button class="mini-btn" id="prNext">下一页</button>',
      '  </div>',
      '</div>',
      '<p class="pr-tip">同时亮起的多个键要一起按 · Esc 退出 · 按错在琴键上标红，不扣进度</p>',
      '<div class="pr-report is-hidden" id="prReport">',
      '  <div class="pr-report-card" id="prReportCard"></div>',
      '</div>'
    ].join('');
    document.body.appendChild(layer);

    els = {
      name: $('prName'), page: $('prPage'), acc: $('prAcc'), score: $('prScore'),
      len: $('prLen'), size: $('prSize'), bpm: $('prBpm'), prog: $('prProg'), big: $('prBig'),
      keys: $('prKeys'), play: $('prPlay'), close: $('prClose'),
      restart: $('prRestart'), skip: $('prSkip'), demo: $('prDemo'), stat: $('prStat'),
      prev: $('prPrev'), next: $('prNext'),
      report: $('prReport'), reportCard: $('prReportCard')
    };

    els.close.addEventListener('click', close);
    els.restart.addEventListener('click', () => {
      if (!st) return;
      stopDemo();
      hideReport();
      st.i = 0; st.correct = 0; st.wrong = 0; st.page = 0;
      st.pressed.clear();
      st.errors.length = 0;
      st.wrongKeys.clear();
      st.startWall = performance.now();
      renderScore(true);
      render();
    });
    els.skip.addEventListener('click', () => {
      if (!st) return;
      stopDemo();
      st.i = Math.min(st.i + 1, st.groups.length);
      st.pressed.clear();
      syncPage();
      render();
      if (st.i >= st.groups.length) finish();
    });
    els.demo.addEventListener('click', toggleDemo);
    els.play.addEventListener('click', toggleDemo);
    els.stat.addEventListener('click', () => {
      if (!st) return;
      if (els.report.classList.contains('is-hidden')) showReport(false);
      else hideReport();
    });
    els.prev.addEventListener('click', () => { if (st) { st.page = Math.max(0, st.page - 1); renderScore(true); render(); } });
    els.next.addEventListener('click', () => { if (st) { st.page = Math.min(st.maxPage, st.page + 1); renderScore(true); render(); } });
  }

  /** 把同一时刻的音符合并成组 */
  function groupNotes(notes) {
    const groups = [];
    for (const n of notes) {
      const last = groups[groups.length - 1];
      if (last && n.t - last.t <= CHORD_MS) {
        if (!last.idxs.includes(n.idx)) last.idxs.push(n.idx);
      } else {
        groups.push({ t: n.t, idxs: [n.idx] });
      }
    }
    return groups;
  }

  function buildChunks(groups, bpm) {
    const beat = bpm > 20 && bpm < 400 ? 60000 / bpm : 700;
    const span = Math.max(280, beat * 2);
    const chunks = [];
    let cur = null;
    for (const g of groups) {
      const ci = Math.floor(g.t / span);
      if (!cur || cur.ci !== ci) {
        if (cur) chunks.push(cur);
        cur = { ci, t0: ci * span, t1: (ci + 1) * span, idxs: [] };
      }
      for (const idx of g.idxs) if (!cur.idxs.includes(idx)) cur.idxs.push(idx);
    }
    if (cur) chunks.push(cur);
    return { chunks, span };
  }

  function syncPage() {
    if (!st) return;
    const c = st.chunkOf[Math.min(st.i, st.groups.length - 1)] || 0;
    st.page = Math.max(0, Math.min(st.maxPage, Math.floor(c / PAGE)));
  }

  /* ───────── 乐谱块：同页不重建 ───────── */
  function renderScore(force) {
    const start = st.page * PAGE;
    if (force || st.renderedPage !== st.page || !st.chunkNodes) {
      const frag = document.createDocumentFragment();
      const nodes = [];
      for (let k = 0; k < PAGE; k++) {
        const ci = start + k;
        const chunk = st.chunks[ci];
        const cell = document.createElement('div');
        cell.className = 'pr-chunk';
        if (!chunk) {
          cell.classList.add('is-blank');
        } else {
          const dots = document.createElement('div');
          dots.className = 'pr-dots';
          for (let d = 0; d < ROWS * COLS; d++) {
            const dot = document.createElement('i');
            dot.className = 'pr-dot' + (chunk.idxs.includes(d) ? ' is-on' : '');
            dots.appendChild(dot);
          }
          cell.appendChild(dots);
        }
        nodes.push(cell);
        frag.appendChild(cell);
      }
      els.score.textContent = '';
      els.score.appendChild(frag);
      st.chunkNodes = nodes;
      st.renderedPage = st.page;
    }
    const curChunk = st.chunkOf[Math.min(st.i, st.groups.length - 1)];
    for (let k = 0; k < PAGE; k++) {
      const node = st.chunkNodes[k];
      if (!node) continue;
      const ci = start + k;
      node.classList.toggle('is-cur', ci === curChunk && st.i < st.groups.length);
      node.classList.toggle('is-done', ci < curChunk);
    }
  }

  /* ───────── 琴键：只建一次 ───────── */
  function buildKeys() {
    const frag = document.createDocumentFragment();
    const nodes = [];
    for (let i = 0; i < ROWS * COLS; i++) {
      const b = document.createElement('div');
      b.className = 'pr-pkey';
      b.dataset.idx = String(i);
      const ch = document.createElement('span');
      ch.className = 'pr-pkey-char';
      ch.textContent = st.keymap[i] || '—';
      const num = document.createElement('span');
      num.className = 'pr-pkey-num';
      num.textContent = String(i + 1);
      b.append(ch, num);
      if (typeof skyNoteInfo === 'function') {
        const info = skyNoteInfo(i);
        const nn = document.createElement('span');
        nn.className = 'pr-pkey-note';
        nn.textContent = `${info.name} · ${info.jp}`;
        b.appendChild(nn);
      }
      nodes.push(b);
      frag.appendChild(b);
    }
    els.keys.textContent = '';
    els.keys.appendChild(frag);
    return nodes;
  }

  function paintKeys() {
    if (!st.keyNodes) st.keyNodes = buildKeys();
    const cur = st.i < st.groups.length ? st.groups[st.i] : null;
    const need = cur ? cur.idxs : [];
    const glow = st.demoGlow || [];
    for (let i = 0; i < st.keyNodes.length; i++) {
      const b = st.keyNodes[i];
      const inNeed = need.includes(i);
      b.classList.toggle('is-next', (inNeed && !st.pressed.has(i)) || glow.includes(i));
      b.classList.toggle('is-held', inNeed && st.pressed.has(i));
    }
  }

  function render() {
    if (!st) return;
    const total = st.groups.length;
    els.name.textContent = st.name;
    els.big.textContent = st.name;
    els.page.textContent = `P${st.page + 1}/${st.maxPage + 1}`;
    const attempts = st.correct + st.wrong;
    els.acc.textContent = attempts ? `${Math.round((st.correct / attempts) * 100)}%` : '';
    els.prog.textContent = `${Math.min(st.i, total)} / ${total}`;
    els.len.textContent = fmtTime(st.duration);
    els.size.textContent = String(st.noteCount);
    els.bpm.textContent = st.bpm ? String(st.bpm) : '—';
    renderScore(false);
    paintKeys();
  }

  function markKey(idx, cls, ms) {
    const node = st && st.keyNodes && st.keyNodes[idx];
    if (!node) return;
    node.classList.add(cls);
    setTimeout(() => node && node.classList.remove(cls), ms);
  }

  function onKey(e) {
    if (!st || !st.keyNodes) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
      return;
    }
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.repeat) return;
    const k = String(e.key || '').toLowerCase();
    const idx = st.keymap.findIndex((x) => String(x).toLowerCase() === k);
    if (idx < 0) return;
    e.preventDefault();
    if (st.busy) return;
    if (st.demoing) stopDemo();

    if (st.i >= st.groups.length) return;
    const g = st.groups[st.i];

    if (g.idxs.includes(idx)) {
      if (st.pressed.has(idx)) return;
      st.pressed.add(idx);
      if (typeof synth !== 'undefined') synth.play(idx);
      if (st.pressed.size >= g.idxs.length) {
        st.correct++;
        st.i++;
        st.pressed.clear();
        syncPage();
        st.busy = true;
        const done = st.i >= st.groups.length;
        render();
        st.busy = false;
        if (done) finish();
      } else {
        render();
      }
    } else {
      st.wrong++;
      st.errors.push({ t: Math.max(0, Math.round(performance.now() - st.startWall)), expect: g.idxs.slice(), got: idx });
      st.wrongKeys.set(idx, (st.wrongKeys.get(idx) || 0) + 1);
      if (typeof synth !== 'undefined') synth.play(idx);
      markKey(idx, 'is-bad', 320);
      const cell = els.score.querySelector('.pr-chunk.is-cur');
      if (cell) {
        cell.classList.add('is-bad');
        setTimeout(() => cell && cell.classList.remove('is-bad'), 320);
      }
      render();
      if (!els.report.classList.contains('is-hidden')) showReport(false);
    }
  }

  /* ───────── 示范：和弦同时发声，可随时停止 ───────── */
  function toggleDemo() {
    if (!st) return;
    if (st.demoing) { stopDemo(); return; }
    if (!st.groups.length) return;
    st.demoing = true;
    st.demoGlow = [];
    setPlayIcon(true);
    els.demo.textContent = '停止示范';
    els.demo.classList.add('is-on');
    let i = st.i;

    const step = () => {
      if (!st || !st.demoing) return;
      if (i >= st.groups.length) { stopDemo(); return; }
      const g = st.groups[i];
      st.demoGlow = g.idxs.slice();
      for (const idx of g.idxs) {
        if (typeof synth !== 'undefined') synth.play(idx);
      }
      paintKeys();
      const ci = st.chunkOf[i];
      if (ci !== st.chunkOf[Math.max(0, i - 1)]) {
        st.page = Math.max(0, Math.min(st.maxPage, Math.floor(ci / PAGE)));
        renderScore(true);
        els.page.textContent = `P${st.page + 1}/${st.maxPage + 1}`;
      }
      renderScore(false);
      i++;
      const nextT = i < st.groups.length ? st.groups[i].t : g.t + 300;
      const gap = Math.min(560, Math.max(90, nextT - g.t));
      demoTimer = setTimeout(step, gap);
    };
    step();
  }

  function setPlayIcon(playing) {
    if (!els || !els.play) return;
    els.play.innerHTML = playing ? PAUSE_SVG : PLAY_SVG;
    els.play.setAttribute('aria-label', playing ? '停止示范' : '播放示范');
  }

  function stopDemo() {
    if (demoTimer) { clearTimeout(demoTimer); demoTimer = null; }
    if (st) {
      st.demoing = false;
      st.demoGlow = [];
    }
    if (els && els.demo) {
      els.demo.textContent = '示范';
      els.demo.classList.remove('is-on');
    }
    setPlayIcon(false);
    if (st && st.keyNodes) paintKeys();
  }

  function fmtTime(ms) {
    const total = Math.max(0, Math.round((ms || 0) / 1000));
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
  }

  function fmtClock(ms) {
    const total = Math.max(0, ms || 0);
    const m = Math.floor(total / 60000);
    const s = Math.floor((total % 60000) / 1000);
    const d = Math.floor((total % 1000) / 100);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${d}`;
  }

  function keyName(idx) {
    const k = st && st.keymap ? st.keymap[idx] : '';
    return (k || '?').toUpperCase();
  }

  /* ───────── 错误统计复盘 ───────── */
  function finish() {
    stopDemo();
    showReport(true);
  }

  function showReport(done) {
    if (!st) return;
    const total = st.correct + st.wrong;
    const acc = total ? Math.round((st.correct / total) * 100) : 100;
    const used = Math.round(performance.now() - st.startWall);

    const top = [...st.wrongKeys.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
    const maxWrong = top.length ? top[0][1] : 1;

    const bars = top.length
      ? top.map(([idx, n]) => {
          const pct = Math.round((n / maxWrong) * 100);
          return `<div class="pr-bar-row">
            <span class="pr-bar-key">${escapeHtml(keyName(idx))}</span>
            <span class="pr-bar"><i style="width:${pct}%"></i></span>
            <span class="pr-bar-num">${n}</span>
          </div>`;
        }).join('')
      : '<p class="pr-report-empty">没有按错</p>';

    const list = st.errors.length
      ? st.errors.slice(-40).reverse().map((x) => {
          const expect = x.expect.map((k) => keyName(k)).join('+');
          return `<div class="pr-err-row">
            <span class="pr-err-t">${fmtClock(x.t)}</span>
            <span class="pr-err-k">按了 ${escapeHtml(keyName(x.got))}</span>
            <span class="pr-err-e">应为 ${escapeHtml(expect)}</span>
          </div>`;
        }).join('')
      : '';

    els.reportCard.innerHTML = [
      `<header class="pr-report-head">
        <h3>${done ? '练习完成' : '练习复盘'}</h3>
        <button class="icon-btn" id="prReportClose" aria-label="关闭">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>
        </button>
      </header>`,
      `<div class="pr-report-grid">
        <div><span>进度</span><b>${Math.min(st.i, st.groups.length)} / ${st.groups.length}</b></div>
        <div><span>正确</span><b>${st.correct}</b></div>
        <div><span>按错</span><b class="${st.wrong ? 'is-bad' : ''}">${st.wrong}</b></div>
        <div><span>准确率</span><b>${acc}%</b></div>
        <div><span>用时</span><b>${fmtClock(used)}</b></div>
      </div>`,
      `<div class="pr-report-sec"><h4>按错次数最多的键</h4>${bars}</div>`,
      st.errors.length ? `<div class="pr-report-sec"><h4>最近 ${Math.min(st.errors.length, 40)} 次按错</h4><div class="pr-err-list">${list}</div></div>` : '',
      `<div class="pr-report-acts">
        <button class="mini-btn" id="prReportAgain">重来一遍</button>
        <button class="mini-btn" id="prReportResume">${done ? '关闭' : '继续练习'}</button>
      </div>`
    ].join('');

    els.report.classList.remove('is-hidden');
    const c = $('prReportClose');
    const again = $('prReportAgain');
    const resume = $('prReportResume');
    if (c) c.addEventListener('click', hideReport);
    if (resume) resume.addEventListener('click', hideReport);
    if (again) again.addEventListener('click', () => {
      hideReport();
      if (els.restart) els.restart.click();
    });
  }

  function hideReport() {
    if (els && els.report) els.report.classList.add('is-hidden');
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }

  function open(score, notesFlat, keymap) {
    build();
    stopDemo();

    const notes = [];
    let duration = 0;
    for (let i = 0; i < notesFlat.length; i += 3) {
      notes.push({ t: notesFlat[i], idx: notesFlat[i + 1] });
      if (notesFlat[i] > duration) duration = notesFlat[i];
    }
    if (!notes.length) return false;
    notes.sort((a, b) => a.t - b.t);

    const groups = groupNotes(notes);
    const bpm = score && score.bpm ? score.bpm : 0;
    const { chunks } = buildChunks(groups, bpm);

    const chunkOf = [];
    for (const g of groups) {
      const ci = chunks.findIndex((c) => g.t >= c.t0 && g.t < c.t1);
      chunkOf.push(ci < 0 ? chunks.length - 1 : Math.max(0, ci));
    }

    st = {
      name: (score && score.name) || '未命名',
      bpm,
      duration,
      noteCount: notes.length,
      groups,
      chunks,
      chunkOf,
      maxPage: Math.max(0, Math.ceil(chunks.length / PAGE) - 1),
      i: 0,
      pressed: new Set(),
      correct: 0,
      wrong: 0,
      errors: [],
      wrongKeys: new Map(),
      startWall: performance.now(),
      page: 0,
      renderedPage: -1,
      chunkNodes: null,
      keyNodes: null,
      keymap: (keymap || []).slice(),
      demoing: false,
      demoGlow: [],
      busy: false
    };
    st.page = Math.min(st.maxPage, Math.floor((chunkOf[0] || 0) / PAGE));
    st.keyNodes = buildKeys();

    hideReport();
    layer.classList.remove('is-hidden');
    document.addEventListener('keydown', onKey, true);
    renderScore(true);
    render();
    return true;
  }

  function close() {
    if (!st) return;
    stopDemo();
    hideReport();
    document.removeEventListener('keydown', onKey, true);
    st = null;
    if (layer) layer.classList.add('is-hidden');
  }

  function isOpen() {
    return !!st;
  }

  return { open, close, isOpen };
})();
