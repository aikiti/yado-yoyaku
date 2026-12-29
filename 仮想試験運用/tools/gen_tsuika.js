#!/usr/bin/env node
/**
 * 仮想試験運用の「追加の形」を作る（12/6）。
 *
 * 12/5 の夜、直した問題を1つずつ今の版に戻して2か月分のダミーを流したら、17個のうち10個は採点が気づかなかった。
 * 気づけなかったわけは3つ: 入力にその形がない・宿の方の役がその操作をしない・採点がそこを見ていない。
 * ここでは「入力の形」と「宿の方の役の操作」を足す（採点の見る所は run_sim.js に足した）。仕組み（src/）は変えない。
 *
 *   node 仮想試験運用/tools/gen_tsuika.js
 *
 * 出力:
 *   dummy/mails_tsuika/*.txt   … メール13通（すべて架空の宿・サイト・お客様。届くのは 1/12〜1/15、泊まる日は 2027年4月。
 *                                 元の予約が台帳にない取消の1通だけは、空きのカレンダーの見比べ（今日から30日）に入るように 1/24〜1/26）
 *   dummy/answers_tsuika.json  … 正解。mails・ops（宿の方の役が台帳などを手で直す操作）・sim（これだけで流すときの期間）
 *   dummy/reads_tsuika.json    … 理想の AI の答え（配列は、読むたびに順に返す答え）
 *
 * 流し方:
 *   SET=tsuika node 仮想試験運用/tools/run_sim.js              … これだけで流す（1/12〜1/17 の6日。20秒ほど）
 *   PLUS=tsuika node 仮想試験運用/tools/run_sim.js             … 2か月分に重ねて流す（もとの197件の流れは変えない）
 *
 * 泊まる日を4月にしたのは、もとの予約（最後のチェックアウトが 4/2）と部屋がぶつからないようにするため。
 * 元の予約が台帳にない取消（913）は台帳に何も入れないので、1月でもぶつからない（雫の 1/24・1/25 の夜は、2か月分のどの時点でも空いている）。
 * 乱数は使わない。何度作っても同じものができる。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const SET = 'tsuika';
const OUT_MAILS = path.join(ROOT, 'dummy', 'mails_' + SET);
const OUT_ANS = path.join(ROOT, 'dummy', 'answers_' + SET + '.json');
const OUT_READS = path.join(ROOT, 'dummy', 'reads_' + SET + '.json');

// ---------- 日付 ----------
const utc = (ymd) => { const [y, m, d] = ymd.split('-').map(Number); return Date.UTC(y, m - 1, d); };
const addDays = (ymd, n) => new Date(utc(ymd) + n * 864e5).toISOString().slice(0, 10);
const wday = (ymd) => new Date(utc(ymd)).getUTCDay();
const WJ = '日月火水木金土';
const parts = (ymd) => ymd.split('-').map(Number);
const pad = (n) => String(n).padStart(2, '0');
const yen = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const tnDate = (ymd, time) => { const [y, m, d] = parts(ymd); return y + '年' + m + '月' + d + '日（' + WJ[wday(ymd)] + '）' + time; };
const smDate = (ymd) => { const [y, m, d] = parts(ymd); return y + '/' + pad(m) + '/' + pad(d) + '(' + WJ[wday(ymd)] + ')'; };

// ---------- 部屋（gen_dummy.js と同じ） ----------
const ROOMS = [
  { id: 'R1', name: '暁', en: 'Akatsuki House', cap: 4, rate: 14000 },
  { id: 'R2', name: '朝霧', en: 'Asagiri House', cap: 3, rate: 13000 },
  { id: 'R3', name: '若草', en: 'Wakakusa Villa', cap: 5, rate: 16000 },
  { id: 'R4', name: '雫', en: 'Shizuku House', cap: 2, rate: 12000 },
  { id: 'R5', name: 'しおⅠ', en: 'Shio I Cottage', cap: 3, rate: 15000 },
  { id: 'R6', name: 'しおⅡ', en: 'Shio II Cottage', cap: 3, rate: 15000 },
  { id: 'R7', name: '蘭', en: 'Ran House', cap: 6, rate: 18000 },
  { id: 'R8', name: '桐', en: 'Kiri Machiya', cap: 6, rate: 17500 },
  { id: 'R9', name: 'ひなた', en: 'Hinata House', cap: 7, rate: 20000 }
];
const room = (id) => ROOMS.find((r) => r.id === id);

// ---------- AI の答えの形（gen_dummy.js と同じ） ----------
function D(year, month, day, wd, time, text) { return { year, month, day, weekday_text: wd, time, text }; }
const N0 = D(null, null, null, null, null, null);
function R(text, guess, adults, children) {
  return { text, guess, adults: adults === undefined ? null : adults, children: children === undefined ? null : children };
}
function A(o) {
  return Object.assign({
    kind: null, not_booking_type: null, site: null, facility: null, booking_numbers: [], booking_number_text: null,
    guest_name: null, checkin: N0, checkout: N0, nights: null, nights_text: null, rooms: [], adults: null, children: null,
    infants: null, people_text: null, breakfast: 'unknown', plan: null, amount: null, requests: null, concerns: []
  }, o);
}

const mails = [];  // {file, at, from, subject, contentType, body, ans, read}
const truthOf = (o, rooms) => ({ bid: o.bid, number: o.number, guest: o.guest, rooms: rooms.map((r) => ({ id: r.id, adults: r.adults, children: r.children || 0 })),
  checkin: o.checkin, checkout: addDays(o.checkin, o.nights), nights: o.nights, breakfast: 'なし', channel: o.channel });

/**
 * たびねこ予約（架空）の新規のメール。書式は gen_dummy.js と同じ。
 * o: {no, at, bid, number, guest, checkin, nights, roomText, guess, adults, amount, roomCount, contact, requests,
 *     rooms（正解の部屋）, expect, fix, provisional, pin, shape（足した形）, forNo（付録の何番の問題のためか）, read2Text（2回目の読みで写す文字）}
 */
function tabineko(o) {
  const co = addDays(o.checkin, o.nights);
  const [ciy, cim, cid] = parts(o.checkin), [coy, com, cod] = parts(co);
  const ciText = tnDate(o.checkin, '15:00'), coText = tnDate(co, '10:00');
  const people = '大人' + o.adults + '名';
  const lines = ['見本の宿 御中', '', 'たびねこ予約より、新しいご予約が入りました。', '', '━━━━━━━━━━━━━━━━',
    '■予約番号　　：' + o.number, '■宿泊者名　　：' + o.guest + ' 様', '■チェックイン：' + ciText, '■チェックアウト：' + coText, '■泊数　　　　：' + o.nights + '泊'];
  if (o.roomCount) lines.push('■部屋数　　　：' + o.roomCount + '室');
  lines.push('■お部屋　　　：' + o.roomText, '■人数　　　　：' + people, '■プラン　　　：素泊まり', '■料金合計　　：' + yen(o.amount) + '円（税込）');
  if (o.contact) lines.push('■電話番号　　：' + o.contact.phone, '■ご住所　　　：' + o.contact.address, '■メール　　　：' + o.contact.mail);
  if (o.requests) lines.push('■ご要望　　　：' + o.requests);
  lines.push('━━━━━━━━━━━━━━━━', '', '※このメールは送信専用です。', 'たびねこ予約 宿泊施設サポート', '');
  const read = (roomText) => A({ site: 'たびねこ予約', facility: '見本の宿', kind: 'new', booking_numbers: [o.number], booking_number_text: o.number, guest_name: o.guest,
    checkin: D(ciy, cim, cid, WJ[wday(o.checkin)], '15:00', ciText), checkout: D(coy, com, cod, WJ[wday(co)], '10:00', coText),
    nights: o.nights, nights_text: o.nights + '泊', rooms: [R(roomText, o.guess)], adults: o.adults, children: 0,
    people_text: people, breakfast: 'no', plan: '素泊まり', amount: o.amount, requests: o.readRequests || o.requests || null });
  const file = o.no + '_tabineko_new.txt';
  const ans = { file, at: o.at, kind: 'new', bid: o.bid, site: 'tabineko', expect: o.expect || '登録',
    truth: truthOf(Object.assign({ channel: 'たびねこ予約' }, o), o.rooms), shape: o.shape, forNo: o.forNo, pin: o.pin || {} };
  if (o.fix) ans.fix = o.fix;
  if (o.provisional) ans.provisional = o.provisional;
  if (o.secrets) ans.secrets = o.secrets;
  mails.push({ file, at: o.at, from: 'たびねこ予約 <noreply@tabineko.example>', subject: '【たびねこ予約】新規予約のお知らせ（予約番号 ' + o.number + '）',
    contentType: 'text/plain', body: lines.join('\n'), ans, read: o.read2Text ? [read(o.roomText), read(o.read2Text)] : read(o.roomText) });
  return file;
}

// ---------- 入力の形 1: 番号のない「しお」 ----------
// 先に しおⅠ を1件入れておき、同じ夜の「しお」が空いている しおⅡ に入るかを見る。次の「しお」は、どちらも空いているので番号の小さい しおⅠ に入る
tabineko({ no: '901', at: '2027-01-12 10:10', bid: 't01', number: 'TN-260001', guest: '有馬 透', checkin: '2027-04-12', nights: 2,
  roomText: '一棟貸し「しおⅠ」', guess: 'R5', adults: 2, amount: 30000, rooms: [{ id: 'R5', adults: 2 }],
  shape: '次の「しお」の置き場を決めるための、ふつうの しおⅠ の予約', forNo: 8 });
tabineko({ no: '902', at: '2027-01-12 10:40', bid: 't02', number: 'TN-260002', guest: '乾 佳代', checkin: '2027-04-13', nights: 1,
  roomText: '一棟貸し「しお」', guess: 'R5', adults: 2, amount: 15000, rooms: [{ id: 'R6', adults: 2 }],
  shape: '部屋の名前が番号のない「しお」。しおⅠ が埋まっている夜なので、空いている しおⅡ に入るのが正解', forNo: 8 });
tabineko({ no: '903', at: '2027-01-12 11:20', bid: 't03', number: 'TN-260003', guest: '宇野 聡', checkin: '2027-04-16', nights: 1,
  roomText: '一棟貸し「しお」', guess: 'R5', adults: 3, amount: 19500, rooms: [{ id: 'R5', adults: 3 }],
  shape: '部屋の名前が番号のない「しお」。どちらも空いている夜なので、番号の小さい しおⅠ に入るのが正解', forNo: 8 });

// ---------- 入力の形 2: 部屋数 2室 ----------
tabineko({ no: '904', at: '2027-01-13 09:30', bid: 't04', number: 'TN-260004', guest: '江口 遥', checkin: '2027-04-19', nights: 1,
  roomText: '一棟貸し「しお」', guess: 'R5', adults: 4, amount: 30000, roomCount: 2, rooms: [{ id: 'R5', adults: 4 }, { id: 'R6', adults: 0 }],
  shape: '「部屋数：2室」で、部屋の名前は「しお」が1つだけ。しおⅠ と しおⅡ の両方に入るのが正解', forNo: 9 });
tabineko({ no: '905', at: '2027-01-13 10:05', bid: 't05', number: 'TN-260005', guest: '尾崎 守', checkin: '2027-04-19', nights: 1,
  roomText: '一棟貸し「若草」', guess: 'R3', adults: 5, amount: 29000, roomCount: 2, rooms: [{ id: 'R3', adults: 5 }, { id: 'R2', adults: 0 }],
  expect: '要確認', fix: { set: { '部屋番号': 'R3・R2' }, why: '部屋数と読めた部屋の数が合わない' },
  provisional: { floating: 2, checkin: '2027-04-19', checkout: '2027-04-20' },
  shape: '「部屋数：2室」で、部屋の名前は「若草」が1つだけ。1部屋分だけ入れずに【要確認】に回るのが正解', forNo: 9 });

// ---------- 入力の形 3: 2回読んだ答えが、写し方だけ違う ----------
tabineko({ no: '906', at: '2027-01-13 13:15', bid: 't06', number: 'TN-260006', guest: '加納 潤', checkin: '2027-04-22', nights: 1,
  roomText: '一棟貸し「星見の間」', read2Text: 'お部屋　　　：一棟貸し「星見の間」', guess: 'UNKNOWN', adults: 4, amount: 20000, rooms: [{ id: 'R9', adults: 4 }],
  expect: '要確認', fix: { set: { '部屋番号': 'R9' }, why: '別名にない部屋の名前' }, provisional: { floating: true, checkin: '2027-04-22', checkout: '2027-04-23' },
  shape: '別名にない部屋の名前で、AI の2回の答えが写し方だけ違う（1回目は名前だけ、2回目は見出しごと）。理由は「別名にない」と出るのが正解（「2回読んで食い違った」ではない）', forNo: 11 });

// ---------- 入力の形 4: 2部屋の予約の、1部屋だけの取消 ----------
(function soramamePair() {
  const o = { bid: 't07', number: 'SM-57001', guest: '郡司 航', checkin: '2027-04-24', nights: 1, channel: 'そらまめトラベル' };
  const co = addDays(o.checkin, o.nights);
  const [ciy, cim, cid] = parts(o.checkin), [coy, com, cod] = parts(co);
  const span = smDate(o.checkin) + '〜' + smDate(co);
  const from = 'そらまめトラベル <info@soramame-travel.example>';
  const tail = ['', '------------------------------', 'そらまめトラベル 宿泊施設窓口', 'info@soramame-travel.example', '------------------------------', ''];
  const both = [{ id: 'R1', adults: 2 }, { id: 'R2', adults: 2 }];
  const base = { site: 'そらまめトラベル', facility: '見本の宿', booking_numbers: [o.number], booking_number_text: o.number, guest_name: o.guest,
    checkin: D(ciy, cim, cid, WJ[wday(o.checkin)], null, span), checkout: D(coy, com, cod, WJ[wday(co)], null, span), nights: 1, nights_text: '1泊' };
  // 新規（2部屋）
  const f1 = '907_soramame_new.txt';
  mails.push({ file: f1, at: '2027-01-14 09:20', from, subject: '【そらまめトラベル】予約受付のご連絡 予約ID:' + o.number, contentType: 'text/plain',
    body: ['見本の宿 ご担当者様', '', 'そらまめトラベルで、次のご予約を受け付けました。', '内容をご確認ください。', '', '【予約ID】' + o.number, '【予約区分】新規',
      '【代表者名】' + o.guest + ' 様', '【宿泊日】' + span, '【泊数】1泊', '【客室数】2室', '【客室1】' + room('R1').en + '（大人2名）', '【客室2】' + room('R2').en + '（大人2名）',
      '【人数】合計 大人4名', '【プラン】素泊まり', '【お支払い金額】27,000円（税込・2室合計）', '【到着予定時刻】未入力', '【備考】なし'].concat(tail).join('\n'),
    ans: { file: f1, at: '2027-01-14 09:20', kind: 'new', bid: o.bid, site: 'soramame', expect: '登録', truth: truthOf(o, both),
      shape: '次の「1部屋だけの取消」のもとになる、2部屋の予約', forNo: 25, pin: {} },
    read: A(Object.assign({}, base, { kind: 'new', rooms: [R(room('R1').en, 'R1', 2, 0), R(room('R2').en, 'R2', 2, 0)], adults: 4, children: 0,
      people_text: '合計 大人4名', breakfast: 'no', plan: '素泊まり', amount: 27000 })) });
  // 1部屋だけの取消。部屋の名前がサイトだけの呼び方で、別名にない
  const f2 = '908_soramame_cancel.txt';
  mails.push({ file: f2, at: '2027-01-15 14:10', from, subject: '【そらまめトラベル】予約キャンセルのご連絡 予約ID:' + o.number, contentType: 'text/plain',
    body: ['見本の宿 ご担当者様', '', 'そらまめトラベルで、次のご予約の一部がキャンセルされました。', '内容をご確認ください。', '', '【予約ID】' + o.number, '【予約区分】一部キャンセル',
      '【キャンセル受付日時】2027/01/15 14:10', '【代表者名】' + o.guest + ' 様', '【宿泊日】' + span, '【泊数】1泊', '【キャンセルの客室】Annex Room B（大人2名）',
      '【備考】なし'].concat(tail).join('\n'),
    ans: { file: f2, at: '2027-01-15 14:10', kind: 'cancel', bid: o.bid, site: 'soramame', expect: '要確認', truth: truthOf(o, [both[0]]),
      // 宿の方の役は、見る20分前に読めない名前（朝霧を「ちょうむ」）を打って✓を付ける。2部屋とも取り消されずに赤の丸になり、20分後に正しい名前で1部屋だけ取り消せるのが正解
      fix: { set: {}, rooms: 'R2', why: '取消の部屋が読めない' }, pin: { wrong: 'ちょうむ' },
      provisional: { floating: true, checkin: o.checkin, checkout: co },
      shape: '2部屋の予約の、1部屋だけの取消。取り消す部屋の名前（Annex Room B）は別名にない。【要確認】に回り、読めない名前を打っても2部屋とも取り消さないのが正解', forNo: 25 },
    read: A(Object.assign({}, base, { kind: 'cancel', rooms: [R('Annex Room B', 'UNKNOWN', 2, 0)], adults: 2, children: 0, people_text: '大人2名' })) });
})();

// ---------- 宿の方の役の操作のもとになる予約 ----------
const f909 = tabineko({ no: '909', at: '2027-01-14 10:00', bid: 't09', number: 'TN-260009', guest: '菊地 環', checkin: '2027-04-26', nights: 1,
  roomText: '一棟貸し「雫」', guess: 'R4', adults: 2, amount: 12000, rooms: [{ id: 'R4', adults: 2 }],
  shape: '宿の方の役が、あとで台帳の部屋番号を次の予約と入れ替える', forNo: 7 });
const f910 = tabineko({ no: '910', at: '2027-01-14 10:02', bid: 't10', number: 'TN-260010', guest: '桐生 薫', checkin: '2027-04-26', nights: 1,
  roomText: '一棟貸し「蘭」', guess: 'R7', adults: 2, amount: 18000, rooms: [{ id: 'R7', adults: 2 }],
  shape: '宿の方の役が、あとで台帳の部屋番号を前の予約と入れ替える', forNo: 7 });
const f911 = tabineko({ no: '911', at: '2027-01-14 11:30', bid: 't11', number: 'TN-260011', guest: '瀬尾 恵', checkin: '2027-04-28', nights: 1,
  roomText: '一棟貸し「桐」', guess: 'R8', adults: 2, amount: 17500, rooms: [{ id: 'R8', adults: 2 }],
  shape: '宿の方の役が、あとで台帳の「部屋」を名前（しお2）で打ち直す', forNo: 26 });

// ---------- 入力の形 5: 電話番号・住所・メールアドレスの入ったメール ----------
const CONTACT = { phone: '090-0000-0142', address: '〒100-0000 東京都見本市架空町1丁目2番3号', mail: 'jin.manabe@mail.example' };
const PHONE2 = '080-0000-0199';
tabineko({ no: '912', at: '2027-01-14 15:45', bid: 't12', number: 'TN-260012', guest: '真鍋 仁', checkin: '2027-04-28', nights: 1,
  roomText: '一棟貸し「暁」', guess: 'R1', adults: 2, amount: 14000, rooms: [{ id: 'R1', adults: 2 }], contact: CONTACT,
  requests: '到着が遅れるときは ' + PHONE2 + ' に電話します。', readRequests: '到着が遅れるときは [電話番号] に電話します。',
  // AI に渡す文に、この文字が1つでも残っていたら問題（採点は run_sim.js）
  secrets: [CONTACT.phone, PHONE2, '100-0000', '架空町1丁目2番3号', CONTACT.mail],
  shape: 'お客様の電話番号・住所・メールアドレスの欄があり、ご要望の文の中にも電話番号がある。AI に渡す前にすべて伏せるのが正解', forNo: 16 });

// ---------- 入力の形 6: 元の予約が台帳にない取消 ----------
// 仕組みを入れる前に受けた予約の取消。元の予約が台帳にないので、24時間待ってから【要確認】に回る。
// 取り消されて空いた部屋なので、灰色の仮の予定も、空きのカレンダーの「確認中」も出さないのが正解（行は「要確認」に残る）。
// 届く時刻は、確認に回ってから宿の方の役が見るまでのあいだに、夜と朝の見比べが1回ずつ入るように決めた（1/14 19:45 に開き、1/15 9:00 に見る）
(function cancelWithoutOriginal() {
  const o = { number: 'SM-49017', guest: '桑原 実', checkin: '2027-01-24', nights: 2 };
  const co = addDays(o.checkin, o.nights);
  const [ciy, cim, cid] = parts(o.checkin), [coy, com, cod] = parts(co);
  const span = smDate(o.checkin) + '〜' + smDate(co);
  const file = '913_soramame_cancel.txt', at = '2027-01-13 19:40';
  mails.push({ file, at, from: 'そらまめトラベル <info@soramame-travel.example>', subject: '【そらまめトラベル】予約キャンセルのご連絡 予約ID:' + o.number, contentType: 'text/plain',
    body: ['見本の宿 ご担当者様', '', 'そらまめトラベルで、次のご予約がキャンセルされました。', '内容をご確認ください。', '', '【予約ID】' + o.number, '【予約区分】キャンセル',
      '【キャンセル受付日時】2027/01/13 19:38', '【代表者名】' + o.guest + ' 様', '【宿泊日】' + span, '【泊数】2泊', '【客室】' + room('R4').en, '【人数】大人2名',
      '【プラン】素泊まり', '【お支払い金額】24,000円（税込）', '【到着予定時刻】未入力', '【備考】なし',
      '', '------------------------------', 'そらまめトラベル 宿泊施設窓口', 'info@soramame-travel.example', '------------------------------', ''].join('\n'),
    // 正解に予約（truth）はない。宿の方の役は何も直さずに✓を付け、何も変わらずに片づくのが正解
    ans: { file, at, kind: 'cancel', bid: 't13', site: 'soramame', expect: '要確認', waitHours: 24, noProvisional: true,
      fix: { set: {}, why: '取消の元の予約が台帳にない' }, pin: {},
      shape: '元の予約が台帳にない取消（仕組みを入れる前に受けた予約の取消）。24時間待って【要確認】に回り、仮の予定も空きの「確認中」も出さないのが正解', forNo: 30 },
    read: A({ site: 'そらまめトラベル', facility: '見本の宿', kind: 'cancel', booking_numbers: [o.number], booking_number_text: o.number, guest_name: o.guest,
      checkin: D(ciy, cim, cid, WJ[wday(o.checkin)], null, span), checkout: D(coy, com, cod, WJ[wday(co)], null, span), nights: 2, nights_text: '2泊',
      rooms: [R(room('R4').en, 'R4')], adults: 2, people_text: '大人2名', breakfast: 'no', plan: '素泊まり', amount: 24000 }) });
})();

// ---------- 宿の方の役の操作（台帳などを手で直す） ----------
const ans = (file) => mails.find((m) => m.file === file).ans;
const moved = (file, id) => { const t = JSON.parse(JSON.stringify(ans(file).truth)); t.rooms[0].id = id; return { bid: t.bid, truth: t }; };
const ops = [
  { at: '2027-01-16 10:02', do: 'pasteSwapRoomIds', files: [f909, f910], after: [moved(f909, 'R7'), moved(f910, 'R4')], forNo: 7,
    shape: '台帳の「部屋番号」を、2つの予約のあいだで入れ替える。2行まとめて貼るので、その場の直し（1つのセルを直したときだけ動く）は動かない。次の回で「部屋」の名前とカレンダーの題が付いてくるのが正解' },
  { at: '2027-01-16 10:22', do: 'typeRoomName', file: f911, typed: 'しお2', after: [moved(f911, 'R6')], forNo: 26,
    shape: '台帳の「部屋」を名前（しお2）で打ち直す。部屋番号も しおⅡ になり、元の 桐 に戻らないのが正解' },
  { at: '2027-01-16 10:42', do: 'memoRow', cells: { '氏名': '（メモ）団体の問い合わせ。折り返し待ち', 'チェックイン日': '2027-04-30', 'チェックアウト日': '2027-05-01' }, forNo: 27,
    shape: '「要確認」のいちばん下の空いた行に、日付の入ったメモを書く。仕組みの行ではないので、仮の予定を作らないのが正解' }
];

// ---------- 書き出す ----------
mails.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
fs.rmSync(OUT_MAILS, { recursive: true, force: true });
fs.mkdirSync(OUT_MAILS, { recursive: true });
const reads = {};
mails.forEach((m) => {
  fs.writeFileSync(path.join(OUT_MAILS, m.file), ['From: ' + m.from, 'To: yoyaku@yado.example', 'Date: ' + m.at, 'Subject: ' + m.subject, 'Content-Type: ' + m.contentType, '', m.body].join('\n'));
  reads[m.file] = m.read;
});
// 予約の最後の形（メールの正解に、手直しの後の形を重ねる）
const bookings = {};
mails.forEach((m) => { if (m.ans.truth) bookings[m.ans.bid] = m.ans.truth; });
ops.forEach((o) => (o.after || []).forEach((x) => { bookings[x.bid] = x.truth; }));
fs.writeFileSync(OUT_ANS, JSON.stringify({
  made: 'gen_tsuika.js（12/6。戻して流して気づけなかった形を足す）',
  window: ['2027-01-12 00:00', '2027-01-17 23:59'],
  // これだけで流すときの期間（2か月分に重ねるときは使わない）
  sim: { now0: '2027-01-11 22:00', start: '2027-01-12 00:00', end: '2027-01-18 00:00' },
  rooms: ROOMS.map((r) => ({ id: r.id, name: r.name, cap: r.cap })),
  mails: mails.map((m) => m.ans),
  forms: [],
  ops,
  bookings,
  overlaps: []
}, null, 1));
fs.writeFileSync(OUT_READS, JSON.stringify(reads, null, 1));
console.log('追加の形: メール ' + mails.length + '通（登録が正解 ' + mails.filter((m) => m.ans.expect === '登録').length + '・要確認が正解 ' + mails.filter((m) => m.ans.expect === '要確認').length +
  '）・宿の方の役の手直し ' + ops.length + 'つ・決めた打ち間違い ' + mails.filter((m) => m.ans.pin && m.ans.pin.wrong).length + 'つ');
