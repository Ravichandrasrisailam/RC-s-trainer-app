import { useEffect, useMemo, useState } from "react";
import { Plus, RefreshCw, Sparkles } from "lucide-react";
import { api } from "../api";
import {
  computeRemaining,
  normaliseAllergies,
  normaliseDietaryPreference,
  suggestRestOfToday
} from "../lib/adaptiveMeals";

// Phase 2a "Rest of today": deterministic suggestions sized to the macros
// still remaining. No AI involved — foods are filtered by dietary
// preference + allergies and portion-scaled in lib/adaptiveMeals.js.
// Logging a suggestion writes to meal_log_items (same table as database
// search logging), so progress bars and remaining macros update together
// and nothing is double-counted.

const ALLERGY_OPTIONS = [
  { tag: "milk", label: "Milk / dairy" },
  { tag: "egg", label: "Egg" },
  { tag: "peanut", label: "Peanut" },
  { tag: "tree_nut", label: "Tree nuts" },
  { tag: "gluten", label: "Gluten / wheat" },
  { tag: "soy", label: "Soy" },
  { tag: "fish", label: "Fish" },
  { tag: "shellfish", label: "Shellfish" },
  { tag: "sesame", label: "Sesame" }
];

const ALLERGY_STORAGE_KEY = "rc-trainer-allergies";

function loadStoredAllergies(profile) {
  // Profile allergies win when present (future profile field); until then
  // the chips below are remembered on this device only.
  const fromProfile = normaliseAllergies(profile?.allergies);
  if (fromProfile.length > 0) return fromProfile;
  try {
    return normaliseAllergies(JSON.parse(window.localStorage.getItem(ALLERGY_STORAGE_KEY) || "[]"));
  } catch {
    return [];
  }
}

function formatNumber(value) {
  const number = Number(value || 0);
  return Number.isInteger(number) ? String(number) : number.toFixed(1);
}

const DIET_LABELS = {
  NON_VEG: "non-vegetarian",
  VEG: "vegetarian",
  EGGETARIAN: "eggetarian",
  VEGAN: "vegan"
};

export default function RestOfTodayPanel({ profile, foods, items, legacyMeals = [], targets, unavailable, onLogged }) {
  const [seed, setSeed] = useState(0);
  const [allergies, setAllergies] = useState(() => loadStoredAllergies(profile));
  const [busyKey, setBusyKey] = useState("");
  const [error, setError] = useState("");
  const [loggedKeys, setLoggedKeys] = useState(() => new Set());

  useEffect(() => {
    try {
      window.localStorage.setItem(ALLERGY_STORAGE_KEY, JSON.stringify(allergies));
    } catch {
      // Device storage is a convenience only; suggestions still respect the
      // chips for this session.
    }
  }, [allergies]);

  // Fresh ideas may legitimately repeat a food logged from an earlier set.
  useEffect(() => { setLoggedKeys(new Set()); }, [seed]);

  const dietaryPreference = normaliseDietaryPreference(profile?.dietaryPreference);
  const remaining = useMemo(
    () => computeRemaining({ targets, items, legacyMeals }),
    [targets, items, legacyMeals]
  );
  const eatenNames = useMemo(
    () => items.map(item => item.name).filter(Boolean),
    [items]
  );
  const result = useMemo(
    () => (unavailable || foods.length === 0
      ? { status: "unavailable", meals: [], notes: [] }
      : suggestRestOfToday({
          foods,
          remaining,
          dietaryPreference,
          allergies,
          seed,
          eatenNames
        })),
    [unavailable, foods, remaining, dietaryPreference, allergies, seed, eatenNames]
  );

  function toggleAllergy(tag) {
    setAllergies(previous => (previous.includes(tag)
      ? previous.filter(entry => entry !== tag)
      : [...previous, tag]));
  }

  async function logSuggestion(meal, item) {
    const key = `${meal.slot}:${item.name}`;
    if (busyKey || loggedKeys.has(key)) return;
    setBusyKey(key);
    setError("");
    try {
      const mealType = ["Breakfast", "Lunch", "Dinner", "Snack"].includes(meal.slot) ? meal.slot : "Meal";
      const saved = await api.logMealItem({
        foodId: item.foodId,
        mealType,
        quantity_g: item.quantity_g,
        source: "adaptive_suggestion",
        ...item.macros
      });
      if (saved.unavailable) {
        setError("The food database is not set up on the server yet, so this could not be logged.");
      } else if (saved.item) {
        setLoggedKeys(previous => new Set(previous).add(key));
        onLogged?.(saved.item);
      }
    } catch (logError) {
      setError(logError instanceof Error ? logError.message : "Could not log this suggestion.");
    } finally {
      setBusyKey("");
    }
  }

  async function logWholeMeal(meal) {
    for (const item of meal.items) {
      // Sequential on purpose: each log updates remaining macros, and a
      // failure halfway should not silently log the rest twice on retry.
      // eslint-disable-next-line no-await-in-loop
      await logSuggestion(meal, item);
    }
  }

  const remainingChips = remaining.hasTargets
    ? [
        ["Calories left", remaining.remaining.kcal, "kcal"],
        ["Protein left", remaining.remaining.protein_g, "g"],
        ["Carbs left", remaining.remaining.carbs_g, "g"],
        ["Fat left", remaining.remaining.fat_g, "g"],
        ["Fibre left", remaining.remaining.fibre_g, "g"]
      ].filter(([, value]) => value != null)
    : [];

  return (
    <section className="panel adaptive-panel">
      <div className="panel-heading">
        <div>
          <h3>Rest of today</h3>
          <p className="muted">
            Suggestions sized to the macros you still need, respecting your{" "}
            {DIET_LABELS[dietaryPreference]} preference{allergies.length ? " and allergies" : ""}.
            Calculated from the food database — no AI estimates.
          </p>
        </div>
        <button
          type="button"
          className="secondary adaptive-refresh"
          onClick={() => setSeed(previous => previous + 1)}
          disabled={unavailable || foods.length === 0}
        >
          <RefreshCw size={14} /> Different ideas
        </button>
      </div>

      {unavailable ? (
        <p className="muted food-log-note" role="status">
          Suggestions need the food database, which is not set up on the server yet.
        </p>
      ) : (
        <>
          {remainingChips.length > 0 && (
            <div className="adaptive-remaining" aria-label="Remaining macros today">
              {remainingChips.map(([label, value, unit]) => (
                <div key={label} className={value < 0 ? "adaptive-chip over" : "adaptive-chip"}>
                  <span className="muted">{label}</span>
                  <strong>{value < 0 ? `${formatNumber(-value)} ${unit} over` : `${formatNumber(value)} ${unit}`}</strong>
                </div>
              ))}
            </div>
          )}

          <div className="adaptive-allergies">
            <span className="muted">ALLERGIES TO AVOID</span>
            <div className="adaptive-allergy-chips">
              {ALLERGY_OPTIONS.map(option => (
                <button
                  key={option.tag}
                  type="button"
                  className={allergies.includes(option.tag) ? "adaptive-allergy-chip active" : "adaptive-allergy-chip"}
                  aria-pressed={allergies.includes(option.tag)}
                  onClick={() => toggleAllergy(option.tag)}
                >
                  {option.label}
                </button>
              ))}
            </div>
            <p className="muted food-log-note">
              Remembered on this device for now. Allergy filtering uses the tags on each food in the database.
            </p>
          </div>

          {error && <p className="error" role="alert">{error}</p>}
          {result.notes.map(note => (
            <p key={note} className="muted food-log-note">{note}</p>
          ))}

          {result.meals.map(meal => (
            <div key={meal.slot} className="adaptive-meal">
              <div className="adaptive-meal-heading">
                <h4><Sparkles size={14} /> {meal.slot}</h4>
                <span className="muted">
                  {formatNumber(meal.totals.kcal)} kcal · {formatNumber(meal.totals.protein_g)}g protein
                </span>
                {meal.items.length > 1 && (
                  <button
                    type="button"
                    className="secondary"
                    disabled={Boolean(busyKey)}
                    onClick={() => logWholeMeal(meal)}
                  >
                    Log all
                  </button>
                )}
              </div>
              <div className="meal-list">
                {meal.items.map(item => {
                  const key = `${meal.slot}:${item.name}`;
                  const logged = loggedKeys.has(key);
                  return (
                    <div className="meal-item" key={key}>
                      <div className="meal-info">
                        <strong>{item.name} · {formatNumber(item.quantity_g)}g</strong>
                        <span className="muted">{item.reason}</span>
                      </div>
                      <div className="meal-macros">
                        <strong>{formatNumber(item.macros.kcal)} kcal</strong>
                        <span className="muted">
                          {formatNumber(item.macros.protein_g)}g protein · {formatNumber(item.macros.carbs_g)}g carbs ·{" "}
                          {formatNumber(item.macros.fat_g)}g fat · {formatNumber(item.macros.fibre_g)}g fibre
                        </span>
                      </div>
                      <button
                        type="button"
                        className="primary adaptive-log-button"
                        disabled={Boolean(busyKey) || logged}
                        onClick={() => logSuggestion(meal, item)}
                      >
                        <Plus size={14} /> {logged ? "Logged" : busyKey === key ? "Logging…" : "Log"}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}

          <p className="muted food-log-note">
            General fitness guidance, not medical advice. Portions are starting points — log what you actually eat.
          </p>
        </>
      )}
    </section>
  );
}
