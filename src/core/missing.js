// Food items that got NO nutrient values (24-h recall foods / recipes and FFQ items), listed once per
// food or recipe name + unit, so they can be reviewed before usual intake is calculated
// instead of being counted as 0 without notice.
import { normKey, str } from '../io/table.js';
import { GROUP_UNMATCHED } from './recipedb.js';

const hasAnyValue = (nutrients) => Object.values(nutrients || {}).some((v) => v !== null && v !== undefined);

/** Why a processed row has no nutrient values, or null if it has them. */
export function missingReason(row) {
  if (row.dup) return null; // repeated recipe rows are counted once on their first row
  if (row.instrument === 'FFQ') {
    if (row.grams === null || row.grams === undefined) return 'FFQ grams per day unknown';
    if (row.grams > 0 && (row.group === GROUP_UNMATCHED || !hasAnyValue(row.nutrients))) return 'FFQ category has no nutrient values';
    return null;
  }
  if (!row.item) return 'Not found in the recipe & nutrient database';
  if (row.grams === null || row.grams === undefined) return 'Quantity / unit could not be converted to grams';
  if (row.grams > 0 && !hasAnyValue(row.nutrients)) return 'Food / recipe has no nutrient values in the database';
  return null;
}

/**
 * Unique list of items without nutrient values.
 * @returns [{instrument, name, code, unit, reason, rows, participants, exampleQty, files, note}]
 */
export function missingItems(ingest) {
  const out = new Map();
  for (const r of (ingest && ingest.items) || []) {
    const reason = missingReason(r);
    if (!reason) continue;
    const name = r.instrument === 'FFQ' ? str(r.ffqGroup || r.name) : str(r.recordedName || r.name || r.code);
    const unit = str(r.unit || (r.raw && r.raw.Unit) || '');
    const key = `${r.instrument}\u0000${normKey(name)}\u0000${normKey(unit)}`;
    if (!out.has(key)) {
      out.set(key, { instrument: r.instrument, name: name || '(blank)', code: str(r.code), unit, reason, rows: 0, pids: new Set(), exampleQty: r.qty ?? null, files: new Set(), note: str(r.match || r.gramsHow || '') });
    }
    const x = out.get(key);
    x.rows++;
    x.pids.add(r.pid);
    if (r.file) x.files.add(r.file);
  }
  return [...out.values()]
    .map(({ pids, files, ...x }) => ({ ...x, participants: pids.size, files: [...files].join(', ') }))
    .sort((a, b) => b.rows - a.rows || a.name.localeCompare(b.name));
}

/** A stable fingerprint of the list (to remember that the user has reviewed it). */
export function missingSignature(list) {
  return list.map((x) => `${x.instrument}|${normKey(x.name)}|${normKey(x.unit)}|${x.rows}`).join(';');
}

export const MISSING_COLUMNS = ['Instrument', 'Food / recipe (as recorded)', 'Code', 'Unit', 'Why no nutrient values', 'Rows', 'Participants', 'Example quantity', 'Files', 'Match note'];

/** Excel sheet with the unique list. */
export function missingSheet(list) {
  return {
    name: 'Missing_Nutrients', columns: MISSING_COLUMNS,
    rows: list.map((x) => [x.instrument, x.name, x.code, x.unit, x.reason, x.rows, x.participants, x.exampleQty, x.files, x.note]),
  };
}
