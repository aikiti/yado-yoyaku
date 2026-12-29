/**
 * 清掃用のシートの採点の道具（仮想試験運用/tools/clean_check.js）が、違いを拾えるかを確かめる（12/20）。
 * 道具は仕組み（YClean）とは別の作りで表を組み立てる。見本の架空の台帳（全部の形が入っている）で
 *  - 仕組みの表と道具の表が、14列ぜんぶ同じになる
 *  - シートのセルを1つ変えると、どの列でも「違い」になる（何も拾わない採点で「違い0件」と言わないため）
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { loadGas, plain } = require('./load_gas.js');
const M = require('../tools/clean_mihon_rows.js');
const CC = require(path.join(__dirname, '..', '仮想試験運用', 'tools', 'clean_check.js'));

const ctx = loadGas({});
const rooms = M.roomsFrom(ctx);
const HEADS = { key: '予約キー', numbers: '予約番号', channel: '経路', status: '状態', guest: '氏名', checkin: 'チェックイン日', checkinTime: 'チェックイン時刻',
  checkout: 'チェックアウト日', nights: '泊数', roomId: '部屋番号', roomName: '部屋', adults: '大人', children: '子ども', breakfast: '朝食', plan: 'プラン',
  amount: '予約時の金額', requests: '要望', phone: '電話', flags: '確かめること', memo: 'メモ' };
/** 台帳の行を、道具が読む形（見出しをキーにした表）にする */
const tableOf = (rows) => rows.map((r) => { const o = {}; Object.keys(HEADS).forEach((k) => { o[HEADS[k]] = r[k]; }); return o; });
const sheetOf = (rows, today) => plain(ctx.YClean.build(rows, rooms, today, { checkinTime: '15:00' }).values);
const wantOf = (rows, today) => CC.buildRows(CC.staysOfLedger(tableOf(rows), rooms.map((r) => ({ id: r.id, name: r.name })), '15:00'), rooms, today);

test('見本の台帳: 仕組みの表と、採点の道具が別に組み立てた表が、14列ぜんぶ同じ', () => {
  const got = CC.compare(sheetOf(M.ROWS, M.TODAY), wantOf(M.ROWS, M.TODAY), '');
  assert.deepEqual(got.problems, []);
  assert.equal(got.cells, 14 + 9 * 14 * 14);
});

test('日付をずらしても同じ（1日ずつ30日。重なり・団体・連泊の境目を通る）', () => {
  for (let i = -10; i < 20; i++) {
    const d = ctx.YDates.addDays(M.TODAY, i);
    assert.deepEqual(CC.compare(sheetOf(M.ROWS, d), wantOf(M.ROWS, d), '').problems, [], d);
  }
});

test('シートのセルを1つ変えると、どの列でも違いになる', () => {
  const base = sheetOf(M.ROWS, M.TODAY);
  const want = wantOf(M.ROWS, M.TODAY);
  for (let c = 0; c < 14; c++) {
    const rows = base.map((r) => r.slice());
    const i = 1 + ((c * 17) % (rows.length - 1));
    rows[i][c] = rows[i][c] === '' ? '×' : '';
    const p = CC.compare(rows, want, '').problems;
    assert.equal(p.length, 1, (c + 1) + '列目');
    assert.ok(p[0].indexOf('「' + CC.HEAD[c] + '」') >= 0, p[0]);
  }
  // 数字の列に文字の数字が入っても違い（工程表は数として読む）
  const rows = base.map((r) => r.slice());
  const k = rows.findIndex((r, i) => i > 0 && typeof r[12] === 'number');
  rows[k][12] = String(rows[k][12]);
  assert.match(CC.compare(rows, want, '').problems[0], /文字と数の違い/);
});

test('見出し・行の数・右に足された列・古い日付のままのシートも違いになる', () => {
  const base = sheetOf(M.ROWS, M.TODAY), want = wantOf(M.ROWS, M.TODAY);
  const head = base.map((r) => r.slice());
  head[0][1] = '部屋名';
  assert.equal(CC.compare(head, want, '').problems.length, 1);
  assert.ok(CC.compare(base.slice(0, -1), want, '').problems.some((x) => /行の数/.test(x)));
  const wide = base.map((r) => r.slice());
  wide[3].push('メモ');
  assert.ok(CC.compare(wide, want, '').problems.some((x) => /決めていない列/.test(x)));
  // 仕組みが1日止まって、昨日の表のまま
  const stale = CC.compare(base, wantOf(M.ROWS, ctx.YDates.addDays(M.TODAY, 1)), '').problems;
  assert.ok(stale.length > 100, '古い表は、ほとんどの行が違いになる（' + stale.length + '）');
});

test('正解（部屋・日付・人数・サイト）から組み立てた表でも、見本の台帳と同じになる', () => {
  // 見本の台帳を、仮想試験運用の正解の形（予約ごとに rooms）にまとめ直す。人数のない行は 0（正解の書き方）
  const act = {}, info = {};
  M.ROWS.filter((r) => r.status === '確定').forEach((r) => {
    const bid = r.numbers + '|' + r.checkin;
    act[bid] = act[bid] || { rooms: [], checkin: r.checkin, checkout: r.checkout };
    act[bid].rooms.push({ id: r.roomId, adults: r.adults === '' ? 0 : r.adults, children: r.children === '' ? 0 : r.children });
    const site = /Booking/.test(r.channel) ? 'booking' : /Expedia/.test(r.channel) ? 'expedia' : (/楽天/.test(r.channel) && /^\d+$/.test(r.numbers)) ? 'rintl' : 'ほか';
    info[bid] = { site, bike: /bicycle|サイクリング/.test(r.requests + r.plan) };
  });
  const want = CC.buildRows(CC.staysOfTruth(act, info), rooms, M.TODAY);
  const got = CC.compare(sheetOf(M.ROWS, M.TODAY), want, '');
  assert.deepEqual(got.problems, []);
  // 入る時刻は正解にないので見ない。そのほかの列は見ている
  assert.ok(got.cells > 14 + 9 * 14 * 12, String(got.cells));
});
