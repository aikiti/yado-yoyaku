/**
 * 毎朝の一覧と稼働表シートの中身の控え（ダミーの台帳から作ったもの）。
 * 計算を切り出したり直したりしても、中身が1文字も変わっていないことを確かめる。
 * わざと中身を変えたときだけ、UPDATE_GOLDEN=1 node --test test/golden.test.js で控えを作り直す。
 * 12/9: 毎朝のメールの売上の段も控えに入れた（11月の分がそろった朝・同じ中身の朝・1日の朝）。
 * 「予約時の金額の合計（参考）」の行を消した。
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { simulate } = require('./sim.js');
const { plain } = require('./load_gas.js');

const GOLD = path.join(__dirname, 'golden', 'morning_grid.json');
// 土曜（ふつうの日）・月曜（週の集計つき）・1日（月の集計つき）
const DAYS = ['2026-12-12', '2026-12-14', '2027-01-01'];

// 11月の予約サイトの分（YSales.monthOf の返す形。予約者一覧2本から出した形にした。数は架空）
const SALES = {
  '2026-11': {
    key: '2026-11', y: 2026, m: 11, state: 'ok', startDay: '', sales: 412000, roomNights: 14, bookings: 9,
    bySite: [{ name: 'たびねこ予約', amount: 210000, count: 4 }, { name: 'そらまめトラベル', amount: 132000, count: 3 }, { name: 'StayWagon', amount: 70000, count: 2 }],
    byTou: [['暁', 98000], ['朝霧', 0], ['若草', 120000], ['雫', 56000], ['しお', 81000], ['蘭', 0], ['桐', 57000], ['ひなた', 0]]
      .map(([name, amount]) => ({ name, amount, count: amount ? 1 : 0 })),
    unknownTou: { amount: 0, count: 0 }, unknownStatus: 0, directRows: 0,
    files: 2, expected: 2, short: false, fileDays: [{ issued: '2026-12-01', added: '2026-12-03' }, { issued: '2026-12-01', added: '2026-12-03' }],
    earlyFiles: 0, badRows: 0, noTimeRows: 0
  }
};
// 11月の電話など（フォームの予約2件のうち1件は料金が空）と、経路が「メール」の予約1件。お名前は架空。毎朝の一覧の今日・明日には出ない日付
const NOV = { status: '確定', adults: 2, children: 0, breakfast: 'あり', checkinTime: '15:00', nights: 1 };
const PHONE = [
  Object.assign({ key: 'TEL-20261101-0001#R2', channel: '電話', source: 'FORM-golden-1', guest: '架空 一子', checkin: '2026-11-05', checkout: '2026-11-06', roomId: 'R2', roomName: '朝霧', amount: 24000 }, NOV),
  Object.assign({ key: 'TEL-20261102-0002#R9', channel: '電話', source: 'FORM-golden-2', guest: '架空 二郎', checkin: '2026-11-20', checkout: '2026-11-21', roomId: 'R9', roomName: 'ひなた', amount: '' }, NOV),
  Object.assign({ key: 'MAIL-0000beef#R7', channel: 'メール', source: 'golden-mail-1', guest: '架空 三恵', checkin: '2026-11-25', checkout: '2026-11-26', roomId: 'R7', roomName: '蘭', amount: 30000 }, NOV)
];

function outputs() {
  const sim = simulate();
  const { ctx } = sim;
  const e = ctx.YMain.env();
  const consumables = plain(ctx.YSheets.readConsumables());
  let salesState = {};  // 前の朝の印（GAS の側がプロパティに書く物）を次の朝に渡す
  return DAYS.map((d) => {
    const m = plain(ctx.YReports.morning({
      today: d, rows: e.ledger.rows.concat(PHONE), rooms: e.rooms, openReviews: e.reviews.rows.filter((r) => !r.done),
      yado: { stop: [], reopen: [] }, ignored: [], skipped: [], overlaps: [], aiStatus: 'OK', lastSuccess: '2026-12-12 06:00:00', consumables,
      holidays: [],  // 1日の朝は本番と同じく先月の祝日を渡す（2026年12月は国の祝日がない。12/7）
      sales: SALES, salesState, salesExpected: 2, salesNotes: []
    }));
    salesState = m.salesNext || {};
    const g = plain(ctx.YViews.buildGrid(e.ledger.rows, e.reviews.rows, e.rooms, d, 21));
    return { day: d, subject: m.subject, text: m.text, sheet: m.sheet, gridValues: g.values, gridBackgrounds: g.backgrounds };
  });
}

test('毎朝の一覧と稼働表シートの中身が、控えと1文字も変わらない', () => {
  const out = outputs();
  if (process.env.UPDATE_GOLDEN !== '1') assert.ok(fs.existsSync(GOLD), '控え（test/golden/morning_grid.json）がありません');
  if (process.env.UPDATE_GOLDEN === '1') {
    fs.mkdirSync(path.dirname(GOLD), { recursive: true });
    fs.writeFileSync(GOLD, JSON.stringify(out, null, 1));
  }
  assert.deepEqual(out, JSON.parse(fs.readFileSync(GOLD, 'utf8')));
});
