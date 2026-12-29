/**
 * 書き出しの見張り（GAS の機能を使わない部分）。
 * カレンダーに書けない状態（または5分おきの回そのものが失敗する状態）が1時間続いたら、知らせのメールを1通だけ出す。
 * 直ったら「直りました」を1通出す。前は翌朝のメールまで気づけなかった。
 * state: { since: 最初に書けなかった時刻(ms), first: そのときの理由, last: いちばん新しい理由, notified: 知らせたか }
 */
var YWatch = (function () {
  var AFTER_MS = 60 * 60 * 1000;

  /**
   * 1回分の結果を足す。trouble は書けなかった理由（書けたら空）。
   * 返すのは { state: 次の状態（空なら null）, send: 'alert' | 'recovered' | null }
   */
  function step(state, trouble, nowMs, afterMs) {
    var after = afterMs || AFTER_MS;
    var s = state && state.since ? state : null;
    if (!trouble) return { state: null, send: s && s.notified ? 'recovered' : null };
    var next = s ? { since: s.since, first: s.first, last: String(trouble), notified: !!s.notified }
      : { since: nowMs, first: String(trouble), last: String(trouble), notified: false };
    var send = null;
    if (!next.notified && nowMs - next.since >= after) {
      next.notified = true;
      send = 'alert';
    }
    return { state: next, send: send };
  }

  /**
   * 理由の文から、人への頼みごとの文を外す（12/15）。
   * エラーの文には「予約カレンダーが見つかりません。メニューの初期設定をやり直してください」のように、画面で押した人に向けた頼みごとが
   * 付いていることがある。知らせのメールと毎朝の一覧は、することを1つだけ書くので、起きたことの文だけを残す
   * （前は1通の中に「やり直してください」と「半日たっても直らないときは押してください」が並んだ）。全部が頼みごとなら元のまま
   */
  function reasonOnly(text) {
    var s = String(text === null || text === undefined ? '' : text).trim();
    var kept = s.split('。').map(function (x) { return x.trim(); }).filter(function (x) {
      return x && !/(?:ください|下さい)[）)」』\s]*$/.test(x);
    });
    return kept.length ? kept.join('。') : s;
  }

  // することは1つだけ書く（知らせのメール・毎朝の一覧・説明書で同じ文にする）
  var HALF_DAY = '半日たっても直らないときは、スプレッドシートのメニュー「困ったとき → 初期設定をやり直す」を押してください';

  /** 知らせのメールの件名と本文。sinceText は「12/1 9:05」の形 */
  function alertMail(state, sinceText) {
    var last = reasonOnly(state.last), first = reasonOnly(state.first);
    var body = [
      // 12/15 夜: 題を見て驚き「することはありません」を信じてよいのかで止まった役がいたので、安心できることを頭に置いた。
      // 5分おきの回そのものが失敗しているときは、新しい予約がまだ台帳にないことがあるので「消えていません」と書く
      '予約は消えていません。いま、することはありません。',
      '',
      sinceText + 'ごろから、予約のカレンダーに書けない状態が1時間以上続いています。',
      '理由: ' + last + (first !== last ? '\n（はじめの理由: ' + first + '）' : ''),
      '',
      '仕組みが5分おきに書き直しを続けていて、直ったら「直りました」のメールをお送りします。',
      '台帳に入った予約は消えていません。カレンダーに出ていない予約は、台帳とダッシュボードで見てください。読めていない予約メールは Gmail に残っていて、直れば読みます。',
      '',
      HALF_DAY + '。押すのは、仕組みを入れたアカウントの方です（台帳・要確認・設定の中身はそのままです）。'
    ].join('\n');
    return { subject: '【止まっています】カレンダーに書けていません（予約は消えていません）', body: body };
  }

  function recoveredMail(sinceText) {
    return {
      subject: '【直りました】カレンダーにまた書けるようになりました',
      body: sinceText + 'ごろから書けなかったカレンダーに、また書けるようになりました。予約は抜けていません。止まっていた間の予約も、台帳に合わせて書き直しています。\n' +
        'することはありません。毎晩2時の点検でも、カレンダーを台帳と見比べて直します。'
    };
  }

  /**
   * 「最後に起きたエラー」（LAST_ERROR。「2026-12-03 15:30:00 文」の形）を、毎朝の一覧に出す形にする（12/15）。
   * そのあとにうまく動いた回（lastSuccess がエラーの時刻よりあと）があれば resolved（直っているので、人がすることはない）。
   * 文からは頼みごとを外す。返り値: {at, message, resolved}（エラーがなければ null）
   */
  function lastError(text, lastSuccess) {
    var s = String(text === null || text === undefined ? '' : text).trim();
    if (!s) return null;
    var m = /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})\s+([\s\S]*)$/.exec(s);
    var at = m ? m[1] : '';
    return { at: at, message: reasonOnly(m ? m[2] : s), resolved: !!(at && lastSuccess && String(lastSuccess) > at) };
  }

  return { step: step, alertMail: alertMail, recoveredMail: recoveredMail, reasonOnly: reasonOnly, lastError: lastError, HALF_DAY: HALF_DAY, AFTER_MS: AFTER_MS };
})();
