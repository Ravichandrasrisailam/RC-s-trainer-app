import test from "node:test";
import assert from "node:assert/strict";
import { macrosForGrams, progressPercent, searchFoods, sumItems } from "../src/lib/nutrition.js";

const idli = {
  name: "Idli",
  aliases: ["idly"],
  kcal_per_100g: 155,
  protein_g_per_100g: 4,
  carbs_g_per_100g: 32,
  fat_g_per_100g: 0.5,
  fibre_g_per_100g: 1.5
};

test("scales per-100g macros to a portion (200g idli)", () => {
  assert.deepEqual(macrosForGrams(idli, 200), {
    kcal: 310,
    protein_g: 8,
    carbs_g: 64,
    fat_g: 1,
    fibre_g: 3
  });
  assert.deepEqual(macrosForGrams(idli, 40), {
    kcal: 62,
    protein_g: 1.6,
    carbs_g: 12.8,
    fat_g: 0.2,
    fibre_g: 0.6
  });
  assert.deepEqual(macrosForGrams(idli, 0), { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fibre_g: 0 });
  assert.deepEqual(macrosForGrams(null, 100), { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fibre_g: 0 });
});

test("sums snapshotted meal items and legacy meal shapes", () => {
  const totals = sumItems([
    { kcal: 310, protein_g: 8, carbs_g: 64, fat_g: 1, fibre_g: 3 },
    { kcal: 165.5, protein_g: 31, carbs_g: 0, fat_g: 3.6, fibre_g: 0 },
    { calories: 100, protein: 5, carbs: 10, fats: 2, fiber: 1 }
  ]);
  assert.deepEqual(totals, { kcal: 575.5, protein_g: 44, carbs_g: 74, fat_g: 6.6, fibre_g: 4 });
  assert.deepEqual(sumItems([]), { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fibre_g: 0 });
  assert.deepEqual(sumItems(undefined), { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fibre_g: 0 });
});

test("search ranks exact, prefix, alias, then contains matches", () => {
  const foods = [
    { name: "Masala dosa", aliases: ["masala dose"] },
    { name: "Dosa", aliases: ["dose", "plain dosa"] },
    { name: "Rava dosa", aliases: [] },
    { name: "Idli", aliases: ["idly"] },
    { name: "Dosa batter", aliases: [] }
  ];
  assert.deepEqual(
    searchFoods(foods, "dosa").map(food => food.name),
    ["Dosa", "Dosa batter", "Masala dosa", "Rava dosa"]
  );
  assert.deepEqual(searchFoods(foods, "idly").map(food => food.name), ["Idli"]);
  assert.deepEqual(searchFoods(foods, "dose").map(food => food.name), ["Dosa", "Masala dosa"]);
  assert.deepEqual(searchFoods(foods, "pizza"), []);
  assert.equal(searchFoods(foods, "").length, foods.length);
  assert.equal(searchFoods(foods, "  DOSA ").length, 4);
});

test("progress percent clamps for display but keeps the raw ratio", () => {
  assert.deepEqual(progressPercent(50, 100), { percent: 50, ratio: 0.5, over: false });
  const over = progressPercent(150, 100);
  assert.equal(over.percent, 100);
  assert.equal(over.ratio, 1.5);
  assert.equal(over.over, true);
  assert.deepEqual(progressPercent(10, 0), { percent: null, ratio: null, over: false });
  assert.deepEqual(progressPercent(10, null), { percent: null, ratio: null, over: false });
  assert.deepEqual(progressPercent(-5, 100), { percent: 0, ratio: 0, over: false });
});
