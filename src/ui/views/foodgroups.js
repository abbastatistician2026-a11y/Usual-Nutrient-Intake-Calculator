// Step 7 — food-group-wise nutrient intake from item-level 24-h recalls.
import { h, select, table, download, badge } from '../dom.js';
import { state, render, go, nutrientInfo, saveLocal } from '../state.js';
import { foodGroupIntake } from '../../core/analysis.js';
import { horizontalBarChart, COLORS } from '../charts.js';
import { toCsv } from '../../io/table.js';

export function computeFoodGroups() {
  if (!state.ingest || !state.dbIndex) return null;
  const items = state.ingest.items.filter((i) => i.instrument === 'DR');
  if (!items.length) return null;
  return foodGroupIntake(state.ingest.items, state.dbIndex.keys, state.fgMode);
}

export function viewFoodGroups() {
  const fg = computeFoodGroups();
  if (!fg) {
    return h('div', { class: 'view' }, h('h1', null, 'Step 7 · Food groups'),
      h('p', null, 'Food-group analysis needs item-level 24-h recall data (food codes and quantities) and the recipe & nutrient database.'),
      h('button', { class: 'btn primary', onclick: () => go('export') }, 'Next: export →'));
  }
  const keys = state.dbIndex.keys;
  if (!keys.includes(state.fgNutrient)) state.fgNutrient = keys[0];
  const k = state.fgNutrient;
  const info = nutrientInfo(k);
  const sorted = fg.pct.slice().sort((a, b) => (b[k] || 0) - (a[k] || 0));
  return h('div', { class: 'view' },
    h('h1', null, 'Step 7 · Food-group-wise nutrient intake'),
    h('p', { class: 'lead' }, 'Each recalled item is classified by the IFCT food group of the food. Items that are not IFCT foods are classified as "Purchased foods" (foods with another source, e.g. packaged products) or "Recipes". Intakes are the mean per recall day of each participant (observed intake, not modelled usual intake).'),
    h('section', { class: 'card' },
      h('div', { class: 'row-inline' },
        h('span', null, 'Recipes: '),
        select([['item', 'Keep each recipe as "Recipes"'], ['disaggregate', 'Split recipes into their ingredients\' IFCT groups']], state.fgMode, (v) => { state.fgMode = v; saveLocal(); render(); }),
        h('span', null, '  Nutrient: '),
        select(keys.map((x) => [x, nutrientInfo(x).label]), k, (v) => { state.fgNutrient = v; render(); })),
      horizontalBarChart(sorted.map((r) => ({ label: r.group, value: r[k] || 0, color: r.group === 'Recipes' ? COLORS[1] : r.group === 'Purchased foods' ? COLORS[2] : COLORS[0] })),
        { title: `Share of total ${info.label} by food group (%)`, valueLabel: 'Share', unit: '%' }),
      h('p', { class: 'small muted' }, 'Colours: blue = IFCT food groups, orange = Recipes, aqua = Purchased foods.')),
    h('section', { class: 'card' },
      h('h2', null, 'Mean intake per participant per day ', badge(`${fg.nPersons} participants`, 'info')),
      table([
        { label: 'Food group', key: 'group' },
        { label: 'Consumers', num: true, key: 'consumers', d: 0 },
        state.fgMode === 'item' ? { label: 'Grams', num: true, key: 'grams' } : null,
        ...keys.map((x) => ({ label: nutrientInfo(x).label, num: true, key: x })),
      ].filter(Boolean), fg.totals),
      h('h3', null, 'Contribution to total intake (%)'),
      table([{ label: 'Food group', key: 'group' }, ...keys.map((x) => ({ label: nutrientInfo(x).label, num: true, key: x, d: 1 }))], fg.pct),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn small', onclick: () => download(new Blob([toCsv(['pid', 'group', 'days', 'grams', ...keys], fg.perPerson)], { type: 'text/csv' }), 'food_group_intake_per_participant.csv') }, 'Download per participant (CSV)'))),
    h('div', { class: 'btn-row end' },
      h('button', { class: 'btn', onclick: () => go('post') }, '← Adjustments & outliers'),
      h('button', { class: 'btn primary', onclick: () => go('export') }, 'Next: export →')));
}
