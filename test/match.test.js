/**
 * 本物の分を流して突き合わせる骨組み（仮想試験運用 11/28）のテスト。
 * 宿研の一覧（CSV を取り込んだシート）の読み方・突き合わせ方と、過去のメールを台帳に書かずに読む試し。
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadGas, plain } = require('./load_gas.js');
const { readDummyMails } = require('../tools/bundle.js');
const { makeServices, installClock } = require('./fakes.js');
const ideal = require('./ideal_reads.js');

const core = loadGas({});
const ROOMS = core.YSheets.ROOM_DEFAULTS.map((r) => ({ id: r[0], name: r[1], aliases: r[2], capacity: r[3] }));
const INDEX = core.YRooms.buildIndex(ROOMS);

test('宿研の一覧: 列の名前を当てて読む（日付の書き方・泊数・部屋の別名・取消・読めない行）', () => {
  const vals = [
    ['予約番号', '予約経路', '宿泊者名', '到着日', '泊数', '部屋タイプ', '予約状態'],
    ['TN-1001', 'たびねこ予約', '（消してある）', '2026/12/5', '2', '暁棟', '予約'],
    ['SM-2001', 'そらまめ', '', '2026-12-06', '1泊', 'Asagiri', '予約'],
    ['', '電話', '', '20261207', '1', 'しおⅡ', 'キャンセル'],
    ['X-1', 'たびねこ予約', '', '2026/12/08', '1', '月見の間', '予約'],
    ['X-2', 'たびねこ予約', '', '日付なし', '1', '暁', '予約'],
    ['', '', '', '', '', '', '']
  ];
  const p = plain(core.YMatch.parseSheet(vals, ROOMS, INDEX, {}));
  assert.deepEqual(p.missing, []);
  assert.equal(p.rows.length, 3);
  assert.deepEqual(p.rows.map((r) => [r.roomId, r.checkin, r.checkout, r.cancelled]), [
    ['R1', '2026-12-05', '2026-12-07', false], ['R2', '2026-12-06', '2026-12-07', false], ['R6', '2026-12-07', '2026-12-08', true]]);
  assert.deepEqual(p.problems.map((x) => x.line), [5, 6]);
  assert.match(p.problems[0].why, /別名にない（月見の間）/);
  // 列が見つからなければ、どれが無いかを返す
  const miss = plain(core.YMatch.parseSheet([['名前', '金額'], ['a', 1]], ROOMS, INDEX, {}));
  assert.deepEqual(miss.missing, ['チェックイン日', 'チェックアウト日か泊数', '部屋']);
  // 列の名前を渡せばそれを使う
  const mp = plain(core.YMatch.parseSheet([['IN', 'OUT', '棟名'], ['2026/12/1', '2026/12/3', '蘭']], ROOMS, INDEX, { checkin: 'IN', checkout: 'OUT', room: '棟名' }));
  assert.equal(mp.rows[0].roomId, 'R7');
});

test('突き合わせ: 一致・日付違い（予約番号で組）・部屋違い・宿研では取消・台帳だけ・宿研だけ', () => {
  const L = [
    { key: 'TN-1#R1', numbers: 'TN-1001', status: '確定', roomId: 'R1', checkin: '2026-12-05', checkout: '2026-12-07', channel: 'たびねこ予約' },
    { key: 'SM-2#R2', numbers: 'SM-2001', status: '確定', roomId: 'R2', checkin: '2026-12-06', checkout: '2026-12-08', channel: 'そらまめ' },
    { key: 'TEL-1#R3', numbers: 'TEL-20261201-100000', status: '確定', roomId: 'R3', checkin: '2026-12-09', checkout: '2026-12-10', channel: '電話' },
    { key: 'YK-1#R4', numbers: 'YK-7001', status: '確定', roomId: 'R4', checkin: '2026-12-10', checkout: '2026-12-11', channel: 'ゆけむり' },
    { key: 'KM-1#R5', numbers: 'KM-5001', status: '確定', roomId: 'R5', checkin: '2026-12-12', checkout: '2026-12-13', channel: 'ねこのて' },
    { key: 'OLD#R6', numbers: 'TN-9', status: '取消', roomId: 'R6', checkin: '2026-12-05', checkout: '2026-12-06', channel: 'たびねこ予約' }
  ];
  const S = [
    { line: 2, roomId: 'R1', checkin: '2026-12-05', checkout: '2026-12-07', cancelled: false, number: 'TN-1001', channel: 'たびねこ予約' },
    { line: 3, roomId: 'R2', checkin: '2026-12-06', checkout: '2026-12-07', cancelled: false, number: 'SM-2001', channel: 'そらまめ' },
    { line: 4, roomId: 'R4', checkin: '2026-12-10', checkout: '2026-12-11', cancelled: true, number: 'YK-7001', channel: 'ゆけむり' },
    { line: 5, roomId: 'R8', checkin: '2026-12-12', checkout: '2026-12-13', cancelled: false, number: '', channel: 'ねこのて' },
    { line: 6, roomId: 'R9', checkin: '2026-12-11', checkout: '2026-12-12', cancelled: false, number: 'SW-1', channel: 'StayWagon' }
  ];
  const r = plain(core.YMatch.compare(L, S));
  assert.equal(r.matched, 1);
  assert.deepEqual(r.pairs.map((p) => [p.type, p.ledger.key, p.sheet.line, p.by]), [['日付が違う', 'SM-2#R2', 3, '予約番号'], ['部屋が違う', 'KM-1#R5', 5, '部屋と日付']]);
  assert.deepEqual(r.cancelMismatch.map((p) => p.ledger.key), ['YK-1#R4']);
  assert.deepEqual(r.onlyLedger.map((x) => [x.key, x.direct]), [['TEL-1#R3', true]]);
  assert.deepEqual(r.onlySheet.map((x) => x.line), [6]);
  const lines = plain(core.YMatch.summaryLines(r, []));
  assert.ok(lines.some((l) => l === '一致: 1件'));
  assert.ok(lines.some((l) => /台帳だけにある: 1件（うち電話・FAX・メール 1件）/.test(l)));
  assert.ok(lines.every((l) => !/TN-1001|様/.test(l)), '件数の言い方に予約番号や名前を出さない');
});

test('過去のメールで試す: 台帳・要確認・カレンダー・知らせのメールには何も書かず、試しの台帳と1通ずつの結果だけを残す。続きから読める。「突き合わせ用」フォルダの一覧と突き合わせる（予約日で絞る。12/9）', () => {
  const jst = (s) => { const [d, t] = s.split(' '); const [y, m, dd] = d.split('-').map(Number); const [hh, mi] = t.split(':').map(Number); return Date.UTC(y, m - 1, dd, hh - 9, mi); };
  const mails = readDummyMails().map((m) => Object.assign({}, m, { id: m.file, date: jst(m.date) }));
  const readsBySubject = {};
  mails.forEach((m) => { if (ideal.reads[m.file]) readsBySubject[m.subject] = ideal.reads[m.file]; });
  let now = jst('2026-11-20 10:00');
  const svc = makeServices({ clock: () => now, mails: mails.filter((m) => m.date < now), readsBySubject });
  const ctx = loadGas(svc.globals);
  installClock(ctx, () => now);
  ctx.YSheets.ensureAll('owner@example.com');
  ctx.YSheets.setSetting('予約カレンダーID', 'cal-1');
  ctx.YGemini.setApiKey('test-key');
  const ledgerBefore = svc.ss.getSheetByName('台帳').table().length;
  // 1回目はすぐ止める（読みきれない）→ 2回目で続きから
  const r1 = plain(ctx.YMatchGas.tryPast(60, -1));
  assert.equal(r1.read, 0);
  assert.ok(r1.remaining > 0);
  const r2 = plain(ctx.YMatchGas.tryPast(60, 60000));
  assert.equal(r2.remaining, 0);
  assert.equal(r2.read, 23);
  // 公式サイトの「施設名：見本の宿 離れ・蘭」の予約は、施設名だけでは部屋を決めないので【要確認】（11/28）
  assert.equal(r2.counts['済み'], 14);
  assert.equal(r2.counts['要確認'], 7);
  assert.equal(r2.counts['読み飛ばし'], 1);
  assert.equal(r2.counts['対象外'], 1);
  assert.equal(svc.ss.getSheetByName('台帳').table().length, ledgerBefore, '台帳には書かない');
  assert.equal(svc.ss.getSheetByName('要確認').table().length, 0, '要確認には書かない');
  assert.equal(svc.calendar.live().length, 0, 'カレンダーには書かない');
  assert.equal(svc.gmail.sent.length, 0, '知らせのメールは送らない');
  assert.equal(svc.ss.getSheetByName('試しの読み込み').table().length, 23);
  assert.ok(svc.ss.getSheetByName('試しの台帳').hidden);
  const tryRows = plain(ctx.YMatchGas.readTryLedger()).filter((r) => r.status === '確定');
  assert.equal(tryRows.length, 11);
  // 3回目は読むものがない
  assert.equal(plain(ctx.YMatchGas.tryPast(60, 60000)).read, 0);
  // 試しのはじめ（読み始めた時刻）を残す。1日あとに続きを押しても、早い方のまま（12/9）
  const tryFrom = now - 60 * 24 * 3600 * 1000;
  assert.equal(Number(svc.script.TRY_FROM), tryFrom);
  now += 24 * 3600 * 1000;
  plain(ctx.YMatchGas.tryPast(60, 60000));
  assert.equal(Number(svc.script.TRY_FROM), tryFrom);
  // 宿研の一覧（架空の形）を「突き合わせ用」フォルダに入れる（シートには取り込まない）:
  // 試しの台帳のうち1件は日付違い、1件は宿研にない、宿研だけの1件を足す。試しのはじめより前に受けた予約は比べない
  const head = ['予約番号', '経路', '到着日', '泊数', '部屋タイプ', '状態', '予約日'];
  const body = tryRows.map((r, i) => [String(r.numbers).split(' / ')[0], r.channel, r.checkin.replace(/-/g, '/'), String(ctx.YDates.diffDays(r.checkin, r.checkout)), r.roomName, '予約',
    i % 2 ? '2026/11/18 12:00' : '2026/10/01 10:00']);
  body[0][3] = String(Number(body[0][3]) + 1);
  body.splice(2, 1);  // 範囲の中の1件を宿研の一覧から外す（台帳だけにある）
  body.push(['', '電話', '2027/01/20', '1', 'ひなた', '予約', '2026/11/19 12:00']);
  body.push(['OLD-9001', 'たびねこ予約', '2026/12/24', '1', '暁', '予約', '2026/09/01 09:00']);
  const cell = (v) => (/[",\r\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v));
  const csv = [head].concat(body).map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
  const fo = plain(ctx.YSalesGas.ensureFolders());
  assert.ok(fo.matchId);
  svc.drive.add({ name: '予約一覧_突き合わせ.csv', parents: [fo.matchId], content: csv });
  const cmp = plain(ctx.YMatchGas.compareFolder(true));
  assert.equal(cmp.ok, true, (cmp.missing || []).join(','));
  assert.equal(cmp.res.matched, 9);
  assert.equal(cmp.res.pairs.length, 1);
  assert.equal(cmp.res.onlyLedger.length, 1);
  assert.equal(cmp.res.onlySheet.length, 1);
  assert.equal(cmp.res.onlySheet[0].direct, true);
  assert.ok(cmp.lines.includes('予約日が 2026-09-21 10:00 より前の 1行は比べていません（試しのはじめより前に受けた予約）'), cmp.lines.join('\n'));
  assert.equal(svc.ss.getSheetByName('宿研の一覧'), null, 'シートに取り込まない');
  const out = svc.ss.getSheetByName('突き合わせ').data;
  assert.ok(out.some((r) => r[0] === '一致: 9件'));
  const diff = out.find((r) => r[0] === '日付が違う');
  assert.ok(diff && diff[3] === '予約一覧_突き合わせ.csv の2行目', 'どの一覧の何行目か');
  assert.ok(out.every((r) => r.every((c) => !/OLD-9001|2026\/11\/1[89] 12:00/.test(String(c)))), '比べなかった行と一覧のセルの中身は書かない');
  // いまの台帳（空）と比べると、初期設定の24時間前より後に受けた宿研の分が「宿研だけ」
  svc.script.SETUP_AT = String(jst('2026-11-19 09:00'));
  const cmp2 = plain(ctx.YMatchGas.compareFolder(false));
  assert.equal(cmp2.res.matched, 0);
  assert.equal(cmp2.res.onlySheet.length, 6, '予約日 2026/11/18 12:00 の5件と電話の1件');
  assert.ok(cmp2.lines.includes('予約日が 2026-11-18 09:00 より前の 6行は比べていません（初期設定の24時間前より前に受けた予約）'), cmp2.lines.join('\n'));
});

test('宿研の一覧（実物の見出し 11/28）: 「客室」は部屋の数（1室）なので、部屋は「部屋タイプ」の列で読む。チェックアウトは泊数から', () => {
  const H = ['予約番号', '宿泊者氏名', '宿泊者住所', '宿泊者電話番号', '状態', 'チェックイン日', 'サイト', '泊数', '合計人数', '大人人数', '小人人数', '客室',
    '支払方法', '宿泊支払額', 'ポイント / クーポン総利用額', '合計支払金額', 'プラン', '部屋タイプ', '予約日', '更新日'];
  // 中身は架空（形だけ写した）
  const row = (st, ci, site, n, room) => ['', '', '', '', st, ci, site, n, '4名', '4名', '', '1室', '現地払い', '50,000', '', '50,000', '【素泊まり】架空のプラン', room, '2026/1/1 10:00', ''];
  const vals = [H,
    row('予約', '2026/12/18', '楽天トラベル', '1泊', '【若草】庭の木立をながめる静かな二間＜一棟貸し＞'),
    row('キャンセル', '2026/12/20', '一休', '2泊', '【若草】庭の木立をながめる静かな二間＜一棟貸し＞（一棟貸し）'),
    row('予約', '2026/12/22', 'じゃらん', '1泊', '【しお】<1日2棟>入り江をのぞむ石造りの静かな離れ')];
  const p = plain(core.YMatch.parseSheet(vals, ROOMS, INDEX, {}));
  assert.equal(p.columns.room, 17);
  assert.deepEqual(p.rows.map((r) => [r.roomId, r.checkin, r.checkout, r.cancelled, r.channel]), [
    ['R3', '2026-12-18', '2026-12-19', false, '楽天トラベル'], ['R3', '2026-12-20', '2026-12-22', true, '一休'], [null, '2026-12-22', '2026-12-23', false, 'じゃらん']]);
  // しおはⅠかⅡか書いていないので、組（しおⅠかしおⅡ）として読む。台帳のしおⅠ・しおⅡのどちらの行とも比べる（12/1）
  assert.deepEqual(p.rows[2].group, ['R5', 'R6']);
  assert.equal(p.problems.length, 0);
});

test('宿研の一覧: 何本もの CSV をつないで同じ予約が2回あれば1つにする。中身が違えば更新日の新しい行。番号なしは1つにしない（実物 11/28）。番号が同じなら部屋が違っても1つ（12/9）', () => {
  const H = ['予約番号', '状態', 'チェックイン日', 'サイト', '泊数', '客室', '部屋タイプ', '予約日', '更新日'];
  // 中身は架空
  const vals = [H,
    ['RY-0001', '予約', '2026/12/5', '楽天トラベル', '1泊', '1室', '【若草】一棟貸し', '2026/10/1 10:00', ''],
    ['IK-0002', '予約', '2026/12/6', '一休', '2泊', '1室', '【暁】一棟貸し', '2026/10/2 09:00', ''],
    ['RY-0001', '予約', '2026/12/5', '楽天トラベル', '1泊', '1室', '【若草】一棟貸し', '2026/10/1 10:00', ''],             // 4行目: 2行目とまったく同じ（ファイルの重なり）
    ['IK-0002', 'キャンセル', '2026/12/6', '一休', '2泊', '1室', '【暁】一棟貸し', '2026/10/2 09:00', '2026/10/20 18:30'], // 5行目: 3行目があとで取消になった
    ['BK-0003', '予約', '2026/12/7', 'Booking.com', '1泊', '1室', '【雫】', '2026/10/3', ''],
    ['BK-0003', '予約', '2026/12/7', 'Booking.com', '1泊', '1室', '【朝霧】', '2026/10/3', ''],                     // 7行目: 番号が同じで部屋が違う（部屋を変えた予約の前と後。宿研の一覧は1予約1行で、2部屋は「客室 2室」と出る。12/9）
    ['', '予約', '2026/12/8', 'じゃらん', '1泊', '1室', '【しお】<1日2棟>', '2026/10/4', ''],
    ['', '予約', '2026/12/8', 'じゃらん', '1泊', '1室', '【しお】<1日2棟>', '2026/10/4', '']                       // 9行目: 番号なしは1つにしない（しおは同じ日に2組ある）
  ];
  const p = plain(core.YMatch.parseSheet(vals, ROOMS, INDEX, {}));
  assert.equal(p.columns.updated, 8);
  assert.deepEqual(p.rows.map((r) => [r.line, r.roomId, r.checkin, r.cancelled]), [
    [2, 'R3', '2026-12-05', false], [5, 'R1', '2026-12-06', true], [7, 'R2', '2026-12-07', false],
    [8, null, '2026-12-08', false], [9, null, '2026-12-08', false]]);
  assert.deepEqual(p.duplicates, [{ line: 4, keptLine: 2, same: true, byUpdated: false }, { line: 3, keptLine: 5, same: false, byUpdated: true },
    { line: 6, keptLine: 7, same: false, byUpdated: false }], '部屋を変えた予約は、あとの行の部屋で1件');
  assert.deepEqual(p.problems.map((x) => x.line), [], 'しおの2行は組として読む（番号なしは1つにしない。しおは同じ日に2組ある）');
  // 更新日がなければ、あとの行を使う
  const noStamp = vals.map((r) => r.slice(0, 8));
  const q = plain(core.YMatch.parseSheet(noStamp, ROOMS, INDEX, {}));
  assert.deepEqual(q.duplicates.filter((d) => !d.same).map((d) => [d.line, d.keptLine, d.byUpdated]), [[3, 5, false], [6, 7, false]]);
  // 件数の言い方に出す（宿研だけに数えない）
  const res = plain(core.YMatch.compare([], p.rows));
  assert.equal(res.onlySheet.length, 4);
  // しおの行（ⅠかⅡか書いていない）は、台帳のしおⅠ・しおⅡのどちらの行とも一致する。組でない部屋とは一致しない（12/1）
  const L = (key, roomId) => ({ key, status: '確定', roomId, checkin: '2026-12-08', checkout: '2026-12-09', channel: 'じゃらん', numbers: '' });
  const shio = plain(core.YMatch.compare([L('J1#R6', 'R6'), L('J2#R5', 'R5')], p.rows.filter((r) => r.group)));
  assert.deepEqual([shio.matched, shio.onlySheet.length, shio.onlyLedger.length], [2, 0, 0]);
  const other = plain(core.YMatch.compare([L('J3#R1', 'R1')], p.rows.filter((r) => r.group)));
  assert.equal(other.matched, 0);
  assert.deepEqual(other.pairs.map((x) => x.type), ['部屋が違う'], '同じ日付・違う部屋として組にする');
  const lines = plain(core.YMatch.summaryLines(res, p.problems, p.duplicates));
  assert.ok(lines.includes('宿研の一覧で同じ予約が2回出てきた行: 3行（1つにして比べた。うち中身が違うもの 2行）'));
});

test('宿研の一覧: 泊数の列がなければ「宿泊者氏名」を泊数にしない・泊数は最初の数だけ（「1泊2日」は1泊）・2棟に当たる行は「2棟以上」・番号が同じでもサイトが違えば別（12/9）', () => {
  // 中身は架空
  const head = ['予約番号', '宿泊者氏名', '状態', 'チェックイン日', 'サイト', '部屋タイプ'];
  const miss = plain(core.YMatch.parseSheet([head, ['RY-1', '試験 花子', '予約', '2026/12/5', '楽天トラベル', '【暁】']], ROOMS, INDEX, {}));
  assert.deepEqual(miss.missing, ['チェックアウト日か泊数'], '部分一致の「泊」で「宿泊者氏名」の列に当てない');
  assert.equal(miss.columns.nights, undefined);
  // 「泊数（予定）」のような言葉を含むだけの列も泊数にしない。お名前の列は、部分一致ではどの項目にも当てない
  const loose = plain(core.YMatch.columns(['チェックイン日（予定）', '泊数（予定）', '宿泊者氏名（サイト）', '部屋タイプ'], {}));
  assert.deepEqual([loose.checkin, loose.nights, loose.channel, loose.room], [0, undefined, undefined, 3]);
  const H = ['予約番号', '状態', 'チェックイン日', 'サイト', '泊数', '部屋タイプ'];
  const p = plain(core.YMatch.parseSheet([H,
    ['RY-0101', '予約', '2026/12/5', '楽天トラベル', '1泊2日', '【暁】一棟貸し'],
    ['IK-0102', '予約', '2026/12/6', '一休', '２泊３日', '【朝霧】'],
    ['JL-0103', '予約', '2026/12/7', 'じゃらん', '1泊', '【若草】【暁】'],
    ['JL-0104', '予約', '2026/12/8', 'じゃらん', '1泊', '月見の間'],
    ['AB-0105', '予約', '2026/12/9', '楽天トラベル', '1', '【雫】'],
    ['AB-0105', '予約', '2026/12/9', '一休', '1', '【蘭】']
  ], ROOMS, INDEX, {}));
  assert.deepEqual(p.rows.map((r) => [r.line, r.roomId, r.checkin, r.checkout]), [
    [2, 'R1', '2026-12-05', '2026-12-06'], [3, 'R2', '2026-12-06', '2026-12-08'], [6, 'R4', '2026-12-09', '2026-12-10'], [7, 'R7', '2026-12-09', '2026-12-10']]);
  assert.deepEqual(p.problems, [{ line: 4, why: '部屋の名前が2棟以上に当たる（【若草】【暁】）' }, { line: 5, why: '部屋の名前が別名にない（月見の間）' }]);
  assert.deepEqual(p.duplicates, [], '番号が同じでもサイトが違えば別の予約');
});

// ---- 12/9 の見直しの指摘（中身はすべて架空。本物の一覧からは写していない） ----

// 宿研の一覧の見出し（20列。形だけ写した。test/sales.test.js と同じ）
const YH = ['予約番号', '宿泊者氏名', '宿泊者住所', '宿泊者電話番号', '状態', 'チェックイン日', 'サイト', '泊数', '合計人数', '大人人数', '小人人数', '客室',
  '支払方法', '宿泊支払額', 'ポイント / クーポン総利用額', '合計支払金額', 'プラン', '部屋タイプ', '予約日', '更新日'];
/** 宿研の一覧の1行（o で変える） */
function yrow(o) {
  const d = Object.assign({ no: 'RK-3001', name: '', addr: '', tel: '', st: '予約', ci: '2026/12/05', site: '楽天トラベル', n: '1泊', rooms: '1室', plan: '架空のプラン',
    rt: '【暁】一棟貸し', upd: '' }, o);
  return [d.no, d.name, d.addr, d.tel, d.st, d.ci, d.site, d.n, '2名', '2名', '', d.rooms, '現地払い', '30000', '', '30000', d.plan, d.rt, '2026/10/01 10:00', d.upd];
}
/** 引用符を付けずに書いた CSV（セルの中の「"」もそのまま書く） */
const rawCsv = (rows) => [YH].concat(rows).map((r) => r.join(',')).join('\r\n') + '\r\n';
/** CSV を YSales.parseTable で読んで、引用符の崩れ（odd）も渡す（フォルダの一覧から読むときの形） */
const parseCsvSheet = (text) => { const t = core.YSales.parseTable(text); return plain(core.YMatch.parseSheet(t.rows, ROOMS, INDEX, {}, t.odd)); };
const PERSONAL = /試験|花子|次郎|架空県|000-3333|RK-300[2-9]/;

test('突き合わせの読めない行: 引用符が閉じずに次の行を飲み込んだ行は「列の数が違います」。部屋の欄も飲み込んだ行のお名前・電話も、知らせの文に出さない（12/9 見直し）', () => {
  // 見直しで試した形: 1行目の部屋タイプの引用符が閉じていない。2行目の予約番号・お名前・住所・電話まで1行に飲み込む
  const person = { no: 'RK-3002', name: '試験 花子', addr: '架空県架空市1-2-3', tel: '000-3333-4444', ci: '2026/12/06', rt: '【朝霧】' };
  const text = rawCsv([yrow({ rt: '"【暁】一棟貸し' }), yrow(person)]);
  // シートの値と同じ渡し方（odd なし）でも、CSV の odd を渡しても同じ
  for (const p of [plain(core.YMatch.parseSheet(core.YSales.parseCsv(text), ROOMS, INDEX, {})), parseCsvSheet(text)]) {
    assert.deepEqual(p.problems, [{ line: 2, why: '列の数が違います（この行から2行分）', count: 2 }]);
    assert.deepEqual(p.rows, []);
    const lines = plain(core.YMatch.summaryLines(core.YMatch.compare([], p.rows), p.problems, p.duplicates));
    assert.ok(lines.includes('宿研の一覧で読めなかった行: 2件'), lines.join('\n'));
    assert.doesNotMatch(JSON.stringify([p.problems, lines]), PERSONAL);
  }
  // 飲み込みが同じ列の引用符で止まり、列の数がたまたま見出しと同じになった行も読まない（CSV の odd を渡したとき）。そのあとの行は読む
  const q = parseCsvSheet(rawCsv([yrow({ plan: '"早割' }), yrow(Object.assign({}, person, { no: 'RK-3003' })), yrow({ no: 'RK-3004', ci: '2026/12/07', plan: '"架空のプラン"' }),
    yrow({ no: 'RK-3005', ci: '2026/12/08', rt: '【若草】' })]));
  assert.deepEqual(q.problems, [{ line: 2, why: '列の数が違います（この行から3行分）', count: 3 }]);
  assert.deepEqual(q.rows.map((r) => [r.roomId, r.checkin, r.number]), [['R3', '2026-12-08', 'RK-3005']]);
  assert.doesNotMatch(JSON.stringify(q.problems), PERSONAL);
  // 見出しより列の多い行（住所の「,」で1列ずれた行）も「列の数が違います」。終わりの空欄だけ違う行（最後の「,」がない・余分な「,」）は読む
  const shifted = yrow(Object.assign({}, person, { no: 'RK-3006', upd: '2026/11/01 10:00' }));
  shifted.splice(3, 0, '1-2-3');
  const trail = parseCsvSheet(rawCsv([shifted, yrow({ no: 'RK-3007', ci: '2026/12/09' }).slice(0, 19), yrow({ no: 'RK-3008', ci: '2026/12/10' }).concat([''])]));
  assert.deepEqual(trail.problems, [{ line: 2, why: '列の数が違います', count: 1 }]);
  assert.deepEqual(trail.rows.map((r) => [r.line, r.checkin]), [[3, '2026-12-09'], [4, '2026-12-10']]);
  assert.doesNotMatch(JSON.stringify(trail.problems), PERSONAL);
  // シートの値（どの行も同じ幅。見出しの右に空の列がある）は今までどおり読む
  const sheet = plain(core.YMatch.parseSheet([['予約番号', 'チェックイン日', '泊数', '部屋タイプ', ''], ['RK-3009', '2026/12/11', '1', '【蘭】', '']], ROOMS, INDEX, {}));
  assert.deepEqual([sheet.problems, sheet.rows.map((r) => r.roomId)], [[], ['R7']]);
});

test('突き合わせの読めない行: 部屋の欄は1行目だけを、メールアドレスと長い数字を伏せて30字までにして書く（別名を足せるように。12/9 見直し）', () => {
  const long = 'とても長い部屋の名前'.repeat(5);
  const p = plain(core.YMatch.parseSheet([['予約番号', 'チェックイン日', '泊数', '部屋タイプ'],
    ['RK-3010', '2026/12/09', '1', '月見の間 000-3333-4444 shiken@example.jp'],
    ['RK-3011', '2026/12/10', '1', '月見の間\n試験 次郎'],
    ['RK-3012', '2026/12/11', '1', long],
    ['RK-3013', '2026/12/12', '1', '【若草】【暁】 0003333444455']
  ], ROOMS, INDEX, {}));
  assert.deepEqual(p.problems.map((x) => x.why), ['部屋の名前が別名にない（月見の間 （数字） （アドレス））', '部屋の名前が別名にない（月見の間）',
    '部屋の名前が別名にない（' + long.slice(0, 30) + '）', '部屋の名前が2棟以上に当たる（【若草】【暁】 （数字））']);
  assert.doesNotMatch(JSON.stringify(p.problems), /試験|次郎|example|000-3333|0003333/);
});

test('突き合わせ: 宿研の「客室 2室」の行は、部屋の数だけ台帳の行と当てる（台帳は1部屋1行）。読めない客室の数は読めない行。「客室」が部屋の名前の一覧では数を読まない（12/9 見直し）', () => {
  const H = ['予約番号', '状態', 'チェックイン日', 'サイト', '泊数', '客室', '部屋タイプ', '更新日'];
  const p = plain(core.YMatch.parseSheet([H,
    ['JL-40001', '予約', '2026/12/05', 'じゃらん', '1泊', '2室', '【しお】<1日2棟>', ''],
    ['BK-40002', '予約', '2026/12/06', 'Booking.com', '1泊', '2室', '1ベッドルーム ハウス', ''],
    ['RK-40003', '予約', '2026/12/07', '楽天トラベル', '1泊', '２室', '【若草】一棟貸し', ''],
    ['IK-40004', '予約', '2026/12/08', '一休', '1泊', '20261108', '【蘭】', ''],
    ['IK-40005', '予約', '2026/12/09', '一休', '1泊', '', '【桐】', '']
  ], ROOMS, INDEX, {}));
  assert.equal(p.columns.roomCount, 5);
  assert.equal(p.columns.room, 6);
  assert.deepEqual(p.rows.map((r) => [r.line, r.roomCount]), [[2, 2], [3, 2], [4, 2], [6, 1]]);
  assert.deepEqual(p.problems, [{ line: 5, why: '客室の数が読めない' }]);
  const L = (key, roomId, ci, ch, num) => ({ key, status: '確定', roomId, checkin: ci, checkout: core.YDates.addDays(ci, 1), channel: ch, numbers: num });
  const ledger = [L('JL-1#R5', 'R5', '2026-12-05', 'じゃらん', 'JL-40001'), L('JL-1#R6', 'R6', '2026-12-05', 'じゃらん', 'JL-40001'),
    L('BK-2#R4', 'R4', '2026-12-06', 'Booking.com', 'BK-40002'), L('BK-2#R5', 'R5', '2026-12-06', 'Booking.com', 'BK-40002'),
    L('RK-3#R3', 'R3', '2026-12-07', '楽天トラベル', 'RK-40003'), L('IK-5#R8', 'R8', '2026-12-09', '一休', 'IK-40005')];
  const res = plain(core.YMatch.compare(ledger, p.rows));
  // しお2室は しおⅠ・しおⅡ の2行とも一致。「1ベッドルーム ハウス」2室の雫は「台帳だけにある」でなく、予約番号で組にして「部屋が違う」
  // 若草2室（部屋の数が合わない）は、台帳にない1室分が「宿研だけにある」
  assert.equal(res.matched, 5);
  assert.deepEqual(res.pairs.map((x) => [x.type, x.ledger.key, x.sheet.line, x.by]), [['部屋が違う', 'BK-2#R4', 3, '予約番号']]);
  assert.deepEqual([res.onlyLedger.map((x) => x.key), res.onlySheet.map((x) => x.line)], [[], [4]]);
  const lines = plain(core.YMatch.summaryLines(res, p.problems, p.duplicates));
  assert.ok(lines.includes('宿研だけにある（読み落としの候補）: 1件（うち電話・FAX・メールなど 0件）'), lines.join('\n'));
  assert.ok(lines.includes('宿研の一覧で読めなかった行: 1件'));
  // 取消の2室は、台帳に残った2行とも「宿研では取消・台帳では確定」
  const cx = plain(core.YMatch.parseSheet([H, ['JL-40001', 'キャンセル', '2026/12/05', 'じゃらん', '1泊', '2室', '【しお】<1日2棟>', '']], ROOMS, INDEX, {}));
  assert.deepEqual(plain(core.YMatch.compare(ledger.slice(0, 2), cx.rows, '2026-12-01', '2027-01-01')).cancelMismatch.map((x) => x.ledger.key), ['JL-1#R5', 'JL-1#R6']);
  // 同じ番号で部屋の数が変わった行は中身が違う（更新日の新しい行を使う）
  const ch = plain(core.YMatch.parseSheet([H,
    ['JL-40007', '予約', '2026/12/12', 'じゃらん', '1泊', '2室', '【しお】<1日2棟>', ''],
    ['JL-40007', '予約変更', '2026/12/12', 'じゃらん', '1泊', '1室', '【しお】<1日2棟>', '2026/11/20 10:00']
  ], ROOMS, INDEX, {}));
  assert.deepEqual(ch.rows.map((r) => [r.line, r.roomCount]), [[3, 1]]);
  assert.deepEqual(ch.duplicates, [{ line: 2, keptLine: 3, same: false, byUpdated: true }]);
  // 「客室」の列を部屋の名前に使う一覧（部屋タイプの列がない）では、部屋の数は読まない
  const named = plain(core.YMatch.parseSheet([['予約番号', 'チェックイン日', '泊数', '客室'], ['RK-40008', '2026/12/10', '1', '暁棟']], ROOMS, INDEX, {}));
  assert.deepEqual([named.columns.room, named.columns.roomCount, named.rows.map((r) => [r.roomId, r.roomCount])], [3, undefined, [['R1', 1]]]);
  // 客室の列がない一覧は今までどおり1部屋
  assert.equal(plain(core.YMatch.parseSheet([['チェックイン日', '泊数', '部屋タイプ'], ['2026/12/10', '1', '【暁】']], ROOMS, INDEX, {})).rows[0].roomCount, 1);
});

test('突き合わせ: 宿研の一覧の Booking.com の部屋タイプは、初めの値の「部屋」シートの別名（ぴったりだけの名前）で読む。「ヴィラ」は雫・「1 ベッドルーム ハウス」はしおの組で比べる（12/9）', () => {
  // 中身は架空。一覧には宛名がないので、メールのような「棟の名前があるか」の止めはない（台帳と比べるだけで、台帳には書かない）
  const bk = (o) => yrow(Object.assign({ site: 'Booking.com' }, o));
  const vals = [YH,
    bk({ no: 'BK-50001', ci: '2026/12/05', rt: 'ヴィラ' }),
    bk({ no: 'BK-50002', ci: '2026/12/06', n: '2泊', rt: '1 ベッドルーム ハウス' }),
    bk({ no: 'BK-50003', ci: '2026/12/09', rt: 'スタンダード　ヴィラ' }),   // 宿泊台帳に写した書き方（全角の空白）
    bk({ no: 'BK-50004', ci: '2026/12/10', rt: 'スーペリア　ヴィラ' }),
    bk({ no: 'BK-50005', ci: '2026/12/11', rt: 'デラックス ヴィラ' }),
    bk({ no: 'BK-50006', ci: '2026/12/12', rt: 'ヴィラ（禁煙）' }),
    bk({ no: 'BK-50007', ci: '2026/12/13', rt: 'プレミアム ヴィラ' }),
    bk({ no: 'BK-50008', ci: '2026/12/14', rt: '3ベッドルーム ハウス' })
  ];
  const p = plain(core.YMatch.parseSheet(vals, ROOMS, INDEX, {}));
  assert.deepEqual(p.rows.map((r) => [r.line, r.roomId, r.group, r.checkin, r.checkout]), [
    [2, 'R4', null, '2026-12-05', '2026-12-06'], [3, null, ['R5', 'R6'], '2026-12-06', '2026-12-08'],
    [4, 'R2', null, '2026-12-09', '2026-12-10'], [5, 'R3', null, '2026-12-10', '2026-12-11'], [6, 'R1', null, '2026-12-11', '2026-12-12']]);
  // ぴったりでない名前は部分一致で当てず、今までどおり読めない行（別名に足せば読む）
  assert.deepEqual(p.problems, [{ line: 7, why: '部屋の名前が別名にない（ヴィラ（禁煙））' }, { line: 8, why: '部屋の名前が別名にない（プレミアム ヴィラ）' },
    { line: 9, why: '部屋の名前が別名にない（3ベッドルーム ハウス）' }]);
  // フォルダの一覧（CSV）から読んでも同じ
  const q = parseCsvSheet(rawCsv(vals.slice(1)));
  assert.deepEqual([q.rows, q.problems], [p.rows, p.problems]);
  const L = (key, roomId, ci, n, num) => ({ key, status: '確定', roomId, checkin: ci, checkout: core.YDates.addDays(ci, n), channel: 'Booking.com', numbers: num });
  // 「ヴィラ」は雫の行と一致。「1 ベッドルーム ハウス」はⅠかⅡか書いていないので、しおⅠ・しおⅡのどちらの行とも一致する
  const two = p.rows.slice(0, 2);
  for (const shio of ['R5', 'R6']) {
    const res = plain(core.YMatch.compare([L('BK-1#R4', 'R4', '2026-12-05', 1, 'BK-50001'), L('BK-2#' + shio, shio, '2026-12-06', 2, 'BK-50002')], two));
    assert.deepEqual([res.matched, res.pairs.length, res.onlyLedger.length, res.onlySheet.length], [2, 0, 0, 0], shio);
  }
  // 台帳がほかの棟なら一致にしない（「ヴィラ」を朝霧・「1 ベッドルーム ハウス」を雫に入れた台帳）。予約番号で組にして「部屋が違う」
  const wrong = plain(core.YMatch.compare([L('BK-1#R2', 'R2', '2026-12-05', 1, 'BK-50001'), L('BK-2#R4', 'R4', '2026-12-06', 2, 'BK-50002')], two));
  assert.equal(wrong.matched, 0);
  assert.deepEqual(wrong.pairs.map((x) => [x.type, x.ledger.key, x.sheet.line, x.by]), [['部屋が違う', 'BK-1#R2', 2, '予約番号'], ['部屋が違う', 'BK-2#R4', 3, '予約番号']]);
  // 5棟の台帳と比べると全部一致。読めなかった行は件数だけ出す
  const all = plain(core.YMatch.compare([L('BK-1#R4', 'R4', '2026-12-05', 1, 'BK-50001'), L('BK-2#R5', 'R5', '2026-12-06', 2, 'BK-50002'),
    L('BK-3#R2', 'R2', '2026-12-09', 1, 'BK-50003'), L('BK-4#R3', 'R3', '2026-12-10', 1, 'BK-50004'), L('BK-5#R1', 'R1', '2026-12-11', 1, 'BK-50005')], p.rows));
  assert.deepEqual([all.matched, all.pairs.length, all.onlyLedger.length, all.onlySheet.length], [5, 0, 0, 0]);
  const lines = plain(core.YMatch.summaryLines(all, p.problems, p.duplicates));
  assert.ok(lines.includes('一致: 5件') && lines.includes('宿研の一覧で読めなかった行: 3件'), lines.join('\n'));
});
