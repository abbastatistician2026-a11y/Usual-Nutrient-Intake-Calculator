// Recipe & nutrient database: loading (Recipe DB .html / .json / .xlsx export) and
// nutrient calculation for foods (per 100 g) and recipes (from ingredients), using the
// same rules as the Recipe DB application:
//   ingredient nutrient = food per 100 g × Ing_g / 100
//   recipe total        = Σ ingredients
//   grams per unit      = Σ Ing_g × Yield_factor (blank = 1) / Qty (blank = 1)
//   per 100 g           = (total / Qty) / grams per unit × 100
import { rowsToRecords, num, str, normKey, matchKey, checkUpload, readWorkbook } from '../io/table.js';
import { DEFAULT_NUTRIENTS } from './nutrients.js';

export const GROUP_PURCHASED = 'Purchased foods';
export const GROUP_RECIPE = 'Recipes';
export const GROUP_UNMATCHED = 'Not matched';

const SHEETS = {
  Foods: 'foods', Recipes: 'recipes', Recipe_Ingredients: 'ingredients', Aliases: 'aliases',
  Portions: 'portions', Units: 'units', FFQ_Groups: 'ffqGroups', FFQ_Fixed_Portions: 'ffqFixed',
  FFQ_Frequencies: 'ffqFreq', FFQ_Category_Nutrients: 'ffqCat',
};

function parseDb(text) {
  try { return JSON.parse(text); } catch {
    throw new Error('The database inside this file could not be read; the file may be cut off. Download it again from the Recipe DB app, or use its Excel export.');
  }
}

/** Load a recipe DB from a File. */
export async function loadRecipeDbFile(file) {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.html') || lower.endsWith('.htm')) {
    const text = await file.text();
    const m = text.match(/<script[^>]*id=["']app-data["'][^>]*>([\s\S]*?)<\/script>/i);
    if (!m) throw new Error('No embedded database found in this HTML file. Open it in the Recipe DB app and use "Save" so the data is stored inside the file, or export it to Excel.');
    return normaliseDb(parseDb(m[1]), file.name);
  }
  if (lower.endsWith('.json')) return normaliseDb(parseDb(await file.text()), file.name);
  if (lower.endsWith('.xlsx')) {
    const buf = await file.arrayBuffer();
    checkUpload(file.name, buf);
    const sheets = await readWorkbook(buf);
    const db = { nutrients: [] };
    for (const s of sheets) {
      const key = SHEETS[s.name];
      const { columns, records } = rowsToRecords(s.rows);
      if (key) db[key] = records;
      if (s.name === 'Nutrient_Info') {
        db.nutrients = records.map((r) => ({ key: str(r.Nutrient), unit: str(r.Unit), aliases: str(r.Search_words) })).filter((n) => n.key);
      }
      if (s.name === 'Foods' && !db._foodCols) db._foodCols = columns;
    }
    if (!db.foods) throw new Error('This workbook has no "Foods" sheet. Use the Excel export from the Recipe DB app.');
    if (!db.nutrients.length) {
      const known = new Set(['Food_code', 'Food_name', 'Source', 'Food_category', 'Notes', 'Unit', 'Grams_per_unit']);
      db.nutrients = (db._foodCols || []).filter((c) => !known.has(c)).map((k) => ({ key: k, unit: '', aliases: '' }));
    }
    return normaliseDb(db, file.name);
  }
  throw new Error('Recipe database must be the Recipe DB .html file, its .json backup, or its Excel (.xlsx) export.');
}

export function normaliseDb(raw, sourceName = '') {
  const db = {
    meta: raw.meta || { title: sourceName },
    sourceName,
    nutrients: (raw.nutrients && raw.nutrients.length ? raw.nutrients : DEFAULT_NUTRIENTS).map((n) => ({
      key: n.key, unit: n.unit || '', aliases: n.aliases || '',
    })),
    foods: raw.foods || [], recipes: raw.recipes || [], ingredients: raw.ingredients || [],
    aliases: raw.aliases || [], portions: raw.portions || [], units: raw.units || [],
    ffqGroups: raw.ffqGroups || [], ffqFixed: raw.ffqFixed || [], ffqFreq: raw.ffqFreq || [], ffqCat: raw.ffqCat || [],
  };
  return db;
}

const up = (v) => str(v).toUpperCase();

/** Build look-up structures and per-100 g nutrient values for every food and recipe. */
export function buildDbIndex(db) {
  const keys = db.nutrients.map((n) => n.key);
  const unitIdx = new Map();
  for (const u of db.units) {
    const name = str(u.Unit);
    if (!name) continue;
    unitIdx.set(normKey(name), u);
    for (const syn of String(u.Synonyms || '').split(',')) {
      const k = normKey(syn);
      if (k && !unitIdx.has(k)) unitIdx.set(k, u);
    }
  }
  const canonUnit = (u) => {
    const k = normKey(u);
    if (!k) return '';
    if (/^(g|gm|gms|gram|grams|gr)$/.test(k)) return 'Grams';
    const hit = unitIdx.get(k);
    return hit ? str(hit.Unit) : str(u);
  };
  const items = new Map(); // CODE → item
  for (const f of db.foods) {
    const code = up(f.Food_code);
    if (!code || items.has(code)) continue;
    const per100 = {};
    for (const k of keys) per100[k] = num(f[k]);
    const source = str(f.Source);
    items.set(code, {
      code, type: 'food', name: str(f.Food_name), source,
      category: str(f.Food_category),
      unit: f.Unit ? canonUnit(f.Unit) : 'Grams',
      gramsPerUnit: f.Unit ? num(f.Grams_per_unit) : 1,
      per100,
      isIFCT: /ifct/i.test(source),
    });
  }
  const ingByRecipe = new Map();
  for (const ing of db.ingredients) {
    const id = str(ing.Recipe_ID);
    if (!ingByRecipe.has(id)) ingByRecipe.set(id, []);
    ingByRecipe.get(id).push(ing);
  }
  for (const r of db.recipes) {
    const code = up(r.Recipe_ID);
    if (!code || items.has(code)) continue;
    const calc = calcRecipe(r, ingByRecipe.get(str(r.Recipe_ID)) || [], items, keys);
    items.set(code, {
      code, type: 'recipe', name: str(r.Recipe_name), source: str(r.Recipe_Type) || 'Recipe',
      category: str(r.Recipe_category),
      unit: canonUnit(r.Unit) || 'Grams',
      gramsPerUnit: calc.gramsPerUnit,
      per100: calc.per100,
      composition: calc.composition, // per gram of recipe, by ingredient
      incomplete: calc.incomplete,
      problems: calc.problems,
      entered: calc.entered,
    });
  }
  // names and aliases
  const nameIdx = new Map();
  const addName = (n, code) => {
    const k = normKey(n);
    if (!k) return;
    if (!nameIdx.has(k)) nameIdx.set(k, []);
    const arr = nameIdx.get(k);
    if (!arr.includes(code)) arr.push(code);
  };
  for (const it of items.values()) addName(it.name, it.code);
  for (const a of db.aliases) addName(a.Alias, up(a.Item_ID));
  const portionIdx = new Map();
  const portionsByItem = new Map(); // item code → [{unit, grams}] in the order entered (for household conversions)
  for (const p of db.portions) {
    const k = `${up(p.Item_ID)}\u0000${normKey(canonUnit(p.Unit))}`;
    const g = num(p.Grams);
    if (g === null) continue;
    portionIdx.set(k, g);
    if (!portionsByItem.has(up(p.Item_ID))) portionsByItem.set(up(p.Item_ID), []);
    portionsByItem.get(up(p.Item_ID)).push({ unit: canonUnit(p.Unit), grams: g });
  }
  // FFQ look-ups
  const ffqCatIdx = new Map();
  for (const c of db.ffqCat) {
    const per1g = {};
    for (const k of keys) per1g[k] = num(c[k]);
    ffqCatIdx.set(matchKey(c.Food_Category), { category: str(c.Food_Category), question: str(c.Question), per1g });
  }
  const ffqGroupByQno = new Map(), ffqGroupByName = new Map();
  for (const g of db.ffqGroups) {
    if (str(g.Qno)) ffqGroupByQno.set(str(g.Qno), g);
    ffqGroupByName.set(matchKey(g.FFQ_food_group), g);
  }
  // Food groups that exist only in FFQ_Category_Nutrients (1 g values, Question = question number) or only in
  // FFQ_Fixed_Portions are groups too: register them so name / question-number look-ups find them.
  for (const c of db.ffqCat) {
    const name = str(c.Food_Category);
    if (!name) continue;
    const pseudo = { FFQ_food_group: name, Food_Category: name, Qno: str(c.Question) };
    if (!ffqGroupByName.has(matchKey(name))) ffqGroupByName.set(matchKey(name), pseudo);
    if (pseudo.Qno && !ffqGroupByQno.has(pseudo.Qno)) ffqGroupByQno.set(pseudo.Qno, pseudo);
  }
  for (const f of db.ffqFixed) {
    const name = str(f.FFQ_food_group);
    if (name && !ffqGroupByName.has(matchKey(name))) ffqGroupByName.set(matchKey(name), { FFQ_food_group: name, Food_Category: '', Qno: '' });
  }
  const ffqFreqIdx = new Map(db.ffqFreq.map((f) => [matchKey(f.Frequency), num(f.Per_day)]));
  const ffqPortionIdx = new Map();
  for (const g of db.ffqGroups) {
    const bowl = num(g.Bowl_g);
    if (bowl === null) continue;
    for (const u of db.units) {
      const be = num(u.Bowl_equivalent);
      if (be) ffqPortionIdx.set(`${matchKey(g.FFQ_food_group)}\u0000${normKey(u.Unit)}`, bowl * be);
    }
  }
  for (const f of db.ffqFixed) {
    const k = `${matchKey(f.FFQ_food_group)}\u0000${normKey(canonUnit(f.Unit))}`;
    if (!ffqPortionIdx.has(k) && num(f.Grams_per_unit) !== null) ffqPortionIdx.set(k, num(f.Grams_per_unit));
  }
  return {
    db, keys, items, nameIdx, unitIdx, canonUnit, portionIdx, portionsByItem,
    ffqCatIdx, ffqGroupByQno, ffqGroupByName, ffqFreqIdx, ffqPortionIdx,
  };
}

function calcRecipe(r, ings, items, keys) {
  const qty = posOr1(r.Qty), yf = posOr1(r.Yield_factor);
  const totals = {}, has = {};
  for (const k of keys) { totals[k] = 0; has[k] = false; }
  let raw = 0;
  const problems = [];
  const comp = [];
  for (const ing of ings) {
    const code = up(ing.Food_code);
    const food = code ? items.get(code) : null;
    const g = num(ing.Ing_g);
    if (!code) problems.push(`Ingredient "${str(ing.Ingredient)}" has no food code`);
    else if (!food) problems.push(`Food code ${code} not found`);
    else if (g === null) problems.push(`Missing grams for ${code}`);
    if (g !== null) raw += g;
    const contrib = {};
    for (const k of keys) {
      const v = food && g !== null ? (food.per100[k] === null ? null : (food.per100[k] * g) / 100) : null;
      contrib[k] = v;
      if (v !== null) { totals[k] += v; has[k] = true; }
    }
    comp.push({ code, name: food ? food.name : str(ing.Ingredient), category: food ? food.category : '', source: food ? food.source : '', isIFCT: food ? food.isIFCT : false, rawG: g, total: contrib });
  }
  for (const k of keys) if (!has[k]) totals[k] = null;
  const entered = /^entered$/i.test(str(r.Nutrient_source));
  if (entered) {
    const uw = num(r.Unit_weight_g);
    const gpu = uw !== null && uw > 0 ? uw : ings.length ? (raw * yf) / qty : null;
    const per100 = {};
    for (const k of keys) {
      const v = num(r[k]);
      per100[k] = v === null || !(gpu > 0) ? null : (v / gpu) * 100;
    }
    return { gramsPerUnit: gpu, per100, composition: null, incomplete: !(gpu > 0), problems: gpu > 0 ? [] : ['Weight of 1 unit unknown'], entered: true };
  }
  const gpu = ings.length ? (raw * yf) / qty : null;
  const per100 = {};
  for (const k of keys) per100[k] = totals[k] === null || !(gpu > 0) ? null : (totals[k] / qty / gpu) * 100;
  // composition per gram of cooked recipe
  const denom = qty * (gpu || NaN);
  const composition = comp.map((c) => {
    const perGram = {};
    for (const k of keys) perGram[k] = c.total[k] === null ? null : c.total[k] / denom;
    return { ...c, perGram, rawPerGram: c.rawG === null ? null : c.rawG / denom };
  });
  if (!ings.length) problems.push('Recipe has no ingredients');
  return { gramsPerUnit: gpu, per100, composition, incomplete: problems.length > 0, problems, entered: false };
}

function posOr1(v) {
  const n = num(v);
  return n !== null && n > 0 ? n : 1;
}

/**
 * Find an item. The food / recipe CODE decides when it is filled in; only when the code is empty is the
 * name (or alias) used, preferring the item whose unit matches the recorded unit.
 */
export function resolveItem(idx, { code, names = [], unit = '' }) {
  const c = up(code);
  if (c) return idx.items.has(c) ? { item: idx.items.get(c), how: 'code' } : { item: null, how: `code "${str(code)}" not in database (name not used because a code is given)` };
  const cu = idx.canonUnit(unit);
  for (const n of names) {
    const k = normKey(n);
    if (!k) continue;
    const codes = idx.nameIdx.get(k);
    if (codes && codes.length) {
      const cands = codes.map((x) => idx.items.get(x)).filter(Boolean);
      const byUnit = cands.find((it) => it.unit === cu);
      return { item: byUnit || cands[0], how: codes.length > 1 ? 'name (several matches)' : 'name' };
    }
  }
  return { item: null, how: c ? `code "${str(code)}" not in database` : 'no code or matching name' };
}

/** Convert an amount in some unit to grams for an item (Recipe DB rules). */
export function toGrams(idx, item, amount, unit) {
  const a = num(amount);
  if (a === null) return { grams: null, how: 'No amount' };
  const u = idx.canonUnit(unit) || item.unit;
  if (u === 'Grams') return { grams: a, how: `${a} g` };
  const pk = `${item.code}\u0000${normKey(u)}`;
  if (idx.portionIdx.has(pk)) {
    const g = idx.portionIdx.get(pk);
    return { grams: a * g, how: `${a} × ${round(g)} g per ${u} (Portions table)` };
  }
  const gpu = item.gramsPerUnit;
  if (u === item.unit && gpu > 0) return { grams: a * gpu, how: `${a} × ${round(gpu)} g per ${u}` };
  // Bowl / Glass / Tablespoon / Teaspoon … convert into each other through the Units table bowl equivalents,
  // starting from the item's own portions (e.g. a Bowl portion), then from the item's own unit (same as StatsNut).
  const beOf = (x) => { const r = idx.unitIdx.get(normKey(x)); return r ? num(r.Bowl_equivalent) : null; };
  const bu = beOf(u);
  if (bu) {
    const anchors = [...((idx.portionsByItem && idx.portionsByItem.get(item.code)) || []), { unit: item.unit, grams: gpu, own: true }];
    for (const an of anchors) {
      const ba = beOf(an.unit);
      if (!ba || !(an.grams > 0)) continue;
      const ratio = bu / ba;
      return { grams: a * ratio * an.grams, how: `1 ${u} = ${round(ratio, 4)} ${an.unit} × ${round(an.grams)} g (${an.own ? 'item unit' : 'Portions table'}, Units table bowl equivalents)` };
    }
  }
  if (!(gpu > 0)) return { grams: null, how: `Weight per ${item.unit} unknown` };
  return { grams: null, how: `Cannot convert ${u} to ${item.unit} (no Bowl/spoon portion for this item)` };
}

export function nutrientsFor(item, grams, keys) {
  const out = {};
  for (const k of keys) {
    const v = item.per100[k];
    out[k] = v === null || v === undefined || grams === null ? null : (v * grams) / 100;
  }
  return out;
}

/** Food-group class for an item: IFCT foods → their IFCT group; other foods → purchased; recipes → recipe. */
export function groupOf(item) {
  if (!item) return GROUP_UNMATCHED;
  if (item.type === 'recipe') return GROUP_RECIPE;
  if (item.isIFCT) return item.category || 'IFCT (no group)';
  return GROUP_PURCHASED;
}

function round(v, d = 2) {
  const t = 10 ** d;
  return Math.round(v * t) / t;
}
