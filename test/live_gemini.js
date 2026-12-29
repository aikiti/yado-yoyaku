#!/usr/bin/env node
/**
 * 本物の Gemini でダミーメールを読み、正解表（dummy/answers.json）と比べる。手で実行する（ネットにつなぐ）。
 *
 *   node test/live_gemini.js                                   … 3.5 Flash-Lite で24通を5回ずつ
 *   node test/live_gemini.js --models gemini-3.5-flash-lite,gemini-3.8-flash --runs 5
 *   node test/live_gemini.js --only 01,13 --runs 1             … 一部だけ
 *   node test/live_gemini.js --record                          … 1つ目のモデルの答えを dummy/recorded/ に残す
 *
 * API キーは環境変数 GEMINI_API_KEY か、~/.config/yoyaku-shisaku/gemini_api_key（リポジトリの外）から読む。
 * キーは画面にもファイルにも書き出さない。
 * 結果の表は dummy/live/ に Markdown で残す。
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadGas, plain } = require('./load_gas.js');
const { readDummyMails, ROOT } = require('../tools/bundle.js');

// 2026-11-17 に https://aistudio.google.com/docs/pricing で確かめた有料枠の料金（100万トークンあたり・ドル）。出力は考える分を含む
const PRICES = {
  'gemini-3.5-flash-lite': { input: 0.30, output: 2.50, note: '' },
  'gemini-3.8-flash': { input: 0.75, output: 3.75, note: '12/31 まで。1/1 から入力 1.50・出力 7.50' }
};

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  if (i < 0) return def;
  const v = process.argv[i + 1];
  return v === undefined || v.startsWith('--') ? true : v;
}

function apiKey() {
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY.trim();
  const f = path.join(os.homedir(), '.config', 'yoyaku-shisaku', 'gemini_api_key');
  if (fs.existsSync(f)) return fs.readFileSync(f, 'utf8').trim();
  return null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function callOnce(ctx, key, model, prompt, schema) {
  const body = plain(ctx.YSchema.buildRequest(model, prompt, schema, 'minimal'));
  for (let attempt = 0; attempt < 4; attempt++) {
    let code = 0, text = '';
    try {
      const res = await fetch(ctx.YSchema.ENDPOINT, {
        method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/json' }, plain(ctx.YSchema.headers(key))),
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(90000)
      });
      code = res.status;
      text = await res.text();
    } catch (e) {
      code = 0;
      text = String(e.message);
    }
    const parsed = code === 0 ? { ok: false, error: 'network', message: text, retry: true } : plain(ctx.YSchema.parseResponse(code, text));
    if (parsed.ok || !parsed.retry) return { parsed, code, head: parsed.ok ? '' : text.slice(0, 400) };
    await sleep([5000, 15000, 40000][attempt] || 40000);
  }
  return { parsed: { ok: false, error: 'retry', message: 'やり直しても読めなかった' }, code: 0, head: '' };
}

function expectedStatus(ans) {
  if (ans.expect === '対象外') return 'ignore';
  if (ans.expect === '要確認') return ans.kind === 'change' ? 'ok' : 'review';
  return 'ok';
}

function compare(ans, r) {
  const b = r.booking || {};
  const diffs = [];
  if (r.status === 'ignore') {
    if (ans.kind !== 'not_booking') diffs.push('種類');
    return diffs;
  }
  if (r.kind !== ans.kind) diffs.push('種類(' + r.kind + ')');
  const nums = (b.numbers || []).map((n) => n.toUpperCase()).sort().join(',');
  if ((ans.booking_numbers || []).length && nums !== ans.booking_numbers.map((n) => n.toUpperCase()).sort().join(',')) diffs.push('予約番号(' + nums + ')');
  if (ans.checkin && b.checkin !== ans.checkin) diffs.push('チェックイン(' + b.checkin + ')');
  if (ans.checkout && b.checkout !== ans.checkout) diffs.push('チェックアウト(' + b.checkout + ')');
  const rooms = (b.rooms || []).map((x) => x.id || '-').sort().join(',');
  const want = (ans.rooms || []).map((x) => x.id || '-').sort().join(',');
  if (want && rooms !== want) diffs.push('部屋(' + rooms + ')');
  return diffs;
}

function soft(ans, r) {
  const b = r.booking || {};
  const d = [];
  if (r.status === 'ignore') return d;
  if (ans.guest_name && String(b.guest || '').replace(/\s/g, '') !== ans.guest_name.replace(/\s/g, '')) d.push('氏名');
  if (ans.adults !== null && ans.adults !== undefined && b.adults !== ans.adults) d.push('大人');
  if (ans.children !== null && ans.children !== undefined && (b.children || 0) !== ans.children) d.push('子ども');
  const bf = { yes: 'あり', no: 'なし', unknown: '?' }[ans.breakfast];
  if (bf && bf !== '?' && b.breakfast !== bf) d.push('朝食');
  if (ans.amount && b.amount !== ans.amount) d.push('金額');
  return d;
}

async function main() {
  const key = apiKey();
  if (!key) {
    console.error('API キーがありません。~/.config/yoyaku-shisaku/gemini_api_key に1行で保存してください。');
    process.exit(2);
  }
  const models = String(arg('models', 'gemini-3.5-flash-lite')).split(',').map((s) => s.trim()).filter(Boolean);
  const runs = Number(arg('runs', 5)) || 5;
  const only = arg('only', null);
  const record = !!arg('record', false);
  const delay = Number(arg('delay', 1500));
  const ctx = loadGas({});
  const rooms = ctx.YSheets.ROOM_DEFAULTS.map((r) => ({ id: r[0], name: r[1], aliases: r[2], capacity: r[3], color: r[4], order: r[5] }));
  const checkCtx = { rooms, roomIndex: ctx.YRooms.buildIndex(rooms), defaultCheckinTime: '15:00' };
  const answers = JSON.parse(fs.readFileSync(path.join(ROOT, 'dummy', 'answers.json'), 'utf8'));
  let mails = readDummyMails();
  if (only) {
    const pre = String(only).split(',').map((s) => s.trim());
    mails = mails.filter((m) => pre.some((p) => m.file.startsWith(p)));
  }
  const schema = plain(ctx.YSchema.schema(rooms.map((r) => r.id)));
  const outDir = path.join(ROOT, 'dummy', 'live');
  fs.mkdirSync(outDir, { recursive: true });
  fs.mkdirSync(path.join(ROOT, 'dummy', 'recorded'), { recursive: true });
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16);
  const lines = ['# 本物の Gemini での読み取りの試し（' + stamp + '）', '', '- ダミーメール ' + mails.length + '通 × ' + runs + '回。正解表は dummy/answers.json', ''];

  for (const model of models) {
    console.log('== ' + model);
    const rows = [];
    let tokIn = 0, tokOut = 0, calls = 0, wrong = 0, okAuto = 0, wantAuto = 0, stableAll = 0, statusHit = 0, statusAll = 0, pairsDiff = 0, pairs = 0;
    const softMiss = {};
    for (const m of mails) {
      const ans = answers.find((a) => a.file === m.file);
      const html = /html/i.test(m.contentType);
      const body = ctx.YSchema.chooseBody(html ? '' : m.body, html ? m.body : '');
      const mail = { id: m.file, subject: m.subject, from: m.from, body: ctx.YSchema.maskBody(body), receivedAt: m.date, receivedYmd: m.date.slice(0, 10) };
      const prompt = ctx.YSchema.buildPrompt(mail, rooms, { innName: 'いなか宿 こもれび', officialFormIsBooking: true });
      const results = [];
      const recorded = [];
      for (let i = 0; i < runs; i++) {
        const { parsed, code, head } = await callOnce(ctx, key, model, prompt, schema);
        calls++;
        if (!parsed.ok) {
          results.push({ status: 'error', error: parsed.error + ' ' + (parsed.message || '') + ' ' + head });
          console.log('  ' + m.file + ' #' + (i + 1) + ' エラー ' + code + ' ' + parsed.message);
          if (parsed.stop) { console.error('止めます: ' + parsed.message + ' ' + head); process.exit(3); }
          await sleep(delay);
          continue;
        }
        tokIn += parsed.usage.input;
        tokOut += parsed.usage.output + parsed.usage.thought;
        const r = plain(ctx.YCheck.interpret(ctx.YSchema.sanitize(parsed.data, rooms.map((x) => x.id)), mail, checkCtx));
        results.push(r);
        recorded.push({ data: parsed.data, usage: parsed.usage });
        await sleep(delay);
      }
      const want = expectedStatus(ans);
      const keys = results.map((r) => (r.status === 'error' ? 'error' : ctx.YCheck.blockingKey(r)));
      const stable = keys.every((k) => k === keys[0]);
      if (stable) stableAll++;
      for (let i = 0; i + 1 < results.length; i += 2) { pairs++; if (keys[i] !== keys[i + 1]) pairsDiff++; }
      let wrongHere = 0, autoHere = 0, hitHere = 0;
      results.forEach((r) => {
        if (r.status === 'error') return;
        statusAll++;
        if (r.status === want) { statusHit++; hitHere++; }
        if (r.status === 'ok') {
          const d = compare(ans, r);
          if (d.length) { wrong++; wrongHere++; }
          soft(ans, r).forEach((f) => { softMiss[f] = (softMiss[f] || 0) + 1; });
          if (want === 'ok') autoHere++;
        }
      });
      if (want === 'ok') { wantAuto += results.length; okAuto += autoHere; }
      const first = results.find((r) => r.status !== 'error') || {};
      const note = first.status === 'review' ? (first.reasons || []).join(' ／ ').slice(0, 80) : first.status === 'ok' ? compare(ans, first).join('・') : '';
      rows.push('| ' + m.file + ' | ' + ans.expect + ' | ' + hitHere + '/' + results.length + ' | ' + (stable ? '揃った' : '揺れた') + ' | ' + wrongHere + ' | ' + note.replace(/\|/g, '／') + ' |');
      console.log('  ' + m.file + ' 狙いどおり ' + hitHere + '/' + results.length + (stable ? '' : '（揺れた）') + (wrongHere ? ' 誤登録 ' + wrongHere : ''));
      if (record && model === models[0] && recorded.length) {
        fs.writeFileSync(path.join(ROOT, 'dummy', 'recorded', m.file.replace(/\.txt$/, '.json')),
          JSON.stringify({ file: m.file, model, recordedAt: stamp, runs: recorded }, null, 1));
      }
    }
    const price = PRICES[model];
    const perCall = calls ? { input: tokIn / calls, output: tokOut / calls } : { input: 0, output: 0 };
    const monthly = price ? (150 * 2) * (perCall.input * price.input + perCall.output * price.output) / 1e6 : null;
    lines.push('## ' + model, '');
    lines.push('- 誤登録（日付・部屋・予約番号・種類が正解と違うのに自動で入る）: **' + wrong + '件**');
    lines.push('- 狙いどおりの判断（自動で入れる・【要確認】・対象外）: ' + statusHit + '/' + statusAll);
    lines.push('- 読めるはずの通知が自動で入った割合: ' + okAuto + '/' + wantAuto);
    lines.push('- 5回とも同じ答えだったメール: ' + stableAll + '/' + mails.length + '（2回読みで食い違った組: ' + pairsDiff + '/' + pairs + '）');
    lines.push('- 止めない項目の読み違い（回数）: ' + (Object.keys(softMiss).length ? Object.keys(softMiss).map((k) => k + ' ' + softMiss[k]).join('・') : 'なし'));
    lines.push('- トークン（1回あたりの平均）: 入力 ' + Math.round(perCall.input) + '・出力 ' + Math.round(perCall.output) + '（考える分を含む）');
    if (monthly !== null) {
      lines.push('- 月の費用の目安: 月150通を2回ずつ読むと **約 $' + monthly.toFixed(2) + '**（料金は 2026-11-17 の公式ページ' + (price.note ? '。' + price.note : '') + '）');
    }
    lines.push('', '| メール | 正解 | 狙いどおり | 5回の揃い | 誤登録 | 1回目の判断の理由・違い |', '|---|---|---|---|---|---|');
    lines.push.apply(lines, rows);
    lines.push('');
  }
  const file = path.join(outDir, 'live_' + stamp + '.md');
  fs.writeFileSync(file, lines.join('\n'));
  console.log('\n結果: ' + path.relative(ROOT, file));
}

main().catch((e) => { console.error(e); process.exit(1); });
