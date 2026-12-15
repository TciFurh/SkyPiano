'use strict';
/**
 * 宣传片录制：--film=<scene>
 * 逐帧抓窗口画面存成 JPEG 序列，交给 ffmpeg 合成。只用于出片，不影响正常使用。
 */
const fs = require('fs');
const path = require('path');

const FPS = 15;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const KILL_SPLASH = `(() => {
  const s = document.getElementById('splash');
  if (s) s.remove();
  document.body.classList.remove('is-booting');
  document.body.classList.add('is-live');
  // 主界面的淡入带 2760ms 延迟，录制时直接掰到位，别录成黑屏
  const shell = document.querySelector('.shell');
  if (shell) {
    shell.style.transitionDelay = '0ms';
    shell.style.transitionDuration = '0ms';
    shell.style.opacity = '1';
    shell.style.filter = 'none';
  }
  // 宣传片用干净底色，用户自己的背景图会把界面压得看不清
  document.body.style.backgroundImage = '';
  document.body.classList.remove('has-bg');
  const gt = document.getElementById('gameText');
  if (gt) gt.textContent = '已连接光遇 · 按播放即可开始';
  const gd = document.getElementById('gameDot');
  if (gd) gd.className = 'dot is-on';
})()`;

const CURSOR_JS = `(() => {
  if (document.getElementById('filmCur')) return;
  const el = document.createElement('div');
  el.id = 'filmCur';
  el.style.cssText = [
    'position:fixed','left:0','top:0','width:15px','height:15px','border-radius:50%',
    'background:rgba(255,255,255,.96)','box-shadow:0 0 0 1px rgba(0,0,0,.35),0 6px 18px rgba(0,0,0,.55)',
    'pointer-events:none','z-index:9999','transform:translate(-50%,-50%)',
    'transition:transform 760ms cubic-bezier(.22,.8,.28,1),opacity 260ms ease',
    'opacity:0','mix-blend-mode:normal'
  ].join(';');
  document.body.appendChild(el);
  window.__filmCur = {
    move(x, y) {
      el.style.opacity = '1';
      el.style.transform = 'translate(' + x + 'px,' + y + 'px) translate(-50%,-50%)';
    },
    ring(x, y) {
      const r = document.createElement('div');
      r.style.cssText = [
        'position:fixed','left:' + x + 'px','top:' + y + 'px','width:12px','height:12px',
        'border-radius:50%','border:1.5px solid rgba(255,255,255,.85)',
        'transform:translate(-50%,-50%) scale(.6)','pointer-events:none','z-index:9998',
        'animation:filmRing 520ms cubic-bezier(.2,.8,.3,1) forwards'
      ].join(';');
      document.body.appendChild(r);
      setTimeout(() => r.remove(), 620);
    }
  };
  const st = document.createElement('style');
  st.textContent = '@keyframes filmRing{to{transform:translate(-50%,-50%) scale(3.4);opacity:0}}';
  document.head.appendChild(st);
})()`;

function rectOf(sel, index) {
  return `(() => {
    const list = document.querySelectorAll(${JSON.stringify(sel)});
    const n = list[${index || 0}];
    if (!n) return null;
    const b = n.getBoundingClientRect();
    return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) };
  })()`;
}

const SCENES = {
  /* 开场动画，保持原始节奏 */
  splash: {
    async run() {
      await wait(4400);
    }
  },

  /* 主界面：选曲、看信息 */
  home: {
    async run(win) {
      const js = (code) => win.webContents.executeJavaScript(code);
      await js(KILL_SPLASH);
      await wait(700);
      await js(CURSOR_JS);
      await wait(260);

      let p = await js(rectOf('.lib-item', 1));
      if (p) await js(`window.__filmCur.move(${p.x - 30}, ${p.y})`);
      await wait(1100);

      p = await js(rectOf('.lib-item', 1));
      if (p) {
        await js(`window.__filmCur.ring(${p.x - 30}, ${p.y})`);
        await js(`document.querySelectorAll('.lib-item')[1].click()`);
      }
      await wait(1500);

      const pb = await js(`(() => { const b = document.getElementById('btnPlay'); if (!b) return null; const r = b.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
      if (pb) await js(`window.__filmCur.move(${pb.x}, ${pb.y})`);
      await wait(1400);
    }
  },

  /* 演奏中：进度条推进 + 琴键高亮 */
  play: {
    async run(win) {
      const js = (code) => win.webContents.executeJavaScript(code);
      await js(KILL_SPLASH);
      await wait(500);
      await js(`window.__sky.openScore(${JSON.stringify(SCORE_SAMPLE())})`);
      await wait(1100);
      await js(CURSOR_JS);
      await wait(200);
      await js(`
        (() => {
          const status = document.getElementById('status');
          if (status) status.textContent = '演奏中';
          const fill = document.getElementById('barFill');
          const head = document.getElementById('barHead');
          let pct = 0;
          window.__filmPlay = setInterval(() => {
            const keys = [...document.querySelectorAll('#kb > *')];
            if (!keys.length) return;
            const n = keys[Math.floor(Math.random() * keys.length)];
            n.classList.add('is-down');
            setTimeout(() => n.classList.remove('is-down'), 160);
            pct = Math.min(100, pct + 1.1);
            if (fill) fill.style.width = pct + '%';
            if (head) head.style.left = pct + '%';
          }, 205);
        })()
      `);
      await wait(6000);
      await js('clearInterval(window.__filmPlay)');
    }
  },

  /* 练习模式：跟着提示一路按过去 */
  practice: {
    async run(win) {
      const js = (code) => win.webContents.executeJavaScript(code);
      await js(KILL_SPLASH);
      await wait(500);
      await js(`window.__sky.openScore(${JSON.stringify(SCORE_SAMPLE())})`);
      await wait(900);
      await js('window.__sky.practice()');
      await wait(900);
      for (let i = 0; i < 18; i += 1) {
        const chars = await js(`(() => {
          const map = window.__sky.S.settings.keymap || [];
          return [...document.querySelectorAll('.pr-pkey.is-next')].map((n) => map[Number(n.dataset.idx)] || '');
        })()`);
        for (const c of chars) {
          if (!c) continue;
          await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(c)}, bubbles: true, cancelable: true }))`);
        }
        await wait(310);
      }
      await wait(500);
    }
  },

  /* 编辑器：卷帘 + 播放头 */
  editor: {
    async run(win) {
      const js = (code) => win.webContents.executeJavaScript(code);
      await js(KILL_SPLASH);
      await wait(500);
      await js(`window.__sky.openScore(${JSON.stringify(SCORE_SAMPLE())})`);
      await wait(900);
      await js('window.__sky.editCurrent()');
      await wait(1400);
      await js(CURSOR_JS);
      await wait(300);
      const pb = await js(`(() => { const b = document.getElementById('edPlay'); if (!b) return null; const r = b.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
      if (pb) {
        await js(`window.__filmCur.move(${pb.x}, ${pb.y})`);
        await wait(500);
        await js(`window.__filmCur.ring(${pb.x}, ${pb.y})`);
        await js(`document.getElementById('edPlay').click()`);
      }
      await wait(4200);
      await js(`(() => { const b = document.getElementById('edPlay'); if (b) b.click(); })()`);
    }
  },

  /* 录制：一个个音敲进去 */
  rec: {
    async run(win) {
      const js = (code) => win.webContents.executeJavaScript(code);
      await js(KILL_SPLASH);
      await wait(600);
      await js(`window.Recorder.open(window.__sky.S.settings.keymap, 120)`);
      await wait(900);
      const seq = [7, 9, 11, 13, 14, 13, 11, 9, 7, 4, 2, 0, 2, 4];
      for (const idx of seq) {
        await js(`window.Recorder._hit(${idx})`);
        await wait(225);
      }
      await wait(700);
    }
  },

  /* 收尾卡片 */
  outro: {
    async run(win) {
      const js = (code) => win.webContents.executeJavaScript(code);
      await js(KILL_SPLASH);
      await wait(500);
      await js(`(() => {
        const old = document.getElementById('filmOutro');
        if (old) old.remove();
        const d = document.createElement('div');
        d.id = 'filmOutro';
        d.style.cssText = [
          'position:fixed','inset:0','z-index:9000',
          'display:flex','flex-direction:column','align-items:center','justify-content:center',
          'background:radial-gradient(120% 90% at 50% 42%, #131820 0%, #0a0c10 58%, #050607 100%)',
          'opacity:0','transition:opacity 700ms ease'
        ].join(';');
        d.innerHTML =
          '<div style="font-size:64px;font-weight:600;letter-spacing:-.01em;color:#f5f5f7">SkyPiano</div>' +
          '<div style="margin-top:20px;font-size:20px;letter-spacing:.06em;color:rgba(245,245,247,.52)">开源免费的光遇自动弹琴工具</div>' +
          '<div style="margin-top:52px;font-size:15px;letter-spacing:.03em;color:rgba(245,245,247,.36)">gitee.com/Tloml-Starry/SkyPiano</div>' +
          '<div style="margin-top:8px;font-size:15px;letter-spacing:.03em;color:rgba(245,245,247,.36)">github.com/TciFurh/SkyPiano</div>';
        document.body.appendChild(d);
        requestAnimationFrame(() => { d.style.opacity = '1'; });
      })()`);
      await wait(3800);
    }
  }
};

let SAMPLE = '';
function SCORE_SAMPLE() {
  return SAMPLE;
}

async function grabLoop(win, outDir, isDone) {
  let i = 0;
  let lastStart = 0;
  const timeline = [];
  while (!isDone()) {
    const t = Date.now();
    try {
      const img = await win.webContents.capturePage();
      if (img && !img.isEmpty()) {
        const name = `f${String(i).padStart(5, '0')}.jpg`;
        fs.writeFileSync(path.join(outDir, name), img.toJPEG(86));
        const dur = lastStart ? Math.min(0.5, Math.max(0.02, (t - lastStart) / 1000)) : 1 / FPS;
        timeline.push({ name, dur });
        lastStart = t;
        i += 1;
      }
    } catch (_) {
      /* 单帧失败不致命 */
    }
    const dt = Date.now() - t;
    await wait(Math.max(8, Math.round(1000 / FPS) - dt));
  }
  // concat 清单按真实时间戳写，避免抓帧慢导致整段视频加速
  if (timeline.length) {
    const lines = [];
    for (const f of timeline) {
      lines.push(`file '${f.name}'`);
      lines.push(`duration ${f.dur.toFixed(4)}`);
    }
    lines.push(`file '${timeline[timeline.length - 1].name}'`);
    fs.writeFileSync(path.join(outDir, 'timeline.txt'), lines.join('\n'), 'utf8');
  }
  const total = timeline.reduce((s, f) => s + f.dur, 0);
  return { frames: i, seconds: total };
}

async function run(win, sceneName, sampleFile, app) {
  SAMPLE = sampleFile;
  const scene = SCENES[sceneName];
  if (!scene) {
    console.log('FILM_UNKNOWN ' + sceneName);
    app.quit();
    return;
  }
  const outDir = path.join(__dirname, '..', '..', 'film', sceneName);
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  // 开场动画是黑底，录非开场场景时先把它掐掉，否则片头两秒是黑的
  if (sceneName !== 'splash') {
    for (let i = 0; i < 24; i += 1) {
      try {
        await win.webContents.executeJavaScript(KILL_SPLASH);
      } catch (_) {
        /* 页面还没就绪就下一轮 */
      }
      await wait(50);
    }
  }

  // Electron 首帧合成慢，先空抓几帧，等到画面真的画出来再开始计数
  const minBytes = sceneName === 'outro' ? 18000 : 30000;
  const warmStart = Date.now();
  while (Date.now() - warmStart < 6000) {
    try {
      const img = await win.webContents.capturePage();
      if (img && !img.isEmpty() && img.toJPEG(86).length > minBytes) break;
    } catch (_) {
      /* 还没画出来 */
    }
    await wait(120);
  }

  let done = false;
  const grab = grabLoop(win, outDir, () => done);

  try {
    await scene.run(win);
  } catch (e) {
    console.log('FILM_ERR ' + sceneName + ' ' + String(e && e.message));
  }
  done = true;
  const got = await grab;
  console.log(`FILM_DONE ${sceneName} ${got.frames} ${got.seconds.toFixed(1)}s`);
  await wait(300);
  app.quit();
}

module.exports = { run, SCENES };