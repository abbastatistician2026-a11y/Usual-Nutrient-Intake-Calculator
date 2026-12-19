// Methods & help: the statistical-methods document (same text as docs/Statistical_Methods.html).
import { h } from '../dom.js';
import { SECTIONS, DOC_CSS } from '../../docs/methods.js';
import { page, card } from '../layout.js';

export const APP_VERSION = 'v2.4.1';

const WORKFLOW = [
  ['Load data', 'Choose the design, add the recipe database and drop your files. File types and columns are detected automatically.'],
  ['Data check', 'Counts, design checks, zero % on recall days, and every problem found while reading.'],
  ['Assumptions & models', 'Gamma, log-normal and normal mixed models with error metrics, plots and an assumption checklist. Approve before calculating.'],
  ['Usual intake', 'Per-nutrient results with the step-by-step calculation.'],
  ['Adjustments & outliers', 'Goldberg and your own flagging rules (with references), additions, subgroups and prevalence of inadequacy.'],
  ['Food groups', 'Usual intake from the major source food groups (IFCT + FFQ groups).'],
  ['Export', 'Six-sheet Excel workbook with optional plots, a methods report and a project file.'],
];

export function viewHelp() {
  return page({ eyebrow: 'Reference', title: 'Methods & help', sub: 'A short explanation of each statistical method used, with formulae. The same document can be downloaded with the results report.' },
    h('style', null, DOC_CSS),
    card({ title: 'Workflow' }, h('ol', { class: 'steps' }, WORKFLOW.map(([t, x]) => h('li', null, h('h4', null, t), h('p', null, x))))),
    h('nav', { class: 'card flat doc-toc', 'aria-label': 'Contents' }, h('b', null, 'Contents: '), SECTIONS.map((s, i) => [i ? ' · ' : '', h('a', { href: `#doc-${s.id}`, onclick: (e) => { e.preventDefault(); document.getElementById(`doc-${s.id}`)?.scrollIntoView({ behavior: 'smooth' }); } }, s.title)])),
    SECTIONS.map((s) => h('section', { class: 'card doc-body', id: `doc-${s.id}` }, h('h2', null, s.title), h('div', { html: s.html }))));
}
