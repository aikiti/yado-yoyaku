/**
 * カレンダーへの反映と夜の点検（GAS）。
 * - 予約のカレンダー: チェックインの日の、チェックインの時刻から1時間の予定（連泊は題名の★の数字）。
 * - 空きのカレンダー: 毎日1件の終日の予定（空きのまとめ）。
 * - 予定には目印（予約は「yoyakuKey」、空きは「akiDate」）を付け、途中で止まってやり直しても2つにならないようにする。
 */
var YCal = (function () {
  var TAG = 'yoyakuKey';
  var AKI_TAG = 'akiDate';
  var HOLIDAY_ID = 'ja.japanese#holiday@group.v.calendar.google.com';

  function calendar(settings) {
    var cal = settings.calendarId ? CalendarApp.getCalendarById(settings.calendarId) : null;
    if (!cal) throw new Error('予約カレンダーが見つかりません。メニューの初期設定をやり直してください');
    return cal;
  }

  /** 空きのカレンダー（なければ null） */
  function akiCalendar(settings) {
    if (!settings.akiCalendarId) return null;
    try { return CalendarApp.getCalendarById(settings.akiCalendarId); } catch (e) { return null; }
  }

  // 空きのカレンダーの色（少し薄いブルー。11/21）。カレンダーの色は見る人ごとの設定なので、いっしょに使う方のスマホでも1回合わせる
  var AKI_COLOR = '#6fa8dc';

  /** 空きのカレンダーを作る */
  function createAkiCalendar(settings) {
    return CalendarApp.createCalendar('空き（' + settings.innName + '）', { timeZone: 'Asia/Tokyo', color: AKI_COLOR });
  }

  function toDate(ymd) {
    var p = YDates.parse(ymd);
    return new Date(p.y, p.m - 1, p.d);
  }

  /** 日付と時刻（スクリプトのタイムゾーンで）。テストを世界標準時で回しても同じ時刻になるよう、時差を付けて作る */
  function toDateTime(ymd, hm) {
    var off = Utilities.formatDate(toDate(ymd), YSheets.tz(), 'XXX');
    if (off === 'Z') off = '+00:00';
    return new Date(ymd + 'T' + hm + ':00' + off);
  }

  function tagOf(op) { return op.target === 'aki' ? AKI_TAG : TAG; }

  function findByTag(cal, tag, key, start, end) {
    var evs = cal.getEvents(toDate(start), toDate(end));
    for (var i = 0; i < evs.length; i++) if (evs[i].getTag(tag) === key) return evs[i];
    return null;
  }

  function getEvent(cal, id) {
    if (!id) return null;
    try { return cal.getEventById(id); } catch (e) { return null; }
  }

  function isAllDay(ev) {
    try { return ev.isAllDayEvent(); } catch (e) { return true; }
  }

  function setWhen(ev, op) {
    if (op.time) {
      var s = toDateTime(op.start, op.time);
      ev.setTime(s, new Date(s.getTime() + YViews.EVENT_MINUTES * 60000));
    } else {
      ev.setAllDayDates(toDate(op.start), toDate(op.end));
    }
  }

  function create(cal, op) {
    var tag = tagOf(op);
    var ev = findByTag(cal, tag, op.key, op.start, op.end);
    if (ev && isAllDay(ev) !== !op.time) {
      ev.deleteEvent();
      ev = null;
    }
    if (!ev) {
      if (op.time) {
        var s = toDateTime(op.start, op.time);
        ev = cal.createEvent(op.title, s, new Date(s.getTime() + YViews.EVENT_MINUTES * 60000), { description: op.description });
      } else {
        ev = cal.createAllDayEvent(op.title, toDate(op.start), toDate(op.end), { description: op.description });
      }
    } else {
      ev.setTitle(op.title);
      ev.setDescription(op.description);
      setWhen(ev, op);
    }
    // 目印を先に付ける（色を付ける所で止められても、次の回に目印で見つけられるように）
    ev.setTag(tag, op.key);
    if (op.color) ev.setColor(op.color);
    return ev;
  }

  /** Google に「短い時間に作りすぎ」で止められたか */
  function isLimit(msg) { return /too many|rate limit|quota|limit exceeded|多すぎ|上限|しばらく/i.test(String(msg || '')); }

  /**
   * calendarPlan・akiPlan の操作を実行する。結果は台帳・要確認・空きの予定の控えに書き戻す。
   * opts.onResult: 1件ごとに結果を渡す（その場で書き戻すため。途中で時間切れになっても、済んだ分は残る）
   * opts.deadline: この時刻（ミリ秒）を過ぎたら、残りは次の回に回す
   * Google に止められたら、その回の残りはやめる（続けて叩くとさらに止められるため）。
   */
  function apply(cal, ops, opts) {
    opts = opts || {};
    var results = [];
    var stopped = false;
    ops.forEach(function (op, i) {
      if (stopped) return;
      if (opts.deadline && Date.now() > opts.deadline) { stopped = 'time'; return; }
      if (i > 0) Utilities.sleep(150);
      var res = null;
      try {
        if (op.op === 'create') {
          var ev = create(cal, op);
          res = { target: op.target, key: op.key, eventId: ev.getId(), sig: op.sig };
        } else if (op.op === 'update') {
          var e2 = getEvent(cal, op.eventId);
          // 空きの予定は、色を元に戻せるように作り直す。終日の予定と時刻つきの予定を行き来するときも作り直す
          if (e2 && (op.target === 'aki' || isAllDay(e2) !== !op.time)) {
            e2.deleteEvent();
            e2 = null;
          }
          if (!e2) {
            e2 = create(cal, op);
          } else {
            e2.setTag(tagOf(op), op.key);
            e2.setTitle(op.title);
            setWhen(e2, op);
            e2.setDescription(op.description);
            if (op.color) e2.setColor(op.color);
          }
          res = { target: op.target, key: op.key, eventId: e2.getId(), sig: op.sig };
        } else if (op.op === 'delete') {
          var e3 = getEvent(cal, op.eventId);
          if (e3) e3.deleteEvent();
          res = { target: op.target, key: op.key, eventId: '', sig: '' };
        }
      } catch (e) {
        res = { target: op.target, key: op.key, error: e.message };
        if (isLimit(e.message)) stopped = 'limit';
      }
      if (res) {
        results.push(res);
        if (opts.onResult) opts.onResult(res);
      }
    });
    results.stopped = stopped;
    return results;
  }

  function dateOf(ev) {
    var d = isAllDay(ev) && ev.getAllDayStartDate ? ev.getAllDayStartDate() : ev.getStartTime();
    return Utilities.formatDate(d, YSheets.tz(), 'M/d');
  }

  /**
   * 夜の点検。台帳とカレンダーの食い違いを直し、知らせる文を返す。
   * - 台帳にあるのに予定がない → 予定IDを消して、次の反映で作り直す
   * - 予定はあるのに台帳にない（目印つき）→ 消す
   * - 目印のない予定（人が直接入れたもの）→ 知らせる
   */
  /** 予定の始まりの日（YYYY-MM-DD。予約の予定はチェックインの日に置いてある）。読めなければ空 */
  function startYmd(ev) {
    try {
      var d = isAllDay(ev) && ev.getAllDayStartDate ? ev.getAllDayStartDate() : ev.getStartTime();
      return Utilities.formatDate(d, YSheets.tz(), 'yyyy-MM-dd');
    } catch (e) {
      return '';
    }
  }

  function reconcile(cal, rows, reviews, fromYmd, toYmd, todayYmd) {
    var events = cal.getEvents(toDate(fromYmd), toDate(toYmd));
    var byKey = {}, notes = [], clear = [];
    events.forEach(function (ev) {
      var k = ev.getTag(TAG);
      if (!k) {
        // 朝の一覧の「見るだけでよいこと」に出る（12/15 にわけを足した。人に頼む文にはしない）
        notes.push('台帳にない予定がカレンダーにあります（人が直接入れた予定です。仕組みはさわりません。予約のときは、フォームから入れると台帳と空きの数に入ります）: ' + dateOf(ev) + ' ' + ev.getTitle());
        return;
      }
      (byKey[k] = byKey[k] || []).push(ev);
    });
    var known = {};
    rows.forEach(function (r) { known[r.key] = r; });
    (reviews || []).forEach(function (r) { if (r.key) known[r.key] = r; });
    Object.keys(byKey).forEach(function (k) {
      var list = byKey[k];
      if (!known[k]) {
        // 台帳からも要確認からも行が消えた予約の予定（台帳の行は消さず、状態を「取消」にする決まり）
        // 12/19: これからの予約（チェックインが1週間前よりあと）の行が台帳から消えていたら、毎朝の一覧の「すること」に出す（人に頼む文にする）。
        // 前は「見るだけでよいこと」に1行出るだけで、間違えて消したことに気づけなかった。要確認の仮の予定（REV-）と、もっと前の予約は前のまま
        var gone = todayYmd && !/^REV-/.test(k) && list.some(function (ev) { return startYmd(ev) > YDates.addDays(todayYmd, -7); });
        var label = dateOf(list[0]) + ' ' + list[0].getTitle();
        list.forEach(function (ev) { ev.deleteEvent(); });
        notes.push(gone
          ? '台帳から行が消えた予約があります: ' + label + '（カレンダーの予定は消しました）。取消で消したのなら、このままで大丈夫です。間違えて消したときは、フォームから入れ直してください'
          : '台帳に行がない予約の予定を消しました: ' + list[0].getTitle());
        return;
      }
      // 同じ予約の予定が2つあれば、台帳に記録した予定IDのほうを残す
      var keepId = known[k].eventId;
      var keep = list.filter(function (ev) { return ev.getId() === keepId; })[0] || list[0];
      list.forEach(function (ev) { if (ev !== keep) ev.deleteEvent(); });
    });
    Object.keys(known).forEach(function (k) {
      var r = known[k];
      if (!r.eventId || byKey[k]) return;
      if (r.checkout && r.checkout <= fromYmd) return;
      if (r.checkin && r.checkin >= toYmd) return;
      clear.push(k);
      notes.push('消えていた予定を作り直しました: ' + (r.roomName || r.roomIds || '') + ' ' + (r.guest || '') + '様 ' + (r.checkin || ''));
    });
    return { clear: clear, notes: notes };
  }

  /**
   * 空きのカレンダーの夜の点検。
   * - 控えにあるのに予定がない日 → 控えの予定IDを消して、次の反映で作り直す
   * - 同じ日に2つある → 控えの予定IDのほうを残す
   * - 目印のない予定・控えにない日の予定 → 消さずにそのまま（人が入れた予定かもしれない）
   * - 範囲より先の日の空きの予定（設定の日数を減らしたとき）→ 消す
   */
  function reconcileAki(cal, aki, fromYmd, toYmd) {
    var events = cal.getEvents(toDate(fromYmd), toDate(toYmd));
    var byDate = {}, clear = [];
    // 設定の日数を減らしたときに、範囲の外に残った空きの予定は消す（直されないまま古くなるため）
    var stop = false;
    cal.getEvents(toDate(toYmd), toDate(YDates.addDays(toYmd, 400))).forEach(function (ev, i) {
      if (stop) return;
      var d = ev.getTag(AKI_TAG);
      if (!d || d < toYmd) return;
      try {
        if (i > 0 && i % 20 === 0) Utilities.sleep(500);
        ev.deleteEvent();
        if (aki.byDate[d]) clear.push(d);
      } catch (e) {
        // 止められたら、その晩はここでやめる（残りは次の晩に消す）
        if (isLimit(e.message)) stop = true;
      }
    });
    events.forEach(function (ev) {
      var d = ev.getTag(AKI_TAG);
      if (d) (byDate[d] = byDate[d] || []).push(ev);
    });
    Object.keys(byDate).forEach(function (d) {
      var list = byDate[d];
      if (list.length < 2) return;
      var keepId = aki.byDate[d] ? aki.byDate[d].eventId : '';
      var keep = list.filter(function (ev) { return ev.getId() === keepId; })[0] || list[0];
      list.forEach(function (ev) { if (ev !== keep) ev.deleteEvent(); });
    });
    Object.keys(aki.byDate).forEach(function (d) {
      var r = aki.byDate[d];
      if (d < fromYmd || d >= toYmd || !r.eventId || byDate[d]) return;
      clear.push(d);
    });
    return { clear: clear };
  }

  /**
   * カレンダーの一覧に「日本の祝日」がない人は、ID で読んでも何も返らない（Google の説明）。
   * そのときは一覧に足して、それを読む。予定はカレンダーの画面に出さない（selected: false。一覧には見える）。
   * 足せなかった日は、その日はもう試さない（次の日にまた試す）。一度足したのに無いのは人が外したので、足し直さない。
   */
  function subscribeHolidays() {
    var p = PropertiesService.getScriptProperties();
    if (p.getProperty('HOLIDAY_SUBSCRIBED')) return null;
    var today = Utilities.formatDate(new Date(), YSheets.tz(), 'yyyy-MM-dd');
    if (p.getProperty('HOLIDAY_SUB_TRIED') === today) return null;
    p.setProperty('HOLIDAY_SUB_TRIED', today);
    try {
      var cal = CalendarApp.subscribeToCalendar(HOLIDAY_ID, { selected: false });
      if (cal) p.setProperty('HOLIDAY_SUBSCRIBED', today);
      return cal || null;
    } catch (e) {
      return null;
    }
  }

  /**
   * 日本の祝日の日付。読めなければ null（稼働表は土日だけに色を付け、月のまとめは土日だけで分けたと書く）。
   * Google の「日本の祝日」には、祝日のほかに祭日（クリスマス・大晦日・銀行休業日・節分・母の日など）も入っていて、
   * その説明は「祭日」で始まる。祝日ではないので外す（12/7。公開のカレンダーで確かめた。祝日の説明は「祝日」）。
   */
  function holidays(fromYmd, toYmd) {
    try {
      var cal = CalendarApp.getCalendarById(HOLIDAY_ID) || subscribeHolidays();
      if (!cal) return null;
      return cal.getEvents(toDate(fromYmd), toDate(toYmd)).filter(function (ev) {
        var desc = ev.getDescription ? String(ev.getDescription() || '') : '';
        return !/^\s*祭日/.test(desc);
      }).map(function (ev) {
        var d = ev.getAllDayStartDate ? ev.getAllDayStartDate() : ev.getStartTime();
        return Utilities.formatDate(d, YSheets.tz(), 'yyyy-MM-dd');
      });
    } catch (e) {
      return null;
    }
  }

  return {
    calendar: calendar, akiCalendar: akiCalendar, createAkiCalendar: createAkiCalendar, apply: apply,
    reconcile: reconcile, reconcileAki: reconcileAki, holidays: holidays, toDate: toDate, toDateTime: toDateTime,
    TAG: TAG, AKI_TAG: AKI_TAG, HOLIDAY_ID: HOLIDAY_ID, AKI_COLOR: AKI_COLOR, isLimit: isLimit
  };
})();
