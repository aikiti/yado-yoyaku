/**
 * 練習用の宿に届く、架空の予約サイトのメールを作る。どのサイトも、お客様も、番号も、この練習のために作った物。
 * mail({site, type, no, name, in, out, room, people, yen, at, …}) → {at, from, to, subject, body, read}
 * read は「AI がメールに書いてあるとおりに読んだ答え」。
 */
'use strict';
const { read, d } = require('./yado_lib.js');
const W = '日月火水木金土', EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const p = (s) => s.split('-').map(Number);
const wd = (s) => { const [y, m, dd] = p(s); return new Date(Date.UTC(y, m - 1, dd)).getUTCDay(); };
const nights = (a, b) => Math.round((Date.UTC(p(b)[0], p(b)[1] - 1, p(b)[2]) - Date.UTC(p(a)[0], p(a)[1] - 1, p(a)[2])) / 864e5);
const ja = (s, t) => { const [y, m, dd] = p(s); return y + '年' + m + '月' + dd + '日（' + W[wd(s)] + '）' + (t || ''); };
const en = (s, t) => { const [y, m, dd] = p(s); return EN[wd(s)] + ', ' + MON[m - 1] + ' ' + dd + ', ' + y + (t ? ' ' + t : ''); };
const comma = (n) => String(n).replace(/\B(?=(\d{3})+$)/g, ',');

const CON = 'yado-001@yadoken.example';     // サイトコントローラー（宿研）を通って届くときの宛先
const OWN = 'yoyaku@yado.example';          // 宿の予約用のアドレス（直に届くとき）
const SITES = {
  tabineko: { name: 'たびねこ予約', from: 'たびねこ予約 <noreply@tabineko.example>', to: CON,
    subject: { new: (o) => '【たびねこ予約】新規予約のお知らせ（予約番号 ' + o.no + '）', cancel: (o) => '【たびねこ予約】予約キャンセルのお知らせ（予約番号 ' + o.no + '）', change: (o) => '【たびねこ予約】予約変更のお知らせ（予約番号 ' + o.no + '）' } },
  soramame: { name: 'そらまめトラベル', from: 'そらまめトラベル <info@soramame-travel.example>', to: CON,
    subject: { new: (o) => '［そらまめトラベル］予約通知 ' + o.no, cancel: (o) => '［そらまめトラベル］予約取消通知 ' + o.no, change: (o) => '［そらまめトラベル］予約変更通知 ' + o.no } },
  yukemuri: { name: 'ゆけむりネット', from: 'ゆけむりネット <yoyaku@yukemuri-net.example>', to: CON,
    subject: { new: (o) => 'ゆけむりネット 予約受付のお知らせ ' + o.no, cancel: (o) => 'ゆけむりネット 予約取消のお知らせ ' + o.no, change: (o) => 'ゆけむりネット 予約変更のお知らせ ' + o.no } },
  staywagon: { name: 'StayWagon', from: 'StayWagon <no-reply@staywagon.example>', to: OWN, english: true,
    subject: { new: (o) => 'New booking confirmed - ' + o.no, cancel: (o) => 'Booking cancelled - ' + o.no, change: (o) => 'Booking modified - ' + o.no } }
};
const HEAD = { new: '次のご予約をお受けしました。', cancel: '次のご予約がキャンセルされました。', change: '次のご予約が変更されました。変更後の内容は次のとおりです。' };

function bodyJa(o) {
  const n = nights(o.in, o.out);
  return ['見本の宿 御中', '', HEAD[o.type], '', '■予約番号　　：' + o.no, '■宿泊者名　　：' + o.name + ' 様', '■チェックイン：' + ja(o.in, o.time || '15:00'), '■チェックアウト：' + ja(o.out, '10:00'),
    '■泊数　　　　：' + n + '泊', '■お部屋　　　：' + o.room, '■人数　　　　：大人' + o.people + '名', '■プラン　　　：' + (o.plan || '素泊まり'), '■料金合計　　：' + comma(o.yen) + '円（税込）', '', o.siteName].join('\n');
}
function bodyEn(o) {
  const n = nights(o.in, o.out);
  return ['Dear Mihon no Yado,', '', { new: 'You have a new booking.', cancel: 'The following booking has been cancelled.', change: 'The following booking has been modified. New details:' }[o.type], '',
    'Booking ID: ' + o.no, 'Guest name: ' + o.name, 'Check-in: ' + en(o.in, o.time || '15:00'), 'Check-out: ' + en(o.out, '10:00'), 'Nights: ' + n, 'Room: ' + o.room, 'Guests: ' + o.people + ' adults', 'Total price: JPY ' + comma(o.yen), '', o.siteName].join('\n');
}

/** 1通作る。over で、差出人・宛先・件名・本文・AI の答えの一部を替えられる（形が変わった場面のため） */
function mail(o, over) {
  const s = Object.assign({}, SITES[o.site] || {}, o.siteDef || {});
  const q = Object.assign({ type: 'new', people: 2, yen: 20000, siteName: s.name }, o);
  const n = nights(q.in, q.out), text = s.english ? en : ja;
  const rd = read({ kind: { new: 'new', cancel: 'cancel', change: 'change' }[q.type], site: s.name, facility: '見本の宿', booking_numbers: [q.no], booking_number_text: q.no, guest_name: q.name,
    checkin: d(q.in, q.time || '15:00', text(q.in, q.time || '15:00')), checkout: d(q.out, '10:00', text(q.out, '10:00')), nights: n, nights_text: s.english ? 'Nights: ' + n : n + '泊',
    rooms: [{ text: q.room, guess: null, adults: null, children: null }], adults: q.people, children: 0, people_text: s.english ? q.people + ' adults' : '大人' + q.people + '名', breakfast: 'no', plan: q.plan || (s.english ? null : '素泊まり'), amount: q.yen });
  const m = { at: q.at, from: s.from, to: s.to, subject: s.subject[q.type](q), body: (s.english ? bodyEn : bodyJa)(q), read: rd };
  const v = typeof over === 'function' ? over(m, q) : over;
  if (v) { Object.assign(m, v); if (v.read) m.read = Object.assign({}, rd, v.read); }
  return m;
}

/** ふだんの予約（1月〜2月はじめ）。どのサイトから、何日おきに届いていたかの元になる */
function usual() {
  const L = [
    ['01-05 10:10', 'tabineko', 'TN-2001', '見本 一郎', '01-16', '01-17', '一棟貸し「暁」', 2, 26000], ['01-06 21:40', 'soramame', 'SM30011', '見本 二葉', '01-23', '01-24', '蘭（一棟貸し）', 5, 52000],
    ['01-09 08:15', 'yukemuri', 'YK-5101', '見本 三郎', '01-30', '01-31', '桐', 4, 48000], ['01-11 13:05', 'tabineko', 'TN-2002', '見本 四季', '01-24', '01-26', '一棟貸し「若草」', 3, 60000],
    ['01-12 19:30', 'staywagon', 'SW-88001', 'Mihon Anna', '02-06', '02-08', 'Hinata Villa', 4, 90000], ['01-14 11:00', 'soramame', 'SM30012', '見本 五月', '02-11', '02-13', '蘭（一棟貸し）', 6, 120000],
    ['01-16 09:20', 'tabineko', 'TN-2003', '見本 六花', '02-14', '02-15', '一棟貸し「朝霧」', 2, 24000], ['01-18 22:10', 'yukemuri', 'YK-5102', '見本 七海', '02-20', '02-21', '雫', 2, 20000],
    ['01-20 12:45', 'tabineko', 'TN-2004', '見本 八重', '02-21', '02-22', '一棟貸し「暁」', 3, 32000], ['01-22 07:50', 'staywagon', 'SW-88002', 'Mihon Ben', '02-25', '02-27', 'Akatsuki Villa', 2, 56000],
    ['01-23 18:20', 'soramame', 'SM30013', '見本 九美', '02-27', '02-28', '桐（一棟貸し）', 5, 58000], ['01-26 10:30', 'tabineko', 'TN-2005', '見本 十和', '03-06', '03-07', '一棟貸し「若草」', 4, 38000],
    ['01-28 20:00', 'yukemuri', 'YK-5103', '見本 小梅', '03-13', '03-14', '蘭', 6, 61000], ['01-30 09:05', 'staywagon', 'SW-88003', 'Mihon Cara', '03-20', '03-22', 'Hinata Villa', 6, 98000],
    ['02-01 14:40', 'soramame', 'SM30014', '見本 小春', '03-20', '03-21', '蘭（一棟貸し）', 6, 64000], ['02-02 11:25', 'tabineko', 'TN-2006', '見本 小夏', '03-27', '03-28', '一棟貸し「朝霧」', 3, 26000],
    ['02-04 16:15', 'tabineko', 'TN-2007', '見本 小秋', '02-28', '03-01', '一棟貸し「雫」', 2, 22000], ['02-05 08:55', 'yukemuri', 'YK-5104', '見本 小雪', '03-28', '03-29', '桐', 5, 57000]
  ];
  return L.map((r) => mail({ at: '2027-' + r[0], site: r[1], no: r[2], name: r[3], in: '2027-' + r[4], out: '2027-' + r[5], room: r[6], people: r[7], yen: r[8] }));
}
/** はじめからあるフィルタ（宛先が宿研・差出人が StayWagon） */
const FILTERS = [['フィルタを作る', 'to=yadoken.example'], ['フィルタを作る', 'from=staywagon.example']];
const BASE = { setupAt: '2027-01-04 20:00', before: FILTERS };

module.exports = { mail, usual, BASE, SITES, CON, OWN, ja, en, nights };
