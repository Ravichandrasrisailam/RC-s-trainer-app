import { useMemo, useState } from "react";
import { Check, Search, Trash2 } from "lucide-react";
import { api } from "../api";
import { macrosForGrams } from "../lib/nutrition";
import { parseFoodText } from "../lib/foodTextParser";

// Phase 2a free-text logging: type what you ate ("200g idli",
// "2 idli and sambar", "1 bowl dal, 2 roti"), the deterministic parser
// matches foods from the database, and NOTHING is logged until the user
// reviews/edits the parsed items and confirms. Unknown foods block logging
// until removed; ambiguous matches (e.g. "dal") offer alternatives.

const MEAL_TYPES = ["Breakfast", "Lunch", "Dinner", "Snack", "Pre-workout", "Post-workout", "Meal"];

function formatNumber(value) {
  const number = Number(value || 0);
  return Number.isInteger(number) ? String(number) : number.toFixed(1);
}

export default function FreeTextLogPanel({ foods, unavailable, onLogged }) {
  const [text, setText] = useState("");
  const [parsed, setParsed] = useState(null);
  const [mealType, setMealType] = useState("Meal");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const items = parsed?.items || [];
  const hasUnknown = items.some(item => item.unknown);
  const totals = useMemo(
    () => items.reduce((sum, item) => {
      if (!item.macros) return sum;
      return {
        kcal: sum.kcal + item.macros.kcal,
        protein_g: sum.protein_g + item.macros.protein_g
      };
    }, { kcal: 0, protein_g: 0 }),
    [items]
  );

  function runParse() {
    setError("");
    setNotice("");
    setParsed(parseFoodText(text, foods));
  }

  function updateItem(index, changes) {
    setParsed(previous => ({
      ...previous,
      items: previous.items.map((item, itemIndex) => {
        if (itemIndex !== index) return item;
        const next = { ...item, ...changes };
        next.macros = next.food && Number(next.quantity_g) > 0
          ? macrosForGrams(next.food, Number(next.quantity_g))
          : null;
        return next;
      })
    }));
  }

  function chooseAlternative(index, foodId) {
    const item = items[index];
    const food = [item.food, ...item.alternatives].find(candidate => String(candidate?.id) === String(foodId));
    if (!food) return;
    updateItem(index, {
      food,
      foodId: food.id,
      name: food.name,
      ambiguous: false,
      confidence: "exact",
      // Keep the grams the user already reviewed; only the food changes.
      quantity_g: item.quantity_g ?? food.portion_grams ?? 100
    });
  }

  function removeItem(index) {
    setParsed(previous => ({
      ...previous,
      items: previous.items.filter((_, itemIndex) => itemIndex !== index)
    }));
  }

  async function confirmAndLog() {
    if (busy || items.length === 0 || hasUnknown) return;
    setBusy(true);
    setError("");
    try {
      for (const item of items) {
        // Sequential: if one item fails, the rest are not logged and the
        // user can fix and retry without duplicates of the failed item.
        // eslint-disable-next-line no-await-in-loop
        const saved = await api.logMealItem({
          foodId: item.foodId,
          mealType,
          quantity_g: Number(item.quantity_g),
          source: "free_text",
          ...item.macros
        });
        if (saved.unavailable) {
          setError("The food database is not set up on the server yet, so nothing was logged.");
          return;
        }
        if (saved.item) onLogged?.(saved.item);
      }
      setParsed(null);
      setText("");
      setNotice("Logged. Your remaining macros above have been updated.");
    } catch (logError) {
      setError(logError instanceof Error ? logError.message : "Could not log these items.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel free-text-panel">
      <div className="panel-heading">
        <div>
          <h3>Log by typing</h3>
          <p className="muted">
            Type what you ate and check the matched foods before anything is saved.
            Macros come from the food database, not an AI guess.
          </p>
        </div>
        <span className="tag">Confirm first</span>
      </div>

      {unavailable ? (
        <p className="muted food-log-note" role="status">
          Typed logging needs the food database, which is not set up on the server yet.
        </p>
      ) : (
        <>
          <div className="free-text-input-row">
            <input
              type="text"
              value={text}
              onChange={event => { setText(event.target.value); setNotice(""); }}
              onKeyDown={event => { if (event.key === "Enter" && text.trim()) runParse(); }}
              placeholder="e.g. 200g idli · 2 idli and sambar · 1 bowl dal, 2 roti"
              aria-label="Describe what you ate"
            />
            <button type="button" className="secondary" disabled={!text.trim()} onClick={runParse}>
              <Search size={14} /> Check foods
            </button>
          </div>

          {error && <p className="error" role="alert">{error}</p>}
          {notice && <p className="muted food-log-note" role="status">{notice}</p>}

          {parsed && items.length === 0 && (
            <p className="muted food-log-note">Nothing recognised yet — try “200g idli” or “2 roti and dal”.</p>
          )}

          {items.length > 0 && (
            <>
              <div className="meal-list">
                {items.map((item, index) => (
                  <div className="meal-item free-text-item" key={`${item.raw}-${index}`}>
                    <div className="meal-info">
                      {item.unknown ? (
                        <>
                          <strong>“{item.raw}” — not in the food database</strong>
                          <span className="muted">
                            Remove this line, or search for the food in the panel above instead. It will not be logged.
                          </span>
                        </>
                      ) : (
                        <>
                          <strong>{item.name}</strong>
                          <span className="muted">
                            from “{item.raw}”
                            {item.flags.includes("assumed_portion") ? " · portion assumed, adjust grams if needed" : ""}
                            {item.ambiguous ? " · more than one match — pick the right one" : ""}
                          </span>
                          {item.alternatives.length > 1 && (
                            <select
                              value={String(item.foodId)}
                              onChange={event => chooseAlternative(index, event.target.value)}
                              aria-label={`Choose food for ${item.raw}`}
                            >
                              {item.alternatives.map(food => (
                                <option key={food.id} value={String(food.id)}>{food.name}</option>
                              ))}
                            </select>
                          )}
                        </>
                      )}
                    </div>
                    {!item.unknown && (
                      <>
                        <label className="free-text-grams">
                          <span className="muted">GRAMS</span>
                          <input
                            type="number"
                            min="1"
                            max="5000"
                            inputMode="decimal"
                            value={item.quantity_g ?? ""}
                            onChange={event => updateItem(index, { quantity_g: event.target.value })}
                            aria-label={`Grams for ${item.name}`}
                          />
                        </label>
                        <div className="meal-macros">
                          <strong>{formatNumber(item.macros?.kcal)} kcal</strong>
                          <span className="muted">
                            {formatNumber(item.macros?.protein_g)}g protein · {formatNumber(item.macros?.carbs_g)}g carbs ·{" "}
                            {formatNumber(item.macros?.fat_g)}g fat
                          </span>
                        </div>
                      </>
                    )}
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={`Remove ${item.name}`}
                      onClick={() => removeItem(index)}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                ))}
              </div>

              <div className="free-text-actions">
                <span className="muted">
                  {hasUnknown
                    ? "Remove the unrecognised line before logging."
                    : `Total ${formatNumber(totals.kcal)} kcal · ${formatNumber(totals.protein_g)}g protein — check grams, then confirm.`}
                </span>
                <label className="free-text-meal-type">
                  <span className="muted">MEAL</span>
                  <select value={mealType} onChange={event => setMealType(event.target.value)} aria-label="Meal type">
                    {MEAL_TYPES.map(type => <option key={type} value={type}>{type}</option>)}
                  </select>
                </label>
                <button
                  type="button"
                  className="primary"
                  disabled={busy || hasUnknown || items.some(item => !(Number(item.quantity_g) > 0))}
                  onClick={confirmAndLog}
                >
                  <Check size={14} /> {busy ? "Logging…" : "Confirm & log"}
                </button>
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
