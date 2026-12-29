/**
 * 台帳の控え（GAS の機能を使わない部分）。名前の付け方と、どの控えをゴミ箱に入れるか。
 * 台帳を定期的に手元に残しておくため。
 * 名前は英数字だけ（日本語の添付の名前は iPhone で崩れたため、ほかのファイルとそろえる）。
 */
var YBackupCore = (function () {
  var RE = /^daicho_(\d{4})(\d{2})(\d{2})\.xlsx$/;

  /** 「2026-11-30」→「daicho_20261130.xlsx」 */
  function fileName(ymd) { return 'daicho_' + String(ymd).replace(/-/g, '') + '.xlsx'; }

  /** 控えの名前から日付（「yyyy-MM-dd」）。この仕組みの名前の形でなければ null */
  function dateOf(name) {
    var m = RE.exec(String(name || ''));
    return m && YDates.isValid(+m[1], +m[2], +m[3]) ? m[1] + '-' + m[2] + '-' + m[3] : null;
  }

  /** ドライブのフォルダの名前 */
  function folderName(innName) { return '予約の控え（' + (innName || '予約の仕組み') + '）'; }

  /**
   * 残す日数より古い控え（今日を入れて days 日分を残す）。この仕組みの名前の形のものだけを返す（人が置いたファイルは触らない）。
   * files: [{id, name}]
   */
  function toTrash(files, todayYmd, days) {
    if (!days || days < 1) return [];
    var cutoff = YDates.addDays(todayYmd, -(days - 1));
    return (files || []).filter(function (f) {
      var d = dateOf(f.name);
      return d !== null && d < cutoff;
    });
  }

  return { fileName: fileName, dateOf: dateOf, folderName: folderName, toTrash: toTrash };
})();
