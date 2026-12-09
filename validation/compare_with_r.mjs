import fs from 'fs';
import { parseDelimited, rowsToRecords } from '../src/io/table.js';
import { estimateNutrient } from '../src/core/usual.js';
const { records } = rowsToRecords(parseDelimited(fs.readFileSync('./combined.csv','utf8')));
const obs = records.map(r => ({ pid: r['Participant ID'], instrument: r.Recall==='1'?'DR':'FFQ', day: r.Recall==='1'?1:0, values: Object.fromEntries(Object.entries(r).filter(([k])=>k!=='Participant ID'&&k!=='Recall').map(([k,v])=>[k,Number(v)])) }));
const R = rowsToRecords(parseDelimited(fs.readFileSync('./r_out.csv','utf8'))).records;
const rep = { instrumentEffect:false, imputeRule:'mean_div', imputeDivisor:10000, shrinkDays:'fixed', shrinkDaysFixed:2, gammaCentering:'paper', lognormalBackTransform:'median', twoPart:false, zeroThresholdPct:100 };
const cases = [['Energy.Kcal','lognormal','Energy_ln'],['VB12','lognormal','VB12_ln'],['Energy.Kcal','gamma','Energy_g'],['IronFe.FE mg','gamma','Iron_g']];
for (const [k,fam,col] of cases) {
  const res = estimateNutrient(k, obs, new Map(), { ...rep, distribution: fam, nAGQ: 1 });
  let maxRel = 0; for (const r of R) { const a = res.results.get(r.pid).usual, b = Number(r[col]); maxRel = Math.max(maxRel, Math.abs(a-b)/b); }
  console.log(col, 'max relative difference vs R:', maxRel.toExponential(2));
}
