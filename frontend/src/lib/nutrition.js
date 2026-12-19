// Pure nutrition maths for the food database (Phase 1).
//
// All macro numbers are calculated here from per-100 g food values or from
// snapshotted meal_log_items rows. AI never produces these numbers.

function numberOrZero(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

function round1(value) {
  return Math.round(value * 10) / 10;
}

// Accepts the database column names (kcal_per_100g, protein_g_per_100g, ...)
// and the shorter aliases used in tests/fixtures (kcal_100g, protein_100g).
function per100g(food, ...keys) {
  for (const key of keys) {
    if (food?.[key] != null) return numberOrZero(food[key]);
  }
  return 0;
}

/**
 * Scale a food's per-100 g values to a portion in grams.
 * Returns { kcal, protein_g, carbs_g, fat_g, fibre_g } rounded to 1 decimal.
 */
export function macrosForGrams(food, grams) {
  const quantity = numberOrZero(grams);
  const factor = quantity / 100;
  return {
    kcal: round1(per100g(food, "kcal_per_100g", "kcal_100g", "kcal") * factor),
    protein_g: round1(per100g(food, "protein_g_per_100g", "protein_100g", "protein_g") * factor),
    carbs_g: round1(per100g(food, "carbs_g_per_100g", "carbs_100g", "carbs_g") * factor),
    fat_g: round1(per100g(food, "fat_g_per_100g", "fat_100g", "fat_g") * factor),
    fibre_g: round1(per100g(food, "fibre_g_per_100g", "fibre_100g", "fibre_g", "fiber_g_per_100g", "fiber_100g") * factor)
  };
}

/**
 * Sum snapshotted meal items. Accepts meal_log_items rows
 * (kcal/protein_g/carbs_g/fat_g/fibre_g) and legacy meal_logs-shaped
 * objects (calories/protein/carbs/fats/fiber).
 */
export function sumItems(items) {
  const totals = { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fibre_g: 0 };
  for (const item of Array.isArray(items) ? items : []) {
    totals.kcal += numberOrZero(item?.kcal ?? item?.calories);
    totals.protein_g += numberOrZero(item?.protein_g ?? item?.protein);
    totals.carbs_g += numberOrZero(item?.carbs_g ?? item?.carbs);
    totals.fat_g += numberOrZero(item?.fat_g ?? item?.fats ?? item?.fat);
    totals.fibre_g += numberOrZero(item?.fibre_g ?? item?.fiber ?? item?.fibre);
  }
  return {
    kcal: round1(totals.kcal),
    protein_g: round1(totals.protein_g),
    carbs_g: round1(totals.carbs_g),
    fat_g: round1(totals.fat_g),
    fibre_g: round1(totals.fibre_g)
  };
}

function normaliseText(value) {
  return String(value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * Rank foods for a search query: exact name match first, then name prefix,
 * then alias match (exact/prefix/contains), then name contains.
 * An empty query returns the foods in their given order.
 */
export function searchFoods(foods, query) {
  const list = Array.isArray(foods) ? foods.filter(Boolean) : [];
  const q = normaliseText(query);
  if (!q) return [...list];

  const scored = [];
  for (const food of list) {
    const name = normaliseText(food.name);
    const aliases = (Array.isArray(food.aliases) ? food.aliases : []).map(normaliseText);
    let score = null;
    if (name === q) score = 0;
    else if (name.startsWith(q)) score = 1;
    else if (aliases.some(alias => alias === q || alias.startsWith(q))) score = 2;
    else if (aliases.some(alias => alias.includes(q))) score = 3;
    else if (name.includes(q)) score = 4;
    if (score != null) scored.push({ food, score });
  }
  return scored
    .sort((a, b) => a.score - b.score || normaliseText(a.food.name).localeCompare(normaliseText(b.food.name)))
    .map(entry => entry.food);
}

/**
 * Progress towards a target. `percent` is clamped to 0-100 for bar display;
 * `ratio` keeps the raw consumed/target value so over-target intake is
 * still visible in text. A missing/non-positive target yields nulls.
 */
export function progressPercent(consumed, target) {
  const targetNumber = Number(target);
  if (!Number.isFinite(targetNumber) || targetNumber <= 0) {
    return { percent: null, ratio: null, over: false };
  }
  const ratio = numberOrZero(consumed) / targetNumber;
  return {
    percent: Math.min(100, Math.max(0, Math.round(ratio * 100))),
    ratio,
    over: ratio > 1
  };
}
