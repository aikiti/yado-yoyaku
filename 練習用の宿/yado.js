#!/usr/bin/env node
/**
 * 練習用の宿を触る道具。使い方は「node yado.js <場面のフォルダ> 使い方」。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { Yado, jst, fmt, fmtD, cellText, colL, a1, MIN, HOUR, DAY, LABEL, OWNER } = require('./lib/yado_lib.js');
const { buildBundle } = require('../tools/bundle.js');

const HELP = `できること（全部、画面で人がすることと同じ）
  画面                                いまの日時・シートの名前・届いた知らせの数
  メール [件数]                        受信トレイの一覧（新しい順。番号・日時・差出人・宛先・件名・ラベル）
  メールを読む <番号>                   メールの中身
  ラベルを付ける <番号> <ラベル>         メール1通に手でラベルを付ける（外すときは「ラベルを外す」）
  フィルタ                             Gmail のフィルタの一覧
  フィルタを作る from=… to=… subject=… has=… [既存にも]   「予約通知」のラベルを付けるフィルタを作る（使う欄だけ書く。「既存にも」は「一致するスレッドにもフィルタを適用する」。本物の画面では「フィルタを作成」を2回押す。1回目のあとの画面で、はじめて「ラベルを付ける」が出る）
  フィルタを消す <番号>
  シート                               シートの名前の一覧
  シートを見る <名前> [行 2-20]          シートの中身
  セルに書く <名前> <番地> <値>          例: セルに書く 部屋 C2 "暁棟、Akatsuki"
  行を足す <名前> '["値1","値2",…]'     いちばん下の空いた行に書く
  行を消す <名前> <行>
  列を足す <名前> <列> <見出し>           その列の左に1列入れて、1行目に見出しを書く（中身は「セルに書く」で）。いちばん右の列の次を言えば「右に 1 列挿入」と同じ（見出しは書かなくてよい）
  列を写す <名前> <元の列> <先の列>       列を丸ごとコピーして、先の列に貼る（先に字があれば上書きになる。まだない列には貼れない）
  列を消す <名前> <列>
  シートを足す <名前>                   左下の「＋」で新しいシートを足して、名前を付ける
  シートを消す <名前>
  メニュー                             メニュー「予約の仕組み」の中身
  メニューを押す "<名前>" [--答え "…"]…   押す。ウィンドウで聞かれることへの答えは --答え で先に書いておく（出た順に使う。「はい」「いいえ」「OK」か、入れる字）
  待つ <5分|30分|3時間|次の朝|2日>       時間を進める（自動の回も動く）
  知らせ [件数]                         仕組みから届いたメール（新しい順）
  知らせを読む <番号>
  カレンダー <予約|空き> <YYYY-MM-DD> [日数]
  ダッシュボード                        画面の文字
  フォーム                             予約フォームのアドレス・問い・選択肢
  フォームで送る '{"種類":"新規",…}' [送る人のアドレス]   （アドレスを書かなければ、予約用のアカウントから送る）
  フォームの問いを直す <いまの題> <新しい題>／フォームの問いを足す <題>／フォームの問いを消す <題>
  ドライブ                             ドライブのフォルダとファイル
  ドライブに入れる <フォルダの名前> <ファイルの場所>
  コードを写す <書き出す場所>             Apps Script の画面のコードを全部選んでコピーし、ファイルにする
  コードを貼り替える <ファイルの場所>       Apps Script の画面のコードを全部消して、ファイルの中身を貼り、保存する
  コードに字を足す "<探す字>" "<貼る字>"   Apps Script の画面で「探す字」を探し、そのすぐ後ろに「貼る字」を貼って、保存する
  コードの一部を直す <前の字のファイル> <後の字のファイル>   Apps Script の画面で、前の字を探して後の字に直し、保存する（前の字がちょうど1か所のときだけ）
  実行数 [件数]                         自動で動いた回と、押した回の結果（新しい順）
  元に戻す                             さっきの手を1つ取り消す（Ctrl+Z のように）
  はじめから                           打った手を全部消して、場面のはじめに戻す
  採点                                 場面の答えと照らして ○ と ✕ を出す（終わってから使う）
  宿の人に聞く "<聞きたいこと>"          画面では分からないことを、宿の人に聞く
`;

let dir = '', scene = {}, ops = [];
/** 場面のフォルダを開く。返り値: 場面 */
function open(sceneDir) { dir = path.resolve(sceneDir); scene = require(path.join(dir, 'scene.js')); ops = []; return scene; }

/** はじめからやり直して、list の手を全部当てた形を作る */
function build(list) {
  ops = list;
  const y = new Yado(scene);
  y.debug = !!process.env.DEBUG_YADO;
  y.loadCode(scene.code ? fs.readFileSync(path.resolve(dir, scene.code), 'utf8') : buildBundle({}));
  y.answers = ['test-key'];
  y.ctx.setupAll();
  y.out = [];
  (scene.before || []).forEach((o) => apply(y, o[0], o.slice(1)));
  y.idleGap = 23 * HOUR; // 場面が始まる前は、メールの届いた回と毎晩・毎朝の回だけを動かす（速くするため）
  y.advance(jst(scene.start));
  y.idleGap = HOUR;
  (scene.after || []).forEach((o) => apply(y, o[0], o.slice(1))); // 場面が始まったあとに、宿の人がもうしてしまったこと
  y.out = [];
  y.runs = y.runs.slice(-3);
  y.seenSent = y.box.sent.length;
  list.forEach((o) => { apply(y, o.cmd, o.args); y.out = []; });
  return y;
}

function until(y, w) {
  const s = String(w || '5分').normalize('NFKC').replace(/\s/g, '');
  if (/^次の朝/.test(s)) {
    let t = jst(fmtD(y.now) + ' 07:00');
    if (t <= y.now) t += DAY;
    return t;
  }
  const m = /^(\d+)(分|時間|日)$/.exec(s);
  if (!m) throw new Error('待つ長さが読めません: ' + w + '（5分・3時間・次の朝・2日 など）');
  return y.now + Number(m[1]) * (m[2] === '分' ? MIN : m[2] === '時間' ? HOUR : DAY);
}
const mailAt = (y, n) => { const l = y.box.visible().slice().sort((a, b) => b.at - a.at); const m = l[Number(n) - 1]; if (!m) throw new Error('そのメールはありません: ' + n); return m; };

/** 1つの手を当てる。返り値: 覚えておく手か（見るだけなら false） */
function apply(y, c, a) {
  switch (c) {
    case '画面':
      y.say('いま: ' + fmt(y.now) + '（' + '日月火水木金土'[new Date(y.now + 9 * HOUR).getUTCDay()] + '）');
      y.say('シート: ' + y.sheetNames().join('・'));
      y.say('仕組みからの知らせ: ' + y.box.sent.length + '通（いちばん新しい件名: ' + (y.box.sent.length ? y.box.sent[y.box.sent.length - 1].subject : 'なし') + '）');
      return false;
    case 'メール': {
      const l = y.box.visible().slice().sort((p, q) => q.at - p.at).slice(0, Number(a[0]) || 15);
      l.forEach((m, i) => y.say((i + 1) + '. ' + fmt(m.at) + ' | 差出人 ' + m.from + ' | 宛先 ' + m.to + ' | ' + m.subject + ' | ラベル: ' + (y.box.labelsOf(m).join('・') || 'なし')));
      if (!l.length) y.say('（メールはありません）');
      return false;
    }
    case 'メールを読む': {
      const m = mailAt(y, a[0]);
      y.say('件名: ' + m.subject + '\n差出人: ' + m.from + '\n宛先: ' + m.to + '\n日時: ' + fmt(m.at) + '\nラベル: ' + (y.box.labelsOf(m).join('・') || 'なし') + '\n\n' + (/html/i.test(m.contentType) ? m.body.replace(/<(br|\/p|\/tr|\/div|\/h\d)[^>]*>/gi, '\n').replace(/<\/t[dh]>/gi, ' ').replace(/<[^>]+>/g, '').replace(/\n\s*\n+/g, '\n') : m.body));
      return false;
    }
    case 'ラベルを付ける': case 'ラベルを外す': {
      const m = mailAt(y, a[0]); m.manual = m.manual || {};
      if (!y.box.labels[a[1]]) throw new Error('「' + a[1] + '」というラベルはありません');
      m.manual[a[1]] = c === 'ラベルを付ける'; y.dirty = true; y.say(c === 'ラベルを付ける' ? '付けました' : '外しました'); return true;
    }
    case 'フィルタ':
      y.filters.forEach((f, i) => { if (!f.deletedAt || f.deletedAt > y.now) y.say((i + 1) + '. ' + ['from', 'to', 'subject', 'has'].filter((k) => f[k]).map((k) => k + ':(' + f[k] + ')').join(' ') + ' → ラベル「' + f.label + '」を付ける・迷惑メールにしない'); });
      if (!y.filters.length) y.say('（フィルタはありません）');
      return false;
    case 'フィルタを作る': {
      const f = { label: LABEL, createdAt: y.now, existing: false };
      a.forEach((x) => {
        if (/^既存にも/.test(x)) { f.existing = true; return; }
        const m = /^(from|to|subject|has|差出人|宛先|件名|含む)\s*[=:]\s*(.+)$/i.exec(x);
        if (!m) throw new Error('フィルタの書き方が読めません: ' + x);
        f[{ '差出人': 'from', '宛先': 'to', '件名': 'subject', '含む': 'has' }[m[1]] || m[1].toLowerCase()] = m[2].trim();
      });
      if (!f.from && !f.to && !f.subject && !f.has) throw new Error('条件が1つもありません');
      const { filterHits } = require('./lib/yado_lib.js');
      const hit = y.box.visible().filter((m) => filterHits(f, m));
      y.filters.push(f); y.dirty = true;
      y.say('フィルタを作りました。いま受信トレイにあるメールのうち、条件に当たるのは' + hit.length + '通です' + (f.existing ? '（ラベルを付けました）' : '（「既存にも」を付けていないので、いまあるメールにはラベルは付きません）'));
      hit.slice(-8).forEach((m) => y.say('  - ' + fmt(m.at) + ' ' + m.subject));
      return true;
    }
    case 'フィルタを消す': { const f = y.filters[Number(a[0]) - 1]; if (!f) throw new Error('そのフィルタはありません'); f.deletedAt = y.now; y.say('消しました'); return true; }
    case 'シート': y.say(y.sheetNames().join('・')); return false;
    case 'シートを見る': {
      const sh = y.sheet(a[0]);
      const r = /(\d+)(?:\s*[-〜~]\s*(\d+))?/.exec(a.slice(1).join(' ').replace('行', ''));
      const last = sh.getLastRow(), from = r ? Number(r[1]) : 2, to = r ? Number(r[2] || r[1]) : last;
      const head = (sh.data[0] || []).map(cellText);
      y.say('「' + a[0] + '」 1行目（見出し）: ' + head.map((h, i) => colL(i + 1) + '列=' + h).filter((x) => !/=$/.test(x)).join('｜'));
      let shown = 0;
      for (let i = Math.max(2, from); i <= Math.min(last, to); i++) {
        const row = (sh.data[i - 1] || []).map(cellText);
        if (!row.some((x) => x && x !== '☐')) continue;
        if (++shown > 60) { y.say('…（多いので、ここまで。「行 ' + i + '-' + last + '」のように続きを見る）'); break; }
        y.say(i + '行目: ' + row.map((v, j) => (v ? (head.length > 8 ? colL(j + 1) + ' ' + (head[j] || '') + '=' : colL(j + 1) + '=') + (v.length > 160 ? v.slice(0, 160) + '…' : v).replace(/\n/g, ' ⏎ ') : '')).filter(Boolean).join('｜'));
      }
      if (!shown) y.say('（中身の行はありません）');
      return false;
    }
    case 'セルに書く': y.setCell(a[0], a[1], a.slice(2).join(' ')); y.say('書きました: ' + a[0] + ' ' + a[1]); return true;
    case '行を足す': {
      const sh = y.sheet(a[0]), vals = JSON.parse(a[1]), r = sh.getLastRow() + 1;
      sh.data[r - 1] = [];
      vals.forEach((v, j) => { sh.data[r - 1][j] = v === '' ? '' : y.typed(sh, j + 1, v); });
      y.edited(sh, { r, c: 1 }, '', String(vals[0])); y.say(r + '行目に書きました'); return true;
    }
    case '行を消す': { const sh = y.sheet(a[0]); sh.deleteRows(Number(a[1]), 1); y.dirty = true; y.say(a[1] + '行目を消しました'); return true; }
    case '列を足す': { const sh = y.sheet(a[0]), c = a1(a[1] + '1').c; if (c > sh.getMaxColumns() + 1) throw new Error(y.noColumn(sh, a[0], c)); for (let i = 0; i < sh.data.length; i++) { const r = sh.data[i] || (sh.data[i] = []); while (r.length < c - 1) r.push(''); r.splice(c - 1, 0, i === 0 ? a.slice(2).join(' ') : ''); } sh.maxColumns = sh.getMaxColumns() + 1; y.dirty = true; y.say('「' + a[0] + '」の' + a[1].toUpperCase() + '列に1列入れました'); return true; }
    case '列を写す': { const sh = y.sheet(a[0]), p = a1(a[1] + '1').c, q = a1(a[2] + '1').c; if (Math.max(p, q) > sh.getMaxColumns()) throw new Error(y.noColumn(sh, a[0], Math.max(p, q))); const over = sh.data.filter((r) => r && r[q - 1] !== undefined && r[q - 1] !== '').length; sh.data.forEach((r) => { if (!r) return; while (r.length < q) r.push(''); r[q - 1] = r[p - 1] === undefined ? '' : r[p - 1]; }); y.dirty = true; y.say('写しました: ' + a[1].toUpperCase() + '列 → ' + a[2].toUpperCase() + '列' + (over ? '（先の列に' + over + '行の字があり、上書きしました）' : '')); return true; }
    case '列を消す': { const sh = y.sheet(a[0]), c = a1(a[1] + '1').c, h = cellText((sh.data[0] || [])[c - 1]); if (c > sh.getMaxColumns()) throw new Error(y.noColumn(sh, a[0], c)); sh.data.forEach((r) => { if (r) r.splice(c - 1, 1); }); sh.maxColumns = sh.getMaxColumns() - 1; y.dirty = true; y.say('「' + a[0] + '」の' + a[1].toUpperCase() + '列（' + (h || '見出しなし') + '）を消しました'); return true; }
    case 'シートを足す': if (!a[0]) throw new Error('名前がありません'); if (y.svc.ss.getSheetByName(a[0])) throw new Error('「' + a[0] + '」という名前のシートは、もうあります'); y.svc.ss.insertSheet(a[0]); y.dirty = true; y.say('「' + a[0] + '」というシートを足しました（まだ空）'); return true;
    case 'シートを消す': y.sheet(a[0]); y.svc.ss.deleteSheet(y.svc.ss.getSheetByName(a[0])); y.dirty = true; y.say('消しました'); return true;
    case 'メニュー': y.menuItems().forEach((x) => y.say('予約の仕組み → ' + (x.path ? x.path + ' → ' : '') + x.t)); return false;
    case 'メニューを押す': {
      const ans = []; const rest = [];
      for (let i = 0; i < a.length; i++) { if (a[i] === '--答え') { ans.push(a[++i]); } else rest.push(a[i]); }
      const it = y.pressMenu(rest.join(' '), ans); y.say('（押した: ' + it.t + '）'); return true;
    }
    case '待つ': { const n0 = y.box.sent.length; const t = until(y, a.join('')); y.advance(t); y.say('いま: ' + fmt(y.now) + '。この間に仕組みから届いた知らせ: ' + (y.box.sent.length - n0) + '通'); y.box.sent.slice(n0).forEach((m) => y.say('  - ' + fmt(m.at) + ' ' + m.subject)); return true; }
    case '知らせ': y.box.sent.slice().reverse().slice(0, Number(a[0]) || 12).forEach((m, i) => y.say((i + 1) + '. ' + fmt(m.at) + ' ' + m.subject)); return false;
    case '知らせを読む': { const m = y.box.sent.slice().reverse()[Number(a[0]) - 1]; if (!m) throw new Error('その知らせはありません'); y.say('件名: ' + m.subject + '\n宛先: ' + m.to + '\n日時: ' + fmt(m.at) + '\n\n' + m.body); return false; }
    case 'カレンダー': {
      const cals = y.svc.calendar.cals, id = Object.keys(cals).find((k) => cals[k].name.indexOf(a[0]) === 0 && k !== 'cal-1');
      if (!id) throw new Error('カレンダーがありません: ' + a[0]);
      const s = jst(a[1]), e = s + (Number(a[2]) || 1) * DAY;
      const ev = y.svc.calendar.events.filter((v) => !v.deleted && v.calId === id && v.start.getTime() < e && v.end.getTime() > s).sort((p, q) => p.start - q.start);
      y.say('「' + cals[id].name + '」 ' + a[1] + ' から' + (Number(a[2]) || 1) + '日:');
      ev.slice(0, 80).forEach((v) => y.say('  ' + (v.allDay ? fmtD(v.start.getTime()) + ' 終日' : fmt(v.start.getTime())) + ' ' + v.title + (v.color ? '（色 ' + v.color + '）' : '')));
      if (!ev.length) y.say('  （予定はありません）');
      return false;
    }
    case 'ダッシュボード': { if (y.triggers.length) y.run('runEvery5Min'); const h = y.ctx.doGet({}).getContent(); y.say(h.replace(/<(script|style)[\s\S]*?<\/\1>/gi, '').replace(/<(div|p|span)\b[^>]*display:\s*none[^>]*>(?:(?!<\/?\1\b)[\s\S])*<\/\1>/gi, '').replace(/<\/(tr|p|div|h\d|li|section)>/gi, '\n').replace(/<\/t[dh]>/gi, ' | ').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').slice(0, 7000)); return false; }
    case 'フォーム': { const f = y.formApp.forms.filter((x) => !x.trashed).pop(); if (!f) { y.say('（フォームはありません）'); return false; } y.say('題名: ' + f.title); y.say('画面のいちばん上のアドレス: ' + f.getPublishedUrl()); f.items.forEach((i) => y.say('- ' + i.title + (i.required ? '（必須）' : '') + (i.choices ? '：' + (i.choices.length > 14 ? i.choices.slice(0, 14).join('・') + '…' : i.choices.join('・')) : '：' + ({ text: '字を打つ', paragraph: '字を打つ（長く）', date: '日付（YYYY-MM-DD）' }[i.kind] || '')) + (i.kind === 'checkbox' ? '（いくつでも選べる）' : ''))); return false; }
    case 'フォームで送る': { const from = a.length > 1 && /^[^\s{}"]+@[^\s{}"]+$/.test(a[a.length - 1]) ? a.pop() : ''; const m = y.submitForm(JSON.parse(a.join(' ')), from); y.say('送りました。画面の文: ' + m); return true; }
    case 'フォームの問いを直す': { const f = y.formApp.forms.filter((x) => !x.trashed).pop(); const it = f.items.find((i) => i.title === a[0]); if (!it) throw new Error('その問いはありません'); it.title = a[1]; y.dirty = true; y.say('直しました'); return true; }
    case 'フォームの問いを足す': { const f = y.formApp.forms.filter((x) => !x.trashed).pop(); f.addTextItem().setTitle(a[0]); y.dirty = true; y.say('足しました（字を打つ問い）'); return true; }
    case 'フォームの問いを消す': { const f = y.formApp.forms.filter((x) => !x.trashed).pop(); const it = f.items.find((i) => i.title === a[0]); if (!it) throw new Error('その問いはありません'); f.deleteItem(it); y.dirty = true; y.say('消しました'); return true; }
    case 'ドライブ': { const fs2 = y.svc.drive.files.filter((f) => !f.trashed); const nm = (id) => { const f = fs2.find((x) => x.id === id); return f ? f.name : 'マイドライブ'; }; fs2.forEach((f) => y.say('- ' + (f.parents && f.parents.length ? nm(f.parents[0]) : 'マイドライブ') + ' / ' + f.name + (/folder/.test(f.mimeType) ? '（フォルダ）' : ''))); return false; }
    case 'ドライブに入れる': {
      const fo = y.svc.drive.files.find((f) => /folder/.test(f.mimeType) && !f.trashed && f.name.indexOf(a[0]) === 0);
      if (!fo) throw new Error('そのフォルダはありません: ' + a[0]);
      const p = path.isAbsolute(a[1]) ? a[1] : path.join(dir, a[1]);
      y.svc.drive.add({ name: path.basename(p), parents: [fo.id], content: fs.readFileSync(p), mimeType: 'text/csv', createdTime: new Date(y.now).toISOString(), modifiedTime: new Date(y.now).toISOString() });
      y.dirty = true; y.say('「' + fo.name + '」に ' + path.basename(p) + ' を入れました'); return true;
    }
    case 'コードを写す': fs.writeFileSync(path.resolve(a[0]), y.code); y.say('写しました（' + y.code.length + '文字・' + y.code.split('\n').length + '行）: ' + path.resolve(a[0])); return false;
    case 'コードを貼り替える': y.loadCode(fs.readFileSync(path.isAbsolute(a[0]) ? a[0] : path.join(dir, a[0]), 'utf8')); y.say('貼り替えて保存しました（' + y.code.split('\n').length + '行）'); return true;
    case 'コードに字を足す': {
      const n = y.code.split(a[0]).length - 1;
      if (!a[0] || !a[1]) { y.say('できませんでした: 「探す字」と「貼る字」の2つが要ります'); return false; }
      if (n !== 1) { y.say('できませんでした: 「' + a[0] + '」は' + (n ? n + 'か所見つかりました（1か所のはずです）' : '見つかりません') ); return false; }
      const now = y.code.replace(a[0], () => a[0] + a[1]);
      y.loadCode(now);
      const line = now.split('\n').find((l) => l.indexOf(a[0] + a[1]) >= 0) || '';
      y.say('1か所見つかったので、すぐ後ろに貼って保存しました。いまの行の頭: ' + line.trim().slice(0, 90));
      return true;
    }
    case 'コードの一部を直す': {
      const strip = (s) => s.replace(/\n$/, '');
      const before = strip(fs.readFileSync(path.isAbsolute(a[0]) ? a[0] : path.join(dir, a[0]), 'utf8')), after = strip(fs.readFileSync(path.isAbsolute(a[1]) ? a[1] : path.join(dir, a[1]), 'utf8'));
      const n = y.code.split(before).length - 1;
      if (n !== 1) throw new Error('前の字が' + n + 'か所あります（ちょうど1か所のときだけ直せます）');
      y.loadCode(y.code.replace(before, () => after)); y.say('直して保存しました'); return true;
    }
    case '実行数': y.runs.slice().reverse().slice(0, Number(a[0]) || 10).forEach((r) => y.say(fmt(r.at) + ' ' + r.name + ' ' + (r.ok ? '完了' : '失敗しました: ' + r.error))); return false;
    case '宿の人に聞く': {
      const q = a.join(' '), hits = (scene.facts || []).filter((f) => f.k.test(q));
      y.say('宿の人: 「' + (hits.length ? hits.map((f) => f.a).join(' ') : 'すみません、それは分かりません。画面に出ている物なら見られます') + '」');
      return true; // 聞いたことも覚えておく（採点が見る。画面は変わらない）
    }
    case '採点': {
      const L = grade(y, ops);
      L.forEach((x) => y.say((x.ok ? '○ ' : '✕ ') + x.name + (x.note ? '（' + x.note + '）' : '')));
      if (!L.length) y.say('（この場面には答えがありません）');
      return false;
    }
    default: throw new Error('その打ち方はありません: ' + c + '\n' + HELP);
  }
}

/** 場面の答えと照らす。返り値: [{ name, ok, note }] */
function grade(y, list) { return scene.check ? scene.check(y, { fmt, fmtD, jst, a1, colL, cellText, ops: list }) : []; }

module.exports = { open, build, apply, grade };
if (require.main === module) {
  const [, , sceneDir, cmd, ...args] = process.argv;
  if (!sceneDir || !cmd || cmd === '使い方') { console.log(HELP); process.exit(0); }
  open(sceneDir);
  const opsPath = path.join(dir, 'ops.json');
  const kept = fs.existsSync(opsPath) ? JSON.parse(fs.readFileSync(opsPath, 'utf8')) : [];
  if (cmd === 'はじめから') { [opsPath, path.join(dir, 'kept')].forEach((x) => fs.rmSync(x, { recursive: true, force: true })); console.log('打った手を消して、場面のはじめに戻しました'); process.exit(0); }
  if (cmd === '元に戻す') {
    let i = kept.length - 1; while (i >= 0 && kept[i].cmd === '宿の人に聞く') i--; // 聞いただけの手は飛ばす
    const l = i >= 0 ? kept.splice(i)[0] : null; fs.writeFileSync(opsPath, JSON.stringify(kept, null, 1));
    console.log(l ? '取り消しました: ' + l.cmd + ' ' + l.args.join(' ').slice(0, 80) : '取り消す手はありません');
    process.exit(0);
  }
  // 貼り替えるファイルは、あとで中身が変わっても同じ結果になるように、写しを取って覚える
  const save = (p, tag) => { const abs = path.isAbsolute(p) ? p : path.resolve(process.cwd(), p); const src = fs.existsSync(abs) ? abs : path.join(dir, p); const k = path.join(dir, 'kept'); fs.mkdirSync(k, { recursive: true }); const to = path.join(k, String(ops.length + 1) + tag + '_' + path.basename(src)); fs.copyFileSync(src, to); return to; };
  let args2 = args.slice();
  try {
    if (cmd === 'コードを貼り替える') args2 = [save(args[0], '')];
    if (cmd === 'コードの一部を直す') args2 = [save(args[0], 'a'), save(args[1], 'b')];
    if (cmd === 'ドライブに入れる') { const p = save(args[1], ''); const q = path.join(path.dirname(p), path.basename(args[1])); fs.renameSync(p, q); args2 = [args[0], q]; }
    const y = build(kept);
    const keep = apply(y, cmd, args2);
    console.log(y.out.join('\n'));
    if (keep) { kept.push({ cmd, args: args2 }); fs.writeFileSync(opsPath, JSON.stringify(kept, null, 1)); }
  } catch (e) {
    console.log('できませんでした: ' + e.message);
    if (process.env.DEBUG_YADO) console.log(e.stack);
    process.exit(1);
  }
}
