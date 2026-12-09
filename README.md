# Usual Nutrient Intake Calculator

An offline, single-file application for estimating **usual (long-term) nutrient intake** from dietary recall data. It implements the NCI/NRC–ISU measurement-error approach with gamma or log-normal mixed models, plus a beta-binomial two-part model for episodically consumed nutrients.

**To use it:** open `dist/Usual_Intake_Calculator.html` in any modern browser (Chrome, Edge, Firefox). No installation or internet connection is needed. The data never leaves your computer.

## Study designs

| Design | How the model is built | How each person is predicted |
|---|---|---|
| **One 24-h recall + FFQ** (FFQ converted to a daily intake) | Each person contributes the DR and the FFQ value. The FFQ is used only to estimate the within-person variance; an instrument fixed effect (FFQ vs DR) absorbs any systematic difference. | From the person's 24-h recall value, shrunk towards the group mean. |
| **Repeated 24-h recalls** | All recall days are used (optional recall-sequence effect). | From the mean of the person's recall days, shrunk towards the group mean. |

## What the app does, step by step

1. **Load data.** It reads Excel (.xlsx) or CSV files, and the layout of each table is detected automatically.
   - **Nutrient table** (as in the original R script): `Participant ID`, `Recall` (1 = DR, 2 = FFQ) and one column per nutrient. Nutrient columns are found by name, alias or pattern; you can check and change each match.
   - **Item-level 24-h recall**: `Participant_ID, Sex, Age_Months, DR_ID, Recipe_name, Food code, Quantity (grams), Qty, Unit, …`. Nutrients are calculated from the **Recipe DB** file (`.html` with saved data, `.json` backup, or the Excel export).
     - Foods: per-100 g values × grams.
     - Recipes: from their ingredients, scaled by yield.
     - Quantity + unit: converted to grams through the unit/portion tables.
   - **Item-level FFQ**: `Participant_ID, Qno, Food_Name, Food Category, Frequency_per_day, Quantity, Unit, gram_per_unit, Grams_per_day, …`. Nutrients are calculated from the DB's FFQ category values (per gram) and portions.
   - **Anthropometry** (optional): weight, height, age and sex. These are used for Goldberg and as covariates.
2. **Columns.** Confirm the participant ID, recall/day, food code, grams, unit and nutrient columns.
3. **Data check.** The app shows counts, and issues such as unmatched foods, unknown units, ID collisions and missing anthropometry. It also shows zero intakes per nutrient and the model that will be used.
4. **Model settings.** Per nutrient:
   - **Zeros ≤ 3 %:** zeros are replaced by a tiny value (default mean/1,000,000, as you described). Both the threshold and the rule are configurable.
   - **Zeros > 3 %:** a two-part model is used.
     - Part 1: probability of consumption from a beta-binomial model of consumption days (Joseph et al., 2025), compared with a binomial model by AIC.
     - Part 2: amount on consumption days.
   - **Distribution:** gamma GLMM (log link, exact ML by adaptive Gauss–Hermite quadrature) or log-normal LMM (REML). The app picks the one with the lower AIC on the original scale, or you choose.
     - Normality (Shapiro–Wilk, skewness, Q–Q plots) is reported for reference.
   - **Prediction:** NRC/ISU shrinkage `S = √(σ²b / (σ²b + σ²w/n))` (default) or BLUP, then back-transformation.
   - A **"Replicate the R script"** preset reproduces the attached script's choices exactly.
5. **Results.** For every nutrient, the app explains in plain words how the calculation was done. It also shows:
   - assumption checks with verdicts (normality of person effects, constant within-person variance, enough repeats, FFQ/DR agreement, independence of probability and amount in two-part models, beta-binomial goodness of fit);
   - distribution plots and model details;
   - a table of individual usual intakes.
6. **Adjustments & outliers.**
   - Fixed additions, e.g. the breast-milk contribution from the R script, with conditions written in a small formula language.
   - Outlier/plausibility flagging. **Goldberg** (as in the R script) is preset. You can add IQR, ±k SD, MAD, percentiles, fixed ranges, or **your own formula**; each method has a reference field and can be saved to "my rules".
   - Subgroups (default < 30 / 30+ months) and EAR cut-point prevalence.
7. **Food groups.** Nutrient intake by **IFCT food group**. Anything that is not an IFCT food is classified as **Purchased foods** or **Recipes**. Recipes can be kept whole or disaggregated into their ingredients' groups.
8. **Export.**
   - An Excel workbook: README, settings, model results, calculation steps, assumption checks, overall/subgroup/non-outlier sheets, details, distribution summaries, food groups, item-level nutrients, data issues and references.
   - A printable methods & results report.
   - CSV, and a project file to save or reload your settings.

Click **Demo data** to try the whole flow with simulated data (one recall + FFQ, with anthropometry).

## Validation

The statistical engine is pure JavaScript; there are no external libraries. It was checked against R:

| Component | Reference | Agreement |
|---|---|---|
| Shapiro–Wilk | `shapiro.test` | identical |
| Log-normal LMM (REML) | `lme4::lmer` | β, σ²b, σ²w and REML criterion identical |
| Gamma GLMM (Laplace) | `glmmTMB` | β 3.032797, σ²b 0.22847, shape 1.57136, logLik −1313.909 identical |
| Beta-binomial | `optim` on the exact likelihood | identical |
| Original R script on the same data | `Usual_Intake_Calculation_Gamma_model.r` (via the R preset) | relative difference < 2 × 10⁻⁶ |

Note: `lme4::glmer(family = Gamma)` gives a biased between-person variance for gamma models. The app uses exact ML instead, matching glmmTMB.

Scripts are in `validation/`. Run `npm test` first: it writes `validation/combined.csv`, which is used by `validation/r_script_replication.R` and `validation/compare_with_r.mjs`.

## Development

```bash
npm install
```

```bash
npm test
```

```bash
npm run build
```

The build bundles `src/` into the single file `dist/Usual_Intake_Calculator.html`.

Source layout:

- `src/stats`: special functions, optimisers, LMM, gamma GLMM, beta-binomial, descriptive statistics and tests.
- `src/io`: xlsx/zip/csv reading and writing.
- `src/core`: ingestion, Recipe DB, nutrient detection, the usual-intake model, outliers, the formula language and analysis.
- `src/ui`: the interface.
