// Step 2 — what was read: counts, design checks, nutrient selection, data issues and previews.
import { h, table, download, fmtNum, badge } from '../dom.js';
import { state, render, go, nutrientInfo, settingsChanged } from '../state.js';
import { toCsv } from '../../io/table.js';
import { mean, summary } from '../../stats/describe.js';
import { page, card, callout, stat, empty } from '../layout.js';
import { missingCard } from '../missing.js';

export function designMessages() {
  const ing = state.ingest;
  if (!ing) return [];
  const c = ing.counts;
  const out = [];
  if (state.settings.design === 'dr_ffq') {
    if (c.both === 0) out.push(['error', 'The study design is "one 24-h recall + FFQ" but no participant has both a recall and an FFQ value. Check the FFQ file or the recall column, or choose "Repeated 24-h recalls" in step 1.']);
    else if (c.both < 50) out.push(['warn', `Only ${c.both} participants have both a recall and an FFQ; at least 50 are recommended for a stable within-person variance.`]);
  } else {
    if (c.repeat === 0) out.push(['error', 'The study design is "repeated 24-h recalls" but no participant has more than one recall day. Check the recall (day) column, or choose "One 24-h recall + FFQ" in step 1.']);
    else if (c.repeat < 50) out.push(['warn', `Only ${c.repeat} participants have 2 or more recalls; at least 50 are recommended.`]);
  }
  return out;
}

/** Share of zero values on 24-h recall days (the rule for zeros is applied to recall days only). */
/**
 * Per nutrient: each participant's total intake per day (all foods of a recall day added up; with
 * several recalls, the average of the person's daily totals; the FFQ total per day), then the mean,
 * SD and median over participants. Zero % stays per recall day (it decides the model).
 */
export function nutrientOverview() {
  const ing = state.ingest;
  const dr = ing.observations.filter((o) => o.instrument === 'DR');
  const ffq = ing.observations.filter((o) => o.instrument === 'FFQ');
  const perPerson = (obs, k) => {
    const m = new Map();
    for (const o of obs) {
      const v = o.values[k];
      if (!Number.isFinite(v)) continue;
      const e = m.get(o.pid) || { s: 0, n: 0 };
      e.s += v; e.n++;
      m.set(o.pid, e);
    }
    return [...m.values()].map((e) => e.s / e.n);
  };
  return ing.nutrientsPresent.map((k) => {
    const dayVals = dr.map((o) => o.values[k]).filter(Number.isFinite);
    const d = perPerson(dr, k), f = perPerson(ffq, k);
    const sd = d.length ? summary(d) : null, sf = f.length ? summary(f) : null;
    return {
      k, info: nutrientInfo(k),
      nDr: d.length, dr: sd ? sd.mean : null, drSd: sd ? sd.sd : null, drMedian: sd ? sd.median : null, drP25: sd ? sd.p25 : null, drP75: sd ? sd.p75 : null,
      nFfq: f.length, ffq: sf ? sf.mean : null, ffqMedian: sf ? sf.median : null,
      zero: dayVals.length ? (100 * dayVals.filter((v) => v === 0).length) / dayVals.length : null,
      ffqZero: f.length ? (100 * f.filter((v) => v === 0).length) / f.length : null,
    };
  });
}

export function modelBadge(zero) {
  const thr = state.settings.zeroThresholdPct;
  if (zero === null) return badge('no recall data', 'bad');
  if (zero === 0) return badge('one-part', 'ok');
  if (zero <= thr) return badge('one-part · zeros imputed', 'info');
  return state.settings.twoPart ? badge('two-part (beta-binomial × amount)', 'warn') : badge('zeros imputed (two-part off)', 'bad');
}

export function viewCheck() {
  const ing = state.ingest;
  if (!ing) return page({ eyebrow: 'Step 2', title: 'Data check' }, empty('▦', 'Load and process your data first.', h('button', { class: 'btn primary', onclick: () => go('data') }, '← Load data')));
  const c = ing.counts;
  const msgs = designMessages();
  const keys = ing.nutrientsPresent;
  const rows = nutrientOverview();
  const thr = state.settings.zeroThresholdPct;
  const sel = state.selectedNutrients;
  const issueGroups = new Map();
  for (const is of ing.issues) {
    const k = `${is.severity}|${is.issue}`;
    if (!issueGroups.has(k)) issueGroups.set(k, []);
    issueGroups.get(k).push(is);
  }
  const toggle = (k, on) => { if (on) sel.add(k); else sel.delete(k); settingsChanged(); render(); };
  const blocked = msgs.some((m) => m[0] === 'error') || !sel.size;
  return page({
    eyebrow: 'Step 2', title: 'Check what was read',
    sub: 'Counts, design checks and the nutrients that will be analysed. Nothing is dropped silently: every problem found while reading is listed below.',
    back: { label: 'Load data', go: 'data' },
    next: { label: 'Assumptions & models', go: 'model', disabled: blocked },
    hint: !sel.size ? 'Select at least one nutrient.' : `${sel.size} nutrient(s) selected`,
  },
  h('div', { class: 'stats' },
    stat(fmtNum(c.participants, 0), 'participants with a 24-h recall'), stat(fmtNum(c.drDays, 0), '24-h recall days'),
    stat(fmtNum(c.ffq, 0), 'with an FFQ'), stat(fmtNum(c.both, 0), 'with recall + FFQ'), stat(fmtNum(c.repeat, 0), 'with 2+ recalls'), stat(fmtNum(c.anthro, 0), 'with weight')),
  missingCard(),
  msgs.map(([k, m]) => callout(k, m)),
  card({
    title: 'Nutrients to analyse',
    lead: `Intakes are each participant's total per day (all foods of the day added up; with several recalls, the average of the person's daily totals); mean, SD and median are over participants. Zero % is the share of 24-h recall days with no intake. Up to ${thr}%: zeros are replaced by a small value. Above ${thr}%: the two-part model (probability of consumption × amount) is used.`,
    actions: [
      h('button', { class: 'btn small ghost', onclick: () => { state.selectedNutrients = new Set(keys); settingsChanged(); render(); } }, 'Select all'),
      h('button', { class: 'btn small ghost', onclick: () => { state.selectedNutrients = new Set(); settingsChanged(); render(); } }, 'Select none')],
  },
  table([
    { label: '', get: (r) => h('input', { type: 'checkbox', 'aria-label': `Analyse ${r.info.label}`, checked: sel.has(r.k), onchange: (e) => toggle(r.k, e.target.checked) }) },
    { label: 'Nutrient', get: (r) => h('b', null, r.info.label) },
    { label: 'Participants', num: true, get: (r) => r.nDr, d: 0, title: 'Participants with a 24-h recall value for this nutrient' },
    { label: '24-h recall: mean', num: true, get: (r) => r.dr, title: 'Mean over participants of the total intake per day' },
    { label: 'SD', num: true, get: (r) => r.drSd },
    { label: 'Median', num: true, get: (r) => r.drMedian },
    { label: 'P25 – P75', get: (r) => (Number.isFinite(r.drP25) ? `${fmtNum(r.drP25)} – ${fmtNum(r.drP75)}` : '–') },
    { label: 'FFQ: mean', num: true, get: (r) => r.ffq, title: 'Mean over participants of the FFQ total per day' },
    { label: 'FFQ: median', num: true, get: (r) => r.ffqMedian },
    { label: 'Zero % (recall days)', num: true, get: (r) => r.zero, d: 1 },
    { label: 'Model that will be used', get: (r) => modelBadge(r.zero) },
  ], rows.map((r) => ({ ...r, _class: sel.has(r.k) ? '' : 'muted' })), { maxRows: 200 })),
  card({ title: 'Notes from reading the data', actions: [ing.issues.length ? badge(String(ing.issues.length), ing.issues.some((i) => i.severity !== 'Info') ? 'warn' : 'info') : badge('none', 'ok')] },
    ing.issues.length ? [...issueGroups.entries()].map(([k, arr]) => {
      const [sev, issue] = k.split('|');
      return h('details', null, h('summary', null, badge(sev, sev === 'Error' ? 'bad' : sev === 'Warning' ? 'warn' : 'info'), ` ${issue} `, h('span', { class: 'muted' }, `(${arr.length})`)),
        table([{ label: 'File', key: 'file' }, { label: 'Row', key: 'row' }, { label: 'Participant', key: 'pid' }, { label: 'Detail', key: 'detail' }], arr, { maxRows: 200 }));
    }) : h('p', { class: 'muted' }, 'No problems found.'),
    ing.issues.length ? h('button', { class: 'btn small', onclick: () => download(new Blob([toCsv(['severity', 'issue', 'file', 'row', 'pid', 'detail'], ing.issues)], { type: 'text/csv' }), 'data_issues.csv') }, 'Download notes (CSV)') : null),
  ing.items.length ? card({
    title: 'Nutrients calculated for each food item',
    lead: 'Each item was matched to the database by code (else by name or alias) and converted to grams; nutrients = value per 100 g × grams ÷ 100. FFQ items: grams per day × value per 1 g of the FFQ category.',
  },
  table([
    { label: 'Participant', key: 'pid' }, { label: 'Instrument', key: 'instrument' }, { label: 'Day', key: 'dayKey' }, { label: 'Item', get: (r) => r.name },
    { label: 'Food group', get: (r) => r.group || r.ffqGroup }, { label: 'Grams', num: true, key: 'grams' }, { label: 'How grams were found', key: 'gramsHow' },
    ...keys.slice(0, 3).map((k) => ({ label: nutrientInfo(k).label, num: true, get: (r) => (r.nutrients || {})[k] })),
  ], ing.items, { maxRows: 100 })) : null,
  card({ title: 'Daily totals per participant', lead: 'These person-day totals are what the models use.' },
    table([{ label: 'Participant', key: 'pid' }, { label: 'Instrument', key: 'instrument' }, { label: 'Day', key: 'dayKey' },
      ...keys.slice(0, 6).map((k) => ({ label: nutrientInfo(k).label, num: true, get: (r) => r.values[k] }))], ing.observations, { maxRows: 60 }),
    h('button', { class: 'btn small', onclick: () => download(new Blob([toCsv(['pid', 'instrument', 'dayKey', 'day', ...keys], ing.observations.map((o) => ({ ...o, ...o.values })))], { type: 'text/csv' }), 'daily_totals.csv') }, 'Download daily totals (CSV)')));
}
