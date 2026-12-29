/**
 * 12/9 夜の直し（3人の確かめで出た must・should と小さな nit）のテスト。中身はすべて架空。
 * - 料金の「12.000」「1.500円」を12円・1円にしない（src/core_sales.js yen）。読めない言葉として残る（フォーム・【要確認】の✓とも）
 * - 真ん中の列が1つ欠けた行を読まない（src/core_sales.js rowsOf。更新日が空でも、ポイントの欄の数を宿泊支払額として数えない）
 * - Booking.com の止めの文の「写し」を「書かれた部屋名」に（src/core_check.js。文は test/core.test.js で見る）
 * - 毎朝のメールの字下げした行は、折れた2行目も下げる（src/core_reports.js mailHtml）
 * - ダッシュボード: 棟ごとの稼働率が狭い窓で重ならない・月ごとの表がはみ出すときは「左右にずらすと…」を出す（src/core_dash_html.js）
 * - リンクを出す小さな画面の高さを、文の長さで決める（src/gas_main.js openLinkDialog）
 * - 台帳の控えのフォルダも、作ったアカウントを覚えて、ほかのアカウントからは作り直さない（src/gas_backup.js）
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadGas, plain } = require('./load_gas.js');
const { makeServices, installClock } = require('./fakes.js');

const ctx = loadGas({});
const S = ctx.YSales;
const ROOMS = ctx.YSheets.ROOM_DEFAULTS.map((r) => ({ id: r[0], name: r[1], aliases: r[2], capacity: r[3] }));
const READER = S.readerOf(ROOMS);

function jst(s) {
  const [d, t] = s.split(' ');
  const [y, m, dd] = d.split('-').map(Number);
  const [hh, mi] = (t || '00:00').split(':').map(Number);
  return Date.UTC(y, m - 1, dd, hh - 9, mi);
}

// 宿研の予約者一覧の見出し（20列。形だけ。test/sales.test.js と同じ）
const H = ['予約番号', '宿泊者氏名', '宿泊者住所', '宿泊者電話番号', '状態', 'チェックイン日', 'サイト', '泊数', '合計人数', '大人人数', '小人人数', '客室',
  '支払方法', '宿泊支払額', 'ポイント / クーポン総利用額', '合計支払金額', 'プラン', '部屋タイプ', '予約日', '更新日'];
function row(o) {
  const d = Object.assign({ no: '', name: '試験 花子', addr: '架空県架空市1-2-3', tel: '000-1111-2222', st: '予約', ci: '2026/11/05', site: '楽天トラベル', n: '1泊',
    people: '2名', rooms: '1室', amt: '30,000', pt: '', rt: '【暁】一棟貸し', booked: '2026/10/01 10:00', upd: '' }, o);
  return [d.no, d.name, d.addr, d.tel, d.st, d.ci, d.site, d.n, d.people, '2名', '', d.rooms, '現地払い', d.amt, d.pt, d.amt, '架空のプラン', d.rt, d.booked, d.upd];
}
function cell(v) { v = String(v); return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
const line = (r) => r.map(cell).join(',');
const file = (text) => S.readFile(text, { id: 'f1', name: '予約者一覧_20261201.csv', created: '2026-12-03 09:00', updated: '2026-12-03 09:00' }, READER);

// ---- 料金の「12.000」 ----

test('料金: 「12.000」「1.500円」「１２．０００」（3桁ごとの区切りに点を打った形）は読まない。小数の「12000.0」「36,000.00」と「12.5」は今までどおり', () => {
  for (const v of ['12.000', '1.500円', '１２．０００', '¥12.000', '999.999']) assert.equal(S.yen(v), null, JSON.stringify(v));
  for (const [v, want] of [['12000.0', 12000], ['36,000.00', 36000], ['12.5', 13], ['12000', 12000], ['1234.567', 1235], ['0.5', 1]]) assert.equal(S.yen(v), want, JSON.stringify(v));
  // フォームの料金・【要確認】の✓では、読めない言葉として30字まで残る（売上では「料金が数字で読めない電話など」）
  assert.equal(ctx.YForm.priceOf('12.000'), '12.000');
  assert.equal(S.priceOf('１２．０００円'), '１２．０００円');
  assert.equal(S.priceOf(' 12,000円 '), 12000);
  assert.equal(S.priceOf(''), null);
  assert.equal(S.priceOf(12000), 12000);
  assert.equal(S.PRICE_MAX, 30);
});

test('料金: 「12.000」の電話の予約は、売上と単価に入らず「料金が数字で読めない電話など」に数える', () => {
  const L = (o) => Object.assign({ key: 'TEL-1#R1', status: '確定', roomId: 'R1', roomName: '暁', guest: '試験 一', channel: '電話', source: 'FORM-r1',
    checkin: '2026-11-10', checkout: '2026-11-11', nights: 1, adults: 2, children: 0, breakfast: 'あり', amount: 10000 }, o);
  const rows = [L({ key: 'TEL-1#R1', amount: '12.000' }), L({ key: 'TEL-2#R2', source: 'FORM-r2', roomId: 'R2', amount: 20000 })];
  const site = { key: '2026-11', y: 2026, m: 11, state: 'ok', startDay: '', sales: 0, roomNights: 0, bookings: 0, bySite: [], byTou: [],
    unknownTou: { amount: 0, count: 0 }, unknownStatus: 0, directRows: 0, files: 4, expected: 4, short: false,
    fileDays: [{ issued: '2026-12-01', added: '2026-12-03' }], earlyFiles: 0, badRows: 0, noTimeRows: 0 };
  const s = plain(ctx.YReports.month(rows, 2026, 11, ROOMS, [], '', site)).sales;
  assert.equal(s.unreadable, 1);
  assert.equal(s.phone, 20000);
  assert.equal(s.roomNights, 1, '単価の分母にも入らない');
});

// ---- 真ん中の列が1つ欠けた行 ----

test('一覧: 真ん中の列が1つ欠けた行は、更新日が空でも読まない（ポイントの欄の数を宿泊支払額として数えない）。終わりの空欄が落ちただけの行は読む', () => {
  const ok = row({ no: 'AA-1', amt: '30,000' });
  // 「合計人数」の列が欠けた行（右の列が1つずつ左にずれる）。ポイントの欄に字があると、前は 1,000 を宿泊支払額として数えた
  const shiftNoUpd = row({ no: 'AA-2', amt: '40,000', pt: '1,000' });
  shiftNoUpd.splice(8, 1);
  const shiftUpd = row({ no: 'AA-3', amt: '50,000', pt: '2,000', upd: '2026/10/20 09:00' });
  shiftUpd.splice(8, 1);
  // 終わりの空欄（更新日）が落ちただけの行（19列で、最後は予約日）
  const trimmed = row({ no: 'AA-4', amt: '60,000' }).slice(0, 19);
  // 列が1つ欠けて、終わりに「,」が1つ多い行（列の数は見出しと同じ20）
  const shiftExtra = row({ no: 'AA-5', amt: '70,000', pt: '3,000' });
  shiftExtra.splice(8, 1);
  const text = [line(H), line(ok), line(shiftNoUpd), line(shiftUpd), line(trimmed), line(shiftExtra) + ','].join('\r\n') + '\r\n';
  const f = plain(file(text));
  assert.equal(f.ok, true);
  assert.deepEqual(f.rows.map((r) => r.amount), [30000, 60000]);
  assert.deepEqual(f.problems.map((p) => [p.line, p.why]), [[3, '列の数が違います'], [4, '列の数が違います'], [6, '列の数が違います']]);
  // 月の数にも入らない
  const mo = plain(S.monthOf([file(text)], 2026, 11, { reader: READER }));
  assert.equal(mo.sales, 90000);
  assert.equal(mo.badRows, 3);
  // ふつうの行（部屋タイプとサイトに日付がない）は今までどおり読む
  const g = plain(file([line(H), line(row({ no: 'AA-6', rt: 'スイート 2026年', site: '' }))].join('\r\n') + '\r\n'));
  assert.deepEqual([g.rows.length, g.problems.length], [1, 0]);
});

test('一覧: 読み方の版を上げた（印が変わり、入れた版で1回読み直す）', () => {
  assert.equal(S.VERSION, '2');
});

// ---- 毎朝のメールの字下げ ----

test('メールの HTML: 字下げした行は左の余白にする（折れた2行目も下げる）。ほかの行は今までどおり <br> でつなぐ', () => {
  const html = ctx.YReports.mailHtml('12月の売上: 1,000円\n  棟ごと: 暁 500円・朝霧 500円\n　全角の字下げ\n\n次の段\n- 一覧（https://example.com/a）');
  assert.match(html, /12月の売上: 1,000円<br><div style="padding-left:1em">棟ごと: 暁 500円・朝霧 500円<\/div><div style="padding-left:1em">全角の字下げ<\/div><br>次の段<br>- 一覧（<a href="https:\/\/example\.com\/a">/);
  assert.doesNotMatch(html, /\n/);
  // 字下げだけの空の行は、空の行のまま
  assert.match(ctx.YReports.mailHtml('a\n  \nb'), /a<br>  <br>b<\/div>$/);
});

// ---- ダッシュボード ----

test('ダッシュボード: 棟ごとの稼働率は1列が 9.5em より狭くならない（窓の幅 721〜959 で重ならない）。表がはみ出すときは「左右にずらすと…」を出す', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'src', 'core_dash_html.js'), 'utf8');
  assert.match(src, /\.rooms2\{[^}]*grid-template-columns:repeat\(auto-fill,minmax\(max\(9\.5em,calc\(\(100% - 28px\) \/ 3\)\),1fr\)\)/);
  assert.match(src, /\.mhint\.on\{display:block/);
  assert.match(src, /\.mtable-wrap::-webkit-scrollbar\{height:8px\}/);
  assert.match(src, /function fit\(\)\{document\.querySelectorAll\(\\?"\.mtable-wrap\\?"\)/);
  assert.match(src, /bind\(\);fit\(\);window\.addEventListener\(\\?"resize\\?",fit\)/);
  assert.match(src, /bind\(\);fit\(\);back\(k\)/, '入れ替えたあとも見直す');
});

// ---- GAS の側 ----

function fakeUi() {
  const ui = { alerts: [], dialogs: [], ButtonSet: { OK: 'OK', OK_CANCEL: 'OK_CANCEL', YES_NO: 'YES_NO' }, Button: { OK: 'OK', YES: 'YES', NO: 'NO', CANCEL: 'CANCEL' } };
  ui.alert = (title, msg) => { ui.alerts.push({ title, msg: msg === undefined ? title : msg }); return 'OK'; };
  ui.showModalDialog = (html, title) => { ui.dialogs.push({ title, html: html.getContent(), height: html.height }); };
  return ui;
}

function gasEnv(at) {
  let now = jst(at || '2026-12-01 02:00');
  const svc = makeServices({ clock: () => now, mails: [], readsBySubject: {} });
  const ui = fakeUi();
  svc.globals.SpreadsheetApp.getUi = () => ui;
  // 高さを覚える HtmlService（偽物の setHeight は何も覚えないので、ここだけ包む）
  const make = svc.globals.HtmlService.createHtmlOutput;
  svc.globals.HtmlService = { createHtmlOutput: (h) => { const o = make(h); o.setHeight = (v) => { o.height = v; return o; }; return o; } };
  const ctx = loadGas(svc.globals);
  installClock(ctx, () => now);
  ctx.YSheets.ensureAll('owner@example.com');
  ctx.YSheets.setSetting('予約カレンダーID', 'cal-1');
  ctx.YSheets.setSetting('試作モード', 'いいえ');
  ctx.YGemini.setApiKey('test-key');
  svc.script.SETUP_AT = String(jst('2026-11-30 22:00'));
  return { svc, ctx, ui, at: (s) => { now = jst(s); } };
}
const asUser = (svc, email, fn) => {
  const real = svc.globals.Session.getEffectiveUser;
  svc.globals.Session.getEffectiveUser = () => ({ getEmail: () => email });
  try { return fn(); } finally { svc.globals.Session.getEffectiveUser = real; }
};

test('小さな画面の高さ: 説明が40字までは 140。長いほど高くする（予約者一覧のフォルダを作り直したときは 200）。多くて 260', () => {
  const e = gasEnv();
  const G = e.ctx.YSalesGas;
  plain(G.ensureFolders());
  e.ctx.openSalesFolder();
  const ordinary = e.ui.dialogs.pop();
  assert.match(ordinary.html, /予約者一覧のフォルダを開く<\/a>/);
  assert.equal(ordinary.height, 160, 'ふだんの説明（57字）');
  // フォルダを消してから押すと、作り直しのお願いが前に付く（121字）
  e.svc.drive.files.find((f) => f.id === e.svc.script.SALES_FOLDER_ID).trashed = true;
  delete e.svc.script.SALES_FOLDER_ID;
  e.svc.script.SALES_FOLDER_ID = 'gone-1';
  e.ctx.openSalesFolder();
  const remade = e.ui.dialogs.pop();
  assert.match(remade.html, /前のフォルダが見つからなかったので、新しく作りました/);
  assert.equal(remade.height, 200);
  // 説明なし・短い説明は 140、とても長い説明は 260
  e.ctx.openLinkDialog('予約カレンダー', 'https://example.com', '');
  assert.equal(e.ui.dialogs.pop().height, 140);
  e.ctx.openLinkDialog('予約カレンダー', 'https://example.com', 'あ'.repeat(40));
  assert.equal(e.ui.dialogs.pop().height, 140);
  e.ctx.openLinkDialog('予約カレンダー', 'https://example.com', 'あ'.repeat(400));
  assert.equal(e.ui.dialogs.pop().height, 260);
});

test('台帳の控えのフォルダ: 作ったアカウントを覚える。ほかのアカウントからは作り直さない・ID を変えない・「作り直しました」を出さない', () => {
  const e = gasEnv();
  e.ctx.YMain.nightly();
  const id = e.svc.script.BACKUP_FOLDER_ID;
  assert.ok(id);
  assert.equal(e.svc.script.BACKUP_OWNER, 'owner@example.com', '作った人を覚える');
  const creates = e.svc.drive.createCalls.length;
  // ほかのアカウント（編集で共有された家族など）が「台帳の控えを今すぐ作る」を押す
  const r = asUser(e.svc, 'Family@Example.com', () => plain(e.ctx.YMain.backupNow()));
  assert.deepEqual(r, { ok: false, message: '台帳の控えのフォルダは、初期設定をしたアカウントのドライブにあります。そのアカウントでスプレッドシートを開いて押してください' });
  assert.equal(e.svc.drive.createCalls.length, creates, '作らない');
  assert.equal(e.svc.script.BACKUP_FOLDER_ID, id, 'ID を変えない');
  assert.equal(e.svc.script.BACKUP_REMADE, undefined, '作り直した印を付けない');
  assert.equal(e.svc.script.BACKUP_PROBLEM, undefined, '毎朝の知らせも書かない（夜の失敗ではないため）');
  // 夜の回がほかのアカウントで動いたとき（ふつうはない）は作らずに、毎朝の知らせに残す
  e.at('2026-12-02 02:00');
  const n = asUser(e.svc, 'family@example.com', () => plain(e.ctx.YMain.nightly()));
  assert.match(n.backup.error, /初期設定をしたアカウントのドライブにあります/);
  assert.equal(e.svc.script.BACKUP_FOLDER_ID, id);
  assert.equal(e.svc.script.BACKUP_REMADE, undefined);
  assert.match(e.svc.script.BACKUP_PROBLEM, /初期設定をしたアカウントのドライブにあります/);
  // 作った人なら今までどおり置ける（知らせも消える）
  e.at('2026-12-03 02:00');
  assert.equal(plain(e.ctx.YMain.nightly()).backup.made, 'daicho_20261203.xlsx');
  assert.equal(e.svc.script.BACKUP_PROBLEM, undefined);
  // 作った人のフォルダがゴミ箱に入ったら、今までどおり作り直して知らせる
  e.svc.drive.files.find((f) => f.id === id).trashed = true;
  e.at('2026-12-04 02:00');
  e.ctx.YMain.nightly();
  assert.notEqual(e.svc.script.BACKUP_FOLDER_ID, id);
  assert.ok(Number(e.svc.script.BACKUP_REMADE) > 0);
  assert.equal(e.svc.script.BACKUP_OWNER, 'owner@example.com');
});

test('台帳の控えのフォルダ: 前の版で作ったフォルダ（作った人を覚えていない）は、見えた人を作った人とする。アドレスが分からなければ違うとみなさない', () => {
  const e = gasEnv();
  e.ctx.YMain.nightly();
  delete e.svc.script.BACKUP_OWNER;
  e.at('2026-12-02 02:00');
  e.ctx.YMain.nightly();
  assert.equal(e.svc.script.BACKUP_OWNER, 'owner@example.com');
  const id = e.svc.script.BACKUP_FOLDER_ID;
  e.at('2026-12-03 02:00');
  const r = asUser(e.svc, '', () => plain(e.ctx.YMain.nightly()));
  assert.equal(r.backup.made, 'daicho_20261203.xlsx');
  assert.equal(e.svc.script.BACKUP_FOLDER_ID, id);
  assert.equal(e.ctx.YBackup.otherUser(), false);
  assert.equal(asUser(e.svc, 'family@example.com', () => e.ctx.YBackup.otherUser()), true);
});
