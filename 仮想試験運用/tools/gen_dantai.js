#!/usr/bin/env node
/**
 * 仮想試験運用の「団体の組」を作る（12/9 夜。フォームの「部屋」をチェックの形にして、旅行会社の団体を1回で入れる）。
 *
 * 旅行会社の団体（1回に7室・9室など）を、宿の方の役がフォームで入れる流れ。メールはない（AI を使わない）。
 * ツアーの名前・旅行社・お名前・電話番号はすべて架空。本物の旅行会社の予定表からは写していない。
 *
 *   node 仮想試験運用/tools/gen_dantai.js
 *   SET=dantai node 仮想試験運用/tools/run_sim.js          … これだけで流す（1/18〜1/23 の6日。10秒ほど）
 *
 * 出力:
 *   dummy/answers_dantai.json  … 正解。forms（宿の方の役が送るフォーム）・ops（宿の方の役の手直し）・sim（流す期間）
 *   dummy/reads_dantai.json    … AI の答え（メールがないので空）
 *
 * 入れる形（16回）:
 *   D01 7室の新規（1/21 に泊まる。毎朝の紙とカレンダーにも出る） D02 その二度押し（3秒あと）
 *   D03 9室の新規（宿研は「はい」） D04 その日付の移動（9室を全部選ぶ） D05 1部屋だけの取消（しおⅡ）
 *   D06 2室の新規 D07 4分後に雫を足して送り直し（前の予約に部屋を足す）
 *   D08 日付の移動で1部屋しか選ばない（【要確認】） D09 全部の部屋で送り直す → 宿の方の役が D08 を「登録せずに片づける」
 *   D10 1部屋だけ別の部屋に替える（元の部屋を選ぶ） D11 部屋を足す変更（人数も変わる） D12 全部の部屋の取消
 *   D13 1室の新規（D04 のあとの空いた部屋） D14 別々の予約の部屋をまとめて取消（【要確認】）→ 宿の方の役が片づける
 *   D15 3室の新規（1/23 に泊まる） D16 人数の合計が入った1つ目の部屋（暁）だけの取消（人数を朝霧の行に移す。12/9 夜に足した）
 *
 * 乱数は使わない。何度作っても同じものができる。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const SET = 'dantai';
const OUT_ANS = path.join(ROOT, 'dummy', 'answers_' + SET + '.json');
const OUT_READS = path.join(ROOT, 'dummy', 'reads_' + SET + '.json');

const utc = (ymd) => { const [y, m, d] = ymd.split('-').map(Number); return Date.UTC(y, m - 1, d); };
const addDays = (ymd, n) => new Date(utc(ymd) + n * 864e5).toISOString().slice(0, 10);

// 部屋（gen_dummy.js と同じ。並びは部屋シートの順）
const ROOMS = [
  { id: 'R1', name: '暁', cap: 4 }, { id: 'R2', name: '朝霧', cap: 3 }, { id: 'R3', name: '若草', cap: 5 },
  { id: 'R4', name: '雫', cap: 2 }, { id: 'R5', name: 'しおⅠ', cap: 3 }, { id: 'R6', name: 'しおⅡ', cap: 3 },
  { id: 'R7', name: '蘭', cap: 6 }, { id: 'R8', name: '桐', cap: 6 }, { id: 'R9', name: 'ひなた', cap: 7 }
];
const idOf = (name) => ROOMS.find((r) => r.name === name).id;
const ORDER = ROOMS.map((r) => r.id);
const SEVEN = ['暁', '若草', '朝霧', '雫', 'しおⅠ', 'しおⅡ', 'ひなた'];  // 旅行会社の7室の組（フォームでチェックする順はばらばら）
const NINE = ROOMS.map((r) => r.name);

/** 正解の予約。人数の合計は部屋シートの順で最初の部屋に入れる（台帳と同じ。毎朝の朝食の人数は合計で比べる） */
function truth(bid, o) {
  const ids = o.rooms.map(idOf).sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
  return {
    bid, number: null, guest: o.guest,
    rooms: ids.map((id, i) => ({ id, adults: i === 0 ? o.adults : 0, children: 0 })),
    checkin: o.checkin, checkout: addDays(o.checkin, o.nights), nights: o.nights,
    breakfast: o.breakfast, channel: o.channel
  };
}

const forms = [];
function form(id, at, resp, ans) {
  forms.push({ id, resp: Object.assign({ at }, resp), ans: Object.assign({ voice: false }, ans) });
}

// ---- ツアー A（7室・1/21 に泊まる） ----
const A = { guest: '試験サイクル旅行社 ツアーA', checkin: '2027-01-21', nights: 1, rooms: SEVEN, adults: 14, breakfast: 'あり', channel: 'メール' };
const respA = {
  kind: '新規', via: 'メール', name: A.guest, phone: '', checkin: A.checkin, nights: '1', room: SEVEN.slice(), adults: '14', children: '0',
  breakfast: '朝食あり', time: '16:00', memo: '自転車14台', yado: 'あとで'
};
form('D01', '2027-01-18 09:10', respA, { kind: 'new', bid: 'dA', expect: '登録', channel: 'メール', truth: truth('dA', A), nameEntered: A.guest, nameTruth: A.guest });
form('D02', { base: '2027-01-18 09:10', sec: 3 }, respA, { kind: 'new', bid: 'dA', expect: '読み飛ばし', channel: 'メール', doubleOf: true, gapSec: 3, truth: truth('dA', A) });

// ---- ツアー B（9室・4月） ----
const B = { guest: '試験サイクル旅行社 ツアーB', checkin: '2027-04-05', nights: 2, rooms: NINE, adults: 21, breakfast: 'あり', channel: 'FAX' };
form('D03', '2027-01-18 14:20', {
  kind: '新規', via: 'FAX', name: B.guest, phone: '', checkin: B.checkin, nights: '2', room: NINE.slice().reverse(), adults: '21', children: '0',
  breakfast: '朝食あり', time: '17:00', memo: '', yado: 'はい'
}, { kind: 'new', bid: 'dB', expect: '登録', channel: 'FAX', truth: truth('dB', B), nameEntered: B.guest, nameTruth: B.guest });
const B2 = Object.assign({}, B, { checkin: '2027-04-12' });
form('D04', '2027-01-19 10:05', { kind: '変更', checkin: B2.checkin, room: NINE.slice(), origRoom: '（同じ）', origDate: B.checkin, yado: 'あとで' },
  { kind: 'change', bid: 'dB', expect: '登録', channel: 'FAX', truth: truth('dB', B2) });
const B3 = Object.assign({}, B2, { rooms: NINE.filter((n) => n !== 'しおⅡ') });
form('D05', '2027-01-19 15:30', { kind: '取消', checkin: B2.checkin, room: ['しおⅡ'], yado: 'あとで' },
  { kind: 'cancel', bid: 'dB', expect: '登録', channel: 'FAX', truth: truth('dB', B3), partial: true });

// ---- 2室の電話（部屋を足して送り直す・変更をいくつか） ----
const C = { guest: '試験 一郎', checkin: '2027-05-03', nights: 1, rooms: ['暁', '若草'], adults: 6, breakfast: 'なし', channel: '電話' };
const respC = { kind: '新規', via: '電話', name: '試験 一郎', phone: '090-0000-7001', checkin: C.checkin, nights: '1', room: ['若草', '暁'], adults: '6', children: '0', breakfast: '素泊まり', time: '未定', memo: '', yado: 'あとで' };
form('D06', '2027-01-20 11:00', respC, { kind: 'new', bid: 'dC', expect: '登録', channel: '電話', truth: truth('dC', C), nameEntered: '試験 一郎', nameTruth: '試験 一郎' });
const C2 = Object.assign({}, C, { rooms: ['暁', '若草', '雫'], adults: 8 });
form('D07', '2027-01-20 11:04', Object.assign({}, respC, { room: ['暁', '若草', '雫'], adults: '8' }),
  { kind: 'new', bid: 'dC', expect: '登録', channel: '電話', truth: truth('dC', C2), grown: true });
form('D08', '2027-01-20 16:10', { kind: '変更', checkin: '2027-05-10', room: ['暁'], origRoom: '（同じ）', origDate: C.checkin, yado: 'あとで' },
  { kind: 'change', bid: 'dC', expect: '要確認', channel: '電話', why: '2部屋以上の予約の一部だけ' });
const C3 = Object.assign({}, C2, { checkin: '2027-05-10' });
form('D09', '2027-01-20 16:40', { kind: '変更', checkin: '2027-05-10', room: ['暁', '若草', '雫'], origRoom: '（同じ）', origDate: C.checkin, yado: 'あとで' },
  { kind: 'change', bid: 'dC', expect: '登録', channel: '電話', truth: truth('dC', C3) });
const C4 = Object.assign({}, C3, { rooms: ['暁', '若草', '桐'] });
form('D10', '2027-01-21 10:15', { kind: '変更', checkin: '2027-05-10', room: ['桐'], origRoom: '雫', origDate: '2027-05-10', yado: 'あとで' },
  { kind: 'change', bid: 'dC', expect: '登録', channel: '電話', truth: truth('dC', C4) });
const C5 = Object.assign({}, C4, { rooms: ['暁', '若草', '桐', 'ひなた'], adults: 10 });
form('D11', '2027-01-21 13:00', { kind: '変更', checkin: '2027-05-10', room: ['暁', '若草', '桐', 'ひなた'], adults: '10', origRoom: '（同じ）', origDate: '2027-05-10', yado: 'あとで' },
  { kind: 'change', bid: 'dC', expect: '登録', channel: '電話', truth: truth('dC', C5) });
form('D12', '2027-01-22 09:30', { kind: '取消', checkin: '2027-05-10', room: ['暁', '若草', '桐', 'ひなた'], yado: 'あとで' },
  { kind: 'cancel', bid: 'dC', expect: '登録', channel: '電話' });

// ---- 空いた部屋に1室・別々の予約をまとめて取り消そうとする ----
const D = { guest: '試験 花子', checkin: '2027-04-12', nights: 1, rooms: ['しおⅡ'], adults: 2, breakfast: 'あり', channel: '電話' };
form('D13', '2027-01-22 11:00', { kind: '新規', via: '電話', name: '試験 花子', phone: '080-0000-7002', checkin: D.checkin, nights: '1', room: ['しおⅡ'], adults: '2', children: '0', breakfast: '朝食あり', time: '15:00', memo: '', yado: 'あとで' },
  { kind: 'new', bid: 'dD', expect: '登録', channel: '電話', truth: truth('dD', D), nameEntered: '試験 花子', nameTruth: '試験 花子' });
form('D14', '2027-01-22 15:00', { kind: '取消', checkin: '2027-04-12', room: ['暁', 'しおⅡ'], yado: 'あとで' },
  { kind: 'cancel', bid: 'dD', expect: '要確認', channel: '電話', why: '別々の予約の部屋' });

// ---- ツアー E（3室・1/23 に泊まる）。人数の合計が入った暁だけを取り消す（残る朝霧に人数を移す。正解も部屋シートの順で最初の部屋に合計） ----
const E = { guest: '試験サイクル旅行社 ツアーE', checkin: '2027-01-23', nights: 1, rooms: ['暁', '朝霧', '雫'], adults: 6, breakfast: 'あり', channel: 'メール' };
form('D15', '2027-01-22 16:00', {
  kind: '新規', via: 'メール', name: E.guest, phone: '', checkin: E.checkin, nights: '1', room: ['雫', '暁', '朝霧'], adults: '6', children: '0',
  breakfast: '朝食あり', time: '16:30', memo: '', yado: 'あとで'
}, { kind: 'new', bid: 'dE', expect: '登録', channel: 'メール', truth: truth('dE', E), nameEntered: E.guest, nameTruth: E.guest });
const E2 = Object.assign({}, E, { rooms: ['朝霧', '雫'] });
form('D16', '2027-01-22 17:00', { kind: '取消', checkin: E.checkin, room: ['暁'], yado: 'あとで' },
  { kind: 'cancel', bid: 'dE', expect: '登録', channel: 'メール', truth: truth('dE', E2), partial: true });

// 宿の方の役の手直し: 【要確認】に回ったフォームの行を、送り直したあと（または確かめたあと）「登録せずに片づける」
const ops = [
  { at: '2027-01-21 09:00', do: 'dismissForm', form: 'D08', shape: '日付の移動で1部屋しか選ばずに【要確認】。全部の部屋で送り直したので、この行は登録せずに片づける' },
  { at: '2027-01-23 09:00', do: 'dismissForm', form: 'D14', shape: '別々の予約の部屋をまとめて取り消そうとして【要確認】。電話で確かめたら取消ではなかったので、登録せずに片づける' }
];

const bookings = {};
forms.forEach((f) => { if (f.ans.truth) bookings[f.ans.bid] = f.ans.truth; });

const ans = {
  made: 'gen_dantai.js（12/9 夜。旅行会社の団体をフォーム1回で入れる）',
  window: ['2027-01-18 00:00', '2027-01-23 23:59'],
  sim: { now0: '2027-01-17 22:00', start: '2027-01-18 00:00', end: '2027-01-24 00:00' },
  rooms: ROOMS,
  mails: [],
  forms,
  ops,
  bookings,
  overlaps: []
};
fs.writeFileSync(OUT_ANS, JSON.stringify(ans, null, 1) + '\n');
fs.writeFileSync(OUT_READS, '{}\n');
console.log('フォーム ' + forms.length + '回・手直し ' + ops.length + 'つ → ' + path.relative(ROOT, OUT_ANS));
