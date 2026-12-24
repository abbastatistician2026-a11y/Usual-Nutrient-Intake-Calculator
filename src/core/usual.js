// Usual (habitual) intake estimation — measurement-error model with shrinkage.
//
// One-part model (nutrients consumed (almost) daily)
//   Transformed scale t = log y.  t_ij = x_ij'β + b_i + e_ij
//   Person-level deviation  d_i = mean over prediction days of (t_ij − x_ij'β)
//   NRC/ISU shrinkage       S_i = sqrt( σ²_b / (σ²_b + σ²_w / n_i) )   (keeps the variance σ²_b)
//   Usual intake            exp( x_ref'β + S_i d_i )  (+ σ²_w/2 back-transformation for lognormal)
// Two-part (mixture distribution) model (Joseph et al. 2025) for nutrients with > threshold % zeros
//   P(consumption) per person from a beta-binomial (empirical-Bayes posterior mean)
//   Amount on consumption days from the gamma/lognormal model on positive intakes (as above)
//   Usual intake = probability × amount
import { fitLMM } from '../stats/lmm.js';
import { fitGammaGLMM } from '../stats/gammaGlmm.js';
import { fitBetaBinomial, fitBinomial, frequencyTable, posteriorProbability } from '../stats/betabinom.js';
import {
  summary, shapiroWilk, skewness, kurtosis, fitNormal, fitLognormal, fitGamma, correlation, mean, sd, finite, qqPoints, minOf } from '../stats/describe.js';
import { digamma, trigamma } from '../stats/special.js';
import { cholesky } from '../stats/optim.js';
import { modelMetrics, akaikeWeights, mixturePdf } from '../stats/gof.js';

export const DEFAULT_SETTINGS = {
  design: 'dr_ffq', // 'dr_ffq' (one 24-h recall + FFQ converted to a day) | 'multi_dr' (repeated 24-h recalls)
  zeroThresholdPct: 3,
  imputeRule: 'mean_div', // 'mean_div' | 'half_min' | 'fixed'
  imputeDivisor: 1000000,
  imputeFixed: 0.001,
  twoPart: true,
  distribution: 'auto', // 'auto' (AIC: gamma vs lognormal) | 'gamma' | 'lognormal'
  distributionOverrides: {}, // nutrient → 'gamma' | 'lognormal'
  consumptionModel: 'betabinomial', // 'betabinomial' | 'binomial' | 'auto'
  shrinkage: 'nrc', // 'nrc' (sqrt; distribution) | 'blup' (individual prediction)
  shrinkDays: 'auto', // 'auto' = number of prediction days per person | a fixed number (R script used 2)
  shrinkDaysFixed: 2,
  gammaCentering: 'exact', // 'exact' (bias-corrected E[log ȳ]) | 'paper' (Joseph et al. / R script)
  lognormalBackTransform: 'mean', // 'mean' (exp(ẑ + σ²_w/2)) | 'median' (exp(ẑ), R script)
  instrumentEffect: true, // FFQ vs DR fixed effect (DR + FFQ design)
  sequenceEffect: false, // first recall vs later recalls (repeated-recall design)
  covariates: [], // participant-level covariates in the amount model
  predictionObs: 'dr', // 'dr' = use 24-h recall values for each person's prediction | 'all'
  nAGQ: 15,
  minRepeatWarn: 50,
};

const INSTR_COL = 'FFQ (vs 24-h recall)';
const SEQ_COL = 'Recall 2+ (vs first recall)';

/**
 * Estimate usual intake for one nutrient.
 * obs: [{pid, instrument, day, values}], people: Map, settings
 * Returns a result object with per-person estimates, model fits, diagnostics and an explanation.
 */
export function estimateNutrient(nutrient, obs, people, settings, label = nutrient) {
  const S = { ...DEFAULT_SETTINGS, ...settings };
  const steps = [];
  const warnings = [];
  const say = (title, text) => steps.push({ title, text });

  // ---------- 1. data ----------
  let rows = obs.filter((o) => Number.isFinite(o.values[nutrient]));
  const negatives = rows.filter((o) => o.values[nutrient] < 0).length;
  if (negatives) warnings.push(`${negatives} negative value(s) were excluded.`);
  rows = rows.filter((o) => o.values[nutrient] >= 0);
  if (S.design === 'multi_dr') rows = rows.filter((o) => o.instrument === 'DR');
  const nDR = rows.filter((o) => o.instrument === 'DR').length;
  const nFFQ = rows.filter((o) => o.instrument === 'FFQ').length;
  const perPerson = groupBy(rows, (o) => o.pid);
  const nPersons = perPerson.size;
  const nRepeat = [...perPerson.values()].filter((a) => a.length >= 2).length;
  if (!rows.length) return { nutrient, label, error: 'No values for this nutrient.', steps, warnings };
  say('Data used',
    S.design === 'dr_ffq'
      ? `${rows.length} observations from ${nPersons} participants: ${nDR} 24-h recall values and ${nFFQ} FFQ values (FFQ converted to a daily intake). The FFQ values are used only to estimate the within-person variance (and the instrument difference); each participant's usual intake is predicted from their 24-h recall value.`
      : `${rows.length} 24-h recall days from ${nPersons} participants; ${nRepeat} participants have 2 or more recalls.`);
  if (nRepeat === 0) {
    return { nutrient, label, error: 'No participant has repeated measurements, so within-person variance cannot be estimated. Add a second recall or the FFQ.', steps, warnings };
  }
  if (nRepeat < S.minRepeatWarn) warnings.push(`Only ${nRepeat} participants have repeated measurements; at least ${S.minRepeatWarn} are recommended for stable variance estimates.`);

  // ---------- 2. zeros ----------
  // Zero intakes are judged on the 24-h recall days (an FFQ converted to a daily intake is an
  // average over a long period and is rarely zero, so it says nothing about non-consumption days).
  const y0 = rows.filter((o) => o.instrument === 'DR').map((o) => o.values[nutrient]);
  const yAll = rows.map((o) => o.values[nutrient]);
  const nZero = y0.filter((v) => v === 0).length;
  const zeroPct = y0.length ? (100 * nZero) / y0.length : 0;
  const nZeroAll = yAll.filter((v) => v === 0).length;
  const nZeroFFQ = nZeroAll - nZero;
  const positives = yAll.filter((v) => v > 0);
  if (!positives.length) return { nutrient, label, error: 'All values are zero.', steps, warnings, zeroPct };
  let modelType, imputeValue = null;
  if (nZeroAll === 0) {
    modelType = 'one-part';
    say('Zero intakes', 'There are no zero intakes, so a one-part model is used on all values.');
  } else if (zeroPct <= S.zeroThresholdPct || !S.twoPart) {
    modelType = 'one-part (zeros imputed)';
    const mp = mean(positives);
    if (S.imputeRule === 'half_min') imputeValue = minOf(positives) / 2;
    else if (S.imputeRule === 'fixed') imputeValue = S.imputeFixed;
    else imputeValue = mp / S.imputeDivisor;
    const why = zeroPct <= S.zeroThresholdPct
      ? `${fmt(zeroPct, 2)}% of 24-h recall days have zero intake (${nZero} of ${y0.length})${nZeroFFQ ? ` and ${nZeroFFQ} FFQ value(s) are zero` : ''}, which is at or below the ${S.zeroThresholdPct}% threshold.`
      : `${fmt(zeroPct, 2)}% of values are zero, above the ${S.zeroThresholdPct}% threshold, but the two-part model is switched off in Settings.`;
    const rule = S.imputeRule === 'half_min' ? 'half of the smallest positive value' : S.imputeRule === 'fixed' ? 'a fixed value' : `mean of positive values ÷ ${S.imputeDivisor.toLocaleString()}`;
    say('Zero intakes', `${why} Gamma and log-normal models cannot use zeros, so each zero was replaced by ${rule} = ${fmtSig(imputeValue)}.`);
    if (!(zeroPct <= S.zeroThresholdPct)) warnings.push('Zeros exceed the threshold but were imputed because the two-part model is off.');
    const lp = positives.map(Math.log);
    const zImp = (Math.log(imputeValue) - mean(lp)) / sd(lp);
    if (zImp < -4) warnings.push(`The imputed value lies ${fmt(-zImp, 1)} SD below the mean on the log scale, so imputed zeros act as extreme low values and inflate the within-person variance. Consider "half of the smallest positive value" in Settings (sensitivity analysis).`);
  } else {
    modelType = 'two-part';
    say('Zero intakes', `${fmt(zeroPct, 2)}% of 24-h recall days have zero intake (${nZero} of ${y0.length}), above the ${S.zeroThresholdPct}% threshold. The two-part mixture distribution method (Joseph et al. 2025) is used: the probability of consuming the nutrient on a day is modelled with a beta-binomial distribution, and the amount on consumption days with a gamma or log-normal mixed model.`);
  }

  // ---------- 3. data for the amount model ----------
  const amountRows = modelType === 'two-part' ? rows.filter((o) => o.values[nutrient] > 0) : rows;
  const yAmt = amountRows.map((o) => (o.values[nutrient] > 0 ? o.values[nutrient] : imputeValue));
  const design = buildDesign(amountRows, people, S);
  if (design.dropped.length) warnings.push(`Dropped model terms (no variation or collinear): ${design.dropped.join(', ')}.`);
  if (design.filled) warnings.push(`${design.filled} participant(s) had missing covariate values; the mean (numeric) or reference level (categorical) was used.`);
  const groups = amountRows.map((o) => o.pid);
  const amtPersons = groupBy(amountRows, (o) => o.pid);
  const nRepeatAmt = [...amtPersons.values()].filter((a) => a.length >= 2).length;
  if (nRepeatAmt === 0) {
    return { nutrient, label, error: 'No participant has two or more positive intakes, so the within-person variance of the amount cannot be estimated.', steps, warnings, zeroPct };
  }
  if (modelType === 'two-part' && S.design === 'dr_ffq') {
    say('Amount model data', `Positive 24-h recall values and positive FFQ values enter the amount model. An FFQ converted to a daily intake averages over consumption and non-consumption days, so it is systematically lower than the amount on a consumption day; ${S.instrumentEffect ? 'the FFQ fixed effect absorbs this difference (on average log of the probability of consumption) so it does not inflate the within-person variance' : 'the FFQ fixed effect is switched off, so this difference inflates the within-person variance'}.`);
    if (!S.instrumentEffect) warnings.push('Two-part model with the FFQ fixed effect switched off: the FFQ/recall difference is treated as within-person variation.');
  }
  if (modelType === 'two-part' && nRepeatAmt < S.minRepeatWarn) warnings.push(`Only ${nRepeatAmt} participants have 2+ positive intakes for the amount model.`);

  // ---------- 4. distribution checks ----------
  const logY = yAmt.map(Math.log);
  const checks = {
    raw: { ...shapiroWilk(yAmt), skewness: skewness(yAmt), kurtosis: kurtosis(yAmt) },
    log: { ...shapiroWilk(logY), skewness: skewness(logY), kurtosis: kurtosis(logY) },
  };
  const iid = { normal: fitNormal(yAmt), lognormal: fitLognormal(yAmt), gamma: fitGamma(yAmt) };

  // ---------- 5. model fits ----------
  const fits = {};
  let lmmLog;
  try {
    lmmLog = fitLMM(logY, design.X, groups, { reml: true });
    const jac = logY.reduce((a, v) => a + v, 0);
    fits.lognormal = { ...lmmLog, logLikY: lmmLog.logLik - jac, aicY: lmmLog.aic + 2 * jac };
  } catch (e) { warnings.push(`Log-normal model failed: ${e.message}`); }
  try {
    const nm = fitLMM(yAmt, design.X, groups, { reml: false });
    fits.normal = { ...nm, logLikY: nm.logLik, aicY: nm.aic };
  } catch (e) { /* reference only */ }
  try {
    let start = null;
    if (lmmLog) {
      const b = lmmLog.beta.slice();
      b[0] += lmmLog.sigma2w / 2;
      start = [...b, 0.5 * Math.log(Math.max(lmmLog.sigma2b, 1e-4)), Math.log(1 / Math.max(Math.exp(lmmLog.sigma2w) - 1, 1e-3))];
    }
    const g = fitGammaGLMM(yAmt, design.X, groups, { nAGQ: S.nAGQ, start });
    fits.gamma = { ...g, logLikY: g.logLik, aicY: g.aic };
    if (!g.converged) warnings.push('Gamma model optimiser reported incomplete convergence; check estimates.');
  } catch (e) { warnings.push(`Gamma model failed: ${e.message}`); }

  // goodness-of-fit metrics for every fitted model (same data, same scale)
  const metrics = {};
  for (const f of ['gamma', 'lognormal', 'normal']) {
    const F0 = fits[f];
    if (!F0) continue;
    try {
      const eta = design.X.map((x) => dotp(x, F0.beta));
      const sw = f === 'gamma' ? trigamma(F0.shape) : F0.sigma2w;
      metrics[f] = modelMetrics(f, { sigma2b: F0.sigma2b, sigma2w: sw, shape: F0.shape, logLik: F0.logLikY, k: F0.k }, yAmt, eta);
      metrics[f].fitArgs = { sigma2b: F0.sigma2b, sigma2w: sw, shape: F0.shape };
    } catch (e) { /* metrics are optional */ }
  }
  akaikeWeights(Object.values(metrics), [metrics.gamma, metrics.lognormal].filter(Boolean));

  // choose distribution
  const override = (S.distributionOverrides || {})[nutrient];
  const wanted = override || S.distribution;
  let family;
  const aicTxt = ['gamma', 'lognormal', 'normal'].filter((f) => fits[f]).map((f) => `${famName(f)} ${fmt(fits[f].aicY, 1)}`).join(', ');
  if (wanted === 'gamma' || wanted === 'lognormal') {
    family = fits[wanted] ? wanted : wanted === 'gamma' ? 'lognormal' : 'gamma';
    if (!fits[wanted]) warnings.push(`${famName(wanted)} model could not be fitted; ${famName(family)} used instead.`);
    say('Choice of distribution', `${famName(family)} was used (${override ? 'set for this nutrient' : 'set in Settings'}). AIC on the original scale (lower is better): ${aicTxt}.`);
  } else {
    family = fits.gamma && fits.lognormal ? (fits.gamma.aicY <= fits.lognormal.aicY ? 'gamma' : 'lognormal') : fits.gamma ? 'gamma' : 'lognormal';
    say('Choice of distribution', `Intakes are compared with gamma and log-normal mixed models fitted by maximum likelihood; both AICs are on the original intake scale (the log-normal AIC includes the Jacobian 2Σlog y). AIC: ${aicTxt}. ${famName(family)} has the lower AIC and is used. (The normal model is shown only for reference; nutrient intakes are usually right-skewed: skewness ${fmt(checks.raw.skewness, 2)}, Shapiro–Wilk p ${fmtP(checks.raw.p)} on the original scale.)`);
  }
  if (!fits[family]) return { nutrient, label, error: 'No model could be fitted.', steps, warnings, zeroPct };
  const F = fits[family];
  const sigma2b = F.sigma2b;
  const sigma2w = family === 'gamma' ? trigamma(F.shape) : F.sigma2w;
  const beta = F.beta;
  const boundary = !(sigma2b > 1e-7) || !(sigma2b > 1e-5 * sigma2w);
  if (boundary) warnings.push('Between-person variance is estimated as (almost) zero: every participant gets the group mean (no individual variation).');
  say('Variance components',
    family === 'gamma'
      ? `Gamma GLMM with log link (${F.method}). Intercept α = ${fmt(beta[0], 4)} (log scale), between-person variance σ²_b = ${fmtSig(sigma2b)}, gamma shape ν = ${fmtSig(F.shape)} (dispersion 1/ν = ${fmtSig(1 / F.shape)}). Within-person variance on the log scale σ²_w = ψ′(ν) = ${fmtSig(sigma2w)}. Variance ratio σ²_w/σ²_b = ${fmt(sigma2w / sigma2b, 2)}.`
      : `Linear mixed model on log intake (REML, as lme4::lmer). Intercept α = ${fmt(beta[0], 4)}, between-person variance σ²_b = ${fmtSig(sigma2b)}, within-person variance σ²_w = ${fmtSig(sigma2w)}. Variance ratio σ²_w/σ²_b = ${fmt(sigma2w / sigma2b, 2)}.`);
  if (design.names.length > 1) {
    say('Fixed effects', design.names.slice(1).map((n, i) => `${n}: ${fmt(beta[i + 1], 4)}${F.seBeta ? ` (SE ${fmt(F.seBeta[i + 1], 4)})` : ''} on the log scale`).join('; ') + '. Predictions are made for the reference level (24-h recall, first recall) and each participant\'s own covariate values.');
  }

  // ---------- 6. consumption probability (two-part) ----------
  let consumption = null;
  const pIndex = new Map();
  if (modelType === 'two-part') {
    // Consumption frequency is counted on 24-h recall days only (Joseph et al. 2025 fit the
    // beta-binomial to the number of positive recalls out of r recalls).
    const pids = [...perPerson.keys()].filter((p) => perPerson.get(p).some((o) => o.instrument === 'DR'));
    const drOf = (p) => perPerson.get(p).filter((o) => o.instrument === 'DR');
    const k = pids.map((p) => drOf(p).filter((o) => o.values[nutrient] > 0).length);
    const n = pids.map((p) => drOf(p).length);
    const bin = fitBinomial(k, n);
    const allOne = n.every((v) => v === 1);
    let bb = null;
    if (!allOne) { try { bb = fitBetaBinomial(k, n); } catch (e) { warnings.push(`Beta-binomial fit failed: ${e.message}`); } }
    let chosen;
    if (!bb) chosen = bin;
    else if (S.consumptionModel === 'binomial') chosen = bin;
    else if (S.consumptionModel === 'auto') chosen = bb.aic <= bin.aic ? bb : bin;
    else chosen = bb;
    if (allOne) warnings.push('Each participant has only one 24-h recall, so the beta-binomial (person-to-person variation in the probability of consumption) cannot be estimated; every participant gets the observed proportion of consumption days. Repeated recalls on at least part of the sample are needed for individual probabilities.');
    if (chosen.family === 'beta-binomial' && mean(n) < 6) warnings.push(`Participants have ${fmt(mean(n), 1)} recall days on average. For a nutrient eaten only on some days, the spread of usual intake then tends to be too narrow: the low percentiles read higher than the truth and the high ones a little lower (the mean is little affected). More recall days reduce this.`);
    const post = posteriorProbability(k, n, chosen);
    pids.forEach((p, i) => pIndex.set(p, { k: k[i], n: n[i], p: post[i] }));
    const freq = frequencyTable(k, n, chosen);
    consumption = { binomial: bin, betaBinomial: bb, chosen: chosen.family, fit: chosen, freq, k, n };
    say('Probability of consumption',
      chosen.family === 'beta-binomial'
        ? `Number of consumption days k_i out of n_i observed days follows a beta-binomial distribution with α = ${fmtSig(bb.alpha)}, β = ${fmtSig(bb.beta)} (mean probability ${fmt(bb.mean, 3)}, intra-person correlation ρ = ${fmt(bb.rho, 3)}). AIC beta-binomial ${fmt(bb.aic, 1)} vs binomial ${fmt(bin.aic, 1)}. Each participant's probability is the posterior mean p_i = (α + k_i)/(α + β + n_i).`
        : `A binomial model (common probability p = ${fmt(bin.p, 3)}) was used${bb ? ` (AIC binomial ${fmt(bin.aic, 1)} vs beta-binomial ${fmt(bb.aic, 1)})` : ''}; every participant has the same probability of consumption.`);
  }

  // ---------- 7. prediction ----------
  const predInstr = S.design === 'dr_ffq' && S.predictionObs === 'dr' ? 'DR' : null;
  const xRefFor = (pid) => design.rowFor({ pid, instrument: 'DR', day: 1 });
  const results = new Map();
  const shrinks = [];
  for (const [pid, prs] of perPerson) {
    if (!prs.some((o) => o.instrument === 'DR')) continue; // usual intake only for participants with a recall
    let use = predInstr ? prs.filter((o) => o.instrument === predInstr) : prs;
    if (modelType === 'two-part') use = use.filter((o) => o.values[nutrient] > 0);
    const n = use.length;
    const nEff = S.shrinkDays === 'auto' ? Math.max(n, 1) : S.shrinkDaysFixed;
    const xref = xRefFor(pid);
    const etaRef = dotp(xref, beta);
    let d = 0, varW;
    if (family === 'gamma') {
      if (n > 0) {
        const ystar = mean(use.map((o) => valueOf(o, nutrient, imputeValue) * Math.exp(-dotp(design.rowFor(o), beta))));
        d = Math.log(ystar);
        if (S.gammaCentering === 'exact') d -= digamma(n * F.shape) - Math.log(n * F.shape);
        varW = S.gammaCentering === 'exact' ? trigamma(nEff * F.shape) : trigamma(F.shape) / nEff;
      } else varW = trigamma(F.shape);
    } else {
      if (n > 0) d = mean(use.map((o) => Math.log(valueOf(o, nutrient, imputeValue)) - dotp(design.rowFor(o), beta)));
      varW = sigma2w / nEff;
    }
    let shrink = 0;
    if (!boundary && n > 0) shrink = S.shrinkage === 'blup' ? sigma2b / (sigma2b + varW) : Math.sqrt(sigma2b / (sigma2b + varW));
    shrinks.push(shrink);
    const z = etaRef + shrink * d;
    let amount = family === 'lognormal' && S.lognormalBackTransform === 'mean' ? Math.exp(z + sigma2w / 2) : Math.exp(z);
    const drVals = prs.filter((o) => o.instrument === 'DR').map((o) => o.values[nutrient]);
    const ffqVals = prs.filter((o) => o.instrument === 'FFQ').map((o) => o.values[nutrient]);
    const res = { pid, nDays: n, shrink, z, amount, observedDR: mean(drVals), observedFFQ: ffqVals.length ? mean(ffqVals) : null };
    if (modelType === 'two-part') {
      const pi = pIndex.get(pid);
      res.prob = pi.p;
      res.consumedDays = pi.k;
      res.totalDays = pi.n;
      res.usual = pi.p * amount;
    } else res.usual = amount;
    results.set(pid, res);
  }
  const usualVals = [...results.values()].map((r) => r.usual);
  const shrinkTxt = S.shrinkage === 'blup'
    ? 'BLUP shrinkage S_i = σ²_b / (σ²_b + σ²_w,i) (individual prediction; the distribution is narrower than the true usual-intake distribution)'
    : 'NRC/ISU shrinkage S_i = √(σ²_b / (σ²_b + σ²_w,i)), which gives the estimated usual intakes the between-person variance σ²_b (appropriate for estimating the distribution and prevalence of inadequacy)';
  const daysTxt = S.shrinkDays === 'auto'
    ? (S.design === 'dr_ffq' ? 'n_i = number of 24-h recall values used for the person (normally 1)' : 'n_i = number of recall days used for the person')
    : `n_i fixed at ${S.shrinkDaysFixed} (as in the original R script)`;
  let predTxt;
  if (family === 'gamma') {
    predTxt = S.gammaCentering === 'exact'
      ? `For each participant z_i = log(ȳ*_i) − [ψ(n_iν) − log(n_iν)], where ȳ*_i is the mean of their ${modelType === 'two-part' ? 'positive ' : ''}intakes with fixed effects removed; the bracket removes the known bias of the log of a gamma mean, and Var(z_i | person) = ψ′(n_iν). `
      : `For each participant z_i = log(ȳ_i) (Joseph et al. 2025, Eq. 4) with Var(z_i | person) ≈ ψ′(ν)/n_i. `;
  } else predTxt = `For each participant z_i = mean of log intakes (fixed effects removed), Var(z_i | person) = σ²_w/n_i. `;
  say('Shrinkage and prediction', `${predTxt}The deviation from the group mean is shrunk towards it with ${shrinkTxt}; ${daysTxt}. Mean shrinkage factor: ${fmt(mean(shrinks), 3)}.`);
  say('Back-transformation',
    family === 'gamma'
      ? `Because the gamma model has a log link, exp(α + S_i z_i) is directly the person's mean intake${modelType === 'two-part' ? ' on consumption days' : ''}; no further correction is needed.`
      : S.lognormalBackTransform === 'mean'
        ? `exp(α + S_i z_i + σ²_w/2): adding half the within-person variance converts the log-scale value to the person's mean intake (without it the result is the person's median day, which underestimates usual intake by the factor exp(σ²_w/2) = ${fmt(Math.exp(sigma2w / 2), 3)}).`
        : `exp(α + S_i z_i) as in the original R script. Note: this is the person's median day, not mean; it is lower than the usual (mean) intake by the factor exp(σ²_w/2) = ${fmt(Math.exp(sigma2w / 2), 3)}.`);
  if (modelType === 'two-part') say('Usual intake', 'Usual intake_i = p_i × amount_i (probability of consumption × usual amount on consumption days). Participants with no positive day get the population amount on consumption days multiplied by their (low) probability.');

  // ---------- 8. assumption diagnostics ----------
  const diag = diagnostics({ metrics, family, F, amountRows, yAmt, logY, design, groups, nutrient, imputeValue, consumption, pIndex, perPerson, rows, S });
  return {
    nutrient, label, modelType, family, zeroPct, nZero, nZeroFFQ, nObs: rows.length, metrics, nPersons, nRepeat, nDR, nFFQ,
    imputeValue, design: { names: design.names, dropped: design.dropped },
    fits: summariseFits(fits), chosen: summariseFit(family, F, sigma2w),
    consumption: consumption && {
      chosen: consumption.chosen, binomial: consumption.binomial, betaBinomial: consumption.betaBinomial, freq: consumption.freq,
    },
    checks, iid, results, usualSummary: summary(usualVals), meanShrink: mean(shrinks),
    steps, warnings, diag,
  };
}

function valueOf(o, nutrient, imp) {
  const v = o.values[nutrient];
  return v > 0 ? v : imp;
}

function diagnostics({ metrics, family, F, amountRows, yAmt, logY, design, groups, consumption, pIndex, perPerson, nutrient, rows, S }) {
  const d = {};
  // person-level random effects
  let re = [];
  if (family === 'gamma') re = [...F.modes.values()].map((m) => m.b);
  else re = [...F.blups.values()].map((m) => m.b);
  d.randomEffects = { sw: shapiroWilk(re), qq: qqPoints(re, 'normal') };
  // within-person residuals on log scale (fixed effects and person means removed)
  const byP = groupBy(amountRows.map((o, i) => ({ o, i })), (x) => x.o.pid);
  const within = [];
  const pm = [], psd = [];
  for (const arr of byP.values()) {
    if (arr.length < 2) continue;
    const t = arr.map(({ o, i }) => logY[i] - dotp(design.rowFor(o), F.beta));
    const m = mean(t);
    for (const v of t) within.push(v - m);
    pm.push(m); psd.push(sd(t));
  }
  d.within = { sw: shapiroWilk(within), qq: qqPoints(within, 'normal'), n: within.length };
  // homoscedasticity on the log scale: within-person SD should not depend on the person mean
  d.homoscedasticity = correlation(pm, psd);
  d.meanSdPairs = pm.map((m, i) => [m, psd[i]]);
  // instrument comparison (DR vs FFQ)
  if (S.design === 'dr_ffq') {
    const diffs = [], dr = [], ffq = [];
    for (const arr of perPerson.values()) {
      const a = arr.find((o) => o.instrument === 'DR'), b = arr.find((o) => o.instrument === 'FFQ');
      if (a && b && a.values[nutrient] > 0 && b.values[nutrient] > 0) {
        diffs.push(Math.log(b.values[nutrient]) - Math.log(a.values[nutrient]));
        dr.push(a.values[nutrient]); ffq.push(b.values[nutrient]);
      }
    }
    d.instrument = {
      n: diffs.length,
      meanLogDiff: mean(diffs), sdLogDiff: sd(diffs),
      ratio: Math.exp(mean(diffs)),
      correlation: correlation(dr.map(Math.log), ffq.map(Math.log)),
    };
  }
  // two-part: independence of probability and amount
  if (consumption) {
    const pr = [], am = [];
    for (const [pid, arr] of perPerson) {
      const pos = arr.filter((o) => o.values[nutrient] > 0);
      if (!pos.length) continue;
      pr.push(pIndex.get(pid).p);
      am.push(mean(pos.map((o) => Math.log(o.values[nutrient]))));
    }
    d.independence = correlation(pr, am);
  }
  d.qqRawNormal = qqPoints(yAmt, 'normal', { mean: mean(yAmt), sd: sd(yAmt) });
  d.qqLogNormal = qqPoints(logY, 'normal', { mean: mean(logY), sd: sd(logY) });
  const g = fitGamma(yAmt);
  d.qqGamma = qqPoints(yAmt, 'gamma', g);
  d.yAmt = yAmt;
  try {
    const sorted = yAmt.slice().sort((a, b) => a - b);
    const hi = sorted[Math.floor(0.995 * (sorted.length - 1))] * 1.05, lo = 0;
    const grid = Array.from({ length: 90 }, (_, i) => lo + ((hi - lo) * (i + 0.5)) / 90);
    d.modelDensity = {};
    for (const [f, m] of Object.entries(metrics || {})) d.modelDensity[f] = grid.map((x) => [x, mixturePdf(f, m.fitArgs, m.groups, x)]);
  } catch (e) { /* optional */ }
  d.observedByInstrument = {
    DR: rows.filter((o) => o.instrument === 'DR').map((o) => o.values[nutrient]),
    FFQ: rows.filter((o) => o.instrument === 'FFQ').map((o) => o.values[nutrient]),
  };
  return d;
}

function summariseFit(f, F, sigma2w) {
  if (!F) return null;
  return {
    family: f, method: F.method, beta: F.beta, seBeta: F.seBeta, sigma2b: F.sigma2b, sigma2w,
    shape: F.shape ?? null, logLik: F.logLikY, aic: F.aicY, converged: F.converged, nObs: F.nObs, nGroups: F.nGroups,
  };
}
function summariseFits(fits) {
  const out = {};
  for (const [k, F] of Object.entries(fits)) out[k] = summariseFit(k, F, k === 'gamma' ? trigamma(F.shape) : F.sigma2w);
  return out;
}

/** Design matrix: intercept, instrument, recall sequence, participant covariates. */
export function buildDesign(rows, people, S) {
  const cols = [{ name: 'Intercept', f: () => 1 }];
  const dropped = [];
  let filled = 0;
  if (S.design === 'dr_ffq' && S.instrumentEffect) cols.push({ name: INSTR_COL, f: (o) => (o.instrument === 'FFQ' ? 1 : 0) });
  if (S.design === 'multi_dr' && S.sequenceEffect) cols.push({ name: SEQ_COL, f: (o) => (o.day > 1 ? 1 : 0) });
  const pidSet = [...new Set(rows.map((o) => o.pid))];
  const missingP = new Set();
  for (const cov of S.covariates || []) {
    const vals = pidSet.map((p) => (people.get(p) || {})[cov]);
    const numeric = vals.filter((v) => v !== null && v !== undefined && v !== '').every((v) => Number.isFinite(Number(v)));
    if (numeric) {
      const nums = vals.map((v) => (v === null || v === undefined || v === '' ? null : Number(v)));
      const m = mean(nums.filter((v) => v !== null));
      cols.push({
        name: `${cov} (centred at ${fmt(m, 2)})`,
        f: (o) => {
          const v = (people.get(o.pid) || {})[cov];
          if (v === null || v === undefined || v === '' || !Number.isFinite(Number(v))) { missingP.add(o.pid); return 0; }
          return Number(v) - m;
        },
      });
    } else {
      const counts = new Map();
      for (const v of vals) if (v !== null && v !== undefined && v !== '') counts.set(String(v), (counts.get(String(v)) || 0) + 1);
      const levels = [...counts.entries()].sort((a, b) => b[1] - a[1]).map((e) => e[0]);
      for (const lev of levels.slice(1)) {
        cols.push({
          name: `${cov}: ${lev} (vs ${levels[0]})`,
          f: (o) => {
            const v = (people.get(o.pid) || {})[cov];
            if (v === null || v === undefined || v === '') { missingP.add(o.pid); return 0; }
            return String(v) === lev ? 1 : 0;
          },
        });
      }
    }
  }
  // drop constant / collinear columns
  let keep = cols.slice();
  const mk = (cs) => rows.map((o) => cs.map((c) => c.f(o)));
  for (let i = keep.length - 1; i >= 1; i--) {
    const col = rows.map((o) => keep[i].f(o));
    if (col.every((v) => v === col[0])) { dropped.push(keep[i].name); keep.splice(i, 1); }
  }
  for (;;) {
    const X = mk(keep);
    const p = keep.length;
    const XtX = Array.from({ length: p }, (_, a) => Array.from({ length: p }, (_, b) => X.reduce((s, r) => s + r[a] * r[b], 0)));
    if (cholesky(XtX) || p === 1) break;
    dropped.push(keep[p - 1].name);
    keep = keep.slice(0, p - 1);
  }
  missingP.clear();
  const X = mk(keep);
  filled = missingP.size;
  return {
    names: keep.map((c) => c.name),
    X,
    dropped,
    filled,
    rowFor: (o) => keep.map((c) => c.f(o)),
  };
}

function dotp(x, b) {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += x[i] * b[i];
  return s;
}
function groupBy(arr, key) {
  const m = new Map();
  for (const a of arr) {
    const k = key(a);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(a);
  }
  return m;
}
export function famName(f) {
  return f === 'gamma' ? 'Gamma' : f === 'lognormal' ? 'Log-normal' : f === 'normal' ? 'Normal' : f;
}
export function fmt(v, d = 2) {
  if (v === null || v === undefined || !Number.isFinite(v)) return '–';
  return v.toFixed(d);
}
export function fmtSig(v, s = 4) {
  if (v === null || v === undefined || !Number.isFinite(v)) return '–';
  if (v === 0) return '0';
  const a = Math.abs(v);
  if (a >= 1e5 || a < 1e-3) return v.toExponential(s - 1);
  return Number(v.toPrecision(s)).toString();
}
export function fmtP(p) {
  if (!Number.isFinite(p)) return '–';
  if (p < 0.001) return '< 0.001';
  return p.toFixed(3);
}
export { finite };
