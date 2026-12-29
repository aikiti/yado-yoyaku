/**
 * 毎朝の紙（A4 縦の HTML。GAS で PDF にしてメールに付ける）。
 * スタッフの方と共有する紙なので、仕組みの話（【要確認】・AI の状態）は載せない。
 * 名前などは必ず文字として出す（HTML として解釈させない）。
 * 並べ方は見本の3つ（時間の順・部屋ごと・係ごと）。設定シートの「毎朝の紙の並べ方」で替える。
 * どの並べ方でも、1行目に宿の名前と日付、右上に作成時刻。宿研の印が残っている予約の欄（0件の日は出さない）と明日の一行を付ける。
 * 前の朝の紙から変わった予約の欄（12/15。0件の日は出さない）は、3つの並べ方に共通で1つ。
 */
var YPrint = (function () {
  var LAYOUTS = ['時間の順', '部屋ごと', '係ごと'];

  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function md(ymd) {
    var p = YDates.parse(ymd);
    return p.m + '/' + p.d;
  }
  function mdw(ymd) { return md(ymd) + '(' + YDates.weekdayJa(ymd) + ')'; }
  function name(r) { return (r.guest ? r.guest : 'お名前なし') + '様'; }
  function room(r) { return r.roomName || r.roomId || ''; }
  /** s: 今日の様子（2部屋以上の予約のほかの部屋は、合計の入っている部屋を探して「暁に合計」と書く。12/9 団体） */
  function people(r, s) {
    if (YViews.restRow(r)) {
      var lead = s ? YViews.leadOf(r, s.inToday.concat(s.stayingOn, s.bfTodayRows, s.outToday)) : '';
      return lead ? lead + 'に合計' : 'ほかの部屋に合計';
    }
    var a = r.adults;
    if (a === '' || a === null || a === undefined) return '人数?';
    return ((Number(a) || 0) + (Number(r.children) || 0)) + '名';
  }
  function count(list) {
    return list.reduce(function (n, r) { return n + (Number(r.adults) || 0) + (Number(r.children) || 0); }, 0);
  }
  function nightsOf(r) { return Number(r.nights) || YDates.diffDays(r.checkin, r.checkout) || 1; }
  function nightNo(r, today) { return YDates.diffDays(r.checkin, today) + 1; }
  function breakfastOf(r) { return r.breakfast === 'あり' ? 'あり' : r.breakfast === 'なし' ? 'なし' : '?'; }
  function none() { return '<div class="muted">なし</div>'; }

  var CSS = [
    '@page { size: A4; margin: 12mm; }',
    'body { font-family: "Noto Sans JP", "Hiragino Sans", sans-serif; color: #222; font-size: 11pt; margin: 0; line-height: 1.5; }',
    '.sheet { position: relative; }',
    'h3 { font-size: 17pt; margin: 0 0 2mm; padding-right: 40mm; }',
    '.made { position: absolute; top: 1mm; right: 0; font-size: 9pt; color: #666; }',
    'h4 { font-size: 12pt; margin: 5mm 0 1.5mm; border-bottom: 2px solid #333; padding-bottom: 0.5mm; }',
    'table { width: 100%; border-collapse: collapse; }',
    'td, th { border-bottom: 1px solid #ddd; padding: 1.5mm 2mm; text-align: left; vertical-align: top; }',
    'th { font-weight: normal; color: #666; font-size: 9pt; }',
    'td.nw { white-space: nowrap; }',
    '.big { font-size: 20pt; font-weight: bold; }',
    '.muted { color: #666; }',
    '.req { font-size: 9pt; color: #444; }',
    '.box { border: 1.5px solid #333; border-radius: 2mm; padding: 2.5mm 3mm; margin-top: 4mm; }',
    '.box h4 { margin-top: 0; border: none; }',
    '.memo { border-bottom: 1px dashed #bbb; height: 8mm; }',
    'tr.room td { height: 12mm; }',
    '.alertbox { border: 2px solid #d93025; border-radius: 2mm; padding: 2mm 3mm; margin-top: 5mm; color: #a50e0e; }',
    '.alertbox b { color: #d93025; }',
    '.alertbox .hint { color: #666; font-size: 9pt; }',
    '.notebox { border: 1.5px solid #888; border-radius: 2mm; padding: 2mm 3mm; margin-top: 5mm; }',
    '.notebox .hint { color: #666; font-size: 9pt; }',
    '.tomorrow { background: #f6f4ef; border-radius: 2mm; padding: 2mm 3mm; margin-top: 5mm; }',
    '.extra { font-size: 10pt; margin-top: 4mm; line-height: 1.6; }',
    'h3 .booked { margin-left: 4mm; font-size: 12pt; font-weight: bold; }',
    'h3 .booked.full { color: #c5372c; }'
  ].join('\n');

  /** 見出しの1行（宿の名前と日付・作成時刻） */
  function titleHtml(s, opts) {
    var inn = (opts && opts.innName) || '';
    return '<h3>' + esc((inn ? inn + '　' : '') + mdw(s.today) + ' の予定') +
      (opts && opts.booked ? '<span class="booked' + (opts.booked.full ? ' full' : '') + '">' + esc(opts.booked.text) + '</span>' : '') + '</h3>' +
      (opts && opts.madeAt ? '<div class="made">' + esc(md(s.today) + ' ' + opts.madeAt + ' 作成') + '</div>' : '');
  }

  /** 宿研の印が残っている予約（0件の日は出さない） */
  function yadoHtml(yado) {
    yado = yado || { stop: [], reopen: [] };
    if (!yado.stop.length && !yado.reopen.length) return '';
    // 同じ予約の部屋は1行にまとめる（団体の7室で7行並ばないように。12/9）
    var line = function (g) { return esc(mdw(g[0].checkin) + '　' + YReports.yadoRooms(g) + '　' + name(g[0]) + '（' + YReports.channelLabel(g[0].channel) + '）'); };
    var h = '<div class="alertbox">';
    if (yado.stop.length) h += '<b>宿研の在庫を止めていない予約</b><br>' + YViews.groupByBooking(yado.stop).map(line).join('<br>') + '<br>';
    if (yado.reopen.length) h += '<b>取り消しで宿研を戻していない予約</b><br>' + YViews.groupByBooking(yado.reopen).map(line).join('<br>') + '<br>';
    return h + '<span class="hint">宿研で止めて（戻して）台帳に✓を付けると、この欄から消えます</span></div>';
  }

  /** 同じ部屋・同じ日に2件入った予約（今日より先のもの。0件の日は出さない。仮想試験運用 11/28: 紙だけ見る人が気づけなかった） */
  function overlapHtml(overlaps) {
    if (!overlaps || !overlaps.length) return '';
    return '<div class="alertbox"><b>同じ部屋・同じ日に予約が2件</b><br>' + overlaps.map(function (o) { return esc(YViews.overlapText(o)); }).join('<br>') +
      '<br><span class="hint">予約の担当の方が、' + esc(YViews.OVERLAP_TODO) + '。直すと、この欄から消えます</span></div>';
  }

  /**
   * 前の朝の紙のあとに、変更のメールやフォームで変わった予約（0件の日は出さない。12/15）。
   * 仮想試験運用の役が、前の朝の紙の「大人4」が次の朝に「大人5」になったのを見て、変更が入ったのか間違いなのかを迷った。
   * marks: YReports.morning の返り値の marks（[{room, guest, text}]）。金額と電話は入っていない
   */
  function changesHtml(marks) {
    if (!marks || !marks.length) return '';
    return '<div class="notebox"><b>前の朝の紙から変わった予約</b><br>' +
      marks.map(function (m) { return esc(m.room + '　' + m.guest + '　' + m.text); }).join('<br>') +
      '<br><span class="hint">変更の知らせが届いて、仕組みが台帳を直しました。この紙は、直したあとの内容です</span></div>';
  }

  /** 明日の一行 */
  function tomorrowHtml(s) {
    return '<div class="tomorrow"><b>明日 ' + esc(mdw(s.tomorrow)) + '</b>　朝食 ' + count(s.bfTomorrowRows) + '名（' + s.bfTomorrowRows.length + '部屋）' +
      '／アウト ' + esc(s.outTomorrow.map(room).join('・') || 'なし') +
      '／イン ' + esc(s.inTomorrow.map(function (r) { return room(r) + ' ' + (r.guest || 'お名前なし') + (r.checkinTime ? ' ' + r.checkinTime : ''); }).join('・') || 'なし') + '</div>';
  }

  function extraHtml(report) {
    return report.extra && report.extra.length ? '<div class="extra"><b>集計</b><br>' + report.extra.map(esc).join('<br>') + '</div>' : '';
  }

  // 案1 時間の順（朝食 → チェックアウト → チェックイン → 連泊中）
  function byTime(s) {
    var bf = s.bfTodayRows;
    var h = '<h4>朝食　<span class="big">' + count(bf) + '名</span>（' + bf.length + '部屋）</h4>';
    h += bf.length ? '<table>' + bf.map(function (r) {
      return '<tr><td class="nw">' + esc(room(r)) + '</td><td>' + esc(name(r)) + '</td><td>' + esc(people(r, s)) + '</td></tr>';
    }).join('') + '</table>' : none();
    h += '<h4>チェックアウト　' + s.outToday.length + '組</h4>';
    h += s.outToday.length ? '<table>' + s.outToday.map(function (r) {
      return '<tr><td class="nw">' + esc(room(r)) + '</td><td>' + esc(name(r)) + '</td><td>' + nightsOf(r) + '泊</td><td class="muted">掃除</td></tr>';
    }).join('') + '</table>' : none();
    h += '<h4>チェックイン　' + s.inToday.length + '組</h4>';
    h += s.inToday.length ? '<table><tr><th>時刻</th><th>部屋</th><th>お名前</th><th>人数</th><th>朝食</th><th>予約元</th></tr>' + s.inToday.map(function (r) {
      return '<tr><td class="nw">' + esc(r.checkinTime || '') + '</td><td class="nw">' + esc(room(r)) + '</td><td>' + esc(name(r)) +
        (nightsOf(r) >= 2 ? ' ' + nightsOf(r) + '泊' : '') +
        (r.requests ? '<div class="req">要望: ' + esc(String(r.requests).slice(0, 60)) + '</div>' : '') + '</td><td>' + esc(people(r, s)) +
        '</td><td>' + esc(breakfastOf(r)) + '</td><td class="muted">' + esc(YReports.channelLabel(r.channel)) + '</td></tr>';
    }).join('') + '</table>' : none();
    (s.busy || []).forEach(function (b) { h += '<div class="req">※' + esc(b) + '</div>'; });
    h += '<h4>連泊中</h4>';
    h += s.stayingOn.length ? '<table>' + s.stayingOn.map(function (r) {
      return '<tr><td class="nw">' + esc(room(r)) + '</td><td>' + esc(name(r)) + '</td><td>' + nightNo(r, s.today) + '泊目／' + nightsOf(r) + '泊</td></tr>';
    }).join('') + '</table>' : none();
    return h;
  }

  // 案2 部屋ごとの表（9部屋が1行ずつ。空いている部屋も分かる。手書きのメモ欄）
  function byRoom(s, rooms) {
    var all = function (list, id) { return list.filter(function (r) { return r.roomId === id; }); };
    var h = '<table style="margin-top:3mm"><tr><th>部屋</th><th>今日</th><th>お客様</th><th>今朝の朝食</th><th>メモ</th></tr>';
    h += rooms.map(function (rm) {
      // 同じ部屋・同じ日に何組あっても（重なり）、紙から消さずに全部出す
      var outs = all(s.outToday, rm.id), inns = all(s.inToday, rm.id), sts = all(s.stayingOn, rm.id), bfs = all(s.bfTodayRows, rm.id);
      var today = '<span class="muted">空き</span>';
      if (inns.length) today = esc((outs.length ? 'アウト→' : '') + 'イン ' + inns.map(function (x) { return x.checkinTime || ''; }).join('・') + (sts.length ? '・連泊' : ''));
      else if (sts.length) today = '連泊';
      else if (outs.length) today = 'アウト';
      var right = sts.map(function (x) { return name(x) + ' ' + people(x, s) + '（' + nightNo(x, s.today) + '/' + nightsOf(x) + '泊）'; })
        .concat(inns.map(function (x) { return name(x) + ' ' + people(x, s); })).join(' ／ ');
      var left = outs.map(name).join('・');
      var guest = right ? (left ? left + ' → ' : '') + right : left;
      return '<tr class="room"><td class="nw"><b>' + esc(rm.name) + '</b></td><td class="nw">' + today + '</td><td>' + esc(guest) + '</td><td>' +
        (bfs.length ? count(bfs) + '名' : '') + '</td><td style="width:25mm"></td></tr>';
    }).join('') + '</table>';
    h += '<div style="margin-top:2mm">今朝の朝食 <b>' + count(s.bfTodayRows) + '名</b>／アウト <b>' + s.outToday.length + '組</b>／イン <b>' + s.inToday.length + '組</b></div>';
    return h;
  }

  // 案3 係ごと（朝食・掃除・フロント。切って係の人に渡せる）
  function byRole(s) {
    var bf = s.bfTodayRows;
    var h = '<div class="box"><h4>朝食係　<span class="big">' + count(bf) + '名</span></h4>' +
      (bf.length ? esc(bf.map(function (r) { return room(r) + '（' + people(r, s) + '）'; }).join('　')) : 'なし') + '</div>';
    h += '<div class="box"><h4>掃除係</h4>' +
      '<div>しっかり掃除（アウト）: ' + (s.outToday.length ? s.outToday.map(function (r) { return '<b>' + esc(room(r)) + '</b>'; }).join('・') : 'なし') + '</div>' +
      '<div class="muted">連泊の部屋: ' + esc(s.stayingOn.map(room).join('・') || 'なし') + '</div>' +
      '<div>今日入る部屋: ' + esc(s.inToday.map(function (r) { return room(r) + (r.checkinTime ? '（' + r.checkinTime + ' までに）' : ''); }).join('・') || 'なし') + '</div></div>';
    var rows = s.outToday.map(function (r) {
      return '<tr><td class="nw">アウト</td><td class="nw">' + esc(room(r)) + '</td><td>' + esc(name(r)) + '</td><td></td></tr>';
    }).concat(s.inToday.map(function (r) {
      return '<tr><td class="nw">イン ' + esc(r.checkinTime || '') + '</td><td class="nw">' + esc(room(r)) + '</td><td>' + esc(name(r) + ' ' + people(r, s)) +
        (r.requests ? '<div class="req">要望: ' + esc(String(r.requests).slice(0, 60)) + '</div>' : '') + '</td><td class="muted">' + esc(YReports.channelLabel(r.channel)) + '</td></tr>';
    }));
    h += '<div class="box"><h4>フロント</h4>' + (rows.length ? '<table>' + rows.join('') + '</table>' : 'なし') + '</div>';
    h += '<div class="box"><h4>申し送り（手書き）</h4><div class="memo"></div><div class="memo"></div><div class="memo"></div></div>';
    return h;
  }

  /**
   * report: YReports.morning の返り値（summary・yado・rooms・extra を使う）
   * opts: {innName, layout（時間の順・部屋ごと・係ごと）, madeAt（6:00 など）}
   */
  function today(report, opts) {
    opts = opts || {};
    var s = report.summary;
    var layout = LAYOUTS.indexOf(opts.layout) >= 0 ? opts.layout : LAYOUTS[0];
    var made = opts.madeAt || report.madeAt || '';
    var body = layout === '部屋ごと' ? byRoom(s, report.rooms || []) : layout === '係ごと' ? byRole(s) : byTime(s);
    return '<!DOCTYPE html><html><head><meta charset="utf-8"><style>' + CSS + '</style></head><body><div class="sheet">' +
      titleHtml(s, { innName: opts.innName, madeAt: made, booked: report.booked }) + body + changesHtml(report.marks) + overlapHtml(report.overlaps) + yadoHtml(report.yado) + tomorrowHtml(s) + extraHtml(report) +
      '</div></body></html>';
  }

  return { today: today, esc: esc, LAYOUTS: LAYOUTS };
})();
