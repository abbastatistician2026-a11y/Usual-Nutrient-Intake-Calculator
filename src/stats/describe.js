// Descriptive statistics, normality tests and simple (non-hierarchical) distribution fits.
import { qnorm, pnorm, lgamma, digamma, trigamma, qgamma, gammaP } from './special.js';

export function finite(arr) {
  return arr.filter((v) => typeof v === 'number' && Number.isFinite(v));
}
export function sum(a) { let s = 0; for (const v of a) s += v; return s; }
export function mean(a) { return a.length ? sum(a) / a.length : NaN; }
export function variance(a) {
  const n = a.length;
  if (n < 2) return NaN;
  const m = mean(a);
  let s = 0;
  for (const v of a) s += (v - m) * (v - m);
  return s / (n - 1);
}
export function sd(a) { return Math.sqrt(variance(a)); }

/** Quantile, R type 7 (the R default). */
export function quantile(a, p) {
  const x = finite(a).slice().sort((u, v) => u - v);
  const n = x.length;
  if (!n) return NaN;
  const h = (n - 1) * p;
  const lo = Math.floor(h), hi = Math.ceil(h);
  return x[lo] + (h - lo) * (x[hi] - x[lo]);
}
export function median(a) { return quantile(a, 0.5); }

/** Skewness, e1071 type 3 (b1 = m3 / s^3 with s the n−1 SD) — the e1071 default. */
export function skewness(a) {
  const x = finite(a), n = x.length;
  if (n < 3) return NaN;
  const m = mean(x);
  let m2 = 0, m3 = 0;
  for (const v of x) { const d = v - m; m2 += d * d; m3 += d * d * d; }
  m2 /= n; m3 /= n;
  const b1 = m3 / Math.pow(m2, 1.5);
  return b1 * Math.pow((n - 1) / n, 1.5);
}
/** Excess kurtosis, e1071 type 3. */
export function kurtosis(a) {
  const x = finite(a), n = x.length;
  if (n < 4) return NaN;
  const m = mean(x);
  let m2 = 0, m4 = 0;
  for (const v of x) { const d = v - m; m2 += d * d; m4 += d * d * d * d; }
  m2 /= n; m4 /= n;
  const b2 = m4 / (m2 * m2);
  return b2 * Math.pow(1 - 1 / n, 2) - 3;
}

// Math.min(...x) fails on very long lists, so these walk the list instead
export const minOf = (x) => x.reduce((a, b) => Math.min(a, b), Infinity);
export const maxOf = (x) => x.reduce((a, b) => Math.max(a, b), -Infinity);

export function summary(a) {
  const x = finite(a);
  return {
    n: x.length,
    mean: mean(x), sd: sd(x),
    min: x.length ? minOf(x) : NaN,
    p5: quantile(x, 0.05), p10: quantile(x, 0.1), p25: quantile(x, 0.25),
    median: quantile(x, 0.5), p75: quantile(x, 0.75), p90: quantile(x, 0.9), p95: quantile(x, 0.95),
    max: x.length ? maxOf(x) : NaN,
    skewness: skewness(x), kurtosis: kurtosis(x),
  };
}

function poly(cc, x) {
  let ret = cc[0];
  if (cc.length > 1) {
    let p = x * cc[cc.length - 1];
    for (let j = cc.length - 2; j > 0; j--) p = (p + cc[j]) * x;
    ret += p;
  }
  return ret;
}

/**
 * Shapiro–Wilk W test (Royston 1995, AS R94) — same algorithm as R's shapiro.test.
 * For n > 5000 a deterministic, evenly spaced subsample of 5000 order statistics is used.
 */
export function shapiroWilk(values) {
  let x = finite(values).slice().sort((a, b) => a - b);
  let note = '';
  if (x.length > 5000) {
    const step = (x.length - 1) / 4999;
    x = Array.from({ length: 5000 }, (_, i) => x[Math.round(i * step)]);
    note = 'Computed on 5000 evenly spaced order statistics (n > 5000).';
  }
  const n = x.length;
  if (n < 3) return { W: NaN, p: NaN, n, note: 'Needs at least 3 values.' };
  const m0 = mean(x);
  x = x.map((v) => v - m0);
  const nn2 = Math.floor(n / 2);
  const a = new Array(nn2 + 1).fill(0);
  const small = 1e-19;
  const g = [-2.273, 0.459];
  const c1 = [0, 0.221157, -0.147981, -2.07119, 4.434685, -2.706056];
  const c2 = [0, 0.042981, -0.293762, -1.752461, 5.682633, -3.582633];
  const c3 = [0.544, -0.39978, 0.025054, -6.714e-4];
  const c4 = [1.3822, -0.77857, 0.062767, -0.0020322];
  const c5 = [-1.5861, -0.31082, -0.083751, 0.0038915];
  const c6 = [-0.4803, -0.082676, 0.0030302];
  const an = n;
  if (n === 3) a[1] = Math.SQRT1_2;
  else {
    const an25 = an + 0.25;
    let summ2 = 0;
    for (let i = 1; i <= nn2; i++) {
      a[i] = qnorm((i - 0.375) / an25);
      summ2 += a[i] * a[i];
    }
    summ2 *= 2;
    const ssumm2 = Math.sqrt(summ2);
    const rsn = 1 / Math.sqrt(an);
    const a1 = poly(c1, rsn) - a[1] / ssumm2;
    let i1, fac;
    if (n > 5) {
      i1 = 3;
      const a2 = -a[2] / ssumm2 + poly(c2, rsn);
      fac = Math.sqrt((summ2 - 2 * a[1] * a[1] - 2 * a[2] * a[2]) / (1 - 2 * a1 * a1 - 2 * a2 * a2));
      a[2] = a2;
    } else {
      i1 = 2;
      fac = Math.sqrt((summ2 - 2 * a[1] * a[1]) / (1 - 2 * a1 * a1));
    }
    a[1] = a1;
    for (let i = i1; i <= nn2; i++) a[i] /= -fac;
  }
  const range = x[n - 1] - x[0];
  if (range < small) return { W: NaN, p: NaN, n, note: 'All values identical.' };
  let xx = x[0] / range, sx = xx, sa = -a[1];
  for (let i = 1, j = n - 1; i < n; j--) {
    const xi = x[i] / range;
    sx += xi;
    i++;
    if (i !== j) sa += Math.sign(i - j) * a[Math.min(i, j)];
    xx = xi;
  }
  sa /= n; sx /= n;
  let ssa = 0, ssx = 0, sax = 0;
  for (let i = 0, j = n - 1; i < n; i++, j--) {
    const asa = i !== j ? Math.sign(i - j) * a[1 + Math.min(i, j)] - sa : -sa;
    const xsx = x[i] / range - sx;
    ssa += asa * asa; ssx += xsx * xsx; sax += asa * xsx;
  }
  const ssassx = Math.sqrt(ssa * ssx);
  const w1 = ((ssassx - sax) * (ssassx + sax)) / (ssa * ssx);
  const W = 1 - w1;
  let p;
  if (n === 3) {
    p = Math.max(0, 1.90985931710274 * (Math.asin(Math.sqrt(W)) - 1.0471975511966));
    return { W, p, n, note };
  }
  let y = Math.log(w1);
  const lx = Math.log(an);
  let m, s;
  if (n <= 11) {
    const gamma = poly(g, an);
    if (y >= gamma) return { W, p: 1e-99, n, note };
    y = -Math.log(gamma - y);
    m = poly(c3, an);
    s = Math.exp(poly(c4, an));
  } else {
    m = poly(c5, lx);
    s = Math.exp(poly(c6, lx));
  }
  p = pnorm((y - m) / s, false);
  return { W, p, n, note };
}

// ---------- simple iid distribution fits (used for Q–Q plots and quick AIC) ----------

export function fitNormal(x) {
  const n = x.length, m = mean(x);
  const s2 = sum(x.map((v) => (v - m) ** 2)) / n;
  const ll = -0.5 * n * (Math.log(2 * Math.PI * s2) + 1);
  return { family: 'normal', mean: m, sd: Math.sqrt(s2), logLik: ll, k: 2, aic: -2 * ll + 4 };
}

export function fitLognormal(x) {
  const lx = x.map(Math.log);
  const f = fitNormal(lx);
  const ll = f.logLik - sum(lx);
  return { family: 'lognormal', meanlog: f.mean, sdlog: f.sd, logLik: ll, k: 2, aic: -2 * ll + 4 };
}

/** Gamma MLE (shape via Newton on log-likelihood profile). */
export function fitGamma(x) {
  const n = x.length, m = mean(x);
  const s = Math.log(m) - mean(x.map(Math.log));
  let k = (3 - s + Math.sqrt((s - 3) ** 2 + 24 * s)) / (12 * s);
  if (!(k > 0) || !Number.isFinite(k)) k = 1;
  for (let i = 0; i < 100; i++) {
    const f = Math.log(k) - digamma(k) - s;
    const fp = 1 / k - trigamma(k);
    const nk = k - f / fp;
    if (!(nk > 0)) { k /= 2; continue; }
    if (Math.abs(nk - k) < 1e-12 * k) { k = nk; break; }
    k = nk;
  }
  const rate = k / m;
  let ll = 0;
  for (const v of x) ll += k * Math.log(rate) + (k - 1) * Math.log(v) - rate * v - lgamma(k);
  return { family: 'gamma', shape: k, rate, logLik: ll, k: 2, aic: -2 * ll + 4 };
}

/** Theoretical quantiles for a Q–Q plot. Returns pairs [theoretical, observed] sorted. */
export function qqPoints(values, dist = 'normal', params = null) {
  const x = finite(values).slice().sort((a, b) => a - b);
  const n = x.length;
  const pts = [];
  for (let i = 0; i < n; i++) {
    const p = n <= 10 ? (i + 1 - 0.375) / (n + 0.25) : (i + 1 - 0.5) / n; // R ppoints
    let q;
    if (dist === 'normal') q = params ? params.mean + params.sd * qnorm(p) : qnorm(p);
    else if (dist === 'gamma') q = qgamma(p, params.shape, params.rate);
    else if (dist === 'lognormal') q = Math.exp(params.meanlog + params.sdlog * qnorm(p));
    pts.push([q, x[i]]);
  }
  return pts;
}

/** Kolmogorov–Smirnov statistic against a fitted CDF (descriptive; p-value not adjusted for estimation). */
export function ksStatistic(values, cdf) {
  const x = finite(values).slice().sort((a, b) => a - b);
  const n = x.length;
  let D = 0;
  for (let i = 0; i < n; i++) {
    const F = cdf(x[i]);
    D = Math.max(D, Math.abs(F - i / n), Math.abs((i + 1) / n - F));
  }
  return D;
}

export function gammaCdf(shape, rate) {
  return (v) => gammaP(shape, v * rate);
}

/** Pearson correlation. */
export function correlation(a, b) {
  const pairs = [];
  for (let i = 0; i < a.length; i++) if (Number.isFinite(a[i]) && Number.isFinite(b[i])) pairs.push([a[i], b[i]]);
  const n = pairs.length;
  if (n < 3) return { r: NaN, n, p: NaN };
  const ma = mean(pairs.map((p) => p[0])), mb = mean(pairs.map((p) => p[1]));
  let sab = 0, saa = 0, sbb = 0;
  for (const [u, v] of pairs) { sab += (u - ma) * (v - mb); saa += (u - ma) ** 2; sbb += (v - mb) ** 2; }
  const r = sab / Math.sqrt(saa * sbb);
  // t test with n-2 df, normal approximation for p when df large; use t via incomplete beta-free approx
  const t = r * Math.sqrt((n - 2) / Math.max(1e-300, 1 - r * r));
  const p = 2 * tUpper(Math.abs(t), n - 2);
  return { r, n, p };
}

/** Upper tail of Student t (via regularized incomplete beta using continued fraction). */
export function tUpper(t, df) {
  const x = df / (df + t * t);
  return 0.5 * incBeta(df / 2, 0.5, x);
}

/** Regularized incomplete beta I_x(a,b). */
export function incBeta(a, b, x) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  if (x < (a + 1) / (a + b + 2)) return (bt * betacf(a, b, x)) / a;
  return 1 - (bt * betacf(b, a, 1 - x)) / b;
}
function betacf(a, b, x) {
  const FPMIN = 1e-300;
  let qab = a + b, qap = a + 1, qam = a - 1, c = 1, d = 1 - (qab * x) / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 10000; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d; h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-15) break;
  }
  return h;
}

/** Kernel density estimate (Gaussian, Silverman bandwidth like R's bw.nrd0). */
export function kde(values, nPoints = 128, from = null, to = null) {
  const x = finite(values);
  const n = x.length;
  if (n < 2) return [];
  const s = sd(x);
  const iqr = quantile(x, 0.75) - quantile(x, 0.25);
  let lo = Math.min(s, iqr / 1.34);
  if (!(lo > 0)) lo = s || Math.abs(x[0]) || 1;
  const bw = 0.9 * lo * Math.pow(n, -0.2);
  const a = from ?? minOf(x) - 3 * bw, b = to ?? maxOf(x) + 3 * bw;
  const out = [];
  for (let i = 0; i < nPoints; i++) {
    const t = a + ((b - a) * i) / (nPoints - 1);
    let d = 0;
    for (const v of x) { const z = (t - v) / bw; d += Math.exp(-0.5 * z * z); }
    out.push([t, d / (n * bw * Math.sqrt(2 * Math.PI))]);
  }
  return out;
}
