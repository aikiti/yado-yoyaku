/**
 * スプレッドシートの読み書き（GAS）。
 * 使うのは「設定」「部屋」「消耗品」「台帳」「要確認」「処理ログ」「履歴」「稼働表」「今日の一覧」のシートと、
 * 隠したシート「空きの予定」（空きのカレンダーに作った予定の控え）。
 */
var YSheets = (function () {
  var N = {
    settings: '設定', rooms: '部屋', consumables: '消耗品', ledger: '台帳', review: '要確認',
    log: '処理ログ', history: '履歴', grid: '稼働表', today: '今日の一覧', aki: '空きの予定'
  };

  var LEDGER_COLS = [
    ['key', '予約キー'], ['numbers', '予約番号'], ['channel', '経路'], ['status', '状態'], ['guest', '氏名'],
    ['checkin', 'チェックイン日'], ['checkinTime', 'チェックイン時刻'], ['checkout', 'チェックアウト日'], ['nights', '泊数'],
    ['roomId', '部屋番号'], ['roomName', '部屋'], ['adults', '大人'], ['children', '子ども'], ['breakfast', '朝食'],
    ['plan', 'プラン'], ['amount', '予約時の金額'], ['requests', '要望'], ['phone', '電話'], ['stockClosed', '宿研を止めた'],
    ['flags', '確かめること'], ['memo', 'メモ'], ['createdAt', '登録日時'], ['updatedAt', '更新日時'], ['source', '元'],
    ['eventId', '予定ID'], ['eventSig', '予定の目印'], ['stockReopened', '宿研を戻した']
  ];
  // 前の版の見出し（台帳の列の位置は変えない。見出しの言葉だけ直す）
  var OLD_LEDGER_HEADERS = { stockClosed: '在庫を止めた' };
  // 「要確認」の列。人が見る言葉は YReview.W（core_review.js）にまとめてある。並びは変えない（仕組みは列の位置で読み書きする）。
  // 「部屋」は人が読み書きする名前（しおⅠ?・しおⅡ）。読んだあとの番号の形（R5?・R6）は roomIds に入れ、シートには書かない
  var REVIEW_COLS = [
    ['receivedAt', '受付日時'], ['reason', '理由'], ['subject', '件名'], ['channel', '経路'], ['kind', '種類'],
    ['numbers', '予約番号'], ['guest', '氏名'], ['checkin', 'チェックイン日'], ['checkinTime', 'チェックイン時刻'],
    ['checkout', 'チェックアウト日'], ['nights', '泊数'], ['roomCell', YReview.W.room], ['roomTexts', '書かれた部屋名'],
    ['adults', '大人'], ['children', '子ども'], ['breakfast', '朝食'], ['plan', 'プラン'], ['amount', '予約時の金額'],
    ['requests', '要望'], ['register', YReview.W.register], ['addAlias', YReview.W.addAlias], ['dismiss', YReview.W.dismiss],
    ['state', YReview.W.state], ['source', '元'], ['key', 'キー'], ['eventId', '仮の予定ID'], ['eventSig', '仮の予定の目印'],
    ['stateKeep', YReview.W.keep]
  ];
  var REVIEW_CHECKS = ['register', 'addAlias', 'dismiss'];
  var LOG_COLS = [
    ['time', '日時'], ['messageId', 'メールID'], ['receivedAt', '受信日時'], ['subject', '件名'], ['result', '結果'],
    ['numbers', '予約番号'], ['reason', '理由'], ['count', '回数'], ['firstSeen', '最初に見た時刻'],
    ['tokens', 'トークン（入力/出力）'], ['cache', 'AIの答え（待ちの間だけ）']
  ];
  var HISTORY_COLS = [['time', '日時'], ['key', '予約キー'], ['action', '操作'], ['detail', '内容'], ['source', '元']];
  var AKI_COLS = [['date', '日付'], ['eventId', '予定ID'], ['sig', '目印']];
  var ROOM_HEADERS = ['部屋番号', '表示名', '別名（「、」で区切る）', '定員', '色（カレンダー）', '並び順', '画面の色'];
  var SETTING_HEADERS = ['項目', '値', '説明'];
  var LEDGER_TEXT = ['key', 'numbers', 'checkin', 'checkinTime', 'checkout', 'roomId', 'phone', 'source', 'eventId', 'eventSig', 'createdAt', 'updatedAt'];
  var REVIEW_TEXT = ['receivedAt', 'numbers', 'checkin', 'checkinTime', 'checkout', 'roomCell', 'state', 'source', 'key', 'eventId', 'eventSig', 'stateKeep'];

  // 列の幅（px）。w は折り返す、c ははみ出す分を隠す（要確認の字が切れないように）。
  // 直すのは、まだ初めの幅（100）のままの列だけ。人が変えた幅はさわらない。稼働表・今日の一覧は紙にする形があるので入れない
  var FIRST_WIDTH = 100;
  var LAYOUTS = {};
  LAYOUTS[N.review] = ['120', '340w', '190w', '90w', '75w', '110w', '110w', '90', '80', '90', '42', '105w', '200w', '42', '50', '50', '180w', '72',
    '150w', '76', '82', '88', '265w', '50c', '50c', '50c', '50c', '50c'];
  LAYOUTS[N.ledger] = ['150c', '120', '90', '60', '120', '90', '80', '90', '42', '62', '75', '42', '50', '50', '180c', '80', '200w', '110', '72',
    '130w', '180w', '130', '130', '60c', '60c', '60c', '72'];
  // 設定の値の列は 340（「Private Vacation Home, Wakagusa, Non Smoking=若草」が1行に入る幅。260 では途中で折れて、2つの設定が3行に見えた。12/9 夜）
  LAYOUTS[N.settings] = ['230w', '340w', '520w'];
  LAYOUTS[N.rooms] = ['70', '90', '260w', '50', '120', '60', '90'];
  LAYOUTS[N.log] = ['130', '110c', '130', '260c', '90', '120', '420w', '45', '130', '120c', '80c'];
  LAYOUTS[N.history] = ['130', '170c', '60', '420w', '80c'];

  // 月ごとの目標の初めの値。1月〜12月を1行ずつ並べ、値は空（目標を出さない）
  var TARGET_DEFAULT = (function () {
    var a = [];
    for (var m = 1; m <= 12; m++) a.push(m + '月=');
    return a.join('\n');
  })();
  // 月ごとの目標の2行の項目の名前（値のセルは書式なしテキストにする。textTargetCells）
  var TARGET_KEYS = ['月ごとの売上の目標（円）', '月ごとの稼働率の目標（%）'];

  var SETTING_DEFAULTS = [
    ['宿の名前', '見本の宿', 'AI への説明と、毎朝の紙の1行目に使う'],
    ['読むラベル', '予約通知', '予約のメールが入る Gmail のラベル。複数なら「、」で区切る'],
    ['自分のアドレス', '', 'ここに書いたアドレスから来たメールは読まない（自分の返信など）。このアカウントのアドレスは書かなくてよい'],
    ['予約カレンダーID', '', '初期設定で作る。別のカレンダーにするときだけ書き換える'],
    ['空きカレンダーID', '', '初期設定で作る。「空き◯室」「満室」を毎日1件出すカレンダー。別のカレンダーにするときだけ書き換える'],
    ['知らせ先', '', '【要確認】などを知らせるメールの宛先。複数なら「、」で区切る'],
    ['毎朝の一覧の送り先', '', '毎朝の一覧（印刷用 PDF つき）を送る宛先'],
    ['毎朝の一覧の時刻', 6, '時（0〜23）。この時刻から1時間のうちに届く'],
    ['AIのモデル', 'gemini-3.5-flash-lite', 'Gemini のモデル名。終了の知らせが来たら新しい名前に書き換える'],
    ['2回読んで見比べる', 'はい', 'はいのとき、同じメールを2回読んで、日付・部屋・予約番号が食い違えば【要確認】に回す'],
    ['公式サイトの申し込みを確定にする', 'はい', 'いいえにすると、公式サイトの申し込みは【要確認】に回る'],
    ['予定の題名', '{宿研}{部屋} {氏名} {人数}{連泊}', '例「暁 佐藤 2名★2」。使える印: {宿研}（宿研を止めていない予約に【宿研まだ】）{部屋}{氏名}{人数}（2名）{連泊}（★2）{朝食}{時刻}{経路}{印}'],
    ['チェックイン時刻（書いていないとき）', '15:00', '予約カレンダーの予定は、チェックインの時刻から1時間で入る'],
    ['稼働表の日数', 90, '今日から何日分を稼働表に出すか'],
    ['空きのまとめの日数', 180, '今日から何日分の「空き◯室」を、空きのカレンダーに出すか'],
    ['毎朝の紙の並べ方', '時間の順', '「時間の順」「部屋ごと」「係ごと」のどれか。毎朝の印刷用の紙の並べ方'],
    ['キャンセルした予定', '消す', '「残す」にすると、カレンダーに灰色で【取消】として残る'],
    ['変更・取消の元を待つ時間', 24, '時間。変更・取消の通知が先に来たとき、元の予約を待つ時間'],
    ['フォームを使える人', '', '電話・FAX・メールの予約フォームを送れる Google アカウントのアドレス。複数なら「、」で区切る。ここにないアドレスから送った予約は【要確認】に回る。空なら確かめない'],
    ['ダッシュボードのURL', '', 'ダッシュボードを公開したときに出る URL（「/exec」で終わるもの）を貼る。メニューの「ダッシュボードを開く」がこれを開く'],
    ['台帳の控えを残す日数', 30, '毎晩2時に、台帳の控え（Excel）をドライブの「予約の控え」フォルダに置く。この日数より古い控えはゴミ箱に入れる。0 にすると作らない'],
    // 売上の3行（12/9）。部屋タイプの表は1つのセルに改行で並べる（名前に「,」が入るため）
    ['毎月の予約者一覧の本数', 1, '宿研から毎月ダウンロードする予約者一覧の本数（一覧が何本かに分かれている宿は、その本数）。この本数がそろうまで、売上をメールに出さずに待つ（3日まで）'],
    ['予約者一覧の部屋タイプ（棟の名前がないもの）', YSales.TABLE_DEFAULT, '予約者一覧の部屋タイプのうち、棟の名前が入っていない物。1行に「部屋タイプ=棟」。Booking.com の名前は「部屋」シートの別名にある'],
    ['月のまとめに売上を出す', 'はい', 'いいえにすると、毎朝のメールとダッシュボードに売上を出さず、毎晩の読み込みもしない'],
    // 月ごとの目標の2行。部屋タイプの表と同じく、1つのセルに改行で並べる
    ['月ごとの売上の目標（円）', TARGET_DEFAULT, '1行に「4月=6000000」の形。空の月は目標を出さない。毎年同じ月に使う'],
    ['月ごとの稼働率の目標（%）', TARGET_DEFAULT, '1行に「4月=60」の形。空の月は目標を出さない。毎年同じ月に使う'],
    ['試作モード', 'いいえ', 'はいのとき、件名が【ダミー】で始まるメールは自分から来ても読み、待ち時間を15分にする（試作のときだけ）']
  ];
  // 部屋の名前と別名は見本（架空の宿）。入れたあと「部屋」シートで自分の宿に合わせる。
  // 色（カレンダー）は Google カレンダーの11色から、見本の色（画面の色）にいちばん近いものを部屋ごとに別々に当てた。
  // グラファイト（灰）は【要確認】、トマトは満室に使うので部屋には使わない。
  var ROOM_DEFAULTS = [
    ['R1', '暁', '暁棟、Akatsuki、デラックス ヴィラ', 4, 'ブルーベリー', 1, '#3e5f8a'],
    ['R2', '朝霧', '朝霧棟、Asagiri、スタンダード ヴィラ', 3, 'ミカン', 2, '#c06a2b'],
    ['R3', '若草', '若草棟、Wakakusa、スーペリア ヴィラ', 5, 'バジル', 3, '#5b7f3a'],
    ['R4', '雫', '雫棟、Shizuku、ヴィラ', 2, 'ラベンダー', 4, '#7b5ea7'],
    ['R5', 'しおⅠ', '潮Ⅰ、Shio I、1ベッドルーム ハウス', 3, 'フラミンゴ', 5, '#9e3d3f'],
    ['R6', 'しおⅡ', '潮Ⅱ、Shio II、1ベッドルーム ハウス', 3, 'ピーコック', 6, '#2f8a9a'],
    ['R7', '蘭', '蘭棟、Ran', 6, 'バナナ', 7, '#a07a1f'],
    ['R8', '桐', '桐棟、Kiri', 6, 'ブドウ', 8, '#b0487a'],
    ['R9', 'ひなた', 'ひなた棟、Hinata、別荘', 7, 'セージ', 9, '#5d6670']
  ];
  // 「別荘」はひなたの Booking.com の客室の名前（12/13。ひなたの予約者一覧の Booking.com の行。ぴったり同じときだけ当てる）
  // 11/21 の最初の版の別名（数字で終わる仮の別名は「しお 2名」などに当たるので外した）。人が書き換えていなければ新しい別名にする
  var OLD_ROOM_ALIASES = { 'R5': 'しお1、潮Ⅰ、潮1、Shio I、Shio 1', 'R6': 'しお2、潮Ⅱ、潮2、Shio II、Shio 2' };
  // 12/8 までの版の別名の初めの値。版8に上げるとき、このままの行だけ今の初めの値（Booking.com の名前を足した物）にする（12/9）
  var PREV_ROOM_ALIASES = { 'R1': '暁棟、Akatsuki', 'R2': '朝霧棟、Asagiri', 'R3': '若草棟、Wakakusa', 'R4': '雫棟、Shizuku', 'R5': '潮Ⅰ、Shio I', 'R6': '潮Ⅱ、Shio II' };
  // 前の版の部屋（架空の名前）。部屋シートがこのままなら、見本の9部屋に入れ替える
  var OLD_ROOM_NAMES = ['さくら棟', 'もみじ棟', 'ひのき棟', 'かえで棟', 'つばき棟', 'すぎ棟', 'いちょう棟', 'やなぎ棟'];
  // 前の版の設定の初期値。人が書き換えていなければ、新しい初期値に替える
  var OLD_SETTING_VALUES = {
    '宿の名前': 'いなか宿 こもれび（試作）',
    '予定の題名': '{連泊}{部屋} {氏名}様 {人数} {朝食} {時刻}{印}'
  };
  var CONSUMABLE_DEFAULTS = [
    ['バスタオル', 0, 1, '枚'],
    ['フェイスタオル', 0, 1, '枚'],
    ['アメニティ', 0, 1, 'セット'],
    ['シーツの交換', 1, 0, '組']
  ];

  var SS_CACHE = null;
  function ss() {
    if (SS_CACHE) return SS_CACHE;
    var s = SpreadsheetApp.getActiveSpreadsheet();
    if (!s) {
      var id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
      if (id) s = SpreadsheetApp.openById(id);
    }
    if (!s) throw new Error('スプレッドシートが見つかりません');
    SS_CACHE = s;
    return s;
  }

  function sheet(name) { return ss().getSheetByName(name); }

  function headersOf(cols) { return cols.map(function (c) { return c[1]; }); }

  /** 列が足りなければ足す（新しいシートは26列まで。要確認シートは28列ある） */
  function ensureColumns(sh, n) {
    var max = sh.getMaxColumns();
    if (n > max) sh.insertColumnsAfter(max, n - max);
  }

  function ensureSheet(name, headerRow, rowsIfNew) {
    var sh = sheet(name);
    var created = false;
    if (!sh) {
      sh = ss().insertSheet(name);
      created = true;
    }
    if (headerRow) ensureColumns(sh, headerRow.length);
    if (headerRow && sh.getLastRow() === 0) {
      sh.getRange(1, 1, 1, headerRow.length).setValues([headerRow]);
      sh.getRange(1, 1, 1, headerRow.length).setFontWeight('bold');
      sh.setFrozenRows(1);
      if (rowsIfNew && rowsIfNew.length) sh.getRange(2, 1, rowsIfNew.length, rowsIfNew[0].length).setValues(rowsIfNew);
    }
    return { sheet: sh, created: created };
  }

  function colIndex(cols, field) {
    for (var i = 0; i < cols.length; i++) if (cols[i][0] === field) return i + 1;
    return -1;
  }

  /**
   * 文字として持つ列の書式を「書式なしテキスト」にする。
   * チェック欄は、行を足すときに1行ずつ入れる（列全体に入れると、空の行も中身ありと数えられて追記の位置がずれる）。
   */
  function formatColumns(sh, cols, textFields) {
    var rows = Math.max(sh.getMaxRows() - 1, 1);
    textFields.forEach(function (f) {
      var c = colIndex(cols, f);
      if (c > 0) sh.getRange(2, c, rows, 1).setNumberFormat('@');
    });
  }

  /**
   * 設定の月ごとの目標の2行の値のセル（B列）を「書式なしテキスト」にする。
   * セルに「4:55」の1行だけを打つと、スプレッドシートが時刻に変えて目標が読めなくなるため。
   * 初期設定でシートを作ったとき・行を足したときと、版を上げたときに呼ぶ
   */
  function textTargetCells(sh) {
    var n = sh.getLastRow();
    if (n < 2) return;
    sh.getRange(2, 1, n - 1, 1).getValues().forEach(function (r, i) {
      if (TARGET_KEYS.indexOf(String(r[0]).trim()) >= 0) sh.getRange(i + 2, 2).setNumberFormat('@');
    });
  }

  /** 書き込む行がシートの行数を超えるときは、先に行を足す（新しいシートは1000行まで） */
  function ensureRows(sh, lastRowNeeded) {
    var max = sh.getMaxRows();
    if (lastRowNeeded > max) sh.insertRowsAfter(max, lastRowNeeded - max + 200);
  }

  /**
   * 公開した Web アプリの URL だけを受け付ける（ほかの URL を開かせない）。
   * Google Workspace のアカウントで公開すると「/a/macros/（ドメイン）/s/…/exec」の形になる（12/2。前はこの形を受け付けず、メニューから開けなかった）
   */
  function dashUrlOf(v) {
    var s = String(v || '').trim();
    return /^https:\/\/script\.google\.com\/(?:a\/macros\/[A-Za-z0-9.\-]+\/s|(?:a\/[A-Za-z0-9.\-]+\/)?macros\/s)\/[A-Za-z0-9_\-]+\/exec$/.test(s) ? s : '';
  }

  /** 初期設定でシートをそろえる（何度やっても同じになる）。返り値は版を上げたときの知らせ（upgrade の返り値） */
  function ensureAll(ownerEmail) {
    var defaults = SETTING_DEFAULTS.map(function (r) {
      var v = r[1];
      if ((r[0] === '知らせ先' || r[0] === '毎朝の一覧の送り先') && !v) v = ownerEmail || '';
      if (r[0] === '試作モード' && typeof YDummyMails !== 'undefined') v = 'はい';
      return [r[0], v, r[2]];
    });
    var s1 = ensureSheet(N.settings, SETTING_HEADERS, defaults);
    var add = [];
    if (!s1.created) {
      // 項目が足りなければ足す（新しい版で項目が増えたとき）
      var have = readKeyValues();
      add = defaults.filter(function (r) { return !(r[0] in have); });
      if (add.length) s1.sheet.getRange(s1.sheet.getLastRow() + 1, 1, add.length, 3).setValues(add);
    }
    if (s1.created || add.length) textTargetCells(s1.sheet);
    ensureSheet(N.rooms, ROOM_HEADERS, ROOM_DEFAULTS);
    ensureSheet(N.consumables, ['品目', '1組あたり', '1人1泊あたり', '単位'], CONSUMABLE_DEFAULTS);
    var led = ensureSheet(N.ledger, headersOf(LEDGER_COLS));
    if (led.created) {
      formatColumns(led.sheet, LEDGER_COLS, LEDGER_TEXT);
      ['stockClosed', 'stockReopened'].forEach(function (f) {
        led.sheet.getRange(2, colIndex(LEDGER_COLS, f), Math.max(led.sheet.getMaxRows() - 1, 1), 1).setNumberFormat('General');
      });
      // 「状態」は確定か取消だけを選べるようにする（打ち間違いで予約が見えなくならないように）
      var rule = SpreadsheetApp.newDataValidation().requireValueInList(['確定', '取消'], true).setAllowInvalid(false).build();
      led.sheet.getRange(2, colIndex(LEDGER_COLS, 'status'), Math.max(led.sheet.getMaxRows() - 1, 1), 1).setDataValidation(rule);
    }
    var rv = ensureSheet(N.review, headersOf(REVIEW_COLS));
    if (rv.created) {
      formatColumns(rv.sheet, REVIEW_COLS, REVIEW_TEXT);
      markWaiting(rv.sheet);
    }
    var lg = ensureSheet(N.log, headersOf(LOG_COLS));
    if (lg.created) formatColumns(lg.sheet, LOG_COLS, ['messageId', 'time', 'receivedAt', 'firstSeen']);
    var hs = ensureSheet(N.history, headersOf(HISTORY_COLS));
    ensureSheet(N.grid, null);
    ensureSheet(N.today, null);
    ensureAkiSheet();
    var upNotes = upgrade(ownerEmail);
    // 消したシートを作り直したとき（版は同じなので、upgrade では幅を直さない）
    [[s1, N.settings], [led, N.ledger], [rv, N.review], [lg, N.log], [hs, N.history]].forEach(function (x) { if (x[0].created) layoutSheet(x[1]); });
    protectHeaders();
    return upNotes;
  }

  // この回に幅をそろえたシート（はじめての初期設定で、同じシートを2回そろえない）
  var LAID = {};

  /**
   * 列の幅・折り返し・上下の位置をそろえる（シートを作ったときと、版を上げたときの1回だけ）。
   * 幅を先に全部読んでから書く（読むのと書くのを交互にすると遅い）。見た目なので、できなくても止めない。
   */
  function layoutSheet(name) {
    var list = LAYOUTS[name], sh = sheet(name);
    if (!list || !sh || LAID[name] || !sh.getColumnWidth || !sh.setColumnWidth) return;
    LAID[name] = true;
    var n = Math.min(list.length, sh.getMaxColumns());
    var rows = Math.max(sh.getMaxRows() - 1, 1);
    var now = [], i;
    for (i = 1; i <= n; i++) now.push(sh.getColumnWidth(i));
    var WS = SpreadsheetApp.WrapStrategy;
    for (i = 1; i <= n; i++) {
      var m = /^(\d+)([wc]?)$/.exec(list[i - 1]);
      if (now[i - 1] === FIRST_WIDTH) sh.setColumnWidth(i, Number(m[1]));
      if (m[2] && WS) sh.getRange(2, i, rows, 1).setWrapStrategy(m[2] === 'w' ? WS.WRAP : WS.CLIP);
    }
    if (WS) sh.getRange(1, 1, 1, n).setWrapStrategy(WS.WRAP);
    sh.getRange(1, 1, rows + 1, n).setVerticalAlignment('middle');
  }

  /** 「要確認」の、まだの行（確認待ち・まだ反映していない）を薄い黄色にする。何度やっても1つだけ */
  function markWaiting(sh) {
    if (!sh || !sh.getConditionalFormatRules || !SpreadsheetApp.newConditionalFormatRule) return;
    var formula = '=REGEXMATCH($' + colLetter(colIndex(REVIEW_COLS, 'stateKeep')) + '2,"^(open|fail)' + YReview.SEP + '")';
    var rules = sh.getConditionalFormatRules();
    var have = rules.some(function (r) {
      var b = r.getBooleanCondition ? r.getBooleanCondition() : null;
      return !!b && String((b.getCriteriaValues() || [])[0]) === formula;
    });
    if (have) return;
    var range = sh.getRange(2, 1, Math.max(sh.getMaxRows() - 1, 1), colIndex(REVIEW_COLS, 'state'));
    rules.push(SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied(formula).setBackground(YReview.WAIT_COLOR).setRanges([range]).build());
    sh.setConditionalFormatRules(rules);
  }

  function ensureAkiSheet() {
    var a = ensureSheet(N.aki, headersOf(AKI_COLS));
    if (a.created) {
      formatColumns(a.sheet, AKI_COLS, ['date', 'eventId', 'sig']);
      if (a.sheet.hideSheet) a.sheet.hideSheet();
    }
    return a.sheet;
  }

  var SHEETS_VERSION = '9';  // 9: 設定に月ごとの目標の2行を足す。8: 設定に売上の3行（予約者一覧の本数・部屋タイプの表・売上を出すか）を足す。「部屋」の別名の初めの値に Booking.com の名前を足す（12/9）。7: 「要確認」の部屋を名前に・「済み」と「結果」を「登録せずに片づける」と「アプリ反映状況」に・右端に控え。列の幅をそろえる（12/3）。6: 設定に「台帳の控えを残す日数」を足す（11/29）。5: 見出しの行に「注意が出る」保護をかける。空の見出しを埋める（11/26）

  /** チェック欄の値（TRUE/FALSE）。前の版で書式なしテキストの列に書いた「true」「false」の文字も読む */
  function boolOf(v) {
    if (v === true || v === false) return v;
    var s = String(v === null || v === undefined ? '' : v).trim().toLowerCase();
    if (s === 'true') return true;
    if (s === 'false') return false;
    return v;
  }

  /**
   * 前の版のシートを、この版の形にそろえる（何度やっても同じになる。5分おきの回の最初にも呼ぶ）。
   * - 設定の項目を足す（版8で売上の3行・版9で月ごとの目標の2行）。目標の値のセルは書式なしテキストにする。
   *   前の版の初期値のままの「宿の名前」「予定の題名」を新しい初期値に替える
   * - 部屋シートに「画面の色」の列を足す。前の版の架空の部屋のままなら、見本の9部屋に入れ替える
   * - 版8より前から上げるときだけ、別名が 12/8 までの初めの値のままの行に Booking.com の名前を足す（今の初めの値にする）。
   *   手で変えた行はさわらずに知らせる。あとの版上げでは見ない（人が外した名前を足し直さない）
   * - 台帳の見出し「在庫を止めた」を「宿研を止めた」にし、右端に「宿研を戻した」を足す
   * - 隠したシート「空きの予定」を作る
   * - 「要確認」を 12/3 の形にする（upgradeReview）。列の幅をそろえる
   * - 仕組みが読み書きするシートの、空の見出しを埋める。見出しの行に「注意が出る」保護をかける
   */
  function upgrade(ownerEmail) {
    var p = PropertiesService.getScriptProperties();
    var from = p.getProperty('SHEETS_VERSION');
    if (from === SHEETS_VERSION) return [];
    var toV8 = !from || Number(from) < 8;  // 版8より前から上げる回（別名に Booking.com の名前を足すのはこの回だけ）
    var notes = [];
    var st = sheet(N.settings);
    if (st && st.getLastRow() >= 1) {
      var have = readKeyValues();
      var add = SETTING_DEFAULTS.filter(function (r) { return !(r[0] in have); }).map(function (r) {
        var v = r[1];
        if ((r[0] === '知らせ先' || r[0] === '毎朝の一覧の送り先') && !v) v = ownerEmail || '';
        return [r[0], v, r[2]];
      });
      if (add.length) st.getRange(st.getLastRow() + 1, 1, add.length, 3).setValues(add);
      textTargetCells(st);
      var n = st.getLastRow();
      var vals = n >= 2 ? st.getRange(2, 1, n - 1, 3).getValues() : [];
      vals.forEach(function (r, i) {
        var k = String(r[0]).trim();
        if (OLD_SETTING_VALUES[k] !== undefined && String(r[1]) === OLD_SETTING_VALUES[k]) {
          var d = SETTING_DEFAULTS.filter(function (x) { return x[0] === k; })[0];
          st.getRange(i + 2, 2, 1, 2).setValues([[d[1], d[2]]]);
          notes.push('設定の「' + k + '」を新しい初期値にしました');
        }
      });
    }
    var rs = sheet(N.rooms);
    if (rs && rs.getLastRow() >= 1) {
      ensureColumns(rs, ROOM_HEADERS.length);
      var head = rs.getRange(1, 1, 1, ROOM_HEADERS.length).getValues()[0];
      if (!String(head[6] || '').trim()) rs.getRange(1, 7).setValue(ROOM_HEADERS[6]);
      if (String(head[4]).trim() === '色') rs.getRange(1, 5).setValue(ROOM_HEADERS[4]);
      var rn = rs.getLastRow();
      var names = rn >= 2 ? rs.getRange(2, 2, rn - 1, 1).getValues().map(function (r) { return String(r[0]).trim(); }) : [];
      if (names.length === OLD_ROOM_NAMES.length && names.every(function (x, i) { return x === OLD_ROOM_NAMES[i]; })) {
        rs.getRange(2, 1, rn - 1, ROOM_HEADERS.length).clearContent();
        ensureRows(rs, 1 + ROOM_DEFAULTS.length);
        rs.getRange(2, 1, ROOM_DEFAULTS.length, ROOM_HEADERS.length).setValues(ROOM_DEFAULTS);
        notes.push('部屋シートを見本の9部屋にしました');
      }
      var rn2 = rs.getLastRow();
      if (rn2 >= 2) notes = notes.concat(upgradeAliases(rs, rn2, toV8));
    }
    var ls = sheet(N.ledger);
    if (ls && ls.getLastRow() >= 1) {
      ensureColumns(ls, LEDGER_COLS.length);
      var lh = ls.getRange(1, 1, 1, LEDGER_COLS.length).getValues()[0];
      LEDGER_COLS.forEach(function (c, i) {
        var cur = String(lh[i] || '').trim();
        if (!cur || cur === OLD_LEDGER_HEADERS[c[0]]) ls.getRange(1, i + 1).setValue(c[1]);
      });
      // チェック欄の列は「自動」の書式にする（右端に足した列は、隣の書式なしテキストを引き継いで ✓ が文字の true になるため）。
      // 前の版で文字になった true / false は、TRUE / FALSE に書き直す
      ['stockClosed', 'stockReopened'].forEach(function (f) {
        var c = colIndex(LEDGER_COLS, f);
        var rows = Math.max(ls.getMaxRows() - 1, 1);
        ls.getRange(2, c, rows, 1).setNumberFormat('General');
        var n = ls.getLastRow();
        if (n < 2) return;
        ls.getRange(2, c, n - 1, 1).getValues().forEach(function (r, i) {
          var b = boolOf(r[0]);
          if (typeof b === 'boolean' && typeof r[0] !== 'boolean') {
            var cell = ls.getRange(i + 2, c);
            if (cell.insertCheckboxes) cell.insertCheckboxes();
            cell.setValue(b);
          }
        });
      });
    }
    notes = notes.concat(upgradeReview());
    ensureAkiSheet();
    fillEmptyHeaders();
    try { markWaiting(sheet(N.review)); } catch (err) { notes.push('「要確認」の行の色を付けられませんでした: ' + err.message); }
    Object.keys(LAYOUTS).forEach(function (name) {
      try { layoutSheet(name); } catch (err) { notes.push(name + 'の列の幅をそろえられませんでした: ' + err.message); }
    });
    notes = notes.concat(protectHeaders());
    p.setProperty('SHEETS_VERSION', SHEETS_VERSION);
    return notes;
  }

  /** 版8で別名の初めの値に足した名前（今の初めの値にあって、12/8 までの初めの値にない名前。Booking.com の名前） */
  function bookingNamesOf(id) {
    var d = ROOM_DEFAULTS.filter(function (x) { return x[0] === id; })[0];
    if (!d || !PREV_ROOM_ALIASES[id]) return [];
    var prev = YRooms.splitAliases(PREV_ROOM_ALIASES[id]);
    return YRooms.splitAliases(d[2]).filter(function (a) { return prev.indexOf(a) < 0; });
  }

  /**
   * 「部屋」の別名を今の初めの値にそろえる（upgrade から呼ぶ）。返り値は知らせの文。
   * - 11/21 の最初の版の仮の別名のままのしおⅠ・Ⅱは、今の初めの値にする（数字で終わる仮の別名を外し、Booking.com の名前が入る）
   * - toV8（版8より前から上げる回）のときだけ、12/8 までの初めの値のままの行を今の初めの値にする。
   *   名前がもうある行（手で足した行も）はさわらない。ほかに手で変えた行もさわらずに、足し方を知らせる。
   *   名前も別名も初めの値と重ならない行（前の版の架空の部屋など）は、別の部屋にしてあるので知らせない
   */
  function upgradeAliases(rs, rn, toV8) {
    var oldNotes = [], added = [], handNotes = [];
    var same = function (a, b) { return YRooms.norm(a) === YRooms.norm(b); };
    rs.getRange(2, 1, rn - 1, 3).getValues().forEach(function (r, i) {
      var id = String(r[0]).trim().toUpperCase();
      var d = ROOM_DEFAULTS.filter(function (x) { return x[0] === id; })[0];
      if (!d) return;
      var name = cellText(r[1]) || d[1];
      var names = bookingNamesOf(id);
      if (OLD_ROOM_ALIASES[id] && String(r[2]) === OLD_ROOM_ALIASES[id]) {
        rs.getRange(i + 2, 3).setValue(d[2]);
        oldNotes.push('部屋シートの「' + name + '」の別名から数字で終わる仮の別名を外し' + (names.length ? '、Booking.com の名前「' + names.join('」「') + '」を足しました' : 'ました'));
        return;
      }
      if (!toV8 || !names.length) return;
      var cur = YRooms.splitAliases(r[2]);
      var missing = names.filter(function (a) { return !cur.some(function (x) { return same(x, a); }); });
      if (!missing.length) return;
      var prev = YRooms.splitAliases(PREV_ROOM_ALIASES[id]);
      if (cur.join('、') === prev.join('、')) {
        rs.getRange(i + 2, 3).setValue(d[2]);
        added.push(name + '「' + missing.join('」「') + '」');
        return;
      }
      var sameRoom = same(name, d[1]) || cur.some(function (x) { return prev.some(function (y) { return same(x, y); }); });
      if (!sameRoom) return;
      handNotes.push('部屋「' + name + '」の別名は手で変えてあるので、Booking.com の名前「' + missing.join('」「') + '」を足していません。' +
        '足すときは別名の終わりに「、' + missing.join('、') + '」と書き足してください');
    });
    if (added.length) oldNotes.push('部屋シートの別名に Booking.com の名前を足しました（' + added.join('・') + '）');
    return oldNotes.concat(handNotes);
  }

  /**
   * 「要確認」を 12/3 の形にする。前の版の見出し（部屋番号・済み・結果）のときだけ動く。
   * - 部屋番号（R5?）を部屋の名前（しおⅠ?）に、「済み」の✓と「結果」の文を「アプリ反映状況」と右端の「アプリの控え」にする
   * - 台帳に入れた記録のない片づいた行は「これで登録」の✓を外す（新しい形では、片づいた行の✓でも登録するため）。別名の✓も外す
   * - 右端の列（AB）に人が足した列があれば、その左に1列足して右へずらす
   * - 見出しは最後に書く。途中で止まっても、控えのある行はもう直した行として、次の回に続きからやる
   * - ほかの見出しまで変わっているときは、位置がずれているかもしれないので直さない（版を上げずに、見出しの見張りに任せる）
   */
  function upgradeReview() {
    var sh = sheet(N.review);
    if (!sh || sh.getLastRow() < 1) return [];
    var want = headersOf(REVIEW_COLS);
    var C = {};
    REVIEW_COLS.forEach(function (c, i) { C[c[0]] = i + 1; });
    var old = {};
    old[C.roomCell] = YReview.OLD.room;
    old[C.dismiss] = YReview.OLD.dismiss;
    old[C.state] = YReview.OLD.state;
    var width = Math.min(C.stateKeep - 1, sh.getMaxColumns());
    var head = sh.getRange(1, 1, 1, width).getValues()[0].map(cellText);
    var isOld = Object.keys(old).some(function (c) { return head[c - 1] === old[c]; });
    if (!isOld) return [];
    var odd = head.filter(function (h, i) { return h && h !== want[i] && h !== old[i + 1]; });
    if (odd.length) throw new Error('「要確認」の見出しの行が変わっているので、新しい形にできませんでした');

    var n = sh.getLastRow() - 1;
    var mine = function (v) { return YReview.readKeep(v, '').kept; };
    if (sh.getMaxColumns() < C.stateKeep) {
      ensureColumns(sh, C.stateKeep);
    } else {
      var ab = sh.getRange(1, C.stateKeep, n + 1, 1).getValues().map(function (r) { return cellText(r[0]); });
      if (ab.some(function (v) { return v && v !== want[C.stateKeep - 1] && !mine(v); })) sh.insertColumnsAfter(C.stateKeep - 1, 1);
    }
    var rows = Math.max(sh.getMaxRows() - 1, 1);
    [C.state, C.stateKeep].forEach(function (c) { sh.getRange(2, c, rows, 1).setNumberFormat('@'); });
    if (n >= 1) {
      var index = YRooms.buildIndex(readRooms());
      var vals = sh.getRange(2, 1, n, C.stateKeep).getValues();
      var out = { stateKeep: [], state: [], register: [], addAlias: [], dismiss: [], roomCell: [], reason: [] };
      vals.forEach(function (r) {
        var at = function (f) { return r[C[f] - 1]; };
        var f, done = boolOf(at('dismiss')), reg = boolOf(at('register')), ali = boolOf(at('addAlias'));
        if (!cellText(at('key'))) {
          // 仕組みの行ではない（人が書いたメモなど）。さわらない
          f = { state: at('state'), stateKeep: at('stateKeep') };
        } else {
          // 控えのある行は、前の回に途中まで直した行
          var k = YReview.readKeep(at('stateKeep'), '');
          var o = k.kept ? k : YReview.fromOld(done === true, at('state'));
          var both = reg === true && YReview.isDone(o.code) && o.code !== 'done';
          if (both && !k.kept) o.note += '「' + YReview.W.register + '」にも✓がありましたが、台帳には入れていません';
          if (both) reg = false;
          if (ali === true && YReview.isDone(o.code)) ali = false;
          f = k.kept ? { state: k.text, stateKeep: at('stateKeep') } : YReview.stateFields(o.code, o.note, '');
        }
        var rc = YRooms.readRoomCell(at('roomCell'), index);
        out.stateKeep.push([toCell(f.stateKeep)]);
        out.state.push([toCell(f.state)]);
        out.register.push([reg]);
        out.addAlias.push([ali]);
        out.dismiss.push([typeof done === 'boolean' ? false : done]);
        out.roomCell.push([toCell(rc.items.length && !rc.unknown.length ? YRooms.roomCellOf(rc.ids, index) : at('roomCell'))]);
        out.reason.push([toCell(YReview.oldWords(at('reason')))]);
      });
      ['stateKeep', 'state', 'register', 'addAlias', 'dismiss', 'roomCell', 'reason'].forEach(function (f) { sh.getRange(2, C[f], n, 1).setValues(out[f]); });
    }
    sh.getRange(1, C.stateKeep).setValue(want[C.stateKeep - 1]).setFontWeight('bold');
    Object.keys(old).forEach(function (c) { sh.getRange(1, Number(c)).setValue(want[c - 1]); });
    return ['「要確認」の部屋を名前にし、「済み」と「結果」を「' + YReview.W.dismiss + '」と「' + YReview.W.state + '」にしました'];
  }

  // ---- 見出しの行 ----
  // 仕組みは見出しの言葉ではなく列の位置で読み書きする（台帳なら S列が「宿研を止めた」）。
  // 列を消す・足す・動かす、1行目の上に行を足すと、止まらずに隣の列へ書いてしまうので、
  // 1行目を仕組みが使う形と見比べて、違えばその回は何も書かずに止めて知らせる（gas_main.js）。
  var PROTECT_NOTE = '予約の仕組みが使う見出しです。変えようとすると注意が出ます（変えると仕組みが止まります）';

  /**
   * 見張るシートと1行目の見出し。設定は2行目から下を項目の名前（A列）で読むので、A列も守る。
   * ok: 前の版の見出しや、前の版になかった右端の列の空（そのままでも読み書きはずれない）
   * 入れないシート: 消耗品（ずれても月曜の目安が変になるだけ）・稼働表と今日の一覧（毎回まるごと書き直す）・フォームの回答（Google が管理）
   */
  function headerSpecs() {
    return [
      { name: N.settings, cells: SETTING_HEADERS, keyColumn: true },
      { name: N.rooms, cells: ROOM_HEADERS, ok: { 5: ['色'], 7: [''] } },
      { name: N.ledger, cells: headersOf(LEDGER_COLS), ok: { 19: [OLD_LEDGER_HEADERS.stockClosed], 27: [''] } },
      { name: N.review, cells: headersOf(REVIEW_COLS) },
      { name: N.log, cells: headersOf(LOG_COLS) },
      { name: N.history, cells: headersOf(HISTORY_COLS) },
      { name: N.aki, cells: headersOf(AKI_COLS) }
    ];
  }

  function colLetter(n) {
    var t = '';
    while (n > 0) {
      var m = (n - 1) % 26;
      t = String.fromCharCode(65 + m) + t;
      n = Math.floor((n - 1) / 26);
    }
    return t;
  }

  function cellText(v) { return String(v === null || v === undefined ? '' : v).trim(); }

  /** 前の版で作った空のシート・空の見出しを、この版の見出しで埋める（人が書いた見出しは書き換えない） */
  function fillEmptyHeaders() {
    headerSpecs().forEach(function (h) {
      var sh = sheet(h.name);
      if (!sh) return;
      ensureColumns(sh, h.cells.length);
      var cur = sh.getRange(1, 1, 1, h.cells.length).getValues()[0];
      h.cells.forEach(function (want, i) {
        if (!cellText(cur[i])) sh.getRange(1, i + 1).setValue(want);
      });
    });
  }

  /**
   * 1行目が仕組みの使う形と違うシート。違いがなければ空の配列。
   * 返り値: [{name, missing（シートが見つからない）, diffs: [{col（列の記号）, want, got}]}]
   * 右の端より先に人が足した列は見ない（読み書きはずれないため）。
   */
  function headerProblems() {
    var out = [];
    headerSpecs().forEach(function (h) {
      var sh = sheet(h.name);
      if (!sh) {
        out.push({ name: h.name, missing: true, diffs: [] });
        return;
      }
      var n = h.cells.length;
      var w = Math.min(n, sh.getMaxColumns ? sh.getMaxColumns() : n);
      var got = w > 0 ? sh.getRange(1, 1, 1, w).getValues()[0] : [];
      var diffs = [];
      h.cells.forEach(function (want, i) {
        var g = i < got.length ? cellText(got[i]) : '';
        if (g === want) return;
        if (h.ok && h.ok[i + 1] && h.ok[i + 1].indexOf(g) >= 0) return;
        diffs.push({ col: colLetter(i + 1), want: want, got: g });
      });
      if (diffs.length) out.push({ name: h.name, missing: false, diffs: diffs });
    });
    return out;
  }

  /**
   * 見出しが変わったときの知らせの言葉（メール・朝のメール・ダッシュボード・メニューで同じものを使う）。
   * 返り値: {reason（件名の中身）, subject, lines（どこがどう違うか）, body（直し方つき）, screen（画面用）}
   */
  function describeHeaderProblems(probs) {
    var names = probs.map(function (p) { return p.name; });
    var allMissing = probs.every(function (p) { return p.missing; });
    var reason = names.join('・') + (allMissing ? 'のシートが見つかりません' : 'の見出しの行が変わっています');
    var lines = [];
    probs.forEach(function (p) {
      if (p.missing) {
        lines.push('「' + p.name + '」のシートが見つかりません。シートの名前を変えたときは「' + p.name + '」に戻してください。');
        return;
      }
      lines.push(p.name + 'の1行目（見出しの行）が、仕組みが使う形と違っています。');
      // 見出しに貼られた電話番号やアドレスは出さない（売上の知らせと同じ伏せ方で30字まで。12/9 に YSales.safeText にそろえた）
      p.diffs.slice(0, 5).forEach(function (d) {
        lines.push('・' + d.col + '列: 「' + d.want + '」が' + (d.got ? '「' + YSales.safeText(d.got) + '」' : '空') + 'になっています');
      });
      if (p.diffs.length > 5) lines.push('（ほか ' + (p.diffs.length - 5) + 'か所）');
    });
    var wait = 'いまは、シートとカレンダーに書き込むのを止めて待っています。届いた予約のメールと電話のフォームの回答は消えずに残っていて、元に戻せば5分ほどで自動で読み込みます。';
    var how = [
      '直し方',
      '・間違えて書き換えたり消したりしたときは、スプレッドシートの「元に戻す」（Mac は ⌘Z、Windows は Ctrl+Z）で戻してください。',
      '・列を動かしたり足したりしたときは、元の場所に戻してください。自分用の列は、いちばん右の端に足せば大丈夫です。',
      '・分からないときは、仕組みを作った人に連絡してください。'
    ];
    return {
      reason: reason,
      subject: '【止まっています】' + reason,
      lines: lines,
      body: lines.concat(['', wait, ''], how).join('\n'),
      screen: lines.concat(['', wait]).join('\n')
    };
  }

  /**
   * 見出しの行に「注意が出る」保護をかける（何度やっても同じ。同じ保護を2つ作らない）。
   * 持ち主はどの保護でも止められないので、持ち主にも出る「注意だけ」にする。仕組みの書き込みは止まらない。
   */
  function protectHeaders() {
    var notes = [];
    if (typeof SpreadsheetApp === 'undefined' || !SpreadsheetApp.ProtectionType) return notes;
    headerSpecs().forEach(function (h) {
      var sh = sheet(h.name);
      if (!sh || !sh.getProtections) return;
      try {
        var ranges = [sh.getRange(1, 1, 1, h.cells.length)];
        if (h.keyColumn) ranges.push(sh.getRange(1, 1, sh.getMaxRows(), 1));
        var mine = sh.getProtections(SpreadsheetApp.ProtectionType.RANGE).filter(function (pr) { return pr.getDescription() === PROTECT_NOTE; });
        // 前の版の範囲にかけた保護は外す（列を足すと範囲が変わり、同じ見出しに2つかかるため）。人がかけた保護は、説明の文が違うのでさわらない
        var want = ranges.map(function (r) { return r.getA1Notation(); });
        mine.forEach(function (pr) { var x = pr.getRange(); if (x && want.indexOf(x.getA1Notation()) < 0 && pr.remove) pr.remove(); });
        ranges.forEach(function (r) {
          var a1 = r.getA1Notation();
          var have = mine.filter(function (pr) { var x = pr.getRange(); return x && x.getA1Notation() === a1; });
          if (have.length) {
            have.forEach(function (pr) { if (!pr.isWarningOnly()) pr.setWarningOnly(true); });
            return;
          }
          var pr = r.protect().setDescription(PROTECT_NOTE);
          pr.setWarningOnly(true);
        });
      } catch (err) {
        notes.push(h.name + 'の見出しに保護をかけられませんでした: ' + err.message);
      }
    });
    return notes;
  }

  function readKeyValues() {
    var sh = sheet(N.settings);
    var out = {};
    if (!sh || sh.getLastRow() < 2) return out;
    sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues().forEach(function (r) {
      if (r[0] !== '' && r[0] !== null) out[String(r[0]).trim()] = r[1];
    });
    return out;
  }

  function list(v) {
    return String(v === null || v === undefined ? '' : v).split(/[、,，\n]/).map(function (s) { return s.trim(); })
      .filter(function (s) { return s; });
  }
  function yes(v) { return /^(はい|yes|true|1|する|○)$/i.test(String(v).trim()); }

  var PAPER_LAYOUTS = ['時間の順', '部屋ごと', '係ごと'];
  /**
   * 設定・部屋・消耗品の数の欄に人が打った字を数にする（「９０」「90日」「4名」「０．５」→ 90・90・4・0.5）。
   * 直す前は、全角や「日」つきは読めず、知らせも出ないまま初めの値（消耗品は 0）で動いた（12/23）。読めなければ NaN
   */
  function numOf(v) {
    var n = Number(v);
    if (isFinite(n)) return n;
    var m = /^(\d+(?:\.\d+)?)(?:日分?|時間|名|人|枚|個|組|セット)?$/.exec(YDates.nfkc(v).replace(/[\s,]/g, ''));
    return m ? Number(m[1]) : NaN;
  }

  /**
   * 「毎朝の一覧の時刻」を 0〜23 の数にする（「７」「7時」「7:00」→ 7）。読めなければ 6。
   * 「7:00」と打つと、表が時刻に変える（読むと日付の形）。直す前は、それで夜中の0時の回になった（12/23）
   */
  function morningHourOf(v) {
    var x = typedTime(v), t = YDates.normalizeTime(timeCell(x));
    return Math.min(23, Math.max(0, Math.floor(t ? Number(t.slice(0, 2)) : numOf(x)) || 6));
  }

  /** 台帳の控えを残す日数。0 は作らない。読めなければ 30。多くても 400 */
  function backupDaysOf(v) {
    var n = Number(YDates.nfkc(String(v)).replace(/[^\d]/g, ''));
    if (String(v).trim() === '' || isNaN(n)) return 30;
    return Math.min(400, Math.max(0, n));
  }

  /** 毎月の予約者一覧の本数。1〜20 の整数。読めなければ 1（0 や負の数も読めないとみなす。0本では売上を出せないため） */
  function salesFilesOf(v) {
    var n = Math.round(Number(YDates.nfkc(String(v === null || v === undefined ? '' : v)).replace(/[\s,本]/g, '')));
    if (!isFinite(n) || n < 1) return 1;
    return Math.min(20, n);
  }

  /** 予約者一覧の部屋タイプの表。文字のまま返す（読むのは YSales.readerOf）。空なら初めの値 */
  function salesTableOf(v) {
    var s = String(v === null || v === undefined ? '' : v);
    return /\S/.test(s) ? s : YSales.TABLE_DEFAULT;
  }

  /** 月ごとの目標（読み方は YDash.parseTargets）。読む所で止まっても、仕組みは止めずに目標なしにする */
  function targetsOf(salesText, occText) {
    try {
      return YDash.parseTargets(targetCellText(salesText), targetCellText(occText));
    } catch (err) {
      return null;
    }
  }

  /**
   * 目標のセルが時刻や日付に変わっていたら、打った形の文字に戻す（書式なしテキストの書式が貼り付けなどで外れたとき）。
   * 「4:55」だけを打つと 1899/12/30 4:55 の時刻になるので「04:55」に、それ以外の日付は「4/5」の形にする
   */
  function targetCellText(v) {
    if (!(v instanceof Date || (v && typeof v.getTime === 'function' && typeof v.getFullYear === 'function'))) return v;
    return Utilities.formatDate(v, tz(), 'yyyy') === '1899' ? Utilities.formatDate(v, tz(), 'HH:mm') : Utilities.formatDate(v, tz(), 'M/d');
  }

  function paperLayoutOf(v) {
    var s = String(v || '').replace(/[\s　]+/g, '');
    for (var i = 0; i < PAPER_LAYOUTS.length; i++) if (s.indexOf(PAPER_LAYOUTS[i]) >= 0) return PAPER_LAYOUTS[i];
    return PAPER_LAYOUTS[0];
  }

  function readSettings() {
    var kv = readKeyValues();
    function g(k, d) { return k in kv && kv[k] !== '' ? kv[k] : d; }
    var trial = yes(g('試作モード', 'いいえ'));
    return {
      innName: String(g('宿の名前', '当館')),
      labels: list(g('読むラベル', '予約通知')),
      ownAddresses: list(g('自分のアドレス', '')).map(function (s) { return s.toLowerCase(); }),
      calendarId: String(g('予約カレンダーID', '')),
      akiCalendarId: String(g('空きカレンダーID', '')),
      akiDays: Math.min(400, Math.max(14, numOf(g('空きのまとめの日数', 180)) || 180)),
      paperLayout: paperLayoutOf(g('毎朝の紙の並べ方', '時間の順')),
      dashUrl: dashUrlOf(g('ダッシュボードのURL', '')),
      notify: list(g('知らせ先', '')),
      morningTo: list(g('毎朝の一覧の送り先', '')),
      morningHour: morningHourOf(g('毎朝の一覧の時刻', 6)),
      model: String(g('AIのモデル', 'gemini-3.5-flash-lite')).trim(),
      readTwice: yes(g('2回読んで見比べる', 'はい')),
      officialFormIsBooking: yes(g('公式サイトの申し込みを確定にする', 'はい')),
      titleTemplate: String(g('予定の題名', YViews.DEFAULT_TITLE)),
      defaultCheckinTime: YDates.normalizeTime(timeCell(typedTime(g('チェックイン時刻（書いていないとき）', '15:00')))) || '15:00',
      gridDays: Math.min(400, Math.max(14, numOf(g('稼働表の日数', 90)) || 90)),
      cancelAction: String(g('キャンセルした予定', '消す')).trim(),
      ledgerWaitMs: trial ? 15 * 60 * 1000 : (numOf(g('変更・取消の元を待つ時間', 24)) || 24) * 3600 * 1000,
      formUsers: list(g('フォームを使える人', '')).map(function (s) { return s.toLowerCase(); }),
      backupDays: backupDaysOf(g('台帳の控えを残す日数', 30)),
      salesFiles: salesFilesOf(g('毎月の予約者一覧の本数', 1)),
      salesTable: salesTableOf(g('予約者一覧の部屋タイプ（棟の名前がないもの）', '')),
      salesShow: yes(g('月のまとめに売上を出す', 'はい')),
      targets: targetsOf(g('月ごとの売上の目標（円）', ''), g('月ごとの稼働率の目標（%）', '')),
      trial: trial
    };
  }

  function setSetting(key, value) {
    var sh = sheet(N.settings);
    var n = sh.getLastRow();
    var keys = n >= 2 ? sh.getRange(2, 1, n - 1, 1).getValues() : [];
    for (var i = 0; i < keys.length; i++) {
      if (String(keys[i][0]).trim() === key) {
        sh.getRange(i + 2, 2).setValue(value);
        return;
      }
    }
    sh.getRange(n + 1, 1, 1, 2).setValues([[key, value]]);
  }

  function readRooms() {
    var sh = sheet(N.rooms);
    if (!sh || sh.getLastRow() < 2) return [];
    var cols = Math.min(Math.max(sh.getLastColumn ? sh.getLastColumn() : 7, 6), 7);
    return sh.getRange(2, 1, sh.getLastRow() - 1, cols).getValues()
      .filter(function (r) { return String(r[0]).trim() && String(r[1]).trim(); })
      .map(function (r) {
        var hex = String(r[6] || '').trim();
        return {
          id: String(r[0]).trim().toUpperCase(), name: String(r[1]).trim(), aliases: String(r[2] || ''),
          capacity: numOf(r[3]) || null, color: String(r[4] || '').trim(), order: numOf(r[5]) || 0,
          hex: /^#[0-9a-fA-F]{6}$/.test(hex) ? hex.toLowerCase() : ''
        };
      })
      .sort(function (a, b) { return a.order - b.order; });
  }

  /** 【要確認】で✓が付いた名前を、その部屋の別名に足す */
  function addAlias(roomId, text) {
    var sh = sheet(N.rooms);
    var n = sh.getLastRow();
    var vals = sh.getRange(2, 1, n - 1, 3).getValues();
    for (var i = 0; i < vals.length; i++) {
      if (String(vals[i][0]).trim().toUpperCase() === roomId) {
        var cur = YRooms.splitAliases(vals[i][2]);
        if (cur.indexOf(text) < 0) cur.push(text);
        sh.getRange(i + 2, 3).setValue(toCell(cur.join('、')));
        return true;
      }
    }
    return false;
  }

  function readConsumables() {
    var sh = sheet(N.consumables);
    if (!sh || sh.getLastRow() < 2) return [];
    return sh.getRange(2, 1, sh.getLastRow() - 1, 4).getValues()
      .filter(function (r) { return String(r[0]).trim(); })
      .map(function (r) { return { name: String(r[0]).trim(), perGroup: numOf(r[1]) || 0, perPersonNight: numOf(r[2]) || 0, unit: String(r[3] || '') }; });
  }

  function tz() { return Session.getScriptTimeZone() || 'Asia/Tokyo'; }

  /**
   * 人数の欄（大人・子ども）に人が打った字を数にする（「４」「4名」「大人4」→ 4）。
   * 本物のスプレッドシートは、打った全角の数字を半角に直さず、字のまま残す（12/23 に試作で見た。直す前は予定の題名が「0名」になった）。
   * 数が1つに決まらない物（「2〜3名」・日付になった「2/1」など）は空として読み、どこでも「人数?」と出す。シートの字は書き換えない
   */
  function peopleCell(v) {
    if (v === '' || v === null || v === undefined || (typeof v === 'number' && isFinite(v))) return v;
    var m = /^(?:大人|子ども|子供|こども|小人|子)?(\d{1,2})(?:名様?|人|様)?$/.exec(YDates.nfkc(v).replace(/\s+/g, ''));
    return m ? Number(m[1]) : '';
  }

  /**
   * 「泊数」の欄に人が打った字を数にする（「２」「2泊」「２泊３日」→ 2）。
   * 直す前は、全角だと予定の題名の「★2」が消え、【要確認】では泊数だけを打っても登録できなかった（12/23）。
   * 数が1つに決まらない字（「2〜3泊」など）はそのまま返す（読めないときの扱いは前と同じ。日にちは日付の欄で決まる）
   */
  function nightsCell(v) {
    var m = typeof v === 'string' && /^(\d{1,2})(?:泊(?:\d{1,2}日)?)?$/.exec(YDates.nfkc(v).replace(/\s+/g, ''));
    return m ? Number(m[1]) : v;
  }

  /**
   * 時刻の欄に「:」なしで打った字を時刻にする（「1700」「１７００」「17;00」「17.00」「17」→ 17:00、「930」→ 09:30）。
   * 直す前は読めず、知らせも出ないまま、予定が「チェックイン時刻（書いていないとき）」の 15:00 に入った（12/23）。
   * 前から読める字（「17:00」「17時半」など）と、時刻に決まらない字（「夕方」「1790」「5」）は、そのまま返す
   */
  function timeCell(v) {
    if (typeof v !== 'string' && typeof v !== 'number') return v;
    var s = YDates.nfkc(v).replace(/\s+/g, '');
    var m = /^(\d{1,2})[;.,]?(\d{2})(頃|ごろ|ころ|着)?$/.exec(s) || /^([12]\d)()(頃|ごろ|ころ|着)?$/.exec(s);
    var t = m && YDates.normalizeTime(m[1] + ':' + (m[2] || '00'));
    return t ? t + (m[3] || '') : v;
  }

  /**
   * 表が時刻や日付に変えたセルの値を、打った形に戻す（「7:00」→「07:00」）。ほかの値はそのまま返す。
   * 時刻の書式のセルに「1600」「16」と打つと、1600日目・16日目の 0:00 で届く。直す前は 0:00 と読んだので、打った数に戻す（12/23）。
   * 「設定」の「チェックイン時刻（書いていないとき）」が、はじめからこの書式。2日目より前と、2959日目より後（本当の日付）は、時刻だけを取る
   */
  function typedTime(v) {
    if (!v || typeof v.getTime !== 'function') return v;
    var hm = Utilities.formatDate(v, tz(), 'HH:mm');
    // YDates の日にちの計算は、昔の年を日付と見ないので使わない
    var ymd = Utilities.formatDate(v, tz(), 'yyyy-MM-dd').split('-').map(Number);
    var days = Math.round((Date.UTC(ymd[0], ymd[1] - 1, ymd[2]) - Date.UTC(1899, 11, 30)) / 86400000);
    if (!(days >= 2 && days <= 2959)) return hm;
    // 「17.30」は 17.3 日目で届く
    var part = Math.round((Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3))) / 14.4);
    return part ? days + '.' + ('0' + part).slice(-2) : days;
  }

  function fromCell(v, field) {
    if (field === 'adults' || field === 'children') return peopleCell(v);
    if (field === 'nights') v = nightsCell(v);
    if (field === 'checkinTime') return timeCell(typedTime(v));
    if (v instanceof Date || (v && typeof v.getTime === 'function' && typeof v.getFullYear === 'function')) {
      if (/At$|time|firstSeen/.test(field)) return Utilities.formatDate(v, tz(), 'yyyy-MM-dd HH:mm:ss');
      return Utilities.formatDate(v, tz(), 'yyyy-MM-dd');
    }
    return v;
  }

  /** 「=」「+」「-」「@」で始まる文字は式にならないように前に「'」を付ける */
  function toCell(v) {
    if (v === null || v === undefined) return '';
    if (typeof v === 'string' && /^[=+\-@]/.test(v)) return "'" + v;
    return v;
  }

  function readTable(name, cols) {
    var sh = sheet(name);
    var out = { sheet: sh, rows: [], byKey: {} };
    if (!sh || sh.getLastRow() < 2) return out;
    var vals = sh.getRange(2, 1, sh.getLastRow() - 1, cols.length).getValues();
    vals.forEach(function (r, i) {
      var o = { _row: i + 2 };
      cols.forEach(function (c, j) { o[c[0]] = fromCell(r[j], c[0]); });
      out.rows.push(o);
    });
    return out;
  }

  function rowValues(cols, obj) {
    return cols.map(function (c) { return toCell(obj[c[0]]); });
  }

  /**
   * 書く前に、その行のキーが今もそこにあるか確かめる。実行中に人が並べ替えていたら、キーで探し直す。
   * 見つからなければ null（書かない）。
   */
  function locate(sh, cols, keyField, key, guess) {
    var c = colIndex(cols, keyField);
    if (guess && String(sh.getRange(guess, c).getValue()).trim() === String(key)) return guess;
    var n = sh.getLastRow();
    if (n < 2) return null;
    var keys = sh.getRange(2, c, n - 1, 1).getValues();
    for (var i = 0; i < keys.length; i++) if (String(keys[i][0]).trim() === String(key)) return i + 2;
    return null;
  }

  // ---- 台帳 ----
  function readLedger() {
    var t = readTable(N.ledger, LEDGER_COLS);
    // 予約キーのない行は仕組みの行ではないので読まない。ただ、日付の入っている行（人が手で足した予約）は、
    // カレンダーにも空きの数にも入らないことを知らせるために覚えておく（12/19。YViews.ledgerDoubts が使う）
    t.keyless = t.rows.filter(function (r) { return !String(r.key).trim() && cellText(r.checkin); }).map(function (r) {
      return { _row: r._row, guest: cellText(r.guest), checkin: YDates.looseYmd(r.checkin), checkout: YDates.looseYmd(r.checkout),
        status: cellText(r.status), roomName: cellText(r.roomName), roomId: cellText(r.roomId) };
    });
    t.rows = t.rows.filter(function (r) { return String(r.key).trim(); });
    t.rows.forEach(function (r) {
      r.key = String(r.key).trim();
      // チェック欄が無い（空）か、✓なし（FALSE）かを分けて覚えておく（チェック欄を足すときに使う）
      r._stockClosedEmpty = r.stockClosed === '' || r.stockClosed === null || r.stockClosed === undefined;
      r._stockReopenedEmpty = r.stockReopened === '' || r.stockReopened === null || r.stockReopened === undefined;
      r.stockClosed = boolOf(r.stockClosed) === true;
      r.stockReopened = boolOf(r.stockReopened) === true;
      // 人が手で直した書き方をそろえる（2026/12/12 → 2026-12-12、「確定 」→「確定」、「キャンセル」→「取消」）
      var st = YViews.normStatus(r.status);
      r.status = st === '不明' ? String(r.status).trim() : st;
      r.checkin = YDates.looseYmd(r.checkin);
      r.checkout = YDates.looseYmd(r.checkout);
      r.roomId = String(r.roomId || '').trim().toUpperCase();
      t.byKey[r.key] = r;
    });
    return t;
  }

  /** 台帳への操作を書き込み、手元の t（readLedger の結果）も同じように直す */
  function applyLedgerOps(t, ops, now) {
    var sh = t.sheet;
    var inserts = [];
    ops.forEach(function (o) {
      if (o.op === 'insert') {
        inserts.push(o.row);
        return;
      }
      var r = t.byKey[o.key];
      if (!r) return;
      var rowNo = locate(sh, LEDGER_COLS, 'key', r.key, r._row);
      if (!rowNo) return;
      r._row = rowNo;
      var set = {};
      if (o.op === 'cancel') set.status = '取消';
      Object.keys(o.set || {}).forEach(function (f) { set[f] = o.set[f]; });
      set.updatedAt = now;
      Object.keys(set).forEach(function (f) {
        var c = colIndex(LEDGER_COLS, f);
        if (c > 0) {
          var cell = sh.getRange(rowNo, c);
          // チェック欄を足すと値が FALSE になるので、先にチェック欄を足してから値を書く
          if ((f === 'stockClosed' || f === 'stockReopened') && typeof set[f] === 'boolean' && cell.insertCheckboxes) cell.insertCheckboxes();
          cell.setValue(toCell(set[f]));
        }
        r[f] = set[f];
        if (f === 'stockClosed') r._stockClosedEmpty = false;
        if (f === 'stockReopened') r._stockReopenedEmpty = false;
      });
    });
    if (inserts.length) {
      var start = Math.max(sh.getLastRow(), 1) + 1;
      ensureRows(sh, start + inserts.length - 1);
      sh.getRange(start, 1, inserts.length, LEDGER_COLS.length).setValues(inserts.map(function (row) { return rowValues(LEDGER_COLS, row); }));
      var sc = colIndex(LEDGER_COLS, 'stockClosed');
      inserts.forEach(function (row, i) {
        row._row = start + i;
        if (typeof row.stockClosed === 'boolean' && sh.getRange(row._row, sc).insertCheckboxes) {
          // チェック欄を足すと値が FALSE になるので、止めた（TRUE）なら書き直す
          sh.getRange(row._row, sc).insertCheckboxes();
          if (row.stockClosed === true) sh.getRange(row._row, sc).setValue(true);
        }
        t.rows.push(row);
        t.byKey[row.key] = row;
      });
    }
  }

  function setFields(name, cols, keyField, obj, fields) {
    var sh = sheet(name);
    var rowNo = locate(sh, cols, keyField, obj[keyField], obj._row);
    if (!rowNo) return false;
    obj._row = rowNo;
    Object.keys(fields).forEach(function (f) {
      var c = colIndex(cols, f);
      if (c > 0) sh.getRange(rowNo, c).setValue(toCell(fields[f]));
    });
    return true;
  }

  function setLedgerFields(t, key, fields) {
    var r = t.byKey[key];
    if (!r) return;
    setFields(N.ledger, LEDGER_COLS, 'key', r, fields);
    Object.keys(fields).forEach(function (f) { r[f] = fields[f]; });
  }

  /**
   * 宿研の印を付けられるように、要る行にチェック欄を足す（台帳を手で直したときなど）。
   * 電話などの確定の予約に「宿研を止めた」、止めたあとで取り消しになった予約に「宿研を戻した」。
   */
  function ensureYadoCheckboxes(t) {
    var sh = t.sheet;
    if (!sh) return 0;
    var n = 0;
    t.rows.forEach(function (r) {
      if (!YLedger.isDirect(r.channel)) return;
      var st = YViews.normStatus(r.status);
      var field = null;
      if (st === '確定' && r._stockClosedEmpty) field = 'stockClosed';
      else if (st === '取消' && r.stockClosed === true && r._stockReopenedEmpty) field = 'stockReopened';
      if (!field) return;
      var rowNo = locate(sh, LEDGER_COLS, 'key', r.key, r._row);
      if (!rowNo) return;
      var cell = sh.getRange(rowNo, colIndex(LEDGER_COLS, field));
      if (cell.insertCheckboxes) cell.insertCheckboxes();
      cell.setValue(false);
      r[field] = false;
      r[field === 'stockClosed' ? '_stockClosedEmpty' : '_stockReopenedEmpty'] = false;
      n += 1;
    });
    return n;
  }

  // ---- 空きの予定（空きのカレンダーに作った予定の控え） ----
  function readAki() {
    var sh = sheet(N.aki) || ensureAkiSheet();
    var t = readTable(N.aki, AKI_COLS);
    t.sheet = sh;
    t.byDate = {};
    t.rows.forEach(function (r) {
      r.date = YDates.looseYmd(r.date);
      if (YDates.isYmd(r.date)) t.byDate[r.date] = r;
    });
    return t;
  }

  /** 空きの予定の控えを書く（あれば直し、なければ足す） */
  function writeAki(t, date, fields) {
    var r = t.byDate[date];
    if (r && setFields(N.aki, AKI_COLS, 'date', r, fields)) {
      Object.keys(fields).forEach(function (k) { r[k] = fields[k]; });
      return;
    }
    var row = { date: date, eventId: fields.eventId || '', sig: fields.sig || '' };
    var sh = t.sheet;
    var start = Math.max(sh.getLastRow(), 1) + 1;
    ensureRows(sh, start);
    sh.getRange(start, 1, 1, AKI_COLS.length).setValues([rowValues(AKI_COLS, row)]);
    row._row = start;
    t.rows.push(row);
    t.byDate[date] = row;
  }

  /** 古い日の控えを消す（keepDays 日より前） */
  function trimAki(keepDays, nowYmd) {
    var sh = sheet(N.aki);
    var n = sh ? sh.getLastRow() : 0;
    if (n < 2) return 0;
    var cutoff = YDates.addDays(nowYmd, -keepDays);
    var vals = sh.getRange(2, 1, n - 1, AKI_COLS.length).getValues();
    var keep = vals.filter(function (r) {
      var d = YDates.looseYmd(fromCell(r[0], 'date'));
      return !YDates.isYmd(d) || d >= cutoff;
    });
    var removed = vals.length - keep.length;
    if (!removed) return 0;
    sh.getRange(2, 1, n - 1, AKI_COLS.length).clearContent();
    if (keep.length) sh.getRange(2, 1, keep.length, AKI_COLS.length).setValues(keep.map(function (r) { return r.map(function (v, i) { return i === 0 ? YDates.looseYmd(fromCell(v, 'date')) : toCell(v); }); }));
    return removed;
  }

  // ---- 要確認 ----
  /**
   * index は部屋の索引（YRooms.buildIndex）。「部屋」の欄の名前を番号の形（roomIds）にして持つ。
   * 片づいたか（done）は、見えている文ではなく右端の控えの記号で決める
   */
  function readReviews(index) {
    var t = readTable(N.review, REVIEW_COLS);
    // キーのない行（人が下に書いたメモなど）は仕組みの行ではない。日付があると、仮の予定を5分おきに作り続けてしまうので読まない
    t.rows = t.rows.filter(function (r) { return cellText(r.key); });
    t.rows.forEach(function (r) {
      REVIEW_CHECKS.forEach(function (f) { r[f] = boolOf(r[f]) === true; });
      var k = YReview.readKeep(r.stateKeep, r.state);
      r.stateCode = k.code;
      r.stateText = k.text;
      r.done = YReview.isDone(k.code);
      r._stateWrong = !k.kept || String(r.state) !== k.text;
      r.roomIds = YRooms.readRoomCell(r.roomCell, index || []).ids;
      r.inquiry = r.kind === '問い合わせ';
      t.byKey[r.key] = r;
    });
    return t;
  }

  function appendReview(t, draft, now, index) {
    var sh = t.sheet || sheet(N.review);
    var row = {};
    Object.keys(draft).forEach(function (k) { row[k] = draft[k]; });
    row.key = 'REV-' + YLedger.shortHash(String(draft.source) + now + Math.random());
    row.roomCell = YRooms.roomCellOf(draft.roomIds, index || []);
    var st = YReview.stateFields('open');
    row.state = row.stateText = st.state;
    row.stateKeep = st.stateKeep;
    row.stateCode = 'open';
    var start = Math.max(sh.getLastRow(), 1) + 1;
    ensureRows(sh, start);
    sh.getRange(start, 1, 1, REVIEW_COLS.length).setValues([rowValues(REVIEW_COLS, row)]);
    REVIEW_CHECKS.forEach(function (f) {
      var c = colIndex(REVIEW_COLS, f);
      if (sh.getRange(start, c).insertCheckboxes) sh.getRange(start, c).insertCheckboxes();
    });
    row._row = start;
    t.rows.push(row);
    t.byKey[row.key] = row;
    return row;
  }

  function setReviewFields(t, key, fields) {
    var r = t.byKey[key];
    if (!r) return;
    setFields(N.review, REVIEW_COLS, 'key', r, fields);
    Object.keys(fields).forEach(function (f) { r[f] = fields[f]; });
    if (fields.stateKeep !== undefined) {
      var k = YReview.readKeep(fields.stateKeep, fields.state);
      r.stateCode = k.code;
      r.stateText = k.text;
      r.done = YReview.isDone(k.code);
      r._stateWrong = false;
    }
  }

  /** 「アプリ反映状況」を書く。more は一緒に直す欄（✓を外す・部屋の名前など） */
  function setReviewState(t, key, code, note, now, more) {
    var f = YReview.stateFields(code, note, YReview.shortTime(now));
    Object.keys(more || {}).forEach(function (k) { f[k] = more[k]; });
    setReviewFields(t, key, f);
  }

  /** 人が書き換えた「アプリ反映状況」を、控えの文に戻す（控えが消えていれば書き直す）。戻した行の数を返す */
  function fixReviewStates(t) {
    var n = 0;
    t.rows.forEach(function (r) {
      if (!r._stateWrong) return;
      setReviewFields(t, r.key, { state: r.stateText, stateKeep: r.stateCode + YReview.SEP + r.stateText });
      n += 1;
    });
    return n;
  }

  // ---- 手で直したとき（単純なトリガー onEdit から呼ぶ。返り値は右下に出す一言。なければ空） ----

  /** 編集された範囲（1行目は除く）。読めなければ null */
  function editedArea(ev) {
    var r = ev && ev.range;
    if (!r || !r.getRow || !r.getColumn) return null;
    var rows = r.getNumRows ? r.getNumRows() : 1, cols = r.getNumColumns ? r.getNumColumns() : 1;
    var a = { range: r, sheet: r.getSheet(), top: Math.max(r.getRow(), 2), bottom: r.getRow() + rows - 1,
      left: r.getColumn(), right: r.getColumn() + cols - 1, single: rows === 1 && cols === 1 };
    return a.bottom < 2 ? null : a;
  }

  /** その列の見出しが仕組みの形か（前の版のまま・列がずれているときは、何も直さない） */
  function headIs(sh, cols, field) {
    var c = colIndex(cols, field);
    return c <= sh.getMaxColumns() && cellText(sh.getRange(1, c).getValue()) === cols[c - 1][1];
  }

  /**
   * 「要確認」を手で直したとき。「アプリ反映状況」と「アプリの控え」はアプリが書く欄なので、その場で元に戻す
   * （Google のシートでは、持ち主が書き換えるのを止めることはできないため）
   */
  function reviewEdited(ev) {
    var a = editedArea(ev);
    if (!a) return '';
    var sc = colIndex(REVIEW_COLS, 'state'), kc = colIndex(REVIEW_COLS, 'stateKeep');
    var inArea = function (c) { return c >= a.left && c <= a.right; };
    var back = function (name) { return '「' + name + '」はアプリが書く欄なので、元に戻しました'; };
    if (inArea(sc) || inArea(kc)) {
      if (!headIs(a.sheet, REVIEW_COLS, 'state') || !headIs(a.sheet, REVIEW_COLS, 'stateKeep')) return '';
      if (inArea(kc)) {
        // 控えまで書き換えられたら、1つのセルだけなら元の文に戻せる（広く貼り付けたときは、5分以内の回で直す）
        if (!a.single || !ev.oldValue) return '';
        a.range.setValue(toCell(ev.oldValue));
        return back(YReview.W.keep);
      }
      var n = Math.min(a.bottom, a.sheet.getLastRow()) - a.top + 1;
      if (n < 1) return '';
      var keeps = a.sheet.getRange(a.top, kc, n, 1).getValues(), now = a.sheet.getRange(a.top, sc, n, 1).getValues();
      var fixed = 0;
      keeps.forEach(function (k, i) {
        var x = YReview.readKeep(k[0], '');
        if (!x.kept || String(now[i][0]) === x.text) return;
        a.sheet.getRange(a.top + i, sc).setValue(toCell(x.text));
        fixed += 1;
      });
      return fixed ? back(YReview.W.state) : '';
    }
    var checked = REVIEW_CHECKS.some(function (f) { return inArea(colIndex(REVIEW_COLS, f)); }) && a.single && String(ev.value).toUpperCase() === 'TRUE';
    return checked && headIs(a.sheet, REVIEW_COLS, 'state') ? '5分以内に反映します。結果は「' + YReview.W.state + '」に出ます' : '';
  }

  /**
   * 台帳の「部屋」（名前）か「部屋番号」を手で直したとき、もう片方もその場で合わせる。
   * 仕組みは部屋番号の列を見て動くので、名前だけ直すと、次の回に黙って元の名前へ戻ってしまう（12/3）
   */
  function ledgerEdited(ev) {
    var a = editedArea(ev);
    var ic = colIndex(LEDGER_COLS, 'roomId'), nc = colIndex(LEDGER_COLS, 'roomName');
    if (!a || !a.single || (a.left !== nc && a.left !== ic)) return '';
    if (!headIs(a.sheet, LEDGER_COLS, 'roomId') || !headIs(a.sheet, LEDGER_COLS, 'roomName')) return '';
    if (!cellText(a.sheet.getRange(a.top, colIndex(LEDGER_COLS, 'key')).getValue())) return '';
    var rooms = readRooms();
    var names = rooms.map(function (r) { return r.name; }).join('・');
    var typed = cellText(a.range.getValue());
    var rc = YRooms.readRoomCell(typed, YRooms.buildIndex(rooms));
    var one = rc.items.length === 1 && !rc.unsure ? rc.items[0] : null;
    if (!one || !one.id) {
      if (a.left === ic) return '部屋番号「' + typed.slice(0, 20) + '」は部屋シートにありません。部屋の名前（' + names + '）を入れてもかまいません';
      return '「' + typed.slice(0, 20) + '」は部屋シートにない名前なので、5分以内に元の名前に戻ります。使える名前: ' + names;
    }
    var room = rooms.filter(function (r) { return r.id === one.id; })[0];
    a.sheet.getRange(a.top, ic).setValue(room.id);
    a.sheet.getRange(a.top, nc).setValue(room.name);
    return '部屋を「' + room.name + '」にしました。5分以内に、カレンダーと稼働表に反映します';
  }

  /**
   * 台帳を手で直したときの一言（部屋の直し以外。12/19）。前はどの直しにも「5分以内に反映します」と出していたが、
   * 予約キーのない行と「泊数」だけの直しは反映されない。直した行の今の中身を見て、反映されない直し・年の違いそうな日付を言い分ける。
   * 当てはまらない・読めないときは空（onEdit がいつもの一言を出す）。見るのは直した範囲の上から20行まで。
   * 右下の一言は、本物の画面では4行（全角で50字ほど）より下が切れて見えない（12/19 に試作の画面で見た）。文は50字までにして、大事なことを先に書く。
   * 細かい直し方は、5分以内に届く【台帳】のメールに書く
   */
  function ledgerNote(ev) {
    var a = editedArea(ev);
    if (!a || !a.sheet.getLastRow) return '';
    var need = ['key', 'status', 'guest', 'checkin', 'checkout', 'nights', 'roomName'];
    for (var i = 0; i < need.length; i++) if (!headIs(a.sheet, LEDGER_COLS, need[i])) return '';
    var last = Math.min(a.bottom, a.sheet.getLastRow(), a.top + 19);
    if (last < a.top) return '';
    if (a.sheet.getMaxColumns() < LEDGER_COLS.length) return '';
    var vals = a.sheet.getRange(a.top, 1, last - a.top + 1, LEDGER_COLS.length).getValues();
    var touched = function (f) { var c = colIndex(LEDGER_COLS, f); return c >= a.left && c <= a.right; };
    var today = Utilities.formatDate(new Date(), tz(), 'yyyy-MM-dd');
    var md = function (ymd) { var p = YDates.parse(ymd); return p ? p.m + '/' + p.d : String(ymd); };
    var found = { gone: '', nokey: '', unread: '', past: '', nights: '' };
    vals.forEach(function (v) {
      var get = function (f) { return fromCell(v[colIndex(LEDGER_COLS, f) - 1], f); };
      var ci = YDates.looseYmd(get('checkin')), co = YDates.looseYmd(get('checkout'));
      if (!cellText(get('key'))) {
        var has = cellText(get('guest')) || cellText(ci) || cellText(get('roomName'));
        if (!has) return;
        if (touched('key')) {
          found.gone = found.gone || '予約キーを消すと、仕組みはこの行を読めなくなります。間違えたときは Ctrl+Z で戻してください';
        } else {
          found.nokey = found.nokey || 'この行は予約キーがないので、仕組みは読みません。電話などの予約は、フォームから入れてください';
        }
        return;
      }
      if (YViews.normStatus(get('status')) !== '確定') return;
      // 台帳の日付の列は「書式なしテキスト」なので、「1/25」と打つと文字のまま残り、仕組みは日付として読めない（5分以内に【台帳】のメールでも知らせる）
      var bad = (touched('checkin') && cellText(ci) && !YDates.isYmd(ci)) ? ci : (touched('checkout') && cellText(co) && !YDates.isYmd(co)) ? co : '';
      if (bad) {
        var m = /^\s*(\d{1,2})\s*[\/\-.月]\s*(\d{1,2})\s*日?\s*$/.exec(YDates.nfkc(String(bad)));
        var tp = YDates.parse(today), eg = today;
        if (m && tp && YDates.isValid(tp.y, +m[1], +m[2])) {
          eg = YDates.ymd(tp.y, +m[1], +m[2]);
          if (eg < today && YDates.isValid(tp.y + 1, +m[1], +m[2])) eg = YDates.ymd(tp.y + 1, +m[1], +m[2]);
        }
        found.unread = found.unread || '「' + String(bad).slice(0, 20) + '」は日付として読めません。' + YViews.slashYmd(eg) + ' のように、年から打ってください';
        return;
      }
      var old = (touched('checkin') && YDates.isYmd(ci) && ci < today) ? ci : (touched('checkout') && YDates.isYmd(co) && co < today) ? co : '';
      if (old) {
        var p = YDates.parse(old);
        var next = p && YDates.isValid(p.y + 1, p.m, p.d) ? YDates.ymd(p.y + 1, p.m, p.d) : '';
        found.past = found.past || '「' + YViews.slashYmd(old) + '」は過ぎた日です。年が違うときは、' + (next ? YViews.slashYmd(next) + ' のように' : '') + '年から打ち直してください';
        return;
      }
      if (!touched('checkin') && !touched('checkout') && !touched('nights')) return;
      var g = YViews.nightsGap({ checkin: ci, checkout: co, nights: get('nights') });
      if (g) {
        found.nights = found.nights || '泊数は ' + g.typed + '、日付は ' + md(ci) + '〜' + md(co) + ' の' + g.real + '泊で、合っていません。' +
          'カレンダーと空きの数は日付のほうで作ります';
      }
    });
    return found.gone || found.nokey || found.unread || found.past || found.nights || '';
  }

  // ---- 処理ログ ----
  function readLog() {
    var t = readTable(N.log, LOG_COLS);
    t.rows.forEach(function (r) { if (r.messageId) t.byKey[String(r.messageId)] = r; });
    return t;
  }

  function upsertLog(t, entry) {
    var r = t.byKey[entry.messageId];
    if (r && setFields(N.log, LOG_COLS, 'messageId', r, entry)) {
      Object.keys(entry).forEach(function (k) { r[k] = entry[k]; });
      return;
    }
    var sh = t.sheet || sheet(N.log);
    var start = Math.max(sh.getLastRow(), 1) + 1;
    ensureRows(sh, start);
    sh.getRange(start, 1, 1, LOG_COLS.length).setValues([rowValues(LOG_COLS, entry)]);
    entry._row = start;
    t.rows.push(entry);
    t.byKey[entry.messageId] = entry;
  }

  /** 古い処理ログを消す（14日より前のメールはもう読まないので、keepDays 日より前の行は要らない） */
  function trimLog(keepDays, nowYmd) {
    var sh = sheet(N.log);
    var n = sh ? sh.getLastRow() : 0;
    if (n < 2) return 0;
    var cutoff = YDates.addDays(nowYmd, -keepDays);
    var vals = sh.getRange(2, 1, n - 1, LOG_COLS.length).getValues();
    var keep = vals.filter(function (r) {
      var v = String(fromCell(r[0], 'time')).slice(0, 10);
      return !YDates.isYmd(v) || v >= cutoff || r[4] === 'やり直し';
    });
    var removed = vals.length - keep.length;
    if (!removed) return 0;
    sh.getRange(2, 1, n - 1, LOG_COLS.length).clearContent();
    if (keep.length) sh.getRange(2, 1, keep.length, LOG_COLS.length).setValues(keep.map(function (r) { return r.map(toCell); }));
    return removed;
  }

  // ---- 履歴 ----
  function appendHistory(entries) {
    if (!entries || !entries.length) return;
    var sh = sheet(N.history);
    var start = Math.max(sh.getLastRow(), 1) + 1;
    ensureRows(sh, start + entries.length - 1);
    sh.getRange(start, 1, entries.length, HISTORY_COLS.length).setValues(entries.map(function (e) { return rowValues(HISTORY_COLS, e); }));
  }

  /**
   * 履歴の終わりの行から、since（'yyyy-MM-dd HH:mm:ss'）よりあとの行を読む（毎朝の一覧の変更の印に使う。12/15）。
   * 履歴は下に足していくので、終わりの max 行だけを見る。書く側（appendHistory）は変えていない
   */
  function readHistorySince(since, max) {
    var sh = sheet(N.history);
    if (!sh) return [];
    var last = sh.getLastRow();
    if (last < 2) return [];
    var n = Math.min(last - 1, max || 500);
    var vals = sh.getRange(last - n + 1, 1, n, HISTORY_COLS.length).getValues();
    var out = [];
    vals.forEach(function (r) {
      var o = {};
      HISTORY_COLS.forEach(function (c, j) { o[c[0]] = fromCell(r[j], c[0]); });
      if (String(o.time) > String(since || '')) out.push(o);
    });
    return out;
  }

  // ---- 稼働表・今日の一覧 ----
  function writeGrid(grid) {
    var sh = sheet(N.grid) || ss().insertSheet(N.grid);
    sh.clear();
    var rows = grid.values.length, cols = grid.values[0].length;
    ensureColumns(sh, cols);
    ensureRows(sh, rows);
    // お名前などが「=」で始まっていても式にならないように、台帳と同じ守り（toCell）を通す
    sh.getRange(1, 1, rows, cols).setValues(grid.values.map(function (r) { return r.map(toCell); }));
    sh.getRange(1, 1, rows, cols).setBackgrounds(grid.backgrounds);
    sh.getRange(1, 1, 1, cols).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.setFrozenColumns(2);
    return sh;
  }

  function writeToday(report) {
    var sh = sheet(N.today) || ss().insertSheet(N.today);
    sh.clear();
    if (!report.sheet.length) return sh;
    sh.getRange(1, 1, report.sheet.length, 4).setValues(report.sheet.map(function (r) { return r.map(toCell); }));
    report.headerRows.forEach(function (i) { sh.getRange(i + 1, 1, 1, 4).setFontWeight('bold'); });
    return sh;
  }

  // ---- 清掃用のシート（12/20） ----
  // 列の幅（px）。作ったときの1回だけ決める。
  // 12/21: 本物の画面で、子どものいる団体の「2室で大人3・子ども1」が 110 では切れた。団体を 170 に、人数を 140・何泊目を 100 に広げた
  var CLEAN_WIDTHS = [90, 60, 90, 140, 140, 70, 100, 90, 55, 50, 170, 60, 80, 80];

  /**
   * 清掃用のシートを書き直す（model は YClean.build の返り値）。清掃の工程表が、このシートを名前と列の位置で読む。
   * 読む側に空の表が見えないように、消してから書かずに上から書き直し、余った行だけ空にする。
   * 文字の列は「書式なしテキスト」にする（日付や時刻を、表が勝手に別の形に変えないように）。数字の列だけ数で持つ
   */
  function writeClean(model) {
    var sh = sheet(model.name), created = false;
    if (!sh) {
      sh = ss().insertSheet(model.name);
      created = true;
    }
    var rows = model.values.length, cols = model.values[0].length;
    ensureColumns(sh, cols);
    ensureRows(sh, rows);
    var body = Math.max(sh.getMaxRows() - 1, 1);
    sh.getRange(1, 1, body + 1, cols).setNumberFormat('@');
    (model.numberCols || []).forEach(function (c) { sh.getRange(2, c, body, 1).setNumberFormat('0'); });
    var last = sh.getLastRow();
    sh.getRange(1, 1, rows, cols).setValues(model.values.map(function (r) { return r.map(toCell); }));
    if (last > rows) sh.getRange(rows + 1, 1, last - rows, cols).clearContent();
    if (created) {
      sh.getRange(1, 1, 1, cols).setFontWeight('bold');
      sh.setFrozenRows(1);
      if (sh.setColumnWidth) CLEAN_WIDTHS.slice(0, cols).forEach(function (w, i) { sh.setColumnWidth(i + 1, w); });
      var WS = SpreadsheetApp.WrapStrategy;
      if (WS) sh.getRange(1, 1, 1, cols).setWrapStrategy(WS.WRAP);
    }
    return { sheet: sh, created: created };
  }

  /** 前の版が作った「ホーム」シートを消す。自分で作った物（見出しが「予約の仕組み（」で始まる）だけ */
  function removeHome() {
    var sh = sheet('ホーム');
    if (!sh) return false;
    if (String(sh.getRange(1, 1).getValue()).indexOf('予約の仕組み（') !== 0) return false;
    ss().deleteSheet(sh);
    return true;
  }

  return {
    N: N,
    removeHome: removeHome,
    writeClean: writeClean,
    headerProblems: headerProblems,
    describeHeaderProblems: describeHeaderProblems,
    protectHeaders: protectHeaders,
    PROTECT_NOTE: PROTECT_NOTE,
    LEDGER_COLS: LEDGER_COLS,
    REVIEW_COLS: REVIEW_COLS,
    LOG_COLS: LOG_COLS,
    ROOM_DEFAULTS: ROOM_DEFAULTS,
    TARGET_DEFAULT: TARGET_DEFAULT,
    ROOM_HEADERS: ROOM_HEADERS,
    OLD_ROOM_NAMES: OLD_ROOM_NAMES,
    upgrade: upgrade,
    ensureYadoCheckboxes: ensureYadoCheckboxes,
    readAki: readAki,
    writeAki: writeAki,
    trimAki: trimAki,
    ss: ss,
    sheet: sheet,
    ensureAll: ensureAll,
    readSettings: readSettings,
    setSetting: setSetting,
    readRooms: readRooms,
    addAlias: addAlias,
    readConsumables: readConsumables,
    readLedger: readLedger,
    applyLedgerOps: applyLedgerOps,
    setLedgerFields: setLedgerFields,
    readReviews: readReviews,
    appendReview: appendReview,
    setReviewFields: setReviewFields,
    setReviewState: setReviewState,
    fixReviewStates: fixReviewStates,
    reviewEdited: reviewEdited,
    ledgerEdited: ledgerEdited,
    ledgerNote: ledgerNote,
    readLog: readLog,
    upsertLog: upsertLog,
    trimLog: trimLog,
    appendHistory: appendHistory,
    readHistorySince: readHistorySince,
    writeGrid: writeGrid,
    writeToday: writeToday,
    toCell: toCell,
    tz: tz,
    resetCache: function () { SS_CACHE = null; LAID = {}; }
  };
})();
