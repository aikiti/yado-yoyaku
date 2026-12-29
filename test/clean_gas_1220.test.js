/**
 * 清掃用のシートを書く所（12/20）。偽物のシート・Gmail・カレンダーで通す。ネットにはつながない。
 * - 5分おきの回で、台帳に合わせて「清掃用」シートを作る（1部屋1日1行・14日分・14列）
 * - 中身が変わらない回は書かない。台帳が変わった・日付が変わった・シートが消された回は書く
 * - 消してから書かない（上から書き直して、余った行だけ空にする）。読む側に空の表を見せない
 * - 文字の列は書式なしテキスト、数字の列（13・14）だけ数
 * - 書けなくても、予約の読み込みは止めない
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { plain } = require('./load_gas.js');
const { simulate, jst } = require('./sim.js');

const sim = simulate();
const { ctx, svc } = sim;
// ダミーの予約は 12/12 から。その日の朝に時計を進めて、5分おきの回を1回まわす（12/12 の暁は2件の重なり）
sim.setNow(jst('2026-12-12 09:00'));
ctx.runEvery5Min();
const C = ctx.YClean;
const clean = () => svc.ss.getSheetByName('清掃用');
const ledger = () => svc.ss.getSheetByName('台帳');
const tick = (min) => { sim.setNow(sim.getNow() + (min || 5) * 60000); ctx.runEvery5Min(); };
const body = (sh) => sh.data.filter((r) => r && r.some((v) => v !== '' && v !== undefined && v !== null));
/** 台帳から作り直した中身（シートと見比べる） */
const model = (today) => plain(C.build(ctx.YSheets.readLedger().rows, ctx.YSheets.readRooms(), today,
  { checkinTime: ctx.YSheets.readSettings().defaultCheckinTime }).values);

test('5分おきの回で「清掃用」シートができる: 見出し・9部屋×14日・今日から', () => {
  const sh = clean();
  assert.ok(sh, '清掃用のシートがある');
  const rows = body(sh);
  assert.deepEqual(plain(rows[0]), plain(C.HEADERS));
  assert.equal(rows.length, 1 + 9 * 14);
  assert.equal(rows[1][0], '2026-12-12');
  assert.equal(rows[rows.length - 1][0], '2026-12-25');
  assert.deepEqual(plain(rows.slice(1, 10).map((r) => r[11])), ['R01', 'R02', 'R03', 'R04', 'R05', 'R06', 'R07', 'R08', 'R09']);
  assert.deepEqual(plain(rows), model('2026-12-12'), '台帳から作り直した中身と同じ');
  // 予約のある日が入っている（空の表を見比べて通さない）
  const at = (d, id) => plain(rows.find((r) => r[0] === d && r[11] === id));
  assert.deepEqual(at('2026-12-12', 'R01'), ['2026-12-12', '暁', '重なり', '', '', '', '', '', '', '', '', 'R01', '', '']);
  assert.deepEqual(at('2026-12-18', 'R07'), ['2026-12-18', '蘭', '入る', '', '大人2', '15:30', '', '', '', '', '', 'R07', 2, '']);
  assert.deepEqual(at('2026-12-19', 'R07'), ['2026-12-19', '蘭', '出る', '大人2', '', '', '', '', '', '', '', 'R07', '', 2]);
  assert.deepEqual(at('2026-12-21', 'R02').slice(2, 7), ['連泊', '', '大人3', '', '2泊目／2泊']);
  assert.deepEqual(at('2026-12-13', 'R05').slice(0, 8), ['2026-12-13', '潮1', '空き', '', '', '', '', '2026-12-30']);
});

test('文字の列は書式なしテキスト、数字の列（13・14）は数。見出しの行は14列', () => {
  const sh = clean();
  for (let c = 1; c <= 12; c++) assert.equal(sh.formats[c], '@', c + '列目');
  assert.equal(sh.formats[13], '0');
  assert.equal(sh.formats[14], '0');
  body(sh).slice(1).forEach((r) => {
    assert.equal(r.length, 14);
    for (let c = 0; c < 12; c++) assert.equal(typeof r[c], 'string', (c + 1) + '列目は文字');
    [12, 13].forEach((c) => assert.ok(r[c] === '' || (typeof r[c] === 'number' && r[c] > 0), (c + 1) + '列目は数か空'));
  });
});

test('中身が変わらない回は書き直さない。台帳が変わった回は書き直す', () => {
  const sh = clean();
  sh.data[1][1] = '書き直していない印';
  tick();
  assert.equal(sh.data[1][1], '書き直していない印', '同じ中身なら書かない');
  // 宿の方の役が、これから泊まる確定の行を取消にする
  const L = ledger(), head = L.data[0];
  const iStatus = head.indexOf('状態'), iIn = head.indexOf('チェックイン日');
  const i = L.data.findIndex((r, k) => k > 0 && r && r[iStatus] === '確定' && String(r[iIn]) >= '2026-12-13' && String(r[iIn]) <= '2026-12-24');
  assert.ok(i > 0, 'これから泊まる確定の行がある');
  const before = model('2026-12-12');
  L.data[i][iStatus] = '取消';
  tick();
  assert.notEqual(sh.data[1][1], '書き直していない印', '台帳が変わったら書く');
  assert.deepEqual(plain(body(sh)), model('2026-12-12'));
  assert.notDeepEqual(model('2026-12-12'), before);
  L.data[i][iStatus] = '確定';
  tick();
  assert.deepEqual(plain(body(sh)), before, '確定に戻すと、元の中身に戻る');
});

test('日付が変わると、窓が1日動く', () => {
  sim.setNow(jst('2026-12-13 00:02'));
  ctx.runEvery5Min();
  const rows = body(clean());
  assert.equal(rows.length, 1 + 9 * 14);
  assert.equal(rows[1][0], '2026-12-13');
  assert.equal(rows[rows.length - 1][0], '2026-12-26');
  assert.deepEqual(plain(rows), model('2026-12-13'));
  // 12/26 から入る2部屋（1つの予約）が、窓の端に入ってくる
  const r3 = plain(rows.find((r) => r[0] === '2026-12-26' && r[11] === 'R03'));
  assert.deepEqual(r3.slice(2, 14), ['入る', '', '大人2・子ども1', '16:00', '1泊目／2泊', '', '', '', '2室で大人4・子ども1', 'R03', 3, '']);
});

test('シートを消されても、次の回で作り直す', () => {
  svc.ss.deleteSheet(clean());
  assert.equal(clean(), null);
  tick();
  assert.deepEqual(plain(body(clean())), model('2026-12-13'));
});

test('書き直すときは消してから書かない: 行が減ったら、余った行だけ空にする', () => {
  const rooms = ctx.YSheets.readRooms(), rows = ctx.YSheets.readLedger().rows;
  const sh = clean();
  let cleared = 0;
  const orig = sh.clear.bind(sh);
  sh.clear = () => { cleared++; return orig(); };
  ctx.YSheets.writeClean(C.build(rows, rooms, '2026-12-13', { days: 14 }));
  assert.equal(sh.getLastRow(), 1 + 9 * 14);
  ctx.YSheets.writeClean(C.build(rows, rooms, '2026-12-13', { days: 7 }));
  assert.equal(sh.getLastRow(), 1 + 9 * 7, '余った行は空');
  assert.equal(body(sh)[1][0], '2026-12-13');
  assert.equal(cleared, 0, 'シートを丸ごと消していない');
  // 人が右の列（15列目より右）に書いたメモには、さわらない
  sh.getRange(2, 16, 1, 1).setValues([['メモ']]);
  ctx.YSheets.writeClean(C.build(rows, rooms, '2026-12-13', { days: 14 }));
  assert.equal(sh.data[1][15], 'メモ');
  sh.data[1][15] = '';
  delete sh.clear;
});

test('部屋が増えて行が1000行を超えても書ける（行を足してから書く）', () => {
  const rooms = ctx.YSheets.readRooms(), rows = ctx.YSheets.readLedger().rows;
  const sh = clean();
  ctx.YSheets.writeClean(C.build(rows, rooms, '2026-12-13', { days: 120 }));
  assert.equal(sh.getLastRow(), 1 + 9 * 120);
  ctx.YSheets.writeClean(C.build(rows, rooms, '2026-12-13', { days: 14 }));
  assert.equal(sh.getLastRow(), 1 + 9 * 14);
});

test('清掃用のシートが書けなくても、予約の読み込みは止まらない。直ったら次の回で書く', () => {
  const real = ctx.YSheets.writeClean;
  ctx.YSheets.writeClean = () => { throw new Error('わざと失敗'); };
  svc.ss.deleteSheet(clean());
  assert.doesNotThrow(() => tick());
  assert.equal(clean(), null);
  ctx.YSheets.writeClean = real;
  tick();
  assert.deepEqual(plain(body(clean())), model('2026-12-13'));
});

test('清掃用のシートに、氏名・電話・予約番号・金額・要望の文・メモが出ていない', () => {
  const L = ledger(), head = L.data[0];
  const cols = ['氏名', '電話', '予約番号', '金額', '要望', 'メモ'].map((h) => head.findIndex((x) => String(x).indexOf(h) === 0)).filter((i) => i >= 0);
  assert.ok(cols.length >= 4, '台帳に見る列がある');
  const text = body(clean()).map((r) => r.join('\t')).join('\n');
  let looked = 0;
  L.data.slice(1).forEach((r) => cols.forEach((i) => {
    const v = String(r && r[i] !== undefined && r[i] !== null ? r[i] : '').trim();
    if (v.length < 4) return;  // 短い値（金額の 0 など）は、人数や日付の数字と偶然重なるので見ない
    looked++;
    assert.equal(text.indexOf(v), -1, '出ている: ' + head[i]);
  }));
  assert.ok(looked > 20, '見比べた値がある（' + looked + '）');
});

test('列の幅: いちばん長くなりそうな文が切れない（12/21 本物の画面で団体の文が切れた）', () => {
  const sh = clean();
  // 10pt の字のおおよその幅（全角 13.4px・半角 7.5px）に、セルの左右のすき間 8px を足す
  const px = (s) => 8 + Array.from(s).reduce((a, ch) => a + (/[\u0020-\u007e]/.test(ch) ? 7.5 : 13.4), 0);
  const longest = {
    1: ['2026-12-23'], 3: ['出て入る'], 4: ['大人40・子ども6', '人数はひなたに合計'], 5: ['大人40・子ども6', '人数はひなたに合計'],
    6: ['16:00'], 7: ['14泊目／14泊'], 8: ['2026-12-23'], 11: ['9室で大人40・子ども6', '2室で大人3・子ども1'], 12: ['R01']
  };
  Object.keys(longest).forEach((c) => longest[c].forEach((s) => {
    assert.ok(sh.getColumnWidth(Number(c)) >= px(s), c + '列目の幅 ' + sh.getColumnWidth(Number(c)) + ' に「' + s + '」（' + Math.ceil(px(s)) + '）が入る');
  }));
});
