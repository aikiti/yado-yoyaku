/**
 * 台帳の控え（11/29）のテスト。
 * 毎晩2時の点検のあとに、スプレッドシートをまるごと Excel にして、持ち主だけのドライブのフォルダに置く。30日分を残し、古い分はゴミ箱へ。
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
const addDays = (ymd, n) => new Date(Date.UTC(...ymd.split('-').map((v, i) => (i === 1 ? v - 1 : +v))) + n * 864e5).toISOString().slice(0, 10);

const core = loadGas({});

test('控えの名前と、ゴミ箱に入れる控え（今日を入れて30日分を残す。仕組みの名前の形でないファイルは触らない）', () => {
  const B = core.YBackupCore;
  assert.equal(B.fileName('2026-11-30'), 'daicho_20261130.xlsx');
  assert.equal(B.dateOf('daicho_20261130.xlsx'), '2026-11-30');
  assert.equal(B.dateOf('daicho_20261131.xlsx'), null);
  assert.equal(B.dateOf('メモ.xlsx'), null);
  assert.equal(B.folderName('見本の宿'), '予約の控え（見本の宿）');
  const files = [];
  for (let i = 0; i < 35; i++) files.push({ id: 'f' + i, name: B.fileName(addDays('2026-12-01', i)) });
  files.push({ id: 'mine', name: '宿の方のメモ.xlsx' });
  const old = plain(B.toTrash(files, '2027-01-04', 30));
  assert.deepEqual(old.map((f) => f.name), ['daicho_20261201.xlsx', 'daicho_20261202.xlsx', 'daicho_20261203.xlsx', 'daicho_20261204.xlsx', 'daicho_20261205.xlsx']);
  assert.deepEqual(plain(B.toTrash(files, '2027-01-04', 0)), []);
});

function setup() {
  let now = jst('2026-11-30 22:00');
  const svc = makeServices({ clock: () => now, mails: [], readsBySubject: {} });
  const ctx = loadGas(svc.globals);
  installClock(ctx, () => now);
  ctx.YSheets.ensureAll('owner@example.com');
  ctx.YSheets.setSetting('予約カレンダーID', 'cal-1');
  ctx.YSheets.setSetting('試作モード', 'いいえ');
  ctx.YGemini.setApiKey('test-key');
  svc.script.SETUP_AT = String(now);
  return { svc, ctx, at: (s) => { now = jst(s); } };
}
const live = (svc) => svc.drive.files.filter((f) => !f.trashed);
const backups = (svc) => live(svc).filter((f) => /^daicho_/.test(f.name)).map((f) => f.name).sort();

test('毎晩2時: 持ち主だけのフォルダに Excel の控えを置く。同じ日に2回動いても1つ。30日分を残して古い分はゴミ箱へ', () => {
  const { svc, ctx, at } = setup();
  assert.equal(ctx.YSheets.readSettings().backupDays, 30);
  at('2026-12-01 02:00');
  const r = plain(ctx.YMain.nightly());
  assert.equal(r.backup.made, 'daicho_20261201.xlsx');
  // 毎晩の回は予約者一覧のフォルダ（と中の「突き合わせ用」）も作るので、控えのフォルダだけを数える（12/9）
  const folders = live(svc).filter((f) => f.mimeType === 'application/vnd.google-apps.folder' && !/^予約者一覧|^突き合わせ用$/.test(f.name));
  assert.equal(folders.length, 1);
  assert.equal(folders[0].name, '予約の控え（見本の宿）');
  assert.equal(svc.script.BACKUP_FOLDER_ID, folders[0].id);
  const file = live(svc).find((f) => f.name === 'daicho_20261201.xlsx');
  assert.deepEqual(file.parents, [folders[0].id]);
  assert.equal(file.mimeType, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Excel のまま置く（Google スプレッドシートに変えない）');
  assert.equal(file.shared, false, 'だれとも共有しない');
  // スプレッドシートをまるごと Excel に書き出している（持ち主の許可で）
  const call = svc.fetch.calls.find((c) => /\/export\?format=xlsx$/.test(c.url));
  assert.ok(call, 'xlsx で書き出す');
  assert.equal(call.params.headers.Authorization, 'Bearer token');
  // 同じ日に2回目が動いても増えない
  at('2026-12-01 02:30');
  assert.equal(plain(ctx.YMain.nightly()).backup.made, '');
  assert.deepEqual(backups(svc), ['daicho_20261201.xlsx']);
  // 人が同じフォルダに置いたファイルは触らない
  svc.drive.files.push({ id: 'mine', name: '宿の方のメモ.xlsx', parents: [folders[0].id], trashed: false });
  // 35日続けて動かすと、30日分だけ残る（今日を入れて30日）
  for (let i = 1; i < 35; i++) { at(addDays('2026-12-01', i) + ' 02:00'); ctx.YMain.nightly(); }
  const kept = backups(svc);
  assert.equal(kept.length, 30);
  assert.equal(kept[0], 'daicho_20261206.xlsx');
  assert.equal(kept[29], 'daicho_20270104.xlsx');
  assert.equal(svc.drive.files.filter((f) => f.trashed).length, 5, '消さずにゴミ箱へ（ドライブのゴミ箱から30日は戻せる）');
  assert.ok(live(svc).some((f) => f.id === 'mine'));
});

test('フォルダをゴミ箱に入れられたら作り直す。日数が0なら作らない', () => {
  const { svc, ctx, at } = setup();
  at('2026-12-01 02:00');
  ctx.YMain.nightly();
  const first = svc.script.BACKUP_FOLDER_ID;
  svc.drive.files.find((f) => f.id === first).trashed = true;
  at('2026-12-02 02:00');
  ctx.YMain.nightly();
  assert.notEqual(svc.script.BACKUP_FOLDER_ID, first);
  assert.ok(live(svc).some((f) => f.name === 'daicho_20261202.xlsx' && f.parents[0] === svc.script.BACKUP_FOLDER_ID));
  // 0 にすると作らない
  ctx.YSheets.setSetting('台帳の控えを残す日数', 0);
  at('2026-12-03 02:00');
  assert.equal(plain(ctx.YMain.nightly()).backup.skipped, true);
  assert.ok(!live(svc).some((f) => f.name === 'daicho_20261203.xlsx'));
  assert.match(plain(ctx.YMain.backupNow()).message, /0 なので、控えは作りません/);
});

test('作れないとき（ドライブの許可がないなど）: 夜の点検は止めずに、毎朝の一覧で知らせる。作れたら知らせは消える', () => {
  const { svc, ctx, at } = setup();
  svc.drive.fail = 'Insufficient Permission';
  at('2026-12-01 02:00');
  const r = plain(ctx.YMain.nightly());
  assert.match(r.backup.error, /Insufficient Permission/);
  assert.ok(svc.script.LAST_SUCCESS, '夜の点検そのものは終わっている');
  assert.match(svc.script.BACKUP_PROBLEM, /^2026-12-01 02:00:\d\d Insufficient Permission/);
  // 2日目も作れなくても、最初の時刻のまま
  at('2026-12-02 02:00');
  ctx.YMain.nightly();
  assert.match(svc.script.BACKUP_PROBLEM, /^2026-12-01 02:00/);
  at('2026-12-02 06:00');
  ctx.morningReport();
  const m1 = svc.gmail.sent.filter((x) => /今日/.test(x.subject)).pop();
  assert.match(m1.body, /台帳の控えを作れていません: 2026-12-01 02:00:\d\d Insufficient Permission（メニューの「困ったとき → 初期設定をやり直す」で、ドライブの許可を確かめてください）/);
  // 直れば消える。メニューの「今すぐ作る」でも作れる
  svc.drive.fail = '';
  const now1 = plain(ctx.YMain.backupNow());
  assert.equal(now1.ok, true);
  assert.match(now1.message, /台帳の控え（daicho_20261202\.xlsx）をドライブの「予約の控え（見本の宿）」フォルダに置きました。毎晩2時にも自動で作り、30日分を残します/);
  assert.equal(svc.script.BACKUP_PROBLEM, undefined);
  assert.match(plain(ctx.YMain.backupNow()).message, /今日の控えはもうあります/);
  at('2026-12-03 06:00');
  ctx.morningReport();
  const m2 = svc.gmail.sent.filter((x) => /今日/.test(x.subject)).pop();
  assert.doesNotMatch(m2.body, /台帳の控え/);
});
