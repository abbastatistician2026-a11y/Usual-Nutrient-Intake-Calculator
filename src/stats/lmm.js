// Linear mixed model with one random intercept per person:
//   y_ij = x_ij'β + b_i + e_ij,  b_i ~ N(0, σ²_b),  e_ij ~ N(0, σ²_w)
// Fitted by REML (default, as lme4::lmer) or ML via the profiled likelihood in λ = σ²_b / σ²_w.
// Within group i, V_i = σ²_w (I + λJ),  V_i⁻¹ = (I − c_i J)/σ²_w,  c_i = λ/(1 + n_i λ).
import { brent, cholSolve, logDetChol, invSPD } from './optim.js';

/**
 * @param {number[]} y responses
 * @param {number[][]} X design rows (each includes the intercept column)
 * @param {Array<string>} groups group id per row
 * @param {{reml?: boolean}} opts
 */
export function fitLMM(y, X, groups, { reml = true } = {}) {
  const N = y.length, p = X[0].length;
  // group rows
  const gmap = new Map();
  for (let r = 0; r < N; r++) {
    const g = groups[r];
    if (!gmap.has(g)) gmap.set(g, []);
    gmap.get(g).push(r);
  }
  const G = [...gmap.entries()].map(([id, rows]) => {
    const n = rows.length;
    const sx = new Array(p).fill(0);
    let sy = 0;
    for (const r of rows) { for (let k = 0; k < p; k++) sx[k] += X[r][k]; sy += y[r]; }
    return { id, rows, n, sx, sy };
  });
  // global cross products
  const XtX = Array.from({ length: p }, () => new Array(p).fill(0));
  const Xty = new Array(p).fill(0);
  let yty = 0;
  for (let r = 0; r < N; r++) {
    for (let a = 0; a < p; a++) {
      Xty[a] += X[r][a] * y[r];
      for (let b = a; b < p; b++) XtX[a][b] += X[r][a] * X[r][b];
    }
    yty += y[r] * y[r];
  }
  for (let a = 0; a < p; a++) for (let b = 0; b < a; b++) XtX[a][b] = XtX[b][a];

  function evalAt(lambda) {
    const A = XtX.map((row) => row.slice());
    const bvec = Xty.slice();
    let ytHy = yty, logdetH = 0;
    for (const g of G) {
      const c = lambda / (1 + g.n * lambda);
      logdetH += Math.log(1 + g.n * lambda);
      for (let a = 0; a < p; a++) {
        bvec[a] -= c * g.sx[a] * g.sy;
        for (let b = 0; b < p; b++) A[a][b] -= c * g.sx[a] * g.sx[b];
      }
      ytHy -= c * g.sy * g.sy;
    }
    const beta = cholSolve(A, bvec);
    if (!beta) return null;
    let rss = ytHy;
    for (let a = 0; a < p; a++) rss -= beta[a] * bvec[a];
    rss = Math.max(rss, 1e-300);
    const df = reml ? N - p : N;
    const s2 = rss / df;
    let dev = df * Math.log(2 * Math.PI * s2) + logdetH + df;
    if (reml) dev += logDetChol(A);
    return { beta, s2, dev, A, logdetH };
  }

  const obj = (u) => {
    const r = evalAt(Math.exp(u));
    return r ? r.dev : 1e300;
  };
  // Coarse grid then Brent, with boundary check at λ = 0
  let bestU = -12, bestV = obj(-12);
  for (let u = -12; u <= 8; u += 0.5) {
    const v = obj(u);
    if (v < bestV) { bestV = v; bestU = u; }
  }
  const br = brent(obj, bestU - 0.6, bestU + 0.6, 1e-10);
  let lambda = Math.exp(br.x);
  let fit = evalAt(lambda);
  const at0 = evalAt(0);
  let boundary = false;
  if (at0 && at0.dev <= fit.dev + 1e-9) { lambda = 0; fit = at0; boundary = true; }
  if (lambda < 1e-10) { boundary = true; }

  const sigma2w = fit.s2;
  const sigma2b = lambda * sigma2w;
  // fixed-effect covariance  (X'V⁻¹X)⁻¹ = σ²_w (X'H⁻¹X)⁻¹
  const Ainv = invSPD(fit.A);
  const vcovBeta = Ainv ? Ainv.map((row) => row.map((v) => v * sigma2w)) : null;

  // conditional modes (BLUPs) and residuals
  const blups = new Map();
  const resid = new Array(N);
  for (const g of G) {
    let sr = 0;
    for (const r of g.rows) {
      let fx = 0;
      for (let k = 0; k < p; k++) fx += X[r][k] * fit.beta[k];
      sr += y[r] - fx;
    }
    const shrink = sigma2b > 0 ? sigma2b / (sigma2b + sigma2w / g.n) : 0;
    const b = shrink * (sr / g.n);
    blups.set(g.id, { b, n: g.n, meanResid: sr / g.n });
    for (const r of g.rows) {
      let fx = 0;
      for (let k = 0; k < p; k++) fx += X[r][k] * fit.beta[k];
      resid[r] = y[r] - fx - b;
    }
  }
  // ML log-likelihood (always reported for AIC comparisons)
  let logLik;
  if (reml) {
    const mlFit = fitLMM(y, X, groups, { reml: false });
    logLik = mlFit.logLik;
  } else logLik = -fit.dev / 2;

  return {
    family: 'normal-lmm',
    method: reml ? 'REML' : 'ML',
    beta: fit.beta,
    seBeta: vcovBeta ? vcovBeta.map((row, i) => Math.sqrt(row[i])) : null,
    vcovBeta,
    sigma2b,
    sigma2w,
    lambda,
    boundary,
    criterion: fit.dev,
    logLik, // ML log-likelihood on the y scale given
    k: p + 2,
    aic: -2 * logLik + 2 * (p + 2),
    nObs: N,
    nGroups: G.length,
    blups,
    resid,
    converged: true,
  };
}
