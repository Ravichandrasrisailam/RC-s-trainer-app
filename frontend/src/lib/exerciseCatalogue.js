/**
 * Bundled exercise catalogue (Phase 2b).
 *
 * This mirrors the seed rows in
 * supabase/migrations/202612190010_phase2b_adaptive_workouts.sql — a unit
 * test asserts every name here appears in that migration so the two cannot
 * silently drift. The database catalogue is the source of truth once the
 * migration is applied; this copy lets the adaptive panel show a preview
 * (with saving paused) before then, and lets the rules engine be tested
 * against the real catalogue.
 *
 * Tuple columns:
 *   [name, primary_muscle, secondary_muscles, equipment, movement_pattern,
 *    is_compound, default_rep_min, default_rep_max, contraindication_tags]
 *
 * `equipment` lists what the exercise *requires* (all of it must be
 * available). Contraindication tags are conservative "avoid if this area is
 * flagged" markers for filtering only — general fitness guidance, not
 * medical advice.
 */

const ROWS = [
  // Chest
  ["Barbell Bench Press", "chest", ["triceps", "front_delts"], ["barbell", "bench"], "horizontal_push", true, 6, 10, ["shoulder", "wrist"]],
  ["Incline Barbell Bench Press", "chest", ["triceps", "front_delts"], ["barbell", "bench"], "incline_push", true, 6, 10, ["shoulder", "wrist"]],
  ["Incline Dumbbell Bench Press", "chest", ["triceps", "front_delts"], ["dumbbell", "bench"], "incline_push", true, 8, 12, ["shoulder"]],
  ["Flat Dumbbell Press", "chest", ["triceps", "front_delts"], ["dumbbell", "bench"], "horizontal_push", true, 8, 12, ["shoulder"]],
  ["Dumbbell Floor Press", "chest", ["triceps", "front_delts"], ["dumbbell"], "horizontal_push", true, 8, 12, []],
  ["Machine Chest Press", "chest", ["triceps", "front_delts"], ["machine"], "horizontal_push", true, 8, 12, []],
  ["Cable Chest Flye", "chest", ["front_delts"], ["cable"], "fly", false, 10, 15, ["shoulder"]],
  ["Dumbbell Chest Flye", "chest", ["front_delts"], ["dumbbell"], "fly", false, 10, 15, ["shoulder"]],
  ["Standard Push-up", "chest", ["triceps", "front_delts"], ["bodyweight"], "horizontal_push", true, 8, 15, ["wrist"]],
  ["Deficit Push-up (Deep Stretch)", "chest", ["triceps", "front_delts"], ["bodyweight"], "horizontal_push", true, 8, 12, ["wrist", "shoulder"]],
  ["Band Chest Press", "chest", ["triceps", "front_delts"], ["band"], "horizontal_push", true, 10, 15, []],

  // Back
  ["Barbell Bent-Over Row", "back", ["biceps", "rear_delts"], ["barbell"], "horizontal_pull", true, 6, 10, ["lower_back"]],
  ["Chest-Supported T-Bar Row", "back", ["biceps", "rear_delts"], ["machine"], "horizontal_pull", true, 8, 12, []],
  ["Seated Cable Row", "back", ["biceps", "rear_delts"], ["cable"], "horizontal_pull", true, 8, 12, []],
  ["Lat Pulldown (Neutral Grip)", "back", ["biceps", "rear_delts"], ["cable"], "vertical_pull", true, 8, 12, []],
  ["Pull-up", "back", ["biceps", "rear_delts"], ["bodyweight", "pull_up_bar"], "vertical_pull", true, 5, 10, ["shoulder", "elbow"]],
  ["Single-Arm Dumbbell Row", "back", ["biceps", "rear_delts"], ["dumbbell"], "horizontal_pull", true, 8, 12, []],
  ["Dumbbell Chest-Supported Row", "back", ["biceps", "rear_delts"], ["dumbbell", "bench"], "horizontal_pull", true, 8, 12, []],
  ["Straight-Arm Cable Pulldown", "back", ["triceps"], ["cable"], "vertical_pull", false, 10, 15, ["shoulder"]],
  ["Inverted Row (Under Table / Sturdy Bar)", "back", ["biceps", "rear_delts"], ["bodyweight"], "horizontal_pull", true, 8, 15, []],
  ["Band Row", "back", ["biceps", "rear_delts"], ["band"], "horizontal_pull", true, 10, 15, []],
  ["Band Lat Pulldown", "back", ["biceps"], ["band"], "vertical_pull", true, 10, 15, []],

  // Shoulders (front / side / rear delts)
  ["Standing Overhead Barbell Press", "shoulders", ["triceps", "front_delts"], ["barbell"], "vertical_push", true, 6, 10, ["shoulder", "lower_back"]],
  ["Seated Dumbbell Shoulder Press", "shoulders", ["triceps", "front_delts"], ["dumbbell"], "vertical_push", true, 8, 12, ["shoulder"]],
  ["Machine Shoulder Press", "shoulders", ["triceps", "front_delts"], ["machine"], "vertical_push", true, 8, 12, []],
  ["Pike Push-up (Floor)", "shoulders", ["triceps", "front_delts", "chest"], ["bodyweight"], "vertical_push", true, 6, 12, ["shoulder", "wrist"]],
  ["Dumbbell Lateral Raise", "side_delts", ["shoulders"], ["dumbbell"], "shoulder_abduction", false, 10, 15, []],
  ["Cable Lateral Raise (Behind Back)", "side_delts", ["shoulders"], ["cable"], "shoulder_abduction", false, 10, 15, []],
  ["Band Lateral Raise", "side_delts", ["shoulders"], ["band"], "shoulder_abduction", false, 12, 20, []],
  ["Leaning Bodyweight Lateral Raise", "side_delts", ["shoulders"], ["bodyweight"], "shoulder_abduction", false, 8, 15, ["shoulder"]],
  ["Reverse Pec Deck Flye", "rear_delts", ["back"], ["machine"], "rear_delt_fly", false, 10, 15, []],
  ["Dumbbell Rear Delt Flye", "rear_delts", ["back"], ["dumbbell"], "rear_delt_fly", false, 10, 15, []],
  ["Face Pull with External Rotation", "rear_delts", ["back", "shoulders"], ["cable"], "horizontal_pull", false, 10, 15, []],
  ["Band Face Pull", "rear_delts", ["back", "shoulders"], ["band"], "horizontal_pull", false, 12, 20, []],
  ["Prone Y-T-W Floor Raise", "rear_delts", ["back", "shoulders"], ["bodyweight"], "rear_delt_fly", false, 10, 15, []],

  // Biceps
  ["Barbell / EZ-Bar Bicep Curl", "biceps", ["forearms"], ["barbell"], "elbow_flexion", false, 8, 12, ["elbow", "wrist"]],
  ["Incline Dumbbell Bicep Curl", "biceps", ["forearms"], ["dumbbell", "bench"], "elbow_flexion", false, 8, 12, ["shoulder"]],
  ["Dumbbell Hammer Curl", "biceps", ["forearms"], ["dumbbell"], "elbow_flexion", false, 8, 12, []],
  ["Standing Dumbbell Curl", "biceps", ["forearms"], ["dumbbell"], "elbow_flexion", false, 8, 12, []],
  ["Cable Bicep Curl", "biceps", ["forearms"], ["cable"], "elbow_flexion", false, 10, 15, []],
  ["Band Bicep Curl", "biceps", ["forearms"], ["band"], "elbow_flexion", false, 10, 15, []],
  ["Doorframe Single-Arm Bicep Curl", "biceps", ["forearms"], ["bodyweight"], "elbow_flexion", false, 8, 12, ["elbow"]],

  // Triceps
  ["Triceps Cable Rope Pushdown", "triceps", [], ["cable"], "elbow_extension", false, 10, 15, ["elbow"]],
  ["Overhead Cable Triceps Extension", "triceps", [], ["cable"], "elbow_extension", false, 10, 15, ["elbow", "shoulder"]],
  ["Skull Crushers (EZ-Bar / DB)", "triceps", [], ["barbell", "bench"], "elbow_extension", false, 8, 12, ["elbow"]],
  ["Dumbbell Overhead Triceps Extension", "triceps", [], ["dumbbell"], "elbow_extension", false, 10, 15, ["elbow"]],
  ["Band Triceps Pushdown", "triceps", [], ["band"], "elbow_extension", false, 10, 15, []],
  ["Bench / Chair Triceps Dips", "triceps", ["chest", "front_delts"], ["bodyweight"], "elbow_extension", true, 8, 15, ["shoulder", "elbow"]],
  ["Close-Grip Push-up", "triceps", ["chest", "front_delts"], ["bodyweight"], "horizontal_push", true, 8, 15, ["wrist"]],

  // Quads
  ["Barbell Back Squat", "quads", ["glutes", "hamstrings"], ["barbell"], "squat", true, 5, 10, ["knee", "lower_back"]],
  ["Leg Press (45° Sled)", "quads", ["glutes"], ["machine"], "squat", true, 8, 12, ["knee"]],
  ["Hack Squat Machine", "quads", ["glutes"], ["machine"], "squat", true, 8, 12, ["knee"]],
  ["Goblet Squat (Dumbbell)", "quads", ["glutes"], ["dumbbell"], "squat", true, 8, 15, []],
  ["Bulgarian Split Squat (Dumbbells)", "quads", ["glutes"], ["dumbbell"], "lunge", true, 8, 12, ["knee"]],
  ["Dumbbell Walking Lunge", "quads", ["glutes", "hamstrings"], ["dumbbell"], "lunge", true, 8, 12, ["knee"]],
  ["Leg Extension Machine", "quads", [], ["machine"], "knee_extension", false, 10, 15, ["knee"]],
  ["Bodyweight Bulgarian Split Squat", "quads", ["glutes"], ["bodyweight"], "lunge", true, 8, 15, ["knee"]],
  ["Air Squats (Slow 3s Negative)", "quads", ["glutes"], ["bodyweight"], "squat", true, 12, 20, []],
  ["Walking Lunges", "quads", ["glutes", "hamstrings"], ["bodyweight"], "lunge", true, 10, 15, ["knee"]],

  // Hamstrings & glutes
  ["Romanian Deadlift (Barbell)", "hamstrings", ["glutes", "back"], ["barbell"], "hinge", true, 6, 10, ["lower_back"]],
  ["Conventional Deadlift", "hamstrings", ["glutes", "back"], ["barbell"], "hinge", true, 4, 8, ["lower_back"]],
  ["Dumbbell Romanian Deadlift", "hamstrings", ["glutes"], ["dumbbell"], "hinge", true, 8, 12, []],
  ["Barbell Hip Thrust", "glutes", ["hamstrings"], ["barbell", "bench"], "hip_extension", true, 8, 12, []],
  ["Dumbbell Hip Thrust", "glutes", ["hamstrings"], ["dumbbell"], "hip_extension", true, 10, 15, []],
  ["Single-Leg Glute Bridge", "glutes", ["hamstrings"], ["bodyweight"], "hip_extension", true, 10, 15, []],
  ["Seated Leg Curl", "hamstrings", ["calves"], ["machine"], "knee_flexion", false, 10, 15, []],
  ["Lying Leg Curl", "hamstrings", ["calves"], ["machine"], "knee_flexion", false, 10, 15, []],
  ["Band Leg Curl", "hamstrings", ["calves"], ["band"], "knee_flexion", false, 10, 15, []],
  ["Nordic Hamstring Curl (Assisted)", "hamstrings", ["glutes"], ["bodyweight"], "knee_flexion", true, 4, 8, ["knee"]],
  ["Towel Floor Sliding Leg Curl", "hamstrings", ["glutes"], ["bodyweight"], "knee_flexion", false, 8, 12, []],
  ["Single-Leg Romanian Deadlift (Bodyweight)", "hamstrings", ["glutes"], ["bodyweight"], "hinge", true, 8, 12, []],

  // Calves
  ["Standing Machine Calf Raise", "calves", [], ["machine"], "plantar_flexion", false, 8, 15, ["ankle"]],
  ["Seated Calf Raise", "calves", [], ["machine"], "plantar_flexion", false, 10, 15, ["ankle"]],
  ["Dumbbell Calf Raise", "calves", [], ["dumbbell"], "plantar_flexion", false, 10, 15, ["ankle"]],
  ["Single-Leg Standing Calf Raise (Stair Step)", "calves", [], ["bodyweight"], "plantar_flexion", false, 10, 20, ["ankle"]],

  // Abs / core
  ["Cable Crunch", "abs", [], ["cable"], "trunk_flexion", false, 10, 15, []],
  ["Hanging Knee / Leg Raise", "abs", [], ["bodyweight", "pull_up_bar"], "trunk_flexion", false, 8, 15, ["shoulder"]],
  ["Reverse Crunch", "abs", [], ["bodyweight"], "trunk_flexion", false, 10, 15, []],
  ["Deadbug Core Stabilization", "abs", [], ["bodyweight"], "anti_extension", false, 8, 12, []],
  ["Prone Back Extension (Superman)", "back", ["glutes", "hamstrings"], ["bodyweight"], "horizontal_pull", false, 10, 15, []]
];

export const EXERCISE_CATALOGUE = ROWS.map(([
  name, primary_muscle, secondary_muscles, equipment, movement_pattern,
  is_compound, default_rep_min, default_rep_max, contraindication_tags
]) => ({
  id: null,
  name,
  primary_muscle,
  secondary_muscles,
  equipment,
  movement_pattern,
  is_compound,
  default_rep_min,
  default_rep_max,
  contraindication_tags
}));
