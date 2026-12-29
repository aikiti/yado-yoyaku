#!/usr/bin/env node
/**
 * 仮想試験運用のダミー（dummy/mails_kasou）を本物の Gemini で読み、答えを dummy/recorded_kasou/ に残す。
 * 仕組みと同じく1通を2回読む（設定「2回読んで見比べる」）。途中で止まっても、続きから読める（2回読めたものは飛ばす）。
 * 採点は残した答えで READS=recorded node 仮想試験運用/tools/run_sim.js（1日ずつ流して、台帳・カレンダー・一覧で正解と比べる）。
 *
 *   node 仮想試験運用/tools/live_read.js [--runs 2] [--delay 1500] [--model gemini-3.5-flash-lite]
 *   SET=kasou3 node 仮想試験運用/tools/live_read.js   … 3か月分（dummy/mails_kasou3 → dummy/recorded_kasou3/）
 *   SET=watasu node 仮想試験運用/tools/live_read.js   … この一式に入れていない3か月分（dummy/mails_watasu → dummy/recorded_watasu/。12/15 に読む）
 *   SET=watasu node 仮想試験運用/tools/live_read.js --count
 *       読む前の見積もり（12/12）。キーを読まず、ネットにもつながない。AI に渡す文を全部作ってみて（作れないメールがあれば止まる）、
 *       通数・呼ぶ回数・1日500回（無料枠）なら何日か・もう録ってある通数を出す。
 * 仕組みが読まないメール（answers の正解が「読まない」。入れた時刻の24時間より前のメール）は読まない（採点の流しでも AI を呼ばないため）。
 *
 * API キーは ~/.config/yoyaku-shisaku/gemini_api_key（リポジトリの外）。キーは画面にもファイルにも書き出さない。
 * 記録には読んだメールの本文の指紋（bodySha256。sha256）も書く（12/9）。流す道具（run_sim.js）は、指紋が今のメールと違う記録で止まる
 * （録った答えはファイル名で引くので、メールを書き換えたら読み直す。指紋が今のメールと違う記録は、もう一度動かせば読み直して上書きする。12/12）。
 */
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const { loadGas, plain } = require(path.join(ROOT, 'test', 'load_gas.js'));
const { readDummyMails } = require(path.join(ROOT, 'tools', 'bundle.js'));

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i < 0 ? def : process.argv[i + 1];
}
const RUNS = Number(arg('runs', 2));
const DELAY = Number(arg('delay', 1500));
const MODEL = arg('model', 'gemini-3.5-flash-lite');
// SET で組を変えられる（3か月分は SET=kasou3）
const SET = process.env.SET || 'kasou';
const OUT = path.join(ROOT, 'dummy', 'recorded_' + SET);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 本文の指紋（run_sim.js と同じ作り方。tools/bundle.js の readDummyMails が返す本文の sha256）
const bodySha256 = (body) => crypto.createHash('sha256').update(String(body)).digest('hex');

function apiKey() {
  const f = path.join(os.homedir(), '.config', 'yoyaku-shisaku', 'gemini_api_key');
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim() : null;
}

async function callOnce(ctx, key, prompt, schema) {
  const body = plain(ctx.YSchema.buildRequest(MODEL, prompt, schema, 'minimal'));
  for (let attempt = 0; attempt < 5; attempt++) {
    let code = 0, text = '';
    try {
      const res = await fetch(ctx.YSchema.ENDPOINT, {
        method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, plain(ctx.YSchema.headers(key))),
        body: JSON.stringify(body), signal: AbortSignal.timeout(90000)
      });
      code = res.status;
      text = await res.text();
    } catch (e) { code = 0; text = String(e.message); }
    const parsed = code === 0 ? { ok: false, error: 'network', message: text, retry: true } : plain(ctx.YSchema.parseResponse(code, text));
    if (parsed.ok || !parsed.retry) return { parsed, code };
    await sleep([5000, 15000, 40000, 60000][attempt] || 60000);
  }
  return { parsed: { ok: false, error: 'retry', message: 'やり直しても読めなかった' }, code: 0 };
}

// answers の正解が「読まない」のメール（仕組みが読まないので、録らなくてよい）
function unreadFiles() {
  const f = path.join(ROOT, 'dummy', 'answers_' + SET + '.json');
  if (!fs.existsSync(f)) return new Set();
  return new Set((JSON.parse(fs.readFileSync(f, 'utf8')).mails || []).filter((a) => a.expect === '読まない').map((a) => a.file));
}
function promptOf(ctx, rooms, m) {
  const html = /html/i.test(m.contentType);
  const body = ctx.YSchema.chooseBody(html ? '' : m.body, html ? m.body : '');
  const mail = { id: m.file, subject: m.subject, from: m.from, body: ctx.YSchema.maskBody(body), receivedAt: m.date, receivedYmd: m.date.slice(0, 10) };
  return ctx.YSchema.buildPrompt(mail, rooms, { innName: '見本の宿', officialFormIsBooking: true });
}

/** --count: 読む前の見積もり（キーもネットも使わない） */
function count() {
  const ctx = loadGas({});
  const rooms = ctx.YSheets.ROOM_DEFAULTS.map((r) => ({ id: r[0], name: r[1], aliases: r[2], capacity: r[3] }));
  const skip = unreadFiles();
  const all = readDummyMails(SET);
  const mails = all.filter((m) => !skip.has(m.file));
  let chars = 0, done = 0, stale = 0;
  mails.forEach((m) => {
    chars += String(promptOf(ctx, rooms, m)).length;
    const file = path.join(OUT, m.file.replace(/\.txt$/, '.json'));
    if (!fs.existsSync(file)) return;
    const r = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (r.bodySha256 && r.bodySha256 !== bodySha256(m.body)) stale += 1;
    else if (r.runs.length >= RUNS) done += 1;
  });
  const left = mails.length - done;
  console.log('組 ' + SET + '（dummy/mails_' + SET + '）: メール ' + all.length + '通・仕組みが読まないメール ' + skip.size + '通・読むメール ' + mails.length + '通');
  console.log('呼ぶ回数 ' + mails.length + '通 × ' + RUNS + '回 = ' + mails.length * RUNS + '回・AI に渡す文 合わせて約' + Math.round(chars / 1000) + '千字（1通あたり約' + Math.round(chars / Math.max(1, mails.length)) + '字）');
  console.log('録ってある ' + done + '通・本文が変わって録り直す ' + stale + '通（読むときに上書きする）・残り ' + left + '通 = ' + left * RUNS + '回');
  console.log('無料枠（1日500回。日本時間 17:00 に戻る）なら ' + Math.ceil(left * RUNS / 500) + '日分（ほかで呼ばない日なら）。途中で止まっても、もう一度動かせば続きから読む');
}

async function main() {
  if (process.argv.indexOf('--count') >= 0) { count(); return; }
  const key = apiKey();
  if (!key) { console.error('API キーがありません'); process.exit(2); }
  const ctx = loadGas({});
  const rooms = ctx.YSheets.ROOM_DEFAULTS.map((r) => ({ id: r[0], name: r[1], aliases: r[2], capacity: r[3] }));
  const schema = plain(ctx.YSchema.schema(rooms.map((r) => r.id)));
  fs.mkdirSync(OUT, { recursive: true });
  // --reverse: 後ろから読む（前から読む回と同時に動かすと、待ち時間が半分になる。読めた物は飛ばすので、まん中で出会って終わる）
  const skip = unreadFiles();
  const mails = readDummyMails(SET).filter((m) => !skip.has(m.file));
  if (process.argv.indexOf('--reverse') >= 0) mails.reverse();
  let calls = 0, tokIn = 0, tokOut = 0, fails = 0;
  const t0 = Date.now();
  for (const m of mails) {
    const file = path.join(OUT, m.file.replace(/\.txt$/, '.json'));
    if (fs.existsSync(file)) {
      // 録ってあって、本文の指紋が今のメールと同じ（指紋のない古い記録も）なら飛ばす。指紋が違う記録（メールを書き換えた）は読み直して上書きする（12/12 の見直し。
      // 前は回数だけを見て飛ばしたので、--count が「録り直す」と出しても読み直されず、run_sim.js はその記録で止まったままだった）
      const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (rec.runs.length >= RUNS && (!rec.bodySha256 || rec.bodySha256 === bodySha256(m.body))) continue;
    }
    const prompt = promptOf(ctx, rooms, m);
    const runs = [];
    for (let i = 0; i < RUNS; i++) {
      const { parsed, code } = await callOnce(ctx, key, prompt, schema);
      calls++;
      if (!parsed.ok) {
        fails++;
        console.log(m.file + ' #' + (i + 1) + ' 読めなかった ' + code + ' ' + parsed.message);
        if (parsed.stop || fails >= 5) { console.error('止めます（続きはもう一度動かせば読めます）'); process.exit(3); }
        await sleep(DELAY);
        continue;
      }
      tokIn += parsed.usage.input; tokOut += parsed.usage.output + parsed.usage.thought;
      runs.push({ data: parsed.data, usage: parsed.usage });
      await sleep(DELAY);
    }
    if (runs.length === RUNS) fs.writeFileSync(file, JSON.stringify({ file: m.file, model: MODEL, recordedAt: new Date().toISOString(), bodySha256: bodySha256(m.body), runs }, null, 1));
    process.stdout.write('.');
  }
  const min = Math.round((Date.now() - t0) / 60000);
  // 2026-11-17 に公式ページで確かめた有料枠の料金（100万トークンあたり。入力 0.30・出力 2.50 ドル）
  const usd = (tokIn * 0.30 + tokOut * 2.50) / 1e6;
  console.log('\n読んだ回数 ' + calls + '・読めなかった ' + fails + '・かかった時間 約' + min + '分・トークン 入力 ' + tokIn + '／出力 ' + tokOut + '・有料枠の値段なら約 $' + usd.toFixed(3));
}
main().catch((e) => { console.error(e); process.exit(1); });
