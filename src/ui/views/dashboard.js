// Dashboard — one screen to present the results: nutrient cards with mean ± SD, median (Q1, Q3) and
// density curves, food-group summary and a summary table, split by any participant variable.
import { h, clear, select, fmtNum, download, toast } from '../dom.js';
import { state, render, go, nutrientInfo, saveLocal, catalogue, recomputePost, kcalKey } from '../state.js';
import { addEnergyGap, GAP_KEY, REQ_KEY } from '../../core/analysis.js';
import { page, empty, seg, tabs } from '../layout.js';
import { densityChart, horizontalBarChart, groupedBarChart, COLORS } from '../charts.js';
import { observedRows, groupVariables, defaultCuts, parseCuts, splitGroups, describeValues, foodSummary, toCsv } from '../../core/dashboard.js';
import { GRAMS_KEY } from '../../core/harmonise.js';

const MAX_LINES = 8; // colours available for groups

const dec = (v) => (Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : 2);
const num = (v, d = null) => (Number.isFinite(v) ? v.toLocaleString('en-IN', { minimumFractionDigits: d ?? dec(v), maximumFractionDigits: d ?? dec(v) }) : '–');

function usualReady() { return !!(state.approved && !state.resultsStale && state.table); }

/** Rows (one per participant) for the chosen kind of value. */
function measures() {
  const obs = state.ingest.observations;
  const list = [];
  if (usualReady()) list.push(['usual', 'Usual intake']);
  if (obs.some((o) => o.instrument === 'DR')) list.push(['DR', '24-h recall']);
  if (obs.some((o) => o.instrument === 'FFQ')) list.push(['FFQ', 'FFQ']);
  return list;
}

function collect() {
  const d = state.dash;
  const all = measures();
  const measure = all.some((m) => m[0] === d.measure) ? d.measure : all[0][0];
  const keys = state.ingest.nutrientsPresent;
  let rows;
  if (measure === 'usual') rows = d.dropOutliers ? state.table.filter((r) => r.Excluded !== 'Yes') : state.table;
  else rows = addEnergyGap(observedRows(state.ingest.observations, state.ingest.people, measure, keys), kcalKey(keys), state.energy.perKg);
  // The energy gap is offered next to the nutrients, but only shown when it is picked.
  const available = [...keys, GAP_KEY].filter((k) => rows.some((r) => Number.isFinite(r[k])));
  const vars = groupVariables(rows, catalogue().map((n) => n.key));
  const groupVar = vars.find((v) => v.key === d.group) || null;
  const cuts = groupVar?.numeric ? (parseCuts(d.cuts[groupVar.key]).length ? parseCuts(d.cuts[groupVar.key]) : defaultCuts(rows, groupVar.key)) : [];
  const only = vars.find((v) => v.key === d.onlyVar && !v.numeric) || null;
  if (only && d.onlyValue) rows = rows.filter((r) => String(r[only.key]) === d.onlyValue);
  let chosen = (d.nutrients || []).filter((k) => available.includes(k));
  if (!chosen.length) chosen = available.slice(0, 4);
  return { measure, all, rows, available, vars, groupVar, cuts, only, chosen, groups: splitGroups(rows, groupVar?.key || '', cuts) };
}

// "Sex" → "sex", but short names such as WHZ keep their capitals.
const soft = (label) => (/^[A-Z][a-z]/.test(label) ? label[0].toLowerCase() + label.slice(1) : label);
const measureName = (c) => c.all.find((m) => m[0] === c.measure)[1];

function subtitle(c) {
  const bits = [`${measureName(c)}`, `${c.rows.length} participants`];
  if (c.groupVar) bits.push(`by ${soft(c.groupVar.label)}`);
  if (c.only && state.dash.onlyValue) bits.push(`${c.only.label}: ${state.dash.onlyValue} only`);
  if (c.measure === 'usual' && state.dash.dropOutliers) bits.push('flagged outliers left out');
  return bits.join(' · ');
}

const set = (patch) => { Object.assign(state.dash, patch); saveLocal(); render(); };

/** The dashboards made so far; the one on screen is state.dash. */
function dashboards() {
  if (!state.dashes.length) { state.dashes = [state.dash]; state.dashAt = 0; }
  state.dash = state.dashes[state.dashAt] || state.dashes[0];
  return state.dashes;
}

function showDash(i) { state.dashAt = i; state.dash = state.dashes[i]; saveLocal(); render(); }

function addDash() {
  const names = new Set(state.dashes.map((x) => x.title));
  let n = state.dashes.length + 1;
  while (names.has(`Dashboard ${n}`)) n += 1;
  state.dashes.push({ ...state.dash, title: `Dashboard ${n}`, cuts: { ...state.dash.cuts } });
  showDash(state.dashes.length - 1);
  toast(`Dashboard ${n} added as a copy of the last one. Change what it shows, and type over its title to rename it.`, 'ok', 6000);
}

function removeDash() {
  if (!window.confirm(`Remove “${state.dash.title}”? Your data is not touched.`)) return;
  state.dashes.splice(state.dashAt, 1);
  showDash(Math.max(0, state.dashAt - 1));
}

function dashBar(list) {
  return h('nav', { class: 'dash-bar', 'aria-label': 'Your dashboards' },
    list.map((x, i) => h('button', { class: `dash-pick ${i === state.dashAt ? 'on' : ''}`, 'aria-current': i === state.dashAt ? 'page' : null, onclick: () => showDash(i) }, x.title)),
    h('button', { class: 'dash-pick add', onclick: addDash }, '+ New dashboard'),
    list.length > 1 ? h('button', { class: 'dash-pick drop', onclick: removeDash }, 'Remove this one') : null);
}

export function viewDashboard() {
  if (!state.ingest) {
    return page({ eyebrow: 'Dashboard', title: 'Dashboard' }, empty('▦', 'Load your 24-h recall, FFQ and recipe–nutrient files first.', h('button', { class: 'btn primary', onclick: () => go('data') }, '← Load data')));
  }
  if (!measures().length) return page({ eyebrow: 'Dashboard', title: 'Dashboard' }, empty('▦', 'No 24-h recall or FFQ values were found in the files.'));
  const list = dashboards();
  const c = collect();
  const d = state.dash;
  const body = d.tab === 'foods' ? foodsTab(c) : d.tab === 'table' ? tableTab(c) : nutrientsTab(c);
  const dash = h('div', { class: 'dash', id: 'dash' },
    h('header', { class: 'dash-hero' },
      h('div', null,
        h('input', { class: 'dash-title', id: 'dash-title', 'aria-label': 'Dashboard title', value: d.title, onchange: (e) => set({ title: e.target.value.trim() || 'Nutrient intake dashboard' }) }),
        h('p', { class: 'dash-sub' }, subtitle(c))),
      h('div', { class: 'dash-actions no-export' },
        h('button', { class: 'btn on-hero', onclick: present }, document.body.classList.contains('presenting') ? '✕ Stop presenting' : '▶ Present'),
        h('button', { class: 'btn on-hero', onclick: () => savePage(c) }, '⤓ Download page'),
        h('button', { class: 'btn on-hero', onclick: () => saveCsv(c) }, '⤓ Table (CSV)'),
        h('button', { class: 'btn on-hero', onclick: () => window.print() }, '⎙ Print / PDF'))),
    controls(c),
    kpis(c),
    body,
    h('p', { class: 'dash-foot' }, footnote(c)));
  const quick = state.quickRun ? h('p', { class: 'quick-note no-export' }, 'Calculated with the recommended settings. ', h('button', { class: 'btn small ghost', onclick: () => go('model') }, 'Review the models')) : null;
  return h('div', { class: 'page dash-page' }, quick, dashBar(list), dash);
}

function footnote(c) {
  const what = { usual: 'Usual intake: long-run average daily intake estimated with a measurement-error model.', DR: '24-h recall: each participant’s total intake per day — all foods of a recall day added up (with 2+ recalls, the average of the daily totals). A single day is not usual intake.', FFQ: 'FFQ: each participant’s total intake per day from the food-frequency questionnaire (all FFQ items added up).' }[c.measure];
  return `${what} Mean ± SD and median (Q1, Q3) are across participants. ${usualReady() ? '' : 'Usual intake appears here after the models are approved.'}`;
}

function controls(c) {
  const d = state.dash;
  return h('div', { class: 'dash-controls no-export' },
    h('div', { class: 'ctl' }, h('span', null, 'Values'), seg(c.all, c.measure, (v) => set({ measure: v }))),
    h('label', { class: 'ctl' }, h('span', null, 'Group by'), select([['', 'No grouping'], ...c.vars.map((v) => [v.key, v.label])], c.groupVar?.key || '', (v) => set({ group: v }))),
    c.groupVar?.numeric ? h('label', { class: 'ctl' }, h('span', null, 'Cut points (e.g. 30, 48)'), h('input', { type: 'text', id: 'dash-cuts', value: c.cuts.join(', '), onchange: (e) => set({ cuts: { ...d.cuts, [c.groupVar.key]: e.target.value } }) })) : null,
    h('label', { class: 'ctl' }, h('span', null, 'Show only'), select([['', 'Everybody'], ...c.vars.filter((v) => !v.numeric).flatMap((v) => v.levels.map((l) => [`${v.key}\u0001${l}`, `${v.label}: ${l}`]))], c.only && d.onlyValue ? `${c.only.key}\u0001${d.onlyValue}` : '', (v) => { const [onlyVar, onlyValue] = v.split('\u0001'); set({ onlyVar: onlyVar || '', onlyValue: onlyValue || '' }); })),
    c.measure === 'usual' ? h('label', { class: 'switch' }, h('input', { type: 'checkbox', checked: d.dropOutliers, onchange: (e) => set({ dropOutliers: e.target.checked }) }), `Leave out flagged outliers (${state.table.filter((r) => r.Excluded === 'Yes').length} of ${state.table.length})`) : null,
    c.chosen.includes(GAP_KEY) ? h('label', { class: 'ctl' }, h('span', null, 'Energy required (kcal per kg per day)'), h('input', { type: 'number', id: 'dash-perkg', min: '1', step: '1', value: state.energy.perKg, onchange: (e) => { const v = Number(e.target.value); if (v > 0) { state.energy.perKg = v; recomputePost(); saveLocal(); } render(); } })) : null,
    h('div', { class: 'ctl wide' }, h('span', null, 'Nutrients'),
      h('div', { class: 'chips' }, c.available.map((k) => {
        const on = c.chosen.includes(k);
        return h('button', { class: `pick ${on ? 'on' : ''}`, 'aria-pressed': on, onclick: () => set({ nutrients: on ? c.chosen.filter((x) => x !== k) : c.available.filter((x) => x === k || c.chosen.includes(x)) }) }, nutrientInfo(k).label);
      }))),
    h('div', { class: 'ctl wide dash-tabs' }, tabs([['nutrients', 'Nutrients'], ['foods', 'Food groups'], ['table', 'Summary table']], d.tab, (k) => set({ tab: k }))));
}

function kpi(value, label, extra = null) {
  return h('div', { class: 'kpi' }, h('b', null, value), h('span', null, label), extra ? h('em', null, extra) : null);
}

function kpis(c) {
  const sex = splitGroups(c.rows.filter((r) => r.sex), 'sex');
  const age = c.rows.some((r) => Number.isFinite(Number(r.ageMonths))) ? describeValues(c.rows.map((r) => ({ a: r.ageMonths === null || r.ageMonths === undefined ? null : Number(r.ageMonths) })), 'a') : null;
  const energy = c.available.find((k) => k === 'Energy.Kcal');
  const macro = energy ? [['Protein.g', 4, 'protein'], ['Total_Fat.g', 9, 'fat'], ['CHO.g', 4, 'carbohydrate']].map(([k, kc, name]) => {
    if (!c.available.includes(k)) return null;
    const share = c.rows.filter((r) => r[energy] > 0 && Number.isFinite(r[k])).map((r) => (100 * r[k] * kc) / r[energy]);
    return share.length ? `${Math.round(share.reduce((a, b) => a + b, 0) / share.length)}% ${name}` : null;
  }).filter(Boolean) : [];
  return h('div', { class: 'kpis' },
    kpi(num(c.rows.length, 0), 'participants', sex.length && sex[0].rows.length ? sex.map((g) => `${g.rows.length} ${g.name.toLowerCase()}`).join(' · ') : null),
    age && age.n ? kpi(age.mean >= 72 ? `${num(age.mean / 12, 1)} y` : `${num(age.mean, 1)} mo`, 'mean age', age.mean >= 72 ? `SD ${num(age.sd / 12, 1)}` : `SD ${num(age.sd, 1)}`) : null,
    energy ? kpi(num(describeValues(c.rows, energy).mean, 0), 'kcal per day (mean)', `median ${num(describeValues(c.rows, energy).median, 0)}`) : null,
    macro.length ? kpi(macro[0], 'of energy (mean)', macro.slice(1).join(' · ') || null) : null,
    c.groupVar ? kpi(String(c.groups.length), `groups by ${soft(c.groupVar.label)}`, c.groups.map((g) => g.rows.length).join(' / ') + ' people') : null);
}

function nutrientsTab(c) {
  const shown = c.groups.slice().sort((a, b) => b.rows.length - a.rows.length).slice(0, MAX_LINES);
  const lines = c.groups.filter((g) => shown.includes(g));
  const colour = (g) => (lines.includes(g) ? COLORS[lines.indexOf(g) % COLORS.length] : '#94a3b8');
  return h('div', { class: 'dash-grid' }, c.chosen.map((k) => {
    const info = nutrientInfo(k);
    const ear = state.ear?.[k]?.ear;
    const all = describeValues(c.rows, k, ear);
    const by = c.groups.map((g) => ({ g, s: describeValues(g.rows, k, ear) }));
    const gap = k === GAP_KEY && all.n ? { need: describeValues(c.rows.filter((r) => Number.isFinite(r[GAP_KEY])), REQ_KEY).mean, short: (100 * all.values.filter((v) => v > 0).length) / all.n } : null;
    const enough = lines.filter((g) => describeValues(g.rows, k).n >= 3);
    return h('section', { class: 'dash-card' },
      h('h2', null, info.label),
      h('div', { class: 'big' },
        h('div', null, h('b', null, `${num(all.mean)} ± ${num(all.sd)}`), h('span', null, 'mean ± SD')),
        h('div', null, h('b', null, num(all.median)), h('span', null, `median (Q1 ${num(all.q1)}, Q3 ${num(all.q3)})`)),
        all.below !== null ? h('div', null, h('b', null, `${num(all.below, 1)}%`), h('span', null, `below EAR ${ear}`)) : null,
        gap ? h('div', null, h('b', null, `${num(gap.short, 1)}%`), h('span', null, 'eat less than required')) : null),
      gap ? h('p', { class: 'muted small' }, `Gap = energy required (${state.energy.perKg} kcal × weight in kg; mean ${num(gap.need, 0)} kcal) − intake. Above 0 means short of energy. Breast milk counts only if you added it under Adjustments.`) : null,
      enough.length ? densityChart(enough.map((g) => ({ name: g.name, values: describeValues(g.rows, k).values, color: colour(g) })), { xLabel: info.unit || info.label, note: '' }) : h('p', { class: 'muted small' }, 'At least 3 values are needed for a density curve.'),
      c.groupVar ? h('table', { class: 'data compact' },
        h('thead', null, h('tr', null, ['Group', 'n', 'Mean ± SD', 'Median (Q1, Q3)', all.below !== null ? '% below EAR' : null].filter(Boolean).map((t, i) => h('th', { class: i ? 'num' : '' }, t)))),
        h('tbody', null, by.map(({ g, s }) => h('tr', null,
          h('td', null, h('span', { class: 'swatch', style: { background: colour(g) } }), g.name),
          h('td', { class: 'num' }, String(s.n)),
          h('td', { class: 'num' }, s.n === 1 ? num(s.mean) : `${num(s.mean)} ± ${num(s.sd)}`),
          h('td', { class: 'num' }, `${num(s.median)} (${num(s.q1)}, ${num(s.q3)})`),
          all.below !== null ? h('td', { class: 'num' }, s.below === null ? '–' : num(s.below, 1)) : null)))) : null,
      c.groups.length > MAX_LINES ? h('p', { class: 'muted small' }, `Curves are drawn for the ${MAX_LINES} largest groups.`) : null);
  }));
}

let foodFind = ''; // what is typed in the food-group search box

/** The food-group numbers as they are on screen (also used for the CSV). */
function foodData(c) {
  const instruments = ['DR', 'FFQ'].filter((i) => state.ingest.items.some((r) => r.instrument === i));
  if (!instruments.length) return null;
  const instrument = c.measure === 'FFQ' && instruments.includes('FFQ') ? 'FFQ' : instruments.includes('DR') ? 'DR' : instruments[0];
  const keys = state.ingest.nutrientsPresent;
  const value = keys.includes(state.dash.foodValue) ? state.dash.foodValue : 'grams';
  const info = value === 'grams' ? nutrientInfo(GRAMS_KEY) : nutrientInfo(value);
  const groups = c.groups.slice(0, MAX_LINES);
  const { foods } = foodSummary(state.ingest.items, keys, instrument, groups, value, state.dash.splitRecipes ? 'disaggregate' : 'item');
  return { instruments, instrument, keys, value, info, groups, foods };
}

function foodRows(c, f) {
  const who = c.groupVar ? f.groups.map((g) => g.name) : [];
  const head = ['Food group', 'Mean', 'SD', 'Median', 'Q1', 'Q3', 'Share %', 'Eaten by %', ...who.map((n) => `Mean: ${n}`)];
  return [head, ...f.foods.map((x) => [x.food, x.overall, x.sd, x.median, x.q1, x.q3, x.pct, x.consumers, ...(c.groupVar ? x.byGroup : [])])];
}

function foodsTab(c) {
  const data = foodData(c);
  if (!data) return h('div', { class: 'dash-card' }, h('p', null, 'The food-group summary needs item-level files (one row per food eaten). Your files give nutrient totals only.'));
  const { instruments, instrument, keys, value, info, groups, foods } = data;
  const unit = info.unit ? ` ${info.unit}` : '';
  const chooser = h('label', { class: 'ctl no-export' }, h('span', null, 'Compare food groups by'), select([['grams', 'Amount eaten (g)'], ...keys.map((k) => [k, nutrientInfo(k).label])], value, (v) => set({ foodValue: v })));
  const split = value !== 'grams' && instrument === 'DR' ? h('label', { class: 'switch no-export' }, h('input', { type: 'checkbox', checked: state.dash.splitRecipes, onchange: (e) => set({ splitRecipes: e.target.checked }) }), 'Split recipes into their ingredients') : null;
  if (!foods.length) return h('div', { class: 'dash-card' }, chooser, h('p', null, 'No amounts are available for this choice.'));
  const top = foods.slice(0, 12);
  return h('div', null, h('div', { class: 'food-ctl' }, chooser, split),
    h('div', { class: 'dash-grid' },
      h('section', { class: 'dash-card' }, h('h2', null, `${info.label} from each food group`), h('p', { class: 'muted small' }, `${instrument === 'DR' ? '24-h recall' : 'FFQ'} · mean per person per day`),
        horizontalBarChart(top.map((f, i) => ({ label: f.food, value: f.overall, color: COLORS[i % COLORS.length] })), { valueLabel: 'Mean per day', unit })),
      c.groupVar ? h('section', { class: 'dash-card' }, h('h2', null, `Top food groups by ${soft(c.groupVar.label)}`), h('p', { class: 'muted small' }, `${info.label}, mean per person per day`),
        groupedBarChart(top.slice(0, 5).map((f) => (f.food.length > 16 ? `${f.food.slice(0, 15)}…` : f.food)), groups.map((g, i) => ({ name: g.name, color: COLORS[i % COLORS.length], values: top.slice(0, 5).map((f) => (Number.isFinite(f.byGroup[i]) ? f.byGroup[i] : 0)) })), { yLabel: info.unit })) : null),
    h('section', { class: 'dash-card' }, h('h2', null, 'Food group table'),
      h('input', { type: 'search', id: 'food-find', class: 'food-find no-export', placeholder: 'Find a food group…', 'aria-label': 'Find a food group', value: foodFind, oninput: (e) => { foodFind = e.target.value; filterFoods(e.target.closest('section')); } }),
      h('div', { class: 'table-wrap' }, h('table', { class: 'data' },
        h('thead', null, h('tr', null, h('th', null, 'Food group'), h('th', { class: 'num' }, `Mean ± SD${unit}`), h('th', { class: 'num' }, 'Median (Q1, Q3)'), h('th', { class: 'num' }, 'Share %'), h('th', { class: 'num' }, 'Eaten by %'), c.groupVar ? groups.map((g) => h('th', { class: 'num' }, g.name)) : null)),
        h('tbody', null, foods.map((f) => h('tr', null, h('td', null, f.food), h('td', { class: 'num' }, Number.isFinite(f.sd) ? `${num(f.overall)} ± ${num(f.sd)}` : num(f.overall)), h('td', { class: 'num' }, `${num(f.median)} (${num(f.q1)}, ${num(f.q3)})`), h('td', { class: 'num' }, num(f.pct, 1)), h('td', { class: 'num' }, num(f.consumers, 0)), c.groupVar ? f.byGroup.map((v) => h('td', { class: 'num' }, num(v))) : null)))))));
}

function filterFoods(section) {
  const q = foodFind.trim().toLowerCase();
  section.querySelectorAll('tbody tr').forEach((tr) => { tr.hidden = !!q && !tr.firstChild.textContent.toLowerCase().includes(q); });
}

function summaryLines(c) {
  const head = ['Nutrient', 'Group', 'n', 'Mean', 'SD', 'Median', 'Q1', 'Q3'];
  const lines = [];
  for (const k of c.chosen) {
    const list = c.groupVar ? [...c.groups, { name: 'All', rows: c.rows }] : c.groups;
    for (const g of list) {
      const s = describeValues(g.rows, k);
      lines.push([nutrientInfo(k).label, g.name, s.n, s.mean, s.sd, s.median, s.q1, s.q3]);
    }
  }
  return [head, ...lines];
}

function tableTab(c) {
  const [head, ...lines] = summaryLines(c);
  return h('section', { class: 'dash-card' }, h('h2', null, 'Summary of the chosen nutrients'),
    h('div', { class: 'table-wrap' }, h('table', { class: 'data' },
      h('thead', null, h('tr', null, head.map((t, i) => h('th', { class: i > 1 ? 'num' : '' }, t)))),
      h('tbody', null, lines.map((l) => h('tr', { class: l[1] === 'All' ? 'total' : '' }, l.map((v, i) => h('td', { class: i > 1 ? 'num' : '' }, i > 2 ? num(v) : String(v)))))))));
}

function saveCsv(c) {
  const food = state.dash.tab === 'foods' ? foodData(c) : null;
  const [head, ...lines] = food ? foodRows(c, food) : summaryLines(c);
  const round = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 10000) / 10000 : v);
  download(new Blob([`\ufeff${toCsv([head, ...lines.map((l) => l.map(round))])}`], { type: 'text/csv' }), food ? 'food_group_summary.csv' : 'nutrient_summary.csv');
}

/** A single HTML file of what is on screen: summaries and charts only, no participant rows. */
function savePage(c) {
  const copy = document.getElementById('dash').cloneNode(true);
  copy.querySelectorAll('.no-export, .chart-tip').forEach((n) => n.remove());
  copy.querySelectorAll('tr[hidden]').forEach((n) => n.removeAttribute('hidden')); // the saved page has no search box
  const title = state.dash.title;
  const input = copy.querySelector('.dash-title');
  if (input) { const t = document.createElement('h1'); t.className = 'dash-title'; t.textContent = title; input.replaceWith(t); }
  const esc = (s) => s.replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[ch]);
  const css = [...document.querySelectorAll('style')].map((s) => s.textContent).join('\n');
  const html = `<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<title>${esc(title)}</title><style>${css}</style></head><body class="exported">${copy.outerHTML}</body></html>`;
  download(new Blob([html], { type: 'text/html' }), 'nutrient_dashboard.html');
  toast(`Saved. Open the file in any browser to show “${title}” anywhere.`, 'ok', 6000);
}

function present() {
  const on = !document.body.classList.contains('presenting');
  document.body.classList.toggle('presenting', on);
  try {
    if (on) document.documentElement.requestFullscreen?.();
    else if (document.fullscreenElement) document.exitFullscreen?.();
  } catch (e) { /* full screen is optional */ }
  render();
}

document.addEventListener?.('keydown', (e) => {
  if (e.key === 'Escape' && document.body.classList.contains('presenting')) present();
});
