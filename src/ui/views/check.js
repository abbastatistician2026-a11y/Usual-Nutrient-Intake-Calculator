// Step 3 — what was read: counts, calculated nutrients, data issues, nutrient selection.
import { h, table, download, fmtNum, badge } from '../dom.js';
import { state, render, go, nutrientInfo } from '../state.js';
import { toCsv } from '../../io/table.js';
import { mean } from '../../stats/describe.js';

export function viewCheck() {
  const ing = state.ingest;
  if (!ing) return h('div', { class: 'view' }, h('h1', null, 'Step 3 · Data check'), h('p', null, 'Process the data in step 2 first.'), h('button', { class: 'btn', onclick: () => go('columns') }, '← Columns'));
  const c = ing.counts;
  const design = state.settings.design;
  const designMsgs = [];
  if (design === 'dr_ffq' && c.both === 0) designMsgs.push(['error', 'The study design is "one 24-h recall + FFQ" but no participant has both a recall and an FFQ value. Check the FFQ file or the recall column, or choose "Repeated 24-h recalls" in step 1.']);
  else if (design === 'dr_ffq' && c.both < 50) designMsgs.push(['warn', `Only ${c.both} participants have both a recall and an FFQ; at least 50 are recommended for stable variance estimates.`]);
  if (design === 'multi_dr' && c.repeat === 0) designMsgs.push(['error', 'The study design is "repeated 24-h recalls" but no participant has more than one recall day. Check the recall (day) column, or choose "One 24-h recall + FFQ" in step 1.']);
  else if (design === 'multi_dr' && c.repeat < 50) designMsgs.push(['warn', `Only ${c.repeat} participants have 2 or more recalls; at least 50 are recommended.`]);

  const issueGroups = new Map();
  for (const is of ing.issues) {
    const k = `${is.severity}|${is.issue}`;
    if (!issueGroups.has(k)) issueGroups.set(k, []);
    issueGroups.get(k).push(is);
  }
  const keys = ing.nutrientsPresent;
  const nutRows = keys.map((k) => {
    const dr = ing.observations.filter((o) => o.instrument === 'DR').map((o) => o.values[k]).filter(Number.isFinite);
    const ff = ing.observations.filter((o) => o.instrument === 'FFQ').map((o) => o.values[k]).filter(Number.isFinite);
    const all = [...dr, ...ff];
    return { k, info: nutrientInfo(k), dr: mean(dr), ffq: ff.length ? mean(ff) : null, zero: all.length ? (100 * all.filter((v) => v === 0).length) / all.length : null, n: all.length };
  });
  const thr = state.settings.zeroThresholdPct;
  const obsCols = ['pid', 'instrument', 'dayKey', 'day', ...keys];
  return h('div', { class: 'view' },
    h('h1', null, 'Step 3 · Data check'),
    h('div', { class: 'stats-row' },
      stat(c.participants, 'participants with a 24-h recall'), stat(c.drDays, '24-h recall days'),
      stat(c.ffq, 'participants with an FFQ'), stat(c.both, 'with recall + FFQ'), stat(c.repeat, 'with 2+ recalls'), stat(c.anthro, 'with anthropometry')),
    designMsgs.map(([k, m]) => h('div', { class: `callout ${k}` }, m)),
    h('section', { class: 'card' },
      h('h2', null, 'Nutrients to analyse'),
      h('p', { class: 'muted' }, `Tick the nutrients to estimate. The zero column shows the share of zero values across all observations; above ${thr}% the two-part (beta-binomial × amount) model is used, between 0 and ${thr}% zeros are imputed with a small value.`),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn small ghost', onclick: () => { state.selectedNutrients = new Set(keys); render(); } }, 'Select all'),
        h('button', { class: 'btn small ghost', onclick: () => { state.selectedNutrients = new Set(); render(); } }, 'Select none')),
      table([
        { label: 'Use', get: (r) => h('input', { type: 'checkbox', 'aria-label': `Analyse ${r.info.label}`, checked: state.selectedNutrients.has(r.k), onchange: (e) => { if (e.target.checked) state.selectedNutrients.add(r.k); else state.selectedNutrients.delete(r.k); } }) },
        { label: 'Nutrient', get: (r) => r.info.label },
        { label: 'Mean, 24-h recall', num: true, get: (r) => r.dr },
        { label: 'Mean, FFQ', num: true, get: (r) => r.ffq },
        { label: 'Zero values (%)', num: true, get: (r) => r.zero, d: 1 },
        { label: 'Model that will be used', get: (r) => (r.zero === 0 ? badge('one-part', 'ok') : r.zero <= thr ? badge('one-part, zeros imputed', 'info') : state.settings.twoPart ? badge('two-part (beta-binomial)', 'warn') : badge('zeros imputed (two-part off)', 'error')) },
      ], nutRows)),
    h('section', { class: 'card' },
      h('h2', null, 'Data issues ', ing.issues.length ? badge(String(ing.issues.length), ing.issues.some((i) => i.severity !== 'Info') ? 'warn' : 'info') : badge('none', 'ok')),
      ing.issues.length ? [...issueGroups.entries()].map(([k, arr]) => {
        const [sev, issue] = k.split('|');
        return h('details', null, h('summary', null, badge(sev, sev === 'Error' ? 'error' : sev === 'Warning' ? 'warn' : 'info'), ` ${issue} — ${arr.length}`),
          table([{ label: 'File', key: 'file' }, { label: 'Row', key: 'row' }, { label: 'Participant', key: 'pid' }, { label: 'Detail', key: 'detail' }], arr, { maxRows: 200 }));
      }) : h('p', { class: 'muted' }, 'No problems found.'),
      ing.issues.length ? h('button', { class: 'btn small', onclick: () => download(new Blob([toCsv(['severity', 'issue', 'file', 'row', 'pid', 'detail'], ing.issues)], { type: 'text/csv' }), 'data_issues.csv') }, 'Download issues (CSV)') : null),
    ing.items.length ? h('section', { class: 'card' },
      h('h2', null, 'Calculated nutrients per food item'),
      h('p', { class: 'muted' }, 'For item-level files, each food or recipe was matched to the database and converted to grams; nutrients = value per 100 g × grams / 100 (FFQ: value per 1 g × grams per day).'),
      table([
        { label: 'Participant', key: 'pid' }, { label: 'Day', key: 'dayKey' }, { label: 'Item', get: (r) => r.name }, { label: 'Code', key: 'code' },
        { label: 'Food group', key: 'group' }, { label: 'Grams', num: true, key: 'grams' }, { label: 'How grams were found', key: 'gramsHow' },
        { label: nutrientInfo(keys[0] || '').label, num: true, get: (r) => (r.nutrients || {})[keys[0]] },
      ], ing.items, { maxRows: 150 }),
      h('button', { class: 'btn small', onclick: () => download(new Blob([toCsv(['file', 'row', 'pid', 'instrument', 'dayKey', 'code', 'name', 'recordedName', 'itemType', 'source', 'group', 'meal', 'qty', 'unit', 'grams', 'gramsHow', 'match', ...keys], ing.items.map((r) => ({ ...r, ...r.nutrients }))) ], { type: 'text/csv' }), 'item_level_nutrients.csv') }, 'Download all items (CSV)')) : null,
    h('section', { class: 'card' },
      h('h2', null, 'Daily totals per participant'),
      table([{ label: 'Participant', key: 'pid' }, { label: 'Instrument', key: 'instrument' }, { label: 'Day', key: 'dayKey' },
        ...keys.slice(0, 6).map((k) => ({ label: nutrientInfo(k).label, num: true, get: (r) => r.values[k] }))], ing.observations, { maxRows: 100 }),
      h('button', { class: 'btn small', onclick: () => download(new Blob([toCsv(obsCols, ing.observations.map((o) => ({ ...o, ...o.values })))], { type: 'text/csv' }), 'daily_totals.csv') }, 'Download daily totals (CSV)')),
    h('div', { class: 'btn-row end' },
      h('button', { class: 'btn', onclick: () => go('columns') }, '← Columns'),
      h('button', { class: 'btn primary', disabled: designMsgs.some((m) => m[0] === 'error'), onclick: () => go('settings') }, 'Next: model settings →')));
}

function stat(v, label) {
  return h('div', { class: 'stat' }, h('b', null, fmtNum(v, 0)), h('span', null, label));
}
