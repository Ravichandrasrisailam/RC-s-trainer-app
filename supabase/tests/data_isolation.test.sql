begin;

create extension if not exists pgtap with schema extensions;
select extensions.plan(38);

insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data
) values
  ('60000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'rls-user-a@example.test', '', now(), '{}'::jsonb, '{}'::jsonb),
  ('60000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'rls-user-b@example.test', '', now(), '{}'::jsonb, '{}'::jsonb)
on conflict (id) do nothing;

select extensions.is(
  (select count(*)::integer from public.profiles where id in (
    '60000000-0000-4000-8000-000000000001',
    '60000000-0000-4000-8000-000000000002'
  )),
  2,
  'auth user creation bootstraps a profile'
);
select extensions.is(
  (select has_onboarded from public.profiles where id = '60000000-0000-4000-8000-000000000001'),
  false,
  'new auth profiles remain unonboarded until a user saves a baseline'
);
select extensions.is(
  (select not attnotnull from pg_attribute
    where attrelid = 'public.profiles'::regclass and attname = 'steps_target' and not attisdropped),
  true,
  'new auth profiles may leave the step target unset until onboarding'
);
select extensions.is(
  (select not attnotnull from pg_attribute
    where attrelid = 'public.profiles'::regclass and attname = 'calories_target' and not attisdropped),
  true,
  'new auth profiles may leave the calorie target unset until onboarding'
);

insert into public.profiles (
  id, email, name, height_cm, weight_kg, goal, activity_level,
  training_days_per_week, steps_target, protein_target_g, calories_target, has_onboarded
) values
  ('60000000-0000-4000-8000-000000000001', 'rls-user-a@example.test', 'RLS User A', 170, 70, 'FAT_LOSS', 'MODERATE', 3, 8000, 100, 2000, true),
  ('60000000-0000-4000-8000-000000000002', 'rls-user-b@example.test', 'RLS User B', 175, 75, 'MUSCLE_GAIN', 'LIGHT', 4, 9000, 120, 2400, true)
on conflict (id) do update set
  email = excluded.email,
  name = excluded.name,
  height_cm = excluded.height_cm,
  weight_kg = excluded.weight_kg,
  goal = excluded.goal,
  activity_level = excluded.activity_level,
  training_days_per_week = excluded.training_days_per_week,
  steps_target = excluded.steps_target,
  protein_target_g = excluded.protein_target_g,
  calories_target = excluded.calories_target,
  has_onboarded = excluded.has_onboarded;

insert into public.meal_logs (user_id, title, calories)
values
  ('60000000-0000-4000-8000-000000000001', 'RLS test meal A', 100),
  ('60000000-0000-4000-8000-000000000002', 'RLS test meal B', 200);
insert into public.step_logs (user_id, steps, log_date)
values
  ('60000000-0000-4000-8000-000000000001', 1000, current_date),
  ('60000000-0000-4000-8000-000000000002', 2000, current_date);
insert into public.weight_logs (user_id, weight_kg, logged_on)
values
  ('60000000-0000-4000-8000-000000000001', 70, current_date),
  ('60000000-0000-4000-8000-000000000002', 75, current_date);
insert into public.workout_completions (user_id, workout_id, workout_title)
values
  ('60000000-0000-4000-8000-000000000001', 'rls-a', 'RLS test workout A'),
  ('60000000-0000-4000-8000-000000000002', 'rls-b', 'RLS test workout B');
insert into public.workout_set_logs (user_id, workout_day, exercise_name, load_kg, reps)
values
  ('60000000-0000-4000-8000-000000000001', 'Test day', 'RLS test lift A', 10, 5),
  ('60000000-0000-4000-8000-000000000002', 'Test day', 'RLS test lift B', 20, 5);
insert into public.ai_workout_plans (user_id, training_days_per_week, profile_snapshot, plan)
values
  ('60000000-0000-4000-8000-000000000001', 3, '{}'::jsonb, '{"label":"RLS plan A","days":[]}'),
  ('60000000-0000-4000-8000-000000000002', 4, '{}'::jsonb, '{"label":"RLS plan B","days":[]}');
insert into public.ai_meal_plans (user_id, profile_snapshot, meal_plan)
values
  ('60000000-0000-4000-8000-000000000001', '{}'::jsonb, '{"label":"RLS meals A","meals":[]}'),
  ('60000000-0000-4000-8000-000000000002', '{}'::jsonb, '{"label":"RLS meals B","meals":[]}');

insert into public.meal_log_items (user_id, log_date, meal_type, custom_name, quantity_g, kcal, protein_g)
values
  ('60000000-0000-4000-8000-000000000001', current_date, 'Breakfast', 'RLS test item A', 100, 150, 5),
  ('60000000-0000-4000-8000-000000000002', current_date, 'Breakfast', 'RLS test item B', 100, 200, 8);
insert into public.daily_targets (user_id, effective_date, kcal, protein_g, carbs_g, fat_g, fibre_g)
values
  ('60000000-0000-4000-8000-000000000001', current_date, 2000, 140, 220, 65, 28),
  ('60000000-0000-4000-8000-000000000002', current_date, 2400, 160, 270, 75, 34);

-- Phase 2b: exercise catalogue, adaptive sessions, session exercises.
insert into public.workout_sessions (id, user_id, scheduled_date, split_day, status)
values
  ('60000000-0000-4000-8000-000000000011', '60000000-0000-4000-8000-000000000001', current_date, 'push', 'completed'),
  ('60000000-0000-4000-8000-000000000012', '60000000-0000-4000-8000-000000000002', current_date, 'pull', 'completed');
insert into public.workout_session_exercises (
  id, session_id, user_id, exercise_id, exercise_name, primary_muscle, order_index, planned_sets
) values
  ('60000000-0000-4000-8000-000000000021', '60000000-0000-4000-8000-000000000011',
   '60000000-0000-4000-8000-000000000001',
   (select id from public.exercises where name = 'Barbell Bench Press'),
   'Barbell Bench Press', 'chest', 0, 3),
  ('60000000-0000-4000-8000-000000000022', '60000000-0000-4000-8000-000000000012',
   '60000000-0000-4000-8000-000000000002',
   (select id from public.exercises where name = 'Lat Pulldown (Neutral Grip)'),
   'Lat Pulldown (Neutral Grip)', 'back', 0, 3);

select extensions.has_column('public', 'profiles', 'target_weight_kg', 'profiles schema supports optional target weight');
select extensions.has_column('public', 'profiles', 'has_onboarded', 'profiles distinguish incomplete onboarding from a saved baseline');
select extensions.has_column('public', 'meal_logs', 'logged_at', 'meal logs have a persisted timestamp');
select extensions.has_column('public', 'step_logs', 'log_date', 'step logs have a per-day key');
select extensions.has_column('public', 'weight_logs', 'logged_on', 'weight logs have a local calendar date');
select extensions.has_column('public', 'workout_set_logs', 'workout_day', 'workout sets retain their day');
select extensions.has_column('public', 'workout_set_logs', 'rir', 'workout sets support reps-in-reserve');

set local role authenticated;
select set_config('request.jwt.claim.sub', '60000000-0000-4000-8000-000000000001', true);

select extensions.is((select count(*)::integer from public.profiles), 1, 'profile reads are scoped to the signed-in user');
select extensions.is((select count(*)::integer from public.meal_logs), 1, 'meal history is scoped to the signed-in user');
select extensions.is((select count(*)::integer from public.step_logs), 1, 'step history is scoped to the signed-in user');
select extensions.is((select count(*)::integer from public.weight_logs), 1, 'weight history is scoped to the signed-in user');
select extensions.is((select count(*)::integer from public.workout_completions), 1, 'workout completions are scoped to the signed-in user');
select extensions.is((select count(*)::integer from public.workout_set_logs), 1, 'workout set history is scoped to the signed-in user');
select extensions.is((select count(*)::integer from public.ai_workout_plans), 1, 'cached workout plans are scoped to the signed-in user');
select extensions.is((select count(*)::integer from public.ai_meal_plans), 1, 'cached meal plans are scoped to the signed-in user');
select extensions.throws_ok(
  $$insert into public.meal_logs (user_id, title, calories)
    values ('60000000-0000-4000-8000-000000000002', 'Cross-account insert', 100)$$,
  '42501',
  null,
  'a signed-in user cannot insert a meal for another account'
);

-- Phase 1: foods catalogue, structured meal items, daily targets.
select extensions.cmp_ok(
  (select count(*)::integer from public.foods), '>=', 90,
  'seeded food catalogue is readable by signed-in users'
);
select extensions.is((select count(*)::integer from public.meal_log_items), 1, 'meal items are scoped to the signed-in user');
select extensions.is((select count(*)::integer from public.daily_targets), 1, 'daily targets are scoped to the signed-in user');
select extensions.throws_ok(
  $$insert into public.meal_log_items (user_id, log_date, meal_type, custom_name, quantity_g)
    values ('60000000-0000-4000-8000-000000000002', current_date, 'Lunch', 'Cross-account item', 100)$$,
  '42501',
  null,
  'a signed-in user cannot insert a meal item for another account'
);
select extensions.throws_ok(
  $$insert into public.daily_targets (user_id, effective_date, kcal, protein_g, carbs_g, fat_g, fibre_g)
    values ('60000000-0000-4000-8000-000000000002', current_date + 1, 2000, 140, 220, 65, 28)$$,
  '42501',
  null,
  'a signed-in user cannot insert daily targets for another account'
);
select extensions.throws_ok(
  $$insert into public.foods (name, kcal_per_100g) values ('Client-added food', 100)$$,
  '42501',
  null,
  'signed-in users cannot write to the shared food catalogue'
);
with deleted as (
  delete from public.meal_log_items
  where user_id = '60000000-0000-4000-8000-000000000002'
  returning id
)
select extensions.is(
  (select count(*)::integer from deleted), 0,
  'a signed-in user cannot delete another account''s meal items'
);

-- Phase 2b: catalogue read-only, sessions own-rows only.
select extensions.cmp_ok(
  (select count(*)::integer from public.exercises), '>=', 60,
  'seeded exercise catalogue is readable by signed-in users'
);
select extensions.is((select count(*)::integer from public.workout_sessions), 1, 'workout sessions are scoped to the signed-in user');
select extensions.is((select count(*)::integer from public.workout_session_exercises), 1, 'session exercises are scoped to the signed-in user');
select extensions.throws_ok(
  $$insert into public.workout_sessions (user_id, split_day)
    values ('60000000-0000-4000-8000-000000000002', 'legs')$$,
  '42501',
  null,
  'a signed-in user cannot insert a workout session for another account'
);
select extensions.throws_ok(
  $$insert into public.workout_session_exercises (session_id, user_id, exercise_name)
    values ('60000000-0000-4000-8000-000000000012', '60000000-0000-4000-8000-000000000002', 'Cross-account exercise')$$,
  '42501',
  null,
  'a signed-in user cannot insert a session exercise for another account'
);
select extensions.throws_ok(
  $$insert into public.workout_session_exercises (session_id, user_id, exercise_name)
    values ('60000000-0000-4000-8000-000000000012', '60000000-0000-4000-8000-000000000001', 'Into another account session')$$,
  '42501',
  null,
  'a signed-in user cannot add exercises to another account''s session'
);
select extensions.throws_ok(
  $$insert into public.exercises (name, primary_muscle, movement_pattern)
    values ('Client-added exercise', 'chest', 'horizontal_push')$$,
  '42501',
  null,
  'signed-in users cannot write to the shared exercise catalogue'
);
with deleted as (
  delete from public.workout_sessions
  where user_id = '60000000-0000-4000-8000-000000000002'
  returning id
)
select extensions.is(
  (select count(*)::integer from deleted), 0,
  'a signed-in user cannot delete another account''s workout sessions'
);

set local role anon;
select extensions.throws_ok(
  $$select count(*) from public.foods$$,
  '42501',
  null,
  'anonymous users cannot read the food catalogue'
);
select extensions.throws_ok(
  $$select count(*) from public.exercises$$,
  '42501',
  null,
  'anonymous users cannot read the exercise catalogue'
);
select extensions.throws_ok(
  $$select count(*) from public.workout_sessions$$,
  '42501',
  null,
  'anonymous users cannot read workout sessions'
);
set local role authenticated;

select * from extensions.finish();
rollback;
