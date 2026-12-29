/**
 * 売上の通しのテスト（12/9）。12/17 に初期設定をして、フォームで電話の予約を入れ、
 * 12/18〜1/12 の毎晩2時と毎朝6時を回す（5分おきの回も毎朝のあとに1回）。
 * 偽物のドライブに架空の予約者一覧を入れる: UTF-8 の目印あり・シフト JIS・Excel で保存し直した形・「のコピー」の名前・月の途中に出した一覧。
 * 見ること:
 * - 毎朝のメールの売上の段（1日の案内・2日のまだ・3本だけの朝・そろった朝・数が変わった・3日待って「4本のうち3本の分です」）
 * - 画面（ダッシュボード）の月のまとめ
 * - 紙（PDF の元）とシートに売上が出ない
 * - フォームの料金を入れた電話の予約が電話などに入る。メールから読んだ予約サイトの額は入らない
 * - プロパティ・ログ・送ったメール全部・シート全部・画面・キャッシュ・カレンダーに、一覧のお名前・住所・電話・予約番号・1件の金額が出ない
 * 中身はすべて架空。本物の予約者一覧・宿泊台帳・メールの見本からは写していない。
 * シフト JIS のバイトは、node の TextDecoder の表を逆に引いて作る（python3 の cp932 と同じバイトになることを 12/9 に確かめた）。
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const { loadGas, plain } = require('./load_gas.js');
const { makeServices, installClock } = require('./fakes.js');
const { buildBundle, ROOT } = require('../tools/bundle.js');

const jst = (s) => {
  const [d, t] = s.split(' ');
  const [y, m, dd] = d.split('-').map(Number);
  const [hh, mi] = (t || '00:00').split(':').map(Number);
  return Date.UTC(y, m - 1, dd, hh - 9, mi);
};
const iso = (s) => new Date(jst(s)).toISOString();
const FOLDER_MIME = 'application/vnd.google-apps.folder';

// ---- シフト JIS（cp932）のバイトを作る（node の側だけで使う） ----
let SJIS = null;
function cp932(text) {
  if (!SJIS) {
    SJIS = new Map();
    const dec = new TextDecoder('shift_jis');
    for (let b = 0xa1; b <= 0xdf; b++) SJIS.set(dec.decode(Uint8Array.of(b)), [b]);
    // 同じ字に2つの番号があるときは小さい方（cp932 と同じく、Ⅰ・Ⅱは NEC の特殊文字 0x87）
    for (let lead = 0x81; lead <= 0xfc; lead++) {
      if (lead >= 0xa0 && lead <= 0xdf) continue;
      for (let trail = 0x40; trail <= 0xfc; trail++) {
        if (trail === 0x7f) continue;
        const ch = dec.decode(Uint8Array.of(lead, trail));
        if (ch.length === 1 && ch !== '�' && !SJIS.has(ch)) SJIS.set(ch, [lead, trail]);
      }
    }
  }
  const out = [];
  for (const ch of text) {
    const c = ch.codePointAt(0);
    if (c < 0x80) { out.push(c); continue; }
    const b = SJIS.get(ch);
    if (!b) throw new Error('シフト JIS にない字: ' + ch);
    out.push(...b);
  }
  return Buffer.from(out);
}

// ---- 架空の予約者一覧 ----

// 宿研の予約者一覧の見出し（20列。形だけ。test/gas_sales.test.js と同じ）
const H = ['予約番号', '宿泊者氏名', '宿泊者住所', '宿泊者電話番号', '状態', 'チェックイン日', 'サイト', '泊数', '合計人数', '大人人数', '小人人数', '客室',
  '支払方法', '宿泊支払額', 'ポイント / クーポン総利用額', '合計支払金額', 'プラン', '部屋タイプ', '予約日', '更新日'];
function row(o) {
  const d = Object.assign({ addr: '架空県架空市1-2-3', st: '予約', n: '1泊', rooms: '1室', upd: '' }, o);
  return [d.no, d.name, d.addr, d.tel, d.st, d.ci, d.site, d.n, '2名', '2名', '', d.rooms, '現地払い', d.amt, '', d.amt, '架空のプラン', d.rt, d.booked, d.upd];
}
/** CSV の文字（quoteAll: 全部を引用符で囲む。ほかは要る所だけ。Excel で保存し直した形もこちら） */
function csvOf(rows, o) {
  o = o || {};
  const q = (v) => {
    v = String(v);
    return o.quoteAll || /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  };
  const eol = o.eol || '\r\n';
  return (o.bom ? '﻿' : '') + [H].concat(rows).map((r) => r.map(q).join(',')).join(eol) + eol;
}

// 1本目（楽天トラベル・じゃらん）
const A1 = row({ no: 'RK-81001', name: '仮名 一郎', tel: '090-0000-1201', ci: '2026/12/18', site: '楽天トラベル', amt: '31,117', rt: '【しおⅠ】一棟貸し', booked: '2026/11/02 09:10' });
const A2 = row({ no: 'RK-81002', name: '仮名 二郎', tel: '090-0000-1202', st: '予約変更', ci: '2026/12/20', site: 'じゃらん', n: '2泊', amt: '42,223', rt: '【若草】一棟貸し',
  booked: '2026/11/05 14:20', upd: '2026/12/01 12:00' });
const A3 = row({ no: 'RK-81003', name: '仮名 三郎', tel: '090-0000-1203', st: 'キャンセル', ci: '2026/12/22', site: '楽天トラベル', amt: '99,991', rt: '【若草】一棟貸し',
  booked: '2026/11/20 08:00', upd: '2026/12/15 09:00' });
// 入れた日（12/17）より前のチェックイン・1月のチェックイン（12月には入らない）
const A4 = row({ no: 'RK-81004', name: '仮名 四郎', tel: '090-0000-1204', ci: '2026/12/10', site: '楽天トラベル', amt: '21,113', rt: '【しおⅡ】一棟貸し', booked: '2026/10/30 20:00' });
const A5 = row({ no: 'RK-81005', name: '仮名 五郎', tel: '090-0000-1205', ci: '2027/01/09', site: 'じゃらん', amt: '26,669', rt: '【若草】一棟貸し', booked: '2026/12/20 19:00' });
// しお2室（客室 2室）
const A6 = row({ no: 'RK-81006', name: '仮名 六郎', tel: '090-0000-1206', ci: '2026/12/26', site: '楽天トラベル', rooms: '2室', amt: '50,005', rt: '【しお】一棟貸し', booked: '2026/12/02 21:30' });
const A7 = row({ no: 'RK-81007', name: '仮名 七郎', tel: '090-0000-1207', ci: '2026/12/19', site: 'じゃらん', amt: '28,881', rt: '【雫】一棟貸し', booked: '2026/12/05 11:11' });
// 月の途中（12/20）に出した同じ契約の一覧。12/22 の予約はまだ取り消されておらず、12/20 の予約はまだ1泊
const A2_OLD = row({ no: 'RK-81002', name: '仮名 二郎', tel: '090-0000-1202', ci: '2026/12/20', site: 'じゃらん', amt: '21,115', rt: '【若草】一棟貸し', booked: '2026/11/05 14:20' });
const A3_OLD = row({ no: 'RK-81003', name: '仮名 三郎', tel: '090-0000-1203', ci: '2026/12/22', site: '楽天トラベル', amt: '99,991', rt: '【若草】一棟貸し', booked: '2026/11/20 08:00' });

// 2本目（一休・楽天トラベル）。シフト JIS で入れる（【潮Ⅱ】の Ⅱ は NEC の特殊文字）
const B = [
  row({ no: 'SJ-82001', name: '仮名 一子', tel: '090-0000-1211', ci: '2026/12/19', site: '一休', amt: '33,331', rt: '【暁】一棟貸し', booked: '2026/11/10 10:10' }),
  row({ no: 'SJ-82002', name: '仮名 二子', tel: '090-0000-1212', ci: '2026/12/27', site: '一休', n: '2泊', amt: '44,447', rt: '【雫】一棟貸し', booked: '2026/11/12 12:12' }),
  row({ no: 'SJ-82003', name: '仮名 三子', tel: '090-0000-1213', ci: '2026/12/30', site: '楽天トラベル', amt: '25,559', rt: '【潮Ⅱ】一棟貸し', booked: '2026/12/19 08:00' }),
  row({ no: 'SJ-82004', name: '仮名 四子', tel: '090-0000-1214', ci: '2026/12/21', site: '一休', amt: '23,339', rt: '【朝霧】一棟貸し', booked: '2026/12/08 16:45' })
];

// 3本目（Booking.com・Expedia）。Excel で開いて保存し直した形: シフト JIS・目印なし・14桁の予約番号が「2.02612E+13」・日と時の頭の0が落ちる・
// 金額は「27,773」と 36661 が混ざる。Windows から上げたので種類は application/vnd.ms-excel
const C = [
  row({ no: '2.02612E+13', name: '仮名 八郎', tel: '090-0000-1221', ci: '2026/12/23', site: 'Booking.com', amt: '27,773', rt: 'スタンダード ヴィラ', booked: '2026/12/1 9:05' }),
  row({ no: '2.02612E+13', name: '仮名 九郎', tel: '090-0000-1222', ci: '2026/12/31', site: 'Booking.com', amt: '36661', rt: 'デラックス ヴィラ', booked: '2026/12/3 18:40' }),
  row({ no: '2.02612E+13', name: '仮名 十郎', tel: '090-0000-1223', ci: '2026/12/28', site: 'Expedia', n: '2泊', amt: '30,007', rt: 'Private Vacation Home, DOU', booked: '2026/12/4 7:07' }),
  row({ no: '2.02612E+13', name: '仮名 十一', tel: '090-0000-1224', ci: '2026/12/29', site: 'Booking.com', amt: '34,443', rt: '3ベッドルーム ハウス', booked: '2026/12/6 22:22' }),
  row({ no: '2.02612E+13', name: '仮名 十二', tel: '090-0000-1225', ci: '2026/12/30', site: 'Expedia', amt: '26,663', rt: 'Private Vacation Home, Wakagusa, Non Smoking', booked: '2026/12/9 6:06' }),
  // 表にない Expedia の名前（棟が分からない。3本のときも「棟が分からない」が1件だけにならないように）
  row({ no: '2.02612E+13', name: '仮名 十三', tel: '090-0000-1226', ci: '2026/12/27', site: 'Expedia', amt: '32,221', rt: 'Private Vacation Home, Garden', booked: '2026/12/10 5:05' })
];

// 4本目（じゃらん・R-with）。「… のコピー」の名前・目印なしの UTF-8・改行は LF。知らない状態が1行・列の数が違う行が1行（6行目）
const D = [
  row({ no: 'BK-84001', name: '仮名 一美', tel: '090-0000-1231', ci: '2026/12/21', site: 'じゃらん', amt: '38,887', rt: '【蘭】一棟貸し', booked: '2026/12/10 10:00' }),
  row({ no: 'BK-84002', name: '仮名 二美', tel: '090-0000-1232', ci: '2026/12/24', site: 'R-with', amt: '29,993', rt: '【蘭】一棟貸し', booked: '2026/12/11 11:00' }),
  row({ no: 'BK-84003', name: '仮名 三美', tel: '090-0000-1233', ci: '2026/12/25', site: 'R-with', amt: '40,009', rt: '3ベッドルーム ハウス', booked: '2026/12/12 12:00' }),
  row({ no: 'BK-84004', name: '仮名 四美', tel: '090-0000-1234', st: '仮予約', ci: '2026/12/29', site: 'R-with', amt: '22,227', rt: '【桐】一棟貸し', booked: '2026/12/13 13:00' }),
  row({ no: 'BK-84005', name: '仮名 五美', tel: '090-0000-1235', ci: '2026/12/23', site: 'R-with', amt: '45,557', rt: '【桐】一棟貸し', booked: '2026/12/13 15:00' }).concat(['余り']),
  row({ no: 'BK-84006', name: '仮名 六美', tel: '090-0000-1236', ci: '2026/12/22', site: 'R-with', amt: '31,113', rt: '【桐】一棟貸し', booked: '2026/12/14 14:00' })
];

const FILES = {
  mid: { name: '予約者一覧_20261220.csv', content: csvOf([A1, A2_OLD, A3_OLD, A4], { bom: true, quoteAll: true }) },
  a: { name: '予約者一覧_20270103.csv', content: csvOf([A1, A2, A3, A4, A5, A6, A7], { bom: true, quoteAll: true }) },
  b: { name: '予約者一覧_20270103.csv', content: cp932(csvOf(B)) },
  c: { name: '予約者一覧_20270103.csv', content: cp932(csvOf(C)), mimeType: 'application/vnd.ms-excel' },
  d: { name: '予約者一覧_20270103.csv のコピー', content: csvOf(D, { eol: '\n' }) }
};

// 突き合わせ用。1行目はメールで入った予約と同じ（番号・お名前は台帳にもある）。2行目は初期設定の24時間前より前に受けた予約
const MATCH = csvOf([
  row({ no: 'TN-990011', name: '予約 花子', addr: '架空県架空市9-9-9', tel: '090-0000-1299', ci: '2026/12/26', site: 'たびねこ予約', n: '2泊', amt: '27,000', rt: '【暁】一棟貸し', booked: '2026/12/18 10:00' }),
  A2,
  B[2]
], { bom: true });

// どこにも出てはいけない物（一覧だけにあるお名前・住所・電話・予約番号・1件の金額）
const SECRET_TEXT = ['仮名', '架空県', '架空市', '090-0000-12', '0900000', 'RK-810', 'SJ-820', 'BK-840', '2.02612E+13', '2.02612e+13'];
const SECRET_YEN = [31117, 42223, 99991, 21113, 26669, 50005, 28881, 21115, 33331, 44447, 25559, 23339, 27773, 36661, 30007, 34443, 26663,
  38887, 29993, 40009, 22227, 45557, 31113, 32221];
function leaks(text, o) {
  o = o || {};
  const s = String(text);
  const hit = SECRET_TEXT.filter((w) => s.indexOf(w) >= 0);
  if (o.noYen) return hit;
  SECRET_YEN.forEach((n) => {
    const comma = n.toLocaleString('en-US');
    if (s.indexOf(comma) >= 0 || new RegExp('(^|[^0-9a-f])' + n + '([^0-9a-f]|$)').test(s)) hit.push(String(n));
  });
  return hit;
}

// ---- メールで届く予約サイトの予約（AI の答えは理想の形） ----
const MAIL = {
  id: 'm-tabineko-1', from: 'たびねこ予約 <noreply@tabineko.example>', to: 'yoyaku@yado.example', date: jst('2026-12-18 10:00'),
  subject: '【たびねこ予約】新規予約のお知らせ（予約番号 TN-990011）', contentType: 'text/plain',
  body: '見本の宿 御中\n\n■予約番号　　：TN-990011\n■宿泊者名　　：予約 花子 様\n■チェックイン：2026年12月26日（土）15:00\n' +
    '■チェックアウト：2026年12月28日（月）10:00\n■泊数　　　　：2泊\n■お部屋　　　：一棟貸し「暁」\n■人数　　　　：大人2名\n■料金合計　　：27,000円（税込）\n'
};
const DT = (year, month, day, wd, time, text) => ({ year, month, day, weekday_text: wd, time, text });
const MAIL_READ = {
  kind: 'new', not_booking_type: null, site: 'たびねこ予約', facility: '見本の宿', booking_numbers: ['TN-990011'], booking_number_text: 'TN-990011',
  guest_name: '予約 花子', checkin: DT(2026, 12, 26, '土', '15:00', '2026年12月26日（土）15:00'), checkout: DT(2026, 12, 28, '月', '10:00', '2026年12月28日（月）10:00'),
  nights: 2, nights_text: '2泊', rooms: [{ text: '一棟貸し「暁」', guess: 'R1', adults: null, children: null }], adults: 2, children: 0, infants: null,
  people_text: '大人2名', breakfast: 'no', plan: '素泊まり', amount: 27000, requests: null, concerns: []
};

// ---- 偽物の画面・フォーム ----

function fakeUi() {
  const ui = {
    alerts: [], dialogs: [], menus: [],
    ButtonSet: { OK: 'OK', YES_NO: 'YES_NO', OK_CANCEL: 'OK_CANCEL' },
    Button: { OK: 'OK', YES: 'YES', NO: 'NO', CANCEL: 'CANCEL' }
  };
  ui.alert = (a, b) => { ui.alerts.push(b === undefined ? { title: '', msg: String(a) } : { title: String(a), msg: String(b) }); return 'OK'; };
  // 初期設定の API キー（架空）
  ui.prompt = () => ({ getSelectedButton: () => 'OK', getResponseText: () => 'test-key' });
  ui.showModalDialog = (html, title) => { ui.dialogs.push({ title, html: html.getContent() }); };
  return ui;
}

function fakeFormApp() {
  const forms = [];
  function make(title) {
    const items = [];
    const f = { id: 'form-' + (forms.length + 1), title, desc: '', items, confirm: '', collect: '' };
    const add = (kind) => () => {
      const it = { kind, title: '', help: '', choices: null, required: false, validation: null };
      const o = {
        setTitle: (t) => { it.title = t; return o; },
        setHelpText: (h) => { it.help = h; return o; },
        setChoiceValues: (v) => { it.choices = v; return o; },
        setRequired: (r) => { it.required = r; return o; },
        setValidation: (v) => { it.validation = v; return o; },
        getIndex: () => items.indexOf(it)
      };
      items.push(Object.assign(it, {
        getTitle: () => it.title, getHelpText: () => it.help, setHelpText: (h) => { it.help = h; return it; },
        asListItem: () => ({ setChoiceValues: (v) => { it.choices = v; } }),
        // 「部屋」はチェックの形（12/9）。形と並びの場所を見られるようにする
        asCheckboxItem: () => ({ setChoiceValues: (v) => { it.choices = v; } }),
        getType: () => kind.toUpperCase(), getIndex: () => items.indexOf(it)
      }));
      return o;
    };
    Object.assign(f, {
      getId: () => f.id, getTitle: () => f.title, setTitle: (t) => { f.title = t; },
      getDescription: () => f.desc, setDescription: (d) => { f.desc = d; },
      getConfirmationMessage: () => f.confirm, setConfirmationMessage: (m) => { f.confirm = m; },
      getEmailCollectionType: () => f.collect, setEmailCollectionType: (t) => { f.collect = t; },
      addListItem: add('list'), addTextItem: add('text'), addDateItem: add('date'), addMultipleChoiceItem: add('choice'), addParagraphTextItem: add('paragraph'),
      addCheckboxItem: add('checkbox'),
      deleteItem: (x) => { const i = typeof x === 'number' ? x : items.indexOf(x); if (i >= 0) items.splice(i, 1); },
      getItems: () => items.slice(),
      moveItem: (from, to) => { const [x] = items.splice(from, 1); items.splice(to, 0, x); },
      setDestination: () => {},
      getPublishedUrl: () => 'https://docs.google.com/forms/d/e/' + f.id + '/viewform',
      getResponses: () => []
    });
    forms.push(f);
    return f;
  }
  return {
    forms,
    FormApp: {
      create: make,
      openById: (id) => forms.find((x) => x.id === id) || null,
      EmailCollectionType: { VERIFIED: 'VERIFIED' },
      ItemType: { CHECKBOX: 'CHECKBOX', LIST: 'LIST' },
      DestinationType: { SPREADSHEET: 'SPREADSHEET' }
    }
  };
}

/** フォームの回答（題名で答える。送った人は持ち主） */
function response(id, items, at) {
  return {
    getId: () => id, getRespondentEmail: () => 'owner@example.com', getTimestamp: () => new Date(at),
    getItemResponses: () => Object.keys(items).map((t) => ({ getItem: () => ({ getTitle: () => t }), getResponse: () => items[t] }))
  };
}

// ---- 入れ物（初期設定の前。時計は 2026-12-17 20:00） ----

function env() {
  let now = jst('2026-12-17 20:00');
  const svc = makeServices({ clock: () => now, mails: [MAIL], readsBySubject: { [MAIL.subject]: MAIL_READ } });
  const ui = fakeUi();
  svc.globals.SpreadsheetApp.getUi = () => ui;
  const triggers = [];
  const tb = (name) => {
    const t = { name };
    const b = { timeBased: () => b, everyMinutes: () => b, everyDays: () => b, atHour: () => b, forForm: () => b, onFormSubmit: () => b, create: () => { triggers.push(t); return t; } };
    return b;
  };
  Object.assign(svc.globals.ScriptApp, {
    newTrigger: tb, getProjectTriggers: () => triggers.slice(), deleteTrigger: (t) => { const i = triggers.indexOf(t); if (i >= 0) triggers.splice(i, 1); }
  });
  const forms = fakeFormApp();
  svc.globals.FormApp = forms.FormApp;
  // console に書いた文も残す（お名前などが出ていないかを見る）
  const consoleLines = [];
  const keep = (...a) => { consoleLines.push(a.map(String).join(' ')); };
  svc.globals.console = { log: keep, info: keep, warn: keep, error: keep };
  const ctx = loadGas(svc.globals);
  installClock(ctx, () => now);
  const e = {
    svc, ctx, ui, forms, triggers, consoleLines, pages: [],
    set: (s) => { now = jst(s); }, now: () => now,
    sheet: (n) => svc.ss.getSheetByName(n),
    mails: () => svc.gmail.sent.filter((m) => /^【今日の予約】/.test(m.subject)),
    lastMail: () => svc.gmail.sent.filter((m) => /^【今日の予約】/.test(m.subject)).pop()
  };
  e.ledger = () => e.sheet('台帳').table().filter((r) => r['予約キー']);
  /** 一覧をフォルダに入れる（宿の方の役。入れた時刻をドライブの時刻にする） */
  e.put = (f, when, parent) => svc.drive.add({
    name: f.name, parents: [parent || svc.script.SALES_FOLDER_ID], content: f.content, mimeType: f.mimeType || 'text/csv',
    createdTime: iso(when), modifiedTime: iso(when)
  });
  e.form = (id, items, when) => { e.set(when); e.ctx.onPhoneFormSubmit({ response: response(id, items, now) }); };
  e.night = (day) => { e.set(day + ' 02:00'); return plain(e.ctx.YMain.nightly()); };
  e.morning = (day) => {
    e.set(day + ' 06:00');
    const before = e.mails().length;
    e.ctx.morningReport();
    assert.equal(e.mails().length, before + 1, day + ' の朝のメール');
    e.set(day + ' 06:05');
    e.ctx.runEvery5Min();
    return e.lastMail();
  };
  /** 画面（ダッシュボード）を開く */
  e.page = () => { const html = e.ctx.doGet({}).getContent(); e.pages.push(html); return html; };
  return e;
}

/** 12/17 の初期設定から 12/31 まで（一覧は 12/20 に月の途中の1本だけ） */
function untilNewYear() {
  const e = env();
  e.set('2026-12-17 20:20');
  e.ctx.setupAll();
  e.ctx.YSheets.setSetting('毎月の予約者一覧の本数', 4);   // この通しは、一覧が4本の形で試す
  const done = e.ui.alerts.filter((a) => a.title === '初期設定が終わりました').pop();
  assert.ok(done, JSON.stringify(e.ui.alerts));
  assert.ok(done.msg.split('\n\n').indexOf('予約者一覧のフォルダ「予約者一覧（見本の宿）」をドライブに作りました（だれとも共有していません）') >= 0, done.msg);
  const T = e.ctx.YForm.T;
  const base = { [T.kind]: '新規', [T.phone]: '0120-000-000', [T.adults]: '2', [T.children]: '0', [T.breakfast]: '素泊まり', [T.time]: '16:00', [T.yado]: 'はい' };
  const nu = (o) => Object.assign({}, base, o);
  // 電話の予約（料金つき・全角・空・1月）
  e.form('p1', nu({ [T.name]: '電話 一子', [T.checkin]: '2026-12-24', [T.nights]: '2', [T.room]: '暁', [T.price]: '36,000円' }), '2026-12-17 20:40');
  e.form('p2', nu({ [T.name]: '電話 二子', [T.checkin]: '2026-12-29', [T.nights]: '1', [T.room]: '桐', [T.price]: '１８０００' }), '2026-12-17 20:43');
  e.form('p3', nu({ [T.name]: '電話 三子', [T.checkin]: '2026-12-27', [T.nights]: '1', [T.room]: 'ひなた', [T.price]: '' }), '2026-12-17 20:46');
  e.form('p4', nu({ [T.name]: '電話 四子', [T.checkin]: '2027-01-08', [T.nights]: '1', [T.room]: '蘭', [T.price]: '25,000' }), '2026-12-17 20:49');
  e.form('p5', nu({ [T.name]: '電話 五子', [T.checkin]: '2026-12-18', [T.nights]: '1', [T.room]: '雫', [T.price]: '24,000' }), '2026-12-17 20:52');
  for (let d = 18; d <= 31; d++) {
    const day = '2026-12-' + d;
    e.night(day);
    const m = e.morning(day);
    // 先月（11月）は入れる前の月なので、売上の段は出ない
    assert.doesNotMatch(m.body, /月の売上|予約者一覧/, day);
    if (d === 18) { e.set('2026-12-18 10:05'); e.ctx.runEvery5Min(); }
    if (d === 20) e.put(FILES.mid, '2026-12-20 10:00');
  }
  return e;
}

/** 毎朝のメールの売上の段（集計の段のあと・「すること」の上。12/15 までは「確かめること」）。lines が空なら段も知らせも出ない */
function assertSales(m, lines, label) {
  if (!lines.length) {
    assert.doesNotMatch(m.body, /月の売上|予約者一覧/, label);
    return;
  }
  assert.ok(m.body.indexOf('\n\n' + lines.join('\n') + '\n\nすること') >= 0, label + '\n' + m.body);
  assert.doesNotMatch(m.body, /NaN|undefined|null|\[object/, label);
}

const EARLY = '1本は月末より前に出した一覧なので使っていません';
const BAD_NOTE = '読めない一覧があります（予約者一覧_20270103.csv のコピー の6行目: 列の数が違います）';
const LOW = '  入れる前に受けた電話などの予約は入っていません。12月は17日からです。';
// 4本そろった12月（予約サイト 606,672・電話など 78,000。室泊は予約サイト22＋電話など4）
const FULL = [
  '12月の売上（チェックインの月）: 684,672円（予約サイト 606,672円・電話など 78,000円）',
  '  1室1泊の単価: 26,334円',
  '  棟ごとの売上: 暁 105,992・朝霧 51,112・若草 68,886・雫 97,328・しお 106,681・蘭 68,880・桐 79,120・ひなた 0・棟が分からない 106,673',
  '  予約サイトごと: じゃらん 109,991・楽天トラベル 106,681・一休 101,117・R-with 101,115・ほか 187,768',
  '  もとにした予約者一覧 4本（いつもは4本）・料金の入っていない電話など 1件・予約者一覧の状態が分からない行 1件（売上に入れていません）・予約者一覧の読めなかった行 1行（売上に入れていません）',
  '  ' + EARLY,
  LOW
];

test('通し: 12/17 に入れて 1/1〜1/12 を回す。毎朝のメールの売上の段・画面・紙とシートに出ないこと・電話などの料金・どこにもお名前などが出ないこと', () => {
  const e = untilNewYear();
  const s = e.svc.script;
  const ai = () => e.svc.fetch.calls.filter((c) => /generativelanguage/.test(String(c.url))).length;
  const aiBefore = ai();
  assert.ok(aiBefore > 0, '12/18 のメールは AI で読んだ');
  // 初期設定で作った物: フォルダ2つ（共有なし）・フォームの料金の問い
  const salesFolder = e.svc.drive.files.find((f) => f.id === s.SALES_FOLDER_ID);
  assert.equal(salesFolder.name, '予約者一覧（見本の宿）');
  assert.equal(salesFolder.mimeType, FOLDER_MIME);
  assert.equal(salesFolder.shared, false);
  const matchFolder = e.svc.drive.files.find((f) => f.id === s.SALES_MATCH_ID);
  assert.equal(matchFolder.name, '突き合わせ用');
  assert.deepEqual(matchFolder.parents, [s.SALES_FOLDER_ID]);
  assert.ok(e.forms.forms[0].items.some((i) => i.title === '料金（税込・円）' && i.validation === null && i.required === false));
  // フォームの料金は台帳の「予約時の金額」に入る。メールで届いた予約サイトの予約も台帳にある
  const led = e.ledger();
  const byIn = (ci) => led.filter((r) => r['チェックイン日'] === ci && r['状態'] === '確定');
  assert.deepEqual(byIn('2026-12-24').map((r) => r['予約時の金額']), [36000]);
  assert.deepEqual(byIn('2026-12-29').map((r) => r['予約時の金額']), [18000]);
  assert.deepEqual(byIn('2026-12-27').map((r) => r['予約時の金額']), ['']);
  assert.deepEqual(byIn('2027-01-08').map((r) => r['予約時の金額']), [25000]);
  assert.deepEqual(byIn('2026-12-18').map((r) => r['予約時の金額']), [24000]);
  const fromMail = byIn('2026-12-26');
  assert.equal(fromMail.length, 1, 'メールの予約が台帳に入っている');
  assert.equal(fromMail[0]['予約時の金額'], 27000);
  assert.equal(e.sheet('要確認').table().filter((r) => r['予約キー'] || r['元']).length, 0, '要確認に回った物はない');
  // 月の途中の一覧は 12/21 の夜に読んだ（12月の数にはまだ使わない）
  assert.ok(Number(s.SALES_READ_AT) > 0);

  const want = {
    '2027-01-01': ['12月の売上: 予約者一覧（4本）をフォルダに入れると、次の朝のメールに出ます。'],
    '2027-01-02': ['12月の売上: 先月の予約者一覧がまだ見つかりません。' + EARLY + '。'],
    '2027-01-03': ['12月の売上: 先月の予約者一覧がまだ見つかりません。' + EARLY + '。'],
    '2027-01-04': ['12月の売上: 先月の予約者一覧がまだ見つかりません（4本のうち3本）。' + EARLY + '。'],
    '2027-01-05': ['12月の売上: 先月の予約者一覧がまだ見つかりません（4本のうち3本）。' + EARLY + '。'],
    '2027-01-06': FULL.concat([BAD_NOTE]),
    '2027-01-07': [BAD_NOTE],
    '2027-01-08': [BAD_NOTE],
    '2027-01-09': [
      '12月の売上（数が変わりました）: 688,672円（予約サイト 606,672円・電話など 82,000円）',
      '  1室1泊の単価: 26,487円',
      '  棟ごとの売上: 暁 105,992・朝霧 51,112・若草 68,886・雫 97,328・しお 106,681・蘭 68,880・桐 83,120・ひなた 0・棟が分からない 106,673',
      FULL[3], FULL[4], FULL[5], FULL[6], BAD_NOTE
    ],
    '2027-01-10': [BAD_NOTE],
    '2027-01-11': [BAD_NOTE],
    '2027-01-12': [BAD_NOTE]
  };
  const pages = {};
  for (let d = 1; d <= 12; d++) {
    const day = '2027-01-' + String(d).padStart(2, '0');
    const r = e.night(day);
    assert.equal(r.sales.error, '', day);
    assert.equal(r.sales.deferred, false, day);
    assert.equal(s.SALES_PENDING, undefined, day);
    const m = e.morning(day);
    assertSales(m, want[day], day);
    // 紙（PDF の元）には売上が出ない
    const paper = (m.opts.attachments || []).map((a) => String(a.html || '')).join('\n');
    assert.ok(paper.length > 0, day);
    assert.doesNotMatch(paper, /売上|予約者一覧/, day);
    // メールの HTML の版も同じ中身
    assert.ok(String(m.opts.htmlBody).indexOf(want[day].length ? want[day][0].replace(/^ +/, '').slice(0, 10) : 'すること') >= 0, day);
    pages[day] = e.page();
    if (d === 3) {
      // 宿の方の役: 3本を入れる（UTF-8 の目印あり・シフト JIS・Excel で保存し直した形。3本とも同じ名前）
      e.put(FILES.a, '2027-01-03 10:00');
      e.put(FILES.b, '2027-01-03 10:01');
      e.put(FILES.c, '2027-01-03 10:02');
    }
    if (d === 5) {
      // 遅れた1本（「のコピー」の名前）
      e.put(FILES.d, '2027-01-05 11:00');
      // 「突き合わせ用」フォルダに一覧を入れて、いまの台帳と突き合わせる（シートには一覧を取り込まない）
      e.put({ name: '予約者一覧_20270105.csv', content: MATCH }, '2027-01-05 13:00', s.SALES_MATCH_ID);
      e.set('2027-01-05 13:10');
      e.ctx.compareWithYadoken();
      const cmp = e.ui.alerts.pop();
      assert.equal(cmp.title, '宿研の一覧と突き合わせる');
      assert.match(cmp.msg, /予約日が 2026-12-16 20:20 より前の 1行は比べていません（初期設定の24時間前より前に受けた予約）/);
      assert.match(cmp.msg, /どの予約かは「突き合わせ」シートにあります/);
      const out = JSON.stringify(e.sheet('突き合わせ').data);
      assert.match(out, /予約者一覧_20270105\.csv の4行目/, '一覧はファイル名と行で指す');
      assert.deepEqual(leaks(out), [], '突き合わせのシートに一覧のお名前などを写さない');
    }
    if (d === 6) {
      // メニュー「予約者一覧を今すぐ読む」: 件数と言葉だけ
      e.set('2027-01-06 09:00');
      e.ctx.readSalesNow();
      const now = e.ui.alerts.pop();
      assert.equal(now.title, '予約者一覧を今すぐ読む');
      assert.match(now.msg, /^読んだ予約者一覧: 5本\n/);
      assert.match(now.msg, /\n読めた行: 26行\n数えなかった行: 1行\n/);
      assert.match(now.msg, /\n棟が分からない部屋タイプ: 3ベッドルーム ハウス（名前がない） 2件・Private Vacation Home, Garden（名前がない） 1件\n分からない状態: 仮予約 1件\n/);
      assert.match(now.msg, /\n知らせ:\n- 読めない一覧があります（予約者一覧_20270103\.csv のコピー の6行目: 列の数が違います）$/);
    }
    if (d === 8) {
      // 電話の予約の料金を直す（「変更」で料金だけ）
      const T = e.ctx.YForm.T;
      e.form('p2b', { [T.kind]: '変更', [T.checkin]: '2026-12-29', [T.room]: '桐', [T.price]: '２２，０００円', [T.yado]: 'はい' }, '2027-01-08 10:00');
      assert.deepEqual(e.ledger().filter((r) => r['チェックイン日'] === '2026-12-29' && r['状態'] === '確定').map((r) => r['予約時の金額']), [22000]);
    }
  }
  // 12月の月の数（プロパティ）: 4本・月の途中の1本は使っていない
  const dec = JSON.parse(s['SALES_M_2026-12']);
  assert.equal(dec.state, 'ok');
  assert.equal(dec.files, 4);
  assert.equal(dec.earlyFiles, 1);
  assert.equal(dec.sales, 606672);
  assert.equal(dec.roomNights, 22);
  assert.equal(dec.bookings, 18);
  assert.equal(dec.startDay, '2026-12-17');
  assert.deepEqual(dec.unknownTou, { amount: 106673, count: 3 });
  assert.equal(dec.unknownStatus, 1);
  assert.equal(dec.badRows, 1);
  assert.deepEqual(dec.fileDays, [{ issued: '2027-01-03', added: '2027-01-03' }, { issued: '2027-01-03', added: '2027-01-03' },
    { issued: '2027-01-03', added: '2027-01-03' }, { issued: '2027-01-03', added: '2027-01-05' }]);
  // シフト JIS と Excel の一覧は windows-31j で読んだ（【潮Ⅱ】がしおに入る）
  assert.ok(e.svc.blob.charsets.indexOf('windows-31j') >= 0);
  assert.equal(e.svc.blob.charsets.indexOf('shift_jis'), -1);

  // 画面の月のまとめ
  const dec1 = pages['2027-01-01'];
  assert.match(dec1, /先月の予約者一覧をフォルダに入れると出ます（夜2時に読みます） <a href="https:\/\/drive\.google\.com\/drive\/folders\/drv\d+\?authuser=owner%40example\.com"/);
  assert.match(dec1, /売上は、来月のはじめに予約者一覧を入れると出ます/, '今月（1月）のカード');
  // 3本の朝の画面は、3本の分の数を出し、本数を赤い字にする（メールはそろうまで待つ）
  assert.match(pages['2027-01-04'], /<span class="short">もとにした予約者一覧 3本（いつもは4本）<\/span>/);
  assert.match(pages['2027-01-04'], /<p class="s1">売上 <b>544,670円<\/b>/);
  assert.match(pages['2027-01-04'], /1本は月末より前に出した一覧なので使っていません/);
  const full = pages['2027-01-06'];
  assert.match(full, /<p class="s1">売上 <b>684,672円<\/b>（予約サイト 606,672円・電話など 78,000円）<\/p>/);
  assert.match(full, /<p>1室1泊の単価 26,334円<\/p>/);
  assert.match(full, /<p>棟ごとの売上: 暁 105,992・朝霧 51,112・若草 68,886・雫 97,328・しお 106,681・蘭 68,880・桐 79,120・ひなた 0・棟が分からない 106,673<\/p>/);
  assert.match(full, /もとにした予約者一覧 4本（1\/3・1\/5 に入れた分）/);
  assert.match(full, /入れる前に受けた予約は台帳にないので、稼働率と電話などの売上は低めに出ます。12月は17日からです。/);
  assert.match(full, /読めない一覧があります（予約者一覧_20270103\.csv のコピー の6行目: 列の数が違います）/);
  assert.match(full, /<h3>月ごとの売上<\/h3>/);
  assert.match(pages['2027-01-09'], /<p class="s1">売上 <b>688,672円<\/b>（予約サイト 606,672円・電話など 82,000円）<\/p>/);

  // シートに売上は出ない（設定シートの行の名前のほか）。12月の売上の数も、どのシートにもない
  Object.keys(e.svc.ss.sheets).forEach((name) => {
    const text = JSON.stringify(e.svc.ss.sheets[name].data);
    if (name !== '設定') assert.doesNotMatch(text, /売上/, name);
    ['684,672', '684672', '606,672', '606672', '688,672', '688672'].forEach((w) => assert.equal(text.indexOf(w), -1, name + ' ' + w));
  });

  // 人が置いたファイルは動かさない・消さない・名前を変えない。予約者一覧のフォルダに仕組みが作ったのは「突き合わせ用」だけ
  const put = e.svc.drive.files.filter((f) => f.mimeType !== FOLDER_MIME && (f.parents || []).some((p) => p === s.SALES_FOLDER_ID || p === s.SALES_MATCH_ID));
  assert.deepEqual(put.map((f) => [f.name, f.trashed]), [
    ['予約者一覧_20261220.csv', false], ['予約者一覧_20270103.csv', false], ['予約者一覧_20270103.csv', false], ['予約者一覧_20270103.csv', false],
    ['予約者一覧_20270103.csv のコピー', false], ['予約者一覧_20270105.csv', false]
  ]);
  const madeInSales = e.svc.drive.createCalls.filter((c) => (c.parents || []).indexOf(s.SALES_FOLDER_ID) >= 0 || (c.parents || []).indexOf(s.SALES_MATCH_ID) >= 0);
  assert.deepEqual(madeInSales.map((c) => c.name), ['突き合わせ用']);

  // どこにも、一覧のお名前・住所・電話・予約番号・1件の金額が出ない
  const places = {
    'スクリプトのプロパティ': JSON.stringify(e.svc.script),
    'ユーザーのプロパティ': JSON.stringify(e.svc.user),
    'ログ': e.svc.logs.concat(e.consoleLines).join('\n'),
    '画面のウィンドウ': JSON.stringify(e.ui.alerts) + JSON.stringify(e.ui.dialogs),
    'ダッシュボード': e.pages.join('\n'),
    'キャッシュ（画面の控え）': e.svc.cache.keys().map((k) => e.svc.globals.CacheService.getScriptCache().get(k)).join('\n'),
    'カレンダー': e.svc.calendar.events.map((ev) => ev.title + '\n' + ev.description).join('\n'),
    'ドライブに作った物': JSON.stringify(e.svc.drive.createCalls)
  };
  e.svc.gmail.sent.forEach((m, i) => {
    places['送ったメール' + (i + 1) + '（' + m.subject + '）'] = [m.to, m.subject, m.body, (m.opts || {}).htmlBody,
      ((m.opts || {}).attachments || []).map((a) => String(a.name || '') + String(a.html || '')).join('\n')].join('\n');
  });
  Object.keys(e.svc.ss.sheets).forEach((name) => { places['シート「' + name + '」'] = JSON.stringify(e.svc.ss.sheets[name].data); });
  Object.keys(places).forEach((k) => assert.deepEqual(leaks(places[k]), [], k));
  assert.ok(e.svc.gmail.sent.length >= 26, '毎朝のメールは全部見た');
  // 予約者一覧の読み込みで AI は呼ばない（1月に外へ出たのは、ドライブの中身の取り出しと紙の書き出しだけ）
  assert.ok(e.svc.drive.mediaCalls.length > 0);
  assert.equal(ai(), aiBefore);
  assert.equal(s.LAST_ERROR, undefined);
  assert.equal(e.svc.gmail.sent.filter((m) => /止まっています/.test(m.subject)).length, 0);
});

test('通し: 遅れた1本を待つのは最初の1本を読んでから3日。4日目に「（4本のうち3本の分です）」で出し、そろったら「（数が変わりました）」で出す', () => {
  const e = untilNewYear();
  const s = e.svc.script;
  const wait = '12月の売上: 先月の予約者一覧がまだ見つかりません（4本のうち3本）。' + EARLY + '。';
  // 3本の12月（予約サイト 466,670・電話など 78,000。室泊は予約サイト18＋電話など4。じゃらんは1本目の2件だけ）
  const three = [
    '12月の売上（チェックインの月）: 544,670円（予約サイト 466,670円・電話など 78,000円）（4本のうち3本の分です）',
    '  1室1泊の単価: 24,758円',
    '  棟ごとの売上: 暁 105,992・朝霧 51,112・若草 68,886・雫 97,328・しお 106,681・蘭 0・桐 48,007・ひなた 0・棟が分からない 66,664',
    '  予約サイトごと: 楽天トラベル 106,681・一休 101,117・Booking.com 98,877・Expedia 88,891・じゃらん 71,104',
    '  もとにした予約者一覧 3本（いつもは4本）・料金の入っていない電話など 1件',
    '  ' + EARLY,
    LOW
  ];
  const want = {
    '2027-01-01': ['12月の売上: 予約者一覧（4本）をフォルダに入れると、次の朝のメールに出ます。'],
    '2027-01-02': ['12月の売上: 先月の予約者一覧がまだ見つかりません。' + EARLY + '。'],
    '2027-01-03': ['12月の売上: 先月の予約者一覧がまだ見つかりません。' + EARLY + '。'],
    '2027-01-04': [wait], '2027-01-05': [wait], '2027-01-06': [wait],
    '2027-01-07': three,
    '2027-01-08': [],
    '2027-01-09': [FULL[0].replace('（チェックインの月）', '（数が変わりました）')].concat(FULL.slice(1), [BAD_NOTE]),
    '2027-01-10': [BAD_NOTE]
  };
  for (let d = 1; d <= 10; d++) {
    const day = '2027-01-' + String(d).padStart(2, '0');
    e.night(day);
    const m = e.morning(day);
    assertSales(m, want[day], day);
    assert.deepEqual(leaks(m.body), [], day);
    if (d === 3) {
      e.put(FILES.a, '2027-01-03 10:00');
      e.put(FILES.b, '2027-01-03 10:01');
      e.put(FILES.c, '2027-01-03 10:02');
    }
    if (d === 8) e.put(FILES.d, '2027-01-08 11:00');
  }
  assert.equal(JSON.parse(s.SALES_MAIL).firstSeen, '2027-01-04', '最初の1本を読んだ朝');
  assert.equal(JSON.parse(s['SALES_M_2026-12']).files, 4);
  assert.deepEqual(leaks(JSON.stringify(s)), []);
});
