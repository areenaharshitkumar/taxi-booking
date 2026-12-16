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
| 7 | Fleet & Driver Management | ✅ DONE (671 tests, fleet + drivers + driver area) | ⏳ waiting for "PHASE 7 APPROVED" |
| 8 | Pricing Engine | NOT STARTED | — |
| 9 | Booking System | NOT STARTED | — |
| 10 | Customer Website | NOT STARTED | — |
| 11 | Payments & Notifications | NOT STARTED | — |
| 12 | Reports & Analytics | NOT STARTED | — |
| 13 | Testing & Security Audit | NOT STARTED | — |
| 14 | Production Deployment | NOT STARTED | — |
| 15 | Flutter Mobile Apps | NOT STARTED | — |

## Current state (2026-12-16): Phase 7 built, waiting for the owner's review
- Phase 6: **"PHASE 6 APPROVED"** by the owner on **2026-12-16**. ADR-0015 is Accepted.
- Phase 7: started after "OK, Phase 7 shuru karo" (2026-12-16) and **built the same day**. ADR-0016 is Proposed until
  the owner writes **"PHASE 7 APPROVED"**.
- Q-P7-1..5: the owner gave no separate answers, so the **defaults** are in use (as in Phase 6). The owner confirms
  or changes them at the review (`docs/BUSINESS_QUESTIONS.md`, "Phase 7").

## Last session summary (2026-12-16, Phase 7: Fleet & drivers) — waiting for "PHASE 7 APPROVED"
Commits: `4082e8d` (ADR-0016), `f9c94c2` (database + shared types), `a3fa84a` (fleet API), `0a98252` (drivers API),
`436afbc` (dashboard, checklist, setting), `b999e84` (website), plus the demo data and docs commit.

**What we built** (ADR-0016)
1. **Database** (migration `20261216083321_fleet_drivers`):
   - five company tables: `vehicle_categories`, `vehicles`, `vehicle_documents`, `drivers`, `driver_unavailability`;
   - each with `tenant_id`, composite foreign keys, FORCE RLS and grants;
   - registration and licence numbers normalised ("up 25 ab-1234" → `UP25AB1234`) and unique per company;
   - leave = whole days; a trigger computes the period in the company's time zone, and an **exclusion constraint**
     (`btree_gist`) refuses overlapping leave of the same driver, even when two people save at once;
   - setting `customer_contact_for_driver` (Q-P7-5).
2. **Fleet API:**
   - categories, with **4 example categories** for an empty company (Q-P7-3);
   - vehicles with status (ACTIVE / MAINTENANCE / INACTIVE) and the plan's **vehicle limit** (Q-P7-1);
   - one document of each type per vehicle (RC, insurance, permit, fitness, PUC). A renewal keeps the old date in the
     audit log (Q-P7-4);
   - `GET /fleet/expiring` (expired first, then those expiring within 30 days; licences too with `driver.read`).
3. **Drivers API:**
   - drivers with the plan's **driver limit**;
   - leave (an overlap answers 409 with the clashing dates);
   - **optional login** through the staff invitation email (Q-P7-2): resend, remove. An INACTIVE or deleted driver is
     logged out at once;
   - driver area `GET /driver/me` and `GET /driver/trips` (empty until Phase 9).
4. **Safety:**
   - edits of vehicles and drivers carry a `version`: a stale save answers **409 STALE_UPDATE** instead of overwriting
     someone else's change;
   - driver audit entries name the changed fields only (no licence, address or phone values); leave reasons are
     never logged.
5. **Dashboard and checklist:**
   - tiles for vehicles (used / limit, maintenance), drivers (used / limit, away today) and documents (expired /
     expiring soon);
   - the checklist steps categories, vehicles and drivers are real now.
6. **Website:**
   - `/manage/vehicles` (+ detail with documents), `/manage/categories`, `/manage/expiring`, `/manage/drivers`
     (+ detail with leave and login);
   - booking settings get the Q-P7-5 choice;
   - **`/driver`**, a mobile-first driver area. Drivers land there after login.
7. **Demo data:** `bareilly` gets 4 categories, 5 vehicles (one expired insurance, documents expiring soon) and
   3 drivers (the "Demo Driver" login is linked, one licence expires soon, one leave entry). `demo2` gets 1 vehicle and
   1 driver. Created once; changes made in the dashboard are kept.
8. **Tests:**
   - new suites `fleet-database`, `fleet` and `drivers`;
   - the RLS matrix covers the 5 new tables;
   - isolation T1/T3/T4/T19 for fleet and drivers, and T10 in part.
9. **Docs:** ADR-0016, BUSINESS_QUESTIONS (Phase 7), LOCAL_SETUP_WINDOWS ("Updating to Phase 7", "Trying fleet and
   drivers"), README, 04 (Phase 7 tables), 06 (as built), 07 §18, PHASE4_ISOLATION_PROOF (T1, T4, T10, T16, T19).

**Verification (2026-12-16):**
- `npm run check` → format ✅, lint ✅, typecheck ✅, build ✅ (34 pages), tests **671/671** ✅ (27 suites; 32 more
  than Phase 6).
- The first full run was stopped because the PC was low on memory. The second found one failing test: the demo
  seed now creates a fleet, and `drivers.e2e-spec` removed only the demo drivers, so the demo vehicle documents showed
  up in its expiry list. Fixed with one shared test helper, `removeDemoFleet` (`test/helpers/test-app.ts`), used by the
  fleet, drivers and company suites. The third run passed completely.
- Real run of the built API on the **test** database (separate port 4100):
  - Bareilly owner: 5 demo vehicles (limit 5/25), UP25DM1001 documents (insurance expired, PUC expiring), expiry
    list (4 items: 3 vehicle documents and 1 driver licence), 3 drivers (limit 3/40), 4 categories, dashboard tiles
    (vehicles 5, 1 in maintenance; drivers 3; documents 1 expired, 3 expiring); adding and deleting a category
    → 201/204; logout → 401.
  - Demo driver login: `/driver/me` → "Demo Driver"; `/driver/trips` → empty list ("from Phase 9"); `/drivers` and
    `/vehicles` → 403.
  - demo2 owner: sees only its own UP25DM1001; Bareilly's vehicle id and its documents → 404. A Bareilly session
    cookie on the demo2 host → 401.
- The built website (`next start`, port 3100) served `/manage`, `/manage/categories`, `/manage/vehicles` (+ detail),
  `/manage/expiring`, `/manage/drivers` (+ detail), `/manage/booking` and `/driver` → 200. Clicking through the
  screens with data needs `npm run dev`, because only the development server forwards `/api` calls.
- Smoke servers and files were removed afterwards.

## Next step
1. Owner: try the new screens (`docs/LOCAL_SETUP_WINDOWS.md` → "Trying fleet and drivers (Phase 7)").
   First run once: `npm run db:migrate`, `npm run db:seed`, then restart `npm run dev`.
2. Owner: confirm the Q-P7-1..5 defaults or change any of them.
3. Owner: write **"PHASE 7 APPROVED"**, then `git push origin main` (Claude does not push).
4. Optional from the owner: the Bareilly client's real vehicle categories and models, real name, logo and GST status.
5. After approval: Phase 8 (pricing engine). Its first step is 5 worked Bareilly fare examples for the owner to check
   before any code (`08` Phase 8). The owner's real rates (or the client's rate card) are needed then.

## Open questions
- **Q-P7-1..5:** defaults in use, waiting for the owner's confirmation (`docs/BUSINESS_QUESTIONS.md`, "Phase 7").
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
- npm 11 "allow-scripts" warnings for `argon2` / `@prisma/engines` are harmless: both work without their install scripts (argon2 ships prebuilt binaries; Prisma fetches its engine on first use). Checked on Windows; CI checks Linux.

## How to run the project
Open the `taxi-saas-kit` folder in VS Code → Terminal → New Terminal, then:
```powershell
npm run services:start   # start PostgreSQL, Redis, Mailpit (needed after every PC restart)
npm run doctor           # every line must say OK
npm run db:migrate       # only after pulling new migrations
npm run dev              # API + worker + website; stop with Ctrl + C
```
Open: http://localhost:3000 (website) · **http://admin.localhost:3000 (Super Admin panel)** ·
**http://bareilly.localhost:3000/login (company dashboard; as `driver@demo-bareilly.test` → driver area)** · http://localhost:4000/api/v1/health · http://localhost:4000/api/docs (Swagger) · http://localhost:8025 (Mailpit inbox).
Two demo companies (Phase 4): http://bareilly.localhost:4000/api/v1/tenant/public-profile · http://demo2.localhost:4000/api/v1/tenant/public-profile

Demo data: `npm run db:seed` (fake data; prints the logins; every demo password is `DevOnly-Taxi-2026!`; also unlocks demo accounts).
Try login, password reset and Super Admin 2-step in Swagger: `docs/LOCAL_SETUP_WINDOWS.md` §8.
Tests: `npm test` (services must be running). Before calling any change done: `npm run check`.
First-time setup on a new PC: `README.md` and `docs/LOCAL_SETUP_WINDOWS.md` (includes `db:setup` / `db:migrate` / `db:seed`).