// Probability of consumption: binomial vs beta-binomial for the number of consumption days
// k_i out of n_i recorded days (Joseph et al. 2025, mixture distribution method).
import { lbeta, lchoose, pchisqUpper } from './special.js';
import { nelderMead, bfgs, numHessian, invSPD } from './optim.js';

export function fitBinomial(k, n) {
  let K = 0, Nn = 0;
  for (let i = 0; i < k.length; i++) { K += k[i]; Nn += n[i]; }
  const p = K / Nn;
  let ll = 0;
  for (let i = 0; i < k.length; i++) {
    ll += lchoose(n[i], k[i]);
    if (k[i] > 0) ll += k[i] * Math.log(p);
    if (n[i] - k[i] > 0) ll += (n[i] - k[i]) * Math.log(1 - p);
  }
  return { family: 'binomial', p, logLik: ll, k: 1, aic: -2 * ll + 2 };
}

export function fitBetaBinomial(k, n) {
  const nll = (t) => {
    const a = Math.exp(t[0]), b = Math.exp(t[1]);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return 1e300;
    const lb = lbeta(a, b);
    let ll = 0;
    for (let i = 0; i < k.length; i++) ll += lchoose(n[i], k[i]) + lbeta(k[i] + a, n[i] - k[i] + b) - lb;
    return -ll;
  };
  // method-of-moments start
  const bin = fitBinomial(k, n);
  const pbar = Math.min(Math.max(bin.p, 0.01), 0.99);
  let start = [Math.log(pbar * 2), Math.log((1 - pbar) * 2)];
  let opt = nelderMead(nll, start, { maxIter: 5000, tol: 1e-13, step: 0.5 });
  const b2 = bfgs(nll, opt.x, { maxIter: 300 });
  if (b2.fx < opt.fx) opt = b2;
  // guard: a+b → ∞ means no over-dispersion (reduces to binomial)
  const t = opt.x.map((v) => Math.min(v, 30));
  const a = Math.exp(t[0]), b = Math.exp(t[1]);
  const ll = -nll(t);
  let se = null;
  try {
    const H = numHessian(nll, t);
    const V = invSPD(H);
    if (V) se = [Math.sqrt(V[0][0]), Math.sqrt(V[1][1])];
  } catch (e) { /* ignore */ }
  const rho = 1 / (a + b + 1); // intra-person correlation of consumption (over-dispersion)
  return {
    family: 'beta-binomial',
    alpha: a, beta: b, mean: a / (a + b), rho,
    phi: 1 + rho * (mean(n) - 1), // variance inflation relative to binomial (at average n)
    logLik: ll, k: 2, aic: -2 * ll + 4,
    seLogAlpha: se ? se[0] : null, seLogBeta: se ? se[1] : null,
    nearBinomial: a + b > 1e6,
  };
}

function mean(a) { let s = 0; for (const v of a) s += v; return s / a.length; }

/** Beta-binomial pmf. */
export function dbetabinom(x, n, a, b) {
  return Math.exp(lchoose(n, x) + lbeta(x + a, n - x + b) - lbeta(a, b));
}

/** Observed vs expected frequency table, grouped by number of days n. */
export function frequencyTable(k, n, fit) {
  const byN = new Map();
  for (let i = 0; i < k.length; i++) {
    if (!byN.has(n[i])) byN.set(n[i], []);
    byN.get(n[i]).push(k[i]);
  }
  const rows = [];
  let chi = 0, cells = 0;
  for (const [nn, ks] of [...byN.entries()].sort((u, v) => u[0] - v[0])) {
    for (let x = 0; x <= nn; x++) {
      const obs = ks.filter((v) => v === x).length;
      const pr = fit.family === 'binomial'
        ? Math.exp(lchoose(nn, x) + x * Math.log(Math.max(fit.p, 1e-300)) + (nn - x) * Math.log(Math.max(1 - fit.p, 1e-300)))
        : dbetabinom(x, nn, fit.alpha, fit.beta);
      const exp = pr * ks.length;
      rows.push({ days: nn, consumedDays: x, observed: obs, expected: exp });
      if (exp > 0) { chi += (obs - exp) ** 2 / exp; cells++; }
    }
  }
  const df = Math.max(1, cells - 1 - fit.k);
  return { rows, chiSquare: chi, df, p: pchisqUpper(chi, df) };
}

/** Empirical-Bayes (posterior mean) probability of consumption for each person. */
export function posteriorProbability(k, n, fit) {
  if (fit.family === 'binomial') return k.map(() => fit.p);
  return k.map((ki, i) => (fit.alpha + ki) / (fit.alpha + fit.beta + n[i]));
}
