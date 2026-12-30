// Food-group-wise intake and usual intake.
//
// 24-h recall items are classified by the IFCT food group of the food. Foods that are not IFCT
// foods are "Purchased foods"; recipes are "Recipes" (or, optionally, split into the IFCT groups
// of their ingredients). FFQ items carry their own FFQ food groups, which are mapped to the same
// target groups (suggested automatically from the names, editable by the user) so that the FFQ
// can play the same role for a food group as it does for total intake.
import { GROUP_RECIPE, GROUP_PURCHASED, GROUP_UNMATCHED } from './recipedb.js';
import { estimateNutrient } from './usual.js';
import { normKey, matchKey } from '../io/table.js';
import { GRAMS_KEY } from './harmonise.js';

export const NOT_MAPPED = '(not used)';

const SYNONYMS = [
  ['Cereals and millets', ['cereal', 'grain', 'rice', 'wheat', 'roti', 'chapati', 'chapatti', 'millet', 'bajra', 'jowar', 'ragi', 'maize', 'atta', 'suji', 'poha', 'bread']],
  ['Grain legumes', ['pulse', 'legume', 'dal', 'dhal', 'gram', 'channa', 'chana', 'bean', 'lentil', 'rajma', 'moong', 'arhar', 'toor']],
  ['Green leafy vegetables', ['glv', 'leafy', 'saag', 'spinach', 'palak', 'methi']],
  ['Other vegetables', ['vegetable', 'veg', 'brinjal', 'tomato', 'onion', 'gourd']],
  ['Roots and tubers', ['root', 'tuber', 'potato', 'aloo', 'cassava', 'yam']],
  ['Fruits', ['fruit', 'banana', 'mango', 'apple', 'guava', 'papaya']],
  ['Milk and milk products', ['milk', 'dairy', 'curd', 'dahi', 'paneer', 'yoghurt', 'yogurt', 'cheese', 'lassi']],
  ['Egg and egg products', ['egg']],
  ['Poultry', ['chicken', 'poultry', 'hen']],
  ['Animal meat', ['meat', 'mutton', 'goat', 'beef', 'pork']],
  ['Marine fish', ['fish', 'prawn', 'shrimp']],
  ['Fats and edible oils', ['oil', 'fat', 'ghee', 'butter', 'vanaspati']],
  ['Nuts and oil seeds', ['nut', 'seed', 'groundnut', 'peanut', 'almond', 'cashew', 'til', 'sesame']],
  ['Sugars', ['sugar', 'jaggery', 'gur', 'honey']],
  ['Condiments and spices', ['spice', 'condiment', 'masala', 'salt', 'chilli']],
  [GROUP_PURCHASED, ['packaged', 'pakaged', 'chips', 'namkeen', 'namkin', 'biscuit', 'beverage', 'drink', 'papad', 'pappad', 'chakli', 'khakra', 'noodle', 'chaat', 'cake', 'barfi', 'ladoo', 'laddoo', 'peda', 'jamun', 'jalebi', 'sweet', 'dessert', 'candy', 'chocolate', 'soft drink', 'juice', 'bakery']],
];

/**
 * The food group of a 24-h recall item, or of the parts of a recipe when recipes are split.
 * Returns [{group, share}] where share multiplies the item's nutrients (or a per-gram vector).
 */
function drParts(row, keys, recipeMode) {
  if (recipeMode === 'disaggregate' && row.item && row.item.type === 'recipe' && row.item.composition && Number.isFinite(row.grams)) {
    return row.item.composition.map((c) => {
      const group = c.isIFCT ? c.category || 'IFCT (no group)' : c.code ? GROUP_PURCHASED : GROUP_UNMATCHED;
      const nut = {};
      for (const k of keys) nut[k] = c.perGram[k] === null || c.perGram[k] === undefined ? null : c.perGram[k] * row.grams;
      nut[GRAMS_KEY] = Number.isFinite(c.rawPerGram) ? c.rawPerGram * row.grams : null; // raw ingredient weight
      return { group, nutrients: nut };
    });
  }
  return [{ group: row.group || GROUP_UNMATCHED, nutrients: { ...(row.nutrients || {}), [GRAMS_KEY]: Number.isFinite(row.grams) ? row.grams : null } }];
}

/** The parts of a 24-h recall row as grouped (exported for the harmonisation window). */
export function drPartsOf(row, recipeMode) { return drParts(row, [], recipeMode); }

/** Distinct FFQ food groups found in the FFQ items. */
export function ffqGroupsOf(items) {
  const m = new Map(); // letters-only key → first spelling seen
  for (const r of items) {
    if (r.instrument !== 'FFQ') continue;
    const g = r.ffqGroup || GROUP_UNMATCHED;
    if (!m.has(matchKey(g))) m.set(matchKey(g), g);
  }
  return [...m.values()].sort((a, b) => a.localeCompare(b));
}

/** Target groups: the groups of the 24-h recall items (and, for convenience, all IFCT groups in the database). */
export function targetGroupsOf(items, keys, recipeMode, dbIndex) {
  const s = new Set();
  for (const r of items) if (r.instrument === 'DR') for (const p of drParts(r, keys, recipeMode)) s.add(p.group);
  if (dbIndex) for (const it of dbIndex.items.values()) if (it.isIFCT && it.category) s.add(it.category);
  s.add(GROUP_PURCHASED);
  if (recipeMode !== 'disaggregate') s.add(GROUP_RECIPE);
  s.delete(GROUP_UNMATCHED);
  return [...s].sort(groupOrder);
}

export function groupOrder(a, b) {
  const o = (g) => (g === GROUP_RECIPE ? 2 : g === GROUP_PURCHASED ? 1 : g === GROUP_UNMATCHED ? 3 : 0);
  return o(a) - o(b) || a.localeCompare(b);
}

/** Suggest a target group for every FFQ group (name overlap first, then keywords). */
export function suggestFfqMatches(ffqGroups, targets, dbIndex, recipeMode) {
  const recipeNames = new Set();
  if (dbIndex) for (const it of dbIndex.items.values()) if (it.type === 'recipe') { recipeNames.add(normKey(it.name)); if (it.category) recipeNames.add(normKey(it.category)); }
  const tokens = (s) => normKey(s).replace(/[_\-/]+/g, ' ').split(/\s+/).filter((t) => t && !['and', 'or', 'other', 'others', 'products', 'product', 'of', 'the'].includes(t));
  const out = {}, how = {};
  const byKey = new Map(targets.map((t) => [matchKey(t), t]));
  for (const g of ffqGroups) {
    // 1. the same letters (spaces, underscores, symbols and case ignored)
    if (byKey.has(matchKey(g))) { out[g] = byKey.get(matchKey(g)); how[g] = 'same letters (spaces, case, symbols ignored)'; continue; }
    const gk = normKey(g).replace(/[_\-/]+/g, ' ');
    const gt = tokens(g);
    let best = null, bestScore = 0;
    for (const t of targets) {
      const tt = tokens(t);
      const score = gt.filter((x) => tt.some((y) => y === x || (x.length > 3 && y.startsWith(x)) || (y.length > 3 && x.startsWith(y)))).length / Math.max(gt.length, 1);
      if (score > bestScore) { bestScore = score; best = t; }
    }
    how[g] = 'similar words';
    if (bestScore < 0.5) {
      how[g] = 'keyword';
      best = null;
      if (recipeMode !== 'disaggregate' && recipeNames.has(normKey(g))) best = GROUP_RECIPE;
      for (const [target, words] of SYNONYMS) {
        if (best) break;
        if (words.some((w) => gk.split(/\s+/).some((x) => x === w || x.startsWith(w)) || gk.includes(w + ' '))) best = targets.includes(target) ? target : null;
      }
    }
    out[g] = best || NOT_MAPPED;
    if (!best) how[g] = 'no match found';
  }
  return { map: out, how };
}

export function suggestFfqMapping(ffqGroups, targets, dbIndex, recipeMode) {
  return suggestFfqMatches(ffqGroups, targets, dbIndex, recipeMode).map;
}

/**
 * Per person-day food-group intakes.
 * observations: the person-days of the analysis (all instruments)
 * Returns Map(group → observations [{pid, instrument, dayKey, day, values}]).
 */
export function groupObservations(observations, items, keysIn, { recipeMode = 'keep', ffqMap = {}, groups, harmonise = null }) {
  const keys = keysIn.includes(GRAMS_KEY) ? keysIn : [...keysIn, GRAMS_KEY]; // the amount eaten is always carried along
  const acc = new Map(); // group → Map(obsKey → values)
  const okey = (pid, instrument, dayKey) => `${pid}\u0000${instrument}\u0000${dayKey}`;
  const add = (group, k, nut) => {
    if (!acc.has(group)) acc.set(group, new Map());
    const m = acc.get(group);
    if (!m.has(k)) m.set(k, Object.fromEntries(keys.map((x) => [x, 0])));
    const v = m.get(k);
    for (const x of keys) if (Number.isFinite(nut[x])) v[x] += nut[x];
  };
  const mapByKey = new Map(Object.entries(ffqMap || {}).map(([k, v]) => [matchKey(k), v]));
  for (const r of items) {
    const k = okey(r.pid, r.instrument, r.dayKey);
    if (r.instrument === 'DR') {
      if (harmonise) for (const p of drParts(r, keys, harmonise.drColumn(r) ? 'keep' : recipeMode)) add(harmonise.dr(r, p.group), k, p.nutrients);
      else for (const p of drParts(r, keys, recipeMode)) add(p.group, k, p.nutrients);
    } else if (harmonise) {
      add(harmonise.ffq(r), k, { ...(r.nutrients || {}), [GRAMS_KEY]: Number.isFinite(r.grams) ? r.grams : null });
    } else {
      const g = mapByKey.get(matchKey(r.ffqGroup || GROUP_UNMATCHED));
      if (g && g !== NOT_MAPPED) add(g, k, { ...(r.nutrients || {}), [GRAMS_KEY]: Number.isFinite(r.grams) ? r.grams : null });
    }
  }
  const out = new Map();
  for (const g of groups || [...acc.keys()]) {
    const m = acc.get(g) || new Map();
    out.set(g, observations.map((o) => ({
      pid: o.pid, instrument: o.instrument, dayKey: o.dayKey, day: o.day,
      values: m.get(okey(o.pid, o.instrument, o.dayKey)) || Object.fromEntries(keys.map((x) => [x, 0])),
    })));
  }
  return out;
}

/**
 * Contribution of each group to total intake (mean over 24-h recall person-days; FFQ separately).
 * Returns [{group, dr: {key: share%}, ffq: {key: share%}, drMean: {key: mean/day}, consumersPct}]
 */
export function contributions(groupObs, keys) {
  const rows = [];
  const tot = { DR: Object.fromEntries(keys.map((k) => [k, 0])), FFQ: Object.fromEntries(keys.map((k) => [k, 0])) };
  const sums = new Map();
  for (const [g, obs] of groupObs) {
    const s = { DR: Object.fromEntries(keys.map((k) => [k, 0])), FFQ: Object.fromEntries(keys.map((k) => [k, 0])), nDR: 0, nFFQ: 0, posDR: 0 };
    for (const o of obs) {
      const inst = o.instrument === 'FFQ' ? 'FFQ' : 'DR';
      inst === 'DR' ? s.nDR++ : s.nFFQ++;
      let pos = false;
      for (const k of keys) { const v = o.values[k] || 0; s[inst][k] += v; tot[inst][k] += v; if (v > 0) pos = true; }
      if (inst === 'DR' && pos) s.posDR++;
    }
    sums.set(g, s);
  }
  for (const [g, s] of sums) {
    const row = { group: g, dr: {}, ffq: {}, drMean: {}, consumersPct: s.nDR ? (100 * s.posDR) / s.nDR : null };
    for (const k of keys) {
      row.dr[k] = tot.DR[k] > 0 ? (100 * s.DR[k]) / tot.DR[k] : null;
      row.ffq[k] = tot.FFQ[k] > 0 ? (100 * s.FFQ[k]) / tot.FFQ[k] : null;
      row.drMean[k] = s.nDR ? s.DR[k] / s.nDR : null;
    }
    row.meanShare = avg(keys.map((k) => row.dr[k]).filter(Number.isFinite));
    rows.push(row);
  }
  return rows.sort((a, b) => (b.meanShare || 0) - (a.meanShare || 0));
}

/**
 * The major source groups: the smallest set of groups that together provide at least
 * `target`% of intake (average share over the chosen nutrients), with at least `minShare`% each.
 */
export function majorGroups(contrib, target = 80, minShare = 5) {
  const ranked = contrib.filter((c) => c.group !== GROUP_UNMATCHED && Number.isFinite(c.meanShare)).sort((a, b) => b.meanShare - a.meanShare);
  const out = [];
  let cum = 0;
  for (const c of ranked) {
    if (cum >= target && (out.length >= 3 || c.meanShare < minShare)) break;
    if (c.meanShare < minShare && (out.length >= 3 || cum >= target)) break;
    if (c.meanShare <= 0) break;
    out.push(c.group);
    cum += c.meanShare;
  }
  return out;
}

/** Usual intake per selected group × nutrient (same model and settings as for total intake). */
export async function runFoodGroups({ groupObs, groups, nutrients, people, settings, onProgress }) {
  const results = [];
  const total = groups.length * nutrients.length;
  let i = 0;
  for (const g of groups) {
    for (const n of nutrients) {
      onProgress && onProgress(i++, total, `${g} · ${n.label}`);
      if (i % 4 === 0) await new Promise((r) => setTimeout(r, 0));
      let res;
      const obs = groupObs.get(g) || [];
      if (!obs.some((o) => o.values[n.key] > 0)) {
        // the group provides none of this nutrient: usual intake from it is zero
        const results0 = new Map();
        for (const o of obs) if (o.instrument === 'DR' && !results0.has(o.pid)) results0.set(o.pid, { pid: o.pid, usual: 0, amount: 0, observedDR: 0 });
        results.push({ nutrient: n.key, label: `${g} · ${n.label}`, group: g, unit: n.unit, allZero: true, results: results0, steps: [], warnings: [], modelType: 'none (no intake)' });
        continue;
      }
      // Within-person variation needs someone with intake from this group on two occasions (two recalls, or a
      // recall and the FFQ). Otherwise imputed zeros would stand in for the second value and give a flat result.
      const posBy = new Map();
      for (const o of obs) if (o.values[n.key] > 0) posBy.set(o.pid, (posBy.get(o.pid) || 0) + 1);
      if (![...posBy.values()].some((c) => c >= 2)) {
        const ffqPos = obs.some((o) => o.instrument === 'FFQ' && o.values[n.key] > 0);
        results.push({ nutrient: n.key, group: g, unit: n.unit, steps: [], warnings: [], label: `${g} · ${n.label}`,
          error: `No participant has intake from this group on two occasions${ffqPos ? '' : ' (no FFQ item falls in this group)'}, so its within-person variation cannot be estimated.` });
        continue;
      }
      try {
        res = estimateNutrient(n.key, groupObs.get(g), people, { ...settings, distributionOverrides: {} }, `${g} · ${n.label}`);
      } catch (e) {
        res = { nutrient: n.key, error: e.message, steps: [], warnings: [] };
      }
      res.group = g;
      res.unit = n.unit;
      results.push(res);
    }
  }
  onProgress && onProgress(total, total, 'done');
  return results;
}

function avg(a) { return a.length ? a.reduce((x, y) => x + y, 0) / a.length : null; }
