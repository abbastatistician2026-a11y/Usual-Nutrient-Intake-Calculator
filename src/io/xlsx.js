// Read and write .xlsx workbooks without external libraries.
import { unzip, zip } from './zip.js';

const dec = new TextDecoder();

function unescapeXml(s) {
  return s.replace(/&(lt|gt|amp|quot|apos|#x[0-9a-fA-F]+|#\d+);/g, (m, e) => {
    if (e === 'lt') return '<';
    if (e === 'gt') return '>';
    if (e === 'amp') return '&';
    if (e === 'quot') return '"';
    if (e === 'apos') return "'";
    if (e[1] === 'x') return String.fromCodePoint(parseInt(e.slice(2), 16));
    return String.fromCodePoint(parseInt(e.slice(1), 10));
  });
}
export function escapeXml(s) {
  return String(s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    // strip characters not allowed in XML 1.0
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '');
}

function attr(tag, name) {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`));
  return m ? unescapeXml(m[1] ?? m[2]) : null;
}

function textOfSi(si) {
  // concatenate all <t> runs, ignoring phonetic runs <rPh>
  const clean = si.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
  let out = '';
  const re = /<t\b[^>]*>([\s\S]*?)<\/t>|<t\b[^>]*\/>/g;
  let m;
  while ((m = re.exec(clean))) out += m[1] ? unescapeXml(m[1]) : '';
  return out;
}

function colIndex(ref) {
  let n = 0;
  for (const ch of ref) {
    const c = ch.charCodeAt(0);
    if (c >= 65 && c <= 90) n = n * 26 + (c - 64);
    else if (c >= 97 && c <= 122) n = n * 26 + (c - 96);
    else break;
  }
  return n - 1;
}

function resolvePath(base, target) {
  if (target.startsWith('/')) return target.slice(1);
  const parts = base.split('/');
  parts.pop();
  for (const seg of target.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg !== '.') parts.push(seg);
  }
  return parts.join('/');
}

const DATE_FMT_IDS = new Set([14, 15, 16, 17, 22, 27, 30, 36, 45, 46, 47, 50, 57]);

function excelDateToISO(v, withTime) {
  const ms = Math.round((v - 25569) * 86400000);
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return v;
  const iso = d.toISOString();
  return withTime && v % 1 !== 0 ? iso.slice(0, 19).replace('T', ' ') : iso.slice(0, 10);
}

/** Read a workbook → [{ name, rows: any[][] }] */
export async function readXlsx(buffer) {
  const files = await unzip(buffer);
  // part names are matched case-insensitively, and namespace prefixes on element names
  // (<x:sheet>, <x:row> … as written by some .NET / survey export tools) are removed
  const lowerMap = new Map([...files.keys()].map((k) => [k.toLowerCase(), k]));
  const get = (p) => {
    const k = files.has(p) ? p : lowerMap.get(String(p).toLowerCase());
    return k ? dec.decode(files.get(k)).replace(/<(\/?)[A-Za-z_][\w.-]*:(?=[A-Za-z_])/g, '<$1') : null;
  };
  // the workbook part is named in _rels/.rels (normally xl/workbook.xml)
  let wbPath = 'xl/workbook.xml';
  const root = get('_rels/.rels');
  if (root) {
    for (const m of root.matchAll(/<Relationship\b[^>]*>/g)) {
      if (/officeDocument$/.test(attr(m[0], 'Type') || '')) { wbPath = (attr(m[0], 'Target') || wbPath).replace(/^\//, ''); break; }
    }
  }
  const wb = get(wbPath);
  if (!wb) throw new Error('This file is not an Excel .xlsx workbook.');
  const wbDir = wbPath.includes('/') ? wbPath.slice(0, wbPath.lastIndexOf('/') + 1) : '';
  const rels = get(`${wbDir}_rels/${wbPath.slice(wbDir.length)}.rels`) || '';
  const relMap = new Map();
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) relMap.set(attr(m[0], 'Id'), attr(m[0], 'Target'));
  // shared strings
  const sst = [];
  const ssPath = [...relMap.values()].find((t) => /sharedStrings/i.test(t));
  const ssXml = get(ssPath ? resolvePath(wbPath, ssPath) : 'xl/sharedStrings.xml');
  if (ssXml) for (const m of ssXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>|<si\b[^>]*\/>/g)) sst.push(m[1] ? textOfSi(m[1]) : '');
  // styles → which style indexes are dates
  const dateStyles = new Set();
  const stPath = [...relMap.values()].find((t) => /styles\.xml$/i.test(t));
  const stylesXml = get(stPath ? resolvePath(wbPath, stPath) : 'xl/styles.xml');
  if (stylesXml) {
    const customDate = new Set();
    for (const m of stylesXml.matchAll(/<numFmt\b[^>]*>/g)) {
      const id = Number(attr(m[0], 'numFmtId'));
      const code = (attr(m[0], 'formatCode') || '').replace(/"[^"]*"|\[[^\]]*\]/g, '');
      if (/[dmy]/i.test(code) && !/^[#0.,%\s]*$/.test(code)) customDate.add(id);
    }
    const xfs = stylesXml.match(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/);
    if (xfs) {
      let i = 0;
      for (const m of xfs[1].matchAll(/<xf\b[^>]*>/g)) {
        const id = Number(attr(m[0], 'numFmtId'));
        if (DATE_FMT_IDS.has(id) || customDate.has(id)) dateStyles.add(i);
        i++;
      }
    }
  }
  const sheets = [];
  for (const m of wb.matchAll(/<sheet\b[^>]*>/g)) {
    const name = attr(m[0], 'name');
    const rid = attr(m[0], 'r:id') || (m[0].match(/\s[\w.-]+:id=["']([^"']*)["']/) || [])[1];
    const target = relMap.get(rid);
    if (!target) continue;
    const path = resolvePath(wbPath, target);
    const xml = get(path);
    if (!xml) continue;
    sheets.push({ name, rows: parseSheet(xml, sst, dateStyles) });
  }
  return sheets;
}

function parseSheet(xml, sst, dateStyles) {
  const rows = [];
  const sheetData = xml.match(/<sheetData\b[^>]*>([\s\S]*?)<\/sheetData>/);
  if (!sheetData) return rows;
  const rowRe = /<row\b([^>]*)>([\s\S]*?)<\/row>|<row\b[^>]*\/>/g;
  let rm, autoRow = 0;
  while ((rm = rowRe.exec(sheetData[1]))) {
    const rAttr = rm[1] ? rm[1].match(/\sr=["'](\d+)["']/) : null;
    const rIdx = rAttr ? Number(rAttr[1]) - 1 : autoRow;
    autoRow = rIdx + 1;
    if (!rm[2]) continue;
    const row = [];
    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cm, autoCol = 0;
    while ((cm = cellRe.exec(rm[2]))) {
      const a = cm[1];
      const ref = a.match(/\sr=["']([A-Z]+)\d*["']/i);
      const ci = ref ? colIndex(ref[1]) : autoCol;
      autoCol = ci + 1;
      const t = (a.match(/\st=["']([^"']*)["']/) || [])[1] || 'n';
      const s = Number((a.match(/\ss=["'](\d+)["']/) || [])[1] || -1);
      const inner = cm[2] || '';
      let v = null;
      const vm = inner.match(/<v>([\s\S]*?)<\/v>/);
      if (t === 's') v = vm ? sst[Number(vm[1])] ?? '' : '';
      else if (t === 'inlineStr') { const is = inner.match(/<is>([\s\S]*?)<\/is>/); v = is ? textOfSi(is[1]) : ''; }
      else if (t === 'str') v = vm ? unescapeXml(vm[1]) : '';
      else if (t === 'b') v = vm ? vm[1] === '1' : null;
      else if (t === 'e') v = null;
      else if (vm) {
        const num = Number(vm[1]);
        v = dateStyles.has(s) && Number.isFinite(num) ? excelDateToISO(num, true) : num;
      }
      row[ci] = v;
    }
    for (let i = 0; i < row.length; i++) if (row[i] === undefined) row[i] = null;
    rows[rIdx] = row;
  }
  for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = [];
  return rows;
}

function colName(i) {
  let s = '';
  i += 1;
  while (i > 0) {
    const m = (i - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    i = Math.floor((i - 1) / 26);
  }
  return s;
}

/**
 * Write a workbook. sheets: [{ name, columns: string[], rows: object[] | any[][], widths?: number[],
 *   boldRows?: number[] (0-based data row indexes shown bold), noHeader?: boolean,
 *   images?: [{ png: Uint8Array, row: number (0-based sheet row), col: number, width: px, height: px }] }]
 * Returns a Blob.
 */
export async function writeXlsx(sheets) {
  const used = new Set();
  const safeName = (n) => {
    let s = String(n || 'Sheet').replace(/[\\/?*[\]:]/g, '_').slice(0, 31) || 'Sheet';
    let base = s, k = 2;
    while (used.has(s.toLowerCase())) s = `${base.slice(0, 28)}_${k++}`;
    used.add(s.toLowerCase());
    return s;
  };
  const files = [];
  const sheetEntries = sheets.map((sh, i) => ({ ...sh, safe: safeName(sh.name), idx: i + 1 }));
  let imgCounter = 0, drawCounter = 0;
  for (const s of sheetEntries) {
    if (s.images && s.images.length) {
      s.drawing = ++drawCounter;
      s.images = s.images.map((im) => ({ ...im, media: ++imgCounter }));
    }
  }
  files.push({
    name: '[Content_Types].xml',
    data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheetEntries
      .map((s) => `<Override PartName="/xl/worksheets/sheet${s.idx}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
      .join('')}${sheetEntries.filter((s) => s.drawing).map((s) => `<Override PartName="/xl/drawings/drawing${s.drawing}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`).join('')}</Types>`,
  });
  files.push({
    name: '_rels/.rels',
    data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  });
  files.push({
    name: 'xl/workbook.xml',
    data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheetEntries
      .map((s) => `<sheet name="${escapeXml(s.safe)}" sheetId="${s.idx}" r:id="rId${s.idx}"/>`)
      .join('')}</sheets></workbook>`,
  });
  files.push({
    name: 'xl/_rels/workbook.xml.rels',
    data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheetEntries
      .map((s) => `<Relationship Id="rId${s.idx}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${s.idx}.xml"/>`)
      .join('')}<Relationship Id="rId${sheetEntries.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
  });
  files.push({
    name: 'xl/styles.xml',
    data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE6F4EC"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs></styleSheet>`,
  });
  for (const s of sheetEntries) {
    const cols = s.noHeader ? [] : s.columns;
    const nCols = s.columns.length;
    const rowsArr = (s.rows || []).map((r) => (Array.isArray(r) ? r : s.columns.map((c) => r[c])));
    const widths = s.widths || s.columns.map((c, ci) => {
      let w = String(c).length;
      for (let i = 0; i < Math.min(rowsArr.length, 200); i++) {
        const v = rowsArr[i][ci];
        if (v != null) w = Math.max(w, typeof v === 'number' ? 10 : String(v).length);
      }
      return Math.min(60, Math.max(8, w + 2));
    });
    let xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetViews><sheetView workbookViewId="0">${cols.length ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' : ''}</sheetView></sheetViews><cols>${widths
      .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
      .join('')}</cols><sheetData>`;
    const cell = (v, ref, style) => {
      if (v === null || v === undefined || v === '') return '';
      if (typeof v === 'number') return Number.isFinite(v) ? `<c r="${ref}"${style}><v>${roundNum(v)}</v></c>` : '';
      if (typeof v === 'boolean') return `<c r="${ref}" t="b"${style}><v>${v ? 1 : 0}</v></c>`;
      return `<c r="${ref}" t="inlineStr"${style}><is><t xml:space="preserve">${escapeXml(v)}</t></is></c>`;
    };
    const parts = [xml];
    if (cols.length) parts.push(`<row r="1">${cols.map((c, i) => cell(c, colName(i) + 1, ' s="1"')).join('')}</row>`);
    const bold = new Set(s.boldRows || []);
    const off = cols.length ? 2 : 1;
    rowsArr.forEach((r, ri) => {
      if (!r) return;
      const rn = ri + off;
      parts.push(`<row r="${rn}">${r.map((v, i) => cell(v, colName(i) + rn, bold.has(ri) ? ' s="2"' : '')).join('')}</row>`);
    });
    parts.push('</sheetData>');
    if (s.drawing) parts.push('<drawing r:id="rId1"/>');
    parts.push('</worksheet>');
    files.push({ name: `xl/worksheets/sheet${s.idx}.xml`, data: parts.join('') });
    if (s.drawing) {
      files.push({
        name: `xl/worksheets/_rels/sheet${s.idx}.xml.rels`,
        data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing${s.drawing}.xml"/></Relationships>`,
      });
      const EMU = 9525;
      const anchors = s.images.map((im, i) => `<xdr:oneCellAnchor><xdr:from><xdr:col>${im.col || 0}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${im.row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:ext cx="${Math.round(im.width * EMU)}" cy="${Math.round(im.height * EMU)}"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${i + 2}" name="${escapeXml(im.name || `Plot ${i + 1}`)}"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId${i + 1}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${Math.round(im.width * EMU)}" cy="${Math.round(im.height * EMU)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor>`).join('');
      files.push({
        name: `xl/drawings/drawing${s.drawing}.xml`,
        data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${anchors}</xdr:wsDr>`,
      });
      files.push({
        name: `xl/drawings/_rels/drawing${s.drawing}.xml.rels`,
        data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${s.images.map((im, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image${im.media}.png"/>`).join('')}</Relationships>`,
      });
      for (const im of s.images) files.push({ name: `xl/media/image${im.media}.png`, data: im.png });
    }
  }
  return zip(files);
}

/** Keep 7 significant digits (avoids long binary tails such as 0.30000000000000004). */
function roundNum(v) {
  if (Number.isInteger(v)) return v;
  return Number(v.toPrecision(7));
}
