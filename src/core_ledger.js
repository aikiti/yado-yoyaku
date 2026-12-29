/**
 * 予約台帳への反映（GAS の機能を使わない部分）。台帳が正本。
 * - 1行＝1予約×1部屋。部屋は固定の番号（R1…）で持ち、名前は表示に使うだけ。
 * - 自動でしてよいのは「メールに書いてあることを直す」まで。書いていない部屋の行を消す・足す・移すことはしない。
 *   部屋の組が変わる変更、2件以上の予約に当たる予約番号、どの部屋か分からない取消は、人に回す（conflict）。
 *   フォーム（人が選んだもの）だけは、1部屋の付け替えと、部屋を足す変更（同じ予約番号で行を入れる）も当てる（applyByRoomDate。12/9 団体）。
 * - 変更はその行を直す（「宿研を止めた」とメモは消さない）。取消は印を付けて行は残す。
 * - 宿研の在庫止め: 電話・FAX・直接のメールの予約は「まだ」で入り、止めたら「済」。止めた予約が取り消しになったら「戻すのがまだ」。
 *   台帳のチェック欄「宿研を止めた」「宿研を戻した」と、経路・状態から毎回決める（yadoState）。
 * - ここでは「どう直すか」の操作を返すだけ。シートへの書き込みは gas_sheets.js。
 */
var YLedger = (function () {
  var FIELDS = ['key', 'numbers', 'channel', 'status', 'guest', 'checkin', 'checkinTime', 'checkout', 'nights',
    'roomId', 'roomName', 'adults', 'children', 'breakfast', 'plan', 'amount', 'requests', 'phone',
    'stockClosed', 'flags', 'memo', 'createdAt', 'updatedAt', 'source', 'eventId', 'eventSig', 'stockReopened'];
  var DIRECT_CHANNELS = ['電話', 'FAX', 'メール直接', '手入力'];

  function splitNumbers(s) {
    return String(s === null || s === undefined ? '' : s).split(/\s*\/\s*/)
      .map(function (x) { return x.trim(); }).filter(function (x) { return x; });
  }
  function joinNumbers(arr) { return arr.join(' / '); }

  function hasNumberOverlap(row, keys) {
    var mine = splitNumbers(row.numbers).map(YCheck.numberKey);
    for (var i = 0; i < mine.length; i++) if (keys.indexOf(mine[i]) >= 0) return true;
    return false;
  }

  function rowsByNumbers(rows, numbers) {
    var keys = numbers.map(YCheck.numberKey);
    if (!keys.length) return [];
    return rows.filter(function (r) { return hasNumberOverlap(r, keys); });
  }

  /** 1つの予約の行は、予約キーの「#」より前（予約の目印）が同じ */
  function bookingOf(row) { return String(row.key).split('#')[0]; }

  function unique(arr) { return arr.filter(function (x, i, a) { return a.indexOf(x) === i; }); }

  /** 文字の短い目印（予約番号のない予約の鍵に使う） */
  function shortHash(s) {
    var h = 2166136261;
    s = String(s);
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul ? Math.imul(h, 16777619) : (h * 16777619) | 0;
    }
    return ('0000000' + (h >>> 0).toString(16)).slice(-8);
  }

  function prefixOf(booking, ctx) {
    if (booking.numbers && booking.numbers.length) return YCheck.numberKey(booking.numbers[0]);
    return (ctx.prefix || 'MAIL') + '-' + shortHash(ctx.source || ctx.now || Math.random());
  }

  function uniqueKey(rows, base, extraOps) {
    var used = {};
    rows.forEach(function (r) { used[r.key] = true; });
    (extraOps || []).forEach(function (o) { if (o.row) used[o.row.key] = true; });
    if (!used[base]) return base;
    for (var i = 2; i < 100; i++) if (!used[base + '-' + i]) return base + '-' + i;
    return base + '-' + shortHash(Math.random());
  }

  /** 部屋ごとの人数。部屋ごとに書かれていなければ、1部屋なら合計、複数なら1行目に合計 */
  function roomPeople(booking, item, idx) {
    var single = booking.rooms.length <= 1;
    var a = item && item.adults !== null && item.adults !== undefined ? item.adults : (single || idx === 0 ? booking.adults : null);
    var c = item && item.children !== null && item.children !== undefined ? item.children : (single || idx === 0 ? booking.children : null);
    return { adults: a === undefined ? null : a, children: c === undefined ? null : c };
  }

  function rowFlags(booking, idx) {
    var f = (booking.flags || []).slice();
    if (booking.rooms.length > 1 && idx > 0) {
      var it = booking.rooms[idx];
      if (it.adults === null || it.adults === undefined) f.push('人数は1行目に合計');
    }
    return f.filter(function (x, i, a) { return a.indexOf(x) === i; }).join(' ');
  }

  // 予約サイトの名前がない経路（空・「メール」・電話などの書き方の揺れ）は、直接の予約として扱う。
  // 宿研を止めたかの知らせは、分からないときは知らせる側に倒す（止め忘れで予約サイトに売れてしまうのを防ぐ）
  var DIRECT_WORDS = /^(電話|tel|telephone|phone|fax|ファックス|ファクス|手入力|手書き|直接|メール|メール直接|e-?mail|mail)$/i;
  function isDirect(channel) {
    var s = YDates.nfkc(channel).replace(/[\s　]+/g, '');
    return !s || DIRECT_CHANNELS.indexOf(s) >= 0 || DIRECT_WORDS.test(s);
  }

  /**
   * 宿研の在庫止めの状態。
   * '不要'（予約サイト・公式サイトの予約。宿研を通って入る）・'まだ'（止めていない）・'済'（止めた）・
   * '戻すのがまだ'（止めた予約が取り消しになり、まだ戻していない）・'戻した'
   * まだ止めていないうちに取り消しになった予約は、戻す物がないので '不要'。
   */
  function yadoState(row) {
    if (!isDirect(row.channel)) return '不要';
    var st = YViews.normStatus(row.status);
    if (st === '確定') return row.stockClosed === true ? '済' : 'まだ';
    if (st === '取消') {
      if (row.stockClosed !== true) return '不要';
      return row.stockReopened === true ? '戻した' : '戻すのがまだ';
    }
    return '不要';
  }

  /**
   * 宿研の印が残っている予約（泊まりが終わっていないものだけ。チェックインの早い順）。
   * 返り値: {stop: 止めていない予約, reopen: 取り消しで戻していない予約}
   */
  function yadoPending(rows, today) {
    var stop = [], reopen = [];
    rows.forEach(function (r) {
      if (!YDates.isYmd(r.checkin) || !YDates.isYmd(r.checkout) || r.checkout < today) return;
      var s = yadoState(r);
      if (s === 'まだ') stop.push(r);
      else if (s === '戻すのがまだ') reopen.push(r);
    });
    var byIn = function (a, b) { return a.checkin < b.checkin ? -1 : a.checkin > b.checkin ? 1 : String(a.roomId) < String(b.roomId) ? -1 : 1; };
    return { stop: stop.sort(byIn), reopen: reopen.sort(byIn) };
  }

  /**
   * フォームで宿研を「あとで」にしたときの、知らせ先へのメールの件名と本文。
   * row は台帳に入ったあとの行、kind はフォームの種類（'new'・'change'・'cancel'）。
   * 知らせるのは、宿研が「まだ」（新規・日付や部屋の変わった変更）か「戻すのがまだ」（止めてあった予約の取消）の行だけ。
   * お客様の電話番号とお名前は入れない（部屋・日付・泊数・人数・予約元だけ）。
   */
  function yadoMail(row, kind, before) {
    var st = yadoState(row);
    if (st !== 'まだ' && st !== '戻すのがまだ') return null;
    var ch = String(row.channel || '電話');
    var p = YDates.parse(row.checkin);
    var nights = Number(row.nights) || (YDates.isYmd(row.checkout) ? YDates.diffDays(row.checkin, row.checkout) : 0);
    var md = function (ymd) { var q = YDates.parse(ymd); return q ? q.m + '/' + q.d + '(' + YDates.weekdayJa(ymd) + ')' : '日付?'; };
    var count = YViews.peopleCount(row);
    var room = row.roomName || row.roomId || '部屋?';
    var mv = kind === 'change' && st === 'まだ' ? movedOf(row, before) : null;
    var w = yadoWords(st, kind, ch, mv);
    var head = w.head, what = w.what, done = w.done + '✓を付けてください。';
    var subject = head + ' ' + room + ' ' + (p ? p.m + '/' + p.d : '日付?') + '〜' + (nights ? nights + '泊' : '') +
      (count === '人数?' || !count ? '' : ' ' + count);
    // 団体で足した部屋など、人数がほかの部屋の行に合計してある行は「分かりません」にしない（12/9）
    var people = YViews.restRow(row) ? 'ほかの部屋の行に合計'
      : row.adults === '' || row.adults === null || row.adults === undefined ? '分かりません'
        : '大人' + row.adults + (Number(row.children) > 0 ? '・子ども' + row.children : '');
    var body = [
      what,
      '',
      '部屋: ' + room
    ].concat(mv && mv.room ? ['前の部屋: ' + mv.before.room] : []).concat([
      '日付: ' + md(row.checkin) + '〜' + (YDates.isYmd(row.checkout) ? md(row.checkout) : '') + (nights ? '（' + nights + '泊）' : '')
    ]).concat(mv && mv.date ? ['前の日付: ' + stayText(mv.before.ci, mv.before.co)] : []).concat([
      '人数: ' + people,
      '予約元: ' + ch,
      '',
      done + '✓が付くまで、毎朝の紙・カレンダー・ダッシュボードでもお知らせします。',
      'このメールは1回だけお送りしています。'
    ]).join('\n');
    return { subject: subject, body: body };
  }

  /** 「4/5(月)〜4/7(水)（2泊）」（宿研の知らせの日付） */
  function stayText(ci, co) {
    var md = function (ymd) { var q = YDates.parse(ymd); return q ? q.m + '/' + q.d + '(' + YDates.weekdayJa(ymd) + ')' : '日付?'; };
    var n = YDates.isYmd(ci) && YDates.isYmd(co) ? YDates.diffDays(ci, co) : 0;
    return md(ci) + '〜' + (YDates.isYmd(co) ? md(co) : '') + (n > 0 ? '（' + n + '泊）' : '');
  }

  /**
   * 変更で変わった物（12/9 夜）。before は変更の前の行の {ci, co, room}（フォームを受けたときに控えた物。なければ null）。
   * 返り値: {date, room, before} か null（前が分からない・何も変わっていない）
   */
  function movedOf(row, before) {
    if (!before) return null;
    var date = !!before.ci && (before.ci !== row.checkin || (!!before.co && before.co !== row.checkout));
    var room = !!before.room && before.room !== (row.roomName || row.roomId);
    return date || room ? { date: date, room: room, before: before } : null;
  }

  /**
   * 宿研の知らせの見出しと文（yadoMail と yadoMailMany で同じ言葉を使う）。
   * moved: 変更で変わった物 {date, room}（前の日付と部屋が分かるとき。12/9 夜。分からなければ前と同じ文）
   */
  function yadoWords(st, kind, ch, moved) {
    if (st === '戻すのがまだ') {
      return { head: '【宿研を戻してください】' + ch + 'の予約の取消', what: ch + 'で受けた予約が取り消しになりました。宿研で止めていた在庫を戻してください。', done: '戻したら台帳の「宿研を戻した」に' };
    }
    if (kind === 'change') {
      var what = moved && moved.date && moved.room ? '日付と部屋が変わりました。前の日の前の部屋の在庫を戻して、新しい日の新しい部屋を止めてください。'
        : moved && moved.room ? '部屋が変わりました。前の部屋の在庫を戻して、新しい部屋を止めてください。'
          : moved && moved.date ? '日付が変わりました。前の日の在庫を戻して、新しい日を止めてください。'
            : '日付か部屋が変わりました。前の日の在庫を戻して、新しい日を止めてください。';
      return { head: '【宿研を直してください】' + ch + 'の予約の変更', what: ch + 'で受けた予約の' + what, done: '直したら台帳の「宿研を止めた」に' };
    }
    return { head: '【宿研を止めてください】' + ch + 'の予約', what: ch + 'で予約を受けました。宿研の在庫を止めてください。', done: '止めたら台帳の「宿研を止めた」に' };
  }

  /**
   * 1つの回答で2部屋以上の行に知らせるときの、まとめた1通（12/9 団体）。list は同じ状態（まだ・戻すのがまだ）の行。
   * 件名は「◯室」と1つ目の日付、本文に部屋を全部並べる。人数は行の合計（1行目に合計が入っている）。
   */
  function yadoMailMany(list, kind, st, before) {
    var first = list[0];
    var ch = String(first.channel || '電話');
    var mvs = kind === 'change' && st === 'まだ' ? list.map(function (r) { return movedOf(r, before && before[r.key]); }) : [];
    var mvDate = mvs.some(function (m) { return m && m.date; }), mvRoom = mvs.some(function (m) { return m && m.room; });
    var w = yadoWords(st, kind, ch, mvDate || mvRoom ? { date: mvDate, room: mvRoom } : null);
    var md = function (ymd) { var q = YDates.parse(ymd); return q ? q.m + '/' + q.d + '(' + YDates.weekdayJa(ymd) + ')' : '日付?'; };
    var nightsOf = function (r) { return Number(r.nights) || (YDates.isYmd(r.checkout) && YDates.isYmd(r.checkin) ? YDates.diffDays(r.checkin, r.checkout) : 0); };
    var stay = function (r) { var n = nightsOf(r); return md(r.checkin) + '〜' + (YDates.isYmd(r.checkout) ? md(r.checkout) : '') + (n ? '（' + n + '泊）' : ''); };
    var sorted = list.slice().sort(function (a, b) { return String(a.checkin) < String(b.checkin) ? -1 : String(a.checkin) > String(b.checkin) ? 1 : 0; });
    var head = sorted[0];
    var same = list.every(function (r) { return r.checkin === head.checkin && r.checkout === head.checkout; });
    var a = 0, c = 0, known = false;
    list.forEach(function (r) {
      if (r.adults === '' || r.adults === null || r.adults === undefined) return;
      known = true;
      a += Number(r.adults) || 0;
      c += Number(r.children) || 0;
    });
    var rooms = list.map(function (r) { return r.roomName || r.roomId || '部屋?'; });
    var p = YDates.parse(head.checkin), n = nightsOf(head);
    var subject = w.head + ' ' + rooms.length + '室 ' + (p ? p.m + '/' + p.d : '日付?') + '〜' + (n ? n + '泊' : '') +
      (same ? '' : 'ほか') + (known ? ' ' + (a + c) + '名' : '');
    var dates = same ? ['日付: ' + stay(head)] : ['日付:'].concat(list.map(function (r) { return '・' + (r.roomName || r.roomId || '部屋?') + ' ' + stay(r); }));
    // 前の部屋と前の日付（変更で変わった行だけ。12/9 夜。団体の日程の変更で、戻す日が分かるように）
    var olds = [];
    if (mvRoom) {
      olds.push('前の部屋: ' + list.map(function (r, i) { return mvs[i] && mvs[i].room ? mvs[i].before.room + '→' + (r.roomName || r.roomId) : ''; })
        .filter(function (x) { return x; }).join('・'));
    }
    if (mvDate) {
      var moved = list.map(function (r, i) { return { r: r, m: mvs[i] }; }).filter(function (x) { return x.m && x.m.date; });
      var one = moved.every(function (x) { return x.m.before.ci === moved[0].m.before.ci && x.m.before.co === moved[0].m.before.co; });
      if (one) olds.push('前の日付: ' + stayText(moved[0].m.before.ci, moved[0].m.before.co) + (moved.length < list.length ? '（' + moved.map(function (x) { return x.r.roomName || x.r.roomId; }).join('・') + '）' : ''));
      else olds = olds.concat(['前の日付:']).concat(moved.map(function (x) { return '・' + (x.r.roomName || x.r.roomId || '部屋?') + ' ' + stayText(x.m.before.ci, x.m.before.co); }));
    }
    var body = [
      w.what,
      '',
      '部屋: ' + rooms.join('・') + '（' + rooms.length + '室）'
    ].concat(dates).concat(olds).concat([
      '人数: ' + (known ? '大人' + a + (c > 0 ? '・子ども' + c : '') + '（' + rooms.length + '室の合計）' : '分かりません'),
      '予約元: ' + ch,
      '',
      w.done + '、部屋ごとに✓を付けてください。✓が付くまで、毎朝の紙・カレンダー・ダッシュボードでもお知らせします。',
      'このメールは1回だけお送りしています。'
    ]).join('\n');
    return { subject: subject, body: body };
  }

  /**
   * 1つの回答で知らせる行の、メールの並び（12/9）。状態（止める・戻す）ごとに1通。1行だけなら yadoMail と同じ文。
   * 知らせのいらない行（宿研が「済」など）は入れない。
   */
  function yadoMails(rows, kind, before) {
    var by = {}, order = [];
    (rows || []).forEach(function (r) {
      var st = yadoState(r);
      if (st !== 'まだ' && st !== '戻すのがまだ') return;
      if (!by[st]) { by[st] = []; order.push(st); }
      by[st].push(r);
    });
    var b4 = before || {};
    return order.map(function (st) { return by[st].length === 1 ? yadoMail(by[st][0], kind, b4[by[st][0].key]) : yadoMailMany(by[st], kind, st, b4); });
  }

  function newRow(booking, item, idx, ctx, key) {
    var p = roomPeople(booking, item, idx);
    var channel = ctx.channel || booking.site || 'メール';
    return {
      key: key,
      numbers: joinNumbers(booking.numbers || []),
      channel: channel,
      status: '確定',
      guest: booking.guest || '',
      checkin: booking.checkin || '',
      checkinTime: booking.checkinTime || '',
      checkout: booking.checkout || '',
      nights: booking.nights === null || booking.nights === undefined ? '' : booking.nights,
      roomId: item.id,
      roomName: ctx.roomName ? ctx.roomName(item.id) : item.id,
      adults: p.adults === null ? '' : p.adults,
      children: p.children === null ? '' : p.children,
      breakfast: booking.breakfast || '?',
      plan: booking.plan || '',
      amount: idx === 0 && booking.amount !== null && booking.amount !== undefined ? booking.amount : '',
      requests: booking.requests || '',
      phone: booking.phone || '',
      stockClosed: isDirect(channel) ? booking.yado === 'はい' : '',
      stockReopened: '',
      flags: rowFlags(booking, idx),
      memo: booking.memo || '',
      createdAt: ctx.now,
      updatedAt: ctx.now,
      source: ctx.source || '',
      eventId: '',
      eventSig: ''
    };
  }

  function normName(s) { return YDates.nfkc(s).replace(/[\s　]+/g, '').toLowerCase(); }

  /** 同じ内容の通知か（部屋・日付・氏名が同じ） */
  function sameContent(active, booking) {
    var ids = booking.rooms.map(function (r) { return r.id; }).sort().join(',');
    var mine = active.map(function (r) { return r.roomId; }).sort().join(',');
    if (ids !== mine) return false;
    for (var i = 0; i < active.length; i++) {
      var r = active[i];
      if (r.checkin !== booking.checkin || r.checkout !== booking.checkout) return false;
      if (r.guest && booking.guest && normName(r.guest) !== normName(booking.guest)) return false;
    }
    return true;
  }

  /**
   * 予約番号のない予約で、同じ泊まり（部屋・日付・氏名）の行。
   * 氏名は両方にあって一致したときだけ同じとみなす（片方が空なら別の予約として入れ、重なりとして知らせる）。
   */
  function sameStay(r, booking) {
    if (r.status !== '確定') return false;
    if (!booking.rooms.some(function (it) { return it.id === r.roomId; })) return false;
    if (r.checkin !== booking.checkin || r.checkout !== booking.checkout) return false;
    return !!(r.guest && booking.guest && normName(r.guest) === normName(booking.guest));
  }

  var LABELS = {
    guest: '氏名', checkin: 'チェックイン', checkinTime: '時刻', checkout: 'チェックアウト', nights: '泊数',
    roomId: '部屋', adults: '大人', children: '子ども', breakfast: '朝食', plan: 'プラン', amount: '金額',
    requests: '要望', numbers: '予約番号', flags: '印', status: '状態', phone: '電話'
  };

  /**
   * 変更の通知から、その行で変わる項目だけを集める（書かれていない項目は元のまま）。
   * single: その予約が1行だけか（部屋の書かれていない変更で、合計の人数を全部の行に入れないため）
   */
  function changedFields(row, booking, item, idx, ctx, single) {
    var set = {};
    function put(f, v) {
      if (v === null || v === undefined || v === '') return;
      if (String(row[f]) !== String(v)) set[f] = v;
    }
    put('guest', booking.guest);
    put('checkin', booking.checkin);
    if (booking.checkinTime && !(booking.timeDefaulted && row.checkinTime)) put('checkinTime', booking.checkinTime);
    put('checkout', booking.checkout);
    put('nights', booking.nights);
    if (item) {
      var p = roomPeople(booking, item, idx);
      put('adults', p.adults);
      put('children', p.children);
      if (item.id && item.id !== row.roomId) {
        set.roomId = item.id;
        set.roomName = ctx.roomName ? ctx.roomName(item.id) : item.id;
      }
    } else if (single) {
      put('adults', booking.adults);
      put('children', booking.children);
    }
    if (booking.breakfast && booking.breakfast !== '?') put('breakfast', booking.breakfast);
    put('plan', booking.plan);
    if (idx === 0) put('amount', booking.amount);
    put('requests', booking.requests);
    put('phone', booking.phone);
    var nums = splitNumbers(row.numbers);
    (booking.numbers || []).forEach(function (n) {
      if (nums.map(YCheck.numberKey).indexOf(YCheck.numberKey(n)) < 0) nums.push(n);
    });
    put('numbers', joinNumbers(nums));
    // 印は、この変更で送られた項目の分だけ作り直す。送られていない項目の印（「氏名?」など）と、ほかの言葉は元のまま（12/9）
    var given = function (v) { return v !== null && v !== undefined && v !== ''; };
    var tie = { '氏名?': 'guest', '人数?': 'adults', '定員?': 'adults', '人数は1行目に合計': 'adults' };
    var sent = { guest: given(booking.guest), adults: given(item ? roomPeople(booking, item, idx).adults : single ? booking.adults : null) };
    var words = function (s) { return String(s === null || s === undefined ? '' : s).split(/\s+/).filter(function (x) { return x; }); };
    var have = words(row.flags);
    // 外すのは送られた項目に結びついた印だけ。人が書いた言葉は重なった語（「済」が2つなど）もそのまま残す（12/9 見直し）
    var keep = have.filter(function (x) { return !(tie[x] && sent[tie[x]]); });
    // 新しい印は、まだない物だけを足す
    var add = words(rowFlags(booking, idx)).filter(function (x) { return (!tie[x] || sent[tie[x]]) && keep.indexOf(x) < 0; });
    var f = keep.concat(add).join(' ');
    if (f !== have.join(' ')) set.flags = f;
    // 宿研: フォームで「はい」なら止めた。電話などの予約の日付や部屋が変わったら、止め直すまで「まだ」に戻す
    if (isDirect(row.channel)) {
      if (booking.yado === 'はい') {
        if (row.stockClosed !== true) set.stockClosed = true;
      } else if (row.stockClosed === true && (set.checkin || set.checkout || set.roomId)) {
        set.stockClosed = false;
      }
    }
    return set;
  }

  function describe(row, set) {
    return Object.keys(set).filter(function (f) { return LABELS[f]; }).map(function (f) {
      // 部屋は番号（R5）ではなく名前で書く
      if (f === 'roomId') return LABELS[f] + ' ' + (row.roomName || row.roomId || '（空）') + '→' + (set.roomName || set.roomId);
      return LABELS[f] + ' ' + (row[f] === '' || row[f] === null || row[f] === undefined ? '（空）' : row[f]) + '→' + set[f];
    }).join('、');
  }

  function hist(ctx, key, action, detail) {
    return { time: ctx.now, key: key, action: action, detail: detail, source: ctx.source || '' };
  }

  function result(kind, message, ops, history) {
    return { result: kind, ops: ops || [], history: history || [], message: message };
  }

  function insertAll(rows, booking, ctx) {
    var ops = [], history = [];
    var prefix = prefixOf(booking, ctx);
    booking.rooms.forEach(function (item, idx) {
      var key = uniqueKey(rows, prefix + '#' + item.id, ops);
      var row = newRow(booking, item, idx, ctx, key);
      ops.push({ op: 'insert', row: row });
      history.push(hist(ctx, key, '追加', [row.guest, row.checkin + '〜' + row.checkout, row.roomName].join(' ')));
    });
    return result('insert', '追加 ' + ops.length + '行', ops, history);
  }

  /**
   * 部屋が減った変更で、残る行と取り消す行（当てはまらなければ null）。
   * 通知の「変更前」の部屋の数がその予約の取り消されていない行の数と同じ・「変更後」の数が読めた部屋の数と同じ・
   * 読めた部屋がどれもその予約の別々の行に当たる、のすべてのときだけ（読み落とし・読み違いで別の部屋を取り消さないように）
   */
  function fewerRooms(active, booking) {
    var before = booking.mailRoomCountBefore, after = booking.mailRoomCount;
    if (!before || !after || after >= before || active.length !== before || booking.rooms.length !== after) return null;
    var used = {}, kept = [];
    for (var i = 0; i < booking.rooms.length; i++) {
      var id = booking.rooms[i].id;
      var r = id ? active.filter(function (x) { return x.roomId === id && !used[x.key]; })[0] : null;
      if (!r) return null;
      used[r.key] = true;
      kept.push(r);
    }
    var dropped = active.filter(function (x) { return !used[x.key]; });
    return dropped.length === before - after ? { kept: kept, dropped: dropped } : null;
  }

  /** 変更を当てる。部屋の組は同じか、部屋の書かれていない変更だけが来る */
  function changeRows(active, booking, ctx) {
    var ops = [], history = [];
    var single = active.length === 1;
    if (!booking.rooms.length) {
      active.forEach(function (r, i) {
        var set = changedFields(r, booking, null, i, ctx, single);
        if (Object.keys(set).length) {
          ops.push({ op: 'update', key: r.key, set: set });
          history.push(hist(ctx, r.key, '変更', describe(r, set)));
        }
      });
    } else if (single && booking.rooms.length === 1) {
      var s1 = changedFields(active[0], booking, booking.rooms[0], 0, ctx, true);
      if (Object.keys(s1).length) {
        ops.push({ op: 'update', key: active[0].key, set: s1 });
        history.push(hist(ctx, active[0].key, '変更', describe(active[0], s1)));
      }
    } else {
      booking.rooms.forEach(function (item, idx) {
        var r = active.filter(function (x) { return x.roomId === item.id; })[0];
        if (!r) return;
        var set = changedFields(r, booking, item, idx, ctx, false);
        if (Object.keys(set).length) {
          ops.push({ op: 'update', key: r.key, set: set });
          history.push(hist(ctx, r.key, '変更', describe(r, set)));
        }
      });
    }
    if (!ops.length) return result('duplicate', '変更の通知だが、台帳と同じ内容');
    return result('update', '変更 ' + ops.length + '件', ops, history);
  }

  function cancelRows(targets, ctx, booking) {
    var ops = [], history = [];
    targets.forEach(function (r) {
      var op = { op: 'cancel', key: r.key };
      // 宿研を止めていた電話などの予約は、戻すまで知らせる（フォームで「はい」なら戻した）
      if (isDirect(r.channel) && r.stockClosed === true) op.set = { stockReopened: !!(booking && booking.yado === 'はい') };
      ops.push(op);
      history.push(hist(ctx, r.key, '取消', [r.guest, r.checkin + '〜' + r.checkout, r.roomName].join(' ')));
    });
    return result('cancel', '取消 ' + ops.length + '行', ops, history);
  }

  /**
   * 2部屋以上の予約で、人数か料金を入れた部屋（1つ目の部屋）だけを取り消し、ほかの部屋が残るとき、人数と料金を残る部屋の1つ目に移す（12/9 団体）。
   * 移さないと、残る部屋の人数が分からなくなり、売上からも消える（売上は取り消していない行の額を足すため）。
   * 残る部屋のどれかに人数（料金）が入っていれば、それは移さない（部屋ごとに人数や料金を入れた予約）。
   * 宿研の知らせは取り消した行だけ（yadoOps）。人数を移した行は知らせに入れない
   */
  function moveTotals(rows, gone, res, ctx) {
    if (res.result !== 'cancel' || !gone.length) return res;
    var keys = gone.map(function (r) { return r.key; });
    var f = gone[0];
    var left = rows.filter(function (r) { return r.status === '確定' && bookingOf(r) === bookingOf(f) && r.checkin === f.checkin && keys.indexOf(r.key) < 0; });
    if (!left.length) return res;
    var given = function (v) { return v !== null && v !== undefined && String(v).trim() !== ''; };
    var fromA = gone.filter(function (r) { return given(r.adults); })[0];
    var fromAmt = gone.filter(function (r) { return given(r.amount); })[0];
    var moveA = !!fromA && !left.some(function (r) { return given(r.adults); });
    var moveAmt = !!fromAmt && !left.some(function (r) { return given(r.amount); });
    if (!moveA && !moveAmt) return res;
    var to = left[0], set = {}, notes = [];
    if (moveA) {
      set.adults = fromA.adults;
      set.children = given(fromA.children) ? fromA.children : '';
      var fl = String(to.flags || '').split(/\s+/).filter(function (x) { return x && x !== '人数は1行目に合計'; }).join(' ');
      if (fl !== String(to.flags || '')) set.flags = fl;
      notes.push('人数');
    }
    if (moveAmt) { set.amount = fromAmt.amount; notes.push('金額'); }
    // 取り消した行からは消す（移した先と重複しないように。宿研の知らせに「14名」と出て、全員の取消に見えないように）
    var ops = res.ops.map(function (o) {
      var c = { op: o.op, key: o.key, set: {} };
      Object.keys(o.set || {}).forEach(function (k) { c.set[k] = o.set[k]; });
      if (moveA && o.key === fromA.key) {
        c.set.adults = '';
        c.set.children = '';
        var fl2 = String(fromA.flags || '').split(/\s+/).filter(function (x) { return x; });
        if (fl2.indexOf('人数は1行目に合計') < 0) c.set.flags = fl2.concat(['人数は1行目に合計']).join(' ');
      }
      if (moveAmt && o.key === fromAmt.key) c.set.amount = '';
      if (!Object.keys(c.set).length) delete c.set;
      return c;
    });
    var out = result('cancel', res.message + '・' + notes.join('と') + 'を' + (to.roomName || to.roomId) + 'の行に移した',
      ops.concat([{ op: 'update', key: to.key, set: set }]),
      res.history.concat([hist(ctx, to.key, '変更', '取り消した部屋（' + gone.map(function (r) { return r.roomName || r.roomId; }).join('・') + '）の' + notes.join('と') + 'をこの行に移した')]));
    out.yadoOps = ops;
    return out;
  }

  function roomSet(list, field) {
    return list.map(function (x) { return x[field]; }).sort().join(',');
  }

  /**
   * 組の部屋（しおⅠ・しおⅡ）で、ⅠかⅡかが書かれていない部屋を、台帳を見て決める。booking.rooms の id を書き換える。
   * 1) 台帳にこの予約の行（同じ予約番号。番号がなければ同じ日・同じ名前）があれば、その行の部屋に当てる（2通目・変更・取消）
   * 2) 新規と変更は、泊まる夜に空いている方（番号の小さい順。しおⅠ → しおⅡ）に入れる
   * 3) 両方とも埋まっていれば、組のはじめの部屋に入れる（重なりとして知らせる。ほかの部屋の重なりと同じ）
   * 取消で台帳に行がなければ決めない（下の apply が予約番号で探す）。どちらに泊めるかは宿が決め、台帳の部屋を直せばカレンダーも直る。
   * 返り値: {placed: [{id, how: 'ledger'|'free'|'full'}]}
   */
  function placeGroups(rows, booking) {
    var items = (booking.rooms || []).filter(function (it) { return !it.id && it.group && it.group.length; });
    if (!items.length) return { placed: [] };
    var mine = booking.numbers && booking.numbers.length ? rowsByNumbers(rows, booking.numbers).filter(function (r) { return r.status === '確定'; }) : [];
    if (!mine.length && !(booking.numbers && booking.numbers.length) && booking.guest) {
      mine = rows.filter(function (r) {
        return r.status === '確定' && r.checkin === booking.checkin && r.checkout === booking.checkout && r.guest &&
          normName(r.guest) === normName(booking.guest) && items[0].group.indexOf(r.roomId) >= 0;
      });
    }
    var mineKeys = mine.map(function (r) { return r.key; });
    var taken = {};
    booking.rooms.forEach(function (it) { if (it.id) taken[it.id] = true; });
    var ci = booking.checkin, co = booking.checkout;
    function busy(id) {
      if (!YDates.isYmd(ci) || !YDates.isYmd(co)) return false;
      return rows.some(function (r) {
        return r.status === '確定' && r.roomId === id && mineKeys.indexOf(r.key) < 0 && YDates.isYmd(r.checkin) && YDates.isYmd(r.checkout) && r.checkin < co && ci < r.checkout;
      });
    }
    var placed = [];
    items.forEach(function (it) {
      var own = mine.filter(function (r) { return it.group.indexOf(r.roomId) >= 0 && !taken[r.roomId]; })[0];
      if (own) {
        it.id = own.roomId;
      } else if (booking.kind === 'cancel') {
        return;
      } else {
        var free = it.group.filter(function (id) { return !taken[id] && !busy(id); })[0];
        it.id = free || it.group.filter(function (id) { return !taken[id]; })[0] || it.group[0];
        it.placed = free ? 'free' : 'full';
      }
      taken[it.id] = true;
      placed.push({ id: it.id, how: own ? 'ledger' : it.placed });
    });
    return { placed: placed };
  }

  /**
   * 検算を通った予約1件を台帳に当てる。
   * ctx: {now, source, roomName(id), channel（電話などのとき）, prefix}
   * 返り値: {result: 'insert'|'update'|'cancel'|'duplicate'|'notfound'|'conflict', ops, history, message}
   */
  function apply(rows, booking, ctx) {
    var existing = booking.numbers && booking.numbers.length ? rowsByNumbers(rows, booking.numbers) : [];
    var groups = unique(existing.map(bookingOf));
    if (groups.length > 1) {
      return result('conflict', '予約番号が2件以上の予約に当たる（' + groups.join('・') + '）。どの予約のことか人が確かめる');
    }
    var active = existing.filter(function (r) { return r.status === '確定'; });

    if (booking.kind === 'new' || booking.kind === 'inquiry') {
      if (!booking.numbers || !booking.numbers.length) {
        var same = rows.filter(function (r) {
          return r.status === '確定' && ((ctx.source && r.source === ctx.source) || sameStay(r, booking));
        });
        if (same.length) return result('duplicate', '予約番号のない予約で、同じ内容の行がすでにある');
        return insertAll(rows, booking, ctx);
      }
      if (!existing.length) return insertAll(rows, booking, ctx);
      if (active.length && sameContent(active, booking)) return result('duplicate', '同じ内容の通知（2通目）');
      if (!active.length) return result('conflict', '同じ予約番号の予約が取り消し済みになっている');
      return result('conflict', '同じ予約番号の予約がすでにあり、内容が違う（再送か変更の可能性）');
    }

    if (booking.kind === 'change') {
      if (!active.length) return result('notfound', '変更の元の予約が台帳にない');
      if (booking.rooms.length) {
        if (booking.rooms.some(function (r) { return !r.id; })) return result('conflict', '変更の通知の部屋が読めない');
        var mine = roomSet(active, 'roomId'), theirs = roomSet(booking.rooms, 'id');
        if (mine !== theirs) {
          // 部屋が減った変更（Booking.com の「客室数 :2(変更前:3)」。見本 12/13。前は人に回していた）:
          // 残る部屋がどれも台帳のその予約の部屋で、部屋の数が「変更前」と台帳・「変更後」と読めた部屋で合うときは、通知にない部屋の行を取り消し、残る部屋に変更を当てる
          var fewer = fewerRooms(active, booking);
          if (fewer) {
            var c = cancelRows(fewer.dropped, ctx, booking), u = changeRows(fewer.kept, booking, ctx);
            var upd = u.result === 'update';
            var dn = fewer.dropped.map(function (x) { return ctx.roomName ? ctx.roomName(x.roomId) : x.roomId; }).join('・');
            return result('update', '部屋が減った変更（' + booking.mailRoomCountBefore + '部屋→' + booking.mailRoomCount + '部屋）: 取消 ' + dn + (upd ? '・' + u.message : ''),
              c.ops.concat(upd ? u.ops : []), c.history.concat(upd ? u.history : []));
          }
          var oneToOne = active.length === 1 && booking.rooms.length === 1;
          // 【要確認】で人が確かめて✓を付けたときは、1部屋から1部屋への付け替えを認める（仮想試験運用 11/28）
          if (oneToOne && ctx.allowRoomMove) return changeRows(active, booking, ctx);
          var nm = function (list, f) { return list.map(function (x) { return ctx.roomName ? ctx.roomName(x[f]) : x[f]; }).join('・'); };
          return result('conflict', '部屋が増える・減る・替わる変更は、人が確かめる（台帳: ' + nm(active, 'roomId') + ' → 通知: ' + nm(booking.rooms, 'id') + '）。' +
            (oneToOne ? '部屋を確かめて「' + YReview.W.register + '」に✓を付けると、予約をその部屋に移します'
              : '2部屋以上の予約なので、台帳の部屋を手で直してから、「' + YReview.W.dismiss + '」に✓を付けてください'));
        }
      }
      return changeRows(active, booking, ctx);
    }

    if (booking.kind === 'cancel') {
      if (!active.length) {
        if (existing.length) return result('duplicate', 'すでに取り消し済み');
        return result('notfound', YReview.CANCEL_NO_ORIGINAL);
      }
      var named = booking.rooms.filter(function (r) { return r.id; });
      var unknown = booking.rooms.filter(function (r) { return !r.id; });
      // 番号のない組の部屋（しお）の2室の予約を取り消す通知は、部屋の欄が1つしかない（じゃらん。見本 12/6）。
      // 通知に書かれた部屋の数と、その予約の取り消されていない行の数が同じなら、全部の行を取り消す（前は1部屋だけ取り消して、もう1部屋が確定のまま残った）。
      // 書かれた部屋がその予約の部屋でないとき・読めないときは、下の決まりのまま
      if (booking.mailRoomCount >= 2 && active.length === booking.mailRoomCount && !unknown.length &&
          named.every(function (x) { return active.some(function (r) { return r.roomId === x.id; }); })) {
        return cancelRows(active, ctx, booking);
      }
      if (named.length) {
        var targets = active.filter(function (r) { return named.some(function (x) { return x.id === r.roomId; }); });
        if (targets.length !== unique(named.map(function (x) { return x.id; })).length || unknown.length) {
          return result('conflict', '取消の通知の部屋が、その予約の部屋と合わない');
        }
        return cancelRows(targets, ctx, booking);
      }
      if (unknown.length && active.length > 1) return result('conflict', '取消の通知の部屋が読めず、その予約は2部屋以上ある');
      return cancelRows(active, ctx, booking);
    }
    return result('conflict', '種類が分からない');
  }

  /** 部屋とチェックイン日で、取り消されていない予約を探す（電話の変更・取消用） */
  function findByRoomDate(rows, roomId, checkin) {
    return rows.filter(function (r) { return r.status === '確定' && r.roomId === roomId && r.checkin === checkin; });
  }

  /**
   * 電話・フォームの変更・取消。部屋とチェックイン日で元を探す。
   * 人がはっきり選んだものなので、部屋の付け替えも認める。泊数が空なら元の泊数を使う。
   * origRoomId は「元の部屋」（「（同じ）」なら空）。空なら、フォームで選んだ部屋（booking.rooms）で探す。
   * 2部屋以上の予約（12/9 旅行会社の団体）:
   * - 取消は、選んだ部屋の行を取り消す（全部の部屋を選べば予約ごと、1部屋だけ選べばその部屋だけ）。
   *   選んだ部屋に別々の予約が混ざっていたら、何もせず人に回す（ほかのお客様の予約を取り消さないように）。
   * - 変更は、その予約の部屋を全部選んだとき（日付・人数などを全部の部屋で直す）と、部屋を足したとき（足した部屋の行を同じ予約番号で入れる）に当てる。
   *   「元の部屋」でその部屋を選び「部屋」を1つにしたときは、その部屋の行だけを直す（1部屋だけ延びる・替わる。前と同じ）。
   *   それ以外の部屋が減る・替わる変更（「元の部屋」が「（同じ）」のまま1部屋だけ選んだときも）は人に回す（日付だけ直したつもりで、ほかの部屋を落とさないように）。
   */
  function applyByRoomDate(rows, booking, origRoomId, origCheckin, ctx) {
    var name = function (id) { return ctx.roomName ? ctx.roomName(id) : id; };
    var where = function (ids) { return ids.map(name).join('・') + ' ' + origCheckin; };
    var picked = unique((booking.rooms || []).map(function (r) { return r.id; }).filter(function (x) { return x; }));
    var cancel = booking.kind === 'cancel';
    // 取消で2部屋以上を選んだときは、選んだ部屋を全部取り消す（元の部屋は、選んだ部屋の1つでなければ人に回す）
    if (cancel && picked.length > 1 && origRoomId && picked.indexOf(origRoomId) < 0) {
      return result('conflict', '取り消す部屋（' + picked.map(name).join('・') + '）に、元の部屋（' + name(origRoomId) + '）が入っていない');
    }
    var lookIds = cancel ? (picked.length > 1 ? picked : [origRoomId || picked[0]]) : (origRoomId ? [origRoomId] : picked);
    lookIds = lookIds.filter(function (x) { return x; });
    if (!lookIds.length) return result('notfound', '元の予約の部屋が分からない');
    var hits = [], missing = [];
    for (var i = 0; i < lookIds.length; i++) {
      var fd = findByRoomDate(rows, lookIds[i], origCheckin);
      if (fd.length > 1) return result('conflict', '元の予約が2件以上ある（' + where([lookIds[i]]) + '）');
      if (fd.length) hits.push(fd[0]); else missing.push(lookIds[i]);
    }
    if (!hits.length) return result('notfound', '元の予約（' + where(lookIds) + '）が台帳にない');
    if (unique(hits.map(bookingOf)).length > 1) {
      return result('conflict', '選んだ部屋に、別々の予約が入っている（' + where(hits.map(function (r) { return r.roomId; })) + '）。' +
        (cancel ? '取り消す予約の部屋だけにチェックして' : '「元の部屋」を選んで') + '送り直してください');
    }
    if (cancel) {
      if (missing.length) return result('notfound', '取り消す部屋のうち、' + where(missing) + ' の予約が台帳にない（ほかの部屋も取り消していません）');
      return moveTotals(rows, hits, cancelRows(hits, ctx, booking), ctx);
    }
    var f = hits[0];
    // その予約の、同じ日の部屋（取り消されていない行）。2部屋以上なら、選んだ部屋の組と比べる
    var group = rows.filter(function (r) { return r.status === '確定' && bookingOf(r) === bookingOf(f) && r.checkin === f.checkin; });
    var have = group.map(function (r) { return r.roomId; });
    if (!picked.length) picked = have.slice();  // 部屋の書かれていない変更は、予約の部屋のまま（全部の部屋を直す）
    var added = picked.filter(function (id) { return have.indexOf(id) < 0; });
    var keepsAll = have.every(function (id) { return picked.indexOf(id) >= 0; });
    // 1部屋だけを直す: 1部屋の予約か、2部屋以上の予約で「元の部屋」を選び「部屋」を1つにしたとき（その行だけ。部屋の付け替えも認める。前と同じ）。
    // 2部屋以上の予約で「元の部屋」が「（同じ）」のまま1部屋だけ選んだときは、全部の部屋を動かすつもりで選び忘れたかもしれないので人に回す（下）
    var single = picked.length <= 1 && (group.length === 1 || !!origRoomId);
    if (single && group.length > 1 && picked[0] !== origRoomId && have.indexOf(picked[0]) >= 0) {
      return result('conflict', '2部屋以上の予約（' + where(have) + '）で、' + name(origRoomId) + 'を同じ予約の' + name(picked[0]) + 'に替える変更は、人が確かめる。' +
        '台帳の部屋を手で直してから「' + YReview.W.dismiss + '」に✓を付けてください');
    }
    if (!single && group.length > 1 && !keepsAll) {
      return result('conflict', '2部屋以上の予約（' + where(have) + '）の変更で、選んだ部屋（' + picked.map(name).join('・') + '）が予約の部屋と合わない。' +
        '全部の部屋を直すときは「部屋」で全部の部屋を選び、1部屋だけ直すときは「元の部屋」でその部屋を選んで、送り直してください。1部屋だけ取り消すときは「取消」でその部屋だけを選んでください');
    }
    if (!single && group.length === 1 && !keepsAll) {
      return result('conflict', '1部屋の予約（' + where(have) + '）を、別の2部屋以上（' + picked.map(name).join('・') + '）に替える変更は、人が確かめる。' +
        '台帳の部屋を手で直してから「' + YReview.W.dismiss + '」に✓を付けてください');
    }
    // 部屋ごとに泊数が違う予約で「泊数」が空なら、どの泊数にそろえるか分からないので人に回す（ほかの部屋の泊数を変えないように）
    if (!single && group.length > 1 && !booking.nights && unique(group.map(function (r) { return r.checkout; })).length > 1) {
      return result('conflict', '2部屋以上の予約（' + where(have) + '）で、部屋ごとに泊数が違う。「泊数」を選んで送り直すか、台帳を手で直してから「' + YReview.W.dismiss + '」に✓を付けてください');
    }
    var b = {};
    Object.keys(booking).forEach(function (k) { b[k] = booking[k]; });
    if (b.checkin && !b.nights) {
      // 台帳の「泊数」の欄は古いことがあるので、チェックインとチェックアウトの差を先に使う
      b.nights = YDates.diffDays(f.checkin, f.checkout) || Number(f.nights) || null;
      b.checkout = b.nights ? YDates.addDays(b.checkin, b.nights) : null;
    }
    if (!b.checkin) {
      b.checkin = f.checkin;
      if (b.nights) b.checkout = YDates.addDays(f.checkin, b.nights);
    }
    if (!YDates.isYmd(b.checkin) || !YDates.isYmd(b.checkout) || b.checkout <= b.checkin) {
      return result('conflict', '変更後の日付が読めない（チェックイン ' + b.checkin + '・チェックアウト ' + b.checkout + '）');
    }
    if (single) {
      // その行だけを直す（前と同じ。部屋の付け替えも認める）
      if (!b.rooms.length) b.rooms = [{ id: f.roomId, text: f.roomId, adults: null, children: null }];
      return changeRows([f], b, ctx);
    }
    // 2部屋以上: 予約の部屋は全部直し、足した部屋は同じ予約番号で入れる（12/9）
    var item = function (id) { return { id: id, text: id, adults: null, children: null }; };
    b.rooms = picked.filter(function (id) { return have.indexOf(id) >= 0; }).map(item);
    var sum = function (f2) {
      var known = false, n = 0;
      group.forEach(function (r) { if (r[f2] !== '' && r[f2] !== null && r[f2] !== undefined) { known = true; n += Number(r[f2]) || 0; } });
      return known ? n : null;
    };
    var given = function (v) { return v !== null && v !== undefined && v !== ''; };
    var spread = false, clearA = given(b.adults), clearC = given(b.children);
    if (group.length > 1 && (given(b.adults) || given(b.children))) {
      // 人数は合計で届く。今の行の合計と同じなら直さない（部屋ごとに手で直した人数を崩さない）。
      // 違えば1行目に合計を入れ、ほかの行の人数を空にする（合計が重ねて数えられないように）
      var sameA = !given(b.adults) || sum('adults') === Number(b.adults);
      var sameC = !given(b.children) || (sum('children') || 0) === Number(b.children);
      if (sameA && sameC) { b.adults = null; b.children = null; } else spread = true;
    }
    // 料金も1行目だけに入れる（売上は行の額を足すので、ほかの行に前の額が残ると重複する）
    var clearAmt = group.length > 1 && given(b.amount);
    var ch = changeRows(group, b, ctx);
    var ops = ch.ops.slice(), history = ch.history.slice();
    var lead = b.rooms.length ? b.rooms[0].id : '';
    if (spread || clearAmt) {
      group.forEach(function (r) {
        if (r.roomId === lead) return;
        var op = ops.filter(function (o) { return o.op === 'update' && o.key === r.key; })[0];
        var extra = {}, notes = [];
        if (spread) {
          if (clearA && given(r.adults)) extra.adults = '';
          if (clearC && given(r.children)) extra.children = '';
          var base = op && Object.prototype.hasOwnProperty.call(op.set, 'flags') ? op.set.flags : r.flags;
          var fl = String(base === null || base === undefined ? '' : base).split(/\s+/).filter(function (x) { return x; });
          if (fl.indexOf('人数は1行目に合計') < 0) extra.flags = fl.concat(['人数は1行目に合計']).join(' ');
          if (extra.adults !== undefined || extra.children !== undefined) notes.push('人数を1行目の合計にまとめた');
        }
        if (clearAmt && given(r.amount)) { extra.amount = ''; notes.push('金額を1行目にまとめた（' + r.amount + '→空）'); }
        if (!Object.keys(extra).length) return;
        if (op) Object.keys(extra).forEach(function (k) { op.set[k] = extra[k]; });
        else ops.push({ op: 'update', key: r.key, set: extra });
        history.push(hist(ctx, r.key, '変更', notes.join('、') || '印「人数は1行目に合計」を付けた'));
      });
    }
    if (added.length) {
      // 足した部屋の行。人数と料金は今の行に入っているので空にし、「人数は1行目に合計」の印を付ける
      var tmpl = {
        guest: b.guest || f.guest, checkin: b.checkin, checkinTime: b.checkinTime || f.checkinTime, checkout: b.checkout,
        nights: b.nights || YDates.diffDays(b.checkin, b.checkout),
        numbers: splitNumbers(f.numbers), site: f.channel || b.site,
        breakfast: b.breakfast && b.breakfast !== '?' ? b.breakfast : (f.breakfast || '?'), plan: b.plan || f.plan,
        requests: b.requests || f.requests, phone: b.phone || f.phone, yado: b.yado,
        adults: null, children: null, amount: null, flags: (b.guest || f.guest) ? [] : ['氏名?'],
        rooms: picked.map(item)
      };
      added.forEach(function (id, k) {
        var key = uniqueKey(rows, bookingOf(f) + '#' + id, ops);
        var row = newRow(tmpl, item(id), 1 + k, { now: ctx.now, source: ctx.source, roomName: ctx.roomName, channel: tmpl.site }, key);
        ops.push({ op: 'insert', row: row });
        history.push(hist(ctx, key, '追加', [row.guest, row.checkin + '〜' + row.checkout, row.roomName, '（変更で部屋を足した）'].join(' ')));
      });
    }
    if (!ops.length) return result('duplicate', '変更の通知だが、台帳と同じ内容');
    var nu = ops.filter(function (o) { return o.op === 'update'; }).length, ni = ops.length - nu;
    return result('update', (nu ? '変更 ' + nu + '件' : '') + (nu && ni ? '・' : '') + (ni ? '追加 ' + ni + '行' : ''), ops, history);
  }

  /** 操作を、手元の行の配列に当てる（テストと、1回の実行の中で続けて読むとき用） */
  function applyOps(rows, ops, now) {
    var out = rows.map(function (r) {
      var c = {};
      Object.keys(r).forEach(function (k) { c[k] = r[k]; });
      return c;
    });
    ops.forEach(function (o) {
      if (o.op === 'insert') {
        out.push(o.row);
        return;
      }
      for (var i = 0; i < out.length; i++) {
        if (out[i].key !== o.key) continue;
        if (o.op === 'update') {
          Object.keys(o.set).forEach(function (k) { out[i][k] = o.set[k]; });
          out[i].updatedAt = now;
        } else if (o.op === 'cancel') {
          out[i].status = '取消';
          Object.keys(o.set || {}).forEach(function (k) { out[i][k] = o.set[k]; });
          out[i].updatedAt = now;
        }
        break;
      }
    });
    return out;
  }

  return {
    FIELDS: FIELDS,
    DIRECT_CHANNELS: DIRECT_CHANNELS,
    LABELS: LABELS,
    splitNumbers: splitNumbers,
    joinNumbers: joinNumbers,
    rowsByNumbers: rowsByNumbers,
    shortHash: shortHash,
    apply: apply,
    placeGroups: placeGroups,
    findByRoomDate: findByRoomDate,
    applyByRoomDate: applyByRoomDate,
    applyOps: applyOps,
    isDirect: isDirect,
    yadoState: yadoState,
    yadoPending: yadoPending,
    yadoMail: yadoMail,
    yadoMails: yadoMails
  };
})();
