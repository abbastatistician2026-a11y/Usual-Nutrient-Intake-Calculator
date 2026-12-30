// The dashboard's numbers, checked against hand-worked values.
import assert from 'assert';
import { addEnergyGap, GAP_KEY } from '../src/core/analysis.js';
import { observedRows, groupVariables, defaultCuts, parseCuts, splitGroups, describeValues, foodSummary, toCsv } from '../src/core/dashboard.js';

const people = new Map([['a', { sex: 'Female', ageMonths: 24, WHZ: -2 }], ['b', { sex: 'Male', ageMonths: 36 }], ['c', { ageMonths: 48 }]]);
const obs = [
  { pid: 'a', instrument: 'DR', values: { E: 100 } }, { pid: 'a', instrument: 'DR', values: { E: 300 } },
  { pid: 'b', instrument: 'DR', values: { E: 400 } }, { pid: 'c', instrument: 'DR', values: { E: 600 } },
  { pid: 'a', instrument: 'FFQ', values: { E: 999 } },
];
const rows = observedRows(obs, people, 'DR', ['E']);
assert.deepStrictEqual(rows.map((r) => r.E), [200, 400, 600], 'recall days are averaged per person, FFQ is separate');

const s = describeValues(rows, 'E', 300);
assert.strictEqual(s.n, 3);
assert.strictEqual(s.mean, 400);
assert.strictEqual(s.sd, 200);
assert.strictEqual(s.median, 400);
assert.deepStrictEqual([s.q1, s.q3], [300, 500]);
assert.ok(Math.abs(s.below - 100 / 3) < 1e-9, 'share below the EAR');
assert.strictEqual(describeValues([], 'E').n, 0);

assert.deepStrictEqual(groupVariables(rows, ['E']).map((v) => v.key).filter((k) => k === 'sex' || k === 'ageMonths'), ['sex', 'ageMonths'], 'sex then age come first');
assert.deepStrictEqual(parseCuts('48, 30 30;x'), [30, 48]);
assert.deepStrictEqual(defaultCuts(rows, 'ageMonths'), [32, 40]);
assert.deepStrictEqual(splitGroups(rows, 'ageMonths', [30, 48]).map((g) => g.rows.length), [1, 1, 1]);
assert.deepStrictEqual(splitGroups(rows, 'sex').map((g) => g.name), ['Female', 'Male', 'Sex unknown'], 'unknown comes last');
assert.strictEqual(splitGroups(rows, '')[0].rows.length, 3);

const item = (pid, group, grams, E) => ({ pid, group, grams, instrument: 'DR', dayKey: 'd1', nutrients: { E } });
const items = [item('a', 'Milk', 100, 60), item('b', 'Milk', 300, 180), item('b', 'Fruit', 50, 40), item('c', 'Fruit', 100, 80)];
const groups = splitGroups(rows, 'sex');
const f = foodSummary(items, ['E'], 'DR', groups, 'grams');
const milk = f.foods.find((x) => x.food === 'Milk');
assert.ok(Math.abs(milk.overall - 400 / 3) < 1e-9, 'a person who did not eat it counts as zero');
assert.deepStrictEqual(milk.byGroup.slice(0, 2), [100, 300]);
assert.ok(Math.abs(f.foods.reduce((a, x) => a + x.pct, 0) - 100) < 1e-9);
assert.ok(Math.abs(milk.consumers - 200 / 3) < 1e-9);
// Milk eaten: 100, 300 and 0 g → median 100, Q1 50, Q3 200, SD √(70000/3) with n − 1 = 2
assert.deepStrictEqual([milk.median, milk.q1, milk.q3], [100, 50, 200]);
assert.ok(Math.abs(milk.sd - Math.sqrt(70000 / 3)) < 1e-9);

assert.strictEqual(toCsv([['=1+1', 'a,b', -5, NaN, '-1 ≤ WHZ < 0']]), '\'=1+1,"a,b",-5,,-1 ≤ WHZ < 0');
// Energy gap = 83 kcal × weight − intake; blank without weight or energy.
const gapRows = addEnergyGap([{ weightKg: 12, E: 700 }, { weightKg: 10, E: 900 }, { E: 500 }, { weightKg: 11, E: null }], 'E');
assert.deepStrictEqual(gapRows.map((r) => r[GAP_KEY]), [296, -70, null, null]);
assert.strictEqual(addEnergyGap([{ weightKg: 10, E: 700 }], 'E', 90)[0][GAP_KEY], 200);
assert.strictEqual(addEnergyGap([{ weightKg: 10 }], '')[0][GAP_KEY], null, 'no energy column, no gap');
console.log('dashboard tests passed');
