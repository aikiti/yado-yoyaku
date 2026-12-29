/**
 * じゃらんの人数を、宿の方が台帳の「大人」「子ども」に手で入れたとき。偽物のシート・Gmail・カレンダーで通す。
 * - 入れる前は「清掃用」に「人数?」・数字の列は空
 * - 入れると、次の5分おきの回で「清掃用」の人数と数字の列・カレンダーの題名に出る。知らせのメールは出ない
 * - 全角の数字（２）でも「2名」でも、カレンダー・朝のメール・「清掃用」に同じ人数で出る（12/23 に直した。前はカレンダーが「0名」になった）
 * - 数が1つに決まらない書き方（「2〜3名」など）は、どこでも「人数?」。【要確認】に打って登録した分も同じ
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { plain } = require('./load_gas.js');
const { simulate, jst } = require('./sim.js');

const sim = simulate();
const { ctx, svc } = sim;
sim.setNow(jst('2026-12-12 09:00'));
ctx.runEvery5Min();
const tick = () => { sim.setNow(sim.getNow() + 5 * 60000); ctx.runEvery5Min(); };
const L = svc.ss.getSheetByName('台帳');
const col = (h) => L.data[0].indexOf(h);
const cleanRow = (d, id) => plain(svc.ss.getSheetByName('清掃用').data.find((r) => r && r[0] === d && r[11] === id));
// これから泊まる、1部屋だけの確定の行を1つ選び、じゃらんの予約（人数がメールにない）の形にする
const keyOf = (r) => String(r[col('予約キー')]).split('#')[0];
const I = L.data.findIndex((r, k) => k > 0 && r && r[col('状態')] === '確定' && String(r[col('チェックイン日')]) >= '2026-12-14' && String(r[col('チェックイン日')]) <= '2026-12-22' &&
  L.data.filter((x, m) => m > 0 && x && keyOf(x) === keyOf(r)).length === 1);
const row = () => L.data[I];
const put = (a, c) => { row()[col('大人')] = a; row()[col('子ども')] = c; };
const day = String(L.data[I][col('チェックイン日')]);
const room = 'R0' + String(L.data[I][col('部屋番号')]).slice(1);
const title = () => svc.calendar.live().find((e) => e.id === row()[col('予定ID')]).title;

test('入れる前は「人数?」・数字の列は空', () => {
  assert.ok(I > 0, '1部屋だけの確定の行がある');
  row()[col('予約元')] = 'じゃらん';
  put('', '');
  tick();
  const r = cleanRow(day, room);
  assert.equal(r[4], '人数?');
  assert.equal(r[12], '');
  assert.match(title(), /人数\?/);
});

test('「大人」「子ども」に入れると、次の5分おきの回で「清掃用」とカレンダーに出る。知らせのメールは出ない', () => {
  const sent = svc.gmail.sent.length;
  put(3, 1);
  tick();
  const r = cleanRow(day, room);
  assert.equal(r[4], '大人3・子ども1');
  assert.equal(r[12], 4);
  assert.match(title(), /4名/);
  assert.equal(svc.gmail.sent.length, sent, 'メールは増えない');
});

/** その日の朝のメールの、この予約の行と、次の朝の朝食の人数 */
const morning = () => {
  const keep = sim.getNow(), n = svc.gmail.sent.length;
  sim.setNow(jst(day + ' 06:00'));
  ctx.morningReport();
  const body = String(svc.gmail.sent.slice(n).pop().body);
  sim.setNow(keep);
  const name = String(row()[col('氏名')]).split(/[ 　]/)[0];
  return { line: body.split('\n').find((x) => x.includes(name)) || '', breakfast: (/明朝の朝食 (\d+)人分/.exec(body) || [])[1] };
};

test('「子ども」を空のままにすると大人だけ', () => {
  put(2, '');
  tick();
  assert.equal(cleanRow(day, room)[4], '大人2');
  assert.equal(cleanRow(day, room)[12], 2);
  assert.match(title(), / 2名/);
});

test('全角の数字・「4名」・「大人4」のどれで打っても、4・1（数）と同じに出る。シートの字は書き換えない', () => {
  row()[col('朝食')] = 'あり';
  put(4, 1);
  tick();
  const want = { title: title(), clean: cleanRow(day, room), mail: morning() };
  assert.match(want.title, / 5名/);
  assert.match(want.mail.line, /大人4 子1/);
  for (const [a, c] of [['４', '１'], ['4', '1'], ['4名', '1名'], ['４名', '１名'], ['4名様', '1名様'], ['4人', '1人'], ['大人4', '子1'], ['大人４名', '子ども１名'], [' ４ ', '　１']]) {
    put(2, '');
    tick();
    put(a, c);
    tick();
    assert.equal(title(), want.title, a + '・' + c + ' のカレンダー');
    assert.deepEqual(cleanRow(day, room), want.clean, a + '・' + c + ' の「清掃用」');
    assert.deepEqual(morning(), want.mail, a + '・' + c + ' の朝のメール');
    assert.equal(row()[col('大人')], a, '打った字はそのまま残る');
  }
});

test('数が1つに決まらない書き方は、どこでも「人数?」（「0名」と出さない。仕組みは止まらない）', () => {
  for (const a of ['2〜3名', '未定', '大人2 子1', '　', new Date(Date.UTC(2026, 1, 1)), NaN, '#NUM!']) {
    put(3, '');
    tick();
    put(a, '');
    tick();
    assert.match(title(), /人数\?/, String(a));
    assert.doesNotMatch(title(), /0名/, String(a));
    assert.equal(cleanRow(day, room)[4], '人数?', String(a));
    assert.equal(cleanRow(day, room)[12], '', String(a));
  }
  put(2, '');
  tick();
  assert.equal(cleanRow(day, room)[4], '大人2');
  assert.match(title(), / 2名/);
});

test('【要確認】の「大人」「子ども」に全角や「4名」で打って登録しても、台帳に数で入る', () => {
  for (const [a, c, A, C, t] of [['４', '１', 4, 1, / 5名/], ['4名', '', 4, '', / 4名/], ['2〜3名', '', '', '', /人数\?/]]) {
    const s = simulate(), R = () => s.svc.ss.getSheetByName('要確認').data, L2 = () => s.svc.ss.getSheetByName('台帳').data;
    s.setNow(jst('2026-12-12 09:00'));
    s.ctx.runEvery5Min();
    const rc = (h) => R()[0].indexOf(h), lc = (h) => L2()[0].indexOf(h);
    const r = R().find((x) => x && x[rc('元')] === '13_tabineko_new.txt');
    assert.match(String(r[rc('アプリの控え')]), /^open/, '確認待ちの行');
    r[rc('部屋')] = '蘭';
    r[rc('大人')] = a;
    r[rc('子ども')] = c;
    r[rc('これで登録')] = true;
    s.setNow(s.getNow() + 5 * 60000);
    s.ctx.runEvery5Min();
    const l = L2().find((x) => x && x[lc('氏名')] === r[rc('氏名')]);
    assert.ok(l, '台帳に入る');
    assert.equal(l[lc('大人')], A);
    assert.equal(l[lc('子ども')], C);
    assert.match(s.svc.calendar.live().find((e) => e.id === l[lc('予定ID')]).title, t);
  }
});
