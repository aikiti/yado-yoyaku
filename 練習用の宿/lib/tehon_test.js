'use strict';
/**
 * 練習用の宿の場面が、手引き（docs/AIに渡す手引き.md）のとおりの手で直るか。
 * 手は 練習用の宿/手本/ にある。コードを直したときに、手引きに書いた手がまだ効くかをここで見る。
 * 場面を分けて並べて回すため、test/renshuu_1.test.js 〜 renshuu_4.test.js から呼ぶ。
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const yado = require('../yado.js');

const ROOT = path.join(__dirname, '..');
const bad = (y, list) => yado.grade(y, list).filter((x) => !x.ok).map((x) => x.name + (x.note ? '（' + x.note + '）' : ''));

/** 場面を of 組に分けた、n 組目（1から）を回す */
module.exports = function (n, of) {
  fs.readdirSync(path.join(ROOT, 'scenes')).filter((x) => /^\d\d_/.test(x)).sort().forEach((name) => {
    const no = Number(name.slice(0, 2)), f = path.join(ROOT, '手本', name.slice(0, 2) + '.json');
    if (no % of !== n % of || !fs.existsSync(f)) return;
    test('練習用の宿 ' + name + ': 手引きのとおりの手で直る', () => {
      yado.open(path.join(ROOT, 'scenes', name));
      const list = JSON.parse(fs.readFileSync(f, 'utf8')).map((o) => ({ cmd: o[0], args: o.slice(1) }));
      assert.deepEqual(bad(yado.build(list), list), []);
    });
    test('練習用の宿 ' + name + ': 何もしなければ直らない', () => {
      yado.open(path.join(ROOT, 'scenes', name));
      const y = yado.build([]);
      assert.ok(bad(y, []).length > 0);
    });
  });
};
