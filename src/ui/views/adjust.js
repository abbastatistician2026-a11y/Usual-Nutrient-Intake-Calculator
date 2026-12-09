// Step 5 — fixed additions (e.g. breast milk), outlier flagging (built-in and user-defined methods
// with references), flexible subgroups, and the distribution / prevalence summary.
import { h, select, table, fmtNum, badge, toast } from '../dom.js';
import { state, render, go, analysedNutrients, recomputePost, saveLocal, energyKey } from '../state.js';
import { METHOD_TYPES, newMethod } from '../../core/outliers.js';
import { parseExpr } from '../../core/expr.js';
import { subgroupOf, distributionTable, prettyVar } from '../../core/analysis.js';
import { histogramChart } from '../charts.js';
import { page, card, empty, seg } from '../layout.js';

function changed() {
  recomputePost();
  saveLocal();
  render();
}

export function viewAdjust() {
  if (!state.table) return page({ eyebrow: 'Step 5', title: 'Adjustments & outliers' }, empty('◔', 'Approve the models first.', h('button', { class: 'btn primary', onclick: () => go('model') }, '← Assumptions & models')));
  const hasItems = state.ingest.items.some((i) => i.instrument === 'DR');
  return page({
    eyebrow: 'Step 5', title: 'Adjustments, outliers & summaries',
    sub: 'Add fixed amounts (e.g. breast milk), flag implausible reporters with the Goldberg method or your own rules, and summarise usual intake for any subgroup.',
    back: { label: 'Usual intake', go: 'results' },
    next: { label: hasItems ? 'Food groups' : 'Export', go: hasItems ? 'foodgroups' : 'export' },
  },
  outliersCard(),
  additionsCard(),
  subgroupCard(),
  summaryCard());
}

function peopleVars() {
  const set = new Set();
  for (const p of state.ingest.people.values()) for (const k of Object.keys(p)) if (!['anthroOnly', 'files'].includes(k) && !k.startsWith('_')) set.add(k);
  return [...set];
}

// ---------------- outliers ----------------
function outliersCard() {
  const nuts = analysedNutrients();
  const vars = [...nuts.map((n) => [n.key, n.label]), ...peopleVars().map((v) => [v, prettyVar(v)])];
  const groupOpts = [['', 'all participants together'], ...peopleVars().map((v) => [v, prettyVar(v)])];
  const excl = state.table.filter((r) => r.Excluded === 'Yes').length;
  return card({
    title: 'Outlier / plausibility flagging',
    lead: 'Each method adds a flag column (Outlier / OK / Not evaluated) to the export. Methods marked "exclude" define the "Outlier" column and the non-outlier summaries. Add more methods, including your own formula with its reference; saved rules are kept in this browser and in project files.',
    actions: [badge(`${excl} excluded`, excl ? 'warn' : 'ok')],
  },
  state.methods.map((m, mi) => methodCard(m, mi, vars, groupOpts)),
  h('div', { class: 'row-inline' },
    h('span', null, 'Add a method: '),
    select([['', 'choose…'], ...Object.entries(METHOD_TYPES).map(([k, t]) => [k, t.label])], '', (v) => { if (!v) return; state.methods.push(newMethod(v, energyKey())); changed(); }),
    state.library.length ? [h('span', null, ' or from your saved rules: '),
      select([['', 'choose…'], ...state.library.map((l, i) => [String(i), l.name])], '', (v) => {
        if (v === '') return;
        const l = state.library[Number(v)];
        state.methods.push({ ...JSON.parse(JSON.stringify(l)), id: `lib_${Date.now().toString(36)}`, enabled: true });
        changed();
      })] : null),
  h('details', null, h('summary', null, 'How to write a custom rule'),
    h('div', { class: 'details-body small' },
      h('p', null, 'A rule is a formula that is TRUE for an outlier. Use column names directly, or in backticks when they contain spaces or dots: ', h('code', null, '`Energy.Kcal`'), '.'),
      h('p', null, 'Operators: + − * / ^, < <= > >= == !=, and / or / not. Functions: log, exp, sqrt, abs, min, max, ifelse(cond, a, b). Summaries over participants (or within the chosen group): mean(x), sd(x), median(x), q(x, 0.99), iqr(x), mad(x).'),
      h('ul', null,
        h('li', null, h('code', null, 'log(`Energy.Kcal`) > mean(log(`Energy.Kcal`)) + 3 * sd(log(`Energy.Kcal`))')),
        h('li', null, h('code', null, '`Energy.Kcal` / weightKg > 150 or `Energy.Kcal` / weightKg < 40')),
        h('li', null, h('code', null, 'WHZ < -5 or WHZ > 5'))),
      h('p', null, 'Participant variables: ', h('span', { class: 'mono' }, ['pid', ...peopleVars()].join(', '))))));
}

function methodCard(m, mi, vars, groupOpts) {
  const t = METHOD_TYPES[m.type];
  const rep = state.reports.find((r) => r.method === m);
  const setP = (k, v) => { m.params[k] = v; changed(); };
  const param = (p) => {
    const v = m.params[p.key];
    let ctl;
    if (p.type === 'nutrient' || p.type === 'variable') ctl = select(vars, v, (x) => setP(p.key, x));
    else if (p.type === 'group') ctl = select(groupOpts, v || '', (x) => setP(p.key, x));
    else if (p.type === 'select') ctl = select(p.options, v, (x) => setP(p.key, x));
    else if (p.type === 'bool') ctl = h('input', { type: 'checkbox', checked: !!v, onchange: (e) => setP(p.key, e.target.checked) });
    else if (p.type === 'expression') {
      let err = '';
      try { parseExpr(v || ''); } catch (e) { err = e.message; }
      ctl = h('div', null, h('textarea', { class: 'mono', rows: 2, onchange: (e) => setP(p.key, e.target.value) }, v || ''), err ? h('span', { class: 'err small' }, `Formula error: ${err}`) : null);
    } else ctl = h('input', { type: 'number', step: 'any', value: v ?? '', onchange: (e) => setP(p.key, e.target.value === '' ? null : Number(e.target.value)) });
    return h('label', { class: `field ${p.type === 'expression' ? 'full' : ''}` }, h('span', { class: 'field-label' }, p.label), ctl);
  };
  return h('div', { class: `method ${m.enabled ? '' : 'disabled'}` },
    h('div', { class: 'method-head' },
      h('input', { class: 'title-input', value: m.name, 'aria-label': 'Method name', onchange: (e) => { m.name = e.target.value; changed(); } }),
      badge(t.label, 'info'),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: m.enabled, onchange: (e) => { m.enabled = e.target.checked; changed(); } }), ' run'),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: m.exclude, onchange: (e) => { m.exclude = e.target.checked; changed(); } }), ' exclude flagged'),
      h('button', { class: 'btn small ghost', onclick: () => { state.library = state.library.filter((l) => l.name !== m.name); state.library.push(JSON.parse(JSON.stringify({ ...m, enabled: true }))); saveLocal(); toast(`"${m.name}" saved to your rules.`, 'ok'); render(); } }, 'Save to my rules'),
      h('button', { class: 'btn small ghost', onclick: () => { state.methods.splice(mi, 1); changed(); } }, 'Remove')),
    h('div', { class: 'grid-fields' }, t.params.map(param)),
    h('label', { class: 'field full' }, h('span', { class: 'field-label' }, 'Reference'), h('input', { value: m.reference || '', onchange: (e) => { m.reference = e.target.value; saveLocal(); } })),
    rep ? (rep.error ? h('div', { class: 'callout error' }, rep.error)
      : h('div', { class: 'method-result' },
        h('p', null, h('b', null, `${rep.nOut} flagged`), ` of ${rep.nEval} evaluated participants. `, rep.summary),
        m.type === 'goldberg' && rep.extra && rep.extra.EI_BMR_ratio ? h('div', { class: 'chart-grid' }, histogramChart(rep.extra.EI_BMR_ratio.map((v) => (v === null ? NaN : v)), { title: 'Energy intake : BMR ratio', xLabel: 'EI / BMR', flags: rep.flags })) : null)) : null);
}

// ---------------- additions ----------------
function additionsCard() {
  const a = state.additions;
  const nuts = analysedNutrients();
  return card({
    title: 'Fixed additions to usual intake',
    lead: 'Adds a fixed amount per day to participants who meet a condition — e.g. the breast-milk contribution by age. Conditions use the formula language of custom rules (ageDays, ageMonths, sex and any participant column).',
    actions: [h('label', { class: 'switch' }, h('input', { type: 'checkbox', checked: a.enabled, onchange: (e) => { a.enabled = e.target.checked; changed(); } }), h('span', null, a.enabled ? 'On' : 'Off'))],
  },
  a.enabled ? [
    h('div', { class: 'grid-fields' },
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Name'), h('input', { value: a.label, onchange: (e) => { a.label = e.target.value; changed(); } })),
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Reference / source'), h('input', { value: a.reference || '', onchange: (e) => { a.reference = e.target.value; saveLocal(); } }))),
    a.rules.map((rule, ri) => h('div', { class: 'rule' },
      h('div', { class: 'row-inline' },
        h('span', { class: 'muted' }, `Rule ${ri + 1}: when `),
        h('input', { class: 'mono wide', value: rule.condition, 'aria-label': `Condition of rule ${ri + 1}`, onchange: (e) => { rule.condition = e.target.value; changed(); } }),
        h('button', { class: 'btn small ghost', onclick: () => { a.rules.splice(ri, 1); changed(); } }, 'Remove rule')),
      h('div', { class: 'grid-fields compact' }, nuts.map((n) => h('label', { class: 'field' }, h('span', { class: 'field-label' }, n.label),
        h('input', { type: 'number', step: 'any', value: rule.values[n.key] ?? '', onchange: (e) => { if (e.target.value === '') delete rule.values[n.key]; else rule.values[n.key] = Number(e.target.value); changed(); } })))))),
    h('button', { class: 'btn small', onclick: () => { a.rules.push({ condition: 'ageDays < 365', values: {} }); changed(); } }, '+ Add rule'),
    state.postLog.length ? h('ul', { class: 'small' }, state.postLog.map((l) => h('li', null, l))) : null,
  ] : h('p', { class: 'muted small' }, 'Switch on to add fixed amounts (none are added now).'));
}

// ---------------- subgroups & summary ----------------
function subgroupCard() {
  const sg = state.subgroups;
  const vars = peopleVars().filter((v) => v !== 'sex');
  const isNum = sg.variable && [...state.ingest.people.values()].filter((p) => p[sg.variable] !== null && p[sg.variable] !== undefined && p[sg.variable] !== '').every((p) => Number.isFinite(Number(p[sg.variable])));
  const set = (patch) => { Object.assign(sg, patch); saveLocal(); render(); };
  const labels = sg.variable || sg.bySex ? [...new Set(state.table.map((r) => subgroupOf(r, sg)))].sort() : [];
  return card({ title: 'Subgroups', lead: 'Optional. Choose any participant variable; numeric variables can be cut into ranges. Group names are created from the variable name and the cut points, and can be renamed.' },
    h('div', { class: 'grid-fields' },
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Group by'), select([['', '— no subgroups —'], ...vars.map((v) => [v, prettyVar(v)])], sg.variable, (v) => set({ variable: v, cuts: [], labels: [] }))),
      sg.variable && isNum ? h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Cut points (comma separated)'),
        h('input', { value: (sg.cuts || []).join(', '), placeholder: 'e.g. 12, 24, 36', onchange: (e) => set({ cuts: e.target.value.split(',').map((x) => Number(x.trim())).filter(Number.isFinite).sort((a, b) => a - b), labels: [] }) }),
        h('span', { class: 'help' }, 'Leave empty to use each distinct value as a group.')) : null,
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Split by sex'), seg([[false, 'No'], [true, 'Yes']], !!sg.bySex, (v) => set({ bySex: v })))),
    sg.variable && isNum && sg.cuts && sg.cuts.length ? h('div', { class: 'grid-fields compact' }, Array.from({ length: sg.cuts.length + 1 }, (_, i) => {
      const auto = i === 0 ? `${prettyVar(sg.variable)} < ${sg.cuts[0]}` : i === sg.cuts.length ? `${prettyVar(sg.variable)} ≥ ${sg.cuts[i - 1]}` : `${sg.cuts[i - 1]} ≤ ${prettyVar(sg.variable)} < ${sg.cuts[i]}`;
      return h('label', { class: 'field' }, h('span', { class: 'field-label' }, `Name of group ${i + 1}`), h('input', { value: (sg.labels || [])[i] || '', placeholder: auto, onchange: (e) => { const l = [...(sg.labels || [])]; l[i] = e.target.value.trim(); set({ labels: l }); } }));
    })) : null,
    labels.length ? h('div', { class: 'chips' }, labels.map((l) => h('span', { class: 'chip static' }, l, h('span', { class: 'muted' }, ` n = ${state.table.filter((r) => subgroupOf(r, sg) === l).length}`)))) : null);
}

function summaryCard() {
  const nuts = analysedNutrients();
  const rows = state.table;
  const keep = rows.filter((r) => r.Excluded !== 'Yes');
  const sets = [['All participants', rows], ['Non-outliers', keep]];
  const sg = state.subgroups;
  if (sg.variable || sg.bySex) {
    const labels = [...new Set(rows.map((r) => subgroupOf(r, sg)))].sort();
    for (const l of labels) {
      sets.push([l, rows.filter((r) => subgroupOf(r, sg) === l)]);
      sets.push([`${l} · non-outliers`, keep.filter((r) => subgroupOf(r, sg) === l)]);
    }
  }
  const [name, chosen] = sets.find((s) => s[0] === state.summarySet) || sets[0];
  const dt = distributionTable(chosen, nuts, state.ear);
  return card({ title: 'Usual intake distribution & prevalence of inadequacy', lead: 'Enter an EAR (and optionally a UL) to get the EAR cut-point prevalence (% of usual intakes below the EAR). The cut-point method is not appropriate for iron in children and menstruating women.' },
    h('div', { class: 'row-inline' }, h('span', null, 'Show: '), select(sets.map((s) => [s[0], `${s[0]} (n = ${s[1].length})`]), name, (v) => { state.summarySet = v; render(); })),
    table([
      { label: 'Nutrient', get: (r) => r.nutrient.label },
      { label: 'n', num: true, key: 'n', d: 0 },
      { label: 'Mean', num: true, key: 'mean' }, { label: 'SD', num: true, key: 'sd' },
      { label: 'P5', num: true, key: 'p5' }, { label: 'P25', num: true, key: 'p25' }, { label: 'Median', num: true, key: 'median' }, { label: 'P75', num: true, key: 'p75' }, { label: 'P95', num: true, key: 'p95' },
      { label: 'EAR', get: (r) => earInput(r.nutrient.key, 'ear') },
      { label: '% < EAR', num: true, key: 'pctBelowEAR', d: 1 },
      { label: 'UL', get: (r) => earInput(r.nutrient.key, 'ul') },
      { label: '% > UL', num: true, key: 'pctAboveUL', d: 1 },
    ], dt));
}

function earInput(key, field) {
  const v = (state.ear[key] || {})[field];
  return h('input', { type: 'number', step: 'any', class: 'tiny', value: v ?? '', 'aria-label': `${field.toUpperCase()} for ${key}`, onchange: (e) => { state.ear[key] = { ...(state.ear[key] || {}), [field]: e.target.value === '' ? null : Number(e.target.value) }; saveLocal(); render(); } });
}

export { fmtNum };
