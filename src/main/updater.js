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

module.exports = { check, checkNotice, cmpVer, parseVer };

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
