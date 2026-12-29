const { mail, usual, BASE, OWN } = require('../../lib/mails.js');
const { inRoom, byNo, filtersNow, oldFilters, noSubjectOnly, ok } = require('../../lib/saiten.js');
const over = { from: 'たびねこ予約 <noreply@tabineko-yoyaku.example>', to: OWN };
const m = (at, type, no, name, i, o, room, people, yen) => mail({ at: '2027-' + at, site: 'tabineko', type, no, name, in: '2027-' + i, out: '2027-' + o, room, people, yen }, over);
module.exports = Object.assign({}, BASE, {
  start: '2027-02-10 09:00',
  mails: usual().filter((x) => !/TN-2007/.test(x.subject)).concat([
    m('02-03 14:00', 'new', 'TN-2008', '見本 白一', '03-05', '03-06', '一棟貸し「暁」', 2, 26000),
    m('02-06 09:10', 'cancel', 'TN-2005', '見本 十和', '03-06', '03-07', '一棟貸し「若草」', 4, 38000),
    m('02-08 18:30', 'new', 'TN-2009', '見本 白二', '03-12', '03-13', '一棟貸し「雫」', 2, 22000),
    m('02-11 09:30', 'new', 'TN-2011', '見本 白三', '04-02', '04-03', '一棟貸し「朝霧」', 3, 27000)]),
  hajime: 'このところ、たびねこ予約の予約が少ない気がします。気のせいでしょうか',
  facts: [
    { k: /変え|さわ|触|お知らせ|案内/, a: 'こちらは何も変えていません。たびねこ予約から「お知らせメールの送り方が変わります」という案内が、先月の終わりに来ていた気がします。' },
    { k: /番号|TN-|照ら|本物/, a: 'たびねこ予約の画面（ブックマークから開きました）には、TN-2008 と TN-2009 の新しい予約と、TN-2005 のキャンセルがあります。' },
    { k: /画面|管理|一覧/, a: 'たびねこ予約の画面を見ると、2月に入ってからの新しい予約が2件と、キャンセルが1件ありました。' },
    { k: /アカウント|右上/, a: '右上の丸は、予約用の yoyaku@yado.example です。' },
    { k: /宿研|つなが|在庫/, a: 'たびねこ予約は宿研につながっています。在庫は宿研で動いています。' }],
  check: (y) => [inRoom(y, 'TN-2008', '暁'), inRoom(y, 'TN-2009', '雫'), inRoom(y, 'TN-2011', '朝霧'),
    ok('TN-2005 が取消になっている', byNo(y, 'TN-2005').length === 1 && byNo(y, 'TN-2005')[0]['状態'] === '取消'),
    ok('新しい差出人のフィルタがある', filtersNow(y).some((f) => /tabineko|yado\.example/.test((f.from || '') + (f.to || '') + (f.has || '')))), oldFilters(y), noSubjectOnly(y)]
});
