import { supabase } from "./supabaseClient";
import { signupSessionError } from "./lib/auth";
import { buildWeightLogUpsert, localDateString, stepsFromRow } from "./lib/activity";
import { isFitnessProfile, isMealPlan, isStepCount, isWeightKg, isWorkoutPlan, isWorkoutSet } from "./lib/validation";
import { generateDailyMealPlan, generateJeffNippardWorkoutPlan, generateScientificWorkoutPlan, generateSouthIndianMealPlan } from "./lib/planGenerator";
import { searchFoods } from "./lib/nutrition";

async function invokeAI(body) {
  const { data, error } = await supabase.functions.invoke("generate-plan", { body });
  if (error) {
    let detail;
    if (typeof error.context?.json === "function") {
      try {
        detail = await error.context.json();
      } catch (parseError) {
        throw new Error(`AI request failed: ${error.message}. The error response was not valid JSON.`, { cause: parseError });
      }
    }
    throw new Error(detail?.error || error.message || "AI request failed.");
  }
  return data;
}

async function currentUser() {
  const { data, error } = await supabase.auth.getUser();
  if (error) throw error;
  if (!data.user) throw new Error("Your session has expired. Please sign in again.");
  return data.user;
}

function profileFromRow(row, user) {
  const [metadataFirstName = "", ...metadataRest] = (user?.user_metadata?.full_name || "").split(" ");
  const [firstName = metadataFirstName, ...rest] = (row?.name || "").split(" ");
  const profile = {
    id: row?.id || user?.id,
    firstName: firstName || user?.user_metadata?.first_name || "",
    lastName: rest.join(" ") || user?.user_metadata?.last_name || metadataRest.join(" "),
    email: user?.email || row?.email || "",
    heightCm: row?.height_cm == null ? "" : Number(row.height_cm),
    weightKg: row?.weight_kg == null ? "" : Number(row.weight_kg),
    goal: row?.goal || user?.user_metadata?.goal || "",
    activityLevel: row?.activity_level || user?.user_metadata?.activity_level || "",
    trainingDaysPerWeek: row?.training_days_per_week == null ? "" : Number(row.training_days_per_week),
    stepTarget: row?.steps_target == null ? "" : Number(row.steps_target),
    proteinTarget: row?.protein_target_g == null ? "" : Number(row.protein_target_g),
    proteinTargetG: row?.protein_target_g == null ? "" : Number(row.protein_target_g),
    caloriesTarget: row?.calories_target == null ? "" : Number(row.calories_target),
    targetWeightKg: row?.target_weight_kg == null ? "" : Number(row.target_weight_kg),
    country: row?.country || user?.user_metadata?.country || "",
    city: row?.city || user?.user_metadata?.city || "",
    dietaryPreference: row?.dietary_preference || user?.user_metadata?.dietary_preference || "NON_VEG",
    // No profiles.allergies column yet; read it when present so the
    // adaptive engine can respect it without another frontend change.
    allergies: row?.allergies || user?.user_metadata?.allergies || [],
    workoutTiming: row?.workout_timing || user?.user_metadata?.workout_timing || "EVENING",
    equipmentAccess: row?.equipment_access || user?.user_metadata?.equipment_access || "FULL_GYM",
    injuriesOrConditions: row?.injuries_or_conditions || user?.user_metadata?.injuries_or_conditions || "",
    prescriptionNotes: row?.prescription_notes || user?.user_metadata?.prescription_notes || "",
    prescriptionUrl: row?.prescription_url || user?.user_metadata?.prescription_url || "",
    // Not profile columns yet; read from auth metadata when present so the
    // targets engine can use real age/sex instead of flagged assumptions.
    dob: row?.dob || row?.date_of_birth || user?.user_metadata?.dob || "",
    sex: row?.sex || row?.gender || user?.user_metadata?.sex || user?.user_metadata?.gender || "",
    hasOnboarded: false
  };
  profile.hasOnboarded = Boolean(row?.has_onboarded && isFitnessProfile(profile));
  return profile;
}

async function getAllUserRows(table, userId, orderColumn) {
  const rows = [];
  const pageSize = 1000;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase.from(table)
      .select("*")
      .eq("user_id", userId)
      .order(orderColumn, { ascending: true })
      .order("id", { ascending: true })
      .range(offset, offset + pageSize - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < pageSize) return rows;
  }
}

// Phase 1 tables (foods / meal_log_items / daily_targets) arrive via a
// migration that may not have been applied to the live database yet. Until
// it is, these helpers report `unavailable: true` instead of throwing, so
// existing screens keep working and the food panel can explain itself.
function isMissingTableError(error) {
  if (!error) return false;
  const message = String(error.message || "").toLowerCase();
  return error.code === "42P01"
    || error.code === "PGRST205"
    || message.includes("schema cache")
    || (message.includes("relation") && message.includes("does not exist"));
}

const MEAL_ITEM_TYPES = ["Breakfast", "Lunch", "Dinner", "Snack", "Pre-workout", "Post-workout", "Meal"];

function foodFromRow(row) {
  return {
    ...row,
    aliases: row.aliases || [],
    diet_flags: row.diet_flags || [],
    allergen_tags: row.allergen_tags || [],
    kcal_per_100g: Number(row.kcal_per_100g || 0),
    protein_g_per_100g: Number(row.protein_g_per_100g || 0),
    carbs_g_per_100g: Number(row.carbs_g_per_100g || 0),
    fat_g_per_100g: Number(row.fat_g_per_100g || 0),
    fibre_g_per_100g: Number(row.fibre_g_per_100g || 0),
    portion_grams: row.portion_grams == null ? null : Number(row.portion_grams)
  };
}

function mealItemFromRow(row) {
  return {
    id: row.id,
    logDate: row.log_date,
    mealType: row.meal_type,
    foodId: row.food_id,
    name: row.custom_name || row.foods?.name || "Food",
    quantity_g: Number(row.quantity_g || 0),
    kcal: Number(row.kcal || 0),
    protein_g: Number(row.protein_g || 0),
    carbs_g: Number(row.carbs_g || 0),
    fat_g: Number(row.fat_g || 0),
    fibre_g: Number(row.fibre_g || 0),
    source: row.source || "manual",
    createdAt: row.created_at
  };
}

export const api = {
  getSession: async () => {
    const { data, error } = await supabase.auth.getSession();
    if (error) throw error;
    return data.session;
  },

  register: async ({ firstName, lastName, dob, email, password }) => {
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: { data: { first_name: firstName, last_name: lastName, full_name: [firstName, lastName].filter(Boolean).join(" "), dob } }
    });
    if (error) throw error;
    if (!data.session) throw new Error(signupSessionError(data.user));
    return data.user;
  },

  login: async (email, password) => {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
    if (!data.session) throw new Error("Sign-in did not create an authenticated session.");
    return data.user;
  },

  // Only called when VITE_ENABLE_GOOGLE_AUTH=true (provider enabled in
  // Supabase Auth first). Redirects back to the app origin; the session is
  // picked up by onAuthStateChange / getSession on return, and any OAuth
  // error parameters are shown in-app (see lib/frontDoor.js).
  loginWithGoogle: async () => {
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: window.location.origin }
    });
    if (error) throw error;
  },

  signOut: async () => {
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
  },

  requestPasswordReset: async (email) => {
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: window.location.origin
    });
    if (error) throw error;
  },

  updatePassword: async (password) => {
    if (typeof password !== "string" || password.length < 8) {
      throw new Error("Password must be at least 8 characters.");
    }
    const { data, error } = await supabase.auth.updateUser({ password });
    if (error) throw error;
    return data.user;
  },

  getProfile: async () => {
    const user = await currentUser();
    const { data, error } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
    if (error) throw error;
    return profileFromRow(data, user);
  },

  saveProfile: async (profile) => {
    if (!isFitnessProfile(profile)) throw new Error("Please check the profile values and try again.");
    const user = await currentUser();

    const metaPayload = {
      first_name: profile.firstName,
      last_name: profile.lastName,
      full_name: [profile.firstName, profile.lastName].join(" "),
      country: profile.country || "",
      city: profile.city || "",
      dietary_preference: profile.dietaryPreference || "NON_VEG",
      workout_timing: profile.workoutTiming || "EVENING",
      equipment_access: profile.equipmentAccess || "FULL_GYM",
      injuries_or_conditions: profile.injuriesOrConditions || "",
      prescription_notes: profile.prescriptionNotes || "",
      prescription_url: profile.prescriptionUrl || ""
    };

    try {
      await supabase.auth.updateUser({ data: metaPayload });
    } catch (metaErr) {
      console.warn("Could not sync user_metadata", metaErr);
    }

    const payload = {
      id: user.id,
      email: user.email,
      name: [profile.firstName, profile.lastName].join(" "),
      height_cm: Number(profile.heightCm),
      weight_kg: Number(profile.weightKg),
      goal: profile.goal,
      activity_level: profile.activityLevel,
      training_days_per_week: Number(profile.trainingDaysPerWeek),
      steps_target: Number(profile.stepTarget),
      protein_target_g: Number(profile.proteinTargetG ?? profile.proteinTarget),
      calories_target: Number(profile.caloriesTarget),
      target_weight_kg: profile.targetWeightKg == null || profile.targetWeightKg === "" ? null : Number(profile.targetWeightKg),
      has_onboarded: true
    };

    let data;
    try {
      const fullPayload = {
        ...payload,
        country: profile.country || "",
        city: profile.city || "",
        dietary_preference: profile.dietaryPreference || "NON_VEG",
        workout_timing: profile.workoutTiming || "EVENING",
        equipment_access: profile.equipmentAccess || "FULL_GYM",
        injuries_or_conditions: profile.injuriesOrConditions || "",
        prescription_notes: profile.prescriptionNotes || "",
        prescription_url: profile.prescriptionUrl || ""
      };
      const res = await supabase.from("profiles").upsert(fullPayload, { onConflict: "id" }).select().single();
      if (res.error) throw res.error;
      data = res.data;
    } catch {
      // Fallback if remote schema has not applied new columns yet
      const res = await supabase.from("profiles").upsert(payload, { onConflict: "id" }).select().single();
      if (res.error) throw res.error;
      data = res.data;
    }

    return profileFromRow(data, { ...user, user_metadata: { ...user.user_metadata, ...metaPayload } });
  },

  // Phase 2a seam: the old estimate-and-log / planned-meal flow writes to
  // meal_log_items (custom_name, snapshotted macros) instead of meal_logs,
  // so every log lands in exactly one table and the adaptive remaining
  // macros, progress bars and history totals all agree. quantity_g is a
  // nominal 100 for these unweighed estimates; the UI labels them
  // "estimated portion" rather than showing a made-up weight. If the
  // Phase 1 tables are not applied yet, fall back to the legacy table so
  // logging never breaks.
  logMeal: async (meal) => {
    const title = meal.name || meal.title || "Meal";
    const nutrition = ["calories", "protein", "carbs", "fats", "fiber"].map(key => Number(meal[key] || 0));
    if (typeof title !== "string" || !title.trim() || title.length > 180
      || nutrition.some(value => !Number.isFinite(value) || value < 0 || value > 999999.99)) {
      throw new Error("Meal details and nutrition values are invalid.");
    }
    const mealType = meal.mealType || meal.meal_type || "Meal";
    if (typeof mealType !== "string" || !mealType.trim() || mealType.length > 40) {
      throw new Error("Meal type is invalid.");
    }
    const user = await currentUser();
    const itemPayload = {
      user_id: user.id,
      log_date: localDateString(),
      meal_type: MEAL_ITEM_TYPES.includes(mealType.trim()) ? mealType.trim() : "Meal",
      food_id: null,
      custom_name: title.trim(),
      quantity_g: Number(meal.quantity_g) > 0 ? Number(meal.quantity_g) : 100,
      kcal: nutrition[0],
      protein_g: nutrition[1],
      carbs_g: nutrition[2],
      fat_g: nutrition[3],
      fibre_g: nutrition[4],
      source: meal.source || "estimate"
    };
    const { data, error } = await supabase.from("meal_log_items").insert(itemPayload).select().single();
    if (!error) {
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("rc-trainer:meal-logged"));
      }
      return {
        ...meal,
        id: data.id,
        name: data.custom_name,
        mealType: data.meal_type,
        source: "database",
        loggedOn: data.log_date,
        loggedAt: new Date(data.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
      };
    }
    if (!isMissingTableError(error)) throw error;
    const payload = {
      user_id: user.id,
      title: title.trim(),
      calories: nutrition[0],
      protein: nutrition[1],
      carbs: nutrition[2],
      fats: nutrition[3],
      fiber: nutrition[4],
      meal_type: mealType.trim()
    };
    const legacy = await supabase.from("meal_logs").insert(payload).select().single();
    if (legacy.error) throw legacy.error;
    return {
      ...meal,
      id: legacy.data.id,
      name: legacy.data.title,
      mealType: legacy.data.meal_type,
      source: "legacy",
      loggedOn: localDateString(new Date(legacy.data.logged_at)),
      loggedAt: new Date(legacy.data.logged_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    };
  },

  // --- Phase 1: food database, structured meal items, daily targets ---

  listFoods: async (search = "") => {
    const { data, error } = await supabase.from("foods")
      .select("*")
      .order("name", { ascending: true })
      .limit(500);
    if (error) {
      if (isMissingTableError(error)) return { foods: [], unavailable: true };
      throw error;
    }
    const foods = (data || []).map(foodFromRow);
    return { foods: search ? searchFoods(foods, search) : foods, unavailable: false };
  },

  getTodayMealItems: async (date = localDateString()) => {
    const user = await currentUser();
    const { data, error } = await supabase.from("meal_log_items")
      .select("*, foods(name)")
      .eq("user_id", user.id)
      .eq("log_date", date)
      .order("created_at", { ascending: true })
      .limit(200);
    if (error) {
      if (isMissingTableError(error)) return { items: [], unavailable: true };
      throw error;
    }
    return { items: (data || []).map(mealItemFromRow), unavailable: false };
  },

  logMealItem: async (item) => {
    const quantity = Number(item?.quantity_g);
    const macros = ["kcal", "protein_g", "carbs_g", "fat_g", "fibre_g"].map(key => Number(item?.[key] || 0));
    const mealType = MEAL_ITEM_TYPES.includes(item?.mealType) ? item.mealType : "Meal";
    const customName = typeof item?.customName === "string" && item.customName.trim()
      ? item.customName.trim().slice(0, 180)
      : null;
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 5000
      || macros.some(value => !Number.isFinite(value) || value < 0)
      || (!item?.foodId && !customName)) {
      throw new Error("Food, portion and nutrition values are invalid.");
    }
    const user = await currentUser();
    const payload = {
      user_id: user.id,
      log_date: item.logDate || localDateString(),
      meal_type: mealType,
      food_id: item.foodId || null,
      custom_name: customName,
      quantity_g: quantity,
      kcal: macros[0],
      protein_g: macros[1],
      carbs_g: macros[2],
      fat_g: macros[3],
      fibre_g: macros[4],
      source: item.source || "manual"
    };
    const { data, error } = await supabase.from("meal_log_items")
      .insert(payload)
      .select("*, foods(name)")
      .single();
    if (error) {
      if (isMissingTableError(error)) return { item: null, unavailable: true };
      throw error;
    }
    return { item: mealItemFromRow(data), unavailable: false };
  },

  deleteMealItem: async (id) => {
    const user = await currentUser();
    const { data, error } = await supabase.from("meal_log_items")
      .delete()
      .eq("id", id)
      .eq("user_id", user.id)
      .select("id");
    if (error) {
      if (isMissingTableError(error)) return { deleted: false, unavailable: true };
      throw error;
    }
    return { deleted: (data || []).length > 0, unavailable: false };
  },

  saveDailyTargets: async (targets, date = localDateString()) => {
    if (!targets || !Number.isFinite(Number(targets.kcal)) || Number(targets.kcal) <= 0) {
      throw new Error("Daily targets are invalid.");
    }
    const user = await currentUser();
    // Insert-only table (no update policy): ignoreDuplicates keeps the first
    // targets saved for a date instead of erroring on the unique constraint.
    const { error } = await supabase.from("daily_targets").upsert({
      user_id: user.id,
      effective_date: date,
      kcal: Math.round(Number(targets.kcal)),
      protein_g: Number(targets.protein_g || 0),
      carbs_g: Number(targets.carbs_g || 0),
      fat_g: Number(targets.fat_g || 0),
      fibre_g: Number(targets.fibre_g || 0),
      basis: targets.basis || {}
    }, { onConflict: "user_id,effective_date", ignoreDuplicates: true });
    if (error) {
      if (isMissingTableError(error)) return { saved: false, unavailable: true };
      throw error;
    }
    return { saved: true, unavailable: false };
  },

  getDailyTargets: async (date = localDateString()) => {
    const user = await currentUser();
    const { data, error } = await supabase.from("daily_targets")
      .select("*")
      .eq("user_id", user.id)
      .lte("effective_date", date)
      .order("effective_date", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) {
      if (isMissingTableError(error)) return { targets: null, unavailable: true };
      throw error;
    }
    if (!data) return { targets: null, unavailable: false };
    return {
      targets: {
        kcal: Number(data.kcal),
        protein_g: Number(data.protein_g),
        carbs_g: Number(data.carbs_g),
        fat_g: Number(data.fat_g),
        fibre_g: Number(data.fibre_g),
        basis: data.basis || {},
        effectiveDate: data.effective_date
      },
      unavailable: false
    };
  },

  getActivityData: async () => {
    const user = await currentUser();
    const now = new Date();
    const firstDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29);
    const start = firstDay.toISOString();
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).toISOString();
    const today = localDateString(now);
    const firstDayString = localDateString(firstDay);
    const [mealResult, mealItemResult, stepHistoryResult, weightResult, firstWeightResult] = await Promise.all([
      supabase.from("meal_logs").select("*").eq("user_id", user.id).gte("logged_at", start).lt("logged_at", tomorrow).order("logged_at", { ascending: false }).limit(1000),
      // Phase 2a dual-read: structured items (database search, typed log,
      // suggestions, routed estimates) merge with legacy meal_logs. New
      // writes go to exactly one table, so merging cannot double-count.
      supabase.from("meal_log_items").select("*, foods(name)").eq("user_id", user.id).gte("log_date", firstDayString).lte("log_date", today).order("created_at", { ascending: false }).limit(1000),
      supabase.from("step_logs").select("*").eq("user_id", user.id).gte("log_date", firstDayString).lte("log_date", today).order("log_date", { ascending: true }).limit(30),
      supabase.from("weight_logs").select("weight_kg,logged_on,logged_at").eq("user_id", user.id).order("logged_on", { ascending: false }).limit(30),
      supabase.from("weight_logs").select("weight_kg").eq("user_id", user.id).order("logged_on", { ascending: true }).limit(1).maybeSingle()
    ]);
    for (const result of [mealResult, stepHistoryResult, weightResult, firstWeightResult]) if (result.error) throw result.error;
    if (mealItemResult.error && !isMissingTableError(mealItemResult.error)) throw mealItemResult.error;
    const legacyMealHistory = (mealResult.data || []).map(row => ({
      id: row.id, name: row.title, mealType: row.meal_type, calories: Number(row.calories || 0),
      protein: Number(row.protein || 0), carbs: Number(row.carbs || 0), fats: Number(row.fats || 0),
      fiber: Number(row.fiber || 0), source: "legacy",
      loggedOn: localDateString(new Date(row.logged_at)),
      loggedAt: new Date(row.logged_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      sortAt: row.logged_at
    }));
    const itemMealHistory = (mealItemResult.data || []).map(row => ({
      id: row.id, name: row.custom_name || row.foods?.name || "Food", mealType: row.meal_type,
      calories: Number(row.kcal || 0), protein: Number(row.protein_g || 0),
      carbs: Number(row.carbs_g || 0), fats: Number(row.fat_g || 0), fiber: Number(row.fibre_g || 0),
      source: "database",
      loggedOn: row.log_date,
      loggedAt: new Date(row.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      sortAt: row.created_at
    }));
    const mealHistory = [...legacyMealHistory, ...itemMealHistory]
      .sort((a, b) => String(b.sortAt).localeCompare(String(a.sortAt)))
      .map(({ sortAt, ...meal }) => meal);
    const meals = mealHistory.filter(meal => meal.loggedOn === today);
    const stepHistory = (stepHistoryResult.data || []).map(row => ({
      loggedOn: row.log_date,
      day: new Date(`${row.log_date}T12:00:00`).toLocaleDateString([], { month: "short", day: "numeric" }),
      steps: Number(row.steps)
    }));
    const history = (weightResult.data || []).slice().reverse().map(row => ({
      loggedOn: row.logged_on,
      day: new Date(`${row.logged_on}T12:00:00`).toLocaleDateString([], { month: "short", day: "numeric" }),
      weight: Number(row.weight_kg)
    }));
    return {
      meals,
      mealHistory,
      stepHistory,
      steps: stepsFromRow((stepHistoryResult.data || []).find(row => row.log_date === today)),
      history,
      weight: history.at(-1)?.weight,
      startWeight: firstWeightResult.data?.weight_kg == null ? null : Number(firstWeightResult.data.weight_kg)
    };
  },

  getRecentSets: async () => {
    const user = await currentUser();
    const { data, error } = await supabase.from("workout_set_logs")
      .select("id,workout_day,exercise_name,load_kg,reps,logged_at")
      .eq("user_id", user.id)
      .order("logged_at", { ascending: false })
      .limit(50);
    if (error) throw error;
    return data || [];
  },

  exportMyData: async () => {
    const user = await currentUser();
    const [profileResult, mealLogs, stepLogs, weightLogs, workoutCompletions, workoutSets, workoutPlanResult, mealPlanResult] = await Promise.all([
      supabase.from("profiles").select("*").eq("id", user.id).maybeSingle(),
      getAllUserRows("meal_logs", user.id, "logged_at"),
      getAllUserRows("step_logs", user.id, "log_date"),
      getAllUserRows("weight_logs", user.id, "logged_at"),
      getAllUserRows("workout_completions", user.id, "created_at"),
      getAllUserRows("workout_set_logs", user.id, "logged_at"),
      supabase.from("ai_workout_plans").select("*").eq("user_id", user.id).maybeSingle(),
      supabase.from("ai_meal_plans").select("*").eq("user_id", user.id).maybeSingle()
    ]);
    for (const result of [profileResult, workoutPlanResult, mealPlanResult]) if (result.error) throw result.error;
    return {
      format: "rc-trainer-user-data",
      version: 1,
      exportedAt: new Date().toISOString(),
      account: { id: user.id, email: user.email, createdAt: user.created_at },
      profile: profileResult.data,
      activity: { mealLogs, stepLogs, weightLogs, workoutCompletions, workoutSets },
      plans: { workout: workoutPlanResult.data, meals: mealPlanResult.data }
    };
  },

  deleteAccount: async () => {
    const { error } = await supabase.functions.invoke("delete-account", {
      body: { confirmation: "DELETE" }
    });
    if (error) {
      let detail;
      if (typeof error.context?.json === "function") {
        try {
          detail = await error.context.json();
        } catch (parseError) {
          throw new Error(`Account deletion failed: ${error.message}. The error response was not valid JSON.`, { cause: parseError });
        }
      }
      throw new Error(detail?.error || error.message || "Account deletion failed.");
    }
    const { error: signOutError } = await supabase.auth.signOut({ scope: "local" });
    if (signOutError) throw new Error(`Account deleted, but this device could not clear the local session: ${signOutError.message}`);
  },

  getOrGenerateWorkoutPlan: async (profile, { force = false } = {}) => {
    const user = await currentUser();
    const snapshot = {
      goal: profile.goal, activityLevel: profile.activityLevel,
      trainingDaysPerWeek: Number(profile.trainingDaysPerWeek), heightCm: Number(profile.heightCm),
      weightKg: Number(profile.weightKg),
      equipmentAccess: profile.equipmentAccess || "FULL_GYM",
      injuriesOrConditions: profile.injuriesOrConditions || ""
    };
    const { data: cached, error: cacheError } = await supabase.from("ai_workout_plans")
      .select("plan,profile_snapshot").eq("user_id", user.id).maybeSingle();
    if (cacheError) throw cacheError;
    if (!force && cached && Object.entries(snapshot).every(([key, value]) => cached.profile_snapshot?.[key] === value)
      && isWorkoutPlan(cached.plan, snapshot.trainingDaysPerWeek)) return { ...cached.plan, aiGenerated: true };

    let plan = null;
    try {
      const data = await invokeAI({
        task: "generate-workout",
        equipment: profile.equipmentAccess || "FULL_GYM",
        injuries: profile.injuriesOrConditions || ""
      });
      if (isWorkoutPlan(data?.plan, snapshot.trainingDaysPerWeek)) {
        plan = data.plan;
      }
    } catch {
      // Fallback to local scientific generator
    }

    if (!plan) {
      plan = generateJeffNippardWorkoutPlan(profile);
    }

    const { error: saveError } = await supabase.from("ai_workout_plans").upsert({
      user_id: user.id, training_days_per_week: snapshot.trainingDaysPerWeek,
      profile_snapshot: snapshot, plan, generated_at: new Date().toISOString()
    }, { onConflict: "user_id" });
    if (saveError) console.warn("Could not save workout plan cache:", saveError.message);

    return { ...plan, aiGenerated: true };
  },

  getOrGenerateMealPlan: async (profile, { force = false } = {}) => {
    const user = await currentUser();
    const snapshot = {
      goal: profile.goal, activityLevel: profile.activityLevel,
      trainingDaysPerWeek: Number(profile.trainingDaysPerWeek), heightCm: Number(profile.heightCm),
      weightKg: Number(profile.weightKg), proteinTarget: Number(profile.proteinTargetG ?? profile.proteinTarget),
      caloriesTarget: Number(profile.caloriesTarget),
      dietaryPreference: profile.dietaryPreference || "NON_VEG",
      workoutTiming: profile.workoutTiming || "EVENING"
    };
    const { data: cached, error } = await supabase.from("ai_meal_plans")
      .select("meal_plan,profile_snapshot,generated_at").eq("user_id", user.id).maybeSingle();
    if (error) throw error;
    const sameProfile = cached && Object.entries(snapshot).every(([key, value]) => cached.profile_snapshot?.[key] === value);
    const generatedToday = cached && new Date(cached.generated_at).toDateString() === new Date().toDateString();
    if (!force && sameProfile && generatedToday && isMealPlan(cached.meal_plan)) return cached.meal_plan;

    let mealPlan = null;
    try {
      const data = await invokeAI({
        task: "generate-meals",
        diet: profile.dietaryPreference || "NON_VEG",
        timing: profile.workoutTiming || "EVENING"
      });
      if (isMealPlan(data?.mealPlan)) {
        mealPlan = data.mealPlan;
      }
    } catch {
      // Fallback to local nutrition generator
    }

    if (!mealPlan) {
      mealPlan = generateDailyMealPlan(profile);
    }

    const { error: saveError } = await supabase.from("ai_meal_plans").upsert({
      user_id: user.id, profile_snapshot: snapshot, meal_plan: mealPlan,
      generated_at: new Date().toISOString()
    }, { onConflict: "user_id" });
    if (saveError) console.warn("Could not save meal plan cache:", saveError.message);

    return mealPlan;
  },

  estimateMeal: async (description) => {
    if (typeof description !== "string" || !description.trim() || description.length > 500) {
      throw new Error("Describe the meal in 1 to 500 characters.");
    }
    const data = await invokeAI({ task: "estimate-meal", description });
    if (!data?.estimate || !Number.isFinite(Number(data.estimate.calories))) throw new Error("AI nutrition estimate was invalid.");
    return { ...data.estimate, name: data.estimate.name || description, mealType: "Meal", fiber: Number(data.estimate.fiber || 0) };
  },

  logWeight: async (weightKg, targetDate = new Date()) => {
    if (!isWeightKg(weightKg)) throw new Error("Weight must be between 30 and 300 kg.");
    const user = await currentUser();
    const dateObj = typeof targetDate === "string" ? new Date(`${targetDate}T12:00:00`) : targetDate;
    const { payload, options } = buildWeightLogUpsert(user.id, weightKg, dateObj);
    const { data, error } = await supabase.from("weight_logs").upsert(payload, options).select().single();
    if (error) throw error;
    return data;
  },

  logSteps: async (steps, targetDate = localDateString()) => {
    if (!isStepCount(steps)) throw new Error("Steps must be a whole number between 0 and 100,000.");
    const user = await currentUser();
    const dateString = typeof targetDate === "string" ? targetDate : localDateString(targetDate);
    const { data, error } = await supabase.from("step_logs").upsert({ user_id: user.id, steps: Number(steps), log_date: dateString }, { onConflict: "user_id,log_date" }).select().single();
    if (error) throw error;
    return data;
  },

  logWorkoutSet: async (exercise, day, weight, reps) => {
    if (!isWorkoutSet({ weight, reps })) throw new Error("Enter a valid set: load 0–1,500 kg and 1–100 whole reps.");
    if (typeof exercise !== "string" || !exercise.trim() || exercise.length > 120) throw new Error("Exercise name is invalid.");
    if (typeof day !== "string" || !day.trim() || day.length > 80) throw new Error("Workout day is invalid.");
    const user = await currentUser();
    const { data, error } = await supabase.from("workout_set_logs").insert({
      user_id: user.id,
      workout_day: day.trim(),
      exercise_name: exercise.trim(),
      load_kg: Number(weight),
      reps: Number(reps)
    }).select().single();
    if (error) throw error;
    return data;
  }
};
