/**
 * 売上の GAS のつなぎのテスト（12/9）。フォームの料金の欄・毎晩と毎朝の流れ・初期設定・メニュー・試作のデータを空にする所・
 * 画面・控えのフォルダの作り直しの知らせ（src/gas_form.js・src/gas_main.js・src/gas_dash.js・src/gas_backup.js）。
 * 
 * 中身はすべて架空（お名前・住所・電話・予約番号・金額）。本物の予約者一覧・宿泊台帳・メールの見本からは写していない。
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

// 宿研の予約者一覧の見出し（20列。形だけ。test/gas_sales.test.js と同じ）
const H = ['予約番号', '宿泊者氏名', '宿泊者住所', '宿泊者電話番号', '状態', 'チェックイン日', 'サイト', '泊数', '合計人数', '大人人数', '小人人数', '客室',
  '支払方法', '宿泊支払額', 'ポイント / クーポン総利用額', '合計支払金額', 'プラン', '部屋タイプ', '予約日', '更新日'];
function row(o) {
  const d = Object.assign({ no: 'RK-70001', name: '仮名 太郎', addr: '架空県架空市9-8-7', tel: '090-0000-1234', st: '予約', ci: '2026/11/15', site: '楽天トラベル', n: '1泊',
    rooms: '1室', amt: '31,111', rt: '【暁】一棟貸し', booked: '2026/10/01 10:00', upd: '' }, o);
  return [d.no, d.name, d.addr, d.tel, d.st, d.ci, d.site, d.n, '2名', '2名', '', d.rooms, '現地払い', d.amt, '', d.amt, '架空のプラン', d.rt, d.booked, d.upd];
}
function cell(v) { v = String(v); return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
function csv(rows) { return [H].concat(rows).map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n'; }

// 11月の4件と取消1件（合計が1件の金額と同じにならないように）
const NOV = [
  row({ no: 'RK-70001', name: '仮名 太郎', amt: '31,111', ci: '2026/11/15', site: '楽天トラベル', rt: '【暁】一棟貸し' }),
  row({ no: 'RK-70002', name: '仮名 次郎', tel: '080-1111-0002', amt: '42,222', ci: '2026/11/16', site: 'じゃらん', rt: '【暁】一棟貸し' }),
  row({ no: 'RK-70003', name: '仮名 三郎', amt: '25,555', ci: '2026/11/20', site: '楽天トラベル', rt: '【若草】一棟貸し' }),
  row({ no: 'RK-70004', name: '仮名 四郎', amt: '26,666', ci: '2026/11/21', site: 'じゃらん', rt: '【若草】一棟貸し' }),
  row({ no: 'RK-70005', name: '仮名 五郎', amt: '99,999', ci: '2026/11/22', site: 'じゃらん', st: 'キャンセル' })
];
const SECRET = ['仮名', '架空県', '090-0000-1234', '080-1111-0002', 'RK-700', '31,111', '42,222', '25,555', '26,666', '99,999'];

function fakeUi() {
  const ui = {
    alerts: [], dialogs: [], menus: [],
    ButtonSet: { OK: 'OK', YES_NO: 'YES_NO', OK_CANCEL: 'OK_CANCEL' },
    Button: { OK: 'OK', YES: 'YES', NO: 'NO', CANCEL: 'CANCEL' }
  };
  ui.alert = (a, b) => { ui.alerts.push(b === undefined ? { title: '', msg: String(a) } : { title: String(a), msg: String(b) }); return 'OK'; };
  ui.prompt = () => ({ getSelectedButton: () => 'OK', getResponseText: () => '' });
  ui.showModalDialog = (html, title) => { ui.dialogs.push({ title, html: html.getContent() }); };
  ui.createMenu = (name) => {
    const m = { name, items: [] };
    ui.menus.push(m);
    const o = {
      _m: m,
      addItem: (t, fn) => { m.items.push({ text: t, fn }); return o; },
      addSeparator: () => { m.items.push({ sep: true }); return o; },
      addSubMenu: (sub) => { m.items.push({ sub: sub._m.name }); return o; },
      addToUi: () => { m.added = true; }
    };
    return o;
  };
  return ui;
}

/** フォーム（初期設定で作る物）。問いの並び・説明・入力の決まりを見られるようにする */
function fakeFormApp() {
  const forms = [];
  function make(title) {
    const items = [];
    const f = { id: 'form-' + (forms.length + 1), title, desc: '', items, confirm: '', collect: '' };
    const add = (kind) => () => {
      const it = { kind, title: '', help: '', choices: null, required: false, validation: null };
      const o = {
        setTitle: (t) => { it.title = t; return o; },
        setHelpText: (h) => { it.help = h; return o; },
        setChoiceValues: (v) => { it.choices = v; return o; },
        setRequired: (r) => { it.required = r; return o; },
        setValidation: (v) => { it.validation = v; return o; },
        getIndex: () => items.indexOf(it)
      };
      items.push(Object.assign(it, {
        getTitle: () => it.title, getHelpText: () => it.help, setHelpText: (h) => { it.help = h; return it; },
        asListItem: () => ({ setChoiceValues: (v) => { it.choices = v; } }),
        // 「部屋」はチェックの形（12/9）。形と並びの場所を見られるようにする
        asCheckboxItem: () => ({ setChoiceValues: (v) => { it.choices = v; } }),
        getType: () => kind.toUpperCase(), getIndex: () => items.indexOf(it)
      }));
      return o;
    };
    Object.assign(f, {
      getId: () => f.id, getTitle: () => f.title, setTitle: (t) => { f.title = t; },
      getDescription: () => f.desc, setDescription: (d) => { f.desc = d; },
      getConfirmationMessage: () => f.confirm, setConfirmationMessage: (m) => { f.confirm = m; },
      getEmailCollectionType: () => f.collect, setEmailCollectionType: (t) => { f.collect = t; },
      addListItem: add('list'), addTextItem: add('text'), addDateItem: add('date'), addMultipleChoiceItem: add('choice'), addParagraphTextItem: add('paragraph'),
      addCheckboxItem: add('checkbox'),
      deleteItem: (x) => { const i = typeof x === 'number' ? x : items.indexOf(x); if (i >= 0) items.splice(i, 1); },
      getItems: () => items.slice(),
      moveItem: (from, to) => { const [x] = items.splice(from, 1); items.splice(to, 0, x); },
      setDestination: () => {},
      getPublishedUrl: () => 'https://docs.google.com/forms/d/e/' + f.id + '/viewform',
      getResponses: () => []
    });
    forms.push(f);
    return f;
  }
  return {
    forms,
    FormApp: {
      create: make,
      openById: (id) => forms.find((x) => x.id === id) || null,
      EmailCollectionType: { VERIFIED: 'VERIFIED' },
      ItemType: { CHECKBOX: 'CHECKBOX', LIST: 'LIST' },
      DestinationType: { SPREADSHEET: 'SPREADSHEET' }
    }
  };
}

/** 入れ物（時計は 2026-12-02 02:00。初期設定は 2026-10-20。本数の設定は1本） */
function env(o) {
  o = o || {};
  let now = jst(o.now || '2026-12-02 02:00');
  const svc = makeServices({ clock: () => now, mails: [], readsBySubject: {} });
  const ui = fakeUi();
  svc.globals.SpreadsheetApp.getUi = () => ui;
  const triggers = [];
  const tb = (name) => {
    const t = { name };
    const b = { timeBased: () => b, everyMinutes: () => b, everyDays: () => b, atHour: () => b, forForm: () => b, onFormSubmit: () => b, create: () => { triggers.push(t); return t; } };
    return b;
  };
  Object.assign(svc.globals.ScriptApp, {
    newTrigger: tb, getProjectTriggers: () => triggers.slice(), deleteTrigger: (t) => { const i = triggers.indexOf(t); if (i >= 0) triggers.splice(i, 1); }
  });
  const forms = fakeFormApp();
  svc.globals.FormApp = forms.FormApp;
  const ctx = loadGas(svc.globals);
  installClock(ctx, () => now);
  ctx.YSheets.ensureAll('owner@example.com');
  ctx.YSheets.setSetting('予約カレンダーID', 'cal-1');
  ctx.YSheets.setSetting('試作モード', 'いいえ');
  ctx.YSheets.setSetting('毎月の予約者一覧の本数', 1);
  ctx.YGemini.setApiKey('test-key');
  svc.script.SETUP_AT = String(jst(o.setup || '2026-10-20 10:00'));
  const lock = { wait: 0, fail: false };
  ctx.LockService = { getScriptLock: () => ({ tryLock: () => { now += lock.wait; return !lock.fail; }, releaseLock: () => {} }) };
  const e = {
    svc, ctx, ui, forms, triggers, lock,
    now: () => now, set: (s) => { now = jst(s); }, add: (ms) => { now += ms; },
    sheet: (n) => svc.ss.getSheetByName(n),
    mails: () => svc.gmail.sent.filter((m) => /^【今日の予約】/.test(m.subject)),
    lastMail: () => svc.gmail.sent.filter((m) => /^【今日の予約】/.test(m.subject)).pop()
  };
  e.folders = () => plain(ctx.YSalesGas.ensureFolders());
  e.put = (name, content, extra) => svc.drive.add(Object.assign({
    name, parents: [svc.script.SALES_FOLDER_ID], content, createdTime: '2026-12-01T01:00:00.000Z', modifiedTime: '2026-12-01T01:00:00.000Z'
  }, extra || {}));
  e.ledger = () => e.sheet('台帳').table().filter((r) => r['予約キー']);
  e.history = () => e.sheet('履歴').table();
  return e;
}

/** フォームの回答（題名で答える。at は送った時刻） */
function response(id, items, at) {
  return {
    getId: () => id, getRespondentEmail: () => '', getTimestamp: () => new Date(at),
    getItemResponses: () => Object.keys(items).map((t) => ({ getItem: () => ({ getTitle: () => t }), getResponse: () => items[t] }))
  };
}

// ---- フォームの料金の欄 ----

test('フォーム: 新しく作るフォームは、メモの下・宿研の問いの上に「料金（税込・円）」。説明は決めた文。入力の決まりは付けず、空でも送れる', () => {
  const e = env();
  const T = e.ctx.YForm.T;
  assert.equal(T.price, '料金（税込・円）');
  const r = e.ctx.YForm.ensure(e.svc.ss, e.ctx.YSheets.readRooms(), e.ctx.YSheets.readSettings());
  assert.equal(r.created, true);
  const titles = e.forms.forms[0].items.map((i) => i.title);
  const at = titles.indexOf('料金（税込・円）');
  assert.equal(titles[at - 1], 'メモ（要望など）');
  assert.equal(titles[at + 1], '宿研を止めましたか？（取消のときは、戻しましたか？）');
  assert.equal(at, titles.length - 2);
  const price = e.forms.forms[0].items[at];
  assert.equal(price.kind, 'text');
  assert.equal(price.help, '受けたときの請求額（税込）を数字で。分からなければ空で大丈夫です');
  assert.equal(price.validation, null, '入力の決まりは付けない');
  assert.equal(price.required, false, '空でも送れる');
  // 2回目（syncChoices）は足さない
  e.ctx.YForm.syncChoices(e.forms.forms[0], e.ctx.YSheets.readRooms(), '見本の宿');
  assert.equal(e.forms.forms[0].items.filter((i) => i.title === '料金（税込・円）').length, 1);
});

test('フォーム: 料金の読み方（「12,000円」・全角・0・空・読めない言葉は30字まで残す）。新規は台帳の「予約時の金額」に入る', () => {
  const e = env({ now: '2026-12-10 09:00' });
  const P = (v) => plain(e.ctx.YForm.priceOf(v));
  assert.equal(P('12,000円'), 12000);
  assert.equal(P('１２０００'), 12000);
  assert.equal(P('１２，０００円'), 12000);
  assert.equal(P('¥8,800'), 8800);
  assert.equal(P('0'), 0);
  assert.equal(P(''), null);
  assert.equal(P('   '), null);
  assert.equal(P(undefined), null);
  assert.equal(P('現地で決める'), '現地で決める');
  assert.equal(P('あ'.repeat(40)), 'あ'.repeat(30), '30字まで');
  const T = e.ctx.YForm.T;
  const base = { [T.kind]: '新規', [T.name]: '料金 花子', [T.nights]: '1', [T.adults]: '2', [T.children]: '0', [T.breakfast]: '素泊まり', [T.yado]: 'はい' };
  const cases = [['p1', '2027-01-05', '12,000円', 12000], ['p2', '2027-01-07', '１２０００', 12000], ['p3', '2027-01-09', '0', 0], ['p4', '2027-01-11', '', ''],
    ['p5', '2027-01-13', '現地で決める', '現地で決める']];
  cases.forEach(([id, ci, price, want], i) => {
    e.add(20 * 60000);
    const items = Object.assign({}, base, { [T.checkin]: ci, [T.room]: '桐', [T.price]: price });
    if (i === 3) delete items[T.price];
    e.ctx.onPhoneFormSubmit({ response: response(id, items, e.now()) });
    const r = e.ledger().find((x) => x['チェックイン日'] === ci);
    assert.ok(r, ci);
    assert.equal(r['予約時の金額'], want, ci);
  });
  // 売上の数え方（core_reports.js）: 読めない言葉は「料金が数字で読めない電話など」、空は「料金の入っていない電話など」
  const rows = plain(e.ctx.YSheets.readLedger().rows);
  const mo = plain(e.ctx.YReports.month(rows, 2027, 1, e.ctx.YSheets.readRooms(), [], '2026-10-20', { key: '2027-01', state: 'まだ' }));
  assert.equal(mo.sales.phone, 24000);
  assert.equal(mo.sales.unreadable, 1);
  assert.equal(mo.sales.unpriced, 1);
  assert.equal(mo.sales.phoneCount, 5);
});

test('フォーム: 変更の料金は、空なら前の額のまま・数字なら直す・0 なら 0', () => {
  const e = env({ now: '2026-12-10 09:00' });
  const T = e.ctx.YForm.T;
  const nu = { [T.kind]: '新規', [T.name]: '変更 太郎', [T.checkin]: '2027-02-03', [T.nights]: '2', [T.room]: '暁', [T.adults]: '2', [T.breakfast]: '素泊まり', [T.price]: '30,000', [T.yado]: 'はい' };
  e.ctx.onPhoneFormSubmit({ response: response('c1', nu, e.now()) });
  const amount = () => e.ledger().find((x) => x['チェックイン日'] === '2027-02-03' && x['状態'] === '確定')['予約時の金額'];
  assert.equal(amount(), 30000);
  const ch = (id, price) => {
    e.add(30 * 60000);
    const items = { [T.kind]: '変更', [T.checkin]: '2027-02-03', [T.room]: '暁', [T.adults]: '3', [T.yado]: 'はい' };
    if (price !== null) items[T.price] = price;
    e.ctx.onPhoneFormSubmit({ response: response(id, items, e.now()) });
  };
  ch('c2', null);
  assert.equal(amount(), 30000, '料金の問いに答えていなければ前の額のまま');
  ch('c3', '');
  assert.equal(amount(), 30000, '空なら前の額のまま');
  ch('c4', '３２，０００円');
  assert.equal(amount(), 32000);
  ch('c5', '0');
  assert.equal(amount(), 0);
});

test('フォーム: 10分以内の2つ目（二度押し）で料金が違えば、あとの額で上書きする。同じ額・空なら何もしない。10分を過ぎたら別の予約', () => {
  const e = env({ now: '2026-12-10 09:00' });
  const T = e.ctx.YForm.T;
  const base = { [T.kind]: '新規', [T.name]: '二度 押子', [T.checkin]: '2027-03-10', [T.nights]: '2', [T.room]: '桐', [T.adults]: '2', [T.breakfast]: '素泊まり', [T.yado]: 'はい' };
  const rows = () => e.ledger().filter((x) => x['チェックイン日'] === '2027-03-10' && x['状態'] === '確定');
  const send = (id, price, gap) => {
    e.add(gap || 60000);
    e.ctx.onPhoneFormSubmit({ response: response(id, Object.assign({}, base, price === null ? {} : { [T.price]: price }), e.now()) });
  };
  send('d1', '20,000');
  assert.equal(rows()[0]['予約時の金額'], 20000);
  const h0 = e.history().length;
  send('d2', '20000');
  assert.equal(rows().length, 1);
  assert.equal(rows()[0]['予約時の金額'], 20000, '同じ額なら何もしない');
  assert.equal(e.history().length, h0, '同じ額なら履歴も書かない');
  send('d3', '');
  assert.equal(rows()[0]['予約時の金額'], 20000, '空なら前の額のまま');
  send('d4', '２２，０００円');
  assert.equal(rows().length, 1, '二度押しなので2行にしない');
  assert.equal(rows()[0]['予約時の金額'], 22000, 'あとの額で上書きする');
  const h = e.history().slice(h0);
  assert.equal(h.length, 1);
  assert.equal(h[0]['予約キー'], rows()[0]['予約キー']);
  assert.equal(h[0]['操作'], '変更');
  assert.equal(h[0]['内容'], '金額 20000→22000（10分以内に届いた2つ目のフォームの料金）');
  assert.equal(h[0]['元'], 'FORM-d4');
  const log = e.sheet('処理ログ').table().find((r) => r['メールID'] === 'FORM-d4');
  assert.equal(log['結果'], '読み飛ばし');
  assert.match(log['理由'], /二度押し.*料金はあとのフォームの額にした/);
  // 1つ目に料金がなく、2つ目にあるときも入れる
  base[T.checkin] = '2027-03-20';
  const rows2 = () => e.ledger().filter((x) => x['チェックイン日'] === '2027-03-20' && x['状態'] === '確定');
  send('d5', null, 20 * 60000);
  assert.equal(rows2()[0]['予約時の金額'], '');
  send('d6', '18000');
  assert.equal(rows2()[0]['予約時の金額'], 18000);
  // 10分を過ぎたら別の予約（今までどおり）
  send('d7', '19000', 11 * 60000);
  assert.equal(rows2().length, 2);
});

// ---- 毎晩 ----

test('毎晩: 点検と控えのあとに予約者一覧を読む（最後にうまく動いた時刻を書いたあと）。月の数が入り、件数だけを返す', () => {
  const e = env();
  e.folders();
  e.put('予約者一覧_20261201.csv', csv(NOV));
  const r = plain(e.ctx.YMain.nightly());
  assert.equal(r.sales.files, 1);
  assert.equal(r.sales.rows, 5);
  assert.equal(r.sales.deferred, false);
  assert.equal(r.sales.words, undefined, '部屋タイプの言葉などは返さない');
  assert.ok(e.svc.script.LAST_SUCCESS);
  assert.ok(Number(e.svc.script.SALES_READ_AT) > 0);
  assert.equal(JSON.parse(e.svc.script['SALES_M_2026-11']).sales, 31111 + 42222 + 25555 + 26666);
  assert.ok(r.backup.made, '控えも作る');
  assert.equal(e.svc.script.SALES_PENDING, undefined);
  // 予約者一覧のフォルダの ID がまだなければ（前の版から上げたとき）、毎晩の回でもフォルダを作る
  const f = env();
  plain(f.ctx.YMain.nightly());
  assert.ok(f.svc.script.SALES_FOLDER_ID);
  assert.ok(f.svc.drive.files.some((x) => x.name === '予約者一覧（見本の宿）' && x.mimeType === FOLDER_MIME));
});

test('毎晩: 回を始めてから4分を過ぎていたら読まずに後回し。5分おきの回の空き時間で読む（空きがなければ印を残したまま）', () => {
  const e = env();
  e.folders();
  e.put('予約者一覧_20261201.csv', csv(NOV));
  e.lock.wait = 4.5 * 60000;  // 鍵を4分半待った夜
  const r = plain(e.ctx.YMain.nightly());
  assert.equal(r.sales.deferred, true);
  assert.equal(e.svc.script.SALES_PENDING, '1');
  assert.equal(e.svc.script.SALES_READ_AT, undefined, '読んでいない');
  assert.equal(e.svc.drive.mediaCalls.length, 0);
  assert.ok(e.svc.script.LAST_SUCCESS, '点検は終わっている');
  // 5分おきの回: 鍵を3分半待つと空きがないので、まだ読まない
  e.lock.wait = 3.5 * 60000;
  e.add(5 * 60000);
  e.ctx.runEvery5Min();
  assert.equal(e.svc.script.SALES_PENDING, '1');
  assert.equal(e.svc.script.SALES_READ_AT, undefined);
  // 空きのある回で読む
  e.lock.wait = 0;
  e.add(5 * 60000);
  e.ctx.runEvery5Min();
  assert.equal(e.svc.script.SALES_PENDING, undefined);
  assert.ok(Number(e.svc.script.SALES_READ_AT) > 0);
  assert.ok(e.svc.script['SALES_M_2026-11']);
});

test('毎晩: 読む途中で時間が足りなくなったら（一覧が多い・ドライブが遅い）後回しの印を立てる', () => {
  const e = env();
  e.folders();
  e.put('予約者一覧_20261201_a.csv', csv(NOV.slice(0, 2)));
  e.put('予約者一覧_20261201_b.csv', csv(NOV.slice(2)));
  e.svc.drive.onMedia = () => { e.add(6 * 60000); };
  const r = plain(e.ctx.YMain.nightly());
  assert.equal(r.sales.deferred, true);
  assert.equal(e.svc.script.SALES_PENDING, '1');
  assert.equal(e.svc.script['SALES_M_2026-11'], undefined, '途中までの数は書かない');
});

test('毎晩: 読みきれない夜の後回しは2回まで。2回続いたらその夜はもう読まず、毎朝のメールで「時間内に読みきれませんでした」と知らせる（5分おきの回が毎回5分近く動き続けないように。12/9 見直し）', () => {
  const e = env();
  e.folders();
  for (let i = 0; i < 40; i++) {
    e.put('予約者一覧_20261201_' + String(i).padStart(2, '0') + '.csv', csv([row({ no: 'RK-72' + String(i).padStart(3, '0'), ci: '2026/11/' + String(1 + (i % 28)).padStart(2, '0'), amt: String(20000 + i) })]));
  }
  // 1本取るのに10秒かかる（40本で6分半。5分の枠では読みきれない）
  e.svc.drive.onMedia = () => e.add(10000);
  const media = () => e.svc.drive.mediaCalls.length;
  const r = plain(e.ctx.YMain.nightly());
  assert.equal(r.sales.deferred, true);
  assert.equal(e.svc.script.SALES_PENDING, '1');
  assert.equal(e.svc.script.SALES_DEFERS, '1');
  const n1 = media();
  assert.ok(n1 > 20 && n1 < 40, String(n1));
  // 5分おきの回: もう一度だけ読んで、また読みきれなければやめる
  e.add(5 * 60000);
  e.ctx.runEvery5Min();
  assert.ok(media() > n1, '後回しの分を読んだ');
  assert.equal(e.svc.script.SALES_PENDING, undefined, '後回しの印を消す');
  assert.equal(e.svc.script.SALES_DEFERS, undefined);
  assert.ok(e.svc.script.LAST_SUCCESS);
  assert.equal(e.svc.script['SALES_M_2026-11'], undefined, '途中までの数は書かない');
  assert.deepEqual(plain(e.ctx.YSalesGas.notes()), ['予約者一覧を時間内に読みきれませんでした。次の夜にもう一度読みます']);
  // そのあとの5分おきの回は読まない（1日の実行時間を使い切らない）
  const n2 = media();
  for (let i = 0; i < 6; i++) {
    e.add(5 * 60000);
    e.ctx.runEvery5Min();
  }
  assert.equal(media(), n2, '6回とも取り出し0回');
  assert.equal(e.svc.script.LAST_ERROR, undefined);
  // 毎朝のメールの売上の段のあとに知らせが出る（【止まっています】にはしない）
  e.set('2026-12-02 06:00');
  e.ctx.morningReport();
  assert.match(e.lastMail().body, /予約者一覧を時間内に読みきれませんでした。次の夜にもう一度読みます/);
  assert.equal(e.svc.gmail.sent.filter((m) => /止まっています/.test(m.subject)).length, 0);
  // 次の夜はもう一度読む。ドライブが速くなっていれば読みきって、知らせも消える
  e.svc.drive.onMedia = null;
  e.set('2026-12-03 02:00');
  const r2 = plain(e.ctx.YMain.nightly());
  assert.equal(r2.sales.deferred, false);
  assert.equal(r2.sales.files, 40);
  assert.ok(e.svc.script['SALES_M_2026-11']);
  assert.deepEqual(plain(e.ctx.YSalesGas.notes()), []);
  assert.equal(e.svc.script.SALES_DEFERS, undefined);
  // 前の日の数が残っていても夜の回で数え直す（夜の1回目でやめずに、5分おきの回でもう一度読む）
  e.svc.script.SALES_DEFERS = '1';
  e.put('予約者一覧_20261203.csv', csv([row({ no: 'RK-72999', ci: '2026/11/30', amt: '20,999' })]));
  e.svc.drive.onMedia = () => e.add(10000);
  e.set('2026-12-04 02:00');
  const r3 = plain(e.ctx.YMain.nightly());
  assert.equal(r3.sales.deferred, true);
  assert.equal(r3.sales.gaveUp, false);
  assert.deepEqual([e.svc.script.SALES_PENDING, e.svc.script.SALES_DEFERS], ['1', '1']);
});

test('メニュー: 「今すぐ読み込む」と「作り直す」では、予約者一覧の後回しを読まない（押した人を5分近く待たせない）。5分おきの自動の回で読む（12/9 見直し）', () => {
  const e = env();
  e.folders();
  e.put('予約者一覧_20261201.csv', csv(NOV));
  e.svc.script.SALES_PENDING = '1';
  e.ctx.runNow();
  e.ctx.rebuildViews();
  assert.equal(e.svc.drive.mediaCalls.length, 0);
  assert.equal(e.svc.script.SALES_PENDING, '1', '印は残す');
  e.add(5 * 60000);
  e.ctx.runEvery5Min();
  assert.equal(e.svc.drive.mediaCalls.length, 1);
  assert.equal(e.svc.script.SALES_PENDING, undefined);
  assert.ok(e.svc.script['SALES_M_2026-11']);
});

test('毎晩: 鍵が取れずに後回しになった夜も、5分おきの回で点検・控え・予約者一覧の読み込みまでする', () => {
  const e = env();
  e.folders();
  e.put('予約者一覧_20261201.csv', csv(NOV));
  e.lock.fail = true;
  const r = plain(e.ctx.YMain.nightly());
  assert.equal(r.skipped, true);
  assert.equal(e.svc.script.NIGHTLY_PENDING, '1');
  assert.equal(e.svc.drive.files.filter((f) => /^daicho_/.test(f.name)).length, 0);
  e.lock.fail = false;
  e.add(5 * 60000);
  e.ctx.runEvery5Min();
  assert.equal(e.svc.script.NIGHTLY_PENDING, undefined);
  assert.deepEqual(e.svc.drive.files.filter((f) => /^daicho_/.test(f.name) && !f.trashed).map((f) => f.name), ['daicho_20261202.xlsx'], '後回しの夜にも控えを作る');
  assert.equal(e.svc.script.SALES_PENDING, undefined);
  assert.ok(Number(e.svc.script.SALES_READ_AT) > 0, '後回しの夜にも予約者一覧を読む');
});

test('毎晩: 売上の読みが例外を出しても、予約の仕組みは止まらない（【止まっています】にならない・最後にうまく動いた時刻は書く）', () => {
  const e = env();
  e.folders();
  const real = e.ctx.YSalesGas.readAll;
  e.ctx.YSalesGas.readAll = () => { throw new Error('思わぬ失敗 仮名 太郎 090-0000-1234'); };
  let r;
  try { r = plain(e.ctx.YMain.nightly()); } finally { e.ctx.YSalesGas.readAll = real; }
  assert.equal(r.sales.error, '予約者一覧を読めませんでした');
  assert.doesNotMatch(JSON.stringify(r), /仮名|090/, '例外の文は使わない');
  assert.ok(e.svc.script.LAST_SUCCESS);
  assert.equal(e.svc.script.LAST_ERROR, undefined);
  assert.equal(e.svc.script.SALES_PENDING, undefined, '5分ごとに失敗し直さないように、後回しにもしない');
  assert.equal(e.svc.gmail.sent.filter((m) => /止まっています/.test(m.subject)).length, 0);
  // ドライブが読めないときも止まらない（知らせだけ）
  e.svc.drive.failList = { message: 'Backend Error', code: 500 };
  e.add(24 * 3600000);
  const r2 = plain(e.ctx.YMain.nightly());
  assert.match(r2.sales.error, /ドライブが読めませんでした/);
  assert.equal(e.svc.gmail.sent.filter((m) => /止まっています/.test(m.subject)).length, 0);
  // 5分おきの回（後回しの片づけ）で例外が出ても止まらない
  e.svc.drive.failList = '';
  e.svc.script.SALES_PENDING = '1';
  e.ctx.YSalesGas.readAll = () => { throw new Error('x'); };
  try { e.add(5 * 60000); e.ctx.runEvery5Min(); } finally { e.ctx.YSalesGas.readAll = real; }
  assert.equal(e.svc.script.LAST_ERROR, undefined);
});

test('毎晩: 設定「月のまとめに売上を出す」がいいえなら読まない（後回しの夜でも読まない）', () => {
  const e = env();
  e.folders();
  e.put('予約者一覧_20261201.csv', csv(NOV));
  e.ctx.YSheets.setSetting('月のまとめに売上を出す', 'いいえ');
  const r = plain(e.ctx.YMain.nightly());
  assert.equal(r.sales.skipped, true);
  assert.equal(e.svc.script.SALES_READ_AT, undefined);
  assert.equal(e.svc.drive.mediaCalls.length, 0);
  e.lock.fail = true;
  e.add(24 * 3600000);
  e.ctx.YMain.nightly();
  e.lock.fail = false;
  e.add(5 * 60000);
  e.ctx.runEvery5Min();
  assert.equal(e.svc.script.SALES_PENDING, undefined);
  assert.equal(e.svc.drive.mediaCalls.length, 0);
});

// ---- 毎朝 ----

test('毎朝: 先月の売上の段がメールの本文に出る（紙と「今日の一覧」シートには出ない）。お名前・予約番号・1件の金額は出ない', () => {
  const e = env();
  e.folders();
  e.put('予約者一覧_20261201.csv', csv(NOV));
  e.ctx.YMain.nightly();
  e.set('2026-12-02 06:00');
  e.ctx.morningReport();
  const m = e.lastMail();
  assert.match(m.body, /\n11月の売上（チェックインの月）: 125,554円（予約サイト 125,554円・電話など 0円）\n/);
  assert.match(m.body, /  棟ごとの売上: 暁 73,333・朝霧 0・若草 52,221/);
  assert.match(m.body, /  予約サイトごと: /);
  assert.match(m.body, /  もとにした予約者一覧 1本（いつもは1本）/);
  // 「すること」の上に出る（12/15 までは「確かめること」）
  assert.ok(m.body.indexOf('\nすること') > 0 && m.body.indexOf('11月の売上') < m.body.indexOf('\nすること'));
  SECRET.forEach((w) => assert.equal(m.body.indexOf(w), -1, w));
  // 紙と「今日の一覧」シートには出ない
  const paper = (m.opts.attachments || []).map((a) => String(a.html || '')).join('\n');
  assert.ok(paper.length > 0);
  assert.doesNotMatch(paper, /売上|予約者一覧/);
  assert.doesNotMatch(JSON.stringify(e.sheet('今日の一覧').data), /売上|予約者一覧/);
  // 送った印を残す。次の朝は同じ中身なので出さない
  assert.equal(JSON.parse(e.svc.script.SALES_MAIL).month, '2026-11');
  e.set('2026-12-03 06:00');
  e.ctx.morningReport();
  assert.doesNotMatch(e.lastMail().body, /11月の売上/);
});

test('毎朝: 売上の段の印は、メールを送れたあとにだけ書く（送り先がない朝・送れなかった朝は書かず、次の朝にもう一度出る）', () => {
  const e = env();
  e.folders();
  e.put('予約者一覧_20261201.csv', csv(NOV));
  e.ctx.YMain.nightly();
  e.ctx.YSheets.setSetting('毎朝の一覧の送り先', '');
  e.set('2026-12-02 06:00');
  e.ctx.morningReport();
  // 送った中身の印は書かない。最初の1本を読んだ日だけは残す（3日待ちが延びないように。12/9 見直し）
  assert.deepEqual(JSON.parse(e.svc.script.SALES_MAIL), { month: '2026-11', sent: '', firstSeen: '2026-12-02', sentOn: '', before: '' }, '送り先がない朝は送った印を書かない');
  e.ctx.YSheets.setSetting('毎朝の一覧の送り先', 'owner@example.com');
  const real = e.ctx.GmailApp.sendEmail;
  e.ctx.GmailApp.sendEmail = () => { throw new Error('送れませんでした'); };
  e.set('2026-12-03 06:00');
  try { assert.throws(() => e.ctx.morningReport(), /送れませんでした/); } finally { e.ctx.GmailApp.sendEmail = real; }
  assert.equal(JSON.parse(e.svc.script.SALES_MAIL).sent, '', '送れなかった朝は送った印を書かない');
  e.set('2026-12-04 06:00');
  e.ctx.morningReport();
  assert.match(e.lastMail().body, /11月の売上（チェックインの月）: 125,554円/, '次の朝にもう一度出る（「数が変わりました」ではない）');
  assert.ok(JSON.parse(e.svc.script.SALES_MAIL).sent);
});

test('毎朝: 最初の1本が見えた朝のメールが送れなくても、「（2本のうち1本の分です）」は最初の1本を読んだ日から3日で出る（12/9 見直し）', () => {
  const e = env();
  e.ctx.YSheets.setSetting('毎月の予約者一覧の本数', 2);
  e.folders();
  e.put('予約者一覧_20261201.csv', csv(NOV));
  e.ctx.YMain.nightly();
  // 12/2 の朝は送れなかった
  const real = e.ctx.GmailApp.sendEmail;
  e.ctx.GmailApp.sendEmail = () => { throw new Error('送れませんでした'); };
  e.set('2026-12-02 06:00');
  try { assert.throws(() => e.ctx.morningReport(), /送れませんでした/); } finally { e.ctx.GmailApp.sendEmail = real; }
  assert.equal(JSON.parse(e.svc.script.SALES_MAIL).firstSeen, '2026-12-02');
  e.set('2026-12-03 06:00');
  e.ctx.morningReport();
  assert.match(e.lastMail().body, /11月の売上: 先月の予約者一覧がまだ見つかりません（2本のうち1本）。/);
  e.set('2026-12-04 06:00');
  e.ctx.morningReport();
  assert.match(e.lastMail().body, /11月の売上: 先月の予約者一覧がまだ見つかりません（2本のうち1本）。/);
  // 最初の1本を読んだ 12/2 から3日（前は、最初に送れた 12/3 から数えて 12/6 になっていた）
  e.set('2026-12-05 06:00');
  e.ctx.morningReport();
  assert.match(e.lastMail().body, /11月の売上（チェックインの月）: 125,554円.*（2本のうち1本の分です）/);
  assert.equal(JSON.parse(e.svc.script.SALES_MAIL).firstSeen, '2026-12-02');
});

test('毎朝: 先月の一覧がまだなら2日〜10日に「先月の予約者一覧がまだ見つかりません」。設定がいいえなら売上の段も知らせも出さない', () => {
  const e = env();
  e.folders();
  e.ctx.YMain.nightly();
  e.set('2026-12-02 06:00');
  e.ctx.morningReport();
  assert.match(e.lastMail().body, /\n11月の売上: 先月の予約者一覧がまだ見つかりません。\n/);
  e.ctx.YSheets.setSetting('月のまとめに売上を出す', 'いいえ');
  e.svc.drive.files.find((f) => f.id === e.svc.script.SALES_FOLDER_ID).shared = true;
  e.set('2026-12-03 02:00');
  e.ctx.YMain.nightly();
  e.set('2026-12-03 06:00');
  e.ctx.morningReport();
  assert.doesNotMatch(e.lastMail().body, /売上|予約者一覧/);
});

test('毎朝: 予約者一覧の知らせは売上の段のあと（共有されている・読めない一覧）', () => {
  const e = env();
  e.folders();
  // 5行目は列が1つ多い（中身は見ずに「列の数が違います」とだけ出す）
  const bad = csv(NOV.slice(0, 4).concat([row({ no: 'RK-70009', name: '仮名 九郎' }).concat(['余り'])]));
  e.put('予約者一覧_20261201.csv', bad);
  e.ctx.YMain.nightly();
  e.set('2026-12-02 06:00');
  e.ctx.morningReport();
  const b1 = e.lastMail().body;
  assert.match(b1, /読めない一覧があります（予約者一覧_20261201\.csv の6行目: 列の数が違います）/);
  assert.ok(b1.indexOf('11月の売上') < b1.indexOf('読めない一覧があります'));
  assert.ok(b1.indexOf('\nすること') > 0 && b1.indexOf('読めない一覧があります') < b1.indexOf('\nすること'));
  SECRET.forEach((w) => assert.equal(b1.indexOf(w), -1, w));
  e.svc.drive.files.find((f) => f.id === e.svc.script.SALES_FOLDER_ID).shared = true;
  e.set('2026-12-03 02:00');
  e.ctx.YMain.nightly();
  e.set('2026-12-03 06:00');
  e.ctx.morningReport();
  assert.match(e.lastMail().body, /予約者一覧のフォルダが共有されています。お名前が入るので共有を外してください/);
});

// ---- 控えのフォルダの作り直し ----

test('控えのフォルダ: ゴミ箱に入れられて作り直したら、7日の朝「控えのフォルダを作り直しました。パソコン版ドライブの設定をし直してください」', () => {
  const e = env({ now: '2026-12-01 02:00' });
  e.ctx.YMain.nightly();
  const first = e.svc.script.BACKUP_FOLDER_ID;
  assert.equal(e.svc.script.BACKUP_REMADE, undefined, '初めて作ったときは知らせない');
  e.set('2026-12-01 06:00');
  e.ctx.morningReport();
  assert.doesNotMatch(e.lastMail().body, /控えのフォルダを作り直しました/);
  e.svc.drive.files.find((f) => f.id === first).trashed = true;
  e.set('2026-12-02 02:00');
  e.ctx.YMain.nightly();
  assert.notEqual(e.svc.script.BACKUP_FOLDER_ID, first);
  assert.ok(Number(e.svc.script.BACKUP_REMADE) > 0);
  const want = '- 控えのフォルダを作り直しました。パソコン版ドライブの設定をし直してください（12/2 に作り直した「予約の控え（見本の宿）」を「オフラインで使用可能」にしてください）';
  for (let d = 2; d <= 8; d++) {
    e.set('2026-12-0' + d + ' 06:00');
    e.ctx.morningReport();
    assert.ok(e.lastMail().body.indexOf(want) >= 0, '12/' + d);
    // 人に頼む知らせなので「すること」に数える（12/15）
    assert.match(e.lastMail().subject, /（すること1件）$/);
    assert.ok(e.lastMail().body.indexOf('\nすること（1件。予約の担当の方）\n' + want + '\n') >= 0, '12/' + d);
  }
  e.set('2026-12-09 06:00');
  e.ctx.morningReport();
  assert.doesNotMatch(e.lastMail().body, /控えのフォルダを作り直しました/, '7日で出さなくなる');
  assert.equal(e.svc.script.BACKUP_REMADE, undefined);
});

test('控えのフォルダ: 消された（404）ときも作り直して知らせる。ドライブが混んでいるだけ（500）のときは作り直さない', () => {
  const e = env({ now: '2026-12-01 02:00' });
  e.ctx.YMain.nightly();
  const first = e.svc.script.BACKUP_FOLDER_ID;
  e.svc.drive.failGet = { message: 'Backend Error', code: 500 };
  e.set('2026-12-02 02:00');
  e.ctx.YMain.nightly();
  e.svc.drive.failGet = '';
  assert.equal(e.svc.script.BACKUP_FOLDER_ID, first, '作り直さない');
  assert.equal(e.svc.script.BACKUP_REMADE, undefined);
  assert.match(e.svc.script.BACKUP_PROBLEM || '', /Backend Error/, '作れなかったと知らせる');
  assert.equal(e.svc.drive.files.filter((f) => /^予約の控え/.test(f.name)).length, 1);
  // 消された（ゴミ箱も空にした）
  const i = e.svc.drive.files.findIndex((f) => f.id === first);
  e.svc.drive.files.splice(i, 1);
  e.set('2026-12-03 02:00');
  e.ctx.YMain.nightly();
  assert.notEqual(e.svc.script.BACKUP_FOLDER_ID, first);
  assert.ok(Number(e.svc.script.BACKUP_REMADE) > 0);
  assert.equal(e.svc.script.BACKUP_PROBLEM, undefined);
});

// ---- 初期設定 ----

test('初期設定: 終わりの画面に予約者一覧のフォルダの1行。2回目は作り直さない', () => {
  const e = env({ now: '2026-12-17 20:20' });
  delete e.svc.script.SETUP_AT;
  e.ctx.setupAll();
  const done = e.ui.alerts.filter((a) => a.title === '初期設定が終わりました').pop();
  assert.ok(done, JSON.stringify(e.ui.alerts));
  assert.ok(done.msg.split('\n\n').indexOf('予約者一覧のフォルダ「予約者一覧（見本の宿）」をドライブに作りました（だれとも共有していません）') >= 0, done.msg);
  assert.match(done.msg, /台帳の控えのフォルダ「予約の控え（見本の宿）」をドライブに作りました/);
  assert.match(done.msg, /自動で動く設定をしました/);
  const sales = e.svc.drive.files.filter((f) => f.name === '予約者一覧（見本の宿）' && f.mimeType === FOLDER_MIME);
  assert.equal(sales.length, 1);
  assert.equal(sales[0].shared, false);
  const match = e.svc.drive.files.filter((f) => f.name === '突き合わせ用' && f.mimeType === FOLDER_MIME);
  assert.equal(match.length, 1);
  assert.deepEqual(match[0].parents, [sales[0].id]);
  // フォームには料金の問いが入っている
  assert.ok(e.forms.forms[0].items.some((i) => i.title === '料金（税込・円）'));
  // 2回目
  const n = e.svc.drive.files.length;
  e.ctx.setupAll();
  assert.equal(e.svc.drive.files.filter((f) => f.mimeType === FOLDER_MIME && /^予約者一覧|^突き合わせ用$/.test(f.name)).length, 2, '作り直さない');
  assert.equal(e.svc.drive.files.length, n);
  const again = e.ui.alerts.filter((a) => a.title === '初期設定が終わりました').pop();
  assert.match(again.msg, /予約者一覧のフォルダ「予約者一覧（見本の宿）」はそのまま使います（だれとも共有していません）/);
  assert.match(again.msg, /台帳の控えのフォルダ「予約の控え（見本の宿）」はそのまま使います（だれとも共有していません）。毎晩2時に控え/);
  assert.doesNotMatch(again.msg, /をドライブに作りました/);
});

test('初期設定: 控えのフォルダが作れなくても、予約者一覧のフォルダが作れなくても、互いを止めない（初期設定も終わる）', () => {
  // 控えだけ失敗
  const a = env({ now: '2026-12-17 20:20' });
  const realB = a.ctx.YBackup.folder;
  a.ctx.YBackup.folder = () => { throw new Error('Insufficient Permission'); };
  try { a.ctx.setupAll(); } finally { a.ctx.YBackup.folder = realB; }
  const ma = a.ui.alerts.filter((x) => x.title === '初期設定が終わりました').pop().msg;
  assert.match(ma, /注意: 台帳の控えのフォルダを作れませんでした（Insufficient Permission）/);
  assert.match(ma, /予約者一覧のフォルダ「予約者一覧（見本の宿）」をドライブに作りました（だれとも共有していません）/);
  assert.match(ma, /自動で動く設定をしました/);
  // 予約者一覧だけ失敗（例外）
  const b = env({ now: '2026-12-17 20:20' });
  const realS = b.ctx.YSalesGas.ensureFolders;
  b.ctx.YSalesGas.ensureFolders = () => { throw new Error('x'); };
  try { b.ctx.setupAll(); } finally { b.ctx.YSalesGas.ensureFolders = realS; }
  const mb = b.ui.alerts.filter((x) => x.title === '初期設定が終わりました').pop().msg;
  assert.match(mb, /台帳の控えのフォルダ「予約の控え（見本の宿）」をドライブに作りました/);
  assert.match(mb, /注意: 予約者一覧のフォルダを作れませんでした/);
  assert.match(mb, /自動で動く設定をしました/);
  assert.ok(b.triggers.length >= 3);
  // ドライブに作れない（両方とも注意。初期設定は終わる）
  const c = env({ now: '2026-12-17 20:20' });
  c.svc.drive.fail = 'Insufficient Permission';
  c.ctx.setupAll();
  const mc = c.ui.alerts.filter((x) => x.title === '初期設定が終わりました').pop().msg;
  assert.match(mc, /注意: 台帳の控えのフォルダを作れませんでした/);
  assert.match(mc, /注意: ドライブが読めませんでした/);
  assert.match(mc, /自動で動く設定をしました/);
  // 予約者一覧のフォルダがゴミ箱なら、作らずに知らせる
  const d = env({ now: '2026-12-17 20:20' });
  d.folders();
  d.svc.drive.files.find((f) => f.id === d.svc.script.SALES_FOLDER_ID).trashed = true;
  d.ctx.setupAll();
  const md = d.ui.alerts.filter((x) => x.title === '初期設定が終わりました').pop().msg;
  assert.match(md, /注意: 予約者一覧のフォルダがゴミ箱にあります。ゴミ箱から戻してください/);
  assert.equal(d.svc.drive.files.filter((f) => f.name === '予約者一覧（見本の宿）').length, 1);
});

// ---- メニュー ----

test('メニュー: 「予約者一覧のフォルダを開く」はフォームを開くのすぐ下。困ったときに「今すぐ読む」と、名前を変えた突き合わせ。関数は全部ある', () => {
  const e = env();
  e.ctx.onOpen();
  const main = e.ui.menus.find((m) => m.name === '予約の仕組み');
  const help = e.ui.menus.find((m) => m.name === '困ったとき');
  const texts = main.items.map((i) => i.text);
  const at = texts.indexOf('電話・FAX・メールの予約フォームを開く');
  assert.deepEqual(main.items[at + 1], { text: '予約者一覧のフォルダを開く', fn: 'openSalesFolder' });
  const ht = help.items.map((i) => i.text);
  assert.ok(help.items.some((i) => i.text === '予約者一覧を今すぐ読む（毎晩2時にも自動で読みます）' && i.fn === 'readSalesNow'));
  assert.ok(help.items.some((i) => i.text === '宿研の一覧と突き合わせる（「突き合わせ用」フォルダの一覧と台帳を比べる）' && i.fn === 'compareWithYadoken'));
  assert.ok(!ht.some((t) => /「宿研の一覧」シートと台帳を比べる/.test(t || '')), '前の名前は残さない');
  // gas_sales.js の言葉と同じ
  const W = e.ctx.YSalesGas.WORDS;
  assert.ok(texts.indexOf(W.menuOpen) >= 0);
  assert.ok(ht.indexOf(W.menuRead) >= 0 && ht.indexOf(W.menuMatch) >= 0);
  // メニューから呼ぶ関数は全部グローバルにあり、Y_HANDLERS にも入っている
  e.ui.menus.forEach((m) => m.items.forEach((i) => {
    if (!i.fn) return;
    assert.equal(typeof e.ctx[i.fn], 'function', i.fn);
    assert.ok(e.ctx.Y_HANDLERS.indexOf(i.fn) >= 0, i.fn);
  }));
  // フォルダを開く: なければ作ってから、このアカウントの印つきの URL を開く
  e.ctx.openSalesFolder();
  const dlg = e.ui.dialogs.pop();
  assert.equal(dlg.title, '予約者一覧のフォルダ');
  assert.match(dlg.html, /https:\/\/drive\.google\.com\/drive\/folders\/drv\d+\?authuser=owner%40example\.com/);
});

// ---- 試作のデータを空にする ----

test('試作のデータを空にする: 売上の月の数・読んだ印・知らせ・毎朝のメールの印・後回しの印を消し、フォルダの ID と中の一覧は残す', () => {
  const e = env();
  e.folders();
  const file = e.put('予約者一覧_20261201.csv', csv(NOV));
  e.ctx.YMain.nightly();
  e.set('2026-12-02 06:00');
  e.ctx.morningReport();
  e.svc.script.SALES_PENDING = '1';
  e.svc.script.SALES_DEFERS = '1';
  const ids = [e.svc.script.SALES_FOLDER_ID, e.svc.script.SALES_MATCH_ID];
  assert.ok(e.svc.script['SALES_M_2026-11'] && e.svc.script.SALES_MAIL && e.svc.script.SALES_READ_AT && e.svc.script.SALES_SIG);
  const out = plain(e.ctx.YMain.resetTrial());
  assert.ok(out.some((l) => /売上の月の数と予約者一覧を読んだ印を消しました（予約者一覧のフォルダと中の一覧はそのままです）/.test(l)), out.join('\n'));
  assert.deepEqual(Object.keys(e.svc.script).filter((k) => /^SALES_/.test(k)).sort(), ['SALES_FOLDER_ID', 'SALES_MATCH_ID', 'SALES_OWNER']);
  assert.deepEqual([e.svc.script.SALES_FOLDER_ID, e.svc.script.SALES_MATCH_ID], ids);
  assert.equal(file.trashed, false, '人が置いた一覧は触らない');
  assert.ok(e.svc.drive.files.find((f) => f.id === ids[0] && !f.trashed));
});

// ---- 画面 ----

test('画面: 予約者一覧を読むと（読んだ時刻・知らせが変わると）作り直す。設定をいいえにしても作り直す', () => {
  const e = env({ now: '2026-12-02 01:00' });
  e.folders();
  e.ctx.runEvery5Min();
  const at1 = e.svc.script.DASH_AT;
  e.add(5 * 60000);
  e.ctx.runEvery5Min();
  assert.equal(e.svc.script.DASH_AT, at1, '何も変わらなければ作り直さない');
  e.put('予約者一覧_20261201.csv', csv(NOV));
  e.set('2026-12-02 02:00');
  e.ctx.YMain.nightly();
  const at2 = e.svc.script.DASH_AT;
  e.add(5 * 60000);
  e.ctx.runEvery5Min();
  const at3 = e.svc.script.DASH_AT;
  // 毎晩の回は読む前に画面を作るので、読んだ時刻が変わった次の5分おきの回で作り直す
  assert.notEqual(at3, at2);
  e.add(5 * 60000);
  e.ctx.runEvery5Min();
  assert.equal(e.svc.script.DASH_AT, at3);
  // 知らせが変わる（フォルダが共有された）
  e.svc.drive.files.find((f) => f.id === e.svc.script.SALES_FOLDER_ID).shared = true;
  e.ctx.YSalesGas.readAll({ force: true });
  e.add(5 * 60000);
  e.ctx.runEvery5Min();
  const at4 = e.svc.script.DASH_AT;
  assert.notEqual(at4, at3);
  e.ctx.YSheets.setSetting('月のまとめに売上を出す', 'いいえ');
  e.add(5 * 60000);
  e.ctx.runEvery5Min();
  assert.notEqual(e.svc.script.DASH_AT, at4);
});

test('画面: build に月の数・知らせ・フォルダの URL を渡す。設定がいいえなら売上を渡さない', () => {
  const e = env();
  e.folders();
  e.put('予約者一覧_20261201.csv', csv(NOV.slice(0, 4)));
  e.ctx.YMain.nightly();
  e.svc.drive.files.find((f) => f.id === e.svc.script.SALES_FOLDER_ID).shared = true;
  e.ctx.YSalesGas.readAll({ force: true });
  e.set('2026-12-02 08:00');
  const snap = plain(e.ctx.YDashGas.build(e.ctx.YMain.env()));
  assert.equal(snap.version, 8);
  assert.equal(snap.months[1].sales.state, 'ok');
  assert.equal(snap.months[1].sales.total, '125,554円');
  assert.equal(snap.months[0].sales.state, 'まだ');
  assert.ok(snap.months[1].sales.notes.some((n) => /予約者一覧のフォルダが共有されています/.test(n)));
  assert.match(snap.links.salesFolder, /^https:\/\/drive\.google\.com\/drive\/folders\/drv\d+\?authuser=owner%40example\.com$/);
  assert.equal(snap.monthList.hasSales, true);
  const html = e.ctx.YDashHtml.render(snap, { aiStatus: 'OK' });
  assert.match(html, /125,554円/);
  SECRET.forEach((w) => assert.equal(html.indexOf(w), -1, w));
  e.ctx.YSheets.setSetting('月のまとめに売上を出す', 'いいえ');
  const off = plain(e.ctx.YDashGas.build(e.ctx.YMain.env()));
  assert.deepEqual(off.months.map((m) => m.sales), [null, null]);
  assert.equal(off.monthList.hasSales, false);
  // 売上の所で止まっても、画面は売上なしで出す
  e.ctx.YSheets.setSetting('月のまとめに売上を出す', 'はい');
  const real = e.ctx.YSalesGas.monthsFor;
  e.ctx.YSalesGas.monthsFor = () => { throw new Error('x'); };
  let broke;
  try { broke = plain(e.ctx.YDashGas.build(e.ctx.YMain.env())); } finally { e.ctx.YSalesGas.monthsFor = real; }
  assert.deepEqual(broke.months.map((m) => m.sales), [null, null]);
});

test('画面: 前の版（版7）の控えがキャッシュに残っていても使わず、版8で作り直す', () => {
  const e = env({ now: '2026-12-02 08:00' });
  e.folders();
  const cache = e.svc.globals.CacheService.getScriptCache();
  cache.put('DASH_V7_n', '1');
  cache.put('DASH_V7_0', JSON.stringify({ version: 7, today: { ymd: '2026-12-02', label: '' }, innName: '前の版の画面' }));
  e.svc.script.DASH_DATE = '2026-12-02';
  e.svc.script.DASH_AT = String(e.now());
  const page = e.ctx.doGet({}).getContent();
  assert.doesNotMatch(page, /前の版の画面/);
  assert.match(page, /class="sales"/, '版8の画面（売上の段がある）');
  assert.equal(cache.get('DASH_V8_n') !== null, true);
});
