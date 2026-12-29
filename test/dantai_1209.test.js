/**
 * 団体（旅行会社など）の予約を、フォーム1回で入れる直しのテスト（12/9 夜）。中身はすべて架空（ツアーの名前・人数・料金）。
 * - フォームの「部屋」はチェックの形（2部屋以上を選べる）。大人は40人まで（src/gas_form.js）
 * - 前の版のフォーム（部屋を1つ選ぶ形）は、同じ場所のチェックの形に入れ替える（YForm.syncChoices）
 * - 変更・取消は、同じ予約の部屋をまとめて当てる。部屋を足す変更は同じ予約番号で行を入れる（src/core_ledger.js applyByRoomDate）
 * - 10分以内に部屋を足して送り直した新規は、前の予約に部屋を足す（src/gas_main.js formGrown）
 * - 宿研の知らせは、1つの回答で1通にまとめる（YLedger.yadoMails・sendYadoMails）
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

// 旅行会社の7室の組（架空。部屋の名前だけ見本の部屋シートと同じ）
const SEVEN = ['暁', '若草', '朝霧', '雫', 'しおⅠ', 'しおⅡ', 'ひなた'];
const SEVEN_SHEET_ORDER = ['暁', '朝霧', '若草', '雫', 'しおⅠ', 'しおⅡ', 'ひなた'];

/** フォーム（初期設定で作る物）。問いの形（kind）を書き換えられる（前の版のフォームを作るため）。形の違う as〜Item は本物と同じく失敗する */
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
      const choice = () => ({ setChoiceValues: (v) => { it.choices = v; } });
      items.push(Object.assign(it, {
        getTitle: () => it.title, getHelpText: () => it.help, setHelpText: (h) => { it.help = h; return it; },
        getType: () => it.kind.toUpperCase(), getIndex: () => items.indexOf(it),
        asListItem: () => { if (it.kind !== 'list') throw new Error('リストの問いではない: ' + it.title); return choice(); },
        asCheckboxItem: () => { if (it.kind !== 'checkbox') throw new Error('チェックの問いではない: ' + it.title); return choice(); }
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
      getItems: () => items.slice(),
      moveItem: (from, to) => { const [x] = items.splice(from, 1); items.splice(to, 0, x); },
      deleteItem: (x) => { const i = typeof x === 'number' ? x : items.indexOf(x); if (i < 0) throw new Error('ない問いは消せない'); items.splice(i, 1); },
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
      DestinationType: { SPREADSHEET: 'SPREADSHEET' },
      ItemType: { CHECKBOX: 'CHECKBOX', LIST: 'LIST' }
    }
  };
}

/** 入れ物（時計は 2026-12-10 09:00） */
function env() {
  let now = jst('2026-12-10 09:00');
  const svc = makeServices({ clock: () => now, mails: [], readsBySubject: {} });
  const forms = fakeFormApp();
  svc.globals.FormApp = forms.FormApp;
  const ctx = loadGas(svc.globals);
  installClock(ctx, () => now);
  ctx.YSheets.ensureAll('owner@example.com');
  ctx.YSheets.setSetting('予約カレンダーID', 'cal-1');
  ctx.YSheets.setSetting('試作モード', 'いいえ');
  ctx.YGemini.setApiKey('test-key');
  const T = ctx.YForm.T;
  const e = {
    svc, ctx, forms, T,
    now: () => now, add: (ms) => { now += ms; },
    sheet: (n) => svc.ss.getSheetByName(n),
    ledger: () => svc.ss.getSheetByName('台帳').table().filter((r) => r['予約キー']),
    yado: () => svc.gmail.sent.filter((m) => /^【宿研を/.test(m.subject)),
    log: (id) => svc.ss.getSheetByName('処理ログ').table().find((r) => r['メールID'] === 'FORM-' + id),
    reviews: () => svc.ss.getSheetByName('要確認').table().filter((r) => r['元'])
  };
  /** フォームを送る（gap ミリ秒あけて） */
  e.send = (id, items, gap) => {
    now += gap === undefined ? 30 * 60000 : gap;
    const response = {
      getId: () => id, getRespondentEmail: () => '', getTimestamp: () => new Date(now),
      getItemResponses: () => Object.keys(items).map((t) => ({ getItem: () => ({ getTitle: () => t }), getResponse: () => items[t] }))
    };
    ctx.onPhoneFormSubmit({ response });
  };
  e.on = (ci) => e.ledger().filter((r) => r['チェックイン日'] === ci);
  e.live = (ci) => e.on(ci).filter((r) => r['状態'] === '確定');
  return e;
}

/** 旅行会社の7室の新規（架空のツアー。14名・料金は合計） */
function tourNew(T, o) {
  return Object.assign({
    [T.kind]: '新規', [T.via]: 'メール', [T.name]: '架空ツアー（試験旅行社）', [T.checkin]: '2027-04-12', [T.nights]: '1',
    [T.room]: SEVEN.slice(), [T.adults]: '14', [T.children]: '0', [T.breakfast]: '朝食あり', [T.time]: '16:00',
    [T.memo]: '自転車のツアー', [T.price]: '700,000', [T.yado]: 'あとで'
  }, o || {});
}

// ---- フォームの形 ----

test('団体: 新しく作るフォームの「部屋」はチェックの形（2部屋以上を選べる）。説明を付け、必須。大人は1〜40人', () => {
  const e = env();
  const r = e.ctx.YForm.ensure(e.svc.ss, e.ctx.YSheets.readRooms(), e.ctx.YSheets.readSettings());
  assert.equal(r.created, true);
  const items = e.forms.forms[0].items;
  const room = items.filter((i) => i.title === '部屋');
  assert.equal(room.length, 1);
  assert.equal(room[0].kind, 'checkbox');
  assert.equal(room[0].required, true);
  assert.equal(room[0].help, '2部屋以上の予約は、全部の部屋にチェックします。人数と料金は全部の部屋の合計です。取消は、取り消す部屋にチェックします');
  assert.deepEqual(room[0].choices, ['暁', '朝霧', '若草', '雫', 'しおⅠ', 'しおⅡ', '蘭', '桐', 'ひなた']);
  const adults = items.find((i) => i.title === '大人');
  assert.equal(adults.kind, 'list');
  assert.equal(adults.choices.length, 40);
  assert.deepEqual([adults.choices[0], adults.choices[39]], ['1', '40']);
  // 並び（泊数のすぐ下に部屋、その下に大人）は前と同じ
  const titles = items.map((i) => i.title);
  assert.equal(titles[titles.indexOf('部屋') - 1], '泊数');
  assert.equal(titles[titles.indexOf('部屋') + 1], '大人');
});

test('団体: 前の版のフォーム（部屋を1つ選ぶ形・大人8人まで）は、同じ場所のチェックの形に入れ替え、大人を40人までにする。2回目は何もしない', () => {
  const e = env();
  e.ctx.YForm.ensure(e.svc.ss, e.ctx.YSheets.readRooms(), e.ctx.YSheets.readSettings());
  const form = e.forms.forms[0];
  // 前の版の形にする
  const at = form.items.findIndex((i) => i.title === '部屋');
  Object.assign(form.items[at], { kind: 'list', help: '' });
  form.items.find((i) => i.title === '大人').choices = ['1', '2', '3', '4', '5', '6', '7', '8'];
  const before = form.items.map((i) => i.title);
  const notes = plain(e.ctx.YForm.syncChoices(form, e.ctx.YSheets.readRooms(), '見本の宿'));
  assert.ok(notes.includes('フォームの「部屋」を、2部屋以上をまとめて選べる形にしました'), notes.join(' / '));
  assert.deepEqual(form.items.map((i) => i.title), before, '問いの並びは変わらない');
  const room = form.items[at];
  assert.equal(room.title, '部屋');
  assert.equal(room.kind, 'checkbox');
  assert.equal(room.required, true);
  assert.equal(room.help, e.ctx.YForm.ROOM_HELP);
  assert.equal(form.items.find((i) => i.title === '大人').choices.length, 40);
  // 2回目は入れ替えない（知らせも出ない）
  const again = plain(e.ctx.YForm.syncChoices(form, e.ctx.YSheets.readRooms(), '見本の宿'));
  assert.equal(again.filter((n) => /部屋/.test(n)).length, 0, again.join(' / '));
  assert.equal(form.items.filter((i) => i.title === '部屋').length, 1);
  assert.equal(form.items[at].kind, 'checkbox');
});

test('団体: 入れ替えの途中で止まって「部屋」が2つ（チェックと1つ選ぶ形）あるときは、前の形を消すだけ。前の問いが消せなければ作った問いを消して元に戻す', () => {
  const e = env();
  e.ctx.YForm.ensure(e.svc.ss, e.ctx.YSheets.readRooms(), e.ctx.YSheets.readSettings());
  const form = e.forms.forms[0];
  const at = form.items.findIndex((i) => i.title === '部屋');
  form.addListItem().setTitle('部屋').setChoiceValues(['暁']);
  let notes = plain(e.ctx.YForm.syncChoices(form, e.ctx.YSheets.readRooms(), '見本の宿'));
  assert.ok(notes.includes('フォームの「部屋」の前の形（1つ選ぶ形）を消しました'), notes.join(' / '));
  assert.deepEqual(form.items.filter((i) => i.title === '部屋').map((i) => i.kind), ['checkbox']);
  assert.equal(form.items[at].kind, 'checkbox');
  // 前の問いが消せないフォーム: 作ったチェックの問いを消して、前の形のまま選択肢だけ直す
  Object.assign(form.items[at], { kind: 'list' });
  const del = form.deleteItem;
  let calls = 0;
  form.deleteItem = (x) => { calls += 1; if (calls === 1) throw new Error('消せません'); return del(x); };
  notes = plain(e.ctx.YForm.syncChoices(form, e.ctx.YSheets.readRooms(), '見本の宿'));
  assert.ok(notes.some((n) => /2部屋以上を選べる形にできませんでした（消せません）/.test(n)), notes.join(' / '));
  assert.deepEqual(form.items.filter((i) => i.title === '部屋').map((i) => i.kind), ['list'], '「部屋」は1つだけ');
  assert.equal(form.items[at].choices.length, 9);
});

test('団体: 「部屋」の答えは名前の並び（チェックの形）でも名前1つ（前の版）でも読む。並びは部屋シートの順・重なりは1つ・ない名前は分ける', () => {
  const e = env();
  const rooms = e.ctx.YSheets.readRooms();
  const R = (v) => plain(e.ctx.YForm.roomIdsFrom(v, rooms));
  assert.deepEqual(R(['ひなた', '暁', '若草']), { ids: ['R1', 'R3', 'R9'], miss: [] });
  assert.deepEqual(R('しおⅡ'), { ids: ['R6'], miss: [] });
  assert.deepEqual(R('しおⅡ（R6）'), { ids: ['R6'], miss: [] });
  assert.deepEqual(R(['暁', '暁', ' 朝霧 ']), { ids: ['R1', 'R2'], miss: [] });
  assert.deepEqual(R(['暁', '離れ']), { ids: ['R1'], miss: ['離れ'] });
  assert.deepEqual(R(''), { ids: [], miss: [] });
  assert.deepEqual(R(null), { ids: [], miss: [] });
  assert.deepEqual(R([]), { ids: [], miss: [] });
});

// ---- 新規 ----

test('団体: 7室の新規は1回で7行。予約番号は同じ・人数と料金は1行目（部屋シートの順の最初）に合計・ほかの行は「人数は1行目に合計」。宿研の知らせは1通', () => {
  const e = env();
  e.send('t1', tourNew(e.T));
  const rows = e.live('2027-04-12');
  assert.deepEqual(rows.map((r) => r['部屋']), SEVEN_SHEET_ORDER);
  assert.equal(new Set(rows.map((r) => r['予約番号'])).size, 1);
  assert.match(rows[0]['予約番号'], /^MAIL-/);
  assert.equal(new Set(rows.map((r) => String(r['予約キー']).split('#')[0])).size, 1, '予約キーの頭も同じ');
  assert.deepEqual([rows[0]['大人'], rows[0]['子ども'], rows[0]['予約時の金額'], rows[0]['確かめること']], [14, 0, 700000, '']);
  rows.slice(1).forEach((r) => {
    assert.deepEqual([r['大人'], r['予約時の金額'], r['確かめること']], ['', '', '人数は1行目に合計'], r['部屋']);
  });
  rows.forEach((r) => {
    assert.deepEqual([r['氏名'], r['経路'], r['チェックアウト日'], r['朝食'], r['宿研を止めた']], ['架空ツアー（試験旅行社）', 'メール', '2027-04-13', 'あり', false]);
  });
  assert.equal(e.log('t1')['結果'], '済み');
  const m = e.yado();
  assert.equal(m.length, 1, '部屋の数だけ届かない');
  assert.equal(m[0].subject, '【宿研を止めてください】メールの予約 7室 4/12〜1泊 14名');
  assert.match(m[0].body, /^メールで予約を受けました。宿研の在庫を止めてください。/);
  assert.match(m[0].body, /\n部屋: 暁・朝霧・若草・雫・しおⅠ・しおⅡ・ひなた（7室）\n/);
  assert.match(m[0].body, /\n日付: 4\/12\(月\)〜4\/13\(火\)（1泊）\n/);
  assert.match(m[0].body, /\n人数: 大人14（7室の合計）\n/);
  assert.match(m[0].body, /止めたら台帳の「宿研を止めた」に、部屋ごとに✓を付けてください。/);
  assert.match(m[0].body, /このメールは1回だけお送りしています。/);
  assert.doesNotMatch(m[0].body, /架空ツアー|試験旅行社/, 'お名前は入れない');
  // 売上（電話など）は1件・料金は1回だけ数える
  const mo = plain(e.ctx.YReports.month(plain(e.ctx.YSheets.readLedger().rows), 2027, 4, e.ctx.YSheets.readRooms(), [], '2026-10-20', { key: '2027-04', state: 'まだ' }));
  assert.equal(mo.sales.phone, 700000);
  assert.equal(mo.sales.phoneCount, 1);
});

test('団体: 部屋シートにない名前が1つでもあれば、全部を【要確認】に回す（一部の部屋だけ入れない）', () => {
  const e = env();
  e.send('t2', tourNew(e.T, { [e.T.room]: ['暁', '離れ'] }));
  assert.equal(e.on('2027-04-12').length, 0);
  assert.equal(e.log('t2')['結果'], '要確認');
  assert.match(e.log('t2')['理由'], /部屋シートにない部屋が選ばれている（離れ）/);
});

test('団体: 10分以内の同じ部屋の組は二度押し（入れない）。部屋を足して送り直したら、前の予約に部屋を足す（行は重複しない）', () => {
  const e = env();
  const T = e.T;
  const base = tourNew(T, { [T.room]: ['暁', '若草'], [T.adults]: '4', [T.price]: '' });
  e.send('g1', base);
  assert.equal(e.live('2027-04-12').length, 2);
  e.send('g2', base, 2 * 60000);
  assert.equal(e.live('2027-04-12').length, 2, '二度押し');
  assert.equal(e.log('g2')['結果'], '読み飛ばし');
  // 雫を足して送り直す（人数も6名に）
  e.send('g3', Object.assign({}, base, { [T.room]: ['暁', '若草', '雫'], [T.adults]: '6' }), 3 * 60000);
  const rows = e.live('2027-04-12');
  assert.deepEqual(rows.map((r) => r['部屋']).sort(), ['若草', '暁', '雫'].sort());
  assert.equal(new Set(rows.map((r) => String(r['予約キー']).split('#')[0])).size, 1, '同じ予約');
  assert.equal(new Set(rows.map((r) => r['予約番号'])).size, 1);
  assert.equal(rows.find((r) => r['部屋'] === '暁')['大人'], 6, '人数はあとの回答の合計');
  const shizuku = rows.find((r) => r['部屋'] === '雫');
  assert.deepEqual([shizuku['大人'], shizuku['確かめること'], shizuku['宿研を止めた']], ['', '人数は1行目に合計', false]);
  assert.equal(e.log('g3')['結果'], '済み');
  assert.match(e.log('g3')['理由'], /部屋が増えていたので、前の予約（MAIL-[\d-]+）に部屋を足した/);
  // 宿研の知らせ: 1回目に2室の1通、3回目は足した雫だけ
  assert.deepEqual(e.yado().map((m) => m.subject), ['【宿研を止めてください】メールの予約 2室 4/12〜1泊 4名', '【宿研を止めてください】メールの予約 雫 4/12〜1泊']);
  // 10分を過ぎたら別の予約（今までどおり）
  e.send('g4', Object.assign({}, base, { [T.checkin]: '2027-04-20' }));
  e.send('g5', Object.assign({}, base, { [T.checkin]: '2027-04-20', [T.room]: ['暁', '若草', '雫'] }), 11 * 60000);
  assert.equal(e.live('2027-04-20').length, 5);
});

// ---- 変更 ----

test('団体: 日付の移動は、全部の部屋にチェックして1回で。7行とも動き、宿研の知らせは1通（直してください）', () => {
  const e = env();
  const T = e.T;
  e.send('m1', tourNew(T));
  e.send('m2', { [T.kind]: '変更', [T.checkin]: '2027-04-19', [T.room]: SEVEN.slice(), [T.origRoom]: '（同じ）', [T.origDate]: '2027-04-12', [T.yado]: 'あとで' });
  assert.equal(e.live('2027-04-12').length, 0);
  const rows = e.live('2027-04-19');
  assert.equal(rows.length, 7);
  rows.forEach((r) => assert.deepEqual([r['チェックアウト日'], r['泊数']], ['2027-04-20', 1], r['部屋']));
  assert.equal(rows.find((r) => r['部屋'] === '暁')['大人'], 14, '人数は1行目のまま');
  assert.equal(rows.find((r) => r['部屋'] === '暁')['予約時の金額'], 700000, '料金が空なら前の額のまま');
  assert.equal(e.log('m2')['結果'], '済み');
  assert.equal(e.log('m2')['理由'], '変更 7件');
  const m = e.yado();
  assert.equal(m.length, 2);
  assert.equal(m[1].subject, '【宿研を直してください】メールの予約の変更 7室 4/19〜1泊 14名');
  assert.match(m[1].body, /^メールで受けた予約の日付が変わりました。前の日の在庫を戻して、新しい日を止めてください。/);
  // 前の日付（戻す日）も書く（12/9 夜）
  assert.match(m[1].body, /\n日付: 4\/19\(月\)〜4\/20\(火\)（1泊）\n前の日付: 4\/12\(月\)〜4\/13\(火\)（1泊）\n人数: /);
  assert.doesNotMatch(m[1].body, /前の部屋/);
  assert.match(m[1].body, /直したら台帳の「宿研を止めた」に、部屋ごとに✓を付けてください。/);
});

test('団体: 変更で「元の部屋」が（同じ）のまま予約の部屋の一部だけにチェックしたら【要確認】に回す（ほかの部屋を落とさない）。同じ予約の別の部屋に替える変更も', () => {
  const e = env();
  const T = e.T;
  e.send('p1', tourNew(T));
  e.send('p2', { [T.kind]: '変更', [T.checkin]: '2027-04-19', [T.room]: ['暁'], [T.origRoom]: '（同じ）', [T.origDate]: '2027-04-12', [T.yado]: 'はい' });
  assert.equal(e.live('2027-04-12').length, 7, '何も変えない');
  assert.equal(e.log('p2')['結果'], '要確認');
  assert.match(e.log('p2')['理由'], /2部屋以上の予約（暁・朝霧・若草・雫・しおⅠ・しおⅡ・ひなた 2027-04-12）の変更で、選んだ部屋（暁）が予約の部屋と合わない。/);
  assert.match(e.log('p2')['理由'], /全部の部屋を直すときは「部屋」で全部の部屋を選び、1部屋だけ直すときは「元の部屋」でその部屋を選んで、送り直してください/);
  // 【要確認】には元の予約のお名前を出す（変更のフォームはお名前を入れないので、前は「氏名?」だった。12/9 夜）
  const rv = e.reviews().find((r) => r['元'] === 'FORM-p2');
  assert.equal(rv['氏名'], '架空ツアー（試験旅行社）');
  e.send('p3', { [T.kind]: '変更', [T.checkin]: '2027-04-19', [T.room]: ['しおⅠ'], [T.origRoom]: '暁', [T.origDate]: '2027-04-12', [T.yado]: 'はい' });
  assert.equal(e.live('2027-04-12').length, 7);
  assert.equal(e.log('p3')['結果'], '要確認');
  assert.match(e.log('p3')['理由'], /暁を同じ予約のしおⅠに替える変更は、人が確かめる/);
});

test('団体: 「元の部屋」でその部屋を選び「部屋」を1つにすれば、その部屋だけを直す（1部屋だけ1泊延びる・1部屋だけ別の部屋に替える）', () => {
  const e = env();
  const T = e.T;
  e.send('o1', tourNew(T, { [T.yado]: 'はい' }));
  // しおⅡだけ2泊に
  e.send('o2', { [T.kind]: '変更', [T.checkin]: '2027-04-12', [T.nights]: '2', [T.room]: ['しおⅡ'], [T.origRoom]: 'しおⅡ', [T.origDate]: '2027-04-12', [T.yado]: 'あとで' });
  let rows = e.live('2027-04-12');
  assert.equal(rows.length, 7);
  assert.deepEqual(rows.filter((r) => r['チェックアウト日'] === '2027-04-14').map((r) => r['部屋']), ['しおⅡ']);
  assert.equal(rows.filter((r) => r['チェックアウト日'] === '2027-04-13').length, 6);
  assert.equal(e.log('o2')['結果'], '済み');
  // ひなたを桐に替える（ほかの部屋はそのまま）
  e.send('o3', { [T.kind]: '変更', [T.checkin]: '2027-04-12', [T.room]: ['桐'], [T.origRoom]: 'ひなた', [T.origDate]: '2027-04-12', [T.yado]: 'あとで' });
  rows = e.live('2027-04-12');
  assert.deepEqual(rows.map((r) => r['部屋']).sort(), ['暁', '朝霧', '若草', '雫', 'しおⅠ', 'しおⅡ', '桐'].sort());
  assert.equal(new Set(rows.map((r) => r['予約番号'])).size, 1);
  assert.equal(e.log('o3')['結果'], '済み');
  // 宿研の知らせは、直した部屋の分だけ（1通ずつ）
  assert.deepEqual(e.yado().map((m) => m.subject), ['【宿研を直してください】メールの予約の変更 しおⅡ 4/12〜2泊', '【宿研を直してください】メールの予約の変更 桐 4/12〜1泊']);
  // 前の日付・前の部屋を書く（12/9 夜。知らせ先の方が、戻す日と部屋を探さなくてよいように）
  const [m1, m2] = e.yado().map((m) => m.body);
  assert.match(m1, /^メールで受けた予約の日付が変わりました。/);
  assert.match(m1, /\n部屋: しおⅡ\n日付: 4\/12\(月\)〜4\/14\(水\)（2泊）\n前の日付: 4\/12\(月\)〜4\/13\(火\)（1泊）\n/);
  assert.match(m2, /^メールで受けた予約の部屋が変わりました。前の部屋の在庫を戻して、新しい部屋を止めてください。/);
  assert.match(m2, /\n部屋: 桐\n前の部屋: ひなた\n日付: 4\/12\(月\)〜4\/13\(火\)（1泊）\n/);
  assert.doesNotMatch(m2, /前の日付/);
});

test('団体: 変更で部屋を足すと、同じ予約番号で行が入る（人数の合計は1行目）。宿研の知らせは足した部屋だけ（止めてください）', () => {
  const e = env();
  const T = e.T;
  e.send('a1', tourNew(T, { [T.room]: ['暁', '若草'], [T.adults]: '4', [T.yado]: 'はい' }));
  assert.equal(e.yado().length, 0, '「はい」なら知らせない');
  e.send('a2', { [T.kind]: '変更', [T.checkin]: '2027-04-12', [T.room]: ['暁', '若草', '雫'], [T.adults]: '6', [T.origRoom]: '（同じ）', [T.origDate]: '2027-04-12', [T.yado]: 'あとで' });
  const rows = e.live('2027-04-12');
  assert.equal(rows.length, 3);
  assert.equal(new Set(rows.map((r) => r['予約番号'])).size, 1);
  assert.equal(rows.find((r) => r['部屋'] === '暁')['大人'], 6);
  const shizuku = rows.find((r) => r['部屋'] === '雫');
  assert.deepEqual([shizuku['大人'], shizuku['確かめること'], shizuku['宿研を止めた'], shizuku['チェックアウト日'], shizuku['経路']], ['', '人数は1行目に合計', false, '2027-04-13', 'メール']);
  assert.deepEqual([rows.find((r) => r['部屋'] === '暁')['宿研を止めた'], rows.find((r) => r['部屋'] === '若草')['宿研を止めた']], [true, true], '前の部屋の印はそのまま');
  assert.equal(e.log('a2')['理由'], '変更 1件・追加 1行');
  assert.deepEqual(e.yado().map((m) => m.subject), ['【宿研を止めてください】メールの予約 雫 4/12〜1泊']);
});

test('団体: 変更で人数の合計が変わったら1行目に入れ、ほかの行の人数を空にする（予約サイトの2部屋の予約で、部屋ごとに人数が入っていたとき）。合計が同じなら部屋ごとの人数を崩さない', () => {
  const ctx = loadGas({});
  const L = ctx.YLedger;
  const C = { now: '2026-12-10 10:00:00', source: 'f1', roomName: (id) => ({ R1: '暁', R2: '朝霧', R3: '若草' }[id] || id) };
  const bk = (o) => Object.assign({ kind: 'new', site: 'Booking.com', numbers: ['BK-1'], guest: '試験 一家', checkin: '2027-05-01', checkinTime: '', checkout: '2027-05-03', nights: 2,
    rooms: [{ id: 'R3', adults: 3, children: 0 }, { id: 'R1', adults: 2, children: 0 }], adults: 5, children: 0, breakfast: '?', plan: '', amount: 90000, requests: '', flags: [] }, o);
  let rows = plain(L.applyOps([], plain(L.apply([], bk(), C)).ops, 'x'));
  assert.deepEqual(rows.map((r) => [r.roomId, r.adults, r.amount]), [['R3', 3, 90000], ['R1', 2, '']]);
  const form = (o) => Object.assign(bk({ kind: 'change', site: '電話', numbers: [], amount: null, nights: null, checkout: null, rooms: [{ id: 'R1' }, { id: 'R3' }] }), o);
  // 合計が同じ（5名）なら何もしない
  let ap = plain(L.applyByRoomDate(rows, form({ adults: 5, children: 0 }), '', '2027-05-01', C));
  assert.equal(ap.result, 'duplicate');
  // 合計が6名: 1行目（部屋シートの順で最初の暁）に合計、若草の人数は空にして印
  ap = plain(L.applyByRoomDate(rows, form({ adults: 6, children: 0, amount: 96000 }), '', '2027-05-01', C));
  assert.equal(ap.result, 'update');
  rows = plain(L.applyOps(rows, ap.ops, 'y'));
  const by = (id) => rows.find((r) => r.roomId === id);
  assert.deepEqual([by('R1').adults, by('R1').amount, by('R1').flags], [6, 96000, '']);
  assert.deepEqual([by('R3').adults, by('R3').children, by('R3').amount, by('R3').flags], ['', '', '', '人数は1行目に合計'], '料金も重ねて数えない');
});

test('団体: 部屋ごとに泊数が違う予約で「泊数」が空の変更は人に回す。泊数を選べば全部の部屋をその泊数にする', () => {
  const ctx = loadGas({});
  const L = ctx.YLedger;
  const C = { now: '2026-12-10 10:00:00', source: 'f1', roomName: (id) => id };
  const mk = (room, out) => ({ kind: 'new', site: '電話', numbers: ['TEL-1'], guest: '試験 団体', checkin: '2027-06-01', checkinTime: '', checkout: out, nights: null,
    rooms: [{ id: room }], adults: 2, children: 0, breakfast: '?', plan: '', amount: null, requests: '', flags: [] });
  let rows = plain(L.applyOps([], plain(L.apply([], mk('R1', '2027-06-02'), C)).ops, 'x'));
  rows = rows.concat(plain(L.applyOps([], plain(L.apply([], mk('R2', '2027-06-03'), Object.assign({}, C, { source: 'f2' }))).ops, 'x'))
    .map((r) => Object.assign(r, { key: 'TEL-1#R2' })));
  const change = (o) => Object.assign({ kind: 'change', site: '電話', numbers: [], guest: '', checkin: '2027-06-08', checkinTime: '', checkout: null, nights: null,
    rooms: [{ id: 'R1' }, { id: 'R2' }], adults: null, children: null, breakfast: '?', plan: '', amount: null, requests: '', flags: [] }, o);
  let ap = plain(L.applyByRoomDate(rows, change(), '', '2027-06-01', C));
  assert.equal(ap.result, 'conflict');
  assert.match(ap.message, /部屋ごとに泊数が違う/);
  ap = plain(L.applyByRoomDate(rows, change({ nights: 2, checkout: '2027-06-10' }), '', '2027-06-01', C));
  assert.equal(ap.result, 'update');
  rows = plain(L.applyOps(rows, ap.ops, 'y'));
  assert.deepEqual(rows.map((r) => [r.roomId, r.checkin, r.checkout]), [['R1', '2027-06-08', '2027-06-10'], ['R2', '2027-06-08', '2027-06-10']]);
});

// ---- 取消 ----

test('団体: 1部屋だけの取消はその部屋だけ（ほかの6室は残る）。全部の部屋にチェックすれば予約ごと。止めてあった部屋は「戻してください」を1通で', () => {
  const e = env();
  const T = e.T;
  e.send('c1', tourNew(T, { [T.yado]: 'はい' }));
  e.send('c2', { [T.kind]: '取消', [T.checkin]: '2027-04-12', [T.room]: ['しおⅡ'], [T.yado]: 'あとで' });
  let rows = e.on('2027-04-12');
  assert.deepEqual(rows.filter((r) => r['状態'] === '取消').map((r) => r['部屋']), ['しおⅡ']);
  assert.equal(rows.filter((r) => r['状態'] === '確定').length, 6);
  assert.equal(e.log('c2')['理由'], '取消 1行');
  assert.deepEqual(e.yado().map((m) => m.subject), ['【宿研を戻してください】メールの予約の取消 しおⅡ 4/12〜1泊']);
  // 残りの6室を1回で取り消す（チェックした部屋がそのまま取消になる）
  e.send('c3', { [T.kind]: '取消', [T.checkin]: '2027-04-12', [T.room]: ['暁', '若草', '朝霧', '雫', 'しおⅠ', 'ひなた'], [T.yado]: 'あとで' });
  rows = e.on('2027-04-12');
  assert.equal(rows.filter((r) => r['状態'] === '確定').length, 0);
  assert.equal(e.log('c3')['理由'], '取消 6行');
  const m = e.yado();
  assert.equal(m.length, 2);
  assert.equal(m[1].subject, '【宿研を戻してください】メールの予約の取消 6室 4/12〜1泊 14名');
  assert.match(m[1].body, /\n部屋: 暁・朝霧・若草・雫・しおⅠ・ひなた（6室）\n/);
  assert.match(m[1].body, /戻したら台帳の「宿研を戻した」に、部屋ごとに✓を付けてください。/);
});

test('団体: 合計の入った部屋（暁）だけを取り消したら、人数と料金を残る部屋の1つ目（朝霧）に移す（人数と売上が消えないように）。宿研の知らせは取り消した部屋だけ', () => {
  const e = env();
  const T = e.T;
  e.send('m1', tourNew(T, { [T.yado]: 'はい' }));
  e.send('m2', { [T.kind]: '取消', [T.checkin]: '2027-04-12', [T.room]: ['暁'], [T.yado]: 'あとで' });
  const rows = e.on('2027-04-12');
  const by = (n) => rows.find((r) => r['部屋'] === n);
  assert.equal(by('暁')['状態'], '取消');
  assert.deepEqual([by('朝霧')['大人'], by('朝霧')['子ども'], by('朝霧')['予約時の金額'], by('朝霧')['確かめること']], [14, 0, 700000, '']);
  assert.deepEqual([by('若草')['大人'], by('若草')['確かめること']], ['', '人数は1行目に合計'], 'ほかの部屋はそのまま');
  assert.equal(e.log('m2')['理由'], '取消 1行・人数と金額を朝霧の行に移した');
  assert.deepEqual(e.yado().map((m) => m.subject), ['【宿研を戻してください】メールの予約の取消 暁 4/12〜1泊'], '人数を移した朝霧は知らせに入れない。暁の人数は朝霧に移したので件名に出さない');
  assert.match(e.yado()[0].body, /\n人数: ほかの部屋の行に合計\n/);
  assert.deepEqual([by('暁')['大人'], by('暁')['予約時の金額'], by('暁')['確かめること']], ['', '', '人数は1行目に合計'], '取り消した暁からは消す（重複させない）');
  // 売上は残る6室の分として数える（料金は消えない）
  const L = plain(e.ctx.YSheets.readLedger().rows);
  const s2 = plain(e.ctx.YReports.month(L, 2027, 4, e.ctx.YSheets.readRooms(), [], '2026-10-20', { key: '2027-04', state: 'まだ' })).sales;
  assert.deepEqual([s2.phone, s2.phoneCount, s2.unpriced], [700000, 1, 0]);
  // 毎朝の一覧は朝霧に合計
  const rep = plain(e.ctx.YReports.morning({ today: '2027-04-12', rows: L, rooms: e.ctx.YSheets.readRooms(), openReviews: [], yado: { stop: [], reopen: [] }, ignored: [], overlaps: [], madeAt: '06:00' }));
  assert.match(rep.text, /16:00 朝霧 架空ツアー（試験旅行社）様 大人14 朝食あり/);
  assert.match(rep.text, /16:00 若草 架空ツアー（試験旅行社）様 人数は朝霧に合計 朝食あり/);
  // 部屋ごとに人数を入れた予約（どの部屋にも人数がある）は、取り消しても移さない
  const ota = [
    { key: 'BK-1#R1', status: '確定', roomId: 'R1', roomName: '暁', checkin: '2027-05-01', checkout: '2027-05-02', adults: 2, children: '', amount: '', flags: '' },
    { key: 'BK-1#R3', status: '確定', roomId: 'R3', roomName: '若草', checkin: '2027-05-01', checkout: '2027-05-02', adults: 3, children: '', amount: '', flags: '' }
  ];
  const ap = plain(e.ctx.YLedger.applyByRoomDate(ota, { kind: 'cancel', rooms: [{ id: 'R1' }] }, '', '2027-05-01', { now: 'x', roomName: (id) => id }));
  assert.deepEqual([ap.result, ap.ops.length, ap.message], ['cancel', 1, '取消 1行']);
});

test('団体: 取消でチェックした部屋に別々の予約が入っていたら、何も取り消さずに【要確認】。予約のない部屋が混ざっていても何も取り消さない', () => {
  const e = env();
  const T = e.T;
  e.send('x1', tourNew(T, { [T.room]: ['暁', '若草'] }));
  e.send('x2', tourNew(T, { [T.name]: '試験 花子', [T.room]: ['桐'], [T.adults]: '2', [T.via]: '電話' }));
  e.send('x3', { [T.kind]: '取消', [T.checkin]: '2027-04-12', [T.room]: ['暁', '若草', '桐'], [T.yado]: 'あとで' });
  assert.equal(e.live('2027-04-12').length, 3, '何も取り消さない');
  assert.equal(e.log('x3')['結果'], '要確認');
  assert.match(e.log('x3')['理由'], /選んだ部屋に、別々の予約が入っている（暁・若草・桐 2027-04-12）。取り消す予約の部屋だけにチェックして送り直してください/);
  e.send('x4', { [T.kind]: '取消', [T.checkin]: '2027-04-12', [T.room]: ['暁', '若草', 'ひなた'], [T.yado]: 'あとで' });
  assert.equal(e.live('2027-04-12').length, 3);
  assert.equal(e.log('x4')['結果'], '要確認');
  assert.match(e.log('x4')['理由'], /取り消す部屋のうち、ひなた 2027-04-12 の予約が台帳にない（ほかの部屋も取り消していません）/);
  // 元の部屋が、チェックした部屋に入っていない
  e.send('x5', { [T.kind]: '取消', [T.checkin]: '2027-04-12', [T.room]: ['暁', '若草'], [T.origRoom]: '桐', [T.yado]: 'あとで' });
  assert.equal(e.live('2027-04-12').length, 3);
  assert.match(e.log('x5')['理由'], /取り消す部屋（暁・若草）に、元の部屋（桐）が入っていない/);
});

// ---- 宿研の知らせのメール ----

test('団体: 宿研の知らせ（YLedger.yadoMails）。1行なら前と同じ文。泊まりの日が部屋で違えば部屋ごとに日付を書く。知らせのいらない行は入れない', () => {
  const ctx = loadGas({});
  const L = ctx.YLedger;
  const row = (o) => Object.assign({ key: 'TEL-1#R1', channel: '電話', status: '確定', checkin: '2027-04-12', checkout: '2027-04-13', nights: 1, roomId: 'R1', roomName: '暁',
    adults: 4, children: 1, stockClosed: false, stockReopened: '' }, o);
  const one = plain(L.yadoMails([row()], 'new'));
  assert.deepEqual(one, [plain(L.yadoMail(row(), 'new'))]);
  const many = plain(L.yadoMails([
    row(),
    row({ key: 'TEL-1#R3', roomId: 'R3', roomName: '若草', adults: '', children: '', checkout: '2027-04-14', nights: 2 }),
    row({ key: 'TEL-1#R4', roomId: 'R4', roomName: '雫', stockClosed: true })  // 止めてある（知らせない）
  ], 'new'));
  assert.equal(many.length, 1);
  assert.equal(many[0].subject, '【宿研を止めてください】電話の予約 2室 4/12〜1泊ほか 5名');
  assert.match(many[0].body, /\n部屋: 暁・若草（2室）\n日付:\n・暁 4\/12\(月\)〜4\/13\(火\)（1泊）\n・若草 4\/12\(月\)〜4\/14\(水\)（2泊）\n/);
  assert.match(many[0].body, /\n人数: 大人4・子ども1（2室の合計）\n/);
  // 止めると戻すが混ざれば2通
  const mixed = plain(L.yadoMails([row(), row({ key: 'TEL-1#R3', roomId: 'R3', roomName: '若草', status: '取消', stockClosed: true, stockReopened: false })], 'cancel'));
  assert.deepEqual(mixed.map((m) => m.subject.slice(0, 12)), ['【宿研を止めてください】', '【宿研を戻してください】']);
  assert.deepEqual(plain(L.yadoMails([], 'new')), []);
  assert.deepEqual(plain(L.yadoMails([row({ channel: '楽天トラベル' })], 'new')), [], '予約サイトの予約は知らせない');
  // 変更の前の日付と部屋（12/9 夜）。部屋ごとに前の日が違えば部屋ごとに書く。一部の部屋だけ日が変わったら、その部屋の名前を添える
  const b4 = { 'TEL-1#R1': { ci: '2027-04-05', co: '2027-04-06', room: '暁' }, 'TEL-1#R3': { ci: '2027-04-05', co: '2027-04-07', room: '若草' } };
  const two = [row(), row({ key: 'TEL-1#R3', roomId: 'R3', roomName: '若草', adults: '', children: '', checkout: '2027-04-14', nights: 2 })];
  const ch = plain(L.yadoMails(two, 'change', b4));
  assert.match(ch[0].body, /^電話で受けた予約の日付が変わりました。/);
  assert.match(ch[0].body, /\n前の日付:\n・暁 4\/5\(月\)〜4\/6\(火\)（1泊）\n・若草 4\/5\(月\)〜4\/7\(水\)（2泊）\n人数: /);
  const part = plain(L.yadoMails([row(), row({ key: 'TEL-1#R3', roomId: 'R3', roomName: '若草', adults: '', children: '' })], 'change', { 'TEL-1#R1': { ci: '2027-04-05', co: '2027-04-06', room: '暁' }, 'TEL-1#R3': { ci: '2027-04-12', co: '2027-04-13', room: '若草' } }));
  assert.match(part[0].body, /\n前の日付: 4\/5\(月\)〜4\/6\(火\)（1泊）（暁）\n/);
  // 前が分からない（前の版で控えた知らせ）なら前と同じ文
  assert.match(plain(L.yadoMails(two, 'change'))[0].body, /^電話で受けた予約の日付か部屋が変わりました。前の日の在庫を戻して、新しい日を止めてください。/);
  // 日付と部屋が両方変わった1部屋
  const both = plain(L.yadoMails([row({ roomId: 'R4', roomName: '雫' })], 'change', { 'TEL-1#R1': { ci: '2027-04-05', co: '2027-04-06', room: '暁' } }));
  assert.match(both[0].body, /^電話で受けた予約の日付と部屋が変わりました。前の日の前の部屋の在庫を戻して、新しい日の新しい部屋を止めてください。\n\n部屋: 雫\n前の部屋: 暁\n日付: 4\/12\(月\)〜4\/13\(火\)（1泊）\n前の日付: 4\/5\(月\)〜4\/6\(火\)（1泊）\n/);
});

// ---- 団体が入った日の見え方（仮想試験運用 12/9 夜: 7室と8室の団体で、確かめることが19件・「人数?」が部屋の数だけ並んだ） ----

test('団体の見え方: 毎朝の一覧は2室目から「人数は暁に合計」（「人数?」と印を出さない）。朝食は「暁ほか6室 14」。宿研の行は予約ごとに1行', () => {
  const e = env();
  const T = e.T;
  e.send('v1', tourNew(T, { [T.checkin]: '2027-04-12' }));
  e.send('v2', tourNew(T, { [T.name]: '試験 花子', [T.via]: '電話', [T.room]: ['蘭'], [T.adults]: '2', [T.price]: '' }));
  const rows = plain(e.ctx.YSheets.readLedger().rows);
  const rooms = e.ctx.YSheets.readRooms();
  const yado = plain(e.ctx.YLedger.yadoPending(rows, '2027-04-12'));
  assert.equal(yado.stop.length, 8, '宿研の印は部屋ごとに残る（✓も部屋ごと）');
  const rep = plain(e.ctx.YReports.morning({ today: '2027-04-12', rows, rooms, openReviews: [], yado, ignored: [], overlaps: [], madeAt: '06:00' }));
  const lines = rep.text.split('\n');
  assert.ok(lines.includes('  16:00 暁 架空ツアー（試験旅行社）様 大人14 朝食あり（要望: 自転車のツアー）'), rep.text);
  assert.ok(lines.includes('  16:00 朝霧 架空ツアー（試験旅行社）様 人数は暁に合計 朝食あり（要望: 自転車のツアー）'), rep.text);
  assert.doesNotMatch(rep.text, /人数\?|人数は1行目に合計/);
  const tomorrow = plain(e.ctx.YReports.morning({ today: '2027-04-13', rows, rooms, openReviews: [], yado: { stop: [], reopen: [] }, ignored: [], overlaps: [], madeAt: '06:00' }));
  assert.match(tomorrow.text, /■ 今朝の朝食 16人分（暁ほか6室 14、蘭 2）/);
  const checks = lines.filter((l) => /^- 宿研/.test(l));
  assert.deepEqual(checks, [
    '- 宿研の在庫を止めていない予約: 4/12(月) 7室（暁・朝霧・若草・雫・しおⅠ・しおⅡ・ひなた） 架空ツアー（試験旅行社）様（メール） → 宿研で止めたら、台帳の「宿研を止めた」に✓',
    '- 宿研の在庫を止めていない予約: 4/12(月) 蘭 試験 花子様（電話） → 宿研で止めたら、台帳の「宿研を止めた」に✓'
  ]);
  // 今日の一覧のシートも予約ごとに1行
  const sheetRows = rep.sheet.filter((r) => r[0] === '止めていない');
  assert.deepEqual(sheetRows.map((r) => r[1]), ['4/12(月) 7室（暁・朝霧・若草・雫・しおⅠ・しおⅡ・ひなた）', '4/12(月) 蘭']);
  assert.ok(rep.sheet.some((r) => r[1] === '朝霧' && /^人数は暁に合計 朝食あり/.test(r[3])), JSON.stringify(rep.sheet));
  // 毎朝の紙: 宿研の欄は予約ごとに1行。チェックインの表は「暁に合計」
  const html = e.ctx.YPrint.today(rep, { innName: '見本の宿', madeAt: '06:00' });
  assert.match(html, /4\/12\(月\)　7室（暁・朝霧・若草・雫・しおⅠ・しおⅡ・ひなた）　架空ツアー（試験旅行社）様（メール）<br>4\/12\(月\)　蘭　試験 花子様（電話）<br>/);
  assert.match(html, /<td>暁に合計<\/td>/);
  assert.doesNotMatch(html, /人数\?/);
});

test('団体の見え方: カレンダーの題は2室目から人数を出さない（「人数?」にしない）。説明は「人数: ほかの部屋の行に合計」。ダッシュボードの宿研は予約ごとに1つ・件数も予約の数', () => {
  const e = env();
  const T = e.T;
  e.send('w1', tourNew(T, { [T.checkin]: '2027-04-12' }));
  const rows = plain(e.ctx.YSheets.readLedger().rows);
  const by = (n) => rows.find((r) => r.roomName === n);
  assert.equal(e.ctx.YViews.title(by('暁')), '【宿研まだ】暁 架空ツアー（試験旅行社） 14名');
  assert.equal(e.ctx.YViews.title(by('朝霧')), '【宿研まだ】朝霧 架空ツアー（試験旅行社）');
  assert.match(e.ctx.YViews.description(by('朝霧')), /\n人数: ほかの部屋の行に合計\n/);
  assert.doesNotMatch(e.ctx.YViews.description(by('朝霧')), /確かめること/);
  // 人数の分からない1部屋の予約（印なし）は今までどおり「人数?」
  assert.equal(e.ctx.YViews.peopleCount({ adults: '', flags: '' }), '人数?');
  const rooms = e.ctx.YSheets.readRooms();
  const snap = plain(e.ctx.YDash.snapshot({
    today: '2027-04-12', builtAt: '2027-04-12 07:00:00', innName: '見本の宿', rooms, reviews: [], ledgerProblems: [], pendingRetries: 0, links: {}, days: 30,
    rows, yado: e.ctx.YLedger.yadoPending(rows, '2027-04-12'), holidays: []
  }));
  assert.deepEqual(snap.grid.banner.stop, ['7室（暁・朝霧・若草・雫・しおⅠ・しおⅡ・ひなた） 架空ツアー（試験旅行社）様（4/12(月)〜・メール）']);
  assert.ok(snap.checks.some((c) => c.text.indexOf('宿研の在庫を止めていない予約が1件あります') === 0), JSON.stringify(snap.checks.map((c) => c.text)));
  const heads = snap.grid.bars.filter((b) => b.kind !== 'review').map((b) => b.head).sort();
  assert.ok(heads.includes('架空ツアー（試験旅行社）様 14名'));
  assert.equal(heads.filter((h) => h === '架空ツアー（試験旅行社）様').length, 6, '2室目からは人数を出さない（末尾に空白も残さない）');
  const today = snap.todayBox.checkins.find((x) => x.room === '朝霧');
  assert.deepEqual([today.people, today.notes], ['人数は暁に合計', []]);
});
