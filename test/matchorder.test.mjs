// Matching order: the code decides when filled in; only an empty code falls back to name (+ unit).
import { SAMPLE_DB } from '../src/demo/sampleRecipeDb.js';
import { normaliseDb, buildDbIndex, resolveItem } from '../src/core/recipedb.js';
import { suggestMapping } from '../src/core/ingest.js';

const fail = (m) => { console.error('FAIL', m); process.exit(1); };
const db = normaliseDb(SAMPLE_DB); const idx = buildDbIndex(db);
const r = (q) => resolveItem(idx, q);
// code wins over a name that points to another item
let x = r({ code: 'R0002', names: ['Vegetable khichdi'], unit: 'Bowl' });
if (!x.item || x.item.code !== 'R0002' || x.how !== 'code') fail(`code first: ${JSON.stringify(x.how)} ${x.item && x.item.code}`);
// empty code: name, and the unit picks between items with the same name
x = r({ code: '', names: ['Toor dal'], unit: 'Tablespoon' });
if (!x.item || x.item.code !== 'R0002') fail(`name + unit (tbsp): ${x.item && x.item.code}`);
x = r({ code: '  ', names: ['toor  DAL'], unit: 'bowl' });
if (!x.item || x.item.code !== 'R0001') fail(`name + unit (bowl): ${x.item && x.item.code}`);
// a code that is not in the database is NOT replaced by a name match
x = r({ code: 'ZZ999', names: ['Toor dal'], unit: 'Bowl' });
if (x.item || !/ZZ999/.test(x.how)) fail(`unknown code fell back to name: ${x.how}`);
// "Recipe code" is recognised as the code column
const m = suggestMapping('dr_items', ['Participant_ID', 'Recipe_name', 'Recipe code', 'Qty', 'Unit'], [{ Participant_ID: 'P1', Recipe_name: 'Toor dal', 'Recipe code': 'R0001', Qty: 1, Unit: 'Bowl' }], db.nutrients);
if (m.codeCol !== 'Recipe code') fail(`code column: ${m.codeCol}`);
console.log('match order: ok (code → name + unit)');
