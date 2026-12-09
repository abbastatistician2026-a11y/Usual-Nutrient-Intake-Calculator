// Tiny DOM helpers (no framework).

export function h(tag, attrs, ...children) {
  const svg = tag.startsWith('svg:');
  const el = svg ? document.createElementNS('http://www.w3.org/2000/svg', tag.slice(4)) : document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') el.setAttribute('class', v);
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'value' && !svg) el.value = v;
      else if (k === 'checked' && !svg) el.checked = !!v;
      else if (k === 'selected' && !svg) el.selected = !!v;
      else if (k === 'html') el.innerHTML = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else if (c instanceof Node) el.appendChild(c);
    else el.appendChild(document.createTextNode(String(c)));
  }
}

export function clear(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
  return el;
}

export function select(options, value, onChange, attrs = {}) {
  return h('select', { ...attrs, onchange: (e) => onChange(e.target.value) },
    options.map((o) => {
      const [v, label] = Array.isArray(o) ? o : [o, o];
      return h('option', { value: v ?? '', selected: String(v ?? '') === String(value ?? '') }, label);
    }));
}

export function field(label, control, help = null, attrs = {}) {
  return h('label', { class: 'field', ...attrs }, h('span', { class: 'field-label' }, label), control, help ? h('span', { class: 'help' }, help) : null);
}

export function badge(text, kind = '') {
  return h('span', { class: `badge ${kind}` }, text);
}

export function fmtNum(v, d = null) {
  if (v === null || v === undefined || v === '' || (typeof v === 'number' && !Number.isFinite(v))) return '–';
  if (typeof v !== 'number') return String(v);
  if (d !== null) return v.toFixed(d);
  const a = Math.abs(v);
  if (a === 0) return '0';
  if (a >= 1000) return v.toFixed(0);
  if (a >= 100) return v.toFixed(1);
  if (a >= 1) return v.toFixed(2);
  if (a >= 0.001) return v.toPrecision(3);
  return v.toExponential(2);
}

export function table(columns, rows, { maxRows = 500, className = '', onRow = null } = {}) {
  const shown = rows.slice(0, maxRows);
  return h('div', { class: `table-wrap ${className}` },
    h('table', { class: 'data' },
      h('thead', null, h('tr', null, columns.map((c) => h('th', { class: c.num ? 'num' : '', title: c.title || '' }, c.label)))),
      h('tbody', null, shown.map((r) => h('tr', { class: (r._class || '') + (onRow ? ' clickable' : ''), onclick: onRow ? () => onRow(r) : null },
        columns.map((c) => {
          const v = c.get ? c.get(r) : r[c.key];
          return h('td', { class: c.num ? 'num' : '' }, v instanceof Node ? v : c.num ? fmtNum(v, c.d ?? null) : v ?? '');
        }))))),
    rows.length > maxRows ? h('p', { class: 'muted small' }, `Showing ${maxRows} of ${rows.length} rows. All rows are included in the downloads.`) : null);
}

export function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1000);
}

export function toast(msg, kind = 'info', ms = 4000) {
  let host = document.getElementById('toasts');
  if (!host) { host = h('div', { id: 'toasts' }); document.body.appendChild(host); }
  const t = h('div', { class: `toast ${kind}`, role: 'status' }, msg);
  host.appendChild(t);
  setTimeout(() => t.remove(), ms);
}

export function details(summary, content, open = false) {
  return h('details', { open }, h('summary', null, summary), h('div', { class: 'details-body' }, content));
}
