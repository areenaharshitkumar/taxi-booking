# PROGRESS TRACKER
(Claude: update this at the end of every session.)

| Phase | Name | Status | Approved by owner |
|---|---|---|---|
| 1 | Requirements & Architecture (docs only) | ✅ DONE (9 documents + 10 ADRs) | ✅ "PHASE 1 APPROVED" — 2026-12-12 |
| 2 | Repository & Dev Setup | ✅ DONE | ✅ "PHASE 2 APPROVED" — 2026-12-12 |
| 3 | Database & Authentication | ✅ DONE (428 tests) | ✅ "PHASE 3 APPROVED" — 2026-12-12 |
| 4 | Multi-Tenant Foundation | ✅ DONE (509 tests, isolation proof) | ✅ "PHASE 4 APPROVED" — 2026-12-13 |
| 5 | Super Admin | NOT STARTED | — |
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

## Last session summary (2026-12-13, Phase 4: Multi-Tenant Foundation) — ✅ approved ("PHASE 4 APPROVED")
Plan approved by the owner ("OK, defaults theek hain, Phase 4 shuru karo"): separate platform DB role, reserved
subdomains, branding = colours + tagline + contact (logo Phase 6), plan-module checks in Phase 5.
Commits: `db99795` (ADR-0013), `b6f2f01` (RLS + tenancy code), `455d6cf` (isolation tests), plus the docs commit.

**What we built** (ADR-0013)
1. **Database lock (RLS):** `FORCE ROW LEVEL SECURITY` on every table with `tenant_id` and on `tenants`; per-role policies;
   `current_tenant_id()` (missing or empty setting → no rows); explicit grants per table (the old "CRUD on every new table"
   default is gone); `refresh_tokens.tenant_id` copied from the session by a trigger; reserved subdomains blocked by a CHECK.
2. **Three DB roles:** `taxi_app` (company data, one company at a time), new `taxi_platform` (finding the company from the
   address + Super Admin; no company data), `taxi_migrator` (owner, migrations/seed; now BYPASSRLS, never used by the API).
3. **Tenant resolution:** strict host allow-list (`*.localhost` companies, `localhost`/`127.0.0.1` API hosts with
   `X-Tenant`, `admin.localhost`); unknown/reserved hosts → 404 on every route; `X-Tenant` of another company → 404 + log;
   Super Admin area → 404 on company sites; 30-second lookup cache with `invalidate()`.
4. **Tenant context + `TenantDb`:** Node `AsyncLocalStorage`; every company query runs in a transaction that first sets
   `app.tenant_id` (transaction-local). Login, sessions, roles and audit moved onto `TenantDb` / `PlatformDb`.
5. **New tables + API:** `tenant_settings`, `platform_feature_flags` (all OFF), `tenant_feature_overrides`.
   `GET /tenant/public-profile` (public), `GET|PATCH /tenant/settings`, `PATCH /tenant/branding`, `PATCH /tenant/website`,
   `GET /tenant/domains[/:id]`, all permission-checked and audited.
6. **Tests:** 81 new (509 total): database-level matrix over every tenant table, API attacks T1–T9, T15, T17–T19, host
   allow-list, settings/permissions, unit tests. A deliberately broken policy on the test DB was caught by 7 tests.
   Proof: `docs/PHASE4_ISOLATION_PROOF.md`.
7. **Docs:** ADR-0013, proof report, LOCAL_SETUP_WINDOWS (§6, §7 update steps, §8 two companies side by side), README,
   INTEGRATIONS (feature switches), 04 §9, 05 §4, 07 §18, BUSINESS_QUESTIONS (Phase 4).

**Verification (2026-12-13):** `npm run check` → format ✅, lint ✅, typecheck ✅, build ✅, tests **509/509** ✅.
Real API checked by hand: `bareilly.localhost` and `demo2.localhost` each show only their own company; `www.localhost`,
`evil.example` and `X-Tenant: demo2` on the bareilly site → 404; `/health/ready` OK with both DB roles.

**Done on the owner's PC (with the approved plan):** `npm run setup:env` (added `PLATFORM_DATABASE_URL`, `API_HOSTS`),
`npm run db:setup` (created `taxi_platform`), `npm run db:migrate`, `npm run db:seed`. `npm run doctor`: all OK.

**GitHub:** Phase 4 commits are **not pushed yet**. CI result of the Phase 3 commits: still to be confirmed by the owner.

**Owner approval (2026-12-13):** "PHASE 4 APPROVED", after testing both companies in the browser and in Swagger
(test steps given in chat, also in `LOCAL_SETUP_WINDOWS.md` §8). Q-P4-1 and Q-P4-2: the suggested defaults stay.

## Next step
1. Owner: `git push origin main`, then check the 3 CI jobs on GitHub → Actions (the CI now also creates `taxi_platform`).
   The CI result of the Phase 3 commits is confirmed by the same run.
2. **Phase 5: Super Admin.** Claude presents the plan first (no code before the owner's OK): tenant create/suspend
   (uses `invalidate()`), plans + modules (module checks in `AccessGuard`), subscriptions with trial, feature
   switches/overrides, support session (T20).

## Open questions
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
- npm 11 "allow-scripts" warnings for `argon2` / `@prisma/engines` are harmless: both work without their install scripts (argon2 ships prebuilt binaries; Prisma fetches its engine on first use). Checked on Windows; CI checks Linux.

## How to run the project
Open the `taxi-saas-kit` folder in VS Code → Terminal → New Terminal, then:
```powershell
npm run services:start   # start PostgreSQL, Redis, Mailpit (needed after every PC restart)
npm run doctor           # every line must say OK
npm run db:migrate       # only after pulling new migrations
npm run dev              # API + website; stop with Ctrl + C
```
Open: http://localhost:3000 (website) · http://localhost:4000/api/v1/health · http://localhost:4000/api/docs (Swagger) · http://localhost:8025 (Mailpit inbox).
Two demo companies (Phase 4): http://bareilly.localhost:4000/api/v1/tenant/public-profile · http://demo2.localhost:4000/api/v1/tenant/public-profile

Demo data: `npm run db:seed` (fake data; prints the logins; every demo password is `DevOnly-Taxi-2026!`; also unlocks demo accounts).
Try login, password reset and Super Admin 2-step in Swagger: `docs/LOCAL_SETUP_WINDOWS.md` §8.
Tests: `npm test` (services must be running). Before calling any change done: `npm run check`.
First-time setup on a new PC: `README.md` and `docs/LOCAL_SETUP_WINDOWS.md` (includes `db:setup` / `db:migrate` / `db:seed`).