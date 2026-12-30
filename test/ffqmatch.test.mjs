// New FFQ food groups from the StatsNut database are detected even when the FFQ food groups table has a blank
// category, or the group exists only in FFQ_Category_Nutrients / FFQ_Fixed_Portions.
import { SAMPLE_DB } from '../src/demo/sampleRecipeDb.js';
import { normaliseDb, buildDbIndex } from '../src/core/recipedb.js';
import { detectLayout, suggestMapping, processIntake, makeIdCleaner } from '../src/core/ingest.js';

const fail = (m) => { console.error('FAIL', m); process.exit(1); };
const raw = JSON.parse(JSON.stringify(SAMPLE_DB));
// 1) existing group 26 with a blank category; nutrients imported as "Otherpackagedfoods"
raw.ffqGroups.find((g) => g.Qno === '26').Bowl_g = 105;
raw.ffqCat.push({ Food_Category: 'Otherpackagedfoods', Question: '26', 'Energy.Kcal': 5 });
// 2) brand-new group only in the category-nutrients and fixed-portions tables
raw.ffqCat.push({ Food_Category: 'Millet_snacks', Question: '38', 'Energy.Kcal': 4 });
raw.ffqFixed.push({ FFQ_food_group: 'Millet snacks', Unit: 'Packets', Grams_per_unit: 25 });
const db = normaliseDb(raw); const idx = buildDbIndex(db); const cat = db.nutrients;

const cols = ['Participant_ID', 'Sex', 'Age_Months', 'DOS', 'Qno', 'Food_Name', 'Food Category', 'Frequency', 'Quantity', 'Unit'];
const row = (Qno, Food_Name, Unit) => ({ Participant_ID: 'CG0001', Sex: 'Male', Age_Months: 30, DOS: '2026-03-01', Qno, Food_Name, 'Food Category': '', Frequency: 'Daily', Quantity: 1, Unit });
const f = { name: 'ffq', columns: cols, records: [row('26', 'Other packaged foods', 'Bowl'), row('38', 'Millet snacks', 'Packets')] };
const layout = detectLayout(f.columns, f.records, cat);
if (layout !== 'ffq_items') fail(`layout ${layout}`);
const file = { ...f, role: layout, mapping: suggestMapping(layout, f.columns, f.records, cat) };
const ing = processIntake([file], { catalogue: cat, dbIndex: idx, idClean: makeIdCleaner({}) });
const items = ing.items.filter((r) => r.instrument === 'FFQ' || r.ffqGroup !== undefined);
const energy = ing.observations.filter((o) => o.instrument === 'FFQ').reduce((a, o) => a + (o.values['Energy.Kcal'] || 0), 0);
// 105 g x 5 kcal/g + 25 g x 4 kcal/g = 625
if (Math.abs(energy - 625) > 1e-6) fail(`FFQ energy ${energy}, expected 625; items: ${JSON.stringify(items.map((r) => [r.ffqGroup, r.grams, r.how || r.catHow]))}`);
// 3) a row as written by the FFQ script's FFQ_Long sheet: Qno 26, blank category, blank grams, Alternate Day
const raw2 = JSON.parse(JSON.stringify(SAMPLE_DB));
Object.assign(raw2.ffqGroups.find((g) => g.Qno === '26'), { FFQ_food_group: 'Otherpackagedfoods', Food_Category: 'Other packaged foods', Bowl_g: 105 });
raw2.ffqCat.push({ Food_Category: 'Other packaged foods', Question: '26', 'Energy.Kcal': 3.885 });
const db2 = normaliseDb(raw2); const idx2 = buildDbIndex(db2);
const cols2 = ['Participant_ID', 'Sex', 'Age_Months', 'DOS', 'Qno', 'Food_Name', 'Food Category', 'Response', 'Quantity', 'Unit', 'Frequency', 'Frequency_per_day', 'Not_consumed', 'gram_per_unit', 'Grams_per_day', ...db2.nutrients.map((n) => n.key)];
const r2 = { Participant_ID: 'CG0001', Sex: 'Male', Age_Months: 30, DOS: '2026-03-01', Qno: 26, Food_Name: 'Other packaged foods', 'Food Category': null, Response: 'Yes', Quantity: 0.25, Unit: 'Bowl', Frequency: 'Alternate Day', Frequency_per_day: 0.5, Not_consumed: false, gram_per_unit: null, Grams_per_day: null };
const f2 = { name: 'FFQ_Long', columns: cols2, records: [r2] };
const l2 = detectLayout(f2.columns, f2.records, db2.nutrients);
const ing2 = processIntake([{ ...f2, role: l2, mapping: suggestMapping(l2, f2.columns, f2.records, db2.nutrients) }], { catalogue: db2.nutrients, dbIndex: idx2, idClean: makeIdCleaner({}) });
const e2 = ing2.items[0].nutrients['Energy.Kcal'];
if (Math.abs(e2 - 0.5 * 0.25 * 105 * 3.885) > 1e-9) fail(`FFQ_Long row energy ${e2}`);
console.log('ffqmatch ok');
