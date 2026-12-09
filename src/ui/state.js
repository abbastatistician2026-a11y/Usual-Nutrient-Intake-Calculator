// Application state shared by all views.
import { DEFAULT_SETTINGS } from '../core/usual.js';
import { defaultAdditions, defaultSubgroups, participantTable, applyAdditions, applyOutliers } from '../core/analysis.js';
import { defaultMethods } from '../core/outliers.js';
import { DEFAULT_NUTRIENTS, nutrientLabel, isEnergyKey } from '../core/nutrients.js';

const LS_KEY = 'usual-intake-calculator:v1';

export const state = {
  step: 'data',
  files: [],
  db: null,
  dbIndex: null,
  options: { idReplaceO: true, idStripSpaces: true },
  ingest: null,
  selectedNutrients: null, // Set of keys
  settings: { ...DEFAULT_SETTINGS },
  results: null,
  runInfo: null,
  selectedNutrient: null,
  detailTab: 'how',
  additions: defaultAdditions(),
  methods: defaultMethods('Energy.Kcal'),
  subgroups: defaultSubgroups(),
  ear: {},
  fgMode: 'item',
  fgNutrient: 'Energy.Kcal',
  library: [],
  table: null,
  postLog: [],
  reports: [],
  busy: null,
};

let renderFn = () => {};
export function onRender(fn) { renderFn = fn; }
export function render() { renderFn(); }
export function go(step) {
  state.step = step;
  render();
  window.scrollTo(0, 0);
  const main = document.getElementById('main');
  if (main) main.focus({ preventScroll: true });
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

/** Rebuild participant table, additions and outlier flags from current results. */
export function recomputePost() {
  if (!state.results || !state.ingest) { state.table = null; return; }
  const rows = participantTable(state.results, state.ingest.people);
  const keys = analysedNutrients().map((n) => n.key);
  state.postLog = applyAdditions(rows, state.additions, keys);
  state.reports = applyOutliers(rows, state.methods, keys);
  state.table = rows;
}

// ---------- persistence of settings (never the data) ----------
export function saveLocal() {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify({
      options: state.options, settings: state.settings, additions: state.additions, methods: state.methods,
      subgroups: state.subgroups, ear: state.ear, library: state.library, fgMode: state.fgMode,
    }));
  } catch (e) { /* storage may be unavailable for file:// pages */ }
}
export function loadLocal() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return;
    applyProject(JSON.parse(raw));
  } catch (e) { /* ignore */ }
}
export function projectJson() {
  return {
    app: 'Usual Intake Calculator', version: 1, savedAt: new Date().toISOString(),
    options: state.options, settings: state.settings, additions: state.additions, methods: state.methods,
    subgroups: state.subgroups, ear: state.ear, library: state.library, fgMode: state.fgMode,
    mappings: state.files.map((f) => ({ fileName: f.fileName, sheet: f.sheet, role: f.role, mapping: f.mapping })),
  };
}
export function applyProject(p) {
  if (p.options) state.options = { ...state.options, ...p.options };
  if (p.settings) state.settings = { ...DEFAULT_SETTINGS, ...p.settings };
  if (p.additions) state.additions = p.additions;
  if (p.methods) state.methods = p.methods;
  if (p.subgroups) state.subgroups = p.subgroups;
  if (p.ear) state.ear = p.ear;
  if (p.library) state.library = p.library;
  if (p.fgMode) state.fgMode = p.fgMode;
  if (p.mappings) state.savedMappings = p.mappings;
}
