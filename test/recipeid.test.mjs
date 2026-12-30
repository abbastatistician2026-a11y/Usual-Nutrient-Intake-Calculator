// Rows that share a DR_ID (the same recipe written on several rows) are counted once; a DR_ID that
// numbers a whole recall day (different foods) is still read as the recall day.
import { makeDemo } from '../src/demo/demo.js';
import { SAMPLE_DB } from '../src/demo/sampleRecipeDb.js';
import { normaliseDb, buildDbIndex } from '../src/core/recipedb.js';
import { detectLayout, suggestMapping, processIntake, makeIdCleaner, isRecipeIdColumn } from '../src/core/ingest.js';
import { buildSixSheets } from '../src/core/export6.js';

const fail = (m) => { console.error('FAIL', m); process.exit(1); };
const db = normaliseDb(SAMPLE_DB); const idx = buildDbIndex(db); const cat = db.nutrients;
const demo = makeDemo({ n: 40, extraRecallShare: 0.5 });
const prep = (f) => { const layout = detectLayout(f.columns, f.records, cat); return { ...f, role: layout, mapping: suggestMapping(layout, f.columns, f.records, cat) }; };
const idClean = makeIdCleaner({ idReplaceO: true });
const ek = 'Energy.Kcal';
const total = (ing) => ing.observations.filter((o) => o.instrument === 'DR').reduce((a, o) => a + (o.values[ek] || 0), 0);

// 1. demo: DR_ID is a recall-day ID
const f0 = prep(demo.dr);
if (f0.mapping.recipeIdCol) fail(`demo DR_ID taken as recipe ID: ${f0.mapping.recipeIdCol}`);
if (f0.mapping.dayCol !== 'DR_ID') fail(`demo day column: ${f0.mapping.dayCol}`);
const ing0 = processIntake([f0], { catalogue: cat, dbIndex: idx, idClean });
const t0 = total(ing0);

// 2. same data, one DR_ID per recipe entry, each recipe written on 3 rows (as with ingredient rows)
const recs = [];
let e = 0;
for (const r of demo.dr.records) {
  e++;
  const day = r.DR_ID.endsWith('DR2') ? 2 : 1;
  for (let k = 0; k < 3; k++) recs.push({ ...r, DR_ID: `E${e}`, Recall_no: day, Ingredients: `ingredient ${k + 1}` });
}
const f1 = prep({ name: 'dup', columns: [...demo.dr.columns, 'Recall_no'], records: recs });
if (!isRecipeIdColumn(recs, 'Participant_ID', 'DR_ID', ['Recipe_name', 'Food code'])) fail('DR_ID per recipe not recognised');
if (f1.mapping.recipeIdCol !== 'DR_ID') fail(`recipe ID column: ${f1.mapping.recipeIdCol}`);
if (f1.mapping.dayCol !== 'Recall_no') fail(`day column with recipe IDs: ${f1.mapping.dayCol}`);
const ing1 = processIntake([f1], { catalogue: cat, dbIndex: idx, idClean });
const t1 = total(ing1);
if (Math.abs(t1 - t0) > 1e-6 * t0) fail(`energy with repeated rows ${t1} vs ${t0}`);
if (ing1.items.filter((r) => r.dup).length !== 2 * demo.dr.records.length) fail('duplicate count');
const days0 = ing0.observations.filter((o) => o.instrument === 'DR').length, days1 = ing1.observations.filter((o) => o.instrument === 'DR').length;
if (days0 !== days1) fail(`recall days ${days1} vs ${days0}`);
if (!ing1.issues.some((i) => /counted once/.test(i.issue))) fail('no info issue');

// 3. export: items per participant and ingredients add up to the totals
const nutrients = [{ key: ek, label: 'Energy (kcal)', unit: 'kcal' }];
const sheets = buildSixSheets({ people: ing1.people, nutrients, table: [], ingest: ing1, files: [f1], options: {} });
const sh = (n) => sheets.find((s) => s.name === n) || fail(`no sheet ${n}`);
const colSum = (s, label) => { const i = s.columns.indexOf(label); return s.rows.reduce((a, r) => a + (Number.isFinite(r[i]) ? r[i] : 0), 0); };
const per = sh('DR_Items_Per_Participant'), ingr = sh('DR_Ingredients');
if (per.rows.length !== demo.dr.records.length) fail(`items per participant rows ${per.rows.length}`);
if (Math.abs(colSum(per, 'Energy (kcal)') - t1) > 1e-6 * t1) fail('items per participant energy');
if (Math.abs(colSum(ingr, 'Energy (kcal)') - t1) > 1e-3 * t1) fail(`ingredient energy ${colSum(ingr, 'Energy (kcal)')} vs ${t1}`);
if (!ingr.rows.some((r) => r[ingr.columns.indexOf('Split')] === 'Ingredient of the recipe')) fail('no ingredient rows');
const items = sh('DR_Items_Nutrients');
if (items.rows.filter((r) => String(r[items.columns.indexOf('Counted')]).startsWith('No')).length !== 2 * demo.dr.records.length) fail('Counted column');
console.log(`recipe ID: ok (energy ${t0.toFixed(0)} = ${t1.toFixed(0)} with each recipe on 3 rows; ${ingr.rows.length} ingredient rows)`);
