'use strict';
const path = require('path');
const { parseScore, pickInstrument } = require('../src/main/parser');

const dir = 'D:\\Downloads\\SkyAutoMusic\\score\\score';
const files = [
  '圣诞快乐劳伦斯先生.json',
  'Army Dreamers.json',
  'AURORA-Runaway_Sky Sheet.json',
  '溯.json',
];

for (const f of files) {
  const s = parseScore(path.join(dir, f));
  const part = pickInstrument(s, s.instruments[0]);
  const byKey = new Map();
  for (const n of part.notes) {
    if (!byKey.has(n.idx)) byKey.set(n.idx, []);
    byKey.get(n.idx).push(n.t);
  }
  let minGap = Infinity;
  let minAt = null;
  const buckets = { '<8': 0, '8-15': 0, '15-25': 0, '25-40': 0, '40-60': 0, '>=60': 0 };
  for (const [idx, ts] of byKey) {
    ts.sort((a, b) => a - b);
    for (let i = 1; i < ts.length; i++) {
      const g = ts[i] - ts[i - 1];
      if (g < minGap) {
        minGap = g;
        minAt = { idx, t: ts[i] };
      }
      if (g < 8) buckets['<8']++;
      else if (g < 15) buckets['8-15']++;
      else if (g < 25) buckets['15-25']++;
      else if (g < 40) buckets['25-40']++;
      else if (g < 60) buckets['40-60']++;
      else buckets['>=60']++;
    }
  }
  console.log(`\n### ${f}`);
  console.log(`音符 ${part.noteCount}，最短同键间隔 ${minGap}ms`, minAt ? `(键 ${minAt.idx + 1} @ ${minAt.t}ms)` : '');
  console.log('同键相邻间隔分布:', JSON.stringify(buckets));
}
