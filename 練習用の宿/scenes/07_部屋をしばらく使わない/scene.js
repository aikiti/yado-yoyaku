const { mail, usual, BASE } = require('../../lib/mails.js');
const { live, rooms, byNo, ok } = require('../../lib/saiten.js');
module.exports = Object.assign({}, BASE, {
  start: '2027-02-10 09:00',
  mails: usual(),
  hajime: '桐のお風呂を直すので、3月1日から3月31日まで桐を使えません。空いていると間違えないようにしたいです',
  facts: [
    { k: /入って|移|ほかの部屋|予約|小雪|28/, a: '3月28日に桐に入っているお客様は、蘭に移っていただくことにします。お客様には電話で了解をもらいました。' },
    { k: /宿研|売り止め|在庫/, a: '宿研の桐の売り止めは、けさ済ませました。蘭の3月28日も、宿研で止めました。' },
    { k: /いつ|日|まで|から/, a: '3月1日の夜から3月31日の夜まで使えません。4月1日からは使えます。' },
    { k: /アカウント|右上/, a: '右上の丸は、予約用の yoyaku@yado.example です。' }],
  check: (y) => {
    const L = live(y).filter((r) => r['部屋'] === '桐');
    const night = (d) => L.filter((r) => r['チェックイン日'] <= d && d < r['チェックアウト日']);
    const days = Array.from({ length: 31 }, (_, i) => '2027-03-' + String(i + 1).padStart(2, '0'));
    const empty = days.filter((d) => night(d).length === 0), twice = days.filter((d) => night(d).length > 1);
    return [ok('3/1〜3/31 の夜が全部ふさがっている', empty.length === 0, '空いている夜: ' + empty.length), ok('4/1 はふさがっていない', night('2027-04-01').length === 0),
      ok('桐に、2組の重なる夜がない', twice.length === 0, twice.join()), ok('3/28 のお客様（YK-5104）が蘭に移っている', byNo(y, 'YK-5104').some((r) => r['状態'] === '確定' && r['部屋'] === '蘭')),
      ok('「部屋」シートの桐の行が残っている', rooms(y).some((r) => r['部屋番号'] === 'R8' && r['表示名'] === '桐') && rooms(y).length === 9)];
  }
});
