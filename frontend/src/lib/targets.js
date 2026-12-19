// Deterministic daily-targets engine (Phase 1).
//
// Numbers come from code only — never from AI. Formula: Mifflin-St Jeor BMR,
// activity multiplier for TDEE, a fixed goal adjustment, then protein / fat /
// fibre rules with carbohydrates as the remainder. See
// rc-trainer-blueprint.md section 4 for the rationale.
//
// The profile may use the frontend camelCase shape (heightCm, weightKg,
// activityLevel) or the database snake_case shape (height_cm, weight_kg,
// activity_level). Sex and date of birth are not stored on profiles yet, so
// when they are absent the engine uses documented neutral assumptions and
// flags every one of them in `basis.assumptions` instead of guessing silently.

export const ACTIVITY_MULTIPLIERS = {
  SEDENTARY: 1.2,
  LIGHT: 1.375,
  MODERATE: 1.55,
  VERY_ACTIVE: 1.725
};

export const GOAL_KCAL_ADJUSTMENTS = {
  MUSCLE_GAIN: 300,
  RECOMPOSITION: 0,
  FAT_LOSS: -450,
  WEIGHT_LOSS: -550
};

export const PROTEIN_G_PER_KG = {
  MUSCLE_GAIN: 1.8,
  RECOMPOSITION: 2.0,
  FAT_LOSS: 2.0,
  WEIGHT_LOSS: 2.0
};

const PROTEIN_FLOOR_G_PER_KG = 1.6;
const FAT_G_PER_KG = 0.7;
const FAT_FLOOR_G_PER_KG = 0.5;
const FAT_MIN_KCAL_SHARE = 0.2;
const FIBRE_G_PER_1000_KCAL = 14;
const ASSUMED_AGE_YEARS = 30;
// Average of the Mifflin-St Jeor sex constants (+5 men, -161 women).
const NEUTRAL_SEX_CONSTANT = -78;
const KCAL_FLOORS = { male: 1500, female: 1200, unknown: 1400 };

function numberOrNull(value) {
  if (value == null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function normaliseSex(profile) {
  const raw = String(profile?.sex ?? profile?.gender ?? "").trim().toLowerCase();
  if (["male", "m", "man"].includes(raw)) return "male";
  if (["female", "f", "woman"].includes(raw)) return "female";
  return null;
}

function ageFromProfile(profile, now) {
  const explicitAge = numberOrNull(profile?.age ?? profile?.ageYears ?? profile?.age_years);
  if (explicitAge != null && explicitAge >= 10 && explicitAge <= 100) {
    return { ageYears: Math.floor(explicitAge), assumed: false };
  }
  const dob = profile?.dob ?? profile?.dateOfBirth ?? profile?.date_of_birth;
  if (dob) {
    const birth = new Date(dob);
    if (!Number.isNaN(birth.getTime())) {
      let age = now.getFullYear() - birth.getFullYear();
      const monthDelta = now.getMonth() - birth.getMonth();
      if (monthDelta < 0 || (monthDelta === 0 && now.getDate() < birth.getDate())) age -= 1;
      if (age >= 10 && age <= 100) return { ageYears: age, assumed: false };
    }
  }
  const birthYear = numberOrNull(profile?.birthYear ?? profile?.birth_year);
  if (birthYear != null) {
    const age = now.getFullYear() - Math.floor(birthYear);
    if (age >= 10 && age <= 100) return { ageYears: age, assumed: false };
  }
  return { ageYears: ASSUMED_AGE_YEARS, assumed: true };
}

/**
 * Compute daily calorie/macro targets from a profile.
 *
 * Returns `{ kcal, protein_g, carbs_g, fat_g, fibre_g, basis, missing }`.
 * When height, weight, goal or activity level is missing/invalid the numeric
 * fields are null and `missing` lists the absent fields, so callers can fall
 * back to any manually saved profile targets instead of showing wrong maths.
 */
export function computeDailyTargets(profile, { now = new Date() } = {}) {
  const heightCm = numberOrNull(profile?.heightCm ?? profile?.height_cm);
  const weightKg = numberOrNull(profile?.weightKg ?? profile?.weight_kg);
  const goal = String(profile?.goal ?? "").trim().toUpperCase();
  const activityLevel = String(profile?.activityLevel ?? profile?.activity_level ?? "").trim().toUpperCase();

  const missing = [];
  if (heightCm == null || heightCm < 100 || heightCm > 230) missing.push("height_cm");
  if (weightKg == null || weightKg < 30 || weightKg > 300) missing.push("weight_kg");
  if (!(goal in GOAL_KCAL_ADJUSTMENTS)) missing.push("goal");
  if (!(activityLevel in ACTIVITY_MULTIPLIERS)) missing.push("activity_level");

  if (missing.length > 0) {
    return {
      kcal: null,
      protein_g: null,
      carbs_g: null,
      fat_g: null,
      fibre_g: null,
      missing,
      basis: { formula: "mifflin-st-jeor", assumptions: [] }
    };
  }

  const assumptions = [];
  const sex = normaliseSex(profile);
  let sexConstant;
  if (sex === "male") sexConstant = 5;
  else if (sex === "female") sexConstant = -161;
  else {
    sexConstant = NEUTRAL_SEX_CONSTANT;
    assumptions.push("sex_unknown_neutral_bmr_constant");
  }

  const { ageYears, assumed: ageAssumed } = ageFromProfile(profile, now);
  if (ageAssumed) assumptions.push(`age_assumed_${ASSUMED_AGE_YEARS}`);

  const bmr = 10 * weightKg + 6.25 * heightCm - 5 * ageYears + sexConstant;
  const activityMultiplier = ACTIVITY_MULTIPLIERS[activityLevel];
  const tdee = bmr * activityMultiplier;
  const goalAdjustment = GOAL_KCAL_ADJUSTMENTS[goal];
  const kcalFloor = KCAL_FLOORS[sex ?? "unknown"];
  const kcal = Math.max(kcalFloor, Math.round(tdee + goalAdjustment));
  const floorApplied = tdee + goalAdjustment < kcalFloor;
  if (floorApplied) assumptions.push("kcal_floor_applied");

  const proteinPerKg = Math.max(PROTEIN_G_PER_KG[goal], PROTEIN_FLOOR_G_PER_KG);
  let protein_g = proteinPerKg * weightKg;
  let fat_g = Math.max(FAT_G_PER_KG * weightKg, (FAT_MIN_KCAL_SHARE * kcal) / 9);
  const fibre_g = (FIBRE_G_PER_1000_KCAL * kcal) / 1000;

  let carbsKcal = kcal - protein_g * 4 - fat_g * 9;
  if (carbsKcal < 0) {
    // Very low calorie target for the bodyweight: trim fat towards its floor
    // first, then protein towards its floor, and never return negative carbs.
    assumptions.push("macros_trimmed_to_fit_kcal");
    fat_g = Math.max(FAT_FLOOR_G_PER_KG * weightKg, (kcal - protein_g * 4) / 9);
    carbsKcal = kcal - protein_g * 4 - fat_g * 9;
    if (carbsKcal < 0) {
      protein_g = Math.max(PROTEIN_FLOOR_G_PER_KG * weightKg, (kcal - fat_g * 9) / 4);
      carbsKcal = kcal - protein_g * 4 - fat_g * 9;
    }
    if (carbsKcal < 0) carbsKcal = 0;
  }
  const carbs_g = carbsKcal / 4;

  return {
    kcal,
    protein_g: Math.round(protein_g),
    carbs_g: Math.round(carbs_g),
    fat_g: Math.round(fat_g),
    fibre_g: Math.round(fibre_g * 10) / 10,
    missing: [],
    basis: {
      formula: "mifflin-st-jeor",
      sex: sex ?? "unknown",
      ageYears,
      heightCm,
      weightKg,
      goal,
      activityLevel,
      activityMultiplier,
      bmr: Math.round(bmr),
      tdee: Math.round(tdee),
      goalAdjustmentKcal: goalAdjustment,
      kcalFloor,
      floorApplied,
      proteinGPerKg: proteinPerKg,
      assumptions
    }
  };
}
