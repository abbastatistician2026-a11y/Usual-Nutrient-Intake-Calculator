// The six-sheet results workbook (plus an optional Plots sheet and optional model summary).
//  1 Usual_Intake          one row per participant: ID, age, sex, anthropometry, usual intakes, outlier flags
//  2 FoodGroup_Usual       one row per participant: usual intake from each selected food group
//  3 DR_Items              the 24-h recall data as imported, with the nutrients of every item
//  4 DR_Participant        24-h recall nutrient totals, one row per participant (mean of recall days)
//  5 FFQ_Items             the FFQ data as imported, with the nutrients of every item / food group
//  6 FFQ_Participant       FFQ nutrient totals (per day), one row per participant
// plus, for item-level recalls:
//    DR_Items_Per_Participant  one row per recipe / food eaten (first row of each DR_ID), sorted by participant
//    DR_Ingredients            each counted recipe split into its ingredients, with their nutrients
import { GROUP_UNMATCHED } from './recipedb.js';

const ID = 'Participant ID';

function personCols(people, pids) {
  const has = (f) => pids.some((p) => { const v = (people.get(p) || {})[f]; return v !== null && v !== undefined && v !== ''; });
  const cols = [[ID, (p) => p]];
  if (has('ageMonths')) cols.push(['Age (months)', (p) => round((people.get(p) || {}).ageMonths, 2)]);
  else if (has('ageYears')) cols.push(['Age (years)', (p) => round((people.get(p) || {}).ageYears, 2)]);
  if (has('sex')) cols.push(['Sex', (p) => (people.get(p) || {}).sex ?? null]);
  return cols;
}

function anthroCols(people, pids) {
  const fields = [['weightKg', 'Weight (kg)'], ['heightCm', 'Height (cm)'], ['WHZ', 'WHZ']];
  const extra = new Set();
  for (const p of pids) for (const k of Object.keys(people.get(p) || {})) extra.add(k);
  const skip = new Set(['sex', 'ageMonths', 'ageDays', 'ageYears', 'weightKg', 'heightCm', 'WHZ', 'anthroOnly', 'files']);
  const out = fields.filter(([f]) => pids.some((p) => Number.isFinite((people.get(p) || {})[f]))).map(([f, l]) => [l, (p) => (people.get(p) || {})[f] ?? null]);
  for (const k of extra) if (!skip.has(k) && !k.startsWith('_')) out.push([k, (p) => (people.get(p) || {})[k] ?? null]);
  return out;
}

function round(v, d) { return Number.isFinite(v) ? Number(v.toFixed(d)) : null; }
const sortPid = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true });

/**
 * Build the sheets.
 * ctx: { people, nutrients:[{key,label,unit}], table (participant rows), methods, fgResults, fgGroups,
 *        ingest:{items, rawRows, observations}, files:[{name, columns, role}], ffqMap, options }
 */
export function buildSixSheets(ctx) {
  const { people, nutrients, table, methods = [], fgResults = null, fgGroups = [], ingest, files = [], ffqMap = {}, options = {} } = ctx;
  const nl = (n) => `${n.label}`;
  const sheets = [];

  // ---------- 1. usual intake ----------
  {
    const pids = table.map((r) => r.pid).sort(sortPid);
    const byPid = new Map(table.map((r) => [r.pid, r]));
    const pc = personCols(people, pids), ac = anthroCols(people, pids);
    const flagMethods = methods.filter((m) => m.enabled);
    const columns = [...pc.map((c) => c[0]), ...ac.map((c) => c[0]), ...nutrients.map(nl)];
    const energyCols = table.some((r) => Number.isFinite(r['Energy|gap']));
    if (energyCols) columns.push('Energy required (kcal/day)', 'Energy gap (kcal/day) = required − usual intake');
    if (options.details) for (const n of nutrients) columns.push(`${n.label} — observed 24-h recall`, `${n.label} — P(consumption)`);
    columns.push('Outlier (any excluding method)');
    for (const m of flagMethods) columns.push(`Flag: ${m.name}`);
    for (const m of flagMethods) if (m.type === 'goldberg') columns.push(`${m.name} — BMR (kcal/d)`, `${m.name} — EI:BMR`);
    const rows = pids.map((pid) => {
      const r = byPid.get(pid);
      const out = [...pc.map((c) => c[1](pid)), ...ac.map((c) => c[1](pid)), ...nutrients.map((n) => r[n.key] ?? null)];
      if (energyCols) out.push(round(r['Energy|required'], 4), round(r['Energy|gap'], 4));
      if (options.details) for (const n of nutrients) out.push(r[`${n.key} | observed DR`] ?? null, r[`${n.key} | P(consumption)`] ?? null);
      out.push(r.Excluded === 'Yes' ? 'Outlier' : 'OK');
      for (const m of flagMethods) out.push(r[`Flag: ${m.name}`] ?? null);
      for (const m of flagMethods) if (m.type === 'goldberg') out.push(r[`${m.name} | BMR`] ?? null, r[`${m.name} | EI_BMR_ratio`] ?? null);
      return out;
    });
    sheets.push({ name: 'Usual_Intake', columns, rows });
  }

  // ---------- 2. food-group usual intake ----------
  {
    if (fgResults && fgResults.length) {
      const pids = [...new Set(fgResults.flatMap((r) => (r.results ? [...r.results.keys()] : [])))].sort(sortPid);
      const pc = personCols(people, pids);
      const combos = fgResults.filter((r) => r.results);
      const columns = [...pc.map((c) => c[0]), ...combos.map((r) => `${r.group} | ${nutrients.find((n) => n.key === r.nutrient)?.label || r.nutrient}`)];
      const rows = pids.map((pid) => [...pc.map((c) => c[1](pid)), ...combos.map((r) => { const e = r.results.get(pid); return e ? e.usual : null; })]);
      sheets.push({ name: 'FoodGroup_Usual_Intake', columns, rows });
    } else {
      sheets.push({ name: 'FoodGroup_Usual_Intake', columns: ['Note'], rows: [['Food-group usual intake was not calculated. Open the "Food groups" step, choose the groups and press "Calculate".']] });
    }
  }

  // ---------- 3/5. item-level data ----------
  const itemSheet = (instrument, name) => {
    const items = (ingest.items || []).filter((r) => r.instrument === instrument);
    const raws = (ingest.rawRows || []).filter((r) => r.instrument === instrument);
    if (items.length) {
      const srcCols = [];
      for (const f of files) {
        if (!items.some((it) => it.file === f.name)) continue;
        for (const c of f.columns) if (!srcCols.includes(c)) srcCols.push(c);
      }
      const added = instrument === 'DR'
        ? ['Clean participant ID', 'Recall day', 'Counted', 'Matched code', 'Matched name', 'Item type', 'Food group', 'IFCT group', 'Grams used', 'How grams were found', 'How the item was matched']
        : ['Clean participant ID', 'FFQ food group', 'Food group used (mapped)', 'Grams per day used', 'How grams were found'];
      const columns = [...srcCols, ...added, ...nutrients.map(nl)];
      const rows = items.map((it) => {
        const base = srcCols.map((c) => (it.raw ? it.raw[c] ?? null : null));
        const ext = instrument === 'DR'
          ? [it.pid, it.dayKey, it.dup ? `No — same DR_ID as row ${it.dupOf}` : 'Yes', it.code || null, it.name || null, it.itemType || null, it.group || null, it.ifctCategory || null, it.grams, it.gramsHow || null, it.match || null]
          : [it.pid, it.ffqGroup || null, ffqMap[it.ffqGroup] || null, it.grams, it.gramsHow || null];
        return [...base, ...ext, ...nutrients.map((n) => (it.nutrients && Number.isFinite(it.nutrients[n.key]) ? it.nutrients[n.key] : null))];
      });
      return { name, columns, rows };
    }
    if (raws.length) {
      const srcCols = [];
      for (const f of files) if (raws.some((r) => r.file === f.name)) for (const c of f.columns) if (!srcCols.includes(c)) srcCols.push(c);
      return { name, columns: [...srcCols, 'Clean participant ID'], rows: raws.map((r) => [...srcCols.map((c) => r.raw[c] ?? null), r.pid]) };
    }
    return { name, columns: ['Note'], rows: [[`No ${instrument === 'DR' ? '24-h recall' : 'FFQ'} data were loaded.`]] };
  };

  // ---------- 4/6. per participant ----------
  const perPerson = (instrument, name) => {
    const obs = (ingest.observations || []).filter((o) => o.instrument === instrument);
    if (!obs.length) return { name, columns: ['Note'], rows: [[`No ${instrument === 'DR' ? '24-h recall' : 'FFQ'} data were loaded.`]] };
    const by = new Map();
    for (const o of obs) { if (!by.has(o.pid)) by.set(o.pid, []); by.get(o.pid).push(o); }
    const pids = [...by.keys()].sort(sortPid);
    const pc = personCols(people, pids);
    const perDay = instrument === 'DR' && options.drPerDay;
    const multi = instrument === 'DR' && [...by.values()].some((a) => a.length > 1);
    const columns = [...pc.map((c) => c[0])];
    if (perDay) columns.push('Recall day');
    else if (multi) columns.push('Number of recall days');
    columns.push(...nutrients.map((n) => (instrument === 'DR' && multi && !perDay ? `${n.label} (mean per day)` : n.label)));
    const rows = [];
    for (const pid of pids) {
      const arr = by.get(pid).slice().sort((a, b) => (a.day || 0) - (b.day || 0));
      if (perDay) {
        for (const o of arr) rows.push([...pc.map((c) => c[1](pid)), o.dayKey, ...nutrients.map((n) => o.values[n.key] ?? null)]);
      } else {
        const vals = nutrients.map((n) => {
          const v = arr.map((o) => o.values[n.key]).filter(Number.isFinite);
          return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
        });
        rows.push([...pc.map((c) => c[1](pid)), ...(multi ? [arr.length] : []), ...vals]);
      }
    }
    return { name, columns, rows };
  };

  // ---------- recall items per participant, and their ingredients ----------
  const counted = (ingest.items || []).filter((r) => r.instrument === 'DR' && !r.dup)
    .sort((a, b) => sortPid(a.pid, b.pid) || String(a.dayKey).localeCompare(String(b.dayKey), undefined, { numeric: true }) || a.row - b.row);
  const drItemsPerPerson = () => {
    if (!counted.length) return { name: 'DR_Items_Per_Participant', columns: ['Note'], rows: [['No item-level 24-h recall data were loaded.']] };
    const pids = [...new Set(counted.map((r) => r.pid))];
    const pc = personCols(people, pids);
    const hasId = counted.some((r) => r.recipeId);
    const columns = [...pc.map((c) => c[0]), 'Recall day', ...(hasId ? ['DR_ID'] : []), 'Source row', 'Meal type', 'Food / recipe (as recorded)', 'Matched code', 'Matched name', 'Item type', 'Food group', 'Quantity', 'Unit', 'Grams eaten', ...nutrients.map(nl)];
    const rows = counted.map((r) => [...pc.map((c) => c[1](r.pid)), r.dayKey, ...(hasId ? [r.recipeId || null] : []), r.row, r.meal || null, r.recordedName || null, r.code || null, r.name || null, r.itemType || null, r.group || null,
      r.qty ?? null, r.unit || null, round(r.grams, 2), ...nutrients.map((n) => (r.nutrients && Number.isFinite(r.nutrients[n.key]) ? r.nutrients[n.key] : null))]);
    return { name: 'DR_Items_Per_Participant', columns, rows };
  };
  const drIngredients = () => {
    if (!counted.length) return { name: 'DR_Ingredients', columns: ['Note'], rows: [['No item-level 24-h recall data were loaded.']] };
    const pids = [...new Set(counted.map((r) => r.pid))];
    const pc = personCols(people, pids);
    const hasId = counted.some((r) => r.recipeId);
    const columns = [...pc.map((c) => c[0]), 'Recall day', ...(hasId ? ['DR_ID'] : []), 'Source row', 'Meal type', 'Recipe / food code', 'Recipe / food name', 'Grams of recipe eaten',
      'Ingredient code', 'Ingredient name', 'Ingredient IFCT group', 'Ingredient raw grams', 'Split', ...nutrients.map(nl)];
    const rows = [];
    for (const r of counted) {
      const head = [...pc.map((c) => c[1](r.pid)), r.dayKey, ...(hasId ? [r.recipeId || null] : []), r.row, r.meal || null, r.code || null, r.name || r.recordedName || null, round(r.grams, 2)];
      const comp = r.item && r.item.type === 'recipe' && r.item.composition && Number.isFinite(r.grams) ? r.item.composition : null;
      if (comp) {
        for (const c of comp) {
          rows.push([...head, c.code || null, c.name || null, c.category || null, Number.isFinite(c.rawPerGram) ? round(c.rawPerGram * r.grams, 2) : null, 'Ingredient of the recipe',
            ...nutrients.map((n) => (c.perGram && Number.isFinite(c.perGram[n.key]) ? c.perGram[n.key] * r.grams : null))]);
        }
      } else {
        const why = !r.item ? 'Not found in the database' : r.item.type === 'recipe' ? 'Recipe with entered nutrients (no ingredient list)' : 'Single food';
        rows.push([...head, r.code || null, r.name || r.recordedName || null, r.ifctCategory || null, round(r.grams, 2), why,
          ...nutrients.map((n) => (r.nutrients && Number.isFinite(r.nutrients[n.key]) ? r.nutrients[n.key] : null))]);
      }
    }
    return { name: 'DR_Ingredients', columns, rows };
  };

  sheets.push(itemSheet('DR', 'DR_Items_Nutrients'));
  sheets.push(drItemsPerPerson());
  sheets.push(drIngredients());
  sheets.push(perPerson('DR', 'DR_Per_Participant'));
  sheets.push(itemSheet('FFQ', 'FFQ_Items_Nutrients'));
  sheets.push(perPerson('FFQ', 'FFQ_Per_Participant'));
  return sheets;
}

/** Optional compact model summary sheet. */
export function modelSummarySheet(results, fgResults = []) {
  const columns = ['Food group', 'Nutrient', 'Model', 'Distribution', 'Zero % (24-h recall days)', 'σ²b', 'σ²w', 'AIC gamma', 'AIC log-normal', 'AIC normal', 'KS D (chosen)', 'Percentile error % (chosen)', 'Mean bias % (chosen)', 'Consumption model', 'Mean usual intake', 'Median', 'P5', 'P95', 'Warnings'];
  const row = (r, group) => {
    if (r.error || r.allZero) return [group, r.label || r.nutrient, r.allZero ? 'no intake' : 'error', null, null, null, null, null, null, null, null, null, null, null, r.allZero ? 0 : null, null, null, null, r.error || ''];
    const m = r.metrics || {}, c = m[r.family] || {};
    return [group, r.label, r.modelType, r.family, r.zeroPct, r.chosen?.sigma2b, r.chosen?.sigma2w, m.gamma?.aic ?? null, m.lognormal?.aic ?? null, m.normal?.aic ?? null, c.ksD ?? null, c.mape ?? null, c.meanBiasPct ?? null, r.consumption ? r.consumption.chosen : null, r.usualSummary?.mean, r.usualSummary?.median, r.usualSummary?.p5, r.usualSummary?.p95, (r.warnings || []).join(' | ')];
  };
  return { name: 'Model_Summary', columns, rows: [...results.map((r) => row(r, 'All foods')), ...fgResults.map((r) => row(r, r.group))] };
}

/** Lay out plot images on one sheet: a bold caption row above each image. */
export function plotsSheet(images) {
  const rows = [];
  const placed = [];
  const bold = [];
  let r = 0;
  for (const im of images) {
    if (im.section) { rows[r] = [im.section]; bold.push(r); r += 2; continue; }
    rows[r] = [im.title];
    bold.push(r);
    placed.push({ ...im, row: r + 1, col: 0 });
    r += Math.ceil(im.height / 20) + 3;
  }
  return { name: 'Plots', columns: ['Plots'], noHeader: true, rows, boldRows: bold, images: placed, widths: [14, 14, 14, 14, 14, 14, 14, 14] };
}

export { GROUP_UNMATCHED };
