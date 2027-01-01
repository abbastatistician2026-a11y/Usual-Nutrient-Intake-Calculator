// Turn uploaded files into one tidy observation table:
//   { pid, instrument: 'DR' | 'FFQ', dayKey, day, values: {nutrient: number} }
// plus participant information and item-level rows (for food-group analysis).
//
// Supported layouts
//   wide      : one row per participant-day with nutrient columns (e.g. the combined file of the R script,
//               where Recall == 1 is the 24-h recall and Recall == 2 the FFQ converted to a day)
//   dr_items  : one row per food/recipe eaten in a 24-h recall (Food code, Quantity (grams) or Qty + Unit)
//   ffq_items : one row per FFQ question (Food Category, Grams_per_day or frequency × quantity × unit)
import { findColumn, num, str, normKey, matchKey } from '../io/table.js';
import { detectNutrientColumns } from './nutrients.js';
import { resolveItem, toGrams, nutrientsFor, groupOf, GROUP_RECIPE, GROUP_UNMATCHED } from './recipedb.js';

export const ID_CANDIDATES = ['Participant ID', 'Participant_ID', 'ParticipantID', 'participant_id', 'Screening ID of participant (child)', 'PID', 'Subject_ID', 'SubjectID', 'ID', 'Child_ID', 'Respondent_ID'];
export const SEX_CANDIDATES = ['Sex', 'Gender', 'Gender1', 'sex_child', 'Child_sex'];
export const AGE_MONTH_CANDIDATES = ['Age_Months', 'Age_in_months', 'Calculated Age (months)', 'Age_months', 'Age in months', 'AgeMonths', 'Age (months)'];
export const AGE_DAY_CANDIDATES = ['days', 'Age_days', 'Age in days', 'AgeDays'];
export const AGE_YEAR_CANDIDATES = ['Age', 'Age_years', 'Age in years', 'AgeYears'];

const DR_ITEM_SIGNS = ['Food code', 'Food_code', 'FoodCode', 'Recipe_name', 'Recipe name', 'Quantity (grams)', 'Qty', 'DR_ID', 'Meal_type'];
const FFQ_ITEM_SIGNS = ['Grams_per_day', 'Frequency_per_day', 'Frequency', 'Food Category', 'Food_Category', 'Qno', 'Not_consumed', 'gram_per_unit'];
const ANTHRO_SIGNS = ['WHZ', 'WAZ', 'HAZ', 'WEIGHT_KG', 'Weight', 'LENGTH_CM', 'Height_CM', 'Length'];

/** A column whose name says "quantity/amount/weight in grams" (e.g. "Qty in Gram", "Consumed qty (gm)"). */
export function gramsLikeColumn(columns) {
  return (columns || []).find((c) => {
    const s = String(c).toLowerCase();
    if (/ingredient|per|unit|price|cost/.test(s)) return false;
    return /(qty|quantity|amount|weight|wt|consumed|eaten)/.test(s) && /(gram|\bgms?\b|\(g\)|_g\b|\bg\b)/.test(s);
  }) || null;
}

export function detectLayout(columns, records, catalogue) {
  const has = (list) => list.filter((c) => findColumn(columns, [c])).length;
  const dr = has(DR_ITEM_SIGNS), ffq = has(FFQ_ITEM_SIGNS), an = has(ANTHRO_SIGNS);
  const nut = Object.keys(detectNutrientColumns(columns, records, catalogue).mapping).length;
  if (ffq >= 3 && ffq >= dr) return 'ffq_items';
  if (dr >= 3 && nut < 3) return 'dr_items';
  if (nut >= 1) return 'wide';
  if (an >= 2) return 'anthro';
  if (dr >= 2) return 'dr_items';
  // A list of people with no food or nutrient columns (sex, age, district …) is participant information.
  const person = [SEX_CANDIDATES, AGE_MONTH_CANDIDATES, AGE_DAY_CANDIDATES, AGE_YEAR_CANDIDATES].some((c) => findColumn(columns, c)) || an >= 1;
  if (!dr && !ffq && person && findColumn(columns, ID_CANDIDATES)) return 'anthro';
  return 'wide';
}

/** Whether a sheet clearly looks like one of the supported tables (used to skip notes / codebook sheets). */
export function isRecognisedSheet(columns, records, catalogue) {
  const has = (list) => list.filter((c) => findColumn(columns, [c])).length;
  const nut = Object.keys(detectNutrientColumns(columns, records, catalogue).mapping).length;
  return has(DR_ITEM_SIGNS) >= 3 || has(FFQ_ITEM_SIGNS) >= 3 || has(ANTHRO_SIGNS) >= 2 || (nut >= 2 && !!findColumn(columns, ID_CANDIDATES));
}

// ---------- which 24-h recall rows are used (e.g. meals only, not breastfeeding / medicine / supplements) ----------
/** Values of a row-type column that are left out automatically. */
export const DR_EXCLUDE_RE = /breast|\bbf\b|medic|drug|tablet|capsule|syrup|supplement|vitamin|mineral|\bifa\b|\bors\b|deworm|sachet|micronutrient|\bmnp\b/i;
export const BLANK_VALUE = '(blank)';
const valueCache = new WeakMap();
/** Distinct values of a column ([{value, key, n}], spellings that differ only in spaces/case/symbols counted together), most frequent first. */
export function columnValues(records, col) {
  if (!col) return [];
  let byCol = valueCache.get(records);
  if (!byCol) { byCol = new Map(); valueCache.set(records, byCol); }
  if (byCol.has(col)) return byCol.get(col);
  const m = new Map();
  for (const r of records) {
    const v = str(r[col]);
    const k = matchKey(v);
    if (!m.has(k)) m.set(k, { value: v || BLANK_VALUE, key: k, n: 0 });
    m.get(k).n++;
  }
  const out = [...m.values()].sort((a, b) => b.n - a.n || a.value.localeCompare(b.value));
  byCol.set(col, out);
  return out;
}
/** Values excluded automatically (breastfeeding, medicine, supplements …). */
export function autoExcludeValues(records, col) {
  return columnValues(records, col).filter((v) => DR_EXCLUDE_RE.test(v.value.replace(/[_-]+/g, ' '))).map((v) => v.value);
}
/** Columns that can be used to choose rows: few distinct values, not numbers. */
export function filterableColumns(columns, records) {
  return columns.filter((c) => {
    const vals = columnValues(records, c);
    return vals.length >= 2 && vals.length <= 40;
  });
}
function defaultRowFilter(columns, records, mealCol) {
  let col = mealCol;
  if (!col || !autoExcludeValues(records, col).length) {
    // a column such as "Item type" whose values include breastfeeding / medicine / supplements
    const other = filterableColumns(columns, records).find((c) => autoExcludeValues(records, c).length);
    if (other) col = other;
  }
  return { filterCol: col || null, filterExclude: col ? autoExcludeValues(records, col) : [] };
}

// ---------- the recall-day column of item-level 24-h recalls ----------
const DAY_CANDIDATES = ['DR_ID', 'Recall_ID', 'RecallID', 'Recall', 'Day', 'Recall_no', 'Recall_day', 'Visit'];
/**
 * True when a "day" column is really a row identifier: a different value on almost every food row
 * (e.g. a DR_ID per entry). Using it would make every food its own recall day, so daily totals
 * would become per-food values.
 */
export function dayColumnIsPerRow(records, idCol, dayCol) {
  if (!dayCol || !idCol) return false;
  const people = new Set(), pairs = new Set();
  let rows = 0;
  for (const r of records) {
    const pid = str(r[idCol]);
    if (!pid) continue;
    rows++;
    people.add(pid);
    pairs.add(`${pid}\u0000${str(r[dayCol])}`);
  }
  return rows >= 2 * people.size && pairs.size > 0.8 * rows;
}
// ---------- a recipe-entry ID (e.g. DR_ID): rows that share it are one recipe, counted once ----------
const RECIPE_ID_CANDIDATES = ['DR_ID', 'Unique recipe ID', 'Unique_recipe_ID', 'Recipe_entry_ID', 'DR_Item_ID', 'Item_entry_ID', 'Entry_ID'];
/**
 * True when rows sharing a value of `col` (within a participant) are the same recipe written on several
 * rows — the same recipe name / code on every row of a group — as in the THR data-check convention.
 * A recall-day ID instead groups different foods.
 */
export function isRecipeIdColumn(records, idCol, col, nameCols = []) {
  if (!col || !idCol) return false;
  const groups = new Map();
  for (const r of records) {
    const pid = str(r[idCol]), v = str(r[col]);
    if (!pid || !v) continue;
    const k = `${pid}\u0000${v}`;
    const label = nameCols.map((c) => (c ? matchKey(str(r[c])) : '')).join('|');
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(label);
  }
  const multi = [...groups.values()].filter((g) => g.length >= 2);
  if (!multi.length) return false;
  const same = multi.filter((g) => g.every((x) => x === g[0])).length;
  return same / multi.length >= 0.6;
}
function chooseRecipeIdColumn(columns, records, idCol, nameCols) {
  for (const cand of RECIPE_ID_CANDIDATES) {
    const c = findColumn(columns, [cand]);
    if (c && isRecipeIdColumn(records, idCol, c, nameCols)) return c;
  }
  return null;
}

function chooseDayColumn(columns, records, idCol, skip = null) {
  let rejected = null;
  for (const cand of DAY_CANDIDATES) {
    const c = findColumn(columns, [cand]);
    if (!c || c === skip) continue;
    if (dayColumnIsPerRow(records, idCol, c)) { rejected = rejected || c; continue; }
    return { dayCol: c, dayColRejected: rejected };
  }
  return { dayCol: null, dayColRejected: rejected };
}

/** Suggested column mapping for a file of a given layout. */
export function suggestMapping(layout, columns, records, catalogue) {
  const f = (c) => findColumn(columns, c);
  const base = {
    idCol: f(ID_CANDIDATES),
    sexCol: f(SEX_CANDIDATES),
    ageMonthsCol: f(AGE_MONTH_CANDIDATES),
    ageDaysCol: f(AGE_DAY_CANDIDATES),
  };
  if (layout === 'wide') {
    const recallCol = f(['Recall', 'Recall_no', 'RecallNo', 'Recall number', 'Day', 'Visit', 'Instrument', 'Method', 'Source']);
    const exclude = [base.idCol, base.sexCol, base.ageMonthsCol, base.ageDaysCol, recallCol].filter(Boolean);
    const det = detectNutrientColumns(columns, records, catalogue, exclude);
    // Default instrument rule: if the recall column has exactly the values 1 and 2 treat 2 as FFQ (R script convention)
    let ffqValues = [];
    if (recallCol) {
      const vals = [...new Set(records.map((r) => str(r[recallCol])).filter(Boolean))];
      const ffqLike = vals.filter((v) => /ffq|food ?freq/i.test(v));
      if (ffqLike.length) ffqValues = ffqLike;
      else if (vals.length === 2 && vals.includes('1') && vals.includes('2')) ffqValues = ['2'];
    }
    return { ...base, layout, recallCol, ffqValues, nutrientMap: det.mapping, nutrientHow: det.how, instrument: 'mixed' };
  }
  if (layout === 'dr_items') {
    const codeCol = f(['Food code', 'Food_code', 'FoodCode', 'Recipe code', 'Recipe_code', 'Item_ID', 'Code', 'Recipe_ID']);
    const nameCol = f(['Recipe_name', 'Recipe name', 'Food_name', 'Food name', 'Item_name', 'Item']);
    const recipeIdCol = chooseRecipeIdColumn(columns, records, base.idCol, [nameCol, codeCol]);
    return {
      ...base, layout,
      recipeIdCol,
      ...chooseDayColumn(columns, records, base.idCol, recipeIdCol),
      codeCol,
      nameCol,
      otherNameCol: f(['Other_recipe', 'Other recipe', 'Other_food', 'Other']),
      gramsCol: f(['Qty in Gram', 'Qty in Grams', 'Qty in gm', 'Qty (g)', 'Qty_g', 'Qty_gm', 'Quantity (grams)', 'Quantity_grams', 'Quantity in grams', 'Quantity (g)', 'Grams', 'Gram', 'Weight_g', 'Weight (g)', 'Amount_g', 'Amount (g)', 'Quantity_g']) || gramsLikeColumn(columns),
      qtyCol: f(['Qty', 'Quantity', 'Amount', 'Portion']),
      unitCol: f(['Unit', 'Units', 'Portion_unit']),
      mealCol: f(['Meal_type', 'Meal type', 'Meal']),
      ...defaultRowFilter(columns, records, f(['Meal_type', 'Meal type', 'Meal'])),
    };
  }
  if (layout === 'ffq_items') {
    return {
      ...base, layout,
      qnoCol: f(['Qno', 'Q_no', 'Question', 'QNo']),
      nameCol: f(['Food_Name', 'Food name', 'FFQ_food_group', 'Item']),
      catCol: f(['Food Category', 'Food_Category', 'FoodCategory', 'Category']),
      gramsDayCol: f(['Grams_per_day', 'Grams per day', 'g_per_day', 'GramsPerDay']),
      perDayCol: f(['Frequency_per_day', 'Frequency per day', 'Per_day', 'Times_per_day']),
      freqCol: f(['Frequency', 'Frequency_raw', 'Freq']),
      qtyCol: f(['Quantity', 'Qty', 'Amount']),
      unitCol: f(['Unit', 'Units']),
      gpuCol: f(['gram_per_unit', 'Grams_per_unit', 'grams per unit']),
      notConsumedCol: f(['Not_consumed', 'Not consumed', 'NotConsumed']),
      responseCol: f(['Response', 'Consumed']),
    };
  }
  if (layout === 'anthro') {
    return {
      ...base, layout,
      ageYearsCol: f(AGE_YEAR_CANDIDATES),
      weightCol: f(['WEIGHT_KG', 'Weight_KG', 'Weight', 'WEIGHT', 'Weight (kg)', 'wt']),
      heightCol: f(['LENGTH_CM', 'Length_CM', 'Length', 'HEIGHT_CM', 'Height_CM', 'Height', 'Height (cm)', 'ht']),
      whzCol: f(['WHZ', 'whz', 'WLZ']),
    };
  }
  return base;
}

/** Clean participant IDs consistently across files. */
export function makeIdCleaner(opts) {
  return (v) => {
    let s = str(v).toUpperCase();
    if (opts.idReplaceO) s = s.replace(/O/g, '0');
    if (opts.idStripSpaces) s = s.replace(/\s+/g, '');
    return s;
  };
}

export function cleanSex(v) {
  const s = normKey(v);
  if (!s) return '';
  if (/^(m|male|boy|man|1)$/.test(s)) return 'Male';
  if (/^(f|female|girl|woman|2)$/.test(s)) return 'Female';
  return str(v);
}

function naturalCompare(a, b) {
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

/**
 * Process all intake files into observations.
 * files: [{ name, columns, records, mapping, role: 'intake' }]
 * Returns { observations, people: Map(pid → info), items: [...], issues: [...], nutrients: [...] }
 */
export function processIntake(files, { catalogue, dbIndex, idClean, ffqCatMap = {} }) {
  const obsMap = new Map(); // key pid|instrument|dayKey → obs
  const people = new Map();
  const items = [];
  const rawRows = []; // wide-layout rows as imported (for the export)
  const issues = [];
  const nutrientsSeen = new Set();
  const note = (person, field, value) => {
    if (!people.has(person)) people.set(person, {});
    const p = people.get(person);
    if (value !== null && value !== undefined && value !== '' && (p[field] === undefined || p[field] === null || p[field] === '')) p[field] = value;
  };
  const getObs = (pid, instrument, dayKey, file) => {
    const k = `${pid}\u0000${instrument}\u0000${dayKey}`;
    if (!obsMap.has(k)) obsMap.set(k, { pid, instrument, dayKey, values: {}, files: new Set() });
    const o = obsMap.get(k);
    o.files.add(file);
    return o;
  };
  for (const file of files) {
    const m = file.mapping;
    if (!m || !m.idCol) { issues.push({ file: file.name, severity: 'Error', issue: 'No participant ID column selected' }); continue; }
    const recInfo = (r, pid) => {
      if (m.sexCol) note(pid, 'sex', cleanSex(r[m.sexCol]));
      if (m.ageMonthsCol) note(pid, 'ageMonths', num(r[m.ageMonthsCol]));
      if (m.ageDaysCol) note(pid, 'ageDays', num(r[m.ageDaysCol]));
    };
    if (m.layout === 'wide') {
      const nmap = m.nutrientMap || {};
      const keys = Object.keys(nmap).filter((k) => nmap[k]);
      keys.forEach((k) => nutrientsSeen.add(k));
      const ffqSet = new Set((m.ffqValues || []).map((v) => str(v)));
      for (const r of file.records) {
        const pid = idClean(r[m.idCol]);
        if (!pid) continue;
        recInfo(r, pid);
        let instrument = 'DR', dayKey = '1';
        if (m.instrument === 'DR' || m.instrument === 'FFQ') instrument = m.instrument;
        if (m.recallCol) {
          const rv = str(r[m.recallCol]);
          if (m.instrument !== 'DR' && ffqSet.has(rv)) instrument = 'FFQ';
          dayKey = rv || '1';
        }
        if (instrument === 'FFQ') dayKey = 'FFQ';
        const o = getObs(pid, instrument, dayKey, file.name);
        rawRows.push({ file: file.name, pid, instrument, dayKey, raw: r });
        for (const k of keys) {
          const v = num(r[nmap[k]]);
          if (v === null) continue;
          o.values[k] = (o.values[k] || 0) + v; // duplicated rows for the same day are summed
        }
      }
    } else if (m.layout === 'dr_items') {
      if (!dbIndex) { issues.push({ file: file.name, severity: 'Error', issue: 'Item-level recall data needs the Recipe & Nutrient database. Load it in step 1.' }); continue; }
      dbIndex.keys.forEach((k) => nutrientsSeen.add(k));
      const perRowDay = dayColumnIsPerRow(file.records, m.idCol, m.dayCol);
      if (perRowDay) issues.push({ file: file.name, severity: 'Warning', issue: 'Recall-day column has a different value on almost every row', detail: `"${m.dayCol}" looks like an ID for each food, not for each recall day, so it was not used: all rows of a participant count as one recall day (daily totals are added up). If participants have several recall days, choose the column that numbers the days under Review columns.` });
      else if (!m.dayCol && m.dayColRejected) issues.push({ file: file.name, severity: 'Info', issue: 'Recall-day column not used', detail: `"${m.dayColRejected}" has a different value on almost every row, so it is not a recall-day number. All rows of a participant were counted as one recall day. If participants have several recall days, choose the column that numbers the days under Review columns.` });
      const excl = new Set(m.filterCol ? (m.filterExclude || []).map((v) => (v === BLANK_VALUE ? '' : matchKey(v))) : []);
      const left = new Map();
      const firstOf = new Map(); // pid|day|recipe ID → the first row (the one that is counted)
      let nDup = 0;
      file.records.forEach((r, i) => {
        const pid = idClean(r[m.idCol]);
        if (!pid) return;
        recInfo(r, pid);
        if (excl.size) {
          const v = str(r[m.filterCol]);
          if (excl.has(matchKey(v))) { left.set(v || BLANK_VALUE, (left.get(v || BLANK_VALUE) || 0) + 1); return; }
        }
        const dayKey = m.dayCol && !perRowDay && m.dayCol !== m.recipeIdCol ? str(r[m.dayCol]) || '1' : '1';
        const o = getObs(pid, 'DR', dayKey, file.name);
        const recipeId = m.recipeIdCol ? str(r[m.recipeIdCol]) : '';
        const rk = recipeId ? `${pid}\u0000${dayKey}\u0000${recipeId}` : null;
        if (rk && firstOf.has(rk)) {
          // Same DR_ID as an earlier row: the same recipe written again (e.g. one row per ingredient). Not counted.
          nDup++;
          const first = firstOf.get(rk);
          items.push({ ...first, row: i + 2, raw: r, recipeId, dup: true, dupOf: first.row, grams: null, gramsRecorded: first.grams, nutrients: {}, gramsHow: `same ${m.recipeIdCol} as row ${first.row} — not counted again` });
          return;
        }
        const code = m.codeCol ? r[m.codeCol] : '';
        let nm = m.nameCol ? str(r[m.nameCol]) : '';
        const other = m.otherNameCol ? str(r[m.otherNameCol]) : '';
        const names = [];
        if (nm && !/^others?$/i.test(nm)) names.push(nm);
        if (other) names.push(other);
        if (nm) names.push(nm);
        const unit = m.unitCol ? str(r[m.unitCol]) : '';
        const { item, how } = resolveItem(dbIndex, { code, names, unit });
        let grams = m.gramsCol ? num(r[m.gramsCol]) : null;
        let gramsHow = grams !== null ? `${m.gramsCol} column (used first)` : '';
        if (grams === null && item && m.qtyCol) {
          const g = toGrams(dbIndex, item, r[m.qtyCol], unit);
          grams = g.grams;
          gramsHow = g.how;
        }
        const label = other && /^others?$/i.test(nm) ? other : nm || other || str(code);
        const row = {
          file: file.name, row: i + 2, pid, dayKey, instrument: 'DR',
          code: item ? item.code : str(code), name: item ? keepSpacedName(item.name, label) : label, recordedName: label,
          itemType: item ? item.type : '', source: item ? item.source : '',
          group: groupOf(item), ifctCategory: item ? item.category : '',
          meal: m.mealCol ? str(r[m.mealCol]) : '',
          qty: m.qtyCol ? r[m.qtyCol] : null, unit, grams, gramsHow, match: how,
          nutrients: {}, item, raw: r, recipeId,
        };
        if (rk) firstOf.set(rk, row);
        if (!item) {
          issues.push({ file: file.name, row: i + 2, pid, severity: 'Warning', issue: 'Food/recipe not found in database', detail: `${label || '(blank)'} — ${how}. Counted as 0.` });
        } else if (grams === null) {
          issues.push({ file: file.name, row: i + 2, pid, severity: 'Warning', issue: 'Quantity could not be converted to grams', detail: `${item.name}: ${gramsHow}. Counted as 0.` });
        } else {
          row.nutrients = nutrientsFor(item, grams, dbIndex.keys);
          if (item.incomplete) issues.push({ file: file.name, row: i + 2, pid, severity: 'Info', issue: 'Recipe has incomplete nutrient data', detail: `${item.name}: ${(item.problems || []).join('; ')}` });
        }
        for (const k of dbIndex.keys) {
          const v = row.nutrients[k];
          if (v !== null && v !== undefined) o.values[k] = (o.values[k] || 0) + v;
          else if (o.values[k] === undefined) o.values[k] = 0;
        }
        items.push(row);
      });
      if (nDup) issues.push({ file: file.name, severity: 'Info', issue: `Rows with a repeated ${m.recipeIdCol} counted once`, detail: `${nDup} row(s) repeat the DR_ID of an earlier row of the same participant (the same recipe on several rows). Only the first row of each ${m.recipeIdCol} is counted, so the recipe's nutrients are not added twice.` });
      if (left.size) issues.push({ file: file.name, severity: 'Info', issue: `Rows left out by "${m.filterCol}"`, detail: [...left].map(([v, n]) => `${v}: ${n}`).join('; ') });
    } else if (m.layout === 'ffq_items') {
      if (!dbIndex) { issues.push({ file: file.name, severity: 'Error', issue: 'Item-level FFQ data needs the Recipe & Nutrient database (FFQ category nutrients). Load it in step 1.' }); continue; }
      dbIndex.keys.forEach((k) => nutrientsSeen.add(k));
      file.records.forEach((r, i) => {
        const pid = idClean(r[m.idCol]);
        if (!pid) return;
        recInfo(r, pid);
        const o = getObs(pid, 'FFQ', 'FFQ', file.name);
        for (const k of dbIndex.keys) if (o.values[k] === undefined) o.values[k] = 0;
        const res = ffqRowGrams(r, m, dbIndex);
        const cat = ffqCategory(r, m, dbIndex, ffqCatMap);
        const row = {
          file: file.name, row: i + 2, pid, dayKey: 'FFQ', instrument: 'FFQ',
          code: m.qnoCol ? str(r[m.qnoCol]) : '', name: m.nameCol ? str(r[m.nameCol]) : '',
          group: cat ? cat.category : GROUP_UNMATCHED, grams: res.grams, gramsHow: res.how, nutrients: {}, raw: r,
          ffqGroup: ffqRowLabel(r, m, dbIndex) || (cat ? cat.category : '') || GROUP_UNMATCHED,
        };
        if (res.grams === null) {
          issues.push({ file: file.name, row: i + 2, pid, severity: 'Warning', issue: 'FFQ grams per day unknown', detail: `${row.name}: ${res.how}. Counted as 0.` });
        } else if (res.grams > 0 && !cat) {
          issues.push({ file: file.name, row: i + 2, pid, severity: 'Warning', issue: 'FFQ food category has no nutrient values', detail: `${row.name} (${m.catCol ? str(r[m.catCol]) : ''}). Counted as 0.` });
        } else if (cat) {
          for (const k of dbIndex.keys) {
            const pg = cat.per1g[k];
            const v = pg === null || pg === undefined ? null : pg * res.grams;
            row.nutrients[k] = v;
            if (v !== null) o.values[k] += v;
          }
        }
        items.push(row);
      });
    }
  }
  // number the recall days within participant (natural order of the day identifiers)
  const observations = [...obsMap.values()];
  const byPid = new Map();
  for (const o of observations) {
    if (o.instrument !== 'DR') { o.day = 0; continue; }
    if (!byPid.has(o.pid)) byPid.set(o.pid, []);
    byPid.get(o.pid).push(o);
  }
  for (const arr of byPid.values()) {
    arr.sort((a, b) => naturalCompare(a.dayKey, b.dayKey));
    arr.forEach((o, i) => { o.day = i + 1; });
  }
  for (const o of observations) o.files = [...o.files].join(', ');
  return { observations, people, items, rawRows, issues, nutrients: [...nutrientsSeen] };
}

function ffqRowGrams(r, m, idx) {
  const yes = (v) => /^(1|yes|y|true|not consumed|never)$/i.test(str(v));
  if (m.notConsumedCol && yes(r[m.notConsumedCol])) return { grams: 0, how: 'Not consumed' };
  if (m.responseCol && /^(no|n|0|never|not consumed)$/i.test(str(r[m.responseCol]))) return { grams: 0, how: 'Response: not consumed' };
  if (m.gramsDayCol) {
    const g = num(r[m.gramsDayCol]);
    if (g !== null) return { grams: g, how: 'Grams_per_day column' };
  }
  let perDay = m.perDayCol ? num(r[m.perDayCol]) : null;
  let how = 'Frequency_per_day column';
  if (perDay === null && m.freqCol) {
    const f = str(r[m.freqCol]);
    if (idx.ffqFreqIdx.has(matchKey(f))) { perDay = idx.ffqFreqIdx.get(matchKey(f)); how = `"${f}" = ${perDay} per day (FFQ frequencies table)`; }
  }
  if (perDay === 0) return { grams: 0, how: 'Frequency = 0' };
  const qty = m.qtyCol ? num(r[m.qtyCol]) : null;
  let gpu = m.gpuCol ? num(r[m.gpuCol]) : null;
  if (gpu === null && m.unitCol) {
    const group = ffqGroupName(r, m, idx);
    const k = `${matchKey(group)}\u0000${normKey(idx.canonUnit(r[m.unitCol]))}`;
    if (idx.ffqPortionIdx.has(k)) gpu = idx.ffqPortionIdx.get(k);
    if (normKey(idx.canonUnit(r[m.unitCol])) === 'grams') gpu = 1;
  }
  if (perDay === null || qty === null || gpu === null) return { grams: null, how: `Missing ${[perDay === null && 'frequency', qty === null && 'quantity', gpu === null && 'grams per unit'].filter(Boolean).join(', ')}` };
  return { grams: perDay * qty * gpu, how: `${how}; ${qty} × ${gpu} g` };
}

function ffqGroupName(r, m, idx) {
  if (m.qnoCol) {
    const g = idx.ffqGroupByQno.get(str(r[m.qnoCol]));
    if (g) return g.FFQ_food_group;
  }
  return m.nameCol ? str(r[m.nameCol]) : '';
}

export const FFQ_NO_MATCH = '(no nutrient values)';

/** Database name, but written as in the recall file when the two differ only in spaces / case. */
function keepSpacedName(dbName, recorded) {
  const d = str(dbName), r = str(recorded);
  if (r && d && matchKey(d) === matchKey(r) && (r.match(/\s/g) || []).length > (d.match(/\s/g) || []).length) return r;
  return d;
}

/** The FFQ category of a row as written in the data (category column, else the FFQ food group / name). */
export function ffqRowLabel(r, m, idx) {
  return (m.catCol && str(r[m.catCol])) || ffqGroupName(r, m, idx) || '';
}

/** Automatic match of a row to the database FFQ categories: { hit, how }. Letters only are compared. */
function autoFfqCategory(r, m, idx) {
  const tryCat = (c) => (c ? idx.ffqCatIdx.get(matchKey(c)) : null);
  if (m.catCol && str(r[m.catCol])) {
    const raw = str(r[m.catCol]);
    const hit = tryCat(raw);
    if (hit) return { hit, how: hit.category === raw ? 'same name' : 'same letters (spaces, case, symbols ignored)' };
  }
  // a group's category; if it is blank or not found, the group's own name (letters only) is tried
  const viaGroup = (g) => (g ? tryCat(g.Food_Category) || tryCat(g.FFQ_food_group) : null);
  if (m.qnoCol) {
    const g = idx.ffqGroupByQno.get(str(r[m.qnoCol]));
    const hit = viaGroup(g);
    if (hit) return { hit, how: `via question number ${str(r[m.qnoCol])} (FFQ food groups table)` };
  }
  if (m.nameCol) {
    const g = idx.ffqGroupByName.get(matchKey(r[m.nameCol]));
    const hit = viaGroup(g) || tryCat(r[m.nameCol]);
    if (hit) return { hit, how: g ? 'via the food name (FFQ food groups table)' : 'same letters as an FFQ category (spaces, case, symbols ignored)' };
  }
  return { hit: null, how: 'not found' };
}

function ffqCategory(r, m, idx, overrides = {}) {
  const ov = overrides[matchKey(ffqRowLabel(r, m, idx))];
  if (ov === FFQ_NO_MATCH) return null;
  if (ov) return idx.ffqCatIdx.get(matchKey(ov)) || null;
  return autoFfqCategory(r, m, idx).hit;
}

/**
 * Distinct FFQ categories in the FFQ files with their match to the database:
 * [{ key, label, n, auto, autoHow, chosen, how }]
 */
export function ffqCategoryMatches(files, idx, overrides = {}) {
  const out = new Map();
  for (const f of files) {
    if (f.role !== 'ffq_items' || !f.mapping) continue;
    for (const r of f.records) {
      const label = ffqRowLabel(r, f.mapping, idx);
      if (!label) continue;
      const key = matchKey(label);
      if (!out.has(key)) {
        const a = autoFfqCategory(r, f.mapping, idx);
        out.set(key, { key, label, n: 0, auto: a.hit ? a.hit.category : FFQ_NO_MATCH, autoHow: a.how });
      }
      out.get(key).n++;
    }
  }
  return [...out.values()].map((x) => {
    const ov = overrides[x.key];
    return { ...x, chosen: ov || x.auto, how: ov && ov !== x.auto ? 'chosen by you' : x.autoHow };
  }).sort((a, b) => a.label.localeCompare(b.label));
}

/** Merge anthropometry into participant info. */
/** Columns that hold anthropometric z-scores (WHZ, WAZ, HAZ, BAZ, … or any "z-score" column). */
export const Z_COL_RE = /^(w[hl]z|waz|[hl]az|baz|bmi_?z|bmiz|hcz|hcaz|acz|muac_?z|z_?(wei|len|hei|wfl|wfh|bmi|hc|ac))$|z[\s_-]?score|(^|[\s_])z$/i;
export function zScoreColumns(columns) { return (columns || []).filter((c) => Z_COL_RE.test(String(c).trim())); }

export function processAnthro(file, idClean, people) {
  const m = file.mapping;
  const zCols = zScoreColumns(file.columns);
  let matched = 0;
  const unmatched = [];
  for (const r of file.records) {
    const pid = idClean(r[m.idCol]);
    if (!pid) continue;
    if (!people.has(pid)) { unmatched.push(pid); people.set(pid, { anthroOnly: true }); }
    else matched++;
    const p = people.get(pid);
    const set = (field, v) => { if (v !== null && v !== undefined && v !== '') p[field] = v; };
    if (m.sexCol) set('sex', cleanSex(r[m.sexCol]));
    if (m.ageMonthsCol) set('ageMonths', num(r[m.ageMonthsCol]));
    if (m.ageDaysCol) set('ageDays', num(r[m.ageDaysCol]));
    if (m.ageYearsCol) set('ageYears', num(r[m.ageYearsCol]));
    if (m.weightCol) set('weightKg', num(r[m.weightCol]));
    if (m.heightCol) set('heightCm', num(r[m.heightCol]));
    if (m.whzCol) set('WHZ', num(r[m.whzCol]));
    for (const extra of m.extraCols || []) set(extra, r[extra]);
    for (const c of zCols) if (c !== m.whzCol) set(c, num(r[c]));
  }
  return { matched, unmatched };
}

/** Fill derived ages. */
export function finaliseAges(people) {
  for (const p of people.values()) {
    if (p.ageDays == null && p.ageMonths != null) p.ageDays = p.ageMonths * 30.4375;
    if (p.ageMonths == null && p.ageDays != null) p.ageMonths = p.ageDays / 30.4375;
    if (p.ageYears == null && p.ageMonths != null) p.ageYears = p.ageMonths / 12;
    if (p.ageMonths == null && p.ageYears != null) { p.ageMonths = p.ageYears * 12; p.ageDays = p.ageMonths * 30.4375; }
  }
}

export { GROUP_RECIPE };
