// Step 4 — usual intake results: summary of all nutrients; for each nutrient how it was
// calculated (with the actual numbers), the distribution and the participant values.
import { h, select, table, fmtNum, badge } from '../dom.js';
import { state, render, go, nutrientInfo } from '../state.js';
import { famName } from '../../core/usual.js';
import { summary } from '../../stats/describe.js';
import { page, card, callout, tabs, empty, stat } from '../layout.js';
import { usualFigure, figureGrid } from '../figures.js';

export function viewResults() {
  if (!state.results || !state.approved || !state.table) {
    return page({ eyebrow: 'Step 4', title: 'Usual intake' }, empty('◔', 'Review the assumptions and approve the models first.', h('button', { class: 'btn primary', onclick: () => go('model') }, '← Assumptions & models')));
  }
  const res = state.results.filter((r) => !r.error);
  const sel = res.find((r) => r.nutrient === state.selectedNutrient) || res[0];
  const excl = state.table.filter((r) => r.Excluded === 'Yes').length;
  return page({
    eyebrow: 'Step 4', title: 'Usual intake',
    sub: 'Estimated usual (long-run average) daily intake of every participant. Additions and outlier flags are set in the next step; the values below already include any additions that are switched on.',
    back: { label: 'Assumptions & models', go: 'model' },
    next: { label: 'Adjustments & outliers', go: 'adjust' },
  },
  h('div', { class: 'stats' }, stat(fmtNum(state.table.length, 0), 'participants'), stat(String(res.length), 'nutrients'), stat(fmtNum(excl, 0), 'flagged outliers (excluded)'),
    stat(state.runInfo ? `${state.runInfo.seconds.toFixed(1)} s` : '–', 'fitting time')),
  card({ title: 'Summary of usual intake', lead: 'Click a nutrient for the step-by-step calculation, the distribution and participant values.' },
    table([
      { label: 'Nutrient', get: (r) => h('b', null, r.label) },
      { label: 'Model', get: (r) => badge(`${r.modelType} · ${famName(r.family)}`, r.modelType === 'two-part' ? 'warn' : 'brand') },
      { label: 'σ²w/σ²b', num: true, get: (r) => { const q = r.chosen.sigma2w / r.chosen.sigma2b; return Number.isFinite(q) && q < 1e4 ? fmtNum(q, 2) : 'σ²b ≈ 0'; }, title: 'Within- / between-person variance ratio. σ²b ≈ 0 means everybody receives the group mean.' },
      { label: 'Mean shrinkage', num: true, get: (r) => r.meanShrink, d: 3 },
      { label: 'Mean', num: true, get: (r) => colSummary(r).mean },
      { label: 'SD', num: true, get: (r) => colSummary(r).sd },
      { label: 'P5', num: true, get: (r) => colSummary(r).p5 },
      { label: 'Median', num: true, get: (r) => colSummary(r).median },
      { label: 'P95', num: true, get: (r) => colSummary(r).p95 },
      { label: 'Notes', get: (r) => (r.warnings.length ? badge(`${r.warnings.length} note${r.warnings.length > 1 ? 's' : ''}`, 'warn') : badge('ok', 'ok')) },
    ], res.map((r) => ({ ...r, _class: r.nutrient === sel?.nutrient ? 'selected' : '' })), { onRow: (r) => { state.selectedNutrient = r.nutrient; render(); } })),
  sel ? detail(sel) : null);
}

const summaries = new WeakMap();
function colSummary(r) {
  if (!summaries.has(r) || summaries.get(r).table !== state.table) summaries.set(r, { table: state.table, s: summary(state.table.map((x) => x[r.nutrient]).filter(Number.isFinite)) });
  return summaries.get(r).s;
}

function detail(r) {
  const tab = state.resultTab || 'how';
  const unit = nutrientInfo(r.nutrient).unit;
  let body;
  if (tab === 'how') body = howTab(r);
  else if (tab === 'dist') body = distTab(r, unit);
  else body = peopleTab(r);
  return card({ title: r.label, actions: [select(state.results.filter((x) => !x.error).map((x) => [x.nutrient, x.label]), r.nutrient, (v) => { state.selectedNutrient = v; render(); }, { 'aria-label': 'Nutrient' })] },
    tabs([['how', 'How it was calculated'], ['dist', 'Distribution'], ['people', 'Participants']], tab, (k) => { state.resultTab = k; render(); }),
    body);
}

function howTab(r) {
  return h('div', null,
    h('ol', { class: 'steps' }, r.steps.map((s) => h('li', null, h('h4', null, s.title), h('p', null, s.text)))),
    state.postLog.length && state.additions.enabled ? callout('info', h('b', null, `${state.additions.label}: `), state.postLog.join(' ')) : null,
    r.warnings.length ? callout('warn', h('b', null, 'Notes'), h('ul', null, r.warnings.map((w) => h('li', null, w)))) : null);
}

function distTab(r, unit) {
  const usual = state.table.map((x) => x[r.nutrient]).filter(Number.isFinite);
  const dr = r.diag.observedByInstrument.DR, ffq = r.diag.observedByInstrument.FFQ;
  const row = (name, v) => {
    const s = summary(v);
    const dd = Math.abs(s.mean) >= 10 ? 1 : 2;
    return { name, n: s.n, msd: `${fmtNum(s.mean, dd)} ± ${fmtNum(s.sd, dd)}`, med: `${fmtNum(s.median, dd)} (${fmtNum(s.p25, dd)}, ${fmtNum(s.p75, dd)})`, p5: s.p5, p95: s.p95 };
  };
  const rows = [row('24-h recall (single day)', dr)];
  if (ffq.length) rows.push(row('FFQ', ffq));
  rows.push(row('Usual intake', usual));
  return h('div', null,
    figureGrid([usualFigure(r, unit, usual)]),
    table([{ label: '', key: 'name' }, { label: 'n', num: true, key: 'n', d: 0 }, { label: 'Mean ± SD', key: 'msd' }, { label: 'Median (Q1, Q3)', key: 'med' }, { label: 'P5', num: true, key: 'p5' }, { label: 'P95', num: true, key: 'p95' }], rows));
}

function peopleTab(r) {
  const rows = [...r.results.values()].map((x) => ({ ...x, final: (state.table.find((t) => t.pid === x.pid) || {})[r.nutrient] }));
  const two = r.modelType === 'two-part';
  return table([
    { label: 'Participant', key: 'pid' },
    { label: 'Observed 24-h recall', num: true, key: 'observedDR' },
    state.settings.design === 'dr_ffq' ? { label: 'FFQ', num: true, key: 'observedFFQ' } : null,
    two ? { label: 'Days with intake', get: (x) => `${x.consumedDays} of ${x.totalDays}` } : null,
    two ? { label: 'P(consumption)', num: true, key: 'prob', d: 3 } : null,
    two ? { label: 'Amount on consumption days', num: true, key: 'amount' } : null,
    { label: 'Shrinkage', num: true, key: 'shrink', d: 3 },
    { label: 'Usual intake (model)', num: true, key: 'usual' },
    state.additions.enabled ? { label: 'Usual intake incl. additions', num: true, key: 'final' } : null,
  ].filter(Boolean), rows, { maxRows: 300 });
}
