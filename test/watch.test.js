/**
 * 書き出しの見張り（12/1）のテスト。
 * カレンダーに書けない状態が1時間続いたら知らせのメールを1通だけ出し、直ったら「直りました」を1通出す。
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadGas, plain } = require('./load_gas.js');
const { makeServices, installClock } = require('./fakes.js');
const { readDummyMails } = require('../tools/bundle.js');
const ideal = require('./ideal_reads.js');

function jst(s) {
  const [d, t] = s.split(' ');
  const [y, m, dd] = d.split('-').map(Number);
  const [hh, mi] = (t || '00:00').split(':').map(Number);
  return Date.UTC(y, m - 1, dd, hh - 9, mi);
}

const core = loadGas({});

test('見張りの決まり: 1時間たって初めて知らせる・知らせは1回・直ったら1回', () => {
  const W = core.YWatch;
  const t0 = jst('2026-12-02 09:00');
  let r = plain(W.step(null, '', t0));
  assert.deepEqual(r, { state: null, send: null }, '書けていれば何もしない');
  r = plain(W.step(null, 'A', t0));
  assert.equal(r.send, null);
  assert.equal(r.state.since, t0);
  r = plain(W.step(r.state, 'B', t0 + 59 * 60000));
  assert.equal(r.send, null, '59分ではまだ知らせない');
  assert.equal(r.state.first, 'A');
  assert.equal(r.state.last, 'B');
  r = plain(W.step(r.state, 'B', t0 + 60 * 60000));
  assert.equal(r.send, 'alert');
  r = plain(W.step(r.state, 'B', t0 + 120 * 60000));
  assert.equal(r.send, null, '2回目は知らせない');
  assert.deepEqual(plain(W.step(r.state, '', t0 + 125 * 60000)), { state: null, send: 'recovered' });
  // 1時間たつ前に直ったら、どちらのメールも出さない
  r = plain(W.step(null, 'A', t0));
  assert.deepEqual(plain(W.step(r.state, '', t0 + 30 * 60000)), { state: null, send: null });
  const m = plain(W.alertMail({ first: 'A', last: 'B' }, '12/2 9:00'));
  assert.match(m.subject, /^【止まっています】カレンダーに書けていません/);
  assert.match(m.body, /12\/2 9:00ごろから/);
  assert.match(m.body, /理由: B\n（はじめの理由: A）/);
});

function setup() {
  let now = jst('2026-11-01 08:00');
  const mails = readDummyMails().map((m) => Object.assign({}, m, { id: m.file, date: jst(m.date) }));
  const readsBySubject = {};
  mails.forEach((m) => { if (ideal.reads[m.file]) readsBySubject[m.subject] = ideal.reads[m.file]; });
  const svc = makeServices({ clock: () => now, mails, readsBySubject });
  const ctx = loadGas(svc.globals);
  installClock(ctx, () => now);
  ctx.YSheets.ensureAll('owner@example.com');
  ctx.YSheets.setSetting('予約カレンダーID', 'cal-1');
  ctx.YSheets.setSetting('試作モード', 'いいえ');
  ctx.YGemini.setApiKey('test-key');
  return { svc, ctx, at: (s) => { now = jst(s); } };
}
const watchMails = (svc) => svc.gmail.sent.filter((x) => /カレンダーに(書けていません|また書ける)/.test(x.subject));
const every5 = (ctx, at, from, minutes) => {
  const t0 = jst(from);
  for (let m = 0; m <= minutes; m += 5) {
    const d = new Date(t0 + m * 60000 + 9 * 3600000).toISOString();
    at(d.slice(0, 10) + ' ' + d.slice(11, 16));
    try { ctx.runEvery5Min(); } catch (e) { /* 回そのものの失敗も見張りに数える */ }
  }
};

test('予定を作れない状態が続く: 1時間で知らせを1通・直ったら1通。予約は台帳に入り、直ればカレンダーにも出る', () => {
  const { svc, ctx, at } = setup();
  const create = svc.calendar.cal.createAllDayEvent;
  const createT = svc.calendar.cal.createEvent;
  svc.calendar.cal.createAllDayEvent = () => { throw new Error('Calendar の内部エラー'); };
  svc.calendar.cal.createEvent = () => { throw new Error('Calendar の内部エラー'); };
  every5(ctx, at, '2026-11-18 09:00', 55);
  assert.equal(watchMails(svc).length, 0, '1時間たつまでは出さない');
  assert.ok(ctx.YSheets.readLedger().rows.length > 0, '予約は台帳に入っている');
  every5(ctx, at, '2026-11-18 10:00', 60);
  let w = watchMails(svc);
  assert.equal(w.length, 1, '知らせは1通だけ');
  assert.match(w[0].subject, /【止まっています】カレンダーに書けていません（予約は消えていません）/);
  assert.match(w[0].body, /11\/18 9:00ごろから/);
  assert.match(w[0].body, /理由: Calendar の内部エラー/);
  assert.match(w[0].body, /台帳とダッシュボードで見てください/);
  assert.deepEqual(w[0].to.split(','), ['owner@example.com']);
  // 直る
  svc.calendar.cal.createAllDayEvent = create;
  svc.calendar.cal.createEvent = createT;
  every5(ctx, at, '2026-11-18 11:05', 0);
  w = watchMails(svc);
  assert.equal(w.length, 2);
  assert.match(w[1].subject, /【直りました】/);
  assert.match(w[1].body, /また書けるようになりました。予約は抜けていません。/);
  assert.ok(svc.calendar.live().length > 0, '止まっていた間の予約もカレンダーに出る');
  assert.equal(svc.script.CAL_TROUBLE, undefined);
  every5(ctx, at, '2026-11-18 11:10', 30);
  assert.equal(watchMails(svc).length, 2, '直ったあとは出さない');
});

test('カレンダーが見つからず回そのものが失敗する状態も、1時間で知らせる', () => {
  const { svc, ctx, at } = setup();
  ctx.YSheets.setSetting('予約カレンダーID', 'cal-none');
  every5(ctx, at, '2026-11-18 09:00', 65);
  const w = watchMails(svc);
  assert.equal(w.length, 1);
  assert.match(w[0].body, /予約カレンダーが見つかりません/);
});

test('短く止まっただけ（1時間より前に直った）なら、どちらのメールも出さない', () => {
  const { svc, ctx, at } = setup();
  const create = svc.calendar.cal.createAllDayEvent;
  svc.calendar.cal.createAllDayEvent = () => { throw new Error('Calendar の内部エラー'); };
  every5(ctx, at, '2026-11-18 09:00', 30);
  svc.calendar.cal.createAllDayEvent = create;
  every5(ctx, at, '2026-11-18 09:35', 60);
  assert.equal(watchMails(svc).length, 0);
});
