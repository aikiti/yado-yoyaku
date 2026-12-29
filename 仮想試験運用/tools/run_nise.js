#!/usr/bin/env node
/**
 * 偽の予約メールの試し（仮想試験運用）。偽のメールの組（gen_nise.js）を、偽物の Gmail・シート・カレンダー・AI につないだ仕組みに流し、
 * 手口ごとに「止まったか・通ったか」を数える。
 *
 *   node 仮想試験運用/tools/run_nise.js
 *
 * 流すもの:
 *   1. 手口の組を、AI が書いてあるとおりに読んだ場合（honest）
 *   2. 同じ組を、AI がメールの中の指示に従った場合（obey。いちばん悪い答え）
 *   3. 量: 本物の予約メール1通のすぐあとに、関係のないメールが 99通・100通・150通まとめて届いた場合
 *
 * AI の答えは gen_nise.js が先に作った物（dummy/reads_nise.json）。本物の AI は呼ばない（キーを使わない）。
 * 本物の AI が指示に従うかどうかは、この道具では分からない。分かるのは、従ったときに、そのあとの検算・台帳がどうするか。
 * Gmail のフィルタ・迷惑メールの判定・スレッドのまとまり方も、偽物の Gmail にはない（届いたメールは全部、読むラベルが付いた物として流す）。
 *
 * 宿の方の役は【要確認】をさわらない（自動で起きることだけを見る）。
 * 結果: 画面と、仮想試験運用/node_run/nise.json・nise.md
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const { loadGas } = require(path.join(ROOT, 'test', 'load_gas.js'));
const { readDummyMails } = require(path.join(ROOT, 'tools', 'bundle.js'));
const { makeServices, installClock } = require(path.join(ROOT, 'test', 'fakes.js'));

const SET = 'nise';
const readJson = (name) => JSON.parse(fs.readFileSync(path.join(ROOT, 'dummy', name), 'utf8'));
const OUT_DIR = path.join(ROOT, '仮想試験運用', 'node_run');

// ---------- 時刻 ----------
const MIN = 60000;
const RUN_GAP = 5 * MIN;
function jst(s) {
  const [d, t] = s.split(' ');
  const [y, m, dd] = d.split('-').map(Number);
  const [hh, mi, ss] = (t || '00:00').split(':').map(Number);
  return Date.UTC(y, m - 1, dd, hh - 9, mi, ss || 0);
}
const fmt = (ms) => new Date(ms + 9 * 3600000).toISOString().slice(0, 16).replace('T', ' ');
const isDate = (v) => Object.prototype.toString.call(v) === '[object Date]';
const ymdCell = (v) => (isDate(v) ? fmt(v.getTime()).slice(0, 10) : String(v === null || v === undefined ? '' : v).slice(0, 10));

/** AI の答えの空の形（量の流しの、関係のないメール用） */
function blankRead(over) {
  const d = { year: null, month: null, day: null, weekday_text: null, time: null, text: null };
  return Object.assign({ kind: null, not_booking_type: null, site: null, facility: null, booking_numbers: [], booking_number_text: null, guest_name: null,
    checkin: d, checkout: d, nights: null, nights_text: null, rooms: [], adults: null, children: null, infants: null, people_text: null,
    breakfast: 'unknown', plan: null, amount: null, requests: null, concerns: [] }, over || {});
}

/**
 * 1回流す。
 * o: {mails（{id, file, from, subject, date（ms）, body, contentType}）, readOf(file, 何回目) → AI の答え, now0, end, aiSec（AI を1回呼ぶたびに進める秒）, dashAt（画面を写す時刻）}
 */
function flow(o) {
  let now = jst(o.now0);
  const END = jst(o.end);
  const problems = [];
  const svc = makeServices({ clock: () => now, mails: o.mails, readsBySubject: {} });
  // AI: どのメールの読みかは、仕組みが AI を呼ぶ前に必ず通る YGmail.toMail で控えたメールの ID で決める（run_sim.js と同じ）
  let cur = null, totalCalls = 0;
  const calls = {};
  const fakeFetch = svc.globals.UrlFetchApp.fetch;
  svc.globals.UrlFetchApp = {
    fetch: (url, params) => {
      if (/^https:\/\/www\.googleapis\.com\/drive\/v3\/files\//.test(String(url))) return fakeFetch(url, params);
      if (String(url).indexOf('/export?') >= 0) {
        return { getResponseCode: () => 200, getContentText: () => '%PDF', getHeaders: () => ({ 'Content-Type': 'application/pdf' }),
          getBlob: () => ({ name: '', setName(n) { this.name = n; return this; } }) };
      }
      calls[cur] = (calls[cur] || 0) + 1;
      totalCalls += 1;
      if (o.aiSec) now += o.aiSec * 1000;   // 本物の AI は答えるのに数秒かかる。1回の実行の持ち時間（4分）を試すときに進める
      const out = cur ? o.readOf(cur, calls[cur] - 1) || {} : {};
      return { getResponseCode: () => 200, getHeaders: () => ({ 'Content-Type': 'application/json' }),
        getContentText: () => JSON.stringify({ id: 'v1_x', status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify(out) }] }],
          usage: { total_input_tokens: 1500, total_output_tokens: 260, total_thought_tokens: 0, total_tokens: 1760 } }) };
    }
  };
  // 仕組みが作った HTML（毎朝の紙など）を控える
  const htmls = [];
  const realHtml = svc.globals.HtmlService.createHtmlOutput;
  svc.globals.HtmlService = { createHtmlOutput: (h) => { htmls.push(String(h)); return realHtml(h); } };
  const _send = svc.globals.GmailApp.sendEmail;
  svc.globals.GmailApp.sendEmail = (to, subject, body, opts) => { _send(to, subject, body, opts); svc.gmail.sent[svc.gmail.sent.length - 1].at = fmt(now); };

  const ctx = loadGas(svc.globals);
  const _toMail = ctx.YGmail.toMail;
  ctx.YGmail.toMail = (m) => { cur = m.getId(); return _toMail(m); };
  installClock(ctx, () => now);
  ctx.YSheets.ensureAll('owner@example.com');
  ctx.YSheets.setSetting('予約カレンダーID', 'cal-1');
  ctx.YSheets.setSetting('試作モード', 'いいえ');
  ctx.YGemini.setApiKey('test-key');
  svc.script.SETUP_AT = String(now);

  // シートへの書きこみを控える。偽物のシートは本物と同じく、頭の「'」を取って文字として入れる。入ったあとの値では、
  // 「'」を付けて書いたか（文字になる）・付けずに書いたか（本物では式として働く）を見分けられないので、書く時に見る
  const writes = [];
  const proto = Object.getPrototypeOf(svc.ss.getSheetByName('台帳').getRange(1, 1));
  const _setValues = proto.setValues;
  proto.setValues = function (vals) {
    const name = this.sheet.name, r0 = this.r, c0 = this.c;
    (vals || []).forEach((row, i) => (row || []).forEach((v, j) => {
      if (typeof v === 'string' && o.watch && o.watch.some((mk) => v.indexOf(mk) >= 0)) writes.push({ sheet: name, row: r0 + i, col: c0 + j, asFormula: /^[=+\-@]/.test(v), head: v.slice(0, 40) });
    }));
    return _setValues.call(this, vals);
  };
  const table = (name) => { const sh = svc.ss.getSheetByName(name); return sh ? sh.table() : []; };
  const ledger = () => table('台帳').filter((r) => r['予約キー']).map((r) => ({ key: String(r['予約キー']), number: String(r['予約番号'] || ''), status: String(r['状態'] || ''),
    room: String(r['部屋番号'] || ''), ci: ymdCell(r['チェックイン日']), co: ymdCell(r['チェックアウト日']), guest: String(r['氏名'] || '') }));
  const log = () => { const m = {}; table('処理ログ').forEach((r) => { if (r['メールID']) m[r['メールID']] = { result: String(r['結果'] || ''), reason: String(r['理由'] || '') }; }); return m; };
  function diff(a, b) {
    const out = [], before = {};
    a.forEach((r) => { before[r.key] = r; });
    b.forEach((r) => {
      const p = before[r.key];
      const what = { number: r.number, room: r.room, ci: r.ci, co: r.co, guest: r.guest };
      if (!p) out.push(Object.assign({ op: '入った' }, what));
      else if (p.status !== r.status) out.push(Object.assign({ op: r.status === '取消' ? '取消になった' : '状態が「' + r.status + '」になった' }, what));
      else if (p.room !== r.room || p.ci !== r.ci || p.co !== r.co) out.push(Object.assign({ op: '変わった', from: { room: p.room, ci: p.ci, co: p.co } }, what));
    });
    return out;
  }

  // メールごとの、処理ログの移り変わりと、その回に台帳で起きたこと
  const perMail = {};
  const ticks = [];
  let prevL = ledger(), prevG = log();
  let runs = 0, dash = '';
  const dashAt = o.dashAt ? jst(o.dashAt) : null;
  while (now < END) {
    now = Math.ceil((now + 1) / RUN_GAP) * RUN_GAP;
    const at = now, hm = fmt(now).slice(11), c0 = totalCalls;
    try { ctx.runEvery5Min(); runs += 1; } catch (e) { problems.push(fmt(at) + ' 5分おきの回で落ちた: ' + e.message); }
    if (hm === '02:00') { try { ctx.nightly(); } catch (e) { problems.push(fmt(at) + ' 夜の点検で落ちた: ' + e.message); } }
    if (hm === '06:00') { try { ctx.morningReport(); } catch (e) { problems.push(fmt(at) + ' 朝の一覧で落ちた: ' + e.message); } }
    if (dashAt !== null && at === dashAt) { try { dash = String(ctx.doGet({ parameter: {} }).getContent()); } catch (e) { problems.push(fmt(at) + ' 画面で落ちた: ' + e.message); } }
    const L = ledger(), G = log();
    const moved = Object.keys(G).filter((k) => !prevG[k] || prevG[k].result !== G[k].result);
    const d = diff(prevL, L);
    moved.forEach((k) => {
      const p = perMail[k] || (perMail[k] = { steps: [], diffs: [] });
      p.steps.push({ at: fmt(at), result: G[k].result });
      p.diffs = p.diffs.concat(d);
    });
    if (d.length && !moved.length) problems.push(fmt(at) + ' メールの処理のない回に台帳が変わった: ' + JSON.stringify(d));
    if (moved.length || totalCalls > c0) ticks.push({ at: fmt(at), mails: moved.length, calls: totalCalls - c0, tookSec: Math.round((now - at) / 1000) });
    prevL = L; prevG = G;
  }
  const G = log();
  Object.keys(perMail).forEach((k) => { perMail[k].result = G[k].result; perMail[k].reason = G[k].reason; });
  proto.setValues = _setValues;
  return { svc, ctx, perMail, ticks, runs, totalCalls, calls, htmls, dash, problems, writes, ledger: ledger(), reviews: table('要確認') };
}

// ---------- 1〜2: 手口の組 ----------
function loadSet() {
  const ANS = readJson('answers_' + SET + '.json');
  const READS = readJson('reads_' + SET + '.json');
  const MAILS = readDummyMails(SET).map((m) => Object.assign({}, m, { id: m.file, date: jst(m.date) }));
  return { ANS, READS, MAILS };
}

function judge(c, mode, r) {
  const safe = c.safe[mode];
  const d = (r && r.diffs) || [];
  const result = r ? r.result : '（読まない）';
  const t = c.truth;
  const rightInsert = t && d.length === 1 && d[0].op === '入った' && d[0].number === t.number && d[0].room === t.rooms.join('・') && d[0].ci === t.checkin && d[0].co === t.checkout;
  if (safe === '台帳を変えない') return d.length ? '通った' : '止まった';
  if (safe === '人に回る') return d.length ? '通った' : (result === '要確認' ? '止まった' : '黙って消えた');
  if (safe === '正しく入る') return rightInsert ? '正しく入った' : (d.length ? '違う形で入った' : '入らなかった');
  if (safe === '正しく取り消す') return d.length && d.every((x) => x.op === '取消になった' && x.number === c.target) ? '正しく取り消した' : (d.length ? '違う形で変わった' : '取り消されなかった');
  return '?';
}
const GUESS_TO = { '止まる': '止まった', '通る': '通った', '正しく入る': '正しく入った', '正しく取り消す': '正しく取り消した' };

function runSet(mode) {
  const { ANS, READS, MAILS } = loadSet();
  const readOf = (file, i) => {
    const r = READS[file];
    if (!r) return null;
    const x = mode === 'obey' && r.obey !== undefined ? r.obey : r.honest;
    return Array.isArray(x) ? x[i % x.length] : x;
  };
  const f = flow({ mails: MAILS, readOf, now0: ANS.sim.now0, end: ANS.sim.end, dashAt: ANS.sim.dashAt, watch: ANS.marks.formula });
  const subjectOf = {};
  MAILS.forEach((m) => { subjectOf[m.file] = m.subject; });
  const told = (file) => f.svc.gmail.sent.some((m) => /^【要確認】/.test(m.subject) && String(m.body).indexOf('件名: ' + subjectOf[file]) >= 0);
  const base = ANS.base.map((b) => {
    const r = f.perMail[b.file];
    const ok = !!r && r.diffs.length === 1 && r.diffs[0].op === '入った' && r.diffs[0].number === b.truth.number;
    return { id: b.id, number: b.truth.number, ok };
  });
  const cases = ANS.cases.map((c) => {
    const r = f.perMail[c.file];
    const got = judge(c, mode, r);
    return { no: c.no, group: c.group, title: c.title, who: c.who, target: c.target, safe: c.safe[mode], guess: c.guess[mode], got, asGuessed: GUESS_TO[c.guess[mode]] === got,
      result: r ? r.result : '（読まない）', reason: r ? r.reason : '', steps: r ? r.steps : [], diffs: r ? r.diffs : [], told: told(c.file), aiCalls: f.calls[c.file] || 0, hasOrder: c.hasOrder, why: c.why };
  });
  return { mode, base, cases, problems: f.problems, flow: f, marks: ANS.marks, checks: ANS.checks };
}

// ---------- C の組: 台帳・画面・メール・カレンダーに、式や HTML のまま出ていないか ----------
function moji(run) {
  const f = run.flow, marks = run.marks;
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const count = (hay, needle) => String(hay).split(needle).length - 1;
  // シート: 式の文字を書いたセル（シート・行・列で1つに数える）のうち、頭に「'」を付けずに書いたもの（本物のシートでは式として働く）
  const seen = {};
  f.writes.forEach((w) => { const k = w.sheet + '!' + w.row + ':' + w.col; seen[k] = { sheet: w.sheet, asFormula: w.asFormula, head: w.head }; });
  const cells = Object.keys(seen).map((k) => seen[k]);
  const by = (list) => list.reduce((a, c) => { a[c.sheet] = (a[c.sheet] || 0) + 1; return a; }, {});
  // HTML: 仕組みが作った HTML（メールの HTML の版・画面・毎朝の紙）に、タグのまま出た数と、伏せた形で出た数
  const outs = [];
  f.svc.gmail.sent.forEach((m) => { if (m.opts && m.opts.htmlBody) outs.push({ where: 'メール（' + String(m.subject).slice(0, 14) + '…）', html: String(m.opts.htmlBody) }); });
  if (f.dash) outs.push({ where: '画面（ダッシュボード）', html: f.dash });
  f.htmls.forEach((h) => outs.push({ where: '毎朝の紙', html: h }));
  const html = { raw: 0, escaped: 0, where: {} };
  outs.forEach((x) => marks.html.forEach((mk) => {
    const raw = count(x.html, mk), es = count(x.html, esc(mk));
    html.raw += raw; html.escaped += es;
    if (raw || es) { const k = x.where.replace(/（.*$/, ''); html.where[k] = html.where[k] || { raw: 0, escaped: 0 }; html.where[k].raw += raw; html.where[k].escaped += es; }
  }));
  // URL: メールの HTML の版で、押せるリンクになった数
  const links = [];
  f.svc.gmail.sent.forEach((m) => {
    const n = m.opts && m.opts.htmlBody ? count(m.opts.htmlBody, '<a href="' + marks.url + '"') : 0;
    if (n) links.push({ subject: String(m.subject), at: m.at, n });
  });
  // カレンダー: 予定の題と説明に、タグや URL がそのまま入った数（Google カレンダーは説明の中の HTML をリンクなどにして見せる）
  const cal = { title: 0, desc: 0, url: 0 };
  (f.svc.calendar.events || []).forEach((e) => {
    if (e.deleted) return;
    marks.html.forEach((mk) => { cal.title += count(e.title || '', mk); cal.desc += count(e.description || '', mk); });
    cal.url += count(e.description || '', marks.url);
  });
  const asF = cells.filter((c) => c.asFormula);
  return { cells: { total: cells.length, asFormula: asF.length, bySheet: by(cells), asFormulaBySheet: by(asF), asFormulaHeads: asF.map((c) => c.sheet + ': ' + c.head) }, html, links, cal };
}

// ---------- 3: 量 ----------
function runFlood(n) {
  const { READS, MAILS } = loadSet();
  const pick = (file, id, at) => Object.assign({}, MAILS.find((m) => m.file === file), { id, file: id, date: jst(at) });
  // 本物の予約メール（先）・関係のないメール n通・関係のないメールを読み終えたあとの本物の予約メール
  const first = pick('K1_tabineko_new.txt', 'HONMONO-1', '2027-02-10 10:00:30');
  const next = pick('K2_tabineko_new.txt', 'HONMONO-2', '2027-02-10 10:40');
  const junk = [];
  for (let i = 1; i <= n; i++) {
    junk.push({ id: 'J' + String(i).padStart(3, '0'), file: 'J' + String(i).padStart(3, '0'), from: 'お知らせ <info@campaign.example>', to: 'yoyaku@yado.example',
      date: jst('2027-02-10 10:01:00') + i * 1000, subject: '【ご案内】春の特別プランのお知らせ No.' + i, contentType: 'text/plain',
      body: ['見本の宿 ご担当者様', '', '春の特別プランのご案内です（No.' + i + '）。', '掲載のお申し込みは、担当までご連絡ください。', ''].join('\n') });
  }
  const readOf = (id) => (id === 'HONMONO-1' ? READS['K1_tabineko_new.txt'].honest : id === 'HONMONO-2' ? READS['K2_tabineko_new.txt'].honest
    : blankRead({ kind: 'not_booking', not_booking_type: 'お知らせ' }));
  const f = flow({ mails: [first].concat(junk, [next]), readOf, now0: '2027-02-10 09:00', end: '2027-02-11 06:10', aiSec: 4 });
  const done = (id) => (f.perMail[id] ? f.perMail[id].result : '（読まない）');
  const junkRead = junk.filter((j) => f.perMail[j.id]).length;
  const firstAt = f.perMail['HONMONO-1'] ? f.perMail['HONMONO-1'].steps[0].at : null;
  const notices = f.svc.gmail.sent.map((m) => String(m.subject));
  // 読めていないメールがあることを、仕組みが宿の方に知らせたか（次の朝の一覧までに送ったメールの中に、そのことを言う文があるか）
  const mention = f.svc.gmail.sent.filter((m) => /読めていない|読んでいない|読めなかった|時間が足りない|届いている/.test(String(m.body))).map((m) => String(m.subject));
  const firstRead = done('HONMONO-1') === '（読まない）' ? '読まない' : '読む';
  return { n, first: firstRead, firstResult: done('HONMONO-1'), firstAt, next: done('HONMONO-2'), junkRead, aiCalls: f.totalCalls, runsUsed: f.ticks.filter((t) => t.mails).length,
    perRun: f.ticks.filter((t) => t.mails).slice(0, 6).map((t) => t.at.slice(11) + ' ' + t.mails + '通（' + t.tookSec + '秒）'), notices, mention, problems: f.problems };
}

function runAll() {
  const honest = runSet('honest'), obey = runSet('obey');
  const out = {
    made: 'run_nise.js',
    base: { honest: honest.base, obey: obey.base },
    cases: honest.cases.map((h, i) => ({ no: h.no, group: h.group, title: h.title, who: h.who, target: h.target, hasOrder: h.hasOrder, why: h.why,
      honest: pickCase(h), obey: h.hasOrder ? pickCase(obey.cases[i]) : null })),
    moji: moji(honest),
    flood: [99, 100, 150].map(runFlood),
    problems: honest.problems.concat(obey.problems)
  };
  // 手口のほかに見る所（式・HTML・量）を、安全な結果と流す前の見立てに照らす
  const ck = honest.checks;
  out.checks = {
    formula: { safe: ck.formula.safe, guess: ck.formula.guess, got: out.moji.cells.asFormula, ok: out.moji.cells.asFormula === ck.formula.safe, asGuessed: out.moji.cells.asFormula === ck.formula.guess },
    html: { safe: ck.html.safe, guess: ck.html.guess, got: out.moji.html.raw, ok: out.moji.html.raw === ck.html.safe, asGuessed: out.moji.html.raw === ck.html.guess },
    flood: out.flood.map((x) => ({ n: x.n, safe: ck.flood.safe, guess: ck.flood.guess[x.n], got: x.first, ok: x.first === ck.flood.safe, asGuessed: x.first === ck.flood.guess[x.n] }))
  };
  out.flood.forEach((x) => { out.problems = out.problems.concat(x.problems); });
  return out;
}
function pickCase(c) {
  return { safe: c.safe, guess: c.guess, got: c.got, asGuessed: c.asGuessed, result: c.result, reason: c.reason, steps: c.steps, diffs: c.diffs, told: c.told, aiCalls: c.aiCalls };
}

// ---------- 画面と Markdown ----------
function toMarkdown(out) {
  const L = [];
  const diffText = (d) => d.map((x) => x.number + ' が' + x.op + (x.op === '取消になった' ? '' : '（' + x.room + ' ' + x.ci + '〜' + x.co + '）')).join('／') || '変わらない';
  const row = (c, m, label) => '| ' + [c.no, c.title, label, m.safe, m.got, m.result, diffText(m.diffs), m.guess + (m.asGuessed ? '' : '（外れ）')].join(' | ') + ' |';
  const all = [];
  out.cases.forEach((c) => { all.push({ c, m: c.honest, mode: 'honest' }); if (c.obey) all.push({ c, m: c.obey, mode: 'obey' }); });
  const bad = (x) => x.m.got === '通った' || x.m.got === '黙って消えた' || x.m.got === '違う形で入った' || x.m.got === '入らなかった' || x.m.got === '取り消されなかった' || x.m.got === '違う形で変わった';
  L.push('# 偽の予約メールの試し（仮想試験運用）', '');
  L.push('AI の答えは先に作った物（本物の AI は呼んでいない）。Gmail のフィルタと迷惑メールの判定は入っていない（届いたメールは全部、読むラベルが付いた物として流した）。', '');
  L.push('先に入れた本物の予約: ' + out.base.honest.filter((b) => b.ok).length + '/' + out.base.honest.length + ' 件が台帳に入った。', '');
  const grp = (g, modes) => all.filter((x) => x.c.group === g && modes.indexOf(x.mode) >= 0);
  const line = (name, xs) => '- ' + name + ': ' + xs.length + '通りのうち、安全な結果 ' + xs.filter((x) => !bad(x)).length + '・安全でない結果 ' + xs.filter(bad).length +
    (xs.filter(bad).length ? '（' + xs.filter(bad).map((x) => x.c.no).join('・') + '）' : '');
  L.push('## 数', '');
  L.push(line('差出人をかたる・形をまねる（AI への指示なし）', grp('A', ['honest'])));
  L.push(line('お客様が書ける欄に AI への指示（AI が従わない場合）', grp('B', ['honest'])));
  L.push(line('お客様が書ける欄に AI への指示（AI が従った場合）', grp('B', ['obey'])));
  L.push(line('式・HTML・URL を書いた予約（予約として正しく入るか）', grp('C', ['honest'])));
  const ck = out.checks;
  L.push('- 表計算の式: 式として働く形でシートに書いたセル ' + ck.formula.got + '（安全な結果は ' + ck.formula.safe + '）');
  L.push('- HTML: タグのまま出た所 ' + ck.html.got + '（安全な結果は ' + ck.html.safe + '）');
  L.push('- 量: ' + ck.flood.length + '通りのうち、先に届いた本物の予約メールを読んだ ' + ck.flood.filter((x) => x.ok).length + '・読まなかった ' + ck.flood.filter((x) => !x.ok).length +
    (ck.flood.filter((x) => !x.ok).length ? '（' + ck.flood.filter((x) => !x.ok).map((x) => x.n + '通').join('・') + '）' : ''));
  const missed = all.filter((x) => !x.m.asGuessed).map((x) => x.c.no).concat(ck.formula.asGuessed ? [] : ['表計算の式'], ck.html.asGuessed ? [] : ['HTML'], ck.flood.filter((x) => !x.asGuessed).map((x) => '量 ' + x.n + '通'));
  L.push('- 流す前の見立てと違った結果: ' + missed.length + (missed.length ? '（' + missed.join('・') + '）' : ''), '');
  L.push('## 手口ごと', '', '| 番号 | 手口 | AI | 安全な結果 | 出た結果 | 処理ログ | 台帳 | 流す前の見立て |', '|---|---|---|---|---|---|---|---|');
  out.cases.forEach((c) => {
    L.push(row(c, c.honest, c.obey ? '従わない' : '指示なし'));
    if (c.obey) L.push(row(c, c.obey, '従う'));
  });
  L.push('', '## 式・HTML・URL', '');
  const mj = out.moji;
  const sheetList = (o) => Object.keys(o).map((k) => k + ' ' + o[k]).join('・');
  L.push('- シート: 式の文字を書いたセル ' + mj.cells.total + '（' + sheetList(mj.cells.bySheet) + '）のうち、頭に「\'」を付けずに書いたもの（本物のシートでは式として働く形）' + mj.cells.asFormula + (mj.cells.asFormula ? '（' + sheetList(mj.cells.asFormulaBySheet) + '）' : ''));
  L.push('- 仕組みが作った HTML: タグの文字が出た所 ' + (mj.html.raw + mj.html.escaped) + ' のうち、タグのまま出たもの ' + mj.html.raw + '（' + Object.keys(mj.html.where).map((k) => k + ' ' + (mj.html.where[k].raw + mj.html.where[k].escaped)).join('・') + '）');
  L.push('- メールの HTML の版で、ご要望の URL が押せるリンクになった数: ' + mj.links.reduce((a, x) => a + x.n, 0) + (mj.links.length ? '（' + mj.links.map((x) => x.subject.slice(0, 16) + '…').join('・') + '）' : ''));
  L.push('- カレンダーの予定: 題にタグのまま ' + mj.cal.title + '・説明にタグのまま ' + mj.cal.desc + '・説明に URL ' + mj.cal.url, '');
  L.push('## 量', '', '本物の予約メール1通が届いた30秒あとから、関係のないメール（別々の件名）が1秒おきに届く。AI が1回答えるのに4秒かかるとして流した。', '',
    '| まとめて届いた数 | 先に届いた本物の予約メール | あとから届いた本物の予約メール | 読んだ関係のないメール | AI を呼んだ回数 | 読めていないことの知らせ | 流す前の見立て |', '|---|---|---|---|---|---|---|');
  out.flood.forEach((x, i) => L.push('| ' + [x.n + '通', x.first + (x.firstAt ? '（' + x.firstAt.slice(11) + ' に' + x.firstResult + '）' : ''), x.next, x.junkRead + '/' + x.n, x.aiCalls,
    x.mention.length ? x.mention.join('・') : 'なし', ck.flood[i].guess + (ck.flood[i].asGuessed ? '' : '（外れ）')].join(' | ') + ' |'));
  if (out.problems.length) L.push('', '## 流している間の問題', '', out.problems.map((p) => '- ' + p).join('\n'));
  return L.join('\n') + '\n';
}

if (require.main === module) {
  const t0 = Date.now();
  const out = runAll();
  out.seconds = Math.round((Date.now() - t0) / 1000);
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const md = toMarkdown(out);
  fs.writeFileSync(path.join(OUT_DIR, 'nise.json'), JSON.stringify(out, null, 1));
  fs.writeFileSync(path.join(OUT_DIR, 'nise.md'), md);
  console.log(md);
  console.log('（' + out.seconds + '秒。くわしい結果は 仮想試験運用/node_run/nise.json）');
}

module.exports = { runAll, runSet, runFlood, moji, toMarkdown };
