/**
 * 「泊数」の欄に、全角の「２」や「2泊」と打ったとき（12/23 に直した）。偽物のシート・Gmail・カレンダーで通す。
 * - 台帳: カレンダーの予定（題名の「★2」と中身）・朝のメールが、数の 2 を打ったときと同じになる。シートの字は書き換えない
 * - 台帳: 日付と合わない数を全角で打つと、数で打ったときと同じ知らせ（右下の一言とメール）が出る
 * - 【要確認】: チェックアウト日が空で、泊数だけを全角で打っても登録できる。登録する前の仮の予定にも「★2」が付く
 * - 数が1つに決まらない字（「2〜3泊」など）の扱いは前と同じ（日にちは日付の欄で決まる。【要確認】は登録しないで聞く）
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
    eventOf: (id) => { const e = s.svc.calendar.live().find((x) => x.id === id); return e && plain({ title: e.title, description: e.description, start: e.start, end: e.end }); }
  };
};
/** これから泊まる、2泊・1部屋だけの確定の行 */
const twoNights = (w) => {
  const L = w.sheet('台帳'), c = (h) => w.colOf('台帳', h);
  const keyOf = (r) => String(r[c('予約キー')]).split('#')[0];
  const i = L.data.findIndex((r, k) => k > 0 && r && r[c('状態')] === '確定' && Number(r[c('泊数')]) === 2 && String(r[c('チェックイン日')]) >= '2026-12-14' &&
    L.data.filter((x, m) => m > 0 && x && keyOf(x) === keyOf(r)).length === 1);
  assert.ok(i > 0, '2泊の行がある');
  return { row: L.data[i], no: i + 1, c };
};
const FORMS = ['２', '2', '2泊', '２泊', '2泊3日', '２泊３日', ' ２ ', '　2泊'];

test('台帳の「泊数」に全角や「2泊」で打っても、数の 2 と同じ予定・同じ朝のメールになる。シートの字は書き換えない', () => {
  const w = start(), { row, c } = twoNights(w), at = c('泊数');
  const morning = () => {
    const keep = w.s.getNow(), n = w.s.svc.gmail.sent.length;
    w.s.setNow(jst(String(row[c('チェックイン日')]) + ' 06:00'));
    w.s.ctx.morningReport();
    w.s.setNow(keep);
    const name = String(row[c('氏名')]).split(/[ 　]/)[0];
    const line = String(w.s.svc.gmail.sent.slice(n).pop().body).split('\n').find((x) => x.includes(name));
    assert.ok(line, '朝のメールにこの予約の行がある');
    return line;
  };
  row[at] = 2;
  w.tick();
  const want = { event: w.eventOf(row[c('予定ID')]), mail: morning() };
  assert.match(want.event.title, /★2$/);
  assert.match(want.event.description, /（2泊）/);
  assert.match(want.mail, /★2泊/);
  const sent = w.s.svc.gmail.sent.length;
  for (const f of FORMS) {
    row[at] = '';
    w.tick();
    assert.doesNotMatch(w.eventOf(row[c('予定ID')]).title, /★/, '空のときは付かない');
    row[at] = f;
    w.tick();
    assert.deepEqual(w.eventOf(row[c('予定ID')]), want.event, JSON.stringify(f) + ' のカレンダー');
    assert.equal(row[at], f, '打った字はそのまま残る');
  }
  assert.equal(w.s.svc.gmail.sent.length, sent, '知らせのメールは出ない');
  for (const f of ['２', '２泊３日']) {
    row[at] = f;
    w.tick();
    assert.equal(morning(), want.mail, JSON.stringify(f) + ' の朝のメール');
  }
});

test('日付と合わない泊数は、全角で打っても、数で打ったときと同じ一言と同じメールが出る', () => {
  const run = (typed) => {
    const w = start(), { row, no, c } = twoNights(w);
    const range = w.sheet('台帳').getRange(no, c('泊数') + 1, 1, 1), before = range.getValue();
    range.setValues([[typed]]);
    const n = (w.s.svc.ss.toasts || []).length, m = w.s.svc.gmail.sent.length;
    w.s.ctx.onEdit({ range, value: String(typed), oldValue: before });
    const said = (w.s.svc.ss.toasts || []).slice(n).map((t) => t.msg).join('|');
    w.tick();
    return { said, mails: w.s.svc.gmail.sent.slice(m).map((x) => [x.subject, x.body]), title: w.eventOf(row[c('予定ID')]).title };
  };
  const want = plain(run(3));
  assert.match(want.said, /^泊数は 3、日付は .+ の2泊で、合っていません/);
  assert.equal(want.mails.length, 1);
  assert.match(want.mails[0][0], /^【台帳】確かめてほしい行があります/);
  for (const f of ['３', '3泊', '３泊４日']) assert.deepEqual(plain(run(f)), want, f);
});

test('【要確認】は、チェックアウト日が空で泊数だけを全角で打っても登録できる。登録する前の仮の予定にも「★2」が付く', () => {
  for (const [f, nights, checkout] of [['２', 2, '2027-01-10'], ['2泊', 2, '2027-01-10'], ['２泊３日', 2, '2027-01-10'], ['１泊', 1, '2027-01-09']]) {
    const w = start(), rc = (h) => w.colOf('要確認', h), lc = (h) => w.colOf('台帳', h);
    const r = w.sheet('要確認').data.find((x) => x && x[rc('元')] === '13_tabineko_new.txt');
    assert.match(String(r[rc('アプリの控え')]), /^open/, '確認待ちの行');
    assert.equal(r[rc('チェックイン日')], '2027-01-08');
    r[rc('チェックアウト日')] = '';
    r[rc('泊数')] = f;
    w.tick();
    const star = nights >= 2 ? /★2$/ : /名$/;
    assert.match(w.eventOf(r[rc('仮の予定ID')]).title, star, f + ' の仮の予定');
    r[rc('部屋')] = '蘭';
    r[rc('これで登録')] = true;
    w.tick();
    const l = w.sheet('台帳').data.find((x) => x && x[lc('氏名')] === r[rc('氏名')]);
    assert.ok(l, f + ' で台帳に入る');
    assert.deepEqual([l[lc('チェックイン日')], l[lc('チェックアウト日')], l[lc('泊数')]], ['2027-01-08', checkout, nights], f);
    assert.match(w.eventOf(l[lc('予定ID')]).title, star, f + ' の予定');
  }
});

test('数が1つに決まらない泊数は、前と同じ扱い（台帳は日付のほうで動く。【要確認】は登録しないで聞く）', () => {
  for (const f of ['2〜3泊', '未定', '連泊']) {
    const w = start(), { row, c } = twoNights(w);
    const was = w.eventOf(row[c('予定ID')]), m = w.s.svc.gmail.sent.length;
    row[c('泊数')] = f;
    w.tick();
    const now = w.eventOf(row[c('予定ID')]);
    assert.deepEqual([now.start, now.end], [was.start, was.end], f + ': 日にちは変わらない');
    assert.doesNotMatch(now.title, /★/, f);
    assert.equal(row[c('泊数')], f);
    assert.equal(w.s.svc.gmail.sent.length, m);

    const rc = (h) => w.colOf('要確認', h), r = w.sheet('要確認').data.find((x) => x && x[rc('元')] === '13_tabineko_new.txt');
    r[rc('チェックアウト日')] = '';
    r[rc('泊数')] = f;
    r[rc('部屋')] = '蘭';
    r[rc('これで登録')] = true;
    w.tick();
    assert.match(String(r[rc('アプリ反映状況')]), /チェックアウト日か泊数を入れてください/, f);
  }
});
