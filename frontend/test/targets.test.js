import test from "node:test";
import assert from "node:assert/strict";
import { computeDailyTargets } from "../src/lib/targets.js";

const NOW = new Date("2026-12-19T12:00:00");

test("computes Mifflin-St Jeor targets for a known male profile", () => {
  // BMR = 10*80 + 6.25*180 - 5*30 + 5 = 1780; TDEE = 1780 * 1.55 = 2759;
  // muscle gain +300 => 3059 kcal. Protein 1.8 g/kg = 144 g.
  // Fat = max(0.7*80, 20% of 3059 / 9) = max(56, 68) = 68 g.
  // Fibre = 14 * 3.059 = 42.8 g. Carbs = (3059 - 576 - 612) / 4 = 468 g.
  const targets = computeDailyTargets(
    { heightCm: 180, weightKg: 80, goal: "MUSCLE_GAIN", activityLevel: "MODERATE", sex: "male", age: 30 },
    { now: NOW }
  );
  assert.deepEqual(targets.missing, []);
  assert.equal(targets.kcal, 3059);
  assert.equal(targets.protein_g, 144);
  assert.equal(targets.fat_g, 68);
  assert.equal(targets.fibre_g, 42.8);
  assert.equal(targets.carbs_g, 468);
  assert.equal(targets.basis.bmr, 1780);
  assert.equal(targets.basis.tdee, 2759);
  assert.deepEqual(targets.basis.assumptions, []);
});

test("accepts snake_case database profile fields and derives age from DOB", () => {
  const targets = computeDailyTargets(
    { height_cm: 165, weight_kg: 60, goal: "FAT_LOSS", activity_level: "LIGHT", sex: "female", dob: "1996-06-15" },
    { now: NOW }
  );
  // Age 30. BMR = 600 + 1031.25 - 150 - 161 = 1320.25; TDEE = *1.375 = 1815;
  // fat loss -450 => 1365 kcal (above the 1200 female floor).
  assert.equal(targets.basis.ageYears, 30);
  assert.equal(targets.kcal, 1365);
  assert.equal(targets.protein_g, 120); // 2.0 g/kg in a deficit
  assert.ok(targets.carbs_g >= 0);
});

test("flags neutral sex and assumed age when the profile has neither", () => {
  const targets = computeDailyTargets(
    { heightCm: 175, weightKg: 75, goal: "RECOMPOSITION", activityLevel: "MODERATE" },
    { now: NOW }
  );
  assert.equal(targets.basis.sex, "unknown");
  assert.equal(targets.basis.ageYears, 30);
  assert.ok(targets.basis.assumptions.includes("sex_unknown_neutral_bmr_constant"));
  assert.ok(targets.basis.assumptions.includes("age_assumed_30"));
  // BMR = 750 + 1093.75 - 150 - 78 = 1615.75; TDEE = *1.55 = 2504; recomp +0.
  assert.equal(targets.kcal, 2504);
  assert.equal(targets.protein_g, 150); // 2.0 g/kg recomposition
});

test("applies the calorie floor instead of an unsafe deficit", () => {
  const targets = computeDailyTargets(
    { heightCm: 155, weightKg: 50, goal: "WEIGHT_LOSS", activityLevel: "SEDENTARY", sex: "female", age: 45 },
    { now: NOW }
  );
  // BMR = 500 + 968.75 - 225 - 161 = 1082.75; TDEE = *1.2 = 1299; -550 = 749,
  // which is below the 1200 female floor.
  assert.equal(targets.kcal, 1200);
  assert.equal(targets.basis.floorApplied, true);
  assert.ok(targets.basis.assumptions.includes("kcal_floor_applied"));
  assert.ok(targets.carbs_g >= 0);
});

test("never returns negative carbs for a heavy user on a floored target", () => {
  const targets = computeDailyTargets(
    { heightCm: 160, weightKg: 140, goal: "WEIGHT_LOSS", activityLevel: "SEDENTARY", sex: "female", age: 60 },
    { now: NOW }
  );
  assert.ok(targets.carbs_g >= 0);
  assert.ok(targets.protein_g >= Math.round(1.6 * 140) - 1 || targets.basis.assumptions.includes("macros_trimmed_to_fit_kcal"));
  const macroKcal = targets.protein_g * 4 + targets.carbs_g * 4 + targets.fat_g * 9;
  assert.ok(Math.abs(macroKcal - targets.kcal) <= 12, `macro kcal ${macroKcal} vs target ${targets.kcal}`);
});

test("reports missing fields instead of inventing targets", () => {
  const empty = computeDailyTargets({}, { now: NOW });
  assert.equal(empty.kcal, null);
  assert.deepEqual(empty.missing, ["height_cm", "weight_kg", "goal", "activity_level"]);

  const partial = computeDailyTargets(
    { heightCm: 175, weightKg: "", goal: "BULK", activityLevel: "MODERATE" },
    { now: NOW }
  );
  assert.equal(partial.kcal, null);
  assert.deepEqual(partial.missing, ["weight_kg", "goal"]);
});

test("goal adjustments move calories in the expected direction", () => {
  const base = { heightCm: 178, weightKg: 82, activityLevel: "LIGHT", sex: "male", age: 28 };
  const gain = computeDailyTargets({ ...base, goal: "MUSCLE_GAIN" }, { now: NOW });
  const recomp = computeDailyTargets({ ...base, goal: "RECOMPOSITION" }, { now: NOW });
  const fatLoss = computeDailyTargets({ ...base, goal: "FAT_LOSS" }, { now: NOW });
  const weightLoss = computeDailyTargets({ ...base, goal: "WEIGHT_LOSS" }, { now: NOW });
  assert.equal(gain.kcal - recomp.kcal, 300);
  assert.equal(recomp.kcal - fatLoss.kcal, 450);
  assert.equal(fatLoss.kcal - weightLoss.kcal, 100);
});
