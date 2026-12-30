// Synthetic demo data in the two item-level layouts (24-h recall items and FFQ items)
// plus anthropometry. Values are simulated; they are NOT real participants.

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function makeDemo({ n = 160, seed = 20261209, extraRecallShare = 0 } = {}) {
  const r = rng(seed);
  const norm = () => Math.sqrt(-2 * Math.log(r() || 1e-12)) * Math.cos(2 * Math.PI * r());
  const lognorm = (m, s) => m * Math.exp(s * norm() - (s * s) / 2);
  const dr = [], ffq = [], anthro = [];
  const menu = [
    // [code, recipe/food name, unit, typical qty, prob]
    ['R0001', 'Toor dal', 'Bowl', 0.5, 0.7],
    ['R0003', 'Vegetable khichdi', 'Bowl', 0.6, 0.55],
    ['R0004', 'Roti / chapati', 'Numbers', 1.5, 0.75],
    ['R0005', 'Sweet milk dalia', 'Bowl', 0.4, 0.35],
    ['R0006', 'Palak dal', 'Bowl', 0.4, 0.3],
    ['THR001', 'Panjiri (THR)', 'Packets', 0.5, 0.2],
    ['P001', 'Glucose biscuits (packet)', 'Packets', 1, 0.3],
    ['P003', 'Mango fruit drink', 'Glass', 0.7, 0.15],
  ];
  const foodsByGram = [
    ['L001', 'Milk, whole, cow', 150, 0.45],
    ['E001', 'Banana, ripe', 60, 0.35],
    ['M001', 'Egg, hen, whole', 45, 0.08],
    ['A001', 'Rice, raw, milled', 40, 0.6],
  ];
  const meals = ['Breakfast', 'Mid-morning', 'Lunch', 'Evening snack', 'Dinner'];
  for (let i = 1; i <= n; i++) {
    const id = `CG${String(i).padStart(4, '0')}`;
    const sex = r() < 0.5 ? 'Male' : 'Female';
    const ageM = 24 + Math.floor(r() * 12);
    const appetite = (Math.exp(0.35 * norm())) * 1.7; // toddlers eating about 800 to 900 kcal a day from food
    const likesMilk = r() < 0.75;
    const nRecalls = r() < extraRecallShare ? 2 : 1;
    let index = 0;
    for (let d = 1; d <= nRecalls; d++) {
      const drId = `${id}_DR${d}`;
      for (const [code, name, unit, q, p] of menu) {
        if (r() > p) continue;
        const qty = Math.max(0.25, Math.round(lognorm(q * appetite, 0.4) * 4) / 4);
        dr.push({
          Participant_ID: id, Sex: sex, Age_Months: ageM, index: ++index, DR_ID: drId,
          Time_of_the_meal: `${7 + Math.floor(r() * 13)}:00`, Meal_type: meals[Math.floor(r() * meals.length)], Prepared_for: 'Child',
          Recipe_category: '', Recipe_name: name, Other_recipe: '', 'Food code': code, 'Quantity (grams)': null, Qty: qty, Unit: unit, Cost: null, Ingredients: '',
        });
      }
      for (const [code, name, g, p] of foodsByGram) {
        const prob = code === 'L001' ? (likesMilk ? 0.8 : 0.1) : p;
        if (r() > prob) continue;
        dr.push({
          Participant_ID: id, Sex: sex, Age_Months: ageM, index: ++index, DR_ID: drId,
          Time_of_the_meal: `${7 + Math.floor(r() * 13)}:00`, Meal_type: meals[Math.floor(r() * meals.length)], Prepared_for: 'Child',
          Recipe_category: '', Recipe_name: name, Other_recipe: '', 'Food code': code, 'Quantity (grams)': Math.round(lognorm(g * appetite, 0.35)), Qty: null, Unit: 'Grams', Cost: null, Ingredients: '',
        });
      }
      if (r() < 0.04) {
        dr.push({
          Participant_ID: id, Sex: sex, Age_Months: ageM, index: ++index, DR_ID: drId, Time_of_the_meal: '16:00', Meal_type: 'Evening snack', Prepared_for: 'Family',
          Recipe_category: '', Recipe_name: 'Other', Other_recipe: 'Litti chokha', 'Food code': '', 'Quantity (grams)': null, Qty: 1, Unit: 'Numbers', Cost: null, Ingredients: 'atta, sattu, potato',
        });
      }
    }
    // FFQ (converted to grams per day) — categories with nutrient values in the sample database
    const ffqItems = [
      ['29.6', 'Cereals_and_grains', 'cereals_and_grains', 'Bowl', 1.2, 'Daily'],
      ['29.5', 'Pulses_and_legumes', 'pulses_and_legumes', 'Bowl', 0.6, 'Daily'],
      ['29.1', 'Milk_and_products', 'milk_and_products', 'Glass', likesMilk ? 1 : 0, likesMilk ? 'Daily' : 'Never'],
      ['21', 'Chips', 'chips', 'Packets', 0.5, r() < 0.5 ? 'Twice a week' : 'Once a week'],
    ];
    const per = { Daily: 1, 'Alternate Day': 0.5, 'Twice a week': 2 / 7, 'Once a week': 1 / 7, Never: 0 };
    const gpu = { Bowl: { 'Cereals_and_grains': 66.667, 'Pulses_and_legumes': 66.667, 'Milk_and_products': 200 }, Glass: { 'Milk_and_products': 120 }, Packets: { Chips: 19.5 } };
    for (const [qno, nm, cat, unit, q, freq] of ffqItems) {
      const qty = q === 0 ? 0 : Math.max(0.25, Math.round(lognorm(q * appetite, 0.3) * 4) / 4);
      const g = (gpu[unit] || {})[nm] ?? null;
      const fpd = per[freq];
      ffq.push({
        Participant_ID: id, Sex: sex, Age_Months: ageM, DOS: '2026-03-01', Qno: qno, Food_Name: nm, 'Food Category': cat,
        Response: freq === 'Never' ? 'No' : 'Yes', Frequency_raw: freq, Quantity: qty, Unit: unit, Frequency: freq,
        Frequency_per_day: fpd, Not_consumed: freq === 'Never' ? 1 : 0, gram_per_unit: g,
        Grams_per_day: g === null ? null : Math.round(fpd * qty * g * 100) / 100,
      });
    }
    const wt = Math.round((12.2 + (ageM - 24) * 0.17 + 1.3 * norm()) * 10) / 10;
    const ht = Math.round((86 + (ageM - 24) * 0.7 + 3.4 * norm()) * 10) / 10;
    anthro.push({
      'Participant ID': id, Gender1: sex, WEIGHT_KG: wt, LENGTH_CM: ht, Age_in_months: ageM, days: Math.round(ageM * 30.4375),
      WHZ: Math.round((norm() * 1.0 - 0.6) * 100) / 100,
      // from the same draws (no extra random numbers, so the rest of the demo is unchanged)
      WAZ: Math.round(((wt - (12.2 + (ageM - 24) * 0.17)) / 1.3 - 0.9) * 100) / 100,
      HAZ: Math.round(((ht - (86 + (ageM - 24) * 0.7)) / 3.4 - 1.1) * 100) / 100,
    });
  }
  const cols = (arr) => Object.keys(arr[0]);
  return {
    dr: { name: 'Demo_24h_recall_items', columns: cols(dr), records: dr },
    ffq: { name: 'Demo_FFQ_items', columns: cols(ffq), records: ffq },
    anthro: { name: 'Demo_anthropometry', columns: cols(anthro), records: anthro },
  };
}
