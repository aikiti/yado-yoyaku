/**
 * 宿研の予約一覧（CSV を取り込んだシート）と、台帳を突き合わせる（GAS の機能を使わない部分）。
 * 台帳は、いまの台帳でも、過去のメールを試しに読んだ台帳（台帳に書かない試し）でもよい。
 * 仮想試験運用（11/28）で作った骨組み。CSV の列の名前は届いてから合わせる（下の GUESS に足すか、mapping で渡す）。
 *
 * 比べ方: 取り消されていない予約を「部屋・チェックイン日・チェックアウト日」で突き合わせ、
 * 残ったものを予約番号・部屋と日付の近さで組にして、違いの種類（日付違い・部屋違い・台帳だけ・宿研だけ）に分ける。
 */
var YMatch = (function () {
  // よくある列の名前（先頭に近いほど優先）。どれにも当たらなければ「列が見つからない」と返す
  var GUESS = {
    checkin: ['チェックイン日', 'チェックイン', '到着日', '宿泊日', '利用日', '宿泊開始日', 'checkin', 'check-in', 'arrival'],
    checkout: ['チェックアウト日', 'チェックアウト', '出発日', '宿泊終了日', 'checkout', 'check-out', 'departure'],
    // 泊数は名前が全部同じ列だけ（部分一致の「泊」だと、泊数の列がない一覧で「宿泊者氏名」に当たる。12/9）
    nights: ['泊数', '宿泊数', 'nights'],
    // 「部屋タイプ」「客室タイプ」を「客室」より先に見る。宿研の一覧の「客室」は部屋の数（「1室」）で、部屋の名前は「部屋タイプ」にある（実物 11/28）
    room: ['部屋名', '部屋タイプ', '客室タイプ', '客室名', '部屋', '客室', '棟', 'room'],
    // 部屋の数（宿研の一覧の「客室」の「2室」）。部屋の名前に使った列なら使わない（12/9）
    roomCount: ['客室数', '室数', '部屋数', '客室'],
    status: ['予約状態', '状態', 'ステータス', '予約区分', '区分', 'status'],
    number: ['予約番号', '予約ID', '予約No', '予約コード', 'booking'],
    channel: ['予約経路', '経路', '販売先', '予約サイト', 'サイト名', 'サイト', 'チャネル', '媒体'],
    updated: ['更新日時', '更新日', '最終更新', 'updated']
  };
  var CANCEL = /キャンセル|取消|取り消|cancel/i;
  var DIRECT = /電話|FAX|ファックス|メール|直接|TEL|walk|自社/i;
  // 部分一致では探さない項目（名前が全部同じ列だけを使う）
  var EXACT_ONLY = { nights: true, roomCount: true };

  function norm(s) { return YDates.nfkc(String(s === null || s === undefined ? '' : s)).replace(/[\s　]+/g, '').toLowerCase(); }

  /** 見出しの行から、項目ごとの列の位置を決める。mapping（{checkin: '到着日'} など）が先 */
  function columns(headers, mapping) {
    var h = headers.map(norm);
    var out = {};
    Object.keys(GUESS).forEach(function (f) {
      var names = mapping && mapping[f] ? [mapping[f]] : GUESS[f];
      for (var i = 0; i < names.length && out[f] === undefined; i++) {
        var n = norm(names[i]);
        var exact = h.indexOf(n);
        if (exact >= 0) { out[f] = exact; break; }
      }
      if (out[f] === undefined && !(mapping && mapping[f]) && !EXACT_ONLY[f]) {
        // 「チェックイン日（予定）」のように言葉を含む列でもよい（ほかの項目に使った列と、お名前・住所・電話・メールの列は使わない）
        for (var j = 0; j < names.length && out[f] === undefined; j++) {
          var m = norm(names[j]);
          for (var k = 0; k < h.length; k++) {
            if (h[k].indexOf(m) >= 0 && !YSales.isPersonal(headers[k]) && !Object.keys(out).some(function (g) { return out[g] === k; })) { out[f] = k; break; }
          }
        }
      }
    });
    // 「客室」を部屋の名前に使った一覧（部屋タイプの列がない）では、部屋の数は読まない
    if (out.roomCount !== undefined && out.roomCount === out.room) delete out.roomCount;
    return out;
  }

  /** 知らせに出す部屋の欄（1行目だけ。メールアドレスと長い数字を伏せて30字で切る。セルの中身をそのまま書かない。12/9） */
  function roomWord(s) { return YSales.safeText(String(s).split(/[\r\n]/)[0]); }

  /** 部屋の数（「2室」「２」）。空か数でなければ1。読めない大きさ（部屋の数より多い）なら null */
  function roomCountOf(v, max) {
    var s = YDates.nfkc(String(v === null || v === undefined ? '' : v)).replace(/[\s　]+/g, '');
    var m = /^(\d+)(室|部屋)?$/.exec(s);
    if (!m) return 1;
    var n = Number(m[1]);
    if (n > max) return null;
    return n >= 1 ? n : 1;
  }

  function ymdOf(v) {
    var s = YDates.looseYmd(v);
    if (YDates.isYmd(s)) return s;
    var m = /^(\d{4})(\d{2})(\d{2})$/.exec(String(s));
    if (m && YDates.isValid(+m[1], +m[2], +m[3])) return YDates.ymd(+m[1], +m[2], +m[3]);
    return null;
  }

  /** 更新日の並べ替え用の形（「2026/4/10 18:30」→「2026-04-10 18:30」）。読めなければ空 */
  function stamp(v) {
    var s = YDates.nfkc(String(v === null || v === undefined ? '' : v)).trim();
    var m = /(\d{4})\D(\d{1,2})\D(\d{1,2})(?:\D+(\d{1,2}):(\d{2}))?/.exec(s);
    if (!m) return '';
    var p2 = function (x) { return ('0' + x).slice(-2); };
    return m[1] + '-' + p2(m[2]) + '-' + p2(m[3]) + (m[4] ? ' ' + p2(m[4]) + ':' + m[5] : '');
  }

  /**
   * シートの値（1行目が見出し）を予約の行にする。日付のセルは呼ぶ側で「yyyy-MM-dd」の文字にしておく。
   * 同じ予約番号（とサイト）の行は1つにする（期間を分けて出した CSV を何本もつなぐと、重なった期間の予約が2回入る。実物 11/28）。
   * 番号が同じなら部屋が違っても1つ（宿研の一覧は1予約1行で、2部屋は「客室 2室」と出る。同じ番号の2行は部屋を変えた前と後。12/9）。
   * まったく同じ行は1つに、中身（日付・取消・部屋・部屋の数）が違えば更新日の新しい行（更新日がない・同じならあとの行）を使い、どちらも duplicates に書き残す。
   * 予約番号が空の行は1つにしない（しおは同じ日に2組あるので、番号なしでは見分けられない）。泊数は最初の数だけ読む（「1泊2日」は1泊）。
   * 列の数が見出しと合わない行（引用符が閉じずに次の行まで飲み込んだ行・1列ずれた行）は、中身を見ずに「列の数が違います」とする（12/9）。
   * 見出しと行の終わりの空欄は数えない（YSales.rowFits）。飲み込んだ行があれば count にその数を入れる。
   * 知らせの文にセルの中身を書かない。部屋の欄だけは、別名を足せるように1行目を伏せて30字で切ってから書く（roomWord）。
   * odd: 行ごとに引用符が崩れていたか（CSV を YSales.parseTable で読んだときの odd。シートの値なら渡さない）。
   * 返り値: {rows: [{line, roomId, roomText, checkin, checkout, cancelled, number, channel, roomCount（部屋の数。客室の列がなければ1）}],
   *          problems: [{line, why, count（読めなかった行の数。列の数が違う行だけ。ほかは1とみなす）}],
   *          duplicates: [{line（使わない行）, keptLine（使った行）, same（中身が同じ）, byUpdated（更新日で選んだ）}], columns, missing}
   */
  function parseSheet(values, rooms, roomIndex, mapping, odd) {
    var out = { rows: [], problems: [], duplicates: [], columns: {}, missing: [] };
    if (!values || values.length < 2) { out.missing.push('データの行がない'); return out; }
    var col = columns(values[0], mapping);
    out.columns = col;
    if (col.checkin === undefined) out.missing.push('チェックイン日');
    if (col.checkout === undefined && col.nights === undefined) out.missing.push('チェックアウト日か泊数');
    if (col.room === undefined) out.missing.push('部屋');
    if (out.missing.length) return out;
    odd = odd || [];
    var width = values[0].length, used = YSales.filledWidth(values[0]);
    var maxRooms = (roomIndex && roomIndex.length) || (rooms && rooms.length) || 9;
    var entries = [];
    for (var i = 1; i < values.length; i++) {
      var v = values[i];
      if (!v || v.every(function (x) { return YSales.isBlank(x); })) continue;
      var line = i + 1;
      var fit = YSales.rowFits(v, width, used, !!odd[i]);
      // 列の数が見出しと違うのに合うとみなした行は、更新日が日付かも見る（ずれた行を読まない）
      if (fit.ok && fit.check && col.updated !== undefined && !YSales.isBlank(v[col.updated]) && !stamp(v[col.updated])) fit = { ok: false, count: 1 };
      if (!fit.ok) {
        out.problems.push({ line: line, why: '列の数が違います' + (fit.count > 1 ? '（この行から' + fit.count + '行分）' : ''), count: fit.count });
        continue;
      }
      var ci = ymdOf(v[col.checkin]);
      var co = col.checkout !== undefined ? ymdOf(v[col.checkout]) : null;
      var nights = col.nights !== undefined ? YSales.countOf(v[col.nights]) || null : null;
      if (ci && !co && nights) co = YDates.addDays(ci, nights);
      var roomText = String(v[col.room] || '').trim();
      var m = roomText ? YRooms.match(roomText, null, roomIndex) : { id: null };
      var roomCount = col.roomCount !== undefined ? roomCountOf(v[col.roomCount], maxRooms) : 1;
      var row = {
        line: line, roomId: m.id || null, roomText: roomText, checkin: ci, checkout: co,
        // 組の部屋（しお）でⅠかⅡか書かれていない行は、台帳のしおⅠかしおⅡの行と比べる（12/1）
        group: m.status === 'group' ? m.ids : null,
        cancelled: col.status !== undefined && CANCEL.test(String(v[col.status] || '')),
        number: col.number !== undefined ? String(v[col.number] || '').trim() : '',
        channel: col.channel !== undefined ? String(v[col.channel] || '').trim() : '',
        roomCount: roomCount || 1
      };
      var problem = !ci || !co || co <= ci ? '日付が読めない'
        : roomCount === null ? '客室の数が読めない'
        : !row.roomId && !row.group ? (m.status === 'ambiguous' ? '部屋の名前が2棟以上に当たる（' : '部屋の名前が別名にない（') + roomWord(roomText) + '）' : null;
      entries.push({ line: line, row: row, problem: problem, updated: col.updated !== undefined ? stamp(v[col.updated]) : '' });
    }
    // 同じ予約番号（とサイト）の組にまとめる。部屋は見ない（番号が短すぎる・空の行は1行ずつ）
    var groups = {}, order = [];
    entries.forEach(function (e) {
      var nk = numKey(e.row.number);
      if (nk.length < 4) { order.push([e]); return; }
      var g = nk + '|' + norm(e.row.channel);
      if (!groups[g]) { groups[g] = []; order.push(groups[g]); }
      groups[g].push(e);
    });
    // 更新日が空の行は「予約のあと一度も変わっていない」（宿研の一覧では、変わった予約にだけ更新日が入る）ので、更新日のある行より古い
    var byStamp = function (a, b) { return !!((a.updated || b.updated) && a.updated !== b.updated); };
    var newer = function (a, b) { return byStamp(a, b) ? b.updated > a.updated : b.line > a.line; };  // b が a より新しいか
    // 部屋は、決まった部屋・組・部屋の欄の順で比べる（部屋を変えた行は中身が違う）。部屋の数が変わった行も中身が違う
    var roomOf = function (e) { return e.row.roomId || (e.row.group ? e.row.group.join('+') : '欄:' + norm(e.row.roomText)); };
    var content = function (e) { return [e.row.checkin, e.row.checkout, e.row.cancelled, roomOf(e), e.row.roomCount].join('|'); };
    order.forEach(function (list) {
      var keep = list[0];
      // まったく同じ行なら最初の行のまま。中身が違うときだけ新しいほうに替える
      list.forEach(function (e) { if (e !== keep && content(e) !== content(keep) && newer(keep, e)) keep = e; });
      list.forEach(function (e) {
        if (e === keep) return;
        out.duplicates.push({ line: e.line, keptLine: keep.line, same: content(e) === content(keep), byUpdated: byStamp(e, keep) });
      });
      if (keep.problem) out.problems.push({ line: keep.line, why: keep.problem });
      else out.rows.push(keep.row);
    });
    // 読めない行は行の順に並べる（列の数が違う行は先に入れたので）
    out.problems.sort(function (a, b) { return a.line - b.line; });
    return out;
  }

  function key(r) { return r.roomId + '|' + r.checkin + '|' + r.checkout; }
  /** 台帳の行 l と宿研の行 s が同じ部屋か（宿研の行が組の部屋なら、組のどちらかなら同じ） */
  function sameRoom(l, s) { return s.roomId ? l.roomId === s.roomId : !!(s.group && s.group.indexOf(l.roomId) >= 0); }
  function numKey(s) { return norm(s).replace(/[^0-9a-z]/g, ''); }

  /**
   * 突き合わせる。ledgerRows は台帳の行（readLedger の形。状態が「確定」のものだけを数える）。
   * from・to（チェックイン日の範囲。to は含まない）を省くと、宿研の一覧にある日付の範囲で比べる。
   * 宿研の行は部屋の数（roomCount）だけ台帳の行と当てる（宿研の一覧は1予約1行で、2部屋は「客室 2室」と出る。台帳は1部屋1行。12/9）。
   * そのため宿研の側の件数（宿研だけにある など）は部屋の数で数える。台帳の側と同じ数え方
   */
  function compare(ledgerRows, sheetRows, from, to) {
    var act = [];
    sheetRows.forEach(function (r) {
      if (r.cancelled) return;
      // 部屋の数より多い値は parseSheet で読めない行にしている。ここでも20までにする（止まらないように）
      var n = r.roomCount >= 2 ? Math.min(Math.floor(r.roomCount), 20) : 1;
      for (var i = 0; i < n; i++) act.push(i ? Object.assign({}, r) : r);
    });
    var dates = act.map(function (r) { return r.checkin; }).sort();
    from = from || dates[0] || '0000-00-00';
    to = to || (dates.length ? YDates.addDays(dates[dates.length - 1], 1) : '9999-99-99');
    var inRange = function (r) { return r.checkin >= from && r.checkin < to; };
    var L = ledgerRows.filter(function (r) { return r.status === '確定' && YDates.isYmd(r.checkin) && YDates.isYmd(r.checkout) && inRange(r); })
      .map(function (r) { return { key: r.key, roomId: r.roomId, checkin: r.checkin, checkout: r.checkout, channel: r.channel || '', numbers: String(r.numbers || '') }; });
    var S = act.filter(inRange).slice();
    var res = { from: from, to: to, matched: 0, pairs: [], onlyLedger: [], onlySheet: [], cancelMismatch: [] };
    // 1) ぴったり
    var byKey = {};
    S.forEach(function (s) { (byKey[key(s)] = byKey[key(s)] || []).push(s); });
    var restL = [];
    var grouped = S.filter(function (s) { return !s.roomId && s.group; });
    L.forEach(function (l) {
      var list = byKey[key(l)];
      if (list && list.length && list[0].roomId) { list.shift(); res.matched += 1; return; }
      // 組の部屋（しお）の行: 同じ日付で、台帳の部屋が組のどちらかなら一致
      for (var gi = 0; gi < grouped.length; gi++) {
        var g = grouped[gi];
        if (g.checkin === l.checkin && g.checkout === l.checkout && sameRoom(l, g)) { grouped.splice(gi, 1); res.matched += 1; return; }
      }
      restL.push(l);
    });
    var restS = grouped.slice();
    Object.keys(byKey).forEach(function (k) { restS = restS.concat(byKey[k].filter(function (s) { return s.roomId; })); });
    // 2) 予約番号で組にする
    function take(pred) {
      for (var i = 0; i < restS.length; i++) if (pred(restS[i])) return restS.splice(i, 1)[0];
      return null;
    }
    function kindOf(l, s) {
      var d = l.checkin !== s.checkin || l.checkout !== s.checkout, r = !sameRoom(l, s);
      return d && r ? '日付と部屋が違う' : d ? '日付が違う' : '部屋が違う';
    }
    var rest2 = [];
    restL.forEach(function (l) {
      var nums = l.numbers.split(/[\/、,\s]+/).map(numKey).filter(function (x) { return x.length >= 4; });
      var s = nums.length ? take(function (x) { return x.number && nums.indexOf(numKey(x.number)) >= 0; }) : null;
      if (s) res.pairs.push({ type: kindOf(l, s), ledger: l, sheet: s, by: '予約番号' });
      else rest2.push(l);
    });
    // 3) 同じ部屋・同じチェックイン日（泊数違い）、同じ日付・違う部屋
    var rest3 = [];
    rest2.forEach(function (l) {
      var s = take(function (x) { return sameRoom(l, x) && x.checkin === l.checkin; })
        || take(function (x) { return x.checkin === l.checkin && x.checkout === l.checkout; });
      if (s) res.pairs.push({ type: kindOf(l, s), ledger: l, sheet: s, by: '部屋と日付' });
      else rest3.push(l);
    });
    // 4) 宿研では取消なのに、台帳では確定
    var cancelled = sheetRows.filter(function (r) { return r.cancelled && inRange(r); });
    rest3.forEach(function (l) {
      var c = cancelled.filter(function (x) { return sameRoom(l, x) && x.checkin === l.checkin && x.checkout === l.checkout; })[0];
      if (c) res.cancelMismatch.push({ ledger: l, sheet: c });
      else res.onlyLedger.push(Object.assign({ direct: DIRECT.test(l.channel) }, l));
    });
    res.onlySheet = restS.map(function (s) { return Object.assign({ direct: DIRECT.test(s.channel) }, s); });
    return res;
  }

  /** 件数だけの言い方（お客様の名前は出さない。結果の表や宿に見せる版に使える） */
  function summaryLines(res, problems, duplicates) {
    var count = function (t) { return res.pairs.filter(function (p) { return p.type === t; }).length; };
    var lines = [
      '比べた範囲（チェックイン日）: ' + res.from + ' 〜 ' + YDates.addDays(res.to, -1),
      '一致: ' + res.matched + '件',
      '日付が違う: ' + count('日付が違う') + '件',
      '部屋が違う: ' + count('部屋が違う') + '件',
      '日付と部屋が違う: ' + count('日付と部屋が違う') + '件',
      '宿研では取消・台帳では確定: ' + res.cancelMismatch.length + '件',
      '台帳だけにある: ' + res.onlyLedger.length + '件（うち電話・FAX・メール ' + res.onlyLedger.filter(function (x) { return x.direct; }).length + '件）',
      '宿研だけにある（読み落としの候補）: ' + res.onlySheet.length + '件（うち電話・FAX・メールなど ' + res.onlySheet.filter(function (x) { return x.direct; }).length + '件）'
    ];
    // 引用符が閉じずに飲み込んだ行も数える（count。12/9）
    var bad = (problems || []).reduce(function (n, p) { return n + (p && p.count > 1 ? p.count : 1); }, 0);
    if (bad) lines.push('宿研の一覧で読めなかった行: ' + bad + '件');
    if (duplicates && duplicates.length) {
      var diff = duplicates.filter(function (d) { return !d.same; }).length;
      lines.push('宿研の一覧で同じ予約が2回出てきた行: ' + duplicates.length + '行（1つにして比べた' + (diff ? '。うち中身が違うもの ' + diff + '行' : '') + '）');
    }
    return lines;
  }

  return { GUESS: GUESS, columns: columns, parseSheet: parseSheet, compare: compare, summaryLines: summaryLines };
})();
