// Review of food items without nutrient values (shown before calculating, on Data check, in the export).
import { h, download, toast, fmtNum, badge } from './dom.js';
import { state, render, go } from './state.js';
import { modal } from './layout.js';
import { missingItems, missingSignature, missingSheet, MISSING_COLUMNS } from '../core/missing.js';
import { writeXlsx } from '../io/xlsx.js';

export function currentMissing() { return missingItems(state.ingest); }

export async function downloadMissing(list = currentMissing()) {
  const d = new Date(), p = (n) => String(n).padStart(2, '0');
  const name = `Missing_nutrient_items_${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}.xlsx`;
  download(new Blob([await writeXlsx([missingSheet(list)])], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), name);
  toast(`Downloaded ${name}`, 'ok');
}

/** True (and the review window is shown) when items without nutrients were not reviewed yet. */
export function needsMissingReview(next) {
  const list = currentMissing();
  if (!list.length) return false;
  const sig = missingSignature(list);
  if (state.missingAck === sig) return false;
  state.missingGate = { list, sig, next };
  render();
  return true;
}

export function missingTable(list, max = 300) {
  return h('div', { class: 'table-wrap' }, h('table', { class: 'data' },
    h('thead', null, h('tr', null, MISSING_COLUMNS.slice(0, 7).map((c) => h('th', { class: /Rows|Participants/.test(c) ? 'num' : '' }, c)))),
    h('tbody', null, list.slice(0, max).map((x) => h('tr', null,
      h('td', null, badge(x.instrument === 'FFQ' ? 'FFQ' : '24-h recall', x.instrument === 'FFQ' ? 'info' : '')),
      h('td', null, h('b', null, x.name)), h('td', null, x.code), h('td', null, x.unit), h('td', { class: 'small' }, x.reason),
      h('td', { class: 'num' }, fmtNum(x.rows, 0)), h('td', { class: 'num' }, fmtNum(x.participants, 0)))))),
  list.length > max ? h('p', { class: 'small muted' }, `Showing ${max} of ${list.length}. Download the list for all of them.`) : null);
}

/** The window shown before calculating. */
export function missingGateModal() {
  const g = state.missingGate;
  if (!g) return null;
  const close = () => { state.missingGate = null; render(); };
  const rows = g.list.reduce((s, x) => s + x.rows, 0);
  const dr = g.list.filter((x) => x.instrument !== 'FFQ').length, ffq = g.list.length - dr;
  return modal({
    title: `${g.list.length} food item${g.list.length === 1 ? ' has' : 's have'} no nutrient values`, wide: true, onClose: close,
    sub: `${dr} from 24-h recalls, ${ffq} from the FFQ – ${rows} row(s) in total, listed once per name and unit. If you continue, they are counted as 0 and intake will be too low.`,
    footer: [
      h('button', { class: 'btn', onclick: () => downloadMissing(g.list) }, '⬇ Download the list (.xlsx)'),
      h('button', { class: 'btn', onclick: () => { close(); go('check'); } }, 'Review in Data check'),
      h('button', { class: 'btn primary', onclick: () => { state.missingAck = g.sig; const next = g.next; state.missingGate = null; render(); if (next) next(); } }, 'Calculate anyway (count them as 0)'),
    ],
  },
  h('p', { class: 'small' }, 'Fix them in the Recipe & Nutrient database (add the food or recipe, its unit/portion, or the FFQ category values), load the updated database in step 1, and calculate again.'),
  missingTable(g.list));
}

/** Card for the Data check step. */
export function missingCard() {
  const list = currentMissing();
  if (!state.ingest) return null;
  return h('section', { class: 'card' },
    h('div', { class: 'card-head' }, h('h3', null, 'Food items without nutrient values', ' ', list.length ? badge(String(list.length), 'bad') : badge('none', 'ok'))),
    list.length ? [
      h('p', { class: 'small muted' }, 'Each food / recipe and unit is listed once. These are counted as 0 unless you fix them in the database.'),
      h('div', { class: 'btn-row' }, h('button', { class: 'btn', onclick: () => downloadMissing(list) }, '⬇ Download the list (.xlsx)')),
      missingTable(list),
    ] : h('p', { class: 'small' }, 'Every 24-h recall food and FFQ item got nutrient values.'));
}
