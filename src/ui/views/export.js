// Step 8 — export: Excel workbook, CSV, methods report and project file.
import { h, download, toast } from '../dom.js';
import { state, go, analysedNutrients, nutrientInfo, projectJson, applyProject, render, recomputePost } from '../state.js';
import { writeXlsx, escapeXml } from '../../io/xlsx.js';
import { toCsv } from '../../io/table.js';
import { subgroupOf, distributionTable } from '../../core/analysis.js';
import { METHOD_TYPES } from '../../core/outliers.js';
import { famName } from '../../core/usual.js';
import { summary } from '../../stats/describe.js';
import { computeFoodGroups } from './foodgroups.js';
import { APP_VERSION, REFERENCES } from './help.js';

const META_ORDER = ['pid', 'sex', 'ageMonths', 'ageDays', 'ageYears', 'weightKg', 'heightCm', 'WHZ'];

function participantColumns(rows) {
  const nuts = analysedNutrients().map((n) => n.key);
  const all = new Set();
  rows.forEach((r) => Object.keys(r).forEach((k) => all.add(k)));
  const meta = [...META_ORDER.filter((k) => all.has(k)), ...[...all].filter((k) => !META_ORDER.includes(k) && !nuts.includes(k) && !k.includes(' | ') && !k.startsWith('Flag: ') && k !== 'Excluded')];
  const flags = [...all].filter((k) => k.startsWith('Flag: ') || (k.includes(' | ') && !nuts.some((n) => k.startsWith(`${n} |`))));
  return { main: [...meta, ...flags, 'Excluded', ...nuts], details: ['pid', ...[...all].filter((k) => nuts.some((n) => k.startsWith(`${n} |`)))] };
}

function relabel(cols) {
  const nm = new Map(analysedNutrients().map((n) => [n.key, n.key]));
  return cols.map((c) => (c === 'pid' ? 'Participant ID' : nm.get(c) || c));
}

function rowsAsArrays(rows, cols) {
  return rows.map((r) => cols.map((c) => {
    const v = r[c];
    return typeof v === 'number' && Number.isFinite(v) ? Number(v.toPrecision(10)) : v ?? null;
  }));
}

function statsText(v) {
  const s = summary(v.filter(Number.isFinite));
  if (!s.n) return ['-', '-'];
  const d = Math.abs(s.mean) >= 10 ? 1 : 2;
  return [`${s.mean.toFixed(d)} ± ${s.sd.toFixed(d)}`, `${s.median.toFixed(d)} (${s.p25.toFixed(d)}, ${s.p75.toFixed(d)})`];
}

export async function buildWorkbook() {
  const rows = state.table;
  const nuts = analysedNutrients();
  const { main, details } = participantColumns(rows);
  const sheets = [];
  const settingsRows = Object.entries(state.settings).map(([k, v]) => [k, typeof v === 'object' ? JSON.stringify(v) : String(v)]);
  sheets.push({
    name: 'README', columns: ['Item', 'Value'], widths: [32, 120],
    rows: [
      ['Produced by', `Usual Intake Calculator ${APP_VERSION} (offline)`],
      ['Date', new Date().toISOString().slice(0, 19).replace('T', ' ')],
      ['Study design', state.settings.design === 'dr_ffq' ? 'One 24-h recall + FFQ converted to a day' : 'Repeated 24-h recalls'],
      ['Participants with usual intake', rows.length],
      ['Excluded as outliers', rows.filter((r) => r.Excluded === 'Yes').length],
      ['Method', 'Measurement-error model with person random effect (gamma GLMM with log link or log-normal LMM chosen by AIC); NRC/ISU shrinkage; two-part beta-binomial × amount model when zeros exceed the threshold (Joseph et al. 2025). See sheets Model_Results, Calculation_Steps and Assumption_Checks.'],
      ['Sheets', 'Overall / subgroup sheets: one row per participant, usual intake per day for each nutrient (after additions). "Non-outlier" sheets exclude participants flagged by methods marked "exclude".'],
      ...state.postLog.map((l, i) => [i ? '' : 'Additions applied', l]),
    ],
  });
  sheets.push({ name: 'Settings', columns: ['Setting', 'Value'], rows: settingsRows });
  sheets.push({
    name: 'Model_Results',
    columns: ['Nutrient', 'Label', 'Zero_Percent', 'Model', 'Distribution', 'Group_Mean_Log', 'Var_Between', 'Var_Within', 'Variance_Ratio', 'Mean_Shrinkage', 'Gamma_Shape', 'AIC_Gamma', 'AIC_Lognormal', 'AIC_Normal', 'Consumption_Model', 'BB_alpha', 'BB_beta', 'BB_rho', 'N_obs', 'N_participants', 'N_with_repeats', 'Usual_Mean', 'Usual_SD', 'Usual_Median', 'Notes', 'Error'],
    rows: state.results.map((r) => [
      r.nutrient, r.label, r.zeroPct ?? null, r.modelType || null, r.family ? famName(r.family) : null,
      r.chosen?.beta[0] ?? null, r.chosen?.sigma2b ?? null, r.chosen?.sigma2w ?? null, r.chosen ? r.chosen.sigma2w / r.chosen.sigma2b : null,
      r.meanShrink ?? null, r.chosen?.shape ?? null, r.fits?.gamma?.aic ?? null, r.fits?.lognormal?.aic ?? null, r.fits?.normal?.aic ?? null,
      r.consumption?.chosen ?? null, r.consumption?.betaBinomial?.alpha ?? null, r.consumption?.betaBinomial?.beta ?? null, r.consumption?.betaBinomial?.rho ?? null,
      r.nObs ?? null, r.nPersons ?? null, r.nRepeat ?? null, r.usualSummary?.mean ?? null, r.usualSummary?.sd ?? null, r.usualSummary?.median ?? null,
      (r.warnings || []).join(' | '), r.error || null,
    ]),
  });
  sheets.push({
    name: 'Calculation_Steps', columns: ['Nutrient', 'Step', 'Explanation'], widths: [26, 26, 140],
    rows: state.results.flatMap((r) => [...r.steps.map((s) => [r.label, s.title, s.text]), ...(r.warnings || []).map((w) => [r.label, 'Note', w])]),
  });
  sheets.push({
    name: 'Assumption_Checks',
    columns: ['Nutrient', 'Skewness', 'SW_W', 'SW_p', 'Log_Skewness', 'Log_SW_W', 'Log_SW_p', 'PersonEffects_SW_W', 'PersonEffects_SW_p', 'Within_SW_p', 'MeanSD_r', 'MeanSD_p', 'FFQ_DR_ratio', 'FFQ_DR_log_r', 'Consumption_chi2', 'Consumption_df', 'Consumption_p', 'Prob_Amount_r', 'Prob_Amount_p'],
    rows: state.results.filter((r) => !r.error).map((r) => {
      const d = r.diag;
      return [r.label, r.checks.raw.skewness, r.checks.raw.W, r.checks.raw.p, r.checks.log.skewness, r.checks.log.W, r.checks.log.p,
        d.randomEffects.sw.W, d.randomEffects.sw.p, d.within.sw.p, d.homoscedasticity.r, d.homoscedasticity.p,
        d.instrument ? d.instrument.ratio : null, d.instrument ? d.instrument.correlation.r : null,
        r.consumption ? r.consumption.freq.chiSquare : null, r.consumption ? r.consumption.freq.df : null, r.consumption ? r.consumption.freq.p : null,
        d.independence ? d.independence.r : null, d.independence ? d.independence.p : null];
    }),
  });
  // participant sheets
  const keep = rows.filter((r) => r.Excluded !== 'Yes');
  sheets.push({ name: 'Overall', columns: relabel(main), rows: rowsAsArrays(rows, main) });
  const sg = state.subgroups;
  const labels = sg.variable || sg.bySex ? [...new Set(rows.map((r) => subgroupOf(r, sg)))].sort() : [];
  for (const l of labels) sheets.push({ name: l, columns: relabel(main), rows: rowsAsArrays(rows.filter((r) => subgroupOf(r, sg) === l), main) });
  sheets.push({ name: 'Non-outlier Overall', columns: relabel(main), rows: rowsAsArrays(keep, main) });
  for (const l of labels) sheets.push({ name: `Non-outlier ${l}`, columns: relabel(main), rows: rowsAsArrays(keep.filter((r) => subgroupOf(r, sg) === l), main) });
  sheets.push({ name: 'Usual_Intake_Details', columns: relabel(details), rows: rowsAsArrays(rows, details) });
  // distribution summary
  const sets = [['All', rows], ['Non-outliers', keep], ...labels.flatMap((l) => [[l, rows.filter((r) => subgroupOf(r, sg) === l)], [`${l} non-outliers`, keep.filter((r) => subgroupOf(r, sg) === l)]])];
  sheets.push({
    name: 'Distribution_Summary',
    columns: ['Group', 'Nutrient', 'n', 'Mean', 'SD', 'P5', 'P10', 'P25', 'Median', 'P75', 'P90', 'P95', 'EAR', 'Pct_below_EAR', 'UL', 'Pct_above_UL'],
    rows: sets.flatMap(([g, rs]) => distributionTable(rs, nuts, state.ear).map((d) => [g, d.nutrient.label, d.n, d.mean, d.sd, d.p5, d.p10, d.p25, d.median, d.p75, d.p90, d.p95, state.ear[d.nutrient.key]?.ear ?? null, d.pctBelowEAR, state.ear[d.nutrient.key]?.ul ?? null, d.pctAboveUL])),
  });
  // DR / FFQ / usual summary (as the R script's Nutrient_Intake_Summary_Table)
  const obs = state.ingest.observations;
  sheets.push({
    name: 'Summary_DR_FFQ_Usual',
    columns: ['Nutrient', 'DR (Mean ± SD)', 'DR Median (Q1, Q3)', 'FFQ (Mean ± SD)', 'FFQ Median (Q1, Q3)', 'Usual Intake (Mean ± SD)', 'Usual Intake Median (Q1, Q3)'],
    rows: nuts.map((n) => [n.label,
      ...statsText(obs.filter((o) => o.instrument === 'DR').map((o) => o.values[n.key])),
      ...statsText(obs.filter((o) => o.instrument === 'FFQ').map((o) => o.values[n.key])),
      ...statsText(rows.map((r) => r[n.key]))]),
  });
  sheets.push({
    name: 'Outlier_Methods', columns: ['Method', 'Type', 'Run', 'Exclude', 'Parameters', 'Flagged', 'Evaluated', 'Result', 'Reference'],
    rows: state.methods.map((m) => {
      const rep = state.reports.find((r) => r.method === m);
      return [m.name, METHOD_TYPES[m.type].label, m.enabled ? 'Yes' : 'No', m.exclude ? 'Yes' : 'No', JSON.stringify(m.params), rep ? rep.nOut : null, rep ? rep.nEval : null, rep ? rep.error || rep.summary : null, m.reference || ''];
    }),
  });
  if (state.additions) {
    sheets.push({
      name: 'Additions', columns: ['Enabled', 'Name', 'Condition', 'Nutrient', 'Amount_per_day', 'Reference'],
      rows: state.additions.rules.flatMap((r) => Object.entries(r.values).map(([k, v]) => [state.additions.enabled ? 'Yes' : 'No', state.additions.label, r.condition, k, v, state.additions.reference || ''])),
    });
  }
  const fg = computeFoodGroups();
  if (fg) {
    const keys = state.dbIndex.keys;
    sheets.push({ name: 'FoodGroup_Mean', columns: ['Food group', 'Consumers', 'Grams', ...keys], rows: fg.totals.map((t) => [t.group, t.consumers, t.grams, ...keys.map((k) => t[k])]) });
    sheets.push({ name: 'FoodGroup_Percent', columns: ['Food group', ...keys], rows: fg.pct.map((t) => [t.group, ...keys.map((k) => t[k])]) });
    sheets.push({ name: 'FoodGroup_Participant', columns: ['Participant ID', 'Food group', 'Recall days', 'Grams', ...keys], rows: fg.perPerson.map((t) => [t.pid, t.group, t.days, t.grams, ...keys.map((k) => t[k])]) });
  }
  const ing = state.ingest;
  if (ing.items.length) {
    const keys = state.dbIndex ? state.dbIndex.keys : [];
    const cols = ['file', 'row', 'pid', 'instrument', 'dayKey', 'code', 'name', 'recordedName', 'itemType', 'source', 'group', 'meal', 'qty', 'unit', 'grams', 'gramsHow', 'match'];
    sheets.push({ name: 'Item_Nutrients', columns: [...cols, ...keys], rows: ing.items.map((r) => [...cols.map((c) => (r[c] === undefined ? null : r[c])), ...keys.map((k) => (r.nutrients || {})[k] ?? null)]) });
  }
  const allKeys = ing.nutrientsPresent;
  sheets.push({ name: 'Daily_Totals', columns: ['Participant ID', 'Instrument', 'Day', 'Day number', ...allKeys], rows: ing.observations.map((o) => [o.pid, o.instrument, o.dayKey, o.day, ...allKeys.map((k) => o.values[k] ?? null)]) });
  if (ing.issues.length) sheets.push({ name: 'Data_Issues', columns: ['Severity', 'Issue', 'File', 'Row', 'Participant', 'Detail'], rows: ing.issues.map((i) => [i.severity, i.issue, i.file, i.row ?? null, i.pid ?? null, i.detail ?? null]) });
  sheets.push({ name: 'References', columns: ['Reference'], widths: [160], rows: REFERENCES.map((r) => [r]) });
  return writeXlsx(sheets);
}

export function methodsReport() {
  const s = state.settings;
  const esc = escapeXml;
  const parts = [];
  parts.push(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Usual intake — methods and results</title><style>
  body{font:14px/1.55 system-ui,Segoe UI,Arial,sans-serif;max-width:960px;margin:32px auto;padding:0 20px;color:#14211b}
  h1{font-size:24px}h2{font-size:19px;margin-top:28px;border-bottom:1px solid #dfe5e1;padding-bottom:4px}h3{font-size:16px;margin-bottom:4px}
  table{border-collapse:collapse;margin:8px 0;font-size:13px}td,th{border:1px solid #dfe5e1;padding:4px 8px;text-align:left}th{background:#eef5f1}
  .note{color:#8a5a00}.muted{color:#5d6b64}</style></head><body>`);
  parts.push(`<h1>Usual nutrient intake — methods and results</h1><p class="muted">Generated ${esc(new Date().toLocaleString())} by the Usual Intake Calculator ${APP_VERSION}. ${state.table.length} participants; ${state.table.filter((r) => r.Excluded === 'Yes').length} excluded as outliers.</p>`);
  parts.push('<h2>Statistical methods</h2>');
  parts.push(`<p>${s.design === 'dr_ffq'
    ? 'Each participant contributed one 24-hour dietary recall (DR) and a food frequency questionnaire (FFQ) converted to a daily intake. The FFQ values were used to estimate the within-person variance' + (s.instrumentEffect ? ', with a fixed effect for instrument (FFQ vs DR) so that systematic differences between the instruments are not counted as within-person variation' : '') + '; usual intakes were predicted from the DR values.'
    : 'Participants contributed one or more 24-hour dietary recalls; all recall days were used.' + (s.sequenceEffect ? ' A fixed effect for first vs later recalls was included, with the first recall as reference.' : '')}</p>`);
  parts.push(`<p>Usual intake was estimated with a measurement-error model with a random person effect. For each nutrient a gamma generalised linear mixed model with log link (maximum likelihood, ${s.nAGQ === 1 ? 'Laplace approximation' : `adaptive Gauss–Hermite quadrature with ${s.nAGQ} nodes`}) and a log-normal linear mixed model (REML) were fitted${s.distribution === 'auto' ? ', and the model with the lower Akaike information criterion on the original intake scale was used' : `; the ${s.distribution} model was used`}. Each participant's deviation from the group mean on the log scale was shrunk with ${s.shrinkage === 'nrc' ? 'the NRC/ISU factor √(σ²b/(σ²b + σ²w/n))' : 'the BLUP factor σ²b/(σ²b + σ²w/n)'} and back-transformed${s.lognormalBackTransform === 'mean' ? ' (log-normal: adding σ²w/2 to obtain the mean)' : ''}. For the gamma model the within-person variance on the log scale is ψ′(ν)${s.gammaCentering === 'exact' ? ', and log means were centred with the exact expectation ψ(nν) − log(nν)' : ''}.</p>`);
  parts.push(`<p>Nutrients with no zero intakes were modelled directly. When zero intakes made up ${s.zeroThresholdPct}% or less of values, zeros were replaced by ${s.imputeRule === 'half_min' ? 'half the smallest positive value' : s.imputeRule === 'fixed' ? `the value ${s.imputeFixed}` : `the mean of positive values divided by ${Number(s.imputeDivisor).toLocaleString()}`}. ${s.twoPart ? `Above ${s.zeroThresholdPct}%, the two-part mixture distribution method of Joseph et al. (2025) was used: the number of consumption days was modelled with a ${s.consumptionModel === 'binomial' ? 'binomial' : 'beta-binomial'} distribution, each person's probability of consumption was the posterior mean, and usual intake was the product of this probability and the usual amount on consumption days (modelled on positive intakes as above).` : ''}</p>`);
  if (state.additions.enabled) parts.push(`<p>${esc(state.additions.label)}: ${state.postLog.map(esc).join(' ')} ${esc(state.additions.reference || '')}</p>`);
  const om = state.methods.filter((m) => m.enabled);
  if (om.length) {
    parts.push('<h3>Outlier flagging</h3><ul>');
    for (const m of om) {
      const rep = state.reports.find((r) => r.method === m);
      parts.push(`<li><b>${esc(m.name)}</b> (${esc(METHOD_TYPES[m.type].label)}${m.exclude ? '; flagged participants excluded from non-outlier results' : '; flag only'}): ${rep ? esc(rep.error || `${rep.nOut} of ${rep.nEval} flagged. ${rep.summary}`) : ''} ${m.reference ? `<span class="muted">Reference: ${esc(m.reference)}</span>` : ''}</li>`);
    }
    parts.push('</ul>');
  }
  parts.push('<h2>Results by nutrient</h2>');
  parts.push('<table><tr><th>Nutrient</th><th>Zeros %</th><th>Model</th><th>Distribution</th><th>σ²b</th><th>σ²w</th><th>Mean</th><th>Median (P25, P75)</th></tr>');
  for (const r of state.results) {
    const vals = state.table.map((x) => x[r.nutrient]).filter(Number.isFinite);
    const sm = summary(vals);
    parts.push(`<tr><td>${esc(r.label)}</td><td>${r.zeroPct?.toFixed(1) ?? ''}</td><td>${esc(r.error ? 'not estimated' : r.modelType)}</td><td>${r.family ? famName(r.family) : ''}</td><td>${r.chosen ? r.chosen.sigma2b.toPrecision(3) : ''}</td><td>${r.chosen ? r.chosen.sigma2w.toPrecision(3) : ''}</td><td>${sm.n ? sm.mean.toPrecision(4) : ''}</td><td>${sm.n ? `${sm.median.toPrecision(4)} (${sm.p25.toPrecision(4)}, ${sm.p75.toPrecision(4)})` : ''}</td></tr>`);
  }
  parts.push('</table>');
  for (const r of state.results) {
    parts.push(`<h3>${esc(r.label)}</h3><ol>`);
    for (const st of r.steps) parts.push(`<li><b>${esc(st.title)}.</b> ${esc(st.text)}</li>`);
    parts.push('</ol>');
    if (r.error) parts.push(`<p class="note">${esc(r.error)}</p>`);
    for (const w of r.warnings || []) parts.push(`<p class="note">Note: ${esc(w)}</p>`);
  }
  parts.push('<h2>References</h2><ol>');
  for (const ref of REFERENCES) parts.push(`<li>${esc(ref)}</li>`);
  parts.push('</ol></body></html>');
  return new Blob([parts.join('\n')], { type: 'text/html' });
}

export function viewExport() {
  if (!state.table) return h('div', { class: 'view' }, h('h1', null, 'Export'), h('p', null, 'Run the analysis first.'), h('button', { class: 'btn', onclick: () => go('settings') }, '← Settings'));
  const stamp = new Date().toISOString().slice(0, 10);
  const projInput = h('input', { type: 'file', accept: '.json', hidden: true, onchange: async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try { applyProject(JSON.parse(await f.text())); recomputePost(); toast('Project settings loaded.', 'ok'); render(); } catch (err) { toast(`Could not read project: ${err.message}`, 'error'); }
  } });
  return h('div', { class: 'view' },
    h('h1', null, 'Step 8 · Export'),
    h('section', { class: 'card' },
      h('h2', null, 'Excel workbook'),
      h('p', { class: 'muted' }, 'One workbook with: Overall and subgroup sheets (with and without outliers), model results, step-by-step calculation, assumption checks, distribution summary with prevalence, DR/FFQ/usual summary table, outlier methods, additions, food groups, item-level nutrients, daily totals and data issues.'),
      h('button', { class: 'btn primary', onclick: async () => {
        try { download(await buildWorkbook(), `Usual_intake_results_${stamp}.xlsx`); } catch (e) { toast(`Export failed: ${e.message}`, 'error', 8000); }
      } }, 'Download Excel workbook')),
    h('section', { class: 'card' },
      h('h2', null, 'Other downloads'),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn', onclick: () => download(methodsReport(), `Usual_intake_methods_report_${stamp}.html`) }, 'Methods & results report (HTML, printable)'),
        h('button', { class: 'btn', onclick: () => {
          const { main } = participantColumns(state.table);
          download(new Blob([toCsv(relabel(main), rowsAsArrays(state.table, main))], { type: 'text/csv' }), `Usual_intake_overall_${stamp}.csv`);
        } }, 'Usual intake (CSV)'))),
    h('section', { class: 'card' },
      h('h2', null, 'Project file'),
      h('p', { class: 'muted' }, 'Saves your column choices, model settings, additions, outlier methods (including your own rules), subgroups and EAR values — not the data. Load it next time to repeat the analysis exactly.'),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn', onclick: () => download(new Blob([JSON.stringify(projectJson(), null, 2)], { type: 'application/json' }), `Usual_intake_project_${stamp}.json`) }, 'Save project file'),
        h('button', { class: 'btn ghost', onclick: () => projInput.click() }, 'Load project file…'), projInput)),
    h('div', { class: 'btn-row end' }, h('button', { class: 'btn', onclick: () => go('foodgroups') }, '← Food groups')));
}

export { nutrientInfo };
