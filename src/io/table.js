// Generic table helpers: CSV parsing, turning sheets into record objects, value parsing.
import { readXlsx } from './xlsx.js';

/** Parse delimited text (RFC 4180 quoting). Delimiter auto-detected among , ; tab |. */
export function parseDelimited(text, delimiter = null) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  if (!delimiter) {
    const head = text.slice(0, 5000).split(/\r?\n/).slice(0, 5).join('\n');
    const cand = [',', '\t', ';', '|'];
    let best = ',', bestN = -1;
    for (const d of cand) {
      const n = head.split(d).length;
      if (n > bestN) { best = d; bestN = n; }
    }
    delimiter = best;
  }
  const rows = [];
  let row = [], field = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false;
      } else field += c;
    } else if (c === '"' && field === '') inQ = true;
    else if (c === delimiter) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.map((r) => r.map((v) => (v === '' ? null : v)));
}

export function toCsv(columns, rows) {
  const esc = (v) => {
    if (v === null || v === undefined) return '';
    const s = typeof v === 'number' ? (Number.isFinite(v) ? String(v) : '') : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [columns.map(esc).join(',')];
  for (const r of rows) lines.push(columns.map((c) => esc(Array.isArray(r) ? r[columns.indexOf(c)] : r[c])).join(','));
  return '﻿' + lines.join('\r\n');
}

/** Choose the header row: the first row (within the first 10) with the most non-empty text cells. */
export function rowsToRecords(rows) {
  let hi = 0, best = -1;
  for (let i = 0; i < Math.min(rows.length, 10); i++) {
    const r = rows[i] || [];
    const nText = r.filter((v) => v !== null && v !== undefined && String(v).trim() !== '' && Number.isNaN(Number(v))).length;
    if (nText > best) { best = nText; hi = i; }
  }
  const header = (rows[hi] || []).map((h, i) => {
    const s = h === null || h === undefined ? '' : String(h).replace(/\s+/g, ' ').trim();
    return s || `Column_${i + 1}`;
  });
  // de-duplicate header names
  const seen = new Map();
  const cols = header.map((h) => {
    if (!seen.has(h)) { seen.set(h, 1); return h; }
    const k = seen.get(h) + 1; seen.set(h, k);
    return `${h}_${k}`;
  });
  const records = [];
  for (let i = hi + 1; i < rows.length; i++) {
    const r = rows[i] || [];
    if (!r.some((v) => v !== null && v !== undefined && String(v).trim() !== '')) continue;
    const o = {};
    cols.forEach((c, j) => { o[c] = r[j] === undefined ? null : r[j]; });
    records.push(o);
  }
  return { columns: cols, records };
}

/** Read any supported tabular file → [{ name, columns, records }] (one per sheet). */
export async function readTableFile(file) {
  const name = file.name || 'file';
  const lower = name.toLowerCase();
  const buf = await file.arrayBuffer();
  if (lower.endsWith('.xlsx') || lower.endsWith('.xlsm')) {
    const sheets = await readXlsx(buf);
    // every sheet is returned (also empty ones) so the user can see all sheet names
    return sheets.map((s) => ({ name: s.name, ...rowsToRecords(s.rows) }));
  }
  if (lower.endsWith('.xls')) throw new Error('Old .xls files are not supported. Please save as .xlsx or .csv in Excel.');
  const text = new TextDecoder().decode(buf);
  const rows = parseDelimited(text, lower.endsWith('.tsv') || lower.endsWith('.txt') ? null : null);
  return [{ name: name.replace(/\.[^.]+$/, ''), ...rowsToRecords(rows) }];
}

// ---------- value helpers ----------
/** Number from a cell ("1,234.5", " 12 ", "NA" → null). */
export function num(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'boolean') return null;
  let s = String(v).trim();
  if (s === '' || /^(na|n\/a|nan|null|none|-|—|\.)$/i.test(s)) return null;
  s = s.replace(/,/g, '');
  const m = s.match(/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i);
  if (!m) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}
/** Lenient number: takes the leading number from text like "12 g". */
export function numLenient(v) {
  const n = num(v);
  if (n !== null) return n;
  if (v === null || v === undefined) return null;
  const m = String(v).replace(/,/g, '').match(/[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?/i);
  return m ? Number(m[0]) : null;
}
export function str(v) {
  return v === null || v === undefined ? '' : String(v).replace(/\s+/g, ' ').trim();
}
/** Normalised key for fuzzy name matching (as in the Recipe DB). */
export function normKey(v) {
  return str(v).toLowerCase().replace(/[µμ]/g, 'u').replace(/[’‘'`´]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');
}
/** Compact key: letters/digits only. */
export function compactKey(v) {
  return normKey(v).replace(/\s+/g, '');
}
/**
 * Key for matching FFQ categories and food-group names: only the letters (and digits) count —
 * spaces, underscores, punctuation and upper/lower case are ignored
 * ("Cereals and Grains" = "cereals_and_grains" = "CerealsAndGrains").
 */
export const matchKey = compactKey;

/** Find the first column whose normalised name matches one of the candidates. */
export function findColumn(columns, candidates) {
  const map = new Map(columns.map((c) => [compactKey(c), c]));
  for (const cand of candidates) {
    const hit = map.get(compactKey(cand));
    if (hit) return hit;
  }
  return null;
}
