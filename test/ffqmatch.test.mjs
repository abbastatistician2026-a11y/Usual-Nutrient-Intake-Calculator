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
console.log('ffqmatch ok');
