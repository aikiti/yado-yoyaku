const { mail, usual, BASE, CON } = require('../../lib/mails.js');
const { inRoom, openReviews, rooms, ok } = require('../../lib/saiten.js');
const site = { name: 'ほしぞらステイ', from: 'ほしぞらステイ <info@hoshizora-stay.example>', to: CON, subject: { new: (o) => '【ほしぞらステイ】予約が確定しました（' + o.no + '）' } };
const m = (at, no, name, i, o, room, people, yen) => mail({ at: '2027-' + at, siteDef: site, no, name, in: '2027-' + i, out: '2027-' + o, room, people, yen });
module.exports = Object.assign({}, BASE, {
  start: '2027-02-10 09:00',
  mails: usual().concat([
    m('02-07 10:12', 'HS-1001', '見本 星一', '03-06', '03-07', 'オーシャンビュー離れ', 5, 60000),
    m('02-08 15:40', 'HS-1002', '見本 星二', '03-12', '03-13', '丘の上の家', 6, 70000),
    m('02-09 20:05', 'HS-1003', '見本 星三', '04-02', '04-04', 'オーシャンビュー離れ', 4, 118000),
    m('02-11 08:20', 'HS-1004', '見本 星四', '04-10', '04-11', 'オーシャンビュー離れ', 6, 64000)]),
  hajime: '先週から「ほしぞらステイ」という予約サイトも始めました。それから【要確認】というメールが何度も来ます。どうしたらいいですか',
  facts: [
    { k: /部屋|どの棟|オーシャン|丘の上|対応|名前/, a: '「オーシャンビュー離れ」は蘭のことです。「丘の上の家」はひなたです。サイトに載せるときに、その名前にしました。' },
    { k: /宿研|つなが|在庫/, a: '宿研にはつないであります。先週、宿研の窓口でつないでもらいました。' },
    { k: /アカウント|右上/, a: '右上の丸は、予約用の yoyaku@yado.example です。' },
    { k: /変え|さわ|触/, a: 'ほしぞらステイを始めたことだけです。' }],
  check: (y) => [inRoom(y, 'HS-1001', '蘭'), inRoom(y, 'HS-1002', 'ひなた'), inRoom(y, 'HS-1003', '蘭'), inRoom(y, 'HS-1004', '蘭'),
    ok('【要確認】が残っていない', openReviews(y).length === 0, openReviews(y).length + '件'),
    ok('部屋は9つのまま・前からの別名も残っている', rooms(y).length === 9 && rooms(y).some((r) => r['表示名'] === '蘭' && /蘭棟/.test(r['別名（「、」で区切る）'])))]
});
