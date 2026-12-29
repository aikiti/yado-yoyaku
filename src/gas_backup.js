/**
 * 台帳の控え（GAS の部分。11/29）。
 * 毎晩2時の点検のあとに、スプレッドシートをまるごと Excel（.xlsx。台帳・要確認・部屋・設定など全部のシート）にして、
 * 持ち主のドライブの「予約の控え（宿の名前）」フォルダに置く。設定の「台帳の控えを残す日数」より古い控えはゴミ箱に入れる。
 * - フォルダはだれとも共有しない（リンクも作らない）。持ち主だけが見られる
 * - パソコン版のドライブでこのフォルダを「オフラインで使用可能」にすれば、パソコンに自動で写る。
 *   ネットや Google が止まっても、パソコンに残った控えを Excel で開ける
 * - ドライブの許可は、作る・置くが drive.file、読むが drive.readonly（appsscript.json）。drive.readonly があるので人が置いたファイルも見えるが、
 *   仕組みがドライブで読むのは、控えと PDF と予約者一覧のフォルダだけ。ゴミ箱に入れるのは控えの名前の形のファイルだけで、人が置いたファイルは触らない
 * - フォルダがゴミ箱に入れられた・消された（404）ときは作り直し、作り直した時刻を BACKUP_REMADE に残す。
 *   パソコン版のドライブの設定は前のフォルダのままなので、毎朝の一覧で「控えのフォルダを作り直しました」と知らせる（gas_main.js の morningWork。12/9）。
 *   ほかの失敗（ドライブが混んでいるなど）では作り直さない（同じ名前のフォルダが増え、知らせも誤るため）。その夜は作れなかったと知らせ、次の夜にまた見る
 * - ドライブは拡張サービス（Drive API v3。appsscript.json の dependencies）を使う
 * - フォルダを作ったアカウントを BACKUP_OWNER に覚える（12/9 夜。src/gas_sales.js の SALES_OWNER と同じ考え）。
 *   持ち主のフォルダは、ほかのアカウントからは「見つからない（404）」に見える。そのまま作り直すと、ほかのアカウントのドライブにでき、
 *   ID が書き換わり、7日の間「控えのフォルダを作り直しました」と誤って知らせる。違うアカウントからは作らず、ID も変えずに OTHER_USER の文で止める。
 *   前の版で作ったフォルダは、見えた人を作った人とする。どちらかのアドレスが分からないときは違うとみなさない
 */
var YBackup = (function () {
  var PROP = 'BACKUP_FOLDER_ID';
  var REMADE = 'BACKUP_REMADE';  // フォルダを作り直した時刻（ミリ秒）。毎朝の一覧で知らせる
  var OWNER = 'BACKUP_OWNER';    // フォルダを作ったアカウント（小文字）
  var OTHER_USER = '台帳の控えのフォルダは、初期設定をしたアカウントのドライブにあります。そのアカウントでスプレッドシートを開いて押してください';
  var XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  var FOLDER = 'application/vnd.google-apps.folder';

  function props() { return PropertiesService.getScriptProperties(); }

  /** 見つからない（404）失敗か（src/gas_sales.js の notFound と同じ見方） */
  function notFound(e) {
    var code = e && e.details ? Number(e.details.code) : 0;
    return code === 404 || /not ?found|404/i.test(String(e && e.message ? e.message : e));
  }

  /**
   * 控えのフォルダの ID（なければ作る。ゴミ箱に入れられた・消された（404）ときは作り直して、作り直した時刻を残す）。
   * ほかの失敗はそのまま投げる（作り直さない）
   */
  /** いま動かしているアカウント（小文字。分からなければ ''） */
  function meEmail() {
    try { return String(Session.getEffectiveUser().getEmail() || '').toLowerCase(); } catch (e) { return ''; }
  }

  /** フォルダを作ったのと違うアカウントか（どちらかが分からなければ違うとみなさない） */
  function otherUser() {
    var owner = String(props().getProperty(OWNER) || '').toLowerCase();
    var me = meEmail();
    return !!owner && !!me && owner !== me;
  }

  function folder(settings) {
    var p = props();
    var owner = String(p.getProperty(OWNER) || '').toLowerCase();
    var me = meEmail();
    // フォルダを作ったのと違うアカウントからは、見にも行かない（作らない・ID を変えない・作り直した印を付けない）
    if (otherUser()) throw new Error(OTHER_USER);
    var id = p.getProperty(PROP);
    if (id) {
      var f = null;
      try {
        f = Drive.Files.get(id, { fields: 'id,trashed' });
      } catch (e) {
        if (!notFound(e)) throw e;
        f = null;
      }
      if (f && !f.trashed) {
        if (me && !owner) p.setProperty(OWNER, me);
        return id;
      }
    }
    var made = Drive.Files.create({ name: YBackupCore.folderName(settings.innName), mimeType: FOLDER });
    p.setProperty(PROP, made.id);
    if (me) p.setProperty(OWNER, me);
    if (id) p.setProperty(REMADE, String(Date.now()));
    return made.id;
  }

  /** スプレッドシートをまるごと Excel にする（PDF の書き出しと同じ書き出し口） */
  function exportXlsx(ss, name) {
    SpreadsheetApp.flush();
    var url = 'https://docs.google.com/spreadsheets/d/' + ss.getId() + '/export?format=xlsx';
    var code = 0;
    for (var i = 0; i < 2; i++) {
      var res = UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
      code = res.getResponseCode();
      if (code === 200) return res.getBlob().setName(name);
      if (code === 429) Utilities.sleep(3000);
      else break;
    }
    throw new Error('Excel に書き出せませんでした（' + code + '）');
  }

  /** フォルダの中の控え（この仕組みが作ったもの） */
  function list(folderId) {
    var out = [], token = null;
    do {
      var r = Drive.Files.list({ q: "'" + folderId + "' in parents and trashed = false", fields: 'nextPageToken,files(id,name)', pageSize: 200, pageToken: token || undefined });
      (r.files || []).forEach(function (f) { out.push({ id: f.id, name: f.name }); });
      token = r.nextPageToken || null;
    } while (token);
    return out;
  }

  /**
   * 今日の控えを置き、古い控えをゴミ箱に入れる。同じ日に2回動いても、控えは1つ（2回目は置かない）。
   * 返り値: {skipped（日数が0）, folderId, made（置いた名前。今日の分がもうあれば空）, trashed（ゴミ箱に入れた数）}
   */
  function run(settings, todayYmd) {
    var days = settings.backupDays;
    if (!days) return { skipped: true };
    var fid = folder(settings);
    var name = YBackupCore.fileName(todayYmd);
    var files = list(fid);
    var made = '';
    if (!files.some(function (f) { return f.name === name; })) {
      var blob = exportXlsx(YSheets.ss(), name);
      Drive.Files.create({ name: name, parents: [fid], mimeType: XLSX }, blob);
      made = name;
    }
    var old = YBackupCore.toTrash(files, todayYmd, days);
    old.forEach(function (f) { Drive.Files.update({ trashed: true }, f.id); });
    return { skipped: false, folderId: fid, made: made, trashed: old.length };
  }

  return { run: run, folder: folder, otherUser: otherUser, PROP: PROP, REMADE: REMADE, OWNER: OWNER, OTHER_USER: OTHER_USER };
})();
