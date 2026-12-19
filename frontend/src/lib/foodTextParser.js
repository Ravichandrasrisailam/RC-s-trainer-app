// Phase 2a deterministic free-text food parser.
//
// Turns "200g idli", "2 idli and sambar", "1 bowl dal, 2 roti" or
// "150 gram paneer" into structured items matched against the food
// database (names + aliases + usual portions). No AI and no invented
// macros: macros are calculated from per-100 g values by lib/nutrition.js.
//
// The parser never logs anything. It returns items with ambiguity/unknown
// flags so the UI can ask the user to confirm or fix every line first
// (blueprint section 5: nothing logs unconfirmed).

import { macrosForGrams } from "./nutrition.js";

const WORD_NUMBERS = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5,
  six: 6, seven: 7, eight: 8, nine: 9, ten: 10, half: 0.5, quarter: 0.25
};

// Fallback grams for household units when the food has no usual portion.
// When the food does have portion_grams, that wins for bowl/cup/plate/piece
// style units because it already describes that food's serving.
const UNIT_GRAMS = {
  bowl: 200, cup: 200, glass: 250, plate: 300, serving: 150,
  piece: null, pieces: null, slice: 30, slices: 30, scoop: 33, scoops: 33,
  tbsp: 15, tablespoon: 15, tablespoons: 15,
  tsp: 5, teaspoon: 5, teaspoons: 5, handful: 30, ladle: 60
};

function normalise(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9\s/.-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function singularise(word) {
  if (word.endsWith("ies") && word.length > 4) return `${word.slice(0, -3)}y`;
  if (word.endsWith("oes")) return word.slice(0, -2);
  if (word.endsWith("ses")) return word.slice(0, -2);
  if (word.endsWith("s") && !word.endsWith("ss") && word.length > 3) return word.slice(0, -1);
  return word;
}

function normaliseQuery(value) {
  return normalise(value).split(" ").map(singularise).join(" ");
}

function foodTerms(food) {
  const terms = [food?.name, ...(Array.isArray(food?.aliases) ? food.aliases : [])]
    .filter(Boolean)
    .map(term => normaliseQuery(term));
  return [...new Set(terms)];
}

/**
 * Match a food query against the database.
 * Exact name/alias beats containment; containment prefers the longest term
 * ("masala dosa" over "dosa" inside "masala dosa"). When several foods match
 * equally well (e.g. "dal", "rice") the result is flagged ambiguous with
 * alternatives for the user to pick from — the first is only a suggestion.
 */
export function matchFood(foods, query) {
  const q = normaliseQuery(query);
  const list = (Array.isArray(foods) ? foods : []).filter(Boolean);
  if (!q) return { food: null, confidence: "unknown", alternatives: [] };

  const exactName = list.filter(food => normaliseQuery(food.name) === q);
  if (exactName.length === 1) return { food: exactName[0], confidence: "exact", alternatives: [] };

  const exactAlias = list.filter(food => foodTerms(food).slice(1).includes(q));
  if (exactAlias.length === 1) return { food: exactAlias[0], confidence: "alias", alternatives: [] };
  if (exactAlias.length > 1) {
    return { food: exactAlias[0], confidence: "ambiguous", alternatives: exactAlias };
  }

  // Query contains a full food term ("grilled chicken breast" contains the
  // alias "chicken breast"), or a food term contains the query ("dal" is
  // inside "dal tadka" / "moong dal cooked").
  const contained = [];
  const containing = [];
  for (const food of list) {
    for (const term of foodTerms(food)) {
      if (term.length >= 3 && (` ${q} `).includes(` ${term} `)) {
        contained.push({ food, termLength: term.length });
      } else if (q.length >= 3 && (` ${term} `).includes(` ${q} `)) {
        containing.push({ food, termLength: term.length });
      }
    }
  }

  if (contained.length > 0) {
    const bestLength = Math.max(...contained.map(entry => entry.termLength));
    const best = [...new Map(
      contained.filter(entry => entry.termLength === bestLength).map(entry => [entry.food.name, entry.food])
    ).values()];
    if (best.length === 1) return { food: best[0], confidence: "fuzzy", alternatives: [] };
    return { food: best[0], confidence: "ambiguous", alternatives: best };
  }

  if (containing.length > 0) {
    // Prefer the shortest containing term (closest match), but if several
    // foods contain the query it is genuinely ambiguous ("dal", "rice").
    const byFood = [...new Map(containing.map(entry => [entry.food.name, entry])).values()]
      .sort((a, b) => a.termLength - b.termLength || String(a.food.name).localeCompare(String(b.food.name)));
    const alternatives = byFood.map(entry => entry.food).slice(0, 6);
    if (alternatives.length === 1) return { food: alternatives[0], confidence: "fuzzy", alternatives: [] };
    return { food: alternatives[0], confidence: "ambiguous", alternatives };
  }

  // Last resort: every query token appears in the food name/alias.
  const tokens = q.split(" ").filter(token => token.length >= 3);
  if (tokens.length > 0) {
    const tokenMatches = list.filter(food =>
      foodTerms(food).some(term => tokens.every(token => term.includes(token))));
    if (tokenMatches.length === 1) return { food: tokenMatches[0], confidence: "fuzzy", alternatives: [] };
    if (tokenMatches.length > 1) {
      return { food: tokenMatches[0], confidence: "ambiguous", alternatives: tokenMatches.slice(0, 6) };
    }
  }

  return { food: null, confidence: "unknown", alternatives: [] };
}

function parseNumberToken(token) {
  if (token == null) return null;
  const text = String(token).trim().toLowerCase();
  if (text in WORD_NUMBERS) return WORD_NUMBERS[text];
  const fraction = text.match(/^(\d+)\/(\d+)$/);
  if (fraction) return Number(fraction[1]) / Number(fraction[2]);
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
}

const NUMBER_PATTERN = String.raw`(\d+(?:\.\d+)?(?:\/\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|half|quarter|an?)`;

/**
 * Extract quantity + food query from one segment.
 * Handles: "200g idli", "150 gram paneer", "idli 200g", "2 idli",
 * "1 bowl dal", "2 rotis", "a banana", "sambar" (no quantity).
 */
function parseSegment(segment) {
  let text = normalise(segment);
  const flags = [];
  let grams = null;
  let count = null;
  let unit = null;

  // Explicit weight anywhere in the segment.
  const weightMatch = text.match(new RegExp(String.raw`${NUMBER_PATTERN}\s*(kg|kilograms?|g|grams?|gm|ml)\b`));
  if (weightMatch) {
    const amount = parseNumberToken(weightMatch[1]);
    const unitWord = weightMatch[2];
    if (amount != null) {
      grams = unitWord.startsWith("k") ? amount * 1000 : amount;
      if (unitWord === "ml") flags.push("ml_treated_as_grams");
      text = text.replace(weightMatch[0], " ").replace(/\s+/g, " ").trim();
    }
  }

  // Count + household unit ("1 bowl dal", "2 slices bread").
  if (grams == null) {
    const unitMatch = text.match(new RegExp(
      String.raw`^${NUMBER_PATTERN}\s+(bowl|cup|glass|plate|serving|pieces?|slices?|scoops?|tbsp|tablespoons?|tsp|teaspoons?|handful|ladle)\s+(?:of\s+)?(.+)$`
    ));
    if (unitMatch) {
      count = parseNumberToken(unitMatch[1]);
      unit = unitMatch[2];
      text = unitMatch[3].trim();
    }
  }

  // Plain count ("2 idli", "a banana", "3 eggs").
  if (grams == null && count == null) {
    const countMatch = text.match(new RegExp(String.raw`^${NUMBER_PATTERN}\s+(.+)$`));
    if (countMatch) {
      const parsed = parseNumberToken(countMatch[1]);
      // A bare number with no food after it is not a count.
      if (parsed != null && /[a-z]/.test(countMatch[2])) {
        count = parsed;
        text = countMatch[2].trim();
      }
    }
  }

  // Trailing count ("idli x2").
  if (grams == null && count == null) {
    const trailing = text.match(/^(.+?)\s*x\s*(\d+(?:\.\d+)?)$/);
    if (trailing) {
      count = Number(trailing[2]);
      text = trailing[1].trim();
    }
  }

  // Drop filler words that are not part of a food name.
  const query = text
    .replace(/\b(of|the|some|with|and)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return { query, grams, count, unit, flags };
}

function gramsForItem({ grams, count, unit }, food) {
  const flags = [];
  if (grams != null) return { quantity_g: grams, flags };
  const portionGrams = Number(food?.portion_grams) > 0 ? Number(food.portion_grams) : null;
  if (count != null && unit) {
    const unitGrams = UNIT_GRAMS[unit];
    // The food's own portion already describes its bowl/cup/piece; prefer
    // it over a generic household weight. Spoon/scoop/handful are generic.
    const genericUnits = ["tbsp", "tablespoon", "tablespoons", "tsp", "teaspoon", "teaspoons", "scoop", "scoops", "handful", "ladle", "slice", "slices"];
    const perUnit = genericUnits.includes(unit)
      ? (unitGrams ?? portionGrams ?? 100)
      : (portionGrams ?? unitGrams ?? 100);
    if (portionGrams == null && unitGrams == null) flags.push("assumed_portion");
    return { quantity_g: count * perUnit, flags };
  }
  if (count != null) {
    if (portionGrams == null) flags.push("assumed_portion");
    return { quantity_g: count * (portionGrams ?? 100), flags };
  }
  flags.push("assumed_portion");
  return { quantity_g: portionGrams ?? 100, flags };
}

/**
 * Parse free text into confirmable items.
 *
 * Returns { items, hasUnknown, hasAmbiguous } where each item is
 * { raw, query, food, foodId, name, quantity_g, macros, confidence,
 *   ambiguous, unknown, alternatives, flags }.
 * Unknown items have food/macros null and must be removed or replaced by
 * the user before anything is logged.
 */
export function parseFoodText(text, foods) {
  const rawText = String(text ?? "").trim();
  if (!rawText) return { items: [], hasUnknown: false, hasAmbiguous: false };

  const segments = rawText
    .split(/\s*(?:,|;|\+|&|\band\b|\bwith\b|\n)\s*/i)
    .map(segment => segment.trim())
    .filter(Boolean);

  const items = segments.map(segment => {
    const parsed = parseSegment(segment);
    const match = matchFood(foods, parsed.query);
    const food = match.food;
    const { quantity_g, flags: portionFlags } = food
      ? gramsForItem(parsed, food)
      : { quantity_g: parsed.grams ?? null, flags: [] };
    const roundedGrams = quantity_g == null ? null : Math.round(quantity_g * 10) / 10;
    return {
      raw: segment,
      query: parsed.query,
      food,
      foodId: food?.id ?? null,
      name: food?.name ?? parsed.query,
      quantity_g: roundedGrams,
      macros: food && roundedGrams ? macrosForGrams(food, roundedGrams) : null,
      confidence: match.confidence,
      ambiguous: match.confidence === "ambiguous",
      unknown: !food,
      alternatives: match.alternatives,
      flags: [...parsed.flags, ...portionFlags]
    };
  });

  return {
    items,
    hasUnknown: items.some(item => item.unknown),
    hasAmbiguous: items.some(item => item.ambiguous)
  };
}
