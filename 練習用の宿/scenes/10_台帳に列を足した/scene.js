const { mail, usual, BASE } = require('../../lib/mails.js');
const { inRoom, ledger, openReviews, byNo, ok } = require('../../lib/saiten.js');
module.exports = Object.assign({}, BASE, {
  start: '2027-02-09 09:00',
  // 2/9 の朝に、台帳の「氏名」の左へ「清掃の係」の列を入れて、3行に名前を書いた。昼に気づいて連絡する
  after: [['列を足す', '台帳', 'E', '清掃の係'], ['セルに書く', '台帳', 'E7', '山田'], ['セルに書く', '台帳', 'E8', '佐々木'], ['セルに書く', '台帳', 'E12', '山田'], ['待つ', '1日']],
  mails: usual().concat([
    mail({ at: '2027-02-09 11:20', site: 'tabineko', no: 'TN-2015', name: '見本 列一', in: '2027-03-12', out: '2027-03-13', room: '一棟貸し「暁」', people: 2, yen: 27000 }),
    mail({ at: '2027-02-10 07:40', site: 'yukemuri', no: 'YK-5106', name: '見本 列二', in: '2027-04-02', out: '2027-04-03', room: '桐', people: 5, yen: 58000 })]),
  hajime: '「【止まっています】」で始まるメールが来ました。きのう、台帳に清掃の係を書く欄を足したからでしょうか。係は書いておきたいです',
  facts: [
    { k: /アカウント|右上/, a: '右上の丸は、予約用の yoyaku@yado.example です。' },
    { k: /列|欄|どこ|さわ|変え|足し/, a: '台帳の「氏名」の左に1列足して、1行目に「清掃の係」と書きました。係の名前は3行に入れてあります。ほかはさわっていません。' },
    { k: /閉じ|元に戻す|Ctrl/, a: 'きのうの作業なので、もう画面を閉じてしまいました。元に戻すのボタンは灰色です。' }],
  check: (y) => {
    const sh = y.svc.ss.getSheetByName('台帳'), h = (sh.data[0] || []).map((v) => String(v === undefined ? '' : v)), c = h.indexOf('清掃の係');
    const who = (no) => { const i = sh.data.findIndex((r) => r && r.some((v) => String(v) === no)); return i > 0 && c >= 0 ? String(sh.data[i][c] || '') : ''; };
    return [inRoom(y, 'TN-2015', '暁'), inRoom(y, 'YK-5106', '桐'),
      ok('「清掃の係」の列が、仕組みの列より右（AB 列から先）にある', c >= 27, c < 0 ? '列がない' : c + 1 + '列目'),
      ok('書いてあった係の名前が、同じ予約の行に残っている', c >= 0 && sh.data.filter((r, i) => i > 0 && r && /^(山田|佐々木)$/.test(String(r[c] || ''))).length === 3 && who('SM30012') === '山田' && who('TN-2003') === '佐々木' && who('SM30013') === '山田', c < 0 ? '' : sh.data.map((r, i) => (i && r && r[c] ? i + 1 + '行目=' + r[c] : '')).filter(Boolean).join()),
      ok('台帳の行が減っていない', ledger(y).length >= 20, ledger(y).length + '行'),
      ok('自動で動く設定が4つある', y.triggers.length === 4, y.triggers.length + 'つ'), ok('【要確認】が残っていない', openReviews(y).length === 0, openReviews(y).length + '件')];
  }
});
