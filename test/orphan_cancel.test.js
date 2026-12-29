/**
 * 元の予約が台帳にない取消のテスト（12/6）。ネットにはつながない。
 *
 * 仕組みを入れる前に受けた予約の取消のメールは、元の予約が台帳にないので、24時間待ったあと【要確認】に回る。
 * 前の版は、その行にも灰色の仮の予定を出し、空きのカレンダーで「確認中」に数えていた（取り消されて空いた部屋が、空きに見えない）。
 * いまは、行は「要確認」シートに残して件数と知らせにも出すが、部屋は押さえない。
 * - 押さえないのは「種類」が取消で、理由が「取消の元の予約が台帳にない」の行だけ。元のない変更や、部屋の読めない取消は前のまま押さえる
 * - 人が「種類」を新規に直せば押さえる行に戻り、取消に戻せば仮の予定は消える（前の版で出した仮の予定も、同じ道で消える）
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadGas, plain } = require('./load_gas.js');
const { readDummyMails } = require('../tools/bundle.js');
const { makeServices, installClock } = require('./fakes.js');
const ideal = require('./ideal_reads.js');

function jst(s) {
  const [d, t] = s.split(' ');
  const [y, m, dd] = d.split('-').map(Number);
  const [hh, mi] = (t || '00:00').split(':').map(Number);
  return Date.UTC(y, m - 1, dd, hh - 9, mi);
}

// ---- 中身だけ（GAS の機能を使わない部分） ----
const lib = loadGas();
const ROOMS = plain(lib.YSheets.ROOM_DEFAULTS).map((r) => ({ id: r[0], name: r[1], aliases: r[2], capacity: r[3], color: r[4], order: r[5] }));
const BY_ID = {};
ROOMS.forEach((r) => { BY_ID[r.id] = r; });
const WAITED = '（待っても届かなかった）';
const open = { done: false, register: false, dismiss: false, eventId: '', eventSig: '' };
const NO_ORIGINAL = Object.assign({ key: 'REV-1', kind: '取消', reason: '取消の元の予約が台帳にない' + WAITED, roomIds: 'R2', guest: '伊藤 由美',
  checkin: '2026-12-20', checkout: '2026-12-22', numbers: 'SM-55021' }, open);
const CHANGE = Object.assign({ key: 'REV-2', kind: '変更', reason: '変更の元の予約が台帳にない' + WAITED, roomIds: 'R1', guest: '森 和夫',
  checkin: '2026-12-20', checkout: '2026-12-21', numbers: 'TN-238001' }, open);
const ROOM_UNREAD = Object.assign({ key: 'REV-3', kind: '取消', reason: '取消の通知の部屋が読めず、その予約は2部屋以上ある', roomIds: '?', guest: '林',
  checkin: '2026-12-20', checkout: '2026-12-21', numbers: 'SM-57001' }, open);

test('押さえないのは「種類が取消」で「元の予約が台帳にない」行だけ。件数には数える。理由の言葉は台帳の側と同じ物', () => {
  const V = lib.YReview;
  assert.equal(V.CANCEL_NO_ORIGINAL, '取消の元の予約が台帳にない');
  // 台帳の側が返す言葉と同じ（言い方を変えるときは、core_review.js の1か所を直す）
  const ap = plain(lib.YLedger.apply([], { kind: 'cancel', numbers: ['SM-55021'], rooms: [] }, {}));
  assert.deepEqual([ap.result, ap.message], ['notfound', V.CANCEL_NO_ORIGINAL]);
  assert.equal(V.cancelWithoutOriginal(NO_ORIGINAL), true);
  assert.deepEqual([V.waiting(NO_ORIGINAL), V.holds(NO_ORIGINAL)], [true, false], '人は待っているが、部屋は押さえない');
  // 前のまま押さえる行
  assert.equal(V.holds(CHANGE), true, '元のない変更は、予約そのものは生きているので押さえる');
  assert.equal(V.holds(ROOM_UNREAD), true, '部屋の読めない取消は前のまま');
  assert.equal(V.holds(Object.assign({}, NO_ORIGINAL, { kind: '新規' })), true, '人が種類を新規に直した行は押さえる');
  assert.equal(V.holds(Object.assign({}, NO_ORIGINAL, { reason: '2回読んで食い違った' })), true);
  assert.equal(V.holds({}), true, '種類も理由もない行（前の版の行など）は押さえる側に倒す');
  // ✓の付いた行・片づいた行は、どの行も押さえない（前のまま）
  [{ register: true }, { dismiss: true }, { done: true }].forEach((o) => {
    assert.equal(V.holds(Object.assign({}, CHANGE, o)), false);
    assert.equal(V.holds(Object.assign({}, NO_ORIGINAL, o)), false);
  });
});

test('カレンダー: 元のない取消は仮の予定を作らない。前の版で作った仮の予定があれば消す。ほかの行は前のまま灰色で出す', () => {
  const P = (reviews) => plain(lib.YViews.calendarPlan([], reviews, BY_ID, {}));
  assert.deepEqual(P([NO_ORIGINAL]), []);
  assert.deepEqual(P([Object.assign({}, NO_ORIGINAL, { eventId: 'ev9', eventSig: 'x' })]), [{ op: 'delete', target: 'review', key: 'REV-1', eventId: 'ev9' }]);
  const others = P([NO_ORIGINAL, CHANGE, ROOM_UNREAD]);
  assert.deepEqual(others.map((o) => [o.op, o.key, o.color]), [['create', 'REV-2', lib.YViews.GRAY], ['create', 'REV-3', lib.YViews.GRAY]]);
  assert.match(others[0].title, /^【要確認】/);
});

test('空きの数・稼働表・今日の数字: 元のない取消の部屋は空きに数え、「確認中」にしない', () => {
  const Y = lib.YViews;
  const aki = (reviews, ymd) => Y.akiOf(Y.occupancy([], reviews, ROOMS, ymd, 1)[0], ROOMS).title;
  assert.equal(aki([NO_ORIGINAL], '2026-12-20'), '全室空き');
  assert.equal(aki([NO_ORIGINAL], '2026-12-21'), '全室空き');
  assert.equal(aki([NO_ORIGINAL, CHANGE], '2026-12-20'), '空き8室（朝霧・若草・雫・しおⅠ・しおⅡ・蘭・桐・ひなた） 確認中1');
  assert.equal(aki([ROOM_UNREAD], '2026-12-20'), '全室空き 確認中1', '部屋の決まらない確認中は前のまま');
  assert.equal(Y.bookedOn([], [NO_ORIGINAL], ROOMS, '2026-12-20').text, '予約 0/9室');
  assert.equal(Y.bookedOn([], [CHANGE], ROOMS, '2026-12-20').text, '予約 1/9室');
  const g = plain(Y.gridModel([], [NO_ORIGINAL, CHANGE], ROOMS, '2026-12-20', 2));
  const names = (cells) => cells.map((c) => c.provisional.map((r) => r.guest).join()).filter((x) => x);
  assert.deepEqual(names(g.cells[0]), ['森 和夫']);
  assert.deepEqual(names(g.cells[1]), []);
  assert.deepEqual(g.floating, [[], []]);
});

test('ダッシュボード: 「確認中」の帯は出さない。【要確認】の件数には入れる', () => {
  const snap = plain(lib.YDash.snapshot({
    today: '2026-12-19', builtAt: '2026-12-19 07:00:00', innName: '見本の宿', rooms: ROOMS, reviews: [NO_ORIGINAL, CHANGE], ledgerProblems: [],
    pendingRetries: 0, links: {}, days: 30, rows: [], yado: { stop: [], reopen: [] }, holidays: []
  }));
  assert.deepEqual(snap.grid.bars.map((b) => [b.kind, b.head]), [['review', '確認中 森 和夫様']]);
  assert.match(snap.checks.map((c) => c.text).join('\n'), /【要確認】が2件あります/);
});

// ---- 通し: 偽物の Gmail・シート・カレンダーで、元の予約のない取消と変更を届いた順に読ませる ----
const ALL = readDummyMails().map((m) => Object.assign({}, m, { id: m.file, date: jst(m.date) }));
const NEW = '01_tabineko_new.txt', CAN = '05_soramame_cancel.txt', CHG = '16_tabineko_change.txt';
const MAILS = [NEW, CAN, CHG].map((f) => ALL.find((m) => m.file === f));
const readsBySubject = {};
MAILS.forEach((m) => { readsBySubject[m.subject] = ideal.reads[m.file]; });
let now = jst('2026-11-01 08:00');
const svc = makeServices({ clock: () => now, mails: MAILS, readsBySubject });
const ctx = loadGas(svc.globals);
installClock(ctx, () => now);

const sh = () => svc.ss.getSheetByName('要確認');
const rowOf = (src) => sh().table().find((r) => r['元'] === src);
const set = (src, o) => {
  const head = sh().data[0];
  const i = sh().data.findIndex((r, k) => k > 0 && r && r[head.indexOf('元')] === src);
  assert.ok(i > 0, src);
  Object.keys(o).forEach((h) => { assert.ok(head.indexOf(h) >= 0, h); sh().data[i][head.indexOf(h)] = o[h]; });
};
const run = (ms) => { now = ms; ctx.runEvery5Min(); };
const tick = () => run(now + 5 * 60000);
const gray = () => svc.calendar.live().filter((e) => e.color === '8').map((e) => e.title);
const akiTitle = (ymd) => svc.calendar.liveOf(ctx.YSheets.readSettings().akiCalendarId).filter((e) => e.tags.akiDate === ymd).map((e) => e.title).join(' | ');
const ledger = () => svc.ss.getSheetByName('台帳').table();
const reviewMails = () => svc.gmail.sent.filter((x) => /^【要確認】/.test(x.subject));
const at = (file, plusMin) => MAILS.find((m) => m.file === file).date + plusMin * 60000;
const DAY = 24 * 60;

test('準備: 予約1件だけの台帳に、元の予約のない取消が届く。24時間は待つ（行も仮の予定も出さない）', () => {
  ctx.YSheets.ensureAll('owner@example.com');
  ctx.YSheets.setSetting('予約カレンダーID', 'cal-1');
  ctx.YSheets.setSetting('試作モード', 'いいえ');
  ctx.YGemini.setApiKey('test-key');
  run(at(NEW, 1));
  assert.deepEqual(ledger().map((r) => r['予約キー']), ['TN-240581#R1']);
  run(at(CAN, 1));
  run(at(CAN, DAY - 60));
  assert.equal(rowOf(CAN), undefined);
  assert.deepEqual(gray(), []);
  assert.equal(akiTitle('2026-12-20'), '全室空き');
});

test('24時間たつと【要確認】に回る。行は残り、仮の予定は出さず、空きのカレンダーも「確認中」にしない。知らせのメールにそう書く', () => {
  run(at(CAN, DAY + 6));
  const r = rowOf(CAN);
  assert.ok(r, '「要確認」シートに行がある');
  assert.deepEqual([r['種類'], r['理由'], r['部屋'], r['アプリ反映状況']], ['取消', '取消の元の予約が台帳にない（待っても届かなかった）', '朝霧', '🟡 確認待ち']);
  assert.equal(String(r['仮の予定ID']), '');
  assert.deepEqual(gray(), [], '灰色の仮の予定は作らない');
  assert.equal(akiTitle('2026-12-20'), '全室空き');
  assert.equal(akiTitle('2026-12-21'), '全室空き');
  const m = reviewMails();
  assert.equal(m.length, 1);
  assert.equal(m[0].subject, '【要確認】予約のメール 1件');
  assert.match(m[0].body, /・伊藤 由美様 2026-12-20〜2026-12-22 朝霧\n  理由: 取消の元の予約が台帳にない（待っても届かなかった）\n  件名: .*\n  取消の通知なので、仮の予定は出していません。\n/);
  // 5分おきの回を重ねても、作らないまま
  tick(); tick();
  assert.deepEqual(gray(), []);
  assert.equal(ledger().length, 1);
});

test('元の予約のない変更は前のまま: 灰色の仮の予定を出し、空きのカレンダーで「確認中」に数える', () => {
  run(at(CHG, 1));
  run(at(CHG, DAY + 6));
  const r = rowOf(CHG);
  assert.deepEqual([r['種類'], r['理由']], ['変更', '変更の元の予約が台帳にない（待っても届かなかった）']);
  assert.notEqual(String(r['仮の予定ID']), '');
  assert.equal(gray().length, 1);
  assert.match(gray()[0], /^【要確認】.*森/);
  assert.equal(akiTitle('2027-01-29'), '空き8室（朝霧・若草・雫・しおⅠ・しおⅡ・蘭・桐・ひなた） 確認中1');
  const m = reviewMails();
  assert.equal(m.length, 2);
  assert.doesNotMatch(m[1].body, /仮の予定は出していません/);
});

test('人が「種類」を新規に直すと押さえる行に戻る。取消に戻すと、出ていた仮の予定は消える（前の版で出した仮の予定も同じ道で消える）', () => {
  set(CAN, { '種類': '新規' });
  tick();
  assert.equal(gray().length, 2);
  assert.ok(gray().some((t) => /^【要確認】.*伊藤/.test(t)));
  assert.equal(akiTitle('2026-12-20'), '空き8室（暁・若草・雫・しおⅠ・しおⅡ・蘭・桐・ひなた） 確認中1');
  assert.notEqual(String(rowOf(CAN)['仮の予定ID']), '');
  set(CAN, { '種類': '取消' });
  tick();
  assert.equal(gray().length, 1);
  assert.ok(!gray().some((t) => /伊藤/.test(t)));
  assert.equal(akiTitle('2026-12-20'), '全室空き');
  assert.equal(String(rowOf(CAN)['仮の予定ID']), '');
});

test('片づけ方は前のまま: 「これで登録」に✓を付けると、何も変えずに片づく', () => {
  const n = ledger().length;
  set(CAN, { 'これで登録': true });
  tick();
  assert.equal(rowOf(CAN)['アプリ反映状況'], '⚪️ 片づけました。取消の元の予約が台帳にないので、何も変えていません');
  assert.equal(ledger().length, n);
  assert.equal(gray().length, 1, '元のない変更の仮の予定は残る');
});
