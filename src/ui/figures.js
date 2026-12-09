// Figures and assumption checks for one nutrient result — shared by the Assumptions step,
// the Results step and the Excel "Plots" sheet.
import { h } from './dom.js';
import { histogramChart, qqMultiChart, qqChart, scatterChart, groupedBarChart, densityChart, MODEL_COLORS, MODEL_NAMES, COLORS } from './charts.js';
import { fmtP } from '../core/usual.js';
import { fmtNum } from './dom.js';

export const FAMS = ['gamma', 'lognormal', 'normal'];

/** Assumption checklist: [{title, result, status: ok|warn|bad|info, why}] */
export function assumptionRows(r, settings) {
  const d = r.diag;
  const rows = [];
  const add = (title, result, status, why) => rows.push({ title, result, status, why });
  if (r.metrics) {
    const best = ['gamma', 'lognormal'].filter((f) => r.metrics[f]).sort((a, b) => r.metrics[a].aic - r.metrics[b].aic)[0];
    const m = r.metrics[r.family];
    add('Chosen distribution fits the data', `${MODEL_NAMES[r.family]}: Akaike weight ${fmtNum(m?.weight, 2)} vs the other skewed model; KS D = ${fmtNum(m?.ksD, 3)}, percentile error ${fmtNum(m?.mape, 1)}%`,
      !m ? 'info' : best === r.family && m.ksD < 0.08 ? 'ok' : best === r.family || m.ksD < 0.1 ? 'warn' : 'bad',
      'Lower AIC = better fit for the number of parameters; KS D and percentile error measure how far the model\'s distribution is from the data (see Model comparison).');
  }
  add('Intakes are right-skewed', `Skewness ${fmtNum(r.checks.raw.skewness, 2)}; Shapiro–Wilk W = ${fmtNum(r.checks.raw.W, 3)}, p ${fmtP(r.checks.raw.p)}`,
    'info', 'Explains why a gamma or log-normal model is used instead of the normal distribution.');
  add('Log intakes are close to normal', `Skewness ${fmtNum(r.checks.log.skewness, 2)}; W = ${fmtNum(r.checks.log.W, 3)}, p ${fmtP(r.checks.log.p)}`,
    Math.abs(r.checks.log.skewness) < 0.5 ? 'ok' : Math.abs(r.checks.log.skewness) < 1 ? 'warn' : 'bad',
    'Required by the log-normal model. |skewness| < 0.5 is a practical guide; with large samples the test p-value flags even tiny departures.');
  add('Person effects are normal (log scale)', `Shapiro–Wilk W = ${fmtNum(d.randomEffects.sw.W, 3)}, p ${fmtP(d.randomEffects.sw.p)}`,
    d.randomEffects.sw.p >= 0.05 ? 'ok' : d.randomEffects.sw.W > 0.97 ? 'warn' : 'bad',
    'The model assumes usual intakes are log-normally distributed across people.');
  if (r.family === 'lognormal' && d.within.n > 2) {
    add('Day-to-day deviations are normal (log scale)', `W = ${fmtNum(d.within.sw.W, 3)}, p ${fmtP(d.within.sw.p)} (n = ${d.within.n})`,
      d.within.sw.p >= 0.05 ? 'ok' : d.within.sw.W > 0.95 ? 'warn' : 'bad', 'The log-normal model assumes normal within-person errors on the log scale.');
  }
  add('Within-person variance is constant', `Correlation of person mean and SD (log scale) r = ${fmtNum(d.homoscedasticity.r, 2)}, p ${fmtP(d.homoscedasticity.p)} (n = ${d.homoscedasticity.n})`,
    Math.abs(d.homoscedasticity.r) < 0.2 || d.homoscedasticity.p >= 0.05 ? 'ok' : Math.abs(d.homoscedasticity.r) < 0.4 ? 'warn' : 'bad',
    'One within-person variance is assumed for everybody on the log scale (Nusser et al. 1996).');
  add('Enough repeated measurements', `${r.nRepeat} participants with 2 or more values`, r.nRepeat >= 50 ? 'ok' : r.nRepeat >= 30 ? 'warn' : 'bad',
    'At least 50 people with repeated values are recommended to estimate the within-person variance.');
  const ratio = r.chosen.sigma2w / r.chosen.sigma2b;
  add('Between-person variance is estimable', `σ²b = ${fmtNum(r.chosen.sigma2b)}, σ²w = ${fmtNum(r.chosen.sigma2w)}, ratio σ²w/σ²b = ${fmtNum(ratio, 2)}`,
    !(r.chosen.sigma2b > 1e-6) || !Number.isFinite(ratio) || ratio > 1e4 ? 'bad' : ratio > 10 ? 'warn' : 'ok',
    'When σ²b is (almost) zero everybody gets the group mean; a ratio above ~10 means very strong shrinkage.');
  if (d.instrument && d.instrument.n) {
    add('FFQ and 24-h recall agree', `FFQ/recall geometric-mean ratio ${fmtNum(d.instrument.ratio, 2)}; correlation of logs r = ${fmtNum(d.instrument.correlation.r, 2)} (n = ${d.instrument.n})`,
      d.instrument.correlation.r > 0.3 && Math.abs(Math.log(d.instrument.ratio)) < 0.3 ? 'ok' : d.instrument.correlation.r > 0.1 ? 'warn' : 'bad',
      settings.instrumentEffect ? 'A systematic difference is absorbed by the FFQ fixed effect; a low correlation means the FFQ adds little information about the person.' : 'Switch on the FFQ fixed effect in Model settings if the ratio is far from 1.');
  }
  if (r.consumption) {
    const c = r.consumption;
    add('Consumption-frequency model fits', `${c.chosen}: χ² = ${fmtNum(c.freq.chiSquare, 2)}, df ${c.freq.df}, p ${fmtP(c.freq.p)}${c.betaBinomial ? `; AIC beta-binomial ${fmtNum(c.betaBinomial.aic, 1)} vs binomial ${fmtNum(c.binomial.aic, 1)}` : ' (one recall per person: beta-binomial not identifiable)'}`,
      !c.freq.df ? 'info' : c.freq.p >= 0.05 ? 'ok' : c.freq.p >= 0.01 ? 'warn' : 'bad', 'Observed vs expected number of participants by number of consumption days.');
    if (d.independence && Number.isFinite(d.independence.r)) {
      add('Probability and amount are independent', `r = ${fmtNum(d.independence.r, 2)}, p ${fmtP(d.independence.p)}`,
        Math.abs(d.independence.r) < 0.2 || d.independence.p >= 0.05 ? 'ok' : Math.abs(d.independence.r) < 0.4 ? 'warn' : 'bad',
        'The two-part model multiplies the probability and the amount, which assumes they are unrelated.');
    }
  }
  if (r.imputeValue !== null && r.imputeValue !== undefined) {
    const nz = (r.nZero || 0) + (r.nZeroFFQ || 0);
    add('Zero imputation', `${nz} zero(s) replaced by ${fmtNum(r.imputeValue)} (${fmtNum(r.zeroPct, 2)}% of recall days)`,
      r.warnings.some((w) => w.includes('imputed value lies')) ? 'warn' : 'ok', 'Allowed only when zeros are rare; a very small value becomes an extreme low value on the log scale.');
  }
  add('Model converged', r.chosen.converged === false ? 'The optimiser reported incomplete convergence' : 'Yes', r.chosen.converged === false ? 'bad' : 'ok', '');
  return rows;
}

export function tally(rows) {
  const c = { ok: 0, warn: 0, bad: 0 };
  for (const r of rows) if (c[r.status] !== undefined) c[r.status]++;
  return c;
}

/** Model-comparison figures: histogram with model densities, PIT Q–Q, percentiles. */
export function comparisonFigures(r, unit) {
  const d = r.diag;
  const fams = FAMS.filter((f) => r.metrics && r.metrics[f]);
  const what = r.modelType === 'two-part' ? 'positive intakes (amount on consumption days)' : 'intakes';
  const hist = histogramChart(d.yAmt, {
    title: `${r.label}: observed ${r.modelType === 'two-part' ? 'positive ' : ''}intakes and fitted models`,
    xLabel: unit,
    curves: fams.filter((f) => d.modelDensity && d.modelDensity[f]).map((f) => ({ name: MODEL_NAMES[f], pts: d.modelDensity[f], color: MODEL_COLORS[f], dash: f === 'normal' })),
    note: `Curves are the single-day distributions implied by each mixed model (person effect integrated out) for the observed ${what}.`,
  });
  const qq = qqMultiChart(fams.map((f) => ({ name: MODEL_NAMES[f], points: r.metrics[f].qq, color: MODEL_COLORS[f] })), {
    title: `${r.label}: PIT Q–Q plot (all models)`,
    note: 'Each point is one observation transformed by the model\'s distribution. The closer to the diagonal, the better the model fits.',
  });
  const probs = r.metrics[fams[0]].percentiles.map((p) => `P${Math.round(p.p * 100)}`);
  const pct = groupedBarChart(probs, [
    { name: 'Observed', values: r.metrics[fams[0]].percentiles.map((p) => p.observed), color: '#94a3b8' },
    ...fams.map((f) => ({ name: MODEL_NAMES[f], values: r.metrics[f].percentiles.map((p) => p.model), color: MODEL_COLORS[f] })),
  ], { title: `${r.label}: observed vs model percentiles`, yLabel: unit, note: 'Percentiles of single-day intake: data vs each model.' });
  return [hist, qq, pct];
}

/** Assumption figures. */
export function assumptionFigures(r, unit) {
  const d = r.diag;
  const figs = [
    qqChart(d.randomEffects.qq, { title: `${r.label}: Q–Q of person effects`, xLabel: 'Normal quantiles', yLabel: 'Person effect (log scale)' }),
    scatterChart(d.meanSdPairs, { title: `${r.label}: person mean vs SD (log scale)`, xLabel: 'Person mean of log intake', yLabel: 'Person SD of log intake', note: 'A flat trend line supports a constant within-person variance.' }),
    qqChart(d.qqLogNormal, { title: `${r.label}: Q–Q of log intake`, xLabel: 'Normal quantiles', yLabel: 'log(intake)' }),
  ];
  if (r.consumption) {
    figs.push(groupedBarChart(r.consumption.freq.rows.map((x) => `${x.consumedDays} of ${x.days}`), [
      { name: 'Observed', values: r.consumption.freq.rows.map((x) => x.observed), color: '#94a3b8' },
      { name: `Expected (${r.consumption.chosen})`, values: r.consumption.freq.rows.map((x) => x.expected), color: COLORS[0] },
    ], { title: `${r.label}: participants by number of consumption days`, xLabel: 'Recall days with intake', yLabel: 'Participants' }));
  }
  return figs;
}

/** Observed (DR, FFQ) vs usual intake distribution. */
export function usualFigure(r, unit, usualValues) {
  const dr = r.diag.observedByInstrument.DR, ffq = r.diag.observedByInstrument.FFQ;
  const series = [{ name: '24-h recall', values: dr, color: COLORS[0] }];
  if (ffq.length) series.push({ name: 'FFQ', values: ffq, color: COLORS[1] });
  series.push({ name: 'Usual intake', values: usualValues, color: COLORS[2] });
  return densityChart(series, { title: `${r.label}: observed and usual intake`, xLabel: unit, note: 'Usual intake is narrower than single-day intake because day-to-day variation has been removed. Dashed lines mark the means.' });
}

/** Model-comparison metrics table rows. */
export function metricRows(r) {
  return FAMS.filter((f) => r.metrics && r.metrics[f]).map((f) => ({ f, ...r.metrics[f], used: f === r.family }));
}

export function figureGrid(figs) {
  return h('div', { class: 'chart-grid' }, figs);
}
