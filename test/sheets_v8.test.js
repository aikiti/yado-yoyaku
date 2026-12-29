/**
 * シートの版8のテスト（12/9）。ネットにはつながない。
 * - 新しく作ったシートは初めから版8で、設定に売上の3行がある（「台帳の控えを残す日数」のあと・「試作モード」の前）
 * - 部屋タイプの表は1つのセルに改行で並べる。書いた形のまま読め、YSales.readerOf で2行とも表になる
 * - readSettings の salesFiles（1〜20。読めなければ 1）・salesTable（文字のまま。空なら初めの値）・salesShow（はい・いいえ）
 * - 見出しが変わったときの知らせの伏せ方を YSales.safeText にそろえた（長い字でも遅くならない）
 * 版7から上げるときのテストは test/upgrade.test.js の終わり。
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadGas, plain } = require('./load_gas.js');
const { makeServices, installClock } = require('./fakes.js');

const SALES_KEYS = ['毎月の予約者一覧の本数', '予約者一覧の部屋タイプ（棟の名前がないもの）', '月のまとめに売上を出す'];

/** 空のスプレッドシートに初期設定をした形 */
function fresh() {
  const now = Date.UTC(2026, 11, 9, 0, 0);
  const svc = makeServices({ clock: () => now, mails: [] });
  const ctx = loadGas(svc.globals);
  installClock(ctx, () => now);
  const notes = plain(ctx.YSheets.ensureAll('owner@example.com'));
  const S = svc.ss.getSheetByName('設定');
  return { svc, ctx, S, notes, cell: (k) => S.data.find((r) => r[0] === k) };
}

test('新しく作ったシートは初めから今の版（9）。設定の売上の3行は「台帳の控えを残す日数」のあと・月ごとの目標の2行と「試作モード」の前', () => {
  const { svc, ctx, S, notes, cell } = fresh();
  assert.equal(svc.script.SHEETS_VERSION, '9');
  assert.deepEqual(notes, [], '新しいシートでは知らせることがない');
  const keys = S.data.slice(1).map((r) => r[0]);
  const at = keys.indexOf('台帳の控えを残す日数');
  assert.deepEqual(keys.slice(at), ['台帳の控えを残す日数'].concat(SALES_KEYS, ['月ごとの売上の目標（円）', '月ごとの稼働率の目標（%）', '試作モード']));
  assert.deepEqual(cell(SALES_KEYS[0]), [SALES_KEYS[0], 1,
    '宿研から毎月ダウンロードする予約者一覧の本数（一覧が何本かに分かれている宿は、その本数）。この本数がそろうまで、売上をメールに出さずに待つ（3日まで）']);
  assert.deepEqual(cell(SALES_KEYS[1]), [SALES_KEYS[1], ctx.YSales.TABLE_DEFAULT,
    '予約者一覧の部屋タイプのうち、棟の名前が入っていない物。1行に「部屋タイプ=棟」。Booking.com の名前は「部屋」シートの別名にある']);
  assert.deepEqual(cell(SALES_KEYS[2]), [SALES_KEYS[2], 'はい',
    'いいえにすると、毎朝のメールとダッシュボードに売上を出さず、毎晩の読み込みもしない']);
  const st = plain(ctx.YSheets.readSettings());
  assert.deepEqual([st.salesFiles, st.salesTable, st.salesShow], [1, ctx.YSales.TABLE_DEFAULT, true]);
  // 初期設定をやり直しても、3行は増えない
  ctx.YSheets.ensureAll('owner@example.com');
  SALES_KEYS.forEach((k) => assert.equal(S.data.filter((r) => r[0] === k).length, 1, k));
});

test('部屋タイプの表（改行の入った値）: セルには改行のまま入り、読むと同じ文字。YSales.readerOf で2行とも表になる。値の列は折り返すので2行とも見える', () => {
  const { ctx, S, cell } = fresh();
  const v = cell(SALES_KEYS[1])[1];
  assert.equal(v, 'Private Vacation Home, DOU=桐\nPrivate Vacation Home, Wakagusa, Non Smoking=若草');
  assert.equal(v.split('\n').length, 2);
  assert.ok(!/^[=+\-@]/.test(v), '式にならない（「=」は行の途中だけ）');
  const st = plain(ctx.YSheets.readSettings());
  assert.equal(st.salesTable, v);
  const reader = plain(ctx.YSales.readerOf(ctx.YSheets.readRooms(), st.salesTable));
  assert.deepEqual(reader.tableBad, []);
  assert.deepEqual(Object.keys(reader.table).map((k) => reader.table[k]).sort(), ['桐', '若草'].sort());
  assert.equal(S.wraps[2], 'WRAP', '設定の「値」の列は折り返す');
  // 人が1行足した表（シートの中の改行は \n。貼り付けで \r\n が来ても読める）
  ctx.YSheets.setSetting(SALES_KEYS[1], v + '\nコテージ A=しお\r\nコテージ B=Shizuku');
  const st2 = plain(ctx.YSheets.readSettings());
  assert.equal(st2.salesTable, v + '\nコテージ A=しお\r\nコテージ B=Shizuku', '文字のまま');
  const r2 = plain(ctx.YSales.readerOf(ctx.YSheets.readRooms(), st2.salesTable));
  assert.deepEqual(r2.tableBad, []);
  assert.deepEqual(Object.keys(r2.table).map((k) => r2.table[k]).sort(), ['桐', '若草', 'しお', '雫'].sort());
});

test('readSettings の salesFiles: 1〜20 の整数。読めなければ 1（0 も読めないとみなす）。多ければ 20', () => {
  const { ctx } = fresh();
  [[4, 4], ['4', 4], ['０', 1], ['abc', 1], [21, 20], ['', 1], ['３', 3], [' 5本 ', 5], [1, 1], [20, 20], [0, 1], [-2, 1], [2.6, 3], [true, 1]].forEach(([v, want]) => {
    ctx.YSheets.setSetting(SALES_KEYS[0], v);
    assert.equal(ctx.YSheets.readSettings().salesFiles, want, JSON.stringify(v));
  });
});

test('readSettings の salesTable: 空（空白と改行だけも）なら初めの値。ほかは文字のまま', () => {
  const { ctx } = fresh();
  const def = ctx.YSales.TABLE_DEFAULT;
  [['', def], [' \n　', def], ['Private Vacation Home, DOU=桐', 'Private Vacation Home, DOU=桐'], ['コテージ=暁\nヴィラ A=雫', 'コテージ=暁\nヴィラ A=雫']].forEach(([v, want]) => {
    ctx.YSheets.setSetting(SALES_KEYS[1], v);
    assert.equal(ctx.YSheets.readSettings().salesTable, want, JSON.stringify(v));
  });
});

test('readSettings の salesShow: はい なら出す・いいえ なら出さない・空なら初めの値（はい）', () => {
  const { ctx } = fresh();
  [['はい', true], ['いいえ', false], ['', true], [' いいえ ', false]].forEach(([v, want]) => {
    ctx.YSheets.setSetting(SALES_KEYS[2], v);
    assert.equal(ctx.YSheets.readSettings().salesShow, want, JSON.stringify(v));
  });
});

test('設定の行を消しても、読むときは初めの値（本数 1・初めの表・出す）。初期設定のやり直しで下に足し直す', () => {
  const { svc, ctx, S } = fresh();
  S.data = S.data.filter((r) => SALES_KEYS.indexOf(r[0]) < 0);
  const st = plain(ctx.YSheets.readSettings());
  assert.deepEqual([st.salesFiles, st.salesTable, st.salesShow], [1, ctx.YSales.TABLE_DEFAULT, true]);
  ctx.YSheets.ensureAll('owner@example.com');
  assert.deepEqual(S.data.slice(-3).map((r) => r[0]), SALES_KEYS);
  assert.equal(svc.script.SHEETS_VERSION, '9');
});

test('見出しの知らせの伏せ方は YSales.safeText と同じ: 長い字でも遅くならず30字まで。空白入りの電話・全角の＠のアドレスも出さない', () => {
  const { svc, ctx } = fresh();
  const L = svc.ss.getSheetByName('台帳');
  const line = () => plain(ctx.YSheets.describeHeaderProblems(plain(ctx.YSheets.headerProblems()))).lines.find((x) => /^・E列/.test(x));
  L.data[0][4] = 'あ'.repeat(50000);  // 前の伏せ方は、空白のない長い字だと字数の2乗で遅くなった（5万字で数秒）
  const t0 = Date.now();
  const a = line();
  assert.ok(Date.now() - t0 < 1000, '速い: ' + (Date.now() - t0) + 'ms');
  assert.equal(a, '・E列: 「氏名」が「' + 'あ'.repeat(30) + '」になっています');
  L.data[0][4] = '電話 090 1234 5678 ｉｎｆｏ＠ｅｘａｍｐｌｅ．ｊｐ';
  const b = line();
  assert.equal(b, '・E列: 「氏名」が「' + ctx.YSales.safeText(L.data[0][4]) + '」になっています');
  assert.doesNotMatch(b, /090|1234|5678|ｉｎｆｏ|example|ｅｘａｍｐｌｅ/);
  assert.match(b, /（数字） （アドレス）/);
  L.data[0][4] = '氏名';
  assert.deepEqual(plain(ctx.YSheets.headerProblems()), []);
});
