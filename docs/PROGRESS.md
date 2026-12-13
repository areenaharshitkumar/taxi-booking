# PROGRESS TRACKER
(Claude: update this at the end of every session.)

| Phase | Name | Status | Approved by owner |
|---|---|---|---|
| 1 | Requirements & Architecture (docs only) | ✅ DONE (9 documents + 10 ADRs) | ✅ "PHASE 1 APPROVED" — 2026-12-12 |
| 2 | Repository & Dev Setup | ✅ DONE | ✅ "PHASE 2 APPROVED" — 2026-12-12 |
| 3 | Database & Authentication | ✅ DONE (428 tests) | ✅ "PHASE 3 APPROVED" — 2026-12-12 |
| 4 | Multi-Tenant Foundation | ✅ DONE (509 tests, isolation proof) | ✅ "PHASE 4 APPROVED" — 2026-12-13 |
| 5 | Super Admin | ✅ DONE (578 tests, admin panel) | ⏳ waiting for "PHASE 5 APPROVED" |
| 6 | Taxi Owner Dashboard | NOT STARTED | — |
| 7 | Fleet & Driver Management | NOT STARTED | — |
| 8 | Pricing Engine | NOT STARTED | — |
| 9 | Booking System | NOT STARTED | — |
| 10 | Customer Website | NOT STARTED | — |
| 11 | Payments & Notifications | NOT STARTED | — |
| 12 | Reports & Analytics | NOT STARTED | — |
| 13 | Testing & Security Audit | NOT STARTED | — |
| 14 | Production Deployment | NOT STARTED | — |
| 15 | Flutter Mobile Apps | NOT STARTED | — |

## Last session summary (2026-12-13, Phase 5: Super Admin) — ⏳ waiting for approval
Plan accepted by the owner ("OK, Phase 5 shuru karo"), answers Q-P5-1..5: screens now; placeholder plans + a test
plan "Lite" without some modules; custom plans and per-company overrides in the panel; payment → suggested next period
(confirmed by the Super Admin); support session 60 min; reminder time, reminder days and grace days editable.
Commits: `82108e1` (ADR-0014), `ddfbc0b` (database), `4917870` (plan check), `e534908` (Super Admin API),
`b1e4efa` (worker), `55481f7` (admin panel), plus the docs commit.

**What we built** (ADR-0014)
1. **Database:** plans (typed limits) + plan modules, one subscription per company, append-only payments,
   per-company module/limit overrides (core modules can never be removed), support sessions, subscription notices,
   one typed platform-settings row, job runs, `tenants.setup_completed_at`. RLS on every new tenant table; a company
   reads only its own rows and **only the plan it is on**; the platform role may create/edit companies, never delete.
2. **Plan check:** `403 MODULE_NOT_IN_PLAN` in AccessGuard (before the role check). Core modules Company, Staff,
   Dashboard always on; no subscription → core only. Company endpoints: `GET /tenant/subscription`,
   `/tenant/audit-logs` (plan module Audit), `/tenant/support-access` (every plan).
3. **Super Admin API** (`/api/v1/platform/...`): companies (create with subdomain + trial + Owner invite in 3 safe
   steps, edit, suspend/reactivate at once, finish setup), read-only staff/settings/audit as the company, plans,
   subscriptions (change plan/cycle/grace, extend trial, cancel), manual payments with the suggested next period,
   overrides, support sessions and support-only changes (T20), platform switches (ON refused until
   "ENABLE <service>"), settings, audit viewer (one scope at a time), dashboard.
4. **Background worker** (new dependency **BullMQ**, MIT): a 5-minute tick; the daily check runs once per India-time day
   at the reminder time: reminders (7 and 1 days by default, one catch-up after downtime), PAST_DUE with grace,
   EXPIRED after grace; **never suspends**; no email is ever sent twice; failed emails are retried.
5. **Admin panel** at http://admin.localhost:3000: login with 2-step setup/verify, dashboard, companies (list, create,
   detail with 5 tabs), plans, payments due, services, audit log, settings. Dev-only same-origin API proxy in Next.js
   (keeps the Host header). `/accept-invite` page on company hosts for the new Owner.
6. **Tests:** 69 new (578 total): plan check, company endpoints, Super Admin API (25), daily check + worker (13), plan
   and date rules (unit), RLS matrix extended to every new table, plan privacy, platform-role rights, DB constraints.
7. **Docs:** ADR-0014, BUSINESS_QUESTIONS (Phase 5), LOCAL_SETUP_WINDOWS (§7 update, §8 panel steps, troubleshooting),
   README, 04 §9, 06 §11.6, 07 §11/§18, INTEGRATIONS, PHASE4_ISOLATION_PROOF (T20 now ✅).

**Verification (2026-12-13):** `npm run check` → format ✅, lint ✅, typecheck ✅, build ✅, tests **578/578** ✅.
Real run through the Next.js proxy (separate ports, **test** database): Super Admin login + 2-step setup + dashboard +
creating a company worked, its website answered at once, Super Admin API on a company host → 404, `/admin` on a
company host → 404, accept-invite page loads. Worker started on the owner's PC and ran the day's check.

**Done on the owner's PC:** `npm install` (BullMQ), `npm run db:migrate`, `npm run db:seed`; `npm run doctor`: all OK.
The `npm run dev` that was already running still has the OLD API code: restart it (Ctrl + C, then `npm run dev`).
One test invitation email ("Smoke Test Cabs") may be in Mailpit from the check above: it can be ignored.

**GitHub:** Phase 5 commits are **not pushed yet** (Phase 4 commits too, unless the owner pushed them).

## Next step
1. Owner: restart `npm run dev`, try the panel (`LOCAL_SETUP_WINDOWS.md` §8 "Trying the Super Admin panel"),
   answer Q-P5-6, then write **"PHASE 5 APPROVED"**.
2. Owner: `git push origin main`, then check the 3 CI jobs on GitHub → Actions.
3. **Phase 6: Taxi Owner dashboard.** Claude presents the plan first (company profile, logo upload, website settings,
   payment instructions, policy pages, staff invite/roles within the plan's limits, customers, setup checklist).

## Open questions
- **Q-P5-6:** is the full audit log part of every plan? (default: no — Lite does not have it; support access is
  visible on every plan) — `docs/BUSINESS_QUESTIONS.md`.
- Real plan names and prices: owner decides later (change them in the panel).
- `docs/09-RISKS-ASSUMPTIONS.md` §3 (Q1–Q12): still open, needed in later phases.
- Audit-log retention: 3 years proposed, waiting for the owner's CA.
- Production email provider: chosen only with owner approval (Phase 14).

## Notes / known items
- **Git identity (owner rule, 2026-12-12):** new commits use the repo-local identity `Harshit Kumar <37984363+areenaharshitkumar@users.noreply.github.com>` (GitHub noreply; set with `git config --local`, global config untouched). Commits pushed up to `7af55ef` carry `areenaharshitkumar@gmail.com` and must **not** be rewritten. **If the repo is ever to be made public, first present a plan to rewrite that history email to the noreply address, and wait for the owner's OK.**
- `npm audit` shows moderate issues only in **development tools** (Jest's `glob`/`minimatch`); production dependencies: 0 vulnerabilities.
- ESLint stays on 9.x until the Next.js lint plugins support ESLint 10 (Dependabot holds that major back).
- Nest CLI prints an engine warning on Node 24.14 (wants 24.15+). Harmless; update Node to the latest 24.x when convenient (Node installer needs admin; otherwise ignore).
- Next.js `AGENTS.md` auto-generation is turned off in `apps/web/next.config.ts`.
- Plan B services do **not** start with Windows: run `npm run services:start` after every PC restart.
- Claude Code should now be started from the `taxi-saas-kit` folder (so `CLAUDE.md` loads automatically).
- `npm test` needs PostgreSQL and Redis running (`npm run services:start`). Tests only use `taxi_test` and Redis DB 1.
- Phase 4: tenant code must use `TenantDb.transaction()`; `PrismaService` used directly sees no company rows (by design).
  Platform code uses `PlatformDb`. Work outside a request (jobs, scripts) runs inside `runAsTenant(tenant, …)`.
- Phase 4: a new company table needs, in the same migration: `tenant_id`, `UNIQUE (tenant_id, id)`, composite FKs,
  ENABLE + FORCE RLS, a `taxi_app` policy and explicit grants. `rls.e2e-spec.ts` fails if RLS is missing.
- A PC set up before Phase 4 needs once: `npm run setup:env`, `db:setup`, `db:migrate`, `db:seed` (done on the owner's PC).
- Phase 5: Super Admin code reads company data only AS that company (`runAsTenant` + `TenantDb`); company changes go
  through `asSupport()` in `platform-tenants.controller.ts` (open support session required). A new tenant-facing
  module gets the plan check automatically through its permissions (`@taxi/shared` PERMISSIONS → module).
- Phase 5: `npm run dev` starts three processes (api, worker, web). The worker runs from `apps/api/dist` and restarts
  when the API rebuilds. `NEXT_DIST_DIR=.next-smoke` lets a second web dev server run for checks.
- npm 11 "allow-scripts" warnings for `argon2` / `@prisma/engines` are harmless: both work without their install scripts (argon2 ships prebuilt binaries; Prisma fetches its engine on first use). Checked on Windows; CI checks Linux.

## How to run the project
Open the `taxi-saas-kit` folder in VS Code → Terminal → New Terminal, then:
```powershell
npm run services:start   # start PostgreSQL, Redis, Mailpit (needed after every PC restart)
npm run doctor           # every line must say OK
npm run db:migrate       # only after pulling new migrations
npm run dev              # API + worker + website; stop with Ctrl + C
```
Open: http://localhost:3000 (website) · **http://admin.localhost:3000 (Super Admin panel)** · http://localhost:4000/api/v1/health · http://localhost:4000/api/docs (Swagger) · http://localhost:8025 (Mailpit inbox).
Two demo companies (Phase 4): http://bareilly.localhost:4000/api/v1/tenant/public-profile · http://demo2.localhost:4000/api/v1/tenant/public-profile

Demo data: `npm run db:seed` (fake data; prints the logins; every demo password is `DevOnly-Taxi-2026!`; also unlocks demo accounts).
Try login, password reset and Super Admin 2-step in Swagger: `docs/LOCAL_SETUP_WINDOWS.md` §8.
Tests: `npm test` (services must be running). Before calling any change done: `npm run check`.
First-time setup on a new PC: `README.md` and `docs/LOCAL_SETUP_WINDOWS.md` (includes `db:setup` / `db:migrate` / `db:seed`).