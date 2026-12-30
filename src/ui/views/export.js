// Step 7 — export: the six-sheet Excel workbook (with optional plots and model summary), a
// methods & results report, CSV and the project file.
import { h, download, toast, fmtNum } from '../dom.js';
import { state, go, analysedNutrients, nutrientInfo, projectJson, applyProject, render, recomputePost, saveLocal } from '../state.js';
import { writeXlsx, escapeXml } from '../../io/xlsx.js';
import { toCsv } from '../../io/table.js';
import { buildSixSheets, modelSummarySheet, plotsSheet } from '../../core/export6.js';
import { missingItems, missingSheet } from '../../core/missing.js';
import { METHOD_TYPES } from '../../core/outliers.js';
import { famName } from '../../core/usual.js';
import { summary } from '../../stats/describe.js';
import { svgToPng } from '../charts.js';
import { comparisonFigures, assumptionFigures, usualFigure } from '../figures.js';
import { SECTIONS, DOC_CSS, DOC_TITLE } from '../../docs/methods.js';
import { page, card, callout, empty } from '../layout.js';
import { APP_VERSION } from './help.js';

const SHEETS = [
  ['Usual_Intake', 'Usual intake per participant', 'Participant ID, age, sex and anthropometry first, then the usual intake of every nutrient, energy required and energy gap (when weight and energy are known), an "Outlier" column and one flag column per method.'],
  ['FoodGroup_Usual_Intake', 'Food-group usual intake', 'Usual intake from each selected food group (IFCT / FFQ groups), one row per participant.'],
  ['DR_Items_Nutrients', '24-h recall — items', 'The recall data exactly as imported, plus the matched food, food group, grams used and the nutrients of every item.'],
  ['DR_Items_Per_Participant', '24-h recall — items per participant', 'One row per recipe or food eaten, sorted by participant and recall day, with its grams and nutrients. Rows sharing a DR_ID are one recipe: only the first row is used, so nutrients are not counted twice.'],
  ['DR_Ingredients', '24-h recall — ingredients', 'Each recipe eaten split into its ingredients (from the recipe database), with the raw grams and nutrients of every ingredient. Single foods appear as one row. The ingredient rows of a recipe add up to the recipe.'],
  ['DR_Per_Participant', '24-h recall — per participant', 'Nutrient totals per participant (mean of recall days, or one row per day).'],
  ['FFQ_Items_Nutrients', 'FFQ — items', 'The FFQ data as imported, plus FFQ food group, the mapped group, grams per day and nutrients.'],
  ['FFQ_Per_Participant', 'FFQ — per participant', 'FFQ nutrient intake per day, one row per participant.'],
];

function ctx() {
  return {
    people: state.ingest.people, nutrients: analysedNutrients(), table: state.table, methods: state.methods,
    fgResults: state.fg.results, ingest: state.ingest,
    files: state.files.filter((f) => f.role !== 'ignore').map((f) => ({ name: f.name, columns: f.columns, role: f.role })),
    ffqMap: state.fg.ffqMap || {}, options: state.exportOpts,
  };
}

async function plotImages(onStep) {
  const o = state.exportOpts;
  const out = [];
  const host = h('div', { style: { position: 'fixed', left: '-10000px', top: '0', width: '900px' }, 'aria-hidden': 'true' });
  document.body.appendChild(host);
  try {
    for (const key of o.plotNutrients) {
      const r = state.results.find((x) => x.nutrient === key && !x.error);
      if (!r) continue;
      const unit = nutrientInfo(key).unit;
      const figs = [];
      if (o.plotKinds.compare) figs.push(...comparisonFigures(r, unit));
      if (o.plotKinds.assumptions) figs.push(...assumptionFigures(r, unit));
      if (o.plotKinds.usual) figs.push(usualFigure(r, unit, state.table.map((x) => x[key]).filter(Number.isFinite)));
      out.push({ section: r.label });
      for (const f of figs) {
        if (!f || !f._svg) continue;
        host.appendChild(f);
        if (onStep) onStep(`${r.label}: ${(f._export && f._export.title) || 'plot'}`);
        const img = await svgToPng(f._svg, 2);
        out.push({ title: (f._export && f._export.title) || r.label, png: img.png, width: img.width, height: img.height });
        host.removeChild(f);
      }
    }
  } finally { host.remove(); }
  return out;
}

export async function buildWorkbook() {
  const sheets = buildSixSheets(ctx());
  const o = state.exportOpts;
  if (o.modelSheet) sheets.push(modelSummarySheet(state.results, state.fg.results || []));
  const miss = missingItems(state.ingest);
  if (miss.length) sheets.push(missingSheet(miss));
  if (o.plotNutrients.length && Object.values(o.plotKinds).some(Boolean)) {
    const imgs = await plotImages((m) => { const el = document.getElementById('busy-msg'); if (el) el.textContent = `Drawing ${m}`; });
    if (imgs.some((i) => i.png)) sheets.push(plotsSheet(imgs));
  }
  return writeXlsx(sheets);
}

export function methodsReport() {
  const s = state.settings;
  const esc = escapeXml;
  const p = [];
  p.push(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Usual intake — methods and results</title><style>${DOC_CSS}
  body{max-width:980px;margin:32px auto;padding:0 22px} table{border-collapse:collapse;margin:8px 0;font-size:13px} td,th{border:1px solid #d9e2e0;padding:4px 8px;text-align:left} th{background:#eef7f5} .note{color:#9a5b00}.muted{color:#5b6b68} h1{font-size:24px;line-height:1.3;color:#0b5f59} h3{margin:18px 0 6px} table{width:100%} td.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap} @media (max-width:700px){table{display:block;overflow-x:auto}} @media print{body{margin:0;max-width:none;font-size:11.5px} table{font-size:11px} thead{display:table-header-group} tr{break-inside:avoid} h2,h3{break-after:avoid} .page-start{break-before:page}}</style></head><body class="doc-body">`);
  p.push(`<h1>Usual nutrient intake — methods and results</h1><p class="muted">Generated ${esc(new Date().toLocaleString())} by the Usual Intake Calculator ${APP_VERSION}. ${state.table.length} participants; ${state.table.filter((r) => r.Excluded === 'Yes').length} flagged as outliers by excluding methods.</p>`);
  const stats = new Map(state.results.map((r) => [r.nutrient, summary(state.table.map((x) => x[r.nutrient]).filter(Number.isFinite))]));
  // what a reader needs first: the answers, then anything to check
  p.push('<h2>Usual intake</h2><table><thead><tr><th>Nutrient</th><th>Participants</th><th>Mean (SD)</th><th>Median (Q1, Q3)</th></tr></thead><tbody>');
  for (const r of state.results) {
    const sm = stats.get(r.nutrient);
    p.push(`<tr><td>${esc(r.label)}</td>${!r.error && sm.n
      ? `<td class="num">${sm.n}</td><td class="num">${fmtNum(sm.mean, 1)} (${fmtNum(sm.sd, 1)})</td><td class="num">${fmtNum(sm.median, 1)} (${fmtNum(sm.p25, 1)}, ${fmtNum(sm.p75, 1)})</td>`
      : '<td colspan="3">not estimated</td>'}</tr>`);
  }
  p.push('</tbody></table>');
  const checks = state.results.flatMap((r) => [r.error, ...(r.warnings || [])].filter(Boolean).map((w) => `<li><b>${esc(r.label)}:</b> ${esc(w)}</li>`));
  if (checks.length) p.push(`<h2>Please check</h2><ul class="note">${checks.join('')}</ul>`);
  p.push('<h2>Analysis</h2>');
  p.push(`<p>${s.design === 'dr_ffq'
    ? `Each participant contributed one 24-hour dietary recall and a food frequency questionnaire (FFQ) converted to a daily intake. The FFQ values were used to estimate the within-person variance${s.instrumentEffect ? ', with a fixed instrument effect so that systematic FFQ–recall differences are not counted as within-person variation' : ''}; usual intakes were predicted from the 24-hour recall values.`
    : `Participants contributed one or more 24-hour recalls; all recall days were used.${s.sequenceEffect ? ' A fixed effect for first vs later recalls was included, with the first recall as reference.' : ''}`}</p>`);
  p.push(`<p>For each nutrient a gamma generalised linear mixed model (log link, ${s.nAGQ === 1 ? 'Laplace approximation' : `adaptive Gauss–Hermite quadrature with ${s.nAGQ} nodes`}), a log-normal linear mixed model and, for reference, a normal linear mixed model were fitted with a random person effect. They were compared by AIC on the original scale and by goodness-of-fit metrics of the implied single-day distribution (Kolmogorov–Smirnov, Anderson–Darling, Cramér–von Mises, percentile error). ${s.distribution === 'auto' ? 'The skewed model with the lower AIC was used unless changed by the analyst' : `The ${s.distribution} model was used`}${Object.keys(s.distributionOverrides || {}).length ? ` (analyst choices: ${Object.entries(s.distributionOverrides).map(([k, v]) => `${esc(nutrientInfo(k).label)} ${v}`).join(', ')})` : ''}. Person deviations were shrunk with ${s.shrinkage === 'nrc' ? 'the NRC/ISU factor √(σ²b/(σ²b + σ²w/n))' : 'the BLUP factor σ²b/(σ²b + σ²w/n)'} and back-transformed.</p>`);
  p.push(`<p>Zeros were counted on 24-hour recall days. Nutrients with ${s.zeroThresholdPct}% zeros or fewer had zeros replaced by ${s.imputeRule === 'half_min' ? 'half the smallest positive value' : s.imputeRule === 'fixed' ? `the value ${s.imputeFixed}` : `the mean of positive values ÷ ${Number(s.imputeDivisor).toLocaleString()}`}. ${s.twoPart ? `Above ${s.zeroThresholdPct}%, the two-part mixture distribution method was used (Joseph et al. 2025): consumption days were modelled with a ${s.consumptionModel === 'binomial' ? 'binomial' : 'beta-binomial'} distribution and usual intake = probability of consumption × usual amount on consumption days.` : ''}</p>`);
  const gaps = state.table.map((x) => x['Energy|gap']).filter(Number.isFinite);
  if (gaps.length) {
    const g = summary(gaps);
    p.push(`<p><b>Energy gap</b> = energy required − usual energy intake, with energy required = ${state.energy.perKg} kcal × body weight (kg) per day. ${g.n} participants: mean ${fmtNum(g.mean, 1)} (SD ${fmtNum(g.sd, 1)}) kcal/day, median ${fmtNum(g.median, 1)} (${fmtNum(g.p25, 1)}, ${fmtNum(g.p75, 1)}); ${fmtNum((100 * gaps.filter((v) => v > 0).length) / g.n, 1)}% are below the requirement. Breast milk counts only if it was added to the intake.</p>`);
  }
  if (state.additions.enabled) p.push(`<p>${esc(state.additions.label)}: ${state.postLog.map(esc).join(' ')} ${esc(state.additions.reference || '')}</p>`);
  const om = state.methods.filter((m) => m.enabled);
  if (om.length) {
    p.push('<h3>Outlier flagging</h3><ul>');
    for (const m of om) {
      const rep = state.reports.find((r) => r.method === m);
      p.push(`<li><b>${esc(m.name)}</b> (${esc(METHOD_TYPES[m.type].label)}${m.exclude ? '; excluding' : '; flag only'}): ${rep ? esc(rep.error || `${rep.nOut} of ${rep.nEval} flagged. ${rep.summary}`) : ''} ${m.reference ? `<span class="muted">Reference: ${esc(m.reference)}</span>` : ''}</li>`);
    }
    p.push('</ul>');
  }
  p.push('<h2>Model details</h2><table><thead><tr><th>Nutrient</th><th>Zeros % (recall days)</th><th>Model</th><th>Distribution</th><th>AIC gamma</th><th>AIC log-normal</th><th>KS D (used)</th><th>Between-person variance</th><th>Within-person variance</th></tr></thead><tbody>');
  for (const r of state.results) {
    const m = r.metrics || {};
    p.push(`<tr><td>${esc(r.label)}</td><td class="num">${fmtNum(r.zeroPct, 1)}</td><td>${esc(r.error ? 'not estimated' : r.modelType)}</td><td>${r.family ? famName(r.family) : ''}</td><td class="num">${fmtNum(m.gamma?.aic, 1)}</td><td class="num">${fmtNum(m.lognormal?.aic, 1)}</td><td class="num">${fmtNum(m[r.family]?.ksD, 3)}</td><td class="num">${r.chosen ? r.chosen.sigma2b.toPrecision(3) : ''}</td><td class="num">${r.chosen ? r.chosen.sigma2w.toPrecision(3) : ''}</td></tr>`);
  }
  p.push('</tbody></table>');
  p.push('<h2 class="page-start">Steps for each nutrient</h2>');
  for (const r of state.results) {
    p.push(`<h3>${esc(r.label)}</h3><ol>`);
    for (const st of r.steps) p.push(`<li><b>${esc(st.title)}.</b> ${esc(st.text)}</li>`);
    p.push('</ol>');
  }
  p.push(`<h1 class="page-start">${esc(DOC_TITLE)}</h1>`);
  for (const sec of SECTIONS) p.push(`<section><h2>${esc(sec.title)}</h2>${sec.html}</section>`);
  p.push('</body></html>');
  return new Blob([p.join('\n')], { type: 'text/html' });
}

export function viewExport() {
  if (!state.table) return page({ eyebrow: 'Step 7', title: 'Export' }, empty('⇩', 'Approve the models first.', h('button', { class: 'btn primary', onclick: () => go('model') }, '← Assumptions & models')));
  const o = state.exportOpts;
  const stamp = new Date().toISOString().slice(0, 10);
  const nuts = analysedNutrients();
  const setO = (patch) => { Object.assign(o, patch); saveLocal(); render(); };
  const projInput = h('input', { type: 'file', accept: '.json', hidden: true, onchange: async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try { applyProject(JSON.parse(await f.text())); recomputePost(); toast('Project settings loaded.', 'ok'); render(); } catch (err) { toast(`Could not read the project file: ${err.message}`, 'error'); }
  } });
  const nPlots = o.plotNutrients.length * ((o.plotKinds.compare ? 3 : 0) + (o.plotKinds.assumptions ? 3 : 0) + (o.plotKinds.usual ? 1 : 0));
  const fgNote = !state.fg.results ? 'not calculated yet (the sheet will contain a note)' : state.fg.stale ? 'out of date' : `${new Set(state.fg.results.map((r) => r.group)).size} group(s)`;
  return page({
    eyebrow: 'Step 7', title: 'Export results',
    sub: 'Download the Excel workbook, optionally with plots for chosen nutrients, plus a methods & results report and a project file to repeat the analysis.',
    back: { label: 'Food groups', go: 'foodgroups' },
  },
  card({ title: 'Excel workbook', lead: 'Eight sheets, always in this order:' },
    h('div', { class: 'export-sheets' }, SHEETS.map(([name, title, text], i) => h('div', { class: 'export-sheet' }, h('span', { class: 'n' }, String(i + 1)),
      h('div', null, h('b', null, title), h('div', null, h('code', { class: 'small' }, name)), h('p', { class: 'small muted' }, text),
        name === 'FoodGroup_Usual_Intake' ? h('p', { class: 'small' }, `Food groups: ${fgNote}. `, h('button', { class: 'linklike', onclick: () => go('foodgroups') }, 'Open food groups')) : null)))),
    h('h3', null, 'Options'),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: o.details, onchange: (e) => setO({ details: e.target.checked }) }), ' Sheet 1: add the observed recall value and P(consumption) of each nutrient'),
    h('br'),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: o.drPerDay, onchange: (e) => setO({ drPerDay: e.target.checked }) }), ' Sheet 4: one row per recall day instead of the mean per participant'),
    h('br'),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: o.modelSheet, onchange: (e) => setO({ modelSheet: e.target.checked }) }), ' Add a "Model_Summary" sheet (model, AIC and error metrics per nutrient and food group)'),
    h('h3', null, 'Plots (optional)'),
    h('p', { class: 'small muted' }, 'Choose nutrients to add a "Plots" sheet with their figures as images.'),
    h('div', { class: 'chips' }, nuts.map((n) => h('label', { class: `chip ${o.plotNutrients.includes(n.key) ? 'on' : ''}` },
      h('input', { type: 'checkbox', checked: o.plotNutrients.includes(n.key), onchange: (e) => setO({ plotNutrients: e.target.checked ? [...o.plotNutrients, n.key] : o.plotNutrients.filter((k) => k !== n.key) }) }), n.label))),
    o.plotNutrients.length ? [h('p', { class: 'small muted' }, 'Which plots:'), h('div', { class: 'chips' },
      [['compare', 'Model comparison (3)'], ['assumptions', 'Assumption checks (3–4)'], ['usual', 'Observed vs usual intake (1)']].map(([k, l]) => h('label', { class: `chip ${o.plotKinds[k] ? 'on' : ''}` },
        h('input', { type: 'checkbox', checked: o.plotKinds[k], onchange: (e) => setO({ plotKinds: { ...o.plotKinds, [k]: e.target.checked } }) }), l)))] : null,
    state.fg.stale ? callout('warn', 'Food-group results were calculated with older model settings; recalculate them in the Food groups step before exporting.') : null,
    h('div', { class: 'btn-row' }, h('button', { class: 'btn primary big', onclick: async () => {
      state.busy = 'Building the workbook…';
      render();
      try { download(await buildWorkbook(), `Usual_intake_${stamp}.xlsx`); toast('Workbook downloaded.', 'ok'); } catch (e) { console.error(e); toast(`Export failed: ${e.message}`, 'error', 8000); }
      state.busy = null;
      render();
    } }, '⇩ Download Excel workbook'), nPlots ? h('span', { class: 'muted small' }, `includes about ${nPlots} plot(s)`) : null)),
  card({ title: 'Other downloads' },
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn', onclick: () => download(methodsReport(), `Usual_intake_methods_report_${stamp}.html`) }, 'Methods & results report (HTML, printable)'),
      h('button', { class: 'btn', onclick: () => {
        const sh = buildSixSheets(ctx())[0];
        download(new Blob([toCsv(sh.columns, sh.rows)], { type: 'text/csv' }), `Usual_intake_${stamp}.csv`);
      } }, 'Usual intake (CSV)'))),
  card({ title: 'Project file', lead: 'Saves column choices, model settings, additions, outlier methods (including your own rules), subgroups, EAR values and food-group choices — not the data. Load it next time to repeat the analysis.' },
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn', onclick: () => download(new Blob([JSON.stringify(projectJson(), null, 2)], { type: 'application/json' }), `Usual_intake_project_${stamp}.json`) }, 'Save project file'),
      h('button', { class: 'btn ghost', onclick: () => projInput.click() }, 'Load project file…'), projInput)));
}
