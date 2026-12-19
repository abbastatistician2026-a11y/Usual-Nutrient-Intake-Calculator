// Step 6 — food-group usual intake. 24-h recall items are grouped by IFCT food group (other
// foods = "Purchased foods", recipes = "Recipes" or split into ingredients); FFQ food groups are
// mapped to the same groups. The major source groups are pre-selected; the user can change the
// selection, and usual intake is estimated per group with the same model as total intake.
import { h, select, table, fmtNum, badge, toast, download } from '../dom.js';
import { state, render, go, nutrientInfo, saveLocal, analysedNutrients } from '../state.js';
import { ffqGroupsOf, targetGroupsOf, suggestFfqMatches, groupObservations, contributions, majorGroups, runFoodGroups, NOT_MAPPED, drPartsOf } from '../../core/foodgroups.js';
import { defaultScheme, migrateScheme, schemeGroups, makeHarmoniser, ffqTextTable, drGroupTable, discrepancies, ffqTextColumn, drGroupColumn, GRAMS_KEY, H_UNMATCHED } from '../../core/harmonise.js';
import { qnorm } from '../../stats/special.js';
import { GROUP_RECIPE, GROUP_PURCHASED } from '../../core/recipedb.js';
import { horizontalBarChart, divergingBarChart, svgToPng, COLORS } from '../charts.js';
import { famName } from '../../core/usual.js';
import { mean } from '../../stats/describe.js';
import { page, card, callout, empty, seg, modal } from '../layout.js';
import { matchKey } from '../../io/table.js';

let cache = { key: null, value: null };

function fgKeys() {
  const db = state.dbIndex ? state.dbIndex.keys : [];
  const analysed = analysedNutrients().map((n) => n.key).filter((k) => db.includes(k));
  return analysed.length ? analysed : db.filter((k) => state.ingest.nutrientsPresent.includes(k));
}

/** Everything derived from the items, mapping and recipe mode (cached). */
export function fgData() {
  const ing = state.ingest;
  if (!ing || !state.dbIndex || !ing.items.some((i) => i.instrument === 'DR')) return null;
  const keys = fgKeys();
  const fg = state.fg;
  const hasFfqItems = ing.items.some((i) => i.instrument === 'FFQ');
  if (!fg.grouping) fg.grouping = hasFfqItems ? 'harmonised' : 'ifct';
  if (!fg.scheme) fg.scheme = defaultScheme();
  migrateScheme(fg.scheme);
  if (!fg.disc) fg.disc = { key: GRAMS_KEY, groups: null, ci: true };
  const harm = fg.grouping === 'harmonised';
  const H = harm ? makeHarmoniser(fg.scheme, state.files) : null;
  const targets = harm ? schemeGroups(fg.scheme) : targetGroupsOf(ing.items, keys, fg.recipeMode, state.dbIndex);
  const ffqGroups = harm ? [] : ffqGroupsOf(ing.items);
  if (!harm && (!fg.ffqMap || ffqGroups.some((g) => !(g in fg.ffqMap)) || !fg.ffqAuto)) {
    const sug = suggestFfqMatches(ffqGroups, targets, state.dbIndex, fg.recipeMode);
    fg.ffqAuto = sug.map;
    fg.ffqHow = sug.how;
    fg.ffqMap = { ...sug.map, ...(fg.ffqMap || {}) };
  }
  if (harm) { fg.ffqMap = fg.ffqMap || {}; fg.ffqAuto = fg.ffqAuto || {}; }
  const key = JSON.stringify([fg.grouping, harm ? fg.scheme : fg.ffqMap, fg.recipeMode, keys, ing.observations.length, ing.items.length]);
  if (cache.key !== key || cache.ing !== ing) {
    const groupObs = groupObservations(ing.observations, ing.items, keys, { recipeMode: fg.recipeMode, ffqMap: fg.ffqMap, groups: targets, harmonise: H });
    const contrib = contributions(groupObs, keys).filter((c) => c.meanShare > 0 || (c.ffq && Object.values(c.ffq).some((v) => v > 0)));
    cache = { key, ing, value: { keys, targets, ffqGroups, groupObs, contrib, H, harm, hasFfqItems } };
  }
  const v = cache.value;
  v.H = H; // the scheme object may have been edited in place
  if (!fg.selected) fg.selected = majorGroups(v.contrib, fg.target);
  if (!fg.nutrients) fg.nutrients = [...keys];
  return v;
}

function invalidate() { state.fg.results = null; state.fg.stale = false; saveLocal(); render(); }

async function calculate(d) {
  const fg = state.fg;
  const nutrients = fg.nutrients.filter((k) => d.keys.includes(k) || k === GRAMS_KEY).map((k) => nutrientInfo(k));
  if (!fg.selected.length || !nutrients.length) { toast('Choose at least one food group and one nutrient.', 'warn'); return; }
  state.busy = 'Estimating food-group usual intake…';
  render();
  try {
    fg.results = await runFoodGroups({
      groupObs: d.groupObs, groups: fg.selected, nutrients, people: state.ingest.people, settings: state.settings,
      onProgress: (i, n, label) => {
        const el = document.getElementById('busy-msg');
        if (el) el.textContent = i < n ? `Fitting ${label} (${i + 1} of ${n})` : 'Finishing…';
        const bar = document.getElementById('busy-bar');
        if (bar) bar.style.width = `${(100 * i) / n}%`;
      },
    });
    fg.stale = false;
    const failed = fg.results.filter((r) => r.error).length;
    toast(`Food-group usual intake calculated for ${fg.selected.length} group(s) × ${nutrients.length} nutrient(s).${failed ? ` ${failed} could not be estimated.` : ''}`, failed ? 'warn' : 'ok', 6000);
  } catch (e) { toast(e.message, 'error', 8000); }
  state.busy = null;
  render();
}

export function viewFoodGroups() {
  const d = fgData();
  if (!d) {
    return page({ eyebrow: 'Step 6', title: 'Food groups', back: { label: 'Adjustments & outliers', go: 'adjust' }, next: { label: 'Export', go: 'export' } },
      empty('◕', 'Food-group intake needs item-level 24-h recall data (food codes and amounts) and the recipe & nutrient database.'));
  }
  const fg = state.fg;
  const hasFfq = d.ffqGroups.length > 0;
  const hasFfqObs = state.ingest.observations.some((o) => o.instrument === 'FFQ');
  const view = d.keys.includes(fg.view) ? fg.view : d.keys[0];
  const sel = new Set(fg.selected);
  const cum = d.contrib.filter((c) => sel.has(c.group)).reduce((a, c) => a + (c.meanShare || 0), 0);
  return page({
    eyebrow: 'Step 6', title: 'Food-group usual intake',
    sub: 'The groups that provide most of the nutrients are pre-selected. Change the selection, check how FFQ groups are matched, then calculate usual intake from each group with the same model as for total intake.',
    back: { label: 'Adjustments & outliers', go: 'adjust' },
    next: { label: 'Export', go: 'export' },
    hint: fg.results ? (fg.stale ? 'Settings changed — recalculate' : `${fg.results.length} group × nutrient estimates`) : 'Optional step',
  },
  card({ title: 'How food groups are formed', num: 1 },
    seg([['harmonised', 'Harmonised groups (FFQ ↔ 24-h recall scheme)'], ['ifct', 'IFCT groups from the database']], fg.grouping, (v) => { fg.grouping = v; fg.selected = null; fg.disc.groups = null; invalidate(); }),
    d.harm ? harmonisedSummary(d) : null,
    !d.harm || !anyDrGroupColumn() ? h('div', { class: 'mt' }, h('p', { class: 'small muted' }, d.harm ? 'Your 24-h recall has no food-group column, so recall foods take their group from the database; recipes:' : 'Recipes:'),
      seg([['keep', 'Keep recipes as "Recipes"'], ['disaggregate', 'Split recipes into ingredient food groups']], fg.recipeMode, (v) => { fg.recipeMode = v; fg.ffqMap = null; fg.ffqAuto = null; fg.selected = null; invalidate(); })) : null,
    !d.harm && fg.recipeMode === 'keep' && hasFfq ? callout('warn', 'With recipes kept whole, the 24-h recall puts a dish such as dal in "Recipes" while the FFQ may put it in "Grain legumes". Because the FFQ is used for the within-person variance of each group, the two instruments should classify foods the same way. ', h('b', null, 'Splitting recipes into ingredient groups is recommended'), ' when FFQ groups are food groups.') : null,
    (!d.harm || !anyDrGroupColumn()) && fg.recipeMode === 'disaggregate' ? h('p', { class: 'small muted' }, 'Each recipe\'s nutrients are divided among its ingredients using the recipe composition in the database (IFCT foods → their IFCT group; other foods → Purchased foods).') : null),
  card({
    title: 'Source food groups', num: 2,
    lead: `Share of total intake on 24-h recall days, averaged over the selected nutrients. Pre-selected: the fewest groups giving at least ${fg.target}% (each ≥ 5%).`,
    actions: [
      h('button', { class: 'btn small', onclick: () => { fg.selected = majorGroups(d.contrib, fg.target); invalidate(); } }, 'Major sources'),
      h('button', { class: 'btn small ghost', onclick: () => { fg.selected = d.contrib.map((c) => c.group); invalidate(); } }, 'All'),
      h('button', { class: 'btn small ghost', onclick: () => { fg.selected = []; invalidate(); } }, 'None')],
  },
  h('div', { class: 'grid-2' },
    h('div', null,
      table([
        { label: '', get: (c) => h('button', { class: 'linklike small', title: `Calculate usual intake for ${c.group} only`, onclick: () => { fg.selected = [c.group]; invalidate(); } }, 'only') },
        { label: '', get: (c) => h('input', { type: 'checkbox', 'aria-label': `Calculate ${c.group}`, checked: sel.has(c.group), onchange: (e) => { fg.selected = e.target.checked ? [...fg.selected, c.group] : fg.selected.filter((g) => g !== c.group); invalidate(); } }) },
        { label: 'Food group', get: (c) => h('span', null, h('span', { class: 'swatch', style: { background: colorOf(c.group) } }), c.group,
          hasFfq && state.settings.design === 'dr_ffq' && !Object.values(fg.ffqMap).includes(c.group) ? h('span', { title: 'No FFQ group is matched to this group, so it has no second measurement and its within-person variance cannot be estimated.' }, ' ', badge('no FFQ group', 'warn')) : null) },
        { label: 'Mean share %', num: true, get: (c) => c.meanShare, d: 1 },
        { label: `${nutrientInfo(view).label} %`, num: true, get: (c) => c.dr[view], d: 1 },
        hasFfq ? { label: 'FFQ share %', num: true, get: (c) => c.ffq[view], d: 1, title: `Share of ${nutrientInfo(view).label} in the FFQ` } : null,
        { label: 'Consumers %', num: true, get: (c) => c.consumersPct, d: 0, title: 'Share of recall days with any intake from the group' },
      ].filter(Boolean), d.contrib.map((c) => ({ ...c, _class: sel.has(c.group) ? 'selected' : '' }))),
      h('p', { class: 'small' }, h('b', null, `${fg.selected.length} group(s) selected`), ` — together ${fmtNum(cum, 1)}% of intake on average.`)),
    h('div', null,
      h('div', { class: 'row-inline' }, h('span', { class: 'muted' }, 'Chart nutrient: '), select(d.keys.map((k) => [k, nutrientInfo(k).label]), view, (v) => { fg.view = v; render(); })),
      horizontalBarChart(d.contrib.filter((c) => (c.dr[view] || 0) > 0).sort((a, b) => b.dr[view] - a.dr[view]).slice(0, 15).map((c) => ({ label: c.group, value: c.dr[view] || 0, color: sel.has(c.group) ? colorOf(c.group) : '#cbd5e1' })),
        { title: `Share of ${nutrientInfo(view).label} by food group (24-h recall)`, valueLabel: 'Share', unit: '%', note: 'Grey bars are groups that are not selected.' })))),
  hasFfqObs ? discrepancyCard(d) : null,
  hasFfq ? card({ title: 'Match FFQ food groups', num: 3,
    lead: 'Each FFQ food group is matched to a 24-h recall food group. Names with the same letters match automatically (spaces, underscores, symbols and capital letters are ignored); others are suggested from similar words.',
    actions: [h('button', { class: 'btn small primary', onclick: () => { fg.mapOpen = true; render(); } }, 'Review / edit matching')] },
  (() => {
    const unm = d.ffqGroups.filter((g) => (fg.ffqMap[g] || NOT_MAPPED) === NOT_MAPPED);
    const mine = d.ffqGroups.filter((g) => fg.ffqMap[g] !== fg.ffqAuto[g]);
    return h('p', null, h('b', null, `${d.ffqGroups.length - unm.length} of ${d.ffqGroups.length}`), ' FFQ groups matched',
      mine.length ? ` (${mine.length} changed by you)` : '', '. ',
      unm.length ? h('span', null, badge(`${unm.length} not used`, 'warn'), ' ', h('span', { class: 'small muted' }, unm.join(', '))) : badge('all matched', 'ok'));
  })()) : null,
  hasFfq && (fg.mapOpen || !fg.mapReviewed) ? ffqMapWindow(d) : null,
  d.harm && (fg.hOpen || (!fg.hReviewed && d.hasFfqItems)) ? harmoniseWindow(d) : null,
  card({ title: 'Nutrients', num: hasFfq ? 4 : 3, lead: '"Food amount (g)" gives the usual amount eaten from each group (grams of food per day).', actions: [h('button', { class: 'btn primary', disabled: !fg.selected.length, onclick: () => calculate(d) }, fg.results ? '↻ Recalculate' : 'Calculate food-group usual intake')] },
    h('div', { class: 'chips' }, [GRAMS_KEY, ...d.keys].map((k) => h('label', { class: `chip ${fg.nutrients.includes(k) ? 'on' : ''}` },
      h('input', { type: 'checkbox', checked: fg.nutrients.includes(k), onchange: (e) => { fg.nutrients = e.target.checked ? [...fg.nutrients, k] : fg.nutrients.filter((x) => x !== k); invalidate(); } }), nutrientInfo(k).label))),
    h('p', { class: 'small muted' }, `${fg.selected.length} group(s) × ${fg.nutrients.length} nutrient(s) = ${fg.selected.length * fg.nutrients.length} models. Zeros are frequent for single food groups, so most use the two-part model.`)),
  fg.stale ? callout('warn', 'The model settings changed after these food-group results were calculated. Recalculate to update them.') : null,
  fg.results ? resultsCard() : null);
}

function colorOf(g) {
  if (g === GROUP_RECIPE) return COLORS[1];
  if (g === GROUP_PURCHASED) return COLORS[2];
  return COLORS[0];
}

function resultsCard() {
  const res = state.fg.results;
  const totals = new Map((state.results || []).filter((r) => !r.error).map((r) => [r.nutrient, mean([...r.results.values()].map((x) => x.usual))]));
  const failed = res.filter((r) => r.error);
  const failedGroups = [...new Set(failed.map((r) => r.group))];
  return card({ title: 'Food-group usual intake', lead: 'Mean usual intake per day from each group. "Share of total" compares it with the mean usual intake from all foods (before additions); shares need not add up to 100% because each group is modelled separately.' },
    table([
      { label: 'Food group', key: 'group' },
      { label: 'Nutrient', get: (r) => nutrientInfo(r.nutrient).label },
      { label: 'Model', get: (r) => (r.error ? badge('not estimated', 'bad') : r.allZero ? badge('no intake', '') : badge(`${r.modelType} · ${famName(r.family)}`, r.modelType === 'two-part' ? 'warn' : 'brand')) },
      { label: 'Zero % (recall days)', num: true, get: (r) => r.zeroPct, d: 1 },
      { label: 'Mean usual intake', num: true, get: (r) => (r.results ? mean([...r.results.values()].map((x) => x.usual)) : null) },
      { label: 'Share of total %', num: true, get: (r) => { const t = totals.get(r.nutrient); return r.results && t ? (100 * mean([...r.results.values()].map((x) => x.usual))) / t : null; }, d: 1 },
      { label: 'Notes', get: (r) => (r.error ? h('span', { class: 'err small' }, r.error) : (r.warnings || []).length ? h('span', { class: 'small muted', title: r.warnings.join('\n') }, `${r.warnings.length} note(s)`) : '') },
    ], res, { maxRows: 400 }),
    failed.length ? callout('warn', `${failed.length} estimate(s) could not be made (${failedGroups.join(', ')}). The within-person variance of a group needs participants with positive intake from it on two occasions — ${state.settings.design === 'dr_ffq' ? 'the 24-h recall and the FFQ. Match an FFQ group to it in step 3, or leave the group out.' : 'two recall days.'}`) : null);
}

// ---------- FFQ food group ↔ 24-h recall food group matching window ----------
function ffqMapWindow(d) {
  const fg = state.fg;
  const close = () => { fg.mapOpen = false; fg.mapReviewed = true; render(); };
  const items = state.ingest.items.filter((i) => i.instrument === 'FFQ');
  const nItems = (g) => items.filter((i) => matchKey(i.ffqGroup || '') === matchKey(g)).length;
  const howBadge = (g) => {
    const v = fg.ffqMap[g] || NOT_MAPPED;
    if (v !== fg.ffqAuto[g]) return badge('chosen by you', 'info');
    if (v === NOT_MAPPED) return badge('no match found', 'bad');
    const how = fg.ffqHow[g] || '';
    return badge(how, how.startsWith('same letters') ? 'ok' : 'warn');
  };
  const set = (g, v) => { fg.ffqMap = { ...fg.ffqMap, [g]: v }; invalidate(); };
  const changed = d.ffqGroups.some((g) => fg.ffqMap[g] !== fg.ffqAuto[g]);
  return modal({
    title: 'Match FFQ food groups to 24-h recall food groups', wide: true, onClose: close,
    sub: 'Only the letters of the names are compared: spaces, gaps, underscores, symbols and upper/lower case are ignored. Check each match and change it with its drop-down; choose "(not used)" to leave an FFQ group out.',
    footer: [
      changed ? h('button', { class: 'btn ghost', onclick: () => { fg.ffqMap = { ...fg.ffqAuto }; invalidate(); } }, 'Reset to automatic matches') : null,
      h('button', { class: 'btn primary', onclick: close }, 'Done'),
    ],
  },
  h('div', { class: 'table-wrap' }, h('table', { class: 'data' },
    h('thead', null, h('tr', null, h('th', null, 'FFQ food group'), h('th', { class: 'num' }, 'FFQ items'), h('th', null, 'Counts as (24-h recall food group)'), h('th', null, 'How matched'))),
    h('tbody', null, d.ffqGroups.map((g) => h('tr', null,
      h('td', null, h('b', null, g)),
      h('td', { class: 'num' }, String(nItems(g))),
      h('td', null, select([[NOT_MAPPED, NOT_MAPPED], ...d.targets.map((t) => [t, t])], fg.ffqMap[g] || NOT_MAPPED, (v) => set(g, v), { class: (fg.ffqMap[g] || NOT_MAPPED) === NOT_MAPPED ? 'missing' : '', 'aria-label': `Target group for ${g}` })),
      h('td', null, howBadge(g))))))));
}

// ---------- harmonised food groups (FFQ question rules + 24-h recall group map) ----------
function anyDrGroupColumn() {
  return state.files.some((f) => f.role === 'dr_items' && drGroupColumn(state.fg.scheme, f));
}

function schemeChanged() { state.fg.selected = null; invalidate(); }

function harmonisedSummary(d) {
  const fg = state.fg;
  const items = state.ingest.items;
  const ffq = d.hasFfqItems ? ffqTextTable(fg.scheme, items, d.H) : [];
  const dr = drGroupTable(fg.scheme, items, d.H, (r) => drPartsOf(r, d.H.drColumn(r) ? 'keep' : fg.recipeMode));
  const ffqUn = ffq.filter((t) => t.group === H_UNMATCHED).length;
  const drUn = dr.filter((t) => t.group === H_UNMATCHED).length;
  const drCols = state.files.filter((f) => f.role === 'dr_items').map((f) => drGroupColumn(fg.scheme, f)).filter(Boolean);
  return h('div', { class: 'harm-summary' },
    h('p', null, 'Both instruments are classified into the same groups: FFQ rows by keyword rules on the ',
      h('b', null, [...new Set(state.files.filter((f) => f.role === 'ffq_items').map((f) => ffqTextColumn(fg.scheme, f)).filter(Boolean))].join(', ') || 'question'),
      ' column, 24-h recall rows by ', drCols.length ? h('span', null, 'their ', h('b', null, [...new Set(drCols)].join(', ')), ' column') : 'their database food group',
      ' (only letters are compared).'),
    h('p', null,
      d.hasFfqItems ? h('span', null, h('b', null, `${ffq.length - ffqUn} of ${ffq.length}`), ' FFQ questions matched', ffqUn ? h('span', null, ' ', badge(`${ffqUn} unmatched`, 'warn')) : null, ' · ') : null,
      h('b', null, `${dr.length - drUn} of ${dr.length}`), ' recall food groups matched', drUn ? h('span', null, ' ', badge(`${drUn} unmatched`, 'warn')) : null,
      ' ', h('button', { class: 'btn small primary', onclick: () => { fg.hOpen = true; render(); } }, 'Review / edit matching')));
}

function harmoniseWindow(d) {
  const fg = state.fg;
  const sc = fg.scheme;
  const tab = fg.hTab || (d.hasFfqItems ? 'ffq' : 'dr');
  const close = () => { fg.hOpen = false; fg.hReviewed = true; render(); };
  const groups = schemeGroups(sc);
  const items = state.ingest.items;
  const groupSel = (value, onChange, attrs = {}) => select(groups.map((g) => [g, g]), groups.includes(value) ? value : H_UNMATCHED, onChange, { ...attrs, class: value === H_UNMATCHED ? 'missing' : '' });
  const ffqFiles = state.files.filter((f) => f.role === 'ffq_items');
  const drFiles = state.files.filter((f) => f.role === 'dr_items');
  const tabs = h('div', { class: 'tabs' }, [d.hasFfqItems ? ['ffq', 'FFQ questions'] : null, d.hasFfqItems ? ['rules', 'FFQ keyword rules'] : null, ['dr', '24-h recall groups'], ['groups', 'Groups']].filter(Boolean).map(([k, l]) =>
    h('button', { class: `tab ${tab === k ? 'on' : ''}`, onclick: () => { fg.hTab = k; render(); } }, l)));
  let body;
  if (tab === 'ffq') {
    const rows = ffqTextTable(sc, items, d.H);
    const f0 = ffqFiles[0];
    body = h('div', null,
      f0 ? h('div', { class: 'row-inline' }, h('span', { class: 'muted' }, 'Rules read the FFQ column '),
        select(f0.columns.map((c) => [c, c]), ffqTextColumn(sc, f0), (v) => { sc.ffqTextCol = v; schemeChanged(); }, { 'aria-label': 'FFQ column read by the rules' })) : null,
      h('div', { class: 'table-wrap' }, h('table', { class: 'data' },
        h('thead', null, h('tr', null, h('th', null, 'FFQ text'), h('th', { class: 'num' }, 'Rows'), h('th', null, 'Keyword found'), h('th', null, 'FFQ category'), h('th', null, 'Harmonised group'), h('th', null, ''))),
        h('tbody', null, rows.map((r) => h('tr', { class: r.group === H_UNMATCHED ? 'warn-row' : '' },
          h('td', null, r.text),
          h('td', { class: 'num' }, fmtNum(r.n, 0)),
          h('td', null, r.keyword ? h('code', null, JSON.stringify(r.keyword)) : '–'),
          h('td', null, r.category),
          h('td', null, groupSel(r.group, (v) => { sc.ffqOverrides = { ...sc.ffqOverrides }; if (v === r.auto) delete sc.ffqOverrides[r.key]; else sc.ffqOverrides[r.key] = v; schemeChanged(); }, { 'aria-label': `Harmonised group for ${r.text}` })),
          h('td', null, r.overridden ? badge('chosen by you', 'info') : r.group === H_UNMATCHED ? badge('no rule matched', 'bad') : badge('rule', 'ok'))))))),
      h('p', { class: 'small muted' }, 'A row takes the first rule (in the order of the "FFQ keyword rules" tab) with a keyword inside its lower-cased text. Changing a group here overrides the rule for that FFQ text only.'));
  } else if (tab === 'rules') {
    const setRule = (i, patch) => { sc.rules = sc.rules.map((r, j) => (j === i ? { ...r, ...patch } : r)); schemeChanged(); };
    body = h('div', null,
      h('p', { class: 'small muted' }, 'Rules are tried from top to bottom; the first rule with a keyword contained in the FFQ text wins. Separate keywords with a comma and a space. A space at the end of a keyword counts — "3_1 " matches "3_1 Cereals" but not "3_10". The group of the "sweets" rule is the sweets target.'),
      h('div', { class: 'table-wrap' }, h('table', { class: 'data rules' },
        h('thead', null, h('tr', null, h('th', null, '#'), h('th', null, 'FFQ category'), h('th', null, 'Keywords'), h('th', null, 'Harmonised group'), h('th', null, ''))),
        h('tbody', null, sc.rules.map((r, i) => h('tr', null,
          h('td', { class: 'num' }, String(i + 1)),
          h('td', null, h('input', { type: 'text', value: r.category, 'aria-label': `Category of rule ${i + 1}`, onchange: (e) => setRule(i, { category: e.target.value }) })),
          h('td', null, h('input', { type: 'text', class: 'wide', value: r.words.join(', '), 'aria-label': `Keywords of rule ${i + 1}`, onchange: (e) => setRule(i, { words: e.target.value.split(', ').filter((w) => w.length) }) })),
          h('td', null, groupSel(r.group, (v) => setRule(i, { group: v }), { 'aria-label': `Group of rule ${i + 1}` })),
          h('td', { class: 'nowrap' },
            h('button', { class: 'btn small ghost', disabled: i === 0, title: 'Move up', onclick: () => { const a = [...sc.rules]; [a[i - 1], a[i]] = [a[i], a[i - 1]]; sc.rules = a; schemeChanged(); } }, '↑'),
            h('button', { class: 'btn small ghost', title: 'Delete rule', onclick: () => { sc.rules = sc.rules.filter((_, j) => j !== i); schemeChanged(); } }, '✕'))))))),
      h('button', { class: 'btn small', onclick: () => { sc.rules = [...sc.rules, { category: 'new_category', words: [], group: H_UNMATCHED }]; schemeChanged(); } }, '+ Add rule'));
  } else if (tab === 'dr') {
    const rows = drGroupTable(sc, items, d.H, (r) => drPartsOf(r, d.H.drColumn(r) ? 'keep' : fg.recipeMode));
    const f0 = drFiles[0];
    body = h('div', null,
      f0 ? h('div', { class: 'row-inline' }, h('span', { class: 'muted' }, 'Food group of a recall row comes from '),
        select([['', 'the recipe & nutrient database (IFCT group)'], ...f0.columns.map((c) => [c, `the column "${c}"`])], drGroupColumn(sc, f0) || '', (v) => { sc.drGroupCol = v; schemeChanged(); }, { 'aria-label': 'Source of the recall food group' })) : null,
      h('div', { class: 'table-wrap' }, h('table', { class: 'data' },
        h('thead', null, h('tr', null, h('th', null, '24-h recall food group'), h('th', { class: 'num' }, 'Rows'), h('th', null, 'Harmonised group'), h('th', null, ''))),
        h('tbody', null, rows.map((r) => h('tr', { class: r.group === H_UNMATCHED ? 'warn-row' : '' },
          h('td', null, h('b', null, r.source)),
          h('td', { class: 'num' }, fmtNum(r.n, 0)),
          h('td', null, groupSel(r.group, (v) => {
            const m = { ...sc.drMap };
            for (const k of Object.keys(m)) if (matchKey(k) === matchKey(r.source)) delete m[k];
            m[r.source] = v;
            sc.drMap = m;
            schemeChanged();
          }, { 'aria-label': `Harmonised group for ${r.source}` })),
          h('td', null, r.mapped ? (r.group === H_UNMATCHED ? badge('set to Unmatched', 'warn') : badge('matched', 'ok')) : badge('not in the list', 'bad'))))))),
      h('p', { class: 'small muted' }, 'Names are compared on their letters only, so "Purchased from Outside" and "purchased_from_outside" are the same group.'));
  } else {
    body = h('div', null,
      h('p', null, 'Harmonised groups: ', groups.map((g) => h('span', { class: 'chip on static' }, g))),
      h('div', { class: 'row-inline' }, h('input', { type: 'text', id: 'new-hgroup', placeholder: 'New group name', 'aria-label': 'New group name' }),
        h('button', { class: 'btn small', onclick: () => { const el = document.getElementById('new-hgroup'); const v = el && el.value.trim(); if (v) { sc.extraGroups = [...(sc.extraGroups || []), v]; schemeChanged(); } } }, '+ Add group')),
      h('p', { class: 'small muted' }, 'A new group appears in every "Harmonised group" drop-down.'));
  }
  return modal({
    title: 'Harmonised food groups: FFQ ↔ 24-h recall', wide: true, onClose: close,
    sub: 'Every FFQ question and every 24-h recall food group is put into one harmonised group. Check the matches and change any of them; the changes apply at once.',
    footer: [
      h('button', { class: 'btn ghost', onclick: () => { fg.scheme = defaultScheme(); schemeChanged(); } }, 'Reset to the preset scheme'),
      h('button', { class: 'btn primary', onclick: close }, 'Done'),
    ],
  }, tabs, body);
}

// ---------- FFQ − 24-h recall discrepancy by food group ----------
function discrepancyCard(d) {
  const fg = state.fg;
  const disc = fg.disc;
  const measures = [[GRAMS_KEY, 'Food amount (g/day)'], ...d.keys.map((k) => [k, `${nutrientInfo(k).label} per day`])];
  if (!measures.some(([k]) => k === disc.key)) disc.key = GRAMS_KEY;
  const all = discrepancies(d.groupObs, d.targets, disc.key, qnorm).filter((r) => r.n > 0 && (r.group !== H_UNMATCHED || Math.abs(r.dr || 0) > 0 || Math.abs(r.ffq || 0) > 0));
  const avail = all.map((r) => r.group);
  const withData = all.filter((r) => Math.abs(r.dr || 0) > 1e-12 || Math.abs(r.ffq || 0) > 1e-12).map((r) => r.group);
  const chosen = new Set(disc.groups ? disc.groups.filter((g) => avail.includes(g)) : withData);
  const rows = all.filter((r) => chosen.has(r.group));
  const info = nutrientInfo(disc.key);
  const unit = disc.key === GRAMS_KEY ? 'g/day' : `${info.unit}/day`;
  const what = disc.key === GRAMS_KEY ? 'Intake' : info.label.replace(/\s*\(.*\)$/, '');
  const f = (v) => fmtNum(v, Math.abs(v) >= 100 ? 0 : 1);
  const fig = divergingBarChart(rows.map((r) => ({
    label: r.group, value: r.diff, lo: r.lo, hi: r.hi,
    tip: `<b>${escHtml(r.group)}</b><br>FFQ ${f(r.ffq)} − DR ${f(r.dr)} = <b>${f(r.diff)}</b> ${unit}<br>95% CI ${f(r.lo)} to ${f(r.hi)} · n = ${r.n}`,
  })), {
    title: `Food-Group Level Dietary ${disc.key === GRAMS_KEY ? 'Intake' : what} Discrepancies`,
    xLabel: `${what} Difference: FFQ − DR (${unit})`, ci: disc.ci,
    note: `Mean of (FFQ − mean of the person's 24-h recalls) over ${rows.length ? Math.max(...rows.map((r) => r.n)) : 0} participants with both instruments; bars above zero: the FFQ reports more. ${disc.ci ? 'Whiskers: 95% confidence interval of the mean difference.' : ''}`,
  });
  const setGroups = (list) => { disc.groups = list; render(); };
  const csv = () => {
    const lines = [['Food group', 'n', `DR mean (${unit})`, `FFQ mean (${unit})`, `FFQ - DR (${unit})`, 'CI 2.5%', 'CI 97.5%'].join(',')];
    for (const r of rows) lines.push([`"${r.group.replace(/"/g, '""')}"`, r.n, r.dr, r.ffq, r.diff, r.lo, r.hi].map((v) => (v === null || v === undefined ? '' : v)).join(','));
    download(new Blob([lines.join('\n')], { type: 'text/csv' }), `FFQ_minus_DR_${disc.key}.csv`);
  };
  const png = async () => { const img = await svgToPng(fig._svg, 3); download(new Blob([img.png], { type: 'image/png' }), `FFQ_minus_DR_${disc.key}.png`); };
  return card({
    title: 'FFQ vs 24-h recall by food group', lead: 'Difference between what the FFQ and the 24-h recall report for each group. Choose the measure and the groups you want to investigate.',
    actions: [h('button', { class: 'btn small', onclick: png }, '⬇ PNG'), h('button', { class: 'btn small ghost', onclick: csv }, '⬇ CSV')],
  },
  h('div', { class: 'row-inline' }, h('span', { class: 'muted' }, 'Measure: '), select(measures, disc.key, (v) => { disc.key = v; render(); }, { 'aria-label': 'Measure' }),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: disc.ci, onchange: (e) => { disc.ci = e.target.checked; render(); } }), '95% CI'),
    h('button', { class: 'btn small ghost', onclick: () => setGroups(null) }, 'Groups with data'),
    h('button', { class: 'btn small ghost', onclick: () => setGroups(avail) }, 'All groups'),
    h('button', { class: 'btn small ghost', onclick: () => setGroups([]) }, 'None')),
  h('div', { class: 'chips' }, all.map((r) => h('label', { class: `chip ${chosen.has(r.group) ? 'on' : ''}` },
    h('input', { type: 'checkbox', checked: chosen.has(r.group), onchange: (e) => setGroups(e.target.checked ? [...chosen, r.group] : [...chosen].filter((g) => g !== r.group)) }), r.group))),
  rows.length ? h('div', null, fig,
    table([
      { label: 'Food group', key: 'group' },
      { label: 'n', num: true, get: (r) => r.n, d: 0 },
      { label: `DR mean (${unit})`, num: true, get: (r) => r.dr },
      { label: `FFQ mean (${unit})`, num: true, get: (r) => r.ffq },
      { label: `FFQ − DR (${unit})`, num: true, get: (r) => r.diff },
      { label: '95% CI', get: (r) => (Number.isFinite(r.lo) ? `${f(r.lo)} to ${f(r.hi)}` : '–') },
    ], rows)) : h('p', { class: 'muted' }, 'Choose at least one group.'));
}

const escHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
