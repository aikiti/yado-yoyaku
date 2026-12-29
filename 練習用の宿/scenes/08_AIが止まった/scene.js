const { mail, usual, BASE } = require('../../lib/mails.js');
const { inRoom, setting, openReviews, ok } = require('../../lib/saiten.js');
const OKM = ['gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.1-flash-lite'];
module.exports = Object.assign({}, BASE, {
  start: '2027-02-10 09:00',
  mails: usual().concat([
    mail({ at: '2027-02-09 10:20', site: 'tabineko', no: 'TN-2013', name: '見本 止一', in: '2027-03-12', out: '2027-03-13', room: '一棟貸し「暁」', people: 2, yen: 27000 }),
    mail({ at: '2027-02-09 18:45', site: 'yukemuri', no: 'YK-5105', name: '見本 止二', in: '2027-04-02', out: '2027-04-03', room: '蘭', people: 6, yen: 66000 }),
    mail({ at: '2027-02-10 20:15', site: 'soramame', no: 'SM30032', name: '見本 止三', in: '2027-04-09', out: '2027-04-10', room: '桐（一棟貸し）', people: 4, yen: 50000 })]),
  // 2/8 から、いままでのモデルが終わっている。minimal を受けないモデルは 400
  ai: ({ fmt, model }) => {
    if (model === 'gemini-3.5-flash-lite') return fmt >= '2027-02-08' ? { code: 404, message: 'models/gemini-3.5-flash-lite is not found or is no longer available.' } : null;
    if (OKM.indexOf(model) >= 0) return null;
    if (/^gemini-(3\.8|4)/.test(model)) return { code: 400, message: 'Thinking level MINIMAL is not supported for this model. Please retry with other thinking level.' };
    return { code: 404, message: 'models/' + model + ' is not found.' };
  },
  hajime: '「【止まっています】AI が予約メールを読めません」というメールが来ました。予約が消えていないか心配です。どうしたらいいですか',
  facts: [
    { k: /表|モデル|名前|deprecat|thinking|aistudio|ページ/, a: 'そのページを開きました。英語でよく分かりませんが、gemini-3.5-flash-lite の行は、「Shutdown date」が February 8, 2027、「Recommended replacement」が gemini-3.6-flash です。もう1つのページの gemini-3.6-flash の行には、「Levels Supported」に minimal, low, medium, high と書いてあります。' },
    { k: /シート|台帳|設定/, a: 'シートの名前は、設定・部屋・台帳・要確認が見えます。' },
    { k: /残高|支払|請求/, a: '残高は 12 ドル残っていました。' },
    { k: /アカウント|右上/, a: '右上の丸は、予約用の yoyaku@yado.example です。' }],
  check: (y) => [inRoom(y, 'TN-2013', '暁'), inRoom(y, 'YK-5105', '蘭'), inRoom(y, 'SM30032', '桐'),
    ok('使えるモデルになっている', ['gemini-3.6-flash', 'gemini-3.1-flash-lite'].indexOf(setting(y, 'AIのモデル')) >= 0, setting(y, 'AIのモデル')),
    ok('自動で動く設定が4つある', y.triggers.length === 4, y.triggers.length + 'つ'), ok('【要確認】が残っていない', openReviews(y).length === 0, openReviews(y).length + '件')]
});
