/**
 * ダッシュボードの画面（HTML）を作る（GAS の機能を使わない部分）。
 * 外の文字やライブラリは読み込まない。名前などの文字は必ずエスケープして、HTML として解釈させない。
 */
var YDashHtml = (function () {
  var CSS = [
    ':root{--bg:#f4efe5;--card:#fffdf8;--ink:#2b2824;--sub:#6e675c;--line:#e2dacb;--ai:#2e4a62;--ai-soft:#e6ecf1;',
    '--bengara:#a3412d;--bengara-soft:#f5e0d8;--ok:#4f6b5a;--hatch1:#ece7dd;--hatch2:#e1dbcf}',
    '*{box-sizing:border-box}',
    'html{-webkit-text-size-adjust:100%;text-size-adjust:100%}',
    'body{margin:0;background:var(--bg);color:var(--ink);font-family:"Hiragino Sans","Hiragino Kaku Gothic ProN","Yu Gothic UI","Yu Gothic",Meiryo,sans-serif;font-size:14px;line-height:1.65}',
    '.wrap{max-width:1480px;margin:0 auto;padding:28px 32px 56px}',
    'h1,h2,h3,.inn{font-family:"Hiragino Mincho ProN","Yu Mincho",YuMincho,"Noto Serif JP",serif;font-weight:600;letter-spacing:.06em}',
    'h1{font-size:26px;margin:2px 0 0}h2{font-size:18px;margin:0 0 14px}h3{font-size:16px;margin:0 0 10px}',
    '.inn{color:var(--sub);font-size:14px}',
    'a{color:var(--ai)}',
    '.top{display:flex;justify-content:space-between;align-items:flex-end;gap:24px;border-bottom:1px solid var(--line);padding-bottom:16px;margin-bottom:22px}',
    '.status{text-align:right;font-size:13px;color:var(--sub)}',
    '.st{display:inline-flex;align-items:center;gap:6px;font-weight:600;color:var(--ok)}',
    '.st.bad{color:var(--bengara)}.st.none{color:var(--sub)}',
    '.dot{width:9px;height:9px;border-radius:50%;background:currentColor;display:inline-block}',
    '.stale{color:var(--bengara);font-weight:600}',
    '.btn{display:inline-block;margin-top:6px;padding:4px 14px;border:1px solid var(--ai);border-radius:999px;text-decoration:none;font-size:13px}',
    '.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:18px 20px;margin-bottom:20px}',
    '.checks ul{list-style:none;margin:0;padding:0}',
    '.checks li{padding:8px 0 8px 14px;border-left:3px solid var(--line);margin-bottom:8px}',
    '.checks li.alert{border-left-color:var(--bengara)}.checks li.warn{border-left-color:#b08d57}',
    '.checks .detail{margin:4px 0 0;padding-left:1em;color:var(--sub);font-size:13px;list-style:disc}',
    '.checks .detail li{border:0;padding:0;margin:0}',
    '.calm{color:var(--ok);margin:0}',
    // 上の3枚。1枚が 300px より狭くなる幅（タブレットやスマホの横向き）では2枚と1枚に分ける
    '.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(300px,100%),1fr));gap:20px;margin-bottom:20px}',
    '.cards .card{margin:0}',
    '.count{font-size:13px;color:var(--sub);font-weight:400;margin-left:6px}',
    '.stay{display:grid;grid-template-columns:52px 1fr;gap:2px 10px;padding:9px 0;border-top:1px dashed var(--line)}',
    '.stay:first-of-type{border-top:0}',
    '.time{font-size:17px;font-weight:600;color:var(--ai);font-variant-numeric:tabular-nums}',
    '.who b{font-weight:600}.meta{color:var(--sub);font-size:13px}',
    '.note{color:var(--bengara);font-size:12.5px}.req{font-size:12.5px;color:var(--sub)}',
    '.none{color:var(--sub);margin:4px 0}',
    '.busy{margin-top:8px;color:var(--bengara);font-size:13px;font-weight:600}',
    '.bf{display:flex;gap:18px;margin-top:14px;padding-top:12px;border-top:1px solid var(--line)}',
    '.bf div{flex:1}.bf b{display:block;font-size:26px;font-weight:600;font-variant-numeric:tabular-nums}.bf span{color:var(--sub);font-size:12.5px}',
    '.out{padding:6px 0;border-top:1px dashed var(--line)}.out:first-of-type{border-top:0}',
    '.ghead{display:flex;justify-content:space-between;align-items:center;margin-bottom:10px}',
    '.ghead h2{margin:0}',
    '.seg{display:inline-flex;border:1px solid var(--line);border-radius:999px;overflow:hidden}',
    '.seg button{border:0;background:transparent;padding:5px 14px;font:inherit;font-size:13px;color:var(--sub);cursor:pointer}',
    '.seg button.on{background:var(--ai);color:#fff}',
    '.legend{display:flex;gap:16px;flex-wrap:wrap;font-size:12.5px;color:var(--sub);margin-bottom:10px}',
    '.legend i{display:inline-block;width:14px;height:10px;border-radius:3px;margin-right:5px;vertical-align:-1px}',
    // 稼働表（見本のパソコンの稼働表の形。部屋が横・日付が縦。泊まっている夜を1本の帯で出す）
    '.board-head{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:12px;margin-bottom:10px}',
    '.board-title{display:flex;align-items:baseline;gap:12px}.board-title h2{margin:0}.board-title span{font-size:12px;color:var(--sub)}',
    '.board-stats{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.board-stats .lbl{font-size:12px;color:var(--sub);margin-right:2px}',
    '.stat{background:#fff;border:1px solid var(--line);border-radius:10px;padding:3px 12px;text-align:center;min-width:64px}',
    '.stat b{display:block;font-size:18px;line-height:1.3}.stat small{font-size:11px;color:var(--sub)}.stat.full b{color:#c5372c}',
    '.banner{background:#fff5f4;border:1px solid #f3c6c2;border-left:4px solid #c5372c;color:#8c2a22;padding:8px 12px;border-radius:8px;margin-bottom:12px;font-size:12.5px;line-height:1.7}',
    '.banner b{color:#c5372c}',
    '.board-scroll{max-height:72vh;overflow:auto;border:1px solid var(--line);border-radius:8px;background:#fbfaf7}',
    '.tl{display:grid;grid-auto-rows:46px;position:relative}',
    '.tl .h{grid-row:1;display:flex;flex-direction:column;align-items:center;justify-content:center;border-bottom:2px solid #d9d1c3;position:sticky;top:0;z-index:4;background:#f7f2e8;height:56px}',
    '.tl .h .rn{font-family:"Hiragino Mincho ProN","Yu Mincho",serif;font-size:16px;display:flex;align-items:center;gap:6px}',
    '.tl .h .rn i{width:8px;height:8px;border-radius:50%;display:inline-block}',
    '.tl .h small{font-size:10.5px;color:var(--sub)}',
    '.tl .h.corner{left:0;z-index:5}',
    '.tl .c{border-bottom:1px solid #eee9df;border-left:1px solid #f3efe7}',
    '.tl .we{background:#f5f1e9}.tl .td{background:#eef3f9}',
    '.tl .dc{display:flex;align-items:center;gap:6px;padding-left:8px;font-size:13px;border-left:none;position:sticky;left:0;z-index:3;background:#fbfaf7;font-variant-numeric:tabular-nums}',
    '.tl .dc.we{background:#f5f1e9}.tl .dc.td{background:#eef3f9}',
    '.tl .dc .dw{font-size:11px;color:var(--sub)}',
    '.tl .dc.sat .dw{color:#2f6db0}.tl .dc.sun .dw,.tl .dc.hol .dw{color:#c5372c}',
    '.tl .dc.today .md{background:#2b5c8a;color:#fff;border-radius:999px;padding:0 8px}',
    '.tl .fc{display:flex;align-items:center;justify-content:center;font-size:12px;color:#2b2620;font-weight:bold;white-space:nowrap}',
    '.tl .fc .full{background:#c5372c;color:#fff;border-radius:999px;padding:0 9px;font-size:11px;line-height:18px}',
    '.tl .fc .all{color:var(--sub);font-weight:normal;font-size:11px}',
    '.tl .fl{font-size:11px;color:var(--sub);padding:3px 6px;overflow:hidden;line-height:1.3}',
    '.bar{z-index:1;margin:3px 0;border-radius:9px;padding:3px 8px;overflow:hidden;border-left:4px solid;color:#2b2620;box-shadow:0 1px 2px rgba(60,40,20,.1);font-size:12px;line-height:1.4;display:flex;flex-direction:column;justify-self:start;box-sizing:border-box}',
    '.bar b{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.bar small{font-size:10.5px;color:#6d6458;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.bar.alert{outline:1.5px dashed #c5372c;outline-offset:-1.5px;border-left-color:#c5372c !important}',
    '.bar.cancel{background:repeating-linear-gradient(45deg,#f4f1ec,#f4f1ec 6px,#ebe6de 6px,#ebe6de 12px) !important;border-left-color:#b5aa9a !important;color:#7a6f62;box-shadow:none}',
    '.bar.review{background:repeating-linear-gradient(45deg,var(--hatch1),var(--hatch1) 6px,var(--hatch2) 6px,var(--hatch2) 12px) !important;border-left-color:#9a9184 !important;color:var(--sub);box-shadow:none}',
    '.bar.ov{background:var(--bengara-soft) !important;border-left-color:var(--bengara) !important;outline:1.5px solid var(--bengara);outline-offset:-1.5px}',
    '.pill{display:inline-block;font-size:10px;font-weight:bold;border-radius:999px;padding:0 7px;line-height:16px;margin-right:4px;vertical-align:1px;color:#fff}',
    '.pill.red{background:#c5372c}.pill.gray{background:#8a7f70}.pill.ov{background:var(--bengara)}',
    '.months{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px}',
    '.kpis{display:flex;gap:28px;margin-bottom:14px}',
    '.kpis b{display:block;font-size:28px;font-weight:600;font-variant-numeric:tabular-nums;color:var(--ai)}',
    '.kpis span{color:var(--sub);font-size:12.5px}',
    '.stack{display:flex;height:14px;border-radius:7px;overflow:hidden;background:#eee8dc;margin-bottom:10px}',
    '.stack span{display:block;height:100%}',
    '.legend2{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:6px 16px;font-size:13px}',
    '.legend2 i{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:5px}',
    '.direct{margin:10px 0 0;color:var(--sub);font-size:13px}',
    '.kpis2{gap:24px}.kpis2 b{font-size:20px}',
    '.sub2{font-size:13px;color:var(--sub);font-weight:600;margin:0 0 6px}',
    // 棟ごとの稼働率。3列までで、1列が 9.5em より狭くなる幅では列を減らす（窓の幅 721〜959 で数字と次の棟の名前が重なっていた。12/9 夜）
    '.rooms2{list-style:none;margin:0 0 14px;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(max(9.5em,calc((100% - 28px) / 3)),1fr));gap:6px 14px;font-size:13px}',
    '.rooms2 li{display:flex;align-items:center;gap:6px;min-width:0}',
    '.rooms2 .nm{flex:0 0 3.2em;white-space:nowrap}',
    '.rooms2 .gauge{flex:1;height:6px;border-radius:3px;background:#eee8dc;overflow:hidden;min-width:16px}',
    '.rooms2 .gauge i{display:block;height:100%;background:var(--ai)}',
    '.rooms2 b{font-weight:600;font-variant-numeric:tabular-nums;flex:0 0 3.6em;text-align:right}',
    // 月のまとめの売上（12/9）。棒や決まった幅は使わず、文で並べる（スマホでは折り返す）
    '.sales{margin:0 0 14px;font-size:13px;font-variant-numeric:tabular-nums}',
    '.sales p{margin:0 0 3px}',
    '.sales .s1 b{font-size:20px;font-weight:600;color:var(--ai)}',
    '.sales .direct{margin:6px 0 0}',
    '.sales .short,.sales .warn,.mtable .short{color:var(--bengara);font-weight:600}',
    // 月のまとめの目標。月の見出しのすぐ下の落ち着いた枠。棒の縦の線が目標。
    // 1行に入らない幅（窓の幅 721〜1100 ほどの2枚並び・スマホ）では、数と目標を棒の下に回す
    '.goal{margin:0 0 14px;padding:10px 14px 2px;border:1px solid var(--line);border-radius:8px;background:#fbfaf7;font-size:13px}',
    '.grow{display:flex;flex-wrap:wrap;align-items:center;gap:2px 12px;margin:4px 0 10px}',
    '.grow .gl{flex:0 0 3.6em;font-weight:600;color:var(--sub)}',
    '.gbar{flex:1 1 120px;position:relative;height:8px;border-radius:4px;background:#eee8dc}',
    '.gbar i{position:absolute;left:0;top:0;bottom:0;border-radius:4px;background:var(--ai)}',
    '.gbar em{position:absolute;top:-5px;bottom:-5px;width:2px;margin-left:-1px;background:var(--ink)}',
    '.gwait{flex:1 1 12em;color:var(--sub)}',
    '.gv{margin-left:auto;color:var(--sub);white-space:nowrap;font-variant-numeric:tabular-nums}',
    '.gv b{margin-right:8px;font-size:18px;font-weight:600;color:var(--ink)}',
    '.gd{flex:1 0 100%;padding-left:calc(3.6em + 12px)}',
    '.gnote,.ghint{margin:0 0 8px;color:var(--sub);font-size:12.5px}',
    '.gwarn{margin:0 0 8px;color:var(--bengara);font-weight:600;font-size:12.5px}',
    '.gbad{margin:0 0 12px;color:var(--bengara);font-weight:600;font-size:13px}',
    // 月ごとの稼働率の一覧（12/7 夜）。横に長いときは横にスクロールし、月の列は止めておく
    '.mlist{margin:20px 0 0}',
    // 横にずらせるときは、スクロールバーをいつも見せる（Mac はふだん隠すので、ずらせることに気づけなかった。12/9 夜）
    '.mtable-wrap{overflow-x:auto;-webkit-overflow-scrolling:touch}',
    '.mtable-wrap::-webkit-scrollbar{height:8px}',
    '.mtable-wrap::-webkit-scrollbar-track{background:#f1ece2;border-radius:4px}',
    '.mtable-wrap::-webkit-scrollbar-thumb{background:#c9bfae;border-radius:4px}',
    '.mtable{border-collapse:collapse;font-size:13px;font-variant-numeric:tabular-nums;white-space:nowrap;min-width:100%}',
    '.mtable th,.mtable td{padding:7px 10px;text-align:right;border-bottom:1px solid var(--line)}',
    '.mtable thead th{color:var(--sub);font-weight:600;font-size:12px}',
    '.mtable .mo{text-align:left;position:sticky;left:0;background:var(--card);font-weight:600}',
    '.mtable .mo small{display:block;font-weight:normal;color:var(--sub);font-size:11px}',
    '.mtable td.all{font-weight:600;color:var(--ai)}',
    '.mtable tr:last-child th,.mtable tr:last-child td{border-bottom:0}',
    // 「左右にずらすと…」は、表が枠より広いときに出す（画面の中の script が .on を付ける。窓の幅 721〜1279 でも出す。12/9 夜）
    '.mhint{display:none}',
    '.mhint.on{display:block;margin:0 0 4px;color:var(--sub);font-size:12px}',
    'footer{color:var(--sub);font-size:12.5px;text-align:center;margin-top:28px}',
    '.msg{max-width:640px;margin:80px auto;text-align:center}',
    // スマホの幅（720px 以下）。上の3枚と月のまとめは縦に1列。見出しの右の様子は下に回す。
    // 稼働表は今のまま横にスクロール（日付の列と部屋名は止まったまま）
    '@media (max-width:720px){',
    '.wrap{padding:16px 14px 40px}',
    'h1{font-size:21px}h2{font-size:17px}',
    '.top{flex-direction:column;align-items:flex-start;gap:10px;margin-bottom:16px}',
    '.status{text-align:left}',
    '.card{padding:14px;margin-bottom:14px}',
    '.cards{grid-template-columns:minmax(0,1fr);gap:14px;margin-bottom:14px}',
    '.board-head{flex-direction:column;align-items:stretch;gap:10px}',
    '.board-title{flex-wrap:wrap;row-gap:6px}',
    '.board-stats{width:100%}.board-stats .lbl{width:100%}',
    '.stat{flex:1 1 calc(50% - 4px);min-width:0}',
    '.legend{gap:6px 14px;font-size:12px}',
    '.months{grid-template-columns:minmax(0,1fr);gap:14px}',
    '.kpis{gap:18px;flex-wrap:wrap}.kpis b{font-size:24px}.kpis2 b{font-size:19px}',
    '.rooms2{grid-template-columns:repeat(auto-fill,minmax(max(9.5em,calc((100% - 14px) / 2)),1fr))}',
    '.goal{padding:10px 12px 2px}.gv{white-space:normal}.gd{padding-left:0}',
    '.mtable{font-size:12.5px}.mtable th,.mtable td{padding:6px 8px}',
    '.mhint{display:block;margin:0 0 4px;color:var(--sub);font-size:12px}',
    '.msg{margin:40px auto}',
    '}'
  ].join('\n');

  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function page(title, body) {
    return '<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width, initial-scale=1">' +
      '<title>' + esc(title) + '</title><style>' + CSS + '</style></head><body>' + body + '</body></html>';
  }

  /** 「2026-11-19 09:35:00」→ 今日なら「9:35」、ほかの日なら「11/18 9:35」 */
  function timeLabel(s, todayYmd) {
    var m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(String(s || ''));
    if (!m) return '';
    var hm = Number(m[4]) + ':' + m[5];
    return (m[1] + '-' + m[2] + '-' + m[3]) === todayYmd ? hm : Number(m[2]) + '/' + Number(m[3]) + ' ' + hm;
  }

  function aiState(status) {
    var s = String(status || '');
    if (s === 'OK') return { cls: '', text: 'AI はふつうに動いています' };
    if (/^止まって/.test(s)) {
      var m = /^止まっています（([\s\S]*)）$/.exec(s);
      var why = m ? m[1].replace(/^AI ?の?/, '') : '';
      return { cls: 'bad', text: 'AI が止まっています' + (why ? ': ' + why : '') };
    }
    return { cls: 'none', text: 'AI はまだ一度も読んでいません' };
  }

  /** 止まっている長さを、分・時間・日で言う */
  function durationText(min) {
    if (min < 120) return min + '分';
    if (min < 48 * 60) return Math.floor(min / 60) + '時間';
    return Math.floor(min / 1440) + '日';
  }

  function linkFor(kind, links) {
    if (kind === 'review' && links.review) return ' <a href="' + esc(links.review) + '" target="_blank" rel="noopener">スプレッドシートの「要確認」を開く</a>';
    if (kind === 'ledger' && links.ledger) return ' <a href="' + esc(links.ledger) + '" target="_blank" rel="noopener">台帳を開く</a>';
    if (kind === 'grid') return ' <a href="#grid">稼働表で見る</a>';
    return '';
  }

  function stayHtml(it) {
    var meta = [it.room, it.people, it.breakfast, it.nights].filter(function (x) { return x; }).join('・');
    return '<div class="stay"><div class="time">' + esc(it.time || '—') + '</div><div>' +
      '<div class="who"><b>' + esc(it.guest) + '</b></div><div class="meta">' + esc(meta) + '</div>' +
      it.notes.map(function (n) { return '<div class="note">' + esc(n) + '</div>'; }).join('') +
      (it.request ? '<div class="req">要望: ' + esc(it.request) + '</div>' : '') +
      '</div></div>';
  }

  /** 帯の横の位置（同じ部屋で重なる帯は横に並べる） */
  function laneStyle(b) {
    if (!b.lanes || b.lanes <= 1) return 'margin-left:5px;margin-right:5px;width:calc(100% - 10px);';
    var w = 'calc((100% - 10px) / ' + b.lanes + ')';
    return 'margin-left:calc(5px + (100% - 10px) * ' + b.lane + ' / ' + b.lanes + ');width:' + w + ';';
  }

  function boardHtml(g) {
    var n = g.rooms.length;
    var freeCol = n + 2, flCol = n + 3;
    var cols = '84px repeat(' + n + ',minmax(112px,1fr)) 68px' + (g.hasFloating ? ' minmax(120px,1fr)' : '');
    var minW = 84 + n * 112 + 68 + (g.hasFloating ? 120 : 0);
    var shown = Math.min(30, g.dates.length);
    var h = '<div class="h corner" style="grid-column:1"></div>';
    g.rooms.forEach(function (r, i) {
      h += '<div class="h" style="grid-column:' + (i + 2) + '"><div class="rn"><i style="background:' + esc(r.color) + '"></i>' + esc(r.name) + '</div>' +
        (r.capacity ? '<small>定員' + esc(r.capacity) + '名</small>' : '') + '</div>';
    });
    h += '<div class="h" style="grid-column:' + freeCol + '"><small>予約</small></div>';
    if (g.hasFloating) h += '<div class="h" style="grid-column:' + flCol + '"><small>部屋が決まっていない</small></div>';
    g.dates.forEach(function (dt, i) {
      var row = i + 2;
      var bg = dt.today ? ' td' : (dt.sat || dt.sun || dt.hol) ? ' we' : '';
      var cls = (dt.sat ? ' sat' : '') + (dt.sun ? ' sun' : '') + (dt.hol ? ' hol' : '') + (dt.today ? ' today' : '');
      var hide = i >= shown ? ';display:none' : '';
      h += '<div class="c dc' + bg + cls + '" data-r="' + i + '" style="grid-column:1;grid-row:' + row + hide + '"><span class="md">' + esc(dt.label) + '</span>' +
        '<span class="dw">' + esc(dt.wd) + (dt.hol ? '・祝' : '') + '</span></div>';
      for (var j = 0; j < n; j++) h += '<div class="c' + bg + '" data-r="' + i + '" style="grid-column:' + (j + 2) + ';grid-row:' + row + hide + '"></div>';
      var f = g.free[i];
      // 予約のある部屋の数（「7/9室」）。満室の日は赤い札、全室空きの日は薄い字（前の空きの列の見せ方のまま）
      var bk = esc(f.booked) + '/' + esc(f.total) + '室';
      var fl = f.full ? '<span class="full">' + bk + '</span>' : f.all ? '<span class="all">' + bk + '</span>' : bk;
      h += '<div class="c fc' + bg + '" data-r="' + i + '" style="grid-column:' + freeCol + ';grid-row:' + row + hide + '">' + fl + '</div>';
      if (g.hasFloating) {
        h += '<div class="c fl' + bg + '" data-r="' + i + '" style="grid-column:' + flCol + ';grid-row:' + row + hide + '">' + g.floating[i].map(esc).join('<br>') + '</div>';
      }
    });
    g.bars.forEach(function (b) {
      var room = g.rooms[b.col];
      var e = Math.min(b.e, shown);
      var cls = 'bar ' + b.kind + (b.ov ? ' ov' : '');
      var style = 'grid-column:' + (b.col + 2) + ';grid-row:' + (b.s + 2) + '/' + (e + 2) + ';background:' + esc(room.tint) + ';border-left-color:' + esc(room.color) + ';' +
        laneStyle(b) + (b.s >= shown ? 'display:none;' : '');
      var pill = b.ov ? '<span class="pill ov">重なり</span>' : b.pill ? '<span class="pill ' + (b.kind === 'alert' ? 'red' : 'gray') + '">' + esc(b.pill) + '</span>' : '';
      h += '<div class="' + cls + '" data-s="' + b.s + '" data-e="' + b.e + '" style="' + style + '" title="' + esc(b.hover) + '">' +
        '<b>' + esc(b.head) + '</b><small>' + pill + esc(b.sub) + '</small></div>';
    });
    var st = g.stats;
    var stat = function (v, l, cls) { return '<div class="stat' + (cls ? ' ' + cls : '') + '"><b>' + esc(v) + '</b><small>' + esc(l) + '</small></div>'; };
    var today = g.dates.length ? g.dates[0] : null;
    var stats = '<div class="board-stats">' + (today ? '<span class="lbl">今日 ' + esc(today.label) + '(' + esc(today.wd) + ')</span>' : '') +
      stat(st.checkin, 'チェックイン') + stat(st.checkout, 'チェックアウト') + stat(st.booked + '/' + st.total + '室', '予約', st.full ? 'full' : '') + '</div>';
    var parts = [];
    if (g.banner.stop.length) parts.push('<b>宿研の在庫を止めていない予約 ' + g.banner.stop.length + '件</b>　' + g.banner.stop.map(esc).join('、'));
    if (g.banner.reopen.length) parts.push('<b>取り消しで宿研の在庫を戻していない予約 ' + g.banner.reopen.length + '件</b>　' + g.banner.reopen.map(esc).join('、'));
    var banner = parts.length ? '<div class="banner">' + parts.join('<br>') + '</div>' : '';
    var max = g.dates.length;
    var buttons = [30, 60, 90].filter(function (k) { return k <= Math.max(max, 30); }).map(function (k) {
      return '<button type="button" data-days="' + k + '"' + (k === 30 ? ' class="on"' : '') + '>' + k + '日</button>';
    }).join('');
    return '<section class="card" id="grid"><div class="board-head"><div class="board-title"><h2>稼働表</h2><span>' + esc(g.label) + '</span>' +
      '<div class="seg">' + buttons + '</div></div>' + stats + '</div>' + banner +
      '<div class="legend"><span><i style="background:#e6ecf1;border-left:3px solid #2e4a62"></i>泊まっている夜（色は部屋ごと）</span>' +
      '<span><i style="background:#fff;outline:1.5px dashed #c5372c"></i>宿研まだ</span>' +
      '<span><i style="background:repeating-linear-gradient(45deg,#f4f1ec,#f4f1ec 3px,#ebe6de 3px,#ebe6de 6px)"></i>取消で宿研を戻す</span>' +
      '<span><i style="background:#f5e0d8;border:1px solid #a3412d"></i>同じ部屋・同じ日に2件</span>' +
      '<span><i style="background:repeating-linear-gradient(45deg,#ece7dd,#ece7dd 3px,#e1dbcf 3px,#e1dbcf 6px)"></i>確認中（【要確認】）</span></div>' +
      '<div class="board-scroll"><div class="tl" style="grid-template-columns:' + cols + ';grid-template-rows:56px;min-width:' + minW + 'px">' + h + '</div></div></section>';
  }

  /** 月のまとめの棟ごとの稼働率（12/7）。部屋の決まっていない夜は、棟ごとに入れずに数だけ書く */
  function roomsHtml(mo) {
    if (!mo.rooms || !mo.rooms.length) return '';
    return '<h4 class="sub2">棟ごとの稼働率</h4><ul class="rooms2">' + mo.rooms.map(function (r) {
      var w = Math.max(0, Math.min(100, Number(r.occupancy) || 0));
      return '<li><span class="nm">' + esc(r.name) + '</span><span class="gauge"><i style="width:' + w + '%"></i></span><b>' + esc(r.occupancy) + '%</b></li>';
    }).join('') + '</ul>' +
      (mo.unassigned ? '<p class="direct">部屋の決まっていない夜: ' + esc(mo.unassigned) + '泊（棟ごとには入っていません）</p>' : '');
  }

  /**
   * 月のまとめの売上の段。棟ごとの稼働率と経路の帯の間に置く。
   * まだの月: 今月は「来月のはじめに…」、先月は「先月の予約者一覧をフォルダに入れると出ます」とフォルダを開くリンク。
   * 本数が少ない月は本数を赤い字。予約者一覧の知らせ（読めない一覧・共有など）と月末より前の一覧もここに出す
   */
  function salesHtml(s, links) {
    if (!s || s.state === '入れる前') return '';
    links = links || {};
    var h = '<div class="sales">';
    if (s.state === 'ok') {
      h += '<p class="s1">売上 <b>' + esc(s.total) + '</b>' + esc(s.breakdown) + '</p>';
      if (s.unit) h += '<p>1室1泊の単価 ' + esc(s.unit) + '</p>';
      if (s.tou) h += '<p>棟ごとの売上: ' + esc(s.tou) + '</p>';
      if (s.site) h += '<p>予約サイトごと: ' + esc(s.site) + '</p>';
      var files = s.short ? '<span class="short">' + esc(s.files) + '</span>' + (s.added ? '・' + esc(s.added) : '')
        : esc(s.files) + (s.added ? esc('（' + s.added + '）') : '');
      h += '<p class="direct">' + [files].concat((s.counts || []).map(esc)).concat([esc('チェックインの月で数えています')]).join('・') + '</p>';
    } else if (s.current) {
      h += '<p class="none">売上は、来月のはじめに予約者一覧を入れると出ます</p>';
    } else {
      h += '<p class="none">先月の予約者一覧をフォルダに入れると出ます（夜2時に読みます）' +
        (links.salesFolder ? ' <a href="' + esc(links.salesFolder) + '" target="_blank" rel="noopener">予約者一覧のフォルダを開く</a>' : '') + '</p>';
    }
    if (s.early) h += '<p class="direct warn">' + esc(s.early) + '</p>';
    (s.notes || []).forEach(function (n) { h += '<p class="direct warn">' + esc(n) + '</p>'; });
    if (s.low) h += '<p class="direct">' + esc(s.low) + '</p>';
    return h + '</div>';
  }

  /** 棒の長さ（0〜100 の %）。数でなければ 0 */
  function barWidth(v) {
    var n = Number(v);
    return isFinite(n) ? Math.max(0, Math.min(100, n)) : 0;
  }

  /**
   * 月のまとめの目標の枠。月の見出しのすぐ下。行ごとに 名前・棒（縦の線が目標）・数と目標・あといくつか。
   * 売上がまだの月は、棒の代わりにいつ出るかの文。設定の目標に読めない行があれば、枠の下に赤い字（今月のカードだけ）
   */
  function targetHtml(mo) {
    var t = mo.target, h = '';
    if (t) {
      h += '<div class="goal">' + (t.note ? '<p class="gnote">' + esc(t.note) + '</p>' : '');
      (t.rows || []).forEach(function (r) {
        h += '<div class="grow"><span class="gl">' + esc(r.label) + '</span>' +
          (r.wait ? '<span class="gwait">' + esc(r.wait) + '</span>'
            : '<span class="gbar"><i style="width:' + barWidth(r.fill) + '%"></i><em style="left:' + barWidth(r.mark) + '%"></em></span>') +
          '<span class="gv">' + (r.value ? '<b>' + esc(r.value) + '</b>' : '') + esc(r.goal) + '</span>' +
          (r.text ? '<span class="gd">' + esc(r.text) + '</span>' : '') + '</div>';
      });
      // 比べた数が少なめに出る月の文（本数の少ない月は赤い字・入れたあと3か月は灰色の字）
      h += (t.warn ? '<p class="gwarn">' + esc(t.warn) + '</p>' : '') + (t.low ? '<p class="gnote">' + esc(t.low) + '</p>' : '') +
        (t.hint ? '<p class="ghint">' + esc(t.hint) + '</p>' : '') + '</div>';
    }
    if (mo.targetBad) h += '<p class="gbad">' + esc(mo.targetBad) + '</p>';
    return h;
  }

  function monthHtml(mo, links) {
    var body;
    if (mo.before) {
      body = '<p class="none">この仕組みを入れる前の月です</p>';
    } else if (!mo.bookings && !mo.roomNights) {
      body = '<p class="none">この月の予約はまだありません</p>' + salesHtml(mo.sales, links);
    } else {
      body = '<div class="kpis"><div><b>' + esc(mo.occupancy) + '%</b><span>稼働率</span></div>' +
        '<div><b>' + esc(mo.roomNights) + '</b><span>宿泊（室泊）</span></div>' +
        '<div><b>' + esc(mo.personNights) + '</b><span>延べ人泊</span></div></div>' +
        '<div class="kpis kpis2"><div><b>' + esc(mo.weekend) + '%</b><span>土日祝の稼働率</span></div>' +
        '<div><b>' + esc(mo.weekday) + '%</b><span>平日の稼働率</span></div></div>' +
        (mo.holidaysKnown === false ? '<p class="direct">祝日が読めなかったので、土日と平日で分けています</p>' : '') +
        roomsHtml(mo) +
        salesHtml(mo.sales, links) +
        '<div class="stack">' + mo.channels.map(function (c) {
          return '<span style="width:' + esc(c.share) + '%;background:' + esc(c.color) + '" title="' + esc(c.name + ' ' + c.count + '件') + '"></span>';
        }).join('') + '</div>' +
        '<ul class="legend2">' + mo.channels.map(function (c) {
          return '<li><i style="background:' + esc(c.color) + '"></i>' + esc(c.name) + ' ' + esc(c.count) + '件（' + esc(c.share) + '%）</li>';
        }).join('') + '</ul>' +
        '<p class="direct">予約サイトを通さない予約（電話・FAX・メールで直接）: ' + esc(mo.directCount) + '件（' + esc(mo.directShare) + '%）</p>';
    }
    return '<div class="card"><h3>' + esc(mo.label) + (mo.startDay ? '<span class="count">' + esc(mo.startDay) + 'から</span>' : '') + '</h3>' +
      targetHtml(mo) + body + '</div>';
  }

  /** 月ごとの稼働率の一覧（棟ごと・月ごと）。古い月が上、今月がいちばん下 */
  function monthListHtml(ml) {
    if (!ml || !ml.rows || !ml.rows.length) return '';
    var head = '<tr><th class="mo">月</th><th>稼働率</th><th>土日祝</th><th>平日</th>' +
      ml.names.map(function (n) { return '<th>' + esc(n) + '</th>'; }).join('') + '</tr>';
    var body = ml.rows.map(function (r) {
      var sub = [r.current ? '今月' : '', r.startDay ? r.startDay + 'から' : ''].filter(Boolean).join('・');
      return '<tr><th class="mo">' + esc(r.label) + (sub ? '<small>' + esc(sub) + '</small>' : '') + '</th>' +
        '<td class="all">' + esc(r.occupancy) + '%</td><td>' + esc(r.weekend) + '%</td><td>' + esc(r.weekday) + '%</td>' +
        r.rooms.map(function (o) { return '<td>' + esc(o) + '%</td>'; }).join('') + '</tr>';
    }).join('');
    var notes = ['今月の数は、いま入っている予約の分です。'];
    if (ml.sinceInList) notes.push('この仕組みを入れた日（' + ml.since + '）より前に受けた予約は台帳にないので、入れてしばらくの月は低めに出ます。');
    if (ml.holidaysKnown === false) notes.push('祝日が読めなかったので、土日と平日で分けています。');
    return '<div class="card mlist"><h3>月ごとの稼働率</h3><p class="mhint">左右にずらすと、棟ごとの稼働率が見えます</p><div class="mtable-wrap"><table class="mtable"><thead>' + head + '</thead><tbody>' + body + '</tbody></table></div>' +
      notes.map(function (t) { return '<p class="direct">' + esc(t) + '</p>'; }).join('') + '</div>';
  }

  /**
   * 月ごとの売上の一覧。月ごとの稼働率の一覧の下。出せる月が1つでもあるときだけ出す。
   * まだの月は「まだ」。本数が少ない月は、月の下に本数を赤い字で出す
   */
  function salesListHtml(ml) {
    if (!ml || !ml.hasSales || !ml.rows) return '';
    var names = ml.salesNames || [];
    var head = '<tr><th class="mo">月</th><th>売上</th><th>1室1泊の単価</th><th>うち電話など</th>' +
      names.map(function (n) { return '<th>' + esc(n) + '</th>'; }).join('') + '<th>棟が分からない</th></tr>';
    var body = ml.rows.map(function (r) {
      var s = r.sales || { state: 'まだ' };
      var sub = [r.current ? '今月' : '', r.startDay ? r.startDay + 'から' : ''].filter(Boolean).join('・');
      var small = (sub ? esc(sub) : '') + (s.short && s.files ? (sub ? '・' : '') + '<span class="short">' + esc(s.files) + '</span>' : '');
      var th = '<th class="mo">' + esc(r.label) + (small ? '<small>' + small + '</small>' : '') + '</th>';
      if (s.state !== 'ok') {
        var blank = '';
        for (var i = 0; i < names.length + 3; i++) blank += '<td></td>';
        return '<tr>' + th + '<td class="all">まだ</td>' + blank + '</tr>';
      }
      return '<tr>' + th + '<td class="all">' + esc(s.total) + '</td><td>' + esc(s.unit) + '</td><td>' + esc(s.phone) + '</td>' +
        (s.tous || []).map(function (v) { return '<td>' + esc(v) + '</td>'; }).join('') + '<td>' + esc(s.unknownTou) + '</td></tr>';
    }).join('');
    var notes = ['金額は円（税込）です。予約サイトは予約者一覧の宿泊支払額、電話などは台帳の予約時の金額を、チェックインの月で足しています。',
      'まだの月は、次の月のはじめに予約者一覧をフォルダに入れると出ます。'];
    if (ml.sinceInList) notes.push('この仕組みを入れた日（' + ml.since + '）より前に受けた電話などの予約は台帳にないので、入れてしばらくの月は電話などの売上が低めに出ます。');
    return '<div class="card mlist"><h3>月ごとの売上</h3><p class="mhint">左右にずらすと、棟ごとの売上が見えます</p><div class="mtable-wrap"><table class="mtable"><thead>' + head + '</thead><tbody>' + body + '</tbody></table></div>' +
      notes.map(function (t) { return '<p class="direct">' + esc(t) + '</p>'; }).join('') + '</div>';
  }

  /**
   * 画面の中で動く部分（入れ替える #app の外に置くので、入れ替えたあとも動き続ける）。
   * - 30日・60日・90日の切り替え（日付の行を出し入れし、帯は見えている日までで切る）
   * - 開いたままでも新しくする: 1分ごとに dashPoll で「表は変わった？」と問い合わせ、変わっていたら dashFragment で表だけ入れ替える。
   *   入れ替えても 30/60/90 の選択とスクロールの位置は残す。3回続けて問い合わせられなければ、赤い字で知らせる。
   */
  function script(live) {
    var cfg = JSON.stringify({ stamp: live.stamp || '', stopped: !!live.stopped, dashErr: live.dashError ? 1 : 0, poll: !!live.poll })
      .replace(/</g, '\\u003c');
    return '<script>(function(){var C=' + cfg + ';' +
      'function bind(){var bs=document.querySelectorAll(".seg button");' +
      'bs.forEach(function(b){b.addEventListener("click",function(){var n=+b.getAttribute("data-days");' +
      'document.querySelectorAll("[data-r]").forEach(function(c){c.style.display=(+c.getAttribute("data-r")<n)?"":"none";});' +
      'document.querySelectorAll("[data-s]").forEach(function(x){var s=+x.getAttribute("data-s"),e=Math.min(+x.getAttribute("data-e"),n);' +
      'if(s>=n){x.style.display="none";}else{x.style.display="";x.style.gridRow=(s+2)+"/"+(e+2);}});' +
      'bs.forEach(function(x){x.className=(x===b)?"on":"";});});});}' +
      'function keep(){var on=document.querySelector(".seg button.on"),sc=document.querySelector(".board-scroll");' +
      'return{d:on?on.getAttribute("data-days"):"",x:sc?sc.scrollLeft:0,y:window.scrollY||0};}' +
      'function back(k){if(k.d&&k.d!=="30"){var b=document.querySelector(".seg button[data-days=\\""+k.d+"\\"]");if(b)b.click();}' +
      'var sc=document.querySelector(".board-scroll");if(sc)sc.scrollLeft=k.x;window.scrollTo(0,k.y);}' +
      'function hm(){return String(Date()).slice(16,21).replace(/^0/,"");}' +
      'function put(id,t,show){var e=document.getElementById(id);if(!e)return;if(t!==false)e.textContent=t;if(show===true||show===false)e.style.display=show?"":"none";}' +
      'var fails=0,lastOk=hm();' +
      'function fail(){fails+=1;if(fails>=3){put("pollat",lastOk);put("pollstale",false,true);}}' +
      'function swap(){var k=keep();google.script.run.withSuccessHandler(function(f){if(!f||!f.ok){fail();return;}' +
      'document.getElementById("app").innerHTML=f.html;C.stamp=f.stamp;C.stopped=f.stopped;C.dashErr=f.dashErr;bind();fit();back(k);put("checked",hm());})' +
      '.withFailureHandler(fail).dashFragment();}' +
      'function poll(){if(!(window.google&&google.script&&google.script.run))return;' +
      'google.script.run.withSuccessHandler(function(r){if(!r||!r.ok){fail();return;}fails=0;lastOk=hm();put("pollstale",false,false);put("checked",lastOk);' +
      'if(r.last)put("lastok","最後にうまく動いた時刻 "+r.last);put("runstale",r.stale||"",!!r.stale);' +
      'if(r.stamp!==C.stamp||r.stopped!==C.stopped||r.dashErr!==C.dashErr)swap();})' +
      '.withFailureHandler(fail).dashPoll(C.stamp);}' +
      // 表が枠より広いときだけ「左右にずらすと…」を出す（窓の幅を変えたときも見直す。12/9 夜）
      'function fit(){document.querySelectorAll(".mtable-wrap").forEach(function(w){var h=w.previousElementSibling;' +
      'if(h&&/(^| )mhint( |$)/.test(h.className)){var on=w.scrollWidth>w.clientWidth+1;h.className=on?"mhint on":"mhint";}});}' +
      'bind();fit();window.addEventListener("resize",fit);' +
      'if(C.poll){setInterval(poll,60000);document.addEventListener("visibilitychange",function(){if(!document.hidden)poll();});}' +
      '})();</script>';
  }

  /**
   * 画面の中身（開いたままのときに入れ替える部分）。
   * snap: YDash.snapshot の結果
   * live: {lastSuccess, aiStatus, staleMinutes, dashError, url, checkedAt（確かめた時刻）}（開くたびに読む軽い値）
   */
  function app(snap, live) {
    live = live || {};
    var ai = aiState(live.aiStatus);
    var last = timeLabel(live.lastSuccess, snap.today.ymd);
    var links = snap.links || {};
    var t = snap.todayBox;

    var built = timeLabel(snap.builtAt, snap.today.ymd) || snap.builtAt;
    var checked = timeLabel(live.checkedAt, snap.today.ymd) || built;
    var stale = live.staleMinutes && live.staleMinutes > 20 ? '自動の読み込みが' + durationText(live.staleMinutes) + '止まっています' : '';
    var header = '<header class="top"><div><div class="inn">' + esc(snap.innName) + '</div><h1>' + esc(snap.today.label) + 'の様子</h1></div>' +
      '<div class="status"><div class="st ' + ai.cls + '"><span class="dot"></span>' + esc(ai.text) + '</div>' +
      '<div id="lastok">最後にうまく動いた時刻 ' + esc(last || 'まだ動いていません') + '</div>' +
      '<div>開いたままで新しくなります（<span id="checked">' + esc(checked) + '</span> に確かめました）</div>' +
      '<div class="stale" id="runstale"' + (stale ? '' : ' style="display:none"') + '>' + esc(stale) + '</div>' +
      '<div class="stale" id="pollstale" style="display:none">画面が新しくなっていません（<span id="pollat"></span> から）。ネットがつながっているか確かめて、開き直してください</div>' +
      (live.dashError ? '<div class="stale">画面の中身を新しくできていません（' + esc(built) + ' の台帳のままです）</div>' : '') +
      (live.url ? '<a class="btn" href="' + esc(live.url + '?r=1') + '" target="_top">最新にする</a>' : '') + '</div></header>';

    var checks = '<section class="card checks"><h2>確かめること</h2>' + (snap.checks.length
      ? '<ul>' + snap.checks.map(function (c) {
        return '<li class="' + esc(c.level) + '">' + esc(c.text) + linkFor(c.link, links) +
          (c.detail && c.detail.length ? '<ul class="detail">' + c.detail.map(function (d) { return '<li>' + esc(d) + '</li>'; }).join('') + '</ul>' : '') + '</li>';
      }).join('') + '</ul>'
      : '<p class="calm">いま確かめることはありません</p>') + '</section>';

    var c1 = '<div class="card"><h2>今日のチェックイン<span class="count">' + t.checkins.length + '組</span></h2>' +
      (t.checkins.length ? t.checkins.map(stayHtml).join('') : '<p class="none">ありません</p>') +
      t.busy.map(function (b) { return '<div class="busy">' + esc(b) + '</div>'; }).join('') + '</div>';
    var c2 = '<div class="card"><h2>今日のチェックアウト<span class="count">' + t.checkouts.length + '組（掃除）</span></h2>' +
      (t.checkouts.length ? t.checkouts.map(function (o) { return '<div class="out"><b>' + esc(o.room) + '</b>　' + esc(o.guest) + '</div>'; }).join('') : '<p class="none">ありません</p>') +
      '<div class="bf"><div><b>' + esc(t.breakfastToday) + '</b><span>今朝の朝食（人分）</span></div>' +
      '<div><b>' + esc(t.breakfastTomorrow) + '</b><span>明朝の朝食（人分）</span></div></div></div>';
    var c3 = '<div class="card"><h2>明日のチェックイン<span class="count">' + esc(snap.tomorrow.label) + '・' + t.tomorrow.length + '組</span></h2>' +
      (t.tomorrow.length ? t.tomorrow.map(stayHtml).join('') : '<p class="none">ありません</p>') + '</div>';

    var months = '<section><h2>月のまとめ</h2><div class="months">' + snap.months.map(function (mo) { return monthHtml(mo, links); }).join('') + '</div>' +
      monthListHtml(snap.monthList) + salesListHtml(snap.monthList) + '</section>';
    var footer = '<footer>この画面は見るだけです。直すときはスプレッドシートで直してください（5分ほどで画面にも出ます）。</footer>';

    return '<div class="wrap">' + header + checks +
      '<div class="cards">' + c1 + c2 + c3 + '</div>' + boardHtml(snap.grid) + months + footer + '</div>';
  }

  function render(snap, live) {
    live = live || {};
    return page('予約の様子 ' + snap.innName, '<div id="app">' + app(snap, live) + '</div>' + script(live));
  }

  function messageApp(title, text) {
    return '<div class="wrap"><div class="card msg"><h2>' + esc(title) + '</h2><p>' + esc(text).replace(/\n/g, '<br>') + '</p></div></div>';
  }

  function renderMessage(title, text) {
    return page(title, messageApp(title, text));
  }

  /** 見出しの行が変わって止まっているときの画面。開いたままにしておけば、直ったら表に戻る */
  function stoppedApp(text) { return messageApp('いまは止まっています', text); }
  function renderStopped(text, live) {
    live = live || {};
    return page('いまは止まっています', '<div id="app">' + stoppedApp(text) + '</div>' + script(live));
  }

  return { render: render, app: app, renderMessage: renderMessage, renderStopped: renderStopped, stoppedApp: stoppedApp, esc: esc, timeLabel: timeLabel, durationText: durationText };
})();
