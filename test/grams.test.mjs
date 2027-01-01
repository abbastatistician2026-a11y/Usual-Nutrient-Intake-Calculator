// A filled-in grams column ("Qty in Gram") is used first; Qty + Unit only when it is blank.
import { SAMPLE_DB } from '../src/demo/sampleRecipeDb.js';
import { normaliseDb, buildDbIndex } from '../src/core/recipedb.js';
import { detectLayout, suggestMapping, processIntake, makeIdCleaner, gramsLikeColumn } from '../src/core/ingest.js';

const fail = (m) => { console.error('FAIL', m); process.exit(1); };
const db = normaliseDb(SAMPLE_DB); const idx = buildDbIndex(db); const cat = db.nutrients;
const cols = ['Participant_ID', 'Sex', 'Age_Months', 'DR_ID', 'Meal_type', 'Recipe_name', 'Food code', 'Qty', 'Unit', 'Qty in Gram'];
const recs = [
  { Participant_ID: 'P1', Sex: 'Male', Age_Months: 30, DR_ID: 'P1_DR1', Meal_type: 'Lunch', Recipe_name: 'Rice, raw, milled', 'Food code': 'A001', Qty: 1, Unit: 'Bowl', 'Qty in Gram': 50 },
  { Participant_ID: 'P1', Sex: 'Male', Age_Months: 30, DR_ID: 'P1_DR1', Meal_type: 'Dinner', Recipe_name: 'Wheat flour, atta', 'Food code': 'A002', Qty: 20, Unit: 'Grams', 'Qty in Gram': null },
];
const l = detectLayout(cols, recs, cat);
const m = suggestMapping(l, cols, recs, cat);
if (m.gramsCol !== 'Qty in Gram') fail(`grams column ${m.gramsCol}`);
const ing = processIntake([{ name: 'dr', columns: cols, records: recs, role: l, mapping: m }], { catalogue: cat, dbIndex: idx, idClean: makeIdCleaner({}) });
const [a, b] = ing.items;
if (a.grams !== 50 || !/used first/.test(a.gramsHow)) fail(`row 1 grams ${a.grams} (${a.gramsHow})`);
if (b.grams !== 20) fail(`row 2 grams ${b.grams} (${b.gramsHow})`);
const e = a.nutrients['Energy.Kcal'], per100 = idx.items.get('A001').per100['Energy.Kcal'];
if (Math.abs(e - per100 * 0.5) > 1e-9) fail(`energy ${e}`);
for (const [c, want] of [[['Consumed qty (gm)'], 'Consumed qty (gm)'], [['Gram_per_unit', 'Qty'], null], [['Ingredient Qty (g)'], null]]) {
  if (gramsLikeColumn(c) !== want) fail(`gramsLikeColumn(${c}) = ${gramsLikeColumn(c)}`);
}
console.log('grams column: ok (Qty in Gram used first, Qty + Unit when blank)');
