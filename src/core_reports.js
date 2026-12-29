/**
 * 毎朝の一覧と、週・月の集計（GAS の機能を使わない部分）。
 * 毎朝の一覧は、スタッフが見る1枚（印刷用）と、知らせ先へのメールの両方に使う。
 */
var YReports = (function () {
  function md(ymd) {
    var p = YDates.parse(ymd);
    return p ? p.m + '/' + p.d + '(' + YDates.weekdayJa(ymd) + ')' : '';
  }
  function people(r) {
    var a = Number(r.adults) || 0, c = Number(r.children) || 0;
    return a + c;
  }
  function byTime(a, b) {
    var x = a.checkinTime || '99:99', y = b.checkinTime || '99:99';
    return x < y ? -1 : x > y ? 1 : String(a.roomId) < String(b.roomId) ? -1 : 1;
  }
  function active(rows) {
    return rows.filter(function (r) { return YViews.normStatus(r.status) === '確定' && YDates.isYmd(r.checkin) && YDates.isYmd(r.checkout); });
  }
  function staying(rows, night) {
    return active(rows).filter(function (r) { return r.checkin <= night && night < r.checkout; });
  }
  function nightsWithin(r, from, toExclusive) {
    var a = r.checkin > from ? r.checkin : from;
    var b = r.checkout < toExclusive ? r.checkout : toExclusive;
    var n = YDates.diffDays(a, b);
    return n > 0 ? n : 0;
  }

  /**
   * list: 合計の入っている部屋を探す行（2部屋以上の予約のほかの部屋は「人数は暁に合計」と書く。12/9 団体）。
   * mark: 変更の印（「12/3 に予約サイトから変更: 大人 4→5」。なければ付けない。12/15）
   */
  function checkinLine(r, list, mark) {
    var parts = [r.checkinTime || '--:--', r.roomName || r.roomId, (r.guest || '氏名?') + '様', YViews.peopleText(r, YViews.leadOf(r, list)), YViews.breakfastText(r.breakfast)];
    if (Number(r.nights) >= 2) parts.push('★' + r.nights + '泊');
    var shown = YViews.flagsShown(r);
    if (shown) parts.push('［' + shown + '］');
    var s = parts.join(' ');
    if (r.requests) s += '（要望: ' + String(r.requests).slice(0, 40) + '）';
    if (mark) s += '［' + mark + '］';
    return s;
  }

  // ---- 変更の印（12/15） ----
  // 前の朝の一覧のあとに、変更のメールやフォームで仕組みが台帳を直した予約に印を付ける（「履歴」シートの行から作る）。
  // 仮想試験運用の役4人が、前の朝の一覧の「大人4」が次の朝に「大人5」になったのを見て、変更が入ったのか間違いなのかを迷った。
  // 人が台帳を手で直した分は履歴に残らないので、印は出ない。
  // 一覧と紙に出ている項目だけを印にする（金額・電話・予約番号・印・状態・プランは出さない）
  var MARK_FIELDS = ['guest', 'checkin', 'checkinTime', 'checkout', 'nights', 'roomId', 'adults', 'children', 'breakfast', 'requests'];
  var MARK_WORDS = { '時刻': 'チェックインの時刻' };

  /**
   * 履歴の「内容」（「大人 4→5、金額 30000→36000」）から、一覧に出ている項目の変わり方だけを取り出す。
   * 項目の名前（YLedger.LABELS）で区切るので、名前のない文（「人数を1行目の合計にまとめた」など）と、出さない項目は入らない。
   * 日付は「12/4」の形、空の欄は「空欄」と書く
   */
  function changeParts(detail) {
    var s = String(detail === null || detail === undefined ? '' : detail);
    var L = YLedger.LABELS;
    var all = Object.keys(L).map(function (f) { return L[f]; }).sort(function (x, y) { return y.length - x.length; });
    var show = MARK_FIELDS.map(function (f) { return L[f]; });
    var re = new RegExp('(?:^|、)(' + all.join('|') + ') ', 'g');
    var cuts = [], m;
    while ((m = re.exec(s)) !== null) cuts.push({ at: m.index + (s.charAt(m.index) === '、' ? 1 : 0), label: m[1] });
    var out = [];
    cuts.forEach(function (c, i) {
      var part = s.slice(c.at, i + 1 < cuts.length ? cuts[i + 1].at - 1 : s.length);
      if (show.indexOf(c.label) < 0 || part.indexOf('→') < 0) return;
      var body = part.slice(c.label.length + 1).replace(/（空）/g, '空欄')
        .replace(/(\d{4})-(\d{2})-(\d{2})/g, function (x, y, mo, d) { return Number(mo) + '/' + Number(d); });
      out.push((MARK_WORDS[c.label] || c.label) + ' ' + (body.length > 50 ? body.slice(0, 50) + '…' : body));
    });
    return out;
  }

  /**
   * 変更の印の元。changes: 履歴の行（[{time, key, action, detail, source}]。前の朝の一覧よりあとの分）。
   * 返り値: {予約キー: [{day: '12/3', parts: ['大人 4→5'], form: フォームからか}]}。一覧に出ている項目が変わっていない行は入れない
   */
  function changeMarks(changes) {
    var out = {};
    (Array.isArray(changes) ? changes : []).forEach(function (c) {
      if (!isObj(c) || c.action !== '変更' || !c.key) return;
      var parts = changeParts(c.detail);
      if (!parts.length) return;
      (out[c.key] = out[c.key] || []).push({
        day: mdShort(String(c.time || '').slice(0, 10)), parts: parts, form: String(c.source || '').indexOf('FORM-') === 0
      });
    });
    return out;
  }

  /** 行の終わりに付ける印の文（「12/3 に予約サイトから変更: 大人 4→5」。同じ予約が2回変わっていれば「 ／ 」でつなぐ） */
  function markText(list, row) {
    return (list || []).map(function (m) {
      var how = m.form ? 'フォームで' : YLedger.isDirect(row.channel) ? 'メールで' : '予約サイトから';
      return (m.day ? m.day + ' に' : '') + how + '変更: ' + m.parts.join('、');
    }).join(' ／ ');
  }

  /**
   * 変更の印の起点（どの時刻よりあとの変更に印を付けるか。12/15）。
   * stored: 前に覚えた物 {day, from, made}。その日の2通目（送り直し）は、1通目と同じ起点を使う（印が消えないように）。
   * 次の日は、前の日の1通目を作った時刻から（送り直しの時刻からにすると、1通目の紙と比べた変わり方が抜ける）。
   * 返り値: {from: 起点（空なら印を付けない）, next: 覚える物（変えないときは null）}
   */
  function markBase(stored, today, lastMorning, now) {
    var mb = isObj(stored) ? stored : null;
    // 同じ日の2通目からは、1通目と同じ起点（前の朝の一覧がなかった日は、その日の1通目を作った時刻から）
    if (mb && mb.day === today) return { from: String(mb.from || mb.made || ''), next: null };
    // 前の朝の一覧が一度もないとき（入れた日の最初の朝）は、比べる相手がないので印を付けない（起点は空）
    var from = String((mb && mb.made) || lastMorning || '');
    return { from: from, next: { day: today, from: from, made: now } };
  }

  // 読み飛ばしたメールの種類の言い方（処理ログの「結果」→ 毎朝の一覧の言葉。12/15）
  var SKIP_LABEL = { '読み飛ばし': '台帳と同じ内容', '自分のメール': '自分のアドレスから', '古いので読まない': '30日より前のメール' };
  function skipLabel(result) { return SKIP_LABEL[result] || String(result || ''); }

  /**
   * 朝食の人数と内訳（「暁 2、若草 3」）。2部屋以上の予約で人数を1つ目の部屋に合計した物は、1つにまとめる（「暁ほか6室 14」。12/9 団体。
   * 前は「朝霧 0、若草 0…」と部屋の数だけ並んだ）
   */
  function breakfastCount(list) {
    var n = 0, rooms = [];
    YViews.groupByBooking(list.filter(function (r) { return r.breakfast === 'あり'; })).forEach(function (g) {
      var rest = g.filter(function (r) { return YViews.restRow(r); });
      var lead = g.filter(function (r) { return !YViews.restRow(r); });
      lead.forEach(function (r, i) {
        n += people(r);
        rooms.push((r.roomName || r.roomId) + (i === 0 && rest.length ? 'ほか' + rest.length + '室' : '') + ' ' + people(r));
      });
      if (!lead.length) rest.forEach(function (r) { rooms.push((r.roomName || r.roomId) + ' ?'); });
    });
    return { count: n, detail: rooms.join('、') };
  }

  function busyHours(list) {
    var byHour = {};
    list.forEach(function (r) {
      if (!r.checkinTime) return;
      var h = String(r.checkinTime).slice(0, 2);
      byHour[h] = (byHour[h] || 0) + 1;
    });
    return Object.keys(byHour).filter(function (h) { return byHour[h] >= 3; }).sort().map(function (h) {
      return Number(h) + '時台に' + byHour[h] + '組のチェックインが重なります';
    });
  }

  /** 週の集計（延べ人泊・組数・消耗品の目安） */
  function week(rows, mondayYmd, consumables) {
    var end = YDates.addDays(mondayYmd, 7);
    var personNights = 0, groups = 0, roomNights = 0;
    active(rows).forEach(function (r) {
      var n = nightsWithin(r, mondayYmd, end);
      personNights += n * people(r);
      roomNights += n;
      if (r.checkin >= mondayYmd && r.checkin < end) groups += 1;
    });
    var items = (consumables || []).map(function (c) {
      var q = (Number(c.perGroup) || 0) * groups + (Number(c.perPersonNight) || 0) * personNights;
      return { name: c.name, qty: Math.ceil(q), unit: c.unit || '' };
    }).filter(function (x) { return x.qty > 0; });
    return { from: mondayYmd, to: YDates.addDays(mondayYmd, 6), personNights: personNights, groups: groups, roomNights: roomNights, items: items };
  }

  /**
   * 月の範囲（稼働率の月の集計と、予約者一覧の売上で同じ決め方を使う。12/9）。
   * since: 仕組みを入れた日（YYYY-MM-DD）。入れた月は入れた日から数える。入れる前の月は before が true。
   * 返り値: {first: 月の1日, end: 翌月1日（含まない）, from: 数え始める日, days: 数える日数, before, startDay: 入れた月なら入れた日（ほかは空）}
   */
  function monthRange(y, m, since) {
    var first = YDates.ymd(y, m, 1);
    var end = YDates.addDays(first, YDates.daysInMonth(y, m));
    var begin = YDates.isYmd(since) && since > first ? since : first;
    var before = begin >= end;
    var from = before ? end : begin;
    return { first: first, end: end, from: from, days: YDates.diffDays(from, end), before: before, startDay: !before && from !== first ? from : '' };
  }

  /**
   * 月の集計（宿泊数・稼働率・経路別・予約時の金額。部屋の一覧を渡すと棟ごと、祝日も渡すと土日祝と平日も）。
   * rooms: 部屋の一覧（[{id, name}]）。部屋の数だけを渡す前の呼び方も使える（そのときは棟ごとが空）。
   * holidays: 祝日の日付の一覧。null と undefined は「読めなかった」とみなし、土日だけで分ける（holidaysKnown が false）。
   * 室泊は、部屋の分かる行は同じ部屋・同じ夜を1つに数える（同じ予約の知らせが2通で行が重なっても、稼働率が100%を超えない）。
   * 部屋の分からない行はそのまま数え、unassigned にも足す。部屋は、空きのまとめと同じく部屋番号か「部屋」の欄の名前で見る。
   * 土日祝は、泊まる日（その夜の日付）が土・日・祝日の夜。
   * since: 仕組みを入れた日（YYYY-MM-DD）。入れた月は入れた日から数え（その前の夜は台帳にない）、startDay にその日を返す。
   * 入れる前の月は before が true で、数は0（12/7 夜。月ごとの一覧を足したとき）。渡さなければ前のまま月の全部を数える。
   * site: 予約サイトの分（YSales.monthOf の結果。12/9）。渡すと台帳の電話などを足して sales に売上を返す（形は salesOf）。
   * 渡さなければ sales は null（売上を出さない）。
   */
  function month(rows, y, m, rooms, holidays, since, site) {
    var list = Array.isArray(rooms) ? rooms : null;
    var roomCount = list ? list.length : (Number(rooms) || 0);
    var range = monthRange(y, m, since);
    var first = range.first, end = range.end, before = range.before, from = range.from, days = range.days;
    var hol = {};
    (holidays || []).forEach(function (d) { hol[d] = true; });
    function offDay(d) { var w = YDates.weekday(d); return w === 0 || w === 6 || !!hol[d]; }
    var offDays = 0;
    for (var i = 0; i < days; i++) if (offDay(YDates.addDays(from, i))) offDays += 1;
    var byId = {}, byName = {};
    (list || []).forEach(function (r) { byId[r.id] = r; byName[String(r.name).trim()] = r.id; });
    var roomNights = 0, personNights = 0, amount = 0, byChannel = {}, bookings = {};
    var seen = {}, perRoom = {}, unassigned = 0, offNights = 0;
    active(rows).forEach(function (r) {
      var n = nightsWithin(r, from, end);
      personNights += n * people(r);
      var id = list ? (byId[r.roomId] ? r.roomId : (byName[String(r.roomName || '').trim()] || '')) : '';
      var start = r.checkin > from ? r.checkin : from;
      for (var k = 0; k < n; k++) {
        var d = YDates.addDays(start, k);
        if (id) {
          if (seen[id + '|' + d]) continue;
          seen[id + '|' + d] = true;
          perRoom[id] = (perRoom[id] || 0) + 1;
        } else if (list) {
          unassigned += 1;
        }
        roomNights += 1;
        if (offDay(d)) offNights += 1;
      }
      if (r.checkin >= from && r.checkin < end) {
        var bk = String(r.key).split('#')[0];
        if (!bookings[bk]) {
          bookings[bk] = true;
          byChannel[r.channel || '不明'] = (byChannel[r.channel || '不明'] || 0) + 1;
        }
        // 「12,000」のような文字の額も読む（前は黙って0になっていた。12/9）
        var a = YSales.yen(r.amount);
        if (a !== null) amount += a;
      }
    });
    function pct(n, cap) { return cap ? Math.round(n / cap * 1000) / 10 : 0; }
    return {
      y: y, m: m, roomNights: roomNights, personNights: personNights,
      occupancy: pct(roomNights, roomCount * days),
      byChannel: byChannel, bookings: Object.keys(bookings).length, amount: amount,
      rooms: (list || []).map(function (r) {
        var c = perRoom[r.id] || 0;
        return { id: r.id, name: r.name, nights: c, occupancy: pct(c, days) };
      }),
      unassigned: unassigned,
      // 土日祝（土・日・祝日の夜）と平日
      weekend: { days: offDays, nights: offNights, occupancy: pct(offNights, roomCount * offDays) },
      weekday: { days: days - offDays, nights: roomNights - offNights, occupancy: pct(roomNights - offNights, roomCount * (days - offDays)) },
      holidaysKnown: holidays !== null && holidays !== undefined,
      // 入れた月なら数え始めた日（入れた日）。入れる前の月は before
      days: days, before: before, startDay: !before && from !== first ? from : '',
      sales: site === undefined || site === null ? null : salesSafe(rows, range, list, byId, byName, site, since)
    };
  }

  /** 売上の計算が止まっても、月のまとめ・毎朝のメール・画面は止めない（売上なしで続ける。12/9 見直し） */
  function salesSafe(rows, range, list, byId, byName, site, since) {
    try {
      return salesOf(rows, range, list, byId, byName, site, since);
    } catch (e) {
      return null;
    }
  }

  // ---- 売上 ----

  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
  /** 並びの中の形の正しい物だけ（プロパティから読んだ値が崩れていても止まらないように） */
  function listOf(v) { return Array.isArray(v) ? v.filter(isObj) : []; }
  /** 名前などの文字（文字と数だけ。オブジェクトなどは空にして「[object Object]」を出さない） */
  function textOf(v) { return typeof v === 'string' ? v : typeof v === 'number' && isFinite(v) ? String(v) : ''; }

  /**
   * 予約サイトの分（プロパティに書いた月の数）の形をそろえる。崩れた所は空にする（12/9 見直し）。
   * 並びでない・中に null がある・状態が知らない言葉、などでも止まらない
   */
  function cleanSite(site) {
    var s = isObj(site) ? site : {};
    var ut = isObj(s.unknownTou) ? s.unknownTou : {};
    var unknown = { amount: num(ut.amount), count: num(ut.count) };
    var byTou = [];
    listOf(s.byTou).forEach(function (x) {
      var name = textOf(x.name).trim();
      // 名前のない棟の額は「棟が分からない」に入れる（棟ごとを足すと売上になるように）
      if (name) byTou.push({ name: name, amount: num(x.amount), count: num(x.count) });
      else { unknown.amount += num(x.amount); unknown.count += num(x.count); }
    });
    return {
      state: s.state === 'ok' || s.state === '入れる前' ? s.state : 'まだ',
      sales: num(s.sales), roomNights: num(s.roomNights),
      bySite: listOf(s.bySite).map(function (x) { return { name: textOf(x.name).trim() || 'サイト名なし', amount: num(x.amount), count: num(x.count) }; }),
      byTou: byTou, unknownTou: unknown,
      files: num(s.files), expected: num(s.expected), short: !!s.short,
      fileDays: listOf(s.fileDays).map(function (f) { return { issued: textOf(f.issued), added: textOf(f.added) }; }),
      earlyFiles: num(s.earlyFiles), badRows: num(s.badRows), unknownStatus: num(s.unknownStatus),
      directRows: num(s.directRows), noTimeRows: num(s.noTimeRows)
    };
  }

  /** 金額の文字（「1,234,000」。円は付けない） */
  function yenText(n) {
    return String(Math.round(num(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  /** 棟の並び（部屋シートの順。しおⅠ・Ⅱは「しお」1つ）。返り値: {tous: [{name, ids}], touOfId: {部屋番号: 棟}} */
  function tousOf(list) {
    if (!list || !list.length) return { tous: [], touOfId: {} };
    var reader = YSales.readerOf(list, '');
    return { tous: reader.tous.map(function (t) { return { name: t.name, ids: t.ids.slice() }; }), touOfId: reader.touOfId };
  }

  /** 棟の名前だけ（月ごとの売上の一覧の列） */
  function touNames(list) { return tousOf(list).tous.map(function (t) { return t.name; }); }

  // 電話などに数える経路（フォームから入った行は経路にかかわらず数える）
  var PHONE_CHANNELS = ['電話', 'FAX', 'メール直接', '手入力'];

  /**
   * 台帳の行が売上のどこに入るか。'phone'（電話など）・'unknown'（経路が分からない。売上に入れず件数を出す）・'site'（予約サイト。宿研の一覧で数える）。
   * 経路が空か「メール」の行は、AI が予約サイトを読めなかったメールの予約のことがあり、宿研の一覧と重複するので数えない
   */
  function channelKind(r) {
    if (String(r.source || '').indexOf('FORM-') === 0) return 'phone';
    var ch = YDates.nfkc(r.channel).replace(/[\s　]+/g, '').toUpperCase();
    if (PHONE_CHANNELS.indexOf(ch) >= 0) return 'phone';
    return YLedger.isDirect(r.channel) ? 'unknown' : 'site';
  }

  /** 入れた月から3か月あとまでか（入れる前に受けた電話などの予約が台帳にないので、電話などの売上が低めに出る月。12月〜3月） */
  function phoneLowMonth(y, m, since) {
    var sp = YDates.isYmd(since) ? YDates.parse(since) : null;
    if (!sp) return false;
    var k = (y * 12 + m - 1) - (sp.y * 12 + sp.m - 1);
    return k >= 0 && k <= 3;
  }

  /**
   * 月の売上。予約サイトの分（site。YSales.monthOf の結果）に、台帳の電話などを足す。
   * 電話などは、台帳の確定の行のうち、フォームから入った行（「元」が FORM- で始まる）と、経路が 電話・FAX・メール直接・手入力 の行。
   * チェックインの月に入れる。同じ予約（予約キーの「#」より前が同じ）の行は1つの予約として数える。金額は YSales.yen で読む。
   * 料金が空の予約は「料金の入っていない電話など」、数字で読めない予約は「料金が数字で読めない電話など」に数え、売上にも単価にも入れない。
   * 1室1泊の単価は、料金の分かる予約だけで割る（その予約の空や0の行も室泊に入れる。1つ目の部屋に合計を入れた2部屋の予約のため）。
   * 返り値: {state: 'ok'|'まだ'|'入れる前', total, site, phone, roomNights（単価の分母）, unitPrice（割れなければ null）,
   *   byTou: [{name, amount, count}]（部屋シートの順）, unknownTou: {amount, count}, bySite: [{name, amount, count}],
   *   files, expected, short, fileDays, earlyFiles, badRows, unknownStatus, directRows, noTimeRows（予約サイトの分の数）,
   *   phoneCount, unpriced, unreadable, unknownChannel, startDay, phoneLow（12月〜3月の注を出すか）}
   */
  function salesOf(rows, range, list, byId, byName, site, since) {
    site = cleanSite(site);
    var p = YDates.parse(range.first);
    var state = range.before ? '入れる前' : site.state === 'ok' ? 'ok' : 'まだ';
    var out = {
      state: state, total: 0, site: 0, phone: 0, roomNights: 0, unitPrice: null,
      byTou: [], unknownTou: { amount: 0, count: 0 }, bySite: [],
      files: num(site.files), expected: num(site.expected), short: state === 'ok' && !!site.short,
      fileDays: site.fileDays,
      earlyFiles: num(site.earlyFiles), badRows: num(site.badRows), unknownStatus: num(site.unknownStatus),
      directRows: num(site.directRows), noTimeRows: num(site.noTimeRows),
      phoneCount: 0, unpriced: 0, unreadable: 0, unknownChannel: 0,
      startDay: range.startDay, phoneLow: !range.before && phoneLowMonth(p.y, p.m, since)
    };
    if (range.before) return out;
    var t = tousOf(list), tou = {};
    t.tous.forEach(function (x) { tou[x.name] = { name: x.name, amount: 0, count: 0 }; out.byTou.push(tou[x.name]); });
    var addTou = function (name, amount, count) {
      if (!tou[name]) { tou[name] = { name: name, amount: 0, count: 0 }; out.byTou.push(tou[name]); }
      tou[name].amount += amount;
      tou[name].count += count;
    };
    // 予約サイトの分
    if (state === 'ok') {
      out.site = num(site.sales);
      out.roomNights = num(site.roomNights);
      site.byTou.forEach(function (x) { addTou(x.name, x.amount, x.count); });
      out.unknownTou.amount += site.unknownTou.amount;
      out.unknownTou.count += site.unknownTou.count;
      out.bySite = site.bySite;
    }
    // 台帳の電話など（チェックインの月）
    var books = {}, order = [];
    active(rows).forEach(function (r) {
      if (r.checkin < range.from || r.checkin >= range.end) return;
      var kind = channelKind(r);
      if (kind === 'site') return;
      var bk = String(r.key).split('#')[0];
      if (!books[bk]) { books[bk] = { kind: kind, rows: [] }; order.push(books[bk]); }
      if (kind === 'phone') books[bk].kind = 'phone';
      books[bk].rows.push(r);
    });
    var roomNightsPhone = 0;
    order.forEach(function (b) {
      if (b.kind !== 'phone') { out.unknownChannel += 1; return; }
      out.phoneCount += 1;
      var amounts = b.rows.map(function (r) { return { r: r, a: YSales.yen(r.amount), blank: YSales.isBlank(r.amount) }; });
      if (amounts.some(function (x) { return x.a === null && !x.blank; })) { out.unreadable += 1; return; }
      if (amounts.every(function (x) { return x.blank; })) { out.unpriced += 1; return; }
      amounts.forEach(function (x) {
        roomNightsPhone += Math.max(0, YDates.diffDays(x.r.checkin, x.r.checkout));
        if (x.a === null) return;
        out.phone += x.a;
        var id = list ? (byId[x.r.roomId] ? x.r.roomId : (byName[String(x.r.roomName || '').trim()] || '')) : '';
        var name = id ? t.touOfId[id] : '';
        if (name) addTou(name, x.a, 1);
        else { out.unknownTou.amount += x.a; out.unknownTou.count += 1; }
      });
    });
    out.total = out.site + out.phone;
    out.roomNights += roomNightsPhone;
    out.unitPrice = out.roomNights > 0 ? Math.round(out.total / out.roomNights) : null;
    return out;
  }

  /**
   * 月の売上の予約サイトの分を、月ごとの結果（{'YYYY-MM': monthOf の結果} か並び）から選ぶ。なければ「まだ」。
   * 形の崩れた物（文字・並び・null など）も「まだ」（12/9 見直し。中の崩れは salesOf で空にする）
   */
  function siteOf(sales, y, m) {
    var key = y + '-' + pad2(m), hit = null;
    if (Array.isArray(sales)) sales.forEach(function (s) { if (isObj(s) && s.key === key) hit = s; });
    else if (isObj(sales) && isObj(sales[key])) hit = sales[key];
    return hit || { key: key, state: 'まだ' };
  }

  /** 棟ごとの売上の文（「暁 180,000・…・棟が分からない 60,000」） */
  function touText(s) {
    var parts = (s.byTou || []).map(function (x) { return x.name + ' ' + yenText(x.amount); });
    if (s.unknownTou && num(s.unknownTou.amount)) parts.push('棟が分からない ' + yenText(s.unknownTou.amount));
    return parts.join('・');
  }

  /** 予約サイトごとの文（額の多い順。6つ以上なら4つと「ほか」） */
  function siteText(s) {
    var list = s.bySite || [];
    var many = list.length > 5;
    var parts = (many ? list.slice(0, 4) : list).map(function (x) { return x.name + ' ' + yenText(x.amount); });
    if (many) parts.push('ほか ' + yenText(list.slice(4).reduce(function (n, x) { return n + num(x.amount); }, 0)));
    return parts.join('・');
  }

  /** 数えなかった物の文（料金の入っていない電話など・経路が分からない予約など）。メールと画面で同じ言葉にする */
  function salesCounts(s) {
    var out = [];
    if (s.unpriced) out.push('料金の入っていない電話など ' + s.unpriced + '件');
    if (s.unreadable) out.push('料金が数字で読めない電話など ' + s.unreadable + '件');
    if (s.unknownChannel) out.push('経路が分からない予約 ' + s.unknownChannel + '件（売上に入れていません）');
    if (s.unknownStatus) out.push('予約者一覧の状態が分からない行 ' + s.unknownStatus + '件（売上に入れていません）');
    if (s.badRows) out.push('予約者一覧の読めなかった行 ' + s.badRows + '行（売上に入れていません）');
    return out;
  }

  /** 月末より前の一覧の知らせ（使っていない一覧があるときだけ） */
  function earlyText(s) {
    return s.earlyFiles ? s.earlyFiles + '本は月末より前に出した一覧なので使っていません' : '';
  }

  /** 入れた月の「12月は17日からです。」 */
  function startText(s) {
    var p = YDates.parse(s.startDay);
    return p ? p.m + '月は' + p.d + '日からです。' : '';
  }

  /** メールの売上の段の中身（1つ目は「◯月の売上（…）: 」のあとに続ける文） */
  function salesBody(s, expected) {
    var out = [yenText(s.total) + '円（予約サイト ' + yenText(s.site) + '円・電話など ' + yenText(s.phone) + '円）'];
    if (s.unitPrice !== null && s.unitPrice !== undefined) out.push('1室1泊の単価: ' + yenText(s.unitPrice) + '円');
    var tt = touText(s);
    if (tt) out.push('棟ごとの売上: ' + tt);
    var st = siteText(s);
    if (st) out.push('予約サイトごと: ' + st);
    out.push(['もとにした予約者一覧 ' + s.files + '本' + (expected > 0 ? '（いつもは' + expected + '本）' : '')].concat(salesCounts(s)).join('・'));
    if (s.earlyFiles) out.push(earlyText(s));
    if (s.phoneLow) out.push('入れる前に受けた電話などの予約は入っていません。' + startText(s));
    return out;
  }

  /**
   * 毎朝のメールの売上の段。mo は先月の month() の結果（sales つき）。
   * st: {today, month: 印の月（'YYYY-MM'）, sent: 前に送った中身の印, firstSeen: 最初の1本を読んだ日,
   *      sentOn: sent を送った日, before: その日より前に送った中身の印, expected: 本数の設定, notes: [予約者一覧の知らせの文]}
   * - 毎月1日: 「11月の売上: 予約者一覧（4本）をフォルダに入れると、次の朝のメールに出ます。」
   * - 2日〜10日でそろっていない: 「11月の売上: 先月の予約者一覧がまだ見つかりません（4本のうち1本）。」
   * - そろった次の朝に1回。最初の1本を読んでから3日たってもそろわなければ、1行目の終わりに「（4本のうち3本の分です）」を付けて出す
   * - あとで数が変わったら（一覧を足した・料金を直した）、そのたびに1行目を「11月の売上（数が変わりました）:」にして出す
   * - 同じ日に作り直したとき（メニューから送り直したとき）は、その日の1通目と同じ段を出す
   * - 知らせ（notes）は毎朝出す。プロパティに書くのは GAS の側
   * 返り値: {lines: 本文に足す行, next: 次の印（{month, sent, firstSeen, sentOn, before}）}
   */
  function salesMail(mo, st) {
    st = st || {};
    var key = mo.y + '-' + pad2(mo.m);
    var prev = st.month === key ? st : {};
    var s = mo.sales;
    var today = String(st.today || '');
    var next = { month: key, sent: String(prev.sent || ''), firstSeen: '', sentOn: String(prev.sentOn || ''), before: String(prev.before || '') };
    var notes = noteLines(st.notes);
    if (!s) return { lines: [], next: next };
    if (s.state === '入れる前') return { lines: notes, next: next };
    var expected = st.expected === undefined || st.expected === null || st.expected === '' ? num(s.expected) : num(st.expected);
    var files = num(s.files);
    // 前の印が日付でなければ（プロパティが崩れたとき）、今日を最初の日にする
    next.firstSeen = files > 0 ? (YDates.isYmd(prev.firstSeen) ? prev.firstSeen : today) : '';
    var complete = s.state === 'ok' && (expected > 0 ? files >= expected : files > 0);
    var waited = s.state === 'ok' && !!next.firstSeen && YDates.isYmd(today) && today >= YDates.addDays(next.firstSeen, 3);
    var label = mo.m + '月の売上';
    var lines = [];
    var d = YDates.parse(today);
    if (complete || waited) {
      var body = salesBody(s, expected);
      var sig = YLedger.shortHash(body.join('\n'));
      // その日より前に送った中身（同じ日に作り直したときは、その日の1通目の前の中身）と比べる
      var base = next.sentOn === today ? next.before : next.sent;
      if (sig !== base) {
        lines.push(label + (base ? '（数が変わりました）' : '（チェックインの月）') + ': ' + body[0] + (complete ? '' : '（' + expected + '本のうち' + files + '本の分です）'));
        body.slice(1).forEach(function (b) { lines.push('  ' + b); });
        next.sent = sig;
        next.sentOn = today;
        next.before = base;
      }
    } else if (d && d.d === 1) {
      lines.push(label + ': 予約者一覧' + (expected > 0 ? '（' + expected + '本）' : '') + 'をフォルダに入れると、次の朝のメールに出ます。');
    } else if (d && d.d >= 2 && d.d <= 10) {
      lines.push(label + ': 先月の予約者一覧がまだ見つかりません' + (files > 0 && expected > 0 ? '（' + expected + '本のうち' + files + '本）' : '') + '。' +
        (s.earlyFiles ? earlyText(s) + '。' : ''));
    }
    return { lines: lines.concat(notes), next: next };
  }

  /** 予約者一覧の知らせの文。文字の物だけ残す（null・数・オブジェクトは出さない。12/9 見直し）。メールと画面で同じ */
  function noteLines(notes) {
    return (Array.isArray(notes) ? notes : []).filter(function (n) { return typeof n === 'string'; })
      .map(function (n) { return n.trim(); }).filter(function (n) { return n; });
  }

  /** 月/日（曜日なし。「12/16から」のように使う） */
  function mdShort(ymd) {
    var p = YDates.parse(ymd);
    return p ? p.m + '/' + p.d : '';
  }

  /**
   * 毎朝の一覧。
   * ctx: {today, rows, rooms, openReviews: [{reason, guest}], yado: {stop: [row], reopen: [row]}, ignored: [件名],
   *       overlaps: [overlap], aiStatus, lastSuccess, consumables, madeAt}
   * 返り値: {subject, text, sheet: [[...4列]], headerRows: [行番号], summary, yado, rooms, madeAt}
   */
  /**
   * 今日と明日の様子（毎朝の一覧とダッシュボードが同じ数字を使う）。
   * 今朝の朝食は昨夜泊まった人、明朝の朝食は今夜泊まる人で数える。
   */
  function todaySummary(rows, today) {
    var tomorrow = YDates.addDays(today, 1), yesterday = YDates.addDays(today, -1);
    var act = active(rows);
    var inToday = act.filter(function (r) { return r.checkin === today; }).sort(byTime);
    var byRoom = function (a, b) { return String(a.roomId) < String(b.roomId) ? -1 : 1; };
    var withBf = function (list) { return list.filter(function (r) { return r.breakfast === 'あり'; }).sort(byRoom); };
    return {
      today: today,
      tomorrow: tomorrow,
      inToday: inToday,
      inTomorrow: act.filter(function (r) { return r.checkin === tomorrow; }).sort(byTime),
      outToday: act.filter(function (r) { return r.checkout === today; }).sort(byRoom),
      outTomorrow: act.filter(function (r) { return r.checkout === tomorrow; }).sort(byRoom),
      // 連泊中（昨夜も今夜も泊まる）
      stayingOn: act.filter(function (r) { return r.checkin < today && today < r.checkout; }).sort(byRoom),
      bfToday: breakfastCount(staying(rows, yesterday)),
      bfTomorrow: breakfastCount(staying(rows, today)),
      bfTodayRows: withBf(staying(rows, yesterday)),
      bfTomorrowRows: withBf(staying(rows, today)),
      busy: busyHours(inToday)
    };
  }

  function morning(ctx) {
    var today = ctx.today, tomorrow = YDates.addDays(today, 1);
    var s = todaySummary(ctx.rows, today);
    var inToday = s.inToday, inTomorrow = s.inTomorrow, outToday = s.outToday;
    var bfToday = s.bfToday, bfTomorrow = s.bfTomorrow, busy = s.busy;

    var text = [];
    var sheet = [];
    var headerRows = [];
    function head(t) { headerRows.push(sheet.length); sheet.push([t, '', '', '']); text.push('■ ' + t); }
    // 変更の印（前の朝の一覧のあとに、変更のメールやフォームで変わった予約。12/15）。marks は一覧に出ている予約の分だけ（紙の枠に使う）
    var marksByKey = changeMarks(ctx.changes), marks = [], marked = {};
    function markOf(r) {
      var m = r.key && marksByKey[r.key] ? markText(marksByKey[r.key], r) : '';
      if (m && !marked[r.key]) {
        marked[r.key] = true;
        marks.push({ key: r.key, room: String(r.roomName || r.roomId || ''), guest: (r.guest || '氏名?') + '様', text: m });
      }
      return m;
    }
    function row(r) {
      var mark = markOf(r);
      sheet.push([r.checkinTime || '', r.roomName || r.roomId, (r.guest || '氏名?') + '様',
        [YViews.peopleText(r, YViews.leadOf(r, ctx.rows)), YViews.breakfastText(r.breakfast), Number(r.nights) >= 2 ? '★' + r.nights + '泊' : '', YViews.flagsShown(r),
          r.requests ? '要望: ' + String(r.requests).slice(0, 40) : '', mark ? '［' + mark + '］' : ''].filter(function (x) { return x; }).join(' ')]);
      text.push('  ' + checkinLine(r, ctx.rows, mark));
    }
    function note(t) { sheet.push([t, '', '', '']); text.push('  ' + t); }

    // 今夜、予約のある部屋の数（「予約 7/9室」。空きのカレンダーと同じ数え方。分母は部屋シートの部屋の数）
    var booked = (ctx.rooms || []).length ? YViews.bookedOn(ctx.rows, ctx.openReviews, ctx.rooms, today) : null;
    sheet.push(['今日 ' + md(today) + (booked ? '　' + booked.text : ' の予約'), '', '', '']);
    headerRows.push(0);
    text.push('今日 ' + md(today) + (booked ? '　' + booked.text : ''));
    head('チェックイン ' + inToday.length + '組');
    if (!inToday.length) note('なし');
    inToday.forEach(row);
    busy.forEach(function (b) { note('※' + b); });
    head('チェックアウト ' + outToday.length + '組（掃除）');
    if (!outToday.length) note('なし');
    outToday.forEach(function (r) {
      var mark = markOf(r);
      sheet.push(['', r.roomName || r.roomId, (r.guest || '氏名?') + '様', mark ? '［' + mark + '］' : '']);
      text.push('  ' + (r.roomName || r.roomId) + ' ' + (r.guest || '氏名?') + '様' + (mark ? '［' + mark + '］' : ''));
    });
    head('今朝の朝食 ' + bfToday.count + '人分' + (bfToday.detail ? '（' + bfToday.detail + '）' : ''));
    head('明朝の朝食 ' + bfTomorrow.count + '人分' + (bfTomorrow.detail ? '（' + bfTomorrow.detail + '）' : ''));
    text.push('');
    sheet.push(['', '', '', '']);
    sheet.push(['明日 ' + md(tomorrow) + ' のチェックイン ' + inTomorrow.length + '組', '', '', '']);
    headerRows.push(sheet.length - 1);
    text.push('明日 ' + md(tomorrow) + ' のチェックイン ' + inTomorrow.length + '組');
    if (!inTomorrow.length) note('なし');
    inTomorrow.forEach(row);
    // 連泊中の予約はメールの本文に行がないが、紙には出ているので、紙の枠のために印を拾っておく
    s.stayingOn.forEach(markOf);

    // ---- 「すること」と「見るだけでよいこと」（12/15） ----
    // 前は「確かめること」の1つの並びに、人が動く行（【要確認】・宿研の印・重なり）と、見るだけの行（予約ではないメール・読み飛ばし・直ったエラー）が
    // 混ざっていて、仮想試験運用の役5人のうち4人が、全部を自分の仕事と読むか、全部を読み流した。
    // すること: 人が台帳・宿研・設定を直す行（1行ずつ、何をするかまで書く）。
    // 見るだけでよいこと: 仕組みが読まなかったメールと、仕組みが自分で直した物（することがないわけを一言添える）
    var todo = [], info = [];
    var FIX = { room: '台帳の「部屋」を、部屋シートにある名前に直してください', date: '台帳のチェックイン日とチェックアウト日を直してください' };
    var aiStopped = String(ctx.aiStatus || '').indexOf('止まっています') === 0;
    var le = isObj(ctx.lastError) && ctx.lastError.message ? ctx.lastError : null;
    var leWhen = le && YViews.shortTime(le.at) ? YViews.shortTime(le.at) + ' に' : '';
    var notes = noteLines(ctx.calendarNotes);
    // 夜の点検などの知らせ: 人に頼む文（…してください）は「すること」。ほかは仕組みが自分で直した物なので「見るだけ」
    var asks = function (n) { return /ください/.test(n); };

    // -- すること --
    (ctx.ledgerProblems || []).forEach(function (p) {
      todo.push(p.message + '。予定は消さずに残しています' + (FIX[p.kind] ? '。' + FIX[p.kind] : ''));
    });
    // 読めるけれど確かめてほしい行（手で足した行・泊数と日付の食い違い・年の違いそうな日付。12/19）
    (ctx.ledgerDoubts || []).forEach(function (p) { todo.push(p.message + ' → ' + p.todo); });
    // まだ読めていないメール: AI が止まっているときだけ人が動く（直し方は【止まっています】のメールにある）
    if (ctx.pendingRetries && aiStopped) {
      todo.push('AI が止まっていて、まだ読めていないメールが' + ctx.pendingRetries + '通あります → 直し方は【止まっています】のメールにあります（直れば自動で読み直します）');
    }
    if (ctx.openReviews && ctx.openReviews.length) {
      todo.push('【要確認】が' + ctx.openReviews.length + '件あります（' + ctx.openReviews.slice(0, 3).map(function (r) {
        var d = YDates.looseYmd(r.checkin);
        return (r.guest ? r.guest + '様' : 'お名前なし') + (YDates.isYmd(d) ? ' ' + md(d) + 'から' : '');
      }).join(' ／ ') + (ctx.openReviews.length > 3 ? ' ほか' : '') + '） → 「要確認」シートで理由を見て、直して「' + YReview.W.register + '」に✓（入れなくてよいものは「' + YReview.W.dismiss + '」に✓）');
    }
    var yado = ctx.yado || { stop: [], reopen: [] };
    // 同じ予約の部屋は1行にまとめる（団体の7室で7行並ばないように。12/9）
    var stopG = YViews.groupByBooking(yado.stop), reopenG = YViews.groupByBooking(yado.reopen);
    stopG.forEach(function (g) { todo.push('宿研の在庫を止めていない予約: ' + yadoLine(g) + ' → 宿研で止めたら、台帳の「宿研を止めた」に✓'); });
    reopenG.forEach(function (g) { todo.push('取り消しで宿研の在庫を戻していない予約: ' + yadoLine(g) + ' → 宿研で戻したら、台帳の「宿研を戻した」に✓'); });
    if (yado.stop.length || yado.reopen.length) {
      sheet.push(['', '', '', '']);
      sheet.push(['宿研の印が残っている予約（止めたら・戻したら台帳に✓）', '', '', '']);
      headerRows.push(sheet.length - 1);
      stopG.forEach(function (g) { sheet.push(['止めていない', md(g[0].checkin) + ' ' + yadoRooms(g), (g[0].guest || '氏名?') + '様', channelLabel(g[0].channel)]); });
      reopenG.forEach(function (g) { sheet.push(['戻していない', md(g[0].checkin) + ' ' + yadoRooms(g), (g[0].guest || '氏名?') + '様', channelLabel(g[0].channel)]); });
    }
    (ctx.overlaps || []).forEach(function (o) {
      todo.push('同じ部屋・同じ日に予約が2件: ' + YViews.overlapText(o) + ' → ' + YViews.OVERLAP_TODO + '（手順は【重なり】のメールにあります）');
    });
    // 最後に起きたエラーのあとに、うまく動いた回がまだない: することを1つだけ書く（待つ。半日たっても直らなければ初期設定をやり直す）
    if (le && !le.resolved) {
      todo.push(leWhen + 'エラーが起きて、そのあとうまく動いた回がまだありません（' + le.message + '） → そのまま待ちます（5分おきにやり直しています）。' + YWatch.HALF_DAY);
    }
    notes.filter(asks).forEach(function (n) { todo.push(n); });

    // -- 見るだけでよいこと --
    if (ctx.ignored && ctx.ignored.length) {
      info.push('予約ではないと読んだメール ' + ctx.ignored.length + '通（件名に予約のメールがなければ、そのままで大丈夫です）: ' + ctx.ignored.slice(0, 5).join(' ／ ') + (ctx.ignored.length > 5 ? ' ほか' : ''));
    }
    if (ctx.skipped && ctx.skipped.length) {
      info.push('読み飛ばしたメール ' + ctx.skipped.length + '通（台帳と同じ内容・自分のアドレスから・30日より前のメール。台帳は変えていません）: ' +
        ctx.skipped.slice(0, 5).join(' ／ ') + (ctx.skipped.length > 5 ? ' ほか' : ''));
    }
    if (ctx.pendingRetries && !aiStopped) {
      info.push('まだ読めていないメールが' + ctx.pendingRetries + '通あります（仕組みが5分おきに読み直しています。読めないままなら【要確認】に出します）');
    }
    // 最後に起きたエラーのあとに、うまく動いた回がある: 直っているので、することはない
    if (le && le.resolved) info.push(leWhen + 'エラーが起きましたが、いまは動いています（' + le.message + '）');
    notes.filter(function (n) { return !asks(n); }).forEach(function (n) { info.push(n); });
    // 前の版の名前（checks）は、すること・見るだけの両方を並べた物として残す
    var checks = todo.concat(info);

    var extra = [];
    if (YDates.weekday(today) === 1) {
      var last = week(ctx.rows, YDates.addDays(today, -7), ctx.consumables);
      var cur = week(ctx.rows, today, ctx.consumables);
      extra.push('先週（' + md(last.from) + '〜' + md(last.to) + '）: 延べ' + last.personNights + '人泊・' + last.groups + '組');
      extra.push('今週の見込み（' + md(cur.from) + '〜' + md(cur.to) + '）: 延べ' + cur.personNights + '人泊・' + cur.groups + '組');
      if (cur.items.length) {
        extra.push('今週の消耗品の目安: ' + cur.items.map(function (x) { return x.name + ' ' + x.qty + x.unit; }).join(' ／ '));
      }
    }
    var p = YDates.parse(today);
    var ly = p.m === 1 ? p.y - 1 : p.y, lm = p.m === 1 ? 12 : p.m - 1;
    // 先月の売上の予約サイトの分（ctx.sales がなければ売上を出さない。12/9）
    var site = ctx.sales ? siteOf(ctx.sales, ly, lm) : undefined;
    // 先月が仕組みを入れる前の月なら出さない（数がないので）。入れた月は「（12/16から）」と書く
    var mo = p.d === 1 ? month(ctx.rows, ly, lm, ctx.rooms || [], ctx.holidays, ctx.since, site) : null;
    if (mo && !mo.before) {
      extra.push(lm + '月のまとめ' + (mo.startDay ? '（' + mdShort(mo.startDay) + 'から）' : '') + ': 宿泊 ' + mo.roomNights + '室泊・稼働率 ' + mo.occupancy + '%・延べ' + mo.personNights + '人泊・予約 ' + mo.bookings + '件');
      extra.push('  土日祝 ' + mo.weekend.occupancy + '%・平日 ' + mo.weekday.occupancy + '%' + (mo.holidaysKnown ? '' : '（祝日が読めなかったので、土日だけで分けました）'));
      if (mo.rooms.length) {
        extra.push('  棟ごと: ' + mo.rooms.map(function (r) { return r.name + ' ' + r.occupancy + '%'; }).join('・') +
          (mo.unassigned ? '・部屋の決まっていない夜 ' + mo.unassigned + '泊' : ''));
      }
      extra.push('  経路別: ' + Object.keys(mo.byChannel).map(function (k) { return k + ' ' + mo.byChannel[k]; }).join(' ／ '));
      // 「予約時の金額の合計（参考）」は売上と紛らわしいので出さない（12/9）
    }

    if (extra.length) {
      text.push('');
      sheet.push(['', '', '', '']);
      sheet.push(['集計', '', '', '']);
      headerRows.push(sheet.length - 1);
      extra.forEach(function (e) { text.push(e); sheet.push([e, '', '', '']); });
    }

    // 先月の売上の段（12/9）。メールの本文にだけ出す。紙（いっしょに使う方も見る）と「今日の一覧」シートには出さない。「すること」にも入れない
    var sales = { lines: [], next: null };
    if (ctx.sales) {
      try {
        var smo = mo || month(ctx.rows, ly, lm, ctx.rooms || [], null, ctx.since, site);
        var ss = isObj(ctx.salesState) ? ctx.salesState : {};
        // smo.sales が null なのは売上の計算で止まったとき（salesSafe）
        sales = !smo.sales ? null : salesMail(smo, {
          today: today, month: ss.month, sent: ss.sent, firstSeen: ss.firstSeen, sentOn: ss.sentOn, before: ss.before,
          expected: ctx.salesExpected, notes: ctx.salesNotes
        });
      } catch (e) {
        sales = null;
      }
      // 売上の所で止まっても、メールは売上の段なしで出す。知らせだけは出す。印は書かないので、次の朝にまた作る（12/9 見直し）
      if (!sales) sales = { lines: noteLines(ctx.salesNotes), next: null };
      if (sales.lines.length) {
        text.push('');
        sales.lines.forEach(function (l) { text.push(l); });
      }
    }

    text.push('');
    text.push(todo.length ? 'すること（' + todo.length + '件。予約の担当の方）' : 'すること');
    if (!todo.length) text.push('- ありません');
    todo.forEach(function (c) { text.push('- ' + c); });
    if (info.length) {
      text.push('');
      text.push('見るだけでよいこと');
      info.forEach(function (c) { text.push('- ' + c); });
    }
    text.push('');
    var ai = String(ctx.aiStatus || '');
    ai = ai === 'OK' ? 'ふつうに動いています' : ai || 'まだ一度も読んでいません';
    text.push('AI の状態: ' + ai + ' ／ 最後にうまく動いた時刻: ' + (ctx.lastSuccess || 'まだありません'));

    var subject = '【今日の予約】' + md(today) + ' チェックイン' + inToday.length + '組・チェックアウト' + outToday.length + '組' +
      (todo.length ? '（すること' + todo.length + '件）' : '');
    return {
      subject: subject, text: text.join('\n'), sheet: sheet, headerRows: headerRows, checks: checks, todo: todo, info: info, marks: marks, summary: s, extra: extra,
      yado: yado, madeAt: ctx.madeAt || '', booked: booked, overlaps: ctx.overlaps || [],
      rooms: (ctx.rooms || []).map(function (r) { return { id: r.id, name: r.name }; }),
      // 売上の段（本文だけ）と、次の印（GAS の側がプロパティに書く。売上を出さないときは null）
      sales: sales.lines, salesNext: sales.next
    };
  }

  /** 宿研の印の部屋（1部屋なら「暁」、2部屋以上なら「3室（暁・若草・雫）」）。g は同じ予約の行の並び（1行だけでもよい） */
  function yadoRooms(g) {
    g = Array.isArray(g) ? g : [g];
    var names = g.map(function (r) { return r.roomName || r.roomId; });
    return g.length > 1 ? g.length + '室（' + names.join('・') + '）' : names[0];
  }
  function yadoLine(g) {
    g = Array.isArray(g) ? g : [g];
    var r = g[0];
    return md(r.checkin) + ' ' + yadoRooms(g) + ' ' + (r.guest || '氏名?') + '様（' + channelLabel(r.channel) + '）';
  }

  // 経路の言い方（ダッシュボードと同じ言葉にそろえる。言葉の表は YViews にある。12/15 に重なりの知らせでも使うので移した）
  function channelLabel(c) { return YViews.channelLabel(c); }

  /**
   * メールの HTML の版（11/28）。文字だけのメールだと、URL をリンクにするかは受け取る側のアプリ任せで、
   * iPhone のメールのアプリではリンクにならなかった。文字の版と同じ中身を、改行と空白を残したまま HTML にし、URL を <a> にする。
   */
  function mailHtml(text) {
    var esc = String(text || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    var linked = esc.replace(/https?:\/\/[A-Za-z0-9\-._~:\/?#@!$&'()*+,;=%]+/g, function (u) {
      var tail = /[.,;:!?')]+$/.exec(u);  // 文の終わりの記号はリンクに含めない
      var url = tail ? u.slice(0, u.length - tail[0].length) : u;
      return '<a href="' + url + '">' + url + '</a>' + (tail ? tail[0] : '');
    });
    // 字下げした行（「  棟ごと: …」など）は、折れた2行目も同じだけ下げる（12/9 夜。スマホで次の項目の始まりが分かりにくかった）。
    // 字下げの空白は左の余白にする（半角2つで1字分）。ほかの行は今までどおり <br> でつなぐ
    var lines = linked.split(/\r?\n/);
    var body = lines.map(function (line, i) {
      var m = /^([ 　]+)(\S[\s\S]*)$/.exec(line);
      if (m) {
        var em = 0;
        for (var k = 0; k < m[1].length; k++) em += m[1].charAt(k) === '　' ? 1 : 0.5;
        return '<div style="padding-left:' + em + 'em">' + m[2] + '</div>';
      }
      return line + (i < lines.length - 1 ? '<br>' : '');
    }).join('');
    return '<div style="white-space:pre-wrap;font-family:-apple-system,BlinkMacSystemFont,\'Hiragino Sans\',\'Hiragino Kaku Gothic ProN\',Meiryo,sans-serif;font-size:15px;line-height:1.6">' +
      body + '</div>';
  }

  return {
    week: week, monthRange: monthRange, month: month, morning: morning, todaySummary: todaySummary, md: md, people: people, channelLabel: channelLabel, mailHtml: mailHtml,
    yadoRooms: yadoRooms, checkinLine: checkinLine, changeParts: changeParts, changeMarks: changeMarks, markText: markText, markBase: markBase, skipLabel: skipLabel,
    // 売上（12/9）
    salesMail: salesMail, siteOf: siteOf, yenText: yenText, touText: touText, siteText: siteText, salesCounts: salesCounts,
    earlyText: earlyText, startText: startText, touNames: touNames, channelKind: channelKind, noteLines: noteLines,
    // ダッシュボードの月のまとめの目標で、低めに出る月かを見る（売上を出さない設定でも）
    phoneLowMonth: phoneLowMonth
  };
})();
