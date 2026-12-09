// Application shell: navigation, busy overlay and view routing.
import { h, clear } from './dom.js';
import { state, onRender, go, loadLocal } from './state.js';
import { viewData, loadDemo } from './views/data.js';
import { viewColumns } from './views/columns.js';
import { viewCheck } from './views/check.js';
import { viewSettings } from './views/settings.js';
import { viewResults } from './views/results.js';
import { viewPost } from './views/post.js';
import { viewFoodGroups } from './views/foodgroups.js';
import { viewExport } from './views/export.js';
import { viewHelp, APP_VERSION } from './views/help.js';

const STEPS = [
  ['data', '1', 'Load data', viewData, () => true],
  ['columns', '2', 'Columns', viewColumns, () => state.files.length > 0],
  ['check', '3', 'Data check', viewCheck, () => !!state.ingest],
  ['settings', '4', 'Model settings', viewSettings, () => !!state.ingest],
  ['results', '5', 'Results', viewResults, () => !!state.results],
  ['post', '6', 'Adjustments & outliers', viewPost, () => !!state.table],
  ['foodgroups', '7', 'Food groups', viewFoodGroups, () => !!state.ingest],
  ['export', '8', 'Export', viewExport, () => !!state.table],
  ['help', '?', 'Methods & help', viewHelp, () => true],
];

function done(key) {
  return {
    data: state.files.length > 0,
    columns: !!state.ingest,
    check: !!state.ingest,
    settings: !!state.results,
    results: !!state.results,
    post: !!state.table,
    foodgroups: false,
    export: false,
    help: false,
  }[key];
}

function renderApp() {
  const root = document.getElementById('app');
  const scrollY = window.scrollY;
  const active = document.activeElement && document.activeElement.id;
  clear(root);
  const step = STEPS.find((s) => s[0] === state.step) || STEPS[0];
  root.appendChild(h('header', { class: 'topbar' },
    h('div', { class: 'brand' }, h('span', { class: 'logo', 'aria-hidden': 'true' }, 'UI'), h('div', null, h('b', null, 'Usual Intake Calculator'), h('span', null, 'NCI/NRC measurement-error model · gamma & log-normal · beta-binomial two-part model'))),
    h('div', { class: 'top-actions' },
      h('span', { class: 'offline', title: 'This page works without internet; data never leaves your computer.' }, '● Offline · private'),
      h('button', { class: 'btn small ghost on-dark', onclick: loadDemo }, 'Demo data'),
      h('button', { class: 'btn small ghost on-dark', onclick: () => go('help') }, 'Help'))));
  root.appendChild(h('div', { class: 'layout' },
    h('nav', { class: 'steps-nav', 'aria-label': 'Steps' }, STEPS.map(([key, num, label, , enabled]) => h('button', {
      class: `step ${state.step === key ? 'on' : ''} ${done(key) ? 'done' : ''}`,
      disabled: !enabled(),
      'aria-current': state.step === key ? 'step' : null,
      onclick: () => go(key),
    }, h('span', { class: 'num' }, done(key) && state.step !== key ? '✓' : num), h('span', null, label))),
    h('p', { class: 'version' }, APP_VERSION)),
    h('main', { id: 'main', tabindex: -1 }, safeView(step[3]))));
  if (state.busy) {
    root.appendChild(h('div', { class: 'busy', role: 'alertdialog', 'aria-live': 'polite' },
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
    return h('div', { class: 'callout error' }, `Something went wrong while showing this page: ${e.message}`);
  }
}

onRender(renderApp);
loadLocal();
renderApp();
