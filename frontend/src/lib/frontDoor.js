// Front-door (signed-out) logic: landing slides, Google-auth gating and
// friendly OAuth error handling. Pure functions so they can be unit tested
// without a browser.

export const LANDING_SLIDES = [
  {
    id: "science",
    image: "/landing/slide-1-training.webp",
    imageAlt: "Athlete deadlifting a loaded barbell in a dark gym",
    eyebrow: "SCIENCE-BASED TRAINING",
    title: "Train with a reason, not a guess.",
    body: "Every session is built on proven principles — enough volume to grow, enough recovery to come back stronger. Sets, reps and effort are planned, not random.",
    points: ["Planned sets, reps and effort (RIR)", "Volume tracked per muscle, every week"]
  },
  {
    id: "nutrition",
    image: "/landing/slide-2-nutrition.webp",
    imageAlt: "High-protein Indian meal bowl with chicken, rice, dal, eggs and vegetables",
    eyebrow: "NUTRITION THAT ADDS UP",
    title: "Know your macros. Hit your targets.",
    body: "Log real food in real grams — idli, dal, paneer, chicken — and see protein, carbs, fat and calories against targets set for your goal.",
    points: ["Simple Indian foods, real portions","Protein, carbs, fat and calories at a glance"]
  },
  {
    id: "adaptive",
    image: "/landing/slide-3-adaptive.webp",
    imageAlt: "Athlete doing dumbbell rows beside a phone showing the workout plan",
    eyebrow: "PLANS THAT ADAPT TO YOU",
    title: "Ate something different? The plan adjusts.",
    body: "Swapped oatmeal for idli? Log it, and the rest of your day rebalances. Trained chest and shoulders today? Tomorrow is back and biceps.",
    points: ["Rest-of-today meals from what you actually ate", "Tomorrow's workout from today's log"]
  },
  {
    id: "progress",
    image: "/landing/slide-4-progress.webp",
    imageAlt: "Athlete tying shoelaces on steps at sunrise",
    eyebrow: "PROGRESS YOU CAN SEE",
    title: "Small wins, stacked daily.",
    body: "Weight, steps, strength and volume in one place, so you can see the trend — not just today's number. Build your profile and your first plan is ready.",
    points: ["Progressive overload, tracked automatically", "Your data stays yours, exportable any time"]
  }
];

export function clampSlide(index, count = LANDING_SLIDES.length) {
  if (!Number.isFinite(index)) return 0;
  return Math.min(Math.max(Math.trunc(index), 0), Math.max(count - 1, 0));
}

export function nextSlide(index, count = LANDING_SLIDES.length) {
  return clampSlide(index + 1, count);
}

export function previousSlide(index, count = LANDING_SLIDES.length) {
  return clampSlide(index - 1, count);
}

// Google sign-in only renders when explicitly enabled at build time.
// Default off: the button must never ship before the Google provider is
// enabled in Supabase Auth, or users land on a raw provider error page.
export function googleAuthEnabled(value) {
  return typeof value === "string" && value.trim().toLowerCase() === "true";
}

const PROVIDER_NOT_ENABLED = /provider is not enabled|unsupported provider/i;

export function friendlyOAuthError(raw) {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!text) return "";
  if (PROVIDER_NOT_ENABLED.test(text)) {
    return "Google sign-in isn't switched on for RC Trainer yet. Please sign in with your email and password for now.";
  }
  if (/access_denied|user cancelled|user canceled/i.test(text)) {
    return "Google sign-in was cancelled. You can try again, or sign in with your email and password.";
  }
  // Never surface raw provider payloads (JSON, stack traces, long dumps).
  if (text.startsWith("{") || text.startsWith("[") || text.length > 200) {
    return "Google sign-in didn't complete. Please try again, or sign in with your email and password.";
  }
  return text;
}

// Parse an OAuth return URL (query string and/or hash fragment) for an
// error the provider sent back, e.g.
//   /?error=access_denied&error_description=...
//   /#error=server_error&error_description=...
// Returns a friendly message, or "" when there is no error to show.
export function oauthReturnError(search = "", hash = "") {
  for (const part of [search, hash]) {
    if (!part) continue;
    const params = new URLSearchParams(part.replace(/^[?#]/, ""));
    const description = params.get("error_description") || "";
    const code = params.get("error") || "";
    if (description || code) {
      return friendlyOAuthError(description || code);
    }
  }
  return "";
}
