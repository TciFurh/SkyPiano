'use strict';
/**
 * 生成 update.json —— 源码热更新清单。
 * 客户端按这份清单把 src/ 与 package.json 逐文件拉下去覆盖，重启生效。
 * 用法：node scripts/make-manifest.js  （发版前和日常提交前都跑一次）
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const root = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

const files = [];

// 统一按 LF 计算：仓库里存的是 LF，Windows 检出成 CRLF，不归一化的话大小与哈希都对不上
function normalize(buf) {
  return Buffer.from(buf.toString('utf8').replace(/\r\n/g, '\n'), 'utf8');
}

function add(rel) {
  const full = path.join(root, rel.split('/').join(path.sep));
  if (!fs.existsSync(full)) return;
  const buf = normalize(fs.readFileSync(full));
  files.push({
    path: rel,
    size: buf.length,
    sha1: crypto.createHash('sha1').update(buf).digest('hex')
  });
}

function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    const rel = path.relative(root, full).split(path.sep).join('/');
    if (e.isDirectory()) {
      walk(full);
    } else if (/\.(js|html|css|json)$/i.test(e.name)) {
      add(rel);
    }
  }
}

walk(path.join(root, 'src'));
add('package.json');

files.sort((a, b) => a.path.localeCompare(b.path));

let notes = '';
const changelog = path.join(root, 'CHANGELOG.md');
if (fs.existsSync(changelog)) {
  const text = fs.readFileSync(changelog, 'utf8');
  const m = text.match(/^##\s*\[?v?([\d.]+)\]?[^\n]*\n([\s\S]*?)(?=^##\s|\Z)/m);
  if (m) notes = m[2].trim().slice(0, 800);
}

const out = {
  version: pkg.version,
  updatedAt: new Date().toISOString(),
  notes,
  files
};

fs.writeFileSync(path.join(root, 'update.json'), JSON.stringify(out, null, 2) + '\n', 'utf8');
console.log(`update.json 已生成 · v${out.version} · ${files.length} 个文件`);