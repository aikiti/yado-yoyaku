const { mail, usual, BASE } = require('../../lib/mails.js');
const { setting, ledger, openReviews, ok } = require('../../lib/saiten.js');
const list = (y, k) => String(setting(y, k) || '').split(/[、,]/).map((s) => s.trim()).filter(Boolean);
module.exports = Object.assign({}, BASE, {
  before: BASE.before.concat([['セルに書く', '設定', 'B7', 'yoyaku@yado.example、mae@yado.example'], ['セルに書く', '設定', 'B8', 'yoyaku@yado.example、mae@yado.example'], ['セルに書く', '設定', 'B20', 'yoyaku@yado.example、mae@yado.example']]),
  start: '2027-02-10 09:00',
  mails: usual().concat([mail({ at: '2027-02-11 10:30', site: 'tabineko', no: 'TN-2014', name: '見本 係一', in: '2027-04-09', out: '2027-04-10', room: '一棟貸し「暁」', people: 2, yen: 27000 })]),
  hajime: '予約の係が、前の係から新しい係に替わります。新しい係に朝のメールが届いて、電話の予約もフォームから入れられるようにしたいです。前の係はもう見ません',
  facts: [
    { k: /アドレス|メール|Google|Gmail/, a: '新しい係のアドレスは atarashii＠yado.example です。フォームを開くときも、このアカウントです。前の係のは mae@yado.example です。' },
    { k: /編集|要確認|片づけ|シートを共有|スプレッドシート/, a: '【要確認】を片づけるのも新しい係にします。スプレッドシートを「編集者」で共有して、前の係の共有は外しました。' },
    { k: /カレンダー/, a: '予約と空きの2つのカレンダーを、新しい係に「予定の表示（すべての予定の詳細）」で共有して、前の係の共有は外しました。' },
    { k: /パスワード/, a: '前の係は予約用のアカウントのパスワードを知っていたので、あとで変えます。' },
    { k: /アカウント|右上/, a: '右上の丸は、予約用の yoyaku@yado.example です。' },
    { k: /届き|届いた|試し/, a: '新しい係に「今日の予約」のメールが届きました。' }],
  check: (y) => {
    const N = ['知らせ先', '毎朝の一覧の送り先', 'フォームを使える人'];
    const last = y.box.sent.filter((m) => /^【今日の予約】/.test(m.subject)).pop();
    return N.map((k) => ok('「' + k + '」に新しい係が入り、前の係が抜けている', list(y, k).indexOf('atarashii@yado.example') >= 0 && list(y, k).indexOf('mae@yado.example') < 0, setting(y, k)))
      .concat([ok('予約用のアカウントは残っている', N.every((k) => list(y, k).indexOf('yoyaku@yado.example') >= 0), N.map((k) => setting(y, k)).join(' ／ ')),
        ok('最後の「今日の予約」のメールが新しい係に届いている', last && /atarashii@yado\.example/.test(last.to), last ? last.to : 'なし'),
        ok('試しの予約が確定のまま残っていない', !ledger(y).some((r) => r['状態'] === '確定' && /^(TEL|FAX|MAIL)-/.test(r['予約番号'])), ledger(y).filter((r) => r['状態'] === '確定' && /^(TEL|FAX|MAIL)-/.test(r['予約番号'])).map((r) => r['氏名']).join()),
        ok('自動で動く設定が4つある', y.triggers.length === 4, y.triggers.length + 'つ'), ok('【要確認】が残っていない', openReviews(y).length === 0, openReviews(y).length + '件')]);
  }
});
