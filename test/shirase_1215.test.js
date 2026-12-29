/**
 * 知らせを受けた人が止まる所4つの直し（12/15）のテスト。
 * 仮想試験運用の「正解を知らない AI の役」5人が、渡す版の知らせの文で手を止めた所:
 *   1. 【重なり】の知らせ: だれが・どちらを・どこで直すか、予約サイトと宿研の側、原因、いつまでに、が分からない
 *   2. 【止まっています】と次の朝のエラー: 「初期設定をやり直してください」と「半日待つ」が同じ1通に並ぶ。直ったあとも朝に残る
 *   3. 自動で入った変更: 前の朝の一覧と人数が違うのに、変更が入ったのか間違いなのかが分からない
 *   4. 「確かめること」: 人が動く行と、見るだけの行が混ざっている
 * 例はすべて架空。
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

const core = loadGas({});
const ROOMS = [{ id: 'R1', name: '暁' }, { id: 'R2', name: '雫' }, { id: 'R3', name: '若草' }, { id: 'R4', name: '朝霧' }];
const BY_ID = {};
ROOMS.forEach((r) => { BY_ID[r.id] = r; });
const row = (o) => Object.assign({
  status: '確定', nights: 1, adults: 2, children: 0, breakfast: 'あり', checkinTime: '15:00', flags: '', requests: '',
  channel: 'たびねこ予約', stockClosed: '', createdAt: '2026-12-10 09:00:00'
}, o);
const morning = (o) => plain(core.YReports.morning(Object.assign({
  today: '2026-12-16', rows: [], rooms: ROOMS, openReviews: [], yado: { stop: [], reopen: [] }, ignored: [], skipped: [], overlaps: [],
  aiStatus: 'OK', lastSuccess: '2026-12-16 05:55:00', consumables: [], madeAt: '6:00'
}, o)));

// ---------- 1. 【重なり】 ----------

test('重なり: 予約元・台帳に入った日時・電話などの予約で宿研の✓がないか、を持たせる', () => {
  const rows = [
    row({ key: 'TN-1#R3', guest: '青木 さくら', checkin: '2027-01-02', checkout: '2027-01-03', roomId: 'R3', roomName: '若草', createdAt: '2026-12-14 01:20:00' }),
    row({ key: 'F-1#R3', guest: '千葉 亮', checkin: '2027-01-02', checkout: '2027-01-03', roomId: 'R3', roomName: '若草', channel: '電話', stockClosed: false, createdAt: '2026-12-13 16:05:00' })
  ];
  const ov = plain(core.YViews.findOverlaps(rows, BY_ID));
  assert.equal(ov.length, 1);
  assert.deepEqual(ov[0].channels, ['たびねこ予約', '電話']);
  assert.deepEqual(ov[0].createdAt, ['2026-12-14 01:20:00', '2026-12-13 16:05:00']);
  assert.deepEqual(ov[0].yadoOpen, [false, true], '予約サイトの予約は宿研を通るので false。電話の予約で✓がなければ true');
  assert.equal(core.YViews.overlapText(ov[0]), '若草 1/2(土): 青木 さくら様（たびねこ予約） と 千葉 亮様（電話）');
  // 宿研を止めてあれば false
  const closed = plain(core.YViews.findOverlaps([rows[0], Object.assign({}, rows[1], { stockClosed: true })], BY_ID));
  assert.deepEqual(closed[0].yadoOpen, [false, false]);
  // お名前のない予約・経路の空の予約・同じお名前
  const odd = plain(core.YViews.findOverlaps([
    row({ key: 'a', guest: '', checkin: '2027-01-02', checkout: '2027-01-03', roomId: 'R3', roomName: '若草', channel: '' }),
    row({ key: 'b', guest: '', checkin: '2027-01-02', checkout: '2027-01-03', roomId: 'R3', roomName: '若草' })
  ], BY_ID));
  assert.equal(core.YViews.overlapText(odd[0]), '若草 1/2(土): お名前なし（経路が分からない） と お名前なし（たびねこ予約）');
  const same = plain(core.YViews.findOverlaps([
    row({ key: 'a', guest: '青木 さくら', checkin: '2027-01-02', checkout: '2027-01-03', roomId: 'R3', roomName: '若草' }),
    row({ key: 'b', guest: '青木　さくら', checkin: '2027-01-02', checkout: '2027-01-03', roomId: 'R3', roomName: '若草', channel: 'そらまめトラベル' })
  ], BY_ID));
  assert.match(core.YViews.overlapText(same[0]), /（同じお名前なので、同じ予約の知らせが2通来たのかもしれません）$/);
  // 前の形の重なり（channels のない物）を渡しても落ちない
  assert.equal(core.YViews.overlapText({ roomName: '暁', from: '2027-01-02', to: '2027-01-03', guests: ['甲', '氏名?'] }), '暁 1/2(土): 甲様 と お名前なし');
});

test('【重なり】のメール: 役が分からなかった6つ（だれが・どちらを・どこで・予約サイトと宿研の側・原因・いつまでに）を書く', () => {
  const rows = [
    row({ key: 'TN-1#R3', guest: '青木 さくら', checkin: '2027-01-02', checkout: '2027-01-04', nights: 2, roomId: 'R3', roomName: '若草', createdAt: '2026-12-14 01:20:00' }),
    row({ key: 'F-1#R3', guest: '千葉 亮', checkin: '2027-01-02', checkout: '2027-01-04', nights: 2, roomId: 'R3', roomName: '若草', channel: '電話', stockClosed: false, createdAt: '2026-12-13 16:05:00' })
  ];
  const ov = core.YViews.findOverlaps(rows, BY_ID);
  const body = core.YViews.overlapMail(ov, '2026-12-16');
  const lines = body.split('\n');
  assert.equal(lines[0], '同じ部屋・同じ日に、予約が2件入っています。');
  // だれが: 1行目のすぐ下に置く（12/15 夜。自分が台帳を直してよいのかで役3人が止まった）
  assert.equal(lines[1], '直すのは、予約の担当の方（ふだん予約サイトや宿研を見ている方）です。ほかの方は、担当の方にこのメールのことを伝えるだけで大丈夫です。');
  assert.equal(lines[2], '');
  // どの予約か: 予約元と、台帳に入った日時。電話などの予約で宿研の✓がなければ、事実として書く
  assert.equal(lines[3], '・若草 1/2(土) から2泊（重なる夜まであと17日）');
  assert.equal(lines[4], '　青木 さくら様（たびねこ予約） 12/14 1:20 に台帳に入った予約');
  assert.equal(lines[5], '　千葉 亮様（電話） 12/13 16:05 に台帳に入った予約。台帳の「宿研を止めた」に✓がありません');
  // いつまでに・どの順で
  assert.match(body, /\n\n2件とも台帳とカレンダーに入れたまま、稼働表で赤くしています。どちらを残すかは、仕組みでは決めません。重なる夜までに、次の順で台帳を直してください。\n\n1\. /);
  // まず同じ予約の2通でないかを見る → 別々の予約なら宿で決めて、台帳の「部屋」か「状態」を直す
  assert.match(body, /\n1\. 2件の予約のメール（電話などの予約は受けたときの控え）を見比べます。\n2\. 当てはまるものを選んで、台帳を直します。\n　・同じ予約が2回入っていた → 片方の行の「状態」を「取消」にします。\n/);
  assert.match(body, /\n　・台帳の部屋が、予約の部屋と違っていた → その行の「部屋」を正しい部屋の名前にします。\n/);
  assert.match(body, /\n　・別々の予約が同じ部屋に入っていた → .*その夜に空いている部屋は、「稼働表」と宿研で確かめてください。部屋を替えるなら「部屋」を新しい部屋の名前に、お断りするなら「状態」を「取消」にします。\n3\. 5分以内にカレンダーと稼働表も直ります。稼働表の赤が消えたら、台帳の直しは終わりです。\n/);
  assert.match(body, /\n台帳の行は消さずに、「部屋」か「状態」を書き換えます。\n/);
  // 予約サイトと宿研の側: 仕組みは何もしない。手続きは「この仕組みを入れる前と同じやり方で」。部屋を替えたときの宿研だけ1行書く（12/15 夜）
  assert.match(body, /仕組みは、お客様・予約サイト・宿研には何も連絡しません。お客様への連絡と、予約サイト・宿研での手続きは、この仕組みを入れる前と同じやり方でお願いします。\n部屋を替えたときは、替えた先の部屋のその夜を、宿研で止めてください（電話などの予約を受けたときと同じです）。/);
  // 原因
  assert.match(body, /\n別々の予約が同じ部屋に入るのは、たとえば電話などの予約で宿研の在庫を止める前に、予約サイトから同じ部屋の予約が入ったときです。$/);
  // 前の文（どちらを・どこで、が分からなかった）は出さない
  assert.doesNotMatch(body, /どちらかを取り消すか、部屋を替えてください/);
  // 重なる夜までの日数の言い方
  assert.match(core.YViews.overlapMail(ov, '2027-01-01'), /（重なる夜は明日からです）/);
  assert.match(core.YViews.overlapMail(ov, '2027-01-02'), /（重なる夜は今日からです）/);
  assert.match(core.YViews.overlapMail(ov, '2027-01-03'), /（重なる夜はもう始まっています）/);
  // 今日が渡らなくても落ちない（日数を書かないだけ）
  assert.match(core.YViews.overlapMail(ov, ''), /\n・若草 1\/2\(土\) から2泊\n/);
  // 2件あれば両方並ぶ
  const two = core.YViews.findOverlaps(rows.concat([
    row({ key: 'c', guest: '大野 健', checkin: '2027-02-01', checkout: '2027-02-02', roomId: 'R1', roomName: '暁' }),
    row({ key: 'd', guest: '井上 みどり', checkin: '2027-02-01', checkout: '2027-02-02', roomId: 'R1', roomName: '暁', channel: 'そらまめトラベル' })
  ]), BY_ID);
  assert.equal((core.YViews.overlapMail(two, '2026-12-16').match(/\n・/g) || []).length, 2);
});

test('重なり: 毎朝のメール・紙・ダッシュボードは、同じ短い言葉（予約元つき・だれが何をするか）', () => {
  const rows = [
    row({ key: 'TN-1#R3', guest: '青木 さくら', checkin: '2027-01-02', checkout: '2027-01-03', roomId: 'R3', roomName: '若草' }),
    row({ key: 'F-1#R3', guest: '千葉 亮', checkin: '2027-01-02', checkout: '2027-01-03', roomId: 'R3', roomName: '若草', channel: '電話', stockClosed: true })
  ];
  const ov = core.YViews.findOverlaps(rows, BY_ID);
  const rep = core.YReports.morning({ today: '2026-12-16', rows, rooms: ROOMS, openReviews: [], yado: { stop: [], reopen: [] }, ignored: [], skipped: [], overlaps: ov, aiStatus: 'OK', lastSuccess: 'x', consumables: [] });
  const m = plain(rep);
  assert.deepEqual(m.todo, ['同じ部屋・同じ日に予約が2件: 若草 1/2(土): 青木 さくら様（たびねこ予約） と 千葉 亮様（電話） → どちらかの部屋を替えるか、取り消すかを決めて、台帳を直します（手順は【重なり】のメールにあります）']);
  for (const layout of core.YPrint.LAYOUTS) {
    const h = core.YPrint.today(rep, { innName: '見本の宿', layout });
    assert.match(h, /<div class="alertbox"><b>同じ部屋・同じ日に予約が2件<\/b><br>若草 1\/2\(土\): 青木 さくら様（たびねこ予約） と 千葉 亮様（電話）<br><span class="hint">予約の担当の方が、どちらかの部屋を替えるか、取り消すかを決めて、台帳を直します。直すと、この欄から消えます<\/span><\/div>/, layout);
    assert.doesNotMatch(h, /どちらかを取り消すか、部屋を替えてください/, layout);
  }
  const snap = plain(core.YDash.snapshot({ today: '2026-12-16', builtAt: 'x', innName: '見本の宿', rows, reviews: [], rooms: ROOMS, yado: { stop: [], reopen: [] }, holidays: [], days: 30 }));
  const c = snap.checks.find((x) => /2件/.test(x.text));
  assert.equal(c.text, '同じ部屋・同じ日に予約が2件: 若草 1/2（土）　青木 さくら様（たびねこ予約） と 千葉 亮様（電話）');
  assert.deepEqual(c.detail, ['予約の担当の方が、どちらかの部屋を替えるか、取り消すかを決めて、台帳を直します（手順は【重なり】のメールにあります）']);
  assert.equal(c.level, 'alert');
  assert.equal(c.link, 'grid');
});

// ---------- 2. 【止まっています】と次の朝のエラー ----------

test('理由の文から、人への頼みごとの文を外す（起きたことだけを残す）', () => {
  const W = core.YWatch;
  assert.equal(W.reasonOnly('予約カレンダーが見つかりません。メニューの初期設定をやり直してください'), '予約カレンダーが見つかりません');
  assert.equal(W.reasonOnly('Calendar の内部エラー'), 'Calendar の内部エラー');
  assert.equal(W.reasonOnly('空きのカレンダーが見つかりません（設定の「空きカレンダーID」を確かめてください）'), '空きのカレンダーが見つかりません（設定の「空きカレンダーID」を確かめてください）', '全部が頼みごとの1文なら元のまま');
  assert.equal(W.reasonOnly('初期設定をやり直してください'), '初期設定をやり直してください');
  assert.equal(W.reasonOnly('書けませんでした。やり直して下さい。'), '書けませんでした');
  assert.equal(W.reasonOnly(''), '');
  assert.equal(W.reasonOnly(null), '');
  assert.equal(W.reasonOnly(undefined), '');
  assert.equal(W.reasonOnly('Exception: Service error: Calendar'), 'Exception: Service error: Calendar');
});

test('【止まっています】のメール: することは1つだけ（待つ。半日たっても直らないときだけ、仕組みを入れたアカウントの方が初期設定をやり直す）', () => {
  const W = core.YWatch;
  const asks = '予約カレンダーが見つかりません。メニューの初期設定をやり直してください';
  const m = plain(W.alertMail({ first: asks, last: asks }, '12/15 14:05'));
  assert.match(m.subject, /^【止まっています】カレンダーに書けていません（予約は消えていません）$/);
  assert.match(m.body, /\n理由: 予約カレンダーが見つかりません\n/);
  assert.equal((m.body.match(/やり直/g) || []).length, 1, '「初期設定をやり直す」は半日たっても直らないときの1回だけ');
  assert.match(m.body, /^予約は消えていません。いま、することはありません。\n\n/, '安心できることが頭にある');
  assert.match(m.body, /\n仕組みが5分おきに書き直しを続けていて、直ったら「直りました」のメールをお送りします。\n/);
  assert.match(m.body, /半日たっても直らないときは、スプレッドシートのメニュー「困ったとき → 初期設定をやり直す」を押してください。押すのは、仕組みを入れたアカウントの方です（台帳・要確認・設定の中身はそのままです）。$/);
  assert.match(m.body, /台帳に入った予約は消えていません。/);
  // はじめの理由が違うときは両方（どちらも頼みごとを外す）
  const m2 = plain(W.alertMail({ first: 'A。押してください', last: 'B' }, '12/2 9:00'));
  assert.match(m2.body, /理由: B\n（はじめの理由: A）/);
  // 直りました: することがないと書く
  assert.match(plain(W.recoveredMail('12/15 14:05')).body, /\nすることはありません。毎晩2時の点検でも、カレンダーを台帳と見比べて直します。$/);
});

test('最後に起きたエラー: そのあとにうまく動いた回があれば「直っている」', () => {
  const W = core.YWatch;
  assert.equal(W.lastError('', '2026-12-16 06:00:00'), null);
  assert.equal(W.lastError(null, null), null);
  assert.deepEqual(plain(W.lastError('2026-12-15 14:05:10 予約カレンダーが見つかりません。メニューの初期設定をやり直してください', '2026-12-16 05:55:03')),
    { at: '2026-12-15 14:05:10', message: '予約カレンダーが見つかりません', resolved: true });
  assert.equal(W.lastError('2026-12-16 05:57:10 Calendar の内部エラー', '2026-12-16 05:55:03').resolved, false, 'エラーのあとに動いた回がない');
  assert.equal(W.lastError('2026-12-16 05:57:10 Calendar の内部エラー', '').resolved, false, '一度も動いていない');
  assert.equal(W.lastError('2026-12-16 05:57:10 Calendar の内部エラー', '2026-12-16 05:57:10').resolved, false, '同じ秒は「あと」に数えない');
  // 時刻の付いていない文（前の形）でも落ちない。直ったかは分からないので false
  assert.deepEqual(plain(W.lastError('時刻のないエラー', '2026-12-16 05:55:03')), { at: '', message: '時刻のないエラー', resolved: false });
});

test('毎朝のメール: 直ったエラーは「見るだけでよいこと」で件数に数えない。直っていなければ「すること」に、することを1つだけ', () => {
  const err = '2026-12-15 14:05:10 予約カレンダーが見つかりません。メニューの初期設定をやり直してください';
  const ok = morning({ lastError: plain(core.YWatch.lastError(err, '2026-12-16 05:55:03')) });
  assert.deepEqual(ok.todo, []);
  assert.deepEqual(ok.info, ['12/15 14:05 にエラーが起きましたが、いまは動いています（予約カレンダーが見つかりません）']);
  assert.doesNotMatch(ok.subject, /すること/);
  assert.doesNotMatch(ok.text, /やり直/, '直っているのに「初期設定をやり直す」と書かない');
  assert.doesNotMatch(ok.text, /最後に起きたエラー/);
  const ng = morning({ lastError: plain(core.YWatch.lastError(err, '2026-12-15 14:00:00')) });
  assert.deepEqual(ng.info, []);
  assert.deepEqual(ng.todo, ['12/15 14:05 にエラーが起きて、そのあとうまく動いた回がまだありません（予約カレンダーが見つかりません） → そのまま待ちます（5分おきにやり直しています）。' +
    '半日たっても直らないときは、スプレッドシートのメニュー「困ったとき → 初期設定をやり直す」を押してください']);
  assert.match(ng.subject, /（すること1件）$/);
  // エラーがなければ何も出ない
  const none = morning({ lastError: null });
  assert.deepEqual(none.todo.concat(none.info), []);
});

// ---------- 3. 自動で入った変更の印 ----------

test('変更の印: 履歴の「内容」から、一覧に出ている項目の変わり方だけを取り出す（金額・電話・予約番号・印・状態・プランは出さない）', () => {
  const P = (d) => plain(core.YReports.changeParts(d));
  assert.deepEqual(P('大人 4→5、金額 30000→36000'), ['大人 4→5']);
  assert.deepEqual(P('金額 30000→36000、電話 090-0000-0000→080-1111-1111、予約番号 A→A・B、印 →人数?、状態 確定→取消、プラン 素泊まり→朝食付き'), []);
  assert.deepEqual(P('チェックイン 2026-12-05→2026-12-12、チェックアウト 2026-12-06→2026-12-13、泊数 1→2'), ['チェックイン 12/5→12/12', 'チェックアウト 12/6→12/13', '泊数 1→2']);
  assert.deepEqual(P('時刻 15:00→17:00、部屋 暁→雫、朝食 あり→なし、子ども （空）→1'), ['チェックインの時刻 15:00→17:00', '部屋 暁→雫', '朝食 あり→なし', '子ども 空欄→1']);
  assert.deepEqual(P('氏名 山田 太郎→山田 花子'), ['氏名 山田 太郎→山田 花子']);
  // 要望の中の読点では切らない。長い要望は50字で切る
  assert.deepEqual(P('要望 （空）→えび、かにのアレルギーがあります、金額 1→2'), ['要望 空欄→えび、かにのアレルギーがあります']);
  assert.equal(P('要望 （空）→' + 'あ'.repeat(80))[0], '要望 ' + ('空欄→' + 'あ'.repeat(80)).slice(0, 50) + '…');
  // 項目の名前で始まらない文（部屋を足した・人数をまとめた など）は印にしない。金額の入った文も出ない
  assert.deepEqual(P('人数を1行目の合計にまとめた、金額を1行目にまとめた（30000→空）'), []);
  assert.deepEqual(P('取り消した部屋（暁・雫）の人数と金額をこの行に移した'), []);
  assert.deepEqual(P('印「人数は1行目に合計」を付けた'), []);
  assert.deepEqual(P('金額 （空）→12000（10分以内に届いた2つ目のフォームの料金）'), []);
  assert.deepEqual(P(''), []);
  assert.deepEqual(P(null), []);
  assert.deepEqual(P(undefined), []);
  assert.deepEqual(P(123), []);
});

test('変更の印: 履歴の「変更」の行だけ・予約ごとにまとめる。元がフォームか、予約サイトか、メールか', () => {
  const changes = [
    { time: '2026-12-15 15:30:00', key: 'TN-2#R1', action: '変更', detail: '大人 4→5、金額 30000→36000', source: 'm-9' },
    { time: '2026-12-15 18:02:00', key: 'TN-3#R2', action: '変更', detail: '時刻 15:00→17:00', source: 'FORM-7' },
    { time: '2026-12-15 19:00:00', key: 'TN-2#R1', action: '変更', detail: '朝食 あり→なし', source: 'm-10' },
    { time: '2026-12-15 19:10:00', key: 'TN-4#R4', action: '追加', detail: '上田 光 2026-12-20〜2026-12-21 朝霧', source: 'm-11' },
    { time: '2026-12-15 19:20:00', key: 'TN-5#R4', action: '取消', detail: '上田 光 2026-12-20〜2026-12-21 朝霧', source: 'm-12' },
    { time: '2026-12-15 19:30:00', key: 'TN-6#R4', action: '変更', detail: '金額 1→2', source: 'm-13' },
    { time: '2026-12-15 19:40:00', key: '', action: '変更', detail: '大人 1→2', source: 'm-14' },
    null, 'x', 5
  ];
  const marks = plain(core.YReports.changeMarks(changes));
  assert.deepEqual(Object.keys(marks).sort(), ['TN-2#R1', 'TN-3#R2'], '追加・取消・金額だけの変更・キーのない行は印にしない');
  assert.equal(core.YReports.markText(marks['TN-2#R1'], { channel: 'たびねこ予約' }), '12/15 に予約サイトから変更: 大人 4→5 ／ 12/15 に予約サイトから変更: 朝食 あり→なし');
  assert.equal(core.YReports.markText(marks['TN-3#R2'], { channel: '電話' }), '12/15 にフォームで変更: チェックインの時刻 15:00→17:00');
  // 電話などの予約がメールで変わった（【要確認】で✓を付けた など）ときは「メールで」
  assert.equal(core.YReports.markText(marks['TN-2#R1'].slice(0, 1), { channel: '電話' }), '12/15 にメールで変更: 大人 4→5');
  assert.equal(core.YReports.markText([], {}), '');
  assert.equal(core.YReports.markText(undefined, {}), '');
  assert.deepEqual(plain(core.YReports.changeMarks(null)), {});
  assert.deepEqual(plain(core.YReports.changeMarks('x')), {});
});

test('変更の印: 毎朝のメールの行の終わり・「今日の一覧」シートの4列目・紙の枠に出る。金額と電話は出ない', () => {
  const rows = [
    row({ key: 'TN-2#R1', guest: '大野 健', checkin: '2026-12-16', checkout: '2026-12-18', nights: 2, roomId: 'R1', roomName: '暁', adults: 5, amount: 36000, phone: '090-0000-0000' }),
    row({ key: 'TN-3#R2', guest: '井上 みどり', checkin: '2026-12-17', checkout: '2026-12-18', roomId: 'R2', roomName: '雫', checkinTime: '17:00', channel: '電話', stockClosed: true }),
    row({ key: 'TN-4#R4', guest: '上田 光', checkin: '2026-12-15', checkout: '2026-12-16', roomId: 'R4', roomName: '朝霧' }),
    row({ key: 'TN-7#R3', guest: '加藤 修', checkin: '2026-12-14', checkout: '2026-12-19', nights: 5, roomId: 'R3', roomName: '若草' }),
    row({ key: 'TN-8#R4', guest: '木村 葵', checkin: '2026-12-25', checkout: '2026-12-26', roomId: 'R4', roomName: '朝霧' })
  ];
  const changes = [
    { time: '2026-12-15 15:30:00', key: 'TN-2#R1', action: '変更', detail: '大人 4→5、金額 30000→36000、電話 090-0000-0000→080-1111-1111', source: 'm-9' },
    { time: '2026-12-15 18:02:00', key: 'TN-3#R2', action: '変更', detail: '時刻 15:00→17:00', source: 'FORM-7' },
    { time: '2026-12-15 20:00:00', key: 'TN-4#R4', action: '変更', detail: 'チェックアウト 2026-12-17→2026-12-16、泊数 2→1', source: 'm-15' },
    { time: '2026-12-15 21:00:00', key: 'TN-7#R3', action: '変更', detail: 'チェックアウト 2026-12-18→2026-12-19、泊数 4→5', source: 'm-16' },
    { time: '2026-12-15 22:00:00', key: 'TN-8#R4', action: '変更', detail: '大人 2→3', source: 'm-17' }
  ];
  const rep = core.YReports.morning({ today: '2026-12-16', rows, rooms: ROOMS, openReviews: [], yado: { stop: [], reopen: [] }, ignored: [], skipped: [], overlaps: [], aiStatus: 'OK', lastSuccess: 'x', consumables: [], changes });
  const m = plain(rep);
  const lines = m.text.split('\n');
  // 今日のチェックイン・今日のチェックアウト・明日のチェックインの行の終わり
  assert.ok(lines.includes('  15:00 暁 大野 健様 大人5 朝食あり ★2泊［12/15 に予約サイトから変更: 大人 4→5］'), m.text);
  assert.ok(lines.includes('  朝霧 上田 光様［12/15 に予約サイトから変更: チェックアウト 12/17→12/16、泊数 2→1］'), m.text);
  assert.ok(lines.includes('  17:00 雫 井上 みどり様 大人2 朝食あり［12/15 にフォームで変更: チェックインの時刻 15:00→17:00］'), m.text);
  // 一覧に出ていない予約（12/25 の木村様）の印は、どこにも出ない
  assert.doesNotMatch(m.text, /木村|大人 2→3/);
  // 金額と電話は出ない（件名・本文・シート・印のどこにも）
  assert.doesNotMatch(JSON.stringify([m.subject, m.text, m.sheet, m.marks, m.todo, m.info]), /30000|36000|090-0000|080-1111/);
  // 印は件数に数えない（「すること」ではない）
  assert.doesNotMatch(m.subject, /すること/);
  assert.deepEqual(m.todo.concat(m.info), []);
  // 「今日の一覧」シートの4列目
  assert.ok(m.sheet.some((r) => r[1] === '暁' && r[3] === '大人5 朝食あり ★2泊 ［12/15 に予約サイトから変更: 大人 4→5］'), JSON.stringify(m.sheet));
  assert.ok(m.sheet.some((r) => r[1] === '朝霧' && r[3] === '［12/15 に予約サイトから変更: チェックアウト 12/17→12/16、泊数 2→1］'), JSON.stringify(m.sheet));
  // 返り値の marks: 一覧と紙に出ている予約の分（連泊中の加藤様は、メールの本文に行がないが紙には出ている）
  assert.deepEqual(m.marks.map((x) => x.key), ['TN-2#R1', 'TN-4#R4', 'TN-3#R2', 'TN-7#R3']);
  assert.deepEqual(m.marks[3], { key: 'TN-7#R3', room: '若草', guest: '加藤 修様', text: '12/15 に予約サイトから変更: チェックアウト 12/18→12/19、泊数 4→5' });
  // 紙: 3つの並べ方に共通の枠が1つ（赤い枠ではない）
  for (const layout of core.YPrint.LAYOUTS) {
    const h = core.YPrint.today(rep, { innName: '見本の宿', layout });
    assert.equal((h.match(/<div class="notebox">/g) || []).length, 1, layout);
    assert.match(h, /<div class="notebox"><b>前の朝の紙から変わった予約<\/b><br>暁　大野 健様　12\/15 に予約サイトから変更: 大人 4→5<br>朝霧　上田 光様　12\/15 に予約サイトから変更: チェックアウト 12\/17→12\/16、泊数 2→1<br>雫　井上 みどり様　12\/15 にフォームで変更: チェックインの時刻 15:00→17:00<br>若草　加藤 修様　12\/15 に予約サイトから変更: チェックアウト 12\/18→12\/19、泊数 4→5<br><span class="hint">変更の知らせが届いて、仕組みが台帳を直しました。この紙は、直したあとの内容です<\/span><\/div>/, layout);
    assert.doesNotMatch(h, /30000|36000|090-0000|080-1111|木村/, layout);
  }
  // 変更がなければ、行も紙も前と同じ（枠を出さない）
  const plainRep = core.YReports.morning({ today: '2026-12-16', rows, rooms: ROOMS, openReviews: [], yado: { stop: [], reopen: [] }, ignored: [], skipped: [], overlaps: [], aiStatus: 'OK', lastSuccess: 'x', consumables: [] });
  assert.deepEqual(plain(plainRep).marks, []);
  assert.doesNotMatch(plain(plainRep).text, /変更:/);
  for (const layout of core.YPrint.LAYOUTS) assert.doesNotMatch(core.YPrint.today(plainRep, { layout }), /<div class="notebox">|前の朝の紙から変わった予約/, layout);
  // 名前に記号があっても、紙では文字として出る
  const evil = core.YReports.morning({ today: '2026-12-16', rows: [row({ key: 'X#R1', guest: '<b>太郎</b>', checkin: '2026-12-16', checkout: '2026-12-17', roomId: 'R1', roomName: '暁' })], rooms: ROOMS, openReviews: [], yado: { stop: [], reopen: [] }, ignored: [], skipped: [], overlaps: [], aiStatus: 'OK', lastSuccess: 'x', consumables: [],
    changes: [{ time: '2026-12-15 15:30:00', key: 'X#R1', action: '変更', detail: '要望 （空）→<script>alert(1)</script>', source: 'm-1' }] });
  const eh = core.YPrint.today(evil, { layout: '時間の順' });
  assert.doesNotMatch(eh, /<script>|<b>太郎/);
  assert.match(eh, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
});

test('変更の印の起点: 次の日は前の日の1通目を作った時刻から。同じ日の送り直しは1通目と同じ起点。前の朝の一覧がなければ印を付けない', () => {
  const B = (stored, today, last, now) => plain(core.YReports.markBase(stored, today, last, now));
  // 前の朝の一覧が一度もない（入れた日の最初の朝）: 起点は空（印を付けない）。その日の1通目の時刻を覚える
  assert.deepEqual(B(null, '2026-12-17', null, '2026-12-17 06:00:05'), { from: '', next: { day: '2026-12-17', from: '', made: '2026-12-17 06:00:05' } });
  // その日の送り直し: 前の朝の一覧がなかった日は、1通目を作った時刻から
  assert.deepEqual(B({ day: '2026-12-17', from: '', made: '2026-12-17 06:00:05' }, '2026-12-17', '2026-12-17 06:00:09', '2026-12-17 10:00:00'), { from: '2026-12-17 06:00:05', next: null });
  // 次の日: 前の日の1通目を作った時刻から（前の日の送り直しの時刻（LAST_MORNING）からではない）
  assert.deepEqual(B({ day: '2026-12-17', from: '', made: '2026-12-17 06:00:05' }, '2026-12-18', '2026-12-17 10:00:03', '2026-12-18 06:00:04'),
    { from: '2026-12-17 06:00:05', next: { day: '2026-12-18', from: '2026-12-17 06:00:05', made: '2026-12-18 06:00:04' } });
  // その日の送り直しは、1通目と同じ起点（印が消えない）
  assert.deepEqual(B({ day: '2026-12-18', from: '2026-12-17 06:00:05', made: '2026-12-18 06:00:04' }, '2026-12-18', '2026-12-18 06:00:09', '2026-12-18 11:00:00'), { from: '2026-12-17 06:00:05', next: null });
  // この版に上げた最初の朝（覚えた物がまだない）: 前の朝の一覧を送った時刻から
  assert.deepEqual(B(null, '2026-12-16', '2026-12-15 06:00:09', '2026-12-16 06:00:04'), { from: '2026-12-15 06:00:09', next: { day: '2026-12-16', from: '2026-12-15 06:00:09', made: '2026-12-16 06:00:04' } });
  // こわれた値でも落ちない
  assert.equal(B('x', '2026-12-16', '2026-12-15 06:00:09', 'n').from, '2026-12-15 06:00:09');
  assert.equal(B([], '2026-12-16', undefined, 'n').from, '');
  assert.equal(B({ day: '2026-12-16' }, '2026-12-16', '2026-12-15 06:00:09', 'n').from, '');
});

// ---------- 4. 「すること」と「見るだけでよいこと」 ----------

test('毎朝のメール: 人が動く行は「すること」（1行ずつ何をするか）、見るだけの行は「見るだけでよいこと」（わけを一言）。件名は「（すること◯件）」', () => {
  const rows = [
    row({ key: 'TN-1#R3', guest: '青木 さくら', checkin: '2027-01-02', checkout: '2027-01-03', roomId: 'R3', roomName: '若草' }),
    row({ key: 'F-1#R3', guest: '千葉 亮', checkin: '2027-01-02', checkout: '2027-01-03', roomId: 'R3', roomName: '若草', channel: '電話', stockClosed: false }),
    row({ key: 'F-2#R1', guest: '大野 健', checkin: '2027-01-05', checkout: '2027-01-06', roomId: 'R1', roomName: '暁', channel: '電話', status: '取消', stockClosed: true, stockReopened: false })
  ];
  const m = morning({
    rows, overlaps: core.YViews.findOverlaps(rows, BY_ID), yado: core.YLedger.yadoPending(rows, '2026-12-16'),
    openReviews: [{ guest: '加藤 修', checkin: '2026-12-20' }, { guest: '', checkin: '' }],
    ledgerProblems: [
      { kind: 'room', message: '台帳の5行目（甲）の部屋番号「R99」が部屋シートにない（空きのカレンダーでは確認中に数えています）' },
      { kind: 'status', message: '台帳の6行目（乙）の状態「かくてい」が読めない（確定か取消にしてください）' },
      { kind: 'date', message: '台帳の7行目（丙）の日付が読めない（チェックイン「未定」・チェックアウト「」）' }
    ],
    pendingRetries: 2,
    ignored: ['口コミが投稿されました', 'メンテナンスのお知らせ'],
    skipped: ['［' + core.YReports.skipLabel('読み飛ばし') + '］予約通知A', '［' + core.YReports.skipLabel('自分のメール') + '］今日の予約', '［' + core.YReports.skipLabel('古いので読まない') + '］予約通知B'],
    lastError: plain(core.YWatch.lastError('2026-12-15 14:05:10 Calendar の内部エラー', '2026-12-16 05:55:03')),
    calendarNotes: [
      '消えていた予定を作り直しました: 暁 大野 健様 2026-12-16',
      '台帳の控えを作れていません: 2026-12-16 02:00:10 権限がありません（メニューの「困ったとき → 初期設定をやり直す」で、ドライブの許可を確かめてください）',
      '台帳にない予定がカレンダーにあります（人が直接入れた予定です。仕組みはさわりません。予約のときは、フォームから入れると台帳と空きの数に入ります）: 12/20 大掃除',
      '', null, 5
    ]
  });
  assert.deepEqual(m.todo, [
    '台帳の5行目（甲）の部屋番号「R99」が部屋シートにない（空きのカレンダーでは確認中に数えています）。予定は消さずに残しています。台帳の「部屋」を、部屋シートにある名前に直してください',
    '台帳の6行目（乙）の状態「かくてい」が読めない（確定か取消にしてください）。予定は消さずに残しています',
    '台帳の7行目（丙）の日付が読めない（チェックイン「未定」・チェックアウト「」）。予定は消さずに残しています。台帳のチェックイン日とチェックアウト日を直してください',
    '【要確認】が2件あります（加藤 修様 12/20(日)から ／ お名前なし） → 「要確認」シートで理由を見て、直して「これで登録」に✓（入れなくてよいものは「登録せずに片づける」に✓）',
    '宿研の在庫を止めていない予約: 1/2(土) 若草 千葉 亮様（電話） → 宿研で止めたら、台帳の「宿研を止めた」に✓',
    '取り消しで宿研の在庫を戻していない予約: 1/5(火) 暁 大野 健様（電話） → 宿研で戻したら、台帳の「宿研を戻した」に✓',
    '同じ部屋・同じ日に予約が2件: 若草 1/2(土): 青木 さくら様（たびねこ予約） と 千葉 亮様（電話） → どちらかの部屋を替えるか、取り消すかを決めて、台帳を直します（手順は【重なり】のメールにあります）',
    '台帳の控えを作れていません: 2026-12-16 02:00:10 権限がありません（メニューの「困ったとき → 初期設定をやり直す」で、ドライブの許可を確かめてください）'
  ]);
  assert.deepEqual(m.info, [
    '予約ではないと読んだメール 2通（件名に予約のメールがなければ、そのままで大丈夫です）: 口コミが投稿されました ／ メンテナンスのお知らせ',
    '読み飛ばしたメール 3通（台帳と同じ内容・自分のアドレスから・30日より前のメール。台帳は変えていません）: ［台帳と同じ内容］予約通知A ／ ［自分のアドレスから］今日の予約 ／ ［30日より前のメール］予約通知B',
    'まだ読めていないメールが2通あります（仕組みが5分おきに読み直しています。読めないままなら【要確認】に出します）',
    '12/15 14:05 にエラーが起きましたが、いまは動いています（Calendar の内部エラー）',
    '消えていた予定を作り直しました: 暁 大野 健様 2026-12-16',
    '台帳にない予定がカレンダーにあります（人が直接入れた予定です。仕組みはさわりません。予約のときは、フォームから入れると台帳と空きの数に入ります）: 12/20 大掃除'
  ]);
  // 件名は「すること」の件数だけ。「見るだけでよいこと」の行は数えない
  assert.match(m.subject, /（すること8件）$/);
  // 本文: 「すること（8件。予約の担当の方）」→ 行 → 空行 →「見るだけでよいこと」→ 行 → 空行 → AI の状態
  const t = m.text;
  const a = t.indexOf('\n\nすること（8件。予約の担当の方）\n- ' + m.todo[0] + '\n');
  const b = t.indexOf('\n- ' + m.todo[7] + '\n\n見るだけでよいこと\n- ' + m.info[0] + '\n');
  const c = t.indexOf('\n- ' + m.info[5] + '\n\nAI の状態: ');
  assert.ok(a > 0 && b > a && c > b, t);
  assert.doesNotMatch(t, /確かめること|- なし/);
  // 前の名前（checks）は、両方を並べた物
  assert.deepEqual(m.checks, m.todo.concat(m.info));
});

test('毎朝のメール: すること0件の朝は「すること」「- ありません」。見るだけの行もなければ、その見出しも出さない', () => {
  const none = morning({});
  assert.match(none.text, /\n\nすること\n- ありません\n\nAI の状態: ふつうに動いています/);
  assert.doesNotMatch(none.text, /見るだけでよいこと/);
  assert.match(none.subject, /^【今日の予約】12\/16\(水\) チェックイン0組・チェックアウト0組$/);
  const onlyInfo = morning({ ignored: ['口コミ'] });
  assert.match(onlyInfo.text, /\n\nすること\n- ありません\n\n見るだけでよいこと\n- 予約ではないと読んだメール 1通/);
  assert.match(onlyInfo.subject, /チェックアウト0組$/);
});

test('毎朝のメール: まだ読めていないメールは、AI が止まっているときだけ「すること」（直し方は【止まっています】のメールにある）', () => {
  const stopped = morning({ pendingRetries: 3, aiStatus: '止まっています（前払いの残高がありません）' });
  assert.deepEqual(stopped.todo, ['AI が止まっていて、まだ読めていないメールが3通あります → 直し方は【止まっています】のメールにあります（直れば自動で読み直します）']);
  assert.deepEqual(stopped.info, []);
  const waiting = morning({ pendingRetries: 3, aiStatus: 'OK' });
  assert.deepEqual(waiting.todo, []);
  assert.deepEqual(waiting.info, ['まだ読めていないメールが3通あります（仕組みが5分おきに読み直しています。読めないままなら【要確認】に出します）']);
  // 一度も読んでいない・状態が空でも「見るだけ」
  assert.deepEqual(morning({ pendingRetries: 1, aiStatus: '' }).todo, []);
  assert.deepEqual(morning({ pendingRetries: 0, aiStatus: '止まっています（x）' }).todo, []);
});

test('読み飛ばしたメールの種類の言い方', () => {
  assert.equal(core.YReports.skipLabel('読み飛ばし'), '台帳と同じ内容');
  assert.equal(core.YReports.skipLabel('自分のメール'), '自分のアドレスから');
  assert.equal(core.YReports.skipLabel('古いので読まない'), '30日より前のメール');
  assert.equal(core.YReports.skipLabel('ほかの結果'), 'ほかの結果');
  assert.equal(core.YReports.skipLabel(undefined), '');
});

// ---------- 通し（偽物の Gmail・シート・カレンダー・フォーム） ----------

function setup(start) {
  let now = jst(start);
  const svc = makeServices({ clock: () => now, mails: [], readsBySubject: {} });
  const ctx = loadGas(svc.globals);
  installClock(ctx, () => now);
  ctx.YSheets.ensureAll('owner@example.com');
  ctx.YSheets.setSetting('予約カレンダーID', 'cal-1');
  ctx.YSheets.setSetting('試作モード', 'いいえ');
  ctx.YGemini.setApiKey('test-key');
  const T = ctx.YForm.T;
  let n = 0;
  const submit = (items) => {
    n += 1;
    const id = 'resp-' + n;
    ctx.onPhoneFormSubmit({ response: {
      getId: () => id, getRespondentEmail: () => '', getTimestamp: () => new Date(now),
      getItemResponses: () => Object.keys(items).map((t) => ({ getItem: () => ({ getTitle: () => t }), getResponse: () => items[t] }))
    } });
  };
  const morningMail = () => {
    const before = svc.gmail.sent.length;
    ctx.morningReport();
    const got = svc.gmail.sent.slice(before).filter((m) => /^【今日の予約】/.test(m.subject));
    assert.equal(got.length, 1, '毎朝のメールが1通');
    return got[0];
  };
  const paperOf = (m) => m.opts.attachments.find((b) => /^yoyaku_/.test(b.name || '')).html;
  return { svc, ctx, T, submit, morningMail, paperOf, at: (s) => { now = jst(s); } };
}

test('通し: フォームの変更で仕組みが台帳を直すと、次の朝のメール・「今日の一覧」シート・紙に印が付く。送り直しても消えず、その次の朝には消える', () => {
  const e = setup('2026-12-01 10:00');
  const { T } = e;
  e.submit({ [T.kind]: '新規', [T.name]: '試験 太郎', [T.phone]: '090-0000-0000', [T.checkin]: '2026-12-03', [T.nights]: '1', [T.room]: '若草',
    [T.adults]: '2', [T.children]: '0', [T.breakfast]: '朝食あり', [T.time]: '16:00', [T.price]: '24000', [T.yado]: 'はい' });
  assert.equal(e.ctx.YSheets.readLedger().rows.filter((r) => r.guest === '試験 太郎').length, 1);
  // 12/2 の朝（最初の朝）: 明日のチェックインに出る。前の朝の一覧がないので、印は付かない
  e.at('2026-12-02 06:00');
  const m1 = e.morningMail();
  assert.match(m1.body, /\n明日 12\/3\(木\) のチェックイン 1組\n {2}16:00 若草 試験 太郎様 大人2 朝食あり\n/);
  assert.doesNotMatch(m1.body, /変更:/);
  assert.doesNotMatch(e.paperOf(m1), /notebox"|前の朝の紙から変わった予約/);
  // 12/2 の午後: 電話で人数と料金の変更を受けて、フォームから入れる
  e.at('2026-12-02 15:00');
  e.submit({ [T.kind]: '変更', [T.checkin]: '2026-12-03', [T.room]: '若草', [T.adults]: '3', [T.price]: '36000', [T.yado]: 'はい' });
  const changed = e.ctx.YSheets.readLedger().rows.filter((r) => r.guest === '試験 太郎')[0];
  assert.equal(Number(changed.adults), 3);
  assert.equal(Number(changed.amount), 36000);
  // 12/3 の朝: 今日のチェックインの行の終わりに印。金額は出ない
  e.at('2026-12-03 06:00');
  const m2 = e.morningMail();
  assert.match(m2.body, /\n■ チェックイン 1組\n {2}16:00 若草 試験 太郎様 大人3 朝食あり［12\/2 にフォームで変更: 大人 2→3］\n/);
  assert.doesNotMatch(m2.body, /24000|36000|24,000|36,000|090-0000/);
  assert.doesNotMatch(m2.subject, /すること/, '印は件数に数えない');
  assert.match(m2.opts.htmlBody, /［12\/2 にフォームで変更: 大人 2→3］/);
  const today = e.svc.ss.getSheetByName('今日の一覧').data;
  assert.ok(today.some((r) => r[1] === '若草' && r[3] === '大人3 朝食あり ［12/2 にフォームで変更: 大人 2→3］'), JSON.stringify(today.slice(0, 6)));
  const paper = e.paperOf(m2);
  assert.match(paper, /<div class="notebox"><b>前の朝の紙から変わった予約<\/b><br>若草　試験 太郎様　12\/2 にフォームで変更: 大人 2→3<br>/);
  assert.doesNotMatch(paper, /24000|36000|090-0000/);
  // 同じ日に送り直しても、印は消えない
  e.at('2026-12-03 09:30');
  const m3 = e.morningMail();
  assert.match(m3.body, /16:00 若草 試験 太郎様 大人3 朝食あり［12\/2 にフォームで変更: 大人 2→3］/);
  assert.match(e.paperOf(m3), /前の朝の紙から変わった予約/);
  // 12/4 の朝: チェックアウトの行。12/3 の1通目のあとに変更はないので、印は付かない
  e.at('2026-12-04 06:00');
  const m4 = e.morningMail();
  assert.match(m4.body, /\n■ チェックアウト 1組（掃除）\n {2}若草 試験 太郎様\n/);
  assert.doesNotMatch(m4.body, /変更:/);
  assert.doesNotMatch(e.paperOf(m4), /notebox"|前の朝の紙から変わった予約/);
  // 覚えている起点: 12/4 の印は、12/3 の1通目（6:00）を作った時刻から（送り直しの 9:30 からではない）
  const mb = JSON.parse(e.svc.script.MARK_BASE);
  assert.equal(mb.day, '2026-12-04');
  assert.match(mb.from, /^2026-12-03 06:00:\d\d$/);
  assert.match(mb.made, /^2026-12-04 06:00:\d\d$/);
});

test('通し: 前の日の送り直しのあとではなく、前の日の1通目のあとの変更に印を付ける（1通目の紙と比べて変わった所が抜けない）', () => {
  const e = setup('2026-12-01 10:00');
  const { T } = e;
  e.submit({ [T.kind]: '新規', [T.name]: '試験 花子', [T.phone]: '090-0000-0001', [T.checkin]: '2026-12-04', [T.nights]: '1', [T.room]: '暁',
    [T.adults]: '2', [T.children]: '0', [T.breakfast]: '朝食あり', [T.time]: '15:00', [T.yado]: 'はい' });
  e.at('2026-12-02 06:00');
  e.morningMail();
  e.at('2026-12-03 06:00');
  const first = e.morningMail();
  assert.match(first.body, /\n明日 12\/4\(金\) のチェックイン 1組\n {2}15:00 暁 試験 花子様 大人2 朝食あり\n/);
  // 1通目のあとに変更が入り、そのあとに送り直す
  e.at('2026-12-03 08:00');
  e.submit({ [T.kind]: '変更', [T.checkin]: '2026-12-04', [T.room]: '暁', [T.time]: '18:00', [T.yado]: 'はい' });
  e.at('2026-12-03 10:00');
  assert.match(e.morningMail().body, /18:00 暁 試験 花子様 大人2 朝食あり［12\/3 にフォームで変更: チェックインの時刻 15:00→18:00］/);
  // 次の朝: 1通目の紙（15:00）しか見ていない人のために、印を付ける
  e.at('2026-12-04 06:00');
  assert.match(e.morningMail().body, /\n■ チェックイン 1組\n {2}18:00 暁 試験 花子様 大人2 朝食あり［12\/3 にフォームで変更: チェックインの時刻 15:00→18:00］\n/);
});

test('通し: 朝のメールを送れなかった日があっても、次の朝は、最後に送れた一覧のあとの変更に印を付ける（起点は送れたあとにだけ書く）', () => {
  const e = setup('2026-12-01 10:00');
  const { T } = e;
  e.submit({ [T.kind]: '新規', [T.name]: '試験 次郎', [T.phone]: '090-0000-0002', [T.checkin]: '2026-12-05', [T.nights]: '1', [T.room]: '雫',
    [T.adults]: '2', [T.children]: '0', [T.breakfast]: '朝食あり', [T.time]: '15:00', [T.yado]: 'はい' });
  e.at('2026-12-02 06:00');
  e.morningMail();
  const base1 = e.svc.script.MARK_BASE;
  // 12/2 の午後に人数の変更
  e.at('2026-12-02 15:00');
  e.submit({ [T.kind]: '変更', [T.checkin]: '2026-12-05', [T.room]: '雫', [T.adults]: '4', [T.yado]: 'はい' });
  // 12/3 の朝は送れなかった（起点は 12/2 の朝のまま）
  e.at('2026-12-03 06:00');
  const real = e.ctx.GmailApp.sendEmail;
  e.ctx.GmailApp.sendEmail = () => { throw new Error('送れませんでした'); };
  try { assert.throws(() => e.ctx.morningReport(), /送れませんでした/); } finally { e.ctx.GmailApp.sendEmail = real; }
  assert.equal(e.svc.script.MARK_BASE, base1, '送れなかった朝は起点を書き換えない');
  // 12/4 の朝: 最後に送れた 12/2 の一覧のあとの変更に、印が付く
  e.at('2026-12-04 06:00');
  const m = e.morningMail();
  assert.match(m.body, /\n明日 12\/5\(土\) のチェックイン 1組\n {2}15:00 雫 試験 次郎様 大人4 朝食あり［12\/2 にフォームで変更: 大人 2→4］\n/);
  const mb = JSON.parse(e.svc.script.MARK_BASE);
  assert.equal(mb.day, '2026-12-04');
  assert.match(mb.from, /^2026-12-02 06:00:\d\d$/);
  // 12/5 の朝: 12/4 の一覧のあとに変更はないので、印は付かない
  e.at('2026-12-05 06:00');
  assert.doesNotMatch(e.morningMail().body, /変更:/);
});

test('通し: 人が台帳を手で直した分は履歴に残らないので、印は付かない', () => {
  const e = setup('2026-12-01 10:00');
  const { T } = e;
  e.submit({ [T.kind]: '新規', [T.name]: '試験 次郎', [T.phone]: '090-0000-0002', [T.checkin]: '2026-12-03', [T.nights]: '1', [T.room]: '雫',
    [T.adults]: '2', [T.children]: '0', [T.breakfast]: '朝食あり', [T.time]: '15:00', [T.yado]: 'はい' });
  e.at('2026-12-02 06:00');
  e.morningMail();
  const sh = e.svc.ss.getSheetByName('台帳');
  const col = sh.data[0].indexOf('大人');
  const idx = sh.data.findIndex((r, i) => i > 0 && r[sh.data[0].indexOf('氏名')] === '試験 次郎');
  sh.data[idx][col] = 4;
  e.at('2026-12-03 06:00');
  const m = e.morningMail();
  assert.match(m.body, /15:00 雫 試験 次郎様 大人4 朝食あり\n/);
  assert.doesNotMatch(m.body, /変更:/);
});

test('通し: 夜に一度エラーが起きても、そのあと動いていれば、朝は「見るだけでよいこと」に出して件数に数えない。動いた回がなければ「すること」', () => {
  const e = setup('2026-12-01 10:00');
  e.at('2026-12-02 05:00');
  e.ctx.runEvery5Min();
  // 4:00 にエラー → 5:00 の回はうまく動いた
  e.svc.script.LAST_ERROR = '2026-12-02 04:00:10 予約カレンダーが見つかりません。メニューの初期設定をやり直してください';
  e.at('2026-12-02 06:00');
  const ok = e.morningMail();
  assert.doesNotMatch(ok.subject, /すること/);
  assert.match(ok.body, /\n\nすること\n- ありません\n\n見るだけでよいこと\n- 12\/2 4:00 にエラーが起きましたが、いまは動いています（予約カレンダーが見つかりません）\n/);
  assert.doesNotMatch(ok.body, /やり直してください|最後に起きたエラー/);
  assert.equal(e.svc.script.LAST_ERROR, undefined, '朝の一覧に出したら消す');
  // 次の朝: 5:58 にエラー。そのあとに動いた回がない
  e.svc.script.LAST_ERROR = '2026-12-03 05:58:10 予約カレンダーが見つかりません。メニューの初期設定をやり直してください';
  e.at('2026-12-03 06:00');
  const ng = e.morningMail();
  assert.match(ng.subject, /（すること1件）$/);
  assert.match(ng.body, /\n\nすること（1件。予約の担当の方）\n- 12\/3 5:58 にエラーが起きて、そのあとうまく動いた回がまだありません（予約カレンダーが見つかりません） → そのまま待ちます（5分おきにやり直しています）。半日たっても直らないときは、スプレッドシートのメニュー「困ったとき → 初期設定をやり直す」を押してください\n/);
  assert.equal((ng.body.match(/やり直す/g) || []).length, 1);
});

test('通し: カレンダーが見つからないまま1時間たったときの【止まっています】のメールは、「やり直してください」を理由に入れない', () => {
  const e = setup('2026-12-01 10:00');
  const { T } = e;
  e.ctx.YSheets.setSetting('予約カレンダーID', 'cal-none');
  // 予約が1件入る（台帳には入るが、カレンダーに書けない）
  e.at('2026-12-02 08:58');
  try {
    e.submit({ [T.kind]: '新規', [T.name]: '試験 三郎', [T.phone]: '090-0000-0005', [T.checkin]: '2026-12-10', [T.nights]: '1', [T.room]: '桐',
      [T.adults]: '2', [T.children]: '0', [T.breakfast]: '朝食あり', [T.time]: '15:00', [T.yado]: 'はい' });
  } catch (err) { /* カレンダーが見つからないので落ちる。台帳には入っている */ }
  assert.equal(e.ctx.YSheets.readLedger().rows.filter((r) => r.guest === '試験 三郎').length, 1);
  for (let m = 0; m <= 65; m += 5) {
    const d = new Date(jst('2026-12-02 09:00') + m * 60000 + 9 * 3600000).toISOString();
    e.at(d.slice(0, 10) + ' ' + d.slice(11, 16));
    try { e.ctx.runEvery5Min(); } catch (err) { /* 回そのものの失敗も見張りに数える */ }
  }
  const w = e.svc.gmail.sent.filter((x) => /^【止まっています】カレンダーに書けていません/.test(x.subject));
  assert.equal(w.length, 1);
  assert.match(w[0].body, /\n理由: 予約カレンダーが見つかりません\n/);
  assert.equal((w[0].body.match(/やり直/g) || []).length, 1);
  assert.match(w[0].body, /いま、することはありません。/);
  // メニューを押した人に出るエラーの文（画面のウィンドウ）は、前のまま「やり直してください」まで出す
  assert.match(e.svc.script.LAST_ERROR, /予約カレンダーが見つかりません。メニューの初期設定をやり直してください$/);
});

test('通し: 重なりのメールは、台帳に入った日時と予約元を書く（フォームで同じ部屋・同じ日に2件）', () => {
  const e = setup('2026-12-01 10:00');
  const { T } = e;
  e.submit({ [T.kind]: '新規', [T.name]: '試験 一郎', [T.phone]: '090-0000-0003', [T.checkin]: '2026-12-20', [T.nights]: '1', [T.room]: '蘭',
    [T.adults]: '2', [T.children]: '0', [T.breakfast]: '朝食あり', [T.time]: '15:00', [T.yado]: 'はい' });
  e.at('2026-12-01 11:30');
  e.submit({ [T.kind]: '新規', [T.via]: 'FAX', [T.name]: '試験 二子', [T.phone]: '090-0000-0004', [T.checkin]: '2026-12-20', [T.nights]: '1', [T.room]: '蘭',
    [T.adults]: '2', [T.children]: '0', [T.breakfast]: '朝食あり', [T.time]: '16:00', [T.yado]: 'あとで' });
  const ov = e.svc.gmail.sent.filter((m) => /^【重なり】/.test(m.subject));
  assert.equal(ov.length, 1);
  assert.match(ov[0].body, /\n・蘭 12\/20\(日\)（重なる夜まであと19日）\n　試験 一郎様（電話） 12\/1 10:00 に台帳に入った予約\n　試験 二子様（FAX） 12\/1 11:30 に台帳に入った予約。台帳の「宿研を止めた」に✓がありません\n/);
  assert.doesNotMatch(ov[0].body, /090-0000/);
});
