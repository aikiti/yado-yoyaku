/**
 * GAS に入れるのと同じ1ファイルを、GAS と同じく1つの入れ物（vm の文脈）に読み込む。
 * 入れ物には JavaScript の標準の機能と、渡した偽物（GmailApp など）しか入れない。
 * setTimeout・URL・TextEncoder・structuredClone などは GAS にないので、使っていれば落ちる。
 */
'use strict';
const vm = require('vm');
const { buildBundle } = require('../tools/bundle.js');

function loadGas(globals, opts) {
  const code = buildBundle(opts || {});
  const sandbox = Object.assign({ console: console }, globals || {});
  const ctx = vm.createContext(sandbox);
  vm.runInContext(code, ctx, { filename: 'yoyaku.js' });
  return ctx;
}

/** 文脈をまたいだ値を、ふつうの値にして比べられるようにする */
function plain(v) {
  return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
}

module.exports = { loadGas, plain };
