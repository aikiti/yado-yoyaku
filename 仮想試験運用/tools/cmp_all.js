// 直す前（頭 b0）と直したあと（頭 b1）の流しの結果を、組ごとに比べる（12/12 夜）
//   node cmp_all.js <直す前の node_run> <直したあとの node_run> [頭0] [頭1]
// json は秒数と流しの名前を除いて中身を比べ、md は流しの名前をそろえて行で比べる
'use strict';
const fs = require('fs');
const path = require('path');
const [A, B, P0 = 'b0', P1 = 'b1'] = process.argv.slice(2);
const files = fs.readdirSync(B).filter((f) => f.startsWith(P1 + '_') && /\.(json|md)$/.test(f)).sort();
// 【要確認】の行のキー（REV-…）は流すたびに変わる番号なので、そろえてから比べる
const norm = (s) => s.split(P0 + '_').join('X_').split(P1 + '_').join('X_').replace(/REV-[0-9a-f]{8}/g, 'REV-X');
const SKIP = /^(seconds)$/;
let same = 0;
const out = [];
for (const f of files) {
  const g = P0 + f.slice(P1.length);
  const pa = path.join(A, g), pb = path.join(B, f);
  if (!fs.existsSync(pa)) { out.push('!! 直す前がない: ' + g); continue; }
  const ta = norm(fs.readFileSync(pa, 'utf8')), tb = norm(fs.readFileSync(pb, 'utf8'));
  if (f.endsWith('.json')) {
    const diff = [];
    const walk = (x, y, p) => {
      if (diff.length > 400) return;
      if (typeof x !== typeof y || x === null || y === null || typeof x !== 'object') {
        if (x !== y) diff.push(p + ': ' + JSON.stringify(x === undefined ? null : x).slice(0, 160) + ' → ' + JSON.stringify(y === undefined ? null : y).slice(0, 200));
        return;
      }
      const ks = [...new Set([...Object.keys(x), ...Object.keys(y)])];
      ks.forEach((k) => { if (!SKIP.test(k)) walk(x[k], y[k], p + '/' + k); });
    };
    walk(JSON.parse(ta), JSON.parse(tb), '');
    if (!diff.length) { same++; continue; }
    out.push('== ' + f + ' 違い ' + diff.length + (diff.length > 400 ? '+' : '') + ' か所');
    diff.slice(0, 12).forEach((d) => out.push('   ' + d));
  } else {
    if (ta === tb) { same++; continue; }
    const la = ta.split('\n'), lb = tb.split('\n');
    const setA = new Set(la), setB = new Set(lb);
    const gone = la.filter((l) => !setB.has(l)), added = lb.filter((l) => !setA.has(l));
    out.push('== ' + f + ' 行の違い（消えた ' + gone.length + '・増えた ' + added.length + '）');
    gone.slice(0, 6).forEach((l) => out.push('   - ' + l.slice(0, 200)));
    added.slice(0, 6).forEach((l) => out.push('   + ' + l.slice(0, 200)));
  }
}
console.log('比べたファイル ' + files.length + '・同じ ' + same + '・違う ' + (files.length - same));
console.log(out.join('\n'));
