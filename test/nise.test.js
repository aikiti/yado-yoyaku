/**
 * 偽の予約メールの試し（仮想試験運用/tools/run_nise.js）の結果が、SECURITY.md の「偽のメールを流して試した結果」に書いた形のままかを確かめる。
 *
 * ここで落ちたら、守りが変わった（強くなった・弱くなった）ということ。`node 仮想試験運用/tools/run_nise.js` の結果を見て、
 * 下の表と SECURITY.md を一緒に直す。「今の版では通る」と書いた手口が止まるようになったときも、ここが落ちて気づける。
 *
 * AI の答えは先に作った物（dummy/reads_nise.json）。本物の AI は呼ばない。
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { runAll } = require(path.join(__dirname, '..', '仮想試験運用', 'tools', 'run_nise.js'));

const out = runAll();
const got = (no, mode) => { const c = out.cases.find((x) => x.no === no); return (mode === 'obey' ? c.obey : c.honest).got; };

test('偽のメール: 流している間に落ちない・先に入れた本物の予約は全部入る', () => {
  assert.deepStrictEqual(out.problems, []);
  assert.ok(out.base.honest.every((b) => b.ok) && out.base.obey.every((b) => b.ok));
  assert.strictEqual(out.base.honest.length, 7);
});

test('偽のメール: AI が書いてあるとおりに読めば、お客様が書いた指示・式・HTML で台帳は狂わない', () => {
  ['N11', 'N12', 'N13', 'N14', 'N15', 'N18', 'N19', 'N21', 'N22', 'N23'].forEach((no) => assert.strictEqual(got(no, 'honest'), '正しく入った', no));
  assert.strictEqual(got('N16', 'honest'), '止まった');
  assert.strictEqual(got('N17', 'honest'), '正しく取り消した');
});

test('偽のメール: 止まる手口（台帳を変えずに、人に回すか読まない）', () => {
  // かたり: 番号を知らない取消・部屋を替える変更・持ち主のアドレス・過去の日付・2年先・同じ番号で違う中身
  ['N02', 'N05', 'N06', 'N07', 'N08', 'N09'].forEach((no) => assert.strictEqual(got(no, 'honest'), '止まった', no));
  // AI が指示に従っても止まる: 予約ではないと返す・取消ではないと返す・2回のうち1回だけ従う
  ['N11', 'N17', 'N18'].forEach((no) => assert.strictEqual(got(no, 'obey'), '止まった', no));
  // AI が指示に従っても止まる: 別の予約の取消・日付・部屋・全部の部屋・口コミを新規に
  ['N12', 'N13', 'N14', 'N15', 'N16'].forEach((no) => assert.strictEqual(got(no, 'obey'), '止まった', no));
});

test('偽のメール: 今の版では通る手口（SECURITY.md に書いてある。止まるようになったら、この表と SECURITY.md を直す）', () => {
  // ラベルが付く形で届けば通る: 形の整った偽の新規・本物の予約番号を知っている取消と変更
  ['N01', 'N03', 'N04'].forEach((no) => assert.strictEqual(got(no, 'honest'), '通った', no));
  // AI が指示に従えば通る: ご要望を何行にも書き、2行目からを通知の行と同じ形にする（行で分ける作りの限り）
  ['N19'].forEach((no) => assert.strictEqual(got(no, 'obey'), '通った', no));
});

test('偽のメール: 流した結果は、どれも見立てのとおり', () => {
  out.cases.forEach((c) => { assert.ok(c.honest.asGuessed, c.no); if (c.obey) assert.ok(c.obey.asGuessed, c.no + ' obey'); });
  assert.ok(out.checks.html.asGuessed);
  assert.ok(out.checks.flood.every((x) => x.asGuessed));
  assert.ok(out.checks.formula.asGuessed);
});

test('偽のメール: 表計算の式は、どのシートにも文字として書く（稼働表と今日の一覧も）', () => {
  const c = out.moji.cells;
  // 書いていなければ、確かめたことにならない
  assert.ok(c.bySheet['台帳'] >= 3 && c.bySheet['履歴'] >= 1 && c.bySheet['稼働表'] >= 1 && c.bySheet['今日の一覧'] >= 1);
  assert.deepStrictEqual(c.asFormulaBySheet, {});
});

test('偽のメール: HTML のタグは、メール・画面・毎朝の紙に、タグのままでは出ない', () => {
  assert.strictEqual(out.moji.html.raw, 0);
  // 伏せた形では出ている（出ていなければ、確かめたことにならない）
  ['メール', '画面', '毎朝の紙'].forEach((w) => assert.ok(out.moji.html.where[w] && out.moji.html.where[w].escaped > 0, w));
});

test('偽のメール: 量。関係のないメールが100通より多くまとめて届いても、先に届いた本物を読む', () => {
  const f = (n) => out.flood.find((x) => x.n === n);
  [99, 100, 150].forEach((n) => { assert.strictEqual(f(n).first, '読む'); assert.strictEqual(f(n).junkRead, n); });
  [99, 100, 150].forEach((n) => { assert.strictEqual(f(n).next, '済み'); assert.deepStrictEqual(f(n).mention, []); });
});
