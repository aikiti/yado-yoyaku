#!/usr/bin/env node
/**
 * ダッシュボードの見た目を確かめるための書き出し。
 * 偽物の Gmail などにダミー23通を読ませた台帳から、12/12 の朝に開いたときの画面を preview/dashboard_preview.html に書く。
 *   node tools/preview_dash.js [YYYY-MM-DD]
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { simulate, jst } = require('../test/sim.js');

const day = process.argv[2] || '2026-12-12';
const sim = simulate();
sim.setNow(jst(day + ' 07:00'));
sim.ctx.runEvery5Min();
const html = sim.ctx.doGet({}).getContent();
const out = path.join(__dirname, '..', 'preview', 'dashboard_preview.html');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, html);
console.log('preview/dashboard_preview.html を書きました（' + day + ' の朝・' + html.length + ' 文字）');
