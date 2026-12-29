/**
 * 予約者一覧（宿研の CSV）をドライブから読む（GAS の部分。12/9）。
 * 読み方と数え方は YSales（core_sales.js）。
 *
 * - フォルダは持ち主のドライブの「予約者一覧（宿の名前）」と、その中の「突き合わせ用」。だれとも共有しない。
 *   共有された・共有ドライブに動いたと分かったら読まない（中のファイルの共有も見る）。
 * - ゴミ箱に入れられたら作り直さない（黙って作り直すと前の一覧が見えなくなり、月の数が黙って変わる）。
 *   見つからない（404）ときだけ、初期設定とメニューで作り直す。毎晩の読み込みでは作り直さずに知らせる。
 * - 人が置いたファイルは読むだけ。動かさない・消さない・名前を変えない。
 * - 持つ物はスクリプトのプロパティだけ（フォルダの ID・月ごとの合計・読んだ時刻・読めなかった物・読み直しの印・毎朝のメールの印）。
 *   1件ずつの行・お名前・予約番号・1件の金額は持たない。知らせ・例外の文・ログにもセルの中身を書かない（ファイル名も伏せてから出す）。
 * - AI は呼ばない。外への呼び出しは、ドライブから中身を取る1種類だけ。
 * - 読み込みが失敗しても予約の仕組みは止めない（readAll は例外を出さない）。
 */
var YSalesGas = (function () {
  var KEYS = {
    folder: 'SALES_FOLDER_ID', match: 'SALES_MATCH_ID', month: 'SALES_M_', readAt: 'SALES_READ_AT',
    problems: 'SALES_PROBLEMS', sig: 'SALES_SIG', mail: 'SALES_MAIL',
    // フォルダを作ったアカウント（ほかのアカウントが押したときに、そのアカウントのドライブに作り直さないため）
    owner: 'SALES_OWNER',
    // 思わぬ失敗の種類と、止まった所（例外の名前と「3本目の一覧」まで。例外の文とセルの中身は書かない）
    error: 'SALES_ERROR'
  };
  var FOLDER = 'application/vnd.google-apps.folder';
  var SHEET = 'application/vnd.google-apps.spreadsheet';
  var MATCH_NAME = '突き合わせ用';
  var LIMIT_MS = 5 * 60 * 1000;   // 始めてからこれを過ぎたら読むのをやめて後回し（6分の打ち切りは try で受けられないため）
  var MONTHS = 13;                // 月の合計を持つのは、入れた月から今月まで（多くて13か月）
  var PROP_MAX = 8500;            // プロパティ1つの大きさの目安（本物の上限は 9KB。数え方が分からないので、文字の数の2倍でも見る）
  var BAD_FILES = 10, BAD_LINES = 3, OTHER_FILES = 10, WORDS_MAX = 10;
  var LIST_FIELDS = 'nextPageToken,files(id,name,mimeType,shared,driveId,permissionIds,createdTime,modifiedTime,size,md5Checksum)';
  var GET_FIELDS = 'id,name,mimeType,trashed,shared,driveId,permissionIds';
  // 突き合わせで絞る予約日の列（core_sales.js の見出しの名前と同じ。名前が全部同じ列だけ）
  var BOOKED = ['予約日', '予約日時', '予約受付日時', '受付日時'];
  var DATE_RE = /^(\d{4})\s*[\/\-.年]\s*(\d{1,2})\s*[\/\-.月]\s*(\d{1,2})(?:\s*日)?(?:[\sT]+(\d{1,2})\s*[:時]\s*(\d{2}))?/;
  var NOTE = {
    shared: '予約者一覧のフォルダが共有されています。お名前が入るので共有を外してください',
    trash: '予約者一覧のフォルダがゴミ箱にあります。ゴミ箱から戻してください',
    missing: '予約者一覧のフォルダが見つかりません。初期設定をやり直すと作り直します',
    drive: 'ドライブが読めませんでした。次の夜にもう一度読みます',
    driveNow: 'ドライブが読めませんでした。少し待ってからもう一度押してください',
    matchTrash: '「突き合わせ用」フォルダがゴミ箱にあります。ゴミ箱から戻してください',
    bad: '読めない一覧があります',
    sheet: 'スプレッドシートに変わったファイルは読めません。CSV のまま入れ直してください',
    other: 'CSV でないので読んでいないファイルがあります',
    slow: '予約者一覧を時間内に読みきれませんでした。次の夜にもう一度読みます',
    owner: '予約者一覧のフォルダは、初期設定をしたアカウントのドライブにあります。そのアカウントでスプレッドシートを開いて押してください',
    remade: '前のフォルダが見つからなかったので、新しく作りました。前に入れた予約者一覧は、このフォルダに入れ直してください'
  };
  // メニューの言葉（gas_main.js の onOpen で使う。1字も変えない）
  var WORDS = {
    menuOpen: '予約者一覧のフォルダを開く',
    menuRead: '予約者一覧を今すぐ読む（毎晩2時にも自動で読みます）',
    menuMatch: '宿研の一覧と突き合わせる（「突き合わせ用」フォルダの一覧と台帳を比べる）'
  };
  var OPEN_NOTE = 'ダウンロードした予約者一覧（CSV）は、開かずにこのフォルダへ入れてください。お名前が入るので、だれとも共有しないでください。';

  function props() { return PropertiesService.getScriptProperties(); }
  function tz() { return YSheets.tz(); }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function str(v) { return String(v === null || v === undefined ? '' : v); }
  function ymdOf(ms) { return Utilities.formatDate(new Date(ms), tz(), 'yyyy-MM-dd'); }
  function todayYmd() { return ymdOf(Date.now()); }
  /** 仕組みを入れた日（初期設定の SETUP_AT。src/gas_dash.js の sinceYmd と同じ）。入れていなければ '' */
  function sinceYmd() {
    var at = Number(props().getProperty('SETUP_AT')) || 0;
    return at ? ymdOf(at) : '';
  }
  function late(t0) { return Date.now() - t0 > LIMIT_MS; }
  function parse(s) {
    if (!s) return null;
    try { return JSON.parse(s); } catch (e) { return null; }
  }
  function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }

  /** プロパティに入る大きさか（UTF-8 のバイトと、文字の数の2倍の大きい方で見る） */
  function sizeOf(s) {
    var n = 0;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c < 0x80) n += 1;
      else if (c < 0x800) n += 2;
      else if (c >= 0xd800 && c <= 0xdbff) { n += 4; i += 1; }
      else n += 3;
    }
    return Math.max(n, s.length * 2);
  }

  /** 設定の3行（gas_sheets.js の readSettings が読む。読めなければ初めの値） */
  function configOf(settings) {
    settings = settings || {};
    var n = Number(settings.salesFiles);
    var table = settings.salesTable;
    return {
      files: isFinite(n) && Math.floor(n) === n && n >= 1 && n <= 20 ? n : 1,
      table: typeof table === 'string' && /\S/.test(table) ? table : YSales.TABLE_DEFAULT,
      show: settings.salesShow !== false
    };
  }

  function folderName(innName) { return '予約者一覧（' + (innName || '予約の仕組み') + '）'; }

  /**
   * 知らせに出すファイルの名前。YSales.safeText で伏せる（URL・アドレス・7桁以上の数字。30字まで）。
   * ただし、ほかの数字と続いていない8桁の日付（予約者一覧_20261201 の形）は、どの一覧か分かるように伏せずに残す
   */
  function labelOf(name) {
    var keep = [];
    var s = str(name).slice(0, 200).replace(/(^|[^0-9])((?:19|20)\d{2})(\d{2})(\d{2})(?![0-9])/g, function (all, pre, y, m, d) {
      if (!YDates.isValid(+y, +m, +d) || keep.length > 20) return all;
      keep.push(y + m + d);
      return pre + String.fromCharCode(0xe000 + keep.length - 1);
    });
    // 日付の場所の目印は私用の字（U+E000〜U+E01F）。字をそのまま書くと、貼り付けたときに落ちることがあるので \u で書く
    s = YSales.safeText(s).replace(/[\uE000-\uE01F]/g, function (c) { return keep[c.charCodeAt(0) - 0xe000] || ''; });
    return s || '（名前なし）';
  }

  /** ドライブに入った時刻（「12/2 10:15」）。読めなければ '' */
  function addedAt(f) {
    var t = Date.parse(str(f && f.createdTime));
    return isFinite(t) ? Utilities.formatDate(new Date(t), tz(), 'M/d HH:mm') : '';
  }

  /**
   * 知らせに出す名前を1本ずつ決める（返り値: {ID: 名前}）。宿研の一覧はどの契約も同じ名前で出るので、
   * 同じ名前が2本以上あるときは、入れた時刻を付けて見分ける（「予約者一覧_20261201.csv（12/2 10:15 に入れた物）」）
   */
  function labelsOf(list) {
    var base = list.map(function (f) { return labelOf(f.name); });
    var count = {}, seen = {}, out = {};
    base.forEach(function (b) { count[b] = (count[b] || 0) + 1; });
    list.forEach(function (f, i) {
      var l = base[i];
      if (count[l] > 1) {
        var when = addedAt(f);
        var tag = when ? when + ' に入れた物' : '';
        seen[l + tag] = (seen[l + tag] || 0) + 1;
        if (seen[l + tag] > 1 || !tag) tag += (tag ? '・' : '') + seen[l + tag] + '本目';
        l += '（' + tag + '）';
      }
      out[f.id] = l;
    });
    return out;
  }

  function sameName(a, b) { return YDates.nfkc(str(a)).replace(/[\s　]+/g, '') === YDates.nfkc(str(b)).replace(/[\s　]+/g, ''); }

  // ---- フォルダ ----

  /** 見つからない（404）失敗か */
  function notFound(e) {
    var code = e && e.details ? Number(e.details.code) : 0;
    return code === 404 || /not ?found|404/i.test(str(e && e.message ? e.message : e));
  }

  /** 共有されているか（共有の印・共有ドライブ・持ち主のほかに見られる人） */
  function isShared(f) {
    return !!f && (f.shared === true || !!f.driveId || (Array.isArray(f.permissionIds) && f.permissionIds.length > 1));
  }

  /** フォルダの様子。返り値: {kind: 'ok'|'shared'|'trash'|'missing'（404・ID なし）|'drive'（ほかの失敗）, file} */
  function stateOf(id) {
    if (!id) return { kind: 'missing', file: null };
    try {
      var f = Drive.Files.get(id, { fields: GET_FIELDS, supportsAllDrives: true });
      if (!f) return { kind: 'missing', file: null };
      if (f.trashed) return { kind: 'trash', file: f };
      if (isShared(f)) return { kind: 'shared', file: f };
      return { kind: 'ok', file: f };
    } catch (e) {
      return { kind: notFound(e) ? 'missing' : 'drive', file: null };
    }
  }

  function createFolder(name, parent) {
    var res = { name: name, mimeType: FOLDER };
    if (parent) res.parents = [parent];
    return Drive.Files.create(res).id;
  }

  /** フォルダの中の物（ゴミ箱を除く。100本ごとにページを送る） */
  function children(folderId) {
    var out = [], token = null, guard = 0;
    do {
      var r = Drive.Files.list({
        q: "'" + folderId + "' in parents and trashed = false", fields: LIST_FIELDS, pageSize: 100, pageToken: token || undefined,
        supportsAllDrives: true, includeItemsFromAllDrives: true
      });
      ((r && r.files) || []).forEach(function (f) { out.push(f); });
      token = (r && r.nextPageToken) || null;
    } while (token && ++guard < 50);
    return out;
  }

  /** 中の「突き合わせ用」を名前で探す（ID を持っていないとき。人が作ったフォルダでもよい。読むだけなので） */
  function findMatchFolder(folderId) {
    var hit = children(folderId).filter(function (f) { return f.mimeType === FOLDER && sameName(f.name, MATCH_NAME); })[0];
    return hit ? hit.id : '';
  }

  function folderNote(kind, now) {
    if (kind === 'drive') return now ? NOTE.driveNow : NOTE.drive;
    return NOTE[kind] || NOTE.drive;
  }

  /** いま動かしているアカウント（小文字。分からなければ ''） */
  function meEmail() {
    try { return str(Session.getEffectiveUser().getEmail()).toLowerCase(); } catch (e) { return ''; }
  }

  /**
   * フォルダを作ったのと違うアカウントか。持ち主のフォルダは、編集で共有されたほかのアカウントからは「見つからない（404）」に見える。
   * そのまま作ると、そのアカウントのドライブにフォルダができ、ID が書き換わって前の一覧が使われなくなる。どちらかが分からなければ違うとみなさない
   */
  function otherUser(p) {
    var owner = str(p.getProperty(KEYS.owner)).toLowerCase();
    var me = meEmail();
    return !!owner && !!me && owner !== me;
  }

  /**
   * フォルダを作る・見る（初期設定とメニューから）。ID がない・見つからない（404）ときだけ作る。ゴミ箱なら作らない。
   * フォルダを作ったのと違うアカウントからは、作らずに知らせる（kind 'owner'）。
   * 返り値: {folderId, matchId, made: 作ったか, remade: 前の ID が見つからずに作り直したか, problem: 知らせの文（なければ ''）,
   *          kind: ''|'shared'|'trash'|'drive'|'matchTrash'|'owner', name: フォルダの名前}
   */
  function ensureFolders() {
    var out = { folderId: '', matchId: '', made: false, remade: false, problem: '', kind: '', name: '' };
    try {
      var p = props();
      out.name = folderName(YSheets.readSettings().innName);
      if (otherUser(p)) {
        out.kind = 'owner';
        out.problem = NOTE.owner;
        return out;
      }
      var id = p.getProperty(KEYS.folder);
      var st = stateOf(id);
      if (st.kind === 'missing') {
        out.remade = !!id;
        id = createFolder(out.name, null);
        p.setProperty(KEYS.folder, id);
        out.made = true;
      }
      // 作った人を覚える（前の版で作ったフォルダは、見えた人を作った人とみなす。共有していないフォルダは持ち主にしか見えないため）
      var me = meEmail();
      if (me && (out.made || (st.kind === 'ok' && !p.getProperty(KEYS.owner)))) p.setProperty(KEYS.owner, me);
      out.folderId = id;
      if (st.kind !== 'missing' && st.kind !== 'ok') {
        out.kind = st.kind;
        out.problem = folderNote(st.kind, true);
        if (st.kind !== 'shared') return out;
      }
      // 中の「突き合わせ用」（共有されたフォルダの中には作らない）
      var mid = out.made ? '' : p.getProperty(KEYS.match);
      var ms = stateOf(mid);
      if (ms.kind === 'missing' && !out.kind) {
        mid = out.made ? '' : findMatchFolder(id);
        if (!mid) mid = createFolder(MATCH_NAME, id);
        p.setProperty(KEYS.match, mid);
        ms = { kind: 'ok' };
      }
      if (ms.kind === 'ok') out.matchId = mid;
      else if (!out.kind && ms.kind === 'trash') { out.kind = 'matchTrash'; out.problem = NOTE.matchTrash; }
      else if (!out.kind && ms.kind !== 'missing') { out.kind = ms.kind; out.problem = folderNote(ms.kind, true); }
    } catch (e) {
      out.kind = 'drive';
      out.problem = NOTE.driveNow;
    }
    return out;
  }

  /**
   * 初期設定の終わりの画面に出す1行（作れなかったときや共有されているときは注意の文）。
   * 文は、宿に渡した説明と1字も違えない。
   * 2回目の初期設定（前のフォルダをそのまま使う）では「そのまま使います」と出す（カレンダー・フォーム・控えのフォルダの行と同じ。12/9 夜）。
   * 前のフォルダが見つからずに作り直したときだけ、入れ直しのお願いを続けて書く
   */
  function setupLine(res) {
    res = res || ensureFolders();
    if (res.problem || !res.folderId) return '注意: ' + (res.problem || NOTE.driveNow);
    if (!res.made) return '予約者一覧のフォルダ「' + res.name + '」はそのまま使います（だれとも共有していません）';
    return '予約者一覧のフォルダ「' + res.name + '」をドライブに作りました（だれとも共有していません）' + (res.remade ? '。' + NOTE.remade : '');
  }

  /** フォルダの URL（このアカウントで開く印つき）。フォルダがなければ '' */
  function folderUrl() {
    var id = props().getProperty(KEYS.folder);
    if (!id) return '';
    var email = '';
    try { email = str(Session.getEffectiveUser().getEmail()); } catch (e) { email = ''; }
    return 'https://drive.google.com/drive/folders/' + encodeURIComponent(id) + (email ? '?authuser=' + encodeURIComponent(email) : '');
  }

  /** メニュー: フォルダがなければ作ってから開く（フォームを開くと同じ小さな画面）。ゴミ箱やドライブの失敗は文だけ出す */
  function openFolder() {
    var res = ensureFolders();
    var ui = SpreadsheetApp.getUi();
    if (!res.folderId || res.kind === 'trash' || res.kind === 'drive') {
      ui.alert('予約者一覧のフォルダ', res.problem || NOTE.driveNow, ui.ButtonSet.OK);
      return res;
    }
    // 共有されているときも開く（共有を外すため）。文で知らせる
    openLinkDialog('予約者一覧のフォルダ', folderUrl(), res.problem || ((res.remade ? NOTE.remade + '。' : '') + OPEN_NOTE));
    return res;
  }

  // ---- 中身 ----

  function isCsv(f) {
    return /\.csv/i.test(str(f.name)) || f.mimeType === 'text/csv' || f.mimeType === 'application/vnd.ms-excel';
  }

  /**
   * フォルダの中を見る（中のフォルダも5段まで。skipId のフォルダと、いちばん上の「突き合わせ用」は除く）。
   * 返り値: {csv: [読むファイル], sheets: [スプレッドシートの名前], other: [CSV でない物の名前], shared: [共有されている物の名前], all: [読み直しの印に使う物]}
   */
  function walk(rootId, skipId) {
    var out = { csv: [], sheets: [], other: [], shared: [], all: [] };
    var queue = [{ id: rootId, depth: 0 }], seen = {}, count = 0;
    while (queue.length && count < 1000) {
      var cur = queue.shift();
      if (seen[cur.id]) continue;
      seen[cur.id] = true;
      children(cur.id).forEach(function (f) {
        count += 1;
        if (isShared(f)) out.shared.push(labelOf(f.name));
        if (f.mimeType === FOLDER) {
          if (f.id === skipId || (cur.depth === 0 && skipId !== null && sameName(f.name, MATCH_NAME))) return;
          if (cur.depth < 5) queue.push({ id: f.id, depth: cur.depth + 1 });
          return;
        }
        out.all.push({ id: f.id, name: f.name, updated: f.modifiedTime, md5: f.md5Checksum || '', size: f.size || '' });
        if (f.mimeType === SHEET) out.sheets.push(labelOf(f.name));
        else if (/^application\/vnd\.google-apps\./.test(str(f.mimeType)) || !isCsv(f)) out.other.push(labelOf(f.name));
        else out.csv.push(f);
      });
    }
    // 名前の順（ドライブの返す順に左右されず、知らせの並びが毎晩同じになるように）。同じ名前は入れた順
    out.csv.sort(function (a, b) {
      var x = str(a.name) + '\u0000' + str(a.createdTime) + '\u0000' + str(a.id), y = str(b.name) + '\u0000' + str(b.createdTime) + '\u0000' + str(b.id);
      return x < y ? -1 : x > y ? 1 : 0;
    });
    out.sheets.sort();
    out.other.sort();
    return out;
  }

  /** ファイルの中身をバイトのまま取る（src/gas_backup.js の書き出しと同じ取り方。混んでいれば1回だけ待って取り直す） */
  function bytesOf(id) {
    var url = 'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(id) + '?alt=media&supportsAllDrives=true';
    var code = 0;
    for (var i = 0; i < 2; i++) {
      var res = UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
      code = res.getResponseCode();
      if (code === 200) return res.getContent();
      if (code === 429 || code >= 500) Utilities.sleep(3000);
      else break;
    }
    throw new Error('ドライブから取れませんでした（' + code + '）');
  }

  /** バイトを文字にする（UTF-8 か シフト JIS。先頭の BOM は外す） */
  function textOf(bytes) {
    bytes = bytes || [];
    var text;
    // encodingOf は中で & 0xff をするので、-128〜127 のバイトのまま渡す（写さない。2MB の一覧で 2MB 分の並びを作らないように）
    if (YSales.encodingOf(bytes) === 'UTF-8') {
      text = Utilities.newBlob(bytes).getDataAsString('UTF-8');
    } else {
      try { text = Utilities.newBlob(bytes).getDataAsString('windows-31j'); } catch (e) { text = Utilities.newBlob(bytes).getDataAsString('Shift_JIS'); }
    }
    text = str(text);
    return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  }

  // ---- 月 ----

  /** 月の並び（'YYYY-MM'）。入れた月から今月まで（入れていなければ今月までの13か月）。多くて13か月 */
  function monthKeys(today, since) {
    var t = YDates.parse(today);
    if (!t) return [];
    var cur = t.y * 12 + (t.m - 1);
    var s = YDates.parse(since);
    var start = Math.max(s ? s.y * 12 + (s.m - 1) : -Infinity, cur - (MONTHS - 1));
    if (start > cur) start = cur;
    var out = [];
    for (var k = start; k <= cur; k++) out.push(Math.floor(k / 12) + '-' + pad2(k % 12 + 1));
    return out;
  }

  /** 月の合計をプロパティに入る大きさにする（大きすぎるときは、入れた日の並びを縮める） */
  function slimMonth(mo) {
    if (sizeOf(JSON.stringify(mo)) <= PROP_MAX) return mo;
    var seen = {};
    mo.fileDays = (mo.fileDays || []).filter(function (f) {
      var k = f.issued + '|' + f.added;
      if (seen[k]) return false;
      seen[k] = true;
      return true;
    });
    while (sizeOf(JSON.stringify(mo)) > PROP_MAX && mo.fileDays.length) mo.fileDays.shift();
    return mo;
  }

  /** プロパティの月の合計（{'YYYY-MM': YSales.monthOf の結果}。入れた月から今月まで。多くて13か月）。読んでいない月は入らない */
  function monthsFor(today) {
    var t = YDates.isYmd(today) ? today : todayYmd();
    var all = props().getProperties();
    var out = {};
    monthKeys(t, sinceYmd()).forEach(function (k) {
      var o = parse(all[KEYS.month + k]);
      if (isObj(o) && o.key === k) out[k] = o;
    });
    return out;
  }

  // ---- 読めなかった物 ----

  function emptyProblems() { return { v: 1, kind: '', file: '', bad: [], badMore: 0, sheets: [], other: [], otherMore: 0, failed: 0, failedNames: [] }; }

  function loadProblems() {
    var o = parse(props().getProperty(KEYS.problems));
    var base = emptyProblems();
    if (!isObj(o)) return base;
    Object.keys(base).forEach(function (k) { if (o[k] !== undefined && typeof o[k] === typeof base[k] && Array.isArray(o[k]) === Array.isArray(base[k])) base[k] = o[k]; });
    return base;
  }

  /** プロパティ1つに入るまで減らす（CSV でない物の名前 → 読めない行の文 → 読めない一覧の順） */
  function fitProblems(prob) {
    var guard = 0;
    while (sizeOf(JSON.stringify(prob)) > PROP_MAX && guard++ < 500) {
      if (prob.other.length) { prob.other.pop(); prob.otherMore += 1; continue; }
      if (prob.sheets.length) { prob.sheets.pop(); prob.otherMore += 1; continue; }
      if (prob.failedNames.length) { prob.failedNames.pop(); continue; }
      var withLines = prob.bad.filter(function (b) { return b.lines && b.lines.length; });
      if (withLines.length) { withLines[withLines.length - 1].lines.pop(); continue; }
      if (prob.bad.length) { prob.bad.pop(); prob.badMore += 1; continue; }
      prob.file = '';
      break;
    }
    return prob;
  }

  /** 知らせの文（毎朝のメールの売上の段・ダッシュボード・今すぐ読むの結果） */
  function notesOf(prob) {
    var out = [];
    if (prob.kind) out.push(folderNote(prob.kind, false) + (prob.file ? '（' + prob.file + '）' : ''));
    prob.bad.forEach(function (b) {
      if (!isObj(b)) return;
      if (b.why) out.push(NOTE.bad + '（' + b.name + ': ' + b.why + '）');
      var shown = 0;
      (Array.isArray(b.lines) ? b.lines : []).forEach(function (l) {
        if (!isObj(l) || !l.t) return;
        out.push(NOTE.bad + '（' + l.t + '）');
        shown += Number(l.c) || 1;
      });
      var more = (Number(b.total) || 0) - shown;
      if (more > 0) out.push(NOTE.bad + '（' + b.name + ': ほかに' + more + '行が読めません）');
    });
    if (prob.badMore) out.push(NOTE.bad + '（ほかに' + prob.badMore + '本）');
    // 取れなかった一覧がある回は、月の数を書き換えていない（前に読めたときのまま）
    if (prob.failed) {
      var names = prob.failedNames.filter(function (n) { return typeof n === 'string'; });
      out.push(NOTE.drive + '（取れなかった一覧 ' + prob.failed + '本' + (names.length ? ': ' + names.join('・') + (prob.failed > names.length ? ' ほか' : '') : '') +
        '。売上の数は前に読めたときのままです）');
    }
    prob.sheets.forEach(function (n) { if (typeof n === 'string') out.push(NOTE.sheet + '（' + n + '）'); });
    prob.other.forEach(function (n) { if (typeof n === 'string') out.push(NOTE.other + '（' + n + '）'); });
    if (prob.otherMore) out.push(NOTE.other + '（ほかに' + prob.otherMore + '本）');
    return out;
  }

  function notes() { return notesOf(loadProblems()); }

  /** フォルダが読めなかった回: 知らせだけ書き換え、月の数は前のまま。印は消して、次に読めた回に読み直す */
  function folderFailed(out, kind, file) {
    try {
      var prob = loadProblems();
      prob.kind = kind;
      prob.file = file || '';
      prob.failed = 0;
      prob.failedNames = [];
      var p = props();
      p.setProperty(KEYS.problems, JSON.stringify(fitProblems(prob)));
      p.deleteProperty(KEYS.sig);
      out.problems = notesOf(prob);
    } catch (e) { /* 知らせが書けなくても予約の仕組みは止めない */ }
    out.error = folderNote(kind, false) + (file ? '（' + file + '）' : '');
    return out;
  }

  /**
   * 毎晩の読み込みが時間内に終わらない回が続いたとき（gas_main.js の salesRead から）。
   * 「時間内に読みきれませんでした」の知らせだけを書き、月の数は前のまま。印は消して、次の夜にもう一度読む
   */
  function markSlow() {
    var out = { problems: [], error: '' };
    folderFailed(out, 'slow', '');
    return out;
  }

  /** 読む一覧の出した日の下限（範囲のいちばん古い月の1日）。これより前に出した一覧は、どの月の数にも使わない */
  function oldestDay(today, since) {
    var keys = monthKeys(today, since);
    return keys.length ? keys[0] + '-01' : '';
  }

  /** 出した日（ファイル名の 予約者一覧_YYYYMMDD。なければドライブに入った日。YSales.monthOf と同じ決め方）。中身は取らない */
  function issuedOf(f) {
    // 空の文字を渡すと、中身を読まずに名前と入った時刻だけで返る（core_sales.js の readFile）
    return YSales.readFile('', { id: f.id, name: f.name, created: f.createdTime }, null).issued;
  }

  /** 思わぬ失敗の種類と止まった所を残す（例外の文は書かない。セルの中身が入っているおそれがあるため） */
  function keepError(e, stage) {
    try {
      var name = str(e && e.name ? e.name : 'Error').replace(/[^A-Za-z]/g, '').slice(0, 30) || 'Error';
      props().setProperty(KEYS.error, Utilities.formatDate(new Date(), tz(), 'yyyy-MM-dd HH:mm') + ' ' + name + '（' + stage + '）');
    } catch (x) { /* 書けなくても予約の仕組みは止めない */ }
  }

  // ---- 読む ----

  /**
   * フォルダの予約者一覧を読み、月ごとの合計・読んだ時刻・読めなかった物・読み直しの印を1回の setProperties で書く。例外は出さない。
   * opts: {startedAt: その回を始めた時刻（ミリ秒。5分を過ぎたら読まずに後回し）, force: 印が前と同じでも読む（メニューから）}
   * 設定「月のまとめに売上を出す」がいいえなら、force のときだけ読む。
   * 範囲のいちばん古い月より前に出した一覧は取らない（どの月にも使わないので。年を重ねても読む本数が増え続けないように）。
   * 取れなかったファイルがある回は、月の数を書き換えない（前に読めたときのまま。残りの本数で書くと、売上が減ったり「まだ見つかりません」と出たりするため）。
   * 知らせと読んだ時刻だけを書き、印は残さない（次の夜に読み直す）。途中で5分を過ぎたら何も書かずに deferred を返す。
   * フォルダを作ったのと違うアカウントからは読まない（何も書かない）。
   * 返り値: {skipped, files: 読んだ一覧の本数, unreadable: そのうち読めない一覧, failed: 取れなかった一覧, old: 古いので取らなかった一覧,
   *          oldBefore: その日付, rows: 読めた行, badRows: 数えなかった行, problems: [知らせの文], deferred, error: 読めなかったときの文,
   *          words: {statuses, roomTypes}（今すぐ読むの結果だけに使う。書かない）}
   */
  function readAll(opts) {
    opts = opts || {};
    var t0 = Number(opts.startedAt) || Date.now();
    var out = { skipped: false, files: 0, unreadable: 0, failed: 0, old: 0, oldBefore: '', rows: 0, badRows: 0, problems: [], deferred: false, error: '', words: null };
    var stage = '設定';
    try {
      if (late(t0)) { out.deferred = true; return out; }
      var settings = YSheets.readSettings();
      var cfg = configOf(settings);
      if (!cfg.show && !opts.force) { out.skipped = true; return out; }
      var p = props();
      if (otherUser(p)) { out.error = NOTE.owner; return out; }
      stage = 'フォルダ';
      var id = p.getProperty(KEYS.folder);
      if (!id) {
        // 前の版から上げて、まだフォルダがない（初期設定をやり直していない）。作るだけ（中は空）
        var made = ensureFolders();
        if (!made.folderId || made.kind === 'drive') return folderFailed(out, 'drive', '');
        id = made.folderId;
      }
      var st = stateOf(id);
      if (st.kind !== 'ok') return folderFailed(out, st.kind, '');
      stage = '一覧';
      var listed = walk(id, p.getProperty(KEYS.match) || '');
      if (listed.shared.length) return folderFailed(out, 'shared', listed.shared[0]);
      stage = '部屋';
      var rooms = YSheets.readRooms();
      var today = todayYmd(), since = sinceYmd();
      var sig = YSales.signatureOf(listed.all, { rooms: rooms, table: cfg.table, expected: cfg.files, since: since, today: today });
      if (!opts.force && sig === p.getProperty(KEYS.sig)) { out.skipped = true; return out; }
      var reader = YSales.readerOf(rooms, cfg.table);
      var from = oldestDay(today, since);
      var labels = labelsOf(listed.csv);
      var read = [], failedNames = [];
      for (var i = 0; i < listed.csv.length; i++) {
        var f = listed.csv[i];
        stage = (i + 1) + '本目の一覧';
        var issued = from ? issuedOf(f) : '';
        if (issued && issued < from) { out.old += 1; continue; }
        if (late(t0)) { out.deferred = true; return out; }
        var text = null;
        try { text = textOf(bytesOf(f.id)); } catch (e) {
          out.failed += 1;
          if (failedNames.length < 3) failedNames.push(labels[f.id]);
          continue;
        }
        read.push({
          label: labels[f.id],
          file: YSales.readFile(text, { id: f.id, name: f.name, created: f.createdTime, updated: f.modifiedTime, size: f.size, md5: f.md5Checksum }, reader)
        });
      }
      if (out.old) out.oldBefore = from;
      stage = '月の数';
      var files = read.map(function (x) { return x.file; });
      var map = {}, inRange = {};
      monthKeys(today, since).forEach(function (k) {
        inRange[KEYS.month + k] = true;
        // 取れなかった一覧がある回は、月の数を前のままにする
        if (out.failed) return;
        var mo = YSales.monthOf(files, Number(k.slice(0, 4)), Number(k.slice(5, 7)), { reader: reader, since: since, expected: cfg.files, today: today });
        map[KEYS.month + k] = JSON.stringify(slimMonth(mo));
      });
      // 読めなかった物（1本につき初めの3行と行の数まで。セルの中身は入らない）。読めない一覧を先に、10本まで
      var prob = emptyProblems();
      prob.failed = out.failed;
      prob.failedNames = failedNames;
      var unreadable = [], partial = [];
      read.forEach(function (x) {
        var f = x.file;
        var total = f.problems.reduce(function (n, q) { return n + (q.count > 1 ? q.count : 1); }, 0);
        out.badRows += total;
        if (f.ok) out.rows += f.rows.length;
        else out.unreadable += 1;
        if (f.ok && !total) return;
        var entry = { name: x.label, why: f.ok ? '' : f.why, total: f.ok ? total : 0, lines: [] };
        if (f.ok) {
          entry.lines = f.problems.slice(0, BAD_LINES).map(function (q) {
            return { t: YSales.problemText({ file: x.label, line: q.line, why: q.why, count: q.count }), c: q.count > 1 ? q.count : 1 };
          });
        }
        (f.ok ? partial : unreadable).push(entry);
      });
      unreadable.concat(partial).forEach(function (entry) {
        if (prob.bad.length < BAD_FILES) prob.bad.push(entry); else prob.badMore += 1;
      });
      prob.sheets = listed.sheets.slice(0, OTHER_FILES);
      prob.other = listed.other.slice(0, OTHER_FILES);
      prob.otherMore = Math.max(0, listed.sheets.length - OTHER_FILES) + Math.max(0, listed.other.length - OTHER_FILES);
      fitProblems(prob);
      stage = '書き込み';
      map[KEYS.problems] = JSON.stringify(prob);
      map[KEYS.readAt] = String(Date.now());
      if (!out.failed) map[KEYS.sig] = sig;
      p.setProperties(map);
      // 範囲を出た古い月と、取れなかった回の前の印と、前の思わぬ失敗の印を消す
      Object.keys(p.getProperties()).forEach(function (k) {
        if ((k.indexOf(KEYS.month) === 0 && !inRange[k]) || (out.failed && k === KEYS.sig) || k === KEYS.error) p.deleteProperty(k);
      });
      out.files = read.length;
      out.problems = notesOf(prob);
      out.words = YSales.wordsOf(files);
    } catch (e) {
      // 思わぬ失敗。例外の文にセルの中身が入っていても外に出さないように、文は使わない（月の数は前のまま。次の回に読み直す）。
      // 種類と止まった所だけを残す（聞かれたときに分かるように）
      out.words = null;
      keepError(e, stage);
      folderFailed(out, 'drive', '');
    }
    return out;
  }

  /** 言葉と件数の並び（「3ベッドルーム ハウス（名前がない）2件・…」）。10まで */
  function wordList(list, withWhy) {
    var parts = list.slice(0, WORDS_MAX).map(function (w) { return w.text + (withWhy && w.why ? '（' + w.why + '）' : '') + ' ' + w.count + '件'; });
    if (list.length > WORDS_MAX) parts.push('ほか' + (list.length - WORDS_MAX) + '種類');
    return parts.join('・');
  }

  /** 今すぐ読むの結果の文（件数だけ。お名前・予約番号・金額は出さない） */
  function resultText(r) {
    var out = [];
    if (r.deferred) out.push('時間がかかったので、途中でやめました。もう一度押してください。');
    else if (r.error) out.push(r.error);
    else {
      out.push('読んだ予約者一覧: ' + r.files + '本' + (r.unreadable ? '（うち読めない一覧 ' + r.unreadable + '本）' : ''));
      if (r.failed) out.push('ドライブから取れなかった一覧: ' + r.failed + '本（売上の数は前に読めたときのままです）');
      var ob = YDates.parse(r.oldBefore);
      if (r.old) out.push('古いので読まなかった一覧: ' + r.old + '本' + (ob ? '（' + ob.y + '/' + ob.m + '/' + ob.d + 'より前に出した物）' : ''));
      out.push('読めた行: ' + r.rows + '行');
      out.push('数えなかった行: ' + r.badRows + '行');
      var w = r.words || { statuses: [], roomTypes: [] };
      out.push('棟が分からない部屋タイプ: ' + (w.roomTypes.length ? wordList(w.roomTypes, true) : 'なし'));
      if (w.statuses.length) out.push('分からない状態: ' + wordList(w.statuses, false));
    }
    var n = (r.problems || []).filter(function (x) { return x && x !== r.error; });
    if (n.length) {
      out.push('', '知らせ:');
      n.forEach(function (x) { out.push('- ' + x); });
    }
    return out.join('\n');
  }

  /** メニュー: 今すぐ読む（鍵を取って読む。結果は件数だけ） */
  function readNow() {
    // 5分は押した時から数える（メニューの1回6分は、鍵を待った時間も入るため）
    var t0 = Date.now();
    var ui = SpreadsheetApp.getUi();
    var lock = LockService.getScriptLock();
    if (!lock.tryLock(25000)) {
      ui.alert('予約者一覧を今すぐ読む', 'ほかの処理が動いています。少し待ってからもう一度押してください', ui.ButtonSet.OK);
      return null;
    }
    var r;
    try {
      r = readAll({ force: true, startedAt: t0 });
    } finally {
      lock.releaseLock();
    }
    // 押した人には「次の夜」でなく「少し待ってからもう一度」と出す（覚えておく知らせは毎朝のメール用のまま）
    ui.alert('予約者一覧を今すぐ読む', resultText(r).split(NOTE.drive).join(NOTE.driveNow), ui.ButtonSet.OK);
    return r;
  }

  // ---- 毎朝のメールの印・画面の指紋・消す ----

  /** 毎朝のメールの売上の段の印（YReports.salesMail が受けて返す {month, sent, firstSeen, sentOn, before}） */
  function mailState() {
    var o = parse(props().getProperty(KEYS.mail));
    return isObj(o) ? o : {};
  }

  /** 送ったあとに印を書く（report.salesNext。null なら書かない） */
  function saveMailState(st) {
    if (!isObj(st)) return false;
    var o = {};
    ['month', 'sent', 'firstSeen', 'sentOn', 'before'].forEach(function (k) { o[k] = str(st[k]).slice(0, 40); });
    props().setProperty(KEYS.mail, JSON.stringify(o));
    return true;
  }

  /**
   * 最初の1本を読んだ日だけを先に書く（メールを送る前に呼ぶ）。「4本のうち3本の分です」で出すまでの3日は、最初の1本を読んだ日から数える。
   * 送れなかった朝や送り先のない朝にもその日を残し、3日待ちが延びないようにする。送った中身の印（sent・sentOn・before）は変えない
   */
  function saveFirstSeen(st) {
    if (!isObj(st)) return false;
    var cur = mailState();
    var same = str(cur.month) === str(st.month);
    if (same && str(cur.firstSeen) === str(st.firstSeen)) return false;
    var base = same ? cur : {};
    return saveMailState({ month: st.month, firstSeen: st.firstSeen, sent: base.sent, sentOn: base.sentOn, before: base.before });
  }

  /** 最後に読んだ時刻（ミリ秒。0 はまだ） */
  function readAt() { return Number(props().getProperty(KEYS.readAt)) || 0; }

  /** 読めなかった物の短い印（ダッシュボードの指紋に使う。なければ ''） */
  function problemKey() {
    var s = props().getProperty(KEYS.problems) || '';
    return s ? YLedger.shortHash(s) : '';
  }

  /** 月の合計・印・読んだ時刻・知らせ・メールの印・思わぬ失敗の印を消す（試作のデータを空にするとき）。フォルダの ID と作った人は残す */
  function clear() {
    var p = props();
    Object.keys(p.getProperties()).forEach(function (k) {
      if (k.indexOf(KEYS.month) === 0 || k === KEYS.sig || k === KEYS.readAt || k === KEYS.problems || k === KEYS.mail || k === KEYS.error) p.deleteProperty(k);
    });
  }

  // ---- 突き合わせ（「突き合わせ用」フォルダ） ----

  function headKey(s) { return YDates.nfkc(str(s)).replace(/[\s　]+/g, '').toLowerCase(); }

  /** 見出しの行（上から5行まで。チェックイン日・部屋・チェックアウト日か泊数の列がある行）。なければ -1 */
  function headerOf(rows, mapping) {
    for (var i = 0; i < rows.length && i < 5; i++) {
      var c = YMatch.columns(rows[i] || [], mapping || {});
      if (c.checkin !== undefined && c.room !== undefined && (c.checkout !== undefined || c.nights !== undefined)) return i;
    }
    return -1;
  }

  /** 予約日の列（名前が全部同じ列だけ。お名前などの列は見ない）。なければ -1 */
  function bookedColOf(head) {
    for (var n = 0; n < BOOKED.length; n++) {
      for (var j = 0; j < head.length; j++) {
        if (headKey(head[j]) === headKey(BOOKED[n]) && !YSales.isPersonal(head[j])) return j;
      }
    }
    return -1;
  }

  /** 予約日（「2026/10/1 10:00」「20261001」など）。返り値: {day, stamp（時刻があれば分まで）, time}。読めなければ null */
  function bookedOf(v) {
    var s = YDates.nfkc(str(v)).trim();
    var q = /^="(.*)"$/.exec(s);
    if (q) s = q[1];
    var m = DATE_RE.exec(s), y, mo, d, h = null, mi = null;
    if (m) {
      y = +m[1]; mo = +m[2]; d = +m[3];
      if (m[4] !== undefined) { h = +m[4]; mi = +m[5]; }
    } else {
      m = /^(\d{4})(\d{2})(\d{2})(?![0-9])/.exec(s);
      if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; }
    }
    if (!m || !YDates.isValid(y, mo, d)) return null;
    var day = YDates.ymd(y, mo, d);
    var time = h !== null && h <= 23 && mi <= 59;
    return { day: day, stamp: time ? day + ' ' + pad2(h) + ':' + pad2(mi) : day, time: time };
  }

  /** 予約日で絞る時刻。try: 試しのはじめ（TRY_FROM。過去のメールで試すで日数を入れたときに残す）。now: 初期設定の24時間前 */
  function cutoffOf(which) {
    var p = props();
    var ms = 0;
    if (which === 'try') ms = Number(p.getProperty('TRY_FROM')) || 0;
    else if (Number(p.getProperty('SETUP_AT'))) ms = Number(p.getProperty('SETUP_AT')) - 24 * 3600 * 1000;
    if (!ms) {
      return { ms: 0, line: which === 'try' ? '試しのはじめの日が分からないので、予約日で絞らずに比べました'
        : '初期設定の時刻が分からないので、予約日で絞らずに比べました' };
    }
    var stamp = Utilities.formatDate(new Date(ms), tz(), 'yyyy-MM-dd HH:mm');
    return { ms: ms, stamp: stamp, day: stamp.slice(0, 10), why: which === 'try' ? '試しのはじめより前に受けた予約' : '初期設定の24時間前より前に受けた予約' };
  }

  /**
   * 「突き合わせ用」フォルダの一覧を、突き合わせ（YMatch.parseSheet）に渡す形にする（12/9。シートに取り込まない）。
   * which: 'try'（試しの台帳と比べる）か 'now'（いまの台帳と比べる）。予約日が絞る時刻（cutoffOf）より前の行は渡さない。
   * 見出しが同じ一覧は1つにつなぐ（期間の重なった一覧に同じ予約が2回出ても、1つにできるように）。
   * 返り値: {ok, kind: ''|'shared'|'trash'|'missing'|'drive'|'matchTrash'|'empty'|'unreadable',
   *          groups: [{values: 見出しが先頭の行の並び, odd: 引用符が崩れていたか, where: 行ごとの「◯◯.csv の12行目」}],
   *          lists: 読んだ一覧の数, cut: 予約日で除いた行の数, lines: [結果に足す文], stop: 読めなかったときの文}
   * values はセルの中身なので、呼ぶ側もシート・知らせ・ログに写さない
   */
  function matchRows(which, mapping) {
    var out = { ok: false, kind: '', groups: [], lists: 0, cut: 0, lines: [], stop: '' };
    try {
      var ens = ensureFolders();
      if (ens.kind || !ens.matchId) {
        out.kind = ens.kind || 'drive';
        out.stop = ens.problem || NOTE.driveNow;
        return out;
      }
      var listed = walk(ens.matchId, null);
      if (listed.shared.length) {
        out.kind = 'shared';
        out.stop = NOTE.shared + '（' + listed.shared[0] + '）';
        return out;
      }
      var cut = cutoffOf(which);
      var groups = {}, bad = [], noCol = [], noBooked = 0;
      var labels = labelsOf(listed.csv);
      listed.csv.forEach(function (f) {
        var label = labels[f.id];
        var text;
        try { text = textOf(bytesOf(f.id)); } catch (e) { bad.push(label + ': ドライブから取れませんでした'); return; }
        var t = YSales.parseTable(text);
        var h = headerOf(t.rows, mapping);
        if (h < 0) { bad.push(label + ': 見出しが見つかりません'); return; }
        var head = t.rows[h];
        var gk = head.slice(0, YSales.filledWidth(head)).map(headKey).join('\u0001');
        if (!groups[gk]) { groups[gk] = { values: [head], odd: [false], where: ['見出し'] }; out.groups.push(groups[gk]); }
        var g = groups[gk];
        var bc = cut.ms ? bookedColOf(head) : -1;
        if (cut.ms && bc < 0) noCol.push(label);
        var width = head.length, used = YSales.filledWidth(head);
        for (var i = h + 1; i < t.rows.length; i++) {
          var row = t.rows[i];
          if (!row || row.every(function (x) { return YSales.isBlank(x); })) continue;
          // 列の数が合う行だけ予約日を見る（合わない行は、突き合わせの側で「読めない行」になる）
          if (bc >= 0 && YSales.rowFits(row, width, used, !!t.odd[i]).ok) {
            var b = bookedOf(row[bc]);
            if (!b) noBooked += 1;
            else if (b.time ? b.stamp < cut.stamp : b.day < cut.day) { out.cut += 1; continue; }
          }
          g.values.push(row);
          g.odd.push(!!t.odd[i]);
          g.where.push(label + ' の' + (i + 1) + '行目');
        }
        out.lists += 1;
      });
      if (cut.ms) out.lines.push('予約日が ' + cut.stamp + ' より前の ' + out.cut + '行は比べていません（' + cut.why + '）');
      else out.lines.push(cut.line);
      if (noCol.length) out.lines.push('予約日の列がない一覧は、予約日で絞らずに比べました（' + noCol.slice(0, 5).join('・') + (noCol.length > 5 ? ' ほか' : '') + '）');
      if (noBooked) out.lines.push('予約日が読めない ' + noBooked + '行は、予約日で絞らずに比べました');
      bad.slice(0, BAD_FILES).forEach(function (b) { out.lines.push(NOTE.bad + '（' + b + '）'); });
      listed.sheets.slice(0, OTHER_FILES).forEach(function (n) { out.lines.push(NOTE.sheet + '（' + n + '）'); });
      listed.other.slice(0, OTHER_FILES).forEach(function (n) { out.lines.push(NOTE.other + '（' + n + '）'); });
      if (!listed.csv.length) {
        out.kind = 'empty';
        out.stop = ['「突き合わせ用」フォルダに一覧がありません。宿研の予約一覧（CSV）を入れてから、もう一度押してください'].concat(out.lines.slice(1)).join('\n');
        out.groups = [];
        return out;
      }
      if (!out.groups.length) {
        out.kind = 'unreadable';
        out.stop = ['「突き合わせ用」フォルダの一覧が読めませんでした'].concat(out.lines.slice(1)).join('\n');
        return out;
      }
      out.ok = true;
    } catch (e) {
      out.ok = false;
      out.kind = 'drive';
      out.groups = [];
      out.stop = NOTE.driveNow;
    }
    return out;
  }

  return {
    ensureFolders: ensureFolders, folderUrl: folderUrl, openFolder: openFolder, readAll: readAll, readNow: readNow,
    monthsFor: monthsFor, notes: notes, mailState: mailState, saveMailState: saveMailState, readAt: readAt, problemKey: problemKey,
    matchRows: matchRows, clear: clear,
    // gas_main.js から使う物（読みきれない夜が続いたときの知らせ・最初の1本を読んだ日）
    markSlow: markSlow, saveFirstSeen: saveFirstSeen,
    // gas_main.js から使う物（初期設定の1行・メニューの言葉）とテスト用
    setupLine: setupLine, folderName: folderName, labelOf: labelOf, resultText: resultText, KEYS: KEYS, WORDS: WORDS, NOTE: NOTE
  };
})();

/** メニュー: 予約者一覧のフォルダを開く */
function openSalesFolder() { YSalesGas.openFolder(); }

/** メニュー: 予約者一覧を今すぐ読む（毎晩2時にも自動で読みます） */
function readSalesNow() { YSalesGas.readNow(); }
