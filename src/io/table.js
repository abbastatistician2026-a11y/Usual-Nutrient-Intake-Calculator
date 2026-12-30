// Generic table helpers: CSV parsing, turning sheets into record objects, value parsing.
import { readXlsx } from './xlsx.js';

/** Parse delimited text (RFC 4180 quoting). Delimiter auto-detected among , ; tab |. */
export function parseDelimited(text, delimiter = null) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  if (!delimiter) {
    const head = text.slice(0, 5000).split(/\r?\n/).slice(0, 5).join('\n').replace(/"[^"]*"/g, ''); // commas inside quotes do not count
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

const RESAVE = 'In Excel choose "Save As" and pick "Excel Workbook (.xlsx)", then add that file.';
const OTHER_KINDS = { pdf: 'a PDF', doc: 'a Word document', docx: 'a Word document', ppt: 'a slide show', pptx: 'a slide show', png: 'a picture', jpg: 'a picture', jpeg: 'a picture', zip: 'a zip folder', sav: 'an SPSS file', dta: 'a Stata file', rds: 'an R file', rdata: 'an R file', ods: 'an OpenDocument sheet' };

/** Say in everyday words why a file cannot be read, before trying to read it. */
export function checkUpload(name, buf) {
  const lower = String(name).toLowerCase();
  const ext = lower.includes('.') ? lower.slice(lower.lastIndexOf('.') + 1) : '';
  if (!buf.byteLength) throw new Error('This file is empty. Please check that it was saved, then add it again.');
  if (ext === 'xls') throw new Error(`Old .xls files cannot be read. ${RESAVE}`);
  if (OTHER_KINDS[ext]) throw new Error(`This is ${OTHER_KINDS[ext]}. Only .xlsx and .csv tables can be read.`);
  const head = new Uint8Array(buf, 0, Math.min(buf.byteLength, 4096));
  const starts = (...b) => b.every((v, i) => head[i] === v);
  const zip = starts(0x50, 0x4b);
  if (starts(0xd0, 0xcf, 0x11, 0xe0)) throw new Error(`This Excel file has a password, or is an old .xls file. Remove the password, then: ${RESAVE}`);
  if (starts(0x25, 0x50, 0x44, 0x46)) throw new Error('This is a PDF. Only .xlsx and .csv tables can be read.');
  if (ext === 'xlsx' || ext === 'xlsm') {
    if (!zip) throw new Error(`This is not a real Excel file, although its name ends in .${ext}. Open it in Excel. ${RESAVE}`);
    return;
  }
  if (zip) throw new Error('This looks like an Excel or zip file with a different ending. Rename it to .xlsx, or save it again from Excel.');
  const utf16 = starts(0xff, 0xfe) || starts(0xfe, 0xff);
  if (!utf16 && head.includes(0)) throw new Error('This file is not a text table. Only .xlsx and .csv tables can be read.');
}

/** Sheets of an .xlsx file, with a plain message when the file is damaged. */
export async function readWorkbook(buf) {
  try { return await readXlsx(buf); } catch (e) {
    throw new Error(`This Excel file could not be opened; it may be damaged or half downloaded. ${RESAVE} (${e.message})`);
  }
}

/** Read any supported tabular file → [{ name, columns, records }] (one per sheet). */
export async function readTableFile(file) {
  const name = file.name || 'file';
  const lower = name.toLowerCase();
  const buf = await file.arrayBuffer();
  checkUpload(name, buf);
  if (lower.endsWith('.xlsx') || lower.endsWith('.xlsm')) {
    const sheets = await readWorkbook(buf);
    // every sheet is returned (also empty ones) so the user can see all sheet names
    return sheets.map((s) => ({ name: s.name, ...rowsToRecords(s.rows) }));
  }
  // Excel's "Unicode text" export is UTF-16
  const [a, b] = new Uint8Array(buf, 0, Math.min(2, buf.byteLength));
  const encoding = a === 0xff && b === 0xfe ? 'utf-16le' : a === 0xfe && b === 0xff ? 'utf-16be' : 'utf-8';
  const text = new TextDecoder(encoding).decode(buf);
  let rows = parseDelimited(text);
  // Excel in some countries saves with ";" between cells and "," as the decimal point
  const firstLine = text.slice(0, 5000).split(/\r?\n/)[0].replace(/"[^"]*"/g, '');
  if (firstLine.split(';').length > firstLine.split(',').length) rows = rows.map((r) => r.map((v) => (v !== null && /^-?\d+,\d+$/.test(v) ? v.replace(',', '.') : v)));
  return [{ name: name.replace(/\.[^.]+$/, ''), ...rowsToRecords(rows) }];
}

// ---------- value helpers ----------
/** Drop thousands commas ("1,234", "1,23,456"). Other commas stay, so "12,5" is never read as 125. */
const ungroup = (s) => s.replace(/\d{1,3}(?:(?:,\d{3})+|(?:,\d{2})*,\d{3})(?![\d,])/g, (m) => m.replace(/,/g, ''));
/** Number from a cell ("1,234.5", " 12 ", "NA" → null). */
export function num(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'boolean') return null;
  let s = String(v).trim();
  if (s === '' || /^(na|n\/a|nan|null|none|-|—|\.)$/i.test(s)) return null;
  s = ungroup(s);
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
  const s = ungroup(String(v));
  if (/\d,\d/.test(s)) return null;
  const m = s.match(/[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?/i);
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
