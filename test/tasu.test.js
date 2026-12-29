'use strict';
/**
 * 手引き（docs/AIに渡す手引き.md）の8章「1行だけの直し」のとおりに言葉を足すと、本当に効くか。
 * 手引きのやり方: 「探す字」を探して、そのすぐ後ろに「足す字」（終わりに | か、欄の見出しなら |）を貼る。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { buildBundle } = require('../tools/bundle.js');
const { plain } = require('./load_gas.js');
const { A, D, R } = require('./ideal_reads.js');

const CODE = buildBundle({});
/** adds: [[探す字, 足す字], …] を手引きのとおりに足したコードで、1通を検算する */
function check(adds, mail, ai) {
  let code = CODE;
  adds.forEach(([find, add]) => { assert.equal(code.split(find).length - 1, 1, find); code = code.replace(find, () => find + add); });
  const ctx = vm.createContext({ console });
  vm.runInContext(code, ctx, { filename: 'yoyaku.js' });
  const rooms = ctx.YSheets.ROOM_DEFAULTS.map((r) => ({ id: r[0], name: r[1], aliases: r[2], capacity: r[3], color: r[4], order: r[5], hex: r[6] }));
  const c = { rooms, roomIndex: ctx.YRooms.buildIndex(rooms), defaultCheckinTime: '15:00' };
  const m = { id: 't', subject: mail.subject, from: 'info@soramame-travel.example', body: ctx.YSchema.maskBody(mail.body), receivedYmd: '2027-02-10' };
  return plain(ctx.YCheck.interpret(ctx.YSchema.sanitize(ai, rooms.map((r) => r.id)), m, c));
}
const BODY = ['以下の内容をお知らせします。', '番号：SM30023', 'チェックイン：2027年3月6日（土）15:00', 'チェックアウト：2027年3月7日（日）', '宿泊数：1泊', '部屋：若草',
  '人数：大人2名', 'お名前：見本 空一', 'プラン：素泊まり'].join('\n');
const read = (o) => A(Object.assign({ kind: 'new', site: 'そらまめトラベル', booking_numbers: ['SM30023'], booking_number_text: 'SM30023', guest_name: '見本 空一',
  checkin: D(2027, 3, 6, '土', '15:00', '2027年3月6日（土）15:00'), checkout: D(2027, 3, 7, '日', null, '2027年3月7日（日）'), nights: 1, nights_text: '1泊',
  rooms: [R('若草', 'R3')], adults: 2, people_text: '大人2名', breakfast: 'no', plan: '素泊まり' }, o));

test('件名の新しい言い回し: BOOKING_SUBJECT に足すと、止まらなくなる', () => {
  const m = { subject: '［そらまめトラベル］新しいご宿泊情報 SM30023', body: BODY };
  assert.match(check([], m, read()).reasons.join(), /件名に予約の言葉がない/);
  const r = check([['var BOOKING_SUBJECT = /', '新しいご宿泊情報|']], m, read());
  assert.deepEqual([r.status, r.reasons], ['ok', []]);
});

test('言い回しが件名の頭の【 】の中のとき: HEAD_EVENT にも足す', () => {
  const m = { subject: '【新しいご宿泊情報】SM30023', body: BODY };
  assert.equal(check([['var BOOKING_SUBJECT = /', '新しいご宿泊情報|']], m, read()).status, 'review');
  const r = check([['var BOOKING_SUBJECT = /', '新しいご宿泊情報|'], ['var HEAD_EVENT = /', '新しいご宿泊情報|']], m, read());
  assert.deepEqual([r.status, r.reasons], ['ok', []]);
});

test('予約なのに対象外: EVENT_WORDS に足すと、【要確認】に出る', () => {
  const m = { subject: '［そらまめトラベル］新しいご宿泊情報 SM30023', body: BODY };
  const ai = A({ kind: 'not_booking', not_booking_type: 'お知らせ' });
  assert.equal(check([], m, ai).status, 'ignore');
  assert.equal(check([['var EVENT_WORDS = /', '新しいご宿泊情報|']], m, ai).status, 'review');
});

test('取消の新しい言い方: CANCEL_BODY に足すと、止まらなくなる', () => {
  const m = { subject: '［そらまめトラベル］ご宿泊について SM30023', body: BODY + '\n上のご宿泊は、とりやめとなりました。' };
  assert.match(check([], m, read({ kind: 'cancel' })).reasons.join(), /件名に取消の言葉がなく/);
  const r = check([['var CANCEL_BODY = /', 'とりやめとなりました|']], m, read({ kind: 'cancel' }));
  assert.deepEqual([r.status, r.reasons], ['ok', []]);
});

test('部屋の数の見出し: ROOM_COUNT に足すと、1部屋だけ入らずに止まる', () => {
  const m = { subject: '［そらまめトラベル］新規予約のお知らせ SM30023', body: BODY + '\nご利用棟数：2' };
  assert.equal(check([], m, read()).status, 'ok');
  const r = check([['var ROOM_COUNT = /(', 'ご利用棟数|']], m, read());
  assert.equal(r.status, 'review');
  assert.match(r.reasons.join(), /部屋/);
});

test('お客様が書く欄の見出し: GUEST_FREE に足すと、その欄の日付で入らずに止まる', () => {
  const body = BODY.replace('2027年3月6日（土）15:00', '（下の欄をご覧ください）') + '\nひとこと：2027年3月6日（土）15:00 に着きます';
  const m = { subject: '［そらまめトラベル］新規予約のお知らせ SM30023', body };
  assert.equal(check([], m, read()).status, 'ok');
  const r = check([["var GUEST_FREE = '", 'ひとこと|']], m, read());
  assert.equal(r.status, 'review');
  assert.match(r.reasons.join(), /お客様が書く欄/);
});
