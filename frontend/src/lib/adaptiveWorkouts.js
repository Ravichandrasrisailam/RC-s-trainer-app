/**
 * Adaptive workout rules engine (Phase 2b, blueprint section 7).
 *
 * Pure, deterministic functions: split rotation, exercise selection,
 * double progression with RIR, weekly hard-set volume, deload suggestion.
 * No AI, no I/O, no Date.now() unless a caller omits `now` — every rule is
 * unit-tested in frontend/test/adaptive-workouts.test.js. AI may later
 * explain a session this engine produced; it never decides the numbers.
 *
 * General fitness guidance, not medical advice. Injury flags only remove
 * exercises from suggestions; they never diagnose or treat anything.
 */

// ---------------------------------------------------------------------------
// Splits
// ---------------------------------------------------------------------------

const slot = (muscles, sets, options = {}) => ({
  muscles: Array.isArray(muscles) ? muscles : [muscles],
  sets,
  compound: options.compound ?? null, // true | false | null (either)
  patterns: options.patterns || []
});

export const SPLIT_DAYS = {
  push: {
    label: "Push",
    focus: "Chest, shoulders and triceps",
    muscles: ["chest", "shoulders", "side_delts", "triceps"],
    slots: [
      slot("chest", 3, { compound: true, patterns: ["horizontal_push", "incline_push"] }),
      slot(["shoulders", "front_delts"], 3, { compound: true, patterns: ["vertical_push"] }),
      slot("chest", 3, { compound: false }),
      slot("side_delts", 3, { compound: false }),
      slot("triceps", 3, { compound: false })
    ]
  },
  pull: {
    label: "Pull",
    focus: "Back and biceps",
    muscles: ["back", "rear_delts", "biceps"],
    slots: [
      slot("back", 3, { compound: true, patterns: ["horizontal_pull"] }),
      slot("back", 3, { patterns: ["vertical_pull"] }),
      slot("rear_delts", 3, { compound: false }),
      slot("biceps", 3, { compound: false }),
      slot("biceps", 2, { compound: false })
    ]
  },
  legs: {
    label: "Legs",
    focus: "Quads, hamstrings, glutes and calves",
    muscles: ["quads", "hamstrings", "glutes", "calves"],
    slots: [
      slot("quads", 3, { compound: true, patterns: ["squat"] }),
      slot("hamstrings", 3, { compound: true, patterns: ["hinge"] }),
      slot("quads", 3, { compound: false }),
      slot("hamstrings", 3, { compound: false, patterns: ["knee_flexion"] }),
      slot("calves", 4, { compound: false }),
      slot("abs", 3, { compound: false })
    ]
  },
  upper: {
    label: "Upper",
    focus: "Chest, back, shoulders and arms",
    muscles: ["chest", "back", "side_delts", "biceps", "triceps"],
    slots: [
      slot("chest", 3, { compound: true }),
      slot("back", 3, { compound: true }),
      slot("side_delts", 3, { compound: false }),
      slot("biceps", 3, { compound: false }),
      slot("triceps", 3, { compound: false })
    ]
  },
  lower: {
    label: "Lower",
    focus: "Quads, hamstrings, glutes and calves",
    muscles: ["quads", "hamstrings", "glutes", "calves"],
    slots: [
      slot("quads", 3, { compound: true, patterns: ["squat", "lunge"] }),
      slot("hamstrings", 3, { compound: true, patterns: ["hinge"] }),
      slot("glutes", 3, { compound: true, patterns: ["hip_extension"] }),
      slot("hamstrings", 3, { compound: false, patterns: ["knee_flexion"] }),
      slot("calves", 4, { compound: false })
    ]
  },
  full_body_a: {
    label: "Full Body A",
    focus: "Squat, press and row",
    muscles: ["quads", "chest", "back", "hamstrings", "side_delts", "abs"],
    slots: [
      slot("quads", 3, { compound: true, patterns: ["squat"] }),
      slot("chest", 3, { compound: true }),
      slot("back", 3, { compound: true }),
      slot(["hamstrings", "glutes"], 3, { compound: true, patterns: ["hinge", "hip_extension"] }),
      slot("side_delts", 3, { compound: false }),
      slot("abs", 3, { compound: false })
    ]
  },
  full_body_b: {
    label: "Full Body B",
    focus: "Hinge, pull and press",
    muscles: ["hamstrings", "back", "shoulders", "quads", "biceps", "triceps"],
    slots: [
      slot(["hamstrings", "glutes"], 3, { compound: true, patterns: ["hinge", "hip_extension"] }),
      slot("back", 3, { patterns: ["vertical_pull", "horizontal_pull"] }),
      slot(["shoulders", "chest"], 3, { compound: true, patterns: ["vertical_push", "horizontal_push"] }),
      slot("quads", 3, { patterns: ["lunge", "squat"] }),
      slot("biceps", 2, { compound: false }),
      slot("triceps", 2, { compound: false })
    ]
  }
};

// Rotation by training days/week (blueprint section 7). Repeated days get
// _a/_b suffixes so history can tell the two exposures apart; baseSplit()
// strips the suffix for labels/templates.
export const SPLIT_ROTATIONS = {
  2: ["full_body_a", "full_body_b"],
  3: ["push", "pull", "legs"],
  4: ["upper_a", "lower_a", "upper_b", "lower_b"],
  5: ["push", "pull", "legs", "upper", "lower"],
  6: ["push_a", "pull_a", "legs_a", "push_b", "pull_b", "legs_b"]
};

export function baseSplit(splitDay) {
  const value = String(splitDay || "");
  if (SPLIT_DAYS[value]) return value; // full_body_a / full_body_b are templates
  return value.replace(/_[ab]$/, "");
}

export function splitLabel(splitDay) {
  return SPLIT_DAYS[baseSplit(splitDay)]?.label || String(splitDay || "Workout");
}

export function rotationFor(trainingDaysPerWeek) {
  const days = Number(trainingDaysPerWeek);
  if (SPLIT_ROTATIONS[days]) return SPLIT_ROTATIONS[days];
  if (days <= 2) return SPLIT_ROTATIONS[2];
  return SPLIT_ROTATIONS[6];
}

// Weekly hard-set starting guidance per muscle (blueprint section 7).
export const WEEKLY_VOLUME_TARGETS = {
  chest: [10, 20], back: [10, 20], quads: [8, 18], hamstrings: [8, 18],
  glutes: [6, 16], shoulders: [8, 20], front_delts: [6, 14],
  side_delts: [8, 20], rear_delts: [8, 20], biceps: [8, 18],
  triceps: [8, 18], calves: [8, 16], abs: [8, 16], forearms: [4, 12]
};

// ---------------------------------------------------------------------------
// Profile inputs: equipment and injury flags
// ---------------------------------------------------------------------------

const EQUIPMENT_SETS = {
  FULL_GYM: ["barbell", "dumbbell", "cable", "machine", "bench", "bodyweight", "band", "pull_up_bar"],
  DUMBBELLS_BANDS: ["dumbbell", "band", "bodyweight"],
  BODYWEIGHT: ["bodyweight"]
};

export function availableEquipment(profile = {}) {
  const access = profile.equipmentAccess || profile.equipment_access || "FULL_GYM";
  if (Array.isArray(profile.equipment) && profile.equipment.length) {
    return [...new Set(profile.equipment.map(item => String(item).toLowerCase()))];
  }
  return EQUIPMENT_SETS[access] || EQUIPMENT_SETS.FULL_GYM;
}

const INJURY_KEYWORDS = {
  knee: ["knee", "patella", "meniscus", "acl"],
  shoulder: ["shoulder", "rotator", "impingement"],
  lower_back: ["lower back", "back pain", "spine", "disc", "lumbar", "sciatica"],
  elbow: ["elbow", "tennis elbow", "golfer"],
  wrist: ["wrist", "carpal"],
  hip: ["hip"],
  ankle: ["ankle", "achilles"],
  neck: ["neck", "cervical"]
};

export function injuryFlags(profile = {}) {
  const flags = new Set(
    (profile.injuryFlags || profile.injury_flags || []).map(flag => String(flag).toLowerCase())
  );
  const text = String(profile.injuriesOrConditions || profile.injuries_or_conditions || "").toLowerCase();
  if (text && !/^(none|no|nil|n\/a|-)$/.test(text.trim())) {
    for (const [flag, keywords] of Object.entries(INJURY_KEYWORDS)) {
      if (keywords.some(keyword => text.includes(keyword))) flags.add(flag);
    }
  }
  return [...flags];
}

// ---------------------------------------------------------------------------
// Exercise normalisation (accepts DB snake_case rows or camelCase fixtures)
// ---------------------------------------------------------------------------

export function normalizeExercise(exercise = {}) {
  return {
    id: exercise.id ?? null,
    name: exercise.name || "",
    primaryMuscle: exercise.primary_muscle || exercise.primaryMuscle || "",
    secondaryMuscles: exercise.secondary_muscles || exercise.secondaryMuscles || [],
    equipment: (exercise.equipment || []).map(item => String(item).toLowerCase()),
    movementPattern: exercise.movement_pattern || exercise.movementPattern || "",
    isCompound: Boolean(exercise.is_compound ?? exercise.isCompound),
    repMin: Number(exercise.default_rep_min ?? exercise.repMin ?? 8),
    repMax: Number(exercise.default_rep_max ?? exercise.repMax ?? 12),
    contraindications: (exercise.contraindication_tags || exercise.contraindications || [])
      .map(tag => String(tag).toLowerCase())
  };
}

export function normalizeExerciseName(name) {
  return String(name || "")
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function exerciseAllowed(exercise, { equipment = [], injuries = [] } = {}) {
  const normalized = normalizeExercise(exercise);
  const available = new Set(equipment.map(item => String(item).toLowerCase()));
  if (!normalized.equipment.every(item => available.has(item))) return false;
  return !normalized.contraindications.some(tag => injuries.includes(tag));
}

export function filterExercises(exercises, profile = {}) {
  const equipment = availableEquipment(profile);
  const injuries = injuryFlags(profile);
  return (exercises || []).filter(exercise => exerciseAllowed(exercise, { equipment, injuries }));
}

// ---------------------------------------------------------------------------
// Set-log normalisation and history
// ---------------------------------------------------------------------------

function setDate(set) {
  const raw = set.logged_at || set.loggedAt || set.date || set.scheduled_date || null;
  if (!raw) return null;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function normalizeSetLog(set = {}) {
  return {
    exerciseId: set.exercise_id ?? set.exerciseId ?? null,
    exerciseName: set.exercise_name || set.exerciseName || set.name || "",
    primaryMuscle: set.primary_muscle || set.primaryMuscle || null,
    secondaryMuscles: set.secondary_muscles || set.secondaryMuscles || [],
    loadKg: Number(set.load_kg ?? set.loadKg ?? set.weightKg ?? set.weight ?? 0),
    reps: Number(set.reps || 0),
    rir: set.rir == null || set.rir === "" ? null : Number(set.rir),
    date: setDate(set),
    sessionId: set.session_id ?? set.sessionId ?? null
  };
}

/**
 * Hard sets per muscle over the trailing 7 days. A set counts as hard when
 * RIR is 3 or less; legacy logs without RIR count as hard (they were logged
 * as working sets). Primary muscle counts 1, each secondary counts 0.5.
 */
export function weeklyHardSets(setLogs, exercises = [], { now = new Date(), windowDays = 7 } = {}) {
  const byId = new Map();
  const byName = new Map();
  for (const exercise of exercises || []) {
    const normalized = normalizeExercise(exercise);
    if (normalized.id) byId.set(normalized.id, normalized);
    byName.set(normalizeExerciseName(normalized.name), normalized);
  }
  const start = new Date(now.getTime() - windowDays * 24 * 60 * 60 * 1000);
  const totals = {};
  for (const raw of setLogs || []) {
    const set = normalizeSetLog(raw);
    if (!set.date || set.date < start || set.date > now) continue;
    if (set.rir != null && set.rir > 3) continue;
    const catalogue = (set.exerciseId && byId.get(set.exerciseId))
      || byName.get(normalizeExerciseName(set.exerciseName));
    const primary = set.primaryMuscle || catalogue?.primaryMuscle;
    if (!primary) continue;
    totals[primary] = (totals[primary] || 0) + 1;
    const secondaries = set.secondaryMuscles.length
      ? set.secondaryMuscles
      : catalogue?.secondaryMuscles || [];
    for (const muscle of secondaries) {
      totals[muscle] = (totals[muscle] || 0) + 0.5;
    }
  }
  return totals;
}

/** Most recent performance (sets from the latest date/session) per exercise. */
export function lastPerformanceByExercise(setLogs) {
  const grouped = new Map();
  for (const raw of setLogs || []) {
    const set = normalizeSetLog(raw);
    if (!set.date || !(set.reps > 0)) continue;
    const key = set.exerciseId || normalizeExerciseName(set.exerciseName);
    if (!key) continue;
    const dayKey = set.sessionId || set.date.toISOString().slice(0, 10);
    if (!grouped.has(key)) grouped.set(key, new Map());
    const byDay = grouped.get(key);
    if (!byDay.has(dayKey)) byDay.set(dayKey, { date: set.date, sets: [] });
    byDay.get(dayKey).sets.push(set);
  }
  const result = new Map();
  for (const [key, byDay] of grouped) {
    const latest = [...byDay.values()].sort((a, b) => b.date - a.date)[0];
    result.set(key, latest.sets);
  }
  return result;
}

function historyFor(exercise, lastPerformance) {
  if (!lastPerformance) return null;
  if (exercise.id && lastPerformance.has(exercise.id)) return lastPerformance.get(exercise.id);
  return lastPerformance.get(normalizeExerciseName(exercise.name)) || null;
}

// ---------------------------------------------------------------------------
// Rotation: yesterday's muscles decide today's split
// ---------------------------------------------------------------------------

function sessionDate(session) {
  const raw = session?.scheduled_date || session?.scheduledDate
    || session?.completed_at || session?.completedAt || session?.date || null;
  if (!raw) return null;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date;
}

function dayDiff(later, earlier) {
  const startOfDay = date => new Date(date.getFullYear(), date.getMonth(), date.getDate());
  return Math.round((startOfDay(later) - startOfDay(earlier)) / 86400000);
}

/**
 * Next split day in the rotation after the last completed session.
 * "Shift week" default (blueprint): a skipped day shifts the rotation,
 * it does not skip a muscle group — weekly volume matters more than
 * weekday names.
 */
export function nextSplitDay({ trainingDaysPerWeek = 5, lastSession = null, now = new Date() } = {}) {
  const rotation = rotationFor(trainingDaysPerWeek);
  if (!lastSession?.split_day && !lastSession?.splitDay) {
    return {
      splitDay: rotation[0],
      label: splitLabel(rotation[0]),
      reason: `No adaptive session logged yet, so start the ${rotation.length}-day rotation with ${splitLabel(rotation[0])} (${SPLIT_DAYS[baseSplit(rotation[0])].focus.toLowerCase()}).`
    };
  }
  const lastSplit = lastSession.split_day || lastSession.splitDay;
  const index = rotation.findIndex(day => day === lastSplit || baseSplit(day) === baseSplit(lastSplit));
  let splitDay;
  if (index >= 0) {
    splitDay = rotation[(index + 1) % rotation.length];
  } else {
    // Training days changed since the last session (or the split was
    // inferred from legacy logs): pick the first day that does not
    // retrain yesterday's muscles.
    const lastMuscles = new Set(SPLIT_DAYS[baseSplit(lastSplit)]?.muscles || []);
    splitDay = rotation.find(day =>
      !SPLIT_DAYS[baseSplit(day)].muscles.some(muscle => lastMuscles.has(muscle))
    ) || rotation[0];
  }
  const lastDate = sessionDate(lastSession);
  const diff = lastDate ? dayDiff(now, lastDate) : null;
  const when = diff === 0 ? "today" : diff === 1 ? "Yesterday" : "Last session";
  const lastLabel = splitLabel(lastSplit);
  const label = splitLabel(splitDay);
  const recovering = SPLIT_DAYS[baseSplit(lastSplit)]?.focus.toLowerCase();
  const reason = diff === 0
    ? `You completed ${lastLabel} today, so tomorrow is ${label} — ${recovering} get ~48h to recover while ${SPLIT_DAYS[baseSplit(splitDay)].focus.toLowerCase()} train.`
    : `${when === "Yesterday" ? "Yesterday" : when} was ${lastLabel}, so today is ${label} — ${recovering} get ~48h to recover while ${SPLIT_DAYS[baseSplit(splitDay)].focus.toLowerCase()} train.`;
  return { splitDay, label, reason, lastSplitDay: lastSplit, daysSinceLast: diff };
}

/**
 * Infer the last split from legacy set logs (workout_set_logs rows logged
 * before adaptive sessions existed), so the first adaptive suggestion
 * still follows what was actually trained.
 */
export function inferLastSessionFromSetLogs(setLogs, exercises = [], { now = new Date() } = {}) {
  const byName = new Map((exercises || []).map(exercise => {
    const normalized = normalizeExercise(exercise);
    return [normalizeExerciseName(normalized.name), normalized];
  }));
  const byDay = new Map();
  for (const raw of setLogs || []) {
    const set = normalizeSetLog(raw);
    if (!set.date) continue;
    const muscle = set.primaryMuscle
      || byName.get(normalizeExerciseName(set.exerciseName))?.primaryMuscle;
    if (!muscle) continue;
    const dayKey = set.date.toISOString().slice(0, 10);
    if (!byDay.has(dayKey)) byDay.set(dayKey, { date: set.date, muscles: {} });
    const entry = byDay.get(dayKey);
    entry.muscles[muscle] = (entry.muscles[muscle] || 0) + 1;
  }
  const days = [...byDay.values()].sort((a, b) => b.date - a.date);
  if (!days.length) return null;
  const { date, muscles } = days[0];
  const count = list => list.reduce((sum, muscle) => sum + (muscles[muscle] || 0), 0);
  const push = count(["chest", "shoulders", "front_delts", "side_delts", "triceps"]);
  const pull = count(["back", "rear_delts", "biceps"]);
  const legs = count(["quads", "hamstrings", "glutes", "calves"]);
  let splitDay = null;
  if (legs >= 2 && (push + pull) >= 2) splitDay = "full_body_a";
  else if (push >= 2 && pull >= 2) splitDay = "upper";
  else if (legs >= push && legs >= pull && legs > 0) splitDay = "legs";
  else if (push >= pull && push > 0) splitDay = "push";
  else if (pull > 0) splitDay = "pull";
  if (!splitDay) return null;
  return {
    split_day: splitDay,
    scheduled_date: date.toISOString().slice(0, 10),
    status: "completed",
    inferred: true,
    daysSince: dayDiff(now, date)
  };
}

// ---------------------------------------------------------------------------
// Progression: double progression + RIR
// ---------------------------------------------------------------------------

export function targetRir(exercise, { deload = false } = {}) {
  if (deload) return { min: 4, max: 5, label: "4–5" };
  const normalized = normalizeExercise(exercise);
  return normalized.isCompound
    ? { min: 1, max: 3, label: "1–3" }
    : { min: 0, max: 2, label: "0–2" };
}

export function loadIncrementKg(exercise) {
  const { equipment } = normalizeExercise(exercise);
  if (equipment.includes("barbell")) return 2.5;
  if (equipment.includes("dumbbell")) return 2;
  if (equipment.includes("machine") || equipment.includes("cable")) return 2.5;
  return 0; // bodyweight / band: progress reps or variation, not load
}

function roundToIncrement(load, increment) {
  if (!increment) return Math.round(load * 10) / 10;
  return Math.round(load / increment) * increment;
}

/**
 * Prescribe today's target from the last performance of one exercise.
 * Double progression: keep the load and add reps until every set hits the
 * top of the rep range without dropping below the target RIR floor, then
 * add the smallest load increment and rebuild reps from the bottom.
 */
export function prescribeExercise(exercise, lastSets, { plannedSets = 3, deload = false } = {}) {
  const normalized = normalizeExercise(exercise);
  const { repMin, repMax } = normalized;
  const rir = targetRir(normalized, { deload });
  const base = {
    repMin,
    repMax,
    targetRir: rir,
    targetLoadKg: null,
    aimReps: Array.from({ length: plannedSets }, () => repMin)
  };
  const sets = (lastSets || []).filter(set => Number(set.reps) > 0);
  if (!sets.length) {
    return {
      ...base,
      note: `First time logging this: pick a load you can lift for ${repMin}–${repMax} reps with ${rir.label} reps in reserve.`
    };
  }
  const lastLoad = Math.max(...sets.map(set => Number(set.loadKg ?? set.load_kg ?? 0)));
  const workingSets = sets.filter(set => Number(set.loadKg ?? set.load_kg ?? 0) === lastLoad);
  const increment = loadIncrementKg(normalized);

  if (deload) {
    return {
      ...base,
      targetLoadKg: lastLoad > 0 ? roundToIncrement(lastLoad * 0.9, increment || 0.5) : 0,
      note: `Deload: ~50% of normal sets at RIR ${rir.label}. Last time ${lastLoad} kg × ${workingSets.map(set => set.reps).join(", ")}.`
    };
  }

  const allTop = workingSets.every(set => Number(set.reps) >= repMax);
  const rirOk = workingSets.every(set => set.rir == null || Number(set.rir) >= rir.min);
  if (allTop && rirOk && increment > 0 && lastLoad > 0) {
    return {
      ...base,
      targetLoadKg: roundToIncrement(lastLoad + increment, increment),
      note: `All sets hit ${repMax} reps last time, so add ${increment} kg and rebuild from ${repMin} reps.`
    };
  }
  if (allTop && rirOk && increment === 0) {
    return {
      ...base,
      targetLoadKg: lastLoad,
      aimReps: Array.from({ length: plannedSets }, () => repMax + 2),
      note: `All sets hit ${repMax} reps: aim for ${repMax + 2} per set, or move to a harder variation.`
    };
  }
  if (workingSets.every(set => Number(set.reps) < repMin) && lastLoad > 0 && increment > 0) {
    const reduced = roundToIncrement(lastLoad * 0.95, increment);
    return {
      ...base,
      targetLoadKg: reduced < lastLoad ? reduced : lastLoad,
      note: `Every set fell below ${repMin} reps last time, so drop the load slightly and rebuild clean reps at RIR ${rir.label}.`
    };
  }
  return {
    ...base,
    targetLoadKg: lastLoad,
    aimReps: Array.from({ length: plannedSets }, (_, index) => {
      const lastReps = Number(workingSets[Math.min(index, workingSets.length - 1)]?.reps || repMin);
      return Math.min(repMax, lastReps + 1);
    }),
    note: `Same load as last time (${lastLoad} kg × ${workingSets.map(set => set.reps).join(", ")}): add a rep where you can, stopping at RIR ${rir.label}.`
  };
}

// ---------------------------------------------------------------------------
// Deload suggestion
// ---------------------------------------------------------------------------

export function readinessScore(readiness) {
  if (!readiness) return null;
  if (typeof readiness === "number") return readiness;
  const sleep = Number(readiness.sleep);
  const energy = Number(readiness.energy);
  const soreness = Number(readiness.soreness);
  const parts = [];
  if (Number.isFinite(sleep)) parts.push(sleep);
  if (Number.isFinite(energy)) parts.push(energy);
  if (Number.isFinite(soreness)) parts.push(6 - soreness); // soreness: high is bad
  if (!parts.length) return null;
  return parts.reduce((sum, value) => sum + value, 0) / parts.length;
}

/**
 * Suggest (never force) a deload when performance has dropped twice in a
 * row, 5+ weeks have passed since the last deload / training start, or
 * readiness has been low for 3+ recent days.
 */
export function suggestDeload({
  consecutivePerformanceDrops = 0,
  weeksSinceLastDeload = null,
  readiness = [],
  sessions = [],
  now = new Date()
} = {}) {
  const reasons = [];
  if (consecutivePerformanceDrops >= 2) {
    reasons.push("Performance has dropped on the last two exposures — a lighter week usually restores it.");
  }
  let weeks = weeksSinceLastDeload;
  if (weeks == null && sessions.length) {
    const dates = sessions.map(sessionDate).filter(Boolean).sort((a, b) => a - b);
    const lastDeload = sessions
      .filter(session => session.deload || session.generated_by === "rules_deload")
      .map(sessionDate).filter(Boolean).sort((a, b) => b - a)[0];
    const anchor = lastDeload || dates[0];
    if (anchor && sessions.length >= 12) {
      weeks = Math.floor((now - anchor) / (7 * 24 * 60 * 60 * 1000));
    }
  }
  if (weeks != null && weeks >= 5) {
    reasons.push(`${weeks} weeks since the last deload — blueprint guidance is a lighter week every 4–8 weeks.`);
  }
  const scores = (readiness.length ? readiness : sessions.map(session => session.readiness))
    .map(readinessScore).filter(score => score != null);
  const recent = scores.slice(-3);
  if (recent.length >= 3 && recent.every(score => score <= 2.5)) {
    reasons.push("Readiness (sleep / energy / soreness) has been low for 3+ days.");
  }
  return { deload: reasons.length > 0, reasons };
}

/**
 * Count trailing consecutive performance drops for one exercise from its
 * exposure history (oldest first), comparing total reps at the top load.
 */
export function consecutivePerformanceDrops(exposures = []) {
  const scores = exposures
    .map(sets => (sets || []).reduce((sum, set) => sum + Number(set.reps || 0), 0))
    .filter(score => score > 0);
  let drops = 0;
  for (let index = scores.length - 1; index > 0; index -= 1) {
    if (scores[index] < scores[index - 1]) drops += 1;
    else break;
  }
  return drops;
}

/**
 * Worst trailing performance-drop streak across all exercises in the log
 * history, for the deload trigger. Exposures are grouped by exercise and
 * calendar day, oldest first.
 */
export function maxConsecutivePerformanceDrops(setLogs = []) {
  const byExercise = new Map();
  for (const raw of setLogs || []) {
    const set = normalizeSetLog(raw);
    if (!set.date || !(set.reps > 0)) continue;
    const key = set.exerciseId || normalizeExerciseName(set.exerciseName);
    if (!key) continue;
    const dayKey = set.sessionId || set.date.toISOString().slice(0, 10);
    if (!byExercise.has(key)) byExercise.set(key, new Map());
    const byDay = byExercise.get(key);
    if (!byDay.has(dayKey)) byDay.set(dayKey, { date: set.date, sets: [] });
    byDay.get(dayKey).sets.push(set);
  }
  let worst = 0;
  for (const byDay of byExercise.values()) {
    const exposures = [...byDay.values()]
      .sort((a, b) => a.date - b.date)
      .map(entry => entry.sets);
    worst = Math.max(worst, consecutivePerformanceDrops(exposures));
  }
  return worst;
}

// ---------------------------------------------------------------------------
// Session building: selection + goal adjustments + prescriptions
// ---------------------------------------------------------------------------

function goalAdjustments(goal) {
  const normalized = String(goal || "").toUpperCase();
  if (normalized === "FAT_LOSS" || normalized === "WEIGHT_LOSS") return "fat_loss";
  if (normalized === "MUSCLE_GAIN") return "gain";
  return "maintain";
}

function selectForSlot(slotDef, catalogue, usedNames, lastPerformance) {
  let best = null;
  catalogue.forEach((exercise, index) => {
    if (usedNames.has(normalizeExerciseName(exercise.name))) return;
    const muscleRank = slotDef.muscles.indexOf(exercise.primaryMuscle);
    if (muscleRank < 0) return;
    let score = 100 - muscleRank * 10 - index / 1000; // catalogue order breaks ties
    if (slotDef.compound != null && exercise.isCompound === slotDef.compound) score += 10;
    if (slotDef.patterns.includes(exercise.movementPattern)) score += 8;
    if (historyFor(exercise, lastPerformance)) score += 5; // continuity for progression
    if (!best || score > best.score) best = { exercise, score };
  });
  return best?.exercise || null;
}

/**
 * Build today's suggested session from the profile, catalogue and logs.
 * Deterministic: same inputs always produce the same session.
 */
export function buildSuggestedSession({
  profile = {},
  exercises = [],
  lastSession = null,
  setLogs = [],
  sessions = [],
  readiness = [],
  consecutiveDrops = 0,
  deload = false,
  now = new Date()
} = {}) {
  const trainingDays = Number(profile.trainingDaysPerWeek || profile.training_days_per_week) || 5;
  const rotation = nextSplitDay({ trainingDaysPerWeek: trainingDays, lastSession, now });
  const template = SPLIT_DAYS[baseSplit(rotation.splitDay)];
  const catalogue = filterExercises(exercises, profile).map(normalizeExercise);
  const lastPerformance = lastPerformanceByExercise(setLogs);
  const goal = goalAdjustments(profile.goal);
  const deloadSuggestion = suggestDeload({
    consecutivePerformanceDrops: consecutiveDrops,
    readiness,
    sessions,
    now
  });

  const usedNames = new Set();
  const planned = [];
  const skippedSlots = [];
  for (const slotDef of template.slots) {
    const exercise = selectForSlot(slotDef, catalogue, usedNames, lastPerformance);
    if (!exercise) {
      skippedSlots.push(slotDef.muscles[0]);
      continue;
    }
    usedNames.add(normalizeExerciseName(exercise.name));
    let plannedSets = slotDef.sets;
    // Goal adjustments: fat loss trims accessories first and protects
    // compound volume; gaining builds compound volume toward the top of
    // the weekly range. Maintenance/recomposition keeps the template.
    if (goal === "fat_loss" && !exercise.isCompound) plannedSets = Math.max(2, plannedSets - 1);
    if (goal === "gain" && exercise.isCompound) plannedSets = Math.min(4, plannedSets + 1);
    if (deload) plannedSets = Math.max(1, Math.ceil(plannedSets / 2));
    const prescription = prescribeExercise(
      exercise,
      historyFor(exercise, lastPerformance),
      { plannedSets, deload }
    );
    planned.push({
      exerciseId: exercise.id,
      name: exercise.name,
      primaryMuscle: exercise.primaryMuscle,
      secondaryMuscles: exercise.secondaryMuscles,
      equipment: exercise.equipment,
      movementPattern: exercise.movementPattern,
      isCompound: exercise.isCompound,
      plannedSets,
      repMin: prescription.repMin,
      repMax: prescription.repMax,
      targetLoadKg: prescription.targetLoadKg,
      aimReps: prescription.aimReps,
      targetRir: prescription.targetRir,
      note: prescription.note
    });
  }

  return {
    splitDay: rotation.splitDay,
    label: rotation.label,
    focus: template.focus,
    reason: rotation.reason,
    daysSinceLast: rotation.daysSinceLast ?? null,
    completedToday: rotation.daysSinceLast === 0,
    exercises: planned,
    skippedSlots,
    weeklyHardSets: weeklyHardSets(setLogs, exercises, { now }),
    volumeTargets: WEEKLY_VOLUME_TARGETS,
    deloadSuggestion,
    deloadApplied: deload,
    goalAdjustment: goal,
    equipment: availableEquipment(profile),
    injuryFlags: injuryFlags(profile)
  };
}
