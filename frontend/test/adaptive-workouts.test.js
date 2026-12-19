import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  buildSuggestedSession,
  consecutivePerformanceDrops,
  filterExercises,
  inferLastSessionFromSetLogs,
  injuryFlags,
  maxConsecutivePerformanceDrops,
  nextSplitDay,
  prescribeExercise,
  rotationFor,
  suggestDeload,
  targetRir,
  weeklyHardSets
} from "../src/lib/adaptiveWorkouts.js";
import { EXERCISE_CATALOGUE } from "../src/lib/exerciseCatalogue.js";

// 14 Dec 2026 is a Monday, 15 Dec a Tuesday (blueprint worked example).
const MONDAY = new Date("2026-12-14T18:00:00");
const TUESDAY = new Date("2026-12-15T18:00:00");

const gymProfile = {
  trainingDaysPerWeek: 5,
  equipmentAccess: "FULL_GYM",
  goal: "RECOMPOSITION",
  injuriesOrConditions: ""
};

test("rotation matches blueprint splits for 2-6 training days", () => {
  assert.deepEqual(rotationFor(2), ["full_body_a", "full_body_b"]);
  assert.deepEqual(rotationFor(3), ["push", "pull", "legs"]);
  assert.deepEqual(rotationFor(4), ["upper_a", "lower_a", "upper_b", "lower_b"]);
  assert.deepEqual(rotationFor(5), ["push", "pull", "legs", "upper", "lower"]);
  assert.deepEqual(rotationFor(6), ["push_a", "pull_a", "legs_a", "push_b", "pull_b", "legs_b"]);
});

test("Mon Push (chest+shoulders/triceps) -> Tue Pull (back+biceps)", () => {
  const next = nextSplitDay({
    trainingDaysPerWeek: 5,
    lastSession: { split_day: "push", scheduled_date: "2026-12-14", status: "completed" },
    now: TUESDAY
  });
  assert.equal(next.splitDay, "pull");
  assert.match(next.reason, /Yesterday was Push, so today is Pull/);

  const session = buildSuggestedSession({
    profile: gymProfile,
    exercises: EXERCISE_CATALOGUE,
    lastSession: { split_day: "push", scheduled_date: "2026-12-14", status: "completed" },
    now: TUESDAY
  });
  assert.equal(session.label, "Pull");
  const muscles = session.exercises.map(exercise => exercise.primaryMuscle);
  assert.ok(muscles.includes("back"));
  assert.ok(muscles.includes("biceps"));
  assert.ok(!muscles.includes("chest"));
});

test("legacy set logs infer yesterday's Push so today is Pull", () => {
  const setLogs = [
    { exercise_name: "Barbell Bench Press", load_kg: 60, reps: 10, logged_at: MONDAY.toISOString() },
    { exercise_name: "Seated Dumbbell Shoulder Press", load_kg: 20, reps: 9, logged_at: MONDAY.toISOString() },
    { exercise_name: "Triceps Cable Rope Pushdown", load_kg: 25, reps: 12, logged_at: MONDAY.toISOString() }
  ];
  const inferred = inferLastSessionFromSetLogs(setLogs, EXERCISE_CATALOGUE, { now: TUESDAY });
  assert.equal(inferred.split_day, "push");
  const session = buildSuggestedSession({
    profile: gymProfile, exercises: EXERCISE_CATALOGUE, lastSession: inferred, setLogs, now: TUESDAY
  });
  assert.equal(session.splitDay, "pull");
  // Bench history does not leak into Pull; pull exercises start unloaded.
  assert.ok(session.exercises.every(exercise => exercise.targetLoadKg == null));
});

test("completing today makes the suggestion tomorrow's split", () => {
  const next = nextSplitDay({
    trainingDaysPerWeek: 3,
    lastSession: { split_day: "legs", scheduled_date: "2026-12-15", status: "completed" },
    now: TUESDAY
  });
  assert.equal(next.splitDay, "push");
  assert.match(next.reason, /completed Legs today, so tomorrow is Push/);
});

test("skipped days shift the rotation instead of skipping a muscle group", () => {
  const next = nextSplitDay({
    trainingDaysPerWeek: 5,
    lastSession: { split_day: "push", scheduled_date: "2026-12-10", status: "completed" },
    now: TUESDAY
  });
  assert.equal(next.splitDay, "pull");
});

test("weekly hard sets count primary 1, secondary 0.5, and ignore easy/old sets", () => {
  const now = TUESDAY;
  const setLogs = [
    { exercise_name: "Barbell Bench Press", reps: 10, rir: 2, logged_at: "2026-12-14T18:00:00" },
    { exercise_name: "Barbell Bench Press", reps: 9, rir: 1, logged_at: "2026-12-14T18:05:00" },
    { exercise_name: "Barbell Bench Press", reps: 8, rir: 6, logged_at: "2026-12-14T18:10:00" }, // too easy
    { exercise_name: "Barbell Bench Press", reps: 8, logged_at: "2026-12-01T18:00:00" }, // outside window
    { exercise_name: "Lat Pulldown (Neutral Grip)", reps: 10, logged_at: "2026-12-13T18:00:00" } // legacy, no RIR
  ];
  const totals = weeklyHardSets(setLogs, EXERCISE_CATALOGUE, { now });
  assert.equal(totals.chest, 2);
  assert.equal(totals.triceps, 1); // 2 sets x 0.5 secondary
  assert.equal(totals.back, 1);
  assert.equal(totals.biceps, 0.5);
});

test("double progression: add reps at same load until top of range", () => {
  const bench = EXERCISE_CATALOGUE.find(exercise => exercise.name === "Barbell Bench Press");
  const prescription = prescribeExercise(bench, [
    { loadKg: 60, reps: 10, rir: 2 },
    { loadKg: 60, reps: 9, rir: 1 },
    { loadKg: 60, reps: 8, rir: 1 }
  ], { plannedSets: 3 });
  assert.equal(prescription.targetLoadKg, 60);
  // Bench range is 6-10 in the catalogue, so aim one rep up where possible.
  assert.deepEqual(prescription.aimReps, [10, 10, 9]);
});

test("double progression: all sets at top of range adds the load increment", () => {
  const inclineDb = EXERCISE_CATALOGUE.find(exercise => exercise.name === "Incline Dumbbell Bench Press");
  const prescription = prescribeExercise(inclineDb, [
    { loadKg: 24, reps: 12, rir: 2 },
    { loadKg: 24, reps: 12, rir: 1 },
    { loadKg: 24, reps: 12, rir: 1 }
  ], { plannedSets: 3 });
  assert.equal(prescription.targetLoadKg, 26); // +2 kg dumbbell increment
  assert.deepEqual(prescription.aimReps, [8, 8, 8]); // rebuild from repMin

  const bench = EXERCISE_CATALOGUE.find(exercise => exercise.name === "Barbell Bench Press");
  const barbell = prescribeExercise(bench, [
    { loadKg: 60, reps: 10, rir: 2 },
    { loadKg: 60, reps: 10, rir: 1 },
    { loadKg: 60, reps: 10, rir: 1 }
  ], { plannedSets: 3 });
  assert.equal(barbell.targetLoadKg, 62.5); // +2.5 kg barbell increment
});

test("hitting the top at RIR 0 on a compound does not add load yet", () => {
  const bench = EXERCISE_CATALOGUE.find(exercise => exercise.name === "Barbell Bench Press");
  const prescription = prescribeExercise(bench, [
    { loadKg: 60, reps: 10, rir: 0 },
    { loadKg: 60, reps: 10, rir: 0 },
    { loadKg: 60, reps: 10, rir: 0 }
  ], { plannedSets: 3 });
  assert.equal(prescription.targetLoadKg, 60);
});

test("every set below the rep range reduces the load slightly", () => {
  const bench = EXERCISE_CATALOGUE.find(exercise => exercise.name === "Barbell Bench Press");
  const prescription = prescribeExercise(bench, [
    { loadKg: 80, reps: 4, rir: 0 },
    { loadKg: 80, reps: 3, rir: 0 }
  ], { plannedSets: 3 });
  assert.equal(prescription.targetLoadKg, 75); // 80 x 0.95 rounded to 2.5
});

test("RIR guidance: compounds 1-3, isolations 0-2, deload 4-5", () => {
  const bench = EXERCISE_CATALOGUE.find(exercise => exercise.name === "Barbell Bench Press");
  const curl = EXERCISE_CATALOGUE.find(exercise => exercise.name === "Dumbbell Hammer Curl");
  assert.equal(targetRir(bench).label, "1–3");
  assert.equal(targetRir(curl).label, "0–2");
  assert.equal(targetRir(bench, { deload: true }).label, "4–5");
});

test("equipment filtering: bodyweight and dumbbell sessions use only available kit", () => {
  const bodyweight = filterExercises(EXERCISE_CATALOGUE, { equipmentAccess: "BODYWEIGHT" });
  assert.ok(bodyweight.length > 0);
  assert.ok(bodyweight.every(exercise => exercise.equipment.every(item => item === "bodyweight")));
  assert.ok(!bodyweight.some(exercise => exercise.name === "Pull-up")); // needs a bar
  const dumbbell = filterExercises(EXERCISE_CATALOGUE, { equipmentAccess: "DUMBBELLS_BANDS" });
  assert.ok(dumbbell.some(exercise => exercise.name === "Dumbbell Floor Press"));
  assert.ok(!dumbbell.some(exercise => exercise.name === "Barbell Bench Press"));
  assert.ok(!dumbbell.some(exercise => exercise.name === "Incline Dumbbell Bench Press")); // needs a bench
});

test("every split template builds a full session for gym, home and bodyweight", () => {
  const previousFor = {
    push: "lower", pull: "push", legs: "pull", upper: "legs",
    lower: "upper", full_body_a: "full_body_b", full_body_b: "full_body_a"
  };
  for (const equipmentAccess of ["FULL_GYM", "DUMBBELLS_BANDS", "BODYWEIGHT"]) {
    for (const [splitDay, previous] of Object.entries(previousFor)) {
      const days = splitDay.startsWith("full_body") ? 2 : 5;
      const session = buildSuggestedSession({
        profile: { ...gymProfile, equipmentAccess, trainingDaysPerWeek: days },
        exercises: EXERCISE_CATALOGUE,
        lastSession: { split_day: previous, scheduled_date: "2026-12-14", status: "completed" },
        now: TUESDAY
      });
      assert.equal(session.splitDay, splitDay, `${equipmentAccess} ${splitDay}`);
      assert.ok(
        session.exercises.length >= 4,
        `${equipmentAccess} ${splitDay} built ${session.exercises.length} exercises`
      );
      const names = session.exercises.map(exercise => exercise.name);
      assert.equal(new Set(names).size, names.length, "no duplicate exercises");
    }
  }
});

test("injury flags remove contraindicated exercises but keep a session", () => {
  assert.deepEqual(injuryFlags({ injuriesOrConditions: "Knee discomfort and lower back stiffness" }).sort(),
    ["knee", "lower_back"]);
  assert.deepEqual(injuryFlags({ injuriesOrConditions: "none" }), []);

  const session = buildSuggestedSession({
    profile: { ...gymProfile, injuriesOrConditions: "shoulder pain" },
    exercises: EXERCISE_CATALOGUE,
    lastSession: { split_day: "lower", scheduled_date: "2026-12-14", status: "completed" },
    now: TUESDAY
  });
  assert.equal(session.splitDay, "push");
  const names = session.exercises.map(exercise => exercise.name);
  assert.ok(!names.includes("Barbell Bench Press"));
  assert.ok(!names.includes("Standing Overhead Barbell Press"));
  assert.ok(session.exercises.length >= 4);

  const legs = buildSuggestedSession({
    profile: { ...gymProfile, injuriesOrConditions: "knee issue, lower back pain" },
    exercises: EXERCISE_CATALOGUE,
    lastSession: { split_day: "pull", scheduled_date: "2026-12-14", status: "completed" },
    now: TUESDAY
  });
  const legNames = legs.exercises.map(exercise => exercise.name);
  assert.ok(!legNames.includes("Barbell Back Squat"));
  assert.ok(!legNames.includes("Romanian Deadlift (Barbell)"));
  assert.ok(legs.exercises.length >= 4);
});

test("goal adjustments: fat loss trims accessories, gain builds compound volume", () => {
  const build = goal => buildSuggestedSession({
    profile: { ...gymProfile, goal },
    exercises: EXERCISE_CATALOGUE,
    lastSession: { split_day: "lower", scheduled_date: "2026-12-14", status: "completed" },
    now: TUESDAY
  });
  const maintain = build("RECOMPOSITION");
  const fatLoss = build("FAT_LOSS");
  const gain = build("MUSCLE_GAIN");
  const totalSets = session => session.exercises.reduce((sum, exercise) => sum + exercise.plannedSets, 0);
  assert.ok(totalSets(fatLoss) < totalSets(maintain));
  assert.ok(totalSets(gain) > totalSets(maintain));
  // Compounds are protected in a deficit.
  const compoundSets = session => session.exercises
    .filter(exercise => exercise.isCompound)
    .reduce((sum, exercise) => sum + exercise.plannedSets, 0);
  assert.equal(compoundSets(fatLoss), compoundSets(maintain));
});

test("deload suggestion triggers: performance drops, 5+ weeks, low readiness", () => {
  assert.equal(suggestDeload({ consecutivePerformanceDrops: 2 }).deload, true);
  assert.equal(suggestDeload({ consecutivePerformanceDrops: 1 }).deload, false);
  assert.equal(suggestDeload({ weeksSinceLastDeload: 5 }).deload, true);
  assert.equal(suggestDeload({ weeksSinceLastDeload: 3 }).deload, false);
  assert.equal(suggestDeload({
    readiness: [
      { sleep: 2, energy: 2, soreness: 5 },
      { sleep: 2, energy: 3, soreness: 4 },
      { sleep: 1, energy: 2, soreness: 5 }
    ]
  }).deload, true);
  assert.equal(suggestDeload({
    readiness: [{ sleep: 5, energy: 5, soreness: 1 }, { sleep: 4, energy: 4, soreness: 2 }, { sleep: 5, energy: 4, soreness: 2 }]
  }).deload, false);
});

test("consecutive performance drops count trailing declines only", () => {
  const exposure = reps => reps.map(rep => ({ reps: rep }));
  assert.equal(consecutivePerformanceDrops([exposure([10, 10]), exposure([9, 9]), exposure([8, 8])]), 2);
  assert.equal(consecutivePerformanceDrops([exposure([10, 10]), exposure([8, 8]), exposure([9, 9])]), 0);
});

test("max consecutive performance drops scans the whole log history", () => {
  const logs = [
    { exercise_name: "Barbell Bench Press", reps: 10, logged_at: "2026-12-01T18:00:00" },
    { exercise_name: "Barbell Bench Press", reps: 9, logged_at: "2026-12-08T18:00:00" },
    { exercise_name: "Barbell Bench Press", reps: 8, logged_at: "2026-12-14T18:00:00" },
    { exercise_name: "Seated Cable Row", reps: 10, logged_at: "2026-12-02T18:00:00" },
    { exercise_name: "Seated Cable Row", reps: 11, logged_at: "2026-12-09T18:00:00" }
  ];
  assert.equal(maxConsecutivePerformanceDrops(logs), 2);
  assert.equal(maxConsecutivePerformanceDrops([]), 0);
});

test("applied deload halves sets, raises RIR and lightens load", () => {
  const setLogs = [1, 2, 3].map(index => ({
    exercise_name: "Barbell Bench Press", load_kg: 60, reps: 9, rir: 2,
    logged_at: `2026-12-11T18:0${index}:00`
  }));
  const session = buildSuggestedSession({
    profile: gymProfile,
    exercises: EXERCISE_CATALOGUE,
    lastSession: { split_day: "lower", scheduled_date: "2026-12-14", status: "completed" },
    setLogs,
    deload: true,
    now: TUESDAY
  });
  const bench = session.exercises.find(exercise => exercise.name === "Barbell Bench Press");
  assert.equal(bench.plannedSets, 2); // ceil(3 / 2)
  assert.equal(bench.targetRir.label, "4–5");
  assert.equal(bench.targetLoadKg, 55); // 60 x 0.9 rounded to 2.5
});

test("target loads come from the last performance of that exercise", () => {
  const setLogs = [
    { exercise_name: "Lat Pulldown (Close Grip)", load_kg: 55, reps: 12, rir: 1, logged_at: "2026-12-08T18:00:00" },
    { exercise_name: "Lat Pulldown (Close Grip)", load_kg: 55, reps: 12, rir: 1, logged_at: "2026-12-08T18:05:00" },
    { exercise_name: "Lat Pulldown (Close Grip)", load_kg: 55, reps: 12, rir: 2, logged_at: "2026-12-08T18:10:00" }
  ];
  const session = buildSuggestedSession({
    profile: gymProfile,
    exercises: EXERCISE_CATALOGUE,
    lastSession: { split_day: "push", scheduled_date: "2026-12-14", status: "completed" },
    setLogs,
    now: TUESDAY
  });
  const pulldown = session.exercises.find(exercise => exercise.name.startsWith("Lat Pulldown"));
  assert.ok(pulldown, "lat pulldown selected for the vertical pull slot");
  assert.equal(pulldown.targetLoadKg, 57.5); // top of 8-12 range hit: +2.5 cable increment
});

test("catalogue has 60-80 exercises and matches the migration seed", () => {
  assert.ok(EXERCISE_CATALOGUE.length >= 60 && EXERCISE_CATALOGUE.length <= 80);
  const migration = readFileSync(
    new URL("../../supabase/migrations/202612190010_phase2b_adaptive_workouts.sql", import.meta.url),
    "utf8"
  );
  for (const exercise of EXERCISE_CATALOGUE) {
    assert.ok(migration.includes(`'${exercise.name}'`), `migration seeds ${exercise.name}`);
  }
  const muscles = new Set(EXERCISE_CATALOGUE.map(exercise => exercise.primary_muscle));
  for (const muscle of ["chest", "back", "quads", "hamstrings", "side_delts", "rear_delts", "biceps", "triceps", "calves", "abs"]) {
    assert.ok(muscles.has(muscle), `catalogue covers ${muscle}`);
  }
});
