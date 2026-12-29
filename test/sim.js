/**
 * 偽物の Gmail・シート・カレンダー・Gemini をつなぎ、ダミーメールを届いた順に読ませた状態を作る。
 * ダッシュボードのテストと、見た目の確認用の書き出し（tools/preview_dash.js）で使う。
 */
'use strict';
const { loadGas } = require('./load_gas.js');
const { readDummyMails } = require('../tools/bundle.js');
const { makeServices, installClock } = require('./fakes.js');
const ideal = require('./ideal_reads.js');

function jst(s) {
  const [d, t] = s.split(' ');
  const [y, m, dd] = d.split('-').map(Number);
  const [hh, mi] = (t || '00:00').split(':').map(Number);
  return Date.UTC(y, m - 1, dd, hh - 9, mi);
}

/** 11/2〜11/17 のダミー23通を読ませたあとの状態を返す */
function simulate() {
  const mails = readDummyMails().map((m) => Object.assign({}, m, { id: m.file, date: jst(m.date) }));
  const readsBySubject = {};
  mails.forEach((m) => { if (ideal.reads[m.file]) readsBySubject[m.subject] = ideal.reads[m.file]; });
  let now = jst('2026-11-01 08:00');
  const svc = makeServices({ clock: () => now, mails, readsBySubject });
  const ctx = loadGas(svc.globals);
  installClock(ctx, () => now);
  ctx.YSheets.ensureAll('owner@example.com');
  ctx.YSheets.setSetting('予約カレンダーID', 'cal-1');
  ctx.YSheets.setSetting('試作モード', 'いいえ');
  ctx.YGemini.setApiKey('test-key');
  mails.filter((m) => m.date < jst('2027-01-01')).map((m) => m.date + 60000).sort((a, b) => a - b)
    .forEach((t) => { now = t; ctx.runEvery5Min(); });
  // 施設名だけでは部屋を決めない（11/28）ので、公式サイトの「施設名：見本の宿 離れ・蘭」の予約は【要確認】に回る。
  // 宿の方の役が部屋の名前を入れて✓を付ける（次の回で台帳とカレンダーに入る）
  fixReview(svc, '10_official_ja_new.txt', { '部屋': '蘭' });
  now = jst('2026-11-18 13:00');
  ctx.runEvery5Min();
  return { ctx, svc, mails, setNow: (ms) => { now = ms; }, getNow: () => now };
}

/** 宿の方の役: 【要確認】の行（元のメール）の欄を直して「これで登録」に✓を付ける */
function fixReview(svc, src, set) {
  const sh = svc.ss.getSheetByName('要確認');
  const head = sh.data[0];
  const i = sh.data.findIndex((row, k) => k > 0 && row && row[head.indexOf('元')] === src);
  if (i < 0) throw new Error('【要確認】に ' + src + ' がない');
  Object.keys(set).forEach((h) => {
    if (head.indexOf(h) < 0) throw new Error('【要確認】に「' + h + '」の列がない');
    sh.data[i][head.indexOf(h)] = set[h];
  });
  sh.data[i][head.indexOf('これで登録')] = true;
}

module.exports = { simulate, jst, fixReview };
