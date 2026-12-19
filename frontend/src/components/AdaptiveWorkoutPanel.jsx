import { useEffect, useMemo, useState } from "react";
import { Check, Sparkles } from "lucide-react";
import { api } from "../api";
import { buildSuggestedSession, inferLastSessionFromSetLogs, maxConsecutivePerformanceDrops } from "../lib/adaptiveWorkouts";
import { EXERCISE_CATALOGUE } from "../lib/exerciseCatalogue";
import { completeAdaptiveSession, loadAdaptiveWorkoutData } from "../lib/workoutApi";

const EQUIPMENT_OPTIONS = [
  { value: "FULL_GYM", label: "Full gym" },
  { value: "DUMBBELLS_BANDS", label: "Dumbbells + bands (home)" },
  { value: "BODYWEIGHT", label: "Bodyweight only" }
];

function muscleLabel(muscle) {
  return String(muscle || "").replaceAll("_", " ");
}

function latestCompletedSession(sessions, setLogs, catalogue) {
  const completed = (sessions || []).find(session => session.status === "completed") || null;
  const inferred = inferLastSessionFromSetLogs(setLogs, catalogue);
  if (!completed) return inferred;
  if (!inferred) return completed;
  const completedDate = new Date(completed.scheduled_date || completed.completed_at || 0);
  const inferredDate = new Date(inferred.scheduled_date || 0);
  // Legacy sets logged after the last adaptive session still count: the
  // most recent actual training decides the rotation either way.
  return inferredDate > completedDate ? inferred : completed;
}

// Phase 2b: today's adaptive session from the deterministic rules engine
// (lib/adaptiveWorkouts.js). Yesterday's logged muscles decide today's
// split; loads come from double progression on the last performance.
// Until the Phase 2b migration is applied this shows a preview from the
// bundled catalogue with saving paused, mirroring the Phase 1 food panel.
export default function AdaptiveWorkoutPanel({ days, isReadOnly = false, setToast, onSetsSaved }) {
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [error, setError] = useState("");
  const [profile, setProfile] = useState(null);
  const [dbExercises, setDbExercises] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [setLogs, setSetLogs] = useState([]);
  const [equipmentAccess, setEquipmentAccess] = useState("");
  const [deloadApplied, setDeloadApplied] = useState(false);
  const [inputs, setInputs] = useState({});
  const [readiness, setReadiness] = useState({ sleep: "", energy: "", soreness: "" });
  const [busy, setBusy] = useState(false);

  async function load() {
    const [profileResult, data] = await Promise.all([
      api.getProfile().catch(() => null),
      loadAdaptiveWorkoutData()
    ]);
    setProfile(profileResult);
    setDbExercises(data.exercises);
    setSessions(data.sessions);
    setSetLogs(data.setLogs);
    setUnavailable(data.unavailable);
  }

  useEffect(() => {
    let active = true;
    load()
      .catch(loadError => {
        if (active) setError(loadError instanceof Error ? loadError.message : "Could not load your workout history.");
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const catalogue = dbExercises.length ? dbExercises : EXERCISE_CATALOGUE;
  const effectiveProfile = useMemo(() => ({
    ...(profile || {}),
    trainingDaysPerWeek: Number(profile?.trainingDaysPerWeek) || Number(days) || 5,
    equipmentAccess: equipmentAccess || profile?.equipmentAccess || "FULL_GYM"
  }), [profile, days, equipmentAccess]);

  const suggestion = useMemo(() => buildSuggestedSession({
    profile: effectiveProfile,
    exercises: catalogue,
    lastSession: latestCompletedSession(sessions, setLogs, catalogue),
    setLogs,
    sessions,
    consecutiveDrops: maxConsecutivePerformanceDrops(setLogs),
    deload: deloadApplied
  }), [effectiveProfile, catalogue, sessions, setLogs, deloadApplied]);

  const suggestionKey = `${suggestion.splitDay}|${deloadApplied}|${effectiveProfile.equipmentAccess}|${suggestion.exercises.map(exercise => exercise.name).join(",")}`;
  useEffect(() => {
    setInputs(Object.fromEntries(suggestion.exercises.map(exercise => [
      exercise.name,
      Array.from({ length: exercise.plannedSets }, () => ({
        weightKg: exercise.targetLoadKg == null ? "" : String(exercise.targetLoadKg),
        reps: "",
        rir: ""
      }))
    ])));
    // Reset the log form only when the suggested session itself changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suggestionKey]);

  const weeklyVolume = Object.entries(suggestion.weeklyHardSets)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6);
  const loggingDisabled = unavailable || isReadOnly || suggestion.completedToday || busy;

  function updateSet(exerciseName, setIndex, field, value) {
    setInputs(current => ({
      ...current,
      [exerciseName]: (current[exerciseName] || []).map((set, index) =>
        index === setIndex ? { ...set, [field]: value } : set)
    }));
  }

  async function completeSession() {
    const loggedExercises = suggestion.exercises
      .map(exercise => ({
        ...exercise,
        sets: (inputs[exercise.name] || [])
          .filter(set => String(set.reps).trim() !== "")
          .map(set => ({
            weightKg: String(set.weightKg).trim() === "" ? 0 : set.weightKg,
            reps: set.reps,
            rir: set.rir
          }))
      }))
      .filter(exercise => exercise.sets.length > 0);
    const readinessPayload = Object.fromEntries(
      Object.entries(readiness)
        .filter(([, value]) => value !== "")
        .map(([key, value]) => [key, Number(value)])
    );
    setBusy(true);
    setError("");
    try {
      const result = await completeAdaptiveSession(suggestion, loggedExercises, {
        readiness: Object.keys(readinessPayload).length ? readinessPayload : null
      });
      if (result.unavailable) {
        setUnavailable(true);
        setToast("The workout library is not set up on the server yet, so this session could not be saved.");
        return;
      }
      onSetsSaved?.(result.savedSets);
      setToast(`${suggestion.label} session saved. Tomorrow's suggestion now follows from it.`);
      await load();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Session could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel" style={{ marginBottom: "16px" }} aria-label="Today's suggested session">
      <div className="panel-heading">
        <div>
          <h3>
            <Sparkles size={15} style={{ verticalAlign: "-2px", marginRight: "6px", color: "var(--lime)" }} />
            {suggestion.completedToday
              ? `Tomorrow's suggested session: ${suggestion.label}`
              : `Today's suggested session: ${suggestion.label}`}
          </h3>
          <p className="muted">{suggestion.reason}</p>
        </div>
        <label style={{ display: "grid", gap: "4px", fontSize: "10px", color: "var(--muted)" }}>
          EQUIPMENT
          <select
            value={effectiveProfile.equipmentAccess}
            onChange={event => setEquipmentAccess(event.target.value)}
            aria-label="Equipment for suggested session"
            style={{ width: "auto", padding: "8px 10px" }}
          >
            {EQUIPMENT_OPTIONS.map(option => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </label>
      </div>

      {loading && <p className="muted">Building today's session from your logs…</p>}
      {unavailable && !loading && (
        <p className="muted" role="status" style={{ lineHeight: 1.6 }}>
          The workout library is not set up on the server yet, so this is a preview and
          saving is paused. Your existing workout plan and set logging below still work.
        </p>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {isReadOnly && (
        <p className="muted">Viewing a past date — switch to Today to log this session.</p>
      )}

      {!loading && suggestion.deloadSuggestion.deload && !suggestion.completedToday && (
        <div style={{ border: "1px solid var(--line)", borderRadius: "10px", padding: "12px", marginBottom: "14px", background: "#141a15" }}>
          <strong style={{ fontSize: "12px" }}>Deload suggested</strong>
          {suggestion.deloadSuggestion.reasons.map(reason => (
            <p key={reason} className="muted" style={{ margin: "4px 0", fontSize: "11px", lineHeight: 1.5 }}>{reason}</p>
          ))}
          <button
            type="button"
            className="secondary"
            style={{ marginTop: "8px", padding: "8px 12px" }}
            onClick={() => setDeloadApplied(current => !current)}
          >
            {deloadApplied ? "Use normal session instead" : "Apply deload (half sets, RIR 4–5)"}
          </button>
        </div>
      )}

      {!loading && weeklyVolume.length > 0 && (
        <p className="muted" style={{ fontSize: "11px", marginBottom: "12px" }}>
          Hard sets, last 7 days: {weeklyVolume.map(([muscle, sets]) =>
            `${muscleLabel(muscle)} ${Number.isInteger(sets) ? sets : sets.toFixed(1)}`).join(" · ")}
        </p>
      )}

      {!loading && (
        <div className="exercise-list">
          {suggestion.exercises.map((exercise, exerciseIndex) => (
            <div key={exercise.name} style={{ borderBottom: "1px solid var(--line)", padding: "12px 0" }}>
              <div className="exercise-row" style={{ borderBottom: 0, padding: 0 }}>
                <div className="exercise-index">{String(exerciseIndex + 1).padStart(2, "0")}</div>
                <div className="exercise-info">
                  <strong>{exercise.name}</strong>
                  <span className="muted">
                    {muscleLabel(exercise.primaryMuscle)} · {exercise.plannedSets} sets × {exercise.repMin}–{exercise.repMax} reps
                    {exercise.targetLoadKg == null
                      ? " · choose load"
                      : ` · target ${exercise.targetLoadKg} kg`}
                    {` · RIR ${exercise.targetRir.label}`}
                  </span>
                  <span className="muted">{exercise.note}</span>
                </div>
              </div>
              {!suggestion.completedToday && (
                <div style={{ display: "grid", gap: "6px", margin: "10px 0 2px 43px" }}>
                  {(inputs[exercise.name] || []).map((set, setIndex) => (
                    <div key={setIndex} style={{ display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" }}>
                      <span className="muted" style={{ fontSize: "10px", width: "38px" }}>Set {setIndex + 1}</span>
                      <input
                        aria-label={`${exercise.name} set ${setIndex + 1} weight in kg`}
                        placeholder="kg"
                        type="number"
                        min="0"
                        max="1500"
                        step="0.5"
                        disabled={loggingDisabled}
                        value={set.weightKg}
                        onChange={event => updateSet(exercise.name, setIndex, "weightKg", event.target.value)}
                        style={{ width: "76px", padding: "8px", textAlign: "center" }}
                      />
                      <input
                        aria-label={`${exercise.name} set ${setIndex + 1} reps`}
                        placeholder={`reps (aim ${exercise.aimReps[setIndex] ?? exercise.repMin})`}
                        type="number"
                        min="1"
                        max="100"
                        disabled={loggingDisabled}
                        value={set.reps}
                        onChange={event => updateSet(exercise.name, setIndex, "reps", event.target.value)}
                        style={{ width: "118px", padding: "8px", textAlign: "center" }}
                      />
                      <input
                        aria-label={`${exercise.name} set ${setIndex + 1} reps in reserve`}
                        placeholder="RIR"
                        type="number"
                        min="0"
                        max="10"
                        disabled={loggingDisabled}
                        value={set.rir}
                        onChange={event => updateSet(exercise.name, setIndex, "rir", event.target.value)}
                        style={{ width: "64px", padding: "8px", textAlign: "center" }}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {!loading && suggestion.skippedSlots.length > 0 && (
        <p className="muted" style={{ fontSize: "11px", marginTop: "10px" }}>
          No suitable {suggestion.skippedSlots.map(muscleLabel).join(", ")} exercise for your
          equipment/injury flags, so that slot was skipped rather than guessed.
        </p>
      )}

      {!loading && !suggestion.completedToday && (
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap", marginTop: "16px" }}>
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            {["sleep", "energy", "soreness"].map(key => (
              <label key={key} style={{ display: "grid", gap: "4px", fontSize: "10px", color: "var(--muted)", textTransform: "capitalize" }}>
                {key} (1–5, optional)
                <select
                  value={readiness[key]}
                  disabled={loggingDisabled}
                  onChange={event => setReadiness(current => ({ ...current, [key]: event.target.value }))}
                  aria-label={`${key} readiness`}
                  style={{ width: "auto", padding: "8px 10px" }}
                >
                  <option value="">—</option>
                  {[1, 2, 3, 4, 5].map(value => <option key={value} value={value}>{value}</option>)}
                </select>
              </label>
            ))}
          </div>
          <button type="button" className="primary" disabled={loggingDisabled} onClick={completeSession}>
            <Check size={15} /> {busy ? "Saving…" : `Complete ${suggestion.label} session`}
          </button>
        </div>
      )}

      <p className="muted" style={{ fontSize: "10px", marginTop: "12px", lineHeight: 1.5 }}>
        Rules-based suggestion from your actual logs (split rotation, double progression, RIR) —
        swap or skip anything that does not feel right. General fitness guidance, not medical advice.
      </p>
    </section>
  );
}
