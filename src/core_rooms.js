/**
 * 部屋の見分け（GAS の機能を使わない部分）。
 * AI の当て推量は信じず、設定シートの「別名」に当たったときだけ部屋を決める。
 * 先に部屋の欄で探し、決まらなければ施設名で探す（返り値の by で、どちらで当たったかが分かる）。
 * ただし検算（YCheck.interpret）は、施設名だけで当たった部屋は使わずに【要確認】に回す（11/28。宿研の契約と棟の対応が分かるまで）。
 *
 * 当て方の決まり（見本の部屋の名前でつまずかないため）
 * - 名前は、空白と区切りの記号を除いた形（そろえた形）で探す。名前の前後の字は、除く前の文で確かめる。
 * - 長い名前から順に当てる。ほかの名前に使った文字は使わない。同じ長さの名前は一緒に当てる。
 *   名前をそろえると Ⅰ は I、Ⅱ は II になるので、「しおⅠ」は「しおⅡ」の一部になる。短いほうを先に当てると、しおⅡの予約がⅠにも当たる。
 * - Ⅰ・Ⅱ や数字で終わる名前は、元の文ですぐあとに英字・数字・「名」「棟」などが続くときは当てない。
 *   かっこをまたいで当てない（「しお（1棟貸切）」「しお 2名」「Shio Indoor」を、しおⅠ・Ⅱにしない）。
 * - 1文字の漢字の名前（暁・雫・蘭・桐など）、3文字までの漢字・かなの名前（若草・朝霧・ひなた）、3文字までの英字の名前は、
 *   前後がつながった言葉でないときだけ当てる（「桐山」「鈴蘭」「若草色」「ひなたぼっこ」「Ranch」に当てない）。
 * - 名前が「同じ言葉＋番号」だけ違う部屋（しおⅠ・しおⅡ）は組にする。部屋の欄に「しお」だけがあって番号がなければ、
 *   どちらかには決めずに組で返す（status 'group'）。台帳に入れるときに空いている方を選ぶ。
 * - 数字と、どの部屋にもありそうな言葉（GENERIC・KIND・GRADE）だけでできた名前（「ヴィラ」「1ベッドルーム ハウス」。ぴったりだけの名前）は、
 *   部屋の欄の全体がぴったり同じときだけ当てる。頭の「客室タイプ :」なども外して比べる（Booking.com の5つ。12/9）。
 *   返り値の by は 'exact'。棟の名前がメールにあるかは検算（YCheck.interpret）で確かめる。
 */
var YRooms = (function () {
  var WS = /[\s　]/;
  var PUNCT = /[「」『』【】\[\]()（）<>＜＞"'“”‘’・･·.,、。:：\-‐−–—_~〜～\/／|｜!！?？]/;
  var BRACKET = /[「」『』【】\[\]()（）<>＜＞"'“”‘’]/;
  var KANJI = /[㐀-䶿一-鿿豈-﫿々〆]/;
  var HIRAGANA = /[ぁ-ゖゝゞ]/;
  var COUNT_UNIT = /^([名室棟人泊階部組号]|adult|guest|person|people|pax|night|bed)/;
  var LIST_SEP = /[、,，・･／\/|｜]/;
  // 部屋の欄の頭の見出し（「客室タイプ :」「Room type:」）。ぴったりだけの名前を比べるときに外す
  var HEAD = /^[\s　]*(?:客室タイプ|部屋タイプ|客室名|部屋名|客室|部屋|room\s*type|room\s*name|room)[\s　]*[:：][\s　]*/;
  // 部屋の欄の頭の客室の番号（「客室 1」「客室 1 /」）。AI が客室の段の見出しまで写したとき（「客室 1 客室タイプ :ヴィラ」）に外して、
  // ぴったりだけの名前と比べる（Booking.com の複数棟の見本 12/13。2回の読みの片方だけがこう写すと、食い違いで【要確認】になっていた）
  var ROOM_NO = /^[\s　]*(?:客室|部屋|room)[\s　]*\d{1,2}[\s　]*[\/／:：・]?[\s　]*/;
  // AI が客室の段を丸ごと部屋の欄に写したとき（「客室 1 宿泊者名 :… 客室タイプ :ヴィラ 宿泊人数 :…」）の、見出し「客室タイプ :」の値。
  // 見出しが1つだけのときに、次の見出し（「宿泊人数 :」など）か行の終わりまでを取り、ぴったりだけの名前と比べる形に足す
  // （Booking.com の変更。2回の読みの片方だけがこう写すと、部屋が決まらずに食い違いで【要確認】になっていた）。
  // 見出しが2つ以上（2部屋の段を1つに写した）・見出しの前に印がある（「《★》客室タイプ」＝部屋が替わった）ときは取らない。
  // 値に「(変更前:…)」が続くときは、値がぴったりの名前にならないので当たらない
  var TYPE_IN = /(^|[\s　])(?:客室タイプ|部屋タイプ|room\s*type)[\s　]*[:：][\s　]*/g;
  var NEXT_HEAD = /\r?\n|[\s　]+[^\s　:：]+[\s　]*[:：]/;
  // 行頭の引用の記号と印（「> 」「●」「《★》」など）。本文の部屋の行を数えるときに外す
  var LEAD = /^[\s　>＞|｜●○◎◆◇■□・･*＊★☆《》\-]*/;

  /** 前後を確かめるときの形（区切りの記号は残す） */
  function light(s) { return YDates.nfkc(s).toLowerCase(); }

  /** そろえた形と、そろえた形の1字ごとの「元の文（light）での位置」 */
  function normMap(s) {
    var l = light(s);
    var t = '', map = [];
    for (var i = 0; i < l.length; i++) {
      var ch = l.charAt(i);
      if (WS.test(ch) || PUNCT.test(ch)) continue;
      t += ch;
      map.push(i);
    }
    return { t: t, map: map, l: l };
  }

  function norm(s) { return normMap(s).t; }

  /** 頭の見出し（「客室タイプ :」など）を外して、そろえた形 */
  function headless(text) {
    var l = light(text === null || text === undefined ? '' : text);
    var h = HEAD.exec(l);
    return norm(h ? l.slice(h[0].length) : l);
  }
  /** 部屋の欄の中の「客室タイプ :」の値（l は light の形。見出しが1つだけのとき。なければ空） */
  function typeValue(l) {
    var at = [], m;
    TYPE_IN.lastIndex = 0;
    while ((m = TYPE_IN.exec(l)) !== null) at.push(m.index + m[0].length);
    if (at.length !== 1) return '';
    var rest = l.slice(at[0]);
    var end = NEXT_HEAD.exec(rest);
    return end ? rest.slice(0, end.index) : rest;
  }
  /** ぴったりだけの名前と比べる形（見出しのあるときは、見出しごとの形と外した形の2つ。客室の段を丸ごと写したときは客室タイプの値も） */
  function exactKeys(text) {
    var l = light(text === null || text === undefined ? '' : text);
    var keys = [norm(l)];
    var h = HEAD.exec(l);
    if (h) keys.push(norm(l.slice(h[0].length)));
    var n = ROOM_NO.exec(l);
    if (n) {
      var rest = l.slice(n[0].length), h2 = HEAD.exec(rest);
      keys.push(norm(rest));
      if (h2) keys.push(norm(rest.slice(h2[0].length)));
    }
    var tv = typeValue(l);
    if (tv) keys.push(norm(tv));
    return keys.filter(function (k) { return k; });
  }

  /** 漢字・かなの名前の前後にあると、つながった言葉とみなす字（漢字と、「の」以外のひらがな） */
  function joinsJa(ch) { return !!ch && (KANJI.test(ch) || (HIRAGANA.test(ch) && ch !== 'の')); }
  /** 短い英字の名前の前後にあると、つながった言葉とみなす字 */
  function joinsEn(ch) { return !!ch && /[a-z0-9]/.test(ch); }

  function splitAliases(cell) {
    return String(cell === null || cell === undefined ? '' : cell)
      .split(/[、,，\n;；]/)
      .map(function (s) { return s.trim(); })
      .filter(function (s) { return s.length > 0; });
  }

  /** 名前の終わりが Ⅰ・Ⅱ（I・V・X の並び）か数字か。終わりの字の種類を返す（なければ空） */
  function tailKind(raw) {
    var l = light(raw).replace(/[\s　]+$/, '');
    if (/\d$/.test(l)) return 'digit';
    if (/(?:^|[^a-z])[ivx]+$/.test(l)) return 'roman';
    return '';
  }

  /** 前後を確かめる、短い漢字・かなの名前か（3文字まで・漢字かひらがなだけ） */
  function isShortJa(n) {
    if (n.length > 3) return false;
    for (var i = 0; i < n.length; i++) if (!KANJI.test(n.charAt(i)) && !HIRAGANA.test(n.charAt(i))) return false;
    return true;
  }

  /** 1つの部屋の索引（raw: 部屋の名前と別名の元の書き方） */
  function entryOf(id, name, raw) {
    var all = [], long = [], singles = [], shorts = [], exact = [];
    raw.forEach(function (r) {
      var n = norm(r);
      if (!n) return;
      // ぴったりだけの名前は、部分一致の表（long・singles・shorts）に入れない。人が打つ欄と点検のために aliases には入れる
      var hn = headless(r);
      if (exactOnly(hn)) {
        if (exact.indexOf(hn) < 0) exact.push(hn);
        if (all.indexOf(hn) < 0) all.push(hn);
        return;
      }
      if (n.length === 1) {
        if (!KANJI.test(n)) return;
        if (singles.indexOf(n) < 0) singles.push(n);
      } else if (/^[a-z]{2,3}$/.test(n)) {
        if (shorts.indexOf(n) < 0) shorts.push(n);
      } else {
        var tail = tailKind(r);
        var have = long.filter(function (x) { return x.a === n; })[0];
        if (have) { if (tail && !have.tail) have.tail = tail; }
        else long.push({ a: n, tail: tail, ja: isShortJa(n) });
      }
      if (all.indexOf(n) < 0) all.push(n);
    });
    return { id: id, name: name, raw: raw, aliases: all, long: long, singles: singles, shorts: shorts, exact: exact };
  }

  /**
   * rooms: [{id, name, aliases: '別名の文字（読点区切り）' または配列, capacity, color, order}]
   * 返り値: 当てはめに使う索引
   *   aliases: そろえた名前すべて（重なりの点検用） / raw: 元の書き方
   *   long: 2文字以上の名前 [{a, tail, ja}]（そろえた文字で探す）
   *   singles: 1文字の漢字の名前 / shorts: 3文字までの英字の名前（前後を確かめて探す）
   *   exact: ぴったりだけの名前（見出しを外してそろえた形。部屋の欄の全体が同じときだけ当てる）
   */
  function buildIndex(rooms) {
    return rooms.map(function (r) {
      var list = Array.isArray(r.aliases) ? r.aliases.slice() : splitAliases(r.aliases);
      list.push(r.name);
      return entryOf(r.id, r.name, list);
    });
  }

  /**
   * そろえた文の pos〜end に当たった名前を、元の文で確かめる。
   * - Ⅰ・Ⅱや数字で終わる名前: かっこをまたがない。すぐあとに英字・数字・「名」「棟」などが続かない
   * - 短い漢字・かなの名前: 前後がつながった言葉でない
   */
  function boundaryOk(c, m, pos, end) {
    var ls = m.map[pos], le = m.map[end - 1] + 1;
    var before = m.l.charAt(ls - 1), after = m.l.charAt(le);
    if (c.tail) {
      var span = m.l.slice(ls, le);
      // かっこや「、」「,」などの区切りをまたいで当てない（「しお（1棟貸切）」「しお、2 名」「Shio, 2 adults」）
      if (BRACKET.test(span) || LIST_SEP.test(span)) return false;
      if (c.tail === 'roman' && /[a-z0-9]/.test(after)) return false;
      if (c.tail === 'digit' && /[0-9]/.test(after)) return false;
      // 名前のあと（空白を飛ばして）に「名」「棟」や adults などが続けば、人数・棟数の数字とみなす
      if (COUNT_UNIT.test(m.l.slice(le).replace(/^[\s　]+/, ''))) return false;
    }
    if (c.ja && (joinsJa(before) || joinsJa(after))) return false;
    return true;
  }

  /** 元の文の i 字目が、長い名前に使われているか */
  function usedAt(m, used, i) {
    for (var k = 0; k < m.map.length; k++) if (m.map[k] === i) return !!used[k];
    return false;
  }

  /** 文に当たる部屋の番号（索引の順） */
  function hits(text, index) {
    var m = normMap(text);
    var t = m.t;
    if (!t) return [];
    var found = {};
    var cands = [];
    index.forEach(function (r) {
      (r.long || []).forEach(function (x) { cands.push({ id: r.id, a: x.a, tail: x.tail, ja: x.ja }); });
    });
    cands.sort(function (x, y) { return y.a.length - x.a.length; });
    // 同じ長さの名前は一緒に当てる（同じ別名が2つの部屋にあれば、両方に当たって「2つ以上の部屋」になる）
    var used = [];
    var i = 0;
    while (i < cands.length) {
      var len = cands[i].a.length, group = [];
      while (i < cands.length && cands[i].a.length === len) group.push(cands[i++]);
      var marks = [];
      group.forEach(function (c) {
        var from = 0, pos;
        while ((pos = t.indexOf(c.a, from)) >= 0) {
          from = pos + 1;
          var end = pos + c.a.length;
          if (!boundaryOk(c, m, pos, end)) continue;
          var free = true;
          for (var k = pos; k < end; k++) if (used[k]) { free = false; break; }
          if (!free) continue;
          marks.push([pos, end]);
          found[c.id] = true;
        }
      });
      marks.forEach(function (mk) { for (var k = mk[0]; k < mk[1]; k++) used[k] = true; });
    }
    // 1文字の漢字・短い英字の名前（長い名前に使った文字は使わない）
    function alone(w, joins) {
      var from = 0, pos;
      while ((pos = m.l.indexOf(w, from)) >= 0) {
        from = pos + 1;
        if (joins(m.l.charAt(pos - 1)) || joins(m.l.charAt(pos + w.length))) continue;
        if (usedAt(m, used, pos)) continue;
        return true;
      }
      return false;
    }
    index.forEach(function (r) {
      (r.singles || []).forEach(function (ch) { if (alone(ch, joinsJa)) found[r.id] = true; });
      (r.shorts || []).forEach(function (w) { if (alone(w, joinsEn)) found[r.id] = true; });
    });
    return index.filter(function (r) { return found[r.id]; }).map(function (r) { return r.id; });
  }

  /** 番号の値（数字か、そろえた Ⅰ・Ⅱ の i・v・x の並び） */
  function numeralValue(s) {
    if (/^\d+$/.test(s)) return Number(s);
    var v = { i: 1, v: 5, x: 10 }, total = 0;
    for (var i = 0; i < s.length; i++) {
      var cur = v[s.charAt(i)], next = v[s.charAt(i + 1)] || 0;
      total += cur < next ? -cur : cur;
    }
    return total;
  }

  /**
   * 同じ種類の部屋の組。名前か別名が「同じ言葉＋番号（Ⅰ・Ⅱ・①・②・1・2）」だけ違う部屋を1つの組にする。
   * いまの部屋では、しおⅠ・しおⅡ（しお・潮・Shio）だけが組になる。予約サイトはしおを「1日2棟」の1つの種類で売っていて、
   * 予約の知らせにⅠかⅡかが書かれない。ⅠかⅡかは宿が決める。
   * 返り値: [{stem: そろえた言葉, ja: 漢字・かなの言葉か, ids: 番号の小さい順の部屋番号, values: それぞれの番号}]
   */
  function groupsOf(index) {
    var by = {};
    index.forEach(function (r) {
      (r.raw || []).forEach(function (raw) {
        // ぴったりだけの名前（「ルーム 1」「ルーム 2」）では組を作らない
        if (exactOnly(headless(raw))) return;
        var l = light(raw).replace(/[\s　]+$/, '');
        var m = /^(.*?)([\s　]*)(\d+|[ivx]+)$/.exec(l);
        if (!m || !m[1]) return;
        // Akatsuki・Shizuku・Ran の終わりの i は番号ではない（英字のすぐあとの i・v・x は、空白がなければ番号とみなさない）
        if (/^[ivx]+$/.test(m[3]) && !m[2] && /[a-z]$/.test(m[1])) return;
        var key = norm(m[1]);
        if (!key) return;
        var g = by[key] = by[key] || { stem: key, members: {} };
        var val = numeralValue(m[3]);
        if (!(r.id in g.members) || val < g.members[r.id]) g.members[r.id] = val;
      });
    });
    return Object.keys(by).map(function (k) { return by[k]; })
      .filter(function (g) { return Object.keys(g.members).length >= 2; })
      .map(function (g) {
        var ids = Object.keys(g.members).sort(function (a, b) { return g.members[a] - g.members[b]; });
        return { stem: g.stem, ja: !/[a-z0-9]/.test(g.stem), ids: ids, values: ids.map(function (id) { return g.members[id]; }) };
      });
  }

  /** 組の言葉（「しお」）が文に出てくる所の、終わりの位置（元の文での位置）。前後がつながった言葉（「しおり」「暮らし」「Shiojiri」）は数えない */
  function stemEnds(m, g) {
    var out = [], from = 0, pos;
    while ((pos = m.t.indexOf(g.stem, from)) >= 0) {
      from = pos + 1;
      var ls = m.map[pos], le = m.map[pos + g.stem.length - 1] + 1;
      var before = m.l.charAt(ls - 1), after = m.l.charAt(le);
      if (g.ja ? (joinsJa(before) || joinsJa(after)) : (/[a-z0-9]/.test(before) || /[a-z0-9]/.test(after))) continue;
      out.push(le);
    }
    return out;
  }

  /**
   * 部屋の欄に、組の言葉（「しお」）だけがあって番号がないか。返り値は組の部屋番号（なければ null）。
   * - 言葉の前後がつながった言葉なら当てない（「しおり」「暮らし」「満潮」「Shiojiri」）
   * - 言葉のすぐあとに番号が続くなら、どちらの部屋か書いてあるかもしれないので、組では決めない（「しお2」「しお12」「しお 2」は人に回す）。
   *   ただし「しお 2名」のように数のあとに「名」「棟」などが続くのは人数・棟数とみなし、組で決めてよい
   * - 2つ以上の別の組に当たれば決めない
   */
  function groupHit(text, index) {
    if (!text) return null;
    var groups = groupsOf(index);
    if (!groups.length) return null;
    var m = normMap(text);
    var found = [];
    groups.forEach(function (g) {
      var ok = stemEnds(m, g).some(function (le) {
        var rest = m.l.slice(le);
        if (/^(\d|[ivx](?![a-z]))/.test(rest)) return false;
        // 開きかっこのすぐあとの番号も同じ（「しお（2棟目）」「しお（1棟貸切）」は人に回す。閉じかっこのあとの「【しお】<1日2棟>」は組で決めてよい）
        if (/^[（(［\[「『【〈<＜][\s　]*(\d|[ivx](?![a-z]))/.test(rest)) return false;
        var num = /^[\s　]+(\d+|[ivx]+)(?![a-z0-9])[\s　]*/.exec(rest);
        return !(num && !COUNT_UNIT.test(rest.slice(num[0].length)));
      });
      if (ok) found.push(g);
    });
    var sets = found.map(function (g) { return g.ids.join(','); }).filter(function (x, i, a) { return a.indexOf(x) === i; });
    if (sets.length !== 1) return null;
    return found[0].ids.slice();
  }

  /** 部屋の欄の全体が、ぴったりだけの名前と同じ部屋（索引の順） */
  function exactIds(text, index) {
    var keys = exactKeys(text);
    return index.filter(function (r) { return (r.exact || []).some(function (e) { return keys.indexOf(e) >= 0; }); }).map(function (r) { return r.id; });
  }
  /** 当たったぴったりだけの名前（そろえた形。なければ空） */
  function exactKeyOf(text, index) {
    var keys = exactKeys(text);
    for (var i = 0; i < index.length; i++) {
      for (var j = 0; j < (index[i].exact || []).length; j++) if (keys.indexOf(index[i].exact[j]) >= 0) return index[i].exact[j];
    }
    return '';
  }

  /**
   * ぴったりだけの名前 key（そろえた形）が、本文の部屋の行に出てくる数。
   * 行頭の引用の記号と印・見出し（「客室タイプ :」など）を除いた値が、その名前とぴったり同じ行だけを数える。
   * 長い名前の一部（「スタンダード ヴィラ」の中の「ヴィラ」）・ほかの言葉と同じ行（「[ヴィラ] [禁煙]」）・プランやリクエストの文の中は数えない。
   * 部屋の数と、長い名前を縮めて写したか（「スタンダード ヴィラ」を「ヴィラ」）の確かめに使う
   */
  function exactCount(text, key) {
    if (!key) return 0;
    return lineValues(text).filter(function (v) { return v === key; }).length;
  }
  /** 本文の部屋の行のうち、値がどれかのぴったりだけの名前と同じ行の数（部屋の数の行がない通知で、AI が部屋を読み落としたかの確かめに使う） */
  function exactLines(text, index) {
    var keys = [];
    index.forEach(function (r) { (r.exact || []).forEach(function (e) { if (keys.indexOf(e) < 0) keys.push(e); }); });
    return lineValues(text).filter(function (v) { return keys.indexOf(v) >= 0; }).length;
  }
  /** 本文の行ごとの値（行頭の引用の記号と印・見出しを除いて、そろえた形） */
  function lineValues(text) {
    return String(text === null || text === undefined ? '' : text).split(/\r?\n/).map(function (line) { return headless(line.replace(LEAD, '')); });
  }

  /**
   * ぴったりだけの名前で部屋を決める（当たらなければ null）。
   * - 1部屋に当たればその部屋。組の部屋（しおⅠ・Ⅱ）なら、片方の行にだけ書いてあっても組で返す
   * - 番号で終わる名前（「ルーム 1」）は組に広げない（その部屋だけ）
   * - 組でない2部屋以上に当たれば決めない
   * - 施設名が別の部屋を指していれば決めない（今の部屋の欄と施設名の食い違いと同じ）
   */
  function exactHit(roomText, facilityText, index) {
    var ids = exactIds(roomText, index);
    if (!ids.length) return null;
    var hitKey = exactKeyOf(roomText, index);
    var groups = groupsOf(index);
    var all = [];
    ids.forEach(function (id) {
      var g = /\d$/.test(hitKey) ? null : groups.filter(function (x) { return x.ids.indexOf(id) >= 0; })[0];
      (g ? g.ids : [id]).forEach(function (x) { if (all.indexOf(x) < 0) all.push(x); });
    });
    var key = all.slice().sort().join(',');
    var grp = all.length > 1 ? groups.filter(function (x) { return x.ids.slice().sort().join(',') === key; })[0] : null;
    if (all.length > 1 && !grp) return { status: 'ambiguous', id: null, ids: all, by: 'room' };
    var b = hits(facilityText, index);
    var named = b.concat(groupHit(facilityText, index) || []);
    if (b.length && !all.some(function (id) { return named.indexOf(id) >= 0; })) return { status: 'ambiguous', id: null, ids: all.concat(b), by: 'room+facility' };
    return grp ? { status: 'group', id: null, ids: grp.ids.slice(), by: 'exact', key: hitKey } : { status: 'ok', id: all[0], ids: all, by: 'exact', key: hitKey };
  }

  /**
   * 決めた部屋の名前が文にあるか（ぴったりだけの名前で決めたときの止めに使う）。
   * 部屋の名前と別名（ぴったりだけの名前は除く）で探す。組の部屋なら、組の言葉（「しお」）があってもよい
   */
  function namedIn(text, ids, index) {
    var sub = index.filter(function (r) { return ids.indexOf(r.id) >= 0; });
    if (hits(text, sub).length) return true;
    var g = groupHit(text, index);
    return !!g && ids.length > 0 && ids.every(function (id) { return g.indexOf(id) >= 0; });
  }

  /**
   * 部屋の欄 → 施設名 の順に、別名に当たる部屋を探す。
   * 返り値: {status: 'ok'|'none'|'ambiguous'|'group', id, ids, by, key}
   * 'group' は、部屋の欄に組の言葉（しお）だけがあって番号がないとき。ids は組の部屋（番号の小さい順）。
   * どちらに入れるかは台帳に入れるとき（YLedger.placeGroups）に、空いている方を選ぶ。
   * ぴったりだけの名前で決めたときは by が 'exact' で、key に当たった名前（そろえた形）が入る
   */
  function match(roomText, facilityText, index) {
    var ex = exactHit(roomText, facilityText, index);
    if (ex) return ex;
    var a = hits(roomText, index);
    var b = hits(facilityText, index);
    if (a.length === 1) {
      // 部屋の欄と施設名が別の部屋を指していたら決めない
      if (b.length && b.indexOf(a[0]) < 0) return { status: 'ambiguous', id: null, ids: a.concat(b), by: 'room+facility' };
      return { status: 'ok', id: a[0], ids: a, by: 'room' };
    }
    if (a.length > 1) return { status: 'ambiguous', id: null, ids: a, by: 'room' };
    var g = groupHit(roomText, index);
    if (g) {
      var out = b.filter(function (id) { return g.indexOf(id) < 0; });
      if (out.length) return { status: 'ambiguous', id: null, ids: g.concat(out), by: 'room+facility' };
      return { status: 'group', id: null, ids: g, by: 'room' };
    }
    if (b.length === 1) return { status: 'ok', id: b[0], ids: b, by: 'facility' };
    if (b.length > 1) return { status: 'ambiguous', id: null, ids: b, by: 'facility' };
    return { status: 'none', id: null, ids: [], by: null };
  }

  // ---- 人が打つ「部屋」の欄（「要確認」シート・台帳） ----
  // メールの文から部屋を探す hits とは別。人が打った言葉なので、部屋の番号・名前・別名とぴったり同じときだけ決める（長い文の中から拾わない）。
  var CELL_SEP = /[・･、､,，;；\/／|｜&＆+＋\n\r]/;
  var KANJI_NUM = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10 };

  /**
   * 1つの言葉を部屋にする。返り値: {id（決まらなければ空）, group（組のどちらか分からないときの部屋番号）}
   * - 部屋の番号（R5・r5・Ｒ５）、部屋の名前・別名（しおⅠ・潮Ⅰ・暁棟。全角と半角・空白・かっこの違いは気にしない）
   * - 組の言葉と番号（しお1・しお 1・しお①・しお一・Shio 1）
   */
  function readRoomWord(word, index) {
    var id = YDates.nfkc(word).replace(/[\s　]+/g, '').toUpperCase();
    var byId = index.filter(function (r) { return String(r.id).toUpperCase() === id; })[0];
    if (byId) return { id: byId.id, group: null };
    var n = norm(word);
    if (!n) return { id: '', group: null };
    var same = index.filter(function (r) { return r.aliases.indexOf(n) >= 0; });
    // 組の片方の行にだけ書いた、番号で終わらないぴったりだけの名前は、メールと同じく組として読む
    var g1 = same.length === 1 && exactOnly(n) && !/\d$/.test(n) ? groupsOf(index).filter(function (g) { return g.ids.indexOf(same[0].id) >= 0; })[0] : null;
    if (g1) return { id: '', group: g1.ids.slice() };
    if (same.length === 1) return { id: same[0].id, group: null };
    if (same.length > 1) return { id: '', group: same.map(function (r) { return r.id; }) };
    var groups = groupsOf(index);
    for (var i = 0; i < groups.length; i++) {
      var g = groups[i];
      if (n.indexOf(g.stem) !== 0) continue;
      var rest = n.slice(g.stem.length);
      if (!rest) return { id: '', group: g.ids.slice() };
      var val = /^(\d+|[ivx]+)$/.test(rest) ? numeralValue(rest) : (KANJI_NUM[rest] || 0);
      var at = g.values.indexOf(val);
      if (val && at >= 0) return { id: g.ids[at], group: null };
    }
    return { id: '', group: null };
  }

  /**
   * 人が打つ「部屋」の欄を読む。2部屋以上は「・」などで区切る（「しおⅠとしおⅡ」「しおⅠ しおⅡ」も、全部読めるときだけ分ける）。
   * 「しおⅠ?」の「?」は AI の当て推量の印、「?」だけはまだ決まっていない部屋。
   * 返り値: {items: [{id, guess, word, group}], ids: 番号の形（「R5?・?」。読めない言葉は「?」）, unsure: 「?」が残っているか, unknown: 読めない言葉}
   */
  function readRoomCell(cell, index) {
    var items = [];
    String(cell === null || cell === undefined ? '' : cell).split(CELL_SEP).forEach(function (part) {
      var w = part.replace(/[?？]/g, '').trim();
      var guess = /[?？]/.test(part);
      if (!w) {
        if (guess) items.push({ id: '', guess: true, word: '', group: null });
        return;
      }
      var r = readRoomWord(w, index);
      if (!r.id) {
        var subs = w.split(/[\s　]+|と/).filter(function (x) { return x; });
        if (subs.length >= 2) {
          var each = subs.map(function (x) { return readRoomWord(x, index); });
          if (each.every(function (x) { return x.id; })) {
            each.forEach(function (x, i) { items.push({ id: x.id, guess: guess, word: subs[i], group: null }); });
            return;
          }
        }
      }
      items.push({ id: r.id, guess: guess, word: w, group: r.group });
    });
    return {
      items: items,
      ids: items.map(function (x) { return x.id ? x.id + (x.guess ? '?' : '') : '?'; }).join('・'),
      unsure: items.some(function (x) { return x.guess; }),
      unknown: items.filter(function (x) { return !x.id && x.word; })
    };
  }

  /** 番号の形（「R5?・?」）を、人が読む名前の形（「しおⅠ?・?」）にする */
  function roomCellOf(roomIds, index) {
    return String(roomIds === null || roomIds === undefined ? '' : roomIds).split(/[・,、\s]+/).filter(function (x) { return x; }).map(function (x) {
      var id = x.replace(/\?$/, '');
      return (id ? nameOfId(index, id.toUpperCase()) : '') + (/\?$/.test(x) ? '?' : '');
    }).join('・');
  }

  // どの部屋にもありそうな言葉（別名にすると、別の棟の予約までその棟に入ってしまう）
  var GENERIC = ['一棟貸し切り', '一棟貸切', '一棟貸し', '一棟', '貸し切り', '貸切', '貸し', '名様まで', '名様', '名まで', '定員', '利用', '専用', '大人', '子ども', '子供',
    '和室', '洋室', '和洋', '客室', '部屋', 'タイプ', 'プラン', '禁煙', '喫煙', '朝食付き', '朝食', '素泊まり', 'キッチン付き', 'キッチンあり', 'キッチン', '寝室', '布団', 'ベッド',
    '古民家', '民家', '町家', '町屋', '別邸', '本館', '新館', '離れ', '土蔵', '蔵', '棟', '室',
    'entirehouse', 'entiretownhouse', 'entirehome', 'entire', 'private', 'machiya', 'annex', 'nonsmoking', 'smoking', 'breakfastincluded', 'breakfast', 'included', 'kitchen',
    'the', 'with', 'type', 'plan', 'guests', 'persons', 'people', 'max', 'upto', 'ldk'];
  // 部屋の種類の言葉と、格の言葉（12/3。予約サイトは客室に「ヴィラ」「スタンダード ヴィラ」のような名前を付ける）。
  // 種類だけ・格だけの名前は、ほかの棟の名前の一部にもなるので足さない。格と種類がそろった名前（「スタンダード ヴィラ」）は1つの客室の名前とみて足してよい
  var KIND = ['ゲストハウス', 'タウンハウス', 'ペントハウス', 'ハウス', 'ホリデーホーム', 'バケーションホーム', 'バケーションレンタル', 'ホーム', 'ヴィラ', 'ビラ', 'コテージ', 'シャレー', 'ロッジ', 'バンガロー',
    'アパートメント', 'アパート', 'コンドミニアム', 'スタジオ', 'スイート', 'メゾネット', 'ロフト', 'ベッドルーム', 'ダブル', 'ツイン', 'シングル', 'トリプル', 'ルーム', '貸別荘', '別荘', '一軒家', '戸建て', '戸建',
    'guesthouse', 'townhouse', 'house', 'holidayhome', 'vacationhome', 'vacationrental', 'home', 'villa', 'cottage', 'chalet', 'lodge', 'bungalow', 'apartment', 'condominium',
    'studio', 'suite', 'maisonette', 'loft', 'onebedroom', 'twobedroom', 'threebedroom', 'bedrooms', 'bedroom', 'double', 'twin', 'single', 'triple', 'room'];
  var GRADE = ['スタンダード', 'デラックス', 'スーペリア', 'エコノミー', 'プレミアム', 'エグゼクティブ', 'ラグジュアリー', 'コンフォート', 'クラシック', 'トラディショナル', 'モダン', 'ベーシック', 'ジュニア', 'グランド', 'ファミリー',
    'standard', 'deluxe', 'superior', 'economy', 'premium', 'executive', 'luxury', 'comfort', 'classic', 'traditional', 'modern', 'basic', 'junior', 'grand', 'family'];
  // 長い言葉から取りのぞく（「ベッドルーム」の前に「ルーム」を取ると「ベッド」が残る）
  var PLAIN = GENERIC.concat(KIND, GRADE).sort(function (a, b) { return b.length - a.length; });

  function hasAny(n, words) { return words.some(function (w) { return n.indexOf(w) >= 0; }); }

  /** ぴったりだけの名前か（n はそろえた形）。数字とどの部屋にもありそうな言葉を除くと何も残らず、2文字以上 */
  function exactOnly(n) { return !!n && n.length >= 2 && ownPart(n, '') === ''; }
  function isExactOnly(text) { return exactOnly(headless(text)); }
  /** 頭の客室の番号（「客室 1」「客室 1 /」）を外した書き方（そろえる前の形。番号がなければ空） */
  function dropRoomNo(text) {
    var l = light(text === null || text === undefined ? '' : text);
    var n = ROOM_NO.exec(l);
    return n ? l.slice(n[0].length) : '';
  }

  /** 数字と、どの部屋にもありそうな言葉（宿の名前も）を取りのぞいた残り */
  function ownPart(n, inn) {
    var t = (inn ? n.split(inn).join('') : n).replace(/\d+/g, '');
    PLAIN.forEach(function (w) { t = t.split(w).join(''); });
    return t;
  }

  /**
   * 組の部屋（しおⅠ・しおⅡ）の名前を、この部屋の別名に足してよいか。だめなら理由を返す。
   * 足してよいのは、番号でその部屋と分かる書き方だけ（「しお2」「Shio Room II」をしおⅡに）。番号のない「しお」を足すと、
   * 空いているほうに入れる決まり（YLedger.placeGroups）が効かなくなり、「しお2」までその部屋に入る
   */
  function groupNameProblem(text, mine, index) {
    var m = normMap(text);
    var id = readRoomWord(text, index).id;
    var g = groupsOf(index).filter(function (x) { return stemEnds(m, x).length > 0; })[0];
    if (!id && !g) return null;
    if (!id) {
      var tail = tailKind(text) && /(\d+|[ivx]+)$/.exec(m.l.replace(/[\s　]+$/, ''));
      var at = tail ? g.values.indexOf(numeralValue(tail[1])) : -1;
      if (at < 0) return '「' + text + '」は、' + g.ids.map(function (x) { return nameOfId(index, x); }).join('・') + ' のどちらにも当たる名前なので、別名にできない';
      id = g.ids[at];
    }
    return id === mine.id ? null : '「' + text + '」は' + nameOfId(index, id) + 'の名前なので、' + mine.name + 'の別名にできない';
  }

  function roomOfId(index, id) {
    for (var i = 0; i < index.length; i++) if (index[i].id === id) return index[i];
    return null;
  }
  function nameOfId(index, id) { var r = roomOfId(index, id); return r ? r.name : id; }

  /**
   * 別名に足してよいか。だめなら理由を返す。innName は設定の「宿の名前」。
   * - いくつもの部屋に当たる名前は足さない（12/3）: 種類だけ・格だけの名前（「ヴィラ」「スタンダード」）、宿の名前、番号のない組の名前（「しお」）。
   *   言葉の一覧で見分けるので、一覧にない言葉は断れない
   * - 当て方そのもの（hits）で確かめる: 足す前にほかの部屋に当たらない・足したあとはその部屋だけに当たる・
   *   ほかの部屋の名前と別名が、足したあとも今までどおりに当たる。
   * - ぴったりだけの名前（「スーペリア ヴィラ（キッチンあり）」）は、ぴったりの当て方で確かめる。足したあとも、ぴったり同じときだけ当たる。
   *   その部屋にもうある名前は「もう◯◯の別名です」と返す。ほかの部屋（同じ組は除く）の格と種類がそろった名前を含む名前は足さない
   */
  function aliasProblem(text, roomId, index, innName) {
    var n = norm(text);
    if (n.length < 2) return '名前が短すぎる';
    var mine = roomOfId(index, roomId);
    if (!mine) return '部屋シートにない部屋';
    var hx = headless(text), ex = exactOnly(hx);
    if (ex && (mine.exact || []).indexOf(hx) >= 0) return '「' + text + '」はもう' + mine.name + 'の別名です';
    var rest = ownPart(n, norm(innName));
    // 1文字の名前の部屋は、その1文字が残れば足してよい（「蘭棟」など）
    var ownSingle = (mine.singles || []).indexOf(rest) >= 0;
    if (rest.length < 2 && !ownSingle && !(hasAny(n, GRADE) && hasAny(n, KIND))) return '「' + text + '」はどの部屋にもありそうな名前なので、別名にできない';
    var overlap = function (ids) { return ids.filter(function (id) { return id !== roomId; })[0]; };
    var now = ex ? exactIds(text, index) : hits(text, index);
    var before = overlap(now);
    if (before) return '「' + text + '」はほかの部屋（' + nameOfId(index, before) + '）の名前と重なるので、別名にできない';
    if (ex) {
      // 「スタンダード ヴィラ（キッチンあり）」を暁に足すと、朝霧の「スタンダード ヴィラ」の言い換えが暁に入る
      var mates = groupsOf(index).filter(function (g) { return g.ids.indexOf(roomId) >= 0; })[0];
      for (var q = 0; q < index.length; q++) {
        var o = index[q];
        if (o.id === roomId || (mates && mates.ids.indexOf(o.id) >= 0)) continue;
        if ((o.exact || []).some(function (x) { return hasAny(x, GRADE) && hasAny(x, KIND) && hx.indexOf(x) >= 0; })) {
          return '「' + text + '」はほかの部屋（' + o.name + '）の名前を含むので、別名にできない';
        }
      }
    }
    if (!now.length) {
      // 宿の名前に入っている言葉を足すと、どの予約の宛名にも当たる
      if (innName && hits(innName, [entryOf(mine.id, mine.name, [text])]).length) return '「' + text + '」は宿の名前に入っている言葉なので、別名にできない';
      var group = groupNameProblem(text, mine, index);
      if (group) return group;
    }
    var next = index.map(function (r) { return r.id === roomId ? entryOf(r.id, r.name, r.raw.concat([text])) : r; });
    var after = ex ? exactIds(text, next) : hits(text, next);
    var other = overlap(after);
    if (other) return '「' + text + '」はほかの部屋（' + nameOfId(index, other) + '）の名前と重なるので、別名にできない';
    if (after.indexOf(roomId) < 0) return '「' + text + '」は、この書き方のままでは当てられない（前後の字を含めて書いてください）';
    for (var i = 0; i < index.length; i++) {
      var r = index[i];
      if (r.id === roomId) continue;
      for (var j = 0; j < r.raw.length; j++) {
        if (hits(r.raw[j], next).indexOf(roomId) >= 0) {
          return '「' + text + '」を足すと、ほかの部屋（' + r.name + '）の「' + r.raw[j] + '」まで当たってしまうので、別名にできない';
        }
      }
    }
    return null;
  }

  /** 宿の名前に部屋の別名が入っていないか（入っていると、部屋の欄が読めない予約がその部屋に入る） */
  function innConflicts(innName, index) {
    var out = [];
    if (!norm(innName)) return out;
    index.forEach(function (r) {
      r.raw.forEach(function (a) {
        if (!norm(a)) return;
        if (hits(innName, [entryOf(r.id, r.name, [a])]).length) out.push('宿の名前に「' + r.name + '」の別名「' + a + '」が入っている');
      });
    });
    return out.filter(function (x, i, arr) { return arr.indexOf(x) === i; });
  }

  /** 設定の別名どうしが2つの部屋に重なっていないか（設定の点検用） */
  function aliasConflicts(index) {
    var out = [];
    var groups = groupsOf(index);
    for (var i = 0; i < index.length; i++) {
      for (var j = i + 1; j < index.length; j++) {
        // 同じ組（しおⅠ・Ⅱ）の両方に書いたぴったりだけの名前（「1ベッドルーム ハウス」）は、組として当てるので知らせない
        var mates = groups.some(function (g) { return g.ids.indexOf(index[i].id) >= 0 && g.ids.indexOf(index[j].id) >= 0; });
        index[i].aliases.forEach(function (a) {
          index[j].aliases.forEach(function (b) {
            if (a === b && mates && (index[i].exact || []).indexOf(a) >= 0) return;
            if (a === b) out.push(index[i].name + ' と ' + index[j].name + ' の別名「' + a + '」が同じ');
          });
        });
      }
    }
    return out;
  }

  return {
    norm: norm, splitAliases: splitAliases, buildIndex: buildIndex, match: match, hits: hits, aliasConflicts: aliasConflicts,
    aliasProblem: aliasProblem, innConflicts: innConflicts, groupsOf: groupsOf, groupHit: groupHit,
    readRoomCell: readRoomCell, roomCellOf: roomCellOf, dropRoomNo: dropRoomNo,
    isExactOnly: isExactOnly, namedIn: namedIn, exactIds: exactIds, exactCount: exactCount,
    exactLines: exactLines
  };
})();
