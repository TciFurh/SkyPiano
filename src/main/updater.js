'use strict';
/**
 * 版本检查：同时询问 Gitee 与 GitHub 的最新 Release，取版本号较大的一个。
 * 只做提示，不下载、不覆盖，用户点「查看更新」才打开浏览器。
 */
const https = require('https');
const { app } = require('electron');

const REPOS = [
  {
    id: 'gitee',
    label: 'Gitee',
    slug: 'Tloml-Starry/SkyPiano',
    latest: (s) => `https://gitee.com/api/v5/repos/${s}/releases/latest`,
    page: (s, tag) => `https://gitee.com/${s}/releases/tag/${tag}`
  },
  {
    id: 'github',
    label: 'GitHub',
    slug: 'TciFurh/SkyPiano',
    latest: (s) => `https://api.github.com/repos/${s}/releases/latest`,
    page: (s, tag) => `https://github.com/${s}/releases/tag/${tag}`
  }
];

const UA = 'SkyPiano-Updater/1.0 (+https://gitee.com/Tloml-Starry/SkyPiano)';

function getJson(url, timeout = 8000, depth = 0) {
  return new Promise((resolve, reject) => {
    if (depth > 3) return reject(new Error('too many redirects'));
    const req = https.get(
      url,
      { headers: { 'User-Agent': UA, Accept: 'application/json' }, timeout },
      (res) => {
        const code = res.statusCode || 0;
        if (code >= 300 && code < 400 && res.headers.location) {
          res.resume();
          const next = new URL(res.headers.location, url).toString();
          return resolve(getJson(next, timeout, depth + 1));
        }
        if (code !== 200) {
          res.resume();
          return reject(new Error('HTTP ' + code));
        }
        let buf = '';
        res.setEncoding('utf8');
        res.on('data', (c) => {
          if (buf.length < 512 * 1024) buf += c;
        });
        res.on('end', () => {
          try {
            resolve(JSON.parse(buf));
          } catch (e) {
            reject(e);
          }
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

function parseVer(v) {
  return String(v == null ? '' : v)
    .trim()
    .replace(/^v/i, '')
    .split(/[.\-+\s]/)
    .slice(0, 3)
    .map((n) => {
      const x = parseInt(n, 10);
      return Number.isFinite(x) ? x : 0;
    });
}

function cmpVer(a, b) {
  const x = parseVer(a);
  const y = parseVer(b);
  for (let i = 0; i < 3; i += 1) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d !== 0) return d;
  }
  return 0;
}

function cleanNotes(body) {
  if (!body) return '';
  return String(body)
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 1600);
}

async function check() {
  const current = app.getVersion();

  // 先看仓库里的源码清单：提交即生效，不必等发版
  const manifest = await fetchManifest().catch(() => null);
  if (manifest && cmpVer(manifest.version, current) > 0) {
    return {
      ok: true,
      current,
      latest: manifest.version,
      tag: 'v' + manifest.version,
      hasUpdate: true,
      notes: manifest.notes || '',
      url: 'https://gitee.com/Tloml-Starry/SkyPiano',
      source: 'source',
      sourceLabel: '源码',
      mode: 'source',
      sources: ['source'],
      checkedAt: Date.now()
    };
  }

  const settled = await Promise.all(
    REPOS.map(async (r) => {
      try {
        const d = await getJson(r.latest(r.slug));
        const tag = d.tag_name || d.name || '';
        if (!tag) return null;
        return {
          source: r.id,
          label: r.label,
          tag,
          version: String(tag).replace(/^v/i, ''),
          notes: cleanNotes(d.body),
          url: d.html_url || r.page(r.slug, tag)
        };
      } catch (e) {
        return { source: r.id, label: r.label, error: String(e.message || e) };
      }
    })
  );

  const ok = settled.filter((x) => x && !x.error);
  const failures = settled.filter((x) => x && x.error);

  if (!ok.length) {
    return {
      ok: false,
      current,
      error: failures.length ? `${failures[0].label} ${failures[0].error}` : '无法连接更新服务器',
      sources: []
    };
  }

  ok.sort((a, b) => cmpVer(b.tag, a.tag));
  const best = ok[0];
  const hasUpdate = cmpVer(best.tag, current) > 0;

  return {
    ok: true,
    current,
    latest: best.version,
    tag: best.tag,
    hasUpdate,
    notes: best.notes,
    url: best.url,
    source: best.source,
    sourceLabel: best.label,
    sources: ok.map((x) => x.source),
    checkedAt: Date.now()
  };
}

module.exports = { check, checkNotice, cmpVer, parseVer, fetchManifest, applySource };

/**
 * 拉取公告：仓库根目录的 notice.json，两个平台都试，取 id 较新的一个。
 * 结构：{ id, title, body, level, link: { text, url } }
 */
const NOTICE_SOURCES = [
  // 直连 raw 最快；Gitee 的 raw 偶尔对新文件 404，改走 contents 接口拿 base64
  { id: 'github', kind: 'raw', url: 'https://raw.githubusercontent.com/TciFurh/SkyPiano/main/notice.json' },
  { id: 'gitee', kind: 'gitee-api', url: 'https://gitee.com/api/v5/repos/Tloml-Starry/SkyPiano/contents/notice.json?ref=main' },
  { id: 'jsdelivr', kind: 'raw', url: 'https://cdn.jsdelivr.net/gh/TciFurh/SkyPiano@main/notice.json' }
];

function unwrapNotice(src, d) {
  if (src.kind === 'gitee-api') {
    if (!d || !d.content) return null;
    const text = Buffer.from(String(d.content), 'base64').toString('utf8');
    return JSON.parse(text);
  }
  return d;
}

function normalizeNotice(d) {
  if (!d || typeof d !== 'object') return null;
  const id = String(d.id || '').trim();
  const title = String(d.title || '').trim();
  const body = String(d.body || '').trim();
  if (!id || !title) return null;
  const link = d.link && typeof d.link === 'object' && d.link.url ? { text: String(d.link.text || '查看详情'), url: String(d.link.url) } : null;
  return {
    id,
    title: title.slice(0, 80),
    body: body.slice(0, 4000),
    level: d.level === 'important' ? 'important' : 'info',
    link
  };
}

async function checkNotice() {
  const settled = await Promise.all(
    NOTICE_SOURCES.map(async (src) => {
      try {
        const data = await getJson(src.url, 6000);
        return normalizeNotice(unwrapNotice(src, data));
      } catch (_) {
        return null;
      }
    })
  );
  const list = settled.filter(Boolean);
  if (!list.length) return null;
  // id 形如 2026-12-15-01，直接按字符串比较足够
  list.sort((a, b) => String(b.id).localeCompare(String(a.id)));
  return list[0];
}

/* ───────────── 源码热更新 ─────────────
 * 不发安装包：仓库根放一份 update.json 清单，客户端按清单把 src/ 与 package.json
 * 逐文件拉下来覆盖，重启即生效。改一行代码提交到 main，用户下次启动就能收到。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

// 三个下载来源，按可用性依次回退
const MIRRORS = [
  { id: 'github', raw: 'https://raw.githubusercontent.com/TciFurh/SkyPiano/main/' },
  { id: 'jsdelivr', raw: 'https://cdn.jsdelivr.net/gh/TciFurh/SkyPiano@main/' },
  { id: 'gitee', raw: 'https://gitee.com/Tloml-Starry/SkyPiano/raw/main/' }
];

const MANIFEST_URLS = [
  { id: 'github', kind: 'raw', url: MIRRORS[0].raw + 'update.json' },
  { id: 'jsdelivr', kind: 'raw', url: MIRRORS[1].raw + 'update.json' },
  { id: 'gitee', kind: 'gitee-api', url: 'https://gitee.com/api/v5/repos/Tloml-Starry/SkyPiano/contents/update.json?ref=main' }
];

function getBuffer(url, timeout = 20000, depth = 0) {
  return new Promise((resolve, reject) => {
    if (depth > 5) return reject(new Error('too many redirects'));
    const req = https.get(url, { headers: { 'User-Agent': UA }, timeout }, (res) => {
      const code = res.statusCode || 0;
      if (code >= 300 && code < 400 && res.headers.location) {
        res.resume();
        return resolve(getBuffer(new URL(res.headers.location, url).toString(), timeout, depth + 1));
      }
      if (code !== 200) {
        res.resume();
        return reject(new Error('HTTP ' + code));
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

// 只允许动 src/ 与 package.json，防止清单被篡改成写任意路径
function safeRel(p) {
  const s = String(p || '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '');
  if (!s || s.includes('..')) return null;
  if (s !== 'package.json' && !s.startsWith('src/')) return null;
  if (!/\.(js|json|html|css)$/i.test(s)) return null;
  return s;
}

async function fetchManifest() {
  const got = await Promise.all(
    MANIFEST_URLS.map(async (src) => {
      try {
        const d = await getJson(src.url, 7000);
        const m =
          src.kind === 'gitee-api'
            ? JSON.parse(Buffer.from(String((d && d.content) || ''), 'base64').toString('utf8'))
            : d;
        if (!m || !m.version || !Array.isArray(m.files)) return null;
        const files = m.files
          .map((f) => ({
            path: safeRel(f && f.path),
            size: Number(f && f.size) || 0,
            sha1: String((f && f.sha1) || '')
          }))
          .filter((f) => f.path);
        if (!files.length) return null;
        return {
          source: src.id,
          version: String(m.version).replace(/^v/i, ''),
          notes: cleanNotes(m.notes || ''),
          updatedAt: Date.parse(m.updatedAt || '') || 0,
          files
        };
      } catch (_) {
        return null;
      }
    })
  );
  const ok = got.filter(Boolean);
  if (!ok.length) return null;
  // 版本相同但内容不同时以 updatedAt 更新的为准，避开 CDN 缓存导致的旧清单
  ok.sort((a, b) => {
    const d = cmpVer(b.version, a.version);
    return d !== 0 ? d : (b.updatedAt || 0) - (a.updatedAt || 0);
  });
  return ok[0];
}

// 仓库里是 LF，Windows 本地是 CRLF，比对和落盘前统一成 LF
function toLF(buf) {
  return Buffer.from(buf.toString('utf8').replace(/\r\n/g, '\n'), 'utf8');
}

async function fetchFirst(rel, size, sha1) {
  let last = null;
  for (const m of MIRRORS) {
    for (let i = 0; i < 2; i += 1) {
      try {
        const raw = await getBuffer(m.raw + rel, 20000);
        if (!raw.length) throw new Error('空文件');
        const buf = toLF(raw);
        if (size && buf.length !== size) throw new Error(`大小不符 ${buf.length}/${size}`);
        if (sha1) {
          const got = require('crypto').createHash('sha1').update(buf).digest('hex');
          if (got !== sha1) throw new Error('内容校验失败');
        }
        return buf;
      } catch (e) {
        last = e;
      }
    }
  }
  throw new Error(`下载失败 ${rel} · ${(last && last.message) || '未知错误'}`);
}

/**
 * 下载整份清单到临时目录，全部就绪后再一次性覆盖本地文件。
 * 覆盖过程任何一步出错都会用备份还原，避免留下半新半旧的状态。
 */
async function applySource(manifest, onProgress, opts) {
  const forcedRoot = opts && opts.root;
  if (!forcedRoot && !app.isPackaged) return { ok: false, error: '开发模式不执行覆盖更新' };
  const root = forcedRoot || app.getAppPath();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const tmp = path.join(os.tmpdir(), 'skypiano-update-' + stamp);
  const backup = path.join(tmp, '_backup');
  const total = manifest.files.length;
  const report = (phase, done, file) => {
    try {
      onProgress && onProgress({ phase, done, total, file });
    } catch (_) {
      /* 推送失败不影响更新 */
    }
  };

  let done = 0;
  for (const f of manifest.files) {
    const buf = await fetchFirst(f.path, f.size, f.sha1);
    const dst = path.join(tmp, f.path.split('/').join(path.sep));
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.writeFileSync(dst, buf);
    done += 1;
    report('download', done, f.path);
  }

  const touched = [];
  try {
    for (const f of manifest.files) {
      const rel = f.path.split('/').join(path.sep);
      const dst = path.join(root, rel);
      if (fs.existsSync(dst)) {
        const bak = path.join(backup, rel);
        fs.mkdirSync(path.dirname(bak), { recursive: true });
        fs.copyFileSync(dst, bak);
      }
      touched.push(rel);
      const src = path.join(tmp, rel);
      const part = dst + '.part';
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.writeFileSync(part, fs.readFileSync(src));
      fs.renameSync(part, dst);
      report('write', touched.length, f.path);
    }
  } catch (e) {
    for (const rel of touched) {
      const bak = path.join(backup, rel);
      const dst = path.join(root, rel);
      try {
        if (fs.existsSync(bak)) fs.copyFileSync(bak, dst);
      } catch (_) {
        /* 尽力还原 */
      }
    }
    return { ok: false, error: String((e && e.message) || e) };
  }

  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch (_) {
    /* 临时目录留着自己会被清 */
  }
  return { ok: true, root, files: total, version: manifest.version };
}
