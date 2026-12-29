/**
 * ダッシュボード（宿の方がパソコンで見る画面）の「まとめ」を作る（GAS の機能を使わない部分）。
 * 数字は毎朝の一覧・稼働表と同じ計算（YReports.todaySummary・YViews.gridModel・YReports.month）から出す。
 * まとめには画面に出す言葉だけを入れる。部屋番号（R1 など）・予約キーなどの内部の記号は入れない。
 */
var YDash = (function () {
  var VERSION = 8;  // 8: 月のまとめに月ごとの目標を足した。7: 同じ部屋・同じ日に2件の行に、予約元とすることを足した（12/15）。6: 月のまとめに売上と、月ごとの売上の一覧を足した（12/9）。5: 月ごとの稼働率の一覧と、入れた月・入れる前の月の扱いを足した（12/7 夜）。4: 月のまとめに土日祝・平日と棟ごとの稼働率を足した（12/7）。3: 今日の数字と稼働表の右の列を「予約 7/9室」にした
  var CHANNEL_LABEL = { 'メール直接': 'メールで直接', '手入力': '台帳に手で入力', '不明': '経路が分からない' };
  var FLAG_LABEL = {
    '定員?': '定員を超えているかもしれません',
    '人数?': '人数が読めていません',
    '氏名?': 'お名前が読めていません',
    '人数は1行目に合計': '人数は1つ目の部屋の行にまとめて入っています'  // 団体（3部屋以上）でも合う言い方に（12/9）
  };
  var MONTH_COLORS = ['#2e4a62', '#6b8f71', '#b08d57', '#8c6a8f', '#5f7f8f', '#a8432f', '#7a7468', '#4f6b5a'];

  function md(ymd) {
    var p = YDates.parse(ymd);
    return p ? p.m + '/' + p.d + '（' + YDates.weekdayJa(ymd) + '）' : '';
  }
  function longLabel(ymd) {
    var p = YDates.parse(ymd);
    return p ? p.m + '月' + p.d + '日（' + YDates.weekdayJa(ymd) + '）' : '';
  }
  function nameOf(s) { return s && s !== '氏名?' ? String(s) + '様' : 'お名前なし'; }
  function guestOf(r) { return nameOf(r.guest); }
  function roomOf(r, byId) {
    if (r.roomName) return String(r.roomName);
    return byId[r.roomId] ? byId[r.roomId].name : '部屋が決まっていない';
  }
  function peopleOf(r, list) {
    var a = r.adults, c = r.children;
    if (YViews.restRow(r)) return YViews.peopleText(r, YViews.leadOf(r, list));  // 団体のほかの部屋（「人数は暁に合計」。12/9）
    if (a === '' || a === null || a === undefined) return '人数は不明';
    return '大人' + a + (c && Number(c) > 0 ? '・子ども' + c : '');
  }
  function breakfastOf(b) {
    if (b === 'あり') return '朝食あり';
    if (b === 'なし') return '素泊まり';
    return '朝食は不明';
  }
  function notesOf(flags) {
    return String(flags || '').split(/\s+/).filter(function (f) { return f; })
      .map(function (f) { return FLAG_LABEL[f] || f; });
  }
  function channelOf(c) { return CHANNEL_LABEL[c] || String(c || '経路が分からない'); }

  /** list: 合計の入っている部屋を探す行（団体のほかの部屋。12/9） */
  function stayItem(r, byId, list) {
    var nights = Number(r.nights) || 0;
    return {
      time: r.checkinTime || '',
      room: roomOf(r, byId),
      guest: guestOf(r),
      people: peopleOf(r, list),
      breakfast: breakfastOf(r.breakfast),
      nights: nights >= 2 ? nights + '泊' : '',
      notes: notesOf(YViews.flagsShown(r)),
      request: r.requests ? String(r.requests).slice(0, 60) : ''
    };
  }

  function mdw(ymd) {
    var p = YDates.parse(ymd);
    return p ? p.m + '/' + p.d + '(' + YDates.weekdayJa(ymd) + ')' : '';
  }

  /**
   * 稼働表のまとめ（見本のパソコンの稼働表の形）。部屋が横・日付が縦。泊まっている夜を1本の帯で出す。
   * 帯: {col（部屋の列 0〜）, s（始まりの行）, e（終わりの行・含まない）, lane, lanes（同じ部屋で重なる帯を横に並べる）,
   *      kind: 'stay'|'alert'（宿研まだ）|'cancel'（取消で宿研を戻していない）|'review'（確認中）, ov（重なり）, head, sub, pill, hover}
   */
  function boardOf(ctx, s) {
    var rooms = ctx.rooms, days = ctx.days || 90, today = ctx.today;
    var end = YDates.addDays(today, days);
    var hol = {};
    (ctx.holidays || []).forEach(function (d) { hol[d] = true; });
    var occ = YViews.occupancy(ctx.rows, ctx.reviews, rooms, today, days);
    var byId = {};
    rooms.forEach(function (r, i) { byId[r.id] = i; });

    var dates = [], free = [];
    for (var i = 0; i < days; i++) {
      var d = YDates.addDays(today, i), w = YDates.weekday(d), p = YDates.parse(d);
      dates.push({ label: p.m + '/' + p.d, wd: YDates.WD_JA[w], sat: w === 6, sun: w === 0, hol: !!hol[d], today: i === 0 });
      var a = YViews.akiOf(occ[i], rooms);
      free.push({ n: a.free.length, full: a.full, all: a.free.length === rooms.length, booked: a.booked, total: a.total });
    }

    var items = [];
    function place(r, kind) {
      var col = byId[r.roomId];
      if (col === undefined || !YViews.validStay(r.checkin, r.checkout)) return;
      if (r.checkout <= today || r.checkin >= end) return;
      var st = Math.max(0, YDates.diffDays(today, r.checkin)), en = Math.min(days, YDates.diffDays(today, r.checkout));
      if (en <= st) return;
      var nights = Number(r.nights) || YDates.diffDays(r.checkin, r.checkout);
      var before = r.checkin < today ? '…' : '';
      var it = { col: col, s: st, e: en, kind: kind, ov: false };
      if (kind === 'cancel') {
        it.head = before + '取消 ' + guestOf(r);
        it.sub = nights + '泊・' + channelOf(r.channel);
        it.pill = '宿研を戻す';
      } else if (kind === 'review') {
        it.head = before + '確認中 ' + guestOf(r);
        it.sub = '【要確認】で確かめてください';
      } else {
        it.head = (before + guestOf(r) + ' ' + YViews.peopleCount(r)).trim();
        it.sub = nights + '泊・' + channelOf(r.channel) + (r.breakfast === 'なし' ? '・素泊まり' : '');
        if (kind === 'alert') it.pill = '宿研まだ';
      }
      it.hover = rooms[col].name + ' ' + it.head + (r.checkinTime ? ' ' + r.checkinTime + '着' : '') + ' ' + md(r.checkin) + '〜' + md(r.checkout) + ' ' + it.sub;
      items.push(it);
    }
    ctx.rows.forEach(function (r) {
      var st = YViews.normStatus(r.status);
      var y = YLedger.yadoState(r);
      if (st === '確定') place(r, y === 'まだ' ? 'alert' : 'stay');
      else if (st === '取消' && y === '戻すのがまだ') place(r, 'cancel');
    });
    var roomsById = {};
    rooms.forEach(function (r) { roomsById[r.id] = r; });
    (ctx.reviews || []).filter(YReview.holds).forEach(function (rv) {
      var row = YViews.reviewAsRow(rv, roomsById);
      if (row.roomId) place(row, 'review');
    });

    // 同じ部屋で重なる帯は横に並べる。泊まりどうしが重なっていれば赤くする（同じ部屋・同じ夜に2件）
    rooms.forEach(function (rm, col) {
      var list = items.filter(function (it) { return it.col === col; }).sort(function (a, b) { return a.s - b.s || a.e - b.e; });
      var k = 0;
      while (k < list.length) {
        var cluster = [list[k]], cEnd = list[k].e;
        k += 1;
        while (k < list.length && list[k].s < cEnd) { cluster.push(list[k]); cEnd = Math.max(cEnd, list[k].e); k += 1; }
        var laneEnds = [];
        cluster.forEach(function (it) {
          var lane = 0;
          while (lane < laneEnds.length && laneEnds[lane] > it.s) lane += 1;
          laneEnds[lane] = it.e;
          it.lane = lane;
        });
        cluster.forEach(function (it) {
          it.lanes = laneEnds.length;
          if (it.kind === 'stay' || it.kind === 'alert') {
            it.ov = cluster.some(function (o) { return o !== it && (o.kind === 'stay' || o.kind === 'alert') && o.s < it.e && it.s < o.e; });
          }
        });
      }
    });

    var floating = occ.map(function () { return []; });
    var model = YViews.gridModel(ctx.rows, ctx.reviews, rooms, today, days);
    model.floating.forEach(function (list, i) {
      floating[i] = list.map(function (r) {
        return '確認中: ' + guestOf(r) + (r.guessNames && r.guessNames.length ? '（' + r.guessNames.join('・') + 'かもしれません）' : '');
      });
    });
    var yado = ctx.yado || { stop: [], reopen: [] };
    // 同じ予約の部屋は1つにまとめる（団体の7室で7つ並ばないように。12/9）
    var line = function (g) {
      var names = g.map(function (r) { return r.roomName || (byId[r.roomId] !== undefined ? rooms[byId[r.roomId]].name : ''); });
      var r = g[0];
      return (g.length > 1 ? g.length + '室（' + names.join('・') + '）' : names[0]) + ' ' + guestOf(r) + '（' + mdw(r.checkin) + '〜・' + channelOf(r.channel) + '）';
    };
    return {
      label: dates.length ? dates[0].label + '〜' + dates[dates.length - 1].label : '',
      rooms: rooms.map(function (r) {
        var hex = YViews.screenColor(r);
        return { name: r.name, capacity: r.capacity || '', color: hex, tint: YViews.tint(hex, 0.15) };
      }),
      dates: dates,
      free: free,
      bars: items,
      floating: floating,
      hasFloating: floating.some(function (l) { return l.length; }),
      // 右上の今日の数字。前の「泊まり」と「空き」は「予約 7/9室」で読めるので、置き換えた
      stats: { checkin: s.inToday.length, checkout: s.outToday.length, booked: free.length ? free[0].booked : 0, total: rooms.length,
        full: free.length ? free[0].full : false },
      banner: { stop: YViews.groupByBooking(yado.stop).map(line), reopen: YViews.groupByBooking(yado.reopen).map(line) }
    };
  }

  /**
   * 月のまとめの売上。画面に出す言葉と数だけにする。売上を出さないときは null。
   * 返り値: {state: 'ok'|'まだ'|'入れる前', current（今月か）, total（「1,234,000円」）, breakdown（「（予約サイト …円・電話など …円）」）,
   *   unit（1室1泊の単価の文。割れなければ空）, tou（棟ごとの文）, site（予約サイトごとの文）,
   *   files（「もとにした予約者一覧 4本」の文）, short（本数が設定より少ない。赤い字）, added（「12/3 に入れた分」）,
   *   counts: [数えなかった物の文], early（月末より前の一覧の文）, low（12月〜3月の注）, notes: [予約者一覧の知らせ]}
   */
  function salesView(s, current) {
    if (!s) return null;
    var Y = YReports;
    // 「月末より前に出した一覧」は今月のカードには出さない（今月の一覧はどれも月末より前なので。12/9 見直し）
    var v = { state: s.state, current: !!current, total: '', breakdown: '', unit: '', tou: '', site: '', files: '', short: false, added: '',
      counts: [], early: current ? '' : Y.earlyText(s), low: '', notes: [] };
    if (s.state === '入れる前') return v;
    if (s.state === 'ok') {
      v.total = Y.yenText(s.total) + '円';
      v.breakdown = '（予約サイト ' + Y.yenText(s.site) + '円・電話など ' + Y.yenText(s.phone) + '円）';
      v.unit = s.unitPrice === null || s.unitPrice === undefined ? '' : Y.yenText(s.unitPrice) + '円';
      v.tou = Y.touText(s);
      v.site = Y.siteText(s);
      v.short = !!s.short;
      v.files = 'もとにした予約者一覧 ' + s.files + '本' + (s.short ? '（いつもは' + s.expected + '本）' : '');
      v.added = addedText(s.fileDays);
      v.counts = Y.salesCounts(s);
      if (s.directRows) v.counts.push('予約者一覧の電話などの行 ' + s.directRows + '件（台帳の分で数えています）');
      if (s.noTimeRows) v.counts.push('予約番号も予約日の時刻もない行 ' + s.noTimeRows + '件（同じ予約でもまとめずに数えています）');
    }
    if (s.phoneLow) v.low = '入れる前に受けた予約は台帳にないので、稼働率と電話などの売上は低めに出ます。' + Y.startText(s);
    return v;
  }

  /** 使った一覧をドライブに入れた日（「12/3 に入れた分」。4日以上なら「12/3〜12/9 に入れた分」） */
  function addedText(fileDays) {
    var days = [];
    (fileDays || []).forEach(function (f) { if (YDates.isYmd(f.added) && days.indexOf(f.added) < 0) days.push(f.added); });
    days.sort();
    if (!days.length) return '';
    var list = days.length > 3 ? [mdShort(days[0]) + '〜' + mdShort(days[days.length - 1])] : days.map(mdShort);
    return list.join('・') + ' に入れた分';
  }

  /** targets: 設定の月ごとの目標（parseTargets の結果）。渡さなければ目標を出さない */
  function monthOf(rows, y, m, rooms, holidays, since, site, current, targets) {
    var mo = YReports.month(rows, y, m, rooms, holidays, since, site);
    var sales = viewSafe(mo.sales, current);
    var total = 0, direct = 0;
    var list = Object.keys(mo.byChannel).map(function (k) {
      var n = mo.byChannel[k];
      total += n;
      if (YLedger.isDirect(k)) direct += n;
      return { name: channelOf(k), count: n, direct: YLedger.isDirect(k) };
    }).sort(function (a, b) { return b.count - a.count; });
    list.forEach(function (c, i) {
      c.share = total ? Math.round(c.count / total * 100) : 0;
      c.color = MONTH_COLORS[i % MONTH_COLORS.length];
    });
    return {
      label: y + '年' + m + '月',
      roomNights: mo.roomNights,
      occupancy: mo.occupancy,
      personNights: mo.personNights,
      bookings: mo.bookings,
      channels: list,
      directCount: direct,
      directShare: total ? Math.round(direct / total * 100) : 0,
      weekend: mo.weekend.occupancy,
      weekday: mo.weekday.occupancy,
      holidaysKnown: mo.holidaysKnown,
      rooms: mo.rooms.map(function (r) { return { name: r.name, occupancy: r.occupancy, nights: r.nights }; }),
      unassigned: mo.unassigned,
      before: mo.before,
      startDay: mo.startDay ? mdShort(mo.startDay) : '',
      sales: sales,
      target: targetSafe(mo, sales ? mo.sales : null, rooms, targets, current, since),
      targetBad: ''
    };
  }

  // ---- 月ごとの目標 ----

  /** セルの値を行に分ける（null・数・日付でも止まらない） */
  function linesOf(v) {
    if (v === null || v === undefined) return [];
    return String(v).split(/\r\n|\r|\n/);
  }

  /** 読めない行の文に出す行（長い行は20字まで） */
  function cutLine(s) {
    s = String(s).replace(/^[\s　]+|[\s　]+$/g, '');
    return s.length > 20 ? s.slice(0, 20) + '…' : s;
  }

  /** 売上の目標の値（円の整数）。「6,000,000」「600万」「600万円」「6000000円」。1円以上10億円以下の整数だけ。読めなければ null */
  function salesTargetOf(s) {
    var m = /^[¥\\]?(\d+)(?:\.(\d+))?(万)?円?$/.exec(s.replace(/,/g, ''));
    if (!m) return null;
    var frac = (m[2] || '').replace(/0+$/, ''), n;
    if (m[3]) {
      if (frac.length > 4) return null;
      n = Number(m[1]) * 10000 + Number((frac + '0000').slice(0, 4));
    } else {
      if (frac) return null;
      n = Number(m[1]);
    }
    return n >= 1 && n <= 1000000000 ? n : null;
  }

  /**
   * 稼働率の目標の値（%）。「60」「60%」「55.5」。0 より大きく 100 以下。読めなければ null。
   * 小数1桁に丸める（画面の稼働率と同じ桁。「48.04」を目標に出す数と、届いたかを決める数をそろえる）
   */
  function occTargetOf(s) {
    var m = /^(\d+(?:\.\d+)?)%?$/.exec(s);
    if (!m) return null;
    var n = Number(m[1]);
    if (!(n > 0 && n <= 100)) return null;
    n = Math.round(n * 10) / 10;
    return n > 0 ? n : null;
  }

  /** 1行を読む。返り値: {empty（空の行・値の空）, month（1〜12。読めなければ 0）, value（読めなければ null）} */
  function targetLine(line, valueOf) {
    var s = YDates.nfkc(line).replace(/[\s　]+/g, '');
    if (!s) return { empty: true, month: 0, value: null };
    var mm = /^(\d{1,2})月?[=:](.*)$/.exec(s);
    var month = mm ? Number(mm[1]) : 0;
    if (!(month >= 1 && month <= 12)) return { empty: false, month: 0, value: null };
    if (mm[2] === '') return { empty: true, month: month, value: null };
    return { empty: false, month: month, value: valueOf(mm[2]) };
  }

  /**
   * 設定の月ごとの目標を読む。salesText は「月ごとの売上の目標（円）」、occText は「月ごとの稼働率の目標（%）」のセルの値。
   * 1行に「4月=6000000」の形。月は「4月」「4」「４月」「04月」、区切りは「=」「＝」「:」「：」。値の空の月は目標なし。
   * 読めない行（月か値が読めない・範囲の外・同じ月が2回）は bad に入れ、その月はその目標なし（同じ月が2回なら、どちらも使わない）。
   * 空の行と「4月=」だけの行は bad にしない。
   * 返り値: {byMonth: {1〜12: {sales: 円の整数か null, occ: % の数か null}}, bad: [「売上の目標の「4月=六百万」」の形の文]}
   */
  function parseTargets(salesText, occText) {
    var byMonth = {}, bad = [];
    for (var k = 1; k <= 12; k++) byMonth[k] = { sales: null, occ: null };
    [['sales', '売上の目標', salesText, salesTargetOf], ['occ', '稼働率の目標', occText, occTargetOf]].forEach(function (t) {
      var list = linesOf(t[2]).map(function (line) { var p = targetLine(line, t[3]); p.line = line; return p; })
        .filter(function (p) { return !p.empty; });
      // 月ごとの行の数（読めない値の行も数える。読めない行のある月は目標を出さない）
      var count = {}, broken = {};
      list.forEach(function (p) {
        if (!p.month) return;
        count[p.month] = (count[p.month] || 0) + 1;
        if (p.value === null) broken[p.month] = true;
      });
      list.forEach(function (p) {
        var where = t[1] + 'の「' + cutLine(p.line) + '」';
        if (!p.month || p.value === null) bad.push(where);
        else if (count[p.month] > 1) bad.push(where + '（同じ月が2つ）');
        else if (!broken[p.month]) byMonth[p.month][t[0]] = p.value;
      });
    });
    return { byMonth: byMonth, bad: bad };
  }

  /** 小数1桁のポイント（「7.0」） */
  function pointText(n) { return (Math.round(Math.abs(n) * 10) / 10).toFixed(1); }
  /** 棒の長さ（0〜100 の % の数。小数1桁） */
  function barPct(n) { return Math.max(0, Math.min(100, Math.round(n * 10) / 10)); }

  /** 稼働率の目標の行。current（今月）なら足りない室泊も出す */
  function occTargetRow(mo, roomCount, goal, current) {
    var diff = Math.round((goal - mo.occupancy) * 10) / 10;
    var text;
    if (diff > 0) {
      text = '目標まで あと ' + pointText(diff) + 'ポイント';
      if (current) {
        // 足りない室泊は、目標の室泊（切り上げ）からいまの室泊を引く
        var need = Math.ceil(goal * roomCount * mo.days / 100 - 1e-9) - mo.roomNights;
        text = 'いま入っている予約で。' + text + (need > 0 ? '（あと ' + need + '室泊）' : '');
      }
    } else if (diff < 0) {
      text = current ? 'いま入っている予約で、目標を ' + pointText(diff) + 'ポイント こえています' : '目標を ' + pointText(diff) + 'ポイント こえました';
    } else {
      text = current ? 'いま入っている予約で、目標に届いています' : '目標に届きました';
    }
    return {
      kind: 'occ', label: '稼働率', value: mo.occupancy + '%', goal: '目標 ' + goal + '%', text: text, wait: '',
      fill: barPct(mo.occupancy), mark: barPct(goal)
    };
  }

  /** 売上の目標の行。売上が「まだ」の月は、目標の額と、いつ出るかだけ */
  function salesTargetRow(s, m, goal, current) {
    var Y = YReports;
    var row = { kind: 'sales', label: '売上', value: '', goal: '目標 ' + Y.yenText(goal) + '円', text: '', wait: '', fill: 0, mark: 0 };
    if (s.state !== 'ok') {
      row.wait = 'まだ（' + (m === 12 ? 1 : m + 1) + '月のはじめに予約者一覧を入れたら出ます）';
      return row;
    }
    var total = Math.round(Number(s.total) || 0);
    // 目標の何%か（切り捨て。99.6% を 100% と出さない）
    var share = Math.floor(total * 100 / goal);
    row.value = Y.yenText(total) + '円';
    if (total < goal) row.text = '目標まで あと ' + Y.yenText(goal - total) + '円（目標の' + share + '%）';
    else if (total > goal) row.text = '目標を ' + Y.yenText(total - goal) + '円 ' + (current ? 'こえています' : 'こえました') + '（目標の' + share + '%）';
    else row.text = current ? '目標に届いています' : '目標に届きました';
    // 右の端は 目標と売上の大きい方 ÷ 0.9（目標の線が9割より右に行かない）
    var end = Math.max(goal, total) / 0.9;
    row.fill = barPct(total / end * 100);
    row.mark = barPct(goal / end * 100);
    return row;
  }

  /**
   * 月のまとめの目標。その月の目標（売上か稼働率）がなければ null。
   * 入れる前の月は null。入れた月は比べずに1行だけ（入れる前に受けた予約が台帳になく、低めに出るため）。
   * mo: YReports.month の結果。sales: 売上を出すときの mo.sales（出さないときは null。そのときは売上の行を出さない）。
   * since: 仕組みを入れた日。入れた月から3か月あと（1月〜3月）は、入れる前に受けた予約が台帳になく低めに出るので、枠の中にも書く。
   * 返り値: {note（入れた月の1行）, rows: [{kind: 'occ'|'sales', label, value, goal, text, wait（売上がまだの文）, fill, mark（棒の %）}],
   *   warn（予約者一覧の本数が少ない月の赤い字）, low（低めに出る月の文）, hint（下の注）}
   * 並びは、今月は稼働率→売上、先月は売上→稼働率
   */
  function targetOf(mo, sales, rooms, targets, current, since) {
    if (!targets || !targets.byMonth || mo.before) return null;
    var t = targets.byMonth[mo.m];
    if (!t) return null;
    var occ = typeof t.occ === 'number' && t.occ > 0 ? t.occ : null;
    // 売上を出さない設定のときは、売上の目標はないのと同じ
    var goal = typeof t.sales === 'number' && t.sales > 0 && sales ? t.sales : null;
    if (occ === null && goal === null) return null;
    if (mo.startDay) return { note: '入れた月（' + mdShort(mo.startDay) + 'から）なので、目標とは比べません', rows: [], warn: '', low: '', hint: '' };
    var roomCount = Array.isArray(rooms) ? rooms.length : (Number(rooms) || 0);
    var rows = [];
    if (occ !== null) rows.push(occTargetRow(mo, roomCount, occ, current));
    if (goal !== null) rows.push(salesTargetRow(sales, mo.m, goal, current));
    // 比べた数が少なめに出る月は、枠の中にも書く（同じカードの下の売上の段まで見なくても分かるように。売上を出さない設定でも）
    var salesShown = goal !== null && sales.state === 'ok';
    var warn = salesShown && sales.short ? '売上は予約者一覧 ' + sales.files + '本の分です（いつもは' + sales.expected + '本）' : '';
    var what = [occ !== null ? '稼働率' : '', salesShown ? '電話などの売上' : ''].filter(function (x) { return x; }).join('と');
    var low = what && YReports.phoneLowMonth(mo.y, mo.m, since) ? '入れる前に受けた予約は台帳にないので、' + what + 'は低めに出ます' : '';
    if (!current) rows.reverse();
    var bars = rows.some(function (r) { return !r.wait; });
    var hint = current ? (bars ? '縦の線が目標です' : '') : (bars ? '縦の線が目標です。' : '') + '目標は設定のシートに月ごとに入れます';
    return { note: '', rows: rows, warn: warn, low: low, hint: hint };
  }

  /** 目標の所で止まっても、月のまとめは目標なしで出す */
  function targetSafe(mo, sales, rooms, targets, current, since) {
    try {
      return targetOf(mo, sales, rooms, targets, current, since);
    } catch (e) {
      return null;
    }
  }

  /** 設定の目標の読めない行の文（今月のカードに赤い字で出す。多いときは3行まで） */
  function targetBadText(targets) {
    var bad = targets && Array.isArray(targets.bad) ? targets.bad.filter(function (b) { return typeof b === 'string' && b; }) : [];
    if (!bad.length) return '';
    return '設定の目標に読めない行があります: ' + bad.slice(0, 3).join('・') + (bad.length > 3 ? '・ほか' + (bad.length - 3) + '行' : '');
  }

  /** 売上の段で止まっても、画面は売上の段なしで出す（12/9 見直し） */
  function viewSafe(s, current) {
    try {
      return salesView(s, current);
    } catch (e) {
      return null;
    }
  }

  /** 月ごとの売上の一覧の1行（言葉と数だけ）。names は列の棟の名前 */
  function salesRow(s, names) {
    if (!s) return null;
    var Y = YReports;
    var row = { state: s.state, short: !!s.short, files: s.short ? s.files + '本（いつもは' + s.expected + '本）' : '' };
    if (s.state !== 'ok') return row;
    var by = {};
    (s.byTou || []).forEach(function (t) { by[t.name] = t.amount; });
    row.total = Y.yenText(s.total);
    row.unit = s.unitPrice === null || s.unitPrice === undefined ? '—' : Y.yenText(s.unitPrice);
    row.phone = Y.yenText(s.phone);
    row.tous = names.map(function (n) { return Y.yenText(by[n] || 0); });
    row.unknownTou = Y.yenText(s.unknownTou ? s.unknownTou.amount : 0);
    return row;
  }

  function mdShort(ymd) {
    var p = YDates.parse(ymd);
    return p ? p.m + '/' + p.d : '';
  }

  /**
   * 月ごとの稼働率の一覧（棟ごと・月ごと）。
   * 入れた月から今月まで、新しい方の13か月（前の年の同じ月と並ぶ）。古い月が上。入れた月は入れた日から数える。
   * 入れた日が分からないとき（テストなど）は、先月と今月だけ。今月は、いま入っている予約の分。
   * 売上を渡したとき（ctx.sales）は、同じ月の売上も行に入れる（月ごとの売上の一覧。12/9）。列の棟は touNames
   */
  function monthListOf(ctx, p) {
    var since = YDates.isYmd(ctx.since) ? ctx.since : '';
    var cur = p.y * 12 + (p.m - 1);
    var sp = since ? YDates.parse(since) : null;
    var start = Math.max(sp ? sp.y * 12 + (sp.m - 1) : cur - 1, cur - 12);
    var rows = [], sales = [];
    for (var i = start; i <= cur; i++) {
      var y = Math.floor(i / 12), m = i % 12 + 1;
      var mo = YReports.month(ctx.rows, y, m, ctx.rooms, ctx.holidays, since, ctx.sales ? YReports.siteOf(ctx.sales, y, m) : undefined);
      if (mo.before) continue;
      rows.push({
        label: y + '年' + m + '月', startDay: mo.startDay ? mdShort(mo.startDay) : '', current: i === cur,
        occupancy: mo.occupancy, weekend: mo.weekend.occupancy, weekday: mo.weekday.occupancy,
        roomNights: mo.roomNights, rooms: mo.rooms.map(function (r) { return r.occupancy; })
      });
      sales.push(mo.sales);
    }
    // 列の棟は部屋シートの順。部屋シートにない名前（名前を変えたときなど）があれば後ろに足す
    var names = [];
    try {
      names = ctx.sales ? YReports.touNames(ctx.rooms) : [];
      sales.forEach(function (s) {
        ((s && s.state === 'ok' && s.byTou) || []).forEach(function (t) { if (names.indexOf(t.name) < 0) names.push(t.name); });
      });
      rows.forEach(function (r, k) { r.sales = salesRow(sales[k], names); });
    } catch (e) {
      // 売上の所で止まっても、稼働率の一覧は売上なしで出す（12/9 見直し）
      names = [];
      sales = sales.map(function () { return null; });
      rows.forEach(function (r) { r.sales = null; });
    }
    return {
      names: ctx.rooms.map(function (r) { return r.name; }),
      rows: rows,
      since: since ? mdShort(since) : '',
      // 入れた月が一覧にある間は「入れる前に受けた予約は台帳にない」と書く
      sinceInList: !!sp && sp.y * 12 + (sp.m - 1) >= start,
      holidaysKnown: ctx.holidays !== null && ctx.holidays !== undefined,
      // 月ごとの売上の一覧の列（売上を出さないときは空）と、出せる月が1つでもあるか
      salesNames: names,
      hasSales: sales.some(function (s) { return !!s && s.state === 'ok'; })
    };
  }

  /** 【要確認】の詳しい行は、理由の文（内部の記号を含むことがある）ではなく、お名前と日付にする */
  function reviewLine(r) {
    var d = YDates.looseYmd(r.checkin);
    return guestOf(r) + (YDates.isYmd(d) ? ' ' + md(d) + 'から' : '');
  }

  /** 台帳の読めない行の文（画面用。毎朝の一覧の文とは別にする） */
  function problemText(p) {
    var who = nameOf(p.guest);
    var where = '台帳の' + (p.row ? p.row + '行目' : 'ある行') + '（' + who + '）';
    if (p.kind === 'room') return where + 'の部屋番号「' + (p.roomId || '') + '」が部屋シートにありません。この予約は、空きの数では「確認中」に数えています';
    if (p.kind === 'status') return where + 'の「状態」が「確定」「取消」になっていません。カレンダーの予定は残しています。空きの数では「確認中」に数えています';
    return where + 'の日付が読めません。カレンダーの予定は残していますが、稼働表には出ていません';
  }

  /**
   * 画面用のまとめ。
   * ctx: {today, builtAt, innName, rows, reviews, rooms, yado: {stop, reopen}, holidays: [日付], ledgerProblems, pendingRetries, days,
   *       since: 仕組みを入れた日（YYYY-MM-DD。月のまとめの入れた月と、月ごとの一覧の始まり）,
   *       sales: 月ごとの予約サイトの分（{'YYYY-MM': YSales.monthOf の結果} か並び。渡さなければ売上を出さない。12/9）,
   *       salesNotes: [予約者一覧の知らせの文（読めない一覧・共有など）], links: {…, salesFolder: 予約者一覧のフォルダの URL},
   *       targets: 設定の月ごとの目標（parseTargets の結果。渡さなければ目標を出さない）}
   */
  function snapshot(ctx) {
    var byId = {};
    ctx.rooms.forEach(function (r) { byId[r.id] = r; });
    var days = ctx.days || 90;
    var s = YReports.todaySummary(ctx.rows, ctx.today);
    var overlaps = YViews.findOverlaps(ctx.rows, byId);
    var open = (ctx.reviews || []).filter(function (r) { return !r.done; });

    var checks = [];
    (ctx.ledgerProblems || []).forEach(function (p) {
      checks.push({ level: 'alert', text: problemText(p), link: 'ledger' });
    });
    // 読めるけれど確かめてほしい行（12/19。毎朝のメールの「すること」と同じ言葉）
    (ctx.ledgerDoubts || []).forEach(function (p) {
      checks.push({ level: 'alert', text: p.message + ' → ' + p.todo, link: 'ledger' });
    });
    if (ctx.akiProblem) {
      checks.push({ level: 'alert', text: '空きのカレンダーが新しくなっていません（' + ctx.akiProblem + '）。空きの数は、この画面の稼働表で見てください' });
    }
    if (ctx.pendingRetries) {
      checks.push({ level: 'alert', text: 'まだ読めていない予約のメールが' + ctx.pendingRetries + '通あります。自動で読み直しています（見出しの AI の状態が赤いときは、そちらを確かめてください）' });
    }
    if (open.length) {
      checks.push({
        level: 'warn', text: '【要確認】が' + open.length + '件あります。直して「' + YReview.W.register + '」に✓を付けると台帳に入ります（入れなくてよいものは「' + YReview.W.dismiss + '」に✓）', link: 'review',
        detail: open.slice(0, 5).map(reviewLine).concat(open.length > 5 ? ['ほか' + (open.length - 5) + '件'] : [])
      });
    }
    var lastShown = YDates.addDays(ctx.today, 29);
    overlaps.filter(function (o) { return o.to > ctx.today; }).forEach(function (o) {
      var n = YDates.diffDays(o.from, o.to);
      checks.push({
        level: 'alert', link: 'grid',
        text: '同じ部屋・同じ日に予約が2件: ' + o.roomName + ' ' + md(o.from) + (n > 1 ? 'から' + n + '泊' : '') + '　' +
          YViews.overlapGuest(o, 0) + ' と ' + YViews.overlapGuest(o, 1) + (o.sameGuest ? YViews.SAME_GUEST_NOTE : '') +
          (o.from > lastShown ? '（稼働表は「60日」「90日」にすると見えます）' : ''),
        // 予約元とすること（12/15。毎朝のメール・紙と同じ言葉）
        detail: ['予約の担当の方が、' + YViews.OVERLAP_TODO + '（手順は【重なり】のメールにあります）']
      });
    });
    var yado = ctx.yado || { stop: [], reopen: [] };
    // 件数は予約の数（団体の7室は1件。12/9）
    if (yado.stop.length) {
      checks.push({ level: 'warn', link: 'grid', text: '宿研の在庫を止めていない予約が' + YViews.groupByBooking(yado.stop).length + '件あります（稼働表の赤い点線の帯）。止めたら台帳の「宿研を止めた」に✓を付けてください' });
    }
    if (yado.reopen.length) {
      checks.push({ level: 'warn', link: 'grid', text: '取り消しで宿研の在庫を戻していない予約が' + YViews.groupByBooking(yado.reopen).length + '件あります（稼働表の斜線の帯）。戻したら台帳の「宿研を戻した」に✓を付けてください' });
    }

    var p = YDates.parse(ctx.today);
    var ly = p.m === 1 ? p.y - 1 : p.y, lm = p.m === 1 ? 12 : p.m - 1;
    var siteFor = function (y, m) { return ctx.sales ? YReports.siteOf(ctx.sales, y, m) : undefined; };
    var months = [monthOf(ctx.rows, p.y, p.m, ctx.rooms, ctx.holidays, ctx.since, siteFor(p.y, p.m), true, ctx.targets),
      monthOf(ctx.rows, ly, lm, ctx.rooms, ctx.holidays, ctx.since, siteFor(ly, lm), false, ctx.targets)];
    // 設定の目標の読めない行は、目標のない月でも今月のカードに出す
    try { months[0].targetBad = targetBadText(ctx.targets); } catch (e) { months[0].targetBad = ''; }
    // 予約者一覧の知らせは先月のカードの売上の段に出す（先月が入れる前の月なら今月のカード）
    var noteTo = months[1].sales && months[1].sales.state !== '入れる前' ? months[1].sales : months[0].sales;
    if (noteTo) {
      // 文字の物だけ（null・数・オブジェクトは出さない。12/9 見直し。メールと同じ）
      noteTo.notes = YReports.noteLines(ctx.salesNotes);
    }
    return {
      version: VERSION,
      builtAt: ctx.builtAt,
      innName: ctx.innName || '',
      links: ctx.links || {},
      today: { ymd: ctx.today, label: longLabel(ctx.today) },
      tomorrow: { ymd: s.tomorrow, label: longLabel(s.tomorrow) },
      checks: checks,
      reviewCount: open.length,
      todayBox: {
        checkins: s.inToday.map(function (r) { return stayItem(r, byId, s.inToday); }),
        checkouts: s.outToday.map(function (r) { return { room: roomOf(r, byId), guest: guestOf(r) }; }),
        breakfastToday: s.bfToday.count,
        breakfastTomorrow: s.bfTomorrow.count,
        busy: s.busy,
        tomorrow: s.inTomorrow.map(function (r) { return stayItem(r, byId, s.inTomorrow); })
      },
      grid: boardOf({ rows: ctx.rows, reviews: ctx.reviews, rooms: ctx.rooms, today: ctx.today, days: days, holidays: ctx.holidays, yado: yado }, s),
      months: months,
      monthList: monthListOf(ctx, p)
    };
  }

  /**
   * 画面に出る項目だけの目印。台帳を手で直したとき（「在庫を止めた」の✓など）も、これが変われば作り直す。
   * メモなど画面に出ない項目は入れない。
   * 金額と「元」は売上の電話などに使う（料金だけ直したときも作り直す。12/9）。extra.sales は売上を読んだ時刻と知らせの印（GAS の側が作る）。
   * extra.targets は設定の月ごとの目標の印（目標だけを書き換えたときも作り直す）
   */
  function fingerprint(rows, reviews, pending, extra) {
    var parts = rows.map(function (r) {
      return [r.key, r._row, r.status, r.checkin, r.checkout, r.roomId, r.roomName, r.guest, r.adults, r.children, r.breakfast,
        r.checkinTime, r.nights, r.stockClosed, r.stockReopened, r.flags, r.channel, r.requests, r.amount, r.source].join('\u0001');
    });
    (reviews || []).forEach(function (r) {
      parts.push(['要確認', r.key, r.done, r.register, r.dismiss, r.roomIds, r.checkin, r.checkout, r.nights, r.guest].join('\u0001'));
    });
    parts.push('やり直し' + (pending || 0));
    if (extra) parts.push('部屋' + extra.rooms, '宿' + extra.inn, '祝日' + (extra.holidays || ''), '空き' + (extra.aki || ''), '売上' + (extra.sales || ''), '目標' + (extra.targets || ''));
    return YLedger.shortHash(parts.join('\u0002'));
  }

  return { VERSION: VERSION, snapshot: snapshot, fingerprint: fingerprint, parseTargets: parseTargets, md: md, longLabel: longLabel };
})();
