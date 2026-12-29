/**
 * 前の版からの入れ替えと、空きのカレンダーの作り方のテスト。ネットにはつながない。
 * - 前の版のシート（架空の8部屋・前の初期値の設定・「在庫を止めた」の見出し）を、この版の形にそろえる
 * - 空きのカレンダーは1回に30件まで作り、180日分そろったら、変わった日だけ直す
 * - 前の版の終日の帯（連泊を1本の帯で出していた予定）は、消してチェックインの日の予定に作り直す
 * - 前の版のフォームには、宿研の問いを最後に足す
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadGas, plain } = require('./load_gas.js');
const { makeServices, installClock } = require('./fakes.js');

function jst(s) {
  const [d, t] = s.split(' ');
  const [y, m, dd] = d.split('-').map(Number);
  const [hh, mi] = (t || '00:00').split(':').map(Number);
  return Date.UTC(y, m - 1, dd, hh - 9, mi);
}

/** 前の版の形のスプレッドシートを作る（ensureAll を使わずに、前の版の見出しと中身を置く） */
function oldVersion() {
  let now = jst('2026-11-20 08:00');
  const svc = makeServices({ clock: () => now, mails: [] });
  const ctx = loadGas(svc.globals);
  installClock(ctx, () => now);
  const put = (name, rows) => {
    const sh = svc.ss.insertSheet(name);
    rows.forEach((r, i) => { sh.data[i] = r.slice(); });
    return sh;
  };
  put('設定', [['項目', '値', '説明'],
    ['宿の名前', 'いなか宿 こもれび（試作）', 'AI への説明に使う'],
    ['予約カレンダーID', 'cal-1', ''],
    ['予定の題名', '{連泊}{部屋} {氏名}様 {人数} {朝食} {時刻}{印}', '使える印: {連泊}{部屋}{氏名}{人数}{朝食}{時刻}{経路}{印}'],
    ['知らせ先', 'owner@example.com', ''],
    ['試作モード', 'いいえ', '']]);
  put('部屋', [['部屋番号', '表示名', '別名（「、」で区切る）', '定員', '色', '並び順']].concat(
    ['さくら棟', 'もみじ棟', 'ひのき棟', 'かえで棟', 'つばき棟', 'すぎ棟', 'いちょう棟', 'やなぎ棟'].map((n, i) => ['R' + (i + 1), n, '', 4, 'バジル', i + 1])));
  const head = ['予約キー', '予約番号', '経路', '状態', '氏名', 'チェックイン日', 'チェックイン時刻', 'チェックアウト日', '泊数', '部屋番号', '部屋', '大人', '子ども', '朝食',
    'プラン', '予約時の金額', '要望', '電話', '在庫を止めた', '確かめること', 'メモ', '登録日時', '更新日時', '元', '予定ID', '予定の目印'];
  put('台帳', [head]);
  ['要確認', '処理ログ', '履歴', '消耗品'].forEach((n) => svc.ss.insertSheet(n));
  ctx.YGemini.setApiKey('test-key');
  return { svc, ctx, setNow: (ms) => { now = ms; }, getNow: () => now };
}

test('前の版のシートを、この版の形にそろえる（何度やっても同じ）', () => {
  const { svc, ctx } = oldVersion();
  const notes = plain(ctx.YSheets.upgrade(''));
  assert.ok(notes.some((n) => /部屋シートを見本の9部屋にしました/.test(n)), notes.join());
  const rooms = plain(ctx.YSheets.readRooms());
  assert.deepEqual(rooms.map((r) => r.name), ['暁', '朝霧', '若草', '雫', 'しおⅠ', 'しおⅡ', '蘭', '桐', 'ひなた']);
  assert.deepEqual(rooms.map((r) => r.capacity), [4, 3, 5, 2, 3, 3, 6, 6, 7]);
  assert.equal(rooms[0].hex, '#3e5f8a');
  assert.equal(svc.ss.getSheetByName('部屋').data[0][6], '画面の色');
  const st = plain(ctx.YSheets.readSettings());
  assert.equal(st.innName, '見本の宿');
  assert.equal(st.titleTemplate, '{宿研}{部屋} {氏名} {人数}{連泊}');
  assert.equal(st.akiDays, 180);
  assert.equal(st.paperLayout, '時間の順');
  const lh = svc.ss.getSheetByName('台帳').data[0];
  assert.equal(lh[18], '宿研を止めた');
  assert.equal(lh[26], '宿研を戻した');
  assert.ok(svc.ss.getSheetByName('空きの予定').hidden);
  // 2回目は何もしない（人が直した部屋・設定を戻さない）
  svc.ss.getSheetByName('部屋').data[1][1] = '暁庵';
  assert.deepEqual(plain(ctx.YSheets.upgrade('')), []);
  assert.equal(ctx.YSheets.readRooms()[0].name, '暁庵');
});

test('人が書き換えた設定と部屋は、前の版でも入れ替えない', () => {
  const { svc, ctx } = oldVersion();
  svc.ss.getSheetByName('設定').data[1][1] = '山田の宿';
  svc.ss.getSheetByName('部屋').data[1][1] = '桜の棟';
  ctx.YSheets.upgrade('');
  assert.equal(ctx.YSheets.readSettings().innName, '山田の宿');
  assert.equal(ctx.YSheets.readRooms().length, 8);
  assert.equal(ctx.YSheets.readRooms()[0].hex, '', '画面の色がない部屋は、カレンダーの色から作る');
  assert.equal(ctx.YViews.screenColor(ctx.YSheets.readRooms()[0]), '#0b8043');
});

test('5分おきの回で前の版をそろえ、空きのカレンダーを作る。空きの予定は1回に30件まで（180日分は6回でそろう）', () => {
  const { svc, ctx, setNow, getNow } = oldVersion();
  svc.calendar.cal.name = '予約（いなか宿 こもれび（試作））';
  ctx.runEvery5Min();
  assert.equal(svc.calendar.cal.name, '予約（見本の宿）', '仕組みが付けた形のカレンダーの名前は、宿の名前に合わせる');
  assert.equal(svc.calendar.created[0].name, '空き（見本の宿）');
  assert.equal(svc.calendar.created[0].color, '#6fa8dc', '空きのカレンダーは少し薄いブルー');
  // 前の版で作った緑の空きのカレンダーも、1回だけいまの色にする（そのあと人が変えた色はそのまま）
  svc.calendar.created[0].color = '#137333';
  delete svc.script.AKI_COLOR;
  setNow(getNow() + 60000);
  ctx.runEvery5Min();
  assert.equal(svc.calendar.created[0].color, '#6fa8dc');
  svc.calendar.created[0].color = '#ffcc00';
  setNow(getNow() + 60000);
  ctx.runEvery5Min();
  assert.equal(svc.calendar.created[0].color, '#ffcc00');
  assert.equal(ctx.YSheets.readRooms().length, 9);
  const akiId = ctx.YSheets.readSettings().akiCalendarId;
  assert.ok(akiId && akiId !== 'cal-1');
  const aki = () => svc.calendar.liveOf(akiId);
  assert.equal(aki().length, 90, '3回動いて30件ずつ');
  assert.deepEqual(aki().slice(0, 2).map((e) => e.tags.akiDate), ['2026-11-20', '2026-11-21'], '近い日から');
  for (let i = 0; i < 3; i++) { setNow(getNow() + 5 * 60000); ctx.runEvery5Min(); }
  assert.equal(aki().length, 180);
  const made = svc.calendar.events.length;
  setNow(getNow() + 5 * 60000);
  ctx.runEvery5Min();
  assert.equal(svc.calendar.events.length, made, 'そろったら何も作らない');
  assert.ok(aki().every((e) => e.title === '全室空き' && e.allDay));
  // 次の日になると、先の1日分だけ足す
  setNow(jst('2026-11-21 08:00'));
  ctx.runEvery5Min();
  assert.equal(aki().length, 181);
  // 夜の点検: 消えた日は作り直す。同じ日に2つあれば1つにする
  const gone = aki().find((e) => e.tags.akiDate === '2026-12-01');
  gone.deleteEvent();
  const dup = svc.calendar.cals[akiId].createAllDayEvent('全室空き', new Date(Date.UTC(2026, 11, 2, -9)), new Date(Date.UTC(2026, 11, 3, -9)), {});
  dup.setTag('akiDate', '2026-12-02');
  setNow(jst('2026-11-22 02:00'));
  ctx.nightly();
  assert.equal(aki().filter((e) => e.tags.akiDate === '2026-12-01').length, 1);
  assert.equal(aki().filter((e) => e.tags.akiDate === '2026-12-02').length, 1);
  // 日数を減らすと、範囲より先の空きの予定は夜の点検で消す
  ctx.YSheets.setSetting('空きのまとめの日数', 30);
  setNow(jst('2026-11-23 02:00'));
  ctx.nightly();
  assert.ok(aki().every((e) => e.tags.akiDate < '2026-12-23'), String(aki().length));
  assert.equal(aki().filter((e) => e.tags.akiDate >= '2026-11-23').length, 30);
});

test('前の版の終日の帯は、消してチェックインの日の時刻つきの予定に作り直す', () => {
  const { svc, ctx, setNow, getNow } = oldVersion();
  ctx.runEvery5Min();
  // 前の版が作った予定（2泊の帯）と、その台帳の行
  const old = svc.calendar.cal.createAllDayEvent('★2泊 さくら棟 山田 花子様 大人2 素泊まり 15:00', new Date(Date.UTC(2026, 11, 12, -9)), new Date(Date.UTC(2026, 11, 14, -9)), {});
  old.setTag('yoyakuKey', 'TN-1#R1');
  const L = svc.ss.getSheetByName('台帳');
  const row = new Array(27).fill('');
  Object.assign(row, { 0: 'TN-1#R1', 1: 'TN-1', 2: 'たびねこ予約', 3: '確定', 4: '山田 花子', 5: '2026-12-12', 6: '15:00', 7: '2026-12-14', 8: 2, 9: 'R1', 10: 'さくら棟', 11: 2, 12: 0, 13: 'なし', 24: old.id, 25: 'oldsig' });
  L.data[1] = row;
  setNow(getNow() + 5 * 60000);
  ctx.runEvery5Min();
  assert.equal(old.deleted, true);
  const now = svc.calendar.live().filter((e) => e.tags.yoyakuKey === 'TN-1#R1');
  assert.equal(now.length, 1);
  assert.equal(now[0].allDay, false);
  // 台帳の「部屋」の名前は、部屋番号から書き直す（12/1。宿が部屋番号だけ入れ替えても、題名が新しい部屋の名前になるように）
  assert.equal(now[0].title, '暁 山田 花子 2名★2');
  assert.equal(L.table()[0]['部屋'], '暁');
  assert.equal(L.table()[0]['予定ID'], now[0].id);
  // 2回目は何もしない（予約のカレンダーの予定は増えも作り直しもしない）
  const yoyaku = () => svc.calendar.events.filter((e) => e.calId === 'cal-1').length;
  const n = yoyaku();
  setNow(getNow() + 5 * 60000);
  ctx.runEvery5Min();
  assert.equal(yoyaku(), n);
});

test('前の版のフォームには、宿研の問い（はい・あとで）を最後に足す。答えは台帳の印になる。料金の問いはメモの下・宿研の問いの上（12/9）', () => {
  const { ctx } = oldVersion();
  const items = [];
  let helpSets = 0;
  const item = (title, kind) => {
    let help = '';
    return { getTitle: () => title, kind, asListItem: () => ({ setChoiceValues: () => {} }),
      getHelpText: () => help, setHelpText: (h) => { help = h; helpSets++; } };
  };
  ['種類', 'お名前', '電話番号', '部屋', '（変更・取消のときだけ）元の部屋', 'メモ（要望など）'].forEach((t) => items.push(item(t, 'list')));
  let confirm = '';
  let title = '電話・FAXの予約（いなか宿 こもれび（試作））';
  let desc = '電話や FAX で受けた予約を入れます。送ったあと、宿研の在庫を止めてください。';
  const form = {
    getTitle: () => title,
    setTitle: (t) => { title = t; },
    getDescription: () => desc,
    setDescription: (d) => { desc = d; },
    getItems: () => items,
    addMultipleChoiceItem: () => {
      const it = { title: '', choices: [], help: '' };
      const o = {
        setTitle: (t) => { it.title = t; return o; },
        setChoiceValues: (v) => { it.choices = v; return o; },
        setHelpText: (h) => { it.help = h; return o; }
      };
      items.push(Object.assign(item('', 'choice'), { getTitle: () => it.title, it }));
      return o;
    },
    // 文字の欄（料金）。入力の決まり（setValidation）を付けたら分かるようにする
    addTextItem: () => {
      const it = { title: '', help: '', validation: null };
      const o = {
        setTitle: (t) => { it.title = t; return o; },
        setHelpText: (h) => { it.help = h; return o; },
        setRequired: () => { it.required = true; return o; },
        setValidation: (v) => { it.validation = v; return o; }
      };
      items.push(Object.assign(item('', 'text'), { getTitle: () => it.title, getHelpText: () => it.help, setHelpText: (h) => { it.help = h; helpSets++; }, it }));
      return o;
    },
    setConfirmationMessage: (m) => { confirm = m; },
    moveItem: (from, to) => { const [x] = items.splice(from, 1); items.splice(to, 0, x); }
  };
  ctx.YSheets.upgrade('');
  const notes = plain(ctx.YForm.syncChoices(form, ctx.YSheets.readRooms(), '見本の宿'));
  // 11/27 から: 「受けた方法」（電話・FAX・メール）を「種類」のすぐ下に足す。宿研の問いは最後のまま
  // 12/9 から: 「料金（税込・円）」をメモのすぐ下・宿研の問いのすぐ上に足す
  assert.deepEqual(items.map((i) => i.getTitle()), ['種類', '受けた方法', 'お名前', '電話番号', '部屋', '（変更・取消のときだけ）元の部屋', 'メモ（要望など）', '料金（税込・円）', '宿研を止めましたか？（取消のときは、戻しましたか？）']);
  const price = items.find((i) => i.getTitle() === '料金（税込・円）');
  assert.equal(price.it.help, '受けたときの請求額（税込）を数字で。分からなければ空で大丈夫です');
  assert.equal(price.it.validation, null, '入力の決まりは付けない');
  assert.notEqual(price.it.required, true, '空でも送れる');
  assert.ok(notes.some((n) => /「料金（税込・円）」の問いを足しました/.test(n)), notes.join());
  // 11/27 から: プルダウンにできない欄には、キーボードのマイクで話して入れられることを説明に書く
  const helpOf = (t) => items.find((i) => i.getTitle() === t).getHelpText();
  assert.equal(helpOf('お名前'), 'キーボードのマイクを押すと、話して入れられます。漢字が違っていてもかまいません（カタカナでも大丈夫です）');
  assert.equal(helpOf('電話番号'), 'キーボードのマイクを押すと、話して入れられます');
  assert.equal(helpOf('メモ（要望など）'), 'キーボードのマイクを押すと、話して入れられます');
  assert.equal(helpOf('部屋'), '', 'プルダウンの欄には書かない');
  const via = items[1];
  assert.deepEqual(plain(via.it.choices), ['電話', 'FAX', 'メール']);
  assert.equal(via.it.help, '電話なら選ばなくて大丈夫です');
  assert.ok(notes.some((n) => /受けた方法/.test(n)));
  // 11/27 から、お客様から直接届いたメールの予約もフォームで入れる。前の版の題名と説明も、メールを足した形に直す
  assert.equal(title, '電話・FAX・メールの予約（見本の宿）');
  assert.match(desc, /取消なら戻してください/);
  assert.match(desc, /^電話・FAX・メールで受けた予約を入れます。/);
  const last = items[items.length - 1];
  assert.equal(last.getTitle(), '宿研を止めましたか？（取消のときは、戻しましたか？）');
  assert.deepEqual(plain(last.it.choices), ['はい', 'あとで']);
  // 「あとで」は担当の方にすぐメールで知らせるので、送ったあとの文もそれを伝える形にした（前は「台帳の担当の方に伝えてください」）
  assert.match(confirm, /担当の方にメールでお知らせしました/);
  assert.doesNotMatch(confirm, /伝えてください/);
  assert.match(last.it.help, /担当の方にすぐメールでお知らせします/);
  ctx.YForm.syncChoices(form, ctx.YSheets.readRooms());
  assert.equal(items.filter((i) => /宿研/.test(i.getTitle())).length, 1, '2回目は足さない');
  assert.equal(items.filter((i) => i.getTitle() === '受けた方法').length, 1, '受けた方法も2回目は足さない');
  assert.equal(items.filter((i) => i.getTitle() === '料金（税込・円）').length, 1, '料金も2回目は足さない');
  const setsAfter = helpSets;
  ctx.YForm.syncChoices(form, ctx.YSheets.readRooms(), '見本の宿');
  assert.equal(helpSets, setsAfter, '説明が同じなら入れ直さない');
  // 新しい形の題名も、宿の名前が変われば合わせる。人が付けた題名には触らない
  ctx.YForm.syncChoices(form, ctx.YSheets.readRooms(), '見本の宿 本館');
  assert.equal(title, '電話・FAX・メールの予約（見本の宿 本館）');
  title = '予約の入力（家族用）';
  ctx.YForm.syncChoices(form, ctx.YSheets.readRooms(), '見本の宿');
  assert.equal(title, '予約の入力（家族用）');
});

test('予定づくり: 作った予定には先に目印を付ける。Google に止められたらその回の残りはやめ、次の回に2つ作らない（監査の指摘）', () => {
  const { svc, ctx, setNow, getNow } = oldVersion();
  ctx.runEvery5Min();
  const L = svc.ss.getSheetByName('台帳');
  const put = (i, key, guest, ci, co) => {
    const row = new Array(27).fill('');
    Object.assign(row, { 0: key, 2: 'たびねこ予約', 3: '確定', 4: guest, 5: ci, 6: '15:00', 7: co, 8: 1, 9: 'R1', 10: '暁', 11: 2, 12: 0, 13: 'なし' });
    L.data[i] = row;
  };
  put(1, 'A#R1', '甲', '2026-12-10', '2026-12-11');
  put(2, 'B#R1', '乙', '2026-12-12', '2026-12-13');
  const cal = svc.calendar.cal;
  const real = cal.createEvent;
  let first = true;
  cal.createEvent = (...a) => {
    const ev = real(...a);
    if (first) {
      first = false;
      let thrown = false;
      // 1回目だけ止められる（Google の短い時間の止めは、しばらくすると解ける）
      ev.setColor = (c) => { if (!thrown) { thrown = true; throw new Error('Service invoked too many times for one day: calendar.'); } ev.color = c; return ev; };
    }
    return ev;
  };
  setNow(getNow() + 5 * 60000);
  ctx.runEvery5Min();
  cal.createEvent = real;
  const of = (k) => svc.calendar.live().filter((e) => e.tags.yoyakuKey === k);
  assert.equal(of('A#R1').length, 1, '止められた予定にも目印が付いている');
  assert.equal(of('B#R1').length, 0, '止められたら、その回の残りはやめる');
  setNow(getNow() + 5 * 60000);
  ctx.runEvery5Min();
  assert.equal(of('A#R1').length, 1, '次の回に2つ作らない');
  assert.equal(of('B#R1').length, 1);
  // 回の時間を過ぎたら、残りは次の回に回す
  const r = ctx.YCal.apply(cal, [{ op: 'create', target: 'ledger', key: 'X', start: '2026-12-20', end: '2026-12-21', time: '15:00', title: 'x', description: '', color: '9', sig: 's' }], { deadline: 1 });
  assert.equal(r.length, 0);
  assert.equal(r.stopped, 'time');
});

test('空きのカレンダーが直せないときは、朝のメールとダッシュボードで知らせる（5分おきの回の知らせは残らないため。監査の指摘）', () => {
  const { svc, ctx, setNow, getNow } = oldVersion();
  ctx.runEvery5Min();
  const good = ctx.YSheets.readSettings().akiCalendarId;
  ctx.YSheets.setSetting('空きカレンダーID', 'cal-none');
  setNow(getNow() + 5 * 60000);
  ctx.runEvery5Min();
  assert.match(svc.script.AKI_PROBLEM || '', /空きのカレンダーが見つかりません/);
  const snap = plain(ctx.YDashGas.build(ctx.YMain.env()));
  assert.ok(snap.checks.some((c) => /空きのカレンダーが新しくなっていません/.test(c.text)));
  ctx.YSheets.setSetting('毎朝の一覧の送り先', 'owner@example.com');
  const before = svc.gmail.sent.length;
  ctx.morningReport();
  assert.match(svc.gmail.sent[before].body, /空きのカレンダーが新しくなっていません/);
  // 直れば知らせは消える
  ctx.YSheets.setSetting('空きカレンダーID', good);
  setNow(getNow() + 5 * 60000);
  ctx.runEvery5Min();
  assert.equal(svc.script.AKI_PROBLEM, undefined);
});

test('前の版の台帳に足した「宿研を戻した」の列は、書式なしテキストを引き継がない。文字の true も✓として読む（本物の Google で見つけた）', () => {
  const { svc, ctx, setNow, getNow } = oldVersion();
  const L = svc.ss.getSheetByName('台帳');
  // 前の版は「予定の目印」（右端の列）を書式なしテキストにしていた
  L.formats = { 26: '@', 25: '@' };
  ctx.YSheets.upgrade('');
  assert.equal(L.data[0][26], '宿研を戻した');
  assert.notEqual(L.formats[27], '@', '右端に足した列は自動の書式');
  assert.notEqual(L.formats[19], '@');
  // 電話の予約を止めてから取り消し、フォームで「はい（戻した）」
  const row = new Array(27).fill('');
  Object.assign(row, { 0: 'TEL-1#R9', 1: 'TEL-1', 2: '電話', 3: '確定', 4: '試験 一郎', 5: '2026-12-08', 6: '16:00', 7: '2026-12-10', 8: 2, 9: 'R9', 10: 'ひなた', 11: 2, 12: 0, 13: 'あり', 18: true });
  L.data[1] = row;
  const t = ctx.YSheets.readLedger();
  const ops = ctx.YLedger.applyByRoomDate(t.rows, { kind: 'cancel', site: '電話', numbers: [], rooms: [{ id: 'R9' }], yado: 'はい', flags: [] }, 'R9', '2026-12-08', { now: 'x', roomName: (id) => id });
  ctx.YSheets.applyLedgerOps(t, ops.ops, 'x');
  assert.equal(L.data[1][26], true, '✓（TRUE）として書けている');
  // 前の版で文字の "true" になっていた行も、✓として読み、TRUE に書き直す
  L.data[1][26] = 'true';
  assert.equal(ctx.YLedger.yadoState(ctx.YSheets.readLedger().rows[0]), '戻した');
  delete svc.script.SHEETS_VERSION;
  ctx.YSheets.upgrade('');
  assert.equal(L.data[1][26], true);
});

test('前の版のシートにも、そろえる回で見出しの保護をかける。前の版の見出しや空のシートのままでも止めない（11/26）', () => {
  // 5分おきの回より先に電話のフォームが届いても、そろえてから見比べるので止めない
  const { svc, ctx } = oldVersion();
  const T = ctx.YForm.T;
  const items = { [T.kind]: '新規', [T.name]: '前版 花子', [T.checkin]: '2026-12-20', [T.nights]: '1', [T.room]: '暁', [T.adults]: '2', [T.children]: '0', [T.yado]: 'はい' };
  const resp = { getId: () => 'old1', getRespondentEmail: () => '', getTimestamp: () => new Date(jst('2026-11-20 08:00')),
    getItemResponses: () => Object.keys(items).map((t) => ({ getItem: () => ({ getTitle: () => t }), getResponse: () => items[t] })) };
  const r = ctx.YMain.formSubmit({ response: resp });
  assert.ok(!r.paused, r.summary);
  assert.equal(svc.script.FORM_PENDING, undefined);
  assert.equal(svc.ss.getSheetByName('台帳').table().filter((x) => x['氏名'] === '前版 花子').length, 1);
  assert.equal(svc.ss.getSheetByName('要確認').data[0][0], '受付日時', '前の版の空のシートには見出しを入れる');
  assert.equal(svc.ss.getSheetByName('台帳').data[0][18], '宿研を止めた');
  assert.deepEqual(plain(ctx.YSheets.headerProblems()), []);
  const prot = (n) => (svc.ss.getSheetByName(n).protections || []).filter((p) => p.getDescription() === ctx.YSheets.PROTECT_NOTE && p.isWarningOnly()).length;
  assert.deepEqual(['設定', '部屋', '台帳', '要確認', '処理ログ', '履歴', '空きの予定'].map(prot), [2, 1, 1, 1, 1, 1, 1]);
  assert.equal(prot('消耗品'), 0);
  assert.ok(!ctx.YMain.run({}).paused);
});

// ---- 12/3: 「要確認」の移し替え（部屋番号 → 部屋の名前・済みと結果 → 登録せずに片づけるとアプリ反映状況・右端に控え） ----
const OLD_REVIEW = ['受付日時', '理由', '件名', '経路', '種類', '予約番号', '氏名', 'チェックイン日', 'チェックイン時刻', 'チェックアウト日', '泊数', '部屋番号', '書かれた部屋名',
  '大人', '子ども', '朝食', 'プラン', '予約時の金額', '要望', 'これで登録', 'この名前を別名に足す', '済み', '結果', '元', 'キー', '仮の予定ID', '仮の予定の目印'];

/** 前の版（12/1 の版）の「要確認」が入ったシート。extra は右端に人が足した列 */
function oldReview(extra) {
  const o = oldVersion();
  const { svc, ctx } = o;
  ctx.YSheets.ensureAll('owner@example.com');
  ctx.YSheets.setSetting('予約カレンダーID', 'cal-1');
  const sh = svc.ss.getSheetByName('要確認');
  Object.assign(sh, { data: [], maxColumns: 27, formats: { 12: '@', 25: '@', 26: '@', 27: '@' }, widths: {}, wraps: {}, cfRules: [], protections: [] });
  const line = (v) => {
    const r = OLD_REVIEW.map((h) => (h in v ? v[h] : ''));
    ['これで登録', 'この名前を別名に足す', '済み'].forEach((h) => { const i = OLD_REVIEW.indexOf(h); if (r[i] === '' && v['キー']) r[i] = false; });
    return r;
  };
  const stay = { 'チェックイン日': '2026-12-18', 'チェックアウト日': '2026-12-19', '泊数': 1, '種類': '新規', '経路': 'じゃらん' };
  const list = [
    Object.assign({}, stay, { 'キー': 'REV-1', '元': 'm1', '氏名': '一', '部屋番号': 'R5?・?', '理由': '部屋数が2室と書いてある（部屋数:2室）のに、読めた部屋は1部屋だけ。部屋番号の欄に2部屋とも入れてから✓を付けてください' }),
    Object.assign({}, stay, { 'キー': 'REV-2', '元': 'm2', '氏名': '二', '部屋番号': 'R3', '結果': '直してください: チェックアウト日か泊数を入れてください' }),
    Object.assign({}, stay, { 'キー': 'REV-3', '元': 'm3', '氏名': '三', '部屋番号': 'R5・R6', 'これで登録': true, '済み': true, '結果': '登録しました（追加 2行）' }),
    Object.assign({}, stay, { 'キー': 'REV-4', '元': 'm4', '氏名': '四', '部屋番号': 'r1', 'これで登録': true, 'この名前を別名に足す': true, '済み': true, '結果': '「ヴィラ」を R1 の別名に足しました。登録しました（追加 1行）' }),
    Object.assign({}, stay, { 'キー': 'REV-5', '元': 'm5', '氏名': '五', '部屋番号': '?', '済み': true, '結果': '読み直した結果: 済み（追加 1行）' }),
    Object.assign({}, stay, { 'キー': 'REV-6', '元': 'm6', '氏名': '六', '部屋番号': '', '済み': true }),
    Object.assign({}, stay, { 'キー': 'REV-7', '元': 'm7', '氏名': '七', '部屋番号': 'さくら', '種類': '取消', '済み': true, '結果': '取消の元の予約が台帳にないので、何もしませんでした' }),
    { '理由': '宿のメモ', '結果': 'ここは自分用' },
    Object.assign({}, stay, { 'キー': 'REV-8', '元': 'm8', '氏名': '八', '部屋番号': 'R2', '理由': '部屋が増える・減る・替わる変更は、人が確かめる。2部屋以上の予約なので、台帳の部屋を手で直してから「済み」に✓を付けてください' }),
    // 「これで登録」と「済み」の両方に✓（前の版では、登録されないまま片づいていた）
    Object.assign({}, stay, { 'キー': 'REV-9', '元': 'm9', '氏名': '九', '部屋番号': 'R4', 'これで登録': true, '済み': true })
  ];
  sh.data = [OLD_REVIEW.slice()].concat(list.map(line));
  if (extra) {
    sh.maxColumns = 28;
    sh.data.forEach((r, i) => { r[27] = i === 0 ? extra[0] : (extra[i] || ''); });
  }
  svc.script.SHEETS_VERSION = '6';
  ctx.YSheets.resetCache();  // 本物では、版を上げたあとの回は別の実行（覚えていることはない）
  return Object.assign(o, { sh });
}

function checkReview(sh) {
  const t = sh.table();
  const by = (k) => t.find((r) => r['キー'] === k);
  assert.deepEqual(t.filter((r) => r['キー']).map((r) => r['アプリ反映状況']), [
    '🟡 確認待ち',
    '🔴 まだ反映していません。チェックアウト日か泊数を入れてください',
    '🟢 台帳に反映しました',
    '🟢 台帳に反映しました\n「ヴィラ」を R1 の別名に足しました。',
    '🟢 台帳に反映しました\nメールを読み直しました',
    '⚪️ 片づけました。',
    '⚪️ 片づけました。取消の元の予約が台帳にないので、何もしませんでした',
    '🟡 確認待ち',
    '⚪️ 片づけました。「これで登録」にも✓がありましたが、台帳には入れていません'
  ]);
  assert.deepEqual(t.filter((r) => r['キー']).map((r) => r['アプリの控え'].split(':')[0]), ['open', 'fail', 'done', 'done', 'done', 'closed', 'closed', 'open', 'closed']);
  assert.deepEqual(t.filter((r) => r['キー']).map((r) => r['部屋']), ['しおⅠ?・?', '若草', 'しおⅠ・しおⅡ', '暁', '?', '', 'さくら', '朝霧', '雫']);
  assert.ok(t.filter((r) => r['キー']).every((r) => r['登録せずに片づける'] === false), '前の版の「済み」の✓は残さない');
  // 「これで登録」の✓が残るのは、台帳に入った行だけ（片づいた行の✓でも登録する形なので、残すと勝手に登録してしまう）
  assert.deepEqual(t.filter((r) => r['これで登録'] === true).map((r) => r['キー']), ['REV-3', 'REV-4']);
  assert.ok(t.filter((r) => r['キー']).every((r) => r['この名前を別名に足す'] === false), '片づいた行の別名の✓は外す（別名を足し直さない）');
  assert.match(by('REV-1')['理由'], /。「部屋」の欄に2部屋とも入れてから✓を付けてください$/);
  assert.match(by('REV-8')['理由'], /手で直してから「登録せずに片づける」に✓を付けてください$/);
  // 人が書いた行はさわらない
  const memo = t.find((r) => r['理由'] === '宿のメモ');
  assert.deepEqual([memo['アプリ反映状況'], memo['アプリの控え'], memo['登録せずに片づける']], ['ここは自分用', '', '']);
  // 書き換えていない列はそのまま
  assert.deepEqual(t.filter((r) => r['キー']).map((r) => r['氏名']).join(''), '一二三四五六七八九');
}

test('前の版の「要確認」を 12/3 の形にする: 部屋は名前、済みと結果はアプリ反映状況に。片づいた行は片づいたまま、まだの行はまだのまま。2回目は何もしない', () => {
  const { svc, ctx, sh, setNow, getNow } = oldReview();
  const notes = plain(ctx.YSheets.upgrade(''));
  assert.ok(notes.some((n) => /「要確認」の部屋を名前にし/.test(n)), notes.join());
  assert.equal(svc.script.SHEETS_VERSION, '9');
  assert.equal(sh.getMaxColumns(), 28);
  assert.deepEqual(plain(ctx.YSheets.headerProblems()), []);
  checkReview(sh);
  assert.equal(sh.formats[28], '@');
  assert.equal(sh.getColumnWidth(2), 340);
  assert.equal(sh.getConditionalFormatRules().length, 1);
  const pr = (sh.protections || []).map((p) => p.getRange().getA1Notation());
  assert.deepEqual(pr, ['A1:AB1']);
  const snap = JSON.stringify(sh.data);
  assert.deepEqual(plain(ctx.YSheets.upgrade('')), []);
  assert.equal(JSON.stringify(sh.data), snap);
  // 5分おきの回を回しても、片づいた行の仮の予定は出ず、台帳に入り直さない。まだの3行だけ仮の予定が出る
  setNow(getNow() + 5 * 60000);
  ctx.runEvery5Min();
  assert.equal(svc.ss.getSheetByName('台帳').table().length, 0);
  assert.equal(svc.calendar.live().filter((e) => e.color === '8').length, 3);
  checkReview(sh);
});

test('右端（AB列）に人が足した列は、消さずに右へずらす。途中で失敗しても、次の回で続きからそろう', () => {
  const mine = ['宿の覚え', 'あ', 'い', '', '', 'お'];
  const { svc, ctx, sh } = oldReview(mine);
  // 3つ目の書き込みで失敗させる
  const real = sh.getRange.bind(sh);
  let writes = 0;
  sh.getRange = (r, c, nr, nc) => {
    const x = real(r, c, nr, nc);
    if (nr > 1 && nc === 1) {
      const sv = x.setValues.bind(x);
      x.setValues = (v) => { writes += 1; if (writes === 3) throw new Error('Service Spreadsheets timed out'); return sv(v); };
    }
    return x;
  };
  assert.throws(() => ctx.YSheets.upgrade(''), /timed out/);
  assert.equal(svc.script.SHEETS_VERSION, '6', 'できるまで版を上げない');
  assert.equal(sh.data[0][11], '部屋番号', '見出しは最後に書く');
  sh.getRange = real;
  // この間の5分おきの回は、もう一度そろえてから動く
  ctx.YSheets.upgrade('');
  assert.equal(svc.script.SHEETS_VERSION, '9');
  checkReview(sh);
  assert.equal(sh.getMaxColumns(), 29);
  assert.equal(sh.data[0][27], 'アプリの控え');
  assert.deepEqual(sh.data.slice(0, 6).map((r) => r[28]), mine);
  assert.deepEqual(plain(ctx.YSheets.headerProblems()), []);
});

test('前の版のまま見出しがほかにも変わっていたら、移し替えずに止まって知らせる。戻すと次の回で移し替える', () => {
  const { svc, ctx, sh, setNow, getNow } = oldReview();
  sh.data[0][1] = 'わけ';
  const before = JSON.stringify(sh.data.slice(1));
  setNow(getNow() + 5 * 60000);
  const r = ctx.YMain.run({});
  assert.equal(r.paused, true);
  assert.equal(svc.script.SHEETS_VERSION, '6');
  assert.equal(JSON.stringify(sh.data.slice(1)), before);
  assert.ok(svc.gmail.sent.some((m) => /^【止まっています】要確認の見出しの行が変わっています/.test(m.subject)));
  sh.data[0][1] = '理由';
  setNow(getNow() + 5 * 60000);
  assert.ok(!ctx.YMain.run({}).paused);
  assert.equal(svc.script.SHEETS_VERSION, '9');
  checkReview(sh);
});

// ---- 12/9: 版8（設定に売上の3行・「部屋」の別名に Booking.com の名前） ----
const vm = require('vm');
const { buildBundle } = require('../tools/bundle.js');
const SALES_KEYS = ['毎月の予約者一覧の本数', '予約者一覧の部屋タイプ（棟の名前がないもの）', '月のまとめに売上を出す'];
// 版9で足す月ごとの目標の2行。版7のシートにはこれもない
const TARGET_KEYS = ['月ごとの売上の目標（円）', '月ごとの稼働率の目標（%）'];
// 12/8 夜の版の別名の初めの値（その版の src/gas_sheets.js の ROOM_DEFAULTS）
const PREV_ALIASES = { R1: '暁棟、Akatsuki', R2: '朝霧棟、Asagiri', R3: '若草棟、Wakakusa', R4: '雫棟、Shizuku', R5: '潮Ⅰ、Shio I', R6: '潮Ⅱ、Shio II' };

/** 版7のシート（12/8 夜の版で初期設定をした形）。設定に売上の3行と目標の2行がなく、部屋の別名は 12/8 までの初めの値 */
function v7() {
  let now = jst('2026-12-09 08:00');
  const svc = makeServices({ clock: () => now, mails: [] });
  const ctx = loadGas(svc.globals);
  installClock(ctx, () => now);
  ctx.YSheets.ensureAll('owner@example.com');
  const S = svc.ss.getSheetByName('設定');
  const R = svc.ss.getSheetByName('部屋');
  S.data = S.data.filter((r) => SALES_KEYS.indexOf(r[0]) < 0 && TARGET_KEYS.indexOf(r[0]) < 0);
  R.data.forEach((r, i) => { if (i > 0 && PREV_ALIASES[r[0]]) r[2] = PREV_ALIASES[r[0]]; });
  svc.script.SHEETS_VERSION = '7';
  ctx.YSheets.resetCache();  // 本物では、新しい版を入れたあとの回は別の実行
  return { svc, ctx, S, R };
}

test('版7から8に上げる: 設定の下に売上の3行を1回だけ足す。別名が前の初めの値のままの行に Booking.com の名前を足し、手で変えた行はさわらずに知らせる（12/9）', () => {
  const { svc, ctx, S, R } = v7();
  R.data[1][2] = '暁棟、Akatsuki、暁の間';  // 暁は人が書き換えてある
  const akatsuki = R.data[1].slice();
  const notes = plain(ctx.YSheets.upgrade(''));
  assert.equal(svc.script.SHEETS_VERSION, '9');
  // 設定: 前の版のいちばん下（試作モード）のあとに売上の3行と目標の2行（版9）。初めの値と説明つき
  const keys = S.data.slice(1).map((r) => r[0]);
  assert.deepEqual(keys.slice(-6), ['試作モード'].concat(SALES_KEYS, TARGET_KEYS));
  SALES_KEYS.concat(TARGET_KEYS).forEach((k) => assert.equal(keys.filter((x) => x === k).length, 1, k));
  const row = (k) => S.data.find((r) => r[0] === k);
  assert.deepEqual(row(SALES_KEYS[0]).slice(0, 2), [SALES_KEYS[0], 1]);
  assert.deepEqual(row(SALES_KEYS[1]).slice(0, 2), [SALES_KEYS[1], 'Private Vacation Home, DOU=桐\nPrivate Vacation Home, Wakagusa, Non Smoking=若草']);
  assert.deepEqual(row(SALES_KEYS[2]).slice(0, 2), [SALES_KEYS[2], 'はい']);
  assert.match(row(SALES_KEYS[0])[2], /^宿研から毎月ダウンロードする予約者一覧の本数（一覧が何本かに分かれている宿は、その本数）。/);
  assert.match(row(SALES_KEYS[1])[2], /1行に「部屋タイプ=棟」。Booking\.com の名前は「部屋」シートの別名にある$/);
  assert.match(row(SALES_KEYS[2])[2], /^いいえにすると、毎朝のメールとダッシュボードに売上を出さず、毎晩の読み込みもしない$/);
  assert.deepEqual(TARGET_KEYS.map((k) => row(k)[1]), [ctx.YSheets.TARGET_DEFAULT, ctx.YSheets.TARGET_DEFAULT]);
  assert.match(row(TARGET_KEYS[0])[2], /^1行に「4月=6000000」の形。/);
  assert.match(row(TARGET_KEYS[1])[2], /^1行に「4月=60」の形。/);
  const st = plain(ctx.YSheets.readSettings());
  assert.deepEqual([st.salesFiles, st.salesTable, st.salesShow], [1, ctx.YSales.TABLE_DEFAULT, true]);
  assert.deepEqual(st.targets.bad, []);
  assert.deepEqual(plain(ctx.YSheets.headerProblems()), []);
  // 部屋: 前の初めの値のままの5行に名前が入る。手で変えた暁と、蘭・桐・ひなたは変えない
  assert.deepEqual(R.data.slice(1, 7).map((r) => r[2]), ['暁棟、Akatsuki、暁の間', '朝霧棟、Asagiri、スタンダード ヴィラ', '若草棟、Wakakusa、スーペリア ヴィラ',
    '雫棟、Shizuku、ヴィラ', '潮Ⅰ、Shio I、1ベッドルーム ハウス', '潮Ⅱ、Shio II、1ベッドルーム ハウス']);
  assert.deepEqual(R.data[1], akatsuki);
  assert.deepEqual(R.data.slice(7, 10).map((r) => r[2]), plain(ctx.YSheets.ROOM_DEFAULTS).slice(6).map((r) => r[2]));
  assert.deepEqual(notes, [
    '部屋シートの別名に Booking.com の名前を足しました（朝霧「スタンダード ヴィラ」・若草「スーペリア ヴィラ」・雫「ヴィラ」・しおⅠ「1ベッドルーム ハウス」・しおⅡ「1ベッドルーム ハウス」）',
    '部屋「暁」の別名は手で変えてあるので、Booking.com の名前「デラックス ヴィラ」を足していません。足すときは別名の終わりに「、デラックス ヴィラ」と書き足してください'
  ]);
  // 足した名前で棟が決まる（しおは組）。初期設定の終わりの「注意（部屋の別名）」も出ない
  const index = ctx.YRooms.buildIndex(ctx.YSheets.readRooms());
  assert.equal(ctx.YRooms.match('ヴィラ', '', index).id, 'R4');
  assert.equal(ctx.YRooms.match('スーペリア ヴィラ', '', index).id, 'R3');
  assert.deepEqual(plain(ctx.YRooms.match('1ベッドルーム ハウス', '', index).ids), ['R5', 'R6']);
  assert.equal(ctx.YRooms.match('デラックス ヴィラ', '', index).id, null, '足していない暁には当てない');
  assert.deepEqual(plain(ctx.YRooms.aliasConflicts(index)), []);
});

test('版8: しおⅠ・Ⅱが 11/21 の最初の版の仮の別名のままなら、今の初めの値にする（数字で終わる仮の別名を外し、1ベッドルーム ハウスが入る）', () => {
  const { ctx, R } = v7();
  R.data[5][2] = 'しお1、潮Ⅰ、潮1、Shio I、Shio 1';
  R.data[6][2] = 'しお2、潮Ⅱ、潮2、Shio II、Shio 2';
  const notes = plain(ctx.YSheets.upgrade(''));
  assert.deepEqual(R.data.slice(5, 7).map((r) => r[2]), ['潮Ⅰ、Shio I、1ベッドルーム ハウス', '潮Ⅱ、Shio II、1ベッドルーム ハウス']);
  assert.deepEqual(notes, [
    '部屋シートの「しおⅠ」の別名から数字で終わる仮の別名を外し、Booking.com の名前「1ベッドルーム ハウス」を足しました',
    '部屋シートの「しおⅡ」の別名から数字で終わる仮の別名を外し、Booking.com の名前「1ベッドルーム ハウス」を足しました',
    '部屋シートの別名に Booking.com の名前を足しました（暁「デラックス ヴィラ」・朝霧「スタンダード ヴィラ」・若草「スーペリア ヴィラ」・雫「ヴィラ」）'
  ]);
});

test('版8: 2回上げても同じ。同じ名前を2回足さず、足した知らせも2回出さない。名前を手で先に足した行もさわらない', () => {
  const { svc, ctx, S, R } = v7();
  R.data[1][2] = '暁棟、Akatsuki、暁の間';
  R.data[2][2] = '朝霧棟、Asagiri、スタンダードヴィラ';  // 先に手で足した（空白なし）。重ねて足さず、知らせもしない
  const first = plain(ctx.YSheets.upgrade(''));
  assert.ok(!first.some((n) => /朝霧/.test(n)), first.join('\n'));
  assert.equal(R.data[2][2], '朝霧棟、Asagiri、スタンダードヴィラ');
  const snap = JSON.stringify([S.data, R.data]);
  // 2回目は何もしない。初期設定をやり直しても行を足さない
  assert.deepEqual(plain(ctx.YSheets.upgrade('')), []);
  assert.deepEqual(plain(ctx.YSheets.ensureAll('owner@example.com')), []);
  assert.equal(JSON.stringify([S.data, R.data]), snap);
  // 版の印が7のまま次の回になっても（途中で止まった回のやり直しと同じ）、名前も設定の行も2回足さない。足した知らせも出ない
  svc.script.SHEETS_VERSION = '7';
  ctx.YSheets.resetCache();
  const again = plain(ctx.YSheets.upgrade(''));
  assert.equal(JSON.stringify([S.data, R.data]), snap);
  assert.deepEqual(again.filter((n) => /足しました|外し/.test(n)), []);
  // 手で変えた暁は、まだ名前がないので、やり直した回にだけもう一度知らせる（前の回の知らせは、途中で止まると届かないため）
  assert.deepEqual(again, first.filter((n) => /^部屋「暁」/.test(n)));
  assert.equal(svc.script.SHEETS_VERSION, '9');
});

test('版8: 初期設定のやり直しで版8に上げても同じ形になり、知らせを返す', () => {
  const { svc, ctx, S, R } = v7();
  R.data[1][2] = '暁棟、Akatsuki、暁の間';
  const notes = plain(ctx.YSheets.ensureAll('owner@example.com'));
  assert.equal(svc.script.SHEETS_VERSION, '9');
  assert.deepEqual(S.data.slice(1).map((r) => r[0]).slice(-6), ['試作モード'].concat(SALES_KEYS, TARGET_KEYS));
  assert.equal(R.data[4][2], '雫棟、Shizuku、ヴィラ');
  assert.equal(notes.length, 2, notes.join('\n'));
  assert.match(notes[1], /^部屋「暁」の別名は手で変えてあるので/);
});

/** 同じシートとプロパティのまま、版の数だけ変えた1ファイルを読む（この先の版を入れたときの形） */
function loadAsVersion(version, globals) {
  const from = "var SHEETS_VERSION = '9';";
  const code = buildBundle({});
  assert.ok(code.indexOf(from) > 0, '版の行が見つからない');
  const ctx = vm.createContext(Object.assign({ console: console }, globals));
  vm.runInContext(code.replace(from, "var SHEETS_VERSION = '" + version + "';"), ctx, { filename: 'yoyaku.js' });
  return ctx;
}

test('版8: この先の版上げでは別名を見ない（組み合わせが違って人が外した Booking.com の名前を、足し直さない・知らせない）', () => {
  const { svc, ctx, R } = v7();
  ctx.YSheets.upgrade('');
  // 「1ベッドルーム ハウス」がしおではなかったので、しおⅠ・Ⅱの行から外した（12/8 までの初めの値と同じ形に戻る）。雫は別名を書き換えた
  R.data[5][2] = '潮Ⅰ、Shio I';
  R.data[6][2] = '潮Ⅱ、Shio II';
  R.data[4][2] = '雫棟、Shizuku、しずく';
  const next = loadAsVersion('10', svc.globals);
  const notes = plain(next.YSheets.upgrade(''));
  assert.equal(svc.script.SHEETS_VERSION, '10');
  assert.deepEqual(R.data.slice(4, 7).map((r) => r[2]), ['雫棟、Shizuku、しずく', '潮Ⅰ、Shio I', '潮Ⅱ、Shio II']);
  assert.deepEqual(notes.filter((n) => /部屋/.test(n)), []);
});
