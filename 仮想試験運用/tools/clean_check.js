/**
 * 清掃用のシートの採点（12/20）。run_sim.js の毎朝・毎晩の見比べから呼ぶ。
 * 仕組みの YClean は使わない。予約（部屋・日付・人数・経路）から「1部屋1日1行・14日分」の表をここで別に組み立てて、
 * シートと1セルずつ見比べる。組み立て方も仕組みとは別（仕組みは「出る・入る・続き」で分ける。ここは「昨夜の組・今夜の組」で分ける）。
 *
 *  1. 台帳から組み立てた表と見比べる … 14列ぜんぶ。シートが台帳どおりか・今日の日付から始まっているか（古いままになっていないか）
 *  2. 正解（answers の truth）から組み立てた表と見比べる … 正解に入っている物だけ
 *     （日付・部屋・その日の動き・人数・何泊目・次に入る日・海外・団体・部屋ID・数字の2列）。
 *     入る時刻は正解にないので見ない。自転車は、フォームのメモに書いた分だけ見る（メールに自転車の言葉がある予約は見ない）。
 *     台帳が正解とずれている回（まだ直していない【要確認】など）は、ずれが清掃用にもそのまま出るので、数えずに別に置く
 *
 * この版に YClean がない（前の版を流す）ときは、run_sim.js が呼ばない。
 */
'use strict';

const HEAD = ['日付', '部屋', 'その日の動き', '出る組の人数', '今夜の人数', '入る時刻', '何泊目', '次に入る日',
  '自転車', '海外', '団体', '部屋ID', '今夜の人数（数字）', '出る組の人数（数字）'];
const DAYS = 14;
const MARK = '○';
// 工程表の呼び名（ほかは「部屋」シートの名前のまま）
const LABEL = { R5: '潮1', R6: '潮2' };
const BIKE_WORDS = ['自転車', 'サイクリング', 'サイクリスト', 'サイクル', 'ロードバイク', 'クロスバイク', 'マウンテンバイク', 'eバイク', 'e-bike', 'ebike', 'bicycle', 'cycling', 'cyclist'];
const ABROAD_SITES = { booking: 1, expedia: 1, rintl: 1 };
const REST = '人数は1行目に合計';

const isYmd = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s));
const dayNo = (ymd) => Math.round(Date.parse(ymd + 'T00:00:00Z') / 864e5);
const addDays = (ymd, n) => new Date((dayNo(ymd) + n) * 864e5).toISOString().slice(0, 10);
const blank = (v) => v === '' || v === null || v === undefined;
const hasBike = (text) => {
  const s = String(text || '').normalize('NFKC').toLowerCase();
  return BIKE_WORDS.some((w) => s.indexOf(w) >= 0) || /(^|[^a-z])bikes?([^a-z]|$)/.test(s);
};
const label = (room) => LABEL[room.id] || room.name;
const code = (id) => 'R' + String(Number(String(id).replace(/^R/i, ''))).padStart(2, '0');
const parts = (a, c) => '大人' + a + (c > 0 ? '・子ども' + c : '');

/**
 * 泊まり（1部屋ぶん）の並びから、表を組み立てる。
 * stay: { room, checkin, checkout, adults（分からなければ null）, children, rest（人数を1つ目の部屋に合計した、ほかの部屋）,
 *         lead（1つ目の部屋）, group（2部屋以上の予約なら {rooms, adults（分からなければ null）, children}）,
 *         abroad・bike・time（null は「正解にないので見ない」） }
 * 返り値の null のセルは見ない
 */
function buildRows(stays, rooms, today) {
  const byId = {};
  rooms.forEach((r) => { byId[r.id] = r; });
  const words = (s) => (s.rest ? '人数は' + (byId[s.lead] ? label(byId[s.lead]) : 'ほかの部屋') + 'に合計' : s.adults === null ? '人数?' : parts(s.adults, s.children || 0));
  const num = (s) => (s.rest || s.adults === null ? '' : s.adults + (s.children || 0));
  const mark = (v) => (v === null ? null : v ? MARK : '');
  const out = [];
  for (let i = 0; i < DAYS; i++) {
    const d = addDays(today, i), prev = addDays(d, -1);
    rooms.forEach((room) => {
      const mine = stays.filter((s) => s.room === room.id);
      const last = mine.filter((s) => s.checkin <= prev && prev < s.checkout);    // 昨夜泊まった組
      const tonight = mine.filter((s) => s.checkin <= d && d < s.checkout);        // 今夜泊まる組
      const line = [d, label(room), '', '', '', '', '', '', '', '', '', code(room.id), '', ''];
      if (last.length > 1 || tonight.length > 1) { line[2] = '重なり'; out.push(line); return; }
      const l = last[0], t = tonight[0];
      const leaving = l && l !== t ? l : null;
      line[2] = l && t && l === t ? '連泊' : l && t ? '出て入る' : l ? '出る' : t ? '入る' : '空き';
      if (leaving) { line[3] = words(leaving); line[13] = num(leaving); }
      if (t) {
        line[4] = words(t);
        line[12] = num(t);
        if (t.checkin === d) line[5] = t.time;
        const total = dayNo(t.checkout) - dayNo(t.checkin);
        if (total >= 2) line[6] = (dayNo(d) - dayNo(t.checkin) + 1) + '泊目／' + total + '泊';
        line[8] = mark(t.bike);
        line[9] = mark(t.abroad);
        line[10] = t.group ? t.group.rooms + '室' + (t.group.adults === null ? '' : 'で' + parts(t.group.adults, t.group.children || 0)) : '';
      } else {
        line[7] = mine.map((s) => s.checkin).filter((c) => c > d).sort()[0] || '';
      }
      out.push(line);
    });
  }
  return out;
}

/** 台帳の行（見出しをキーにした表）から、泊まりの並びを作る */
function staysOfLedger(ledger, rooms, defTime) {
  const ids = {}, byName = {};
  rooms.forEach((r) => { ids[r.id] = 1; byName[r.name] = r.id; });
  const live = ledger.filter((r) => r['予約キー'] && String(r['状態']).trim() === '確定' &&
    isYmd(r['チェックイン日']) && isYmd(r['チェックアウト日']) && r['チェックイン日'] < r['チェックアウト日'])
    .map((r) => {
      const id = ids[r['部屋番号']] ? r['部屋番号'] : (byName[String(r['部屋'] || '').trim()] || '');
      const a = blank(r['大人']) || !/^\d+$/.test(String(r['大人']).trim()) ? null : Number(r['大人']);
      const c = blank(r['子ども']) || !/^\d+$/.test(String(r['子ども']).trim()) ? 0 : Number(r['子ども']);
      const ch = String(r['経路'] || '').normalize('NFKC');
      const nums = String(blank(r['予約番号']) ? '' : r['予約番号']).split(/[、,\s]+/).filter((x) => x);
      return {
        room: id, checkin: r['チェックイン日'], checkout: r['チェックアウト日'], adults: a, children: c,
        rest: blank(r['大人']) && String(r['確かめること'] || '').split(/\s+/).indexOf(REST) >= 0,
        tag: String(r['予約キー']).split('#')[0] + '|' + r['チェックイン日'],
        abroad: /booking\.?com|expedia|agoda|trip\.com|airbnb|hotels\.com/i.test(ch) || (/楽天/.test(ch) && nums.length > 0 && nums.every((x) => /^\d{10,}$/.test(x))),
        bike: hasBike(String(r['プラン'] || '') + ' ' + String(r['要望'] || '')),
        time: String(blank(r['チェックイン時刻']) ? '' : r['チェックイン時刻']).trim() || defTime
      };
    }).filter((s) => s.room);
  const byTag = {};
  live.forEach((s) => { (byTag[s.tag] = byTag[s.tag] || []).push(s); });
  live.forEach((s) => {
    const g = byTag[s.tag];
    const first = g.filter((x) => x !== s && !x.rest)[0];
    s.lead = first ? first.room : '';
    if (g.length < 2) { s.group = null; return; }
    const known = g.filter((x) => x.adults !== null);
    s.group = { rooms: g.length, adults: known.length ? known.reduce((n, x) => n + x.adults, 0) : null, children: known.reduce((n, x) => n + (x.children || 0), 0) };
  });
  return live;
}

/**
 * 正解（その時刻に生きている予約。bid → truth）から、泊まりの並びを作る。
 * 正解の「大人 0」は、知らせに人数がない予約（じゃらん）か、団体の2部屋目から（人数は1つ目の部屋に合計）
 */
function staysOfTruth(act, info) {
  const stays = [];
  Object.keys(act).forEach((bid) => {
    const tr = act[bid];
    const n = tr.rooms.length;
    const sumA = tr.rooms.reduce((s, r) => s + (r.adults || 0), 0), sumC = tr.rooms.reduce((s, r) => s + (r.children || 0), 0);
    const x = info[bid] || {};
    tr.rooms.forEach((r, i) => {
      const unknown = !(r.adults > 0);
      stays.push({
        room: r.id, checkin: tr.checkin, checkout: tr.checkout, adults: unknown ? null : r.adults, children: unknown ? 0 : (r.children || 0),
        rest: n > 1 && i > 0 && unknown, lead: tr.rooms[0].id,
        group: n > 1 ? { rooms: n, adults: sumA > 0 ? sumA : null, children: sumC } : null,
        abroad: x.site ? !!ABROAD_SITES[x.site] : null, bike: x.bike === undefined ? null : x.bike, time: null
      });
    });
  });
  return stays;
}

/** シートの中身（見出しの行つき）と、組み立てた表を見比べる。null のセルは見ない */
function compare(sheetRows, want, tag) {
  const problems = [];
  let cells = 0;
  const head = sheetRows[0] || [];
  HEAD.forEach((h, c) => { cells += 1; if (head[c] !== h) problems.push(tag + '見出しの' + (c + 1) + '列目が「' + head[c] + '」（正解「' + h + '」）'); });
  const body = sheetRows.slice(1);
  if (body.length !== want.length) problems.push(tag + '行の数が ' + body.length + '（正解 ' + want.length + '）');
  want.forEach((w, i) => {
    const got = body[i] || [];
    if (got.length > HEAD.length && got.slice(HEAD.length).some((v) => !blank(v))) problems.push(tag + w[0] + ' ' + w[1] + ' の右に、決めていない列がある');
    w.forEach((v, c) => {
      if (v === null) return;
      cells += 1;
      const g = got[c] === undefined ? '' : got[c];
      if (g !== v) problems.push(tag + w[0] + ' ' + w[1] + ' の「' + HEAD[c] + '」: シート「' + g + '」／正解「' + v + '」' + (typeof g !== typeof v ? '（文字と数の違い）' : ''));
    });
  });
  return { problems, cells };
}

/**
 * o.ANS: 正解のファイル（rooms・bookings・forms）。o.mails: 流すメール（file・body）。o.mailAns: メールごとの正解（file・bid）
 */
function create(o) {
  const rooms = o.ANS.rooms.map((r) => ({ id: r.id, name: r.name }));
  // 予約ごとの、正解にない物の手がかり（サイト・自転車）
  const info = {};
  Object.keys(o.ANS.bookings || {}).forEach((bid) => { info[bid] = { site: o.ANS.bookings[bid].site || '' }; });
  (o.ANS.forms || []).forEach((f) => {
    const bid = f.ans && f.ans.bid;
    if (!bid) return;
    info[bid] = info[bid] || { site: 'form' };
    if (!info[bid].site) info[bid].site = 'form';
    // フォームのメモに自転車の言葉があれば印が付くのが正解。なければ付かないのが正解（メールの予約は下で見直す）
    if (f.ans.expect === '登録' && f.resp && f.resp.kind === '新規') info[bid].bike = hasBike(f.resp.memo) || !!info[bid].bike;
  });
  const bodyOf = {};
  (o.mails || []).forEach((m) => { bodyOf[m.file || m.id] = String(m.subject || '') + '\n' + String(m.body || ''); });
  (o.mailAns || []).forEach((a) => {
    if (!a.bid) return;
    info[a.bid] = info[a.bid] || { site: a.site || '' };
    // メールのどこかに自転車の言葉がある予約は、プランや要望に入るかどうかが正解にないので見ない。どこにもなければ「付かない」が正解
    if (hasBike(bodyOf[a.file])) info[a.bid].bikeUnknown = true;
    else if (info[a.bid].bike === undefined) info[a.bid].bike = false;
  });
  Object.keys(info).forEach((bid) => { if (info[bid].bikeUnknown) delete info[bid].bike; });

  /**
   * a.sheet: 「清掃用」シート（偽物）。a.ledger: 台帳の表。a.act: その時刻に生きている予約（正解）。a.today。a.defTime: チェックイン時刻（書いていないとき）。
   * a.ledgerOff: 台帳が正解とずれている回か
   */
  function check(a) {
    if (!a.sheet) return { problems: ['清掃用のシートがない'], cells: 0, truthCells: 0, fromLedgerDiff: [] };
    const last = a.sheet.getLastRow();
    const rows = a.sheet.data.slice(0, last).map((r) => (r || []).map((v) => (v === undefined || v === null ? '' : v)));
    const byLedger = compare(rows, buildRows(staysOfLedger(a.ledger, rooms, a.defTime), rooms, a.today), '台帳と違う: ');
    const byTruth = compare(rows, buildRows(staysOfTruth(a.act, info), rooms, a.today), '正解と違う: ');
    return {
      problems: byLedger.problems.concat(a.ledgerOff ? [] : byTruth.problems),
      cells: byLedger.cells, truthCells: a.ledgerOff ? 0 : byTruth.cells,
      fromLedgerDiff: a.ledgerOff ? byTruth.problems : []
    };
  }
  return { check, rooms, info };
}

module.exports = { create, buildRows, staysOfLedger, staysOfTruth, compare, HEAD, DAYS };
