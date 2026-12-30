// Step 3 — Assumptions & models. The models are fitted automatically; the user reviews the
// error metrics of every candidate model, the assumption checks and plots, can change settings
// or the distribution of a single nutrient, and approves before usual intakes are calculated.
import { h, select, table, fmtNum, badge, toast } from '../dom.js';
import { state, render, go, nutrientInfo, saveLocal, recomputePost, energyKey, onEnter, settingsChanged } from '../state.js';
import { DEFAULT_SETTINGS, estimateNutrient, famName, fmtP } from '../../core/usual.js';
import { runAll } from '../../core/analysis.js';
import { defaultMethods } from '../../core/outliers.js';
import { page, card, callout, statusDot, tabs, empty } from '../layout.js';
import { assumptionRows, tally, comparisonFigures, assumptionFigures, metricRows, figureGrid } from '../figures.js';
import { MODEL_COLORS, MODEL_NAMES } from '../charts.js';
import { designMessages } from './check.js';
import { needsMissingReview } from '../missing.js';

const PRESET_R = {
  instrumentEffect: false, imputeRule: 'mean_div', imputeDivisor: 10000, twoPart: false, zeroThresholdPct: 3,
  distribution: 'gamma', shrinkage: 'nrc', shrinkDays: 'fixed', shrinkDaysFixed: 2, gammaCentering: 'paper',
  lognormalBackTransform: 'median', predictionObs: 'dr', nAGQ: 1, covariates: [], sequenceEffect: false,
};

function applyRPreset() {
  const s = state.settings;
  Object.assign(s, PRESET_R, { design: s.design });
  const ov = {};
  const obs = state.ingest ? state.ingest.observations : [];
  for (const k of state.ingest ? state.ingest.nutrientsPresent : []) {
    const v = obs.map((o) => o.values[k]).filter(Number.isFinite);
    const z = v.length ? (100 * v.filter((x) => x === 0).length) / v.length : 0;
    if (k === 'VB12' || z > 5) ov[k] = 'lognormal';
  }
  s.distributionOverrides = ov;
  state.methods = defaultMethods(energyKey());
  state.methods[0].params.missingAs = 'flag';
  state.additions.enabled = true;
  settingsChanged();
  toast('Settings now replicate the original R script. Press "Refit models" to apply them.', 'ok', 7000);
  render();
}

function applyRecommended() {
  state.settings = { ...DEFAULT_SETTINGS, design: state.settings.design };
  if (state.methods[0] && state.methods[0].id === 'goldberg_r') state.methods[0].params.missingAs = 'keep';
  settingsChanged();
  toast('Recommended settings restored. Press "Refit models" to apply them.', 'ok');
  render();
}

export async function runAnalysis(opts) {
  if (!state.ingest || !state.selectedNutrients || !state.selectedNutrients.size) return;
  if (designMessages().some((m) => m[0] === 'error')) return;
  // foods without nutrient values are shown for review first – never counted as 0 without notice
  if (!(opts && opts.reviewed) && needsMissingReview(() => runAnalysis({ ...(opts || {}), reviewed: true }))) return;
  const nutrients = state.ingest.nutrientsPresent.filter((k) => state.selectedNutrients.has(k)).map((k) => nutrientInfo(k));
  state.busy = 'Fitting models…';
  render();
  const t0 = performance.now();
  try {
    state.results = await runAll({
      observations: state.ingest.observations, people: state.ingest.people, nutrients, settings: state.settings,
      onProgress: (i, n, label) => {
        const el = document.getElementById('busy-msg');
        if (el) el.textContent = i < n ? `Fitting gamma, log-normal and normal models: ${label} (${i + 1} of ${n})` : 'Computing error metrics…';
        const bar = document.getElementById('busy-bar');
        if (bar) bar.style.width = `${(100 * i) / n}%`;
      },
    });
    for (const r of state.results) r.unit = nutrientInfo(r.nutrient).unit;
    state.runInfo = { at: new Date(), seconds: (performance.now() - t0) / 1000, settings: JSON.parse(JSON.stringify(state.settings)) };
    const ek = energyKey();
    for (const m of state.methods) {
      if (m.params && m.params.energyVar && !state.results.some((r) => r.nutrient === m.params.energyVar)) m.params.energyVar = ek;
      if (m.params && m.params.variable && !state.results.some((r) => r.nutrient === m.params.variable) && m.type !== 'expression') m.params.variable = ek;
    }
    state.resultsStale = false;
    state.approved = false;
    state.table = null;
    if (state.fg.results) state.fg.stale = true;
    if (!state.results.some((r) => r.nutrient === state.selectedNutrient && !r.error)) state.selectedNutrient = state.results.find((r) => !r.error)?.nutrient || null;
    state.busy = null;
    const failed = state.results.filter((r) => r.error).length;
    toast(`Models fitted in ${state.runInfo.seconds.toFixed(1)} s.${failed ? ` ${failed} nutrient(s) could not be estimated.` : ''} ${opts && opts.quiet ? '' : 'Review the checks, then approve.'}`, failed ? 'warn' : 'ok', 6000);
  } catch (e) {
    state.busy = null;
    toast(`Model fitting failed: ${e.message}`, 'error', 10000);
  }
  render();
}

/** One tap from loaded data to the dashboard: fit with the current settings and accept the suggested models. */
export async function quickRun() {
  if ((!state.results || state.resultsStale) && needsMissingReview(() => quickRun())) return;
  if (!state.results || state.resultsStale) {
    await runAnalysis({ quiet: true, reviewed: true });
    if (!state.results) { toast('This could not be calculated yet. Open "Data check" to see what is missing.', 'warn', 8000); go('check'); return; }
  }
  if (!state.results.some((r) => !r.error)) { go('model'); return; }
  state.approved = true;
  recomputePost();
  state.quickRun = true;
  saveLocal();
  go('dashboard');
}

onEnter('model', () => {
  if (state.ingest && !state.results && !state.busy) runAnalysis();
});

function rerunOne(key) {
  const i = state.results.findIndex((x) => x.nutrient === key);
  const info = nutrientInfo(key);
  try {
    const res = estimateNutrient(key, state.ingest.observations, state.ingest.people, state.settings, info.label);
    res.unit = info.unit;
    state.results[i] = res;
    state.approved = false;
    state.table = null;
    if (state.fg.results) state.fg.stale = true;
    toast(`${info.label} refitted with ${famName(res.family || '')}.`, 'ok');
  } catch (e) { toast(e.message, 'error'); }
  render();
}

function setOverride(key, v) {
  state.settings.distributionOverrides = { ...(state.settings.distributionOverrides || {}) };
  if (v) state.settings.distributionOverrides[key] = v; else delete state.settings.distributionOverrides[key];
  saveLocal();
  rerunOne(key);
}

function approve() {
  state.quickRun = false;
  state.approved = true;
  recomputePost();
  saveLocal();
  toast('Models approved. Usual intakes calculated.', 'ok');
  go('results');
}

export function viewModel() {
  if (!state.ingest) return page({ eyebrow: 'Step 3', title: 'Assumptions & models' }, empty('▦', 'Load and process your data first.', h('button', { class: 'btn primary', onclick: () => go('data') }, '← Load data')));
  const res = state.results;
  const ok = res ? res.filter((r) => !r.error) : [];
  const allRows = ok.map((r) => ({ r, rows: assumptionRows(r, state.settings) }));
  const bad = allRows.reduce((a, x) => a + tally(x.rows).bad, 0);
  const sel = ok.find((r) => r.nutrient === state.selectedNutrient) || ok[0];
  return page({
    eyebrow: 'Step 3', title: 'Check assumptions & choose models',
    sub: 'For every nutrient, gamma, log-normal and normal mixed models are fitted and compared with error metrics and plots. Review the checks, change settings or a nutrient\'s distribution if needed, then approve to calculate usual intakes.',
    actions: [
      h('button', { class: `btn ${state.showSettings ? 'primary' : ''}`, 'aria-expanded': !!state.showSettings, onclick: () => { state.showSettings = !state.showSettings; render(); } }, state.showSettings ? 'Hide model settings' : '⚙ Model settings'),
      h('button', { class: 'btn', onclick: runAnalysis }, res ? '↻ Refit models' : 'Fit models')],
    back: { label: 'Data check', go: 'check' },
    next: { label: state.approved ? 'View results' : 'Approve models & calculate usual intake', go: state.approved ? 'results' : approve, disabled: !ok.length || state.resultsStale },
    hint: !res ? 'Fitting…' : state.resultsStale ? 'Settings changed — refit first.' : bad ? `${bad} check(s) not supported — review before approving` : 'All key checks reviewed',
  },
  state.showSettings ? settingsPanel() : null,
  state.resultsStale ? callout('warn', 'Settings changed since the models were fitted. ', h('button', { class: 'btn small primary', onclick: runAnalysis }, 'Refit models now')) : null,
  !res ? card({ title: 'Fitting models…' }, h('p', { class: 'muted' }, 'This normally takes a few seconds.'), h('button', { class: 'btn primary', onclick: runAnalysis }, 'Fit models')) : [
    overviewCard(res, allRows),
    sel ? detailCard(sel) : null,
    res.filter((r) => r.error).map((r) => callout('error', h('b', null, `${r.label}: `), r.error)),
  ]);
}

function overviewCard(res, allRows) {
  const rowsBy = new Map(allRows.map((x) => [x.r.nutrient, x.rows]));
  const cols = [
    { label: 'Nutrient', get: (r) => h('b', null, r.label) },
    { label: 'Zero % (recall days)', num: true, get: (r) => r.zeroPct, d: 1 },
    { label: 'Model', get: (r) => (r.error ? badge('not estimated', 'bad') : badge(r.modelType, r.modelType === 'two-part' ? 'warn' : 'brand')) },
    { label: 'Best fit (AIC)', get: (r) => {
      if (!r.metrics) return '';
      const best = ['gamma', 'lognormal'].filter((f) => r.metrics[f]).sort((a, b) => r.metrics[a].aic - r.metrics[b].aic)[0];
      return best ? h('span', null, h('span', { class: 'swatch', style: { background: MODEL_COLORS[best] } }), MODEL_NAMES[best]) : '';
    } },
    { label: 'Distribution used', get: (r) => (r.error ? '' : h('div', { onclick: (e) => e.stopPropagation() }, select([['', `${famName(r.family)} (auto)`], ['gamma', 'Gamma'], ['lognormal', 'Log-normal']], (state.settings.distributionOverrides || {})[r.nutrient] || '', (v) => setOverride(r.nutrient, v), { class: 'compact', 'aria-label': `Distribution for ${r.label}` }))) },
    { label: 'Akaike weight', num: true, get: (r) => r.metrics?.[r.family]?.weight, d: 2, title: 'Probability that the model used is the better of gamma and log-normal' },
    { label: 'KS D', num: true, get: (r) => r.metrics?.[r.family]?.ksD, d: 3, title: 'Kolmogorov–Smirnov distance between the data and the model (0 = perfect)' },
    { label: 'Percentile error %', num: true, get: (r) => r.metrics?.[r.family]?.mape, d: 1, title: 'Mean absolute % error of P5…P95' },
    { label: 'Checks', get: (r) => {
      const rows = rowsBy.get(r.nutrient);
      if (!rows) return '';
      const t = tally(rows);
      return h('span', { class: 'tally' }, t.ok ? badge(`✓ ${t.ok}`, 'ok') : null, t.warn ? badge(`! ${t.warn}`, 'warn') : null, t.bad ? badge(`✕ ${t.bad}`, 'bad') : null);
    } },
  ];
  return card({ title: 'Overview of all nutrients', lead: 'Click a row to see its error metrics, plots and assumption checks. The distribution can be changed for a single nutrient.' },
    table(cols, res.map((r) => ({ ...r, _class: r.nutrient === state.selectedNutrient ? 'selected' : '' })), { onRow: (r) => { if (!r.error) { state.selectedNutrient = r.nutrient; render(); } } }));
}

function detailCard(r) {
  const unit = nutrientInfo(r.nutrient).unit;
  const tab = state.modelTab || 'compare';
  let body;
  if (tab === 'compare') body = compareTab(r, unit);
  else if (tab === 'checks') body = checksTab(r, unit);
  else body = detailsTab(r);
  return card({
    title: r.label,
    lead: `${r.modelType === 'two-part' ? 'Two-part model: probability of consumption × amount on consumption days.' : 'One-part model.'} Distribution used: ${famName(r.family)}.`,
    actions: [select(state.results.filter((x) => !x.error).map((x) => [x.nutrient, x.label]), r.nutrient, (v) => { state.selectedNutrient = v; render(); }, { 'aria-label': 'Nutrient' })],
  },
  tabs([['compare', 'Model comparison'], ['checks', 'Assumption checks'], ['details', 'Model details']], tab, (k) => { state.modelTab = k; render(); }),
  body);
}

function compareTab(r, unit) {
  const rows = metricRows(r);
  const bestAic = Math.min(...rows.filter((x) => x.f !== 'normal').map((x) => x.aic));
  return h('div', null,
    h('div', { class: 'table-wrap' }, h('table', { class: 'data' },
      h('thead', null, h('tr', null, ['Model', 'AIC', 'ΔAIC', 'Akaike weight', 'BIC', 'KS D', 'KS p', 'Anderson–Darling A²', 'Cramér–von Mises W²', 'Percentile error %', 'RMSLE', 'Mean bias %', ''].map((c, i) => h('th', { class: i ? 'num' : '' }, c)))),
      h('tbody', null, rows.map((x) => h('tr', { class: x.used ? 'best' : '' },
        h('td', null, h('span', { class: 'swatch', style: { background: MODEL_COLORS[x.f] } }), MODEL_NAMES[x.f], x.used ? badge('used', 'brand') : null, x.f === 'normal' ? h('span', { class: 'small muted' }, ' (reference)') : null),
        ...[[x.aic, 1], [x.deltaAic, 1], [x.weight, 3], [x.bic, 1], [x.ksD, 3], [x.ksP, 3], [x.ad, 2], [x.cvm, 3], [x.mape, 1], [x.rmsle, 3], [x.meanBiasPct, 1]].map(([v, d]) => h('td', { class: 'num' }, fmtNum(v, d))),
        h('td', { class: 'small' }, x.f !== 'normal' && x.aic === bestAic ? badge('lowest AIC', 'ok') : x.f === 'normal' && x.negProb > 0.01 ? badge(`P(<0) = ${fmtNum(100 * x.negProb, 1)}%`, 'warn') : '')))))),
    h('details', null, h('summary', null, 'What do these metrics mean?'),
      h('ul', { class: 'small' },
        h('li', null, h('b', null, 'AIC / BIC: '), 'likelihood-based fit penalised for the number of parameters; lower is better. ΔAIC > 2 is meaningful, > 10 strong. All on the original intake scale (log-normal includes the Jacobian).'),
        h('li', null, h('b', null, 'Akaike weight: '), 'relative support for each skewed model, exp(−ΔAIC/2) normalised over gamma and log-normal.'),
        h('li', null, h('b', null, 'KS D, A², W²: '), 'distance between the observed values and the model\'s single-day distribution (person effect integrated out), via the probability integral transform. Smaller is better; A² gives more weight to the tails.'),
        h('li', null, h('b', null, 'Percentile error, RMSLE, mean bias: '), 'how well the model reproduces P5…P95 and the mean of the data.'),
        h('li', null, h('b', null, 'Normal model: '), 'shown as a reference only; it is never used because it allows negative intakes.'))),
    figureGrid(comparisonFigures(r, unit)));
}

function checksTab(r, unit) {
  const rows = assumptionRows(r, state.settings);
  return h('div', null,
    h('div', { class: 'checklist' }, rows.map((x) => h('div', { class: 'check-item' }, statusDot(x.status),
      h('div', null, h('b', null, x.title), h('div', { class: 'small' }, x.result), x.why ? h('div', { class: 'small muted' }, x.why) : null)))),
    r.warnings.length ? callout('warn', h('b', null, 'Notes'), h('ul', null, r.warnings.map((w) => h('li', null, w)))) : null,
    figureGrid(assumptionFigures(r, unit)));
}

function detailsTab(r) {
  const fams = ['gamma', 'lognormal', 'normal'].filter((f) => r.fits[f]);
  return h('div', null,
    table([
      { label: 'Model', get: (x) => `${famName(x.family)}${x.family === r.family ? ' (used)' : ''}` },
      { label: 'Estimation', key: 'method' },
      { label: 'Log-likelihood', num: true, key: 'logLik', d: 2 },
      { label: 'Intercept', num: true, get: (x) => x.beta[0] },
      { label: 'σ²b', num: true, key: 'sigma2b' }, { label: 'σ²w', num: true, key: 'sigma2w' },
      { label: 'Gamma shape ν', num: true, key: 'shape' },
    ], fams.map((f) => r.fits[f])),
    h('p', { class: 'small muted' }, 'σ² values of the gamma and log-normal models are on the log scale; for the normal model on the original scale. Gamma: σ²w = ψ′(ν).'),
    h('h3', null, 'Fixed effects of the model used'),
    table([{ label: 'Term', key: 'name' }, { label: 'Estimate', num: true, key: 'b', d: 4 }, { label: 'SE', num: true, key: 'se', d: 4 }],
      r.design.names.map((n, i) => ({ name: n, b: r.chosen.beta[i], se: r.chosen.seBeta ? r.chosen.seBeta[i] : null }))),
    r.consumption ? [
      h('h3', null, 'Probability of consumption'),
      table([{ label: 'Model', key: 'm' }, { label: 'Parameters', key: 'p' }, { label: 'Log-likelihood', num: true, key: 'll', d: 2 }, { label: 'AIC', num: true, key: 'aic', d: 2 }], [
        { m: `Binomial${r.consumption.chosen === 'binomial' ? ' (used)' : ''}`, p: `p = ${fmtNum(r.consumption.binomial.p, 3)}`, ll: r.consumption.binomial.logLik, aic: r.consumption.binomial.aic },
        r.consumption.betaBinomial ? { m: `Beta-binomial${r.consumption.chosen === 'beta-binomial' ? ' (used)' : ''}`, p: `α = ${fmtNum(r.consumption.betaBinomial.alpha)}, β = ${fmtNum(r.consumption.betaBinomial.beta)}, ρ = ${fmtNum(r.consumption.betaBinomial.rho, 3)}`, ll: r.consumption.betaBinomial.logLik, aic: r.consumption.betaBinomial.aic } : null,
      ].filter(Boolean)),
      table([{ label: 'Recall days', key: 'days' }, { label: 'Days with intake', key: 'consumedDays' }, { label: 'Observed', num: true, key: 'observed', d: 0 }, { label: 'Expected', num: true, key: 'expected', d: 1 }], r.consumption.freq.rows),
      h('p', { class: 'small muted' }, `Goodness of fit: χ² = ${fmtNum(r.consumption.freq.chiSquare, 2)}, df ${r.consumption.freq.df}, p ${fmtP(r.consumption.freq.p)}.`),
    ] : null,
    h('p', { class: 'small muted' }, `${r.nObs} observations, ${r.nPersons} participants (${r.nDR} recall days, ${r.nFFQ} FFQ). Model terms: ${r.design.names.join(', ')}.`));
}

// ---------------- settings ----------------
function setting(label, control, help) {
  return h('div', { class: 'setting' }, h('div', { class: 'setting-label' }, label), h('div', { class: 'setting-control' }, control, help ? h('p', { class: 'help' }, help) : null));
}

function settingsPanel() {
  const s = state.settings;
  const set = (k, v) => { s[k] = v; settingsChanged(); render(); };
  const opt = (k, options) => select(options, s[k], (v) => set(k, v));
  const numIn = (k, attrs = {}) => h('input', { type: 'number', value: s[k], ...attrs, onchange: (e) => set(k, Number(e.target.value)) });
  const peopleFields = [...new Set([...state.ingest.people.values()].flatMap((p) => Object.keys(p)))].filter((f) => !['anthroOnly', 'files'].includes(f));
  const dual = s.design === 'dr_ffq';
  return card({
    title: 'Model settings', cls: 'soft',
    lead: 'The defaults are the methodologically recommended choices. Changing a setting marks the models for refitting.',
    actions: [h('button', { class: 'btn small', onclick: applyRecommended }, 'Recommended'), h('button', { class: 'btn small ghost', onclick: applyRPreset }, 'Replicate original R script')],
  },
  h('h3', null, 'Zero intakes'),
  setting('Zero threshold (% of recall days)', numIn('zeroThresholdPct', { min: 0, max: 100, step: 0.5 }), 'At or below: zeros replaced by a small value and the one-part model is used. Above: the two-part model (Joseph et al. 2025).'),
  setting('Two-part model above the threshold', h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: s.twoPart, onchange: (e) => set('twoPart', e.target.checked) }), ' Beta-binomial probability × amount'), 'Switching this off imputes zeros for every nutrient (not recommended when many people report zero).'),
  setting('Value that replaces zeros', h('div', { class: 'row-inline' },
    opt('imputeRule', [['mean_div', 'Mean of positive values ÷ divisor'], ['half_min', 'Half the smallest positive value'], ['fixed', 'Fixed value']]),
    s.imputeRule === 'mean_div' ? h('span', null, ' divisor ', numIn('imputeDivisor', { min: 1, step: 1, style: { width: '9em' } })) : null,
    s.imputeRule === 'fixed' ? h('span', null, ' value ', numIn('imputeFixed', { step: 'any', style: { width: '7em' } })) : null),
  'Default mean ÷ 1,000,000. On the log scale a very small value is an extreme low value; the checks flag this.'),
  setting('Consumption-probability model', opt('consumptionModel', [['betabinomial', 'Beta-binomial (recommended)'], ['binomial', 'Binomial (same probability for all)'], ['auto', 'Lower AIC of the two']]),
    'Fitted to the number of recall days with intake. With a single recall per person only the binomial is identifiable.'),
  h('h3', null, 'Distribution'),
  setting('Distribution of intakes', opt('distribution', [['auto', 'Automatic: gamma or log-normal by AIC (recommended)'], ['gamma', 'Gamma (log link) for all'], ['lognormal', 'Log-normal for all']]),
    'The normal model is fitted for comparison only. A single nutrient can be changed in the overview table.'),
  setting('Gamma model quadrature', select([[15, 'Adaptive Gauss–Hermite, 15 nodes (most accurate)'], [7, '7 nodes'], [1, 'Laplace approximation']], s.nAGQ, (v) => set('nAGQ', Number(v))), ''),
  h('h3', null, 'Measurement-error model'),
  dual ? setting('FFQ vs 24-h recall difference', h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: s.instrumentEffect, onchange: (e) => set('instrumentEffect', e.target.checked) }), ' Fixed instrument effect (recommended)'),
    'Keeps a systematic FFQ–recall difference out of the within-person variance. Predictions are on the 24-h recall scale.') : null,
  !dual ? setting('Recall sequence effect', h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: s.sequenceEffect, onchange: (e) => set('sequenceEffect', e.target.checked) }), ' Adjust for first vs later recalls'), 'NCI method; the first recall is the reference.') : null,
  setting('Covariates', peopleFields.length ? h('div', { class: 'chips' }, peopleFields.map((f) => h('label', { class: `chip ${(s.covariates || []).includes(f) ? 'on' : ''}` },
    h('input', { type: 'checkbox', checked: (s.covariates || []).includes(f), onchange: (e) => set('covariates', e.target.checked ? [...(s.covariates || []), f] : (s.covariates || []).filter((x) => x !== f)) }), f))) : h('span', { class: 'muted' }, 'None available.'),
  'Optional (e.g. sex, age). Usual intakes are then shrunk towards the mean of similar people.'),
  setting('Shrinkage', opt('shrinkage', [['nrc', 'NRC/ISU √(σ²b/(σ²b + σ²w/n)) — distributions & prevalence'], ['blup', 'BLUP σ²b/(σ²b + σ²w/n) — individual prediction']]), ''),
  setting('n in the shrinkage factor', h('div', { class: 'row-inline' },
    opt('shrinkDays', [['auto', 'Days actually used for the person (recommended)'], ['fixed', 'Fixed number']]),
    s.shrinkDays === 'fixed' ? h('span', null, ' n = ', numIn('shrinkDaysFixed', { min: 1, step: 1, style: { width: '5em' } })) : null),
  dual ? 'Each prediction uses one 24-h recall, so n = 1 (the R script used 2).' : 'n = number of recall days of the person.'),
  setting('Gamma: centring of log intake', opt('gammaCentering', [['exact', 'Exact: ψ(nν) − log(nν) (recommended)'], ['paper', 'As in Joseph et al. 2025 / R script']]), ''),
  setting('Log-normal back-transformation', opt('lognormalBackTransform', [['mean', 'exp(ẑ + σ²w/2) — mean (recommended)'], ['median', 'exp(ẑ) — median (R script)']]), ''),
  dual ? setting('Values used for each prediction', opt('predictionObs', [['dr', '24-h recall only (recommended)'], ['all', '24-h recall and FFQ']]), 'By default the FFQ only helps estimate the variances.') : null,
  h('div', { class: 'btn-row' }, h('button', { class: 'btn primary', onclick: runAnalysis }, 'Refit models with these settings')));
}
