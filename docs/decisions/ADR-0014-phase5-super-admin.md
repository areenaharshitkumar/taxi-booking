# ADR-0014: Phase 5 implementation choices (Super Admin)

- **Status:** Proposed (Phase 5 plan accepted by the owner, "OK, Phase 5 shuru karo", 2026-12-13). Becomes Accepted with "PHASE 5 APPROVED".
- **Date:** 2026-12-13
- **Builds on:** ADR-0002 (shared DB + RLS), ADR-0006 (auth), ADR-0010 (Lean MVP), ADR-0013 (tenant isolation)
- **Requirements:** SRS FR-SA-01 … FR-SA-11, `06` §11 (platform API), `07` §11 (support access)

## Context
Phase 5 builds the Super Admin area: companies (tenants), plans and modules, subscriptions with a 30-day trial,
manual subscription payments, expiry reminders with a grace period, platform settings, feature switches, an audit
log viewer, a small dashboard and the "support session". The owner also asked (2026-12-13) for:
- admin panel **screens** now (not only Swagger),
- a third seeded test plan **"Lite"** without some modules, to see `MODULE_NOT_IN_PLAN` himself,
- custom plans and per-company module/limit overrides from the panel,
- reminder time, reminder days and grace days editable in the platform settings.

## Decisions

### 1. Data model (migration `*_super_admin`)
| Table | Owner | Notes |
|---|---|---|
| `subscription_plans` | platform | Typed columns: `price_monthly`/`price_yearly numeric(12,2)`, `trial_days`, `max_vehicles`/`max_drivers`/`max_staff` (NULL = unlimited), `is_active`. Typed instead of the `limits jsonb` of `05`, so the database validates them. Plans are never deleted, only deactivated. |
| `plan_modules` | platform | `(plan_id, module_key)` |
| `tenant_subscriptions` | platform, tenant reads own | **One row per tenant** (`UNIQUE tenant_id`), updated in place; history is in the audit log and the payments. `status` TRIAL/ACTIVE/PAST_DUE/CANCELLED/EXPIRED, `billing_cycle`, `trial_ends_on`, `period_start`, `period_end`, `grace_ends_on`, `grace_days` (NULL = platform default). |
| `subscription_payments` | platform, tenant reads own | `amount numeric(12,2) > 0`, `method` (CASH/UPI/BANK_TRANSFER; ONLINE exists but is refused until Razorpay is enabled), `paid_on date`, `reference`, `note`, `recorded_by_admin_id`. |
| `tenant_module_overrides` | platform, tenant reads own | Add or remove one module for one company, with a reason. |
| `tenant_limit_overrides` | platform, tenant reads own | Different vehicle/driver/staff limit for one company (NULL = unlimited), with a reason. |
| `support_sessions` | platform, tenant reads own | `reason`, `started_at`, `expires_at` (60 min), `ended_at`, admin name snapshot (the tenant role cannot read `platform_admins`). |
| `subscription_notices` | platform | One row per reminder / "grace started" / "expired" email per subscription and end date, so an email is never sent twice. |
| `platform_settings` | platform | **One typed row** (`id = 1`): platform name, support email, legal footer, reminder time (HH:MM, India time), reminder days (default 7 and 1), default grace days (7). Typed instead of key/value `jsonb`, so the database validates every value. |
| `platform_job_runs` | platform | One row per daily job and date: the daily subscription check runs at most once per day. |
| `tenants.setup_completed_at` | platform | NULL while a new company is still being set up (see §3). |

All dates of the subscription life cycle are **calendar dates in India time** (`Asia/Kolkata`). "30-day trial" =
the day of creation plus 29 more days; `trial_ends_on` is the last day included. A monthly period ends the day before
the same date next month.

### 2. Database roles and RLS (ADR-0013 extended)
- `taxi_platform` may now **create and edit** tenants and their subdomain (never delete), and owns all the tables above.
  It still has **no access** to users, roles, sessions of tenants or any tenant business table.
- Every new table with `tenant_id` has FORCE RLS and a `taxi_app` policy (read-only, own rows): a company can see its
  own subscription, payments, overrides and support sessions, and never change them.
- `subscription_plans` and `plan_modules` have RLS too: a company sees **only the plan it is on** (custom plans for one
  company stay private). The policy reads the company's own subscription through `current_tenant_id()`.
- `tenant_feature_overrides`: written by the Super Admin through `taxi_platform` (ADR-0013 already said "set by the
  Super Admin"); tenants keep read-only access.

### 3. Creating a company (FR-SA-01)
The platform role cannot write tenant tables, and the tenant role cannot create tenants, so creation runs in three steps:
1. platform transaction: tenant (`setup_completed_at` NULL), its subdomain, its TRIAL subscription, platform audit entry;
2. **as that tenant** (`runAsTenant` + `TenantDb`, RLS on): settings row, the six system roles, the Owner invitation
   (existing invite flow, email with a link valid 72 hours);
3. platform transaction: `setup_completed_at = now()`.

Until step 3 the tenant resolver treats the company as unknown (404), so a half-created company is never reachable.
If step 2 fails, the panel shows "Setup incomplete" with a **Finish setup** button that repeats step 2 safely
(every part is idempotent).

### 4. Super Admin and tenant data (FR-SA-11, `07` §11, test T20)
- **Reading** one company's data (overview, users, settings, its audit log) needs no extra step. It runs as that
  company through `TenantDb` (RLS: one company at a time). There is no query that reads several companies' tenant data at once.
- **Changing** company data needs a **support session**: a written reason (10–500 characters), valid 60 minutes, one
  per admin and company, can be ended early. Without one: `403 SUPPORT_SESSION_REQUIRED`.
- In Phase 5 a support session allows: booking settings, branding, website contact details, and re-sending the Owner
  invitation. Later modules add their own support actions.
- Every support action is written to **the company's own audit log** with the support session id. Starting and
  ending a session is logged there too. Every company, on every plan, can see its support sessions
  (`GET /tenant/support-access`, Company module).
- Platform actions (suspend, plan change, payments, overrides) change platform data and need no support session.

### 5. Plan modules (`403 MODULE_NOT_IN_PLAN`)
- AccessGuard derives the module of each permission the route needs (`@taxi/shared` catalogue). If the company's plan
  does not include it, the answer is `403 MODULE_NOT_IN_PLAN`, before the role check.
- **Core modules are always on**, whatever the plan or override: `company`, `staff`, `dashboard` (so a company can never
  lock itself out). **Change from the plan shown in chat:** `audit` is **not** core. Reason: today only Company-module
  screens exist, so a module the "Lite" plan lacks is needed to show the check for real; transparency is kept by the
  support-access list above, which is in the Company module. Confirmed by the owner on 2026-12-14
  (BUSINESS_QUESTIONS Q-P5-6: "default theek hai").
- Effective modules = core + plan modules, then the company's overrides (add/remove; core cannot be removed).
  No subscription at all → core modules only (fail closed).
- An `EXPIRED` subscription does **not** switch modules off (FR-SA-06b: never act automatically). Only suspension stops a company.
- Limits (vehicles, drivers, staff) are stored and shown now; they are enforced when those screens exist (Phases 6–7).

### 6. Feature switches
Platform switches for paid services stay OFF. Turning one ON is refused (`409 NOT_ENABLED`) until the owner writes
"ENABLE <service>" and its provider is built (CLAUDE.md). Switching a service OFF for one company works now.

### 7. Subscription life cycle (FR-SA-05, 06, 06a, 06b)
A daily check (India time, at the reminder time from the platform settings, default 09:00) does, per company:
- **Reminders** before the trial or period ends, on the configured days (default 7 and 1): email to every active
  Super Admin and to the company's Owner(s). If the computer was off, the check catches up once and sends one reminder,
  never several.
- **After the end date:** status `PAST_DUE`, grace until end + grace days (company value or platform default 7). The
  company keeps working; the dashboard highlights it; email to Super Admins and Owner(s).
- **After the grace period:** status `EXPIRED`; email to the Super Admins.
- **Never suspends** a company. Cancelled subscriptions get no reminders.

**Recording a payment** (owner's answer Q-P5-3): the Super Admin enters amount, date, method and reference. The panel
suggests the next period (day after the current end + 1 month or 1 year; for an expired subscription, from the payment
date) and the Super Admin confirms or changes the end date. Nothing renews automatically.

### 8. Background jobs: BullMQ
- **New dependency `bullmq`** (already in the approved stack): reliable scheduled jobs on the existing Redis.
- A separate **worker process** (`apps/api/src/worker.ts`, started by `npm run dev`) runs a short "tick" every 5 minutes.
  The tick starts the daily check when it is due and records the run in `platform_job_runs`, so changing the reminder
  time takes effect at once and the check runs at most once per day, even with several workers.
- Email sending stays in-process for now (queue with retries and delivery log: Phase 11). A failed reminder email is
  logged and retried at the next tick. Each email is recorded in `subscription_notices` once all its recipients got it;
  recipients who already got it are remembered in Redis for a week, so a retry never sends anyone the same email twice.
- The day's run row is also the lock: a failed run is released for the next tick, and a run whose worker crashed is
  taken over after 10 minutes.

### 9. Admin panel (web)
- `admin.localhost:3000` (production: `admin.<domain>`). A Next.js `proxy.ts` sends every page on the admin host to the
  admin screens and hides them on all other hosts. This is **navigation only**: the API is what protects the data
  (Super Admin routes answer 404 on company hosts and 401 without a Super Admin session).
- **Same origin for the API:** in development a small Next.js route forwards `/api/v1/*` to the API **keeping the
  browser's Host header**, so the API sees `admin.localhost` exactly as it will behind Nginx in production. No CORS
  or proxy-trust change in the API. The route refuses to run in production (Nginx does this job there, Phase 14).
- Screens: login with 2-step setup/verification, dashboard, companies (list, create, detail with subscription, payments,
  modules/limits, feature overrides, support), plans, subscriptions due, feature switches, audit log, settings.
- A simple **accept-invite** page on company hosts, so a new Owner can set a password from the invitation email.
- Clean, plain styling with the existing tokens; the final visual direction is still chosen in Phase 10. All text in
  `messages/en.ts`.

## Alternatives considered
- **Let `taxi_platform` read every tenant table** (simpler Super Admin screens): rejected, it would make one role able to
  read all companies at once.
- **Several subscription rows per tenant (history)**: more complex for the MVP; the audit log and payments already keep the history.
- **Cron expression from the settings** instead of a 5-minute tick: a changed time would need re-registering the job, and
  a missed run (PC off) would be lost.
- **`node-cron` / `setInterval` in the API**: runs once per API process, no retries; BullMQ is already planned.
- **CORS between `admin.localhost:3000` and `:4000`**: works, but differs from production and needs cookie/CORS changes.

## Consequences
- `npm run dev` now starts three processes: API, worker, website.
- Owner runs `npm install` (BullMQ), `npm run db:migrate` and `npm run db:seed` once.
- Seeded placeholder plans: Basic, Pro, Lite (test plan). Demo company `bareilly` is on Pro, `demo2` on Lite.
- Every later tenant-facing module gets the plan check for free through its permissions.
