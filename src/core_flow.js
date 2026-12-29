/**
 * 1通ごとの判断（GAS の機能を使わない部分）。
 * AI の答え（1つか2つ）と台帳の今の状態から、「済み・要確認・対象外・読み飛ばし・やり直し」を決める。
 */
var YFlow = (function () {
  var AI_GIVE_UP_MS = 30 * 60 * 1000;       // AI が読めない状態が30分続いたら【要確認】へ
  var LEDGER_WAIT_MS = 24 * 60 * 60 * 1000;  // 変更・取消の元が見つからないときは24時間待つ

  var KIND_JA = { 'new': '新規', change: '変更', cancel: '取消', inquiry: '問い合わせ', not_booking: '予約以外' };

  function joinText(arr) { return (arr || []).filter(function (x) { return x; }).join('・'); }

  /** 【要確認】シートに入れる下書き */
  function draftOf(res, mail, reasons) {
    var b = (res && res.booking) || {};
    var rooms = b.rooms || [];
    var ids = rooms.map(function (r) { return r.id || (r.guess && r.guess !== 'UNKNOWN' ? r.guess + '?' : '?'); });
    // 「部屋数: 2室」なのに部屋が1つしか読めないときは、足りない分を「?」で残す（埋めるまで✓で入れられない）
    for (var i = ids.length; i < (b.roomCount || 0); i++) ids.push('?');
    return {
      receivedAt: mail.receivedAt || '',
      reason: reasons.join(' ／ '),
      subject: mail.subject || '',
      channel: b.site || '',
      kind: KIND_JA[(res && res.kind) || ''] || '',
      numbers: (b.numbers || []).join(' / '),
      guest: b.guest || '',
      checkin: b.checkin || '',
      checkinTime: b.checkinTime || '',
      checkout: b.checkout || '',
      nights: b.nights === null || b.nights === undefined ? '' : b.nights,
      roomIds: ids.join('・'),
      roomTexts: joinText(rooms.map(function (r) { return r.text; })),
      adults: b.adults === null || b.adults === undefined ? '' : b.adults,
      children: b.children === null || b.children === undefined ? '' : b.children,
      breakfast: b.breakfast || '',
      plan: b.plan || '',
      amount: b.amount === null || b.amount === undefined ? '' : b.amount,
      requests: b.requests || '',
      register: false,
      addAlias: false,
      dismiss: false,
      done: false,
      source: mail.id || '',
      eventId: '',
      eventSig: '',
      inquiry: !!(res && res.kind === 'inquiry')
    };
  }

  function review(res, mail, reasons) {
    return { result: '要確認', review: draftOf(res, mail, reasons), logReason: reasons.join(' ／ ') };
  }

  // 変更の通知で、変わったのがこの欄だけなら「台帳と同じ内容」と同じに扱う（12/6 作り物の3か月分で見つけた）。
  // AI がプランや要望の欄を1回目と2回目で違って読むと、それだけで「変更1件」になって通っていた（同じ形の変更が【要確認】に回ったり通ったりした）
  var SOFT_FIELDS = { plan: true, requests: true, phone: true, numbers: true };
  function softOnly(ops) {
    return ops.length > 0 && ops.every(function (o) {
      return o.op === 'update' && Object.keys(o.set || {}).every(function (f) { return SOFT_FIELDS[f]; });
    });
  }
  function resend(mail) { return /再送|resend|reminder/i.test(String(mail.subject || '')); }
  // 楽天の「予約変更通知（ふるさと納税クーポンが適用されました）」などのクーポンの知らせは、泊まりの中身が変わらない知らせ（見本 12/10）。
  // 変更前の内容が書かれていないので、中身が台帳と同じでも【要確認】に回さない
  function couponNotice(mail) { return /予約変更通知\s*\([^)]*クーポン/.test(YDates.nfkc(String(mail.subject || ''))); }
  // 楽天の「料金変更通知」「決済方法変更通知」は、泊まりの日付・部屋・人数が変わらない知らせ（見本 12/10）。
  // 12/10 の見本では AI が2回とも予約以外と読んだが、12/12 に作り物のメールを本物の AI に読ませた3か月分では、変更と読む回があった
  // （料金変更通知2通・決済方法変更通知1通）。変更と読むと台帳の金額を書き換えたり、チェックアウトがないので【要確認】に回ったりする。
  // 件名で対象外にする（12/12）。返り値は件名の言葉（当たらなければ空）
  function priceNotice(mail) {
    var s = YDates.nfkc(String(mail.subject || ''));
    if (!/楽天/.test(s)) return '';
    var m = /(料金|決済方法)変更通知/.exec(s);
    return m ? m[0] : '';
  }

  /**
   * 変更・取消で、元の予約が台帳になく、【要確認】の行で人を待っている予約（同じ予約番号）。
   * 12/6 作り物の3か月分で見つけた「止まっている予約の積み上がり」: 前は、元の予約を24時間待ってから行をもう1つ足し、
   * 1つの予約に灰色の仮の予定が2つ出た。いまは待たずに新しい行1つにまとめ、前の行は片づける（片づいた行も、あとから✓で登録できる）
   */
  function waitingReviewsFor(main, mail, state) {
    if (!state.reviews || !main || !main.booking) return [];
    if (main.kind !== 'change' && main.kind !== 'cancel') return [];
    var nums = (main.booking.numbers || []).map(YCheck.numberKey).filter(function (x) { return x; });
    if (!nums.length) return [];
    if (YLedger.rowsByNumbers(state.rows || [], main.booking.numbers).length) return [];
    return state.reviews.filter(function (rv) {
      if (!YReview.waiting(rv) || (mail.id && rv.source === mail.id)) return false;
      if (rv.kind !== '新規' && rv.kind !== '変更') return false;
      return YLedger.splitNumbers(rv.numbers).some(function (n) { return nums.indexOf(YCheck.numberKey(n)) >= 0; });
    });
  }

  function supersede(main, mail, before) {
    var cancel = main.kind === 'cancel';
    var what = cancel ? '取消' : '変更';
    var head = (cancel ? YReview.CANCEL_NO_ORIGINAL : '変更の元の予約が台帳にない') + '（【要確認】の前の行の予約の' + what + '。前の行は片づけた）';
    // 変更は、ほかの困りごと（部屋の名前が別名にない など）も残す。取消は予約番号で足りるので添えない
    var reasons = [head].concat(!cancel && main.status === 'review' ? (main.reasons || []) : []);
    var rv = review(main, mail, reasons);
    rv.supersede = before.map(function (x) { return x.key; });
    rv.supersedeNote = 'このあと' + what + 'のメールが届いたので、新しい行で確かめてください';
    return rv;
  }

  /**
   * reads: AI の答え [{ok, data, usage, error, message, retry, stop}]（1つか2つ）。キャッシュ済みの答えでもよい
   * ctx: {rooms, roomIndex, defaultCheckinTime, roomName(id), now（文字）}
   * state: {rows, nowMs, firstSeenMs, reviews（「要確認」の行。なければ前の行をまとめない）}
   */
  function decide(mail, reads, ctx, state) {
    var first = state.firstSeenMs === null || state.firstSeenMs === undefined || isNaN(state.firstSeenMs) ? state.nowMs : state.firstSeenMs;
    var age = state.nowMs - first;
    var fail = reads.filter(function (r) { return !r.ok; })[0];
    if (fail) {
      // 残高切れ・モデルの終了・キー・送り方の問題は、直れば読めるので【要確認】に回さず読み直しを続ける
      if (fail.stop) return { result: 'やり直し', logReason: fail.message, aiStop: fail.error };
      if (age >= AI_GIVE_UP_MS) {
        return review(null, mail, ['AI が読めなかった（' + fail.message + '）。本文を見て手で入れてください']);
      }
      return { result: 'やり直し', logReason: fail.message };
    }
    var roomIds = ctx.rooms.map(function (r) { return r.id; });
    var results = reads.map(function (r) {
      return YCheck.interpret(YSchema.sanitize(r.data, roomIds), mail, ctx);
    });
    var main = results[0];
    // 楽天の料金変更通知・決済方法変更通知は、AI が変更と読んでも（2回の読みが食い違っても）台帳を変えない（上の priceNotice。12/12）。
    // 2回とも予約以外と読んだときは、前のまま下の行で対象外になる
    var pn = priceNotice(mail);
    if (pn && results.some(function (r) { return r.status !== 'ignore'; })) {
      return { result: '対象外', logReason: 'お知らせ（楽天の' + pn + '。泊まりの日付・部屋・人数は変わらないので、台帳は変えない）' };
    }
    if (results.length >= 2 && YCheck.blockingKey(results[0]) !== YCheck.blockingKey(results[1])) {
      return review(main, mail, ['2回読んで食い違った（1回目: ' + YCheck.summary(results[0]) + ' ／ 2回目: ' + YCheck.summary(results[1]) + '）']);
    }
    // 2回の読みが種類・番号・日付・部屋で合い、1回目だけ本文から書き出した字が本文と合わず（YCheck.onlyCopyProblems）、
    // 2回目に困りごとがなければ、2回目の読みを使う（12/12。作り物のメール220通を本物の AI に読ませて、3通で起きた。
    // Booking.com の新しい書式2通と楽天の海外サイト1通。前の組の 263通・26通にはこの形がない）
    var usedSecond = '';
    if (results.length >= 2 && results[1].status === 'ok' && YCheck.onlyCopyProblems(results[0])) {
      usedSecond = '。1回目の読みは本文と合わない所があった（' + results[0].reasons.join('・') + '）ので、2回目の読みで入れた';
      main = results[1];
    }
    if (main.status === 'ignore') return { result: '対象外', logReason: main.ignoreType };
    var before = waitingReviewsFor(main, mail, state);
    if (before.length) return supersede(main, mail, before);
    if (main.status === 'review') {
      var rv = review(main, mail, main.reasons);
      rv.aliasSuggestions = main.aliasSuggestions;
      return rv;
    }
    // 組の部屋（しおⅠ・しおⅡ）で番号が書かれていなければ、台帳を見て空いている方を選ぶ
    var pg = YLedger.placeGroups(state.rows, main.booking);
    var placedNote = pg.placed.filter(function (p) { return p.how !== 'ledger'; }).map(function (p) {
      var nm = ctx.roomName ? ctx.roomName(p.id) : p.id;
      return p.how === 'full' ? nm + '（どちらも埋まっているので重なり）' : nm;
    });
    var ap = YLedger.apply(state.rows, main.booking, { now: ctx.now, source: mail.id, roomName: ctx.roomName });
    if (ap.result === 'update' && main.kind === 'change' && softOnly(ap.ops) && !resend(mail) && !couponNotice(mail)) {
      return review(main, mail, [YReview.SAME_AS_LEDGER + '（変更前の内容を読んだ可能性）']);
    }
    if (ap.result === 'insert' || ap.result === 'update' || ap.result === 'cancel') {
      var msg = ap.message + (placedNote.length ? '。ⅠかⅡか書かれていないので、空いている方に入れた: ' + placedNote.join('・') : '') + usedSecond;
      return { result: '済み', ops: ap.ops, history: ap.history, logReason: msg, booking: main.booking };
    }
    if (ap.result === 'duplicate') {
      // 件名は変更・取消なのに「台帳と同じ」で終わるのは、種類か日付の読み違い（変更前の日付を拾った、など）の疑い
      var subj = String(mail.subject || '');
      if (main.kind === 'change' && !resend(mail) && !couponNotice(mail)) {
        return review(main, mail, [YReview.SAME_AS_LEDGER + '（変更前の内容を読んだ可能性）']);
      }
      if (main.kind === 'new' && /キャンセル|取消|取り消|cancel|変更|modif|change/i.test(subj)) {
        return review(main, mail, ['件名は変更・取消に見えるが、新規と読んだ（台帳と同じ内容）']);
      }
      return { result: '読み飛ばし', logReason: ap.message + usedSecond };
    }
    if (ap.result === 'notfound') {
      var wait = ctx.ledgerWaitMs || LEDGER_WAIT_MS;
      if (age < wait) return { result: 'やり直し', logReason: ap.message + '（元の予約を待っている）', waitLedger: true };
      return review(main, mail, [ap.message + '（待っても届かなかった）']);
    }
    return review(main, mail, [ap.message]);
  }

  /**
   * 【要確認】の「部屋」の欄の困りごと（なければ空）。人が打った名前（しおⅠ・しお1・R5）を部屋にできるかを確かめる。
   * rc は YRooms.readRoomCell の結果
   */
  function roomCellProblems(rc, index) {
    var room = '「' + YReview.W.room + '」の欄';
    var name = function (id) { return index.filter(function (r) { return r.id === id; }).map(function (r) { return r.name; })[0] || id; };
    // 「しおⅠ?」の「?」は AI の当て推量の印、「?」だけはまだ決まっていない部屋（「部屋数: 2室」の残りの部屋など）。
    // 人が確かめて消すまで、登録も取消もしない
    if (rc.unsure) return [room + 'に「?」が残っています。部屋の名前を入れて「?」を消してください'];
    if (!rc.items.length) return [room + 'に、部屋の名前（' + (index[0] ? index[0].name : '') + ' など）を入れてください'];
    var out = [], seen = {};
    rc.items.forEach(function (x) {
      if (!x.id && x.group) out.push('「' + x.word + '」だけでは、' + x.group.map(name).join('・') + ' のどれか分かりません');
      else if (!x.id) out.push('「' + x.word + '」は、部屋シートにない名前です（使える名前: ' + index.map(function (r) { return r.name; }).join('・') + '）');
      else if (seen[x.id]) out.push(room + 'に「' + name(x.id) + '」が2回入っています');
      if (x.id) seen[x.id] = true;
    });
    return out;
  }

  /**
   * 【要確認】で人が直して「これで登録」に✓を付けた行を、予約にする。
   * 人の判断を信じるが、日付・部屋が壊れていれば戻す。部屋は名前でも番号でもよい（シートの「部屋」の欄は roomCell、手元の番号の形は roomIds）。
   * 返り値: {ok, booking, problems, cancelOnly, roomIds（読めた部屋。番号の形）}
   */
  function bookingFromReview(rv0, rooms) {
    var rv = {};
    Object.keys(rv0).forEach(function (k) { rv[k] = rv0[k]; });
    rv.checkin = YDates.looseYmd(rv.checkin);
    rv.checkout = YDates.looseYmd(rv.checkout);
    var problems = [];
    var index = YRooms.buildIndex(rooms);
    var rc = YRooms.readRoomCell(rv.roomCell !== undefined ? rv.roomCell : rv.roomIds, index);
    var roomProblems = roomCellProblems(rc, index);
    // 取消で、部屋の欄が組の部屋（しお）の当て推量（「しおⅠ?」）か、番号のない「しお」だけなら、部屋を決めずに予約番号で探す
    // （12/6 作り物の3か月分で見つけた手間）。元の予約が台帳になければ何も変えずに片づき、その予約が2部屋以上なら台帳の側が「部屋が読めず…」で止める。
    // 「?」だけ・組でない部屋の当て推量は、前のまま人が確かめるまで取り消さない
    var inGroup = {};
    YRooms.groupsOf(index).forEach(function (g) { g.ids.forEach(function (id) { inGroup[id] = true; }); });
    if (rv.kind === '取消' && rc.items.length && rc.items.every(function (x) { return (!x.id && x.group) || (x.guess && x.id && inGroup[x.id]); })) {
      var nums0 = YLedger.splitNumbers(rv.numbers);
      if (nums0.length) {
        return { ok: true, problems: [], roomIds: '', booking: { kind: 'cancel', numbers: nums0, rooms: rc.items.map(function (x) { return { id: null, text: x.word || '?' }; }), flags: [] } };
      }
    }
    if (rc.unsure) return { ok: false, problems: roomProblems };
    var ids = rc.items.filter(function (x) { return x.id; }).map(function (x) { return x.id; });
    if (rv.kind === '取消') {
      var nums = YLedger.splitNumbers(rv.numbers);
      if (!nums.length) return { ok: true, cancelOnly: true, problems: [] };
      // 取消は、部屋の欄が空なら予約番号だけで探す。読めない名前が書いてあれば、その予約の全部の部屋を取り消してしまわないように聞く
      if (rc.items.length && roomProblems.length) return { ok: false, problems: roomProblems };
      return {
        ok: true, problems: [], roomIds: rc.ids,
        booking: { kind: 'cancel', numbers: nums, rooms: ids.map(function (id) { return { id: id, text: id }; }), flags: [] }
      };
    }
    if (!YDates.isYmd(rv.checkin)) problems.push('チェックイン日を YYYY-MM-DD で入れてください');
    var checkout = rv.checkout;
    var nights = Number(rv.nights) || null;
    if (YDates.isYmd(rv.checkin)) {
      if (!YDates.isYmd(checkout) && nights) checkout = YDates.addDays(rv.checkin, nights);
      if (!YDates.isYmd(checkout)) problems.push('チェックアウト日か泊数を入れてください');
      else {
        nights = YDates.diffDays(rv.checkin, checkout);
        if (nights <= 0) problems.push('チェックアウト日がチェックイン日より前です');
      }
    }
    problems = problems.concat(roomProblems);
    if (problems.length) return { ok: false, problems: problems };
    var n = function (v) { return v === '' || v === null || v === undefined ? null : Number(v); };
    return {
      ok: true,
      problems: [],
      roomIds: rc.ids,
      booking: {
        kind: 'new',
        site: rv.channel || 'メール',
        guest: rv.guest || '',
        numbers: YLedger.splitNumbers(rv.numbers),
        checkin: rv.checkin,
        checkinTime: YDates.normalizeTime(rv.checkinTime) || '',
        checkout: checkout,
        nights: nights,
        rooms: ids.map(function (id) { return { id: id, text: id, adults: null, children: null }; }),
        adults: n(rv.adults),
        children: n(rv.children),
        breakfast: rv.breakfast === 'あり' || rv.breakfast === 'なし' ? rv.breakfast : '?',
        plan: rv.plan || '',
        // 金額は「12,000」「12,000円」「１２０００」も読む（前は Number で NaN になった。12/9）。
        // 数字で読めない言葉は30字まで文字のまま残す（フォームから直に入った行と同じ。売上の「料金が数字で読めない電話など」に出る。12/9 夜）
        amount: YSales.priceOf(rv.amount),
        requests: rv.requests || '',
        flags: []
      }
    };
  }

  return {
    AI_GIVE_UP_MS: AI_GIVE_UP_MS,
    LEDGER_WAIT_MS: LEDGER_WAIT_MS,
    KIND_JA: KIND_JA,
    decide: decide,
    draftOf: draftOf,
    roomCellProblems: roomCellProblems,
    bookingFromReview: bookingFromReview
  };
})();
