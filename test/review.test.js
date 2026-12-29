/**
 * 「要確認」シートの直しのテスト（12/3 の3つ）。ネットにはつながない。
 * 1. 部屋は番号（R5）ではなく名前で出し、人も名前で打てる（しおⅠ・しお1・R5）
 * 2. 列の幅は仕組みが決める（人が変えた幅はさわらない）
 * 3. 「済み」の✓をやめ、「アプリ反映状況」にアプリが書く（🟡🔴🟢⚪）。人が書き換えたら戻す。
 *    人が片づける入口は「登録せずに片づける」
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadGas, plain } = require('./load_gas.js');
const { simulate, jst } = require('./sim.js');

const lib = loadGas();
const ROOMS = plain(lib.YSheets.ROOM_DEFAULTS).map((r) => ({ id: r[0], name: r[1], aliases: r[2], capacity: r[3], color: r[4], order: r[5] }));
const INDEX = lib.YRooms.buildIndex(ROOMS);
const ids = (s) => lib.YRooms.readRoomCell(s, INDEX).ids;

test('「部屋」の欄: 名前・別名・番号・「しお1」のどれで打っても部屋になる。読めない言葉や「しお」だけは決めない', () => {
  const table = {
    '暁': 'R1', '暁棟': 'R1', 'Akatsuki': 'R1', ' 朝霧 ': 'R2', '若草': 'R3', 'ひなた': 'R9', 'ひなた棟': 'R9',
    'R5': 'R5', 'r5': 'R5', 'Ｒ５': 'R5', 'しおⅠ': 'R5', 'しおⅡ': 'R6', 'しおI': 'R5', 'しおII': 'R6', 'しおＩＩ': 'R6',
    'しお1': 'R5', 'しお２': 'R6', 'しお 1': 'R5', 'しお　２': 'R6', 'しお①': 'R5', 'しお②': 'R6', 'しお一': 'R5', 'しお二': 'R6',
    '潮1': 'R5', '潮Ⅱ': 'R6', 'Shio 1': 'R5', 'shio2': 'R6', 'SHIO II': 'R6', '「しおⅡ」': 'R6',
    // 2部屋以上。区切りはいろいろ。「と」や空白は、全部読めるときだけ区切りとみなす
    'しおⅠ・しおⅡ': 'R5・R6', 'しおⅠ、しおⅡ': 'R5・R6', 'しお1,しお2': 'R5・R6', '暁/雫': 'R1・R4', '暁＋雫': 'R1・R4', 'しおⅠとしおⅡ': 'R5・R6',
    'しお1 しお2': 'R5・R6', '暁 雫': 'R1・R4', '暁\nしおⅠ': 'R1・R5', 'R5・しおⅡ': 'R5・R6',
    // アプリの当て推量の印と、まだ決まっていない部屋
    'しおⅠ?': 'R5?', 'しおⅠ？': 'R5?', '?・?': '?・?', 'しおⅠ?・?': 'R5?・?', 'しお1？、？': 'R5?・?', '?': '?',
    // 決めない
    'しお': '?', '潮': '?', 'しお3': '?', 'しお2名': '?', 'さくら': '?', '暁・さくら': 'R1・?', '一棟貸し': '?', 'R99': '?', 'Ⅰ': '?', '': '', ' ': ''
  };
  Object.keys(table).forEach((k) => assert.equal(ids(k), table[k], JSON.stringify(k)));
  // シートに書く形（名前）にして、もう一度読んでも同じ
  ['R5?・?', '?・?', 'R1', 'R5・R6', 'R7?', ''].forEach((x) => assert.equal(ids(lib.YRooms.roomCellOf(x, INDEX)), x));
  assert.equal(lib.YRooms.roomCellOf('R5?・?', INDEX), 'しおⅠ?・?');
  assert.equal(lib.YRooms.roomCellOf('R99', INDEX), 'R99');
});

test('「部屋」の欄の困りごとは、やさしい言葉で言う（番号 R1 では言わない）', () => {
  const rv = { kind: '新規', checkin: '2027-02-17', checkout: '2027-02-18', guest: '試験', numbers: 'X-1' };
  const go = (roomCell, more) => plain(lib.YFlow.bookingFromReview(Object.assign({}, rv, { roomCell }, more || {}), ROOMS));
  assert.deepEqual(go('しお1・しお2').booking.rooms.map((r) => r.id), ['R5', 'R6']);
  assert.equal(go('しお1・しお2').roomIds, 'R5・R6');
  assert.deepEqual(go('').problems, ['「部屋」の欄に、部屋の名前（暁 など）を入れてください']);
  assert.deepEqual(go('しお').problems, ['「しお」だけでは、しおⅠ・しおⅡ のどれか分かりません']);
  assert.deepEqual(go('さくら').problems, ['「さくら」は、部屋シートにない名前です（使える名前: 暁・朝霧・若草・雫・しおⅠ・しおⅡ・蘭・桐・ひなた）']);
  assert.deepEqual(go('しおⅠ・しお1').problems, ['「部屋」の欄に「しおⅠ」が2回入っています']);
  assert.deepEqual(go('しおⅠ?').problems, ['「部屋」の欄に「?」が残っています。部屋の名前を入れて「?」を消してください']);
  // 取消: 部屋が空なら予約番号だけで探す。読めない名前が書いてあれば、全部の部屋を取り消さずに聞く
  assert.deepEqual(go('', { kind: '取消' }).booking.rooms, []);
  assert.equal(go('さくら', { kind: '取消' }).ok, false);
  assert.deepEqual(go('しお2', { kind: '取消' }).booking.rooms.map((r) => r.id), ['R6']);
  ['しお', 'しおり', 'しおⅠ・しお1', 'しおⅠ?', ''].forEach((c) => assert.doesNotMatch(go(c).problems.join(), /R\d/, c));
});

test('反映の様子の文と控え: 片づいたかは控えの記号で決める。控えが消えていれば丸の色から、それもなければ確認待ちにする', () => {
  const V = lib.YReview;
  assert.equal(V.shortTime('2026-12-03 07:35:12'), '12/3 7:35');
  assert.equal(V.shortTime(''), '');
  assert.deepEqual(plain(V.stateFields('open')), { state: '🟡 確認待ち', stateKeep: 'open:🟡 確認待ち' });
  assert.equal(plain(V.stateFields('done', '', '12/3 7:35')).state, '🟢 台帳に反映しました（12/3 7:35）');
  assert.equal(plain(V.stateFields('skip', '', '12/3 9:05')).state, '⚪️ 登録せずに片づけました（12/3 9:05）');
  assert.equal(plain(V.stateFields('fail', '直す所')).state, '🔴 まだ反映していません。直す所');
  assert.match(plain(V.stateFields('already', '同じ')).stateKeep, /^done:🟢 台帳に反映しています\n同じ$/);
  ['open', 'fail', 'done', 'skip', 'closed'].forEach((c) => {
    const f = plain(V.stateFields(c, 'あ', '12/3 9:05'));
    assert.deepEqual(plain(V.readKeep(f.stateKeep, '人が書いた')), { code: c, text: f.state, kept: true });
    // 控えが消えても、見えている文の丸の色から同じに読める
    assert.equal(plain(V.readKeep('', f.state)).code, c);
    assert.equal(plain(V.readKeep('', f.state)).kept, false);
  });
  ['', '済み', 'OK', 'TRUE'].forEach((s) => assert.equal(plain(V.readKeep('', s)).code, 'open', s));
  assert.deepEqual(['open', 'fail', 'done', 'skip', 'closed'].map((c) => V.isDone(c)), [false, false, true, true, true]);
  // 仮の予定を出すのは、まだ✓の付いていない、片づいていない行だけ
  assert.deepEqual([{}, { done: true }, { register: true }, { dismiss: true }].map((r) => V.waiting(r)), [true, false, false, false]);
});

// ---- 通し: ダミー23通を読ませたあとのシートで確かめる ----
const sim = simulate();
const { ctx, svc } = sim;
const sh = () => svc.ss.getSheetByName('要確認');
const head = () => sh().data[0];
const rows = () => sh().table();
const rowOf = (src) => rows().find((r) => r['元'] === src);
const lineOf = (src) => sh().data.findIndex((r, i) => i > 0 && r && r[head().indexOf('元')] === src) + 1;
const set = (src, o) => Object.keys(o).forEach((h) => {
  assert.ok(head().indexOf(h) >= 0, h);
  sh().data[lineOf(src) - 1][head().indexOf(h)] = o[h];
});
const tick = (min) => { sim.setNow(sim.getNow() + (min || 5) * 60000); ctx.runEvery5Min(); };
const provisional = () => svc.calendar.live().filter((e) => e.color === '8').map((e) => e.title);
const ledger = () => svc.ss.getSheetByName('台帳').table();
const CHG = '16_tabineko_change.txt', INQ = '21_guest_mail_ja.txt', INQ2 = '22_guest_mail_en.txt', NUM = '14_soramame_new.txt', DATE = '15_staywagon_new.txt', ROOM = '13_tabineko_new.txt';

test('シートの形: 人が押すチェックは3列だけ。「アプリ反映状況」と控えはチェックではなく文。部屋は名前', () => {
  assert.deepEqual(head().slice(11, 13), ['部屋', '書かれた部屋名']);
  assert.deepEqual(head().slice(19, 23), ['これで登録', 'この名前を別名に足す', '登録せずに片づける', 'アプリ反映状況']);
  assert.equal(head()[27], 'アプリの控え');
  assert.ok(head().indexOf('済み') < 0 && head().indexOf('結果') < 0 && head().indexOf('部屋番号') < 0);
  rows().forEach((r) => {
    ['これで登録', 'この名前を別名に足す', '登録せずに片づける'].forEach((h) => assert.equal(typeof r[h], 'boolean', h));
    assert.match(r['アプリ反映状況'], /^(🟡|🟢)/);
    assert.equal(r['アプリの控え'].replace(/^\w+:/, ''), r['アプリ反映状況']);
    assert.doesNotMatch(String(r['部屋']), /R\d/);
  });
  assert.equal(sh().formats[head().indexOf('部屋') + 1], '@');
  assert.equal(sh().formats[head().indexOf('アプリの控え') + 1], '@');
});

test('知らせのメールの終わりに、直し方・片づけ方・結果の見方を書く。「済み」と部屋の番号は出さない', () => {
  const m = svc.gmail.sent.filter((x) => /^【要確認】/.test(x.subject));
  assert.ok(m.length > 0);
  m.forEach((x) => {
    assert.match(x.body, /「要確認」シートで直して「これで登録」に✓を付けると、5分以内に台帳とカレンダーに入ります（部屋は「暁」のように名前で入れてください）。\n入れなくてよいものは「登録せずに片づける」に✓を付けてください。\n結果は「アプリ反映状況」に出ます。/);
    assert.doesNotMatch(x.body, /済み|R\d\b|部屋番号/);
  });
});

test('「登録せずに片づける」: ✓で片づき、灰色の仮の予定が消える。✓を外すと確認待ちに戻り、仮の予定も戻る。あとから「これで登録」に✓を付ければ登録する', () => {
  const before = provisional().length;
  const n = ledger().length;
  set(INQ2, { '登録せずに片づける': true });
  tick();
  assert.match(rowOf(INQ2)['アプリ反映状況'], /^⚪️ 登録せずに片づけました（11\/18 13:05）$/);
  assert.equal(rowOf(INQ2)['登録せずに片づける'], true, '✓は残す（人が押した印）');
  assert.equal(provisional().length, before - 1);
  assert.equal(ledger().length, n, '台帳には入れない');
  tick();
  assert.match(rowOf(INQ2)['アプリ反映状況'], /13:05/, '時刻は押した回のまま');
  set(INQ2, { '登録せずに片づける': false });
  tick();
  assert.equal(rowOf(INQ2)['アプリ反映状況'], '🟡 確認待ち');
  assert.equal(provisional().length, before);
  // もう一度片づけてから、✓を外さずに「これで登録」
  set(INQ2, { '登録せずに片づける': true });
  tick();
  set(INQ2, { 'これで登録': true });
  tick();
  assert.match(rowOf(INQ2)['アプリ反映状況'], /^🟢 台帳に反映しました（/);
  assert.equal(rowOf(INQ2)['登録せずに片づける'], false);
  assert.equal(ledger().length, n + 1);
  assert.equal(rowOf(INQ2)['部屋'], '桐', '読めた部屋の名前にそろえる');
});

test('両方に✓が付いていたら、どちらもせずに聞く', () => {
  const n = ledger().length;
  set(INQ, { 'これで登録': true, '登録せずに片づける': true });
  tick();
  const r = rowOf(INQ);
  assert.match(r['アプリ反映状況'], /^🔴 まだ反映していません。「これで登録」と「登録せずに片づける」の両方に✓が付いていたので/);
  assert.deepEqual([r['これで登録'], r['登録せずに片づける']], [false, false]);
  assert.equal(ledger().length, n);
  assert.match(r['アプリの控え'], /^fail:/);
});

test('「これで登録」: 部屋が読めなければ赤で直す所を書き、✓を外す。名前で直して✓を付ければ入り、欄は正しい名前にそろう', () => {
  set(ROOM, { '部屋': 'しお', 'これで登録': true });
  tick();
  assert.equal(rowOf(ROOM)['アプリ反映状況'], '🔴 まだ反映していません。「しお」だけでは、しおⅠ・しおⅡ のどれか分かりません\n直したら、もう一度「これで登録」に✓を付けてください');
  assert.equal(rowOf(ROOM)['これで登録'], false);
  set(ROOM, { '部屋': '', 'これで登録': true });
  tick();
  assert.match(rowOf(ROOM)['アプリ反映状況'], /「部屋」の欄に、部屋の名前（暁 など）を入れてください/);
  set(ROOM, { '部屋': 'しお２', 'これで登録': true });
  tick();
  assert.match(rowOf(ROOM)['アプリ反映状況'], /^🟢 台帳に反映しました（/);
  assert.equal(rowOf(ROOM)['部屋'], 'しおⅡ');
  assert.equal(rowOf(ROOM)['これで登録'], true);
  const l = ledger().find((r) => String(r['予約番号']) === 'TN-240990');
  assert.deepEqual([l['部屋番号'], l['部屋']], ['R6', 'しおⅡ']);
});

test('台帳に入った行に「登録せずに片づける」の✓が付いても、予約は消さない。✓を外して、取り消し方を書く', () => {
  const n = ledger().filter((r) => r['状態'] === '確定').length;
  set(ROOM, { '登録せずに片づける': true });
  tick();
  const r = rowOf(ROOM);
  assert.match(r['アプリ反映状況'], /^🟢 台帳に反映しました（.*）\nこの予約はもう台帳に入っています。取り消すときは、台帳の「状態」を「取消」にしてください$/);
  assert.equal(r['登録せずに片づける'], false);
  assert.equal(ledger().filter((x) => x['状態'] === '確定').length, n);
  // もう一度「これで登録」を外して付け直しても、2つ目は入らない
  set(ROOM, { 'これで登録': false });
  tick();
  set(ROOM, { 'これで登録': true });
  tick();
  assert.equal(ledger().filter((x) => x['状態'] === '確定').length, n);
  // 片づいた行の「別名に足す」は、別名を足すだけ（メールは読み直さない）
  const log = svc.ss.getSheetByName('処理ログ').table().find((x) => x['メールID'] === ROOM)['回数'];
  set(ROOM, { 'この名前を別名に足す': true, '書かれた部屋名': '月の間' });
  tick();
  assert.match(rowOf(ROOM)['アプリ反映状況'], /^🟢 台帳に反映しました（.*）\n「月の間」を、しおⅡの別名に足しました。$/);
  assert.equal(rowOf(ROOM)['この名前を別名に足す'], false);
  assert.match(ctx.YSheets.readRooms().find((x) => x.id === 'R6').aliases, /月の間/);
  assert.equal(svc.ss.getSheetByName('処理ログ').table().find((x) => x['メールID'] === ROOM)['回数'], log);
});

test('もう同じ予約が台帳にあるとき・番号のない取消・元のない取消・番号が取り消し済みのとき', () => {
  // 同じ内容がもう台帳にある → 緑（足していないと書く）。前は「登録できませんでした」で残っていた
  const l = ledger().find((r) => r['予約キー'] === 'TN-240581#R1');
  const n = ledger().length;
  set(NUM, { '種類': '新規', '予約番号': 'TN-240581', '部屋': '暁', 'チェックイン日': l['チェックイン日'], 'チェックアウト日': l['チェックアウト日'], '氏名': l['氏名'],
    '大人': l['大人'], '子ども': l['子ども'], '朝食': l['朝食'], '泊数': l['泊数'], 'チェックイン時刻': l['チェックイン時刻'], '経路': l['経路'], 'プラン': l['プラン'], '要望': l['要望'], '予約時の金額': l['予約時の金額'], 'これで登録': true });
  tick();
  assert.equal(rowOf(NUM)['アプリ反映状況'], '🟢 台帳に反映しています\n同じ予約がもう台帳に入っているので、足していません');
  assert.equal(ledger().length, n);
  // 番号のない取消: 片づいたことにせず、赤で残す（前は「済み」になって見えなくなった）
  set(DATE, { '種類': '取消', '予約番号': '', '部屋': '暁', 'これで登録': true });
  tick();
  assert.equal(rowOf(DATE)['アプリ反映状況'], '🔴 まだ反映していません。予約番号のない取消です。台帳で予約を探して「状態」を「取消」にしてから、「登録せずに片づける」に✓を付けてください');
  assert.match(rowOf(DATE)['アプリの控え'], /^fail:/);
  // 元の予約が台帳にない取消 → 灰色で片づける
  set(DATE, { '予約番号': 'NAI-1', 'これで登録': true });
  tick();
  assert.equal(rowOf(DATE)['アプリ反映状況'], '⚪️ 片づけました。取消の元の予約が台帳にないので、何も変えていません');
  // 片づいた行でも、直して「これで登録」に✓を付ければ動く（取り消し済みの番号なら、もう取り消してあると書く）
  set(DATE, { '予約番号': 'SM-55021', '部屋': '', 'これで登録': true });
  tick();
  assert.equal(rowOf(DATE)['アプリ反映状況'], '🟢 台帳に反映しています\nもう取り消してある予約なので、何も変えていません');
  // 取り消し済みの番号を新規で入れようとした → 赤。台帳を手で直したときの片づけ方も書く
  set(INQ, { '種類': '新規', '予約番号': 'SM-55021', '部屋': '朝霧', 'チェックイン日': '2027-03-01', 'チェックアウト日': '2027-03-02', 'これで登録': true });
  tick();
  assert.equal(rowOf(INQ)['アプリ反映状況'], '🔴 まだ反映していません。同じ予約番号の予約が取り消し済みになっている。台帳を手で直したときは、「登録せずに片づける」に✓を付けてください');
});

// ---- 人が書き換えたとき ----
const edit = (o) => {
  const s = o.sheet || sh();
  const range = s.getRange(o.row, o.col, o.rows || 1, o.cols || 1);
  const before = range.getValue();
  if (o.value !== undefined) range.setValues(range.getValues().map((r) => r.map(() => o.value)));
  const n = (svc.ss.toasts || []).length;
  ctx.onEdit({ range, value: o.rows || o.cols ? undefined : String(o.value === true ? 'TRUE' : o.value), oldValue: o.rows || o.cols ? undefined : before });
  return (svc.ss.toasts || []).slice(n).map((t) => t.msg).join('|');
};
const COL = (h) => head().indexOf(h) + 1;

test('「アプリ反映状況」を人が書き換えると、その場で元に戻り、一言出る。控えの欄も同じ。広く貼り付けても戻る', () => {
  const line = lineOf(ROOM);
  const was = rowOf(ROOM)['アプリ反映状況'];
  assert.equal(edit({ row: line, col: COL('アプリ反映状況'), value: '済み' }), '「アプリ反映状況」はアプリが書く欄なので、元に戻しました');
  assert.equal(rowOf(ROOM)['アプリ反映状況'], was);
  assert.equal(edit({ row: line, col: COL('アプリ反映状況'), value: '' }), '「アプリ反映状況」はアプリが書く欄なので、元に戻しました');
  assert.equal(rowOf(ROOM)['アプリ反映状況'], was);
  // 3行まとめて
  const all = rows().map((r) => r['アプリ反映状況']);
  assert.match(edit({ row: 2, col: COL('アプリ反映状況'), rows: 3, value: '🟢 台帳に反映しました' }), /元に戻しました/);
  assert.deepEqual(rows().map((r) => r['アプリ反映状況']), all);
  // 控え
  const keep = rowOf(ROOM)['アプリの控え'];
  assert.equal(edit({ row: line, col: COL('アプリの控え'), value: 'x' }), '「アプリの控え」はアプリが書く欄なので、元に戻しました');
  assert.equal(rowOf(ROOM)['アプリの控え'], keep);
  // ✓を付けたときは、いつ・どこに出るかを言う。外したときと、ほかの欄は何も言わない
  assert.equal(edit({ row: line, col: COL('登録せずに片づける'), value: true }), '5分以内に反映します。結果は「アプリ反映状況」に出ます');
  assert.equal(edit({ row: line, col: COL('登録せずに片づける'), value: false }), '');
  assert.equal(edit({ row: line, col: COL('要望'), value: 'メモ' }), '');
  // 1行目（見出し）は、ここでは直さない（見出しの見張りの仕事）
  assert.equal(edit({ row: 1, col: COL('アプリ反映状況'), value: 'アプリ反映状況' }), '');
});

test('その場で戻せなかったときも、次の回で戻る。書き換えても、片づいた予約が入り直したり消えたりしない', () => {
  const was = rowOf(ROOM)['アプリ反映状況'];
  const n = ledger().length, p = provisional().length;
  set(ROOM, { 'アプリ反映状況': '🟡 確認待ち' });
  tick();
  assert.equal(rowOf(ROOM)['アプリ反映状況'], was);
  assert.deepEqual([ledger().length, provisional().length], [n, p]);
  // 控えだけ消えた → 見えている文の丸の色から書き直す
  set(ROOM, { 'アプリの控え': '' });
  tick();
  assert.equal(rowOf(ROOM)['アプリの控え'], 'done:' + was);
  assert.deepEqual([ledger().length, provisional().length], [n, p]);
  // 両方消えた → 確認待ちに戻る（見えなくするより、もう一度聞く）。「これで登録」の✓が残っていれば、同じ予約がもうあるので足さない
  set(ROOM, { 'アプリ反映状況': '', 'アプリの控え': '' });
  tick();
  assert.equal(rowOf(ROOM)['アプリ反映状況'], '🟢 台帳に反映しています\n同じ予約がもう台帳に入っているので、足していません');
  assert.equal(ledger().length, n);
});

test('「要確認」の下に人が書いた行（キーがない）は読まない。日付があっても、仮の予定を作り続けない', () => {
  const i = sh().getLastRow();
  sh().data[i] = head().map(() => '');
  sh().data[i][COL('氏名') - 1] = 'メモの人';
  sh().data[i][COL('チェックイン日') - 1] = '2027-05-01';
  sh().data[i][COL('チェックアウト日') - 1] = '2027-05-02';
  tick(); tick(); tick();
  assert.equal(svc.calendar.events.filter((e) => /メモの人/.test(e.title)).length, 0);
  assert.equal(sh().data[i][COL('アプリ反映状況') - 1], '');
  sh().data.length = i;
});

// ---- 台帳の部屋 ----
test('台帳の部屋: 「部屋」の名前を直せば番号も変わる（前は黙って元に戻った）。「部屋番号」に名前を打ってもよい。読めない名前は一言で知らせる', () => {
  const L = svc.ss.getSheetByName('台帳');
  const h = L.data[0];
  const at = (k) => L.data.findIndex((r) => r && r[0] === k) + 1;
  const get = (k) => ledger().find((r) => r['予約キー'] === k);
  const key = 'KM-10044#R8';
  const ci = (x) => h.indexOf(x) + 1;
  assert.equal(get(key)['部屋'], '桐');
  assert.equal(edit({ sheet: L, row: at(key), col: ci('部屋'), value: 'しお2' }), '部屋を「しおⅡ」にしました。5分以内に、カレンダーと稼働表に反映します');
  assert.deepEqual([get(key)['部屋番号'], get(key)['部屋']], ['R6', 'しおⅡ']);
  tick();
  assert.deepEqual([get(key)['部屋番号'], get(key)['部屋']], ['R6', 'しおⅡ'], '次の回でも戻らない');
  assert.ok(svc.calendar.live().some((e) => e.tags.yoyakuKey === key && /^しおⅡ /.test(e.title)));
  assert.equal(edit({ sheet: L, row: at(key), col: ci('部屋番号'), value: '桐' }), '部屋を「桐」にしました。5分以内に、カレンダーと稼働表に反映します');
  assert.deepEqual([get(key)['部屋番号'], get(key)['部屋']], ['R8', '桐']);
  // その場で直せなかったとき（番号の列に名前が残っている）も、次の回で番号にする
  L.data[at(key) - 1][ci('部屋番号') - 1] = 'しおⅡ';
  tick();
  assert.deepEqual([get(key)['部屋番号'], get(key)['部屋']], ['R6', 'しおⅡ']);
  L.data[at(key) - 1][ci('部屋番号') - 1] = '';
  L.data[at(key) - 1][ci('部屋') - 1] = '桐';
  tick();
  assert.deepEqual([get(key)['部屋番号'], get(key)['部屋']], ['R8', '桐'], '番号が空で名前があれば、その名前の部屋');
  // 読めない名前
  assert.match(edit({ sheet: L, row: at(key), col: ci('部屋'), value: 'さくら' }), /^「さくら」は部屋シートにない名前なので、5分以内に元の名前に戻ります。使える名前: 暁・朝霧/);
  tick();
  assert.equal(get(key)['部屋'], '桐');
  assert.match(edit({ sheet: L, row: at(key), col: ci('部屋番号'), value: 'さくら' }), /^部屋番号「さくら」は部屋シートにありません/);
  L.data[at(key) - 1][ci('部屋番号') - 1] = 'R8';
  tick();
  // ほかの列はいつもの一言
  assert.match(edit({ sheet: L, row: at(key), col: ci('メモ'), value: 'メモ' }), /5分以内に、カレンダーと稼働表に反映します。行は消さずに/);
  // 履歴には番号ではなく名前で残す
  const set0 = plain(ctx.YLedger.apply([{ key: 'Z#R1', numbers: 'Z', status: '確定', roomId: 'R1', roomName: '暁', checkin: '2027-06-01', checkout: '2027-06-02', guest: 'あ' }],
    { kind: 'change', numbers: ['Z'], rooms: [{ id: 'R6', text: 'しおⅡ' }], flags: [], checkin: '2027-06-01', checkout: '2027-06-02' },
    { now: '', roomName: (id) => ({ R1: '暁', R6: 'しおⅡ' }[id]), allowRoomMove: true }));
  assert.match(set0.history[0].detail, /部屋 暁→しおⅡ/);
});

// ---- 列の幅 ----
test('列の幅: 初めの幅のままの列だけ決めた幅にし、長い欄は折り返す。人が変えた幅はさわらない。まだの行を黄色にする条件は1つだけ', () => {
  const w = (name) => svc.ss.getSheetByName(name);
  const c = (name, h) => w(name).data[0].indexOf(h) + 1;
  const width = (name, h) => w(name).getColumnWidth(c(name, h));
  assert.equal(width('要確認', '理由'), 340);
  assert.equal(width('要確認', 'アプリ反映状況'), 265);
  assert.equal(width('要確認', '泊数'), 42);
  assert.equal(w('要確認').wraps[c('要確認', '理由')], 'WRAP');
  assert.equal(w('要確認').wraps[c('要確認', 'アプリ反映状況')], 'WRAP');
  ['件名', '経路', '予約番号', '氏名', '部屋', '書かれた部屋名', 'プラン', '要望'].forEach((h) => assert.equal(w('要確認').wraps[c('要確認', h)], 'WRAP', '長い字が切れない: ' + h));
  assert.equal(w('要確認').wraps[c('要確認', 'アプリの控え')], 'CLIP');
  assert.equal(w('要確認').wraps['見出し' + c('要確認', '登録せずに片づける')], 'WRAP');
  assert.equal(width('台帳', '氏名'), 120);
  assert.equal(width('設定', '説明'), 520);
  assert.equal(width('処理ログ', '理由'), 420);
  // 人が変えた幅は、初期設定のやり直しでも、版が上がっても変えない
  w('要確認').setColumnWidth(c('要確認', '理由'), 500);
  w('台帳').setColumnWidth(c('台帳', '氏名'), 180);
  w('台帳').setColumnWidth(c('台帳', '経路'), 100);  // 初めの幅と同じ幅にしたものは、仕組みの幅に戻る
  ctx.YSheets.resetCache();  // 本物では回ごとに別の実行（この回にそろえたシートの控えは残らない）
  ctx.YSheets.ensureAll('owner@example.com');
  ctx.YSheets.resetCache();
  delete svc.script.SHEETS_VERSION;
  ctx.YSheets.upgrade('');
  assert.notEqual(width('台帳', '経路'), 100, '幅をそろえる処理がこの回でも走っている');
  assert.equal(width('要確認', '理由'), 500);
  assert.equal(width('台帳', '氏名'), 180);
  const rules = w('要確認').getConditionalFormatRules();
  assert.equal(rules.length, 1);
  assert.equal(rules[0].formula, '=REGEXMATCH($AB2,"^(open|fail):")');
  assert.equal(rules[0].background, '#fff8e1');
  assert.equal(rules[0].ranges[0].getA1Notation(), 'A2:W1000');
  // 見出しの数と幅の数が合っている（列を足したときの入れ忘れを見つける）
  const again = simulate();
  ['要確認', '台帳', '設定', '部屋', '処理ログ', '履歴'].forEach((n) => {
    const s = again.svc.ss.getSheetByName(n);
    const cols = s.data[0].length;
    for (let i = 1; i <= cols; i++) assert.ok(s.widths[i], n + ' の ' + s.data[0][i - 1]);
    assert.equal(s.widths[cols + 1], undefined, n);
  });
});

test('「今すぐ読み込む」と「過去のメールで試す」の画面に「済み」と出さない', () => {
  assert.equal(lib.YReview.resultJa('済み'), '台帳に反映');
  assert.equal(lib.YReview.resultJa('済み', true), '自動で読めた');
  assert.equal(lib.YReview.resultJa('要確認'), '要確認');
  const again = simulate();
  again.setNow(jst('2027-02-02 09:30'));
  const r = again.ctx.YMain.run({ force: true });
  assert.doesNotMatch(r.summary, /済み/);
});
