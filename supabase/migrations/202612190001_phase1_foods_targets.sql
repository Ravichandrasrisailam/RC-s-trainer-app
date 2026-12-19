-- Phase 1: food database, structured meal items, and daily targets.
-- Additive only: no existing table, row, or policy is changed or removed.
--
-- Seed honesty note: the foods below are curated estimates compiled from
-- common nutrition references (typical published per-100 g values for these
-- dishes/ingredients). They are NOT verified IFCT/USDA exact values, which
-- is why every seeded row has source = 'curated_estimate' and
-- is_verified = false. Verify against IFCT/USDA before presenting any value
-- as authoritative (blueprint section 5).

create table if not exists public.foods (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  aliases text[] not null default '{}',
  category text,
  diet_flags text[] not null default '{}',
  allergen_tags text[] not null default '{}',
  kcal_per_100g numeric(8, 2) not null check (kcal_per_100g >= 0),
  protein_g_per_100g numeric(8, 2) not null default 0 check (protein_g_per_100g >= 0),
  carbs_g_per_100g numeric(8, 2) not null default 0 check (carbs_g_per_100g >= 0),
  fat_g_per_100g numeric(8, 2) not null default 0 check (fat_g_per_100g >= 0),
  fibre_g_per_100g numeric(8, 2) not null default 0 check (fibre_g_per_100g >= 0),
  portion_label text,
  portion_grams numeric(8, 2) check (portion_grams is null or portion_grams > 0),
  source text not null default 'curated_estimate',
  is_verified boolean not null default false,
  created_at timestamptz not null default now()
);

-- Unique name so the seed insert below is safely re-runnable.
create unique index if not exists foods_name_uidx on public.foods (lower(name));

alter table public.foods enable row level security;

-- Foods are a shared catalogue: signed-in users may read them; clients get
-- no insert/update/delete policy, so only migrations/service role can write.
drop policy if exists foods_select_authenticated on public.foods;
create policy foods_select_authenticated on public.foods
  for select to authenticated using (true);

revoke all on public.foods from anon, public;
grant select on public.foods to authenticated;

create table if not exists public.meal_log_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  log_date date not null default current_date,
  meal_type text not null default 'Meal'
    check (meal_type in ('Breakfast', 'Lunch', 'Dinner', 'Snack', 'Pre-workout', 'Post-workout', 'Meal')),
  food_id uuid references public.foods(id) on delete set null,
  custom_name text,
  quantity_g numeric(8, 2) not null check (quantity_g > 0 and quantity_g <= 5000),
  -- Macro snapshot at log time: later food-database corrections must not
  -- rewrite history (blueprint section 3).
  kcal numeric(8, 2) not null default 0 check (kcal >= 0),
  protein_g numeric(8, 2) not null default 0 check (protein_g >= 0),
  carbs_g numeric(8, 2) not null default 0 check (carbs_g >= 0),
  fat_g numeric(8, 2) not null default 0 check (fat_g >= 0),
  fibre_g numeric(8, 2) not null default 0 check (fibre_g >= 0),
  source text not null default 'manual',
  created_at timestamptz not null default now(),
  check (food_id is not null or (custom_name is not null and btrim(custom_name) <> ''))
);

create index if not exists meal_log_items_user_log_date_idx
  on public.meal_log_items (user_id, log_date desc, created_at desc);

alter table public.meal_log_items enable row level security;

drop policy if exists meal_log_items_select_own on public.meal_log_items;
drop policy if exists meal_log_items_insert_own on public.meal_log_items;
drop policy if exists meal_log_items_delete_own on public.meal_log_items;
create policy meal_log_items_select_own on public.meal_log_items
  for select to authenticated using ((select auth.uid()) = user_id);
create policy meal_log_items_insert_own on public.meal_log_items
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy meal_log_items_delete_own on public.meal_log_items
  for delete to authenticated using ((select auth.uid()) = user_id);

revoke all on public.meal_log_items from anon, public;
grant select, insert, delete on public.meal_log_items to authenticated;

create table if not exists public.daily_targets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  effective_date date not null default current_date,
  kcal integer not null check (kcal > 0),
  protein_g numeric(8, 2) not null check (protein_g >= 0),
  carbs_g numeric(8, 2) not null check (carbs_g >= 0),
  fat_g numeric(8, 2) not null check (fat_g >= 0),
  fibre_g numeric(8, 2) not null check (fibre_g >= 0),
  basis jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (user_id, effective_date)
);

alter table public.daily_targets enable row level security;

drop policy if exists daily_targets_select_own on public.daily_targets;
drop policy if exists daily_targets_insert_own on public.daily_targets;
create policy daily_targets_select_own on public.daily_targets
  for select to authenticated using ((select auth.uid()) = user_id);
create policy daily_targets_insert_own on public.daily_targets
  for insert to authenticated with check ((select auth.uid()) = user_id);

revoke all on public.daily_targets from anon, public;
grant select, insert on public.daily_targets to authenticated;

-- Curated seed (105 foods). Re-running is safe: name conflicts are skipped.
insert into public.foods (
  name, aliases, category, diet_flags, allergen_tags,
  kcal_per_100g, protein_g_per_100g, carbs_g_per_100g, fat_g_per_100g, fibre_g_per_100g,
  portion_label, portion_grams, source, is_verified
) values
  ('Idli', array['idly']::text[], 'breakfast', array['veg','vegan']::text[], '{}'::text[], 155, 4.0, 32.0, 0.5, 1.5, '1 idli', 40, 'curated_estimate', false),
  ('Dosa', array['plain dosa','dose']::text[], 'breakfast', array['veg','vegan']::text[], '{}'::text[], 168, 3.8, 29.0, 3.7, 1.2, '1 dosa', 90, 'curated_estimate', false),
  ('Masala dosa', array['masala dose']::text[], 'breakfast', array['veg']::text[], '{}'::text[], 190, 4.2, 30.0, 5.8, 2.0, '1 masala dosa', 180, 'curated_estimate', false),
  ('Rava dosa', '{}'::text[], 'breakfast', array['veg']::text[], array['gluten']::text[], 200, 4.0, 32.0, 6.0, 1.5, '1 rava dosa', 120, 'curated_estimate', false),
  ('Uttapam', array['uthappam']::text[], 'breakfast', array['veg','vegan']::text[], '{}'::text[], 170, 4.0, 28.0, 4.5, 2.0, '1 uttapam', 120, 'curated_estimate', false),
  ('Pongal', array['ven pongal','khara pongal']::text[], 'breakfast', array['veg']::text[], array['milk']::text[], 165, 4.5, 24.0, 5.5, 2.0, '1 cup', 180, 'curated_estimate', false),
  ('Poha', array['aval','flattened rice']::text[], 'breakfast', array['veg','vegan']::text[], array['peanut']::text[], 160, 3.0, 28.0, 4.0, 1.8, '1 cup', 150, 'curated_estimate', false),
  ('Upma', array['rava upma','sooji upma']::text[], 'breakfast', array['veg']::text[], array['gluten']::text[], 150, 3.5, 24.0, 4.2, 2.2, '1 cup', 160, 'curated_estimate', false),
  ('Puri', array['poori']::text[], 'bread', array['veg','vegan']::text[], array['gluten']::text[], 320, 6.0, 45.0, 12.0, 3.0, '1 puri', 35, 'curated_estimate', false),
  ('Aloo paratha', '{}'::text[], 'bread', array['veg']::text[], array['gluten','milk']::text[], 230, 5.0, 34.0, 8.0, 3.0, '1 paratha', 110, 'curated_estimate', false),
  ('Paratha', array['plain paratha','lachha paratha']::text[], 'bread', array['veg']::text[], array['gluten','milk']::text[], 300, 6.5, 42.0, 11.0, 4.0, '1 paratha', 70, 'curated_estimate', false),
  ('Roti', array['chapati','phulka','whole wheat roti']::text[], 'bread', array['veg','vegan']::text[], array['gluten']::text[], 297, 9.0, 55.0, 3.5, 8.0, '1 roti', 40, 'curated_estimate', false),
  ('Naan', array['butter naan']::text[], 'bread', array['veg']::text[], array['gluten','milk']::text[], 310, 8.0, 50.0, 8.0, 3.0, '1 naan', 90, 'curated_estimate', false),
  ('Whole wheat bread', array['brown bread','bread slice']::text[], 'bread', array['veg']::text[], array['gluten']::text[], 247, 10.0, 41.0, 3.5, 6.0, '1 slice', 30, 'curated_estimate', false),
  ('White bread', array['bread']::text[], 'bread', array['veg']::text[], array['gluten']::text[], 265, 8.0, 49.0, 3.2, 2.7, '1 slice', 30, 'curated_estimate', false),
  ('Rice cooked', array['white rice','steamed rice']::text[], 'grains', array['veg','vegan']::text[], '{}'::text[], 130, 2.7, 28.0, 0.3, 0.4, '1 cup cooked', 180, 'curated_estimate', false),
  ('Brown rice cooked', array['brown rice']::text[], 'grains', array['veg','vegan']::text[], '{}'::text[], 112, 2.6, 23.0, 0.9, 1.8, '1 cup cooked', 180, 'curated_estimate', false),
  ('Jeera rice', array['cumin rice']::text[], 'grains', array['veg']::text[], array['milk']::text[], 155, 3.0, 26.0, 4.0, 1.0, '1 cup', 180, 'curated_estimate', false),
  ('Lemon rice', array['chitrana']::text[], 'grains', array['veg','vegan']::text[], array['peanut']::text[], 170, 3.2, 28.0, 4.8, 1.5, '1 cup', 180, 'curated_estimate', false),
  ('Curd rice', array['thayir sadam','yogurt rice']::text[], 'grains', array['veg']::text[], array['milk']::text[], 120, 3.5, 18.0, 3.5, 0.8, '1 cup', 200, 'curated_estimate', false),
  ('Chicken biryani', array['biryani chicken']::text[], 'rice dish', array['non_veg']::text[], array['milk','egg']::text[], 175, 9.0, 22.0, 5.5, 1.5, '1 plate', 350, 'curated_estimate', false),
  ('Veg biryani', array['vegetable biryani']::text[], 'rice dish', array['veg']::text[], array['milk']::text[], 155, 3.5, 25.0, 4.2, 2.2, '1 plate', 350, 'curated_estimate', false),
  ('Egg biryani', '{}'::text[], 'rice dish', array['egg']::text[], array['egg','milk']::text[], 165, 6.5, 23.0, 4.8, 1.5, '1 plate', 350, 'curated_estimate', false),
  ('Sambar', array['sambhar']::text[], 'dal & curry', array['veg','vegan']::text[], '{}'::text[], 65, 3.0, 9.0, 1.8, 2.5, '1 cup', 200, 'curated_estimate', false),
  ('Rasam', '{}'::text[], 'dal & curry', array['veg','vegan']::text[], '{}'::text[], 35, 1.2, 5.0, 1.0, 1.0, '1 cup', 200, 'curated_estimate', false),
  ('Dal tadka', array['dal fry','toor dal']::text[], 'dal & curry', array['veg']::text[], array['milk']::text[], 115, 6.0, 14.0, 4.0, 4.0, '1 cup', 180, 'curated_estimate', false),
  ('Dal makhani', '{}'::text[], 'dal & curry', array['veg']::text[], array['milk']::text[], 145, 6.5, 14.0, 7.0, 4.5, '1 cup', 180, 'curated_estimate', false),
  ('Rajma curry', array['rajma']::text[], 'dal & curry', array['veg','vegan']::text[], '{}'::text[], 125, 6.5, 17.0, 3.5, 5.5, '1 cup', 180, 'curated_estimate', false),
  ('Chole', array['chana masala','chickpea curry']::text[], 'dal & curry', array['veg','vegan']::text[], '{}'::text[], 150, 7.0, 20.0, 4.8, 6.0, '1 cup', 180, 'curated_estimate', false),
  ('Palak paneer', '{}'::text[], 'dal & curry', array['veg']::text[], array['milk']::text[], 140, 8.0, 6.0, 9.5, 2.5, '1 cup', 180, 'curated_estimate', false),
  ('Paneer butter masala', array['paneer makhani']::text[], 'dal & curry', array['veg']::text[], array['milk']::text[], 190, 9.0, 8.0, 13.5, 1.8, '1 cup', 180, 'curated_estimate', false),
  ('Mixed veg sabzi', array['vegetable curry','sabzi']::text[], 'dal & curry', array['veg','vegan']::text[], '{}'::text[], 85, 2.2, 10.0, 4.0, 3.0, '1 cup', 150, 'curated_estimate', false),
  ('Aloo gobi', '{}'::text[], 'dal & curry', array['veg','vegan']::text[], '{}'::text[], 90, 2.0, 13.0, 3.5, 2.8, '1 cup', 150, 'curated_estimate', false),
  ('Bhindi masala', array['okra curry','lady finger']::text[], 'dal & curry', array['veg','vegan']::text[], '{}'::text[], 85, 2.0, 8.0, 5.0, 3.2, '1 cup', 150, 'curated_estimate', false),
  ('Butter chicken', array['murgh makhani']::text[], 'dal & curry', array['non_veg']::text[], array['milk']::text[], 195, 13.0, 7.0, 12.5, 1.5, '1 cup', 200, 'curated_estimate', false),
  ('Chicken curry', '{}'::text[], 'dal & curry', array['non_veg']::text[], '{}'::text[], 145, 14.0, 5.0, 7.5, 1.5, '1 cup', 200, 'curated_estimate', false),
  ('Egg curry', '{}'::text[], 'dal & curry', array['egg']::text[], array['egg']::text[], 140, 8.0, 5.0, 9.5, 1.2, '1 cup (2 eggs)', 180, 'curated_estimate', false),
  ('Fish curry', '{}'::text[], 'dal & curry', array['non_veg']::text[], array['fish']::text[], 120, 13.0, 4.0, 5.5, 1.0, '1 cup', 200, 'curated_estimate', false),
  ('Mutton curry', array['goat curry']::text[], 'dal & curry', array['non_veg']::text[], '{}'::text[], 185, 14.0, 4.0, 12.5, 1.0, '1 cup', 200, 'curated_estimate', false),
  ('Paneer', array['cottage cheese']::text[], 'dairy & protein', array['veg']::text[], array['milk']::text[], 265, 18.0, 3.6, 20.0, 0.0, '1 serving', 100, 'curated_estimate', false),
  ('Tofu', array['soya paneer']::text[], 'dairy & protein', array['veg','vegan']::text[], array['soy']::text[], 76, 8.0, 1.9, 4.8, 0.3, '1 serving', 100, 'curated_estimate', false),
  ('Soya chunks dry', array['soya chunks','meal maker','nutrela']::text[], 'dairy & protein', array['veg','vegan']::text[], array['soy']::text[], 345, 52.0, 33.0, 0.5, 13.0, '1 serving dry', 50, 'curated_estimate', false),
  ('Curd', array['yogurt','dahi','plain curd']::text[], 'dairy & protein', array['veg']::text[], array['milk']::text[], 62, 3.5, 4.7, 3.3, 0.0, '1 cup', 200, 'curated_estimate', false),
  ('Greek yogurt', array['hung curd']::text[], 'dairy & protein', array['veg']::text[], array['milk']::text[], 97, 9.0, 3.6, 5.0, 0.0, '1 cup', 170, 'curated_estimate', false),
  ('Milk whole', array['milk']::text[], 'dairy & protein', array['veg']::text[], array['milk']::text[], 61, 3.2, 4.8, 3.3, 0.0, '1 glass', 250, 'curated_estimate', false),
  ('Milk toned', array['toned milk','low fat milk']::text[], 'dairy & protein', array['veg']::text[], array['milk']::text[], 46, 3.3, 4.8, 1.5, 0.0, '1 glass', 250, 'curated_estimate', false),
  ('Cheese slice', array['cheese']::text[], 'dairy & protein', array['veg']::text[], array['milk']::text[], 320, 18.0, 3.0, 26.0, 0.0, '1 slice', 20, 'curated_estimate', false),
  ('Whey protein', array['whey','protein powder','whey isolate']::text[], 'supplement', array['veg']::text[], array['milk']::text[], 380, 76.0, 8.0, 5.0, 1.0, '1 scoop', 33, 'curated_estimate', false),
  ('Protein bar', array['protein bar generic']::text[], 'supplement', array['veg']::text[], array['milk','soy']::text[], 360, 30.0, 38.0, 10.0, 6.0, '1 bar', 60, 'curated_estimate', false),
  ('Egg whole', array['egg','boiled egg']::text[], 'egg & meat', array['egg']::text[], array['egg']::text[], 155, 13.0, 1.1, 11.0, 0.0, '1 egg', 50, 'curated_estimate', false),
  ('Egg white', '{}'::text[], 'egg & meat', array['egg']::text[], array['egg']::text[], 52, 11.0, 0.7, 0.2, 0.0, '1 egg white', 33, 'curated_estimate', false),
  ('Chicken breast cooked', array['chicken breast','grilled chicken']::text[], 'egg & meat', array['non_veg']::text[], '{}'::text[], 165, 31.0, 0.0, 3.6, 0.0, '1 serving', 150, 'curated_estimate', false),
  ('Chicken thigh cooked', array['chicken thigh']::text[], 'egg & meat', array['non_veg']::text[], '{}'::text[], 209, 26.0, 0.0, 10.9, 0.0, '1 serving', 150, 'curated_estimate', false),
  ('Fish cooked', array['grilled fish','rohu','pomfret']::text[], 'egg & meat', array['non_veg']::text[], array['fish']::text[], 150, 24.0, 0.0, 5.5, 0.0, '1 serving', 150, 'curated_estimate', false),
  ('Prawns cooked', array['prawns','shrimp']::text[], 'egg & meat', array['non_veg']::text[], array['shellfish']::text[], 99, 24.0, 0.2, 0.3, 0.0, '1 serving', 120, 'curated_estimate', false),
  ('Mutton cooked', array['goat meat']::text[], 'egg & meat', array['non_veg']::text[], '{}'::text[], 250, 26.0, 0.0, 16.0, 0.0, '1 serving', 150, 'curated_estimate', false),
  ('Oats dry', array['oats','oatmeal dry']::text[], 'grains', array['veg','vegan']::text[], '{}'::text[], 389, 16.9, 66.0, 6.9, 10.6, '1 serving dry', 40, 'curated_estimate', false),
  ('Banana', array['kela']::text[], 'fruit', array['veg','vegan']::text[], '{}'::text[], 89, 1.1, 23.0, 0.3, 2.6, '1 banana', 118, 'curated_estimate', false),
  ('Apple', '{}'::text[], 'fruit', array['veg','vegan']::text[], '{}'::text[], 52, 0.3, 14.0, 0.2, 2.4, '1 apple', 182, 'curated_estimate', false),
  ('Mango', '{}'::text[], 'fruit', array['veg','vegan']::text[], '{}'::text[], 60, 0.8, 15.0, 0.4, 1.6, '1 mango', 200, 'curated_estimate', false),
  ('Papaya', '{}'::text[], 'fruit', array['veg','vegan']::text[], '{}'::text[], 43, 0.5, 11.0, 0.3, 1.7, '1 cup', 145, 'curated_estimate', false),
  ('Orange', '{}'::text[], 'fruit', array['veg','vegan']::text[], '{}'::text[], 47, 0.9, 12.0, 0.1, 2.4, '1 orange', 131, 'curated_estimate', false),
  ('Guava', '{}'::text[], 'fruit', array['veg','vegan']::text[], '{}'::text[], 68, 2.6, 14.0, 1.0, 5.4, '1 guava', 100, 'curated_estimate', false),
  ('Dates', array['khajoor']::text[], 'fruit', array['veg','vegan']::text[], '{}'::text[], 282, 2.5, 75.0, 0.4, 8.0, '3 dates', 24, 'curated_estimate', false),
  ('Raisins', array['kishmish']::text[], 'fruit', array['veg','vegan']::text[], '{}'::text[], 299, 3.1, 79.0, 0.5, 3.7, '1 small handful', 30, 'curated_estimate', false),
  ('Peanut butter', '{}'::text[], 'nuts & fats', array['veg','vegan']::text[], array['peanut']::text[], 588, 25.0, 20.0, 50.0, 6.0, '2 tbsp', 32, 'curated_estimate', false),
  ('Peanuts roasted', array['peanuts','groundnuts']::text[], 'nuts & fats', array['veg','vegan']::text[], array['peanut']::text[], 567, 26.0, 16.0, 49.0, 8.5, '1 handful', 30, 'curated_estimate', false),
  ('Almonds', array['badam']::text[], 'nuts & fats', array['veg','vegan']::text[], array['tree_nut']::text[], 579, 21.0, 22.0, 50.0, 12.5, '10 almonds', 14, 'curated_estimate', false),
  ('Cashews', array['kaju']::text[], 'nuts & fats', array['veg','vegan']::text[], array['tree_nut']::text[], 553, 18.0, 30.0, 44.0, 3.3, '10 cashews', 16, 'curated_estimate', false),
  ('Walnuts', array['akhrot']::text[], 'nuts & fats', array['veg','vegan']::text[], array['tree_nut']::text[], 654, 15.0, 14.0, 65.0, 6.7, '1 handful', 28, 'curated_estimate', false),
  ('Ghee', array['clarified butter']::text[], 'nuts & fats', array['veg']::text[], array['milk']::text[], 900, 0.0, 0.0, 99.5, 0.0, '1 tsp', 5, 'curated_estimate', false),
  ('Butter', '{}'::text[], 'nuts & fats', array['veg']::text[], array['milk']::text[], 717, 0.9, 0.1, 81.0, 0.0, '1 tsp', 5, 'curated_estimate', false),
  ('Olive oil', array['oil']::text[], 'nuts & fats', array['veg','vegan']::text[], '{}'::text[], 884, 0.0, 0.0, 100.0, 0.0, '1 tbsp', 14, 'curated_estimate', false),
  ('Coconut grated', array['coconut']::text[], 'nuts & fats', array['veg','vegan']::text[], '{}'::text[], 354, 3.3, 15.0, 33.0, 9.0, '1 serving', 30, 'curated_estimate', false),
  ('Sugar', '{}'::text[], 'sweetener', array['veg','vegan']::text[], '{}'::text[], 387, 0.0, 100.0, 0.0, 0.0, '1 tsp', 4, 'curated_estimate', false),
  ('Honey', '{}'::text[], 'sweetener', array['veg']::text[], '{}'::text[], 304, 0.3, 82.0, 0.0, 0.2, '1 tbsp', 21, 'curated_estimate', false),
  ('Jaggery', array['gur']::text[], 'sweetener', array['veg','vegan']::text[], '{}'::text[], 383, 0.4, 98.0, 0.1, 0.0, '1 piece', 10, 'curated_estimate', false),
  ('Sprouts', array['sprouted moong','moong sprouts']::text[], 'legumes', array['veg','vegan']::text[], '{}'::text[], 105, 7.0, 17.0, 0.8, 5.0, '1 cup', 100, 'curated_estimate', false),
  ('Chickpeas cooked', array['chana','kabuli chana']::text[], 'legumes', array['veg','vegan']::text[], '{}'::text[], 164, 9.0, 27.0, 2.6, 7.6, '1 cup', 164, 'curated_estimate', false),
  ('Rajma cooked', array['kidney beans']::text[], 'legumes', array['veg','vegan']::text[], '{}'::text[], 127, 8.7, 23.0, 0.5, 6.4, '1 cup', 177, 'curated_estimate', false),
  ('Black chana cooked', array['kala chana']::text[], 'legumes', array['veg','vegan']::text[], '{}'::text[], 164, 8.9, 27.0, 2.6, 7.6, '1 cup', 164, 'curated_estimate', false),
  ('Moong dal cooked', array['moong dal','green gram dal']::text[], 'legumes', array['veg','vegan']::text[], '{}'::text[], 105, 7.0, 17.0, 0.8, 5.0, '1 cup', 180, 'curated_estimate', false),
  ('Sweet potato', array['shakarkandi']::text[], 'vegetable', array['veg','vegan']::text[], '{}'::text[], 86, 1.6, 20.0, 0.1, 3.0, '1 medium', 130, 'curated_estimate', false),
  ('Potato boiled', array['potato','aloo']::text[], 'vegetable', array['veg','vegan']::text[], '{}'::text[], 87, 1.9, 20.0, 0.1, 1.8, '1 medium', 150, 'curated_estimate', false),
  ('Corn boiled', array['sweet corn','corn']::text[], 'vegetable', array['veg','vegan']::text[], '{}'::text[], 96, 3.4, 21.0, 1.5, 2.4, '1 cob', 120, 'curated_estimate', false),
  ('Green peas', array['peas','matar']::text[], 'vegetable', array['veg','vegan']::text[], '{}'::text[], 81, 5.4, 14.0, 0.4, 5.7, '1 cup', 145, 'curated_estimate', false),
  ('Salad mixed', array['salad','cucumber tomato salad']::text[], 'vegetable', array['veg','vegan']::text[], '{}'::text[], 20, 1.0, 3.5, 0.2, 1.5, '1 bowl', 150, 'curated_estimate', false),
  ('Samosa', '{}'::text[], 'snack', array['veg','vegan']::text[], array['gluten']::text[], 310, 5.0, 38.0, 15.0, 3.5, '1 samosa', 60, 'curated_estimate', false),
  ('Vada', array['medu vada']::text[], 'snack', array['veg','vegan']::text[], '{}'::text[], 290, 7.0, 32.0, 14.0, 4.0, '1 vada', 60, 'curated_estimate', false),
  ('Pakora', array['bhajji','pakoda']::text[], 'snack', array['veg','vegan']::text[], '{}'::text[], 280, 6.0, 28.0, 16.0, 4.5, '1 serving', 80, 'curated_estimate', false),
  ('Dhokla', '{}'::text[], 'snack', array['veg']::text[], '{}'::text[], 160, 6.0, 26.0, 3.5, 2.5, '2 pieces', 80, 'curated_estimate', false),
  ('Bhel puri', '{}'::text[], 'snack', array['veg','vegan']::text[], array['peanut']::text[], 180, 4.5, 30.0, 5.0, 3.0, '1 plate', 150, 'curated_estimate', false),
  ('Makhana roasted', array['fox nuts','lotus seeds']::text[], 'snack', array['veg','vegan']::text[], '{}'::text[], 347, 9.7, 77.0, 0.1, 7.6, '1 cup', 30, 'curated_estimate', false),
  ('Chai with milk and sugar', array['chai','tea']::text[], 'drink', array['veg']::text[], array['milk']::text[], 55, 1.8, 8.5, 1.6, 0.0, '1 cup', 150, 'curated_estimate', false),
  ('Filter coffee with milk and sugar', array['filter coffee','coffee']::text[], 'drink', array['veg']::text[], array['milk']::text[], 50, 1.7, 7.5, 1.5, 0.0, '1 cup', 120, 'curated_estimate', false),
  ('Buttermilk', array['chaas']::text[], 'drink', array['veg']::text[], array['milk']::text[], 30, 1.6, 3.5, 1.0, 0.0, '1 glass', 250, 'curated_estimate', false),
  ('Coconut water', '{}'::text[], 'drink', array['veg','vegan']::text[], '{}'::text[], 19, 0.7, 3.7, 0.2, 1.1, '1 glass', 250, 'curated_estimate', false),
  ('Lassi sweet', array['sweet lassi']::text[], 'drink', array['veg']::text[], array['milk']::text[], 85, 3.0, 13.0, 2.5, 0.0, '1 glass', 250, 'curated_estimate', false),
  ('Orange juice', '{}'::text[], 'drink', array['veg','vegan']::text[], '{}'::text[], 45, 0.7, 10.4, 0.2, 0.2, '1 glass', 250, 'curated_estimate', false),
  ('Idli batter', array['dosa batter']::text[], 'ingredient', array['veg','vegan']::text[], '{}'::text[], 130, 3.5, 26.0, 1.0, 1.5, '1 ladle', 60, 'curated_estimate', false),
  ('Quinoa cooked', array['quinoa']::text[], 'grains', array['veg','vegan']::text[], '{}'::text[], 120, 4.4, 21.0, 1.9, 2.8, '1 cup cooked', 185, 'curated_estimate', false),
  ('Millet cooked', array['foxtail millet','millet']::text[], 'grains', array['veg','vegan']::text[], '{}'::text[], 119, 3.5, 23.0, 1.0, 2.0, '1 cup cooked', 180, 'curated_estimate', false),
  ('Ragi porridge', array['ragi malt','finger millet porridge']::text[], 'breakfast', array['veg']::text[], array['milk']::text[], 110, 3.0, 20.0, 2.0, 2.5, '1 cup', 200, 'curated_estimate', false),
  ('Wheat flour', array['atta']::text[], 'ingredient', array['veg','vegan']::text[], array['gluten']::text[], 340, 12.0, 72.0, 1.7, 11.0, '1 serving', 40, 'curated_estimate', false),
  ('Besan', array['chickpea flour','gram flour']::text[], 'ingredient', array['veg','vegan']::text[], '{}'::text[], 387, 22.0, 58.0, 6.7, 10.8, '1 serving', 40, 'curated_estimate', false)
on conflict (lower(name)) do nothing;
