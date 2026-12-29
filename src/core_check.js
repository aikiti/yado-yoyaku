/**
 * 検算（GAS の機能を使わない部分）。AI の揺れはここで止める。
 * - AI には書いてあるとおりに返させ、年の補い・チェックアウト日・泊数の計算はここでする。
 * - 台帳に入れるのを止めるのは、種類・日付・部屋・予約番号が怪しいときだけ。
 *   人数・朝食・氏名があいまいなら「?」の印を付けて登録する。
 * - 種類は AI の答えをそのまま信じず、件名と本文の言葉で確かめる（取消と読んだのに取消の言葉がない、など）。
 */
var YCheck = (function () {
  // 取消の言葉は件名で探す。本文には「取り消しは管理画面から」「キャンセル規定」のような決まり文句がよく入るので、
  // 本文では「取り消されました」「区分: キャンセル」のような、取消が起きたことを言う形だけを探す
  var CANCEL_WORDS = /キャンセル|取消|取り消|cancel/i;
  // 「キャンセルを承りました」は Booking.com の取消（宿研の通知。件名は予約の知らせと同じ「Booking.com予約通知」。見本 12/6）
  var CANCEL_BODY = /キャンセルされ|キャンセルとなり|キャンセルを受け付け|(?:キャンセル|取り?消し?)を承り|取り?消され|取消済|取消し済|(区分|状態|ステータス)[】\]\s:：]*(キャンセル|取消)|status\s*[:：]\s*cancel|has been cancel|was cancel|cancellation (notice|confirmed|confirmation)/i;
  var EVENT_WORDS = /新規予約|予約確定|予約受付|予約成立|予約通知|予約変更|予約の変更|日程短縮|キャンセル|取消|取り消し|new reservation|new booking|reservation confirmed|booking confirmed|reservation modified|booking modified|modification|cancel/i; // 「予約通知」は楽天・R-WITH・じゃらん・Booking.com、「日程短縮」は楽天・R-WITH の件名。AI が予約以外と読んでも【要確認】で止める（12/16）
  var MONTH_NAMES = [['january', 'jan'], ['february', 'feb'], ['march', 'mar'], ['april', 'apr'], ['may'], ['june', 'jun'],
    ['july', 'jul'], ['august', 'aug'], ['september', 'sept', 'sep'], ['october', 'oct'], ['november', 'nov'], ['december', 'dec']];

  function normEv(s) {
    return YDates.nfkc(s).toLowerCase()
      .replace(/[\s\u3000]+/g, '')
      .replace(/[〜～~]/g, '~')
      .replace(/[ー－−‐‑–—]/g, '-')
      .replace(/：/g, ':')
      .replace(/[「」『』"“”'‘’]/g, '');
  }

  /** 抜き出しが本文にあるか。「〜」や「…」で区切られていれば、区切りごとに探す */
  function evidenceFound(ev, bodyN) {
    var e = normEv(ev);
    if (e.length < 2) return false;
    if (bodyN.indexOf(e) >= 0) return true;
    var pieces = e.split(/~|…|\.\.\./).filter(function (p) { return p.length >= 3; });
    if (pieces.length < 2) return false;
    return pieces.every(function (p) { return bodyN.indexOf(p) >= 0; });
  }

  /**
   * 本文に見出しつきで書かれた部屋の数（「部屋数:2室」「客室数 :2」「室数：2」「Number of rooms: 2」「Rooms: 2」）。
   * 書かれていなければ 0。2つ以上あれば大きいほう。「残室数」「空室数」は在庫の数なので数えない。
   * 見出しのない「2部屋」「2室」は数えない（プランの説明の「寝室2部屋」などに当たるため）。
   * 返り値: {count, text（本文の書き方）}
   */
  var ROOM_COUNT = /(部屋数|客室数|室数|部屋の数|number\s*of\s*rooms|rooms)\s*[:：]?\s*(\d{1,2})(?!\d)(\s*(?:室|部屋|rooms?\b))?/gi;
  // 部屋が減った変更の部屋の数（「客室数 :2(変更前:3)」。全角は nfkc でそろえてから当てる）
  var FEWER_ROOMS = /客室数\s*[:：]?\s*(\d{1,2})\s*\(\s*変更前\s*[:：]?\s*(\d{1,2})\s*\)/;
  function roomCountIn(text) {
    var s = YDates.nfkc(String(text || ''));
    var best = { count: 0, text: '' };
    var m;
    ROOM_COUNT.lastIndex = 0;
    while ((m = ROOM_COUNT.exec(s)) !== null) {
      var before = s.charAt(m.index - 1);
      if (before === '残' || before === '空') continue;
      // 英語の「rooms」は「Rooms: 2」のように「:」があるときだけ（「2 rooms」「rooms 2 nights」に当てない）
      if (/^rooms$/i.test(m[1]) && !/[:：]/.test(m[0])) continue;
      var n = Number(m[2]);
      if (n > best.count) best = { count: n, text: m[0].replace(/\s+/g, ' ').trim() };
    }
    return best;
  }

  /**
   * 1文字の部屋の名前（暁・雫・蘭・桐）の抜き出し。evidenceFound は2文字未満を証拠にしないので、
   * 部屋の名前に当たった1文字は、本文にその字があれば認める（部屋の欄が「暁」だけのメール。仮想試験運用 11/28）
   */
  function oneCharFound(text, bodyN) {
    var e = normEv(text);
    return e.length === 1 && bodyN.indexOf(e) >= 0;
  }

  /**
   * 頭の客室の番号（「客室 1 /」）を外した書き方が本文にあるか。AI が客室の段の見出しまで写したとき（「客室 1 客室タイプ :ヴィラ」）。
   * 2回の読みの片方だけがこう写すと、部屋が決まらずに食い違いで【要確認】になっていた（Booking.com の複数棟の見本 12/13）
   */
  function roomNoEvidence(text, bodyN) {
    var rest = YRooms.dropRoomNo(text);
    return !!rest && evidenceFound(rest, bodyN);
  }

  function escapeRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\\/\-]/g, '\\$&'); }

  /**
   * 予約番号が、前後を区切られた形で本文にあるか（「12」や「2026」が当たらないように）。
   * 空白を消すと「SW-88412 Status」が「sw-88412status」とつながってしまうので、ここでは空白を残して比べる。
   */
  function numberFound(num, bodyRaw) {
    var n = YDates.nfkc(num).toLowerCase().replace(/[\s　]+/g, '');
    if (n.length < 4) return false;
    // 英字を含むか、数字が5桁以上あるものだけを予約番号とみなす（年の「2026」や日付の数字を拾わないため）
    if (!/[a-z]/.test(n) && n.replace(/[^0-9]/g, '').length < 5) return false;
    var body = YDates.nfkc(bodyRaw).toLowerCase();
    return new RegExp('(^|[^0-9a-z])' + escapeRe(n) + '([^0-9a-z]|$)').test(body);
  }

  // 件名が R-WITH の通知は、公式サイトの予約。本文には「楽天トラベルから宿泊施設様へのお知らせ」とあり、
  // AI は楽天トラベルと読むので、件名で決める（見本 12/6）
  var RWITH_SUBJECT = /R[\s\-]?WITH/i;
  function siteOf(site, subject) {
    return RWITH_SUBJECT.test(YDates.nfkc(subject)) ? '公式サイト' : site;
  }

  /**
   * 本文に見出しつきで書かれた到着予定の時刻（「到着予定時間:17:00」。一休・Yahoo!トラベル。見本 12/6）。
   * AI は同じメールの「C/IN 可能時間」（チェックインできる時刻）を読むことがあるので、書いてあればこちらを使う。
   * 1つだけ（同じ時刻が何度か書いてあるのは1つと数える）のときに返す。なければ・食い違っていれば null
   */
  var ARRIVAL = /到着予定時(?:間|刻)\s*[:：]\s*([^\n\t]{1,12})/g;
  function arrivalTimeIn(body) {
    var s = YDates.nfkc(String(body || ''));
    var found = [], m;
    ARRIVAL.lastIndex = 0;
    while ((m = ARRIVAL.exec(s)) !== null) {
      var t = YDates.normalizeTime(m[1]);
      if (t && found.indexOf(t) < 0) found.push(t);
    }
    return found.length === 1 ? found[0] : null;
  }

  function hasJapanese(s) { return /[\u3040-\u30ff\u4e00-\u9fff]/.test(String(s || '')); }

  /** 「05/03/2027」のように、日と月のどちらが先か分からない書き方か */
  function isAmbiguousOrder(text) {
    var t = YDates.nfkc(text);
    var re = /(^|[^\d])(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})(?!\d)/g;
    var m;
    while ((m = re.exec(t)) !== null) {
      var a = +m[2], b = +m[3];
      if (a <= 12 && b <= 12 && a !== b) return true;
    }
    return false;
  }

  /** 英語のメールの「05/12」（年なし）も、日と月のどちらが先か分からない */
  function isAmbiguousShort(text) {
    var t = YDates.nfkc(text);
    var re = /(^|[^\d\/.\-])(\d{1,2})[\/.](\d{1,2})(?![\/.\-]?\d)/g;
    var m;
    while ((m = re.exec(t)) !== null) {
      var a = +m[2], b = +m[3];
      if (a <= 12 && b <= 12 && a !== b) return true;
    }
    return false;
  }

  /**
   * 抜き出しの中で、その月と日が「組」として書かれている位置（M月D日・Y/M/D・D Mon・Mon D・D/M/Y）。なければ -1。
   * 「数字が含まれているか」だけで見ると、月の数字を日と取り違えても通ってしまうため。
   */
  function dateTokenPos(text, m, d) {
    var t = YDates.nfkc(text).toLowerCase();
    // 月と日の前の 0（2026年01月05日・05 Jan・Jan 05）も許す
    var pats = [
      '(^|[^0-9])0?' + m + '\\s*月\\s*0?' + d + '\\s*日',
      '(^|[^0-9])0?' + m + '\\s*[/.\\-]\\s*0?' + d + '(?![0-9])',
      '(^|[^0-9])0?' + d + '\\s*[/.\\-]\\s*0?' + m + '\\s*[/.\\-]\\s*\\d{2,4}'
    ];
    (MONTH_NAMES[m - 1] || []).forEach(function (nm) {
      pats.push('(^|[^0-9])0?' + d + '(?:st|nd|rd|th)?\\s*(?:of\\s*)?' + nm + '(?![a-z])');
      pats.push('(^|[^a-z])' + nm + '\\.?\\s*0?' + d + '(?:st|nd|rd|th)?(?![0-9])');
    });
    var best = -1;
    pats.forEach(function (p) {
      var mm = new RegExp(p).exec(t);
      if (mm && (best < 0 || mm.index < best)) best = mm.index;
    });
    return best;
  }

  function digitsIn(s) {
    return (normEv(s).match(/\d+/g) || []).map(Number);
  }

  /** 「山口 翔太 様」「加藤 隆[カトウ タカシ]」→ 名前だけ。かっこの中がカタカナのときだけ消す */
  function cleanGuest(name) {
    if (name === null || name === undefined) return name;
    var s = String(name).replace(/[\s\u3000]*[\[［(（][\u30A0-\u30FF\s\u3000・]+[\]］)）]/g, '');
    s = s.replace(/[\s\u3000]*(様|さま|殿)$/, '').trim();
    return s || String(name).trim();
  }

  function cleanNumber(n) {
    return YDates.nfkc(n).replace(/[\s\u3000]+/g, '').trim();
  }
  function numberKey(n) { return cleanNumber(n).toUpperCase(); }

  /**
   * AI の日付（書いてあるとおり）から、年を補って 'YYYY-MM-DD' にする。
   * position: 'first'（チェックイン）/ 'last'（チェックアウト）— 抜き出しに曜日が2つあるときの選び方
   * bodyN: 根拠を探す文（そろえた形）／ allN: お客様が書く欄も入れた全部の文（なくてもよい）
   */
  function resolveDate(d, refYmd, afterYmd, label, bodyN, position, english, allN) {
    var res = { ymd: null, problems: [], time: YDates.normalizeTime(d.time), weekdayChecked: false, pos: -1 };
    if (d.month === null || d.day === null) {
      res.problems.push(label + 'の日付が読めない');
      return res;
    }
    var text = d.text || '';
    if (!text) {
      res.problems.push(label + 'の日付の抜き出しがない');
    } else if (!evidenceFound(text, bodyN)) {
      // allN は、お客様が書く欄も入れた全部の文。そちらにだけあるときは、理由を分ける
      res.problems.push(allN && evidenceFound(text, allN) ? GUEST_ONLY + label + 'の日付「' + text + '」' + GUEST_NOTE : label + 'の日付の抜き出しが本文にない');
    } else {
      res.pos = dateTokenPos(text, d.month, d.day);
      if (res.pos < 0) res.problems.push(label + 'の日付（' + d.month + '月' + d.day + '日）が抜き出し「' + text + '」と合わない');
      if (d.year !== null) {
        var digits = digitsIn(text);
        if (digits.indexOf(d.year) < 0 && digits.indexOf(d.year % 100) < 0) {
          // 抜き出しに年がない（「〜12月19日」など）のに AI が年を補った。こちらで補った年と同じなら書いていないものとして扱う
          var guess = afterYmd ? YDates.yearAfter(d.month, d.day, afterYmd) : YDates.inferYear(d.month, d.day, refYmd);
          if (guess === d.year) d = { year: null, month: d.month, day: d.day, weekday_text: d.weekday_text, time: d.time, text: d.text };
          else res.problems.push(label + 'の年が抜き出しと合わない');
        }
      }
      if (isAmbiguousOrder(text) || (english && isAmbiguousShort(text))) {
        res.problems.push(label + 'の日付の日と月の順番があいまい（' + text + '）');
      }
    }
    var y = d.year;
    var inferred = y === null;
    if (y === null) y = afterYmd ? YDates.yearAfter(d.month, d.day, afterYmd) : YDates.inferYear(d.month, d.day, refYmd);
    if (y === null || !YDates.isValid(y, d.month, d.day)) {
      res.problems.push(label + 'の日付が実在しない（' + (d.year || '?') + '年' + d.month + '月' + d.day + '日）');
      return res;
    }
    res.ymd = YDates.ymd(y, d.month, d.day);
    if (inferred && !afterYmd && YDates.diffDays(refYmd, res.ymd) > 300) {
      res.problems.push(label + 'の年が書いておらず、補うと1年近く先になる（' + res.ymd + '）');
    }
    var wd = null;
    if (d.weekday_text) {
      wd = YDates.weekdayFromText(d.weekday_text);
    } else if (text) {
      var tokens = YDates.weekdayTokens(text);
      if (tokens.length === 1) wd = tokens[0];
      else if (tokens.length >= 2) wd = position === 'last' ? tokens[tokens.length - 1] : tokens[0];
    }
    if (wd !== null && wd >= 0) {
      res.weekdayChecked = true;
      if (wd !== YDates.weekday(res.ymd)) {
        // Expedia の連泊の予約で、AI がチェックアウトの曜日に、料金の表の最後の泊まりの日（前の日）の曜日を入れる（12/6 作り物の3か月分で見つけた）。
        // 曜日が抜き出しの中になく、前の日の曜日と同じときは、日付の読み違いではないので止めない（曜日は確かめていない扱い。泊数と日付の確かめはそのまま）
        var lastNight = position === 'last' && d.weekday_text && YDates.weekdayTokens(text).length === 0 &&
          wd === YDates.weekday(YDates.addDays(res.ymd, -1));
        if (lastNight) res.weekdayChecked = false;
        else res.problems.push(label + 'の曜日が日付と合わない（' + res.ymd + ' は' + YDates.weekdayJa(res.ymd) + '曜日）');
      }
    }
    return res;
  }

  function capacityOf(rooms, id) {
    for (var i = 0; i < rooms.length; i++) if (rooms[i].id === id) return Number(rooms[i].capacity) || null;
    return null;
  }

  // お客様が書く欄（お名前・リクエスト・備考・質問の答え・口コミ・取消の理由など）の見出し。「施設名」「部屋名称」「プラン名」「Property name」は入れない。
  // 「【備考】なし」のように「】」で終わる形、質問・回答・口コミ・理由、見出しだけの行（次の行からがお客様の文）も見出しに数える
  var GUEST_SYMBOLS = '[\\s　>＞|｜●○◎◆◇■□・･*＊★☆《》\\-]*';
  var GUEST_FREE = 'リクエスト|要望|備考|メッセージ|コメント|質問|回答|口コミ|クチコミ|レビュー|感想|お客さまの声|お客様の声';
  var GUEST_WORDS = '(?:[^:：]{0,16}(?:氏名|者名|お名前|ゲスト名|キャンセル者|理由|' + GUEST_FREE + ')' +
    '|[^:：]{0,16}(?:request|note|remark|message|comment|review|feedback|answer|reason)s?' +
    '|(?:(?:guest|booker|customer|traveller|traveler|first|last|full)[\\s_]*)?names?|guests?)\\d{0,2}';
  // 「お名前：」「(備考) :」のように「：」で終わる見出し
  var GUEST_LINE = new RegExp('^' + GUEST_SYMBOLS + GUEST_WORDS + '[)）\\]］】」』]?[\\s　]*[:：]', 'i');
  // 「【備考】なし」「[Requests] …」のように、行の頭のかっこで囲んだ見出し（「：」がない）
  var GUEST_BRACKET = new RegExp('^' + GUEST_SYMBOLS + '[【\\[［(（]' + GUEST_WORDS.replace(/\[\^:：\]/g, '[^:：】\\]］)）]') + '[】\\]］)）]', 'i');
  // 見出しだけの行（「■質問・回答■」「ご宿泊に関する質問」「宿泊施設への要望」「備考」）。この行と、続きの行を外す
  var GUEST_HEAD = new RegExp('^' + GUEST_SYMBOLS + '[^:：]{0,16}(?:' + GUEST_FREE + ')(?:[・･/／][^:：]{1,8})?[\\s　●○◎◆◇■□・･*＊★☆《》\\-]*$');
  // 続きの行の終わり: その行に、自分の見出しがある（「泊数：」「【泊数】」）。時刻の「15:00」の「:」は見出しに数えない
  var OWN_LABEL = /^(?:[^:：]{1,20}[:：]|[\s　>＞|｜●○◎◆◇■□・･*＊★☆《》\-]*[【\[［][^】\]］]{1,20}[】\]］])/;
  var TIME_COLON = /^[^:：]*\d[:：]\d/;
  /**
   * お客様が書く欄の行と、その続きの行（見出しのない行）を除いた文。
   * ぴったりだけの名前の止め（YRooms.namedIn）と、検算の根拠（予約番号・取消の言葉・日付・泊数・部屋・部屋の数）に使う。
   * お名前の「Asagiri」やリクエストの「若草」「潮の宿」で、ほかの契約の通知を通さないため。
   * ご要望や口コミに書かれた番号・日付・部屋の名前を、AI が指示に従って写しても通さないため。
   * 続きの行は、空の行・記号だけの行・見出しのある行で終わる
   */
  function withoutGuestLines(text) {
    var skip = false;
    return String(text || '').split(/\r?\n/).filter(function (line) {
      var s = YDates.nfkc(line);
      if (GUEST_LINE.test(s) || GUEST_BRACKET.test(s) || GUEST_HEAD.test(s)) { skip = true; return false; }
      if (skip && (!/[0-9a-z\u3040-\u30ff\u3400-\u9fff]/i.test(s) || (OWN_LABEL.test(s) && !TIME_COLON.test(s)))) skip = false;
      return !skip;
    }).join('\n');
  }

  // 根拠がお客様の書く欄にしかないときの理由（【要確認】の理由にそのまま出る）。「数のまとめ」は理由のはじめの言葉で種類を分けるので、
  // 「本文にない」の理由と分かれるように、この言葉から書き始める
  var GUEST_ONLY = 'お客様が書く欄にしかない';
  var GUEST_NOTE = '（お名前・ご要望などの欄に書かれた字は、確かめに使わない）';
  // 新規・変更と読んだときに、件名にあるはずの言葉。口コミやお知らせのメールを、中の文だけで予約にしない
  var BOOKING_SUBJECT = /予約|申し?込|変更|短縮|キャンセル|取消|取り消|reserv|booking|booked|cancel|modif|confirm/i;
  // 件名が新しい予約の知らせ（取消の言葉はない）なのに取消と読んだときは、本文の言葉にかかわらず止める
  var NEW_SUBJECT = /新規予約|予約受付|予約成立|予約確定|new reservation|new booking|reservation confirmed|booking confirmed/i;
  // 件名の頭の【…】[…]「…」は、送り主の名前のことが多い（「【○○予約】新しい口コミが投稿されました」）。名前の中の「予約」を予約の言葉に数えない。
  // かっこの中に知らせの言葉（予約受付・予約取消・通知など）があるときは、そこが知らせの種類なので外さない
  var SUBJECT_HEAD = /^[\s　]*(?:【([^】]*)】|\[([^\]]*)\]|「([^」]*)」|(?:re|fwd?|fw)[\s　]*[:：])/i;
  var HEAD_EVENT = /受付|通知|成立|確定|完了|新規|変更|短縮|キャンセル|取消|取り消|new|confirm|cancel|modif/i;
  function subjectCore(subject) {
    var t = YDates.nfkc(subject), m;
    while ((m = SUBJECT_HEAD.exec(t))) {
      if (HEAD_EVENT.test(m[1] || m[2] || m[3] || '')) break;
      t = t.slice(m[0].length);
    }
    return t;
  }

  /**
   * AI の答え1つを検算する。
   * mail: {id, subject, from, body（AI に渡したのと同じ伏せ字済みの本文）, receivedYmd}
   * ctx: {rooms, roomIndex, defaultCheckinTime}
   * 返り値: {status: 'ok'|'review'|'ignore', reasons, flags, booking, kind, ignoreType, aliasSuggestions}
   */
  function interpret(ai, mail, ctx) {
    var out = { status: 'ok', reasons: [], flags: [], booking: null, kind: ai.kind, ignoreType: null, aliasSuggestions: [] };
    var reasons = out.reasons, flags = out.flags;
    var subject = String(mail.subject || '');
    // 件名で種類を確かめるときは「キャンセル料」を取消の言葉に数えない（楽天の「キャンセル料変更通知」は取り消しの知らせではない。見本 12/10）
    var subjectWords = subject.replace(/キャンセル料/g, '');
    var all = subject + '\n' + String(mail.body || '');
    // 検算の根拠にする文。お客様が書く欄（お名前・ご要望・質問の答え・口コミなど）の行は根拠にしない。
    // 欄に書かれた番号・日付・部屋を、AI が指示に従って写しても、根拠に数えないため
    var ownBody = withoutGuestLines(String(mail.body || ''));
    var own = subject + '\n' + ownBody;
    if (!ai.kind) {
      out.status = 'review';
      reasons.push('メールの種類が読めない');
      return out;
    }
    if (ai.kind === 'not_booking') {
      if (EVENT_WORDS.test(subjectWords)) {
        out.status = 'review';
        reasons.push('予約以外と読んだが、件名が予約の知らせに見える（' + subject + '）');
        return out;
      }
      out.status = 'ignore';
      out.ignoreType = ai.not_booking_type || 'その他';
      return out;
    }
    var kind = ai.kind;
    var needAll = kind === 'new' || kind === 'inquiry';
    function nameOfRoom(id) {
      for (var i = 0; i < ctx.rooms.length; i++) if (ctx.rooms[i].id === id) return ctx.rooms[i].name;
      return '部屋';
    }
    var english = !hasJapanese(mail.body);
    var bodyN = normEv(all);
    var ownN = normEv(own);
    var b = {
      kind: kind, site: siteOf(ai.site, subject), facility: ai.facility, guest: cleanGuest(ai.guest_name), numbers: [],
      checkin: null, checkinTime: null, timeDefaulted: false, checkout: null, nights: null, rooms: [],
      adults: ai.adults, children: ai.children, infants: ai.infants,
      breakfast: ai.breakfast === 'yes' ? 'あり' : ai.breakfast === 'no' ? 'なし' : '?',
      plan: ai.plan, amount: ai.amount, requests: ai.requests, concerns: ai.concerns.slice(),
      flags: flags
    };

    // 種類を言葉で確かめる
    if (kind === 'cancel' && !CANCEL_WORDS.test(subjectWords) && !CANCEL_BODY.test(YDates.nfkc(ownBody))) {
      reasons.push(CANCEL_BODY.test(YDates.nfkc(mail.body))
        ? '取消と読んだが、件名に取消の言葉がなく、取り消されたことを言う書き方が' + GUEST_ONLY + GUEST_NOTE
        : '取消と読んだが、件名に取消の言葉がなく、本文にも取り消されたことを言う書き方がない');
    }
    if (kind === 'cancel' && !CANCEL_WORDS.test(subjectWords) && NEW_SUBJECT.test(YDates.nfkc(subject)) && CANCEL_BODY.test(YDates.nfkc(ownBody))) {
      reasons.push('取消と読んだが、件名は新しい予約の知らせ（' + subject + '）');
    }
    if ((kind === 'new' || kind === 'change') && !BOOKING_SUBJECT.test(subjectCore(subject))) {
      reasons.push(KIND_JA[kind] + 'と読んだが、件名に予約の言葉がない（' + subject + '）');
    }

    // 予約番号（前後を区切られた形で本文にあるものだけ）。
    // 楽天のパッケージ（楽パック）は「WS…/RA…」と2つの番号を / でつないで書く（見本 12/10）。AI が1つにも2つにも読むので、/ で分けてから見る
    ai.booking_numbers.forEach(function (n0) {
      String(n0 === null || n0 === undefined ? '' : n0).split(/[\/／]/).forEach(function (n) {
        var c = cleanNumber(n);
        if (!c) return;
        if (!numberFound(c, all)) reasons.push('予約番号「' + n + '」が本文にない（または短すぎる）');
        else if (!numberFound(c, own)) reasons.push(GUEST_ONLY + '予約番号「' + n + '」' + GUEST_NOTE);
        else if (b.numbers.map(numberKey).indexOf(numberKey(c)) < 0) b.numbers.push(c);
      });
    });
    if ((kind === 'change' || kind === 'cancel') && b.numbers.length === 0) reasons.push('変更・取消なのに予約番号が読めない');

    // 日付（取消は予約番号で探すので、日付の問題では止めない）
    var dateReasons = kind === 'cancel' ? [] : reasons;
    var hasCi = ai.checkin.month !== null && ai.checkin.day !== null;
    var hasCo = ai.checkout.month !== null && ai.checkout.day !== null;
    var ci = null, co = null;
    if (hasCi || needAll) {
      ci = resolveDate(ai.checkin, mail.receivedYmd, null, 'チェックイン', ownN, 'first', english, bodyN);
      Array.prototype.push.apply(dateReasons, ci.problems);
      b.checkin = ci.ymd;
      b.checkinTime = ci.time;
      var arrive = arrivalTimeIn(mail.body);
      if (arrive && b.checkin) b.checkinTime = arrive;
    }
    if (b.checkin && hasCo) {
      co = resolveDate(ai.checkout, mail.receivedYmd, b.checkin, 'チェックアウト', ownN, 'last', english, bodyN);
      Array.prototype.push.apply(dateReasons, co.problems);
      b.checkout = co.ymd;
      // 同じ抜き出しに両方の日付があるなら、チェックインが前でチェックアウトが後ろか
      if (ai.checkin.text && ai.checkin.text === ai.checkout.text && ci.pos >= 0 && co.pos >= 0 && ci.pos > co.pos) {
        dateReasons.push('チェックインとチェックアウトの順が、抜き出しの書き方と逆');
      }
    }
    var nightsBare = /^\s*\d{1,2}\s*$/.test(YDates.nfkc(ai.nights_text || ''));
    if (nightsBare && b.checkin && b.checkout) {
      // 下で「泊数と日付が合わない」を確かめる
    } else if (ai.nights !== null && ai.nights_text && !evidenceFound(ai.nights_text, ownN)) {
      dateReasons.push(evidenceFound(ai.nights_text, bodyN) ? GUEST_ONLY + '泊数「' + ai.nights_text + '」' + GUEST_NOTE : '泊数の抜き出しが本文にない');
    } else if (ai.nights !== null && ai.nights_text) {
      var nd = digitsIn(ai.nights_text);
      if (nd.length && nd.indexOf(ai.nights) < 0) dateReasons.push('泊数が抜き出しと合わない');
    }
    if (b.checkin && b.checkout) {
      var n = YDates.diffDays(b.checkin, b.checkout);
      if (n <= 0) {
        dateReasons.push('チェックアウト日がチェックイン日より前');
      } else {
        b.nights = n;
        if (ai.nights !== null && ai.nights !== n) dateReasons.push('泊数と日付が合わない（泊数は' + ai.nights + '泊・日付では' + n + '泊）');
      }
    } else if (b.checkin && ai.nights !== null) {
      b.nights = ai.nights;
      b.checkout = YDates.addDays(b.checkin, ai.nights);
    } else if (b.checkin) {
      dateReasons.push('チェックアウト日も泊数も読めない');
    } else if (kind === 'change' && (hasCo || ai.nights !== null)) {
      dateReasons.push('チェックイン日が読めない');
    }
    if (b.nights !== null && (b.nights < 1 || b.nights > 30)) dateReasons.push('泊数が' + b.nights + '泊（1〜30泊の外）');
    if (b.checkin && kind === 'new') {
      if (b.checkin < YDates.addDays(mail.receivedYmd, -1)) dateReasons.push('チェックインが受信日より前（' + b.checkin + '）');
      if (b.checkin > YDates.addDays(mail.receivedYmd, 548)) dateReasons.push('チェックインが18か月より先（' + b.checkin + '）');
    }
    // AI 自身が日付・曜日の食い違いやあいまいさを気にしているなら止める
    ai.concerns.forEach(function (c) {
      if (/(食い違|合わない|あいまい|曖昧|不一致|mismatch|ambiguous|inconsistent)/i.test(c) && /(日と月|曜日|日付|date|day|weekday)/i.test(c)) {
        dateReasons.push('AI が気にしている点: ' + c);
      }
    });
    if (b.checkin && !b.checkinTime) {
      b.checkinTime = ctx.defaultCheckinTime || '15:00';
      b.timeDefaulted = true;
    }

    // 部屋（別名に当たったときだけ決める。取消は台帳の側で予約番号から探すので、ここでは止めない）
    var roomReasons = kind === 'cancel' ? flags : reasons;
    if (!ai.rooms.length && needAll) reasons.push('部屋が読めない');
    var seen = {};
    var namedText = null;
    ai.rooms.forEach(function (r) {
      var m = YRooms.match(r.text, ai.facility, ctx.roomIndex);
      if (m.by === 'exact' && (m.status === 'ok' || m.status === 'group')) {
        // ぴったりだけの名前（Booking.com の「ヴィラ」など）で決めた部屋（12/9）。
        // ほかの契約の通知が同じ名前を使っても違う棟に入れないよう、決めた棟の名前（しおなら「しお」も）が件名か本文にあるときだけ使う。
        // お名前とリクエストの行は見ない（お客様の名前の「Asagiri」で朝霧にしない）。
        // 本文に、その名前とだけ書いた部屋の行がない写し（「スタンダード ヴィラ」を「ヴィラ」と写した）も使わない
        var nm0 = m.status === 'group' ? m.ids.map(nameOfRoom).join('・') : nameOfRoom(m.id);
        if (namedText === null) namedText = withoutGuestLines(all);
        if (!YRooms.namedIn(namedText, m.ids, ctx.roomIndex)) {
          roomReasons.push('この通知に' + nm0 + 'の名前がない（別の契約の予約かもしれない）。部屋を確かめて「' + YReview.W.register + '」に✓を付けてください');
          m = { status: 'stopped', id: null, ids: [], by: 'exact' };
        } else if (YRooms.exactCount(own, m.key) < 1) {
          // 「写し」では分かりにくいので、要確認シートの列の名前「書かれた部屋名」で言う
          roomReasons.push('本文の部屋の名前と「書かれた部屋名」が合わない（「' + r.text + '」とだけ書いた行が本文にない）。部屋を確かめて「' + YReview.W.register + '」に✓を付けてください');
          m = { status: 'stopped', id: null, ids: [], by: 'exact' };
        }
      }
      var item = { id: m.id, text: r.text, guess: r.guess, adults: r.adults, children: r.children, by: m.by, key: m.key };
      var noEvidence = false;
      if (m.by === 'facility') {
        // 宛名・施設名だけで部屋を決めない（11/28）。宿研は契約がいくつかに分かれていて、契約の名前に1棟の名前しかなくても
        // 複数の棟を受け持っていることがある（「見本の宿 しお」の名前で若草の予約も届く）。契約と棟の対応が分かるまで、施設名は部屋の決め手にしない。
        // 部屋の欄と施設名が別の部屋を指すときに止める決まり（room+facility）は、止める側なので残す
        roomReasons.push('部屋の名前「' + (r.text || '（空）') + '」が設定の別名にない（宛名の「' + (ai.facility || '') + '」だけでは部屋を決めない）');
        out.aliasSuggestions.push({ text: r.text, guess: r.guess });
        item.id = null;
      } else if (r.text && !evidenceFound(r.text, ownN) && !(m.id && oneCharFound(r.text, ownN)) && !roomNoEvidence(r.text, ownN)) {
        var inGuest = evidenceFound(r.text, bodyN) || (m.id && oneCharFound(r.text, bodyN)) || roomNoEvidence(r.text, bodyN);
        // AI が客室の段を丸ごと写すと（「客室 1 宿泊者名 :… 客室タイプ :ヴィラ …」）、お名前の行もまざって、欄の外の文だけでは見つからない。
        // 決めた部屋の名前が欄の外（件名か、お客様が書く欄でない行）にあれば、根拠にする
        var namedOutside = inGuest && (m.status === 'ok' || m.status === 'group') && m.ids && m.ids.length > 0 && YRooms.namedIn(own, m.ids, ctx.roomIndex);
        if (!namedOutside) {
          roomReasons.push(inGuest ? GUEST_ONLY + '部屋の書き方「' + r.text + '」' + GUEST_NOTE : '部屋の書き方「' + r.text + '」が本文にない');
          item.id = null;
          noEvidence = true;
        }
      }
      if (m.by === 'facility') {
        // 上で理由を書いた
      } else if (m.status === 'group') {
        if (noEvidence) { b.rooms.push(item); return; }  // 本文にない書き方は、上で【要確認】にした
        // 組の部屋（しおⅠ・しおⅡ）で、ⅠかⅡかが書かれていない。台帳に入れるときに空いている方を選ぶ
        item.group = m.ids;
      } else if (m.status === 'none') {
        roomReasons.push('部屋の名前「' + (r.text || '（空）') + '」が設定の別名にない');
        out.aliasSuggestions.push({ text: r.text, guess: r.guess });
      } else if (m.status === 'ambiguous') {
        roomReasons.push(m.by === 'room+facility'
          ? '部屋の欄「' + r.text + '」と施設名「' + ai.facility + '」が別の部屋（' + m.ids.map(nameOfRoom).join('・') + '）を指している'
          : '部屋の名前「' + r.text + '」が2つ以上の部屋（' + m.ids.map(nameOfRoom).join('・') + '）に当たる');
      } else if (item.id && seen[item.id]) {
        roomReasons.push('同じ部屋（' + nameOfRoom(item.id) + '）が2回出てくる');
      }
      if (item.id) seen[item.id] = true;
      b.rooms.push(item);
    });

    // ぴったりだけの名前で決めた組の部屋（「1ベッドルーム ハウス」→しお）が、本文にその名前の部屋の行がある数より多いときは止める。
    // 「1ベッドルーム ハウス」と「ヴィラ」の2室で、AI が「1ベッドルーム ハウス」を2回写すと、しおⅠ・Ⅱの両方に入って雫が空きに見える
    if (kind !== 'cancel') {
      var exactSeen = {}, exactText = {};
      b.rooms.forEach(function (it) {
        if (it.by !== 'exact' || !it.group || !it.key) return;
        exactSeen[it.key] = (exactSeen[it.key] || 0) + 1;
        if (!exactText[it.key]) exactText[it.key] = it.text;
      });
      Object.keys(exactSeen).forEach(function (k) {
        var inBody = YRooms.exactCount(own, k);
        if (exactSeen[k] <= inBody) return;
        reasons.push('「' + exactText[k] + '」の部屋が本文より多く読めた（本文には' + inBody + '部屋・読めたのは' + exactSeen[k] + '部屋）。「' +
          YReview.W.room + '」の欄に部屋を入れてから、「' + YReview.W.register + '」に✓を付けてください');
      });
    }

    // 部屋の数。「部屋数: 2室」なのに部屋が1つしか読めないときは止める（実物の形 11/28。1部屋分だけ入ると、もう1部屋が空きに見える）。
    // 【要確認】の「部屋」の欄に、足りない分の「?」を残す（埋めるまで✓で入れられない）
    // 部屋の数も、お客様が書く欄の外から取る。欄の中にだけ大きい数が書いてあるときは、数えずに人に回す
    var rc = roomCountIn(own);
    var rcAll = roomCountIn(all);
    if (kind !== 'cancel' && rcAll.count >= 2 && rcAll.count > rc.count && rcAll.count > ai.rooms.length) {
      reasons.push(GUEST_ONLY + '部屋数の書き方「' + rcAll.text + '」' + GUEST_NOTE + '。部屋の数を確かめてから、「' + YReview.W.register + '」に✓を付けてください');
    }
    // 取消の通知に書かれた部屋の数。番号のない組の部屋（しお）の2室の取消は部屋の欄が1つしかないので、
    // 台帳に当てるときに、その予約の行の数と比べる（core_ledger.js の apply。見本 12/6）
    if (kind === 'cancel' && rc.count >= 2) b.mailRoomCount = rc.count;
    // 部屋が減った変更（Booking.com の「《★》客室数 :2(変更前:3)」。見本 12/13）。変更後と変更前の部屋の数を、台帳に当てるときに使う
    // （core_ledger.js の apply。通知にない部屋の行を取り消す）
    if (kind === 'change') {
      var fw = FEWER_ROOMS.exec(YDates.nfkc(String(own || '')));
      if (fw && Number(fw[1]) >= 1 && Number(fw[1]) < Number(fw[2])) { b.mailRoomCount = Number(fw[1]); b.mailRoomCountBefore = Number(fw[2]); }
    }
    var only = b.rooms.length === 1 && ai.rooms.length === 1 ? b.rooms[0] : null;
    // ぴったりだけの名前で決めた組（「1ベッドルーム ハウス」）は、本文にその名前の部屋の行が部屋の数だけあるときだけ増やす。
    // 「1ベッドルーム ハウス」と「ヴィラ」の2室で AI が1室しか読まなかったときに、しおⅠ・Ⅱの両方に入れない
    var exactShort = !!only && only.by === 'exact' && YRooms.exactCount(own, only.key) < rc.count;
    if (kind !== 'cancel' && rc.count >= 2 && rc.count > ai.rooms.length && only && only.group && only.group.length >= rc.count && !exactShort) {
      // 組の部屋で「部屋数: 2室」なら、組の部屋を部屋の数だけ使う（しおⅠとⅡの両方。12/1）。人数は1行目に合計
      b.roomCount = rc.count;
      for (var k = 1; k < rc.count; k++) b.rooms.push({ id: null, text: only.text, guess: null, adults: null, children: null, by: only.by, group: only.group.slice() });
    } else if (kind !== 'cancel' && rc.count >= 2 && rc.count > ai.rooms.length) {
      b.roomCount = rc.count;
      reasons.push('部屋数が' + rc.count + '室と書いてある（' + rc.text + '）のに、' +
        (ai.rooms.length ? '読めた部屋は' + ai.rooms.length + '部屋だけ' : '部屋が読めていない') +
        '。「' + YReview.W.room + '」の欄に' + rc.count + '部屋とも入れてから、「' + YReview.W.register + '」に✓を付けてください');
    }
    // 部屋の数の行がない通知でも、ぴったりだけの名前の部屋の行が読めた部屋より多ければ止める
    // （「1ベッドルーム ハウス」と「ヴィラ」の段があるのに AI が1室しか読まないと、しおⅠだけが入って雫が空きに見える）。
    // 部屋の数の行があれば、その数を信じる（上の確かめ）
    if (kind !== 'cancel' && !rc.count && b.rooms.some(function (it) { return it.by === 'exact' && (it.id || it.group); })) {
      var lines = YRooms.exactLines(all, ctx.roomIndex);
      if (lines > b.rooms.length) {
        b.roomCount = lines;
        reasons.push('本文に部屋が' + lines + 'つ書いてあるのに、読めた部屋は' + b.rooms.length + '部屋だけ。「' + YReview.W.room + '」の欄に' + lines +
          '部屋とも入れてから、「' + YReview.W.register + '」に✓を付けてください');
      }
    }

    // 人数（止めない。印だけ）
    if (b.adults === null && needAll && kind !== 'inquiry') flags.push('人数?');
    b.rooms.forEach(function (it) {
      var cap = capacityOf(ctx.rooms, it.id);
      var a = it.adults !== null ? it.adults : (b.rooms.length === 1 ? b.adults : null);
      var c = it.children !== null ? it.children : (b.rooms.length === 1 ? b.children : null);
      if (cap && a !== null && a + (c || 0) > cap) flags.push('定員?');
    });
    if (!b.guest && kind !== 'cancel') flags.push('氏名?');

    if (kind === 'inquiry') reasons.unshift('お客様からの問い合わせ（予約はまだ決まっていない）');
    out.booking = b;
    if (reasons.length) out.status = 'review';
    return out;
  }

  /** 2回読んだ結果の「止める項目」だけを比べる鍵 */
  function blockingKey(res) {
    if (!res) return '';
    if (res.status === 'ignore') return 'ignore';
    var b = res.booking || {};
    var nums = (b.numbers || []).map(numberKey).sort().join(',');
    // 決まらなかった部屋は「?」だけで比べる。写した文字（「ヴィラ」と「客室タイプ :ヴィラ」）の違いで食い違いにすると、
    // 本当の理由（部屋が分からない）が隠れる（実物の形 11/28）。どちらにしても【要確認】に回る
    var rooms = (b.rooms || []).map(function (r) { return r.id || '?'; }).sort().join(',');
    return [res.kind, nums, b.checkin, b.checkout, rooms].join('|');
  }

  // AI が本文から書き出した字が本文にない・書き出した字と読んだ値が合わない、という理由（12/12）。
  // 2回読んで種類・番号・日付・部屋が合い、片方がこの理由だけで【要確認】、もう片方に困りごとがないときは、
  // 困りごとのない方の読みを使う（core_flow.js の decide）。
  // 日付の日と月のあいまいさ・曜日の食い違い・AI 自身が気にしている点・泊数と日付の食い違い・部屋の名前が別名にない（書き出しは本文にある）・
  // ぴったりだけの名前（「ヴィラ」など）の行が本文にない、などは、人が見る物として残す（ここに入れない）
  var COPY_PROBLEMS = [
    /^予約番号「[\s\S]*」が本文にない（または短すぎる）$/,
    /^(チェックイン|チェックアウト)の日付の抜き出しがない$/,
    /^(チェックイン|チェックアウト)の日付の抜き出しが本文にない$/,
    /^(チェックイン|チェックアウト)の日付（\d+月\d+日）が抜き出し「[\s\S]*」と合わない$/,
    /^(チェックイン|チェックアウト)の年が抜き出しと合わない$/,
    /^泊数の抜き出しが本文にない$/,
    /^泊数が抜き出しと合わない$/,
    /^部屋の書き方「[\s\S]*」が本文にない$/
  ];
  /** その読みが、書き出しの食い違い（COPY_PROBLEMS）だけで【要確認】になったか */
  function onlyCopyProblems(res) {
    if (!res || res.status !== 'review' || !res.reasons || !res.reasons.length) return false;
    // 「部屋の名前「…」が設定の別名にない」は、同じ書き出しが本文にないときだけ数える（本文にない字なので、別名にも当たらない）
    var noText = {};
    res.reasons.forEach(function (r) {
      var m = /^部屋の書き方「([\s\S]*)」が本文にない$/.exec(r);
      if (m) noText[m[1]] = true;
    });
    return res.reasons.every(function (r) {
      if (COPY_PROBLEMS.some(function (re) { return re.test(r); })) return true;
      var m = /^部屋の名前「([\s\S]*)」が設定の別名にない$/.exec(r);
      return !!m && noText[m[1]] === true;
    });
  }

  var KIND_JA = { 'new': '新規', change: '変更', cancel: '取消', inquiry: '問い合わせ', not_booking: '予約以外' };

  /** 食い違いの説明用。英語の種類や部屋番号は使わず、書かれた部屋名で言う */
  function summary(res) {
    if (!res) return '（なし）';
    if (res.status === 'ignore') return '予約以外';
    var b = res.booking || {};
    return [KIND_JA[res.kind] || '種類不明', (b.numbers || []).join('/'), (b.checkin || '?') + '〜' + (b.checkout || '?'),
      (b.rooms || []).map(function (r) { return r.text || '部屋が読めない'; }).join('・')].join(' ');
  }

  return {
    CANCEL_WORDS: CANCEL_WORDS,
    normEv: normEv,
    evidenceFound: evidenceFound,
    numberFound: numberFound,
    isAmbiguousOrder: isAmbiguousOrder,
    isAmbiguousShort: isAmbiguousShort,
    dateTokenPos: dateTokenPos,
    cleanNumber: cleanNumber,
    numberKey: numberKey,
    resolveDate: resolveDate,
    interpret: interpret,
    roomCountIn: roomCountIn,
    arrivalTimeIn: arrivalTimeIn,
    blockingKey: blockingKey,
    onlyCopyProblems: onlyCopyProblems,
    withoutGuestLines: withoutGuestLines,
    summary: summary
  };
})();
