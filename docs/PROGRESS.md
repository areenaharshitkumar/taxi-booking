# PROGRESS TRACKER
(Claude: update this at the end of every session.)

| Phase | Name | Status | Approved by owner |
|---|---|---|---|
| 1 | Requirements & Architecture (docs only) | ✅ DONE (9 documents + 10 ADRs) | ✅ "PHASE 1 APPROVED" — 2026-12-12 |
| 2 | Repository & Dev Setup | ✅ DONE | ✅ "PHASE 2 APPROVED" — 2026-12-12 |
| 3 | Database & Authentication | ✅ DONE (428 tests) | ✅ "PHASE 3 APPROVED" — 2026-12-12 |
| 4 | Multi-Tenant Foundation | ✅ DONE (509 tests, isolation proof) | ✅ "PHASE 4 APPROVED" — 2026-12-13 |
| 5 | Super Admin | ✅ DONE (578 tests, admin panel) | ✅ "PHASE 5 APPROVED" — 2026-12-14 |
| 6 | Taxi Owner Dashboard | ✅ DONE (639 tests, company dashboard) | ✅ "PHASE 6 APPROVED" — 2026-12-16 |
| 7 | Fleet & Driver Management | ✅ DONE (671 tests, fleet + drivers + driver area) | ✅ "PHASE 7 APPROVED" — 2026-12-16 |
| 8 | Pricing Engine | 🔨 BUILT, full test run pending (engine + prices + routes + GST + fare calculator) | — |
| 9 | Booking System | NOT STARTED | — |
| 10 | Customer Website | NOT STARTED | — |
| 11 | Payments & Notifications | NOT STARTED | — |
| 12 | Reports & Analytics | NOT STARTED | — |
| 13 | Testing & Security Audit | NOT STARTED | — |
| 14 | Production Deployment | NOT STARTED | — |
| 15 | Flutter Mobile Apps | NOT STARTED | — |

## Current state (2026-12-16): Phase 8 built; the full test run is still pending
- Phase 7: **"PHASE 7 APPROVED"** (2026-12-16). Owner's PC: `npm run db:migrate` was run for Phase 7; `npm run db:seed`
  has not been run there yet.
- Phase 8: "OK, Phase 8 shuru karo" with answers to Q-P8-1..5 (2026-12-16). The worked examples
  (`docs/PRICING_EXAMPLES.md`) were **provisionally approved** with Q-P8-6..9 = default, and Q-P8-7/Q-P8-8 configurable
  per company ("OK, ye examples provisional approve hain. Phase 8 shuru karo"). Provisional = demo rates: when the
  real rate card arrives, the examples and their tests are verified again.
- **All Phase 8 steps are built and committed** (ADR-0017). See "Last session summary" below.
- **Verification is not finished:** the full `npm run check` passed format, lint, typecheck and build (38 pages), but
  the test step was **stopped by Claude Code because the PC was low on memory**, before any result. Not re-run
  without the owner's OK. What did pass during the session is listed under "Verification".
- Waiting for: the owner's OK to run the full check again (close other apps first), then the owner's review and
  **"PHASE 8 APPROVED"**.

## Last session summary (2026-12-16, Phase 8: Pricing engine) — built, waiting for verification and review
Commits: `6cd22ed` (worked examples), `7d561a2` (ADR-0017), `28d46d7` (database + shared types), `123b509` (pricing
engine), `a878ca8` (API), `ceffbcf` (website), plus the demo-data and docs commit.

**What we built** (ADR-0017)
1. **Database** (migration `20261216143947_pricing`): six company tables, each with `tenant_id`, composite foreign keys,
   FORCE RLS and grants:
   - `pricing_settings_versions` (company rules), `pricing_rules`, `pricing_rule_versions`, `local_packages`,
     `tax_config_versions` (GST), `route_distances` (route table);
   - the four **version tables are SELECT/INSERT only** for the app: a saved version can never be changed or
     deleted, so a quote snapshot that points to it stays true;
   - CHECKs: money never negative, empty-return value fits its mode, GST rate required when on, only known line types
     taxed; routes unique per direction ignoring case.
2. **Pure pricing engine** (`apps/api/src/pricing/engine`): no database, network or clock; decimal money (never
   floats); the order of SRS §H; calendar days and nights in the company time zone; refuses any result whose lines do
   not add up to the total; `calculateFinal()` for the fare after the trip (Phase 9).
3. **Company pricing rules** (one per company, versioned): empty return (default full return; a route can override,
   Q-P8-2), empty drive back counts for night charge / toll (default off, Q-P8-7/8), night window 22:00–06:00, extra
   time in 30-minute blocks (Q-P8-9). All configurable.
4. **Prices** per vehicle category and trip type (one-way, round trip, local packages, airport, railway): only the
   fields of the trip type; every save is a new version (`409 STALE_UPDATE` on a stale screen); switch off/on; full
   history; "copy from" on the screen.
5. **GST** (Owner only): off by default, no rate built in, the company chooses the taxed lines, CGST+SGST or IGST,
   needs the GSTIN in the company profile, red "get a CA to verify" warning until the Owner ticks the CA box.
6. **Route table**: km, driving time, both ways or one way, toll per direction, parking per trip, own empty-return
   rule.
7. **Fare calculator** (`POST /quotes/calculate`, staff screen): route table or typed km (Google Maps answers "Coming
   soon"), itemised lines, advance, validity; "quote on request" for an unknown route or missing prices; returns the
   **snapshot** that re-prices exactly, whatever changes later.
8. **Setup checklist:** *Prices* and *Route table* are real steps now.
9. **Website:** `/manage/pricing`, `/manage/routes`, `/manage/tax`, `/manage/fare-calculator`.
10. **Demo data:** `bareilly` gets the demo rate card (4 categories × one-way, round trip, local 8 h / 80 km) and 3
    demo routes; `demo2` gets Sedan one-way and one route. Marked "Demo rates: placeholders, not real prices". GST off.
11. **Docs:** ADR-0017, PRICING_EXAMPLES (status, info lines), BUSINESS_QUESTIONS (Phase 8 answers), 04 (Phase 8
    tables), 06 (as built), 07 §18, PHASE4_ISOLATION_PROOF (T1, T4), INTEGRATIONS (distance), LOCAL_SETUP_WINDOWS
    ("Updating … to Phase 8", "Trying prices"), README (status was still "Phase 3": fixed).

**Verification (2026-12-16)**
- Passed during the session (run separately):
  - pricing engine unit tests **44/44**: the 8 worked examples exactly, rule and edge cases, night/day counting, and
    3 000 generated inputs for "lines = total" and snapshot repeatability. Engine line coverage **97.4%** (target 95%;
    the rest are "can never happen" guards);
  - database suites `pricing-database`, `rls` (now with the six new tables) and `fleet-database`: **42/42**;
  - API suites `pricing` (examples through the API, snapshot never changes, permissions, `MODULE_NOT_IN_PLAN`,
    isolation T1/T3/T4), `owner-company` (checklist now 10 steps) and `authorization`: **340/340**;
  - in the stopped full check: format ✅, lint ✅, typecheck ✅, build ✅ (38 pages).
- **Not yet run:** the whole suite together, including the demo-seed test in `database.e2e-spec` (demo prices) and
  the route test for clearing an old empty-return value (added after the check was stopped). Expected total about
  737 tests (671 + 66 new).
- Still to do after the full run: the smoke test of the built API and website (as in Phase 7).

## Next step
1. Owner: close other programs (browser tabs, VS Code extras) and write **"check chalao"**, so Claude runs the full
   `npm run check` again. Or run it yourself in the VS Code terminal: `npm run services:start`, then `npm run check`.
2. Claude: fix anything the full run finds, run the smoke test, update this file with the results.
3. Owner: on your PC, `npm run db:migrate`, then `npm run db:seed` (demo fleet and demo prices), then try Phase 8 with
   `docs/LOCAL_SETUP_WINDOWS.md`, "Trying prices and the fare calculator (Phase 8)".
4. Owner: write **"PHASE 8 APPROVED"**, or say what to change.
5. After approval: Claude presents the Phase 9 plan (bookings). It starts with worked examples of the **final fare of
   outstation trips** (extra km, longer trips, nights), which the engine already proposes (ADR-0017 §7).
6. Owner: `git push origin main` when convenient (Claude does not push).

## Open questions
- **Real rate card** of the Bareilly client (Q-P8-1 follow-up): when it arrives, the company enters it in *Prices* and
  the worked examples and their tests are recalculated.
- **Outstation final fare** (Phase 9 gate): fewer km than quoted are not refunded; a longer trip adds allowance days
  (never fewer than quoted); nights stay as quoted unless staff correct them. To be confirmed with worked examples.
- **GST:** a CA must verify rate, split and taxed lines before any company charges GST.
- Real plan names and prices: owner decides later (change them in the panel).
- `docs/09-RISKS-ASSUMPTIONS.md` §3: still open items for later phases.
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
- Phase 6: uploaded logos are stored in `storage/` (git-ignored; `FILE_STORAGE_DIR` in `.env`); tests use
  `.local/test-storage`. Production storage (S3-compatible) and backups: Phase 14.
- Phase 7: raw SQL that **returns** a `timestamptz` (`$queryRaw`) loses the time-zone offset through the driver
  adapter when the server's time zone is not UTC (this PC: Asia/Calcutta). Format such values in SQL
  (`to_char(... AT TIME ZONE 'UTC', ...)`) or compare in SQL. Normal Prisma queries are not affected. The leave
  `period` is therefore never read by the app (dates are), and the overlap check stays in the database. Phase 9 must
  keep this in mind for assignment windows.
- Phase 7: a new tenant table that should be visible in the RLS matrix needs rows for **both** demo companies in the
  seed or in `rls.e2e-spec.ts` (the catalogue check fails otherwise).
- Phase 6: `npm run db:seed` switches the default permissions of the two **demo** companies' roles back on (role
  changes made while testing on `bareilly`/`demo2` are undone; real companies are never seeded).
- Phase 5: `npm run dev` starts three processes (api, worker, web). The worker runs from `apps/api/dist` and restarts
  when the API rebuilds. `NEXT_DIST_DIR=.next-smoke` lets a second web dev server run for checks.
- Phase 8: the four version tables are SELECT/INSERT only for the app role. Tests and scripts that must remove prices
  do it as the table owner (`removeDemoPricing` / `removeDemoFleet` in `test/helpers/test-app.ts`); pricing rules
  point to categories, so prices must go before categories.
- Phase 8: the migration's CHECKs on the empty-return pair use `CASE … COALESCE(…, false)`: a CHECK whose expression
  is NULL passes in PostgreSQL. During development the not-yet-committed migration was removed once from the
  **test** database only (taxi_test, its 6 new empty tables) and applied again; the dev database was never touched.
- Phase 8: the fare calculator screen reads the pickup time as India time (+05:30). Companies in another time zone
  would need a time-zone-aware form (not needed now).
- npm 11 "allow-scripts" warnings for `argon2` / `@prisma/engines` are harmless: both work without their install scripts (argon2 ships prebuilt binaries; Prisma fetches its engine on first use). Checked on Windows; CI checks Linux.

## How to run the project
Open the `taxi-saas-kit` folder in VS Code → Terminal → New Terminal, then:
```powershell
npm run services:start   # start PostgreSQL, Redis, Mailpit (needed after every PC restart)
npm run doctor           # every line must say OK
npm run db:migrate       # only after pulling new migrations
npm run dev              # API + worker + website; stop with Ctrl + C
```
Company dashboard menu since Phase 8: *Prices*, *Route table*, *GST settings*, *Fare calculator*.
Open: http://localhost:3000 (website) · **http://admin.localhost:3000 (Super Admin panel)** ·
**http://bareilly.localhost:3000/login (company dashboard; as `driver@demo-bareilly.test` → driver area)** · http://localhost:4000/api/v1/health · http://localhost:4000/api/docs (Swagger) · http://localhost:8025 (Mailpit inbox).
Two demo companies (Phase 4): http://bareilly.localhost:4000/api/v1/tenant/public-profile · http://demo2.localhost:4000/api/v1/tenant/public-profile

### Updating the dev database after new code (e.g. after Phase 8)
New phases add database migrations. Run this once after pulling new code, before `npm run dev`:
```powershell
npm run services:start      # PostgreSQL must be running
npx prisma migrate status   # read-only: lists the migrations not yet applied
npm run db:migrate          # = prisma migrate deploy: applies ONLY the missing migrations, never resets
npx prisma migrate status   # must now say "Database schema is up to date!"
```
Then restart `npm run dev` (Ctrl + C, then `npm run dev`).
- **Never** run `npx prisma migrate dev` or `npx prisma migrate reset` on the dev database. Prisma suggests
  `migrate dev`, but it can ask to reset (delete) the database.
- The Phase 8 migration (`20261216143947_pricing`) only adds 6 new, empty tables. Nothing existing is changed or
  deleted. Not yet applied on the owner's PC.
- The Phase 7 migration (`20261216083321_fleet_drivers`) only adds data:
  - 5 new, empty tables;
  - one new setting column with a default value;
  - the `btree_gist` extension.

  Nothing existing is deleted or changed. It was applied on the owner's PC on 2026-12-16.
- A login page showing "Something went wrong", with an API error such as `column … does not exist`, means a
  migration is missing. Run the steps above.
- Demo fleet and demo prices (optional): `npm run db:seed`.
  - It adds the demo vehicles and drivers only to a demo company that has no vehicle categories and no drivers yet.
  - It adds the demo prices (placeholders) and demo routes only to a demo company that has no prices and no routes.
  - It deletes nothing.
  - It sets every demo login's password back to `DevOnly-Taxi-2026!`.
  - It puts the demo companies' tagline and brand colour back to the demo values.

Demo data: `npm run db:seed` (fake data; prints the logins; every demo password is `DevOnly-Taxi-2026!`; also unlocks demo accounts).
Try login, password reset and Super Admin 2-step in Swagger: `docs/LOCAL_SETUP_WINDOWS.md` §8.
Tests: `npm test` (services must be running). Before calling any change done: `npm run check`.
First-time setup on a new PC: `README.md` and `docs/LOCAL_SETUP_WINDOWS.md` (includes `db:setup` / `db:migrate` / `db:seed`).