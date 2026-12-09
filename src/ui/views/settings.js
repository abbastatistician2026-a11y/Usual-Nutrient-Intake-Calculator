// Step 4 — model settings (with explanations) and running the analysis.
import { h, select, toast, badge } from '../dom.js';
import { state, render, go, nutrientInfo, saveLocal, recomputePost, energyKey } from '../state.js';
import { DEFAULT_SETTINGS } from '../../core/usual.js';
import { runAll } from '../../core/analysis.js';
import { defaultMethods } from '../../core/outliers.js';

const PRESET_R = {
  instrumentEffect: false, imputeRule: 'mean_div', imputeDivisor: 10000, twoPart: false, zeroThresholdPct: 3,
  distribution: 'gamma', shrinkage: 'nrc', shrinkDays: 'fixed', shrinkDaysFixed: 2, gammaCentering: 'paper',
  lognormalBackTransform: 'median', predictionObs: 'dr', nAGQ: 1, covariates: [], sequenceEffect: false,
};

export function applyRPreset() {
  const s = state.settings;
  Object.assign(s, PRESET_R, { design: s.design });
  // the R script used the log-normal model for VB12 and for nutrients with > 5% zeros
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
  saveLocal();
  toast('Settings now replicate the original R script (Gamma for most nutrients, log-normal for VB12 and nutrients with > 5% zeros, r = 2, no bias corrections, zeros = mean/10,000).', 'ok', 8000);
  render();
}

export function applyRecommended() {
  state.settings = { ...DEFAULT_SETTINGS, design: state.settings.design };
  if (state.methods[0] && state.methods[0].id === 'goldberg_r') state.methods[0].params.missingAs = 'keep';
  saveLocal();
  toast('Recommended settings restored.', 'ok');
  render();
}

export function viewSettings() {
  const s = state.settings;
  const set = (k, v) => { s[k] = v; saveLocal(); render(); };
  const opt = (k, options) => select(options, s[k], (v) => set(k, v));
  const numIn = (k, attrs = {}) => h('input', { type: 'number', value: s[k], ...attrs, onchange: (e) => set(k, Number(e.target.value)) });
  const peopleFields = state.ingest ? [...new Set([...state.ingest.people.values()].flatMap((p) => Object.keys(p)))].filter((f) => !['anthroOnly'].includes(f)) : [];
  const dual = s.design === 'dr_ffq';
  return h('div', { class: 'view' },
    h('h1', null, 'Step 4 · Model settings'),
    h('p', { class: 'lead' }, 'The defaults are the methodologically recommended choices. Every choice is explained, and the results page shows exactly how it was applied to each nutrient.'),
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn', onclick: applyRecommended }, 'Use recommended settings'),
      h('button', { class: 'btn ghost', onclick: applyRPreset }, 'Replicate the original R script')),
    h('section', { class: 'card' },
      h('h2', null, 'Zero intakes'),
      setting('Zero threshold (%)', numIn('zeroThresholdPct', { min: 0, max: 100, step: 0.5 }),
        'If the share of zero values is at or below this, zeros are replaced by a small value and the one-part model is used. Above it, the two-part model is used (Joseph et al. 2025 mixture distribution method).'),
      setting('Two-part model for frequent zeros', h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: s.twoPart, onchange: (e) => set('twoPart', e.target.checked) }), ' Use the beta-binomial × amount model above the threshold'),
        'Switching this off imputes zeros for every nutrient (not recommended when many people report zero).'),
      setting('Small value that replaces zeros', h('div', { class: 'row-inline' },
        opt('imputeRule', [['mean_div', 'Mean of positive values ÷ divisor'], ['half_min', 'Half of the smallest positive value'], ['fixed', 'Fixed value']]),
        s.imputeRule === 'mean_div' ? h('span', null, ' divisor ', numIn('imputeDivisor', { min: 1, step: 1, style: { width: '9em' } })) : null,
        s.imputeRule === 'fixed' ? h('span', null, ' value ', numIn('imputeFixed', { step: 'any', style: { width: '7em' } })) : null),
        'Your specification is mean ÷ 1,000,000 (the R script used ÷ 10,000). On the log scale a very small value becomes an extreme low outlier; the results flag this, and "half of the smallest positive value" is a useful sensitivity analysis.'),
      setting('Consumption-probability model (two-part)', opt('consumptionModel', [['betabinomial', 'Beta-binomial (recommended; Joseph et al. 2025)'], ['binomial', 'Binomial (same probability for everyone)'], ['auto', 'Lower AIC of the two']]),
        'Beta-binomial allows the probability of consumption to differ between people (over-dispersion). Each person\'s probability is the posterior mean (α + k_i)/(α + β + n_i).')),
    h('section', { class: 'card' },
      h('h2', null, 'Distribution of intakes'),
      setting('Distribution', opt('distribution', [['auto', 'Automatic: gamma or log-normal, lower AIC (recommended)'], ['gamma', 'Gamma (log link) for all'], ['lognormal', 'Log-normal for all']]),
        'Nutrient intakes are right-skewed, so the normal distribution is not used. Both models are fitted by maximum likelihood with a random person effect and compared by AIC on the original scale. You can override the choice for single nutrients on the results page.'),
      Object.keys(s.distributionOverrides || {}).length ? h('p', { class: 'small' }, 'Per-nutrient overrides: ',
        Object.entries(s.distributionOverrides).map(([k, v]) => badge(`${nutrientInfo(k).label}: ${v}`, 'info')), ' ',
        h('button', { class: 'btn small ghost', onclick: () => set('distributionOverrides', {}) }, 'Clear overrides')) : null,
      setting('Gamma model quadrature', select([[15, 'Adaptive Gauss–Hermite, 15 nodes (most accurate)'], [7, '7 nodes'], [1, 'Laplace approximation (as glmmTMB / lme4 default)']], s.nAGQ, (v) => set('nAGQ', Number(v))),
        'Number of points used to integrate over the person effect in the gamma likelihood.')),
    h('section', { class: 'card' },
      h('h2', null, 'Measurement-error model'),
      dual ? setting('FFQ vs 24-h recall difference', h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: s.instrumentEffect, onchange: (e) => set('instrumentEffect', e.target.checked) }), ' Estimate a fixed instrument effect (recommended)'),
        'The FFQ usually reports systematically more or less than a 24-h recall. Without this term that systematic difference is counted as day-to-day (within-person) variance, which over-shrinks usual intakes. Predictions are made on the 24-h recall scale.') : null,
      !dual ? setting('Recall sequence effect', h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: s.sequenceEffect, onchange: (e) => set('sequenceEffect', e.target.checked) }), ' Adjust for first vs later recalls'),
        'NCI method: later recalls often report less (training/fatigue effect). The first recall is taken as the reference (unbiased) day.') : null,
      setting('Covariates (participant level)', peopleFields.length
        ? h('div', { class: 'chips' }, peopleFields.map((f) => h('label', { class: 'check chip' },
          h('input', { type: 'checkbox', checked: (s.covariates || []).includes(f), onchange: (e) => set('covariates', e.target.checked ? [...(s.covariates || []), f] : (s.covariates || []).filter((x) => x !== f)) }), ` ${f}`)))
        : h('span', { class: 'muted' }, 'Process data first.'),
        'Optional, e.g. sex or age. Each participant\'s usual intake is then shrunk towards the mean of people like them rather than the overall mean. Numeric covariates are centred; text covariates become indicator variables.'),
      setting('Shrinkage', opt('shrinkage', [['nrc', 'NRC/ISU: √(σ²b / (σ²b + σ²w/n)) — for distributions & prevalence (recommended)'], ['blup', 'BLUP: σ²b / (σ²b + σ²w/n) — for individual prediction/regression']]),
        'The NRC/ISU factor (used in the R script and in Joseph et al.) gives the estimated usual intakes the correct between-person spread, which is what prevalence of inadequacy needs.'),
      setting('Days (n) in the shrinkage factor', h('div', { class: 'row-inline' },
        opt('shrinkDays', [['auto', 'Number of days actually used for the person (recommended)'], ['fixed', 'Fixed number']]),
        s.shrinkDays === 'fixed' ? h('span', null, ' n = ', numIn('shrinkDaysFixed', { min: 1, step: 1, style: { width: '5em' } })) : null),
        dual ? 'Each person\'s prediction uses their single 24-h recall value, so n = 1. The original R script used r = 2 (the number of instruments), which shrinks less than the data support.' : 'n_i = number of recall days of the person.'),
      setting('Gamma: centring of log intake', opt('gammaCentering', [['exact', 'Bias-corrected: E[log ȳ] = log μ + ψ(nν) − log(nν) (recommended)'], ['paper', 'As in Joseph et al. (2025) Eq. 4 / the R script']]),
        'For a gamma variable, the log of an observed value is on average below the log of its mean. The exact correction removes this bias, and uses the exact variance ψ′(nν).'),
      setting('Log-normal: back-transformation', opt('lognormalBackTransform', [['mean', 'exp(ẑ + σ²w/2) — usual (mean) intake (recommended)'], ['median', 'exp(ẑ) — as in the R script (median day)']]),
        'The usual intake is the long-run mean. exp(ẑ) alone gives the median of the person\'s daily intakes and underestimates the mean.'),
      dual ? setting('Values used for each person\'s prediction', opt('predictionObs', [['dr', '24-h recall only (as specified)'], ['all', '24-h recall and FFQ']]),
        'By default the FFQ helps estimate the variances only; the person\'s usual intake comes from their 24-h recall.') : null),
    h('div', { class: 'btn-row end' },
      h('button', { class: 'btn', onclick: () => go('check') }, '← Data check'),
      h('button', { class: 'btn primary', disabled: !state.ingest || !state.selectedNutrients || !state.selectedNutrients.size, onclick: runAnalysis }, 'Run analysis →')));
}

function setting(label, control, help) {
  return h('div', { class: 'setting' }, h('div', { class: 'setting-label' }, label), h('div', { class: 'setting-control' }, control, help ? h('p', { class: 'help' }, help) : null));
}

export async function runAnalysis() {
  if (!state.ingest) return;
  const nutrients = state.ingest.nutrientsPresent.filter((k) => state.selectedNutrients.has(k)).map((k) => nutrientInfo(k));
  state.busy = 'Fitting models…';
  render();
  const t0 = performance.now();
  try {
    state.results = await runAll({
      observations: state.ingest.observations, people: state.ingest.people, nutrients, settings: state.settings,
      onProgress: (i, n, label) => {
        const el = document.getElementById('busy-msg');
        if (el) el.textContent = i < n ? `Fitting models: ${label} (${i + 1} of ${n})` : 'Finishing…';
        const bar = document.getElementById('busy-bar');
        if (bar) bar.style.width = `${(100 * i) / n}%`;
      },
    });
    state.runInfo = { at: new Date(), seconds: (performance.now() - t0) / 1000, settings: JSON.parse(JSON.stringify(state.settings)) };
    // make sure the outlier methods point at an energy variable that exists
    const ek = energyKey();
    for (const m of state.methods) {
      if (m.params && m.params.energyVar && !state.results.some((r) => r.nutrient === m.params.energyVar)) m.params.energyVar = ek;
      if (m.params && m.params.variable && !state.results.some((r) => r.nutrient === m.params.variable) && m.type !== 'expression') m.params.variable = ek;
    }
    recomputePost();
    state.selectedNutrient = state.results.find((r) => !r.error)?.nutrient || null;
    state.busy = null;
    const failed = state.results.filter((r) => r.error).length;
    toast(`Done in ${state.runInfo.seconds.toFixed(1)} s.${failed ? ` ${failed} nutrient(s) could not be estimated — see the results table.` : ''}`, failed ? 'warn' : 'ok', 6000);
    go('results');
  } catch (e) {
    state.busy = null;
    toast(`Analysis failed: ${e.message}`, 'error', 10000);
    render();
  }
}
