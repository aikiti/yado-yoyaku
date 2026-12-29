/**
 * 本物の分を流して突き合わせる骨組み（GAS）。仮想試験運用（11/28）で作った。
 *
 * 1. 過去のメールで試す（台帳に書かない）: 読むラベルの、過去◯日のメールを古い順に読み、
 *    「試しの台帳」（隠したシート）にだけ当てる。1通ずつの結果は「試しの読み込み」シート。
 *    台帳・要確認・カレンダー・知らせのメールには何も書かない。1回で読みきれなければ、もう一度押すと続きから読む。
 * 2. 宿研の一覧と突き合わせる: 予約者一覧のフォルダの中の「突き合わせ用」フォルダに入れた宿研の一覧（CSV）と、
 *    試しの台帳かいまの台帳を突き合わせ、「突き合わせ」シートに件数と違いを書く（12/9。前は「宿研の一覧」シートに取り込んでいた）。
 *    一覧はシートに取り込まない（お名前・住所・電話が控えと版の履歴に残るため）。読むのは YSalesGas.matchRows。
 *    予約日で絞る: 試しの台帳と比べるときは試しのはじめ（TRY_FROM）より前、いまの台帳と比べるときは初期設定の24時間前より前に受けた予約は比べない。
 * 3. 数のまとめを作る（12/13）: 処理ログを読んで、週ごと・サイトと種類ごと・理由ごとの数を「数のまとめ」シートに書く。
 *    数え方は YCount（src/core_count.js）。こちらの試しと実運用を同じ数え方で比べるために作った。お名前・予約番号・件名は書かない。
 *
 * 宿の本物のデータは、宿のアカウントの中だけで扱う（外に持ち出さない）。
 */
var YMatchGas = (function () {
  var OUT = '突き合わせ', TRY = '試しの読み込み', TRY_LEDGER = '試しの台帳', COUNT = '数のまとめ';
  var TRY_FROM = 'TRY_FROM';  // 試しのはじめ（ミリ秒）。過去のメールで試すで読み始めた時刻。突き合わせの予約日の絞り込みに使う（YSalesGas が読む）
  var TRY_HEAD = ['メールID', '受信日時', '件名', '結果', '予約番号', '部屋', 'チェックイン日', 'チェックアウト日', '理由'];

  function tz() { return YSheets.tz(); }
  function fmt(d) { return Utilities.formatDate(d, tz(), 'yyyy-MM-dd HH:mm:ss'); }

  function sheetOf(name, head) {
    var ss = YSheets.ss();
    var sh = ss.getSheetByName(name);
    if (!sh) {
      sh = ss.insertSheet(name);
      if (head) sh.getRange(1, 1, 1, head.length).setValues([head]);
    }
    return sh;
  }
  function values(sh) {
    var r = sh.getLastRow(), c = sh.getLastColumn();
    return r && c ? sh.getRange(1, 1, r, c).getValues() : [];
  }

  function ctxOf(settings, rooms) {
    var byId = {};
    rooms.forEach(function (r) { byId[r.id] = r; });
    return {
      rooms: rooms, roomIndex: YRooms.buildIndex(rooms), defaultCheckinTime: settings.defaultCheckinTime, now: fmt(new Date()),
      ledgerWaitMs: settings.ledgerWaitMs, roomName: function (id) { return byId[id] ? byId[id].name : id; }
    };
  }

  function readTryLedger() {
    var sh = YSheets.ss().getSheetByName(TRY_LEDGER);
    if (!sh || sh.getLastRow() < 1) return [];
    return values(sh).map(function (r) { try { return JSON.parse(r[0]); } catch (e) { return null; } }).filter(function (x) { return x; });
  }
  function writeTryLedger(rows) {
    var sh = sheetOf(TRY_LEDGER, null);
    sh.clear();
    if (rows.length) sh.getRange(1, 1, rows.length, 1).setValues(rows.map(function (r) { return [JSON.stringify(r)]; }));
    try { sh.hideSheet(); } catch (e) { /* 隠せなくても困らない */ }
  }

  /** 読むラベルの、since（ミリ秒）からのメール（古い順）。自分のアドレスから来たメールは読まない（試作のダミーは読む） */
  function pastMessages(settings, since) {
    var own = [];
    try { own.push(String(Session.getEffectiveUser().getEmail() || '').toLowerCase()); } catch (e) { /* なくてもよい */ }
    settings.ownAddresses.forEach(function (a) { own.push(a); });
    var out = [], seen = {};
    settings.labels.forEach(function (name) {
      var label = GmailApp.getUserLabelByName(name);
      if (!label) return;
      for (var start = 0; start < 2000; start += 100) {
        var threads = label.getThreads(start, 100);
        if (!threads.length) break;
        GmailApp.getMessagesForThreads(threads).forEach(function (msgs) {
          msgs.forEach(function (m) {
            var id = m.getId();
            if (seen[id] || m.isDraft() || m.getDate().getTime() < since) return;
            seen[id] = true;
            var fromOwn = own.indexOf(YGmail.addressOf(m.getFrom())) >= 0;
            if (fromOwn && !(settings.trial && YGmail.isDummy(m.getSubject()))) return;
            out.push(m);
          });
        });
        if (threads.length < 100) break;
      }
    });
    out.sort(function (a, b) { return a.getDate().getTime() - b.getDate().getTime(); });
    return out;
  }

  /**
   * 試しのはじめを残す（12/9）。初めての試し（1通ずつの結果がまだない）ならこの回の時刻、続きならこれまでで早い方。
   * 突き合わせで、これより前に受けた予約を比べないため
   */
  function noteTryFrom(since, fresh) {
    var p = PropertiesService.getScriptProperties();
    var cur = Number(p.getProperty(TRY_FROM)) || 0;
    if (fresh || !cur || since < cur) p.setProperty(TRY_FROM, String(since));
  }

  /**
   * 過去のメールを試しに読む（台帳に書かない）。maxMs だけ読んだら止め、続きは次に呼んだとき。
   * 読み始める時刻（days 日前）は試しのはじめとして残す（noteTryFrom）。
   * 返り値: {read, remaining, counts, stopped}
   */
  function tryPast(days, maxMs) {
    var t0 = Date.now();
    var since = t0 - days * 24 * 3600 * 1000;
    var settings = YSheets.readSettings();
    var rooms = YSheets.readRooms();
    var ctx = ctxOf(settings, rooms);
    var sh = sheetOf(TRY, TRY_HEAD);
    var done = {};
    values(sh).slice(1).forEach(function (r) { if (r[3] && r[3] !== 'やり直し') done[r[0]] = true; });
    noteTryFrom(since, !Object.keys(done).length);
    var rows = readTryLedger();
    var msgs = pastMessages(settings, since).filter(function (m) { return !done[m.getId()]; });
    var counts = {}, read = 0, stopped = '';
    var lines = [];
    for (var i = 0; i < msgs.length; i++) {
      if (Date.now() - t0 > maxMs) break;
      var m = msgs[i];
      var mail = YGmail.toMail(m);
      var reads = YGemini.readMail(mail, rooms, settings);
      var d = YFlow.decide(mail, reads, ctx, { rows: rows, nowMs: Date.now(), firstSeenMs: m.getDate().getTime() });
      if (d.aiStop) { stopped = d.logReason; break; }
      if (d.result === '済み') rows = YLedger.applyOps(rows, d.ops, ctx.now);
      var b = d.booking || (d.review ? { numbers: String(d.review.numbers || '').split(' / '), checkin: d.review.checkin, checkout: d.review.checkout } : null);
      var roomText = d.review ? YRooms.roomCellOf(d.review.roomIds, ctx.roomIndex) : '';
      lines.push([m.getId(), mail.receivedAt, mail.subject, YReview.resultJa(d.result, true), b ? (b.numbers || []).join(' / ') : '',
        roomText || (b ? (b.rooms || []).map(function (r) { return ctx.roomName(r.id) || ''; }).join('・') : ''), b ? b.checkin || '' : '', b ? b.checkout || '' : '', d.logReason || '']);
      counts[d.result] = (counts[d.result] || 0) + 1;
      read += 1;
    }
    // 件名や理由が「=」で始まっていても式にならないようにする
    if (lines.length) sh.getRange(sh.getLastRow() + 1, 1, lines.length, TRY_HEAD.length).setValues(lines.map(function (r) { return r.map(YSheets.toCell); }));
    writeTryLedger(rows);
    return { read: read, remaining: msgs.length - read, counts: counts, stopped: stopped };
  }

  /**
   * 「突き合わせ用」フォルダの一覧と突き合わせ、「突き合わせ」シートに書く。useTry なら試しの台帳と、そうでなければいまの台帳と比べる。
   * 一覧の行は予約日で絞ってから比べる（YSalesGas.matchRows）。シートに書くのは台帳の予約キー・部屋・日付・一覧のファイル名と行番号だけ
   * （一覧のお名前・住所・電話などのセルは写さない。読めない行の部屋の欄の言葉は、YMatch が伏せて30字で切った物）。
   * 返り値: {ok, lines（件数の言い方）, res, problems, missing（読めなかったときの文）}
   */
  function compareFolder(useTry, mapping) {
    var src = YSalesGas.matchRows(useTry ? 'try' : 'now', mapping);
    if (!src.ok) return { ok: false, missing: [src.stop] };
    var rooms = YSheets.readRooms();
    var index = YRooms.buildIndex(rooms);
    var all = { rows: [], problems: [], duplicates: [], missing: [] };
    src.groups.forEach(function (g) {
      if (g.values.length < 2) return;  // 予約日で全部を除いた一覧
      var parsed = YMatch.parseSheet(g.values, rooms, index, mapping || {}, g.odd);
      if (parsed.missing.length) { all.missing.push('列が見つかりません: ' + parsed.missing.join('・')); return; }
      var at = function (line) { return g.where[line - 1] || line + '行目'; };
      parsed.rows.forEach(function (r) { r.where = at(r.line); all.rows.push(r); });
      parsed.problems.forEach(function (x) { all.problems.push({ line: x.line, where: at(x.line), why: x.why, count: x.count }); });
      parsed.duplicates.forEach(function (d) {
        all.duplicates.push({ line: d.line, where: at(d.line), keptWhere: at(d.keptLine), same: d.same, byUpdated: d.byUpdated });
      });
    });
    // 比べられる行が1つもなければ比べない（比べる日付の範囲が決まらず、台帳の全部が「台帳だけにある」に出てしまう）
    if (!all.rows.length) {
      var bad = all.problems.reduce(function (n, p) { return n + (p.count > 1 ? p.count : 1); }, 0);
      return { ok: false, missing: ['「突き合わせ用」フォルダの一覧に、比べられる行がありませんでした' + (bad ? '（読めない行 ' + bad + '件）' : '')].concat(all.missing, src.lines) };
    }
    var ledgerRows = useTry ? readTryLedger() : YSheets.readLedger().rows;
    var res = YMatch.compare(ledgerRows, all.rows);
    var lines = YMatch.summaryLines(res, all.problems, all.duplicates).concat(all.missing, src.lines);
    var out = sheetOf(OUT, null);
    out.clear();
    var table = [['突き合わせ（' + (useTry ? '過去のメールを試しに読んだ台帳' : 'いまの台帳') + ' と 宿研の一覧）', '', '', '', ''], ['作った時刻: ' + fmt(new Date()), '', '', '', '']];
    lines.forEach(function (l) { table.push([l, '', '', '', '']); });
    table.push(['', '', '', '', ''], ['違いの種類', '台帳（予約キー）', '台帳の部屋・日付', '宿研の一覧（行）', '宿研の部屋・日付']);
    var nm = function (id) { for (var i = 0; i < rooms.length; i++) if (rooms[i].id === id) return rooms[i].name; return id || ''; };
    var stay = function (r) { return r ? (r.roomId ? nm(r.roomId) : (r.group || []).map(nm).join('か')) + ' ' + r.checkin + '〜' + r.checkout : ''; };
    // 2部屋の行は部屋の数だけ比べるので、同じ行が2回出ることがある。「（2室）」で見分ける
    var where = function (s) { return s.where + (s.roomCount >= 2 ? '（' + s.roomCount + '室）' : ''); };
    res.pairs.forEach(function (p) { table.push([p.type, p.ledger.key, stay(p.ledger), where(p.sheet), stay(p.sheet)]); });
    res.cancelMismatch.forEach(function (p) { table.push(['宿研では取消・台帳では確定', p.ledger.key, stay(p.ledger), where(p.sheet), stay(p.sheet)]); });
    res.onlyLedger.forEach(function (l) { table.push(['台帳だけにある' + (l.direct ? '（電話など）' : ''), l.key, stay(l), '', '']); });
    res.onlySheet.forEach(function (s) { table.push(['宿研だけにある' + (s.direct ? '（電話など）' : ''), '', '', where(s), stay(s)]); });
    all.problems.forEach(function (p) { table.push(['宿研の一覧で読めない行', '', '', p.where, p.why]); });
    all.duplicates.forEach(function (d) {
      table.push(['宿研の一覧で同じ予約が2回', '', '', d.where, d.same ? d.keptWhere + 'と同じなので1つにした'
        : d.keptWhere + 'と日付・取消・部屋・部屋の数のどれかが違う。' + (d.byUpdated ? '更新日の新しい' : 'あとの') + d.keptWhere + 'を使った']);
    });
    out.getRange(1, 1, table.length, 5).setValues(table.map(function (r) { return r.map(YSheets.toCell); }));
    return { ok: true, lines: lines, res: res, problems: all.problems, missing: [] };
  }

  /** 数のまとめ: 処理ログを数えて「数のまとめ」シートに書く。台帳・要確認・処理ログには何も書かない */
  function countSheet() {
    var madeAt = fmt(new Date());
    // 処理ログは毎晩、60日より前の行を消す（src/gas_main.js）。それより前に届いた行は一部だけ残っているので数えない
    var sum = YCount.summarize(YSheets.readLog().rows, { from: YDates.addDays(madeAt.slice(0, 10), -YCount.KEEP_DAYS) });
    var table = YCount.table(sum, madeAt).map(function (r) { return r.map(function (v) { return typeof v === 'string' ? YSheets.toCell(v) : v; }); });
    var out = sheetOf(COUNT, null);
    out.clear();
    out.getRange(1, 1, table.length, YCount.WIDTH).setValues(table);
    // 見た目（列の幅・見出しの折り返し・太字）。見た目なので、できなくても数は残す
    try {
      var L = YCount.layout(table), WS = SpreadsheetApp.WrapStrategy;
      if (out.setColumnWidth) out.setColumnWidth(1, L.firstWidth);
      L.heads.forEach(function (r) {
        var g = out.getRange(r, 1, 1, YCount.WIDTH);
        if (WS) g.setWrapStrategy(WS.WRAP);
        g.setFontWeight('bold');
      });
      L.titles.forEach(function (r) { out.getRange(r, 1).setFontWeight('bold'); });
    } catch (e) { /* 見た目だけ */ }
    return { sum: sum, lines: YCount.lines(sum, madeAt), sheet: out };
  }

  return { tryPast: tryPast, compareFolder: compareFolder, readTryLedger: readTryLedger, countSheet: countSheet,
    SHEETS: { OUT: OUT, TRY: TRY, TRY_LEDGER: TRY_LEDGER, COUNT: COUNT }, TRY_FROM: TRY_FROM };
})();

/** メニュー: 過去のメールで試す（台帳に書かない） */
function tryPastMails() {
  var ui = SpreadsheetApp.getUi();
  var p = PropertiesService.getScriptProperties();
  var days = Number(p.getProperty('TRY_DAYS')) || 0;
  if (!days) {
    var r = ui.prompt('過去のメールで試す（台帳に書かない）', '何日前からのメールを読みますか（例: 60）。台帳・カレンダー・知らせのメールには何も書きません', ui.ButtonSet.OK_CANCEL);
    if (r.getSelectedButton() !== ui.Button.OK) return;
    days = Number(YDates.nfkc(r.getResponseText()).replace(/[^\d]/g, '')) || 60;
    p.setProperty('TRY_DAYS', String(days));
  }
  var res = YMatchGas.tryPast(days, 4.5 * 60 * 1000);
  var c = res.counts;
  var msg = '読んだメール ' + res.read + '通（' + Object.keys(c).map(function (k) { return YReview.resultJa(k, true) + ' ' + c[k]; }).join('・') + '）。' +
    (res.stopped ? 'AI が止まりました: ' + res.stopped + '。直してからもう一度押してください。' : res.remaining ? '残り ' + res.remaining + '通。もう一度押すと続きから読みます。' : 'すべて読みました。');
  if (!res.remaining && !res.stopped) p.deleteProperty('TRY_DAYS');
  ui.alert('過去のメールで試す', msg + '\n1通ずつの結果は「試しの読み込み」シートにあります。', ui.ButtonSet.OK);
}

/** メニュー: 宿研の一覧と突き合わせる（「突き合わせ用」フォルダの一覧と台帳を比べる） */
function compareWithYadoken() {
  var ui = SpreadsheetApp.getUi();
  var useTry = false;
  if (YMatchGas.readTryLedger().length) {
    useTry = ui.alert('宿研の一覧と突き合わせる', '過去のメールを試しに読んだ台帳と比べますか？（「いいえ」なら、いまの台帳と比べます）', ui.ButtonSet.YES_NO) === ui.Button.YES;
  }
  var r = YMatchGas.compareFolder(useTry);
  ui.alert('宿研の一覧と突き合わせる', r.ok ? r.lines.join('\n') + '\n\nどの予約かは「突き合わせ」シートにあります。' : r.missing.join('\n'), ui.ButtonSet.OK);
}

/** メニュー: 数のまとめを作る（処理ログから。お名前・予約番号・件名は出さない） */
function makeCountSheet() {
  var ui = SpreadsheetApp.getUi();
  var r = YMatchGas.countSheet();
  // シートを前に出してから知らせる（押したらすぐ数のまとめが見えるように）
  r.sheet.activate();
  ui.alert('数のまとめ', r.lines.join('\n') + '\n\n週ごと・サイトごと・理由ごとの数は「数のまとめ」シートにあります。', ui.ButtonSet.OK);
}
