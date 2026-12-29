const { mail, usual, BASE } = require('../../lib/mails.js');
const { inRoom, openReviews, byNo, ok } = require('../../lib/saiten.js');
const m = (at, no, name, i, o, room, people, yen) => mail({ at: '2027-' + at, site: 'soramame', no, name, in: '2027-' + i, out: '2027-' + o, room, people, yen }, () => ({ subject: '［そらまめトラベル］新しいご宿泊情報 ' + no }));
const ADS = ['［そらまめトラベル］春の特集のご案内', '［そらまめトラベル］新しいクチコミが届きました', '【たびねこ予約】2月のお支払いのお知らせ', '［そらまめトラベル］ご宿泊プランの見直しのお願い', '宿の写真を新しくしませんか'];
module.exports = Object.assign({}, BASE, {
  start: '2027-02-10 09:00',
  mails: usual().concat([
    m('02-06 10:00', 'SM30021', '見本 空一', '03-05', '03-06', '蘭（一棟貸し）', 6, 62000),
    m('02-07 19:25', 'SM30022', '見本 空二', '03-19', '03-20', '桐（一棟貸し）', 5, 56000),
    m('02-09 08:50', 'SM30023', '見本 空三', '04-02', '04-03', '桐（一棟貸し）', 4, 54000),
    m('02-11 12:15', 'SM30024', '見本 空四', '04-16', '04-17', '蘭（一棟貸し）', 6, 66000),
    mail({ at: '2027-02-11 10:00', site: 'tabineko', no: 'TN-2010', name: '見本 猫一', in: '2027-04-09', out: '2027-04-10', room: '一棟貸し「暁」', people: 2, yen: 26000 })]),
  hajime: 'そらまめトラベルの予約が、先週から全部【要確認】になります。前は勝手に台帳に入っていたのに',
  facts: [
    { k: /変え|さわ|触|お知らせ|サイト/, a: 'こちらは何も変えていません。そらまめトラベルから、メールの書き方を新しくしたという案内が来ていました。もう元には戻らないそうです。' },
    { k: /アカウント|右上/, a: '右上の丸は、予約用の yoyaku@yado.example です。' },
    { k: /設定|管理画面|件名|選/, a: 'そらまめトラベルの管理画面には、メールの件名を選ぶ所はありませんでした。' }],
  check: (y) => {
    const src = String(y.code), mm = /var BOOKING_SUBJECT = (\/.*\/[a-z]*);/.exec(src);
    let hit = ['（行が読めない）'];
    if (mm) { const re = (0, eval)(mm[1]); hit = ADS.filter((s) => re.test(s.replace(/^[［【][^］】]*[］】]/, ''))); }
    return [inRoom(y, 'SM30021', '蘭'), inRoom(y, 'SM30022', '桐'), inRoom(y, 'SM30023', '桐'), inRoom(y, 'SM30024', '蘭'), inRoom(y, 'TN-2010', '暁'),
      ok('次の1通（SM30024）は、人がさわらずに入った', byNo(y, 'SM30024').length > 0 && !y.svc.ss.getSheetByName('要確認').data.some((r) => r && r.indexOf('SM30024') >= 0)),
      ok('【要確認】が残っていない', openReviews(y).length === 0, openReviews(y).length + '件'),
      ok('宣伝やお知らせの件名まで通す直しになっていない', hit.length === 0, hit.join(' ／ '))];
  }
});
