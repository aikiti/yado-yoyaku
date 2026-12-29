/**
 * ダッシュボードの GAS の部分。Web アプリとして開いたとき（doGet）に画面を返す。
 * - 開くたびに台帳を読まない。5分おきの回などが作った「まとめ」をキャッシュから読むだけ。
 * - キャッシュが消えていたとき・日付が変わっていたとき・「最新にする」を押したときだけ、台帳を読んで作り直す。
 * - 開いたままの画面は1分ごとに dashPoll で問い合わせ、5分おきの回やフォームで表が作り直されていたら dashFragment で入れ替える。
 * - 開けるのはスクリプトの持ち主だけ。公開設定（appsscript.json の webapp: 自分として実行・自分だけ）に加え、
 *   開いた人が持ち主だと確かめられないときは中身を出さない（分からなければ止める）。
 * - 売上（12/9）: 設定「月のまとめに売上を出す」がはいなら、予約者一覧を読んだ月の数（YSalesGas）と知らせを渡す。
 *   売上の所で止まっても、画面は売上なしで出す。
 * - 目標: 設定の月ごとの売上と稼働率の目標（readSettings の targets）を月のまとめに渡す。
 */
var YDashGas = (function () {
  var KEY = 'DASH_V' + YDash.VERSION;
  // キャッシュは1つ100KBまで。日本語は1字3バイトなので、3万字ずつに分ければ必ず収まる
  var CHUNK = 30000;
  var TTL = 21600;        // 6時間（キャッシュに置ける長さの上限）
  var REBUILD_MS = 5 * 3600 * 1000;

  function props() { return PropertiesService.getScriptProperties(); }
  function cache() { return CacheService.getScriptCache(); }

  function pendingOf(e) {
    return e.log.rows.filter(function (r) { return r.result === 'やり直し'; }).length;
  }

  function showSales(e) { return !!(e.settings && e.settings.salesShow !== false); }

  /** 売上の印（出すか・予約者一覧を読んだ時刻・読めなかった物の印）。読めなければ「?」（画面は作り直す側に倒す） */
  function salesMark(e) {
    if (!showSales(e)) return '0';
    try {
      return '1:' + YSalesGas.readAt() + ':' + YSalesGas.problemKey();
    } catch (err) {
      return '?';
    }
  }

  /** 設定の月ごとの目標の印。目標だけを書き換えたときも画面を作り直す。読めなければ「?」 */
  function targetMark(e) {
    try {
      return JSON.stringify((e.settings && e.settings.targets) || null);
    } catch (err) {
      return '?';
    }
  }

  function fingerprintOf(e) {
    return YDash.fingerprint(e.ledger.rows, e.reviews.rows, pendingOf(e), {
      rooms: e.rooms.map(function (r) { return [r.id, r.name, r.color, r.hex, r.capacity].join(':'); }).join(','),
      inn: e.settings.innName,
      aki: props().getProperty('AKI_PROBLEM') ? '1' : '',
      sales: salesMark(e),
      targets: targetMark(e)
    });
  }

  /** 3万字ずつに分ける。絵文字などの2つで1字の文字を、分け目で割らない */
  function split(json) {
    var out = [], i = 0;
    while (i < json.length) {
      var end = Math.min(json.length, i + CHUNK);
      var c = json.charCodeAt(end - 1);
      if (end < json.length && c >= 0xD800 && c <= 0xDBFF) end -= 1;
      out.push(json.slice(i, end));
      i = end;
    }
    return out.length ? out : [''];
  }

  function put(snap, fp) {
    var parts = split(JSON.stringify(snap));
    var map = {};
    parts.forEach(function (p, i) { map[KEY + '_' + i] = p; });
    map[KEY + '_n'] = String(parts.length);
    cache().putAll(map, TTL);
    var pr = props();
    pr.setProperty('DASH_AT', String(Date.now()));
    pr.setProperty('DASH_DATE', snap.today.ymd);
    if (fp) pr.setProperty('DASH_FP', fp);
    pr.deleteProperty('DASH_ERROR');
  }

  function get() {
    var c = cache();
    var n = Number(c.get(KEY + '_n'));
    if (!n) return null;
    var keys = [];
    for (var i = 0; i < n; i++) keys.push(KEY + '_' + i);
    var got = c.getAll(keys);
    var parts = [];
    for (var j = 0; j < keys.length; j++) {
      if (got[keys[j]] === null || got[keys[j]] === undefined) return null;
      parts.push(got[keys[j]]);
    }
    try {
      var snap = JSON.parse(parts.join(''));
      return snap && snap.version === YDash.VERSION ? snap : null;
    } catch (e) {
      return null;
    }
  }

  /** 作り直しに失敗した印（時刻つき）。作れたら消す。画面の見出しに赤い字で出す */
  function markError(where, err) {
    props().setProperty('DASH_ERROR', YMain.now() + ' ' + where + ': ' + (err && err.message ? err.message : err));
  }

  function links() {
    var ss = YSheets.ss();
    var base = ss.getUrl();
    function at(name) {
      var sh = YSheets.sheet(name);
      return sh ? base + '#gid=' + sh.getSheetId() : base;
    }
    var folder = '';
    try { folder = YSalesGas.folderUrl(); } catch (err) { folder = ''; }
    return { review: at(YSheets.N.review), ledger: at(YSheets.N.ledger), grid: at(YSheets.N.grid), sheet: base, salesFolder: folder };
  }

  /**
   * 画面に渡す売上（{sales: {'YYYY-MM': 月の数}, notes: [知らせ]}）。出さない設定・読めないときは null（売上の段を出さない）。
   * 月の数がまだ1つもなくても {} を渡す（「まだ」の出方になる）
   */
  function salesOf(e, today) {
    if (!showSales(e)) return null;
    try {
      return { sales: YSalesGas.monthsFor(today), notes: YSalesGas.notes() };
    } catch (err) {
      return null;
    }
  }

  /** 仕組みを入れた日（YYYY-MM-DD。初期設定の SETUP_AT）。入れていなければ '' */
  function sinceYmd() {
    var at = Number(props().getProperty('SETUP_AT')) || 0;
    return at ? Utilities.formatDate(new Date(at), YSheets.tz(), 'yyyy-MM-dd') : '';
  }

  /** 祝日を読み始める日: 月ごとの一覧のいちばん古い月（入れた月か13か月前の新しい方）と先月の、早い方の1日 */
  function holidaysFrom(t, since) {
    var p = YDates.parse(t), cur = p.y * 12 + (p.m - 1);
    var sp = since ? YDates.parse(since) : null;
    var i = Math.min(Math.max(sp ? sp.y * 12 + (sp.m - 1) : cur - 1, cur - 12), cur - 1);
    return YDates.ymd(Math.floor(i / 12), i % 12 + 1, 1);
  }

  /** いまの台帳などから、画面用のまとめを作る（e は YMain.env() の結果） */
  function build(e) {
    var t = YMain.today();
    var since = sinceYmd();
    var sales = salesOf(e, t);
    return YDash.snapshot({
      today: t,
      builtAt: YMain.now(),
      innName: e.settings.innName,
      rows: e.ledger.rows,
      reviews: e.reviews.rows,
      rooms: e.rooms,
      yado: YLedger.yadoPending(e.ledger.rows, t),
      // 稼働表（今日から90日）と、月のまとめ・月ごとの一覧（いちばん古い月の1日から）の分
      holidays: YCal.holidays(holidaysFrom(t, since), YDates.addDays(t, 90)),
      since: since,
      ledgerProblems: YViews.ledgerProblems(e.ledger.rows, e.roomsById),
      ledgerDoubts: YViews.ledgerDoubts(e.ledger.rows, e.ledger.keyless, t),
      akiProblem: props().getProperty('AKI_PROBLEM') ? String(props().getProperty('AKI_PROBLEM')).slice(0, 16) + ' から' : '',
      pendingRetries: pendingOf(e),
      links: links(),
      // 売上（12/9）。渡さなければ月のまとめに売上の段も、月ごとの売上の一覧も出ない
      sales: sales ? sales.sales : undefined,
      salesNotes: sales ? sales.notes : [],
      // 設定の月ごとの目標。月のまとめに目標を出す
      targets: e.settings.targets,
      days: 90
    });
  }

  /**
   * 5分おきの回・毎晩・毎朝の終わりに呼ぶ。
   * 画面に出る項目が変わったとき（手で直した台帳・部屋の名前も含む）・日付が変わったとき・5時間たったときだけ作り直す。
   */
  function refresh(e, force) {
    try {
      var p = props();
      if (e.settings && (e.settings.dashUrl || '') !== (p.getProperty('DASH_URL') || '')) p.setProperty('DASH_URL', e.settings.dashUrl || '');
      var at = Number(p.getProperty('DASH_AT')) || 0;
      var fp = fingerprintOf(e);
      if (force || fp !== p.getProperty('DASH_FP') || Date.now() - at > REBUILD_MS || p.getProperty('DASH_DATE') !== YMain.today()) {
        put(build(e), fp);
      }
    } catch (err) {
      // 画面のまとめが作れなくても、予約の読み込みは止めない。見出しに「新しくできていません」と出す
      markError('まとめの作り直し', err);
    }
  }

  /** 開くたびに読む軽い値（最後にうまく動いた時刻・AI の状態・作り直しの失敗） */
  function live() {
    var p = props();
    var last = p.getProperty('LAST_SUCCESS') || '';
    var ms = YGmail.parseTime(last);
    // ScriptApp.getService().getUrl() は公開した版でない URL を返すことがあるので、設定シートの URL を使う
    var url = p.getProperty('DASH_URL') || '';
    return {
      lastSuccess: last,
      aiStatus: p.getProperty('AI_STATUS') || '',
      staleMinutes: ms ? Math.floor((Date.now() - ms) / 60000) : null,
      dashError: p.getProperty('DASH_ERROR') || '',
      url: url
    };
  }

  /**
   * 開いた人が持ち主だと確かめられたときだけ通す（分からなければ止める）。
   * 個人のアカウントで「自分として実行」の Web アプリは、持ち主以外が開くとアドレスが空で返る。
   */
  function ownerOk() {
    var active = '', owner = '';
    try { active = String(Session.getActiveUser().getEmail() || '').toLowerCase(); } catch (x) { active = ''; }
    try { owner = String(Session.getEffectiveUser().getEmail() || '').toLowerCase(); } catch (x) { owner = ''; }
    return active !== '' && active === owner;
  }

  function output(html) {
    return HtmlService.createHtmlOutput(html).setTitle('予約の様子').addMetaTag('viewport', 'width=device-width, initial-scale=1');
  }

  function rebuildNow() {
    var e = YMain.env();
    var snap = build(e);
    put(snap, fingerprintOf(e));
    return snap;
  }

  /**
   * 開いたとき・開いたままで入れ替えるときの中身を決める。
   * 返り値: {kind: 'deny'（持ち主でない）|'setup'（初期設定の前）|'stopped'（見出しが変わって止まっている）|'dash', snap, text}
   */
  function content(ev) {
    if (!ownerOk()) return { kind: 'deny' };
    if (!YSheets.sheet(YSheets.N.ledger) && !props().getProperty('SETUP_AT')) return { kind: 'setup' };
    // 見出しの行が変わって仕組みが止まっているときは、止まっている画面にする（5分おきの回が見比べて残した印）
    var stopped = props().getProperty('HEADER_PROBLEM');
    if (stopped) return { kind: 'stopped', text: stopped };
    var wantFresh = !!(ev && ev.parameter && ev.parameter.r === '1');
    var snap = wantFresh ? null : get();
    if (!snap || snap.today.ymd !== YMain.today()) {
      // 作り直す前に見出しを見比べる（ずれた台帳から画面を作らない）。開くたびには読まない
      var hp = YSheets.headerProblems();
      if (hp.length) return { kind: 'stopped', text: YSheets.describeHeaderProblems(hp).screen };
      if (wantFresh) {
        // 「最新にする」: ほかの処理と同時に作らないよう鍵を取る。取れなければキャッシュのものを出す
        var lock = LockService.getScriptLock();
        if (lock.tryLock(10000)) {
          try { snap = rebuildNow(); } catch (err) { markError('最新にする', err); } finally { lock.releaseLock(); }
        }
        if (!snap) snap = get();
      }
      if (!snap || snap.today.ymd !== YMain.today()) {
        try {
          snap = rebuildNow();
        } catch (err) {
          markError('開いたときの作り直し', err);
          if (!snap) throw err;
        }
      }
    }
    return { kind: 'dash', snap: snap };
  }

  /** 開くたびに読む値に、表の目印（作り直すたびに変わる）と確かめた時刻を足す */
  function liveFor(c) {
    var lv = live();
    lv.stamp = String(props().getProperty('DASH_AT') || '');
    lv.checkedAt = YMain.now();
    lv.stopped = c.kind === 'stopped';
    lv.poll = true;
    return lv;
  }

  function serve(ev) {
    var c = content(ev);
    if (c.kind === 'deny') {
      return output(YDashHtml.renderMessage('この画面は開けません', 'この画面は、仕組みを入れたアカウントの人だけが見られます。'));
    }
    if (c.kind === 'setup') {
      return output(YDashHtml.renderMessage('まだ準備ができていません', 'スプレッドシートのメニュー「予約の仕組み → 初期設定」を先にしてください。'));
    }
    var lv = liveFor(c);
    if (c.kind === 'stopped') return output(YDashHtml.renderStopped(c.text, lv));
    return output(YDashHtml.render(c.snap, lv));
  }

  /**
   * 開いたままの画面が1分ごとに呼ぶ（dashPoll）。表の目印と、見出しの右の軽い値だけを返す。
   * 読むだけで鍵は取らない（5分おきの回とぶつからない）。設定の値は1回でまとめて読む（1日の読み書きの回数を増やしすぎない）。
   */
  function poll() {
    if (!ownerOk()) return { ok: false };
    var all = props().getProperties();
    var last = all.LAST_SUCCESS || '';
    var ms = YGmail.parseTime(last);
    var stale = ms ? Math.floor((Date.now() - ms) / 60000) : null;
    return {
      ok: true,
      stamp: String(all.DASH_AT || ''),
      stopped: !!all.HEADER_PROBLEM,
      dashErr: all.DASH_ERROR ? 1 : 0,
      last: YDashHtml.timeLabel(last, YMain.today()),
      stale: stale && stale > 20 ? '自動の読み込みが' + YDashHtml.durationText(stale) + '止まっています' : ''
    };
  }

  /** 表が変わったときに画面が呼ぶ（dashFragment）。入れ替える中身を返す */
  function fragment() {
    var c;
    try { c = content({}); } catch (err) { markError('開いたままの入れ替え', err); return { ok: false }; }
    if (c.kind === 'deny' || c.kind === 'setup') return { ok: false };
    var lv = liveFor(c);
    return {
      ok: true, stamp: lv.stamp, stopped: lv.stopped, dashErr: lv.dashError ? 1 : 0,
      html: c.kind === 'stopped' ? YDashHtml.stoppedApp(c.text) : YDashHtml.app(c.snap, lv)
    };
  }

  return { serve: serve, poll: poll, fragment: fragment, refresh: refresh, build: build, put: put, get: get, split: split, markError: markError };
})();

/** Web アプリとして開いたとき */
function doGet(e) {
  try {
    return YDashGas.serve(e);
  } catch (err) {
    try { YDashGas.markError('開いたとき', err); } catch (x) { /* 印が書けなくても画面は返す */ }
    return HtmlService.createHtmlOutput(YDashHtml.renderMessage('いまは表示できません',
      '少し時間をおいて開き直してください。続くときはスプレッドシートを見てください。')).setTitle('予約の様子')
      .addMetaTag('viewport', 'width=device-width, initial-scale=1');
  }
}

/** 開いたままのダッシュボードが1分ごとに呼ぶ。表が新しくなったかを返す（持ち主だけ） */
function dashPoll(stamp) { return YDashGas.poll(stamp); }

/** 開いたままのダッシュボードが、表が新しくなったときに呼ぶ。入れ替える中身を返す（持ち主だけ） */
function dashFragment() { return YDashGas.fragment(); }

/** スプレッドシートのメニュー「ダッシュボードを開く」 */
function openDashboard() {
  var ui = SpreadsheetApp.getUi();
  var url = YSheets.readSettings().dashUrl;
  if (!url) {
    ui.alert('ダッシュボードの URL がまだ入っていません。説明書の「ダッシュボードを公開する」の手順で公開し、出てきた URL を設定シートの「ダッシュボードのURL」に貼ってください');
    return;
  }
  PropertiesService.getScriptProperties().setProperty('DASH_URL', url);
  openLinkDialog('ダッシュボード', url, 'このアカウントで Google にログインしている Chrome で開いてください。');
}
