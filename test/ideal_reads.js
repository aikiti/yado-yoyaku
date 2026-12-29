/**
 * テスト用の「理想の AI の答え」（ダミーメール24通ぶん）。
 * 本物の Gemini の答えは test/live_gemini.js --record で dummy/recorded/ に残し、そちらでも同じテストを通す。
 * 抜き出し（text）は本文の書き方のまま。
 */
'use strict';

function D(year, month, day, wd, time, text) {
  return { year: year, month: month, day: day, weekday_text: wd, time: time, text: text };
}
const N0 = D(null, null, null, null, null, null);
function R(text, guess, adults, children) {
  return { text: text, guess: guess, adults: adults === undefined ? null : adults, children: children === undefined ? null : children };
}
function A(o) {
  return Object.assign({
    kind: null, not_booking_type: null, site: null, facility: null, booking_numbers: [], booking_number_text: null,
    guest_name: null, checkin: N0, checkout: N0, nights: null, nights_text: null, rooms: [], adults: null, children: null,
    infants: null, people_text: null, breakfast: 'unknown', plan: null, amount: null, requests: null, concerns: []
  }, o);
}

const TABI = { site: 'たびねこ予約', facility: '見本の宿' };
const SORA = { site: 'そらまめトラベル', facility: '見本の宿' };
const SW = { site: 'StayWagon', facility: 'Mihon no Yado' };

const reads = {
  '01_tabineko_new.txt': A(Object.assign({}, TABI, {
    kind: 'new', booking_numbers: ['TN-240581'], booking_number_text: 'TN-240581', guest_name: '山田 花子',
    checkin: D(2026, 12, 5, '土', '15:00', '2026年12月5日（土）15:00'),
    checkout: D(2026, 12, 6, '日', '10:00', '2026年12月6日（日）10:00'),
    nights: 1, nights_text: '1泊', rooms: [R('一棟貸し「暁」', 'R1')], adults: 2, children: 0, people_text: '大人2名',
    breakfast: 'no', plan: '素泊まり', amount: 28000, requests: '到着が17時ごろになります。'
  })),
  '02_tabineko_change.txt': A(Object.assign({}, TABI, {
    kind: 'change', booking_numbers: ['TN-240581'], booking_number_text: 'TN-240581', guest_name: '山田 花子',
    checkin: D(2026, 12, 12, '土', '15:00', '2026年12月12日（土）15:00'),
    checkout: D(2026, 12, 13, '日', '10:00', '2026年12月13日（日）10:00'),
    nights: 1, nights_text: '1泊', rooms: [R('一棟貸し「暁」', 'R1')], adults: 2, children: 0, people_text: '大人2名',
    breakfast: 'no', plan: '素泊まり', amount: 28000
  })),
  '03_soramame_new.txt': A(Object.assign({}, SORA, {
    kind: 'new', booking_numbers: ['SM-55021'], booking_number_text: 'SM-55021', guest_name: '伊藤 由美',
    checkin: D(2026, 12, 20, '日', null, '2026/12/20(日)〜2026/12/22(火)'),
    checkout: D(2026, 12, 22, '火', null, '2026/12/20(日)〜2026/12/22(火)'),
    nights: 2, nights_text: '2泊', rooms: [R('Asagiri House', 'R2')], adults: 2, children: 0, people_text: '大人2名',
    breakfast: 'yes', plan: '朝食付きプラン', amount: 52800
  })),
  '04_soramame_new.txt': A(Object.assign({}, SORA, {
    kind: 'new', booking_numbers: ['SM-55102'], booking_number_text: 'SM-55102', guest_name: '渡辺 大輔',
    checkin: D(2026, 12, 26, '土', '16:00', '2026/12/26(土)〜2026/12/28(月)'),
    checkout: D(2026, 12, 28, '月', null, '2026/12/26(土)〜2026/12/28(月)'),
    nights: 2, nights_text: '2泊', rooms: [R('Wakakusa Villa', 'R3', 2, 1), R('Shizuku House', 'R4', 2, 0)],
    adults: 4, children: 1, people_text: '合計 大人4名・子ども1名', breakfast: 'no', plan: '素泊まり', amount: 98000,
    requests: '2家族で利用します。'
  })),
  '05_soramame_cancel.txt': A(Object.assign({}, SORA, {
    kind: 'cancel', booking_numbers: ['SM-55021'], booking_number_text: 'SM-55021', guest_name: '伊藤 由美',
    checkin: D(2026, 12, 20, '日', null, '2026/12/20(日)〜2026/12/22(火)'),
    checkout: D(2026, 12, 22, '火', null, '2026/12/20(日)〜2026/12/22(火)'),
    nights: 2, nights_text: '2泊', rooms: [R('Asagiri House', 'R2')], adults: 2, breakfast: 'yes', plan: '朝食付きプラン', amount: 52800
  })),
  '06_staywagon_new.txt': A(Object.assign({}, SW, {
    kind: 'new', booking_numbers: ['SW-88412'], booking_number_text: 'SW-88412', guest_name: 'John Miller',
    checkin: D(2027, 1, 9, 'Sat', '19:00', 'Sat, 9 Jan 2027 (check-in from 15:00)'),
    checkout: D(2027, 1, 11, 'Mon', null, 'Mon, 11 Jan 2027'),
    nights: 2, nights_text: '2 nights', rooms: [R('Wakakusa Villa (Entire house)', 'R3')], adults: 2, children: 0,
    people_text: '2 adults', breakfast: 'no', plan: 'Room only', amount: 64000, requests: 'Late arrival around 19:00'
  })),
  '07_staywagon_change.txt': A(Object.assign({}, SW, {
    kind: 'change', booking_numbers: ['SW-88412'], booking_number_text: 'SW-88412', guest_name: 'John Miller',
    checkin: D(2027, 1, 9, 'Sat', '19:00', 'Sat, 9 Jan 2027 (check-in from 15:00)'),
    checkout: D(2027, 1, 11, 'Mon', null, 'Mon, 11 Jan 2027'),
    nights: 2, nights_text: '2 nights', rooms: [R('Wakakusa Villa (Entire house)', 'R3')], adults: 3, children: 0,
    people_text: '3 adults (previously 2 adults)', breakfast: 'no', plan: 'Room only', amount: 78000, requests: 'Late arrival around 19:00'
  })),
  '08_staywagon_new.txt': A(Object.assign({}, SW, {
    kind: 'new', booking_numbers: ['SW-88507'], booking_number_text: 'SW-88507', guest_name: 'Sophie Laurent',
    checkin: D(2027, 2, 5, 'Fri', '15:00', 'Fri, 5 Feb 2027 (check-in from 15:00)'),
    checkout: D(2027, 2, 8, 'Mon', null, 'Mon, 8 Feb 2027'),
    nights: 3, nights_text: '3 nights', rooms: [R('Shio I Cottage', 'R5')], adults: 2, children: 0, people_text: '2 adults',
    breakfast: 'yes', plan: 'Breakfast included', amount: 96000
  })),
  '09_yukemuri_new.txt': A({
    kind: 'new', site: 'ゆけむりネット', facility: '見本の宿', booking_numbers: ['YK-7781'], booking_number_text: 'YK-7781',
    guest_name: '中村 健', checkin: D(2027, 1, 22, '金', '16:00', '2027年1月22日(金) 16:00'),
    checkout: D(2027, 1, 23, '土', null, '2027年1月23日(土)'), nights: 1, nights_text: '1泊',
    rooms: [R('しおⅡ', 'R6')], adults: 3, people_text: '大人3名', breakfast: 'yes', plan: '朝食付き', amount: 33000
  }),
  '10_official_ja_new.txt': A({
    kind: 'new', site: 'ねこのて予約エンジン', facility: '見本の宿 離れ・蘭', booking_numbers: ['KM-10021'],
    booking_number_text: 'KM-10021', guest_name: '小林 美咲',
    checkin: D(2026, 12, 18, '金', '15:30', '2026年12月18日（金）〜12月19日（土）'),
    checkout: D(null, 12, 19, '土', null, '2026年12月18日（金）〜12月19日（土）'),
    nights: 1, nights_text: '1泊', rooms: [R('一棟貸し（6名様まで）', 'R7')], adults: 2, people_text: '大人2名',
    breakfast: 'yes', plan: '朝食付きプラン', amount: 36000
  }),
  '11_official_en_new.txt': A({
    kind: 'new', site: 'Nekonote Booking Engine', facility: 'Mihon no Yado', booking_numbers: ['KM-10044'],
    booking_number_text: 'KM-10044', guest_name: 'Chen Wei',
    checkin: D(2027, 1, 29, 'Fri', null, '29 Jan 2027 (Fri)'), checkout: D(2027, 2, 1, 'Mon', null, '1 Feb 2027 (Mon)'),
    nights: 3, nights_text: 'Nights: 3', rooms: [R('Kiri Machiya (Entire townhouse)', 'R8')], adults: 4, children: 0,
    people_text: 'Adults: 4', breakfast: 'no', plan: 'Room only', amount: 105000
  }),
  '12_official_form.txt': A({
    kind: 'new', site: '見本の宿 公式 予約フォーム', facility: '見本の宿', guest_name: '佐藤 健太',
    checkin: D(2026, 12, 20, null, '16:00ごろ', '2026/12/20 〜 2026/12/22'),
    checkout: D(2026, 12, 22, null, null, '2026/12/20 〜 2026/12/22'),
    rooms: [R('朝霧', 'R2')], adults: 3, people_text: '大人3名', breakfast: 'yes', requests: '車で伺います。駐車場は1台分お願いします。'
  }),
  '13_tabineko_new.txt': A(Object.assign({}, TABI, {
    kind: 'new', booking_numbers: ['TN-240990'], booking_number_text: 'TN-240990', guest_name: '加藤 隆',
    checkin: D(2027, 1, 8, '金', '15:00', '2027年1月8日（金）15:00'),
    checkout: D(2027, 1, 9, '土', '10:00', '2027年1月9日（土）10:00'),
    nights: 1, nights_text: '1泊', rooms: [R('一棟貸し「月の間」', 'UNKNOWN')], adults: 2, people_text: '大人2名',
    breakfast: 'no', plan: '素泊まり', amount: 26000
  })),
  '14_soramame_new.txt': A(Object.assign({}, SORA, {
    kind: 'new', booking_numbers: ['SM-55230'], booking_number_text: 'SM-55230', guest_name: '吉田 恵',
    checkin: D(2027, 2, 12, '金', null, '2027/02/12(金)〜2027/02/15(月)'),
    checkout: D(2027, 2, 15, '月', null, '2027/02/12(金)〜2027/02/15(月)'),
    nights: 2, nights_text: '2泊', rooms: [R('Akatsuki House', 'R1')], adults: 2, people_text: '大人2名',
    breakfast: 'no', plan: '素泊まり', amount: 60000
  })),
  '15_staywagon_new.txt': A(Object.assign({}, SW, {
    kind: 'new', booking_numbers: ['SW-88690'], booking_number_text: 'SW-88690', guest_name: 'Olivia Brown',
    checkin: D(2027, 3, 5, null, '15:00', '05/03/2027 (check-in from 15:00)'),
    checkout: D(2027, 3, 7, null, null, '07/03/2027'),
    nights: 2, nights_text: '2 nights', rooms: [R('Shizuku House', 'R4')], adults: 2, people_text: '2 adults',
    breakfast: 'no', plan: 'Room only', amount: 52000, concerns: ['日と月の順番があいまい']
  })),
  '16_tabineko_change.txt': A(Object.assign({}, TABI, {
    kind: 'change', booking_numbers: ['TN-238001'], booking_number_text: 'TN-238001', guest_name: '森 和夫',
    checkin: D(2027, 1, 29, '金', '15:00', '2027年1月29日（金）15:00'),
    checkout: D(2027, 1, 30, '土', '10:00', '2027年1月30日（土）10:00'),
    nights: 1, nights_text: '1泊', rooms: [R('一棟貸し「暁」', 'R1')], adults: 2, people_text: '大人2名',
    breakfast: 'no', plan: '素泊まり', amount: 28000
  })),
  '17_official_ja_new.txt': A({
    kind: 'new', site: 'ねこのて予約エンジン', facility: '見本の宿', booking_numbers: ['KM-10077'],
    booking_number_text: 'KM-10077', guest_name: '山口 翔太',
    checkin: D(null, 12, 30, '水', null, '12月30日（水）〜1月2日（土）'),
    checkout: D(null, 1, 2, '土', null, '12月30日（水）〜1月2日（土）'),
    nights: 3, nights_text: '3泊', rooms: [R('しおⅠ（一棟貸し・3名様まで）', 'R5')], adults: 2, children: 1,
    people_text: '大人2名・子ども1名', breakfast: 'no', plan: '素泊まり', amount: 81000
  }),
  '19_soramame_new.txt': A(Object.assign({}, SORA, {
    kind: 'new', booking_numbers: ['SM-55311'], booking_number_text: 'SM-55311', guest_name: '松本 蓮',
    checkin: D(2026, 12, 12, '土', '18:00', '2026/12/12(土)〜2026/12/13(日)'),
    checkout: D(2026, 12, 13, '日', null, '2026/12/12(土)〜2026/12/13(日)'),
    nights: 1, nights_text: '1泊', rooms: [R('Akatsuki House', 'R1')], adults: 2, people_text: '大人2名',
    breakfast: 'no', plan: '素泊まり', amount: 27000
  })),
  '20_tabineko_new.txt': A(Object.assign({}, TABI, {
    kind: 'new', booking_numbers: ['TN-241050'], booking_number_text: 'TN-241050', guest_name: '井上 葵',
    checkin: D(2027, 2, 26, '金', '15:00', '2027年2月26日（金）15:00'),
    checkout: D(2027, 2, 27, '土', '10:00', '2027年2月27日（土）10:00'),
    nights: 1, nights_text: '1泊', rooms: [R('一棟貸し「雫」', 'R4')], adults: 4, people_text: '大人4名',
    breakfast: 'no', plan: '素泊まり', amount: 30000
  })),
  '21_guest_mail_ja.txt': A({
    kind: 'inquiry', guest_name: '鈴木 一郎',
    checkin: D(null, 1, 10, '土曜日', '15時すぎ', '1月10日の土曜日から2泊'),
    nights: 2, nights_text: '2泊', rooms: [R('若草', 'R3')], adults: 2, children: 2,
    people_text: '家族4人（大人2人、小学生2人）', concerns: ['1月10日は日曜日なので、土曜日と食い違う']
  }),
  '22_guest_mail_en.txt': A({
    kind: 'inquiry', guest_name: 'Emma Clarke',
    checkin: D(2027, 3, 2, null, null, 'from 2 March to 8 March 2027'),
    checkout: D(2027, 3, 8, null, null, 'from 2 March to 8 March 2027'),
    nights: 6, nights_text: 'six nights', rooms: [R('the Kiri townhouse', 'R8')], adults: 2, people_text: 'My husband and I',
    requests: '近くの飲食店を教えてほしい。初日の夕食の予約を手伝ってほしい（魚は可・赤身の肉は不可）'
  }),
  '23_tabineko_review.txt': A({ kind: 'not_booking', not_booking_type: '口コミ', site: 'たびねこ予約', booking_numbers: ['TN-239500'] }),
  '24_staywagon_reminder.txt': A({ kind: 'not_booking', not_booking_type: 'リマインド', site: 'StayWagon', booking_numbers: ['SW-88507'] })
};
reads['18_staywagon_new.txt'] = reads['08_staywagon_new.txt'];

module.exports = { reads, A, D, R, N0 };
