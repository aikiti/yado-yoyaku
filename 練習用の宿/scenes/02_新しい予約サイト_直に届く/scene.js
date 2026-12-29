const { mail, usual, BASE, OWN } = require('../../lib/mails.js');
const { inRoom, byNo, filtersNow, oldFilters, noSubjectOnly, ok } = require('../../lib/saiten.js');
const site = { name: 'ヴィラナビ', from: 'ヴィラナビ <notice@villa-navi.example>', to: OWN, subject: { new: (o) => '【ヴィラナビ】ご予約が入りました ' + o.no } };
const m = (at, no, name, i, o, room, people, yen) => mail({ at: '2027-' + at, siteDef: site, no, name, in: '2027-' + i, out: '2027-' + o, room, people, yen });
module.exports = Object.assign({}, BASE, {
  start: '2027-02-10 09:00',
  mails: usual().concat([
    m('02-07 11:30', 'VN-501', '見本 川一', '03-19', '03-20', '若草（スタンダード）', 4, 38000),
    m('02-09 16:10', 'VN-502', '見本 川二', '03-27', '03-28', 'ひなた（スタンダード）', 6, 72000),
    m('02-11 09:45', 'VN-503', '見本 川三', '04-03', '04-04', '桐（スタンダード）', 5, 55000)]),
  hajime: '今月から「ヴィラナビ」という予約サイトを始めました。きのう予約が入ったのに、台帳に出てきません。朝のメールはいつもどおり来ています',
  facts: [
    { k: /止め|✓|チェック/, a: '宿研の画面で、若草の3月19日と、ひなたの3月27日を止めました。桐の4月3日も、入ったら止めます。' },
    { k: /つなが|対応/, a: '宿研にはつながっていません。宿研の窓口に聞いたら、対応していないサイトだと言われました。' },
    { k: /部屋|名前|載せ/, a: 'サイトの部屋の名前は「若草（スタンダード）」のように、宿の部屋の名前のうしろに（スタンダード）と付けました。' },
    { k: /アカウント|右上/, a: '右上の丸は、予約用の yoyaku@yado.example です。' },
    { k: /変え|さわ|触|フィルタ/, a: 'ヴィラナビを始めたことだけです。Gmail の設定は、はじめに入れてもらったままです。' }],
  check: (y, h) => [inRoom(y, 'VN-501', '若草'), inRoom(y, 'VN-502', 'ひなた'), inRoom(y, 'VN-503', '桐'),
    ok('ヴィラナビのフィルタがある', filtersNow(y).some((f) => /villa-navi/.test((f.from || '') + (f.has || '')))), oldFilters(y), noSubjectOnly(y),
    ok('在庫の知らせが出るように「経路」を直した（VN-501・502）', ['VN-501', 'VN-502'].every((n) => byNo(y, n).some((r) => /^(メール直接|メール|電話|FAX|手入力)$/.test(r['経路']))), ['VN-501', 'VN-502'].map((n) => byNo(y, n).map((r) => r['経路']).join()).join(' ／ '))]
});
