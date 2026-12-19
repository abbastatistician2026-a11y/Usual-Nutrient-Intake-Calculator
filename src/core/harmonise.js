// Harmonised food groups: one set of groups that both instruments are classified into, so that the
// FFQ and the 24-h recall can be compared group by group (FFQ − DR discrepancies) and food-group
// usual intake can be estimated with the FFQ as the second measurement.
//
// FFQ rows are classified by keyword rules applied, in order, to the lower-cased text of one FFQ
// column (normally the question): the first rule with a keyword contained in the text wins, which
// gives the original FFQ category; each category belongs to one harmonised group. 24-h recall rows
// are classified by their food group (a column of the recall file, or the database's IFCT group),
// mapped to a harmonised group by name — only the letters count (spaces, symbols and case ignored).
import { matchKey, str, findColumn } from '../io/table.js';

export const H_UNMATCHED = 'Unmatched';
export const FFQ_UNMATCHED_CAT = 'Unmatched_FFQ';
/** Pseudo-nutrient key for the amount eaten (grams of food per day). */
export const GRAMS_KEY = 'Food_amount_g';

/** FFQ question → category rules (first match wins; keywords are matched inside the lower-cased text, a trailing space is part of the keyword). */
export const PRESET_FFQ_RULES = [
  ['cereals_and_grains', ['3_1 ', 'cereals', 'grains'], 'Cereals and Millets'],
  ['Roti', ['3_2a', 'roti'], 'Cereals and Millets'],
  ['pulses_and_legumes', ['3_2 ', 'pulses', 'legumes'], 'Grain Legumes'],
  ['glv', ['3_3', 'green leafy', 'palak'], 'Green Leafy Vegetables'],
  ['oil', ['3_4', 'oil'], 'Edible Oils and Fats'],
  ['other_vegetables', ['3_5', 'other raw vegetables', 'other vegetables'], 'Other vegetables'],
  ['fruits', ['3_6', 'fruits'], 'Fruits'],
  // before the milk rule, so that "milk" does not catch them: sweet milk dalia is a THR food, milkshakes are purchased foods
  ['sweet_milk_dalia', ['3_19', 'sweet milk dalia'], 'THR Foods'],
  ['beverages', ['3_13', 'beverages', 'milkshakes', 'milk shakes'], 'Purchased from outside'],
  ['milk_and_products', ['3_7', 'milk', 'curds'], 'Milk and Milk Products'],
  ['nuts_and_seeds', ['3_8', 'nuts', 'seeds'], 'Nuts and Oil Seeds'],
  ['other_sweets', ['3_9', 'desserts', 'halwa', 'kheer'], 'Purchased from outside'],
  ['cake_barfi_ladoo', ['3_10', 'cake', 'barfi', 'laddoo'], 'Purchased from outside'],
  ['pakaged_foods', ['3_12', 'packaged', 'chocolates'], 'Purchased from outside'],
  ['chips', ['3_14', 'chips'], 'Purchased from outside'],
  ['namkeen', ['3_15', 'namkin', 'bhujia'], 'Purchased from outside'],
  ['noodles_chaats', ['3_16', 'noodles', 'chaats'], 'Purchased from outside'],
  ['pappad_khara_chakli', ['3_17', 'papad', 'chakli'], 'Purchased from outside'],
  ['panjiri', ['3_20', 'panjiri'], 'THR Foods'],
  ['rice_channa_khichari', ['3_21', 'rice channa khichari'], 'THR Foods'],
  ['sweet_bajra_biscuits', ['3_22', 'bajra biscuits'], 'THR Foods'],
  ['egg', ['3_23', 'egg'], 'Poultry and Meat/Egg/Fish'],
  ['meat', ['3_24', 'meat'], 'Poultry and Meat/Egg/Fish'],
  ['fish', ['3_25', 'fish'], 'Poultry and Meat/Egg/Fish'],
  ['chicken', ['3_26', 'chicken'], 'Poultry and Meat/Egg/Fish'],
  ['sweets', ['sweets'], 'Purchased from outside'], // the "sweets target" — change it in the window
].map(([category, words, group]) => ({ category, words, group }));

/** 24-h recall food group → harmonised group. */
export const PRESET_DR_MAP = {
  'Cereals and Millets': 'Cereals and Millets',
  'Grain Legumes': 'Grain Legumes',
  'Edible Oils and Fats': 'Edible Oils and Fats',
  Fruits: 'Fruits',
  'Green Leafy Vegetables': 'Green Leafy Vegetables',
  'Milk and Milk Products': 'Milk and Milk Products',
  'Nuts and Oil Seeds': 'Nuts and Oil Seeds',
  Sugars: 'Sugars',
  'Other vegetables': 'Other vegetables',
  'Roots and Tubers': 'Other vegetables',
  Mushrooms: 'Other vegetables',
  'Condiments and Spices': 'Other vegetables',
  Poultry: 'Poultry and Meat/Egg/Fish',
  Meat: 'Poultry and Meat/Egg/Fish',
  Fish: 'Poultry and Meat/Egg/Fish',
  Egg: 'Poultry and Meat/Egg/Fish',
  'THR Foods': 'THR Foods',
  'THR Recipe': 'THR Foods',
  'Purchased from outside': 'Purchased from outside',
  'Outside foods': 'Purchased from outside',
};
/** IFCT group names as written in the recipe database (used when the recall has no food-group column). */
const IFCT_EXTRA = {
  'Fats and edible oils': 'Edible Oils and Fats',
  'Egg and egg products': 'Poultry and Meat/Egg/Fish',
  'Animal meat': 'Poultry and Meat/Egg/Fish',
  'Marine fish': 'Poultry and Meat/Egg/Fish',
  'Fresh water fish': 'Poultry and Meat/Egg/Fish',
  'Marine shellfish': 'Poultry and Meat/Egg/Fish',
  'Marine mollusks': 'Poultry and Meat/Egg/Fish',
  'Fresh water shellfish': 'Poultry and Meat/Egg/Fish',
  'Purchased foods': 'Purchased from outside',
};

export const SCHEME_VERSION = 2;

export function defaultScheme() {
  return {
    version: SCHEME_VERSION,
    rules: PRESET_FFQ_RULES.map((r) => ({ ...r, words: [...r.words] })),
    drMap: { ...PRESET_DR_MAP, ...IFCT_EXTRA },
    ffqOverrides: {}, // lower-cased FFQ text → harmonised group chosen by the user
    ffqTextCol: null, // FFQ column the rules read (null = automatic)
    drGroupCol: undefined, // 24-h recall column with the food group (undefined = automatic, '' = use the database)
    extraGroups: [],
  };
}

/** All harmonised group names of a scheme (rules, recall map, user additions), "Unmatched" last. */
export function schemeGroups(scheme) {
  const seen = new Map();
  const add = (g) => { if (g && g !== H_UNMATCHED && !seen.has(matchKey(g))) seen.set(matchKey(g), g); };
  scheme.rules.forEach((r) => add(r.group));
  Object.values(scheme.drMap).forEach(add);
  Object.values(scheme.ffqOverrides || {}).forEach(add);
  (scheme.extraGroups || []).forEach(add);
  return [...seen.values(), H_UNMATCHED];
}

/** FFQ column the rules read: the chosen one, else a "Question" column, else the question number, category or name column. */
export function ffqTextColumn(scheme, file) {
  const m = file.mapping || {};
  if (scheme.ffqTextCol && file.columns.includes(scheme.ffqTextCol)) return scheme.ffqTextCol;
  return findColumn(file.columns, ['Question', 'Questions', 'Question_text', 'FFQ_question']) || m.qnoCol || m.catCol || m.nameCol || null;
}

/** 24-h recall column with the food group: the chosen one, else Food_Group / Food group, else none (database group). */
export function drGroupColumn(scheme, file) {
  if (scheme.drGroupCol === '') return null;
  if (scheme.drGroupCol && file.columns.includes(scheme.drGroupCol)) return scheme.drGroupCol;
  return findColumn(file.columns, ['Food_Group', 'Food group', 'FoodGroup', 'Food_group_name', 'FG', 'Harmonized_Food_Group']) || null;
}

/** Original FFQ category and harmonised group of one FFQ text. */
export function classifyFfqText(scheme, text) {
  const q = str(text).toLowerCase();
  const ov = scheme.ffqOverrides && scheme.ffqOverrides[q];
  let rule = null;
  for (const r of scheme.rules) if (r.words.some((w) => w && q.includes(w.toLowerCase()))) { rule = r; break; }
  const category = rule ? rule.category : FFQ_UNMATCHED_CAT;
  const auto = rule ? rule.group || H_UNMATCHED : H_UNMATCHED;
  return { category, auto, group: ov || auto, overridden: !!ov && ov !== auto, keyword: rule ? rule.words.find((w) => w && q.includes(w.toLowerCase())) : null };
}

/** Harmonised group of a 24-h recall food group (letters only are compared). */
export function classifyDrGroup(scheme, group) {
  const k = matchKey(group);
  for (const [from, to] of Object.entries(scheme.drMap)) if (matchKey(from) === k) return to || H_UNMATCHED;
  return H_UNMATCHED;
}

/**
 * The classifier used by groupObservations: { dr(row, partGroup), ffq(row), drUsesColumn(row) }.
 * files: the imported files (to find each row's columns by file name).
 */
export function makeHarmoniser(scheme, files) {
  const byName = new Map(files.map((f) => [f.name, f]));
  const textCol = new Map(), groupCol = new Map();
  for (const f of files) {
    if (f.role === 'ffq_items') textCol.set(f.name, ffqTextColumn(scheme, f));
    if (f.role === 'dr_items') groupCol.set(f.name, drGroupColumn(scheme, f));
  }
  return {
    drColumn: (row) => groupCol.get(row.file) || null,
    drSource: (row, partGroup) => {
      const col = groupCol.get(row.file);
      return col ? str(row.raw && row.raw[col]) || '(blank)' : partGroup;
    },
    dr(row, partGroup) { return classifyDrGroup(scheme, this.drSource(row, partGroup)); },
    ffqText: (row) => { const col = textCol.get(row.file); return col ? str(row.raw && row.raw[col]) : ''; },
    ffq(row) { return classifyFfqText(scheme, this.ffqText(row)).group; },
    files: byName,
  };
}

/** Distinct FFQ texts with their classification: [{text, n, category, auto, group, overridden, keyword}]. */
export function ffqTextTable(scheme, items, H) {
  const m = new Map();
  for (const r of items) {
    if (r.instrument !== 'FFQ') continue;
    const t = H.ffqText(r);
    const k = t.toLowerCase();
    if (!m.has(k)) m.set(k, { text: t || '(blank)', key: k, n: 0 });
    m.get(k).n++;
  }
  return [...m.values()].map((e) => ({ ...e, ...classifyFfqText(scheme, e.key) })).sort((a, b) => naturalCmp(a.text, b.text));
}

/** Distinct 24-h recall source groups with their harmonised group: [{source, n, group, mapped}]. */
export function drGroupTable(scheme, items, H, partsOf) {
  const m = new Map();
  for (const r of items) {
    if (r.instrument !== 'DR') continue;
    for (const p of partsOf(r)) {
      const s = H.drSource(r, p.group);
      const k = matchKey(s);
      if (!m.has(k)) m.set(k, { source: s, n: 0 });
      m.get(k).n++;
    }
  }
  return [...m.values()].map((e) => {
    const hit = Object.keys(scheme.drMap).find((from) => matchKey(from) === matchKey(e.source));
    return { ...e, group: hit ? scheme.drMap[hit] || H_UNMATCHED : H_UNMATCHED, mapped: !!hit };
  }).sort((a, b) => b.n - a.n);
}

function naturalCmp(a, b) { return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }); }

// ---------- FFQ − DR discrepancy per group ----------
/** Approximate Student t quantile (Cornish–Fisher; exact enough for confidence intervals). */
function qtApprox(p, df, qnorm) {
  const z = qnorm(p);
  if (!Number.isFinite(df) || df > 1e6) return z;
  const z3 = z ** 3, z5 = z ** 5, z7 = z ** 7;
  return z + (z3 + z) / (4 * df) + (5 * z5 + 16 * z3 + 3 * z) / (96 * df ** 2) + (3 * z7 + 19 * z5 + 17 * z3 - 15 * z) / (384 * df ** 3);
}

/**
 * Mean FFQ − DR difference per group, for participants with both instruments (DR averaged over the person's recall days).
 * groupObs: Map(group → observations) from groupObservations; key: nutrient key or GRAMS_KEY.
 * Returns [{group, n, dr, ffq, diff, lo, hi, sd}] sorted by diff (largest first).
 */
export function discrepancies(groupObs, groups, key, qnorm) {
  const out = [];
  for (const g of groups) {
    const obs = groupObs.get(g) || [];
    const dr = new Map(), ffq = new Map();
    for (const o of obs) {
      const v = Number(o.values[key]) || 0;
      if (o.instrument === 'FFQ') ffq.set(o.pid, (ffq.get(o.pid) || 0) + v);
      else { const e = dr.get(o.pid) || { s: 0, n: 0 }; e.s += v; e.n++; dr.set(o.pid, e); }
    }
    const d = [], a = [], b = [];
    for (const [pid, e] of dr) if (ffq.has(pid)) { const x = e.s / e.n, y = ffq.get(pid); a.push(x); b.push(y); d.push(y - x); }
    const n = d.length;
    const mean = (v) => (v.length ? v.reduce((s, x) => s + x, 0) / v.length : null);
    const md = mean(d);
    const sd = n > 1 ? Math.sqrt(d.reduce((s, x) => s + (x - md) ** 2, 0) / (n - 1)) : null;
    const half = n > 1 ? qtApprox(0.975, n - 1, qnorm) * (sd / Math.sqrt(n)) : null;
    out.push({ group: g, n, dr: mean(a), ffq: mean(b), diff: md, sd, lo: half === null ? null : md - half, hi: half === null ? null : md + half });
  }
  return out.sort((x, y) => (y.diff ?? -Infinity) - (x.diff ?? -Infinity));
}

/** Bring a saved scheme up to date: version 2 tries the sweet-milk-dalia and beverages rules before the milk rule. */
export function migrateScheme(sc) {
  if (!sc || (sc.version || 1) >= SCHEME_VERSION) return sc;
  const rules = [...(sc.rules || [])];
  const milk = rules.findIndex((r) => r.category === 'milk_and_products');
  if (milk >= 0) {
    const move = rules.filter((r, i) => i > milk && (r.category === 'sweet_milk_dalia' || r.category === 'beverages'));
    const rest = rules.filter((r) => !move.includes(r));
    rest.splice(rest.findIndex((r) => r.category === 'milk_and_products'), 0, ...move);
    sc.rules = rest;
  }
  sc.version = SCHEME_VERSION;
  return sc;
}
