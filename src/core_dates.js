/**
 * 日付の計算（GAS の機能を使わない部分）。
 * 日付は 'YYYY-MM-DD' の文字で持ち、計算は世界標準時の数え方でする（タイムゾーンに左右されない）。
 */
var YDates = (function () {
  var WD_JA = ['日', '月', '火', '水', '木', '金', '土'];
  var WD_EN = [
    ['sunday', 'sun'], ['monday', 'mon'], ['tuesday', 'tues', 'tue'], ['wednesday', 'wed'],
    ['thursday', 'thurs', 'thur', 'thu'], ['friday', 'fri'], ['saturday', 'sat']
  ];
  var MONTHS_EN = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  var DAY_MS = 86400000;

  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function isInt(v) { return typeof v === 'number' && isFinite(v) && Math.floor(v) === v; }

  function ymd(y, m, d) { return y + '-' + pad2(m) + '-' + pad2(d); }

  function isValid(y, m, d) {
    if (!isInt(y) || !isInt(m) || !isInt(d)) return false;
    if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
    var t = new Date(Date.UTC(y, m - 1, d));
    return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
  }

  function parse(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s === null || s === undefined ? '' : s));
    if (!m) return null;
    var y = +m[1], mo = +m[2], d = +m[3];
    return isValid(y, mo, d) ? { y: y, m: mo, d: d } : null;
  }

  function isYmd(s) { return parse(s) !== null; }

  function toUtcMs(s) {
    var p = parse(s);
    return p ? Date.UTC(p.y, p.m - 1, p.d) : NaN;
  }

  function fromUtcMs(ms) {
    var t = new Date(ms);
    return ymd(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
  }

  function addDays(s, n) {
    var ms = toUtcMs(s);
    return isNaN(ms) ? null : fromUtcMs(ms + n * DAY_MS);
  }

  /** b − a の日数 */
  function diffDays(a, b) {
    var x = toUtcMs(a), y = toUtcMs(b);
    if (isNaN(x) || isNaN(y)) return null;
    return Math.round((y - x) / DAY_MS);
  }

  function weekday(s) {
    var ms = toUtcMs(s);
    return isNaN(ms) ? null : new Date(ms).getUTCDay();
  }

  function weekdayJa(s) {
    var w = weekday(s);
    return w === null ? '' : WD_JA[w];
  }

  function daysInMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }

  /** その週の月曜日 */
  function mondayOf(s) {
    var w = weekday(s);
    if (w === null) return null;
    return addDays(s, w === 0 ? -6 : 1 - w);
  }

  function nfkc(s) {
    s = String(s === null || s === undefined ? '' : s);
    return s.normalize ? s.normalize('NFKC') : s;
  }

  /**
   * 文の中の曜日を、出てきた順に 0〜6 の配列で返す。
   * 例: 「2026年12月5日（土）」→ [6]、「Sat, 9 Jan 2027」→ [6]
   */
  function weekdayTokens(text) {
    var t = nfkc(text);
    var found = [];
    var re = /(?:\(\s*([日月火水木金土])\s*(?:曜日?)?\s*\))|(?:([日月火水木金土])曜)/g;
    var m;
    while ((m = re.exec(t)) !== null) {
      found.push({ pos: m.index, wd: WD_JA.indexOf(m[1] || m[2]) });
    }
    var low = t.toLowerCase();
    var reEn = /[a-z]+/g;
    while ((m = reEn.exec(low)) !== null) {
      for (var i = 0; i < 7; i++) {
        if (WD_EN[i].indexOf(m[0]) >= 0) { found.push({ pos: m.index, wd: i }); break; }
      }
    }
    found.sort(function (a, b) { return a.pos - b.pos; });
    return found.map(function (f) { return f.wd; });
  }

  /** 書かれた曜日の文字（「土」「土曜日」「Sat」など）→ 0〜6。読めなければ null */
  function weekdayFromText(text) {
    var tokens = weekdayTokens(text);
    if (tokens.length) return tokens[0];
    var t = nfkc(text).trim();
    var i = WD_JA.indexOf(t.charAt(0));
    if (i >= 0 && (t.length === 1 || /^[日月火水木金土]曜/.test(t))) return i;
    return null;
  }

  /** 英語の月の名前（Jan, January など）が文に含まれていれば 1〜12 の配列 */
  function monthsInText(text) {
    var low = nfkc(text).toLowerCase();
    var out = [];
    var re = /[a-z]+/g;
    var m;
    while ((m = re.exec(low)) !== null) {
      var w = m[0];
      if (w.length < 3) continue;
      var idx = MONTHS_EN.indexOf(w.slice(0, 3));
      if (idx >= 0 && ('january february march april may june july august september october november december sept'.split(' ').indexOf(w) >= 0 || w.length === 3)) {
        out.push(idx + 1);
      }
    }
    return out;
  }

  /** 受信日の前日以降で最初に来る (月, 日) の年 */
  function inferYear(m, d, refYmd) {
    var ref = parse(refYmd);
    if (!ref) return null;
    var floor = addDays(refYmd, -1);
    for (var y = ref.y; y <= ref.y + 1; y++) {
      if (isValid(y, m, d) && ymd(y, m, d) >= floor) return y;
    }
    return null;
  }

  /** after より後で最初に来る (月, 日) の年（チェックアウト日の年を決めるとき） */
  function yearAfter(m, d, afterYmd) {
    var a = parse(afterYmd);
    if (!a) return null;
    for (var y = a.y; y <= a.y + 1; y++) {
      if (isValid(y, m, d) && ymd(y, m, d) > afterYmd) return y;
    }
    return null;
  }

  /** 「15:00」「15時30分」「16:00ごろ」「午後3時」「around 7pm」→ 'HH:MM'。読めなければ null */
  function normalizeTime(text) {
    if (text === null || text === undefined) return null;
    var t = nfkc(text).toLowerCase();
    var pm = /午後|\bpm\b|\bp\.m\./.test(t);
    var am = /午前|\bam\b|\ba\.m\./.test(t);
    var m = /(\d{1,2})\s*(?::|時)\s*(\d{2})?/.exec(t);
    var h = null, mi = 0;
    if (m) {
      h = +m[1];
      mi = m[2] ? +m[2] : 0;
      if (/半/.test(t.slice(m.index, m.index + m[0].length + 2)) && !m[2]) mi = 30;
      var after = t.slice(m.index + m[0].length, m.index + m[0].length + 4);
      if (/^\s*pm/.test(after)) pm = true;
    } else {
      m = /(\d{1,2})\s*(am|pm)/.exec(t);
      if (m) {
        h = +m[1];
        if (m[2] === 'pm') pm = true;
        if (m[2] === 'am') am = true;
      }
    }
    if (h === null) return null;
    if (pm && h < 12) h += 12;
    if (am && !pm && h === 12) h = 0;
    // 「24:00」「25:30」のような夜中の到着は、その日の夜として 29:59 まで書かれたとおりに残す（楽天の見本 12/10 の「24:00」）
    if (h > 29 || mi > 59) return null;
    return pad2(h) + ':' + pad2(mi);
  }

  /** 人が入れた日付（2027/1/8・2027-1-8・2027年1月8日）を YYYY-MM-DD にそろえる。読めなければそのまま */
  function looseYmd(v) {
    var s = nfkc(v).trim();
    var m = /^(\d{4})\s*[\/\-.年]\s*(\d{1,2})\s*[\/\-.月]\s*(\d{1,2})\s*日?$/.exec(s);
    if (!m || !isValid(+m[1], +m[2], +m[3])) return s;
    return ymd(+m[1], +m[2], +m[3]);
  }

  return {
    WD_JA: WD_JA,
    ymd: ymd,
    isValid: isValid,
    parse: parse,
    isYmd: isYmd,
    addDays: addDays,
    diffDays: diffDays,
    weekday: weekday,
    weekdayJa: weekdayJa,
    daysInMonth: daysInMonth,
    mondayOf: mondayOf,
    nfkc: nfkc,
    weekdayTokens: weekdayTokens,
    weekdayFromText: weekdayFromText,
    monthsInText: monthsInText,
    inferYear: inferYear,
    yearAfter: yearAfter,
    normalizeTime: normalizeTime,
    looseYmd: looseYmd
  };
})();
