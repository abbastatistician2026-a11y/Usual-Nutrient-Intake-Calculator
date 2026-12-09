// Nutrient catalogue and automatic detection of nutrient columns in uploaded data.
import { normKey, compactKey, num } from '../io/table.js';

export const DEFAULT_NUTRIENTS = [
  { key: 'Energy.Kcal', unit: 'kcal', aliases: 'energy, kcal, calories, enerc' },
  { key: 'Protein.PROTCNT g', unit: 'g', aliases: 'protein, prot, protcnt' },
  { key: 'TotalFat.FATCE g', unit: 'g', aliases: 'fat, totalfat, fatce, total fat' },
  { key: 'TotalDietaryFibre.FIBTG g', unit: 'g', aliases: 'fibre, fiber, dietary fibre, fibtg' },
  { key: 'CalciumCa.CA mg', unit: 'mg', aliases: 'calcium, ca' },
  { key: 'ZincZn.ZN mg', unit: 'mg', aliases: 'zinc, zn' },
  { key: 'IronFe.FE mg', unit: 'mg', aliases: 'iron, fe' },
  { key: 'MagnesiumMg.MG mg', unit: 'mg', aliases: 'magnesium, magn' },
  { key: 'TotalFolatesB9.FOLSUM µg', unit: 'µg', aliases: 'folate, folates, b9, folic, folsum' },
  { key: 'VB12', unit: 'µg', aliases: 'b12, vitamin b12, vit b12, cobalamin' },
  { key: 'ThiamineB1.THIA mg', unit: 'mg', aliases: 'thiamine, thiamin, b1' },
  { key: 'RiboflavinB2.RIBF mg', unit: 'mg', aliases: 'riboflavin, b2' },
  { key: 'NiacinB3.NIA mg', unit: 'mg', aliases: 'niacin, b3' },
  { key: 'TotalB6A.VITB6A mg', unit: 'mg', aliases: 'b6, vitamin b6, vit b6, pyridoxine' },
  { key: 'TotalAscorbicAcid.VITC mg', unit: 'mg', aliases: 'vitamin c, vit c, vitc, ascorbic' },
  { key: 'VA_RAE_mcg', unit: 'µg', aliases: 'vitamin a, vit a, va, rae, retinol' },
];

// Detection patterns (tested on the normalised column name: lower case, punctuation → space).
// They are stricter than the original R script's prefix rules (e.g. "ca" no longer matches
// "carbohydrate", "fat" no longer matches "fatty acids").
const PATTERNS = {
  'Energy.Kcal': /^(energy|enerc|kcal\b|calorie)/,
  'Protein.PROTCNT g': /^(protein|protcnt|prot\b)/,
  'TotalFat.FATCE g': /^(total ?fat|fatce|fat\b(?! ?acid)|lipid)/,
  'TotalDietaryFibre.FIBTG g': /(dietary ?fib|totaldietaryfib|fibre|fiber|fibtg)/,
  'CalciumCa.CA mg': /^(calcium|ca\b)/,
  'ZincZn.ZN mg': /^(zinc|zn\b)/,
  'IronFe.FE mg': /^(iron|fe\b)/,
  'MagnesiumMg.MG mg': /^(magnesium|magn\b)/,
  'TotalFolatesB9.FOLSUM µg': /(folat|folsum|folic|\bb9\b)/,
  VB12: /(b12|cobalamin)/,
  'ThiamineB1.THIA mg': /^(thiamin|thia\b|vit(amin)? ?b1\b|b1\b)/,
  'RiboflavinB2.RIBF mg': /^(riboflavin|ribf\b|vit(amin)? ?b2\b|b2\b)/,
  'NiacinB3.NIA mg': /^(niacin|nia\b|vit(amin)? ?b3\b|b3\b)/,
  'TotalB6A.VITB6A mg': /(b6|pyridox)/,
  'TotalAscorbicAcid.VITC mg': /(ascorbic|vitc\b|vit c\b|vitamin c\b)/,
  VA_RAE_mcg: /(va rae|\brae\b|vitamin a\b|vit a\b|retinol|^va\b)/,
};

/** Short display label: "CalciumCa.CA mg" → "Calcium (mg)". */
export function nutrientLabel(key, unit = '') {
  const known = {
    'Energy.Kcal': 'Energy', 'Protein.PROTCNT g': 'Protein', 'TotalFat.FATCE g': 'Total fat',
    'TotalDietaryFibre.FIBTG g': 'Dietary fibre', 'CalciumCa.CA mg': 'Calcium', 'ZincZn.ZN mg': 'Zinc',
    'IronFe.FE mg': 'Iron', 'MagnesiumMg.MG mg': 'Magnesium', 'TotalFolatesB9.FOLSUM µg': 'Folate',
    VB12: 'Vitamin B12', 'ThiamineB1.THIA mg': 'Thiamine (B1)', 'RiboflavinB2.RIBF mg': 'Riboflavin (B2)',
    'NiacinB3.NIA mg': 'Niacin (B3)', 'TotalB6A.VITB6A mg': 'Vitamin B6', 'TotalAscorbicAcid.VITC mg': 'Vitamin C',
    VA_RAE_mcg: 'Vitamin A (RAE)',
  };
  const base = known[key] || key.replace(/\..*$/, '');
  return unit ? `${base} (${unit})` : base;
}

export function isEnergyKey(key) {
  return key === 'Energy.Kcal' || /^(energy|enerc|kcal)/.test(normKey(key));
}

/**
 * Match nutrient columns in a data set to catalogue nutrients.
 * Priority: exact key → alias → pattern. Only columns with mostly numeric values are used.
 * Returns { mapping: {nutrientKey: column}, how: {nutrientKey: 'exact'|'alias'|'pattern'} }
 */
export function detectNutrientColumns(columns, records, catalogue, exclude = []) {
  const numericCols = columns.filter((c) => {
    if (exclude.includes(c)) return false;
    let n = 0, ok = 0;
    for (const r of records.slice(0, 300)) {
      const v = r[c];
      if (v === null || v === undefined || String(v).trim() === '') continue;
      n++;
      if (num(v) !== null) ok++;
    }
    return n > 0 && ok / n >= 0.8;
  });
  const mapping = {}, how = {};
  const used = new Set();
  const byCompact = new Map(numericCols.map((c) => [compactKey(c), c]));
  // 1. exact key (also tolerates "?g" for "µg" as in some exports)
  for (const n of catalogue) {
    const variants = [n.key, n.key.replace(/µ/g, '?'), n.key.replace(/µ/g, 'u'), n.key.replace(/µg/g, 'mcg')];
    for (const v of variants) {
      const hit = byCompact.get(compactKey(v));
      if (hit && !used.has(hit)) { mapping[n.key] = hit; how[n.key] = 'exact name'; used.add(hit); break; }
    }
  }
  // 2. alias (whole column name equals an alias)
  for (const n of catalogue) {
    if (mapping[n.key]) continue;
    for (const a of String(n.aliases || '').split(',').map((s) => compactKey(s)).filter(Boolean)) {
      const hit = byCompact.get(a);
      if (hit && !used.has(hit)) { mapping[n.key] = hit; how[n.key] = 'alias'; used.add(hit); break; }
    }
  }
  // 3. pattern
  for (const n of catalogue) {
    if (mapping[n.key]) continue;
    const pat = PATTERNS[n.key] || aliasPattern(n);
    if (!pat) continue;
    const hit = numericCols.find((c) => !used.has(c) && pat.test(normKey(c)));
    if (hit) { mapping[n.key] = hit; how[n.key] = 'name pattern'; used.add(hit); }
  }
  return { mapping, how, numericCols };
}

function aliasPattern(n) {
  const parts = [n.key, ...String(n.aliases || '').split(',')].map((s) => normKey(s)).filter((s) => s.length >= 3);
  if (!parts.length) return null;
  return new RegExp(`^(${parts.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`);
}
