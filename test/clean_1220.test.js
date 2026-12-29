/**
 * 清掃用のシートの中身（src/core_clean.js。12/20）のテスト。
 * 1部屋1日1行・今日から14日分。清掃の工程表が、シートの名前と列の位置で読む。
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadGas, plain } = require('./load_gas.js');
const mihon = require('../tools/clean_mihon_rows.js');

const core = loadGas({});
const C = core.YClean;
const ROOMS = mihon.roomsFrom(core);
const HEAD = ['日付', '部屋', 'その日の動き', '出る組の人数', '今夜の人数', '入る時刻', '何泊目', '次に入る日',
  '自転車', '海外', '団体', '部屋ID', '今夜の人数（数字）', '出る組の人数（数字）'];

function build(rows, today, opts) {
  return plain(C.build(rows, ROOMS, today || mihon.TODAY, opts || { checkinTime: '15:00' }));
}
/** その日・その部屋ID の行 */
function at(out, ymd, code) {
  const hit = out.values.filter((r) => r[0] === ymd && r[11] === code);
  assert.equal(hit.length, 1, ymd + ' ' + code + ' の行は1つ');
  return hit[0];
}
function row(o) {
  return Object.assign({ key: 'K1#' + o.roomId, numbers: 'K1', channel: '一休.com', status: '確定', guest: '試験 花子',
    checkinTime: '', adults: 2, children: 0, plan: '', requests: '', flags: '' }, o);
}

test('形: シートの名前・見出し・14列・1部屋1日1行で14日分（9部屋なら見出しと126行）', () => {
  const out = build(mihon.ROWS);
  assert.equal(out.name, '清掃用');
  assert.deepEqual(out.headers, HEAD, '見出しの言葉と並びは変えない（読む側が列の位置で読む）');
  assert.deepEqual(out.values[0], HEAD);
  assert.equal(out.values.length, 1 + 14 * 9);
  out.values.forEach((r, i) => assert.equal(r.length, 14, (i + 1) + '行目は14列'));
  assert.deepEqual(out.numberCols, [13, 14]);
  // 日付の早い順・部屋は「部屋」シートの順
  assert.equal(out.values[1][0], '2027-01-12');
  assert.equal(out.values[126][0], '2027-01-25');
  assert.deepEqual(out.values.slice(1, 10).map((r) => r[1]), ['暁', '朝霧', '若草', '雫', '潮1', '潮2', '蘭', '桐', 'ひなた'], '工程表の呼び名（しおⅠ→潮1・しおⅡ→潮2）');
  assert.deepEqual(out.values.slice(1, 10).map((r) => r[11]), ['R01', 'R02', 'R03', 'R04', 'R05', 'R06', 'R07', 'R08', 'R09'], '部屋ID は2けた');
});

test('形: 数字の列は数か空だけ（0 は書かない）。ほかの列は文字', () => {
  const out = build(mihon.ROWS);
  out.values.slice(1).forEach((r) => {
    r.forEach((v, j) => {
      if (j === 12 || j === 13) assert.ok(v === '' || (typeof v === 'number' && v > 0 && Math.floor(v) === v), '数字の列: ' + JSON.stringify(v));
      else assert.equal(typeof v, 'string', (j + 1) + '列目は文字');
    });
    assert.match(r[0], /^\d{4}-\d{2}-\d{2}$/);
    assert.match(r[7], /^(\d{4}-\d{2}-\d{2})?$/);
    assert.match(r[5], /^(\d{2}:\d{2})?$/);
    assert.ok(['出る', '入る', '出て入る', '連泊', '空き', '重なり'].indexOf(r[2]) >= 0, 'その日の動き: ' + r[2]);
  });
});

test('入れない物: 氏名・電話・要望の文・予約番号・金額・メモはどの欄にも出ない', () => {
  const rows = mihon.ROWS.map((r, i) => Object.assign({}, r, { guest: 'ヒミツ' + i, phone: '0900000' + (1000 + i), amount: 98765, memo: 'メモのヒミツ' }));
  const text = JSON.stringify(build(rows).values);
  ['ヒミツ', '0900000', '98765', 'bicycle', 'サイクリングプラン', 'RYmihon', 'TEL-2027', '0MIHON', '6900000012', '22300000000008'].forEach((w) => {
    assert.equal(text.indexOf(w), -1, w + ' が出ていない');
  });
});

test('その日の動きと人数: 出て入る・連泊・出る・入る・空き', () => {
  const out = build(mihon.ROWS);
  assert.deepEqual(at(out, '2027-01-12', 'R01'), ['2027-01-12', '暁', '出て入る', '大人2・子ども1', '大人4', '16:00', '1泊目／2泊', '', '', '', '', 'R01', 4, 3]);
  assert.deepEqual(at(out, '2027-01-13', 'R01'), ['2027-01-13', '暁', '連泊', '', '大人4', '', '2泊目／2泊', '', '', '', '', 'R01', 4, '']);
  assert.deepEqual(at(out, '2027-01-14', 'R01'), ['2027-01-14', '暁', '出る', '大人4', '', '', '', '2027-01-16', '', '', '', 'R01', '', 4]);
  assert.deepEqual(at(out, '2027-01-15', 'R01'), ['2027-01-15', '暁', '空き', '', '', '', '', '2027-01-16', '', '', '', 'R01', '', '']);
  // 1泊の予約は「何泊目」が空。時刻の書いていない予約は設定の時刻
  assert.deepEqual(at(out, '2027-01-14', 'R02'), ['2027-01-14', '朝霧', '入る', '', '大人2', '15:00', '', '', '', '', '', 'R02', 2, '']);
  // 窓より前から泊まっている連泊
  assert.deepEqual(at(out, '2027-01-12', 'R07'), ['2027-01-12', '蘭', '連泊', '', '大人5', '', '3泊目／3泊', '', '', '', '', 'R07', 5, '']);
  assert.deepEqual(at(out, '2027-01-13', 'R07'), ['2027-01-13', '蘭', '出て入る', '大人5', '大人6', '18:00', '', '', '', '', '', 'R07', 6, 5]);
});

test('人数が台帳にない予約（じゃらん）: 文字は「人数?」・数字は空。台帳に入れれば出る', () => {
  const out = build(mihon.ROWS);
  assert.deepEqual(at(out, '2027-01-12', 'R02'), ['2027-01-12', '朝霧', '入る', '', '人数?', '15:00', '', '', '', '', '', 'R02', '', '']);
  assert.deepEqual(at(out, '2027-01-13', 'R02').slice(2, 5).concat(at(out, '2027-01-13', 'R02').slice(12)), ['出る', '人数?', '', '', '']);
  assert.deepEqual(at(out, '2027-01-20', 'R04').slice(2, 5).concat(at(out, '2027-01-20', 'R04').slice(12)), ['入る', '', '大人2', 2, '']);
});

test('団体: 合計は1つ目の部屋・ほかの部屋は「人数は暁に合計」で数字は空・団体の印は全部の部屋に', () => {
  const out = build(mihon.ROWS);
  assert.deepEqual(at(out, '2027-01-22', 'R01'), ['2027-01-22', '暁', '入る', '', '大人10', '15:00', '', '', '', '', '3室で大人10', 'R01', 10, '']);
  assert.deepEqual(at(out, '2027-01-22', 'R02'), ['2027-01-22', '朝霧', '入る', '', '人数は暁に合計', '15:00', '', '', '', '', '3室で大人10', 'R02', '', '']);
  assert.deepEqual(at(out, '2027-01-22', 'R03'), ['2027-01-22', '若草', '入る', '', '人数は暁に合計', '15:00', '', '', '', '', '3室で大人10', 'R03', '', '']);
  // 出る日: 団体の印は今夜の組の物なので空
  assert.deepEqual(at(out, '2027-01-23', 'R01'), ['2027-01-23', '暁', '出る', '大人10', '', '', '', '', '', '', '', 'R01', '', 10]);
  assert.deepEqual(at(out, '2027-01-23', 'R02'), ['2027-01-23', '朝霧', '出る', '人数は暁に合計', '', '', '', '', '', '', '', 'R02', '', '']);
});

test('団体: 台帳に部屋ごとの人数が入っていれば、その数がそのまま出る', () => {
  const out = build(mihon.ROWS);
  assert.deepEqual(at(out, '2027-01-14', 'R05'), ['2027-01-14', '潮1', '入る', '', '大人2', '15:00', '1泊目／2泊', '', '', '○', '2室で大人5', 'R05', 2, '']);
  assert.deepEqual(at(out, '2027-01-14', 'R06'), ['2027-01-14', '潮2', '入る', '', '大人3', '15:00', '1泊目／2泊', '', '', '○', '2室で大人5', 'R06', 3, '']);
  // 合計の入った団体の、ほかの部屋に人数を手で入れた形（1つ目の部屋も直してある）
  const rows = mihon.ROWS.map((r) => Object.assign({}, r));
  rows.filter((r) => r.numbers === 'TEL-20270105-01').forEach((r) => { r.adults = r.roomId === 'R1' ? 4 : 3; r.children = 0; });
  const fixed = build(rows);
  assert.deepEqual(['R01', 'R02', 'R03'].map((c) => at(fixed, '2027-01-22', c).slice(4, 5).concat(at(fixed, '2027-01-22', c).slice(10, 13))),
    [['大人4', '3室で大人10', 'R01', 4], ['大人3', '3室で大人10', 'R02', 3], ['大人3', '3室で大人10', 'R03', 3]]);
});

test('団体: 合計の入った部屋が見つからない・人数がどの行にもないとき', () => {
  const a = row({ key: 'G9#R1', roomId: 'R1', checkin: '2027-01-12', checkout: '2027-01-13', adults: '', flags: '人数は1行目に合計' });
  const b = row({ key: 'G9#R2', roomId: 'R2', checkin: '2027-01-12', checkout: '2027-01-13', adults: '', flags: '人数は1行目に合計' });
  const out = build([a, b]);
  assert.deepEqual(at(out, '2027-01-12', 'R01').slice(4, 5).concat(at(out, '2027-01-12', 'R01').slice(10)), ['人数はほかの部屋に合計', '2室', 'R01', '', '']);
});

test('重なり: 同じ部屋に昨夜か今夜2組いる日は「重なり」とだけ出す', () => {
  const out = build(mihon.ROWS);
  assert.deepEqual(at(out, '2027-01-21', 'R08'), ['2027-01-21', '桐', '重なり', '', '', '', '', '', '', '', '', 'R08', '', '']);
  assert.deepEqual(at(out, '2027-01-22', 'R08'), ['2027-01-22', '桐', '重なり', '', '', '', '', '', '', '', '', 'R08', '', '']);
  assert.equal(at(out, '2027-01-23', 'R08')[2], '空き');
  // 連泊の途中に、別の予約が入ってきた日
  const rows = [
    row({ key: 'A#R1', roomId: 'R1', checkin: '2027-01-12', checkout: '2027-01-15' }),
    row({ key: 'B#R1', roomId: 'R1', checkin: '2027-01-13', checkout: '2027-01-14' })
  ];
  const o2 = build(rows);
  assert.deepEqual(['2027-01-12', '2027-01-13', '2027-01-14', '2027-01-15'].map((d) => at(o2, d, 'R01')[2]), ['入る', '重なり', '重なり', '出る']);
});

test('海外の印: 海外のサイトからの予約（経路で見る）。楽天の海外のサイトは予約番号が数字だけ', () => {
  const out = build(mihon.ROWS);
  assert.equal(at(out, '2027-01-13', 'R03')[9], '○', 'Expedia');
  assert.equal(at(out, '2027-01-16', 'R01')[9], '○', 'Booking.com');
  assert.equal(at(out, '2027-01-18', 'R03')[9], '○', '楽天トラベルの海外のサイト');
  assert.equal(at(out, '2027-01-12', 'R01')[9], '', '一休');
  assert.equal(at(out, '2027-01-23', 'R06')[9], '', '楽天トラベル（日本語サイト）');
  assert.equal(C.abroad({ channel: '楽天トラベル', numbers: 'RYabc123' }), false);
  assert.equal(C.abroad({ channel: '楽天トラベル', numbers: '22300001530340' }), true);
  assert.equal(C.abroad({ channel: '楽天トラベル', numbers: '' }), false);
  assert.equal(C.abroad({ channel: '電話', numbers: '22300001530340' }), false);
  assert.equal(C.abroad({ channel: 'Ｂｏｏｋｉｎｇ．ｃｏｍ', numbers: '1' }), true, '全角でも');
  // 出る日は、出る組の印を出さない
  assert.equal(at(out, '2027-01-19', 'R01')[9], '');
});

test('自転車の印: プランと要望の言葉で付ける。要望の文は出さない', () => {
  const out = build(mihon.ROWS);
  assert.deepEqual(['2027-01-16', '2027-01-17', '2027-01-18'].map((d) => at(out, d, 'R01')[8]), ['○', '○', '○'], '要望に bicycle');
  assert.equal(at(out, '2027-01-17', 'R02')[8], '○', 'プランにサイクリング');
  assert.equal(at(out, '2027-01-12', 'R01')[8], '');
  assert.equal(C.bike({ plan: '', requests: 'e-bike で行きます' }), true);
  assert.equal(C.bike({ plan: '', requests: 'ロードバイク2台を置きたい' }), true);
  assert.equal(C.bike({ plan: 'うみかぜサイクル応援', requests: '' }), true);
  assert.equal(C.bike({ plan: '素泊まり', requests: 'オートバイで行きます' }), false);
  assert.equal(C.bike({ plan: '', requests: '' }), false);
});

test('次に入る日: 今夜が空きの部屋だけ。14日より先の予約も見る。取消は見ない', () => {
  const out = build(mihon.ROWS);
  assert.equal(at(out, '2027-01-18', 'R09')[7], '2027-01-30');
  assert.equal(at(out, '2027-01-17', 'R04')[7], '2027-01-20', '1/18 からの取消の予約は見ない');
  assert.equal(at(out, '2027-01-18', 'R04')[2], '空き', '取消の予約は出さない');
  assert.equal(at(out, '2027-01-25', 'R01')[7], '', '先の予約がなければ空');
  assert.equal(at(out, '2027-01-16', 'R01')[7], '', '今夜泊まる部屋は空');
});

test('台帳の読めない行: 状態が確定でない・日付が読めない・部屋が分からない行は出さない。部屋番号が空でも部屋の名前で分かれば出す', () => {
  const rows = [
    row({ key: 'A#R1', roomId: 'R1', checkin: '2027-01-12', checkout: '2027-01-13', status: '保留' }),
    row({ key: 'B#R2', roomId: 'R2', checkin: '2027/1/12', checkout: '2027-01-13' }),
    row({ key: 'C#R99', roomId: 'R99', checkin: '2027-01-12', checkout: '2027-01-13' }),
    row({ key: 'D#', roomId: '', roomName: 'しおⅡ', checkin: '2027-01-12', checkout: '2027-01-13', adults: '３', children: '' })
  ];
  const out = build(rows);
  assert.deepEqual(out.values.slice(1, 10).map((r) => r[2]), ['空き', '空き', '空き', '空き', '空き', '入る', '空き', '空き', '空き']);
  assert.deepEqual(at(out, '2027-01-12', 'R06'), ['2027-01-12', '潮2', '入る', '', '大人3', '15:00', '', '', '', '', '', 'R06', 3, '']);
});

test('人数の欄が数字でないとき（「2名」など）は分からない物として扱う。大人0・子ども2は合計2', () => {
  const out = build([
    row({ key: 'A#R1', roomId: 'R1', checkin: '2027-01-12', checkout: '2027-01-13', adults: '2名' }),
    row({ key: 'B#R2', roomId: 'R2', checkin: '2027-01-12', checkout: '2027-01-13', adults: 0, children: 2 })
  ]);
  assert.deepEqual(at(out, '2027-01-12', 'R01').slice(4, 5).concat(at(out, '2027-01-12', 'R01').slice(12)), ['人数?', '', '']);
  assert.deepEqual(at(out, '2027-01-12', 'R02').slice(4, 5).concat(at(out, '2027-01-12', 'R02').slice(12)), ['大人0・子ども2', 2, '']);
});

test('日数と部屋: 日数を変えられる。部屋が増えても部屋ID は R10 の形。台帳の行は書き換えない', () => {
  const rows = mihon.ROWS.map((r) => Object.assign({}, r));
  const before = JSON.stringify(rows);
  const out = plain(C.build(rows, ROOMS.concat([{ id: 'R10', name: '新しい棟', order: 10 }]), '2027-01-12', { days: 3 }));
  assert.equal(out.values.length, 1 + 3 * 10);
  assert.equal(out.values[10][11], 'R10');
  assert.equal(JSON.stringify(rows), before, '台帳の行に何も足さない');
  // 設定の時刻がないとき、時刻の書いていない予約の「入る時刻」は空
  assert.equal(at(plain(C.build(mihon.ROWS, ROOMS, '2027-01-12', {})), '2027-01-14', 'R02')[5], '');
  // 台帳が空でも、部屋の数だけ「空き」の行が出る
  const empty = build([]);
  assert.equal(empty.values.length, 127);
  assert.ok(empty.values.slice(1).every((r) => r[2] === '空き' && r[7] === ''));
});
