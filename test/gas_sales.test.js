/**
 * 予約者一覧をドライブから読む部分（src/gas_sales.js）と、「突き合わせ用」フォルダから読む突き合わせ（src/gas_match.js）のテスト（12/9）。
 * 
 * 中身はすべて架空（お名前・住所・電話・予約番号・金額）。本物の予約者一覧・宿泊台帳・メールの見本からは写していない。
 * シフト JIS のバイトは python3 の cp932 で作って16進で書いた（vm の中では TextDecoder を使わない。文字にするのは偽物の Utilities）。
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadGas, plain } = require('./load_gas.js');
const { makeServices, installClock } = require('./fakes.js');

const jst = (s) => {
  const [d, t] = s.split(' ');
  const [y, m, dd] = d.split('-').map(Number);
  const [hh, mi] = (t || '00:00').split(':').map(Number);
  return Date.UTC(y, m - 1, dd, hh - 9, mi);
};
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

// 宿研の予約者一覧の見出し（20列。形だけ。test/sales.test.js と同じ）
const H = ['予約番号', '宿泊者氏名', '宿泊者住所', '宿泊者電話番号', '状態', 'チェックイン日', 'サイト', '泊数', '合計人数', '大人人数', '小人人数', '客室',
  '支払方法', '宿泊支払額', 'ポイント / クーポン総利用額', '合計支払金額', 'プラン', '部屋タイプ', '予約日', '更新日'];
function row(o) {
  const d = Object.assign({ no: 'RK-70001', name: '仮名 太郎', addr: '架空県架空市9-8-7', tel: '090-0000-1234', st: '予約', ci: '2026/11/15', site: '楽天トラベル', n: '1泊',
    rooms: '1室', amt: '31,111', rt: '【暁】一棟貸し', booked: '2026/10/01 10:00', upd: '' }, o);
  return [d.no, d.name, d.addr, d.tel, d.st, d.ci, d.site, d.n, '2名', '2名', '', d.rooms, '現地払い', d.amt, '', d.amt, '架空のプラン', d.rt, d.booked, d.upd];
}
function cell(v) { v = String(v); return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
function csv(rows, head) { return [head || H].concat(rows).map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n'; }

// 11月の4件（棟もサイトも2件ずつ。合計が1件の金額と同じにならないように）と取消1件
const NOV = [
  row({ no: 'RK-70001', name: '仮名 太郎', amt: '31,111', ci: '2026/11/15', site: '楽天トラベル', rt: '【暁】一棟貸し' }),
  row({ no: 'RK-70002', name: '仮名 次郎', tel: '080-1111-0002', amt: '42,222', ci: '2026/11/16', site: 'じゃらん', rt: '【暁】一棟貸し' }),
  row({ no: 'RK-70003', name: '仮名 三郎', amt: '25,555', ci: '2026/11/20', site: '楽天トラベル', rt: '【若草】一棟貸し' }),
  row({ no: 'RK-70004', name: '仮名 四郎', amt: '26,666', ci: '2026/11/21', site: 'じゃらん', rt: '【若草】一棟貸し' }),
  row({ no: 'RK-70005', name: '仮名 五郎', amt: '99,999', ci: '2026/11/22', site: 'じゃらん', st: 'キャンセル' })
];
const NOV_SALES = 31111 + 42222 + 25555 + 26666;

// python3 の cp932 で作ったシフト JIS の一覧（CRLF。中身は架空）:
// 予約番号,宿泊者氏名,状態,チェックイン日,サイト,泊数,客室,宿泊支払額,部屋タイプ,予約日
// SJ-80001,仮名 一子,予約,2026/11/15,楽天トラベル,1泊,1室,"33,333",【暁】一棟貸し,2026/10/01 10:00
// SJ-80002,仮名 二子,予約,2026/11/16,じゃらん,1泊,1室,"44,444",【若草】一棟貸し,2026/10/02 11:00
const SJIS_HEX = '975c96f194d48d862c8f6894918ed28e8196bc2c8ff391d42c836083468362834e8343839393fa2c8354834383672c949190942c8b718eba2c8f6894' +
  '918e7895a58a7a2c959489ae835e834383762c975c96f193fa0d0a534a2d38303030312c89bc96bc2088ea8e712c975c96f12c323032362f31312f31' +
  '352c8a799356836783898378838b2c3194912c318eba2c2233332c333333222c81798bc5817a88ea938f91dd82b52c323032362f31302f3031203130' +
  '3a30300d0a534a2d38303030322c89bc96bc2093f18e712c975c96f12c323032362f31312f31362c82b682e182e782f12c3194912c318eba2c223434' +
  '2c343434222c81798ee19190817a88ea938f91dd82b52c323032362f31302f30322031313a30300d0a';

// どこにも出てはいけない物（お名前・住所・電話・予約番号・1件の金額）
const SECRET_TEXT = ['仮名', '架空県', '架空市', '090-0000-1234', '09000001234', '080-1111-0002', 'RK-700', 'SJ-800'];
const SECRET_YEN = [31111, 42222, 25555, 26666, 99999, 33333, 44444, 30001, 20002, 20004, 10003];
function leaks(text, noYen) {
  const s = String(text);
  const hit = SECRET_TEXT.filter((w) => s.indexOf(w) >= 0);
  if (noYen) return hit;
  SECRET_YEN.forEach((n) => {
    const comma = n.toLocaleString('en-US');
    if (s.indexOf(comma) >= 0 || new RegExp('(^|[^0-9a-f])' + n + '([^0-9a-f]|$)').test(s)) hit.push(String(n));
  });
  return hit;
}

function fakeUi() {
  const ui = {
    alerts: [], dialogs: [], answer: 'OK',
    ButtonSet: { OK: 'OK', YES_NO: 'YES_NO', OK_CANCEL: 'OK_CANCEL' },
    Button: { OK: 'OK', YES: 'YES', NO: 'NO', CANCEL: 'CANCEL' }
  };
  ui.alert = (a, b) => { ui.alerts.push(b === undefined ? { title: '', msg: String(a) } : { title: String(a), msg: String(b) }); return ui.answer; };
  ui.showModalDialog = (html, title) => { ui.dialogs.push({ title, html: html.getContent() }); };
  return ui;
}

/** 入れ物（時計は 2026-12-03 02:00。初期設定は 2026-11-10 10:00。本数の設定は1本。フォルダは作っておく） */
function env(o) {
  o = o || {};
  let now = jst(o.now || '2026-12-03 02:00');
  const svc = makeServices({ clock: () => now, mails: [] });
  const ui = fakeUi();
  const consoleOut = [];
  const say = (...a) => { consoleOut.push(a.map(String).join(' ')); };
  svc.globals.SpreadsheetApp.getUi = () => ui;
  svc.globals.console = { log: say, info: say, warn: say, error: say, debug: say };
  const ctx = loadGas(svc.globals);
  installClock(ctx, () => now);
  ctx.YSheets.ensureAll('owner@example.com');
  ctx.YSheets.setSetting('毎月の予約者一覧の本数', o.files || 1);
  if (o.setup !== null) svc.script.SETUP_AT = String(jst(o.setup || '2026-11-10 10:00'));
  const G = ctx.YSalesGas;
  const e = { svc, ctx, G, ui, consoleOut, now: () => now, set: (s) => { now = jst(s); }, add: (ms) => { now += ms; } };
  if (!o.noFolder) {
    const fo = plain(G.ensureFolders());
    e.folderId = fo.folderId;
    e.matchId = fo.matchId;
  }
  e.folder = () => svc.drive.files.find((f) => f.id === svc.script.SALES_FOLDER_ID);
  e.put = (name, content, extra) => svc.drive.add(Object.assign({
    name, parents: [svc.script.SALES_FOLDER_ID], content, createdTime: '2026-12-02T01:00:00.000Z', modifiedTime: '2026-12-02T01:00:00.000Z'
  }, extra || {}));
  e.read = (opts) => plain(G.readAll(Object.assign({ startedAt: now }, opts || {})));
  e.month = (k) => JSON.parse(svc.script['SALES_M_' + k] || 'null');
  e.writes = () => svc.propWrites.length;
  return e;
}

/** プロパティ・ログ・画面の文・突き合わせのシートを全部つないだ文（お名前などが出ていないかを見る） */
function everything(e, extra) {
  const sheet = e.svc.ss.getSheetByName('突き合わせ');
  return [
    JSON.stringify(e.svc.script), JSON.stringify(e.svc.user), e.svc.logs.join('\n'), e.consoleOut.join('\n'),
    JSON.stringify(e.ui.alerts), JSON.stringify(e.ui.dialogs), sheet ? JSON.stringify(sheet.data) : ''
  ].concat(extra || []).join('\n');
}

// ---- フォルダ ----

test('フォルダ: 初期設定で「予約者一覧（宿の名前）」と中の「突き合わせ用」を作る（共有しない）。終わりの1行・URL・メニューで開く', () => {
  const e = env({ noFolder: true });
  const r = plain(e.G.ensureFolders());
  assert.equal(r.made, true);
  assert.equal(r.problem, '');
  const f = e.svc.drive.files.find((x) => x.id === r.folderId);
  const m = e.svc.drive.files.find((x) => x.id === r.matchId);
  assert.equal(f.name, '予約者一覧（見本の宿）');
  assert.equal(f.mimeType, FOLDER_MIME);
  assert.deepEqual(f.parents, [], '持ち主のドライブのいちばん上');
  assert.equal(m.name, '突き合わせ用');
  assert.deepEqual(m.parents, [r.folderId]);
  assert.equal(e.svc.script.SALES_FOLDER_ID, r.folderId);
  assert.equal(e.svc.script.SALES_MATCH_ID, r.matchId);
  // 1字も違わない文
  assert.equal(e.G.setupLine(r), '予約者一覧のフォルダ「予約者一覧（見本の宿）」をドライブに作りました（だれとも共有していません）');
  assert.equal(e.G.WORDS.menuOpen, '予約者一覧のフォルダを開く');
  assert.equal(e.G.WORDS.menuRead, '予約者一覧を今すぐ読む（毎晩2時にも自動で読みます）');
  assert.equal(e.G.WORDS.menuMatch, '宿研の一覧と突き合わせる（「突き合わせ用」フォルダの一覧と台帳を比べる）');
  // 2回目は作らない
  const again = plain(e.G.ensureFolders());
  assert.equal(again.made, false);
  assert.equal(again.folderId, r.folderId);
  assert.equal(again.matchId, r.matchId);
  assert.equal(e.svc.drive.createCalls.length, 2);
  // URL はこのアカウントで開く印つき
  assert.equal(e.G.folderUrl(), 'https://drive.google.com/drive/folders/' + r.folderId + '?authuser=owner%40example.com');
  // メニュー（フォームを開くと同じ小さな画面）
  e.ctx.openSalesFolder();
  assert.equal(e.ui.dialogs.length, 1);
  assert.equal(e.ui.dialogs[0].title, '予約者一覧のフォルダ');
  assert.match(e.ui.dialogs[0].html, /予約者一覧のフォルダを開く<\/a>/);
  assert.match(e.ui.dialogs[0].html, /開かずにこのフォルダへ入れてください/);
  assert.equal(typeof e.ctx.readSalesNow, 'function');
});

test('フォルダ: ゴミ箱なら作り直さず「ゴミ箱から戻してください」。見つからない（404）ときだけ初期設定とメニューで作り直す（毎晩の読み込みでは作らない）', () => {
  const e = env();
  e.put('予約者一覧_20261201.csv', csv(NOV));
  e.read();
  const before = e.svc.script['SALES_M_2026-11'];
  // ゴミ箱
  e.folder().trashed = true;
  const r = e.read();
  assert.equal(r.error, '予約者一覧のフォルダがゴミ箱にあります。ゴミ箱から戻してください');
  assert.equal(e.svc.script['SALES_M_2026-11'], before, '月の数は前のまま');
  assert.equal(e.svc.script.SALES_SIG, undefined, '戻したら読み直す');
  assert.deepEqual(plain(e.G.notes()), ['予約者一覧のフォルダがゴミ箱にあります。ゴミ箱から戻してください']);
  const creates = e.svc.drive.createCalls.length;
  const ens = plain(e.G.ensureFolders());
  assert.equal(ens.kind, 'trash');
  assert.equal(ens.made, false);
  assert.equal(e.svc.drive.createCalls.length, creates, '作り直さない');
  e.ctx.openSalesFolder();
  assert.equal(e.ui.dialogs.length, 0);
  assert.equal(e.ui.alerts.pop().msg, '予約者一覧のフォルダがゴミ箱にあります。ゴミ箱から戻してください');
  // 戻すと、次の夜に読み直して知らせも消える
  e.folder().trashed = false;
  const back = e.read();
  assert.equal(back.skipped, false);
  assert.deepEqual(plain(e.G.notes()), []);
  // 見つからない（ゴミ箱を空にした）: 毎晩の読み込みは作らずに知らせる
  const oldId = e.svc.script.SALES_FOLDER_ID;
  e.svc.drive.files.splice(e.svc.drive.files.findIndex((f) => f.id === oldId), 1);
  const gone = e.read();
  assert.equal(gone.error, '予約者一覧のフォルダが見つかりません。初期設定をやり直すと作り直します');
  assert.equal(e.svc.drive.createCalls.length, creates);
  assert.equal(e.svc.script['SALES_M_2026-11'], before);
  // 初期設定（とメニュー）では作り直す
  const re = plain(e.G.ensureFolders());
  assert.equal(re.made, true);
  assert.notEqual(re.folderId, oldId);
  assert.ok(re.matchId);
  assert.equal(re.remade, true);
  // 宿に渡した説明の文はそのままで、前に入れた一覧の入れ直しをお願いする文を続ける（12/9 見直し）
  assert.equal(e.G.setupLine(re), '予約者一覧のフォルダ「予約者一覧（見本の宿）」をドライブに作りました（だれとも共有していません）。' +
    '前のフォルダが見つからなかったので、新しく作りました。前に入れた予約者一覧は、このフォルダに入れ直してください');
  // 2回目の初期設定（作り直していない）は「そのまま使います」（カレンダー・フォームの行と同じ。12/9 夜）
  const again = plain(e.G.ensureFolders());
  assert.deepEqual([again.made, again.remade], [false, false]);
  assert.equal(e.G.setupLine(again), '予約者一覧のフォルダ「予約者一覧（見本の宿）」はそのまま使います（だれとも共有していません）');
});

test('フォルダ: 共有されている・持ち主のほかに見られる人がいる・共有ドライブにある・中のファイルが共有されているときは読まない（開くことはできる）', () => {
  const cases = [
    ['共有の印', (e) => { e.folder().shared = true; }, ''],
    ['見られる人', (e) => { e.folder().permissionIds = ['owner', 'p-2']; }, ''],
    ['共有ドライブ', (e) => { e.folder().driveId = 'sd-1'; delete e.folder().shared; }, ''],
    ['中のファイル', (e) => { e.svc.drive.files.find((f) => f.name === '予約者一覧_20261201.csv').shared = true; }, '（予約者一覧_20261201.csv）'],
    ['「突き合わせ用」', (e) => { e.svc.drive.files.find((f) => f.id === e.matchId).permissionIds = ['owner', 'anyoneWithLink']; }, '（突き合わせ用）']
  ];
  cases.forEach(([name, make, tail]) => {
    const e = env();
    e.put('予約者一覧_20261201.csv', csv(NOV));
    e.read();
    const before = e.svc.script['SALES_M_2026-11'];
    const media = e.svc.drive.mediaCalls.length;
    make(e);
    const r = e.read({ force: true });
    assert.equal(r.error, '予約者一覧のフォルダが共有されています。お名前が入るので共有を外してください' + tail, name);
    assert.equal(e.svc.drive.mediaCalls.length, media, name + ': 中身を取らない');
    assert.equal(e.svc.script['SALES_M_2026-11'], before, name + ': 月の数は前のまま');
    assert.equal(e.svc.script.SALES_SIG, undefined, name);
    assert.deepEqual(plain(e.G.notes()), [r.error], name);
    // 共有ドライブのフォルダは supportsAllDrives を付けて見る（付けないと見つからないと出る）
    assert.ok(e.svc.drive.getCalls.every((c) => c.opt.supportsAllDrives === true), name);
    assert.ok(e.svc.drive.listCalls.every((c) => c.supportsAllDrives === true && c.includeItemsFromAllDrives === true), name);
  });
  // 共有されたフォルダもメニューからは開く（共有を外すため）。文で知らせる
  const e = env();
  e.folder().shared = true;
  e.ctx.openSalesFolder();
  assert.equal(e.ui.dialogs.length, 1);
  assert.match(e.ui.dialogs[0].html, /共有されています。お名前が入るので共有を外してください/);
  assert.equal(e.G.setupLine(plain(e.G.ensureFolders())), '注意: 予約者一覧のフォルダが共有されています。お名前が入るので共有を外してください');
});

test('フォルダ: 見つからないのとは別の失敗（get・list）は「次の夜にもう一度読みます」。月の数は前のまま、印を消す。例外は出さない', () => {
  const e = env();
  e.put('予約者一覧_20261201.csv', csv(NOV));
  e.read();
  const before = e.svc.script['SALES_M_2026-11'];
  e.svc.drive.failGet = 'Backend Error';
  let r = e.read();
  assert.equal(r.error, 'ドライブが読めませんでした。次の夜にもう一度読みます');
  assert.equal(e.svc.script['SALES_M_2026-11'], before);
  assert.equal(e.svc.script.SALES_SIG, undefined);
  assert.equal(e.svc.script.SALES_FOLDER_ID, e.folderId, 'ID はそのまま（作り直さない）');
  e.svc.drive.failGet = '';
  e.svc.drive.failList = { message: 'Rate Limit Exceeded', code: 403 };
  r = e.read();
  assert.equal(r.error, 'ドライブが読めませんでした。次の夜にもう一度読みます');
  assert.equal(e.svc.script['SALES_M_2026-11'], before);
  // 今すぐ読むで押した人には「少し待ってからもう一度押してください」
  e.ctx.readSalesNow();
  assert.equal(e.ui.alerts.pop().msg, 'ドライブが読めませんでした。少し待ってからもう一度押してください');
  assert.deepEqual(plain(e.G.notes()), ['ドライブが読めませんでした。次の夜にもう一度読みます'], '毎朝のメールには次の夜と出す');
  e.svc.drive.failList = '';
  // 思わぬ失敗（例外の文にお名前が入っていても、外に出さない）
  e.ctx.YSales.readFile = () => { throw new Error('仮名 太郎 090-0000-1234 の行'); };
  r = e.read({ force: true });
  assert.equal(r.error, 'ドライブが読めませんでした。次の夜にもう一度読みます');
  assert.deepEqual(leaks(everything(e, [JSON.stringify(r)])), []);
  // フォルダの ID がまだない（前の版から上げた）ときは、毎晩の読み込みでも作るだけ作る
  const n = env({ noFolder: true });
  const first = n.read();
  assert.equal(first.error, '');
  assert.ok(n.svc.script.SALES_FOLDER_ID && n.svc.script.SALES_MATCH_ID);
  assert.equal(n.month('2026-11').state, 'まだ');
});

// ---- 読む ----

test('読む: 月ごとの合計・読んだ時刻・知らせ・印を1回の setProperties で書く。月は入れた月から今月まで。AI は呼ばない。中身は alt=media で取る', () => {
  const e = env();
  const f = e.put('予約者一覧_20261201.csv', csv(NOV));
  const w0 = e.svc.propWrites.length;
  const r = e.read();
  assert.deepEqual([r.skipped, r.deferred, r.error, r.files, r.unreadable, r.rows, r.badRows], [false, false, '', 1, 0, 5, 0]);
  const w = e.svc.propWrites.slice(w0);
  assert.equal(w.filter((x) => x.op === 'setProperties').length, 1, '1回でまとめて書く');
  assert.equal(w.filter((x) => x.op === 'setProperty').length, 0);
  assert.ok(w.every((x) => !x.deleteAllOthers));
  assert.deepEqual(w.find((x) => x.op === 'setProperties').keys.sort(),
    ['SALES_M_2026-11', 'SALES_M_2026-12', 'SALES_PROBLEMS', 'SALES_READ_AT', 'SALES_SIG'].sort());
  const mo = e.month('2026-11');
  assert.deepEqual([mo.state, mo.startDay, mo.sales, mo.bookings, mo.roomNights, mo.files, mo.expected, mo.short], ['ok', '2026-11-10', NOV_SALES, 4, 4, 1, 1, false]);
  assert.deepEqual(mo.bySite, [{ name: 'じゃらん', amount: 68888, count: 2 }, { name: '楽天トラベル', amount: 56666, count: 2 }]);
  assert.deepEqual(mo.byTou.filter((t) => t.count).map((t) => [t.name, t.amount, t.count]), [['暁', 73333, 2], ['若草', 52221, 2]]);
  assert.equal(e.month('2026-12').state, 'まだ', '今月は出さない');
  assert.equal(e.svc.script.SALES_READ_AT, String(e.now()));
  assert.equal(e.G.readAt(), e.now());
  assert.match(e.G.problemKey(), /^[0-9a-f]{8}$/);
  // 画面とメールに渡す形
  const months = plain(e.G.monthsFor('2026-12-03'));
  assert.deepEqual(Object.keys(months), ['2026-11', '2026-12']);
  assert.equal(plain(e.ctx.YReports.siteOf(months, 2026, 11)).sales, NOV_SALES);
  assert.deepEqual(plain(e.G.notes()), []);
  // AI は呼ばない。外への呼び出しはドライブの中身だけ（このアカウントの鍵で。共有ドライブの印つき）
  assert.equal(e.svc.fetch.calls.length, 0);
  assert.deepEqual(plain(e.svc.drive.mediaCalls), [{ id: f.id, allDrives: true, auth: 'Bearer token' }]);
  // プロパティの大きさ（1つ 9KB・全部で 500KB まで）
  const vals = Object.values(e.svc.script);
  assert.ok(vals.every((v) => Buffer.byteLength(v, 'utf8') < 9 * 1024));
  assert.ok(vals.reduce((n, v) => n + Buffer.byteLength(v, 'utf8'), 0) < 500 * 1024);
  // 人が置いたファイルは動かさない・消さない・名前を変えない
  assert.deepEqual([f.name, f.parents, f.trashed], ['予約者一覧_20261201.csv', [e.folderId], false]);
});

test('読む: 印が前と同じなら読まない。設定の表・ファイルが変わる・月が変わると読み直す。範囲を出た古い月は消す', () => {
  const e = env({ setup: '2025-10-01 10:00' });
  e.put('予約者一覧_20261201.csv', csv(NOV));
  e.read();
  assert.equal(Object.keys(e.svc.script).filter((k) => k.indexOf('SALES_M_') === 0).length, 13, '多くて13か月');
  assert.ok(e.svc.script['SALES_M_2025-12'] && !e.svc.script['SALES_M_2025-11']);
  const media = () => e.svc.drive.mediaCalls.length;
  const w0 = e.writes();
  const again = e.read();
  assert.equal(again.skipped, true);
  assert.equal(media(), 1);
  assert.equal(e.writes(), w0, '何も書かない');
  // 部屋タイプの表を変えた
  e.ctx.YSheets.setSetting('予約者一覧の部屋タイプ（棟の名前がないもの）', 'ゲストハウス=ひなた');
  assert.equal(e.read().skipped, false);
  assert.equal(media(), 2);
  assert.equal(e.read().skipped, true);
  // CSV でないファイルを足した（知らせを出すために読み直す）
  e.put('メモ.xlsx', 'x', { mimeType: XLSX });
  assert.equal(e.read().skipped, false);
  assert.deepEqual(plain(e.G.notes()), ['CSV でないので読んでいないファイルがあります（メモ.xlsx）']);
  // 月が変わった（今月だった12月が出せる月になる）
  e.set('2027-01-03 02:00');
  const jan = e.read();
  assert.equal(jan.skipped, false);
  assert.ok(e.svc.script['SALES_M_2027-01']);
  assert.equal(e.svc.script['SALES_M_2025-12'], undefined, '13か月より前の月は消す');
  assert.equal(Object.keys(e.svc.script).filter((k) => k.indexOf('SALES_M_') === 0).length, 13);
  // 今すぐ読む（force）は、印が同じでも読む
  const n = media();
  e.read({ force: true });
  assert.equal(media(), n + 1);
});

test('読む: 取れなかったファイルがある回は月の数を書き換えず（前のまま）、知らせと読んだ時刻だけを書いて印を残さない。次の夜に読み直す。混んでいる（429）ときは1回だけ待って取り直す', () => {
  const e = env({ files: 2 });
  e.put('予約者一覧_20261201.csv', csv(NOV));
  const b = e.put('予約者一覧_20261202.csv', csv([row({ no: 'RK-70021', ci: '2026/11/25', amt: '30,001' }), row({ no: 'RK-70022', ci: '2026/11/26', amt: '20,002', site: 'じゃらん' })]));
  // 初めての回で1本取れない: 月の数はまだ書かない（残りの本数で書くと「2本のうち1本」と出るため）
  e.svc.drive.mediaFail[b.id] = 403;
  const r = e.read();
  assert.equal(r.error, '');
  assert.deepEqual([r.files, r.failed], [1, 1]);
  assert.equal(e.svc.script.SALES_SIG, undefined, '印を残さない');
  assert.equal(e.month('2026-11'), null, '取れた一覧だけの数は書かない');
  assert.ok(Number(e.svc.script.SALES_READ_AT) > 0, '読んだ時刻は書く');
  assert.deepEqual(plain(e.G.notes()), ['ドライブが読めませんでした。次の夜にもう一度読みます（取れなかった一覧 1本: 予約者一覧_20261202.csv。売上の数は前に読めたときのままです）']);
  // 次の夜（force なし）にもう一度読む
  delete e.svc.drive.mediaFail[b.id];
  const next = e.read();
  assert.equal(next.skipped, false);
  assert.equal(next.files, 2);
  assert.ok(e.svc.script.SALES_SIG);
  const full = e.month('2026-11');
  assert.deepEqual([full.sales, full.files, full.state, full.short], [NOV_SALES + 30001 + 20002, 2, 'ok', false]);
  assert.deepEqual(plain(e.G.notes()), []);
  // 見直しの手順: 印が変わる夜（CSV でないファイルを足した）に、1本が 500 を2回返す。月の数は前のまま（減らない・「まだ」にならない）
  e.add(24 * 3600000);
  e.put('メモ.txt', 'x', { mimeType: 'text/plain' });
  e.svc.drive.mediaFail[b.id] = [500, 500];
  const w0 = e.svc.propWrites.length;
  const bad = e.read();
  assert.deepEqual([bad.files, bad.failed, bad.skipped], [1, 1, false]);
  assert.deepEqual(e.month('2026-11'), full, '月の数は前に読めたときのまま');
  assert.equal(e.svc.script.SALES_SIG, undefined, '次の夜に読み直す');
  const wrote = e.svc.propWrites.slice(w0).filter((w) => w.op === 'setProperties');
  assert.equal(wrote.length, 1);
  assert.deepEqual(wrote[0].keys.sort(), ['SALES_PROBLEMS', 'SALES_READ_AT'], '書くのは知らせと読んだ時刻だけ');
  assert.deepEqual(plain(e.G.notes()), [
    'ドライブが読めませんでした。次の夜にもう一度読みます（取れなかった一覧 1本: 予約者一覧_20261202.csv。売上の数は前に読めたときのままです）',
    'CSV でないので読んでいないファイルがあります（メモ.txt）'
  ]);
  // 毎朝のメールの売上の段も前の数のまま（「数が変わりました」も「まだ見つかりません」も出ない）
  const mo = plain(e.ctx.YReports.month([], 2026, 11, [], null, '2026-11-10', e.G.monthsFor('2026-12-04')['2026-11']));
  const mail = plain(e.ctx.YReports.salesMail(mo, { today: '2026-12-04', expected: 2, notes: e.G.notes(), month: '2026-11', sent: '', firstSeen: '2026-12-03' }));
  assert.match(mail.lines[0], /^11月の売上（チェックインの月）: 175,557円/);
  assert.doesNotMatch(mail.lines.join('\n'), /まだ見つかりません|数が変わりました|2本のうち1本/);
  // 取れるようになった夜に読み直す
  delete e.svc.drive.mediaFail[b.id];
  assert.equal(e.read().failed, 0);
  assert.ok(e.svc.script.SALES_SIG);
  assert.deepEqual(plain(e.G.notes()), ['CSV でないので読んでいないファイルがあります（メモ.txt）']);
  // 429 は待って取り直す
  e.svc.drive.mediaFail[b.id] = [429];
  const n = e.svc.drive.mediaCalls.length;
  const again = e.read({ force: true });
  assert.equal(again.files, 2);
  assert.equal(e.svc.drive.mediaCalls.length, n + 3);
  assert.ok(e.svc.script.SALES_SIG);
  // 今すぐ読むの結果にも、取れなかった一覧と、売上の数が前のままだと出る
  e.svc.drive.mediaFail[b.id] = [500, 500];
  const now = plain(e.G.readNow());
  assert.equal(now.failed, 1);
  const msg = e.ui.alerts.pop().msg;
  assert.match(msg, /ドライブから取れなかった一覧: 1本（売上の数は前に読めたときのままです）/);
  assert.match(msg, /ドライブが読めませんでした。少し待ってからもう一度押してください（取れなかった一覧 1本: 予約者一覧_20261202\.csv/);
  assert.deepEqual(e.month('2026-11'), full);
});

test('読む: 始めてから5分を過ぎたら読むのをやめて後回し（何も書かない・印も残さない）', () => {
  const e = env();
  ['予約者一覧_20261201.csv', '予約者一覧_20261202.csv', '予約者一覧_20261203.csv'].forEach((name, i) => {
    e.put(name, csv([row({ no: 'RK-7010' + i, ci: '2026/11/2' + i, amt: String(10000 + i) })]));
  });
  // 始める前に5分を過ぎている
  const late = e.read({ startedAt: e.now() - 5 * 60 * 1000 - 1 });
  assert.equal(late.deferred, true);
  assert.equal(e.svc.drive.mediaCalls.length, 0);
  assert.equal(e.svc.drive.listCalls.length, 0, 'ドライブも見ない');
  // 1本取るのに3分かかる: 3本目の前で5分を過ぎる
  e.svc.drive.onMedia = () => e.add(3 * 60 * 1000);
  const w0 = e.writes();
  const mid = plain(e.G.readAll({ startedAt: e.now() }));
  assert.equal(mid.deferred, true);
  assert.equal(e.svc.drive.mediaCalls.length, 2);
  assert.equal(e.writes(), w0, '何も書かない');
  assert.equal(e.svc.script.SALES_SIG, undefined);
  assert.equal(e.svc.script['SALES_M_2026-11'], undefined);
});

test('読む: UTF-8（BOM あり・なし）とシフト JIS（windows-31j。だめなら Shift_JIS）', () => {
  // BOM あり
  let e = env();
  e.put('予約者一覧_20261201.csv', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(csv(NOV), 'utf8')]));
  e.read();
  assert.equal(e.month('2026-11').sales, NOV_SALES);
  assert.deepEqual(e.svc.blob.charsets, ['utf-8']);
  // BOM なし
  e = env();
  e.put('予約者一覧_20261201.csv', Buffer.from(csv(NOV), 'utf8'));
  e.read();
  assert.equal(e.month('2026-11').sales, NOV_SALES);
  // シフト JIS（Excel で保存し直した一覧など）
  e = env();
  e.put('予約者一覧_20261201.csv', Buffer.from(SJIS_HEX, 'hex'), { mimeType: 'application/vnd.ms-excel' });
  e.read();
  let mo = e.month('2026-11');
  assert.deepEqual([mo.sales, mo.bookings], [77777, 2]);
  assert.deepEqual(e.svc.blob.charsets, ['windows-31j']);
  // windows-31j が使えないときは Shift_JIS
  e = env();
  e.svc.blob.badCharsets.push('windows-31j');
  e.put('予約者一覧_20261201.csv', Buffer.from(SJIS_HEX, 'hex'));
  e.read();
  mo = e.month('2026-11');
  assert.deepEqual([mo.sales, mo.bookings], [77777, 2]);
  assert.deepEqual(e.svc.blob.charsets, ['windows-31j', 'shift_jis']);
  // 棟ごとに1件なので棟の合計は1件の額と同じになる。ここではお名前・電話・予約番号だけを見る
  assert.deepEqual(leaks(everything(e), true), []);
});

test('読む: 名前に「.csv」を含むか種類が CSV なら読む（「… .csv のコピー」も）。ほかは名前だけ知らせる。中のフォルダも読む・「突き合わせ用」は読まない', () => {
  const e = env({ files: 2 });
  const a = e.put('予約者一覧_20261201.csv', csv(NOV));
  const copy = e.put('予約者一覧_20261201.csv のコピー', csv(NOV));
  const byType = e.put('data', csv(NOV), { mimeType: 'application/vnd.ms-excel' });
  const octet = e.put('予約者一覧_20261201 (1).CSV', csv(NOV), { mimeType: 'application/octet-stream' });
  const x = e.put('予約者一覧_20261201.xlsx', 'PK', { mimeType: XLSX });
  const sh = e.put('予約者一覧_20261201', '', { mimeType: 'application/vnd.google-apps.spreadsheet' });
  const sub = e.svc.drive.folder('12月', e.folderId);
  const b = e.svc.drive.add({ name: 'B.csv', parents: [sub.id], content: csv([row({ no: 'RK-70031', ci: '2026/11/27', amt: '20,004' }), row({ no: 'RK-70032', ci: '2026/11/28', amt: '10,003', site: 'じゃらん' })]),
    createdTime: '2026-12-02T01:00:00.000Z' });
  const m = e.svc.drive.add({ name: '突き合わせ.csv', parents: [e.matchId], content: csv(NOV) });
  const r = e.read();
  const got = e.svc.drive.mediaCalls.map((c) => c.id);
  assert.deepEqual(got.sort(), [a.id, copy.id, byType.id, octet.id, b.id].sort());
  assert.ok(got.indexOf(x.id) < 0 && got.indexOf(sh.id) < 0 && got.indexOf(m.id) < 0);
  assert.equal(r.files, 5);
  const mo = e.month('2026-11');
  assert.equal(mo.files, 2, '同じ中身の一覧は1本に数える');
  assert.equal(mo.sales, NOV_SALES + 20004 + 10003, '同じ一覧を何回入れても1本の分だけ');
  assert.deepEqual(plain(e.G.notes()), [
    'スプレッドシートに変わったファイルは読めません。CSV のまま入れ直してください（予約者一覧_20261201）',
    'CSV でないので読んでいないファイルがあります（予約者一覧_20261201.xlsx）'
  ]);
  // 人が置いたファイルは読むだけ
  assert.ok([a, copy, byType, octet, x, sh, b, m].every((f) => !f.trashed));
  assert.equal(e.svc.drive.createCalls.length, 2, '初めのフォルダ2つのほかは作らない');
});

test('読む: お名前・住所・電話・予約番号・1件の金額は、プロパティ・知らせ・今すぐ読むの結果・ログのどこにも出ない（1列ずれた行・知らない言葉も）', () => {
  const e = env({ files: 2 });
  e.put('予約者一覧_20261201.csv', csv(NOV));
  // お名前の「,」で1列ずれた行・電話番号の入った部屋タイプ・知らない状態
  const text = csv([
    row({ no: 'RK-70011', ci: '2026/11/23', amt: '20,002', rt: 'ゲストハウス 090-0000-1234' }),
    row({ no: 'RK-70012', ci: '2026/11/24', amt: '20,004', rt: 'ゲストハウス 090-0000-1234' }),
    row({ no: 'RK-70013', ci: '2026/11/25', amt: '10,003', st: '仮押さえ' })
  ]) + 'RK-70014,仮名,六郎,架空県架空市1-1,090-0000-1234,予約,2026/11/26,楽天トラベル,1泊,2名,2名,,1室,現地払い,"30,001",,"30,001",架空のプラン,【暁】一棟貸し,2026/10/05 10:00,\r\n';
  e.put('予約者一覧_20261202.csv', text);
  const r = e.read();
  assert.equal(r.badRows, 1);
  assert.deepEqual(plain(e.G.notes()), ['読めない一覧があります（予約者一覧_20261202.csv の5行目: 列の数が違います）']);
  assert.deepEqual(plain(r.words), {
    statuses: [{ text: '仮押さえ', count: 1 }],
    roomTypes: [{ text: 'ゲストハウス （数字）', why: '名前がない', count: 2 }]
  });
  const mo = e.month('2026-11');
  assert.equal(mo.sales, NOV_SALES + 20002 + 20004);
  assert.equal(mo.badRows, 1);
  assert.equal(mo.unknownStatus, 1);
  // 今すぐ読む（鍵を取って読む。件数と言葉だけ）
  e.ctx.readSalesNow();
  const a = e.ui.alerts.pop();
  assert.equal(a.title, '予約者一覧を今すぐ読む');
  assert.equal(a.msg, [
    '読んだ予約者一覧: 2本',
    '読めた行: 8行',
    '数えなかった行: 1行',
    '棟が分からない部屋タイプ: ゲストハウス （数字）（名前がない） 2件',
    '分からない状態: 仮押さえ 1件',
    '',
    '知らせ:',
    '- 読めない一覧があります（予約者一覧_20261202.csv の5行目: 列の数が違います）'
  ].join('\n'));
  // 突き合わせも通してから、全部を探す
  e.svc.drive.add({ name: '突き合わせ.csv', parents: [e.matchId], content: text });
  e.svc.script.TRY_FROM = String(jst('2026-09-01 00:00'));
  e.ctx.YMatchGas.compareFolder(true);
  assert.deepEqual(leaks(everything(e, [JSON.stringify(r.problems), r.error])), []);
  assert.deepEqual(e.svc.logs, []);
  assert.deepEqual(e.consoleOut, []);
});

test('読む: 読めない一覧と読めない行は1本につき初めの3行と行の数まで。プロパティ1つに入るまで減らす', () => {
  const e = env();
  e.put('予約者一覧_20261201.csv', csv(NOV));
  const bad = csv([row({ no: 'RK-70041', ci: '2026/11/23' })]) + ['x', 'y', 'z', 'w', 'v'].map((s, i) => 'RK-7005' + i + ',' + s + ',' + s + ',' + H.slice(3).map(() => '').join(',') + ',extra').join('\r\n') + '\r\n';
  for (let i = 0; i < 14; i++) e.put('読めない' + i + '.csv', bad);
  e.put('見出しなし.csv', 'a,b,c\r\n1,2,3\r\n');
  for (let i = 0; i < 30; i++) e.put('写真' + i + 'とても長い名前のファイルでプロパティを大きくする.jpg', 'x', { mimeType: 'image/jpeg' });
  const r = e.read();
  assert.equal(r.unreadable, 1);
  const p = e.svc.script.SALES_PROBLEMS;
  assert.ok(Buffer.byteLength(p, 'utf8') <= 8500 && p.length * 2 <= 8500, String(p.length));
  const notes = plain(e.G.notes());
  // 読めない一覧（あとに置いた物でも）を先に出す
  assert.equal(notes[0], '読めない一覧があります（見出しなし.csv: 見出しが見つかりません（文字コードか形の違う一覧かもしれません））');
  assert.deepEqual(notes.slice(1, 5), [
    '読めない一覧があります（読めない0.csv の3行目: 列の数が違います）',
    '読めない一覧があります（読めない0.csv の4行目: 列の数が違います）',
    '読めない一覧があります（読めない0.csv の5行目: 列の数が違います）',
    '読めない一覧があります（読めない0.csv: ほかに2行が読めません）'
  ], '初めの3行と「ほかに」の1行');
  assert.ok(notes.includes('読めない一覧があります（ほかに5本）'), '10本まで');
  assert.equal(notes.filter((n) => /^CSV でないので/.test(n)).length, 11);
  assert.equal(notes[notes.length - 1], 'CSV でないので読んでいないファイルがあります（ほかに20本）');
  assert.ok(Object.values(e.svc.script).every((v) => Buffer.byteLength(v, 'utf8') < 9 * 1024));
});

test('読む: 設定「月のまとめに売上を出す」がいいえなら毎晩は読まない（今すぐ読むと突き合わせは使える）。本数の設定を月の数に入れる', () => {
  const e = env({ files: 4 });
  e.put('予約者一覧_20261201.csv', csv(NOV));
  e.ctx.YSheets.setSetting('月のまとめに売上を出す', 'いいえ');
  const r = e.read();
  assert.equal(r.skipped, true);
  assert.equal(e.svc.drive.mediaCalls.length, 0);
  const f = e.read({ force: true });
  assert.equal(f.files, 1);
  const mo = e.month('2026-11');
  assert.deepEqual([mo.expected, mo.files, mo.short], [4, 1, true]);
  assert.equal(plain(e.G.matchRows('now')).kind, 'empty');
});

test('毎朝のメールの印・消す: 印は送ったあとに書く形だけ持つ。clear は月の数・印・時刻・知らせ・メールの印を消し、フォルダの ID は残す', () => {
  const e = env();
  e.put('予約者一覧_20261201.csv', csv(NOV));
  e.read();
  assert.deepEqual(plain(e.G.mailState()), {});
  assert.equal(e.G.saveMailState(null), false);
  assert.equal(e.svc.script.SALES_MAIL, undefined);
  assert.equal(e.G.saveMailState({ month: '2026-11', sent: 'ab12cd34', firstSeen: '2026-12-02', sentOn: '2026-12-03', before: '', extra: 'x' }), true);
  assert.deepEqual(plain(e.G.mailState()), { month: '2026-11', sent: 'ab12cd34', firstSeen: '2026-12-02', sentOn: '2026-12-03', before: '' });
  e.svc.script.SALES_MAIL = '{壊れた';
  assert.deepEqual(plain(e.G.mailState()), {});
  // 毎朝のメールの売上の段（core）にそのまま渡せる
  const mo = plain(e.ctx.YReports.month([], 2026, 11, [], null, '2026-11-10', e.G.monthsFor('2026-12-03')['2026-11']));
  const mail = plain(e.ctx.YReports.salesMail(mo, Object.assign({ today: '2026-12-03', expected: 1, notes: e.G.notes() }, e.G.mailState())));
  assert.match(mail.lines[0], /^11月の売上（チェックインの月）: 125,554円/);
  assert.equal(e.G.saveMailState(mail.next), true);
  e.svc.script.SALES_ERROR = '2026-12-03 02:00 TypeError（1本目の一覧）';
  e.G.clear();
  const keys = Object.keys(e.svc.script).filter((k) => /^SALES_/.test(k)).sort();
  assert.deepEqual(keys, ['SALES_FOLDER_ID', 'SALES_MATCH_ID', 'SALES_OWNER'], 'フォルダの ID と作った人は残す');
  assert.equal(e.G.readAt(), 0);
  assert.equal(e.G.problemKey(), '');
  assert.deepEqual(plain(e.G.monthsFor('2026-12-03')), {});
});

test('ファイルの名前の出し方: URL・アドレス・長い数字は伏せる（8桁の日付は、どの一覧か分かるように残す）', () => {
  const e = env();
  const L = (s) => e.G.labelOf(s);
  assert.equal(L('予約者一覧_20261201.csv'), '予約者一覧_20261201.csv');
  assert.equal(L('予約者一覧_20261201.csv のコピー'), '予約者一覧_20261201.csv のコピー');
  assert.equal(L('仮_09000001234.csv'), '仮_（数字）.csv');
  assert.equal(L('予約者一覧_20261301.csv'), '予約者一覧_（数字）.csv', '日付でない8桁は伏せる');
  assert.equal(L('予約者一覧_20261201123000.csv'), '予約者一覧_（数字）.csv');
  assert.equal(L('kamei@example.com.csv'), '（アドレス）');
  assert.equal(L(''), '（名前なし）');
});

// ---- 突き合わせ（「突き合わせ用」フォルダ） ----

test('突き合わせ用: 見出しが同じ一覧は1つにつなぐ。行の場所は「◯◯.csv の12行目」。予約日で絞る（いまの台帳は初期設定の24時間前・試しは試しのはじめ）', () => {
  const e = env({ setup: '2026-12-17 10:00', now: '2027-01-05 09:00' });
  const M = (name, rows, head) => e.svc.drive.add({ name, parents: [e.matchId], content: csv(rows, head) });
  M('予約一覧1.csv', [row({ no: 'RK-71001', ci: '2026/12/20', booked: '2026/12/16 10:30' }), row({ no: 'RK-71002', ci: '2026/12/21', booked: '2026/12/15 10:00' })]);
  M('予約一覧2.csv', [row({ no: 'RK-71003', ci: '2026/12/22', booked: '2026/12/16' }), row({ no: 'RK-71004', ci: '2026/12/23', booked: '日付なし' })]);
  const H2 = ['予約番号', '状態', 'チェックイン日', 'サイト', '泊数', '客室', '部屋タイプ'];
  M('予約一覧3.csv', [['RK-71005', '予約', '2026/12/24', 'じゃらん', '1泊', '1室', '【蘭】']], H2);
  e.svc.drive.add({ name: '壊れた.csv', parents: [e.matchId], content: 'abc\r\n1,2\r\n' });
  e.svc.drive.add({ name: 'メモ.xlsx', parents: [e.matchId], content: 'PK', mimeType: XLSX });
  const r = plain(e.G.matchRows('now'));
  assert.equal(r.ok, true);
  assert.equal(r.lists, 3);
  assert.equal(r.groups.length, 2, '見出しが同じ2本は1つ');
  assert.deepEqual(r.groups[0].values[0], H);
  assert.deepEqual(r.groups[0].where, ['見出し', '予約一覧1.csv の2行目', '予約一覧2.csv の2行目', '予約一覧2.csv の3行目']);
  assert.deepEqual(r.groups[1].where, ['見出し', '予約一覧3.csv の2行目']);
  assert.equal(r.cut, 1, '予約日 2026/12/15 10:00 は初期設定（12/17 10:00）の24時間前より前');
  assert.deepEqual(r.lines, [
    '予約日が 2026-12-16 10:00 より前の 1行は比べていません（初期設定の24時間前より前に受けた予約）',
    '予約日の列がない一覧は、予約日で絞らずに比べました（予約一覧3.csv）',
    '予約日が読めない 1行は、予約日で絞らずに比べました',
    '読めない一覧があります（壊れた.csv: 見出しが見つかりません）',
    'CSV でないので読んでいないファイルがあります（メモ.xlsx）'
  ]);
  // 試しのはじめが分からなければ、絞らずにそう書く
  const t = plain(e.G.matchRows('try'));
  assert.equal(t.cut, 0);
  assert.equal(t.lines[0], '試しのはじめの日が分からないので、予約日で絞らずに比べました');
  e.svc.script.TRY_FROM = String(jst('2026-12-16 00:00'));
  const t2 = plain(e.G.matchRows('try'));
  assert.equal(t2.cut, 1);
  assert.equal(t2.lines[0], '予約日が 2026-12-16 00:00 より前の 1行は比べていません（試しのはじめより前に受けた予約）');
  delete e.svc.script.SETUP_AT;
  assert.equal(plain(e.G.matchRows('now')).lines[0], '初期設定の時刻が分からないので、予約日で絞らずに比べました');
  // 売上の読み込みには入らない（突き合わせ用は読まない）
  const read = e.read();
  assert.equal(read.files, 0);
});

test('突き合わせ: 2部屋の行は「（2室）」で見分ける。同じ予約が2回の文。シートにお名前・住所・電話を書かない', () => {
  const e = env({ setup: '2026-12-17 10:00', now: '2027-01-05 09:00' });
  e.svc.script.TRY_FROM = String(jst('2026-12-01 00:00'));
  const ledger = [
    { key: 'RK-72001#R3', numbers: 'RK-72001', status: '確定', roomId: 'R3', checkin: '2026-12-20', checkout: '2026-12-21', channel: '楽天トラベル' },
    { key: 'RK-72002#R1', numbers: 'RK-72002', status: '確定', roomId: 'R1', checkin: '2026-12-22', checkout: '2026-12-23', channel: 'じゃらん' }
  ];
  const sh = e.svc.ss.insertSheet('試しの台帳');
  sh.getRange(1, 1, ledger.length, 1).setValues(ledger.map((r) => [JSON.stringify(r)]));
  const text = csv([
    row({ no: 'RK-72001', ci: '2026/12/20', rooms: '2室', rt: '【若草】一棟貸し', booked: '2026/12/10 10:00' }),
    row({ no: 'RK-72002', ci: '2026/12/22', rt: '【朝霧】一棟貸し', booked: '2026/12/10 11:00' }),
    row({ no: 'RK-72002', ci: '2026/12/22', rt: '【暁】一棟貸し', booked: '2026/12/10 11:00' })
  ]);
  e.svc.drive.add({ name: '予約一覧_12月.csv', parents: [e.matchId], content: text });
  const r = plain(e.ctx.YMatchGas.compareFolder(true));
  assert.equal(r.ok, true, (r.missing || []).join('\n'));
  assert.equal(r.res.matched, 2);
  assert.equal(r.res.onlySheet.length, 1);
  const out = e.svc.ss.getSheetByName('突き合わせ').data;
  const only = out.find((x) => /^宿研だけにある(（電話など）)?$/.test(x[0]));
  assert.equal(only[3], '予約一覧_12月.csv の2行目（2室）');
  const dup = out.find((x) => x[0] === '宿研の一覧で同じ予約が2回');
  assert.equal(dup[3], '予約一覧_12月.csv の3行目');
  assert.equal(dup[4], '予約一覧_12月.csv の4行目と日付・取消・部屋・部屋の数のどれかが違う。あとの予約一覧_12月.csv の4行目を使った');
  assert.ok(r.lines.includes('予約日が 2026-12-01 00:00 より前の 0行は比べていません（試しのはじめより前に受けた予約）'));
  assert.deepEqual(leaks(JSON.stringify(out).replace(/RK-7200[12]#R\d/g, '')), [], 'セルの中身を写さない（台帳の予約キーのほか）');
  // メニューから（試しの台帳と比べる）
  e.ui.answer = 'YES';
  e.ctx.compareWithYadoken();
  const a = e.ui.alerts.pop();
  assert.equal(a.title, '宿研の一覧と突き合わせる');
  assert.match(a.msg, /^比べた範囲（チェックイン日）: 2026-12-20 〜 2026-12-22\n一致: 2件/);
  assert.match(a.msg, /どの予約かは「突き合わせ」シートにあります。$/);
});

test('突き合わせ: 一覧がない・読めない一覧だけ・共有されている・ゴミ箱のときは比べずに文を出す（「突き合わせ用」はゴミ箱なら作り直さない）', () => {
  let e = env();
  let r = plain(e.ctx.YMatchGas.compareFolder(false));
  assert.equal(r.ok, false);
  assert.equal(r.missing[0], '「突き合わせ用」フォルダに一覧がありません。宿研の予約一覧（CSV）を入れてから、もう一度押してください');
  e.svc.drive.add({ name: '写真.jpg', parents: [e.matchId], content: 'x', mimeType: 'image/jpeg' });
  r = plain(e.ctx.YMatchGas.compareFolder(false));
  assert.equal(r.missing[0], '「突き合わせ用」フォルダに一覧がありません。宿研の予約一覧（CSV）を入れてから、もう一度押してください\nCSV でないので読んでいないファイルがあります（写真.jpg）');
  // 読めない一覧だけ
  e.svc.drive.add({ name: '壊れた.csv', parents: [e.matchId], content: 'abc\r\n' });
  r = plain(e.ctx.YMatchGas.compareFolder(false));
  assert.equal(r.missing[0], '「突き合わせ用」フォルダの一覧が読めませんでした\n読めない一覧があります（壊れた.csv: 見出しが見つかりません）\nCSV でないので読んでいないファイルがあります（写真.jpg）');
  assert.equal(e.svc.ss.getSheetByName('突き合わせ'), null, 'シートは作らない');
  // 共有されている（中のファイル）
  e.svc.drive.add({ name: 'ok.csv', parents: [e.matchId], content: csv(NOV), shared: true });
  r = plain(e.ctx.YMatchGas.compareFolder(false));
  assert.equal(r.missing[0], '予約者一覧のフォルダが共有されています。お名前が入るので共有を外してください（ok.csv）');
  assert.equal(e.svc.drive.mediaCalls.filter((c) => c.id === e.svc.drive.files.find((f) => f.name === 'ok.csv').id).length, 0, '中身を取らない');
  // 「突き合わせ用」がゴミ箱
  e = env();
  const creates = e.svc.drive.createCalls.length;
  e.svc.drive.files.find((f) => f.id === e.matchId).trashed = true;
  r = plain(e.ctx.YMatchGas.compareFolder(false));
  assert.equal(r.missing[0], '「突き合わせ用」フォルダがゴミ箱にあります。ゴミ箱から戻してください');
  assert.equal(e.svc.drive.createCalls.length, creates);
  // 予約者一覧のフォルダが共有されている
  e = env();
  e.folder().shared = true;
  r = plain(e.ctx.YMatchGas.compareFolder(false));
  assert.equal(r.missing[0], '予約者一覧のフォルダが共有されています。お名前が入るので共有を外してください');
  // 予約者一覧のフォルダがゴミ箱
  e = env();
  e.folder().trashed = true;
  r = plain(e.ctx.YMatchGas.compareFolder(false));
  assert.equal(r.missing[0], '予約者一覧のフォルダがゴミ箱にあります。ゴミ箱から戻してください');
  // 予約日で全部の行を除いた（比べる日付の範囲が決まらないので比べない。台帳の全部を「台帳だけにある」にしない）
  e = env({ setup: '2026-12-17 10:00', now: '2027-01-05 09:00' });
  e.svc.drive.add({ name: '古い.csv', parents: [e.matchId], content: csv([row({ no: 'RK-73001', ci: '2026/12/20', booked: '2026/11/01 10:00' })]) });
  r = plain(e.ctx.YMatchGas.compareFolder(false));
  assert.equal(r.ok, false);
  assert.deepEqual(r.missing, [
    '「突き合わせ用」フォルダの一覧に、比べられる行がありませんでした',
    '予約日が 2026-12-16 10:00 より前の 1行は比べていません（初期設定の24時間前より前に受けた予約）'
  ]);
  assert.equal(e.svc.ss.getSheetByName('突き合わせ'), null);
  // 「突き合わせ用」が見つからない（404）ときは作り直して、一覧がないと出す
  e = env();
  e.svc.drive.files.splice(e.svc.drive.files.findIndex((f) => f.id === e.matchId), 1);
  r = plain(e.ctx.YMatchGas.compareFolder(false));
  assert.match(r.missing[0], /^「突き合わせ用」フォルダに一覧がありません/);
  assert.notEqual(e.svc.script.SALES_MATCH_ID, e.matchId);
});

// ---- 12/9 見直しの直し ----

test('読む: 範囲のいちばん古い月より前に出した一覧は取らない（5年分240本でも取るのは13か月分）。月の数は全部読んだときと同じ。遅いドライブでも5分おきの回で読みきれる（12/9 見直し）', () => {
  const e = env({ setup: '2021-01-01 10:00' });
  const all = [];
  let no = 0;
  for (let y = 2022; y <= 2026; y++) {
    for (let m = 1; m <= 12; m++) {
      const ym = y + String(m).padStart(2, '0');
      const prev = m === 1 ? (y - 1) + '/12' : y + '/' + String(m - 1).padStart(2, '0');
      for (let k = 0; k < 4; k++) {
        no += 1;
        const name = '予約者一覧_' + ym + '01_' + k + '.csv';
        const body = csv([row({ no: 'RK-9' + String(no).padStart(4, '0'), ci: prev + '/1' + k, amt: String(10000 + k) })]);
        const at = y + '-' + String(m).padStart(2, '0') + '-01T03:00:00.000Z';
        all.push(e.put(name, body, { createdTime: at, modifiedTime: at }));
      }
    }
  }
  // 名前に日付がない一覧は、ドライブに入った日で決める（古い物は取らない・新しい物は取る）
  all.push(e.put('一覧.csv', csv([row({ no: 'RK-98001', ci: '2024/04/20', amt: '7,777' })]), { createdTime: '2024-05-01T03:00:00.000Z', modifiedTime: '2024-05-01T03:00:00.000Z' }));
  all.push(e.put('今月の一覧.csv', csv([row({ no: 'RK-98002', ci: '2026/11/29', amt: '5,555' })]), { createdTime: '2026-12-02T03:00:00.000Z', modifiedTime: '2026-12-02T03:00:00.000Z' }));
  // 1本 0.8秒・5分おきの回を始めて2分半たってから読む（前は188本目で後回しになり、毎回やり直していた）
  e.svc.drive.onMedia = () => e.add(800);
  const r = plain(e.G.readAll({ startedAt: e.now() - 150000 }));
  assert.equal(r.deferred, false);
  assert.equal(r.files, 13 * 4 + 1, '2025/12/1 からの13か月分と、日付のない新しい1本');
  assert.equal(r.old, 240 - 13 * 4 + 1);
  assert.equal(r.oldBefore, '2025-12-01');
  assert.equal(e.svc.drive.mediaCalls.length, 13 * 4 + 1);
  assert.ok(e.svc.script.SALES_SIG);
  // 月の数は、全部の一覧を読んだときと同じ
  const reader = e.ctx.YSales.readerOf(e.ctx.YSheets.readRooms(), undefined);
  const files = all.map((f) => e.ctx.YSales.readFile(f.content.toString('utf8'), { id: f.id, name: f.name, created: f.createdTime, updated: f.modifiedTime, size: f.size, md5: f.md5Checksum }, reader));
  const keys = Object.keys(e.svc.script).filter((k) => k.indexOf('SALES_M_') === 0).sort();
  assert.equal(keys.length, 13);
  keys.forEach((k) => {
    const ym = k.slice(8);
    const want = plain(e.ctx.YSales.monthOf(files, Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), { reader, since: '2021-01-01', expected: 1, today: '2026-12-03' }));
    assert.deepEqual(e.month(ym), want, ym);
  });
  assert.equal(e.month('2026-11').sales, 10000 + 10001 + 10002 + 10003 + 5555);
  assert.equal(e.month('2025-12').sales, 10000 + 10001 + 10002 + 10003);
  // 今すぐ読むの結果に、古いので読まなかった本数が出る
  e.svc.drive.onMedia = null;
  e.G.readNow();
  assert.match(e.ui.alerts.pop().msg, /古いので読まなかった一覧: 189本（2025\/12\/1より前に出した物）/);
});

test('フォルダ: 作ったのと違うアカウントが押しても、そのアカウントのドライブに作り直さない・ID を書き換えない・何も書かない（12/9 見直し）', () => {
  const e = env();
  e.put('予約者一覧_20261201.csv', csv(NOV));
  e.read();
  assert.equal(e.svc.script.SALES_OWNER, 'owner@example.com', 'フォルダを作った人を覚える');
  const id = e.svc.script.SALES_FOLDER_ID;
  const creates = e.svc.drive.createCalls.length;
  const realUser = e.svc.globals.Session.getEffectiveUser;
  e.svc.globals.Session.getEffectiveUser = () => ({ getEmail: () => 'Family@Example.com' });
  try {
    const w0 = e.writes();
    const ens = plain(e.G.ensureFolders());
    assert.deepEqual([ens.kind, ens.made, ens.folderId], ['owner', false, '']);
    assert.equal(ens.problem, '予約者一覧のフォルダは、初期設定をしたアカウントのドライブにあります。そのアカウントでスプレッドシートを開いて押してください');
    assert.equal(e.G.setupLine(ens), '注意: ' + ens.problem);
    e.ctx.openSalesFolder();
    assert.equal(e.ui.dialogs.length, 0);
    assert.equal(e.ui.alerts.pop().msg, ens.problem);
    const r = e.read();
    assert.equal(r.error, ens.problem);
    e.G.readNow();
    assert.match(e.ui.alerts.pop().msg, /初期設定をしたアカウントのドライブにあります/);
    const m = plain(e.G.matchRows('now'));
    assert.deepEqual([m.ok, m.kind], [false, 'owner']);
    assert.equal(e.svc.drive.createCalls.length, creates, 'フォルダを作らない');
    assert.equal(e.svc.script.SALES_FOLDER_ID, id);
    assert.equal(e.writes(), w0, 'プロパティに何も書かない');
  } finally {
    e.svc.globals.Session.getEffectiveUser = realUser;
  }
  // 作った人なら今までどおり
  assert.equal(plain(e.G.ensureFolders()).kind, '');
  // 前の版で作ったフォルダ（作った人を覚えていない）は、見えた人を作った人とみなす
  delete e.svc.script.SALES_OWNER;
  plain(e.G.ensureFolders());
  assert.equal(e.svc.script.SALES_OWNER, 'owner@example.com');
  // アドレスが分からないときは、違うとみなさない
  e.svc.globals.Session.getEffectiveUser = () => ({ getEmail: () => '' });
  try {
    assert.equal(plain(e.G.ensureFolders()).kind, '');
  } finally {
    e.svc.globals.Session.getEffectiveUser = realUser;
  }
});

test('知らせ: 同じ名前の一覧が2本以上あるときは、入れた時刻を付けて見分ける（どの契約も「予約者一覧_YYYYMMDD.csv」で出るため。12/9 見直し）', () => {
  const e = env({ files: 4 });
  const bad = (no, ci, k) => row({ no, ci, amt: '読めない' + k });
  e.put('予約者一覧_20261201.csv', csv([NOV[0], bad('RK-70101', '2026/11/02', 'a')]), { createdTime: '2026-12-02T01:30:00.000Z' });
  e.put('予約者一覧_20261201.csv', csv([NOV[1], bad('RK-70102', '2026/11/03', 'b')]), { createdTime: '2026-12-02T01:00:00.000Z' });
  e.put('予約者一覧_20261201.csv', csv([NOV[2], bad('RK-70103', '2026/11/04', 'c')]), { createdTime: '2026-12-02T01:00:00.000Z' });
  e.put('予約者一覧_20261202.csv', csv([NOV[3], bad('RK-70104', '2026/11/05', 'd')]));
  e.read();
  const notes = plain(e.G.notes());
  assert.equal(notes.length, 4, notes.join('\n'));
  assert.match(notes[0], /^読めない一覧があります（予約者一覧_20261201\.csv（12\/2 10:00 に入れた物） の3行目: /);
  assert.match(notes[1], /^読めない一覧があります（予約者一覧_20261201\.csv（12\/2 10:00 に入れた物・2本目） の3行目: /);
  assert.match(notes[2], /^読めない一覧があります（予約者一覧_20261201\.csv（12\/2 10:30 に入れた物） の3行目: /);
  assert.match(notes[3], /^読めない一覧があります（予約者一覧_20261202\.csv の3行目: /, '名前が1本だけの一覧には付けない');
  assert.deepEqual(leaks(notes.join('\n'), true), []);
  // 突き合わせ用の一覧の行の場所も同じ名前の付け方
  e.svc.drive.add({ name: '予約一覧.csv', parents: [e.matchId], content: csv([row({ no: 'RK-70111', booked: '2026/11/20 10:00' })]), createdTime: '2026-12-02T01:00:00.000Z' });
  e.svc.drive.add({ name: '予約一覧.csv', parents: [e.matchId], content: csv([row({ no: 'RK-70112', booked: '2026/11/21 10:00' })]), createdTime: '2026-12-02T02:00:00.000Z' });
  const m = plain(e.G.matchRows('now'));
  assert.deepEqual(m.groups[0].where.slice(1), ['予約一覧.csv（12/2 10:00 に入れた物） の2行目', '予約一覧.csv（12/2 11:00 に入れた物） の2行目']);
});

test('読む: 思わぬ失敗は、例外の種類と止まった所だけを SALES_ERROR に残す（例外の文・セルの中身は書かない）。読めた回に消す（12/9 見直し）', () => {
  const e = env();
  e.put('予約者一覧_20261201.csv', csv(NOV));
  const real = e.ctx.YSheets.readRooms;
  e.ctx.YSheets.readRooms = () => { throw new Error('仮名 太郎 090-0000-1234'); };
  let r;
  try { r = e.read(); } finally { e.ctx.YSheets.readRooms = real; }
  assert.equal(r.error, 'ドライブが読めませんでした。次の夜にもう一度読みます');
  assert.match(e.svc.script.SALES_ERROR, /^2026-12-03 02:00 Error（部屋）$/);
  const realRead = e.ctx.YSales.readFile;
  e.ctx.YSales.readFile = () => { throw new TypeError('仮名 太郎'); };
  try { e.read(); } finally { e.ctx.YSales.readFile = realRead; }
  assert.match(e.svc.script.SALES_ERROR, /^2026-12-03 02:00 TypeError（1本目の一覧）$/);
  assert.deepEqual(leaks(everything(e), true), []);
  // 毎朝のメールの知らせには出さない（文は「ドライブが読めませんでした」だけ）
  assert.deepEqual(plain(e.G.notes()), ['ドライブが読めませんでした。次の夜にもう一度読みます']);
  e.read();
  assert.equal(e.svc.script.SALES_ERROR, undefined, '読めた回に消す');
  assert.equal(e.month('2026-11').sales, NOV_SALES);
});

test('今すぐ読む: 5分は押した時から数える（鍵を待った時間も入れる。メニューの1回6分は押した時からのため。12/9 見直し）', () => {
  const e = env();
  ['予約者一覧_20261201.csv', '予約者一覧_20261202.csv', '予約者一覧_20261203.csv', '予約者一覧_20261204.csv', '予約者一覧_20261205.csv'].forEach((name, i) => {
    e.put(name, csv([row({ no: 'RK-7020' + i, ci: '2026/11/1' + i, amt: String(10000 + i) })]));
  });
  e.ctx.LockService = { getScriptLock: () => ({ tryLock: () => { e.add(90000); return true; }, releaseLock: () => {} }) };
  e.svc.drive.onMedia = () => e.add(60000);
  const r = plain(e.G.readNow());
  assert.equal(r.deferred, true, '鍵を90秒待ち、1本1分: 5本目の前で押してから5分を過ぎる');
  assert.equal(e.svc.drive.mediaCalls.length, 4);
  assert.match(e.ui.alerts.pop().msg, /時間がかかったので、途中でやめました。もう一度押してください。/);
});

test('ソース: 正規表現に私用の字（U+E000〜U+F8FF）をそのまま書かない（貼り付けたときに落ちないように。12/9 見直し）', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'src', 'gas_sales.js'), 'utf8');
  assert.equal(/[-]/.test(src), false);
  const e = env({ noFolder: true });
  assert.equal(e.G.labelOf('予約者一覧_20261201.csv'), '予約者一覧_20261201.csv');
  assert.equal(e.G.labelOf('予約者一覧_20261201_20261202.csv'), '予約者一覧_20261201_20261202.csv');
});

// python3 の cp932 で作ったシフト JIS の一覧（CRLF。中身は架空。Ⅰ は NEC の特殊文字 0x8754）:
// SJ-80011,仮名 三子,予約,2026/11/17,楽天トラベル,1泊,1室,"36,363",【潮Ⅰ】一棟貸し,2026/10/03 09:00
// SJ-80012,仮名 四子,予約,2026/11/18,じゃらん,1泊,1室,"24,242",【暁】一棟貸し,2026/10/04 09:30
const SJIS_SHIO_HEX = '975c96f194d48d862c8f6894918ed28e8196bc2c8ff391d42c836083468362834e8343839393fa2c8354834383672c949190942c8b718eba2c8f6894' +
  '918e7895a58a7a2c959489ae835e834383762c975c96f193fa0d0a534a2d38303031312c89bc96bc208e4f8e712c975c96f12c323032362f31312f31' +
  '372c8a799356836783898378838b2c3194912c318eba2c2233362c333633222c817992aa8754817a88ea938f91dd82b52c323032362f31302f303320' +
  '30393a30300d0a534a2d38303031322c89bc96bc208e6c8e712c975c96f12c323032362f31312f31382c82b682e182e782f12c3194912c318eba2c22' +
  '32342c323432222c81798bc5817a88ea938f91dd82b52c323032362f31302f30342030393a33300d0a';

test('読む: シフト JIS の「潮Ⅰ」（NEC の特殊文字）は windows-31j で読める。Shift_JIS に落ちると Ⅰ は読めない字になるが、しおⅠ・Ⅱは1つの棟なので売上の棟は変わらない（偽物も本物の Java と同じ読み方。12/9 見直し）', () => {
  let e = env();
  e.put('予約者一覧_20261201.csv', Buffer.from(SJIS_SHIO_HEX, 'hex'));
  e.read();
  let mo = e.month('2026-11');
  assert.deepEqual(e.svc.blob.charsets, ['windows-31j']);
  assert.equal(mo.sales, 36363 + 24242);
  assert.deepEqual(mo.byTou.filter((t) => t.count).map((t) => [t.name, t.count]), [['暁', 1], ['しお', 1]]);
  assert.equal(mo.unknownTou.count, 0);
  // windows-31j が本物で使えなかったとき（落ちた先の Shift_JIS は Ⅰ を U+FFFD にする）
  e = env();
  e.svc.blob.badCharsets.push('windows-31j');
  e.put('予約者一覧_20261201.csv', Buffer.from(SJIS_SHIO_HEX, 'hex'));
  e.read();
  mo = e.month('2026-11');
  assert.deepEqual(e.svc.blob.charsets, ['windows-31j', 'shift_jis']);
  assert.equal(mo.sales, 36363 + 24242, '売上の合計は同じ');
  assert.match(e.svc.globals.Utilities.newBlob(Array.from(Buffer.from(SJIS_SHIO_HEX, 'hex'))).getDataAsString('Shift_JIS'), /【潮\uFFFD】/, 'Ⅰ は読めない字になる');
  // 「潮」で しお の棟に当たる（しおⅠ・Ⅱは1つの棟）。部屋を見分ける突き合わせでは、しおの組で比べることになる
  assert.deepEqual(mo.byTou.filter((t) => t.count).map((t) => [t.name, t.count]), [['暁', 1], ['しお', 1]]);
  assert.equal(mo.unknownTou.count, 0);
});

test('偽物: 本物より甘くしない（プロパティの 9KB・500KB、v3 にない項目名・崩れた q は 400、muteHttpExceptions なしの 404 は例外、Java の Shift_JIS。12/9 見直し）', () => {
  const e = env();
  const P = e.svc.globals.PropertiesService.getScriptProperties();
  assert.throws(() => P.setProperty('X', 'あ'.repeat(3100)), /Argument too large/);
  assert.throws(() => P.setProperties({ Y: 'a'.repeat(9300) }), /Argument too large/);
  let thrown = null;
  for (let i = 0; i < 80 && !thrown; i++) { try { P.setProperty('Z' + i, 'a'.repeat(9000)); } catch (err) { thrown = err; } }
  assert.match(String(thrown && thrown.message), /quota/);
  const total = Object.keys(e.svc.script).reduce((n, k) => n + Buffer.byteLength(k) + Buffer.byteLength(e.svc.script[k]), 0);
  assert.ok(total <= 500 * 1024 && total > 490 * 1024, String(total));
  const D = e.svc.globals.Drive;
  assert.throws(() => D.Files.get(e.folderId, { fields: 'id,nameX' }), (err) => err.details.code === 400);
  assert.throws(() => D.Files.list({ q: "'" + e.folderId + "' in parent", fields: 'files(id)' }), (err) => err.details.code === 400);
  assert.throws(() => D.Files.list({ q: "'" + e.folderId + "' in parents", fields: 'files(id),kind2' }), (err) => err.details.code === 400);
  assert.ok(D.Files.list({ q: "'" + e.folderId + "' in parents and trashed = false", fields: 'nextPageToken,files(id,name)' }).files);
  const U = e.svc.globals.UrlFetchApp;
  const url = 'https://www.googleapis.com/drive/v3/files/nai?alt=media&supportsAllDrives=true';
  assert.throws(() => U.fetch(url, { headers: {} }), /returned code 404/);
  assert.equal(U.fetch(url, { headers: {}, muteHttpExceptions: true }).getResponseCode(), 404);
  const B = e.svc.globals.Utilities.newBlob([0x87, 0x54, 0x41]);
  assert.equal(B.getDataAsString('Shift_JIS'), '�A');
  assert.equal(B.getDataAsString('windows-31j'), 'ⅠA');
});
