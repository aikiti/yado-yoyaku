#!/usr/bin/env node
/**
 * テストを、東京時間と世界標準時の両方で回す（日付の数え方がタイムゾーンに左右されないことを確かめる）。
 *   node tools/run_tests.js
 *   READS=recorded node tools/run_tests.js   … 本物の Gemini の答え（dummy/recorded/）で通しのテストも回す
 */
'use strict';
const { spawnSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..');
const files = fs.readdirSync(path.join(ROOT, 'test')).filter((f) => f.endsWith('.test.js')).map((f) => path.join('test', f));
let failed = false;
for (const tz of ['Asia/Tokyo', 'UTC']) {
  console.log('TZ=' + tz + ' で回しています（1〜3分。終わるまで何も出ません）');
  const r = spawnSync(process.execPath, ['--test', '--test-reporter=spec'].concat(files), {
    cwd: ROOT, env: Object.assign({}, process.env, { TZ: tz }), encoding: 'utf8'
  });
  const out = (r.stdout || '') + (r.stderr || '');
  const sum = out.split('\n').filter((l) => /^ℹ (tests|pass|fail)/.test(l)).join(' ／ ');
  console.log('TZ=' + tz + ': ' + sum);
  if (r.status !== 0) {
    failed = true;
    console.log(out.split('\n').filter((l) => /✖|Error|expected|actual/.test(l)).slice(0, 40).join('\n'));
  }
}
process.exit(failed ? 1 : 0);
