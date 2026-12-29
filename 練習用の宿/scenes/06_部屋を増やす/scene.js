const { mail, usual, BASE } = require('../../lib/mails.js');
const { inRoom, rooms, openReviews, ok } = require('../../lib/saiten.js');
module.exports = Object.assign({}, BASE, {
  start: '2027-02-10 09:00',
  mails: usual().concat([
    mail({ at: '2027-02-12 10:30', site: 'tabineko', no: 'TN-2012', name: '見本 楓一', in: '2027-03-12', out: '2027-03-13', room: '一棟貸し「楓」', people: 3, yen: 34000 }),
    mail({ at: '2027-02-12 15:10', site: 'soramame', no: 'SM30031', name: '見本 楓二', in: '2027-03-27', out: '2027-03-28', room: '楓（一棟貸し）', people: 4, yen: 42000 })]),
  hajime: '3月から「楓」という新しい棟を始めます。定員は4人です。どこに何を書けばいいですか',
  facts: [
    { k: /いつ|売り|始め|泊ま|日/, a: '泊まれるのは3月1日からです。予約サイトで売り始めるのは、あさって（12日）からの予定です。' },
    { k: /サイト|呼び|名前|別名/, a: '予約サイトでは「一棟貸し「楓」」や「楓（一棟貸し）」という名前で出す予定です。英語のサイトでは Kaede Villa です。' },
    { k: /色/, a: '色は何でもいいです。おまかせします。' },
    { k: /アカウント|右上/, a: '右上の丸は、予約用の yoyaku@yado.example です。' },
    { k: /宿研|売り止め|登録/, a: '宿研には、12日の朝に楓を登録します。2月いっぱいは売り止めにしておきます。' }],
  check: (y) => {
    const R = rooms(y), k = R.filter((r) => r['表示名'] === '楓'), ids = R.map((r) => r['部屋番号']);
    const form = y.formApp.forms[y.formApp.forms.length - 1].items.find((i) => i.title === '部屋');
    return [ok('楓の行が1つある', k.length === 1), ok('番号が新しくて重なっていない', k.length === 1 && !/^R[1-9]$/.test(k[0]['部屋番号']) && new Set(ids).size === ids.length, ids.join()),
      ok('定員が4', k.length === 1 && k[0]['定員'] === '4'), ok('前からの9部屋の番号と名前がそのまま', ['暁', '朝霧', '若草', '雫', 'しおⅠ', 'しおⅡ', '蘭', '桐', 'ひなた'].every((n, i) => R.some((r) => r['部屋番号'] === 'R' + (i + 1) && r['表示名'] === n))),
      ok('フォームの部屋の選択肢に楓が出ている', !!form && (form.choices || []).some((c) => /楓/.test(c))), inRoom(y, 'TN-2012', '楓'), inRoom(y, 'SM30031', '楓'),
      ok('【要確認】が残っていない', openReviews(y).length === 0, openReviews(y).length + '件')];
  }
});
