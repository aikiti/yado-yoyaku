/**
 * 売上を月のまとめと毎朝のメールに出す部分（src/core_reports.js の month の7つ目の引数・salesMail。12/9）のテスト。
 * 
 * 中身はすべて架空（お名前・予約番号・金額）。本物の予約者一覧・宿泊台帳・メールの見本からは写していない。
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadGas, plain } = require('./load_gas.js');

const ctx = loadGas({});
const R = ctx.YReports;
const ROOMS = ctx.YSheets.ROOM_DEFAULTS.map((r) => ({ id: r[0], name: r[1], aliases: r[2], capacity: r[3] }));
const TOUS = ['暁', '朝霧', '若草', '雫', 'しお', '蘭', '桐', 'ひなた'];

/** 予約サイトの分（YSales.monthOf の返す形。数は架空） */
function site(o) {
  const byTou = TOUS.map((name) => ({ name, amount: 0, count: 0 }));
  return Object.assign({
    key: '2026-11', y: 2026, m: 11, state: 'ok', startDay: '', sales: 300000, roomNights: 10, bookings: 6,
    bySite: [{ name: '楽天トラベル', amount: 200000, count: 4 }, { name: '一休', amount: 100000, count: 2 }],
    byTou: byTou.map((t) => (t.name === '暁' ? { name: '暁', amount: 200000, count: 4 } : t.name === '若草' ? { name: '若草', amount: 100000, count: 2 } : t)),
    unknownTou: { amount: 0, count: 0 }, unknownStatus: 0, directRows: 0,
    files: 4, expected: 4, short: false, fileDays: [{ issued: '2026-12-01', added: '2026-12-03' }], earlyFiles: 0, badRows: 0, noTimeRows: 0
  }, o || {});
}

let seq = 0;
/** 台帳の1行（ふだんはフォームから入った電話の予約） */
function L(o) {
  seq += 1;
  return Object.assign({
    key: 'TEL-2026111' + seq + '#R1', status: '確定', roomId: 'R1', roomName: '暁', guest: '試験 ' + seq, channel: '電話', source: 'FORM-r' + seq,
    checkin: '2026-11-10', checkout: '2026-11-11', nights: 1, adults: 2, children: 0, breakfast: 'あり', amount: 10000
  }, o || {});
}

const month = (rows, s, since, y, m) => plain(R.month(rows, y || 2026, m || 11, ROOMS, [], since || '', s));
const mail = (mo, st) => plain(R.salesMail(mo, st));

function morning(o) {
  return plain(R.morning(Object.assign({
    today: '2026-12-12', rows: [], rooms: ROOMS, openReviews: [], yado: { stop: [], reopen: [] }, ignored: [], skipped: [], overlaps: [],
    aiStatus: 'OK', lastSuccess: '2026-12-12 06:00:00', consumables: [], holidays: []
  }, o || {})));
}

// ---- 月の売上（month の7つ目の引数） ----

test('売上を渡さなければ sales は null。メールにも売上の段が出ない（今の呼び方のまま）', () => {
  const rows = [L()];
  assert.equal(month(rows, undefined).sales, null);
  assert.equal(plain(R.month(rows, 2026, 11, ROOMS, [])).sales, null);
  const m = morning({ rows });
  assert.deepEqual(m.sales, []);
  assert.equal(m.salesNext, null);
  assert.doesNotMatch(m.text, /売上/);
});

test('電話などに数える行: フォームから入った行と、経路が 電話・FAX・メール直接・手入力 の行（確定だけ・チェックインの月）', () => {
  const rows = [
    L({ amount: 10000 }),                                                       // フォーム（電話）
    L({ channel: 'メール', amount: 20000 }),                                     // フォームで「メール」を選んだ行も数える
    L({ source: 'msg-1', channel: '電話', amount: 1000 }),                        // 台帳に手で足した電話
    L({ source: 'msg-2', channel: 'ＦＡＸ', amount: 2000 }),                       // 全角でも
    L({ source: 'msg-3', channel: 'メール直接', amount: 3000 }),
    L({ source: '', channel: '手入力', amount: 4000 }),
    L({ source: 'msg-4', channel: '楽天トラベル', amount: 99999 }),                 // 予約サイトの行は宿研の一覧で数える
    L({ status: '取消', amount: 88888 }),                                         // 取消は数えない
    L({ checkin: '2026-10-31', checkout: '2026-11-02', amount: 77777 }),          // チェックインが10月
    L({ checkin: '2026-12-01', checkout: '2026-12-02', amount: 66666 }),          // チェックインが12月
    L({ checkin: '', checkout: '', amount: 55555 })                               // 日付のない行（稼働率と同じく数えない）
  ];
  const s = month(rows, site()).sales;
  assert.equal(s.phone, 10000 + 20000 + 1000 + 2000 + 3000 + 4000);
  assert.equal(s.phoneCount, 6);
  assert.equal(s.unknownChannel, 0);
  assert.equal(s.total, 300000 + s.phone);
  // 決め方そのもの
  const kind = (o) => R.channelKind(o);
  assert.deepEqual([kind({ source: 'FORM-1', channel: '楽天トラベル' }), kind({ channel: '電話' }), kind({ channel: 'fax' }), kind({ channel: ' 手入力 ' }),
    kind({ channel: '' }), kind({ channel: 'メール' }), kind({ channel: 'TEL' }), kind({ channel: '一休' })],
  ['phone', 'phone', 'phone', 'phone', 'unknown', 'unknown', 'unknown', 'site']);
});

test('フォームからでなく経路が空か「メール」の予約は売上に入れず「経路が分からない予約」の件数。同じ予約の2行は1件', () => {
  const rows = [
    L({ amount: 10000 }),
    L({ key: 'MAIL-ab12#R3', source: 'msg-9', channel: 'メール', roomId: 'R3', amount: 50000 }),
    L({ key: 'MAIL-ab12#R4', source: 'msg-9', channel: 'メール', roomId: 'R4', amount: '' }),
    L({ key: 'MAIL-cd34#R2', source: 'msg-8', channel: '', roomId: 'R2', amount: 30000 })
  ];
  const s = month(rows, site()).sales;
  assert.equal(s.phone, 10000);
  assert.equal(s.unknownChannel, 2);
  const m = mail(month(rows, site()), { today: '2026-12-04' });
  assert.match(m.lines.join('\n'), /経路が分からない予約 2件（売上に入れていません）/);
});

test('料金の読み方: 「12,000円」・全角・数・0 は読む。空は「料金の入っていない電話など」、読めない言葉は「料金が数字で読めない電話など」', () => {
  const rows = [
    L({ amount: '12,000円' }), L({ amount: '１５，０００' }), L({ amount: 8000 }), L({ amount: 0 }),
    L({ amount: '' }), L({ amount: '　' }), L({ amount: null }),
    L({ amount: '未定' }), L({ amount: '1万2千円' })
  ];
  const s = month(rows, site({ sales: 0, roomNights: 0, bySite: [], byTou: [] })).sales;
  assert.equal(s.phone, 12000 + 15000 + 8000);
  assert.deepEqual([s.phoneCount, s.unpriced, s.unreadable], [9, 3, 2]);
  // 料金の分かる予約（0 も）だけで割る: 35000 ÷ 4室泊
  assert.equal(s.roomNights, 4);
  assert.equal(s.unitPrice, Math.round(35000 / 4));
  const text = mail(month(rows, site({ sales: 0, roomNights: 0, bySite: [], byTou: [] })), { today: '2026-12-04' }).lines.join('\n');
  assert.match(text, /料金の入っていない電話など 3件・料金が数字で読めない電話など 2件/);
  // 前の「予約時の金額」の合計も、文字の額を黙って0にしない
  assert.equal(month([L({ amount: '12,000' }), L({ amount: '3000' })], undefined).amount, 15000);
});

test('2部屋の予約（予約キーの「#」より前が同じ）は1つの予約。2行目の空は料金の入っていない予約にしない。しおⅠ・Ⅱは「しお」', () => {
  const rows = [
    L({ key: 'TEL-K1#R5', roomId: 'R5', roomName: 'しおⅠ', checkin: '2026-11-20', checkout: '2026-11-22', amount: 60000 }),
    L({ key: 'TEL-K1#R6', roomId: 'R6', roomName: 'しおⅡ', checkin: '2026-11-20', checkout: '2026-11-22', amount: '' }),
    // 2つ目の部屋に0を入れた予約（フォームは1部屋ずつ送る）
    L({ key: 'TEL-K2#R6', roomId: 'R6', roomName: 'しおⅡ', checkin: '2026-11-24', checkout: '2026-11-25', amount: 0 })
  ];
  const s = month(rows, site({ sales: 0, roomNights: 0, bySite: [], byTou: [] })).sales;
  assert.deepEqual([s.phoneCount, s.unpriced, s.phone, s.roomNights], [2, 0, 60000, 5]);
  assert.deepEqual(s.byTou.map((t) => t.name), TOUS);
  assert.equal(s.byTou.find((t) => t.name === 'しお').amount, 60000);
  assert.equal(s.unitPrice, 12000);
});

test('棟ごと: 予約サイトの分と電話などを足す。部屋の分からない行は「棟が分からない」。棟ごとと棟が分からないを足すと売上', () => {
  const rows = [
    L({ roomId: 'R2', roomName: '朝霧', amount: 40000 }),
    L({ roomId: 'R?', roomName: 'どこか', amount: 7000 }),
    L({ roomId: '', roomName: '蘭', amount: 9000 })  // 部屋番号が空でも「部屋」の欄の名前で分かる
  ];
  const s = month(rows, site({ unknownTou: { amount: 50000, count: 1 }, sales: 350000 })).sales;
  const by = Object.fromEntries(s.byTou.map((t) => [t.name, t.amount]));
  assert.deepEqual(by, { '暁': 200000, '朝霧': 40000, '若草': 100000, '雫': 0, 'しお': 0, '蘭': 9000, '桐': 0, 'ひなた': 0 });
  assert.deepEqual(s.unknownTou, { amount: 57000, count: 2 });
  assert.equal(s.byTou.reduce((n, t) => n + t.amount, 0) + s.unknownTou.amount, s.total);
  assert.equal(R.touText(s), '暁 200,000・朝霧 40,000・若草 100,000・雫 0・しお 0・蘭 9,000・桐 0・ひなた 0・棟が分からない 57,000');
  // 部屋の一覧に名前のない棟（名前を変えたときなど）は後ろに足す。部屋の数だけ渡す前の呼び方でも落ちない
  const t2 = plain(R.month(rows, 2026, 11, 9, [], '', site({ byTou: [{ name: '旧の棟', amount: 300000, count: 6 }] }))).sales;
  assert.deepEqual(t2.byTou.map((t) => [t.name, t.amount]), [['旧の棟', 300000]]);
  assert.equal(t2.unknownTou.amount, 56000);
});

test('予約サイトごと: 額の多い順。6つ以上なら4つと「ほか」', () => {
  const five = [['楽天トラベル', 5], ['一休', 4], ['じゃらん', 3], ['Booking.com', 2], ['Expedia', 1]].map(([name, a]) => ({ name, amount: a * 1000, count: 1 }));
  assert.equal(R.siteText({ bySite: five }), '楽天トラベル 5,000・一休 4,000・じゃらん 3,000・Booking.com 2,000・Expedia 1,000');
  const six = five.concat([{ name: '公式サイト', amount: 500, count: 1 }]);
  assert.equal(R.siteText({ bySite: six }), '楽天トラベル 5,000・一休 4,000・じゃらん 3,000・Booking.com 2,000・ほか 1,500');
  assert.equal(R.siteText({ bySite: [] }), '');
});

test('月の範囲は稼働率と同じ: 入れた月は入れた日から。入れる前の月は「入れる前」。電話などの注は入れた月から3か月あと（12月〜3月）まで', () => {
  const rows = [
    L({ checkin: '2026-12-16', checkout: '2026-12-17', amount: 5000 }),   // 入れる前の日
    L({ checkin: '2026-12-17', checkout: '2026-12-18', amount: 7000 })
  ];
  const dec = month(rows, site({ key: '2026-12', m: 12, startDay: '2026-12-17' }), '2026-12-17', 2026, 12).sales;
  assert.equal(dec.phone, 7000);
  assert.equal(dec.startDay, '2026-12-17');
  assert.equal(dec.phoneLow, true);
  assert.equal(R.startText(dec), '12月は17日からです。');
  const nov = month(rows, site(), '2026-12-17', 2026, 11).sales;
  assert.equal(nov.state, '入れる前');
  assert.equal(nov.total, 0);
  const low = [[2027, 1], [2027, 2], [2027, 3], [2027, 4]].map(([y, m]) => month([], site({ key: y + '-0' + m, y, m }), '2026-12-17', y, m).sales.phoneLow);
  assert.deepEqual(low, [true, true, true, false]);
  // 入れた日が分からなければ注は出さない
  assert.equal(month([], site(), '', 2026, 11).sales.phoneLow, false);
  // 予約サイトの分が「まだ」なら、売上は出せない
  assert.equal(month(rows, { key: '2026-12', state: 'まだ' }, '2026-12-17', 2026, 12).sales.state, 'まだ');
});

test('予約サイトの分を月ごとの結果から選ぶ（{月: 結果} でも並びでも）。ない月は「まだ」', () => {
  const nov = site();
  assert.equal(R.siteOf({ '2026-11': nov }, 2026, 11).sales, 300000);
  assert.equal(R.siteOf([site({ key: '2026-10', m: 10 }), nov], 2026, 11).sales, 300000);
  assert.deepEqual(plain(R.siteOf({}, 2026, 9)), { key: '2026-09', state: 'まだ' });
  assert.deepEqual(plain(R.siteOf([], 2027, 1)), { key: '2027-01', state: 'まだ' });
});

// ---- 毎朝のメールの売上の段 ----

/** 例と同じ数になる予約サイトの分と台帳（数は架空） */
function exampleMonth() {
  const s = site({
    sales: 1000000, roomNights: 34,
    bySite: [['楽天トラベル', 520000], ['一休', 260000], ['じゃらん', 90000], ['Booking.com', 80000], ['Expedia', 30000], ['公式サイト', 20000]]
      .map(([name, amount]) => ({ name, amount, count: 1 })),
    byTou: [['暁', 180000], ['朝霧', 90000], ['若草', 200000], ['雫', 160000], ['しお', 240000], ['蘭', 0], ['桐', 70000], ['ひなた', 0]]
      .map(([name, amount]) => ({ name, amount, count: amount ? 1 : 0 })),
    unknownTou: { amount: 60000, count: 2 }
  });
  const rows = [
    L({ roomId: 'R2', roomName: '朝霧', checkin: '2026-11-05', checkout: '2026-11-07', amount: 60000 }),
    L({ roomId: 'R9', roomName: 'ひなた', checkin: '2026-11-08', checkout: '2026-11-09', amount: 24000 }),
    L({ roomId: 'R7', roomName: '蘭', checkin: '2026-11-14', checkout: '2026-11-17', amount: '150,000' }),
    L({ roomId: 'R3', roomName: '若草', amount: '' }), L({ roomId: 'R4', roomName: '雫', amount: '' }),
    L({ key: 'MAIL-ef56#R8', source: 'msg-7', channel: 'メール', roomId: 'R8', roomName: '桐', amount: 33000 })
  ];
  // 9月に入れた形（11月は入れた月から3か月以内なので、電話などの注が出る）
  return month(rows, s, '2026-09-01');
}

test('メールの売上の段の言葉は決めた形（1行目・単価・棟ごとの売上・予約サイトごと・もとにした予約者一覧・注）', () => {
  const m = mail(exampleMonth(), { today: '2026-12-04', expected: 4 });
  assert.equal(m.lines.join('\n'), [
    '11月の売上（チェックインの月）: 1,234,000円（予約サイト 1,000,000円・電話など 234,000円）',
    '  1室1泊の単価: 30,850円',
    '  棟ごとの売上: 暁 180,000・朝霧 150,000・若草 200,000・雫 160,000・しお 240,000・蘭 150,000・桐 70,000・ひなた 24,000・棟が分からない 60,000',
    '  予約サイトごと: 楽天トラベル 520,000・一休 260,000・じゃらん 90,000・Booking.com 80,000・ほか 50,000',
    '  もとにした予約者一覧 4本（いつもは4本）・料金の入っていない電話など 2件・経路が分からない予約 1件（売上に入れていません）',
    '  入れる前に受けた電話などの予約は入っていません。'
  ].join('\n'));
  // 見出しは「棟ごとの売上:」。流し方の読み取り（仮想試験運用/tools/run_sim.js の「  棟ごと: 」）と混ざらない
  assert.doesNotMatch(m.lines.join('\n'), /\n {2}棟ごと: /);
  assert.equal(m.next.month, '2026-11');
  assert.match(m.next.sent, /^[0-9a-f]{8}$/);
  assert.deepEqual([m.next.firstSeen, m.next.sentOn, m.next.before], ['2026-12-04', '2026-12-04', '']);
});

test('毎月1日は「予約者一覧（4本）をフォルダに入れると、次の朝のメールに出ます」。先月が入れる前の月なら出さない', () => {
  const mo = month([], { key: '2026-11', state: 'まだ' });
  assert.deepEqual(mail(mo, { today: '2026-12-01', expected: 4 }).lines, ['11月の売上: 予約者一覧（4本）をフォルダに入れると、次の朝のメールに出ます。']);
  assert.deepEqual(mail(mo, { today: '2026-12-01' }).lines, ['11月の売上: 予約者一覧をフォルダに入れると、次の朝のメールに出ます。']);
  const before = month([], { key: '2026-11', state: 'まだ' }, '2026-12-17');
  assert.deepEqual(mail(before, { today: '2026-12-01', expected: 4 }).lines, []);
  // 入れた月（12/17〜）の次の1日
  const dec = month([], { key: '2026-12', state: 'まだ' }, '2026-12-17', 2026, 12);
  assert.deepEqual(mail(dec, { today: '2027-01-01', expected: 4 }).lines, ['12月の売上: 予約者一覧（4本）をフォルダに入れると、次の朝のメールに出ます。']);
});

test('2日〜10日でそろっていないときは「まだ見つかりません（4本のうち1本）」。11日からは出さない。月末より前の一覧の知らせも出す', () => {
  const none = month([], { key: '2026-11', state: 'まだ' });
  assert.deepEqual(mail(none, { today: '2026-12-02', expected: 4 }).lines, ['11月の売上: 先月の予約者一覧がまだ見つかりません。']);
  const one = month([], site({ files: 1, short: true }));
  assert.deepEqual(mail(one, { today: '2026-12-05', expected: 4 }).lines, ['11月の売上: 先月の予約者一覧がまだ見つかりません（4本のうち1本）。']);
  assert.deepEqual(mail(one, { today: '2026-12-10', expected: 4, month: '2026-11', firstSeen: '2026-12-08' }).lines, ['11月の売上: 先月の予約者一覧がまだ見つかりません（4本のうち1本）。']);
  assert.deepEqual(mail(none, { today: '2026-12-11', expected: 4 }).lines, []);
  const early = month([], { key: '2026-11', state: 'まだ', earlyFiles: 1 });
  assert.deepEqual(mail(early, { today: '2026-12-03', expected: 4 }).lines,
    ['11月の売上: 先月の予約者一覧がまだ見つかりません。1本は月末より前に出した一覧なので使っていません。']);
});

test('そろった次の朝に1回だけ出す。中身が同じなら次の朝は出さない。料金を直した・一覧を足したら、そのたびに「（数が変わりました）」', () => {
  const rows = [L({ amount: 10000 })];
  const d3 = mail(month(rows, site()), { today: '2026-12-03', expected: 4 });
  assert.match(d3.lines[0], /^11月の売上（チェックインの月）: 310,000円（予約サイト 300,000円・電話など 10,000円）$/);
  const d4 = mail(month(rows, site()), Object.assign({ today: '2026-12-04', expected: 4 }, d3.next));
  assert.deepEqual(d4.lines, []);
  assert.equal(d4.next.sent, d3.next.sent);
  // 電話の料金を直した
  rows[0].amount = 12000;
  const d5 = mail(month(rows, site()), Object.assign({ today: '2026-12-05', expected: 4 }, d4.next));
  assert.match(d5.lines[0], /^11月の売上（数が変わりました）: 312,000円（予約サイト 300,000円・電話など 12,000円）$/);
  assert.notEqual(d5.next.sent, d3.next.sent);
  // 一覧をもう1本足した（本数だけ変わっても出す）
  const d20 = mail(month(rows, site({ files: 5 })), Object.assign({ today: '2026-12-20', expected: 4 }, d5.next));
  assert.match(d20.lines[0], /^11月の売上（数が変わりました）: /);
  assert.match(d20.lines.join('\n'), /もとにした予約者一覧 5本（いつもは4本）/);
  // 次の月に入っても、先月の分が変わったら出す（11日を過ぎていても）
  assert.deepEqual(mail(month(rows, site({ files: 5 })), Object.assign({ today: '2026-12-28', expected: 4 }, d20.next)).lines, []);
});

test('最初の1本を読んでから3日たってもそろわなければ、1行目の終わりに「（4本のうち3本の分です）」を付けて出す。あとでそろえば「（数が変わりました）」', () => {
  const three = () => month([], site({ files: 3, short: true }));
  let st = { today: '2026-12-03', expected: 4 };
  let m = mail(three(), st);
  assert.deepEqual(m.lines, ['11月の売上: 先月の予約者一覧がまだ見つかりません（4本のうち3本）。']);
  assert.equal(m.next.firstSeen, '2026-12-03');
  for (const day of ['2026-12-04', '2026-12-05']) {
    m = mail(three(), Object.assign({}, m.next, { today: day, expected: 4 }));
    assert.match(m.lines[0], /まだ見つかりません（4本のうち3本）/, day);
  }
  m = mail(three(), Object.assign({}, m.next, { today: '2026-12-06', expected: 4 }));
  assert.equal(m.lines[0], '11月の売上（チェックインの月）: 300,000円（予約サイト 300,000円・電話など 0円）（4本のうち3本の分です）');
  assert.match(m.lines.join('\n'), /もとにした予約者一覧 3本（いつもは4本）/);
  m = mail(three(), Object.assign({}, m.next, { today: '2026-12-07', expected: 4 }));
  assert.deepEqual(m.lines, []);
  m = mail(month([], site({ files: 4, sales: 380000 })), Object.assign({}, m.next, { today: '2026-12-08', expected: 4 }));
  assert.equal(m.lines[0], '11月の売上（数が変わりました）: 380,000円（予約サイト 380,000円・電話など 0円）');
  // 一覧を全部消したら、最初に読んだ日も消える（入れ直したらまた3日待つ）
  const gone = mail(month([], { key: '2026-11', state: 'まだ' }), { today: '2026-12-09', expected: 4, month: '2026-11', firstSeen: '2026-12-03' });
  assert.equal(gone.next.firstSeen, '');
});

test('同じ日に作り直したとき（メニューから送り直す）は、その日の1通目と同じ段を出す。別の月の印は使わない', () => {
  const rows = [L({ amount: 10000 })];
  const first = mail(month(rows, site()), { today: '2026-12-03', expected: 4 });
  const again = mail(month(rows, site()), Object.assign({}, first.next, { today: '2026-12-03', expected: 4 }));
  assert.deepEqual(again.lines, first.lines);
  assert.deepEqual(again.next, first.next);
  // 「数が変わりました」の朝の作り直しも同じ
  rows[0].amount = 11000;
  const changed = mail(month(rows, site()), Object.assign({}, first.next, { today: '2026-12-04', expected: 4 }));
  const changed2 = mail(month(rows, site()), Object.assign({}, changed.next, { today: '2026-12-04', expected: 4 }));
  assert.match(changed.lines[0], /（数が変わりました）/);
  assert.deepEqual(changed2.lines, changed.lines);
  // 10月の印のまま11月の分を見たら、初めから（チェックインの月）
  const other = mail(month(rows, site()), { today: '2026-12-05', expected: 4, month: '2026-10', sent: changed.next.sent, firstSeen: '2026-11-03' });
  assert.match(other.lines[0], /^11月の売上（チェックインの月）: /);
  assert.equal(other.next.firstSeen, '2026-12-05');
});

test('本数の設定がないときは、1本でもあれば出す（「いつもは」を書かない）。設定は状態の値を先に使う', () => {
  const m = mail(month([], site({ files: 1, expected: 0 })), { today: '2026-12-04' });
  assert.match(m.lines[0], /^11月の売上（チェックインの月）: 300,000円/);
  assert.match(m.lines.join('\n'), /もとにした予約者一覧 1本(?!（)/);
  const two = mail(month([], site({ files: 2, expected: 4 })), { today: '2026-12-04', expected: 2 });
  assert.match(two.lines.join('\n'), /もとにした予約者一覧 2本（いつもは2本）/);
});

test('予約者一覧の知らせは毎朝出す（売上の段がない朝も。先月が入れる前の月でも）。空の知らせは出さない', () => {
  const notes = ['予約者一覧のフォルダが共有されています。お名前が入るので共有を外してください', '', null];
  const rows = [L()];
  const sent = mail(month(rows, site()), { today: '2026-12-03', expected: 4 });
  const quiet = mail(month(rows, site()), Object.assign({}, sent.next, { today: '2026-12-15', expected: 4, notes }));
  assert.deepEqual(quiet.lines, [notes[0]]);
  const before = mail(month([], site(), '2026-12-17'), { today: '2026-12-20', notes });
  assert.deepEqual(before.lines, [notes[0]]);
});

test('NaN・undefined・null が文に出ない（数の欠けた予約サイトの分・空の台帳・単価が割れない月）', () => {
  const holes = { key: '2026-11', state: 'ok', files: 1 };
  const m = mail(month([], holes), { today: '2026-12-04' });
  const text = m.lines.join('\n');
  assert.match(text, /^11月の売上（チェックインの月）: 0円（予約サイト 0円・電話など 0円）/);
  assert.doesNotMatch(text, /NaN|undefined|null|1室1泊の単価/);
  const rep = morning({ today: '2026-12-04', sales: { '2026-11': holes }, salesNotes: [undefined] });
  assert.doesNotMatch(rep.text, /NaN|undefined|null/);
});

// ---- 毎朝の一覧への出し方 ----

test('売上の段はメールの本文にだけ出す（集計のすぐ下・「すること」の上）。紙・「今日の一覧」シート・集計の並びには出さない', () => {
  const rows = [L({ amount: 10000 })];
  // 1日（月のまとめがある朝）。12月の予約者一覧はまだない
  const d1 = morning({ today: '2027-01-01', rows, sales: {}, salesExpected: 4 });
  const t1 = d1.text.split('\n');
  const i1 = t1.indexOf('12月の売上: 予約者一覧（4本）をフォルダに入れると、次の朝のメールに出ます。');
  assert.ok(i1 > 0, d1.text);
  assert.ok(i1 > t1.findIndex((l) => /^12月のまとめ: /.test(l)), '月のまとめより下');
  assert.equal(t1[i1 - 1], '');
  assert.ok(t1.indexOf('すること') > 0 && i1 < t1.indexOf('すること'), '「すること」より上');
  assert.deepEqual(d1.sales, ['12月の売上: 予約者一覧（4本）をフォルダに入れると、次の朝のメールに出ます。']);
  // そろった朝（12/12。11月の分）
  const d12 = morning({ today: '2026-12-12', rows, sales: { '2026-11': site() }, salesExpected: 4, salesState: {} });
  assert.match(d12.text, /\n\n11月の売上（チェックインの月）: 310,000円（予約サイト 300,000円・電話など 10,000円）\n {2}1室1泊の単価: 28,182円\n[\s\S]*\n\nすること\n/);
  assert.equal(d12.salesNext.month, '2026-11');
  for (const rep of [d1, d12]) {
    const cells = JSON.stringify(rep.sheet) + JSON.stringify(rep.extra);
    assert.doesNotMatch(cells, /売上|予約者一覧|棟ごとの売上/);
    for (const layout of ctx.YPrint.LAYOUTS) {
      assert.doesNotMatch(ctx.YPrint.today(rep, { layout, innName: '見本の宿' }), /売上|予約者一覧/, layout);
    }
  }
  // 「すること」「見るだけでよいこと」の数にも入れない
  assert.equal(d12.checks.length, 0);
  assert.equal(d12.todo.length + d12.info.length, 0);
  assert.match(d12.subject, /^【今日の予約】12\/12\(土\) チェックイン0組・チェックアウト0組$/);
});

test('「予約時の金額の合計（参考）」は、毎月1日のメール・紙・「今日の一覧」シートのどれにも出ない', () => {
  const rows = [L({ checkin: '2026-12-20', checkout: '2026-12-21', amount: 30000 })];
  for (const o of [{}, { sales: {} }]) {
    const rep = morning(Object.assign({ today: '2027-01-01', rows }, o));
    assert.match(rep.text, /12月のまとめ: /);
    assert.match(rep.text, / {2}経路別: 電話 1/);
    const all = rep.text + JSON.stringify(rep.sheet) + JSON.stringify(rep.extra) + ctx.YPrint.LAYOUTS.map((layout) => ctx.YPrint.today(rep, { layout })).join('');
    assert.doesNotMatch(all, /予約時の金額|（参考）/);
  }
});

test('宿研の予約者一覧から通しで: CSV を読んだ月の結果（YSales.monthOf）と台帳の電話などを、毎朝のメールに出す', () => {
  const S = ctx.YSales;
  const reader = S.readerOf(ROOMS);
  const head = ['予約番号', '宿泊者氏名', '状態', 'チェックイン日', 'サイト', '泊数', '客室', '宿泊支払額', '部屋タイプ', '予約日'];
  const csv = (rows) => [head].concat(rows).map((r) => r.join(',')).join('\r\n') + '\r\n';
  const f1 = S.readFile(csv([
    ['T-90001', '試験 一郎', '予約', '2026/11/05', '楽天トラベル', '1泊', '1室', '30000', '【暁】一棟貸し', '2026/10/01 10:00'],
    ['T-90002', '試験 二郎', '予約', '2026/11/06', '一休', '2泊', '1室', '50000', '【しお】一棟', '2026/10/02 10:00'],
    ['T-90003', '試験 三郎', 'キャンセル', '2026/11/07', 'じゃらん', '1泊', '1室', '20000', '【蘭】', '2026/10/03 10:00']
  ]), { id: 'a', name: '予約者一覧_20261201.csv', created: '2026-12-03 09:00', updated: '2026-12-03 09:00' }, reader);
  const f2 = S.readFile(csv([
    ['T-90004', '試験 四郎', '予約', '2026/11/08', 'じゃらん', '1泊', '1室', '"25,000"', '【若草】', '2026/10/04 10:00']
  ]), { id: 'b', name: '予約者一覧_20261202.csv', created: '2026-12-03 09:10', updated: '2026-12-03 09:10' }, reader);
  const sites = { '2026-11': plain(S.monthOf([f1, f2], 2026, 11, { reader, expected: 2, today: '2026-12-04' })) };
  const rows = [L({ roomId: 'R2', roomName: '朝霧', amount: '15,000円' })];
  const rep = morning({ today: '2026-12-04', rows, sales: sites, salesExpected: 2 });
  assert.deepEqual(rep.sales, [
    '11月の売上（チェックインの月）: 120,000円（予約サイト 105,000円・電話など 15,000円）',
    '  1室1泊の単価: 24,000円',
    '  棟ごとの売上: 暁 30,000・朝霧 15,000・若草 25,000・雫 0・しお 50,000・蘭 0・桐 0・ひなた 0',
    '  予約サイトごと: 一休 50,000・楽天トラベル 30,000・じゃらん 25,000',
    '  もとにした予約者一覧 2本（いつもは2本）'
  ]);
  // お名前・予約番号は出さない
  assert.doesNotMatch(rep.text, /試験 [一二三四]郎|T-9000/);
});

// ---- 12/9 の見直しの指摘 ----

const GARBAGE = /NaN|undefined|\bnull\b|\[object/;

test('保存した月の数の形が崩れていても、毎朝のメールは止まらない。崩れた所だけ空にして出す（null の項目・並びでない値・名前のない項目）', () => {
  const rows = [L({ amount: 10000 })];
  const broken = [
    site({ bySite: [null, { name: '楽天トラベル', amount: 200000, count: 4 }, 'x', 5] }),
    site({ byTou: [null, { name: '暁', amount: 200000, count: 4 }, { amount: 100000, count: 2 }] }),
    site({ fileDays: [null, 'x', { issued: null }] }),
    site({ byTou: '暁 200000' }),
    site({ bySite: 'abc', unknownTou: 'abc', fileDays: {} }),
    site({ unknownTou: null, byTou: null, bySite: null, fileDays: null }),
    site({ bySite: [{ name: undefined, amount: 'x', count: null }, { name: { a: 1 }, amount: 100000, count: 2 }] }),
    site({ expected: null, sales: '30万', roomNights: {} })
  ];
  for (const s of broken) {
    const rep = morning({ today: '2026-12-12', rows, sales: { '2026-11': s }, salesExpected: 4, salesState: {} });
    assert.match(rep.text, /\n11月の売上（チェックインの月）: /, JSON.stringify(s));
    assert.doesNotMatch(rep.text, GARBAGE, JSON.stringify(s));
    assert.match(rep.text, /\nすること\n/);
  }
  // 本数が読めなければ0本（11日からは何も出さない）
  const noFiles = morning({ today: '2026-12-12', rows, sales: { '2026-11': site({ files: 'x' }) }, salesExpected: 4 });
  assert.deepEqual(noFiles.sales, []);
  // 名前のない棟の額は「棟が分からない」に入れる（棟ごとと棟が分からないを足すと売上のまま）
  const s2 = month(rows, site({ byTou: [null, { name: '暁', amount: 200000, count: 4 }, { amount: 100000, count: 2 }] })).sales;
  assert.equal(s2.total, 310000);
  assert.deepEqual(s2.unknownTou, { amount: 100000, count: 2 });
  assert.equal(s2.byTou.reduce((n, t) => n + t.amount, 0) + s2.unknownTou.amount, s2.total);
  // 名前のないサイトは「サイト名なし」
  const s3 = month(rows, site({ bySite: [{ amount: 300000, count: 6 }] })).sales;
  assert.deepEqual(s3.bySite, [{ name: 'サイト名なし', amount: 300000, count: 6 }]);
  // 知らない状態は「まだ」（11日からは何も出さない・2日〜10日は「まだ見つかりません」）
  assert.equal(month(rows, site({ state: 'よめた' })).sales.state, 'まだ');
  assert.deepEqual(morning({ today: '2026-12-12', rows, sales: { '2026-11': site({ state: 'よめた' }) }, salesExpected: 4 }).sales, []);
});

test('月の数そのものが崩れていれば（文字・並び・null）「まだ」。並びの中の null や文字は飛ばす', () => {
  const still = { key: '2026-11', state: 'まだ' };
  assert.deepEqual(plain(R.siteOf({ '2026-11': 'abc' }, 2026, 11)), still);
  assert.deepEqual(plain(R.siteOf({ '2026-11': [site()] }, 2026, 11)), still);
  assert.deepEqual(plain(R.siteOf({ '2026-11': null }, 2026, 11)), still);
  assert.deepEqual(plain(R.siteOf('abc', 2026, 11)), still);
  assert.deepEqual(plain(R.siteOf(12, 2026, 11)), still);
  assert.equal(R.siteOf([null, 'x', 3, [], site()], 2026, 11).sales, 300000);
  // 毎朝のメール: 2日〜10日は「まだ見つかりません」。止まらない
  const rep = morning({ today: '2026-12-05', sales: 'abc', salesExpected: 4 });
  assert.deepEqual(rep.sales, ['11月の売上: 先月の予約者一覧がまだ見つかりません。']);
});

test('売上の計算の途中で止まっても、毎朝のメールは売上の段なしで出す。知らせは出す。印（salesNext）は null で書かない', () => {
  const notes = ['予約者一覧のフォルダが共有されています。お名前が入るので共有を外してください'];
  // 読むと止まる値（プロパティの値がどう崩れても止まらないことを、いちばん悪い形で確かめる）
  const boom = { key: '2026-11', get state() { throw new Error('こわれた値'); } };
  assert.equal(month([L()], boom).sales, null);
  const rep = morning({ today: '2026-12-12', rows: [L()], sales: { '2026-11': boom }, salesExpected: 4, salesNotes: notes });
  assert.deepEqual(rep.sales, notes);
  assert.equal(rep.salesNext, null);
  assert.doesNotMatch(rep.text, /11月の売上|こわれた値/);
  assert.match(rep.text, /\nすること\n- ありません\n/);
  // 1日（月のまとめのある朝）も、まとめは出して売上の段だけ出さない
  const d1 = morning({ today: '2026-12-01', rows: [L()], sales: { '2026-11': boom }, salesExpected: 4 });
  assert.match(d1.text, /\n11月のまとめ: /);
  assert.doesNotMatch(d1.text, /11月の売上/);
  assert.deepEqual([d1.sales, d1.salesNext], [[], null]);
  // 前の印の読み取りで止まったときも同じ
  const badState = { get month() { throw new Error('こわれた印'); } };
  const rep2 = morning({ today: '2026-12-12', rows: [L()], sales: { '2026-11': site() }, salesExpected: 4, salesState: badState, salesNotes: notes });
  assert.deepEqual([rep2.sales, rep2.salesNext], [notes, null]);
  // 前の印の「最初の1本を読んだ日」が日付でなければ、今日を最初の日にする
  const m = mail(month([L()], site({ files: 1, short: true })), { today: '2026-12-05', expected: 4, month: '2026-11', firstSeen: 'abc' });
  assert.equal(m.next.firstSeen, '2026-12-05');
  assert.doesNotMatch(m.lines.join('\n'), GARBAGE);
});

test('予約者一覧の知らせは文字の物だけ出す（null・undefined・0・オブジェクト・並び・空白は出さない）。メールと画面で同じ', () => {
  const notes = [null, undefined, 0, {}, '  ', ' 読めない一覧があります: 予約者一覧_20261201.csv（見出しが見つかりません） ', ['x'], true, 12];
  const want = ['読めない一覧があります: 予約者一覧_20261201.csv（見出しが見つかりません）'];
  assert.deepEqual(plain(R.noteLines(notes)), want);
  assert.deepEqual(plain(R.noteLines('abc')), []);
  assert.deepEqual(plain(R.noteLines(null)), []);
  assert.deepEqual(plain(R.noteLines({ 0: 'x', length: 1 })), []);
  assert.deepEqual(mail(month([], site(), '2026-12-17'), { today: '2026-12-20', notes }).lines, want);
  const rep = morning({ today: '2026-12-02', sales: {}, salesNotes: notes });
  assert.deepEqual(rep.sales, ['11月の売上: 先月の予約者一覧がまだ見つかりません。'].concat(want));
  assert.doesNotMatch(rep.text, /\n {0,2}0\n|\[object|\btrue\b|\n12\n/);
});
