import test from "node:test";
import assert from "node:assert/strict";
import {
  allocateMealSlots,
  computeRemaining,
  filterCandidateFoods,
  foodMatchesDiet,
  mealSlotsForHour,
  normaliseAllergies,
  suggestRestOfToday,
  validateSuggestionItems
} from "../src/lib/adaptiveMeals.js";

// Fixture foods mirror the Phase 1 seed values (curated estimates).
function food(name, { aliases = [], category = "test", diet = ["veg", "vegan"], allergens = [], kcal, protein, carbs, fat, fibre, portion = 100, portionLabel = "1 serving" }) {
  return {
    id: name.toLowerCase().replace(/\s+/g, "-"),
    name,
    aliases,
    category,
    diet_flags: diet,
    allergen_tags: allergens,
    kcal_per_100g: kcal,
    protein_g_per_100g: protein,
    carbs_g_per_100g: carbs,
    fat_g_per_100g: fat,
    fibre_g_per_100g: fibre,
    portion_label: portionLabel,
    portion_grams: portion
  };
}

const FOODS = [
  food("Idli", { aliases: ["idly"], category: "breakfast", kcal: 155, protein: 4, carbs: 32, fat: 0.5, fibre: 1.5, portion: 40, portionLabel: "1 idli" }),
  food("Sambar", { category: "dal & curry", kcal: 65, protein: 3, carbs: 9, fat: 1.8, fibre: 2.5, portion: 200, portionLabel: "1 cup" }),
  food("Paneer", { category: "dairy & protein", diet: ["veg"], allergens: ["milk"], kcal: 265, protein: 18, carbs: 3.6, fat: 20, fibre: 0 }),
  food("Tofu", { category: "dairy & protein", allergens: ["soy"], kcal: 76, protein: 8, carbs: 1.9, fat: 4.8, fibre: 0.3 }),
  food("Soya chunks dry", { aliases: ["soya chunks"], category: "dairy & protein", allergens: ["soy"], kcal: 345, protein: 52, carbs: 33, fat: 0.5, fibre: 13, portion: 50 }),
  food("Greek yogurt", { category: "dairy & protein", diet: ["veg"], allergens: ["milk"], kcal: 97, protein: 9, carbs: 3.6, fat: 5, fibre: 0, portion: 170 }),
  food("Egg whole", { aliases: ["egg"], category: "egg & meat", diet: ["egg"], allergens: ["egg"], kcal: 155, protein: 13, carbs: 1.1, fat: 11, fibre: 0, portion: 50 }),
  food("Chicken breast cooked", { aliases: ["chicken breast"], category: "egg & meat", diet: ["non_veg"], kcal: 165, protein: 31, carbs: 0, fat: 3.6, fibre: 0, portion: 150 }),
  food("Fish cooked", { category: "egg & meat", diet: ["non_veg"], allergens: ["fish"], kcal: 150, protein: 24, carbs: 0, fat: 5.5, fibre: 0, portion: 150 }),
  food("Roti", { aliases: ["chapati"], category: "bread", allergens: ["gluten"], kcal: 297, protein: 9, carbs: 55, fat: 3.5, fibre: 8, portion: 40 }),
  food("Rice cooked", { aliases: ["white rice"], category: "grains", kcal: 130, protein: 2.7, carbs: 28, fat: 0.3, fibre: 0.4, portion: 180 }),
  food("Dal tadka", { aliases: ["dal fry", "toor dal"], category: "dal & curry", diet: ["veg"], allergens: ["milk"], kcal: 115, protein: 6, carbs: 14, fat: 4, fibre: 4, portion: 180 }),
  food("Chole", { aliases: ["chickpea curry"], category: "dal & curry", kcal: 150, protein: 7, carbs: 20, fat: 4.8, fibre: 6, portion: 180 }),
  food("Salad mixed", { aliases: ["salad"], category: "vegetable", kcal: 20, protein: 1, carbs: 3.5, fat: 0.2, fibre: 1.5, portion: 150 }),
  food("Sprouts", { category: "legumes", kcal: 105, protein: 7, carbs: 17, fat: 0.8, fibre: 5 }),
  food("Banana", { category: "fruit", kcal: 89, protein: 1.1, carbs: 23, fat: 0.3, fibre: 2.6, portion: 118 }),
  food("Peanuts roasted", { aliases: ["peanuts"], category: "nuts & fats", allergens: ["peanut"], kcal: 567, protein: 26, carbs: 16, fat: 49, fibre: 8.5, portion: 30 }),
  food("Whey protein", { aliases: ["whey"], category: "supplement", diet: ["veg"], allergens: ["milk"], kcal: 380, protein: 76, carbs: 8, fat: 5, fibre: 1, portion: 33 }),
  food("Sugar", { category: "sweetener", kcal: 387, protein: 0, carbs: 100, fat: 0, fibre: 0, portion: 4 })
];

const TARGETS = { kcal: 2200, protein_g: 150, carbs_g: 250, fat_g: 65, fibre_g: 31 };

test("remaining macros subtract database items and legacy meals exactly once", () => {
  const remaining = computeRemaining({
    targets: TARGETS,
    items: [{ kcal: 310, protein_g: 8, carbs_g: 64, fat_g: 1, fibre_g: 3 }], // 200g idli
    legacyMeals: [{ calories: 500, protein: 30, carbs: 50, fats: 15, fiber: 5 }]
  });
  assert.equal(remaining.consumed.kcal, 810);
  assert.equal(remaining.remaining.kcal, 1390);
  assert.equal(remaining.remaining.protein_g, 112);
  assert.equal(remaining.toGo.fibre_g, 23);
  assert.equal(remaining.hasTargets, true);
  assert.equal(remaining.overKcal, false);
});

test("over-target intake gives negative remaining, zero toGo and overBy", () => {
  const remaining = computeRemaining({
    targets: TARGETS,
    items: [{ kcal: 2600, protein_g: 100, carbs_g: 300, fat_g: 90, fibre_g: 20 }]
  });
  assert.equal(remaining.remaining.kcal, -400);
  assert.equal(remaining.toGo.kcal, 0);
  assert.equal(remaining.overBy.kcal, 400);
  assert.equal(remaining.overKcal, true);
  assert.equal(remaining.proteinShortBy, 50);
});

test("missing targets are reported, never treated as zero", () => {
  const remaining = computeRemaining({ targets: null, items: [{ kcal: 100, protein_g: 5 }] });
  assert.equal(remaining.hasTargets, false);
  assert.equal(remaining.remaining.kcal, null);
  assert.deepEqual(remaining.missingTargets, ["kcal", "protein_g", "carbs_g", "fat_g", "fibre_g"]);

  const partial = computeRemaining({ targets: { kcal: 2000, protein_g: 140 }, items: [] });
  assert.equal(partial.hasTargets, true);
  assert.equal(partial.remaining.carbs_g, null);
  assert.deepEqual(partial.missingTargets, ["carbs_g", "fat_g", "fibre_g"]);
});

test("meal slot allocation sums back to the remaining totals", () => {
  const slots = allocateMealSlots(
    { kcal: 1390, protein_g: 112, carbs_g: 136, fat_g: 49, fibre_g: 23 },
    mealSlotsForHour(9)
  );
  assert.deepEqual(slots.map(slot => slot.name), ["Breakfast", "Lunch", "Snack", "Dinner"]);
  for (const key of ["kcal", "protein_g", "carbs_g", "fat_g", "fibre_g"]) {
    const sum = slots.reduce((total, slot) => total + slot.target[key], 0);
    assert.ok(Math.abs(sum - { kcal: 1390, protein_g: 112, carbs_g: 136, fat_g: 49, fibre_g: 23 }[key]) < 0.2, key);
  }
  assert.deepEqual(mealSlotsForHour(20).map(slot => slot.name), ["Dinner"]);
  assert.deepEqual(mealSlotsForHour(16).map(slot => slot.name), ["Snack", "Dinner"]);
});

test("diet filtering respects veg, vegan, eggetarian and non-veg", () => {
  const byName = Object.fromEntries(FOODS.map(item => [item.name, item]));
  assert.equal(foodMatchesDiet(byName.Paneer, "VEG"), true);
  assert.equal(foodMatchesDiet(byName.Paneer, "VEGAN"), false);
  assert.equal(foodMatchesDiet(byName.Tofu, "VEGAN"), true);
  assert.equal(foodMatchesDiet(byName["Egg whole"], "VEG"), false);
  assert.equal(foodMatchesDiet(byName["Egg whole"], "EGGETARIAN"), true);
  assert.equal(foodMatchesDiet(byName["Chicken breast cooked"], "EGGETARIAN"), false);
  assert.equal(foodMatchesDiet(byName["Chicken breast cooked"], "NON_VEG"), true);
  // Unlabelled food is never assumed vegetarian.
  assert.equal(foodMatchesDiet({ name: "Mystery", diet_flags: [] }, "VEG"), false);
});

test("allergy normalisation maps plain words to allergen tags", () => {
  assert.deepEqual(normaliseAllergies("dairy, peanuts and wheat"), ["milk", "peanut", "gluten"]);
  assert.deepEqual(normaliseAllergies(["Soy", "egg"]), ["soy", "egg"]);
  assert.deepEqual(normaliseAllergies(""), []);
  assert.deepEqual(normaliseAllergies(null), []);
});

test("candidate filtering excludes allergens, wrong diet and raw ingredients", () => {
  const candidates = filterCandidateFoods(FOODS, { dietaryPreference: "VEG", allergies: ["milk", "peanut"] });
  const names = candidates.map(item => item.name);
  assert.ok(!names.includes("Paneer")); // milk
  assert.ok(!names.includes("Peanuts roasted")); // peanut
  assert.ok(!names.includes("Egg whole")); // not veg
  assert.ok(!names.includes("Chicken breast cooked"));
  assert.ok(!names.includes("Sugar")); // sweetener, never a meal suggestion
  assert.ok(names.includes("Tofu"));
});

test("idli swap: after 200g idli, rest-of-day suggestions close the protein gap", () => {
  // Blueprint example: plan expected something else, user logged 200g idli.
  const remaining = computeRemaining({
    targets: TARGETS,
    items: [{ name: "Idli", kcal: 310, protein_g: 8, carbs_g: 64, fat_g: 1, fibre_g: 3 }]
  });
  const result = suggestRestOfToday({
    foods: FOODS,
    remaining,
    dietaryPreference: "NON_VEG",
    hour: 9,
    eatenNames: ["Idli"]
  });
  assert.equal(result.status, "ok");
  assert.ok(result.meals.length >= 3);
  const items = result.meals.flatMap(meal => meal.items);
  assert.ok(items.length >= 4);
  for (const item of items) {
    assert.ok(item.quantity_g >= 10 && item.quantity_g <= 600, `${item.name} ${item.quantity_g}g`);
    assert.ok(item.reason.length > 10);
    assert.ok(item.macros.kcal > 0);
  }
  // Protein-first: suggestions cover a large share of the 142g still needed
  // without blowing the remaining calories by much.
  assert.ok(result.totals.protein_g >= 90, `protein ${result.totals.protein_g}`);
  assert.ok(result.totals.kcal <= remaining.toGo.kcal * 1.1, `kcal ${result.totals.kcal} vs ${remaining.toGo.kcal}`);
  // Variety: no food repeated across the day.
  const names = items.map(item => item.name);
  assert.equal(new Set(names).size, names.length);
});

test("suggestions never violate diet or allergies", () => {
  const remaining = computeRemaining({ targets: TARGETS, items: [] });
  const result = suggestRestOfToday({
    foods: FOODS,
    remaining,
    dietaryPreference: "VEGAN",
    allergies: ["soy", "peanut", "gluten"],
    hour: 12
  });
  const items = result.meals.flatMap(meal => meal.items);
  assert.ok(items.length > 0);
  for (const item of items) {
    assert.ok(item.food.diet_flags.includes("vegan"), item.name);
    assert.ok(!item.food.allergen_tags.some(tag => ["soy", "peanut", "gluten"].includes(tag)), item.name);
  }
  assert.deepEqual(
    validateSuggestionItems(items, { foods: FOODS, dietaryPreference: "VEGAN", allergies: ["soy", "peanut", "gluten"] }),
    []
  );
});

test("over calorie target suggests no meals, only an optional lean protein top-up", () => {
  const remaining = computeRemaining({
    targets: TARGETS,
    items: [{ kcal: 2500, protein_g: 90, carbs_g: 300, fat_g: 80, fibre_g: 25 }]
  });
  const result = suggestRestOfToday({ foods: FOODS, remaining, dietaryPreference: "NON_VEG", hour: 19 });
  assert.equal(result.status, "over_target");
  assert.ok(result.notes[0].includes("over"));
  const items = result.meals.flatMap(meal => meal.items);
  assert.equal(items.length, 1);
  assert.ok(items[0].macros.kcal <= 210);
  assert.ok(items[0].reason.startsWith("Optional"));
});

test("missing targets and on-target days produce explanations, not plans", () => {
  const noTargets = suggestRestOfToday({
    foods: FOODS,
    remaining: computeRemaining({ targets: null, items: [] })
  });
  assert.equal(noTargets.status, "missing_targets");
  assert.equal(noTargets.meals.length, 0);

  const onTarget = suggestRestOfToday({
    foods: FOODS,
    remaining: computeRemaining({
      targets: TARGETS,
      items: [{ kcal: 2180, protein_g: 148, carbs_g: 248, fat_g: 64, fibre_g: 30 }]
    })
  });
  assert.equal(onTarget.status, "on_target");
  assert.equal(onTarget.meals.length, 0);
});

test("seed rotation gives variety while staying deterministic", () => {
  const remaining = computeRemaining({ targets: TARGETS, items: [] });
  const first = suggestRestOfToday({ foods: FOODS, remaining, dietaryPreference: "VEG", hour: 12, seed: 0 });
  const again = suggestRestOfToday({ foods: FOODS, remaining, dietaryPreference: "VEG", hour: 12, seed: 0 });
  assert.deepEqual(
    first.meals.flatMap(meal => meal.items.map(item => item.name)),
    again.meals.flatMap(meal => meal.items.map(item => item.name))
  );
  const rotated = [1, 2, 3].map(seed =>
    suggestRestOfToday({ foods: FOODS, remaining, dietaryPreference: "VEG", hour: 12, seed })
      .meals.flatMap(meal => meal.items.map(item => item.name)).join("|"));
  assert.ok(rotated.some(names => names !== first.meals.flatMap(meal => meal.items.map(item => item.name)).join("|")));
});

test("validateSuggestionItems rejects disallowed foods and silly quantities", () => {
  const problems = validateSuggestionItems(
    [
      { name: "Chicken breast cooked", foodId: "chicken-breast-cooked", quantity_g: 150 },
      { name: "Paneer", foodId: "paneer", quantity_g: 900 }
    ],
    { foods: FOODS, dietaryPreference: "VEG", allergies: [] }
  );
  assert.equal(problems.length, 2);
  assert.ok(problems[0].includes("Chicken"));
  assert.ok(problems[1].includes("10-600"));
});
