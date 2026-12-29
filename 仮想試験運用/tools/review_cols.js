/**
 * 「要確認」シートの読み方と、宿の方の役の打ち方（仮想試験運用の道具が使う）。
 *
 * 12/3 に見出しを変えた: 部屋番号 → 部屋（名前で入れる）／済み → 登録せずに片づける／結果 → アプリ反映状況（アプリだけが書く）。
 * 12/2〜12/4 の試しの環境は前の版のまま動いているので、道具は前の見出しと新しい見出しの両方を読めるようにする。
 * 片づいたかどうかの見方は、仕組み（src/）の関数を使わず、ここで別に決める（採点を仕組みから切り離すため）。
 */
'use strict';

const truthy = (v) => v === true || String(v).toUpperCase() === 'TRUE';

/** 新しい見出しか。head は見出しの並びか、{見出し: 値} の1行 */
function isNew(head) {
  const list = Array.isArray(head) ? head : Object.keys(head || {});
  return list.indexOf('アプリ反映状況') >= 0;
}
/** 片づいた行か（台帳に入った・人が登録せずに片づけた・アプリが片づけた） */
function done(r) {
  return isNew(r) ? /^(done|skip|closed):/.test(String(r['アプリの控え'] || '')) : truthy(r['済み']);
}
/** 台帳に入った行か */
function applied(r) {
  return isNew(r) ? /^done:/.test(String(r['アプリの控え'] || '')) : truthy(r['済み']) && /登録しました/.test(String(r['結果'] || ''));
}
/** まだ人を待っている行か（✓を付けて、アプリがまだ読んでいない行は入れない） */
function waiting(r) {
  return !done(r) && !truthy(r['これで登録']) && !(isNew(r) && truthy(r['登録せずに片づける']));
}
/** 画面の一言（前は「結果」、今は「アプリ反映状況」） */
function note(r) { return String((isNew(r) ? r['アプリ反映状況'] : r['結果']) || ''); }
/** 部屋の欄の見出し */
function roomHead(head) { return isNew(head) ? '部屋' : '部屋番号'; }

// 宿の方の役の打ち方。1件ごとに順に変える。正しい名前だけにせず、番号・数字の書き方の違い・全角も混ぜる
const HOW = [
  (id, name) => name,
  (id, name) => name.replace('Ⅰ', '1').replace('Ⅱ', '2'),
  (id) => id,
  (id, name) => name.replace('Ⅰ', '①').replace('Ⅱ', '②'),
  (id) => id.replace('R', 'ｒ').replace(/\d/, (d) => String.fromCharCode(d.charCodeAt(0) + 0xfee0)),
  (id, name) => ' ' + name.replace('Ⅰ', '一').replace('Ⅱ', '二') + ' '
];
const JOIN = ['・', '、', ' ', '／'];
/** 部屋の欄に打つ文。ids は ['R5','R6']、names は {R5: 'しおⅠ'}、n は何件目か */
function typeRooms(ids, names, n) {
  const k = n || 0;
  return ids.map((id) => HOW[k % HOW.length](id, names[id] || id)).join(JOIN[k % JOIN.length]);
}

/**
 * 正解の直し方（{見出し: 値}。部屋は前の見出し「部屋番号」に R5・R6 の形）を、いまの見出しに合わせる。
 * 新しい見出しなら、部屋は名前で打つ
 */
function toSheet(head, set, names, n) {
  const out = Object.assign({}, set);
  if (isNew(head) && out['部屋番号'] !== undefined) {
    out['部屋'] = typeRooms(String(out['部屋番号']).split('・'), names, n);
    delete out['部屋番号'];
  }
  return out;
}

module.exports = { truthy, isNew, done, applied, waiting, note, roomHead, typeRooms, toSheet };
