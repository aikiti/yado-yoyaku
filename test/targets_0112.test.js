/**
 * 月のまとめの月ごとの目標のテスト。ネットにはつながない。
 * - 設定の2行（月ごとの売上の目標・月ごとの稼働率の目標）の読み方（YDash.parseTargets）
 * - 月のまとめの目標の枠（今月は稼働率→売上・先月は売上→稼働率。入れた月は比べない。入れる前の月は出さない）
 * - 画面の HTML（縦の線が目標・目標がなければ出ない・エスケープ）
 * - 画面の指紋（目標だけ変えても作り直す）
 * - 設定のシートの版9（版8から上げると2行が足される。見出しの見比べと保護は止まらない）
 * - 12/12 の見直し（稼働率の目標を小数1桁に丸める・低めに出る月と本数の少ない月の文・目標のセルを書式なしテキストに・時刻に変わったセル）
 * 数とお名前はすべて架空。
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadGas, plain } = require('./load_gas.js');
const { makeServices, installClock } = require('./fakes.js');
const { simulate, jst } = require('./sim.js');

const ctx = loadGas({});
const ROOMS = ctx.YSheets.ROOM_DEFAULTS.map((r) => ({ id: r[0], name: r[1], aliases: r[2], capacity: r[3] }));
const T = (s, o) => ctx.YDash.parseTargets(s, o);
const SALES_KEY = '月ごとの売上の目標（円）';
const OCC_KEY = '月ごとの稼働率の目標（%）';

/** 1月〜12月の目標なしの形に、渡した月だけ重ねる */
function byMonth(over) {
  const o = {};
  for (let m = 1; m <= 12; m++) o[m] = { sales: null, occ: null };
  Object.keys(over || {}).forEach((k) => Object.assign(o[k], over[k]));
  return o;
}

// ---- 架空の台帳（9部屋）。4月は 156室泊（57.8%）、5月は 134室泊（48%） ----
let seq = 0;
function stay(roomId, checkin, nights) {
  seq += 1;
  const name = ROOMS.find((r) => r.id === roomId).name;
  return {
    key: 'T-' + seq + '#' + roomId, status: '確定', roomId, roomName: name, guest: '架空 ' + seq, channel: 'じゃらん', source: 'm-' + seq,
    checkin, checkout: ctx.YDates.addDays(checkin, nights), nights, adults: 2, children: 0, breakfast: 'あり', amount: ''
  };
}
const APR = ['R1', 'R2', 'R3', 'R4', 'R5'].map((id) => stay(id, '2027-04-01', 30)).concat([stay('R6', '2027-04-01', 6)]);
const MAY = ['R1', 'R2', 'R3', 'R4'].map((id) => stay(id, '2027-05-01', 31)).concat([stay('R5', '2027-05-01', 10)]);

/** 予約サイトの分（YSales.monthOf の返す形。数は架空） */
function site(key, sales) {
  const [y, m] = key.split('-').map(Number);
  return {
    key, y, m, state: 'ok', startDay: '', sales, roomNights: 100, bookings: 40,
    bySite: [{ name: '楽天トラベル', amount: sales, count: 40 }], byTou: [], unknownTou: { amount: 0, count: 0 },
    unknownStatus: 0, directRows: 0, files: 4, expected: 4, short: false, fileDays: [], earlyFiles: 0, badRows: 0, noTimeRows: 0
  };
}

/** 2027-05-10 の朝の画面のまとめ（入れた日は 12/17。4月の売上は 5,712,500円） */
function snap(o) {
  return plain(ctx.YDash.snapshot(Object.assign({
    today: '2027-05-10', builtAt: '2027-05-10 07:00:00', innName: '見本の宿', rooms: ROOMS, reviews: [], ledgerProblems: [], pendingRetries: 0,
    links: {}, days: 30, rows: APR.concat(MAY), yado: { stop: [], reopen: [] }, holidays: [], since: '2026-12-17',
    sales: { '2027-04': site('2027-04', 5712500) }, salesNotes: [],
    targets: T('4月=6000000\n5月=5600000', '4月=60\n5月=55')
  }, o || {})));
}
const html = (s) => ctx.YDashHtml.render(s, { aiStatus: 'OK' });
/** 月のカード（次のカードの手前まで） */
function card(h, label) {
  const start = h.indexOf('<div class="card"><h3>' + label);
  assert.ok(start >= 0, label + ' のカードがない');
  const rest = h.slice(start);
  const end = rest.indexOf('<div class="card', 1);
  return end >= 0 ? rest.slice(0, end) : rest;
}

// ---- 読み方 ----

test('parseTargets: 売上は「6,000,000」「６，０００，０００」「600万」「600万円」「6000000円」、月は「4月」「4」「４月」「04月」、区切りは「=」「＝」「:」「：」', () => {
  const r = plain(T('1月=6000000\n2月=6,000,000\n３月＝６，０００，０００\n04月:600万\n5：600万円\n6月=6000000円\n7月= 1 \n8月=1000000000\n9月=12.5万\n10月=¥6,000,000\n11 月 ＝ ６００ 万 円', ''));
  assert.deepEqual(r.bad, []);
  assert.deepEqual(r.byMonth, byMonth({
    1: { sales: 6000000 }, 2: { sales: 6000000 }, 3: { sales: 6000000 }, 4: { sales: 6000000 }, 5: { sales: 6000000 }, 6: { sales: 6000000 },
    7: { sales: 1 }, 8: { sales: 1000000000 }, 9: { sales: 125000 }, 10: { sales: 6000000 }, 11: { sales: 6000000 }
  }));
});

test('parseTargets: 稼働率は「60」「60%」「６０％」「55.5」。0 より大きく 100 以下。改行が \\r\\n でも読める', () => {
  const r = plain(T('', '1月=60\r\n2月=60%\r\n３月＝６０％\r4:55.5\n5月：100\n6月=0.5\n7月=60.0'));
  assert.deepEqual(r.bad, []);
  assert.deepEqual(r.byMonth, byMonth({ 1: { occ: 60 }, 2: { occ: 60 }, 3: { occ: 60 }, 4: { occ: 55.5 }, 5: { occ: 100 }, 6: { occ: 0.5 }, 7: { occ: 60 } }));
});

test('parseTargets: 空の行と「4月=」だけの行は目標なしで、読めない行にもしない（初めの値の 1月=〜12月= も）', () => {
  [['', ''], ['1月=\n2月=\n\n  \n　', '4月='], [ctx.YSheets.TARGET_DEFAULT, ctx.YSheets.TARGET_DEFAULT]].forEach(([s, o]) => {
    assert.deepEqual(plain(T(s, o)), { byMonth: byMonth(), bad: [] }, JSON.stringify([s, o]));
  });
  assert.equal(ctx.YSheets.TARGET_DEFAULT.split('\n').length, 12);
});

test('parseTargets: 範囲の外・整数でない売上・読めない月や値は、その月の目標を出さずに「売上の目標の「4月=六百万」」の形で返す', () => {
  const r = plain(T('4月=0\n5月=1000000001\n6月=-5\n7月=600.5\n8月=12.34567万\n9月=六百万\n13月=500万\n0月=500万\n六百万\n10月 600万\n10月=600万', '4月=0\n5月=100.1\n6月=150\n7月=六十\n四月=60\n8月=60'));
  assert.deepEqual(r.bad, [
    '売上の目標の「4月=0」', '売上の目標の「5月=1000000001」', '売上の目標の「6月=-5」', '売上の目標の「7月=600.5」', '売上の目標の「8月=12.34567万」',
    '売上の目標の「9月=六百万」', '売上の目標の「13月=500万」', '売上の目標の「0月=500万」', '売上の目標の「六百万」', '売上の目標の「10月 600万」',
    '稼働率の目標の「4月=0」', '稼働率の目標の「5月=100.1」', '稼働率の目標の「6月=150」', '稼働率の目標の「7月=六十」', '稼働率の目標の「四月=60」'
  ]);
  // 読めた行だけ使う（区切りのない「10月 600万」は月が読めないので、10月は下の行の 600万）
  assert.deepEqual(r.byMonth, byMonth({ 10: { sales: 6000000 }, 8: { occ: 60 } }));
});

test('parseTargets: 同じ月が2回なら、どちらも使わない。読めない値の行がある月も使わない。値の空の行は数えない', () => {
  const r = plain(T('4月=600万\n5月=500万\n４月＝6000000\n6月=\n6月=300万\n7月=六百万\n7月=700万', '5月=50\n5月=50'));
  assert.deepEqual(r.byMonth, byMonth({ 5: { sales: 5000000 }, 6: { sales: 3000000 } }));
  assert.deepEqual(r.bad, [
    '売上の目標の「4月=600万」（同じ月が2つ）', '売上の目標の「４月＝6000000」（同じ月が2つ）', '売上の目標の「7月=六百万」', '売上の目標の「7月=700万」（同じ月が2つ）',
    '稼働率の目標の「5月=50」（同じ月が2つ）', '稼働率の目標の「5月=50」（同じ月が2つ）'
  ]);
});

test('parseTargets: セルが数・null・undefined・日付でも止まらない。長い行は20字までにして返す', () => {
  assert.deepEqual(plain(T(6000000, 60)), { byMonth: byMonth(), bad: ['売上の目標の「6000000」', '稼働率の目標の「60」'] });
  assert.deepEqual(plain(T(null, undefined)), { byMonth: byMonth(), bad: [] });
  assert.deepEqual(plain(T()), { byMonth: byMonth(), bad: [] });
  const d = plain(T(new Date(Date.UTC(2027, 3, 1)), true));
  assert.equal(d.bad.length, 2);
  assert.deepEqual(d.byMonth, byMonth());
  const long = '4月=' + 'あ'.repeat(40);
  assert.deepEqual(plain(T(long, '')).bad, ['売上の目標の「' + long.slice(0, 20) + '…」']);
});

// ---- 月のまとめの目標（手本: 経営のダッシュボード/案_ダミー.png の「足す① 目標」） ----

test('今月（5月）: 稼働率→売上の順。稼働率は「いま入っている予約で。目標まで あと 7.0ポイント（あと 20室泊）」、売上はまだの月なので目標の額だけ', () => {
  const s = snap();
  assert.deepEqual([s.version, s.months[0].label, s.months[0].occupancy, s.months[0].roomNights], [8, '2027年5月', 48, 134]);
  assert.deepEqual(s.months[0].target, {
    note: '',
    rows: [
      { kind: 'occ', label: '稼働率', value: '48%', goal: '目標 55%', text: 'いま入っている予約で。目標まで あと 7.0ポイント（あと 20室泊）', wait: '', fill: 48, mark: 55 },
      { kind: 'sales', label: '売上', value: '', goal: '目標 5,600,000円', text: '', wait: 'まだ（6月のはじめに予約者一覧を入れたら出ます）', fill: 0, mark: 0 }
    ],
    warn: '', low: '',
    hint: '縦の線が目標です'
  });
  assert.equal(s.months[0].targetBad, '');
});

test('先月（4月）: 売上→稼働率の順。「目標まで あと 287,500円（目標の95%）」「目標まで あと 2.2ポイント」。売上の棒は 目標と売上の大きい方÷0.9 が右端', () => {
  const s = snap();
  assert.deepEqual([s.months[1].label, s.months[1].occupancy, s.months[1].sales.total], ['2027年4月', 57.8, '5,712,500円']);
  assert.deepEqual(s.months[1].target, {
    note: '',
    rows: [
      { kind: 'sales', label: '売上', value: '5,712,500円', goal: '目標 6,000,000円', text: '目標まで あと 287,500円（目標の95%）', wait: '', fill: 85.7, mark: 90 },
      { kind: 'occ', label: '稼働率', value: '57.8%', goal: '目標 60%', text: '目標まで あと 2.2ポイント', wait: '', fill: 57.8, mark: 60 }
    ],
    warn: '', low: '',
    hint: '縦の線が目標です。目標は設定のシートに月ごとに入れます'
  });
  assert.equal(s.months[1].targetBad, '');
});

test('先月の稼働率: ちょうどなら「目標に届きました」、こえたら「目標を 3.0ポイント こえました」', () => {
  const row = (occ) => snap({ targets: T('', '4月=' + occ) }).months[1].target.rows;
  assert.deepEqual(row('57.8').map((r) => [r.kind, r.text]), [['occ', '目標に届きました']]);
  assert.deepEqual(row('54.8').map((r) => [r.kind, r.text, r.mark]), [['occ', '目標を 3.0ポイント こえました', 54.8]]);
  assert.deepEqual(row('60').map((r) => r.text), ['目標まで あと 2.2ポイント']);
});

test('今月の稼働率: 届いていれば「いま入っている予約で、目標に届いています」、こえていれば「…目標を 3.0ポイント こえています」。足りない室泊は切り上げ', () => {
  const row = (occ) => snap({ targets: T('', '5月=' + occ) }).months[0].target.rows[0].text;
  assert.equal(row('48'), 'いま入っている予約で、目標に届いています');
  assert.equal(row('45'), 'いま入っている予約で、目標を 3.0ポイント こえています');
  // 9部屋×31日=279。60% は 167.4 → 168室泊、いま 134室泊
  assert.equal(row('60'), 'いま入っている予約で。目標まで あと 12.0ポイント（あと 34室泊）');
  assert.equal(row('100'), 'いま入っている予約で。目標まで あと 52.0ポイント（あと 145室泊）');
  // 55.5% は 154.845 → 155室泊
  assert.equal(row('55.5'), 'いま入っている予約で。目標まで あと 7.5ポイント（あと 21室泊）');
});

test('先月の売上: ちょうどなら「目標に届きました」、こえたら「目標を 120,000円 こえました（目標の102%）」。目標の%は切り捨て（99.6% を 100% と出さない）', () => {
  const row = (goal) => snap({ targets: T('4月=' + goal, '') }).months[1].target.rows[0];
  assert.deepEqual(row(5712500), { kind: 'sales', label: '売上', value: '5,712,500円', goal: '目標 5,712,500円', text: '目標に届きました', wait: '', fill: 90, mark: 90 });
  assert.deepEqual(row(5592500), { kind: 'sales', label: '売上', value: '5,712,500円', goal: '目標 5,592,500円', text: '目標を 120,000円 こえました（目標の102%）', wait: '', fill: 90, mark: 88.1 });
  assert.equal(row(5735000).text, '目標まで あと 22,500円（目標の99%）');
  assert.ok(row(5000000).mark < row(5000000).fill, 'こえた月は目標の線が棒の中');
});

test('今月の売上が出ている月は「こえています」「届いています」。並びは稼働率→売上', () => {
  const s = (goal) => snap({ sales: { '2027-04': site('2027-04', 5712500), '2027-05': site('2027-05', 5720000) }, targets: T('5月=' + goal, '5月=55') }).months[0].target.rows;
  assert.deepEqual(s(5600000).map((r) => [r.kind, r.text]), [['occ', 'いま入っている予約で。目標まで あと 7.0ポイント（あと 20室泊）'], ['sales', '目標を 120,000円 こえています（目標の102%）']]);
  assert.equal(s(5720000)[1].text, '目標に届いています');
  assert.equal(s(5800000)[1].text, '目標まで あと 80,000円（目標の98%）');
});

test('売上がまだの月: 次の月のはじめに出ると書く（12月は1月）。先月で棒がなければ下の注は「目標は設定のシートに月ごとに入れます」だけ', () => {
  const apr = snap({ sales: {}, targets: T('4月=600万', '') }).months[1].target;
  assert.deepEqual(apr, {
    note: '', warn: '', low: '', hint: '目標は設定のシートに月ごとに入れます',
    rows: [{ kind: 'sales', label: '売上', value: '', goal: '目標 6,000,000円', text: '', wait: 'まだ（5月のはじめに予約者一覧を入れたら出ます）', fill: 0, mark: 0 }]
  });
  const dec = snap({ today: '2027-01-10', since: '', rows: [], sales: {}, targets: T('12月=300万\n1月=200万', '') });
  assert.equal(dec.months[1].target.rows[0].wait, 'まだ（1月のはじめに予約者一覧を入れたら出ます）');
  assert.equal(dec.months[0].target.rows[0].wait, 'まだ（2月のはじめに予約者一覧を入れたら出ます）');
  assert.equal(dec.months[0].target.hint, '', '今月で棒がなければ注は出さない');
});

test('売上を出さない設定（売上を渡さない）: 売上の行は出さない。売上の目標しかない月は目標の枠ごと出さない', () => {
  const s = snap({ sales: undefined });
  assert.deepEqual(s.months.map((m) => m.sales), [null, null]);
  assert.deepEqual(s.months.map((m) => m.target.rows.map((r) => r.kind)), [['occ'], ['occ']]);
  const only = snap({ sales: undefined, targets: T('4月=6000000\n5月=5600000', '') });
  assert.deepEqual(only.months.map((m) => m.target), [null, null]);
  assert.doesNotMatch(html(only), /class="goal"/);
});

test('目標のない月は target が null。目標を渡さないとき（前の版の GAS の側）も null', () => {
  const s = snap({ targets: T('4月=6000000', '') });
  assert.equal(s.months[0].target, null);
  assert.deepEqual(s.months[1].target.rows.map((r) => r.kind), ['sales']);
  assert.deepEqual(snap({ targets: undefined }).months.map((m) => [m.target, m.targetBad]), [[null, ''], [null, '']]);
  // 形の崩れた目標でも止まらない（目標なし）
  [null, 'abc', 5, [], { byMonth: 'x' }, { byMonth: { 5: { sales: '600', occ: NaN }, 4: null } }, { byMonth: { 5: { occ: -3, sales: 0 } } }].forEach((t) => {
    const x = snap({ targets: t });
    assert.deepEqual(x.months.map((m) => [m.target, m.targetBad]), [[null, ''], [null, '']], JSON.stringify(t));
  });
});

test('入れた月は目標と比べずに1行だけ。入れる前の月は何も出さない（目標があっても）', () => {
  const s = snap({ today: '2026-12-20', rows: [], sales: {}, targets: T('11月=100万\n12月=300万', '11月=40\n12月=30') });
  assert.deepEqual([s.months[0].startDay, s.months[1].before], ['12/17', true]);
  assert.deepEqual(s.months[0].target, { note: '入れた月（12/17から）なので、目標とは比べません', rows: [], warn: '', low: '', hint: '' });
  assert.equal(s.months[1].target, null);
  const h = html(s);
  assert.match(h, /<h3>2026年12月<span class="count">12\/17から<\/span><\/h3><div class="goal"><p class="gnote">入れた月（12\/17から）なので、目標とは比べません<\/p><\/div><p class="none">この月の予約はまだありません<\/p>/);
  assert.match(h, /<h3>2026年11月<\/h3><p class="none">この仕組みを入れる前の月です<\/p><\/div>/);
  // 先月が入れた月のとき（1月の朝）: 12月は1行だけ、1月は比べる
  const jan = snap({ today: '2027-01-10', rows: [], sales: {}, targets: T('', '12月=30\n1月=20') });
  assert.equal(jan.months[1].target.note, '入れた月（12/17から）なので、目標とは比べません');
  assert.deepEqual(jan.months[0].target.rows.map((r) => r.text), ['いま入っている予約で。目標まで あと 20.0ポイント（あと 56室泊）']);
  // 入れた月でも目標のない月は出さない
  assert.equal(snap({ today: '2026-12-20', rows: [], sales: {}, targets: T('1月=100万', '') }).months[0].target, null);
});

test('設定の目標の読めない行は、今月のカードに赤い字で出す（目標のない月でも）。多いときは3行まで', () => {
  const s = snap({ targets: T('4月=六百万\n5月=600万', '13月=50\n5月=55') });
  assert.equal(s.months[0].targetBad, '設定の目標に読めない行があります: 売上の目標の「4月=六百万」・稼働率の目標の「13月=50」');
  assert.equal(s.months[1].targetBad, '');
  assert.equal(s.months[1].target, null, '読めない行の月（4月）は目標なし');
  const may = card(html(s), '2027年5月');
  assert.match(may, /<\/div><p class="ghint">縦の線が目標です<\/p><\/div><p class="gbad">設定の目標に読めない行があります: 売上の目標の「4月=六百万」・稼働率の目標の「13月=50」<\/p><div class="kpis">/);
  assert.doesNotMatch(card(html(s), '2027年4月'), /gbad|class="goal"/);
  // 今月の目標がなくても、見出しのすぐ下に出す
  const none = html(snap({ targets: T('4月=六百万', '') }));
  assert.match(card(none, '2027年5月'), /^<div class="card"><h3>2027年5月<\/h3><p class="gbad">設定の目標に読めない行があります: 売上の目標の「4月=六百万」<\/p><div class="kpis">/);
  assert.equal(snap({ targets: T('a\nb\nc\nd\ne', '') }).months[0].targetBad,
    '設定の目標に読めない行があります: 売上の目標の「a」・売上の目標の「b」・売上の目標の「c」・ほか2行');
});

// ---- 画面の HTML ----

test('画面: 月の見出しのすぐ下に目標の枠。棒の縦の線が目標。今月は稼働率→売上、先月は売上→稼働率', () => {
  const h = html(snap());
  const may = card(h, '2027年5月');
  assert.ok(may.startsWith('<div class="card"><h3>2027年5月</h3><div class="goal">' +
    '<div class="grow"><span class="gl">稼働率</span><span class="gbar"><i style="width:48%"></i><em style="left:55%"></em></span>' +
    '<span class="gv"><b>48%</b>目標 55%</span><span class="gd">いま入っている予約で。目標まで あと 7.0ポイント（あと 20室泊）</span></div>' +
    '<div class="grow"><span class="gl">売上</span><span class="gwait">まだ（6月のはじめに予約者一覧を入れたら出ます）</span><span class="gv">目標 5,600,000円</span></div>' +
    '<p class="ghint">縦の線が目標です</p></div><div class="kpis">'), may.slice(0, 800));
  const apr = card(h, '2027年4月');
  assert.ok(apr.startsWith('<div class="card"><h3>2027年4月</h3><div class="goal">' +
    '<div class="grow"><span class="gl">売上</span><span class="gbar"><i style="width:85.7%"></i><em style="left:90%"></em></span>' +
    '<span class="gv"><b>5,712,500円</b>目標 6,000,000円</span><span class="gd">目標まで あと 287,500円（目標の95%）</span></div>' +
    '<div class="grow"><span class="gl">稼働率</span><span class="gbar"><i style="width:57.8%"></i><em style="left:60%"></em></span>' +
    '<span class="gv"><b>57.8%</b>目標 60%</span><span class="gd">目標まで あと 2.2ポイント</span></div>' +
    '<p class="ghint">縦の線が目標です。目標は設定のシートに月ごとに入れます</p></div><div class="kpis">'), apr.slice(0, 800));
  // 手本の札とピンクの枠は出さない
  assert.doesNotMatch(h, /足す①|addtag|#d6336c/);
  assert.doesNotMatch(h, /undefined|NaN|\bnull\b|\[object/);
});

test('画面: 目標がなければ枠も線も出ない（前の画面と同じ）', () => {
  const s = snap({ targets: undefined });
  const h = html(s);
  assert.doesNotMatch(h, /class="goal"|class="gbar"|class="gbad"|縦の線が目標/);
  assert.match(card(h, '2027年5月'), /^<div class="card"><h3>2027年5月<\/h3><div class="kpis">/);
  // 目標の CSS はあり、色は今の変数（枠は --line、棒は --ai、線は --ink）
  assert.match(h, /\.goal\{[^}]*border:1px solid var\(--line\)/);
  assert.match(h, /\.gbar i\{[^}]*background:var\(--ai\)/);
  assert.match(h, /\.gbar em\{[^}]*background:var\(--ink\)/);
  assert.match(h, /\.gbad\{[^}]*color:var\(--bengara\)/);
});

test('画面: スマホの幅（720px 以下）では、数と目標が折り返し、あといくつかの文は字下げしない。1行に入らない幅では棒の下に回す', () => {
  const h = html(snap());
  const media = /@media \(max-width:720px\)\{([\s\S]*?)\n\}/.exec(h);
  assert.ok(media);
  assert.match(media[1], /\.gv\{white-space:normal\}/);
  assert.match(media[1], /\.gd\{padding-left:0\}/);
  assert.match(h, /\.grow\{display:flex;flex-wrap:wrap/);
  assert.match(h, /\.gbar\{flex:1 1 120px/);
});

test('画面: 目標の文字に記号を入れても HTML として解釈されない。棒の長さが数でなくても 0 にする', () => {
  const s = snap({ targets: T('4月=600万\n<b>x</b>=1', '5月=55') });
  assert.match(html(s), /<p class="gbad">設定の目標に読めない行があります: 売上の目標の「&lt;b&gt;x&lt;\/b&gt;=1」<\/p>/);
  const bad = '<i>"\'&';
  const p = JSON.parse(JSON.stringify(s));
  p.months.forEach((m) => {
    if (!m.target) return;
    m.target.note = 'n' + bad;
    m.target.hint = 'h' + bad;
    m.target.rows.forEach((r) => {
      ['label', 'value', 'goal', 'text'].forEach((k) => { r[k] = k + bad; });
      if (r.wait) r.wait = 'wait' + bad;
      r.fill = '"><script>';
      r.mark = 'x' + bad;
    });
  });
  p.months[0].targetBad = '<script>alert(1)</script>';
  const h = html(p);
  assert.doesNotMatch(h, /<i>|<script>alert|"><script>/);
  assert.match(h, /&lt;i&gt;&quot;&#39;&amp;/);
  assert.match(h, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(h, /style="width:[^0-9]/);
});

// ---- 画面の指紋と GAS の側 ----

test('画面の指紋: 設定の目標だけ変えても変わる。同じ目標なら同じ', () => {
  const ex = (t) => ({ rooms: 'x', inn: 'y', aki: '', sales: '0', targets: JSON.stringify(plain(T(t, ''))) });
  const fp = (t) => ctx.YDash.fingerprint(APR, [], 0, ex(t));
  assert.notEqual(fp('4月=600万'), fp('4月=500万'));
  assert.notEqual(fp('4月=600万'), fp(''));
  assert.equal(fp('4月=600万'), fp('4月=6,000,000'));
  assert.notEqual(fp('4月=六百万'), fp(''), '読めない行を書いたときも作り直す（赤い字を出す）');
});

test('GAS の側: 設定の目標を書き換えると5分おきの回で画面を作り直し、月のまとめに目標が出る。読めない行は赤い字', () => {
  const sim = simulate();
  const { svc } = sim;
  const c = sim.ctx;
  sim.setNow(jst('2026-12-13 08:00'));
  c.runEvery5Min();
  const at1 = svc.script.DASH_AT;
  assert.doesNotMatch(c.doGet({}).getContent(), /class="goal"/, '初めの値（空）では目標を出さない');
  sim.setNow(jst('2026-12-13 08:05'));
  c.runEvery5Min();
  assert.equal(svc.script.DASH_AT, at1, '変わらなければ作り直さない');
  // 稼働率の目標だけ書く（12月=50）
  c.YSheets.setSetting(OCC_KEY, c.YSheets.TARGET_DEFAULT.replace('12月=', '12月=50'));
  sim.setNow(jst('2026-12-13 08:10'));
  c.runEvery5Min();
  const at2 = svc.script.DASH_AT;
  assert.notEqual(at2, at1);
  let page = c.doGet({}).getContent();
  const dec = card(page, '2026年12月');
  assert.match(dec, /^<div class="card"><h3>2026年12月<\/h3><div class="goal"><div class="grow"><span class="gl">稼働率<\/span><span class="gbar">/);
  assert.match(dec, /<span class="gv"><b>[\d.]+%<\/b>目標 50%<\/span><span class="gd">いま入っている予約で。目標まで あと [\d.]+ポイント（あと \d+室泊）<\/span>/);
  assert.doesNotMatch(card(page, '2026年11月'), /class="goal"/);
  // 売上の目標に読めない行を足す
  c.YSheets.setSetting(SALES_KEY, '12月=300万\n11月=六十万');
  sim.setNow(jst('2026-12-13 08:15'));
  c.runEvery5Min();
  assert.notEqual(svc.script.DASH_AT, at2);
  page = c.doGet({}).getContent();
  assert.match(card(page, '2026年12月'), /<span class="gl">売上<\/span><span class="gwait">まだ（1月のはじめに予約者一覧を入れたら出ます）<\/span><span class="gv">目標 3,000,000円<\/span>/);
  assert.match(card(page, '2026年12月'), /<p class="gbad">設定の目標に読めない行があります: 売上の目標の「11月=六十万」<\/p>/);
  // build に渡す目標は readSettings の targets
  const st = plain(c.YSheets.readSettings());
  assert.deepEqual(st.targets.byMonth[12], { sales: 3000000, occ: 50 });
  assert.deepEqual(st.targets.bad, ['売上の目標の「11月=六十万」']);
});

// ---- 設定のシート（版9） ----

/** 空のスプレッドシートに初期設定をした形 */
function fresh() {
  const now = Date.UTC(2027, 0, 5, 0, 0);
  const svc = makeServices({ clock: () => now, mails: [] });
  const c = loadGas(svc.globals);
  installClock(c, () => now);
  const notes = plain(c.YSheets.ensureAll('owner@example.com'));
  const S = svc.ss.getSheetByName('設定');
  return { svc, c, S, notes, cell: (k) => S.data.find((r) => r[0] === k) };
}

test('設定: 新しく作るシートは版9。「月のまとめに売上を出す」の次に目標の2行（1月=〜12月= を1つのセルに改行で並べる）', () => {
  const { svc, c, S, notes, cell } = fresh();
  assert.equal(svc.script.SHEETS_VERSION, '9');
  assert.deepEqual(notes, []);
  const keys = S.data.slice(1).map((r) => r[0]);
  const at = keys.indexOf('月のまとめに売上を出す');
  assert.deepEqual(keys.slice(at), ['月のまとめに売上を出す', SALES_KEY, OCC_KEY, '試作モード']);
  const def = '1月=\n2月=\n3月=\n4月=\n5月=\n6月=\n7月=\n8月=\n9月=\n10月=\n11月=\n12月=';
  assert.equal(c.YSheets.TARGET_DEFAULT, def);
  assert.deepEqual(cell(SALES_KEY), [SALES_KEY, def, '1行に「4月=6000000」の形。空の月は目標を出さない。毎年同じ月に使う']);
  assert.deepEqual(cell(OCC_KEY), [OCC_KEY, def, '1行に「4月=60」の形。空の月は目標を出さない。毎年同じ月に使う']);
  assert.ok(!/^[=+\-@]/.test(def), '式にならない');
  assert.deepEqual(plain(c.YSheets.readSettings().targets), { byMonth: byMonth(), bad: [] });
  // 初期設定をやり直しても増えない
  c.YSheets.ensureAll('owner@example.com');
  [SALES_KEY, OCC_KEY].forEach((k) => assert.equal(S.data.filter((r) => r[0] === k).length, 1, k));
});

test('設定: 版8のシートから上げると、下に目標の2行が1回だけ足される。見出しの見比べと保護は止まらず、5分おきの回も止まらない', () => {
  const { svc, c, S } = fresh();
  // 版8の形（目標の2行がない）
  S.data = S.data.filter((r) => r[0] !== SALES_KEY && r[0] !== OCC_KEY);
  svc.script.SHEETS_VERSION = '8';
  c.YSheets.resetCache();
  const before = S.data.slice(1).map((r) => r[0]);
  const notes = plain(c.YSheets.upgrade(''));
  assert.deepEqual(notes, []);
  assert.equal(svc.script.SHEETS_VERSION, '9');
  const keys = S.data.slice(1).map((r) => r[0]);
  assert.deepEqual(keys, before.concat([SALES_KEY, OCC_KEY]), '前の行はそのまま、いちばん下に2行');
  assert.deepEqual(S.data.slice(-2).map((r) => r[1]), [c.YSheets.TARGET_DEFAULT, c.YSheets.TARGET_DEFAULT]);
  assert.match(S.data[S.data.length - 2][2], /^1行に「4月=6000000」の形。/);
  // 見出しの見比べ（設定は A列の項目の名前も守る）と保護
  assert.deepEqual(plain(c.YSheets.headerProblems()), []);
  const mine = (S.protections || []).filter((p) => p.getDescription() === c.YSheets.PROTECT_NOTE);
  assert.deepEqual(mine.map((p) => p.getRange().getA1Notation()).sort(), ['A1:A1000', 'A1:C1']);
  assert.ok(mine.every((p) => p.isWarningOnly()));
  // 2回目は何もしない。初期設定のやり直しでも増えない
  const snapData = JSON.stringify(S.data);
  assert.deepEqual(plain(c.YSheets.upgrade('')), []);
  assert.deepEqual(plain(c.YSheets.ensureAll('owner@example.com')), []);
  assert.equal(JSON.stringify(S.data), snapData);
  // 5分おきの回は見出しが変わったとみなさずに動く
  c.YGemini.setApiKey('test-key');
  const r = c.YMain.run({});
  assert.ok(r && !r.paused, '止まらずに動く');
  assert.ok(!svc.gmail.sent.some((m) => /^【止まっています】/.test(m.subject)));
  // 版8のまま5分おきの回が来ても（新しい版を入れた直後）、そろえてから動く
  S.data = S.data.filter((r2) => r2[0] !== SALES_KEY && r2[0] !== OCC_KEY);
  svc.script.SHEETS_VERSION = '8';
  c.YSheets.resetCache();
  assert.ok(!c.YMain.run({}).paused);
  assert.equal(svc.script.SHEETS_VERSION, '9');
  assert.deepEqual(S.data.slice(-2).map((r2) => r2[0]), [SALES_KEY, OCC_KEY]);
});

test('設定: 書いた目標を readSettings の targets で読む。行を消しても・数のセルでも止まらない。読む所で止まっても目標なしで続ける', () => {
  const { c, S } = fresh();
  c.YSheets.setSetting(SALES_KEY, '4月=600万\n5月=五百万');
  c.YSheets.setSetting(OCC_KEY, '4月=60%\n5月=55.5');
  let t = plain(c.YSheets.readSettings().targets);
  assert.deepEqual(t.byMonth[4], { sales: 6000000, occ: 60 });
  assert.deepEqual(t.byMonth[5], { sales: null, occ: 55.5 });
  assert.deepEqual(t.bad, ['売上の目標の「5月=五百万」']);
  c.YSheets.setSetting(OCC_KEY, 60);
  assert.deepEqual(plain(c.YSheets.readSettings().targets).bad, ['売上の目標の「5月=五百万」', '稼働率の目標の「60」']);
  S.data = S.data.filter((r) => r[0] !== SALES_KEY && r[0] !== OCC_KEY);
  assert.deepEqual(plain(c.YSheets.readSettings().targets), { byMonth: byMonth(), bad: [] });
  const real = c.YDash.parseTargets;
  c.YDash.parseTargets = () => { throw new Error('x'); };
  try {
    assert.equal(c.YSheets.readSettings().targets, null);
  } finally {
    c.YDash.parseTargets = real;
  }
});

// ---- 12/12 見直しの指摘 ----

test('見直し: 稼働率の目標は小数1桁に丸める（目標に出す数と、届いたかを決める数をそろえる）。範囲は丸める前に見る', () => {
  const r = plain(T('', '1月=48.04\n2月=57.85\n3月=60.00\n4月=55.50%\n5月=99.95\n6月=0.05\n7月=0.04\n8月=100.04\n9月=33.333'));
  assert.deepEqual(r.byMonth, byMonth({ 1: { occ: 48 }, 2: { occ: 57.9 }, 3: { occ: 60 }, 4: { occ: 55.5 }, 5: { occ: 100 }, 6: { occ: 0.1 }, 9: { occ: 33.3 } }));
  assert.deepEqual(r.bad, ['稼働率の目標の「7月=0.04」', '稼働率の目標の「8月=100.04」']);
  // 9部屋×31日で 134室泊（48%）。48.04 は 48 として比べる（届いている。足りない室泊も 0）
  const may = snap({ targets: T('', '5月=48.04') }).months[0].target.rows[0];
  assert.deepEqual([may.value, may.goal, may.text, may.mark], ['48%', '目標 48%', 'いま入っている予約で、目標に届いています', 48]);
  // 4月は 156室泊（57.8%）。57.85 は 57.9 として出して比べる
  const apr = snap({ targets: T('', '4月=57.85') }).months[1].target.rows[0];
  assert.deepEqual([apr.value, apr.goal, apr.text], ['57.8%', '目標 57.9%', '目標まで あと 0.1ポイント']);
});

test('見直し: 目標が小数2桁以上でも、出す文と数が食い違わない（足りないときは足りない室泊が1以上・届いた・こえたときは室泊も足りている）', () => {
  // 5月は 9部屋×31日=279 のうち 134室泊（48%）。目標 46.00〜50.00 を 0.07 ずつと、丸めの境目の 47.95・48.04・48.05・48.10
  const ts = [];
  for (let g = 4600; g <= 5000; g += 1) ts.push((g / 100).toFixed(2));
  ts.filter((v, i) => i % 7 === 0 || ['47.95', '48.04', '48.05', '48.10'].indexOf(v) >= 0).forEach((v) => {
    const r = snap({ targets: T('', '5月=' + v) }).months[0].target.rows[0];
    const goal = Number(r.goal.replace(/[^\d.]/g, ''));
    const need = Math.ceil(goal * 279 / 100 - 1e-9) - 134;
    assert.equal(goal, Math.round(Number(v) * 10) / 10, v);
    if (/あと/.test(r.text)) assert.ok(need >= 1 && r.text.indexOf('（あと ' + need + '室泊）') > 0, v + ' ' + r.text);
    else assert.ok(need <= 0, v + ' ' + r.text);
  });
});

test('見直し: 入れたあと3か月（1月〜3月）は、比べた数が低めに出ると枠の中にも書く。売上を出さない設定でも', () => {
  // 1/12 の朝: 今月（1月）は比べて、低めに出ると書く。先月（12月）は入れた月なので1行だけ
  const jan = snap({ today: '2027-01-12', rows: [], sales: {}, targets: T('1月=250万', '12月=30\n1月=30') });
  assert.equal(jan.months[0].target.low, '入れる前に受けた予約は台帳にないので、稼働率は低めに出ます', '売上はまだなので稼働率だけ');
  assert.deepEqual(jan.months[1].target, { note: '入れた月（12/17から）なので、目標とは比べません', rows: [], warn: '', low: '', hint: '' });
  const h = card(html(jan), '2027年1月');
  assert.match(h, /<\/div><p class="gnote">入れる前に受けた予約は台帳にないので、稼働率は低めに出ます<\/p><p class="ghint">縦の線が目標です<\/p><\/div>/);
  // 売上を出さない設定でも出す（売上の段の注は出ないので）
  const hidden = snap({ today: '2027-01-12', rows: [], sales: undefined, targets: T('', '1月=30') });
  assert.equal(hidden.months[0].target.low, '入れる前に受けた予約は台帳にないので、稼働率は低めに出ます');
  assert.equal(hidden.months[0].sales, null);
  // 2/10 の朝: 先月（1月）は売上も出ているので「稼働率と電話などの売上」
  const feb = snap({ today: '2027-02-10', rows: [], sales: { '2027-01': site('2027-01', 1500000) }, targets: T('1月=250万', '1月=30') });
  assert.deepEqual(feb.months[1].target.rows.map((r) => r.kind), ['sales', 'occ']);
  assert.equal(feb.months[1].target.low, '入れる前に受けた予約は台帳にないので、稼働率と電話などの売上は低めに出ます');
  assert.equal(feb.months[0].target, null, '2月は目標なし');
  // 売上の目標だけで売上がまだなら、低めに出る数がないので書かない
  assert.equal(snap({ today: '2027-01-12', rows: [], sales: {}, targets: T('1月=250万', '') }).months[0].target.low, '');
  // 3月までは書き、4月からは書かない
  const low = (today, t) => snap({ today, rows: [], sales: {}, targets: T('', t) }).months[0].target.low;
  assert.notEqual(low('2027-03-05', '3月=30'), '');
  assert.equal(low('2027-04-05', '4月=30'), '');
  // 入れた日が分からないとき（前の版の GAS の側）は書かない
  assert.equal(snap({ today: '2027-01-12', since: '', rows: [], sales: {}, targets: T('', '1月=30') }).months[0].target.low, '');
});

test('見直し: 予約者一覧の本数が少ない月は、売上の行の下に赤い字で「売上は予約者一覧 3本の分です（いつもは4本）」', () => {
  const short = Object.assign(site('2027-04', 5712500), { files: 3, expected: 4, short: true });
  const s = snap({ sales: { '2027-04': short }, targets: T('4月=600万', '4月=60') });
  const t = s.months[1].target;
  assert.equal(t.warn, '売上は予約者一覧 3本の分です（いつもは4本）');
  assert.equal(t.low, '');
  assert.equal(t.rows[0].text, '目標まで あと 287,500円（目標の95%）', '比べるのはそのまま');
  const h = card(html(s), '2027年4月');
  assert.match(h, /<span class="gd">目標まで あと 2\.2ポイント<\/span><\/div><p class="gwarn">売上は予約者一覧 3本の分です（いつもは4本）<\/p><p class="ghint">/);
  assert.match(html(s), /\.gwarn\{[^}]*color:var\(--bengara\)/);
  // 売上の目標がない月・本数がそろった月は出さない
  assert.equal(snap({ sales: { '2027-04': short }, targets: T('', '4月=60') }).months[1].target.warn, '');
  assert.equal(snap({ targets: T('4月=600万', '') }).months[1].target.warn, '');
  // 文字は HTML として解釈されない
  const p = JSON.parse(JSON.stringify(s));
  p.months[1].target.warn = '<b>w</b>';
  p.months[1].target.low = '<b>l</b>';
  const e = html(p);
  assert.match(e, /<p class="gwarn">&lt;b&gt;w&lt;\/b&gt;<\/p><p class="gnote">&lt;b&gt;l&lt;\/b&gt;<\/p>/);
});

test('見直し: 設定の目標の2つの値のセルは書式なしテキストにする（「4:55」の1行だけを打っても時刻に変わらない）', () => {
  const cellsOf = (S) => [SALES_KEY, OCC_KEY].map((k) => 'B' + (S.data.findIndex((r) => r[0] === k) + 1) + ' @');
  // 新しく作るシート
  const uniq = (S) => Array.from(new Set((S.formatLog || []).filter((f) => / @$/.test(f))));
  const a = fresh();
  assert.deepEqual(uniq(a.S), cellsOf(a.S), '設定のシートで書式なしテキストにするのは目標の2つのセルだけ');
  // 版8から上げる（5分おきの回の upgrade で足す）
  const b = fresh();
  b.S.data = b.S.data.filter((r) => r[0] !== SALES_KEY && r[0] !== OCC_KEY);
  b.S.formatLog = [];
  b.svc.script.SHEETS_VERSION = '8';
  b.c.YSheets.resetCache();
  b.c.YSheets.upgrade('');
  assert.deepEqual(uniq(b.S), cellsOf(b.S));
  // 初期設定のやり直しで足すときも
  const c = fresh();
  c.S.data = c.S.data.filter((r) => r[0] !== SALES_KEY && r[0] !== OCC_KEY);
  c.S.formatLog = [];
  c.svc.script.SHEETS_VERSION = '8';
  c.c.YSheets.resetCache();
  c.c.YSheets.ensureAll('owner@example.com');
  assert.deepEqual(uniq(c.S), cellsOf(c.S));
  // 版が同じなら、初期設定のやり直しでも付け直さない
  c.S.formatLog = [];
  c.c.YSheets.ensureAll('owner@example.com');
  assert.deepEqual(c.S.formatLog.filter((f) => /^B/.test(f)), []);
});

test('見直し: 書式が外れて時刻や日付に変わった目標のセルも読む（「4:55」は4月の55%。日付は打った形で読めない行に出す）', () => {
  const { c } = fresh();
  // スプレッドシートの時刻は 1899/12/30 の日時（東京の 4:55 と 12:30）
  c.YSheets.setSetting(OCC_KEY, new Date(Date.UTC(1899, 11, 29, 19, 55)));
  let t = plain(c.YSheets.readSettings().targets);
  assert.deepEqual(t.byMonth[4], { sales: null, occ: 55 });
  assert.deepEqual(t.bad, []);
  c.YSheets.setSetting(OCC_KEY, new Date(Date.UTC(1899, 11, 30, 3, 30)));
  t = plain(c.YSheets.readSettings().targets);
  assert.deepEqual(t.byMonth[12], { sales: null, occ: 30 });
  // 「4/5」と打って日付になったときは、その形で読めない行に出す
  c.YSheets.setSetting(SALES_KEY, new Date(Date.UTC(2027, 3, 4, 15, 0)));
  t = plain(c.YSheets.readSettings().targets);
  assert.deepEqual(t.bad, ['売上の目標の「4/5」']);
  assert.doesNotMatch(JSON.stringify(t), /1899|GMT|Date/);
});
