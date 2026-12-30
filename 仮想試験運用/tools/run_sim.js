#!/usr/bin/env node
/**
 * 仮想試験運用: 偽物の Gmail・シート・カレンダー・Gemini と時計をつなぎ、12/1〜1/31 を1日ずつ進めて流す。
 * 5分おきの回・夜2時の点検・朝6時の一覧（月曜は稼働表つき）を毎日回し、フォームは宿の方の役で入れ、
 * 【要確認】は宿の方の役が 9時と17時に見て直し、✓を付ける。
 * 毎朝（一覧を送った直後）と毎晩、台帳・カレンダー・毎朝の一覧の数を正解（dummy/answers_kasou.json）と比べる。
 *
 *   node 仮想試験運用/tools/run_sim.js                 … 理想の AI の答え（dummy/reads_kasou.json）で
 *   READS=recorded node 仮想試験運用/tools/run_sim.js  … 本物の Gemini の答え（dummy/recorded_kasou/）で
 *   TZ=UTC node ...                               … 世界標準時のパソコンでも同じになるか
 *   VAGUE_ONE='ヴィラ=朝霧' node ...                … 「この名前を別名に足す」を、その言葉で1回だけ押す（その部屋の行が最初に出たとき）。
 *                                                   前の版と並べて、1回の押し間違いがどこまで広がるかを見る。RUN_NAME で結果の名前を変える
 *   PLUS=tsuika node ...                           … 「追加の形」（dummy/*_tsuika。gen_tsuika.js）を重ねて流す。もとの組の流れ（打ち方の順番）は変えない
 *   SET=tsuika node ...                            … 追加の形だけを流す（6日分。20秒ほど）
 *   SET=dantai node ...                            … 団体の組（gen_dantai.js。旅行会社の団体をフォームで入れる。6日分。12/9 夜）
 *   SET=kasou3 URIAGE=A_1201 node ...              … 売上の仮想試験運用（12/10）。3か月分に、売上の筋書き（dummy/uriage/sujigaki.json）を重ねて 3/13 0:00 まで流す。
 *   SET=kasou3 URIAGE=B_1217 node ...                 予約者一覧をその時刻にフォルダへ入れ、フォームに料金を入れ、毎朝のメールの売上の段と画面を
 *                                                   正解（dummy/uriage/answers_uriage.json）と比べる。B は 12/17 21:00 に入れた形（それより前のフォームは送らない）。
 *                                                   結果は uriage_A_1201.json と .md（道具は 仮想試験運用/tools/sales_sim.js）。URIAGE のないときは今までと同じ
 *   SET=watasu node ...                            … この一式に入れていない3か月分（gen_sankagetsu.js SET=watasu。入れた時刻（初めは 12/17 20:20）〜3/17 0:00。12/12）
 *   SET=watasu URIAGE=W_1217 node ...              … それに売上の筋書き（dummy/uriage/watasu/）を重ねる。予約の側も流しの終わりまで採点に数える
 *   SALES_ON='YYYY-MM-DD HH:MM'                       「月のまとめに売上を出す」をその時刻に「はい」にする（それまでは「いいえ」）。売上を重ねる流しは
 *                                                   筋書きの salesOnAt を使う（gen_uriage.js を同じ SALES_ON で作る）
 *   FIX_FROM='YYYY-MM-DD HH:MM'                       宿の方の役がその時刻まで【要確認】をさわらない（正解の直す時刻もそれに合わせる）
 *
 * 12/6 に足した採点の見る所（どの組でも見る）:
 *   氏名（台帳の名前が正解と同じか）・部屋の名前（台帳の「部屋」とカレンダーの題が部屋番号と合うか）・行のない仮の予定・
 *   毎朝の紙（重なりの枠の件数・今日チェックインの方のお名前・「様様」）・【要確認】の理由の種類・AI に渡す文に伏せるはずの文字が残っていないか・
 *   話して入れた電話番号が読めずに残ったもの
 * 12/6 の昼に足した見る所: 仮の予定を出さないのが正解の行（正解の noProvisional。元の予約が台帳にない取消）に仮の予定が出ていないか・
 *   その行の知らせのメールに「仮の予定は出していません」と書いてあるか
 *
 * 結果: 仮想試験運用/node_run/<名前>.json と .md（名前は READS と TZ から）
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const { loadGas } = require(path.join(ROOT, 'test', 'load_gas.js'));
const { readDummyMails } = require(path.join(ROOT, 'tools', 'bundle.js'));
const { makeServices, installClock } = require(path.join(ROOT, 'test', 'fakes.js'));
const RV = require(path.join(__dirname, 'review_cols.js'));
const CLEAN_CHECK = require(path.join(__dirname, 'clean_check.js'));

const SET = process.env.SET || 'kasou';
console.error('流しています（2か月分で4〜7分。終わるまで何も出ません）');
// 追加の形（PLUS=tsuika）: もとの組に、別の組のメール・正解・宿の方の役の手直しを重ねる
const PLUS = process.env.PLUS || '';
const readJson = (name) => JSON.parse(fs.readFileSync(path.join(ROOT, 'dummy', name), 'utf8'));
const ANS = readJson('answers_' + SET + '.json');
if (PLUS) {
  const P = readJson('answers_' + PLUS + '.json');
  if ((P.forms || []).length) throw new Error('重ねる組にフォームの回答は入れられない（もとの組の送る順番が変わるため）');
  ANS.mails = ANS.mails.concat(P.mails);
  ANS.ops = (ANS.ops || []).concat(P.ops || []);
}
const READ_MODE = process.env.READS === 'recorded' ? 'recorded' : 'ideal';
// 止めてみる: STOP=ai503（AI 側の不調が12時間）・model404（モデル名の誤りが12時間）・pause（パスワードの変更などで自動の実行が2日半止まる）
const STOP = process.env.STOP || '';
// 売上の仮想試験運用（URIAGE=A_1201・B_1217。3か月分に重ねる）
const URIAGE = process.env.URIAGE || '';
// 12/12: 渡す版の3か月分（SET=watasu）には、売上の筋書き W_1217 を重ねる（dummy/uriage/watasu/。gen_uriage.js を SET=watasu で回して作る。
//        ほかの置き場の筋書きで流すときは URIAGE_DIR=<フォルダ>。そのときは結果を今の名前に上書きしないよう RUN_NAME を付ける）
const URIAGE_W = SET === 'watasu';
if (URIAGE && SET !== 'kasou3' && !URIAGE_W) throw new Error('URIAGE は SET=kasou3 か SET=watasu と一緒に使う（売上の筋書きは3か月分に重ねて作った）');
if (URIAGE && URIAGE_W !== /^W_/.test(URIAGE)) throw new Error('SET=watasu の売上の筋書きは W_1217（kasou3 は A_1201・B_1217）');
if (process.env.URIAGE_DIR && !process.env.RUN_NAME) throw new Error('URIAGE_DIR のときは RUN_NAME も付ける（今の結果に上書きしないため）');
// 「月のまとめに売上を出す」を途中で「はい」にする時刻（9章 12/12 の注。本物で途中から「はい」にしたら、同じ日にする）。
// 売上を重ねる流しは筋書きの salesOnAt（gen_uriage.js の SALES_ON）。重ねない流しは SALES_ON='YYYY-MM-DD HH:MM'。空なら入れたときから「はい」
const SALES_ON = process.env.SALES_ON || '';
// 宿の方の役が【要確認】を見始める時刻（FIX_FROM='YYYY-MM-DD HH:MM'。空なら入れたときから。「2週間さわらない」を試す流しに使う）
const FIX_FROM = process.env.FIX_FROM || '';
const RUN_NAME = (process.env.RUN_NAME || (URIAGE ? 'uriage_' + URIAGE + (READ_MODE === 'ideal' ? '' : '_' + READ_MODE) : (SET === 'kasou' ? '' : SET + '_') + READ_MODE + (PLUS ? '+' + PLUS : ''))) + (STOP ? '_stop-' + STOP : '') + (process.env.TZ ? '_' + process.env.TZ.replace(/\W/g, '') : '') +
  (process.env.HOL_LIST === 'none' ? '_holnone' : '') + (process.env.RUN_NAME ? '' : (SALES_ON && !URIAGE ? '_saleson' + SALES_ON.replace(/\D/g, '').slice(0, 8) : '') + (FIX_FROM ? '_fixfrom' + FIX_FROM.replace(/\D/g, '').slice(0, 8) : ''));
const OUT_DIR = path.join(ROOT, '仮想試験運用', 'node_run');

// ---------- 時刻 ----------
function jst(s) {
  const [d, t] = s.split(' ');
  const [y, m, dd] = d.split('-').map(Number);
  const [hh, mi, ss] = (t || '00:00').split(':').map(Number);
  return Date.UTC(y, m - 1, dd, hh - 9, mi, ss || 0);
}
const MIN = 60000;
function fmt(ms) {
  const x = new Date(ms + 9 * 3600000);
  return x.toISOString().slice(0, 16).replace('T', ' ');
}
const ymdOf = (ms) => fmt(ms).slice(0, 10);
const addDays = (ymd, n) => new Date(Date.UTC(...ymd.split('-').map((v, i) => (i === 1 ? v - 1 : +v))) + n * 864e5).toISOString().slice(0, 10);

// ---------- AI の答え ----------
const IDEAL_FALLBACK = [];
function loadReads() {
  let out = {};
  if (READ_MODE === 'ideal') out = readJson('reads_' + SET + '.json');
  else {
    const dir = path.join(ROOT, 'dummy', 'recorded_' + SET);
    // 録った答えはファイル名で引く。記録の本文の指紋（live_read.js が 12/9 から書く）が今のメールと違えば、書き換える前の本文を読んだ答えなので止める。
    // 指紋のない古い記録はそのまま使う
    const sha = (body) => require('crypto').createHash('sha256').update(String(body)).digest('hex');
    const bodyOf = {};
    readDummyMails(SET).forEach((m) => { bodyOf[m.file] = m.body; });
    const stale = [];
    fs.readdirSync(dir).filter((f) => f.endsWith('.json')).forEach((f) => {
      const rec = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      if (rec.bodySha256 && rec.file in bodyOf && rec.bodySha256 !== sha(bodyOf[rec.file])) stale.push(rec.file);
      out[rec.file] = rec.runs.map((r) => r.data);  // 2回読んだ答えを、1回目・2回目の順に返す
    });
    if (stale.length) {
      throw new Error('録った答えの本文の指紋が今のメールと違う ' + stale.length + '通: ' + stale.join('・') + '（メールを書き換えたあとに読み直していない）。' +
        'SET=' + SET + ' node 仮想試験運用/tools/live_read.js で読み直してください（指紋の違う記録は読み直して上書きする）');
    }
    // 本物の AI でまだ読めていないメール（無料枠の1日500回に当たった、など）は、理想の答えで補って名前を控える（12/6 3か月分）
    const ideal = fs.existsSync(path.join(ROOT, 'dummy', 'reads_' + SET + '.json')) ? readJson('reads_' + SET + '.json') : {};
    // 「読まない」が正解のメール（入れた時刻の24時間より前。仕組みが AI に渡さない）は録らないので、補った数に入れない（12/12 の見直し）
    const notRead = new Set(ANS.mails.filter((a) => a.expect === '読まない').map((a) => a.file));
    Object.keys(ideal).forEach((f) => { if (!(f in out)) { out[f] = ideal[f]; if (!notRead.has(f)) IDEAL_FALLBACK.push(f); } });
  }
  // 重ねる組には本物の AI の答えを取っていないので、どちらの読み方でも理想の答えを使う
  if (PLUS) Object.assign(out, readJson('reads_' + PLUS + '.json'));
  return out;
}
const READS = loadReads();
const MAILS = readDummyMails(SET).concat(PLUS ? readDummyMails(PLUS) : []).map((m) => Object.assign({}, m, { id: m.file, date: jst(m.date) }));
const ANS_OF = {};
ANS.mails.forEach((a) => { ANS_OF[a.file] = a; });

// 本物の Gmail と同じく、件名が同じメールは1つのスレッドに入る。どのメールの AI の読みかは、仕組みが AI を呼ぶ前に必ず通る
// YGmail.toMail で控えたメールの ID（= ファイルの名前。src/gas_main.js:203・src/gas_match.js:118）で決める（下の CUR_FILE。12/12 の見直し）。
// 同じ通知の2通目は AI に渡す文が1通目とバイト単位で同じなので、本文で見分けると1通目の答えを使い回し、録った2通目の答えが使われなかった。
// 控えたメールの件名が AI に渡す文の件名と違うとき（初期設定の ping など）だけ、前のとおり件名と本文で見分ける
let CUR_FILE = null;
function tokens(s) { return String(s).replace(/<[^>]+>/g, ' ').split(/[\s　：:、,。()（）【】\[\]<>|━-]+/).filter((t) => t.length >= 4); }
const MAIL_TOKENS = {};
MAILS.forEach((m) => { MAIL_TOKENS[m.file] = tokens(m.body); });
const MAIL_OF = {};
MAILS.forEach((m) => { if (!(m.file in MAIL_OF)) MAIL_OF[m.file] = m; });
const callCount = {};
function findMail(input) {
  const m = /件名: (.*)/.exec(input || '');
  const subject = m ? m[1].trim() : '';
  let cands = MAILS.filter((x) => x.subject === subject);
  if (!cands.length) return null;
  if (cands.length === 1) return cands[0];
  let best = null, bestScore = -1;
  cands.forEach((c) => {
    const score = MAIL_TOKENS[c.file].filter((t) => input.indexOf(t) >= 0).length / Math.max(1, MAIL_TOKENS[c.file].length);
    if (score > bestScore + 1e-9) { best = c; bestScore = score; }
  });
  return best;
}

// ---------- つなぐ ----------
// 正解の json に sim（流し方）があればそれを使う（本物の環境の組 honmono。12/2〜12/4 を2日で流す）。なければ 12/1〜1/31
const SIM = ANS.sim || null;
const SALES = URIAGE ? require(path.join(__dirname, 'sales_sim.js')).create(Object.assign({ run: URIAGE, root: ROOT, jst, fmt }, URIAGE_W ? { dir: process.env.URIAGE_DIR ? path.resolve(process.env.URIAGE_DIR) : path.join(ROOT, 'dummy', 'uriage', 'watasu') } : {})) : null;
// 渡す版: 売上の筋書きの「入れた時刻」と3か月分の入れた時刻が同じか（違えば、どちらかを作り直す）
if (SALES && URIAGE_W && SALES.setupMs !== jst(SIM.now0)) throw new Error('売上の筋書きの入れた時刻 ' + SALES.setup + ' と、3か月分の入れた時刻 ' + SIM.now0 + ' が違う');
// 売上を出す設定を「はい」にする時刻（ms。null は入れたときから「はい」）
const SALES_ON_MS = (() => {
  const fromSuji = SALES && SALES.salesOnMs && SALES.salesOnMs > SALES.setupMs ? SALES.salesOnMs : null;
  const fromEnv = SALES_ON ? jst(SALES_ON) : null;
  if (SALES && SALES_ON && fromEnv !== (fromSuji || SALES.setupMs)) throw new Error('SALES_ON（' + SALES_ON + '）と売上の筋書きの salesOnAt が違う。gen_uriage.js を同じ SALES_ON で作り直す');
  return fromSuji || fromEnv;
})();
// 売上の流しは、正解の「入れた時刻」から始める（A は 11/30 22:00 で今の3か月分と同じ。B は 12/17 21:00）
let now = SALES ? SALES.setupMs : jst(SIM ? SIM.now0 : '2026-11-30 22:00');
const svc = makeServices({ clock: () => now, mails: MAILS, readsBySubject: {} });
const fetchLog = [];
// AI に渡す文に、伏せるはずの文字（正解の secrets。お客様の電話番号・住所・メールアドレス）が残っていたら控える
const leaks = [];
let aiFailCode = 0;  // 止めてみるときに使う（503・404）
const fakeFetch = svc.globals.UrlFetchApp.fetch;
svc.globals.UrlFetchApp = {
  fetch: (url, params) => {
    // ドライブの中身（予約者一覧）は偽物のドライブへ回す（fakes.js の UrlFetchApp と同じ）
    if (/^https:\/\/www\.googleapis\.com\/drive\/v3\/files\//.test(String(url))) return fakeFetch(url, params);
    if (url.indexOf('/export?') >= 0) {
      return { getResponseCode: () => 200, getContentText: () => '%PDF', getHeaders: () => ({ 'Content-Type': 'application/pdf' }),
        getBlob: () => ({ name: '', setName(n) { this.name = n; return this; } }) };
    }
    const req = JSON.parse(params.payload);
    const cur = CUR_FILE ? MAIL_OF[CUR_FILE] : null;
    const subj = /件名: (.*)/.exec(req.input || '');
    const mail = cur && subj && subj[1].trim() === cur.subject ? cur : findMail(req.input);
    ((mail && ANS_OF[mail.file] && ANS_OF[mail.file].secrets) || []).forEach((sec) => {
      if (String(req.input).indexOf(sec) >= 0 && !leaks.some((l) => l.file === mail.file && l.secret === sec)) leaks.push({ file: mail.file, secret: sec });
    });
    if (aiFailCode) {
      return { getResponseCode: () => aiFailCode, getContentText: () => '{"error":{"message":"stopped for the test"}}', getHeaders: () => ({}) };
    }
    let out = {};
    if (mail) {
      const r = READS[mail.file];
      callCount[mail.file] = (callCount[mail.file] || 0) + 1;
      if (Array.isArray(r)) out = r[(callCount[mail.file] - 1) % r.length];
      else if (r) out = r;
      fetchLog.push(mail.file);
    }
    return { getResponseCode: () => 200, getHeaders: () => ({ 'Content-Type': 'application/json' }),
      getContentText: () => JSON.stringify({ id: 'v1_x', status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify(out) }] }],
        usage: { total_input_tokens: 1500, total_output_tokens: 260, total_thought_tokens: 0, total_tokens: 1760 } }) };
  }
};
// 日本の祝日（12/1〜3/31 の分）
const HOL = [['2027-01-01', '元日'], ['2027-01-11', '成人の日'], ['2027-02-11', '建国記念の日'], ['2027-02-23', '天皇誕生日'], ['2027-03-21', '春分の日'], ['2027-03-22', '振替休日']];
const holCal = svc.calendar.cals['ja.japanese#holiday@group.v.calendar.google.com'];
svc.calendar.events.filter((e) => e.calId === holCal.id && e.title === '（テスト用の祝日）').forEach((e) => { e.deleted = true; });
HOL.forEach(([d, t]) => { if (d !== '2027-01-01' && d !== '2027-01-11') holCal.createAllDayEvent(t, new Date(jst(d + ' 00:00')), new Date(jst(addDays(d, 1) + ' 00:00')), { description: '祝日' }); });
// Google の「日本の祝日」には祭日も入っている（12/7 に公開のカレンダーで確かめた。説明が「祭日」で始まる）。仕組みが祝日に数えないかを見る
const SAIJITSU = [['2026-12-25', 'クリスマス'], ['2026-12-31', '大晦日'], ['2027-01-02', '銀行休業日'], ['2027-01-03', '銀行休業日'], ['2027-02-03', '節分'], ['2027-03-03', '雛祭り']];
SAIJITSU.forEach(([d, t]) => holCal.createAllDayEvent(t, new Date(jst(d + ' 00:00')), new Date(jst(addDays(d, 1) + ' 00:00')),
  { description: '祭日\n祭日を非表示にするには、Google カレンダーの [設定] > [日本の祝日] に移動してください' }));
// 国の祝日（月のまとめの正解に使う。fakes.js の 11/23・1/1・1/11 と、上の HOL。12/23 のテスト用は消した）
const NATIONAL_HOL = new Set(['2026-11-03', '2026-11-23'].concat(HOL.map(([d]) => d)));
// HOL_LIST=none: カレンダーの一覧に「日本の祝日」が入っていないアカウントの形で始める（12/7。仕組みが一覧に足してから読むかを見る。
// 本物の Google は、一覧にない公開のカレンダーを ID で読んでも何も返さない）
const HOL_LIST_NONE = process.env.HOL_LIST === 'none';
if (HOL_LIST_NONE) svc.calendar.unsubscribeHoliday();

const _send = svc.globals.GmailApp.sendEmail;
svc.globals.GmailApp.sendEmail = (to, subject, body, opts) => { _send(to, subject, body, opts); svc.gmail.sent[svc.gmail.sent.length - 1].at = fmt(now); };
const ctx = loadGas(svc.globals);
// AI に渡す文がどのメールの物かを控える（上の CUR_FILE）。1通を2回読むときも、2回とも同じ toMail のあとに呼ばれる
const _toMail = ctx.YGmail.toMail;
ctx.YGmail.toMail = (m) => { CUR_FILE = m.getId(); return _toMail(m); };
installClock(ctx, () => now);
ctx.YSheets.ensureAll('owner@example.com');
ctx.YSheets.setSetting('予約カレンダーID', 'cal-1');
ctx.YSheets.setSetting('試作モード', 'いいえ');
if (SALES_ON_MS) ctx.YSheets.setSetting('月のまとめに売上を出す', 'いいえ');   // 途中で「はい」にする流し（下の回の中で戻す）
ctx.YGemini.setApiKey('test-key');
svc.script.SETUP_AT = String(now);
// 売上: 初期設定（setupAll）と同じに、予約者一覧のフォルダを作る
if (SALES) SALES.attach(ctx, svc);
// 仕組みを入れた日（月のまとめの正解で使う。入れた月は入れた日から数え、入れる前の月は出さない。12/7 夜）
const SINCE = fmt(now).slice(0, 10);

const sheet = (name) => svc.ss.getSheetByName(name);
const table = (name) => sheet(name).table();

// ---------- 正解の時間の流れ ----------
const ROOMS = ANS.rooms;
const roomName = (id) => (ROOMS.find((r) => r.id === id) || {}).name;
/** 宿の方の役が【要確認】を見る時刻（9時と17時。開いてから10分より後の最初の回） */
const FIX_FROM_MS = FIX_FROM ? jst(FIX_FROM) : 0;
function fixTime(openMs) {
  let d = ymdOf(Math.max(openMs, FIX_FROM_MS));
  for (let i = 0; i < 3; i++) {
    for (const h of ['09:00', '17:00']) {
      const t = jst(addDays(d, i) + ' ' + h);
      if (t > openMs + 10 * MIN && t >= FIX_FROM_MS) return t;
    }
  }
  throw new Error('fixTime');
}
const RUN_GAP = 5 * MIN;
// 流し始めの時刻と、入れたあとの最初の5分おきの回（下の回の進め方と同じ）
const NOW0 = now;
const FIRST_TICK = Math.ceil((NOW0 + 1) / RUN_GAP) * RUN_GAP;
/** 正解の出来事: {at（ms）, op: set|del|openReview|closeReview, bid, truth, src} */
const timeline = [];
const mailAns = ANS.mails;
const newAt = {};
mailAns.forEach((a) => { if (a.kind === 'new' && a.expect !== '読み飛ばし') newAt[a.bid] = jst(a.at); });
mailAns.forEach((a) => {
  const at = jst(a.at);
  if (a.expect === '登録') {
    let eff = at;
    if (a.early) eff = Math.max(at, newAt[a.bid]) + 65 * MIN;
    if (a.kind === 'cancel') timeline.push({ at: eff, op: 'del', bid: a.bid, src: a.file });
    else timeline.push({ at: eff, op: 'set', bid: a.bid, truth: a.truth, src: a.file });
  } else if (a.expect === '要確認') {
    // 待つ時間は、仕組みがそのメールを初めて見た時刻（firstSeen。src/gas_main.js:204）から数える。
    // 入れる直前24時間に届いたメールは、入れたあとの最初の回（FIRST_TICK）に初めて見る（12/12 の見直し。それより後のメールは、届いた次の回）
    const seen = a.waitHours && at < NOW0 && at >= NOW0 - 24 * 60 * MIN ? FIRST_TICK : null;
    const open = seen !== null ? seen + a.waitHours * 60 * MIN : at + (a.waitHours ? a.waitHours * 60 * MIN + RUN_GAP : 0);
    const fix = fixTime(open);
    a._open = open; a._fix = fix;
    timeline.push({ at: open, op: 'openReview', src: a.file, prov: a.provisional });
    timeline.push({ at: fix + 1, op: 'closeReview', src: a.file });
    // 正解に予約のない行（元の予約が台帳にない取消）は、片づいても台帳は変わらない
    if (a.truth) timeline.push({ at: fix + 1, op: 'set', bid: a.bid, truth: a.truth, src: a.file });
  }
});
// 止まっている予約の積み上がりをまとめる（src/core_flow.js の supersede。12/6）:
// 元の予約が台帳になく【要確認】で人を待っている予約に、変更・取消のメールが届いたら、待たずに新しい行1つにまとめ、前の行は片づける。
// 正解: 前の行はそのメールの時刻で閉じ、前の行の予約は入らない（新しい行の正解が入る）
mailAns.forEach((b) => {
  if (b.expect !== '要確認' || (b.kind !== 'change' && b.kind !== 'cancel') || !b.bid) return;
  const at = jst(b.at);
  const last = timeline.filter((e) => e.bid === b.bid && (e.op === 'set' || e.op === 'del') && e.at <= at).sort((x, y) => x.at - y.at).pop();
  if (last && last.op === 'set') return;  // 台帳にある予約なら、前の行は残る
  const before = mailAns.filter((a) => a !== b && a.bid === b.bid && a.expect === '要確認' && (a.kind === 'new' || a.kind === 'change') && a._open <= at && at <= a._fix);
  if (!before.length) return;
  before.forEach((a) => {
    for (let i = timeline.length - 1; i >= 0; i--) {
      const e = timeline[i];
      if (e.src !== a.file) continue;
      if (e.op === 'closeReview') e.at = at;
      else if (e.op === 'set') timeline.splice(i, 1);
    }
    a._supersededBy = b.file;
  });
  if (b._open !== at) {  // 待っていたメールも、待たずにすぐ行になる
    const fix = fixTime(at);
    timeline.forEach((e) => {
      if (e.src !== b.file) return;
      if (e.op === 'openReview') e.at = at; else e.at = fix + 1;
    });
    b._open = at; b._fix = fix;
    b._noWait = true;   // 待たずに行になった（下の「待つ時間の数え始め」の見る所に入れない）
  }
});
const formAns = ANS.forms.map((f) => {
  const r = f.resp;
  const at = typeof r.at === 'object' ? jst(r.at.base) + Math.round(r.at.sec * 1000) : jst(r.at);
  return Object.assign({}, f, { atMs: at });
}).filter((f) => !SALES || SALES.formAllowed(f.atMs));  // 売上の B: 入れる前に受けた電話などは、フォームに入っていない
formAns.forEach((f) => {
  if (f.ans.expect !== '登録') return;
  // 団体の1部屋だけの取消（12/9 夜。正解の truth は残る部屋）は、予約ごと消さずに残る部屋の形にする
  if (f.ans.kind === 'cancel' && !f.ans.truth) timeline.push({ at: f.atMs, op: 'del', bid: f.ans.bid, src: f.id });
  else timeline.push({ at: f.atMs, op: 'set', bid: f.ans.bid, truth: f.ans.truth, src: f.id });
});
// 宿の方の役が台帳などを手で直す操作（正解の ops）。直した時刻から、正解もその形になる
const OPS = (ANS.ops || []).map((o) => Object.assign({}, o, { atMs: jst(o.at) })).sort((a, b) => a.atMs - b.atMs);
OPS.forEach((o) => (o.after || []).forEach((x) => timeline.push({ at: o.atMs, op: 'set', bid: x.bid, truth: x.truth, src: 'op:' + o.do })));
timeline.sort((a, b) => a.at - b.at);

// 台帳の「氏名」の正解。予約ごとに、最初に入った名前（メールは書かれた名前。フォームは打った名前から、終わりの「様」「さま」を取ったもの）
const stripSama = (x) => String(x || '').trim().replace(/[\s　]*(様|さま)$/, '').trim() || String(x || '').trim();
// ひらがなとカタカナの違いは違いに数えない（12/12。本物の AI が「もりた けんいち」を1回だけ「モリタ ケンイチ」と書き、
// それだけで見比べ179回のうち167回が違いになった。宿にとっては同じお名前。仕組みは AI が書いたとおりに台帳に入れる）
const normName = (x) => String(x || '').normalize('NFKC').replace(/[\s　]/g, '').toLowerCase()
  .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
const guestOf = {};
mailAns.filter((a) => a.truth && a.bid).map((a) => ({ at: jst(a.at), bid: a.bid, guest: a.truth.guest }))
  .concat(formAns.filter((f) => f.ans.kind === 'new' && f.ans.truth).map((f) => ({ at: f.atMs, bid: f.ans.bid, guest: stripSama(f.ans.nameEntered !== undefined ? f.ans.nameEntered : f.resp.name) })))
  .sort((a, b) => a.at - b.at).forEach((x) => { if (!(x.bid in guestOf)) guestOf[x.bid] = x.guest; });
const guestWant = (bid, tr) => {
  const g = guestOf[bid] !== undefined ? guestOf[bid] : tr.guest;
  return /^[（(]名前なし[）)]$/.test(String(g || '')) ? '' : g;  // 知らせに名前のないサイトは、台帳の氏名が空なのが正解
};

function expectedAt(t) {
  const act = {}, reviews = {};
  timeline.forEach((e) => {
    if (e.at > t) return;
    if (e.op === 'set') act[e.bid] = e.truth;
    else if (e.op === 'del') delete act[e.bid];
    else if (e.op === 'openReview') reviews[e.src] = e.prov;
    else if (e.op === 'closeReview') delete reviews[e.src];
  });
  return { act, reviews };
}
function tuplesOfExpected(exp) {
  const out = [];
  Object.values(exp.act).forEach((tr) => tr.rooms.forEach((r) => out.push(r.id + '|' + tr.checkin + '|' + tr.checkout)));
  return out.sort();
}
function ledgerRows() {
  return table('台帳').filter((r) => r['予約キー'] && r['状態'] !== '取消');
}
function tuplesOfLedger() {
  return ledgerRows().map((r) => r['部屋番号'] + '|' + r['チェックイン日'] + '|' + r['チェックアウト日']).sort();
}
function diffMulti(a, b) {
  const cnt = {};
  a.forEach((x) => { cnt[x] = (cnt[x] || 0) + 1; });
  b.forEach((x) => { cnt[x] = (cnt[x] || 0) - 1; });
  const missing = [], extra = [];
  Object.keys(cnt).forEach((k) => { for (let i = 0; i < cnt[k]; i++) missing.push(k); for (let i = 0; i < -cnt[k]; i++) extra.push(k); });
  return { missing, extra };
}
function rowsOfExpected(exp) {
  const out = [];
  Object.values(exp.act).forEach((tr) => tr.rooms.forEach((r) => out.push({ roomId: r.id, checkin: tr.checkin, checkout: tr.checkout, people: r.adults + r.children, bf: tr.breakfast === 'あり' })));
  return out;
}
function expectedMorning(exp, today) {
  const rows = rowsOfExpected(exp);
  const yest = addDays(today, -1);
  const stay = (night) => rows.filter((r) => r.checkin <= night && night < r.checkout);
  const booked = new Set();
  stay(today).forEach((r) => booked.add(r.roomId));
  let floating = 0;
  Object.values(exp.reviews).forEach((p) => {
    if (!p) return;
    if (p.checkin <= today && today < p.checkout) { if (p.floating) floating += 1; else booked.add(p.room); }
  });
  return {
    inToday: rows.filter((r) => r.checkin === today).length,
    outToday: rows.filter((r) => r.checkout === today).length,
    bfToday: stay(yest).filter((r) => r.bf).reduce((s, r) => s + r.people, 0),
    bfTomorrow: stay(today).filter((r) => r.bf).reduce((s, r) => s + r.people, 0),
    inTomorrow: rows.filter((r) => r.checkin === addDays(today, 1)).length,
    booked: booked.size
  };
}
function parseMorning(text) {
  const g = (re) => { const m = re.exec(text); return m ? Number(m[1]) : null; };
  return {
    inToday: g(/■ チェックイン (\d+)組/), outToday: g(/■ チェックアウト (\d+)組/), bfToday: g(/■ 今朝の朝食 (\d+)人分/),
    bfTomorrow: g(/■ 明朝の朝食 (\d+)人分/), inTomorrow: g(/明日 \S+ のチェックイン (\d+)組/), booked: g(/予約 (\d+)\/\d+室/)
  };
}
// 毎月1日の朝の「先月のまとめ」の正解（12/7）。正解の予約から、同じ部屋・同じ夜を1つにして数える。土日祝は土・日・国の祝日の夜
// 先月が入れる前の月なら、月のまとめは出ない（正解は「どの欄もない」）
const NO_MONTH = { occupancy: null, weekend: null, weekday: null, rooms: null, note: false, from: null };
function expectedMonth(exp, today) {
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7));
  const ly = m === 1 ? y - 1 : y, lm = m === 1 ? 12 : m - 1;
  const first = ly + '-' + String(lm).padStart(2, '0') + '-01', end = today;
  const from = SINCE > first ? SINCE : first;
  if (from >= end) return NO_MONTH;
  const isOff = (d) => { const w = new Date(d + 'T00:00:00Z').getUTCDay(); return w === 0 || w === 6 || NATIONAL_HOL.has(d); };
  let days = 0, offDays = 0;
  for (let d = from; d < end; d = addDays(d, 1)) { days += 1; if (isOff(d)) offDays += 1; }
  const seen = new Set(), per = {};
  let total = 0, off = 0;
  rowsOfExpected(exp).forEach((r) => {
    for (let d = r.checkin > from ? r.checkin : from; d < r.checkout && d < end; d = addDays(d, 1)) {
      const k = r.roomId + '|' + d;
      if (seen.has(k)) continue;
      seen.add(k);
      per[r.roomId] = (per[r.roomId] || 0) + 1;
      total += 1;
      if (isOff(d)) off += 1;
    }
  });
  const pct = (n, cap) => (cap ? Math.round(n / cap * 1000) / 10 : 0);
  return {
    occupancy: String(pct(total, ROOMS.length * days)),
    weekend: String(pct(off, ROOMS.length * offDays)),
    weekday: String(pct(total - off, ROOMS.length * (days - offDays))),
    rooms: ROOMS.map((r) => r.name + ' ' + pct(per[r.id] || 0, days) + '%').join('・'),
    note: false,
    from: from > first ? Number(from.slice(5, 7)) + '/' + Number(from.slice(8, 10)) : null
  };
}
function parseMonth(text) {
  const g = (re) => { const x = re.exec(text); return x ? x[1] : null; };
  return {
    occupancy: g(/月のまとめ(?:（[^）]*）)?: 宿泊 \d+室泊・稼働率 ([\d.]+)%/), weekend: g(/\n  土日祝 ([\d.]+)%/), weekday: g(/\n  土日祝 [\d.]+%・平日 ([\d.]+)%/),
    rooms: g(/\n  棟ごと: (.+)/), note: /祝日が読めなかった/.test(text), from: g(/月のまとめ（(\d+\/\d+)から）/)
  };
}
function expectedAkiTitle(exp, ymd) {
  const rows = rowsOfExpected(exp);
  const stay = new Set(rows.filter((r) => r.checkin <= ymd && ymd < r.checkout).map((r) => r.roomId));
  const prov = new Set();
  let floating = 0;
  Object.values(exp.reviews).forEach((p) => {
    if (!p || !(p.checkin <= ymd && ymd < p.checkout)) return;
    // floating は部屋の決まらない【要確認】。数なら部屋の数（「部屋数 2室」は確認中2）
    if (p.floating) floating += typeof p.floating === 'number' ? p.floating : 1; else if (!stay.has(p.room)) prov.add(p.room);
  });
  const free = ROOMS.filter((r) => !stay.has(r.id) && !prov.has(r.id));
  const base = !free.length ? '満室' : free.length === ROOMS.length ? '全室空き' : '空き' + free.length + '室（' + free.map((r) => r.name).join('・') + '）';
  const p = prov.size + floating;
  return base + (p ? ' 確認中' + p : '');
}
/** 重なり（同じ部屋・同じ夜に2つ以上）。今日より先のものだけ */
function expectedOverlaps(exp, today) {
  const rows = rowsOfExpected(exp);
  const out = new Set();
  for (let i = 0; i < rows.length; i++) for (let j = i + 1; j < rows.length; j++) {
    const a = rows[i], b = rows[j];
    // 重なっている夜の終わり（早いほうのチェックアウト）が今日より後なら、まだ知らせる重なり
    if (a.roomId === b.roomId && a.checkin < b.checkout && b.checkin < a.checkout && (a.checkout < b.checkout ? a.checkout : b.checkout) > today) out.add(a.roomId + '|' + [a.checkin, b.checkin].sort().join('|'));
  }
  return out.size;
}

// ---------- 宿の方の役 ----------
// 電話番号は、キーボードで打った形のほかに、マイクで話した形（漢数字・1字ずつ空白・「の」・丸の記号・「一」が横棒）と全角を順に混ぜる（iPhone の音声入力で届く形）
const KAN = '〇一二三四五六七八九';
const kan = (p, one) => p.replace(/\d/g, (d) => (d === '1' && one ? one : KAN[Number(d)]));
const SAY = [
  (p) => p,
  (p) => kan(p.replace(/-/g, '')).split('').join(' '),
  (p) => kan(p).replace(/-/g, 'の'),
  (p) => kan(p.replace(/-/g, '')).replace(/〇/g, '○'),
  (p) => kan(p.replace(/-/g, ''), '―'),
  (p) => p.replace(/[\d-]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0))
];
const said = new Map();
function sayPhone(p) {
  if (!said.has(p)) said.set(p, SAY[said.size % SAY.length](p));
  return said.get(p);
}
/** 話して入れた電話番号が、台帳に正しい数字で入ったか（入れたまま残ったものは数だけ数える。違う番号は問題に足す） */
function checkPhones() {
  const digits = (x) => String(x).replace(/\D/g, '');
  const inLedger = table('台帳').map((r) => String(r['電話'] || '')).filter((x) => x);
  const out = { numbers: said.size, spoken: 0, read: 0, left: [], wrong: [] };
  said.forEach((v, p) => {
    if (v !== p) out.spoken++;
    if (inLedger.some((x) => /^[\d+-]+$/.test(x) && digits(x) === digits(p))) { if (v !== p) out.read++; return; }
    (inLedger.indexOf(v) >= 0 ? out.left : out.wrong).push(v + '（正解 ' + p + '）');
  });
  if (out.wrong.length) problems.push({ at: fmt(now), what: '電話番号が正解と違う: ' + out.wrong.join('・') });
  // 話した形のまま残った番号。「一」が横棒（―）になった形は、いまの仕組みでは読めないと分かっている（12/3）。それ以外が残ったら問題
  const unread = out.left.filter((x) => x.indexOf('―') < 0);
  if (unread.length) problems.push({ at: fmt(now), what: '話して入れた電話番号が数字にならずに残った ' + unread.length + '件: ' + unread.slice(0, 3).join('・') });
  return out;
}
function formResponse(f) {
  const T = ctx.YForm.T;
  const r = f.resp;
  const items = {};
  const put = (k, v) => { if (v !== undefined && v !== '') items[T[k]] = v; };
  put('kind', r.kind); put('via', r.via); put('name', r.name); put('phone', r.phone ? sayPhone(r.phone) : r.phone); put('checkin', r.checkin); put('nights', r.nights);
  put('room', r.room); put('adults', r.adults); put('children', r.children); put('breakfast', r.breakfast); put('time', r.time); put('memo', r.memo);
  put('origRoom', r.origRoom); put('origDate', r.origDate); put('yado', r.yado);
  if (SALES) put('price', SALES.feeOf(f.id));  // 売上: 筋書きの料金の字（空なら欄を送らない）
  return {
    getId: () => f.id, getRespondentEmail: () => 'owner@example.com', getTimestamp: () => new Date(f.atMs),
    getItemResponses: () => Object.keys(items).map((t) => ({ getItem: () => ({ getTitle: () => t }), getResponse: () => items[t] }))
  };
}
const fixLog = [];
const ROOM_NAMES = {};
ROOMS.forEach((r) => { ROOM_NAMES[r.id] = r.name; });
/** 要確認の行で、まだ人を待っているもの。返り値: [{row（並び）, rec（{見出し: 値}）, col}] */
function openRows() {
  const sh = sheet('要確認'), head = sh.data[0], col = (h) => head.indexOf(h);
  return sh.data.slice(1).filter((r) => r && r[col('元')]).map((row) => {
    const rec = {};
    head.forEach((h, j) => { rec[h] = row[j]; });
    return { row, rec, col, head };
  }).filter((x) => RV.waiting(x.rec));
}
/**
 * 間違った直し方（宿の方の役が見る20分前に、2件に1件）。部屋の欄に分からない言葉を入れて✓を付ける・2つの✓を両方付ける。
 * 登録されず、✓が外れて赤の丸になり、20分後の正しい直し方で登録できるかを見る
 * （両方に✓は、前の版では登録されないまま片づいて、灰色の予定も消えていた。12/3）
 */
const WRONG = ['しお', 'はなれ', 'R12', '', '（両方に✓）'];
const wrongLog = [];
let nWrong = 0;
function yadoWrong() {
  openRows().forEach((x) => {
    const src = x.row[x.col('元')];
    if (wrongLog.some((w) => w.src === src)) return;
    // 正解に pin のある行（追加の形）は、打ち方が決まっている。順番の数え方に入れない（もとの組の打ち方を変えないため）
    const pin = (ANS_OF[src] || {}).pin;
    if (pin) {
      if (pin.wrong === undefined) { wrongLog.push({ src, at: '' }); return; }
      wrongLog.push({ src, at: fmt(now), typed: pin.wrong, pinned: true });
      x.row[x.col(RV.roomHead(x.head))] = pin.wrong;
      x.row[x.col('これで登録')] = true;
      return;
    }
    nWrong += 1;
    if (nWrong % 2 !== 1) { wrongLog.push({ src, at: '' }); return; }
    const typed = WRONG[(nWrong - 1) / 2 % WRONG.length];
    wrongLog.push({ src, at: fmt(now), typed });
    if (typed === '（両方に✓）') x.row[x.col(RV.isNew(x.head) ? '登録せずに片づける' : '済み')] = true;
    else x.row[x.col(RV.roomHead(x.head))] = typed;
    x.row[x.col('これで登録')] = true;
  });
}
/** 間違った直し方をした行が、登録されずに残っているか（次の回のあとに見る） */
function checkWrong() {
  wrongLog.filter((w) => w.at && !w.after).forEach((w) => {
    const sh = sheet('要確認'), head = sh.data[0];
    const row = sh.data.slice(1).find((r) => r && r[head.indexOf('元')] === w.src);
    const rec = {};
    head.forEach((h, j) => { rec[h] = row[j]; });
    w.after = RV.note(rec).replace(/\n/g, ' ');
    if (!RV.waiting(rec)) problems.push({ at: fmt(now), what: '間違った直し方で片づいてしまった: ' + w.src + ' 「' + w.typed + '」 ' + w.after });
    if (RV.isNew(head) && !/^🔴/.test(w.after)) problems.push({ at: fmt(now), what: '間違った直し方なのに赤の丸にならない: ' + w.src + ' 「' + w.typed + '」 ' + w.after });
    if (ledgerRows().some((r) => r['元'] === w.src)) problems.push({ at: fmt(now), what: '間違った直し方で台帳に入った: ' + w.src + ' 「' + w.typed + '」' });
    // 取消の行で読めない部屋の名前を打ったとき、その予約の行が取り消されていないか（12/3 の直し。前は2部屋とも取り消した）
    const a = ANS_OF[w.src];
    if (a && a.kind === 'cancel' && a.truth && a.truth.number) {
      const alive = ledgerRows().filter((r) => String(r['予約番号']).indexOf(a.truth.number) >= 0).length;
      const before = (expectedAt(now - 1).act[a.bid] || { rooms: [] }).rooms.length;
      if (alive !== before) problems.push({ at: fmt(now), what: '読めない部屋の名前を打った取消で、台帳の行が ' + before + ' → ' + alive + ' になった: ' + w.src + ' 「' + w.typed + '」' });
    }
  });
}
/**
 * 「この名前を別名に足す」を、いくつもの部屋に当たる名前で押す（宿の方の役が見る10分前に、開いている行に1回ずつ。部屋は正しい部屋）。
 * 足されずに赤の丸になり、部屋シートの別名も台帳も変わらないかを見る。見たら2つの欄を元に戻す（このあとの直し方を変えないため）
 * （直す前は足せてしまい、「ヴィラ」ならほかの棟のヴィラまで、「しお」なら「しお2」までその部屋に入った。12/3）
 */
const VAGUE = ['ヴィラ', 'しお', '1ベッドルーム ハウス', '見本の宿', '【しお】<1日2棟>入り江をのぞむ石造りの静かな離れ', 'スタンダード', '一棟貸し'];
// 1語だけ・1回だけ押すとき: VAGUE_ONE='ヴィラ=雫'（正しい部屋が雫の行が最初に出たときに1回だけ押す。どの言葉で何が起きたかを分けて見る）
const ONE = process.env.VAGUE_ONE ? process.env.VAGUE_ONE.split('=') : null;
const vagueLog = [];
// 断ったときの文。12/9 から、その部屋にもうある名前（Booking.com の5つなど）は「「…」はもう◯◯の別名です」と返して足さない（これも断り）
const REFUSED = /別名にできない|はもう.+の別名です/;
const taught = {};  // 使い方の紙のとおりに別名を足した行（元のメール）
const aliasesNow = () => JSON.stringify(ctx.YSheets.readRooms().map((r) => r.aliases));
function yadoVague() {
  openRows().forEach((x) => {
    const src = x.row[x.col('元')];
    const a = mailAns.find((m) => m.file === src);
    if (!a || !a.truth || a.pin || vagueLog.some((w) => w.src === src)) return;
    const cells = [x.col(RV.roomHead(x.head)), x.col('書かれた部屋名')];
    const id = a.truth.rooms[0].id;
    if (ONE && (vagueLog.length || ROOM_NAMES[id] !== ONE[1])) return;
    const w = { src, at: fmt(now), text: ONE ? ONE[0] : VAGUE[vagueLog.length % VAGUE.length], room: ROOM_NAMES[id], keep: cells.map((c) => x.row[c]), aliases: aliasesNow() };
    x.row[cells[0]] = RV.isNew(x.head) ? w.room : id;
    x.row[cells[1]] = w.text;
    x.row[x.col('この名前を別名に足す')] = true;
    vagueLog.push(w);
  });
}
function checkVague() {
  vagueLog.filter((w) => !w.after).forEach((w) => {
    const sh = sheet('要確認'), head = sh.data[0];
    const row = sh.data.slice(1).find((r) => r && r[head.indexOf('元')] === w.src);
    const rec = {};
    head.forEach((h, j) => { rec[h] = row[j]; });
    w.after = RV.note(rec).replace(/\n/g, ' ');
    const bad = [];
    if (aliasesNow() !== w.aliases) bad.push('別名に足された');
    if (RV.isNew(head) && !(/^🔴/.test(w.after) && REFUSED.test(w.after))) bad.push('赤の丸にならない');
    if (RV.truthy(rec['この名前を別名に足す'])) bad.push('✓が残った');
    if (ledgerRows().some((r) => r['元'] === w.src)) bad.push('台帳に入った');
    if (bad.length) problems.push({ at: fmt(now), what: 'いくつもの部屋に当たる名前を別名に: 「' + w.text + '」を ' + w.room + ' に（' + w.src + '） ' + bad.join('・') + ' ' + w.after.slice(0, 60) });
    if (RV.waiting(rec)) [head.indexOf(RV.roomHead(head)), head.indexOf('書かれた部屋名')].forEach((c, i) => { row[c] = w.keep[i]; });
  });
}
let nFix = 0, nFixPin = 0;
function yadoFix() {
  openRows().forEach(({ row, col, head }) => {
    const src = row[col('元')];
    const a = mailAns.find((x) => x.file === src);
    const put = (set) => {
      // 打ち方（名前・番号・全角など）は1件ごとに順に変える。pin のある行は別に数える（もとの組の打ち方を変えないため）
      const typed = RV.toSheet(head, set, ROOM_NAMES, a && a.pin ? nFixPin : nFix);
      if (a && a.pin) nFixPin += 1; else nFix += 1;
      Object.keys(typed).forEach((h) => { if (col(h) < 0) problems.push({ at: fmt(now), what: '「要確認」に「' + h + '」の列がない' }); else row[col(h)] = typed[h]; });
      return typed;
    };
    if (!a || !a.fix) {
      // 自動で入るはずだったメール。宿の方の役がメールを見て、下書きを正しい値に直して✓を付ける
      const tr = a && a.truth;
      if (!tr) { fixLog.push({ at: fmt(now), src, did: '直せない（正解に予約がない）', reason: row[col('理由')] }); return; }
      const set = { '部屋番号': tr.rooms.map((r) => r.id).join('・'), 'チェックイン日': tr.checkin, 'チェックアウト日': tr.checkout, '泊数': tr.nights };
      if (a.kind === 'cancel') { row[col('種類')] = '取消'; }
      put(set);
      row[col('これで登録')] = true;
      fixLog.push({ at: fmt(now), src, did: '想定外の要確認。メールを見て直して✓', reason: row[col('理由')], unexpected: true });
      return;
    }
    // 表にない部屋の名前は、使い方の紙のとおり、部屋を入れて「この名前を別名に足す」だけに✓を付ける（次の回でメールを読み直して台帳に入る）
    if (a.fix.why === '別名にない部屋の名前' && RV.isNew(head) && !taught[src]) {
      const said = put({ '部屋番号': a.truth.rooms.map((r) => r.id).join('・') });
      row[col('この名前を別名に足す')] = true;
      taught[src] = row[col('書かれた部屋名')] + ' → ' + said['部屋'];
      fixLog.push({ at: fmt(now), src, did: '部屋を入れて別名に足す（' + taught[src] + '）', reason: row[col('理由')] });
      return;
    }
    const set = Object.assign({}, a.fix.set);
    // 部屋が変わる変更: 宿の方の役はメールを見て、新しい部屋の番号を入れる（本物の AI は「（変更前: 桐）」まで部屋の欄に取り、「R6?」の当て推量になる）
    if (a.fix.why === '部屋の組が変わる変更') set['部屋番号'] = a.truth.rooms.map((r) => r.id).join('・');
    // 前に間違った部屋を入れて赤の丸になった行は、部屋も正しく入れ直す
    if (wrongLog.some((w) => w.src === src && w.at)) set['部屋番号'] = a.truth.rooms.map((r) => r.id).join('・');
    // 部屋の欄に入れる部屋が、正解の予約の部屋と違うとき（1部屋だけの取消は、取り消す部屋を入れる）
    if (a.fix.rooms) set['部屋番号'] = a.fix.rooms;
    const typed = put(set);
    row[col('これで登録')] = true;
    fixLog.push({ at: fmt(now), src, did: '直して✓（' + JSON.stringify(typed) + '）', reason: row[col('理由')], note: String(row[col(RV.isNew(head) ? 'アプリ反映状況' : '結果')] || '') });
  });
}

/**
 * 宿の方の役が、台帳や「要確認」を手で直す（正解の ops。12/6）。画面で打ったときと同じに、その場の直し（onEdit）も呼ぶ。
 *   pasteSwapRoomIds … 2つの予約の「部屋番号」を、まとめて貼って入れ替える（あいだの行はそのまま）。2つ以上のセルなので、その場の直しは何もしない
 *   typeRoomName     … 台帳の「部屋」を名前で打ち直す
 *   memoRow          … 「要確認」のいちばん下の空いた行にメモを書く
 *   dismissForm      … 【要確認】に回ったフォームの行の「登録せずに片づける」に✓を付ける（団体の組。12/9 夜）
 */
const opLog = [];
function ledgerRowOf(file) {
  const sh = sheet('台帳'), head = sh.data[0];
  const i = sh.data.findIndex((r, k) => k > 0 && r && r[head.indexOf('元')] === file && r[head.indexOf('状態')] !== '取消');
  if (i < 0) throw new Error('台帳に ' + file + ' の行がない');
  return { sh, head, row: i + 1 };
}
function doOp(o) {
  if (o.do === 'pasteSwapRoomIds') {
    const a = ledgerRowOf(o.files[0]), b = ledgerRowOf(o.files[1]);
    const top = Math.min(a.row, b.row), n = Math.abs(a.row - b.row) + 1;
    const range = a.sh.getRange(top, a.head.indexOf('部屋番号') + 1, n, 1);
    const vals = range.getValues();
    const keep = vals[0][0];
    vals[0][0] = vals[n - 1][0];
    vals[n - 1][0] = keep;
    range.setValues(vals);
    ctx.onEdit({ range });
    opLog.push({ at: fmt(now), did: o.do, rows: [a.row, b.row] });
  } else if (o.do === 'typeRoomName') {
    const a = ledgerRowOf(o.file);
    const range = a.sh.getRange(a.row, a.head.indexOf('部屋') + 1);
    const old = range.getValue();
    range.setValue(o.typed);
    ctx.onEdit({ range, value: o.typed, oldValue: old });
    opLog.push({ at: fmt(now), did: o.do, row: a.row, typed: o.typed, was: old });
  } else if (o.do === 'memoRow') {
    const sh = sheet('要確認'), head = sh.data[0], row = sh.getLastRow() + 1;
    Object.keys(o.cells).forEach((h) => {
      const range = sh.getRange(row, head.indexOf(h) + 1);
      range.setValue(o.cells[h]);
      ctx.onEdit({ range, value: o.cells[h] });
    });
    opLog.push({ at: fmt(now), did: o.do, row });
  } else if (o.do === 'dismissForm') {
    // 【要確認】に回ったフォームの行を「登録せずに片づける」（団体の組。12/9 夜）。次の回で片づく
    const sh = sheet('要確認'), head = sh.data[0];
    const i = sh.data.findIndex((r, k) => k > 0 && r && r[head.indexOf('元')] === 'FORM-' + o.form);
    if (i < 0) throw new Error('要確認に FORM-' + o.form + ' の行がない');
    const col = head.indexOf(RV.isNew(head) ? '登録せずに片づける' : '済み');
    sh.data[i][col] = true;
    opLog.push({ at: fmt(now), did: o.do, form: o.form, row: i + 1 });
  } else throw new Error('知らない手直し: ' + o.do);
}

// 処理ログは夜に60日より古い行が消えるので、消える前に控える
const logSeen = {};
function captureLog() { table('処理ログ').forEach((r) => { logSeen[r['メールID']] = r; }); }

// ---------- 1日をたどる材料の書き出し（DUMP=2026-12-09,2026-12-26 など） ----------
const DUMP = String(process.env.DUMP || '').split(',').filter(Boolean);
function dumpDay(today, mm) {
  const dir = path.join(OUT_DIR, 'days', today);
  fs.mkdirSync(dir, { recursive: true });
  if (mm) {
    fs.writeFileSync(path.join(dir, '1_毎朝のメール.txt'), '件名: ' + mm.subject + '\n添付: ' + (mm.opts.attachments || []).map((b) => b.name).join(', ') + '\n\n' + mm.body);
    const paper = (mm.opts.attachments || []).find((b) => b.html);
    if (paper) fs.writeFileSync(path.join(dir, '2_毎朝の紙.html'), paper.html);
  }
  const from = fmt(now - 24 * 60 * MIN);
  const notes = svc.gmail.sent.filter((m) => m.at > from && m !== mm && !/今日の予約/.test(m.subject));
  fs.writeFileSync(path.join(dir, '3_前の24時間の知らせのメール.txt'), notes.map((m) => m.at + '\n件名: ' + m.subject + '\n' + m.body).join('\n\n----\n\n') || '（なし）');
  try { fs.writeFileSync(path.join(dir, '4_稼働表.html'), ctx.doGet({}).getContent()); } catch (e) { fs.writeFileSync(path.join(dir, '4_稼働表.txt'), '開けない: ' + e.message); }
  const akiId = ctx.YSheets.readSettings().akiCalendarId;
  const lines = [];
  for (let i = 0; i < 3; i++) {
    const d = addDays(today, i);
    lines.push('■ ' + d);
    svc.calendar.live().filter((e) => ctx.Utilities.formatDate(e.start, 'Asia/Tokyo', 'yyyy-MM-dd') === d)
      .sort((a, b) => a.start - b.start).forEach((e) => lines.push('  予約: ' + ctx.Utilities.formatDate(e.start, 'Asia/Tokyo', 'HH:mm') + ' ' + e.title + (e.color === '8' ? '（灰色）' : '')));
    svc.calendar.liveOf(akiId).filter((e) => e.tags.akiDate === d).forEach((e) => lines.push('  空き: ' + e.title));
  }
  fs.writeFileSync(path.join(dir, '5_カレンダー.txt'), lines.join('\n'));
  const rv = table('要確認').filter((r) => !RV.done(r));
  fs.writeFileSync(path.join(dir, '6_要確認シート.txt'), rv.map((r) => [r['受付日時'], r['理由'], r['氏名'], r['チェックイン日'], r[RV.roomHead(r)], RV.note(r)].join(' ｜ ')).join('\n') || '（なし）');
}

// ---------- 回す ----------
const daily = [];
const problems = [];
const morningMails = [];
let runs = 0, nightlies = 0, mornings = 0;
const t0 = Date.now();
const START = SALES ? jst(SALES.firstMorning + ' 00:00') : jst(SIM ? SIM.start : '2026-12-01 00:00');
const END = SALES ? jst(SALES.simEnd) : jst(SIM ? SIM.end : '2027-02-01 00:00');
let fi = 0, oi = 0;
// 清掃用のシートの採点（12/20）。この版に YClean があるときだけ見る。前の版を流すときは、結果のファイルは今までと同じ
const CLEAN = ctx.YClean ? CLEAN_CHECK.create({ ANS, mails: MAILS, mailAns }) : null;
function check(label) {
  const exp = expectedAt(now);
  const d = diffMulti(tuplesOfExpected(exp), tuplesOfLedger());
  // カレンダー: 確定の行ごとにちょうど1件、チェックインの日に予定がある。取消の行や消えた予約の予定は残らない
  const liveEv = svc.calendar.live();
  const byKey = {};
  liveEv.forEach((e) => { const k = e.tags.yoyakuKey; byKey[k] = (byKey[k] || 0) + 1; });
  const calProblems = [];
  ledgerRows().forEach((r) => {
    const k = r['予約キー'];
    const evs = liveEv.filter((e) => e.tags.yoyakuKey === k);
    if (evs.length !== 1) calProblems.push(k + ' の予定が' + evs.length + '件');
    else if (ctx.Utilities.formatDate(evs[0].start, 'Asia/Tokyo', 'yyyy-MM-dd') !== r['チェックイン日']) calProblems.push(k + ' の予定の日がずれている');
  });
  const activeKeys = new Set(ledgerRows().map((r) => r['予約キー']));
  const reviewKeys = new Set(table('要確認').filter((r) => !RV.done(r)).map((r) => r['キー']).filter((k) => k));
  liveEv.forEach((e) => {
    const k = e.tags.yoyakuKey;
    if (!activeKeys.has(k) && !reviewKeys.has(k) && !/^RV-|^REVIEW|要確認/.test(String(k)) && !/【要確認】|確認中/.test(e.title)) calProblems.push('台帳にない予定: ' + e.title);
    // 仮の予定（題が【要確認】【問い合わせ】で始まる）は、「要確認」の片づいていない行のものだけ（12/6。空いた行のメモから作られた予定は、目印がどの行にも当たらない）
    if (/^【(要確認|問い合わせ)】/.test(e.title) && !reviewKeys.has(k)) calProblems.push('行のない仮の予定: ' + e.title);
  });
  // 仮の予定を出さないのが正解の行（元の予約が台帳にない取消・中身が台帳と同じ変更。12/6）に、仮の予定が出ていないか
  table('要確認').filter((r) => r['元'] && r['キー'] && !RV.done(r) && (ANS_OF[r['元']] || {}).noProvisional).forEach((r) => {
    liveEv.filter((e) => e.tags.yoyakuKey === r['キー']).forEach((e) => calProblems.push('出さないはずの仮の予定: ' + e.title));
  });
  // 氏名（12/6）: 部屋と日付の合った行で、台帳の名前が正解と違うもの。空白と全角半角の違いは見ない
  const expG = [];
  Object.keys(exp.act).forEach((bid) => { const tr = exp.act[bid]; tr.rooms.forEach((r) => expG.push(r.id + '|' + tr.checkin + '|' + tr.checkout + '|' + normName(guestWant(bid, tr)))); });
  const ledG = ledgerRows().map((r) => r['部屋番号'] + '|' + r['チェックイン日'] + '|' + r['チェックアウト日'] + '|' + normName(r['氏名']));
  const g = diffMulti(expG, ledG);
  const key3 = (x) => x.split('|').slice(0, 3).join('|');
  const off = new Set(d.missing.concat(d.extra));
  // 正解にほかの書き方（truth.alt。楽天トラベルは宿泊者氏名がかなで会員氏名が漢字）があれば、そのどれでもよい（12/6 3か月分）
  const altOf = {};
  Object.keys(exp.act).forEach((bid) => { const tr = exp.act[bid]; tr.rooms.forEach((r) => { altOf[r.id + '|' + tr.checkin + '|' + tr.checkout] = (tr.alt || []).map(normName); }); });
  const nameProblems = g.missing.filter((x) => !off.has(key3(x))).filter((x) => {
    const got = g.extra.find((y) => key3(y) === key3(x));
    return !(got && (altOf[key3(x)] || []).indexOf(got.split('|')[3]) >= 0);
  }).map((x) => {
    const got = g.extra.find((y) => key3(y) === key3(x));
    return key3(x) + ' の氏名「' + (got ? got.split('|')[3] : '?') + '」（正解「' + x.split('|')[3] + '」）';
  });
  // 部屋の名前（12/6）: 台帳の「部屋」と、カレンダーの予定の題が、部屋番号の部屋の名前になっているか
  const roomProblems = [];
  ledgerRows().forEach((r) => {
    const want = roomName(r['部屋番号']);
    if (!want) return;
    const at = r['部屋番号'] + '|' + r['チェックイン日'];
    if (String(r['部屋'] || '') !== want) { roomProblems.push(at + ' の「部屋」が「' + r['部屋'] + '」（部屋番号では ' + want + '）'); return; }
    const ev = liveEv.find((e) => e.tags.yoyakuKey === r['予約キー']);
    if (ev && ev.title.indexOf(want) < 0) roomProblems.push(at + ' の予定の題に「' + want + '」がない（' + ev.title + '）');
  });
  // 空きのカレンダー: 今日から30日
  const akiProblems = [];
  const akiId = ctx.YSheets.readSettings().akiCalendarId;
  const today = ymdOf(now);
  for (let i = 0; i < 30; i++) {
    const ymd = addDays(today, i);
    const evs = svc.calendar.liveOf(akiId).filter((e) => e.tags.akiDate === ymd);
    const want = expectedAkiTitle(exp, ymd);
    if (evs.length !== 1) akiProblems.push(ymd + ' の空きの予定が' + evs.length + '件');
    else if (evs[0].title !== want) akiProblems.push(ymd + ' 「' + evs[0].title + '」（正解「' + want + '」）');
  }
  // 清掃用のシート（12/20）: 台帳から別に組み立てた表と14列ぜんぶ・正解から組み立てた表と正解にある列を、1セルずつ見比べる（clean_check.js）
  const clean = CLEAN ? CLEAN.check({ sheet: sheet('清掃用'), ledger: table('台帳'), act: exp.act, today, defTime: ctx.YSheets.readSettings().defaultCheckinTime,
    ledgerOff: d.missing.length + d.extra.length > 0 }) : null;
  return Object.assign({ label, at: fmt(now), missing: d.missing, extra: d.extra, calProblems, akiProblems, nameProblems, roomProblems },
    clean ? { cleanProblems: clean.problems, cleanCells: clean.cells, cleanTruthCells: clean.truthCells, cleanFromLedgerDiff: clean.fromLedgerDiff } : {});
}

const STOP_WIN = { ai503: ['2026-12-15 08:00', '2026-12-15 20:00'], model404: ['2026-12-15 08:00', '2026-12-15 20:00'], pause: ['2026-12-20 00:00', '2026-12-22 09:00'] }[STOP];
const inStop = () => STOP_WIN && now >= jst(STOP_WIN[0]) && now < jst(STOP_WIN[1]);
const stopNotes = [];
// 書き出しの見張りを試す（sim.calStop のあいだ、予約のカレンダーの ID をわざと違う物にする。本物の環境の送り役と同じ）
const CAL_STOP = SIM && SIM.calStop ? SIM.calStop.map(jst) : null;
let calStopState = 0, calIdKeep = '';
let salesOnState = 0;
// 数のまとめ（12/13）: COUNT_AT='YYYY-MM-DD HH:MM,…' の時刻のあとの最初の5分おきの回のあとに、メニューの「数のまとめを作る」を押して、
// 画面の文とシートを残す（結果の json の counts と <流しの名前>_kazu.md）。実運用で宿の方が打ち合わせで押すのと同じ物を、仮想でも同じ時刻に作って並べるため。
// 画面の入口（getUi）は押す間だけ置く（自動の実行の道筋を変えない）
const COUNT_AT = String(process.env.COUNT_AT || '').split(',').map((x) => x.trim()).filter(Boolean).map((x) => ({ at: x, ms: jst(x) })).sort((a, b) => a.ms - b.ms);
const counts = [];
let ci = 0;
function pressCount() {
  const ui = { alerts: [], ButtonSet: { OK: 'OK' }, alert: (a, b) => { ui.alerts.push(b === undefined ? String(a) : String(b)); return 'OK'; } };
  const SA = svc.globals.SpreadsheetApp;
  SA.getUi = () => ui;
  try { ctx.makeCountSheet(); } catch (e) { problems.push({ at: fmt(now), what: '数のまとめで落ちた: ' + e.message }); } finally { delete SA.getUi; }
  const sh = svc.ss.getSheetByName('数のまとめ');
  const rows = sh && sh.getLastRow() ? sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues().map((r) => r.map((v) => (v instanceof Date ? fmt(v.getTime()) : v))) : [];
  counts.push({ at: fmt(now), alert: ui.alerts.pop() || '', table: rows });
}
while (now < END) {
  if (CAL_STOP && calStopState === 0 && now >= CAL_STOP[0]) { calIdKeep = ctx.YSheets.readSettings().calendarId; ctx.YSheets.setSetting('予約カレンダーID', 'shiken-invalid@group.calendar.google.com'); calStopState = 1; stopNotes.push(fmt(now) + ' 予約のカレンダーの ID を違う物にした'); }
  if (SALES_ON_MS && salesOnState === 0 && now >= SALES_ON_MS) { ctx.YSheets.setSetting('月のまとめに売上を出す', 'はい'); salesOnState = 1; stopNotes.push(fmt(now) + ' 「月のまとめに売上を出す」を「はい」にした'); }
  if (CAL_STOP && calStopState === 1 && now >= CAL_STOP[1]) { ctx.YSheets.setSetting('予約カレンダーID', calIdKeep); calStopState = 2; stopNotes.push(fmt(now) + ' 予約のカレンダーの ID を戻した'); }
  aiFailCode = inStop() && STOP === 'ai503' ? 503 : inStop() && STOP === 'model404' ? 404 : 0;
  if (inStop() && STOP === 'pause') {
    // 自動の実行が止まっている間は何も動かない（フォームの回答はフォームに残り、動き出した夜の拾い直しで入る。ここでは動き出したときに入れる）
    now = Math.ceil((now + 1) / RUN_GAP) * RUN_GAP;
    continue;
  }
  // フォームの回答（宿の方の役）は、その時刻に送る
  const tickEnd = now + RUN_GAP;
  // 売上: 予約者一覧を、筋書きの時刻にフォルダへ入れる
  if (SALES) SALES.dropUntil(tickEnd, svc);
  while (fi < formAns.length && formAns[fi].atMs < tickEnd) {
    const keep = now;
    now = Math.max(now, formAns[fi].atMs);
    try { ctx.onPhoneFormSubmit({ response: formResponse(formAns[fi]) }); } catch (e) { problems.push({ at: fmt(now), what: 'フォームで落ちた ' + formAns[fi].id + ': ' + e.message }); }
    now = Math.max(keep, now);
    fi += 1;
  }
  // 宿の方の役の手直し（正解の ops）も、その時刻に行う
  while (oi < OPS.length && OPS[oi].atMs < tickEnd) {
    now = Math.max(now, OPS[oi].atMs);
    try { doOp(OPS[oi]); } catch (e) { problems.push({ at: fmt(now), what: '手直しで落ちた ' + OPS[oi].do + ': ' + e.message }); }
    oi += 1;
  }
  now = Math.ceil((now + 1) / RUN_GAP) * RUN_GAP;
  const hm = fmt(now).slice(11);
  try { ctx.runEvery5Min(); runs += 1; } catch (e) { problems.push({ at: fmt(now), what: '5分おきの回で落ちた: ' + e.message }); }
  if (hm === '01:55') captureLog();
  if (hm === '02:00') { try { ctx.nightly(); nightlies += 1; } catch (e) { problems.push({ at: fmt(now), what: '夜の点検で落ちた: ' + e.message }); } }
  if (hm === '06:00' && now >= START) {
    const before = svc.gmail.sent.length;
    const keep = now;
    now += 30000;
    try { ctx.morningReport(); mornings += 1; } catch (e) { problems.push({ at: fmt(now), what: '朝の一覧で落ちた: ' + e.message }); }
    const sent = svc.gmail.sent.slice(before).filter((m) => /今日|一覧/.test(m.subject) || (m.opts && m.opts.attachments));
    const mm = sent[sent.length - 1];
    const today = ymdOf(now);
    const exp = expectedAt(now);
    const want = expectedMorning(exp, today);
    const got = mm ? parseMorning(mm.body) : null;
    const c = check('朝');
    const mDiff = [];
    if (!got) mDiff.push('朝の一覧のメールがない');
    else Object.keys(want).forEach((k) => { if (got[k] !== want[k]) mDiff.push(k + ': 一覧 ' + got[k] + ' / 正解 ' + want[k]); });
    let month = null;
    if (mm && today.slice(8) === '01') {
      month = { got: parseMonth(mm.body), want: expectedMonth(exp, today) };
      Object.keys(month.want).forEach((k) => { if (month.got[k] !== month.want[k]) mDiff.push('月のまとめの' + k + ': 一覧 ' + month.got[k] + ' / 正解 ' + month.want[k]); });
    }
    const att = mm && mm.opts && mm.opts.attachments ? mm.opts.attachments.map((b) => b.name || b.getName && b.getName()) : [];
    const isMon = new Date(jst(today + ' 12:00')).getUTCDay() === 1;
    if (isMon && !att.some((n) => /^kadohyo_30days_\d{8}\.pdf$/.test(n))) mDiff.push('月曜なのに稼働表の PDF がない');
    if (!att.some((n) => /^yoyaku_\d{8}\.pdf$/.test(n))) mDiff.push('毎朝の紙の PDF がない');
    const overlapsWant = expectedOverlaps(exp, today);
    // 12/15 から、重なりの行は「すること」の中の「- 同じ部屋・同じ日に予約が2件: …」（前は「- 重なり: …」。前の版を流すときのために両方を数える）
    const overlapsGot = mm ? (mm.body.match(/(?:^|\n)- (?:重なり|同じ部屋・同じ日に予約が2件): /g) || []).length : 0;
    if (overlapsGot !== overlapsWant) mDiff.push('重なり: 一覧 ' + overlapsGot + ' / 正解 ' + overlapsWant);
    // 毎朝の紙の中身（12/6）: 重なりの枠の件数・今日チェックインの方のお名前・「様様」。紙だけを見る人（スタッフの方）が気づけるかを見る
    const paper = mm && mm.opts && (mm.opts.attachments || []).find((b) => b.html && /^yoyaku_/.test(b.name || ''));
    if (mm && !paper) mDiff.push('毎朝の紙の中身が読めない');
    if (paper) {
      const box = /同じ部屋・同じ日に予約が2件<\/b><br>([\s\S]*?)<br><span class="hint">/.exec(paper.html);
      const paperOverlaps = box ? box[1].split('<br>').length : 0;
      if (paperOverlaps !== overlapsWant) mDiff.push('紙の重なりの枠: 紙 ' + paperOverlaps + ' / 正解 ' + overlapsWant);
      if (/様[\s　]*様/.test(paper.html)) mDiff.push('紙に「様様」がある');
      const text = normName(paper.html.replace(/<[^>]+>/g, ' '));
      Object.keys(exp.act).forEach((bid) => {
        const tr = exp.act[bid];
        if (tr.checkin !== today) return;
        const nm = normName(guestWant(bid, tr));
        if (nm && text.indexOf(nm + '様') < 0 && !(tr.alt || []).some((a) => text.indexOf(normName(a) + '様') >= 0)) mDiff.push('紙に今日チェックインの方のお名前がない: ' + guestWant(bid, tr));
      });
    }
    morningMails.push(Object.assign({ day: today, subject: mm && mm.subject, attachments: att, numbers: got, want }, month ? { month } : {}));
    if (SALES) SALES.morning(today, mm, ctx, svc);
    if (DUMP.indexOf(today) >= 0) dumpDay(today, mm);
    daily.push(Object.assign(c, { morning: mDiff }));
    now = keep;
  }
  const fixing = now >= FIX_FROM_MS;   // FIX_FROM より前は、宿の方の役は【要確認】をさわらない
  if (fixing && (hm === '08:40' || hm === '16:40')) yadoWrong();
  if (fixing && (hm === '08:45' || hm === '16:45')) checkWrong();
  if (fixing && (hm === '08:50' || hm === '16:50')) yadoVague();
  if (fixing && (hm === '08:55' || hm === '16:55')) checkVague();
  if (fixing && (hm === '09:00' || hm === '17:00')) yadoFix();
  if (hm === '23:55' && now >= START) daily.push(check('夜'));
  while (ci < COUNT_AT.length && now >= COUNT_AT[ci].ms) { pressCount(); ci += 1; }
}
if (ci < COUNT_AT.length) problems.push({ at: '', what: '数のまとめを押さなかった時刻がある（流しの期間の外）: ' + COUNT_AT.slice(ci).map((x) => x.at).join('・') });
captureLog();
const elapsed = Date.now() - t0;
// 止めた間に、知らせのメールが出たか（自分あての知らせ・朝の一覧）
if (STOP_WIN) {
  const from = jst(STOP_WIN[0]) - 60 * MIN, to = jst(STOP_WIN[1]) + 24 * 60 * MIN;
  svc.gmail.sent.forEach((m, i) => { if (m._at === undefined) m._at = null; });
}

// ---------- 1通ずつの結果 ----------
const logBy = logSeen;
// 読まない: 入れた時刻の24時間より前のメール（src/gas_gmail.js:71）。仕組みは読まず、処理ログにも出ない（渡す版の3か月分 12/12）
const map = { '登録': '済み', '要確認': '要確認', '対象外': '対象外', '読み飛ばし': '読み飛ばし', '読まない': '（記録なし）' };
const perMail = mailAns.map((a) => {
  const l = logBy[a.file];
  const got = l ? l['結果'] : '（記録なし）';
  const want = taught[a.file] ? '済み' : map[a.expect];  // 別名に足した行は、メールを読み直して自動で入る
  return { file: a.file, expect: a.expect, want, got, ok: got === want, reason: l ? l['理由'] : '' };
});
const perForm = formAns.map((f) => {
  const l = logBy['FORM-' + f.id];
  const got = l ? l['結果'] : '（記録なし）';
  return { id: f.id, kind: f.ans.kind, expect: f.ans.expect, want: map[f.ans.expect], got, ok: got === map[f.ans.expect], reason: l ? l['理由'] : '', double: !!f.ans.doubleOf };
});

// ---------- 【要確認】の理由の種類（12/6） ----------
// 理想の AI の答えのときだけ見る（本物の AI は2回の答えが食い違うことがあり、理由が変わってよい）
const WHY = {
  '部屋の組が変わる変更': /部屋が増える・減る・替わる変更/, '別名にない部屋の名前': /設定の別名にない(?!（宛名)/, '施設名だけでは部屋を決めない': /だけでは部屋を決めない/,
  '日と月の順番があいまい': /日と月の順番があいまい/, '変更の元の予約が台帳にない': /変更の元の予約が台帳にない/, '泊数と日付が合わない': /泊数と日付が合わない/,
  '部屋数と読めた部屋の数が合わない': /部屋数が\d+室と書いてある/, '取消の部屋が読めない': /取消の通知の部屋が読めず/,
  '取消の元の予約が台帳にない': /取消の元の予約が台帳にない/,
  '客室タイプ「ヴィラ」に棟が書かれていない': /設定の別名にない/,
  '変更の通知だが台帳と同じ内容': /変更の通知だが台帳と同じ内容/
};
const reasonDiffs = [];
if (READ_MODE === 'ideal') mailAns.filter((a) => a.fix && a.expect === '要確認').forEach((a) => {
  const first = fixLog.find((x) => x.src === a.file);
  if (!first) return;  // 要確認に回らなかった（1通ずつの結果で数える）
  const re = WHY[a.fix.why];
  if (!re) reasonDiffs.push(a.file + ' 正解の理由「' + a.fix.why + '」の見方が道具にない');
  else if (!re.test(String(first.reason))) reasonDiffs.push(a.file + ' 正解「' + a.fix.why + '」／出た理由「' + String(first.reason).slice(0, 60) + '」');
});
if (reasonDiffs.length) problems.push({ at: '', what: '【要確認】の理由が正解と違う種類 ' + reasonDiffs.length + '件: ' + reasonDiffs.slice(0, 3).join(' ｜ ') });
leaks.forEach((l) => problems.push({ at: '', what: 'AI に渡す文に、伏せるはずの文字が残っている: ' + l.file + ' 「' + l.secret + '」' }));
if (oi < OPS.length) problems.push({ at: '', what: '行わなかった手直しが ' + (OPS.length - oi) + 'つある（期間の外）' });
// 待つ時間の数え始め（12/12 の見直し）: 24時間待ってから【要確認】に回る行（正解の waitHours）を、仕組みは処理ログの「最初に見た時刻」から数えて開く
// （src/gas_main.js:204）。正解の開く時刻が「最初に見た時刻＋待つ時間」から1回分（5分）より離れていたら、道具の正解の数え方が仕組みとずれている。
// 入れる直前24時間に届いたメール（正解は入れたあとの最初の回から数える）の数え方を前の決まり（届いた時刻から）に戻すと、ここで止まる。
// 自動の実行を止めてみる流し（STOP）は、最初に見る時刻が遅れるので見ない
const waitDiffs = [];
if (!STOP_WIN) mailAns.filter((a) => a.expect === '要確認' && a.waitHours && !a._noWait && a._open !== undefined).forEach((a) => {
  const v = (logBy[a.file] || {})['最初に見た時刻'];
  if (!v) return;   // 処理ログにない（1通ずつの結果で数える）
  const seenMs = v instanceof Date ? v.getTime() : jst(String(v));
  const gap = a._open - (seenMs + a.waitHours * 60 * MIN);
  if (gap < 0 || gap > RUN_GAP) waitDiffs.push(a.file + ' 最初に見た ' + fmt(seenMs) + '・正解の開く時刻 ' + fmt(a._open));
});
if (waitDiffs.length) problems.push({ at: '', what: '待ってから【要確認】に回る行の正解の開く時刻が、仕組みの数え方（最初に見た時刻から）と違う ' + waitDiffs.length + '通: ' + waitDiffs.slice(0, 3).join(' ｜ ') });
// 知らせのメール（12/6）: 仮の予定を出さない行は、【要確認】の知らせに出ていて、「仮の予定は出していません」と書いてあるか
mailAns.filter((a) => a.noProvisional && a.expect === '要確認').forEach((a) => {
  const subj = (MAILS.find((m) => m.file === a.file) || {}).subject;
  const hit = svc.gmail.sent.filter((m) => /^【要確認】/.test(m.subject) && String(m.body).indexOf('件名: ' + subj) >= 0);
  if (!hit.length) problems.push({ at: '', what: '【要確認】の知らせのメールに出ていない: ' + a.file });
  else if (!hit.some((m) => ['取消の通知なので', '予約はもう台帳にあるので'].some((w) => String(m.body).indexOf('件名: ' + subj + '\n  ' + w + '、仮の予定は出していません。') >= 0))) {
    problems.push({ at: '', what: '知らせのメールに「仮の予定は出していません」と書いていない: ' + a.file });
  }
});

// ---------- 最後の台帳と正解 ----------
const finalExp = expectedAt(END);
const finalDiff = diffMulti(tuplesOfExpected(finalExp), tuplesOfLedger());

const uniqExtra = {}, uniqMissing = {};
daily.forEach((d) => { d.extra.forEach((x) => { uniqExtra[x] = uniqExtra[x] || d.at; }); d.missing.forEach((x) => { uniqMissing[x] = uniqMissing[x] || d.at; }); });
const daysWithDiff = daily.filter((d) => d.missing.length || d.extra.length || d.calProblems.length || d.akiProblems.length || d.nameProblems.length || d.roomProblems.length || (d.morning && d.morning.length) ||
  (d.cleanProblems && d.cleanProblems.length));
const summary = {
  run: RUN_NAME, reads: READ_MODE, tz: process.env.TZ || '(このパソコン)', seconds: Math.round(elapsed / 1000),
  inputs: { mails: perMail.length, forms: perForm.length, ops: OPS.length, plus: PLUS || null },
  mailsOk: perMail.filter((x) => x.ok).length, formsOk: perForm.filter((x) => x.ok).length,
  runs, nightlies, mornings, checks: daily.length, checksWithDiff: daysWithDiff.length,
  final: { expected: tuplesOfExpected(finalExp).length, ledger: tuplesOfLedger().length, missing: finalDiff.missing, extra: finalDiff.extra },
  uniqueExtra: uniqExtra, uniqueMissing: uniqMissing,
  unexpectedReviewsFixed: [...new Set(fixLog.filter((f) => f.unexpected).map((f) => f.src))],
  stuckReviews: [...new Set(fixLog.filter((f) => !f.unexpected).map((f) => f.src))].filter((src) => fixLog.filter((f) => f.src === src).length > 1),
  reviewsOpenAtEnd: table('要確認').filter((r) => r['元'] && !RV.done(r)).length,
  wrongFixes: wrongLog.filter((w) => w.at).map((w) => '「' + w.typed + '」→ ' + (w.after || '（見ていない）')),
  vagueAliases: { pressed: vagueLog.length, refused: vagueLog.filter((w) => REFUSED.test(w.after || '')).length, words: [...new Set(vagueLog.map((w) => '「' + w.text + '」→ ' + (w.after || '（見ていない）')))] },
  taught: Object.keys(taught).map((k) => k + ': ' + taught[k]),
  phones: checkPhones(),
  ops: opLog.map((o) => o.at + ' ' + o.did),
  checksByKind: {
    ledger: daily.filter((d) => d.missing.length || d.extra.length).length, calendar: daily.filter((d) => d.calProblems.length).length,
    aki: daily.filter((d) => d.akiProblems.length).length, names: daily.filter((d) => d.nameProblems.length).length,
    rooms: daily.filter((d) => d.roomProblems.length).length, morning: daily.filter((d) => d.morning && d.morning.length).length,
    ...(CLEAN ? { clean: daily.filter((d) => d.cleanProblems.length).length } : {})
  },
  // 清掃用のシート（12/20）: 見比べた回・違いのあった回・見比べたセルの数（台帳から／正解から）・違いの数・台帳が正解とずれていて正解からの見比べを数えなかった回
  ...(CLEAN ? { clean: {
    checks: daily.length, checksWithDiff: daily.filter((d) => d.cleanProblems.length).length,
    cellsVsLedger: daily.reduce((n, d) => n + d.cleanCells, 0), cellsVsTruth: daily.reduce((n, d) => n + d.cleanTruthCells, 0),
    diffsVsLedger: daily.reduce((n, d) => n + d.cleanProblems.filter((x) => /^台帳と違う/.test(x)).length, 0),
    diffsVsTruth: daily.reduce((n, d) => n + d.cleanProblems.filter((x) => /^正解と違う/.test(x)).length, 0),
    other: daily.reduce((n, d) => n + d.cleanProblems.filter((x) => !/^(台帳|正解)と違う/.test(x)).length, 0),
    truthNotCounted: daily.filter((d) => d.cleanTruthCells === 0).length,
    first: daily.filter((d) => d.cleanProblems.length).slice(0, 5).map((d) => d.at + ' ' + d.label + ' ' + d.cleanProblems.slice(0, 4).join(' ｜ '))
  } } : {}),
  reasonDiffs, leaks: leaks.length, idealFallback: IDEAL_FALLBACK,
  aiCalls: fetchLog.length,
  mailsSentPerDay: (() => { const c = {}; svc.gmail.sent.forEach((m) => { const d = String(m.at || '').slice(0, 10); c[d] = (c[d] || 0) + 1; }); const v = Object.values(c); return { max: Math.max(...v), days: v.length, total: svc.gmail.sent.length }; })(),
  // 使ったときだけ出す（今の組の結果の json を変えない）
  ...(SALES_ON_MS ? { salesOn: { at: fmt(SALES_ON_MS), notes: stopNotes.filter((x) => /売上を出す/.test(x)) } } : {}),
  ...(FIX_FROM ? { fixFrom: FIX_FROM } : {}),
  calStop: CAL_STOP ? { notes: stopNotes, mails: svc.gmail.sent.filter((m) => /【止まっています】|【直りました】/.test(m.subject)).map((m) => m.at + ' ' + m.subject) } : null,
  stop: STOP_WIN ? { window: STOP_WIN, mailsSent: svc.gmail.sent.filter((m) => m.at >= addDays(STOP_WIN[0].slice(0, 10), 0) && m.at <= addDays(STOP_WIN[1].slice(0, 10), 1) + ' 23:59')
    .map((m) => m.at + ' ' + m.subject) } : null,
  // 仕組みがカレンダーの一覧に足したカレンダー（HOL_LIST=none のときに1つ・予定は画面に出さない、になるはず）
  subscribed: svc.calendar.subscribed.map((s) => s.id + ' ' + JSON.stringify(s.opts)),
  problems
};
fs.mkdirSync(OUT_DIR, { recursive: true });
// 最後の台帳と「要確認」も残す（12/6 3か月分。予約ごと・サイトごとに数えるため。中身はすべて架空）
// 【要確認】の知らせのメール（届け先で読む文。12/6 夜に足した: 直した文がスマホで読めるかを、流した結果の実物で見るため）
const reviewMails = svc.gmail.sent.filter((x) => /^【要確認】/.test(x.subject)).map((x) => ({ at: x.at, subject: x.subject, body: x.body }));
let salesRes = null;
if (SALES) {
  salesRes = SALES.finish(ctx, svc, { mailText: MAILS.map((m) => m.body).join('\n') });
  summary.sales = salesRes.summary;
}
fs.writeFileSync(path.join(OUT_DIR, RUN_NAME + '.json'), JSON.stringify(Object.assign({ summary, perMail, perForm, daily, fixLog, morningMails, reviewMails, ledgerFinal: table('台帳'), reviewFinal: table('要確認') },
  salesRes ? { sales: salesRes } : {}, COUNT_AT.length ? { counts } : {}), null, 1));
if (COUNT_AT.length) {
  // 押した時刻ごとに、画面の文とシートの中身（空の欄は省く）
  const md = ['# 数のまとめ（' + RUN_NAME + '）', '', '仮想試験運用/tools/run_sim.js を COUNT_AT=' + COUNT_AT.map((x) => x.at).join(',') + ' で流し、その時刻にメニューの「数のまとめを作る」を押した。中身はすべて架空。', ''];
  counts.forEach((c) => {
    md.push('## ' + c.at + ' に押した', '', '画面の文:', '', '```', c.alert, '```', '', 'シート:', '', '```');
    c.table.forEach((r) => { const cells = r.map((v) => String(v)); while (cells.length && cells[cells.length - 1] === '') cells.pop(); md.push(cells.join(' | ')); });
    md.push('```', '');
  });
  fs.writeFileSync(path.join(OUT_DIR, RUN_NAME + '_kazu.md'), md.join('\n'));
}
if (SALES) {
  const simEndAt = URIAGE_W ? fmt(END) : '2027-03-01';   // 渡す版は流しの終わりまで（予約の側も採点に数える）
  const before = (x) => x.at < simEndAt;
  const booking = [
    (URIAGE === 'B_1217' ? '参考（3か月分の正解は 11/30 に入れた形で作ってある。B は 12/16 21:00 より前のメールを仕組みが読まない作りなので、予約の側の違いは採点に数えない）: ' : '') +
      'メール ' + summary.mailsOk + '/' + summary.inputs.mails + '・フォーム ' + summary.formsOk + '/' + summary.inputs.forms + '・見比べで違いのあった回 ' + summary.checksWithDiff + '/' + summary.checks +
      '（' + (URIAGE_W ? '流しの終わりより前 ' : '3/1 より前 ') + daily.filter(before).filter((d) => daysWithDiff.indexOf(d) >= 0).length + '/' + daily.filter(before).length + '）・最後の台帳 ' + summary.final.ledger + '/' + summary.final.expected +
      '・【要確認】の知らせのメール ' + reviewMails.length + '通・毎朝 ' + summary.mornings + '回',
    '問題: ' + (summary.problems.length ? summary.problems.slice(0, 5).map((x) => x.at + ' ' + x.what).join(' ｜ ') : 'なし')
  ];
  fs.writeFileSync(path.join(OUT_DIR, RUN_NAME + '.md'), require(path.join(__dirname, 'sales_sim.js')).markdown(RUN_NAME, salesRes, booking,
    URIAGE_W ? { source: '渡す版の3か月分（dummy/mails_watasu）に、売上の筋書き（dummy/uriage/watasu/sujigaki.json）を重ねて流した。正解は dummy/uriage/watasu/answers_uriage.json' } : undefined));
}
console.log(JSON.stringify(summary, null, 1));
console.log('1通ずつで正解と違うもの:');
perMail.filter((x) => !x.ok).forEach((x) => console.log('  ' + x.file + ' 正解 ' + x.want + ' / 結果 ' + x.got + ' ' + x.reason));
perForm.filter((x) => !x.ok).forEach((x) => console.log('  ' + x.id + '(' + x.kind + (x.double ? '・二度押し' : '') + ') 正解 ' + x.want + ' / 結果 ' + x.got + ' ' + x.reason));
console.log('違いの出た見比べ ' + daysWithDiff.length + '回（全 ' + daily.length + '回）。最初の10回:');
daysWithDiff.slice(0, 10).forEach((d) => console.log('  ' + d.at + ' ' + d.label + ' 足りない' + JSON.stringify(d.missing) + ' 多い' + JSON.stringify(d.extra) +
  (d.calProblems.length ? ' カレンダー' + JSON.stringify(d.calProblems.slice(0, 3)) : '') + (d.akiProblems.length ? ' 空き' + JSON.stringify(d.akiProblems.slice(0, 2)) : '') +
  (d.nameProblems.length ? ' 氏名' + JSON.stringify(d.nameProblems.slice(0, 3)) : '') + (d.roomProblems.length ? ' 部屋の名前' + JSON.stringify(d.roomProblems.slice(0, 3)) : '') +
  (d.cleanProblems && d.cleanProblems.length ? ' 清掃用' + JSON.stringify(d.cleanProblems.slice(0, 3)) : '') +
  (d.morning && d.morning.length ? ' 一覧' + JSON.stringify(d.morning) : '')));
