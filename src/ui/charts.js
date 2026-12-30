// Self-contained SVG charts (title, legend and styles inline) with hover tooltips.
// The same SVG is shown in the app and rasterised to PNG for the Excel "Plots" sheet.
// Colours follow a fixed, colour-blind-checked categorical order and are tied to the entity
// (Gamma = blue, Log-normal = orange, Normal = aqua), never to rank. Identity is never colour
// alone: every multi-series chart has a legend, and normal-model lines are also dashed.
import { h } from './dom.js';
import { kde, mean } from '../stats/describe.js';

export const COLORS = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
export const MODEL_COLORS = { gamma: '#257de0', lognormal: '#f47230', normal: '#00b894' };
export const MODEL_NAMES = { gamma: 'Gamma', lognormal: 'Log-normal', normal: 'Normal' };
const INK = '#0f172a', INK2 = '#475569', GRID = '#e8ecf1', AXIS = '#94a3b8', NEUTRAL = '#cbd5e1';
const FONT = 'Inter, system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';

function niceTicks(lo, hi, n = 5) {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return [];
  if (lo === hi) { lo -= 1; hi += 1; }
  const step0 = (hi - lo) / n;
  const mag = Math.pow(10, Math.floor(Math.log10(step0)));
  const err = step0 / mag;
  const step = (err >= 7.5 ? 10 : err >= 3.5 ? 5 : err >= 1.5 ? 2 : 1) * mag;
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return out;
}
export function tickLabel(v) {
  const a = Math.abs(v);
  if (a >= 10000) return v.toLocaleString(undefined, { maximumFractionDigits: 0 });
  if (a >= 100) return v.toFixed(0);
  if (a >= 1) return String(Number(v.toFixed(2)));
  if (a === 0) return '0';
  return String(Number(v.toPrecision(2)));
}
const txt = (x, y, s, o = {}) => h('svg:text', { x, y, fill: o.fill || INK2, 'font-size': o.size || 11, 'font-weight': o.weight || null, 'text-anchor': o.anchor || 'start', transform: o.transform || null, 'font-family': FONT }, s);

/**
 * Chart canvas: title + legend + plot frame. Returns helpers to draw in data coordinates.
 */
function canvas({ title, legend = [], xLo, xHi, yLo, yHi, xLabel, yLabel, width = 600, height = 340, xTicks = true, margin = {} }) {
  const legendRows = legendLayout(legend, width - 32);
  const top = (title ? 34 : 10) + legendRows.length * 20 + (legendRows.length ? 6 : 0);
  const M = { t: top, r: 18, b: 46, l: 60, ...margin };
  const iw = width - M.l - M.r, ih = height - M.t - M.b;
  const sx = (v) => M.l + ((v - xLo) / (xHi - xLo || 1)) * iw;
  const sy = (v) => M.t + ih - ((v - yLo) / (yHi - yLo || 1)) * ih;
  const svg = h('svg:svg', { viewBox: `0 0 ${width} ${height}`, width, height, class: 'chart', role: 'img', 'aria-label': title || 'chart', 'font-family': FONT, style: 'max-width:100%;height:auto' });
  svg.appendChild(h('svg:rect', { x: 0, y: 0, width, height, fill: '#ffffff' }));
  if (title) svg.appendChild(txt(16, 22, title, { fill: INK, size: 14, weight: 600 }));
  legendRows.forEach((row, ri) => {
    let x = 16;
    const y = (title ? 34 : 10) + ri * 20 + 10;
    for (const it of row) {
      if (it.kind === 'line') svg.appendChild(h('svg:line', { x1: x, x2: x + 18, y1: y, y2: y, stroke: it.color, 'stroke-width': 2.5, 'stroke-dasharray': it.dash ? '5 3' : null, 'stroke-linecap': 'round' }));
      else if (it.kind === 'dot') svg.appendChild(h('svg:circle', { cx: x + 9, cy: y, r: 4.5, fill: it.color }));
      else svg.appendChild(h('svg:rect', { x, y: y - 6, width: 18, height: 12, rx: 3, fill: it.color }));
      svg.appendChild(txt(x + 24, y + 4, it.name, { fill: INK, size: 12 }));
      x += it.w;
    }
  });
  const g = h('svg:g');
  for (const t of niceTicks(yLo, yHi)) {
    if (t < yLo - 1e-12 || t > yHi + 1e-12) continue;
    g.appendChild(h('svg:line', { x1: M.l, x2: width - M.r, y1: sy(t), y2: sy(t), stroke: GRID, 'stroke-width': 1 }));
    g.appendChild(txt(M.l - 8, sy(t) + 4, tickLabel(t), { anchor: 'end' }));
  }
  if (xTicks) {
    for (const t of niceTicks(xLo, xHi, 6)) {
      if (t < xLo - 1e-12 || t > xHi + 1e-12) continue;
      g.appendChild(h('svg:line', { x1: sx(t), x2: sx(t), y1: M.t + ih, y2: M.t + ih + 4, stroke: AXIS }));
      g.appendChild(txt(sx(t), M.t + ih + 17, tickLabel(t), { anchor: 'middle' }));
    }
  }
  g.appendChild(h('svg:line', { x1: M.l, x2: width - M.r, y1: M.t + ih, y2: M.t + ih, stroke: AXIS, 'stroke-width': 1 }));
  if (xLabel) g.appendChild(txt(M.l + iw / 2, height - 8, xLabel, { anchor: 'middle', fill: INK, size: 12 }));
  if (yLabel) g.appendChild(txt(16, M.t + ih / 2, yLabel, { anchor: 'middle', fill: INK, size: 12, transform: `rotate(-90 16 ${M.t + ih / 2})` }));
  svg.appendChild(g);
  return { svg, sx, sy, iw, ih, M, width, height };
}

function legendLayout(items, maxW) {
  const rows = [];
  let row = [], w = 0;
  for (const it of items) {
    const iw = 30 + it.name.length * 6.6 + 18;
    if (w + iw > maxW && row.length) { rows.push(row); row = []; w = 0; }
    row.push({ ...it, w: iw });
    w += iw;
  }
  if (row.length) rows.push(row);
  return rows;
}

function figure(svg, tip, note, exportInfo) {
  const fig = h('figure', { class: 'chart-box' }, h('div', { class: 'chart-area' }, svg, tip), note ? h('figcaption', { class: 'chart-note' }, note) : null);
  fig._svg = svg;
  fig._export = exportInfo;
  return fig;
}
function tooltip() { return h('div', { class: 'chart-tip', hidden: true }); }
function showTip(tip, svg, evt, html) {
  const r = svg.getBoundingClientRect();
  tip.hidden = false;
  tip.innerHTML = html;
  const x = evt.clientX - r.left, y = evt.clientY - r.top;
  tip.style.left = `${Math.min(x + 14, r.width - 190)}px`;
  tip.style.top = `${Math.max(0, y - 12)}px`;
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const path = (pts, sx, sy) => pts.map((p, j) => `${j ? 'L' : 'M'}${sx(p[0]).toFixed(1)},${sy(p[1]).toFixed(1)}`).join('');
const notEnough = (msg = 'Not enough data to draw this chart.') => h('p', { class: 'muted small' }, msg);

/** Histogram of observed values with model-implied density curves (and optional flagged values). */
export function histogramChart(values, { title = '', xLabel = '', curves = [], flags = null, bins = null, note = '' } = {}) {
  const v = values.filter(Number.isFinite);
  if (v.length < 3) return notEnough();
  const sorted = v.slice().sort((a, b) => a - b);
  const lo = Math.min(0, sorted[0]);
  const hi = sorted[Math.floor(0.995 * (sorted.length - 1))] * 1.04 || sorted[sorted.length - 1];
  const nb = bins || Math.min(36, Math.max(10, Math.ceil(Math.sqrt(v.length) * 1.2)));
  const bw = (hi - lo) / nb || 1;
  const counts = new Array(nb).fill(0), flagged = new Array(nb).fill(0);
  let beyond = 0;
  values.forEach((x, i) => {
    if (!Number.isFinite(x)) return;
    if (x > hi) { beyond++; return; }
    const b = Math.min(nb - 1, Math.max(0, Math.floor((x - lo) / bw)));
    counts[b]++;
    if (flags && flags[i]) flagged[b]++;
  });
  const dens = counts.map((c) => c / (v.length * bw));
  const cv = curves.map((c) => ({ ...c, pts: (c.pts || []).filter((p) => p[0] >= lo && p[0] <= hi && Number.isFinite(p[1])) }));
  const yHi = Math.max(...dens, ...cv.flatMap((c) => c.pts.map((p) => p[1]))) * 1.08 || 1;
  const legend = [{ name: flags ? 'All participants' : 'Observed', color: NEUTRAL, kind: 'bar' }];
  if (flags) legend.push({ name: 'Flagged', color: '#ec4647', kind: 'bar' });
  cv.forEach((c) => legend.push({ name: c.name, color: c.color, dash: c.dash, kind: 'line' }));
  const { svg, sx, sy } = canvas({ title, legend, xLo: lo, xHi: hi, yLo: 0, yHi, xLabel, yLabel: 'Density' });
  const tip = tooltip();
  dens.forEach((d, i) => {
    const x0 = sx(lo + i * bw), x1 = sx(lo + (i + 1) * bw), y = sy(d);
    const bar = h('svg:rect', { x: x0 + 1, y, width: Math.max(0.5, x1 - x0 - 2), height: Math.max(0, sy(0) - y), fill: NEUTRAL, rx: 2 });
    bar.addEventListener('mousemove', (e) => showTip(tip, svg, e, `<b>${tickLabel(lo + i * bw)} – ${tickLabel(lo + (i + 1) * bw)}</b><br>${counts[i]} value(s)${flags ? `, ${flagged[i]} flagged` : ''}`));
    bar.addEventListener('mouseleave', () => { tip.hidden = true; });
    svg.appendChild(bar);
    if (flags && flagged[i]) {
      const fy = sy(flagged[i] / (v.length * bw));
      svg.appendChild(h('svg:rect', { x: x0 + 1, y: fy, width: Math.max(0.5, x1 - x0 - 2), height: Math.max(0, sy(0) - fy), fill: '#ec4647', rx: 2, 'pointer-events': 'none' }));
    }
  });
  for (const c of cv) svg.appendChild(h('svg:path', { d: path(c.pts.map((p) => [p[0], Math.min(p[1], yHi)]), sx, sy), fill: 'none', stroke: c.color, 'stroke-width': 2.2, 'stroke-dasharray': c.dash ? '6 4' : null, 'stroke-linejoin': 'round', 'pointer-events': 'none' }));
  const n2 = beyond ? `${beyond} value(s) above the 99.5th percentile are not drawn. ${note}` : note;
  return figure(svg, tip, n2, { title });
}

/** Several Q–Q series on one plot with the identity line (e.g. normal scores of PIT values). */
export function qqMultiChart(series, { title = '', xLabel = 'Expected (standard normal)', yLabel = 'Observed (normal score)', note = '', identity = true } = {}) {
  const s = series.filter((x) => x.points && x.points.length >= 3);
  if (!s.length) return notEnough();
  const all = s.flatMap((x) => x.points);
  const xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
  const lo = Math.max(-4.5, Math.min(...xs, ...ys)), hi = Math.min(4.5, Math.max(...xs, ...ys));
  const pad = (hi - lo) * 0.04;
  const legend = s.map((x) => ({ name: x.name, color: x.color, kind: 'dot' }));
  const { svg, sx, sy } = canvas({ title, legend: s.length > 1 ? legend : [], xLo: lo - pad, xHi: hi + pad, yLo: lo - pad, yHi: hi + pad, xLabel, yLabel, width: 600, height: 420 });
  if (identity) svg.appendChild(h('svg:line', { x1: sx(lo - pad), y1: sy(lo - pad), x2: sx(hi + pad), y2: sy(hi + pad), stroke: '#64748b', 'stroke-width': 1.5, 'stroke-dasharray': '5 4' }));
  const tip = tooltip();
  for (const x of s) {
    const step = Math.max(1, Math.floor(x.points.length / 400));
    for (let i = 0; i < x.points.length; i += step) {
      const p = x.points[i];
      if (p[1] < lo - pad || p[1] > hi + pad) continue;
      const c = h('svg:circle', { cx: sx(p[0]), cy: sy(p[1]), r: 3.4, fill: x.color, 'fill-opacity': 0.75, stroke: '#fff', 'stroke-width': 0.8 });
      c.addEventListener('mousemove', (e) => showTip(tip, svg, e, `<b>${esc(x.name)}</b><br>expected ${tickLabel(p[0])}<br>observed ${tickLabel(p[1])}`));
      c.addEventListener('mouseleave', () => { tip.hidden = true; });
      svg.appendChild(c);
    }
  }
  return figure(svg, tip, note, { title });
}

/** Q–Q plot with a reference line through the quartiles. */
export function qqChart(points, { title = '', xLabel = 'Theoretical quantiles', yLabel = 'Observed quantiles', note = 'Points close to the dashed line support the assumption.' } = {}) {
  const p = points.filter((q) => Number.isFinite(q[0]) && Number.isFinite(q[1]));
  if (p.length < 3) return notEnough();
  const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]);
  const px = (Math.max(...xs) - Math.min(...xs)) * 0.04 || 1, py = (Math.max(...ys) - Math.min(...ys)) * 0.04 || 1;
  const xLo = Math.min(...xs) - px, xHi = Math.max(...xs) + px, yLo = Math.min(...ys) - py, yHi = Math.max(...ys) + py;
  const { svg, sx, sy } = canvas({ title, xLo, xHi, yLo, yHi, xLabel, yLabel, width: 600, height: 380 });
  const i1 = Math.floor(p.length * 0.25), i3 = Math.floor(p.length * 0.75);
  const slope = (p[i3][1] - p[i1][1]) / (p[i3][0] - p[i1][0] || 1);
  const inter = p[i1][1] - slope * p[i1][0];
  const clipY = (v) => Math.max(yLo, Math.min(yHi, v));
  svg.appendChild(h('svg:line', { x1: sx(xLo), y1: sy(clipY(inter + slope * xLo)), x2: sx(xHi), y2: sy(clipY(inter + slope * xHi)), stroke: '#64748b', 'stroke-width': 1.5, 'stroke-dasharray': '5 4' }));
  const tip = tooltip();
  const step = Math.max(1, Math.floor(p.length / 500));
  for (let i = 0; i < p.length; i += step) {
    const c = h('svg:circle', { cx: sx(p[i][0]), cy: sy(p[i][1]), r: 3.4, fill: COLORS[0], 'fill-opacity': 0.75, stroke: '#fff', 'stroke-width': 0.8 });
    c.addEventListener('mousemove', (e) => showTip(tip, svg, e, `theoretical ${tickLabel(p[i][0])}<br>observed ${tickLabel(p[i][1])}`));
    c.addEventListener('mouseleave', () => { tip.hidden = true; });
    svg.appendChild(c);
  }
  return figure(svg, tip, note, { title });
}

/** Scatter plot with optional least-squares trend line. */
export function scatterChart(points, { title = '', xLabel = '', yLabel = '', note = '', trend = true } = {}) {
  const p = points.filter((q) => Number.isFinite(q[0]) && Number.isFinite(q[1]));
  if (p.length < 3) return notEnough();
  const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]);
  const px = (Math.max(...xs) - Math.min(...xs)) * 0.05 || 1, py = (Math.max(...ys) - Math.min(...ys)) * 0.06 || 1;
  const xLo = Math.min(...xs) - px, xHi = Math.max(...xs) + px;
  const { svg, sx, sy } = canvas({ title, xLo, xHi, yLo: Math.min(0, Math.min(...ys) - py), yHi: Math.max(...ys) + py, xLabel, yLabel, width: 600, height: 380 });
  const tip = tooltip();
  for (const q of p) {
    const c = h('svg:circle', { cx: sx(q[0]), cy: sy(q[1]), r: 3.6, fill: COLORS[0], 'fill-opacity': 0.6, stroke: '#fff', 'stroke-width': 0.8 });
    c.addEventListener('mousemove', (e) => showTip(tip, svg, e, `${esc(xLabel)}: ${tickLabel(q[0])}<br>${esc(yLabel)}: ${tickLabel(q[1])}`));
    c.addEventListener('mouseleave', () => { tip.hidden = true; });
    svg.appendChild(c);
  }
  if (trend) {
    const mx = mean(xs), my = mean(ys);
    let sxy = 0, sxx = 0;
    for (const q of p) { sxy += (q[0] - mx) * (q[1] - my); sxx += (q[0] - mx) ** 2; }
    const b = sxx ? sxy / sxx : 0;
    svg.appendChild(h('svg:line', { x1: sx(xLo), y1: sy(my + b * (xLo - mx)), x2: sx(xHi), y2: sy(my + b * (xHi - mx)), stroke: COLORS[1], 'stroke-width': 2, 'pointer-events': 'none' }));
  }
  return figure(svg, tip, note, { title });
}

/** Grouped vertical bars (categories × series). */
export function groupedBarChart(categories, series, { title = '', xLabel = '', yLabel = '', note = '', fmt = tickLabel } = {}) {
  const vals = series.flatMap((s) => s.values).filter(Number.isFinite);
  if (!vals.length) return notEnough();
  const yHi = Math.max(1e-12, ...vals) * 1.12;
  const width = 600;
  const { svg, sy, iw, M, height } = canvas({ title, legend: series.length > 1 ? series.map((s) => ({ name: s.name, color: s.color, kind: 'bar' })) : [], xLo: 0, xHi: 1, yLo: 0, yHi, xLabel, yLabel, width, height: 340, xTicks: false });
  const band = iw / categories.length;
  const gap = 2;
  const bw = Math.min(30, (band * 0.76 - gap * (series.length - 1)) / series.length);
  const tip = tooltip();
  categories.forEach((cat, ci) => {
    const x0 = M.l + ci * band + (band - (bw * series.length + gap * (series.length - 1))) / 2;
    series.forEach((s, si) => {
      const v = s.values[ci];
      if (!Number.isFinite(v)) return;
      const y = sy(v), base = sy(0);
      const x = x0 + si * (bw + gap);
      const r = Math.min(4, bw / 2, base - y);
      const d = `M${x},${base}V${y + r}Q${x},${y} ${x + r},${y}H${x + bw - r}Q${x + bw},${y} ${x + bw},${y + r}V${base}Z`;
      const bar = h('svg:path', { d, fill: s.color });
      bar.addEventListener('mousemove', (e) => showTip(tip, svg, e, `<b>${esc(cat)}</b><br>${esc(s.name)}: ${fmt(v)}`));
      bar.addEventListener('mouseleave', () => { tip.hidden = true; });
      svg.appendChild(bar);
    });
    svg.appendChild(txt(M.l + ci * band + band / 2, height - M.b + 17, cat, { anchor: 'middle' }));
  });
  return figure(svg, tip, note, { title });
}

/** Horizontal bars (one series), in the given order. */
export function horizontalBarChart(items, { title = '', valueLabel = '', unit = '', color = COLORS[0], note = '' } = {}) {
  if (!items.length) return notEnough();
  const narrow = globalThis.innerWidth < 600; // phones: a narrower drawing keeps the words readable
  const rowH = 26, left = narrow ? 150 : 200, width = narrow ? 390 : 640, cut = narrow ? 22 : 30;
  const top = title ? 40 : 12;
  const height = top + items.length * rowH + 14;
  const max = Math.max(1e-9, ...items.map((i) => i.value || 0));
  const svg = h('svg:svg', { viewBox: `0 0 ${width} ${height}`, width, height, class: 'chart', role: 'img', 'aria-label': title, 'font-family': FONT, style: 'max-width:100%;height:auto' });
  svg.appendChild(h('svg:rect', { x: 0, y: 0, width, height, fill: '#fff' }));
  if (title) svg.appendChild(txt(16, 22, title, { fill: INK, size: 14, weight: 600 }));
  const tip = tooltip();
  const scale = (v) => ((width - left - 80) * v) / max;
  items.forEach((it, i) => {
    const y = top + i * rowH;
    svg.appendChild(txt(left - 10, y + 16, it.label.length > cut ? `${it.label.slice(0, cut - 1)}…` : it.label, { anchor: 'end', fill: INK, size: 12 }));
    const w = Math.max(2, scale(it.value || 0));
    const bar = h('svg:rect', { x: left, y: y + 4, width: w, height: rowH - 9, rx: 4, fill: it.color || color });
    bar.addEventListener('mousemove', (e) => showTip(tip, svg, e, `<b>${esc(it.label)}</b><br>${esc(valueLabel)}: ${tickLabel(it.value || 0)}${unit}`));
    bar.addEventListener('mouseleave', () => { tip.hidden = true; });
    svg.appendChild(bar);
    svg.appendChild(txt(left + w + 6, y + 16, `${tickLabel(it.value || 0)}${unit}`, { fill: INK2, size: 11.5 }));
  });
  return figure(svg, tip, note, { title });
}

/** Kernel density curves for several series, with dashed mean lines and a crosshair tooltip. */
export function densityChart(series, { title = '', xLabel = '', note = 'Dashed vertical lines mark each mean.', refLines = [], onPick = null } = {}) {
  const s = series.filter((x) => x.values.filter(Number.isFinite).length >= 3);
  if (!s.length) return notEnough();
  const all = s.flatMap((x) => x.values.filter(Number.isFinite)).sort((a, b) => a - b);
  // Intakes stop at zero; an energy gap can be below it (intake above the requirement) and must show.
  const range = all[all.length - 1] - all[0];
  const top = all[Math.floor(0.995 * (all.length - 1))];
  let lo = all[0] < 0 ? all[0] - range * 0.05 : Math.max(0, all[0] - range * 0.05);
  const hi = top > 0 ? top * 1.08 : top + range * 0.05 || all[all.length - 1];
  if (lo >= hi) lo = hi - (Math.abs(hi) || 1);
  let hi2 = hi;
  for (const r of refLines) if (Number.isFinite(r.x) && r.x > hi2) hi2 = r.x * 1.04;
  const curves = s.map((x) => ({ ...x, pts: kde(x.values.filter(Number.isFinite), 160, lo, hi2), m: mean(x.values.filter(Number.isFinite)) }));
  const yHi = Math.max(...curves.flatMap((c) => c.pts.map((p) => p[1]))) * 1.08 || 1;
  const legend = [...curves.map((c) => ({ name: c.name, color: c.color, kind: 'line' })), ...refLines.filter((r) => Number.isFinite(r.x)).map((r) => ({ name: r.label, color: r.color || '#b91c1c', kind: 'line', dash: true }))];
  const { svg, sx, sy, M, ih, iw } = canvas({ title, legend, xLo: lo, xHi: hi2, yLo: 0, yHi, xLabel, yLabel: 'Density' });
  for (const c of curves) {
    const d = path(c.pts, sx, sy);
    svg.appendChild(h('svg:path', { d: `${d}L${sx(hi2)},${sy(0)}L${sx(lo)},${sy(0)}Z`, fill: c.color, 'fill-opacity': 0.1, stroke: 'none' }));
    svg.appendChild(h('svg:path', { d, fill: 'none', stroke: c.color, 'stroke-width': 2.2, 'stroke-linejoin': 'round' }));
    if (c.m <= hi2) svg.appendChild(h('svg:line', { x1: sx(c.m), x2: sx(c.m), y1: M.t, y2: M.t + ih, stroke: c.color, 'stroke-width': 1.5, 'stroke-dasharray': '5 4' }));
  }
  for (const r of refLines) {
    if (!Number.isFinite(r.x)) continue;
    svg.appendChild(h('svg:line', { x1: sx(r.x), x2: sx(r.x), y1: M.t, y2: M.t + ih, stroke: r.color || '#b91c1c', 'stroke-width': 2.2, 'stroke-dasharray': '7 4', 'pointer-events': 'none' }));
  }
  const tip = tooltip();
  const cross = h('svg:line', { y1: M.t, y2: M.t + ih, stroke: '#64748b', 'stroke-dasharray': '3 3', visibility: 'hidden' });
  svg.appendChild(cross);
  const hit = h('svg:rect', { x: M.l, y: M.t, width: iw, height: ih, fill: 'transparent' });
  const W = Number(svg.getAttribute('width'));
  hit.addEventListener('mousemove', (e) => {
    const r = svg.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    const xv = lo + ((px - M.l) / iw) * (hi2 - lo);
    cross.setAttribute('x1', px); cross.setAttribute('x2', px); cross.setAttribute('visibility', 'visible');
    const k = Math.max(0, Math.min(159, Math.round(((xv - lo) / (hi2 - lo)) * 159)));
    showTip(tip, svg, e, `<b>${tickLabel(xv)}</b>${curves.map((c) => `<div><span class="dot" style="background:${c.color}"></span>${esc(c.name)}: mean ${tickLabel(c.m)} · density ${c.pts[k][1].toPrecision(2)}</div>`).join('')}${onPick ? '<div class="tip-hint">click to see the participants in this tail</div>' : ''}`);
  });
  if (onPick) {
    hit.style.cursor = 'pointer';
    hit.addEventListener('click', (e) => {
      const r = svg.getBoundingClientRect();
      const px = ((e.clientX - r.left) / r.width) * W;
      onPick(lo + ((px - M.l) / iw) * (hi2 - lo));
    });
  }
  hit.addEventListener('mouseleave', () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); });
  svg.appendChild(hit);
  return figure(svg, tip, note, { title });
}

/** Rasterise a chart SVG to PNG bytes (for Excel). */
export async function svgToPng(svg, scale = 2) {
  const w = Number(svg.getAttribute('width')), hgt = Number(svg.getAttribute('height'));
  const clone = svg.cloneNode(true);
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.removeAttribute('style');
  clone.setAttribute('width', w);
  clone.setAttribute('height', hgt);
  const xml = new XMLSerializer().serializeToString(clone);
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = w * scale; c.height = hgt * scale;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, 0, 0, c.width, c.height);
  const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
  return { png: new Uint8Array(await blob.arrayBuffer()), width: w, height: hgt };
}

/**
 * Diverging horizontal bars around zero (e.g. FFQ − DR difference per food group), largest at the top.
 * rows: [{label, value, lo, hi, tip}] — lo/hi draw a 95% CI whisker when given.
 */
export function divergingBarChart(rows, { title = '', xLabel = '', posColor = COLORS[0], negColor = '#d62728', ci = true, note = '' } = {}) {
  const items = rows.filter((r) => Number.isFinite(r.value));
  if (!items.length) return notEnough();
  const rowH = 30, width = 720;
  const left = Math.min(260, Math.max(110, 14 + 6.9 * Math.max(...items.map((i) => i.label.length))));
  const top = title ? 44 : 14, bottom = 52, right = 24;
  const height = top + items.length * rowH + bottom;
  const vals = items.flatMap((i) => [i.value, ci && Number.isFinite(i.lo) ? i.lo : i.value, ci && Number.isFinite(i.hi) ? i.hi : i.value, 0]);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = (hi - lo || 1) * 0.04;
  lo -= lo < 0 ? pad : 0; hi += hi > 0 ? pad : 0;
  const ticks = niceTicks(lo, hi, 7);
  lo = Math.min(lo, ticks[0]); hi = Math.max(hi, ticks[ticks.length - 1]);
  const iw = width - left - right;
  const sx = (v) => left + ((v - lo) / (hi - lo || 1)) * iw;
  const svg = h('svg:svg', { viewBox: `0 0 ${width} ${height}`, width, height, class: 'chart', role: 'img', 'aria-label': title || 'chart', 'font-family': FONT, style: 'max-width:100%;height:auto' });
  svg.appendChild(h('svg:rect', { x: 0, y: 0, width, height, fill: '#fff' }));
  if (title) svg.appendChild(txt(width / 2, 24, title, { anchor: 'middle', fill: INK, size: 14.5, weight: 700 }));
  const plotBottom = top + items.length * rowH + 6;
  for (const t of ticks) {
    if (t < lo - 1e-12 || t > hi + 1e-12) continue;
    svg.appendChild(h('svg:line', { x1: sx(t), x2: sx(t), y1: top - 6, y2: plotBottom, stroke: GRID, 'stroke-width': 1 }));
    svg.appendChild(h('svg:line', { x1: sx(t), x2: sx(t), y1: plotBottom, y2: plotBottom + 5, stroke: INK2 }));
    svg.appendChild(txt(sx(t), plotBottom + 19, tickLabel(t), { anchor: 'middle', fill: INK2, size: 11.5 }));
  }
  svg.appendChild(h('svg:line', { x1: left, x2: left + iw, y1: plotBottom, y2: plotBottom, stroke: INK2, 'stroke-width': 1.2 }));
  svg.appendChild(h('svg:line', { x1: left, x2: left, y1: top - 6, y2: plotBottom, stroke: INK2, 'stroke-width': 1.2 }));
  if (xLabel) svg.appendChild(txt(left + iw / 2, height - 10, xLabel, { anchor: 'middle', fill: INK, size: 12.5, weight: 600 }));
  const tip = tooltip();
  items.forEach((it, i) => {
    const y = top + i * rowH;
    const cy = y + rowH / 2;
    svg.appendChild(h('svg:line', { x1: left - 5, x2: left, y1: cy, y2: cy, stroke: INK2 }));
    svg.appendChild(txt(left - 9, cy + 4, it.label.length > 36 ? `${it.label.slice(0, 35)}…` : it.label, { anchor: 'end', fill: INK, size: 12.5 }));
    const x0 = sx(0), x1 = sx(it.value);
    const bar = h('svg:rect', { x: Math.min(x0, x1), y: y + 6, width: Math.max(1, Math.abs(x1 - x0)), height: rowH - 12, fill: it.value >= 0 ? posColor : negColor });
    const hit = h('svg:rect', { x: left, y, width: iw, height: rowH, fill: 'transparent' });
    for (const el of [bar, hit]) {
      el.addEventListener('mousemove', (e) => showTip(tip, svg, e, it.tip || `<b>${esc(it.label)}</b><br>${tickLabel(it.value)}`));
      el.addEventListener('mouseleave', () => { tip.hidden = true; });
    }
    svg.appendChild(bar);
    if (ci && Number.isFinite(it.lo) && Number.isFinite(it.hi)) {
      const a = sx(it.lo), b = sx(it.hi);
      svg.appendChild(h('svg:line', { x1: a, x2: b, y1: cy, y2: cy, stroke: INK, 'stroke-width': 1.3, 'pointer-events': 'none' }));
      for (const x of [a, b]) svg.appendChild(h('svg:line', { x1: x, x2: x, y1: cy - 5, y2: cy + 5, stroke: INK, 'stroke-width': 1.3, 'pointer-events': 'none' }));
    }
    svg.appendChild(hit);
  });
  svg.appendChild(h('svg:line', { x1: sx(0), x2: sx(0), y1: top - 6, y2: plotBottom, stroke: INK, 'stroke-width': 1.2, 'stroke-dasharray': '4 3', 'pointer-events': 'none' }));
  return figure(svg, tip, note, { title });
}

/**
 * Scatter of several series with optional horizontal / vertical reference lines and clickable points.
 * series: [{name, color, points: [{x, y, id, label}]}]; hLines / vLines: [{v, label, color, dash}].
 */
export function pointsChart(series, { title = '', xLabel = '', yLabel = '', note = '', hLines = [], vLines = [], onPick = null, width = 980, height = 480 } = {}) {
  const pts = series.flatMap((s) => s.points.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y)));
  if (pts.length < 3) return notEnough('At least 3 participants with both values are needed for this chart.');
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  for (const l of vLines) if (Number.isFinite(l.v)) xs.push(l.v);
  for (const l of hLines) if (Number.isFinite(l.v)) ys.push(l.v);
  const px = (Math.max(...xs) - Math.min(...xs)) * 0.05 || 1, py = (Math.max(...ys) - Math.min(...ys)) * 0.06 || 1;
  const xLo = Math.min(...xs) - px, xHi = Math.max(...xs) + px;
  const yLo = Math.min(0, Math.min(...ys) - py), yHi = Math.max(...ys) + py;
  const legend = [...series.filter((s) => s.points.length).map((s) => ({ name: s.name, color: s.color, kind: 'dot' })), ...hLines.filter((l) => l.label).map((l) => ({ name: l.label, color: l.color || '#b91c1c', kind: 'line', dash: true }))];
  const { svg, sx, sy, M, iw, ih } = canvas({ title, legend, xLo, xHi, yLo, yHi, xLabel, yLabel, width, height });
  for (const l of vLines) if (Number.isFinite(l.v)) svg.appendChild(h('svg:line', { x1: sx(l.v), x2: sx(l.v), y1: M.t, y2: M.t + ih, stroke: l.color || '#94a3b8', 'stroke-width': 1.4, 'stroke-dasharray': '4 4', 'pointer-events': 'none' }));
  for (const l of hLines) if (Number.isFinite(l.v)) svg.appendChild(h('svg:line', { x1: M.l, x2: M.l + iw, y1: sy(l.v), y2: sy(l.v), stroke: l.color || '#b91c1c', 'stroke-width': 2.2, 'stroke-dasharray': '7 4', 'pointer-events': 'none' }));
  const tip = tooltip();
  for (const s of series) {
    for (const p of s.points) {
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
      const c = h('svg:circle', { cx: sx(p.x), cy: sy(p.y), r: 4.2, fill: s.color, 'fill-opacity': 0.7, stroke: '#fff', 'stroke-width': 1, style: onPick ? 'cursor:pointer' : null });
      c.addEventListener('mousemove', (e) => showTip(tip, svg, e, `<b>${esc(p.label || p.id || '')}</b> · ${esc(s.name)}<br>${esc(xLabel)}: ${tickLabel(p.x)}<br>${esc(yLabel)}: ${tickLabel(p.y)}${onPick ? '<div class="tip-hint">click to open the participant</div>' : ''}`));
      c.addEventListener('mouseleave', () => { tip.hidden = true; });
      if (onPick) c.addEventListener('click', () => onPick(p, s));
      svg.appendChild(c);
    }
  }
  return figure(svg, tip, note, { title });
}
