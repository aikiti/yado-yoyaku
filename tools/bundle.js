#!/usr/bin/env node
/**
 * src/ のファイルを決まった順につなぎ、GAS に入れる1ファイル（dist/yoyaku.js）を作る。
 * テスト（test/load_gas.js）も同じ関数で同じ1ファイルを作って読むので、GAS とテストで中身が変わらない。
 *
 *   node tools/bundle.js               … 宿の方に渡す形（ダミーメールなし）
 *   node tools/bundle.js --with-dummy  … 試作用（試し用のメニューでダミーメールを送れる）
 *   node tools/bundle.js --with-dummy=kasou … 試作用。dummy/mails_<組>/ のダミーメールを入れる
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const ORDER = [
  'core_dates.js', 'core_rooms.js', 'core_review.js', 'core_schema.js', 'core_check.js', 'core_ledger.js', 'core_flow.js',
  'core_views.js', 'core_clean.js', 'core_reports.js', 'core_dash.js', 'core_dash_html.js', 'core_print.js', 'core_match.js', 'core_sales.js', 'core_backup.js', 'core_watch.js', 'core_count.js',
  'gas_sheets.js', 'gas_gmail.js', 'gas_gemini.js', 'gas_calendar.js', 'gas_form.js', 'gas_report.js', 'gas_sales.js', 'gas_dash.js', 'gas_match.js', 'gas_backup.js', 'gas_main.js'
];

/** dummy/mails/*.txt を読む（見出し行・空行・本文）。set を渡すと dummy/mails_<set>/ を読む */
function readDummyMails(set) {
  const dir = path.join(ROOT, 'dummy', set ? 'mails_' + set : 'mails');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.txt')).sort().map((file) => {
    const raw = fs.readFileSync(path.join(dir, file), 'utf8').replace(/\r\n/g, '\n');
    const cut = raw.indexOf('\n\n');
    const head = cut >= 0 ? raw.slice(0, cut) : raw;
    const body = cut >= 0 ? raw.slice(cut + 2) : '';
    const h = {};
    head.split('\n').forEach((line) => {
      const i = line.indexOf(':');
      if (i > 0) h[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
    });
    return {
      file,
      from: h.from || '',
      to: h.to || '',
      date: h.date || '',
      subject: h.subject || '',
      contentType: h['content-type'] || 'text/plain',
      body
    };
  });
}

function buildBundle(opts) {
  opts = opts || {};
  let out = '// このファイルは tools/bundle.js が作ります。直すときは src/ を直して作り直してください。\n';
  out += '// 予約の仕組み　提供: aikichi-dx（https://aikichi-dx.com）　Copyright (c) 2026 aikichi-dx　MIT ライセンス\n';
  for (const f of ORDER) {
    out += '\n// ===== ' + f + ' =====\n' + fs.readFileSync(path.join(ROOT, 'src', f), 'utf8') + '\n';
  }
  if (opts.withDummy) {
    out += '\n// ===== ダミーメール（試作用。宿の方に渡す形には入れない） =====\n';
    out += 'var YDummyMails = ' + JSON.stringify(readDummyMails(opts.dummySet), null, 1) + ';\n';
  }
  return out;
}

if (require.main === module) {
  const arg = process.argv.find((a) => a === '--with-dummy' || a.indexOf('--with-dummy=') === 0);
  const withDummy = !!arg;
  const dummySet = arg && arg.indexOf('=') > 0 ? arg.slice(arg.indexOf('=') + 1) : '';
  if (dummySet && !fs.existsSync(path.join(ROOT, 'dummy', 'mails_' + dummySet))) {
    console.error('dummy/mails_' + dummySet + ' がありません');
    process.exit(1);
  }
  const code = buildBundle({ withDummy, dummySet });
  const dist = path.join(ROOT, 'dist');
  fs.mkdirSync(dist, { recursive: true });
  fs.writeFileSync(path.join(dist, 'yoyaku.js'), code);
  fs.copyFileSync(path.join(ROOT, 'appsscript.json'), path.join(dist, 'appsscript.json'));
  console.log('dist/yoyaku.js を作りました（' + code.length + ' 文字' + (withDummy ? '・ダミーメール入り' + (dummySet ? '（' + dummySet + '）' : '') : '') + '）');
}

module.exports = { buildBundle, readDummyMails, ORDER, ROOT };
