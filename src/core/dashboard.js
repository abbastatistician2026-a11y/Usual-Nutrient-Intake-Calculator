// Numbers behind the dashboard: one row per participant, grouping by any participant variable,
// summaries (mean, SD, median, Q1, Q3) and food-group summaries. No screen code here.
import { summary, quantile, mean, minOf, maxOf } from '../stats/describe.js';
import { subgroupOf, prettyVar, foodGroupIntake } from './analysis.js';

/** Per participant: total intake per day of one instrument ('DR' or 'FFQ'). Each observation is already a day total (all foods of the day added up); with several recall days the daily totals are averaged. */
export function observedRows(observations, people, instrument, keys) {
  const acc = new Map();
  for (const o of observations) {
    if (o.instrument !== instrument) continue;
    if (!acc.has(o.pid)) acc.set(o.pid, []);
    acc.get(o.pid).push(o.values);
  }
  return [...acc.keys()].sort((a, b) => String(a).localeCompare(String(b), undefined, { numeric: true })).map((pid) => {
    const row = { ...(people.get(pid) || {}), pid };
    for (const k of keys) {
      const v = acc.get(pid).map((x) => x[k]).filter(Number.isFinite);
      row[k] = v.length ? mean(v) : null;
    }
    return row;
  });
}

const blank = (v) => v === null || v === undefined || String(v).trim() === '';

/** Participant variables that can be used to group: [{key, label, numeric, levels}]. */
export function groupVariables(rows, skip = []) {
  const no = new Set(['pid', 'Excluded', 'anthroOnly', 'ageDays', ...skip]);
  const keys = new Set();
  for (const r of rows) for (const k of Object.keys(r)) if (!no.has(k) && !k.includes('|') && !k.startsWith('Flag:')) keys.add(k);
  if (keys.has('ageMonths') && keys.has('ageYears')) keys.delete(medianOf(rows, 'ageMonths') < 72 ? 'ageYears' : 'ageMonths');
  const out = [];
  for (const k of keys) {
    const vals = rows.map((r) => r[k]).filter((v) => !blank(v));
    if (vals.length < 2) continue;
    const distinct = new Set(vals.map(String));
    if (distinct.size < 2) continue;
    const numeric = vals.every((v) => Number.isFinite(Number(v))) && distinct.size > 6;
    if (!numeric && distinct.size > 12) continue; // names, IDs, dates …
    out.push({ key: k, label: prettyVar(k), numeric, levels: numeric ? null : [...distinct].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })) });
  }
  const first = ['sex', 'ageMonths', 'ageYears'];
  return out.sort((a, b) => (first.indexOf(a.key) + 1 || 99) - (first.indexOf(b.key) + 1 || 99));
}

function medianOf(rows, k) {
  const v = rows.map((r) => Number(r[k])).filter(Number.isFinite);
  return v.length ? quantile(v, 0.5) : NaN;
}

/** Cut points that split the values into three groups of similar size (rounded to whole numbers). */
export function defaultCuts(rows, key) {
  const v = rows.map((r) => r[key]).filter((x) => !blank(x)).map(Number).filter(Number.isFinite);
  if (!v.length) return [];
  const lo = minOf(v), hi = maxOf(v);
  const cuts = [1 / 3, 2 / 3].map((p) => Math.round(quantile(v, p))).filter((c) => c > lo && c <= hi);
  return [...new Set(cuts)];
}

export function parseCuts(text) {
  return [...new Set(String(text || '').split(/[,; ]+/).filter((x) => x !== '').map(Number).filter(Number.isFinite))].sort((a, b) => a - b);
}

/** [{name, rows}] for the chosen variable ('' = everybody together). Unknown values come last. */
export function splitGroups(rows, variable, cuts = []) {
  if (!variable) return [{ name: 'All participants', rows }];
  const sg = { variable, cuts: cuts.length ? cuts : null, bySex: false };
  const map = new Map();
  for (const r of rows) {
    let name = subgroupOf(r, sg) || 'Unknown';
    // The heading already says what the groups are, so "District: Eluru" reads as "Eluru".
    const head = `${prettyVar(variable)}: `;
    if (name.startsWith(head)) name = name.slice(head.length);
    if (!map.has(name)) map.set(name, { name, rows: [], at: cuts.length ? Number(r[variable]) : null });
    map.get(name).rows.push(r);
  }
  const unknown = (g) => (/unknown$/i.test(g.name) ? 1 : 0);
  return [...map.values()].sort((a, b) => unknown(a) - unknown(b) || (cuts.length ? a.at - b.at : a.name.localeCompare(b.name, undefined, { numeric: true })));
}

export function describeValues(rows, key, ear = null) {
  const v = rows.map((r) => r[key]).filter(Number.isFinite);
  const s = v.length ? summary(v) : { n: 0, mean: NaN, sd: NaN, median: NaN, p25: NaN, p75: NaN };
  const e = ear === null || ear === undefined || ear === '' ? NaN : Number(ear);
  return { n: v.length, mean: s.mean, sd: s.sd, median: s.median, q1: s.p25, q3: s.p75, below: Number.isFinite(e) && v.length ? (100 * v.filter((x) => x < e).length) / v.length : null, values: v };
}

/**
 * Food-group intake per participant group.
 * value = 'grams' or a nutrient key. Returns { foods: [{food, overall, pct, consumers, byGroup: [mean]}] }
 * Participants in `rows` are the ones counted; a person who did not eat a food counts as zero.
 */
export function foodSummary(items, keys, instrument, groups, value = 'grams', mode = 'item') {
  // Splitting recipes gives nutrients by ingredient group, not ingredient weights.
  const res = foodGroupIntake(items, keys, value === 'grams' ? 'item' : mode, instrument);
  const who = new Map();
  groups.forEach((g, i) => g.rows.forEach((r) => who.set(r.pid, i)));
  const foods = res.groups.map((food) => {
    const rs = res.perPerson.filter((p) => p.group === food && who.has(p.pid));
    const avg = (list) => (list.length ? mean(list.map((p) => p[value] || 0)) : NaN);
    const s = summary(rs.map((p) => p[value] || 0)); // people who did not eat the food count as zero
    return { food, overall: avg(rs), sd: s.sd, median: s.median, q1: s.p25, q3: s.p75, n: rs.length, consumers: rs.length ? (100 * rs.filter((p) => p.grams > 0 || keys.some((k) => p[k] > 0)).length) / rs.length : 0, byGroup: groups.map((_, i) => avg(rs.filter((p) => who.get(p.pid) === i))) };
  }).filter((f) => f.overall > 0).sort((a, b) => b.overall - a.overall);
  const total = foods.reduce((s, f) => s + f.overall, 0);
  for (const f of foods) f.pct = total > 0 ? (100 * f.overall) / total : 0;
  return { foods, total };
}

export function toCsv(lines) {
  const cell = (v) => {
    let s = v === null || v === undefined || (typeof v === 'number' && !Number.isFinite(v)) ? '' : String(v);
    if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)? [≤<]/.test(s)) s = `'${s}`; // never a spreadsheet formula
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return lines.map((l) => l.map(cell).join(',')).join('\r\n');
}
