// Recovery check: simulate intake data whose true usual intake is known, run the app's own
// estimator, and compare the estimated distribution with the truth.
// Run: node validation/recovery.mjs [replicates]
import { estimateNutrient } from '../src/core/usual.js';

export function rng(seed) {
  let s = seed >>> 0;
  const u = () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const n = () => Math.sqrt(-2 * Math.log(u() || 1e-12)) * Math.cos(2 * Math.PI * u());
  const g = (k) => { // Marsaglia and Tsang
    if (k < 1) return g(k + 1) * Math.pow(u() || 1e-12, 1 / k);
    const d = k - 1 / 3, c = 1 / Math.sqrt(9 * d);
    for (;;) { let x, v; do { x = n(); v = 1 + c * x; } while (v <= 0); v **= 3; if (Math.log(u() || 1e-12) < 0.5 * x * x + d - d * v + d * Math.log(v)) return d * v; }
  };
  return { u, n, g };
}

export const SCENARIOS = {
  'Repeated recalls, gamma (2 days)': { design: 'multi_dr', family: 'gamma', days: 2 },
  'Repeated recalls, log-normal (2 days)': { design: 'multi_dr', family: 'lognormal', days: 2 },
  'Recall + FFQ, gamma (FFQ 30% higher)': { design: 'dr_ffq', family: 'gamma', days: 2, ffq: 1.3 },
  'Recall + FFQ, log-normal (FFQ 30% higher)': { design: 'dr_ffq', family: 'lognormal', days: 2, ffq: 1.3 },
  'Episodic food, two-part (3 days)': { design: 'multi_dr', family: 'gamma', days: 3, episodic: [3, 2] },
};

const MU = Math.log(50), SB = 0.35, SW = 0.6, SHAPE = 3;

export function simulate(sc, seed, persons = 400) {
  const r = rng(seed), obs = [], truth = [], naive = [];
  for (let i = 0; i < persons; i++) {
    const pid = 'p' + i, b = r.n() * SB;
    const amount = sc.family === 'gamma' ? Math.exp(MU + b) : Math.exp(MU + b + SW * SW / 2);
    let p = 1;
    if (sc.episodic) { const a = r.g(sc.episodic[0]), c = r.g(sc.episodic[1]); p = a / (a + c); }
    truth.push(p * amount);
    const seen = [];
    for (let d = 1; d <= sc.days; d++) {
      const ffq = sc.ffq && d === 2;
      let y = sc.family === 'gamma' ? r.g(SHAPE) * amount / SHAPE : Math.exp(MU + b + r.n() * SW);
      if (sc.episodic && r.u() > p) y = 0;
      if (ffq) y *= sc.ffq; else seen.push(y);
      obs.push({ pid, instrument: ffq ? 'FFQ' : 'DR', day: ffq ? 1 : d, values: { x: y } });
    }
    naive.push(seen.reduce((a, v) => a + v, 0) / seen.length);
  }
  return { obs, truth, naive };
}

export function stats(a) {
  const s = [...a].sort((x, y) => x - y);
  const q = (p) => { const h = (s.length - 1) * p, l = Math.floor(h); return s[l] + (h - l) * ((s[l + 1] ?? s[l]) - s[l]); };
  const m = s.reduce((x, y) => x + y, 0) / s.length;
  return { mean: m, sd: Math.sqrt(s.reduce((x, y) => x + (y - m) ** 2, 0) / (s.length - 1)), p10: q(0.1), p50: q(0.5), p90: q(0.9) };
}

export function recover(sc, reps = 20, settings = {}) {
  const keys = ['mean', 'sd', 'p10', 'p50', 'p90'];
  const est = Object.fromEntries(keys.map((k) => [k, 0])), nai = { ...est };
  for (let i = 0; i < reps; i++) {
    const { obs, truth, naive } = simulate(sc, 100 + i);
    const res = estimateNutrient('x', obs, new Map(), { design: sc.design, ...settings });
    if (res.error) throw new Error(res.error);
    const t = stats(truth), e = stats([...res.results.values()].map((v) => v.usual)), n = stats(naive);
    for (const k of keys) { est[k] += (100 * (e[k] / t[k] - 1)) / reps; nai[k] += (100 * (n[k] / t[k] - 1)) / reps; }
  }
  return { estimate: est, naive: nai };
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const reps = Number(process.argv[2]) || 20;
  console.log(`Percent difference from the true usual intake, average of ${reps} data sets of 400 people.\n`);
  for (const [name, sc] of Object.entries(SCENARIOS)) {
    const r = recover(sc, reps);
    const row = (o) => ['mean', 'sd', 'p10', 'p50', 'p90'].map((k) => `${k} ${o[k] >= 0 ? '+' : ''}${o[k].toFixed(1)}`).join('  ');
    console.log(`${name}\n  app:            ${row(r.estimate)}\n  average of days: ${row(r.naive)}`);
  }
}
