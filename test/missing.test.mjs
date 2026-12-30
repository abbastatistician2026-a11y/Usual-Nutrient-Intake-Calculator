// Foods without nutrient values are listed once per name + unit (not counted as 0 silently).
import { makeDemo } from '../src/demo/demo.js';
import { SAMPLE_DB } from '../src/demo/sampleRecipeDb.js';
import { normaliseDb, buildDbIndex } from '../src/core/recipedb.js';
import { detectLayout, suggestMapping, processIntake, makeIdCleaner } from '../src/core/ingest.js';
import { missingItems, missingSheet } from '../src/core/missing.js';

const fail = (m) => { console.error('FAIL', m); process.exit(1); };
const db = normaliseDb(SAMPLE_DB); const idx = buildDbIndex(db); const cat = db.nutrients;
const demo = makeDemo({ n: 20 });
const prep = (f) => { const layout = detectLayout(f.columns, f.records, cat); return { ...f, role: layout, mapping: suggestMapping(layout, f.columns, f.records, cat) }; };

const okBefore = missingItems(processIntake([prep(demo.dr), prep(demo.ffq)], { catalogue: cat, dbIndex: idx, idClean: makeIdCleaner({}) }));
const dr = JSON.parse(JSON.stringify(demo.dr));
// unknown recipe on 3 rows of 2 participants, written with different case/spacing
const unk = ['Mystery  Halwa', 'mystery halwa', 'MYSTERY HALWA'];
const pids = [...new Set(dr.records.map((r) => r.Participant_ID))];
const rowsOf = (pid) => dr.records.filter((r) => r.Participant_ID === pid);
[rowsOf(pids[0])[0], rowsOf(pids[0])[1], rowsOf(pids[1])[0]].forEach((r, i) => Object.assign(r, { Recipe_name: unk[i], 'Food code': '', Qty: 1, Unit: 'Bowl', 'Quantity (grams)': null }));
// a known recipe in a unit that cannot be converted
Object.assign(rowsOf(pids[2])[0], { Recipe_name: 'Toor dal', 'Food code': 'R0001', Qty: 2, Unit: 'Spoonful-odd', 'Quantity (grams)': null });
const ffq = JSON.parse(JSON.stringify(demo.ffq));
const fr = ffq.records.find((r) => Number(r.Grams_per_day) > 0);
Object.assign(fr, { 'Food Category': 'nonexistent_category', Qno: '99', Food_Name: 'Nonexistent group' });

const ing = processIntake([prep(dr), prep(ffq)], { catalogue: cat, dbIndex: idx, idClean: makeIdCleaner({}) });
const list = missingItems(ing).filter((x) => !okBefore.some((o) => o.name === x.name && o.unit === x.unit && o.instrument === x.instrument));
const halwa = list.filter((x) => /mystery halwa/i.test(x.name));
if (halwa.length !== 1) fail(`unknown recipe listed ${halwa.length} times (should be once): ${JSON.stringify(list)}`);
if (halwa[0].rows !== 3 || halwa[0].participants !== 2) fail(`counts ${halwa[0].rows} rows / ${halwa[0].participants} participants`);
if (!/not found/i.test(halwa[0].reason)) fail(`reason ${halwa[0].reason}`);
const odd = list.find((x) => x.unit === 'Spoonful-odd');
if (!odd || !/grams/i.test(odd.reason)) fail(`unconvertible unit not listed: ${JSON.stringify(list)}`);
const ffqItem = list.find((x) => x.instrument === 'FFQ');
if (!ffqItem || !/FFQ category has no nutrient values/.test(ffqItem.reason)) fail(`FFQ item not listed: ${JSON.stringify(list)}`);
const sh = missingSheet(list);
if (sh.name !== 'Missing_Nutrients' || sh.rows.length !== list.length) fail('sheet');
console.log(`missing items: ok (${list.length} new unique items; ${okBefore.length} in the unchanged demo)`);
