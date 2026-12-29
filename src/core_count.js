/**
 * 数のまとめ（GAS の機能を使わない部分。12/13）。
 * 処理ログの行（受信日時・件名・結果・理由）だけから、週ごと・サイトごと・理由ごとの数を出す。
 * こちらの試し（仮想試験運用/tools/run_sim.js）と実運用を、同じ分け方で比べるために作った。
 * お名前・予約番号・件名そのものは出さない。サイトと種類は件名の決まった言葉で分け、理由は「はじめの言葉」（括弧や「。」の前）だけを出す。
 */
var YCount = (function () {
  // 週は水曜から火曜まで（火曜を週の終わりにする）
  var WEEK_START = 3;
  var SITES = ['楽天トラベル', '公式サイト（R-with）', '一休', 'Yahoo!トラベル', 'じゃらん', 'Booking.com', 'Expedia', '宿研', 'そのほか'];
  var KINDS = ['予約', '変更', '取消', 'お知らせ', '件名では分からない'];
  // 処理ログの「結果」。自分のメール・古いので読まないは、届いた予約のメールではないので数えない
  var RESULTS = { '済み': 'done', '要確認': 'review', '対象外': 'other', '読み飛ばし': 'skip', 'やり直し': 'retry' };
  var RES_KEYS = ['done', 'review', 'other', 'skip', 'retry'];
  var FORM_KEY = { done: 'formDone', review: 'formReview', other: 'formOther', skip: 'formSkip', retry: 'formRetry' };
  var NOT_COUNTED = ['自分のメール', '古いので読まない'];
  var FORM_SUBJECT = /^電話・FAX・メールのフォーム/;
  var FORM_KIND = { '新規': '予約', '変更': '変更', '取消': '取消' };
  // 予約以外の種類は AI の言葉（src/core_schema.js の not_booking_type）。決まった言葉のほかは「その他」にまとめる（お名前などが入らないように）
  var OTHER_TYPES = ['口コミ', '請求', 'お知らせ', 'リマインド', 'メッセージ', 'その他'];
  // 元の予約が台帳にない変更と取消（src/core_flow.js・src/core_review.js の言葉）。ほとんどは入れる前に受けた予約
  var PRE = /の元の予約が台帳にない/;
  // 処理ログを残す日数（src/gas_main.js の毎晩の YSheets.trimLog(60, …) と同じ）。これより前に届いた行は一部だけ残っているので数えない
  var KEEP_DAYS = 60;
  var OLD = '60日より前に届いた行（処理ログに一部だけ残っている）';
  var WIDTH = 12;
  // シートの見た目（12/13 に本物のシートで押して、見出しと理由が列の幅で切れていたので足した）。
  // 見出しの行は折り返す。いちばん左の列（週・サイトの名前）だけ広くする。理由は表のいちばん右に置き、右の空いた所にはみ出させて1行で見せる
  var FIRST_WIDTH = 220; // 「フォーム（電話・FAX・メール）」が1行に入る幅（本物のシートで 170 では切れた）
  var WEEK_HEAD = ['週', 'メール', '台帳に入った', '要確認', 'うち元の予約が台帳にない', '予約以外', '読み飛ばし', '読み直し待ち',
    'フォーム', 'フォームの要確認', 'フォームの読み飛ばし'];
  var REASON_HEAD = ['結果', 'メール', 'フォーム', '理由のはじめの言葉'];
  var TITLE = /^(数のまとめ|週ごと|サイトと種類|要確認・予約以外・読み飛ばしの理由)（/;

  function str(v) { return String(v === null || v === undefined ? '' : v); }

  /** 件名を比べやすい形にする（全角半角をそろえ、転送の頭「FW:」「Fwd:」「転送:」を外す） */
  function subj(s) {
    var t = YDates.nfkc(s).trim();
    var re = /^(?:fw|fwd|転送)\s*[:：]\s*/i;
    while (re.test(t)) t = t.replace(re, '');
    return t;
  }

  /** 件名からサイト。見本の件名の決まった言葉で分ける（R-WITH は楽天トラベルの言葉も入るので先に見る） */
  function siteOf(subject) {
    var s = subj(subject);
    if (/r[\s\-]?with/i.test(s)) return '公式サイト（R-with）';
    if (/楽天トラベル/.test(s)) return '楽天トラベル';
    if (/yahoo!?\s*トラベル/i.test(s)) return 'Yahoo!トラベル';
    if (/一休/.test(s)) return '一休';
    if (/じゃらん/.test(s)) return 'じゃらん';
    if (/booking\.com/i.test(s)) return 'Booking.com';
    if (/expedia/i.test(s)) return 'Expedia';
    if (/宿研/.test(s)) return '宿研';
    return 'そのほか';
  }

  // お知らせの件名。取消や変更の言葉が入っていても予約のことではない物を、先に見る（「キャンセル料変更通知」など）
  var NOTICE = /料金変更通知|決済方法変更通知|キャンセル料変更通知|お客さまの声|口コミ|クチコミ|請求|精算|メンテナンス|リマインド|reminder/i;

  /** 件名から種類（予約・変更・取消・お知らせ・件名では分からない） */
  function kindOf(subject) {
    var s = subj(subject);
    if (NOTICE.test(s)) return 'お知らせ';
    if (/キャンセル|取消|取り消|cancel/i.test(s)) return '取消';
    if (/変更|日程短縮|modif/i.test(s)) return '変更';
    // Booking.com は、予約・変更・取消のどれも件名が「Booking.com予約通知」で同じ（見本 12/6）。本文を見ないと分からない
    if (siteOf(s) === 'Booking.com') return '件名では分からない';
    if (/予約通知|予約受付|新規予約|予約成立|予約確定|new reservation|new booking/i.test(s)) return '予約';
    if (/お知らせ/.test(s)) return 'お知らせ';
    return '件名では分からない';
  }

  /** フォームの行の種類（件名の「（新規）」など） */
  function formKindOf(subject) {
    var m = /[（(]([^）)]*)[）)]\s*$/.exec(subj(subject));
    return (m && FORM_KIND[m[1]]) || '件名では分からない';
  }

  /** 理由のはじめの言葉（括弧・「。」・「：」・「／」の前）。予約以外は決まった種類の言葉だけ。長い英数字は出さない */
  function reasonHead(reason, result) {
    var t = str(reason).replace(/\s+/g, ' ').trim();
    t = t.split(/[（(「『【。：:／]/)[0].trim();
    if (result === '対象外') return OTHER_TYPES.indexOf(t) >= 0 ? t : 'その他';
    t = t.replace(/[0-9A-Za-z\-]{5,}/g, '…');
    if (t.length > 40) t = t.slice(0, 40) + '…';
    return t || '（理由なし）';
  }

  /** その日が入る週のはじめ（水曜） */
  function weekOf(ymd) {
    var w = YDates.weekday(ymd);
    return w === null ? null : YDates.addDays(ymd, -((w - WEEK_START + 7) % 7));
  }

  function blank() {
    return { mails: 0, done: 0, review: 0, reviewPre: 0, other: 0, skip: 0, retry: 0, forms: 0, formDone: 0, formReview: 0, formOther: 0, formSkip: 0, formRetry: 0 };
  }
  function siteBlank() { return { n: 0, kinds: {}, results: {} }; }
  function addSite(s, kind, code) {
    s.n += 1;
    s.kinds[kind] = (s.kinds[kind] || 0) + 1;
    s.results[code] = (s.results[code] || 0) + 1;
  }

  /**
   * 処理ログの行を数える。rows: [{receivedAt, subject, result, reason}]
   * opts.from / opts.to: 数える日（受信日時の日付。どちらも含む）。なければ全部。from より前の行は「数に入れていない行」に数える
   * 返り値: {weeks: [{from, to, c}], total, sites: {サイト: {n, kinds, results}}, form: {n, kinds, results},
   *          reasons: [{result, head, mails, forms}], notCounted: {結果: 行数}, first, last}
   */
  function summarize(rows, opts) {
    opts = opts || {};
    var weeks = {}, total = blank(), sites = {}, form = siteBlank(), reasons = {}, notCounted = {}, first = '', last = '';
    (rows || []).forEach(function (r) {
      var res = str(r.result).trim();
      if (!res) return;
      var day = str(r.receivedAt).slice(0, 10);
      if (YDates.isYmd(day) && opts.to && day > opts.to) return;
      if (YDates.isYmd(day) && opts.from && day < opts.from) { notCounted[OLD] = (notCounted[OLD] || 0) + 1; return; }
      if (NOT_COUNTED.indexOf(res) >= 0) { notCounted[res] = (notCounted[res] || 0) + 1; return; }
      var code = RESULTS[res];
      if (!code || !YDates.isYmd(day)) {
        var why = code ? '受信日時が読めない' : '結果が「' + res.slice(0, 10) + '」';
        notCounted[why] = (notCounted[why] || 0) + 1;
        return;
      }
      if (!first || day < first) first = day;
      if (!last || day > last) last = day;
      var wk = weekOf(day);
      var w = weeks[wk] = weeks[wk] || blank();
      var isForm = FORM_SUBJECT.test(subj(r.subject));
      [w, total].forEach(function (b) {
        if (isForm) {
          b.forms += 1;
          b[FORM_KEY[code]] += 1;
        } else {
          b.mails += 1;
          b[code] += 1;
          if (code === 'review' && PRE.test(str(r.reason))) b.reviewPre += 1;
        }
      });
      if (isForm) addSite(form, formKindOf(r.subject), code);
      else {
        var site = siteOf(r.subject);
        addSite(sites[site] = sites[site] || siteBlank(), kindOf(r.subject), code);
      }
      if (code === 'review' || code === 'other' || code === 'skip') {
        var head = reasonHead(r.reason, res);
        var key = res + '|' + head;
        var x = reasons[key] = reasons[key] || { result: res, head: head, mails: 0, forms: 0 };
        if (isForm) x.forms += 1; else x.mails += 1;
      }
    });
    var order = ['要確認', '対象外', '読み飛ばし'];
    return {
      weeks: Object.keys(weeks).sort().map(function (k) { return { from: k, to: YDates.addDays(k, 6), c: weeks[k] }; }),
      total: total,
      sites: sites,
      form: form,
      reasons: Object.keys(reasons).map(function (k) { return reasons[k]; }).sort(function (a, b) {
        return order.indexOf(a.result) - order.indexOf(b.result) || (b.mails + b.forms) - (a.mails + a.forms) || (a.head < b.head ? -1 : a.head > b.head ? 1 : 0);
      }),
      notCounted: notCounted, first: first, last: last
    };
  }

  function md(ymd) {
    var p = YDates.parse(ymd);
    return p ? p.m + '/' + p.d : '';
  }

  function pad(row) {
    var r = row.slice(0, WIDTH);
    while (r.length < WIDTH) r.push('');
    return r;
  }

  var RES_JA = { done: '台帳に入った', review: '要確認', other: '予約以外', skip: '読み飛ばし', retry: '読み直し待ち' };
  var RESULT_JA = { '要確認': '要確認', '対象外': '予約以外', '読み飛ばし': '読み飛ばし' };

  /** 数えた日の終わり（作った日。作った時刻が読めなければ、最後にメールが届いた日） */
  function endOf(sum, madeAt) {
    var today = str(madeAt).slice(0, 10);
    return YDates.isYmd(today) && today > sum.last ? today : sum.last;
  }

  /** シートに書く表（どの行も WIDTH 列）。週は、数えた日の中だけを書く（はじめの週・作った日の週は、週の途中から・途中までになる） */
  function table(sum, madeAt) {
    var t = [];
    var end = sum.first ? endOf(sum, madeAt) : '';
    t.push(['数のまとめ（処理ログから数えました。お名前・予約番号・件名は出しません）']);
    t.push(['作った時刻: ' + madeAt + (sum.first ? '　数えた日: ' + md(sum.first) + '〜' + md(end) + '（処理ログは' + KEEP_DAYS + '日分あります）' : '　処理ログに、まだ数える行がありません')]);
    t.push([]);
    t.push(['週ごと（水曜から火曜まで。メールが届いた日で分けました）']);
    t.push(WEEK_HEAD);
    var line = function (label, c) { return [label, c.mails, c.done, c.review, c.reviewPre, c.other, c.skip, c.retry, c.forms, c.formReview, c.formSkip]; };
    sum.weeks.forEach(function (w) { t.push(line(md(w.from < sum.first ? sum.first : w.from) + '〜' + md(w.to > end ? end : w.to), w.c)); });
    t.push(line('合計', sum.total));
    t.push(['「うち元の予約が台帳にない」は、台帳にない予約の変更・取消です（入れる前に受けた予約など）。「フォームの読み飛ばし」は、二度押しなどです。']);
    t.push(['「読み直し待ち」は、元の予約を待っている物などです。あとで台帳か要確認に入ります。']);
    t.push([]);
    t.push(['サイトと種類（数えた日の全部。サイトと種類は件名の言葉で分けました）']);
    t.push(['サイト', '通数'].concat(KINDS, RES_KEYS.map(function (k) { return RES_JA[k]; })));
    var row = function (label, s) {
      return [label, s.n].concat(KINDS.map(function (k) { return s.kinds[k] || 0; }), RES_KEYS.map(function (k) { return s.results[k] || 0; }));
    };
    var all = siteBlank();
    SITES.forEach(function (name) {
      var s = sum.sites[name];
      if (!s) return;
      t.push(row(name, s));
      all.n += s.n;
      KINDS.forEach(function (k) { all.kinds[k] = (all.kinds[k] || 0) + (s.kinds[k] || 0); });
      RES_KEYS.forEach(function (k) { all.results[k] = (all.results[k] || 0) + (s.results[k] || 0); });
    });
    t.push(row('メールの合計', all));
    t.push(row('フォーム（電話・FAX・メール）', sum.form));
    t.push([]);
    t.push(['要確認・予約以外・読み飛ばしの理由（数えた日の全部。理由のはじめの言葉だけ）']);
    t.push(REASON_HEAD);
    sum.reasons.forEach(function (x) { t.push([RESULT_JA[x.result] || x.result, x.mails, x.forms, x.head]); });
    if (notCountedLine(sum)) t.push([], [notCountedLine(sum)]);
    return t.map(pad);
  }

  /** シートの見た目: 見出しの行（折り返して太字）と題の行（太字）の番号（1から）。表を作った table の返り値から探す */
  function layout(t) {
    var heads = [], titles = [];
    var site = ['サイト', '通数'];
    t.forEach(function (r, i) {
      if ([WEEK_HEAD, site, REASON_HEAD].some(function (h) { return r[0] === h[0] && r[1] === h[1]; })) heads.push(i + 1);
      else if (TITLE.test(str(r[0])) && r.slice(1).every(function (v) { return v === ''; })) titles.push(i + 1);
    });
    return { heads: heads, titles: titles, firstWidth: FIRST_WIDTH };
  }

  function notCountedLine(sum) {
    var nc = Object.keys(sum.notCounted);
    return nc.length ? '数に入れていない行: ' + nc.map(function (k) { return k + ' ' + sum.notCounted[k]; }).join('・') : '';
  }

  /** 終わったときの短い知らせ（メニューの小さな画面） */
  function lines(sum, madeAt) {
    var c = sum.total;
    if (!sum.first) return ['処理ログに、まだ数える行がありません。'].concat(notCountedLine(sum) ? [notCountedLine(sum)] : []);
    var parts = RES_KEYS.filter(function (k) { return k !== 'retry' || c.retry; }).map(function (k) { return RES_JA[k] + ' ' + c[k]; });
    return [
      '数えた日: ' + md(sum.first) + '〜' + md(endOf(sum, madeAt)),
      'メール ' + c.mails + '通（' + parts.join('・') + '）',
      '要確認のうち、元の予約が台帳にない（入れる前の予約など）: ' + c.reviewPre + '通',
      'フォーム ' + c.forms + '件（要確認 ' + c.formReview + '・読み飛ばし ' + c.formSkip + '）'
    ];
  }

  return {
    WIDTH: WIDTH, SITES: SITES, KINDS: KINDS, WEEK_START: WEEK_START, KEEP_DAYS: KEEP_DAYS,
    siteOf: siteOf, kindOf: kindOf, formKindOf: formKindOf, reasonHead: reasonHead, weekOf: weekOf,
    summarize: summarize, table: table, layout: layout, lines: lines
  };
})();
