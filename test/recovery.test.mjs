// The estimator must stay close to the truth on simulated data (see validation/recovery.mjs).
import assert from 'node:assert';
import { recover, SCENARIOS } from '../validation/recovery.mjs';

for (const [name, sc] of Object.entries(SCENARIOS)) {
  const { estimate: e, naive: n } = recover(sc, 6);
  assert(Math.abs(e.mean) < 3, `${name}: mean off by ${e.mean.toFixed(1)}%`);
  assert(Math.abs(e.p50) < 6, `${name}: median off by ${e.p50.toFixed(1)}%`);
  assert(Math.abs(e.p90) < 12, `${name}: 90th percentile off by ${e.p90.toFixed(1)}%`);
  assert(Math.abs(e.sd) < (sc.episodic ? 30 : 14), `${name}: spread off by ${e.sd.toFixed(1)}%`);
  if (!sc.episodic) assert(Math.abs(e.p10) < 7, `${name}: 10th percentile off by ${e.p10.toFixed(1)}%`);
  assert(Math.abs(e.sd) < Math.abs(n.sd), `${name}: no better than a plain average`);
  console.log('ok', name);
}
