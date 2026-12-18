'use strict';
(() => {
  const $ = (id) => document.getElementById(id);

  const el = {
    lib: $('lib'),
    libTabs: $('libTabs'),
    tooltip: $('tooltip'),
    search: $('search'),
    searchCount: $('searchCount'),
    btnDir: $('btnDir'),
    btnOpenFile: $('btnOpenFile'),

    trackName: $('trackName'),
    trackMeta: $('trackMeta'),
    instSeg: $('instSeg'),
    keySub: $('keySub'),

    kb: $('kb'),
    hint: $('hint'),
    gameDot: $('gameDot'),
    gameText: $('gameText'),

    btnPlay: $('btnPlay'),
    icoPlay: $('icoPlay'),
    icoPause: $('icoPause'),
    btnStop: $('btnStop'),
    bar: $('bar'),
    barFill: $('barFill'),
    barHead: $('barHead'),
    tNow: $('tNow'),
    tTotal: $('tTotal'),
    speedPill: $('speedPill'),
    modePill: $('modePill'),
    modePop: $('modePop'),
    popSw: $('popSw'),
    modeSeg: $('modeSeg'),
    status: $('status'),

    countdown: $('countdown'),
    countdownNum: $('countdownNum'),

    btnSettings: $('btnSettings'),
    sheet: $('sheet'),
    sheetBackdrop: $('sheetBackdrop'),
    btnSheetClose: $('btnSheetClose'),
    keymap: $('keymap'),
    btnResetKeys: $('btnResetKeys'),
    holdRange: $('holdRange'),
    holdVal: $('holdVal'),
    speedRange: $('speedRange'),
    speedVal: $('speedVal'),
    cdRange: $('cdRange'),
    cdVal: $('cdVal'),
    trRange: $('trRange'),
    trVal: $('trVal'),
    hkToggle: $('hkToggle'),
    hkStop: $('hkStop'),
    hkPrev: $('hkPrev'),
    hkNext: $('hkNext'),
    hkHint: $('hkHint'),
    envVersion: $('envVersion'),
    envElectron: $('envElectron'),
    envAdmin: $('envAdmin'),

    btnMin: $('btnMin'),
    btnMax: $('btnMax'),
    btnClose: $('btnClose'),

    timbreGrid: $('timbreGrid'),
    swFollow: $('swFollow'),
    swBeh: $('swBeh'),
    swCompact: $('swCompact'),
    btnBg: $('btnBg'),
    btnBgClear: $('btnBgClear'),
    blurRange: $('blurRange'),
    blurVal: $('blurVal'),
    dimRange: $('dimRange'),
    dimVal: $('dimVal'),

    btnPractice: $('btnPractice'),
    btnRec: $('btnRec'),
    btnEdit: $('btnEdit'),
    btnNewScore: $('btnNewScore'),
    btnPrev: $('btnPrev'),
    btnNext: $('btnNext'),
    cbName: $('cbName'),
    cbTime: $('cbTime'),
    cbPrev: $('cbPrev'),
    cbPlay: $('cbPlay'),
    cbStop: $('cbStop'),
    cbNext: $('cbNext'),
    cbFill: $('cbFill'),
    cbSeq: $('cbSeq'),
    cbSeqDot: $('cbSeqDot'),
    cbIcoPlay: $('cbIcoPlay'),
    cbIcoPause: $('cbIcoPause'),

    updateToast: $('updateToast'),
    utTitle: $('utTitle'),
    utBody: $('utBody'),
    utGo: $('utGo'),
    utSkip: $('utSkip'),
    utPage: $('utPage'),
    utClose: $('utClose'),
    swUpdate: $('swUpdate'),
    btnCheckUpdate: $('btnCheckUpdate'),
    utCurrent: $('utCurrent'),
    utLatest: $('utLatest'),

    notice: $('notice'),
    ntTitle: $('ntTitle'),
    ntBody: $('ntBody'),
    ntTag: $('ntTag'),
    ntLink: $('ntLink'),
    ntMute: $('ntMute'),
    ntOk: $('ntOk'),
  };

  const S = {
    settings: null,
    libAll: [],
    libView: [],
    score: null,
    notesFlat: null,
    noteCount: 0,
    instrument: 1,
    state: 'idle',
    t: 0,
    duration: 0,
    tab: 'all',
    favorites: [],
    recent: [],
    playBehavior: false, // 是否启用「一首弹完后」的播放行为
    playMode: 'seq',    // 'loop' 单曲循环 | 'seq' 顺序播放 | 'shuffle' 随机播放
    shuffleBag: [],     // 随机播放：本轮还没放到的曲目 file 列表（洗好的牌堆）
    shuffleSig: '',     // 牌堆对应的列表签名，列表变了就重洗
    shuffleTotal: 0,
    shufflePos: 0,
    audioFollow: false,
    timbre: 'piano',
    compactMode: true,
    bgImage: '',
    glassBlur: 28,
    bgDim: 55,
    speed: 1,
    pressMs: 40,
    countdown: 3,
    lastEventT: 0,
    lastEventWall: 0,
    activeIdx: new Set(),
    capturing: -1,
    seekRatio: null,
    updateInfo: null,
    skipped: '',
    updateOn: true,
    cdToken: 0,      // 倒计时取消令牌，切歌时自增让旧倒计时失效
    seqToken: 0,     // 顺序播放令牌：手动停止 / 切歌 / 选曲时自增，让进行中的自动连播失效
    switching: false // 切歌中：停止事件不要展开主界面
  };

  const ROMAN = ['一', '二', '三', '四', '五'];

  /* ───────────── 工具 ───────────── */
  function fmtTime(ms) {
    const total = Math.max(0, Math.round(ms / 1000));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  function fmtSize(bytes) {
    if (!bytes) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  }

  function setStatus(text, state) {
    el.status.textContent = text;
    if (state) el.status.dataset.state = state;
    else delete el.status.dataset.state;
  }

  /* ───────────── 琴键 ───────────── */
  function renderKeyboard() {
    const keys = S.settings?.keymap || [];
    const frag = document.createDocumentFragment();
    el.kb.textContent = '';
    for (let i = 0; i < 15; i++) {
      const d = document.createElement('div');
      d.className = 'key';
      d.dataset.idx = String(i);
      d.setAttribute('role', 'button');
      d.setAttribute('tabindex', '0');
      d.setAttribute('aria-label', `琴键 ${i + 1}，绑定 ${keys[i] || '未设置'}`);

      const ch = document.createElement('span');
      ch.className = 'key-char';
      ch.textContent = keys[i] || '—';

      const num = document.createElement('span');
      num.className = 'key-num';
      num.textContent = String(i + 1);

      d.append(ch, num);
      frag.appendChild(d);
    }
    el.kb.appendChild(frag);
  }

  function paintActive(set) {
    const prev = S.activeIdx;
    for (const idx of prev) {
      if (!set.has(idx)) el.kb.children[idx]?.classList.remove('is-down');
    }
    for (const idx of set) {
      if (!prev.has(idx)) el.kb.children[idx]?.classList.add('is-down');
    }
    S.activeIdx = set;
  }

  /* ───────────── 曲库 ───────────── */
  function renderLibrary() {
    const q = el.search.value.trim().toLowerCase();
    let view = S.libAll;
    if (S.tab === 'fav') {
      view = view.filter((x) => S.favorites.includes(x.file));
    } else if (S.tab === 'recent') {
      const rank = new Map(S.recent.map((f, i) => [f, i]));
      view = view.filter((x) => rank.has(x.file)).sort((a, b) => rank.get(a.file) - rank.get(b.file));
    }
    S.libView = q ? view.filter((x) => x.name.toLowerCase().includes(q)) : view;
    behCache.key = ''; // 列表变了（切分组 / 搜索），悬浮条的「顺序 x/y」缓存作废
    el.searchCount.textContent = S.libView.length ? String(S.libView.length) : '';

    el.lib.textContent = '';
    if (!S.libView.length) {
      const d = document.createElement('div');
      d.className = 'lib-empty';
      d.textContent = S.libAll.length ? '没有匹配的曲目' : '曲库是空的，选一个目录试试';
      el.lib.appendChild(d);
      return;
    }

    const frag = document.createDocumentFragment();
    const slice = S.libView.slice(0, 2000);
    for (const item of slice) {
      const row = document.createElement('div');
      row.className = 'lib-item';
      row.dataset.file = item.file;
      row.setAttribute('role', 'option');
      if (S.score && S.score.file === item.file) row.classList.add('is-active');

      const name = document.createElement('span');
      name.className = 'lib-name';
      name.textContent = item.name;
      name.title = item.name;

      const size = document.createElement('span');
      size.className = 'lib-size';
      size.textContent = fmtSize(item.size);

      const fav = document.createElement('span');
      fav.className = 'lib-fav' + (S.favorites.includes(item.file) ? ' is-on' : '');
      fav.dataset.fav = item.file;
      fav.textContent = S.favorites.includes(item.file) ? '★' : '☆';
      fav.setAttribute('aria-label', '收藏');

      row.append(name, fav, size);
      frag.appendChild(row);
    }
    el.lib.appendChild(frag);
  }

  /* 收藏 */
  function toggleFav(file) {
    const i = S.favorites.indexOf(file);
    if (i >= 0) S.favorites.splice(i, 1);
    else S.favorites.unshift(file);
    S.favorites = S.favorites.slice(0, 500);
    sky.settings.set({ favorites: S.favorites });
    renderLibrary();
  }

  /* 最近播放 */
  function pushRecent(file) {
    S.recent = [file, ...S.recent.filter((f) => f !== file)].slice(0, 60);
    sky.settings.set({ recent: S.recent });
  }

  /* ───────────── 悬浮信息 ───────────── */
  const escapeHtml = (s) =>
    String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const tipCache = new Map();
  let tipTimer = 0;
  let tipFor = null;
  let lastMouse = null;

  function positionTip(e) {
    if (!el.tooltip.classList.contains('is-on') || !e) return;
    const pad = 14;
    let x = e.clientX + pad;
    let y = e.clientY + pad;
    const r = el.tooltip.getBoundingClientRect();
    if (x + r.width > window.innerWidth - 8) x = e.clientX - r.width - pad;
    if (y + r.height > window.innerHeight - 8) y = e.clientY - r.height - pad;
    el.tooltip.style.left = Math.max(8, x) + 'px';
    el.tooltip.style.top = Math.max(8, y) + 'px';
  }

  function hideTip() {
    clearTimeout(tipTimer);
    tipFor = null;
    el.tooltip.classList.remove('is-on');
  }

  async function showTip(row) {
    const file = row.dataset.file;
    let meta = tipCache.get(file);
    if (!meta) {
      meta = await sky.library.meta(file);
      tipCache.set(file, meta);
    }
    if (tipFor !== file) return;
    let html = '';
    if (!meta || !meta.ok) {
      const reason = meta && meta.code === 'ENCRYPTED' ? '已加密，无法解析' : (meta && meta.error) || '解析失败';
      html = `<span class="tt-title">${escapeHtml(meta && meta.name)}</span>
        <div class="tt-row"><span class="tt-k">状态</span><span>${escapeHtml(reason)}</span></div>`;
    } else {
      html = `<span class="tt-title">${escapeHtml(meta.name)}</span>
        <div class="tt-row"><span class="tt-k">音符</span><span>${meta.noteCount}</span></div>
        <div class="tt-row"><span class="tt-k">时长</span><span>${fmtTime(meta.duration)}</span></div>
        <div class="tt-row"><span class="tt-k">BPM</span><span>${meta.bpm || '—'}</span></div>
        <div class="tt-row"><span class="tt-k">声部</span><span>${meta.instruments} 个</span></div>
        <div class="tt-row"><span class="tt-k">作者</span><span>${escapeHtml(meta.author || '未知')}</span></div>`;
    }
    el.tooltip.innerHTML = html;
    el.tooltip.classList.add('is-on');
    positionTip(lastMouse);
  }

  function bindLibraryTooltip() {
    el.lib.addEventListener('mousemove', (e) => {
      lastMouse = e;
      positionTip(e);
    });
    el.lib.addEventListener('mouseover', (e) => {
      const row = e.target.closest('.lib-item');
      if (!row || !row.dataset.file) return;
      if (row.dataset.file === tipFor) return;
      clearTimeout(tipTimer);
      tipFor = row.dataset.file;
      tipTimer = setTimeout(() => showTip(row), 280);
    });
    el.lib.addEventListener('mouseout', (e) => {
      const row = e.target.closest('.lib-item');
      if (!row) return;
      if (row.contains(e.relatedTarget)) return;
      hideTip();
    });
    el.lib.addEventListener('scroll', hideTip, { passive: true });
  }

  async function loadLibrary(dir) {
    el.lib.innerHTML = '<div class="lib-empty"><p>正在读取曲库…</p></div>';
    const res = await sky.library.scan(dir);
    if (res.error) {
      S.libAll = [];
      el.lib.innerHTML = `<div class="lib-empty"><p>${res.error}</p><p style="margin-top:6px">${res.dir || ''}</p></div>`;
      return;
    }
    S.libAll = res.items;
    renderLibrary();
  }

  /* ───────────── 曲谱 ───────────── */
  async function openScore(file, opts) {
    const keepPlay = !!(opts && opts.keepPlay);
    // 暂停中换曲要先把上一首的演奏线程停掉，否则继续播放会串到旧曲谱
    if (!keepPlay && (S.state === 'playing' || S.state === 'paused' || S.state === 'countdown')) {
      await stopPlay();
    }
    setStatus(keepPlay ? '切换中…' : '读取中', 'playing');
    const res = await sky.score.load(file);
    if (!res.ok) {
      setStatus('失败', 'error');
      el.trackName.textContent = '无法解析';
      el.trackMeta.textContent =
        res.code === 'ENCRYPTED' ? '这首曲谱已加密，无法读取音符' : res.error || '未知错误';
      return false;
    }

    const m = res.meta;
    S.score = m;
    pushRecent(file);
    if (S.tab === 'recent') renderLibrary();
    S.notesFlat = res.notes;
    S.instrument = m.instruments[0] || 1;
    S.duration = m.duration;
    S.t = 0;
    syncInstrument();
    renderInstrumentSeg();

    el.trackName.textContent = m.name;
    const bits = [];
    if (m.author) bits.push(m.author);
    if (m.bpm) bits.push(`${m.bpm} BPM`);
    if (m.pitchLevel) bits.push(`调 ${m.pitchLevel}`);
    bits.push(`${m.noteCount} 音符`);
    bits.push(fmtTime(m.duration));
    if (m.dropped) bits.push(`丢弃 ${m.dropped}`);
    el.trackMeta.textContent = bits.join(' · ');

    el.tTotal.textContent = fmtTime(m.duration);
    el.tNow.textContent = '0:00';
    updateBar(0);
    if (!keepPlay) {
      setStatus('待机');
      paintActive(new Set());
    }

    document.querySelectorAll('.lib-item').forEach((r) => {
      const on = r.dataset.file === file;
      r.classList.toggle('is-active', on);
      if (on) r.scrollIntoView({ block: 'nearest' });
    });
    return true;
  }

  function syncInstrument() {
    if (!S.score) return;
    sky.score.setInstrument(S.instrument);
    const total = S.notesFlat.length / 3;
    let n = 0;
    let last = 0;
    for (let i = 0; i < S.notesFlat.length; i += 3) {
      if (S.instrument && S.notesFlat[i + 2] !== S.instrument) continue;
      n++;
      if (S.notesFlat[i] > last) last = S.notesFlat[i];
    }
    S.playable = n;
    S.playableDuration = last;
    el.keySub.textContent = S.instrument
      ? `${n} 音符 · ${fmtTime(last)} · 第${ROMAN[S.instrument - 1] || S.instrument}声部`
      : `${n} 音符 · ${fmtTime(last)} · 全声部合并`;
  }

  function renderInstrumentSeg() {
    el.instSeg.textContent = '';
    if (!S.score) return;
    const opts = [...S.score.instruments];
    if (opts.length > 1) opts.push(0);
    if (opts.length <= 1) {
      el.instSeg.classList.add('is-hidden');
      return;
    }
    el.instSeg.classList.remove('is-hidden');
    for (const inst of opts) {
      const b = document.createElement('button');
      b.className = 'seg-item';
      b.dataset.inst = String(inst);
      b.textContent = inst === 0 ? '全部' : `${ROMAN[inst - 1] || inst}`;
      if (inst === S.instrument) b.classList.add('is-active');
      el.instSeg.appendChild(b);
    }
  }

  /* ───────────── 播放 ───────────── */
  function setPlayIcon(playing) {
    el.icoPlay.classList.toggle('is-hidden', playing);
    el.icoPause.classList.toggle('is-hidden', !playing);
    el.btnPlay.setAttribute('aria-label', playing ? '暂停' : '播放');
  }

  function updateBar(ms) {
    const pct = S.playableDuration ? Math.min(100, (ms / S.playableDuration) * 100) : 0;
    el.barFill.style.width = `${pct}%`;
    el.barHead.style.left = `${pct}%`;
    el.tNow.textContent = fmtTime(ms);
    el.bar.setAttribute('aria-valuenow', String(Math.round(pct)));
  }

  async function beginPlay(seekMs) {
    if (!S.score) {
      setStatus('先选曲目', 'error');
      return { ok: false, code: 'NO_SCORE' };
    }
    // 先切窗口，成功后再收成悬浮条；切失败就保持原样，不要把人困在悬浮条里
    setStatus('正在切到光遇…');
    // 变速联动：速度快时自动压缩按键时长，避免快曲糊成一片
    const effPress = Math.max(16, Math.round(S.pressMs / Math.max(1, S.speed)));
    const res = await sky.player.start({
      seekMs: seekMs || 0,
      pressMs: effPress,
      speed: S.speed,
    });
    if (!res.ok) {
      exitCompact();
      setStatus(res.error || '启动失败', 'error');
      refreshGame();
      return res;
    }
    enterCompact();
    refreshGame();
    S.state = 'playing';
    S.lastEventT = seekMs || 0;
    S.lastEventWall = performance.now();
    setPlayIcon(true);
    setStatus('演奏中', 'playing');
    return res;
  }

  async function requestPlay() {
    if (!S.score) {
      setStatus('先选曲目', 'error');
      return;
    }
    if (S.state === 'paused') {
      // 继续：先把光遇重新切到前台，成功后才收成悬浮条
      setStatus('正在切回光遇…');
      const r = await sky.player.resume();
      if (r && r.ok === false) {
        setStatus(r.error || '无法切到光遇', 'error');
        return;
      }
      enterCompact();
      S.state = 'playing';
      S.lastEventWall = performance.now();
      setPlayIcon(true);
      setStatus('演奏中', 'playing');
      return;
    }
    if (S.state === 'playing') {
      await sky.player.pause();
      S.state = 'paused';
      setPlayIcon(false);
      setStatus('已暂停，可换曲或继续');
      // 暂停不再占着悬浮条，回到完整界面方便选歌
      exitCompact();
      return;
    }
    // idle
    const seek = S.seekRatio !== null ? S.seekRatio * S.playableDuration : S.t;
    S.seekRatio = null;
    if (S.countdown > 0) {
      await runCountdown(seek);
    } else {
      await beginPlay(seek);
    }
  }

  function runCountdown(seekMs) {
    return new Promise((resolve) => {
      const token = ++S.cdToken;
      let n = S.countdown;
      el.countdown.classList.remove('is-hidden');
      el.countdownNum.textContent = String(n);
      S.state = 'countdown';
      const timer = setInterval(() => {
        // 切歌 / 手动重开会自增 token，旧倒计时到此为止
        if (S.cdToken !== token) {
          clearInterval(timer);
          el.countdown.classList.add('is-hidden');
          resolve();
          return;
        }
        n--;
        if (n > 0) {
          el.countdownNum.textContent = String(n);
          return;
        }
        clearInterval(timer);
        el.countdown.classList.add('is-hidden');
        beginPlay(seekMs).then(resolve);
      }, 1000);
    });
  }

  async function stopPlay() {
    S.seqToken++; // 手动停止：取消正在进行 / 排队中的顺序连播
    await sky.player.stop();
    S.state = 'idle';
    S.t = 0;
    S.lastEventT = 0;
    setPlayIcon(false);
    paintActive(new Set());
    updateBar(0);
    setStatus('待机');
    exitCompact();
  }

  /* ───────────── 播放行为（单曲循环 / 顺序播放 / 随机播放） ─────────────
     S.playBehavior 为真时，一首弹完按 S.playMode 决定接下来怎么播：
       loop    → 从头再弹这首
       seq     → 按当前曲库列表（含搜索/分组过滤后的可见顺序）接下一首，到列表末尾停
       shuffle → 从当前列表随机抽下一首，不立刻重复；一轮放完重新洗牌接着放
     advancePlay 返回值：'ok' 已接上并开播；'end' 没得可播了（列表到头 / 全读不了）；
             'abort' 游戏窗口问题之类的硬失败（状态已由 beginPlay 写好）；
             'stale' 期间被手动停止 / 切歌打断，调用方什么都别动。 */
  const PLAY_MODE_NAME = { loop: '单曲循环', seq: '顺序播放', shuffle: '随机播放' };
  let seqBusy = false;

  function seqList() {
    return S.libView && S.libView.length ? S.libView : S.libAll;
  }

  function shuffleSig(list) {
    return `${list.length}|${list[0] ? list[0].file : ''}|${list[list.length - 1] ? list[list.length - 1].file : ''}`;
  }

  /* 重洗一轮：排除当前这首（列表只有一首时没得排），位置把当前这首算作第 1 首 */
  function shuffleReset(list, curFile) {
    const files = list.map((x) => x.file).filter((f) => list.length <= 1 || f !== curFile);
    for (let i = files.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = files[i];
      files[i] = files[j];
      files[j] = t;
    }
    S.shuffleBag = files;
    S.shuffleTotal = list.length;
    S.shuffleSig = shuffleSig(list);
    S.shufflePos = list.some((x) => x.file === curFile) ? 1 : 0;
    behCache.key = '';
  }

  async function sequentialAdvance(token) {
    if (seqBusy) return 'stale';
    const list = seqList();
    if (!list || !list.length) return 'end';
    const cur = S.score ? list.findIndex((x) => x.file === S.score.file) : -1;
    const from = cur < 0 ? 0 : cur + 1;
    if (from >= list.length) return 'end';

    seqBusy = true;
    try {
      for (let i = from; i < list.length; i += 1) {
        if (S.seqToken !== token) return 'stale';
        const item = list[i];
        let loaded = false;
        try {
          loaded = await openScore(item.file, { keepPlay: true });
        } catch (_) {
          loaded = false;
        }
        if (S.seqToken !== token) return 'stale';
        if (!loaded || !S.playable) continue; // 读不了 / 这个声部没音符：跳过，往后找
        setStatus(`顺序播放 ${i + 1}/${list.length}`, 'playing');
        const r = await beginPlay(0);
        if (S.seqToken !== token) return 'stale';
        if (r && r.ok === false) {
          // 没找到光遇 / 切不到前台 —— 再换多少首也一样失败，直接收手
          if (r.code === 'NO_GAME' || r.code === 'NO_FOCUS') return 'abort';
          continue;
        }
        return 'ok';
      }
      return 'end';
    } finally {
      seqBusy = false;
    }
  }

  async function shuffleAdvance(token) {
    if (seqBusy) return 'stale';
    const list = seqList();
    if (!list || !list.length) return 'end';

    seqBusy = true;
    try {
      let guard = list.length + 1;
      while (guard-- > 0) {
        if (S.seqToken !== token) return 'stale';
        const sig = shuffleSig(list);
        // 列表变了，或者这一轮已经放完（牌堆空）→ 重洗一轮，排除当前这首免得连着重复
        if (S.shuffleSig !== sig || !Array.isArray(S.shuffleBag) || !S.shuffleBag.length) {
          shuffleReset(list, S.score ? S.score.file : '');
          if (!S.shuffleBag.length) return 'end';
        }
        const file = S.shuffleBag.pop();
        S.shufflePos = S.shuffleTotal - S.shuffleBag.length;
        behCache.key = '';
        let loaded = false;
        try {
          loaded = await openScore(file, { keepPlay: true });
        } catch (_) {
          loaded = false;
        }
        if (S.seqToken !== token) return 'stale';
        if (!loaded || !S.playable) continue; // 读不了 / 没音符：丢掉这张牌接着抽
        setStatus(`随机播放 ${S.shufflePos}/${S.shuffleTotal}`, 'playing');
        const r = await beginPlay(0);
        if (S.seqToken !== token) return 'stale';
        if (r && r.ok === false) {
          if (r.code === 'NO_GAME' || r.code === 'NO_FOCUS') return 'abort';
          continue;
        }
        return 'ok';
      }
      return 'end';
    } finally {
      seqBusy = false;
    }
  }

  function advancePlay(mode, token) {
    return mode === 'shuffle' ? shuffleAdvance(token) : sequentialAdvance(token);
  }

  function behaviorFinish() {
    S.state = 'idle';
    S.t = 0;
    setPlayIcon(false);
    updateBar(0);
    setStatus(S.playMode === 'seq' ? '顺序播放完成' : S.playMode === 'shuffle' ? '随机播放结束' : '完成');
    exitCompact();
  }

  /* ───────────── 进度轮询 ───────────── */
  function onPlayerEvent(msg) {
    if (msg.type === 'progress') {
      S.lastEventT = msg.t;
      S.lastEventWall = performance.now();
      S.t = msg.t;
    } else if (msg.type === 'done') {
      paintActive(new Set());
      if (S.playBehavior && S.playMode === 'loop') {
        setStatus('单曲循环', 'playing');
        setTimeout(() => beginPlay(0), 320);
        return;
      }
      if (S.playBehavior && (S.playMode === 'seq' || S.playMode === 'shuffle') && S.state === 'playing') {
        const token = ++S.seqToken;
        advancePlay(S.playMode, token).then((r) => {
          if (S.seqToken !== token || r === 'stale') return; // 被手动操作打断，界面交给手动那边
          if (r === 'ok') return;
          if (r === 'abort') {
            S.state = 'idle';
            S.t = 0;
            setPlayIcon(false);
            updateBar(0);
            exitCompact();
            return;
          }
          behaviorFinish();
        });
        return;
      }
      S.state = 'idle';
      S.t = 0;
      setPlayIcon(false);
      updateBar(0);
      setStatus('完成');
      exitCompact();
    } else if (msg.type === 'stopped') {
      S.state = 'idle';
      setPlayIcon(false);
      paintActive(new Set());
      updateBar(0);
      // 切歌过程中主进程也会收到 stopped，此时不能把界面从悬浮条展开
      if (!S.switching) {
        setStatus('已停止');
        exitCompact();
      }
    } else if (msg.type === 'paused') {
      S.state = 'paused';
      setPlayIcon(false);
      setStatus('已暂停，可换曲或继续');
      exitCompact();
    } else if (msg.type === 'resumed') {
      S.state = 'playing';
      S.lastEventWall = performance.now();
      setPlayIcon(true);
      setStatus('演奏中', 'playing');
      enterCompact();
    } else if (msg.type === 'hit') {
      flashKeys(msg.idx);
      // 试听音效：演奏时跟随发声，音量压到 30%，免得盖过游戏里的琴声
      if (S.audioFollow) for (const idx of msg.idx) synth.play(idx, 0, 0.3);
    } else if (msg.type === 'focuslost') {
      setStatus('游戏窗口不在前台，已暂停', 'error');
      exitCompact();
    } else if (msg.type === 'refocus') {
      setStatus('演奏中', 'playing');
      enterCompact();
    } else if (msg.type === 'lostfocus') {
      S.state = 'idle';
      S.t = 0;
      setPlayIcon(false);
      paintActive(new Set());
      updateBar(0);
      setStatus('光遇窗口被切走，已停止', 'error');
      exitCompact();
    } else if (msg.type === 'nav') {
      navTrack(msg.dir);
    } else if (msg.type === 'error') {
      S.state = 'error';
      setPlayIcon(false);
      setStatus(msg.message || '出错', 'error');
    }
  }

  /* 演奏按键高亮：由 worker 真实发送时回报，带一点余晖便于观察 */
  const flashTimers = new Map();
  function flashKeys(idxs) {
    for (const idx of idxs) {
      const node = el.kb.children[idx];
      if (!node) continue;
      node.classList.add('is-down');
      const prev = flashTimers.get(idx);
      if (prev) clearTimeout(prev);
      flashTimers.set(
        idx,
        setTimeout(() => {
          node.classList.remove('is-down');
          flashTimers.delete(idx);
        }, 150)
      );
    }
  }

  /* 二分查找第一个 time >= t 的音符下标（三元组步长） */
  function lowerBound(t) {
    const a = S.notesFlat;
    let lo = 0;
    let hi = S.noteCount - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (a[mid * 3] < t) lo = mid + 1;
      else hi = mid - 1;
    }
    return lo;
  }

  function tick() {
    if (S.state === 'playing') {
      const wall = performance.now();
      const t = S.lastEventT + (wall - S.lastEventWall) * S.speed * 0.001 * 1000;
      S.t = t;
      updateBar(t);
      // 琴键高亮由 worker 的 hit 事件驱动（真实发送时才亮），本地不再预测
    }
    syncCompactBar();
    requestAnimationFrame(tick);
  }

  /* ───────────── 设置面板 ───────────── */  function openSheet() {
    el.sheet.classList.remove('is-hidden');
    el.sheetBackdrop.classList.remove('is-hidden');
    renderKeymapEditor();
    sky.app.info().then((i) => {
      el.envVersion.textContent = `v${i.version} · Electron ${i.electron}`;
      el.envAdmin.textContent = i.admin ? '是' : '否（游戏需同为普通权限）';
      if (i.hotkeys) S.settings.hotkeys = i.hotkeys;
      renderHotkeys(i.hotkeyStatus, i.hotkeyReasons);
    });
  }

  const HK_KEYS = ['toggle', 'stop', 'prev', 'next'];
  const HK_LABEL = { toggle: '暂停/继续', stop: '停止', prev: '上一首', next: '下一首' };
  const HK_RESERVED = new Set([
    'alt+f4', 'alt+tab', 'alt+esc', 'alt+space',
    'control+alt+delete', 'control+alt+backspace', 'control+shift+escape',
    'control+escape', 'super+tab', 'super+space', 'super+d', 'super+e',
    'super+i', 'super+l', 'super+r', 'super+s',
    'super+left', 'super+right', 'super+up', 'super+down',
  ]);

  let hkRec = null; // { key, btn, before }：当前正在录制的按钮，全局唯一
  let hkSuspended = false;

  function fmtAcc(acc) {
    return String(acc || '—')
      .replace(/Control/g, 'Ctrl')
      .replace(/Left/g, '←')
      .replace(/Right/g, '→')
      .replace(/Up/g, '↑')
      .replace(/Down/g, '↓')
      .replace(/Comma/g, ',')
      .replace(/Period/g, '.');
  }

  function setHkHint(text, kind) {
    if (!el.hkHint) return;
    el.hkHint.textContent = text || '';
    el.hkHint.classList.toggle('is-warn', kind === 'warn');
    el.hkHint.classList.toggle('is-ok', kind === 'ok');
  }

  function renderHotkeys(status, reasons) {
    for (const k of HK_KEYS) {
      const node = el['hk' + k[0].toUpperCase() + k.slice(1)];
      if (!node) continue;
      if (hkRec && hkRec.key === k) continue; // 录制中的按钮不被重绘
      const acc = (S.settings.hotkeys && S.settings.hotkeys[k]) || '';
      node.classList.remove('is-busy', 'is-rec', 'is-off');
      if (!acc) {
        node.textContent = '未设置';
        node.classList.add('is-off');
        node.title = '点击后按下组合键';
        continue;
      }
      const bad = !!(status && status[k] === false);
      const why = (reasons && reasons[k]) || '';
      if (bad) {
        node.textContent = '被占用';
        node.classList.add('is-busy');
        node.title =
          why === 'reserved'
            ? '系统保留组合，注册不了'
            : why.startsWith('duplicate')
              ? `与「${HK_LABEL[why.split(':')[1]] || '其他项'}」重复了`
              : '这个组合已被其他程序占用，按下不会有反应';
      } else {
        node.textContent = fmtAcc(acc);
        node.title = acc;
      }
    }

    // 汇总一行提示，避免用户对着红字猜
    const bad = HK_KEYS.filter((k) => status && status[k] === false && (S.settings.hotkeys?.[k] || ''));
    if (bad.length && !hkRec) {
      const parts = bad.map((k) => {
        const why = (reasons && reasons[k]) || '';
        if (why === 'reserved') return `${HK_LABEL[k]}：系统保留组合`;
        if (why.startsWith('duplicate')) return `${HK_LABEL[k]}：与「${HK_LABEL[why.split(':')[1]] || ''}」重复`;
        return `${HK_LABEL[k]}：${fmtAcc(S.settings.hotkeys[k])} 被占用`;
      });
      setHkHint(parts.join('；') + '。点右侧键位换一个组合。', 'warn');
    } else if (!hkRec) {
      setHkHint('');
    }
  }

  async function refreshHotkeys() {
    try {
      const info = await sky.app.info();
      if (info && info.hotkeys) S.settings.hotkeys = info.hotkeys;
      renderHotkeys(info && info.hotkeyStatus, info && info.hotkeyReasons);
    } catch {
      /* 忽略 */
    }
  }

  const HK_KEYMAP = {
    ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down',
    ' ': 'Space', Enter: 'Return', Tab: 'Tab', Backspace: 'Backspace',
    Delete: 'Delete', Insert: 'Insert', Home: 'Home', End: 'End',
    PageUp: 'PageUp', PageDown: 'PageDown', Escape: 'Escape',
    ',': 'Comma', '.': 'Period', '/': 'Slash', ';': 'Semicolon', "'": 'Quote',
    '[': 'BracketLeft', ']': 'BracketRight', '\\': 'Backslash', '`': 'Backquote',
    '-': 'Minus', '=': 'Equal',
  };

  // 返回 { acc } 或 { err: 'modifier' | 'unsupported' }
  function toAccelerator(e) {
    const parts = [];
    if (e.ctrlKey) parts.push('Control');
    if (e.altKey) parts.push('Alt');
    if (e.shiftKey) parts.push('Shift');
    if (e.metaKey) parts.push('Super');
    if (!parts.length) return { err: 'modifier' };

    const k = e.key;
    if (!k || k === 'Unidentified' || k === 'Process' || k === 'Dead') return { err: 'unsupported' };

    let key = null;
    if (/^F([1-9]|1[0-9]|2[0-4])$/.test(k)) key = k;
    else if (HK_KEYMAP[k]) key = HK_KEYMAP[k];
    else if (k.length === 1) key = /[a-z]/i.test(k) ? k.toUpperCase() : k;
    else return { err: 'unsupported' };

    parts.push(key);
    return { acc: parts.join('+') };
  }

  async function hkEnter(key, btn) {
    if (hkRec) await hkExit(false);
    hkRec = { key, btn, before: btn.textContent };
    btn.classList.remove('is-busy', 'is-off');
    btn.classList.add('is-rec');
    btn.textContent = '按下组合键…';
    setHkHint('按下新的组合键，Esc 取消', 'ok');
    // 关键：先注销全局热键，否则按键在系统层就被吞，页面收不到
    if (!hkSuspended) {
      hkSuspended = true;
      try { await sky.hotkeys.suspend(); } catch { /* 忽略 */ }
    }
    document.addEventListener('keydown', hkOnKey, true);
    document.addEventListener('pointerdown', hkOnOutside, true);
  }

  async function hkExit(saved) {
    if (!hkRec) return;
    const { btn, before } = hkRec;
    hkRec = null;
    btn.classList.remove('is-rec');
    if (!saved) btn.textContent = before;
    document.removeEventListener('keydown', hkOnKey, true);
    document.removeEventListener('pointerdown', hkOnOutside, true);
    if (hkSuspended) {
      hkSuspended = false;
      try { await sky.hotkeys.resume(); } catch { /* 忽略 */ }
    }
    setHkHint('');
    await refreshHotkeys();
  }

  async function hkOnKey(e) {
    if (!hkRec) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') {
      await hkExit(false);
      return;
    }
    if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return; // 还在按修饰键

    const r = toAccelerator(e);
    if (r.err === 'modifier') {
      setHkHint('必须带上 Ctrl / Alt / Shift 里的至少一个', 'warn');
      return;
    }
    if (r.err) {
      setHkHint('这个键不支持，换一个', 'warn');
      return;
    }

    const acc = r.acc;
    const low = acc.toLowerCase();
    if (HK_RESERVED.has(low)) {
      setHkHint('这是系统保留组合，换一个', 'warn');
      return;
    }
    const dup = HK_KEYS.find(
      (k) => k !== hkRec.key && (S.settings.hotkeys?.[k] || '').trim().toLowerCase() === low
    );
    if (dup) {
      setHkHint(`与「${HK_LABEL[dup]}」重复了，换一个`, 'warn');
      return;
    }

    let probe = { ok: true };
    try { probe = await sky.hotkeys.probe(acc); } catch { probe = { ok: false, reason: 'occupied' }; }
    if (!probe.ok) {
      setHkHint(
        probe.reason === 'reserved' ? '这是系统保留组合，换一个' : `${fmtAcc(acc)} 被其他程序占用了，换一个`,
        'warn'
      );
      return;
    }

    // 先落字，再保存，保存后 hkExit 会按真实注册状态重绘
    if (hkRec) hkRec.btn.textContent = fmtAcc(acc);
    try {
      const res = await sky.settings.set({ hotkeys: { [hkRec.key]: acc } });
      if (res && res.hotkeys) S.settings.hotkeys = res.hotkeys;
    } catch {
      setHkHint('保存失败，再试一次', 'warn');
      return;
    }
    await hkExit(true);
  }

  function hkOnOutside(e) {
    if (!hkRec) return;
    if (e.target === hkRec.btn || hkRec.btn.contains(e.target)) return;
    hkExit(false);
  }

  function bindHotkeyButton(btn, key) {
    if (!btn) return;
    btn.addEventListener('click', () => {
      if (hkRec && hkRec.key === key) {
        hkExit(false); // 再点一次＝取消
        return;
      }
      hkEnter(key, btn);
    });
  }

  function closeSheet() {
    if (hkRec) hkExit(false);
    el.sheet.classList.add('is-hidden');
    el.sheetBackdrop.classList.add('is-hidden');
    S.capturing = -1;
  }

  function renderKeymapEditor() {
    const keys = S.settings.keymap;
    el.keymap.textContent = '';
    for (let i = 0; i < 15; i++) {
      const c = document.createElement('button');
      c.className = 'km-cell';
      c.dataset.idx = String(i);
      if (S.capturing === i) c.classList.add('is-capturing');

      const k = document.createElement('span');
      k.className = 'km-key';
      k.textContent = keys[i] || '—';

      const n = document.createElement('span');
      n.className = 'km-idx';
      n.textContent = String(i + 1);

      c.append(k, n);
      el.keymap.appendChild(c);
    }
  }

  function applySettingsToUI() {
    const s = S.settings;
    S.pressMs = s.pressMs;
    S.speed = s.speed;
    S.countdown = Number.isFinite(s.countdownSec) ? s.countdownSec : 3;

    el.holdRange.value = String(s.pressMs);
    el.holdVal.textContent = `${s.pressMs} ms`;
    el.speedRange.value = String(s.speed);
    el.speedVal.textContent = `${s.speed.toFixed(2)}×`;
    el.speedPill.textContent = `${s.speed.toFixed(1)}×`;
    el.cdRange.value = String(S.countdown);
    el.cdVal.textContent = `${S.countdown} s`;
    el.trRange.value = String(s.transpose || 0);
    el.trVal.textContent = String(s.transpose || 0);
  }

  /* ───────────── 更新检查 ───────────── */
  let updateTimer = null;

  function squashNotes(s) {
    if (!s) return '';
    const lines = String(s)
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map((l) =>
        l
          .trim()
          .replace(/^#{1,6}\s*/, '')
          .replace(/\*\*(.+?)\*\*/g, '$1')
          .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
          .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      )
      .filter(Boolean)
      .filter((l) => !/^[-=_*]{3,}$/.test(l));
    const head = [];
    for (const l of lines) {
      if (head.length >= 4) break;
      if (/^使用$|^安装$|^说明$/.test(l) && head.length) break;
      head.push(l);
    }
    return head.join('\n').slice(0, 300);
  }

  function hideUpdateToast() {
    if (el.updateToast) el.updateToast.classList.add('is-hidden');
  }

  function showUpdateToast(info) {
    if (!el.updateToast) return;
    el.utTitle.textContent = `新版本 ${info.latest} 可用`;
    const parts = [
      `当前 v${info.current} · ${
        info.mode === 'source' ? '源码更新，直接覆盖本地文件' : '来自 ' + (info.sourceLabel || 'Gitee')
      }`
    ];
    const notes = squashNotes(info.notes);
    if (notes) parts.push(notes);
    el.utBody.textContent = parts.join('\n\n');
    el.utBody.scrollTop = 0;
    if (el.utGo) {
      el.utGo.disabled = false;
      el.utGo.textContent = '立即更新';
    }
    el.updateToast.classList.remove('is-hidden');
  }

  let updating = false;

  function setUpdateProgress(p) {
    if (!el.utBody || !p) return;
    const pct = p.total ? Math.round((p.done / p.total) * 100) : 0;
    const label = p.phase === 'download' ? '下载' : '写入';
    el.utBody.textContent = `${label} ${p.done}/${p.total} · ${pct}%\n${p.file || ''}`;
  }

  async function applyUpdate() {
    if (updating) return;
    updating = true;
    if (el.utGo) {
      el.utGo.disabled = true;
      el.utGo.textContent = '更新中…';
    }
    if (el.utBody) el.utBody.textContent = '正在读取更新清单…';
    let r;
    try {
      r = await sky.update.apply();
    } catch (e) {
      r = { ok: false, error: String((e && e.message) || e) };
    }
    if (!r || !r.ok) {
      updating = false;
      if (el.utGo) {
        el.utGo.disabled = false;
        el.utGo.textContent = '重试';
      }
      if (el.utBody) el.utBody.textContent = `更新失败：${(r && r.error) || '未知错误'}`;
      setStatus('更新失败', 'error');
      return;
    }
    if (el.utBody) el.utBody.textContent = `已更新到 v${r.version}，共 ${r.files} 个文件\n正在重启…`;
    if (el.utGo) el.utGo.textContent = '重启中…';
    setTimeout(() => {
      sky.update.restart().catch(() => {});
    }, 800);
  }

  async function checkUpdate(manual) {
    if (el.btnCheckUpdate) {
      el.btnCheckUpdate.disabled = true;
      el.btnCheckUpdate.textContent = '检查中…';
    }
    if (el.utLatest) el.utLatest.textContent = '检查中…';

    let info;
    try {
      info = await sky.update.check();
    } catch (e) {
      info = { ok: false, current: '', error: String((e && e.message) || e) };
    } finally {
      if (el.btnCheckUpdate) {
        el.btnCheckUpdate.disabled = false;
        el.btnCheckUpdate.textContent = '立即检查';
      }
    }

    S.updateInfo = info;
    if (el.utCurrent && info && info.current) el.utCurrent.textContent = `v${info.current}`;
    if (el.utLatest) {
      if (info && info.ok) {
        el.utLatest.textContent = `v${info.latest}${info.hasUpdate ? ' · 可更新' : ' · 已最新'}`;
      } else {
        el.utLatest.textContent = `检查失败${info && info.error ? ' · ' + info.error : ''}`;
      }
    }

    if (!info || !info.ok) {
      if (manual) setStatus('检查更新失败', 'error');
      return info;
    }
    if (!info.hasUpdate) {
      hideUpdateToast();
      if (manual) setStatus('已是最新版本', 'ok');
      return info;
    }
    if (!manual && S.skipped && S.skipped === info.version) return info;
    showUpdateToast(info);
    if (manual) setStatus(`发现新版本 ${info.latest}`, 'ok');
    return info;
  }

  function initUpdate() {
    S.updateOn = !(S.settings && S.settings.checkUpdate === false);
    S.skipped = String((S.settings && S.settings.skippedVersion) || '');
    if (el.swUpdate) setSwitch(el.swUpdate, S.updateOn);

    if (sky.update.onProgress) sky.update.onProgress(setUpdateProgress);

    sky.app
      .info()
      .then((inf) => {
        if (el.utCurrent) el.utCurrent.textContent = `v${inf.version}`;
        if (el.envVersion) el.envVersion.textContent = `v${inf.version}`;
      })
      .catch(() => {});

    if (!S.updateOn) return;
    clearTimeout(updateTimer);
    updateTimer = setTimeout(() => {
      checkUpdate(false).catch(() => {});
    }, 1600);
  }

  function bindUpdate() {
    if (el.utGo) el.utGo.addEventListener('click', () => applyUpdate());
    if (el.utPage) {
      el.utPage.addEventListener('click', () => {
        const url = (S.updateInfo && S.updateInfo.url) || 'https://gitee.com/Tloml-Starry/SkyPiano';
        sky.app.openUrl(url);
      });
    }
    if (el.utSkip) {
      el.utSkip.addEventListener('click', async () => {
        const v = S.updateInfo && S.updateInfo.version;
        hideUpdateToast();
        if (!v) return;
        S.skipped = v;
        try {
          S.settings = await sky.settings.set({ skippedVersion: v });
        } catch (e) {
          /* 存不进去也不影响本次隐藏 */
        }
      });
    }
    if (el.utClose) el.utClose.addEventListener('click', hideUpdateToast);

    if (el.btnCheckUpdate) {
      el.btnCheckUpdate.addEventListener('click', () => {
        checkUpdate(true).catch(() => {});
      });
    }

    if (el.swUpdate) {
      el.swUpdate.addEventListener('click', async () => {
        const next = !S.updateOn;
        S.updateOn = next;
        setSwitch(el.swUpdate, next);
        try {
          S.settings = await sky.settings.set({ checkUpdate: next });
        } catch (e) {
          /* 忽略 */
        }
        if (next) checkUpdate(false).catch(() => {});
        else hideUpdateToast();
      });
    }
  }

  /* ───────────── 事件绑定 ───────────── */
  function bind() {
    // 曲库
    el.search.addEventListener('input', () => {
      clearTimeout(bind._t);
      bind._t = setTimeout(renderLibrary, 120);
    });

    // —— 音色 / 播放行为 / 外观 ——
    renderTimbreGrid();
    setSwitch(el.swBeh, S.playBehavior);
    setSwitch(el.swFollow, S.audioFollow);
    setSwitch(el.swCompact, S.compactMode);
    applyBehaviorUI();

    el.swBeh.addEventListener('click', () => setPlayBehavior(!S.playBehavior));
    el.popSw.addEventListener('click', () => setPlayBehavior(!S.playBehavior));
    el.modePill.addEventListener('click', (e) => {
      e.stopPropagation();
      if (el.modePop.classList.contains('is-hidden')) openModePop();
      else closeModePop();
    });
    el.modePop.addEventListener('click', (e) => {
      const b = e.target.closest('.mode-opt');
      if (!b) return;
      setPlayBehavior(true, b.dataset.mode);
      closeModePop();
    });
    el.modeSeg.addEventListener('click', (e) => {
      const b = e.target.closest('.seg-item');
      if (!b) return;
      setPlayBehavior(true, b.dataset.mode);
    });
    document.addEventListener('mousedown', (e) => {
      if (el.modePop.classList.contains('is-hidden')) return;
      if (e.target && e.target.closest && e.target.closest('#modeWrap')) return;
      closeModePop();
    });
    el.swFollow.addEventListener('click', () => {
      S.audioFollow = !S.audioFollow;
      setSwitch(el.swFollow, S.audioFollow);
      if (S.audioFollow) synth.play(7);
      sky.settings.set({ audioFollow: S.audioFollow });
    });
    el.swCompact.addEventListener('click', () => {
      S.compactMode = !S.compactMode;
      setSwitch(el.swCompact, S.compactMode);
      sky.settings.set({ compactMode: S.compactMode });
    });

    el.btnBg.addEventListener('click', async () => {
      const p = await sky.app.chooseBg();
      if (!p) return;
      S.bgImage = p;
      applyBg();
      sky.settings.set({ bgImage: p });
    });
    el.btnBgClear.addEventListener('click', () => {
      S.bgImage = '';
      applyBg();
      sky.settings.set({ bgImage: '' });
    });
    el.blurRange.addEventListener('input', () => {
      const v = Number(el.blurRange.value);
      el.blurVal.textContent = v + ' px';
      document.documentElement.style.setProperty('--glass-blur', v + 'px');
    });
    el.blurRange.addEventListener('change', () => {
      S.glassBlur = Number(el.blurRange.value);
      sky.settings.set({ glassBlur: S.glassBlur });
    });
    el.dimRange.addEventListener('input', () => {
      const v = Number(el.dimRange.value);
      el.dimVal.textContent = v + '%';
      document.documentElement.style.setProperty('--bg-dim', String(v / 100));
    });
    el.dimRange.addEventListener('change', () => {
      S.bgDim = Number(el.dimRange.value);
      sky.settings.set({ bgDim: S.bgDim });
    });

    el.lib.addEventListener('click', (e) => {
      const favEl = e.target.closest('.lib-fav');
      if (favEl && favEl.dataset.fav) {
        e.stopPropagation();
        toggleFav(favEl.dataset.fav);
        return;
      }
      const row = e.target.closest('.lib-item');
      if (row && row.dataset.file) openScore(row.dataset.file);
    });

    el.libTabs.addEventListener('click', (e) => {
      const btn = e.target.closest('.lib-tab');
      if (!btn) return;
      S.tab = btn.dataset.tab;
      for (const b of el.libTabs.children) {
        const on = b === btn;
        b.classList.toggle('is-on', on);
        b.setAttribute('aria-selected', on ? 'true' : 'false');
      }
      renderLibrary();
    });

    bindLibraryTooltip();

    el.btnDir.addEventListener('click', async () => {
      const dir = await sky.library.choose();
      if (dir) loadLibrary(dir);
    });

    el.btnOpenFile.addEventListener('click', async () => {
      const f = await sky.library.openFile();
      if (f) openScore(f);
    });

    // 声部
    el.instSeg.addEventListener('click', (e) => {
      const b = e.target.closest('.seg-item');
      if (!b) return;
      S.instrument = Number(b.dataset.inst);
      el.instSeg.querySelectorAll('.seg-item').forEach((x) => x.classList.toggle('is-active', x === b));
      syncInstrument();
      if (S.state === 'playing' || S.state === 'paused') stopPlay();
    });

    // 琴键试听
    el.kb.addEventListener('click', (e) => {
      const k = e.target.closest('.key');
      if (!k) return;
      sky.player.testKey(Number(k.dataset.idx));
      synth.play(Number(k.dataset.idx));
      k.classList.add('is-down');
      setTimeout(() => k.classList.remove('is-down'), 120);
    });

    // 播放控制
    el.btnPlay.addEventListener('click', requestPlay);
    el.btnStop.addEventListener('click', stopPlay);

    // 进度条拖拽
    const barSeek = (clientX) => {
      const r = el.bar.getBoundingClientRect();
      const ratio = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
      S.seekRatio = ratio;
      const ms = ratio * S.playableDuration;
      updateBar(ms);
      S.t = ms;
      return ratio;
    };

    let dragging = false;
    el.bar.addEventListener('mousedown', (e) => {
      dragging = true;
      barSeek(e.clientX);
    });
    window.addEventListener('mousemove', (e) => {
      if (dragging) barSeek(e.clientX);
    });
    window.addEventListener('mouseup', async () => {
      if (!dragging) return;
      dragging = false;
      if (S.state === 'playing' || S.state === 'paused') {
        await sky.player.stop();
        await beginPlay(S.t);
      }
    });

    // 速度 pill 循环切换
    el.speedPill.addEventListener('click', async () => {
      const steps = [0.5, 0.75, 1, 1.25, 1.5, 2];
      const i = steps.findIndex((v) => Math.abs(v - S.speed) < 0.001);
      S.speed = steps[(i + 1) % steps.length];
      el.speedPill.textContent = `${S.speed.toFixed(1)}×`;
      el.speedRange.value = String(S.speed);
      el.speedVal.textContent = `${S.speed.toFixed(2)}×`;
      await sky.settings.set({ speed: S.speed });
    });

    // 设置
    el.btnSettings.addEventListener('click', openSheet);
    el.btnSheetClose.addEventListener('click', closeSheet);
    el.sheetBackdrop.addEventListener('click', closeSheet);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (el.modePop && !el.modePop.classList.contains('is-hidden')) {
          closeModePop();
          return;
        }
        if (S.capturing >= 0) {
          S.capturing = -1;
          renderKeymapEditor();
        } else if (!el.sheet.classList.contains('is-hidden')) {
          closeSheet();
        }
      }
    });

    // 键位捕获
    el.keymap.addEventListener('click', (e) => {
      const cell = e.target.closest('.km-cell');
      if (!cell) return;
      S.capturing = Number(cell.dataset.idx);
      renderKeymapEditor();
    });

    document.addEventListener('keydown', async (e) => {
      if (S.capturing < 0) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        S.capturing = -1;
        renderKeymapEditor();
        return;
      }
      const name = normalizeKeyName(e);
      if (!name) return;
      const ok = await sky.keymap.probe(name);
      if (!ok) {
        setStatus('该键不支持', 'error');
        return;
      }
      S.settings.keymap[S.capturing] = name;
      S.capturing = -1;
      await sky.settings.set({ keymap: S.settings.keymap });
      renderKeymapEditor();
      renderKeyboard();
    });

    el.btnResetKeys.addEventListener('click', async () => {
      const info = await sky.app.info();
      S.settings.keymap = info.defaultKeys.slice();
      await sky.settings.set({ keymap: S.settings.keymap });
      renderKeymapEditor();
      renderKeyboard();
    });

    // 滑块
    el.holdRange.addEventListener('input', async () => {
      S.pressMs = Number(el.holdRange.value);
      el.holdVal.textContent = `${S.pressMs} ms`;
      await sky.settings.set({ pressMs: S.pressMs });
    });

    el.speedRange.addEventListener('input', async () => {
      S.speed = Number(el.speedRange.value);
      el.speedVal.textContent = `${S.speed.toFixed(2)}×`;
      el.speedPill.textContent = `${S.speed.toFixed(1)}×`;
      await sky.settings.set({ speed: S.speed });
    });

    el.cdRange.addEventListener('input', async () => {
      S.countdown = Number(el.cdRange.value);
      el.cdVal.textContent = `${S.countdown} s`;
      await sky.settings.set({ countdownSec: S.countdown });
    });

    el.trRange.addEventListener('input', async () => {
      const v = Number(el.trRange.value);
      el.trVal.textContent = String(v);
      await sky.settings.set({ transpose: v });
    });

    // 窗口
    el.btnMin.addEventListener('click', () => sky.window.minimize());
    el.btnMax.addEventListener('click', () => sky.window.maximize());
    el.btnClose.addEventListener('click', () => sky.window.close());

    sky.player.onEvent(onPlayerEvent);
  }

  function normalizeKeyName(e) {
    if (e.ctrlKey || e.altKey || e.metaKey) return null;
    const k = e.key;
    if (['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Tab', 'Escape'].includes(k)) return null;
    if (k === ' ') return 'Space';
    if (k.length === 1) return k.toLowerCase();
    if (/^F\d{1,2}$/.test(k)) return k;
    const map = {
      Enter: 'Enter',
      Backspace: 'Backspace',
      ArrowUp: 'Up',
      ArrowDown: 'Down',
      ArrowLeft: 'Left',
      ArrowRight: 'Right',
      ';': ';',
      ',': ',',
      '.': '.',
      '/': '/',
      '[': '[',
      ']': ']',
      '\\': '\\',
      "'": "'",
      '`': '`',
      '-': '-',
      '=': '=',
    };
    return map[k] || null;
  }

  /* ───────────── 音色 / 外观 / 悬浮条 ───────────── */
  function setSwitch(node, on) {
    if (!node) return;
    node.classList.toggle('is-on', !!on);
    node.setAttribute('aria-checked', on ? 'true' : 'false');
  }

  /* 播放行为：一个总开关（启用播放行为）+ 三选一（单曲循环 / 顺序播放 / 随机播放）。
     设置页、播放条药丸、上弹菜单都调 applyBehaviorUI 同步状态 */
  function applyBehaviorUI() {
    const on = !!S.playBehavior;
    const name = PLAY_MODE_NAME[S.playMode] || PLAY_MODE_NAME.seq;
    setSwitch(el.swBeh, on);
    setSwitch(el.popSw, on);
    if (el.modeSeg) {
      for (const b of el.modeSeg.children) {
        const active = b.dataset.mode === S.playMode;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-checked', active ? 'true' : 'false');
      }
    }
    if (el.modePop) {
      for (const b of el.modePop.querySelectorAll('.mode-opt')) {
        const active = b.dataset.mode === S.playMode;
        b.classList.toggle('is-picked', active);
        b.classList.toggle('is-on', active && on);
        b.setAttribute('aria-checked', active && on ? 'true' : 'false');
      }
    }
    if (el.modePill) {
      el.modePill.classList.toggle('is-on', on);
      el.modePill.textContent = on ? name : '弹完即停';
      el.modePill.title = on
        ? `播放行为：${name}（点击更换）`
        : '播放行为：关，一首弹完即停（点击设置）';
      el.modePill.setAttribute('aria-expanded', el.modePop && !el.modePop.classList.contains('is-hidden') ? 'true' : 'false');
    }
    behCache.key = '';
  }

  function setPlayBehavior(on, mode) {
    S.playBehavior = !!on;
    const patch = { playBehavior: S.playBehavior };
    if (mode && PLAY_MODE_NAME[mode] && mode !== S.playMode) {
      S.playMode = mode;
      patch.playMode = mode;
      S.shuffleSig = ''; // 换了玩法，随机牌堆作废
    }
    applyBehaviorUI();
    sky.settings.set(patch);
  }

  function openModePop() {
    if (!el.modePop) return;
    el.modePop.classList.remove('is-hidden');
    if (el.modePill) el.modePill.setAttribute('aria-expanded', 'true');
  }

  function closeModePop() {
    if (!el.modePop || el.modePop.classList.contains('is-hidden')) return;
    el.modePop.classList.add('is-hidden');
    if (el.modePill) el.modePill.setAttribute('aria-expanded', 'false');
  }

  function renderTimbreGrid() {
    if (!el.timbreGrid) return;
    el.timbreGrid.textContent = '';
    for (const key of Object.keys(TIMBRES)) {
      const b = document.createElement('button');
      b.className = 'timbre-btn' + (S.timbre === key ? ' is-on' : '');
      b.textContent = TIMBRES[key].label;
      b.addEventListener('click', () => {
        S.timbre = key;
        synth.setTimbre(key);
        synth.play(7);
        sky.settings.set({ timbre: key });
        renderTimbreGrid();
      });
      el.timbreGrid.appendChild(b);
    }
  }

  function applyBg() {
    if (S.bgImage) {
      const url = 'file:///' + String(S.bgImage).replace(/\\/g, '/');
      document.body.style.backgroundImage = `url("${url}")`;
      document.body.classList.add('has-bg');
    } else {
      document.body.style.backgroundImage = '';
      document.body.classList.remove('has-bg');
    }
  }

  function applyAppearance() {
    const blur = S.glassBlur == null ? 28 : S.glassBlur;
    const dim = S.bgDim == null ? 55 : S.bgDim;
    document.documentElement.style.setProperty('--glass-blur', blur + 'px');
    document.documentElement.style.setProperty('--bg-dim', String(dim / 100));
    if (el.blurRange) el.blurRange.value = String(blur);
    if (el.blurVal) el.blurVal.textContent = blur + ' px';
    if (el.dimRange) el.dimRange.value = String(dim);
    if (el.dimVal) el.dimVal.textContent = dim + '%';
    applyBg();
  }

  function enterCompact() {
    closeModePop();
    if (!S.compactMode) return;
    document.body.classList.add('is-compact');
    sky.window.compact(true);
  }

  function exitCompact() {
    if (!document.body.classList.contains('is-compact')) return;
    document.body.classList.remove('is-compact');
    sky.window.compact(false);
  }

  /* ───────────── 光遇连接状态 ───────────── */
  async function refreshGame() {
    let g = null;
    try {
      g = await sky.game.status();
    } catch {}
    if (!g || !g.found) {
      el.gameDot.className = 'dot';
      el.gameText.textContent = '未检测到光遇窗口 · 请先启动游戏';
      return;
    }
    if (!g.admin) {
      el.gameDot.className = 'dot is-warn';
      el.gameText.textContent = '已找到光遇，但需要管理员权限才能注入按键';
      return;
    }
    el.gameDot.className = 'dot is-on';
    el.gameText.textContent = '光遇已连接 · 播放时自动切到游戏';
  }

  /* ───────────── v1.3：切歌 / 键盘演奏 / 练习 / 编辑器 ───────────── */
  async function navTrack(dir) {
    const list = S.libView;
    if (!list || !list.length) return;
    const cur = S.score ? list.findIndex((x) => x.file === S.score.file) : -1;
    let next = cur < 0 ? 0 : cur + dir;
    if (next < 0) next = list.length - 1;
    if (next >= list.length) next = 0;

    const wasActive = S.state === 'playing' || S.state === 'paused' || S.state === 'countdown';

    if (!wasActive) {
      await openScore(list[next].file);
      return;
    }

    // 演奏中切歌：保持光遇在前台，不展开主界面、不重来倒计时，直接换谱续播
    S.cdToken++;
    S.seqToken++; // 手动切歌：取消排队中的顺序连播
    S.switching = true;
    try {
      // 先把光遇切回前台，避免残留按键打到本程序自己的琴键上
      const f = await sky.game.focus();
      if (!f || f.ok === false) {
        setStatus((f && f.error) || '无法切到光遇，已取消切歌', 'error');
        return;
      }
      // 软停旧曲：等 worker 收手，避免新旧两首叠着发
      await sky.player.stop();
      await new Promise((r) => setTimeout(r, 90));

      const ok = await openScore(list[next].file, { keepPlay: true });
      if (!ok) return;
      await beginPlay(0);
    } finally {
      S.switching = false;
    }
  }

  let behCache = { key: '', text: '' };

  /* 悬浮条上的播放行为提示：单曲循环 / 顺序 399/1588 / 随机 12/1588 */
  function behaviorPosText() {
    if (!S.playBehavior || !S.score) return '';
    const file = S.score.file;
    const key = `${S.playMode}|${file}`;
    if (behCache.key === key) return behCache.text;
    let text = '';
    const list = seqList();
    if (S.playMode === 'loop') {
      text = '单曲循环';
    } else if (S.playMode === 'shuffle') {
      if (S.shuffleSig === shuffleSig(list) && S.shuffleTotal > 0) {
        text = `随机 ${Math.min(S.shuffleTotal, Math.max(1, S.shufflePos || 0))}/${S.shuffleTotal}`;
      } else {
        text = '随机播放';
      }
    } else {
      const i = list.findIndex((x) => x.file === file);
      text = i >= 0 ? `顺序 ${i + 1}/${list.length}` : '顺序播放';
    }
    behCache = { key, text };
    return text;
  }

  function syncCompactBar() {
    if (!el.cbName) return;
    const total = S.playableDuration || S.duration || 0;
    el.cbName.textContent = S.score ? S.score.name : '未选择曲目';
    el.cbTime.textContent = `${fmtTime(S.t || 0)} / ${fmtTime(total)}`;
    el.cbFill.style.width = total ? `${Math.min(100, (S.t / total) * 100)}%` : '0%';
    const playing = S.state === 'playing';
    el.cbIcoPlay.classList.toggle('is-hidden', playing);
    el.cbIcoPause.classList.toggle('is-hidden', !playing);
    el.cbPlay.setAttribute('aria-label', playing ? '暂停' : '播放');
    if (el.cbSeq) {
      const pos = behaviorPosText();
      el.cbSeq.textContent = pos;
      el.cbSeq.classList.toggle('is-hidden', !pos);
      if (el.cbSeqDot) el.cbSeqDot.classList.toggle('is-hidden', !pos);
    }
  }

  /* 物理键盘直接弹奏：命中 keymap 就发声并高亮，不往游戏里发 */
  function onPhysicalKey(e) {
    if (window.Recorder && window.Recorder.isOpen()) return;
    if (window.PracticeMode && window.PracticeMode.isOpen()) return;
    if (window.ScoreEditor && window.ScoreEditor.isOpen()) return;
    if (document.querySelector('.hotkey-btn.is-rec')) return;
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const tag = String((e.target && e.target.tagName) || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || (e.target && e.target.isContentEditable)) return;

    if (e.code === 'Space') {
      e.preventDefault();
      requestPlay();
      return;
    }
    if (e.key === 'Escape') {
      if (S.state !== 'idle') {
        e.preventDefault();
        stopPlay();
      }
      return;
    }

    const k = String(e.key || '').toLowerCase();
    const map = S.settings?.keymap || [];
    const idx = map.findIndex((x) => String(x).toLowerCase() === k);
    if (idx < 0) return;
    e.preventDefault();
    if (e.repeat) return;
    synth.play(idx);
    flashKeys([idx]);
  }

  function initV13() {
    if (el.btnPrev) el.btnPrev.addEventListener('click', () => navTrack(-1));
    if (el.btnNext) el.btnNext.addEventListener('click', () => navTrack(1));
    if (el.cbPrev) el.cbPrev.addEventListener('click', () => navTrack(-1));
    if (el.cbNext) el.cbNext.addEventListener('click', () => navTrack(1));
    if (el.cbPlay) el.cbPlay.addEventListener('click', () => requestPlay());
    if (el.cbStop) el.cbStop.addEventListener('click', () => stopPlay());

    if (el.btnRec) {
      el.btnRec.addEventListener('click', () => {
        if (!window.Recorder) {
          setStatus('录制模块未加载', 'error');
          return;
        }
        if (S.state === 'playing' || S.state === 'paused') stopPlay();
        window.Recorder.open(S.settings.keymap, S.score ? S.score.bpm : 120);
      });
    }

    if (el.btnPractice) {
      el.btnPractice.addEventListener('click', () => {
        if (!S.score || !S.notesFlat) {
          setStatus('先选曲目', 'error');
          return;
        }
        if (S.state === 'playing' || S.state === 'paused') stopPlay();
        const ok = window.PracticeMode.open(S.score, S.notesFlat, S.settings.keymap);
        if (!ok) setStatus('这首歌没有可练的音符', 'error');
      });
    }

    if (el.btnEdit) {
      el.btnEdit.addEventListener('click', () => editCurrent());
    }

    if (el.btnNewScore) {
      el.btnNewScore.addEventListener('click', () => {
        window.ScoreEditor.open('', S.settings.keymap);
      });
    }

    document.addEventListener('keydown', onPhysicalKey);
    bindHotkeyButton(el.hkToggle, 'toggle');
    bindHotkeyButton(el.hkStop, 'stop');
    bindHotkeyButton(el.hkPrev, 'prev');
    bindHotkeyButton(el.hkNext, 'next');

    bindLibraryCtx();
  }

  /* ───────────── 编辑已有曲谱 ───────────── */
  function editCurrent() {
    if (!S.score || !S.notesFlat) {
      setStatus('先选曲目', 'error');
      return;
    }
    if (S.state === 'playing' || S.state === 'paused') stopPlay();
    const n = window.ScoreEditor.openFromScore(S.score, S.notesFlat, S.settings.keymap);
    if (!n) setStatus('这首曲谱没有可编辑的音符', 'error');
  }

  async function editFile(file) {
    setStatus('读取中', 'playing');
    const res = await sky.score.load(file);
    if (!res.ok) {
      setStatus('编辑失败', 'error');
      return;
    }
    setStatus('待机');
    if (S.state === 'playing' || S.state === 'paused') stopPlay();
    const n = window.ScoreEditor.openFromScore(res.meta, res.notes, S.settings.keymap);
    if (!n) setStatus('这首曲谱没有可编辑的音符', 'error');
  }

  /* ───────────── 右键菜单 ───────────── */
  let ctxEl = null;

  function ensureCtx() {
    if (ctxEl) return ctxEl;
    ctxEl = document.createElement('div');
    ctxEl.className = 'ctx-menu is-hidden';
    document.body.appendChild(ctxEl);
    document.addEventListener('mousedown', (e) => {
      if (ctxEl && !ctxEl.contains(e.target)) hideCtx();
    }, true);
    window.addEventListener('blur', hideCtx);
    window.addEventListener('resize', hideCtx);
    return ctxEl;
  }

  function hideCtx() {
    if (ctxEl) ctxEl.classList.add('is-hidden');
  }

  function showCtx(x, y, items) {
    const m = ensureCtx();
    m.textContent = '';
    for (const it of items) {
      const b = document.createElement('button');
      b.className = 'ctx-item';
      b.textContent = it.label;
      b.addEventListener('click', () => { hideCtx(); it.run(); });
      m.appendChild(b);
    }
    m.classList.remove('is-hidden');
    m.style.left = '0px';
    m.style.top = '0px';
    const r = m.getBoundingClientRect();
    m.style.left = Math.max(8, Math.min(x, window.innerWidth - r.width - 8)) + 'px';
    m.style.top = Math.max(8, Math.min(y, window.innerHeight - r.height - 8)) + 'px';
  }

  function bindLibraryCtx() {
    el.lib.addEventListener('contextmenu', (e) => {
      const row = e.target.closest('.lib-item');
      if (!row || !row.dataset.file) return;
      e.preventDefault();
      const file = row.dataset.file;
      const nm = row.querySelector('.lib-name');
      const label = nm ? nm.textContent : '';
      showCtx(e.clientX, e.clientY, [
        { label: '播放', run: () => openScore(file) },
        { label: '练习', run: async () => { await openScore(file); if (el.btnPractice) el.btnPractice.click(); } },
        { label: '编辑曲谱', run: () => editFile(file) },
        { label: S.favorites.includes(file) ? '取消收藏' : '收藏', run: () => toggleFav(file) },
      ]);
    });
  }

  /* ───────────── 公告 ───────────── */
  let noticeCur = null;

  function showNotice(n) {
    if (!el.notice || !n) return;
    noticeCur = n;
    el.ntTitle.textContent = n.title || '公告';
    el.ntBody.textContent = n.body || '';
    el.ntBody.scrollTop = 0;
    const important = n.level === 'important';
    el.ntTag.textContent = important ? '重要' : '公告';
    el.ntTag.classList.toggle('is-important', important);

    if (n.link && n.link.url) {
      el.ntLink.textContent = n.link.text || '查看详情';
      el.ntLink.classList.remove('is-hidden');
      el.ntLink.onclick = (e) => {
        e.preventDefault();
        sky.app.openUrl(n.link.url);
      };
    } else {
      el.ntLink.classList.add('is-hidden');
      el.ntLink.onclick = null;
    }
    el.notice.classList.remove('is-hidden');
  }

  async function dismissNotice(mute) {
    const n = noticeCur;
    noticeCur = null;
    if (el.notice) el.notice.classList.add('is-hidden');
    if (!n) return;
    try {
      // 记下看过的公告；选「不再提醒」才置 muted，同一条之后不再弹
      S.settings = await sky.settings.set({ noticeSeenId: n.id, noticeMuted: !!mute });
    } catch (_) {
      /* 存不进去也照样关掉，不影响使用 */
    }
  }

  function bindNotice() {
    if (el.ntOk) el.ntOk.addEventListener('click', () => dismissNotice(false));
    if (el.ntMute) el.ntMute.addEventListener('click', () => dismissNotice(true));
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (!el.notice || el.notice.classList.contains('is-hidden')) return;
      e.preventDefault();
      e.stopPropagation();
      dismissNotice(false);
    }, true);
  }

  function whenSplashDone(cb) {
    const sp = document.getElementById('splash');
    if (!sp) {
      setTimeout(cb, 600);
      return;
    }
    let fired = false;
    const fire = () => {
      if (fired) return;
      fired = true;
      setTimeout(cb, 240); // 让主界面彻底落定再弹
    };
    sp.addEventListener('animationend', (e) => {
      if (e.animationName === 'splashOut') fire();
    });
    setTimeout(fire, 6000); // 动画没跑起来时的兜底
  }

  function initNotice() {
    bindNotice();
    if (!sky.notice) return;
    // 等开场动画整层淡出之后再问，别和启动动画抢注意力
    whenSplashDone(async () => {
      if (S.state === 'playing' || S.state === 'paused') return;
      if (window.PracticeMode && window.PracticeMode.isOpen()) return;
      if (window.ScoreEditor && window.ScoreEditor.isOpen()) return;
      if (window.Recorder && window.Recorder.isOpen()) return;

      let n = null;
      try {
        n = await sky.notice.check();
      } catch (_) {
        return;
      }
      if (!n || !n.id || noticeCur) return;

      const seen = String((S.settings && S.settings.noticeSeenId) || '');
      const muted = !!(S.settings && S.settings.noticeMuted);
      if (muted && seen === n.id) return; // 同一条公告已经说过不再提醒
      showNotice(n);
    });
  }

  /* ───────────── 启动 ───────────── */
  async function boot() {
    // 兜底：万一主进程的 is-live 没送到，1.1 秒后自己放行，别让界面一直黑着
    setTimeout(() => {
      if (!document.body.classList.contains('is-live')) document.body.classList.add('is-live');
    }, 1100);

    S.settings = await sky.settings.get();
    S.speed = S.settings.speed;
    S.pressMs = S.settings.pressMs;
    S.countdown = Number.isFinite(S.settings.countdownSec) ? S.settings.countdownSec : 3;

    S.timbre = S.settings.timbre || 'piano';
    // 播放行为：总开关 + 三选一模式（旧配置的迁移在主进程 loadSettings 里做）
    S.playMode = ['loop', 'seq', 'shuffle'].includes(S.settings.playMode) ? S.settings.playMode : 'seq';
    S.playBehavior = S.settings.playBehavior === true;
    S.audioFollow = !!S.settings.audioFollow;
    S.compactMode = S.settings.compactMode !== false;
    S.bgImage = S.settings.bgImage || '';
    S.glassBlur = S.settings.glassBlur == null ? 28 : S.settings.glassBlur;
    S.bgDim = S.settings.bgDim == null ? 55 : S.settings.bgDim;
    S.favorites = Array.isArray(S.settings.favorites) ? S.settings.favorites.slice() : [];
    S.recent = Array.isArray(S.settings.recent) ? S.settings.recent.slice() : [];
    synth.setTimbre(S.timbre);
    applyAppearance();

    renderKeyboard();
    renderKeymapEditor();
    applySettingsToUI();
    bind();
    bindUpdate();
    initUpdate();
    initNotice();
    await loadLibrary(S.settings.libraryDir);
    refreshGame();
    setInterval(refreshGame, 5000);
    initV13();
    requestAnimationFrame(tick);
  }

  boot().catch((e) => {
    console.error(e);
    setStatus('初始化失败', 'error');
  });

  // 调试入口（--demo 用），不影响正常使用
  window.__sky = {
    openScore, S, openSheet, closeSheet, renderKeymapEditor,
    practice: () => el.btnPractice && el.btnPractice.click(),
    editor: () => el.btnNewScore && el.btnNewScore.click(),
    editFile,
    editCurrent,
    checkUpdate,
    showUpdateToast,
    hideUpdateToast,
    nav: navTrack,
    playerEvent: onPlayerEvent,
    exitCompact,
    enterCompact,
    showNotice,
    dismissNotice
  };
})();
