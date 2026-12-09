// Gamma generalised linear mixed model with log link and a random intercept per person:
//   y_ij | b_i ~ Gamma(shape ν, mean μ_ij),   log μ_ij = x_ij'β + b_i,   b_i ~ N(0, σ²_b)
// Parameters are estimated by maximum likelihood; the marginal likelihood of each person
// is integrated with adaptive Gauss–Hermite quadrature (nAGQ nodes; nAGQ = 1 is the Laplace
// approximation). The within-person variance on the log scale is Var(log y | b) = ψ'(ν).
import { lgamma, gaussHermite, trigamma } from './special.js';
import { bfgs, nelderMead, numHessian, invSPD } from './optim.js';

export function fitGammaGLMM(y, X, groups, { nAGQ = 15, start = null } = {}) {
  const N = y.length, p = X[0].length;
  if (y.some((v) => !(v > 0))) throw new Error('Gamma model requires strictly positive values.');
  const gmap = new Map();
  for (let r = 0; r < N; r++) {
    if (!gmap.has(groups[r])) gmap.set(groups[r], []);
    gmap.get(groups[r]).push(r);
  }
  const G = [...gmap.entries()].map(([id, rows]) => ({ id, rows }));
  const logy = y.map(Math.log);
  let sumLogY = 0;
  for (const v of logy) sumLogY += v;
  const gh = gaussHermite(nAGQ);

  // Precompute per-row linear predictor given beta
  function etaFixed(beta) {
    const e = new Array(N);
    for (let r = 0; r < N; r++) {
      let s = 0;
      for (let k = 0; k < p; k++) s += X[r][k] * beta[k];
      e[r] = s;
    }
    return e;
  }

  /** returns { ll, modes } at the parameter vector θ = [β..., log σ_b, log ν] */
  function marginal(theta, wantModes = false) {
    const beta = theta.slice(0, p);
    const sb = Math.exp(theta[p]);
    const nu = Math.exp(theta[p + 1]);
    if (!Number.isFinite(sb) || !Number.isFinite(nu) || nu > 1e7) return { ll: -Infinity };
    const eta = etaFixed(beta);
    const const1 = nu * Math.log(nu) - lgamma(nu);
    const sb2 = sb * sb;
    let ll = 0;
    const modes = wantModes ? new Map() : null;
    for (const g of G) {
      const rows = g.rows;
      // h(b) = Σ_j [ −ν(η_j + b) − ν y_j e^{−(η_j + b)} ] − b²/(2σ²)   (+ constants)
      // Let S = Σ y_j e^{−η_j}; then h(b) = −ν n b − ν S e^{−b} − b²/(2σ²) − ν Σ η_j
      let S = 0, sumEta = 0;
      for (const r of rows) { S += y[r] * Math.exp(-eta[r]); sumEta += eta[r]; }
      const n = rows.length;
      const h = (b) => -nu * n * b - nu * S * Math.exp(-b) - (b * b) / (2 * sb2);
      // Newton for the mode: h'(b) = −νn + νS e^{−b} − b/σ²; h''(b) = −νS e^{−b} − 1/σ²
      let b = Math.log(S / n) * (sb2 * nu * n) / (1 + sb2 * nu * n);
      if (!Number.isFinite(b)) b = 0;
      for (let it = 0; it < 100; it++) {
        const e = Math.exp(-b);
        const d1 = -nu * n + nu * S * e - b / sb2;
        const d2 = -nu * S * e - 1 / sb2;
        let step = d1 / d2;
        if (Math.abs(step) > 2) step = Math.sign(step) * 2;
        b -= step;
        if (Math.abs(step) < 1e-12) break;
      }
      const d2 = -nu * S * Math.exp(-b) - 1 / sb2;
      const sHat = 1 / Math.sqrt(-d2);
      // AGQ
      const terms = new Array(gh.x.length);
      for (let k = 0; k < gh.x.length; k++) {
        const bk = b + Math.SQRT2 * sHat * gh.x[k];
        terms[k] = Math.log(gh.w[k]) + gh.x[k] * gh.x[k] + h(bk);
      }
      let m = -Infinity;
      for (const t of terms) if (t > m) m = t;
      let s = 0;
      for (const t of terms) s += Math.exp(t - m);
      const logInt = m + Math.log(s) + Math.log(Math.SQRT2 * sHat);
      // constants: n(ν log ν − lgamma ν) + (ν − 1)Σ log y − ν Σ η − ½ log(2πσ²)
      let sumLogYg = 0;
      for (const r of rows) sumLogYg += logy[r];
      ll += n * const1 + (nu - 1) * sumLogYg - nu * sumEta + logInt - 0.5 * Math.log(2 * Math.PI * sb2);
      if (modes) modes.set(g.id, { b, n, se: sHat, S });
    }
    return { ll, modes };
  }

  // Starting values: from a log-scale LMM if supplied, else crude moments
  let theta0;
  if (start) theta0 = start.slice();
  else {
    const my = logy.reduce((a, v) => a + v, 0) / N;
    theta0 = new Array(p).fill(0);
    theta0[0] = my + 0.25;
    theta0.push(Math.log(0.3), Math.log(2));
  }
  const negLL = (t) => {
    if (t[p] < -12 || t[p] > 5 || t[p + 1] < -8 || t[p + 1] > 14) return 1e300;
    const r = marginal(t);
    return Number.isFinite(r.ll) ? -r.ll : 1e300;
  };
  let opt = bfgs(negLL, theta0, { maxIter: 400, gtol: 1e-7 });
  // polish / fallback with Nelder–Mead if BFGS did not converge
  if (!opt.converged) {
    const nm = nelderMead(negLL, opt.x, { maxIter: 6000, tol: 1e-12, step: 0.2 });
    if (nm.fx <= opt.fx) opt = { ...opt, x: nm.x, fx: nm.fx };
    const again = bfgs(negLL, opt.x, { maxIter: 400, gtol: 1e-7 });
    if (again.fx <= opt.fx + 1e-9) opt = again;
  }
  const theta = opt.x;
  const fin = marginal(theta, true);
  const beta = theta.slice(0, p);
  const sigmab = Math.exp(theta[p]);
  const nu = Math.exp(theta[p + 1]);
  // Standard errors from the observed information
  let se = null, vcov = null;
  try {
    const H = numHessian(negLL, theta);
    vcov = invSPD(H);
    if (vcov) se = vcov.map((row, i) => Math.sqrt(Math.max(0, row[i])));
  } catch (e) { /* leave null */ }

  const sigma2b = sigmab * sigmab;
  const logLik = fin.ll;
  const k = p + 2;
  // Pearson residuals (conditional on modes)
  const eta = etaFixed(beta);
  const resid = new Array(N);
  for (const g of G) {
    const md = fin.modes.get(g.id);
    for (const r of g.rows) {
      const mu = Math.exp(eta[r] + md.b);
      resid[r] = (y[r] - mu) / (mu / Math.sqrt(nu)); // standardised: Var = μ²/ν
    }
  }
  return {
    family: 'gamma-glmm',
    method: nAGQ === 1 ? 'ML (Laplace)' : `ML (adaptive Gauss–Hermite, ${nAGQ} nodes)`,
    beta,
    seBeta: se ? se.slice(0, p) : null,
    sigma2b,
    shape: nu,
    dispersion: 1 / nu,
    sigma2w: trigamma(nu), // variance of log(y) within person
    seLogSigmaB: se ? se[p] : null,
    seLogShape: se ? se[p + 1] : null,
    logLik,
    k,
    aic: -2 * logLik + 2 * k,
    nObs: N,
    nGroups: G.length,
    modes: fin.modes,
    resid,
    converged: opt.converged,
    boundary: sigma2b < 1e-8,
    iterations: opt.iterations,
    sumLogY,
  };
}
