// Household units: a Bowl portion (or the item's own bowl/spoon unit) also gives Teaspoon, Tablespoon and Glass.
import { SAMPLE_DB } from '../src/demo/sampleRecipeDb.js';
import { normaliseDb, buildDbIndex, toGrams } from '../src/core/recipedb.js';

const fail = (m) => { console.error('FAIL', m); process.exit(1); };
const raw = JSON.parse(JSON.stringify(SAMPLE_DB));
raw.portions = [...(raw.portions || []), { Item_ID: 'H001', Unit: 'Bowl', Grams: 130 }, { Item_ID: 'H001', Unit: 'Numbers', Grams: 1.2 }];
const idx = buildDbIndex(normaliseDb(raw));
const item = idx.items.get('H001');
const g = (amt, unit) => toGrams(idx, item, amt, unit).grams;
const near = (a, b) => a !== null && Math.abs(a - b) < 1e-9;
if (!near(g(1, 'Bowl'), 130)) fail(`bowl ${g(1, 'Bowl')}`);
if (!near(g(2, 'Teaspoon'), 2 * 130 * 0.025)) fail(`teaspoon ${g(2, 'Teaspoon')}`);
if (!near(g(1, 'tbsp'), 130 * 0.075)) fail(`tablespoon ${g(1, 'tbsp')}`);
if (!near(g(1, 'Glass'), 130 * 0.6)) fail(`glass ${g(1, 'Glass')}`);
if (!near(g(10, 'Numbers'), 12)) fail(`numbers ${g(10, 'Numbers')}`);
// a recipe measured in Bowl still converts to spoons from its own unit
const dal = idx.items.get('R0001');
const bowl = toGrams(idx, dal, 1, 'Bowl').grams, tsp = toGrams(idx, dal, 1, 'Teaspoon').grams;
if (!(bowl > 0) || !near(tsp, bowl * 0.025)) fail(`recipe tsp ${tsp} vs bowl ${bowl}`);
// count units without a portion are not guessed
if (toGrams(idx, item, 1, 'Packets').grams !== null) fail('packets guessed');
console.log('units: ok (Bowl portion → Teaspoon / Tablespoon / Glass)');
