/**
 * 宿研の予約者一覧（CSV）から月ごとの予約サイトの売上を出す部分（src/core_sales.js）のテスト（12/9）。
 * 
 * 中身はすべて架空（お名前・住所・電話・予約番号・金額）。本物の予約者一覧・宿泊台帳からは写していない。
 * シフト JIS のバイトは python3 の cp932 で作って16進で書いた。文字にするのは node の側（vm の中では TextDecoder を使わない）。
 * Booking.com の5つの名前を通すテストは、core_rooms.js が変わったあとのつなぎの段で足した（12/9。初めの値の部屋シートで、match を差し替えない）。
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadGas, plain } = require('./load_gas.js');

const ctx = loadGas({});
const S = ctx.YSales;
const ROOMS = ctx.YSheets.ROOM_DEFAULTS.map((r) => ({ id: r[0], name: r[1], aliases: r[2], capacity: r[3] }));
const READER = S.readerOf(ROOMS);

// 宿研の予約者一覧の見出し（20列。形だけ写した。test/match.test.js と同じ）
const H = ['予約番号', '宿泊者氏名', '宿泊者住所', '宿泊者電話番号', '状態', 'チェックイン日', 'サイト', '泊数', '合計人数', '大人人数', '小人人数', '客室',
  '支払方法', '宿泊支払額', 'ポイント / クーポン総利用額', '合計支払金額', 'プラン', '部屋タイプ', '予約日', '更新日'];
function row(o) {
  const d = Object.assign({ no: '', name: '試験 花子', addr: '架空県架空市1-2-3', tel: '000-1111-2222', st: '予約', ci: '2026/11/05', site: '楽天トラベル', n: '1泊',
    rooms: '1室', amt: '30,000', rt: '【暁】一棟貸し', booked: '2026/10/01 10:00', upd: '' }, o);
  return [d.no, d.name, d.addr, d.tel, d.st, d.ci, d.site, d.n, '2名', '2名', '', d.rooms, '現地払い', d.amt, '', d.amt, '架空のプラン', d.rt, d.booked, d.upd];
}
function cell(v) { v = String(v); return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
function csv(rows, head) { return [head || H].concat(rows).map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n'; }
/** 1本の一覧を読む。meta で id・入った時刻・更新時刻を変える */
function file(name, rows, meta, head) {
  const m = Object.assign({ id: name, name, created: '2026-12-03 09:00', updated: '2026-12-03 09:00' }, meta || {});
  return S.readFile(typeof rows === 'string' ? rows : csv(rows, head), m, READER);
}
const month = (files, y, m, opts) => plain(S.monthOf(files, y, m, Object.assign({ reader: READER }, opts || {})));
const tou = (mo, name) => mo.byTou.find((t) => t.name === name);

// python3 の cp932 で作ったシフト JIS の一覧（CRLF。中身は架空）:
// 予約番号,宿泊者氏名,状態,チェックイン日,サイト,泊数,客室,宿泊支払額,部屋タイプ,予約日
// SJ-10001,試験 花子,予約,2026/11/05,楽天トラベル,1泊,1室,"31,000",【暁】一棟貸し,2026/10/01 10:00
// SJ-10002,試験 次郎,キャンセル,2026/11/06,じゃらん,2泊,1室,"42,000",【若草】一棟貸し,2026/10/02 11:00
const SJIS_HEX = '975c96f194d48d862c8f6894918ed28e8196bc2c8ff391d42c836083468362834e8343839393fa2c8354834383672c949190942c8b718eba2c8f6894' +
  '918e7895a58a7a2c959489ae835e834383762c975c96f193fa0d0a534a2d31303030312c8e8e8cb12089d48e712c975c96f12c323032362f31312f30' +
  '352c8a799356836783898378838b2c3194912c318eba2c2233312c303030222c81798bc5817a88ea938f91dd82b52c323032362f31302f3031203130' +
  '3a30300d0a534a2d31303030322c8e8e8cb1208e9f98592c834c83838393835a838b2c323032362f31312f30362c82b682e182e782f12c3294912c31' +
  '8eba2c2234322c303030222c81798ee19190817a88ea938f91dd82b52c323032362f31302f30322031313a30300d0a';

// ---- 読み方 ----

test('金額の読み方: カンマ・円・¥・全角の数字・空白・税込を外して整数にする。空と読めない言葉は null（isBlank で見分ける）', () => {
  for (const [v, want] of [['12,000', 12000], ['12,000円', 12000], ['¥12,000', 12000], ['￥１２，０００', 12000], ['１２０００', 12000], [' 12000 ', 12000],
    ['12,000円（税込）', 12000], ['\\12,000', 12000], ['="30000"', 30000], [12000, 12000], ['0', 0], ['12000.0', 12000]]) {
    assert.equal(S.yen(v), want, JSON.stringify(v));
  }
  for (const v of ['', '　', null, undefined]) {
    assert.equal(S.yen(v), null);
    assert.equal(S.isBlank(v), true);
  }
  for (const v of ['未定', '1,2000', '1万2千円', '12,000円×2', NaN]) {
    assert.equal(S.yen(v), null, JSON.stringify(v));
    assert.equal(S.isBlank(v), false);
  }
});

test('文字コード: UTF-8 の目印あり・なし・シフト JIS（Apps Script の -128〜127 のバイトでも）。シフト JIS の一覧も同じに読める', () => {
  const sjis = Buffer.from(SJIS_HEX, 'hex');
  const signed = (b) => Array.from(new Int8Array(b.buffer, b.byteOffset, b.length));
  assert.equal(S.encodingOf(Array.from(sjis)), 'Shift_JIS');
  assert.equal(S.encodingOf(signed(sjis)), 'Shift_JIS');
  // 文字にするのは Apps Script の側（Utilities.newBlob(bytes).getDataAsString('windows-31j')）。ここでは node の側で同じことをする
  const text = new TextDecoder('shift_jis').decode(sjis);
  assert.match(text, /^予約番号,宿泊者氏名/);
  const u8 = Buffer.from(text, 'utf8');
  assert.equal(S.encodingOf(Array.from(u8)), 'UTF-8');
  assert.equal(S.encodingOf(signed(u8)), 'UTF-8');
  assert.equal(S.encodingOf([0xef, 0xbb, 0xbf].concat(Array.from(u8))), 'UTF-8');
  assert.equal(S.encodingOf(Array.from(Buffer.from('abc,123\r\n'))), 'UTF-8', '英数字だけなら UTF-8');
  assert.equal(S.encodingOf(Array.from(Buffer.from('あ')).slice(0, 2)), 'Shift_JIS', '終わりで切れた UTF-8 は UTF-8 とみなさない');
  // シフト JIS から文字にした一覧と、BOM の残った UTF-8 の一覧が同じに読める
  const want = [['2026-11-05', 'active', 31000, '暁', 1], ['2026-11-06', 'cancel', 42000, '若草', 2]];
  for (const t of [text, '\ufeff' + text]) {
    const f = plain(S.readFile(t, { id: 's', name: '予約者一覧_20261201.csv' }, READER));
    assert.equal(f.ok, true, f.why);
    assert.deepEqual(f.rows.map((r) => [r.checkin, r.status, r.amount, r.tou, r.nights]), want);
  }
});

test('CSV: 引用符・「""」・引用符の中の改行・CRLF と LF と CR・先頭の BOM', () => {
  assert.deepEqual(plain(S.parseCsv('a,"b,c","d""e"\r\n"x\ny",,z\rlast')), [['a', 'b,c', 'd"e'], ['x\ny', '', 'z'], ['last']]);
  assert.deepEqual(plain(S.parseCsv('\ufeffh1,h2\n1,2\n')), [['h1', 'h2'], ['1', '2']]);
  assert.deepEqual(plain(S.parseCsv('')), []);
  // 引用符の中の改行があっても、行の番号は Excel で見たときの行（1件＝1行）
  const f = plain(file('予約者一覧_20261201.csv', [row({ no: 'RK-1', name: '試験\n花子' }), row({ no: 'RK-2', amt: '' })]));
  assert.deepEqual(f.problems.map((p) => [p.line, p.why]), [[3, '宿泊支払額が読めません']]);
});

test('見出し: 並びが違っても読む・上に題の行があってもよい・泊数の列がなければチェックアウト日・名前が全部同じ見出しだけ当てる（半角カナと空白はそろえる）', () => {
  const head = ['ｻｲﾄ', ' 宿泊支払額 ', '部屋タイプ', '状態', 'チェックイン日', 'チェックアウト日', '予約番号', '予約日'];
  const body = [['一休', '25,000', '【朝霧】一棟貸し', '予約', '2026/11/20', '2026/11/23', 'IK-1', '2026/10/1 9:05:30']];
  const text = [['予約者一覧（架空の宿）'], [''], head].concat(body).map((r) => r.map(cell).join(',')).join('\r\n');
  const f = plain(S.readFile(text, { id: 'h', name: '予約者一覧_20261201.csv' }, READER));
  assert.equal(f.ok, true, f.why);
  assert.equal(f.headerLine, 3);
  assert.deepEqual(f.rows.map((r) => [r.site, r.amount, r.tou, r.checkin, r.nights, r.booked, r.bookedHasTime]),
    [['一休', 25000, '朝霧', '2026-11-20', 3, '2026-10-01 09:05', true]]);
  // 泊数は最初の数だけ（「1泊2日」を12泊にしない）。客室は「2室」の数
  const g = plain(file('予約者一覧_20261201.csv', [row({ no: 'JL-1', n: '1泊2日', rooms: '2室', rt: '【しお】<1日2棟>' })]));
  assert.deepEqual(g.rows.map((r) => [r.nights, r.rooms, r.tou, r.touWhy]), [[1, 2, 'しお', 'しお2室']]);
  const cols = plain(S.columnsOf(S.parseCsv(csv([]))));
  assert.equal(cols.ok, true);
  assert.deepEqual(cols.personal, [1, 2, 3], 'お名前・住所・電話の列はどの項目にも当てない');
  assert.deepEqual(Object.values(cols.col).filter((i) => cols.personal.includes(i)), []);
  assert.equal(cols.col.amount, 13, '「合計支払金額」でなく「宿泊支払額」');
});

test('見出し: 宿泊支払額がない・名前が全部同じでない見出し・見出しが6行目より下・中身がない一覧は読まずに理由を返す', () => {
  const swap = (from, to) => H.map((h) => (h === from ? to : h));
  const why = (head, name) => plain(file(name || 'x.csv', [row({ no: 'RK-1' })], {}, head)).why;
  assert.equal(why(swap('宿泊支払額', '宿泊支払額（税込）')), '見出しに 宿泊支払額 がありません');
  assert.equal(why(swap('宿泊支払額', '支払額')), '見出しに 宿泊支払額 がありません');
  assert.equal(why(swap('泊数', '泊')), '見出しに 泊数かチェックアウト日 がありません', '部分一致の「泊」で探さない（「宿泊者氏名」に当たる）');
  assert.equal(why(swap('サイト', '予約サイト（メール）')), '見出しに サイト がありません', 'メールの言葉を含む列には当てない');
  assert.equal(why(H.filter((h) => h !== '状態' && h !== '部屋タイプ')), '見出しに 部屋タイプ・状態 がありません');
  // 要る6列が1つも見つからない一覧は、見出しが足りないでなく「見出しが見つかりません」（6行目より下の見出し・文字コードの読み違い。12/9 見直し）
  const deep = [['題'], ['1'], ['2'], ['3'], ['4'], H, row({ no: 'RK-1' })].map((r) => r.map(cell).join(',')).join('\n');
  assert.equal(plain(S.readFile(deep, { name: 'x.csv' }, READER)).why, '見出しが見つかりません（文字コードか形の違う一覧かもしれません）');
  assert.equal(plain(S.readFile('\r\n,,\r\n', { name: 'x.csv' }, READER)).why, '中身がありません');
  // 見出しだけの一覧は読める（その月の予約がなかった契約の一覧）
  const empty = plain(file('予約者一覧_20261202.csv', []));
  assert.deepEqual([empty.ok, empty.empty, empty.rows.length], [true, true, 0]);
});

test('お名前が残らない: 1列ずれた行は「何行目・なぜ」だけ。お名前・住所・電話・予約番号・1件の金額は、返す物と知らせのどこにも出ない', () => {
  const shifted = row({ no: 'RK-20004', name: '試験', st: '予約', amt: '11,223' });
  shifted.splice(2, 0, '四郎');   // お名前の「,」で1列ずれた（列の数が21になる）
  const sameWidth = shifted.slice(0, 20);  // 1列ずれて、列の数がたまたま同じ（状態の列に電話番号が入る）
  const f = file('予約者一覧_20261201.csv', [
    row({ no: 'RK-20001', amt: '31,111' }),
    row({ no: 'RK-20002', name: '試験 次郎', amt: '42,222' }),
    shifted, sameWidth,
    row({ no: 'RK-20005', st: '仮予約 info@example.jp 000-1111-2222', amt: '13,579' }),
    row({ no: 'RK-20006', rt: '【架空】0001112222333号室', amt: '24,680' })
  ]);
  assert.deepEqual(plain(f.problems).map((p) => S.problemText(p)), ['予約者一覧_20261201.csv の4行目: 列の数が違います', '予約者一覧_20261201.csv の5行目: チェックイン日が読めません']);
  const mo = month([f], 2026, 11);
  assert.deepEqual([mo.bookings, mo.sales, mo.unknownStatus, mo.badRows], [3, 31111 + 42222 + 24680, 1, 2]);
  const words = plain(S.wordsOf([f]));
  assert.deepEqual(words.statuses, [{ text: '仮予約 （アドレス） （数字）', count: 1 }]);
  assert.deepEqual(words.roomTypes, [{ text: '【架空】（数字）号室', why: '名前がない', count: 1 }]);
  // 売上は足した数だけ出す（棟が分からない行が1件なら、その1件の額が「棟が分からない分」に出るのは決めたとおり）
  const notes = JSON.stringify([words, plain(f.problems).map((p) => S.problemText(p)), f.why]);
  const shown = JSON.stringify(mo) + notes;
  for (const ng of ['試験', '花子', '四郎', '架空県', '000-1111-2222', '0001112222333', 'info@example.jp', 'RK-2000', 'rk2000', '31111', '31,111', '42222', '42,222',
    '13579', '13,579', '11223', '11,223']) {
    assert.equal(shown.indexOf(ng), -1, '出してはいけない: ' + ng);
  }
  for (const ng of ['24680', '24,680']) assert.equal(notes.indexOf(ng), -1, '知らせに出してはいけない: ' + ng);
  // お名前・住所・電話の列は、中で持つ行にも入れない（読まない）
  const rows = JSON.stringify(plain(f.rows));
  for (const ng of ['試験', '花子', '架空県', '000-1111-2222']) assert.equal(rows.indexOf(ng), -1, '行に入れない: ' + ng);
});

test('状態とサイト: 取消は外す・予約変更は数える・知らない状態は件数だけ・電話などの言葉の全体一致は数えない・空のサイトは「サイト名なし」で数える・「自社」を含むサイトは数える', () => {
  const f = file('予約者一覧_20261201.csv', [
    row({ no: 'RK-1', st: '予約', site: '楽天トラベル', amt: '10,000' }),
    row({ no: 'IK-2', st: '予約変更', site: '一休', amt: '20,000', rt: '【朝霧】' }),
    row({ no: 'JL-3', st: 'キャンセル', site: 'じゃらん', amt: '30,000', rt: '【若草】' }),
    row({ no: 'BK-4', st: '仮予約', site: 'Booking.com', amt: '40,000', rt: '【雫】' }),
    row({ no: 'TL-5', site: '電話', amt: '50,000' }),
    row({ no: 'TL-6', site: 'ＴＥＬ', amt: '50,000' }),
    row({ no: 'TL-7', site: '', amt: '50,000' }),
    row({ no: 'JS-8', site: '自社予約サイト', amt: '60,000', rt: '【蘭】' })
  ]);
  const mo = month([f], 2026, 11);
  // 外すのはサイトが電話などの言葉と全部同じ行だけ（src/core_ledger.js の言葉）。空のサイトは照合の道具と同じく合計に入れる（12/9 見直し）
  assert.deepEqual([mo.state, mo.bookings, mo.sales, mo.unknownStatus, mo.directRows], ['ok', 4, 140000, 1, 2]);
  assert.deepEqual(mo.bySite, [{ name: '自社予約サイト', amount: 60000, count: 1 }, { name: 'サイト名なし', amount: 50000, count: 1 },
    { name: '一休', amount: 20000, count: 1 }, { name: '楽天トラベル', amount: 10000, count: 1 }]);
  assert.deepEqual(plain(S.wordsOf([f])).statuses, [{ text: '仮予約', count: 1 }]);
});

// ---- 棟 ----

test('棟: 名前・別名・設定の表（全角の空白・大文字小文字）・Expedia の2つ・2棟・しおが落ちない・しお2室・客室3・名前や表で決まる部屋タイプで客室2', () => {
  const cases = [
    ['【若草】庭の木立をながめる静かな二間＜一棟貸し＞', 1, '若草', '名前'],
    ['Asagiri', 1, '朝霧', '名前'],
    ['暁棟', 1, '暁', '名前'],
    ['Private Vacation Home, DOU', 1, '桐', '表'],
    ['Private　Vacation Home,  dou', 1, '桐', '表'],
    ['PRIVATE VACATION HOME, WAKAGUSA, NON SMOKING', 1, '若草', '表'],
    ['Private Vacation Home, DOU', 2, null, '客室2室'],
    ['【若草】【暁】', 1, null, '2棟以上'],
    ['【若草】と【しお】', 1, null, '2棟以上'],
    ['【しお】<1日2棟>入り江をのぞむ石造りの静かな離れ', 1, 'しお', '名前'],
    ['【しお】<1日2棟>入り江をのぞむ石造りの静かな離れ', 2, 'しお', 'しお2室'],
    ['【しお】<1日2棟>', 3, null, '客室3室'],
    ['しおⅠ・しおⅡ', 2, 'しお', 'しお2室'],
    ['【若草】一棟貸し', 2, null, '客室2室'],
    ['3ベッドルーム ハウス', 1, null, '名前がない'],
    ['', 1, null, '部屋タイプが空']
  ];
  for (const [text, count, name, why] of cases) assert.deepEqual(plain(S.touOf(text, count, READER)), { tou: name, why }, text + ' ' + count + '室');
  // 棟ごとを全部足して、棟が分からない分を足すと月の売上
  const f = file('予約者一覧_20261201.csv', cases.filter((c) => c[0]).map((c, i) => row({ no: 'RK-' + (1000 + i), rt: c[0], rooms: c[1] + '室', amt: String(1000 * (i + 1)) })));
  const mo = month([f], 2026, 11);
  assert.equal(mo.byTou.reduce((s, t) => s + t.amount, 0) + mo.unknownTou.amount, mo.sales);
  assert.deepEqual([tou(mo, 'しお').count, tou(mo, '桐').count, mo.unknownTou.count], [3, 2, 6]);
  assert.equal(mo.roomNights, cases.filter((c) => c[0]).reduce((s, c) => s + c[1], 0), '室泊は客室×泊数（棟が分からない行も）');
});

test('棟: ぴったりだけの名前（YRooms.match の by が exact）で当たった行は、客室2以上なら決めない（「1ベッドルーム ハウス」の2室を「しお2室」にしない）', () => {
  // core_rooms.js の「ぴったりだけの名前」の印（by: 'exact'）を、ここでは match を差し替えて作る
  const c2 = loadGas({});
  const orig = c2.YRooms.match;
  c2.YRooms.match = (t, f, idx) => (/1ベッドルーム/.test(t) ? { status: 'group', id: null, ids: ['R5', 'R6'], by: 'exact' }
    : /^ヴィラ$/.test(t) ? { status: 'ok', id: 'R4', ids: ['R4'], by: 'exact' } : orig(t, f, idx));
  const r2 = c2.YSales.readerOf(ROOMS);
  const t = (text, n) => plain(c2.YSales.touOf(text, n, r2));
  assert.deepEqual(t('1ベッドルーム ハウス', 1), { tou: 'しお', why: 'ぴったりの名前' });
  assert.deepEqual(t('1ベッドルーム ハウス', 2), { tou: null, why: '客室2室' });
  assert.deepEqual(t('ヴィラ', 1), { tou: '雫', why: 'ぴったりの名前' });
  assert.deepEqual(t('ヴィラ', 2), { tou: null, why: '客室2室' });
  assert.deepEqual(t('【しお】<1日2棟>', 2), { tou: 'しお', why: 'しお2室' }, 'しおの言葉で当たった行は今のまま');
});

test('棟: Booking.com の5つは初めの値の「部屋」シートの別名で決める。1室ならその棟・客室2以上なら決めない。Expedia の2つは設定の表。しおの言葉の2室はしお2室（12/9 つなぎ）', () => {
  // ここは match を差し替えない。READER は YSheets.ROOM_DEFAULTS（初めの値どおりの部屋シート）から作った物
  // ぴったりだけの名前は5つだけ（しおは2部屋とも同じ名前）。設定の表には Booking.com の名前を置かない
  assert.deepEqual(plain(READER.index).filter((r) => r.exact.length).map((r) => [r.id, r.exact]),
    [['R1', ['デラックスヴィラ']], ['R2', ['スタンダードヴィラ']], ['R3', ['スーペリアヴィラ']], ['R4', ['ヴィラ']], ['R5', ['1ベッドルームハウス']], ['R6', ['1ベッドルームハウス']], ['R9', ['別荘']]]);
  assert.deepEqual(Object.keys(plain(READER.table)).filter((k) => /ヴィラ|ベッドルーム/.test(k)), []);
  const cases = [
    ['ヴィラ', 1, '雫', 'ぴったりの名前'],
    ['1ベッドルーム ハウス', 1, 'しお', 'ぴったりの名前'],
    ['1 ベッドルーム ハウス', 1, 'しお', 'ぴったりの名前'],
    ['1ベッドルーム　ハウス', 1, 'しお', 'ぴったりの名前'],   // 宿泊台帳に写した書き方（全角の空白）
    ['スタンダード　ヴィラ', 1, '朝霧', 'ぴったりの名前'],
    ['スーペリア　ヴィラ', 1, '若草', 'ぴったりの名前'],
    ['デラックス ヴィラ', 1, '暁', 'ぴったりの名前'],
    // 「1ベッドルーム ハウス」の2室を「しお2室」にしない（2室の予約は雫＋しおのこともある）。ほかの名前の2室以上も決めない
    ['1ベッドルーム ハウス', 2, null, '客室2室'],
    ['ヴィラ', 2, null, '客室2室'],
    ['スーペリア ヴィラ', 4, null, '客室4室'],
    ['Private Vacation Home, DOU', 1, '桐', '表'],
    ['Private Vacation Home, Wakagusa, Non Smoking', 1, '若草', '表'],
    ['【しお】<1日2棟>入り江をのぞむ石造りの静かな離れ', 2, 'しお', 'しお2室'],
    ['しお', 2, 'しお', 'しお2室'],
    // ぴったりでない名前は当てない（部分一致にしない）
    ['ヴィラ（禁煙）', 1, null, '名前がない'],
    ['プレミアム ヴィラ', 1, null, '名前がない'],
    ['Standard Villa', 1, null, '名前がない'],
    ['3ベッドルーム ハウス', 1, null, '名前がない']
  ];
  for (const [text, count, name, why] of cases) assert.deepEqual(plain(S.touOf(text, count, READER)), { tou: name, why }, text + ' ' + count + '室');
  // 月の数: 1室の行は棟ごとに入る。客室2以上の行は売上・件数・室泊とサイトごとには入り、棟ごとでは「棟が分からない」
  const f = file('予約者一覧_20261201.csv', [
    row({ no: 'BK-20001', site: 'Booking.com', rt: 'ヴィラ', amt: '20,000' }),
    row({ no: 'BK-20002', site: 'Booking.com', rt: '1ベッドルーム ハウス', amt: '18,000' }),
    row({ no: 'BK-20003', site: 'Booking.com', rt: '1ベッドルーム ハウス', rooms: '2室', amt: '36,000' }),
    row({ no: 'BK-20004', site: 'Booking.com', rt: 'スーペリア ヴィラ', rooms: '4室', amt: '200,000' }),
    row({ no: 'EX-20005', site: 'Expedia', rt: 'Private Vacation Home, DOU', amt: '60,000' }),
    row({ no: 'EX-20006', site: 'Expedia', rt: 'Private Vacation Home, Wakagusa, Non Smoking', amt: '50,000' }),
    row({ no: 'JL-20007', site: 'じゃらん', rt: '【しお】<1日2棟>', rooms: '2室', amt: '40,000' })
  ]);
  const mo = month([f], 2026, 11);
  assert.deepEqual([mo.state, mo.sales, mo.bookings, mo.roomNights], ['ok', 424000, 7, 12]);
  assert.deepEqual(mo.byTou.map((t) => [t.name, t.amount, t.count]),
    [['暁', 0, 0], ['朝霧', 0, 0], ['若草', 50000, 1], ['雫', 20000, 1], ['しお', 58000, 2], ['蘭', 0, 0], ['桐', 60000, 1], ['ひなた', 0, 0]]);
  assert.deepEqual(mo.unknownTou, { amount: 236000, count: 2 });
  assert.equal(mo.byTou.reduce((s, t) => s + t.amount, 0) + mo.unknownTou.amount, mo.sales);
  assert.deepEqual(mo.bySite, [{ name: 'Booking.com', amount: 274000, count: 4 }, { name: 'Expedia', amount: 110000, count: 2 }, { name: 'じゃらん', amount: 40000, count: 1 }]);
  // 棟が分からない部屋タイプの言葉には、なぜ（客室の数）も出す
  assert.deepEqual(plain(S.wordsOf([f])).roomTypes, [{ text: '1ベッドルーム ハウス', why: '客室2室', count: 1 }, { text: 'スーペリア ヴィラ', why: '客室4室', count: 1 }]);
});

test('棟: 棟は8つ（しおⅠ・Ⅱは「しお」1つ）。設定の表の右は棟・部屋の名前・別名で書ける。読めない行は知らせに出す', () => {
  assert.deepEqual(plain(READER.tous).map((t) => [t.name, t.ids.join('+')]),
    [['暁', 'R1'], ['朝霧', 'R2'], ['若草', 'R3'], ['雫', 'R4'], ['しお', 'R5+R6'], ['蘭', 'R7'], ['桐', 'R8'], ['ひなた', 'R9']]);
  assert.deepEqual(plain(READER.table), { 'privatevacationhome,dou': '桐', 'privatevacationhome,wakagusa,nonsmoking': '若草' });
  assert.equal(S.TABLE_DEFAULT, 'Private Vacation Home, DOU=桐\nPrivate Vacation Home, Wakagusa, Non Smoking=若草');
  const r = plain(S.readerOf(ROOMS, 'コテージ A＝雫\n読めない行\nコテージ B=どこか\nコテージ C=しおⅡ\r\nコテージ D=Kiri\n'));
  assert.deepEqual(r.table, { 'コテージa': '雫', 'コテージc': 'しお', 'コテージd': '桐' });
  assert.deepEqual(r.tableBad, ['読めない行', 'コテージ B=どこか']);
  assert.deepEqual(plain(S.readerOf(ROOMS, '')).table, {}, '空にすれば表なし');
});

// ---- 同じ予約 ----

test('同じ予約: ファイルをまたぐ（あとで出した一覧を正とする）・部屋の変更は1件・同じ中身の2本は1本に数える', () => {
  const a = [row({ no: 'RK-30001', amt: '30,000' }), row({ no: 'IK-30002', site: '一休', ci: '2026/11/10', amt: '40,000', rt: '【若草】' }),
    row({ no: 'JL-30003', site: 'じゃらん', ci: '2026/11/12', amt: '20,000', rt: '【朝霧】' })];
  const A = file('予約者一覧_20261201.csv', a, { id: 'A' });
  const C = file('予約者一覧_20261201.csv のコピー', a, { id: 'C' });
  const B = file('予約者一覧_20261203.csv', [row({ no: 'RK-30001', st: 'キャンセル', amt: '30,000' }),
    row({ no: 'IK-30002', st: '予約変更', site: '一休', ci: '2026/11/10', amt: '40,000', rt: '【雫】' }),
    row({ no: 'JL-30003', site: 'じゃらん', ci: '2026/11/12', amt: '20,000', rt: '【朝霧】' })], { id: 'B' });
  assert.equal(A.contentKey, C.contentKey);
  for (const list of [[A, B, C], [C, B, A], [B, A]]) {
    const mo = month(list, 2026, 11);
    assert.deepEqual([mo.bookings, mo.sales, mo.files], [2, 60000, 2]);
    assert.deepEqual(mo.byTou.filter((t) => t.count).map((t) => [t.name, t.amount]), [['朝霧', 20000], ['雫', 40000]], '部屋を変えた予約は、あとの部屋で1件');
  }
  const d = plain(S.dedup([].concat(A.rows, B.rows, C.rows), { A, B, C }));
  assert.deepEqual([d.rows.length, d.dropped, d.changed], [3, 6, 2]);
});

test('同じ予約: 番号の形（10桁の数字・英数字・14桁の数字・頭の0）と秒つきの予約日。Excel で崩れた番号（1.23457E+13）は番号なしの決め方で、元の一覧の行とまとめる', () => {
  const orig = [
    row({ no: '1234567890', amt: '31,000', booked: '2026/10/01 10:00:30' }),
    row({ no: 'AB12CD34EF', site: '一休', amt: '32,000', booked: '2026/10/02 11:00:30' }),
    row({ no: '12345678901234', site: 'じゃらん', amt: '33,000', booked: '2026/10/03 12:00:30' }),
    row({ no: '0012345678', site: 'Booking.com', amt: '34,000', booked: '2026/10/04 13:00:30' })
  ];
  // Excel で開いて保存した一覧（番号が崩れ、頭の0が落ち、日付の0と秒も落ちた）
  const excel = [
    row({ no: '1234567890', amt: '31000', ci: '2026/11/5', booked: '2026/10/1 10:00' }),
    row({ no: 'AB12CD34EF', site: '一休', amt: '32000', ci: '2026/11/5', booked: '2026/10/2 11:00' }),
    row({ no: '1.23457E+13', site: 'じゃらん', amt: '33000', ci: '2026/11/5', booked: '2026/10/3 12:00' }),
    row({ no: '12345678', site: 'Booking.com', amt: '34000', ci: '2026/11/5', booked: '2026/10/4 13:00' })
  ];
  const A = file('予約者一覧_20261201.csv', orig, { id: 'A' });
  const B = file('予約者一覧_20261202.csv', excel, { id: 'B' });
  assert.deepEqual(plain(A.rows).map((r) => r.numberKey), ['1234567890', 'ab12cd34ef', '12345678901234', '12345678']);
  assert.deepEqual(plain(B.rows).map((r) => [r.numberKey, r.booked]).slice(2, 3), [['', '2026-10-03 12:00']]);
  const mo = month([A, B], 2026, 11);
  assert.deepEqual([mo.bookings, mo.sales, mo.files, mo.noTimeRows], [4, 130000, 2, 0]);
  // 崩れた一覧だけでも、同じ一覧を2回入れたなら1件ずつ
  const B2 = file('予約者一覧_20261203.csv', excel, { id: 'B2' });
  assert.deepEqual([month([B, B2], 2026, 11).bookings, month([B, B2], 2026, 11).files], [4, 1]);
});

test('同じ予約: 番号なしの行は同じファイルの中ではまとめない（しおは1日2棟）。別のファイルならまとめる。予約日に時刻がない行はまとめずに数えて件数を出す', () => {
  const shio = (o) => row(Object.assign({ no: '', site: 'じゃらん', rt: '【しお】<1日2棟>', ci: '2026/11/14', booked: '2026/10/05 08:30' }, o));
  const day = (o) => row(Object.assign({ no: '', site: '一休', rt: '【蘭】', ci: '2026/11/21', booked: '2026/10/06' }, o));
  const A = file('予約者一覧_20261201.csv', [shio({ amt: '20,000' }), shio({ amt: '20,000' }), day({ amt: '15,000' })], { id: 'A' });
  // B は A のあとで出した一覧（予約が1件ふえて、中身が違う）
  const B = file('予約者一覧_20261205.csv', [shio({ amt: '20,000' }), shio({ amt: '20,000' }), day({ amt: '15,000' }),
    row({ no: 'RK-77701', ci: '2026/11/22', amt: '10,000' })], { id: 'B' });
  assert.deepEqual([month([A], 2026, 11).bookings, month([A], 2026, 11).noTimeRows], [3, 1]);
  const mo = month([A, B], 2026, 11);
  assert.deepEqual([mo.bookings, mo.sales, mo.noTimeRows, tou(mo, 'しお').count], [5, 80000, 2, 2]);
});

test('同じ予約: 同じ日に出した一覧どうしは、行の更新日の新しい方（空は古い）。同じならドライブの更新時刻の新しい方', () => {
  const A = file('予約者一覧_20261201.csv', [row({ no: 'RK-40001', ci: '2026/11/20' }),
    row({ no: 'RK-40002', st: '予約変更', amt: '35,000', upd: '2026/11/25 10:00' }), row({ no: 'RK-40003', amt: '10,000' })], { id: 'A', updated: '2026-12-01 09:00' });
  const B = file('予約者一覧_20261201 (1).csv', [row({ no: 'RK-40001', st: 'キャンセル', ci: '2026/11/20', upd: '2026/11/30 18:00' }),
    row({ no: 'RK-40002', amt: '30,000', upd: '2026/11/20 10:00' }), row({ no: 'RK-40003', amt: '12,000' })], { id: 'B', updated: '2026-12-01 08:00' });
  for (const list of [[A, B], [B, A]]) assert.deepEqual([month(list, 2026, 11).bookings, month(list, 2026, 11).sales], [2, 45000]);
});

// ---- 月 ----

test('月: 翌月1日以後に出した一覧で出す。月末より前に出した一覧は使わずに数える。行のない一覧は前の月の1本。本数の注意。今月は出さない', () => {
  const E = file('予約者一覧_20261120.csv', [row({ no: 'RK-50001', amt: '10,000' })], { id: 'E', created: '2026-11-20 09:00' });
  const A = file('予約者一覧_20261201.csv', [row({ no: 'RK-50002', ci: '2026/11/10', amt: '20,000' })], { id: 'A', created: '2026-12-03 09:00' });
  const Z = file('予約者一覧_20261202.csv', [], { id: 'Z', created: '2026-12-04 09:00' });
  const D = file('予約者一覧_20261215.csv', [row({ no: 'RK-50003', ci: '2026/12/20', amt: '30,000' })], { id: 'D', created: '2026-12-15 09:00' });
  const J = file('予約者一覧_20270105.csv', [row({ no: 'RK-50003', ci: '2026/12/20', amt: '30,000' }), row({ no: 'RK-50004', ci: '2026/12/22', amt: '40,000' })],
    { id: 'J', created: '2027-01-05 09:00' });
  const all = [E, A, Z, D, J];
  const nov = month(all, 2026, 11, { expected: 4 });
  assert.deepEqual([nov.state, nov.sales, nov.bookings, nov.files, nov.earlyFiles, nov.short], ['ok', 20000, 1, 2, 1, true]);
  assert.deepEqual(nov.fileDays, [{ issued: '2026-12-01', added: '2026-12-03' }, { issued: '2026-12-02', added: '2026-12-04' }]);
  assert.equal(month(all, 2026, 11, { expected: 2 }).short, false);
  assert.equal(month(all, 2026, 11).expected, 0);
  const dec = month(all, 2026, 12, { expected: 4 });
  assert.deepEqual([dec.state, dec.sales, dec.bookings, dec.files, dec.earlyFiles], ['ok', 70000, 2, 1, 1]);
  const jan = month(all, 2027, 1);
  assert.deepEqual([jan.state, jan.sales, jan.files, jan.earlyFiles], ['まだ', 0, 0, 0]);
  // 今月とその先の月は出さない。月の途中の一覧も「使っていない」に数えない（今月の一覧はどれも月末より前。12/9 見直し）
  const cur = month(all, 2026, 12, { today: '2026-12-31' });
  assert.deepEqual([cur.state, cur.sales, cur.files, cur.earlyFiles], ['まだ', 0, 0, 0]);
  assert.equal(month(all, 2026, 11, { today: '2026-12-31' }).state, 'ok');
  // 名前に日付がない一覧は、ドライブに入った日を出した日にする
  const N = file('11月分.csv', [row({ no: 'RK-50005', amt: '5,000' })], { id: 'N', created: '2026-11-30T15:30:00Z' });
  assert.deepEqual([N.issued, N.issuedBy], ['2026-12-01', 'added'], '世界標準時の 11/30 15:30 は東京の 12/1');
  assert.equal(month([A, N], 2026, 11).sales, 25000);
  assert.deepEqual(plain(S.monthKeys(all)), ['2026-11', '2026-12']);
});

test('月: 入れた月は入れた日から・入れる前の月は出さない。照合のときは入れた日なし・翌月1日の決まりなしで全部の一覧を使う', () => {
  const J = file('予約者一覧_20270105.csv', [row({ no: 'RK-60001', ci: '2026/12/10', amt: '10,000' }), row({ no: 'RK-60002', ci: '2026/12/20', amt: '20,000' })], { id: 'J' });
  const dec = month([J], 2026, 12, { since: '2026-12-17' });
  assert.deepEqual([dec.state, dec.startDay, dec.sales, dec.bookings], ['ok', '2026-12-17', 20000, 1]);
  assert.equal(dec.startDay, plain(ctx.YReports.monthRange(2026, 12, '2026-12-17')).startDay);
  const nov = month([J], 2026, 11, { since: '2026-12-17' });
  assert.deepEqual([nov.state, nov.sales, nov.files, nov.startDay], ['入れる前', 0, 0, '']);
  const E = file('予約者一覧_20261112.csv', [row({ no: 'RK-60003', amt: '10,000' }), row({ no: 'RK-60004', ci: '2026/12/02', amt: '7,000' })], { id: 'E' });
  const A = file('予約者一覧_20261201.csv', [row({ no: 'RK-60005', ci: '2026/11/10', amt: '20,000' })], { id: 'A' });
  const Z = file('予約者一覧_20261202.csv', [], { id: 'Z' });
  const check = month([E, A, Z], 2026, 11, { allFiles: true });
  assert.deepEqual([check.state, check.sales, check.files, check.earlyFiles], ['ok', 30000, 3, 0]);
  assert.deepEqual([month([E, A, Z], 2026, 11).sales, month([E, A, Z], 2026, 11).earlyFiles], [20000, 1]);
});

test('月の範囲の決め方（YReports.monthRange）を稼働率と売上で使う。稼働率の数は前と変わらない', () => {
  const Y = ctx.YDates;
  // 12/8 までの src/core_reports.js の月の集計の頭（月の範囲の決め方）を写した物
  const oldRange = (y, m, since) => {
    const first = Y.ymd(y, m, 1);
    const end = Y.addDays(first, Y.daysInMonth(y, m));
    const begin = Y.isYmd(since) && since > first ? since : first;
    const before = begin >= end;
    const from = before ? end : begin;
    return { first, end, from, days: Y.diffDays(from, end), before, startDay: !before && from !== first ? from : '' };
  };
  for (const y of [2026, 2027, 2028]) {
    for (let m = 1; m <= 12; m++) {
      for (const since of [undefined, '', 'x', '2026-11-16', '2026-12-17', '2027-01-01', '2028-02-29', '2028-03-01']) {
        assert.deepEqual(plain(ctx.YReports.monthRange(y, m, since)), oldRange(y, m, since), [y, m, since].join(' '));
      }
    }
  }
  // 12/8 までの src で出した稼働率の数（部屋3つ・祝日 11/3 と 11/23）
  const rooms = [{ id: 'R1', name: '暁' }, { id: 'R2', name: '朝霧' }, { id: 'R5', name: 'しおⅠ' }];
  const rows = [
    { key: 'a#R1', status: '確定', roomId: 'R1', channel: '電話', checkin: '2026-11-10', checkout: '2026-11-13', adults: 2, children: 0 },
    { key: 'b#R2', status: '確定', roomId: 'R2', channel: '楽天トラベル', checkin: '2026-11-29', checkout: '2026-12-02', adults: 1, children: 1 },
    { key: 'c#R5', status: '確定', roomId: 'R5', channel: '一休', checkin: '2026-12-16', checkout: '2026-12-19', adults: 3, children: 0 },
    { key: 'd#', status: '確定', roomId: '', roomName: '?', channel: 'じゃらん', checkin: '2026-12-24', checkout: '2026-12-25', adults: 2, children: 0 },
    { key: 'e#R1', status: '取消', roomId: 'R1', channel: '電話', checkin: '2026-12-20', checkout: '2026-12-22', adults: 2, children: 0 }
  ];
  const pick = (o) => [o.roomNights, o.occupancy, o.days, o.before, o.startDay, o.bookings, o.personNights, o.weekend.nights, o.weekday.nights, o.rooms.map((r) => r.occupancy).join('/'), o.unassigned];
  const before = [
    [2026, 11, undefined, [5, 5.6, 30, false, '', 2, 10, 1, 4, '10/6.7/0', 0]],
    [2026, 11, '2026-11-16', [2, 4.4, 15, false, '2026-11-16', 1, 4, 1, 1, '0/13.3/0', 0]],
    [2026, 12, '2026-12-17', [3, 6.7, 15, false, '2026-12-17', 1, 8, 0, 3, '0/0/13.3', 1]],
    [2026, 11, '2026-12-17', [0, 0, 0, true, '', 0, 0, 0, 0, '0/0/0', 0]],
    [2026, 12, '2026-12-01', [5, 5.4, 31, false, '', 2, 13, 0, 5, '0/3.2/9.7', 1]],
    [2027, 1, '2026-12-17', [0, 0, 31, false, '', 0, 0, 0, 0, '0/0/0', 0]]
  ];
  for (const [y, m, since, want] of before) assert.deepEqual(pick(plain(ctx.YReports.month(rows, y, m, rooms, ['2026-11-03', '2026-11-23'], since))), want, [y, m, since].join(' '));
});

// ---- 読み直すかの印・例外 ----

test('読み直すかの印: 一覧の ID・名前・更新時刻・中身の印・大きさ、読み方の版、部屋の別名、部屋タイプの表、本数、入れた日のどれかが変われば変わる', () => {
  const list = [{ id: 'a', name: '予約者一覧_20261201.csv', updated: '2026-12-03T01:00:00Z', md5: 'm1', size: 100 },
    { id: 'b', name: '予約者一覧_20261202.csv', updated: '2026-12-03T02:00:00Z', md5: 'm2', size: 200 }];
  const opts = { rooms: ROOMS, table: S.TABLE_DEFAULT, expected: 4, since: '2026-12-17' };
  const base = S.signatureOf(list, opts);
  assert.match(base, /^[0-9a-f]{16}$/);
  assert.equal(S.signatureOf(list.slice().reverse(), opts), base, '並びが違っても同じ');
  assert.equal(S.signatureOf(list, Object.assign({}, opts, { table: undefined })), base, '表を渡さなければ初めの値');
  const changed = [
    S.signatureOf([Object.assign({}, list[0], { md5: 'm9' }), list[1]], opts),
    S.signatureOf([Object.assign({}, list[0], { updated: '2026-12-03T01:00:01Z' }), list[1]], opts),
    S.signatureOf([Object.assign({}, list[0], { name: 'x.csv' }), list[1]], opts),
    S.signatureOf([Object.assign({}, list[0], { size: 101 }), list[1]], opts),
    S.signatureOf(list.concat([{ id: 'c', name: 'c.csv', updated: 1, md5: 'm3', size: 1 }]), opts),
    S.signatureOf(list.slice(0, 1), opts),
    S.signatureOf(list, Object.assign({}, opts, { rooms: ROOMS.map((r, i) => (i ? r : Object.assign({}, r, { aliases: r.aliases + '、コテージ' }))) })),
    S.signatureOf(list, Object.assign({}, opts, { table: S.TABLE_DEFAULT + '\nコテージ=蘭' })),
    S.signatureOf(list, Object.assign({}, opts, { expected: 3 })),
    S.signatureOf(list, Object.assign({}, opts, { since: '2026-12-18' }))
  ];
  changed.forEach((s, i) => assert.notEqual(s, base, '変わるはず: ' + i));
  assert.equal(new Set(changed).size, changed.length);
});

test('例外を出さない: 空・null・壊れた文字・CSV でない物', () => {
  assert.equal(plain(S.readFile(null, null, READER)).why, '中身がありません');
  assert.equal(plain(S.readFile('\u0000\u0001PK\u0003\u0004 not a csv', { name: 'x.xlsx' }, READER)).ok, false);
  assert.equal(plain(S.readFile(csv([row({ no: 'RK-1' })]), { name: 'x.csv' })).ok, true, '用意（reader）がなくても読む（棟は分からない）');
  assert.deepEqual([month(null, 2026, 11).state, month([null, undefined], 2026, 11).files], ['まだ', 0]);
  assert.deepEqual(plain(S.wordsOf(undefined)), { statuses: [], roomTypes: [] });
  assert.equal(S.encodingOf(null), 'UTF-8');
  assert.deepEqual(plain(S.parseCsv(undefined)), []);
  assert.deepEqual(plain(S.touOf(null, null)), { tou: null, why: '部屋タイプが空' });
  assert.equal(typeof S.signatureOf(null, null), 'string');
});

// ---- 12/9 の見直しの指摘（中身はすべて架空） ----

/** 引用符を付けずに書いた一覧（セルの中の「"」もそのまま書く） */
function rawCsv(rows, head) { return [head || H].concat(rows).map((r) => r.join(',')).join('\r\n') + '\r\n'; }
/** 11月の日付（1〜28日をくり返す） */
const novDay = (i) => '2026/11/' + String(1 + (i % 28)).padStart(2, '0');

test('同じ一覧を2回入れても、番号も予約日の時刻もない行を重ねて数えない（中身が同じ一覧は行も1本の分）', () => {
  const rows = [row({ no: '', site: 'じゃらん', ci: '2026/11/05', rt: '【蘭】', amt: '20,000', booked: '2026/10/01' }),
    row({ no: 'RK-10001', site: '楽天トラベル', ci: '2026/11/06', rt: '【暁】', amt: '30,000' }),
    row({ no: '', site: '一休', ci: '2026/11/07', rt: '3ベッドルーム ハウス', amt: '5,000', booked: '2026/10/02' })];
  const F1 = file('予約者一覧_20261201.csv', rows, { id: 'F1' });
  const F2 = file('予約者一覧_20261201.csv', rows, { id: 'F2', created: '2026-12-04 09:00', updated: '2026-12-04 09:00' });
  const F3 = file('予約者一覧_20261201 (1).csv', rows, { id: 'F3' });
  const one = month([F1], 2026, 11);
  assert.deepEqual([one.sales, one.bookings, one.files, one.noTimeRows], [55000, 3, 1, 2]);
  for (const list of [[F1, F2], [F2, F1], [F1, F2, F3], [F3, F1]]) {
    const mo = month(list, 2026, 11);
    assert.deepEqual([mo.sales, mo.bookings, mo.files, mo.noTimeRows], [55000, 3, 1, 2], list.map((f) => f.id).join(','));
  }
  // 「今すぐ読む」の言葉の件数も1本の分
  assert.deepEqual(plain(S.wordsOf([F1, F2, F3])).roomTypes, [{ text: '3ベッドルーム ハウス', why: '名前がない', count: 1 }]);
  // 中身が違う一覧なら、時刻のない行は今までどおりまとめずに数える（案2章）
  const G = file('予約者一覧_20261202.csv', rows.concat([row({ no: 'RK-10002', ci: '2026/11/08', amt: '7,000' })]), { id: 'G' });
  const two = month([F1, G], 2026, 11);
  assert.deepEqual([two.sales, two.bookings, two.files, two.noTimeRows], [40000 + 30000 + 10000 + 7000, 6, 2, 4]);
});

test('今月とその先の月は「月末より前に出した一覧なので使っていません」に数えない（予約日で絞った一覧を月のはじめに入れたとき）', () => {
  const P = file('予約者一覧_20261201.csv', [row({ no: 'RK-1', ci: '2026/11/20', amt: '10,000' }), row({ no: 'RK-2', ci: '2026/12/20', amt: '20,000' })], { id: 'P' });
  const Q = file('予約者一覧_20261201 (1).csv', [row({ no: 'IK-3', site: '一休', ci: '2026/11/25', amt: '30,000' }),
    row({ no: 'IK-4', site: '一休', ci: '2026/12/24', amt: '40,000' })], { id: 'Q' });
  const nov = month([P, Q], 2026, 11, { today: '2026-12-09' });
  assert.deepEqual([nov.state, nov.sales, nov.files, nov.earlyFiles], ['ok', 40000, 2, 0]);
  const dec = month([P, Q], 2026, 12, { today: '2026-12-09' });
  assert.deepEqual([dec.state, dec.sales, dec.files, dec.earlyFiles], ['まだ', 0, 0, 0]);
  // 月が明けたら、12月には使わない一覧として数える（12月の分は1月に出した一覧で出す）
  assert.equal(month([P, Q], 2026, 12, { today: '2027-01-03' }).earlyFiles, 2);
});

test('閉じない引用符が1つあると次の行から先が1行に飲み込まれる。飲み込んだ行も読めなかった行に数えて「4行目から48行分」と出す', () => {
  const rows = [];
  for (let i = 0; i < 50; i++) rows.push(row({ no: 'RK-' + (30000 + i), ci: novDay(i), amt: '10000' }));
  rows[2][16] = '"早割プラン';   // 4行目のプランの欄（引用符が閉じていない）
  const f = plain(file('予約者一覧_20261201.csv', rawCsv(rows)));
  assert.equal(f.ok, true);
  assert.equal(f.rows.length, 2);
  assert.deepEqual(f.problems.map((p) => S.problemText(p)), ['予約者一覧_20261201.csv の4行目から48行分: 列の数が違います']);
  const mo = month([f], 2026, 11);
  assert.deepEqual([mo.bookings, mo.badRows], [2, 48]);
  // 飲み込みが次の引用符で止まったときも、そこまでの行を数える（そのあとの行は読む）
  const r2 = rows.map((r) => r.slice());
  r2[9][13] = '"10,000"';   // 11行目の宿泊支払額だけ引用符つき
  const g = plain(file('予約者一覧_20261201.csv', rawCsv(r2)));
  assert.deepEqual(g.problems.map((p) => [p.line, p.count, p.why]), [[4, 8, '列の数が違います']]);
  assert.equal(g.rows.length, 50 - 8);
  assert.equal(month([g], 2026, 11).badRows, 8);
  // 知らせにセルの中身が出ない
  assert.doesNotMatch(JSON.stringify(g.problems) + JSON.stringify(f.problems) + f.problems.map((p) => S.problemText(p)).join(''), /試験|架空県|000-1111|RK-3|早割/);
});

test('終わりの空欄の数だけ見出しと違う行も読む（最後の「,」がない・余分な「,」がある・見出しに余分な「,」がある）。ずれた行と崩れた行は今までどおり読まない', () => {
  const rows = [];
  for (let i = 0; i < 30; i++) rows.push(row({ no: 'RK-' + (40000 + i), ci: novDay(i), amt: '10000' }));
  const text = (head, body) => [head].concat(body).map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
  const a = plain(file('予約者一覧_20261201.csv', text(H, rows.map((r, i) => (i >= 15 ? r.slice(0, 19) : r)))));  // 17行目から最後の空の更新日の「,」がない（19列）
  const b = plain(file('予約者一覧_20261201.csv', text(H, rows.map((r) => r.concat(['']))))); // 全部の行の終わりに余分な「,」（21列・終わりは空）
  const c = plain(file('予約者一覧_20261201.csv', text(H.concat(['']), rows)));              // 見出しの終わりに余分な「,」
  for (const [name, f] of [['a', a], ['b', b], ['c', c]]) {
    assert.deepEqual([f.ok, f.rows.length, f.problems.length], [true, 30, 0], name);
    assert.equal(month([f], 2026, 11).sales, 300000, name);
  }
  // 見出しより列が多い行（終わりの空欄を除いても多い）・プランの「,」で1列ずれた行（予約日の欄が日付でない）・引用符の崩れた短い行は読まない
  const extra = rows[0].concat(['余分']);
  const shifted = rows[1].slice(0, 16).concat(['朝食つき', '早割']).concat(rows[1].slice(17));
  const broken = rows[2].slice(0, 16).concat(['"架空のプラン']);
  const d = plain(file('予約者一覧_20261201.csv', [H, extra, shifted, rows[3]].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n' + broken.join(',') + '\r\n'));
  assert.deepEqual(d.rows.map((r) => r.line), [4]);
  assert.deepEqual(d.problems.map((p) => [p.line, p.why]), [[2, '列の数が違います'], [3, '列の数が違います'], [5, '列の数が違います']]);
  // 1列ずれて、たまたま列の数が同じ行はチェックイン日の確かめで落ちる（今までどおり）
  const same = rows[4].slice(0, 1).concat(['試験', '五郎']).concat(rows[4].slice(2, 19));
  assert.deepEqual(plain(file('予約者一覧_20261201.csv', [same, rows[5]])).problems.map((p) => [p.line, p.why]), [[2, 'チェックイン日が読めません']]);
});

test('見出しは読めたが行が1つも読めない一覧は「読めない一覧」にする（月の数に入れず、なぜを返す）。見出しだけの一覧と取消だけの一覧は読める', () => {
  const f = plain(file('予約者一覧_20261201.csv', [row({ no: 'RK-1', ci: '日付なし' }), row({ no: 'RK-2', ci: '' })]));
  assert.deepEqual([f.ok, f.why], [false, '見出しの下の行が1つも読めません（2行目: チェックイン日が読めません など）']);
  assert.deepEqual(f.problems.map((p) => p.line), [2, 3]);
  const mo = month([f], 2026, 11, { today: '2026-12-02', expected: 1 });
  assert.deepEqual([mo.state, mo.files, mo.badRows], ['まだ', 0, 0]);
  // 全部の行が飲み込まれた一覧も同じ（「から◯行分」を書く）
  const g = plain(file('予約者一覧_20261201.csv', rawCsv([row({ no: 'RK-3', amt: '10000', rt: '"【暁】' }), row({ no: 'RK-4', amt: '10000' })])));
  assert.deepEqual([g.ok, g.why], [false, '見出しの下の行が1つも読めません（2行目から2行分: 列の数が違います など）']);
  assert.doesNotMatch(g.why, /試験|RK-4/);
  assert.equal(plain(file('予約者一覧_20261202.csv', [])).ok, true, '見出しだけ');
  assert.equal(plain(file('予約者一覧_20261203.csv', [row({ no: 'RK-5', st: 'キャンセル', amt: '' })])).ok, true, '取消だけ');
});

test('泊数は1〜60、客室は1〜部屋の数。外れた値（日付・長い数字）は読めない行にする。チェックアウト日の列があればそちらで読む', () => {
  const f = plain(file('予約者一覧_20261201.csv', [
    row({ no: 'RK-1', n: '2026/11/06' }), row({ no: 'RK-2', n: '99999999999' }), row({ no: 'RK-3', rooms: '20261105' }), row({ no: 'RK-4', rooms: '10室' }),
    row({ no: 'RK-5', n: '60泊', rooms: '9室' }), row({ no: 'RK-6', n: '61泊' }), row({ no: 'RK-7', n: '0泊' }), row({ no: 'RK-8', rooms: '' })
  ]));
  assert.deepEqual(f.problems.map((p) => [p.line, p.why]), [[2, '泊数が読めません'], [3, '泊数が読めません'], [4, '客室の数が読めません'], [5, '客室の数が読めません'],
    [7, '泊数が読めません'], [8, '泊数が読めません']]);
  assert.deepEqual(f.rows.map((r) => [r.line, r.nights, r.rooms]), [[6, 60, 9], [9, 1, 1]]);
  const mo = month([f], 2026, 11);
  assert.deepEqual([mo.roomNights, mo.badRows], [60 * 9 + 1, 6]);
  // チェックアウト日の列があれば、泊数の欄が読めなくてもそちらで読む（そちらも60泊まで）
  const head = ['サイト', '宿泊支払額', '部屋タイプ', '状態', 'チェックイン日', '泊数', 'チェックアウト日', '予約番号'];
  const t = [head, ['一休', '25,000', '【朝霧】', '予約', '2026/11/20', '2026/11/23', '2026/11/23', 'IK-1'], ['一休', '25,000', '【朝霧】', '予約', '2026/11/20', '', '2027/02/01', 'IK-2']]
    .map((r) => r.map(cell).join(',')).join('\r\n');
  const g = plain(S.readFile(t, { name: '予約者一覧_20261201.csv' }, READER));
  assert.deepEqual(g.rows.map((r) => [r.line, r.nights]), [[2, 3]]);
  assert.deepEqual(g.problems.map((p) => [p.line, p.why]), [[3, '泊数が読めません']]);
});

test('名前を持つサイトは8つまで（残りは「ほか」）。サイトの名前の URL・アドレス・長い数字は伏せる', () => {
  const sites = ['楽天トラベル', '一休', 'じゃらん', 'Booking.com', 'Expedia', 'R-with', '公式サイト', 'たびねこ予約', 'そらまめ', 'https://example.jp/x'];
  const f = file('予約者一覧_20261201.csv', sites.map((s, i) => row({ no: 'RK-' + (5000 + i), site: s, amt: String((10 - i) * 1000) })));
  const mo = month([f], 2026, 11);
  assert.equal(mo.bySite.length, 9);
  assert.deepEqual(mo.bySite.slice(-2), [{ name: 'たびねこ予約', amount: 3000, count: 1 }, { name: 'ほか', amount: 3000, count: 2 }]);
  assert.equal(mo.bySite.reduce((n, s) => n + s.amount, 0), mo.sales);
  assert.doesNotMatch(JSON.stringify(mo), /example/);
  const g = file('予約者一覧_20261201.csv', [row({ no: 'RK-1', site: 'https://example.jp/a?b=c', amt: '1,000' }), row({ no: 'RK-2', site: 'info@example.jp', amt: '2,000' }),
    row({ no: 'RK-3', site: '090 1234 5678', amt: '3,000' })]);
  assert.deepEqual(month([g], 2026, 11).bySite.map((s) => s.name), ['（数字）', '（アドレス）', '（URL）']);
});

test('知らせの言葉（safeText）: 長い字でも速い・空白入りの電話と全角の＠のアドレスも伏せる・2回通しても同じ', () => {
  const t0 = Date.now();
  assert.equal(S.safeText('あ'.repeat(64000)).length, 30);
  assert.equal(S.safeText('a@'.repeat(32000)), '（アドレス）');
  assert.ok(Date.now() - t0 < 500, '遅い: ' + (Date.now() - t0) + 'ms');
  for (const [v, want] of [['電話 090 1234 5678 まで', '電話 （数字） まで'], ['ｉｎｆｏ＠ｅｘａｍｐｌｅ．ｊｐ', '（アドレス）'], ['０９０－１２３４－５６７８', '（数字）'],
    ['https://example.jp/a', '（URL）'], ['【暁】2名 1室', '【暁】2名 1室'], ['2026/10/01 10:00', '2026/10/01 10:00'], ['仮予約 info@example.jp 000-1111-2222', '仮予約 （アドレス） （数字）']]) {
    assert.equal(S.safeText(v), want, v);
    assert.equal(S.safeText(S.safeText(v)), S.safeText(v), '2回目: ' + v);
  }
});

test('棟は部屋タイプと客室の数ごとに1回だけ決める（大きな一覧でも遅くならない）', () => {
  const c3 = loadGas({});
  let calls = 0;
  const orig = c3.YRooms.match;
  c3.YRooms.match = function (a, b, c) { calls += 1; return orig(a, b, c); };
  const reader = c3.YSales.readerOf(ROOMS);
  const many = [];
  for (let i = 0; i < 3000; i++) many.push(row({ no: 'RK-' + (60000 + i), ci: novDay(i), rt: i % 2 ? '【暁】一棟貸し' : '【しお】<1日2棟>', rooms: i % 3 ? '1室' : '2室', amt: '10000' }));
  const f = plain(c3.YSales.readFile(csv(many), { id: 'big', name: '予約者一覧_20261201.csv' }, reader));
  assert.equal(f.rows.length, 3000);
  assert.equal(calls, 4, '部屋タイプ2つ×客室の数2つ');
  assert.deepEqual([...new Set(f.rows.map((r) => r.tou + '|' + r.touWhy))].sort(), ['null|客室2室', 'しお|しお2室', 'しお|名前', '暁|名前']);
  // 覚えた結果を書き換えても、次の結果は変わらない
  const t = c3.YSales.touOf('【暁】一棟貸し', 1, reader);
  t.tou = 'x';
  assert.equal(c3.YSales.touOf('【暁】一棟貸し', 1, reader).tou, '暁');
});

test('文字コードを読み違えた一覧（シフト JIS を UTF-8 として・UTF-16）は「見出しが見つかりません（文字コードか…）」。見出しの一部が見つかるときは足りない列の名前', () => {
  const wrong = new TextDecoder('utf-8').decode(Buffer.from(SJIS_HEX, 'hex'));
  const utf16 = new TextDecoder('utf-8').decode(Buffer.from(csv([row({ no: 'RK-1' })]), 'utf16le'));
  for (const t of [wrong, utf16]) assert.equal(plain(S.readFile(t, { name: 'x.csv' }, READER)).why, '見出しが見つかりません（文字コードか形の違う一覧かもしれません）');
  assert.equal(plain(file('x.csv', [row({ no: 'RK-1' })], {}, H.map((h) => (h === 'サイト' ? 'サイト名称' : h)))).why, '見出しに サイト がありません');
});

test('引用符が崩れて次の行まで飲み込んだ行は、列の数がたまたま見出しと同じでも読まない（飲み込んだ行も数える）。正しく引用符でくくった改行入りのセルは読む', () => {
  const rows = [];
  for (let i = 0; i < 30; i++) rows.push(row({ no: 'RK-' + (70000 + i), ci: novDay(i), amt: '10000' }));
  rows[2][16] = '"早割';            // 4行目のプランの欄（引用符が閉じていない）
  rows[6][16] = '"架空のプラン"';   // 8行目のプランの欄は引用符つき。ここで飲み込みが止まり、列の数が20にそろう
  const f = plain(file('予約者一覧_20261201.csv', rawCsv(rows)));
  assert.deepEqual(f.problems.map((p) => S.problemText(p)), ['予約者一覧_20261201.csv の4行目から5行分: 列の数が違います']);
  assert.equal(f.rows.length, 25);
  assert.deepEqual(f.rows.map((r) => r.numberKey).slice(0, 3), ['rk70000', 'rk70001', 'rk70007']);
  const mo = month([f], 2026, 11);
  assert.deepEqual([mo.bookings, mo.sales, mo.badRows], [25, 250000, 5]);
  assert.doesNotMatch(JSON.stringify(f.problems), /試験|架空県|000-1111|早割|RK-7/);
  // 正しく引用符でくくった、改行の入ったプランの欄は今までどおり読む
  const ok = rows.map((r) => r.slice());
  ok[2][16] = '早割\n架空のプラン';
  ok[6][16] = '架空のプラン';
  const g = plain(file('予約者一覧_20261201.csv', csv(ok)));
  assert.deepEqual([g.problems.length, g.rows.length], [0, 30]);
});

test('読み直すかの印: 今日を渡すと、月が変わったときだけ変わる（今月かどうかで月の数が変わるので、月の1日に読み直す）', () => {
  const list = [{ id: 'a', name: '予約者一覧_20261130.csv', updated: '2026-11-30T01:00:00Z', md5: 'm1', size: 100 }];
  const opts = { rooms: ROOMS, expected: 4, since: '2026-11-16' };
  const sig = (today) => S.signatureOf(list, Object.assign({}, opts, { today }));
  assert.equal(sig('2026-11-01'), sig('2026-11-30'), '同じ月なら同じ');
  assert.notEqual(sig('2026-11-30'), sig('2026-12-01'), '月が変われば変わる');
  assert.equal(sig(undefined), S.signatureOf(list, opts), '渡さなければ前と同じ');
  assert.equal(sig('x'), S.signatureOf(list, opts));
  // 11/30 に入れた月の途中の一覧: 11/30 の夜は今月なので数えず、12/1 の夜からは「月末より前に出した一覧」に数える
  const F = file('予約者一覧_20261130.csv', [row({ no: 'RK-1', ci: '2026/11/20', amt: '10,000' })], { id: 'F', created: '2026-11-30 09:00' });
  assert.deepEqual([month([F], 2026, 11, { today: '2026-11-30' }).earlyFiles, month([F], 2026, 11, { today: '2026-12-01' }).earlyFiles], [0, 1]);
});

test('棟: ひなたの Booking.com の「別荘」はひなた。「3ベッドルーム　ハウス」（蘭と桐）は今までどおり棟が分からない（12/13。ひなたの予約者一覧の形）', () => {
  const f = plain(file('予約者一覧　ひなた_20261213.csv', [
    row({ no: 'BK-30001', site: 'Booking.com', rt: '別荘', amt: '50,000' }),
    row({ no: 'BK-30002', site: 'Booking.com', rt: '3ベッドルーム　ハウス', amt: '60,000' }),
    row({ no: 'BK-30003', site: 'Booking.com', rt: '貸別荘', amt: '70,000' })
  ]));
  assert.deepEqual(f.rows.map((r) => r.tou), ['ひなた', null, null]);
  const mo = month([file('予約者一覧_20261201.csv', [row({ no: 'BK-30001', site: 'Booking.com', rt: '別荘', amt: '50,000' })])], 2026, 11);
  assert.deepEqual([tou(mo, 'ひなた').amount, mo.unknownTou.count], [50000, 0]);
});
