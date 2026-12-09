// Lightweight SVG charts with hover tooltips.
// Categorical colours follow a validated colour-blind-safe order (blue, orange, aqua);
// identity is never colour-only: every multi-series chart has a legend.
import { h } from './dom.js';
import { kde, mean } from '../stats/describe.js';

export const COLORS = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
const W = 560, H = 300, M = { t: 16, r: 16, b: 44, l: 58 };

function niceTicks(lo, hi, n = 5) {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return [];
  if (lo === hi) { lo -= 1; hi += 1; }
  const span = hi - lo;
  const step0 = span / n;
  const mag = Math.pow(10, Math.floor(Math.log10(step0)));
  const err = step0 / mag;
  const step = (err >= 7.5 ? 10 : err >= 3.5 ? 5 : err >= 1.5 ? 2 : 1) * mag;
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return out;
}
function tickLabel(v) {
  const a = Math.abs(v);
  if (a >= 10000) return v.toLocaleString(undefined, { maximumFractionDigits: 0 });
  if (a >= 100) return v.toFixed(0);
  if (a >= 1) return String(Number(v.toFixed(2)));
  if (a === 0) return '0';
  return String(Number(v.toPrecision(2)));
}

function frame({ xLo, xHi, yLo, yHi, xLabel, yLabel, width = W, height = H }) {
  const iw = width - M.l - M.r, ih = height - M.t - M.b;
  const sx = (v) => M.l + ((v - xLo) / (xHi - xLo || 1)) * iw;
  const sy = (v) => M.t + ih - ((v - yLo) / (yHi - yLo || 1)) * ih;
  const svg = h('svg:svg', { viewBox: `0 0 ${width} ${height}`, class: 'chart', role: 'img' });
  const g = h('svg:g', { class: 'axes' });
  for (const t of niceTicks(yLo, yHi)) {
    if (t < yLo || t > yHi) continue;
    g.appendChild(h('svg:line', { x1: M.l, x2: width - M.r, y1: sy(t), y2: sy(t), class: 'grid' }));
    g.appendChild(h('svg:text', { x: M.l - 6, y: sy(t) + 4, 'text-anchor': 'end', class: 'tick' }, tickLabel(t)));
  }
  for (const t of niceTicks(xLo, xHi, 6)) {
    if (t < xLo || t > xHi) continue;
    g.appendChild(h('svg:line', { x1: sx(t), x2: sx(t), y1: M.t + ih, y2: M.t + ih + 4, class: 'axis' }));
    g.appendChild(h('svg:text', { x: sx(t), y: M.t + ih + 17, 'text-anchor': 'middle', class: 'tick' }, tickLabel(t)));
  }
  g.appendChild(h('svg:line', { x1: M.l, x2: width - M.r, y1: M.t + ih, y2: M.t + ih, class: 'axis' }));
  if (xLabel) g.appendChild(h('svg:text', { x: M.l + iw / 2, y: height - 6, 'text-anchor': 'middle', class: 'label' }, xLabel));
  if (yLabel) g.appendChild(h('svg:text', { x: 14, y: M.t + ih / 2, 'text-anchor': 'middle', transform: `rotate(-90 14 ${M.t + ih / 2})`, class: 'label' }, yLabel));
  svg.appendChild(g);
  return { svg, sx, sy, iw, ih };
}

function legend(items) {
  return h('div', { class: 'legend' }, items.map((it) => h('span', { class: 'legend-item' },
    h('span', { class: `swatch ${it.dash ? 'dash' : ''}`, style: { background: it.dash ? 'transparent' : it.color, borderColor: it.color } }), it.name)));
}

function wrap(title, svg, legendEl, tipEl, note) {
  return h('figure', { class: 'chart-box' }, title ? h('figcaption', null, title) : null, legendEl, h('div', { class: 'chart-area' }, svg, tipEl), note ? h('p', { class: 'muted small' }, note) : null);
}

function tooltip() {
  return h('div', { class: 'chart-tip', hidden: true });
}
function showTip(tip, svg, evt, html) {
  const r = svg.getBoundingClientRect();
  tip.hidden = false;
  tip.innerHTML = html;
  const x = evt.clientX - r.left, y = evt.clientY - r.top;
  tip.style.left = `${Math.min(x + 12, r.width - 170)}px`;
  tip.style.top = `${Math.max(0, y - 10)}px`;
}

/** Kernel density curves for several series, with dashed mean lines and a crosshair tooltip. */
export function densityChart(series, { title = '', xLabel = '', clipZero = true } = {}) {
  const s = series.filter((x) => x.values.filter(Number.isFinite).length >= 3);
  if (!s.length) return h('p', { class: 'muted' }, 'Not enough data to draw the distribution.');
  const all = s.flatMap((x) => x.values.filter(Number.isFinite));
  let lo = Math.min(...all), hi = Math.max(...all);
  const pad = (hi - lo) * 0.08;
  lo = clipZero ? Math.max(0, lo - pad) : lo - pad; hi += pad;
  const curves = s.map((x) => ({ ...x, pts: kde(x.values, 160, lo, hi), m: mean(x.values.filter(Number.isFinite)) }));
  const yHi = Math.max(...curves.flatMap((c) => c.pts.map((p) => p[1]))) * 1.08;
  const { svg, sx, sy, ih } = frame({ xLo: lo, xHi: hi, yLo: 0, yHi, xLabel, yLabel: 'Density' });
  curves.forEach((c, i) => {
    const color = c.color || COLORS[i];
    const d = c.pts.map((p, j) => `${j ? 'L' : 'M'}${sx(p[0]).toFixed(1)},${sy(p[1]).toFixed(1)}`).join('');
    svg.appendChild(h('svg:path', { d: `${d}L${sx(hi)},${sy(0)}L${sx(lo)},${sy(0)}Z`, fill: color, 'fill-opacity': 0.12, stroke: 'none' }));
    svg.appendChild(h('svg:path', { d, fill: 'none', stroke: color, 'stroke-width': 2 }));
    svg.appendChild(h('svg:line', { x1: sx(c.m), x2: sx(c.m), y1: M.t, y2: M.t + ih, stroke: color, 'stroke-width': 1.5, 'stroke-dasharray': '5 4' }));
  });
  const tip = tooltip();
  const cross = h('svg:line', { y1: M.t, y2: M.t + ih, class: 'crosshair', visibility: 'hidden' });
  svg.appendChild(cross);
  const hit = h('svg:rect', { x: M.l, y: M.t, width: W - M.l - M.r, height: ih, fill: 'transparent' });
  hit.addEventListener('mousemove', (e) => {
    const r = svg.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    const xv = lo + ((px - M.l) / (W - M.l - M.r)) * (hi - lo);
    cross.setAttribute('x1', px); cross.setAttribute('x2', px); cross.setAttribute('visibility', 'visible');
    const rows = curves.map((c, i) => {
      const k = Math.round(((xv - lo) / (hi - lo)) * 159);
      const p = c.pts[Math.max(0, Math.min(159, k))];
      return `<div><span class="dot" style="background:${c.color || COLORS[i]}"></span>${c.name}: density ${p ? p[1].toPrecision(3) : '–'} · mean ${tickLabel(c.m)}</div>`;
    });
    showTip(tip, svg, e, `<b>${tickLabel(xv)}</b>${rows.join('')}`);
  });
  hit.addEventListener('mouseleave', () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); });
  svg.appendChild(hit);
  return wrap(title, svg, legend([...curves.map((c, i) => ({ name: c.name, color: c.color || COLORS[i] }))]), tip, 'Dashed lines mark each mean.');
}

/** Histogram with optional fitted density curves. */
export function histogramChart(values, { title = '', xLabel = '', curves = [], bins = null, flags = null } = {}) {
  const v = values.filter(Number.isFinite);
  if (v.length < 2) return h('p', { class: 'muted' }, 'Not enough data.');
  const lo = Math.min(...v), hi = Math.max(...v);
  const nb = bins || Math.min(40, Math.max(8, Math.ceil(Math.sqrt(v.length))));
  const bw = (hi - lo) / nb || 1;
  const counts = new Array(nb).fill(0), flagged = new Array(nb).fill(0);
  values.forEach((x, i) => {
    if (!Number.isFinite(x)) return;
    const b = Math.min(nb - 1, Math.floor((x - lo) / bw));
    counts[b]++;
    if (flags && flags[i]) flagged[b]++;
  });
  const dens = counts.map((c) => c / (v.length * bw));
  const curvePts = curves.map((c) => ({ ...c, pts: Array.from({ length: 120 }, (_, i) => { const x = lo + ((hi - lo) * i) / 119; return [x, c.f(x)]; }) }));
  const yHi = Math.max(...dens, ...curvePts.flatMap((c) => c.pts.map((p) => (Number.isFinite(p[1]) ? p[1] : 0)))) * 1.08;
  const { svg, sx, sy } = frame({ xLo: lo, xHi: hi, yLo: 0, yHi, xLabel, yLabel: 'Density' });
  const tip = tooltip();
  dens.forEach((d, i) => {
    const x0 = sx(lo + i * bw), x1 = sx(lo + (i + 1) * bw);
    const y = sy(d);
    const bar = h('svg:rect', { x: x0 + 1, y, width: Math.max(0.5, x1 - x0 - 2), height: Math.max(0, sy(0) - y), fill: '#9dc8f7', rx: 2 });
    bar.addEventListener('mousemove', (e) => showTip(tip, svg, e, `${tickLabel(lo + i * bw)} – ${tickLabel(lo + (i + 1) * bw)}<br>${counts[i]} values${flags ? `, ${flagged[i]} flagged` : ''}`));
    bar.addEventListener('mouseleave', () => { tip.hidden = true; });
    svg.appendChild(bar);
    if (flags && flagged[i]) {
      const fy = sy((flagged[i] / (v.length * bw)));
      svg.appendChild(h('svg:rect', { x: x0 + 1, y: fy, width: Math.max(0.5, x1 - x0 - 2), height: Math.max(0, sy(0) - fy), fill: '#ec4647', rx: 2, 'pointer-events': 'none' }));
    }
  });
  curvePts.forEach((c, i) => {
    const d = c.pts.filter((p) => Number.isFinite(p[1])).map((p, j) => `${j ? 'L' : 'M'}${sx(p[0]).toFixed(1)},${sy(Math.min(p[1], yHi)).toFixed(1)}`).join('');
    svg.appendChild(h('svg:path', { d, fill: 'none', stroke: c.color || COLORS[i + 1], 'stroke-width': 2, 'stroke-dasharray': c.dash ? '6 4' : null }));
  });
  const leg = [{ name: flags ? 'All participants' : 'Observed', color: '#9dc8f7' }];
  if (flags) leg.push({ name: 'Flagged', color: '#ec4647' });
  curvePts.forEach((c, i) => leg.push({ name: c.name, color: c.color || COLORS[i + 1] }));
  return wrap(title, svg, legend(leg), tip);
}

/** Q–Q plot with identity reference line through the quartiles. */
export function qqChart(points, { title = '', xLabel = 'Theoretical quantiles', yLabel = 'Observed quantiles' } = {}) {
  const p = points.filter((q) => Number.isFinite(q[0]) && Number.isFinite(q[1]));
  if (p.length < 3) return h('p', { class: 'muted' }, 'Not enough data.');
  const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]);
  const lo = Math.min(...xs, ...ys), hi = Math.max(...xs, ...ys);
  const pad = (hi - lo) * 0.04;
  const xLo = Math.min(...xs) - pad, xHi = Math.max(...xs) + pad, yLo = Math.min(...ys) - pad, yHi = Math.max(...ys) + pad;
  const { svg, sx, sy } = frame({ xLo, xHi, yLo, yHi, xLabel, yLabel, width: 360, height: 300 });
  // reference line through 1st and 3rd quartiles
  const i1 = Math.floor(p.length * 0.25), i3 = Math.floor(p.length * 0.75);
  const slope = (p[i3][1] - p[i1][1]) / (p[i3][0] - p[i1][0] || 1);
  const inter = p[i1][1] - slope * p[i1][0];
  svg.appendChild(h('svg:line', { x1: sx(xLo), y1: sy(inter + slope * xLo), x2: sx(xHi), y2: sy(inter + slope * xHi), stroke: '#8a968f', 'stroke-width': 1.5, 'stroke-dasharray': '5 4', 'clip-path': 'none' }));
  const tip = tooltip();
  const step = Math.max(1, Math.floor(p.length / 600));
  for (let i = 0; i < p.length; i += step) {
    const c = h('svg:circle', { cx: sx(p[i][0]), cy: sy(p[i][1]), r: 3, fill: COLORS[0], 'fill-opacity': 0.7, stroke: '#fff', 'stroke-width': 0.8 });
    c.addEventListener('mousemove', (e) => showTip(tip, svg, e, `theoretical ${tickLabel(p[i][0])}<br>observed ${tickLabel(p[i][1])}`));
    c.addEventListener('mouseleave', () => { tip.hidden = true; });
    svg.appendChild(c);
  }
  svg.setAttribute('class', 'chart qq');
  const fig = wrap(title, svg, null, tip, 'Points close to the dashed line support the distribution.');
  return fig;
}

/** Scatter plot. */
export function scatterChart(points, { title = '', xLabel = '', yLabel = '', note = '' } = {}) {
  const p = points.filter((q) => Number.isFinite(q[0]) && Number.isFinite(q[1]));
  if (p.length < 3) return h('p', { class: 'muted' }, 'Not enough data.');
  const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]);
  const px = (Math.max(...xs) - Math.min(...xs)) * 0.05 || 1, py = (Math.max(...ys) - Math.min(...ys)) * 0.05 || 1;
  const { svg, sx, sy } = frame({ xLo: Math.min(...xs) - px, xHi: Math.max(...xs) + px, yLo: Math.min(0, Math.min(...ys) - py), yHi: Math.max(...ys) + py, xLabel, yLabel, width: 360, height: 300 });
  const tip = tooltip();
  for (const q of p) {
    const c = h('svg:circle', { cx: sx(q[0]), cy: sy(q[1]), r: 3.5, fill: COLORS[0], 'fill-opacity': 0.6, stroke: '#fff', 'stroke-width': 0.8 });
    c.addEventListener('mousemove', (e) => showTip(tip, svg, e, `${xLabel}: ${tickLabel(q[0])}<br>${yLabel}: ${tickLabel(q[1])}`));
    c.addEventListener('mouseleave', () => { tip.hidden = true; });
    svg.appendChild(c);
  }
  return wrap(title, svg, null, tip, note);
}

/** Grouped vertical bars (e.g. observed vs expected counts). */
export function groupedBarChart(categories, series, { title = '', xLabel = '', yLabel = '' } = {}) {
  const yHi = Math.max(1, ...series.flatMap((s) => s.values)) * 1.1;
  const { svg, sy, iw } = frame({ xLo: 0, xHi: 1, yLo: 0, yHi, xLabel, yLabel });
  // remove numeric x ticks (categorical axis)
  svg.querySelectorAll('.axes text.tick').forEach((t) => { if (Number(t.getAttribute('y')) > H - M.b) t.remove(); });
  svg.querySelectorAll('.axes line.axis').forEach((l) => { if (l.getAttribute('x1') === l.getAttribute('x2')) l.remove(); });
  const band = iw / categories.length;
  const bw = Math.min(28, (band * 0.7) / series.length);
  const tip = tooltip();
  categories.forEach((cat, ci) => {
    const x0 = M.l + ci * band + (band - bw * series.length - 2 * (series.length - 1)) / 2;
    series.forEach((s, si) => {
      const v = s.values[ci];
      const y = sy(v);
      const r = h('svg:rect', { x: x0 + si * (bw + 2), y, width: bw, height: Math.max(0, sy(0) - y), fill: s.color || COLORS[si], rx: 3 });
      r.addEventListener('mousemove', (e) => showTip(tip, svg, e, `${cat}<br>${s.name}: ${tickLabel(v)}`));
      r.addEventListener('mouseleave', () => { tip.hidden = true; });
      svg.appendChild(r);
    });
    svg.appendChild(h('svg:text', { x: M.l + ci * band + band / 2, y: H - M.b + 17, 'text-anchor': 'middle', class: 'tick' }, cat));
  });
  return wrap(title, svg, legend(series.map((s, i) => ({ name: s.name, color: s.color || COLORS[i] }))), tip);
}

/** Horizontal bars (single series), sorted as given. */
export function horizontalBarChart(items, { title = '', valueLabel = '', unit = '' } = {}) {
  const rowH = 24;
  const height = M.t + items.length * rowH + 30;
  const width = 620, left = 190;
  const max = Math.max(1e-9, ...items.map((i) => i.value || 0));
  const svg = h('svg:svg', { viewBox: `0 0 ${width} ${height}`, class: 'chart' });
  const tip = tooltip();
  const scale = (v) => ((width - left - 70) * v) / max;
  items.forEach((it, i) => {
    const y = M.t + i * rowH;
    svg.appendChild(h('svg:text', { x: left - 8, y: y + 15, 'text-anchor': 'end', class: 'tick' }, it.label.length > 28 ? `${it.label.slice(0, 27)}…` : it.label));
    const r = h('svg:rect', { x: left, y: y + 3, width: Math.max(1, scale(it.value || 0)), height: rowH - 8, fill: it.color || COLORS[0], rx: 3 });
    r.addEventListener('mousemove', (e) => showTip(tip, svg, e, `${it.label}<br>${valueLabel}: ${tickLabel(it.value || 0)}${unit}`));
    r.addEventListener('mouseleave', () => { tip.hidden = true; });
    svg.appendChild(r);
    svg.appendChild(h('svg:text', { x: left + scale(it.value || 0) + 6, y: y + 15, class: 'tick' }, `${tickLabel(it.value || 0)}${unit}`));
  });
  return wrap(title, svg, null, tip);
}
