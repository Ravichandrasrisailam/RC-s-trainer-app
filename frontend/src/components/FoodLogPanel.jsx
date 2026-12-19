import { useEffect, useMemo, useState } from "react";
import { Apple, Plus, Search, Trash2 } from "lucide-react";
import { api } from "../api";
import { ProgressBar } from "./ui";
import { computeDailyTargets } from "../lib/targets";
import { macrosForGrams, progressPercent, searchFoods, sumItems } from "../lib/nutrition";
import RestOfTodayPanel from "./RestOfTodayPanel";
import FreeTextLogPanel from "./FreeTextLogPanel";

const MEAL_TYPES = ["Breakfast", "Lunch", "Dinner", "Snack", "Pre-workout", "Post-workout", "Meal"];

function formatNumber(value) {
  const number = Number(value || 0);
  return Number.isInteger(number) ? String(number) : number.toFixed(1);
}

function TargetRow({ label, consumed, target, unit, color }) {
  const progress = progressPercent(consumed, target);
  return (
    <div className="food-target-row">
      <div className="macro-row">
        <span>{label}</span>
        <strong>
          {formatNumber(consumed)}
          {target ? ` / ${formatNumber(target)} ${unit}` : ` ${unit}`}
          {progress.ratio != null ? ` · ${Math.round(progress.ratio * 100)}%` : ""}
        </strong>
      </div>
      <ProgressBar value={consumed} target={target} color={color} />
    </div>
  );
}

// Phase 1 food-database logging + Phase 2a adaptive panels. Search, typed
// logging and "rest of today" suggestions all write to meal_log_items and
// share this component's state, so logging anywhere refreshes the progress
// bars and remaining macros everywhere. `legacyMeals` are today's old
// meal_logs rows (pre-Phase-2a AI estimates); they count towards today's
// totals exactly once alongside the database items.
export default function FoodLogPanel({ profile, legacyMeals = [] }) {
  const [foods, setFoods] = useState([]);
  const [items, setItems] = useState([]);
  const [unavailable, setUnavailable] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(null);
  const [grams, setGrams] = useState("");
  const [mealType, setMealType] = useState("Meal");
  const [busy, setBusy] = useState(false);

  const computedTargets = useMemo(() => computeDailyTargets(profile || {}), [profile]);
  const targets = computedTargets.kcal != null
    ? computedTargets
    : {
        kcal: Number(profile?.caloriesTarget) || null,
        protein_g: Number(profile?.proteinTargetG ?? profile?.proteinTarget) || null,
        carbs_g: null,
        fat_g: null,
        fibre_g: null,
        basis: { assumptions: [] }
      };
  const assumptions = computedTargets.basis?.assumptions || [];
  const totals = useMemo(() => sumItems([...items, ...legacyMeals]), [items, legacyMeals]);
  const results = useMemo(
    () => (query.trim() ? searchFoods(foods, query).slice(0, 8) : []),
    [foods, query]
  );
  const preview = selected && Number(grams) > 0 ? macrosForGrams(selected, Number(grams)) : null;

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [foodResult, itemResult] = await Promise.all([
          api.listFoods(),
          api.getTodayMealItems()
        ]);
        if (!active) return;
        setFoods(foodResult.foods);
        setItems(itemResult.items);
        setUnavailable(foodResult.unavailable || itemResult.unavailable);
      } catch (loadError) {
        if (active) setError(loadError instanceof Error ? loadError.message : "Could not load the food database.");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, []);

  // The old estimate / planned-meal flow now writes to meal_log_items too
  // (api.logMeal) and announces it, so remaining macros refresh without a
  // page reload instead of going stale.
  useEffect(() => {
    let active = true;
    async function refreshItems() {
      try {
        const itemResult = await api.getTodayMealItems();
        if (!active) return;
        setItems(itemResult.items);
        if (itemResult.unavailable) setUnavailable(true);
      } catch {
        // Keep showing the last known items; the next log will retry.
      }
    }
    window.addEventListener("rc-trainer:meal-logged", refreshItems);
    return () => {
      active = false;
      window.removeEventListener("rc-trainer:meal-logged", refreshItems);
    };
  }, []);

  function handleLogged(item) {
    setItems(previous => (previous.some(existing => existing.id === item.id) ? previous : [...previous, item]));
  }

  // Persist today's computed targets once (insert-only; first save for the
  // date wins). Failure here never blocks logging.
  useEffect(() => {
    if (computedTargets.kcal == null) return;
    api.saveDailyTargets(computedTargets).catch(() => {});
  }, [computedTargets]);

  function chooseFood(food) {
    setSelected(food);
    setGrams(food.portion_grams ? String(food.portion_grams) : "100");
    setQuery(food.name);
    setError("");
  }

  async function logSelected() {
    if (!selected || !preview || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await api.logMealItem({
        foodId: selected.id,
        mealType,
        quantity_g: Number(grams),
        ...preview
      });
      if (result.unavailable) {
        setUnavailable(true);
      } else if (result.item) {
        setItems(previous => [...previous, result.item]);
        setSelected(null);
        setQuery("");
        setGrams("");
      }
    } catch (logError) {
      setError(logError instanceof Error ? logError.message : "Could not log this food.");
    } finally {
      setBusy(false);
    }
  }

  async function deleteItem(id) {
    setError("");
    try {
      const result = await api.deleteMealItem(id);
      if (result.unavailable) {
        setUnavailable(true);
      } else if (result.deleted) {
        setItems(previous => previous.filter(item => item.id !== id));
      }
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "Could not delete this item.");
    }
  }

  return (
    <>
    <section className="panel food-log-panel">
      <div className="panel-heading">
        <div>
          <h3>Log food from the database</h3>
          <p className="muted">Search a food, set the portion in grams, and macros are calculated from the database — no estimates.</p>
        </div>
        <span className="tag">Today</span>
      </div>

      {unavailable && (
        <p className="muted food-log-note" role="status">
          The food database is not set up on the server yet, so search and logging here are paused.
          Your existing meal logging below still works and still counts towards today's totals.
        </p>
      )}
      {error && <p className="error" role="alert">{error}</p>}

      <div className="food-log-search">
        <label className="food-log-field">
          <span className="muted">SEARCH FOOD</span>
          <span className="food-log-input-wrap">
            <Search size={14} />
            <input
              type="search"
              value={query}
              disabled={unavailable || loading}
              onChange={event => { setQuery(event.target.value); setSelected(null); }}
              placeholder={loading ? "Loading foods…" : "e.g. idli, paneer, chicken breast"}
              aria-label="Search food"
            />
          </span>
        </label>
        <label className="food-log-field">
          <span className="muted">PORTION (GRAMS)</span>
          <input
            type="number"
            min="1"
            max="5000"
            inputMode="decimal"
            value={grams}
            disabled={!selected}
            onChange={event => setGrams(event.target.value)}
            aria-label="Portion in grams"
          />
        </label>
        <label className="food-log-field">
          <span className="muted">MEAL</span>
          <select value={mealType} onChange={event => setMealType(event.target.value)} aria-label="Meal type">
            {MEAL_TYPES.map(type => <option key={type} value={type}>{type}</option>)}
          </select>
        </label>
        <button className="primary" disabled={!selected || !preview || busy || unavailable} onClick={logSelected}>
          <Plus size={14} /> {busy ? "Logging…" : "Log food"}
        </button>
      </div>

      {query.trim() && !selected && !unavailable && (
        <div className="food-log-results">
          {results.length === 0 ? (
            <p className="muted">No foods match “{query.trim()}” yet.</p>
          ) : results.map(food => (
            <button key={food.id} type="button" className="food-log-result" onClick={() => chooseFood(food)}>
              <span>
                <strong>{food.name}</strong>
                <small className="muted">
                  {food.portion_label ? `${food.portion_label} · ` : ""}
                  {formatNumber(food.kcal_per_100g)} kcal / 100g · {formatNumber(food.protein_g_per_100g)}g protein
                </small>
              </span>
            </button>
          ))}
        </div>
      )}

      {selected && preview && (
        <p className="muted food-log-note">
          {selected.name} · {formatNumber(grams)}g = {formatNumber(preview.kcal)} kcal · {formatNumber(preview.protein_g)}g protein ·{" "}
          {formatNumber(preview.carbs_g)}g carbs · {formatNumber(preview.fat_g)}g fat · {formatNumber(preview.fibre_g)}g fibre
          {selected.portion_label ? ` (usual portion: ${selected.portion_label}${selected.portion_grams ? ` ≈ ${formatNumber(selected.portion_grams)}g` : ""})` : ""}
        </p>
      )}

      <div className="food-targets">
        <TargetRow label="Calories" consumed={totals.kcal} target={targets.kcal} unit="kcal" color="amber" />
        <TargetRow label="Protein" consumed={totals.protein_g} target={targets.protein_g} unit="g" color="mint" />
        <TargetRow label="Carbs" consumed={totals.carbs_g} target={targets.carbs_g} unit="g" color="lime" />
        <TargetRow label="Fat" consumed={totals.fat_g} target={targets.fat_g} unit="g" color="blue" />
        <TargetRow label="Fibre" consumed={totals.fibre_g} target={targets.fibre_g} unit="g" color="mint" />
      </div>
      {(assumptions.includes("sex_unknown_neutral_bmr_constant") || assumptions.includes("age_assumed_30")) && (
        <p className="muted food-log-note">
          Targets are estimated from your height, weight, goal and activity. Sex and age are not in your
          profile yet, so neutral assumptions are used for now.
        </p>
      )}

      <div className="meal-list">
        {items.length === 0 ? (
          <p className="muted">{unavailable ? "Food-database items will appear here once the database is set up." : "No database foods logged today yet."}</p>
        ) : items.map(item => (
          <div className="meal-item" key={item.id}>
            <div className="meal-dot"><Apple size={17} /></div>
            <div className="meal-info">
              <strong>{item.name}</strong>
              <span className="muted">
                {item.mealType} · {item.foodId ? `${formatNumber(item.quantity_g)}g` : "estimated portion"}
              </span>
            </div>
            <div className="meal-macros">
              <strong>{formatNumber(item.kcal)} kcal</strong>
              <span className="muted">{formatNumber(item.protein_g)}g protein · {formatNumber(item.carbs_g)}g carbs · {formatNumber(item.fat_g)}g fat</span>
            </div>
            <button
              type="button"
              className="icon-button"
              aria-label={`Delete ${item.name}`}
              onClick={() => deleteItem(item.id)}
            >
              <Trash2 size={15} />
            </button>
          </div>
        ))}
      </div>
    </section>
    <FreeTextLogPanel foods={foods} unavailable={unavailable} onLogged={handleLogged} />
    <RestOfTodayPanel
      profile={profile}
      foods={foods}
      items={items}
      legacyMeals={legacyMeals}
      targets={targets}
      unavailable={unavailable}
      onLogged={handleLogged}
    />
    </>
  );
}
