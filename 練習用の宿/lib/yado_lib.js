/**
 * 練習用の宿。偽物の Gmail・シート・カレンダー・フォーム・ドライブ・AI に、予約の仕組み（1ファイルのコード）をつなぐ。
 * 宿の人が画面でできることだけを、1つずつ打てるようにする（yado.js）。
 * 打ったことは ops.json に残し、毎回はじめからやり直して今の形を作る（同じ結果になる）。本物の Google と AI は呼ばない。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { makeServices, installClock, formatDate } = require('../../test/fakes.js');

const MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const LABEL = '予約通知';
const OWNER = 'yoyaku@yado.example';

function jst(s) {
  const [d, t] = String(s).trim().split(/[ T]/);
  const [y, m, dd] = d.split('-').map(Number);
  const [hh, mi, ss] = (t || '00:00').split(':').map(Number);
  return Date.UTC(y, m - 1, dd, hh - 9, mi, ss || 0);
}
const fmt = (ms) => formatDate(new Date(ms), 'Asia/Tokyo', 'yyyy-MM-dd HH:mm');
const fmtD = (ms) => formatDate(new Date(ms), 'Asia/Tokyo', 'yyyy-MM-dd');
const isDate = (v) => Object.prototype.toString.call(v) === '[object Date]';
const colL = (n) => { let t = ''; while (n > 0) { const m = (n - 1) % 26; t = String.fromCharCode(65 + m) + t; n = Math.floor((n - 1) / 26); } return t; };
function a1(s) {
  const m = /^([A-Za-z]+)(\d+)$/.exec(String(s).trim());
  if (!m) throw new Error('セルの番地が読めません: ' + s + '（例 B5）');
  let c = 0;
  for (const ch of m[1].toUpperCase()) c = c * 26 + ch.charCodeAt(0) - 64;
  return { r: Number(m[2]), c };
}
const cellText = (v) => (v === undefined || v === null || v === '' ? '' : v === true ? '☑' : v === false ? '☐' : isDate(v) ? formatDate(v, 'Asia/Tokyo', 'yyyy/MM/dd') : String(v));

// ---- AI の答えの形 ----
const noDate = () => ({ year: null, month: null, day: null, weekday_text: null, time: null, text: null });
function read(o) {
  return Object.assign({ kind: null, not_booking_type: null, site: null, facility: null, booking_numbers: [], booking_number_text: null, guest_name: null,
    checkin: noDate(), checkout: noDate(), nights: null, nights_text: null, rooms: [], adults: null, children: null, infants: null, people_text: null,
    breakfast: 'unknown', plan: null, amount: null, requests: null, concerns: [] }, o || {});
}
const WD = ['日', '月', '火', '水', '木', '金', '土'];
/** 'YYYY-MM-DD' と時刻・メールに書いてあったとおりの字から、日付の答えを作る */
function d(ymd, time, text, noWeek) {
  const [y, m, dd] = ymd.split('-').map(Number);
  return { year: y, month: m, day: dd, weekday_text: noWeek ? null : WD[new Date(Date.UTC(y, m - 1, dd)).getUTCDay()], time: time || null, text: text };
}

// ---- Gmail（フィルタとラベルつき） ----
function matchOne(hay, cond) {
  const h = String(hay || '').toLowerCase();
  return String(cond || '').replace(/[{}()"]/g, ' ').split(/\s+OR\s+|\s*\|\s*/).some((alt) => {
    const words = alt.trim().split(/\s+/).filter(Boolean);
    return words.length && words.every((w) => (w.charAt(0) === '-' ? h.indexOf(w.slice(1).toLowerCase()) < 0 : h.indexOf(w.replace(/^\*?@/, '@').toLowerCase()) >= 0));
  });
}
function filterHits(f, m) {
  let any = false;
  for (const [k, v] of [['from', m.from], ['to', m.to], ['subject', m.subject]]) {
    if (f[k]) { any = true; if (!matchOne(v, f[k])) return false; }
  }
  if (f.has) { any = true; if (!matchOne([m.from, m.to, m.subject, m.body].join('\n'), f.has)) return false; }
  return any;
}
function makeMailbox(y) {
  const labels = {};
  const sent = [];
  const visible = () => y.mails.filter((m) => m.at <= y.now && !m.trashed);
  function labelsOf(m) {
    const out = new Set(Object.keys(m.manual || {}).filter((k) => m.manual[k]));
    y.filters.forEach((f) => {
      if (!filterHits(f, m)) return;
      if (m.at >= f.createdAt ? !(f.deletedAt && m.at >= f.deletedAt) : f.existing) out.add(f.label);
    });
    Object.keys(m.manual || {}).forEach((k) => { if (m.manual[k] === false) out.delete(k); });
    return Array.from(out);
  }
  const norm = (s) => String(s).replace(/^((re|fwd?|fw)\s*:\s*)+/i, '').trim();
  function msgObj(m) {
    const html = /html/i.test(m.contentType || '');
    return {
      getId: () => m.id, getDate: () => new Date(m.at), getFrom: () => m.from, getTo: () => m.to, getSubject: () => m.subject,
      getPlainBody: () => (html ? '' : m.body), getBody: () => (html ? m.body : m.body.replace(/\n/g, '<br>\n')),
      isDraft: () => false, isInTrash: () => !!m.trashed,
      getThread: () => ({ getLabels: () => labelsOf(m).map((n) => ({ getName: () => n })) })
    };
  }
  function labelObj(name) {
    return {
      getName: () => name,
      getThreads: (start, max) => {
        const th = {};
        visible().forEach((m) => { const k = norm(m.subject); (th[k] = th[k] || []).push(m); });
        return Object.keys(th).map((k) => th[k]).filter((ms) => ms.some((m) => labelsOf(m).indexOf(name) >= 0))
          .sort((a, b) => Math.max(...b.map((m) => m.at)) - Math.max(...a.map((m) => m.at))).slice(start, start + max).map((ms) => ({ messages: ms }));
      }
    };
  }
  return {
    labels, sent, visible, labelsOf,
    GmailApp: {
      getUserLabelByName: (n) => (labels[n] ? labelObj(n) : null),
      createLabel: (n) => { labels[n] = true; return labelObj(n); },
      getMessagesForThreads: (ts) => ts.map((t) => t.messages.slice().sort((a, b) => a.at - b.at).map(msgObj)),
      getMessageById: (id) => { const m = visible().find((x) => x.id === id); return m ? msgObj(m) : null; },
      sendEmail: (to, subject, body, opts) => { sent.push({ to, subject, body, opts, at: y.now }); },
      search: () => []
    }
  };
}

// ---- フォーム ----
function makeFormApp(y) {
  const forms = [];
  function make(title) {
    const items = [];
    const f = { id: 'form-' + (forms.length + 1), title, desc: '', items, confirm: '', collect: '', responses: [], trashed: false };
    const add = (kind) => () => {
      const it = { kind, title: '', help: '', choices: null, required: false };
      const o = {
        setTitle: (t) => { it.title = t; return o; }, setHelpText: (h) => { it.help = h; return o; },
        setChoiceValues: (v) => { it.choices = Array.from(v); return o; }, setRequired: (r) => { it.required = r; return o; },
        setValidation: () => o, getIndex: () => items.indexOf(it)
      };
      items.push(Object.assign(it, {
        getTitle: () => it.title, getHelpText: () => it.help, setHelpText: (h) => { it.help = h; return it; },
        asListItem: () => { if (kind !== 'list') throw new Error('形が違います'); return { setChoiceValues: (v) => { it.choices = Array.from(v); } }; },
        asCheckboxItem: () => { if (kind !== 'checkbox') throw new Error('形が違います'); return { setChoiceValues: (v) => { it.choices = Array.from(v); } }; },
        getType: () => kind.toUpperCase(), getIndex: () => items.indexOf(it)
      }));
      return o;
    };
    Object.assign(f, {
      getId: () => f.id, getTitle: () => f.title, setTitle: (t) => { f.title = t; },
      getDescription: () => f.desc, setDescription: (x) => { f.desc = x; },
      getConfirmationMessage: () => f.confirm, setConfirmationMessage: (m) => { f.confirm = m; },
      getEmailCollectionType: () => f.collect, setEmailCollectionType: (t) => { f.collect = t; },
      addListItem: add('list'), addTextItem: add('text'), addDateItem: add('date'), addMultipleChoiceItem: add('choice'),
      addParagraphTextItem: add('paragraph'), addCheckboxItem: add('checkbox'),
      deleteItem: (x) => { const i = typeof x === 'number' ? x : items.indexOf(x); if (i >= 0) items.splice(i, 1); },
      getItems: () => items.slice(), moveItem: (from, to) => { const [x] = items.splice(from, 1); items.splice(to, 0, x); },
      setDestination: () => {}, getPublishedUrl: () => 'https://docs.google.com/forms/d/e/' + f.id + '/viewform',
      getResponses: (since) => f.responses.filter((r) => !since || r.getTimestamp().getTime() >= since.getTime())
    });
    forms.push(f);
    return f;
  }
  return {
    forms,
    FormApp: {
      create: make,
      openById: (id) => { const f = forms.find((x) => x.id === id); if (!f || f.trashed) throw new Error('No item with the given ID could be found.'); return f; },
      EmailCollectionType: { VERIFIED: 'VERIFIED' },
      ItemType: { CHECKBOX: 'CHECKBOX', LIST: 'LIST' },
      DestinationType: { SPREADSHEET: 'SPREADSHEET' }
    }
  };
}

class Yado {
  constructor(scene) {
    this.scene = scene;
    this.now = jst(scene.setupAt || '2027-01-12 20:00');
    this.mails = (scene.mails || []).map((m, i) => Object.assign({ id: 'm' + String(i + 1).padStart(3, '0'), to: OWNER, contentType: 'text/plain' }, m, { at: jst(m.at) }))
      .sort((a, b) => a.at - b.at);
    this.filters = [];
    this.triggers = [];
    this.runs = [];
    this.dirty = true;
    this.aiCalls = 0;
    this.byMail = {};
    this.cur = null;
    this.out = [];
    this.svc = makeServices({ clock: () => this.now, mails: [], readsBySubject: {} });
    this.box = makeMailbox(this);
    const g = this.svc.globals;
    g.GmailApp = this.box.GmailApp;
    this.formApp = makeFormApp(this);
    g.FormApp = this.formApp.FormApp;
    g.Session = {
      getScriptTimeZone: () => 'Asia/Tokyo',
      getEffectiveUser: () => ({ getEmail: () => OWNER }), getActiveUser: () => ({ getEmail: () => OWNER })
    };
    const self = this;
    const tb = (name) => {
      const t = { name, kind: '', hour: null, every: null };
      const b = { timeBased: () => b, everyMinutes: (n) => { t.kind = 'min'; t.every = n; return b; }, everyDays: () => b, atHour: (h) => { t.kind = 'day'; t.hour = h; return b; },
        nearMinute: () => b, forForm: () => { t.kind = 'form'; return b; }, onFormSubmit: () => b, create: () => { t.madeAt = self.now; self.triggers.push(t); return tObj(t); } };
      return b;
    };
    const tObj = (t) => (t.obj = t.obj || { getHandlerFunction: () => t.name, getUniqueId: () => String(self.triggers.indexOf(t)), _t: t });
    Object.assign(g.ScriptApp, {
      newTrigger: tb, getProjectTriggers: () => self.triggers.map(tObj),
      deleteTrigger: (o) => { const i = self.triggers.indexOf(o._t); if (i >= 0) self.triggers.splice(i, 1); }
    });
    this.answers = [];
    this.menu = [];
    const ui = {
      ButtonSet: { OK: 'OK', YES_NO: 'YES_NO', OK_CANCEL: 'OK_CANCEL', YES_NO_CANCEL: 'YES_NO_CANCEL' }, Button: { OK: 'OK', YES: 'YES', NO: 'NO', CANCEL: 'CANCEL', CLOSE: 'CLOSE' },
      alert: (a, b, c) => {
        const title = b === undefined || c === undefined && /^(OK|YES)/.test(String(b)) ? '' : String(a);
        const msg = b === undefined ? String(a) : String(b);
        const set = c || 'OK';
        self.say('［ウィンドウ］' + (title ? title + '\n' : '') + msg);
        if (set === 'OK') return 'OK';
        const ans = self.answers.shift();
        const val = /^(はい|yes)$/i.test(ans || '') ? 'YES' : /^(いいえ|no)$/i.test(ans || '') ? 'NO' : /^ok$/i.test(ans || '') ? 'OK' : ans === undefined ? 'CANCEL' : 'CANCEL';
        self.say('  → 押したボタン: ' + (ans === undefined ? '（答えを決めていなかったので「キャンセル」。もう一度するときは --答え を付ける）' : ans));
        return val;
      },
      prompt: (a, b) => {
        self.say('［入力のウィンドウ］' + a + '\n' + (b || ''));
        const ans = self.answers.shift();
        self.say('  → ' + (ans === undefined ? '（答えを決めていなかったので「キャンセル」。もう一度するときは --答え を付ける）' : '入れた字: 「' + ans + '」→ OK'));
        return { getSelectedButton: () => (ans === undefined ? 'CANCEL' : 'OK'), getResponseText: () => (ans === undefined ? '' : ans) };
      },
      showModalDialog: (html, title) => { self.say('［ウィンドウ］' + title + '\n' + html.getContent().replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()); },
      createMenu: (name) => { const m = { name, items: [], addItem: (t, f) => { m.items.push({ t, f }); return m; }, addSeparator: () => m, addSubMenu: (s) => { m.items.push({ sub: s }); return m; }, addToUi: () => { self.menu = [m]; } }; return m; }
    };
    g.SpreadsheetApp.getUi = () => ui;
    this.quiet = [];
    const keep = (...a) => { this.quiet.push(a.map(String).join(' ')); };
    g.console = { log: keep, info: keep, warn: keep, error: keep };
    g.HtmlService = Object.assign({}, g.HtmlService, {});
    this.patchFetch();
  }

  say(s) { this.out.push(s); }

  /** AI とドライブの中身の取り出し。AI の答えは、場面のメールに書いてある物を返す */
  patchFetch() {
    const g = this.svc.globals, orig = g.UrlFetchApp.fetch, self = this;
    const res = (code, text, type) => ({ getResponseCode: () => code, getContentText: () => text, getHeaders: () => ({ 'Content-Type': type || 'application/json' }),
      getBlob: () => ({ name: '', setName(n) { this.name = n; return this; } }) });
    g.UrlFetchApp = {
      fetch: (url, params) => {
        if (/^https:\/\/www\.googleapis\.com\/drive\/v3\/files\//.test(String(url))) return orig(url, params);
        if (String(url).indexOf('/export?') >= 0) return res(200, '%PDF', 'application/pdf');
        self.aiCalls += 1;
        const req = JSON.parse(params.payload);
        const ai = self.scene.ai ? self.scene.ai({ now: self.now, fmt: fmt(self.now), model: req.model, key: (params.headers || {})['x-goog-api-key'], url: String(url), request: req }) : null;
        if (ai && ai.code) return res(ai.code, ai.text || '{"error":{"message":"' + (ai.message || 'error') + '"}}');
        let out;
        if (req.response_format && req.response_format.schema && req.response_format.schema.properties && req.response_format.schema.properties.ok) out = { ok: true };
        else {
          const m = self.mails.find((x) => x.id === self.cur);
          self.byMail[self.cur] = (self.byMail[self.cur] || 0) + 1;
          const rd = m && (typeof m.read === 'function' ? m.read({ request: req, n: self.byMail[self.cur] }) : Array.isArray(m.read) ? m.read[(self.byMail[self.cur] - 1) % m.read.length] : m.read);
          out = rd || read({ kind: 'not_booking', not_booking_type: 'その他' });
        }
        return res(200, JSON.stringify({ id: 'v1_x', status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify(out) }] }],
          usage: { total_input_tokens: 1500, total_output_tokens: 260, total_thought_tokens: 0, total_tokens: 1760 } }));
      }
    };
  }

  /** コードを入れる（Apps Script の画面で全部を貼り替えて保存したのと同じ）。書き方の間違いがあれば保存できない */
  loadCode(text) {
    try { new vm.Script(text, { filename: 'yoyaku.gs' }); } catch (e) {
      const line = /yoyaku\.gs:(\d+)/.exec(String(e.stack || ''));
      throw new Error('保存できませんでした。構文エラー: ' + e.message + (line ? '（行: ' + line[1] + '）' : ''));
    }
    const ctx = vm.createContext(Object.assign({}, this.svc.globals));
    vm.runInContext(text, ctx, { filename: 'yoyaku.gs' });
    installClock(ctx, () => this.now);
    this.ctx = ctx;
    this.code = text;
    const self = this, orig = ctx.YGmail.toMail;
    ctx.YGmail.toMail = (m) => { self.cur = m.getId(); return orig(m); };
    this.dirty = true;
  }

  run(name, arg) {
    const at = this.now;
    try { this.ctx[name](arg); this.runs.push({ at, name, ok: true }); return true; } catch (e) {
      this.runs.push({ at, name, ok: false, error: e.message });
      if (this.debug) console.error(e.stack);
      return e;
    }
  }

  /** 時間を進める。5分おき・毎晩2時・毎朝の回を、トリガーのとおりに動かす（何も起きていない間の5分おきの回は1時間に1回だけにする） */
  advance(to) {
    let last = this.lastRun || this.now;
    let t = Math.ceil((this.now + 1) / (5 * MIN)) * 5 * MIN;
    for (; t <= to; t += 5 * MIN) {
      this.now = t;
      const h = Number(formatDate(new Date(t), 'Asia/Tokyo', 'HH')), m = Number(formatDate(new Date(t), 'Asia/Tokyo', 'mm'));
      this.triggers.slice().forEach((tr) => {
        if (tr.kind === 'day' && tr.hour === h && m === 20) { this.run(tr.name, {}); this.dirty = true; }
      });
      const five = this.triggers.filter((tr) => tr.kind === 'min');
      if (!five.length) continue;
      const arrived = this.mails.some((x) => x.at > last && x.at <= t);
      if (this.dirty || arrived || t - last >= (this.idleGap || HOUR)) {
        five.forEach((tr) => this.run(tr.name, {}));
        last = t;
        this.lastRun = t;
        // やり直しのメールが残っていれば、次の回も動かす
        this.dirty = false;
      }
    }
    this.now = to;
  }

  sheet(name) {
    const sh = this.svc.ss.getSheetByName(name);
    if (!sh) throw new Error('「' + name + '」という名前のシートはありません（あるシート: ' + this.sheetNames().join('・') + '）');
    return sh;
  }
  sheetNames(all) { return Object.keys(this.svc.ss.sheets).filter((n) => all || !this.svc.ss.sheets[n].hidden); }

  /** 人がセルに打ったときと同じ読み方で入れる */
  typed(sh, c, v) {
    if ((sh.formats || {})[c] === '@') return String(v);
    const s = String(v);
    if (/^(true|☑|✓|✔)$/i.test(s)) return true;
    if (/^(false|☐)$/i.test(s)) return false;
    if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
    const m = /^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})$/.exec(s);
    if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], -9));
    return s;
  }
  /** シートにまだない列を言われたときの文（本物のシートでも、ない列には貼れず、書けない） */
  noColumn(sh, name, c) {
    const max = sh.getMaxColumns();
    return '「' + name + '」に ' + colL(c) + '列はまだありません（いちばん右は ' + colL(max) + '列）。先に右へ1列足してください。画面では、' + colL(max) + '列の上のアルファベットを右クリック →「右に 1 列挿入」。ここでは「列を足す ' + name + ' ' + colL(max + 1) + '」';
  }
  setCell(name, ref, v) {
    const sh = this.sheet(name), p = a1(ref);
    if (p.c > sh.getMaxColumns()) throw new Error(this.noColumn(sh, name, p.c));
    sh.data[p.r - 1] = sh.data[p.r - 1] || [];
    const old = sh.data[p.r - 1][p.c - 1];
    for (let i = 0; i < p.c; i++) if (sh.data[p.r - 1][i] === undefined) sh.data[p.r - 1][i] = '';
    sh.data[p.r - 1][p.c - 1] = this.typed(sh, p.c, v);
    this.edited(sh, p, old, v);
  }
  edited(sh, p, old, v) {
    const n0 = (this.svc.ss.toasts || []).length;
    if (this.ctx.onEdit) this.ctx.onEdit({ range: sh.getRange(p.r, p.c), oldValue: old === undefined || old === '' ? undefined : String(old), value: v === '' ? undefined : String(v) });
    (this.svc.ss.toasts || []).slice(n0).forEach((t) => this.say('（右下に出た一言）' + t.msg));
    this.dirty = true;
  }

  menuItems() {
    this.ctx.onOpen();
    const flat = [];
    (this.menu[0] ? this.menu[0].items : []).forEach((x) => {
      if (x.sub) x.sub.items.forEach((s) => flat.push({ t: s.t, f: s.f, path: x.sub.name })); else flat.push({ t: x.t, f: x.f, path: '' });
    });
    return flat;
  }
  pressMenu(word, answers) {
    const items = this.menuItems();
    const key = String(word).replace(/^.*(→|>|＞)\s*/, '').trim();
    const hit = items.filter((x) => x.t === key);
    const part = hit.length ? hit : items.filter((x) => x.t.indexOf(key) >= 0);
    if (part.length !== 1) throw new Error(part.length ? 'メニューが1つに決まりません: ' + part.map((x) => x.t).join('／') : 'そのメニューはありません。メニュー: ' + items.map((x) => (x.path ? x.path + ' → ' : '') + x.t).join('／'));
    this.answers = (answers || []).slice();
    const r = this.run(part[0].f);
    if (r !== true) this.say('［エラー］' + r.message);
    this.answers = [];
    this.dirty = true;
    return part[0];
  }

  submitForm(ans, from) {
    const f = this.formApp.forms.filter((x) => !x.trashed).pop();
    if (!f) throw new Error('フォームがありません');
    const miss = f.items.filter((i) => i.required && (ans[i.title] === undefined || ans[i.title] === '')).map((i) => i.title);
    if (miss.length) throw new Error('必須の問いが空です: ' + miss.join('・'));
    Object.keys(ans).forEach((t) => {
      const it = f.items.find((i) => i.title === t);
      if (!it) throw new Error('フォームに「' + t + '」という問いはありません。問い: ' + f.items.map((i) => i.title).join('・'));
      if (it.choices) (Array.isArray(ans[t]) ? ans[t] : [ans[t]]).forEach((v) => { if (it.choices.indexOf(String(v)) < 0) throw new Error('「' + t + '」に「' + v + '」という選択肢はありません。選択肢: ' + it.choices.join('・')); });
      if (it.kind === 'checkbox' && !Array.isArray(ans[t])) ans[t] = [ans[t]];
    });
    const at = this.now, id = 'r' + (f.responses.length + 1);
    const r = { getId: () => id, getRespondentEmail: () => from || OWNER, getTimestamp: () => new Date(at),
      getItemResponses: () => Object.keys(ans).map((t) => ({ getItem: () => ({ getTitle: () => t }), getResponse: () => ans[t] })) };
    f.responses.push(r);
    if (this.triggers.some((t) => t.kind === 'form')) { const e = this.run('onPhoneFormSubmit', { response: r }); if (e !== true) this.say('（送ったあとの自動の回が失敗: ' + e.message + '）'); }
    this.dirty = true;
    return f.confirm;
  }
}

module.exports = { Yado, jst, fmt, fmtD, read, d, noDate, cellText, colL, a1, isDate, MIN, HOUR, DAY, LABEL, OWNER, filterHits };
