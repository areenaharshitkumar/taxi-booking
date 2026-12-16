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
| 8 | Pricing Engine | 🔨 STARTED: Step 0 worked examples waiting for "examples theek hain" | — |
| 9 | Booking System | NOT STARTED | — |
| 10 | Customer Website | NOT STARTED | — |
| 11 | Payments & Notifications | NOT STARTED | — |
| 12 | Reports & Analytics | NOT STARTED | — |
| 13 | Testing & Security Audit | NOT STARTED | — |
| 14 | Production Deployment | NOT STARTED | — |
| 15 | Flutter Mobile Apps | NOT STARTED | — |

## Current state (2026-12-16): Phase 8 started, Step 0 (worked examples) waiting for the owner
- Phase 7: **"PHASE 7 APPROVED"** by the owner on **2026-12-16**. ADR-0016 is Accepted. The owner did not change the
  Q-P7-1..5 defaults, so they stand as built.
- Owner's PC: `npm run db:migrate` was run on 2026-12-16 (dev database has the Phase 7 tables). `npm run db:seed`
  (demo fleet) has **not** been run there yet; it waits for the owner's "seed chalao".
- Phase 8: the owner wrote **"OK, Phase 8 shuru karo"** on 2026-12-16 and answered Q-P8-1..5 (saved in
  `docs/BUSINESS_QUESTIONS.md`, "Phase 8"). Changes to the plan from those answers:
  - **Q-P8-2:** the empty-return rule is a **company-level setting** (default "full return") with an optional
    **per-route override**, instead of one rule per category. The route's value wins when set.
  - **Q-P8-5:** the GST rate and the taxable lines are both configurable; the docs and the GST screen say clearly that
    a CA must verify the setup.
- **Step 0 done, waiting for the owner:** `docs/PRICING_EXAMPLES.md` has 5 worked examples plus 3 variants (route
  override, minimum km per day, GST with round-off). The totals were checked with exact decimal maths.
- The examples raised 4 new questions, **Q-P8-6..9**, each with a default (`PRICING_EXAMPLES.md` §6).
- **No Phase 8 code is written yet.** Engine code starts only after "examples theek hain" (with answers to
  Q-P8-6..9, or "default").

### Phase 8 plan: Pricing engine (about 3 days)
Sources:
- SRS FR-PRC-01..10 with the calculation order in §H, and FR-QTE-01..07;
- `05` §3.4 and §6; `06` "Pricing & routes" and "Quotes";
- ADR-0005 (money, versions, snapshots) and ADR-0008 (distance); `08` Phase 8.

Already decided (Phase 1, `BUSINESS_QUESTIONS.md` B and B2):
- min km per day is off (0) unless the company sets it;
- trip days are calendar days, inclusive;
- night charge is once per night with driving inside 22:00–06:00;
- local trips use packages (e.g. 8 h / 80 km), and extra km and hours are charged separately;
- toll, parking and other charges are separate lines, marked estimated or actual;
- rounding: nearest ₹1, half-up, with a visible round-off line, and the lines always add up to the total;
- advance is 20%, quote validity 48 h, GST off for a new company;
- Manager may manage pricing and routes; GST settings are Owner-only (Q-P3-1).

**Step 0, a gate before any code:**
- Claude writes `docs/PRICING_EXAMPLES.md`: 5 worked Bareilly examples, line by line, with the demo rates (Q-P8-1).
  1. one-way Bareilly → Delhi;
  2. round trip Bareilly → Nainital over 2 days;
  3. a trip with night driving;
  4. a multi-day round trip Bareilly → Lucknow;
  5. a local 8 h / 80 km package with extra km and hours on actuals.
- The owner checks the totals and writes "examples theek hain", or says what is wrong.
- The confirmed examples become tests.

What gets built (MVP):
1. **Route table:**
   - from city, to city, km and typical duration;
   - works both ways unless marked one-direction;
   - optional toll and parking estimates per route (Q-P8-3);
   - unique per company, ignoring upper/lower case; soft delete.
2. **Distance** (`DistanceProvider`, ADR-0008):
   - RouteTable;
   - Manual (staff type km and hours);
   - GoogleMaps answers `NOT_ENABLED` ("Coming soon").
   - A route not in the table gives "quote on request".
3. **Pricing rules per vehicle category and trip type** (ONE_WAY, ROUND_TRIP, LOCAL, AIRPORT_TRANSFER,
   RAILWAY_TRANSFER):
   - Fields: per-km rate, min km per day, driver allowance per day, night charge per night and the night window, extra
     km rate, extra hour rate, airport/railway charge (Q-P8-4), and local packages (hours + km + price).
   - The empty-return rule (none / fixed km / % / full return) is a **company-level** setting, default full return,
     with an optional per-route override (owner's Q-P8-2 answer).
   - Every save is a new **immutable version**; old versions are kept forever.
     - The app database role may only read and add versions, never change or delete them.
     - The screen says "changes apply to new quotes only".
   - A "copy from" button fills a rule from another category or trip type.
4. **GST settings** (Owner only, `tax.manage`):
   - on/off (default off);
   - the rate is typed by the company, never built in;
   - CGST+SGST or IGST, GSTIN, SAC;
   - which line types are taxed (Q-P8-5).
   - Versioned like pricing, with a "get a CA to check" note.
5. **Pure pricing engine:**
   - No database or network inside; decimal.js, never floats; it has its own engine version string.
   - Order, as in SRS §H:
     1. chargeable km (with the empty-return and min-km rules);
     2. base fare or package;
     3. driver allowance;
     4. night charges;
     5. airport/railway charge;
     6. toll, parking and other estimates;
     7. GST;
     8. round-off line;
     9. advance.
   - Each line is marked ESTIMATED/ACTUAL and INCLUDED/EXCLUDED.
   - It refuses a result whose lines do not add up to the total.
   - The "actual fare" calculation (extra km and hours on actuals) is built too, for Phase 9.
   - Estimate nights: counted from the pickup time (and return time) plus the route's typical duration. Staff can
     correct the number.
6. **Fare calculator for staff:**
   - API: `POST /quotes/calculate`, a preview that saves nothing.
   - Screen: choose category, trip type, route or manual km, pickup and return times. It shows the itemised fare,
     estimated total, advance and validity.
7. **Setup checklist:** the steps "Pricing" and "Routes" become real.
8. **Demo data:** Bareilly pricing for the 4 demo categories (placeholder rates) and a few demo routes (approximate
   km, marked as demo). GST stays off.

Not in Phase 8:
- Saving quotes (`fare_quotes`, `fare_quote_items`, the commit-time "lines = total" database check), quote override
  with a reason (FR-QTE-06) and cancellation-policy settings come in **Phase 9**, with bookings. The engine already
  gives the full snapshot.
- The public website quote (`POST /public/quotes`, city suggestions) comes in **Phase 10**.
- Later: hill-station, seasonal and weekend pricing, coupons, special route fares, CSV route import, and Google Maps
  (paid, "Coming soon").

Security:
- New company tables: `route_distances`, `pricing_rules`, `pricing_rule_versions`, `local_packages`,
  `tax_config_versions`.
- Each has `tenant_id`, composite foreign keys, FORCE RLS and grants.
- The version tables are SELECT and INSERT only.
- Isolation tests T1 for each table.
- Permissions:
  - Owner and Manager: `pricing.manage` and `route.manage`;
  - Booking staff: view and calculate;
  - `tax.manage`: Owner only.
- The plan's `pricing` module is checked (`MODULE_NOT_IN_PLAN`).
- Audit log: every new pricing version, GST change and route change.

Commit order (tests after every commit, full `npm run check` at the end):
0. `docs/PRICING_EXAMPLES.md` (owner confirms), then:
1. ADR-0017
2. Database migration and shared types
3. Pricing engine with unit tests:
   - the 5 confirmed examples;
   - "lines = total" checked on many generated inputs.
4. Routes and distance API, with tests
5. Pricing rules, versions and GST API, with tests
6. Fare calculator API and checklist steps, with tests
7. Web screens (`/manage/pricing`, `/manage/routes`, `/manage/tax`, `/manage/fare-calculator`)
8. Demo data, docs, the full check and a smoke test

### Questions for Phase 8
Q-P8-1..5 were **answered by the owner on 2026-12-16** (see "Current state" above and `BUSINESS_QUESTIONS.md`). Still
open: **Q-P8-6..9** from the worked examples (`docs/PRICING_EXAMPLES.md` §6). The original Q-P8-1..5 text:
- ✅ **Q-P8-1 Rate card** (`09` Q4):
  - Does the Bareilly client have a rate card?
  - *Default:* placeholder demo rates. Each company changes them in the pricing screen.
  - ⚠️ **These rates are demo placeholders only, not real prices.** The real rate card will come from the Bareilly
    client. Until then the demo data and the worked examples (`docs/PRICING_EXAMPLES.md`) use these numbers. When
    the real card arrives, the company enters it in the pricing screen, and the examples are recalculated with it.

    | Category | Per km | Driver allowance/day | Night/night | Extra hour | Local 8 h / 80 km |
    |---|---|---|---|---|---|
    | Sedan | ₹12 | ₹300 | ₹250 | ₹120 | ₹2,200 |
    | SUV | ₹16 | ₹300 | ₹250 | ₹160 | ₹2,800 |
    | Innova | ₹18 | ₹350 | ₹300 | ₹180 | ₹3,200 |
    | Tempo Traveller | ₹24 | ₹400 | ₹350 | ₹250 | ₹4,800 |

  - The extra km rate is the same as the per-km rate.
- ✅ **Q-P8-2 One-way trip, empty return:**
  - *Default:* "full return" (the empty drive back is charged at the same km).
  - Alternatives per category: none, fixed km, or a % of the distance. (Owner's answer: company-level setting plus a
    per-route override.)
- ✅ **Q-P8-3 Toll and parking per route** (`09` Q5):
  - *Default:* yes. Each route may store a typical toll and parking amount. Quotes add them automatically as
    "estimated, paid on actuals".
- ✅ **Q-P8-4 Airport and railway transfers:**
  - *Default:* priced by km like a one-way trip (with their own rates per category), plus a flat airport or railway
    charge. No driver allowance.
  - Alternative: one fixed price per transfer. That is the "special route fares" feature (Later).
- ✅ **Q-P8-5 GST, when a company switches it on:**
  - *Default:* fare lines are taxed (km, package, allowance, night, extra km/hour, airport/railway). Toll, parking and
    state tax are not taxed (passed on at cost).
  - Split: CGST + SGST; IGST can be chosen. No rate is built in.
  - A CA must check this before going live.

## Last session summary (2026-12-16, Phase 7: Fleet & drivers) — ✅ "PHASE 7 APPROVED"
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
1. Owner: check the totals in `docs/PRICING_EXAMPLES.md`, answer Q-P8-6..9 (or "default"), then write
   **"examples theek hain"**, or say which number is wrong.
2. Claude: turn the confirmed examples into tests, then follow the Phase 8 commit order (ADR-0017 first).
3. Owner: `git push origin main` when convenient (Claude does not push).
4. Owner, optional: `npm run db:seed` on the dev database for the demo fleet (Claude runs it only when asked). It also
   resets the demo logins' password, tagline and brand colour of the demo companies.
5. Optional from the owner: the Bareilly client's real rate card, vehicle categories, name, logo and GST status.

## Open questions
- **Q-P8-6..9:** waiting for the owner, together with the worked-example totals (`docs/PRICING_EXAMPLES.md` §6).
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

### Updating the dev database after new code (e.g. after Phase 7)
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
- The Phase 7 migration (`20261216083321_fleet_drivers`) only adds data:
  - 5 new, empty tables;
  - one new setting column with a default value;
  - the `btree_gist` extension.

  Nothing existing is deleted or changed. It was applied on the owner's PC on 2026-12-16.
- A login page showing "Something went wrong", with an API error such as `column … does not exist`, means a
  migration is missing. Run the steps above.
- Demo fleet (optional): `npm run db:seed`.
  - It adds the demo vehicles and drivers only to a demo company that has no vehicle categories and no drivers yet.
  - It deletes nothing.
  - It sets every demo login's password back to `DevOnly-Taxi-2026!`.
  - It puts the demo companies' tagline and brand colour back to the demo values.

Demo data: `npm run db:seed` (fake data; prints the logins; every demo password is `DevOnly-Taxi-2026!`; also unlocks demo accounts).
Try login, password reset and Super Admin 2-step in Swagger: `docs/LOCAL_SETUP_WINDOWS.md` §8.
Tests: `npm test` (services must be running). Before calling any change done: `npm run check`.
First-time setup on a new PC: `README.md` and `docs/LOCAL_SETUP_WINDOWS.md` (includes `db:setup` / `db:migrate` / `db:seed`).