'use strict';
/**
 * 「音频 / 视频转曲谱」界面（依赖 audio-analyze.js 的纯算法 + 主进程 media:pick / media:read）
 * 流程：选文件 → 读字节 → WebAudio 解码（视频/特殊音频退回 <video> 实时抓音）→ 识别 → 进编辑器微调
 */
window.Transcriber = (() => {
  const $ = (id) => document.getElementById(id);
  const MAX_SEC = 480; // 最多处理 8 分钟
  const VIDEO_EXT = ['mp4', 'm4v', 'mov', 'webm', 'mkv', 'avi', 'flv', 'wmv'];
  const MIME = {
    mp3: 'audio/mpeg', wav: 'audio/wav', flac: 'audio/flac', ogg: 'audio/ogg', m4a: 'audio/mp4', aac: 'audio/aac', opus: 'audio/ogg',
    mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska', avi: 'video/x-msvideo', flv: 'video/x-flv', wmv: 'video/x-ms-wmv',
  };

  let layer = null;
  let els = null;
  let open_ = false;
  let filePath = '';
  let fileName = '';
  let busy = false;
  let cancelFlag = false;
  let lastResult = null;

  function build() {
    if (layer) return;
    layer = document.createElement('section');
    layer.className = 'trans is-hidden';
    layer.id = 'transcribe';
    layer.setAttribute('role', 'dialog');
    layer.setAttribute('aria-modal', 'true');
    layer.innerHTML = [
      '<header class="tr-head">',
      '  <div><h2>音频 / 视频转曲谱</h2><p class="tr-sub">把录音、伴奏或视频里的旋律识别成光遇 15 键曲谱</p></div>',
      '  <button class="icon-btn" id="trClose" aria-label="关闭"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg></button>',
      '</header>',
      '<div class="tr-body">',
      '  <div class="tr-file-row">',
      '    <button class="mini-btn is-primary" id="trPick">选择音频 / 视频文件</button>',
      '    <span class="tr-file" id="trFile">支持 mp3 / wav / flac / ogg / m4a / aac 与 mp4 / mov / webm 视频</span>',
      '  </div>',
      '  <div class="tr-opts">',
      '    <label class="tr-opt"><span>识别灵敏度</span><input type="range" id="trSens" min="20" max="90" step="5" value="55" /><b id="trSensVal">55</b></label>',
      '    <label class="tr-opt"><span>BPM</span><select id="trBpmMode" class="lib-select"><option value="auto">自动识别</option><option value="manual">手动指定</option></select></label>',
      '    <label class="tr-opt"><span>指定 BPM</span><input type="number" id="trBpm" class="num-input" min="40" max="240" step="1" value="120" disabled /></label>',
      '    <label class="tr-opt"><span>调性</span><select id="trKey" class="lib-select">',
      '      <option value="auto" selected>自动识别</option>',
      '      <option value="0">C 调</option><option value="1">♭D 调</option><option value="2">D 调</option><option value="3">♭E 调</option>',
      '      <option value="4">E 调</option><option value="5">F 调</option><option value="6">♯F 调</option><option value="7">G 调</option>',
      '      <option value="8">♭A 调</option><option value="9">A 调</option><option value="10">♭B 调</option><option value="11">B 调</option>',
      '    </select></label>',
      '    <label class="tr-opt"><span>同时音</span><select id="trChord" class="lib-select"><option value="3" selected>自动和弦（最多三音）</option><option value="2">最多双音（和弦）</option><option value="1">单音（仅旋律）</option></select></label>',
      '  </div>',
      '  <div class="tr-progress is-hidden" id="trProgWrap">',
      '    <div class="tr-bar"><div class="tr-bar-fill" id="trBarFill"></div></div>',
      '    <p class="tr-prog-text" id="trProgText">准备中…</p>',
      '  </div>',
      '  <p class="tr-err is-hidden" id="trErr"></p>',
      '  <div class="tr-result is-hidden" id="trResult">',
      '    <p class="tr-res-title" id="trResTitle"></p>',
      '    <p class="tr-res-sub" id="trResSub"></p>',
      '    <div class="tr-actions"><button class="mini-btn is-primary" id="trOpen">在编辑器中打开</button><button class="mini-btn" id="trAgain">换一个文件</button></div>',
      '  </div>',
      '  <div class="tr-actions tr-run">',
      '    <button class="mini-btn is-primary" id="trStart">开始识别</button>',
      '    <button class="mini-btn is-hidden" id="trCancel">取消</button>',
      '  </div>',
      '  <p class="tr-note">原理：先检测起音并估测 BPM，把音频对齐到八分音符槽位；每个槽位对比起音前 / 起音后的基频与高次谐波谱，只有真正新按下（或重新击键）的音才会被记为音符，旧音延音不会重复报音；同一槽位可识别最多三个同时音（三指和弦），选中后扣掉其谐波投影避免八度鬼影。调性会自动识别大调主音（C / D / …）并选择与录音音区匹配的八度，也可手动指定。适合钢琴 / 八音盒 / 笛子等清晰录音与演奏视频；带复杂伴奏的歌曲仍可能有误识别，生成后可在编辑器里逐音微调。视频会从头播放一遍来抓取声音（最多 8 分钟，请勿静音播放）。</p>',
      '</div>',
    ].join('');
    document.body.appendChild(layer);

    els = {
      close: $('trClose'), pick: $('trPick'), file: $('trFile'),
      sens: $('trSens'), sensVal: $('trSensVal'), bpmMode: $('trBpmMode'), bpm: $('trBpm'), key: $('trKey'), chord: $('trChord'),
      progWrap: $('trProgWrap'), barFill: $('trBarFill'), progText: $('trProgText'), err: $('trErr'),
      result: $('trResult'), resTitle: $('trResTitle'), resSub: $('trResSub'), open: $('trOpen'), again: $('trAgain'),
      start: $('trStart'), cancel: $('trCancel'),
    };

    els.close.addEventListener('click', close);
    els.pick.addEventListener('click', pickFile);
    els.again.addEventListener('click', async () => {
      els.result.classList.add('is-hidden');
      await pickFile();
    });
    els.sens.addEventListener('input', () => { els.sensVal.textContent = els.sens.value; });
    els.bpmMode.addEventListener('change', () => {
      els.bpm.disabled = els.bpmMode.value !== 'manual';
    });
    els.start.addEventListener('click', () => start());
    els.cancel.addEventListener('click', () => { cancelFlag = true; els.progText.textContent = '正在取消…'; });
    els.open.addEventListener('click', openInEditor);
    layer.addEventListener('mousedown', (e) => { if (e.target === layer) close(); });
  }

  function open() {
    build();
    open_ = true;
    layer.classList.remove('is-hidden');
    els.err.classList.add('is-hidden');
  }

  function close() {
    if (!open_) return;
    cancelFlag = true;
    open_ = false;
    if (layer) layer.classList.add('is-hidden');
  }

  async function pickFile() {
    try {
      const p = await sky.media.pick();
      if (!p) return;
      filePath = p;
      fileName = String(p).split(/[\\/]/).pop();
      lastResult = null;
      els.file.textContent = fileName;
      els.file.title = p;
      els.err.classList.add('is-hidden');
      els.result.classList.add('is-hidden');
      els.start.disabled = false;
    } catch (e) {
      showErr('选择文件失败：' + ((e && e.message) || e));
    }
  }

  function showErr(msg) {
    els.err.textContent = msg;
    els.err.classList.remove('is-hidden');
  }

  function setProg(frac, text) {
    els.progWrap.classList.remove('is-hidden');
    const pct = Math.max(0, Math.min(100, Math.round(frac * 100)));
    els.barFill.style.width = pct + '%';
    if (text) els.progText.textContent = text;
  }

  /** 解码成 22050Hz 单声道 Float32；优先 decodeAudioData，失败则用 <video> 实时捕获 */
  async function decodeToMono(bytes, name, onProg, isCancel) {
    const ext = (name.split('.').pop() || '').toLowerCase();
    // 1) WebAudio 直接解码（快，不依赖实时播放）
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      const ac = new AC();
      const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      const buf = await ac.decodeAudioData(ab);
      try { ac.close(); } catch (_) {}
      if (buf.duration > MAX_SEC + 0.5) throw new Error(`音频超过 ${MAX_SEC / 60} 分钟，请剪短后再试`);
      const sr = buf.sampleRate;
      const n = Math.min(buf.length, Math.floor(MAX_SEC * sr));
      const mono = new Float32Array(n);
      const chs = buf.numberOfChannels || 1;
      for (let c = 0; c < chs; c++) {
        const d = buf.getChannelData(c);
        for (let i = 0; i < n; i++) mono[i] += d[i];
      }
      if (chs > 1) for (let i = 0; i < n; i++) mono[i] /= chs;
      return AudioAnalyze.resample(mono, sr, 22050);
    } catch (e) {
      const msg = String((e && e.message) || e);
      if (msg.includes('分钟')) throw e;
      // 解码失败（视频容器 / 不支持的编码）→ 走实时抓音兜底
    }

    // 2) 兜底：<video> 播放 + MediaElementSource + ScriptProcessor 录下 PCM
    if (isCancel && isCancel()) throw new Error('已取消');
    return await captureByElement(bytes, ext, onProg, isCancel);
  }

  function captureByElement(bytes, ext, onProg, isCancel) {
    return new Promise((resolve, reject) => {
      const mime = MIME[ext] || 'application/octet-stream';
      const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
      const el = document.createElement('video');
      el.preload = 'auto';
      el.playsInline = true;
      el.style.cssText = 'position:fixed;left:-9999px;top:-9999px;width:2px;height:2px;opacity:0.01;pointer-events:none;';
      document.body.appendChild(el);
      let ac = null;
      let done = false;
      let proc = null;
      const cleanup = () => {
        try { el.pause(); el.removeAttribute('src'); el.load(); } catch (_) {}
        try { el.remove(); } catch (_) {}
        try { URL.revokeObjectURL(url); } catch (_) {}
        try { if (proc) proc.disconnect(); } catch (_) {}
        try { if (ac) ac.close(); } catch (_) {}
      };
      const finish = (err, res) => {
        if (done) return;
        done = true;
        cleanup();
        if (err) reject(err);
        else resolve(res);
      };

      el.onerror = () => finish(new Error('这个文件无法解码（格式不受支持，可先转成 mp3 或 mp4）'));
      el.onloadedmetadata = async () => {
        if (!isFinite(el.duration) || el.duration <= 0) return finish(new Error('读取不到时长，无法解码'));
        if (el.duration > MAX_SEC + 1) return finish(new Error(`音频超过 ${MAX_SEC / 60} 分钟，请剪短后再试`));
        try {
          const AC = window.AudioContext || window.webkitAudioContext;
          ac = new AC();
          await ac.resume();
          const src = ac.createMediaElementSource(el);
          proc = ac.createScriptProcessor(4096, 2, 2);
          const zero = ac.createGain();
          zero.gain.value = 0;
          const chunks = [];
          let total = 0;
          const limit = Math.floor(MAX_SEC * ac.sampleRate);
          proc.onaudioprocess = (ev) => {
            if (done) return;
            if (isCancel && isCancel()) return finish(new Error('已取消'));
            const a = ev.inputBuffer.getChannelData(0);
            const b = ev.inputBuffer.numberOfChannels > 1 ? ev.inputBuffer.getChannelData(1) : a;
            const len = a.length;
            const m = new Float32Array(len);
            for (let i = 0; i < len; i++) m[i] = (a[i] + b[i]) * 0.5;
            chunks.push(m);
            total += len;
            if (total > limit + ac.sampleRate) return finish(new Error('音频过长'));
            if (onProg && el.duration) onProg(Math.min(1, el.currentTime / el.duration));
          };
          src.connect(proc);
          proc.connect(zero);
          zero.connect(ac.destination);
          el.onended = () => {
            const mono = new Float32Array(total);
            let off = 0;
            for (const c of chunks) {
              mono.set(c, off);
              off += c.length;
            }
            try {
              const rs = AudioAnalyze.resample(mono, ac.sampleRate, 22050);
              finish(null, rs);
            } catch (e) {
              finish(e);
            }
          };
          const p = el.play();
          if (p && p.catch) p.catch((e) => finish(new Error('无法播放该文件：' + ((e && e.message) || e))));
        } catch (e) {
          finish(e);
        }
      };
      el.src = url;
    });
  }

  async function start(overridePath) {
    if (busy) return null;
    if (overridePath) {
      build();
      filePath = String(overridePath);
      fileName = filePath.split(/[\\/]/).pop();
      lastResult = null;
      els.file.textContent = fileName;
      els.file.title = filePath;
      els.err.classList.add('is-hidden');
      els.result.classList.add('is-hidden');
    }
    if (!filePath) {
      showErr('先点「选择音频 / 视频文件」');
      return null;
    }
    busy = true;
    cancelFlag = false;
    lastResult = null;
    els.err.classList.add('is-hidden');
    els.result.classList.add('is-hidden');
    els.start.disabled = true;
    els.cancel.classList.remove('is-hidden');
    setProg(0.02, '读取文件…');
    try {
      const r = await sky.media.read(filePath);
      if (!r || !r.ok) throw new Error((r && r.error) || '读取文件失败');
      const bytes = r.data instanceof Uint8Array ? r.data : new Uint8Array(r.data);
      setProg(0.05, '解码音频…（视频会从头播放一遍抓取声音）');
      const samples = await decodeToMono(bytes, r.name || fileName, (f) => {
        setProg(0.05 + 0.55 * f, `正在提取声音 ${Math.round(f * 100)}%…`);
      }, () => cancelFlag);
      if (cancelFlag) throw new Error('已取消');
      setProg(0.65, '识别调性、音高与和弦…');
      await new Promise((res) => setTimeout(res, 40));
      const sens = Number(els.sens.value) / 100;
      const maxChord = Number(els.chord.value) || 3;
      const bpmOpt = els.bpmMode.value === 'manual' ? Math.max(40, Math.min(240, Number(els.bpm.value) || 120)) : null;
      const keyOpt = els.key && els.key.value !== 'auto' ? Number(els.key.value) : null;
      const res = AudioAnalyze.analyze(samples, 22050, { sensitivity: sens, maxChord, bpm: bpmOpt, key: keyOpt });
      if (!res.notes.length) throw new Error('没有识别到音符：换一段旋律更清晰、音量更大的片段，或把灵敏度调高');
      setProg(0.97, `识别完成：${res.notes.length} 个音符`);
      lastResult = {
        name: (fileName || '音频转谱').replace(/\.[^.]+$/, ''),
        author: '音频转谱',
        bpm: res.bpm,
        notes: res.notes,
        file: '',
        keyName: res.keyName,
      };
      let last = 0;
      for (const n of res.notes) if (n.t > last) last = n.t;
      const slotSize = new Map();
      for (const n of res.notes) slotSize.set(n.t, (slotSize.get(n.t) || 0) + 1);
      let chordGroups = 0;
      let tripleGroups = 0;
      for (const size of slotSize.values()) {
        if (size >= 2) chordGroups++;
        if (size >= 3) tripleGroups++;
      }
      const chordText = chordGroups ? ` · ${chordGroups} 处和弦${tripleGroups ? `（三音 ${tripleGroups}）` : ''}` : '';
      els.resTitle.textContent = `识别到 ${res.notes.length} 个音符${chordText} · BPM ${res.bpm} · 约 ${(last / 1000).toFixed(1)}s`;
      const keyText = `${res.keyManual ? '指定调性' : '识别调性'} ${res.keyName} 调` + (res.keyManual ? '' : `（音阶匹配 ${Math.round((res.keyConfidence || 0) * 100)}%）`);
      els.resSub.textContent = `${keyText} · 原始起音 ${res.onsets} 个 · 有效音符 ${res.raw} 个 · 量化网格 1/8 拍（${Math.round(res.grid)}ms）`;
      els.result.classList.remove('is-hidden');
      els.progWrap.classList.add('is-hidden');
      return lastResult;
    } catch (e) {
      const msg = String((e && e.message) || e);
      els.progWrap.classList.add('is-hidden');
      showErr(msg === '已取消' ? '已取消' : '识别失败：' + msg);
      return null;
    } finally {
      busy = false;
      cancelFlag = false;
      els.start.disabled = false;
      els.cancel.classList.add('is-hidden');
    }
  }

  function openInEditor() {
    if (!lastResult || !lastResult.notes.length) return;
    const flat = [];
    for (const n of lastResult.notes) flat.push(n.t, n.idx, 1);
    const keymap = (window.__sky && window.__sky.S && window.__sky.S.settings && window.__sky.S.settings.keymap) || [];
    close();
    window.ScoreEditor.openFromScore(
      { name: lastResult.name, author: lastResult.author, bpm: lastResult.bpm, pitch: lastResult.keyName || '', file: '' },
      flat,
      keymap
    );
  }

  function isOpen() {
    return open_;
  }

  return { open, close, isOpen, run: start };
})();