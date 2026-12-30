// Application shell: sidebar navigation, busy overlay and view routing.
import { h, clear } from './dom.js';
import { state, onRender, go, loadLocal } from './state.js';
import { LOGO_SVG } from './layout.js';
import { missingGateModal } from './missing.js';
import { viewData, loadDemo } from './views/data.js';
import { viewCheck } from './views/check.js';
import { viewModel } from './views/model.js';
import { viewResults } from './views/results.js';
import { viewAdjust } from './views/adjust.js';
import { viewFoodGroups } from './views/foodgroups.js';
import { viewDashboard } from './views/dashboard.js';
import { viewExport } from './views/export.js';
import { viewHelp, APP_VERSION } from './views/help.js';

const STEPS = [
  ['data', 'Load data', viewData, () => true, () => !!state.ingest],
  ['check', 'Data check', viewCheck, () => !!state.ingest, () => !!state.results],
  ['model', 'Assumptions & models', viewModel, () => !!state.ingest, () => state.approved],
  ['results', 'Usual intake', viewResults, () => state.approved && !!state.table, () => state.approved && !!state.table],
  ['adjust', 'Adjustments & outliers', viewAdjust, () => !!state.table, () => !!state.table],
  ['foodgroups', 'Food groups', viewFoodGroups, () => !!state.ingest, () => !!state.fg.results && !state.fg.stale],
  ['dashboard', 'Dashboard', viewDashboard, () => !!state.ingest, () => false],
  ['export', 'Export', viewExport, () => !!state.table, () => false],
];

function renderApp() {
  const root = document.getElementById('app');
  const scrollY = window.scrollY;
  const active = document.activeElement && document.activeElement.id;
  clear(root);
  const all = [...STEPS, ['help', 'Methods & help', viewHelp, () => true, () => false]];
  const step = all.find((s) => s[0] === state.step) || all[0];
  root.appendChild(h('div', { class: 'shell' },
    h('aside', { class: 'sidebar' },
      h('div', { class: 'brand' }, h('span', { class: 'logo', html: LOGO_SVG }), h('div', null, h('b', null, 'Usual Intake Calculator'), h('span', null, 'Measurement-error models for dietary data'))),
      h('nav', { class: 'nav', 'aria-label': 'Steps' }, STEPS.map(([key, label, , enabled, done], i) => {
        const on = state.step === key, isDone = done() && !on;
        return h('button', { class: `nav-step ${on ? 'on' : ''} ${isDone ? 'done' : ''}`, disabled: !enabled(), 'aria-current': on ? 'step' : null, onclick: () => go(key) },
          h('span', { class: 'dot' }, isDone ? '✓' : String(i + 1)), h('span', { class: 't' }, label));
      })),
      h('div', { class: 'side-foot' },
        h('button', { class: `btn side-btn ${state.step === 'help' ? 'on' : ''}`, onclick: () => go('help') }, '📖 Methods & help'),
        h('button', { class: 'btn side-btn', onclick: loadDemo }, '✦ Load demo data'),
        h('p', { class: 'privacy' }, h('b', null, '● Offline & private. '), 'Your data never leave this computer.'),
        h('p', { class: 'privacy' }, APP_VERSION))),
    h('main', { id: 'main', tabindex: -1 }, safeView(step[2]))));
  if (state.missingGate) root.appendChild(missingGateModal());
  if (state.busy) {
    root.appendChild(h('div', { class: 'busy', role: 'alertdialog', 'aria-live': 'polite', 'aria-label': 'Working' },
      h('div', { class: 'busy-box' }, h('div', { class: 'spinner' }), h('p', { id: 'busy-msg' }, state.busy), h('div', { class: 'bar' }, h('div', { id: 'busy-bar' })))));
  }
  window.scrollTo(0, scrollY);
  if (active) { const el = document.getElementById(active); if (el) el.focus(); }
}

function safeView(fn) {
  try {
    return fn();
  } catch (e) {
    console.error(e);
    return h('div', { class: 'page' }, h('div', { class: 'callout error' }, `Something went wrong while showing this page: ${e.message}`));
  }
}

onRender(renderApp);
loadLocal();
renderApp();
