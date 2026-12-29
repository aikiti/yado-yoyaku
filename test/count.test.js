/**
 * 数のまとめのテスト（12/13）。処理ログを数える所（src/core_count.js）と、メニューからシートに書く所（src/gas_match.js）。
 * 件名でのサイトと種類の分け方は、正解にサイトと種類のある架空のメール（見本の形で作った組）すべてで確かめる。
 * 中身はすべて架空（お名前・予約番号・件名）。
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { loadGas, plain } = require('./load_gas.js');
const { makeServices, installClock } = require('./fakes.js');

const DUMMY = path.join(__dirname, '..', 'dummy');
const jst = (s) => {
  const [d, t] = s.split(' ');
  const [y, m, dd] = d.split('-').map(Number);
  const [hh, mi] = (t || '00:00').split(':').map(Number);
  return Date.UTC(y, m - 1, dd, hh - 9, mi);
};
const core = loadGas({});
const C = core.YCount;

const SITE_OF = { rjp: '楽天トラベル', rintl: '楽天トラベル', rwith: '公式サイト（R-with）', ikyu: '一休', yahoo: 'Yahoo!トラベル', jalan: 'じゃらん', booking: 'Booking.com', expedia: 'Expedia' };
const KIND_OF = { new: '予約', change: '変更', cancel: '取消', not_booking: 'お知らせ' };

test('件名でサイトと種類を分ける: 取消や変更の言葉が入ったお知らせ・転送・全角・フォーム', () => {
  assert.equal(C.kindOf('「楽天トラベル」キャンセル料変更通知'), 'お知らせ');
  assert.equal(C.kindOf('「楽天トラベル」料金変更通知'), 'お知らせ');
  assert.equal(C.kindOf('「楽天トラベル」決済方法変更通知'), 'お知らせ');
  assert.equal(C.kindOf('「楽天トラベル」予約変更通知（ふるさと納税クーポンが適用されました）'), '変更');
  assert.equal(C.kindOf('「楽天トラベル」日程短縮通知'), '変更');
  assert.equal(C.kindOf('じゃらん予約通知キャンセル'), '取消');
  assert.equal(C.kindOf('じゃらん予約通知確認'), '予約');
  assert.equal(C.kindOf('じゃらんnet ご請求金額確定のお知らせ(11月分)'), 'お知らせ');
  assert.equal(C.siteOf('FW: 【通知連番:12345678 一休.com事前決済ズミ・予約受付】予約番号:XX12'), '一休');
  assert.equal(C.kindOf('Fwd: 転送: 【通知連番:12345678 Yahoo!トラベル事前決済ズミ・予約取消】予約番号:XX12'), '取消');
  assert.equal(C.siteOf('「Ｒ－ＷＩＴＨ」予約通知'), '公式サイト（R-with）');
  assert.equal(C.siteOf('「R-WITH」キャンセル通知'), '公式サイト（R-with）');
  assert.equal(C.siteOf('Booking.com予約通知(123456)'), 'Booking.com');
  assert.equal(C.kindOf('Booking.com予約通知(123456)'), '件名では分からない');
  assert.equal(C.siteOf('9月の宿泊について'), 'そのほか');
  assert.equal(C.kindOf('9月の宿泊について'), '件名では分からない');
  assert.equal(C.formKindOf('電話・FAX・メールのフォーム（新規）'), '予約');
  assert.equal(C.formKindOf('電話・FAX・メールのフォーム（取消）'), '取消');
  assert.equal(C.formKindOf('電話・FAX・メールのフォーム（）'), '件名では分からない');
});

test('理由のはじめの言葉: 括弧の前だけ。予約以外は決まった言葉だけ（AI の言葉にお名前が入っても出さない）。長い英数字は出さない', () => {
  assert.equal(C.reasonHead('取消の元の予約が台帳にない（待っても届かなかった）', '要確認'), '取消の元の予約が台帳にない');
  assert.equal(C.reasonHead('部屋の名前「一棟貸し「月見の間」」が設定の別名にない', '要確認'), '部屋の名前');
  assert.equal(C.reasonHead('2回読んで食い違った（1回目: 変更 TN-250549 2026-12-13〜2026-12-15）', '要確認'), '2回読んで食い違った');
  assert.equal(C.reasonHead('チェックインの日付の日と月の順番があいまい（09/01/2027） ／ チェックアウトの…', '要確認'), 'チェックインの日付の日と月の順番があいまい');
  assert.equal(C.reasonHead('お知らせ', '対象外'), 'お知らせ');
  assert.equal(C.reasonHead('口コミ', '対象外'), '口コミ');
  assert.equal(C.reasonHead('仮名太郎様からの問い合わせ', '対象外'), 'その他');
  assert.equal(C.reasonHead('予約番号AB12345のこと', '要確認'), '予約番号…のこと');
  assert.equal(C.reasonHead('', '要確認'), '（理由なし）');
});

test('週は水曜から火曜まで（火曜が週の終わり）', () => {
  assert.equal(C.weekOf('2026-12-16'), '2026-12-16');  // 水
  assert.equal(C.weekOf('2026-12-17'), '2026-12-16');  // 木（入れる日）
  assert.equal(C.weekOf('2026-12-22'), '2026-12-16');  // 火
  assert.equal(C.weekOf('2026-12-23'), '2026-12-23');  // 水
  assert.equal(C.weekOf('2027-01-05'), '2026-12-30');  // 火
  assert.equal(C.weekOf('2027-01-19'), '2027-01-13');
});

// 架空の処理ログ
const LOG = [
  { receivedAt: '2026-12-16 21:10', subject: '「楽天トラベル」予約通知', result: '済み', reason: '追加 1行' },
  { receivedAt: '2026-12-17 08:00', subject: '「楽天トラベル」キャンセル通知', result: '要確認', reason: '取消の元の予約が台帳にない（待っても届かなかった）' },
  { receivedAt: '2026-12-18 09:00', subject: 'じゃらん予約通知変更', result: '要確認', reason: '変更の元の予約が台帳にない（待っても届かなかった）' },
  { receivedAt: '2026-12-19 10:00', subject: 'じゃらん予約通知確認', result: '要確認', reason: '部屋数が2室と書いてある（部屋数 :2室）のに、読めた部屋は1部屋だけ' },
  { receivedAt: '2026-12-20 11:00', subject: '「楽天トラベル」料金変更通知', result: '対象外', reason: 'お知らせ' },
  { receivedAt: '2026-12-21 12:00', subject: '架空さんからのご相談', result: '対象外', reason: '仮名花子様のご相談' },
  { receivedAt: '2026-12-22 23:59', subject: 'Booking.com予約通知(1234567)', result: '読み飛ばし', reason: '同じ内容の通知（2通目）' },
  { receivedAt: '2026-12-23 00:01', subject: 'Booking.com予約通知(1234568)', result: 'やり直し', reason: '取消の元の予約が台帳にない（元の予約を待っている）' },
  { receivedAt: '2026-12-23 10:00:00', subject: '電話・FAX・メールのフォーム（新規）', result: '済み', reason: '追加 1行' },
  { receivedAt: '2026-12-23 10:05:00', subject: '電話・FAX・メールのフォーム（新規）', result: '読み飛ばし', reason: '10分以内に同じ部屋・同じ日・同じ泊数のフォームがもう1つ届いた（二度押しとみなして入れない。MAIL-20261223-100000#R1）' },
  { receivedAt: '2026-12-24 09:00:00', subject: '電話・FAX・メールのフォーム（取消）', result: '要確認', reason: '取消の通知の部屋が読めず、その予約は2部屋以上ある' },
  { receivedAt: '2026-12-24 10:00', subject: '「楽天トラベル」予約通知', result: '自分のメール', reason: '自分のアドレスから来たので読まない' },
  { receivedAt: '2026-10-01 10:00', subject: '「楽天トラベル」予約通知', result: '古いので読まない', reason: '30日より前' },
  { receivedAt: '', subject: '', result: '', reason: '' }
];

test('数える: 週ごと・サイトと種類・理由。自分のメールと古いメールは数えず、別に書く', () => {
  const s = plain(C.summarize(LOG));
  assert.deepEqual(s.weeks.map((w) => [w.from, w.to]), [['2026-12-16', '2026-12-22'], ['2026-12-23', '2026-12-29']]);
  const w1 = s.weeks[0].c, w2 = s.weeks[1].c;
  assert.deepEqual([w1.mails, w1.done, w1.review, w1.reviewPre, w1.other, w1.skip, w1.retry, w1.forms], [7, 1, 3, 2, 2, 1, 0, 0]);
  assert.deepEqual([w2.mails, w2.retry, w2.forms, w2.formDone, w2.formSkip, w2.formReview], [1, 1, 3, 1, 1, 1]);
  assert.deepEqual([s.total.mails, s.total.forms], [8, 3]);
  assert.equal(s.first, '2026-12-16');
  assert.equal(s.last, '2026-12-24');
  assert.deepEqual(s.notCounted, { '自分のメール': 1, '古いので読まない': 1 });
  assert.deepEqual(s.sites['楽天トラベル'], { n: 3, kinds: { '予約': 1, '取消': 1, 'お知らせ': 1 }, results: { done: 1, review: 1, other: 1 } });
  assert.deepEqual(s.sites['Booking.com'].kinds, { '件名では分からない': 2 });
  assert.deepEqual(s.form, { n: 3, kinds: { '予約': 2, '取消': 1 }, results: { done: 1, skip: 1, review: 1 } });
  assert.deepEqual(s.reasons.map((x) => [x.result, x.head, x.mails, x.forms]), [
    ['要確認', '取消の元の予約が台帳にない', 1, 0], ['要確認', '取消の通知の部屋が読めず、その予約は2部屋以上ある', 0, 1],
    ['要確認', '変更の元の予約が台帳にない', 1, 0], ['要確認', '部屋数が2室と書いてある', 1, 0],
    ['対象外', 'お知らせ', 1, 0], ['対象外', 'その他', 1, 0],
    ['読み飛ばし', '10分以内に同じ部屋・同じ日・同じ泊数のフォームがもう1つ届いた', 0, 1], ['読み飛ばし', '同じ内容の通知', 1, 0]]);
  // 日を区切って数える（区切りのあとは数えない。区切りより前は「60日より前に届いた行」に数える）
  const s2 = plain(C.summarize(LOG, { from: '2026-12-17', to: '2026-12-22' }));
  assert.deepEqual([s2.total.mails, s2.total.forms, s2.first, s2.last], [6, 0, '2026-12-17', '2026-12-22']);
  assert.deepEqual(s2.notCounted, { '60日より前に届いた行（処理ログに一部だけ残っている）': 2 });
});

test('週のラベルは数えた日の中だけ（60日より前を数えないときのはじめの週・作った日の週）。60日は毎晩の処理ログの片づけと同じ', () => {
  const rows = [
    { receivedAt: '2027-01-14 23:50', subject: 'じゃらん予約通知確認', result: '済み', reason: '追加 1行' },
    { receivedAt: '2027-01-15 08:00', subject: 'じゃらん予約通知確認', result: '済み', reason: '追加 1行' },
    { receivedAt: '2027-01-16 08:00', subject: 'じゃらん予約通知変更', result: '済み', reason: '変更 1件' },
    { receivedAt: '2027-01-20 08:00', subject: 'じゃらん予約通知キャンセル', result: '済み', reason: '取消 1行' }
  ];
  const sum = C.summarize(rows, { from: '2027-01-15' });
  const t = plain(C.table(sum, '2027-01-22 10:00:00'));
  const text = t.map((r) => r.join('\t')).join('\n');
  assert.match(text, /数えた日: 1\/15〜1\/22（処理ログは60日分あります）/);
  assert.match(text, /^1\/15〜1\/19\t2\t2\t/m);
  assert.match(text, /^1\/20〜1\/22\t1\t1\t/m);
  assert.match(text, /^数に入れていない行: 60日より前に届いた行（処理ログに一部だけ残っている） 1\t*$/m);
  assert.deepEqual(plain(C.lines(sum, '2027-01-22 10:00:00')).slice(0, 2), ['数えた日: 1/15〜1/22', 'メール 3通（台帳に入った 3・要確認 0・予約以外 0・読み飛ばし 0）']);
  // 60日より前の行しかないとき
  const old = C.summarize(rows.slice(0, 1), { from: '2027-01-15' });
  assert.deepEqual(plain(C.lines(old, '2027-03-20 10:00:00')), ['処理ログに、まだ数える行がありません。', '数に入れていない行: 60日より前に届いた行（処理ログに一部だけ残っている） 1']);
  // 毎晩の片づけ（src/gas_main.js）と同じ日数
  const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'gas_main.js'), 'utf8');
  assert.match(main, new RegExp('YSheets\\.trimLog\\(' + C.KEEP_DAYS + ', today\\(\\)\\)'));
});

test('表: どの行も同じ列の数。お名前・予約番号・件名は出ない。空のログでも作れる', () => {
  const t = plain(C.table(C.summarize(LOG), '2026-12-29 20:00:00'));
  assert.ok(t.every((r) => r.length === C.WIDTH));
  const text = t.map((r) => r.join('\t')).join('\n');
  ['仮名', '花子', '1234567', 'MAIL-', 'ご相談', '料金変更通知', 'キャンセル通知', '予約通知確認'].forEach((x) => assert.ok(text.indexOf(x) < 0, x));
  assert.match(text, /^週\tメール\t台帳に入った\t要確認\t/m);
  assert.match(text, /^12\/16〜12\/22\t7\t1\t3\t2\t2\t1\t0\t0\t0\t0\t$/m);
  assert.match(text, /^合計\t8\t1\t3\t2\t2\t1\t1\t3\t1\t1\t$/m);
  assert.match(text, /^楽天トラベル\t3\t1\t0\t1\t1\t0\t1\t1\t1\t0\t0$/m);
  assert.match(text, /^メールの合計\t8\t/m);
  assert.match(text, /^フォーム（電話・FAX・メール）\t3\t2\t0\t1\t0\t0\t1\t1\t0\t1\t0$/m);
  assert.match(text, /^数に入れていない行: 自分のメール 1・古いので読まない 1/m);
  // 見出しは短く（列の幅で切れないように）。長い説明は合計の下の行に書く。理由は表のいちばん右（右の空いた所にはみ出して1行で見える）
  assert.match(text, /^週\tメール\t台帳に入った\t要確認\tうち元の予約が台帳にない\t予約以外\t読み飛ばし\t読み直し待ち\tフォーム\tフォームの要確認\tフォームの読み飛ばし\t$/m);
  assert.match(text, /^合計\t.*\n「うち元の予約が台帳にない」は、台帳にない予約の変更・取消です（入れる前に受けた予約など）。「フォームの読み飛ばし」は、二度押しなどです。\t+\n「読み直し待ち」は、元の予約を待っている物などです。あとで台帳か要確認に入ります。\t+$/m);
  assert.match(text, /^結果\tメール\tフォーム\t理由のはじめの言葉\t+$/m);
  assert.match(text, /^要確認\t1\t0\t取消の元の予約が台帳にない\t+$/m);
  const L = plain(C.layout(t));
  assert.deepEqual(L.heads.map((r) => t[r - 1][0]), ['週', 'サイト', '結果']);
  assert.deepEqual(L.titles.map((r) => t[r - 1][0].slice(0, 6)), ['数のまとめ（', '週ごと（水曜', 'サイトと種類', '要確認・予約']);
  assert.equal(L.firstWidth, 220);
  const e = plain(C.table(C.summarize([]), '2026-12-17 20:00:00'));
  assert.ok(e.every((r) => r.length === C.WIDTH));
  assert.match(e[1][0], /処理ログに、まだ数える行がありません/);
  assert.deepEqual(plain(C.lines(C.summarize([]))), ['処理ログに、まだ数える行がありません。']);
  assert.deepEqual(plain(C.lines(C.summarize(LOG))), [
    '数えた日: 12/16〜12/24',
    'メール 8通（台帳に入った 1・要確認 3・予約以外 2・読み飛ばし 1・読み直し待ち 1）',
    '要確認のうち、元の予約が台帳にない（入れる前の予約など）: 2通',
    'フォーム 3件（要確認 1・読み飛ばし 1）']);
});

function fakeUi() {
  const ui = { alerts: [], menus: [], ButtonSet: { OK: 'OK', YES_NO: 'YES_NO' }, Button: { OK: 'OK', YES: 'YES', NO: 'NO' } };
  ui.alert = (a, b) => { ui.alerts.push(b === undefined ? { title: '', msg: String(a) } : { title: String(a), msg: String(b) }); return 'OK'; };
  ui.createMenu = (name) => {
    const m = { name, items: [] };
    ui.menus.push(m);
    const o = {
      _m: m,
      addItem: (t, fn) => { m.items.push({ text: t, fn }); return o; },
      addSeparator: () => { m.items.push({ sep: true }); return o; },
      addSubMenu: (sub) => { m.items.push({ sub: sub._m.name }); return o; },
      addToUi: () => { m.added = true; }
    };
    return o;
  };
  return ui;
}

test('メニューの「数のまとめを作る」: 処理ログを数えて「数のまとめ」シートに書く。台帳・要確認・処理ログは変えない。もう一度押すと書き直す', () => {
  let now = jst('2026-12-29 20:00');
  const svc = makeServices({ clock: () => now, mails: [], readsBySubject: {} });
  const ui = fakeUi();
  svc.globals.SpreadsheetApp.getUi = () => ui;
  const ctx = loadGas(svc.globals);
  installClock(ctx, () => now);
  ctx.YSheets.ensureAll('owner@example.com');
  svc.script.SETUP_AT = String(jst('2026-12-17 20:00'));
  ctx.onOpen();
  const main = ui.menus.find((m) => m.name === '予約の仕組み');
  const at = main.items.findIndex((i) => i.fn === 'openSalesFolder');
  assert.deepEqual(main.items[at + 1], { text: '数のまとめを作る（届いたメールの数と、どう扱ったか）', fn: 'makeCountSheet' });
  assert.equal(typeof ctx.makeCountSheet, 'function');
  assert.ok(ctx.Y_HANDLERS.indexOf('makeCountSheet') >= 0);
  // 処理ログに架空の行を入れる
  const log = ctx.YSheets.readLog();
  LOG.filter((r) => r.result).forEach((r, i) => ctx.YSheets.upsertLog(log, Object.assign({ time: '2026-12-29 19:00:00', messageId: 'm' + i, numbers: 'RK-9' + i, count: 1 }, r)));
  const before = { log: svc.ss.getSheetByName('処理ログ').table(), ledger: svc.ss.getSheetByName('台帳').table(), review: svc.ss.getSheetByName('要確認').table() };
  ctx.makeCountSheet();
  const a = ui.alerts.pop();
  assert.equal(a.title, '数のまとめ');
  assert.match(a.msg, /^数えた日: 12\/16〜12\/29\nメール 8通（台帳に入った 1・要確認 3・予約以外 2・読み飛ばし 1・読み直し待ち 1）\n/);
  assert.match(a.msg, /「数のまとめ」シートにあります。$/);
  const sh = svc.ss.getSheetByName('数のまとめ');
  assert.ok(sh);
  assert.equal(sh.activated, 1, '作ったシートを前に出す');
  // 見た目: いちばん左の列を広く、見出しの行（週・サイト・結果）を折り返す
  assert.equal(sh.widths[1], 220);
  assert.ok(Object.keys(sh.wraps).length >= C.WIDTH && Object.values(sh.wraps).every((w) => w === 'WRAP'));
  const vals = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues();
  const text = vals.map((r) => r.join('\t')).join('\n');
  assert.match(text, /^作った時刻: 2026-12-29 20:00:00　数えた日: 12\/16〜12\/29/m);
  // 60日より前（10/30 より前）に届いた行は数えない
  assert.match(text, /^数に入れていない行: 自分のメール 1・60日より前に届いた行（処理ログに一部だけ残っている） 1/m);
  assert.match(text, /^12\/23〜12\/29\t1\t0\t0\t0\t0\t0\t1\t3\t1\t1\t$/m);
  ['RK-9', '仮名', '花子', '1234567', 'ご相談'].forEach((x) => assert.ok(text.indexOf(x) < 0, x));
  assert.deepEqual(svc.ss.getSheetByName('処理ログ').table(), before.log);
  assert.deepEqual(svc.ss.getSheetByName('台帳').table(), before.ledger);
  assert.deepEqual(svc.ss.getSheetByName('要確認').table(), before.review);
  // もう一度押すと書き直す（行が少なくなっても前の行が残らない）。処理ログは毎晩60日より前の行を消す（読み直し待ちは残す）
  ctx.YSheets.trimLog(60, '2027-03-01');
  now = jst('2027-03-01 20:00');
  ctx.makeCountSheet();
  const sh2 = svc.ss.getSheetByName('数のまとめ');
  const v2 = sh2.getRange(1, 1, sh2.getLastRow(), sh2.getLastColumn()).getValues().map((r) => r.join('\t')).join('\n');
  assert.ok(v2.indexOf('12/16〜12/22') < 0);
  // 残った読み直し待ちの行（12/23 に届いた）は、3/1 から見て60日より前なので数えない
  assert.ok(v2.indexOf('12/23〜12/29') < 0);
  assert.match(v2, /^数に入れていない行: 60日より前に届いた行（処理ログに一部だけ残っている） 1\t*$/m);
  assert.equal(ui.alerts.pop().msg, '処理ログに、まだ数える行がありません。\n数に入れていない行: 60日より前に届いた行（処理ログに一部だけ残っている） 1\n\n週ごと・サイトごと・理由ごとの数は「数のまとめ」シートにあります。');
  // 処理ログが空なら、そう書く
  svc.ss.getSheetByName('処理ログ').getRange(2, 1, 1, 11).clearContent();
  ctx.makeCountSheet();
  assert.match(ui.alerts.pop().msg, /^処理ログに、まだ数える行がありません。/);
  const v3 = svc.ss.getSheetByName('数のまとめ').getRange(1, 1, 2, 1).getValues();
  assert.match(String(v3[1][0]), /処理ログに、まだ数える行がありません/);
});
