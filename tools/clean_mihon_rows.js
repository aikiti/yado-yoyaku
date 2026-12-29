/**
 * 清掃用のシートの見本のための、架空の台帳（2027-01-12 から2週間）。お客様・予約番号はどれも作り物。
 * 見本の Excel（tools/clean_mihon.js）とテスト（test/clean_1220.test.js）が同じ物を使う。
 * 入っている形: 出る・入る・出て入る・連泊・空き・重なり／じゃらん（人数なし）／団体（合計が1つ目の部屋）／
 * 部屋ごとに人数のある2部屋の予約／自転車／海外のサイト／楽天の海外のサイト／取消／14日より先の予約
 */
'use strict';

const TODAY = '2027-01-12';
const NAMES = { R1: '暁', R2: '朝霧', R3: '若草', R4: '雫', R5: 'しおⅠ', R6: 'しおⅡ', R7: '蘭', R8: '桐', R9: 'ひなた' };

function nightsOf(a, b) { return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000); }

/** 台帳の1行。o: {no, ch, room, in, out, a, c, time, plan, req, flags, status} */
function row(o) {
  return {
    key: o.no + '#' + o.room, numbers: o.no, channel: o.ch, status: o.status || '確定', guest: o.guest || '見本 太郎',
    checkin: o.in, checkinTime: o.time || '', checkout: o.out, nights: nightsOf(o.in, o.out),
    roomId: o.room, roomName: NAMES[o.room], adults: o.a === undefined ? '' : o.a, children: o.c === undefined ? '' : o.c,
    breakfast: 'あり', plan: o.plan || '', amount: '', requests: o.req || '', phone: '', stockClosed: true,
    flags: o.flags || '', memo: ''
  };
}

const ROWS = [
  // 暁
  row({ no: 'RYmihon0001', ch: '楽天トラベル', room: 'R1', in: '2027-01-11', out: '2027-01-12', a: 2, c: 1 }),
  row({ no: 'IV1700000002', ch: '一休.com', room: 'R1', in: '2027-01-12', out: '2027-01-14', a: 4, c: 0, time: '16:00' }),
  row({ no: '6900000003', ch: 'Booking.com', room: 'R1', in: '2027-01-16', out: '2027-01-19', a: 2, c: 0, req: 'We will arrive by bicycle.' }),
  // 団体（電話。合計は1つ目の部屋の行。ほかの部屋は人数が空で「人数は1行目に合計」の印）
  row({ no: 'TEL-20270105-01', ch: '電話', room: 'R1', in: '2027-01-22', out: '2027-01-23', a: 10, c: 0, time: '15:00' }),
  row({ no: 'TEL-20270105-01', ch: '電話', room: 'R2', in: '2027-01-22', out: '2027-01-23', time: '15:00', flags: '人数は1行目に合計' }),
  row({ no: 'TEL-20270105-01', ch: '電話', room: 'R3', in: '2027-01-22', out: '2027-01-23', time: '15:00', flags: '人数は1行目に合計' }),
  // 朝霧
  row({ no: '0MIHON04', ch: 'じゃらん', room: 'R2', in: '2027-01-12', out: '2027-01-13', flags: '人数?' }),
  row({ no: 'IV1600000005', ch: 'Yahoo!トラベル', room: 'R2', in: '2027-01-14', out: '2027-01-15', a: 2, c: 0 }),
  row({ no: 'TY90000006', ch: '公式サイト', room: 'R2', in: '2027-01-17', out: '2027-01-18', a: 3, c: 0, plan: 'サイクリングプラン（朝食付）' }),
  // 若草
  row({ no: '2600000007', ch: 'Expedia', room: 'R3', in: '2027-01-13', out: '2027-01-16', a: 2, c: 2 }),
  row({ no: '22300000000008', ch: '楽天トラベル', room: 'R3', in: '2027-01-18', out: '2027-01-20', a: 2, c: 0 }),
  // 雫
  row({ no: 'TEL-20270108-01', ch: '電話', room: 'R4', in: '2027-01-12', out: '2027-01-13', a: 2, c: 0, time: '17:30' }),
  row({ no: '0MIHON10', ch: 'じゃらん', room: 'R4', in: '2027-01-15', out: '2027-01-17', flags: '人数?' }),
  row({ no: 'RYmihon0022', ch: '楽天トラベル', room: 'R4', in: '2027-01-18', out: '2027-01-19', a: 2, c: 0, status: '取消' }),
  // じゃらんの予約で、台帳に人数を手で入れた形
  row({ no: '0MIHON11', ch: 'じゃらん', room: 'R4', in: '2027-01-20', out: '2027-01-21', a: 2, c: 0 }),
  // しおⅠ・しおⅡ（1つの予約で2部屋。部屋ごとに人数が書いてあった形）
  row({ no: '6900000012', ch: 'Booking.com', room: 'R5', in: '2027-01-14', out: '2027-01-16', a: 2, c: 0 }),
  row({ no: '6900000012', ch: 'Booking.com', room: 'R6', in: '2027-01-14', out: '2027-01-16', a: 3, c: 0 }),
  row({ no: 'IV1700000013', ch: '一休.com', room: 'R5', in: '2027-01-19', out: '2027-01-20', a: 2, c: 1 }),
  row({ no: 'RYmihon0014', ch: '楽天トラベル', room: 'R6', in: '2027-01-23', out: '2027-01-25', a: 3, c: 0 }),
  // 蘭
  row({ no: 'RYmihon0015', ch: '楽天トラベル', room: 'R7', in: '2027-01-10', out: '2027-01-13', a: 5, c: 0 }),
  row({ no: 'IV1700000016', ch: '一休.com', room: 'R7', in: '2027-01-13', out: '2027-01-14', a: 6, c: 0, time: '18:00' }),
  row({ no: 'MAIL-20270106-01', ch: 'メール', room: 'R7', in: '2027-01-24', out: '2027-01-27', a: 4, c: 2 }),
  // 桐（1/21 の夜は2組重なっている）
  row({ no: 'IV1600000018', ch: 'Yahoo!トラベル', room: 'R8', in: '2027-01-16', out: '2027-01-17', a: 4, c: 0 }),
  row({ no: '0MIHON19', ch: 'じゃらん', room: 'R8', in: '2027-01-21', out: '2027-01-22', a: 2, c: 0 }),
  row({ no: 'TEL-20270110-01', ch: '電話', room: 'R8', in: '2027-01-21', out: '2027-01-22', a: 3, c: 0 }),
  // ひなた（14日より先の予約が1つ）
  row({ no: 'TY90000020', ch: '公式サイト', room: 'R9', in: '2027-01-15', out: '2027-01-18', a: 7, c: 0 }),
  row({ no: 'RYmihon0021', ch: '楽天トラベル', room: 'R9', in: '2027-01-30', out: '2027-01-31', a: 4, c: 0 })
];

/** 「部屋」シートの初めの値から、部屋の並び（YSheets.readRooms と同じ形） */
function roomsFrom(ctx) {
  return ctx.YSheets.ROOM_DEFAULTS.map(function (r) {
    return { id: r[0], name: r[1], aliases: r[2], capacity: r[3], color: r[4], order: r[5], hex: r[6] };
  });
}

module.exports = { TODAY, ROWS, roomsFrom };
