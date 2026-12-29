/**
 * 清掃用のシートの中身（GAS の機能を使わない部分）。12/20
 * 台帳から、1部屋1日1行で今日から14日分を書き出す。清掃の工程表（別のスプレッドシート）がこのシートを読む。
 * - 読む側はシートの名前と列の位置で読むので、名前と並びは変えない。足すときは右に足す
 * - 数え方は毎朝の一覧と同じ（確定の行だけ。【要確認】は出さない）
 * - 入れない物: 氏名・電話・要望の文・予約番号・金額・メモ
 * - 台帳を読むだけで、台帳・カレンダー・読み取りにはさわらない
 */
var YClean = (function () {
  var SHEET = '清掃用';
  var DAYS = 14;
  // 1〜11 は清掃の表に出す列。12 は部屋ID（R01〜R09）。13・14 は人数の合計（数字。工程表が時間の計算に使う）
  var HEADERS = ['日付', '部屋', 'その日の動き', '出る組の人数', '今夜の人数', '入る時刻', '何泊目', '次に入る日',
    '自転車', '海外', '団体', '部屋ID', '今夜の人数（数字）', '出る組の人数（数字）'];
  // 数字で書く列（1から数えた位置）。ほかの列は文字（日付は台帳と同じ 2027-01-14 の形）
  var NUMBER_COLS = [13, 14];
  var MOVE = { out: '出る', into: '入る', both: '出て入る', stay: '連泊', none: '空き', clash: '重なり' };
  var MARK = '○';
  // 工程表の呼び名（間取りマスタ）。ほかの部屋は「部屋」シートの表示名のまま
  var COOP_NAMES = { 'しおI': '潮1', 'しおII': '潮2' };
  // 自転車の言葉（プランと要望から探す。「自転車はなし」のような書き方にも付く）
  var BIKE = /自転車|サイクリング|サイクリスト|サイクル|ロードバイク|クロスバイク|マウンテンバイク|eバイク|e-?bike|bicycle|cycling|cyclist|(?:^|[^a-z])bikes?(?:[^a-z]|$)/i;
  // 海外の予約サイト（経路で見る。外国のお客様かどうかではない）
  var ABROAD = /booking\.?com|expedia|agoda|trip\.com|airbnb|hotels\.com/i;

  function blank(v) { return v === '' || v === null || v === undefined; }
  /** 予約の目印（予約キーの「#」より前）とチェックイン日（YViews の bookingTag と同じ決まり）。キーのない行は null */
  function tagOf(row) { return row.key ? String(row.key).split('#')[0] + '|' + row.checkin : null; }
  function norm(v) { return YDates.nfkc(v).replace(/[\s　]+/g, ''); }

  /** 人数の欄の数（0以上の整数）。空・数字でない物は null */
  function count(v) {
    if (blank(v)) return null;
    var s = norm(v);
    if (!/^\d+$/.test(s)) return null;
    return Number(s);
  }

  /** 工程表の呼び名（しおⅠ→潮1、しおⅡ→潮2） */
  function roomLabel(room) {
    var name = String(room && room.name || '').trim();
    return COOP_NAMES[norm(name)] || name;
  }

  /** 部屋ID（R1→R01）。台帳の中の部屋番号は変えない */
  function roomCode(id) {
    var m = /^R0*(\d+)$/i.exec(String(id || '').trim());
    if (!m) return String(id || '').trim();
    return 'R' + (m[1].length < 2 ? '0' + m[1] : m[1]);
  }

  /** 合計（大人＋子ども）。分からなければ空（0 は書かない） */
  function peopleSum(row) {
    if (YViews.restRow(row)) return '';
    var a = count(row.adults);
    if (a === null) return '';
    return a + (count(row.children) || 0);
  }

  function peopleParts(a, c) { return '大人' + a + (c > 0 ? '・子ども' + c : ''); }

  /**
   * 人数の言い方（「大人2・子ども1」）。台帳に人数がなければ「人数?」。
   * 2部屋以上の予約で、人数を1つ目の部屋の行に合計した、ほかの部屋の行は「人数は暁に合計」
   */
  function peopleWords(row, ctx) {
    if (YViews.restRow(row)) {
      var tag = tagOf(row);
      var lead = tag ? (ctx.byTag[tag] || []).filter(function (x) { return x.row !== row && !YViews.restRow(x.row); })[0] : null;
      var room = lead ? ctx.roomsById[lead.id] : null;
      return room ? '人数は' + roomLabel(room) + 'に合計' : '人数はほかの部屋に合計';
    }
    var a = count(row.adults);
    if (a === null) return '人数?';
    return peopleParts(a, count(row.children) || 0);
  }

  /** 団体の印（1つの予約で2部屋以上。「3室で大人10」。人数が台帳になければ「3室」） */
  function groupWords(row, ctx) {
    var tag = tagOf(row);
    var list = tag ? (ctx.byTag[tag] || []) : [];
    if (list.length < 2) return '';
    var known = false, a = 0, c = 0;
    list.forEach(function (it) {
      var x = count(it.row.adults);
      if (x === null) return;
      known = true;
      a += x;
      c += count(it.row.children) || 0;
    });
    return list.length + '室' + (known ? 'で' + peopleParts(a, c) : '');
  }

  function bike(row) { return BIKE.test(YDates.nfkc(String(row.plan || '') + ' ' + String(row.requests || ''))); }

  /** 海外のサイトからの予約か。楽天トラベルの海外のサイトは経路が同じなので、予約番号の形（数字だけ）で分ける */
  function abroad(row) {
    var ch = YDates.nfkc(row.channel);
    if (ABROAD.test(ch)) return true;
    if (!/楽天/.test(ch)) return false;
    var nums = String(row.numbers === null || row.numbers === undefined ? '' : row.numbers).split(/[、,\s]+/).filter(function (x) { return x; });
    return nums.length > 0 && nums.every(function (x) { return /^\d{10,}$/.test(x); });
  }

  /**
   * rows: 台帳の行（YSheets.readLedger の rows）。rooms: 「部屋」シートの部屋（並び順）。today: 'YYYY-MM-DD'
   * opts: {days: 日数（14）, checkinTime: チェックイン時刻（書いていないとき）}
   * 返り値: {name, headers, values: [見出しの行, 1部屋1日1行...], numberCols}
   */
  function build(rows, rooms, today, opts) {
    opts = opts || {};
    var days = opts.days || DAYS;
    var defTime = String(opts.checkinTime || '').trim();
    var roomsById = {}, byName = {};
    (rooms || []).forEach(function (r) { roomsById[r.id] = r; byName[String(r.name).trim()] = r.id; });
    var ctx = { roomsById: roomsById, byTag: {} };
    var byRoom = {};
    (rows || []).forEach(function (r) {
      if (YViews.normStatus(r.status) !== '確定' || !YViews.validStay(r.checkin, r.checkout)) return;
      // 部屋番号が空でも「部屋」の欄で部屋が分かれば、その部屋の行に出す（空きの数え方と同じ）
      var id = roomsById[r.roomId] ? r.roomId : (byName[String(r.roomName || '').trim()] || '');
      if (!id) return;
      (byRoom[id] = byRoom[id] || []).push(r);
      var tag = tagOf(r);
      if (tag) (ctx.byTag[tag] = ctx.byTag[tag] || []).push({ row: r, id: id });
    });

    var values = [HEADERS.slice()];
    for (var i = 0; i < days; i++) {
      var d = YDates.addDays(today, i);
      (rooms || []).forEach(function (room) {
        var list = byRoom[room.id] || [];
        var out = list.filter(function (r) { return r.checkout === d; });
        var inn = list.filter(function (r) { return r.checkin === d; });
        var cont = list.filter(function (r) { return r.checkin < d && d < r.checkout; });
        var line = [d, roomLabel(room), '', '', '', '', '', '', '', '', '', roomCode(room.id), '', ''];
        // 同じ部屋に、昨夜か今夜、2組重なっているとき（1行に収まらない。台帳を直すと消える）
        if (inn.length + cont.length > 1 || out.length + cont.length > 1) {
          line[2] = MOVE.clash;
          values.push(line);
          return;
        }
        var o = out[0] || null, n = inn[0] || null, c = cont[0] || null;
        var t = n || c;  // 今夜泊まる組
        line[2] = c ? MOVE.stay : (o && n) ? MOVE.both : o ? MOVE.out : n ? MOVE.into : MOVE.none;
        if (o) {
          line[3] = peopleWords(o, ctx);
          line[13] = peopleSum(o);
        }
        if (t) {
          line[4] = peopleWords(t, ctx);
          if (n) line[5] = String(n.checkinTime || '').trim() || defTime;
          var total = YDates.diffDays(t.checkin, t.checkout);
          if (total >= 2) line[6] = (YDates.diffDays(t.checkin, d) + 1) + '泊目／' + total + '泊';
          if (bike(t)) line[8] = MARK;
          if (abroad(t)) line[9] = MARK;
          line[10] = groupWords(t, ctx);
          line[12] = peopleSum(t);
        } else {
          // 今夜は空き。次にチェックインがある日（14日より先の予約も見る）
          var next = '';
          list.forEach(function (r) { if (r.checkin > d && (!next || r.checkin < next)) next = r.checkin; });
          line[7] = next;
        }
        values.push(line);
      });
    }
    return { name: SHEET, headers: HEADERS.slice(), values: values, numberCols: NUMBER_COLS.slice() };
  }

  /**
   * 中身の短い目印。前に書いた物と同じなら、シートを書き直さない（5分おきの回で毎回書かないため）。
   * 日付が変わると窓が1日動くので、目印も変わる
   */
  function signature(model) {
    var s = JSON.stringify(model.values);
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul ? Math.imul(h, 16777619) : (h * 16777619) | 0;
    }
    return s.length + ':' + ('0000000' + (h >>> 0).toString(16)).slice(-8);
  }

  return {
    SHEET: SHEET,
    DAYS: DAYS,
    HEADERS: HEADERS,
    NUMBER_COLS: NUMBER_COLS,
    MOVE: MOVE,
    roomLabel: roomLabel,
    roomCode: roomCode,
    peopleSum: peopleSum,
    bike: bike,
    abroad: abroad,
    signature: signature,
    build: build
  };
})();
