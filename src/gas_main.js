/**
 * 本体（GAS）。メニュー・初期設定・5分おきの読み込み・毎晩の点検・毎朝の一覧・フォームの受け取り。
 * メニューや自動実行から名前で呼ぶ関数は、このファイルの下のほうに並べてある（Y_HANDLERS）。
 * 売上（12/9）: 毎晩2時の点検のあとに予約者一覧を読み（YSalesGas）、毎朝のメールの本文に先月の売上の段を出す。
 * 売上の読みが失敗しても、予約の仕組み（メールの読み込み・カレンダー・毎朝の一覧）は止めない。【止まっています】の知らせにもしない。
 */
var YMain = (function () {
  var MAX_CAL_OPS = 150;
  // 予約者一覧の読み込みの後回しの印（毎晩の回で時間が足りなかったとき。5分おきの回の空き時間で読む）
  var SALES_PENDING = 'SALES_PENDING';
  // 毎晩の回を始めてからこれを過ぎていたら、予約者一覧は読まずに後回しにする（6分の打ち切りは try で受けられないため）
  var SALES_LATE_MS = 4 * 60 * 1000;
  // 読む途中で時間が足りずにやめた回の数（続いた分）。SALES_MAX_DEFERS 回続いたら、その夜はもう読まずに知らせる。
  // 上限がないと、読みきれない間は5分おきの回が毎回5分近く動き、1日の実行時間を使い切って予約の仕組みごと止まるため（12/9 見直し）
  var SALES_DEFERS = 'SALES_DEFERS';
  var SALES_MAX_DEFERS = 2;
  // 控えのフォルダを作り直した知らせを毎朝の一覧に出す日数（一度は目に入るように）
  var REMADE_DAYS = 7;
  // 空きのカレンダーは1回に30件まで（初めの180日分は30分ほどでそろう。短い時間に作りすぎると Google に止められるため）
  var MAX_AKI_OPS = 30;
  var SKIPPED = ['読み飛ばし', '自分のメール', '古いので読まない'];

  function tz() { return YSheets.tz(); }
  function fmt(d) { return Utilities.formatDate(d, tz(), 'yyyy-MM-dd HH:mm:ss'); }
  function now() { return fmt(new Date()); }
  function today() { return Utilities.formatDate(new Date(), tz(), 'yyyy-MM-dd'); }
  function props() { return PropertiesService.getScriptProperties(); }

  function setRooms(e, rooms) {
    var byId = {};
    rooms.forEach(function (r) { byId[r.id] = r; });
    e.rooms = rooms;
    e.roomsById = byId;
    e.ctx.rooms = rooms;
    e.ctx.roomIndex = YRooms.buildIndex(rooms);
    e.ctx.roomName = function (id) { return byId[id] ? byId[id].name : id; };
  }

  function env(startedAt) {
    var settings = YSheets.readSettings();
    var rooms = YSheets.readRooms();
    if (!rooms.length) throw new Error('「部屋」シートに部屋がありません');
    // 締め切りは、鍵を待つ前の時刻から数える（鍵を待った時間も1回6分のうちに入るため）
    var started = startedAt || Date.now();
    var index = YRooms.buildIndex(rooms);
    var e = {
      started: started,
      // カレンダーの直しは、回の始まりから5分まで（1回6分の上限の手前で止め、残りは次の回に回す）
      deadline: started + 5 * 60 * 1000,
      settings: settings,
      ctx: { defaultCheckinTime: settings.defaultCheckinTime, now: now(), ledgerWaitMs: settings.ledgerWaitMs },
      ledger: YSheets.readLedger(),
      reviews: YSheets.readReviews(index),
      log: YSheets.readLog(),
      changed: false,
      newReviews: [],
      notes: [],
      counts: {},
      calCounts: { create: 0, update: 0, 'delete': 0, error: 0 },
      akiCounts: { create: 0, update: 0, error: 0 },
      registered: 0,
      aiOk: false,
      aiStop: null,
      problems: []
    };
    setRooms(e, rooms);
    // 台帳の「部屋」（名前）は「部屋番号」から決める。人が部屋番号だけを入れ替えても（しおⅠとⅡの入れ替えなど。12/1）、
    // カレンダーの題名・毎朝の紙・稼働表が新しい部屋の名前になる。シートの列は、次のカレンダーの直し（syncViews）で書き直す。
    // 「部屋番号」に名前（しおⅡ）を打ったとき・番号が空で「部屋」に名前があるときは、その名前の部屋の番号にする（12/3）
    e.roomNameFixes = [];
    e.ledger.rows.forEach(function (r) {
      var fix = {};
      if (!e.roomsById[r.roomId]) {
        var rc = YRooms.readRoomCell(r.roomId || r.roomName, index);
        if (rc.items.length === 1 && rc.items[0].id && !rc.unsure) fix.roomId = r.roomId = rc.items[0].id;
      }
      var room = e.roomsById[r.roomId];
      if (room && String(r.roomName || '') !== room.name) fix.roomName = r.roomName = room.name;
      if (fix.roomId || fix.roomName) e.roomNameFixes.push({ key: r.key, fields: fix });
    });
    return e;
  }

  /**
   * 同時に2つ動かないようにする鍵。
   * waitMs まで待っても取れなければ、pending の印を残して次の5分おきの回に任せる（黙って落とさない）。
   */
  function withLock(fn, waitMs, pending) {
    var lock = LockService.getScriptLock();
    if (!lock.tryLock(waitMs || 25000)) {
      if (pending) props().setProperty(pending, '1');
      return { summary: 'ほかの処理が動いています。少し待ってからもう一度押してください', skipped: true };
    }
    try {
      return fn();
    } catch (err) {
      props().setProperty('LAST_ERROR', now() + ' ' + err.message);
      watchOutput(err.message);  // 回そのものが失敗しても、カレンダーは直らないので見張りに数える
      throw err;
    } finally {
      lock.releaseLock();
    }
  }

  /**
   * 毎朝の一覧に回す知らせ（夜の点検の食い違いと、自動の回で版を上げたときの知らせ）。人に頼む文は「すること」、ほかは「見るだけでよいこと」に出る。
   * 同じ文は2回入れない。20件まで残す。残せなくても予約の読み込みは止めない
   */
  function keepNotes(list) {
    if (!list || !list.length) return;
    try {
      var p = props();
      var prev = [];
      try { prev = JSON.parse(p.getProperty('CAL_NOTES') || '[]'); } catch (x) { prev = []; }
      if (!Array.isArray(prev)) prev = [];
      list.forEach(function (n) { if (prev.indexOf(n) < 0) prev.push(n); });
      p.setProperty('CAL_NOTES', JSON.stringify(prev.slice(-20)));
    } catch (err) { /* 次の回にまた */ }
  }

  /**
   * 自動の回（毎晩・毎朝・フォーム）でシートを新しい版にそろえる。上げたときの知らせは毎朝の一覧に回す
   * （自動の回の知らせは画面に出ず、だれにも届かないため。12/9）。そろえられなくても、見出しを見比べて決める
   */
  function upgradeAuto() {
    try { keepNotes(YSheets.upgrade('')); } catch (err) { /* 見出しを見比べて決める */ }
  }

  function mailTo(list, subject, body) {
    if (!list || !list.length) return;
    var full = body + '\n\nスプレッドシート: ' + YSheets.ss().getUrl();
    // HTML の版も付ける（iPhone のメールのアプリでもリンクを押せるように）
    GmailApp.sendEmail(list.join(','), subject, full, { name: '予約の仕組み', htmlBody: YReports.mailHtml(full) });
  }

  /**
   * 書き出しの見張り（12/1）。カレンダーに書けない状態が1時間続いたら知らせ、直ったら知らせる（どちらも1通だけ）。
   * trouble は書けなかった理由（書けたら空）。見張りの失敗で本来の仕事は止めない
   */
  function watchOutput(trouble) {
    try {
      var p = props();
      var prev = null;
      try { prev = JSON.parse(p.getProperty('CAL_TROUBLE') || 'null'); } catch (x) { prev = null; }
      var r = YWatch.step(prev, trouble, Date.now());
      if (r.state) p.setProperty('CAL_TROUBLE', JSON.stringify(r.state)); else p.deleteProperty('CAL_TROUBLE');
      if (!r.send) return;
      var since = Utilities.formatDate(new Date((r.state || prev).since), tz(), 'M/d HH:mm').replace(/ 0(\d)/, ' $1');
      var mail = r.send === 'alert' ? YWatch.alertMail(r.state, since) : YWatch.recoveredMail(since);
      mailTo(alertTo('notify'), mail.subject, mail.body);
    } catch (err) { /* 次の回でまた見る */ }
  }

  /** AI の状態は「この回に実際に読めたか」で決める */
  function setAiStatus(e) {
    var p = props();
    if (e.aiStop) {
      p.setProperty('AI_STATUS', '止まっています（' + e.aiStop.message + '）');
      if (p.getProperty('AI_STOP_NOTIFIED') !== e.aiStop.error) {
        p.setProperty('AI_STOP_NOTIFIED', e.aiStop.error);
        var how = {
          balance: 'Google AI Studio の請求の画面で、前払いの残高を足してください。',
          model: '設定シートの「AIのモデル」を、新しいモデルの名前に書き換えてください。',
          key: 'メニューの「初期設定」で、API キーを入れ直してください。',
          request: 'AI への送り方の問題です。仕組みを作った人に連絡してください。'
        }[e.aiStop.error] || '';
        mailTo(e.settings.notify, '【止まっています】AI が予約メールを読めません',
          e.aiStop.message + '\n\n' + how + '\n読めなかったメールは消えずに残っていて、直れば自動で読み直します。');
      }
    } else if (e.aiOk) {
      p.setProperty('AI_STATUS', 'OK');
      p.deleteProperty('AI_STOP_NOTIFIED');
    }
  }

  /** 同じメールの前の行を片づける（読み直した結果を「アプリ反映状況」に書く） */
  function closeOldReviews(e, source, exceptKey, result, before) {
    e.reviews.rows.forEach(function (rv) {
      if (rv.source === source && !rv.done && rv.key !== exceptKey) {
        var r = YReview.reread(result, before);
        setState(e, rv, r.code, r.note, { register: false, addAlias: false, dismiss: false });
      }
    });
  }

  /**
   * メール1通を処理する（5分おきの読み込みと、別名を足したあとの読み直しで使う）。
   * opts.fresh: 記録した AI の答えを使わずに読み直す / opts.closeNote: 同じメールの前の行を片づけるときに、はじめに書く一言
   */
  function handleMail(e, m, opts) {
    opts = opts || {};
    var id = m.getId();
    var prev = e.log.byKey[id];
    if (opts.own || opts.old) {
      YSheets.upsertLog(e.log, {
        time: now(), messageId: id, receivedAt: fmt(m.getDate()), subject: m.getSubject(),
        result: opts.own ? '自分のメール' : '古いので読まない',
        reason: opts.own ? '自分のアドレスから来たので読まない' : '30日より前に届いたメールなので読まない（使い始める前の予約は宿研の CSV で入れる）',
        count: 1
      });
      return null;
    }
    var mail = YGmail.toMail(m);
    var firstSeenMs = prev && prev.firstSeen ? YGmail.parseTime(prev.firstSeen) : Date.now();
    var reads = null;
    if (prev && prev.cache && !opts.fresh) {
      try { reads = JSON.parse(prev.cache); } catch (x) { reads = null; }
    }
    if (!reads) {
      reads = e.aiStop
        ? [{ ok: false, error: e.aiStop.error, message: e.aiStop.message, stop: true }]
        : YGemini.readMail(mail, e.rooms, e.settings);
      if (reads.some(function (r) { return r.ok; })) {
        e.aiOk = true;
        props().deleteProperty('REQ400_AT');
      }
      // 送り方の問題（400 など）が、この回にほかのメールでも起きた（または1時間以内に全体で起きていた）なら、全体の停止とみなす
      var bad = reads.filter(function (r) { return !r.ok && r.error === 'request'; })[0];
      if (bad && !e.aiStop) {
        e.req400 = (e.req400 || 0) + 1;
        var recent = Number(props().getProperty('REQ400_AT')) || 0;
        if (e.req400 >= 2 || Date.now() - recent < 60 * 60 * 1000) {
          bad.stop = true;
          props().setProperty('REQ400_AT', String(Date.now()));
        }
      }
    }
    var d = YFlow.decide(mail, reads, e.ctx, { rows: e.ledger.rows, nowMs: Date.now(), firstSeenMs: firstSeenMs, reviews: e.reviews.rows });
    if (d.aiStop) e.aiStop = { error: d.aiStop, message: d.logReason };
    var newKey = null;
    if (d.result === '済み') {
      YSheets.applyLedgerOps(e.ledger, d.ops, e.ctx.now);
      YSheets.appendHistory(d.history);
      e.changed = true;
    } else if (d.result === '要確認') {
      newKey = addReview(e, d.review).key;
      // 【要確認】で止まっていた同じ予約の前の行を片づける（変更・取消が届いたとき。行と灰色の仮の予定が積み上がらないように。12/6）
      (d.supersede || []).forEach(function (key) {
        var old = e.reviews.byKey[key];
        if (old && YReview.waiting(old)) setState(e, old, 'closed', d.supersedeNote, { register: false, addAlias: false, dismiss: false });
      });
    }
    if (d.result !== 'やり直し') closeOldReviews(e, id, newKey, d.result, opts.closeNote);
    var tokens = reads.filter(function (r) { return r && r.usage; })
      .map(function (r) { return r.usage.input + '/' + (r.usage.output + r.usage.thought); }).join(' ');
    YSheets.upsertLog(e.log, {
      time: now(), messageId: id, receivedAt: mail.receivedAt, subject: mail.subject, result: d.result,
      numbers: d.booking ? d.booking.numbers.join(' / ') : '', reason: d.logReason || '',
      count: (prev ? Number(prev.count) || 0 : 0) + 1,
      firstSeen: prev && prev.firstSeen ? prev.firstSeen : now(),
      tokens: tokens, cache: d.waitLedger ? JSON.stringify(reads) : ''
    });
    e.counts[d.result] = (e.counts[d.result] || 0) + 1;
    return d;
  }

  function processMails(e) {
    var started = Date.now();
    var cand = YGmail.candidates(e.settings, e.log, Date.now());
    e.notes = e.notes.concat(cand.warnings);
    for (var i = 0; i < cand.items.length; i++) {
      if (Date.now() - started > 4 * 60 * 1000) {
        e.notes.push('時間が足りないので、残りのメールは次の回に読みます');
        break;
      }
      var it = cand.items[i];
      handleMail(e, it.message, { own: it.own, old: it.old });
    }
  }

  function ledgerCtx(e, extra) {
    var c = { now: e.ctx.now, roomName: e.ctx.roomName };
    Object.keys(extra || {}).forEach(function (k) { c[k] = extra[k]; });
    return c;
  }

  function applyResult(e, ap) {
    if (ap.result === 'insert' || ap.result === 'update' || ap.result === 'cancel') {
      YSheets.applyLedgerOps(e.ledger, ap.ops, e.ctx.now);
      YSheets.appendHistory(ap.history);
      e.changed = true;
      return true;
    }
    return false;
  }

  /** 【要確認】に1行足す（「部屋」の欄は名前で書く） */
  function addReview(e, draft) {
    var rv = YSheets.appendReview(e.reviews, draft, e.ctx.now, e.ctx.roomIndex);
    e.newReviews.push(rv);
    e.changed = true;
    return rv;
  }

  /** 【要確認】の「アプリ反映状況」を書く。more は一緒に直す欄（✓を外すなど） */
  function setState(e, rv, code, note, more) {
    YSheets.setReviewState(e.reviews, rv.key, code, note, e.ctx.now, more);
    e.changed = true;
  }

  /**
   * 「この名前を別名に足す」。返り値: {ok, note}
   * 部屋は「部屋」の欄に1つだけ、名前は「書かれた部屋名」に1つだけのときに足す
   */
  function addAliasOf(e, rv) {
    var rc = YRooms.readRoomCell(rv.roomCell, e.ctx.roomIndex);
    var one = rc.items.length === 1 ? rc.items[0] : null;
    var texts = String(rv.roomTexts || '').split('・').map(function (s) { return s.trim(); }).filter(function (s) { return s; });
    if (!one || !one.id || texts.length !== 1) {
      return { ok: false, note: '別名を足すには、「' + YReview.W.room + '」の欄に部屋の名前を1つ、「書かれた部屋名」にも名前を1つだけ入れてください' };
    }
    var problem = YRooms.aliasProblem(texts[0], one.id, e.ctx.roomIndex, e.settings.innName);
    if (problem) return { ok: false, note: problem };
    YSheets.addAlias(one.id, texts[0]);
    setRooms(e, YSheets.readRooms());
    return { ok: true, note: '「' + texts[0] + '」を、' + e.ctx.roomName(one.id) + 'の別名に足しました。' };
  }

  /**
   * 【要確認】で✓を付けた行を処理し、結果を「アプリ反映状況」に書く（12/3。前は「済み」の✓と「結果」の文）。
   * - 「登録せずに片づける」: 予約を入れずに片づける。✓を外せば確認待ちに戻る
   * - 「これで登録」: 台帳に入れる。できなければ✓を外し、直す所を書く
   * - 「この名前を別名に足す」: 部屋の別名に足して、元のメールを読み直す（もう片づいた行では、別名を足すだけ）
   */
  function processReviews(e) {
    var W = YReview.W;
    var again = '直したら、もう一度「' + W.register + '」に✓を付けてください';
    YSheets.fixReviewStates(e.reviews);
    e.reviews.rows.slice().forEach(function (rv) {
      var code = rv.stateCode;
      var aliasNote = '';
      if (code === 'skip' && !rv.dismiss) {
        // 片づけた✓を外した。これで登録にも✓があれば、そのまま登録に進む
        if (!rv.register) { setState(e, rv, 'open', '', {}); return; }
      }
      if (rv.addAlias && rv.done) {
        // 片づいた行の「別名に足す」は、別名を足すだけ（元のメールは読み直さない）
        var a0 = addAliasOf(e, rv);
        var f0 = YReview.addNote(code, rv.stateText, a0.note);
        f0.addAlias = false;
        YSheets.setReviewFields(e.reviews, rv.key, f0);
      }
      if (code === 'done') {
        if (rv.dismiss) {
          var f1 = YReview.addNote('done', rv.stateText, 'この予約はもう台帳に入っています。取り消すときは、台帳の「状態」を「取消」にしてください');
          f1.dismiss = false;
          YSheets.setReviewFields(e.reviews, rv.key, f1);
        }
        return;
      }
      // 片づけた行に、あとから「これで登録」の✓が付いたら登録する（閉じた行で押して何も起きない、をなくす）
      if (rv.done && !rv.register) return;
      if (!rv.register && !rv.addAlias && !rv.dismiss) return;
      if (rv.register && rv.dismiss && !rv.done) {
        setState(e, rv, 'fail', '「' + W.register + '」と「' + W.dismiss + '」の両方に✓が付いていたので、どちらも外しました。どちらか1つに✓を付けてください', { register: false, dismiss: false });
        return;
      }
      if (rv.addAlias && !rv.done) {
        var al = addAliasOf(e, rv);
        if (!al.ok && !rv.dismiss) {
          setState(e, rv, 'fail', al.note + '。別名に足さずに入れるときは、部屋を確かめて「' + W.register + '」に✓を付けてください', { addAlias: false, register: false });
          return;
        }
        aliasNote = al.note;
      }
      if (rv.dismiss && !rv.register) {
        setState(e, rv, 'skip', aliasNote, { addAlias: false });
        return;
      }
      if (!rv.register) {
        // 別名を足しただけなら、元のメールをその場で読み直す。読み直せなければ片づけない
        var msg = null;
        try { msg = rv.source ? GmailApp.getMessageById(rv.source) : null; } catch (x) { msg = null; }
        if (!msg) {
          setState(e, rv, 'fail', aliasNote + '元のメールが見つからないので、部屋を確かめて「' + W.register + '」に✓を付けてください', { addAlias: false });
          return;
        }
        setState(e, rv, 'open', aliasNote + '元のメールを読み直しています', { addAlias: false });
        handleMail(e, msg, { fresh: true, closeNote: aliasNote });
        return;
      }
      registerReview(e, rv, aliasNote, again);
    });
  }

  /** 「これで登録」の行を台帳に入れる */
  function registerReview(e, rv, aliasNote, again) {
    var W = YReview.W;
    var off = { register: false, addAlias: false, dismiss: false };
    var bk = YFlow.bookingFromReview(rv, e.rooms);
    if (bk.cancelOnly) {
      // 番号のない取消は、どの予約か仕組みでは決められない。片づいたことにせず、人が台帳を直すまで残す
      setState(e, rv, 'fail', aliasNote + '予約番号のない取消です。台帳で予約を探して「状態」を「取消」にしてから、「' + W.dismiss + '」に✓を付けてください', off);
      return;
    }
    if (!bk.ok) {
      setState(e, rv, 'fail', aliasNote + bk.problems.join('\n') + '\n' + again, off);
      return;
    }
    var channel = rv.kind === '問い合わせ' ? 'メール直接' : (rv.channel || 'メール');
    var lc = ledgerCtx(e, { source: rv.source || rv.key, channel: channel, allowRoomMove: true });
    var kind = bk.booking.kind;
    var ap = YLedger.apply(e.ledger.rows, bk.booking, lc);
    if (ap.result === 'conflict' && kind === 'new' && bk.booking.numbers.length) {
      // 同じ予約番号の予約がある。部屋の組が同じとき、または1部屋から1部屋への付け替え（人が確かめて✓を付けた）なら、その予約の変更として当てる
      var same = YLedger.rowsByNumbers(e.ledger.rows, bk.booking.numbers).filter(function (r) { return r.status === '確定'; });
      var mine = same.map(function (r) { return r.roomId; }).sort().join(',');
      var theirs = bk.booking.rooms.map(function (r) { return r.id; }).sort().join(',');
      if (same.length && (mine === theirs || (same.length === 1 && bk.booking.rooms.length === 1))) {
        bk.booking.kind = 'change';
        ap = YLedger.apply(e.ledger.rows, bk.booking, lc);
      }
    }
    // 読めた部屋を名前にそろえて書き戻す（「しお1」「R5」と打っても「しおⅠ」になり、どう読んだかが分かる）
    var done = { addAlias: false, dismiss: false };
    if (bk.roomIds) done.roomCell = YRooms.roomCellOf(bk.roomIds, e.ctx.roomIndex);
    if (applyResult(e, ap)) {
      setState(e, rv, 'done', aliasNote + YReview.appliedNote(ap), done);
      e.registered += 1;
    } else if (ap.result === 'duplicate') {
      setState(e, rv, 'already', aliasNote + YReview.alreadyNote(bk.booking.kind), done);
    } else if (kind === 'cancel' && ap.result === 'notfound') {
      setState(e, rv, 'closed', aliasNote + YReview.CANCEL_NO_ORIGINAL + 'ので、何も変えていません', off);
    } else {
      var hand = ap.message.indexOf(W.dismiss) >= 0 ? '' : '。台帳を手で直したときは、「' + W.dismiss + '」に✓を付けてください';
      setState(e, rv, 'fail', aliasNote + ap.message + hand, off);
    }
  }

  /** カレンダーの結果を1件ずつ台帳・要確認に書き戻す（途中で時間切れになっても、済んだ分の予定IDは残る） */
  function writeBackOne(e, r) {
    if (r.error) {
      e.calCounts.error += 1;
      if (!e.calTrouble) e.calTrouble = r.error;
      e.notes.push('カレンダーに書けませんでした: ' + r.error);
      return;
    }
    var fields = { eventId: r.eventId, eventSig: r.sig };
    if (r.target === 'ledger') YSheets.setLedgerFields(e.ledger, r.key, fields);
    else YSheets.setReviewFields(e.reviews, r.key, fields);
  }

  function stoppedNote(e, results, what) {
    if (results.stopped === 'time') e.notes.push('時間が足りないので、' + what + 'の残りは次の回に直します');
    if (results.stopped === 'limit') e.notes.push('Google に短い時間に作りすぎと止められたので、' + what + 'の残りは次の回に直します');
  }

  /** 空きのカレンダーの困りごとを残す（5分おきの回の知らせは捨てられるので、朝のメールとダッシュボードで知らせる） */
  function setAkiProblem(msg) {
    if (msg) props().setProperty('AKI_PROBLEM', now() + ' ' + msg);
    else props().deleteProperty('AKI_PROBLEM');
  }

  /**
   * 同じことを何度も知らせないための印。印は短い目印にして数も絞る（プロパティは1つ9KBまで）。
   */
  function notifyOnce(e, propName, items, keyOf, subject, bodyOf) {
    var p = props();
    var known = {};
    try { known = JSON.parse(p.getProperty(propName) || '{}'); } catch (x) { known = {}; }
    var h = function (it) { return YLedger.shortHash(keyOf(it)); };
    var fresh = items.filter(function (it) { return !known[h(it)]; });
    var next = {};
    items.slice(0, 300).forEach(function (it) { next[h(it)] = 1; });
    p.setProperty(propName, JSON.stringify(next));
    if (fresh.length) {
      var shown = fresh.slice(0, 20);
      mailTo(e.settings.notify, subject, bodyOf(shown) + (fresh.length > shown.length ? '\n（ほか ' + (fresh.length - shown.length) + '件）' : ''));
    }
  }

  /** 知らせの宛先。設定が読めない（設定のシートの列がずれたなど）ときは、このアカウントに送る */
  function alertTo(key) {
    var list = [];
    try { list = YSheets.readSettings()[key || 'notify'] || []; } catch (x) { list = []; }
    if (!list.length) {
      try { var me = Session.getEffectiveUser().getEmail(); if (me) list = [me]; } catch (x) { list = []; }
    }
    return list;
  }

  /**
   * 見出しの行を、仕組みが使う形と見比べる（仕組みは列の位置で読み書きするため）。
   * 違えば知らせて、知らせの言葉を返す（その回はシートとカレンダーに何も書かない）。同じならば null。
   * pending: 直った回で拾い直す印（フォーム・夜・朝）。知らせのメールは同じ変わり方では1回だけ。
   */
  function pausedByHeaders(pending) {
    var probs;
    try { probs = YSheets.headerProblems(); } catch (err) { return null; }
    var p = props();
    if (!probs.length) {
      if (p.getProperty('NOTIFIED_HEADERS')) p.deleteProperty('NOTIFIED_HEADERS');
      if (p.getProperty('HEADER_PROBLEM')) p.deleteProperty('HEADER_PROBLEM');
      return null;
    }
    var d = YSheets.describeHeaderProblems(probs);
    p.setProperty('HEADER_PROBLEM', d.screen);  // ダッシュボードは、開くたびにシートを読まずにこれを見る
    if (pending) p.setProperty(pending, '1');
    var sig = YLedger.shortHash(d.body);
    if (p.getProperty('NOTIFIED_HEADERS') !== sig) {
      p.setProperty('NOTIFIED_HEADERS', sig);
      try { mailTo(alertTo('notify'), d.subject, d.body); } catch (err) { p.deleteProperty('NOTIFIED_HEADERS'); }
    }
    return d;
  }

  function readJson(name, dflt) {
    try { var v = JSON.parse(props().getProperty(name) || 'null'); return v === null ? dflt : v; } catch (x) { return dflt; }
  }

  /**
   * フォームで宿研を「あとで」にした回答を、知らせのメールの待ちに入れる。
   * 送るのは sendYadoMails（フォームを送った直後・5分おきの回・夜の拾い直し）。回答ごとに1回だけ送る。
   * 1日より前に送られた回答（試作を空にしたあとの拾い直しなど）は、毎朝の紙とカレンダーで足りるので送らない。
   */
  /**
   * 変更の前の日付と部屋（日付か部屋の変わる行だけ）。返り値: {予約キー: {ci, co, room}} か null。
   * 台帳に書く前に呼ぶ（書いたあとは新しい日付になっているため）
   */
  function yadoBefore(e, ops) {
    var out = {}, n = 0;
    (ops || []).forEach(function (o) {
      if (o.op !== 'update' || !o.set || !(o.set.checkin || o.set.checkout || o.set.roomId)) return;
      var r = e.ledger.byKey[o.key];
      if (!r) return;
      out[o.key] = { ci: String(r.checkin || ''), co: String(r.checkout || ''), room: String(r.roomName || r.roomId || '') };
      n++;
    });
    return n ? out : null;
  }

  function queueYadoMail(responseId, kind, ap, submittedAt, before) {
    if (submittedAt && Date.now() - submittedAt > 24 * 3600 * 1000) return;
    var keys = [], adds = [];
    (ap.ops || []).forEach(function (o) {
      // 変更は、日付か部屋が変わったときだけ（人数などの変更では宿研は変わらない）
      if (kind === 'change' && o.op === 'update' && !(o.set && (o.set.checkin || o.set.checkout || o.set.roomId))) return;
      var k = o.op === 'insert' ? o.row.key : o.key;
      if (k && keys.indexOf(k) < 0) keys.push(k);
      // 変更で足した部屋（12/9 団体）は「止めてください」で知らせる（「直してください」ではない）
      if (k && kind === 'change' && o.op === 'insert') adds.push(k);
    });
    if (!keys.length) return;
    var h = YLedger.shortHash(responseId);
    if (readJson('YADO_MAILED', []).indexOf(h) >= 0) return;
    var q = readJson('YADO_MAIL_QUEUE', []);
    if (q.some(function (it) { return it.id === responseId; })) return;
    var it = { id: responseId, kind: kind, keys: keys, tries: 0 };
    if (adds.length) it.adds = adds;
    if (before) {
      var b4 = {};
      keys.forEach(function (k) { if (before[k]) b4[k] = before[k]; });
      if (Object.keys(b4).length) it.before = b4;
    }
    q.push(it);
    try {
      props().setProperty('YADO_MAIL_QUEUE', JSON.stringify(q.slice(-30)));
    } catch (err) {
      // 入りきらないとき（ふつうは起きない）は、前の日付と部屋を外して入れる（メールは前の文になる）
      props().setProperty('YADO_MAIL_QUEUE', JSON.stringify(q.slice(-30).map(function (x) { var c = {}; Object.keys(x).forEach(function (k) { if (k !== 'before') c[k] = x[k]; }); return c; })));
    }
  }

  /**
   * 待ちの「宿研を止めて・戻して」のメールを知らせ先に送る。送る前に✓が付いていたら送らない。
   * 送れなかったら次の回で送り直す（12回まで。1時間ほど）。
   */
  function sendYadoMails(e) {
    var q = readJson('YADO_MAIL_QUEUE', []);
    if (!q.length) return;
    var sent = readJson('YADO_MAILED', []);
    var left = [];
    var t = today();
    q.forEach(function (it) {
      var h = YLedger.shortHash(it.id);
      if (sent.indexOf(h) >= 0) return;
      // 1つの回答の行は、メール1通にまとめる（2部屋以上の団体で、部屋の数だけ届かないように。12/9）
      var rows = [];
      (it.keys || []).forEach(function (k) {
        var row = e.ledger.byKey[k];
        if (!row || (YDates.isYmd(row.checkout) && row.checkout < t)) return;
        rows.push(row);
      });
      var adds = it.adds || [];
      var mails = YLedger.yadoMails(rows.filter(function (r) { return adds.indexOf(r.key) < 0; }), it.kind, it.before || null)
        .concat(YLedger.yadoMails(rows.filter(function (r) { return adds.indexOf(r.key) >= 0; }), 'new'));
      try {
        mails.forEach(function (m) { mailTo(e.settings.notify, m.subject, m.body); });
        sent.push(h);
      } catch (err) {
        it.tries = (it.tries || 0) + 1;
        if (it.tries < 12) left.push(it);
        else props().setProperty('LAST_ERROR', now() + ' 宿研のお知らせのメールを送れませんでした: ' + err.message);
        e.notes.push('宿研のお知らせのメールを送れませんでした（次の回で送り直します）: ' + err.message);
      }
    });
    props().setProperty('YADO_MAILED', JSON.stringify(sent.slice(-200)));
    if (left.length) props().setProperty('YADO_MAIL_QUEUE', JSON.stringify(left));
    else props().deleteProperty('YADO_MAIL_QUEUE');
  }

  /** 空きのカレンダー（なければ作る。作れなければ null で、予約の読み込みは止めない） */
  function akiCalendar(e) {
    var cal = YCal.akiCalendar(e.settings);
    if (cal) return cal;
    if (e.settings.akiCalendarId) {
      e.notes.push('空きのカレンダーが見つかりません（設定の「空きカレンダーID」を確かめてください）');
      setAkiProblem('空きのカレンダーが見つかりません。設定の「空きカレンダーID」を確かめてください');
      return null;
    }
    try {
      cal = YCal.createAkiCalendar(e.settings);
      YSheets.setSetting('空きカレンダーID', cal.getId());
      e.settings.akiCalendarId = cal.getId();
      e.notes.push('空きのカレンダーを作りました。いっしょに使う方には予約のカレンダーと同じく「予定の表示（すべての予定の詳細）」で共有してください');
      return cal;
    } catch (err) {
      e.notes.push('空きのカレンダーを作れませんでした: ' + err.message);
      setAkiProblem('空きのカレンダーを作れませんでした（' + err.message + '）');
      return null;
    }
  }

  /** 空きのカレンダーを台帳に合わせる（今日から設定の日数分。1回に30件まで） */
  function syncAki(e) {
    var cal = akiCalendar(e);
    if (!cal) return;
    // 前の版で作った空きのカレンダー（緑）を、いまの色にする。1回だけ（そのあと人が色を変えたら、そのまま）
    if (props().getProperty('AKI_COLOR') !== YCal.AKI_COLOR) {
      try { cal.setColor(YCal.AKI_COLOR); props().setProperty('AKI_COLOR', YCal.AKI_COLOR); } catch (err) { /* 次の回でまたやる */ }
    }
    var aki = YSheets.readAki();
    var known = aki.byDate;
    if (e.forceAki) {
      known = {};
      Object.keys(aki.byDate).forEach(function (d) { known[d] = { eventId: aki.byDate[d].eventId, sig: '' }; });
    }
    var plan = YViews.akiPlan(e.ledger.rows, e.reviews.rows, e.rooms, today(), e.settings.akiDays, known);
    if (plan.length > MAX_AKI_OPS) plan = plan.slice(0, MAX_AKI_OPS);
    if (!plan.length) { setAkiProblem(''); return; }
    var firstError = '';
    var results = YCal.apply(cal, plan, {
      deadline: e.deadline,
      onResult: function (r) {
        if (r.error) {
          e.akiCounts.error += 1;
          if (!firstError) firstError = r.error;
          if (!e.calTrouble) e.calTrouble = '空きのカレンダー: ' + r.error;
          e.notes.push('空きのカレンダーに書けませんでした（' + r.key + '）: ' + r.error);
          return;
        }
        YSheets.writeAki(aki, r.key, { eventId: r.eventId, sig: r.sig });
      }
    });
    stoppedNote(e, results, '空きのカレンダー');
    results.forEach(function (r, i) { if (!r.error) e.akiCounts[plan[i].op] = (e.akiCounts[plan[i].op] || 0) + 1; });
    setAkiProblem(firstError ? '空きのカレンダーに書けない日がありました（' + firstError + '）。次の回で書き直します' : '');
  }

  /**
   * カレンダーの名前を宿の名前に合わせる（「予約（宿の名前）」「空き（宿の名前）」）。
   * 仕組みが付けた形の名前のときだけ直す（人が付けた名前は変えない）。宿の名前が変わったときだけ見る。
   */
  function renameCalendars(e) {
    var inn = e.settings.innName;
    if (props().getProperty('CAL_NAME_FOR') === inn) return;
    try {
      [[e.settings.calendarId, '予約'], [e.settings.akiCalendarId, '空き']].forEach(function (c) {
        if (!c[0]) return;
        var cal = CalendarApp.getCalendarById(c[0]);
        if (!cal) return;
        var want = c[1] + '（' + inn + '）';
        var name = String(cal.getName() || '');
        if (name !== want && name.indexOf(c[1] + '（') === 0) cal.setName(want);
      });
      props().setProperty('CAL_NAME_FOR', inn);
    } catch (err) { /* 名前が直せなくても予約の読み込みは止めない。次の回でまたやる */ }
  }

  /** カレンダーと稼働表を台帳に合わせる */
  function syncViews(e, force) {
    YSheets.ensureYadoCheckboxes(e.ledger);
    (e.roomNameFixes || []).forEach(function (f) { YSheets.setLedgerFields(e.ledger, f.key, f.fields); });
    e.roomNameFixes = [];
    renameCalendars(e);
    e.problems = YViews.ledgerProblems(e.ledger.rows, e.roomsById);
    notifyOnce(e, 'NOTIFIED_PROBLEMS', e.problems, function (p) { return p.message; },
      '【台帳】読めない行があります',
      function (list) {
        return list.map(function (p) { return '・' + p.message; }).join('\n') +
          '\n\nこの行の予定は、カレンダーから消さずに残しています。台帳を直すと、5分以内にカレンダーも直ります。';
      });
    // 読めるけれど確かめてほしい行（手で足した行・泊数と日付の食い違い・年の違いそうな日付。12/19）。同じ行は1回だけメールし、毎朝の一覧にも出す
    e.doubts = YViews.ledgerDoubts(e.ledger.rows, e.ledger.keyless, today());
    notifyOnce(e, 'NOTIFIED_DOUBTS', e.doubts, function (p) { return p.id; },
      '【台帳】確かめてほしい行があります',
      function (list) {
        return list.map(function (p) { return '・' + p.message + ' → ' + p.todo; }).join('\n') +
          '\n\n台帳を直すと、5分以内にカレンダーと稼働表も直ります。' +
          'フォームは、スプレッドシートのメニュー「予約の仕組み」→「電話・FAX・メールの予約フォームを開く」で開きます。';
      });
    var plan = YViews.calendarPlan(e.ledger.rows, e.reviews.rows, e.roomsById, e.settings);
    if (plan.length > MAX_CAL_OPS) {
      e.notes.push('カレンダーの直しが多いので、' + MAX_CAL_OPS + '件ずつ直します');
      plan = plan.slice(0, MAX_CAL_OPS);
    }
    if (plan.length) {
      var cal = YCal.calendar(e.settings);
      var results = YCal.apply(cal, plan, { deadline: e.deadline, onResult: function (r) { writeBackOne(e, r); } });
      results.forEach(function (r, i) { if (!r.error) e.calCounts[plan[i].op] = (e.calCounts[plan[i].op] || 0) + 1; });
      stoppedNote(e, results, 'カレンダー');
      if (results.stopped === 'limit' && !e.calTrouble) e.calTrouble = 'Google に短い時間に作りすぎと止められています';
    }
    try {
      if (Date.now() < e.deadline) syncAki(e);
    } catch (err) {
      e.notes.push('空きのカレンダーを直せませんでした: ' + err.message);
      setAkiProblem('空きのカレンダーを直せませんでした（' + err.message + '）');
      if (!e.calTrouble) e.calTrouble = '空きのカレンダー: ' + err.message;
    }
    watchOutput(e.calTrouble || '');
    var t = today();
    var grid = null;
    if (force || e.changed || plan.length || props().getProperty('GRID_DATE') !== t) {
      grid = YViews.buildGrid(e.ledger.rows, e.reviews.rows, e.rooms, t, e.settings.gridDays);
      YSheets.writeGrid(grid);
      props().setProperty('GRID_DATE', t);
      notifyOnce(e, 'NOTIFIED_OVERLAPS', grid.overlaps.filter(function (o) { return o.to > t; }),
        function (o) { return o.keys.join('|'); },
        '【重なり】同じ部屋・同じ日に予約が2件あります',
        // 本文は YViews.overlapMail（12/15。予約元・入った日時・だれが何をするか・仕組みは外へ連絡しないこと・チェックインまでの日数）
        function (list) { return YViews.overlapMail(list, t); });
    }
    syncClean(e, t);
    return grid;
  }

  /**
   * 清掃用のシート（12/20）を台帳に合わせる。清掃の工程表（別のスプレッドシート）が読む。
   * 台帳から毎回作り、前に書いた物と中身が違うとき（台帳が変わった・日付が変わった・シートが消された）だけ書く。
   * 書けなくても、予約の読み込みとカレンダーは止めない
   */
  function syncClean(e, t) {
    try {
      var model = YClean.build(e.ledger.rows, e.rooms, t, { checkinTime: e.settings.defaultCheckinTime });
      var sig = YClean.signature(model);
      if (props().getProperty('CLEAN_SIG') === sig && YSheets.sheet(model.name)) return false;
      YSheets.writeClean(model);
      props().setProperty('CLEAN_SIG', sig);
      return true;
    } catch (err) {
      e.notes.push('清掃用のシートを書けませんでした: ' + err.message);
      return false;
    }
  }

  /** 【要確認】の部屋番号（「R5?」など）を、部屋の名前にして出す */
  function roomsLabel(e, roomIds) {
    var parts = String(roomIds || '').split(/[・,、\s]+/).filter(function (x) { return x; });
    if (!parts.length) return '部屋?';
    return parts.map(function (x) {
      var guess = /\?$/.test(x), id = x.replace(/\?$/, '').toUpperCase();
      var r = e.roomsById[id];
      return r ? r.name + (guess ? '?' : '') : '部屋?';
    }).join('・');
  }

  function notifyReviews(e) {
    if (!e.newReviews.length) return;
    var lines = e.newReviews.map(function (r) {
      return '・' + (r.guest || '氏名?') + '様 ' + (r.checkin || '日付?') + (r.checkout ? '〜' + r.checkout : '') + ' ' + roomsLabel(e, r.roomIds) +
        '\n  理由: ' + r.reason + '\n  件名: ' + r.subject +
        (YReview.cancelWithoutOriginal(r) ? '\n  取消の通知なので、仮の予定は出していません。' : '') +
        (YReview.sameAsLedger(r) ? '\n  予約はもう台帳にあるので、仮の予定は出していません。' : '');
    });
    mailTo(e.settings.notify, '【要確認】予約のメール ' + e.newReviews.length + '件',
      '自動では入れなかったメールがあります。日付が読めたものは、カレンダーに灰色の仮の予定を出しています。\n\n' + lines.join('\n') +
      '\n\n「要確認」シートで直して「' + YReview.W.register + '」に✓を付けると、5分以内に台帳とカレンダーに入ります（部屋は「' +
      (e.rooms[0] ? e.rooms[0].name : '') + '」のように名前で入れてください）。\n入れなくてよいものは「' + YReview.W.dismiss + '」に✓を付けてください。\n結果は「' + YReview.W.state + '」に出ます。');
  }

  function summary(e) {
    var c = e.counts;
    var parts = Object.keys(c).map(function (k) { return YReview.resultJa(k) + ' ' + c[k]; });
    return [
      '読んだメール: ' + (parts.length ? parts.join('・') : 'なし'),
      '【要確認】から登録: ' + e.registered + '件',
      'カレンダー: 作成 ' + (e.calCounts.create || 0) + '・変更 ' + (e.calCounts.update || 0) + '・削除 ' + (e.calCounts['delete'] || 0) +
        (e.calCounts.error ? '・失敗 ' + e.calCounts.error : ''),
      '空きのカレンダー: 作成 ' + (e.akiCounts.create || 0) + '・変更 ' + (e.akiCounts.update || 0) +
        (e.akiCounts.error ? '・失敗 ' + e.akiCounts.error : '')
    ].concat(e.notes).join('\n');
  }

  /** フォームの回答のうち、まだ処理していないものを拾う（days 日前まで） */
  function sweepForm(e, days) {
    var form = YForm.open();
    if (!form) return;
    var since = new Date(Date.now() - days * 24 * 3600 * 1000);
    form.getResponses(since).forEach(function (resp) {
      var entry = e.log.byKey['FORM-' + resp.getId()];
      if (!entry || entry.result === 'やり直し') processFormResponse(e, resp);
    });
  }

  /** メニューから開く画面の URL */
  function homeInfo(settings) {
    var fid = YForm.formId();
    var rv = YSheets.sheet(YSheets.N.review), lg = YSheets.sheet(YSheets.N.ledger);
    return {
      innName: settings.innName,
      dashUrl: settings.dashUrl,
      calUrl: settings.calendarId ? 'https://calendar.google.com/calendar/r?cid=' + encodeURIComponent(settings.calendarId) : '',
      formUrl: fid ? 'https://docs.google.com/forms/d/' + encodeURIComponent(fid) + '/viewform' : '',
      reviewGid: rv ? rv.getSheetId() : 0,
      ledgerGid: lg ? lg.getSheetId() : 0
    };
  }

  /** 前の版が作った「ホーム」シートが残っていたら消す（リンクはメニューから開く） */
  function removeOldHome() {
    try { YSheets.removeHome(); } catch (err) { /* 消せなくても予約の読み込みは止めない */ }
  }

  /** 部屋シートの番号と名前が変わっていたら、フォームの部屋の選択肢を合わせる（押し忘れ対策） */
  function syncFormRooms(e) {
    try {
      // 先頭の「v12」はフォームの形の版（宿研の問い・受けた方法・料金・説明・題名・送ったあとの文・部屋の形）。上げると、前の版のフォームも一度直す（v7: 題名と説明にメールを足した。v8: 「受けた方法」を足した。v9: お名前・電話番号・メモに話して入れられる説明を足した。v10: お名前の説明を「漢字が違っていてもかまいません」にした。v11: メモの下に「料金（税込・円）」を足した（12/9）。v12: 「部屋」を2部屋以上選べるチェックの形にし、大人を40人までにした（12/9 夜））
      var key = 'v12|' + e.settings.innName + '|' + e.rooms.map(function (r) { return r.id + ':' + r.name; }).join('|');
      if (props().getProperty('FORM_ROOMS') === key) return;
      var form = YForm.open();
      if (!form) return;
      e.notes = e.notes.concat(YForm.syncChoices(form, e.rooms, e.settings.innName) || []);
      props().setProperty('FORM_ROOMS', key);
    } catch (err) { /* 次の回でまたやる。予約の読み込みは止めない */ }
  }

  function run(opts) {
    opts = opts || {};
    var t0 = Date.now();
    return withLock(function () {
      var upNotes = [];
      try {
        upNotes = YSheets.upgrade('') || [];
        // 5分おきの自動の回で上げたときは、知らせを毎朝の一覧に回す（メニューから押した回は、この回の画面に出る）
        if (!opts.force && !opts.rebuild) keepNotes(upNotes);
      } catch (err) { upNotes = ['シートを新しい形にそろえられませんでした: ' + err.message]; }
      var hp = pausedByHeaders('');
      if (hp) return { summary: hp.body, paused: true };
      var e = env(t0);
      e.notes = e.notes.concat(upNotes);
      if (opts.rebuild) {
        var from = YDates.addDays(today(), -30);
        e.ledger.rows.forEach(function (r) { if (!r.checkout || r.checkout >= from) r.eventSig = ''; });
        e.reviews.rows.forEach(function (r) { r.eventSig = ''; });
        e.forceAki = true;  // 空きのカレンダーは、近い日から30件だけ作り直す（残りの日は、中身が変わった日と夜の点検で直る）
      }
      processMails(e);
      if (props().getProperty('FORM_PENDING')) {
        props().deleteProperty('FORM_PENDING');
        sweepForm(e, 3);
      }
      sendYadoMails(e);  // ぶつかって回ってきた回答の分と、前の回に送れなかった分
      processReviews(e);
      syncFormRooms(e);
      removeOldHome();
      setAiStatus(e);
      var grid = syncViews(e, opts.force || opts.rebuild);
      notifyReviews(e);
      YDashGas.refresh(e, opts.force || opts.rebuild);
      props().setProperty('LAST_SUCCESS', now());
      // 鍵が取れずに後回しになった夜と朝の仕事を、ここで片づける（印は仕事が終わってから消す）。
      // この回の時間が残り少なければ、印を残したまま次の回に回す（朝の紙は先に送る）
      var spare = function () { return Date.now() < e.started + 3 * 60 * 1000; };
      if (props().getProperty('MORNING_PENDING') && spare()) {
        morningWork(e, grid);
        props().deleteProperty('MORNING_PENDING');
      }
      if (props().getProperty('NIGHTLY_PENDING') && spare()) {
        nightlyWork(e);
        // 後回しの夜にも台帳の控えを作り、予約者一覧も読む（前は点検だけで、その夜の控えができなかった。12/9）
        backupLedger(e.settings);
        if (e.settings.salesShow !== false) {
          props().setProperty(SALES_PENDING, '1');
          props().deleteProperty(SALES_DEFERS);  // 後回しの数は夜ごとに数え直す
        }
        props().deleteProperty('NIGHTLY_PENDING');
      }
      // 予約者一覧の読み込みの後回し（毎晩の回で時間が足りなかった分）。5分おきの自動の回だけで読む
      // （メニューの「今すぐ読み込む」「作り直す」で押した人を5分近く待たせないように。売上はメニューの「予約者一覧を今すぐ読む」で読める）
      if (!opts.force && !opts.rebuild && props().getProperty(SALES_PENDING) && spare()) salesRead(e.settings, e.started);
      return { summary: summary(e), env: e };
    });
  }

  /**
   * フォームから10分以内に入った、同じ部屋・同じチェックイン日・同じチェックアウト日の予約（二度押しの1回目）。
   * 2部屋以上の予約は、1回目の回答で入った部屋の組が同じときだけ（12/9。1部屋を足して送り直した回答を二度押しにしない）。
   * 返すのは1つ目の部屋の行（人数と料金の合計が入っている行）
   */
  function formTwin(rows, booking) {
    if (!booking.checkin || !booking.checkout || !booking.rooms.length) return null;
    var ids = booking.rooms.map(function (x) { return x.id; }).sort().join(',');
    var nowMs = Date.now();
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (r.status !== '確定' || String(r.source || '').indexOf('FORM-') !== 0) continue;
      if (r.roomId !== booking.rooms[0].id || r.checkin !== booking.checkin || r.checkout !== booking.checkout) continue;
      var t = YGmail.parseTime(r.createdAt);
      if (t === null || nowMs - t < 0 || nowMs - t > 10 * 60 * 1000) continue;
      var mine = rows.filter(function (x) { return x.status === '確定' && x.source === r.source; })
        .map(function (x) { return x.roomId; }).sort().join(',');
      if (mine === ids) return r;
    }
    return null;
  }

  /**
   * 10分以内に同じ日の新規のフォームがもう1つ届き、前の回答の部屋を全部含んで部屋が増えているとき（部屋を入れ忘れて送り直した）の、前の回答の1つ目の行。
   * そのまま入れると同じ部屋の行が重複するので、前の予約に部屋を足す（12/9 団体）。なければ null
   */
  function formGrown(rows, booking) {
    if (!booking.checkin || !booking.checkout || booking.rooms.length < 2) return null;
    var ids = booking.rooms.map(function (x) { return x.id; });
    var nowMs = Date.now(), seen = {};
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (r.status !== '確定' || String(r.source || '').indexOf('FORM-') !== 0 || seen[r.source]) continue;
      if (ids.indexOf(r.roomId) < 0 || r.checkin !== booking.checkin || r.checkout !== booking.checkout) continue;
      var t = YGmail.parseTime(r.createdAt);
      if (t === null || nowMs - t < 0 || nowMs - t > 10 * 60 * 1000) continue;
      seen[r.source] = true;
      var mine = rows.filter(function (x) { return x.status === '確定' && x.source === r.source; });
      var all = mine.every(function (x) { return ids.indexOf(x.roomId) >= 0 && x.checkin === booking.checkin && x.checkout === booking.checkout; });
      if (all && mine.length < ids.length) return mine[0];
    }
    return null;
  }

  /** 二度押しの2つ目の料金が1つ目と違えば、1つ目の行の金額をあとの額にする（空なら何もしない）。返り値: 上書きしたか */
  function twinPrice(e, twin, booking, logId) {
    var a = booking.amount;
    if (a === null || a === undefined || a === '') return false;
    var old = twin.amount === null || twin.amount === undefined ? '' : twin.amount;
    if (String(old) === String(a)) return false;
    YSheets.applyLedgerOps(e.ledger, [{ op: 'update', key: twin.key, set: { amount: a } }], e.ctx.now);
    YSheets.appendHistory([{ time: e.ctx.now, key: twin.key, action: '変更', detail: '金額 ' + (old === '' ? '（空）' : old) + '→' + a + '（10分以内に届いた2つ目のフォームの料金）', source: logId }]);
    e.changed = true;
    return true;
  }

  function processFormResponse(e, response) {
    var p = YForm.parse(response, e.rooms);
    var logId = 'FORM-' + p.responseId;
    if (e.log.byKey[logId] && e.log.byKey[logId].result !== 'やり直し') return;
    var submitted = response.getTimestamp ? response.getTimestamp() : new Date();
    var stamp = Utilities.formatDate(submitted, tz(), 'yyyyMMdd-HHmmss');
    var booking = YForm.toBooking(p, stamp);
    var problems = [];
    if (e.settings.formUsers.length && (!p.email || e.settings.formUsers.indexOf(p.email) < 0)) {
      problems.push('フォームを使える人として設定されていない送り主（' + (p.email || 'アドレスなし') + '）');
    }
    if (!booking.checkin) problems.push('チェックイン日がない');
    // 部屋は2部屋以上を選べる（12/9）。部屋シートにない名前が1つでもあれば、全部を人に回す（一部だけ入れない）
    var roomMiss = (p.roomMiss || []).concat(booking.rooms.filter(function (r) { return !e.roomsById[r.id]; }).map(function (r) { return r.id; }));
    if (!booking.rooms.length && !roomMiss.length) problems.push('部屋が選ばれていない');
    else if (roomMiss.length) problems.push('部屋シートにない部屋が選ばれている（' + roomMiss.join('・') + '）');
    if (booking.kind === 'new' && !booking.nights) problems.push('泊数が選ばれていない');
    if (booking.kind === 'new' && !booking.guest) booking.flags.push('氏名?');
    var result, reason, ap = null, yadoKind = booking.kind;
    if (!problems.length) {
      var twin = booking.kind === 'new' ? formTwin(e.ledger.rows, booking) : null;
      var grown = booking.kind === 'new' && !twin ? formGrown(e.ledger.rows, booking) : null;
      if (grown) {
        // 部屋を足して送り直した新規は、前の予約の変更として当てる（足した部屋の行を同じ予約番号で入れ、人数と料金はあとの回答の合計にする）
        var gb = {};
        Object.keys(booking).forEach(function (k) { gb[k] = booking[k]; });
        gb.kind = 'change';
        gb.numbers = [];
        ap = YLedger.applyByRoomDate(e.ledger.rows, gb, grown.roomId, grown.checkin, ledgerCtx(e, { source: logId }));
        if (ap.result === 'update') {
          ap.message = '10分以内に同じ日のフォームが届き、部屋が増えていたので、前の予約（' + grown.key.split('#')[0] + '）に部屋を足した（' + ap.message + '）';
          // 宿研の知らせは、足した部屋だけ（前の部屋は1回目の回答で知らせている）
          ap.yadoOps = ap.ops.filter(function (o) { return o.op === 'insert'; });
        }
      } else if (twin) {
        // 二度押し（3秒あけて押すと別の回答になり、2行入っていた。仮想試験運用 11/28）。
        // 料金が違えば、あとの額で上書きする（直したくて送り直したとき。空なら前の額のまま。12/9）
        var priced = twinPrice(e, twin, booking, logId);
        ap = { result: 'duplicate', ops: [], history: [], message: '10分以内に同じ部屋・同じ日・同じ泊数のフォームがもう1つ届いた（二度押しとみなして入れない。' + twin.key + '）' +
          (priced ? '。料金はあとのフォームの額にした' : '') };
      } else if (booking.kind === 'new') {
        ap = YLedger.apply(e.ledger.rows, booking, ledgerCtx(e, { source: logId }));
      } else {
        // 元の部屋が「（同じ）」なら、選んだ部屋（2部屋以上のこともある）とチェックイン日で探す（12/9）
        ap = YLedger.applyByRoomDate(e.ledger.rows, booking, p.origRoomId || '', p.origDate || p.checkin, ledgerCtx(e, { source: logId }));
      }
      // 変更の前の日付と部屋（台帳に書く前に控える。「宿研を直してください」のメールに書く。12/9 夜）
      var yb = yadoKind === 'change' && booking.yado !== 'はい' ? yadoBefore(e, ap.yadoOps || ap.ops) : null;
      if (applyResult(e, ap)) {
        // 宿研を「あとで」にしたら、知らせ先にすぐメールする（「はい」なら送らない）
        if (booking.yado !== 'はい') queueYadoMail(p.responseId, yadoKind, ap.yadoOps ? { ops: ap.yadoOps } : ap, submitted.getTime ? submitted.getTime() : 0, yb);
      } else if (ap.result !== 'duplicate') problems.push(ap.message);
    }
    if (problems.length) {
      // 変更・取消のフォームはお名前を入れないので、【要確認】に「氏名?様」と出ていた。元の予約のお名前が1つに決まれば、それを出す（12/9 夜）
      if (booking.kind !== 'new' && !booking.guest) {
        var origIds = p.origRoomId ? [p.origRoomId] : booking.rooms.map(function (r) { return r.id; });
        var names = [];
        origIds.forEach(function (id) {
          YLedger.findByRoomDate(e.ledger.rows, id, p.origDate || p.checkin).forEach(function (r) {
            if (r.guest && names.indexOf(r.guest) < 0) names.push(r.guest);
          });
        });
        if (names.length === 1) booking.guest = names[0];
      }
      var draft = YFlow.draftOf({ kind: booking.kind, booking: booking }, { id: logId, subject: '電話・FAX・メールのフォーム', receivedAt: e.ctx.now }, problems);
      draft.channel = booking.site || '電話';
      addReview(e, draft);
      result = '要確認';
      reason = problems.join(' ／ ');
    } else {
      result = ap.result === 'duplicate' ? '読み飛ばし' : '済み';
      reason = ap.message;
    }
    YSheets.upsertLog(e.log, { time: now(), messageId: logId, receivedAt: e.ctx.now, subject: '電話・FAX・メールのフォーム（' + (p.kind || '') + '）', result: result, reason: reason, count: 1, firstSeen: now() });
  }

  function formSubmit(ev) {
    var t0 = Date.now();
    return withLock(function () {
      upgradeAuto();
      // 見出しが変わっていたら、回答は読まずに残す（直った回に拾い直す）
      var hp = pausedByHeaders('FORM_PENDING');
      if (hp) return { summary: hp.body, paused: true };
      var e = env(t0);
      processFormResponse(e, ev.response);
      sendYadoMails(e);  // カレンダーを直す前に送る（カレンダーは時間がかかることがあるため）
      syncViews(e, false);
      notifyReviews(e);
      YDashGas.refresh(e, false);
      props().setProperty('LAST_SUCCESS', now());
      return { summary: summary(e) };
    }, 25000, 'FORM_PENDING');
  }

  /** 毎晩の仕事: 取りこぼしたフォームの回答の拾い直し、カレンダーと台帳の食い違いの点検 */
  function nightlyWork(e) {
    var notes = [];
    sweepForm(e, 30);
    sendYadoMails(e);
    var cal = YCal.calendar(e.settings);
    var t = today();
    var rc = YCal.reconcile(cal, e.ledger.rows, e.reviews.rows, YDates.addDays(t, -60), YDates.addDays(t, 400), t);
    rc.clear.forEach(function (k) {
      if (e.ledger.byKey[k]) YSheets.setLedgerFields(e.ledger, k, { eventId: '', eventSig: '' });
      else if (e.reviews.byKey[k]) YSheets.setReviewFields(e.reviews, k, { eventId: '', eventSig: '' });
    });
    notes = notes.concat(rc.notes);
    var akiCal = YCal.akiCalendar(e.settings);
    if (akiCal) {
      var aki = YSheets.readAki();
      YCal.reconcileAki(akiCal, aki, t, YDates.addDays(t, e.settings.akiDays)).clear.forEach(function (d) {
        YSheets.writeAki(aki, d, { eventId: '', sig: '' });
      });
      YSheets.trimAki(60, t);
    }
    syncViews(e, true);
    notifyReviews(e);
    YDashGas.refresh(e, true);
    keepNotes(notes);
    return notes;
  }

  function nightly() {
    var t0 = Date.now();
    return withLock(function () {
      upgradeAuto();
      var hp = pausedByHeaders('NIGHTLY_PENDING');
      if (hp) return { summary: hp.body, paused: true };
      YSheets.trimLog(60, today());
      var e = env(t0);
      var notes = nightlyWork(e);
      var bk = backupLedger(e.settings);
      props().setProperty('LAST_SUCCESS', now());
      // 予約者一覧は「最後にうまく動いた時刻」を書いたあとに読む（読みで止まっても、予約の仕組みは動いたことになる）。
      // 読みきれずに後回しにした数は、夜ごとに数え直す
      props().deleteProperty(SALES_DEFERS);
      var sr = salesRead(e.settings, t0);
      return { summary: summary(e) + (notes.length ? '\n' + notes.join('\n') : ''), backup: bk, sales: sr };
    }, 150000, 'NIGHTLY_PENDING');
  }

  /**
   * 予約者一覧を読む（毎晩の回と、後回しを片づける5分おきの回。12/9）。例外は外に出さない（withLock まで出すと【止まっています】になるため）。
   * 設定「月のまとめに売上を出す」がいいえなら読まない。回を始めてから4分を過ぎていたら読まずに後回しの印を立て、5分おきの回の空き時間で読む。
   * 読む途中で時間が足りなくなったとき（YSalesGas が deferred を返したとき）も後回し。ただし2回続いたら、その夜はもう読まずに
   * 「時間内に読みきれませんでした」と毎朝のメールで知らせる（月の数は前のまま。次の夜にもう一度読む）。
   * 返り値は件数だけ（部屋タイプの言葉などは持たない）: {skipped, deferred, gaveUp, files, rows, badRows, error}
   */
  function salesRead(settings, started) {
    var out = { skipped: false, deferred: false, gaveUp: false, files: 0, rows: 0, badRows: 0, error: '' };
    try {
      var p = props();
      if (settings.salesShow === false) {
        p.deleteProperty(SALES_PENDING);
        p.deleteProperty(SALES_DEFERS);
        out.skipped = true;
        return out;
      }
      if (Date.now() - started > SALES_LATE_MS) {
        p.setProperty(SALES_PENDING, '1');
        out.deferred = true;
        return out;
      }
      var r = YSalesGas.readAll({ startedAt: started }) || {};
      if (r.deferred) {
        var n = (Number(p.getProperty(SALES_DEFERS)) || 0) + 1;
        if (n >= SALES_MAX_DEFERS) {
          p.deleteProperty(SALES_PENDING);
          p.deleteProperty(SALES_DEFERS);
          YSalesGas.markSlow();
          out.gaveUp = true;
        } else {
          p.setProperty(SALES_DEFERS, String(n));
          p.setProperty(SALES_PENDING, '1');
        }
      } else {
        p.deleteProperty(SALES_PENDING);
        p.deleteProperty(SALES_DEFERS);
      }
      out.skipped = !!r.skipped;
      out.deferred = !!r.deferred;
      out.files = Number(r.files) || 0;
      out.rows = Number(r.rows) || 0;
      out.badRows = Number(r.badRows) || 0;
      out.error = String(r.error || '');
    } catch (err) {
      // 思わぬ失敗。文にはセルの中身が入っているおそれがあるので使わない（後回しの印も立てない。5分ごとに失敗し直さないように）
      out.error = '予約者一覧を読めませんでした';
    }
    return out;
  }

  /**
   * 台帳の控え（毎晩2時の点検のあと。11/29）。作れなくても夜の点検は止めない。
   * 作れない間は BACKUP_PROBLEM に最初の時刻と理由を残し、毎朝の一覧で知らせる。作れたら消す
   */
  function backupLedger(settings) {
    try {
      var r = YBackup.run(settings, today());
      props().deleteProperty('BACKUP_PROBLEM');
      return r;
    } catch (err) {
      var msg = String((err && err.message) || err).slice(0, 160);
      var p = props();
      if (!p.getProperty('BACKUP_PROBLEM')) p.setProperty('BACKUP_PROBLEM', now() + ' ' + msg);
      return { error: msg };
    }
  }

  /** メニュー「困ったとき → 台帳の控えを今すぐ作る」 */
  function backupNow() {
    var settings = YSheets.readSettings();
    if (!settings.backupDays) return { ok: false, message: '設定の「台帳の控えを残す日数」が 0 なので、控えは作りません' };
    // ほかのアカウントから押したときは、作らずにその文だけを出す（許可の話ではないため。毎朝の知らせの BACKUP_PROBLEM も書かない。12/9 夜）
    if (YBackup.otherUser()) return { ok: false, message: YBackup.OTHER_USER };
    var r = backupLedger(settings);
    if (r.error) return { ok: false, message: '台帳の控えを作れませんでした（' + r.error + '）。メニューの「困ったとき → 初期設定をやり直す」で、ドライブの許可を確かめてください' };
    return { ok: true, message: (r.made ? '台帳の控え（' + r.made + '）をドライブの「' + YBackupCore.folderName(settings.innName) + '」フォルダに置きました。' : '今日の控えはもうあります（' + YBackupCore.fileName(today()) + '）。') +
      (r.trashed ? '古い控えを' + r.trashed + 'つゴミ箱に入れました。' : '') + '毎晩2時にも自動で作り、' + settings.backupDays + '日分を残します' };
  }

  /** 毎朝の仕事: 今日の一覧を作って送る（カレンダーは直さずに、台帳から紙を先に作って送る。カレンダーは5分おきの回で直る） */
  function morningWork(e, grid) {
    if (!grid) {
      e.problems = YViews.ledgerProblems(e.ledger.rows, e.roomsById);
      grid = YViews.buildGrid(e.ledger.rows, e.reviews.rows, e.rooms, today(), e.settings.gridDays);
      YSheets.writeGrid(grid);
      props().setProperty('GRID_DATE', today());
    }
    var t = today();
    if (!e.doubts) e.doubts = YViews.ledgerDoubts(e.ledger.rows, e.ledger.keyless, t);
    var p = props();
    var since = p.getProperty('LAST_MORNING') || '2000-01-01 00:00:00';
    var recent = e.log.rows.filter(function (r) { return String(r.time) > since; });
    var ignored = recent.filter(function (r) { return r.result === '対象外'; }).map(function (r) { return String(r.subject).slice(0, 40); });
    var skipped = recent.filter(function (r) { return SKIPPED.indexOf(r.result) >= 0; }).map(function (r) { return '［' + YReports.skipLabel(r.result) + '］' + String(r.subject).slice(0, 40); });
    var pending = e.log.rows.filter(function (r) { return r.result === 'やり直し'; }).length;
    var yado = YLedger.yadoPending(e.ledger.rows, t);
    var calNotes = [];
    try { calNotes = JSON.parse(p.getProperty('CAL_NOTES') || '[]'); } catch (x) { calNotes = []; }
    // 最後に起きたエラー（12/15）: そのあとにうまく動いた回があれば「見るだけでよいこと」、なければ「すること」に出す（YReports.morning が分ける）
    var lastError = YWatch.lastError(p.getProperty('LAST_ERROR'), p.getProperty('LAST_SUCCESS'));
    // 変更の印（12/15）: 前の朝の一覧のあとに、変更のメールやフォームで仕組みが直した予約（履歴シートから）。読めなくても一覧は送る。
    // 起点（MARK_BASE）は、LAST_MORNING と同じく一覧を送ったあとに書く（送れなかった朝に書くと、次の朝の印が、届いていない一覧のあとの分だけになる）
    var changes = [], markNext = null;
    try {
      var mb = null;
      try { mb = JSON.parse(p.getProperty('MARK_BASE') || 'null'); } catch (x2) { mb = null; }
      var base = YReports.markBase(mb, t, p.getProperty('LAST_MORNING'), now());
      markNext = base.next;
      changes = base.from ? YSheets.readHistorySince(base.from, 500) : [];
    } catch (x3) { changes = []; }
    var akiProblem = p.getProperty('AKI_PROBLEM');
    if (akiProblem) calNotes.push('空きのカレンダーが新しくなっていません: ' + akiProblem + '（空きの数はダッシュボードの稼働表で見てください）');
    var backupProblem = p.getProperty('BACKUP_PROBLEM');
    if (backupProblem) calNotes.push('台帳の控えを作れていません: ' + backupProblem + '（メニューの「困ったとき → 初期設定をやり直す」で、ドライブの許可を確かめてください）');
    var remade = remadeNote(e.settings);
    if (remade) calNotes.push(remade);
    // 毎月1日の朝のメールの「先月のまとめ」の土日祝の分（読めなければ null。土日だけで分けたと書く）
    var pd = YDates.parse(t);
    var monthHolidays = pd && pd.d === 1 ? YCal.holidays(pd.m === 1 ? YDates.ymd(pd.y - 1, 12, 1) : YDates.ymd(pd.y, pd.m - 1, 1), t) : null;
    // 仕組みを入れた日（先月が入れた月なら「（12/16から）」と書き、入れる前の月なら先月のまとめを出さない）
    var setupAt = Number(p.getProperty('SETUP_AT')) || 0;
    // 先月の売上の段（12/9）。設定「月のまとめに売上を出す」がいいえ・読めないときは渡さない（売上の段を出さない）
    var sales = salesForMail(e.settings, t);
    var report = YReports.morning({
      today: t, rows: e.ledger.rows, rooms: e.rooms, holidays: monthHolidays, since: setupAt ? Utilities.formatDate(new Date(setupAt), tz(), 'yyyy-MM-dd') : '', madeAt: Utilities.formatDate(new Date(), tz(), 'HH:mm').replace(/^0/, ''),
      openReviews: e.reviews.rows.filter(function (r) { return !r.done; }),
      yado: yado, ignored: ignored, skipped: skipped, pendingRetries: pending, lastError: lastError, changes: changes,
      ledgerProblems: e.problems,
      ledgerDoubts: e.doubts,
      overlaps: (grid ? grid.overlaps : YViews.findOverlaps(e.ledger.rows, e.roomsById)).filter(function (o) { return o.to > t; }),
      aiStatus: p.getProperty('AI_STATUS') || 'まだ読んでいません',
      lastSuccess: p.getProperty('LAST_SUCCESS'),
      consumables: YSheets.readConsumables(),
      calendarNotes: calNotes,
      sales: sales ? sales.sales : undefined,
      salesState: sales ? sales.state : undefined,
      salesExpected: sales ? e.settings.salesFiles : undefined,
      salesNotes: sales ? sales.notes : undefined
    });
    // 最初の1本を読んだ日は、送る前に書く（送れなかった朝や送り先のない朝にも残し、「4本のうち3本の分です」の3日待ちが延びないように）
    if (report.salesNext) {
      try { YSalesGas.saveFirstSeen(report.salesNext); } catch (err) { /* 書けなくても一覧は送る */ }
    }
    var sent = YReport.send(e.settings, report, YSheets.sheet(YSheets.N.grid), e.rooms.length, YDates.weekday(t) === 1);
    // 売上の段の印（送った中身）は、メールを送れたあとにだけ書く（送れなかった朝は書かないので、次の朝にもう一度出る）
    if (sent.sent && report.salesNext) {
      try { YSalesGas.saveMailState(report.salesNext); } catch (err) { /* 書けなくても一覧は送った。次の朝にもう一度出るだけ */ }
    }
    p.setProperty('LAST_MORNING', now());
    if (markNext) p.setProperty('MARK_BASE', JSON.stringify(markNext));
    p.deleteProperty('CAL_NOTES');
    p.deleteProperty('LAST_ERROR');
    return { summary: report.subject + (sent.sent ? '（送りました・PDF ' + sent.pdfs + '件）' : '（送り先が設定にありません）'), report: report };
  }

  /**
   * 毎朝のメールに渡す売上（{sales: {'YYYY-MM': 月の数}, state: 印, notes: [知らせ]}。12/9）。
   * 出さない設定・読めないときは null（売上の段を出さない。毎朝の一覧そのものは止めない）
   */
  function salesForMail(settings, t) {
    if (settings.salesShow === false) return null;
    try {
      return { sales: YSalesGas.monthsFor(t), state: YSalesGas.mailState(), notes: YSalesGas.notes() };
    } catch (err) {
      return null;
    }
  }

  /**
   * 控えのフォルダを作り直した知らせ（作り直してから7日の朝に出す。過ぎたら印を消す。12/9）。
   * パソコン版のドライブは前のフォルダを写したままなので、新しいフォルダを「オフラインで使用可能」にし直していただく
   */
  function remadeNote(settings) {
    try {
      var p = props();
      var at = Number(p.getProperty(YBackup.REMADE)) || 0;
      if (!at) return '';
      if (Date.now() - at >= REMADE_DAYS * 24 * 3600 * 1000) {
        p.deleteProperty(YBackup.REMADE);
        return '';
      }
      var day = Utilities.formatDate(new Date(at), tz(), 'M/d');
      return '控えのフォルダを作り直しました。パソコン版ドライブの設定をし直してください（' + day + ' に作り直した「' +
        YBackupCore.folderName(settings.innName) + '」を「オフラインで使用可能」にしてください）';
    } catch (err) {
      return '';
    }
  }

  function morning() {
    var t0 = Date.now();
    return withLock(function () {
      upgradeAuto();
      // 見出しが変わっていたら、ずれた台帳から紙を作らない。一覧の代わりに知らせ、直った回で今日の一覧を送る
      var hp = pausedByHeaders('MORNING_PENDING');
      if (hp) {
        mailTo(alertTo('morningTo'), '【止まっています】今朝の一覧を作れませんでした（' + hp.reason + '）',
          hp.body + '\n\n元に戻すと、その回で今日の一覧をお送りします。');
        return { summary: hp.body, paused: true };
      }
      var e = env(t0);
      var r = morningWork(e, null);
      props().deleteProperty('MORNING_PENDING');  // 前に後回しになった朝の仕事があっても、今朝の一覧を送ったので2通目は送らない
      YDashGas.refresh(e, false);
      return r;
    }, 150000, 'MORNING_PENDING');
  }

  /**
   * 試作のデータを空にする（resetTrialData から呼ぶ）。
   * 空きのカレンダーとその控えは消さない。次の読み込みから、空になった台帳に合わせて直す
   * （180日分を消して作り直すと、Google の回数の上限で30分ほどかかり、途中で止まると同じ日に2つできるため）。
   */
  function resetTrial() {
    return withLock(function () {
      var out = [];
      var settings = YSheets.readSettings();
      [YSheets.N.ledger, YSheets.N.review, YSheets.N.log, YSheets.N.history].forEach(function (name) {
        var sh = YSheets.sheet(name);
        if (!sh || sh.getLastRow() < 2) return;
        var n = sh.getLastRow() - 1;
        if (sh.deleteRows) sh.deleteRows(2, n);
        else sh.getRange(2, 1, n, sh.getLastColumn()).clearContent();
        out.push(name + ': ' + n + '行を消しました');
      });
      var from = YDates.addDays(today(), -400), to = YDates.addDays(today(), 800);
      var cal = settings.calendarId ? CalendarApp.getCalendarById(settings.calendarId) : null;
      if (cal) {
        var n = 0;
        cal.getEvents(YCal.toDate(from), YCal.toDate(to)).forEach(function (ev, i) {
          if (!ev.getTag(YCal.TAG)) return;
          if (i > 0 && i % 20 === 0) Utilities.sleep(500);
          ev.deleteEvent();
          n += 1;
        });
        out.push('予約のカレンダー: ' + n + '件の予定を消しました');
      }
      out.push('空きのカレンダーは消さずに、次の読み込みから台帳に合わせて直します');
      var label = GmailApp.getUserLabelByName(settings.labels[0]);
      var trashed = 0;
      if (label) {
        label.getThreads(0, 500).forEach(function (t) {
          if (!/^【ダミー】/.test(t.getFirstMessageSubject())) return;
          t.moveToTrash();
          trashed += 1;
        });
      }
      out.push('【ダミー】のメール ' + trashed + '件をゴミ箱に入れました');
      var p = props();
      ['NOTIFIED_PROBLEMS', 'NOTIFIED_OVERLAPS', 'GRID_DATE', 'DASH_FP', 'CAL_NOTES', 'LAST_MORNING', 'MARK_BASE', 'AI_STOP_NOTIFIED', 'REQ400_AT', 'FORM_PENDING', 'CAL_TROUBLE', SALES_PENDING, SALES_DEFERS]
        .forEach(function (k) { p.deleteProperty(k); });
      // 売上の月の数・読んだ印・知らせ・毎朝のメールの印を消す。予約者一覧のフォルダ（ID）と中の一覧はそのまま（12/9）
      try {
        YSalesGas.clear();
        out.push('売上の月の数と予約者一覧を読んだ印を消しました（予約者一覧のフォルダと中の一覧はそのままです）');
      } catch (err) {
        out.push('売上の月の数を消せませんでした');
      }
      return out;
    }, 25000);
  }

  function resetTriggers(settings, form) {
    ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
    ScriptApp.newTrigger('runEvery5Min').timeBased().everyMinutes(5).create();
    ScriptApp.newTrigger('nightly').timeBased().everyDays(1).atHour(2).create();
    ScriptApp.newTrigger('morningReport').timeBased().everyDays(1).atHour(settings.morningHour).create();
    if (form) ScriptApp.newTrigger('onPhoneFormSubmit').forForm(form).onFormSubmit().create();
  }

  return {
    run: run, formSubmit: formSubmit, nightly: nightly, morning: morning, resetTriggers: resetTriggers, resetTrial: resetTrial,
    processFormResponse: processFormResponse, env: env, today: today, now: now, homeInfo: homeInfo, backupNow: backupNow };
})();

// ===== メニューや自動実行から名前で呼ぶ関数 =====
var Y_HANDLERS = ['onOpen', 'setupAll', 'runNow', 'runEvery5Min', 'registerCheckedReviews', 'rebuildViews',
  'makeTodayReport', 'morningReport', 'nightly', 'onPhoneFormSubmit', 'syncFormChoices', 'stopAll', 'sendDummyMails',
  'doGet', 'openDashboard', 'onEdit', 'openCalendar', 'openForm', 'resetTrialData', 'tryPastMails', 'compareWithYadoken', 'backupLedgerNow',
  // 予約者一覧（12/9。関数は src/gas_sales.js にある）
  'openSalesFolder', 'readSalesNow',
  // 数のまとめ（12/13。関数は src/gas_match.js にある）
  'makeCountSheet',
  // 止めたあとに、また始める（12/21）
  'startAuto'];

/** メニューの「また始める」の名前。止めたときのウィンドウでも、同じ言葉で言う（メニューと言い方がずれないように） */
var Y_MENU_START_AUTO = '自動で動くのをまた始める';

/** シートを手で直したときの一言（単純なトリガー。画面の右下に数秒出る）。アプリが書く欄を書き換えたら元に戻す */
function onEdit(ev) {
  try {
    var name = ev && ev.range ? ev.range.getSheet().getName() : '';
    // 「要確認」の「アプリ反映状況」と、台帳の部屋は、その場で直して一言を出す
    var own = '', warn = '';
    if (name === YSheets.N.review) own = YSheets.reviewEdited(ev);
    else if (name === YSheets.N.ledger) {
      own = YSheets.ledgerEdited(ev);
      // 反映されない直し（予約キーのない行・泊数だけ）と、年の違いそうな日付は、いつもの一言の代わりにそのことを言う（12/19）。長いので20秒出す
      if (!own) { try { own = warn = YSheets.ledgerNote(ev); } catch (x) { own = warn = ''; } }
    }
    var msg = own || {
      '部屋': '5分以内に、フォームの選択肢・カレンダー・稼働表に反映します。いまある部屋の番号は変えないでください',
      '設定': '次の読み込み（5分以内）から反映します',
      '台帳': '5分以内に、カレンダーと稼働表に反映します。行は消さずに「状態」を「取消」にしてください'
    }[name];
    if (msg) SpreadsheetApp.getActiveSpreadsheet().toast(msg, '予約の仕組み', warn ? 20 : 8);
  } catch (x) { /* 一言が出せなくても困らない */ }
}

function onOpen() {
  var ui = SpreadsheetApp.getUi();
  var ready = true;
  try { ready = !!PropertiesService.getScriptProperties().getProperty('SETUP_AT'); } catch (x) { ready = true; }
  var menu = ui.createMenu('予約の仕組み');
  if (!ready) menu.addItem('はじめに: 初期設定をする', 'setupAll').addSeparator();
  menu.addItem('今すぐ読み込む（メールと、✓を付けた【要確認】）', 'runNow')
    .addItem('今日の一覧を作って送る', 'makeTodayReport')
    .addSeparator()
    .addItem('ダッシュボードを開く', 'openDashboard')
    .addItem('予約カレンダーを開く', 'openCalendar')
    .addItem('電話・FAX・メールの予約フォームを開く', 'openForm')
    .addItem('予約者一覧のフォルダを開く', 'openSalesFolder')
    .addItem('数のまとめを作る（届いたメールの数と、どう扱ったか）', 'makeCountSheet')
    .addSeparator()
    .addSubMenu(ui.createMenu('困ったとき')
      .addItem('カレンダーと稼働表をすぐ作り直す（毎晩2時にも自動で直ります）', 'rebuildViews')
      .addItem('フォームの部屋の選択肢をすぐ直す（5分以内に自動でも直ります）', 'syncFormChoices')
      .addItem('初期設定をやり直す（API キーを入れ直すときなど）', 'setupAll')
      .addItem('宿研の一覧と突き合わせる（「突き合わせ用」フォルダの一覧と台帳を比べる）', 'compareWithYadoken')
      .addItem('台帳の控えを今すぐ作る（毎晩2時にも自動で作ります）', 'backupLedgerNow')
      .addItem('予約者一覧を今すぐ読む（毎晩2時にも自動で読みます）', 'readSalesNow')
      .addItem('過去のメールで試す（台帳には書かない）', 'tryPastMails')
      .addItem('自動で動くのを止める', 'stopAll')
      .addItem(Y_MENU_START_AUTO, 'startAuto'));
  if (typeof YDummyMails !== 'undefined') {
    menu.addSubMenu(ui.createMenu('試作')
      .addItem('ダミーメールを送る', 'sendDummyMails')
      .addItem('試作のデータを空にする（台帳・要確認・予約のカレンダー・ダミーメール）', 'resetTrialData'));
  }
  menu.addToUi();
}

/**
 * リンクを1つだけ出す小さな画面（メニューから開く）。
 * 高さは説明の文が長いほど高くする（40字までは 140、そこから30字ごとに 20 足す。多くて 260）。
 * 予約者一覧のフォルダを作り直したときは文が長く、140 ではリンクの下が切れた（12/9 の届け先の確かめ）
 */
function openLinkDialog(title, url, note) {
  var esc = YDashHtml.esc;
  var n = String(note || '').length;
  var linkDialogHeight = function () { return Math.min(260, 140 + (n > 40 ? Math.ceil((n - 40) / 30) * 20 : 0)); };
  var html = HtmlService.createHtmlOutput(
    '<div style="font-family:sans-serif">' + (note ? '<p style="font-size:13px;color:#555">' + esc(note) + '</p>' : '') +
    '<p style="font-size:16px"><a href="' + esc(url) + '" target="_blank" rel="noopener" onclick="setTimeout(function(){google.script.host.close()},300)">' + esc(title) + 'を開く</a></p></div>'
  ).setWidth(440).setHeight(linkDialogHeight());
  SpreadsheetApp.getUi().showModalDialog(html, title);
}

function openCalendar() {
  var info = YMain.homeInfo(YSheets.readSettings());
  if (!info.calUrl) { SpreadsheetApp.getUi().alert('予約カレンダーがまだありません。メニューの「困ったとき → 初期設定をやり直す」を押してください'); return; }
  openLinkDialog('予約カレンダー', info.calUrl, 'Google カレンダーが開きます。左の一覧の「予約（…）」が予約、「空き（…）」が毎日の空きのまとめです。チェックで表示を切り替えられます。');
}

function openForm() {
  var info = YMain.homeInfo(YSheets.readSettings());
  if (!info.formUrl) { SpreadsheetApp.getUi().alert('フォームがまだありません。メニューの「困ったとき → 初期設定をやり直す」を押してください'); return; }
  openLinkDialog('電話・FAX・メールの予約フォーム', info.formUrl, 'この URL をスマホのホーム画面に置いておくと便利です。');
}

function setupAll() {
  // 許可の一部が欠けていたら、ここで許可の画面を出し直す（細かい同意で一部のチェックを外すと、自動で動く回だけが黙って失敗するため。12/2）
  if (ScriptApp.requireAllScopes && ScriptApp.AuthMode) ScriptApp.requireAllScopes(ScriptApp.AuthMode.FULL);
  var ui = SpreadsheetApp.getUi();
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var owner = Session.getEffectiveUser().getEmail();
  var p = PropertiesService.getScriptProperties();
  var lines = [];
  // キーはいちばん先に聞く。このウィンドウが出ている間も6分の時計が進むので、待たせて切れても何も作りかけにならない
  var cur = YGemini.apiKey();
  var res = ui.prompt('Gemini の API キー',
    (cur ? 'いまのキーを使うなら、空のまま OK を押してください。\n' : '') +
    'Google AI Studio で作ったキーを貼り付けてください。キーはシートには書かず、あなただけが読める場所にしまいます。', ui.ButtonSet.OK_CANCEL);
  if (res.getSelectedButton() === ui.Button.OK && res.getResponseText().trim()) YGemini.setApiKey(res.getResponseText());
  p.setProperty('SPREADSHEET_ID', ss.getId());
  if (!p.getProperty('SETUP_AT')) p.setProperty('SETUP_AT', String(Date.now()));
  ss.setSpreadsheetTimeZone('Asia/Tokyo');
  if (Session.getScriptTimeZone() !== 'Asia/Tokyo') lines.push('注意: スクリプトのタイムゾーンが東京ではありません（プロジェクトの設定で Asia/Tokyo にしてください）');
  // 前の版から上げたときの知らせ（部屋の別名に名前を足した・足せなかったなど）も、終わりの画面に出す（12/9）
  (YSheets.ensureAll(owner) || []).forEach(function (n) { lines.push(n); });
  var settings = YSheets.readSettings();
  var cal = settings.calendarId ? CalendarApp.getCalendarById(settings.calendarId) : null;
  if (!cal) {
    cal = CalendarApp.createCalendar('予約（' + settings.innName + '）', { timeZone: 'Asia/Tokyo' });
    YSheets.setSetting('予約カレンダーID', cal.getId());
    lines.push('予約のカレンダーを作りました');
  } else {
    lines.push('予約のカレンダーはそのまま使います');
  }
  var aki = YCal.akiCalendar(settings);
  if (!aki) {
    aki = YCal.createAkiCalendar(settings);
    YSheets.setSetting('空きカレンダーID', aki.getId());
    lines.push('空きのカレンダーを作りました（毎日の「空き◯室」「満室」が入ります）');
  }
  lines.push('いっしょに使う方には、予約と空きの2つのカレンダーを「予定の表示（すべての予定の詳細）」で共有してください（「予定の変更」にはしない）');
  var rooms = YSheets.readRooms();
  var index = YRooms.buildIndex(rooms);
  YRooms.aliasConflicts(index).concat(YRooms.innConflicts(settings.innName, index)).forEach(function (w) {
    lines.push('注意（部屋の別名）: ' + w + '。部屋シートを直してください');
  });
  var f = YForm.ensure(ss, rooms, settings);
  lines.push(f.created ? '電話・FAX・メールの予約フォームを作りました: ' + f.form.getPublishedUrl() : '電話・FAX・メールの予約フォームはそのまま使います（部屋の選択肢を直しました）');
  var verified = false;
  try { verified = !!(FormApp.EmailCollectionType && f.form.getEmailCollectionType && f.form.getEmailCollectionType() === FormApp.EmailCollectionType.VERIFIED); } catch (x) { verified = false; }
  if (verified) {
    if (!settings.formUsers.length) YSheets.setSetting('フォームを使える人', owner);
    lines.push('フォームは Google にログインした人だけが送れます。設定の「フォームを使える人」に、いっしょに使う方のアドレスを足してください');
  } else {
    lines.push('注意: フォームで送った人を確かめられませんでした。フォームの URL はいっしょに使う方だけに伝えてください');
  }
  settings = YSheets.readSettings();
  lines.push(YGemini.ping(settings).message);
  settings.labels.forEach(function (name) {
    if (!GmailApp.getUserLabelByName(name)) {
      GmailApp.createLabel(name);
      lines.push('Gmail にラベル「' + name + '」を作りました。予約のメールがここに入るよう、Gmail のフィルタを設定してください');
    }
  });
  if (settings.backupDays) {
    try {
      // 前の ID のフォルダをそのまま使えたときは「そのまま使います」（2回目の初期設定。12/9 夜）
      var backupBefore = p.getProperty(YBackup.PROP);
      var backupId = YBackup.folder(settings);
      lines.push('台帳の控えのフォルダ「' + YBackupCore.folderName(settings.innName) + '」' +
        (backupBefore && backupBefore === backupId ? 'はそのまま使います' : 'をドライブに作りました') + '（だれとも共有していません）。毎晩2時に控え（Excel）が入り、' + settings.backupDays + '日分を残します。パソコン版のドライブで、このフォルダを「オフラインで使用可能」にしてください');
    } catch (err) {
      lines.push('注意: 台帳の控えのフォルダを作れませんでした（' + String((err && err.message) || err).slice(0, 120) + '）');
    }
  }
  // 予約者一覧のフォルダ（12/9）。控えの日数とは別に作る（控えが作れなくても、フォルダが作れなくても、互いを止めない）。
  // 2回目の初期設定では作り直さない（ゴミ箱にあれば作らずに知らせる）
  try {
    lines.push(YSalesGas.setupLine(YSalesGas.ensureFolders()));
  } catch (err) {
    lines.push('注意: 予約者一覧のフォルダを作れませんでした。少し待ってから「困ったとき → 初期設定をやり直す」を押してください');
  }
  YMain.resetTriggers(settings, f.form);
  lines.push('自動で動く設定をしました（5分おき・毎晩2時・毎朝' + settings.morningHour + '時台・フォームの送信時）');
  if (settings.trial) lines.push('試作モードです（件名が【ダミー】のメールを読みます）');
  lines.push('ダッシュボード・カレンダー・フォームは、メニュー「予約の仕組み」から開けます');
  ui.alert('初期設定が終わりました', lines.join('\n\n'), ui.ButtonSet.OK);
}

function runEvery5Min() { YMain.run({}); }

function runNow() {
  var r = YMain.run({ force: true });
  SpreadsheetApp.getUi().alert(r.paused ? '止まっています' : '読み込みました', r.summary, SpreadsheetApp.getUi().ButtonSet.OK);
}

function registerCheckedReviews() { runNow(); }

function rebuildViews() {
  var r = YMain.run({ rebuild: true });
  SpreadsheetApp.getUi().alert(r.paused ? '止まっています' : '作り直しました', r.summary, SpreadsheetApp.getUi().ButtonSet.OK);
}

function morningReport() { YMain.morning(); }

function makeTodayReport() {
  var r = YMain.morning();
  SpreadsheetApp.getUi().alert(r.paused ? '止まっています' : '今日の一覧', r.summary, SpreadsheetApp.getUi().ButtonSet.OK);
}

function nightly() { YMain.nightly(); }

function onPhoneFormSubmit(ev) { YMain.formSubmit(ev); }

function syncFormChoices() {
  var form = YForm.open();
  if (!form) {
    SpreadsheetApp.getUi().alert('フォームがまだありません。初期設定をしてください');
    return;
  }
  YForm.syncChoices(form, YSheets.readRooms(), YSheets.readSettings().innName);
  SpreadsheetApp.getUi().alert('フォームの部屋の選択肢を、部屋シートに合わせました');
}

function backupLedgerNow() {
  var r = YMain.backupNow();
  SpreadsheetApp.getUi().alert(r.ok ? '台帳の控え' : '台帳の控えを作れませんでした', r.message, SpreadsheetApp.getUi().ButtonSet.OK);
}

function stopAll() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  var ui = SpreadsheetApp.getUi();
  // 12/21: 前は「また動かすときは初期設定をしてください」。メニューのどれを押せばよいか、分かりにくかった
  ui.alert('自動で動くのを止めました', 'また動かすときは、メニューの「困ったとき → ' + Y_MENU_START_AUTO + '」を押してください。', ui.ButtonSet.OK);
}

/**
 * 止めたあとに、自動で動くのをまた始める（12/21）。初期設定で入れるのと同じ4つ（5分おき・毎晩2時・毎朝・フォームの送信時）を入れ直す。
 * 台帳・要確認・設定・カレンダー・フォームにはさわらない。動いているときに押しても、4つのまま（増えない）。
 * 初期設定がまだのとき・フォームが見つからないときは、何も入れずに初期設定を案内する（フォームを作るのは初期設定の仕事）
 */
function startAuto() {
  var ui = SpreadsheetApp.getUi();
  var ready = false;
  try { ready = !!PropertiesService.getScriptProperties().getProperty('SETUP_AT'); } catch (x) { ready = false; }
  if (!ready) {
    ui.alert('先に初期設定をしてください', 'メニューの「はじめに: 初期設定をする」を押してください。', ui.ButtonSet.OK);
    return;
  }
  // 許可の一部が欠けていたら、ここで許可の画面を出し直す（初期設定と同じ。欠けたままだと、自動で動く回だけが黙って失敗する）
  if (ScriptApp.requireAllScopes && ScriptApp.AuthMode) ScriptApp.requireAllScopes(ScriptApp.AuthMode.FULL);
  var form = YForm.open();
  if (!form) {
    ui.alert('フォームが見つかりません', 'メニューの「困ったとき → 初期設定をやり直す」を押してください。フォームを作り直して、自動で動くようにします。', ui.ButtonSet.OK);
    return;
  }
  var settings = YSheets.readSettings();
  YMain.resetTriggers(settings, form);
  ui.alert('自動で動くようにしました', '5分おき・毎晩2時・毎朝' + settings.morningHour + '時台・フォームの送信時に動きます。', ui.ButtonSet.OK);
}

function sendDummyMails() {
  var ui = SpreadsheetApp.getUi();
  if (typeof YDummyMails === 'undefined') {
    ui.alert('この版にはダミーメールが入っていません');
    return;
  }
  var settings = YSheets.readSettings();
  if (!settings.trial) {
    ui.alert('設定の「試作モード」を「はい」にしてから使ってください');
    return;
  }
  var labelName = settings.labels[0];
  var ok = ui.alert('ダミーメールを送ります',
    YDummyMails.length + '通を自分宛てに送り、ラベル「' + labelName + '」を付けて受信トレイから外します。よろしいですか',
    ui.ButtonSet.OK_CANCEL);
  if (ok !== ui.Button.OK) return;
  var me = Session.getEffectiveUser().getEmail();
  var label = GmailApp.getUserLabelByName(labelName) || GmailApp.createLabel(labelName);
  YDummyMails.forEach(function (d) {
    var m = /^(.*?)\s*</.exec(d.from);
    var opts = { name: (m ? m[1] : d.from).slice(0, 60) };
    var subject = '【ダミー】' + d.subject;
    if (/html/i.test(d.contentType)) {
      opts.htmlBody = d.body;
      GmailApp.sendEmail(me, subject, '', opts);
    } else {
      GmailApp.sendEmail(me, subject, d.body, opts);
    }
    Utilities.sleep(1500);
  });
  Utilities.sleep(8000);
  GmailApp.search('from:me to:me newer_than:1d').forEach(function (t) {
    if (!/^【ダミー】/.test(t.getFirstMessageSubject())) return;
    t.addLabel(label);
    t.moveToArchive();
  });
  ui.alert('送りました', '5分以内に自動で読みます。すぐ読むときはメニューの「今すぐ読み込む」を押してください。', ui.ButtonSet.OK);
}

/**
 * 試作のデータを空にする（試作の版だけ）。台帳・要確認・処理ログ・履歴・空きの予定の控えを見出しだけにし、
 * 仕組みが作ったカレンダーの予定を消し、ラベルの中の【ダミー】のメールをゴミ箱に入れる。部屋・設定のシートはそのまま。
 */
function resetTrialData() {
  var ui = SpreadsheetApp.getUi();
  if (typeof YDummyMails === 'undefined') { ui.alert('この版では使えません'); return; }
  var settings = YSheets.readSettings();
  if (!settings.trial) { ui.alert('設定の「試作モード」を「はい」にしてから使ってください'); return; }
  var ok = ui.alert('試作のデータを空にします',
    '台帳・要確認・処理ログ・履歴を見出しだけにし、予約のカレンダーの予定（仕組みが作ったもの）を消し、ラベル「' + settings.labels[0] +
    '」の【ダミー】のメールをゴミ箱に入れます。空きのカレンダーは消さずに、次の読み込みから直します。部屋と設定はそのままです。よろしいですか', ui.ButtonSet.OK_CANCEL);
  if (ok !== ui.Button.OK) return;
  var r = YMain.resetTrial();
  ui.alert('空にしました', r.join('\n') + '\n\nこのあと「試作 → ダミーメールを送る」で送り直してください。', ui.ButtonSet.OK);
}
