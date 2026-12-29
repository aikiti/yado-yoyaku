/**
 * 中身（GAS の機能を使わない部分）のテスト。ネットにはつながない。
 *   node --test test/
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadGas, plain } = require('./load_gas.js');
const { readDummyMails } = require('../tools/bundle.js');
const { reads, A, D, R } = require('./ideal_reads.js');

const ctx = loadGas({});
const ROOMS = ctx.YSheets.ROOM_DEFAULTS.map((r) => ({ id: r[0], name: r[1], aliases: r[2], capacity: r[3], color: r[4], order: r[5], hex: r[6] }));
const INDEX = ctx.YRooms.buildIndex(ROOMS);
const CHECK_CTX = { rooms: ROOMS, roomIndex: INDEX, defaultCheckinTime: '15:00' };
const MAILS = readDummyMails();

function mailFor(file) {
  const d = MAILS.find((m) => m.file === file);
  const html = /html/i.test(d.contentType);
  const body = ctx.YSchema.chooseBody(html ? '' : d.body, html ? d.body : '');
  return { id: file, subject: d.subject, from: d.from, body: ctx.YSchema.maskBody(body), receivedAt: d.date, receivedYmd: d.date.slice(0, 10) };
}
function interpret(file, ai) {
  return plain(ctx.YCheck.interpret(ctx.YSchema.sanitize(ai || reads[file], ROOMS.map((r) => r.id)), mailFor(file), CHECK_CTX));
}
function interpretMail(mail, ai) {
  return plain(ctx.YCheck.interpret(ctx.YSchema.sanitize(ai, ROOMS.map((r) => r.id)), mail, CHECK_CTX));
}

// ---- 日付 ----
test('日付の計算（年またぎ・うるう日・曜日）', () => {
  const Y = ctx.YDates;
  assert.equal(Y.addDays('2026-12-30', 3), '2027-01-02');
  assert.equal(Y.addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(Y.diffDays('2026-12-30', '2027-01-02'), 3);
  assert.equal(Y.weekday('2027-01-10'), 0);
  assert.equal(Y.weekdayJa('2026-12-05'), '土');
  assert.equal(Y.isYmd('2027-02-29'), false);
  assert.equal(Y.inferYear(1, 10, '2026-11-16'), 2027);
  assert.equal(Y.inferYear(12, 30, '2026-11-15'), 2026);
  assert.equal(Y.yearAfter(1, 2, '2026-12-30'), 2027);
  assert.equal(Y.mondayOf('2026-11-18'), '2026-11-16');
});

test('時刻のそろえ方', () => {
  const t = ctx.YDates.normalizeTime;
  assert.equal(t('15:00'), '15:00');
  assert.equal(t('16:00ごろ'), '16:00');
  assert.equal(t('15時30分'), '15:30');
  assert.equal(t('15時すぎ'), '15:00');
  assert.equal(t('around 7pm'), '19:00');
  assert.equal(t('Late arrival around 19:00'), '19:00');
  assert.equal(t('未定'), null);
});

test('曜日と月の名前を文から拾う', () => {
  assert.deepEqual(plain(ctx.YDates.weekdayTokens('2026/12/20(日)〜2026/12/22(火)')), [0, 2]);
  assert.deepEqual(plain(ctx.YDates.weekdayTokens('Sat, 9 Jan 2027')), [6]);
  assert.equal(ctx.YDates.weekdayFromText('土曜日'), 6);
  assert.deepEqual(plain(ctx.YDates.monthsInText('from 2 March to 8 March 2027')), [3, 3]);
});

// ---- 部屋 ----
test('部屋は別名に当たったときだけ決まる。部屋の欄 → 施設名の順', () => {
  const m = (room, fac) => plain(ctx.YRooms.match(room, fac, INDEX));
  assert.equal(m('一棟貸し「暁」', '見本の宿').id, 'R1');
  assert.equal(m('Wakakusa Villa (Entire house)', '').id, 'R3');
  assert.equal(m('しおⅡ', '').id, 'R6');
  const f = m('一棟貸し（6名様まで）', '見本の宿 離れ・蘭');
  assert.equal(f.id, 'R7');
  assert.equal(f.by, 'facility');
  assert.equal(m('一棟貸し「月の間」', '見本の宿').status, 'none');
  assert.equal(m('若草（暁の隣）', '').status, 'ambiguous');
  assert.deepEqual(plain(ctx.YRooms.aliasConflicts(INDEX)), []);
  assert.deepEqual(plain(ctx.YRooms.innConflicts('見本の宿', INDEX)), []);
});

test('見本の部屋の名前: しおⅠとしおⅡを取り違えない（長い名前から当てる・Ⅰのあとに I が続けば当てない）', () => {
  const id = (room) => plain(ctx.YRooms.match(room, '', INDEX)).id;
  assert.equal(id('しおⅡ'), 'R6');
  assert.equal(id('しおⅠ（一棟貸し・3名様まで）'), 'R5');
  assert.equal(id('Shio II (Entire house)'), 'R6');
  assert.equal(id('Shio I Cottage'), 'R5');
  assert.equal(id('潮Ⅱ'), 'R6');
  assert.equal(id('しお Ⅱ（3名様まで）'), 'R6');
  // 「しお」だけ（ⅠかⅡか書いていない）は、どちらにも決めずに組で返す（台帳に入れるときに空いている方を選ぶ）
  const st = (room) => plain(ctx.YRooms.match(room, '', INDEX));
  assert.deepEqual([st('しお').status, st('しお').id, st('しお').ids], ['group', null, ['R5', 'R6']]);
  // 監査の指摘（致命）: かっこの外の棟数・人数を、名前の数字と取り違えない（しおⅠ・Ⅱのどちらかには決めない）
  const none = (room) => st(room).status;
  assert.equal(none('しお 2名'), 'group', '人数の数字でしおⅡにしない（組で返す）');
  assert.equal(none('Shio, 2 adults'), 'group');
  assert.equal(none('Shio Indoor Suite'), 'group');
  // すぐあと・開きかっこのすぐあとに番号が続く書き方は、どちらの部屋か書いてあるかもしれないので、組でも決めない（人に回す）
  assert.equal(none('しお（1棟貸切）'), 'none');
  assert.equal(none('しお 2'), 'none');
  assert.equal(none('しお2'), 'none', '数字で終わる仮の別名は初めには入れない（本物の通知を見てから✓で足す）');
  // 数字で終わる別名を足したあとも、人数・棟数・かっこをまたいだ数字には当てない。名前の数字のあとにかっこが続くのは当てる
  const withNum = ctx.YRooms.buildIndex(ROOMS.map((r) => (r.id === 'R6' ? Object.assign({}, r, { aliases: r.aliases + '、しお2' }) : r)));
  const m2 = (room) => plain(ctx.YRooms.match(room, '', withNum));
  assert.equal(m2('しお2（2名様）').id, 'R6');
  assert.equal(m2('しお 2名').status, 'group', '人数の 2 でしおⅡにしない（組で返し、空いている方に入れる）');
  assert.equal(m2('しお（2棟目）').status, 'none');
  // 再確認の指摘: 区切りや空白を挟んだ人数にも当てない（守りの側の設定＝数字の別名を足した索引で確かめる）
  assert.equal(m2('しお、2 名').status, 'group');
  const withShio2 = ctx.YRooms.buildIndex(ROOMS.map((r) => (r.id === 'R6' ? Object.assign({}, r, { aliases: r.aliases + '、Shio 2' }) : r)));
  assert.equal(plain(ctx.YRooms.match('Shio, 2 adults', '', withShio2)).status, 'group');
  assert.equal(plain(ctx.YRooms.match('Shio 2 guests', '', withShio2)).status, 'group');
  assert.equal(plain(ctx.YRooms.match('Shio 2 (Entire house)', '', withShio2)).id, 'R6');
  assert.equal(plain(ctx.YRooms.match('SHIO-II', '', INDEX)).id, 'R6');
  assert.equal(plain(ctx.YRooms.match('しお12', '', INDEX)).status, 'none');
  assert.equal(plain(ctx.YRooms.match('しおⅠ・しおⅡ', '', INDEX)).status, 'ambiguous');
  // 別名に「しおⅡ」がなくても、しおⅠに当ててしまわない（人に回る）
  const noII = ctx.YRooms.buildIndex(ROOMS.map((r) => (r.id === 'R6' ? Object.assign({}, r, { name: 'しお弐', aliases: '' }) : r)));
  assert.equal(plain(ctx.YRooms.match('しおⅡ', '', noII)).status, 'none');
  // 同じ別名が2つの部屋にあれば、どちらにも決めない
  const dup = ctx.YRooms.buildIndex(ROOMS.map((r) => (r.id === 'R2' ? Object.assign({}, r, { aliases: '朝霧棟、Akatsuki' }) : r)));
  assert.equal(plain(ctx.YRooms.match('Akatsuki House', '', dup)).status, 'ambiguous');
});

test('組の部屋（12/1）: 名前が「同じ言葉＋番号」だけ違うしおⅠ・しおⅡを組にする。番号のない「しお」は組で返す。ほかの部屋は組にしない', () => {
  assert.deepEqual(plain(ctx.YRooms.groupsOf(INDEX)).map((g) => [g.stem, g.ids]), [['潮', ['R5', 'R6']], ['shio', ['R5', 'R6']], ['しお', ['R5', 'R6']]]);
  const st = (room, fac) => plain(ctx.YRooms.match(room, fac || '', INDEX));
  // 本物の形（じゃらん・Expedia・楽天の書き方を写した架空の文字）
  ['【しお】<1日2棟>入り江をのぞむ石造りの静かな離れ', '[しお] 1日2棟 入り江をのぞむ石造りの静かな離れ 禁煙 - Breakfast included',
    'Private Vacation Home, Shio, Non Smoking', 'しお（一棟貸し・3名様まで）', '潮の宿'].forEach((t) => assert.equal(st(t).status, 'group', t));
  // 前後がつながった言葉には当てない（「ヴィラ」は 12/9 から雫に当たるので、まだ覚えていない「コテージ」で確かめる）
  ['しおり', '暮らし', '満潮', '黒潮見学', 'Shiojiri House', 'コテージ'].forEach((t) => assert.equal(st(t).status, 'none', t));
  // ⅠかⅡが書いてあれば今までどおりその部屋。両方なら決めない
  assert.equal(st('しおⅡ').id, 'R6');
  assert.equal(st('しおⅠ・しおⅡ').status, 'ambiguous');
  // 施設名（宿研の契約の名前「見本の宿 しお」）は組の決め手にしない。部屋の欄の組と施設名が別の部屋を指せば決めない
  assert.equal(st('【しお】', '見本の宿 しお').status, 'group');
  assert.equal(st('一棟貸し', '見本の宿 しお').status, 'none');
  assert.equal(st('【しお】', '見本の宿 離れ・蘭').status, 'ambiguous');
  // 番号で終わらない名前・英字のすぐあとの i（Akatsuki・Shizuku・Ran）は組にしない
  const solo = ctx.YRooms.buildIndex(ROOMS.map((r) => (r.id === 'R6' ? Object.assign({}, r, { name: 'しお弐', aliases: '' }) : r)));
  assert.deepEqual(plain(ctx.YRooms.groupsOf(solo)), []);
  assert.equal(plain(ctx.YRooms.match('【しお】', '', solo)).status, 'none', '組がなければ今までどおり人に回る');
  // 名前を「しお①」「しお②」に変えても組になる
  const maru = ctx.YRooms.buildIndex(ROOMS.map((r) => (r.id === 'R5' ? Object.assign({}, r, { name: 'しお①', aliases: '' }) : r.id === 'R6' ? Object.assign({}, r, { name: 'しお②', aliases: '' }) : r)));
  assert.deepEqual(plain(ctx.YRooms.match('【しお】', '', maru)).ids, ['R5', 'R6']);
  assert.equal(plain(ctx.YRooms.match('しお②', '', maru)).id, 'R6');
});

test('見本の部屋の名前: 1文字の名前（暁・雫・蘭・桐）と短い英字の名前は、前後がつながった言葉のときは当てない', () => {
  const m = (room, fac) => plain(ctx.YRooms.match(room, fac || '', INDEX));
  assert.equal(m('【桐】一棟貸し').id, 'R8');
  assert.equal(m('一棟貸し「雫」').id, 'R4');
  assert.equal(m('蘭棟').id, 'R7');
  assert.equal(m('Ran House').id, 'R7');
  assert.equal(m('Kiri Machiya (Entire townhouse)').id, 'R8');
  assert.equal(m('桐山様のご予約').status, 'none');
  assert.equal(m('鈴蘭の間').status, 'none');
  assert.equal(m('Ranch Suite').status, 'none');
  assert.equal(m('春暁の間').status, 'none');
  // 2〜3文字の漢字・かなの名前も、つながった言葉には当てない（監査の指摘）
  assert.equal(m('若草色の和室').status, 'none');
  assert.equal(m('ひなたぼっこプラン').status, 'none');
  assert.equal(m('一棟貸し「若草」').id, 'R3');
  assert.equal(m('定員7名のひなた').id, 'R9');
  // 1文字の名前の部屋には、その1文字が残る名前なら足せる（「蘭」＋「棟」）。ほかの部屋に重なる名前は足せない
  assert.equal(ctx.YRooms.aliasProblem('蘭棟', 'R7', INDEX), null);
  assert.match(ctx.YRooms.aliasProblem('蘭棟', 'R1', INDEX), /どの部屋にもありそう/);
  assert.match(ctx.YRooms.aliasProblem('蘭の棟', 'R1', INDEX), /ほかの部屋（蘭）/);
  // 監査の指摘: 当て方で見分けられる書き方は、Ⅰ側もⅡ側も別名に足せる（前は「ほかの部屋の名前と重なる」で断っていた）
  assert.equal(ctx.YRooms.aliasProblem('Shio Room I', 'R5', INDEX), null);
  const addI = ctx.YRooms.buildIndex(ROOMS.map((r) => (r.id === 'R5' ? Object.assign({}, r, { aliases: r.aliases + '、Shio Room I' }) : r)));
  assert.equal(ctx.YRooms.aliasProblem('Shio Room II', 'R6', addI), null);
  const addII = ctx.YRooms.buildIndex(ROOMS.map((r) => (r.id === 'R5' ? Object.assign({}, r, { aliases: r.aliases + '、Shio Room I' }) : r.id === 'R6' ? Object.assign({}, r, { aliases: r.aliases + '、Shio Room II' }) : r)));
  assert.equal(plain(ctx.YRooms.match('Shio Room II (Entire house)', '', addII)).id, 'R6');
  assert.equal(plain(ctx.YRooms.match('Shio Room I (Entire house)', '', addII)).id, 'R5');
  // ほかの部屋に当たっている書き方は足せない
  assert.match(ctx.YRooms.aliasProblem('Shio II House', 'R5', INDEX), /ほかの部屋（しおⅡ）/);
});

// ---- Gemini に渡すもの・返ってきたもの ----
test('AI に送る前に、メールアドレスと電話番号を伏せる（予約番号は残す）', () => {
  const s = ctx.YSchema.maskBody('連絡先：090-0000-0000\nメール: guest@example.com\n予約番号 TN-240581\n日付 2026-12-05');
  assert.match(s, /\[電話番号\]/);
  assert.match(s, /\[メールアドレス\]/);
  assert.match(s, /TN-240581/);
  assert.match(s, /2026-12-05/);
  assert.equal(ctx.YSchema.maskFrom('鈴木 一郎 <suzuki.ichiro@example.com>'), '鈴木 一郎 <…@example.com>');
});

test('伏せる処理（12/2 に広げた）: 海外・区切りなし・かっこ・長音の電話番号、電話の欄の値、住所・郵便番号・都道府県の欄の値を伏せる。予約番号・日付・時刻・金額は残す', () => {
  const M = (t) => ctx.YSchema.maskBody(t);
  const N = (t) => ctx.YDates.nfkc(t);
  // 伏せる（中身はすべて架空）
  [['電話番号: +65 9123 4567', '電話番号: [電話番号]'], ['Phone: +1 (415) 555-0100', 'Phone: [電話番号]'], ['+81 (0)90-1234-5678', '[電話番号]'],
    ['●宿泊代表者連絡先　:09000001111(その他)', '●宿泊代表者連絡先 :[電話番号](その他)'], ['お問い合わせ 0000-22-1234 まで', 'お問い合わせ [電話番号] まで'],
    ['折り返し 0000221234 へ', '折り返し [電話番号] へ'], ['(0000)22-1234', '[電話番号]'], ['03(1234)5678', '[電話番号]'], ['0000ー22ー1234', '[電話番号]'],
    ['Mobile: 9123 4567', 'Mobile: [電話番号]'], ['Guest phone number : +44 20 7946 0958', 'Guest phone number : [電話番号]'],
    ['TEL:050-0000-1111　FAX:050-0000-2222(平日10:00〜18:00)', 'TEL:[電話番号] FAX:[電話番号](平日10:00〜18:00)'],
    ['■ご要望　：到着が遅れたら 080-1111-2222 に電話します', '■ご要望 :到着が遅れたら [電話番号] に電話します'],
    ['郵便番号　　　　:000000', '郵便番号    :[郵便番号]'], ['〒000-0001 見本県', '[郵便番号] [住所]'], ['住所　　　　:1 SAMPLE ROAD', '住所    :[住所]'],
    ['●宿泊代表者都道府県:大阪府', '●宿泊代表者都道府県:[住所]'], ['Address: 1-2-3 Chuo, Osaka', 'Address: [住所]']
  ].forEach(([inp, out]) => assert.equal(M(inp), out, inp));
  // 残す
  ['予約番号 TN-240581', '日付 2026-12-05', 'Check-in 05-03-2027 10:00', '予約番号　　　　:6900000123', '●予約番号　:0123456789',
    '予約 ID : 2500000123 お客様 : Daniel Carter 予約日 : 2026/11/06 14:40 PST', '●予約番号:0ABC1D2E', '◆予約受付のお知らせ(通知連番:10000001)◆',
    '支払金額:\\128,000[消費税・サービス料込]', '●到着日　　　:2027年01月08日(金)C/IN可能時間:14:00', 'Time zone +09:00', '大人2名+子供1名',
    '国　　　　:SG(シンガポール)', 'Hotel confirmation number : 123456789', '【宿泊日】2026/12/09(水)〜2026/12/11(金)',
    'Check-in        : Fri, 4 Dec 2026 (check-in from 15:00)', '■料金合計　　：28,000円（税込）', '電話番号　　　　:'
  ].forEach((t) => assert.equal(M(t), N(t), t));
  // 予約番号の欄でも、同じ行のほかの所の電話番号は伏せる（表が1行になった HTML のメール）
  assert.equal(M('予約番号: TN-1 連絡先 090-1234-5678'), '予約番号: TN-1 連絡先 [電話番号]');
});

test('伏せる処理の見直し（12/2）: 3つの目（漏れ・伏せすぎ・コード）が見つけた形。値は全部架空', () => {
  const M = (t) => ctx.YSchema.maskBody(t);
  const H = (html) => ctx.YSchema.maskBody(ctx.YSchema.htmlToText(html));
  const N = (t) => ctx.YDates.nfkc(t);
  // 漏れていた形
  [
    // 時刻の「:」を見出しの区切りと取り違えていた（電話番号・住所が見出しに入って素通り）
    ['TEL 090-1234-5678（9:00〜18:00）', 'TEL [電話番号](9:00〜18:00)'], ['連絡先 090-1234-5678 到着 16:00', '連絡先 [電話番号] 到着 16:00'],
    ['予約番号 TN-1 090-1234-5678 16:00', '予約番号 TN-1 [電話番号] 16:00'], ['連絡先 090-1234-5678 [携帯] 日中のみ', '連絡先 [電話番号] [携帯] 日中のみ'],
    ['住所 東京都千代田区丸の内9-9-9 到着 16:00', '住所 [住所]'], ['連絡先 090-0000-1234 (到着: 16:00)', '連絡先 [電話番号] (到着: 16:00)'],
    // 見出しと値の区切りが空白1つ・なし・「 - 」・かっこ
    ['ご住所　東京都千代田区丸の内9-9-9', 'ご住所 [住所]'], ['郵便番号　123-4567', '郵便番号 [郵便番号]'], ['住所東京都千代田区丸の内9-9-9', '住所[住所]'],
    ['住所 - 東京都千代田区丸の内9-9-9', '住所 - [住所]'], ['■ご住所■東京都千代田区丸の内9-9-9', '■ご住所■[住所]'], ['＜住所＞東京都千代田区丸の内9-9-9', '<住所>[住所]'],
    ['Phone 9123 4567', 'Phone [電話番号]'], ['Tel No. 9123 4567', 'Tel No. [電話番号]'], ['連絡先　090-0000-1234　　携帯', '連絡先 [電話番号]  携帯'],
    ['TEL 0000-00-1234  FAX 0000-00-5678', 'TEL [電話番号]  FAX [電話番号]'], ['ご住所　見本県見本町1-2-3　　自宅', 'ご住所 [住所]'],
    // 海外の番号の続け書き・00 で始まる書き方
    ['お客様からのリクエスト　:Please call +65 91234567 on arrival', 'お客様からのリクエスト :Please call [電話番号] on arrival'],
    ['+81 9012345678', '[電話番号]'], ['+1 4155550100', '[電話番号]'], ['+44 7700900123', '[電話番号]'], ['(+65)91234567', '([電話番号]'],
    ['+65-91234567', '[電話番号]'], ['0065 9123 4567', '[電話番号]'], ['0081-90-1234-5678', '[電話番号]'],
    // 〒の区切りの揺れと、〒のあとの住所
    ['〒123−4567', '[郵便番号]'], ['〒123ー4567', '[郵便番号]'], ['〒123 4567', '[郵便番号]'], ['〒123-4567 東京都千代田区丸の内9-9-9', '[郵便番号] [住所]'],
    ['〒123-4567\n東京都千代田区丸の内9-9-9', '[郵便番号]\n[住所]'], ['予約番号:TN-1 〒000-0000', '予約番号:TN-1 [郵便番号]'],
    // 見出しだけの行の次の行・住所の続きの行
    ['電話番号:\n9123 4567', '電話番号:\n[電話番号]'], ['Address: 1 Sample Road\n#01-23 Sample Tower\nSingapore 123456', 'Address: [住所]\n[住所]\n[住所]'],
    // 1行の中の2つめからあとの見出し
    ['お名前：試験 花子　電話：9123 4567', 'お名前:試験 花子 電話:[電話番号]'], ['予約番号: KM-12012 電話: 9123 4567', '予約番号: KM-12012 電話: [電話番号]'],
    ['お名前：試験 花子／ご住所：大阪市北区梅田9-9-9／TEL：090-1234-5678', 'お名前:試験 花子/ご住所:[住所]/TEL:[電話番号]'],
    // 住所・電話の見出しの言葉を広げた
    ['お住まい：大阪府大阪市北区梅田9-9-9', 'お住まい:[住所]'], ['居住地：大阪府大阪市', '居住地:[住所]'], ['ご自宅：大阪府大阪市北区梅田9-9-9', 'ご自宅:[住所]'],
    ['市区町村：大阪市北区', '市区町村:[住所]'], ['番地：梅田9-9-9', '番地:[住所]'], ['Street: 1 Sample Road', 'Street: [住所]'], ['City: Sampletown', 'City: [住所]'],
    ['State/Province: Sample State', 'State/Province: [住所]'], ['Prefecture: Osaka', 'Prefecture: [住所]'], ['Addr: 1 Sample Road', 'Addr: [住所]'],
    ['住所・電話番号：大阪市北区梅田9-9-9 090-1234-5678', '住所・電話番号:[住所]'],
    ['Contact: 9123 4567', 'Contact: [電話番号]'], ['Contact number: 9123 4567', 'Contact number: [電話番号]'], ['Emergency contact: 9123 4567', 'Emergency contact: [電話番号]'],
    ['WhatsApp: 9123 4567', 'WhatsApp: [電話番号]'], ['TEL1: 9123 4567', 'TEL1: [電話番号]'], ['Phone1: 9123 4567', 'Phone1: [電話番号]'], ['Cell: 9123 4567', 'Cell: [電話番号]'],
    ['Cellphone: 9123 4567', 'Cellphone: [電話番号]'], ['Handphone: 9123 4567', 'Handphone: [電話番号]'], ['电话: 138 0013 8000', '电话: [電話番号]'],
    ['手机: 138 0013 8000', '手机: [電話番号]'], ['ケータイ: 9123 4567', 'ケータイ: [電話番号]'], ['Reservation contact: 090-0000-1234', 'Reservation contact: [電話番号]'],
    // 点で区切った番号・℡ をじかに付けた番号
    ['090.1234.5678', '[電話番号]'], ['Tel. 03.1234.5678', 'Tel. [電話番号]'], ['℡090-1234-5678', 'TEL[電話番号]'], ['TEL090-1234-5678', 'TEL[電話番号]'], ['FAX03-1234-5678', 'FAX[電話番号]'],
    // 要望の欄に書かれた住所（見出しなし）
    ['■ご要望　：住所は大阪府大阪市北区梅田9-9-9です。領収書をお願いします', '■ご要望 :住所は[住所]。領収書をお願いします'],
    ['メッセージ：領収書の宛名と住所は 株式会社サンプル 東京都千代田区丸の内9-9-9 でお願いします', 'メッセージ:領収書の宛名と住所は 株式会社サンプル [住所] でお願いします'],
    ['宿泊者氏名：試験 花子（東京都千代田区丸の内9-9-9）', '宿泊者氏名:試験 花子([住所])'],
    // + も 0 も見出しもない番号（北米の形・電話の言葉がある行の8桁以上）
    ['Requests: call me at (415) 555-0100', 'Requests: call me at [電話番号]'], ['415-555-0100', '[電話番号]'], ['1-415-555-0100', '[電話番号]'],
    ['Requests: My number is 9123 4567', 'Requests: My number is [電話番号]'],
    // 行の終わりが \r\n（Gmail の本文によくある）
    ['住所　　　　:1 SAMPLE ROAD\r\n郵便番号　　　　:000000\r\nMobile: 9000 1234\r\n', '住所    :[住所]\n郵便番号    :[郵便番号]\nMobile: [電話番号]\n']
  ].forEach(([inp, out]) => assert.equal(M(inp), out, inp));
  // 伏せすぎていた形（電話番号・住所だけ伏せ、同じ行の予約番号・日付・時刻・人数は残す）
  [
    ['連絡先: 090-0000-1111 到着: 2026-12-05 18:00', '連絡先: [電話番号] 到着: 2026-12-05 18:00'],
    ['【電話番号】090-0000-1111【チェックイン】2026-12-05', '【電話番号】[電話番号]【チェックイン】2026-12-05'],
    ['電話番号: 090-0000-1111 予約番号: TN-252035', '電話番号: [電話番号] 予約番号: TN-252035'],
    ['連絡先：090-0000-1111 (2026/12/05 18:00以降)', '連絡先:[電話番号] (2026/12/05 18:00以降)'], ['連絡先：090-0000-2162（2名分）', '連絡先:[電話番号](2名分)'],
    ['住所: 架空県架空市1-2-3 チェックイン: 2026-12-05 予約番号: TN-252035', '住所: [住所] チェックイン: 2026-12-05 予約番号: TN-252035'],
    ['〒000-0000 架空県架空市 予約番号: TN-252035', '[郵便番号] [住所] 予約番号: TN-252035'],
    ['〒000-0000 架空県架空市1-2-3 TEL: 03-0000-0000', '[郵便番号] [住所] TEL: [電話番号]'],
    ['TEL 090-1234-5678(18:00以降)', 'TEL [電話番号](18:00以降)'], ['Phone +65 9123 4567 (after 18:00)', 'Phone [電話番号] (after 18:00)'],
    ['電話 090-1234-5678  自宅', '電話 [電話番号]  自宅'], ['E-mail address: guest@example.com', 'E-mail address: [メールアドレス]'],
    // 電話の見出しがある欄のほかの番号（Booking.com の ID）は残す。〒のあとの住所は「TEL 03-…」の手前まで
    ['Booking.com ID: 4001234567 Guest phone: +81 90 1234 5678', 'Booking.com ID: 4001234567 Guest phone: [電話番号]'],
    ['〒123-4567　東京都千代田区丸の内9-9-9　サンプルビル101　TEL 03-1234-5678', '[郵便番号] [住所] TEL [電話番号]'],
    ['住所:東京都千代田区丸の内9-9-9 電話 090-1234-5678', '住所:[住所] 電話 [電話番号]'],
    // 総当たり（見出し×区切り×値×並びの約23万件）で見つけた形: 番号のあとのかっこの時刻・行の途中の「:」のない見出し・見出しのあとのタブ
    ['電話番号:+65 9123 4567 (18:00以降)', '電話番号:[電話番号] (18:00以降)'], ['Contact 9123 4567 (18:00以降)', 'Contact [電話番号] (18:00以降)'],
    ['お名前：試験 花子　Contact 9123 4567', 'お名前:試験 花子 Contact [電話番号]'], ['お名前：試験 花子　電話番号 9123 4567　到着：16:00', 'お名前:試験 花子 電話番号 [電話番号] 到着:16:00'],
    ['お名前：試験 花子　住所 Blk 123 Sample Ave 3 #01-23', 'お名前:試験 花子 住所 [住所]'], ['お名前：試験 花子　電話番号\t9123 4567', 'お名前:試験 花子 電話番号\t[電話番号]'],
    ['住所\tBlk 123 Sample Ave 3 #01-23　到着：16:00', '住所\t[住所] 到着:16:00'], ['住所\t1 Sample Road, Singapore 123456 予約番号: TN-252035', '住所\t[住所] 予約番号: TN-252035'],
    ['Street address Blk 123 Sample Ave 3 #01-23', 'Street address [住所]'], ['電話番号-\n9123 4567', '電話番号-\n[電話番号]']
  ].forEach(([inp, out]) => assert.equal(M(inp), out, inp));
  // 残す（0 で始まる予約番号・宿の所在地・日付・時刻・金額・部屋・見出しの言葉が入っているだけの欄）
  ['予約番号　0012345678', '申込番号：0012345678', 'Booking No.: 0012345678', 'Reference number: 0012345678', '予約番号 YK-0000012345',
    '（予約番号 0012345678）がキャンセルされました', '予約番号\n0012345678', '電話受付日時: 2026-12-02 13:40', 'Mobile check-in: 2026-12-05 15:00',
    '施設所在地：見本県見本郡見本町　予約番号：TN-252035', 'Property address: Mihon town, Shio House', 'Hotel address: Mihon',
    'Arrival: Dec 05 2026 1500 hrs', 'Extra +1 (2026-12-05)', 'City tax: JPY 200', '建物：暁', '部屋番号：R5', '■お部屋：しおⅡ',
    'Dec 5, 2026 3:00 PM', '12-05-2026', '2026年12月5日 15:00〜16:00', '¥100,000', 'JPY 23,200', '10:00-18:00', 'UTC+9 2026-12-05',
    '客室タイプ コード : 200000001', '報告日 : 2026/11/06 14:40 PST 施設コード : 30000000 チェーン コード : 該当なし',
    '到着が遅れる場合はお電話ください', '住所変更のお願い', 'Cancellation policy: free until 2026-12-01', 'Telephone reservations 9:00-18:00',
    'ご住所\n予約番号 0012345678'
  ].forEach((t) => assert.equal(M(t), N(t), t));
  // 住所の値の続きにしない行（予約番号・日付・見出しのある行）
  assert.equal(M('Address: 1 Sample Road\nTN-252035\n2026-12-05'), 'Address: [住所]\nTN-252035\n2026-12-05');
  assert.equal(M('〒000-0001\nチェックイン: 2026-12-05'), '[郵便番号]\nチェックイン: 2026-12-05');
  assert.equal(M('ご住所　東京都千代田区丸の内9-9-9\n予約番号　0012345678'), 'ご住所 [住所]\n予約番号 0012345678');
  // HTML の表（見出しと値をタブで分ける。セルのあいだの改行・dl・数値の文字参照）
  const table = '<table><tr><th>ご住所</th><td>見本県見本町1-2-3</td></tr><tr><th>郵便番号</th><td>000-0000</td></tr><tr><th>電話番号</th><td>9000 1234</td></tr><tr><th>予約番号</th><td>0123456789</td></tr></table>';
  const want = 'ご住所\t[住所]\n郵便番号\t[郵便番号]\n電話番号\t[電話番号]\n予約番号\t0123456789';
  assert.equal(H(table), want);
  assert.equal(H(table.replace(/></g, '>\n  <')), want, 'タグごとに改行した HTML');
  assert.equal(H('<dl><dt>ご住所</dt><dd>東京都千代田区丸の内9-9-9</dd><dt>電話番号</dt><dd>9123 4567</dd></dl>'), 'ご住所\t[住所]\n電話番号\t[電話番号]');
  assert.equal(H('<p><b>Address</b><br>1 Sample Road<br>Singapore 123456</p>'), 'Address\n[住所]\n[住所]');
  assert.equal(H('<table><tr><td>予約 ID : 2500000123</td><td>お客様 : Daniel Carter</td><td>電話 : 1-415-5550100</td><td>住所 : 1 Sample Road</td></tr></table>'),
    '予約 ID : 2500000123\tお客様 : Daniel Carter\t電話 : [電話番号]\t住所 : [住所]');
  assert.equal(H('<table><tr><td>電話番号</td><td>090-0000-1234</td><td>到着予定</td><td>16:00</td></tr></table>'), '電話番号\t[電話番号]\t到着予定\t16:00');
  assert.equal(H('<table><tr><th>連絡先</th><td>090-0000-1111（18:00以降）</td></tr></table>'), '連絡先\t[電話番号](18:00以降)');
  assert.equal(H('<table><tr><th>電話番号</th><td></td></tr><tr><th>チェックイン</th><td>2026-12-05</td></tr></table>'), '電話番号\nチェックイン\t2026-12-05');
  assert.equal(H('<p>電話番号&#65306;9123 4567</p><p>ご住所&#12288;東京都千代田区丸の内9-9-9</p><p>電話番号：090&#x2010;1234&#x2010;5678</p><p>&#20303;&#25152;&#65306;&#26481;&#20140;&#37117;千代田区丸の内9-9-9</p>'),
    '電話番号:[電話番号]\nご住所 [住所]\n電話番号:[電話番号]\n住所:[住所]');
  assert.equal(ctx.YSchema.htmlToText('<pre>住所:  1 SAMPLE ROAD\nTEL:   9123 4567</pre>'), '住所: 1 SAMPLE ROAD\nTEL: 9123 4567', '<pre> の中の改行は残す');
  // 長い入力でも遅くならない（前は空白のあとの \r や @ のない長い並びで数秒かかった）
  const t0 = Date.now();
  [('0-').repeat(50000), 'a'.repeat(100000), ('%E3%81%82').repeat(11000), '住所' + ' '.repeat(160) + 'x\r\n', ('住所　　　　　　　　　　:1 SAMPLE ROAD\r\n').repeat(500),
    ('<tr><th>ご住所</th><td>東京都千代田区丸の内9-9-9</td></tr>').repeat(2000)].forEach((s) => ctx.YSchema.maskBody(ctx.YSchema.htmlToText(s)));
  assert.ok(Date.now() - t0 < 1500, '長い入力に ' + (Date.now() - t0) + 'ms かかった');
});

test('送る形: 保存しない・温度は送らない・JSON スキーマ', () => {
  const req = plain(ctx.YSchema.buildRequest('gemini-3.5-flash-lite', 'p', ctx.YSchema.schema(['R1']), 'minimal'));
  assert.equal(req.store, false);
  assert.equal(req.response_format.mime_type, 'application/json');
  assert.equal(req.generation_config.thinking_level, 'minimal');
  assert.equal('temperature' in req.generation_config, false);
  assert.deepEqual(req.response_format.schema.properties.rooms.items.properties.guess.enum, ['R1', 'UNKNOWN']);
});

test('返事の読み取りとエラーの見分け', () => {
  const ok = { steps: [{ type: 'model_output', content: [{ type: 'text', text: '```json\n{"kind":"new"}\n```' }] }], usage: { total_input_tokens: 10, total_output_tokens: 5, total_thought_tokens: 1 } };
  const r = plain(ctx.YSchema.parseResponse(200, JSON.stringify(ok)));
  assert.equal(r.ok, true);
  assert.equal(r.data.kind, 'new');
  assert.deepEqual(r.usage, { input: 10, output: 5, thought: 1 });
  assert.equal(ctx.YSchema.parseResponse(402, '').error, 'balance');
  assert.equal(ctx.YSchema.parseResponse(404, '').stop, true);
  assert.equal(ctx.YSchema.parseResponse(429, '').retry, true);
  assert.equal(ctx.YSchema.parseResponse(503, '').retry, true);
  assert.equal(ctx.YSchema.parseResponse(200, 'not json').error, 'parse');
  const legacy = { candidates: [{ content: { parts: [{ text: '{"kind":"cancel"}' }] } }] };
  assert.equal(ctx.YSchema.parseResponse(200, JSON.stringify(legacy)).data.kind, 'cancel');
});

test('HTML だけのメールは HTML から本文を作る', () => {
  const d = MAILS.find((m) => m.file === '09_yukemuri_new.txt');
  const body = ctx.YSchema.chooseBody('', d.body);
  assert.match(body, /2027年1月22日\(金\) 16:00/);
  assert.match(body, /しおⅡ/);
  assert.doesNotMatch(body, /<td>/);
});

// ---- 検算 ----
test('予約サイトの通知はそのまま通る', () => {
  const r = interpret('01_tabineko_new.txt');
  assert.equal(r.status, 'ok', r.reasons.join(','));
  assert.equal(r.booking.checkin, '2026-12-05');
  assert.equal(r.booking.checkout, '2026-12-06');
  assert.equal(r.booking.nights, 1);
  assert.equal(r.booking.rooms[0].id, 'R1');
  assert.equal(r.booking.breakfast, 'なし');
});

test('英語・HTML・2部屋は通る。施設名だけでは部屋を決めない（11/28。宿研は契約がいくつかに分かれ、契約の名前に1棟の名前しかなくても複数の棟を受け持つことがある）', () => {
  for (const f of ['06_staywagon_new.txt', '08_staywagon_new.txt', '09_yukemuri_new.txt', '11_official_en_new.txt', '12_official_form.txt']) {
    const r = interpret(f);
    assert.equal(r.status, 'ok', f + ': ' + r.reasons.join(','));
  }
  // 「施設名：見本の宿 離れ・蘭」「部屋タイプ：一棟貸し（6名様まで）」は、施設名で蘭に決めず【要確認】（AI の当て推量は「R7?」で残る）
  const fac = interpret('10_official_ja_new.txt');
  assert.equal(fac.status, 'review');
  assert.match(fac.reasons.join(), /部屋の名前「一棟貸し（6名様まで）」が設定の別名にない（宛名の「見本の宿 離れ・蘭」だけでは部屋を決めない）/);
  assert.equal(fac.booking.rooms[0].id, null);
  assert.equal(fac.booking.rooms[0].guess, 'R7');
  assert.deepEqual(plain(ctx.YRooms.match('コテージ', '見本の宿 蘭', INDEX)).by, 'facility', '部屋の当て方そのものは施設名も見る（決めないのは検算の側）');
  assert.equal(interpret('10_official_ja_new.txt', Object.assign(JSON.parse(JSON.stringify(reads['10_official_ja_new.txt'])), { facility: '見本の宿 蘭' })).status, 'review');
  const two = interpret('04_soramame_new.txt');
  assert.equal(two.status, 'ok', two.reasons.join(','));
  assert.deepEqual(two.booking.rooms.map((x) => x.id), ['R3', 'R4']);
});

test('年なしの年またぎは2027年で補う', () => {
  const r = interpret('17_official_ja_new.txt');
  assert.equal(r.status, 'ok', r.reasons.join(','));
  assert.equal(r.booking.checkin, '2026-12-30');
  assert.equal(r.booking.checkout, '2027-01-02');
  assert.equal(r.booking.nights, 3);
});

test('引っかけは【要確認】に回り、理由が日本語で分かる', () => {
  assert.match(interpret('13_tabineko_new.txt').reasons.join(), /部屋の名前「一棟貸し「月の間」」が設定の別名にない/);
  assert.match(interpret('14_soramame_new.txt').reasons.join(), /泊数と日付が合わない（泊数は2泊・日付では3泊）/);
  assert.match(interpret('15_staywagon_new.txt').reasons.join(), /日と月の順番があいまい/);
  const q = interpret('21_guest_mail_ja.txt');
  assert.equal(q.status, 'review');
  assert.match(q.reasons.join(), /問い合わせ/);
  assert.match(q.reasons.join(), /曜日が日付と合わない（2027-01-10 は日曜日）/);
});

test('定員超えは止めずに「?」を付ける', () => {
  const r = interpret('20_tabineko_new.txt');
  assert.equal(r.status, 'ok');
  assert.ok(r.flags.indexOf('定員?') >= 0);
});

test('予約以外は対象外', () => {
  const r = interpret('23_tabineko_review.txt');
  assert.equal(r.status, 'ignore');
  assert.equal(r.ignoreType, '口コミ');
});

test('AI の作り話（本文にない抜き出し・予約番号）は止める', () => {
  const fake = JSON.parse(JSON.stringify(reads['01_tabineko_new.txt']));
  fake.checkin.text = '2026年12月7日（月）15:00';
  fake.checkin.day = 7;
  assert.match(interpret('01_tabineko_new.txt', fake).reasons.join(), /抜き出しが本文にない/);
  const fake2 = JSON.parse(JSON.stringify(reads['01_tabineko_new.txt']));
  fake2.booking_numbers = ['TN-999999'];
  assert.match(interpret('01_tabineko_new.txt', fake2).reasons.join(), /予約番号「TN-999999」が本文にない/);
  const fake3 = JSON.parse(JSON.stringify(reads['01_tabineko_new.txt']));
  fake3.checkin.day = 6;
  assert.match(interpret('01_tabineko_new.txt', fake3).reasons.join(), /抜き出し「.*」と合わない/);
  // 月の数字（12）を日と取り違えても、「12月12日」の組は抜き出しにないので止まる
  const fake4 = JSON.parse(JSON.stringify(reads['12_official_form.txt']));
  fake4.checkin.day = 12;
  assert.match(interpret('12_official_form.txt', fake4).reasons.join(), /チェックインの日付（12月12日）が抜き出し/);
  // 「12」や「2026」を予約番号として返しても通さない
  const fake5 = JSON.parse(JSON.stringify(reads['01_tabineko_new.txt']));
  fake5.booking_numbers = ['TN-240581', '2026'];
  assert.match(interpret('01_tabineko_new.txt', fake5).reasons.join(), /予約番号「2026」が本文にない/);
});

test('種類は言葉で確かめる（取消の言葉がない取消・予約の知らせに見える「予約以外」）', () => {
  const asCancel = JSON.parse(JSON.stringify(reads['24_staywagon_reminder.txt']));
  Object.assign(asCancel, JSON.parse(JSON.stringify(reads['08_staywagon_new.txt'])), { kind: 'cancel' });
  assert.match(interpret('24_staywagon_reminder.txt', asCancel).reasons.join(), /取消の言葉がなく/);
  // 本文の決まり文句「予約の確認・取り消しは管理画面から」「view or cancel this reservation」では通さない
  const tenAsCancel = Object.assign(JSON.parse(JSON.stringify(reads['10_official_ja_new.txt'])), { kind: 'cancel' });
  assert.match(interpret('10_official_ja_new.txt', tenAsCancel).reasons.join(), /取消の言葉がなく/);
  const elevenAsCancel = Object.assign(JSON.parse(JSON.stringify(reads['11_official_en_new.txt'])), { kind: 'cancel' });
  assert.match(interpret('11_official_en_new.txt', elevenAsCancel).reasons.join(), /取消の言葉がなく/);
  // 本物の取消（件名に「キャンセル」）は通る
  assert.equal(interpret('05_soramame_cancel.txt').status, 'ok');
  const asIgnore = JSON.parse(JSON.stringify(reads['23_tabineko_review.txt']));
  const r = interpret('01_tabineko_new.txt', asIgnore);
  assert.equal(r.status, 'review');
  assert.match(r.reasons.join(), /件名が予約の知らせに見える/);
  assert.equal(interpret('23_tabineko_review.txt').status, 'ignore');
});

test('日付: 英語の「05/12」・年なしで1年近く先・AI が気にしている食い違い', () => {
  // 英語のメールだけで見る（日本語の「1/5」は月・日の順と決まっているので止めない）
  assert.equal(ctx.YCheck.isAmbiguousShort('Arrival 05/12, departure 05/14'), true);
  assert.equal(ctx.YCheck.isAmbiguousShort('Arrival 12/20'), false);
  const m = mailFor('01_tabineko_new.txt');
  const bodyN = ctx.YCheck.normEv(m.subject + '\n' + m.body);
  const r = plain(ctx.YCheck.resolveDate(D(null, 10, 20, null, null, '2026年12月5日'), '2026-11-02', null, 'チェックイン', bodyN, 'first', false));
  assert.match(r.problems.join(), /1年近く先/);
  const worried = JSON.parse(JSON.stringify(reads['01_tabineko_new.txt']));
  worried.concerns = ['曜日が日付と食い違っている可能性'];
  assert.match(interpret('01_tabineko_new.txt', worried).reasons.join(), /AI が気にしている点/);
  const harmless = JSON.parse(JSON.stringify(reads['12_official_form.txt']));
  harmless.concerns = ['曜日の記載がない'];
  assert.equal(interpret('12_official_form.txt', harmless).status, 'ok');
});

test('部屋: 部屋の欄と施設名が別の部屋を指したら止める。施設名だけでは決めない', () => {
  const both = plain(ctx.YRooms.match('暁', '見本の宿 離れ・蘭', INDEX));
  assert.equal(both.status, 'ambiguous');
  const fac = JSON.parse(JSON.stringify(reads['10_official_ja_new.txt']));
  fac.facility = '見本の宿 桐';
  assert.match(interpret('10_official_ja_new.txt', fac).reasons.join(), /宛名の「見本の宿 桐」だけでは部屋を決めない/);
});

test('別名に足せない名前: いくつもの部屋に当たる名前（12/3。「ヴィラ」「しお」を足すと、ほかの棟の予約まで黙ってその部屋に入っていた）', () => {
  const id = (name) => ROOMS.find((r) => r.name === name).id;
  const problem = (text, room) => ctx.YRooms.aliasProblem(text, id(room), INDEX, '見本の宿');
  const no = (re, list) => list.forEach(([text, room]) => assert.match(String(problem(text, room)), re, text + ' を ' + room + ' に'));
  const ok = (list) => list.forEach(([text, room]) => assert.equal(problem(text, room), null, text + ' を ' + room + ' に'));
  // しおⅠかしおⅡか分からない名前。足すと、空いているほうに入れる決まりが効かなくなる
  no(/しおⅠ・しおⅡ のどちらにも当たる名前/, [['しお', 'しおⅠ'], ['しお', '暁'], ['【しお】', 'しおⅡ'], ['Shio', 'しおⅡ'], ['Shio House', 'しおⅠ'], ['潮の宿', 'しおⅠ'], ['しお 2名', 'しおⅠ'], ['しお（2名利用）', 'しおⅠ'],
    ['【しお】<1日2棟>入り江をのぞむ石造りの静かな離れ', 'しおⅠ'], ['Private Vacation Home, Shio, Non Smoking', 'しおⅡ']]);
  // 番号がほかの部屋を指している
  no(/はしおⅡの名前なので、しおⅠの別名にできない/, [['しお2', 'しおⅠ'], ['Shio Room II', 'しおⅠ'], ['しお②', 'しおⅠ'], ['Shio2', 'しおⅠ']]);
  no(/はしおⅠの名前なので、しおⅡの別名にできない/, [['しお1', 'しおⅡ']]);
  no(/はしおⅡの名前なので、暁の別名にできない/, [['しお2', '暁']]);
  ok([['しお2', 'しおⅡ'], ['しお1', 'しおⅠ'], ['しお②', 'しおⅡ'], ['Shio 2', 'しおⅡ'], ['Shio Room I', 'しおⅠ'], ['Shio Room II', 'しおⅡ'], ['しおⅡ（メゾネット）', 'しおⅡ']]);
  // 部屋の種類だけの名前・格だけの名前（Booking.com の客室は「ヴィラ」「スタンダード ヴィラ」「デラックス ヴィラ」「スーペリア ヴィラ」「1ベッドルーム ハウス」）
  no(/どの部屋にもありそう/, [['ヴィラ（禁煙）', '雫'], ['ヴィラ 45㎡', '雫'], ['villa', '雫'], ['2ベッドルーム ヴィラ', '暁'],
    ['One-Bedroom House', 'しおⅠ'], ['Two-Bedroom Villa', '暁'], ['コテージ', '雫'], ['タウンハウス', '暁'], ['ホリデーホーム', '暁'], ['Holiday Home', '暁'], ['Private Vacation Home', '暁'], ['Non Smoking', '暁'], ['貸別荘', '暁'], ['一軒家', '暁'],
    ['メゾネット', 'しおⅠ'], ['スイート', '暁'], ['ダブルルーム', '雫'], ['ツイン', '雫'], ['和洋町家', '若草'], ['寝室2部屋', '暁'],
    ['スタンダード', '朝霧'], ['デラックス', '暁'], ['Standard', '朝霧'], ['スタンダードプラン', '朝霧']]);
  // Booking.com の5つは初めから入っている（12/9）。その部屋にもうある名前は、見出しや半角カナで書いても「もう◯◯の別名です」
  no(/はもう雫の別名です$/, [['ヴィラ', '雫'], ['ｳﾞｨﾗ', '雫'], ['客室タイプ　　　:ヴィラ', '雫']]);
  no(/はもうしおⅠの別名です$/, [['1ベッドルーム ハウス', 'しおⅠ']]);
  no(/はもう朝霧の別名です$/, [['スタンダード ヴィラ', '朝霧']]);
  no(/はもう暁の別名です$/, [['デラックス ヴィラ', '暁']]);
  ok([['スーペリア ヴィラ（キッチンあり）', '若草'], ['Standard Villa', '朝霧']]);
  // 宿の名前（足すと、どの予約の宛名にも当たって、全部【要確認】になる）
  no(/どの部屋にもありそう/, [['見本の宿', '蘭'], ['見本の宿 一棟貸し', '蘭']]);
  no(/宿の名前に入っている言葉/, [['見本', '蘭']]);
  // 部屋の名前が入っている書き方・その宿だけの呼び名は、今までどおり足せる
  ok([['月の間', '朝霧'], ['蘭棟', '蘭'], ['暁ヴィラ', '暁'], ['桐ハウス', '桐'], ['Asagiri Villa', '朝霧'], ['見本の宿 月の間', '朝霧'], ['街道側の離れ', '桐']]);
  // 初めの値の5つは、ぴったり同じときだけ当たる。少しでも違う書き方は今までどおり人に回る（12/9）
  const m = (t, fac) => { const x = plain(ctx.YRooms.match(t, fac === undefined ? '見本の宿 しお・暁・雫・朝霧・若草' : fac, INDEX)); return x.status === 'ok' ? x.id : x.status; };
  assert.deepEqual(['スタンダード ヴィラ', 'デラックス ヴィラ', 'スーペリア ヴィラ', 'ヴィラ', '1ベッドルーム ハウス'].map((t) => m(t)), ['R2', 'R1', 'R3', 'R4', 'group']);
  assert.deepEqual(['スーペリア ヴィラ（キッチンあり）', 'ヴィラ（禁煙）', '2ベッドルーム ハウス'].map((t) => m(t, '')), ['none', 'none', 'none']);
});

test('別名に足せない名前（どの部屋にもありそう・ほかの部屋と重なる）', () => {
  assert.match(ctx.YRooms.aliasProblem('一棟貸し（6名様まで）', 'R7', INDEX), /どの部屋にもありそう/);
  assert.match(ctx.YRooms.aliasProblem('Entire house', 'R1', INDEX), /どの部屋にもありそう/);
  assert.match(ctx.YRooms.aliasProblem('暁の離れ家', 'R7', INDEX), /ほかの部屋（暁）/);
  assert.equal(ctx.YRooms.aliasProblem('月の間', 'R2', INDEX), null);
  assert.deepEqual(plain(ctx.YRooms.innConflicts('ゲストハウス ひなた', INDEX)), ['宿の名前に「ひなた」の別名「ひなた」が入っている']);
  assert.deepEqual(plain(ctx.YRooms.innConflicts('ひなた屋旅館', INDEX)), [], 'つながった言葉なら部屋の名前としては当たらない');
  assert.deepEqual(plain(ctx.YRooms.innConflicts('宿 桐', INDEX)), ['宿の名前に「桐」の別名「桐」が入っている']);
  assert.deepEqual(plain(ctx.YRooms.innConflicts('桐谷高原の宿', INDEX)), []);
});

test('0 を付けた日付の書き方も、月と日の組として読める', () => {
  const P = ctx.YCheck.dateTokenPos;
  assert.ok(P('2026年01月05日（月）', 1, 5) >= 0);
  assert.ok(P('1月05日', 1, 5) >= 0);
  assert.ok(P('05 Jan 2027', 1, 5) >= 0);
  assert.ok(P('Jan 05, 2027', 1, 5) >= 0);
  assert.ok(P('2027/01/05', 1, 5) >= 0);
  assert.equal(P('2027/01/15', 1, 5), -1);
});

test('伏せる処理: 日付は伏せず、区切りのない携帯の番号は伏せる。午後3時は15時', () => {
  assert.match(ctx.YSchema.maskBody('Check-in 05-03-2027'), /05-03-2027/);
  assert.match(ctx.YSchema.maskBody('TEL 09012345678'), /\[電話番号\]/);
  assert.equal(ctx.YDates.normalizeTime('午後3時'), '15:00');
  assert.equal(ctx.YDates.looseYmd('2026/12/12'), '2026-12-12');
  assert.equal(ctx.YDates.looseYmd('2027年1月8日'), '2027-01-08');
});

test('2回読んで食い違えば【要確認】', () => {
  const other = JSON.parse(JSON.stringify(reads['01_tabineko_new.txt']));
  other.rooms = [R('一棟貸し「さくら棟」', 'R1'), R('Momiji House', 'R2')];
  const d = plain(ctx.YFlow.decide(mailFor('01_tabineko_new.txt'),
    [{ ok: true, data: reads['01_tabineko_new.txt'] }, { ok: true, data: other }],
    Object.assign({ roomName: (id) => id, now: '2026-11-02 09:13:00' }, CHECK_CTX),
    { rows: [], nowMs: 0, firstSeenMs: 0 }));
  assert.equal(d.result, '要確認');
  assert.match(d.logReason, /2回読んで食い違った/);
});

test('AI が止まったら（残高切れなど）読み直しを続ける。一時の不調は30分で【要確認】', () => {
  const stop = [{ ok: false, error: 'balance', message: 'AI の前払いの残高がありません（402）', stop: true }];
  const blip = [{ ok: false, error: 'server', message: 'AI 側の不調（503）', retry: true }];
  const c = Object.assign({ roomName: (id) => id, now: 'x' }, CHECK_CTX);
  const m = mailFor('01_tabineko_new.txt');
  assert.equal(ctx.YFlow.decide(m, stop, c, { rows: [], nowMs: 10 * 60000, firstSeenMs: 0 }).result, 'やり直し');
  assert.equal(ctx.YFlow.decide(m, stop, c, { rows: [], nowMs: 300 * 60000, firstSeenMs: 0 }).result, 'やり直し');
  assert.equal(ctx.YFlow.decide(m, blip, c, { rows: [], nowMs: 10 * 60000, firstSeenMs: 0 }).result, 'やり直し');
  assert.equal(ctx.YFlow.decide(m, blip, c, { rows: [], nowMs: 31 * 60000, firstSeenMs: 0 }).result, '要確認');
  // 400 はそのメールだけの問題として扱う（全体の停止にするかは gas_main.js が同じ回の2通目で決める）
  assert.equal(ctx.YSchema.parseResponse(400, 'bad').error, 'request');
  assert.notEqual(ctx.YSchema.parseResponse(400, 'bad').stop, true);
});

// ---- 台帳 ----
function bookingOf(file) { return interpret(file).booking; }
const LCTX = { now: '2026-11-18 10:00:00', source: 'm1', roomName: (id) => ({ R1: 'さくら棟', R2: 'もみじ棟', R3: 'ひのき棟', R4: 'かえで棟' }[id] || id) };

test('台帳: 新規・同じ通知の2通目・変更・取消', () => {
  const L = ctx.YLedger;
  let rows = [];
  let ap = plain(L.apply(rows, bookingOf('01_tabineko_new.txt'), LCTX));
  assert.equal(ap.result, 'insert');
  rows = plain(L.applyOps(rows, ap.ops, LCTX.now));
  assert.equal(rows[0].key, 'TN-240581#R1');
  assert.equal(rows[0].stockClosed, '');
  assert.equal(plain(L.apply(rows, bookingOf('01_tabineko_new.txt'), LCTX)).result, 'duplicate');
  rows[0].memo = '係に伝えた';
  ap = plain(L.apply(rows, bookingOf('02_tabineko_change.txt'), LCTX));
  assert.equal(ap.result, 'update');
  rows = plain(L.applyOps(rows, ap.ops, LCTX.now));
  assert.equal(rows[0].checkin, '2026-12-12');
  assert.equal(rows[0].memo, '係に伝えた');
  assert.match(ap.history[0].detail, /チェックイン 2026-12-05→2026-12-12/);
  const cancel = Object.assign({}, bookingOf('02_tabineko_change.txt'), { kind: 'cancel' });
  ap = plain(L.apply(rows, cancel, LCTX));
  assert.equal(ap.result, 'cancel');
  rows = plain(L.applyOps(rows, ap.ops, LCTX.now));
  assert.equal(rows[0].status, '取消');
  assert.equal(plain(L.apply(rows, cancel, LCTX)).result, 'duplicate');
});

test('台帳: 2部屋の予約は2行。人数は部屋ごと。金額は1行目だけ', () => {
  const ap = plain(ctx.YLedger.apply([], bookingOf('04_soramame_new.txt'), LCTX));
  assert.equal(ap.ops.length, 2);
  assert.deepEqual(ap.ops.map((o) => [o.row.roomId, o.row.adults, o.row.children, o.row.amount]), [['R3', 2, 1, 98000], ['R4', 2, 0, '']]);
});

test('台帳: 元がない変更は notfound。同じ番号で内容の違う新規は conflict', () => {
  assert.equal(plain(ctx.YLedger.apply([], bookingOf('16_tabineko_change.txt'), LCTX)).result, 'notfound');
  let rows = plain(ctx.YLedger.applyOps([], ctx.YLedger.apply([], bookingOf('01_tabineko_new.txt'), LCTX).ops, 'x'));
  const other = Object.assign({}, bookingOf('01_tabineko_new.txt'), { checkin: '2026-12-07', checkout: '2026-12-08' });
  assert.equal(plain(ctx.YLedger.apply(rows, other, LCTX)).result, 'conflict');
});

test('台帳: メールの部屋替えは自動で当てず人に回す。フォームの部屋替えは当てる（チェックは消えない）', () => {
  let rows = plain(ctx.YLedger.applyOps([], ctx.YLedger.apply([], bookingOf('01_tabineko_new.txt'), LCTX).ops, 'x'));
  rows[0].stockClosed = true;
  const moved = JSON.parse(JSON.stringify(bookingOf('02_tabineko_change.txt')));
  moved.rooms = [{ id: 'R2', text: 'もみじ棟', adults: null, children: null }];
  const ap0 = plain(ctx.YLedger.apply(rows, moved, LCTX));
  assert.equal(ap0.result, 'conflict');
  assert.match(ap0.message, /部屋が増える・減る・替わる変更は、人が確かめる/);
  const form = { kind: 'change', site: '電話', numbers: [], checkin: '2026-12-05', nights: null, checkout: null, rooms: [{ id: 'R2' }], adults: 2, children: 0, breakfast: 'なし', flags: [] };
  const ap = plain(ctx.YLedger.applyByRoomDate(rows, form, 'R1', '2026-12-05', LCTX));
  rows = plain(ctx.YLedger.applyOps(rows, ap.ops, 'y'));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].roomId, 'R2');
  assert.equal(rows[0].roomName, 'もみじ棟');
  assert.equal(rows[0].checkout, '2026-12-06');
  assert.equal(rows[0].stockClosed, true);
});

test('台帳: 部屋替えの【要確認】に人が✓を付けたら（allowRoomMove）、1部屋から1部屋へ移す。2部屋以上は今までどおり人が直す（仮想試験運用 11/28）', () => {
  const L = ctx.YLedger;
  let rows = plain(L.applyOps([], L.apply([], bookingOf('01_tabineko_new.txt'), LCTX).ops, 'x'));
  const moved = JSON.parse(JSON.stringify(bookingOf('02_tabineko_change.txt')));
  moved.rooms = [{ id: 'R2', text: 'もみじ棟', adults: null, children: null }];
  const ap0 = plain(L.apply(rows, moved, LCTX));
  assert.equal(ap0.result, 'conflict');
  assert.match(ap0.message, /「これで登録」に✓を付けると、予約をその部屋に移します/);
  const ap = plain(L.apply(rows, moved, Object.assign({}, LCTX, { allowRoomMove: true })));
  assert.equal(ap.result, 'update');
  rows = plain(L.applyOps(rows, ap.ops, 'y'));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].roomId, 'R2');
  assert.equal(rows[0].checkin, '2026-12-12');
  // 2部屋の予約で部屋の組が変わるものは、✓でも移さない
  let two = plain(L.applyOps([], L.apply([], bookingOf('04_soramame_new.txt'), LCTX).ops, 'x'));
  const ch = JSON.parse(JSON.stringify(bookingOf('04_soramame_new.txt')));
  ch.kind = 'change';
  ch.rooms = [{ id: 'R3', text: 'x', adults: 2, children: 1 }, { id: 'R1', text: 'y', adults: 2, children: 0 }];
  const ap2 = plain(L.apply(two, ch, Object.assign({}, LCTX, { allowRoomMove: true })));
  assert.equal(ap2.result, 'conflict');
  assert.match(ap2.message, /台帳の部屋を手で直して/);
});

test('検算: 部屋の欄が1文字の名前（暁・雫・蘭・桐）だけでも、本文にその字があれば部屋を決める。本文にない字は今までどおり止める（仮想試験運用 11/28）', () => {
  const body = ctx.YSchema.chooseBody('', '<table><tr><th>予約番号</th><td>YK-9001</td></tr><tr><th>チェックイン</th><td>2026年12月26日(土)</td></tr>' +
    '<tr><th>チェックアウト</th><td>2026年12月27日(日)</td></tr><tr><th>お部屋</th><td>雫</td></tr><tr><th>人数</th><td>大人2名</td></tr></table>');
  const mail = { id: 'm1', subject: '【ゆけむりネット】ご予約成立のお知らせ（YK-9001）', from: 'x', body: body, receivedAt: '2026-12-01 10:00', receivedYmd: '2026-12-01' };
  const ai = A({ kind: 'new', site: 'ゆけむりネット', facility: '見本の宿', booking_numbers: ['YK-9001'], booking_number_text: 'YK-9001', guest_name: '試験 花子',
    checkin: D(2026, 12, 26, '土', null, '2026年12月26日(土)'), checkout: D(2026, 12, 27, '日', null, '2026年12月27日(日)'), nights: 1, nights_text: null,
    rooms: [R('雫', 'R4')], adults: 2, people_text: '大人2名' });
  const ok = plain(ctx.YCheck.interpret(ctx.YSchema.sanitize(ai, ROOMS.map((r) => r.id)), mail, CHECK_CTX));
  assert.equal(ok.status, 'ok', ok.reasons.join(','));
  assert.equal(ok.booking.rooms[0].id, 'R4');
  const ng = JSON.parse(JSON.stringify(ai));
  ng.rooms = [R('暁', 'R1')];
  const r2 = plain(ctx.YCheck.interpret(ctx.YSchema.sanitize(ng, ROOMS.map((r) => r.id)), mail, CHECK_CTX));
  assert.equal(r2.status, 'review');
  assert.match(r2.reasons.join(','), /部屋の書き方「暁」が本文にない/);
});

test('台帳: 書いていない部屋の行には手を出さない（部分の変更・部分の取消・共通の番号）', () => {
  const L = ctx.YLedger;
  let rows = plain(L.applyOps([], L.apply([], bookingOf('04_soramame_new.txt'), LCTX).ops, 'x'));
  assert.equal(rows.length, 2);
  // R3 だけを書いた変更 → 人に回す（R4 は取り消さない）
  const partial = JSON.parse(JSON.stringify(bookingOf('04_soramame_new.txt')));
  partial.kind = 'change';
  partial.rooms = partial.rooms.slice(0, 1);
  assert.equal(plain(L.apply(rows, partial, LCTX)).result, 'conflict');
  // R3 だけの取消 → R3 だけ取り消す
  const cancel3 = Object.assign({}, partial, { kind: 'cancel' });
  let ap = plain(L.apply(rows, cancel3, LCTX));
  assert.deepEqual(ap.ops.map((o) => o.key), ['SM-55102#R3']);
  // 部屋が読めない取消で、予約が2部屋 → 人に回す
  const cancelUnknown = Object.assign({}, partial, { kind: 'cancel', rooms: [{ id: null, text: '?' }] });
  assert.equal(plain(L.apply(rows, cancelUnknown, LCTX)).result, 'conflict');
  // 部屋の書いていない変更で、2部屋の行に合計の人数を入れない
  const noRooms = Object.assign({}, partial, { kind: 'change', rooms: [], adults: 9, checkin: '2026-12-27', checkout: '2026-12-28', nights: 1 });
  ap = plain(L.apply(rows, noRooms, LCTX));
  assert.equal(ap.result, 'update');
  ap.ops.forEach((o) => { assert.equal('adults' in o.set, false); assert.equal(o.set.checkin, '2026-12-27'); });
  // 番号が2件以上の予約に当たる（共通の番号）→ 人に回す
  rows = plain(L.applyOps(rows, L.apply(rows, bookingOf('01_tabineko_new.txt'), LCTX).ops, 'y'));
  const common = Object.assign({}, bookingOf('01_tabineko_new.txt'), { kind: 'cancel', numbers: ['TN-240581', 'SM-55102'], rooms: [] });
  const c = plain(L.apply(rows, common, LCTX));
  assert.equal(c.result, 'conflict');
  assert.match(c.message, /2件以上の予約に当たる/);
});

test('台帳: 予約番号のない予約の2通目・途中で止まったやり直しは2行にならない', () => {
  const L = ctx.YLedger;
  const b = bookingOf('12_official_form.txt');
  let rows = plain(L.applyOps([], L.apply([], b, Object.assign({}, LCTX, { source: 'm12' })).ops, 'x'));
  assert.equal(plain(L.apply(rows, b, Object.assign({}, LCTX, { source: 'm12' }))).result, 'duplicate');
  assert.equal(plain(L.apply(rows, b, Object.assign({}, LCTX, { source: 'other-mail' }))).result, 'duplicate');
  // 片方の氏名が空なら同じ予約とはみなさない（本物の重複予約を隠さない）
  const noName = Object.assign({}, b, { guest: '' });
  rows = plain(L.applyOps([], L.apply([], noName, Object.assign({}, LCTX, { source: 'tel-1' })).ops, 'x'));
  assert.equal(plain(L.apply(rows, b, Object.assign({}, LCTX, { source: 'm12' }))).result, 'insert');
});

test('【要確認】の「部屋」の欄に「?」が残っていたら登録も取消もしない', () => {
  const rv = { kind: '新規', roomIds: 'R2?', checkin: '2027/1/8', checkout: '2027-01-09', guest: '加藤 隆', numbers: 'TN-240990' };
  const r = plain(ctx.YFlow.bookingFromReview(rv, ROOMS));
  assert.equal(r.ok, false);
  assert.equal(r.problems[0], '「部屋」の欄に「?」が残っています。部屋の名前を入れて「?」を消してください');
  const c = plain(ctx.YFlow.bookingFromReview(Object.assign({}, rv, { kind: '取消', roomIds: '?' }), ROOMS));
  assert.equal(c.ok, false);
  const ok = plain(ctx.YFlow.bookingFromReview(Object.assign({}, rv, { roomIds: 'R2' }), ROOMS));
  assert.equal(ok.ok, true);
  assert.equal(ok.booking.checkin, '2027-01-08');
  // 「2027/1/8」と直した【要確認】でも、灰色の仮の予定は消えない
  const p = plain(ctx.YViews.calendarPlan([], [{ key: 'REV-9', done: false, register: false, roomIds: 'R2', guest: '加藤 隆', checkin: '2027/1/8', checkout: '2027/1/9' }], { R2: { name: 'もみじ棟', color: 'トマト' } }, {}));
  assert.equal(p[0].op, 'create');
});

test('台帳の手直し: 日付の書き方は読めるようにそろえ、読めない行の予定は消さずに知らせる', () => {
  const V = ctx.YViews;
  const byId = { R1: { name: 'さくら棟', color: 'フラミンゴ' } };
  const bad = { key: 'K#R1', _row: 5, status: '確定', roomId: 'R1', roomName: 'さくら棟', guest: '山田', checkin: '12/12', checkout: '2026-12-13', eventId: 'ev1', eventSig: 'x' };
  assert.equal(V.calendarPlan([bad], [], byId, {}).length, 0);
  assert.match(plain(V.ledgerProblems([bad]))[0].message, /台帳の5行目（山田）の日付が読めない/);
  const typo = Object.assign({}, bad, { checkin: '2026-12-12', status: '確定済み' });
  assert.equal(V.calendarPlan([typo], [], byId, {}).length, 0);
  assert.match(plain(V.ledgerProblems([typo]))[0].message, /状態「確定済み」が読めない/);
  assert.equal(V.normStatus(' 確定 '), '確定');
  assert.equal(V.normStatus('キャンセル'), '取消');
});

// ---- 見せ方 ----
// 11/21 の見本に合わせて、連泊は「1本の帯」から「チェックインの日だけの予定＋題名の★泊数」に変えた（要件4）。
// 前は予定の終わりがチェックアウト日（2泊なら2日分の帯）だったのを、チェックインの日の時刻つきの予定に替えて確かめる。
test('カレンダーの題名と、予定の操作の段取り', () => {
  const V = ctx.YViews;
  const row = { key: 'K#R1', status: '確定', channel: 'たびねこ予約', roomId: 'R1', roomName: '暁', guest: '山田 花子', checkin: '2026-12-12', checkout: '2026-12-14', nights: 2, adults: 2, children: 0, breakfast: 'なし', checkinTime: '15:00', flags: '定員?', eventId: '', eventSig: '' };
  assert.equal(V.title(row), '暁 山田 花子 2名★2');
  assert.equal(V.title(Object.assign({}, row, { nights: 1, checkout: '2026-12-13', children: 1 })), '暁 山田 花子 3名');
  const byId = { R1: { name: '暁', color: 'ブルーベリー' } };
  let ops = plain(V.calendarPlan([row], [], byId, {}));
  assert.equal(ops.length, 1);
  assert.equal(ops[0].op, 'create');
  assert.equal(ops[0].color, '9');
  // チェックインの日だけ。時刻はチェックインの予定時刻（書いていなければ設定の時刻）
  assert.equal(ops[0].start, '2026-12-12');
  assert.equal(ops[0].end, '2026-12-13');
  assert.equal(ops[0].time, '15:00');
  assert.match(ops[0].description, /確かめること: 定員\?/);
  const noTime = plain(V.calendarPlan([Object.assign({}, row, { checkinTime: '' })], [], byId, { defaultCheckinTime: '16:00' }));
  assert.equal(noTime[0].time, '16:00');
  const done = Object.assign({}, row, { eventId: 'ev1', eventSig: ops[0].sig });
  assert.equal(V.calendarPlan([done], [], byId, {}).length, 0);
  const moved = Object.assign({}, done, { checkin: '2026-12-13' });
  assert.equal(plain(V.calendarPlan([moved], [], byId, {}))[0].op, 'update');
  const cancelled = Object.assign({}, done, { status: '取消' });
  assert.equal(plain(V.calendarPlan([cancelled], [], byId, {}))[0].op, 'delete');
  const rv = { key: 'REV-1', done: false, register: false, roomIds: 'R1', guest: '加藤 隆', checkin: '2027-01-08', checkout: '2027-01-10', kind: '新規', eventId: '' };
  const p = plain(V.calendarPlan([], [rv], byId, {}));
  assert.equal(p[0].color, '8');
  assert.match(p[0].title, /^【要確認】暁 加藤 隆 人数\?★2$/);
  assert.equal(p[0].end, '2027-01-09');
});

test('カレンダーの題名: 宿研をまだ止めていない電話などの予約は頭に【宿研まだ】。止めたら外れる', () => {
  const V = ctx.YViews;
  const tel = { key: 'TEL#R2', status: '確定', channel: '電話', roomId: 'R2', roomName: '朝霧', guest: '田中', checkin: '2026-12-05', checkout: '2026-12-06', nights: 1, adults: 2, children: 0, stockClosed: false, eventId: '', eventSig: '' };
  assert.equal(V.title(tel), '【宿研まだ】朝霧 田中 2名');
  assert.equal(V.title(Object.assign({}, tel, { stockClosed: true })), '朝霧 田中 2名');
  const byId = { R2: { name: '朝霧', color: 'ミカン' } };
  const first = plain(V.calendarPlan([tel], [], byId, {}))[0];
  const done = Object.assign({}, tel, { eventId: 'ev9', eventSig: first.sig, stockClosed: true });
  const upd = plain(V.calendarPlan([done], [], byId, {}));
  assert.equal(upd[0].op, 'update');
  assert.equal(upd[0].title, '朝霧 田中 2名');
});

test('宿研の在庫止めの状態: 不要・まだ・済・戻すのがまだ・戻した', () => {
  const L = ctx.YLedger;
  const base = { status: '確定', checkin: '2026-12-05', checkout: '2026-12-06' };
  assert.equal(L.yadoState(Object.assign({ channel: 'たびねこ予約' }, base)), '不要');
  assert.equal(L.yadoState(Object.assign({ channel: '公式サイト' }, base)), '不要');
  assert.equal(L.yadoState(Object.assign({ channel: '電話', stockClosed: false }, base)), 'まだ');
  assert.equal(L.yadoState(Object.assign({ channel: 'FAX', stockClosed: true }, base)), '済');
  assert.equal(L.yadoState(Object.assign({ channel: 'メール直接', stockClosed: false }, base)), 'まだ');
  const cancelled = Object.assign({}, base, { status: '取消', channel: '電話' });
  assert.equal(L.yadoState(Object.assign({ stockClosed: true, stockReopened: false }, cancelled)), '戻すのがまだ');
  assert.equal(L.yadoState(Object.assign({ stockClosed: true, stockReopened: true }, cancelled)), '戻した');
  assert.equal(L.yadoState(Object.assign({ stockClosed: false }, cancelled)), '不要', 'まだ止めていないうちに取り消しなら、戻す物がない');
  const rows = [
    Object.assign({ key: 'a', channel: '電話', stockClosed: false, roomId: 'R2' }, base, { checkin: '2026-12-08', checkout: '2026-12-09' }),
    Object.assign({ key: 'b', channel: '電話', stockClosed: false, roomId: 'R1' }, base),
    Object.assign({ key: 'c', channel: '電話', stockClosed: false, roomId: 'R1' }, base, { checkin: '2026-11-01', checkout: '2026-11-02' }),
    Object.assign({ key: 'd', stockClosed: true, stockReopened: false, roomId: 'R4' }, cancelled)
  ];
  const p = plain(L.yadoPending(rows, '2026-12-01'));
  assert.deepEqual(p.stop.map((r) => r.key), ['b', 'a'], 'チェックインの早い順・泊まりが終わったものは出さない');
  assert.deepEqual(p.reopen.map((r) => r.key), ['d']);
});

test('宿研: 予約サイトの名前がない経路（空・メール・電話の書き方の揺れ）は直接の予約として「まだ」にする（監査の指摘）', () => {
  const L = ctx.YLedger;
  const base = { status: '確定', checkin: '2026-12-05', checkout: '2026-12-06', stockClosed: false };
  ['', 'メール', 'TEL', 'ＦＡＸ', '電話', '手入力'].forEach((c) => assert.equal(L.yadoState(Object.assign({ channel: c }, base)), 'まだ', c));
  ['たびねこ予約', 'Booking.com', '見本の宿 公式 予約フォーム', 'ねこのて予約エンジン'].forEach((c) => assert.equal(L.yadoState(Object.assign({ channel: c }, base)), '不要', c));
  // AI が「新規」と読んだ、予約サイトの名前のない直接のメールは、チェック欄つきで「まだ」で入る
  const r = plain(L.apply([], { kind: 'new', site: null, guest: '直接 太郎', numbers: [], checkin: '2026-12-05', checkout: '2026-12-06', nights: 1,
    rooms: [{ id: 'R1', text: '暁', adults: 2, children: 0 }], adults: 2, children: 0, breakfast: 'あり', flags: [] }, { now: 'x', source: 'm1', roomName: (id) => id }));
  assert.equal(r.ops[0].row.channel, 'メール');
  assert.equal(r.ops[0].row.stockClosed, false);
});

test('空きのまとめ: 部屋の分からない確定の行・状態の読めない行は空きにせず「確認中」に数え、台帳の困りごととして知らせる（監査の指摘）', () => {
  const V = ctx.YViews;
  const R3 = ROOMS.slice(0, 3);
  const byId = Object.fromEntries(R3.map((r) => [r.id, r]));
  const rows = [
    { key: 'a', status: '確定', roomId: 'R1', checkin: '2026-12-01', checkout: '2026-12-02', guest: '甲' },
    { key: 'b', status: '確定', roomId: '暁', checkin: '2026-12-01', checkout: '2026-12-02', guest: '乙', _row: 3 },
    { key: 'c', status: '確定済み', roomId: 'R2', checkin: '2026-12-02', checkout: '2026-12-03', guest: '丙', _row: 4 }
  ];
  const ops = plain(V.akiPlan(rows, [], R3, '2026-12-01', 2, {}));
  // 12/1: 部屋の分からない確定の行は部屋の決まらない確認中。12/2: 状態の読めない朝霧の行は、朝霧を空きから外して確認中（再確認の指摘）
  assert.deepEqual(ops.map((o) => o.title), ['空き2室（朝霧・若草） 確認中1', '空き2室（暁・若草） 確認中1']);
  // 部屋番号が空でも「部屋」の欄で部屋が分かれば、その部屋は埋まっている
  const byName = plain(V.akiPlan([{ key: 'd', status: '確定', roomId: '', roomName: '若草', checkin: '2026-12-01', checkout: '2026-12-02' }], [], R3, '2026-12-01', 1, {}));
  assert.equal(byName[0].title, '空き2室（暁・朝霧）');
  assert.match(plain(V.ledgerProblems([{ key: 'd', status: '確定', roomId: '', roomName: '若草', guest: '丁', checkin: '2026-12-01', checkout: '2026-12-02', _row: 5 }], byId))[0].message, /部屋番号が空/);
  const probs = plain(V.ledgerProblems(rows, byId));
  assert.deepEqual(probs.map((p) => p.kind), ['room', 'status']);
  assert.match(probs[0].message, /台帳の3行目（乙）の部屋番号「暁」が部屋シートにない/);
});

test('宿研: フォームの答え（はい・あとで）で印を付け、取り消しで「戻すのがまだ」にする。日付が変われば止め直す', () => {
  const L = ctx.YLedger;
  const c = { now: '2026-11-20 10:00:00', roomName: (id) => id, channel: '電話', source: 'FORM-1' };
  const bk = (o) => Object.assign({ kind: 'new', site: '電話', guest: '田中', numbers: ['TEL-1'], checkin: '2026-12-05', checkout: '2026-12-06', nights: 1,
    rooms: [{ id: 'R2', text: 'R2', adults: null, children: null }], adults: 2, children: 0, breakfast: 'あり', flags: [] }, o);
  const later = plain(L.apply([], bk({ yado: 'あとで' }), c));
  assert.equal(later.ops[0].row.stockClosed, false);
  const yes = plain(L.apply([], bk({ yado: 'はい' }), c));
  assert.equal(yes.ops[0].row.stockClosed, true);
  const rows = L.applyOps([], yes.ops, c.now);
  // 電話の取消: 止めていた予約は「戻すのがまだ」。フォームで「はい」なら戻した
  const cancel = plain(L.applyByRoomDate(rows, bk({ kind: 'cancel', numbers: [], yado: 'あとで' }), 'R2', '2026-12-05', c));
  assert.deepEqual(cancel.ops[0].set, { stockReopened: false });
  assert.equal(L.yadoState(L.applyOps(rows, cancel.ops, c.now)[0]), '戻すのがまだ');
  const cancelYes = plain(L.applyByRoomDate(rows, bk({ kind: 'cancel', numbers: [], yado: 'はい' }), 'R2', '2026-12-05', c));
  assert.equal(L.yadoState(L.applyOps(rows, cancelYes.ops, c.now)[0]), '戻した');
  // 日付の変更は止め直すまで「まだ」。フォームで「はい」なら済のまま
  const move = plain(L.applyByRoomDate(rows, bk({ kind: 'change', numbers: [], checkin: '2026-12-10', checkout: null, nights: null, yado: 'あとで' }), 'R2', '2026-12-05', c));
  assert.equal(move.ops[0].set.stockClosed, false);
  const moveYes = plain(L.applyByRoomDate(rows, bk({ kind: 'change', numbers: [], checkin: '2026-12-10', checkout: null, nights: null, yado: 'はい' }), 'R2', '2026-12-05', c));
  assert.equal(moveYes.ops[0].set.stockClosed, undefined);
  // 予約サイトの取消は宿研が戻すので、印を付けない
  const site = L.applyOps([], plain(L.apply([], bk({ site: 'たびねこ予約', numbers: ['TN-9'] }), { now: c.now, roomName: c.roomName })).ops, c.now);
  const sc = plain(L.apply(site, bk({ kind: 'cancel', site: 'たびねこ予約', numbers: ['TN-9'] }), { now: c.now, roomName: c.roomName }));
  assert.equal(sc.ops[0].set, undefined);
});

test('空きのまとめ: 「空き◯室（部屋の名前）」「満室」「全室空き」。【要確認】の部屋は空きに数えず「確認中」と添える', () => {
  const V = ctx.YViews;
  const R3 = ROOMS.slice(0, 3);
  const stay = (room, ci, co) => ({ key: room + ci, status: '確定', roomId: room, checkin: ci, checkout: co });
  const rows = [stay('R1', '2026-12-01', '2026-12-03'), stay('R2', '2026-12-02', '2026-12-03'), stay('R3', '2026-12-02', '2026-12-03'),
    Object.assign(stay('R3', '2026-12-04', '2026-12-05'), { status: '取消' })];
  const rv = [{ key: 'REV-1', done: false, register: false, roomIds: 'R2', guest: '加藤', checkin: '2026-12-03', checkout: '2026-12-04' },
    { key: 'REV-2', done: false, register: false, roomIds: 'R1?', guest: '森', checkin: '2026-12-04', checkout: '2026-12-05' }];
  const ops = plain(V.akiPlan(rows, rv, R3, '2026-12-01', 5, {}));
  assert.deepEqual(ops.map((o) => o.title), ['空き2室（朝霧・若草）', '満室', '空き2室（暁・若草） 確認中1', '全室空き 確認中1', '全室空き']);
  assert.deepEqual(ops.map((o) => o.color), ['', '11', '', '', '']);
  assert.ok(ops.every((o) => o.op === 'create' && o.target === 'aki' && o.time === '' && o.end === ctx.YDates.addDays(o.start, 1)));
  // 2回目は変わった日だけ
  const known = {};
  ops.forEach((o) => { known[o.key] = { eventId: 'e' + o.key, sig: o.sig }; });
  assert.equal(V.akiPlan(rows, rv, R3, '2026-12-01', 5, known).length, 0);
  const more = rows.concat([stay('R2', '2026-12-05', '2026-12-06')]);
  const again = plain(V.akiPlan(more, rv, R3, '2026-12-01', 5, known));
  assert.deepEqual(again.map((o) => [o.op, o.key, o.title]), [['update', '2026-12-05', '空き2室（暁・若草）']]);
});

test('稼働表: 部屋が横・日付が縦。同じ部屋・同じ日に2件で赤', () => {
  const rows = [
    { key: 'A#R1', status: '確定', roomId: 'R1', guest: '山田 花子', checkin: '2026-12-12', checkout: '2026-12-13', checkinTime: '15:00' },
    { key: 'B#R1', status: '確定', roomId: 'R1', guest: '松本 蓮', checkin: '2026-12-12', checkout: '2026-12-13', checkinTime: '18:00' },
    { key: 'C#R2', status: '確定', roomId: 'R2', guest: '佐藤 健太', checkin: '2026-12-11', checkout: '2026-12-14', checkinTime: '16:00' }
  ];
  const reviewsGuess = [{ key: 'REV-1', done: false, register: false, roomIds: 'R2?', guest: '加藤 隆', checkin: '2026-12-11', checkout: '2026-12-12' }];
  const g = plain(ctx.YViews.buildGrid(rows, reviewsGuess, ROOMS, '2026-12-11', 3));
  assert.deepEqual(g.values[0].slice(0, 4), ['日付', '曜', '暁', '朝霧']);
  assert.equal(g.values[0][g.values[0].length - 1], '部屋未定');
  assert.equal(g.values[2][2], '山田 花子様 IN 15:00 / 松本 蓮様 IN 18:00');
  assert.equal(g.backgrounds[2][2], '#f2a7a7');
  assert.equal(g.values[3][3], '佐藤 健太様');
  // AI の当て推量（R2?）の【要確認】は、朝霧の列ではなく「部屋未定」に出す
  assert.equal(g.values[1][3], '佐藤 健太様 IN 16:00');
  assert.match(g.values[1][g.values[0].length - 1], /\(要確認\)加藤 隆 部屋\?（朝霧\?）/);
  assert.equal(g.overlaps.length, 1);
});

// ---- 毎朝の一覧・集計 ----
test('毎朝の一覧: チェックイン・チェックアウト・朝食の数・重なる時間帯', () => {
  const base = { status: '確定', checkout: '2026-12-13', breakfast: 'あり', adults: 2, children: 0 };
  const rows = [
    Object.assign({ key: 'a', roomId: 'R1', roomName: 'さくら棟', guest: 'A', checkin: '2026-12-12', checkinTime: '15:00' }, base),
    Object.assign({ key: 'b', roomId: 'R2', roomName: 'もみじ棟', guest: 'B', checkin: '2026-12-12', checkinTime: '15:20' }, base),
    Object.assign({ key: 'c', roomId: 'R3', roomName: 'ひのき棟', guest: 'C', checkin: '2026-12-12', checkinTime: '15:40', breakfast: 'なし' }, base, { breakfast: 'なし' }),
    Object.assign({}, base, { key: 'd', roomId: 'R4', roomName: 'かえで棟', guest: 'D', checkin: '2026-12-10', checkout: '2026-12-12', checkinTime: '16:00', adults: 3 })
  ];
  const r = plain(ctx.YReports.morning({ today: '2026-12-12', rows, rooms: ROOMS, openReviews: [], stockPending: [], ignored: ['口コミ'], overlaps: [], aiStatus: 'OK', lastSuccess: 'x', consumables: [] }));
  assert.match(r.subject, /チェックイン3組・チェックアウト1組/);
  assert.match(r.text, /15時台に3組のチェックインが重なります/);
  assert.match(r.text, /今朝の朝食 3人分/);
  assert.match(r.text, /明朝の朝食 4人分/);
  // 12/15: 予約ではないと読んだメールは「見るだけでよいこと」。件名の「（すること◯件）」には数えない
  assert.match(r.text, /\nすること\n- ありません\n\n見るだけでよいこと\n- 予約ではないと読んだメール 1通（件名に予約のメールがなければ、そのままで大丈夫です）: 口コミ\n/);
  assert.doesNotMatch(r.subject, /すること|確かめること/);
  assert.deepEqual(r.todo, []);
  assert.equal(r.info.length, 1);
});

test('毎朝の紙: 1行目に宿の名前と日付・右上に作成時刻。並べ方は3つ（時間の順・部屋ごと・係ごと）。宿研の欄は0件なら出さない', () => {
  const R = (o) => Object.assign({ status: '確定', adults: 2, children: 0, breakfast: 'あり', channel: 'たびねこ予約', checkinTime: '15:00' }, o);
  const rows = [
    R({ key: 'a', roomId: 'R1', roomName: '暁', guest: '佐藤', checkin: '2026-11-24', checkout: '2026-11-26', nights: 2 }),
    R({ key: 'b', roomId: 'R8', roomName: '桐', guest: '吉田', checkin: '2026-11-23', checkout: '2026-11-25', nights: 2, checkinTime: '15:30' }),
    R({ key: 'c', roomId: 'R2', roomName: '朝霧', guest: '山本', checkin: '2026-11-25', checkout: '2026-11-26', nights: 1, adults: 3, checkinTime: '16:00' }),
    R({ key: 'd', roomId: 'R6', roomName: 'しおⅡ', guest: '伊藤', checkin: '2026-12-01', checkout: '2026-12-03', nights: 2, channel: '電話', stockClosed: false }),
    R({ key: 'e', roomId: 'R4', roomName: '雫', guest: '高橋', checkin: '2026-12-02', checkout: '2026-12-03', nights: 1, channel: '電話', status: '取消', stockClosed: true, stockReopened: false })
  ];
  const report = (list) => plain(ctx.YReports.morning({ today: '2026-11-25', rows: list, rooms: ROOMS, openReviews: [], yado: ctx.YLedger.yadoPending(list, '2026-11-25'),
    ignored: [], skipped: [], overlaps: [], aiStatus: 'OK', lastSuccess: '', consumables: [], madeAt: '6:00' }));
  const m = report(rows);
  assert.match(m.text, /宿研の在庫を止めていない予約: 12\/1\(火\) しおⅡ 伊藤様（電話）/);
  assert.match(m.text, /取り消しで宿研の在庫を戻していない予約: 12\/2\(水\) 雫 高橋様（電話）/);
  const P = (layout, rep) => ctx.YPrint.today(rep || m, { innName: '見本の宿', layout, madeAt: '6:00' });
  for (const layout of ['時間の順', '部屋ごと', '係ごと']) {
    const h = P(layout);
    // 見出しに今夜の予約のある部屋の数（暁の連泊と朝霧のイン。吉田様の桐はアウトなので数えない）
    assert.match(h, /<h3>見本の宿　11\/25\(水\) の予定<span class="booked">予約 2\/9室<\/span><\/h3>/, layout);
    assert.match(h, /<div class="made">11\/25 6:00 作成<\/div>/, layout);
    assert.match(h, /宿研の在庫を止めていない予約<\/b><br>12\/1\(火\)　しおⅡ　伊藤様（電話）/, layout);
    assert.match(h, /取り消しで宿研を戻していない予約<\/b><br>12\/2\(水\)　雫　高橋様（電話）/, layout);
    assert.match(h, /<b>明日 11\/26\(木\)<\/b>　朝食 5名（2部屋）／アウト 暁・朝霧／イン なし/, layout);
    assert.doesNotMatch(h, /undefined|null|NaN|R[1-9]\b/, layout);
  }
  const t = P('時間の順');
  assert.match(t, /朝食　<span class="big">4名<\/span>（2部屋）/);
  assert.match(t, /チェックアウト　1組<\/h4><table><tr><td class="nw">桐<\/td><td>吉田様<\/td><td>2泊<\/td>/);
  assert.match(t, /チェックイン　1組/);
  assert.match(t, /連泊中<\/h4><table><tr><td class="nw">暁<\/td><td>佐藤様<\/td><td>2泊目／2泊<\/td>/);
  const r = P('部屋ごと');
  assert.equal((r.match(/<tr class="room">/g) || []).length, 9, '9部屋が1行ずつ');
  assert.match(r, /<b>ひなた<\/b><\/td><td class="nw"><span class="muted">空き<\/span>/);
  assert.match(r, /<b>朝霧<\/b><\/td><td class="nw">イン 16:00<\/td><td>山本様 3名<\/td>/);
  const k = P('係ごと');
  ['朝食係', '掃除係', 'フロント', '申し送り（手書き）'].forEach((w) => assert.ok(k.indexOf(w) >= 0, w));
  assert.match(k, /しっかり掃除（アウト）: <b>桐<\/b>/);
  // 知らせが0件の日は欄ごと出さない。並べ方の名前が違えば時間の順
  const quiet = report(rows.slice(0, 3));
  assert.doesNotMatch(P('時間の順', quiet), /class="alertbox"/);
  assert.match(ctx.YPrint.today(quiet, { layout: 'ちがう' }), /連泊中/);
});

test('毎朝の紙: 重なりはどの並べ方の紙にも枠で出す。日付は「12/30(水)」の形でメールと紙をそろえる（仮想試験運用 11/28）', () => {
  const R = (o) => Object.assign({ status: '確定', adults: 2, children: 0, breakfast: 'なし', channel: 'たびねこ予約', nights: 2 }, o);
  const rows = [R({ key: 'a', roomId: 'R2', roomName: '朝霧', guest: '福田', checkin: '2026-12-26', checkout: '2026-12-28', checkinTime: '16:00' }),
    R({ key: 'b', roomId: 'R2', roomName: '朝霧', guest: 'Ava Martin', checkin: '2026-12-26', checkout: '2026-12-28', checkinTime: '17:00' })];
  const ov = ctx.YViews.findOverlaps(rows, { R2: { id: 'R2', name: '朝霧' } });
  assert.equal(plain(ov).length, 1);
  // 12/15: お名前に「様」と予約元を付けた
  assert.equal(ctx.YViews.overlapText(ov[0]), '朝霧 12/26(土) から2泊: 福田様（たびねこ予約） と Ava Martin様（たびねこ予約）');
  const m = ctx.YReports.morning({ today: '2026-12-26', rows, rooms: ROOMS, openReviews: [], yado: { stop: [], reopen: [] }, ignored: [], skipped: [], overlaps: ov, aiStatus: 'OK', lastSuccess: '', consumables: [] });
  assert.match(m.text, /\nすること（1件。予約の担当の方）\n- 同じ部屋・同じ日に予約が2件: 朝霧 12\/26\(土\) から2泊: 福田様（たびねこ予約） と Ava Martin様（たびねこ予約） → どちらかの部屋を替えるか、取り消すかを決めて、台帳を直します（手順は【重なり】のメールにあります）\n/);
  assert.match(m.subject, /（すること1件）$/);
  ctx.YPrint.LAYOUTS.forEach((layout) => {
    const h = ctx.YPrint.today(m, { innName: '見本の宿', layout, madeAt: '6:00' });
    assert.match(h, /同じ部屋・同じ日に予約が2件<\/b><br>朝霧 12\/26\(土\) から2泊: 福田様（たびねこ予約） と Ava Martin様（たびねこ予約）<br><span class="hint">予約の担当の方が、どちらかの部屋を替えるか、取り消すかを決めて、台帳を直します。直すと、この欄から消えます<\/span>/, layout);
  });
});

test('毎朝の紙（部屋ごと）: 同じ部屋・同じ日に2組のチェックインがあっても、両方出す（監査の指摘）', () => {
  const R = (o) => Object.assign({ status: '確定', adults: 2, children: 0, breakfast: 'あり', channel: 'メール直接', checkout: '2026-12-13', nights: 1 }, o);
  const rows = [R({ key: 'a', roomId: 'R1', roomName: '暁', guest: '山田', checkin: '2026-12-12', checkinTime: '15:00' }),
    R({ key: 'b', roomId: 'R1', roomName: '暁', guest: '松本', checkin: '2026-12-12', checkinTime: '18:00' })];
  const m = plain(ctx.YReports.morning({ today: '2026-12-12', rows, rooms: ROOMS, openReviews: [], yado: { stop: [], reopen: [] }, ignored: [], skipped: [], overlaps: [], aiStatus: 'OK', lastSuccess: '', consumables: [] }));
  const h = ctx.YPrint.today(m, { innName: '見本の宿', layout: '部屋ごと', madeAt: '6:00' });
  assert.match(h, /イン 15:00・18:00<\/td><td>山田様 2名 ／ 松本様 2名/);
  // 連泊中の組と今日のインが同じ部屋で重なっても、両方出す（再確認の指摘）
  const rows2 = rows.concat([R({ key: 'c', roomId: 'R1', roomName: '暁', guest: '吉田', checkin: '2026-12-11', checkout: '2026-12-14', nights: 3, checkinTime: '15:00' })]);
  const m3 = plain(ctx.YReports.morning({ today: '2026-12-12', rows: rows2, rooms: ROOMS, openReviews: [], yado: { stop: [], reopen: [] }, ignored: [], skipped: [], overlaps: [], aiStatus: 'OK', lastSuccess: '', consumables: [] }));
  assert.match(ctx.YPrint.today(m3, { layout: '部屋ごと' }), /イン 15:00・18:00・連泊<\/td><td>吉田様 2名（2\/3泊） ／ 山田様 2名 ／ 松本様 2名<\/td><td>2名/);
  assert.match(ctx.YPrint.today(m, { layout: '時間の順' }), /メールで直接/);
});

test('週と月の集計（週をまたぐ泊まりは週の中の泊数だけ数える）', () => {
  const rows = [
    { key: 'x#R1', status: '確定', roomId: 'R1', channel: 'たびねこ予約', checkin: '2026-11-15', checkout: '2026-11-18', adults: 2, children: 0, amount: 50000 },
    { key: 'y#R2', status: '確定', roomId: 'R2', channel: '電話', checkin: '2026-11-20', checkout: '2026-11-21', adults: 3, children: 1, amount: '' },
    { key: 'z#R3', status: '取消', roomId: 'R3', channel: '電話', checkin: '2026-11-20', checkout: '2026-11-22', adults: 2, children: 0 }
  ];
  const w = plain(ctx.YReports.week(rows, '2026-11-16', [{ name: 'バスタオル', perGroup: 0, perPersonNight: 1, unit: '枚' }]));
  assert.equal(w.personNights, 2 * 2 + 4);
  assert.equal(w.groups, 1);
  assert.deepEqual(w.items, [{ name: 'バスタオル', qty: 8, unit: '枚' }]);
  const m = plain(ctx.YReports.month(rows, 2026, 11, 8));
  assert.equal(m.roomNights, 4);
  assert.equal(m.occupancy, Math.round(4 / 240 * 1000) / 10);
  assert.deepEqual(m.byChannel, { 'たびねこ予約': 1, '電話': 1 });
  assert.equal(m.amount, 50000);
});

test('月の集計: 棟ごとと土日祝・平日（同じ部屋の同じ夜は1つ・部屋の決まらない夜は別に数える・祝日が読めないときは土日だけ）', () => {
  const rooms = [{ id: 'R1', name: '暁' }, { id: 'R2', name: '朝霧' }, { id: 'R3', name: '若草' }];
  const rows = [
    // 11/20(金)〜24(火): 暁 4泊（20金・21土・22日・23月祝）
    { key: 'a#R1', status: '確定', roomId: 'R1', channel: '電話', checkin: '2026-11-20', checkout: '2026-11-24', adults: 2, children: 0 },
    // 同じ予約の知らせが2通（暁の 11/21 が重なる）
    { key: 'b#R1', status: '確定', roomId: 'R1', channel: '電話', checkin: '2026-11-21', checkout: '2026-11-22', adults: 2, children: 0 },
    // 部屋番号が空でも「部屋」の欄の名前で分かる（朝霧 11/25 水）
    { key: 'c#', status: '確定', roomId: '', roomName: '朝霧', channel: '電話', checkin: '2026-11-25', checkout: '2026-11-26', adults: 1, children: 0 },
    // 部屋の決まらない行（11/28 土）
    { key: 'd#', status: '確定', roomId: 'R?', roomName: 'しお', channel: '電話', checkin: '2026-11-28', checkout: '2026-11-29', adults: 1, children: 0 },
    // 月をまたぐ（11/30 月 だけが11月）
    { key: 'e#R3', status: '確定', roomId: 'R3', channel: '電話', checkin: '2026-11-30', checkout: '2026-12-02', adults: 2, children: 0 },
    // 取消は数えない
    { key: 'f#R2', status: '取消', roomId: 'R2', channel: '電話', checkin: '2026-11-21', checkout: '2026-11-23', adults: 2, children: 0 }
  ];
  const m = plain(ctx.YReports.month(rows, 2026, 11, rooms, ['2026-11-03', '2026-11-23']));
  assert.deepEqual(m.rooms.map((r) => [r.name, r.nights, r.occupancy]), [['暁', 4, 13.3], ['朝霧', 1, 3.3], ['若草', 1, 3.3]]);
  assert.equal(m.unassigned, 1);
  assert.equal(m.roomNights, 7);
  assert.equal(m.occupancy, Math.round(7 / 90 * 1000) / 10);
  // 2026年11月: 土日は9日（1日が日曜）。祝日は 3(火)・23(月) で、土日祝は11日・平日は19日
  assert.deepEqual([m.weekend.days, m.weekday.days], [11, 19]);
  // 土日祝の夜は 暁の21土・22日・23祝 と しおの28土。平日の夜は 暁の20金・朝霧の25水・若草の30月
  assert.deepEqual([m.weekend.nights, m.weekday.nights], [4, 3]);
  assert.equal(m.weekend.occupancy, Math.round(4 / 33 * 1000) / 10);
  assert.equal(m.weekday.occupancy, Math.round(3 / 57 * 1000) / 10);
  assert.equal(m.holidaysKnown, true);
  // 祝日が読めない（null）ときは土日だけで分け、23(月) は平日に入る
  const n = plain(ctx.YReports.month(rows, 2026, 11, rooms, null));
  assert.equal(n.holidaysKnown, false);
  assert.deepEqual([n.weekend.days, n.weekend.nights, n.weekday.nights], [9, 3, 4]);
  // 部屋の数だけを渡す前の呼び方は、前と同じ数え方（棟ごとは空）
  const o = plain(ctx.YReports.month(rows, 2026, 11, 3));
  assert.deepEqual([o.roomNights, o.rooms.length, o.unassigned], [8, 0, 0]);
});

test('毎月1日の朝の一覧に、先月の土日祝・平日と棟ごとの稼働率が出る（祝日が読めないときはそう書く）', () => {
  const rows = [
    { key: 'a#R1', status: '確定', roomId: 'R1', roomName: '暁', guest: '山田', channel: '電話', checkin: '2026-11-21', checkout: '2026-11-23', adults: 2, children: 0 },
    { key: 'b#', status: '確定', roomId: '', roomName: '?', guest: '佐藤', channel: '電話', checkin: '2026-11-25', checkout: '2026-11-26', adults: 1, children: 0 }
  ];
  const base = { today: '2026-12-01', rows, rooms: ROOMS, openReviews: [], yado: { stop: [], reopen: [] }, ignored: [], skipped: [], overlaps: [], aiStatus: 'OK', lastSuccess: '', consumables: [] };
  const m = plain(ctx.YReports.morning(Object.assign({ holidays: ['2026-11-03', '2026-11-23'] }, base)));
  assert.match(m.text, /11月のまとめ: 宿泊 3室泊・稼働率 1.1%・延べ5人泊・予約 2件\n  土日祝 2%・平日 0.6%\n  棟ごと: 暁 6.7%・朝霧 0%・若草 0%・雫 0%・しおⅠ 0%・しおⅡ 0%・蘭 0%・桐 0%・ひなた 0%・部屋の決まっていない夜 1泊\n/);
  const n = plain(ctx.YReports.morning(Object.assign({ holidays: null }, base)));
  assert.match(n.text, /  土日祝 [\d.]+%・平日 [\d.]+%（祝日が読めなかったので、土日だけで分けました）\n/);
  // 1日でない日は、月のまとめを出さない
  const o = plain(ctx.YReports.morning(Object.assign({}, base, { today: '2026-12-02', holidays: [] })));
  assert.doesNotMatch(o.text, /月のまとめ|棟ごと/);
});

test('月の集計: 仕組みを入れた月は入れた日から数え、入れる前の月は数を出さない（12/7 夜）', () => {
  const rows = [
    { key: 'a#R1', status: '確定', roomId: 'R1', roomName: '暁', guest: '山田', channel: '電話', checkin: '2026-11-10', checkout: '2026-11-12', adults: 2, children: 0 },
    { key: 'b#R2', status: '確定', roomId: 'R2', roomName: '朝霧', guest: '佐藤', channel: '電話', checkin: '2026-11-20', checkout: '2026-11-22', adults: 1, children: 0 }
  ];
  const hol = ['2026-11-03', '2026-11-23'];
  // 入れた月（11/16 に入れた）: 11/16〜11/30 の15日で数える。その前の夜は数えない
  const nov = plain(ctx.YReports.month(rows, 2026, 11, ROOMS, hol, '2026-11-16'));
  assert.equal(nov.before, false);
  assert.equal(nov.startDay, '2026-11-16');
  assert.equal(nov.days, 15);
  assert.equal(nov.roomNights, 2);
  assert.equal(nov.occupancy, 1.5);  // 2 ÷ (9部屋 × 15日)
  assert.deepEqual(nov.rooms.slice(0, 2).map((r) => [r.name, r.occupancy]), [['暁', 0], ['朝霧', 13.3]]);
  assert.equal(nov.bookings, 1);
  // 11/16〜11/30 の土日祝は 21・22・23（祝）・28・29 の5日。朝霧の2泊は 11/20（金）と 11/21（土）
  assert.deepEqual([nov.weekend.days, nov.weekday.days, nov.weekend.nights, nov.weekday.nights], [5, 10, 1, 1]);
  // 入れる前の月
  const oct = plain(ctx.YReports.month(rows, 2026, 10, ROOMS, hol, '2026-11-16'));
  assert.deepEqual([oct.before, oct.days, oct.roomNights, oct.occupancy, oct.startDay], [true, 0, 0, 0, '']);
  // 入れた月のあとの月は前のまま、月の全部
  const dec = plain(ctx.YReports.month(rows, 2026, 12, ROOMS, hol, '2026-11-16'));
  assert.deepEqual([dec.before, dec.startDay, dec.days], [false, '', 31]);
  // 1日に入れた月も前のまま。入れた日を渡さなければ前のまま
  assert.deepEqual([plain(ctx.YReports.month(rows, 2026, 11, ROOMS, hol, '2026-11-01')).startDay, plain(ctx.YReports.month(rows, 2026, 11, ROOMS, hol)).roomNights], ['', 4]);

  // 毎月1日の朝の一覧: 先月が入れた月なら「（11/16から）」、入れる前の月なら先月のまとめを出さない
  const base = { today: '2026-12-01', rows, rooms: ROOMS, holidays: hol, openReviews: [], yado: { stop: [], reopen: [] }, ignored: [], skipped: [], overlaps: [], aiStatus: 'OK', lastSuccess: '', consumables: [] };
  const m = plain(ctx.YReports.morning(Object.assign({ since: '2026-11-16' }, base)));
  assert.match(m.text, /11月のまとめ（11\/16から）: 宿泊 2室泊・稼働率 1\.5%・延べ2人泊・予約 1件\n  土日祝 2\.2%・平日 1\.1%\n  棟ごと: 暁 0%・朝霧 13\.3%/);
  const n = plain(ctx.YReports.morning(Object.assign({ since: '2026-12-01' }, base)));
  assert.doesNotMatch(n.text, /月のまとめ|棟ごと/);
  const o = plain(ctx.YReports.morning(Object.assign({ since: '2026-10-20' }, base)));
  assert.match(o.text, /11月のまとめ: 宿泊 4室泊/);
});

// ---- GAS から名前で呼ぶ関数 ----
test('メニューと自動実行から名前で呼ぶ関数が全部ある', () => {
  ctx.Y_HANDLERS.forEach((name) => assert.equal(typeof ctx[name], 'function', name));
});

// ---- 本物の Gemini で見つかった読み方（2026-11-19） ----
const clone = (o) => JSON.parse(JSON.stringify(o));

test('抜き出しに年がないのに AI が年を補っても、補った年が同じなら止めない（違えば止める）', () => {
  const ai = clone(reads['10_official_ja_new.txt']);
  ai.rooms = [R('離れ・蘭', 'R7', 2, 0)];  // 部屋は部屋の欄で決まる形にして、年の確かめだけを見る（施設名だけでは決めないため）
  ai.checkout = { year: 2026, month: 12, day: 19, weekday_text: '土', time: null, text: '12月19日(土)' };
  const r = interpret('10_official_ja_new.txt', ai);
  assert.equal(r.status, 'ok', r.reasons.join());
  assert.equal(r.booking.checkout, '2026-12-19');
  ai.checkout.year = 2027;
  assert.match(interpret('10_official_ja_new.txt', ai).reasons.join(), /チェックアウトの年が抜き出しと合わない/);
});

test('泊数の抜き出しが「3」だけでも、日付が両方読めて泊数と合えば止めない（合わなければ止める）', () => {
  const ai = clone(reads['11_official_en_new.txt']);
  ai.nights = 3; ai.nights_text = '3';
  const r = interpret('11_official_en_new.txt', ai);
  assert.equal(r.status, 'ok', r.reasons.join());
  ai.nights = 2; ai.nights_text = '2';
  assert.match(interpret('11_official_en_new.txt', ai).reasons.join(), /泊数と日付が合わない/);
  // チェックアウトが読めず泊数だけで決めるときは、「3」だけの抜き出しでは決めない
  const ai2 = clone(reads['11_official_en_new.txt']);
  ai2.checkout = { year: null, month: null, day: null, weekday_text: null, time: null, text: null };
  ai2.nights = 3; ai2.nights_text = '3';
  assert.equal(interpret('11_official_en_new.txt', ai2).status, 'review');
});

test('変更の通知でチェックアウトの抜き出しが変更前の行なら、自動では入れない', () => {
  const ai = clone(reads['02_tabineko_change.txt']);
  ai.checkout = { year: 2026, month: 12, day: 13, weekday_text: '日', time: '10:00', text: '2026年12月6日（日）10:00' };
  assert.equal(interpret('02_tabineko_change.txt', ai).status, 'review');
});

test('名前の「様」とかっこのフリガナは除く（かっこの中がカタカナでないときは残す）', () => {
  const ai = clone(reads['17_official_ja_new.txt']);
  ai.guest_name = '山口 翔太 様';
  assert.equal(interpret('17_official_ja_new.txt', ai).booking.guest, '山口 翔太');
  ai.guest_name = '加藤 隆[カトウ タカシ]';
  assert.equal(interpret('17_official_ja_new.txt', ai).booking.guest, '加藤 隆');
  ai.guest_name = '山田 花子（ヤマダ ハナコ）様';
  assert.equal(interpret('17_official_ja_new.txt', ai).booking.guest, '山田 花子');
  ai.guest_name = 'John Miller (2 guests)';
  assert.equal(interpret('17_official_ja_new.txt', ai).booking.guest, 'John Miller (2 guests)');
});

test('変更の通知は変更後の行から抜き出すよう AI に頼んでいる', () => {
  const p = ctx.YSchema.buildPrompt(mailFor('02_tabineko_change.txt'), ROOMS, { innName: 'いなか宿 こもれび', officialFormIsBooking: true });
  assert.match(p, /変更前の行は使わない/);
  assert.match(p, /Nights: 3/);
});

test('宿研の知らせのメール: 新規は「止めて」・取消は「戻して」・日付の変わった変更は「直して」。電話番号とお名前は入れない', () => {
  const R = (o) => Object.assign({ key: 'TEL-1#R1', channel: '電話', status: '確定', guest: '試験 花子', phone: '090-1111-2222', roomId: 'R1', roomName: '暁',
    checkin: '2026-12-08', checkout: '2026-12-10', nights: 2, adults: 2, children: 0, stockClosed: false }, o);
  const m = ctx.YLedger.yadoMail(R({}), 'new');
  assert.equal(m.subject, '【宿研を止めてください】電話の予約 暁 12/8〜2泊 2名');
  assert.match(m.body, /^電話で予約を受けました。宿研の在庫を止めてください。/);
  assert.match(m.body, /部屋: 暁\n日付: 12\/8\(火\)〜12\/10\(木\)（2泊）\n人数: 大人2\n予約元: 電話/);
  assert.match(m.body, /止めたら台帳の「宿研を止めた」に✓を付けてください。/);
  for (const x of [m.subject, m.body]) {
    assert.doesNotMatch(x, /090|1111|試験|花子/, '電話番号とお名前は入れない');
    assert.doesNotMatch(x, /R\d|undefined|null|NaN|まだ|戻すのがまだ/, '内部の記号を出さない');
  }
  const kids = ctx.YLedger.yadoMail(R({ adults: 2, children: 1 }), 'new');
  assert.match(kids.subject, / 3名$/);
  assert.match(kids.body, /人数: 大人2・子ども1/);
  const ch = ctx.YLedger.yadoMail(R({ checkin: '2026-12-22', checkout: '2026-12-24', roomId: 'R3', roomName: '若草' }), 'change');
  assert.equal(ch.subject, '【宿研を直してください】電話の予約の変更 若草 12/22〜2泊 2名');
  assert.match(ch.body, /前の日の在庫を戻して、新しい日を止めてください/);
  const cancel = ctx.YLedger.yadoMail(R({ status: '取消', stockClosed: true, stockReopened: false, roomId: 'R2', roomName: '朝霧', checkin: '2026-12-09', checkout: '2026-12-10', nights: 1 }), 'cancel');
  assert.equal(cancel.subject, '【宿研を戻してください】電話の予約の取消 朝霧 12/9〜1泊 2名');
  assert.match(cancel.body, /戻したら台帳の「宿研を戻した」に✓を付けてください。/);
  // 送らないもの: 「はい」（止めた）・止める前に取り消した予約・戻した・予約サイトの予約
  assert.equal(ctx.YLedger.yadoMail(R({ stockClosed: true }), 'new'), null);
  assert.equal(ctx.YLedger.yadoMail(R({ status: '取消', stockClosed: false }), 'cancel'), null);
  assert.equal(ctx.YLedger.yadoMail(R({ status: '取消', stockClosed: true, stockReopened: true }), 'cancel'), null);
  assert.equal(ctx.YLedger.yadoMail(R({ channel: 'たびねこ予約' }), 'new'), null);
});

test('予約のある部屋の数（「予約 7/9室」）: 部屋の数から空きを引いた数。部屋の決まった確認中は数え、決まらない確認中は数えない。分母は部屋の数', () => {
  const R = (o) => Object.assign({ status: '確定', adults: 2, children: 0, channel: 'たびねこ予約' }, o);
  const rows = [
    R({ key: 'a', roomId: 'R1', guest: '佐藤', checkin: '2026-12-07', checkout: '2026-12-09' }),   // 連泊中
    R({ key: 'b', roomId: 'R2', guest: '吉田', checkin: '2026-12-06', checkout: '2026-12-08' }),   // 今日アウト（数えない）
    R({ key: 'c', roomId: 'R3', guest: '山本', checkin: '2026-12-08', checkout: '2026-12-09' }),   // 今日イン
    R({ key: 'd', roomId: 'R3', guest: '重なり', checkin: '2026-12-08', checkout: '2026-12-09' }), // 同じ部屋に2件でも1部屋
    R({ key: 'e', roomId: 'R4', guest: '取消', checkin: '2026-12-08', checkout: '2026-12-09', status: '取消' })
  ];
  const reviews = [
    { key: 'v1', roomIds: 'R5', guest: '確認中', checkin: '2026-12-08', checkout: '2026-12-09', done: false, register: false },
    { key: 'v2', roomIds: '', guest: '部屋?', checkin: '2026-12-08', checkout: '2026-12-09', done: false, register: false },
    { key: 'v3', roomIds: 'R6', guest: '済み', checkin: '2026-12-08', checkout: '2026-12-09', done: true, register: false }
  ];
  const b = plain(ctx.YViews.bookedOn(rows, reviews, ROOMS, '2026-12-08'));
  assert.deepEqual(b, { booked: 3, total: 9, full: false, text: '予約 3/9室' });
  // 空きのカレンダーと食い違わない（予約＋空き＝部屋の数。部屋の決まらない確認中は「確認中」と添えるだけ）
  const a = ctx.YViews.akiOf(ctx.YViews.occupancy(rows, reviews, ROOMS, '2026-12-08', 1)[0], ROOMS);
  assert.equal(a.free.length + b.booked, 9);
  assert.match(a.title, /^空き6室（.*） 確認中2$/);
  // 分母は部屋シートの部屋の数（9を書き込んでいない）
  const ten = ROOMS.concat([{ id: 'R10', name: '十', aliases: '', capacity: 2, color: '', order: 10, hex: '' }]);
  assert.equal(ctx.YViews.bookedOn(rows, reviews, ten, '2026-12-08').text, '予約 3/10室');
  const fullRows = ROOMS.map((r, i) => R({ key: 'f' + i, roomId: r.id, guest: 'x', checkin: '2026-12-08', checkout: '2026-12-09' }));
  assert.deepEqual(plain(ctx.YViews.bookedOn(fullRows, [], ROOMS, '2026-12-08')), { booked: 9, total: 9, full: true, text: '予約 9/9室' });
  assert.equal(ctx.YViews.bookedOn([], [], ROOMS, '2026-12-08').text, '予約 0/9室');
  // 毎朝のメールの本文の1行目にも出る。満室の日の紙は赤い字
  const m = plain(ctx.YReports.morning({ today: '2026-12-08', rows: fullRows, rooms: ROOMS, openReviews: [], yado: { stop: [], reopen: [] },
    ignored: [], skipped: [], overlaps: [], aiStatus: 'OK', lastSuccess: '', consumables: [] }));
  assert.equal(m.text.split('\n')[0], '今日 12/8(火)　予約 9/9室');
  assert.equal(m.sheet[0][0], '今日 12/8(火)　予約 9/9室');
  assert.match(ctx.YPrint.today(m, { innName: '見本の宿' }), /<span class="booked full">予約 9\/9室<\/span>/);
});

test('メールの HTML の版（11/28）: 中身は文字の版と同じで、URL はリンク。記号は書き換え、改行は残す', () => {
  const html = ctx.YReports.mailHtml('A < B & "C"\n- 一覧（https://example.com/a?x=1&y=2）。\n\nスプレッドシート: https://docs.google.com/spreadsheets/d/ss-1/edit');
  assert.match(html, /^<div style="white-space:pre-wrap;/);
  assert.match(html, /A &lt; B &amp; &quot;C&quot;<br>/);
  // 全角のかっこや句点はリンクに含めない。& は &amp; のまま href に入る
  assert.match(html, /（<a href="https:\/\/example\.com\/a\?x=1&amp;y=2">https:\/\/example\.com\/a\?x=1&amp;y=2<\/a>）。/);
  assert.match(html, /<br><br>スプレッドシート: <a href="https:\/\/docs\.google\.com\/spreadsheets\/d\/ss-1\/edit">https:\/\/docs\.google\.com\/spreadsheets\/d\/ss-1\/edit<\/a><\/div>$/);
  assert.doesNotMatch(html, /\n/);
  // 文の終わりの半角の記号もリンクに含めない
  assert.match(ctx.YReports.mailHtml('see https://example.com/x.'), /<a href="https:\/\/example\.com\/x">https:\/\/example\.com\/x<\/a>\./);
});

// ---- 実物の形（11/28 に届いた予約メールの形を写した架空のメール）----
const JALAN2 = {
  id: 'jalan-2room', subject: 'じゃらん予約通知確認', from: "'じゃらん予約サービス' via 見本の宿 しお <yk000000@kansai-yadoken.example>",
  body: '●予約番号:0ABC1D2E\n●宿泊日時:2027年02月17日(水) 16:00\n●泊数:1泊\n●部屋タイプ:【しお】<1日2棟>入り江をのぞむ石造りの静かな離れ\n●プラン:│素泊まり│<早割30日前まで>\n●部屋数:2室\n',
  receivedAt: '2026-11-16 10:12', receivedYmd: '2026-11-16'
};
const JALAN2_AI = A({
  kind: 'new', site: 'じゃらん', facility: '見本の宿 しお', booking_numbers: ['0ABC1D2E'], booking_number_text: '0ABC1D2E',
  checkin: D(2027, 2, 17, '水', '16:00', '2027年02月17日(水) 16:00'), nights: 1, nights_text: '1泊',
  rooms: [R('【しお】<1日2棟>入り江をのぞむ石造りの静かな離れ', 'R5')], breakfast: 'no'
});
function decideTwice(mail, a1, a2, rows) {
  return plain(ctx.YFlow.decide(mail, [{ ok: true, data: a1 }, { ok: true, data: a2 || a1 }],
    Object.assign({ roomName: (id) => id, now: '2026-11-16 10:20:00' }, CHECK_CTX), { rows: rows || [], nowMs: 0, firstSeenMs: 0 }));
}

test('「部屋数: 2室」なのに部屋が1つしか読めないときは【要確認】。「部屋」の欄に「?」を残し、仮の予定の題名と空きの確認中に2室を出す（実物の形 11/28）', () => {
  // しお（組の部屋）の2室は、しおⅠとⅡの両方に入る（12/1。下のテスト）。組でない部屋で確かめる
  // 部屋が1つに決まる書き方でも、2室なら止める（1部屋分だけ入ると、もう1部屋が空きに見える）
  const wakakusaMail = Object.assign({}, JALAN2, { body: JALAN2.body.replace('【しお】<1日2棟>入り江をのぞむ石造りの静かな離れ', '【若草】庭の木立をながめる和洋町家') });
  const wakakusaAi = Object.assign({}, JALAN2_AI, { rooms: [R('【若草】庭の木立をながめる和洋町家', 'R3')] });
  const d2 = decideTwice(wakakusaMail, wakakusaAi);
  assert.equal(d2.result, '要確認');
  assert.match(d2.review.reason, /部屋数が2室と書いてある（部屋数:2室）のに、読めた部屋は1部屋だけ。「部屋」の欄に2部屋とも入れてから、「これで登録」に✓を付けてください/);
  assert.equal(d2.review.roomIds, 'R3・?');
  // しおでも、部屋数が組の部屋の数より多ければ止める（しおは2部屋なので3室は入らない）
  const d3 = decideTwice(Object.assign({}, JALAN2, { body: JALAN2.body.replace('部屋数:2室', '部屋数:3室') }), JALAN2_AI);
  assert.equal(d3.result, '要確認');
  assert.match(d3.review.reason, /部屋数が3室と書いてある/);
  // 1室なら止めない（部屋の数のほかに止める理由がなければ入る）
  const one = decideTwice(Object.assign({}, wakakusaMail, { body: wakakusaMail.body.replace('部屋数:2室', '部屋数:1室') }), wakakusaAi);
  assert.equal(one.result, '済み');
  // 数え方: 見出しつきの数だけ。在庫の数（残室数・空室数）と、見出しのない「寝室2部屋」「2 rooms」は数えない
  const C = (s) => ctx.YCheck.roomCountIn(s).count;
  assert.equal(C('●部屋数:1室'), 1);
  assert.equal(C('客室数　　　　:2'), 2);
  assert.equal(C('室数：2'), 2);
  assert.equal(C('Number of rooms: 3'), 3);
  assert.equal(C('Rooms: 2'), 2);
  assert.equal(C('(残室・手仕舞い) 1室 ／ 残室数: 3 ／ 空室数：4'), 0);
  assert.equal(C('寝室2部屋の一棟貸し。2 rooms, 4 adults'), 0);
  // ✓: 「?」が残っていれば入れない。2部屋とも入れれば2部屋で入る
  const base = { kind: '新規', checkin: '2027-02-17', checkout: '2027-02-18', channel: 'じゃらん', numbers: '0ABC1D2E', guest: '' };
  const left = plain(ctx.YFlow.bookingFromReview(Object.assign({}, base, { roomIds: 'R5・?' }), ROOMS));
  assert.equal(left.ok, false);
  assert.match(left.problems[0], /「\?」が残っています/);
  const both = plain(ctx.YFlow.bookingFromReview(Object.assign({}, base, { roomIds: 'R5・R6' }), ROOMS));
  assert.deepEqual(both.booking.rooms.map((r) => r.id), ['R5', 'R6']);
  // 灰色の仮の予定の題名と、空きのカレンダーの「確認中」は部屋の数だけ
  const byId = {};
  ROOMS.forEach((r) => { byId[r.id] = r; });
  const rv = Object.assign({ key: 'v', done: false, register: false }, base, { roomIds: 'R5?・?' });
  const row = plain(ctx.YViews.reviewAsRow(rv, byId));
  assert.equal(row.roomName, '部屋?×2室（しおⅠ?）');
  assert.equal(ctx.YViews.title(row, ctx.YViews.DEFAULT_TITLE, { provisional: true }), '【要確認】部屋?×2室（しおⅠ?） 氏名? 人数?');
  const a = ctx.YViews.akiOf(ctx.YViews.occupancy([], [rv], ROOMS, '2027-02-17', 1)[0], ROOMS);
  assert.equal(a.title, '全室空き 確認中2');
  // 部屋が1つの【要確認】は今までどおり（×室を付けない・確認中1）
  const rv1 = Object.assign({}, rv, { roomIds: '?' });
  assert.equal(plain(ctx.YViews.reviewAsRow(rv1, byId)).roomName, '部屋?');
  assert.equal(ctx.YViews.akiOf(ctx.YViews.occupancy([], [rv1], ROOMS, '2027-02-17', 1)[0], ROOMS).title, '全室空き 確認中1');
});

test('しお（ⅠかⅡか書いていない予約）は、台帳を見て空いている方（Ⅰ → Ⅱ）に入れる。2室ならⅠとⅡ。両方埋まっていれば重なりとして入れる', () => {
  const row = (key, roomId, ci, co, extra) => Object.assign({ key, numbers: key.split('#')[0], status: '確定', roomId, checkin: ci, checkout: co, guest: '' }, extra || {});
  // じゃらんの「部屋数: 2室」は、しおⅠとしおⅡの両方に入る（人数は1行目に合計）
  const d = decideTwice(JALAN2, JALAN2_AI);
  assert.equal(d.result, '済み');
  assert.deepEqual(d.ops.map((o) => o.row.roomId), ['R5', 'R6']);
  assert.match(d.logReason, /ⅠかⅡか書かれていないので、空いている方に入れた: R5・R6/);
  // 1室: 空いている方。Ⅰが埋まっていればⅡ。両方埋まっていればⅠに入れて、重なりとして知らせる（いつもの重なりと同じ）
  const one = Object.assign({}, JALAN2, { body: JALAN2.body.replace('部屋数:2室', '部屋数:1室') });
  assert.deepEqual(decideTwice(one, JALAN2_AI).ops.map((o) => o.row.roomId), ['R5']);
  const busy5 = [row('A1#R5', 'R5', '2027-02-16', '2027-02-18')];
  assert.deepEqual(decideTwice(one, JALAN2_AI, null, busy5).ops.map((o) => o.row.roomId), ['R6']);
  const busyBoth = busy5.concat([row('A2#R6', 'R6', '2027-02-17', '2027-02-19')]);
  const full = decideTwice(one, JALAN2_AI, null, busyBoth);
  assert.equal(full.result, '済み');
  assert.deepEqual(full.ops.map((o) => o.row.roomId), ['R5']);
  assert.match(full.logReason, /R5（どちらも埋まっているので重なり）/);
  // チェックアウトの日に入る予約や、取消の行は、埋まっているとみなさない
  const notBusy = [row('A3#R5', 'R5', '2027-02-15', '2027-02-17'), row('A4#R5', 'R5', '2027-02-17', '2027-02-18', { status: '取消' })];
  assert.deepEqual(decideTwice(one, JALAN2_AI, null, notBusy).ops.map((o) => o.row.roomId), ['R5']);

  const P = (rows, b) => {
    const booking = Object.assign({ numbers: [], guest: '', checkin: '2027-02-17', checkout: '2027-02-18' }, b);
    const r = plain(ctx.YLedger.placeGroups(rows, booking));
    return { ids: booking.rooms.map((x) => x.id), placed: r.placed };
  };
  const G = () => ({ id: null, text: '【しお】', group: ['R5', 'R6'] });
  // 同じ予約の2通目は、台帳にあるその予約の部屋に当てる（Ⅰが空いていても、前にⅡに入れたならⅡ）→ 2通目として読み飛ばせる
  const inII = [row('N1#R6', 'R6', '2027-02-17', '2027-02-18')];
  assert.deepEqual(P(inII, { kind: 'new', numbers: ['N1'], rooms: [G()] }), { ids: ['R6'], placed: [{ id: 'R6', how: 'ledger' }] });
  // 変更（日付）も、宿が移した部屋のまま。自分の行は「埋まっている」に数えない
  assert.deepEqual(P(inII, { kind: 'change', numbers: ['N1'], checkin: '2027-02-17', checkout: '2027-02-19', rooms: [G()] }).ids, ['R6']);
  // 取消も台帳の部屋に当てる。台帳に行がなければ決めない（予約番号で探す）
  assert.deepEqual(P(inII, { kind: 'cancel', numbers: ['N1'], rooms: [G()] }).ids, ['R6']);
  assert.deepEqual(P([], { kind: 'cancel', numbers: ['N9'], rooms: [G()] }).ids, [null]);
  // 番号のない予約は、同じ日・同じ名前の行に当てる（2通目を2つ目の部屋に入れない）
  const noNum = [row('M1#R6', 'R6', '2027-02-17', '2027-02-18', { numbers: '', guest: '山田 花子' })];
  assert.deepEqual(P(noNum, { kind: 'new', guest: '山田花子', rooms: [G()] }).ids, ['R6']);
  // ⅠかⅡが書いてある部屋と一緒なら、残りの方に入れる
  assert.deepEqual(P([], { kind: 'new', rooms: [{ id: 'R5', text: 'しおⅠ' }, G()] }).ids, ['R5', 'R6']);

  // 暁の予約が「しお」に変わる変更は、今までどおり人が確かめる（部屋が替わる変更）
  const akatsuki = [row('N2#R1', 'R1', '2027-02-17', '2027-02-18')];
  const ch = plain(ctx.YLedger.apply(akatsuki, Object.assign({ kind: 'change', numbers: ['N2'], checkin: '2027-02-17', checkout: '2027-02-18', rooms: [{ id: 'R5', text: '【しお】' }] }), { roomName: (id) => id }));
  assert.equal(ch.result, 'conflict');
  assert.match(ch.message, /部屋が増える・減る・替わる変更は、人が確かめる（台帳: R1 → 通知: R5）/);
});

test('2回読みで、決まらなかった部屋の写し方（見出しまで写すか）だけが違うときは「食い違った」にせず、本当の理由を出す（実物の形 11/28）', () => {
  // 「ヴィラ」は 12/9 から雫に当たる（下の Booking.com の5つのテスト）。まだ覚えていない名前（コテージ）で確かめる
  const mail = {
    id: 'booking-villa', subject: 'Booking.com予約通知(245)', from: '【宿研】Booking.com予約通知 <support01@service01.yadoken.example>',
    body: '見本の宿 しお・暁・雫・朝霧・若草 御中\n予約番号　　:6900000123\n予約者名　　:Emily Tan\nチェックイン　　:2027-01-22\nチェックアウト　:2027-01-25\n客室タイプ　　　:コテージ\n宿泊人数　　　　:2 名(大人 2 名 子供 0 名)\n',
    receivedAt: '2026-11-21 11:05', receivedYmd: '2026-11-21'
  };
  const a1 = A({
    kind: 'new', site: 'Booking.com', facility: '見本の宿', booking_numbers: ['6900000123'], booking_number_text: '6900000123', guest_name: 'Emily Tan',
    checkin: D(2027, 1, 22, null, null, '2027-01-22'), checkout: D(2027, 1, 25, null, null, '2027-01-25'), rooms: [R('コテージ', 'UNKNOWN', 2, 0)], adults: 2, children: 0
  });
  const a2 = Object.assign({}, a1, { rooms: [R('客室タイプ　　　:コテージ', 'UNKNOWN', 2, 0)] });
  const d = decideTwice(mail, a1, a2);
  assert.equal(d.result, '要確認');
  assert.doesNotMatch(d.logReason, /食い違った/);
  assert.match(d.logReason, /部屋の名前「コテージ」が設定の別名にない/);
  // 片方だけ部屋が決まったときは、今までどおり食い違い
  const a3 = Object.assign({}, a1, { rooms: [R('暁', 'R1', 2, 0)] });
  const mail3 = Object.assign({}, mail, { body: mail.body + '部屋: 暁\n' });
  assert.match(decideTwice(mail3, a1, a3).logReason, /2回読んで食い違った/);
  // 宛名の「しお・暁・雫・朝霧・若草」を施設名と読んでも、どの棟にも決めない
  const a4 = Object.assign({}, a1, { facility: '見本の宿 しお・暁・雫・朝霧・若草' });
  const d4 = decideTwice(mail, a4);
  assert.equal(d4.result, '要確認');
  assert.match(d4.logReason, /2つ以上の部屋|別の部屋|別名にない/);
});

// ---- Booking.com の5つ（ぴったりだけの名前。12/9）----
// 数字とどの部屋にもありそうな言葉だけでできた名前（「ヴィラ」「1ベッドルーム ハウス」）は、部屋の欄の全体がぴったり同じときだけ当てる。
// メールは宿研の Booking.com の通知の形（dummy/mails_jitsubutsu/j4_booking.txt）を写した架空のもの
const FIVE = ['デラックス ヴィラ', 'スタンダード ヴィラ', 'スーペリア ヴィラ', 'ヴィラ', '1ベッドルーム ハウス'];
// 12/13: ひなたの Booking.com の客室の名前「別荘」（ひなたの予約者一覧で見つけた。ぴったりだけの名前）
const BK_NAMES = FIVE.concat(['別荘']);
const BK_TO = '見本の宿 しお・暁・雫・朝霧・若草 御中';
function roomOf(text, fac, ix) {
  const x = plain(ctx.YRooms.match(text, fac || '', ix || INDEX));
  return x.status === 'ok' ? x.id : x.status === 'group' ? 'group:' + x.ids.join(',') : x.status;
}
function indexWith(add) {
  return ctx.YRooms.buildIndex(ROOMS.map((r) => (add[r.id] ? Object.assign({}, r, { aliases: r.aliases + '、' + add[r.id] }) : r)));
}
/** 客室ごとに段がある通知。types は客室タイプの並び。opts: to（宛名）・guest（お名前）・request（リクエスト。改行も入れられる）・plan・checkout・change・no */
function bookingMail(types, opts) {
  opts = opts || {};
  const co = opts.checkout || '2027-03-09';
  const guest = opts.guest || 'Mia Sample';
  const secs = types.map((t, i) => '客室 ' + (i + 1) + '\n宿泊者名　　　　　　　　:' + guest + '\nチェックイン　　　　　　:2027-03-08\nチェックアウト　　　　　:' + co + '\n' +
    'プラン　　　　　　　　　:' + (opts.plan || 'Room Only 2 adult') + '\n客室タイプ　　　　　　　:' + t + '\n宿泊人数　　　　　　　　:2 名(大人 2 名 子供 0 名)\n').join('');
  return {
    id: 'bk-' + (opts.no || 301), subject: 'Booking.com予約通知(' + (opts.no || 301) + ')', from: '【宿研】Booking.com予約通知 <support01@service01.yadoken.example>',
    body: (opts.to || BK_TO) + '\n\n宿研からのお知らせ\n\nBooking.com ゲストから' + (opts.change ? '下記の通り、予約変更' : '予約申込み') + 'を承りましたので内容をご確認ください。\n\n' +
      '予約番号　　　　　　　　:6900009001\n予約者名　　　　　　　　:' + guest + '\n客室数　　　　　　　　　:' + types.length + '\n' +
      (opts.request ? 'お客様からのリクエスト　:' + opts.request + '\n' : '') + '\n客室別詳細\n' + secs,
    receivedAt: '2026-12-20 10:05', receivedYmd: '2026-12-20'
  };
}
/** AI の答え。texts は AI が写した客室タイプ（読み落としも作れる） */
function bookingAi(texts, extra) {
  return A(Object.assign({
    kind: 'new', site: 'Booking.com', facility: '見本の宿', booking_numbers: ['6900009001'], booking_number_text: '6900009001', guest_name: 'Mia Sample',
    checkin: D(2027, 3, 8, null, null, '2027-03-08'), checkout: D(2027, 3, 9, null, null, '2027-03-09'),
    rooms: texts.map((t) => R(t, 'UNKNOWN', 2, 0)), adults: 2 * texts.length, children: 0
  }, extra || {}));
}
const idsOf = (d) => (d.ops || []).map((o) => o.row.roomId);

test('Booking.com の5つ: それぞれの棟に当たる。見出し・かぎかっこ・半角カナ・全角・空白の違いは気にしない。1ベッドルーム ハウスはしおの組（12/9）', () => {
  assert.deepEqual(FIVE.map((t) => roomOf(t)), ['R1', 'R2', 'R3', 'R4', 'group:R5,R6']);
  ['「ヴィラ」', 'ｳﾞｨﾗ', ' ヴィラ ', '客室タイプ　　　:ヴィラ', '客室タイプ :ヴィラ', '部屋タイプ：ヴィラ', '客室名 : ヴィラ', 'Room type: ヴィラ'].forEach((t) => assert.equal(roomOf(t), 'R4', t));
  ['スタンダード　ヴィラ', 'スタンダードヴィラ', 'ｽﾀﾝﾀﾞｰﾄﾞ ｳﾞｨﾗ', '【スタンダード ヴィラ】'].forEach((t) => assert.equal(roomOf(t), 'R2', t));
  ['1 ベッドルーム ハウス', '１ベッドルーム　ハウス', '客室タイプ　:1 ベッドルーム ハウス'].forEach((t) => assert.equal(roomOf(t), 'group:R5,R6', t));
  // ぴったりだけの名前で決めたことは by で分かる（売上の読み込みが使う）。key は当たった名前（そろえた形）
  const x = plain(ctx.YRooms.match('客室タイプ :スーペリア ヴィラ', '', INDEX));
  assert.deepEqual([x.status, x.id, x.by, x.key], ['ok', 'R3', 'exact', 'スーペリアヴィラ']);
  assert.equal(plain(ctx.YRooms.match('1ベッドルーム ハウス', '', INDEX)).by, 'exact');
  assert.equal(plain(ctx.YRooms.match('一棟貸し「暁」', '', INDEX)).by, 'room', 'ほかの名前は今までどおり');
});

test('Booking.com の5つ: ぴったり同じでない名前は当たらない（今までどおり人に回る）。棟の名前のある名前は今までどおり当たる（12/9）', () => {
  ['ヴィラ（禁煙）', 'ヴィラ 45㎡', 'プレミアム ヴィラ', 'スタンダード ヴィラ（キッチンあり）', 'Standard Villa', 'ビラ', 'villa', '2ベッドルーム ハウス', '3ベッドルーム ハウス', 'スーペリア', 'ヴィラ・ハウス']
    .forEach((t) => assert.equal(roomOf(t), 'none', t));
  assert.equal(roomOf('暁ヴィラ'), 'R1');
  assert.equal(roomOf('Wakakusa Villa (Entire house)'), 'R3');
});

test('初めの値: Booking.com の5つとひなたの「別荘」のほかの名前と別名（27）に、ぴったりだけの名前はない（ほかの予約の当たり方は変わらない。12/9・12/13）', () => {
  const all = ROOMS.flatMap((r) => [r.name].concat(ctx.YRooms.splitAliases(r.aliases)));
  const rest = all.filter((a) => BK_NAMES.indexOf(a) < 0);
  assert.equal(rest.length, 27);
  assert.deepEqual(plain(rest.filter((a) => ctx.YRooms.isExactOnly(a))), []);
  assert.deepEqual(plain(all.filter((a) => ctx.YRooms.isExactOnly(a))), FIVE.concat(['1ベッドルーム ハウス', '別荘']));
});

test('Booking.com の5つ: しおは両方の行でも片方の行だけでも組。施設名が5棟なら決める・ほかの棟なら決めない（12/9）', () => {
  const oneRow = ctx.YRooms.buildIndex(ROOMS.map((r) => (r.id === 'R6' ? Object.assign({}, r, { aliases: '潮Ⅱ、Shio II' }) : r)));
  assert.equal(roomOf('1ベッドルーム ハウス', '', INDEX), 'group:R5,R6');
  assert.equal(roomOf('1ベッドルーム ハウス', '', oneRow), 'group:R5,R6', '片方の行だけでも組');
  const five = '見本の宿 しお・暁・雫・朝霧・若草';
  assert.equal(roomOf('1ベッドルーム ハウス', five), 'group:R5,R6');
  assert.equal(roomOf('ヴィラ', five), 'R4');
  assert.equal(roomOf('ヴィラ', '見本の宿'), 'R4', '宿の名前だけなら決める（棟の名前がメールにあるかは検算で見る）');
  const ran = plain(ctx.YRooms.match('1ベッドルーム ハウス', '見本の宿 離れ・蘭', INDEX));
  assert.deepEqual([ran.status, ran.by, ran.ids], ['ambiguous', 'room+facility', ['R5', 'R6', 'R7']]);
  assert.equal(roomOf('スーペリア ヴィラ', '見本の宿 離れ・蘭'), 'ambiguous');
});

test('Booking.com の5つ: 同じ名前を組でない2部屋に書けば決めない。設定の点検は、しおⅠ・Ⅱの両方の同じ名前は知らせず、組でない2部屋の同じ名前は知らせる（12/9）', () => {
  const dup = indexWith({ R7: 'ヴィラ' });
  const d = plain(ctx.YRooms.match('ヴィラ', '', dup));
  assert.deepEqual([d.status, d.ids], ['ambiguous', ['R4', 'R7']]);
  assert.deepEqual(plain(ctx.YRooms.aliasConflicts(INDEX)), []);
  assert.deepEqual(plain(ctx.YRooms.aliasConflicts(dup)), ['雫 と 蘭 の別名「ヴィラ」が同じ']);
  const r = plain(ctx.YCheck.interpret(ctx.YSchema.sanitize(bookingAi(['ヴィラ']), ROOMS.map((x) => x.id)), bookingMail(['ヴィラ']), Object.assign({}, CHECK_CTX, { roomIndex: dup })));
  assert.equal(r.status, 'review');
  assert.match(r.reasons.join(), /部屋の名前「ヴィラ」が2つ以上の部屋（雫・蘭）に当たる/);
});

test('Booking.com の5つ: 番号で終わる名前は組に広げない（メールでもその部屋）。片方の行だけの番号のない名前は、メールでも人が打つ欄でも組（12/9）', () => {
  const numIx = indexWith({ R5: 'ルーム 1', R6: 'ルーム 2' });
  assert.deepEqual(plain(ctx.YRooms.groupsOf(numIx)).map((g) => g.stem), ['潮', 'shio', 'しお'], '「ルーム」の組は作らない');
  assert.equal(roomOf('ルーム 1', '', numIx), 'R5');
  assert.equal(roomOf('ルーム 2', '', numIx), 'R6');
  assert.equal(roomOf('スタンダード ルーム', '', numIx), 'none', '「ルーム」だけでしおの組にしない');
  // メールの検算でもその部屋（宛名の「しお」で、しおの契約の通知と分かる）
  const ctxNum = Object.assign({}, CHECK_CTX, { roomIndex: numIx });
  const r1 = plain(ctx.YCheck.interpret(ctx.YSchema.sanitize(bookingAi(['ルーム 1']), ROOMS.map((x) => x.id)), bookingMail(['ルーム 1']), ctxNum));
  assert.equal(r1.status, 'ok', r1.reasons.join());
  assert.deepEqual(r1.booking.rooms.map((x) => x.id), ['R5']);
  const cell = (t, ix) => plain(ctx.YRooms.readRoomCell(t, ix)).items.map((x) => x.id || 'group:' + (x.group || []).join(','));
  assert.deepEqual(cell('ルーム 1', numIx), ['R5']);
  assert.deepEqual(cell('ルーム 2', numIx), ['R6']);
  // 片方の行（しおⅠ）にだけ書いた番号のない名前
  const oneIx = indexWith({ R5: 'スタンダード ツイン' });
  assert.equal(roomOf('スタンダード ツイン', '', oneIx), 'group:R5,R6');
  assert.deepEqual(cell('スタンダード ツイン', oneIx), ['group:R5,R6']);
  // 初めの値: 人が打つ欄の「1ベッドルーム ハウス」は組、「ヴィラ」は雫
  assert.deepEqual(cell('1ベッドルーム ハウス', INDEX), ['group:R5,R6']);
  assert.deepEqual(cell('ヴィラ', INDEX), ['R4']);
  assert.deepEqual(cell('スーペリア ヴィラ・ヴィラ', INDEX), ['R3', 'R4']);
});

test('Booking.com の5つ: 「この名前を別名に足す」の✓（もう入っている・ほかの部屋と重なる・ほかの部屋の名前を含む・足したあとはぴったり同じときだけ。12/9）', () => {
  const problem = (text, roomId) => ctx.YRooms.aliasProblem(text, roomId, INDEX, '見本の宿');
  assert.equal(problem('ヴィラ', 'R4'), '「ヴィラ」はもう雫の別名です');
  assert.equal(problem('客室タイプ :ヴィラ', 'R4'), '「客室タイプ :ヴィラ」はもう雫の別名です');
  assert.equal(problem('1ベッドルーム ハウス', 'R6'), '「1ベッドルーム ハウス」はもうしおⅡの別名です');
  assert.equal(problem('スタンダード ヴィラ', 'R1'), '「スタンダード ヴィラ」はほかの部屋（朝霧）の名前と重なるので、別名にできない');
  assert.equal(problem('1ベッドルーム ハウス', 'R7'), '「1ベッドルーム ハウス」はどの部屋にもありそうな名前なので、別名にできない', '格の言葉がない名前は、今までどおりの文で断る');
  assert.equal(problem('スタンダード ヴィラ（キッチンあり）', 'R1'), '「スタンダード ヴィラ（キッチンあり）」はほかの部屋（朝霧）の名前を含むので、別名にできない');
  assert.equal(problem('スタンダード ヴィラ 禁煙', 'R7'), '「スタンダード ヴィラ 禁煙」はほかの部屋（朝霧）の名前を含むので、別名にできない');
  assert.equal(problem('スーペリア ヴィラ（キッチンあり）', 'R3'), null);
  assert.equal(problem('プレミアム ヴィラ', 'R1'), null);
  // 今まで断っていた名前は、今も同じ文で断る（12/3 の決まり）
  assert.equal(problem('ヴィラ（禁煙）', 'R4'), '「ヴィラ（禁煙）」はどの部屋にもありそうな名前なので、別名にできない');
  assert.equal(problem('3ベッドルーム ハウス', 'R7'), '「3ベッドルーム ハウス」はどの部屋にもありそうな名前なので、別名にできない');
  assert.equal(problem('スタンダード', 'R2'), '「スタンダード」はどの部屋にもありそうな名前なので、別名にできない');
  assert.equal(problem('しお', 'R5'), '「しお」は、しおⅠ・しおⅡ のどちらにも当たる名前なので、別名にできない');
  assert.equal(problem('見本', 'R7'), '「見本」は宿の名前に入っている言葉なので、別名にできない');
  // 足したあとも、その名前とぴったり同じときだけ若草（「スーペリア ヴィラ」は前のまま若草）
  const added = indexWith({ R3: 'スーペリア ヴィラ（キッチンあり）' });
  assert.deepEqual(['スーペリア ヴィラ（キッチンあり）', 'スーペリア ヴィラ キッチンあり', 'スーペリア ヴィラ', 'スーペリア ヴィラ（キッチンあり・禁煙）', 'ヴィラ'].map((t) => roomOf(t, '', added)),
    ['R3', 'R3', 'R3', 'none', 'R4']);
  assert.equal(plain(ctx.YRooms.match('スーペリア ヴィラ（キッチンあり）', '', added)).by, 'exact');
  assert.deepEqual(plain(ctx.YRooms.aliasConflicts(added)), []);
});

test('Booking.com の5つとひなたの「別荘」を足した初めの値でも、AI への説明文は今と1文字も変わらない（ぴったりだけの名前は部屋の一覧に出さない。12/9・12/13）', () => {
  const before = ROOMS.map((r) => Object.assign({}, r, { aliases: ctx.YRooms.splitAliases(r.aliases).filter((a) => BK_NAMES.indexOf(a) < 0).join('、') }));
  assert.deepEqual(plain(before.map((r) => r.aliases)), ['暁棟、Akatsuki', '朝霧棟、Asagiri', '若草棟、Wakakusa', '雫棟、Shizuku', '潮Ⅰ、Shio I', '潮Ⅱ、Shio II', '蘭棟、Ran', '桐棟、Kiri', 'ひなた棟、Hinata']);
  const mail = bookingMail(['ヴィラ']);
  const p1 = ctx.YSchema.buildPrompt(mail, ROOMS, { innName: '見本の宿', officialFormIsBooking: true });
  const p0 = ctx.YSchema.buildPrompt(mail, before, { innName: '見本の宿', officialFormIsBooking: true });
  assert.equal(p1, p0);
  assert.match(p1, /\n- R4: 雫（別名: 雫棟、Shizuku）\n/);
  assert.match(p1, /\n- R6: しおⅡ（別名: 潮Ⅱ、Shio II）\n/);
});

test('Booking.com の新規（宛名に5棟）: 「客室タイプ :ヴィラ」は雫で登録。2回読みが「ヴィラ」と「客室タイプ :ヴィラ」に割れても食い違いにしない（12/9）', () => {
  const d = decideTwice(bookingMail(['ヴィラ']), bookingAi(['ヴィラ']), bookingAi(['客室タイプ　　　　　　　:ヴィラ']));
  assert.equal(d.result, '済み', d.logReason);
  assert.deepEqual(idsOf(d), ['R4']);
  const each = ['スタンダード ヴィラ', 'デラックス ヴィラ', 'スーペリア ヴィラ'].map((t) => idsOf(decideTwice(bookingMail([t]), bookingAi([t])))[0]);
  assert.deepEqual(each, ['R2', 'R1', 'R3']);
  const shio = decideTwice(bookingMail(['1 ベッドルーム ハウス']), bookingAi(['1 ベッドルーム ハウス']));
  assert.equal(shio.result, '済み');
  assert.deepEqual(idsOf(shio), ['R5']);
  // 部屋の項目に、ぴったりだけの名前で決めたことと当たった名前が残る
  const r = interpretMail(bookingMail(['ヴィラ']), bookingAi(['客室タイプ :ヴィラ']));
  assert.deepEqual([r.booking.rooms[0].by, r.booking.rooms[0].key], ['exact', 'ヴィラ']);
});

test('Booking.com: 宛名がほかの契約（「見本の宿 蘭 御中」）なら、ぴったりの名前でも決めずに【要確認】。施設名が別の棟でも決めない（12/9）', () => {
  const ran = { to: '見本の宿 蘭 御中' };
  const d = decideTwice(bookingMail(['ヴィラ'], ran), bookingAi(['ヴィラ']));
  assert.equal(d.result, '要確認');
  assert.equal(d.review.reason, 'この通知に雫の名前がない（別の契約の予約かもしれない）。部屋を確かめて「これで登録」に✓を付けてください');
  assert.equal(d.review.roomIds, '?');
  assert.equal(d.review.roomTexts, 'ヴィラ');
  const g = decideTwice(bookingMail(['1 ベッドルーム ハウス'], ran), bookingAi(['1 ベッドルーム ハウス']));
  assert.equal(g.review.reason, 'この通知にしおⅠ・しおⅡの名前がない（別の契約の予約かもしれない）。部屋を確かめて「これで登録」に✓を付けてください');
  // 件名か本文のどこかに、その棟の名前があれば通る（宛名が「見本の宿 しお」なら、しおの組は通り、雫は止まる）
  const shioOnly = { to: '見本の宿 しお 御中' };
  assert.equal(decideTwice(bookingMail(['1 ベッドルーム ハウス'], shioOnly), bookingAi(['1 ベッドルーム ハウス'])).result, '済み');
  assert.equal(decideTwice(bookingMail(['ヴィラ'], shioOnly), bookingAi(['ヴィラ'])).result, '要確認');
  // AI が施設名を「見本の宿 蘭」と読めば、部屋の欄と施設名の食い違いで止める
  const f = decideTwice(bookingMail(['ヴィラ']), bookingAi(['ヴィラ'], { facility: '見本の宿 蘭' }));
  assert.equal(f.result, '要確認');
  assert.match(f.review.reason, /部屋の欄「ヴィラ」と施設名「見本の宿 蘭」が別の部屋（雫・蘭）を指している/);
});

test('Booking.com の2室（1ベッドルーム ハウス＋ヴィラ）: AI が1室しか読まなければ【要確認】（しおⅠ・Ⅱに黙って入れない）。段の順が逆でも同じ（12/9）', () => {
  const two = bookingMail(['1 ベッドルーム ハウス', 'ヴィラ']);
  const d = decideTwice(two, bookingAi(['1 ベッドルーム ハウス'], { adults: 4 }));
  assert.equal(d.result, '要確認');
  assert.equal(d.review.reason, '部屋数が2室と書いてある（客室数 :2）のに、読めた部屋は1部屋だけ。「部屋」の欄に2部屋とも入れてから、「これで登録」に✓を付けてください');
  assert.equal(d.review.roomIds, '?・?');
  // 段の順が逆でも同じ
  const rev = bookingMail(['ヴィラ', '1 ベッドルーム ハウス']);
  const d2 = decideTwice(rev, bookingAi(['1 ベッドルーム ハウス'], { adults: 4 }));
  assert.equal(d2.result, '要確認');
  assert.match(d2.review.reason, /^部屋数が2室と書いてある/);
  const d3 = decideTwice(rev, bookingAi(['ヴィラ'], { adults: 4 }));
  assert.equal(d3.result, '要確認');
  assert.equal(d3.review.roomIds, 'R4・?');
});

test('ひなたの Booking.com の「別荘」: ぴったり同じときだけひなた。宛名がひなた・宿の名前だけなら登録、ほかの棟の宛名なら決めない。✓は「もうひなたの別名」（12/13）', () => {
  ['別荘', '「別荘」', '客室タイプ :別荘', '客室タイプ　　:別荘', ' 別荘 '].forEach((t) => assert.equal(roomOf(t), 'R9', t));
  assert.equal(plain(ctx.YRooms.match('別荘', '', INDEX)).by, 'exact');
  ['貸別荘', '別荘（禁煙）', '別荘 45㎡', 'プレミアム 別荘', '別荘・ヴィラ'].forEach((t) => assert.equal(roomOf(t), 'none', t));
  assert.equal(roomOf('ひなた 別荘'), 'R9', '棟の名前があれば今までどおり');
  assert.equal(roomOf('別荘', '見本の宿 ひなた'), 'R9');
  assert.equal(roomOf('別荘', '見本の宿'), 'R9');
  assert.equal(roomOf('別荘', '見本の宿 しお・暁・雫・朝霧・若草'), 'ambiguous');
  assert.equal(roomOf('3ベッドルーム ハウス'), 'none', '蘭と桐の両方で使う名前は今までどおり決めない');
  assert.deepEqual(plain(ctx.YRooms.aliasConflicts(INDEX)), []);
  const problem = (text, roomId) => ctx.YRooms.aliasProblem(text, roomId, INDEX, '見本の宿');
  assert.equal(problem('別荘', 'R9'), '「別荘」はもうひなたの別名です');
  assert.equal(problem('別荘', 'R7'), '「別荘」はどの部屋にもありそうな名前なので、別名にできない');
  // メール: 宛名がひなたの宿研の Booking.com の通知
  const mail = bookingMail(['別荘'], { to: '見本の宿 ひなた 御中', no: 313 });
  const d = decideTwice(mail, bookingAi(['別荘']));
  assert.equal(d.result, '済み', d.logReason);
  assert.deepEqual(idsOf(d), ['R9']);
  // 宛名が5棟の通知に「別荘」と書いてあれば決めない（【要確認】）
  const five = decideTwice(bookingMail(['別荘'], { no: 314 }), bookingAi(['別荘']));
  assert.equal(five.result, '要確認', five.logReason);
});

test('Booking.com の2室（1ベッドルーム ハウス＋ヴィラ）: 2室とも読めばしおⅠ・雫で登録（12/9）', () => {
  const two = bookingMail(['1 ベッドルーム ハウス', 'ヴィラ']);
  const both = decideTwice(two, bookingAi(['1 ベッドルーム ハウス', 'ヴィラ']));
  assert.equal(both.result, '済み', both.logReason);
  assert.deepEqual(idsOf(both), ['R5', 'R4']);
});

test('Booking.com の「1ベッドルーム ハウス」: 段が2つで AI が1室だけ読めばしおⅠ・Ⅱ。段が3つなら【要確認】。1室はしおⅠが埋まっていればしおⅡ。同じ予約の変更は台帳の部屋のまま（12/9）', () => {
  const row = (key, roomId, ci, co, extra) => Object.assign({ key, numbers: key.split('#')[0], status: '確定', roomId, checkin: ci, checkout: co, guest: '' }, extra || {});
  const shio2 = decideTwice(bookingMail(['1 ベッドルーム ハウス', '1 ベッドルーム ハウス']), bookingAi(['1 ベッドルーム ハウス'], { adults: 4 }));
  assert.equal(shio2.result, '済み', shio2.logReason);
  assert.deepEqual(idsOf(shio2), ['R5', 'R6']);
  const shio3 = decideTwice(bookingMail(['1 ベッドルーム ハウス', '1 ベッドルーム ハウス', '1 ベッドルーム ハウス']), bookingAi(['1 ベッドルーム ハウス'], { adults: 6 }));
  assert.equal(shio3.result, '要確認');
  assert.match(shio3.review.reason, /^部屋数が3室と書いてある（客室数 :3）のに、読めた部屋は1部屋だけ/);
  const busy = decideTwice(bookingMail(['1 ベッドルーム ハウス']), bookingAi(['1 ベッドルーム ハウス']), null, [row('B7#R5', 'R5', '2027-03-07', '2027-03-09')]);
  assert.deepEqual(idsOf(busy), ['R6']);
  // 宿がしおⅡに入れた予約の日付の変更は、しおⅡの行を直す
  const led = [row('6900009001#R6', 'R6', '2027-03-08', '2027-03-09', { channel: 'Booking.com', guest: 'Mia Sample' })];
  const ch = decideTwice(bookingMail(['1 ベッドルーム ハウス'], { checkout: '2027-03-10', change: true, no: 302 }),
    bookingAi(['1 ベッドルーム ハウス'], { kind: 'change', checkout: D(2027, 3, 10, null, null, '2027-03-10') }), null, led);
  assert.equal(ch.result, '済み', ch.logReason);
  assert.deepEqual(ch.ops.map((o) => [o.op, o.key, o.set && o.set.checkout]), [['update', '6900009001#R6', '2027-03-10']]);
});

// ---- Booking.com の複数棟の見本（12/13）: 部屋が減った変更・頭の客室の番号 ----
// 3部屋の予約の1部屋だけの取消は「変更」で届く。「《★》客室数 :2(変更前:3)」と、残る部屋の段だけが並ぶ（消えた部屋の名前はどこにもない）
/** 部屋が減った変更の通知（見本の形を写した架空のもの）。types は残る部屋、before は変更前の部屋の数 */
function fewerMail(types, before, opts) {
  const m = bookingMail(types, Object.assign({ change: true }, opts || {}));
  const line = '客室数　　　　　　　　　:' + types.length + '\n';
  assert.ok(m.body.indexOf(line) >= 0);
  return Object.assign({}, m, { body: m.body.replace(line, '《★》客室数　　　　　　　　　:' + types.length + (before ? '(変更前:' + before + ')' : '') + '\n') });
}
const bkRow = (roomId, extra) => Object.assign({ key: '6900009001#' + roomId, numbers: '6900009001', status: '確定', roomId, checkin: '2027-03-08', checkout: '2027-03-09',
  channel: 'Booking.com', guest: 'Mia Sample' }, extra || {});
const opsOf = (d) => (d.ops || []).map((o) => o.op + ' ' + o.key.split('#')[1]);

test('Booking.com の部屋が減った変更（3部屋→2部屋・2部屋→1部屋）: 通知にない部屋の行を取り消し、残る部屋はそのまま（12/13 見本）', () => {
  const three = [bkRow('R2'), bkRow('R5'), bkRow('R4')];
  const d = decideTwice(fewerMail(['1 ベッドルーム ハウス', 'ヴィラ'], 3), bookingAi(['1 ベッドルーム ハウス', 'ヴィラ'], { kind: 'change' }), null, three);
  assert.equal(d.result, '済み', d.logReason);
  assert.match(d.logReason, /^部屋が減った変更（3部屋→2部屋）: 取消 R2/);
  assert.deepEqual(opsOf(d).filter((x) => /^cancel/.test(x)), ['cancel R2']);
  assert.ok(opsOf(d).every((x) => !/^cancel R[54]/.test(x)));
  // 残るのがしお（組の部屋）でも、台帳のしおの行が残る
  const two = [bkRow('R3'), bkRow('R6')];
  const k = decideTwice(fewerMail(['1 ベッドルーム ハウス'], 2), bookingAi(['1 ベッドルーム ハウス'], { kind: 'change' }), null, two);
  assert.equal(k.result, '済み', k.logReason);
  assert.deepEqual(opsOf(k).filter((x) => /^cancel/.test(x)), ['cancel R3']);
  // しおⅠ・Ⅱの2部屋の予約が1部屋になったら、しおⅡを取り消す（1組目がしおⅠ）
  const kk = decideTwice(fewerMail(['1 ベッドルーム ハウス'], 2), bookingAi(['1 ベッドルーム ハウス'], { kind: 'change' }), null, [bkRow('R5'), bkRow('R6')]);
  assert.equal(kk.result, '済み', kk.logReason);
  assert.deepEqual(opsOf(kk).filter((x) => /^cancel/.test(x)), ['cancel R6']);
  // 部屋の欄のない取消は、残る部屋を全部取り消す（前と同じ）
  const after = three.map((r) => (r.roomId === 'R2' ? Object.assign({}, r, { status: '取消' }) : r));
  const c = decideTwice(Object.assign({}, bookingMail([], { no: 303 }), { body: bookingMail(['ヴィラ'], { no: 303 }).body.split('客室別詳細')[0].replace('予約申込み', 'キャンセル') }),
    bookingAi([], { kind: 'cancel' }), null, after);
  assert.equal(c.result, '済み', c.logReason);
  assert.deepEqual(opsOf(c), ['cancel R5', 'cancel R4']);
});

test('Booking.com の部屋が減った変更: 数が合わない・読めた部屋が台帳にない・「変更前」がない通知は、前のまま【要確認】（12/13）', () => {
  const three = [bkRow('R2'), bkRow('R5'), bkRow('R4')];
  const ai2 = bookingAi(['1 ベッドルーム ハウス', 'ヴィラ'], { kind: 'change' });
  const stop = (d) => { assert.equal(d.result, '要確認', d.logReason); assert.ok(!(d.ops || []).some((o) => o.op === 'cancel')); return d; };
  // 「変更前」の数が台帳の行の数と違う（台帳は4部屋）
  stop(decideTwice(fewerMail(['1 ベッドルーム ハウス', 'ヴィラ'], 3), ai2, null, three.concat([bkRow('R3')])));
  // 台帳がもう残る部屋だけ（人が先に取り消した）なら、ふつうの変更として当てる（取り消す行はない）
  const done = decideTwice(fewerMail(['1 ベッドルーム ハウス', 'ヴィラ'], 3), ai2, null, [bkRow('R2', { status: '取消' }), bkRow('R5'), bkRow('R4')]);
  assert.notEqual(done.result, '要確認', done.logReason);
  assert.ok(!(done.ops || []).some((o) => o.op === 'cancel'));
  // 「変更前」がない通知（ほかのサイトの形）
  const plain1 = stop(decideTwice(fewerMail(['1 ベッドルーム ハウス', 'ヴィラ'], 0), ai2, null, three));
  assert.match(plain1.review.reason, /^部屋が増える・減る・替わる変更は、人が確かめる/);
  // 読めた部屋が台帳のその予約にない（台帳は朝霧・しお・雫、通知はスーペリア ヴィラ・ヴィラ）
  stop(decideTwice(fewerMail(['スーペリア ヴィラ', 'ヴィラ'], 3), bookingAi(['スーペリア ヴィラ', 'ヴィラ'], { kind: 'change' }), null, three));
  // AI が残る部屋を1つしか読まなかった（変更後は2部屋）
  stop(decideTwice(fewerMail(['1 ベッドルーム ハウス', 'ヴィラ'], 3), bookingAi(['ヴィラ'], { kind: 'change' }), null, three));
  // 部屋が増えた変更（変更前のほうが少ない）は、前のまま人に回す
  stop(decideTwice(fewerMail(['1 ベッドルーム ハウス', 'ヴィラ', 'スーペリア ヴィラ'], 2), bookingAi(['1 ベッドルーム ハウス', 'ヴィラ', 'スーペリア ヴィラ'], { kind: 'change' }), null, [bkRow('R5'), bkRow('R4')]));
});

test('Booking.com: AI が客室の段の見出し（「客室 1」「客室 1 /」）まで写しても、ぴったりだけの名前で部屋を決める。片方の読みだけがそう写しても登録する（12/13 見本）', () => {
  assert.equal(roomOf('客室 1 客室タイプ :1ベッドルーム ハウス'), 'group:R5,R6');
  assert.equal(roomOf('客室 2 / ヴィラ'), 'R4');
  assert.equal(roomOf('客室1：スーペリア ヴィラ'), 'R3');
  assert.equal(roomOf('客室 1 / ヴィラ（禁煙）'), 'none', 'ぴったり同じでなければ前のまま');
  assert.equal(roomOf('客室 3ベッドルーム ハウス'), 'none');
  const mail = bookingMail(['1 ベッドルーム ハウス', 'ヴィラ']);
  const clean = bookingAi(['1 ベッドルーム ハウス', 'ヴィラ']);
  const head = bookingAi(['客室 1 客室タイプ :1 ベッドルーム ハウス', '客室 2 客室タイプ :ヴィラ']);
  const slash = bookingAi(['客室 1 / 1 ベッドルーム ハウス', '客室 2 / ヴィラ']);
  [[clean, head], [slash, clean], [head, slash]].forEach(([a1, a2], i) => {
    const d = decideTwice(mail, a1, a2);
    assert.equal(d.result, '済み', i + ' ' + d.logReason);
    assert.deepEqual(idsOf(d), ['R5', 'R4']);
  });
  // 見出しを外しても本文にない名前は、前のまま【要確認】（「ヴィラ」の通知を「デラックス ヴィラ」と写した）
  const wrong = decideTwice(bookingMail(['ヴィラ']), bookingAi(['客室 1 / デラックス ヴィラ']));
  assert.equal(wrong.result, '要確認');
});

test('Booking.com: 長い名前を縮めて写した読み（本文「スタンダード ヴィラ」・写し「ヴィラ」）は雫にせず【要確認】。2室で「ヴィラ」と「スタンダード ヴィラ」なら雫・朝霧（12/9）', () => {
  const d = decideTwice(bookingMail(['スタンダード ヴィラ']), bookingAi(['ヴィラ']));
  assert.equal(d.result, '要確認');
  assert.equal(d.review.reason, '本文の部屋の名前と「書かれた部屋名」が合わない（「ヴィラ」とだけ書いた行が本文にない）。部屋を確かめて「これで登録」に✓を付けてください');
  assert.equal(d.review.roomIds, '?');
  const two = decideTwice(bookingMail(['ヴィラ', 'スタンダード ヴィラ']), bookingAi(['ヴィラ', 'スタンダード ヴィラ']));
  assert.equal(two.result, '済み', two.logReason);
  assert.deepEqual(idsOf(two), ['R4', 'R2']);
  // 数え方: 部屋の行（見出しを除いた値がその名前とぴったり同じ行）だけを数える。長い名前の中の分は数えない
  const C = (types, key) => ctx.YRooms.exactCount(bookingMail(types).body, key);
  assert.equal(C(['スタンダード ヴィラ'], 'ヴィラ'), 0);
  assert.equal(C(['ヴィラ', 'スタンダード ヴィラ', 'スーペリア ヴィラ'], 'ヴィラ'), 1);
  assert.equal(C(['1 ベッドルーム ハウス', '1 ベッドルーム ハウス'], '1ベッドルームハウス'), 2);
});

test('Booking.com: 部屋の行の数え方（12/9 見直し）。見出し・引用の記号・変更の印は外して数え、プラン・リクエスト・ほかの言葉と同じ行の名前は数えない', () => {
  const C = (body, key) => ctx.YRooms.exactCount(body, key || 'ヴィラ');
  // 数える: 見出しの書き方の違い・転送の引用の記号（>）・変更の印（《★》）・見出しのない行
  assert.equal(C('客室タイプ　　　:ヴィラ\n部屋タイプ：ヴィラ\nRoom type: ヴィラ\n> 客室タイプ :ヴィラ\n《★》客室タイプ :ヴィラ\n「ヴィラ」\n'), 6);
  // 数えない: プランやリクエストの文の中・ほかの言葉と同じ行・長い名前の一部・変更前の名前
  const no = ['プラン :ヴィラ素泊まり', 'お客様からのリクエスト :1ベッドルーム ハウスとヴィラは近い方がうれしい', '部屋タイプ : (1)【朝霧：あさぎり】＜一棟貸切＞ [ヴィラ] [禁煙]',
    '客室タイプ :スタンダード ヴィラ', '客室タイプ :ヴィラ（禁煙）', '客室タイプ :プレミアム ヴィラ', '《★》客室タイプ :スーペリア ヴィラ(変更前:ヴィラ)', '朝霧・若草・しお・雫・暁 のどれかとヴィラ'];
  no.forEach((line) => assert.equal(C(line + '\n'), 0, line));
  assert.equal(C(no.join('\n')), 0);
  assert.equal(C('客室タイプ :1 ベッドルーム ハウス\nお客様からのリクエスト :1ベッドルーム ハウスがいい', '1ベッドルームハウス'), 1);
  assert.equal(C('', 'ヴィラ'), 0);
  assert.equal(ctx.YRooms.exactCount('客室タイプ :ヴィラ', ''), 0, '名前が空なら0');
});

test('Booking.com: 縮めた写しは、本文のほかの所に同じ名前があっても止める（12/9 見直し。プランの「ヴィラ素泊まり」・本文のプレミアム ヴィラ・ヴィラ（禁煙））', () => {
  const stop = '本文の部屋の名前と「書かれた部屋名」が合わない（「ヴィラ」とだけ書いた行が本文にない）。部屋を確かめて「これで登録」に✓を付けてください';
  // 本文はスタンダード ヴィラ・プランは「ヴィラ素泊まり」・写しは「ヴィラ」
  const plan = decideTwice(bookingMail(['スタンダード ヴィラ'], { plan: 'ヴィラ素泊まり' }), bookingAi(['ヴィラ']));
  assert.equal(plan.result, '要確認');
  assert.equal(plan.review.reason, stop);
  // 案のテスト2で当たらない名前（プレミアム ヴィラ・ヴィラ（禁煙））を「ヴィラ」とだけ写しても雫にしない
  ['プレミアム ヴィラ', 'ヴィラ（禁煙）', 'ヴィラ 45㎡'].forEach((t) => {
    const x = decideTwice(bookingMail([t]), bookingAi(['ヴィラ']));
    assert.equal(x.result, '要確認', t);
    assert.equal(x.review.reason, stop, t);
    assert.equal(x.review.roomIds, '?', t);
  });
  // 全部写せば、今までどおり「設定の別名にない」で止まる
  assert.match(decideTwice(bookingMail(['プレミアム ヴィラ']), bookingAi(['プレミアム ヴィラ'])).review.reason, /部屋の名前「プレミアム ヴィラ」が設定の別名にない/);
});

test('楽天の部屋タイプ「【朝霧：あさぎり】＜一棟貸切＞ [ヴィラ] [禁煙]」で AI が「ヴィラ」とだけ写しても、本文のほかの所の「雫」で雫にしない（12/9 見直し）', () => {
  // 楽天の通知の形（dummy/mails_kasou3/042_rjp_new.txt）を短くした架空のメール。部屋タイプの終わりの [ヴィラ] [禁煙] は実際の通知にある形
  const mail = {
    id: 'rjp-villa', subject: '「楽天トラベル」予約通知', from: 'sales@mail.travel.rakuten.example は sales via 見本の宿 しお <yk000000@kansai-yadoken.example> の代理',
    body: '見本の宿 様\n\n楽天トラベルから宿泊施設様へのお知らせです。予約が成立いたしました。\n\n■予約\n-----------------------------\n予約番号 : RYsample01\n' +
      'チェックイン日時 : 2027-02-12 15:00\nチェックアウト日時 : 2027-02-14\n泊数 : 2 泊\n人数 : 大人 2 人\n\n部屋タイプ : (1)【朝霧：あさぎり】＜一棟貸切＞ [ヴィラ] [禁煙]\n' +
      '宿泊プラン : (1234500)│素泊まり│\n(備考) : \n\n■プラン詳細\n-----------------------------\n│ 客室情報 │\n客室は 朝霧・若草・しお・雫・暁 のいずれかです\n',
    receivedAt: '2026-12-11 07:21', receivedYmd: '2026-12-11'
  };
  const ai = (text) => A({
    kind: 'new', site: '楽天トラベル', facility: '見本の宿', booking_numbers: ['RYsample01'], booking_number_text: 'RYsample01', guest_name: 'Sample Guest',
    checkin: D(2027, 2, 12, null, '15:00', '2027-02-12 15:00'), checkout: D(2027, 2, 14, null, null, '2027-02-14'), nights: 2, nights_text: '2 泊',
    rooms: [R(text, 'UNKNOWN', 2, 0)], adults: 2, children: 0
  });
  // 2回とも「ヴィラ」「[ヴィラ]」とだけ写す → 雫にせず【要確認】（直す前は済みで雫に入っていた）
  const d = decideTwice(mail, ai('ヴィラ'), ai('[ヴィラ]'));
  assert.equal(d.result, '要確認');
  assert.equal(d.review.reason, '本文の部屋の名前と「書かれた部屋名」が合わない（「ヴィラ」とだけ書いた行が本文にない）。部屋を確かめて「これで登録」に✓を付けてください');
  assert.equal(d.review.roomIds, '?');
  // 部屋タイプを全部写せば、今までどおり朝霧
  const full = decideTwice(mail, ai('(1)【朝霧：あさぎり】＜一棟貸切＞ [ヴィラ] [禁煙]'));
  assert.equal(full.result, '済み', full.logReason);
  assert.deepEqual(idsOf(full), ['R2']);
});

test('Booking.com の2室: リクエストに部屋の名前があっても、AI が1室しか読まなければ【要確認】。AI が同じ組の段を2回写しても、しおⅠ・Ⅱに黙って入れない（12/9 見直し）', () => {
  const req = { request: '1ベッドルーム ハウスとヴィラは近い方がうれしい' };
  const two = bookingMail(['1 ベッドルーム ハウス', 'ヴィラ'], req);
  const d = decideTwice(two, bookingAi(['1 ベッドルーム ハウス'], { adults: 4 }));
  assert.equal(d.result, '要確認');
  assert.equal(d.review.reason, '部屋数が2室と書いてある（客室数 :2）のに、読めた部屋は1部屋だけ。「部屋」の欄に2部屋とも入れてから、「これで登録」に✓を付けてください');
  // AI が2回とも「1 ベッドルーム ハウス」を2部屋分返す（部屋の数は2で合う）→ 止める
  const over = '「1 ベッドルーム ハウス」の部屋が本文より多く読めた（本文には1部屋・読めたのは2部屋）。「部屋」の欄に部屋を入れてから、「これで登録」に✓を付けてください';
  [bookingMail(['1 ベッドルーム ハウス', 'ヴィラ']), two, bookingMail(['ヴィラ', '1 ベッドルーム ハウス'])].forEach((m, i) => {
    const x = decideTwice(m, bookingAi(['1 ベッドルーム ハウス', '1 ベッドルーム ハウス']), bookingAi(['1 ベッドルーム ハウス', '客室タイプ :1 ベッドルーム ハウス']));
    assert.equal(x.result, '要確認', String(i));
    assert.equal(x.review.reason, over, String(i));
    assert.equal(x.review.roomIds, '?・?', String(i));
  });
  // 本文に「1ベッドルーム ハウス」の段が2つあれば、2部屋とも読んでしおⅠ・しおⅡ
  const shio2 = decideTwice(bookingMail(['1 ベッドルーム ハウス', '1 ベッドルーム ハウス']), bookingAi(['1 ベッドルーム ハウス', '1 ベッドルーム ハウス']));
  assert.equal(shio2.result, '済み', shio2.logReason);
  assert.deepEqual(idsOf(shio2), ['R5', 'R6']);
  // 段が2つで AI が3部屋返せば止める
  const x3 = decideTwice(bookingMail(['1 ベッドルーム ハウス', '1 ベッドルーム ハウス']), bookingAi(['1 ベッドルーム ハウス', '1 ベッドルーム ハウス', '1 ベッドルーム ハウス']));
  assert.equal(x3.result, '要確認');
  assert.match(x3.review.reason, /「1 ベッドルーム ハウス」の部屋が本文より多く読めた（本文には2部屋・読めたのは3部屋）/);
  // 取消は止めない（台帳の側で予約番号から探す）
  const cm = bookingMail(['1 ベッドルーム ハウス', 'ヴィラ']);
  cm.body = cm.body.replace('予約申込みを承りました', 'キャンセルを承りました');
  const c = interpretMail(cm, bookingAi(['1 ベッドルーム ハウス', '1 ベッドルーム ハウス'], { kind: 'cancel' }));
  assert.equal(c.status, 'ok', c.reasons.join());
  assert.doesNotMatch(c.reasons.concat(c.flags).join(), /本文より多く読めた/);
});

test('Booking.com: 部屋の数の行がない通知でも、本文の部屋（ぴったりだけの名前の行）が読めた部屋より多ければ【要確認】（12/9 見直し）', () => {
  const noCount = (types) => { const m = bookingMail(types); m.body = m.body.replace(/客室数　+:\d+\n/, ''); return m; };
  const two = noCount(['1 ベッドルーム ハウス', 'ヴィラ']);
  assert.doesNotMatch(two.body, /客室数/);
  // AI が1室しか読まない → しおⅠだけを入れず止める（直す前は済みでしおⅠに入り、雫が空きに見えた）
  const d = decideTwice(two, bookingAi(['1 ベッドルーム ハウス'], { adults: 4 }));
  assert.equal(d.result, '要確認');
  assert.equal(d.review.reason, '本文に部屋が2つ書いてあるのに、読めた部屋は1部屋だけ。「部屋」の欄に2部屋とも入れてから、「これで登録」に✓を付けてください');
  assert.equal(d.review.roomIds, '?・?');
  const v = decideTwice(two, bookingAi(['ヴィラ'], { adults: 4 }));
  assert.equal(v.result, '要確認');
  assert.equal(v.review.roomIds, 'R4・?');
  // 同じ名前の段が2つでも、部屋の数の行がなければ、しおⅠ・Ⅱに広げずに止める
  assert.equal(decideTwice(noCount(['1 ベッドルーム ハウス', '1 ベッドルーム ハウス']), bookingAi(['1 ベッドルーム ハウス'])).result, '要確認');
  // 全部読めば入る。1室の通知も今までどおり
  const both = decideTwice(two, bookingAi(['1 ベッドルーム ハウス', 'ヴィラ']));
  assert.equal(both.result, '済み', both.logReason);
  assert.deepEqual(idsOf(both), ['R5', 'R4']);
  const one = decideTwice(noCount(['ヴィラ']), bookingAi(['ヴィラ']));
  assert.equal(one.result, '済み', one.logReason);
  assert.deepEqual(idsOf(one), ['R4']);
  // 数え方: どれかのぴったりだけの名前とぴったり同じ部屋の行だけ
  assert.equal(ctx.YRooms.exactLines(two.body, INDEX), 2);
  assert.equal(ctx.YRooms.exactLines(bookingMail(['プレミアム ヴィラ', 'ヴィラ'], { request: 'ヴィラ' }).body, INDEX), 1);
  // 部屋の数の行があれば、その数を信じる（変更前と変更後の段を並べる形でも、「客室数 :1」なら止めない）
  const listed = bookingMail(['ヴィラ']);
  listed.body = listed.body.replace('客室別詳細', '客室別詳細（変更前）\n客室タイプ　　　　　　　:ヴィラ\n\n客室別詳細（変更後）');
  assert.equal(ctx.YRooms.exactLines(listed.body, INDEX), 2);
  const r1 = decideTwice(listed, bookingAi(['ヴィラ']));
  assert.equal(r1.result, '済み', r1.logReason);
  assert.deepEqual(idsOf(r1), ['R4']);
});

test('Booking.com: 止め（棟の名前）は、お名前とリクエストの行を見ない。ほかの契約の通知を、お客様の名前「Asagiri」やリクエストの「若草」「潮の宿」で通さない（12/9 見直し）', () => {
  const ran = '見本の宿 離れ・蘭 御中';
  const cases = [
    [['スタンダード ヴィラ'], { to: ran, guest: 'Asagiri Sample' }, '朝霧'],
    [['スーペリア ヴィラ'], { to: ran, request: '若草 予約に注意' }, '若草'],
    [['1 ベッドルーム ハウス'], { to: ran, request: '潮の宿を楽しみにしています' }, 'しおⅠ・しおⅡ'],
    // リクエストが2行になっても、続きの行は見ない
    [['スーペリア ヴィラ'], { to: ran, request: 'よろしくお願いします\n若草 予約に注意\nBOOKING NOTE : Payment charge is JPY 1234.5' }, '若草'],
    [['ヴィラ'], { to: ran, guest: 'Shizuku Sample', request: 'Shizuku' }, '雫']
  ];
  cases.forEach(([types, opts, nm]) => {
    const d = decideTwice(bookingMail(types, opts), bookingAi(types, { guest_name: opts.guest || 'Mia Sample' }));
    assert.equal(d.result, '要確認', JSON.stringify(opts));
    assert.equal(d.review.reason, 'この通知に' + nm + 'の名前がない（別の契約の予約かもしれない）。部屋を確かめて「これで登録」に✓を付けてください', JSON.stringify(opts));
  });
  // かっこの付いた見出し（楽天の「(備考)」の形）も同じ
  const biko = bookingMail(['スーペリア ヴィラ'], { to: ran, request: '若草 予約に注意' });
  biko.body = biko.body.replace('お客様からのリクエスト　:', '(備考) : ');
  assert.match(biko.body, /\n\(備考\) : 若草 予約に注意\n/);
  const db = decideTwice(biko, bookingAi(['スーペリア ヴィラ']));
  assert.equal(db.result, '要確認');
  assert.match(db.review.reason, /^この通知に若草の名前がない/);
  // 宛名に5棟があれば、お名前が「Asagiri」でもリクエストが何でも今までどおり入る
  const ok = decideTwice(bookingMail(['スタンダード ヴィラ'], { guest: 'Asagiri Sample', request: '若草 予約に注意\nBOOKING NOTE : x' }), bookingAi(['スタンダード ヴィラ'], { guest_name: 'Asagiri Sample' }));
  assert.equal(ok.result, '済み', ok.logReason);
  assert.deepEqual(idsOf(ok), ['R2']);
  // リクエストのすぐ次の見出しのある行（宛名の代わりに「施設名 :」の行で棟が分かる形）は、また見る
  const fac = decideTwice(bookingMail(['ヴィラ'], { to: '宿研からの通知', request: 'Shizuku はどこ\n施設名　　　　　　　　　:見本の宿 雫' }), bookingAi(['ヴィラ']));
  assert.equal(fac.result, '済み', fac.logReason);
  assert.deepEqual(idsOf(fac), ['R4']);
  const noFac = decideTwice(bookingMail(['ヴィラ'], { to: '宿研からの通知', request: 'Shizuku はどこ' }), bookingAi(['ヴィラ']));
  assert.equal(noFac.result, '要確認');
  assert.match(noFac.review.reason, /^この通知に雫の名前がない/);
});

test('Booking.com の違う名前の複数室: スーペリア ヴィラ＋ヴィラは若草・雫。4室はしおⅠ・若草・朝霧・雫。同じ名前の2室は【要確認】（12/9）', () => {
  const two = decideTwice(bookingMail(['スーペリア ヴィラ', 'ヴィラ']), bookingAi(['スーペリア ヴィラ', 'ヴィラ']));
  assert.equal(two.result, '済み', two.logReason);
  assert.deepEqual(idsOf(two), ['R3', 'R4']);
  const four = ['1 ベッドルーム ハウス', 'スーペリア ヴィラ', 'スタンダード ヴィラ', 'ヴィラ'];
  const d4 = decideTwice(bookingMail(four), bookingAi(four));
  assert.equal(d4.result, '済み', d4.logReason);
  assert.deepEqual(idsOf(d4), ['R5', 'R3', 'R2', 'R4']);
  const same = decideTwice(bookingMail(['スーペリア ヴィラ', 'スーペリア ヴィラ']), bookingAi(['スーペリア ヴィラ', 'スーペリア ヴィラ']));
  assert.equal(same.result, '要確認');
  assert.equal(same.review.reason, '同じ部屋（若草）が2回出てくる');
});
