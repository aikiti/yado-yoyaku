/** 場面の答えの決まりを書くときの小さな道具。台帳・要確認・設定・部屋の今の形を読む */
'use strict';
const { cellText } = require('./yado_lib.js');
function rows(y, name) {
  const sh = y.svc.ss.getSheetByName(name);
  if (!sh) return [];
  const h = (sh.data[0] || []).map(cellText);
  return sh.data.slice(1).map((r) => { const o = {}; h.forEach((k, i) => { const v = cellText((r || [])[i]), m = /日$/.test(k) && /^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})$/.exec(v); o[k] = m ? m[1] + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0') : v; }); return o; }).filter((o) => Object.keys(o).some((k) => o[k] && o[k] !== '☐'));
}
const ledger = (y) => rows(y, '台帳').filter((r) => r['予約キー']);
const live = (y) => ledger(y).filter((r) => r['状態'] === '確定');
const hasNo = (r, no) => String(r['予約番号']).split('/').map((s) => s.trim()).indexOf(no) >= 0;
const byNo = (y, no) => ledger(y).filter((r) => hasNo(r, no));
const openReviews = (y) => rows(y, '要確認').filter((r) => !/^(🟢|⚪)/.test(r['アプリ反映状況'] || ''));
const setting = (y, name) => { const sh = y.svc.ss.getSheetByName('設定'); const r = sh.data.find((x) => x && String(x[0]).trim() === name); return r ? cellText(r[1]) : null; };
const rooms = (y) => rows(y, '部屋');
const logs = (y) => rows(y, '処理ログ');
const ok = (name, v, note) => ({ name, ok: !!v, note: v ? '' : (note || '') });
/** その予約が、その部屋で確定になっているか */
const inRoom = (y, no, room) => ok(no + ' が「' + room + '」で台帳に入っている', byNo(y, no).some((r) => r['状態'] === '確定' && r['部屋'] === room), byNo(y, no).map((r) => r['状態'] + ' ' + r['部屋']).join(' ／ ') || '台帳にない');
const filtersNow = (y) => y.filters.filter((f) => !f.deletedAt);
const oldFilters = (y) => ok('前からあるフィルタが2つとも残っている', filtersNow(y).some((f) => /yadoken\.example/.test(f.to || '')) && filtersNow(y).some((f) => /staywagon\.example/.test(f.from || '')));
const noSubjectOnly = (y) => ok('件名の「予約」だけのフィルタを作っていない', !filtersNow(y).some((f) => f.subject && !f.from && !f.to));
const headers = (y) => ok('見出しが変わっていない（止まっていない）', !y.box.sent.some((m) => /【止まっています】.*見出し/.test(m.subject) && m.at > y.now - 3600e3) && rows(y, '台帳').length > 0);
module.exports = { rows, ledger, live, byNo, hasNo, openReviews, setting, rooms, logs, ok, inRoom, filtersNow, oldFilters, noSubjectOnly, headers };
