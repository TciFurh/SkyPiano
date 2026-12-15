'use strict';
/**
 * 源码更新链路的离线自测：拉真实清单 → 下到临时目录 → 覆盖 → 校验内容。
 * 用 electron 跑（updater 依赖 electron 的 app 模块）：
 *   .\node_modules\electron\dist\electron.exe test\updater-e2e.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { app } = require('electron');

const updater = require('../src/main/updater');

const root = path.resolve(__dirname, '..');

function sha1(buf) {
  return crypto.createHash('sha1').update(buf).digest('hex');
}

async function main() {
  const manifest = await updater.fetchManifest();
  if (!manifest) {
    console.log('FAIL 拿不到清单');
    return app.exit(1);
  }
  console.log(`OK 清单来源=${manifest.source} 版本=${manifest.version} 文件数=${manifest.files.length}`);

  // 1. 在临时目录搭一个假的安装目录，里面放一份当前源码
  const sandbox = path.join(os.tmpdir(), 'skypiano-e2e-' + Date.now());
  for (const f of manifest.files) {
    const rel = f.path.split('/').join(path.sep);
    const dst = path.join(sandbox, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    const src = path.join(root, rel);
    fs.writeFileSync(dst, fs.existsSync(src) ? fs.readFileSync(src) : '');
  }
  console.log('OK 沙箱就绪 ' + sandbox);

  // 2. 正常更新
  let progress = 0;
  const r = await updater.applySource(manifest, (p) => {
    progress = Math.max(progress, p.done);
  }, { root: sandbox });
  if (!r.ok) {
    console.log('FAIL 覆盖失败 ' + r.error);
    return app.exit(1);
  }
  console.log(`OK 覆盖完成 进度推到 ${progress} 文件数 ${r.files}`);

  // 3. 校验每个文件和远程清单的 sha1 一致
  let bad = 0;
  for (const f of manifest.files) {
    const rel = f.path.split('/').join(path.sep);
    const got = sha1(fs.readFileSync(path.join(sandbox, rel)));
    if (f.sha1 && got !== f.sha1) {
      bad += 1;
      console.log(`MISMATCH ${f.path} ${got} != ${f.sha1}`);
    }
  }
  console.log(bad ? `FAIL ${bad} 个文件不一致` : 'OK 全部文件 sha1 校验通过');

  // 4. 回滚验证：故意把某个文件目标路径设成目录，让覆盖在中间失败
  const broken = {
    version: manifest.version,
    files: manifest.files.map((f) => ({ ...f }))
  };
  const victim = broken.files.find((f) => f.path === 'src/main/main.js');
  const before = sha1(fs.readFileSync(path.join(sandbox, victim.path.split('/').join(path.sep))));
  fs.mkdirSync(path.join(sandbox, 'src', 'main', 'main.js.bakdir'), { recursive: true });

  // 用只读方式制造失败：把目标文件替换成一个目录
  const victimPath = path.join(sandbox, victim.path.split('/').join(path.sep));
  fs.rmSync(victimPath);
  fs.mkdirSync(victimPath);

  const r2 = await updater.applySource(broken, null, { root: sandbox });
  const after = fs.existsSync(victimPath) && fs.statSync(victimPath).isDirectory() ? 'dir' : 'file';
  console.log(r2.ok ? 'FAIL 该失败却成功了' : `OK 失败被捕获：${r2.error}`);
  console.log(`回滚后 main.js 类型=${after}（应为 dir，说明没被写坏） 原始 sha1=${before.slice(0, 8)}`);

  fs.rmSync(sandbox, { recursive: true, force: true });
  console.log('DONE');
  app.exit(0);
}

app.whenReady().then(() => {
  main().catch((e) => {
    console.log('FATAL ' + String((e && e.message) || e));
    app.exit(1);
  });
});