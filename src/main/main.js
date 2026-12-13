'use strict';
const { app, BrowserWindow, ipcMain, dialog, globalShortcut, screen, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { Worker } = require('worker_threads');

const { parseScore, scanLibrary, pickInstrument } = require('./parser');
const { DEFAULT_SKY_KEYS, ALT_SKY_KEYS, scancodeOf } = require('./scancode');
const input = require('./input');
const win32x = require('./win32');
const updater = require('./updater');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const CTRL_RUN = 0;
const CTRL_PAUSE = 1;
const CTRL_STOP = 2;

let win = null;
let worker = null;
let ctrlBuf = null;
let settings = null;
let current = null; // { score, instrument, file }
let lastProgress = { t: 0, index: 0, total: 0 };

const DEFAULTS = {
  libraryDir: 'D:\\Downloads\\SkyAutoMusic\\score\\score',
  keymap: DEFAULT_SKY_KEYS.slice(),
  pressMs: 40,
  speed: 1,
  transpose: 0,
  countdownSec: 3,
  hotkeys: { toggle: 'Alt+F9', stop: 'Alt+F10', prev: 'Control+Alt+Left', next: 'Control+Alt+Right' },
  favorites: [],
  recent: [],
  loop: false,
  audioFollow: false,
  compactMode: true,
  timbre: 'piano',
  bgImage: '',
  glassBlur: 28,
  bgDim: 55,
  checkUpdate: true,
  skippedVersion: '',
};

let hotkeyStatus = { toggle: false, stop: false, prev: false, next: false };

function configPath() {
  return path.join(app.getPath('userData'), 'config.json');
}

/** 运行日志：打包后看不到控制台，出问题靠这个定位 */
function logLine(...args) {
  try {
    const line = `[${new Date().toISOString()}] ${args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')}\n`;
    fs.appendFileSync(path.join(app.getPath('userData'), 'player.log'), line);
  } catch {}
}

function loadSettings() {
  try {
    const raw = fs.readFileSync(configPath(), 'utf8');
    const parsed = JSON.parse(raw);
    settings = { ...DEFAULTS, ...parsed, hotkeys: { ...DEFAULTS.hotkeys, ...(parsed.hotkeys || {}) } };
    if (!Array.isArray(settings.keymap) || settings.keymap.length !== 15) settings.keymap = DEFAULT_SKY_KEYS.slice();
    // v1.4：默认热键简化为 Alt+F9 / Alt+F10，旧配置自动迁移
    const _hk = settings.hotkeys || {};
    if (_hk.toggle === 'Control+Alt+F9') _hk.toggle = 'Alt+F9';
    if (_hk.stop === 'Control+Alt+F10') _hk.stop = 'Alt+F10';

    // 旧版本默认 25ms 太短会导致掉帧时漏音，迁移到 40ms 并写回
    if (settings.pressMs === 25) {
      settings.pressMs = 40;
      setTimeout(() => { try { saveSettings({}); } catch {} }, 0);
    }
  } catch {
    settings = { ...DEFAULTS, keymap: DEFAULT_SKY_KEYS.slice(), hotkeys: { ...DEFAULTS.hotkeys } };
  }
  return settings;
}

function saveSettings(patch) {
  settings = { ...settings, ...patch };
  if (patch && patch.hotkeys) {
    settings.hotkeys = { ...settings.hotkeys, ...patch.hotkeys };
    hotkeyStatus = registerHotkeys();
  }
  try {
    fs.writeFileSync(configPath(), JSON.stringify(settings, null, 2), 'utf8');
  } catch (e) {
    console.error('保存设置失败', e);
  }
  return settings;
}

function createWindow() {
  // 按实际可用工作区定窗口大小，避开高 DPI 下超出屏幕
  const work = screen.getPrimaryDisplay().workAreaSize;
  const winW = Math.max(900, Math.min(1120, work.width - 80));
  const winH = Math.max(540, Math.min(760, work.height - 60));

  win = new BrowserWindow({
    width: winW,
    height: winH,
    minWidth: 860,
    minHeight: 520,
    center: true,
    show: false,
    frame: false,
    roundedCorners: true,
    backgroundColor: '#0a0e15',
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
    },
  });

  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  win.once('ready-to-show', () => {
    win.show();
    try {
      win.setBackgroundMaterial('none');
    } catch {}

    // 调试：--shot 启动参数会在渲染完成后截图并退出，用于界面验收
    if (process.argv.includes('--shot') || process.argv.some((a) => a.startsWith('--demo='))) {
      const demoArg = process.argv.find((a) => a.startsWith('--demo='));
      const demo = demoArg ? demoArg.slice('--demo='.length) : null;

      setTimeout(async () => {
        try {
          if (demo) {
            const sample = 'D:\\\\Downloads\\\\SkyAutoMusic\\\\score\\\\score\\\\溯.json';
            if (demo === 'sheet') {
              await win.webContents.executeJavaScript('window.__sky.openSheet()');
              await new Promise((r) => setTimeout(r, 720));
            } else if (demo === 'score') {              await win.webContents.executeJavaScript(
                `window.__sky.openScore(${JSON.stringify(sample.replace(/\\\\/g, '\\'))})`
              );
              await new Promise((r) => setTimeout(r, 900));
            } else if (demo === 'practice') {
              await win.webContents.executeJavaScript(
                `window.__sky.openScore(${JSON.stringify(sample.replace(/\\\\/g, '\\'))})`
              );
              await new Promise((r) => setTimeout(r, 800));
              await win.webContents.executeJavaScript('window.__sky.practice()');
              await new Promise((r) => setTimeout(r, 600));
            } else if (demo === 'practice-report') {
              await win.webContents.executeJavaScript(
                `window.__sky.openScore(${JSON.stringify(sample.replace(/\\\\/g, '\\'))})`
              );
              await new Promise((r) => setTimeout(r, 800));
              await win.webContents.executeJavaScript('window.__sky.practice()');
              await new Promise((r) => setTimeout(r, 420));
              // 制造几次按错，好让复盘面板有数据
              await win.webContents.executeJavaScript(`
                (() => {
                  const ks = ['y','u','i','o','p','h','j','k','l',';','n','m',',','.','/'];
                  for (const k of ks) {
                    document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
                  }
                  document.getElementById('prStat').click();
                })()
              `);
              await new Promise((r) => setTimeout(r, 520));
            } else if (demo === 'keys-diag') {
              await win.webContents.executeJavaScript(
                `window.__sky.openScore(${JSON.stringify(sample.replace(/\\\\/g, '\\'))})`
              );
              await new Promise((r) => setTimeout(r, 800));
              await win.webContents.executeJavaScript('window.__sky.practice()');
              await new Promise((r) => setTimeout(r, 600));
              const kd = await win.webContents.executeJavaScript(`
                (() => {
                  const box = document.getElementById('prKeys');
                  const cs = getComputedStyle(box);
                  const r = (n) => { const b = n.getBoundingClientRect(); return [Math.round(b.x), Math.round(b.width), Math.round(b.height)]; };
                  const kids = [...box.children];
                  return {
                    cols: cs.gridTemplateColumns,
                    rows: cs.gridTemplateRows,
                    gap: cs.gap,
                    width: cs.width,
                    count: kids.length,
                    first: r(kids[0]),
                    second: r(kids[1]),
                    fifth: r(kids[4]),
                    side: (() => { const s = document.querySelector('.pr-side'); const b = s.getBoundingClientRect(); return [Math.round(b.x), Math.round(b.width)]; })(),
                    sideBtns: [...document.querySelectorAll('.pr-side .mini-btn')].map((b) => [b.textContent, Math.round(b.getBoundingClientRect().width)])
                  };
                })()
              `);
              console.log('KEYS ' + JSON.stringify(kd));
              await new Promise((r) => setTimeout(r, 240));
            } else if (demo === 'practice-duo') {
              await win.webContents.executeJavaScript(
                `window.__sky.openScore(${JSON.stringify(sample.replace(/\\\\/g, '\\'))})`
              );
              await new Promise((r) => setTimeout(r, 800));
              await win.webContents.executeJavaScript('window.__sky.practice()');
              await new Promise((r) => setTimeout(r, 500));
              const duo = await win.webContents.executeJavaScript(`
                (() => {
                  const read = () => ({
                    prog: document.getElementById('prProg').textContent,
                    acc: document.getElementById('prAcc').textContent
                  });
                  const before = read();
                  const cur = [...document.querySelectorAll('.pr-pkey.is-next')].map((n) => n.dataset.idx);
                  for (const k of ['y', 'k']) {
                    document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
                  }
                  return { before, cur, after: read() };
                })()
              `);
              console.log('DUO ' + JSON.stringify(duo));
              await new Promise((r) => setTimeout(r, 320));
            } else if (demo === 'editor-play') {
              await win.webContents.executeJavaScript('window.__sky.editor()');
              await new Promise((r) => setTimeout(r, 420));
              await win.webContents.executeJavaScript('window.ScoreEditor.seedDemo()');
              await new Promise((r) => setTimeout(r, 320));
              const pl = await win.webContents.executeJavaScript(`
                (() => {
                  const t0 = document.getElementById('edTime').textContent;
                  document.getElementById('edPlay').click();
                  return { t0 };
                })()
              `);
              await new Promise((r) => setTimeout(r, 700));
              const pl2 = await win.webContents.executeJavaScript(`
                (() => ({
                  t1: document.getElementById('edTime').textContent,
                  pauseVisible: !document.getElementById('edIcoPause').classList.contains('is-hidden')
                }))()
              `);
              console.log('PLAY ' + JSON.stringify(Object.assign(pl, pl2)));
              await new Promise((r) => setTimeout(r, 260));
            } else if (demo === 'diag') {
              await win.webContents.executeJavaScript('window.__sky.editor()');
              await new Promise((r) => setTimeout(r, 500));
              const d = await win.webContents.executeJavaScript(`
                (() => {
                  const out = {};
                  const pick = (el) => el ? (el.id || (typeof el.className === 'string' ? el.className : el.tagName) || el.tagName) : 'null';
                  const inp = document.getElementById('edName');
                  if (inp) {
                    const b = inp.getBoundingClientRect();
                    out.inputRect = [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)];
                    out.inputAt = pick(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2));
                    inp.focus();
                    out.active = pick(document.activeElement);
                    inp.value = '测试';
                    out.valueOk = inp.value === '测试';
                    out.readonly = inp.readOnly;
                    out.region = getComputedStyle(inp).webkitAppRegion || 'none';
                  }
                  const play = document.getElementById('edPlay');
                  if (play) {
                    const b = play.getBoundingClientRect();
                    out.playRect = [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)];
                    out.playAt = pick(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2));
                  }
                  out.headRegion = getComputedStyle(document.querySelector('.ed-head')).webkitAppRegion || 'none';
                  return out;
                })()
              `);
              console.log('DIAG ' + JSON.stringify(d));
              await new Promise((r) => setTimeout(r, 260));
            } else if (demo === 'editor-sel') {
              await win.webContents.executeJavaScript('window.__sky.editor()');
              await new Promise((r) => setTimeout(r, 420));
              await win.webContents.executeJavaScript('window.ScoreEditor.seedDemo()');
              await new Promise((r) => setTimeout(r, 300));
              // 右键框选一段，再 Ctrl+C
              await win.webContents.executeJavaScript(`
                (() => {
                  const c = document.getElementById('edRoll');
                  const r = c.getBoundingClientRect();
                  const y = Math.round(r.top + r.height * 0.5);
                  const mk = (t, x, extra) => new MouseEvent(t, Object.assign({ bubbles: true, cancelable: true, clientX: Math.round(r.left + x), clientY: y }, extra));
                  c.dispatchEvent(mk('mousedown', 60, { button: 2, buttons: 2 }));
                  window.dispatchEvent(mk('mousemove', 430, { buttons: 2 }));
                  window.dispatchEvent(mk('mouseup', 430, { button: 2 }));
                  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', ctrlKey: true, bubbles: true, cancelable: true }));
                })()
              `);
              await new Promise((r) => setTimeout(r, 420));
            } else if (demo === 'editor-existing') {
              await win.webContents.executeJavaScript(
                `window.__sky.editFile(${JSON.stringify(sample.replace(/\\\\/g, '\\'))})`
              );
              await new Promise((r) => setTimeout(r, 760));
            } else if (demo === 'ctx') {
              await new Promise((r) => setTimeout(r, 500));
              await win.webContents.executeJavaScript(`
                (() => {
                  const row = document.querySelector('.lib-item');
                  if (!row) return;
                  const r = row.getBoundingClientRect();
                  row.dispatchEvent(new MouseEvent('contextmenu', {
                    bubbles: true, cancelable: true,
                    clientX: Math.round(r.left + 70), clientY: Math.round(r.top + 12)
                  }));
                })()
              `);
              await new Promise((r) => setTimeout(r, 420));
            } else if (demo === 'editor') {
              await win.webContents.executeJavaScript('window.__sky.editor()');
              await new Promise((r) => setTimeout(r, 420));
              await win.webContents.executeJavaScript('window.ScoreEditor.seedDemo()');
              await new Promise((r) => setTimeout(r, 400));
            } else if (demo === 'hotkeys') {
              await win.webContents.executeJavaScript('window.__sky.openSheet()');
              await new Promise((r) => setTimeout(r, 520));
              await win.webContents.executeJavaScript(
                "document.querySelector('.sheet-body').scrollTop = 99999"
              );
              await new Promise((r) => setTimeout(r, 320));
            } else if (demo === 'update') {
              const info = await updater.check();
              console.log('UPDATE ' + JSON.stringify(info));
              await win.webContents.executeJavaScript(
                `(() => {
                   const info = ${JSON.stringify(JSON.stringify(info))};
                   const o = JSON.parse(info);
                   if (o && o.ok && o.hasUpdate) window.__sky.showUpdateToast(o);
                   else window.__sky.showUpdateToast({ latest: '1.99.0', current: o.current || '1.9.0', sourceLabel: 'Gitee', notes: '· 修复练习模式同时按下两个键只成功一个\\n· 编辑器新增框选复制粘贴\\n· 悬浮条支持暂停后展开' });
                 })()`
              );
              await new Promise((r) => setTimeout(r, 400));
            } else if (demo === 'settings-update') {
              await win.webContents.executeJavaScript('window.__sky.openSheet()');
              await new Promise((r) => setTimeout(r, 500));
              await win.webContents.executeJavaScript(
                "document.querySelector('.sheet-body').scrollTop = 99999"
              );
              await new Promise((r) => setTimeout(r, 320));
            } else if (demo === 'compact') {
              win.setMinimumSize(360, 92);
              win.setSize(420, 104);
              win.setResizable(false);
              await win.webContents.executeJavaScript("document.body.classList.add('is-compact')");
              await new Promise((r) => setTimeout(r, 500));
            }
          }
          if (process.argv.includes('--shot')) {
            const img = await win.webContents.capturePage();
            const out = path.join(app.getPath('userData'), 'shot.png');
            fs.writeFileSync(out, img.toPNG());
            console.log('SHOT_SAVED', out);
          }
        } catch (e) {
          console.error('SHOT_FAIL', e);
        }
        if (process.argv.includes('--shot')) app.quit();
      }, 3200);
    }
  });

  const push = () => win && win.webContents.send('window:state', { maximized: win.isMaximized() });
  win.on('maximize', push);
  win.on('unmaximize', push);
  win.on('closed', () => (win = null));
}

/* ---------------- 播放控制 ---------------- */

function stopWorker() {
  if (!worker) return;
  try {
    if (ctrlBuf) Atomics.store(new Int32Array(ctrlBuf), 0, CTRL_STOP);
  } catch {}
  try {
    worker.postMessage({ type: 'stop' });
  } catch {}
  const w = worker;
  worker = null;
  setTimeout(() => {
    try {
      w.terminate();
    } catch {}
  }, 400);
}

async function startPlay(opts) {
  stopWorker();
  if (!current) return { ok: false, error: '未选择曲谱' };

  // —— 前置：把光遇切到前台。SendInput 只送前台窗口，这一步失败就绝不能开始 ——
  const game = win32x.findGameWindow();
  logLine('start', 'score=' + (current.file || ''), 'game=' + (game ? `${game.exe}|${game.title}` : 'NOT_FOUND'), 'admin=' + isAdmin());
  if (!game) {
    return { ok: false, code: 'NO_GAME', error: '没有找到光遇窗口，请先启动游戏' };
  }

  let ok = win32x.focusWindow(game.hwnd);
  if (!ok) {
    await sleep(160);
    ok = win32x.focusWindow(game.hwnd);
  }
  logLine('focus', 'ok=' + ok, 'foreground=' + win32x.foregroundInfo().exe);
  if (!ok) {
    return {
      ok: false,
      code: 'NO_FOCUS',
      error: isAdmin()
        ? '无法把光遇切到前台，请手动点一下游戏窗口后重试'
        : '需要以管理员身份运行：光遇是管理员权限，本程序的按键会被系统拦截',
    };
  }
  // 切过去之后稍等，避免游戏还没拿到焦点就开始发键
  await sleep(120);

  const score = applyTranspose(current.score, settings.transpose);
  const part = pickInstrument(score, current.instrument || score.instruments[0]);

  const notes = part.notes.map((n) => ({ t: n.t, idx: n.idx }));
  if (!notes.length) return { ok: false, error: '该声部没有音符' };

  ctrlBuf = new SharedArrayBuffer(4);
  new Int32Array(ctrlBuf)[0] = CTRL_RUN;

  const payload = {
    notes,
    keymap: settings.keymap.slice(),
    pressMs: Number(opts && opts.pressMs) || settings.pressMs,
    speed: Number(opts && opts.speed) || settings.speed,
    seekMs: Number(opts && opts.seekMs) || 0,
    ctrl: ctrlBuf,
    gameHwnd: Number(game.hwnd),
  };

  worker = new Worker(path.join(__dirname, 'player-worker.js'), { workerData: payload });

  worker.on('message', (msg) => {
    if (msg.type === 'progress') lastProgress = msg;
    if (msg.type === 'done' || msg.type === 'stopped' || msg.type === 'error') {
      lastProgress = { t: msg.t || 0, index: 0, total: 0 };
    }
    if (['done', 'stopped', 'error', 'lostfocus', 'focuslost', 'refocus'].includes(msg.type)) {
      logLine('worker', msg.type, msg.message || (msg.exe ? `${msg.exe}|${msg.title}` : ''));
    }
    if (win) win.webContents.send('player:event', msg);
    if (msg.type === 'done' || msg.type === 'stopped') {
      worker = null;
      ctrlBuf = null;
    }
  });
  worker.on('error', (err) => {
    if (win) win.webContents.send('player:event', { type: 'error', message: err.message });
    worker = null;
    ctrlBuf = null;
  });
  worker.on('exit', () => {
    if (worker) worker = null;
  });

  return { ok: true, noteCount: notes.length, duration: part.duration };
}

function applyTranspose(score, semis) {
  const n = Number(semis) || 0;
  if (!n) return score;
  const notes = score.notes
    .map((x) => ({ ...x, idx: x.idx + n }))
    .filter((x) => x.idx >= 0 && x.idx <= 14);
  return { ...score, notes, noteCount: notes.length };
}

/* ---------------- IPC ---------------- */

function registerIpc() {
  ipcMain.handle('settings:get', () => settings);
  ipcMain.handle('settings:set', (_e, patch) => saveSettings(patch));

  ipcMain.handle('library:scan', (_e, dir) => {
    const target = dir || settings.libraryDir;
    if (!target || !fs.existsSync(target)) return { dir: target, items: [], error: '目录不存在' };
    const items = scanLibrary(target);
    return { dir: target, items };
  });

  // 单曲元信息：曲库悬浮提示用，解析结果缓存
  const metaCache = new Map();
  ipcMain.handle('library:meta', (_e, file) => {
    if (metaCache.has(file)) return metaCache.get(file);
    let out;
    try {
      const s = parseScore(file);
      out = {
        ok: true,
        name: s.name,
        author: s.author,
        bpm: s.bpm,
        noteCount: s.noteCount,
        duration: s.duration,
        instruments: (s.instruments || []).length,
        pitchLevel: s.pitchLevel,
      };
    } catch (e) {
      out = { ok: false, code: e.code || 'ERR', error: e.message, name: path.basename(file, path.extname(file)) };
    }
    metaCache.set(file, out);
    return out;
  });

  ipcMain.handle('library:choose', async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'] });
    if (r.canceled || !r.filePaths.length) return null;
    saveSettings({ libraryDir: r.filePaths[0] });
    return r.filePaths[0];
  });

  ipcMain.handle('library:open-file', async () => {
    const r = await dialog.showOpenDialog(win, {
      properties: ['openFile'],
      filters: [{ name: 'SkyStudio 曲谱', extensions: ['json', 'txt'] }],
    });
    if (r.canceled || !r.filePaths.length) return null;
    return r.filePaths[0];
  });

  ipcMain.handle('score:load', (_e, file) => {
    try {
      const score = parseScore(file);
      current = { score, instrument: score.instruments[0] || 1, file };
      const flat = [];
      for (const n of score.notes) {
        flat.push(n.t, n.idx, n.inst);
      }
      return {
        ok: true,
        meta: {
          name: score.name,
          author: score.author,
          transcribedBy: score.transcribedBy,
          bpm: score.bpm,
          pitchLevel: score.pitchLevel,
          instruments: score.instruments,
          noteCount: score.noteCount,
          duration: score.duration,
          dropped: score.dropped,
          file: score.file,
        },
        notes: flat,
      };
    } catch (e) {
      return { ok: false, code: e.code || 'ERR', error: e.message, file };
    }
  });

  ipcMain.handle('score:set-instrument', (_e, inst) => {
    if (!current) return null;
    current.instrument = inst;
    const focused = pickInstrument(current.score, inst);
    return { instrument: inst, noteCount: focused.noteCount, duration: focused.duration };
  });

  // 导出自制曲谱
  ipcMain.handle('score:save-as', async (_e, payload) => {
    try {
      const { json, name } = payload || {};
      if (typeof json !== 'string' || !json) return { ok: false, error: '内容为空' };
      const safe = String(name || '新曲谱').replace(/[\\/:*?"<>|]/g, '_').slice(0, 60) || '新曲谱';
      const dir = settings.libraryDir || app.getPath('documents');
      const res = await dialog.showSaveDialog(win, {
        title: '导出曲谱',
        defaultPath: path.join(dir, `${safe}.json`),
        filters: [{ name: '曲谱 JSON', extensions: ['json'] }]
      });
      if (res.canceled || !res.filePath) return { ok: false, canceled: true };
      fs.writeFileSync(res.filePath, json, 'utf8');
      return { ok: true, file: res.filePath };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });

  // 覆盖保存到指定曲谱文件（先留一份 .bak）
  ipcMain.handle('score:save-to', async (_e, payload) => {
    try {
      const { json, file } = payload || {};
      if (typeof json !== 'string' || !json) return { ok: false, error: '内容为空' };
      if (!file) return { ok: false, error: '没有目标文件' };
      if (!fs.existsSync(file)) return { ok: false, error: '原文件已不存在' };
      const bak = file + '.bak';
      if (!fs.existsSync(bak)) {
        try { fs.copyFileSync(file, bak); } catch (_) {}
      }
      fs.writeFileSync(file, json, 'utf8');
      return { ok: true, file };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });

  // 通用确认框：返回按钮下标
  ipcMain.handle('app:confirm', async (_e, payload) => {
    const p = payload || {};
    const buttons = Array.isArray(p.buttons) && p.buttons.length ? p.buttons : ['确定', '取消'];
    const res = await dialog.showMessageBox(win, {
      type: p.type || 'warning',
      title: p.title || '确认',
      message: p.message || '',
      detail: p.detail || '',
      buttons,
      defaultId: Number.isInteger(p.defaultId) ? p.defaultId : 0,
      cancelId: Number.isInteger(p.cancelId) ? p.cancelId : buttons.length - 1,
      noLink: true
    });
    return { index: res.response };
  });

  ipcMain.handle('player:start', async (_e, opts) => {
    try {
      return await startPlay(opts);
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });

  // 光遇窗口探测：给 UI 显示「已连接 / 未找到」
  ipcMain.handle('game:status', () => {
    try {
      const g = win32x.findGameWindow();
      return {
        found: !!g,
        title: g ? g.title : '',
        exe: g ? g.exe : '',
        admin: isAdmin(),
        foreground: win32x.foregroundInfo().title,
      };
    } catch (e) {
      return { found: false, error: e.message, admin: isAdmin() };
    }
  });

  ipcMain.handle('player:pause', () => {
    if (ctrlBuf) Atomics.store(new Int32Array(ctrlBuf), 0, CTRL_PAUSE);
    return true;
  });

  // 继续演奏前必须把光遇重新切到前台，否则按键会送到本程序
  ipcMain.handle('player:resume', () => {
    try {
      const game = win32x.findGameWindow();
      if (!game) return { ok: false, error: '没有找到光遇窗口，请先启动游戏' };
      let ok = win32x.focusWindow(game.hwnd);
      if (!ok) {
        ok = win32x.focusWindow(game.hwnd);
      }
      logLine('resume', 'focus=' + ok, 'foreground=' + win32x.foregroundInfo().exe);
      if (!ok) return { ok: false, error: '无法把光遇切到前台，请手动点一下游戏窗口后重试' };
      if (ctrlBuf) {
        Atomics.store(new Int32Array(ctrlBuf), 0, CTRL_RUN);
        Atomics.notify(new Int32Array(ctrlBuf), 0);
      }
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });

  ipcMain.handle('player:stop', () => {
    if (ctrlBuf) {
      Atomics.store(new Int32Array(ctrlBuf), 0, CTRL_STOP);
      Atomics.notify(new Int32Array(ctrlBuf), 0);
    }
    return true;
  });

  ipcMain.handle('player:test-key', (_e, idx) => {
    const key = settings.keymap[idx];
    if (!key) return false;
    try {
      input.beginHighResTimer();
      input.tap(key, 60);
      return true;
    } catch (e) {
      return false;
    }
  });

  ipcMain.handle('keymap:probe', (_e, key) => scancodeOf(key) !== 0);

  ipcMain.handle('window:minimize', () => win && win.minimize());

  // 悬浮条：播放时缩成置顶小窗，停止后恢复原尺寸
  let compactBackup = null;
  ipcMain.handle('window:compact', (_e, on) => {
    if (!win) return false;
    try {
      if (on) {
        if (!compactBackup) {
          compactBackup = {
            bounds: win.getBounds(),
            min: win.getMinimumSize(),
            max: win.isMaximized(),
            full: win.isFullScreen()
          };
        }
        win.setMinimumSize(360, 92);
        const area = screen.getPrimaryDisplay().workArea;
        win.setAlwaysOnTop(true, 'screen-saver');
        // 全屏/最大化时先退出，否则 setSize 无效
        if (compactBackup && compactBackup.full) win.setFullScreen(false);
        if (win.isMaximized()) win.unmaximize();
        win.setSize(420, 104);
        win.setPosition(
          Math.round(area.x + area.width - 436),
          Math.round(area.y + area.height - 124)
        );
        win.setResizable(false);
      } else {
        win.setAlwaysOnTop(false);
        win.setResizable(true);
        if (compactBackup) {
          const b = compactBackup;
          compactBackup = null;
          win.setMinimumSize(b.min[0], b.min[1]);
          if (b.full) {
            win.setFullScreen(true);
          } else if (b.max) {
            win.maximize();
          } else {
            win.setSize(b.bounds.width, b.bounds.height);
            win.center();
          }
        } else {
          win.setMinimumSize(860, 520);
          win.center();
        }
      }
      return true;
    } catch (e) {
      logLine('compact', 'fail', e.message);
      return false;
    }
  });

  ipcMain.handle('app:choose-bg', async () => {
    const r = await dialog.showOpenDialog(win, {
      properties: ['openFile'],
      filters: [{ name: '图片', extensions: ['jpg', 'jpeg', 'png', 'webp', 'bmp'] }],
    });
    if (r.canceled || !r.filePaths.length) return null;
    return r.filePaths[0];
  });
  ipcMain.handle('window:maximize', () => {
    if (!win) return false;
    win.isMaximized() ? win.unmaximize() : win.maximize();
    return win.isMaximized();
  });
  ipcMain.handle('window:close', () => win && win.close());

  ipcMain.handle('update:check', () => updater.check());

  ipcMain.handle('app:open-url', (_e, url) => {
    if (typeof url !== 'string' || !/^https:\/\//i.test(url)) return { ok: false };
    shell.openExternal(url);
    return { ok: true };
  });

  ipcMain.handle('app:info', () => ({
    version: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    platform: process.platform,
    admin: isAdmin(),
    defaultKeys: DEFAULT_SKY_KEYS,
    altKeys: ALT_SKY_KEYS,
    hotkeyStatus,
    hotkeys: settings.hotkeys,
  }));
}

let adminCache = null;
function isAdmin() {
  if (adminCache !== null) return adminCache;
  try {
    const { execSync } = require('child_process');
    execSync('net session', { stdio: 'ignore', timeout: 1500, windowsHide: true });
    adminCache = true;
  } catch {
    adminCache = false;
  }
  return adminCache;
}

function registerHotkeys() {
  globalShortcut.unregisterAll();
  const { toggle, stop, prev, next } = settings.hotkeys || {};
  const okToggle = toggle
    ? globalShortcut.register(toggle, () => {
        if (!ctrlBuf) return;
        const arr = new Int32Array(ctrlBuf);
        const mode = Atomics.load(arr, 0);
        if (mode === CTRL_PAUSE) {
          Atomics.store(arr, 0, CTRL_RUN);
          Atomics.notify(arr, 0);
          win?.webContents.send('player:event', { type: 'resumed' });
        } else if (mode === CTRL_RUN) {
          Atomics.store(arr, 0, CTRL_PAUSE);
          win?.webContents.send('player:event', { type: 'paused' });
        }
      })
    : false;
  const okStop = stop
    ? globalShortcut.register(stop, () => {
        if (ctrlBuf) {
          Atomics.store(new Int32Array(ctrlBuf), 0, CTRL_STOP);
          Atomics.notify(new Int32Array(ctrlBuf), 0);
        }
      })
    : false;
  const okPrev = prev
    ? globalShortcut.register(prev, () => {
        win?.webContents.send('player:event', { type: 'nav', dir: -1 });
      })
    : false;
  const okNext = next
    ? globalShortcut.register(next, () => {
        win?.webContents.send('player:event', { type: 'nav', dir: 1 });
      })
    : false;
  return { toggle: !!okToggle, stop: !!okStop, prev: !!okPrev, next: !!okNext };
}

/* ---------------- 启动：光遇一般是管理员权限，本程序必须是同级才能注入 ---------------- */
function buildArgs() {
  const raw = process.argv.slice(app.isPackaged ? 1 : 2).filter((a) => a !== '--elevated');
  raw.push('--elevated'); // 二段标记：提权后的实例不再申请单实例锁、不再提权
  return raw.map((a) => (/[\s"]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a)).join(' ');
}

function relaunchAsAdmin() {
  try {
    return win32x.shellExecuteRunas(process.execPath, buildArgs() || null, process.cwd());
  } catch (e) {
    console.error('提权失败:', e.message);
    return false;
  }
}

const skipElevate =
  process.argv.includes('--no-elevate') ||
  process.argv.includes('--shot') ||
  process.argv.some((a) => a.startsWith('--demo='));

function bootstrap() {
  loadSettings();
  registerIpc();
  createWindow();
  hotkeyStatus = registerHotkeys();
  logLine('boot', 'admin=' + isAdmin(), 'elevated=' + ELEVATED, 'argv=' + process.argv.slice(1).join(' '));
  console.log('热键注册:', hotkeyStatus, '| 管理员:', isAdmin());

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}

const ELEVATED = process.argv.includes('--elevated');
const SHOT_MODE = process.argv.includes('--shot') || process.argv.some((a) => a.startsWith('--demo='));

if (!ELEVATED && !SHOT_MODE && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });

  if (!ELEVATED && !skipElevate && !isAdmin()) {
    // UAC 是同步的：用户点「是」返回成功，点「否」返回失败
    if (relaunchAsAdmin()) {
      app.quit();
    } else {
      app.whenReady().then(bootstrap);
    }
  } else {
    app.whenReady().then(bootstrap);
  }
}

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  stopWorker();
  input.endHighResTimer();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
