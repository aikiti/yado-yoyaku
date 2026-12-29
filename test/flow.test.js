/**
 * 通しのテスト。偽物の Gmail・シート・カレンダー・Gemini をつなぎ、
 * ダミーメール24通が「届いた順・届いた時刻」に5分おきの読み込みで処理されるところを再現する。
 *
 *   node --test test/                     … 理想の AI の答えで試す
 *   READS=recorded node --test test/      … 本物の Gemini の答え（dummy/recorded/）で試す
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { loadGas, plain } = require('./load_gas.js');
const { readDummyMails } = require('../tools/bundle.js');
const { makeServices, installClock } = require('./fakes.js');
const ideal = require('./ideal_reads.js');

function jst(s) {
  const [d, t] = s.split(' ');
  const [y, m, dd] = d.split('-').map(Number);
  const [hh, mi] = (t || '00:00').split(':').map(Number);
  return Date.UTC(y, m - 1, dd, hh - 9, mi);
}

function loadReads() {
  if (process.env.READS !== 'recorded') return ideal.reads;
  const dir = path.join(__dirname, '..', 'dummy', 'recorded');
  if (!fs.existsSync(dir) || !fs.readdirSync(dir).some((f) => f.endsWith('.json'))) {
    throw new Error('dummy/recorded/ に本物の答えがありません。先に node test/live_gemini.js --record を回してください');
  }
  const out = {};
  fs.readdirSync(dir).filter((f) => f.endsWith('.json')).forEach((f) => {
    const rec = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    out[rec.file] = rec.runs[0].data;
  });
  return out;
}

const MAILS = readDummyMails().map((m) => Object.assign({}, m, { id: m.file, date: jst(m.date) }));
const READS = loadReads();
let now = jst('2026-11-01 08:00');
const readsBySubject = {};
MAILS.forEach((m) => { if (READS[m.file]) readsBySubject[m.subject] = READS[m.file]; });
const svc = makeServices({ clock: () => now, mails: MAILS, readsBySubject });
const ctx = loadGas(svc.globals);
installClock(ctx, () => now);

const sheet = (name) => svc.ss.getSheetByName(name);
const ledger = () => sheet('台帳').table();
const reviews = () => sheet('要確認').table();
const logOf = (id) => sheet('処理ログ').table().find((r) => r['メールID'] === id);
const live = () => svc.calendar.live();
const akiId = () => ctx.YSheets.readSettings().akiCalendarId;
const akiLive = () => svc.calendar.liveOf(akiId());
const ymdOf = (d) => ctx.Utilities.formatDate(d, 'Asia/Tokyo', 'yyyy-MM-dd');
const hmOf = (d) => ctx.Utilities.formatDate(d, 'Asia/Tokyo', 'HH:mm');
const akiOn = (ymd) => akiLive().filter((e) => e.tags.akiDate === ymd);
const byKey = (k) => ledger().find((r) => r['予約キー'] === k);

function setCell(name, rowPred, header, value) {
  const sh = sheet(name);
  const head = sh.data[0];
  const col = head.indexOf(header);
  const idx = sh.data.findIndex((row, i) => i > 0 && row && rowPred(Object.fromEntries(head.map((h, j) => [h, row[j]]))));
  if (idx < 0 || col < 0) throw new Error('セルが見つからない: ' + header);
  sh.data[idx][col] = value;
}

test('準備: シートをそろえる', () => {
  ctx.YSheets.ensureAll('owner@example.com');
  ctx.YSheets.setSetting('予約カレンダーID', 'cal-1');
  ctx.YSheets.setSetting('試作モード', 'いいえ');
  ctx.YGemini.setApiKey('test-key');
  assert.ok(sheet('台帳') && sheet('要確認') && sheet('処理ログ') && sheet('部屋'));
  assert.equal(ctx.YSheets.readRooms().length, 9);
  assert.deepEqual(ctx.YSheets.readRooms().map((r) => r.name), ['暁', '朝霧', '若草', '雫', 'しおⅠ', 'しおⅡ', '蘭', '桐', 'ひなた']);
  assert.ok(sheet('空きの予定') && sheet('空きの予定').hidden);
  assert.equal(ctx.YSheets.readSettings().notify[0], 'owner@example.com');
});

test('準備のあと: 初めの部屋シート（Booking.com の5つ入り）では「注意（部屋の別名）」が出ない。しおⅠ・Ⅱの両方の「1ベッドルーム ハウス」は組なので知らせない（12/9）', () => {
  // 準備（setupAll）が部屋シートを点検するときと同じ見方
  const rooms = ctx.YSheets.readRooms();
  const index = ctx.YRooms.buildIndex(rooms);
  assert.deepEqual(plain(ctx.YRooms.aliasConflicts(index).concat(ctx.YRooms.innConflicts(ctx.YSheets.readSettings().innName, index))), []);
  assert.match(rooms.find((r) => r.id === 'R5').aliases, /1ベッドルーム ハウス/);
  assert.match(rooms.find((r) => r.id === 'R6').aliases, /1ベッドルーム ハウス/);
  assert.match(rooms.find((r) => r.id === 'R4').aliases, /、ヴィラ$/);
});

test('ダミー23通（11/2〜11/17）を、届いた時刻ごとに読み込む', () => {
  const times = MAILS.filter((m) => m.date < jst('2027-01-01')).map((m) => m.date + 60000).sort((a, b) => a - b);
  times.forEach((t) => { now = t; ctx.runEvery5Min(); });
  // 施設名だけでは部屋を決めない（11/28）。「施設名：見本の宿 離れ・蘭」「部屋タイプ：一棟貸し（6名様まで）」は【要確認】に回り、台帳にはまだない
  assert.equal(byKey('KM-10021#R7'), undefined);
  const ten = reviews().find((r) => r['元'] === '10_official_ja_new.txt');
  assert.match(ten['理由'], /宛名の「見本の宿 離れ・蘭」だけでは部屋を決めない/);
  assert.equal(ten['部屋'], '蘭?', '部屋は番号（R7?）ではなく名前で書く（12/3）');
  assert.equal(ten['アプリ反映状況'], '🟡 確認待ち');
  // 宿の方の役が部屋の名前を入れて✓を付けると、次の回で台帳に入る
  setCell('要確認', (r) => r['元'] === '10_official_ja_new.txt', '部屋', '蘭');
  setCell('要確認', (r) => r['元'] === '10_official_ja_new.txt', 'これで登録', true);
  now = jst('2026-11-18 13:00');
  ctx.runEvery5Min();

  const L = ledger();
  assert.equal(L.length, 13, L.map((r) => r['予約キー']).join(','));
  assert.equal(byKey('TN-240581#R1')['チェックイン日'], '2026-12-12');
  assert.equal(byKey('TN-240581#R1')['状態'], '確定');
  assert.equal(byKey('SM-55021#R2')['状態'], '取消');
  assert.equal(byKey('SM-55102#R3')['大人'], 2);
  assert.equal(byKey('SM-55102#R4')['部屋'], '雫');
  assert.equal(byKey('SW-88412#R3')['大人'], 3);
  assert.equal(byKey('KM-10021#R7')['部屋'], '蘭');
  assert.equal(byKey('YK-7781#R6')['部屋'], 'しおⅡ', 'しおⅡをしおⅠと取り違えない');
  assert.equal(byKey('SW-88507#R5')['部屋'], 'しおⅠ');
  assert.equal(byKey('KM-10077#R5')['チェックアウト日'], '2027-01-02');
  assert.equal(byKey('SM-55311#R1')['状態'], '確定');
  assert.match(byKey('TN-241050#R4')['確かめること'], /定員\?/);
  const sato = L.find((r) => r['氏名'] === '佐藤 健太');
  assert.match(sato['予約キー'], /^MAIL-.*#R2$/);
  assert.equal(sato['チェックイン時刻'], '16:00');
});

test('引っかけと問い合わせは【要確認】に回り、理由が残る', () => {
  const R = reviews().filter((r) => /^(open|fail):/.test(r['アプリの控え']));
  const reasonOf = (src) => (R.find((r) => r['元'] === src) || {})['理由'] || '';
  assert.equal(R.length, 6, R.map((r) => r['元']).join(','));
  // 宿の方の役が✓を付けた公式サイトの予約は、台帳に反映した印になる（✓の列ではなく、アプリが書く文）
  const ten = reviews().find((r) => r['元'] === '10_official_ja_new.txt');
  assert.equal(ten['アプリ反映状況'], '🟢 台帳に反映しました（11/18 13:00）');
  assert.equal(ten['アプリの控え'], 'done:🟢 台帳に反映しました（11/18 13:00）');
  assert.equal(ten['これで登録'], true);
  assert.ok(R.every((r) => r['アプリ反映状況'] === '🟡 確認待ち'));
  assert.match(reasonOf('13_tabineko_new.txt'), /別名にない/);
  assert.match(reasonOf('14_soramame_new.txt'), /泊数と日付が合わない/);
  assert.match(reasonOf('15_staywagon_new.txt'), /日と月の順番があいまい/);
  assert.match(reasonOf('16_tabineko_change.txt'), /変更の元の予約が台帳にない（待っても届かなかった）/);
  assert.match(reasonOf('21_guest_mail_ja.txt'), /問い合わせ/);
  assert.match(reasonOf('22_guest_mail_en.txt'), /問い合わせ/);
  assert.equal(logOf('18_staywagon_new.txt')['結果'], '読み飛ばし');
  assert.equal(logOf('23_tabineko_review.txt')['結果'], '対象外');
});

// 11/21 の見本に合わせて、連泊は「1本の帯」から「チェックインの日だけの予定＋題名の★泊数」に変えた（要件4）。
// 件数（確定12件＋灰色の仮6件）はそのまま。帯の日数の代わりに、チェックインの日・時刻・★の数を確かめる。
test('カレンダー: 確定12件＋灰色の仮6件。予定はチェックインの日だけ（時刻つき）・連泊は★の数・部屋ごとに色', () => {
  const evs = live();
  assert.equal(evs.length, 18, evs.map((e) => e.title).join('\n'));
  const yamada = evs.find((e) => e.tags.yoyakuKey === 'TN-240581#R1');
  assert.equal(yamada.title, '暁 山田 花子 2名');
  assert.equal(yamada.color, '9');
  assert.equal(yamada.allDay, false);
  assert.equal(ymdOf(yamada.start), '2026-12-12');
  assert.equal(hmOf(yamada.start), '15:00');
  assert.equal(yamada.end.getTime() - yamada.start.getTime(), 60 * 60000);
  const yama = evs.find((e) => e.tags.yoyakuKey === 'KM-10077#R5');
  assert.equal(yama.title, 'しおⅠ 山口 翔太 3名★3');
  assert.equal(ymdOf(yama.start), '2026-12-30');
  assert.equal(ymdOf(yama.end), '2026-12-30', '3泊でもチェックインの日だけ');
  assert.ok(evs.every((e) => !e.allDay));
  assert.equal(svc.calendar.events.filter((e) => e.tags.yoyakuKey === 'SM-55021#R2' && !e.deleted).length, 0);
  const gray = evs.filter((e) => e.color === '8');
  assert.equal(gray.length, 6);
  assert.ok(gray.some((e) => /^【問い合わせ】/.test(e.title)));
  assert.ok(gray.some((e) => /^【要確認】部屋\?/.test(e.title)));
});

test('空きのカレンダー: 毎日1件の終日の予定（空き◯室・満室・全室空き）。予約とは別のカレンダー', () => {
  assert.equal(svc.calendar.created.length, 1, '空きのカレンダーを1つ作った');
  assert.match(svc.calendar.created[0].name, /^空き（見本の宿）$/);
  const today = '2026-11-18';
  const days = ctx.YSheets.readSettings().akiDays;
  assert.equal(days, 180);
  for (let i = 0; i < days; i++) assert.equal(akiOn(ctx.YDates.addDays(today, i)).length, 1, ctx.YDates.addDays(today, i));
  assert.ok(akiLive().every((e) => e.allDay));
  // 12/12 の夜: 暁に2件（重なり）。ほかの8部屋は空き
  assert.equal(akiOn('2026-12-12')[0].title, '空き8室（朝霧・若草・雫・しおⅠ・しおⅡ・蘭・桐・ひなた）');
  assert.equal(akiOn('2026-11-25')[0].title, '全室空き');
  // 【要確認】で部屋が決まっていない予約がある夜は「確認中」と添える（12/18 は蘭が埋まっている）
  assert.match(akiOn('2026-12-18')[0].title, /^空き8室（暁・朝霧・若草・雫・しおⅠ・しおⅡ・桐・ひなた）/);
  assert.equal(svc.calendar.live().filter((e) => e.tags.akiDate).length, 0, '予約のカレンダーには空きの予定を入れない');
});

test('知らせ: 【要確認】と重なりのメールが届く（重なりは1回だけ）', () => {
  const subjects = svc.gmail.sent.map((m) => m.subject);
  assert.ok(subjects.some((s) => /^【要確認】/.test(s)));
  const ov = svc.gmail.sent.filter((m) => /^【重なり】/.test(m.subject));
  assert.equal(ov.length, 1);
  // 12/15: 予約元・台帳に入った日時・だれが何をするか・仕組みは外へ連絡しないこと・重なる夜までの日数を書く
  assert.match(ov[0].body, /^同じ部屋・同じ日に、予約が2件入っています。\n直すのは、予約の担当の方（ふだん予約サイトや宿研を見ている方）です。ほかの方は、担当の方にこのメールのことを伝えるだけで大丈夫です。\n\n・暁 12\/12\(土\)（重なる夜まであと\d+日）\n　山田 花子様（たびねこ予約） \d+\/\d+ \d+:\d\d に台帳に入った予約\n　松本 蓮様（そらまめトラベル） \d+\/\d+ \d+:\d\d に台帳に入った予約\n/);
  assert.match(ov[0].body, /\n\n2件とも台帳とカレンダーに入れたまま、稼働表で赤くしています。どちらを残すかは、仕組みでは決めません。重なる夜までに、次の順で台帳を直してください。\n\n1\. /);
  assert.match(ov[0].body, /台帳の行は消さずに、「部屋」か「状態」を書き換えます。/);
  assert.match(ov[0].body, /仕組みは、お客様・予約サイト・宿研には何も連絡しません。お客様への連絡と、予約サイト・宿研での手続きは、この仕組みを入れる前と同じやり方でお願いします。\n部屋を替えたときは、替えた先の部屋のその夜を、宿研で止めてください（電話などの予約を受けたときと同じです）。/);
  assert.doesNotMatch(ov[0].body, /どちらかを取り消すか、部屋を替えてください/);
});

test('2回動かしても何も増えない', () => {
  const before = JSON.stringify(ledger()) + JSON.stringify(reviews()) + live().length + '/' + akiLive().length;
  const sentBefore = svc.gmail.sent.length;
  const evBefore = svc.calendar.events.length;
  now += 10 * 60000;
  ctx.runEvery5Min();
  assert.equal(JSON.stringify(ledger()) + JSON.stringify(reviews()) + live().length + '/' + akiLive().length, before);
  assert.equal(svc.calendar.events.length, evBefore, '予定を作り直してもいない');
  assert.equal(svc.gmail.sent.length, sentBefore);
});

test('【要確認】で別名を足すと、その場で元のメールを読み直して自動で入る', () => {
  // どの部屋にもありそうな名前は、別名にしない
  setCell('要確認', (r) => r['元'] === '13_tabineko_new.txt', '部屋', '朝霧');
  setCell('要確認', (r) => r['元'] === '13_tabineko_new.txt', '書かれた部屋名', '一棟貸し');
  setCell('要確認', (r) => r['元'] === '13_tabineko_new.txt', 'この名前を別名に足す', true);
  now += 5 * 60000;
  ctx.runEvery5Min();
  assert.doesNotMatch(ctx.YSheets.readRooms().find((r) => r.id === 'R2').aliases, /一棟貸し/);
  assert.match(reviews().find((r) => r['元'] === '13_tabineko_new.txt')['アプリ反映状況'], /^🔴 まだ反映していません。「一棟貸し」はどの部屋にもありそう.*「これで登録」に✓を付けてください$/);
  // いくつもの部屋に当たる名前も足さない（12/3）。部屋シートの別名は変わらず、赤の丸で理由を言う
  // 「ヴィラ」は 12/9 から初めの値で雫の別名（Booking.com の5つ）なので「もう雫の別名です」
  const aliasesBefore = JSON.stringify(ctx.YSheets.readRooms().map((r) => r.aliases));
  [['ヴィラ', '雫', /「ヴィラ」はもう雫の別名です/], ['しお', 'しおⅠ', /「しお」は、しおⅠ・しおⅡ のどちらにも当たる名前/], ['見本の宿', '蘭', /「見本の宿」はどの部屋にもありそう/]].forEach(([text, room, why]) => {
    setCell('要確認', (r) => r['元'] === '13_tabineko_new.txt', '部屋', room);
    setCell('要確認', (r) => r['元'] === '13_tabineko_new.txt', '書かれた部屋名', text);
    setCell('要確認', (r) => r['元'] === '13_tabineko_new.txt', 'この名前を別名に足す', true);
    now += 5 * 60000;
    ctx.runEvery5Min();
    const got = reviews().find((r) => r['元'] === '13_tabineko_new.txt');
    assert.match(got['アプリ反映状況'], /^🔴 まだ反映していません。/);
    assert.match(got['アプリ反映状況'], why);
    assert.match(got['アプリ反映状況'], /部屋を確かめて「これで登録」に✓を付けてください$/);
    assert.equal(got['この名前を別名に足す'], false, '✓は外れる');
    assert.equal(JSON.stringify(ctx.YSheets.readRooms().map((r) => r.aliases)), aliasesBefore, text);
  });
  setCell('要確認', (r) => r['元'] === '13_tabineko_new.txt', '部屋', '朝霧');
  setCell('要確認', (r) => r['元'] === '13_tabineko_new.txt', '書かれた部屋名', '月の間');
  setCell('要確認', (r) => r['元'] === '13_tabineko_new.txt', 'この名前を別名に足す', true);
  now += 5 * 60000;
  ctx.runEvery5Min();
  assert.match(ctx.YSheets.readRooms().find((r) => r.id === 'R2').aliases, /月の間/);
  assert.equal(byKey('TN-240990#R2')['氏名'], '加藤 隆');
  const rv = reviews().find((r) => r['元'] === '13_tabineko_new.txt');
  assert.match(rv['アプリ反映状況'], /^🟢 台帳に反映しました（\d+\/\d+ \d+:\d\d）\n「月の間」を、朝霧の別名に足しました。メールを読み直しました$/);
  assert.match(rv['アプリの控え'], /^done:/);
  assert.equal(live().filter((e) => /加藤 隆/.test(e.title)).length, 1);
});

test('【要確認】で✓を付けると台帳に入る（直接の予約は宿研を止めたかを毎朝聞く）', () => {
  setCell('要確認', (r) => r['元'] === '22_guest_mail_en.txt', 'これで登録', true);
  now += 5 * 60000;
  ctx.runEvery5Min();
  const row = ledger().find((r) => r['氏名'] === 'Emma Clarke');
  assert.equal(row['経路'], 'メール直接');
  assert.equal(row['部屋番号'], 'R8');
  assert.equal(row['宿研を止めた'], false);
  assert.equal(row['泊数'], 6);
  assert.match(live().find((e) => /Emma Clarke/.test(e.title)).title, /^【宿研まだ】桐 Emma Clarke 2名★6$/);
});

test('電話・FAX のフォーム: 新規と取消', () => {
  function response(id, items) {
    return {
      getId: () => id,
      getRespondentEmail: () => '',
      getTimestamp: () => new Date(now),
      getItemResponses: () => Object.keys(items).map((t) => ({ getItem: () => ({ getTitle: () => t }), getResponse: () => items[t] }))
    };
  }
  const T = ctx.YForm.T;
  const base = {};
  base[T.kind] = '新規'; base[T.name] = '田中 一郎'; base[T.phone] = '090-0000-0000'; base[T.checkin] = '2026-12-05';
  base[T.nights] = '2'; base[T.room] = 'しおⅡ（R6）'; base[T.adults] = '2'; base[T.children] = '0'; base[T.breakfast] = '朝食あり'; base[T.time] = '16:00';
  base[T.yado] = 'あとで';
  ctx.onPhoneFormSubmit({ response: response('r1', base) });
  const tel = ledger().find((r) => r['氏名'] === '田中 一郎');
  assert.equal(tel['経路'], '電話');
  assert.equal(tel['チェックアウト日'], '2026-12-07');
  assert.equal(tel['宿研を止めた'], false);
  assert.equal(live().filter((e) => /田中 一郎/.test(e.title)).length, 1);
  assert.equal(live().find((e) => /田中 一郎/.test(e.title)).title, '【宿研まだ】しおⅡ 田中 一郎 2名★2');
  ctx.onPhoneFormSubmit({ response: response('r1', base) });
  assert.equal(ledger().filter((r) => r['氏名'] === '田中 一郎').length, 1);
  const cancel = {};
  cancel[T.kind] = '取消'; cancel[T.checkin] = '2026-12-05'; cancel[T.room] = 'すぎ棟（R6）';
  ctx.onPhoneFormSubmit({ response: response('r2', cancel) });
  const gone = ledger().find((r) => r['氏名'] === '田中 一郎');
  assert.equal(gone['状態'], '取消');
  assert.equal(gone['宿研を戻した'], '', 'まだ止めていなかったので、戻す物はない');
  assert.equal(live().filter((e) => /田中 一郎/.test(e.title)).length, 0);
});

test('電話・FAX のフォーム: 最後の問い「宿研を止めましたか？」。取り消しになったら「戻すのがまだ」を知らせ、✓で消える', () => {
  function response(id, items) {
    return {
      getId: () => id,
      getRespondentEmail: () => '',
      getTimestamp: () => new Date(now),
      getItemResponses: () => Object.keys(items).map((t) => ({ getItem: () => ({ getTitle: () => t }), getResponse: () => items[t] }))
    };
  }
  const T = ctx.YForm.T;
  assert.equal(T.yado, '宿研を止めましたか？（取消のときは、戻しましたか？）');
  const base = {};
  base[T.kind] = '新規'; base[T.name] = '中川 優'; base[T.checkin] = '2026-12-15'; base[T.nights] = '1'; base[T.room] = 'ひなた';
  base[T.adults] = '5'; base[T.children] = '0'; base[T.breakfast] = '朝食あり'; base[T.time] = '17:00'; base[T.yado] = 'はい';
  now += 60000;  // 電話の予約番号は送った時刻（秒）から作るので、前のテストの送信と時刻をずらす
  ctx.onPhoneFormSubmit({ response: response('y1', base) });
  const row = () => ledger().find((r) => r['氏名'] === '中川 優');
  assert.equal(row()['宿研を止めた'], true);
  assert.equal(live().find((e) => /中川 優/.test(e.title)).title, 'ひなた 中川 優 5名');
  const cancel = {};
  cancel[T.kind] = '取消'; cancel[T.checkin] = '2026-12-15'; cancel[T.room] = 'ひなた'; cancel[T.yado] = 'あとで';
  ctx.onPhoneFormSubmit({ response: response('y2', cancel) });
  assert.equal(row()['状態'], '取消');
  assert.equal(row()['宿研を戻した'], false);
  assert.equal(ctx.YLedger.yadoState(ctx.YSheets.readLedger().byKey[row()['予約キー']]), '戻すのがまだ');
  const rep = ctx.YReports.morning({ today: '2026-12-01', rows: ctx.YSheets.readLedger().rows, rooms: ctx.YSheets.readRooms(), openReviews: [],
    yado: ctx.YLedger.yadoPending(ctx.YSheets.readLedger().rows, '2026-12-01'), ignored: [], skipped: [], overlaps: [], aiStatus: 'OK', lastSuccess: '', consumables: [] });
  assert.match(rep.text, /取り消しで宿研の在庫を戻していない予約: 12\/15\(火\) ひなた 中川 優様（電話）/);
  setCell('台帳', (r) => r['氏名'] === '中川 優', '宿研を戻した', true);
  now += 5 * 60000;
  ctx.runEvery5Min();
  assert.equal(ctx.YLedger.yadoPending(ctx.YSheets.readLedger().rows, '2026-12-01').reopen.length, 0);
  // 監査の指摘: 取消で「はい（戻した）」と答えたら、同じ回のあとの処理で「戻すのがまだ」に戻さない
  const b2 = Object.assign({}, base, { [T.name]: '大森 葵', [T.checkin]: '2026-12-16' });
  now += 60000;
  ctx.onPhoneFormSubmit({ response: response('y3', b2) });
  const c2 = { [T.kind]: '取消', [T.checkin]: '2026-12-16', [T.room]: 'ひなた', [T.yado]: 'はい' };
  now += 60000;
  ctx.onPhoneFormSubmit({ response: response('y4', c2) });
  const row2 = () => ledger().find((r) => r['氏名'] === '大森 葵');
  assert.equal(row2()['宿研を止めた'], true);
  assert.equal(row2()['宿研を戻した'], true);
  now += 5 * 60000;
  ctx.runEvery5Min();
  assert.equal(row2()['宿研を戻した'], true, '5分おきの回のあとも✓のまま');
  assert.equal(ctx.YLedger.yadoState(ctx.YSheets.readLedger().byKey[row2()['予約キー']]), '戻した');
});

test('電話・FAX のフォーム: 「あとで」なら知らせ先にすぐメールを1通。「はい」なら送らない。2回送らない。送れなければ次の回で送る', () => {
  function response(id, items, at) {
    return {
      getId: () => id,
      getRespondentEmail: () => '',
      getTimestamp: () => new Date(at || now),
      getItemResponses: () => Object.keys(items).map((t) => ({ getItem: () => ({ getTitle: () => t }), getResponse: () => items[t] }))
    };
  }
  const T = ctx.YForm.T;
  const start = svc.gmail.sent.length;
  const yadoMails = () => svc.gmail.sent.slice(start).filter((m) => /^【宿研を/.test(m.subject));
  const submit = (id, items) => { now += 60000; ctx.onPhoneFormSubmit({ response: response(id, items) }); };
  const nu = (o) => Object.assign({ [T.kind]: '新規', [T.phone]: '090-1111-2222', [T.nights]: '2', [T.adults]: '2', [T.children]: '0',
    [T.breakfast]: '朝食あり', [T.time]: '16:00', [T.yado]: 'あとで' }, o);
  // 新規「あとで」→ すぐ1通（宛先は設定の「知らせ先」。電話番号とお名前は入れない）
  submit('m1', nu({ [T.name]: '試験 花子', [T.checkin]: '2026-12-08', [T.room]: '暁' }));
  assert.equal(yadoMails().length, 1);
  const m1 = yadoMails()[0];
  assert.equal(m1.to, 'owner@example.com');
  assert.equal(m1.subject, '【宿研を止めてください】電話の予約 暁 12/8〜2泊 2名');
  assert.match(m1.body, /日付: 12\/8\(火\)〜12\/10\(木\)（2泊）/);
  assert.match(m1.body, /スプレッドシート: /);
  assert.doesNotMatch(m1.body, /090|試験 花子/);
  // 知らせのメールにも HTML の版を付ける（中身は文字の版と同じ。電話番号とお名前は入れない）
  assert.match(m1.opts.htmlBody, /スプレッドシート: <a href="https:\/\/docs\.google\.com\/spreadsheets\/d\/ss-1\/edit">/);
  assert.doesNotMatch(m1.opts.htmlBody, /090|試験 花子/);
  // 同じ回答がもう一度届いても・5分おきの回・夜の拾い直しでも、2通目は出ない
  ctx.onPhoneFormSubmit({ response: response('m1', nu({ [T.name]: '試験 花子', [T.checkin]: '2026-12-08', [T.room]: '暁' })) });
  now += 5 * 60000;
  ctx.runEvery5Min();
  ctx.nightly();
  assert.equal(yadoMails().length, 1);
  // 新規「はい」→ 送らない。その予約を取消「あとで」→「戻してください」を1通
  submit('m2', nu({ [T.name]: '試験 次郎', [T.checkin]: '2026-12-09', [T.nights]: '1', [T.room]: '朝霧', [T.yado]: 'はい' }));
  assert.equal(yadoMails().length, 1);
  submit('m3', { [T.kind]: '取消', [T.checkin]: '2026-12-09', [T.room]: '朝霧', [T.yado]: 'あとで' });
  assert.equal(yadoMails().length, 2);
  assert.equal(yadoMails()[1].subject, '【宿研を戻してください】電話の予約の取消 朝霧 12/9〜1泊 2名');
  // 止める前に取り消した予約は、戻す物がないので送らない。取消「はい」も送らない
  submit('m4', { [T.kind]: '取消', [T.checkin]: '2026-12-08', [T.room]: '暁', [T.yado]: 'あとで' });
  assert.equal(yadoMails().length, 2);
  // 日付の変わった変更「あとで」→「直してください」。人数だけの変更では送らない
  submit('m5', nu({ [T.name]: '試験 三郎', [T.checkin]: '2026-12-21', [T.room]: '若草' }));
  submit('m6', { [T.kind]: '変更', [T.checkin]: '2026-12-22', [T.nights]: '2', [T.room]: '若草', [T.origDate]: '2026-12-21', [T.yado]: 'あとで' });
  assert.deepEqual(yadoMails().slice(2).map((m) => m.subject), ['【宿研を止めてください】電話の予約 若草 12/21〜2泊 2名', '【宿研を直してください】電話の予約の変更 若草 12/22〜2泊 2名']);
  submit('m7', { [T.kind]: '変更', [T.checkin]: '2026-12-22', [T.room]: '若草', [T.adults]: '3', [T.yado]: 'あとで' });
  assert.equal(ledger().find((r) => r['氏名'] === '試験 三郎')['大人'], 3);
  assert.equal(yadoMails().length, 4);
  // 送れなかったら次の回で送る。送る前に✓が付いた予約には送らない
  const realSend = ctx.GmailApp.sendEmail;
  ctx.GmailApp.sendEmail = () => { throw new Error('一時的に送れません'); };
  submit('m8', nu({ [T.name]: '試験 四郎', [T.checkin]: '2026-12-24', [T.nights]: '1', [T.room]: '桐' }));
  submit('m9', nu({ [T.name]: '試験 五郎', [T.checkin]: '2026-12-25', [T.nights]: '1', [T.room]: '蘭' }));
  ctx.GmailApp.sendEmail = realSend;
  assert.equal(yadoMails().length, 4);
  assert.equal(ledger().find((r) => r['氏名'] === '試験 四郎')['宿研を止めた'], false, '送れなくても台帳には入る');
  setCell('台帳', (r) => r['氏名'] === '試験 五郎', '宿研を止めた', true);
  now += 5 * 60000;
  ctx.runEvery5Min();
  assert.deepEqual(yadoMails().slice(4).map((m) => m.subject), ['【宿研を止めてください】電話の予約 桐 12/24〜1泊 2名']);
  now += 5 * 60000;
  ctx.runEvery5Min();
  assert.equal(yadoMails().length, 5);
  assert.equal(svc.script.YADO_MAIL_QUEUE, undefined);
  // 1日より前に送られた回答（試作を空にしたあとの拾い直しなど）は送らない（毎朝の紙とカレンダーで知らせる）
  ctx.onPhoneFormSubmit({ response: response('m10', nu({ [T.name]: '試験 六郎', [T.checkin]: '2026-12-26', [T.nights]: '1', [T.room]: 'ひなた' }), now - 2 * 24 * 3600 * 1000) });
  assert.ok(ledger().find((r) => r['氏名'] === '試験 六郎'));
  assert.equal(yadoMails().length, 5);
  // あとの試しに響かないよう、試しの予約は取消「はい」で片づける
  [['2026-12-22', '若草'], ['2026-12-24', '桐'], ['2026-12-25', '蘭'], ['2026-12-26', 'ひなた']].forEach(([d, room], i) => {
    submit('mz' + i, { [T.kind]: '取消', [T.checkin]: d, [T.room]: room, [T.yado]: 'はい' });
  });
  assert.equal(yadoMails().length, 5);
});

test('フォームの「受けた方法」（11/27）: メール・FAX を選ぶと、経路・予約番号の頭・宿研の知らせの件名に出る。選ばなければ電話。変更では元の経路を変えない', () => {
  function response(id, items) {
    return {
      getId: () => id,
      getRespondentEmail: () => '',
      getTimestamp: () => new Date(now),
      getItemResponses: () => Object.keys(items).map((t) => ({ getItem: () => ({ getTitle: () => t }), getResponse: () => items[t] }))
    };
  }
  const T = ctx.YForm.T;
  assert.equal(T.via, '受けた方法');
  assert.deepEqual(plain(ctx.YForm.VIA_CHOICES), ['電話', 'FAX', 'メール']);
  const start = svc.gmail.sent.length;
  const yadoMails = () => svc.gmail.sent.slice(start).filter((m) => /^【宿研を/.test(m.subject));
  const submit = (id, items) => { now += 60000; ctx.onPhoneFormSubmit({ response: response(id, items) }); };
  const nu = (o) => Object.assign({ [T.kind]: '新規', [T.nights]: '1', [T.adults]: '2', [T.children]: '0',
    [T.breakfast]: '朝食あり', [T.time]: '16:00', [T.yado]: 'あとで' }, o);
  const row = (name) => ledger().find((r) => r['氏名'] === name);
  submit('v1', nu({ [T.via]: 'メール', [T.name]: '試験 メール', [T.checkin]: '2027-01-19', [T.room]: '暁' }));
  assert.equal(row('試験 メール')['経路'], 'メール');
  assert.match(String(row('試験 メール')['予約番号']), /^MAIL-/);
  assert.equal(row('試験 メール')['宿研を止めた'], false, 'メールの予約も、宿研を止めたかの印が付く');
  submit('v2', nu({ [T.via]: 'FAX', [T.name]: '試験 ファクス', [T.checkin]: '2027-01-20', [T.room]: '朝霧' }));
  assert.equal(row('試験 ファクス')['経路'], 'FAX');
  assert.match(String(row('試験 ファクス')['予約番号']), /^FAX-/);
  submit('v3', nu({ [T.name]: '試験 でんわ', [T.checkin]: '2027-01-21', [T.room]: '若草' }));
  assert.equal(row('試験 でんわ')['経路'], '電話', '選ばなければ電話');
  assert.match(String(row('試験 でんわ')['予約番号']), /^TEL-/);
  assert.deepEqual(yadoMails().map((m) => m.subject), [
    '【宿研を止めてください】メールの予約 暁 1/19〜1泊 2名',
    '【宿研を止めてください】FAXの予約 朝霧 1/20〜1泊 2名',
    '【宿研を止めてください】電話の予約 若草 1/21〜1泊 2名']);
  // 電話で受けた予約の変更をメールで受けても、経路は元の「電話」のまま
  submit('v4', { [T.kind]: '変更', [T.via]: 'メール', [T.checkin]: '2027-01-21', [T.room]: '若草', [T.adults]: '3', [T.yado]: 'はい' });
  assert.equal(row('試験 でんわ')['大人'], 3);
  assert.equal(row('試験 でんわ')['経路'], '電話');
  // あとの試しに響かないよう、取消「はい」で片づける
  [['2027-01-19', '暁'], ['2027-01-20', '朝霧'], ['2027-01-21', '若草']].forEach(([d, room], i) => {
    submit('vz' + i, { [T.kind]: '取消', [T.checkin]: d, [T.room]: room, [T.yado]: 'はい' });
  });
  assert.deepEqual(['試験 メール', '試験 ファクス', '試験 でんわ'].map((n) => row(n)['状態']), ['取消', '取消', '取消']);
  assert.equal(yadoMails().length, 3);
});

test('毎朝の一覧（12/12）: 重なりと、在庫を止めたかの確認が載り、PDF が付く', () => {
  now = jst('2026-12-12 06:00');
  const before = svc.gmail.sent.length;
  ctx.morningReport();
  const mail = svc.gmail.sent[before];
  assert.match(mail.subject, /^【今日の予約】12\/12\(土\) チェックイン2組.*（すること\d+件）$/);
  assert.match(mail.body, /\nすること（\d+件。予約の担当の方）\n/);
  assert.match(mail.body, /- 同じ部屋・同じ日に予約が2件: 暁 12\/12\(土\): 山田 花子様（たびねこ予約） と 松本 蓮様（そらまめトラベル） → /);
  // 前の朝の一覧が一度もない朝（入れた日の最初の朝）は、変更の印を付けない（比べる相手がないので）
  assert.doesNotMatch(mail.body, /に予約サイトから変更|にフォームで変更/);
  assert.match(mail.body, /宿研の在庫を止めていない予約: 3\/2\(火\) 桐 Emma Clarke様（メールで直接） → 宿研で止めたら、台帳の「宿研を止めた」に✓/);
  assert.match(mail.body, /AI の状態: ふつうに動いています/);
  assert.equal(mail.opts.attachments.length, 1);
  assert.ok(sheet('今日の一覧').getLastRow() > 5);
  // 印刷用は見やすい形（HTML から作った PDF）。仕組みの話と内部の記号は載せない
  const pdf = mail.opts.attachments[0];
  // 11/28 から: PDF の名前は英数字だけ（iPhone のメールのアプリで開けるように）。メールには HTML の版も付け、URL はリンクにする
  assert.match(pdf.name, /^yoyaku_\d{8}\.pdf$/);
  assert.match(mail.opts.htmlBody, /<a href="https:\/\/docs\.google\.com\/spreadsheets\/d\/ss-1\/edit">https:\/\/docs\.google\.com\/spreadsheets\/d\/ss-1\/edit<\/a>/);
  assert.match(mail.opts.htmlBody, /同じ部屋・同じ日に予約が2件: 暁/);
  assert.match(mail.opts.htmlBody, /<br>/);
  assert.match(pdf.html, /見本の宿　12\/12\(土\) の予定/);
  assert.match(pdf.html, /12\/12 6:00 作成/);
  assert.match(pdf.html, /山田 花子様/);
  assert.match(pdf.html, /宿研の在庫を止めていない予約/);
  assert.doesNotMatch(pdf.html, /要確認|AI の状態|R[1-9]\b|undefined|null|NaN/);
});

test('印刷用の PDF が作れないときは、「今日の一覧」シートをそのまま PDF にして付ける', () => {
  now = jst('2026-12-12 06:05');
  svc.setHtmlPdfFail(true);
  const before = svc.gmail.sent.length;
  ctx.morningReport();
  svc.setHtmlPdfFail(false);
  const mail = svc.gmail.sent[before];
  assert.equal(mail.opts.attachments.length, 1);
  assert.equal(mail.opts.attachments[0].html, undefined);
});

test('印刷用の HTML は名前を文字として出す', () => {
  const rows = [{ key: 'X', status: '確定', channel: '電話', stockClosed: false, guest: '<b>悪</b>', checkin: '2026-12-12', checkout: '2026-12-13', nights: 1, roomId: 'R1', roomName: '<i>暁</i>', adults: 2, children: 0, breakfast: 'なし', checkinTime: '15:00', requests: '<script>x</script>' }];
  const m = ctx.YReports.morning({ today: '2026-12-12', rows, rooms: [{ id: 'R1', name: '<i>暁</i>' }], openReviews: [], yado: ctx.YLedger.yadoPending(rows, '2026-12-12'), ignored: [], skipped: [], overlaps: [], aiStatus: 'OK', lastSuccess: '', consumables: [] });
  for (const layout of ctx.YPrint.LAYOUTS) {
    const h = ctx.YPrint.today(m, { innName: '<u>宿</u>', layout, madeAt: '6:00' });
    assert.doesNotMatch(h, /<b>悪|<script>x|<i>暁|<u>宿/, layout);
    assert.match(h, /&lt;b&gt;悪/, layout);
  }
});

test('夜の点検: 消えた予定は作り直し、台帳にない予定は知らせる', () => {
  const ev = live().find((e) => e.tags.yoyakuKey === 'KM-10021#R7');
  ev.deleteEvent();
  svc.calendar.cal._add('人が手で入れた予定', new Date(2026, 11, 20), new Date(2026, 11, 21));
  now = jst('2026-12-12 02:00');
  ctx.nightly();
  assert.equal(live().filter((e) => e.tags.yoyakuKey === 'KM-10021#R7').length, 1);
  const notes = JSON.parse(svc.script.CAL_NOTES || '[]').join('\n');
  assert.match(notes, /消えていた予定を作り直しました/);
  // 12/15: 朝の一覧の「見るだけでよいこと」に出るので、わけを添えた（人に頼む文にはしない）
  assert.match(notes, /台帳にない予定がカレンダーにあります（人が直接入れた予定です。仕組みはさわりません。予約のときは、フォームから入れると台帳と空きの数に入ります）: 12\/20 人が手で入れた予定/);
  assert.doesNotMatch(notes, /ください/);
});

test('AI が止まっても予約メールは落とさない（知らせは1回・直れば自動で読む）', () => {
  now = jst('2026-12-12 09:00');
  svc.gmail.add({ id: 'x1', file: 'x1', from: 'たびねこ予約 <noreply@tabineko.example>', subject: '【たびねこ予約】新規予約のお知らせ（予約番号 TN-250001）', date: now - 60000, contentType: 'text/plain', body: '■予約番号：TN-250001\n■チェックイン：2027年3月1日（月）\n' });
  svc.fetch.setFail(402);
  try {
    ctx.runEvery5Min();
    assert.equal(logOf('x1')['結果'], 'やり直し');
    assert.match(svc.script.AI_STATUS, /止まっています/);
    now += 10 * 60000;
    ctx.runEvery5Min();
    assert.equal(svc.gmail.sent.filter((m) => /^【止まっています】/.test(m.subject)).length, 1);
    now += 300 * 60000;
    ctx.runEvery5Min();
    assert.equal(logOf('x1')['結果'], 'やり直し');
    assert.equal(reviews().filter((r) => r['元'] === 'x1').length, 0);
  } finally {
    svc.fetch.setFail(0);
  }
  now += 5 * 60000;
  ctx.runEvery5Min();
  assert.notEqual(logOf('x1')['結果'], 'やり直し');
  assert.equal(svc.script.AI_STATUS, 'OK');
});

test('1通だけ送り方の問題（400）になっても、ほかのメールは読む。同じ回に2通なら全体を止めて知らせる', () => {
  now = jst('2026-12-12 12:00');
  const bad = '【たびねこ予約】新規予約のお知らせ（予約番号 TN-260001）';
  svc.gmail.add({ id: 'x2', file: 'x2', from: 'たびねこ予約 <noreply@tabineko.example>', subject: bad, date: now - 120000, contentType: 'text/plain', body: '■予約番号：TN-260001\n' });
  svc.gmail.add({ id: 'x3', file: 'x3', from: 'たびねこ予約 <noreply@tabineko.example>', subject: MAILS[0].subject.replace('TN-240581', 'TN-260002'), date: now - 60000, contentType: 'text/plain', body: MAILS[0].body.replace('TN-240581', 'TN-260002') });
  svc.fetch.failSubject(bad, 400);
  const stopsBefore = svc.gmail.sent.filter((m) => /^【止まっています】/.test(m.subject)).length;
  ctx.runEvery5Min();
  assert.equal(logOf('x2')['結果'], 'やり直し');
  assert.notEqual(logOf('x3')['結果'], 'やり直し');
  assert.equal(svc.script.AI_STATUS, 'OK');
  now += 31 * 60000;
  ctx.runEvery5Min();
  assert.equal(logOf('x2')['結果'], '要確認');
  // 2通とも 400 → 全体の停止として知らせる（直し方は「作った人に連絡」）
  const bad2 = '【たびねこ予約】新規予約のお知らせ（予約番号 TN-260003）';
  const bad3 = '【たびねこ予約】新規予約のお知らせ（予約番号 TN-260004）';
  svc.gmail.add({ id: 'x4', file: 'x4', from: 'たびねこ予約 <noreply@tabineko.example>', subject: bad2, date: now - 120000, contentType: 'text/plain', body: '■予約番号：TN-260003\n' });
  svc.gmail.add({ id: 'x5', file: 'x5', from: 'たびねこ予約 <noreply@tabineko.example>', subject: bad3, date: now - 60000, contentType: 'text/plain', body: '■予約番号：TN-260004\n' });
  svc.fetch.failSubject(bad2, 400);
  svc.fetch.failSubject(bad3, 400);
  now += 5 * 60000;
  ctx.runEvery5Min();
  assert.match(svc.script.AI_STATUS, /止まっています/);
  const stops = svc.gmail.sent.filter((m) => /^【止まっています】/.test(m.subject));
  assert.equal(stops.length, stopsBefore + 1);
  assert.match(stops[stops.length - 1].body, /作った人に連絡/);
  svc.fetch.failSubject(bad2, 0);
  svc.fetch.failSubject(bad3, 0);
});

test('朝の一覧は、ほかの処理とぶつかっても次の回に送る', () => {
  const realLock = ctx.LockService;
  ctx.LockService = { getScriptLock: () => ({ tryLock: () => false, releaseLock: () => {} }) };
  now = jst('2026-12-13 06:00');
  const before = svc.gmail.sent.length;
  ctx.morningReport();
  ctx.LockService = realLock;
  assert.equal(svc.script.MORNING_PENDING, '1');
  assert.equal(svc.gmail.sent.length, before);
  now += 5 * 60000;
  ctx.runEvery5Min();
  assert.ok(svc.gmail.sent.slice(before).some((m) => /^【今日の予約】12\/13/.test(m.subject)));
  assert.equal(svc.script.MORNING_PENDING, undefined);
});

test('台帳の手直し: 「2026/12/12」の書き方でも予定は消えない。状態の打ち間違いは知らせて予定を残す', () => {
  const L = sheet('台帳');
  const head = L.data[0];
  const i = L.data.findIndex((row) => row && row[0] === 'SM-55311#R1');
  L.data[i][head.indexOf('チェックイン日')] = '2026/12/12';
  now += 5 * 60000;
  ctx.runEvery5Min();
  assert.equal(live().filter((e) => e.tags.yoyakuKey === 'SM-55311#R1').length, 1);
  L.data[i][head.indexOf('状態')] = '確定済み';
  now += 5 * 60000;
  ctx.runEvery5Min();
  assert.equal(live().filter((e) => e.tags.yoyakuKey === 'SM-55311#R1').length, 1);
  assert.ok(svc.gmail.sent.some((m) => /^【台帳】/.test(m.subject) && /状態「確定済み」が読めない/.test(m.body)));
  L.data[i][head.indexOf('状態')] = '確定';
});

test('実行中に台帳が並べ替えられても、別の予約の行に書かない', () => {
  ctx.YSheets.resetCache();
  const t = ctx.YSheets.readLedger();
  const L = sheet('台帳');
  const a = L.data.findIndex((row) => row && row[0] === 'KM-10021#R7');
  const b = L.data.findIndex((row) => row && row[0] === 'KM-10044#R8');
  const tmp = L.data[a]; L.data[a] = L.data[b]; L.data[b] = tmp;
  ctx.YSheets.setLedgerFields(t, 'KM-10021#R7', { memo: '並べ替えのあと' });
  assert.equal(byKey('KM-10021#R7')['メモ'], '並べ替えのあと');
  assert.equal(byKey('KM-10044#R8')['メモ'], '');
});

test('フォームの送信がほかの処理とぶつかったら、次の5分おきの回で拾う', () => {
  function response(id, items) {
    return {
      getId: () => id,
      getRespondentEmail: () => '',
      getTimestamp: () => new Date(now),
      getItemResponses: () => Object.keys(items).map((t) => ({ getItem: () => ({ getTitle: () => t }), getResponse: () => items[t] }))
    };
  }
  const T = ctx.YForm.T;
  const items = {};
  items[T.kind] = '新規'; items[T.name] = '小川 春子'; items[T.checkin] = '2027-01-15'; items[T.nights] = '1';
  items[T.room] = '朝霧'; items[T.adults] = '2'; items[T.children] = '0'; items[T.breakfast] = '素泊まり';
  const resp = response('r9', items);
  svc.script.FORM_ID = 'f1';
  ctx.FormApp = { openById: () => ({ getResponses: () => [resp] }) };
  const realLock = ctx.LockService;
  ctx.LockService = { getScriptLock: () => ({ tryLock: () => false, releaseLock: () => {} }) };
  ctx.onPhoneFormSubmit({ response: resp });
  ctx.LockService = realLock;
  assert.equal(svc.script.FORM_PENDING, '1');
  assert.equal(ledger().filter((r) => r['氏名'] === '小川 春子').length, 0);
  now += 5 * 60000;
  ctx.runEvery5Min();
  assert.equal(ledger().filter((r) => r['氏名'] === '小川 春子').length, 1);
  assert.equal(svc.script.FORM_PENDING, undefined);
  // 宿研の問いに答えていない（前の版のフォーム）ので「あとで」と同じ。回ってきた回で1通だけ送る
  const ogawa = () => svc.gmail.sent.filter((m) => m.subject === '【宿研を止めてください】電話の予約 朝霧 1/15〜1泊 2名');
  assert.equal(ogawa().length, 1);
  now += 5 * 60000;
  ctx.runEvery5Min();
  assert.equal(ogawa().length, 1);
  delete svc.script.FORM_ID;
  ctx.FormApp = { openById: () => null };
});

test('シートが1000行を超えても書ける。古い処理ログは夜に消す', () => {
  const log = sheet('処理ログ');
  const n0 = log.getLastRow();
  for (let i = n0; i < 1000; i++) log.data[i] = ['2026-09-01 00:00:00', 'old-' + i, '', '', '済み'];
  ctx.YSheets.resetCache();
  const t = ctx.YSheets.readLog();
  ctx.YSheets.upsertLog(t, { time: '2026-12-12 10:00:00', messageId: 'new-1', result: '済み' });
  assert.equal(log.getLastRow(), 1001);
  const removed = ctx.YSheets.trimLog(60, '2026-12-12');
  assert.ok(removed >= 1000 - n0, String(removed));
  assert.equal(sheet('処理ログ').table().some((r) => r['メールID'] === 'new-1'), true);
});

test('2027/2/2 のリマインドは対象外', () => {
  now = jst('2027-02-02 09:05');
  ctx.runEvery5Min();
  assert.equal(logOf('24_staywagon_reminder.txt')['結果'], '対象外');
  assert.equal(svc.script.AI_STATUS, 'OK');
});


test('部屋の名前を直すと、次の回でフォームの選択肢が自動で合う（押し忘れても大丈夫）', () => {
  const choices = {};
  const item = (title) => ({ getTitle: () => title, asListItem: () => ({ setChoiceValues: (v) => { choices[title] = v; } }) });
  const form = { getItems: () => [item('部屋'), item('（変更・取消のときだけ）元の部屋'), item('お名前')] };
  const savedOpen = ctx.YForm.open;
  ctx.YForm.open = () => form;
  try {
    ctx.runEvery5Min();
    assert.ok(choices['部屋'] && choices['部屋'].indexOf('暁') >= 0);
    assert.equal(choices['部屋'].length, 9);
    assert.ok(choices['部屋'].every((c) => !/R\d/.test(c)));
    delete choices['部屋'];
    ctx.runEvery5Min();
    assert.equal(choices['部屋'], undefined, '変わっていなければ触らない');
    setCell('部屋', (r) => r['部屋番号'] === 'R1', '表示名', '暁庵');
    ctx.runEvery5Min();
    assert.ok(choices['部屋'].indexOf('暁庵') >= 0);
  } finally {
    ctx.YForm.open = savedOpen;
    setCell('部屋', (r) => r['部屋番号'] === 'R1', '表示名', '暁');
  }
});

test('部屋・設定・台帳のシートを手で直すと、いつ反映されるかを一言出す', () => {
  const before = (svc.ss.toasts || []).length;
  const ev = (name) => ({ range: { getSheet: () => ({ getName: () => name }) } });
  ctx.onEdit(ev('部屋'));
  ctx.onEdit(ev('処理ログ'));
  const t = svc.ss.toasts.slice(before);
  assert.equal(t.length, 1);
  assert.match(t[0].msg, /フォームの選択肢/);
  ctx.onEdit(ev('要確認'));
  ctx.onEdit(ev('台帳'));
  assert.equal(svc.ss.toasts.length, before + 2, '要確認は一言なし・台帳はいつもの一言');
  ctx.onEdit(undefined);
});

test('前の版の「ホーム」シートは消す。自分で作った同じ名前のシートは消さない', () => {
  svc.ss.insertSheet('ホーム').getRange(1, 1).setValue('予約の仕組み（いなか宿）');
  ctx.runEvery5Min();
  assert.equal(svc.ss.getSheetByName('ホーム'), null);
  svc.ss.insertSheet('ホーム').getRange(1, 1).setValue('自分のメモ');
  ctx.runEvery5Min();
  assert.ok(svc.ss.getSheetByName('ホーム'));
  svc.ss.deleteSheet(svc.ss.getSheetByName('ホーム'));
});

test('フォームの二度押し: 3秒あけた2回目は入れない（読み飛ばし・知らせのメールも出さない）。10分すぎて同じものが来たら入れる（仮想試験運用 11/28）', () => {
  const T = ctx.YForm.T;
  function response(id, items, at) {
    return {
      getId: () => id, getRespondentEmail: () => '', getTimestamp: () => new Date(at),
      getItemResponses: () => Object.keys(items).map((t) => ({ getItem: () => ({ getTitle: () => t }), getResponse: () => items[t] }))
    };
  }
  const base = { [T.kind]: '新規', [T.name]: '二度 押子', [T.checkin]: '2027-06-10', [T.nights]: '2', [T.room]: '桐', [T.adults]: '2', [T.children]: '0',
    [T.breakfast]: '素泊まり', [T.yado]: 'あとで' };
  const rowsOf = () => ledger().filter((r) => r['チェックイン日'] === '2027-06-10' && r['部屋'] === '桐' && r['状態'] !== '取消');
  const sentBefore = svc.gmail.sent.length;
  now += 60000;
  ctx.onPhoneFormSubmit({ response: response('dbl1', base, now) });
  now += 3000;
  ctx.onPhoneFormSubmit({ response: response('dbl2', base, now) });
  assert.equal(rowsOf().length, 1, '二度押しで2行にならない');
  assert.equal(logOf('FORM-dbl2')['結果'], '読み飛ばし');
  assert.match(logOf('FORM-dbl2')['理由'], /二度押し/);
  assert.equal(svc.gmail.sent.slice(sentBefore).filter((m) => /宿研を止めて/.test(m.subject)).length, 1, '知らせのメールは1通だけ');
  now += 11 * 60000;
  ctx.onPhoneFormSubmit({ response: response('dbl3', base, now) });
  assert.equal(rowsOf().length, 2, '10分すぎたら別の予約として入る（重なりとして知らせる）');
  // 片づけ
  rowsOf().forEach((r) => setCell('台帳', (x) => x['予約キー'] === r['予約キー'], '状態', '取消'));
  now += 5 * 60000;
  ctx.runEvery5Min();
});

test('部屋が変わる変更のメールは【要確認】。✓を付けると、その予約を新しい部屋に移す（仮想試験運用 11/28）', () => {
  const mk = (id, subject, roomText) => ({
    id, file: id, date: now + 60000, from: 'たびねこ予約 <noreply@tabineko.example>', subject, contentType: 'text/plain',
    body: '見本の宿 御中\n\n━━━━\n■予約番号　　：TN-999001\n■宿泊者名　　：部屋 替子 様\n■チェックイン：2027年7月1日（木）15:00\n■チェックアウト：2027年7月2日（金）10:00\n' +
      '■泊数　　　　：1泊\n■お部屋　　　：' + roomText + '\n■人数　　　　：大人2名\n━━━━\n'
  });
  const read = (kind, roomText, id) => ideal.A({ kind, site: 'たびねこ予約', facility: '見本の宿', booking_numbers: ['TN-999001'], booking_number_text: 'TN-999001',
    guest_name: '部屋 替子', checkin: ideal.D(2027, 7, 1, '木', '15:00', '2027年7月1日（木）15:00'), checkout: ideal.D(2027, 7, 2, '金', '10:00', '2027年7月2日（金）10:00'),
    nights: 1, nights_text: '1泊', rooms: [ideal.R(roomText, id)], adults: 2, people_text: '大人2名', breakfast: 'no' });
  const s1 = '【たびねこ予約】新規予約のお知らせ（予約番号 TN-999001）';
  const s2 = '【たびねこ予約】予約変更のお知らせ（予約番号 TN-999001）';
  readsBySubject[s1] = read('new', '一棟貸し「桐」', 'R8');
  readsBySubject[s2] = read('change', '一棟貸し「朝霧」', 'R2');
  svc.gmail.add(mk('room-new', s1, '一棟貸し「桐」'));
  now += 2 * 60000;
  ctx.runEvery5Min();
  assert.equal(byKey('TN-999001#R8')['状態'], '確定');
  svc.gmail.add(mk('room-change', s2, '一棟貸し「朝霧」'));
  now += 2 * 60000;
  ctx.runEvery5Min();
  const rv = reviews().find((r) => r['元'] === 'room-change');
  assert.ok(rv, '部屋替えは【要確認】に回る');
  assert.match(rv['理由'], /✓を付けると、予約をその部屋に移します/);
  setCell('要確認', (r) => r['元'] === 'room-change', 'これで登録', true);
  now += 5 * 60000;
  ctx.runEvery5Min();
  const rows = ledger().filter((r) => String(r['予約番号']).indexOf('TN-999001') >= 0 && r['状態'] === '確定');
  assert.equal(rows.length, 1, '行は1つのまま');
  assert.equal(rows[0]['部屋番号'], 'R2');
  assert.equal(rows[0]['部屋'], '朝霧');
  assert.match(reviews().find((r) => r['元'] === 'room-change')['アプリ反映状況'], /^🟢 台帳に反映しました（.*）\n前からある予約を直しました$/);
  assert.equal(live().filter((e) => /部屋 替子/.test(e.title)).length, 1);
  assert.match(live().find((e) => /部屋 替子/.test(e.title)).title, /朝霧/);
});

test('しお（ⅠかⅡか書いていない予約）は空いている方に入る。宿が部屋番号だけ入れ替えても、部屋の名前・カレンダー・あとの変更が新しい部屋に付いてくる（12/1）', () => {
  const mk = (id, num, subject, guest, ci, co, n) => ({
    id, file: id, date: now + 60000, from: 'たびねこ予約 <noreply@tabineko.example>', subject, contentType: 'text/plain',
    body: '見本の宿 御中\n\n━━━━\n■予約番号　　：' + num + '\n■宿泊者名　　：' + guest + ' 様\n■チェックイン：' + ci[1] + '\n■チェックアウト：' + co[1] + '\n' +
      '■泊数　　　　：' + n + '泊\n■お部屋　　　：【しお】<1日2棟>入り江をのぞむ石造りの静かな離れ\n■人数　　　　：大人2名\n━━━━\n'
  });
  const read = (kind, num, guest, ci, co, n) => ideal.A({ kind, site: 'たびねこ予約', facility: '見本の宿', booking_numbers: [num], booking_number_text: num,
    guest_name: guest, checkin: ideal.D(ci[0][0], ci[0][1], ci[0][2], null, '15:00', ci[1]), checkout: ideal.D(co[0][0], co[0][1], co[0][2], null, '10:00', co[1]),
    nights: n, nights_text: n + '泊', rooms: [ideal.R('【しお】<1日2棟>入り江をのぞむ石造りの静かな離れ', 'R5')], adults: 2, people_text: '大人2名', breakfast: 'no' });
  const d1 = [[2027, 8, 10], '2027年8月10日（火）15:00'], d2 = [[2027, 8, 11], '2027年8月11日（水）10:00'], d3 = [[2027, 8, 12], '2027年8月12日（木）10:00'];
  const add = (id, num, kind, guest, ci, co, n) => {
    const subject = '【たびねこ予約】' + (kind === 'new' ? '新規予約' : '予約変更') + 'のお知らせ（予約番号 ' + num + '）';
    readsBySubject[subject] = read(kind, num, guest, ci, co, n || 1);
    svc.gmail.add(mk(id, num, subject, guest, ci, co, n || 1));
    now += 2 * 60000;
    ctx.runEvery5Min();
  };
  add('shio-a', 'TN-998001', 'new', '潮田 一子', d1, d2);
  add('shio-b', 'TN-998002', 'new', '潮田 二郎', d1, d2);
  assert.equal(byKey('TN-998001#R5')['部屋'], 'しおⅠ', '1組目はしおⅠ');
  assert.equal(byKey('TN-998002#R6')['部屋'], 'しおⅡ', '2組目はしおⅡ');
  assert.match(logOf('shio-b')['理由'], /空いている方に入れた: しおⅡ/);
  assert.equal(reviews().filter((r) => /^shio-/.test(r['元'])).length, 0, '【要確認】には回らない');
  // 宿が「1組目をしおⅡ、2組目をしおⅠ」にする。部屋番号だけを入れ替える（「部屋」の名前の列はそのまま）
  setCell('台帳', (r) => r['予約キー'] === 'TN-998001#R5', '部屋番号', 'R6');
  setCell('台帳', (r) => r['予約キー'] === 'TN-998002#R6', '部屋番号', 'R5');
  now += 5 * 60000;
  ctx.runEvery5Min();
  assert.equal(byKey('TN-998001#R5')['部屋'], 'しおⅡ', '部屋の名前の列も部屋番号に合わせて書き直す');
  assert.equal(byKey('TN-998002#R6')['部屋'], 'しおⅠ');
  assert.match(live().find((e) => /潮田 一子/.test(e.title)).title, /^しおⅡ /);
  assert.match(live().find((e) => /潮田 二郎/.test(e.title)).title, /^しおⅠ /);
  // 1組目の日付の変更（しお・番号なし）は、入れ替えたあとの部屋（しおⅡ）のまま当てる
  add('shio-a2', 'TN-998001', 'change', '潮田 一子', d1, d3, 2);
  const a = ledger().filter((r) => String(r['予約番号']) === 'TN-998001' && r['状態'] === '確定');
  assert.equal(a.length, 1);
  assert.deepEqual([a[0]['部屋番号'], a[0]['チェックアウト日']], ['R6', '2027-08-12']);
  // 片づけ
  ['TN-998001#R5', 'TN-998002#R6'].forEach((k) => setCell('台帳', (x) => x['予約キー'] === k, '状態', '取消'));
  now += 5 * 60000;
  ctx.runEvery5Min();
});

test('フォームのお名前: 音声入力で入った終わりの「様」「さま」は外す（紙で「様様」にならない。仮想試験運用 11/28）', () => {
  const T = ctx.YForm.T;
  const resp = (id, name) => ({ getId: () => id, getRespondentEmail: () => '', getTimestamp: () => new Date(now),
    getItemResponses: () => Object.entries({ [T.kind]: '新規', [T.name]: name, [T.checkin]: '2027-08-03', [T.nights]: '1', [T.room]: '蘭' })
      .map(([t, v]) => ({ getItem: () => ({ getTitle: () => t }), getResponse: () => v })) });
  assert.equal(ctx.YForm.parse(resp('n1', 'シマダ様'), ctx.YSheets.readRooms()).name, 'シマダ');
  assert.equal(ctx.YForm.parse(resp('n2', '島田 さま'), ctx.YSheets.readRooms()).name, '島田');
  assert.equal(ctx.YForm.parse(resp('n3', '様'), ctx.YSheets.readRooms()).name, '様', '名前が「様」だけなら残す');
  assert.equal(ctx.YForm.parse(resp('n4', '佐藤 様子'), ctx.YSheets.readRooms()).name, '佐藤 様子', '名前の途中の「様」は外さない');
});

test('フォームの電話番号: 話して入れた漢数字を数字に直す（iPhone の音声入力で届く形）', () => {
  const T = ctx.YForm.T;
  const resp = (phone) => ({ getId: () => 'p1', getRespondentEmail: () => '', getTimestamp: () => new Date(now),
    getItemResponses: () => Object.entries({ [T.kind]: '新規', [T.phone]: phone, [T.checkin]: '2027-08-03', [T.nights]: '1', [T.room]: '蘭' })
      .map(([t, v]) => ({ getItem: () => ({ getTitle: () => t }), getResponse: () => v })) });
  const read = (p) => ctx.YForm.parse(resp(p), ctx.YSheets.readRooms()).phone;
  const same = (p, want) => assert.equal(read(p), want, JSON.stringify(p));
  // スマホの音声入力で届く形（漢数字・1字ずつ空白・9文字目は「一」）と、横棒の記号・丸の記号で届いたとき
  ['〇 九 〇 〇 〇 〇 〇 〇 一 〇 四', '〇九〇〇〇〇〇〇一〇四', '〇九〇〇〇〇〇〇―〇四', '〇九〇〇〇〇〇〇ー〇四', '〇九〇〇〇〇〇〇—〇四', '〇九〇〇〇〇〇〇─〇四',
    '○九○○○○○○一○四', '◯九◯◯◯◯◯◯一◯四', '零九零零零零零零一零四', '〇九〇〇〇〇〇〇一〇四。', '０９０００００0104'].forEach((p) => same(p, '09000000104'));
  // 区切りを話したとき
  ['〇九〇の〇〇〇〇の〇一〇四', '〇九〇―〇〇〇〇―〇一〇四', '〇九〇ー〇〇〇〇ー〇ー〇四', 'ゼロ九ゼロ、ゼロゼロゼロゼロ、ゼロ一ゼロ四。', '〇九〇ハイフン〇〇〇〇ハイフン〇一〇四',
    '０９０ー００００ー０１０４', '090の0000の0104'].forEach((p) => same(p, '090-0000-0104'));
  same('〇〇〇〇―二二―〇一〇四', '0000-22-0104');
  same('〇〇〇〇二二〇―〇四', '0000220104');
  same('〇〇〇〇二二―〇一〇四', '000022-0104');  // 区切りが1つだけ
  same('〇三―二〇〇〇―〇〇〇〇', '03-2000-0000');
  same('〇一二〇―〇〇〇―一〇四', '0120-000-104');
  same('二二の〇一〇四', '22-0104');
  // キーボードで入れたものと、番号でないものは、入れたまま
  ['090-0000-0104', '09000000104', '090 0000 0104', '(0000)22-0104', '+81 90-0000-0104', '', '不明', 'あとで聞く', '090-0000-0104（娘さん）', 'ハナコ',
    // 1桁足りないのか「一」なのか決められないもの・2つの番号・多すぎる番号も、入れたまま（もっともらしい違う番号にしない）
    '〇九〇―〇〇〇〇〇〇〇', '〇九〇―〇〇〇―〇一〇四', '〇九〇―〇〇〇〇―〇一四', '〇九〇一〇〇〇〇一〇一〇四', '〇九〇〇〇〇〇〇一〇四、〇〇〇〇二二〇一〇四'].forEach((p) => same(p, p));
  assert.equal(ctx.YForm.parse(resp(null), ctx.YSheets.readRooms()).phone, '');
});

test('フォームの電話番号: でたらめに作った番号でも、違う番号には直さない', () => {
  let seed = 20261203;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * n); };
  const KAN = '〇一二三四五六七八九', BAR = ['ー', '―', '—'];
  const digit = () => String(rnd(10));
  const num = () => {
    const k = rnd(4), many = (n) => Array.from({ length: n }, digit).join('');
    if (k <= 1) return [['070', '080', '090'][rnd(3)], many(4), many(4)];
    const city = (n) => String(2 + rnd(8)) + many(n - 1);  // 市内の番号は0と1から始まらない
    if (k === 2) return ['0000', city(2), many(4)];
    return [['03', '06'][rnd(2)], city(4), many(4)];
  };
  const count = { all: 0, right: 0, short: 0, left: 0 };
  for (let i = 0; i < 6000; i++) {
    const g = num(), truth = g.join('');
    const drop = i % 3 === 2;  // 3件に1件は、1桁言い忘れる
    const barOne = i % 2 === 1;  // 2件に1件は、「一」が横棒の記号で届く
    const sep = ['', 'の', BAR[rnd(3)], ' '][rnd(4)];
    const at = drop ? 1 + rnd(truth.length - 1) : -1;
    let k = 0;
    const said = g.map((x) => x.split('').map((c) => { const gone = k++ === at; return gone ? '' : c === '1' && barOne ? BAR[rnd(3)] : KAN[Number(c)]; }).join('')).join(sep);
    const got = String(ctx.YForm.readPhone(said)), d = got.replace(/[-\s]/g, '');
    const want = truth.split('').filter((c, j) => j !== at).join('');  // 実際に言った数字
    count.all++;
    if (got === said) { count.left++; continue; }
    assert.equal(d, want, '言った数字と違う: ' + said + ' → ' + got);
    if (drop) count.short++; else count.right++;
    if (!barOne && sep !== BAR[0] && sep !== BAR[1] && sep !== BAR[2]) assert.ok(/^[\d-]+$/.test(got), said);
  }
  assert.ok(count.right > 3000, '直せた数 ' + JSON.stringify(count));
  console.log('   でたらめな番号', JSON.stringify(count));
});

test('メニューの関数はすべて本体にある', () => {
  ['openCalendar', 'openForm', 'openDashboard', 'runNow', 'makeTodayReport', 'rebuildViews', 'syncFormChoices', 'setupAll', 'stopAll', 'onEdit']
    .forEach((n) => assert.equal(typeof ctx[n], 'function', n));
});

test('Booking.com の通知で宛名がほかの契約なら止める。止めた行で5つの名前を「この名前を別名に足す」にしても足さず、「もう若草の別名です」と言う（12/9）', () => {
  // 宿研の Booking.com の通知の形（dummy/mails_jitsubutsu/j4_booking.txt）を写した架空のメール。宛名は「見本の宿 蘭」の契約
  const subject = 'Booking.com予約通知(9101)';
  const body = '見本の宿 蘭 御中\n\n宿研からのお知らせ\n\nBooking.com ゲストから予約申込みを承りましたので内容をご確認ください。\n\n' +
    '予約番号　　　　　　　　:6900009101\n予約者名　　　　　　　　:Leo Sample\n客室数　　　　　　　　　:1\n\n客室別詳細\n客室 1\n宿泊者名　　　　　　　　:Leo Sample\n' +
    'チェックイン　　　　　　:2027-02-10\nチェックアウト　　　　　:2027-02-12\nプラン　　　　　　　　　:Room Only 2 adult\n客室タイプ　　　　　　　:スーペリア ヴィラ\n' +
    '宿泊人数　　　　　　　　:2 名(大人 2 名 子供 0 名)\n';
  readsBySubject[subject] = ideal.A({ kind: 'new', site: 'Booking.com', facility: '見本の宿', booking_numbers: ['6900009101'], booking_number_text: '6900009101',
    guest_name: 'Leo Sample', checkin: ideal.D(2027, 2, 10, null, null, '2027-02-10'), checkout: ideal.D(2027, 2, 12, null, null, '2027-02-12'),
    rooms: [ideal.R('スーペリア ヴィラ', 'UNKNOWN', 2, 0)], adults: 2, children: 0 });
  svc.gmail.add({ id: 'bk-ran', file: 'bk-ran', date: now + 60000, from: '【宿研】Booking.com予約通知 <support01@service01.yadoken.example>', subject, contentType: 'text/plain', body });
  now += 2 * 60000;
  ctx.runEvery5Min();
  const rv = reviews().find((r) => r['元'] === 'bk-ran');
  assert.ok(rv, '【要確認】に回る');
  assert.match(rv['理由'], /この通知に若草の名前がない（別の契約の予約かもしれない）/);
  assert.equal(rv['書かれた部屋名'], 'スーペリア ヴィラ');
  assert.equal(ledger().filter((r) => String(r['予約番号']).indexOf('6900009101') >= 0).length, 0, '台帳には入らない');
  // 部屋を若草にして「この名前を別名に足す」→ 足さない（もう入っている）。「足しました」とは言わない
  const aliasesBefore = JSON.stringify(ctx.YSheets.readRooms().map((r) => r.aliases));
  setCell('要確認', (r) => r['元'] === 'bk-ran', '部屋', '若草');
  setCell('要確認', (r) => r['元'] === 'bk-ran', 'この名前を別名に足す', true);
  now += 5 * 60000;
  ctx.runEvery5Min();
  const got = reviews().find((r) => r['元'] === 'bk-ran');
  assert.equal(got['アプリ反映状況'], '🔴 まだ反映していません。「スーペリア ヴィラ」はもう若草の別名です。別名に足さずに入れるときは、部屋を確かめて「これで登録」に✓を付けてください');
  assert.doesNotMatch(got['アプリ反映状況'], /足しました/);
  assert.equal(got['この名前を別名に足す'], false, '✓は外れる');
  assert.equal(JSON.stringify(ctx.YSheets.readRooms().map((r) => r.aliases)), aliasesBefore);
  assert.equal(ledger().filter((r) => String(r['予約番号']).indexOf('6900009101') >= 0).length, 0);
  // 片づける（ほかのテストに残さない）
  setCell('要確認', (r) => r['元'] === 'bk-ran', '登録せずに片づける', true);
  now += 5 * 60000;
  ctx.runEvery5Min();
  assert.match(reviews().find((r) => r['元'] === 'bk-ran')['アプリ反映状況'], /^⚪️/);
});
