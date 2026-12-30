// Outlier / plausibility flagging of participants (after usual intake estimation).
// Each method returns, per participant, flag = true (outlier), false (kept) or null (not evaluable).
import { parseExpr, evaluateRows } from './expr.js';
import { mean, sd, quantile } from '../stats/describe.js';

export const METHOD_TYPES = {
  goldberg: {
    label: 'Goldberg energy-intake plausibility (EI : BMR)',
    reference: 'Goldberg GR, Black AE, Jebb SA, et al. Critical evaluation of energy intake data using fundamental principles of energy physiology. Eur J Clin Nutr 1991;45:569–581. Black AE. Critical evaluation of energy intake using the Goldberg cut-off for energy intake:basal metabolic rate. Int J Obes 2000;24:1119–1130.',
    params: [
      { key: 'energyVar', label: 'Energy variable', type: 'nutrient', energy: true },
      { key: 'bmrEquation', label: 'BMR equation', type: 'select', options: [
        ['hb_rscript', 'Harris–Benedict form used in the R script'],
        ['schofield_wh', 'Schofield (1985) weight + height'],
        ['schofield_w', 'Schofield (1985) weight only'],
      ] },
      { key: 'pal', label: 'Physical activity level (PAL)', type: 'number' },
      { key: 'z', label: 'z for the confidence limit', type: 'number' },
      { key: 'cvEI', label: 'CV of energy intake (%) — blank = from data', type: 'number', optional: true },
      { key: 'cvBmrMale', label: 'CV of BMR, male (%)', type: 'number' },
      { key: 'cvBmrFemale', label: 'CV of BMR, female (%)', type: 'number' },
      { key: 'cvPalMale', label: 'CV of PAL, male (%)', type: 'number' },
      { key: 'cvPalFemale', label: 'CV of PAL, female (%)', type: 'number' },
      { key: 'missingAs', label: 'Participants that cannot be evaluated', type: 'select', options: [['keep', 'Keep (not flagged)'], ['flag', 'Flag as non-plausible (R script behaviour)']] },
    ],
  },
  iqr: {
    label: 'Tukey fences (IQR)',
    reference: 'Tukey JW. Exploratory Data Analysis. Addison-Wesley; 1977.',
    params: [
      { key: 'variable', label: 'Variable', type: 'variable' },
      { key: 'k', label: 'Fence multiplier k (1.5 = outlier, 3 = extreme)', type: 'number' },
      { key: 'log', label: 'Apply to log values', type: 'bool' },
      { key: 'groupBy', label: 'Separately within', type: 'group' },
    ],
  },
  sd: {
    label: 'Mean ± k SD',
    reference: 'Willett W. Nutritional Epidemiology. 3rd ed. Oxford University Press; 2013 (±3 SD on the log scale is a common rule for dietary data).',
    params: [
      { key: 'variable', label: 'Variable', type: 'variable' },
      { key: 'k', label: 'Number of SDs (k)', type: 'number' },
      { key: 'log', label: 'Apply to log values', type: 'bool' },
      { key: 'groupBy', label: 'Separately within', type: 'group' },
    ],
  },
  mad: {
    label: 'Modified z-score (median / MAD)',
    reference: 'Iglewicz B, Hoaglin DC. How to Detect and Handle Outliers. ASQC Quality Press; 1993 (|Mi| > 3.5).',
    params: [
      { key: 'variable', label: 'Variable', type: 'variable' },
      { key: 'k', label: 'Threshold for |modified z|', type: 'number' },
      { key: 'log', label: 'Apply to log values', type: 'bool' },
      { key: 'groupBy', label: 'Separately within', type: 'group' },
    ],
  },
  percentile: {
    label: 'Percentile trimming',
    reference: 'Trimming of the extreme tails of the distribution (e.g. below the 1st or above the 99th percentile).',
    params: [
      { key: 'variable', label: 'Variable', type: 'variable' },
      { key: 'lower', label: 'Lower percentile (%)', type: 'number' },
      { key: 'upper', label: 'Upper percentile (%)', type: 'number' },
      { key: 'groupBy', label: 'Separately within', type: 'group' },
    ],
  },
  range: {
    label: 'Fixed plausible range',
    reference: 'User-defined plausible range (e.g. energy 500–4000 kcal/day for adults; Banna et al. 2017).',
    params: [
      { key: 'variable', label: 'Variable', type: 'variable' },
      { key: 'min', label: 'Minimum plausible value', type: 'number', optional: true },
      { key: 'max', label: 'Maximum plausible value', type: 'number', optional: true },
    ],
  },
  expression: {
    label: 'Custom rule (formula)',
    reference: '',
    params: [
      { key: 'expression', label: 'Outlier when this is TRUE', type: 'expression' },
      { key: 'groupBy', label: 'Aggregates (mean, sd, q …) computed within', type: 'group' },
    ],
  },
};

export function defaultMethods(energyKey) {
  return [
    {
      id: 'goldberg_r', type: 'goldberg', name: 'Goldberg (R script)', enabled: true, exclude: true,
      params: { energyVar: energyKey, bmrEquation: 'hb_rscript', pal: 1.4, z: 1.96, cvEI: null, cvBmrMale: 8.5, cvBmrFemale: 8.6, cvPalMale: 17.8, cvPalFemale: 19.1, missingAs: 'keep' },
      reference: METHOD_TYPES.goldberg.reference,
    },
  ];
}

export function newMethod(type, energyKey) {
  const base = { id: `${type}_${Date.now().toString(36)}`, type, enabled: true, exclude: false, reference: METHOD_TYPES[type].reference };
  switch (type) {
    case 'goldberg': return { ...defaultMethods(energyKey)[0], ...base, name: 'Goldberg (Schofield BMR)', params: { ...defaultMethods(energyKey)[0].params, bmrEquation: 'schofield_wh' } };
    case 'iqr': return { ...base, name: 'Tukey fences on log energy', params: { variable: energyKey, k: 1.5, log: true, groupBy: '' } };
    case 'sd': return { ...base, name: '±3 SD of log energy', params: { variable: energyKey, k: 3, log: true, groupBy: '' } };
    case 'mad': return { ...base, name: 'Modified z-score > 3.5 (energy)', params: { variable: energyKey, k: 3.5, log: true, groupBy: '' } };
    case 'percentile': return { ...base, name: 'Outside 1st–99th percentile (energy)', params: { variable: energyKey, lower: 1, upper: 99, groupBy: '' } };
    case 'range': return { ...base, name: 'Energy outside plausible range', params: { variable: energyKey, min: 500, max: 4000 } };
    default: return { ...base, name: 'My rule', params: { expression: `\`${energyKey}\` < 0.5 * median(\`${energyKey}\`) or \`${energyKey}\` > 2 * median(\`${energyKey}\`)`, groupBy: '' }, reference: '' };
  }
}

/** BMR (kcal/day). sex: 'Male' | 'Female'; age in years; weight kg; height cm. */
export function bmr(equation, sex, ageY, w, hCm) {
  if (!(w > 0) || !Number.isFinite(ageY) || (sex !== 'Male' && sex !== 'Female')) return null;
  const m = sex === 'Male';
  if (equation === 'hb_rscript') {
    if (!(hCm > 0)) return null;
    return m ? 66.47 + 13.75 * w + 5.0 * hCm - 6.76 * ageY : 655.1 + 9.56 * w + 1.85 * hCm - 4.68 * ageY;
  }
  const h = hCm / 100;
  if (equation === 'schofield_wh' && hCm > 0 && ageY < 18) {
    if (ageY < 3) return m ? 0.167 * w + 1517.4 * h - 617.6 : 16.252 * w + 1023.2 * h - 413.5;
    if (ageY < 10) return m ? 19.59 * w + 130.3 * h + 414.9 : 16.969 * w + 161.8 * h + 371.2;
    return m ? 16.25 * w + 137.2 * h + 515.5 : 8.365 * w + 465 * h + 200.0;
  }
  // Schofield weight-only
  const t = m
    ? [[3, 59.512, -30.4], [10, 22.706, 504.3], [18, 17.686, 658.2], [30, 15.057, 692.2], [60, 11.472, 873.1], [Infinity, 11.711, 587.7]]
    : [[3, 58.317, -31.1], [10, 20.315, 485.9], [18, 13.384, 692.6], [30, 14.818, 486.6], [60, 8.126, 845.6], [Infinity, 9.082, 658.5]];
  for (const [lim, a, b] of t) if (ageY < lim) return a * w + b;
  return null;
}

/**
 * Run one method on the participant rows.
 * rows: [{ pid, sex, ageYears, weightKg, heightCm, ...nutrient usual intakes, ...extra }]
 * Returns { flags: (true|false|null)[], extra: {colName: values[]}, summary: string }
 */
export function runMethod(method, rows, resolveVar) {
  const p = method.params || {};
  const get = (r, name) => {
    const v = resolveVar(r, name);
    return v === null || v === undefined || v === '' ? NaN : Number(v);
  };
  const groupsOf = (key) => {
    const m = new Map();
    rows.forEach((r, i) => {
      const g = key ? String(resolveVar(r, key) ?? '') : '';
      if (!m.has(g)) m.set(g, []);
      m.get(g).push(i);
    });
    return m;
  };
  const flags = new Array(rows.length).fill(null);
  const extra = {};
  let summary = '';
  switch (method.type) {
    case 'goldberg': {
      const e = rows.map((r) => get(r, p.energyVar));
      const B = rows.map((r) => bmr(p.bmrEquation, r.sex, Number(r.ageYears), Number(r.weightKg), Number(r.heightCm)));
      const ratio = e.map((v, i) => (B[i] > 0 && Number.isFinite(v) ? v / B[i] : NaN));
      const ev = e.filter(Number.isFinite);
      const cvEI = p.cvEI !== null && p.cvEI !== undefined && p.cvEI !== '' ? Number(p.cvEI) : (sd(ev) / mean(ev)) * 100;
      const sM = Math.sqrt(cvEI ** 2 + p.cvBmrMale ** 2 + p.cvPalMale ** 2);
      const sF = Math.sqrt(cvEI ** 2 + p.cvBmrFemale ** 2 + p.cvPalFemale ** 2);
      const cut = {
        Male: [p.pal * Math.exp((-p.z * sM) / 100), p.pal * Math.exp((p.z * sM) / 100)],
        Female: [p.pal * Math.exp((-p.z * sF) / 100), p.pal * Math.exp((p.z * sF) / 100)],
      };
      let nNA = 0;
      rows.forEach((r, i) => {
        const c = cut[r.sex];
        if (!c || !Number.isFinite(ratio[i])) { nNA++; flags[i] = p.missingAs === 'flag' ? true : null; return; }
        flags[i] = ratio[i] < c[0] || ratio[i] > c[1];
      });
      extra.BMR = B.map((v) => (v === null ? null : v));
      extra.EI_BMR_ratio = ratio.map((v) => (Number.isFinite(v) ? v : null));
      summary = `CV of energy intake ${cvEI.toFixed(1)}%. Cut-offs for EI:BMR (PAL ${p.pal}): male ${cut.Male[0].toFixed(3)}–${cut.Male[1].toFixed(3)}, female ${cut.Female[0].toFixed(3)}–${cut.Female[1].toFixed(3)}.${nNA ? ` ${nNA} participant(s) could not be evaluated (missing sex, weight, height, age or energy)${p.missingAs === 'flag' ? ' and are flagged' : ''}.` : ''}`;
      const children = rows.filter((r, i) => flags[i] !== null && r.ageYears !== null && r.ageYears !== '' && Number(r.ageYears) < 18).length;
      if (children && p.bmrEquation === 'hb_rscript') summary += ` Check this: ${children} evaluated participant(s) are under 18, and the Harris–Benedict equation was made for adults, so the flags may be wrong. Consider a Schofield equation.`;
      method._cutoffs = cut;
      break;
    }
    case 'iqr': case 'sd': case 'mad': case 'percentile': {
      const val = rows.map((r) => {
        const v = get(r, p.variable);
        return p.log ? (v > 0 ? Math.log(v) : NaN) : v;
      });
      const parts = [];
      for (const [g, idx] of groupsOf(p.groupBy)) {
        const vals = idx.map((i) => val[i]).filter(Number.isFinite);
        let lo, hi;
        if (method.type === 'iqr') {
          const q1 = quantile(vals, 0.25), q3 = quantile(vals, 0.75);
          lo = q1 - p.k * (q3 - q1); hi = q3 + p.k * (q3 - q1);
        } else if (method.type === 'sd') {
          const m = mean(vals), s = sd(vals);
          lo = m - p.k * s; hi = m + p.k * s;
        } else if (method.type === 'mad') {
          const med = quantile(vals, 0.5);
          const mad = quantile(vals.map((v) => Math.abs(v - med)), 0.5);
          // modified z = 0.6745 (x − median) / MAD
          lo = med - (p.k * mad) / 0.6745; hi = med + (p.k * mad) / 0.6745;
        } else {
          lo = quantile(vals, p.lower / 100); hi = quantile(vals, p.upper / 100);
        }
        for (const i of idx) flags[i] = Number.isFinite(val[i]) ? val[i] < lo || val[i] > hi : null;
        const show = (v) => (p.log ? Math.exp(v) : v);
        parts.push(`${g ? `${g}: ` : ''}${fmtNum(show(lo))} – ${fmtNum(show(hi))}`);
      }
      summary = `Limits on the original scale: ${parts.join('; ')}.`;
      break;
    }
    case 'range': {
      rows.forEach((r, i) => {
        const v = get(r, p.variable);
        if (!Number.isFinite(v)) return;
        flags[i] = (p.min !== null && p.min !== '' && v < Number(p.min)) || (p.max !== null && p.max !== '' && v > Number(p.max));
      });
      summary = `Plausible range ${p.min ?? '–'} to ${p.max ?? '–'}.`;
      break;
    }
    case 'expression': {
      const ast = parseExpr(p.expression || '');
      const vals = evaluateRows(ast, rows, resolveVar, p.groupBy ? (r) => String(resolveVar(r, p.groupBy) ?? '') : null);
      vals.forEach((v, i) => { flags[i] = Number.isNaN(v) || v === null ? null : v === true || (typeof v === 'number' && v !== 0); });
      summary = `Rule: ${p.expression}`;
      break;
    }
    default: throw new Error(`Unknown method ${method.type}`);
  }
  const nOut = flags.filter((f) => f === true).length;
  const nEval = flags.filter((f) => f !== null).length;
  return { flags, extra, summary, nOut, nEval };
}

function fmtNum(v) {
  if (!Number.isFinite(v)) return '–';
  return Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 1 ? v.toFixed(2) : v.toPrecision(3);
}
