// Step 2 — confirm column mapping for every table, then process into observations.
import { h, select, toast, badge } from '../dom.js';
import { state, render, go, catalogue, nutrientInfo } from '../state.js';
import { processIntake, processAnthro, finaliseAges, makeIdCleaner } from '../../core/ingest.js';
import { str } from '../../io/table.js';
import { ROLES, setRole } from './data.js';

const FIELDS = {
  common: [
    ['idCol', 'Participant ID', true],
    ['sexCol', 'Sex / gender'],
    ['ageMonthsCol', 'Age in months'],
    ['ageDaysCol', 'Age in days'],
  ],
  dr_items: [
    ['dayCol', 'Recall (day) identifier', false, 'e.g. DR_ID. Different values for the same participant are different recall days.'],
    ['codeCol', 'Food / recipe code', false, 'Matched to Food_code (foods) or Recipe_ID (recipes) in the database.'],
    ['nameCol', 'Food / recipe name', false, 'Used when the code is blank or not found (names and aliases in the database).'],
    ['otherNameCol', '"Other" item name', false, 'Name typed when the item was "Other".'],
    ['gramsCol', 'Quantity in grams', false, 'Used first when filled.'],
    ['qtyCol', 'Quantity (number of units)', false, 'Converted to grams with the unit and the database (portions, grams per unit, bowl equivalents).'],
    ['unitCol', 'Unit'],
    ['mealCol', 'Meal type'],
  ],
  ffq_items: [
    ['qnoCol', 'Question number (Qno)'],
    ['nameCol', 'Food / FFQ group name'],
    ['catCol', 'Food category', false, 'Matched to "FFQ category nutrients" (per 1 g) in the database.'],
    ['gramsDayCol', 'Grams per day', false, 'Used first when filled.'],
    ['perDayCol', 'Frequency per day'],
    ['freqCol', 'Frequency (text)', false, 'Converted with the FFQ frequencies table when frequency per day is blank.'],
    ['qtyCol', 'Quantity'],
    ['unitCol', 'Unit'],
    ['gpuCol', 'Grams per unit'],
    ['notConsumedCol', 'Not consumed (1/yes)'],
    ['responseCol', 'Response (yes/no)'],
  ],
  anthro: [
    ['weightCol', 'Weight (kg)'],
    ['heightCol', 'Length / height (cm)'],
    ['ageYearsCol', 'Age in years'],
    ['whzCol', 'WHZ'],
  ],
  wide: [],
};

export function viewColumns() {
  const files = state.files.filter((f) => f.role !== 'ignore');
  if (!files.length) return h('div', { class: 'view' }, h('h1', null, 'Step 2 · Columns'), h('p', null, 'Load data in step 1 first.'));
  return h('div', { class: 'view' },
    h('h1', null, 'Step 2 · Check the columns'),
    h('p', { class: 'lead' }, 'The columns were matched automatically. Check each choice, especially the participant ID and the nutrient columns, then process the data.'),
    files.map(fileCard),
    h('div', { class: 'btn-row end' },
      h('button', { class: 'btn', onclick: () => go('data') }, '← Back'),
      h('button', { class: 'btn primary', onclick: processData }, 'Process data →')));
}

function colSel(f, key, label, required = false, help = null) {
  const opts = [['', '— none —'], ...f.columns.map((c) => [c, c])];
  const v = f.mapping[key] || '';
  return h('label', { class: 'field' },
    h('span', { class: 'field-label' }, label, required ? h('span', { class: 'req' }, ' *') : null),
    select(opts, v, (nv) => { f.mapping[key] = nv || null; state.ingest = null; render(); }, { class: required && !v ? 'missing' : '' }),
    help ? h('span', { class: 'help' }, help) : null);
}

function fileCard(f) {
  const m = f.mapping;
  const fields = [...FIELDS.common, ...(FIELDS[f.role] || [])];
  return h('section', { class: 'card' },
    h('h2', null, f.name, ' ', badge(ROLES.find((r) => r[0] === f.role)[1], 'info')),
    h('div', { class: 'row-inline' }, h('span', { class: 'muted' }, 'Type: '), select(ROLES, f.role, (v) => setRole(f, v))),
    h('div', { class: 'grid-fields' }, fields.map(([k, label, req, help]) => colSel(f, k, label, req, help))),
    f.role === 'wide' ? wideSection(f) : null,
    f.role === 'anthro' ? h('p', { class: 'small muted' }, 'All other columns of this table are also kept, so they can be used as covariates, subgroups or in outlier and adjustment rules.') : null,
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
        select([['mixed', 'Decided by the recall column'], ['DR', 'All 24-h recalls'], ['FFQ', 'All FFQ (converted to a day)']], m.instrument || 'mixed', (v) => { m.instrument = v; state.ingest = null; render(); }))),
    m.recallCol && m.instrument !== 'DR' && m.instrument !== 'FFQ'
      ? h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Values of the recall column that mean FFQ'),
        h('div', { class: 'chips' }, recallVals.map((v) => h('label', { class: 'check chip' },
          h('input', { type: 'checkbox', checked: (m.ffqValues || []).includes(v), onchange: (e) => { m.ffqValues = e.target.checked ? [...(m.ffqValues || []), v] : (m.ffqValues || []).filter((x) => x !== v); state.ingest = null; } }), ` ${v}`))),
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
          state.ingest = null; render();
        })),
        h('td', { class: 'muted small' }, (m.nutrientMap || {})[k] ? (m.nutrientHow || {})[k] || '' : '')))))),
    numericFree.length ? h('div', { class: 'row-inline' },
      h('span', { class: 'muted' }, 'Add another column as a nutrient: '),
      select([['', 'choose a column…'], ...numericFree.map((c) => [c, c])], '', (v) => {
        if (!v) return;
        m.nutrientMap = { ...(m.nutrientMap || {}), [v]: v };
        m.nutrientHow = { ...(m.nutrientHow || {}), [v]: 'added by you' };
        state.ingest = null; render();
      })) : null);
}

function previewTable(f) {
  const cols = f.columns.slice(0, 14);
  return h('div', { class: 'table-wrap' }, h('table', { class: 'data small' },
    h('thead', null, h('tr', null, cols.map((c) => h('th', null, c)))),
    h('tbody', null, f.records.slice(0, 6).map((r) => h('tr', null, cols.map((c) => h('td', null, r[c] === null || r[c] === undefined ? '' : String(r[c]))))))));
}

export function processData() {
  const files = state.files.filter((f) => f.role !== 'ignore');
  const missingId = files.filter((f) => !f.mapping || !f.mapping.idCol);
  if (missingId.length) { toast(`Choose the participant ID column for: ${missingId.map((f) => f.name).join(', ')}`, 'error', 7000); return; }
  if (files.some((f) => ['dr_items', 'ffq_items'].includes(f.role)) && !state.dbIndex) {
    toast('Item-level files need the recipe & nutrient database. Load it in step 1 (or use the sample database).', 'error', 8000);
    return;
  }
  const raw = new Map();
  const cleaner = makeIdCleaner(state.options);
  const idClean = (v) => {
    const c = cleaner(v);
    const r = str(v).toUpperCase().replace(/\s+/g, '');
    if (c) { if (!raw.has(c)) raw.set(c, new Set()); raw.get(c).add(r); }
    return c;
  };
  const intake = files.filter((f) => ['dr_items', 'ffq_items', 'wide'].includes(f.role)).map((f) => ({ ...f, mapping: { ...f.mapping, layout: f.role } }));
  const ing = processIntake(intake, { catalogue: catalogue(), dbIndex: state.dbIndex, idClean });
  const anthroReports = [];
  for (const f of files.filter((x) => x.role === 'anthro')) {
    const used = new Set(Object.values(f.mapping).filter((v) => typeof v === 'string'));
    const mapping = { ...f.mapping, extraCols: f.columns.filter((c) => !used.has(c)) };
    const rep = processAnthro({ ...f, mapping }, idClean, ing.people);
    anthroReports.push({ file: f.name, ...rep });
    if (rep.unmatched.length) ing.issues.push({ file: f.name, severity: 'Info', issue: 'Anthropometry IDs without dietary data', detail: `${rep.unmatched.length}: ${rep.unmatched.slice(0, 15).join(', ')}${rep.unmatched.length > 15 ? ' …' : ''}` });
  }
  finaliseAges(ing.people);
  const collisions = [...raw.entries()].filter(([, s]) => s.size > 1);
  if (collisions.length) {
    ing.issues.unshift({ file: 'All files', severity: 'Warning', issue: 'Different raw IDs became the same after cleaning', detail: collisions.slice(0, 10).map(([c, s]) => `${[...s].join(' / ')} → ${c}`).join('; ') + (state.options.idReplaceO ? ' — consider switching off "Treat the letter O as 0" in step 1.' : '') });
  }
  const present = catalogue().map((n) => n.key).filter((k) => ing.observations.some((o) => Number.isFinite(o.values[k])));
  ing.nutrientsPresent = present;
  ing.anthroReports = anthroReports;
  const drPids = new Set(ing.observations.filter((o) => o.instrument === 'DR').map((o) => o.pid));
  const ffqPids = new Set(ing.observations.filter((o) => o.instrument === 'FFQ').map((o) => o.pid));
  const repeatPids = [...drPids].filter((p) => ing.observations.filter((o) => o.pid === p && o.instrument === 'DR').length >= 2);
  ing.counts = {
    participants: drPids.size, drDays: ing.observations.filter((o) => o.instrument === 'DR').length,
    ffq: ffqPids.size, both: [...drPids].filter((p) => ffqPids.has(p)).length, repeat: repeatPids.length,
    anthro: [...ing.people.values()].filter((p) => p.weightKg != null).length,
  };
  state.ingest = ing;
  state.selectedNutrients = new Set(present);
  state.results = null;
  go('check');
}
