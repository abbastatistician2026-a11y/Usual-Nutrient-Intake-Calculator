// Goodness-of-fit metrics for the one-way random-effects intake models.
//
// For a fitted model, the marginal distribution of a single observation y_j (person effect
// integrated out) is
//   normal LMM     : y_j ~ N(η_j, σ²_b + σ²_w)
//   log-normal LMM : log y_j ~ N(η_j, σ²_b + σ²_w)
//   gamma GLMM     : y_j | b ~ Gamma(shape ν, mean exp(η_j + b)), b ~ N(0, σ²_b)
// The probability integral transform u_j = F_j(y_j) is Uniform(0,1) when the model is right
// (Dunn & Smyth 1996, randomised quantile residuals). Departures of u from uniformity are
// summarised with the Kolmogorov–Smirnov D, Anderson–Darling A² and Cramér–von Mises W²
// statistics; normal scores qnorm(u) give a Q–Q plot that is comparable across models.
import { gammaP, pnorm, qnorm, gaussHermite, lgamma } from './special.js';

const GH = gaussHermite(24);

/** Unique linear predictors with counts (speeds up mixture CDF/density evaluation). */
export function etaGroups(eta) {
  const m = new Map();
  for (const e of eta) {
    const k = Math.round(e * 1e9) / 1e9;
    m.set(k, (m.get(k) || 0) + 1);
  }
  return [...m.entries()].map(([e, n]) => ({ eta: e, w: n / eta.length }));
}

/** CDF of one observation with linear predictor eta. */
export function cdfOne(family, fit, y, eta) {
  const s = Math.sqrt(fit.sigma2b + fit.sigma2w);
  if (family === 'normal') return pnorm((y - eta) / s);
  if (y <= 0) return 0;
  if (family === 'lognormal') return pnorm((Math.log(y) - eta) / s);
  // gamma: integrate the conditional CDF over the person effect
  const nu = fit.shape, sb = Math.sqrt(Math.max(fit.sigma2b, 0));
  let p = 0;
  for (let i = 0; i < GH.x.length; i++) {
    const b = Math.SQRT2 * sb * GH.x[i];
    p += (GH.w[i] / Math.sqrt(Math.PI)) * gammaP(nu, (y * nu) / Math.exp(eta + b));
  }
  return Math.min(1, Math.max(0, p));
}

/** Density of one observation. */
export function pdfOne(family, fit, y, eta) {
  const s2 = fit.sigma2b + fit.sigma2w, s = Math.sqrt(s2);
  if (family === 'normal') return Math.exp(-((y - eta) ** 2) / (2 * s2)) / (s * Math.sqrt(2 * Math.PI));
  if (y <= 0) return 0;
  if (family === 'lognormal') return Math.exp(-((Math.log(y) - eta) ** 2) / (2 * s2)) / (y * s * Math.sqrt(2 * Math.PI));
  const nu = fit.shape, sb = Math.sqrt(Math.max(fit.sigma2b, 0));
  let d = 0;
  for (let i = 0; i < GH.x.length; i++) {
    const mu = Math.exp(eta + Math.SQRT2 * sb * GH.x[i]);
    const rate = nu / mu;
    d += (GH.w[i] / Math.sqrt(Math.PI)) * Math.exp(nu * Math.log(rate) + (nu - 1) * Math.log(y) - rate * y - lgamma(nu));
  }
  return d;
}

/** Model-implied mean of one observation. */
export function meanOne(family, fit, eta) {
  if (family === 'normal') return eta;
  if (family === 'lognormal') return Math.exp(eta + (fit.sigma2b + fit.sigma2w) / 2);
  return Math.exp(eta + fit.sigma2b / 2);
}

export function mixtureCdf(family, fit, groups, y) {
  let p = 0;
  for (const g of groups) p += g.w * cdfOne(family, fit, y, g.eta);
  return p;
}
export function mixturePdf(family, fit, groups, y) {
  let d = 0;
  for (const g of groups) d += g.w * pdfOne(family, fit, y, g.eta);
  return d;
}

/** Quantile of the marginal (mixture over observed linear predictors) by bisection. */
export function mixtureQuantile(family, fit, groups, p, lo, hi) {
  if (family !== 'normal') { lo = Math.max(lo, 1e-12); }
  for (let k = 0; k < 60 && mixtureCdf(family, fit, groups, hi) < p; k++) hi = hi > 0 ? hi * 2 : hi + Math.abs(hi) + 1;
  for (let k = 0; k < 60 && mixtureCdf(family, fit, groups, lo) > p; k++) lo = family === 'normal' ? lo - (Math.abs(lo) + 1) : lo / 2;
  for (let it = 0; it < 60; it++) {
    const mid = family === 'normal' || lo <= 0 ? (lo + hi) / 2 : Math.sqrt(lo * hi);
    if (mixtureCdf(family, fit, groups, mid) < p) lo = mid; else hi = mid;
    if (Math.abs(hi - lo) <= 1e-9 * Math.max(1, Math.abs(hi))) break;
  }
  return (lo + hi) / 2;
}

/** Kolmogorov–Smirnov test of uniformity. */
export function ksUniform(u) {
  const s = u.slice().sort((a, b) => a - b), n = s.length;
  let d = 0;
  for (let i = 0; i < n; i++) d = Math.max(d, (i + 1) / n - s[i], s[i] - i / n);
  const en = Math.sqrt(n);
  const lam = (en + 0.12 + 0.11 / en) * d;
  let p = 0;
  for (let k = 1; k <= 100; k++) {
    const term = 2 * (k % 2 ? 1 : -1) * Math.exp(-2 * k * k * lam * lam);
    p += term;
    if (Math.abs(term) < 1e-10) break;
  }
  return { D: d, p: Math.min(1, Math.max(0, lam < 0.2 ? 1 : p)) };
}

/** Anderson–Darling A² against Uniform(0,1). */
export function adUniform(u) {
  const s = u.map((v) => Math.min(1 - 1e-12, Math.max(1e-12, v))).sort((a, b) => a - b), n = s.length;
  let a = 0;
  for (let i = 0; i < n; i++) a += (2 * i + 1) * (Math.log(s[i]) + Math.log(1 - s[n - 1 - i]));
  return -n - a / n;
}

/** Cramér–von Mises W² against Uniform(0,1). */
export function cvmUniform(u) {
  const s = u.slice().sort((a, b) => a - b), n = s.length;
  let w = 1 / (12 * n);
  for (let i = 0; i < n; i++) w += (s[i] - (2 * i + 1) / (2 * n)) ** 2;
  return w;
}

/** Normal-score Q–Q points of PIT values: [theoretical, observed]. */
export function pitQQ(u) {
  const s = u.map((v) => qnorm(Math.min(1 - 1e-9, Math.max(1e-9, v)))).sort((a, b) => a - b), n = s.length;
  return s.map((v, i) => [qnorm((i + 0.5) / n), v]);
}

/**
 * All metrics for one fitted model.
 * fit: {sigma2b, sigma2w, shape?, beta, logLik(ML, y scale), k}
 * y, eta: observations and linear predictors (fixed part only)
 */
export function modelMetrics(family, fit, y, eta, probs = [0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 0.95]) {
  const n = y.length;
  const u = y.map((v, j) => cdfOne(family, fit, v, eta[j]));
  const ks = ksUniform(u);
  const groups = etaGroups(eta);
  const sorted = y.slice().sort((a, b) => a - b);
  const obsQ = probs.map((p) => quantileSorted(sorted, p));
  const lo = sorted[0], hi = sorted[n - 1];
  const modQ = probs.map((p) => mixtureQuantile(family, fit, groups, p, family === 'normal' ? lo - (hi - lo) : lo / 4, hi * 2));
  const relErr = obsQ.map((o, i) => (o !== 0 ? (modQ[i] - o) / Math.abs(o) : null));
  const absRel = relErr.filter((e) => e !== null).map(Math.abs);
  const obsMean = y.reduce((a, b) => a + b, 0) / n;
  const modMean = eta.reduce((a, e) => a + meanOne(family, fit, e), 0) / n;
  const negProb = family === 'normal' ? mixtureCdf(family, fit, groups, 0) : 0;
  return {
    family,
    logLik: fit.logLik, k: fit.k, n,
    aic: -2 * fit.logLik + 2 * fit.k,
    bic: -2 * fit.logLik + Math.log(n) * fit.k,
    ksD: ks.D, ksP: ks.p,
    ad: adUniform(u), cvm: cvmUniform(u),
    percentiles: probs.map((p, i) => ({ p, observed: obsQ[i], model: modQ[i], relErr: relErr[i] })),
    mape: absRel.length ? (100 * absRel.reduce((a, b) => a + b, 0)) / absRel.length : null,
    rmsle: Math.sqrt(obsQ.reduce((a, o, i) => a + (o > 0 && modQ[i] > 0 ? Math.log(modQ[i] / o) ** 2 : 0), 0) / probs.length),
    meanBiasPct: (100 * (modMean - obsMean)) / obsMean,
    negProb,
    qq: pitQQ(u),
    groups,
  };
}

/** Akaike weights and ΔAIC for a list of metric objects (mutates). */
export function akaikeWeights(list, candidates = list) {
  const ok = candidates.filter((m) => m && Number.isFinite(m.aic));
  const best = Math.min(...ok.map((m) => m.aic));
  const tot = ok.reduce((a, m) => a + Math.exp(-(m.aic - best) / 2), 0);
  for (const m of list) {
    m.deltaAic = Number.isFinite(m.aic) ? m.aic - best : null;
    m.weight = Number.isFinite(m.aic) && ok.includes(m) ? Math.exp(-(m.aic - best) / 2) / tot : null;
  }
  const bestBic = Math.min(...ok.map((m) => m.bic));
  for (const m of list) m.deltaBic = Number.isFinite(m.bic) ? m.bic - bestBic : null;
  return list;
}

function quantileSorted(s, p) {
  const h = (s.length - 1) * p, lo = Math.floor(h), hi = Math.ceil(h);
  return s[lo] + (h - lo) * (s[hi] - s[lo]);
}
