/**
 * 毎朝の一覧のメールと、毎朝の紙の PDF（GAS）。
 * 毎朝の紙は設定の「毎朝の紙の並べ方」の形の HTML から PDF にする。作れなければ「今日の一覧」シートをそのまま PDF にする。
 * 月曜は向こう30日の稼働表の PDF も付ける。
 * PDF の名前は英数字だけにする（日本語の名前は iPhone のメールのアプリで「=?UTF-8?Q?…」と出て開けなかった。11/28）。
 * メールには HTML の版も付けて、スプレッドシートの URL をリンクにする。
 */
var YReport = (function () {
  function pdf(ss, sh, opts) {
    SpreadsheetApp.flush();
    var url = 'https://docs.google.com/spreadsheets/d/' + ss.getId() + '/export?format=pdf' +
      '&gid=' + sh.getSheetId() +
      '&size=A4&portrait=' + (opts.portrait ? 'true' : 'false') +
      '&fitw=true&gridlines=' + (opts.gridlines ? 'true' : 'false') +
      '&printtitle=false&sheetnames=false&pagenum=UNDEFINED&fzr=true' +
      '&top_margin=0.4&bottom_margin=0.4&left_margin=0.4&right_margin=0.4' +
      (opts.rows ? '&r1=0&r2=' + opts.rows + '&c1=0&c2=' + opts.cols : '');
    for (var i = 0; i < 2; i++) {
      var res = UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
      var type = String((res.getHeaders() || {})['Content-Type'] || (res.getHeaders() || {})['content-type'] || '');
      if (res.getResponseCode() === 200 && type.indexOf('application/pdf') >= 0) return res.getBlob().setName(opts.name);
      if (res.getResponseCode() === 429) Utilities.sleep(3000);
      else break;
    }
    return null;
  }

  /** 毎朝の一覧を作って送る */
  function send(settings, report, gridSheet, roomsCount, withGrid) {
    var ss = YSheets.ss();
    var sh = YSheets.writeToday(report);
    var files = [];
    var notes = [];
    var ymd = Utilities.formatDate(new Date(), YSheets.tz(), 'yyyyMMdd');
    var b1 = null;
    try {
      // 見やすい形（HTML から PDF）。作れなければ「今日の一覧」シートをそのまま PDF にする
      b1 = HtmlService.createHtmlOutput(YPrint.today(report, { innName: settings.innName, layout: settings.paperLayout, madeAt: report.madeAt })).getBlob()
        .getAs('application/pdf').setName('yoyaku_' + ymd + '.pdf');
    } catch (e) { b1 = null; }
    if (!b1) b1 = pdf(ss, sh, { portrait: true, gridlines: true, name: 'yoyaku_' + ymd + '.pdf' });
    if (b1) files.push(b1); else notes.push('（今日の一覧の PDF を作れませんでした。スプレッドシートの「今日の一覧」から印刷してください）');
    if (withGrid && gridSheet) {
      var b2 = pdf(ss, gridSheet, { portrait: false, gridlines: true, rows: 31, cols: 2 + roomsCount, name: 'kadohyo_30days_' + ymd + '.pdf' });
      if (b2) files.push(b2); else notes.push('（稼働表の PDF を作れませんでした）');
    }
    var body = report.text + (notes.length ? '\n\n' + notes.join('\n') : '') + '\n\nスプレッドシート: ' + ss.getUrl();
    if (settings.morningTo.length) {
      GmailApp.sendEmail(settings.morningTo.join(','), report.subject, body, { attachments: files, name: '予約の仕組み', htmlBody: YReports.mailHtml(body) });
    }
    return { sent: settings.morningTo.length > 0, pdfs: files.length, notes: notes };
  }

  return { send: send, pdf: pdf };
})();
