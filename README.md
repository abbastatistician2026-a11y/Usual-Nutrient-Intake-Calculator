# Usual Nutrient Intake Calculator

An offline, single-file application for estimating **usual (long-term) nutrient intake** from dietary recall data. It implements the NCI/NRC–ISU measurement-error approach with gamma or log-normal mixed models, plus a beta-binomial two-part model for episodically consumed nutrients.

**To use it:** open `dist/Usual_Intake_Calculator.html` in any modern browser (Chrome, Edge, Firefox). No installation or internet connection is needed. The data never leaves your computer.

## Study designs

| Design | How the model is built | How each person is predicted |
|---|---|---|
| **One 24-h recall + FFQ** (FFQ converted to a daily intake) | Each person contributes the DR and the FFQ value. The FFQ is used only to estimate the within-person variance; an instrument fixed effect (FFQ vs DR) absorbs any systematic difference. | From the person's 24-h recall value, shrunk towards the group mean. |
| **Repeated 24-h recalls** | All recall days are used (optional recall-sequence effect). | From the mean of the person's recall days, shrunk towards the group mean. |

## What the app does, step by step

1. **Load data.** Choose the design, load the Recipe & Nutrient database (needed when files list foods) and drop your Excel/CSV files. The type of every table and its columns (ID, sex, age, recall day, food code, grams, quantity + unit, nutrients …) are **detected automatically** and the data are processed straight away; open "Review columns" on a file only to check or change a match. For a workbook with several sheets, a dialog asks which sheet(s) to import and what each one contains (likely data sheets are pre-ticked). Afterwards each file has a **Sheet** box to switch sheets, and **+ Sheet** adds another sheet of the same workbook. When an FFQ file lists food categories, a **matching window** shows which FFQ nutrient-database category each one was matched to; change any match there (or reopen it with **FFQ matching**).
   *Recall day:* all foods of the same participant and recall day are added up to the daily total. A "day" column that has a different value on almost every row (e.g. a `DR_ID` per food entry) is not used as the recall day, with a note in the data check — otherwise each food would count as its own day.
   *Recall rows used:* for item-level 24-h recalls a window asks which rows go into the calculation, by meal type (or any other column with a few values). Rows such as breastfeeding, medicines and supplements (also vitamins, IFA, ORS, deworming) are left out automatically; tick or untick any value to change it. The rows left out are listed in the data check.
   *Name matching:* FFQ categories and food-group names are compared on their letters (and digits) only — spaces, gaps, underscores, symbols and upper/lower case are ignored, so `Cereals and Grains`, `cereals_and_grains` and `CEREALS-AND-GRAINS` are the same name.
   - **Nutrient table** (as in the original R script): `Participant ID`, `Recall` (1 = DR, 2 = FFQ) and one column per nutrient.
   - **Item-level 24-h recall** and **item-level FFQ**: nutrients are calculated from the database (foods per 100 g × grams; recipes from ingredients; quantity + unit via portions; FFQ categories per gram).
   - **Participant information / anthropometry** (optional): weight, height, age, sex and any other columns.
2. **Data check.** Counts, design checks, each nutrient summarised over participants (mean, SD, median, P25–P75 of every participant's total intake per day; with several recalls, the average of the person's daily totals), the share of zeros **on 24-h recall days** per nutrient and the model that will be used, and every problem found while reading.
3. **Assumptions & models.** For every nutrient a gamma GLMM, a log-normal LMM and (for reference) a normal LMM are fitted and compared with **error metrics**: AIC, ΔAIC, Akaike weight, BIC, Kolmogorov–Smirnov D and p, Anderson–Darling A², Cramér–von Mises W², percentile error, RMSLE and mean bias (all for the single-day distribution implied by each mixed model). Plots: histogram with fitted model densities, PIT Q–Q plot of all models, observed vs model percentiles, and the assumption plots. An **assumption checklist** (✓ / ! / ✕) covers distribution fit, log-normality, person effects, constant within-person variance, number of repeats, estimability of σ²b, FFQ–recall agreement, the consumption model, independence of probability and amount, zero imputation and convergence. You can change the settings or the distribution of a single nutrient, refit, and must **approve** before usual intakes are calculated.
   - Zeros ≤ 3 % of recall days: replaced by mean/1,000,000 (configurable). Zeros > 3 %: two-part model (beta-binomial probability × amount, Joseph et al. 2025). With one recall per person the probability is not identifiable per person and the binomial is used; the app says so.
4. **Usual intake.** Summary table and, per nutrient, the step-by-step calculation with the actual numbers, the distribution of observed vs usual intake, and participant values.
5. **Adjustments & outliers.** Goldberg (as in the R script) and any number of other methods (IQR, ±k SD, MAD, percentiles, ranges or **your own formula with its reference**); fixed additions (e.g. breast milk, off by default); **flexible subgroups** on any participant variable — optional cut points with automatic names such as "Age (months) < 30", renameable, optionally by sex; EAR cut-point prevalence.
6. **Food groups.** Recall items are grouped by IFCT food group (other foods = Purchased foods; recipes = Recipes or split into ingredient groups); FFQ food groups are matched to the same groups automatically and shown in a **matching window** where every match can be edited. The **major source groups** (fewest groups giving ≥ 80 % of intake) are pre-selected; you can change the selection and calculate food-group usual intake with the same model.
   - **Harmonised groups (FFQ ↔ 24-h recall scheme)** — the default when an FFQ is loaded. FFQ rows are classified by ordered keyword rules on the question text (first rule whose keyword is inside the lower-cased text wins → FFQ category → harmonised group; the preset follows the `harmonize_ffq` rules, including the "sweets" target, except that the sweet-milk-dalia (THR Foods) and beverages/milkshakes (Purchased from outside) rules are tried before the milk rule). 24-h recall rows are classified by their `Food_Group` column (or the database IFCT group) through a name map (preset = `harmonize_dr`; letters-only comparison). Everything — rules, keywords, rule order, per-question overrides, recall-group map, extra groups — is editable in the **Harmonised food groups** window.
   - **FFQ vs 24-h recall by food group**: diverging bar chart of the mean FFQ − DR difference per group (participants with both instruments; DR averaged over the person's recalls) with 95% CIs, in g/day of food or any nutrient, for the groups you tick. Download as PNG or CSV.
   - Usual intake can be calculated for any single group ("only" link) and for **Food amount (g)** as well as nutrients.
7. **Export.** An eight-sheet Excel workbook:
   1. `Usual_Intake` – Participant ID, age, sex, anthropometry, usual intakes, an **Outlier** column and one flag column per method;
   2. `FoodGroup_Usual_Intake` – usual intake from each selected food group;
   3. `DR_Items_Nutrients` – the 24-h recall data as imported with item-wise nutrients and a **Counted** column (repeated DR_ID rows say "No — same DR_ID as row n");
   4. `DR_Items_Per_Participant` – one row per recipe / food eaten (the first row of each DR_ID), sorted by participant and recall day, with grams and nutrients;
   5. `DR_Ingredients` – every recipe eaten split into its ingredients from the recipe database, with each ingredient's raw grams and nutrients (single foods as one row; the rows add up to the recipe);
   6. `DR_Per_Participant` – recall nutrients, one row per participant;
   7. `FFQ_Items_Nutrients` – the FFQ data as imported with food-group-wise nutrients;
   8. `FFQ_Per_Participant` – FFQ nutrients, one row per participant;

   plus, optionally, a `Model_Summary` sheet and a `Plots` sheet with the figures of the nutrients you choose. Also a printable methods & results report, CSV and a project file.

Click **Load demo data** to try the whole flow with simulated data.

## Quick start

Load your files (or the demo), then press **Calculate and show dashboard**. It uses the recommended settings; "Review the models" on the dashboard opens the assumptions.

## Recipe written on several rows (DR_ID)

When the recall repeats a recipe on several rows that share one **DR_ID** (for example one row per ingredient), the rows of a participant with the same DR_ID are one recipe: **only the first row is counted**, as in the THR data check app, so its nutrients are not added twice. The app recognises such a column by itself (rows sharing the value have the same recipe name / code); a DR_ID that numbers a whole recall day (different foods) is still used as the recall day. Change it under *Review columns → Recipe entry ID (DR_ID)*. The data check lists how many rows were not counted again.

## Dashboard

**Dashboard** (step 7) is one screen for showing the results. It works as soon as the data are loaded (24-h recall and FFQ values) and adds **usual intake** once the models are approved.

- Cards for the chosen nutrients: mean ± SD, median (Q1, Q3), density curves, and a table by group.
- **Group by** sex, age (your own cut points) or any participant column; **Show only** one category.
- **Food groups** tab: amount or any nutrient from each food group, by group; recipes can be split into ingredients.
- **All together** (under *Values*): 24-h recall, FFQ and usual intake drawn on one density plot per nutrient, with n, mean ± SD and median for each.
- **Click a tail** of any density curve to list the participants beyond that point (≥ the clicked value right of the median, ≤ it left of the median), with their recall, FFQ and usual values. Click a participant to open their **24-h recall vs FFQ** window, as in the THR data check app: every recall row (meal, food, food group, quantity, unit, grams, nutrient) with the total per day, every FFQ item (frequency, quantity, unit, g/day, nutrient) with the total, sex, age, weight and z-scores, and **Prev / Next** through the list.
- **Energy requirement line:** on the energy plots a dashed red line marks the average requirement (83 kcal/kg/day × each child's weight, averaged), and the card gives the % of participants below and at or above **their own** requirement.
- **Energy & z-scores** tab (when the anthropometry file has z-scores, e.g. WHZ, WAZ, HAZ, BAZ): energy (kcal/day or kcal/kg/day) against the chosen z-score, with the requirement line, lines at z = −2 and +2, and a table of % below / at or above the requirement by z-score band. Click a point to open that participant.
- **Food groups → Values from: Usual intake (DR + FFQ model):** usual intake of grams or any nutrient from each food group, per participant, with the same measurement-error model (the FFQ, or a second recall, as the repeat). Groups that nobody eats on two occasions are listed as not estimated, with the reason; download per-participant values as CSV.
- **Present** (full screen), **Download page** (one HTML file with summaries and charts, no participant rows), CSV, Print / PDF.

**Several dashboards:** press **+ New dashboard** to make another one (a copy of the current one), change what it shows and type over its title. Their settings are remembered; the data are not.

**Energy gap:** pick **Energy gap (kcal)** next to the nutrients. Gap = energy required − intake, with energy required = 83 kcal × body weight (kg) per day (changeable; ICMR-NIN 2020 figure for children aged 1–3 years). A positive gap means intake is below the requirement. Breast milk counts only if it is added under Adjustments. The Excel export adds *Energy required* and *Energy gap* beside the usual intakes; participants without a weight are left blank.

## Statistical methods document

`docs/Statistical_Methods.pdf` (and `.html`) briefly explains every method with its formulae. The same text is in the app under **Methods & help**. Rebuild with `npm run docs`.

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
- `src/core/foodgroups.js`, `src/core/export6.js`: food-group usual intake and the six-sheet workbook.
- `src/stats/gof.js`: model-comparison error metrics.
- `src/docs/methods.js`: the methods document (used by the app and `scripts/build-docs.mjs`).
- `src/ui`: the interface; `assets/logo.svg`: the logo.

## Check on simulated data

`npm run recovery` simulates 20 data sets of 400 people with a known true usual intake and compares the app's estimates with it (percent difference):

| Case | Mean | SD | 10th | 50th | 90th |
|---|---|---|---|---|---|
| Repeated recalls, gamma, 2 days | −0.1 | −6.7 | +1.1 | +1.7 | −2.8 |
| Repeated recalls, log-normal, 2 days | −0.4 | −3.3 | +1.3 | −0.7 | −0.5 |
| Recall + FFQ (FFQ 30% higher), gamma | +0.3 | −8.5 | +1.2 | +2.9 | −3.1 |
| Recall + FFQ (FFQ 30% higher), log-normal | +0.3 | −4.1 | +2.4 | +0.3 | −0.7 |
| Episodic food, two-part, 3 days | −0.3 | −18.6 | +30.6 | +1.2 | −7.3 |

For comparison, the plain average of each person's days is 16 to 29% too high at the 90th percentile in the same cases.

**Limitation:** for foods eaten only on some days, the low percentiles read too high when there are few recall days (10th percentile +43% with 2 days, +31% with 3, +14% with 6, +11% with 12). The app now warns about this. Simulated data follow the model's own assumptions, so real data will differ more.
