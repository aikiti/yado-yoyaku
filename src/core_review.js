/**
 * 「要確認」シートの言葉と、反映の様子（GAS の機能を使わない部分）。
 * 部屋は番号（R5）ではなく名前で書く。「済み」だけでは分かりにくいので分かる言葉に。人が押せるチェックにせず、緑のランプのように見せる。
 *
 * - 列の見出しとランプの文は、ここの1か所にまとめる。知らせのメール・画面の文も、ここの言葉を使う（言葉を変えるときはここを直す）。
 * - 「アプリ反映状況」はアプリだけが書く欄。人が書き換えたら、右端の「アプリの控え」の文に戻す。
 * - 控えは「記号:文」。片づいたかどうかは、見えている文ではなく控えの記号で決める（文が書き換わっても、登録し直したり消したりしない）。
 *     open … 確認待ち / fail … ✓を付けたが反映できなかった（人が直す） / done … 台帳に反映した
 *     skip … 人が「登録せずに片づける」に✓を付けた / closed … アプリが片づけた（読み直した・取消の元がない など）
 * - 人が使うチェックは「これで登録」「この名前を別名に足す」「登録せずに片づける」の3つ。
 */
var YReview = (function () {
  var W = {
    room: '部屋', register: 'これで登録', addAlias: 'この名前を別名に足す', dismiss: '登録せずに片づける',
    state: 'アプリ反映状況', keep: 'アプリの控え'
  };
  // 前の版（11/21〜12/3）の見出し
  var OLD = { room: '部屋番号', dismiss: '済み', state: '結果' };

  // 丸の色。白い丸のあとの U+FE0F は、細い線の丸にならないようにするため。
  // 古い Windows では丸が出ないことがあるので、言葉を必ず添える
  var LAMP = { open: '🟡', fail: '🔴', done: '🟢', skip: '⚪️', closed: '⚪️' };
  var SAY = {
    open: '確認待ち',
    fail: 'まだ反映していません。',
    done: '台帳に反映しました',
    already: '台帳に反映しています',
    skip: '登録せずに片づけました',
    closed: '片づけました。'
  };
  var SEP = ':';
  // まだの行を薄い黄色にする条件（右端の控えを見る）
  var WAIT_COLOR = '#fff8e1';
  // 元の予約が台帳にない取消の、理由の言葉。台帳の側（YLedger.apply）と下の cancelWithoutOriginal が同じ言葉を使う
  var CANCEL_NO_ORIGINAL = '取消の元の予約が台帳にない';
  // 中身が台帳と同じ変更の通知の、理由の言葉。YFlow.decide と下の sameAsLedger が同じ言葉を使う
  var SAME_AS_LEDGER = '変更の通知だが台帳と同じ内容';

  function text(v) { return String(v === null || v === undefined ? '' : v); }

  /** 「2026-12-03 07:35:12」を「12/3 7:35」にする。読めなければ空 */
  function shortTime(s) {
    var m = /^\d{4}-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(text(s));
    return m ? Number(m[1]) + '/' + Number(m[2]) + ' ' + Number(m[3]) + ':' + m[4] : '';
  }

  /** ランプの文。note は直す所や中身、at は「12/3 7:35」の形の時刻（台帳に反映した・登録せずに片づけた、のとき） */
  function stateText(code, note, at) {
    var n = text(note).trim();
    var when = at ? '（' + at + '）' : '';
    if (code === 'fail' || code === 'closed') return LAMP[code] + ' ' + SAY[code] + n;
    if (code === 'done' || code === 'skip') return LAMP[code] + ' ' + SAY[code] + when + (n ? '\n' + n : '');
    if (code === 'already') return LAMP.done + ' ' + SAY.already + (n ? '\n' + n : '');
    return LAMP.open + ' ' + SAY.open + (n ? '\n' + n : '');
  }

  /** シートに書く2つの値（ランプの文と、右端の控え）。'already'（もう台帳にある）は、片づいた（done）と同じに扱う */
  function stateFields(code, note, at) {
    var s = stateText(code, note, at);
    return { state: s, stateKeep: (code === 'already' ? 'done' : code) + SEP + s };
  }

  /** いまの文の1行目を残して、2行目からを note にする（片づいた行に一言を添えるとき） */
  function addNote(code, current, note) {
    var s = text(current).split('\n')[0] + '\n' + text(note).trim();
    return { state: s, stateKeep: code + SEP + s };
  }

  /**
   * 控えを読む。返り値: {code, text, kept（控えが読めたか）}
   * 控えが読めないとき（人が消したなど）は、ランプの色から判断する。それも分からなければ確認待ちにする
   * （片づいたことにすると、予約が見えなくなるため）
   */
  function readKeep(keep, state) {
    var k = text(keep);
    var i = k.indexOf(SEP);
    if (i > 0 && LAMP[k.slice(0, i)]) return { code: k.slice(0, i), text: k.slice(i + 1), kept: true };
    var s = text(state);
    var code = s.indexOf(LAMP.done) === 0 ? 'done' : s.indexOf(LAMP.fail) === 0 ? 'fail'
      : s.charAt(0) === LAMP.skip.charAt(0) ? (s.indexOf(SAY.skip) >= 0 ? 'skip' : 'closed') : 'open';
    return { code: code, text: code === 'open' ? stateText('open') : s, kept: false };
  }

  /** 片づいた行か（台帳に反映した・登録せずに片づけた・アプリが片づけた） */
  function isDone(code) { return code === 'done' || code === 'skip' || code === 'closed'; }

  /**
   * まだ人を待っている行か。
   * ✓（これで登録・登録せずに片づける）が付いた行は、次の回でアプリが片づけるので出さない
   */
  function waiting(rv) { return !rv.done && !rv.register && !rv.dismiss; }

  /**
   * 元の予約が台帳にない取消の行か（仕組みを入れる前に受けた予約の取消など）。
   * 「種類」が取消で、理由がその言葉のときだけ。人が「種類」を新規に直せば、ふつうの行に戻る
   */
  function cancelWithoutOriginal(rv) {
    return text(rv.kind).trim() === '取消' && text(rv.reason).indexOf(CANCEL_NO_ORIGINAL) >= 0;
  }

  /**
   * 部屋を押さえておく行か。カレンダーの灰色の仮の予定・空きの「確認中」・稼働表は、この行だけを出す。
   * 元の予約が台帳にない取消は、取り消されて空いた部屋なので押さえない（12/6）。中身が台帳と同じ変更も押さえない（下の sameAsLedger）。
   * 行は「要確認」シートに残り、【要確認】の件数と知らせのメールには出る
   */
  function holds(rv) { return waiting(rv) && !cancelWithoutOriginal(rv) && !sameAsLedger(rv); }

  /**
   * 中身が台帳と同じ変更の通知の行か。予約はもう台帳にあってカレンダーにも出ているので、仮の予定は出さない
   * （出すと同じ泊まりの予定が2つになる。12/6 作り物の3か月分で見つけた手間）。行は残り、人が確かめる
   */
  function sameAsLedger(rv) {
    return text(rv.kind).trim() === '変更' && text(rv.reason).indexOf(SAME_AS_LEDGER) >= 0;
  }

  /** 台帳に反映した中身の一言。新しい予約が1部屋なら、何も添えない */
  function appliedNote(ap) {
    var n = (ap.ops || []).length;
    if (ap.result === 'insert') return n >= 2 ? n + '部屋分の予約を入れました' : '';
    if (ap.result === 'update') return '前からある予約を直しました';
    if (ap.result === 'cancel') return n >= 2 ? n + '部屋分の予約を取り消しました' : '予約を取り消しました';
    return '';
  }

  /** 台帳に足さなくてよかったとき（もう同じ内容が入っている）の一言 */
  function alreadyNote(kind) {
    if (kind === 'cancel') return 'もう取り消してある予約なので、何も変えていません';
    if (kind === 'change') return '台帳と同じ内容なので、何も変えていません';
    return '同じ予約がもう台帳に入っているので、足していません';
  }

  /**
   * 元のメールを読み直したとき、前の行に残す文。result は読み直した結果（済み・要確認・対象外・読み飛ばし）。
   * 返り値: {code, note}
   */
  function reread(result, before) {
    var b = text(before).trim();
    if (result === '済み') return { code: 'done', note: b + 'メールを読み直しました' };
    var why = {
      '要確認': 'メールを読み直したので、新しい行で確かめてください',
      '対象外': 'メールを読み直したら、予約のメールではありませんでした',
      '読み飛ばし': 'メールを読み直したら、台帳と同じ内容でした'
    }[result] || 'メールを読み直しました';
    return { code: 'closed', note: b + why };
  }

  /** 読んだ結果（処理ログの記号）を、画面で読む言葉にする。trial は「過去のメールで試す（台帳に書かない）」のとき */
  function resultJa(result, trial) {
    return result === '済み' ? (trial ? '自動で読めた' : '台帳に反映') : String(result);
  }

  /**
   * 前の版の行（「済み」の✓と「結果」の文）を、新しい形にする。
   * 返り値: {code, note}
   */
  function fromOld(done, result) {
    var n = oldWords(text(result).trim());
    if (done) {
      var rr = /^読み直した結果: (済み|要確認|対象外|読み飛ばし)/.exec(n);
      if (rr) return reread(rr[1], '');
      var m = /^(.*別名に足しました。)?登録しました(?:（.*）)?$/.exec(n);
      if (m) return { code: 'done', note: m[1] || '' };
      return { code: 'closed', note: n };
    }
    return n ? { code: 'fail', note: n.replace(/^(.*別名に足しました。)?(?:直してください|登録できませんでした): /, '$1') } : { code: 'open', note: '' };
  }

  /** 前の版が書いた理由や結果の言葉を、新しい欄の名前にする */
  function oldWords(s) {
    return text(s)
      .replace(/部屋番号の欄に/g, '「' + W.room + '」の欄に')
      .replace(/「済み」に✓/g, '「' + W.dismiss + '」に✓');
  }

  return {
    W: W, OLD: OLD, LAMP: LAMP, SAY: SAY, SEP: SEP, WAIT_COLOR: WAIT_COLOR, CANCEL_NO_ORIGINAL: CANCEL_NO_ORIGINAL, SAME_AS_LEDGER: SAME_AS_LEDGER,
    shortTime: shortTime, stateText: stateText, stateFields: stateFields, addNote: addNote, readKeep: readKeep,
    isDone: isDone, waiting: waiting, cancelWithoutOriginal: cancelWithoutOriginal, sameAsLedger: sameAsLedger, holds: holds, appliedNote: appliedNote, alreadyNote: alreadyNote, reread: reread, resultJa: resultJa,
    fromOld: fromOld, oldWords: oldWords
  };
})();
