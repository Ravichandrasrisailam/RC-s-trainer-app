import test from "node:test";
import assert from "node:assert/strict";
import { matchFood, parseFoodText } from "../src/lib/foodTextParser.js";

// Fixture foods mirror the Phase 1 seed values (curated estimates).
function food(name, { aliases = [], kcal, protein, carbs, fat, fibre, portion, portionLabel }) {
  return {
    id: name.toLowerCase().replace(/\s+/g, "-"),
    name,
    aliases,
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
  food("Idli", { aliases: ["idly"], kcal: 155, protein: 4, carbs: 32, fat: 0.5, fibre: 1.5, portion: 40, portionLabel: "1 idli" }),
  food("Idli batter", { aliases: ["dosa batter"], kcal: 130, protein: 3.5, carbs: 26, fat: 1, fibre: 1.5, portion: 60, portionLabel: "1 ladle" }),
  food("Dosa", { aliases: ["plain dosa", "dose"], kcal: 168, protein: 3.8, carbs: 29, fat: 3.7, fibre: 1.2, portion: 90, portionLabel: "1 dosa" }),
  food("Masala dosa", { kcal: 190, protein: 4.2, carbs: 30, fat: 5.8, fibre: 2, portion: 180, portionLabel: "1 masala dosa" }),
  food("Rava dosa", { kcal: 200, protein: 4, carbs: 32, fat: 6, fibre: 1.5, portion: 120, portionLabel: "1 rava dosa" }),
  food("Sambar", { aliases: ["sambhar"], kcal: 65, protein: 3, carbs: 9, fat: 1.8, fibre: 2.5, portion: 200, portionLabel: "1 cup" }),
  food("Dal tadka", { aliases: ["dal fry", "toor dal"], kcal: 115, protein: 6, carbs: 14, fat: 4, fibre: 4, portion: 180, portionLabel: "1 cup" }),
  food("Dal makhani", { kcal: 145, protein: 6.5, carbs: 14, fat: 7, fibre: 4.5, portion: 180, portionLabel: "1 cup" }),
  food("Moong dal cooked", { aliases: ["moong dal"], kcal: 105, protein: 7, carbs: 17, fat: 0.8, fibre: 5, portion: 180, portionLabel: "1 cup" }),
  food("Roti", { aliases: ["chapati", "phulka"], kcal: 297, protein: 9, carbs: 55, fat: 3.5, fibre: 8, portion: 40, portionLabel: "1 roti" }),
  food("Paneer", { aliases: ["cottage cheese"], kcal: 265, protein: 18, carbs: 3.6, fat: 20, fibre: 0, portion: 100, portionLabel: "1 serving" }),
  food("Palak paneer", { kcal: 140, protein: 8, carbs: 6, fat: 9.5, fibre: 2.5, portion: 180, portionLabel: "1 cup" }),
  food("Rice cooked", { aliases: ["white rice", "steamed rice"], kcal: 130, protein: 2.7, carbs: 28, fat: 0.3, fibre: 0.4, portion: 180, portionLabel: "1 cup cooked" }),
  food("Brown rice cooked", { aliases: ["brown rice"], kcal: 112, protein: 2.6, carbs: 23, fat: 0.9, fibre: 1.8, portion: 180, portionLabel: "1 cup cooked" }),
  food("Jeera rice", { aliases: ["cumin rice"], kcal: 155, protein: 3, carbs: 26, fat: 4, fibre: 1, portion: 180, portionLabel: "1 cup" }),
  food("Egg whole", { aliases: ["egg", "boiled egg"], kcal: 155, protein: 13, carbs: 1.1, fat: 11, fibre: 0, portion: 50, portionLabel: "1 egg" }),
  food("Banana", { aliases: ["kela"], kcal: 89, protein: 1.1, carbs: 23, fat: 0.3, fibre: 2.6, portion: 118, portionLabel: "1 banana" }),
  food("Chicken breast cooked", { aliases: ["chicken breast", "grilled chicken"], kcal: 165, protein: 31, carbs: 0, fat: 3.6, fibre: 0, portion: 150, portionLabel: "1 serving" })
];

test("200g idli: explicit grams, exact match, macros from the database", () => {
  const { items, hasUnknown, hasAmbiguous } = parseFoodText("200g idli", FOODS);
  assert.equal(items.length, 1);
  assert.equal(items[0].name, "Idli"); // not Idli batter
  assert.equal(items[0].quantity_g, 200);
  assert.equal(items[0].confidence, "exact");
  assert.deepEqual(items[0].macros, { kcal: 310, protein_g: 8, carbs_g: 64, fat_g: 1, fibre_g: 3 });
  assert.equal(hasUnknown, false);
  assert.equal(hasAmbiguous, false);
});

test("150 gram paneer: spelled-out unit, exact name beats Palak paneer", () => {
  const { items } = parseFoodText("150 gram paneer", FOODS);
  assert.equal(items[0].name, "Paneer");
  assert.equal(items[0].quantity_g, 150);
  assert.equal(items[0].macros.protein_g, 27);
});

test("2 idli and sambar: count uses portion grams, missing quantity is flagged", () => {
  const { items } = parseFoodText("2 idli and sambar", FOODS);
  assert.equal(items.length, 2);
  assert.equal(items[0].name, "Idli");
  assert.equal(items[0].quantity_g, 80); // 2 x 40g
  assert.equal(items[1].name, "Sambar");
  assert.equal(items[1].quantity_g, 200); // usual portion
  assert.ok(items[1].flags.includes("assumed_portion"));
});

test("1 bowl dal, 2 roti: dal is ambiguous with alternatives, roti is exact", () => {
  const { items, hasAmbiguous } = parseFoodText("1 bowl dal, 2 roti", FOODS);
  assert.equal(items.length, 2);
  assert.equal(items[0].ambiguous, true);
  assert.ok(items[0].alternatives.length >= 2);
  assert.ok(items[0].alternatives.some(foodItem => foodItem.name === "Dal makhani"));
  assert.equal(items[0].quantity_g, 180); // the suggested dal's usual portion
  assert.equal(items[1].name, "Roti");
  assert.equal(items[1].quantity_g, 80);
  assert.equal(hasAmbiguous, true);
});

test("aliases, plurals, word numbers and trailing weights", () => {
  const alias = parseFoodText("2 chapatis", FOODS).items[0];
  assert.equal(alias.name, "Roti");
  assert.equal(alias.quantity_g, 80);

  const wordNumber = parseFoodText("two eggs and a banana", FOODS).items;
  assert.equal(wordNumber[0].name, "Egg whole");
  assert.equal(wordNumber[0].quantity_g, 100);
  assert.equal(wordNumber[1].name, "Banana");
  assert.equal(wordNumber[1].quantity_g, 118);

  const trailing = parseFoodText("chicken breast 180g", FOODS).items[0];
  assert.equal(trailing.name, "Chicken breast cooked");
  assert.equal(trailing.quantity_g, 180);
  assert.equal(trailing.macros.protein_g, 55.8);
});

test("specific dishes win over generic containment", () => {
  assert.equal(parseFoodText("1 masala dosa", FOODS).items[0].name, "Masala dosa");
  assert.equal(parseFoodText("1 dosa", FOODS).items[0].name, "Dosa");
  assert.equal(parseFoodText("1 cup brown rice", FOODS).items[0].name, "Brown rice cooked");
  assert.equal(parseFoodText("200g white rice", FOODS).items[0].name, "Rice cooked");
});

test("generic rice is ambiguous; unknown foods are flagged, never invented", () => {
  const rice = parseFoodText("1 cup rice", FOODS);
  assert.equal(rice.items[0].ambiguous, true);
  assert.ok(rice.items[0].alternatives.length >= 2);

  const unknown = parseFoodText("200g pizza and 2 idli", FOODS);
  assert.equal(unknown.hasUnknown, true);
  assert.equal(unknown.items[0].unknown, true);
  assert.equal(unknown.items[0].food, null);
  assert.equal(unknown.items[0].macros, null);
  assert.equal(unknown.items[1].name, "Idli");
});

test("empty and quantity-only text parse to nothing loggable", () => {
  assert.deepEqual(parseFoodText("", FOODS).items, []);
  assert.deepEqual(parseFoodText("   ", FOODS).items, []);
  const onlyNumber = parseFoodText("200", FOODS);
  assert.ok(onlyNumber.items.every(item => item.unknown));
});

test("matchFood reports exact, alias, fuzzy, ambiguous and unknown", () => {
  assert.equal(matchFood(FOODS, "idli").confidence, "exact");
  assert.equal(matchFood(FOODS, "idly").confidence, "alias");
  assert.equal(matchFood(FOODS, "grilled chicken breast").food.name, "Chicken breast cooked");
  assert.equal(matchFood(FOODS, "dal").confidence, "ambiguous");
  assert.equal(matchFood(FOODS, "sushi").confidence, "unknown");
});
