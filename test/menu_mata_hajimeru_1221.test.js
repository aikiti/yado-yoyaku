/**
 * メニューの「自動で動くのをまた始める」（12/21）。偽物のシート・トリガー・画面で通す。ネットにはつながない。
 * 足したわけ: 「自動で動くのを止める」はあるのに、また動かす項目が見当たらなかった（前は「初期設定をやり直す」が兼ねていた）。
 * - 「困ったとき」の「自動で動くのを止める」のすぐ下に出る。前からある項目の並びは変えない
 * - 押すと、初期設定で入れるのと同じ4つ（5分おき・毎晩2時・毎朝・フォームの送信時）が入る。何度押しても4つのまま
 * - 台帳・要確認・設定・処理ログ・カレンダー・メール・しまってある値にはさわらない
 * - 初期設定がまだのとき・フォームが見つからないときは、何も入れず、何も消さずに、初期設定を案内する
 * - 止めたときのウィンドウは、メニューの項目と同じ言葉で「また始める」を言う
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadGas } = require('./load_gas.js');
const { makeServices, installClock } = require('./fakes.js');

const jst = (s) => {
  const [d, t] = s.split(' ');
  const [y, m, dd] = d.split('-').map(Number);
  const [hh, mi] = (t || '00:00').split(':').map(Number);
  return Date.UTC(y, m - 1, dd, hh - 9, mi);
};

/** 偽物の画面（メニューとウィンドウ）。test/sales_main.test.js と同じ形 */
function fakeUi() {
  const ui = {
    alerts: [], menus: [],
    ButtonSet: { OK: 'OK', YES_NO: 'YES_NO', OK_CANCEL: 'OK_CANCEL' },
    Button: { OK: 'OK', YES: 'YES', NO: 'NO', CANCEL: 'CANCEL' }
  };
  ui.alert = (a, b) => { ui.alerts.push(b === undefined ? { title: '', msg: String(a) } : { title: String(a), msg: String(b) }); return 'OK'; };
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

/**
 * 入れ物。時計は 2026-12-21 10:00。初期設定は 12/17 10:00 に済んでいて、フォームが1つある。
 * トリガーは、本物の ScriptApp と同じ呼び方で、何がどの決まりで入ったかを残す
 */
function env(o) {
  o = o || {};
  const now = jst('2026-12-21 10:00');
  const svc = makeServices({ clock: () => now, mails: [], readsBySubject: {} });
  const ui = fakeUi();
  svc.globals.SpreadsheetApp.getUi = () => ui;
  const triggers = [];
  const tb = (fn) => {
    const t = { fn };
    const b = {
      timeBased: () => { t.kind = '時刻'; return b; },
      everyMinutes: (n) => { t.everyMinutes = n; return b; },
      everyDays: (n) => { t.everyDays = n; return b; },
      atHour: (h) => { t.atHour = h; return b; },
      forForm: (f) => { t.kind = 'フォーム'; t.formId = f && f.id; return b; },
      onFormSubmit: () => { t.on = '送信'; return b; },
      create: () => { triggers.push(t); return t; }
    };
    return b;
  };
  let scopes = 0;
  Object.assign(svc.globals.ScriptApp, {
    newTrigger: tb, getProjectTriggers: () => triggers.slice(),
    deleteTrigger: (t) => { const i = triggers.indexOf(t); if (i >= 0) triggers.splice(i, 1); },
    AuthMode: { FULL: 'FULL' }, requireAllScopes: () => { scopes++; }
  });
  const form = { id: 'form-1' };
  let hasForm = !o.noForm;
  svc.globals.FormApp = { openById: (id) => (hasForm && id === form.id ? form : null) };
  const ctx = loadGas(svc.globals);
  installClock(ctx, () => now);
  ctx.YSheets.ensureAll('owner@example.com');
  ctx.YSheets.setSetting('予約カレンダーID', 'cal-1');
  ctx.YSheets.setSetting('試作モード', 'いいえ');
  ctx.YGemini.setApiKey('test-key');
  if (!o.noSetup) svc.script.SETUP_AT = String(jst('2026-12-17 10:00'));
  svc.script.FORM_ID = form.id;
  const e = {
    svc, ctx, ui, triggers, form,
    scopes: () => scopes,
    setForm: (v) => { hasForm = v; },
    lastAlert: () => ui.alerts[ui.alerts.length - 1],
    menu: (name) => { ui.menus.length = 0; ctx.onOpen(); return ui.menus.find((m) => m.name === name); },
    /** 初期設定が入れる形（setupAll が呼ぶのと同じ関数で入れる） */
    setupTriggers: () => { ctx.YMain.resetTriggers(ctx.YSheets.readSettings(), form); return JSON.parse(JSON.stringify(triggers)); }
  };
  return e;
}

/** さわっていないことを見るための写し（シートの中身・送ったメール・しまってある値・カレンダーの予定・書きこみの回数） */
function snapshot(e) {
  const sheets = ['台帳', '要確認', '設定', '処理ログ', '部屋', '履歴'].map((n) => {
    const sh = e.svc.ss.getSheetByName(n);
    return [n, sh ? sh.data : null];
  });
  return JSON.stringify({
    sheets, sent: e.svc.gmail.sent.length, script: e.svc.script, user: e.svc.user, propWrites: e.svc.propWrites.length,
    events: (e.svc.calendar.events || []).map((v) => [v.id, v.title, v.deleted])
  });
}

const WANT = [
  { fn: 'runEvery5Min', kind: '時刻', everyMinutes: 5 },
  { fn: 'nightly', kind: '時刻', everyDays: 1, atHour: 2 },
  { fn: 'morningReport', kind: '時刻', everyDays: 1, atHour: 6 },
  { fn: 'onPhoneFormSubmit', kind: 'フォーム', formId: 'form-1', on: '送信' }
];

test('メニュー: 「困ったとき」のいちばん下に「自動で動くのを止める」「自動で動くのをまた始める」の順で並ぶ。前からある項目の並びは同じ', () => {
  const e = env();
  const help = e.menu('困ったとき');
  const at = help.items.findIndex((i) => i.fn === 'stopAll');
  assert.deepEqual(help.items[at], { text: '自動で動くのを止める', fn: 'stopAll' });
  assert.deepEqual(help.items[at + 1], { text: '自動で動くのをまた始める', fn: 'startAuto' });
  assert.equal(help.items.length, at + 2, 'また始めるがいちばん下');
  assert.deepEqual(help.items.slice(0, at).map((i) => i.fn),
    ['rebuildViews', 'syncFormChoices', 'setupAll', 'compareWithYadoken', 'backupLedgerNow', 'readSalesNow', 'tryPastMails']);
  // 名前で呼べる（メニューは関数の名前で呼ぶ）
  assert.equal(typeof e.ctx.startAuto, 'function');
  assert.ok(e.ctx.Y_HANDLERS.indexOf('startAuto') >= 0);
  // 上のメニューは変えていない
  const main = e.menu('予約の仕組み');
  assert.deepEqual(main.items.filter((i) => i.fn).map((i) => i.fn),
    ['runNow', 'makeTodayReport', 'openDashboard', 'openCalendar', 'openForm', 'openSalesFolder', 'makeCountSheet']);
});

test('止める → また始める: 初期設定が入れるのと同じ4つが入る（5分おき・毎晩2時・毎朝6時・フォームの送信時）', () => {
  const e = env();
  const bySetup = e.setupTriggers();
  assert.deepEqual(bySetup, WANT, '初期設定が入れる形');
  e.ctx.stopAll();
  assert.equal(e.triggers.length, 0, '止めると0');
  e.ctx.startAuto();
  assert.deepEqual(JSON.parse(JSON.stringify(e.triggers)), bySetup, '初期設定と同じ4つ');
  // 入れた名前の関数が全部ある（ないと、自動の回が黙って失敗する）
  e.triggers.forEach((t) => assert.equal(typeof e.ctx[t.fn], 'function', t.fn));
  assert.deepEqual(e.lastAlert(), { title: '自動で動くようにしました', msg: '5分おき・毎晩2時・毎朝6時台・フォームの送信時に動きます。' });
  assert.equal(e.scopes(), 1, '許可が欠けていないかを1回見る（初期設定と同じ）');
});

test('何度押しても4つのまま。動いているときに押しても増えない', () => {
  const e = env();
  e.setupTriggers();
  e.ctx.startAuto();
  assert.equal(e.triggers.length, 4, '動いているときに押した');
  e.ctx.startAuto();
  e.ctx.startAuto();
  assert.deepEqual(JSON.parse(JSON.stringify(e.triggers)), WANT);
  // 1つだけ残っている半端な形からも、4つにそろう
  e.triggers.splice(1, 3);
  assert.equal(e.triggers.length, 1);
  e.ctx.startAuto();
  assert.deepEqual(JSON.parse(JSON.stringify(e.triggers)), WANT);
});

test('毎朝の時刻は設定のとおりに入る（設定を7時にすると7時台）', () => {
  const e = env();
  e.ctx.YSheets.setSetting('毎朝の一覧の時刻', 7);
  e.ctx.startAuto();
  assert.equal(e.triggers.find((t) => t.fn === 'morningReport').atHour, 7);
  assert.equal(e.lastAlert().msg, '5分おき・毎晩2時・毎朝7時台・フォームの送信時に動きます。');
});

test('また始めても、台帳・要確認・設定・処理ログ・カレンダー・メール・しまってある値は変わらない', () => {
  const e = env();
  // 台帳に1行ある形で見る（空の表を見比べて通さない）
  const led = e.svc.ss.getSheetByName('台帳');
  const head = led.data[0];
  const row = head.map(() => '');
  row[head.indexOf('予約キー')] = 'TEL-TEST#R1';
  row[head.indexOf('状態')] = '確定';
  row[head.indexOf('氏名')] = '架空 花子';
  led.data.push(row);
  e.ctx.stopAll();
  const before = snapshot(e);
  assert.match(before, /TEL-TEST#R1/);
  e.ctx.startAuto();
  assert.equal(snapshot(e), before);
  assert.equal(e.triggers.length, 4);
});

test('初期設定がまだのとき: 何も入れずに、初期設定を案内する。案内した項目がメニューにある', () => {
  const e = env({ noSetup: true });
  e.ctx.startAuto();
  assert.equal(e.triggers.length, 0);
  assert.equal(e.scopes(), 0);
  assert.deepEqual(e.lastAlert(), { title: '先に初期設定をしてください', msg: 'メニューの「はじめに: 初期設定をする」を押してください。' });
  const main = e.menu('予約の仕組み');
  assert.deepEqual(main.items[0], { text: 'はじめに: 初期設定をする', fn: 'setupAll' });
});

test('フォームが見つからないとき: 何も入れず、動いていた分も消さずに、初期設定のやり直しを案内する', () => {
  const e = env();
  e.setupTriggers();
  e.setForm(false);
  e.ctx.startAuto();
  assert.deepEqual(JSON.parse(JSON.stringify(e.triggers)), WANT, '動いていた4つはそのまま');
  const a = e.lastAlert();
  assert.equal(a.title, 'フォームが見つかりません');
  assert.equal(a.msg, 'メニューの「困ったとき → 初期設定をやり直す」を押してください。フォームを作り直して、自動で動くようにします。');
  // 案内した項目が「困ったとき」にある
  const help = e.menu('困ったとき');
  assert.ok(help.items.some((i) => i.fn === 'setupAll' && i.text.indexOf('初期設定をやり直す') === 0));
  // 止まっていたときも、半端に3つだけ入れない
  e.ctx.stopAll();
  e.ctx.startAuto();
  assert.equal(e.triggers.length, 0);
  // フォームが戻れば入る
  e.setForm(true);
  e.ctx.startAuto();
  assert.deepEqual(JSON.parse(JSON.stringify(e.triggers)), WANT);
});

test('止めたときのウィンドウは、メニューの項目と同じ言葉で「また始める」を言う（前の「初期設定をしてください」は言わない）', () => {
  const e = env();
  e.setupTriggers();
  const label = e.menu('困ったとき').items.find((i) => i.fn === 'startAuto').text;
  e.ctx.stopAll();
  assert.equal(e.triggers.length, 0);
  const a = e.lastAlert();
  assert.equal(a.title, '自動で動くのを止めました');
  assert.equal(a.msg, 'また動かすときは、メニューの「困ったとき → ' + label + '」を押してください。');
  assert.ok(!/初期設定/.test(a.title + a.msg));
  // ウィンドウの文は短く（1行で読める長さ。全角で60字まで）
  assert.ok(a.msg.length <= 60, String(a.msg.length));
});
