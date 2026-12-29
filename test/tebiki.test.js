'use strict';
/**
 * 手引き（docs/AIに渡す手引き.md）に書いた画面の言葉が、コードの出す言葉と同じか。
 * メニューの名前や【要確認】の理由の文を変えたら、手引きも直す（ここで気づくための物）。
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { buildBundle } = require('../tools/bundle.js');
const yado = require('../練習用の宿/yado.js');
const { a1, colL } = require('../練習用の宿/lib/yado_lib.js');

const code = buildBundle({});
const guide = fs.readFileSync(path.join(__dirname, '..', 'docs', 'AIに渡す手引き.md'), 'utf8');
/** a の行から b の直前まで */
const part = (a, b) => { const i = guide.indexOf(a); assert.ok(i >= 0, a); const j = guide.indexOf(b, i + a.length); return guide.slice(i, j < 0 ? guide.length : j); };
/** 「…」で切った、どの部分もコードにあるか */
const inCode = (s) => s.split('…').map((x) => x.trim()).filter((x) => x.length > 1).every((x) => code.indexOf(x) >= 0);
/** 「いつもどおり」の練習用の宿（作るのに数秒かかるので1回だけ） */
let itsumo = null;
const yado0 = () => { if (!itsumo) { yado.open(path.join(__dirname, '..', '練習用の宿', 'scenes', '00_いつもどおり')); itsumo = yado.build([]); } return itsumo; };

test('手引き: メニューの名前がコードにある', () => {
  const names = [];
  part('### メニュー「予約の仕組み」', '### 時間の決まり').split('\n').filter((l) => /^\s*- 「/.test(l)).forEach((l) => {
    const head = l.replace(/」: .*$/, '」');
    (head.match(/「[^「」]*(?:【[^】]*】)?[^「」]*」/g) || []).forEach((x) => names.push(x.slice(1, -1)));
  });
  assert.ok(names.length >= 14, names.join('・'));
  const miss = names.filter((x) => x !== '困ったとき' && x !== '点検する' && !inCode(x.replace(/（…）/, '…')));
  assert.deepEqual(miss, []);
});

test('手引き: シートの名前がコードにある', () => {
  const names = part('### シート', '### メニュー').split('\n').filter((l) => /^\| /.test(l)).slice(1).map((l) => l.split('|')[1].trim()).filter((x) => !/^-+$/.test(x));
  const miss = [];
  names.forEach((x) => x.split('・').forEach((y) => { if (code.indexOf("'" + y + "'") < 0) miss.push(y); }));
  assert.deepEqual(miss, []);
});

test('手引き: 「設定」の項目の名前がコードにある', () => {
  const names = (guide.match(/「設定」(?:シート)?の(?:「[^「」]+」)+/g) || []).join('').match(/「[^「」]+」/g).map((x) => x.slice(1, -1)).filter((x) => x !== '設定');
  assert.ok(names.length >= 10);
  assert.deepEqual(names.filter((x) => code.indexOf("'" + x + "'") < 0), []);
});

test('設定.md: 表の項目が、「設定」シートと1つずつ同じ（順番も）', () => {
  const doc = fs.readFileSync(path.join(__dirname, '..', 'docs', '設定.md'), 'utf8');
  const rows = doc.slice(doc.indexOf('| 項目 |'), doc.indexOf('## 「部屋」シート')).split('\n').filter((l) => /^\| /.test(l)).slice(1).map((l) => l.split('|')[1].trim()).filter((x) => !/^-+$/.test(x));
  const sh = yado0().svc.ss.getSheetByName('設定');
  const real = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().map((r) => String(r[0]));
  assert.deepEqual(rows, real);
});

test('設定.md: 朝の時刻の話（0 の読み方・変えたあとにすること）が、コードの動きと同じ', () => {
  const doc = fs.readFileSync(path.join(__dirname, '..', 'docs', '設定.md'), 'utf8');
  const y = yado0(), sh = y.svc.ss.getSheetByName('設定');
  const names = sh.getRange(1, 1, sh.getLastRow(), 1).getValues().map((r) => String(r[0]));
  const cell = sh.getRange(names.indexOf('毎朝の一覧の時刻') + 1, 2), mae = cell.getValue();
  cell.setValue(0);
  const hour = y.ctx.YSheets.readSettings().morningHour;
  cell.setValue(mae);
  assert.equal(hour, doc.indexOf('0 や読めない値は 6 になる') >= 0 ? 6 : 0);
  // 直すと次の朝から効く作り（MORNING_MOVED）があるときだけ、そう書く
  assert.equal(doc.indexOf('次の朝からその時刻に届きます') >= 0, code.indexOf("'MORNING_MOVED'") >= 0);
});

test('手引き: 【要確認】の理由の文がコードにある', () => {
  // コードが言葉をつないで作る文は、つなぐ前の形で見る
  const MADE = { '新規と読んだが、件名に予約の言葉がない（…）': 'と読んだが、件名に予約の言葉がない', 'チェックインの日付が読めない': 'の日付が読めない', '部屋数が2室と書いてある…のに、読めた部屋は1部屋だけ': '室と書いてある（',
    'お客様からの問い合わせ（予約はまだ決まっていない）': '（予約はまだ決まっていない）' };
  const rows = part('| 理由の文 |', '\n\n').split('\n').slice(2).map((l) => l.split('|')[1].trim());
  assert.ok(rows.length >= 20);
  const miss = [];
  rows.forEach((r) => r.split('／').map((x) => x.trim()).forEach((x) => {
    if (x === 'ここにない文') return;
    const y = MADE[x] || x.replace(/（(?:台帳: )?…( → 通知: …)?）/g, '…$1').replace(/^…の/, '');
    if (!inCode(y)) miss.push(x);
  }));
  assert.deepEqual(miss, []);
});

test('手引き: 8章の「探す字」が、1つにまとめたコードに1か所だけある', () => {
  const rows = part('| 起きていること |', '\n\n').split('\n').slice(2).map((l) => /`(var [^`]+)`/.exec(l)[1]);
  assert.equal(rows.length, 5);
  rows.concat(['var HEAD_EVENT = /']).forEach((w) => { assert.ok(guide.indexOf('`' + w + '`') >= 0, w); assert.equal(code.split(w).length - 1, 1, w); });
});

test('手引き: 3章の「列の場所」が、本当のシートの列と同じ', () => {
  const ss = yado0().svc.ss;
  const list = part('**列の場所。**', '自分用の列は').split('\n').filter((l) => /^- /.test(l));
  assert.equal(list.length, 3);
  let n = 0;
  list.forEach((l) => {
    const m = /^- ([^:]+): (.*)$/.exec(l), sh = ss.getSheetByName(m[1]);
    assert.ok(sh, m[1]);
    m[2].split('・').forEach((x) => { const p = /^([A-Z]+) (.+)$/.exec(x); n++; assert.equal(String(sh.getRange(1, a1(p[1] + '1').c).getValue()), p[2], m[1] + 'の' + p[1] + '列'); });
  });
  assert.ok(n >= 25);
  const last = /はじめは台帳が ([A-Z]+)、要確認が ([A-Z]+)/.exec(guide);
  assert.ok(last, 'いちばん右の列');
  ['台帳', '要確認'].forEach((x, i) => assert.equal(colL(ss.getSheetByName(x).getMaxColumns()), last[i + 1], x + 'のいちばん右の列'));
});

test('手引き: 1枚（続け方.md）の「AI にこう書く」の文が全部、手引きの行き先の表にある', () => {
  const one = fs.readFileSync(path.join(__dirname, '..', 'docs', '続け方.md'), 'utf8');
  const says = one.split('\n').filter((l) => /^\| /.test(l)).map((l) => l.split('|')[2].trim())
    .filter((x) => x && x !== 'AI にこう書く').map((x) => x.replace(/（.*$/, ''));
  assert.ok(says.length >= 15, says.join('・'));
  const table = part('**宿の方のはじめの言葉と、行き先**', '\n---\n');
  assert.deepEqual(says.filter((x) => table.indexOf(x) < 0), []);
  assert.deepEqual([...new Set(table.match(/[56]-\d+/g))].filter((x) => guide.indexOf('\n### ' + x + ' ') < 0), []);
});
