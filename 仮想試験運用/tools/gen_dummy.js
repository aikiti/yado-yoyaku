#!/usr/bin/env node
/**
 * 仮想試験運用のダミーを作る（12/1〜1/31 に届く予約メールと、宿の方の役で入れるフォームの回答）。
 * 作るときに正解（answers）と理想の AI の答え（reads）も一緒に作る。すべて架空の宿・サイト・お客様。
 *
 *   node 仮想試験運用/tools/gen_dummy.js
 *
 * 出力:
 *   dummy/mails_kasou/*.txt       … メール（bundle の --with-dummy=kasou でも読める形）
 *   dummy/answers_kasou.json      … 正解。mails（1通ごと）・forms（フォームの回答）・bookings（予約の最後の形）
 *   dummy/reads_kasou.json        … 理想の AI の答え（ファイル名 → 答え）
 * 同じ種（SEED）なら毎回同じものができる。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
// SET で組の名前を変えられる（1組目 kasou は本物の Gemini でも読んだ。2組目 kasou2 は満室と忙しい日を崩さない直しのあと）
const SET = process.env.SET || 'kasou';
const OUT_MAILS = path.join(ROOT, 'dummy', 'mails_' + SET);
const OUT_ANS = path.join(ROOT, 'dummy', 'answers_' + SET + '.json');
const OUT_READS = path.join(ROOT, 'dummy', 'reads_' + SET + '.json');

// ---------- 乱数（種で決まる） ----------
let seed = Number(process.env.SEED || 20261201);
function rnd() { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }
const pick = (a) => a[Math.floor(rnd() * a.length)];
// 部屋の欄に棟の名前がなく、施設名だけに棟がある形（公式サイトの蘭）。乱数は使わない
const facilityOnly = (b, snap) => b.site === 'nekonote' && !b.mailOpt && snap.rooms.length === 1 && snap.rooms[0].id === 'R7';
const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const chance = (p) => rnd() < p;

// ---------- 日付 ----------
const utc = (ymd) => { const [y, m, d] = ymd.split('-').map(Number); return Date.UTC(y, m - 1, d); };
const addDays = (ymd, n) => new Date(utc(ymd) + n * 864e5).toISOString().slice(0, 10);
const diffDays = (a, b) => Math.round((utc(b) - utc(a)) / 864e5);
const wday = (ymd) => new Date(utc(ymd)).getUTCDay();
const WJ = '日月火水木金土';
const WE = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const ME = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const parts = (ymd) => ymd.split('-').map(Number);
const pad = (n) => String(n).padStart(2, '0');
const yen = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
/** 'YYYY-MM-DD HH:mm' に分を足す */
function addMin(at, min) {
  const [d, t] = at.split(' ');
  const [hh, mm] = t.split(':').map(Number);
  const ms = utc(d) + (hh * 60 + mm + min) * 60000;
  const x = new Date(ms);
  return x.toISOString().slice(0, 10) + ' ' + pad(x.getUTCHours()) + ':' + pad(x.getUTCMinutes());
}
const atYmd = (at) => at.slice(0, 10);

// ---------- 部屋（見本の9部屋の名前） ----------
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

// ---------- 架空のお客様 ----------
const SEI = ['青木', '石井', '上田', '大野', '岡本', '片山', '川口', '北村', '桐野', '小松', '坂口', '島田', '杉山', '高田', '竹内', '千葉',
  '辻', '中島', '西川', '野口', '橋本', '浜田', '平野', '福田', '堀', '前川', '松井', '三浦', '宮本', '村上', '森田', '安田', '山内', '横山', '吉川', '若林',
  '佐々木', '渡部', '河野', '斉藤'];
const MEI = ['亮', '真由美', '健一', '彩', '翔', '陽子', '大樹', '美穂', '拓也', '千尋', '直樹', '恵子', '悠斗', '早紀', '浩二', '麻衣', '修', '美蘭',
  '和也', '奈々', '誠', '理恵', '康介', '舞', '隆之', '由香', '淳', '蘭子', '達也', '友美'];
const EN_F = ['Liam', 'Emma', 'Noah', 'Olivia', 'Lucas', 'Mia', 'Ethan', 'Chloe', 'Daniel', 'Grace', 'Leo', 'Hannah', 'Mateo', 'Ava', 'Felix', 'Nora'];
const EN_L = ['Walker', 'Fischer', 'Rossi', 'Martin', 'Dubois', 'Kim', 'Lee', 'Novak', 'Garcia', 'Wilson', 'Schmidt', 'Taylor', 'Jensen', 'Moreau', 'Silva', 'Park'];
// 音声入力の取り違え（名前は表示用。変更・取消は部屋と日付で探すので、仕組みには響かない）
const VOICE = { '佐々木': 'ささき', '桐野': 'きりの', '辻': '津路', '堀': 'ホリ', '河野': '川野', '斉藤': '斎藤', '渡部': '渡辺', '千葉': 'チバ', '浜田': '濱田', '若林': '若林' };
const usedNames = new Set();
function jaName() {
  for (;;) { const n = pick(SEI) + ' ' + pick(MEI); if (!usedNames.has(n)) { usedNames.add(n); return n; } }
}
function enName() {
  for (;;) { const n = pick(EN_F) + ' ' + pick(EN_L); if (!usedNames.has(n)) { usedNames.add(n); return n; } }
}

// ---------- 予約番号 ----------
const counters = { TN: 250100, SM: 56000, SW: 89000, YK: 7900, KM: 10500 };
function nextNumber(prefix) { counters[prefix] += ri(3, 37); return prefix + '-' + counters[prefix]; }

// ---------- 部屋の埋まり具合（決めた重なり以外は重ねない） ----------
const occ = {};  // roomId -> [{ci, co, bid}]
ROOMS.forEach((r) => { occ[r.id] = []; });
function isFree(roomId, ci, co, exceptBid) {
  return occ[roomId].every((o) => o.bid === exceptBid || co <= o.ci || ci >= o.co);
}
function hold(roomId, ci, co, bid) { occ[roomId].push({ ci, co, bid }); }

// ---------- AI の答えの形（test/ideal_reads.js と同じ） ----------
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

// ---------- 出力のたまり場 ----------
const mails = [];   // {file, at, from, subject, contentType, body, ans, read}
const forms = [];   // 宿の方の役のフォームの回答
const bookings = {}; // bid -> 最後の形
let fileNo = 0;

function emit(at, kindTag, mail, ans, read) {
  fileNo += 1;
  const file = String(fileNo).padStart(3, '0') + '_' + kindTag + '.txt';
  mails.push(Object.assign({ file, at }, mail, { ans: Object.assign({ file, at }, ans), read }));
  return file;
}

// ---------- 予約の中身 ----------
let bidNo = 0;
function newBooking(o) {
  bidNo += 1;
  const bid = 'b' + String(bidNo).padStart(3, '0');
  const b = Object.assign({ bid, breakfast: chance(0.4) ? 'yes' : 'no', time: chance(0.6) ? pick(['15:00', '15:30', '16:00', '17:00', '18:00', '19:00']) : null,
    requests: chance(0.25) ? pick(['駐車場を1台お願いします。', '到着が遅くなるかもしれません。', '記念日の旅行です。', 'ベビーベッドがあれば助かります。']) : null }, o);
  b.checkout = addDays(b.checkin, b.nights);
  b.adults = b.rooms.reduce((s, r) => s + r.adults, 0);
  b.children = b.rooms.reduce((s, r) => s + r.children, 0);
  b.amount = b.rooms.reduce((s, r) => s + room(r.id).rate * (r.adults >= 3 ? 1.3 : 1), 0) * b.nights;
  b.amount = Math.round(b.amount / 100) * 100;
  bookings[bid] = b;
  return b;
}
function truthOf(b) {
  return { bid: b.bid, number: b.number || null, guest: b.guest, rooms: b.rooms.map((r) => ({ id: r.id, adults: r.adults, children: r.children })),
    checkin: b.checkin, checkout: b.checkout, nights: b.nights, breakfast: b.breakfast === 'yes' ? 'あり' : 'なし', channel: b.channel };
}
function peopleJa(r) { return '大人' + r.adults + '名' + (r.children ? '・子ども' + r.children + '名' : ''); }
function peopleEn(r) { return r.adults + ' adult' + (r.adults > 1 ? 's' : '') + (r.children ? ', ' + r.children + ' child' + (r.children > 1 ? 'ren' : '') : ''); }

// ---------- 予約サイトごとのメール（どれも架空のサイト・架空の書式） ----------
const SITE = {
  tabineko: { prefix: 'TN', channel: 'たびねこ予約', from: 'たびねこ予約 <noreply@tabineko.example>', lang: 'ja' },
  soramame: { prefix: 'SM', channel: 'そらまめトラベル', from: 'そらまめトラベル <info@soramame-travel.example>', lang: 'ja' },
  staywagon: { prefix: 'SW', channel: 'StayWagon', from: 'StayWagon <no-reply@staywagon.example>', lang: 'en' },
  yukemuri: { prefix: 'YK', channel: 'ゆけむりネット', from: 'ゆけむりネット <yoyaku@yukemuri-net.example>', lang: 'ja' },
  nekonote: { prefix: 'KM', channel: 'ねこのて予約エンジン', from: '見本の宿 公式予約（ねこのて予約エンジン） <system@nekonote-engine.example>', lang: 'ja' },
  nekonote_en: { prefix: 'KM', channel: 'Nekonote Booking Engine', from: 'Mihon no Yado Official Booking (Nekonote Engine) <system@nekonote-engine.example>', lang: 'en' },
  form: { prefix: null, channel: '見本の宿 公式 予約フォーム', from: '見本の宿 予約フォーム <system@nekonote-engine.example>', lang: 'ja' }
};

function jaDate(ymd, withYear) {
  const [y, m, d] = parts(ymd);
  return (withYear ? y + '年' : '') + m + '月' + d + '日';
}
function tnDate(ymd, time) { return jaDate(ymd, true) + '（' + WJ[wday(ymd)] + '）' + time; }
function smDate(ymd) { const [y, m, d] = parts(ymd); return y + '/' + pad(m) + '/' + pad(d) + '(' + WJ[wday(ymd)] + ')'; }
function swDate(ymd) { const [y, m, d] = parts(ymd); return WE[wday(ymd)] + ', ' + d + ' ' + ME[m - 1] + ' ' + y; }

/** 予約サイトのメールを1通作る。kind: new / change / cancel。prev は変更前の形（変更のとき） */
function siteMail(b, kind, at, opt) {
  opt = opt || {};
  const s = SITE[b.site];
  const r0 = b.rooms[0];
  const rm = room(r0.id);
  const ci = b.checkin, co = b.checkout;
  const [ciy, cim, cid] = parts(ci), [coy, com, cod] = parts(co);
  const bfJa = b.breakfast === 'yes' ? '朝食付きプラン' : '素泊まり';
  const bfEn = b.breakfast === 'yes' ? 'Breakfast included' : 'Room only';
  let subject, body, ct = 'text/plain', read;
  const roomTextOverride = opt.roomText;
  if (b.site === 'tabineko') {
    const word = kind === 'new' ? '新規予約のお知らせ' : kind === 'change' ? '予約変更のお知らせ' : '予約取消のお知らせ';
    subject = '【たびねこ予約】' + word + '（予約番号 ' + b.number + '）';
    const ciText = tnDate(ci, b.time || '15:00'), coText = tnDate(co, '10:00');
    const roomText = roomTextOverride || '一棟貸し「' + rm.name + '」';
    const nightsText = (opt.nightsShown || b.nights) + '泊';
    const lines = ['見本の宿 御中', '',
      kind === 'new' ? 'たびねこ予約より、新しいご予約が入りました。' : kind === 'change' ? 'たびねこ予約より、ご予約の内容が変更されました。\n変更後の内容をご確認ください。' : 'たびねこ予約より、次のご予約が取り消されました。',
      '', '━━━━━━━━━━━━━━━━', '■予約番号　　：' + b.number, '■宿泊者名　　：' + b.guest + ' 様'];
    if (kind === 'change' && opt.prev && (opt.prev.checkin !== ci)) {
      lines.push('【変更前】', '■チェックイン：' + tnDate(opt.prev.checkin, opt.prev.time || '15:00'), '■チェックアウト：' + tnDate(opt.prev.checkout, '10:00'), '【変更後】');
    }
    lines.push('■チェックイン：' + ciText, '■チェックアウト：' + coText, '■泊数　　　　：' + nightsText);
    if (kind === 'change' && opt.prev && opt.prev.roomId !== r0.id) {
      lines.push('■お部屋　　　：' + roomText + '（変更前：一棟貸し「' + room(opt.prev.roomId).name + '」）');
    } else lines.push('■お部屋　　　：' + roomText);
    lines.push('■人数　　　　：' + peopleJa(r0), '■プラン　　　：' + bfJa, '■料金合計　　：' + yen(b.amount) + '円（税込）');
    if (b.requests && kind !== 'cancel') lines.push('■ご要望　　　：' + b.requests);
    if (kind === 'cancel') lines.push('■取消受付日時：' + at.replace(/-/g, '/'));
    lines.push('━━━━━━━━━━━━━━━━', '', '※このメールは送信専用です。', 'たびねこ予約 宿泊施設サポート', '');
    body = lines.join('\n');
    read = A({ site: s.channel, facility: '見本の宿', kind, booking_numbers: [b.number], booking_number_text: b.number, guest_name: b.guest,
      checkin: D(ciy, cim, cid, WJ[wday(ci)], b.time || '15:00', ciText), checkout: D(coy, com, cod, WJ[wday(co)], '10:00', coText),
      nights: opt.nightsShown || b.nights, nights_text: nightsText, rooms: [R(roomText, opt.guess || r0.id)], adults: r0.adults, children: r0.children,
      people_text: peopleJa(r0), breakfast: b.breakfast, plan: bfJa, amount: b.amount, requests: kind !== 'cancel' ? b.requests : null });
  } else if (b.site === 'soramame') {
    const word = kind === 'new' ? '予約受付のご連絡' : kind === 'change' ? '予約変更のご連絡' : '予約キャンセルのご連絡';
    subject = '【そらまめトラベル】' + word + ' 予約ID:' + b.number;
    const span = smDate(ci) + '〜' + smDate(co);
    const lines = ['見本の宿 ご担当者様', '',
      kind === 'new' ? 'そらまめトラベルで、次のご予約を受け付けました。' : kind === 'change' ? 'そらまめトラベルで、次のご予約が変更されました。' : 'そらまめトラベルで、次のご予約がキャンセルされました。',
      '内容をご確認ください。', '', '【予約ID】' + b.number, '【予約区分】' + (kind === 'new' ? '新規' : kind === 'change' ? '変更' : 'キャンセル')];
    if (kind === 'cancel') lines.push('【キャンセル受付日時】' + at.replace(/-/g, '/'));
    lines.push('【代表者名】' + b.guest + ' 様', '【宿泊日】' + span, '【泊数】' + b.nights + '泊');
    const roomReads = [];
    if (b.rooms.length > 1) {
      lines.push('【客室数】' + b.rooms.length + '室');
      b.rooms.forEach((rr, i) => {
        const t = roomTextOverride && i === 0 ? roomTextOverride : room(rr.id).en;
        lines.push('【客室' + (i + 1) + '】' + t + '（' + peopleJa(rr) + '）');
        roomReads.push(R(t, rr.id, rr.adults, rr.children));
      });
      lines.push('【人数】合計 ' + peopleJa(b));
    } else {
      const t = roomTextOverride || rm.en;
      lines.push('【客室】' + t, '【人数】' + peopleJa(r0));
      roomReads.push(R(t, opt.guess || r0.id));
    }
    lines.push('【プラン】' + (b.breakfast === 'yes' ? '朝食付きプラン' : '素泊まり'), '【お支払い金額】' + yen(b.amount) + '円（税込' + (b.rooms.length > 1 ? '・' + b.rooms.length + '室合計' : '') + '）',
      '【到着予定時刻】' + (b.time || '未入力'), '【備考】' + (b.requests && kind !== 'cancel' ? b.requests : 'なし'), '',
      '------------------------------', 'そらまめトラベル 宿泊施設窓口', 'info@soramame-travel.example', '------------------------------', '');
    body = lines.join('\n');
    read = A({ site: s.channel, facility: '見本の宿', kind, booking_numbers: [b.number], booking_number_text: b.number, guest_name: b.guest,
      checkin: D(ciy, cim, cid, WJ[wday(ci)], b.time, span), checkout: D(coy, com, cod, WJ[wday(co)], null, span),
      nights: b.nights, nights_text: b.nights + '泊', rooms: roomReads, adults: b.adults, children: b.children,
      people_text: b.rooms.length > 1 ? '合計 ' + peopleJa(b) : peopleJa(r0), breakfast: b.breakfast, plan: b.breakfast === 'yes' ? '朝食付きプラン' : '素泊まり',
      amount: b.amount, requests: kind !== 'cancel' ? b.requests : null });
  } else if (b.site === 'staywagon') {
    const word = kind === 'new' ? 'New reservation' : kind === 'change' ? 'Reservation modified' : 'Reservation cancelled';
    subject = '[StayWagon] ' + word + ' - ' + b.number;
    const ciText = opt.ciTextOverride || swDate(ci) + ' (check-in from 15:00)';
    const coText = opt.coTextOverride || swDate(co);
    const t = roomTextOverride || rm.en + ' (Entire house)';
    const lines = ['Hello Mihon no Yado,', '',
      kind === 'new' ? 'StayWagon has received a new reservation for your property.' : kind === 'change' ? 'A reservation for your property has been modified by the guest.\nChanged items are marked with *.' : 'A reservation for your property has been cancelled by the guest.',
      '', '--- Reservation ---', 'Booking ref     : ' + b.number, 'Status          : ' + (kind === 'new' ? 'New' : kind === 'change' ? 'Modified' : 'Cancelled'),
      'Guest name      : ' + b.guest];
    const mark = (k) => (kind === 'change' && opt.changed && opt.changed.indexOf(k) >= 0 ? '* ' : '');
    lines.push(mark('dates') + 'Check-in        : ' + ciText, mark('dates') + 'Check-out       : ' + coText, 'Length of stay  : ' + b.nights + ' night' + (b.nights > 1 ? 's' : ''),
      'Room            : ' + t, mark('people') + 'Guests          : ' + peopleEn(r0) + (kind === 'change' && opt.prev && opt.prev.adults !== r0.adults ? ' (previously ' + opt.prev.adults + ' adult' + (opt.prev.adults > 1 ? 's' : '') + ')' : ''),
      'Meal plan       : ' + bfEn, 'Total price     : JPY ' + yen(b.amount));
    if (b.time && kind !== 'cancel') lines.push('Guest request   : Arrival around ' + b.time);
    lines.push('-------------------', '', 'Please do not reply to this email.', 'StayWagon Partner Desk', '');
    body = lines.join('\n');
    read = A({ site: s.channel, facility: 'Mihon no Yado', kind, booking_numbers: [b.number], booking_number_text: b.number, guest_name: b.guest,
      checkin: opt.ciRead || D(ciy, cim, cid, WE[wday(ci)], b.time || '15:00', ciText), checkout: opt.coRead || D(coy, com, cod, WE[wday(co)], null, coText),
      nights: b.nights, nights_text: b.nights + ' night' + (b.nights > 1 ? 's' : ''), rooms: [R(t, opt.guess || r0.id)], adults: r0.adults, children: r0.children,
      people_text: peopleEn(r0), breakfast: b.breakfast, plan: bfEn, amount: b.amount, requests: b.time && kind !== 'cancel' ? 'Arrival around ' + b.time : null,
      concerns: opt.concerns || [] });
  } else if (b.site === 'yukemuri') {
    const word = kind === 'new' ? 'ご予約成立のお知らせ' : kind === 'change' ? 'ご予約変更のお知らせ' : 'ご予約取消のお知らせ';
    subject = '【ゆけむりネット】' + word + '（' + b.number + '）';
    ct = 'text/html';
    const ciText = jaDate(ci, true) + '(' + WJ[wday(ci)] + ')' + (b.time ? ' ' + b.time : '');
    const coText = jaDate(co, true) + '(' + WJ[wday(co)] + ')';
    const t = roomTextOverride || rm.name;
    body = ['<!DOCTYPE html>', '<html lang="ja">', '<head><meta charset="UTF-8"><title>' + word + '</title></head>', '<body>', '<p>見本の宿 様</p>',
      '<p>ゆけむりネットで、次のご予約が' + (kind === 'new' ? '成立しました' : kind === 'change' ? '変更されました' : '取り消されました') + '。</p>',
      '<table border="1" cellpadding="4" cellspacing="0">', '<tr><th>予約番号</th><td>' + b.number + '</td></tr>',
      '<tr><th>状態</th><td>' + (kind === 'new' ? '成立' : kind === 'change' ? '変更' : '取消') + '</td></tr>',
      '<tr><th>お名前</th><td>' + b.guest + ' 様</td></tr>', '<tr><th>チェックイン</th><td>' + ciText + '</td></tr>',
      '<tr><th>チェックアウト</th><td>' + coText + '</td></tr>', '<tr><th>泊数</th><td>' + b.nights + '泊</td></tr>',
      '<tr><th>お部屋</th><td>' + t + '</td></tr>', '<tr><th>人数</th><td>' + peopleJa(r0) + '</td></tr>',
      '<tr><th>お食事</th><td>' + (b.breakfast === 'yes' ? '朝食付き' : '食事なし') + '</td></tr>', '<tr><th>料金</th><td>' + yen(b.amount) + '円（税込）</td></tr>',
      '</table>', '<p>※このメールは送信専用です。<br>ゆけむりネット 宿泊施設窓口</p>', '</body>', '</html>', ''].join('\n');
    read = A({ site: s.channel, facility: '見本の宿', kind, booking_numbers: [b.number], booking_number_text: b.number, guest_name: b.guest,
      checkin: D(ciy, cim, cid, WJ[wday(ci)], b.time, ciText), checkout: D(coy, com, cod, WJ[wday(co)], null, coText),
      nights: b.nights, nights_text: b.nights + '泊', rooms: [R(t, opt.guess || r0.id)], adults: r0.adults, children: r0.children, people_text: peopleJa(r0),
      breakfast: b.breakfast, plan: b.breakfast === 'yes' ? '朝食付き' : '食事なし', amount: b.amount });
  } else if (b.site === 'nekonote') {
    const word = kind === 'new' ? '新規予約' : kind === 'change' ? '予約変更' : '予約取消';
    const facility = r0.id === 'R7' ? '見本の宿 離れ・蘭' : '見本の宿';
    const t = roomTextOverride || (r0.id === 'R7' ? '一棟貸し（6名様まで）' : rm.name + '（一棟貸し・' + rm.cap + '名様まで）');
    subject = '【ねこのて予約エンジン】' + word + ' ' + b.number + '（' + facility + '）';
    const yearless = !!opt.yearless;
    const span = (yearless ? jaDate(ci, false) : jaDate(ci, true)) + '（' + WJ[wday(ci)] + '）〜' + jaDate(co, false) + '（' + WJ[wday(co)] + '）';
    const lines = ['予約ご担当者様', '',
      kind === 'new' ? '公式サイトの予約ページから、新しいご予約を受け付けました。' : kind === 'change' ? '公式サイトの予約ページで、ご予約が変更されました（変更後の内容）。' : '公式サイトの予約ページで、次のご予約が取り消されました。',
      '', '＜予約内容＞', '予約番号　　：' + b.number, '受付日時　　：' + at.replace(' ', ' '), '施設名　　　：' + facility, '部屋タイプ　：' + t,
      '宿泊者氏名　：' + b.guest + ' 様', 'ご宿泊日　　：' + span + '　' + b.nights + '泊', '人数　　　　：' + peopleJa(r0),
      'プラン　　　：' + (b.breakfast === 'yes' ? '朝食付きプラン' : '素泊まり'), '合計金額　　：' + yen(b.amount) + '円（税込・現地払い）',
      '到着予定時刻：' + (b.time || '未定'), 'ご要望　　　：' + (b.requests && kind !== 'cancel' ? b.requests : 'なし'), '',
      '予約の確認・取り消しは管理画面からできます。', '--', 'ねこのて予約エンジン', 'system@nekonote-engine.example', ''];
    body = lines.join('\n');
    read = A({ site: s.channel, facility, kind, booking_numbers: [b.number], booking_number_text: b.number, guest_name: b.guest,
      checkin: D(yearless ? null : ciy, cim, cid, WJ[wday(ci)], b.time, span), checkout: D(null, com, cod, WJ[wday(co)], null, span),
      nights: b.nights, nights_text: b.nights + '泊', rooms: [R(t, opt.guess || r0.id)], adults: r0.adults, children: r0.children, people_text: peopleJa(r0),
      breakfast: b.breakfast, plan: b.breakfast === 'yes' ? '朝食付きプラン' : '素泊まり', amount: b.amount, requests: kind !== 'cancel' ? b.requests : null });
  } else if (b.site === 'nekonote_en') {
    subject = '[Nekonote Booking Engine] New reservation ' + b.number + ' (Mihon no Yado)';
    const t = rm.en + ' (Entire house)';
    const arr = cid + ' ' + ME[cim - 1] + ' ' + ciy + ' (' + WE[wday(ci)] + ')', dep = cod + ' ' + ME[com - 1] + ' ' + coy + ' (' + WE[wday(co)] + ')';
    body = ['To the reservations team,', '', 'A new reservation was made on the English page of your official website.', '', 'Reservation details',
      '- Reservation No.: ' + b.number, '- Received: ' + at + ' (JST)', '- Property: Mihon no Yado', '- Room: ' + t, '- Guest: ' + b.guest,
      '- Arrival: ' + arr, '- Departure: ' + dep, '- Nights: ' + b.nights, '- Adults: ' + r0.adults, '- Children: ' + r0.children,
      '- Plan: ' + bfEn, '- Total: JPY ' + yen(b.amount) + ' (tax included, pay at the property)', '- Arrival time: ' + (b.time || 'not specified'), '- Requests: none', '',
      'You can view or cancel this reservation in the admin screen.', '--', 'Nekonote Booking Engine', 'system@nekonote-engine.example', ''].join('\n');
    read = A({ site: s.channel, facility: 'Mihon no Yado', kind: 'new', booking_numbers: [b.number], booking_number_text: b.number, guest_name: b.guest,
      checkin: D(ciy, cim, cid, WE[wday(ci)], b.time, arr), checkout: D(coy, com, cod, WE[wday(co)], null, dep), nights: b.nights, nights_text: 'Nights: ' + b.nights,
      rooms: [R(t, r0.id)], adults: r0.adults, children: r0.children, people_text: 'Adults: ' + r0.adults, breakfast: b.breakfast, plan: bfEn, amount: b.amount });
  } else if (b.site === 'form') {
    subject = '[見本の宿 公式] ご予約フォームから申し込みがありました（' + b.guest + ' 様）';
    const span = ci.replace(/-/g, '/') + ' 〜 ' + co.replace(/-/g, '/');
    body = ['ホームページのご予約フォームから、次の内容で申し込みがありました。', '', 'お名前：' + b.guest, 'ご宿泊日：' + span, '棟の希望：' + rm.name,
      'ご人数：' + peopleJa(r0), '朝食：' + (b.breakfast === 'yes' ? 'あり（' + (r0.adults + r0.children) + '名分）' : 'なし'), '到着予定：' + (b.time ? b.time + 'ごろ' : '未定'),
      '連絡先：090-0000-' + ri(1000, 9999), 'メッセージ：' + (b.requests || 'とくになし'), '', '---', '見本の宿 予約フォーム（自動送信）', ''].join('\n');
    read = A({ site: s.channel, facility: '見本の宿', kind: 'new', guest_name: b.guest,
      checkin: D(ciy, cim, cid, null, b.time ? b.time + 'ごろ' : null, span), checkout: D(coy, com, cod, null, null, span),
      rooms: [R(rm.name, r0.id)], adults: r0.adults, children: r0.children, people_text: peopleJa(r0), breakfast: b.breakfast,
      requests: b.requests });
  }
  return { mail: { from: s.from, subject, contentType: ct, body }, read };
}

// ---------- 予約以外のメール ----------
function nonBooking(at, type) {
  if (type === 'review') {
    const num = 'TN-' + ri(238000, 249000);
    return { tag: 'tabineko_review', mail: { from: SITE.tabineko.from, subject: '【たびねこ予約】新しい口コミが投稿されました', contentType: 'text/plain',
      body: ['見本の宿 御中', '', 'たびねこ予約に、新しい口コミが投稿されました。', '内容をご確認のうえ、必要に応じて返信してください。', '', '━━━━━━━━━━━━━━━━',
        '■予約番号　　：' + num, '■ご宿泊月　　：' + atYmd(at).slice(0, 4) + '年' + Number(atYmd(at).slice(5, 7)) + '月',
        '■総合評価　　：' + pick(['★★★★★（5.0）', '★★★★☆（4.0）']), '■口コミ　　　：' + pick(['静かで、町並みの散歩が楽しかったです。', '古い家の雰囲気がとてもよかったです。冬は少し寒かったです。', '家族でゆっくりできました。']),
        '━━━━━━━━━━━━━━━━', '', '口コミへの返信は、施設管理画面の「口コミ」から行えます。', '', '※このメールは送信専用です。', 'たびねこ予約 宿泊施設サポート', ''].join('\n') },
    read: A({ kind: 'not_booking', not_booking_type: '口コミ', site: 'たびねこ予約', booking_numbers: [num] }) };
  }
  if (type === 'maint') {
    return { tag: 'soramame_notice', mail: { from: SITE.soramame.from, subject: '【そらまめトラベル】管理画面のメンテナンスのお知らせ（' + Number(atYmd(at).slice(5, 7)) + '月）', contentType: 'text/plain',
      body: ['見本の宿 ご担当者様', '', 'いつもそらまめトラベルをご利用いただき、ありがとうございます。', '次の日時に管理画面のメンテナンスを行います。', '',
        '【日時】' + addDays(atYmd(at), 7).replace(/-/g, '/') + ' 2:00〜5:00', '【内容】サーバーの入れ替え', '', 'メンテナンス中も、ご予約の受付は止まりません。', '',
        '------------------------------', 'そらまめトラベル 宿泊施設窓口', '------------------------------', ''].join('\n') },
    read: A({ kind: 'not_booking', not_booking_type: 'お知らせ', site: 'そらまめトラベル' }) };
  }
  if (type === 'invoice') {
    return { tag: 'yukemuri_invoice', mail: { from: SITE.yukemuri.from, subject: '【ゆけむりネット】精算書を発行しました（' + atYmd(at).slice(0, 7).replace('-', '年') + '月分）', contentType: 'text/plain',
      body: ['見本の宿 様', '', 'ゆけむりネットの精算書を発行しました。', '管理画面の「精算」からご確認ください。', '', '※このメールは送信専用です。', 'ゆけむりネット 宿泊施設窓口', ''].join('\n') },
    read: A({ kind: 'not_booking', not_booking_type: 'お知らせ', site: 'ゆけむりネット' }) };
  }
  throw new Error(type);
}
function reminderMail(b, at) {
  const ci = b.checkin, co = b.checkout, rm = room(b.rooms[0].id);
  return { tag: 'staywagon_reminder', mail: { from: SITE.staywagon.from, subject: '[StayWagon] Reminder: your guest arrives in 3 days - ' + b.number, contentType: 'text/plain',
    body: ['Hello Mihon no Yado,', '', 'Reminder: your guest arrives in 3 days.', 'This is a reminder about an existing reservation.', '', '--- Reservation ---',
      'Booking ref     : ' + b.number, 'Status          : Confirmed', 'Guest name      : ' + b.guest, 'Check-in        : ' + swDate(ci) + ' (check-in from 15:00)',
      'Check-out       : ' + swDate(co), 'Length of stay  : ' + b.nights + ' night' + (b.nights > 1 ? 's' : ''), 'Room            : ' + rm.en + ' (Entire house)',
      'Guests          : ' + peopleEn(b.rooms[0]), '-------------------', '', 'Please do not reply to this email.', 'StayWagon Partner Desk', ''].join('\n') },
  read: A({ kind: 'not_booking', not_booking_type: 'リマインド', site: 'StayWagon', booking_numbers: [b.number] }) };
}

// ---------- 予約を作って、届く順のメールにする ----------
const START = '2026-12-01 00:00', END = '2027-01-31 23:59';
const SITES_W = [['tabineko', 30], ['soramame', 22], ['staywagon', 16], ['yukemuri', 10], ['nekonote', 14], ['nekonote_en', 4], ['form', 4]];
function pickSite() {
  const tot = SITES_W.reduce((s, x) => s + x[1], 0);
  let v = rnd() * tot;
  for (const [s, w] of SITES_W) { v -= w; if (v < 0) return s; }
  return 'tabineko';
}
function randomAt(fromYmd, toYmd, hours) {
  const span = diffDays(fromYmd, toYmd);
  const d = addDays(fromYmd, ri(0, Math.max(0, span)));
  const h = hours ? ri(hours[0], hours[1]) : (chance(0.85) ? ri(7, 22) : ri(0, 23));
  return d + ' ' + pad(h) + ':' + pad(ri(0, 59));
}
function nightsPick() { const v = rnd(); return v < 0.5 ? 1 : v < 0.8 ? 2 : v < 0.92 ? 3 : ri(4, 6); }
function peopleFor(rm) {
  const total = Math.max(1, Math.min(rm.cap, ri(1, rm.cap)));
  const children = total >= 3 && chance(0.35) ? ri(1, total - 2) : 0;
  return { adults: total - children, children };
}

/** 空いている部屋に予約を置く。roomIds を渡せばその中から */
function place(o) {
  for (let tries = 0; tries < 400; tries++) {
    const ci = o.checkin || addDays(atYmd(o.at), o.lead !== undefined ? o.lead : ri(1, 70));
    const nights = o.nights || nightsPick();
    const co = addDays(ci, nights);
    if (ci > '2027-03-31') continue;
    const cands = (o.roomIds || ROOMS.map((r) => r.id)).filter((id) => o.allowOverlap || isFree(id, ci, co));
    if (!cands.length) { if (o.checkin) return null; continue; }
    const id = pick(cands);
    const ppl = o.people || peopleFor(room(id));
    return { checkin: ci, nights, rooms: [{ id, adults: ppl.adults, children: ppl.children }] };
  }
  return null;
}

const events = [];  // {at, type, b, ...} を最後に時刻順に並べてメールにする

function addSiteBooking(o) {
  const site = o.site || pickSite();
  const at = o.at || randomAt('2026-12-01', '2027-01-31');
  const p = o.placed || place({ at, checkin: o.checkin, nights: o.nights, roomIds: o.roomIds, lead: o.lead, allowOverlap: o.allowOverlap, people: o.people });
  if (!p) return null;
  const s = SITE[site];
  const guest = s.lang === 'en' ? enName() : (chance(0.08) ? enName() : jaName());
  const b = newBooking(Object.assign({ site, channel: s.channel, guest, number: s.prefix ? nextNumber(s.prefix) : null }, p,
    o.breakfast ? { breakfast: o.breakfast } : {}, o.time !== undefined ? { time: o.time } : {}));
  b.rooms.forEach((r) => hold(r.id, b.checkin, b.checkout, b.bid));
  b.history = [{ at, kind: 'new' }];
  if (markFixed) b.fixed = true;
  events.push(Object.assign({ at, type: 'new', b }, o.mailOpt ? { mailOpt: o.mailOpt } : {}, o.expect ? { expect: o.expect } : {}));
  return b;
}

// 1) 決めた場面（12/26 の7組・12/31 の満室は、あとの変更・取消で崩さない。1組目はここが崩れて満室の日がなかった）
let markFixed = true;
// 12/26(土) 忙しい日: 7組がチェックイン
['R1', 'R2', 'R3', 'R4', 'R7', 'R8', 'R9'].forEach((id, i) => {
  addSiteBooking({ site: ['tabineko', 'soramame', 'staywagon', 'yukemuri', 'nekonote', 'tabineko', 'soramame'][i], at: randomAt('2026-12-01', '2026-12-20'),
    checkin: '2026-12-26', nights: [1, 2, 1, 3, 1, 2, 1][i], roomIds: [id], time: ['15:00', '16:00', '15:00', '17:00', '15:30', null, '18:00'][i] });
});
// 12/31 満室（9部屋すべて）。年をまたぐ連泊・年なしの日付も
['R5', 'R6'].forEach((id, i) => addSiteBooking({ site: 'nekonote', at: randomAt('2026-12-02', '2026-12-10'), checkin: '2026-12-30', nights: 3, roomIds: [id],
  mailOpt: { yearless: true } }));
ROOMS.forEach((r) => {
  if (isFree(r.id, '2026-12-31', '2027-01-01')) {
    addSiteBooking({ at: randomAt('2026-12-03', '2026-12-25'), checkin: pick(['2026-12-29', '2026-12-30', '2026-12-31']), nights: 3, roomIds: [r.id] })
      || addSiteBooking({ at: randomAt('2026-12-03', '2026-12-25'), checkin: '2026-12-31', nights: 1, roomIds: [r.id] });
  }
});
// 1/2 はチェックアウトが多い（上の連泊で多くなる）。1/3〜1/4 にもいくつか
for (let i = 0; i < 3; i++) addSiteBooking({ at: randomAt('2026-12-05', '2026-12-28'), checkin: addDays('2027-01-02', i), nights: ri(1, 2) });
// 0時の前後・朝の一覧の前後に届く当日の予約
addSiteBooking({ site: 'tabineko', at: '2026-12-05 00:03', checkin: '2026-12-05', nights: 1 });        // 0時すぎに今日の予約 → 朝の一覧に出る
addSiteBooking({ site: 'staywagon', at: '2026-12-08 23:58', checkin: '2026-12-09', nights: 2 });       // 0時の前に明日の予約
addSiteBooking({ site: 'soramame', at: '2026-12-11 05:52', checkin: '2026-12-11', nights: 1 });        // 朝の一覧の直前（6時の回で読む）
addSiteBooking({ site: 'yukemuri', at: '2026-12-14 06:07', checkin: '2026-12-14', nights: 1 });        // 朝の一覧のあと（一覧には出ない）
addSiteBooking({ site: 'nekonote', at: '2026-12-31 23:59', checkin: '2027-01-01', nights: 1, roomIds: ['R9', 'R7', 'R8', 'R3'] }); // 大みそかの0時前
addSiteBooking({ site: 'tabineko', at: '2027-01-01 00:01', checkin: '2027-01-02', nights: 1 });        // 元日の0時すぎ
// 月末
addSiteBooking({ site: 'soramame', at: '2027-01-31 21:40', checkin: '2027-01-31', nights: 1 });
addSiteBooking({ site: 'staywagon', at: '2027-01-30 10:10', checkin: '2027-01-31', nights: 2 });
// 年なしの日付で年をまたぐ（12月に届いた「1月◯日」）
addSiteBooking({ site: 'nekonote', at: '2026-12-18 11:20', checkin: '2027-01-15', nights: 2, mailOpt: { yearless: true } });
// 2部屋の予約（そらまめ）
for (let i = 0; i < 4; i++) {
  const at = randomAt('2026-12-01', '2027-01-25');
  for (let t = 0; t < 50; t++) {
    const ci = addDays(atYmd(at), ri(5, 60)), n = ri(1, 3), co = addDays(ci, n);
    const free = ROOMS.filter((r) => isFree(r.id, ci, co)).map((r) => r.id);
    if (free.length < 2) continue;
    const a = pick(free), b2 = pick(free.filter((x) => x !== a));
    const pa = peopleFor(room(a)), pb = peopleFor(room(b2));
    const placed = { checkin: ci, nights: n, rooms: [{ id: a, adults: pa.adults, children: pa.children }, { id: b2, adults: pb.adults, children: pb.children }] };
    addSiteBooking({ site: 'soramame', at, placed });
    break;
  }
}
markFixed = false;
// 2) ふつうの予約で埋める
while (Object.keys(bookings).length < 92) addSiteBooking({});

// 3) 重なり（宿研の止め忘れで、同じ部屋・同じ夜に2つのサイトから入った）。両方を登録して知らせるのが正解
const overlapCases = [];
for (let i = 0; i < 4; i++) {
  const base = pick(Object.values(bookings).filter((b) => b.rooms.length === 1 && b.history[0].at < '2027-01-20' && !b.overlapWith && b.checkin > '2026-12-10'));
  const at = addMin(base.history[0].at, ri(30, 60 * 24 * 5));
  if (at >= base.checkin + ' 00:00' || at > END) continue;
  const site = pick(['tabineko', 'soramame', 'staywagon', 'yukemuri'].filter((s) => s !== base.site));
  const ci = chance(0.5) ? base.checkin : addDays(base.checkin, base.nights > 1 ? 1 : 0);
  const b = addSiteBooking({ site, at, placed: { checkin: ci, nights: ri(1, 2), rooms: [{ id: base.rooms[0].id, adults: 2, children: 0 }] } });
  base.overlapWith = b.bid;
  b.overlapWith = base.bid;
  overlapCases.push([base.bid, b.bid]);
}

// 4) 変更と取消
const plain = () => Object.values(bookings).filter((b) => b.rooms.length === 1 && !b.overlapWith && !b.trap && !(process.env.SET && b.fixed) && b.site !== 'form' && b.site !== 'nekonote_en');
function lastAt(b) { return b.history[b.history.length - 1].at; }
function addChange(b, type) {
  const from = addMin(lastAt(b), ri(60, 60 * 24 * 10));
  if (from >= addDays(b.checkin, -1) + ' 12:00' || from > END) return false;
  const prev = { checkin: b.checkin, checkout: b.checkout, nights: b.nights, roomId: b.rooms[0].id, adults: b.rooms[0].adults, time: b.time };
  const r0 = b.rooms[0];
  if (type === 'dates') {
    for (let t = 0; t < 30; t++) {
      const ci = addDays(b.checkin, pick([-7, -3, -2, -1, 1, 2, 3, 7, 14]));
      const n = chance(0.7) ? b.nights : Math.max(1, b.nights + pick([-1, 1]));
      const co = addDays(ci, n);
      if (ci <= addDays(atYmd(from), 0) || !isFree(r0.id, ci, co, b.bid)) continue;
      b.checkin = ci; b.nights = n; b.checkout = co;
      hold(r0.id, ci, co, b.bid);
      b.history.push({ at: from, kind: 'change' });
      events.push({ at: from, type: 'change', b, prev, snap: JSON.parse(JSON.stringify(b)), changed: ['dates'] });
      return true;
    }
    return false;
  }
  if (type === 'people') {
    if (r0.adults + r0.children >= room(r0.id).cap) return false;
    r0.adults += 1; b.adults += 1;
    b.amount = Math.round(b.amount * 1.15 / 100) * 100;
    b.history.push({ at: from, kind: 'change' });
    events.push({ at: from, type: 'change', b, prev, snap: JSON.parse(JSON.stringify(b)), changed: ['people'] });
    return true;
  }
  if (type === 'room') {
    const free = ROOMS.filter((r) => r.id !== r0.id && r.cap >= r0.adults + r0.children && isFree(r.id, b.checkin, b.checkout)).map((r) => r.id);
    if (!free.length) return false;
    const id = pick(free);
    r0.id = id;
    hold(id, b.checkin, b.checkout, b.bid);
    b.history.push({ at: from, kind: 'change' });
    events.push({ at: from, type: 'change', b, prev, snap: JSON.parse(JSON.stringify(b)), changed: ['room'], expect: '要確認', why: '部屋の組が変わる変更' });
    return true;
  }
  return false;
}
function addCancel(b, opt) {
  opt = opt || {};
  const at = opt.at || addMin(lastAt(b), ri(60, 60 * 24 * 14));
  if (at >= b.checkin + ' 12:00' || at > END) return false;
  b.cancelled = at;
  b.history.push({ at, kind: 'cancel' });
  events.push({ at, type: 'cancel', b, snap: JSON.parse(JSON.stringify(b)) });
  return true;
}
let nChange = 0;
for (const b of plain().sort(() => rnd() - 0.5)) {
  if (nChange >= 18) break;
  const type = pick(['dates', 'dates', 'people', b.site === 'tabineko' && nChange % 9 === 4 ? 'room' : 'dates']);
  if (b.site === 'yukemuri') continue;
  if (type === 'people' && b.site !== 'staywagon' && b.site !== 'tabineko') continue;
  if (addChange(b, type)) nChange += 1;
}
// 部屋が変わる変更（メールで部屋の組が変わるのは【要確認】が正解）を2件
let nRoom = 0;
for (const b of plain().filter((x) => x.site === 'tabineko' && x.history.length === 1).sort(() => rnd() - 0.5)) {
  if (nRoom >= 2) break;
  if (addChange(b, 'room')) { b.trap = 'room_change'; nRoom += 1; }
}
let nCancel = 0;
for (const b of plain().sort(() => rnd() - 0.5)) {
  if (nCancel >= 15) break;
  if (b.site === 'form') continue;
  if (addCancel(b)) nCancel += 1;
}
// 当日の朝早くの取消（朝の一覧に出さない）
{
  const b = addSiteBooking({ site: 'soramame', at: '2026-12-17 20:15', checkin: '2026-12-21', nights: 1 });
  addCancel(b, { at: '2026-12-21 05:31' });
}
// 2部屋の予約の取消
{
  const mb = Object.values(bookings).find((b) => b.rooms.length === 2 && !b.cancelled);
  if (mb) addCancel(mb);
}

// 5) 引っかけ（【要確認】に回るのが正解。宿の方の役が直して✓を付ける）
function trapBooking(o) { const b = addSiteBooking(o); if (b) b.trap = o.trap; return b; }
// 別名にない部屋の名前
trapBooking({ site: 'tabineko', at: '2026-12-04 10:40', trap: 'unknown_room', mailOpt: { roomText: '一棟貸し「月見の間」', guess: 'UNKNOWN' }, expect: '要確認' });
trapBooking({ site: 'soramame', at: '2027-01-12 15:05', trap: 'unknown_room', mailOpt: { roomText: 'Hanare Suite', guess: 'UNKNOWN' }, expect: '要確認' });
// 泊数と日付が合わない
trapBooking({ site: 'tabineko', at: '2026-12-19 13:12', nights: 1, trap: 'nights_mismatch', mailOpt: { nightsShown: 2 }, expect: '要確認' });
trapBooking({ site: 'tabineko', at: '2027-01-21 09:48', nights: 2, trap: 'nights_mismatch', mailOpt: { nightsShown: 3 }, expect: '要確認' });
// 日と月の順番があいまい（StayWagon の 09/01/2027）
{
  const b = trapBooking({ site: 'staywagon', at: '2026-12-07 08:20', checkin: '2027-01-09', nights: 2, trap: 'ambiguous_date', expect: '要確認' });
  if (b) {
    b.mailOpt = { ciTextOverride: '09/01/2027 (check-in from 15:00)', coTextOverride: '11/01/2027',
      ciRead: D(2027, 1, 9, null, '15:00', '09/01/2027 (check-in from 15:00)'), coRead: D(2027, 1, 11, null, null, '11/01/2027'),
      concerns: ['日と月の順番があいまい'] };
  }
}
// 台帳にない予約の変更（仕組みを使い始める前に入った予約）。24時間待ってから【要確認】
const orphanCases = [];
['tabineko', 'staywagon'].forEach((site, i) => {
  const at = ['2026-12-09 14:25', '2027-01-06 19:40'][i];
  const p = place({ at, lead: ri(10, 30) });
  const s = SITE[site];
  const b = newBooking(Object.assign({ site, channel: s.channel, guest: s.lang === 'en' ? enName() : jaName(), number: s.prefix + '-' + (site === 'tabineko' ? 238000 + i : 87000 + i) }, p));
  b.rooms.forEach((r) => hold(r.id, b.checkin, b.checkout, b.bid));
  b.trap = 'orphan_change';
  b.history = [{ at, kind: 'change' }];
  events.push({ at, type: 'change', b, prev: { checkin: addDays(b.checkin, -7), checkout: addDays(b.checkout, -7), roomId: b.rooms[0].id, adults: b.rooms[0].adults },
    snap: JSON.parse(JSON.stringify(b)), changed: ['dates'], expect: '要確認', why: '変更の元の予約が台帳にない', orphan: true });
  orphanCases.push(b.bid);
});
// 変更が予約より先に届く（サイトの送る順の入れ替わり）。元を待って、届いたら直す
{
  const b = addSiteBooking({ site: 'soramame', at: '2026-12-22 16:30', lead: 20 });
  if (b && addChange(b, 'dates')) {
    const ch = events.find((e) => e.b === b && e.type === 'change');
    ch.at = '2026-12-22 16:21';  // 予約の9分前に届く
    ch.early = true;
  }
}
// 定員を超える人数（「定員?」を付けて登録）
['R4', 'R2'].forEach((id) => addSiteBooking({ site: 'tabineko', at: randomAt('2026-12-01', '2027-01-20'), roomIds: [id], people: { adults: room(id).cap + 1, children: 0 }, expect: '登録', mailOpt: {} }));

// 6) 予約以外（口コミ・お知らせ・精算・リマインド）と、同じ通知の2通目
for (let i = 0; i < 6; i++) events.push({ at: randomAt('2026-12-01', '2027-01-31', [9, 20]), type: 'nonbooking', nb: 'review' });
events.push({ at: '2026-12-03 11:00', type: 'nonbooking', nb: 'maint' }, { at: '2027-01-05 11:00', type: 'nonbooking', nb: 'maint' });
events.push({ at: '2026-12-02 09:00', type: 'nonbooking', nb: 'invoice' }, { at: '2027-01-04 09:00', type: 'nonbooking', nb: 'invoice' });
Object.values(bookings).filter((b) => b.site === 'staywagon' && !b.cancelled && !b.trap).forEach((b) => {
  const at = addDays(b.checkin, -3) + ' 09:00';
  if (at >= START && at <= END && at > lastAt(b)) events.push({ at, type: 'reminder', b });
});
const dupTargets = Object.values(bookings).filter((b) => !b.trap && b.site !== 'form').sort(() => rnd() - 0.5).slice(0, 5);

// ---------- メールにする ----------
events.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
const allMails = [];
const live = {};  // bid -> いまの形（メールの時点）
function stateAt(e) { return e.snap || JSON.parse(JSON.stringify(e.b)); }
events.forEach((e) => {
  if (e.type === 'nonbooking') {
    const nb = nonBooking(e.at, e.nb);
    emit(e.at, nb.tag, nb.mail, { kind: 'not_booking', expect: '対象外' }, nb.read);
    return;
  }
  if (e.type === 'reminder') {
    const rm = reminderMail(e.b, e.at);
    emit(e.at, rm.tag, rm.mail, { kind: 'not_booking', expect: '対象外', bid: e.b.bid }, rm.read);
    return;
  }
  const b = e.b;
  if (e.type === 'new') {
    // 新規のメールは、そのときの形（あとで変更・取消する前）で作る
    const snap = JSON.parse(JSON.stringify(b));
    const firstChange = events.find((x) => x.b === b && x.type === 'change');
    if (firstChange && firstChange.prev) {
      snap.checkin = firstChange.prev.checkin; snap.checkout = firstChange.prev.checkout; snap.nights = diffDays(firstChange.prev.checkin, firstChange.prev.checkout);
      snap.rooms[0].id = firstChange.prev.roomId; snap.rooms[0].adults = firstChange.prev.adults; snap.adults = snap.rooms.reduce((s, r) => s + r.adults, 0);
    }
    live[b.bid] = snap;
    const sm = siteMail(snap, 'new', e.at, Object.assign({}, e.mailOpt || b.mailOpt || {}));
    const ans = { kind: 'new', bid: b.bid, site: b.site, expect: e.expect || '登録', truth: truthOf(snap) };
    if (b.trap === 'unknown_room') ans.fix = { set: { '部屋番号': snap.rooms[0].id }, why: '別名にない部屋の名前' };
    if (b.trap === 'nights_mismatch') ans.fix = { set: { 'チェックアウト日': snap.checkout, '泊数': snap.nights }, why: '泊数と日付が合わない' };
    if (b.trap === 'ambiguous_date') ans.fix = { set: { 'チェックイン日': snap.checkin, 'チェックアウト日': snap.checkout }, why: '日と月の順番があいまい' };
    if (ans.fix) ans.provisional = b.trap === 'unknown_room' ? { floating: true, checkin: snap.checkin, checkout: snap.checkout } : { room: snap.rooms[0].id, checkin: snap.checkin, checkout: b.trap === 'nights_mismatch' ? snap.checkout : snap.checkout };
    // 公式サイトの蘭は「施設名：見本の宿 離れ・蘭」だけで部屋が書かれていない。施設名だけでは部屋を決めない（11/28）ので【要確認】
    if (facilityOnly(b, snap)) { ans.expect = '要確認'; ans.fix = { set: { '部屋番号': snap.rooms.map((r) => r.id).join('・') }, why: '施設名だけでは部屋を決めない' }; ans.provisional = { floating: true, checkin: snap.checkin, checkout: snap.checkout }; }
    if (b.overlapWith) ans.overlapWith = b.overlapWith;
    const f = emit(e.at, b.site + '_new', sm.mail, ans, sm.read);
    if (dupTargets.indexOf(b) >= 0) {
      const at2 = addMin(e.at, ri(2, 40));
      emit(at2, b.site + '_new_dup', sm.mail, { kind: 'new', bid: b.bid, site: b.site, expect: '読み飛ばし', duplicateOf: f, truth: truthOf(snap) }, sm.read);
    }
    return;
  }
  if (e.type === 'change') {
    const snap = stateAt(e);
    const prevSnap = live[b.bid] || null;
    const opt = { prev: e.prev, changed: e.changed };
    const sm = siteMail(snap, 'change', e.at, opt);
    const ans = { kind: 'change', bid: b.bid, site: b.site, expect: e.expect || '登録', truth: truthOf(snap), changed: e.changed };
    if (e.orphan) { ans.fix = { set: { '種類': '新規' }, why: e.why }; ans.waitHours = 24; ans.provisional = { room: snap.rooms[0].id, checkin: snap.checkin, checkout: snap.checkout }; }
    if (e.expect === '要確認' && !e.orphan) { ans.fix = { set: {}, why: e.why }; ans.provisional = { room: snap.rooms[0].id, checkin: snap.checkin, checkout: snap.checkout }; ans.prevRoom = e.prev.roomId; }
    if (!ans.fix && facilityOnly(b, snap)) { ans.expect = '要確認'; ans.fix = { set: { '部屋番号': snap.rooms.map((r) => r.id).join('・') }, why: '施設名だけでは部屋を決めない' }; ans.provisional = { floating: true, checkin: snap.checkin, checkout: snap.checkout }; }
    if (e.early) ans.early = true;
    live[b.bid] = snap;
    emit(e.at, b.site + '_change', sm.mail, ans, sm.read);
    return;
  }
  if (e.type === 'cancel') {
    const snap = live[b.bid] || stateAt(e);
    const sm = siteMail(snap, 'cancel', e.at, {});
    emit(e.at, b.site + '_cancel', sm.mail, { kind: 'cancel', bid: b.bid, site: b.site, expect: '登録', truth: null, cancelled: truthOf(snap) }, sm.read);
    live[b.bid] = null;
  }
});
// 届いた順に並べ直して、番号を付け直す
mails.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
const rename = {};
mails.forEach((m, i) => {
  const nf = String(i + 1).padStart(3, '0') + m.file.slice(3);
  rename[m.file] = nf;
});
mails.forEach((m) => { m.file = rename[m.file]; m.ans.file = m.file; if (m.ans.duplicateOf) m.ans.duplicateOf = rename[m.ans.duplicateOf]; });

// ---------- 宿の方の役のフォームの回答（電話・FAX・お客様のメール） ----------
// 音声入力の取り違え・カタカナ・二度押し・変更と取消を混ぜる。名前は表示用なので、取り違えても正解の部屋と日付は同じ
function formNew(o) {
  const at = o.at;
  const p = place({ at, checkin: o.checkin, nights: o.nights, lead: o.lead, roomIds: o.roomIds });
  if (!p) return null;
  const via = o.via;
  const truthName = via === 'メール' && chance(0.4) ? enName() : jaName();
  const sei = truthName.split(' ')[0];
  let entered = truthName;
  if (o.voice && VOICE[sei]) entered = VOICE[sei] + ' ' + truthName.split(' ')[1];
  else if (o.katakana) entered = 'タナカ';  // 置き換え用の印（下で直す）
  const b = newBooking(Object.assign({ site: 'form', channel: via, guest: truthName, number: null, viaForm: true }, p));
  if (o.katakana) entered = katakanaOf(truthName);
  b.rooms.forEach((r) => hold(r.id, b.checkin, b.checkout, b.bid));
  b.history = [{ at, kind: 'new' }];
  const r0 = b.rooms[0];
  const resp = {
    at, kind: '新規', via: via === '電話' && o.noVia ? '' : via, name: entered, phone: via === 'メール' ? '' : '090-0000-' + ri(1000, 9999),
    checkin: b.checkin, nights: String(b.nights), room: room(r0.id).name, adults: String(r0.adults), children: String(r0.children),
    breakfast: b.breakfast === 'yes' ? '朝食あり' : '素泊まり', time: b.time || '未定', memo: b.requests || '', yado: o.yado || pick(['はい', 'はい', 'あとで'])
  };
  forms.push({ resp, ans: { kind: 'new', bid: b.bid, expect: '登録', channel: via, truth: truthOf(b), nameEntered: entered, nameTruth: truthName, voice: entered !== truthName } });
  if (o.double) {
    forms.push({ resp: Object.assign({}, resp, { at: addSec(at, o.double) }), ans: { kind: 'new', bid: b.bid, expect: '読み飛ばし', channel: via, doubleOf: true, gapSec: o.double, truth: truthOf(b) } });
  }
  return b;
}
function addSec(at, sec) { return { base: at, sec }; }
function katakanaOf(name) {
  const map = { '青木': 'アオキ', '石井': 'イシイ', '上田': 'ウエダ', '大野': 'オオノ', '岡本': 'オカモト', '片山': 'カタヤマ', '川口': 'カワグチ', '北村': 'キタムラ', '小松': 'コマツ', '坂口': 'サカグチ',
    '島田': 'シマダ', '杉山': 'スギヤマ', '高田': 'タカダ', '竹内': 'タケウチ', '中島': 'ナカジマ', '西川': 'ニシカワ', '野口': 'ノグチ', '橋本': 'ハシモト', '平野': 'ヒラノ', '福田': 'フクダ',
    '前川': 'マエカワ', '松井': 'マツイ', '三浦': 'ミウラ', '宮本': 'ミヤモト', '村上': 'ムラカミ', '森田': 'モリタ', '安田': 'ヤスダ', '山内': 'ヤマウチ', '横山': 'ヨコヤマ', '吉川': 'ヨシカワ' };
  const sei = name.split(' ')[0];
  return (map[sei] || sei) + ' 様';
}
function formChange(b, at, type) {
  const r0 = b.rooms[0];
  const prev = { checkin: b.checkin, roomId: r0.id };
  if (type === 'dates') {
    for (let t = 0; t < 30; t++) {
      const ci = addDays(b.checkin, pick([-2, -1, 1, 2, 7]));
      const n = b.nights;
      if (ci <= atYmd(at) || !isFree(r0.id, ci, addDays(ci, n), b.bid)) continue;
      b.checkin = ci; b.checkout = addDays(ci, n);
      hold(r0.id, ci, b.checkout, b.bid);
      break;
    }
    if (b.checkin === prev.checkin) return false;
  } else if (type === 'room') {
    const free = ROOMS.filter((r) => r.id !== r0.id && r.cap >= r0.adults + r0.children && isFree(r.id, b.checkin, b.checkout)).map((r) => r.id);
    if (!free.length) return false;
    r0.id = pick(free);
    hold(r0.id, b.checkin, b.checkout, b.bid);
  }
  b.history.push({ at, kind: 'change' });
  forms.push({ resp: { at, kind: '変更', via: '', name: '', phone: '', checkin: b.checkin, nights: String(b.nights), room: room(r0.id).name,
    adults: String(r0.adults), children: String(r0.children), breakfast: b.breakfast === 'yes' ? '朝食あり' : '素泊まり', time: b.time || '未定', memo: '',
    origRoom: prev.roomId === r0.id ? '（同じ）' : room(prev.roomId).name, origDate: prev.checkin, yado: pick(['はい', 'あとで']) },
  ans: { kind: 'change', bid: b.bid, expect: '登録', truth: truthOf(b), changed: [type] } });
  return true;
}
function formCancel(b, at) {
  b.cancelled = at;
  b.history.push({ at, kind: 'cancel' });
  forms.push({ resp: { at, kind: '取消', via: '', name: '', phone: '', checkin: b.checkin, room: room(b.rooms[0].id).name, yado: pick(['はい', 'あとで']) },
    ans: { kind: 'cancel', bid: b.bid, expect: '登録', truth: null, cancelled: truthOf(b) } });
}
const formBookings = [];
const formPlan = [
  ['電話', 12], ['FAX', 4], ['メール', 6]
];
let fi = 0;
formPlan.forEach(([via, n]) => {
  for (let i = 0; i < n; i++) {
    fi += 1;
    const at = randomAt('2026-12-01', '2027-01-28', [8, 19]);
    const b = formNew({ at, via, voice: fi % 3 === 0, katakana: fi % 7 === 0, noVia: via === '電話' && fi % 2 === 0, double: fi === 5 ? 3 : fi === 14 ? 0.5 : 0, lead: ri(0, 50) });
    if (b) formBookings.push(b);
  }
});
// 忙しい日（12/26）に電話で1件（残りの部屋）
{
  const free = ROOMS.filter((r) => isFree(r.id, '2026-12-26', '2026-12-27')).map((r) => r.id);
  if (free.length) { const b = formNew({ at: '2026-12-24 10:12', via: '電話', checkin: '2026-12-26', nights: 1, roomIds: [free[0]] }); if (b) formBookings.push(b); }
}
// 変更4件・取消4件
let fc = 0, fx = 0;
for (const b of formBookings.slice().sort(() => rnd() - 0.5)) {
  const at = addMin(b.history[b.history.length - 1].at, ri(120, 60 * 24 * 7));
  if (at >= addDays(b.checkin, -1) + ' 09:00' || at > END) continue;
  const h = Number(at.slice(11, 13));
  if (h < 8 || h > 20) continue;
  if (fc < 4 && formChange(b, at, fc % 2 === 0 ? 'dates' : 'room')) { fc += 1; continue; }
  if (fx < 4 && !b.cancelled) { formCancel(b, at); fx += 1; }
}
// 時刻順に（二度押しの2回目は1回目の数秒あと）
forms.forEach((f) => {
  if (f.resp.at && typeof f.resp.at === 'object') f.resp.atSec = f.resp.at;
});
forms.sort((a, b) => {
  const ka = typeof a.resp.at === 'object' ? a.resp.at.base + '~' + a.resp.at.sec : a.resp.at;
  const kb = typeof b.resp.at === 'object' ? b.resp.at.base + '~' + b.resp.at.sec : b.resp.at;
  return ka < kb ? -1 : ka > kb ? 1 : 0;
});
forms.forEach((f, i) => { f.id = 'F' + String(i + 1).padStart(3, '0'); });

// ---------- 書き出す ----------
fs.rmSync(OUT_MAILS, { recursive: true, force: true });
fs.mkdirSync(OUT_MAILS, { recursive: true });
const reads = {};
mails.forEach((m) => {
  const txt = ['From: ' + m.from, 'To: yoyaku@yado.example', 'Date: ' + m.at, 'Subject: ' + m.subject, 'Content-Type: ' + m.contentType, '', m.body].join('\n');
  fs.writeFileSync(path.join(OUT_MAILS, m.file), txt);
  reads[m.file] = m.read;
});
const finalBookings = {};
Object.values(bookings).forEach((b) => { finalBookings[b.bid] = Object.assign(truthOf(b), { cancelled: b.cancelled || null, site: b.site, trap: b.trap || null, overlapWith: b.overlapWith || null }); });
fs.writeFileSync(OUT_ANS, JSON.stringify({
  made: 'gen_dummy.js SET=' + SET + ' SEED=' + (process.env.SEED || 20261201),
  window: [START, END],
  rooms: ROOMS.map((r) => ({ id: r.id, name: r.name, cap: r.cap })),
  mails: mails.map((m) => m.ans),
  forms: forms.map((f) => ({ id: f.id, resp: f.resp, ans: f.ans })),
  bookings: finalBookings,
  overlaps: overlapCases
}, null, 1));
fs.writeFileSync(OUT_READS, JSON.stringify(reads, null, 1));

// まとめ
const cnt = (pred) => mails.filter(pred).length;
console.log('メール ' + mails.length + '通（新規 ' + cnt((m) => m.ans.kind === 'new' && m.ans.expect !== '読み飛ばし') + '・変更 ' + cnt((m) => m.ans.kind === 'change') +
  '・取消 ' + cnt((m) => m.ans.kind === 'cancel') + '・2通目 ' + cnt((m) => m.ans.expect === '読み飛ばし') + '・予約以外 ' + cnt((m) => m.ans.expect === '対象外') +
  '・要確認が正解 ' + cnt((m) => m.ans.expect === '要確認') + '）');
console.log('フォーム ' + forms.length + '件（新規 ' + forms.filter((f) => f.ans.kind === 'new' && !f.ans.doubleOf).length + '・二度押し ' + forms.filter((f) => f.ans.doubleOf).length +
  '・変更 ' + forms.filter((f) => f.ans.kind === 'change').length + '・取消 ' + forms.filter((f) => f.ans.kind === 'cancel').length + '）');
console.log('予約 ' + Object.keys(bookings).length + '件・重なり ' + overlapCases.length + '組');
