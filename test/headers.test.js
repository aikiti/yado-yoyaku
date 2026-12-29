/**
 * 見出しの行のテスト（11/26）。ネットにはつながない。
 * 仕組みは見出しの言葉ではなく列の位置で読み書きするので、1行目が変わったら止めて知らせる。
 * - 見出しの行に「注意が出る」保護をかける（持ち主にも注意が出る。仕組みの書き込みは止まらない）
 * - 見出しが変わったら、その回はシートとカレンダーに何も書かずに待ち、知らせのメールは1回だけ
 * - 元に戻すと次の回で動き出し、待っていたメール・フォームの回答・朝の一覧を片づける
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { simulate, jst } = require('./sim.js');
const { plain } = require('./load_gas.js');

const sim = simulate();
const { ctx, svc } = sim;
const sheet = (name) => svc.ss.getSheetByName(name);
const mine = (name) => (sheet(name).protections || []).filter((p) => p.getDescription() === ctx.YSheets.PROTECT_NOTE);
const alertsSince = (n) => svc.gmail.sent.slice(n).filter((m) => /^【止まっています】/.test(m.subject));

function response(id, items) {
  return {
    getId: () => id,
    getRespondentEmail: () => '',
    getTimestamp: () => new Date(sim.getNow()),
    getItemResponses: () => Object.keys(items).map((t) => ({ getItem: () => ({ getTitle: () => t }), getResponse: () => items[t] }))
  };
}

test('見出しの行に「注意が出る」保護が付く。設定は項目の名前の列も。何度そろえても増えない', () => {
  const want = {
    '設定': ['A1:A1000', 'A1:C1'], '部屋': ['A1:G1'], '台帳': ['A1:AA1'], '要確認': ['A1:AB1'],
    '処理ログ': ['A1:K1'], '履歴': ['A1:E1'], '空きの予定': ['A1:C1']
  };
  const check = () => Object.keys(want).forEach((n) => {
    assert.deepEqual(mine(n).map((p) => p.getRange().getA1Notation()).sort(), want[n], n);
    assert.ok(mine(n).every((p) => p.isWarningOnly()), n + ' は注意が出るだけ（持ち主にも出る。止めはしない）');
  });
  check();
  ['消耗品', '稼働表', '今日の一覧'].forEach((n) => assert.equal((sheet(n).protections || []).length, 0, n + ' には付けない'));
  // 初期設定のやり直しと、前の版をそろえる回で、もう一度かけても増えない
  ctx.YSheets.ensureAll('owner@example.com');
  svc.script.SHEETS_VERSION = '4';
  sim.setNow(jst('2026-11-18 13:05'));
  ctx.runEvery5Min();
  assert.equal(svc.script.SHEETS_VERSION, '9');
  check();
  // 「注意だけ」でなくなっていたら、初期設定のやり直しで注意だけに戻す
  mine('台帳')[0].setWarningOnly(false);
  ctx.YSheets.ensureAll('owner@example.com');
  check();
});

test('見出しを書き換えると、その回は何も書かずに止まって知らせる（メールは1回だけ）。元に戻すと動き出し、待っていたメール・フォーム・朝の一覧を片づける', () => {
  const rows = () => JSON.stringify(sheet('台帳').data.slice(1));
  const logIds = () => sheet('処理ログ').table().map((r) => r['メールID']);
  const T = ctx.YForm.T;
  sim.setNow(jst('2027-02-02 05:50'));
  ctx.runEvery5Min();
  const before = rows();
  const sent0 = svc.gmail.sent.length;
  sheet('台帳').data[0][18] = '止めた？';

  // 5分おきの回: 何も書かずに止まり、知らせのメールを1通
  sim.setNow(jst('2027-02-02 05:55'));
  const r = ctx.YMain.run({});
  assert.equal(r.paused, true);
  assert.match(r.summary, /S列: 「宿研を止めた」が「止めた？」になっています/);
  assert.equal(rows(), before, '台帳に何も書かない');
  const a = alertsSince(sent0);
  assert.equal(a.length, 1);
  assert.equal(a[0].subject, '【止まっています】台帳の見出しの行が変わっています');
  assert.equal(a[0].to, 'owner@example.com');
  assert.match(a[0].body, /^台帳の1行目（見出しの行）が、仕組みが使う形と違っています。\n・S列: 「宿研を止めた」が「止めた？」になっています\n/);
  assert.match(a[0].body, /届いた予約のメールと電話のフォームの回答は消えずに残っていて、元に戻せば5分ほどで自動で読み込みます。/);
  assert.match(a[0].body, /「元に戻す」（Mac は ⌘Z、Windows は Ctrl\+Z）/);
  assert.match(a[0].body, /自分用の列は、いちばん右の端に足せば大丈夫です。/);
  assert.doesNotMatch(a[0].body, /R\d|undefined|null|stockClosed|ledger/, '内部の記号を出さない');

  // 朝: ずれた台帳から紙を作らない。一覧の代わりに知らせ、直った回で今日の一覧を送る印を残す
  sim.setNow(jst('2027-02-02 06:00'));
  const m = ctx.YMain.morning();
  assert.equal(m.paused, true);
  const mm = svc.gmail.sent[svc.gmail.sent.length - 1];
  assert.equal(mm.subject, '【止まっています】今朝の一覧を作れませんでした（台帳の見出しの行が変わっています）');
  assert.match(mm.body, /元に戻すと、その回で今日の一覧をお送りします。/);
  assert.equal(svc.script.MORNING_PENDING, '1');

  // 電話のフォーム: 回答は読まずに残す（直った回に拾い直す）
  const resp = response('hd1', {
    [T.kind]: '新規', [T.name]: '見出し 待子', [T.checkin]: '2027-02-10', [T.nights]: '1', [T.room]: '朝霧',
    [T.adults]: '2', [T.children]: '0', [T.breakfast]: '素泊まり', [T.yado]: 'はい'
  });
  svc.script.FORM_ID = 'f1';
  ctx.FormApp = { openById: () => ({ getResponses: () => [resp] }) };
  sim.setNow(jst('2027-02-02 06:10'));
  ctx.onPhoneFormSubmit({ response: resp });
  assert.equal(svc.script.FORM_PENDING, '1');
  assert.equal(rows(), before);

  // ダッシュボード: 止まっている画面（開くたびにシートを読まない）
  const page = ctx.doGet({ parameter: {} }).getContent();
  assert.match(page, /いまは止まっています/);
  assert.match(page, /S列: 「宿研を止めた」が「止めた？」になっています<br>/);

  // 止まっている間に届いた予約のメールも、読まずに残す。知らせのメールは増えない
  sim.setNow(jst('2027-02-02 09:05'));
  ctx.runEvery5Min();
  assert.ok(logIds().indexOf('24_staywagon_reminder.txt') < 0, '止まっている間はメールを読まない');
  assert.equal(alertsSince(sent0).length, 2, '知らせ1通と、朝の知らせ1通だけ');

  // 元に戻すと、次の回で動き出す
  sheet('台帳').data[0][18] = '宿研を止めた';
  sim.setNow(jst('2027-02-02 09:10'));
  const r2 = ctx.YMain.run({});
  assert.ok(!r2.paused, r2.summary);
  assert.ok(logIds().indexOf('24_staywagon_reminder.txt') >= 0, '待っていたメールを読む');
  assert.equal(sheet('台帳').table().filter((x) => x['氏名'] === '見出し 待子').length, 1, '待っていたフォームの回答を拾い直す');
  assert.equal(svc.script.FORM_PENDING, undefined);
  assert.ok(svc.gmail.sent.slice(sent0).some((x) => /^【今日の予約】2\/2\(火\)/.test(x.subject)), '直った回で今日の一覧を送る');
  assert.equal(svc.script.MORNING_PENDING, undefined);
  assert.equal(svc.script.HEADER_PROBLEM, undefined);
  assert.equal(svc.script.NOTIFIED_HEADERS, undefined);
  assert.doesNotMatch(ctx.doGet({ parameter: {} }).getContent(), /いまは止まっています/);
  assert.equal(alertsSince(sent0).length, 2);
  delete svc.script.FORM_ID;
  ctx.FormApp = { openById: () => null };
});

test('列を消す・列を足す・1行目の上に行を足す・シートの名前を変える、でも止まる。右の端に自分用の列を足すのは止まらない', () => {
  const L = sheet('台帳');
  const keep = JSON.stringify(L.data);
  const restore = () => { L.data = JSON.parse(keep); };
  const probs = () => plain(ctx.YSheets.headerProblems());
  assert.deepEqual(probs(), []);
  // 列を消す（R列「電話」を消すと、右の列が左に詰まる。仕組みはそのままだと隣の列に書いてしまう）
  L.data.forEach((row) => row && row.splice(17, 1));
  let p = probs();
  assert.equal(p.length, 1);
  assert.equal(p[0].name, '台帳');
  assert.deepEqual(p[0].diffs[0], { col: 'R', want: '電話', got: '宿研を止めた' });
  restore();
  // 列を足す（F列の左に1列）
  L.data.forEach((row) => row && row.splice(5, 0, ''));
  p = probs();
  assert.deepEqual(p[0].diffs[0], { col: 'F', want: 'チェックイン日', got: '' });
  restore();
  // 1行目の上に行を足す
  L.data.unshift([]);
  p = probs();
  assert.deepEqual(p[0].diffs[0], { col: 'A', want: '予約キー', got: '' });
  const d0 = plain(ctx.YSheets.describeHeaderProblems(p));
  assert.match(d0.body, /・A列: 「予約キー」が空になっています/);
  assert.match(d0.body, /（ほか \d+か所）/);
  restore();
  // シートの名前を変える（消したときも同じ）
  svc.ss.sheets['台帳（古い）'] = L;
  delete svc.ss.sheets['台帳'];
  L.name = '台帳（古い）';
  p = probs();
  assert.deepEqual(p, [{ name: '台帳', missing: true, diffs: [] }]);
  const d = plain(ctx.YSheets.describeHeaderProblems(p));
  assert.equal(d.subject, '【止まっています】台帳のシートが見つかりません');
  assert.match(d.body, /「台帳」のシートが見つかりません。シートの名前を変えたときは「台帳」に戻してください。/);
  svc.ss.sheets['台帳'] = L;
  delete svc.ss.sheets['台帳（古い）'];
  L.name = '台帳';
  // 右の端（AB列から先）に自分用の列を足すのは止まらない（読み書きはずれない）
  L.data[0][27] = 'わたしのメモ';
  assert.deepEqual(probs(), []);
  restore();
  // 要確認・部屋も見る
  sheet('部屋').data[0][1] = '名前';
  assert.deepEqual(probs().map((x) => [x.name, x.diffs[0].col]), [['部屋', 'B']]);
  sheet('部屋').data[0][1] = '表示名';
  // 見出しに電話番号やアドレスを貼っても、知らせには出さない
  L.data[0][4] = '090-1234-5678 test@example.com';
  const d2 = ctx.YSheets.describeHeaderProblems(probs());
  assert.match(d2.body, /・E列: 「氏名」が「（数字） （アドレス）」になっています/);
  assert.doesNotMatch(d2.body, /090|1234|example/);
  restore();
  assert.deepEqual(probs(), []);
});

test('設定のシートの列がずれて知らせ先が読めなくても、このアカウントに知らせる', () => {
  ctx.YSheets.setSetting('知らせ先', 'staff@example.com');
  const S = sheet('設定');
  const keep = JSON.stringify(S.data);
  S.data.forEach((row) => row && row.unshift(''));  // A列の左に1列足すと、項目の名前が B列にずれて読めなくなる
  const sent0 = svc.gmail.sent.length;
  sim.setNow(sim.getNow() + 5 * 60000);
  const r = ctx.YMain.run({});
  assert.equal(r.paused, true);
  const a = alertsSince(sent0);
  assert.equal(a.length, 1);
  assert.equal(a[0].subject, '【止まっています】設定の見出しの行が変わっています');
  assert.equal(a[0].to, 'owner@example.com');
  S.data = JSON.parse(keep);
  ctx.YSheets.setSetting('知らせ先', 'owner@example.com');
  sim.setNow(sim.getNow() + 5 * 60000);
  assert.ok(!ctx.YMain.run({}).paused);
});
