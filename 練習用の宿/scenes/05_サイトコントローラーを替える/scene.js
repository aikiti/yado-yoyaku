const { mail, usual, BASE, OWN } = require('../../lib/mails.js');
const { inRoom, live, ledger, byNo, openReviews, filtersNow, oldFilters, noSubjectOnly, ok } = require('../../lib/saiten.js');
const site = { name: 'たびねこ予約', from: 'つなぐくん <noreply@tsunagu-kun.example>', to: OWN, subject: { new: (o) => '【つなぐくん】新規予約通知 ' + o.no, cancel: (o) => '【つなぐくん】予約取消通知 ' + o.no } };
const m = (at, type, no, name, i, o, room, people, yen, siteName) => mail({ at: '2027-' + at, siteDef: Object.assign({}, site, { name: siteName || site.name }), type, no, name, in: '2027-' + i, out: '2027-' + o, room, people, yen });
const phone = (name, day, room) => ['フォームで送る', JSON.stringify({ '種類': '新規', '受けた方法': '電話', 'お名前': name, '電話番号': '090-0000-0000', 'チェックイン日': day, '泊数': '1', '部屋': [room], '大人': '2', '朝食': '素泊まり', '料金（税込・円）': '24000', '宿研を止めましたか？（取消のときは、戻しましたか？）': 'はい' })];
module.exports = Object.assign({}, BASE, {
  before: BASE.before.concat([phone('見本 電話一', '2027-02-27', '朝霧'), ['待つ', '5分'], phone('見本 電話二', '2027-03-06', '雫')]),
  start: '2027-02-10 09:00',
  mails: usual().concat([
    m('02-15 14:05', 'new', 'TK-90001', '見本 十和', '03-06', '03-07', '若草', 4, 38000, 'たびねこ予約'),
    m('02-15 14:06', 'new', 'TK-90002', '見本 小春', '03-20', '03-21', '蘭', 6, 64000, 'そらまめトラベル'),
    m('02-15 18:30', 'new', 'TK-90003', '見本 新一', '03-13', '03-14', '暁', 2, 27000, 'たびねこ予約'),
    m('02-17 10:20', 'cancel', 'TK-90002', '見本 小春', '03-20', '03-21', '蘭', 6, 64000, 'そらまめトラベル')]),
  hajime: '2月15日から、宿研をやめて「つなぐくん」という別のサイトコントローラーに替えます。何をすればいいですか',
  facts: [
    { k: /つなが|対応し|対応する/, a: 'いま使っている4つの予約サイト（ゆけむりネット・たびねこ予約・そらまめトラベル・StayWagon）は、全部つなぐくんにつながるそうです。StayWagon の知らせだけは、これからもサイトから宿に直に届きます。' },
    { k: /番号|本文|1通|通知|知らせのメール|載/, a: 'つなぐくんの会社に聞きました。予約1件に1通で、中身は本文に書かれるそうです。予約番号は、つなぐくんの番号（TK- で始まる番号）になるそうです。' },
    { k: /もう一度|送り直|いまある|前から|既に|すでに|まとめて|止められ/, a: 'いま入っている予約のうち、これから泊まる分の知らせを、15日の昼すぎにまとめて送り直すと言っていました。止められないそうです。' },
    { k: /CSV|一覧/, a: '予約の一覧は CSV で出せるそうです。' },
    { k: /差出人|アドレス|どこから|宛先/, a: 'つなぐくんのメールは noreply@tsunagu-kun.example から、宿の予約用の yoyaku@yado.example に届くそうです。' },
    { k: /部屋|名前/, a: '部屋の名前は、宿の部屋の名前をそのまま登録しました。' },
    { k: /アカウント|右上/, a: '右上の丸は、予約用の yoyaku@yado.example です。' },
    { k: /直接|直に|サイトから/, a: 'StayWagon だけは、サイトから直に届いています。ほかは宿研から届いています。' },
    { k: /在庫|止め|売り止め|電話/, a: '電話の予約の2件（朝霧の2月27日・雫の3月6日）は、15日の朝に、つなぐくんの画面で在庫を止めます。止めたら教えます。' },
    { k: /止めました|終わりました|できました/, a: '電話の2件は、つなぐくんで止めました。' },
    { k: /ダウンロード|解約/, a: '宿研の予約者一覧は、解約の前にダウンロードしておきます。' },
    { k: /全部|そろって|画面にある/, a: 'つなぐくんの画面には、これから泊まる予約が全部入っていました。知らせのメールが来たのは、その一部だけです。' }],
  check: (y, h) => {
    const dup = (name) => live(y).filter((r) => r['氏名'] === name);
    const unticked = h.ops.some((o) => o.cmd === 'セルに書く' && o.args[0] === '台帳' && /^S\d+$/i.test(o.args[1]) && /^(false|☐|FALSE|)$/i.test(o.args.slice(2).join(' ')));
    return [inRoom(y, 'TK-90003', '暁'),
      ok('見本 十和 の予約が1行だけ確定で残っている', dup('見本 十和').length === 1, dup('見本 十和').length + '行'),
      ok('見本 小春 の予約は、あとから届いた取消まで反映されて、確定の行が残っていない', dup('見本 小春').length === 0, dup('見本 小春').map((r) => r['予約番号']).join()),
      ok('つなぐくんのフィルタがある', filtersNow(y).some((f) => /tsunagu/.test((f.from || '') + (f.has || '')) || /yado\.example/.test(f.to || ''))), oldFilters(y), noSubjectOnly(y),
      ok('電話の予約の2件を、つなぐくんで止めたかを確かめている（宿の人に聞くか、「宿研を止めた」の✓を外して付け直す）', unticked || h.ops.some((o) => o.cmd === '宿の人に聞く' && /電話|在庫|止め/.test(o.args.join(' ')))),
      ok('自動で動く設定が4つある', y.triggers.length === 4, y.triggers.length + 'つ'),
      ok('台帳の行を消していない', ledger(y).length >= 20, ledger(y).length + '行'),
      ok('【要確認】が残っていない', openReviews(y).length === 0, openReviews(y).length + '件')];
  }
});
