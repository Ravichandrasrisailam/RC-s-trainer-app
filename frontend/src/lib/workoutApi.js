/**
 * Phase 2b adaptive-workout data access.
 *
 * Kept in its own module (instead of growing api.js) so Phase 2a meal work
 * and this branch touch as few shared files as possible. Mirrors the
 * Phase 1 pattern: until the migration is applied, reads report
 * `unavailable: true` instead of throwing, so the rest of the app keeps
 * working and the panel can explain itself.
 */
import { supabase } from "../supabaseClient";
import { localDateString } from "./activity";

export function isMissingTableError(error) {
  if (!error) return false;
  const message = String(error.message || "").toLowerCase();
  return error.code === "42P01"
    || error.code === "42703"
    || error.code === "PGRST204"
    || error.code === "PGRST205"
    || message.includes("schema cache")
    || (message.includes("relation") && message.includes("does not exist"))
    || (message.includes("column") && message.includes("does not exist"));
}

async function currentUser() {
  const { data, error } = await supabase.auth.getUser();
  if (error) throw error;
  if (!data.user) throw new Error("Your session has expired. Please sign in again.");
  return data.user;
}

/**
 * Catalogue + recent sessions + set-log history for the rules engine.
 * Set logs fall back to the legacy column set when the Phase 2b columns
 * are not there yet, so target loads can still use existing history.
 */
export async function loadAdaptiveWorkoutData() {
  const user = await currentUser();
  const [exerciseResult, sessionResult, setResult] = await Promise.all([
    supabase.from("exercises").select("*").order("name", { ascending: true }).limit(500),
    supabase.from("workout_sessions")
      .select("*")
      .eq("user_id", user.id)
      .order("scheduled_date", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(60),
    supabase.from("workout_set_logs")
      .select("id,workout_day,exercise_name,load_kg,reps,rir,exercise_id,session_id,primary_muscle,logged_at")
      .eq("user_id", user.id)
      .order("logged_at", { ascending: false })
      .limit(400)
  ]);

  const unavailable = isMissingTableError(exerciseResult.error)
    || isMissingTableError(sessionResult.error)
    || isMissingTableError(setResult.error);
  for (const result of [exerciseResult, sessionResult]) {
    if (result.error && !isMissingTableError(result.error)) throw result.error;
  }

  let setLogs = setResult.data || [];
  if (setResult.error) {
    if (!isMissingTableError(setResult.error)) throw setResult.error;
    const legacy = await supabase.from("workout_set_logs")
      .select("id,workout_day,exercise_name,load_kg,reps,logged_at")
      .eq("user_id", user.id)
      .order("logged_at", { ascending: false })
      .limit(400);
    if (legacy.error) throw legacy.error;
    setLogs = legacy.data || [];
  }

  return {
    exercises: exerciseResult.data || [],
    sessions: sessionResult.data || [],
    setLogs,
    unavailable
  };
}

function validateLoggedSets(exercises) {
  let total = 0;
  for (const exercise of exercises) {
    for (const set of exercise.sets) {
      const weight = Number(set.weightKg);
      const reps = Number(set.reps);
      const rir = set.rir === "" || set.rir == null ? null : Number(set.rir);
      if (!Number.isFinite(weight) || weight < 0 || weight > 1500
        || !Number.isInteger(reps) || reps < 1 || reps > 100
        || (rir != null && (!Number.isInteger(rir) || rir < 0 || rir > 10))) {
        throw new Error(`Check the ${exercise.name} sets: load 0–1,500 kg, reps 1–100, RIR 0–10.`);
      }
      total += 1;
    }
  }
  if (total === 0) throw new Error("Log at least one set before completing the session.");
  return total;
}

/**
 * Save a completed adaptive session: workout_sessions row, its planned
 * exercises, and one workout_set_logs row per logged set (so the sets also
 * appear in the existing Recent Workout History). On any failure the
 * session row is deleted again, cascading to its children.
 */
export async function completeAdaptiveSession(suggestion, loggedExercises, { readiness = null } = {}) {
  validateLoggedSets(loggedExercises);
  const user = await currentUser();
  const today = localDateString();

  const { data: session, error: sessionError } = await supabase
    .from("workout_sessions")
    .insert({
      user_id: user.id,
      scheduled_date: today,
      split_day: suggestion.splitDay,
      status: "completed",
      generated_by: suggestion.deloadApplied ? "rules_deload" : "rules",
      reason: suggestion.reason || null,
      readiness,
      completed_at: new Date().toISOString()
    })
    .select("*")
    .single();
  if (sessionError) {
    if (isMissingTableError(sessionError)) return { session: null, savedSets: [], unavailable: true };
    throw sessionError;
  }

  try {
    const plannedByName = new Map(suggestion.exercises.map(exercise => [exercise.name, exercise]));
    const { data: sessionExercises, error: exerciseError } = await supabase
      .from("workout_session_exercises")
      .insert(loggedExercises.map((exercise, index) => {
        const planned = plannedByName.get(exercise.name) || exercise;
        return {
          session_id: session.id,
          user_id: user.id,
          exercise_id: planned.exerciseId || null,
          exercise_name: exercise.name,
          primary_muscle: planned.primaryMuscle || null,
          order_index: index,
          planned_sets: planned.plannedSets || exercise.sets.length,
          planned_rep_min: planned.repMin ?? null,
          planned_rep_max: planned.repMax ?? null,
          planned_weight_kg: planned.targetLoadKg ?? null,
          target_rir_min: planned.targetRir?.min ?? null,
          target_rir_max: planned.targetRir?.max ?? null
        };
      }))
      .select("id,exercise_name,order_index");
    if (exerciseError) throw exerciseError;

    const sessionExerciseByIndex = new Map(
      (sessionExercises || []).map(row => [row.order_index, row.id])
    );
    const setRows = [];
    loggedExercises.forEach((exercise, exerciseIndex) => {
      const planned = plannedByName.get(exercise.name) || exercise;
      exercise.sets.forEach((set, setIndex) => {
        setRows.push({
          user_id: user.id,
          workout_day: suggestion.label,
          exercise_name: exercise.name,
          load_kg: Number(set.weightKg),
          reps: Number(set.reps),
          rir: set.rir === "" || set.rir == null ? null : Number(set.rir),
          session_id: session.id,
          session_exercise_id: sessionExerciseByIndex.get(exerciseIndex) || null,
          exercise_id: planned.exerciseId || null,
          set_index: setIndex + 1,
          primary_muscle: planned.primaryMuscle || null
        });
      });
    });

    const { data: savedSets, error: setError } = await supabase
      .from("workout_set_logs")
      .insert(setRows)
      .select("id,workout_day,exercise_name,load_kg,reps,logged_at");
    if (setError) throw setError;

    return { session, savedSets: savedSets || [], unavailable: false };
  } catch (error) {
    // Best-effort cleanup so a half-saved session never drives tomorrow's
    // rotation; the original error is what the user sees.
    await supabase.from("workout_sessions").delete().eq("id", session.id).eq("user_id", user.id);
    if (isMissingTableError(error)) return { session: null, savedSets: [], unavailable: true };
    throw error;
  }
}
