/**
 * ダッシュボード（宿の方がパソコンで見る画面）のテスト。ネットにはつながない。
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { simulate, jst } = require('./sim.js');
const { plain } = require('./load_gas.js');

const sim = simulate();
const { ctx, svc } = sim;
const sheet = (name) => svc.ss.getSheetByName(name);

function envSnapshot(today) {
  sim.setNow(jst(today + ' 07:00'));
  const e = ctx.YMain.env();
  return { e, snap: plain(ctx.YDashGas.build(e)) };
}

test('まとめの数字は、同じ台帳から作った毎朝の一覧と同じ', () => {
  const { e, snap } = envSnapshot('2026-12-12');
  const m = plain(ctx.YReports.morning({
    today: '2026-12-12', rows: e.ledger.rows, rooms: e.rooms, openReviews: [], yado: { stop: [], reopen: [] }, ignored: [],
    overlaps: [], aiStatus: 'OK', lastSuccess: 'x', consumables: []
  }));
  assert.match(m.subject, new RegExp('チェックイン' + snap.todayBox.checkins.length + '組・チェックアウト' + snap.todayBox.checkouts.length + '組'));
  assert.match(m.text, new RegExp('今朝の朝食 ' + snap.todayBox.breakfastToday + '人分'));
  assert.match(m.text, new RegExp('明朝の朝食 ' + snap.todayBox.breakfastTomorrow + '人分'));
  assert.deepEqual(snap.todayBox.checkins.map((c) => c.guest), ['山田 花子様', '松本 蓮様']);
  assert.equal(snap.today.label, '12月12日（土）');
});

test('確かめること: 【要確認】の件数・重なり（リンクつき）', () => {
  const { snap } = envSnapshot('2026-12-12');
  const texts = snap.checks.map((c) => c.text).join('\n');
  assert.match(texts, /【要確認】が6件あります/);
  // 12/15: 予約元と、することの1行を足した（毎朝のメール・紙と同じ言葉）
  assert.match(texts, /同じ部屋・同じ日に予約が2件: 暁 12\/12（土）　山田 花子様（たびねこ予約） と 松本 蓮様（そらまめトラベル）/);
  assert.deepEqual(snap.checks.find((c) => /2件/.test(c.text)).detail, ['予約の担当の方が、どちらかの部屋を替えるか、取り消すかを決めて、台帳を直します（手順は【重なり】のメールにあります）']);
  assert.equal(snap.checks.find((c) => /【要確認】/.test(c.text)).link, 'review');
  assert.match(snap.links.review, /#gid=\d+$/);
});

// 11/21 の見本に合わせて、稼働表はマスごとの「はじめ・中・おわり」の印から、泊まっている夜を1本の帯（始まりの行と長さ）で出す形に変えた。
test('稼働表のまとめ: 泊まっている夜を1本の帯・重なりは横に並べて赤・確認中・部屋が決まっていない列', () => {
  const { snap } = envSnapshot('2026-12-12');
  const g = snap.grid;
  const col = (name) => g.rooms.findIndex((r) => r.name === name);
  const day = (label) => g.dates.findIndex((d) => d.label === label);
  const barsAt = (name, label) => g.bars.filter((b) => b.col === col(name) && b.s === day(label));
  // 見出し: 部屋の色の点と定員
  assert.deepEqual(g.rooms[col('暁')], { name: '暁', capacity: 4, color: '#3e5f8a', tint: g.rooms[col('暁')].tint });
  assert.match(g.rooms[col('暁')].tint, /^#[0-9a-f]{6}$/);
  // 暁 12/12 は重なり（2本を横に並べて赤）
  const ov = barsAt('暁', '12/12');
  assert.equal(ov.length, 2);
  assert.ok(ov.every((b) => b.ov && b.lanes === 2));
  assert.deepEqual(ov.map((b) => b.lane).sort(), [0, 1]);
  // しおⅠ 12/30〜1/2（3泊）は1本の帯
  const k = barsAt('しおⅠ', '12/30');
  assert.equal(k.length, 1);
  assert.deepEqual([k[0].kind, k[0].e - k[0].s, k[0].head, k[0].sub], ['stay', 3, '山口 翔太様 3名', '3泊・ねこのて予約エンジン・素泊まり']);
  assert.equal(g.bars.filter((b) => b.col === col('しおⅠ') && b.s === day('12/31')).length, 0);
  // 部屋の決まらない【要確認】（加藤様 1/8）は右端の列
  assert.ok(g.hasFloating);
  assert.match(g.floating[day('1/8')].join(), /確認中: 加藤 隆様/);
  // 若草 1/9〜 は確定（John Miller）。1/10 から確認中（鈴木様）の帯が横に並ぶ（重なりの赤にはしない）
  const jm = barsAt('若草', '1/9')[0];
  assert.equal(jm.kind, 'stay');
  assert.equal(jm.ov, false);
  const rv = barsAt('若草', '1/10')[0];
  assert.equal(rv.kind, 'review');
  assert.match(rv.head, /確認中 鈴木 一郎様/);
  assert.equal(jm.lanes, 2);
  // 右の列の空きの数・今日の数字・土日祝
  assert.equal(g.free[day('12/12')].n, 8);
  assert.equal(g.free[day('11/25') < 0 ? 0 : day('11/25')].all, g.free[0].all);
  // 今日の数字の「泊まり」「空き」を「予約 1/9室」に置き換えた（予約＋空き＝部屋の数）
  assert.deepEqual(g.stats, { checkin: 2, checkout: 0, booked: 1, total: 9, full: false });
  assert.equal(g.free[day('12/12')].booked + g.free[day('12/12')].n, 9);
  assert.equal(g.dates[day('12/23')].hol, true);
  assert.equal(g.dates[day('1/11')].hol, true);
  assert.equal(g.dates[day('12/13')].sun, true);
  assert.equal(g.dates.length, 90);
  assert.equal(g.dates[0].today, true);
  assert.deepEqual(g.banner, { stop: [], reopen: [] });
  const html = ctx.YDashHtml.render(snap, { aiStatus: 'OK' });
  assert.match(html, /<i style="background:#3e5f8a"><\/i>暁<\/div><small>定員4名<\/small>/);
  assert.match(html, /今日 12\/12\(土\)/);
  assert.doesNotMatch(html, /class="banner"/, '宿研の印が0件なら知らせを出さない');
});

test('稼働表: 宿研を止めていない予約は赤い点線の帯と「宿研まだ」、取り消しで戻していない予約は斜線の帯と「宿研を戻す」。上に件数とお名前', () => {
  const rooms = ctx.YMain.env().rooms;
  const base = { channel: '電話', checkinTime: '16:00', adults: 2, children: 0, breakfast: 'あり', nights: 1 };
  const rows = [
    Object.assign({ key: 'T1#R4', status: '確定', roomId: 'R4', roomName: '雫', guest: '橋本', checkin: '2026-11-28', checkout: '2026-11-29', stockClosed: false }, base),
    Object.assign({ key: 'T2#R2', status: '確定', roomId: 'R2', roomName: '朝霧', guest: '田中', checkin: '2026-11-24', checkout: '2026-11-25', stockClosed: true }, base),
    Object.assign({ key: 'T3#R4', status: '取消', roomId: 'R4', roomName: '雫', guest: '高橋', checkin: '2026-12-02', checkout: '2026-12-03', stockClosed: true, stockReopened: false }, base)
  ];
  const snap = plain(ctx.YDash.snapshot({
    today: '2026-11-24', builtAt: '2026-11-24 07:00:00', innName: '見本の宿', rooms, reviews: [], ledgerProblems: [], pendingRetries: 0, links: {}, days: 30,
    rows, yado: ctx.YLedger.yadoPending(rows, '2026-11-24'), holidays: ['2026-11-23']
  }));
  const kinds = snap.grid.bars.map((b) => [b.kind, b.head, b.pill || '']);
  assert.deepEqual(kinds, [['alert', '橋本様 2名', '宿研まだ'], ['stay', '田中様 2名', ''], ['cancel', '取消 高橋様', '宿研を戻す']]);
  assert.deepEqual(snap.grid.banner.stop, ['雫 橋本様（11/28(土)〜・電話）']);
  assert.deepEqual(snap.grid.banner.reopen, ['雫 高橋様（12/2(水)〜・電話）']);
  const texts = snap.checks.map((c) => c.text).join('\n');
  assert.match(texts, /宿研の在庫を止めていない予約が1件あります/);
  assert.match(texts, /取り消しで宿研の在庫を戻していない予約が1件あります/);
  const html = ctx.YDashHtml.render(snap, { aiStatus: 'OK' });
  assert.match(html, /<b>宿研の在庫を止めていない予約 1件<\/b>　雫 橋本様（11\/28\(土\)〜・電話）/);
  assert.match(html, /<b>取り消しで宿研の在庫を戻していない予約 1件<\/b>/);
  assert.match(html, /class="bar alert"/);
  assert.match(html, /class="bar cancel"/);
  assert.match(html, /<span class="pill red">宿研まだ<\/span>/);
  assert.match(html, /<span class="pill gray">宿研を戻す<\/span>/);
  // 30日・60日・90日の切り替えは、日付の行と帯の長さを直す
  assert.match(html, /data-days="30"/);
  assert.match(html, /data-s="4" data-e="5"/);
});

test('稼働表の右の列と今日の数字は「予約 7/9室」の形。満室は赤い札、全室空きは薄い字', () => {
  const rooms = ctx.YMain.env().rooms;
  const R = (o) => Object.assign({ status: '確定', channel: 'たびねこ予約', checkinTime: '15:00', adults: 2, children: 0, breakfast: 'あり', nights: 1 }, o);
  // 12/20 は満室、12/21 は2部屋（1部屋は部屋の決まった確認中）、12/22 は全室空き
  const rows = rooms.map((r, i) => R({ key: 'F' + i, roomId: r.id, roomName: r.name, guest: '客' + i, checkin: '2026-12-20', checkout: '2026-12-21' }))
    .concat([R({ key: 'G1', roomId: 'R1', roomName: '暁', guest: '甲', checkin: '2026-12-21', checkout: '2026-12-22' })]);
  const reviews = [{ key: 'V1', roomIds: 'R2', guest: '乙', checkin: '2026-12-21', checkout: '2026-12-22', done: false, register: false }];
  const make = (today) => plain(ctx.YDash.snapshot({
    today, builtAt: today + ' 07:00:00', innName: '見本の宿', rooms, reviews, ledgerProblems: [], pendingRetries: 0, links: {}, days: 30,
    rows, yado: { stop: [], reopen: [] }, holidays: []
  }));
  const snap = make('2026-12-20');
  const g = snap.grid;
  assert.deepEqual(g.free.slice(0, 3).map((f) => [f.booked, f.total, f.full, f.all]), [[9, 9, true, false], [2, 9, false, false], [0, 9, false, true]]);
  assert.deepEqual(g.stats, { checkin: 9, checkout: 0, booked: 9, total: 9, full: true });
  const html = ctx.YDashHtml.render(snap, { aiStatus: 'OK' });
  assert.match(html, /<small>予約<\/small><\/div>/, '右の列の見出し');
  assert.doesNotMatch(html, /<small>空き<\/small>|<small>泊まり<\/small>/, '前の「空き」「泊まり」は出さない');
  assert.match(html, /<span class="full">9\/9室<\/span>/, '満室は赤い札');
  assert.match(html, /data-r="1" style="grid-column:11;grid-row:3">2\/9室<\/div>/, 'ふつうの日');
  assert.match(html, /<span class="all">0\/9室<\/span>/, '全室空きは薄い字');
  assert.match(html, /<div class="stat full"><b>9\/9室<\/b><small>予約<\/small><\/div>/, '今日の数字（満室は赤い字）');
  const calm = ctx.YDashHtml.render(make('2026-12-21'), { aiStatus: 'OK' });
  assert.match(calm, /<div class="stat"><b>2\/9室<\/b><small>予約<\/small><\/div>/);
});

test('月のまとめ: 稼働率・経路別・電話やメールで直接受けた割合', () => {
  const { snap } = envSnapshot('2026-12-12');
  const dec = snap.months[0];
  assert.equal(dec.label, '2026年12月');
  assert.ok(dec.roomNights > 0);
  assert.equal(dec.channels.reduce((n, c) => n + c.count, 0), dec.bookings);
  assert.ok(dec.channels.every((c) => c.share >= 0 && c.share <= 100));
  assert.equal(snap.months[1].label, '2026年11月');
});

test('月のまとめ: 土日祝と平日、棟ごとの稼働率（9棟）が出る。棟ごとと部屋の決まらない夜を足すと室泊になる', () => {
  const { snap } = envSnapshot('2026-12-12');
  const dec = snap.months[0];
  assert.equal(dec.rooms.length, 9);
  assert.equal(dec.holidaysKnown, true);
  assert.equal(dec.rooms.reduce((n, r) => n + r.nights, 0) + dec.unassigned, dec.roomNights);
  assert.ok(dec.rooms.every((r) => r.occupancy >= 0 && r.occupancy <= 100));
  const html = ctx.YDashHtml.render(snap, { aiStatus: 'OK' });
  assert.match(html, /<span>土日祝の稼働率<\/span>/);
  assert.match(html, /<span>平日の稼働率<\/span>/);
  assert.match(html, /<h4 class="sub2">棟ごとの稼働率<\/h4><ul class="rooms2"><li><span class="nm">暁<\/span>/);
  assert.match(html, /<span class="nm">しおⅡ<\/span>/);
  assert.doesNotMatch(html, /祝日が読めなかった/);
  // 祝日が読めなかったときは、そう書く
  const off = JSON.parse(JSON.stringify(snap));
  off.months[0].holidaysKnown = false;
  assert.match(ctx.YDashHtml.render(off, { aiStatus: 'OK' }), /祝日が読めなかったので、土日と平日で分けています/);
});

test('月ごとの稼働率の一覧: 入れた月から今月まで（古い月が上）。入れた月は入れた日から。入れる前の月のカードは数を出さない（12/7 夜）', () => {
  const P = ctx.PropertiesService.getScriptProperties();
  try {
    // 入れた日が分からないとき（前のまま）: 先月と今月だけ。入れた日の文は出ない
    P.deleteProperty('SETUP_AT');
    let { snap } = envSnapshot('2026-12-12');
    assert.deepEqual(snap.monthList.rows.map((r) => [r.label, r.startDay, r.current]), [['2026年11月', '', false], ['2026年12月', '', true]]);
    assert.equal(snap.monthList.names.length, 9);
    let html = ctx.YDashHtml.render(snap, { aiStatus: 'OK' });
    assert.match(html, /<h3>月ごとの稼働率<\/h3>/);
    assert.match(html, /<thead><tr><th class="mo">月<\/th><th>稼働率<\/th><th>土日祝<\/th><th>平日<\/th><th>暁<\/th>/);
    assert.match(html, /今月の数は、いま入っている予約の分です/);
    assert.doesNotMatch(html, /より前に受けた予約は台帳にない/);

    // 11/16 に入れた: 11月は 11/16 から。一覧の数は、同じ月のカードと同じ
    P.setProperty('SETUP_AT', String(jst('2026-11-16 10:00')));
    ({ snap } = envSnapshot('2026-12-12'));
    assert.deepEqual(snap.monthList.rows.map((r) => [r.label, r.startDay, r.current]), [['2026年11月', '11/16', false], ['2026年12月', '', true]]);
    assert.equal(snap.months[1].startDay, '11/16');
    assert.equal(snap.monthList.rows[0].occupancy, snap.months[1].occupancy);
    assert.equal(snap.monthList.rows[1].occupancy, snap.months[0].occupancy);
    assert.deepEqual(snap.monthList.rows[1].rooms, snap.months[0].rooms.map((r) => r.occupancy));
    html = ctx.YDashHtml.render(snap, { aiStatus: 'OK' });
    assert.match(html, /<th class="mo">2026年11月<small>11\/16から<\/small><\/th>/);
    assert.match(html, /<th class="mo">2026年12月<small>今月<\/small><\/th>/);
    assert.match(html, /<h3>2026年11月<span class="count">11\/16から<\/span><\/h3>/);
    assert.match(html, /この仕組みを入れた日（11\/16）より前に受けた予約は台帳にないので、入れてしばらくの月は低めに出ます/);

    // 12/5 に入れた: 先月（11月）のカードは数を出さない。一覧は今月だけ
    P.setProperty('SETUP_AT', String(jst('2026-12-05 09:00')));
    ({ snap } = envSnapshot('2026-12-12'));
    assert.equal(snap.months[1].before, true);
    assert.deepEqual(snap.monthList.rows.map((r) => [r.label, r.startDay, r.current]), [['2026年12月', '12/5', true]]);
    html = ctx.YDashHtml.render(snap, { aiStatus: 'OK' });
    assert.match(html, /<h3>2026年11月<\/h3><p class="none">この仕組みを入れる前の月です<\/p>/);
    assert.match(html, /<th class="mo">2026年12月<small>今月・12\/5から<\/small><\/th>/);

    // 1年半前に入れた: 新しい13か月（前の年の同じ月と並ぶ）。入れた月が一覧にないので、入れた日の文は出ない
    P.setProperty('SETUP_AT', String(jst('2025-06-01 09:00')));
    ({ snap } = envSnapshot('2026-12-12'));
    assert.equal(snap.monthList.rows.length, 13);
    assert.deepEqual([snap.monthList.rows[0].label, snap.monthList.rows[12].label], ['2025年12月', '2026年12月']);
    assert.doesNotMatch(ctx.YDashHtml.render(snap, { aiStatus: 'OK' }), /より前に受けた予約は台帳にない/);
  } finally {
    P.deleteProperty('SETUP_AT');
  }
});

test('祝日: Google の「日本の祝日」の祭日（説明が「祭日」で始まる物）は外す。読めないときは null', () => {
  const HOL = 'ja.japanese#holiday@group.v.calendar.google.com';
  const cal = svc.calendar.cals[HOL];
  const ev = cal.createAllDayEvent('クリスマス', new Date(Date.UTC(2026, 11, 25, -9)), new Date(Date.UTC(2026, 11, 26, -9)),
    { description: '祭日\n祭日を非表示にするには、Google カレンダーの [設定] > [日本の祝日] に移動してください' });
  const got = plain(ctx.YCal.holidays('2026-11-01', '2027-01-31'));
  ev.deleted = true;  // ほかのテストに残さない
  assert.ok(got.indexOf('2026-11-23') >= 0, '祝日は残る');
  assert.ok(got.indexOf('2027-01-01') >= 0, '祝日は残る');
  assert.ok(got.indexOf('2026-12-25') < 0, '祭日は外す');
  delete svc.calendar.cals[HOL];
  try {
    assert.equal(ctx.YCal.holidays('2026-11-01', '2026-12-01'), null);
  } finally {
    svc.calendar.cals[HOL] = cal;
    ctx.PropertiesService.getScriptProperties().deleteProperty('HOLIDAY_SUB_TRIED');
  }
});

test('祝日: カレンダーの一覧に「日本の祝日」がないときは、一覧に足して（予定は画面に出さない）読む。足せない日はもう試さない。人が外したら足し直さない', () => {
  const HOL = 'ja.japanese#holiday@group.v.calendar.google.com';
  const C = svc.calendar;
  const P = ctx.PropertiesService.getScriptProperties();
  const reset = () => { P.deleteProperty('HOLIDAY_SUBSCRIBED'); P.deleteProperty('HOLIDAY_SUB_TRIED'); };
  const hol = C.cals[HOL];
  const orig = C.CalendarApp.subscribeToCalendar;
  const n0 = C.subscribed.length;
  reset();
  C.unsubscribeHoliday();
  try {
    assert.equal(C.CalendarApp.getCalendarById(HOL), null, '一覧にない形');
    const got = plain(ctx.YCal.holidays('2026-11-01', '2027-01-31'));
    assert.ok(got.indexOf('2026-11-23') >= 0 && got.indexOf('2027-01-11') >= 0, '足したあと祝日が読める');
    assert.equal(C.subscribed.length, n0 + 1);
    assert.deepEqual(C.subscribed[n0], { id: HOL, opts: { selected: false } });
    assert.ok(P.getProperty('HOLIDAY_SUBSCRIBED'));
    // 2回目からは一覧から読むだけ
    assert.ok(plain(ctx.YCal.holidays('2026-11-01', '2026-12-01')).indexOf('2026-11-23') >= 0);
    assert.equal(C.subscribed.length, n0 + 1);
    // 人が一覧から外したら、足し直さない（土日だけで分けたと書く側に回る）
    C.unsubscribeHoliday();
    assert.equal(ctx.YCal.holidays('2026-11-01', '2026-12-01'), null);
    assert.equal(C.subscribed.length, n0 + 1);
    // 足せないとき（見つからない・許されない）は null。同じ日はもう試さない
    reset();
    delete C.publicCals[HOL];
    let tries = 0;
    C.CalendarApp.subscribeToCalendar = (id, opts) => { tries++; return orig(id, opts); };
    assert.equal(ctx.YCal.holidays('2026-11-01', '2026-12-01'), null);
    assert.equal(ctx.YCal.holidays('2026-11-01', '2026-12-01'), null);
    assert.equal(tries, 1, '足せなかった日は、その日はもう試さない');
    assert.equal(P.getProperty('HOLIDAY_SUBSCRIBED'), null);
  } finally {
    C.CalendarApp.subscribeToCalendar = orig;
    delete C.publicCals[HOL];
    C.cals[HOL] = hol;
    reset();
  }
});

test('画面に内部の記号が出ない。名前は文字として出る', () => {
  const { snap } = envSnapshot('2026-12-12');
  const html = ctx.YDashHtml.render(snap, { lastSuccess: '2026-12-12 06:55:00', aiStatus: 'OK', staleMinutes: 5, url: 'https://x/exec' });
  ['確かめること', '今日のチェックイン', '今日のチェックアウト', '明日のチェックイン', '稼働表', '月のまとめ', 'AI はふつうに動いています', '最後にうまく動いた時刻 6:55'].forEach((w) => assert.ok(html.indexOf(w) >= 0, w));
  assert.doesNotMatch(html, /\bR[1-9]\b/);
  assert.doesNotMatch(html, /undefined|NaN|\bnull\b|予約キー|eventId|\[object/);
  assert.doesNotMatch(html, /TN-|SM-|SW-|KM-|YK-|MAIL-|TEL-/);
  const evil = JSON.parse(JSON.stringify(snap));
  evil.todayBox.checkins[0].guest = '<script>alert(1)</script>様';
  evil.innName = '"><img src=x onerror=alert(1)>';
  const h2 = ctx.YDashHtml.render(evil, {});
  assert.doesNotMatch(h2, /<script>alert|<img src=x/);
  assert.match(h2, /&lt;script&gt;alert\(1\)&lt;\/script&gt;様/);
});

test('AI が止まっている・自動の読み込みが止まっているときは見出しで目立たせる', () => {
  const { snap } = envSnapshot('2026-12-12');
  const html = ctx.YDashHtml.render(snap, { lastSuccess: '2026-12-11 22:00:00', aiStatus: '止まっています（AI の前払いの残高がありません（402））', staleMinutes: 540 });
  assert.match(html, /class="st bad"/);
  assert.match(html, /AI が止まっています/);
  assert.match(html, /自動の読み込みが9時間止まっています/);
  assert.match(html, /AI が止まっています: 前払いの残高がありません（402）/);
  assert.match(html, /最後にうまく動いた時刻 12\/11 22:00/);
  const calm = ctx.YDashHtml.render(Object.assign({}, snap, { checks: [] }), { aiStatus: 'OK' });
  assert.match(calm, /いま確かめることはありません/);
});

test('開くと画面が出る。2回目は台帳を読まない。キャッシュが消えたら作り直す', () => {
  sim.setNow(jst('2026-12-12 07:00'));
  ctx.runEvery5Min();
  const out = ctx.doGet({ parameter: {} });
  assert.equal(out.title, '予約の様子');
  const html = out.getContent();
  assert.match(html, /12月12日（土）の様子/);
  assert.match(html, /山田 花子様/);
  const before = sheet('台帳').reads || 0;
  ctx.doGet({ parameter: {} });
  assert.equal(sheet('台帳').reads || 0, before);
  svc.cache.clear();
  ctx.doGet({ parameter: {} });
  assert.ok((sheet('台帳').reads || 0) > before);
});

test('スマホで開いても崩れない: 幅を伝える meta を付け、720px 以下では上の3枚と月のまとめを縦に1列にする', () => {
  sim.setNow(jst('2026-12-12 07:00'));
  const out = ctx.doGet({ parameter: {} });
  // 本物の Web アプリは中身の HTML の meta を使わないので、addMetaTag で付いていること
  assert.deepEqual(plain(out.metas), [['viewport', 'width=device-width, initial-scale=1']]);
  const html = out.getContent();
  const media = /@media \(max-width:720px\)\{([\s\S]*?)\n\}/.exec(html);
  assert.ok(media, 'スマホの幅の指定がない');
  assert.match(media[1], /\.cards\{grid-template-columns:minmax\(0,1fr\)/);
  assert.match(media[1], /\.months\{grid-template-columns:minmax\(0,1fr\)/);
  assert.match(media[1], /\.top\{flex-direction:column/);
  // パソコンの幅では3枚が横に並ぶ（1枚が 300px より狭くなる幅では2枚と1枚に分かれる）
  assert.match(html, /\.cards\{display:grid;grid-template-columns:repeat\(auto-fit,minmax\(min\(300px,100%\),1fr\)\)/);
  // 稼働表は横にスクロールのまま。日付の列と部屋名は止まったまま
  assert.match(html, /\.board-scroll\{max-height:72vh;overflow:auto/);
  assert.match(html, /\.tl \.dc\{[^}]*position:sticky;left:0/);
  assert.match(html, /\.tl \.h\{[^}]*position:sticky;top:0/);
});

test('表示できないときの画面も、スマホの幅で出す', () => {
  const saved = ctx.YDashGas.serve;
  ctx.YDashGas.serve = () => { throw new Error('試しの失敗'); };
  try {
    const out = ctx.doGet({ parameter: {} });
    assert.match(out.getContent(), /いまは表示できません/);
    assert.deepEqual(plain(out.metas), [['viewport', 'width=device-width, initial-scale=1']]);
  } finally {
    ctx.YDashGas.serve = saved;
  }
});

test('日付が変わったら、開いたときに今日のまとめに作り直す', () => {
  sim.setNow(jst('2026-12-13 07:00'));
  const html = ctx.doGet({}).getContent();
  assert.match(html, /12月13日（日）の様子/);
});

test('持ち主だと確かめられたときだけ中身を出す（分からなければ止める）', () => {
  // 本物は、持ち主以外が開くとアドレスが空で返る
  svc.setActiveUser('');
  const empty = ctx.doGet({}).getContent();
  svc.setActiveUser('someone@example.com');
  const other = ctx.doGet({}).getContent();
  svc.setActiveUser('owner@example.com');
  const mine = ctx.doGet({}).getContent();
  assert.match(empty, /この画面は開けません/);
  assert.doesNotMatch(empty, /山田|稼働表/);
  assert.match(other, /この画面は開けません/);
  assert.match(mine, /稼働表/);
});

test('まとめは5分おきの回で、画面に出る項目が変わったときだけ作り直す（手で直した台帳も含む）', () => {
  sim.setNow(jst('2026-12-13 08:00'));
  ctx.runEvery5Min();
  const at1 = svc.script.DASH_AT;
  sim.setNow(jst('2026-12-13 08:05'));
  ctx.runEvery5Min();
  assert.equal(svc.script.DASH_AT, at1);
  const L = sheet('台帳');
  const head = L.data[0];
  const i = L.data.findIndex((row) => row && row[0] === 'KM-10021#R7');
  // メモは画面に出ないので、作り直さない
  L.data[i][head.indexOf('メモ')] = '手で直した';
  sim.setNow(jst('2026-12-13 08:10'));
  ctx.runEvery5Min();
  assert.equal(svc.script.DASH_AT, at1);
  // チェックアウト日を手で直すと作り直す
  L.data[i][head.indexOf('チェックアウト日')] = '2026-12-20';
  L.data[i][head.indexOf('泊数')] = 2;
  sim.setNow(jst('2026-12-13 08:15'));
  ctx.runEvery5Min();
  const at2 = svc.script.DASH_AT;
  assert.notEqual(at2, at1);
  // 電話の予約で「宿研を止めた」に✓を付けると作り直し、知らせから消える
  const j = L.data.findIndex((row) => row && row[0] === 'YK-7781#R6');
  L.data[j][head.indexOf('経路')] = '電話';
  L.data[j][head.indexOf('宿研を止めた')] = false;
  sim.setNow(jst('2026-12-13 08:20'));
  ctx.runEvery5Min();
  const at3 = svc.script.DASH_AT;
  assert.notEqual(at3, at2);
  const page = ctx.doGet({}).getContent();
  assert.match(page, /宿研の在庫を止めていない予約が1件あります/);
  assert.match(page, /<b>宿研の在庫を止めていない予約 1件<\/b>　しおⅡ 中村 健様（1\/22\(金\)〜・電話）/);
  L.data[j][head.indexOf('宿研を止めた')] = true;
  sim.setNow(jst('2026-12-13 08:25'));
  ctx.runEvery5Min();
  assert.notEqual(svc.script.DASH_AT, at3);
  assert.doesNotMatch(ctx.doGet({}).getContent(), /宿研の在庫を止めていない予約/);
});

test('大きな台帳でもキャッシュに入る（日本語はバイトで数え、3万字ずつに分ける）。欠けたら作り直す', () => {
  const { snap } = envSnapshot('2026-12-13');
  const big = JSON.parse(JSON.stringify(snap));
  const longName = '見本山 由紀子さんと同行の皆さま'.repeat(3) + '様';
  big.grid.bars = [];
  big.grid.dates.forEach((d, i) => big.grid.rooms.forEach((r, j) => big.grid.bars.push({ col: j, s: i, e: i + 1, lane: 0, lanes: 1, kind: 'stay', ov: false, head: longName, sub: '2泊・たびねこ予約', hover: longName + ' 12/13（日）〜12/15（火）' })));
  big.grid.floating = big.grid.floating.map(() => ['確認中: ' + longName + '（朝霧かもしれません）']);
  big.todayBox.checkins = Array.from({ length: 9 }, () => ({ time: '15:00', room: '暁', guest: longName, people: '大人2', breakfast: '朝食あり', nights: '2泊', notes: [], request: '絵文字も入る🍵🍵' }));
  const json = JSON.stringify(big);
  assert.ok(Buffer.byteLength(json, 'utf8') > 100000, String(Buffer.byteLength(json, 'utf8')));
  ctx.YDashGas.put(big, 'fp-test');
  const parts = svc.cache.keys().filter((k) => /^DASH_V\d+_\d+$/.test(k));
  assert.ok(parts.length >= 2, String(parts.length));
  assert.deepEqual(plain(ctx.YDashGas.get()), big);
  // 分けた1つが欠けたら、使わずに作り直す
  svc.cache.drop(parts[0]);
  assert.equal(ctx.YDashGas.get(), null);
  const html = ctx.doGet({}).getContent();
  assert.match(html, /12月13日（日）の様子/);
  // 絵文字（2つで1字の文字）を分け目で割らない
  const s = 'あ'.repeat(29999) + '🍵' + 'い'.repeat(10);
  const chunks = plain(ctx.YDashGas.split(s));
  assert.equal(chunks.join(''), s);
  assert.ok(chunks.every((c) => !/[\uD800-\uDBFF]$/.test(c)));
});

test('作り直しに失敗したら、見出しに「新しくできていません」と出す。作れたら消える', () => {
  sim.setNow(jst('2026-12-14 07:00'));
  ctx.runEvery5Min();
  const okHtml = ctx.doGet({}).getContent();
  assert.doesNotMatch(okHtml, /新しくできていません/);
  const L = sheet('台帳');
  const head = L.data[0];
  const i = L.data.findIndex((row) => row && row[0] === 'KM-10044#R8');
  L.data[i][head.indexOf('氏名')] = 'チェン ウェイ';
  svc.cache.failNext(1);
  sim.setNow(jst('2026-12-14 07:05'));
  ctx.runEvery5Min();
  assert.match(svc.script.DASH_ERROR, /まとめの作り直し/);
  const bad = ctx.doGet({}).getContent();
  assert.match(bad, /画面の中身を新しくできていません（7:00 の台帳のままです）/);
  sim.setNow(jst('2026-12-14 07:10'));
  ctx.runEvery5Min();
  assert.equal(svc.script.DASH_ERROR, undefined);
  // 11/27 から: 「この画面は ◯ の台帳から作りました」の代わりに、開いたままで新しくなることと確かめた時刻を出す
  const fixed = ctx.doGet({}).getContent();
  assert.match(fixed, /開いたままで新しくなります（<span id="checked">7:10<\/span> に確かめました）/);
  assert.doesNotMatch(fixed, /新しくできていません/);
});

test('【要確認】の理由の文に内部の記号があっても、画面にはお名前と日付だけを出す', () => {
  const { snap } = envSnapshot('2026-12-14');
  const e = ctx.YMain.env();
  const reviews = e.reviews.rows.map((r) => Object.assign({}, r, {
    reason: '2回読んで食い違った（1回目: new TN-240581 2026-12-12〜2026-12-14 R1 ／ 2回目: change TN-240581 2026-12-12〜2026-12-15 R2）'
  }));
  const s2 = plain(ctx.YDash.snapshot({ today: '2026-12-14', builtAt: '2026-12-14 07:00:00', innName: 'x', rows: e.ledger.rows, reviews, rooms: e.rooms, stockPending: [], ledgerProblems: [{ key: 'KM-10021#R7', row: 9, guest: '', kind: 'date' }], pendingRetries: 0, links: {}, days: 30 }));
  const html = ctx.YDashHtml.render(s2, { aiStatus: 'OK' });
  assert.doesNotMatch(html, /\bR[1-8]\b|\bnew\b|\bchange\b|TN-|KM-|#R/);
  assert.match(html, /加藤 隆様 1\/8（金）から/);
  assert.match(html, /台帳の9行目（お名前なし）の日付が読めません。カレンダーの予定は残していますが、稼働表には出ていません/);
  assert.ok(snap.checks.length > 0);
});

test('まとめのどの文字に記号を入れても、HTML として解釈されない', () => {
  const { snap } = envSnapshot('2026-12-14');
  const bad = '<i>"\'&';
  // 形を決める欄（kind）だけはそのままにして、中身の文字の欄すべてに記号を入れる
  const poison = (v) => (typeof v === 'string' ? (/^#[0-9a-f]{6}$/i.test(v) ? v : v + bad) : Array.isArray(v) ? v.map(poison) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'kind' ? x : poison(x)])) : v);
  const html = ctx.YDashHtml.render(poison(snap), { aiStatus: 'OK' + bad, lastSuccess: '2026-12-14 07:00:00', url: 'https://x/exec' + bad, dashError: 'x' });
  assert.doesNotMatch(html, /<i>/);
  assert.match(html, /&lt;i&gt;&quot;&#39;&amp;/);
});

test('稼働表: 今日より前に来た連泊は、いちばん上の行から「…」付きで帯を出す。30日より先の重なりは見方を添える', () => {
  const { snap } = envSnapshot('2026-12-27');
  const g = snap.grid;
  const c = g.bars.find((b) => b.col === g.rooms.findIndex((r) => r.name === '若草') && b.s === 0);
  assert.equal(c.head, '…渡辺 大輔様 3名');
  assert.equal(c.e, 1, '12/28 にチェックアウト');
  const far = ctx.YDash.snapshot({
    today: '2026-11-20', builtAt: '2026-11-20 07:00:00', innName: 'x', rooms: ctx.YMain.env().rooms, reviews: [], yado: { stop: [], reopen: [] }, ledgerProblems: [], pendingRetries: 0, links: {}, days: 90,
    rows: [
      { key: 'A#R1', status: '確定', roomId: 'R1', roomName: '暁', guest: '甲', checkin: '2027-01-10', checkout: '2027-01-11' },
      { key: 'B#R1', status: '確定', roomId: 'R1', roomName: '暁', guest: '', checkin: '2027-01-10', checkout: '2027-01-11' }
    ]
  });
  const t = plain(far).checks.map((x) => x.text).join('\n');
  assert.match(t, /甲様（経路が分からない） と お名前なし（経路が分からない）/);
  assert.match(t, /稼働表は「60日」「90日」にすると見えます/);
});

test('「最新にする」を押すと、手で直した台帳がすぐ画面に出る', () => {
  sim.setNow(jst('2026-12-14 08:00'));
  ctx.YSheets.setSetting('ダッシュボードのURL', 'https://script.google.com/macros/s/DEPLOYED_1/exec');
  ctx.runEvery5Min();
  const L = sheet('台帳');
  const head = L.data[0];
  const i = L.data.findIndex((row) => row && row[0] === 'KM-10021#R7');
  L.data[i][head.indexOf('氏名')] = '小林 美咲子';
  assert.doesNotMatch(ctx.doGet({}).getContent(), /小林 美咲子/);
  assert.match(ctx.doGet({ parameter: { r: '1' } }).getContent(), /小林 美咲子/);
  // ScriptApp.getService().getUrl()（公開した版でないことがある）ではなく、設定シートの URL を使う
  assert.match(ctx.doGet({}).getContent(), /href="https:\/\/script\.google\.com\/macros\/s\/DEPLOYED_1\/exec\?r=1"/);
  assert.doesNotMatch(ctx.doGet({}).getContent(), /TEST\/exec/);
});

test('ダッシュボードの URL は、公開した Web アプリの形のものだけを使う', () => {
  const S = (v) => { ctx.YSheets.setSetting('ダッシュボードのURL', v); return ctx.YSheets.readSettings().dashUrl; };
  assert.equal(S('https://script.google.com/macros/s/AKfy_c-1/exec'), 'https://script.google.com/macros/s/AKfy_c-1/exec');
  assert.equal(S(' https://script.google.com/a/example.com/macros/s/AK1/exec '), 'https://script.google.com/a/example.com/macros/s/AK1/exec');
  // Google Workspace で公開したときの形（12/2）
  assert.equal(S('https://script.google.com/a/macros/example.co.jp/s/AKfy_c-1/exec'), 'https://script.google.com/a/macros/example.co.jp/s/AKfy_c-1/exec');
  assert.equal(S('https://script.google.com/a/macros/example.co.jp/s/AK1/exec?x=1'), '');
  assert.equal(S('https://script.google.com/a/macros/ex ample.jp/s/AK1/exec'), '');
  assert.equal(S('https://script.google.com/macros/s/AK1/dev'), '');
  assert.equal(S('https://evil.example/macros/s/AK1/exec'), '');
  assert.equal(S('javascript:alert(1)'), '');
  S('https://script.google.com/macros/s/DEPLOYED_1/exec');
});

test('開いたままで新しくなる（11/27）: 1分ごとの問い合わせは、表が作り直されたときだけ目印が変わり、入れ替える中身を返す', () => {
  sim.setNow(jst('2026-12-15 07:00'));
  ctx.runEvery5Min();
  const page = ctx.doGet({}).getContent();
  assert.match(page, /<body><div id="app"><div class="wrap">/);
  assert.match(page, /google\.script\.run/);
  assert.match(page, /\.dashPoll\(C\.stamp\)/);
  assert.match(page, /setInterval\(poll,60000\)/);
  const stamp = JSON.parse(page.match(/var C=(\{[^}]*\})/)[1]).stamp;
  const r1 = plain(ctx.dashPoll(stamp));
  assert.equal(r1.ok, true);
  assert.equal(r1.stamp, stamp, '台帳が変わっていなければ目印は同じ（入れ替えない）');
  assert.equal(r1.stopped, false);
  assert.equal(r1.last, '7:00');
  assert.equal(r1.stale, '');
  // 5分おきの回で台帳の変化を拾うと、目印が変わり、入れ替える中身に新しい名前が入る
  const L = sheet('台帳');
  const head = L.data[0];
  const i = L.data.findIndex((row) => row && row[0] === 'KM-10021#R7');
  L.data[i][head.indexOf('氏名')] = '開いたまま 太郎';
  sim.setNow(jst('2026-12-15 07:05'));
  ctx.runEvery5Min();
  const r2 = plain(ctx.dashPoll(stamp));
  assert.notEqual(r2.stamp, stamp);
  const f = plain(ctx.dashFragment());
  assert.equal(f.ok, true);
  assert.equal(f.stamp, r2.stamp);
  assert.match(f.html, /^<div class="wrap">/);
  assert.match(f.html, /開いたまま 太郎/);
  assert.doesNotMatch(f.html, /<script|<html/, '入れ替えるのは中身だけ');
  // 自動の読み込みが止まっていれば、問い合わせの答えで見出しの赤い字を出す
  sim.setNow(jst('2026-12-15 08:00'));
  assert.equal(plain(ctx.dashPoll(r2.stamp)).stale, '自動の読み込みが55分止まっています');
  L.data[i][head.indexOf('氏名')] = '小林 美咲';
});

test('開いたままの問い合わせも、持ち主でなければ何も返さない', () => {
  svc.setActiveUser('other@example.com');
  try {
    assert.deepEqual(plain(ctx.dashPoll('')), { ok: false });
    assert.deepEqual(plain(ctx.dashFragment()), { ok: false });
  } finally {
    svc.setActiveUser('owner@example.com');
  }
});

test('見出しが変わって止まっているときは、問い合わせで止まっていると返し、止まっている画面にする。止まっている画面も開いたままで直れば戻る', () => {
  svc.script.HEADER_PROBLEM = '台帳の1行目（見出しの行）が、仕組みが使う形と違っています。\n・S列: 「宿研を止めた」が「x」になっています';
  try {
    assert.equal(plain(ctx.dashPoll('')).stopped, true);
    const f = plain(ctx.dashFragment());
    assert.equal(f.stopped, true);
    assert.match(f.html, /いまは止まっています/);
    assert.match(f.html, /S列: 「宿研を止めた」が「x」になっています/);
    const page = ctx.doGet({}).getContent();
    assert.match(page, /<div id="app">/);
    assert.match(page, /"stopped":true/);
    assert.match(page, /\.dashPoll\(C\.stamp\)/, '止まっている画面も問い合わせを続ける（直れば表に戻る）');
  } finally {
    delete svc.script.HEADER_PROBLEM;
  }
  assert.equal(plain(ctx.dashPoll('')).stopped, false);
  assert.match(plain(ctx.dashFragment()).html, /稼働表/);
});

// ---- 月のまとめの売上（数とお名前は架空） ----

const SALES_TOUS = ['暁', '朝霧', '若草', '雫', 'しお', '蘭', '桐', 'ひなた'];
/** 予約サイトの分（YSales.monthOf の返す形） */
function siteMonth(key, o) {
  const [y, m] = key.split('-').map(Number);
  return Object.assign({
    key, y, m, state: 'ok', startDay: '', sales: 300000, roomNights: 10, bookings: 6,
    bySite: [{ name: '楽天トラベル', amount: 200000, count: 4 }, { name: '一休', amount: 100000, count: 2 }],
    byTou: SALES_TOUS.map((name) => ({ name, amount: name === '暁' ? 200000 : name === '若草' ? 100000 : 0, count: 0 })),
    unknownTou: { amount: 0, count: 0 }, unknownStatus: 0, directRows: 0,
    files: 4, expected: 4, short: false, fileDays: [{ issued: '2026-12-01', added: '2026-12-03' }, { issued: '2026-12-02', added: '2026-12-03' }],
    earlyFiles: 0, badRows: 0, noTimeRows: 0
  }, o || {});
}
/** 11月の電話など: フォームの予約（料金あり・空）と、経路が「メール」の予約 */
const SALES_ROWS = [
  { key: 'TEL-1#R2', status: '確定', roomId: 'R2', roomName: '朝霧', guest: '架空 一子', channel: '電話', source: 'FORM-d1', checkin: '2026-11-05', checkout: '2026-11-06', adults: 2, children: 0, amount: '10,000' },
  { key: 'TEL-2#R9', status: '確定', roomId: 'R9', roomName: 'ひなた', guest: '架空 二郎', channel: '電話', source: 'FORM-d2', checkin: '2026-11-07', checkout: '2026-11-08', adults: 2, children: 0, amount: '' },
  { key: 'MAIL-3#R7', status: '確定', roomId: 'R7', roomName: '蘭', guest: '架空 三恵', channel: 'メール', source: 'm-3', checkin: '2026-11-09', checkout: '2026-11-10', adults: 2, children: 0, amount: 9000 }
];
function salesSnap(o) {
  return plain(ctx.YDash.snapshot(Object.assign({
    today: '2026-12-12', builtAt: '2026-12-12 07:00:00', innName: '見本の宿', rooms: ctx.YMain.env().rooms, reviews: [], ledgerProblems: [], pendingRetries: 0,
    links: {}, days: 30, rows: SALES_ROWS, yado: { stop: [], reopen: [] }, holidays: []
  }, o || {})));
}
/** カードの売上の段（月ごとの売上の一覧は除く） */
function salesPart(html, label) {
  const start = html.indexOf('<div class="card"><h3>' + label);
  assert.ok(start >= 0, label + ' のカードがない');
  const rest = html.slice(start + 1);
  const end = rest.indexOf('<div class="card');
  const m = /<div class="sales">[\s\S]*?<\/div>/.exec(end >= 0 ? rest.slice(0, end) : rest);
  return m ? m[0] : '';
}

test('月のまとめの売上: 出せる月は、棟ごとの稼働率と経路の帯の間に売上・単価・棟ごとの売上・予約サイトごと・小さい字（棒や決まった幅は使わない）', () => {
  const snap = salesSnap({ sales: { '2026-11': siteMonth('2026-11') } });
  const nov = snap.months[1].sales;
  assert.deepEqual([nov.state, nov.current, nov.total, nov.breakdown, nov.unit], ['ok', false, '310,000円', '（予約サイト 300,000円・電話など 10,000円）', '28,182円']);
  assert.equal(nov.tou, '暁 200,000・朝霧 10,000・若草 100,000・雫 0・しお 0・蘭 0・桐 0・ひなた 0');
  assert.equal(nov.site, '楽天トラベル 200,000・一休 100,000');
  const html = ctx.YDashHtml.render(snap, { aiStatus: 'OK' });
  const part = salesPart(html, '2026年11月');
  assert.equal(part, '<div class="sales"><p class="s1">売上 <b>310,000円</b>（予約サイト 300,000円・電話など 10,000円）</p>' +
    '<p>1室1泊の単価 28,182円</p><p>棟ごとの売上: 暁 200,000・朝霧 10,000・若草 100,000・雫 0・しお 0・蘭 0・桐 0・ひなた 0</p>' +
    '<p>予約サイトごと: 楽天トラベル 200,000・一休 100,000</p>' +
    '<p class="direct">もとにした予約者一覧 4本（12/3 に入れた分）・料金の入っていない電話など 1件・経路が分からない予約 1件（売上に入れていません）・チェックインの月で数えています</p></div>');
  // 置き場所: 棟ごとの稼働率 → 売上 → 経路の帯
  const card = html.split('<div class="card"><h3>2026年11月')[1];
  assert.ok(card.indexOf('棟ごとの稼働率') < card.indexOf('<div class="sales">') && card.indexOf('<div class="sales">') < card.indexOf('<div class="stack">'));
  assert.doesNotMatch(part, /gauge|stack|width:|style=/);
  assert.doesNotMatch(html, /undefined|NaN|\bnull\b|\[object|FORM-|TEL-|架空/);
});

test('月のまとめの売上: まだの月は、今月は「来月のはじめに…」、先月は「先月の予約者一覧をフォルダに入れると出ます」とフォルダを開くリンク', () => {
  const folder = 'https://drive.google.com/drive/folders/FOLDER_1?authuser=owner%40example.com';
  const snap = salesSnap({ sales: {}, links: { salesFolder: folder } });
  assert.deepEqual(snap.months.map((m) => [m.sales.state, m.sales.current]), [['まだ', true], ['まだ', false]]);
  const html = ctx.YDashHtml.render(snap, { aiStatus: 'OK' });
  assert.equal(salesPart(html, '2026年12月'), '<div class="sales"><p class="none">売上は、来月のはじめに予約者一覧を入れると出ます</p></div>');
  assert.equal(salesPart(html, '2026年11月'), '<div class="sales"><p class="none">先月の予約者一覧をフォルダに入れると出ます（夜2時に読みます） ' +
    '<a href="https://drive.google.com/drive/folders/FOLDER_1?authuser=owner%40example.com" target="_blank" rel="noopener">予約者一覧のフォルダを開く</a></p></div>');
  // フォルダの URL がなければリンクは付けない。予約のない月でも売上の段は出す
  const bare = ctx.YDashHtml.render(salesSnap({ sales: {}, rows: [] }), { aiStatus: 'OK' });
  assert.match(bare, /<p class="none">この月の予約はまだありません<\/p><div class="sales"><p class="none">先月の予約者一覧をフォルダに入れると出ます（夜2時に読みます）<\/p><\/div>/);
  assert.doesNotMatch(bare, /予約者一覧のフォルダを開く/);
  // 出せる月がなければ、月ごとの売上の一覧は出さない
  assert.equal(snap.monthList.hasSales, false);
  assert.doesNotMatch(html, /月ごとの売上/);
});

test('月のまとめの売上: 本数が少ない月は赤い字。月末より前の一覧と予約者一覧の知らせもこの段に（知らせは先月のカード）。12月〜3月だけ注', () => {
  const notes = ['読めない一覧があります: 予約者一覧_20261201 (1).csv（見出しに 宿泊支払額 がありません）'];
  const snap = salesSnap({ since: '2026-11-03', sales: { '2026-11': siteMonth('2026-11', { files: 3, short: true, earlyFiles: 1, startDay: '2026-11-03' }) }, salesNotes: notes.concat(['', null]) });
  const html = ctx.YDashHtml.render(snap, { aiStatus: 'OK' });
  const nov = salesPart(html, '2026年11月');
  assert.match(nov, /<p class="direct"><span class="short">もとにした予約者一覧 3本（いつもは4本）<\/span>・12\/3 に入れた分・料金の入っていない電話など 1件/);
  assert.match(nov, /<p class="direct warn">1本は月末より前に出した一覧なので使っていません<\/p>/);
  assert.match(nov, /<p class="direct warn">読めない一覧があります: 予約者一覧_20261201 \(1\)\.csv（見出しに 宿泊支払額 がありません）<\/p>/);
  assert.match(nov, /<p class="direct">入れる前に受けた予約は台帳にないので、稼働率と電話などの売上は低めに出ます。11月は3日からです。<\/p><\/div>$/);
  const dec = salesPart(html, '2026年12月');
  assert.doesNotMatch(dec, /読めない一覧/, '知らせは1か所だけ');
  assert.match(dec, /<p class="direct">入れる前に受けた予約は台帳にないので、稼働率と電話などの売上は低めに出ます。<\/p>/);
  assert.deepEqual(snap.months[1].sales.notes, notes);
  // 先月が入れる前の月なら、知らせは今月のカードに出す
  const s2 = salesSnap({ since: '2026-12-05', sales: {}, salesNotes: notes });
  assert.equal(s2.months[1].before, true);
  assert.deepEqual(s2.months[0].sales.notes, notes);
  assert.match(ctx.YDashHtml.render(s2, { aiStatus: 'OK' }), /<h3>2026年11月<\/h3><p class="none">この仕組みを入れる前の月です<\/p><\/div>/);
  // 4月からは注を出さない
  const apr = salesSnap({ today: '2027-04-12', since: '2026-12-17', sales: {} });
  assert.deepEqual(apr.months.map((m) => m.sales.low !== ''), [false, true]);
});

test('月ごとの売上の一覧: 出せる月が1つでもあるときだけ「月ごとの稼働率」の下に出す。列は 月・売上・単価・うち電話など・8棟・棟が分からない。まだの月は「まだ」', () => {
  const sales = {
    '2026-10': siteMonth('2026-10', { startDay: '2026-10-05', unknownTou: { amount: 5000, count: 1 }, sales: 305000 }),
    '2026-11': siteMonth('2026-11', { files: 3, short: true })
  };
  const snap = salesSnap({ since: '2026-10-05', sales });
  const ml = snap.monthList;
  assert.deepEqual(ml.salesNames, SALES_TOUS);
  assert.equal(ml.hasSales, true);
  assert.deepEqual(ml.rows.map((r) => [r.label, r.sales.state]), [['2026年10月', 'ok'], ['2026年11月', 'ok'], ['2026年12月', 'まだ']]);
  assert.deepEqual(ml.rows[1].sales, { state: 'ok', short: true, files: '3本（いつもは4本）', total: '310,000', unit: '28,182', phone: '10,000',
    tous: ['200,000', '10,000', '100,000', '0', '0', '0', '0', '0'], unknownTou: '0' });
  const html = ctx.YDashHtml.render(snap, { aiStatus: 'OK' });
  assert.ok(html.indexOf('<h3>月ごとの稼働率</h3>') < html.indexOf('<h3>月ごとの売上</h3>'));
  assert.match(html, /<h3>月ごとの売上<\/h3><p class="mhint">左右にずらすと、棟ごとの売上が見えます<\/p>/);
  assert.match(html, /<thead><tr><th class="mo">月<\/th><th>売上<\/th><th>1室1泊の単価<\/th><th>うち電話など<\/th><th>暁<\/th><th>朝霧<\/th><th>若草<\/th><th>雫<\/th><th>しお<\/th><th>蘭<\/th><th>桐<\/th><th>ひなた<\/th><th>棟が分からない<\/th><\/tr><\/thead>/);
  assert.match(html, /<tr><th class="mo">2026年10月<small>10\/5から<\/small><\/th><td class="all">305,000<\/td><td>30,500<\/td><td>0<\/td><td>200,000<\/td><td>0<\/td><td>100,000<\/td>(<td>0<\/td>){5}<td>5,000<\/td><\/tr>/);
  assert.match(html, /<tr><th class="mo">2026年11月<small><span class="short">3本（いつもは4本）<\/span><\/small><\/th><td class="all">310,000<\/td>/);
  assert.match(html, /<tr><th class="mo">2026年12月<small>今月<\/small><\/th><td class="all">まだ<\/td>(<td><\/td>){11}<\/tr>/);
  assert.match(html, /金額は円（税込）です。/);
  assert.match(html, /この仕組みを入れた日（10\/5）より前に受けた電話などの予約は台帳にないので/);
  assert.doesNotMatch(html, /undefined|NaN|\bnull\b/);
});

test('売上を渡さないときは、月のまとめに売上の段も、月ごとの売上の一覧も出ない（画面の版は 8）', () => {
  // GAS の側は、設定「月のまとめに売上を出す」がいいえなら売上を渡さない（12/9）
  ctx.YSheets.setSetting('月のまとめに売上を出す', 'いいえ');
  let snap;
  try { snap = envSnapshot('2026-12-12').snap; } finally { ctx.YSheets.setSetting('月のまとめに売上を出す', 'はい'); }
  assert.equal(snap.version, 8);
  assert.equal(ctx.YDash.VERSION, 8);
  assert.deepEqual(snap.months.map((m) => m.sales), [null, null]);
  assert.equal(snap.monthList.hasSales, false);
  assert.deepEqual(snap.monthList.salesNames, []);
  const html = ctx.YDashHtml.render(snap, { aiStatus: 'OK' });
  assert.doesNotMatch(html, /class="sales"|月ごとの売上|予約者一覧/);
});

test('画面の指紋: 台帳の金額だけ直しても変わる（料金を直したとき画面が古いまま残らない）。メモは今のまま入れない。売上を読んだ印も入る', () => {
  const rows = SALES_ROWS.map((r) => Object.assign({ memo: '' }, r));
  const fp = (rs, extra) => ctx.YDash.fingerprint(rs, [], 0, extra);
  const base = fp(rows);
  assert.notEqual(fp(rows.map((r, i) => (i ? r : Object.assign({}, r, { amount: '12,000' })))), base);
  assert.equal(fp(rows.map((r, i) => (i ? r : Object.assign({}, r, { memo: '手で直した' })))), base);
  const ex = { rooms: 'x', inn: 'y', aki: '' };
  assert.notEqual(fp(rows, Object.assign({ sales: '2026-12-09 02:00|0' }, ex)), fp(rows, ex));
});

test('売上の文字に記号を入れても HTML として解釈されない。数の欠けた予約サイトの分でも NaN などが出ない', () => {
  const evil = siteMonth('2026-11', { bySite: [{ name: '<img src=x onerror=alert(1)>', amount: 1000, count: 1 }], byTou: [{ name: '"><b>棟', amount: 1000, count: 1 }] });
  const snap = salesSnap({ sales: { '2026-11': evil }, salesNotes: ['<script>alert(1)</script>'], links: { salesFolder: 'https://drive.google.com/x?a="><script>' } });
  const html = ctx.YDashHtml.render(snap, { aiStatus: 'OK' });
  assert.doesNotMatch(html, /<img src=x|<script>alert|"><b>棟|"><script>/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt; 1,000/);
  const bad = '<q9>"\'&';
  const poison = (v) => (typeof v === 'string' ? (/^#[0-9a-f]{6}$/i.test(v) ? v : v + bad) : Array.isArray(v) ? v.map(poison) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'kind' ? x : poison(x)])) : v);
  const p = JSON.parse(JSON.stringify(snap));
  p.months[1].sales = poison(p.months[1].sales);
  p.months[1].sales.state = 'ok';
  p.monthList.rows = poison(p.monthList.rows);
  p.monthList.rows.forEach((r) => { if (r.sales) r.sales.state = 'ok'; });
  const h2 = ctx.YDashHtml.render(p, { aiStatus: 'OK' });
  assert.doesNotMatch(h2, /<q9>/);
  assert.match(h2, /&lt;q9&gt;&quot;/);
  // 数の欠けた予約サイトの分（1本・中身なし）
  const holes = ctx.YDashHtml.render(salesSnap({ sales: { '2026-11': { key: '2026-11', state: 'ok', files: 1 } } }), { aiStatus: 'OK' });
  assert.match(holes, /売上 <b>10,000円<\/b>（予約サイト 0円・電話など 10,000円）/);
  assert.doesNotMatch(holes, /undefined|NaN|\bnull\b|\[object/);
});

// ---- 12/9 の見直しの指摘（売上の段の守り・知らせ・今月の「月末より前」。数と予約番号は架空） ----

test('保存した月の数の形が崩れていても、画面は止まらない（null の項目・並びでない値・読むと止まる値）。止まった月は売上の段なしで出す', () => {
  const broken = [
    siteMonth('2026-11', { bySite: [null, { name: '一休', amount: 100000, count: 2 }] }),
    siteMonth('2026-11', { byTou: [null, { name: '暁', amount: 200000, count: 4 }, { amount: 5000, count: 1 }] }),
    siteMonth('2026-11', { fileDays: [null, 'x'] }),
    siteMonth('2026-11', { byTou: '暁 200000', unknownTou: 'x', bySite: 'abc', fileDays: {} }),
    siteMonth('2026-11', { bySite: [{ name: { a: 1 }, amount: 1000, count: 1 }] }),
    'abc', null, [siteMonth('2026-11')]
  ];
  for (const s of broken) {
    const snap = salesSnap({ sales: { '2026-11': s } });
    const html = ctx.YDashHtml.render(snap, { aiStatus: 'OK' });
    assert.match(html, /<div class="card"><h3>2026年11月/);
    assert.doesNotMatch(html, /undefined|NaN|\bnull\b|\[object/, JSON.stringify(s));
  }
  // 読むと止まる値（いちばん悪い形）: 11月のカードは売上の段なし。今月のカードと稼働率の一覧はそのまま。知らせは今月のカードに
  const note = '予約者一覧のフォルダが共有されています。お名前が入るので共有を外してください';
  const boom = { key: '2026-11', get state() { throw new Error('こわれた値'); } };
  const snap = salesSnap({ sales: { '2026-11': boom }, salesNotes: [note] });
  assert.equal(snap.months[1].sales, null);
  assert.equal(snap.months[0].sales.state, 'まだ');
  assert.deepEqual(snap.months[0].sales.notes, [note]);
  assert.deepEqual(snap.monthList.rows.map((r) => r.sales && r.sales.state), [null, 'まだ']);
  const html = ctx.YDashHtml.render(snap, { aiStatus: 'OK' });
  assert.equal(salesPart(html, '2026年11月'), '');
  assert.match(html, /月ごとの稼働率/);
  assert.doesNotMatch(html, /こわれた値|undefined|NaN|\bnull\b/);
});

test('画面の売上の段や月ごとの売上の一覧を作る所で止まっても、カードと稼働率の一覧は売上なしで出す', () => {
  const { loadGas } = require('./load_gas.js');
  const c2 = loadGas({});
  const rooms = c2.YSheets.ROOM_DEFAULTS.map((r) => ({ id: r[0], name: r[1], aliases: r[2], capacity: r[3] }));
  // 中の関数が止まる形をわざと作る（この試しだけの別の読み込み）
  c2.YReports.touText = () => { throw new Error('x'); };
  c2.YReports.touNames = () => { throw new Error('x'); };
  const snap = plain(c2.YDash.snapshot({
    today: '2026-12-12', builtAt: '2026-12-12 07:00:00', innName: '見本の宿', rooms, reviews: [], ledgerProblems: [], pendingRetries: 0,
    links: {}, days: 30, rows: SALES_ROWS, yado: { stop: [], reopen: [] }, holidays: [], sales: { '2026-11': siteMonth('2026-11') }
  }));
  assert.equal(snap.months[1].sales, null);
  assert.equal(snap.months[0].sales.state, 'まだ');
  assert.deepEqual(snap.monthList.rows.map((r) => [r.label, r.sales]), [['2026年11月', null], ['2026年12月', null]]);
  assert.deepEqual([snap.monthList.salesNames, snap.monthList.hasSales], [[], false]);
  const html = c2.YDashHtml.render(snap, { aiStatus: 'OK' });
  assert.match(html, /<h3>月ごとの稼働率<\/h3>/);
  assert.doesNotMatch(html, /月ごとの売上|undefined|NaN|\bnull\b/);
});

test('画面の予約者一覧の知らせも文字の物だけ出す（null・0・オブジェクト・並び・空白は出さない）', () => {
  const note = '読めない一覧があります: 予約者一覧_20261202.csv（見出しが見つかりません（文字コードか形の違う一覧かもしれません））';
  const snap = salesSnap({ sales: {}, salesNotes: [null, undefined, 0, {}, '  ', note, ['x'], true] });
  assert.deepEqual(snap.months[1].sales.notes, [note]);
  const html = ctx.YDashHtml.render(snap, { aiStatus: 'OK' });
  assert.doesNotMatch(html, /\[object|<p class="direct warn">(0|true|x)<\/p>/);
  assert.deepEqual(salesSnap({ sales: {}, salesNotes: 'abc' }).months[1].sales.notes, []);
});

test('今月のカードに「月末より前に出した一覧」は出ない（12/9 に、12/1・12/2 に出した11月の一覧を入れたとき）', () => {
  const S = ctx.YSales;
  const reader = S.readerOf(ctx.YMain.env().rooms);
  const head = ['予約番号', '状態', 'チェックイン日', 'サイト', '泊数', '客室', '宿泊支払額', '部屋タイプ', '予約日'];
  const csv = (rows) => [head].concat(rows).map((r) => r.join(',')).join('\r\n') + '\r\n';
  const f1 = S.readFile(csv([['T-81001', '予約', '2026/11/05', '楽天トラベル', '1', '1', '30000', '【暁】一棟貸し', '2026/10/01 10:00']]),
    { id: 'a', name: '予約者一覧_20261201.csv', created: '2026-12-03 09:00', updated: '2026-12-03 09:00' }, reader);
  const f2 = S.readFile(csv([['T-81002', '予約', '2026/11/20', '一休', '2', '1', '50000', '【しお】一棟', '2026/10/02 10:00']]),
    { id: 'b', name: '予約者一覧_20261202.csv', created: '2026-12-03 09:10', updated: '2026-12-03 09:10' }, reader);
  const opts = { reader, expected: 2, today: '2026-12-09' };
  const sales = { '2026-11': plain(S.monthOf([f1, f2], 2026, 11, opts)), '2026-12': plain(S.monthOf([f1, f2], 2026, 12, opts)) };
  assert.deepEqual([sales['2026-11'].state, sales['2026-11'].sales, sales['2026-11'].earlyFiles], ['ok', 80000, 0]);
  assert.deepEqual([sales['2026-12'].state, sales['2026-12'].earlyFiles], ['まだ', 0]);
  const snap = salesSnap({ today: '2026-12-09', sales });
  assert.equal(snap.months[0].sales.early, '');
  const html = ctx.YDashHtml.render(snap, { aiStatus: 'OK' });
  assert.equal(salesPart(html, '2026年12月'), '<div class="sales"><p class="none">売上は、来月のはじめに予約者一覧を入れると出ます</p></div>');
  assert.match(salesPart(html, '2026年11月'), /売上 <b>90,000円<\/b>（予約サイト 80,000円・電話など 10,000円）/);
  assert.doesNotMatch(html, /月末より前|T-8100/);
});

test('今月のカードには、月の数に「月末より前」の数が入っていても出さない（GAS の側が monthOf に今日を渡し忘れたとき）。先月のカードには出す', () => {
  const sales = { '2026-11': siteMonth('2026-11', { earlyFiles: 1 }), '2026-12': siteMonth('2026-12', { state: 'まだ', files: 0, earlyFiles: 2, fileDays: [] }) };
  const snap = salesSnap({ sales });
  assert.deepEqual(snap.months.map((m) => [m.sales.current, m.sales.early]), [[true, ''], [false, '1本は月末より前に出した一覧なので使っていません']]);
  const html = ctx.YDashHtml.render(snap, { aiStatus: 'OK' });
  assert.doesNotMatch(salesPart(html, '2026年12月'), /月末より前/);
  assert.match(salesPart(html, '2026年11月'), /<p class="direct warn">1本は月末より前に出した一覧なので使っていません<\/p>/);
});
