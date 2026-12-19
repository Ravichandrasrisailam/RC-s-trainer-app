-- Phase 2b: exercise library + adaptive workout sessions (blueprint §7).
-- Additive only: no existing table, row, or policy is removed. The existing
-- workout_set_logs table is extended with nullable columns so legacy set
-- history keeps working unchanged and adaptive sets appear in the same
-- history. workout_completions and ai_workout_plans are untouched.
--
-- Apply this migration (separate user go-ahead) before the adaptive panel
-- can save sessions; until then the panel shows a preview with saving
-- paused and the rest of the app is unchanged.

create table if not exists public.exercises (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  primary_muscle text not null check (primary_muscle in (
    'chest', 'back', 'quads', 'hamstrings', 'glutes', 'shoulders',
    'front_delts', 'side_delts', 'rear_delts', 'biceps', 'triceps',
    'calves', 'abs', 'forearms'
  )),
  secondary_muscles text[] not null default '{}',
  equipment text[] not null default '{}',
  movement_pattern text not null,
  is_compound boolean not null default false,
  default_rep_min smallint not null default 8 check (default_rep_min between 1 and 100),
  default_rep_max smallint not null default 12 check (default_rep_max between 1 and 100),
  contraindication_tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  check (default_rep_max >= default_rep_min)
);

-- Unique name so the seed insert below is safely re-runnable.
create unique index if not exists exercises_name_uidx on public.exercises (lower(name));
create index if not exists exercises_primary_muscle_idx on public.exercises (primary_muscle);

alter table public.exercises enable row level security;

-- Exercises are a shared catalogue: signed-in users may read them; clients
-- get no insert/update/delete policy, so only migrations/service role write.
drop policy if exists exercises_select_authenticated on public.exercises;
create policy exercises_select_authenticated on public.exercises
  for select to authenticated using (true);

revoke all on public.exercises from anon, public;
grant select on public.exercises to authenticated;

create table if not exists public.workout_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  scheduled_date date not null default current_date,
  split_day text not null check (split_day in (
    'push', 'pull', 'legs', 'upper', 'lower',
    'push_a', 'pull_a', 'legs_a', 'push_b', 'pull_b', 'legs_b',
    'upper_a', 'lower_a', 'upper_b', 'lower_b',
    'full_body_a', 'full_body_b'
  )),
  status text not null default 'planned'
    check (status in ('planned', 'in_progress', 'completed', 'skipped')),
  generated_by text not null default 'rules',
  reason text,
  readiness jsonb,
  completed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists workout_sessions_user_date_idx
  on public.workout_sessions (user_id, scheduled_date desc, created_at desc);

alter table public.workout_sessions enable row level security;

drop policy if exists workout_sessions_select_own on public.workout_sessions;
drop policy if exists workout_sessions_insert_own on public.workout_sessions;
drop policy if exists workout_sessions_update_own on public.workout_sessions;
drop policy if exists workout_sessions_delete_own on public.workout_sessions;
create policy workout_sessions_select_own on public.workout_sessions
  for select to authenticated using ((select auth.uid()) = user_id);
create policy workout_sessions_insert_own on public.workout_sessions
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy workout_sessions_update_own on public.workout_sessions
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy workout_sessions_delete_own on public.workout_sessions
  for delete to authenticated using ((select auth.uid()) = user_id);

revoke all on public.workout_sessions from anon, public;
grant select, insert, update, delete on public.workout_sessions to authenticated;

create table if not exists public.workout_session_exercises (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.workout_sessions(id) on delete cascade,
  -- Denormalised owner so RLS stays a simple own-rows check; the insert
  -- policy additionally requires the parent session to be the caller's.
  user_id uuid not null references auth.users(id) on delete cascade,
  exercise_id uuid references public.exercises(id) on delete set null,
  exercise_name text not null,
  primary_muscle text,
  order_index smallint not null default 0 check (order_index >= 0),
  planned_sets smallint not null default 3 check (planned_sets between 1 and 20),
  planned_rep_min smallint check (planned_rep_min is null or planned_rep_min between 1 and 100),
  planned_rep_max smallint check (planned_rep_max is null or planned_rep_max between 1 and 100),
  planned_weight_kg numeric(7, 2) check (planned_weight_kg is null or planned_weight_kg between 0 and 1500),
  target_rir_min smallint check (target_rir_min is null or target_rir_min between 0 and 10),
  target_rir_max smallint check (target_rir_max is null or target_rir_max between 0 and 10),
  created_at timestamptz not null default now()
);

create index if not exists workout_session_exercises_session_idx
  on public.workout_session_exercises (session_id, order_index);
create index if not exists workout_session_exercises_user_idx
  on public.workout_session_exercises (user_id, created_at desc);

alter table public.workout_session_exercises enable row level security;

drop policy if exists workout_session_exercises_select_own on public.workout_session_exercises;
drop policy if exists workout_session_exercises_insert_own on public.workout_session_exercises;
drop policy if exists workout_session_exercises_update_own on public.workout_session_exercises;
drop policy if exists workout_session_exercises_delete_own on public.workout_session_exercises;
create policy workout_session_exercises_select_own on public.workout_session_exercises
  for select to authenticated using ((select auth.uid()) = user_id);
create policy workout_session_exercises_insert_own on public.workout_session_exercises
  for insert to authenticated with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.workout_sessions
      where workout_sessions.id = session_id
        and workout_sessions.user_id = (select auth.uid())
    )
  );
create policy workout_session_exercises_update_own on public.workout_session_exercises
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy workout_session_exercises_delete_own on public.workout_session_exercises
  for delete to authenticated using ((select auth.uid()) = user_id);

revoke all on public.workout_session_exercises from anon, public;
grant select, insert, update, delete on public.workout_session_exercises to authenticated;

-- Extend the existing set-log table additively. Legacy rows keep nulls in
-- the new columns; adaptive rows link back to their session/exercise and
-- snapshot the primary muscle so volume maths survives catalogue edits.
alter table public.workout_set_logs
  add column if not exists session_id uuid references public.workout_sessions(id) on delete cascade,
  add column if not exists session_exercise_id uuid references public.workout_session_exercises(id) on delete cascade,
  add column if not exists exercise_id uuid references public.exercises(id) on delete set null,
  add column if not exists set_index smallint check (set_index is null or set_index between 1 and 50),
  add column if not exists rir smallint check (rir is null or rir between 0 and 10),
  add column if not exists primary_muscle text;

create index if not exists workout_set_logs_session_idx
  on public.workout_set_logs (session_id);
create index if not exists workout_set_logs_user_exercise_idx
  on public.workout_set_logs (user_id, exercise_name, logged_at desc);

-- Seed catalogue (80 exercises: full gym + dumbbell/band home + bodyweight).
-- Mirrors frontend/src/lib/exerciseCatalogue.js; re-running is safe.
insert into public.exercises (
  name, primary_muscle, secondary_muscles, equipment, movement_pattern,
  is_compound, default_rep_min, default_rep_max, contraindication_tags
) values
  ('Barbell Bench Press', 'chest', array['triceps', 'front_delts']::text[], array['barbell', 'bench']::text[], 'horizontal_push', true, 6, 10, array['shoulder', 'wrist']::text[]),
  ('Incline Barbell Bench Press', 'chest', array['triceps', 'front_delts']::text[], array['barbell', 'bench']::text[], 'incline_push', true, 6, 10, array['shoulder', 'wrist']::text[]),
  ('Incline Dumbbell Bench Press', 'chest', array['triceps', 'front_delts']::text[], array['dumbbell', 'bench']::text[], 'incline_push', true, 8, 12, array['shoulder']::text[]),
  ('Flat Dumbbell Press', 'chest', array['triceps', 'front_delts']::text[], array['dumbbell', 'bench']::text[], 'horizontal_push', true, 8, 12, array['shoulder']::text[]),
  ('Dumbbell Floor Press', 'chest', array['triceps', 'front_delts']::text[], array['dumbbell']::text[], 'horizontal_push', true, 8, 12, '{}'::text[]),
  ('Machine Chest Press', 'chest', array['triceps', 'front_delts']::text[], array['machine']::text[], 'horizontal_push', true, 8, 12, '{}'::text[]),
  ('Cable Chest Flye', 'chest', array['front_delts']::text[], array['cable']::text[], 'fly', false, 10, 15, array['shoulder']::text[]),
  ('Dumbbell Chest Flye', 'chest', array['front_delts']::text[], array['dumbbell']::text[], 'fly', false, 10, 15, array['shoulder']::text[]),
  ('Standard Push-up', 'chest', array['triceps', 'front_delts']::text[], array['bodyweight']::text[], 'horizontal_push', true, 8, 15, array['wrist']::text[]),
  ('Deficit Push-up (Deep Stretch)', 'chest', array['triceps', 'front_delts']::text[], array['bodyweight']::text[], 'horizontal_push', true, 8, 12, array['wrist', 'shoulder']::text[]),
  ('Band Chest Press', 'chest', array['triceps', 'front_delts']::text[], array['band']::text[], 'horizontal_push', true, 10, 15, '{}'::text[]),
  ('Barbell Bent-Over Row', 'back', array['biceps', 'rear_delts']::text[], array['barbell']::text[], 'horizontal_pull', true, 6, 10, array['lower_back']::text[]),
  ('Chest-Supported T-Bar Row', 'back', array['biceps', 'rear_delts']::text[], array['machine']::text[], 'horizontal_pull', true, 8, 12, '{}'::text[]),
  ('Seated Cable Row', 'back', array['biceps', 'rear_delts']::text[], array['cable']::text[], 'horizontal_pull', true, 8, 12, '{}'::text[]),
  ('Lat Pulldown (Neutral Grip)', 'back', array['biceps', 'rear_delts']::text[], array['cable']::text[], 'vertical_pull', true, 8, 12, '{}'::text[]),
  ('Pull-up', 'back', array['biceps', 'rear_delts']::text[], array['bodyweight', 'pull_up_bar']::text[], 'vertical_pull', true, 5, 10, array['shoulder', 'elbow']::text[]),
  ('Single-Arm Dumbbell Row', 'back', array['biceps', 'rear_delts']::text[], array['dumbbell']::text[], 'horizontal_pull', true, 8, 12, '{}'::text[]),
  ('Dumbbell Chest-Supported Row', 'back', array['biceps', 'rear_delts']::text[], array['dumbbell', 'bench']::text[], 'horizontal_pull', true, 8, 12, '{}'::text[]),
  ('Straight-Arm Cable Pulldown', 'back', array['triceps']::text[], array['cable']::text[], 'vertical_pull', false, 10, 15, array['shoulder']::text[]),
  ('Inverted Row (Under Table / Sturdy Bar)', 'back', array['biceps', 'rear_delts']::text[], array['bodyweight']::text[], 'horizontal_pull', true, 8, 15, '{}'::text[]),
  ('Band Row', 'back', array['biceps', 'rear_delts']::text[], array['band']::text[], 'horizontal_pull', true, 10, 15, '{}'::text[]),
  ('Band Lat Pulldown', 'back', array['biceps']::text[], array['band']::text[], 'vertical_pull', true, 10, 15, '{}'::text[]),
  ('Standing Overhead Barbell Press', 'shoulders', array['triceps', 'front_delts']::text[], array['barbell']::text[], 'vertical_push', true, 6, 10, array['shoulder', 'lower_back']::text[]),
  ('Seated Dumbbell Shoulder Press', 'shoulders', array['triceps', 'front_delts']::text[], array['dumbbell']::text[], 'vertical_push', true, 8, 12, array['shoulder']::text[]),
  ('Machine Shoulder Press', 'shoulders', array['triceps', 'front_delts']::text[], array['machine']::text[], 'vertical_push', true, 8, 12, '{}'::text[]),
  ('Pike Push-up (Floor)', 'shoulders', array['triceps', 'front_delts', 'chest']::text[], array['bodyweight']::text[], 'vertical_push', true, 6, 12, array['shoulder', 'wrist']::text[]),
  ('Dumbbell Lateral Raise', 'side_delts', array['shoulders']::text[], array['dumbbell']::text[], 'shoulder_abduction', false, 10, 15, '{}'::text[]),
  ('Cable Lateral Raise (Behind Back)', 'side_delts', array['shoulders']::text[], array['cable']::text[], 'shoulder_abduction', false, 10, 15, '{}'::text[]),
  ('Band Lateral Raise', 'side_delts', array['shoulders']::text[], array['band']::text[], 'shoulder_abduction', false, 12, 20, '{}'::text[]),
  ('Leaning Bodyweight Lateral Raise', 'side_delts', array['shoulders']::text[], array['bodyweight']::text[], 'shoulder_abduction', false, 8, 15, array['shoulder']::text[]),
  ('Reverse Pec Deck Flye', 'rear_delts', array['back']::text[], array['machine']::text[], 'rear_delt_fly', false, 10, 15, '{}'::text[]),
  ('Dumbbell Rear Delt Flye', 'rear_delts', array['back']::text[], array['dumbbell']::text[], 'rear_delt_fly', false, 10, 15, '{}'::text[]),
  ('Face Pull with External Rotation', 'rear_delts', array['back', 'shoulders']::text[], array['cable']::text[], 'horizontal_pull', false, 10, 15, '{}'::text[]),
  ('Band Face Pull', 'rear_delts', array['back', 'shoulders']::text[], array['band']::text[], 'horizontal_pull', false, 12, 20, '{}'::text[]),
  ('Prone Y-T-W Floor Raise', 'rear_delts', array['back', 'shoulders']::text[], array['bodyweight']::text[], 'rear_delt_fly', false, 10, 15, '{}'::text[]),
  ('Barbell / EZ-Bar Bicep Curl', 'biceps', array['forearms']::text[], array['barbell']::text[], 'elbow_flexion', false, 8, 12, array['elbow', 'wrist']::text[]),
  ('Incline Dumbbell Bicep Curl', 'biceps', array['forearms']::text[], array['dumbbell', 'bench']::text[], 'elbow_flexion', false, 8, 12, array['shoulder']::text[]),
  ('Dumbbell Hammer Curl', 'biceps', array['forearms']::text[], array['dumbbell']::text[], 'elbow_flexion', false, 8, 12, '{}'::text[]),
  ('Standing Dumbbell Curl', 'biceps', array['forearms']::text[], array['dumbbell']::text[], 'elbow_flexion', false, 8, 12, '{}'::text[]),
  ('Cable Bicep Curl', 'biceps', array['forearms']::text[], array['cable']::text[], 'elbow_flexion', false, 10, 15, '{}'::text[]),
  ('Band Bicep Curl', 'biceps', array['forearms']::text[], array['band']::text[], 'elbow_flexion', false, 10, 15, '{}'::text[]),
  ('Doorframe Single-Arm Bicep Curl', 'biceps', array['forearms']::text[], array['bodyweight']::text[], 'elbow_flexion', false, 8, 12, array['elbow']::text[]),
  ('Triceps Cable Rope Pushdown', 'triceps', '{}'::text[], array['cable']::text[], 'elbow_extension', false, 10, 15, array['elbow']::text[]),
  ('Overhead Cable Triceps Extension', 'triceps', '{}'::text[], array['cable']::text[], 'elbow_extension', false, 10, 15, array['elbow', 'shoulder']::text[]),
  ('Skull Crushers (EZ-Bar / DB)', 'triceps', '{}'::text[], array['barbell', 'bench']::text[], 'elbow_extension', false, 8, 12, array['elbow']::text[]),
  ('Dumbbell Overhead Triceps Extension', 'triceps', '{}'::text[], array['dumbbell']::text[], 'elbow_extension', false, 10, 15, array['elbow']::text[]),
  ('Band Triceps Pushdown', 'triceps', '{}'::text[], array['band']::text[], 'elbow_extension', false, 10, 15, '{}'::text[]),
  ('Bench / Chair Triceps Dips', 'triceps', array['chest', 'front_delts']::text[], array['bodyweight']::text[], 'elbow_extension', true, 8, 15, array['shoulder', 'elbow']::text[]),
  ('Close-Grip Push-up', 'triceps', array['chest', 'front_delts']::text[], array['bodyweight']::text[], 'horizontal_push', true, 8, 15, array['wrist']::text[]),
  ('Barbell Back Squat', 'quads', array['glutes', 'hamstrings']::text[], array['barbell']::text[], 'squat', true, 5, 10, array['knee', 'lower_back']::text[]),
  ('Leg Press (45° Sled)', 'quads', array['glutes']::text[], array['machine']::text[], 'squat', true, 8, 12, array['knee']::text[]),
  ('Hack Squat Machine', 'quads', array['glutes']::text[], array['machine']::text[], 'squat', true, 8, 12, array['knee']::text[]),
  ('Goblet Squat (Dumbbell)', 'quads', array['glutes']::text[], array['dumbbell']::text[], 'squat', true, 8, 15, '{}'::text[]),
  ('Bulgarian Split Squat (Dumbbells)', 'quads', array['glutes']::text[], array['dumbbell']::text[], 'lunge', true, 8, 12, array['knee']::text[]),
  ('Dumbbell Walking Lunge', 'quads', array['glutes', 'hamstrings']::text[], array['dumbbell']::text[], 'lunge', true, 8, 12, array['knee']::text[]),
  ('Leg Extension Machine', 'quads', '{}'::text[], array['machine']::text[], 'knee_extension', false, 10, 15, array['knee']::text[]),
  ('Bodyweight Bulgarian Split Squat', 'quads', array['glutes']::text[], array['bodyweight']::text[], 'lunge', true, 8, 15, array['knee']::text[]),
  ('Air Squats (Slow 3s Negative)', 'quads', array['glutes']::text[], array['bodyweight']::text[], 'squat', true, 12, 20, '{}'::text[]),
  ('Walking Lunges', 'quads', array['glutes', 'hamstrings']::text[], array['bodyweight']::text[], 'lunge', true, 10, 15, array['knee']::text[]),
  ('Romanian Deadlift (Barbell)', 'hamstrings', array['glutes', 'back']::text[], array['barbell']::text[], 'hinge', true, 6, 10, array['lower_back']::text[]),
  ('Conventional Deadlift', 'hamstrings', array['glutes', 'back']::text[], array['barbell']::text[], 'hinge', true, 4, 8, array['lower_back']::text[]),
  ('Dumbbell Romanian Deadlift', 'hamstrings', array['glutes']::text[], array['dumbbell']::text[], 'hinge', true, 8, 12, '{}'::text[]),
  ('Barbell Hip Thrust', 'glutes', array['hamstrings']::text[], array['barbell', 'bench']::text[], 'hip_extension', true, 8, 12, '{}'::text[]),
  ('Dumbbell Hip Thrust', 'glutes', array['hamstrings']::text[], array['dumbbell']::text[], 'hip_extension', true, 10, 15, '{}'::text[]),
  ('Single-Leg Glute Bridge', 'glutes', array['hamstrings']::text[], array['bodyweight']::text[], 'hip_extension', true, 10, 15, '{}'::text[]),
  ('Seated Leg Curl', 'hamstrings', array['calves']::text[], array['machine']::text[], 'knee_flexion', false, 10, 15, '{}'::text[]),
  ('Lying Leg Curl', 'hamstrings', array['calves']::text[], array['machine']::text[], 'knee_flexion', false, 10, 15, '{}'::text[]),
  ('Band Leg Curl', 'hamstrings', array['calves']::text[], array['band']::text[], 'knee_flexion', false, 10, 15, '{}'::text[]),
  ('Nordic Hamstring Curl (Assisted)', 'hamstrings', array['glutes']::text[], array['bodyweight']::text[], 'knee_flexion', true, 4, 8, array['knee']::text[]),
  ('Towel Floor Sliding Leg Curl', 'hamstrings', array['glutes']::text[], array['bodyweight']::text[], 'knee_flexion', false, 8, 12, '{}'::text[]),
  ('Single-Leg Romanian Deadlift (Bodyweight)', 'hamstrings', array['glutes']::text[], array['bodyweight']::text[], 'hinge', true, 8, 12, '{}'::text[]),
  ('Standing Machine Calf Raise', 'calves', '{}'::text[], array['machine']::text[], 'plantar_flexion', false, 8, 15, array['ankle']::text[]),
  ('Seated Calf Raise', 'calves', '{}'::text[], array['machine']::text[], 'plantar_flexion', false, 10, 15, array['ankle']::text[]),
  ('Dumbbell Calf Raise', 'calves', '{}'::text[], array['dumbbell']::text[], 'plantar_flexion', false, 10, 15, array['ankle']::text[]),
  ('Single-Leg Standing Calf Raise (Stair Step)', 'calves', '{}'::text[], array['bodyweight']::text[], 'plantar_flexion', false, 10, 20, array['ankle']::text[]),
  ('Cable Crunch', 'abs', '{}'::text[], array['cable']::text[], 'trunk_flexion', false, 10, 15, '{}'::text[]),
  ('Hanging Knee / Leg Raise', 'abs', '{}'::text[], array['bodyweight', 'pull_up_bar']::text[], 'trunk_flexion', false, 8, 15, array['shoulder']::text[]),
  ('Reverse Crunch', 'abs', '{}'::text[], array['bodyweight']::text[], 'trunk_flexion', false, 10, 15, '{}'::text[]),
  ('Deadbug Core Stabilization', 'abs', '{}'::text[], array['bodyweight']::text[], 'anti_extension', false, 8, 12, '{}'::text[]),
  ('Prone Back Extension (Superman)', 'back', array['glutes', 'hamstrings']::text[], array['bodyweight']::text[], 'horizontal_pull', false, 10, 15, '{}'::text[])
on conflict (lower(name)) do nothing;
