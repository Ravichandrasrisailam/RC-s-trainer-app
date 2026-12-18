# RC Trainer — Rebuild

Responsive fitness tracker with a React JavaScript client. Supabase is the source of truth for the
active web application's authentication and user data. The separate Java 21 / Spring Boot API is
an optional prototype and is not called by the frontend.

## Stack
- Frontend: React 19, JavaScript/JSX, Vite, Recharts, Lucide
- Authentication and app data: Supabase Auth and PostgreSQL with row-level security
- AI generation: authenticated Supabase Edge Function backed by Cloudflare Workers AI (server-side secrets only)
- Optional API: Java 21, Spring Boot 3.4, Spring Security, Spring Data JPA, Hibernate, Bean Validation
- Build/test: npm, Maven, JUnit 5, Mockito
- Browser UAT: Playwright against a dedicated Preview test account

## Run locally
1. Copy `.env.example` to `frontend/.env.local` and set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`. Vite only loads environment files from the frontend project directory.
2. Start the web app: `cd frontend && npm ci && npm run dev`.
3. Optional Java API: start local PostgreSQL with `docker compose up -d postgres`, configure `DATABASE_URL`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, and a strong `JWT_SECRET`, then run `cd backend && mvn spring-boot:run`.

Frontend defaults to `http://localhost:5173`; optional API defaults to `http://localhost:8080`.
The frontend uses only Supabase Auth/PostgreSQL for accounts and user data. Do not write active
frontend records to both Supabase and the optional Spring API.

## AI setup
Meal estimates and personalized meal/workout plans call the authenticated Supabase `generate-plan` Edge Function. Configure these as Supabase Edge Function secrets (never in Vite variables or Git):

- `CLOUDFLARE_ACCOUNT_ID`
- `CLOUDFLARE_API_TOKEN` (scope it to Workers AI only)
- Optional `CLOUDFLARE_AI_MODEL`; default is `@cf/meta/llama-3.1-8b-instruct`

Workers AI publishes a daily free allocation of 10,000 Neurons. Requests fail closed when the free allocation is exhausted; they do not automatically opt the account into a paid plan. Free allocation and supported models can change; verify current provider terms before launch. See [Cloudflare Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/) and [JSON mode documentation](https://developers.cloudflare.com/workers-ai/features/json-mode/).

Generated nutrition is approximate and not medical advice. The function derives personalization from the signed-in user's saved profile, validates the generated response, and keeps the provider token server-side.

New users must enter their own profile and nutrition targets before plans are generated. Meal and workout screens remain empty until the personalized AI plan is successfully generated; no sample meals or workouts are used as fallback content.

## Data and deployment
- User-specific meal plans, workout plans, logged meal/step/weight activity, and individual workout sets are persisted in Supabase and protected by row-level security.
- The app displays only fetched user records; an empty or failed history load is not presented as confirmed zero activity. Progress includes recent meal/step history and saved workout sets.
- The Profile screen exports the user's available Supabase data as JSON and can permanently delete the Supabase Auth account and its cascading rows. This does not affect the separate, unlinked Spring prototype.
- Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in both the intended Vercel Preview and Production environments. These values are embedded at build time, so redeploy after changing them; keep Cloudflare credentials exclusively in Supabase Edge Function secrets.
- Authentication restores from the Supabase session and listens for auth-state changes. Password recovery redirects to the current app origin and handles Supabase’s `PASSWORD_RECOVERY` event; add localhost and the intended Vercel Preview/Production origins to Supabase Auth’s allowed redirect URLs.
- The Vercel build deploys only the static frontend. Apply all tracked Supabase migrations to the intended project and deploy `generate-plan` to that same project. Migration `202611050003_app_data_and_ai_limits.sql` creates the core app tables if missing, installs user-scoped policies using app-owned policy names, and adds a per-user AI request limit. Migration `202611050004_weight_daily.sql` backfills legacy dates in Asia/Kolkata; new weight entries use the client’s local day, with one log per user/day, and target weight is optional. Review existing table schemas and policies and confirm the linked project before applying migrations.
- For a new or Preview Supabase project, install and authenticate the Supabase CLI, run `supabase link --project-ref <PREVIEW_PROJECT_REF>`, then `supabase db push` and `supabase functions deploy generate-plan`. Apply migrations and verify sign-in, reads, and writes on Preview before applying the same release to Production. AI generation is limited to five requests per signed-in user per minute.
- Before Production, rotate any Cloudflare Workers AI token that may have been exposed, update the Supabase Edge Function secret, and confirm the token is scoped to Workers AI. Never place it in Vercel or a `VITE_` variable.
- Verify the signed-in flows in a Preview deployment before promoting or merging to Production.
- See [docs/release-process.md](docs/release-process.md) for the exact-commit Preview-to-Production workflow. Promote the tested Vercel Preview deployment rather than rebuilding a different commit for Production.
- Run `supabase start` and `supabase test db` for local schema/RLS coverage. The authenticated Playwright UAT is `npm --prefix frontend run test:e2e`; it requires a dedicated, onboarded test account and a Preview URL via `E2E_BASE_URL`, `E2E_USER_EMAIL`, and `E2E_USER_PASSWORD`.
- OAuth provider setup is managed in Supabase Authentication. Configure the provider's client credentials and allowed redirect URLs in Supabase; do not commit credentials. The Google sign-in button is hidden unless `VITE_ENABLE_GOOGLE_AUTH=true` is set at build time — only enable it after the Google provider is configured in Supabase, otherwise users land on a raw Supabase error page.
- The separate Spring API still uses its local PostgreSQL/Flyway schema and is not the current frontend data path.

## Current application structure
- `frontend/src/pages`: dashboard, meals, workouts, progress, and profile screens.
- `frontend/src/components`: shared UI primitives used by all screens.
- `backend/src/main/resources/db/migration`: versioned PostgreSQL/Flyway schema changes.
