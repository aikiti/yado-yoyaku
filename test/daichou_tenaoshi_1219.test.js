/**
 * 台帳を手で直したときの知らせ（12/19）。ネットにはつながない。
 * 仮想試験運用の本物に近づけた分（12/18 夜）で、手で直したのに何も知らせが出なかった4つと、
 * 反映されないのに「5分以内に反映します」と出ていた一言を直した分。
 * 1. 手で足した行（予約キーがない）      … その場の一言・【台帳】のメール1通・毎朝の一覧の「すること」
 * 2. 泊数だけ・日付の片方だけを直した    … 同じ
 * 3. 年を間違えて過ぎた日になった日付    … 同じ（台帳の日付の列は書式なしテキストなので、「1/25」と年なしで打つと文字のまま残る。
 *                                            そのときは前からある「読めない行」の知らせが出る。その場の一言を足した）
 * 4. 台帳の行を消した                    … 夜の点検のあと、毎朝の一覧の「すること」
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadGas, plain } = require('./load_gas.js');
const { simulate, jst } = require('./sim.js');

const lib = loadGas();
const V = lib.YViews;
const doubts = (rows, keyless, today) => plain(V.ledgerDoubts(rows, keyless, today));

// ---- 拾い方（GAS を使わない部分） ----
const ROW = { key: 'TN-1#R1', status: '確定', guest: '山田 花子', checkin: '2027-01-25', checkout: '2027-01-27', nights: 2, createdAt: '2026-12-10 09:00:00', _row: 8 };
const row = (o) => Object.assign({}, ROW, o);

test('泊数と日付が合っている行・泊数が空の行・取消の行・泊まり終わった行は、知らせない', () => {
  const t = '2026-12-19';
  assert.deepEqual(doubts([ROW], [], t), []);
  assert.deepEqual(doubts([row({ nights: '' }), row({ nights: '2' }), row({ nights: '2泊' })], [], t), []);
  assert.deepEqual(doubts([row({ status: '取消', nights: 5 })], [], t), []);
  assert.deepEqual(doubts([row({ checkin: '2026-12-10', checkout: '2026-12-12', nights: 1, createdAt: '2026-11-01 09:00:00' })], [], t), []);
  // 日付が読めない行は、前からある「読めない行」（ledgerProblems）が知らせる
  assert.deepEqual(doubts([row({ checkout: 'あした', nights: 1 })], [], t), []);
});

test('泊数と日付が合わない行: 行の番号・お名前・両方の数を書き、仕組みが日付のほうで動いていることを添える', () => {
  const d = doubts([row({ checkout: '2027-01-26' })], [], '2026-12-19');
  assert.equal(d.length, 1);
  assert.equal(d[0].kind, 'nights');
  assert.equal(d[0].message, '台帳の8行目（山田 花子）の「泊数」（2）と日付（1/25〜1/26 の1泊）が合わない（カレンダーと空きの数は、日付のほうで作っています）');
  assert.equal(d[0].todo, '合っていないほうを直してください');
  // 直し方が変われば、別の知らせとして数える（同じ知らせは1回だけ送るための印）
  assert.notEqual(d[0].id, doubts([row({ checkout: '2027-01-28' })], [], '2026-12-19')[0].id);
});

test('年なしで打って過ぎた日になった日付: 登録した日より60日より前のチェックイン日を知らせ、打ち直す形を書く', () => {
  const d = doubts([row({ checkin: '2026-01-25', checkout: '2026-01-27' })], [], '2026-12-19');
  assert.deepEqual(d.map((x) => x.kind), ['past']);
  assert.equal(d[0].message, '台帳の8行目（山田 花子）のチェックイン日（2026/1/25）が、この予約を登録した日（2026/12/10）より前になっている');
  assert.equal(d[0].todo, '年が違うときは、2027/1/25 のように年から打ち直してください（チェックアウト日も）');
  // 入れた日に読んだ古いメールの予約（30日前まで）や、泊まったあとに入れた予約は知らせない
  assert.deepEqual(doubts([row({ checkin: '2026-11-15', checkout: '2026-11-17' })], [], '2026-12-19'), []);
  // 登録から半年たった行は、もう知らせない
  assert.deepEqual(doubts([row({ checkin: '2026-01-25', checkout: '2026-01-27' })], [], '2027-07-01'), []);
  // 登録日時が読めない行は知らせない
  assert.deepEqual(doubts([row({ checkin: '2026-01-25', checkout: '2026-01-27', createdAt: '' })], [], '2026-12-19'), []);
});

test('手で足した行: 予約キーがなく、これからの日付がある行だけを知らせる', () => {
  const k = { _row: 15, guest: '田中', checkin: '2027-01-10', checkout: '2027-01-11', status: '確定', roomName: '暁', roomId: '' };
  const d = doubts([], [k], '2026-12-19');
  assert.deepEqual(d.map((x) => x.kind), ['nokey']);
  assert.equal(d[0].message, '台帳の15行目（田中）は、予約キーがないので仕組みが読んでいない（カレンダーにも空きの数にも入っていません）');
  assert.equal(d[0].todo, '電話などの予約は、フォームから入れ直してこの行を消してください。予約サイトの2部屋目を足した行なら、予約キーを入れてください');
  assert.deepEqual(doubts([], [Object.assign({}, k, { checkin: 'らいげつ' })], '2026-12-19'), [], '日付の読めない行（メモ）');
  assert.deepEqual(doubts([], [Object.assign({}, k, { checkin: '2026-12-01', checkout: '2026-12-02' })], '2026-12-19'), [], '泊まり終わった行');
  assert.deepEqual(doubts([], [Object.assign({}, k, { status: 'キャンセル' })], '2026-12-19'), [], '取消と書いた行');
  assert.equal(doubts([], [Object.assign({}, k, { guest: '', checkout: '' })], '2026-12-19')[0].message.indexOf('台帳の15行目（お名前なし）'), 0);
  // 日付の列は書式なしテキストなので、年なしで打った「3/5」「３月５日」は文字のまま残る。月と日に見えれば拾う
  ['3/5', '３月５日', ' 3-5 ', '3.5'].forEach((c) => assert.equal(doubts([], [Object.assign({}, k, { checkin: c, checkout: '' })], '2026-12-19').length, 1, c));
  ['3', 'メモ 3/5 の件', '2027年', ''].forEach((c) => assert.equal(doubts([], [Object.assign({}, k, { checkin: c, checkout: '' })], '2026-12-19').length, 0, c));
});

// ---- 通し（偽物のシート・Gmail・カレンダー） ----
const sim = simulate();
const { ctx, svc } = sim;
const sh = () => svc.ss.getSheetByName('台帳');
const head = () => sh().data[0];
const COL = (h) => head().indexOf(h) + 1;
const rowNo = (key) => sh().data.findIndex((r, i) => i > 0 && r && r[COL('予約キー') - 1] === key) + 1;
const sent = (re) => svc.gmail.sent.filter((m) => re.test(m.subject));
const DOUBT = /^【台帳】確かめてほしい行があります/;
const tick = (min) => { sim.setNow(sim.getNow() + (min || 5) * 60000); ctx.runEvery5Min(); };
/** 人がセルを打つ（1つのセル・または広い範囲）。返すのは右下に出た一言 */
const edit = (o) => {
  const range = sh().getRange(o.row, o.col, o.rows || 1, o.cols || 1);
  const before = range.getValue();
  if (o.value !== undefined) range.setValues(range.getValues().map((r) => r.map(() => o.value)));
  const n = (svc.ss.toasts || []).length;
  ctx.onEdit({ range, value: o.rows || o.cols ? undefined : String(o.value), oldValue: o.rows || o.cols ? undefined : before });
  return (svc.ss.toasts || []).slice(n).map((t) => t.msg).join('|');
};
const USUAL = '5分以内に、カレンダーと稼働表に反映します。行は消さずに「状態」を「取消」にしてください';
const morningMail = () => {
  const n = svc.gmail.sent.length;
  ctx.morningReport();
  return svc.gmail.sent.slice(n).filter((m) => /今日の一覧|の一覧/.test(m.subject) || /すること/.test(m.body))[0];
};
const todoOf = (mail) => {
  const lines = String(mail.body).split('\n');
  const i = lines.findIndex((l) => /^すること/.test(l));
  const j = lines.findIndex((l, k) => k > i && /^見るだけでよいこと/.test(l));
  return lines.slice(i + 1, j < 0 ? lines.length : j).join('\n');
};

test('仕組みが自分で入れた行には、確かめてほしい行がない（メール23通を読んだあと）', () => {
  const e = ctx.YMain.env();
  assert.deepEqual(plain(V.ledgerDoubts(e.ledger.rows, e.ledger.keyless, ctx.YMain.today())), []);
  assert.equal(sent(DOUBT).length, 0);
});

test('いつもの直し（メモ・状態・日付と泊数の両方）は、前と同じ一言', () => {
  const r = rowNo('SW-88412#R3');
  assert.equal(edit({ row: r, col: COL('メモ'), value: '角部屋を希望' }), USUAL);
  // 1/9〜1/11 の2泊を、1/10〜1/12 の2泊に動かす（チェックアウトを先に直す）
  assert.equal(edit({ row: r, col: COL('チェックアウト日'), value: '2027-01-12' }), '泊数は 2、日付は 1/9〜1/12 の3泊で、合っていません。カレンダーと空きの数は日付のほうで作ります');
  assert.equal(edit({ row: r, col: COL('チェックイン日'), value: '2027-01-10' }), USUAL);
  tick();
  assert.equal(sent(DOUBT).length, 0, '直し終わってから回った回では、メールは出ない');
});

test('「泊数」だけを直す: その場で「日付のほうで作ります」と言い、5分以内にメール1通。毎朝の一覧の「すること」にも出る。直せば消える', () => {
  const r = rowNo('YK-7781#R6');
  const said = edit({ row: r, col: COL('泊数'), value: 2 });
  assert.equal(said, '泊数は 2、日付は 1/22〜1/23 の1泊で、合っていません。カレンダーと空きの数は日付のほうで作ります');
  tick();
  const m = sent(DOUBT);
  assert.equal(m.length, 1);
  assert.match(m[0].body, /^・台帳の\d+行目（中村 健）の「泊数」（2）と日付（1\/22〜1\/23 の1泊）が合わない（カレンダーと空きの数は、日付のほうで作っています） → 合っていないほうを直してください\n/);
  assert.match(m[0].body, /メニュー「予約の仕組み」→「電話・FAX・メールの予約フォームを開く」/);
  tick();
  tick();
  assert.equal(sent(DOUBT).length, 1, '同じ行のメールは1回だけ');
  assert.match(todoOf(morningMail()), /（中村 健）の「泊数」（2）と日付（1\/22〜1\/23 の1泊）が合わない/);
  assert.equal(edit({ row: r, col: COL('チェックアウト日'), value: '2027-01-24' }), USUAL);
  tick();
  assert.doesNotMatch(todoOf(morningMail()), /中村 健/);
  assert.equal(sent(DOUBT).length, 1);
});

test('チェックイン日だけを直す（チェックアウト日はそのまま）: 泊数と合わないことをその場で言う', () => {
  const r = rowNo('KM-10044#R8');
  const said = edit({ row: r, col: COL('チェックイン日'), value: '2027-01-30' });
  assert.equal(said, '泊数は 3、日付は 1/30〜2/1 の2泊で、合っていません。カレンダーと空きの数は日付のほうで作ります');
  // チェックアウト日も直せば、いつもの一言
  assert.equal(edit({ row: r, col: COL('チェックアウト日'), value: '2027-02-02' }), USUAL);
});

test('年なしで「2/26」と打った（文字のまま残る）: その場で「日付として読めません」と年からの形を言う。5分以内に、前からある「読めない行」のメールも出る', () => {
  const r = rowNo('TN-241050#R4');
  const said = edit({ row: r, col: COL('チェックイン日'), value: '2/26' });
  assert.equal(said, '「2/26」は日付として読めません。2027/2/26 のように、年から打ってください');
  // 今日（11/18）よりあとの月日なら今年、前の月日なら来年の形を見せる
  assert.equal(edit({ row: r, col: COL('チェックイン日'), value: '12月24日' }), '「12月24日」は日付として読めません。2026/12/24 のように、年から打ってください');
  assert.match(edit({ row: r, col: COL('チェックイン日'), value: 'らいげつ' }), /^「らいげつ」は日付として読めません。2026\/11\/18 のように、年から打ってください$/);
  const before = sent(/^【台帳】読めない行があります/).length;
  tick();
  assert.equal(sent(/^【台帳】読めない行があります/).length, before + 1);
  assert.equal(edit({ row: r, col: COL('チェックイン日'), value: '2027/2/26' }), USUAL);
  tick();
});

test('年を間違えて過ぎた日を打った（2027 のつもりで 2026）: その場で年から打ち直す形を言い、メールと毎朝の一覧にも出る', () => {
  const r = rowNo('TN-241050#R4');
  assert.equal(edit({ row: r, col: COL('チェックイン日'), value: '2026/2/26' }), '「2026/2/26」は過ぎた日です。年が違うときは、2027/2/26 のように年から打ち直してください');
  // 列の書式が外れていて、シートが日付に変えたときも同じ
  assert.equal(edit({ row: r, col: COL('チェックイン日'), value: new Date(jst('2026-02-26 00:00')) }), '「2026/2/26」は過ぎた日です。年が違うときは、2027/2/26 のように年から打ち直してください');
  edit({ row: r, col: COL('チェックアウト日'), value: '2026/2/27' });
  const before = sent(DOUBT).length;
  tick();
  const m = sent(DOUBT).slice(before);
  assert.equal(m.length, 1);
  assert.match(m[0].body, /（井上 葵）のチェックイン日（2026\/2\/26）が、この予約を登録した日（2026\/11\/16）より前になっている → 年が違うときは、2027\/2\/26 のように年から打ち直してください/);
  assert.match(todoOf(morningMail()), /（井上 葵）のチェックイン日（2026\/2\/26）/);
  edit({ row: r, col: COL('チェックイン日'), value: '2027/2/26' });
  edit({ row: r, col: COL('チェックアウト日'), value: '2027/2/27' });
  tick();
  assert.doesNotMatch(todoOf(morningMail()), /井上 葵/);
});

test('いちばん下に手で予約を書く: その場で「仕組みは読みません」と言い、メールと毎朝の一覧にも出る。行を消せば消える', () => {
  const r = sh().getLastRow() + 1;
  assert.equal(edit({ row: r, col: COL('氏名'), value: '田中 一郎' }),
    'この行は予約キーがないので、仕組みは読みません。電話などの予約は、フォームから入れてください');
  edit({ row: r, col: COL('状態'), value: '確定' });
  edit({ row: r, col: COL('チェックイン日'), value: '3/5' });
  edit({ row: r, col: COL('チェックアウト日'), value: '3/6' });
  assert.match(edit({ row: r, col: COL('部屋'), value: '暁' }), /^この行は予約キーがないので、仕組みは読みません/);
  assert.match(svc.ss.toasts[svc.ss.toasts.length - 1].msg, /仕組みは読みません/);
  const before = sent(DOUBT).length;
  tick();
  const m = sent(DOUBT).slice(before);
  assert.equal(m.length, 1);
  assert.match(m[0].body, /^・台帳の\d+行目（田中 一郎）は、予約キーがないので仕組みが読んでいない（カレンダーにも空きの数にも入っていません） → 電話などの予約は、フォームから入れ直してこの行を消してください。予約サイトの2部屋目を足した行なら、予約キーを入れてください\n/);
  assert.match(todoOf(morningMail()), /（田中 一郎）は、予約キーがないので仕組みが読んでいない/);
  // ダッシュボードの「確かめること」にも同じ言葉で出る
  const e = ctx.YMain.env();
  const snap = plain(ctx.YDash.snapshot({ today: ctx.YMain.today(), builtAt: ctx.YMain.now(), innName: 'x', rows: e.ledger.rows, reviews: [], rooms: e.rooms,
    ledgerProblems: [], ledgerDoubts: plain(V.ledgerDoubts(e.ledger.rows, e.ledger.keyless, ctx.YMain.today())), pendingRetries: 0, links: {}, days: 30 }));
  assert.ok(snap.checks.some((c) => c.level === 'alert' && /（田中 一郎）は、予約キーがないので仕組みが読んでいない/.test(c.text)));
  sh().deleteRows(r, 1);
  tick();
  assert.doesNotMatch(todoOf(morningMail()), /田中 一郎/);
});

test('説明書のとおりに、予約サイトの2部屋目を予約キーつきで足した行は、知らせない（5分以内にカレンダーに入る）', () => {
  const r = sh().getLastRow() + 1;
  assert.equal(edit({ row: r, col: COL('予約キー'), value: 'SW-88412#R4' }), USUAL);
  edit({ row: r, col: COL('状態'), value: '確定' });
  edit({ row: r, col: COL('氏名'), value: 'John Miller' });
  edit({ row: r, col: COL('チェックイン日'), value: '2027/1/10' });
  edit({ row: r, col: COL('チェックアウト日'), value: '2027/1/12' });
  assert.match(edit({ row: r, col: COL('部屋'), value: '雫' }), /^部屋を「雫」にしました/);
  const before = sent(DOUBT).length;
  tick();
  assert.equal(sent(DOUBT).length, before);
  const e = ctx.YMain.env();
  assert.deepEqual(plain(V.ledgerDoubts(e.ledger.rows, e.ledger.keyless, ctx.YMain.today())), []);
  assert.ok(e.ledger.byKey['SW-88412#R4'].eventId, 'カレンダーに予定が入った');
  sh().deleteRows(r, 1);
  tick();
});

test('予約キーを消してしまった: その場で Ctrl+Z を言う', () => {
  const r = rowNo('SW-88507#R5');
  const key = sh().getRange(r, COL('予約キー')).getValue();
  assert.equal(edit({ row: r, col: COL('予約キー'), value: '' }), '予約キーを消すと、仕組みはこの行を読めなくなります。間違えたときは Ctrl+Z で戻してください');
  sh().getRange(r, COL('予約キー')).setValue(key);
});

test('台帳の行を消した: 夜の点検のあと、毎朝の一覧の「すること」に出る（前は「見るだけでよいこと」に1行だけ）', () => {
  tick();
  const r = rowNo('KM-10077#R5');
  assert.ok(r > 1);
  sh().deleteRows(r, 1);
  tick();
  // 夜2時の点検 → 朝の一覧
  const day = ctx.YMain.today();
  sim.setNow(jst(day + ' 02:00') + 24 * 3600000);
  ctx.nightly();
  sim.setNow(sim.getNow() + 4.5 * 3600000);
  const mail = morningMail();
  const todo = todoOf(mail);
  assert.match(todo, /台帳から行が消えた予約があります: 12\/30 .*山口 翔太.*（カレンダーの予定は消しました）。取消で消したのなら、このままで大丈夫です。間違えて消したときは、フォームから入れ直してください/);
  // 次の朝にはもう出ない
  sim.setNow(sim.getNow() + 19.5 * 3600000);
  ctx.nightly();
  sim.setNow(sim.getNow() + 4.5 * 3600000);
  assert.doesNotMatch(String(morningMail().body), /山口 翔太/);
});

test('泊まり終わって1週間より前の行を消したときと、要確認の仮の予定は、前と同じ（「見るだけでよいこと」）', () => {
  const T = '2027-03-10';
  const ev = (key, title, ymd) => {
    const d = new Date(jst(ymd + ' 15:00'));
    return { getTag: () => key, getTitle: () => title, isAllDayEvent: () => false, getStartTime: () => d, getEndTime: () => new Date(d.getTime() + 3600000), getId: () => key, deleteEvent: () => {} };
  };
  const cal = { getEvents: () => [ev('OLD-1#R1', '暁 古川様', '2027-03-01'), ev('REV-abc', '部屋? 確認中', '2027-03-20'), ev('NEW-1#R2', '朝霧 新井様', '2027-03-20'), ev('STAY-1#R3', '若草 泊中様', '2027-03-08')] };
  const notes = plain(ctx.YCal.reconcile(cal, [], [], '2027-01-09', '2028-04-14', T).notes);
  assert.deepEqual(notes.map((n) => /ください/.test(n)), [false, false, true, true]);
  assert.equal(notes[0], '台帳に行がない予約の予定を消しました: 暁 古川様');
  assert.equal(notes[1], '台帳に行がない予約の予定を消しました: 部屋? 確認中');
  assert.match(notes[2], /^台帳から行が消えた予約があります: 3\/20 朝霧 新井様（カレンダーの予定は消しました）/);
  // 今日の日付を渡さない呼び方（前の版のまま）では、前の文
  assert.ok(plain(ctx.YCal.reconcile(cal, [], [], '2027-01-09', '2028-04-14').notes).every((n) => !/ください/.test(n)));
});

test('右下の一言は、全角で50字までに収める（本物の画面では4行より下が切れて見えない。12/19 に試作で見た）', () => {
  // 半角の字は半分に数える
  const width = (t) => Array.from(t).reduce((n, c) => n + (c.charCodeAt(0) < 128 ? 0.5 : 1), 0);
  const said = (svc.ss.toasts || []).map((t) => t.msg).filter((m) => /予約キー|合っていません|過ぎた日|日付として読めません/.test(m));
  assert.ok(said.length >= 8, 'このファイルで出した一言を見ている');
  said.forEach((m) => assert.ok(width(m) <= 50, width(m) + '字: ' + m));
});

test('台帳の見出しがずれているとき・範囲が読めないときは、いつもの一言のまま（落ちない）', () => {
  const n = (svc.ss.toasts || []).length;
  ctx.onEdit({ range: { getSheet: () => ({ getName: () => '台帳' }) } });
  assert.equal(svc.ss.toasts[n].msg, USUAL);
});
