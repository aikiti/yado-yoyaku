/**
 * 見せ方（GAS の機能を使わない部分）。カレンダーの題名・予定の操作の段取り・空きのまとめ・稼働表・重なり。
 * カレンダーは台帳から作る表示。予定ごとに「内容の目印」を台帳に残し、台帳が変わったときだけ直す。
 * - 予約のカレンダー: 予約1件（1部屋）につき、チェックインの日のチェックインの時刻から1時間の予定。連泊は題名の★の数字で分かる。
 * - 空きのカレンダー: 毎日1件の終日の予定（「空き3室（暁・雫・蘭）」「満室」「全室空き」）。
 */
var YViews = (function () {
  // Google カレンダーの予定の色（名前 → 色の番号）
  var COLOR_IDS = {
    'ラベンダー': '1', 'セージ': '2', 'ブドウ': '3', 'フラミンゴ': '4', 'バナナ': '5', 'ミカン': '6',
    'ピーコック': '7', 'グラファイト': '8', 'ブルーベリー': '9', 'バジル': '10', 'トマト': '11'
  };
  var GRAY = '8';
  var TINTS = {
    '1': '#e3e6f8', '2': '#d8efe3', '3': '#ecdcf2', '4': '#fbe1e1', '5': '#fdf2c8', '6': '#fde3d2',
    '7': '#d4eef6', '8': '#e4e4e4', '9': '#dbe2f8', '10': '#d3eadb', '11': '#f8d4d0'
  };
  // Google カレンダーの11色の見た目（画面の色が部屋シートにないときに使う）
  var HEX = {
    '1': '#7986cb', '2': '#33b679', '3': '#8e24aa', '4': '#e67c73', '5': '#f6bf26', '6': '#f4511e',
    '7': '#039be5', '8': '#616161', '9': '#3f51b5', '10': '#0b8043', '11': '#d50000'
  };
  var FULL = '11';  // 満室はトマト
  var OVERLAP_BG = '#f2a7a7';
  var PROVISIONAL_BG = '#e4e4e4';
  var DEFAULT_TITLE = '{宿研}{部屋} {氏名} {人数}{連泊}';
  var EVENT_MINUTES = 60;

  function colorId(name) {
    var s = String(name || '').trim();
    if (COLOR_IDS[s]) return COLOR_IDS[s];
    if (/^(?:[1-9]|1[01])$/.test(s)) return s;
    return '7';
  }

  // ---- 2部屋以上の予約の、人数を1つ目の部屋の行に合計した、ほかの部屋の行（12/9 団体） ----
  // 団体（7室など）で「人数?」が部屋の数だけ並ぶと、読めていないように見えるので、言い方を変える
  var REST_FLAG = '人数は1行目に合計';
  /** 人数が空で「人数は1行目に合計」の印がある行か */
  function restRow(row) {
    var a = row.adults;
    if (!(a === '' || a === null || a === undefined)) return false;
    return String(row.flags || '').split(/\s+/).indexOf(REST_FLAG) >= 0;
  }
  /** 予約の目印（予約キーの「#」より前）とチェックイン日。キーのない行は null */
  function bookingTag(row) { return row.key ? String(row.key).split('#')[0] + '|' + row.checkin : null; }
  /** 合計の入っている部屋の名前（list の中で、同じ予約・同じチェックイン日・人数の入った行。なければ空） */
  function leadOf(row, list) {
    var tag = bookingTag(row);
    if (!tag) return '';
    var hit = (list || []).filter(function (r) { return r !== row && bookingTag(r) === tag && !restRow(r) && normStatus(r.status) === '確定'; })[0];
    return hit ? String(hit.roomName || hit.roomId || '') : '';
  }
  /** 見せる印（ほかの部屋の行は、人数の言い方で分かるので「人数は1行目に合計」を外す） */
  function flagsShown(row) {
    var f = String(row.flags || '');
    if (!restRow(row)) return f;
    return f.split(/\s+/).filter(function (x) { return x && x !== REST_FLAG; }).join(' ');
  }
  /** 同じ予約の行をまとめる（予約の目印とチェックイン日が同じ。並びは最初に出た順）。返り値: [[row, ...], ...] */
  function groupByBooking(list) {
    var at = {}, out = [];
    (list || []).forEach(function (r, i) {
      var tag = bookingTag(r) || '#' + i;
      if (at[tag] === undefined) { at[tag] = out.length; out.push([]); }
      out[at[tag]].push(r);
    });
    return out;
  }

  /** 人数の言い方。lead はほかの部屋の行の合計が入っている部屋の名前（分かれば。「人数は暁に合計」） */
  function peopleText(row, lead) {
    var a = row.adults, c = row.children;
    if (restRow(row)) return lead ? '人数は' + lead + 'に合計' : '人数はほかの部屋に合計';
    if (a === '' || a === null || a === undefined) return '人数?';
    return '大人' + a + (c && Number(c) > 0 ? ' 子' + c : '');
  }

  /** 予定の題名の人数（大人と子どもの合計。「2名」）。ほかの部屋の行は出さない（空） */
  function peopleCount(row) {
    var a = row.adults, c = row.children;
    if (restRow(row)) return '';
    if (a === '' || a === null || a === undefined) return '人数?';
    return ((Number(a) || 0) + (Number(c) || 0)) + '名';
  }

  /** 部屋の画面の色（部屋シートの「画面の色」。なければカレンダーの色） */
  function screenColor(room) {
    if (room && /^#[0-9a-f]{6}$/i.test(room.hex || '')) return room.hex.toLowerCase();
    return HEX[colorId(room && room.color)];
  }

  /** 色を白に混ぜた薄い色（rate は元の色の割合） */
  function tint(hex, rate) {
    var m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(hex || ''));
    if (!m) return '#eeeeee';
    var out = '#';
    for (var i = 1; i <= 3; i++) {
      var v = Math.round(parseInt(m[i], 16) * rate + 255 * (1 - rate));
      out += ('0' + v.toString(16)).slice(-2);
    }
    return out;
  }

  function breakfastText(b) {
    if (b === 'あり') return '朝食あり';
    if (b === 'なし') return '素泊まり';
    return '朝食?';
  }

  function title(row, template, opts) {
    opts = opts || {};
    var nights = Number(row.nights) || 0;
    var map = {
      '{宿研}': !opts.provisional && !opts.cancelled && YLedger.yadoState(row) === 'まだ' ? '【宿研まだ】' : '',
      '{連泊}': nights >= 2 ? '★' + nights : '',
      '{部屋}': row.roomName || row.roomId || '部屋?',
      '{氏名}': row.guest || '氏名?',
      '{人数}': peopleCount(row),
      '{朝食}': breakfastText(row.breakfast),
      '{時刻}': row.checkinTime || '',
      '{経路}': row.channel || '',
      '{印}': flagsShown(row) ? ' ' + flagsShown(row) : ''
    };
    var s = template || DEFAULT_TITLE;
    Object.keys(map).forEach(function (k) { s = s.split(k).join(map[k]); });
    s = s.replace(/\s+/g, ' ').trim();
    if (opts.provisional) s = (opts.inquiry ? '【問い合わせ】' : '【要確認】') + s;
    if (opts.cancelled) s = '【取消】' + s;
    return s;
  }

  function description(row, opts) {
    var lines = [];
    if (row.numbers) lines.push('予約番号: ' + row.numbers);
    if (row.channel) lines.push('経路: ' + row.channel);
    if (row.checkout) lines.push('チェックアウト: ' + row.checkout + (row.nights ? '（' + row.nights + '泊）' : ''));
    lines.push('人数: ' + (restRow(row) ? 'ほかの部屋の行に合計' : peopleText(row)));
    lines.push('朝食: ' + breakfastText(row.breakfast) + (row.plan ? ' ／ プラン: ' + row.plan : ''));
    if (row.requests) lines.push('要望: ' + row.requests);
    var shown = flagsShown(row);
    if (shown) lines.push('確かめること: ' + shown);
    lines.push('');
    lines.push(opts && opts.provisional
      ? '（まだ確定していません。【要確認】シートで確かめてください）'
      : '（予約の仕組みが作った予定です。直すときは台帳を直してください）');
    return lines.join('\n');
  }

  function signature(ev) {
    return YLedger.shortHash([ev.start, ev.end, ev.time || '', ev.title, ev.color, ev.description].join('\u0001'));
  }

  function validStay(checkin, checkout) {
    return YDates.isYmd(checkin) && YDates.isYmd(checkout) && checkout > checkin;
  }

  /** 台帳の「状態」をそろえる（空白・言い換え）。読めなければ「不明」 */
  function normStatus(s) {
    var t = String(s === null || s === undefined ? '' : s).replace(/[\s　]+/g, '');
    if (t === '確定') return '確定';
    if (t === '取消' || t === 'キャンセル' || t === '取り消し' || t === '取消し') return '取消';
    return '不明';
  }

  /**
   * 台帳で読めない行（状態が読めない・確定なのに日付が読めない）。
   * こういう行の予定は消さずに残し、知らせる（黙って消すと、予約が見えなくなる）。
   */
  function ledgerProblems(rows, roomsById) {
    var out = [];
    rows.forEach(function (r) {
      var st = normStatus(r.status);
      var who = r.guest || 'お名前なし';
      if (st === '確定' && roomsById && validStay(r.checkin, r.checkout) && !roomsById[r.roomId]) {
        // 部屋番号が部屋シートにない確定の行は、空きのカレンダー・稼働表の空きの数では「確認中」に数える（空きにしない）
        out.push({ key: r.key, row: r._row, guest: r.guest || '', kind: 'room', roomId: r.roomId || '',
          message: '台帳の' + (r._row || '?') + '行目（' + who + '）の' + (r.roomId ? '部屋番号「' + r.roomId + '」が部屋シートにない' : '部屋番号が空') + '（空きのカレンダーでは確認中に数えています）' });
      } else if (st === '不明') {
        out.push({ key: r.key, row: r._row, guest: r.guest || '', kind: 'status',
          message: '台帳の' + (r._row || '?') + '行目（' + who + '）の状態「' + r.status + '」が読めない（確定か取消にしてください）' });
      } else if (st === '確定' && !validStay(r.checkin, r.checkout)) {
        out.push({ key: r.key, row: r._row, guest: r.guest || '', kind: 'date',
          message: '台帳の' + (r._row || '?') + '行目（' + who + '）の日付が読めない（チェックイン「' + r.checkin + '」・チェックアウト「' + r.checkout + '」）' });
      }
    });
    return out;
  }

  // 登録した日より、これだけ前のチェックイン日は「年が違うかもしれない」と知らせる（入れた日に読む古いメールは30日前までなので、その倍）
  var PAST_DAYS = 60;
  // 登録からこれだけたった行は、もう知らせない（直さないと決めた行を、いつまでも毎朝出さない）
  var PAST_KEEP_DAYS = 180;

  /** 2026-01-25 → 2026/1/25（人が台帳に打つ形） */
  function slashYmd(ymd) {
    var p = YDates.parse(ymd);
    return p ? p.y + '/' + p.m + '/' + p.d : String(ymd);
  }

  /** 年のない「3/5」「3月5日」のように、月と日に見える書き方か（日付としては読めないが、人が日付のつもりで打った物） */
  function dateLike(v) {
    return /^\s*\d{1,2}\s*[\/\-.月]\s*\d{1,2}\s*日?\s*$/.test(YDates.nfkc(String(v === null || v === undefined ? '' : v)));
  }

  /** その行の「泊数」が数字で、チェックイン〜チェックアウトの夜の数と合わないとき、{typed, real} を返す（合っている・空・読めないは null） */
  function nightsGap(r) {
    if (!validStay(r.checkin, r.checkout)) return null;
    var t = String(r.nights === null || r.nights === undefined ? '' : r.nights).trim();
    if (!/^\d+$/.test(t)) return null;
    var real = YDates.diffDays(r.checkin, r.checkout);
    return Number(t) === real ? null : { typed: Number(t), real: real };
  }

  /**
   * 台帳で、読めるけれど人に確かめてほしい行（12/19。仮想試験運用の本物に近づけた分で、手で直したのに何も知らせが出なかった所）。
   * - nokey: 予約キーのない行に日付が入っている（手で足した行。仕組みは読まないので、カレンダーにも空きの数にも入らない）。
   *          説明書には、予約サイトの2部屋目を予約キーつきで足す決まりがあるので、直し方は両方を書く
   *          台帳の日付の列は「書式なしテキスト」なので、「3/5」と打った行は文字のまま残る。年がなくても、月と日に見えれば拾う
   * - nights: 確定の行の「泊数」と、チェックイン〜チェックアウトの夜の数が合わない（仕組みは日付のほうで動く）
   * - past: 確定の行のチェックイン日が、登録した日より60日より前（年なしで打って、今年の過ぎた日になったときなど）
   * 泊まり終わった行（チェックアウトが今日より前）は nokey と nights では知らせない。
   * rows は台帳の行、keyless は予約キーのない行（YSheets.readLedger の keyless）、today は YYYY-MM-DD。
   * 返すのは [{id, key, row, guest, kind, message, todo}]。id は、同じ知らせを2回送らないための印
   */
  function ledgerDoubts(rows, keyless, today) {
    var out = [];
    var md = function (ymd) { var p = YDates.parse(ymd); return p ? p.m + '/' + p.d : String(ymd); };
    var where = function (r) { return '台帳の' + (r._row || '?') + '行目（' + (r.guest || 'お名前なし') + '）'; };
    (keyless || []).forEach(function (r) {
      var ci = YDates.looseYmd(r.checkin), co = YDates.looseYmd(r.checkout);
      if (!(YDates.isYmd(ci) || dateLike(ci)) || normStatus(r.status) === '取消') return;
      if (today && YDates.isYmd(ci) && (YDates.isYmd(co) ? co : ci) < today) return;
      out.push({ id: ['nokey', r.guest || '', ci, r.roomName || r.roomId || ''].join('|'), key: '', row: r._row, guest: r.guest || '', kind: 'nokey',
        message: where(r) + 'は、予約キーがないので仕組みが読んでいない（カレンダーにも空きの数にも入っていません）',
        todo: '電話などの予約は、フォームから入れ直してこの行を消してください。予約サイトの2部屋目を足した行なら、予約キーを入れてください' });
    });
    (rows || []).forEach(function (r) {
      if (normStatus(r.status) !== '確定' || !validStay(r.checkin, r.checkout)) return;
      var g = nightsGap(r);
      if (g && !(today && r.checkout < today)) {
        out.push({ id: ['nights', r.key, g.typed, r.checkin, r.checkout].join('|'), key: r.key, row: r._row, guest: r.guest || '', kind: 'nights',
          message: where(r) + 'の「泊数」（' + g.typed + '）と日付（' + md(r.checkin) + '〜' + md(r.checkout) + ' の' + g.real + '泊）が合わない（カレンダーと空きの数は、日付のほうで作っています）',
          todo: '合っていないほうを直してください' });
      }
      var made = YDates.looseYmd(String(r.createdAt || '').slice(0, 10));
      if (YDates.isYmd(made) && r.checkin < YDates.addDays(made, -PAST_DAYS) && !(today && made < YDates.addDays(today, -PAST_KEEP_DAYS))) {
        var p = YDates.parse(r.checkin);
        var next = p && YDates.isValid(p.y + 1, p.m, p.d) ? YDates.ymd(p.y + 1, p.m, p.d) : '';
        out.push({ id: ['past', r.key, r.checkin].join('|'), key: r.key, row: r._row, guest: r.guest || '', kind: 'past',
          message: where(r) + 'のチェックイン日（' + slashYmd(r.checkin) + '）が、この予約を登録した日（' + slashYmd(made) + '）より前になっている',
          todo: '年が違うときは、' + (next ? slashYmd(next) + ' のように' : '') + '年から打ち直してください（チェックアウト日も）' });
      }
    });
    return out;
  }

  function reviewAsRow(rv, roomsById) {
    // 「R2?」は AI の当て推量。部屋は決めずに「部屋未定」として出し、題名に推量を「?」つきで添える
    var parts = String(rv.roomIds || '').split(/[・,、\s]+/).map(function (s) { return s.trim(); }).filter(function (s) { return s; });
    var sure = parts.filter(function (s) { return !/\?$/.test(s) && roomsById[s.toUpperCase()]; }).map(function (s) { return s.toUpperCase(); });
    var guesses = parts.filter(function (s) { return /\?$/.test(s); }).map(function (s) { return s.replace(/\?$/, '').toUpperCase(); })
      .filter(function (s) { return roomsById[s]; });
    var id = sure.length === 1 && parts.length === 1 ? sure[0] : '';
    // 2部屋以上の【要確認】（「部屋数: 2室」の「?・?」など）は、題名に部屋の数を出し、空きの「確認中」も部屋の数だけ数える
    var count = id ? 1 : Math.max(1, parts.length);
    var name = id ? roomsById[id].name : '部屋?' + (count >= 2 ? '×' + count + '室' : '') +
      (guesses.length ? '（' + guesses.map(function (g) { return roomsById[g].name + '?'; }).join('・') + '）' : '');
    var checkin = YDates.looseYmd(rv.checkin);
    var checkout = YDates.looseYmd(rv.checkout);
    if (!YDates.isYmd(checkout) && YDates.isYmd(checkin) && Number(rv.nights)) checkout = YDates.addDays(checkin, Number(rv.nights));
    return {
      roomId: id,
      roomName: name,
      guessNames: id ? [] : guesses.map(function (g) { return roomsById[g].name; }),
      guest: rv.guest,
      checkin: checkin,
      checkout: checkout,
      nights: YDates.isYmd(checkin) && YDates.isYmd(checkout) ? YDates.diffDays(checkin, checkout) : '',
      adults: rv.adults,
      children: rv.children,
      breakfast: rv.breakfast,
      plan: rv.plan,
      numbers: rv.numbers,
      channel: rv.channel,
      requests: rv.requests,
      checkinTime: rv.checkinTime,
      roomCount: count,
      flags: ''
    };
  }

  /**
   * カレンダーの予定をどう直すか。
   * rows: 台帳の行 / reviews: 【要確認】の行（key, done, register, dismiss, eventId, eventSig を持つ）
   * 返り値: [{op: 'create'|'update'|'delete', target: 'ledger'|'review', key, eventId, title, start, end, color, description, sig}]
   */
  function calendarPlan(rows, reviews, roomsById, settings) {
    settings = settings || {};
    var ops = [];
    var template = settings.titleTemplate || DEFAULT_TITLE;
    var defTime = YDates.normalizeTime(settings.defaultCheckinTime) || '15:00';
    // チェックインの日の、チェックインの時刻から1時間
    function at(row, w) {
      w.start = row.checkin;
      w.end = YDates.addDays(row.checkin, 1);
      var t = YDates.normalizeTime(row.checkinTime) || defTime;
      // 夜中の到着（24:00〜）は、その日の 23:00 に置いて、題名に着く時刻を足す（翌日の予定に見えないように。楽天の見本 12/10）
      if (Number(t.slice(0, 2)) >= 24) {
        w.title = (w.title || '') + ' ' + t + '着';
        t = '23:00';
      }
      w.time = t;
      return w;
    }
    rows.forEach(function (r) {
      var st = normStatus(r.status);
      var want = null;
      if (st === '確定' && validStay(r.checkin, r.checkout)) {
        var room = roomsById[r.roomId];
        want = at(r, { title: title(r, template), color: colorId(room && room.color), description: description(r) });
      } else if (st === '取消' && settings.cancelAction === '残す' && validStay(r.checkin, r.checkout)) {
        want = at(r, { title: title(r, template, { cancelled: true }), color: GRAY, description: description(r) });
      } else if (st !== '取消') {
        // 状態や日付が読めない行は、予定を消さずにそのまま残す（ledgerProblems で知らせる）
        return;
      }
      pushOp(ops, 'ledger', r.key, r.eventId, r.eventSig, want);
    });
    (reviews || []).forEach(function (rv) {
      var want = null;
      // 元の予約が台帳にない取消は、仮の予定を出さない（前の版で出した予定があれば消す）
      if (YReview.holds(rv)) {
        var row = reviewAsRow(rv, roomsById);
        if (validStay(row.checkin, row.checkout)) {
          want = at(row, {
            title: title(row, template, { provisional: true, inquiry: rv.inquiry || rv.kind === '問い合わせ' }),
            color: GRAY, description: description(row, { provisional: true })
          });
        }
      }
      pushOp(ops, 'review', rv.key, rv.eventId, rv.eventSig, want);
    });
    return ops;
  }

  function pushOp(ops, target, key, eventId, eventSig, want) {
    if (want) {
      want.sig = signature(want);
      if (!eventId) ops.push(merge({ op: 'create', target: target, key: key }, want));
      else if (eventSig !== want.sig) ops.push(merge({ op: 'update', target: target, key: key, eventId: eventId }, want));
    } else if (eventId) {
      ops.push({ op: 'delete', target: target, key: key, eventId: eventId });
    }
  }

  function merge(a, b) {
    Object.keys(b).forEach(function (k) { a[k] = b[k]; });
    return a;
  }

  function covers(row, d) { return row.checkin <= d && d < row.checkout; }

  // 経路の言い方（毎朝の一覧・紙・ダッシュボード・重なりの知らせで同じ言葉にそろえる。12/15 に YReports から移した）
  var CHANNEL_LABEL = { 'メール直接': 'メールで直接', '手入力': '台帳に手で入力', 'メール': 'メール', '不明': '経路が分からない' };
  function channelLabel(c) { return CHANNEL_LABEL[c] || String(c || '経路が分からない'); }

  /** 電話などの予約で、台帳の「宿研を止めた」に✓がない行か（重なりの知らせに事実として書く。12/15） */
  function yadoOpen(r) { return YLedger.isDirect(r.channel) && r.stockClosed !== true; }

  /**
   * 同じ部屋・同じ夜に、確定の予約が2件以上ある所。
   * channels・createdAt・yadoOpen は知らせに書く物（12/15）: 予約元・台帳に入った日時・電話などの予約で宿研の✓がないか
   */
  function findOverlaps(rows, roomsById) {
    var byRoom = {};
    rows.forEach(function (r) {
      if (normStatus(r.status) !== '確定' || !validStay(r.checkin, r.checkout) || !r.roomId) return;
      (byRoom[r.roomId] = byRoom[r.roomId] || []).push(r);
    });
    var out = [];
    Object.keys(byRoom).forEach(function (id) {
      var list = byRoom[id];
      for (var i = 0; i < list.length; i++) {
        for (var j = i + 1; j < list.length; j++) {
          var a = list[i], b = list[j];
          var from = a.checkin > b.checkin ? a.checkin : b.checkin;
          var to = a.checkout < b.checkout ? a.checkout : b.checkout;
          if (from < to) {
            out.push({
              roomId: id, roomName: roomsById[id] ? roomsById[id].name : id, from: from, to: to,
              keys: [a.key, b.key], guests: [a.guest || '氏名?', b.guest || '氏名?'],
              sameGuest: !!(a.guest && b.guest && YDates.nfkc(a.guest).replace(/\s/g, '') === YDates.nfkc(b.guest).replace(/\s/g, '')),
              channels: [a.channel || '', b.channel || ''],
              createdAt: [String(a.createdAt || ''), String(b.createdAt || '')],
              yadoOpen: [yadoOpen(a), yadoOpen(b)]
            });
          }
        }
      }
    });
    return out;
  }

  var SAME_GUEST_NOTE = '（同じお名前なので、同じ予約の知らせが2通来たのかもしれません）';

  /** 重なりの日付と泊数（「若草 1/2(土)」「朝霧 12/26(土) から2泊」）。日付はほかの行と同じ「12/30(水)」の形（仮想試験運用 11/28） */
  function overlapWhere(o) {
    var nights = YDates.diffDays(o.from, o.to);
    var p = YDates.parse(o.from);
    var day = p ? p.m + '/' + p.d + '(' + YDates.weekdayJa(o.from) + ')' : o.from;
    return o.roomName + ' ' + day + (nights > 1 ? ' から' + nights + '泊' : '');
  }

  /** 重なりの相手の言い方（「Ava Park様（たびねこ予約）」。お名前のない予約は「お名前なし」。12/15 に予約元を足した） */
  function overlapGuest(o, i) {
    var g = o.guests[i];
    return (g && g !== '氏名?' ? g + '様' : 'お名前なし') + (o.channels ? '（' + channelLabel(o.channels[i]) + '）' : '');
  }

  /** 重なりの1行（毎朝のメール・紙）。「若草 1/2(土): Ava Park様（たびねこ予約）と 千葉 亮様（電話）」 */
  function overlapText(o) {
    return overlapWhere(o) + ': ' + overlapGuest(o, 0) + ' と ' + overlapGuest(o, 1) + (o.sameGuest ? SAME_GUEST_NOTE : '');
  }

  /** 「2026-12-03 01:20:00」を「12/3 1:20」にする（読めなければ空） */
  function shortTime(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(String(s || ''));
    return m ? Number(m[2]) + '/' + Number(m[3]) + ' ' + Number(m[4]) + ':' + m[5] : '';
  }

  /** 重なる夜まであと何日か（今日より前に始まった重なりは「もう始まっています」） */
  function overlapUntil(o, today) {
    if (!YDates.isYmd(today) || !YDates.isYmd(o.from)) return '';
    var n = YDates.diffDays(today, o.from);
    return n < 0 ? '重なる夜はもう始まっています' : n === 0 ? '重なる夜は今日からです' : n === 1 ? '重なる夜は明日からです' : '重なる夜まであと' + n + '日';
  }

  /** 人がすることの短い言い方（毎朝のメール・紙・ダッシュボードで同じ言葉にする） */
  var OVERLAP_TODO = 'どちらかの部屋を替えるか、取り消すかを決めて、台帳を直します';

  /**
   * 【重なり】の知らせのメールの本文（12/15。仮想試験運用の「正解を知らない AI の役」5人が、2回とも手を止めた所）。
   * 役が分からなかったこと（どちらを残すか・だれが決めるか・どこで何をするか・予約サイトと宿研の側・原因・いつまでに）を書く。
   * 予約サイトと宿研での手続きは宿ごとのやり方なので、手順は書かずに「今までどおりに」とする。
   * list: 重なりの並び。today: 今日（チェックインまでの日数に使う。なければ日数を書かない）
   */
  function overlapMail(list, today) {
    var items = (list || []).map(function (o) {
      var until = overlapUntil(o, today);
      var who = [0, 1].map(function (i) {
        var at = shortTime(o.createdAt && o.createdAt[i]);
        return '　' + overlapGuest(o, i) + (at ? ' ' + at + ' に台帳に入った予約' : '') +
          (o.yadoOpen && o.yadoOpen[i] ? '。台帳の「宿研を止めた」に✓がありません' : '');
      });
      return ['・' + overlapWhere(o) + (until ? '（' + until + '）' : '') + (o.sameGuest ? SAME_GUEST_NOTE : '')].concat(who).join('\n');
    });
    return [
      // 12/15 夜: 知らせを受けた役5人に流すと、自分が台帳を直してよいのか・どれが先か・空いている部屋をどこで見るか・
      // 「今までどおり」が何を指すかで止まった。1行目のすぐ下に「だれが」を置き、番号つきの手順にした
      // 空いている部屋は「稼働表」だけでなく宿研でも確かめてもらう（入れた日より前に受けた予約は台帳にないので、稼働表に出ない）
      '同じ部屋・同じ日に、予約が2件入っています。',
      '直すのは、予約の担当の方（ふだん予約サイトや宿研を見ている方）です。ほかの方は、担当の方にこのメールのことを伝えるだけで大丈夫です。',
      '',
      items.join('\n'),
      '',
      '2件とも台帳とカレンダーに入れたまま、稼働表で赤くしています。どちらを残すかは、仕組みでは決めません。重なる夜までに、次の順で台帳を直してください。',
      '',
      '1. 2件の予約のメール（電話などの予約は受けたときの控え）を見比べます。',
      '2. 当てはまるものを選んで、台帳を直します。',
      '　・同じ予約が2回入っていた → 片方の行の「状態」を「取消」にします。',
      '　・台帳の部屋が、予約の部屋と違っていた → その行の「部屋」を正しい部屋の名前にします。',
      '　・別々の予約が同じ部屋に入っていた → どちらかのお客様に別の部屋へ移っていただくか、お断りするかを決めます。その夜に空いている部屋は、「稼働表」と宿研で確かめてください。部屋を替えるなら「部屋」を新しい部屋の名前に、お断りするなら「状態」を「取消」にします。',
      '3. 5分以内にカレンダーと稼働表も直ります。稼働表の赤が消えたら、台帳の直しは終わりです。',
      '',
      '台帳の行は消さずに、「部屋」か「状態」を書き換えます。',
      '仕組みは、お客様・予約サイト・宿研には何も連絡しません。お客様への連絡と、予約サイト・宿研での手続きは、この仕組みを入れる前と同じやり方でお願いします。',
      '部屋を替えたときは、替えた先の部屋のその夜を、宿研で止めてください（電話などの予約を受けたときと同じです）。',
      '別々の予約が同じ部屋に入るのは、たとえば電話などの予約で宿研の在庫を止める前に、予約サイトから同じ部屋の予約が入ったときです。'
    ].join('\n');
  }

  /**
   * 夜ごとの埋まり方（空きのまとめ・稼働表の空きの数・今日の数字が同じものを使う）。
   * 返り値: [{ymd, stay: {部屋番号: true}（確定）, prov: {部屋番号: true}（部屋の決まった【要確認】）, floating: 件数（部屋の決まっていない【要確認】）}]
   */
  function occupancy(rows, reviews, rooms, startYmd, days) {
    var roomsById = {};
    rooms.forEach(function (r) { roomsById[r.id] = r; });
    var out = [], idx = {};
    for (var i = 0; i < days; i++) {
      var d = YDates.addDays(startYmd, i);
      idx[d] = i;
      out.push({ ymd: d, stay: {}, prov: {}, floating: 0 });
    }
    function each(r, fn) {
      if (!validStay(r.checkin, r.checkout)) return;
      var n = Math.min(YDates.diffDays(r.checkin, r.checkout), 800);
      for (var k = 0; k < n; k++) {
        var j = idx[YDates.addDays(r.checkin, k)];
        if (j !== undefined) fn(out[j]);
      }
    }
    var byName = {};
    rooms.forEach(function (r) { byName[String(r.name).trim()] = r.id; });
    rows.forEach(function (r) {
      var st = normStatus(r.status);
      if (st === '取消') return;
      var id = roomsById[r.roomId] ? r.roomId : (byName[String(r.roomName || '').trim()] || '');
      if (st === '確定' && id) {
        // 部屋番号が空でも「部屋」の欄で部屋が分かれば、その部屋は埋まっている
        each(r, function (o) { o.stay[id] = true; });
        return;
      }
      // 状態の読めない行は、部屋が分かればその部屋を「確認中」、分からなければ部屋の決まらない「確認中」に数える（空きにはしない）
      each(r, function (o) {
        if (id) o.prov[id] = true;
        else o.floating += 1;
      });
    });
    (reviews || []).filter(YReview.holds).forEach(function (rv) {
      var row = reviewAsRow(rv, roomsById);
      each(row, function (o) {
        if (row.roomId) o.prov[row.roomId] = true;
        else o.floating += row.roomCount || 1;
      });
    });
    return out;
  }

  /**
   * 1日の空きのまとめ（空きのカレンダーの題名）。
   * 【要確認】で部屋の決まった夜は、その部屋を空きに数えず「確認中」と添える（見えないまま電話で売ってしまわないため）。
   */
  function akiOf(o, rooms) {
    var free = rooms.filter(function (r) { return !o.stay[r.id] && !o.prov[r.id]; });
    var prov = rooms.filter(function (r) { return !o.stay[r.id] && o.prov[r.id]; }).length + (o.floating || 0);
    var base = !free.length ? '満室'
      : free.length === rooms.length ? '全室空き'
      : '空き' + free.length + '室（' + free.map(function (r) { return r.name; }).join('・') + '）';
    // 予約のある部屋の数は、部屋の数から空きを引いた数（部屋の決まった確認中は予約に数え、部屋の決まらない確認中は数えない）。
    // だから予約と空きを足すと、いつも部屋の数になる（空きのカレンダーの「空き◯室」と食い違わない）
    return { title: base + (prov ? ' 確認中' + prov : ''), full: !free.length, free: free, prov: prov,
      booked: rooms.length - free.length, total: rooms.length };
  }

  /** 予約のある部屋の数の言い方（「予約 7/9室」）。分母は部屋シートの部屋の数 */
  function bookedText(a) { return '予約 ' + a.booked + '/' + a.total + '室'; }

  /** その日の夜の、予約のある部屋の数（毎朝の紙の見出し・ダッシュボードの今日の数字） */
  function bookedOn(rows, reviews, rooms, ymd) {
    var a = akiOf(occupancy(rows, reviews, rooms, ymd, 1)[0], rooms);
    return { booked: a.booked, total: a.total, full: a.full, text: bookedText(a) };
  }

  /**
   * 空きのカレンダーをどう直すか。
   * known: {日付: {eventId, sig}}（隠したシート「空きの予定」の控え）
   * 返り値: [{op: 'create'|'update', target: 'aki', key: 日付, eventId, title, start, end, color, description, sig}]（日付の早い順）
   */
  function akiPlan(rows, reviews, rooms, startYmd, days, known) {
    known = known || {};
    var ops = [];
    occupancy(rows, reviews, rooms, startYmd, days).forEach(function (o) {
      var a = akiOf(o, rooms);
      var want = {
        title: a.title, start: o.ymd, end: YDates.addDays(o.ymd, 1), time: '', color: a.full ? FULL : '',
        description: '（予約の仕組みが、台帳から毎日作り直している予定です。直すときは台帳を直してください）'
      };
      var k = known[o.ymd] || {};
      pushOp(ops, 'aki', o.ymd, k.eventId, k.sig, want);
    });
    return ops;
  }

  /**
   * 稼働表の中身（稼働表シートとダッシュボードが同じものを使う）。部屋が横・日付が縦。
   * 返り値: {rooms, dates: [{ymd, m, d, wd}], cells: [日付][部屋] = {stays, provisional}, floating: [日付] = [行], overlaps}
   *   stays: 確定の予約（同じ部屋・同じ夜に2件以上なら重なり）、provisional: 部屋の決まった【要確認】
   *   floating: 部屋が決まっていない【要確認】
   */
  function gridModel(rows, reviews, rooms, startYmd, days) {
    var roomsById = {};
    rooms.forEach(function (r) { roomsById[r.id] = r; });
    var provAll = (reviews || []).filter(YReview.holds)
      .map(function (rv) { return reviewAsRow(rv, roomsById); })
      .filter(function (r) { return validStay(r.checkin, r.checkout); });
    var prov = provAll.filter(function (r) { return r.roomId; });
    var floatingAll = provAll.filter(function (r) { return !r.roomId; });
    var active = rows.filter(function (r) { return normStatus(r.status) === '確定' && validStay(r.checkin, r.checkout); });
    var dates = [], cells = [], floating = [];
    for (var i = 0; i < days; i++) {
      var d = YDates.addDays(startYmd, i);
      var p = YDates.parse(d);
      dates.push({ ymd: d, m: p.m, d: p.d, wd: YDates.weekday(d) });
      cells.push(rooms.map(function (room) {
        return {
          stays: active.filter(function (r) { return r.roomId === room.id && covers(r, d); }),
          provisional: prov.filter(function (r) { return r.roomId === room.id && covers(r, d); })
        };
      }));
      floating.push(floatingAll.filter(function (r) { return covers(r, d); }));
    }
    return { rooms: rooms, dates: dates, cells: cells, floating: floating, overlaps: findOverlaps(rows, roomsById) };
  }

  /**
   * 稼働表シート。部屋が横・日付が縦。
   * 返り値: {values, backgrounds, overlaps}
   */
  function buildGrid(rows, reviews, rooms, startYmd, days) {
    var g = gridModel(rows, reviews, rooms, startYmd, days);
    var header = ['日付', '曜'].concat(rooms.map(function (r) { return r.name; })).concat(['部屋未定']);
    var values = [header];
    var bgs = [header.map(function () { return '#d9d9d9'; })];
    g.dates.forEach(function (dt, i) {
      var d = dt.ymd, wd = dt.wd;
      var line = [dt.m + '/' + dt.d, YDates.WD_JA[wd]];
      var bg = [wd === 6 ? '#dbe8fb' : wd === 0 ? '#fbdede' : '#ffffff', wd === 6 ? '#dbe8fb' : wd === 0 ? '#fbdede' : '#ffffff'];
      rooms.forEach(function (room, j) {
        var here = g.cells[i][j].stays, ph = g.cells[i][j].provisional;
        var parts = here.map(function (r) {
          return (r.guest || '氏名?') + '様' + (r.checkin === d ? ' IN' + (r.checkinTime ? ' ' + r.checkinTime : '') : '');
        });
        ph.forEach(function (r) { parts.push('(要確認)' + (r.guest || '氏名?')); });
        line.push(parts.join(' / '));
        if (here.length > 1) bg.push(OVERLAP_BG);
        else if (here.length === 1) bg.push(TINTS[colorId(room.color)] || '#eeeeee');
        else if (ph.length) bg.push(PROVISIONAL_BG);
        else bg.push('#ffffff');
      });
      var fl = g.floating[i];
      line.push(fl.map(function (r) { return '(要確認)' + (r.guest || '氏名?') + ' ' + r.roomName; }).join(' / '));
      bg.push(fl.length ? PROVISIONAL_BG : '#ffffff');
      values.push(line);
      bgs.push(bg);
    });
    return { values: values, backgrounds: bgs, overlaps: g.overlaps };
  }

  return {
    COLOR_IDS: COLOR_IDS,
    GRAY: GRAY,
    FULL: FULL,
    HEX: HEX,
    DEFAULT_TITLE: DEFAULT_TITLE,
    EVENT_MINUTES: EVENT_MINUTES,
    colorId: colorId,
    screenColor: screenColor,
    tint: tint,
    peopleText: peopleText,
    peopleCount: peopleCount,
    restRow: restRow,
    leadOf: leadOf,
    flagsShown: flagsShown,
    groupByBooking: groupByBooking,
    occupancy: occupancy,
    akiOf: akiOf,
    bookedText: bookedText,
    bookedOn: bookedOn,
    akiPlan: akiPlan,
    breakfastText: breakfastText,
    title: title,
    description: description,
    signature: signature,
    calendarPlan: calendarPlan,
    normStatus: normStatus,
    ledgerProblems: ledgerProblems,
    ledgerDoubts: ledgerDoubts,
    nightsGap: nightsGap,
    dateLike: dateLike,
    slashYmd: slashYmd,
    gridModel: gridModel,
    validStay: validStay,
    TINTS: TINTS,
    findOverlaps: findOverlaps,
    overlapText: overlapText,
    overlapGuest: overlapGuest,
    overlapMail: overlapMail,
    OVERLAP_TODO: OVERLAP_TODO,
    SAME_GUEST_NOTE: SAME_GUEST_NOTE,
    channelLabel: channelLabel,
    shortTime: shortTime,
    buildGrid: buildGrid,
    reviewAsRow: reviewAsRow
  };
})();
