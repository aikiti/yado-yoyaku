/**
 * 時刻を「:」なしで打ったとき（「1700」など）と、設定・部屋・消耗品の数を全角や「日」つきで打ったとき（12/23 に直した）。
 * 偽物のシート・Gmail・カレンダーで通す。
 * - 台帳: 予定・朝のメール・清掃用が、「17:00」と打ったときと同じになる。シートの字は書き換えない
 * - 【要確認】: 仮の予定も、登録したあとの台帳と予定も、打った時刻になる
 * - 時刻に決まらない字（「夕方」「1790」「5」など）の扱いは前と同じ（予定は「書いていないとき」の時刻・朝のメールは打った字のまま）
 * - 設定: 「チェックイン時刻（書いていないとき）」「毎朝の一覧の時刻」と日数。部屋の定員と並び順。消耗品の数
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { plain } = require('./load_gas.js');
const { simulate, jst } = require('./sim.js');

/** 12/12 9:00 まで読んだ所から始める */
const start = () => {
  const s = simulate();
  s.setNow(jst('2026-12-12 09:00'));
  s.ctx.runEvery5Min();
  const sheet = (n) => s.svc.ss.getSheetByName(n);
  const colOf = (n, h) => { const i = sheet(n).data[0].indexOf(h); assert.ok(i >= 0, n + 'の「' + h + '」'); return i; };
  return {
    s, sheet, colOf,
    tick: () => { s.setNow(s.getNow() + 5 * 60000); s.ctx.runEvery5Min(); },
    eventOf: (id) => { const e = s.svc.calendar.live().find((x) => x.id === id); return e && plain({ title: e.title, description: e.description, start: +e.start, end: +e.end }); }
  };
};
/** これから泊まる、1部屋だけの確定の行（清掃用の14日のうち） */
const oneRow = (w) => {
  const L = w.sheet('台帳'), c = (h) => w.colOf('台帳', h);
  const keyOf = (r) => String(r[c('予約キー')]).split('#')[0];
  const i = L.data.findIndex((r, k) => k > 0 && r && r[c('状態')] === '確定' && String(r[c('チェックイン日')]) >= '2026-12-14' && String(r[c('チェックイン日')]) <= '2026-12-24' &&
    L.data.filter((x, m) => m > 0 && x && keyOf(x) === keyOf(r)).length === 1);
  assert.ok(i > 0, 'これから泊まる行がある');
  return { row: L.data[i], c };
};
/** 朝のメールの、この予約の行 */
const morningLine = (w, row, c) => {
  const keep = w.s.getNow(), n = w.s.svc.gmail.sent.length;
  w.s.setNow(jst(String(row[c('チェックイン日')]) + ' 06:00'));
  w.s.ctx.morningReport();
  w.s.setNow(keep);
  const name = String(row[c('氏名')]).split(/[ 　]/)[0];
  const line = String(w.s.svc.gmail.sent.slice(n).pop().body).split('\n').find((x) => x.includes(name));
  assert.ok(line, '朝のメールにこの予約の行がある');
  return line;
};
/** 清掃用の、この予約が入る日の「入る時刻」 */
const cleanTime = (w, row, c) => {
  const L = w.sheet('清掃用').data, at = L[0].indexOf('入る時刻');
  assert.ok(at > 0, '清掃用の「入る時刻」');
  const r = L.find((x) => String(x[0]) === String(row[c('チェックイン日')]) && x[1] === row[c('部屋')]);
  assert.ok(r, '清掃用にこの日のこの部屋の行がある');
  return r[at];
};
const at = (row, c, hm) => +jst(String(row[c('チェックイン日')]) + ' ' + hm);
/** 時刻の書式のセルに数を打つと、1899/12/30 から数えた日付で届く（「1600」→ 1600日目の 0:00。本物の「設定」の時刻のセルがこの書式。12/23 に見た） */
const inTimeCell = (n) => new Date(jst('1899-12-30 00:00') + Math.round(n * 86400000));

test('台帳のチェックイン時刻を「1700」「１７００」「17」などで打っても、「17:00」と同じ予定・朝のメール・清掃用になる。シートの字は書き換えない', () => {
  const w = start(), { row, c } = oneRow(w), t = c('チェックイン時刻');
  row[t] = '17:00';
  w.tick();
  const want = { event: w.eventOf(row[c('予定ID')]), mail: morningLine(w, row, c), clean: cleanTime(w, row, c) };
  assert.equal(want.event.start, at(row, c, '17:00'));
  assert.match(want.mail, /17:00/);
  assert.equal(want.clean, '17:00');
  const sent = w.s.svc.gmail.sent.length;
  for (const f of ['1700', '１７００', 1700, '17;00', '17.00', '17 00', ' 1700 ', '17', '１７', 17]) {
    row[t] = '';
    w.tick();
    assert.equal(w.eventOf(row[c('予定ID')]).start, at(row, c, '15:00'), '空のときは 15:00');
    row[t] = f;
    w.tick();
    assert.deepEqual(w.eventOf(row[c('予定ID')]), want.event, JSON.stringify(f) + ' のカレンダー');
    assert.equal(cleanTime(w, row, c), want.clean, JSON.stringify(f) + ' の清掃用');
    assert.equal(row[t], f, '打った字はそのまま残る');
  }
  assert.equal(w.s.svc.gmail.sent.length, sent, '知らせのメールは出ない');
  for (const f of ['1700', 1700, '17']) {
    row[t] = f;
    w.tick();
    assert.equal(morningLine(w, row, c), want.mail, JSON.stringify(f) + ' の朝のメール');
  }
});

test('「930」は 9:30・「1700頃」は 17:00（朝のメールには「17:00頃」）・「2430」は夜中の到着として 23:00 に「24:30着」', () => {
  const w = start(), { row, c } = oneRow(w), t = c('チェックイン時刻');
  for (const f of ['930', '0930', '９３０']) {
    row[t] = f;
    w.tick();
    assert.equal(w.eventOf(row[c('予定ID')]).start, at(row, c, '09:30'), f);
  }
  row[t] = '1700頃';
  w.tick();
  assert.equal(w.eventOf(row[c('予定ID')]).start, at(row, c, '17:00'));
  assert.match(morningLine(w, row, c), /17:00頃/);
  row[t] = '2430';
  w.tick();
  const e = w.eventOf(row[c('予定ID')]);
  assert.equal(e.start, at(row, c, '23:00'));
  assert.match(e.title, /24:30着$/);
});

test('台帳の時刻のセルが時刻の書式に変わっていても（ほかの表から貼ったときなど）、「17:00」も「1700」も 17:00。日付つきの時刻は、前と同じ', () => {
  const w = start(), { row, c } = oneRow(w), t = c('チェックイン時刻');
  for (const [f, hm] of [[inTimeCell(17 / 24), '17:00'], [inTimeCell(1700), '17:00'], [inTimeCell(17), '17:00'], [inTimeCell(17.3), '17:30'], [new Date(jst('2026-12-20 17:00')), '17:00']]) {
    row[t] = f;
    w.tick();
    assert.equal(w.eventOf(row[c('予定ID')]).start, at(row, c, hm), f.toISOString());
  }
});

test('時刻に決まらない字は、前と同じ扱い（予定は「書いていないとき」の 15:00・朝のメールは打った字のまま・知らせなし）', () => {
  for (const f of ['夕方', '1790', '3000', '5', '17-19', '未定']) {
    const w = start(), { row, c } = oneRow(w), sent = w.s.svc.gmail.sent.length;
    row[c('チェックイン時刻')] = f;
    w.tick();
    assert.equal(w.eventOf(row[c('予定ID')]).start, at(row, c, '15:00'), f);
    assert.equal(row[c('チェックイン時刻')], f);
    assert.equal(w.s.svc.gmail.sent.length, sent);
    assert.ok(morningLine(w, row, c).includes(f), f + ' が朝のメールに出る');
  }
});

test('【要確認】の時刻を「1700」で打つと、仮の予定も、登録したあとの台帳と予定も 17:00 になる', () => {
  for (const f of ['1700', '１７００', '17']) {
    const w = start(), rc = (h) => w.colOf('要確認', h), lc = (h) => w.colOf('台帳', h);
    const r = w.sheet('要確認').data.find((x) => x && x[rc('元')] === '13_tabineko_new.txt');
    assert.match(String(r[rc('アプリの控え')]), /^open/, '確認待ちの行');
    r[rc('チェックイン時刻')] = f;
    w.tick();
    assert.equal(w.eventOf(r[rc('仮の予定ID')]).start, at(r, rc, '17:00'), f + ' の仮の予定');
    r[rc('部屋')] = '蘭';
    r[rc('これで登録')] = true;
    w.tick();
    const l = w.sheet('台帳').data.find((x) => x && x[lc('氏名')] === r[rc('氏名')]);
    assert.ok(l, f + ' で台帳に入る');
    assert.equal(l[lc('チェックイン時刻')], '17:00', f);
    assert.equal(w.eventOf(l[lc('予定ID')]).start, at(l, lc, '17:00'), f + ' の予定');
  }
});

test('設定の時刻も「:」なし・全角・「7時」・「7:00」で読む（「7:00」は表が時刻に変えるので、日付の形で届く）', () => {
  const w = start(), { row, c } = oneRow(w), Y = w.s.ctx.YSheets;
  for (const f of ['1600', '１６００', 1600, '16', '16時']) {
    Y.setSetting('チェックイン時刻（書いていないとき）', f);
    assert.equal(Y.readSettings().defaultCheckinTime, '16:00', JSON.stringify(f));
  }
  row[c('チェックイン時刻')] = '';
  w.tick();
  assert.equal(w.eventOf(row[c('予定ID')]).start, at(row, c, '16:00'), '時刻のない予約の予定');
  // 本物のシートでは、このセルは時刻の書式
  for (const [n, hm] of [[16 / 24, '16:00'], [15.5 / 24, '15:30'], [1600, '16:00'], [16, '16:00'], [16.3, '16:30'], [5, '15:00'], [1790, '15:00']]) {
    Y.setSetting('チェックイン時刻（書いていないとき）', inTimeCell(n));
    assert.equal(Y.readSettings().defaultCheckinTime, hm, '時刻の書式のセルに ' + n);
  }
  for (const f of [7, '7', '７', '7時', '７時', '7:00', '７：００', '700', '7時半', '午前7時', new Date(jst('1899-12-30 07:00'))]) {
    Y.setSetting('毎朝の一覧の時刻', f);
    assert.equal(Y.readSettings().morningHour, 7, String(f));
  }
  for (const [f, h] of [[18, 18], ['18', 18], ['18:30', 18], ['１８時', 18], [24, 23], ['', 6], ['早朝', 6], [0, 6],
    // 一度「7:00」と打つと時刻の書式になり、次に打つ「8」は日付で届く
    [inTimeCell(8), 8], [inTimeCell(18), 18], [inTimeCell(700), 7], [inTimeCell(18 / 24), 18]]) {
    Y.setSetting('毎朝の一覧の時刻', f);
    assert.equal(Y.readSettings().morningHour, h, JSON.stringify(f));
  }
});

test('設定の日数・部屋の定員と並び順・消耗品の数は、全角や「日」「名」「枚」つきでも読む。読めない字は前と同じ', () => {
  const w = start(), Y = w.s.ctx.YSheets;
  const days = (k, prop, list) => list.forEach(([f, want]) => { Y.setSetting(k, f); assert.equal(Y.readSettings()[prop], want, k + ' ' + JSON.stringify(f)); });
  days('稼働表の日数', 'gridDays', [[60, 60], ['60', 60], ['６０', 60], ['60日', 60], ['６０日分', 60], ['', 90], ['二か月', 90], [5, 14], [999, 400]]);
  days('空きのまとめの日数', 'akiDays', [[90, 90], ['９０', 90], ['90日', 90], ['', 180], ['ずっと', 180]]);
  const wait = (f) => { Y.setSetting('試作モード', 'いいえ'); Y.setSetting('変更・取消の元を待つ時間', f); return Y.readSettings().ledgerWaitMs / 3600000; };
  assert.deepEqual([12, '１２', '12時間', '', '半日'].map(wait), [12, 12, 12, 24, 24]);

  const room = w.sheet('部屋').data[1], id = String(room[0]);
  const cap = (f) => { room[3] = f; return Y.readRooms().find((r) => r.id === id).capacity; };
  assert.deepEqual([4, '4', '４', '4名', '４人', '', '4〜5名'].map(cap), [4, 4, 4, 4, 4, null, null]);
  const order = (f) => { room[5] = f; return Y.readRooms().find((r) => r.id === id).order; };
  assert.deepEqual([3, '３', ''].map(order), [3, 3, 0]);

  const item = w.sheet('消耗品').data[1];
  const per = (f) => { item[1] = item[2] = f; const x = Y.readConsumables()[0]; return [x.perGroup, x.perPersonNight]; };
  assert.deepEqual(plain([2, '２', '2枚', '０．５', '', 'すこし'].map(per)), [[2, 2], [2, 2], [2, 2], [0.5, 0.5], [0, 0], [0, 0]]);
});
