// Step 5 — results: overview of all nutrients, and for each nutrient how it was calculated,
// the assumption checks, distributions, model details and participant values.
import { h, select, table, fmtNum, badge, toast } from '../dom.js';
import { state, render, go, nutrientInfo, saveLocal, recomputePost } from '../state.js';
import { densityChart, histogramChart, qqChart, scatterChart, groupedBarChart, COLORS } from '../charts.js';
import { estimateNutrient, famName, fmtP } from '../../core/usual.js';
import { summary, fitNormal, fitLognormal, fitGamma } from '../../stats/describe.js';
import { lgamma } from '../../stats/special.js';

export function viewResults() {
  const res = state.results;
  if (!res) return h('div', { class: 'view' }, h('h1', null, 'Results'), h('p', null, 'Run the analysis in step 4 first.'), h('button', { class: 'btn', onclick: () => go('settings') }, '← Settings'));
  const sel = res.find((r) => r.nutrient === state.selectedNutrient) || res[0];
  return h('div', { class: 'view' },
    h('h1', null, 'Step 5 · Usual intake results'),
    h('p', { class: 'lead' }, 'Click a nutrient to see how it was calculated, the assumption checks and the distributions.'),
    h('section', { class: 'card' }, overviewTable(res)),
    sel ? detail(sel) : null,
    h('div', { class: 'btn-row end' },
      h('button', { class: 'btn', onclick: () => go('settings') }, '← Settings'),
      h('button', { class: 'btn primary', onclick: () => go('post') }, 'Next: adjustments & outliers →')));
}

function overviewTable(res) {
  const cols = [
    { label: 'Nutrient', get: (r) => h('button', { class: `linklike ${r.nutrient === state.selectedNutrient ? 'current' : ''}`, onclick: () => { state.selectedNutrient = r.nutrient; render(); } }, r.label) },
    { label: 'Zeros %', num: true, get: (r) => r.zeroPct, d: 1 },
    { label: 'Model', get: (r) => (r.error ? badge('not estimated', 'error') : badge(r.modelType, r.modelType === 'two-part' ? 'warn' : 'ok')) },
    { label: 'Distribution', get: (r) => (r.error ? '' : famName(r.family)) },
    { label: 'σ²b', num: true, get: (r) => r.chosen?.sigma2b, title: 'Between-person variance (log scale)' },
    { label: 'σ²w', num: true, get: (r) => r.chosen?.sigma2w, title: 'Within-person variance (log scale)' },
    { label: 'Mean shrink', num: true, get: (r) => r.meanShrink, d: 3 },
    { label: 'Usual mean', num: true, get: (r) => r.usualSummary?.mean },
    { label: 'Median', num: true, get: (r) => r.usualSummary?.median },
    { label: 'P5 – P95', get: (r) => (r.usualSummary ? `${fmtNum(r.usualSummary.p5)} – ${fmtNum(r.usualSummary.p95)}` : '') },
    { label: 'Notes', get: (r) => (r.error ? h('span', { class: 'err' }, r.error) : r.warnings.length ? badge(`${r.warnings.length} note${r.warnings.length > 1 ? 's' : ''}`, 'warn') : badge('ok', 'ok')) },
  ];
  return table(cols, res.map((r) => ({ ...r, _class: r.nutrient === state.selectedNutrient ? 'selected' : '' })), { onRow: (r) => { state.selectedNutrient = r.nutrient; render(); } });
}

const TABS = [['how', 'How it was calculated'], ['checks', 'Assumption checks'], ['dist', 'Distributions'], ['model', 'Model details'], ['people', 'Participants']];

function detail(r) {
  const tab = state.detailTab;
  let body;
  if (r.error) body = h('div', { class: 'callout error' }, r.error, h('ul', null, r.steps.map((s) => h('li', null, h('b', null, `${s.title}: `), s.text))));
  else if (tab === 'how') body = howTab(r);
  else if (tab === 'checks') body = checksTab(r);
  else if (tab === 'dist') body = distTab(r);
  else if (tab === 'model') body = modelTab(r);
  else body = peopleTab(r);
  return h('section', { class: 'card detail' },
    h('div', { class: 'detail-head' },
      h('h2', null, r.label),
      h('div', { class: 'row-inline' }, h('span', { class: 'muted' }, 'Nutrient: '),
        select(state.results.map((x) => [x.nutrient, x.label]), r.nutrient, (v) => { state.selectedNutrient = v; render(); }))),
    h('div', { class: 'tabs', role: 'tablist' }, TABS.map(([k, label]) => h('button', { role: 'tab', 'aria-selected': tab === k, class: `tab ${tab === k ? 'on' : ''}`, onclick: () => { state.detailTab = k; render(); } }, label))),
    body);
}

function howTab(r) {
  return h('div', null,
    h('ol', { class: 'steps' }, r.steps.map((s) => h('li', null, h('h4', null, s.title), h('p', null, s.text)))),
    r.warnings.length ? h('div', { class: 'callout warn' }, h('b', null, 'Notes'), h('ul', null, r.warnings.map((w) => h('li', null, w)))) : null,
    h('p', { class: 'small muted' }, `Model terms: ${r.design.names.join(', ')}.`));
}

function verdict(ok, caution) {
  if (ok === null) return badge('info', 'info');
  return ok ? badge('supported', 'ok') : caution ? badge('caution', 'warn') : badge('not supported', 'error');
}

function checksTab(r) {
  const d = r.diag;
  const rows = [];
  rows.push({
    check: 'Intakes are skewed (normal model inappropriate)',
    result: `Skewness ${fmtNum(r.checks.raw.skewness, 2)}; Shapiro–Wilk W = ${fmtNum(r.checks.raw.W, 3)}, p ${fmtP(r.checks.raw.p)}`,
    v: verdict(null), why: 'Explains why a gamma or log-normal model is needed rather than a normal one.',
  });
  rows.push({
    check: 'Log intakes are approximately normal (log-normal model)',
    result: `Skewness ${fmtNum(r.checks.log.skewness, 2)}; W = ${fmtNum(r.checks.log.W, 3)}, p ${fmtP(r.checks.log.p)}`,
    v: verdict(Math.abs(r.checks.log.skewness) < 0.5, Math.abs(r.checks.log.skewness) < 1),
    why: 'Pooled over people, so it mixes between- and within-person variation; |skewness| < 0.5 is a practical guide (with large n the test p-value is very sensitive).',
  });
  const fams = ['gamma', 'lognormal', 'normal'].filter((f) => r.fits[f]);
  const best = fams.reduce((a, b) => (r.fits[a].aic <= r.fits[b].aic ? a : b));
  rows.push({
    check: 'Distribution fit (mixed models, AIC on the original scale)',
    result: fams.map((f) => `${famName(f)} ${fmtNum(r.fits[f].aic, 1)}`).join(' · ') + ` → used: ${famName(r.family)}`,
    v: verdict(best === r.family, true), why: 'Lower AIC = better fit, accounting for the number of parameters.',
  });
  rows.push({
    check: 'Person effects are normal on the log scale',
    result: `Shapiro–Wilk W = ${fmtNum(d.randomEffects.sw.W, 3)}, p ${fmtP(d.randomEffects.sw.p)}`,
    v: verdict(d.randomEffects.sw.p >= 0.05, d.randomEffects.sw.p >= 0.001 || d.randomEffects.sw.W > 0.97), why: 'The measurement-error model assumes normally distributed person effects (usual intakes are log-normal across people).',
  });
  if (r.family === 'lognormal') {
    rows.push({
      check: 'Day-to-day deviations are normal (log scale)',
      result: `W = ${fmtNum(d.within.sw.W, 3)}, p ${fmtP(d.within.sw.p)} (n = ${d.within.n})`,
      v: verdict(d.within.sw.p >= 0.05, d.within.sw.W > 0.95), why: 'The log-normal model assumes normal within-person errors on the log scale.',
    });
  }
  rows.push({
    check: 'Within-person variation does not depend on intake level',
    result: `Correlation of person mean and person SD (log scale): r = ${fmtNum(d.homoscedasticity.r, 2)}, p ${fmtP(d.homoscedasticity.p)} (n = ${d.homoscedasticity.n})`,
    v: verdict(Math.abs(d.homoscedasticity.r) < 0.2 || d.homoscedasticity.p >= 0.05, Math.abs(d.homoscedasticity.r) < 0.4), why: 'A common within-person variance on the log scale is assumed (Nusser et al. 1996).',
  });
  rows.push({
    check: 'Enough repeated measurements',
    result: `${r.nRepeat} participants with 2+ observations`,
    v: verdict(r.nRepeat >= 50, r.nRepeat >= 30), why: 'At least 50 individuals with 2 or more days are recommended (Tooze 2020).',
  });
  rows.push({
    check: 'Between-person variance is estimable',
    result: `σ²b = ${fmtNum(r.chosen.sigma2b)}; σ²w/σ²b = ${fmtNum(r.chosen.sigma2w / r.chosen.sigma2b, 2)}`,
    v: verdict(r.chosen.sigma2b > 1e-6, false), why: 'If it is zero every participant gets the group mean. Variance ratios above ~10 mean strong shrinkage.',
  });
  if (d.instrument && d.instrument.n) {
    rows.push({
      check: 'FFQ vs 24-h recall agreement',
      result: `FFQ/DR geometric mean ratio ${fmtNum(d.instrument.ratio, 2)}; correlation of logs r = ${fmtNum(d.instrument.correlation.r, 2)} (n = ${d.instrument.n})`,
      v: verdict(Math.abs(Math.log(d.instrument.ratio)) < 0.1, true),
      why: state.settings.instrumentEffect ? 'A systematic difference is absorbed by the instrument fixed effect, so it does not inflate the within-person variance.' : 'Switch on the instrument effect in Settings if the ratio is far from 1.',
    });
  }
  if (r.consumption) {
    const c = r.consumption;
    rows.push({
      check: 'Consumption-frequency model fits',
      result: `${c.chosen}: χ² = ${fmtNum(c.freq.chiSquare, 2)}, df ${c.freq.df}, p ${fmtP(c.freq.p)}${c.betaBinomial ? `; AIC beta-binomial ${fmtNum(c.betaBinomial.aic, 1)} vs binomial ${fmtNum(c.binomial.aic, 1)}` : ''}`,
      v: verdict(c.freq.p >= 0.05, c.freq.p >= 0.01), why: 'Observed vs expected number of participants by number of consumption days.',
    });
    if (d.independence) {
      rows.push({
        check: 'Probability and amount are independent',
        result: `r = ${fmtNum(d.independence.r, 2)}, p ${fmtP(d.independence.p)}`,
        v: verdict(Math.abs(d.independence.r) < 0.2 || d.independence.p >= 0.05, Math.abs(d.independence.r) < 0.4), why: 'The two-part (ISUF / mixture) model assumes the amount eaten on consumption days is independent of how often the nutrient is consumed.',
      });
    }
  }
  if (r.imputeValue !== null) {
    rows.push({ check: 'Zero imputation', result: `${r.nZero} zero(s) replaced by ${fmtNum(r.imputeValue)}`, v: verdict(r.zeroPct <= state.settings.zeroThresholdPct, false), why: 'Allowed only when zeros are rare. See the notes for the effect on the log scale.' });
  }
  rows.push({ check: 'Model converged', result: r.chosen.converged === false ? 'Optimiser reported incomplete convergence' : 'Yes', v: verdict(r.chosen.converged !== false, false), why: '' });

  const y = d.qqRawNormal.map((p) => p[1]);
  const fn = fitNormal(y), fl = fitLognormal(y), fg = fitGamma(y);
  const curves = [
    { name: 'Normal fit', f: (x) => Math.exp(-0.5 * ((x - fn.mean) / fn.sd) ** 2) / (fn.sd * Math.sqrt(2 * Math.PI)), color: COLORS[7], dash: true },
    { name: 'Log-normal fit', f: (x) => (x > 0 ? Math.exp(-0.5 * ((Math.log(x) - fl.meanlog) / fl.sdlog) ** 2) / (x * fl.sdlog * Math.sqrt(2 * Math.PI)) : NaN), color: COLORS[1] },
    { name: 'Gamma fit', f: (x) => (x > 0 ? Math.exp(fg.shape * Math.log(fg.rate) + (fg.shape - 1) * Math.log(x) - fg.rate * x - lgamma(fg.shape)) : NaN), color: COLORS[2] },
  ];
  const unit = nutrientInfo(r.nutrient).unit;
  const amountLabel = r.modelType === 'two-part' ? 'positive intakes' : 'intakes';
  return h('div', null,
    table([{ label: 'Assumption', key: 'check' }, { label: 'Result', key: 'result' }, { label: '', get: (x) => x.v }, { label: 'Why it matters', get: (x) => h('span', { class: 'small muted' }, x.why) }], rows),
    h('div', { class: 'chart-grid' },
      histogramChart(y, { title: `Observed ${amountLabel} with fitted distributions`, xLabel: unit, curves }),
      qqChart(d.qqGamma, { title: 'Q–Q: gamma', xLabel: 'Gamma quantiles', yLabel: 'Observed' }),
      qqChart(d.qqLogNormal, { title: 'Q–Q: log intake vs normal', xLabel: 'Normal quantiles', yLabel: 'log(intake)' }),
      qqChart(d.qqRawNormal, { title: 'Q–Q: intake vs normal', xLabel: 'Normal quantiles', yLabel: 'Intake' }),
      qqChart(d.randomEffects.qq, { title: 'Q–Q: person effects (log scale)', xLabel: 'Normal quantiles', yLabel: 'Person effect' }),
      scatterChart(d.meanSdPairs, { title: 'Person mean vs SD (log scale)', xLabel: 'Person mean of log intake', yLabel: 'Person SD', note: 'No trend supports a constant within-person variance.' }),
      r.consumption ? groupedBarChart(r.consumption.freq.rows.map((x) => `${x.consumedDays} of ${x.days}`), [
        { name: 'Observed', values: r.consumption.freq.rows.map((x) => x.observed) },
        { name: `Expected (${r.consumption.chosen})`, values: r.consumption.freq.rows.map((x) => x.expected) },
      ], { title: 'Participants by number of consumption days', xLabel: 'Days with intake', yLabel: 'Participants' }) : null));
}

function distTab(r) {
  const unit = nutrientInfo(r.nutrient).unit;
  const usual = [...r.results.values()].map((x) => x.usual);
  const dr = r.diag.observedByInstrument.DR, ffq = r.diag.observedByInstrument.FFQ;
  const series = [{ name: '24-h recall (DR)', values: dr, color: COLORS[0] }];
  if (ffq.length) series.push({ name: 'FFQ', values: ffq, color: COLORS[1] });
  series.push({ name: 'Usual intake', values: usual, color: COLORS[2] });
  const row = (name, v) => {
    const s = summary(v);
    const dd = Math.abs(s.mean) >= 10 ? 1 : 2;
    return { name, n: s.n, msd: `${fmtNum(s.mean, dd)} ± ${fmtNum(s.sd, dd)}`, med: `${fmtNum(s.median, dd)} (${fmtNum(s.p25, dd)}, ${fmtNum(s.p75, dd)})`, p5: s.p5, p95: s.p95 };
  };
  const rows = [row('24-h recall (DR)', dr)];
  if (ffq.length) rows.push(row('FFQ', ffq));
  rows.push(row('Usual intake (before adjustments)', usual));
  return h('div', null,
    densityChart(series, { title: `${r.label}: observed and usual intake`, xLabel: unit }),
    table([{ label: '', key: 'name' }, { label: 'n', num: true, key: 'n', d: 0 }, { label: 'Mean ± SD', key: 'msd' }, { label: 'Median (Q1, Q3)', key: 'med' }, { label: 'P5', num: true, key: 'p5' }, { label: 'P95', num: true, key: 'p95' }], rows),
    h('p', { class: 'small muted' }, 'Usual intake is narrower than single-day intake because day-to-day variation has been removed. Additions such as breast milk are applied in the next step.'));
}

function modelTab(r) {
  const fams = ['gamma', 'lognormal', 'normal'].filter((f) => r.fits[f]);
  const override = (state.settings.distributionOverrides || {})[r.nutrient] || '';
  return h('div', null,
    h('div', { class: 'row-inline' },
      h('span', null, 'Distribution for this nutrient: '),
      select([['', `Use the setting (${state.settings.distribution === 'auto' ? 'automatic by AIC' : state.settings.distribution})`], ['gamma', 'Gamma'], ['lognormal', 'Log-normal']], override, (v) => {
        state.settings.distributionOverrides = { ...(state.settings.distributionOverrides || {}) };
        if (v) state.settings.distributionOverrides[r.nutrient] = v; else delete state.settings.distributionOverrides[r.nutrient];
        saveLocal();
        rerunOne(r.nutrient);
      })),
    h('h3', null, 'Model comparison'),
    table([
      { label: 'Model', get: (x) => `${famName(x.family)}${x.family === r.family ? ' (used)' : ''}` },
      { label: 'Estimation', key: 'method' },
      { label: 'Log-likelihood', num: true, key: 'logLik', d: 2 }, { label: 'AIC', num: true, key: 'aic', d: 2 },
      { label: 'Intercept', num: true, get: (x) => x.beta[0] },
      { label: 'σ²b', num: true, key: 'sigma2b' }, { label: 'σ²w', num: true, key: 'sigma2w' },
      { label: 'Gamma shape ν', num: true, key: 'shape' },
    ], fams.map((f) => r.fits[f])),
    h('p', { class: 'small muted' }, 'σ² values of the gamma and log-normal models are on the log scale; for the normal model they are on the original scale. Gamma: σ²w = ψ′(ν).'),
    h('h3', null, 'Fixed effects of the model used'),
    table([{ label: 'Term', key: 'name' }, { label: 'Estimate', num: true, key: 'b', d: 4 }, { label: 'SE', num: true, key: 'se', d: 4 }],
      r.design.names.map((n, i) => ({ name: n, b: r.chosen.beta[i], se: r.chosen.seBeta ? r.chosen.seBeta[i] : null }))),
    r.consumption ? [
      h('h3', null, 'Probability of consumption'),
      table([{ label: 'Model', key: 'm' }, { label: 'Parameters', key: 'p' }, { label: 'Log-likelihood', num: true, key: 'll', d: 2 }, { label: 'AIC', num: true, key: 'aic', d: 2 }],
        [
          { m: `Binomial${r.consumption.chosen === 'binomial' ? ' (used)' : ''}`, p: `p = ${fmtNum(r.consumption.binomial.p, 3)}`, ll: r.consumption.binomial.logLik, aic: r.consumption.binomial.aic },
          r.consumption.betaBinomial ? { m: `Beta-binomial${r.consumption.chosen === 'beta-binomial' ? ' (used)' : ''}`, p: `α = ${fmtNum(r.consumption.betaBinomial.alpha)}, β = ${fmtNum(r.consumption.betaBinomial.beta)}, ρ = ${fmtNum(r.consumption.betaBinomial.rho, 3)}`, ll: r.consumption.betaBinomial.logLik, aic: r.consumption.betaBinomial.aic } : null,
        ].filter(Boolean)),
      table([{ label: 'Days observed', key: 'days' }, { label: 'Days with intake', key: 'consumedDays' }, { label: 'Observed', num: true, key: 'observed', d: 0 }, { label: 'Expected', num: true, key: 'expected', d: 1 }], r.consumption.freq.rows),
    ] : null,
    h('p', { class: 'small muted' }, `${r.nObs} observations, ${r.nPersons} participants (${r.nDR} DR, ${r.nFFQ} FFQ).`));
}

function peopleTab(r) {
  const rows = [...r.results.values()];
  const two = r.modelType === 'two-part';
  return table([
    { label: 'Participant', key: 'pid' },
    { label: 'Observed DR', num: true, key: 'observedDR' },
    { label: 'FFQ', num: true, key: 'observedFFQ' },
    two ? { label: 'Days with intake', get: (x) => `${x.consumedDays} of ${x.totalDays}` } : null,
    two ? { label: 'P(consumption)', num: true, key: 'prob', d: 3 } : null,
    two ? { label: 'Amount on consumption days', num: true, key: 'amount' } : null,
    { label: 'Shrinkage', num: true, key: 'shrink', d: 3 },
    { label: 'Usual intake', num: true, key: 'usual' },
  ].filter(Boolean), rows, { maxRows: 300 });
}

function rerunOne(key) {
  const i = state.results.findIndex((x) => x.nutrient === key);
  const info = nutrientInfo(key);
  try {
    const res = estimateNutrient(key, state.ingest.observations, state.ingest.people, state.settings, info.label);
    res.unit = info.unit;
    state.results[i] = res;
    recomputePost();
    toast(`${info.label} re-estimated.`, 'ok');
  } catch (e) {
    toast(e.message, 'error');
  }
  render();
}
