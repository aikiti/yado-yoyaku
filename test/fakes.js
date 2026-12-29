/**
 * GAS の偽物（通しのテスト用）。本物と同じ名前の関数だけを、必要な分だけ持つ。
 * 時計は差し替えられる（installClock）。メールは「届いた時刻」が今より前のものだけが見える。
 */
'use strict';
const vm = require('vm');

// ---- 時計 ----
function installClock(ctx, getNow) {
  ctx.__getNow = getNow;
  vm.runInContext(`(function (g) {
    var Real = g.Date;
    function FakeDate() {
      var a = Array.prototype.slice.call(arguments);
      if (!(this instanceof FakeDate)) return new Real(g.__getNow()).toString();
      if (a.length === 0) return new Real(g.__getNow());
      return new (Function.prototype.bind.apply(Real, [null].concat(a)))();
    }
    FakeDate.prototype = Real.prototype;
    FakeDate.now = function () { return g.__getNow(); };
    FakeDate.UTC = Real.UTC;
    FakeDate.parse = Real.parse;
    g.Date = FakeDate;
  })(this);`, ctx);
}

// ---- Utilities.formatDate ----
function formatDate(date, tz, fmt) {
  const parts = {};
  new Intl.DateTimeFormat('en-CA', {
    timeZone: tz || 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  }).formatToParts(new Date(date.getTime())).forEach((p) => { parts[p.type] = p.value; });
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  const offMin = Math.round((asUtc - Math.floor(date.getTime() / 1000) * 1000) / 60000);
  const sign = offMin >= 0 ? '+' : '-';
  const abs = Math.abs(offMin);
  const xxx = offMin === 0 ? 'Z' : sign + String(Math.floor(abs / 60)).padStart(2, '0') + ':' + String(abs % 60).padStart(2, '0');
  const map = {
    yyyy: parts.year, MM: parts.month, dd: parts.day, HH: parts.hour, mm: parts.minute, ss: parts.second,
    M: String(Number(parts.month)), d: String(Number(parts.day)), XXX: xxx
  };
  return fmt.replace(/yyyy|MM|dd|HH|mm|ss|XXX|M|d/g, (t) => map[t]);
}

// ---- スプレッドシート ----
class FakeRange {
  constructor(sheet, r, c, nr, nc) { Object.assign(this, { sheet, r, c, nr, nc }); }
  getValues() {
    this.sheet.reads = (this.sheet.reads || 0) + 1;
    const out = [];
    for (let i = 0; i < this.nr; i++) {
      const row = this.sheet.data[this.r - 1 + i] || [];
      const line = [];
      for (let j = 0; j < this.nc; j++) {
        const v = row[this.c - 1 + j];
        line.push(v === undefined ? '' : v);
      }
      out.push(line);
    }
    return out;
  }
  getValue() { return this.getValues()[0][0]; }
  setValues(vals) {
    if (vals.length !== this.nr || vals.some((row) => row.length !== this.nc)) {
      throw new Error('setValues: 範囲の大きさが合わない ' + this.nr + 'x' + this.nc);
    }
    if (this.r + this.nr - 1 > this.sheet.getMaxRows() || this.c + this.nc - 1 > this.sheet.getMaxColumns()) {
      throw new Error('The coordinates of the range are outside the dimensions of the sheet.');
    }
    vals.forEach((row, i) => {
      const ri = this.r - 1 + i;
      this.sheet.data[ri] = this.sheet.data[ri] || [];
      row.forEach((v, j) => {
        let x = v;
        if (typeof x === 'string' && x.charAt(0) === "'") x = x.slice(1);
        // 本物と同じく、書式なしテキストの列に TRUE/FALSE を書くと文字の true/false になる
        if (typeof x === 'boolean' && (this.sheet.formats || {})[this.c + j] === '@') x = String(x);
        this.sheet.data[ri][this.c - 1 + j] = x;
      });
    });
    return this;
  }
  setValue(v) { return this.setValues([[v]]); }
  setBackgrounds(b) { this.sheet.backgrounds = b; return this; }
  setDataValidation(rule) { this.sheet.validation = rule; return this; }
  getSheet() { return this.sheet; }
  getRow() { return this.r; }
  getColumn() { return this.c; }
  getNumRows() { return this.nr; }
  getNumColumns() { return this.nc; }
  setWrapStrategy(w) {
    this.sheet.wraps = this.sheet.wraps || {};
    // 見出しの行とデータの行を分けて覚える（1行目から始まる1行だけの範囲は見出し）
    for (let j = 0; j < this.nc; j++) this.sheet.wraps[(this.r === 1 && this.nr === 1 ? '見出し' : '') + (this.c + j)] = w;
    return this;
  }
  setFontWeight() { return this; }
  setFontSize() { return this; }
  setFontColor() { return this; }
  setVerticalAlignment() { return this; }
  setNumberFormat(fmt) {
    this.sheet.formats = this.sheet.formats || {};
    for (let j = 0; j < this.nc; j++) this.sheet.formats[this.c + j] = fmt;
    // どのセルに付けたかも覚える（設定の目標の2つのセルだけを書式なしテキストにするのを確かめる）
    (this.sheet.formatLog = this.sheet.formatLog || []).push(this.getA1Notation() + ' ' + fmt);
    return this;
  }
  // 本物と同じく、チェック欄を足すと範囲のセルの値はすべて FALSE になる
  insertCheckboxes() {
    for (let i = 0; i < this.nr; i++) {
      for (let j = 0; j < this.nc; j++) {
        const ri = this.r - 1 + i;
        this.sheet.data[ri] = this.sheet.data[ri] || [];
        this.sheet.data[ri][this.c - 1 + j] = false;
      }
    }
    return this;
  }
  clearContent() { return this.setValues(this.getValues().map((row) => row.map(() => ''))); }
  getA1Notation() {
    const col = (n) => { let t = ''; while (n > 0) { const m = (n - 1) % 26; t = String.fromCharCode(65 + m) + t; n = Math.floor((n - 1) / 26); } return t; };
    const a = col(this.c) + this.r;
    return this.nr === 1 && this.nc === 1 ? a : a + ':' + col(this.c + this.nc - 1) + (this.r + this.nr - 1);
  }
  // 本物と同じく、保護は作っただけでは表の権限のまま。注意だけにするかは setWarningOnly で決める
  protect() {
    const range = this;
    const pr = { description: '', warningOnly: false, removed: false };
    pr.setDescription = (d) => { pr.description = d; return pr; };
    pr.getDescription = () => pr.description;
    pr.setWarningOnly = (w) => { pr.warningOnly = !!w; return pr; };
    pr.isWarningOnly = () => pr.warningOnly;
    pr.getRange = () => range;
    pr.remove = () => { pr.removed = true; range.sheet.protections = range.sheet.protections.filter((x) => x !== pr); };
    this.sheet.protections = this.sheet.protections || [];
    this.sheet.protections.push(pr);
    return pr;
  }
}

class FakeSheet {
  constructor(name, id) { this.name = name; this.id = id; this.data = []; this.backgrounds = null; }
  getName() { return this.name; }
  getSheetId() { return this.id; }
  // 前に出す（メニューから作ったシートを開いて見せる。押された回数だけ数える）
  activate() { this.activated = (this.activated || 0) + 1; return this; }
  // 本物と同じく、チェック欄の FALSE も「中身あり」と数える
  getLastRow() {
    for (let i = this.data.length - 1; i >= 0; i--) {
      const row = this.data[i] || [];
      if (row.some((v) => v !== '' && v !== undefined && v !== null)) return i + 1;
    }
    return 0;
  }
  getLastColumn() { return Math.max(0, ...this.data.map((r) => (r || []).length)); }
  // 本物と同じく、新しいシートは1000行まで。超えて書くと失敗する（insertRowsAfter で足す）
  getMaxRows() { return this.maxRows || 1000; }
  insertRowsAfter(after, n) { this.maxRows = this.getMaxRows() + n; return this; }
  // 本物と同じく、新しいシートは26列まで
  getMaxColumns() { return this.maxColumns || 26; }
  // 本物と同じく、足した列は左の列の書式を引き継ぐ。途中に足すと、右にある列は中身・書式・幅ごと右へずれる
  insertColumnsAfter(after, n) {
    const max = this.getMaxColumns();
    this.maxColumns = max + n;
    this.formats = this.formats || {};
    ['formats', 'widths', 'wraps'].forEach((k) => {
      const m = this[k];
      if (!m) return;
      for (let c = max; c > after; c--) {
        if (m[c] !== undefined) m[c + n] = m[c]; else delete m[c + n];
        delete m[c];
      }
    });
    if (after < max) {
      this.data = this.data.map((row) => {
        if (!row || row.length <= after) return row;
        const r = row.slice();
        while (r.length < after) r.push('');
        r.splice(after, 0, ...Array(n).fill(''));
        return r;
      });
    }
    for (let k = 1; k <= n; k++) if (this.formats[after] !== undefined) this.formats[after + k] = this.formats[after];
    return this;
  }
  // 本物と同じく、列の幅は初め 100px
  getColumnWidth(c) { return (this.widths && this.widths[c]) || 100; }
  getConditionalFormatRules() { return (this.cfRules || []).slice(); }
  setConditionalFormatRules(rules) { this.cfRules = rules.slice(); return this; }
  deleteRows(start, n) { this.data.splice(start - 1, n); return this; }
  getRange(r, c, nr, nc) { return new FakeRange(this, r, c, nr || 1, nc || 1); }
  setFrozenRows() { return this; }
  setColumnWidth(c, px) { this.widths = this.widths || {}; this.widths[c] = px; return this; }
  setRowHeight() { return this; }
  setHiddenGridlines() { return this; }
  setFrozenColumns() { return this; }
  hideSheet() { this.hidden = true; return this; }
  getProtections(type) { return type === 'RANGE' ? (this.protections || []).slice() : []; }
  clear() { this.data = []; this.backgrounds = null; return this; }
  // テストで読むとき用: 見出しつきの表を、見出しをキーにしたオブジェクトの配列にする
  table() {
    const head = this.data[0] || [];
    return this.data.slice(1, this.getLastRow()).map((row) => {
      const o = {};
      head.forEach((h, i) => { o[h] = row ? row[i] : undefined; });
      return o;
    });
  }
}

class FakeSpreadsheet {
  constructor() { this.sheets = {}; this.nextId = 100; }
  getSheetByName(name) { return this.sheets[name] || null; }
  deleteSheet(sh) { delete this.sheets[sh.name]; }
  insertSheet(name) { const s = new FakeSheet(name, this.nextId++); this.sheets[name] = s; return s; }
  getId() { return 'ss-1'; }
  getUrl() { return 'https://docs.google.com/spreadsheets/d/ss-1/edit'; }
  setSpreadsheetTimeZone() { return this; }
  toast(msg, title) { (this.toasts = this.toasts || []).push({ msg, title }); }
}

// ---- Gmail ----
function makeGmail(clock, labelName, mails) {
  const sent = [];
  const threads = [];
  const bySubject = {};
  function add(m) {
    const key = m.subject;
    if (!bySubject[key]) {
      bySubject[key] = { id: 't' + threads.length, messages: [] };
      threads.push(bySubject[key]);
    }
    bySubject[key].messages.push(m);
  }
  mails.forEach(add);
  function msgObj(m) {
    const html = /html/i.test(m.contentType || '');
    return {
      getId: () => m.id,
      getDate: () => new Date(m.date),
      getFrom: () => m.from,
      getSubject: () => m.subject,
      getPlainBody: () => (html ? '' : m.body),
      getBody: () => (html ? m.body : m.body.replace(/\n/g, '<br>\n')),
      isDraft: () => false,
      isInTrash: () => false,
      getThread: () => ({ getLabels: () => [label] })
    };
  }
  function visible(t) { return t.messages.filter((m) => m.date <= clock()); }
  const label = {
    getName: () => labelName,
    getThreads: (start, max) => threads
      .filter((t) => visible(t).length)
      .sort((a, b) => Math.max(...visible(b).map((m) => m.date)) - Math.max(...visible(a).map((m) => m.date)))
      .slice(start, start + max)
  };
  return {
    sent,
    add,
    GmailApp: {
      getUserLabelByName: (name) => (name === labelName ? label : null),
      getMessagesForThreads: (ts) => ts.map((t) => visible(t).map(msgObj)),
      getMessageById: (id) => {
        for (const t of threads) for (const m of t.messages) if (m.id === id && m.date <= clock()) return msgObj(m);
        return null;
      },
      sendEmail: (to, subject, body, opts) => { sent.push({ to, subject, body, opts }); },
      search: () => [],
      createLabel: () => label
    }
  };
}

// ---- カレンダー ----
// 予約のカレンダー（cal-1）と、作ると増えるカレンダー（空きなど）、日本の祝日のカレンダーを持つ。
// events は全部のカレンダーの予定（calId で見分ける）。予定は終日（allDay）か、時刻つき。
function makeCalendar() {
  const events = [];
  let next = 1;
  let nextCal = 2;
  const HOLIDAY_ID = 'ja.japanese#holiday@group.v.calendar.google.com';
  function makeEvent(calId, title, start, end, opts, allDay) {
    const ev = {
      id: 'ev' + next++, calId, title, start: new Date(start.getTime()), end: new Date(end.getTime()), allDay: !!allDay,
      description: (opts && opts.description) || '', color: '', tags: {}, deleted: false
    };
    Object.assign(ev, {
      getId: () => ev.id,
      getTitle: () => ev.title,
      setTitle: (t) => { ev.title = t; return ev; },
      getDescription: () => ev.description,
      setDescription: (d) => { ev.description = d; return ev; },
      setColor: (c) => { ev.color = c; return ev; },
      getColor: () => ev.color,
      setTag: (k, v) => { ev.tags[k] = v; return ev; },
      getTag: (k) => (k in ev.tags ? ev.tags[k] : null),
      isAllDayEvent: () => ev.allDay,
      setAllDayDates: (s, e) => { ev.start = new Date(s.getTime()); ev.end = new Date(e.getTime()); ev.allDay = true; return ev; },
      setTime: (s, e) => { ev.start = new Date(s.getTime()); ev.end = new Date(e.getTime()); ev.allDay = false; return ev; },
      getStartTime: () => ev.start,
      getEndTime: () => ev.end,
      getAllDayStartDate: () => ev.start,
      getAllDayEndDate: () => ev.end,
      deleteEvent: () => { ev.deleted = true; }
    });
    return ev;
  }
  function makeCal(id, name) {
    const c = { id, name };
    Object.assign(c, {
      getId: () => id,
      getName: () => c.name,
      setName: (n) => { c.name = n; return c; },
      getColor: () => c.color || '',
      setColor: (x) => { c.color = x; return c; },
      createAllDayEvent: (title, start, end, opts) => { const ev = makeEvent(id, title, start, end, opts, true); events.push(ev); return ev; },
      createEvent: (title, start, end, opts) => { const ev = makeEvent(id, title, start, end, opts, false); events.push(ev); return ev; },
      getEvents: (start, end) => events.filter((e) => e.calId === id && !e.deleted && e.start.getTime() < end.getTime() && e.end.getTime() > start.getTime()),
      getEventById: (eid) => events.find((e) => e.id === eid && e.calId === id && !e.deleted) || null,
      _add: (title, start, end) => { const ev = makeEvent(id, title, start, end, {}, true); events.push(ev); return ev; }
    });
    return c;
  }
  const cal = makeCal('cal-1', '予約');
  const cals = { 'cal-1': cal };
  // 日本の祝日（テストで使う分だけ）
  const holiday = makeCal(HOLIDAY_ID, '日本の祝日');
  [['2026-11-23', '勤労感謝の日'], ['2026-12-23', '（テスト用の祝日）'], ['2027-01-01', '元日'], ['2027-01-11', '成人の日']].forEach(([d, t]) => {
    const [y, m, dd] = d.split('-').map(Number);
    holiday.createAllDayEvent(t, new Date(Date.UTC(y, m - 1, dd, -9)), new Date(Date.UTC(y, m - 1, dd + 1, -9)), {});
  });
  cals[HOLIDAY_ID] = holiday;
  // 公開のカレンダーで、使う人の一覧に入っていない物。本物と同じく getCalendarById では返らず、subscribeToCalendar で一覧に入る
  const publicCals = {};
  const subscribed = [];
  const created = [];
  return {
    events,
    // 予約のカレンダーの予定だけ（前の版のテストと同じ見え方）
    live: () => events.filter((e) => !e.deleted && e.calId === 'cal-1'),
    liveOf: (calId) => events.filter((e) => !e.deleted && e.calId === calId),
    cal,
    cals,
    created,
    publicCals,
    subscribed,
    // 「日本の祝日」を一覧から外す（一覧に入っていないアカウントの形。12/7）
    unsubscribeHoliday: () => {
      if (cals[HOLIDAY_ID]) { publicCals[HOLIDAY_ID] = cals[HOLIDAY_ID]; delete cals[HOLIDAY_ID]; }
    },
    CalendarApp: {
      getCalendarById: (id) => cals[id] || null,
      subscribeToCalendar: (id, opts) => {
        const c = cals[id] || publicCals[id];
        if (!c) throw new Error('Calendar not found: ' + id);
        delete publicCals[id];
        cals[id] = c;
        subscribed.push({ id, opts: Object.assign({}, opts || {}) });
        return c;
      },
      createCalendar: (name, opts) => {
        const c = makeCal('cal-' + nextCal++, name);
        c.opts = opts;
        c.color = (opts && opts.color) || '';
        cals[c.id] = c;
        created.push(c);
        return c;
      }
    }
  };
}

// ---- Gemini（UrlFetchApp）----
// drive を渡すと、ドライブの中身の取り出し（files/ID?alt=media）はドライブの偽物に回し、calls（AI と書き出し）には数えない（12/9）
function makeUrlFetch(readsBySubject, opts, drive) {
  opts = opts || {};
  const calls = [];
  function response(code, text, type) {
    return {
      getResponseCode: () => code,
      getContentText: () => text,
      getHeaders: () => ({ 'Content-Type': type || 'application/json' }),
      getBlob: () => ({ name: '', setName(n) { this.name = n; return this; } })
    };
  }
  return {
    calls,
    setFail: (code) => { opts.failCode = code; },
    setOverride: (fn) => { opts.override = fn; },
    failSubject: (subject, code) => { opts.failSubjects = opts.failSubjects || {}; opts.failSubjects[subject] = code; },
    UrlFetchApp: {
      fetch: (url, params) => {
        const media = /^https:\/\/www\.googleapis\.com\/drive\/v3\/files\/([^?/]+)\?(.*)$/.exec(String(url));
        if (drive && media && /(^|&)alt=media(&|$)/.test(media[2])) {
          const r = drive.media(decodeURIComponent(media[1]), /(^|&)supportsAllDrives=true(&|$)/.test(media[2]), params);
          // 本物と同じく、muteHttpExceptions を付けないと 400 以上は例外になる
          if (r.code >= 400 && !(params && params.muteHttpExceptions)) {
            throw new Error('Request failed for https://www.googleapis.com returned code ' + r.code + '. Truncated server response: {"error":{"code":' + r.code + '}}');
          }
          return {
            getResponseCode: () => r.code,
            getContent: () => r.bytes.slice(),
            getContentText: () => (r.code === 200 ? Buffer.from(r.bytes).toString('utf8') : '{"error":{"code":' + r.code + '}}'),
            getHeaders: () => ({ 'Content-Type': 'text/csv' })
          };
        }
        calls.push({ url, params });
        if (url.indexOf('/export?') >= 0) return response(200, '%PDF', 'application/pdf');
        if (opts.failCode) return response(opts.failCode, '{"error":{}}');
        const req = JSON.parse(params.payload);
        const m = /件名: (.*)/.exec(req.input || '');
        const subject = m ? m[1].trim() : '';
        if (opts.failSubjects && opts.failSubjects[subject]) return response(opts.failSubjects[subject], '{"error":{"message":"bad request"}}');
        let out = readsBySubject[subject];
        if (opts.override) out = opts.override(subject, out, calls.length) || out;
        if (!out) return response(200, JSON.stringify({ steps: [{ type: 'model_output', content: [{ type: 'text', text: '{}' }] }] }));
        return response(200, JSON.stringify({
          id: 'v1_x', status: 'completed',
          steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify(out) }] }],
          usage: { total_input_tokens: 1500, total_output_tokens: 260, total_thought_tokens: 0, total_tokens: 1760 }
        }));
      }
    }
  };
}

// ---- 全部そろえる ----
const FOLDER_MIME = 'application/vnd.google-apps.folder';
// Drive API v3 の File の項目名（このテストで使う物と、その近くの物。ほかの名前は本物と同じく 400 にする）
const V3_FIELDS = ['id', 'name', 'mimeType', 'trashed', 'shared', 'driveId', 'permissionIds', 'createdTime', 'modifiedTime', 'size',
  'md5Checksum', 'parents', 'owners', 'ownedByMe', 'webViewLink', 'description', 'starred', 'explicitlyTrashed', 'fileExtension', 'originalFilename'];

/** 失敗の形（本物の拡張サービスと同じく、details.code に HTTP の番号が入る） */
function driveError(spec, code) {
  const s = typeof spec === 'object' && spec ? spec : { message: String(spec), code: code };
  const e = new Error(s.message || 'Drive error');
  e.details = { code: s.code || code || 500, message: s.message || '' };
  return e;
}

/**
 * ドライブ（拡張サービス Drive API v3 の Files だけ）。台帳の控え（11/29）と予約者一覧（12/9）のテスト用。
 * - fail に文字を入れると、作るときにその文で失敗する（許可がないときなど）
 * - failGet・failList に文字（か {message, code}）を入れると、get・list がその文で失敗する（見つからないのとは別の失敗）
 * - 見つからない ID は「File not found」（details.code が 404）
 * - 本物と同じく、共有ドライブの物（driveId のある物）は supportsAllDrives を付けたときだけ見える（一覧は includeItemsFromAllDrives も）
 * - fields を渡すと、その項目だけを返す（一覧は files(…) の中）。一覧は pageSize ごとに pageToken で送る
 * - 中身（alt=media）は media() で返す。UrlFetchApp の偽物がここに回す（AI の呼び出しとは別に mediaCalls に数える）。
 *   mediaFail[id] に番号（か番号の並び。1回ごとに先頭から使う）を入れると、その番号で返す。onMedia(id) は取るたびに呼ぶ
 * - add・folder でテスト用のファイルとフォルダを置く（content は文字か Buffer。md5・大きさ・時刻はここで入れる）
 */
function makeDrive() {
  const files = [];
  let n = 0;
  const drive = { files, fail: '', failGet: '', failList: '', mediaFail: {}, getCalls: [], listCalls: [], mediaCalls: [], createCalls: [] };
  const crypto = require('crypto');
  const md5 = (buf) => crypto.createHash('md5').update(buf).digest('hex');
  function pick(f, fields) {
    const o = {};
    fields.forEach((k) => { if (f[k] !== undefined) o[k] = Array.isArray(f[k]) ? f[k].slice() : f[k]; });
    return o;
  }
  function fieldsOf(s, fallback) {
    const list = String(s || '').split(',').map((x) => x.trim()).filter(Boolean);
    list.forEach((k) => {
      if (V3_FIELDS.indexOf(k) < 0) throw driveError({ message: 'Invalid field selection ' + k, code: 400 });
    });
    return list.length ? list : fallback;
  }
  /** 一覧の fields（「nextPageToken,files(…)」か「files(…)」だけ）。ほかの形は本物と同じく 400 */
  function listFieldsOf(s) {
    const text = String(s || '');
    if (!text) return ['id', 'name'];
    const m = /^(?:nextPageToken,)?files\(([^()]*)\)(?:,nextPageToken)?$/.exec(text.replace(/\s+/g, ''));
    if (!m) throw driveError({ message: 'Invalid field selection ' + text, code: 400 });
    return fieldsOf(m[1], ['id', 'name']);
  }
  /** q の形を見る（このテストで使う形だけ。「'ID' in parents」「trashed = true/false」「mimeType =/!= '…'」「name = '…'」を and でつなぐ） */
  function checkQuery(q) {
    if (!q) return;
    const parts = String(q).split(/\s+and\s+/);
    const ok = parts.every((x) => /^'[^']+' in parents$/.test(x.trim()) || /^trashed\s*=\s*(true|false)$/.test(x.trim()) ||
      /^mimeType\s*!?=\s*'[^']+'$/.test(x.trim()) || /^name\s*=\s*'[^']*'$/.test(x.trim()));
    if (!ok) throw driveError({ message: 'Invalid Value: q ' + q, code: 400 });
  }
  function find(id, allDrives) {
    const f = files.find((x) => x.id === id);
    if (!f || (f.driveId && !allDrives)) throw driveError({ message: 'File not found: ' + id, code: 404 });
    return f;
  }
  drive.add = (o) => {
    o = o || {};
    const isFolder = o.mimeType === FOLDER_MIME;
    const content = o.content === undefined ? '' : o.content;
    const buf = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
    const f = Object.assign({
      id: 'drv' + (++n), name: '', mimeType: 'text/csv', parents: [], trashed: false, blob: null, shared: false,
      permissionIds: o.shared ? ['owner', 'anyoneWithLink'] : ['owner'],
      createdTime: '2026-12-03T00:00:00.000Z', modifiedTime: '2026-12-03T00:00:00.000Z'
    }, isFolder ? {} : { size: String(buf.length), md5Checksum: md5(buf) }, o, { content: isFolder ? undefined : buf });
    f.parents = Array.from(f.parents || []);
    files.push(f);
    return f;
  };
  drive.folder = (name, parent, extra) => drive.add(Object.assign({ name, mimeType: FOLDER_MIME, parents: parent ? [parent] : [] }, extra || {}));
  drive.media = (id, allDrives, params) => {
    const auth = params && params.headers ? params.headers.Authorization : '';
    drive.mediaCalls.push({ id, allDrives: !!allDrives, auth });
    if (drive.onMedia) drive.onMedia(id);  // テストで時計を進めるときなど
    let fail = drive.mediaFail[id];
    if (Array.isArray(fail)) fail = fail.length ? fail.shift() : 0;
    if (fail && fail !== 200) return { code: fail, bytes: [] };
    const f = files.find((x) => x.id === id && !x.trashed);
    if (!f || (f.driveId && !allDrives) || f.mimeType === FOLDER_MIME) return { code: 404, bytes: [] };
    const buf = Buffer.isBuffer(f.content) ? f.content : Buffer.from(String(f.content || ''), 'utf8');
    // Apps Script のバイトは -128〜127
    return { code: 200, bytes: Array.from(buf).map((b) => (b > 127 ? b - 256 : b)) };
  };
  drive.Drive = {
    Files: {
      get: (id, opt) => {
        opt = opt || {};
        drive.getCalls.push({ id, opt: Object.assign({}, opt) });
        if (drive.failGet) throw driveError(drive.failGet, 500);
        const f = find(id, opt.supportsAllDrives === true);
        return pick(Object.assign({ permissionIds: ['owner'] }, f), fieldsOf(opt.fields, ['id', 'name', 'mimeType', 'trashed']));
      },
      create: (res, blob) => {
        drive.createCalls.push(Object.assign({}, res));
        if (drive.fail) throw new Error(drive.fail);
        const f = {
          id: 'drv' + (++n), name: res.name, mimeType: res.mimeType, parents: Array.from(res.parents || []), trashed: false, blob: blob || null, shared: false,
          permissionIds: ['owner'], createdTime: '2026-12-03T00:00:00.000Z', modifiedTime: '2026-12-03T00:00:00.000Z'
        };
        files.push(f);
        return { id: f.id, name: f.name };
      },
      list: (opt) => {
        opt = opt || {};
        drive.listCalls.push(Object.assign({}, opt));
        if (drive.failList) throw driveError(drive.failList, 500);
        const q = String(opt.q || '');
        checkQuery(q);
        const m = /'([^']+)' in parents/.exec(q);
        const pid = m ? m[1] : null;
        const wantTrashed = /trashed\s*=\s*true/.test(q);
        const mimeEq = /mimeType\s*=\s*'([^']+)'/.exec(q);
        const mimeNe = /mimeType\s*!=\s*'([^']+)'/.exec(q);
        const all = opt.supportsAllDrives === true && opt.includeItemsFromAllDrives === true;
        const hit = files.filter((f) => !!f.trashed === wantTrashed && (!pid || (f.parents || []).indexOf(pid) >= 0) &&
          (!f.driveId || all) && (!mimeEq || f.mimeType === mimeEq[1]) && (!mimeNe || f.mimeType !== mimeNe[1]));
        const size = Math.min(Number(opt.pageSize) || 100, 1000);
        const start = Number(opt.pageToken) || 0;
        const fields = listFieldsOf(opt.fields);
        const out = { files: hit.slice(start, start + size).map((f) => pick(Object.assign({ permissionIds: ['owner'] }, f), fields)) };
        if (start + size < hit.length) out.nextPageToken = String(start + size);
        return out;
      },
      update: (res, id) => {
        const f = files.find((x) => x.id === id);
        if (!f) throw driveError({ message: 'File not found: ' + id, code: 404 });
        Object.assign(f, res);
        return { id };
      }
    }
  };
  return drive;
}

/**
 * Java の Shift_JIS と同じ読み方（JIS X 0208 だけ）。node の TextDecoder('shift_jis') は windows-31j と同じ表なので、
 * NEC の特殊文字（0x87 で始まる Ⅰ・Ⅱ・①・㈱）と IBM の拡張（0xED・0xEE・0xFA〜0xFC で始まる字）を U+FFFD にする
 */
function javaShiftJis(buf) {
  const dec = (a, b) => new TextDecoder('shift_jis', { ignoreBOM: true }).decode(buf.subarray(a, b));
  const out = [];
  let start = 0, i = 0;
  while (i < buf.length) {
    const c = buf[i];
    const lead = (c >= 0x81 && c <= 0x9f) || (c >= 0xe0 && c <= 0xfc);
    if (lead && i + 1 < buf.length) {
      if (c === 0x87 || c === 0xed || c === 0xee || (c >= 0xfa && c <= 0xfc)) {
        out.push(dec(start, i), '\uFFFD');
        i += 2;
        start = i;
        continue;
      }
      i += 2;
      continue;
    }
    i += 1;
  }
  out.push(dec(start, buf.length));
  return out.join('');
}

/**
 * Utilities.newBlob（バイトか文字から。getDataAsString は本物と同じく先頭の BOM を残す）。
 * badCharsets に入れた文字コードの名前（小文字）は、本物で使えなかったときのように失敗させる
 */
function makeBlobMaker(state) {
  return function newBlob(data, type, name) {
    const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(Array.from(data || []).map((b) => b & 0xff));
    const b = { type: type || '', name: name || '' };
    b.getBytes = () => Array.from(buf).map((x) => (x > 127 ? x - 256 : x));
    b.getDataAsString = (charset) => {
      const label = String(charset || 'UTF-8').toLowerCase();
      state.charsets.push(label);
      if (state.badCharsets.indexOf(label) >= 0) throw new Error('Unsupported charset: ' + charset);
      if (label === 'shift_jis' || label === 'sjis' || label === 'shift-jis') return javaShiftJis(buf);
      return new TextDecoder(label === 'utf8' ? 'utf-8' : label, { ignoreBOM: true }).decode(buf);
    };
    b.setName = (x) => { b.name = x; return b; };
    b.getName = () => b.name;
    b.getContentType = () => b.type;
    return b;
  };
}

function makeServices(o) {
  const ss = new FakeSpreadsheet();
  const script = {}, user = {};
  // プロパティに書いた回（setProperties を1回でまとめて書いたかを見る。12/9）
  const propWrites = [];
  // 本物と同じく、1つの値は 9KB まで・1つの入れ物で全部 500KB まで（キーと値のバイトで数える）。越えると例外
  const bytes = (x) => Buffer.byteLength(String(x), 'utf8');
  function checkSize(obj, map) {
    Object.keys(map).forEach((k) => {
      if (bytes(map[k]) > 9 * 1024) throw new Error('Argument too large: value (' + k + ')');
    });
    const next = Object.assign({}, obj, map);
    const total = Object.keys(next).reduce((n, k) => n + bytes(k) + bytes(next[k]), 0);
    if (total > 500 * 1024) throw new Error('You have exceeded the property storage quota. Please remove some properties and try again.');
  }
  function store(obj, which) {
    return {
      getProperty: (k) => (k in obj ? obj[k] : null),
      setProperty: (k, v) => { checkSize(obj, { [k]: String(v) }); obj[k] = String(v); propWrites.push({ store: which, op: 'setProperty', keys: [k] }); },
      deleteProperty: (k) => { delete obj[k]; propWrites.push({ store: which, op: 'deleteProperty', keys: [k] }); },
      getProperties: () => Object.assign({}, obj),
      getKeys: () => Object.keys(obj),
      // 本物と同じく、deleteAllOthers が true ならほかのキーを全部消す
      setProperties: (map, deleteAllOthers) => {
        const vals = {};
        Object.keys(map || {}).forEach((k) => { vals[k] = String(map[k]); });
        checkSize(deleteAllOthers ? {} : obj, vals);
        if (deleteAllOthers) Object.keys(obj).forEach((k) => { delete obj[k]; });
        Object.keys(map || {}).forEach((k) => { obj[k] = String(map[k]); });
        propWrites.push({ store: which, op: 'setProperties', keys: Object.keys(map || {}), deleteAllOthers: !!deleteAllOthers });
      }
    };
  }
  const gmail = makeGmail(o.clock, o.labelName || '予約通知', o.mails || []);
  const calendar = makeCalendar();
  const drive = makeDrive();
  const fetch = makeUrlFetch(o.readsBySubject || {}, o.fetchOpts, drive);
  const blobState = { charsets: [], badCharsets: [] };
  const logs = [];
  const dvBuilder = () => {
    const b = { requireValueInList: () => b, setAllowInvalid: () => b, build: () => ({ kind: 'list' }) };
    return b;
  };
  // キャッシュ（本物と同じく1つ100KBまで。バイトで数える）
  const cacheStore = new Map();
  let cacheFailNext = 0;
  const cacheObj = {
    get: (k) => (cacheStore.has(k) ? cacheStore.get(k) : null),
    put: (k, v) => { if (Buffer.byteLength(String(v), 'utf8') > 100000) throw new Error('Argument too large'); cacheStore.set(k, String(v)); },
    putAll: (map) => {
      if (cacheFailNext > 0) { cacheFailNext -= 1; throw new Error('Service invoked too many times'); }
      Object.keys(map).forEach((k) => cacheObj.put(k, map[k]));
    },
    getAll: (keys) => { const o = {}; keys.forEach((k) => { if (cacheStore.has(k)) o[k] = cacheStore.get(k); }); return o; },
    remove: (k) => { cacheStore.delete(k); },
    removeAll: (keys) => { keys.forEach((k) => cacheStore.delete(k)); }
  };
  // 本物と同じく、持ち主が開いたときは持ち主のアドレス、ほかの人なら空を返す（既定は持ち主）
  let activeUser = 'owner@example.com';
  let htmlPdfFail = false;
  const htmlOut = (html) => {
    const o = { content: html, title: '', metas: [] };
    o.setTitle = (t) => { o.title = t; return o; };
    // 本物の Web アプリは、中身の HTML に書いた meta を使わない（スマホの幅は addMetaTag でだけ伝わる）
    o.addMetaTag = (name, value) => { o.metas.push([name, value]); return o; };
    o.setWidth = () => o;
    o.setHeight = () => o;
    o.getContent = () => o.content;
    // HTML から PDF（中身の HTML を持たせておき、テストで中身を確かめる）
    o.getBlob = () => ({
      getAs: (type) => {
        if (htmlPdfFail) throw new Error('変換できません');
        const b = { type, html: o.content, name: '' };
        b.setName = (n) => { b.name = n; return b; };
        b.getName = () => b.name;
        return b;
      }
    });
    return o;
  };
  const globals = {
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ss, openById: () => ss, flush: () => {}, newDataValidation: dvBuilder,
      ProtectionType: { RANGE: 'RANGE', SHEET: 'SHEET' },
      WrapStrategy: { WRAP: 'WRAP', OVERFLOW: 'OVERFLOW', CLIP: 'CLIP' },
      newConditionalFormatRule: () => {
        const r = { formula: '', background: '', ranges: [] };
        const b = {
          whenFormulaSatisfied: (f) => { r.formula = f; return b; },
          setBackground: (c) => { r.background = c; return b; },
          setRanges: (list) => { r.ranges = list; return b; },
          build: () => Object.assign(r, { getBooleanCondition: () => ({ getCriteriaValues: () => [r.formula] }), getRanges: () => r.ranges })
        };
        return b;
      }
    },
    GmailApp: gmail.GmailApp,
    CalendarApp: calendar.CalendarApp,
    UrlFetchApp: fetch.UrlFetchApp,
    PropertiesService: { getScriptProperties: () => store(script, 'script'), getUserProperties: () => store(user, 'user') },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    Session: {
      getScriptTimeZone: () => 'Asia/Tokyo',
      getEffectiveUser: () => ({ getEmail: () => 'owner@example.com' }),
      getActiveUser: () => ({ getEmail: () => activeUser })
    },
    Utilities: { formatDate, sleep: () => {}, newBlob: makeBlobMaker(blobState) },
    // 本物の Logger と同じ名前。書いた文は logs に残す（お名前などが出ていないかを見る。12/9）
    Logger: { log: function () { logs.push(Array.prototype.slice.call(arguments).map(String).join(' ')); } },
    ScriptApp: {
      getOAuthToken: () => 'token', getProjectTriggers: () => [],
      getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/TEST/exec' })
    },
    FormApp: { openById: () => null },
    CacheService: { getScriptCache: () => cacheObj },
    HtmlService: { createHtmlOutput: htmlOut },
    Drive: drive.Drive
  };
  return {
    globals, ss, script, user, gmail, calendar, fetch, drive, propWrites, blob: blobState, logs,
    cache: { clear: () => cacheStore.clear(), size: () => cacheStore.size, keys: () => Array.from(cacheStore.keys()), drop: (k) => cacheStore.delete(k), failNext: (n) => { cacheFailNext = n || 1; } },
    setActiveUser: (e) => { activeUser = e; },
    setHtmlPdfFail: (v) => { htmlPdfFail = v; }
  };
}

module.exports = { installClock, formatDate, FakeSpreadsheet, makeServices };
