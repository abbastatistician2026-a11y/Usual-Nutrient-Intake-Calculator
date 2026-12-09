// Methods & help page.
import { h } from '../dom.js';

export const APP_VERSION = 'v1.0';

export const REFERENCES = [
  'Joseph S, Ghosh S, Swaminathan S, Thomas T. Estimation of habitual intake of infrequently consumed nutrients using the mixture distribution method. Front Nutr. 2025;12:1631495. doi:10.3389/fnut.2025.1631495',
  'Tooze JA, Kipnis V, Buckman DW, et al. A mixed-effects model approach for estimating the distribution of usual intake of nutrients: the NCI method. Stat Med. 2010;29:2857–2868. doi:10.1002/sim.4063',
  'Nusser SM, Carriquiry AL, Dodd KW, Fuller WA. A semiparametric transformation approach to estimating usual daily intake distributions. J Am Stat Assoc. 1996;91:1440–1449.',
  'National Research Council. Nutrient Adequacy: Assessment Using Food Consumption Surveys. Washington DC: National Academy Press; 1986.',
  'Nusser SM, Fuller WA, Guenther PM. Estimation of usual dietary intake distributions: adjusting for measurement error and nonnormality in 24-hour food intake data. In: Trewin D, ed. Survey Measurement and Process Quality. Wiley; 1996:689–709.',
  'Carriquiry AL. Estimation of usual intake distributions of nutrients and foods. J Nutr. 2003;133:601S–608S.',
  'Tooze JA. Estimating Usual Intakes from Dietary Surveys: Methodological Challenges, Analysis Approaches, and Recommendations for Low- and Middle-Income Countries. Washington DC: Intake – Center for Dietary Assessment/FHI Solutions; 2020.',
  'Dekkers AL, Verkaik-Kloosterman J, van Rossum CT, Ocké MC. SPADE, a new statistical program to estimate habitual dietary intake from multiple food sources and dietary supplements. J Nutr. 2014;144:2083–2091.',
  'Goldberg GR, Black AE, Jebb SA, et al. Critical evaluation of energy intake data using fundamental principles of energy physiology: 1. Derivation of cut-off limits to identify under-recording. Eur J Clin Nutr. 1991;45:569–581.',
  'Black AE. Critical evaluation of energy intake using the Goldberg cut-off for energy intake:basal metabolic rate. A practical guide to its calculation, use and limitations. Int J Obes. 2000;24:1119–1130.',
  'Schofield WN. Predicting basal metabolic rate, new standards and review of previous work. Hum Nutr Clin Nutr. 1985;39C(Suppl 1):5–41.',
  'Iglewicz B, Hoaglin DC. How to Detect and Handle Outliers. Milwaukee: ASQC Quality Press; 1993.',
  'Royston P. Remark AS R94: A remark on algorithm AS 181: the W-test for normality. Appl Stat. 1995;44:547–551.',
  'Longvah T, Ananthan R, Bhaskarachary K, Venkaiah K. Indian Food Composition Tables 2017. Hyderabad: National Institute of Nutrition (ICMR); 2017.',
  'Brooks ME, Kristensen K, van Benthem KJ, et al. glmmTMB balances speed and flexibility among packages for zero-inflated generalized linear mixed modeling. R J. 2017;9:378–400 (used to validate the gamma model).',
];

export function viewHelp() {
  const f = (t) => h('code', { class: 'formula' }, t);
  return h('div', { class: 'view help' },
    h('h1', null, 'Methods & help'),
    h('section', { class: 'card' },
      h('h2', null, 'Workflow'),
      h('ol', null,
        h('li', null, h('b', null, 'Load data. '), 'Recall and FFQ files in either layout, anthropometry, and the Recipe & Nutrient database (needed for item-level files). The type of each table is detected automatically.'),
        h('li', null, h('b', null, 'Columns. '), 'Check the automatic column matching. Nutrient columns are found by exact name, by the database\'s search words, and by name patterns (e.g. "CalciumCa.CA mg", "calcium", "Ca"). You can change any match or add other columns as nutrients.'),
        h('li', null, h('b', null, 'Data check. '), 'For item-level data each food or recipe is matched by code (Food_code / Recipe_ID), else by name or alias, then converted to grams (grams column; else quantity × unit using the database portions, grams per unit and bowl equivalents). Nutrients = value per 100 g × grams / 100. FFQ items: grams per day × nutrient value per 1 g of the FFQ food category. Problems are listed, never silently dropped.'),
        h('li', null, h('b', null, 'Settings → Run. '), 'Each nutrient is modelled as described below.'),
        h('li', null, h('b', null, 'Results. '), 'For every nutrient: the step-by-step calculation with the actual numbers, assumption checks with plots, distributions, model details and participant values.'),
        h('li', null, h('b', null, 'Adjustments & outliers. '), 'Fixed additions (e.g. breast milk), outlier methods (Goldberg as in the R script, Tukey, SD, MAD, percentiles, ranges, or your own formula with its reference), subgroups and prevalence of inadequacy.'),
        h('li', null, h('b', null, 'Food groups and export. '), 'IFCT food-group contributions; Excel workbook, methods report and a project file to repeat the analysis.'))),
    h('section', { class: 'card' },
      h('h2', null, 'The measurement-error model'),
      h('p', null, 'A single day\'s intake y_ij of person i on day j varies around the person\'s usual intake. On the log scale:'),
      f('log-normal:  log y_ij = x_ij′β + b_i + e_ij,   b_i ~ N(0, σ²b),  e_ij ~ N(0, σ²w)'),
      f('gamma:       y_ij | b_i ~ Gamma(shape ν, mean μ_ij),  log μ_ij = x_ij′β + b_i,  σ²w = ψ′(ν)'),
      h('p', null, 'σ²b is the between-person and σ²w the within-person (day-to-day) variance. With one 24-h recall + FFQ, the pair of values per person provides the replicate needed to estimate σ²w; an instrument term in x_ij keeps a systematic FFQ–recall difference out of σ²w.'),
      h('h3', null, 'Prediction (NRC/ISU shrinkage)'),
      f('z_i = mean over the person\'s prediction days of (log y_ij − x_ij′β)'),
      f('S_i = √( σ²b / (σ²b + σ²w,i) ),   σ²w,i = σ²w / n_i   (gamma, exact: ψ′(n_i ν))'),
      f('usual_i = exp( x_ref′β + S_i · z_i )   [× exp(σ²w/2) for the log-normal mean]'),
      h('p', null, 'The NRC factor gives the predicted usual intakes the between-person variance σ²b, so their distribution estimates the population usual-intake distribution (used for prevalence of inadequacy). For the gamma model, z_i uses the mean of the person\'s values and is centred by ψ(n_iν) − log(n_iν), the exact expected value of log(ȳ) − log(μ); the "paper" option uses Joseph et al.\'s Eq. 4 unchanged.'),
      h('h3', null, 'Zeros and the two-part (mixture distribution) model'),
      h('ul', null,
        h('li', null, 'No zeros: one-part model on all values.'),
        h('li', null, 'Zeros ≤ threshold (default 3%): zeros replaced by a small value (default mean of positive values ÷ 1,000,000), one-part model.'),
        h('li', null, 'Zeros > threshold: number of consumption days k_i out of n_i follows a beta-binomial (α, β) fitted by maximum likelihood; each person\'s probability is p_i = (α + k_i)/(α + β + n_i). The amount on consumption days is modelled on positive values as above. Usual intake = p_i × amount_i (Joseph et al. 2025).')),
      h('h3', null, 'Choosing gamma or log-normal'),
      h('p', null, 'Both mixed models are fitted by maximum likelihood (the log-normal log-likelihood is moved to the original scale with the Jacobian −Σ log y) and compared by AIC. The normal model is shown for reference. Shapiro–Wilk tests, skewness and Q–Q plots on the original and log scale, and against the fitted gamma, are shown for every nutrient.')),
    h('section', { class: 'card' },
      h('h2', null, 'Recommended settings vs the original R script'),
      h('table', { class: 'data' },
        h('thead', null, h('tr', null, h('th', null, 'Choice'), h('th', null, 'Recommended (default)'), h('th', null, 'Original R script'), h('th', null, 'Why'))),
        h('tbody', null,
          row('Distribution', 'Gamma or log-normal by AIC', 'Gamma, log-normal for VB12 and > 5% zeros', 'Data-driven, checkable choice.'),
          row('Zeros', '≤ 3%: impute mean/1,000,000; > 3%: two-part beta-binomial', 'Impute mean/10,000 for all', 'Imputing many zeros distorts the log scale; two-part model handles non-consumption.'),
          row('FFQ vs DR difference', 'Fixed instrument effect', 'Ignored', 'A systematic instrument difference otherwise inflates σ²w.'),
          row('n in shrinkage', 'Days actually used (1 DR)', 'r = 2', 'Prediction uses one DR value, so its error variance is σ²w/1.'),
          row('Gamma centring', 'Exact ψ(nν) − log(nν)', 'Not centred', 'log(y) is biased for log(μ) under the gamma.'),
          row('Log-normal back-transform', 'exp(ẑ + σ²w/2)', 'exp(ẑ)', 'Usual intake is a mean, exp(ẑ) is a median.'),
          row('Gamma estimation', 'Exact ML, adaptive quadrature', 'lme4::glmer (Laplace)', 'glmer\'s handling of the gamma dispersion can bias σ²b; our estimates match glmmTMB.'),
          row('Goldberg: missing data', 'Not flagged', 'Flagged non-plausible', 'Missing anthropometry is not evidence of misreporting.'))),
      h('p', { class: 'small muted' }, 'Use "Replicate the original R script" in Settings to reproduce the earlier analysis exactly (validated against R: lme4 for the log-normal model and glmmTMB for the gamma model, relative differences < 1e-6).')),
    h('section', { class: 'card' },
      h('h2', null, 'Data layouts'),
      h('p', null, h('b', null, '24-h recall items: '), 'Participant_ID, Sex, Age_Months, index, DR_ID, Time_of_the_meal, Meal_type, Prepared_for, Recipe_category, Recipe_name, Other_recipe, Food code, Quantity (grams), Qty, Unit, Cost, Ingredients.'),
      h('p', null, h('b', null, 'FFQ items: '), 'Participant_ID, Sex, Age_Months, DOS, Qno, Food_Name, Food Category, Response, Frequency_raw, Quantity, Unit, Frequency, Frequency_per_day, Not_consumed, gram_per_unit, Grams_per_day.'),
      h('p', null, h('b', null, 'Nutrient table: '), 'Participant ID, Recall (1 = DR, 2 = FFQ; or 1, 2, 3 … for repeated recalls), and nutrient columns such as Energy.Kcal, Protein.PROTCNT g, … VA_RAE_mcg.'),
      h('p', null, h('b', null, 'Anthropometry: '), 'Participant ID, Gender1, WEIGHT_KG, LENGTH_CM, Age_in_months, days, WHZ (other columns are kept for rules).'),
      h('p', null, h('b', null, 'Food groups: '), 'items that are IFCT foods take the IFCT food group of the database (Food_category); other foods are "Purchased foods"; recipes are "Recipes" or, optionally, split into their ingredients\' groups.')),
    h('section', { class: 'card' },
      h('h2', null, 'References'),
      h('ol', { class: 'refs' }, REFERENCES.map((r) => h('li', null, r)))));
}

function row(...cells) {
  return h('tr', null, cells.map((c) => h('td', null, c)));
}
