const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { app } = require('electron');
const updater = require('../src/main/updater');

const target = path.resolve('dist/SkyPiano-win32-x64/resources/app');

app.whenReady().then(async () => {
  const m = await updater.fetchManifest();
  if (!m) { console.log('FAIL 无清单'); return app.exit(1); }
  console.log('清单 ' + m.source + ' v' + m.version + ' ' + m.files.length + ' 文件');
  const r = await updater.applySource(m, (p) => { if (p.done === p.total && p.phase === 'write') console.log('写入完成'); }, { root: target });
  console.log(r.ok ? 'OK 真实目录覆盖成功 ' + (r.files) + ' 个文件' : 'FAIL ' + r.error);
  let bad = 0;
  for (const f of m.files) {
    const p = path.join(target, f.path.split('/').join(path.sep));
    if (!fs.existsSync(p)) { bad++; console.log('MISSING ' + f.path); continue; }
    const h = crypto.createHash('sha1').update(fs.readFileSync(p)).digest('hex');
    if (f.sha1 && h !== f.sha1) { bad++; console.log('DIFF ' + f.path); }
  }
  console.log(bad ? 'FAIL ' + bad : 'OK 覆盖后内容一致');
  app.exit(bad ? 1 : 0);
});
