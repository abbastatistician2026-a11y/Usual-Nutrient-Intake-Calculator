// Step 1 — load data files and the recipe & nutrient database.
import { h, select, toast, badge } from '../dom.js';
import { state, render, go, catalogue, saveLocal } from '../state.js';
import { readTableFile } from '../../io/table.js';
import { loadRecipeDbFile, normaliseDb, buildDbIndex } from '../../core/recipedb.js';
import { detectLayout, suggestMapping } from '../../core/ingest.js';
import { SAMPLE_DB } from '../../demo/sampleRecipeDb.js';
import { makeDemo } from '../../demo/demo.js';

export const ROLES = [
  ['dr_items', '24-h recall — food/recipe items (nutrients calculated)'],
  ['ffq_items', 'FFQ — items (nutrients calculated)'],
  ['wide', 'Nutrient table (one row per participant-day)'],
  ['anthro', 'Anthropometry / participant information'],
  ['ignore', 'Do not use'],
];

let fileSeq = 0;

export function addSheet({ fileName, sheet, columns, records }) {
  const role = detectLayout(columns, records, catalogue());
  const entry = { id: ++fileSeq, fileName, sheet, name: sheet && sheet !== fileName ? `${fileName} › ${sheet}` : fileName, columns, records, role, mapping: null };
  const saved = (state.savedMappings || []).find((m) => m.fileName === fileName && m.sheet === sheet);
  if (saved) { entry.role = saved.role; entry.mapping = saved.mapping; }
  else entry.mapping = suggestMapping(role, columns, records, catalogue());
  state.files.push(entry);
}

export function setRole(f, role) {
  f.role = role;
  f.mapping = role === 'ignore' ? null : suggestMapping(role, f.columns, f.records, catalogue());
  state.ingest = null;
  render();
}

async function onFiles(list) {
  state.busy = 'Reading files…';
  render();
  let n = 0;
  for (const file of list) {
    try {
      const sheets = await readTableFile(file);
      for (const s of sheets) {
        if (!s.records.length) continue;
        addSheet({ fileName: file.name, sheet: sheets.length > 1 ? s.name : file.name, columns: s.columns, records: s.records });
        n++;
      }
    } catch (e) {
      toast(`${file.name}: ${e.message}`, 'error', 8000);
    }
  }
  state.busy = null;
  state.ingest = null;
  if (n) toast(`${n} table(s) loaded. Check the detected type of each one.`, 'ok');
  render();
}

async function onDb(file) {
  try {
    state.db = await loadRecipeDbFile(file);
    state.dbIndex = buildDbIndex(state.db);
    state.ingest = null;
    refreshMappings();
    toast(`Database loaded: ${state.db.foods.length} foods, ${state.db.recipes.length} recipes.`, 'ok');
  } catch (e) {
    toast(e.message, 'error', 9000);
  }
  render();
}

function refreshMappings() {
  // nutrient catalogue may have changed: re-detect nutrient columns of wide tables
  for (const f of state.files) {
    if (f.role === 'wide') f.mapping = suggestMapping('wide', f.columns, f.records, catalogue());
  }
}

export function loadDemo() {
  state.db = normaliseDb(SAMPLE_DB, 'Sample recipe database (synthetic)');
  state.dbIndex = buildDbIndex(state.db);
  state.files = [];
  const demo = makeDemo({});
  for (const t of [demo.dr, demo.ffq, demo.anthro]) addSheet({ fileName: `${t.name}.xlsx`, sheet: `${t.name}.xlsx`, columns: t.columns, records: t.records });
  state.settings.design = 'dr_ffq';
  state.ingest = null;
  state.results = null;
  toast('Demo data loaded (simulated children 24–35 months: one 24-h recall + FFQ, with anthropometry).', 'ok', 6000);
  render();
}

export function viewData() {
  const s = state.settings;
  const fileInput = h('input', { type: 'file', multiple: true, accept: '.xlsx,.xlsm,.csv,.tsv,.txt', hidden: true, onchange: (e) => onFiles([...e.target.files]) });
  const dbInput = h('input', { type: 'file', accept: '.html,.htm,.json,.xlsx', hidden: true, onchange: (e) => e.target.files[0] && onDb(e.target.files[0]) });
  const drop = h('div', {
    class: 'dropzone', tabindex: 0, role: 'button',
    onclick: () => fileInput.click(),
    onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); } },
    ondragover: (e) => { e.preventDefault(); e.currentTarget.classList.add('over'); },
    ondragleave: (e) => e.currentTarget.classList.remove('over'),
    ondrop: (e) => { e.preventDefault(); e.currentTarget.classList.remove('over'); onFiles([...e.dataTransfer.files]); },
  }, h('strong', null, 'Drop Excel or CSV files here'), h('span', null, ' or click to choose. Every sheet of a workbook is read.'));

  const db = state.db;
  const groups = db ? [...new Set(db.foods.filter((f) => /ifct/i.test(f.Source || '')).map((f) => f.Food_category))].filter(Boolean) : [];
  return h('div', { class: 'view' },
    h('h1', null, 'Step 1 · Load your data'),
    h('p', { class: 'lead' }, 'Everything runs inside this page on your computer. No data is uploaded or sent anywhere, and no internet connection is needed.'),
    h('section', { class: 'card' },
      h('h2', null, 'Study design'),
      h('div', { class: 'choice-row' },
        choice('dr_ffq', 'One 24-h recall + FFQ', 'Each participant has one 24-h dietary recall (DR) and a food frequency questionnaire converted to a daily intake. The FFQ values are used only to estimate the within-person variance; usual intake is predicted from the DR value.'),
        choice('multi_dr', 'Repeated 24-h recalls', 'Two or more 24-h recalls for at least some participants (NCI / NRC–ISU approach). All recall days are used for the model and for each participant\'s prediction.'))),
    h('section', { class: 'card' },
      h('h2', null, 'Recipe & nutrient database ', db ? badge('loaded', 'ok') : badge('optional', '')),
      h('p', { class: 'muted' }, 'Needed when your recall or FFQ data list foods and recipes (food code + grams or quantity + unit) instead of nutrient values. Load the Recipe DB .html file (with data saved inside), its .json backup, or its Excel export.'),
      db ? h('div', { class: 'stats-row' },
        stat(db.foods.length, 'foods'), stat(db.foods.filter((f) => /ifct/i.test(f.Source || '')).length, 'IFCT foods'), stat(groups.length, 'IFCT food groups'),
        stat(db.recipes.length, 'recipes'), stat(db.nutrients.length, 'nutrients'), stat(db.ffqCat.length, 'FFQ categories with nutrients')) : null,
      db ? h('p', { class: 'small muted' }, `Source: ${db.sourceName || db.meta?.title || ''}`) : null,
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn', onclick: () => dbInput.click() }, db ? 'Load a different database…' : 'Load database file…'),
        h('button', { class: 'btn ghost', onclick: () => { state.db = normaliseDb(SAMPLE_DB, 'Sample recipe database (synthetic)'); state.dbIndex = buildDbIndex(state.db); refreshMappings(); render(); } }, 'Use the sample database'),
        dbInput)),
    h('section', { class: 'card' },
      h('h2', null, 'Dietary data and anthropometry'),
      h('p', { class: 'muted' }, 'Add your 24-h recall file(s), FFQ file(s) and (optionally) an anthropometry file. Supported layouts: a nutrient table (one row per participant-day, e.g. with a "Recall" column where 1 = DR and 2 = FFQ), item-level 24-h recalls (Participant_ID, DR_ID, Food code, Quantity (grams) or Qty + Unit, …) and item-level FFQs (Participant_ID, Qno, Food Category, Grams_per_day or frequency × quantity × unit, …).'),
      drop, fileInput,
      state.files.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'data' },
        h('thead', null, h('tr', null, h('th', null, 'Table'), h('th', { class: 'num' }, 'Rows'), h('th', { class: 'num' }, 'Columns'), h('th', null, 'Use as'), h('th', null, ''))),
        h('tbody', null, state.files.map((f) => h('tr', null,
          h('td', null, f.name),
          h('td', { class: 'num' }, f.records.length),
          h('td', { class: 'num', title: f.columns.join(', ') }, f.columns.length),
          h('td', null, select(ROLES, f.role, (v) => setRole(f, v), { 'aria-label': `Type of ${f.name}` })),
          h('td', null, h('button', { class: 'btn small ghost', onclick: () => { state.files = state.files.filter((x) => x !== f); state.ingest = null; render(); } }, 'Remove'))))))) : null,
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn ghost', onclick: loadDemo }, 'Load demo data'))),
    h('section', { class: 'card' },
      h('h2', null, 'Participant ID matching'),
      h('p', { class: 'muted' }, 'IDs are compared after trimming and converting to upper case, so they match across files.'),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: state.options.idReplaceO, onchange: (e) => { state.options.idReplaceO = e.target.checked; state.ingest = null; saveLocal(); } }),
        ' Treat the letter O as the digit 0 in IDs (as in the original R script; the check step warns if this makes two different IDs identical)'),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: state.options.idStripSpaces, onchange: (e) => { state.options.idStripSpaces = e.target.checked; state.ingest = null; saveLocal(); } }), ' Remove spaces inside IDs')),
    h('div', { class: 'btn-row end' },
      h('button', { class: 'btn primary', disabled: !state.files.some((f) => ['dr_items', 'wide'].includes(f.role)), onclick: () => go('columns') }, 'Next: check columns →')));

  function choice(value, title, text) {
    return h('label', { class: `choice ${s.design === value ? 'on' : ''}` },
      h('input', { type: 'radio', name: 'design', checked: s.design === value, onchange: () => { s.design = value; state.ingest = null; state.results = null; saveLocal(); render(); } }),
      h('strong', null, title), h('span', null, text));
  }
}

function stat(v, label) {
  return h('div', { class: 'stat' }, h('b', null, String(v)), h('span', null, label));
}
