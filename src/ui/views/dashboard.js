// Dashboard — one screen to present the results: nutrient cards with mean ± SD, median (Q1, Q3) and
// density curves, food-group summary and a summary table, split by any participant variable.
import { h, clear, select, fmtNum, download, toast } from '../dom.js';
import { state, render, go, nutrientInfo, saveLocal, catalogue, recomputePost, kcalKey } from '../state.js';
import { addEnergyGap, GAP_KEY, REQ_KEY } from '../../core/analysis.js';
import { page, empty, seg, tabs, modal } from '../layout.js';
import { densityChart, horizontalBarChart, groupedBarChart, pointsChart, COLORS } from '../charts.js';
import { observedRows, groupVariables, defaultCuts, parseCuts, splitGroups, describeValues, foodSummary, toCsv } from '../../core/dashboard.js';
import { GRAMS_KEY } from '../../core/harmonise.js';
import { Z_COL_RE } from '../../core/ingest.js';
import { matchKey } from '../../io/table.js';
import { fgData } from './foodgroups.js';
import { runFoodGroups } from '../../core/foodgroups.js';
import { badge } from '../dom.js';

const SET_COLORS = { DR: COLORS[0], FFQ: COLORS[1], usual: COLORS[2] };
const SET_NAMES = { DR: '24-h recall', FFQ: 'FFQ', usual: 'Usual intake' };
let tail = null; // { k, x, ref } — a clicked tail of a density curve
let person = null; // { pid, list } — the participant window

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
  if (list.length >= 2) list.push(['all', 'All together']);
  return list;
}

/** One row per participant for one kind of value, with the energy requirement and gap. */
function rowsFor(measure) {
  const keys = state.ingest.nutrientsPresent;
  const ek = kcalKey(keys);
  if (measure === 'usual') return addEnergyGap(state.dash.dropOutliers ? state.table.filter((r) => r.Excluded !== 'Yes') : state.table, ek, state.energy.perKg);
  return addEnergyGap(observedRows(state.ingest.observations, state.ingest.people, measure, keys), ek, state.energy.perKg);
}

function collect() {
  const d = state.dash;
  const all = measures();
  const measure = all.some((m) => m[0] === d.measure) ? d.measure : all[0][0];
  const keys = state.ingest.nutrientsPresent;
  const real = all.filter((m) => m[0] !== 'all').map((m) => m[0]);
  const setKeys = measure === 'all' ? real : [measure];
  let rows = rowsFor(setKeys[0]);
  // The energy gap is offered next to the nutrients, but only shown when it is picked.
  const available = [...keys, GAP_KEY].filter((k) => rows.some((r) => Number.isFinite(r[k])));
  const vars = groupVariables(rows, catalogue().map((n) => n.key));
  const groupVar = vars.find((v) => v.key === d.group) || null;
  const cuts = groupVar?.numeric ? (parseCuts(d.cuts[groupVar.key]).length ? parseCuts(d.cuts[groupVar.key]) : defaultCuts(rows, groupVar.key)) : [];
  const only = vars.find((v) => v.key === d.onlyVar && !v.numeric) || null;
  const keep = (list) => (only && d.onlyValue ? list.filter((r) => String(r[only.key]) === d.onlyValue) : list);
  rows = keep(rows);
  const sets = setKeys.map((m, i) => ({ key: m, name: SET_NAMES[m], color: SET_COLORS[m], rows: i === 0 ? rows : keep(rowsFor(m)) }));
  let chosen = (d.nutrients || []).filter((k) => available.includes(k));
  if (!chosen.length) chosen = available.slice(0, 4);
  const zKeys = [...new Set(rows.flatMap((r) => Object.keys(r).filter((k) => Z_COL_RE.test(k) && Number.isFinite(Number(r[k])) && r[k] !== null && r[k] !== '')))];
  const together = measure === 'all';
  return { measure, all, rows, sets, together, ek: kcalKey(keys), zKeys, available, vars, groupVar: together ? null : groupVar, cuts, only, chosen, groups: splitGroups(rows, together ? '' : groupVar?.key || '', cuts) };
}

// "Sex" → "sex", but short names such as WHZ keep their capitals.
const soft = (label) => (/^[A-Z][a-z]/.test(label) ? label[0].toLowerCase() + label.slice(1) : label);
const measureName = (c) => (c.together ? c.sets.map((x) => x.name).join(' + ') : c.all.find((m) => m[0] === c.measure)[1]);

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
  const body = d.tab === 'foods' ? foodsTab(c) : d.tab === 'table' ? tableTab(c) : d.tab === 'growth' && c.zKeys.length && c.ek ? growthTab(c) : nutrientsTab(c);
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
    h('p', { class: 'dash-foot' }, footnote(c)),
    h('div', { class: 'no-export' }, person ? personWindow(c) : tail ? tailWindow(c) : null));
  const quick = state.quickRun ? h('p', { class: 'quick-note no-export' }, 'Calculated with the recommended settings. ', h('button', { class: 'btn small ghost', onclick: () => go('model') }, 'Review the models')) : null;
  return h('div', { class: 'page dash-page' }, quick, dashBar(list), dash);
}

function footnote(c) {
  if (c.together) return `${c.sets.map((x) => x.name).join(', ')} on one chart, for the same participants' values: 24-h recall = each participant’s total intake per day (all foods of a recall day added up; with 2+ recalls, the average of the daily totals); FFQ = total per day from the questionnaire; usual intake = model estimate. Click a tail of a curve to see those participants.`;
  const what = { usual: 'Usual intake: long-run average daily intake estimated with a measurement-error model.', DR: '24-h recall: each participant’s total intake per day — all foods of a recall day added up (with 2+ recalls, the average of the daily totals). A single day is not usual intake.', FFQ: 'FFQ: each participant’s total intake per day from the food-frequency questionnaire (all FFQ items added up).' }[c.measure];
  return `${what} Mean ± SD and median (Q1, Q3) are across participants. ${usualReady() ? '' : 'Usual intake appears here after the models are approved.'}`;
}

function controls(c) {
  const d = state.dash;
  return h('div', { class: 'dash-controls no-export' },
    h('div', { class: 'ctl' }, h('span', null, 'Values'), seg(c.all, c.measure, (v) => set({ measure: v }))),
    c.together ? h('div', { class: 'ctl' }, h('span', null, 'Group by'), h('em', { class: 'muted small' }, 'not used when all three are shown together')) : h('label', { class: 'ctl' }, h('span', null, 'Group by'), select([['', 'No grouping'], ...c.vars.map((v) => [v.key, v.label])], c.groupVar?.key || '', (v) => set({ group: v }))),
    c.groupVar?.numeric ? h('label', { class: 'ctl' }, h('span', null, 'Cut points (e.g. 30, 48)'), h('input', { type: 'text', id: 'dash-cuts', value: c.cuts.join(', '), onchange: (e) => set({ cuts: { ...d.cuts, [c.groupVar.key]: e.target.value } }) })) : null,
    h('label', { class: 'ctl' }, h('span', null, 'Show only'), select([['', 'Everybody'], ...c.vars.filter((v) => !v.numeric).flatMap((v) => v.levels.map((l) => [`${v.key}\u0001${l}`, `${v.label}: ${l}`]))], c.only && d.onlyValue ? `${c.only.key}\u0001${d.onlyValue}` : '', (v) => { const [onlyVar, onlyValue] = v.split('\u0001'); set({ onlyVar: onlyVar || '', onlyValue: onlyValue || '' }); })),
    c.measure === 'usual' ? h('label', { class: 'switch' }, h('input', { type: 'checkbox', checked: d.dropOutliers, onchange: (e) => set({ dropOutliers: e.target.checked }) }), `Leave out flagged outliers (${state.table.filter((r) => r.Excluded === 'Yes').length} of ${state.table.length})`) : null,
    c.chosen.includes(GAP_KEY) || c.chosen.includes(c.ek) || d.tab === 'growth' ? h('label', { class: 'ctl' }, h('span', null, 'Energy required (kcal per kg per day)'), h('input', { type: 'number', id: 'dash-perkg', min: '1', step: '1', value: state.energy.perKg, onchange: (e) => { const v = Number(e.target.value); if (v > 0) { state.energy.perKg = v; recomputePost(); saveLocal(); } render(); } })) : null,
    h('div', { class: 'ctl wide' }, h('span', null, 'Nutrients'),
      h('div', { class: 'chips' }, c.available.map((k) => {
        const on = c.chosen.includes(k);
        return h('button', { class: `pick ${on ? 'on' : ''}`, 'aria-pressed': on, onclick: () => set({ nutrients: on ? c.chosen.filter((x) => x !== k) : c.available.filter((x) => x === k || c.chosen.includes(x)) }) }, nutrientInfo(k).label);
      }))),
    h('div', { class: 'ctl wide dash-tabs' }, tabs([['nutrients', 'Nutrients'], ['foods', 'Food groups'], c.zKeys.length && c.ek ? ['growth', 'Energy & z-scores'] : null, ['table', 'Summary table']].filter(Boolean), d.tab, (k) => set({ tab: k }))));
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

/** Energy against each participant's own requirement (perKg × weight). */
function energyStats(rows, ek) {
  const rs = rows.filter((r) => Number.isFinite(r[ek]) && Number.isFinite(r[REQ_KEY]));
  if (!rs.length) return null;
  const below = rs.filter((r) => r[ek] < r[REQ_KEY]).length;
  return { n: rs.length, need: rs.reduce((a, r) => a + r[REQ_KEY], 0) / rs.length, below: (100 * below) / rs.length, above: (100 * (rs.length - below)) / rs.length };
}

function energyNote(c, rows) {
  const e = energyStats(rows, c.ek);
  if (!e) return h('p', { class: 'muted small' }, `The energy requirement (${state.energy.perKg} kcal/kg/day) needs the participants' weight (anthropometry file).`);
  return h('div', { class: 'energy-req' },
    h('span', { class: 'req-line' }), ` Average energy requirement ${num(e.need, 0)} kcal/day (${state.energy.perKg} kcal/kg × weight, n = ${e.n}) · `,
    h('b', { class: 'below' }, `${num(e.below, 1)}% below`), ' · ', h('b', { class: 'above' }, `${num(e.above, 1)}% at or above`), ' their own requirement');
}

function reqLine(c, rows, k) {
  if (k !== c.ek) return [];
  const e = energyStats(rows, c.ek);
  return e ? [{ x: e.need, label: `Average requirement (${state.energy.perKg} kcal/kg/day)`, color: '#b91c1c' }] : [];
}

function pickTail(k, ref) { return (x) => { tail = { k, x, ref }; render(); }; }

function togetherCard(c, k) {
  const info = nutrientInfo(k);
  const stats = c.sets.map((x) => ({ x, s: describeValues(x.rows, k) }));
  const curves = stats.filter(({ s }) => s.n >= 3).map(({ x, s }) => ({ name: x.name, values: s.values, color: x.color }));
  return h('section', { class: 'dash-card' },
    h('h2', null, info.label),
    h('table', { class: 'data compact' },
      h('thead', null, h('tr', null, ['', 'n', 'Mean ± SD', 'Median (Q1, Q3)', k === c.ek ? '% below requirement' : null].filter((t) => t !== null).map((t, i) => h('th', { class: i ? 'num' : '' }, t)))),
      h('tbody', null, stats.map(({ x, s }) => h('tr', null,
        h('td', null, h('span', { class: 'swatch', style: { background: x.color } }), x.name),
        h('td', { class: 'num' }, String(s.n)),
        h('td', { class: 'num' }, `${num(s.mean)} ± ${num(s.sd)}`),
        h('td', { class: 'num' }, `${num(s.median)} (${num(s.q1)}, ${num(s.q3)})`),
        k === c.ek ? h('td', { class: 'num' }, (() => { const e = energyStats(x.rows, c.ek); return e ? `${num(e.below, 1)}%` : '–'; })()) : null)))),
    k === c.ek ? energyNote(c, c.sets[0].rows) : null,
    curves.length ? densityChart(curves, { xLabel: info.unit || info.label, note: 'Click a tail of a curve to list the participants beyond that point.', refLines: reqLine(c, c.sets[0].rows, k), onPick: pickTail(k, c.sets[0].key) }) : h('p', { class: 'muted small' }, 'At least 3 values are needed for a density curve.'));
}

function nutrientsTab(c) {
  if (c.together) return h('div', { class: 'dash-grid' }, c.chosen.filter((k) => k !== GAP_KEY).map((k) => togetherCard(c, k)));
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
      k === c.ek ? energyNote(c, c.rows) : null,
      enough.length ? densityChart(enough.map((g) => ({ name: g.name, values: describeValues(g.rows, k).values, color: colour(g) })), { xLabel: info.unit || info.label, note: 'Click a tail of a curve to list the participants beyond that point.', refLines: reqLine(c, c.rows, k), onPick: pickTail(k, c.measure) }) : h('p', { class: 'muted small' }, 'At least 3 values are needed for a density curve.'),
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
  const instrument = c.measure === 'FFQ' && state.dash.foodSource !== 'usual' && instruments.includes('FFQ') ? 'FFQ' : instruments.includes('DR') ? 'DR' : instruments[0];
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
  const src = state.dash.foodSource === 'usual' ? 'usual' : instrument;
  const srcCtl = h('div', { class: 'ctl no-export' }, h('span', null, 'Values from'), seg([...instruments.map((i) => [i, i === 'DR' ? '24-h recall' : 'FFQ']), ['usual', 'Usual intake (DR + FFQ model)']], src, (v) => set(v === 'usual' ? { foodSource: 'usual' } : { foodSource: '', measure: v })));
  const chooser = h('label', { class: 'ctl no-export' }, h('span', null, 'Compare food groups by'), select([['grams', 'Amount eaten (g)'], ...keys.map((k) => [k, nutrientInfo(k).label])], value, (v) => set({ foodValue: v })));
  const split = value !== 'grams' && instrument === 'DR' ? h('label', { class: 'switch no-export' }, h('input', { type: 'checkbox', checked: state.dash.splitRecipes, onchange: (e) => set({ splitRecipes: e.target.checked }) }), 'Split recipes into their ingredients') : null;
  if (src === 'usual') return h('div', null, h('div', { class: 'food-ctl' }, srcCtl, chooser), fgUsualSection(c, value));
  if (!foods.length) return h('div', { class: 'dash-card' }, srcCtl, chooser, h('p', null, 'No amounts are available for this choice.'));
  const top = foods.slice(0, 12);
  return h('div', null, h('div', { class: 'food-ctl' }, srcCtl, chooser, split),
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

// ---------- tails of a curve: who is there ----------
/** All values of one participant: pid → {DR, FFQ, usual, req, info}. */
function valueIndex(c, k) {
  const m = new Map();
  for (const x of c.sets.length > 1 ? c.sets : measures().filter((q) => q[0] !== 'all').map((q) => ({ key: q[0], rows: rowsFor(q[0]) }))) {
    for (const r of x.rows) {
      if (!m.has(r.pid)) m.set(r.pid, { pid: r.pid, info: r });
      const e = m.get(r.pid);
      e[x.key] = r[k];
      if (Number.isFinite(r[REQ_KEY])) e.req = r[REQ_KEY];
    }
  }
  return m;
}

function tailWindow(c) {
  const { k, x } = tail;
  const info = nutrientInfo(k);
  const refs = (c.sets.length > 1 ? c.sets : [c.sets[0]]).map((q) => q.key);
  const ref = refs.includes(tail.ref) ? tail.ref : refs[0];
  const idx = valueIndex(c, k);
  const refSet = c.sets.find((q) => q.key === ref) || c.sets[0];
  const vals = refSet.rows.map((r) => r[k]).filter(Number.isFinite).sort((a, b) => a - b);
  const median = vals.length ? vals[Math.floor(vals.length / 2)] : 0;
  const upper = x >= median;
  const inTail = refSet.rows.filter((r) => Number.isFinite(r[k]) && (upper ? r[k] >= x : r[k] <= x)).sort((a, b) => (upper ? b[k] - a[k] : a[k] - b[k]));
  const list = inTail.map((r) => r.pid);
  const close = () => { tail = null; render(); };
  const shown = measures().filter((q) => q[0] !== 'all').map((q) => q[0]);
  const unit = info.unit ? ` ${info.unit}` : '';
  return modal({
    title: `${info.label}: ${SET_NAMES[ref]} ${upper ? '≥' : '≤'} ${num(x)}${unit}`, wide: true, onClose: close,
    sub: `${upper ? 'Upper' : 'Lower'} tail: ${list.length} of ${vals.length} participants (${num((100 * list.length) / (vals.length || 1), 1)}%), ${upper ? 'highest' : 'lowest'} first. Click a participant to see their 24-h recall and FFQ.`,
    footer: [h('button', { class: 'btn primary', onclick: close }, 'Close')],
  },
  refs.length > 1 ? h('div', { class: 'row-inline' }, h('span', { class: 'muted' }, 'Tail of: '), seg(refs.map((r) => [r, SET_NAMES[r]]), ref, (v) => { tail = { ...tail, ref: v }; render(); })) : null,
  list.length ? h('div', { class: 'table-wrap tail-list' }, h('table', { class: 'data clickable' },
    h('thead', null, h('tr', null, h('th', null, 'Participant'), h('th', null, 'Sex'), h('th', { class: 'num' }, 'Age (mo)'), h('th', { class: 'num' }, 'Weight (kg)'),
      shown.map((q) => h('th', { class: 'num' }, `${SET_NAMES[q]}${unit}`)), k === c.ek ? h('th', { class: 'num' }, 'Requirement (kcal)') : null)),
    h('tbody', null, list.map((pid) => {
      const e = idx.get(pid) || { info: {} };
      return h('tr', { tabindex: 0, onclick: () => { person = { pid, list, k }; render(); }, onkeydown: (ev) => { if (ev.key === 'Enter') { person = { pid, list, k }; render(); } } },
        h('td', null, h('b', { class: 'linkish' }, pid)), h('td', null, e.info.sex || ''), h('td', { class: 'num' }, num(Number(e.info.ageMonths), 0)), h('td', { class: 'num' }, num(Number(e.info.weightKg), 1)),
        shown.map((q) => h('td', { class: `num ${q === ref ? 'strong' : ''}` }, num(e[q]))), k === c.ek ? h('td', { class: 'num' }, num(e.req, 0)) : null);
    })))) : h('p', { class: 'muted' }, 'Nobody is in this part of the curve.'));
}

// ---------- one participant: 24-h recall and FFQ items (as in the THR data check app) ----------
function personWindow(c) {
  const { pid, list } = person;
  const keys = state.ingest.nutrientsPresent;
  const k = keys.includes(person.k) ? person.k : c.ek || keys[0];
  const info = nutrientInfo(k);
  const at = list.indexOf(pid);
  const go2 = (i) => { if (i >= 0 && i < list.length) { person = { ...person, pid: list[i] }; render(); } };
  const close = () => { person = null; render(); };
  const p = state.ingest.people.get(pid) || {};
  const idx = valueIndex(c, k);
  const vals = idx.get(pid) || {};
  const items = state.ingest.items.filter((r) => r.pid === pid);
  const dr = items.filter((r) => r.instrument === 'DR');
  const ffq = items.filter((r) => r.instrument === 'FFQ');
  const fileOf = (name) => state.files.find((f) => f.name === name);
  const freqOf = (r) => { const m = fileOf(r.file)?.mapping || {}; return m.freqCol ? r.raw?.[m.freqCol] ?? '' : m.perDayCol ? `${num(Number(r.raw?.[m.perDayCol]))} /day` : ''; };
  const qtyOf = (r) => { const m = fileOf(r.file)?.mapping || {}; return m.qtyCol ? r.raw?.[m.qtyCol] ?? '' : r.qty ?? ''; };
  const unitOf = (r) => { const m = fileOf(r.file)?.mapping || {}; return m.unitCol ? r.raw?.[m.unitCol] ?? '' : r.unit ?? ''; };
  const days = [...new Set(dr.map((r) => r.dayKey))];
  const nv = (r) => (r.nutrients ? r.nutrients[k] : null);
  const sum = (arr, f) => arr.reduce((a, r) => a + (Number.isFinite(f(r)) ? f(r) : 0), 0);
  const zs = Object.keys(p).filter((x) => Z_COL_RE.test(x) && Number.isFinite(Number(p[x])));
  const chip = (label, v) => h('div', { class: 'pchip' }, h('span', null, label), h('b', null, v));
  const showCat = ffq.some((r) => r.ffqGroup && matchKey(r.ffqGroup) !== matchKey(r.name || ''));
  const unit = info.unit ? ` ${info.unit}` : '';
  return modal({
    title: `${pid} · 24-h recall vs FFQ`, wide: true, cls: 'person', onClose: close,
    sub: [p.sex, Number.isFinite(Number(p.ageMonths)) ? `${num(Number(p.ageMonths), 1)} months` : null, Number.isFinite(Number(p.weightKg)) ? `${num(Number(p.weightKg), 1)} kg` : null, ...zs.map((z) => `${z} ${num(Number(p[z]), 2)}`)].filter(Boolean).join(' · '),
    footer: [
      h('span', { class: 'muted' }, `${at + 1} / ${list.length}`),
      h('button', { class: 'btn ghost', disabled: at <= 0, onclick: () => go2(at - 1) }, '◀ Prev'),
      h('button', { class: 'btn ghost', disabled: at >= list.length - 1, onclick: () => go2(at + 1) }, 'Next ▶'),
      h('button', { class: 'btn primary', onclick: close }, 'Close'),
    ],
  },
  h('div', { class: 'row-inline' }, h('span', { class: 'muted' }, 'Nutrient shown: '), select(keys.map((x) => [x, nutrientInfo(x).label]), k, (v) => { person = { ...person, k: v }; render(); })),
  h('div', { class: 'pchips' },
    ['DR', 'FFQ', 'usual'].filter((q) => vals[q] !== undefined).map((q) => chip(`${SET_NAMES[q]}${q === 'DR' ? ' (total per day)' : q === 'FFQ' ? ' (per day)' : ''}`, `${num(vals[q])}${unit}`)),
    k === c.ek && Number.isFinite(vals.req) ? chip(`Requirement (${state.energy.perKg} kcal/kg)`, `${num(vals.req, 0)} kcal`) : null),
  h('div', { class: 'pgrid' },
    h('section', { class: 'ppane' }, h('h3', null, 'Dietary recall', h('span', { class: 'muted small' }, ` · ${dr.length} rows${dr.some((r) => r.dup) ? ` (${dr.filter((r) => !r.dup).length} counted)` : ''} · ${days.length} day(s) · ${num(sum(dr, (r) => r.grams), 0)} g`)),
      dr.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'data compact' },
        h('thead', null, h('tr', null, days.length > 1 ? h('th', null, 'Day') : null, h('th', null, 'Meal'), h('th', null, 'Food / recipe'), h('th', null, 'Food group'), h('th', { class: 'num' }, 'Qty'), h('th', null, 'Unit'), h('th', { class: 'num' }, 'Grams'), h('th', { class: 'num' }, info.label))),
        h('tbody', null, days.flatMap((dk) => {
          const rs = dr.filter((r) => r.dayKey === dk);
          return [...rs.map((r) => h('tr', { class: r.dup ? 'muted-row' : r.item ? '' : 'warn-row', title: r.dup ? `Same DR_ID (${r.recipeId}) as row ${r.dupOf}: the recipe is counted once` : null },
            days.length > 1 ? h('td', null, dk) : null, h('td', null, r.meal || ''), h('td', { title: r.match || '' }, r.recordedName || r.name || ''), h('td', null, r.group || ''),
            h('td', { class: 'num' }, String(qtyOf(r))), h('td', null, String(unitOf(r))), r.dup ? h('td', { class: 'num muted small', colspan: 2 }, 'same DR_ID') : [h('td', { class: 'num' }, num(r.grams)), h('td', { class: 'num' }, num(nv(r)))])),
          h('tr', { class: 'total' }, h('td', { colspan: days.length > 1 ? 6 : 5 }, `${days.length > 1 ? `Total, day ${dk}` : 'Total per day'}${rs.some((r) => r.dup) ? ' (one row per DR_ID)' : ''}`), h('td', { class: 'num' }, num(sum(rs, (r) => r.grams), 0)), h('td', { class: 'num' }, num(sum(rs, nv))))];
        })))) : h('p', { class: 'muted' }, 'No item-level 24-h recall rows for this participant.')),
    h('section', { class: 'ppane' }, h('h3', null, 'FFQ', h('span', { class: 'muted small' }, ` · ${ffq.length} items · ${num(sum(ffq, (r) => r.grams), 0)} g/day`)),
      ffq.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'data compact' },
        h('thead', null, h('tr', null, h('th', null, 'Item'), showCat ? h('th', null, 'Category') : null, h('th', null, 'Frequency'), h('th', { class: 'num' }, 'Qty'), h('th', null, 'Unit'), h('th', { class: 'num' }, 'g/day'), h('th', { class: 'num' }, `${info.label}/day`))),
        h('tbody', null, ffq.map((r) => h('tr', { class: r.grams > 0 ? '' : 'muted-row' },
          h('td', null, r.name || r.code || ''), showCat ? h('td', null, r.ffqGroup || '') : null, h('td', null, String(freqOf(r))), h('td', { class: 'num' }, String(qtyOf(r))), h('td', null, String(unitOf(r))),
          r.dup ? h('td', { class: 'num muted small', colspan: 2 }, 'same DR_ID') : [h('td', { class: 'num' }, num(r.grams)), h('td', { class: 'num' }, num(nv(r)))])),
        h('tr', { class: 'total' }, h('td', { colspan: showCat ? 5 : 4 }, 'Total per day'), h('td', { class: 'num' }, num(sum(ffq, (r) => r.grams), 0)), h('td', { class: 'num' }, num(sum(ffq, nv)))))))
        : h('p', { class: 'muted' }, 'No item-level FFQ rows for this participant.'))));
}

// ---------- energy against z-scores ----------
function growthTab(c) {
  const d = state.dash;
  const z = c.zKeys.includes(d.zKey) ? d.zKey : c.zKeys.find((x) => /^w[hl]z$/i.test(x)) || c.zKeys[0];
  const perKg = d.energyUnit === 'perkg';
  const yOf = (r) => (perKg ? (Number(r.weightKg) > 0 && Number.isFinite(r[c.ek]) ? r[c.ek] / Number(r.weightKg) : NaN) : r[c.ek]);
  const series = c.sets.map((x) => ({ name: x.name, color: x.color, key: x.key, points: x.rows.map((r) => ({ x: Number(r[z]), y: yOf(r), id: r.pid, label: r.pid })).filter((q) => Number.isFinite(q.x) && Number.isFinite(q.y)) }));
  const base = c.sets[0].rows.filter((r) => Number.isFinite(Number(r[z])));
  const e = energyStats(base, c.ek);
  const line = perKg ? { v: state.energy.perKg, label: `Energy requirement ${state.energy.perKg} kcal/kg/day` } : e ? { v: e.need, label: `Average energy requirement ${num(e.need, 0)} kcal/day (${state.energy.perKg} kcal/kg × weight)` } : null;
  const bands = [['z < −2', (v) => v < -2], ['−2 ≤ z ≤ +2', (v) => v >= -2 && v <= 2], ['z > +2', (v) => v > 2]];
  const statRow = (x, label, test) => {
    const rs = x.rows.filter((r) => Number.isFinite(Number(r[z])) && test(Number(r[z])));
    const es = energyStats(rs, c.ek);
    const en = rs.map((r) => r[c.ek]).filter(Number.isFinite);
    return h('tr', null, h('td', null, h('span', { class: 'swatch', style: { background: x.color } }), x.name), h('td', null, label), h('td', { class: 'num' }, String(rs.length)),
      h('td', { class: 'num' }, en.length ? num(en.reduce((a, b) => a + b, 0) / en.length, 0) : '–'),
      h('td', { class: 'num' }, es ? `${num(es.below, 1)}%` : '–'), h('td', { class: 'num' }, es ? `${num(es.above, 1)}%` : '–'));
  };
  return h('div', null,
    h('div', { class: 'food-ctl no-export' },
      h('label', { class: 'ctl' }, h('span', null, 'z-score'), select(c.zKeys.map((x) => [x, x]), z, (v) => set({ zKey: v }))),
      h('div', { class: 'ctl' }, h('span', null, 'Energy as'), seg([['kcal', 'kcal per day'], ['perkg', 'kcal per kg per day']], perKg ? 'perkg' : 'kcal', (v) => set({ energyUnit: v })))),
    h('div', { class: 'dash-grid' },
      h('section', { class: 'dash-card wide' }, h('h2', null, `Energy vs ${z}`),
        e ? energyNote(c, base) : null,
        pointsChart(series, {
          xLabel: z, yLabel: perKg ? 'Energy (kcal/kg/day)' : 'Energy (kcal/day)',
          hLines: line ? [{ ...line, color: '#b91c1c' }] : [], vLines: [{ v: -2 }, { v: 2 }],
          note: `Each point is a participant. Dashed red line: ${perKg ? 'the requirement per kg' : 'the average requirement; each participant is compared with their own requirement (weight × ' + state.energy.perKg + ')'}. Grey lines: z = −2 and +2. Click a point to see the participant's 24-h recall and FFQ.`,
          onPick: (pt) => { person = { pid: pt.id, list: series.flatMap((q) => q.points).map((q) => q.id).filter((v, i, a) => a.indexOf(v) === i), k: c.ek }; render(); },
        })),
      h('section', { class: 'dash-card wide' }, h('h2', null, `Below or above the energy requirement by ${z}`),
        h('table', { class: 'data compact' },
          h('thead', null, h('tr', null, ['Values', `${z} band`, 'n', 'Mean energy (kcal)', '% below requirement', '% at or above'].map((t, i) => h('th', { class: i > 1 ? 'num' : '' }, t)))),
          h('tbody', null, c.sets.flatMap((x) => [statRow(x, 'All', () => true), ...bands.map(([l, t]) => statRow(x, l, t))]))),
        h('p', { class: 'muted small' }, `Requirement = ${state.energy.perKg} kcal per kg body weight per day × the participant's weight; participants without a weight are left out of the percentages.`))));
}

// ---------- food-group usual intake (24-h recall + FFQ model) ----------
/** When most recall intake falls in "Unmatched", say why and offer the usual fix. */
function unmatchedHint(fd, key) {
  if (!fd.harm) return null;
  let un = 0, all = 0;
  for (const [g, obs] of fd.groupObs) for (const o of obs) if (o.instrument === 'DR') { const v = o.values[key] || 0; all += v; if (g === 'Unmatched') un += v; }
  if (!all || un / all < 0.5) return null;
  const fg = state.fg;
  const why = fd.H && state.ingest.items.some((r) => r.instrument === 'DR' && fd.H.drColumn(r)) ? 'their food-group names are not in the matching list' : fg.recipeMode === 'keep' ? 'your 24-h recall file has no food-group column and recipes are kept whole (group "Recipes")' : 'their food groups are not in the matching list';
  return h('div', { class: 'callout warn' },
    h('p', null, `${Math.round((100 * un) / all)}% of the 24-h recall amount is “Unmatched”, because ${why}. Food groups then have FFQ values but no recall values, and cannot be estimated.`),
    h('p', null,
      fg.recipeMode === 'keep' ? h('button', { class: 'btn small primary', onclick: () => { fg.recipeMode = 'disaggregate'; fg.ffqMap = null; fg.ffqAuto = null; fg.selected = null; fg.results = null; saveLocal(); render(); } }, 'Split recipes into ingredient food groups') : null, ' ',
      h('button', { class: 'btn small ghost', onclick: () => go('foodgroups') }, 'Edit the matching (food groups step)')));
}

function fgUsualSection(c, value) {
  const fd = fgData();
  if (!fd) return h('div', { class: 'dash-card' }, h('p', null, 'Food-group usual intake needs item-level 24-h recall data and the recipe & nutrient database.'));
  const key = value === 'grams' ? GRAMS_KEY : value;
  const info = nutrientInfo(key);
  const res = (state.fg.results || []).filter((r) => r.nutrient === key);
  const groups = fd.targets.filter((g) => (fd.groupObs.get(g) || []).some((o) => (o.values[key] || 0) > 0));
  const missing = groups.filter((g) => !res.some((r) => r.group === g));
  const calc = async () => {
    state.busy = `Estimating usual intake of ${info.label} from each food group…`;
    render();
    try {
      const out = await runFoodGroups({ groupObs: fd.groupObs, groups: missing, nutrients: [info], people: state.ingest.people, settings: state.settings,
        onProgress: (i, n, label) => { const el = document.getElementById('busy-msg'); if (el) el.textContent = i < n ? `Fitting ${label} (${i + 1} of ${n})` : 'Finishing…'; const bar = document.getElementById('busy-bar'); if (bar) bar.style.width = `${(100 * i) / n}%`; } });
      state.fg.results = [...(state.fg.results || []).filter((r) => !(r.nutrient === key && missing.includes(r.group))), ...out];
      const bad = out.filter((r) => r.error).length;
      toast(`Usual intake of ${info.label} calculated for ${out.length} food group(s).${bad ? ` ${bad} could not be estimated.` : ''}`, bad ? 'warn' : 'ok', 6000);
    } catch (e) { toast(e.message, 'error', 8000); }
    state.busy = null;
    saveLocal();
    render();
  };
  const who = new Map();
  c.groups.forEach((g, i) => g.rows.forEach((r) => who.set(r.pid, i)));
  const rows = res.filter((r) => r.results).map((r) => {
    const v = [...r.results.entries()].filter(([pid]) => who.has(pid)).map(([pid, e]) => ({ pid, v: e.usual }));
    const s = describeValues(v.map((x) => ({ a: x.v })), 'a');
    return { group: r.group, r, s, byGroup: c.groups.map((_, i) => { const l = v.filter((x) => who.get(x.pid) === i).map((x) => x.v); return l.length ? l.reduce((a, b) => a + b, 0) / l.length : NaN; }) };
  }).sort((a, b) => (b.s.mean || 0) - (a.s.mean || 0));
  const unit = info.unit ? ` ${info.unit}` : '';
  const csv = () => {
    const pids = [...new Set(rows.flatMap((x) => [...x.r.results.keys()]))].sort((a, b) => String(a).localeCompare(String(b), undefined, { numeric: true }));
    const head = ['Participant', ...rows.map((x) => `${x.group} (${info.label})`)];
    download(new Blob([`\ufeff${toCsv([head, ...pids.map((pid) => [pid, ...rows.map((x) => x.r.results.get(pid)?.usual ?? '')])])}`], { type: 'text/csv' }), `food_group_usual_${key}.csv`);
  };
  return h('div', { class: 'dash-grid' },
    h('section', { class: 'dash-card wide' }, h('h2', null, `Usual intake of ${info.label} from each food group`),
      h('p', { class: 'muted small' }, `Estimated per participant with the same measurement-error model as total intake, ${state.settings.design === 'dr_ffq' && state.ingest.observations.some((o) => o.instrument === 'FFQ') ? 'using the 24-h recall with the FFQ as the second measurement' : 'using repeated 24-h recalls'}. Food groups as set in step 6 (${state.fg.grouping === 'ifct' ? 'IFCT groups' : 'harmonised FFQ ↔ recall groups'}).`),
      unmatchedHint(fd, key),
      missing.length ? h('p', null, h('button', { class: 'btn primary', onclick: calc }, `Calculate for ${missing.length} food group(s)`), ' ', h('span', { class: 'muted small' }, res.length ? `${res.length} already calculated.` : 'Takes a few seconds per group.')) : null,
      rows.length ? h('div', { class: 'bar-cap' }, horizontalBarChart(rows.filter((x) => x.s.mean > 0).slice(0, 14).map((x, i) => ({ label: x.group, value: x.s.mean, color: COLORS[i % COLORS.length] })), { valueLabel: 'Mean usual intake', unit })) : null,
      rows.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'data' },
        h('thead', null, h('tr', null, h('th', null, 'Food group'), h('th', null, 'Model'), h('th', { class: 'num' }, 'n'), h('th', { class: 'num' }, `Mean ± SD${unit}`), h('th', { class: 'num' }, 'Median (Q1, Q3)'), c.groupVar ? c.groups.map((g) => h('th', { class: 'num' }, g.name)) : null)),
        h('tbody', null, rows.map((x) => h('tr', null, h('td', null, x.group),
          h('td', null, x.r.allZero ? badge('no intake', '') : badge(x.r.modelType || '', x.r.modelType === 'two-part' ? 'warn' : 'brand')),
          h('td', { class: 'num' }, String(x.s.n)), h('td', { class: 'num' }, `${num(x.s.mean)} ± ${num(x.s.sd)}`), h('td', { class: 'num' }, `${num(x.s.median)} (${num(x.s.q1)}, ${num(x.s.q3)})`),
          c.groupVar ? x.byGroup.map((v) => h('td', { class: 'num' }, num(v))) : null))))) : null,
      res.filter((r) => r.error).length ? h('div', { class: 'muted small' }, h('p', null, 'Not estimated — a group needs participants with intake from it in both the 24-h recall and the FFQ:'),
        h('ul', null, res.filter((r) => r.error).map((r) => h('li', null, h('b', null, r.group), `: ${r.error}`)))) : null,
      rows.length ? h('button', { class: 'btn small ghost no-export', onclick: csv }, '⤓ Per participant (CSV)') : null));
}
