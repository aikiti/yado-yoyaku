/**
 * 12/9 の2つの直しのテスト（中身はすべて架空）。
 * - 台帳の「変更」で、送っていない項目の印（「氏名?」など）まで作り直して消していた所（src/core_ledger.js changedFields）
 * - 【要確認】の金額の欄の「12,000」が NaN になっていた所（src/core_flow.js bookingFromReview。人数は今のまま）
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadGas, plain } = require('./load_gas.js');

const ctx = loadGas({});
const L = ctx.YLedger;
const ROOMS = ctx.YSheets.ROOM_DEFAULTS.map((r) => ({ id: r[0], name: r[1], aliases: r[2], capacity: r[3] }));
const LCTX = { now: '2026-11-18 10:00:00', source: 'm1', roomName: (id) => ({ R1: '暁', R2: '朝霧', R3: '若草' }[id] || id) };

/** 予約（読めた形）。o で変える */
function booking(o) {
  return Object.assign({ kind: 'new', site: '電話', numbers: [], guest: '', checkin: '2026-12-05', checkinTime: '15:00', checkout: '2026-12-06', nights: 1,
    rooms: [{ id: 'R1', text: '暁', adults: null, children: null }], adults: 2, children: 0, breakfast: 'なし', plan: '', amount: null, requests: '', flags: [] }, o);
}
/** 予約を1件入れた台帳 */
function ledgerWith(b, source) {
  const ap = plain(L.apply([], b, Object.assign({}, LCTX, { source: source || 'tel-1' })));
  assert.equal(ap.result, 'insert');
  return plain(L.applyOps([], ap.ops, 'x'));
}
const step = (rows, ap) => plain(L.applyOps(rows, ap.ops, 'y'));

test('台帳の変更: 氏名のないフォームの変更では「氏名?」を消さない。氏名を入れた変更では消す。人が書いた言葉は残す', () => {
  // フォームの新規（氏名なし）には「氏名?」が付く（src/gas_main.js の form の新規と同じ）
  let rows = ledgerWith(booking({ flags: ['氏名?'] }));
  assert.equal(rows[0].flags, '氏名?');
  // フォームの変更（泊数だけ。氏名の欄は空・フォームの印は空）
  const form = booking({ kind: 'change', checkout: '2026-12-07', nights: 2, rooms: [{ id: 'R1' }] });
  let ap = plain(L.applyByRoomDate(rows, form, 'R1', '2026-12-05', LCTX));
  assert.equal(ap.result, 'update');
  assert.equal(ap.ops[0].set.flags, undefined, '印は変えない');
  rows = step(rows, ap);
  assert.deepEqual([rows[0].checkout, rows[0].guest, rows[0].flags], ['2026-12-07', '', '氏名?']);
  // 氏名を入れた変更なら消す。人が足した言葉は残す
  rows[0].flags = '氏名? 折り返しの電話';
  ap = plain(L.applyByRoomDate(rows, booking({ kind: 'change', checkout: null, nights: null, rooms: [{ id: 'R1' }], guest: '試験 一郎' }), 'R1', '2026-12-05', LCTX));
  rows = step(rows, ap);
  assert.deepEqual([rows[0].guest, rows[0].flags, rows[0].checkout], ['試験 一郎', '折り返しの電話', '2026-12-07']);
});

test('台帳の変更: 氏名のない変更のメール（AI の印は「氏名?」）でも、氏名のある行に「氏名?」を足さない', () => {
  let rows = ledgerWith(booking({ site: '楽天トラベル', numbers: ['RK-70001'], guest: '試験 花子' }), 'm0');
  assert.equal(rows[0].flags, '');
  const mail = booking({ kind: 'change', site: '楽天トラベル', numbers: ['RK-70001'], guest: '', checkout: '2026-12-07', nights: 2, adults: null, children: null, flags: ['氏名?'] });
  const ap = plain(L.apply(rows, mail, LCTX));
  assert.equal(ap.result, 'update');
  assert.equal(ap.ops[0].set.flags, undefined);
  rows = step(rows, ap);
  assert.deepEqual([rows[0].guest, rows[0].flags, rows[0].checkout, rows[0].adults], ['試験 花子', '', '2026-12-07', 2]);
});

test('台帳の変更: 中身が同じ変更は「同じ内容」（印だけを変える変更にしない）', () => {
  const rows = ledgerWith(booking({ numbers: ['TL-0001'], flags: ['氏名?'] }));
  const same = booking({ kind: 'change', numbers: ['TL-0001'] });
  const ap = plain(L.apply(rows, same, LCTX));
  assert.equal(ap.result, 'duplicate');
  assert.deepEqual(ap.ops, []);
  // 前の行の印に余分な空白があっても、変えたことにしない
  const spaced = rows.map((r) => Object.assign({}, r, { flags: ' 氏名?  ' }));
  assert.equal(plain(L.apply(spaced, same, LCTX)).result, 'duplicate');
});

test('台帳の変更: 人数を送らない変更では「人数?」「定員?」を残す。人数を送れば作り直す。2部屋目の「人数は1行目に合計」も同じ', () => {
  let rows = ledgerWith(booking({ site: '一休', numbers: ['IK-70002'], guest: '試験 次郎', adults: null, children: null, flags: ['人数?'] }), 'm0');
  assert.equal(rows[0].flags, '人数?');
  let ap = plain(L.apply(rows, booking({ kind: 'change', site: '一休', numbers: ['IK-70002'], guest: '試験 次郎', checkout: '2026-12-07', nights: 2, adults: null, children: null }), LCTX));
  rows = step(rows, ap);
  assert.deepEqual([rows[0].checkout, rows[0].flags], ['2026-12-07', '人数?']);
  ap = plain(L.apply(rows, booking({ kind: 'change', site: '一休', numbers: ['IK-70002'], guest: '試験 次郎', checkout: '2026-12-07', nights: 2, adults: 3, children: 0 }), LCTX));
  rows = step(rows, ap);
  assert.deepEqual([rows[0].adults, rows[0].flags], [3, '']);
  // 定員を超えた人数の変更なら「定員?」が付く（雫は2名まで）
  let shizuku = ledgerWith(booking({ site: '一休', numbers: ['IK-70003'], guest: '試験 三郎', rooms: [{ id: 'R4', text: '雫', adults: null, children: null }] }), 'm0');
  ap = plain(L.apply(shizuku, booking({ kind: 'change', site: '一休', numbers: ['IK-70003'], rooms: [{ id: 'R4', text: '雫', adults: null, children: null }], adults: 3, flags: ['定員?'] }), LCTX));
  shizuku = step(shizuku, ap);
  assert.equal(shizuku[0].flags, '定員?');
  ap = plain(L.apply(shizuku, booking({ kind: 'change', site: '一休', numbers: ['IK-70003'], rooms: [{ id: 'R4', text: '雫', adults: null, children: null }], adults: null, children: null, plan: '架空のプラン' }), LCTX));
  shizuku = step(shizuku, ap);
  assert.deepEqual([shizuku[0].plan, shizuku[0].flags], ['架空のプラン', '定員?'], '人数を送っていないので「定員?」は残す');
  // 2部屋の予約: 2部屋目の「人数は1行目に合計」は、部屋ごとの人数が来るまで残す
  const two = [{ id: 'R1', text: '暁', adults: null, children: null }, { id: 'R2', text: '朝霧', adults: null, children: null }];
  let rows2 = ledgerWith(booking({ site: 'じゃらん', numbers: ['JL-70004'], guest: '試験 四郎', rooms: two, adults: 5 }), 'm0');
  assert.deepEqual(rows2.map((r) => r.flags), ['', '人数は1行目に合計']);
  ap = plain(L.apply(rows2, booking({ kind: 'change', site: 'じゃらん', numbers: ['JL-70004'], rooms: two, adults: 5, checkout: '2026-12-07', nights: 2 }), LCTX));
  rows2 = step(rows2, ap);
  assert.deepEqual(rows2.map((r) => [r.checkout, r.flags]), [['2026-12-07', ''], ['2026-12-07', '人数は1行目に合計']]);
  const each = [{ id: 'R1', text: '暁', adults: 3, children: 0 }, { id: 'R2', text: '朝霧', adults: 2, children: 0 }];
  ap = plain(L.apply(rows2, booking({ kind: 'change', site: 'じゃらん', numbers: ['JL-70004'], rooms: each, adults: 5, checkout: '2026-12-07', nights: 2 }), LCTX));
  rows2 = step(rows2, ap);
  assert.deepEqual(rows2.map((r) => [r.adults, r.flags]), [[3, ''], [2, '']]);
});

test('台帳の変更: 人が書いた印の重なった語（「TEL 済 / 夕食 済」の「済」）を消さない。新しい印はまだない物だけ足す（12/9 見直し）', () => {
  let rows = ledgerWith(booking({ numbers: ['TL-0002'], guest: '試験 五郎' }));
  rows[0].flags = 'TEL 済 / 夕食 済';
  // 泊数だけの変更: 印は変えない
  let ap = plain(L.apply(rows, booking({ kind: 'change', numbers: ['TL-0002'], checkout: '2026-12-07', nights: 2, guest: '', adults: null, children: null }), LCTX));
  assert.equal(ap.result, 'update');
  assert.equal(ap.ops[0].set.flags, undefined);
  rows = step(rows, ap);
  assert.deepEqual([rows[0].checkout, rows[0].flags], ['2026-12-07', 'TEL 済 / 夕食 済']);
  // 「氏名?」の付いた行に氏名を入れた変更: 「氏名?」だけ外し、ほかの言葉は重なりも並びもそのまま
  rows[0].flags = '済 氏名? TEL 済';
  ap = plain(L.apply(rows, booking({ kind: 'change', numbers: ['TL-0002'], guest: '試験 六郎', checkout: null, nights: null, adults: null, children: null }), LCTX));
  rows = step(rows, ap);
  assert.deepEqual([rows[0].guest, rows[0].flags], ['試験 六郎', '済 TEL 済']);
  // 新しい印（「朝食?」）は、すでにあれば足さない。なければ後ろに1つだけ足す
  rows[0].flags = '朝食? 済 済';
  ap = plain(L.apply(rows, booking({ kind: 'change', numbers: ['TL-0002'], guest: '', checkout: '2026-12-08', nights: 3, adults: null, children: null, flags: ['朝食?', '朝食?'] }), LCTX));
  rows = step(rows, ap);
  assert.deepEqual([rows[0].checkout, rows[0].flags], ['2026-12-08', '朝食? 済 済']);
  rows[0].flags = '済 済';
  ap = plain(L.apply(rows, booking({ kind: 'change', numbers: ['TL-0002'], guest: '', checkout: '2026-12-09', nights: 4, adults: null, children: null, flags: ['朝食?'] }), LCTX));
  rows = step(rows, ap);
  assert.deepEqual([rows[0].checkout, rows[0].flags], ['2026-12-09', '済 済 朝食?']);
});

test('【要確認】の金額: 「12,000」「12,000円」「１２０００」を読む。空は空。読めない言葉はフォームと同じく30字まで残す（12/9 夜）。人数の読み方は今のまま', () => {
  const rv = { kind: '新規', roomIds: 'R2', checkin: '2027-01-08', checkout: '2027-01-09', guest: '試験 花子', numbers: 'TN-240990', adults: '2', children: '' };
  const amount = (v) => {
    const r = plain(ctx.YFlow.bookingFromReview(Object.assign({}, rv, { amount: v }), ROOMS));
    assert.equal(r.ok, true, (r.problems || []).join('、'));
    return r.booking.amount;
  };
  for (const v of ['12,000', '12,000円', '１２０００', '¥12,000', ' 12000 ', 12000]) assert.equal(amount(v), 12000, JSON.stringify(v));
  for (const v of ['', null, undefined, '  ']) assert.equal(amount(v), null, JSON.stringify(v));
  // 読めない言葉は空にしない（前は空になり、売上で「料金の入っていない電話など」に入っていた。フォームから直に入った行と同じ扱いにした）
  assert.equal(amount('未定'), '未定');
  assert.equal(amount('12.000'), '12.000', '点で区切った形は12円にしない');
  assert.equal(amount('1万2千円'), '1万2千円');
  assert.equal(amount('あ'.repeat(40)), 'あ'.repeat(30), '30字まで');
  // フォームの料金と同じ働き
  for (const v of ['12,000円', '未定', '12.000', '', 'あ'.repeat(40)]) assert.deepEqual(amount(v), ctx.YForm.priceOf(v), JSON.stringify(v));
  const t = plain(L.apply([], plain(ctx.YFlow.bookingFromReview(Object.assign({}, rv, { amount: '1万2千円' }), ROOMS)).booking, LCTX));
  assert.equal(t.ops[0].row.amount, '1万2千円', '台帳の「予約時の金額」に言葉のまま入る');
  const r = plain(ctx.YFlow.bookingFromReview(Object.assign({}, rv, { amount: '12,000' }), ROOMS));
  assert.deepEqual([r.booking.adults, r.booking.children], [2, null]);
  // 台帳の行にも入る（1行目だけ）
  const ap = plain(L.apply([], r.booking, LCTX));
  assert.equal(ap.ops[0].row.amount, 12000);
});
