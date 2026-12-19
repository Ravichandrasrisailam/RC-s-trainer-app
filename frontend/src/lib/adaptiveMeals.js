// Phase 2a adaptive meal engine: remaining macros + deterministic
// "rest of today" suggestions.
//
// Pure functions only — no network, no AI. Every number is calculated from
// the food database per-100 g values via lib/nutrition.js, exactly as the
// blueprint requires ("code calculates, AI interprets"). This module is the
// fallback that must work with AI switched off entirely; a future AI layer
// may propose { food_id, quantity_g } items, but they would still be
// validated and priced by this code (see validateSuggestionItems).

import { macrosForGrams, sumItems } from "./nutrition.js";

export const MACRO_KEYS = ["kcal", "protein_g", "carbs_g", "fat_g", "fibre_g"];

export const MIN_SUGGESTION_GRAMS = 10;
export const MAX_SUGGESTION_GRAMS = 600;

function round1(value) {
  return Math.round(value * 10) / 10;
}

function numberOrNull(value) {
  if (value == null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function per100g(food, key) {
  const value = Number(food?.[`${key}_per_100g`] ?? food?.[`${key}_100g`]);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Normalise a targets object ({ kcal, protein_g, carbs_g, fat_g, fibre_g },
 * as produced by lib/targets.js) so missing/non-positive values become null
 * instead of silently acting as a zero target.
 */
export function normaliseTargets(targets) {
  const normalised = {};
  for (const key of MACRO_KEYS) {
    const value = numberOrNull(targets?.[key]);
    normalised[key] = value != null && value > 0 ? round1(value) : null;
  }
  return normalised;
}

/**
 * Remaining macros for today.
 *
 * `items` are today's meal_log_items rows; `legacyMeals` are today's old
 * meal_logs rows (AI estimates / planned meals logged before the Phase 2a
 * cut-over). Both count exactly once — new writes all go to meal_log_items,
 * so the two lists never contain the same meal.
 *
 * Returns consumed totals, normalised targets, signed `remaining`
 * (negative = over target), `toGo` clamped at zero for planning, `overBy`,
 * and which targets are missing. With no targets at all, remaining/toGo are
 * null per macro and `hasTargets` is false.
 */
export function computeRemaining({ targets, items = [], legacyMeals = [] } = {}) {
  const normalised = normaliseTargets(targets);
  const consumed = sumItems([...(items || []), ...(legacyMeals || [])]);
  const remaining = {};
  const toGo = {};
  const overBy = {};
  const missingTargets = [];
  for (const key of MACRO_KEYS) {
    if (normalised[key] == null) {
      remaining[key] = null;
      toGo[key] = null;
      overBy[key] = 0;
      missingTargets.push(key);
    } else {
      remaining[key] = round1(normalised[key] - consumed[key]);
      toGo[key] = round1(Math.max(0, remaining[key]));
      overBy[key] = round1(Math.max(0, -remaining[key]));
    }
  }
  return {
    consumed,
    targets: normalised,
    remaining,
    toGo,
    overBy,
    missingTargets,
    hasTargets: normalised.kcal != null,
    overKcal: overBy.kcal > 0,
    proteinShortBy: toGo.protein_g ?? 0
  };
}

/**
 * Default meal slots still to come, based on the local hour. Shares are of
 * the remaining macros, not of the whole day.
 */
export function mealSlotsForHour(hour) {
  const h = Number.isFinite(Number(hour)) ? Number(hour) : 12;
  if (h < 10) {
    return [
      { name: "Breakfast", share: 0.25 },
      { name: "Lunch", share: 0.35 },
      { name: "Snack", share: 0.1 },
      { name: "Dinner", share: 0.3 }
    ];
  }
  if (h < 14) {
    return [
      { name: "Lunch", share: 0.45 },
      { name: "Snack", share: 0.15 },
      { name: "Dinner", share: 0.4 }
    ];
  }
  if (h < 18) {
    return [
      { name: "Snack", share: 0.25 },
      { name: "Dinner", share: 0.75 }
    ];
  }
  return [{ name: "Dinner", share: 1 }];
}

/**
 * Split remaining macros across meal slots. Shares are normalised, each
 * slot is rounded to 1 decimal, and the last slot takes the remainder so
 * the allocations always sum back to the remaining totals.
 */
export function allocateMealSlots(toGo, slots) {
  const usable = (Array.isArray(slots) && slots.length > 0 ? slots : [{ name: "Meal", share: 1 }])
    .map(slot => ({ name: slot.name || "Meal", share: Math.max(0, Number(slot.share) || 0) }));
  const totalShare = usable.reduce((sum, slot) => sum + slot.share, 0) || 1;
  const allocated = usable.map(slot => ({ name: slot.name, share: slot.share / totalShare, target: {} }));
  for (const key of MACRO_KEYS) {
    const total = toGo?.[key];
    if (total == null) {
      for (const slot of allocated) slot.target[key] = null;
      continue;
    }
    let assigned = 0;
    allocated.forEach((slot, index) => {
      if (index === allocated.length - 1) {
        slot.target[key] = round1(Math.max(0, total - assigned));
      } else {
        slot.target[key] = round1(total * slot.share);
        assigned += slot.target[key];
      }
    });
  }
  return allocated;
}

// --- Diet and allergy filtering -------------------------------------------

export const DIETARY_PREFERENCES = ["NON_VEG", "VEG", "EGGETARIAN", "VEGAN"];

export function normaliseDietaryPreference(value) {
  const raw = String(value ?? "").trim().toUpperCase().replace(/[\s-]+/g, "_");
  if (["VEG", "VEGETARIAN"].includes(raw)) return "VEG";
  if (["VEGAN"].includes(raw)) return "VEGAN";
  if (["EGGETARIAN", "EGG", "OVO_VEGETARIAN"].includes(raw)) return "EGGETARIAN";
  return "NON_VEG";
}

/**
 * Does a food's diet_flags allow it for this preference?
 * Flags in the seed: veg, vegan, egg, non_veg. A food with no flags is
 * treated as unknown and excluded for VEG/VEGAN/EGGETARIAN (never guess
 * that an unlabelled food is vegetarian).
 */
export function foodMatchesDiet(food, dietaryPreference) {
  const preference = normaliseDietaryPreference(dietaryPreference);
  if (preference === "NON_VEG") return true;
  const flags = (Array.isArray(food?.diet_flags) ? food.diet_flags : [])
    .map(flag => String(flag).toLowerCase());
  if (flags.includes("non_veg")) return false;
  if (preference === "VEGAN") return flags.includes("vegan");
  if (preference === "VEG") return flags.includes("veg") || flags.includes("vegan");
  // EGGETARIAN: vegetarian plus egg.
  return flags.includes("veg") || flags.includes("vegan") || flags.includes("egg");
}

const ALLERGY_SYNONYMS = {
  milk: "milk", dairy: "milk", lactose: "milk", cheese: "milk", paneer: "milk",
  curd: "milk", yogurt: "milk", yoghurt: "milk", whey: "milk",
  egg: "egg", eggs: "egg",
  peanut: "peanut", peanuts: "peanut", groundnut: "peanut", groundnuts: "peanut",
  tree_nut: "tree_nut", "tree nut": "tree_nut", almond: "tree_nut", almonds: "tree_nut",
  cashew: "tree_nut", cashews: "tree_nut", walnut: "tree_nut", walnuts: "tree_nut",
  nut: "tree_nut", nuts: "tree_nut",
  gluten: "gluten", wheat: "gluten",
  soy: "soy", soya: "soy",
  fish: "fish",
  shellfish: "shellfish", prawn: "shellfish", prawns: "shellfish", shrimp: "shellfish",
  sesame: "sesame", til: "sesame"
};

/**
 * Normalise allergies from an array or a free-text string ("milk, peanuts")
 * into the allergen_tags vocabulary used on foods.
 */
export function normaliseAllergies(allergies) {
  const raw = Array.isArray(allergies)
    ? allergies
    : String(allergies ?? "").split(/[,;/]|\band\b/i);
  const tags = new Set();
  for (const entry of raw) {
    const key = String(entry ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
    if (!key) continue;
    tags.add(ALLERGY_SYNONYMS[key] || ALLERGY_SYNONYMS[key.replace(/_/g, " ")] || key);
  }
  return [...tags];
}

export function foodHasAllergen(food, allergyTags) {
  if (!allergyTags?.length) return false;
  const tags = (Array.isArray(food?.allergen_tags) ? food.allergen_tags : [])
    .map(tag => String(tag).toLowerCase());
  return tags.some(tag => allergyTags.includes(tag));
}

// Categories that should never be suggested as a meal component on their
// own (raw ingredients, pure sugar/fat). They stay searchable/loggable.
const EXCLUDED_SUGGESTION_CATEGORIES = new Set(["ingredient", "sweetener"]);

export function filterCandidateFoods(foods, { dietaryPreference, allergies } = {}) {
  const allergyTags = normaliseAllergies(allergies);
  return (Array.isArray(foods) ? foods : []).filter(food =>
    food
    && per100g(food, "kcal") > 0
    && !EXCLUDED_SUGGESTION_CATEGORIES.has(String(food.category || "").toLowerCase())
    // Pure fats (oil/ghee/butter) are ingredients, not a suggested item.
    && !(per100g(food, "fat_g") >= 70 && per100g(food, "protein_g") < 2)
    && foodMatchesDiet(food, dietaryPreference)
    && !foodHasAllergen(food, allergyTags)
  );
}

// --- Suggestion engine -----------------------------------------------------

function clampGrams(grams, food) {
  const rounded = Math.round(grams / 5) * 5;
  return Math.min(maxGramsFor(food), Math.max(MIN_SUGGESTION_GRAMS, rounded));
}

/**
 * Sensible per-food ceiling so the maths never suggests 600 g of rajma or
 * three protein bars: a multiple of the food's usual portion, tighter for
 * supplements/nuts/fruit, never above the 600 g blueprint limit.
 */
function maxGramsFor(food) {
  const portion = Number(food?.portion_grams) > 0 ? Number(food.portion_grams) : 150;
  const category = String(food?.category || "").toLowerCase();
  const multiplier = ["supplement", "drink"].includes(category) ? 1.5
    : ["nuts & fats", "fruit", "dairy & protein"].includes(category) ? 2
    : 2.5;
  return Math.min(450, MAX_SUGGESTION_GRAMS, Math.max(60, Math.round(portion * multiplier / 5) * 5));
}

const CARB_CATEGORY_WEIGHT = {
  grains: 1.3, bread: 1.3, breakfast: 1.15, "rice dish": 1.15,
  legumes: 1, "dal & curry": 0.95, vegetable: 0.8, snack: 0.55,
  fruit: 0.4, drink: 0.25, supplement: 0.3, "nuts & fats": 0.35
};

function proteinScore(food) {
  const category = String(food.category || "").toLowerCase();
  const categoryWeight = category === "supplement" ? 0.5
    : category === "nuts & fats" ? 0.45
    : category === "snack" ? 0.6
    : 1;
  // Diminishing returns past ~15 g protein per 100 kcal so whey/soya-dry do
  // not crowd out ordinary meals.
  return Math.min(proteinDensity(food), 15) * categoryWeight;
}

// Small deterministic hash so "show different ideas" (seed change) rotates
// choices reproducibly instead of using Math.random.
function hashCode(text) {
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) {
    hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

function proteinDensity(food) {
  const kcal = per100g(food, "kcal");
  return kcal > 0 ? (per100g(food, "protein_g") / kcal) * 100 : 0; // g protein / 100 kcal
}

function isProteinFood(food) {
  return per100g(food, "protein_g") >= 8 || proteinDensity(food) >= 6;
}

function isCarbBase(food) {
  return per100g(food, "carbs_g") >= 15 && per100g(food, "kcal") >= 80;
}

function isFibreFood(food) {
  return per100g(food, "fibre_g") >= 2.5 && per100g(food, "kcal") <= 180;
}

/**
 * Rank candidates for a role. Score favours the role's key nutrient, then a
 * seed-based rotation among near-equal foods gives variety between refreshes
 * and between slots, and foods already eaten today / already suggested are
 * pushed down (variety, blueprint section 6).
 */
function rankCandidates(candidates, scoreFn, { seed = 0, slotIndex = 0, avoidNames = new Set() } = {}) {
  return [...candidates]
    .map(food => {
      const base = scoreFn(food);
      const rotation = (hashCode(`${seed}:${slotIndex}:${food.id || food.name}`) % 100) / 100;
      const avoidPenalty = avoidNames.has(String(food.name).toLowerCase()) ? 0.6 : 0;
      return { food, score: base * (0.75 + rotation * 0.5) - avoidPenalty };
    })
    .sort((a, b) => b.score - a.score || String(a.food.name).localeCompare(String(b.food.name)))
    .map(entry => entry.food);
}

function suggestionItem(food, grams, reason) {
  const quantity_g = clampGrams(grams, food);
  return {
    food,
    foodId: food.id ?? null,
    name: food.name,
    quantity_g,
    macros: macrosForGrams(food, quantity_g),
    reason
  };
}

function fmt(value) {
  const number = Math.round(Number(value) || 0);
  return String(number);
}

/**
 * Build deterministic "rest of today" suggestions.
 *
 * Protein first: each slot starts with a protein source sized to cover most
 * of the slot's remaining protein, then a carb base fills the remaining
 * calories/carbs, then a fibre food if fibre is still short and calories
 * allow. Quantities are always 10-600 g. Diet and allergies are filtered
 * before selection and re-checked by validateSuggestionItems.
 *
 * Options: foods, remaining (from computeRemaining), dietaryPreference,
 * allergies, slots (default: mealSlotsForHour(hour)), hour, seed (variety
 * rotation), eatenNames (foods already logged today, deprioritised).
 */
export function suggestRestOfToday({
  foods,
  remaining,
  dietaryPreference,
  allergies,
  slots,
  hour = new Date().getHours(),
  seed = 0,
  eatenNames = []
} = {}) {
  const notes = [];
  if (!remaining?.hasTargets) {
    return {
      status: "missing_targets",
      meals: [],
      totals: sumItems([]),
      notes: ["Set up your profile targets first, then suggestions can be sized to what is left today."]
    };
  }

  const candidates = filterCandidateFoods(foods, { dietaryPreference, allergies });
  if (candidates.length === 0) {
    return {
      status: "no_candidates",
      meals: [],
      totals: sumItems([]),
      notes: ["No foods in the database match your dietary preference and allergies yet."]
    };
  }

  const toGo = remaining.toGo;

  // Over the calorie target: do not pile on a full plan. If protein is
  // still meaningfully short, offer one lean protein item, clearly optional.
  if (toGo.kcal <= 0) {
    notes.push(`You are ${fmt(remaining.overBy.kcal)} kcal over today's target, so no further meals are suggested.`);
    const meals = [];
    if (toGo.protein_g >= 15) {
      const lean = rankCandidates(
        candidates.filter(isProteinFood),
        food => proteinScore(food),
        { seed, avoidNames: new Set(eatenNames.map(name => String(name).toLowerCase())) }
      )[0];
      if (lean) {
        const gramsForProtein = (toGo.protein_g / Math.max(per100g(lean, "protein_g"), 1)) * 100;
        const gramsForKcalCap = (200 / Math.max(per100g(lean, "kcal"), 1)) * 100;
        const item = suggestionItem(
          lean,
          Math.min(gramsForProtein, gramsForKcalCap),
          `Optional: protein is still ${fmt(toGo.protein_g)}g short. This lean option closes much of that gap for about ${fmt(macrosForGrams(lean, clampGrams(Math.min(gramsForProtein, gramsForKcalCap), lean)).kcal)} kcal.`
        );
        meals.push({ slot: "Optional protein top-up", target: null, items: [item], totals: sumItems([item.macros]) });
        notes.push("Logging the top-up will take you further over the calorie target; it is there only if protein matters more today.");
      }
    }
    return { status: "over_target", meals, totals: sumItems(meals.flatMap(meal => meal.items.map(item => item.macros))), notes };
  }

  if (toGo.kcal < 80 && toGo.protein_g < 10) {
    return {
      status: "on_target",
      meals: [],
      totals: sumItems([]),
      notes: ["You are basically on target for today — nothing more needed."]
    };
  }

  const slotTargets = allocateMealSlots(toGo, slots || mealSlotsForHour(hour));
  const avoidNames = new Set(eatenNames.map(name => String(name).toLowerCase()));
  const meals = [];

  slotTargets.forEach((slot, slotIndex) => {
    const target = slot.target;
    if (target.kcal < 40 && (target.protein_g ?? 0) < 5) return;
    const items = [];
    const usedHere = new Set();
    const pickFrom = (pool, scoreFn) => {
      const fresh = pool.filter(food =>
        !usedHere.has(String(food.name).toLowerCase())
        && !avoidNames.has(String(food.name).toLowerCase()));
      const usable = fresh.length > 0
        ? fresh
        : pool.filter(food => !usedHere.has(String(food.name).toLowerCase()));
      return rankCandidates(usable, scoreFn, { seed, slotIndex, avoidNames })[0];
    };

    const slotRemaining = () => {
      const used = sumItems(items.map(item => item.macros));
      const left = {};
      for (const key of MACRO_KEYS) left[key] = target[key] == null ? null : round1(target[key] - used[key]);
      return left;
    };

    // 1) Protein first.
    if ((target.protein_g ?? 0) >= 5) {
      const proteinFood = pickFrom(candidates.filter(isProteinFood), food => proteinScore(food));
      if (proteinFood) {
        const gramsForProtein = ((target.protein_g * 0.85) / Math.max(per100g(proteinFood, "protein_g"), 1)) * 100;
        const gramsForKcal = ((target.kcal * 0.8) / Math.max(per100g(proteinFood, "kcal"), 1)) * 100;
        const item = suggestionItem(
          proteinFood,
          Math.min(gramsForProtein, Math.max(gramsForKcal, MIN_SUGGESTION_GRAMS)),
          `Protein first: about ${fmt(macrosForGrams(proteinFood, clampGrams(Math.min(gramsForProtein, Math.max(gramsForKcal, MIN_SUGGESTION_GRAMS)), proteinFood)).protein_g)}g of the ${fmt(target.protein_g)}g protein planned for ${slot.name.toLowerCase()}.`
        );
        items.push(item);
        usedHere.add(String(proteinFood.name).toLowerCase());
      }
    }

    // 2) Carb base fills remaining calories/carbs.
    let left = slotRemaining();
    if (left.kcal >= 60) {
      const carbFood = pickFrom(candidates.filter(isCarbBase), food => (per100g(food, "carbs_g") + per100g(food, "fibre_g") * 2) * (CARB_CATEGORY_WEIGHT[String(food.category || "").toLowerCase()] ?? 0.85));
      if (carbFood) {
        const gramsForKcal = (left.kcal * 0.85 / Math.max(per100g(carbFood, "kcal"), 1)) * 100;
        const gramsForCarbs = left.carbs_g > 0
          ? (left.carbs_g / Math.max(per100g(carbFood, "carbs_g"), 1)) * 100
          : gramsForKcal;
        const grams = Math.min(gramsForKcal, Math.max(gramsForCarbs, MIN_SUGGESTION_GRAMS));
        const item = suggestionItem(
          carbFood,
          grams,
          `Fills most of the ${fmt(left.kcal)} kcal still planned for ${slot.name.toLowerCase()} with steady carbs.`
        );
        items.push(item);
        usedHere.add(String(carbFood.name).toLowerCase());
      }
    }

    // 3) Fibre / veg if fibre is short and calories allow.
    left = slotRemaining();
    if ((left.fibre_g ?? 0) >= 3 && left.kcal >= 40) {
      const fibreFood = pickFrom(candidates.filter(isFibreFood), food => per100g(food, "fibre_g") * 3 + per100g(food, "protein_g"));
      if (fibreFood) {
        const gramsForFibre = (left.fibre_g / Math.max(per100g(fibreFood, "fibre_g"), 0.5)) * 100;
        const gramsForKcal = (left.kcal / Math.max(per100g(fibreFood, "kcal"), 1)) * 100;
        const item = suggestionItem(
          fibreFood,
          Math.min(gramsForFibre, gramsForKcal),
          `Adds fibre — about ${fmt(left.fibre_g)}g is still planned for ${slot.name.toLowerCase()}.`
        );
        items.push(item);
        usedHere.add(String(fibreFood.name).toLowerCase());
      }
    }

    // 4) Second protein top-up if protein is still well short.
    left = slotRemaining();
    if ((left.protein_g ?? 0) >= 12 && left.kcal >= 50) {
      const topUp = pickFrom(candidates.filter(isProteinFood), food => proteinScore(food));
      if (topUp) {
        const gramsForProtein = (left.protein_g / Math.max(per100g(topUp, "protein_g"), 1)) * 100;
        const gramsForKcal = (left.kcal / Math.max(per100g(topUp, "kcal"), 1)) * 100;
        const item = suggestionItem(
          topUp,
          Math.min(gramsForProtein, gramsForKcal),
          `Tops protein up towards the ${fmt(target.protein_g)}g planned for ${slot.name.toLowerCase()}.`
        );
        items.push(item);
        usedHere.add(String(topUp.name).toLowerCase());
      }
    }

    // 5) Healthy-fat top-up if fat is still well short and calories allow.
    left = slotRemaining();
    if ((left.fat_g ?? 0) >= 10 && left.kcal >= 90) {
      const fatFood = pickFrom(
        candidates.filter(food => per100g(food, "fat_g") >= 15),
        food => per100g(food, "fat_g") + per100g(food, "protein_g")
      );
      if (fatFood) {
        const gramsForFat = (left.fat_g / Math.max(per100g(fatFood, "fat_g"), 1)) * 100;
        const gramsForKcal = (left.kcal / Math.max(per100g(fatFood, "kcal"), 1)) * 100;
        const item = suggestionItem(
          fatFood,
          Math.min(gramsForFat, gramsForKcal),
          `Adds healthy fats — about ${fmt(left.fat_g)}g is still planned for ${slot.name.toLowerCase()}.`
        );
        items.push(item);
        usedHere.add(String(fatFood.name).toLowerCase());
      }
    }

    if (items.length > 0) {
      for (const item of items) avoidNames.add(String(item.name).toLowerCase());
      meals.push({ slot: slot.name, target, items, totals: sumItems(items.map(item => item.macros)) });
    }
  });

  const totals = sumItems(meals.flatMap(meal => meal.items.map(item => item.macros)));
  if (meals.length === 0) {
    notes.push("Nothing sensible fits the macros left today; a small snack you enjoy is fine.");
  }
  return { status: "ok", meals, totals, notes };
}

/**
 * Validate proposed suggestion items (from this engine or a future AI
 * layer) against the candidate rules: food must exist in the allowed pool,
 * quantity 10-600 g, diet and allergies respected. Returns a list of
 * human-readable problems; empty means valid.
 */
export function validateSuggestionItems(items, { foods, dietaryPreference, allergies } = {}) {
  const problems = [];
  const allowed = new Map(
    filterCandidateFoods(foods, { dietaryPreference, allergies })
      .map(food => [String(food.id ?? food.name), food])
  );
  for (const item of Array.isArray(items) ? items : []) {
    const key = String(item?.foodId ?? item?.food_id ?? item?.name ?? "");
    const food = allowed.get(key) || [...allowed.values()].find(candidate => candidate.name === item?.name);
    if (!food) {
      problems.push(`${item?.name || "Unknown food"} is not an allowed food for your diet/allergies.`);
      continue;
    }
    const grams = Number(item?.quantity_g);
    if (!Number.isFinite(grams) || grams < MIN_SUGGESTION_GRAMS || grams > MAX_SUGGESTION_GRAMS) {
      problems.push(`${food.name} quantity must be ${MIN_SUGGESTION_GRAMS}-${MAX_SUGGESTION_GRAMS}g.`);
    }
  }
  return problems;
}
