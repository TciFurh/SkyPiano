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
const film = require('./film');
const midi = require('./midi');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const CTRL_RUN = 0;
const CTRL_PAUSE = 1;
const CTRL_STOP = 2;

let win = null;
let worker = null;
let ctrlBuf = null;
let settings = null;
let current = null; // { score, instrument, file }
let demoStubStart = false; // 仅 --shot 截图验收用：player:start 假装成功，好走通播放行为续播成功分支
let demoStartCount = 0;
let lastProgress = { t: 0, index: 0, total: 0 };

const DEFAULTS = {
  libraryDir: 'D:\\Downloads\\SkyAutoMusic\\score\\score',
  keymap: DEFAULT_SKY_KEYS.slice(),
  pressMs: 40,
  speed: 1,
  transpose: 0,
  countdownSec: 3,
  hotkeys: { toggle: 'Alt+F9', stop: 'Alt+F10', prev: 'Control+Shift+Left', next: 'Control+Shift+Right' },
  favorites: [],
  recent: [],
  playBehavior: false,
  playMode: 'seq', // 'loop' 单曲循环 | 'seq' 顺序播放 | 'shuffle' 随机播放
  audioFollow: false,
  compactMode: true,
  timbre: 'piano',
  bgImage: '',
  glassBlur: 28,
  bgDim: 55,
  checkUpdate: true,
  skippedVersion: '',
  hkMigrated: false,
  noticeSeenId: '',
  noticeMuted: false,
  // v1.17
  playlists: [],
  activePlaylist: '',
  sortMode: 'name',
  compactOpacity: 0.94,
  compactPos: null,
  compactClickThrough: false,
  stopAfterPlays: 0,
  stopAfterMin: 0,
  playerMode: false,
};

let hotkeyStatus = { toggle: false, stop: false, prev: false, next: false };
let hotkeyReasons = { toggle: 'ok', stop: 'ok', prev: 'ok', next: 'ok' };

/* Ctrl+Alt+方向键 会被 Intel 显卡驱动的「旋转屏幕」热键抢走，注册必然失败；
   系统级保留组合也注册不上，统一前置拦截，别让用户白按。 */
const RESERVED_HOTKEYS = new Set([
  'alt+f4', 'alt+tab', 'alt+esc', 'alt+space',
  'control+alt+delete', 'control+alt+backspace', 'control+shift+escape',
  'control+escape', 'super+tab', 'super+space', 'super+d', 'super+e',
  'super+i', 'super+l', 'super+r', 'super+s', 'super+left', 'super+right',
  'super+up', 'super+down',
]);

const HOTKEY_LABELS = { toggle: '暂停/继续', stop: '停止', prev: '上一首', next: '下一首' };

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
    // 被旧版写坏过的配置里，缺失/空值的热键回落到默认，别让用户对着空键位发呆
    const mergedHk = { ...DEFAULTS.hotkeys };
    for (const [k, v] of Object.entries(parsed.hotkeys || {})) {
      if (typeof v === 'string' && v.trim()) mergedHk[k] = v.trim();
    }
    settings = { ...DEFAULTS, ...parsed, hotkeys: mergedHk };
    // v1.16：原「循环播放 / 顺序播放」两个开关合并为「启用播放行为 + 播放模式」，旧配置自动迁移
    if (parsed.playBehavior === undefined && (parsed.loop || parsed.sequential)) {
      settings.playBehavior = true;
      if (!['loop', 'seq', 'shuffle'].includes(parsed.playMode)) settings.playMode = parsed.loop ? 'loop' : 'seq';
    }
    delete settings.loop;
    delete settings.sequential;
    if (!Array.isArray(settings.keymap) || settings.keymap.length !== 15) settings.keymap = DEFAULT_SKY_KEYS.slice();
    // v1.17：歌单与量化停止等新配置做一次清洗，坏数据不要让界面崩
    if (!Array.isArray(settings.playlists)) settings.playlists = [];
    settings.playlists = settings.playlists
      .filter((p) => p && typeof p.id === 'string' && p.id)
      .map((p) => ({
        id: p.id,
        name: String(p.name || '未命名歌单').slice(0, 40) || '未命名歌单',
        files: Array.isArray(p.files) ? p.files.filter((f) => typeof f === 'string') : [],
      }));
    if (!['name', 'dur', 'bpm', 'notes'].includes(settings.sortMode)) settings.sortMode = 'name';
    settings.compactOpacity = Math.max(0.3, Math.min(1, Number(settings.compactOpacity) || 0.94));
    settings.stopAfterPlays = Math.max(0, Math.min(99, Math.round(Number(settings.stopAfterPlays) || 0)));
    settings.stopAfterMin = Math.max(0, Math.min(999, Math.round(Number(settings.stopAfterMin) || 0)));
    settings.playerMode = !!settings.playerMode;
    settings.compactClickThrough = !!settings.compactClickThrough;
    // v1.4：默认热键简化为 Alt+F9 / Alt+F10，旧配置自动迁移
    const _hk = settings.hotkeys || {};
    if (_hk.toggle === 'Control+Alt+F9') _hk.toggle = 'Alt+F9';
    if (_hk.stop === 'Control+Alt+F10') _hk.stop = 'Alt+F10';

    // v1.10.2：Ctrl+Alt+方向键 与 Intel 显卡「旋转屏幕」热键冲突，一次性迁到 Ctrl+Shift+方向键
    if (!settings.hkMigrated) {
      if (_hk.prev === 'Control+Alt+Left') _hk.prev = 'Control+Shift+Left';
      if (_hk.next === 'Control+Alt+Right') _hk.next = 'Control+Shift+Right';
      settings.hkMigrated = true;
      setTimeout(() => { try { saveSettings({}); } catch {} }, 0);
    }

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
  if (!patch || typeof patch !== 'object') return settings;

  // 嵌套对象必须单独合并：直接 {...settings, ...patch} 会把 hotkeys 整体替换成
  // patch 里的那一项，其余三项从配置里消失（v1.10.1 及以前的老 bug）
  const rest = { ...patch };
  delete rest.hotkeys;
  settings = { ...settings, ...rest };

  if (patch.hotkeys && typeof patch.hotkeys === 'object') {
    const next = { ...(settings.hotkeys || {}) };
    for (const [k, v] of Object.entries(patch.hotkeys)) {
      if (typeof v === 'string') next[k] = v;
    }
    settings.hotkeys = next;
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
  const filmArg = process.argv.find((a) => a.startsWith('--film='));
  const filmScene = filmArg ? filmArg.slice('--film='.length) : null;
  // 按实际可用工作区定窗口大小，避开高 DPI 下超出屏幕
  const work = screen.getPrimaryDisplay().workAreaSize;
  const winW = filmScene ? 1600 : Math.max(900, Math.min(1120, work.width - 80));
  const winH = filmScene ? 900 : Math.max(540, Math.min(760, work.height - 60));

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

    // 宣传片录制：--film=<scene>，逐帧抓图后由 ffmpeg 合成
    if (filmScene) {
      const sample = 'D:\\Downloads\\SkyAutoMusic\\score\\score\\溯.json';
      setTimeout(() => {
        film.run(win, filmScene, sample, app).catch((e) => {
          console.log('FILM_FATAL ' + String(e && e.message));
          app.quit();
        });
      }, 150);
      return;
    }

    // 调试：--shot 启动参数会在渲染完成后截图并退出，用于界面验收
    const shotMode = process.argv.includes('--shot') || process.argv.some((a) => a.startsWith('--demo='));
    const demoArg = process.argv.find((a) => a.startsWith('--demo='));
    const demo = demoArg ? demoArg.slice('--demo='.length) : null;

    if (shotMode && demo !== 'splash' && demo !== 'notice-live') {
      // 截图时跳过开场动画，否则拍到的是黑屏
      win.webContents
        .executeJavaScript(
          "(() => { const s = document.getElementById('splash'); if (s) s.remove(); document.body.classList.remove('is-booting'); document.body.classList.add('is-live'); })()"
        )
        .catch(() => {});
    } else {
      // 等窗口真正显示后再启动开场动画，避免在后台把 2 秒动画跑完
      win.webContents
        .executeJavaScript(
          "requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.add('is-live')))"
        )
        .catch(() => {});
    }

    if (shotMode) {
      setTimeout(async () => {
        try {
          if (demo) {
            const sample = 'D:\\\\Downloads\\\\SkyAutoMusic\\\\score\\\\score\\\\溯.json';
            if (demo.startsWith('script:')) {
              // 自动化验收：--demo=script:<文件> 把一段 async 函数体丢进渲染进程执行，返回 JSON 打到 stdout
              const sf = demo.slice('script:'.length);
              try {
                const code = fs.readFileSync(sf, 'utf8');
                const r = await win.webContents.executeJavaScript(`(async () => { ${code} })()`);
                console.log('SCRIPT_RESULT ' + JSON.stringify(r === undefined ? null : r));
              } catch (e) {
                console.log('SCRIPT_ERROR ' + String((e && (e.stack || e.message)) || e));
              }
              await new Promise((r) => setTimeout(r, 400));
            } else if (demo === 'splash') {
              // 把动画停在文字刚好清晰、还没开始淡出的位置
              await new Promise((r) => setTimeout(r, 1300));
              await win.webContents.executeJavaScript(
                "document.getAnimations().filter(a => (a.animationName || '').startsWith('splash')).forEach(a => { try { a.pause(); a.currentTime = 1620; } catch (e) {} })"
              );
              await new Promise((r) => setTimeout(r, 240));
            } else if (demo === 'sheet') {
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
            } else if (demo === 'nav') {
              // 演奏中切歌：没有光遇时应当只报错、不展开界面、不重来倒计时
              await win.webContents.executeJavaScript(
                `window.__sky.openScore(${JSON.stringify(sample.replace(/\\\\/g, '\\'))})`
              );
              await new Promise((r) => setTimeout(r, 700));
              const before = await win.webContents.executeJavaScript(
                "JSON.stringify({state:window.__sky.S.state,compact:document.body.classList.contains('is-compact')})"
              );
              await win.webContents.executeJavaScript("window.__sky.S.state='playing'");
              const p = win.webContents.executeJavaScript('window.__sky.nav(1)');
              await new Promise((r) => setTimeout(r, 900));
              const after = await win.webContents.executeJavaScript(
                "JSON.stringify({status:document.getElementById('status').textContent,compact:document.body.classList.contains('is-compact'),state:window.__sky.S.state})"
              );
              console.log('NAV_BEFORE ' + before);
              console.log('NAV_AFTER ' + after);
              await p.catch(() => {});
            } else if (demo === 'rec') {
              await win.webContents.executeJavaScript(
                'window.Recorder.open(window.__sky.S.settings.keymap, 120)'
              );
              await new Promise((r) => setTimeout(r, 420));
              await win.webContents.executeJavaScript(
                'window.Recorder._hit(0); window.Recorder._hit(4);'
              );
              await new Promise((r) => setTimeout(r, 320));
              await win.webContents.executeJavaScript('window.Recorder._hit(7)');
              await new Promise((r) => setTimeout(r, 320));
              await win.webContents.executeJavaScript('window.Recorder._hit(2)');
              await new Promise((r) => setTimeout(r, 380));
            } else if (demo === 'rec-done') {
              await win.webContents.executeJavaScript(
                'window.Recorder.open(window.__sky.S.settings.keymap, 120)'
              );
              await new Promise((r) => setTimeout(r, 380));
              for (let i = 0; i < 12; i++) {
                const idx = [0, 2, 4, 7, 9, 11, 13, 14, 11, 7, 4, 2][i];
                await win.webContents.executeJavaScript('window.Recorder._hit(' + idx + ')');
                await new Promise((r) => setTimeout(r, 210));
              }
              await win.webContents.executeJavaScript("document.getElementById('recName').value='录制测试'");
              await win.webContents.executeJavaScript("document.getElementById('recDone').click()");
              await new Promise((r) => setTimeout(r, 900));
              const recInfo = await win.webContents.executeJavaScript(
                "JSON.stringify({edOpen: window.ScoreEditor.isOpen(), count: document.querySelectorAll('.ed-note').length})"
              );
              console.log('REC_DONE ' + recInfo);
            } else if (demo === 'notice-live') {
              // 走真实时序：开场动画 → 动画结束 → 拉公告 → 弹出
              await new Promise((r) => setTimeout(r, 6200));
              const st = await win.webContents.executeJavaScript(
                "JSON.stringify({open: !document.getElementById('notice').classList.contains('is-hidden'), title: document.getElementById('ntTitle').textContent, splashGone: (() => { const s = document.getElementById('splash'); return !s || getComputedStyle(s).visibility === 'hidden' || getComputedStyle(s).opacity === '0'; })()})"
              );
              console.log('NOTICE_LIVE ' + st);
              await new Promise((r) => setTimeout(r, 300));
            } else if (demo === 'notice') {
              await win.webContents.executeJavaScript(
                `window.__sky.showNotice({
                   id: 'demo-1',
                   title: 'v1.13.0 已发布：录制成谱上线',
                   body: '【新增】照着琴键弹一遍就能生成曲谱\\n点工具栏「录制」，第一个音自动起表，弹完直接进编辑器微调，导出的格式和现有曲谱完全一致。\\n\\n【调整】开场动画放慢，文字聚焦更从容\\n\\n【说明】这是公告功能的第一次使用\\n以后每次有新公告都会在这里出现；不想再看到同一份公告，可以点「不再提醒」。',
                   level: 'info',
                   link: { text: '查看更新说明', url: 'https://gitee.com/Tloml-Starry/SkyPiano/releases' }
                 })`
              );
              await new Promise((r) => setTimeout(r, 520));
            } else if (demo === 'hotkey-rec') {
              await win.webContents.executeJavaScript('window.__sky.openSheet()');
              await new Promise((r) => setTimeout(r, 520));
              await win.webContents.executeJavaScript(
                "document.querySelector('.sheet-body').scrollTop = 99999"
              );
              await new Promise((r) => setTimeout(r, 300));
              await win.webContents.executeJavaScript("document.getElementById('hkStop').click()");
              await new Promise((r) => setTimeout(r, 500));
              await win.webContents.executeJavaScript(
                "document.dispatchEvent(new KeyboardEvent('keydown',{key:'F8',altKey:true,bubbles:true,cancelable:true}))"
              );
              await new Promise((r) => setTimeout(r, 900));
              const st = await win.webContents.executeJavaScript(
                "JSON.stringify({t:document.getElementById('hkStop').textContent,cls:document.getElementById('hkStop').className,hint:document.getElementById('hkHint').textContent,cfg:0})"
              );
              console.log('HOTKEY_REC ' + st);
            } else if (demo === 'hotkey-guard') {
              await win.webContents.executeJavaScript('window.__sky.openSheet()');
              await new Promise((r) => setTimeout(r, 520));
              await win.webContents.executeJavaScript(
                "document.querySelector('.sheet-body').scrollTop = 99999"
              );
              await new Promise((r) => setTimeout(r, 280));
              const fire = (obj) =>
                `document.dispatchEvent(new KeyboardEvent('keydown',${JSON.stringify({
                  bubbles: true,
                  cancelable: true,
                  ...obj,
                })}))`;

              // 1) 与「下一首」重复：应被拦下且不落字
              await win.webContents.executeJavaScript("document.getElementById('hkPrev').click()");
              await new Promise((r) => setTimeout(r, 380));
              await win.webContents.executeJavaScript(fire({ key: 'ArrowRight', ctrlKey: true, shiftKey: true }));
              await new Promise((r) => setTimeout(r, 600));
              console.log(
                'GUARD_DUP ' +
                  (await win.webContents.executeJavaScript(
                    "JSON.stringify({hint:document.getElementById('hkHint').textContent,t:document.getElementById('hkPrev').textContent,rec:document.getElementById('hkPrev').className.includes('is-rec')})"
                  ))
              );

              // 2) 已被其他程序占用的 Alt+F10：先让 stop 让位，避免命中「重复」分支
              await win.webContents.executeJavaScript(
                "window.sky.settings.set({hotkeys:{stop:'Alt+F11'}})"
              );
              await new Promise((r) => setTimeout(r, 320));
              await win.webContents.executeJavaScript("document.getElementById('hkToggle').click()");
              await new Promise((r) => setTimeout(r, 500));
              await win.webContents.executeJavaScript(fire({ key: 'F10', altKey: true }));
              await new Promise((r) => setTimeout(r, 800));
              console.log(
                'GUARD_OCC ' +
                  (await win.webContents.executeJavaScript(
                    "JSON.stringify({hint:document.getElementById('hkHint').textContent,t:document.getElementById('hkToggle').textContent,rec:document.getElementById('hkToggle').className.includes('is-rec')})"
                  ))
              );

              // 3) Esc 取消应恢复原值
              await win.webContents.executeJavaScript(fire({ key: 'Escape' }));
              await new Promise((r) => setTimeout(r, 700));
              console.log(
                'GUARD_ESC ' +
                  (await win.webContents.executeJavaScript(
                    "JSON.stringify({t:document.getElementById('hkToggle').textContent,rec:document.getElementById('hkToggle').className.includes('is-rec')})"
                  ))
              );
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
            } else if (demo === 'seq' || demo === 'loop' || demo === 'shuffle' || demo === 'mode') {
              // 播放行为：点开药丸 → 选模式 → 假装正在演奏 → 让 worker 报 done → 看接下来怎么播
              const sampleReal = sample.replace(/\\\\/g, '\\');
              await win.webContents.executeJavaScript(`window.__sky.openScore(${JSON.stringify(sampleReal)})`);
              await new Promise((r) => setTimeout(r, 800));
              // 截图前把开场淡入直接落定，免得拍到虚焦的主界面
              const settle = `const sh = document.querySelector('.shell'); if (sh) { sh.style.transition = 'none'; sh.style.opacity = '1'; sh.style.filter = 'none'; }`;
              if (demo === 'mode') {
                await win.webContents.executeJavaScript(`(() => { ${settle} document.getElementById('modePill').click(); })()`);
                await new Promise((r) => setTimeout(r, 480));
              } else {
                const mode = demo; // seq | loop | shuffle
                await win.webContents.executeJavaScript(`
                  (() => {
                    ${settle}
                    document.getElementById('modePill').click();
                    const b = document.querySelector('#modePop .mode-opt[data-mode="${mode}"]');
                    if (b) b.click();
                  })()
                `);
                await new Promise((r) => setTimeout(r, 160));
                demoStubStart = true;
                const out = await win.webContents.executeJavaScript(`
                  (async () => {
                    const S = window.__sky.S;
                    const list = S.libView;
                    const i = list.findIndex((x) => x.file === S.score.file);
                    const before = { name: S.score.name, idx: i, total: list.length };
                    S.state = 'playing';
                    window.__sky.playerEvent({ type: 'done' });
                    await new Promise((r) => setTimeout(r, 1100));
                    const cb = document.getElementById('cbSeq');
                    const pill = document.getElementById('modePill');
                    return {
                      before,
                      after: {
                        name: S.score.name,
                        sameFile: S.score.file === ${JSON.stringify(sampleReal)},
                        state: S.state,
                        status: document.getElementById('status').textContent,
                        cbSeq: cb.textContent,
                        cbSeqHidden: cb.classList.contains('is-hidden'),
                        compact: document.body.classList.contains('is-compact'),
                        pillOn: pill.classList.contains('is-on'),
                        pillText: pill.textContent,
                        behavior: S.playBehavior,
                        mode: S.playMode,
                        shufflePos: S.shufflePos,
                        shuffleTotal: S.shuffleTotal,
                        bagLeft: S.shuffleBag.length,
                      },
                    };
                  })()
                `);
                console.log(demo.toUpperCase() + ' ' + JSON.stringify(Object.assign({ starts: demoStartCount }, out)));
                demoStubStart = false;
                await new Promise((r) => setTimeout(r, 300));
              }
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

  /* 曲库索引缓存：userData/library-index.json 记录每个已解析文件的大小+mtime 与元信息，
     下次扫描只重解析新增/改动的文件，千首级曲库二次启动从几秒降到几十毫秒 */
  const metaCache = new Map();
  let libIndex = null;
  let libIndexDirty = false;
  let libIndexTimer = null;
  const libraryIndexPath = () => path.join(app.getPath('userData'), 'library-index.json');
  const loadLibIndex = () => {
    if (libIndex) return libIndex;
    try {
      const raw = JSON.parse(fs.readFileSync(libraryIndexPath(), 'utf8'));
      libIndex = raw && typeof raw === 'object' && raw.files && typeof raw.files === 'object' ? raw : { v: 1, files: {} };
    } catch {
      libIndex = { v: 1, files: {} };
    }
    return libIndex;
  };
  const saveLibIndexSoon = () => {
    libIndexDirty = true;
    if (libIndexTimer) return;
    libIndexTimer = setTimeout(() => {
      libIndexTimer = null;
      if (!libIndexDirty || !libIndex) return;
      libIndexDirty = false;
      try {
        const tmp = libraryIndexPath() + '.tmp';
        fs.writeFileSync(tmp, JSON.stringify(libIndex), 'utf8');
        fs.renameSync(tmp, libraryIndexPath());
      } catch (e) {
        logLine('libindex', 'save fail', e.message);
      }
    }, 700);
  };
  const computeMeta = (file) => {
    try {
      const s = parseScore(file);
      return {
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
      return { ok: false, code: e.code || 'ERR', error: e.message, name: path.basename(file, path.extname(file)) };
    }
  };

  ipcMain.handle('library:scan', async (_e, dir) => {
    const target = dir || settings.libraryDir;
    if (!target || !fs.existsSync(target)) return { dir: target, items: [], error: '目录不存在' };
    const base = scanLibrary(target);
    const idx = loadLibIndex();
    const files = idx.files;
    const t0 = Date.now();
    let parsedCount = 0;
    const items = [];
    const live = new Set();
    for (let i = 0; i < base.length; i++) {
      const it = base[i];
      live.add(it.file);
      const mtimeMs = it.mtimeMs || 0;
      let entry = files[it.file];
      if (!entry || entry.mtimeMs !== mtimeMs || entry.size !== it.size || !entry.meta) {
        entry = { mtimeMs, size: it.size, meta: computeMeta(it.file) };
        files[it.file] = entry;
        parsedCount++;
        if (win && !win.isDestroyed()) {
          win.webContents.send('library:progress', { done: i + 1, total: base.length, parsing: true });
          if (i % 12 === 11) await new Promise((r) => setImmediate(r));
        }
      }
      const item = { file: it.file, name: it.name, size: it.size, meta: entry.meta };
      if (entry.meta && entry.meta.ok) {
        item.bpm = entry.meta.bpm;
        item.duration = entry.meta.duration;
        item.noteCount = entry.meta.noteCount;
        item.author = entry.meta.author;
      }
      items.push(item);
    }
    // 清理目标目录下已不存在的文件缓存（其它目录的条目保留）
    const prefix = target.endsWith(path.sep) ? target : target + path.sep;
    for (const f of Object.keys(files)) if (!live.has(f) && f.startsWith(prefix)) delete files[f];
    if (parsedCount) saveLibIndexSoon();
    logLine('scan', 'files=' + base.length, 'parsed=' + parsedCount, 'ms=' + (Date.now() - t0));
    return { dir: target, items, parsed: parsedCount };
  });

  // 单曲元信息：先查内存缓存，再查磁盘索引，最后才解析文件
  ipcMain.handle('library:meta', (_e, file) => {
    if (metaCache.has(file)) return metaCache.get(file);
    let out;
    try {
      const st = fs.statSync(file);
      const mtimeMs = Math.round(st.mtimeMs);
      const files = loadLibIndex().files;
      let entry = files[file];
      if (entry && entry.mtimeMs === mtimeMs && entry.size === st.size && entry.meta) {
        out = entry.meta;
      } else {
        out = computeMeta(file);
        files[file] = { mtimeMs, size: st.size, meta: out };
        saveLibIndexSoon();
      }
    } catch (e) {
      out = { ok: false, code: e.code || 'ERR', error: e.message, name: path.basename(file, path.extname(file)) };
    }
    metaCache.set(file, out);
    return out;
  });

  /* 拖拽导入：目录→设为曲库目录；json→复制进曲库；mid→返回路径给编辑器导入 */
  ipcMain.handle('library:drop-paths', (_e, paths) => {
    const list = Array.isArray(paths) ? paths.filter((p) => typeof p === 'string' && p) : [];
    const out = { dir: '', imported: 0, skipped: 0, midi: [], importedFiles: [], error: '' };
    for (const p of list) {
      try {
        const st = fs.statSync(p);
        if (st.isDirectory()) {
          saveSettings({ libraryDir: p });
          out.dir = p;
        } else if (/\.json$/i.test(p)) {
          const libDir = settings.libraryDir;
          if (!libDir || !fs.existsSync(libDir)) {
            out.skipped++;
            out.error = '曲库目录不存在';
            continue;
          }
          if (path.dirname(p) === path.resolve(libDir)) continue;
          const base = path.basename(p);
          let dest = path.join(libDir, base);
          if (fs.existsSync(dest)) {
            try {
              if (fs.readFileSync(p).equals(fs.readFileSync(dest))) {
                out.skipped++;
                continue;
              }
            } catch {}
            const stem = base.replace(/\.json$/i, '');
            let n = 2;
            while (fs.existsSync(dest)) dest = path.join(libDir, `${stem} (${n++}).json`);
          }
          fs.copyFileSync(p, dest);
          out.imported++;
          out.importedFiles.push(dest);
        } else if (/\.(mid|midi)$/i.test(p)) {
          out.midi.push(p);
        }
      } catch (e) {
        out.error = e.message;
      }
    }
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
          arrangedBy: score.arrangedBy,
          transcribedBy: score.transcribedBy,
          permission: score.permission,
          isComposed: score.isComposed,
          bitsPerPage: score.bitsPerPage,
          bpm: score.bpm,
          pitch: score.pitch,
          pitchLevel: score.pitchLevel,
          type: score.type,
          version: score.version,
          reverb: score.reverb,
          data: score.data,
          sheetInstruments: score.sheetInstruments,
          rawColumns: score.rawColumns,
          source: score.source,
          sourceRepository: score.sourceRepository,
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
      metaCache.delete(file);
      try {
        const files = loadLibIndex().files;
        if (files[file]) delete files[file];
        saveLibIndexSoon();
      } catch {}
      return { ok: true, file };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });

  /* ── MIDI：导出 / 导入（光遇 15 键 ↔ 标准 MIDI） ── */
  ipcMain.handle('score:export-midi', async (_e, payload) => {
    try {
      const { notes, bpm, name } = payload || {};
      const buf = midi.buildMidi(notes || [], bpm || 120);
      const safe = String(name || '新曲谱').replace(/[\\/:*?"<>|]/g, '_').slice(0, 60) || '新曲谱';
      const dir = settings.libraryDir || app.getPath('documents');
      const res = await dialog.showSaveDialog(win, {
        title: '导出 MIDI',
        defaultPath: path.join(dir, `${safe}.mid`),
        filters: [{ name: 'MIDI 文件', extensions: ['mid'] }],
      });
      if (res.canceled || !res.filePath) return { ok: false, canceled: true };
      fs.writeFileSync(res.filePath, buf);
      return { ok: true, file: res.filePath, noteCount: Array.isArray(notes) ? notes.length : 0 };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });

  const readMidiFile = (file) => {
    const parsed = midi.parseMidi(fs.readFileSync(file));
    const mapped = midi.mapMidiToKeys(parsed.notes);
    let duration = 0;
    for (const n of mapped.notes) if (n.t > duration) duration = n.t;
    return {
      ok: true,
      name: path.basename(file, path.extname(file)),
      file,
      bpm: parsed.bpm,
      notes: mapped.notes,
      shift: mapped.shift,
      total: mapped.total,
      mapped: mapped.mapped,
      dropped: mapped.dropped,
      duration,
    };
  };

  ipcMain.handle('score:import-midi', async (_e, file) => {
    try {
      let target = typeof file === 'string' && file ? file : '';
      if (!target) {
        const r = await dialog.showOpenDialog(win, {
          properties: ['openFile'],
          filters: [{ name: 'MIDI 文件', extensions: ['mid', 'midi'] }],
        });
        if (r.canceled || !r.filePaths.length) return { ok: false, canceled: true };
        target = r.filePaths[0];
      }
      return readMidiFile(target);
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });

  /* ── 音频 / 视频转曲谱：选文件 + 读取原始字节交给渲染进程解码分析 ── */
  ipcMain.handle('media:pick', async () => {
    const r = await dialog.showOpenDialog(win, {
      properties: ['openFile'],
      filters: [
        { name: '音频 / 视频', extensions: ['mp3', 'wav', 'flac', 'ogg', 'm4a', 'aac', 'opus', 'mp4', 'mov', 'webm', 'mkv', 'avi', 'flv', 'wmv', 'm4v'] },
      ],
    });
    if (r.canceled || !r.filePaths.length) return null;
    return r.filePaths[0];
  });

  ipcMain.handle('media:read', async (_e, file) => {
    try {
      const st = fs.statSync(file);
      if (st.size > 320 * 1024 * 1024) return { ok: false, error: '文件超过 320MB，换一段短一点的吧' };
      const buf = fs.readFileSync(file);
      return { ok: true, name: path.basename(file), file, size: st.size, data: buf };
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
    if (demoStubStart) {
      demoStartCount += 1;
      return { ok: true, noteCount: 1, duration: 1000 };
    }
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

  // 只把光遇切到前台，不改播放状态；切歌前用，避免残留按键打到本程序
  ipcMain.handle('game:focus', () => {
    try {
      const g = win32x.findGameWindow();
      if (!g) return { ok: false, error: '没有找到光遇窗口，请先启动游戏' };
      let ok = win32x.focusWindow(g.hwnd);
      if (!ok) ok = win32x.focusWindow(g.hwnd);
      if (!ok) return { ok: false, error: '无法把光遇切到前台，请手动点一下游戏窗口' };
      return { ok: true, hwnd: Number(g.hwnd) };
    } catch (e) {
      return { ok: false, error: e.message };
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

  // 悬浮条：播放时缩成置顶小窗，停止后恢复原尺寸；支持透明度、位置记忆、鼠标穿透
  let compactBackup = null;
  let compactSavingPos = false;
  let compactPosTimer = null;
  const saveCompactPos = () => {
    if (compactSavingPos || !win || win.isDestroyed()) return;
    clearTimeout(compactPosTimer);
    compactPosTimer = setTimeout(() => {
      try {
        if (win && !win.isDestroyed() && compactBackup && !compactBackup.expanded) saveSettings({ compactPos: win.getBounds() });
      } catch {}
    }, 350);
  };
  const validCompactPos = (p) => {
    if (!p || typeof p.x !== 'number' || typeof p.y !== 'number') return null;
    const b = { x: Math.round(p.x), y: Math.round(p.y), width: 420, height: 104 };
    for (const d of screen.getAllDisplays()) {
      const a = d.workArea;
      const ix = Math.min(b.x + b.width, a.x + a.width) - Math.max(b.x, a.x);
      const iy = Math.min(b.y + b.height, a.y + a.height) - Math.max(b.y, a.y);
      if (ix >= 80 && iy >= 40) return b;
    }
    return null;
  };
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
        compactSavingPos = true;
        try {
          win.setIgnoreMouseEvents(false);
          const pos = validCompactPos(settings.compactPos);
          if (pos) win.setPosition(pos.x, pos.y);
          else win.setPosition(Math.round(area.x + area.width - 436), Math.round(area.y + area.height - 124));
          win.setOpacity(Math.max(0.3, Math.min(1, Number(settings.compactOpacity) || 0.94)));
        } finally {
          compactSavingPos = false;
        }
        win.setResizable(false);
        win.removeListener('move', saveCompactPos);
        win.on('move', saveCompactPos);
      } else {
        win.removeListener('move', saveCompactPos);
        clearTimeout(compactPosTimer);
        win.setAlwaysOnTop(false);
        win.setResizable(true);
        try {
          win.setIgnoreMouseEvents(false);
          win.setOpacity(1);
        } catch {}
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

  ipcMain.handle('window:opacity', (_e, v) => {
    const val = Math.max(0.3, Math.min(1, Number(v) || 1));
    saveSettings({ compactOpacity: val });
    if (win && compactBackup) {
      try { win.setOpacity(val); } catch {}
    }
    return val;
  });

  // 鼠标穿透：开启后悬浮条不再拦截点击，鼠标事件转发给下层游戏；点「解锁」小条可解除
  ipcMain.handle('window:passthrough', (_e, on) => {
    if (!win) return false;
    try { win.setIgnoreMouseEvents(!!on && !!compactBackup, { forward: true }); } catch {}
    return !!on;
  });

  // 悬浮条设置面板展开时临时把窗口垫高，收起后还原（不写入 compactPos）
  ipcMain.handle('window:compact-expand', (_e, on) => {
    if (!win || !compactBackup) return false;
    try {
      const cur = win.getBounds();
      if (on) {
        if (compactBackup.expanded) return true;
        const exp = { x: cur.x, y: cur.y, width: cur.width, height: cur.height };
        const disp = screen.getDisplayMatching(cur).workArea;
        const H = 240;
        let y = cur.y;
        if (y + H > disp.y + disp.height) y = Math.max(disp.y, disp.y + disp.height - H);
        compactBackup.expanded = exp;
        compactSavingPos = true;
        win.setBounds({ x: cur.x, y, width: cur.width, height: H });
        setTimeout(() => { compactSavingPos = false; }, 160);
      } else {
        const exp = compactBackup.expanded;
        if (!exp) return true;
        compactBackup.expanded = null;
        compactSavingPos = true;
        win.setBounds(exp);
        setTimeout(() => { compactSavingPos = false; }, 160);
      }
      return true;
    } catch (e) {
      logLine('compact', 'expand-fail', e.message);
      return false;
    }
  });

  ipcMain.handle('window:compact-reset', () => {
    saveSettings({ compactPos: null });
    if (!win || !compactBackup) return false;
    try {
      const area = screen.getPrimaryDisplay().workArea;
      compactSavingPos = true;
      win.setPosition(Math.round(area.x + area.width - 436), Math.round(area.y + area.height - 124));
    } catch {} finally {
      compactSavingPos = false;
    }
    return true;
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
  ipcMain.handle('notice:check', () => updater.checkNotice());

  /* 源码覆盖更新：拉仓库里的 src/ 与 package.json，写盘后重启生效 */
  ipcMain.handle('update:apply', async () => {
    if (!app.isPackaged) return { ok: false, error: '开发模式不执行覆盖更新' };
    let manifest = null;
    try {
      manifest = await updater.fetchManifest();
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
    if (!manifest) return { ok: false, error: '无法获取更新清单，请检查网络' };
    if (updater.cmpVer(manifest.version, app.getVersion()) <= 0) {
      return { ok: false, error: '当前已是最新版本' };
    }
    try {
      const r = await updater.applySource(manifest, (p) => {
        try {
          if (win && !win.isDestroyed()) win.webContents.send('update:progress', p);
        } catch (_) {
          /* 窗口没了就不推 */
        }
      });
      return r;
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  });

  ipcMain.handle('update:restart', () => {
    setTimeout(() => {
      app.relaunch();
      app.exit(0);
    }, 120);
    return { ok: true };
  });

  ipcMain.handle('app:open-url', (_e, url) => {
    if (typeof url !== 'string' || !/^https:\/\//i.test(url)) return { ok: false };
    shell.openExternal(url);
    return { ok: true };
  });

  /* 录制热键时必须先注销全局热键，否则按键被系统层吞掉，页面永远收不到 keydown */
  ipcMain.handle('hotkeys:suspend', () => {
    globalShortcut.unregisterAll();
    return { ok: true };
  });

  ipcMain.handle('hotkeys:resume', () => {
    hotkeyStatus = registerHotkeys();
    return { ok: true, status: hotkeyStatus, reasons: hotkeyReasons };
  });

  ipcMain.handle('hotkeys:probe', (_e, acc) => {
    if (typeof acc !== 'string' || !acc.trim()) return { ok: false, reason: 'invalid' };
    const raw = acc.trim();
    const low = raw.toLowerCase();
    if (RESERVED_HOTKEYS.has(low)) return { ok: false, reason: 'reserved' };

    // 已经属于本程序的组合，视为可用（等同自己）
    const own = Object.entries(settings.hotkeys || {}).find(
      ([, v]) => typeof v === 'string' && v.trim().toLowerCase() === low
    );
    if (own) return { ok: true, reason: 'self', owner: own[0] };

    let ok = false;
    try {
      ok = !!globalShortcut.register(raw, () => {});
      if (ok) globalShortcut.unregister(raw);
    } catch {
      ok = false;
    }
    return { ok, reason: ok ? 'ok' : 'occupied' };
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
    hotkeyReasons,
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

function hotkeyHandlers() {
  return {
    toggle: () => {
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
    },
    stop: () => {
      if (ctrlBuf) {
        Atomics.store(new Int32Array(ctrlBuf), 0, CTRL_STOP);
        Atomics.notify(new Int32Array(ctrlBuf), 0);
      }
    },
    prev: () => {
      win?.webContents.send('player:event', { type: 'nav', dir: -1 });
    },
    next: () => {
      win?.webContents.send('player:event', { type: 'nav', dir: 1 });
    },
  };
}

/* 重新注册全部全局热键。返回布尔表给 UI，同时把失败原因记到 hotkeyReasons：
   empty / reserved / duplicate:<key> / invalid / occupied */
function registerHotkeys() {
  globalShortcut.unregisterAll();
  const hk = settings.hotkeys || {};
  const handlers = hotkeyHandlers();
  const status = {};
  const reasons = {};
  const seen = new Map();

  for (const key of Object.keys(handlers)) {
    const raw = typeof hk[key] === 'string' ? hk[key].trim() : '';
    if (!raw) {
      status[key] = false;
      reasons[key] = 'empty';
      continue;
    }
    const low = raw.toLowerCase();
    if (RESERVED_HOTKEYS.has(low)) {
      status[key] = false;
      reasons[key] = 'reserved';
      continue;
    }
    if (seen.has(low)) {
      status[key] = false;
      reasons[key] = 'duplicate:' + seen.get(low);
      continue;
    }
    let ok = false;
    try {
      ok = !!globalShortcut.register(raw, handlers[key]);
    } catch {
      status[key] = false;
      reasons[key] = 'invalid';
      continue;
    }
    status[key] = ok;
    reasons[key] = ok ? 'ok' : 'occupied';
    if (ok) seen.set(low, key);
  }

  hotkeyStatus = status;
  hotkeyReasons = reasons;
  return status;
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
  process.argv.some((a) => a.startsWith('--demo=') || a.startsWith('--film='));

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
const SHOT_MODE =
  process.argv.includes('--shot') ||
  process.argv.some((a) => a.startsWith('--demo=') || a.startsWith('--film='));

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
