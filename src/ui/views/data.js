// Step 1 — study design, recipe & nutrient database, data files. File types and columns are
// detected automatically and the data are processed as soon as everything needed is known.
import { h, select, toast, badge, fmtNum } from '../dom.js';
import { state, render, go, catalogue, saveLocal, nutrientInfo, settingsChanged } from '../state.js';
import { readTableFile, str, matchKey as matchKeyUI } from '../../io/table.js';
import { loadRecipeDbFile, normaliseDb, buildDbIndex } from '../../core/recipedb.js';
import { detectLayout, isRecognisedSheet, suggestMapping, processIntake, processAnthro, finaliseAges, makeIdCleaner, ffqCategoryMatches, FFQ_NO_MATCH, columnValues, autoExcludeValues, filterableColumns, BLANK_VALUE } from '../../core/ingest.js';
import { SAMPLE_DB } from '../../demo/sampleRecipeDb.js';
import { makeDemo } from '../../demo/demo.js';
import { page, card, callout, modal } from '../layout.js';
import { quickRun } from './model.js';

export const ROLES = [
  ['dr_items', '24-h recall — food / recipe items'],
  ['ffq_items', 'FFQ — food items'],
  ['wide', 'Nutrient table (one row per participant-day)'],
  ['anthro', 'Participant information / anthropometry'],
  ['ignore', 'Do not use'],
];
const SHORT = { dr_items: 'DR', ffq_items: 'FFQ', wide: 'NUT', anthro: 'INFO', ignore: '—' };

const FIELDS = {
  common: [['idCol', 'Participant ID', true], ['sexCol', 'Sex / gender'], ['ageMonthsCol', 'Age in months'], ['ageDaysCol', 'Age in days']],
  dr_items: [
    ['recipeIdCol', 'Recipe entry ID (DR_ID)', false, 'Rows of a participant with the same value are one recipe: only the first row is counted (no double counting).'],
    ['dayCol', 'Recall (day) identifier', false, 'e.g. Recall_no. Different values for one participant are different recall days.'],
    ['codeCol', 'Food / recipe code', false, 'Matched to Food_code or Recipe_ID in the database.'],
    ['nameCol', 'Food / recipe name', false, 'Used when the code is blank or unknown (names and aliases).'],
    ['otherNameCol', '"Other" item name', false, 'Name typed when the item was "Other".'],
    ['gramsCol', 'Quantity in grams', false, 'Used first when filled.'],
    ['qtyCol', 'Quantity (number of units)', false, 'Converted to grams with the unit and the database portions.'],
    ['unitCol', 'Unit'], ['mealCol', 'Meal type'],
  ],
  ffq_items: [
    ['qnoCol', 'Question number (Qno)'], ['nameCol', 'Food / FFQ group name'],
    ['catCol', 'Food category', false, 'FFQ food group; matched to the database FFQ category nutrients (per 1 g).'],
    ['gramsDayCol', 'Grams per day', false, 'Used first when filled.'], ['perDayCol', 'Frequency per day'],
    ['freqCol', 'Frequency (text)', false, 'Converted with the FFQ frequencies table when frequency per day is blank.'],
    ['qtyCol', 'Quantity'], ['unitCol', 'Unit'], ['gpuCol', 'Grams per unit'], ['notConsumedCol', 'Not consumed (1/yes)'], ['responseCol', 'Response (yes/no)'],
  ],
  anthro: [['weightCol', 'Weight (kg)'], ['heightCol', 'Length / height (cm)'], ['ageYearsCol', 'Age in years'], ['whzCol', 'WHZ']],
  wide: [],
};

let fileSeq = 0;

const sheetLabel = (fileName, sheet) => (sheet && sheet !== fileName ? `${fileName} › ${sheet}` : fileName);

export function addSheet({ fileName, sheet, columns, records, workbook = null, role: chosenRole = null }) {
  const role = chosenRole || detectLayout(columns, records, catalogue());
  const entry = { id: ++fileSeq, fileName, sheet, name: sheetLabel(fileName, sheet), columns, records, role, mapping: null, workbook };
  const saved = (state.savedMappings || []).find((m) => m.fileName === fileName && m.sheet === sheet);
  if (saved && (!chosenRole || chosenRole === saved.role)) { entry.role = saved.role; entry.mapping = saved.mapping; } else entry.mapping = suggestMapping(role, columns, records, catalogue());
  state.files.push(entry);
  return entry;
}

/** Switch a file entry to another sheet of the same workbook (type and columns are detected again). */
export function setSheet(f, sheetName) {
  const sh = f.workbook && f.workbook.find((x) => x.name === sheetName);
  if (!sh) return;
  Object.assign(f, { sheet: sh.name, name: sheetLabel(f.fileName, sh.name), columns: sh.columns, records: sh.records });
  f.role = detectLayout(sh.columns, sh.records, catalogue());
  f.mapping = suggestMapping(f.role, sh.columns, sh.records, catalogue());
  dataChanged();
  render();
}

function addAnotherSheet(f) {
  const used = new Set(state.files.filter((x) => x.workbook === f.workbook).map((x) => x.sheet));
  const sh = f.workbook.find((x) => !used.has(x.name)) || f.workbook[0];
  addSheet({ fileName: f.fileName, sheet: sh.name, columns: sh.columns, records: sh.records, workbook: f.workbook });
  state.openFile = null;
  dataChanged();
  render();
}

function dataChanged() {
  state.results = null; state.table = null; state.approved = false; state.resultsStale = false;
  state.fg.results = null; state.fg.ffqMap = null; state.fg.ffqAuto = null; state.fg.mapReviewed = false; state.fg.selected = null;
  autoProcess();
}

export function setRole(f, role) {
  f.role = role;
  f.mapping = role === 'ignore' ? null : suggestMapping(role, f.columns, f.records, catalogue());
  dataChanged();
  render();
}

/** What is still missing before a file can be used (empty = ready). */
export function missingFor(f) {
  const m = f.mapping || {};
  const miss = [];
  if (f.role === 'ignore') return miss;
  if (!m.idCol) miss.push('participant ID column');
  if (f.role === 'dr_items') {
    if (!m.codeCol && !m.nameCol) miss.push('food code or name column');
    if (!m.gramsCol && !m.qtyCol) miss.push('grams or quantity column');
    if (!state.dbIndex) miss.push('the recipe & nutrient database');
  }
  if (f.role === 'ffq_items') {
    if (!m.gramsDayCol && !m.perDayCol && !m.freqCol) miss.push('grams per day or frequency column');
    if (!state.dbIndex) miss.push('the recipe & nutrient database');
  }
  if (f.role === 'wide' && !Object.keys(m.nutrientMap || {}).length) miss.push('at least one nutrient column');
  return miss;
}

/** Detected columns shown as chips. */
function detectionChips(f) {
  const m = f.mapping || {};
  const chip = (label, col) => h('span', { class: `chip static ${col ? '' : 'missing'}` }, h('span', { class: 'k' }, `${label}:`), col || 'not found');
  const out = [chip('ID', m.idCol)];
  if (f.role === 'dr_items') out.push(m.recipeIdCol ? chip('Recipe ID (counted once)', m.recipeIdCol) : null, chip('Recall day', m.dayCol), chip('Food code', m.codeCol || m.nameCol), chip('Amount', m.gramsCol || (m.qtyCol && `${m.qtyCol} × ${m.unitCol || 'unit'}`)));
  if (f.role === 'ffq_items') out.push(chip('Food group', m.catCol || m.qnoCol), chip('Amount/day', m.gramsDayCol || [m.perDayCol || m.freqCol, m.qtyCol].filter(Boolean).join(' × ')));
  if (f.role === 'wide') {
    out.push(chip('Recall / instrument', m.recallCol));
    out.push(h('span', { class: 'chip static on' }, `${Object.keys(m.nutrientMap || {}).length} nutrient columns`));
  }
  if (f.role === 'anthro') out.push(chip('Weight', m.weightCol), chip('Height', m.heightCol));
  if (f.role !== 'ignore') { if (m.sexCol) out.push(chip('Sex', m.sexCol)); if (m.ageMonthsCol || m.ageDaysCol) out.push(chip('Age', m.ageMonthsCol || m.ageDaysCol)); }
  return out;
}

async function onFiles(list) {
  state.busy = 'Reading files…';
  render();
  let n = 0;
  for (const file of list) {
    try {
      const all = await readTableFile(file);
      const sheets = all.filter((x) => x.records.length);
      if (!sheets.length) { toast(`${file.name}: no rows of data found. Put the column names in the first row, with one row per record below.`, 'warn', 8000); continue; }
      const isWorkbook = /\.xls[xm]$/i.test(file.name);
      if (all.length === 1) {
        addSheet({ fileName: file.name, sheet: isWorkbook ? all[0].name : file.name, columns: sheets[0].columns, records: sheets[0].records, workbook: isWorkbook ? sheets : null });
        if (isWorkbook) toast(`${file.name} has only one sheet ("${all[0].name}"), so it was loaded directly.`, 'info', 7000);
        n++; continue;
      }
      // a workbook: the user chooses the sheet(s) in a dialog; recognised (or previously used) sheets are pre-ticked
      const saved = (state.savedMappings || []).filter((m) => m.fileName === file.name);
      const pre = saved.length ? new Set(saved.map((m) => m.sheet)) : new Set(sheets.filter((x) => isRecognisedSheet(x.columns, x.records, catalogue())).map((x) => x.name));
      state.sheetQueue = state.sheetQueue || [];
      if (!sheets.some((x) => pre.has(x.name)) && sheets.length === 1) pre.add(sheets[0].name);
      state.sheetQueue.push({
        fileName: file.name, sheets, all,
        choice: all.map((x) => ({ name: x.name, empty: !x.records.length, use: !!x.records.length && pre.has(x.name), role: (saved.find((m) => m.sheet === x.name) || {}).role || detectLayout(x.columns, x.records, catalogue()) })),
      });
    } catch (e) { toast(`${file.name}: ${e.message}`, 'error', 12000); }
  }
  state.busy = null;
  if (n) { toast(`${n} table(s) read. Types and columns were detected automatically.`, 'ok'); dataChanged(); }
  render();
}

/** Import the sheets ticked in the sheet dialog for the first workbook in the queue. */
function importChosenSheets() {
  const q = state.sheetQueue.shift();
  const chosen = q.choice.filter((c) => c.use);
  for (const c of chosen) {
    const sh = q.sheets.find((x) => x.name === c.name);
    addSheet({ fileName: q.fileName, sheet: sh.name, columns: sh.columns, records: sh.records, workbook: q.sheets, role: c.role });
  }
  if (chosen.length) { toast(`${q.fileName}: ${chosen.map((c) => `"${c.name}"`).join(', ')} imported.`, 'ok'); dataChanged(); }
  render();
}

function sheetDialog() {
  const q = state.sheetQueue && state.sheetQueue[0];
  if (!q) return null;
  const n = q.choice.filter((c) => c.use).length;
  const close = () => { state.sheetQueue.shift(); render(); };
  return h('div', { class: 'modal-backdrop', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'sheet-dlg-title', onkeydown: (e) => { if (e.key === 'Escape') close(); } },
    h('div', { class: 'modal' },
      h('h2', { id: 'sheet-dlg-title' }, 'Choose sheet(s) to import'),
      h('p', { class: 'muted' }, h('b', null, q.fileName), ` has ${q.all.length} sheets. Tick the sheet(s) to use and say what each one contains. Sheets that look like data are pre-ticked.`),
      h('div', { class: 'table-wrap' }, h('table', { class: 'data' },
        h('thead', null, h('tr', null, h('th', null, 'Use'), h('th', null, 'Sheet'), h('th', { class: 'num' }, 'Rows'), h('th', null, 'First columns'), h('th', null, 'Contains'))),
        h('tbody', null, q.choice.map((c) => {
          const sh = q.all.find((x) => x.name === c.name);
          if (c.empty) return h('tr', { class: 'muted' }, h('td', null, h('input', { type: 'checkbox', disabled: true, 'aria-label': `Sheet ${c.name} has no data rows` })), h('td', null, c.name), h('td', { class: 'num' }, '0'), h('td', { class: 'small muted', colspan: 2 }, sh.columns.length ? `Header only: ${sh.columns.slice(0, 5).join(', ')}` : 'Empty sheet'));
          return h('tr', { class: c.use ? 'selected' : '' },
            h('td', null, h('input', { type: 'checkbox', checked: c.use, 'aria-label': `Use sheet ${c.name}`, onchange: (e) => { c.use = e.target.checked; render(); } })),
            h('td', null, h('b', null, c.name)),
            h('td', { class: 'num' }, fmtNum(sh.records.length, 0)),
            h('td', { class: 'small muted' }, sh.columns.slice(0, 5).join(', ') + (sh.columns.length > 5 ? ` … (${sh.columns.length})` : '')),
            h('td', null, select(ROLES.filter((r) => r[0] !== 'ignore'), c.role, (v) => { c.role = v; c.use = true; render(); }, { 'aria-label': `Contents of sheet ${c.name}` })));
        })))),
      h('div', { class: 'btn-row end' },
        h('button', { class: 'btn ghost', onclick: close }, 'Cancel'),
        h('button', { class: 'btn primary', disabled: !n, onclick: importChosenSheets }, n ? `Import ${n} sheet${n > 1 ? 's' : ''}` : 'Tick a sheet'))));
}

async function onDb(file) {
  try {
    state.db = await loadRecipeDbFile(file);
    state.dbIndex = buildDbIndex(state.db);
    for (const f of state.files) if (f.role === 'wide') f.mapping = suggestMapping('wide', f.columns, f.records, catalogue());
    toast(`Database loaded: ${state.db.foods.length} foods, ${state.db.recipes.length} recipes.`, 'ok');
    dataChanged();
  } catch (e) { toast(`${file.name}: ${e.message}`, 'error', 12000); }
  render();
}

function useSampleDb() {
  state.db = normaliseDb(SAMPLE_DB, 'Sample recipe database (synthetic)');
  state.dbIndex = buildDbIndex(state.db);
  dataChanged();
  render();
}

export function loadDemo() {
  state.db = normaliseDb(SAMPLE_DB, 'Sample recipe database (synthetic)');
  state.dbIndex = buildDbIndex(state.db);
  state.files = [];
  const demo = makeDemo({});
  for (const t of [demo.dr, demo.ffq, demo.anthro]) addSheet({ fileName: `${t.name}.xlsx`, sheet: `${t.name}.xlsx`, columns: t.columns, records: t.records }).demo = true; // the demo goes straight on: no pop-ups to answer first
  state.settings.design = 'dr_ffq';
  dataChanged();
  toast('Demo data loaded: 160 simulated children with one 24-h recall, an FFQ and anthropometry.', 'ok', 6000);
  go('data');
}

/** Process the files into person-day observations whenever everything needed is available. */
export function autoProcess() {
  state.ingest = null;
  state.ingestError = null;
  const files = state.files.filter((f) => f.role !== 'ignore');
  if (!files.some((f) => ['dr_items', 'wide'].includes(f.role))) return;
  if (files.some((f) => missingFor(f).length)) return;
  try {
    const raw = new Map();
    const cleaner = makeIdCleaner(state.options);
    const idClean = (v) => {
      const c = cleaner(v);
      const r = str(v).toUpperCase().replace(/\s+/g, '');
      if (c) { if (!raw.has(c)) raw.set(c, new Set()); raw.get(c).add(r); }
      return c;
    };
    const intake = files.filter((f) => ['dr_items', 'ffq_items', 'wide'].includes(f.role)).map((f) => ({ ...f, mapping: { ...f.mapping, layout: f.role } }));
    const ing = processIntake(intake, { catalogue: catalogue(), dbIndex: state.dbIndex, idClean, ffqCatMap: state.ffqCatMap });
    const anthroReports = [];
    for (const f of files.filter((x) => x.role === 'anthro')) {
      const used = new Set(Object.values(f.mapping).filter((v) => typeof v === 'string'));
      const rep = processAnthro({ ...f, mapping: { ...f.mapping, extraCols: f.columns.filter((c) => !used.has(c)) } }, idClean, ing.people);
      anthroReports.push({ file: f.name, ...rep });
      if (rep.unmatched.length) ing.issues.push({ file: f.name, severity: 'Info', issue: 'Participant-information IDs without dietary data', detail: `${rep.unmatched.length}: ${rep.unmatched.slice(0, 15).join(', ')}${rep.unmatched.length > 15 ? ' …' : ''}` });
    }
    finaliseAges(ing.people);
    const collisions = [...raw.entries()].filter(([, s]) => s.size > 1);
    if (collisions.length) {
      ing.issues.unshift({ file: 'All files', severity: 'Warning', issue: 'Different raw IDs became the same after cleaning', detail: collisions.slice(0, 10).map(([c, s]) => `${[...s].join(' / ')} → ${c}`).join('; ') + (state.options.idReplaceO ? ' — consider switching off "Treat the letter O as 0".' : '') });
    }
    ing.nutrientsPresent = catalogue().map((n) => n.key).filter((k) => ing.observations.some((o) => Number.isFinite(o.values[k])));
    ing.anthroReports = anthroReports;
    const dr = ing.observations.filter((o) => o.instrument === 'DR');
    const drPids = new Set(dr.map((o) => o.pid));
    const ffqPids = new Set(ing.observations.filter((o) => o.instrument === 'FFQ').map((o) => o.pid));
    const perPid = new Map();
    for (const o of dr) perPid.set(o.pid, (perPid.get(o.pid) || 0) + 1);
    ing.counts = {
      participants: drPids.size, drDays: dr.length, ffq: ffqPids.size,
      both: [...drPids].filter((p) => ffqPids.has(p)).length, repeat: [...perPid.values()].filter((v) => v >= 2).length,
      anthro: [...ing.people.values()].filter((p) => p.weightKg != null).length,
    };
    // suggest the design from the data when it is clearly the other one
    if (state.settings.design === 'dr_ffq' && ing.counts.both === 0 && ing.counts.repeat > 0) { state.settings.design = 'multi_dr'; toast('No FFQ found but repeated recalls are present: the design was set to "Repeated 24-h recalls".', 'info', 7000); }
    state.ingest = ing;
    // show the FFQ category matching window once for every new set of FFQ files / database
    // show the 24-h recall row selection (meals only …) once for every new set of recall files, before anything else
    const drFiles = state.files.filter((f) => f.role === 'dr_items' && f.mapping);
    const drSig = drFiles.length ? drFiles.map((f) => f.id).join('|') : null;
    if (drSig && drSig !== state.drFilterSig) { state.drFilterSig = drSig; state.drFilterOpen = !drFiles.every((f) => f.demo); }
    const ffqFiles = state.files.filter((f) => f.role === 'ffq_items');
    const sig = ffqFiles.length && state.dbIndex ? `${ffqFiles.map((f) => `${f.id}:${f.mapping.catCol}:${f.mapping.nameCol}:${f.mapping.qnoCol}`).join('|')}#${state.db.foods.length}/${(state.db.ffqCat || []).length}` : null;
    if (sig && sig !== state.ffqMatchSig) { state.ffqMatchSig = sig; state.ffqMatchOpen = !ffqFiles.every((f) => f.demo); }
    const prev = state.selectedNutrients;
    state.selectedNutrients = new Set(ing.nutrientsPresent.filter((k) => !prev || prev.has(k) || !prev.size));
    if (!state.selectedNutrients.size) state.selectedNutrients = new Set(ing.nutrientsPresent);
  } catch (e) {
    state.ingestError = e.message;
    console.error(e);
  }
}

export function viewData() {
  const s = state.settings;
  const ing = state.ingest;
  const filesUsed = state.files.filter((f) => f.role !== 'ignore');
  const needsDb = state.files.some((f) => ['dr_items', 'ffq_items'].includes(f.role));
  const designTile = (value, icon, title, text) => h('button', {
    class: `tile ${s.design === value ? 'on' : ''}`, 'aria-pressed': s.design === value,
    onclick: () => { if (s.design !== value) { s.design = value; settingsChanged(); autoProcess(); render(); } },
  }, h('span', { class: 'ico', 'aria-hidden': 'true' }, icon), h('div', null, h('b', null, title), h('span', null, text)), s.design === value ? h('span', { class: 'tick' }, '✓') : null);

  const fileInput = h('input', { type: 'file', multiple: true, accept: '.xlsx,.xlsm,.csv,.tsv,.txt', hidden: true, onchange: (e) => { const fl = [...e.target.files]; e.target.value = ''; onFiles(fl); } });
  const dbInput = h('input', { type: 'file', accept: '.html,.htm,.json,.xlsx', hidden: true, onchange: (e) => e.target.files[0] && onDb(e.target.files[0]) });
  const drop = h('div', {
    class: 'dropzone', tabindex: 0, role: 'button', 'aria-label': 'Choose data files',
    onclick: () => fileInput.click(), onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); } },
    ondragover: (e) => { e.preventDefault(); e.currentTarget.classList.add('over'); },
    ondragleave: (e) => e.currentTarget.classList.remove('over'),
    ondrop: (e) => { e.preventDefault(); e.currentTarget.classList.remove('over'); onFiles([...e.dataTransfer.files]); },
  }, h('div', { class: 'big-ico' }, '⬆'), h('p', null, h('b', null, 'Drop Excel or CSV files here'), ' or click to choose'), h('p', { class: 'small muted' }, 'For a workbook with several sheets you choose the sheet(s) to import; later you can switch with each file\'s "Sheet" box.'), fileInput);

  const db = state.db;
  const dbStats = db ? [
    [db.foods.length, 'foods'], [db.foods.filter((f) => /ifct/i.test(f.Source || '')).length, 'IFCT foods'],
    [db.recipes.length, 'recipes'], [db.nutrients.length, 'nutrients'], [(db.ffqCat || []).length, 'FFQ categories'],
  ] : [];

  return page({
    eyebrow: 'Step 1', title: 'Load your data',
    sub: 'Choose the study design, add the recipe database if your files list foods, and drop your files. Types and columns are recognised automatically — open a file to check or change them.',
    actions: !state.files.length ? h('button', { class: 'btn accent', onclick: loadDemo }, '✦ Try with demo data') : null,
    next: { label: 'Data check', go: 'check', disabled: !ing },
    hint: ing ? 'Data processed.' : filesUsed.length ? 'Complete the items marked in red.' : '',
  },
  ing ? h('section', { class: 'card quick' },
    h('div', null, h('b', null, 'Your data are ready.'), h('p', { class: 'small muted' }, 'Calculate now with the recommended settings, or go step by step with "Data check".')),
    h('button', { class: 'btn accent big', onclick: quickRun }, '⚡ Calculate and show dashboard')) : null,
  card({ title: 'Study design', num: 1, lead: 'How was intake measured? This decides how the within-person variance is estimated.' },
    h('div', { class: 'tiles' },
      designTile('dr_ffq', '◐', 'One 24-h recall + FFQ', 'Each participant has one 24-h recall and an FFQ converted to a daily intake. The FFQ is used only to estimate the within-person variance; usual intake is predicted from the 24-h recall.'),
      designTile('multi_dr', '◑', 'Repeated 24-h recalls', 'Two or more recalls for at least part of the sample (NCI / NRC–ISU approach). All recall days are used for the model and the prediction.'))),
  card({
    title: 'Recipe & nutrient database', num: 2,
    lead: 'Needed when your files list foods and recipes (code + grams, or quantity + unit). Not needed for a table that already has nutrient values.',
    actions: [db ? badge('loaded', 'ok') : needsDb ? badge('needed', 'bad') : badge('optional', '')],
  },
  db ? h('div', null, h('div', { class: 'chips' }, dbStats.map(([v, l]) => h('span', { class: 'chip static on' }, h('b', null, fmtNum(v, 0)), ` ${l}`))), h('p', { class: 'small muted' }, `Source: ${db.meta && db.meta.source ? db.meta.source : db.sourceName || 'loaded file'}`),
    /\.html?$/i.test(db.sourceName || '') ? h('p', { class: 'small warn-row', style: 'padding:6px 8px;border-radius:6px' },
      h('b', null, 'Check the date: '), `this is the data saved inside the file${db.meta && db.meta.updatedAt ? ` (last changed ${new Date(db.meta.updatedAt).toLocaleString()})` : ''}. `,
      'Changes made in the Recipe DB app after that are kept in the app until you use "Save a copy". For the latest data, use "Export everything (.xlsx)" in the Recipe DB app and load that Excel file here.') : null,
    (db.ffqCat || []).length ? h('details', null, h('summary', null, `FFQ categories with nutrient values (${db.ffqCat.length})`),
      h('p', { class: 'small' }, db.ffqCat.map((c) => String(c.Food_Category || '')).filter(Boolean).sort((x, y) => x.localeCompare(y)).join(' · '))) : null) : null,
  h('div', { class: 'btn-row' },
    h('button', { class: `btn ${db ? '' : 'primary'}`, onclick: () => dbInput.click() }, db ? 'Load a different database…' : 'Load database file (.html / .json / .xlsx)…'),
    h('button', { class: 'btn ghost', onclick: useSampleDb }, 'Use the sample database'), dbInput)),
  card({ title: 'Data files', num: 3, lead: 'Add the 24-h recall file(s), the FFQ file and, optionally, a participant information / anthropometry file.' },
    drop,
    state.files.map(fileRow),
    state.files.length ? h('details', null, h('summary', null, 'Participant ID matching options'),
      h('div', { class: 'details-body' },
        h('p', { class: 'small muted' }, 'IDs are compared after trimming and converting to upper case, so the same participant is matched across files.'),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: state.options.idReplaceO, onchange: (e) => { state.options.idReplaceO = e.target.checked; saveLocal(); dataChanged(); render(); } }), 'Treat the letter O as the digit 0 (as in the original R script; a warning appears if two IDs become identical)'),
        h('br'),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: state.options.idStripSpaces, onchange: (e) => { state.options.idStripSpaces = e.target.checked; saveLocal(); dataChanged(); render(); } }), 'Remove spaces inside IDs'))) : null),
  state.ingestError ? callout('error', `The data could not be processed: ${state.ingestError}`) : null,
  ing ? readyBar(ing) : null,
  sheetDialog(),
  state.drFilterOpen ? drFilterWindow() : state.ffqMatchOpen ? ffqMatchWindow() : null);
}

function readyBar(ing) {
  const c = ing.counts;
  const fact = (v, l) => h('div', null, h('b', null, fmtNum(v, 0)), h('span', null, l));
  return h('div', { class: 'ready-bar', role: 'status' },
    h('div', { style: { fontSize: '24px' } }, '✓'),
    h('div', { class: 'facts' }, fact(c.participants, 'participants'), fact(c.drDays, '24-h recall days'), fact(c.ffq, 'with FFQ'), fact(c.repeat, 'with 2+ recalls'), fact(ing.nutrientsPresent.length, 'nutrients'), fact(ing.issues.length, 'notes to review')),
    state.files.some((f) => f.role === 'dr_items') ? h('button', { class: 'btn ghost on-dark', onclick: () => { state.drFilterOpen = true; render(); } }, 'Recall rows used') : null,
    state.files.some((f) => f.role === 'ffq_items') && state.dbIndex ? h('button', { class: 'btn ghost on-dark', onclick: () => { state.ffqMatchOpen = true; render(); } }, 'FFQ matching') : null,
    h('button', { class: 'btn', onclick: () => go('check') }, 'Continue →'));
}

function fileRow(f) {
  const miss = missingFor(f);
  const open = state.openFile === f.id;
  return h('div', { class: 'file-row' },
    h('div', { class: 'file-main' },
      h('div', { class: `file-ico ${f.role}` }, SHORT[f.role]),
      h('div', { class: 'file-name' }, h('b', { title: f.name }, f.fileName), h('div', { class: 'small muted' }, `${f.workbook ? `Sheet “${f.sheet}” · ` : ''}${fmtNum(f.records.length, 0)} rows · ${f.columns.length} columns`)),
      f.workbook ? h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Sheet'),
        select(f.workbook.map((x) => [x.name, `${x.name} (${x.records.length} rows)`]), f.sheet, (v) => setSheet(f, v), { 'aria-label': `Sheet of ${f.fileName}`, disabled: f.workbook.length < 2, title: f.workbook.length < 2 ? 'This workbook has only one sheet with data' : 'Choose the sheet to use' })) : h('div'),
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Detected as'), select(ROLES, f.role, (v) => setRole(f, v))),
      h('div', { class: 'row-inline', style: { margin: 0 } },
        f.role === 'ignore' ? badge('not used', '') : miss.length ? badge('needs attention', 'bad') : badge('ready', 'ok'),
        h('button', { class: 'btn small', 'aria-expanded': open, onclick: () => { state.openFile = open ? null : f.id; render(); } }, open ? 'Close' : 'Review columns'),
        f.role === 'dr_items' && f.mapping ? h('button', { class: 'btn small', onclick: () => { state.drFilterOpen = true; render(); } }, f.mapping.filterCol ? `Rows used: ${usedLabel(f)}` : 'Rows used') : null,
        f.role === 'ffq_items' && state.dbIndex && !missingFor(f).length ? h('button', { class: 'btn small', onclick: () => { state.ffqMatchOpen = true; render(); } }, 'Category matching') : null,
        f.workbook && f.workbook.length > 1 && state.files.filter((x) => x.workbook === f.workbook).length < f.workbook.length
          ? h('button', { class: 'btn small ghost', title: 'Use another sheet of this workbook as an additional file', onclick: () => addAnotherSheet(f) }, '+ Sheet') : null,
        h('button', { class: 'btn small ghost', 'aria-label': `Remove ${f.name}`, onclick: () => { state.files = state.files.filter((x) => x !== f); dataChanged(); render(); } }, 'Remove'))),
    f.role !== 'ignore' ? h('div', { class: 'file-detect' }, h('div', { class: 'chips' }, detectionChips(f)),
      miss.length ? h('p', { class: 'small err' }, `Missing: ${miss.join(', ')}.`) : null) : null,
    open && f.role !== 'ignore' ? h('div', { class: 'file-detail' }, mappingEditor(f)) : null);
}

function colSel(f, key, label, required = false, help = null) {
  const v = f.mapping[key] || '';
  return h('label', { class: 'field' },
    h('span', { class: 'field-label' }, label, required ? h('span', { class: 'req' }, ' *') : null),
    select([['', '— none —'], ...f.columns.map((c) => [c, c])], v, (nv) => { f.mapping[key] = nv || null; dataChanged(); render(); }, { class: required && !v ? 'missing' : '' }),
    help ? h('span', { class: 'help' }, help) : null);
}

function mappingEditor(f) {
  const fields = [...FIELDS.common, ...(FIELDS[f.role] || [])];
  return h('div', null,
    h('div', { class: 'grid-fields' }, fields.map(([k, label, req, help]) => colSel(f, k, label, req, help))),
    f.role === 'wide' ? wideSection(f) : null,
    f.role === 'anthro' ? h('p', { class: 'small muted' }, 'All other columns are kept too, so they can be used as covariates, subgroups or in outlier rules.') : null,
    h('details', null, h('summary', null, 'Preview first rows'), previewTable(f)));
}

function wideSection(f) {
  const m = f.mapping;
  const recallVals = m.recallCol ? [...new Set(f.records.map((r) => str(r[m.recallCol])).filter(Boolean))].sort().slice(0, 30) : [];
  const cat = catalogue();
  const usedCols = new Set(Object.values(m.nutrientMap || {}));
  const numericFree = f.columns.filter((c) => !usedCols.has(c) && ![m.idCol, m.sexCol, m.ageMonthsCol, m.ageDaysCol, m.recallCol].includes(c));
  return h('div', null,
    h('h3', null, 'Recall / instrument'),
    h('div', { class: 'grid-fields' },
      colSel(f, 'recallCol', 'Recall / instrument column', false, 'e.g. "Recall": 1 = 24-h recall, 2 = FFQ (R script convention), or 1, 2, 3 … for repeated recalls.'),
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Rows in this table are'),
        select([['mixed', 'Decided by the recall column'], ['DR', 'All 24-h recalls'], ['FFQ', 'All FFQ (converted to a day)']], m.instrument || 'mixed', (v) => { m.instrument = v; dataChanged(); render(); }))),
    m.recallCol && m.instrument !== 'DR' && m.instrument !== 'FFQ'
      ? h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Values of the recall column that mean FFQ'),
        h('div', { class: 'chips' }, recallVals.map((v) => h('label', { class: `chip ${(m.ffqValues || []).includes(v) ? 'on' : ''}` },
          h('input', { type: 'checkbox', checked: (m.ffqValues || []).includes(v), onchange: (e) => { m.ffqValues = e.target.checked ? [...(m.ffqValues || []), v] : (m.ffqValues || []).filter((x) => x !== v); dataChanged(); render(); } }), v))),
        h('span', { class: 'help' }, 'All other values are treated as 24-h recall days.'))
      : null,
    h('h3', null, 'Nutrient columns'),
    h('div', { class: 'table-wrap' }, h('table', { class: 'data' },
      h('thead', null, h('tr', null, h('th', null, 'Nutrient'), h('th', null, 'Column in your file'), h('th', null, 'Matched by'))),
      h('tbody', null, [...cat.map((n) => n.key), ...Object.keys(m.nutrientMap || {}).filter((k) => !cat.some((c) => c.key === k))].map((k) => h('tr', null,
        h('td', null, nutrientInfo(k).label),
        h('td', null, select([['', '— not in this file —'], ...f.columns.map((c) => [c, c])], (m.nutrientMap || {})[k] || '', (v) => {
          m.nutrientMap = { ...(m.nutrientMap || {}) };
          if (v) m.nutrientMap[k] = v; else delete m.nutrientMap[k];
          m.nutrientHow = { ...(m.nutrientHow || {}), [k]: 'chosen by you' };
          dataChanged(); render();
        })),
        h('td', { class: 'muted small' }, (m.nutrientMap || {})[k] ? (m.nutrientHow || {})[k] || '' : '')))))),
    numericFree.length ? h('div', { class: 'row-inline' },
      h('span', { class: 'muted' }, 'Add another column as a nutrient: '),
      select([['', 'choose a column…'], ...numericFree.map((c) => [c, c])], '', (v) => {
        if (!v) return;
        m.nutrientMap = { ...(m.nutrientMap || {}), [v]: v };
        m.nutrientHow = { ...(m.nutrientHow || {}), [v]: 'added by you' };
        dataChanged(); render();
      })) : null);
}

function previewTable(f) {
  const cols = f.columns.slice(0, 14);
  return h('div', { class: 'table-wrap' }, h('table', { class: 'data' },
    h('thead', null, h('tr', null, cols.map((c) => h('th', null, c)))),
    h('tbody', null, f.records.slice(0, 6).map((r) => h('tr', null, cols.map((c) => h('td', null, r[c] === null || r[c] === undefined ? '' : String(r[c]))))))));
}

// ---------- FFQ category ↔ nutrient database matching window ----------
function ffqMatchWindow() {
  const files = state.files.filter((f) => f.role === 'ffq_items' && f.mapping);
  if (!files.length || !state.dbIndex) return null;
  const rows = ffqCategoryMatches(files, state.dbIndex, state.ffqCatMap);
  const dbCats = [...state.dbIndex.ffqCatIdx.values()].map((c) => c.category).sort((a, b) => a.localeCompare(b));
  const ek = state.dbIndex.keys.find((k) => /energy/i.test(k)) || state.dbIndex.keys[0];
  const per1g = (cat) => { const c = state.dbIndex.ffqCatIdx.get(matchKeyUI(cat)); return c ? c.per1g[ek] : null; };
  const nOk = rows.filter((r) => r.chosen !== FFQ_NO_MATCH).length;
  const close = () => { state.ffqMatchOpen = false; render(); };
  const set = (r, v) => {
    state.ffqCatMap = { ...state.ffqCatMap };
    if (v === r.auto) delete state.ffqCatMap[r.key]; else state.ffqCatMap[r.key] = v;
    saveLocal();
    dataChanged();
    render();
  };
  const howBadge = (r) => (r.how === 'chosen by you' ? badge('chosen by you', 'info') : r.chosen === FFQ_NO_MATCH ? badge('not found', 'bad') : r.how === 'same name' ? badge('same name', 'ok') : badge(r.how, r.how.startsWith('same letters') ? 'ok' : 'warn'));
  return modal({
    title: 'Match FFQ food categories to the nutrient database', wide: true, onClose: close,
    sub: `Each FFQ food category in your data gets the nutrient values (per gram) of a category in the database's FFQ category table. Names are compared on their letters only — spaces, underscores, symbols and capital letters are ignored. ${nOk} of ${rows.length} categories matched. Change any match with its drop-down.`,
    footer: [
      Object.keys(state.ffqCatMap).length ? h('button', { class: 'btn ghost', onclick: () => { state.ffqCatMap = {}; saveLocal(); dataChanged(); render(); } }, 'Reset to automatic matches') : null,
      h('button', { class: 'btn primary', onclick: close }, 'Done'),
    ],
  },
  rows.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'data' },
    h('thead', null, h('tr', null, h('th', null, 'FFQ category in your data'), h('th', { class: 'num' }, 'Rows'), h('th', null, 'Nutrient-database category'), h('th', null, 'How matched'), h('th', { class: 'num' }, `${nutrientInfo(ek).label} per g`))),
    h('tbody', null, rows.map((r) => h('tr', { class: r.chosen === FFQ_NO_MATCH ? 'warn-row' : '' },
      h('td', null, h('b', null, r.label)),
      h('td', { class: 'num' }, fmtNum(r.n, 0)),
      h('td', null, select([[FFQ_NO_MATCH, '— no nutrient values (counted as 0) —'], ...dbCats.map((c) => [c, c])], r.chosen, (v) => set(r, v), { class: r.chosen === FFQ_NO_MATCH ? 'missing' : '', 'aria-label': `Database category for ${r.label}` })),
      h('td', null, howBadge(r)),
      h('td', { class: 'num' }, r.chosen === FFQ_NO_MATCH ? '–' : fmtNum(per1g(r.chosen)))))))) : h('p', { class: 'muted' }, 'No FFQ categories were found. Check the "Food category" column of the FFQ file (Review columns).'));
}

// ---------- which 24-h recall rows are used (meals only, not breastfeeding / medicine / supplements) ----------
function usedLabel(f) {
  const m = f.mapping;
  const vals = columnValues(f.records, m.filterCol);
  const ex = new Set((m.filterExclude || []).map((v) => matchKeyUI(v === BLANK_VALUE ? '' : v)));
  return `${vals.filter((v) => !ex.has(v.key)).length} of ${vals.length}`;
}

function drFilterWindow() {
  const files = state.files.filter((f) => f.role === 'dr_items' && f.mapping);
  if (!files.length) return null;
  const close = () => { state.drFilterOpen = false; render(); };
  const apply = () => { saveLocal(); dataChanged(); render(); };
  const fileBlock = (f) => {
    const m = f.mapping;
    const vals = columnValues(f.records, m.filterCol);
    const auto = new Set(autoExcludeValues(f.records, m.filterCol).map((v) => matchKeyUI(v)));
    const ex = new Set((m.filterExclude || []).map((v) => matchKeyUI(v === BLANK_VALUE ? '' : v)));
    const used = vals.filter((v) => !ex.has(v.key));
    const nUsed = used.reduce((a, v) => a + v.n, 0);
    const setEx = (list) => { m.filterExclude = list; apply(); };
    const toggle = (v, on) => setEx(on ? (m.filterExclude || []).filter((x) => matchKeyUI(x === BLANK_VALUE ? '' : x) !== v.key) : [...(m.filterExclude || []), v.value]);
    const cols = filterableColumns(f.columns, f.records);
    return h('div', { class: 'filter-file' },
      files.length > 1 ? h('h3', null, `${f.name}${f.sheet ? ` — sheet “${f.sheet}”` : ''}`) : null,
      h('div', { class: 'row-inline' }, h('span', { class: 'muted' }, 'Choose rows by the column '),
        select([['', '— use all rows —'], ...cols.map((c) => [c, c])], m.filterCol || '', (v) => { m.filterCol = v || null; m.filterExclude = v ? autoExcludeValues(f.records, v) : []; apply(); }, { 'aria-label': 'Column used to choose rows' })),
      m.filterCol ? h('div', { class: 'table-wrap' }, h('table', { class: 'data' },
        h('thead', null, h('tr', null, h('th', null, 'Use'), h('th', null, m.filterCol), h('th', { class: 'num' }, 'Rows'), h('th', null, ''))),
        h('tbody', null, vals.map((v) => h('tr', { class: ex.has(v.key) ? 'muted-row' : 'selected' },
          h('td', null, h('input', { type: 'checkbox', checked: !ex.has(v.key), 'aria-label': `Use ${v.value}`, onchange: (e) => toggle(v, e.target.checked) })),
          h('td', null, ex.has(v.key) ? h('s', null, v.value) : h('b', null, v.value)),
          h('td', { class: 'num' }, fmtNum(v.n, 0)),
          h('td', null, auto.has(v.key) ? badge(ex.has(v.key) ? 'left out automatically' : 'normally left out — included by you', ex.has(v.key) ? 'warn' : 'info') : ex.has(v.key) ? badge('left out by you', 'info') : null)))))) : null,
      m.filterCol ? h('p', null, h('b', null, `${used.length} of ${vals.length} ${m.filterCol} values used`), ` — ${fmtNum(nUsed, 0)} of ${fmtNum(f.records.length, 0)} rows go into the nutrient calculation.`,
        h('span', { class: 'btn-row inline' },
          h('button', { class: 'btn small ghost', onclick: () => setEx(autoExcludeValues(f.records, m.filterCol)) }, 'Automatic selection'),
          h('button', { class: 'btn small ghost', onclick: () => setEx([]) }, 'Use all'))) : h('p', { class: 'muted' }, `All ${fmtNum(f.records.length, 0)} rows are used.`));
  };
  return modal({
    title: 'Which 24-h recall rows go into the calculation?', wide: true, onClose: close,
    sub: 'Only food eaten as meals should normally count. Rows such as breastfeeding, medicines and supplements are left out automatically; tick or untick any type to change this. Spellings that differ only in spaces or capital letters are counted together.',
    footer: [h('button', { class: 'btn primary', onclick: close }, 'Use the selected rows')],
  }, files.map(fileBlock));
}
