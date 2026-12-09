// Statistical methods used in the app — one source for the in-app Help page and for
// docs/Statistical_Methods.html / .pdf (built by scripts/build-docs.mjs).
// Plain HTML strings; formulae use <div class="eq"> blocks.

export const DOC_TITLE = 'Usual Intake Calculator — Statistical methods';

export const SECTIONS = [
  {
    id: 'overview',
    title: '1. What the app estimates',
    html: `
<p><b>Usual intake</b> is a person's long-run average daily intake of a nutrient. A single day of intake (a 24-hour recall, DR) varies around it from day to day, so the distribution of one-day intakes is wider than the distribution of usual intakes. The app separates the two sources of variation with a <b>measurement-error (random-effects) model</b> and then <b>shrinks</b> each person's observed intake towards the group mean in proportion to its unreliability (the NRC/ISU and NCI family of methods).</p>
<p>The workflow is: load and check data → check assumptions and compare models → estimate usual intake → flag outliers and add fixed contributions → food-group intakes → export. Every nutrient is handled separately with the same steps.</p>`,
  },
  {
    id: 'model',
    title: '2. The measurement-error model',
    html: `
<p>For person <i>i</i> on occasion <i>j</i> the intake <i>y<sub>ij</sub></i> is modelled on the log scale as</p>
<div class="eq">log-scale intake = <b>x</b><sub>ij</sub>′β + b<sub>i</sub> + e<sub>ij</sub>, &nbsp;&nbsp; b<sub>i</sub> ~ N(0, σ²<sub>b</sub>), &nbsp; e<sub>ij</sub> with variance σ²<sub>w</sub></div>
<p><i>b<sub>i</sub></i> is the person's deviation from the group (their usual level), σ²<sub>b</sub> is the <b>between-person variance</b> and σ²<sub>w</sub> the <b>within-person (day-to-day) variance</b>. <b>x</b><sub>ij</sub> holds fixed effects: an intercept, and optionally the instrument (FFQ vs DR), the recall sequence (first vs later recall) and participant covariates (numeric ones centred, categorical ones as indicator variables).</p>
<h4>Study designs</h4>
<ul>
<li><b>Repeated 24-h recalls</b> (NCI / NRC–ISU): all recall days enter the model; σ²<sub>w</sub> comes from people with two or more days. At least 50 people with repeats are recommended.</li>
<li><b>One 24-h recall + FFQ converted to a daily intake</b> (as specified for this app): the FFQ value is a second measurement of each person, used <i>only</i> to estimate the variances. Because an FFQ systematically over- or under-reports relative to a recall, an <b>instrument fixed effect</b> (FFQ vs DR) is estimated by default, so that the systematic difference is not counted as day-to-day variance. Each person's usual intake is predicted from their 24-h recall (on the recall scale).</li>
</ul>`,
  },
  {
    id: 'zeros',
    title: '3. Zero intakes and the two-part model',
    html: `
<p>Gamma and log-normal models need strictly positive values. The share of zeros is computed on the <b>24-h recall days</b> (an FFQ converted to a day is an average and is almost never zero).</p>
<ul>
<li><b>No zeros</b> → one-part model.</li>
<li><b>Zeros ≤ threshold (default 3%)</b> → every zero is replaced by a small value and the one-part model is used. Default value: mean of the positive values ÷ 1,000,000 (alternatives: half of the smallest positive value, or a fixed value). The app warns when the imputed value is an extreme value on the log scale (more than 4 SD below the mean of log intake), because it then inflates σ²<sub>w</sub>; the model-comparison table shows its effect on fit.</li>
<li><b>Zeros &gt; threshold</b> → <b>two-part mixture distribution model</b> (Joseph et al. 2025): usual intake = probability of consumption × usual amount on consumption days.</li>
</ul>
<h4>Part 1 — probability of consumption (beta-binomial)</h4>
<p>Let <i>k<sub>i</sub></i> be the number of 24-h recall days with a positive intake out of <i>n<sub>i</sub></i> recall days. With <i>p<sub>i</sub></i> ~ Beta(α, β):</p>
<div class="eq">P(k<sub>i</sub>) = C(n<sub>i</sub>, k<sub>i</sub>) · B(k<sub>i</sub> + α, n<sub>i</sub> − k<sub>i</sub> + β) / B(α, β)</div>
<p>α and β are estimated by maximum likelihood; ρ = 1/(α + β + 1) is the intra-person correlation (over-dispersion). The binomial model (one common <i>p</i>) is fitted as well and the two are compared by AIC; observed and expected numbers of people by <i>k</i> are compared with a χ² goodness-of-fit test. Each person's probability is the posterior (empirical-Bayes) mean</p>
<div class="eq">p̂<sub>i</sub> = (α + k<sub>i</sub>) / (α + β + n<sub>i</sub>)</div>
<p>With only one recall per person the person-to-person variation in <i>p</i> is not identifiable, so everybody receives the observed proportion of consumption days; individual probabilities need repeated recalls on at least part of the sample.</p>
<h4>Part 2 — amount on consumption days</h4>
<p>The positive values are modelled with the gamma or log-normal model of sections 4–5. In the DR + FFQ design the positive FFQ values also enter; as the FFQ averages over consumption and non-consumption days, the FFQ fixed effect absorbs this systematic difference. The model assumes that the amount eaten on consumption days is independent of how often the nutrient is consumed; the app reports the correlation between p̂<sub>i</sub> and the person's mean log amount as a check.</p>`,
  },
  {
    id: 'lognormal',
    title: '4. Log-normal model (linear mixed model on log intake)',
    html: `
<div class="eq">log y<sub>ij</sub> = <b>x</b><sub>ij</sub>′β + b<sub>i</sub> + e<sub>ij</sub>, &nbsp; e<sub>ij</sub> ~ N(0, σ²<sub>w</sub>)</div>
<p>Fitted by <b>REML</b> (as <code>lme4::lmer</code>) through the profiled likelihood in λ = σ²<sub>b</sub>/σ²<sub>w</sub>, maximised with Brent's method; β and σ²<sub>w</sub> have closed forms given λ. For model comparison the maximum-likelihood (ML) log-likelihood is used, converted to the original intake scale with the Jacobian of the log transformation:</p>
<div class="eq">ℓ<sub>y</sub> = ℓ<sub>log y</sub> − Σ log y<sub>ij</sub></div>`,
  },
  {
    id: 'gamma',
    title: '5. Gamma model (generalised linear mixed model, log link)',
    html: `
<div class="eq">y<sub>ij</sub> | b<sub>i</sub> ~ Gamma(shape ν, mean μ<sub>ij</sub>), &nbsp; log μ<sub>ij</sub> = <b>x</b><sub>ij</sub>′β + b<sub>i</sub>, &nbsp; b<sub>i</sub> ~ N(0, σ²<sub>b</sub>)</div>
<p>The gamma distribution handles right skew directly without transforming the data (Joseph et al. 2025). The likelihood integrates over <i>b<sub>i</sub></i> with <b>adaptive Gauss–Hermite quadrature</b> (default 15 nodes; 1 node = Laplace approximation, as glmmTMB) and is maximised by BFGS over (β, log σ<sub>b</sub>, log ν). The within-person variance on the log scale is</p>
<div class="eq">σ²<sub>w</sub> = Var(log y | b) = ψ′(ν) &nbsp;&nbsp; (ψ′ = trigamma function)</div>
<p>Note: <code>lme4::glmer(family = Gamma)</code> uses a pseudo-likelihood for the dispersion and can underestimate σ²<sub>b</sub>; the app's exact ML agrees with glmmTMB.</p>`,
  },
  {
    id: 'selection',
    title: '6. Choosing the distribution: error metrics',
    html: `
<p>For every nutrient three random-effects models are fitted to the same values: <b>gamma</b>, <b>log-normal</b> and <b>normal</b> (the normal model is shown for reference only — it allows negative intakes, and its probability of a negative value is reported). Unless you choose otherwise, the distribution with the lower AIC of gamma and log-normal is used.</p>
<ul>
<li><b>Information criteria</b>: AIC = −2ℓ + 2k and BIC = −2ℓ + k log N on the original scale (ℓ = ML log-likelihood, k = parameters, N = observations); ΔAIC = AIC − min AIC; <b>Akaike weight</b> w<sub>m</sub> = exp(−ΔAIC<sub>m</sub>/2) / Σ exp(−ΔAIC/2), the relative support for each model.</li>
<li><b>Probability integral transform (PIT)</b>: for each observation u<sub>ij</sub> = F(y<sub>ij</sub>), where F is the model's marginal distribution with the person effect integrated out (log-normal: Φ((log y − <b>x</b>′β)/√(σ²<sub>b</sub>+σ²<sub>w</sub>)); gamma: ∫ G(y; ν, e<sup><b>x</b>′β+b</sup>) φ(b; 0, σ²<sub>b</sub>) db by Gauss–Hermite). If the model is right, u is uniform (Dunn &amp; Smyth 1996). Departure from uniformity is measured with the <b>Kolmogorov–Smirnov D</b> = max|F̂<sub>u</sub> − u|, the <b>Anderson–Darling A²</b> = −N − (1/N) Σ (2i−1)[log u<sub>(i)</sub> + log(1 − u<sub>(N+1−i)</sub>)] (sensitive to the tails) and the <b>Cramér–von Mises W²</b> = 1/(12N) + Σ (u<sub>(i)</sub> − (2i−1)/(2N))². Their p-values are approximate because parameters are estimated and repeated measurements of a person are correlated: use them to compare models, not as formal tests.</li>
<li><b>Percentile error</b>: the model's marginal percentiles (P5, P10, P25, P50, P75, P90, P95, obtained by inverting the mixture CDF) are compared with the observed percentiles; the mean absolute percentage error (MAPE) and the root mean squared log error are reported.</li>
<li><b>Mean bias</b>: model-implied mean (log-normal e<sup><b>x</b>′β+(σ²<sub>b</sub>+σ²<sub>w</sub>)/2</sup>, gamma e<sup><b>x</b>′β+σ²<sub>b</sub>/2</sup>) minus the observed mean, in % — shows whether the back-transformation reproduces the average intake.</li>
<li><b>Plots</b>: histogram with each model's implied density; PIT Q–Q plot (normal scores of u against standard normal quantiles — points on the diagonal mean good fit); observed vs model percentiles.</li>
</ul>`,
  },
  {
    id: 'assumptions',
    title: '7. Assumption checks',
    html: `
<table class="doc">
<tr><th>Assumption</th><th>Check</th></tr>
<tr><td>Intakes are skewed</td><td>Skewness g<sub>1</sub> = m<sub>3</sub>/m<sub>2</sub><sup>3/2</sup>, excess kurtosis, Shapiro–Wilk W (Royston 1995, as R <code>shapiro.test</code>) on the original scale, Q–Q plot.</td></tr>
<tr><td>Log intake ≈ normal (log-normal model)</td><td>Skewness and Shapiro–Wilk on log intake; |skewness| &lt; 0.5 is a practical guide because with large N the test rejects tiny departures.</td></tr>
<tr><td>Person effects are normal</td><td>Shapiro–Wilk and Q–Q plot of the predicted b<sub>i</sub> (BLUPs or posterior modes).</td></tr>
<tr><td>Constant within-person variance (log scale)</td><td>Correlation between each person's mean and SD of log intake (people with ≥ 2 values) and scatter plot; a trend means heteroscedasticity (Nusser et al. 1996).</td></tr>
<tr><td>Within-person errors normal (log-normal)</td><td>Shapiro–Wilk of the deviations of log intakes from each person's mean.</td></tr>
<tr><td>Enough replicates</td><td>Number of people with ≥ 2 observations (≥ 50 recommended).</td></tr>
<tr><td>σ²<sub>b</sub> estimable</td><td>σ²<sub>b</sub> &gt; 0 and the variance ratio σ²<sub>w</sub>/σ²<sub>b</sub>; when σ²<sub>b</sub> ≈ 0 every person receives the group mean.</td></tr>
<tr><td>FFQ and recall measure the same thing</td><td>Geometric-mean ratio FFQ/DR and correlation of log values.</td></tr>
<tr><td>Consumption model fits (two-part)</td><td>Binomial vs beta-binomial AIC; χ² of observed vs expected counts of k.</td></tr>
<tr><td>Probability ⟂ amount (two-part)</td><td>Correlation of p̂<sub>i</sub> with the person's mean log amount.</td></tr>
<tr><td>Model fit</td><td>Error metrics of section 6; convergence of the optimiser.</td></tr>
</table>`,
  },
  {
    id: 'prediction',
    title: '8. Predicting each person\'s usual intake',
    html: `
<p>For person <i>i</i>, using their <i>n<sub>i</sub></i> recall values (fixed effects removed):</p>
<ul>
<li><b>Log-normal</b>: z<sub>i</sub> = mean of (log y<sub>ij</sub> − <b>x</b><sub>ij</sub>′β), with Var(z<sub>i</sub> | person) = σ²<sub>w</sub>/n<sub>i</sub>.</li>
<li><b>Gamma</b> (bias-corrected, default): with ȳ*<sub>i</sub> the mean of y<sub>ij</sub>e<sup>−<b>x</b>′β</sup>, z<sub>i</sub> = log ȳ*<sub>i</sub> − [ψ(n<sub>i</sub>ν) − log(n<sub>i</sub>ν)], Var(z<sub>i</sub> | person) = ψ′(n<sub>i</sub>ν). (A mean of n gamma values with shape ν is gamma with shape nν, and E[log] of a gamma variable is below log of its mean by ψ(nν) − log(nν).) The option "as in Joseph et al. 2025" uses z<sub>i</sub> = log ȳ<sub>i</sub> with variance ψ′(ν)/n<sub>i</sub>.</li>
</ul>
<p>The deviation is shrunk towards the group mean:</p>
<div class="eq">ẑ<sub>i</sub> = <b>x</b><sub>ref</sub>′β + S<sub>i</sub> z<sub>i</sub>, &nbsp;&nbsp; S<sub>i</sub> = √( σ²<sub>b</sub> / (σ²<sub>b</sub> + Var(z<sub>i</sub> | person)) ) &nbsp; (NRC/ISU)</div>
<p>The NRC/ISU factor gives the predicted usual intakes the between-person variance σ²<sub>b</sub>, which is what the distribution and the prevalence of inadequacy need. The alternative <b>BLUP</b> factor S<sub>i</sub> = σ²<sub>b</sub>/(σ²<sub>b</sub> + Var) is optimal for individual prediction (e.g. as a regression covariate) but gives too narrow a distribution. <b>x</b><sub>ref</sub> sets the instrument to the 24-h recall and the sequence to the first recall, with the person's own covariates.</p>
<p><b>Back-transformation</b>: gamma — exp(ẑ<sub>i</sub>) is directly the mean (log link); log-normal — exp(ẑ<sub>i</sub> + σ²<sub>w</sub>/2) (default; the person's mean) or exp(ẑ<sub>i</sub>) (the person's median day, as in the original R script). <b>Two-part</b>: usual<sub>i</sub> = p̂<sub>i</sub> × amount<sub>i</sub>.</p>`,
  },
  {
    id: 'foodgroups',
    title: '9. Food-group intake',
    html: `
<p>Each 24-h recall item is given a food group: the IFCT food group of an IFCT food; <b>Purchased foods</b> for foods from another source; <b>Recipes</b> for recipes (or, optionally, recipes are split into their ingredients' IFCT groups using the recipe composition). FFQ items keep their FFQ food groups, which are mapped to these groups (suggested from the names, editable). Contribution of group g to nutrient intake = Σ intake from g / Σ total intake over all recall days. The <b>major source groups</b> are the smallest set of groups, ranked by average contribution, that together provide ≥ 80% of intake (at least three groups with ≥ 5% each when available); you can change the selection.</p>
<p>Usual intake from a food group is estimated with exactly the same model as total intake (zeros rule, two-part model, distribution choice, shrinkage), using the person-day intakes from that group. Because each group is modelled separately and the transformation is non-linear, the group usual intakes do not add up exactly to the usual total intake.</p>`,
  },
  {
    id: 'outliers',
    title: '10. Outliers and fixed additions',
    html: `
<p><b>Goldberg cut-off</b> (Goldberg et al. 1991; Black 2000), as in the original R script: EI:BMR is compared with</p>
<div class="eq">PAL × exp( ± z · S / 100 ), &nbsp;&nbsp; S = √( CV²<sub>EI</sub> + CV²<sub>BMR</sub> + CV²<sub>PAL</sub> )</div>
<p>with PAL = 1.4, z = 1.96, CV<sub>BMR</sub> 8.5% (male) / 8.6% (female), CV<sub>PAL</sub> 17.8% / 19.1%, CV<sub>EI</sub> from the usual energy intakes. BMR: Harris–Benedict form of the R script, or Schofield (1985) weight + height / weight only.</p>
<p>Other methods (each with its reference): Tukey fences Q1 − k·IQR, Q3 + k·IQR; mean ± k SD; modified z-score M<sub>i</sub> = 0.6745 (x<sub>i</sub> − median)/MAD &gt; 3.5 (Iglewicz &amp; Hoaglin 1993); percentile trimming; fixed plausible range; and any <b>custom formula</b> (functions log, exp, sqrt, abs, min, max, ifelse; aggregates mean, sd, median, q, iqr, mad, n, optionally within groups). Methods marked "exclude" define the non-outlier data set.</p>
<p><b>Fixed additions</b> (e.g. the breast-milk contribution by age in the R script) are added to usual intake for participants meeting a condition.</p>
<p><b>Prevalence of inadequacy</b> (EAR cut-point method): % of usual intakes below the EAR; % above the UL for excess. The cut-point method assumes intake and requirement are independent and the requirement distribution is symmetric; it is not appropriate for iron in menstruating women or young children (use the probability approach).</p>`,
  },
  {
    id: 'refs',
    title: 'References',
    html: `
<ol class="refs">
<li>Joseph S, Ghosh S, Swaminathan S, Thomas T. Estimation of habitual intake of infrequently consumed nutrients using the mixture distribution method. Front Nutr 2025;12:1631495. doi:10.3389/fnut.2025.1631495.</li>
<li>Nusser SM, Carriquiry AL, Dodd KW, Fuller WA. A semiparametric transformation approach to estimating usual daily intake distributions. J Am Stat Assoc 1996;91:1440–9.</li>
<li>National Research Council. Nutrient Adequacy: Assessment Using Food Consumption Surveys. National Academy Press; 1986.</li>
<li>Tooze JA, et al. A new statistical method for estimating the usual intake of episodically consumed foods. J Am Diet Assoc 2006;106:1575–87; Tooze JA. Estimating usual intakes from dietary surveys: methodologic challenges, analysis approaches, and recommendations for low- and middle-income countries. 2020.</li>
<li>Dunn PK, Smyth GK. Randomized quantile residuals. J Comput Graph Stat 1996;5:236–44.</li>
<li>Anderson TW, Darling DA. A test of goodness of fit. J Am Stat Assoc 1954;49:765–9.</li>
<li>Royston P. Remark AS R94: A remark on algorithm AS 181: the W-test for normality. Appl Stat 1995;44:547–51.</li>
<li>Bates D, Mächler M, Bolker B, Walker S. Fitting linear mixed-effects models using lme4. J Stat Softw 2015;67(1).</li>
<li>Brooks ME, et al. glmmTMB balances speed and flexibility among packages for zero-inflated generalized linear mixed modeling. R J 2017;9:378–400.</li>
<li>Griffiths DA. Maximum likelihood estimation for the beta-binomial distribution. Biometrics 1973;29:637–48.</li>
<li>Goldberg GR, et al. Critical evaluation of energy intake data using fundamental principles of energy physiology. Eur J Clin Nutr 1991;45:569–81; Black AE. Int J Obes 2000;24:1119–30.</li>
<li>Schofield WN. Predicting basal metabolic rate, new standards and review of previous work. Hum Nutr Clin Nutr 1985;39C:5–41.</li>
<li>Longvah T, et al. Indian Food Composition Tables (IFCT) 2017. National Institute of Nutrition, Hyderabad.</li>
<li>Iglewicz B, Hoaglin DC. How to Detect and Handle Outliers. ASQC; 1993. Tukey JW. Exploratory Data Analysis. 1977.</li>
<li>Institute of Medicine. Dietary Reference Intakes: Applications in Dietary Assessment. National Academy Press; 2000.</li>
</ol>`,
  },
];

export const DOC_CSS = `
.doc-body { font-size: 14px; line-height: 1.6; color: #1e293b; }
.doc-body h2 { font-size: 18px; margin: 26px 0 8px; color: #0b5f59; }
.doc-body h4 { margin: 14px 0 4px; font-size: 14.5px; }
.doc-body .eq { margin: 10px 0; padding: 10px 14px; background: #f1f7f6; border-left: 3px solid #0f766e; border-radius: 6px; font-family: "Cambria Math", "STIX Two Math", Cambria, Georgia, serif; font-size: 15px; overflow-x: auto; }
.doc-body table.doc { border-collapse: collapse; width: 100%; font-size: 13px; margin: 6px 0; }
.doc-body table.doc th, .doc-body table.doc td { border: 1px solid #e2e8f0; padding: 6px 9px; text-align: left; vertical-align: top; }
.doc-body table.doc th { background: #f1f5f9; }
.doc-body code { background: #f1f5f9; padding: 1px 5px; border-radius: 4px; font-size: 12.5px; }
.doc-body ol.refs li { margin-bottom: 4px; font-size: 13px; }
`;
