/**
 * Gmail からメールを拾う（GAS）。
 * Gmail のラベルはスレッド単位で、同じサイトの通知が1つのスレッドにまとまることがある。
 * だからメール1通ずつの番号で「済み・要確認・やり直し」を処理ログに記録して、重ねて読まない。
 */
var YGmail = (function () {
  var LOOKBACK_MS = 30 * 24 * 3600 * 1000;
  // ラベルのスレッドは新しい順に100本ずつ見る。まだ済んでいないメールがあるページの次も見る（MAX_PAGES まで）
  var THREADS_PER_LABEL = 100;
  var MAX_PAGES = 10;
  // スレッドの一覧に出てこなかった「やり直し」のメールを、番号で取りにいく数と、さかのぼる日数
  var RETRY_BY_ID = 20;
  var RETRY_DAYS = 3;
  var DONE = ['済み', '要確認', '対象外', '読み飛ばし', '自分のメール', '古いので読まない'];

  function addressOf(from) {
    var m = /<([^>]+)>/.exec(String(from || ''));
    return (m ? m[1] : String(from || '')).trim().toLowerCase();
  }

  function ownAddresses(settings) {
    var own = settings.ownAddresses.slice();
    try {
      var me = Session.getEffectiveUser().getEmail();
      if (me) own.push(String(me).toLowerCase());
    } catch (e) { /* 取れなければ設定のアドレスだけ */ }
    return own;
  }

  function isDummy(subject) { return /^【ダミー】/.test(String(subject || '')); }

  /** シートに書いた「yyyy-MM-dd HH:mm:ss」（スクリプトのタイムゾーン）を時刻に戻す。実行環境の時差には頼らない */
  function parseTime(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(String(s || ''));
    if (!m) return null;
    var off = Utilities.formatDate(new Date(), YSheets.tz(), 'XXX');
    var iso = m[1] + '-' + m[2] + '-' + m[3] + 'T' + m[4] + ':' + m[5] + ':' + (m[6] || '00') + (off === 'Z' || !off ? 'Z' : off);
    var ms = Date.parse(iso);
    return isNaN(ms) ? null : ms;
  }

  function retryDue(entry, nowMs, settings) {
    if (entry.result !== 'やり直し') return false;
    var last = parseTime(entry.time) || 0;
    var waitLedger = String(entry.reason || '').indexOf('元の予約を待っている') >= 0;
    var gap = waitLedger ? (settings.trial ? 5 : 60) * 60 * 1000 : 4 * 60 * 1000;
    return nowMs - last >= gap;
  }

  /**
   * 読む候補のメール（古い順）。
   * 使い始める前のメールは読まない。使い始めたあとで30日より古いもの（止まっていた間に届いたものなど）は、
   * 読まずに「古いので読まない」と記録し、毎朝の一覧に出す（黙って捨てない）。
   *
   * スレッドは新しい順に100本ずつ見る。その100本に、まだ済んでいないメールが1通でもあれば、次の100本も見る。
   * 古い順に読むので、まだ読んでいないメールはいつも新しい側にかたまる。読むメールのないページまで見れば、その先にはない。
   * 例外は、元の予約を待っている「やり直し」のメール（あとから届いたメールが先に済む）。一覧に出てこなかった分は、読み直す時刻に番号で取りにいく
   */
  function candidates(settings, log, nowMs) {
    var seen = {}, out = [], warnings = [];
    var own = ownAddresses(settings);
    var setupAt = Number(PropertiesService.getScriptProperties().getProperty('SETUP_AT')) || 0;
    /** メール1通を見る。返り値は、この回に読むメールか（次のページを見るかを決める） */
    function look(m) {
      var id = m.getId();
      if (seen[id]) return false;
      seen[id] = true;
      if (m.isDraft()) return false;
      var t = m.getDate().getTime();
      var entry = log.byKey[id];
      if (entry && DONE.indexOf(entry.result) >= 0) return false;
      if (setupAt && t < setupAt - 24 * 3600 * 1000) return false;
      if (!entry && nowMs - t > LOOKBACK_MS) {
        // 30〜60日前に届いて読んでいないものだけを「古いので読まない」と記録する。
        // それより古いものは、処理ログを夜に消した後の読み済みのメールなので黙って飛ばす
        if (nowMs - t <= 2 * LOOKBACK_MS) { out.push({ message: m, old: true }); return true; }
        return false;
      }
      // まだ読み直す時刻でない「やり直し」は、次のページを見る理由にしない（元の予約を待っている間、毎回2ページ目まで見ることになる）
      if (entry && !retryDue(entry, nowMs, settings)) return false;
      var fromOwn = own.indexOf(addressOf(m.getFrom())) >= 0;
      if (fromOwn && !(settings.trial && isDummy(m.getSubject()))) {
        out.push({ message: m, own: true });
        return true;
      }
      out.push({ message: m, own: false });
      return true;
    }
    var labels = [];
    settings.labels.forEach(function (name) {
      var label = GmailApp.getUserLabelByName(name);
      if (!label) {
        warnings.push('Gmail のラベル「' + name + '」が見つかりません（設定の「読むラベル」）');
        return;
      }
      labels.push(name);
      for (var page = 0; page < MAX_PAGES; page++) {
        var threads = label.getThreads(page * THREADS_PER_LABEL, THREADS_PER_LABEL);
        if (!threads.length) break;
        var open = 0;
        GmailApp.getMessagesForThreads(threads).forEach(function (msgs) {
          msgs.forEach(function (m) { if (look(m)) open += 1; });
        });
        if (threads.length < THREADS_PER_LABEL || !open) break;
        if (page === MAX_PAGES - 1) {
          warnings.push('Gmail のラベル「' + name + '」に、まだ読んでいないメールのスレッドが' + (MAX_PAGES * THREADS_PER_LABEL) +
            '本より多くあります。新しい' + (MAX_PAGES * THREADS_PER_LABEL) + '本を古い順に読みます。それより古いメールは Gmail で確かめてください');
        }
      }
    });
    // スレッドの一覧に出てこなかった「やり直し」のメール（元の予約を待っている間に、あとのメールが100本より多く済んだとき）。
    // 番号で取り、読むラベルが付いたままで、ごみ箱に入っていなければ候補に戻す
    var tried = 0;
    (log.rows || []).forEach(function (entry) {
      var id = String(entry.messageId || '');
      if (!id || seen[id] || entry.result !== 'やり直し' || log.byKey[id] !== entry) return;
      var last = parseTime(entry.time) || 0;
      if (nowMs - last > RETRY_DAYS * 24 * 3600 * 1000 || tried >= RETRY_BY_ID || !retryDue(entry, nowMs, settings)) return;
      tried += 1;
      try {
        var m = GmailApp.getMessageById(id);
        if (!m || (m.isInTrash && m.isInTrash())) return;
        var has = m.getThread().getLabels().some(function (l) { return labels.indexOf(l.getName()) >= 0; });
        if (has) look(m);
      } catch (e) { /* 消されたメールなどは取れない。そのままにする */ }
    });
    out.sort(function (a, b) { return a.message.getDate().getTime() - b.message.getDate().getTime(); });
    return { items: out, warnings: warnings };
  }

  /** AI に渡す形にする（本文はメールアドレスと電話番号を伏せる） */
  function toMail(m) {
    var tz = YSheets.tz();
    var d = m.getDate();
    var html = '';
    try { html = m.getBody(); } catch (e) { html = ''; }
    var body = YSchema.chooseBody(m.getPlainBody(), html);
    var subject = String(m.getSubject() || '').replace(/^【ダミー】/, '');
    return {
      id: m.getId(),
      subject: subject,
      from: m.getFrom(),
      body: YSchema.maskBody(body),
      receivedAt: Utilities.formatDate(d, tz, 'yyyy-MM-dd HH:mm'),
      receivedYmd: Utilities.formatDate(d, tz, 'yyyy-MM-dd')
    };
  }

  return { candidates: candidates, toMail: toMail, addressOf: addressOf, parseTime: parseTime, isDummy: isDummy };
})();
