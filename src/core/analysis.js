// Orchestration: run every nutrient, assemble the participant table, apply additions
// (e.g. breast-milk), outlier flags, subgroups, food groups and prevalence of inadequacy.
import { estimateNutrient } from './usual.js';
import { runMethod } from './outliers.js';
import { parseExpr, evaluateRows } from './expr.js';
import { summary, mean } from '../stats/describe.js';
import { GROUP_RECIPE, GROUP_PURCHASED, GROUP_UNMATCHED } from './recipedb.js';
import { nutrientLabel } from './nutrients.js';

/** Breast-milk contribution as used in the original R script (amounts per day). */
export function defaultAdditions() {
  return {
    enabled: false,
    label: 'Breast-milk contribution (R script assumption)',
    reference: 'Amounts per day from the original analysis script (breast-milk intake assumption for infants < 12 months).',
    rules: [
      { condition: 'ageDays < 270', values: { 'Energy.Kcal': 413, 'Protein.PROTCNT g': 6.985, 'TotalFat.FATCE g': 21.59, 'CalciumCa.CA mg': 177.8, 'ThiamineB1.THIA mg': 0.127, 'RiboflavinB2.RIBF mg': 0.127, 'TotalAscorbicAcid.VITC mg': 19.05 } },
      { condition: 'ageDays >= 270 and ageDays < 365', values: { 'Energy.Kcal': 379, 'Protein.PROTCNT g': 6.413, 'TotalFat.FATCE g': 19.822, 'CalciumCa.CA mg': 163.24, 'ThiamineB1.THIA mg': 0.1166, 'RiboflavinB2.RIBF mg': 0.1166, 'TotalAscorbicAcid.VITC mg': 17.49 } },
    ],
  };
}

/** No subgroups by default: the user chooses any variable, optional cut points, and/or sex. */
export function defaultSubgroups() {
  return { variable: '', cuts: [], labels: [], bySex: false };
}

/** Run all nutrients (async so the page can show progress). */
export async function runAll({ observations, people, nutrients, settings, onProgress }) {
  const results = [];
  for (let i = 0; i < nutrients.length; i++) {
    const n = nutrients[i];
    onProgress && onProgress(i, nutrients.length, n.label);
    await new Promise((r) => setTimeout(r, 0));
    let res;
    try {
      res = estimateNutrient(n.key, observations, people, settings, n.label);
    } catch (e) {
      res = { nutrient: n.key, label: n.label, error: `Unexpected error: ${e.message}`, steps: [], warnings: [] };
    }
    res.unit = n.unit;
    results.push(res);
  }
  onProgress && onProgress(nutrients.length, nutrients.length, 'done');
  return results;
}

/** Participant-level table of usual intakes (before additions/outliers). */
export function participantTable(results, people) {
  const pids = new Set();
  for (const r of results) if (r.results) for (const pid of r.results.keys()) pids.add(pid);
  const rows = [...pids].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map((pid) => {
    const p = people.get(pid) || {};
    const row = { pid, ...p };
    for (const r of results) {
      if (!r.results) continue;
      const e = r.results.get(pid);
      row[r.nutrient] = e ? e.usual : null;
      if (e && r.modelType === 'two-part') {
        row[`${r.nutrient} | P(consumption)`] = e.prob;
        row[`${r.nutrient} | amount on consumption days`] = e.amount;
      }
      row[`${r.nutrient} | observed DR`] = e ? e.observedDR : null;
    }
    return row;
  });
  return rows;
}

/** Energy requirement used unless the user changes it: ICMR-NIN 2020, children 1–3 years. */
export const ENERGY_PER_KG = 83;
export const REQ_KEY = 'Energy|required';
export const GAP_KEY = 'Energy|gap';

/** Energy required = kcal per kg × body weight; energy gap = required − intake (negative: intake is above the requirement). */
export function addEnergyGap(rows, energyKey, perKg = ENERGY_PER_KG) {
  const k = Number(perKg);
  for (const r of rows) {
    const w = Number(r.weightKg);
    const need = k > 0 && w > 0 ? k * w : null;
    r[REQ_KEY] = need;
    r[GAP_KEY] = need !== null && Number.isFinite(r[energyKey]) ? need - r[energyKey] : null;
  }
  return rows;
}

/** Add fixed amounts (e.g. breast milk) to usual intakes. Mutates rows; returns log lines. */
export function applyAdditions(rows, additions, nutrientKeys) {
  const log = [];
  if (!additions || !additions.enabled) return log;
  const resolve = (r, name) => (name in r ? r[name] ?? null : undefined);
  for (const rule of additions.rules) {
    let ast;
    try { ast = parseExpr(rule.condition); } catch (e) { log.push(`Rule "${rule.condition}" ignored: ${e.message}`); continue; }
    let vals;
    try { vals = evaluateRows(ast, rows, (r, n) => { const v = resolve(r, n); return v === undefined ? null : v; }); } catch (e) { log.push(`Rule "${rule.condition}" ignored: ${e.message}`); continue; }
    let n = 0;
    rows.forEach((r, i) => {
      if (!(vals[i] === true || (typeof vals[i] === 'number' && vals[i] !== 0))) return;
      n++;
      for (const [k, v] of Object.entries(rule.values)) {
        if (!nutrientKeys.includes(k) || !Number.isFinite(Number(v)) || r[k] === null || r[k] === undefined) continue;
        r[`${k} | added`] = (r[`${k} | added`] || 0) + Number(v);
        r[k] += Number(v);
      }
    });
    log.push(`${n} participant(s) met "${rule.condition}" and received: ${Object.entries(rule.values).filter(([k]) => nutrientKeys.includes(k)).map(([k, v]) => `${nutrientLabel(k)} +${v}`).join(', ')}.`);
  }
  return log;
}

export function makeResolver(nutrientKeys) {
  return (r, name) => {
    if (name in r) return r[name];
    const lower = name.toLowerCase();
    for (const k of Object.keys(r)) if (k.toLowerCase() === lower) return r[k];
    const flat = lower.replace(/[^a-z0-9]/g, '');
    for (const k of [...nutrientKeys, ...Object.keys(r)]) if (k.toLowerCase().replace(/[^a-z0-9]/g, '') === flat) return r[k];
    return undefined;
  };
}

/** Run enabled outlier methods; adds flag columns. Returns per-method reports. */
export function applyOutliers(rows, methods, nutrientKeys) {
  const resolve = makeResolver(nutrientKeys);
  const reports = [];
  for (const m of methods) {
    if (!m.enabled) continue;
    try {
      const res = runMethod(m, rows, resolve);
      rows.forEach((r, i) => {
        r[`Flag: ${m.name}`] = res.flags[i] === null ? 'Not evaluated' : res.flags[i] ? 'Outlier' : 'OK';
        for (const [k, arr] of Object.entries(res.extra)) r[`${m.name} | ${k}`] = arr[i];
      });
      reports.push({ method: m, ...res, error: null });
    } catch (e) {
      reports.push({ method: m, error: e.message, nOut: 0, nEval: 0, summary: '' });
    }
  }
  const excl = methods.filter((m) => m.enabled && m.exclude && !reports.find((r) => r.method === m)?.error);
  rows.forEach((r) => {
    r.Excluded = excl.some((m) => r[`Flag: ${m.name}`] === 'Outlier') ? 'Yes' : 'No';
  });
  return reports;
}

const PRETTY = { ageMonths: 'Age (months)', ageDays: 'Age (days)', ageYears: 'Age (years)', weightKg: 'Weight (kg)', heightCm: 'Height (cm)', sex: 'Sex' };
export function prettyVar(v) { return PRETTY[v] || v; }

/**
 * Subgroup label of a participant. Numeric variable + cut points → intervals
 * ("Age (months) < 30", "30 ≤ Age (months) < 48", "Age (months) ≥ 48") unless labels are given;
 * no cut points → the variable's own values (categorical). Optionally combined with sex.
 */
export function subgroupOf(row, sg) {
  if (!sg) return '';
  const parts = [];
  if (sg.bySex) parts.push(row.sex || 'Sex unknown');
  if (sg.variable && sg.variable !== 'sex') {
    const raw = row[sg.variable];
    const name = prettyVar(sg.variable);
    if (sg.cuts && sg.cuts.length) {
      const v = Number(raw);
      if (raw === null || raw === undefined || raw === '' || !Number.isFinite(v)) parts.push(`${name} unknown`);
      else {
        let i = 0;
        while (i < sg.cuts.length && v >= sg.cuts[i]) i++;
        const auto = i === 0 ? `${name} < ${sg.cuts[0]}` : i === sg.cuts.length ? `${name} ≥ ${sg.cuts[i - 1]}` : `${sg.cuts[i - 1]} ≤ ${name} < ${sg.cuts[i]}`;
        parts.push((sg.labels && sg.labels[i]) || auto);
      }
    } else parts.push(raw === null || raw === undefined || raw === '' ? `${name} unknown` : `${name}: ${raw}`);
  } else if (sg.variable === 'sex' && !sg.bySex) parts.push(row.sex || 'Sex unknown');
  return parts.join(' · ');
}

/** Distribution summary table for a set of rows. */
export function distributionTable(rows, nutrients, ear = {}) {
  return nutrients.map((n) => {
    const v = rows.map((r) => r[n.key]).filter((x) => Number.isFinite(x));
    const s = summary(v);
    const e = ear[n.key] || {};
    const below = Number.isFinite(Number(e.ear)) && e.ear !== '' && e.ear !== null ? (100 * v.filter((x) => x < Number(e.ear)).length) / v.length : null;
    const above = Number.isFinite(Number(e.ul)) && e.ul !== '' && e.ul !== null ? (100 * v.filter((x) => x > Number(e.ul)).length) / v.length : null;
    return { nutrient: n, ...s, pctBelowEAR: below, pctAboveUL: above };
  });
}

/**
 * Food-group intakes from item-level 24-h recall rows.
 * mode 'item'        : IFCT foods → IFCT group; other foods → Purchased foods; recipes → Recipes
 * mode 'disaggregate': recipes are split into their ingredients' groups (by the same rule)
 * Returns { groups, perPerson: [{pid, group, key: mean per day}], totals: [{group, mean, pct}] }
 */
export function foodGroupIntake(items, keys, mode = 'item', instrument = 'DR') {
  const rows = items.filter((r) => r.instrument === instrument);
  const days = new Map(); // pid → Set(day)
  for (const r of rows) {
    if (!days.has(r.pid)) days.set(r.pid, new Set());
    days.get(r.pid).add(r.dayKey);
  }
  const acc = new Map(); // pid|group → {grams, nutrients}
  const add = (pid, group, grams, nut) => {
    const k = `${pid}\u0000${group}`;
    if (!acc.has(k)) acc.set(k, { pid, group, grams: 0, n: Object.fromEntries(keys.map((x) => [x, 0])) });
    const a = acc.get(k);
    a.grams += grams || 0;
    for (const x of keys) if (Number.isFinite(nut[x])) a.n[x] += nut[x];
  };
  for (const r of rows) {
    if (instrument === 'DR' && mode === 'disaggregate' && r.item && r.item.type === 'recipe' && r.item.composition && Number.isFinite(r.grams)) {
      for (const c of r.item.composition) {
        const g = c.isIFCT ? c.category || 'IFCT (no group)' : c.code ? GROUP_PURCHASED : GROUP_UNMATCHED;
        const nut = {};
        for (const x of keys) nut[x] = c.perGram[x] === null ? null : c.perGram[x] * r.grams;
        add(r.pid, g, null, nut);
      }
    } else {
      add(r.pid, r.group || GROUP_UNMATCHED, r.grams, r.nutrients || {});
    }
  }
  const groups = [...new Set([...acc.values()].map((a) => a.group))].sort((a, b) => order(a) - order(b) || a.localeCompare(b));
  const perPerson = [];
  for (const [pid, ds] of days) {
    const nd = ds.size;
    for (const g of groups) {
      const a = acc.get(`${pid}\u0000${g}`);
      const row = { pid, group: g, days: nd, grams: a ? a.grams / nd : 0 };
      for (const x of keys) row[x] = a ? a.n[x] / nd : 0;
      perPerson.push(row);
    }
  }
  const totals = groups.map((g) => {
    const rs = perPerson.filter((r) => r.group === g);
    const row = { group: g, grams: mean(rs.map((r) => r.grams)), consumers: rs.filter((r) => r.grams > 0 || keys.some((x) => r[x] > 0)).length };
    for (const x of keys) row[x] = mean(rs.map((r) => r[x]));
    return row;
  });
  const pct = groups.map((g) => {
    const row = { group: g };
    for (const x of keys) {
      const tot = totals.reduce((s, t) => s + (t[x] || 0), 0);
      const t = totals.find((t2) => t2.group === g);
      row[x] = tot > 0 ? (100 * t[x]) / tot : null;
    }
    return row;
  });
  return { groups, perPerson, totals, pct, nPersons: days.size };
}

function order(g) {
  if (g === GROUP_RECIPE) return 2;
  if (g === GROUP_PURCHASED) return 1;
  if (g === GROUP_UNMATCHED) return 3;
  return 0;
}
