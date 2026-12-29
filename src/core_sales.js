/**
 * 宿研の予約者一覧（CSV）から、月ごとの予約サイトの売上を出す（GAS の機能を使わない部分。12/9）。
 * ドライブから読む・プロパティに書く・画面とメールに出すのは別のファイル。ここは文字を受けて、数を返すだけ。
 * 
 *
 * - 売上は「宿泊支払額」（ポイントを引く前・税込）を、チェックインの月に入れる。取消は「状態」の列で外す。
 * - 見出しは、名前が全部同じ列だけに当てる（上から5行まで探す）。お名前・住所・電話・メールの列はどの項目にも当てない。
 *   要る6列（チェックイン日・泊数かチェックアウト日・部屋タイプ・状態・宿泊支払額・サイト）が1つでも欠けたら、その一覧は読まない。
 * - 同じ予約は「サイト＋予約番号」で1つにする（部屋タイプは見ない）。あとで出した一覧を正とする。
 * - 棟は「部屋」シートの別名と、設定「予約者一覧の部屋タイプ（棟の名前がないもの）」の表で決める。決まらなければ「棟が分からない」。
 *   棟は8つ（しおⅠ・Ⅱは「しお」1つ）。
 * - 返す物・知らせに、セルの中身（お名前・住所・電話・予約番号・1件の金額）を入れない。
 *   知らない状態と部屋タイプの言葉を返すのは、列の数・日付・金額が読めた行だけ（safeText を通す）。
 *
 * 使い方（gas の側）
 *   var reader = YSales.readerOf(部屋の一覧, 設定の表の文字);         // 表の文字が undefined なら初めの値（TABLE_DEFAULT）
 *   var bytes = ...; var text = 文字コード（YSales.encodingOf(bytes)）で文字にする;
 *   var file = YSales.readFile(text, {id, name, created（ドライブに入った時刻）, updated, size, md5}, reader);
 *   var mo = YSales.monthOf([file, ...], 2026, 11, {reader: reader, since: 入れた日, expected: 本数の設定});
 *   時刻は ミリ秒・Date・「2026-12-03T01:00:00Z」の形なら東京の時刻にする。「2026-12-03 10:00」の形はそのまま使う。
 *
 * readFile の返す形（1本の一覧。プロパティに書かない。rows には予約番号と1件の金額が入るので外に出さない）
 *   {id, name, key, issued: 出した日, issuedBy: 'name'（ファイル名の 予約者一覧_YYYYMMDD）| 'added'（ドライブに入った日）,
 *    added: ドライブに入った日, updated, ok: 読めたか, why: 読めない理由（「見出しに 宿泊支払額 がありません」など）,
 *    headerLine, empty: 予約の行がない, rows: [行], problems: [{file, line, why, month, count}], contentKey: 中身の印}
 *   見出しの下に行があるのに1行も読めない一覧も ok が false（読めない一覧として知らせる）。
 *   problems の count は読めなかった行の数（ふつうは1。引用符が閉じずに次の行まで1行に飲み込んだときは、飲み込んだ行も数える）。
 *   problemText(problem) で「◯◯.csv の12行目: 列の数が違います」「◯◯.csv の4行目から48行分: 列の数が違います」の形にする。
 *
 * monthOf の返す形（画面とメールが使う。件数と合計だけ。1か月 1KB ほど）
 *   {
 *     key: '2026-11', y: 2026, m: 11,
 *     state: 'ok'（出せる）| 'まだ'（翌月1日以後に出した一覧がない・今月）| '入れる前'（仕組みを入れる前の月）,
 *     startDay: 入れた月なら数え始めた日（'2026-12-17'）。ほかは '',
 *     sales: 売上（円）, roomNights: 室泊（客室×泊数）, bookings: 件数,
 *     bySite: [{name: サイト, amount, count}]（額の多い順に8つまで。残りは「ほか」にまとめて最後。サイトの欄が空の行は「サイト名なし」）,
 *     byTou: [{name: 棟, amount, count}]（部屋シートの順。reader を渡したときは8棟とも出す）,
 *     unknownTou: {amount, count}（棟が分からない。byTou を全部足して unknownTou を足すと sales）,
 *     unknownStatus: 知らない状態の件数（売上に入れない）,
 *     directRows: サイトが電話などの言葉と全部同じ行の件数（売上に入れない。サイトの欄が空の行は売上に入れる）,
 *     files: 本数, expected: 本数の設定（なければ 0）, short: 本数が設定より少ないか,
 *     fileDays: [{issued: 出した日, added: ドライブに入った日}]（使った一覧。中身が同じ物は1つ。出した日の順）,
 *     earlyFiles: 月末より前に出したので使わなかった一覧の数（今月とその先の月は数えない）,
 *     badRows: 使った一覧の読めなかった行の数（月の分からない行は、その一覧を使った月のどれにも数える）,
 *     noTimeRows: 予約番号がなく予約日に時刻もないので、まとめずに数えた行の数
 *   }
 *   同じ一覧を2回入れたとき（中身が同じ物）は、本数も行も1本の分だけ数える。
 */
var YSales = (function () {
  var VERSION = '2';  // 読み方の版。読み方を変えたら上げる（読み直しの印が変わる）。2: 「12.000」を読まない・列が1つ欠けた行を読まない（12/9 夜）
  // 設定「予約者一覧の部屋タイプ（棟の名前がないもの）」の初めの値。1行に「部屋タイプ=棟」。Booking.com の5つは「部屋」シートの別名に置く（12/9）
  var TABLE_DEFAULT = 'Private Vacation Home, DOU=桐\nPrivate Vacation Home, Wakagusa, Non Smoking=若草';
  var HEAD_ROWS = 5;
  // 見出しの名前（全部同じときだけ当てる。先にあるほど優先）
  var HEAD = {
    checkin: ['チェックイン日', 'チェックイン', '到着日', '宿泊日', '宿泊開始日'],
    checkout: ['チェックアウト日', 'チェックアウト', '出発日'],
    nights: ['泊数', '宿泊数'],
    rooms: ['客室', '客室数', '室数', '部屋数'],
    roomType: ['部屋タイプ', '客室タイプ', '部屋名', '客室名'],
    status: ['状態', '予約状態', 'ステータス'],
    amount: ['宿泊支払額'],
    site: ['サイト', '予約サイト', 'サイト名'],
    number: ['予約番号', '予約ID', '予約No', '予約コード'],
    booked: ['予約日', '予約日時', '予約受付日時', '受付日時'],
    updated: ['更新日', '更新日時', '最終更新日時']
  };
  var NEED = [['checkin', 'チェックイン日'], ['stay', '泊数かチェックアウト日'], ['roomType', '部屋タイプ'], ['status', '状態'], ['amount', '宿泊支払額'], ['site', 'サイト']];
  // この言葉を含む見出しの列は、どの項目にも当てない（照合の道具 仮想試験運用/tools/uriage_kakunin.py と同じ言葉）
  var PERSONAL = ['氏名', '名前', 'フリガナ', 'ふりがな', '住所', '郵便', '電話', 'メール', 'mail'];
  var CANCEL = /キャンセル|取消|取り消|cancel/i;
  var ACTIVE = ['予約', '予約変更', '変更', '確定', '予約確定', '新規'];
  var MAX_NIGHTS = 60;   // これより多い泊数は読めない（日付などが入った欄を泊数にしない）
  var SITE_MAX = 8;      // 月の数に名前を持つサイトの数。残りは「ほか」（人の名前などが入っても広がらないように）
  var NO_SITE = 'サイト名なし';
  var JST_MS = 9 * 3600000;  // 日本は夏時間がないので、世界標準時に9時間を足すと東京の時刻
  // 「2026/10/1 10:00:30」「2026-10-01T10:00」「2026年10月1日 10時00分」。秒は見ない
  var DATE_RE = /^(\d{4})\s*[\/\-.年]\s*(\d{1,2})\s*[\/\-.月]\s*(\d{1,2})(?:\s*日)?(?:[\sT]+(\d{1,2})\s*[:時]\s*(\d{2}))?/;

  function str(v) { return String(v === null || v === undefined ? '' : v); }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function unique(arr) { return arr.filter(function (x, i, a) { return a.indexOf(x) === i; }); }
  function isBlank(v) { return str(v).replace(/[\s　]+/g, '') === ''; }

  // ---- 金額・数・日付の読み方 ----

  /**
   * 金額を整数にする（「12,000」「12,000円」「¥12,000」「１２，０００」「12000（税込）」）。
   * 空か読めなければ null（どちらかは isBlank で見分ける）。「1,2000」「1万2千円」のような書き方は読まない。
   * 「12.000」「1.500円」（3桁ごとの区切りに点を打った形）も読まない（12円にしない。12/9 夜）。
   * iPhone の数字のキーには「.」があるので打ち間違いがありうる。読めない言葉として残れば「料金が数字で読めない」に出て気づける
   */
  function yen(v) {
    if (typeof v === 'number') return isFinite(v) ? Math.round(v) : null;
    if (isBlank(v)) return null;
    var s = YDates.nfkc(v).replace(/[\s　]+/g, '');
    var q = /^="(.*)"$/.exec(s);
    if (q) s = q[1];
    // シフト JIS の円の記号は「\」で読めることがある
    var m = /^([-−])?[¥\\]?(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(?:円|-)?(?:\(税込\)|税込)?$/.exec(s);
    if (!m) return null;
    if (m[3] && /^\.\d{3}$/.test(m[3]) && /^\d{1,3}$/.test(m[2])) return null;
    var n = Math.round(Number(m[2].replace(/,/g, '') + (m[3] || '')));
    return m[1] ? -n : n;
  }

  var PRICE_MAX = 30;  // 料金が数字で読めないとき、台帳に残す字数

  /**
   * 台帳の「予約時の金額」に入れる値（フォームの料金と、【要確認】から✓で登録したときの金額。12/9 夜にそろえた）。
   * 空なら null。数字で読めれば整数。読めなければ元の言葉を30字まで（売上では「料金が数字で読めない電話など」に数える）
   */
  function priceOf(v) {
    if (typeof v === 'number') return isFinite(v) ? Math.round(v) : null;
    if (isBlank(v)) return null;
    var n = yen(v);
    return n !== null ? n : String(v).trim().slice(0, PRICE_MAX);
  }

  /** 「1泊2日」「2室」「3名」の最初の数（「1泊2日」を12泊にしない）。読めなければ null */
  function countOf(v) {
    if (typeof v === 'number') return isFinite(v) ? Math.floor(v) : null;
    var m = /\d+/.exec(YDates.nfkc(str(v)));
    return m ? Number(m[0]) : null;
  }

  /** 日付と時刻（分まで）。返り値: {day: 'YYYY-MM-DD', stamp: 'YYYY-MM-DD HH:MM'（時刻がなければ日付だけ）, time: 時刻があるか}。読めなければ空 */
  function stampText(v) {
    var s = YDates.nfkc(str(v)).trim();
    var m = DATE_RE.exec(s), y, mo, d, h = null, mi = null;
    if (m) {
      y = +m[1]; mo = +m[2]; d = +m[3];
      if (m[4] !== undefined) { h = +m[4]; mi = +m[5]; }
    } else {
      m = /^(\d{4})(\d{2})(\d{2})(?!\d)/.exec(s);
      if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; }
    }
    if (!m || !YDates.isValid(y, mo, d)) return { day: '', stamp: '', time: false };
    var day = YDates.ymd(y, mo, d);
    var time = h !== null && h <= 23 && mi <= 59;
    return { day: day, stamp: time ? day + ' ' + pad2(h) + ':' + pad2(mi) : day, time: time };
  }

  /** 時刻をミリ秒にする（ミリ秒・Date・「2026-12-03T01:00:00Z」の形）。ほかの形は NaN */
  function msOf(v) {
    if (v === null || v === undefined || v === '') return NaN;
    if (typeof v === 'number') return v;
    if (typeof v.getTime === 'function') return v.getTime();
    var s = str(v).trim();
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s) && /(Z|[+\-]\d{2}:?\d{2})$/i.test(s)) return Date.parse(s);
    return NaN;
  }

  /** 並べ替えに使う東京の時刻の文字（「2026-12-03 10:00:00」）。「2026-12-03 10:00」の形はそのまま。読めなければ空 */
  function stampOf(v) {
    var ms = msOf(v);
    if (isFinite(ms)) {
      var t = new Date(ms + JST_MS);
      return YDates.ymd(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()) + ' ' + pad2(t.getUTCHours()) + ':' + pad2(t.getUTCMinutes()) + ':' + pad2(t.getUTCSeconds());
    }
    return stampText(v).stamp;
  }
  function dayOf(v) { return stampOf(v).slice(0, 10); }

  /**
   * 知らせに出す言葉（URL・メールアドレス・長い数字を伏せて30字で切る。src/gas_sheets.js の safeText と同じ働き）。
   * 先に200字で切ってから伏せる（長い字で遅くならないように）。全角の「＠」と数字・数字の間の空白（「090 1234 5678」）も伏せる。
   * 2回通しても同じ言葉になる（伏せた印の全角のかっこは変えない）
   */
  function safeText(s) {
    return str(s).slice(0, 200)
      .replace(/[０-９＠－]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xfee0); })
      .replace(/https?:\/\/\S*/gi, '（URL）')
      .replace(/\S+@\S+/g, '（アドレス）')
      .replace(/[0-9](?:[0-9\-ー‐−]|[ 　](?=[0-9])){6,}/g, '（数字）')
      .slice(0, 30);
  }

  /** 読み直すかを決める印に使う短い印（16字） */
  function hashOf(s) {
    s = str(s);
    var h1 = 0x811c9dc5, h2 = 0x9747b28c;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 16777619);
      h2 = Math.imul(h2 ^ c, 0x5bd1e995);
      h2 ^= h2 >>> 15;
    }
    return ('0000000' + (h1 >>> 0).toString(16)).slice(-8) + ('0000000' + (h2 >>> 0).toString(16)).slice(-8);
  }

  // ---- 文字コードと CSV ----

  /**
   * バイトの並びの文字コード。返り値: 'UTF-8' か 'Shift_JIS'。
   * 先頭に UTF-8 の目印（BOM）があれば UTF-8。なければ UTF-8 として正しい並びかを見て、だめならシフト JIS。
   * Apps Script のバイトは -128〜127 で来るので、0〜255 に直して見る
   */
  function encodingOf(bytes) {
    var n = bytes ? bytes.length : 0;
    var b = function (i) { return bytes[i] & 0xff; };
    if (n >= 3 && b(0) === 0xef && b(1) === 0xbb && b(2) === 0xbf) return 'UTF-8';
    var i = 0;
    while (i < n) {
      var c = b(i);
      if (c < 0x80) { i += 1; continue; }
      var need, lo = 0x80, hi = 0xbf;
      if (c >= 0xc2 && c <= 0xdf) need = 1;
      else if (c === 0xe0) { need = 2; lo = 0xa0; }
      else if ((c >= 0xe1 && c <= 0xec) || c === 0xee || c === 0xef) need = 2;
      else if (c === 0xed) { need = 2; hi = 0x9f; }
      else if (c === 0xf0) { need = 3; lo = 0x90; }
      else if (c >= 0xf1 && c <= 0xf3) need = 3;
      else if (c === 0xf4) { need = 3; hi = 0x8f; }
      else return 'Shift_JIS';
      if (i + need >= n) return 'Shift_JIS';  // 終わりで切れている
      for (var k = 1; k <= need; k++) {
        var x = b(i + k);
        var l = k === 1 ? lo : 0x80, h = k === 1 ? hi : 0xbf;
        if (x < l || x > h) return 'Shift_JIS';
      }
      i += need + 1;
    }
    return 'UTF-8';
  }

  /**
   * CSV の文字を行の並びにする（引用符・「""」・引用符の中の改行に対応。先頭の BOM は外す）。
   * 返り値: {rows: 行の並び, odd: 行ごとに、引用符が崩れていたか（閉じた引用符のすぐあとが区切りでない・閉じないまま終わった）}
   */
  function parseTable(text) {
    var s = str(text);
    if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
    var rows = [], odd = [], row = [], field = '', quoted = false, broken = false, i = 0, n = s.length;
    var endRow = function () { row.push(field); rows.push(row); odd.push(broken); row = []; field = ''; broken = false; };
    while (i < n) {
      var ch = s.charAt(i);
      if (quoted) {
        if (ch === '"') {
          if (s.charAt(i + 1) === '"') { field += '"'; i += 2; continue; }
          quoted = false;
          // 閉じた引用符のすぐあとが区切りでない（閉じていない引用符が、次の引用符まで飲み込んだ形）
          var next = s.charAt(i + 1);
          if (i + 1 < n && next !== ',' && next !== '\r' && next !== '\n') broken = true;
        } else {
          field += ch;
        }
        i += 1;
        continue;
      }
      if (ch === '"' && field === '') { quoted = true; i += 1; continue; }
      if (ch === ',') { row.push(field); field = ''; i += 1; continue; }
      if (ch === '\r' || ch === '\n') {
        endRow();
        i += ch === '\r' && s.charAt(i + 1) === '\n' ? 2 : 1;
        continue;
      }
      field += ch;
      i += 1;
    }
    if (quoted) broken = true;  // 引用符が閉じないまま終わった
    if (field !== '' || row.length || quoted) endRow();
    return { rows: rows, odd: odd };
  }

  /** CSV の文字を行の並びにする（parseTable の行だけ） */
  function parseCsv(text) { return parseTable(text).rows; }

  /** 終わりの空欄を除いた列の数 */
  function filledWidth(cells) {
    var n = (cells || []).length;
    while (n > 0 && isBlank(cells[n - 1])) n -= 1;
    return n;
  }

  /** 行の文の、字のある行の数（引用符の中の改行で、次の行まで飲み込んだ行の数を数える） */
  function linesIn(cells) {
    var n = 0;
    cells.join(',').split(/\r\n|\r|\n/).forEach(function (seg) { if (seg.replace(/[\s　,"]+/g, '') !== '') n += 1; });
    return n || 1;
  }

  /**
   * 行の列の数が見出しと合うか（12/9）。見出しと行の終わりの空欄は数えない（終わりの「,」の数だけ違う一覧も読む）。
   * - 終わりの空欄を除いて、見出しより列が多い行は合わない（1列ずれた行）
   * - 引用符が崩れて、セルに改行が入った行は合わない（次の行まで飲み込んだ行。列の数がたまたま見出しと同じでも）
   * - 列の数が見出しと違う行は、どのセルにも改行がなく、引用符も崩れていないときだけ合うとみなす（終わりの空欄が落ちた・足された）
   * width: 見出しの列の数, used: 見出しの終わりの空欄を除いた列の数, odd: 引用符が崩れていたか（parseTable の odd）。
   * 返り値: {ok, check: 列の数が見出しと違うので、日付の欄も確かめるか, count: 合わないときに読めない行として数える数}
   */
  function rowFits(cells, width, used, odd) {
    var v = cells || [];
    var breaks = v.some(function (c) { return /[\r\n]/.test(str(c)); });
    var count = breaks ? linesIn(v) : 1;
    if (filledWidth(v) > used) return { ok: false, check: false, count: count };
    if (breaks && odd) return { ok: false, check: false, count: count };
    if (v.length !== width && v.length !== used && (breaks || odd)) return { ok: false, check: false, count: count };
    return { ok: true, check: v.length !== used, count: 1 };
  }

  // ---- 見出しと行 ----

  function headKey(s) { return YDates.nfkc(str(s)).replace(/[\s　]+/g, '').toLowerCase(); }

  /** お名前・住所・電話・メールの列か（見出しで見る） */
  function isPersonal(h) {
    var k = headKey(h);
    return !!k && PERSONAL.some(function (w) { return k.indexOf(w) >= 0; });
  }

  /**
   * 見出しの行を探して、項目ごとの列の位置を決める（上から5行まで。名前が全部同じ列だけ）。
   * 返り値: {ok, line: 見出しの行（1から）, col: {checkin: 列の位置, ...}, missing: 欠けた列の名前, width: 見出しの列の数, personal: 当てなかった列}
   */
  function columnsOf(table) {
    var best = null, bestFound = -1;
    for (var i = 0; i < (table || []).length && i < HEAD_ROWS; i++) {
      var cells = table[i] || [];
      var keys = cells.map(headKey);
      var col = {}, used = {}, personal = [];
      cells.forEach(function (c, j) { if (isPersonal(c)) { used[j] = true; personal.push(j); } });
      Object.keys(HEAD).forEach(function (f) {
        HEAD[f].some(function (name) {
          var want = headKey(name);
          for (var j = 0; j < keys.length; j++) {
            if (!used[j] && keys[j] === want) { col[f] = j; used[j] = true; return true; }
          }
          return false;
        });
      });
      var missing = NEED.filter(function (x) {
        return x[0] === 'stay' ? col.nights === undefined && col.checkout === undefined : col[x[0]] === undefined;
      }).map(function (x) { return x[1]; });
      var cand = { ok: !missing.length, line: i + 1, col: col, missing: missing, width: cells.length, personal: personal };
      if (cand.ok) return cand;
      var found = Object.keys(col).length;
      if (found > bestFound) { best = cand; bestFound = found; }
    }
    return best || { ok: false, line: 0, col: {}, missing: NEED.map(function (x) { return x[1]; }), width: 0, personal: [] };
  }

  /** セルの文字（Excel の「="0123"」の形は中だけ） */
  function cellOf(v) {
    var s = str(v).trim();
    var q = /^="(.*)"$/.exec(s);
    return q ? q[1] : s;
  }

  /** 予約番号の比べる形。空・Excel で崩れた番号（「1.2E+13」）・短すぎる番号は ''。数字だけの番号は頭の0を落とす（Excel で落ちても同じにする） */
  function numberKeyOf(v) {
    var s = YDates.nfkc(str(v)).replace(/[\s　]+/g, '').toLowerCase();
    if (!s || /^\d+(\.\d+)?e[+\-]?\d+$/.test(s)) return '';
    s = s.replace(/[^0-9a-z]/g, '');
    if (/^\d+$/.test(s)) s = s.replace(/^0+(?=\d)/, '');
    return s.length >= 4 ? s : '';
  }

  /** 部屋タイプの表で比べる形（全角と半角・大文字と小文字をそろえ、空白を除く） */
  function tableKey(s) { return YDates.nfkc(str(s)).toLowerCase().replace(/[\s　]+/g, ''); }

  /**
   * 見出しの下の行を読む。読めない行は problems に「何行目・なぜ」だけを書く（セルの中身は書かない）。
   * 列の数が見出しと合わない行（rowFits）・チェックイン日・泊数（かチェックアウト日）が読めない行・取消でないのに宿泊支払額が読めない行・
   * 泊数が60泊より多い行・客室が部屋の数より多い行は数えない。列の数が見出しと違うのに合うとみなした行は、予約日と更新日が日付かも見る（ずれた行を読まない）。
   * odd: 行ごとに引用符が崩れていたか（parseTable の odd。渡さなければ崩れていないとみなす）。
   * 返り値: {rows: [行], problems: [{file, line, why, month, count}], empty: 予約の行がないか}
   * 行: {fileKey, line, site, siteKey, direct, numberKey, checkin, nights, rooms, roomType, roomTypeKey,
   *      status: 'active'|'cancel'|'unknown', statusText, amount, booked, bookedHasTime, updated, tou, touWhy}
   * 部屋タイプと状態の言葉は、行にも safeText を通してから入れる（比べる形は印にする）。セルの中身をそのまま持たない
   */
  function rowsOf(table, cols, reader, file, odd) {
    reader = reader || readerOf([], '');
    file = file || {};
    odd = odd || [];
    var col = cols.col, out = { rows: [], problems: [], empty: true };
    var used = filledWidth(table[cols.line - 1] || []);
    var maxRooms = reader.index.length || 9;
    for (var i = cols.line; i < table.length; i++) {
      var v = table[i];
      if (!v || v.every(isBlank)) continue;
      out.empty = false;
      var line = i + 1;
      var bad = function (why, ci, count) { out.problems.push({ file: str(file.name), line: line, why: why, month: ci ? ci.slice(0, 7) : '', count: count || 1 }); };
      var fit = rowFits(v, cols.width, used, !!odd[i]);
      if (!fit.ok) { bad('列の数が違います', '', fit.count); continue; }
      var cell = function (f) { return col[f] === undefined ? '' : cellOf(v[col[f]]); };
      var notDate = function (f) { return !isBlank(cell(f)) && !stampText(cell(f)).day; };
      if (fit.check && (notDate('booked') || notDate('updated'))) { bad('列の数が違います'); continue; }
      var ci = stampText(cell('checkin')).day;
      if (!ci) { bad('チェックイン日が読めません'); continue; }
      // 部屋タイプかサイトの欄に日付がある行は、真ん中の列が欠けて右の列がずれた行（12/9 夜。チェックイン日が読めない行は今までどおりその言葉で知らせる）。
      // 更新日が空だと予約日と更新日の欄は空か日付になり、上の見方では通ってしまう（終わりに「,」が1つ多いと列の数も見出しと同じになる）。
      // ずれたまま読むと、ポイントの欄の数を宿泊支払額として黙って数えるので読まない
      var isDate = function (f) { return !isBlank(cell(f)) && !!stampText(cell(f)).day; };
      if (isDate('roomType') || isDate('site')) { bad('列の数が違います', ci); continue; }
      var nights = col.nights !== undefined ? countOf(cell('nights')) : null;
      if (!(nights >= 1 && nights <= MAX_NIGHTS)) nights = null;
      var co = nights ? YDates.addDays(ci, nights) : null;
      if (!co && col.checkout !== undefined) {
        co = stampText(cell('checkout')).day || null;
        nights = co ? YDates.diffDays(ci, co) : null;
        if (!(nights >= 1 && nights <= MAX_NIGHTS)) co = null;
      }
      if (!co) { bad(col.nights !== undefined ? '泊数が読めません' : 'チェックアウト日が読めません', ci); continue; }
      var statusText = YDates.nfkc(cell('status')).trim();
      var status = CANCEL.test(statusText) ? 'cancel' : ACTIVE.indexOf(statusText.replace(/[\s　]+/g, '')) >= 0 ? 'active' : 'unknown';
      var amount = yen(cell('amount'));
      if (status !== 'cancel' && amount === null) { bad('宿泊支払額が読めません', ci); continue; }
      // 客室は「2室」の数。空か数がなければ1室。部屋の数より多ければ（日付などが入った欄）読めない行にする
      var rooms = countOf(cell('rooms'));
      if (rooms !== null && rooms > maxRooms) { bad('客室の数が読めません', ci); continue; }
      if (!(rooms >= 1)) rooms = 1;
      var site = YDates.nfkc(cell('site')).replace(/[\s　]+/g, ' ').trim();
      var roomType = cell('roomType');
      var booked = stampText(cell('booked'));
      var t = touOf(roomType, rooms, reader);
      out.rows.push({
        fileKey: str(file.key), line: line,
        // 電話などに数えないのは、サイトが電話などの言葉と全部同じ行だけ（空のサイトは予約サイトの売上に入れる。12/9 見直し）
        site: site, siteKey: headKey(site), direct: !!site && YLedger.isDirect(site),
        numberKey: numberKeyOf(cell('number')),
        checkin: ci, nights: nights, rooms: rooms,
        roomType: safeText(roomType), roomTypeKey: hashOf(tableKey(roomType)),
        status: status, statusText: safeText(statusText), amount: amount,
        booked: booked.stamp, bookedHasTime: booked.time,
        updated: stampText(cell('updated')).stamp,
        tou: t.tou, touWhy: t.why
      });
    }
    return out;
  }

  /** 「12行目」。飲み込んだ行があれば「4行目から48行分」 */
  function whereText(p) { return p.line + '行目' + (p.count > 1 ? 'から' + p.count + '行分' : ''); }

  /** 「◯◯.csv の12行目: 列の数が違います」 */
  function problemText(p) { return str(p.file) + ' の' + whereText(p) + ': ' + p.why; }

  // ---- 棟 ----

  /** 組の部屋（しおⅠ・しおⅡ）の名前から番号を除いた名前（「しお」） */
  function stemName(name) {
    var s = YDates.nfkc(str(name)).replace(/[\s　]*(\d+|[ivx]+)$/i, '').trim();
    return s || str(name);
  }

  /** 棟の一覧（部屋シートの順。組の部屋は1つの棟）。返り値: [{name, ids, group}] */
  function tousOf(index) {
    var groupOf = {};
    YRooms.groupsOf(index).forEach(function (g) { g.ids.forEach(function (id) { if (!groupOf[id]) groupOf[id] = g; }); });
    var out = [], byName = {};
    index.forEach(function (r) {
      var g = groupOf[r.id];
      var name = g ? stemName((index.filter(function (x) { return x.id === g.ids[0]; })[0] || r).name) : r.name;
      if (byName[name]) { byName[name].ids.push(r.id); return; }
      byName[name] = { name: name, ids: [r.id], group: !!g };
      out.push(byName[name]);
    });
    return out;
  }

  /** 表の右側の言葉（棟の名前・部屋の名前・別名）を棟にする。決まらなければ null */
  function touOfWord(word, reader) {
    var n = YRooms.norm(word);
    if (!n) return null;
    for (var i = 0; i < reader.tous.length; i++) if (YRooms.norm(reader.tous[i].name) === n) return reader.tous[i].name;
    var names = unique(reader.index.filter(function (r) { return r.aliases.indexOf(n) >= 0; }).map(function (r) { return reader.touOfId[r.id]; }));
    return names.length === 1 ? names[0] : null;
  }

  /**
   * 読むための用意（部屋の索引・棟の一覧・部屋タイプの表）。table は設定の文字（1行に「部屋タイプ=棟」）。undefined なら初めの値。
   * 返り値: {index, tous, touOfId, table: {比べる形: 棟}, tableBad: 読めなかった表の行（safeText 済み）, memo: 決めた棟の覚え（touOf が使う）}
   */
  function readerOf(rooms, table) {
    var index = YRooms.buildIndex(rooms || []);
    var tous = tousOf(index);
    var touOfId = {};
    tous.forEach(function (t) { t.ids.forEach(function (id) { touOfId[id] = t.name; }); });
    var reader = { index: index, tous: tous, touOfId: touOfId, table: {}, tableBad: [], memo: {} };
    str(table === undefined || table === null ? TABLE_DEFAULT : table).split(/\r\n|\r|\n/).forEach(function (lineText) {
      var s = YDates.nfkc(lineText).trim();
      if (!s) return;
      var at = s.lastIndexOf('=');
      var name = at > 0 ? s.slice(0, at).trim() : '';
      var tou = at > 0 ? touOfWord(s.slice(at + 1), reader) : null;
      if (!name || !tou) { reader.tableBad.push(safeText(s)); return; }
      reader.table[tableKey(name)] = tou;
    });
    return reader;
  }

  function touNamed(reader, name) { return reader.tous.filter(function (t) { return t.name === name; })[0]; }

  /**
   * 部屋タイプと客室の数から棟を決める（2章の棟の決め方）。返り値: {tou: 棟の名前（分からなければ null）, why}
   * 1) 部屋シートの名前・別名（YRooms.match）。2つ以上の棟に当たる・普通の棟の名前としおの言葉が両方ある → 分からない（2棟以上）
   * 2) 名前がなければ設定の表（全体が同じとき）
   * 3) 客室が2以上: しおの言葉があってしおの部屋の数と同じならしお（しお2室）。ほかは分からない。
   *    ぴったりだけの名前（YRooms.match の by が 'exact'）と表で決まった部屋タイプは、しおでも決めない
   * 同じ部屋タイプと客室の数は、reader に覚えて決め直さない（1万行の一覧でも遅くならないように）
   */
  function touOf(roomType, roomCount, reader) {
    reader = reader || readerOf([], '');
    var text = str(roomType).trim();
    var count = roomCount >= 1 ? roomCount : 1;
    var memo = reader.memo, k = 'k' + count + '|' + text;
    var t = memo && Object.prototype.hasOwnProperty.call(memo, k) ? memo[k] : decideTou(text, count, reader);
    if (memo) memo[k] = t;
    return { tou: t.tou, why: t.why };
  }

  function decideTou(text, count, reader) {
    if (!text) return { tou: null, why: '部屋タイプが空' };
    var m = YRooms.match(text, null, reader.index);
    var ids = m.status === 'none' ? [] : (m.ids && m.ids.length ? m.ids : (m.id ? [m.id] : []));
    var names = unique(ids.map(function (id) { return reader.touOfId[id]; }).filter(function (x) { return x; }));
    if (names.length > 1) return { tou: null, why: '2棟以上' };
    if (names.length === 1) {
      var t = touNamed(reader, names[0]);
      // 今の YRooms.match は普通の棟に当たると組を見ないので、しおの言葉がここで落ちないように見る
      var g = t.group ? null : YRooms.groupHit(text, reader.index);
      if (g && reader.touOfId[g[0]] !== t.name) return { tou: null, why: '2棟以上' };
      var exact = m.by === 'exact';
      if (count >= 2) {
        if (t.group && !exact && count === t.ids.length) return { tou: t.name, why: t.name + count + '室' };
        return { tou: null, why: '客室' + count + '室' };
      }
      return { tou: t.name, why: exact ? 'ぴったりの名前' : '名前' };
    }
    var hit = reader.table[tableKey(text)];
    if (hit) return count >= 2 ? { tou: null, why: '客室' + count + '室' } : { tou: hit, why: '表' };
    return { tou: null, why: '名前がない' };
  }

  // ---- 1本の一覧 ----

  /** 出した日（ファイル名の 予約者一覧_YYYYMMDD。なければドライブに入った日） */
  function issuedOf(file) {
    var m = /予約者一覧_?(\d{4})(\d{2})(\d{2})/.exec(YDates.nfkc(str(file.name)));
    if (m && YDates.isValid(+m[1], +m[2], +m[3])) return { day: YDates.ymd(+m[1], +m[2], +m[3]), by: 'name' };
    return { day: dayOf(file.created), by: 'added' };
  }

  /** 中身の印（使う列だけから作る。同じ一覧を2回入れたら同じ印） */
  function contentOf(table, cols) {
    var fields = Object.keys(cols.col).sort();
    var parts = [];
    for (var i = cols.line; i < table.length; i++) {
      var v = table[i];
      if (!v || v.every(isBlank)) continue;
      parts.push(fields.map(function (f) { return cellOf(v[cols.col[f]]); }).join('\u0001'));
    }
    return hashOf(parts.join('\u0002'));
  }

  /**
   * 1本の一覧を読む（形は頭のコメント）。例外は出さない。
   * 読めない一覧（ok が false）: 中身がない・見出しが見つからない（要る6列が1つもない。文字コードを読み違えた一覧も）・要る列が欠けている・
   * 見出しの下に行があるのに1行も読めない（why に初めの読めない行の「何行目・なぜ」を書く）
   */
  function readFile(text, file, reader) {
    file = file || {};
    var name = str(file.name);
    var issued = issuedOf(file);
    var out = {
      id: str(file.id), name: name, key: str(file.id) || name, issued: issued.day, issuedBy: issued.by,
      added: dayOf(file.created), updated: stampOf(file.updated),
      ok: false, why: '', headerLine: 0, empty: false, rows: [], problems: [], contentKey: ''
    };
    var parsed = parseTable(text);
    var table = parsed.rows;
    if (!table.some(function (r) { return !r.every(isBlank); })) { out.why = '中身がありません'; return out; }
    var cols = columnsOf(table);
    if (!cols.ok) {
      out.why = cols.missing.length === NEED.length ? '見出しが見つかりません（文字コードか形の違う一覧かもしれません）'
        : '見出しに ' + cols.missing.join('・') + ' がありません';
      return out;
    }
    var r = rowsOf(table, cols, reader, out, parsed.odd);
    out.headerLine = cols.line;
    out.problems = r.problems;
    out.empty = r.empty;
    if (!r.empty && !r.rows.length) {
      var p = r.problems[0];
      out.why = '見出しの下の行が1つも読めません' + (p ? '（' + whereText(p) + ': ' + p.why + ' など）' : '');
      return out;
    }
    out.ok = true;
    out.rows = r.rows;
    out.contentKey = contentOf(table, cols);
    return out;
  }

  // ---- 同じ予約 ----

  /** b が a より新しいか。あとで出した一覧を正とする。同じ日に出した一覧どうしは行の更新日の新しい方（空は古い）、同じならドライブの更新時刻 */
  function newer(a, b, files) {
    var fa = files[a.fileKey] || {}, fb = files[b.fileKey] || {};
    var ia = str(fa.issued), ib = str(fb.issued);
    if (ia !== ib) return ib > ia;
    if ((a.updated || b.updated) && a.updated !== b.updated) return b.updated > a.updated;
    var ua = str(fa.updated), ub = str(fb.updated);
    if (ua !== ub) return ub > ua;
    if (a.fileKey !== b.fileKey) return b.fileKey > a.fileKey;
    return b.line > a.line;
  }

  function rowContent(r) { return [r.status, r.checkin, r.nights, r.rooms, r.roomTypeKey, r.amount, r.siteKey].join('|'); }

  /** 番号のない行で比べる形（サイト・チェックイン日・泊数・部屋タイプ・予約日（分まで））。予約日に時刻がなければ '' */
  function looseKey(r) { return r.bookedHasTime ? ['k', r.siteKey, r.checkin, r.nights, r.roomTypeKey, r.booked].join('|') : ''; }

  /**
   * 同じ予約が2回以上出た行を1つにする（一番新しい状態を残す）。files: {fileKey: readFile の返り値}
   * - 予約番号があれば「サイト＋予約番号」で1つ（部屋タイプは見ない。部屋を変えた予約を前と後の2件にしない）
   * - 番号が空か崩れた行は、別のファイルに出たときだけ、サイト・チェックイン日・泊数・部屋タイプ・予約日（分まで）が同じなら1つ。
   *   別のファイルの番号のある行とこの形が同じなら、その予約にまとめる（Excel で番号だけ崩れた一覧と、元の一覧）。
   *   同じファイルの中ではまとめない（しおは同じ部屋タイプで1日2棟売っている）。予約日に時刻がない行はまとめない
   * 返り値: {rows: 残した行, dropped: 外した行の数, changed: 中身が違った組の数}
   */
  function dedup(rows, files) {
    files = files || {};
    var groups = {}, order = [], loose = [];
    (rows || []).forEach(function (r) {
      if (!r.numberKey) { loose.push(r); return; }
      var k = 'n|' + r.siteKey + '|' + r.numberKey;
      if (!groups[k]) { groups[k] = []; order.push(k); }
      groups[k].push(r);
    });
    var byLoose = {};
    order.forEach(function (k) {
      groups[k].forEach(function (r) { var a = looseKey(r); if (a) (byLoose[a] = byLoose[a] || {})[k] = true; });
    });
    var attach = [], rest = [], per = {};
    loose.forEach(function (r) {
      var a = looseKey(r);
      var ks = a && byLoose[a] ? Object.keys(byLoose[a]).filter(function (k) {
        return !groups[k].some(function (x) { return x.fileKey === r.fileKey; });
      }) : [];
      if (ks.length === 1) {
        attach.push({ k: ks[0], r: r });
        per[ks[0] + '|' + r.fileKey] = (per[ks[0] + '|' + r.fileKey] || 0) + 1;
      } else {
        rest.push(r);
      }
    });
    // 同じファイルの2行が同じ予約にまとまりそうなときは、別の予約とみなしてまとめない
    attach.forEach(function (x) { if (per[x.k + '|' + x.r.fileKey] === 1) groups[x.k].push(x.r); else rest.push(x.r); });
    var lists = order.map(function (k) { return groups[k]; });
    var kept = [], slots = {}, slotOrder = [];
    rest.forEach(function (r) {
      var a = looseKey(r);
      if (!a) { kept.push(r); return; }
      if (!slots[a]) { slots[a] = { keys: [], by: {} }; slotOrder.push(a); }
      var s = slots[a];
      if (!s.by[r.fileKey]) { s.by[r.fileKey] = []; s.keys.push(r.fileKey); }
      s.by[r.fileKey].push(r);
    });
    // ファイルごとに行の順に並べ、i 番目どうしを同じ予約とみなす
    slotOrder.forEach(function (a) {
      var s = slots[a];
      var n = Math.max.apply(null, s.keys.map(function (fk) { return s.by[fk].length; }));
      for (var i = 0; i < n; i++) lists.push(s.keys.map(function (fk) { return s.by[fk][i]; }).filter(function (x) { return x; }));
    });
    var dropped = 0, changed = 0;
    lists.forEach(function (list) {
      var keep = list[0];
      list.forEach(function (r) { if (r !== keep && newer(keep, r, files)) keep = r; });
      dropped += list.length - 1;
      if (list.some(function (r) { return rowContent(r) !== rowContent(keep); })) changed += 1;
      kept.push(keep);
    });
    return { rows: kept, dropped: dropped, changed: changed };
  }

  // ---- 月 ----

  function monthKeyOf(y, m) { return y + '-' + pad2(m); }

  /** その日の前の月（'2026-12-03' → '2026-11'） */
  function prevMonthOf(ymd) {
    var p = YDates.parse(ymd);
    if (!p) return '';
    return p.m === 1 ? monthKeyOf(p.y - 1, 12) : monthKeyOf(p.y, p.m - 1);
  }

  /** 行のある月の一覧（'YYYY-MM' の古い順） */
  function monthKeys(files) {
    var seen = {};
    (files || []).forEach(function (f) { if (f && f.ok) f.rows.forEach(function (r) { seen[r.checkin.slice(0, 7)] = true; }); });
    return Object.keys(seen).sort();
  }

  function addTo(map, order, key, name, amount) {
    if (!map[key]) { map[key] = { name: name, amount: 0, count: 0 }; order.push(map[key]); }
    map[key].amount += amount;
    map[key].count += 1;
  }

  /** 中身が同じ一覧の組の印（行のない一覧は名前も見る。行のない一覧は契約が違っても中身が同じになるため） */
  function groupKeyOf(f) { return f.empty ? 'e|' + f.contentKey + '|' + f.name : 'c|' + f.contentKey; }

  /** a が b より新しい一覧か（出した日・ドライブの更新時刻・ID の順に比べる。並びが変わっても同じ1本を選ぶ） */
  function fresher(a, b) {
    var x = [str(a.issued), str(a.updated), str(a.key)], y = [str(b.issued), str(b.updated), str(b.key)];
    for (var i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] > y[i];
    return false;
  }

  /** 中身が同じ一覧は1本だけ残す（あとで出した方。12/9 見直し: 同じ一覧を2回入れても、番号も時刻もない行を重ねて数えない） */
  function onePerContent(files) {
    var seen = {}, out = [];
    files.forEach(function (f) {
      var g = groupKeyOf(f);
      if (!Object.prototype.hasOwnProperty.call(seen, g)) { seen[g] = f; out.push(f); return; }
      if (fresher(f, seen[g])) { out[out.indexOf(seen[g])] = f; seen[g] = f; }
    });
    return out;
  }

  /**
   * 1か月の売上（形は頭のコメント）。files は readFile の返り値の並び。
   * opts: {reader（棟の並び）, since（入れた日。入れた月は入れた日から）, expected（本数の設定）,
   *        today（今月とその先の月は出さない）, allFiles（照合のとき。翌月1日の決まりを外し、出した日にかかわらず全部の一覧を使う）}
   * - その月の売上は、翌月1日以後に出した一覧のうち、その月のチェックインの行で出す。同じ予約は一番新しい状態で数える
   * - 本数は、翌月1日以後に出した一覧のうちその月の行がある物の数（中身が同じ物は1本）。行のない一覧は出した日の前の月の1本
   * - 中身が同じ一覧は、行も1本の分だけ使う
   * - 月末より前に出した一覧はその月に使わず、earlyFiles に数える（今月とその先の月は、どの一覧も月末より前なので数えない）
   */
  function monthOf(files, y, m, opts) {
    opts = opts || {};
    var key = monthKeyOf(y, m);
    var range = YReports.monthRange(y, m, opts.since);
    var reader = opts.reader || null;
    var out = {
      key: key, y: y, m: m, state: 'まだ', startDay: range.startDay,
      sales: 0, roomNights: 0, bookings: 0, bySite: [],
      byTou: reader ? reader.tous.map(function (t) { return { name: t.name, amount: 0, count: 0 }; }) : [],
      unknownTou: { amount: 0, count: 0 }, unknownStatus: 0, directRows: 0,
      files: 0, expected: Number(opts.expected) || 0, short: false, fileDays: [], earlyFiles: 0, badRows: 0, noTimeRows: 0
    };
    if (range.before) { out.state = '入れる前'; return out; }
    var ok = (files || []).filter(function (f) { return f && f.ok; });
    var byKey = {};
    ok.forEach(function (f) { byKey[f.key] = f; });
    var inMonth = function (d) { return d >= range.first && d < range.end; };
    var hasRows = function (f) {
      return f.rows.some(function (r) { return inMonth(r.checkin); }) || f.problems.some(function (p) { return p.month === key; });
    };
    var thisMonth = YDates.isYmd(opts.today) ? opts.today.slice(0, 7) : '';
    var open = !(thisMonth && key >= thisMonth);
    var eligible = open ? ok.filter(function (f) { return opts.allFiles || f.issued >= range.end; }) : [];
    // 本数: その月の行がある一覧（中身が同じ物は1本）
    var used = onePerContent(eligible.filter(function (f) { return f.empty ? prevMonthOf(f.issued) === key : hasRows(f); }));
    out.files = used.length;
    out.fileDays = used.map(function (f) { return { issued: f.issued, added: f.added }; }).sort(function (a, b) {
      return a.issued + a.added < b.issued + b.added ? -1 : a.issued + a.added > b.issued + b.added ? 1 : 0;
    });
    if (!opts.allFiles && open) {
      var usedContent = {}, early = {};
      used.forEach(function (f) { if (!f.empty) usedContent[f.contentKey] = true; });
      ok.forEach(function (f) {
        if (f.issued < range.end && !f.empty && hasRows(f) && !usedContent[f.contentKey]) early[f.contentKey] = true;
      });
      out.earlyFiles = Object.keys(early).length;
    }
    used.forEach(function (f) {
      f.problems.forEach(function (p) { if (p.month === key || !p.month) out.badRows += p.count > 1 ? p.count : 1; });
    });
    // 行: 使える一覧の行（中身が同じ一覧は1本の分だけ）を、同じ予約を1つにしてから数える
    var rows = [];
    onePerContent(eligible).forEach(function (f) { rows = rows.concat(f.rows); });
    var kept = dedup(rows, byKey).rows;
    var sites = {}, siteList = [], tous = {}, touList = [];
    out.byTou.forEach(function (t) { tous[t.name] = t; touList.push(t); });
    kept.forEach(function (r) {
      if (r.checkin < range.from || r.checkin >= range.end) return;
      if (r.status === 'cancel') return;
      if (r.direct) { out.directRows += 1; return; }
      if (r.status === 'unknown') { out.unknownStatus += 1; return; }
      out.bookings += 1;
      out.sales += r.amount;
      out.roomNights += r.rooms * r.nights;
      addTo(sites, siteList, 's|' + r.siteKey, r.site ? safeText(r.site) : NO_SITE, r.amount);
      if (r.tou) addTo(tous, touList, r.tou, r.tou, r.amount);
      else { out.unknownTou.amount += r.amount; out.unknownTou.count += 1; }
      if (!r.numberKey && !r.bookedHasTime) out.noTimeRows += 1;
    });
    siteList.sort(function (a, b) { return b.amount - a.amount || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0); });
    // 名前を持つサイトは8つまで。残りは「ほか」にまとめる（セルの言葉が広がらないように・プロパティに入るように）
    if (siteList.length > SITE_MAX) {
      var rest = siteList.slice(SITE_MAX);
      siteList = siteList.slice(0, SITE_MAX).concat([{
        name: 'ほか',
        amount: rest.reduce(function (n, x) { return n + x.amount; }, 0),
        count: rest.reduce(function (n, x) { return n + x.count; }, 0)
      }]);
    }
    out.bySite = siteList;
    out.byTou = touList;
    if (out.files) out.state = 'ok';
    out.short = out.state === 'ok' && out.expected > 0 && out.files < out.expected;
    return out;
  }

  /**
   * 知らない状態と、棟が分からない部屋タイプの言葉と件数（「今すぐ読む」の結果に出す。プロパティには書かない）。
   * 読めた行だけから、同じ予約を1つにしてから数える（中身が同じ一覧は1本の分だけ）。言葉は safeText を通す。
   * 返り値: {statuses: [{text, count}], roomTypes: [{text, why, count}]}（多い順）
   */
  function wordsOf(files) {
    var ok = (files || []).filter(function (f) { return f && f.ok; });
    var byKey = {}, rows = [];
    ok.forEach(function (f) { byKey[f.key] = f; });
    onePerContent(ok).forEach(function (f) { rows = rows.concat(f.rows); });
    var st = {}, stList = [], rt = {}, rtList = [];
    dedup(rows, byKey).rows.forEach(function (r) {
      if (r.status === 'cancel' || r.direct) return;
      if (r.status === 'unknown') {
        var s = safeText(r.statusText || '（空）');
        if (!st[s]) { st[s] = { text: s, count: 0 }; stList.push(st[s]); }
        st[s].count += 1;
      } else if (!r.tou) {
        var t = safeText(r.roomType || '（空）'), k = t + '|' + r.touWhy;
        if (!rt[k]) { rt[k] = { text: t, why: r.touWhy, count: 0 }; rtList.push(rt[k]); }
        rt[k].count += 1;
      }
    });
    var byCount = function (a, b) { return b.count - a.count; };
    return { statuses: stList.sort(byCount), roomTypes: rtList.sort(byCount) };
  }

  /**
   * 読み直すかを決める印。前の夜と同じなら読まなくてよい。
   * list: フォルダの中の一覧 [{id, name, updated, md5, size}]。
   * opts: {rooms（部屋の一覧。名前と別名を見る）, table（設定の表の文字）, expected（本数の設定）, since（入れた日）,
   *        today（monthOf に渡す今日。月が変われば印も変わる。今月かどうかで monthOf の答えが変わるため。12/9）}
   */
  function signatureOf(list, opts) {
    opts = opts || {};
    var parts = ['v' + VERSION];
    (list || []).slice().sort(function (a, b) { return str(a.id) < str(b.id) ? -1 : str(a.id) > str(b.id) ? 1 : 0; }).forEach(function (f) {
      parts.push(['f', str(f.id), str(f.name), stampOf(f.updated), str(f.md5), str(f.size)].join('\t'));
    });
    (opts.rooms || []).forEach(function (r) {
      parts.push(['r', str(r.id), str(r.name), Array.isArray(r.aliases) ? r.aliases.join('、') : str(r.aliases)].join('\t'));
    });
    parts.push('t\t' + str(opts.table === undefined || opts.table === null ? TABLE_DEFAULT : opts.table));
    parts.push('e\t' + str(opts.expected));
    parts.push('s\t' + str(opts.since));
    // 今日は月だけを見る（毎晩は変わらず、月の1日に1回だけ読み直す）
    if (YDates.isYmd(opts.today)) parts.push('m\t' + opts.today.slice(0, 7));
    return hashOf(parts.join('\n'));
  }

  return {
    VERSION: VERSION, TABLE_DEFAULT: TABLE_DEFAULT, PERSONAL: PERSONAL,
    yen: yen, priceOf: priceOf, PRICE_MAX: PRICE_MAX, isBlank: isBlank, countOf: countOf, safeText: safeText, isPersonal: isPersonal,
    encodingOf: encodingOf, parseCsv: parseCsv, parseTable: parseTable, filledWidth: filledWidth, rowFits: rowFits,
    columnsOf: columnsOf, rowsOf: rowsOf, problemText: problemText,
    readerOf: readerOf, touOf: touOf, readFile: readFile, dedup: dedup,
    monthKeys: monthKeys, monthOf: monthOf, wordsOf: wordsOf, signatureOf: signatureOf
  };
})();
