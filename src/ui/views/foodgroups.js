// Step 6 — food-group usual intake. 24-h recall items are grouped by IFCT food group (other
// foods = "Purchased foods", recipes = "Recipes" or split into ingredients); FFQ food groups are
// mapped to the same groups. The major source groups are pre-selected; the user can change the
// selection, and usual intake is estimated per group with the same model as total intake.
import { h, select, table, fmtNum, badge, toast } from '../dom.js';
import { state, render, go, nutrientInfo, saveLocal, analysedNutrients } from '../state.js';
import { ffqGroupsOf, targetGroupsOf, suggestFfqMapping, groupObservations, contributions, majorGroups, runFoodGroups, NOT_MAPPED } from '../../core/foodgroups.js';
import { GROUP_RECIPE, GROUP_PURCHASED } from '../../core/recipedb.js';
import { horizontalBarChart, COLORS } from '../charts.js';
import { famName } from '../../core/usual.js';
import { mean } from '../../stats/describe.js';
import { page, card, callout, empty, seg } from '../layout.js';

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
  const targets = targetGroupsOf(ing.items, keys, fg.recipeMode, state.dbIndex);
  const ffqGroups = ffqGroupsOf(ing.items);
  if (!fg.ffqMap || ffqGroups.some((g) => !(g in fg.ffqMap))) fg.ffqMap = { ...suggestFfqMapping(ffqGroups, targets, state.dbIndex, fg.recipeMode), ...(fg.ffqMap || {}) };
  const key = JSON.stringify([fg.recipeMode, fg.ffqMap, keys, ing.observations.length, ing.items.length]);
  if (cache.key !== key || cache.ing !== ing) {
    const groupObs = groupObservations(ing.observations, ing.items, keys, { recipeMode: fg.recipeMode, ffqMap: fg.ffqMap, groups: targets });
    const contrib = contributions(groupObs, keys).filter((c) => c.meanShare > 0 || (c.ffq && Object.values(c.ffq).some((v) => v > 0)));
    cache = { key, ing, value: { keys, targets, ffqGroups, groupObs, contrib } };
  }
  const v = cache.value;
  if (!fg.selected) fg.selected = majorGroups(v.contrib, fg.target);
  if (!fg.nutrients) fg.nutrients = [...keys];
  return v;
}

function invalidate() { state.fg.results = null; state.fg.stale = false; saveLocal(); render(); }

async function calculate(d) {
  const fg = state.fg;
  const nutrients = fg.nutrients.filter((k) => d.keys.includes(k)).map((k) => nutrientInfo(k));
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
  card({ title: 'How recipes are grouped', num: 1 },
    seg([['keep', 'Keep recipes as "Recipes"'], ['disaggregate', 'Split recipes into ingredient food groups']], fg.recipeMode, (v) => { fg.recipeMode = v; fg.ffqMap = null; fg.selected = null; invalidate(); }),
    fg.recipeMode === 'keep' && hasFfq ? callout('warn', 'With recipes kept whole, the 24-h recall puts a dish such as dal in "Recipes" while the FFQ may put it in "Grain legumes". Because the FFQ is used for the within-person variance of each group, the two instruments should classify foods the same way. ', h('b', null, 'Splitting recipes into ingredient groups is recommended'), ' when FFQ groups are food groups.') : null,
    fg.recipeMode === 'disaggregate' ? h('p', { class: 'small muted' }, 'Each recipe\'s nutrients are divided among its ingredients using the recipe composition in the database (IFCT foods → their IFCT group; other foods → Purchased foods).') : null),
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
  hasFfq ? card({ title: 'Match FFQ food groups', num: 3, lead: 'Suggested automatically from the names. FFQ groups set to "(not used)" are left out of every food group.' },
    h('div', { class: 'table-wrap' }, h('table', { class: 'data' },
      h('thead', null, h('tr', null, h('th', null, 'FFQ food group'), h('th', null, 'Counts as'), h('th', { class: 'num' }, 'FFQ items'))),
      h('tbody', null, d.ffqGroups.map((g) => h('tr', null, h('td', null, g),
        h('td', null, select([[NOT_MAPPED, NOT_MAPPED], ...d.targets.map((t) => [t, t])], fg.ffqMap[g] || NOT_MAPPED, (v) => { fg.ffqMap = { ...fg.ffqMap, [g]: v }; invalidate(); }, { class: fg.ffqMap[g] === NOT_MAPPED ? 'missing' : '', 'aria-label': `Target group for ${g}` })),
        h('td', { class: 'num' }, String(state.ingest.items.filter((i) => i.instrument === 'FFQ' && (i.ffqGroup || '') === g).length)))))))) : null,
  card({ title: 'Nutrients', num: hasFfq ? 4 : 3, actions: [h('button', { class: 'btn primary', disabled: !fg.selected.length, onclick: () => calculate(d) }, fg.results ? '↻ Recalculate' : 'Calculate food-group usual intake')] },
    h('div', { class: 'chips' }, d.keys.map((k) => h('label', { class: `chip ${fg.nutrients.includes(k) ? 'on' : ''}` },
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
