// Application state shared by all views.
import { defaultScheme, GRAMS_KEY } from '../core/harmonise.js';
import { DEFAULT_SETTINGS } from '../core/usual.js';
import { defaultAdditions, defaultSubgroups, participantTable, applyAdditions, applyOutliers, addEnergyGap, ENERGY_PER_KG } from '../core/analysis.js';
import { defaultMethods } from '../core/outliers.js';
import { DEFAULT_NUTRIENTS, nutrientLabel, isEnergyKey } from '../core/nutrients.js';

const LS_KEY = 'usual-intake-calculator:v2';

export const state = {
  step: 'data',
  files: [],
  openFile: null, // id of the file whose column mapping is expanded
  db: null,
  dbIndex: null,
  options: { idReplaceO: true, idStripSpaces: true },
  ingest: null,
  ingestError: null,
  selectedNutrients: null, // Set of keys
  settings: { ...DEFAULT_SETTINGS },
  results: null,
  resultsStale: false,
  approved: false,
  runInfo: null,
  selectedNutrient: null,
  modelTab: 'compare',
  resultTab: 'how',
  showSettings: false,
  additions: defaultAdditions(),
  methods: defaultMethods('Energy.Kcal'),
  subgroups: defaultSubgroups(),
  ear: {},
  library: [],
  table: null,
  postLog: [],
  reports: [],
  summarySet: null,
  energy: { perKg: ENERGY_PER_KG }, // energy requirement, kcal per kg body weight per day
  dashes: [], // saved dashboards; the one on screen is state.dash (dashes[dashAt])
  dashAt: 0,
  dash: { title: 'Nutrient intake dashboard', tab: 'nutrients', measure: 'usual', group: 'sex', cuts: {}, onlyVar: '', onlyValue: '', nutrients: null, foodValue: 'grams', splitRecipes: false, dropOutliers: false },
  fg: { grouping: null, scheme: defaultScheme(), disc: { key: GRAMS_KEY, groups: null, ci: true }, recipeMode: 'keep', ffqMap: null, selected: null, nutrients: null, results: null, stale: false, target: 80, view: null },
  exportOpts: { details: false, drPerDay: false, plotNutrients: [], plotKinds: { compare: true, assumptions: false, usual: true }, modelSheet: false },
  ffqCatMap: {}, // FFQ category in the data (letters-only key) → nutrient-database category chosen by the user
  ffqMatchOpen: false,
  drFilterOpen: false,
  drFilterSig: null,
  ffqMatchSig: null,
  sheetQueue: [], // workbooks waiting for the user to choose their sheets
  busy: null,
};

let renderFn = () => {};
export function onRender(fn) { renderFn = fn; }
export function render() { renderFn(); }
const enterHooks = {};
export function onEnter(step, fn) { enterHooks[step] = fn; }
export function go(step) {
  state.step = step;
  render();
  window.scrollTo(0, 0);
  const main = document.getElementById('main');
  if (main) main.focus({ preventScroll: true });
  if (enterHooks[step]) setTimeout(enterHooks[step], 0);
}

export function catalogue() {
  const base = state.db ? state.db.nutrients : DEFAULT_NUTRIENTS;
  const extra = [];
  for (const f of state.files) {
    if (f.role !== 'wide' || !f.mapping) continue;
    for (const k of Object.keys(f.mapping.nutrientMap || {})) {
      if (!base.some((n) => n.key === k) && !extra.some((n) => n.key === k)) extra.push({ key: k, unit: '', aliases: '' });
    }
  }
  return [...base, ...extra];
}

export function nutrientInfo(key) {
  if (key === 'Energy|gap') return { key, unit: 'kcal', label: 'Energy gap (kcal)' };
  if (key === GRAMS_KEY) return { key, unit: 'g', label: 'Food amount (g)' };
  const n = catalogue().find((c) => c.key === key) || { key, unit: '' };
  return { key, unit: n.unit, label: nutrientLabel(key, n.unit) };
}

export function energyKey() {
  const keys = state.results ? state.results.map((r) => r.nutrient) : catalogue().map((n) => n.key);
  return keys.find((k) => k === 'Energy.Kcal') || keys.find(isEnergyKey) || keys[0] || 'Energy.Kcal';
}

export function analysedNutrients() {
  return (state.results || []).filter((r) => !r.error).map((r) => nutrientInfo(r.nutrient));
}

/** The energy column in kcal, or '' when the data has none. */
export function kcalKey(keys) {
  return keys.find((k) => k === 'Energy.Kcal') || keys.find((k) => isEnergyKey(k) && !/kj/i.test(k)) || '';
}

/** Rebuild participant table, additions and outlier flags from current results. */
export function recomputePost() {
  if (!state.results || !state.ingest) { state.table = null; return; }
  const rows = participantTable(state.results, state.ingest.people);
  const keys = analysedNutrients().map((n) => n.key);
  state.postLog = applyAdditions(rows, state.additions, keys);
  addEnergyGap(rows, kcalKey(keys), state.energy.perKg);
  state.reports = applyOutliers(rows, state.methods, keys);
  state.table = rows;
}

/** Anything that changes the model invalidates the results (they must be re-checked and approved). */
export function settingsChanged() {
  if (state.results) state.resultsStale = true;
  state.approved = false;
  if (state.fg.results) state.fg.stale = true;
  saveLocal();
}

// ---------- persistence of settings (never the data) ----------
function persisted() {
  return {
    options: state.options, settings: state.settings, additions: state.additions, methods: state.methods,
    subgroups: state.subgroups, ear: state.ear, library: state.library,
    ffqCatMap: state.ffqCatMap,
    energy: state.energy,
    dash: { ...state.dash, onlyVar: '', onlyValue: '' }, // settings only: no value taken from the data
    dashes: state.dashes.map((x) => ({ ...(x === state.dash ? state.dash : x), onlyVar: '', onlyValue: '' })),
    dashAt: state.dashAt,
    fg: { recipeMode: state.fg.recipeMode, target: state.fg.target, grouping: state.fg.grouping, scheme: state.fg.scheme },
    exportOpts: { ...state.exportOpts, plotNutrients: [] },
  };
}
export function saveLocal() {
  try { localStorage.setItem(LS_KEY, JSON.stringify(persisted())); } catch (e) { /* storage may be unavailable */ }
}
export function loadLocal() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) applyProject(JSON.parse(raw));
  } catch (e) { /* ignore */ }
}
export function projectJson() {
  return {
    app: 'Usual Intake Calculator', version: 2, savedAt: new Date().toISOString(), ...persisted(),
    fgFull: { grouping: state.fg.grouping, scheme: state.fg.scheme, disc: state.fg.disc, recipeMode: state.fg.recipeMode, ffqMap: state.fg.ffqMap, selected: state.fg.selected, nutrients: state.fg.nutrients, target: state.fg.target },
    mappings: state.files.map((f) => ({ fileName: f.fileName, sheet: f.sheet, role: f.role, mapping: f.mapping })),
  };
}
export function applyProject(p) {
  if (p.options) state.options = { ...state.options, ...p.options };
  if (p.ffqCatMap) state.ffqCatMap = { ...p.ffqCatMap };
  if (p.dash) { state.dash = { ...state.dash, ...p.dash }; state.dashes = []; state.dashAt = 0; }
  if (p.dashes?.length) {
    state.dashes = p.dashes.map((x) => ({ ...state.dash, ...x }));
    state.dashAt = Math.min(Math.max(0, p.dashAt || 0), state.dashes.length - 1);
    state.dash = state.dashes[state.dashAt];
  }
  if (Number(p.energy?.perKg) > 0) state.energy = { perKg: Number(p.energy.perKg) };
  if (p.settings) state.settings = { ...DEFAULT_SETTINGS, ...p.settings };
  if (p.additions) state.additions = p.additions;
  if (p.methods) state.methods = p.methods;
  if (p.subgroups) state.subgroups = { ...defaultSubgroups(), ...p.subgroups };
  if (p.ear) state.ear = p.ear;
  if (p.library) state.library = p.library;
  if (p.fg) state.fg = { ...state.fg, ...p.fg };
  if (p.fgFull) state.fg = { ...state.fg, ...p.fgFull };
  if (p.exportOpts) state.exportOpts = { ...state.exportOpts, ...p.exportOpts, plotKinds: { ...state.exportOpts.plotKinds, ...(p.exportOpts.plotKinds || {}) } };
  if (p.mappings) state.savedMappings = p.mappings;
}
