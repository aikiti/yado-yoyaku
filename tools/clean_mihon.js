#!/usr/bin/env node
/**
 * 清掃用のシートの見本（ダミー・2週間分）の中身を JSON に書き出す。Excel にするのは tools/clean_mihon_xlsx.py。
 *
 *   node tools/clean_mihon.js <書き出す先.json>
 *   python3 -I tools/clean_mihon_xlsx.py <書き出した.json> <見本.xlsx>
 *
 * 中身は GAS に入れるのと同じ1ファイル（src/core_clean.js の YClean.build）で作る。台帳は架空（tools/clean_mihon_rows.js）。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { loadGas, plain } = require(path.join(__dirname, '..', 'test', 'load_gas.js'));
const mihon = require('./clean_mihon_rows.js');

const out = process.argv[2];
if (!out) {
  console.error('書き出す先の .json を指定してください');
  process.exit(1);
}
const core = loadGas({});
const model = plain(core.YClean.build(mihon.ROWS, mihon.roomsFrom(core), mihon.TODAY, { checkinTime: '15:00' }));
fs.writeFileSync(out, JSON.stringify({ today: mihon.TODAY, name: model.name, values: model.values, numberCols: model.numberCols }, null, 1));
console.log(model.name + ': 見出しと ' + (model.values.length - 1) + ' 行・' + model.values[0].length + ' 列 → ' + out);
