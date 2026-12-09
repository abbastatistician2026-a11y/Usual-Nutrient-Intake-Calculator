// Step 6 — additions (e.g. breast milk), outlier flagging methods (built-in and user-defined),
// subgroups, and the distribution / prevalence summary.
import { h, select, table, fmtNum, badge, toast } from '../dom.js';
import { state, render, go, analysedNutrients, recomputePost, saveLocal, energyKey } from '../state.js';
import { METHOD_TYPES, newMethod } from '../../core/outliers.js';
import { parseExpr } from '../../core/expr.js';
import { subgroupOf, distributionTable } from '../../core/analysis.js';
import { histogramChart } from '../charts.js';

function changed() {
  recomputePost();
  saveLocal();
  render();
}

export function viewPost() {
  if (!state.table) return h('div', { class: 'view' }, h('h1', null, 'Adjustments & outliers'), h('p', null, 'Run the analysis first.'), h('button', { class: 'btn', onclick: () => go('settings') }, '← Settings'));
  return h('div', { class: 'view' },
    h('h1', null, 'Step 6 · Adjustments, outliers and summaries'),
    additionsCard(),
    outliersCard(),
    subgroupCard(),
    summaryCard(),
    h('div', { class: 'btn-row end' },
      h('button', { class: 'btn', onclick: () => go('results') }, '← Results'),
      h('button', { class: 'btn primary', onclick: () => go(state.ingest.items.some((i) => i.instrument === 'DR') ? 'foodgroups' : 'export') }, 'Next →')));
}

// ---------------- additions ----------------
function additionsCard() {
  const a = state.additions;
  const nuts = analysedNutrients();
  return h('section', { class: 'card' },
    h('h2', null, 'Fixed additions to usual intake ', a.enabled ? badge('on', 'ok') : badge('off', '')),
    h('p', { class: 'muted' }, 'Adds a fixed amount per day to participants who meet a condition — e.g. the breast-milk contribution used in the R script (age < 270 days and 270–364 days). Conditions use the same formula language as custom outlier rules (variables: ageDays, ageMonths, sex, and any anthropometry column).'),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: a.enabled, onchange: (e) => { a.enabled = e.target.checked; changed(); } }), ' Apply additions'),
    h('div', { class: 'grid-fields' },
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Name'), h('input', { value: a.label, onchange: (e) => { a.label = e.target.value; saveLocal(); } })),
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Reference / source'), h('input', { value: a.reference || '', onchange: (e) => { a.reference = e.target.value; saveLocal(); } }))),
    a.rules.map((rule, ri) => h('div', { class: 'rule' },
      h('div', { class: 'row-inline' },
        h('span', { class: 'muted' }, `Rule ${ri + 1}: when `),
        h('input', { class: 'mono wide', value: rule.condition, onchange: (e) => { rule.condition = e.target.value; changed(); } }),
        h('button', { class: 'btn small ghost', onclick: () => { a.rules.splice(ri, 1); changed(); } }, 'Remove rule')),
      h('div', { class: 'grid-fields compact' }, nuts.map((n) => h('label', { class: 'field' }, h('span', { class: 'field-label' }, n.label),
        h('input', { type: 'number', step: 'any', value: rule.values[n.key] ?? '', onchange: (e) => { if (e.target.value === '') delete rule.values[n.key]; else rule.values[n.key] = Number(e.target.value); changed(); } })))))),
    h('button', { class: 'btn small', onclick: () => { a.rules.push({ condition: 'ageDays < 365', values: {} }); changed(); } }, '+ Add rule'),
    state.postLog.length ? h('ul', { class: 'small' }, state.postLog.map((l) => h('li', null, l))) : null);
}

// ---------------- outliers ----------------
function outliersCard() {
  const nuts = analysedNutrients();
  const vars = [...nuts.map((n) => [n.key, n.label]), ...extraVars().map((v) => [v, v])];
  const groupOpts = [['', 'all participants together'], ['sex', 'sex'], ...extraVars().filter((v) => v !== 'sex').map((v) => [v, v])];
  return h('section', { class: 'card' },
    h('h2', null, 'Outlier / plausibility flagging'),
    h('p', { class: 'muted' }, 'Each method adds a flag column (Outlier / OK / Not evaluated). Methods marked "exclude" define the non-outlier data sets in the export. You can add more methods, including your own formula with its reference; your formulas are remembered in this browser and saved in project files.'),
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
      h('div', { class: 'small' },
        h('p', null, 'The rule is a formula that is TRUE for an outlier. Use column names directly, or in backticks when they contain spaces: ', h('code', null, '`Protein.PROTCNT g`'), '.'),
        h('p', null, 'Operators: + − * / ^, comparisons < <= > >= == !=, and/or/not. Functions: log, exp, sqrt, abs, min, max, ifelse(cond, a, b). Column summaries (over all participants or within the chosen group): mean(x), sd(x), median(x), q(x, 0.99), iqr(x), mad(x).'),
        h('p', null, 'Examples:'),
        h('ul', null,
          h('li', null, h('code', null, 'log(`Energy.Kcal`) > mean(log(`Energy.Kcal`)) + 3 * sd(log(`Energy.Kcal`))')),
          h('li', null, h('code', null, '`Energy.Kcal` / weightKg > 150 or `Energy.Kcal` / weightKg < 40'), ' (energy per kg body weight)'),
          h('li', null, h('code', null, 'WHZ < -5 or WHZ > 5'), ' (WHO flags for implausible z-scores)'),
          h('li', null, h('code', null, '`Protein.PROTCNT g` * 4 / `Energy.Kcal` > 0.35'), ' (implausible protein energy share)')),
        h('p', null, 'Available participant variables: ', h('span', { class: 'mono' }, ['pid', ...extraVars()].join(', '))))));
}

function extraVars() {
  const set = new Set();
  for (const p of state.ingest.people.values()) for (const k of Object.keys(p)) if (k !== 'anthroOnly') set.add(k);
  return [...set];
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
        m.type === 'goldberg' && rep.extra.EI_BMR_ratio ? histogramChart(rep.extra.EI_BMR_ratio.map((v) => (v === null ? NaN : v)), { title: 'EI : BMR ratio', xLabel: 'Energy intake / BMR', flags: rep.flags }) : null)) : null);
}

// ---------------- subgroups & summary ----------------
function subgroupCard() {
  const sg = state.subgroups;
  const numericVars = extraVars().filter((v) => [...state.ingest.people.values()].some((p) => Number.isFinite(Number(p[v])) && p[v] !== null && p[v] !== ''));
  return h('section', { class: 'card' },
    h('h2', null, 'Subgroups for summaries and export'),
    h('div', { class: 'grid-fields' },
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Grouping variable'), select([['', '— none —'], ...numericVars.map((v) => [v, v])], sg.variable, (v) => { sg.variable = v; saveLocal(); render(); })),
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Cut points (comma separated)'),
        h('input', { value: (sg.cuts || []).join(', '), onchange: (e) => { sg.cuts = e.target.value.split(',').map((x) => Number(x.trim())).filter(Number.isFinite).sort((a, b) => a - b); sg.labels = []; saveLocal(); render(); } })),
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Labels (comma separated, one more than cut points)'),
        h('input', { value: (sg.labels || []).join(', '), onchange: (e) => { sg.labels = e.target.value.split(',').map((x) => x.trim()); saveLocal(); render(); } })),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: sg.bySex, onchange: (e) => { sg.bySex = e.target.checked; saveLocal(); render(); } }), ' Also split by sex')),
    h('p', { class: 'small muted' }, 'The R script split at 912.5 days (= 30 months): "<30 months" and "30+ months".'));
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
      sets.push([`${l}`, rows.filter((r) => subgroupOf(r, sg) === l)]);
      sets.push([`${l} · non-outliers`, keep.filter((r) => subgroupOf(r, sg) === l)]);
    }
  }
  const [name, chosen] = sets.find((s) => s[0] === state.summarySet) || sets[0];
  const dt = distributionTable(chosen, nuts, state.ear);
  return h('section', { class: 'card' },
    h('h2', null, 'Usual intake distribution and prevalence of inadequacy'),
    h('div', { class: 'row-inline' }, h('span', null, 'Show: '), select(sets.map((s) => [s[0], `${s[0]} (n = ${s[1].length})`]), name, (v) => { state.summarySet = v; render(); }),
      h('span', { class: 'muted small' }, ` ${rows.length - keep.length} participant(s) excluded as outliers.`)),
    h('p', { class: 'small muted' }, 'Enter an EAR (and optionally a UL) to get the EAR cut-point prevalence of inadequacy (% of usual intakes below the EAR). The cut-point method is not appropriate for iron in children and menstruating women (use the probability approach).'),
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
  return h('input', { type: 'number', step: 'any', class: 'tiny', value: v ?? '', 'aria-label': field.toUpperCase(), onchange: (e) => { state.ear[key] = { ...(state.ear[key] || {}), [field]: e.target.value === '' ? null : Number(e.target.value) }; saveLocal(); render(); } });
}

export { fmtNum };
