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
| 7 | Fleet & Driver Management | NOT STARTED | — |
| 8 | Pricing Engine | NOT STARTED | — |
| 9 | Booking System | NOT STARTED | — |
| 10 | Customer Website | NOT STARTED | — |
| 11 | Payments & Notifications | NOT STARTED | — |
| 12 | Reports & Analytics | NOT STARTED | — |
| 13 | Testing & Security Audit | NOT STARTED | — |
| 14 | Production Deployment | NOT STARTED | — |
| 15 | Flutter Mobile Apps | NOT STARTED | — |

## Current state (2026-12-16): Phase 6 approved, Phase 7 plan waiting for the owner's OK
- Phase 6: **"PHASE 6 APPROVED"** by the owner on **2026-12-16**. ADR-0015 is Accepted.
- Phase 7 plan: presented to the owner on 2026-12-16. **No Phase 7 code is written yet.** Start coding only after the
  owner writes "OK, Phase 7 shuru karo", with answers to Q-P7-1..5 (or "default").
- The open questions with their defaults are saved in `docs/BUSINESS_QUESTIONS.md`, section "Phase 7 (Fleet &
  drivers)", and repeated below.

### Phase 7 plan: Fleet & drivers (about 2–3 days)
Sources: SRS FR-FLT-01..06 and FR-DRV-01..05; `04` §5; `05` §3.3; `06` "Fleet", "Drivers" and §11.4; `08` Phase 7.

What gets built (MVP, no file uploads):
1. **Vehicle categories:** name, seats (1–60), AC/Non-AC, description, sort order, active. Category image: Later.
2. **Vehicles:**
   - registration number, unique within the company and stored uppercase without spaces ("up 25 ab-1234" becomes
     "UP25AB1234");
   - category, make/model, seats, AC, fuel type, colour;
   - status ACTIVE / MAINTENANCE / INACTIVE, soft delete;
   - the plan's vehicle limit (`PLAN_LIMIT_REACHED`), checked under a per-company lock like the staff limit.
   - MAINTENANCE and INACTIVE vehicles cannot be assigned from Phase 9.
3. **Vehicle documents:**
   - RC, insurance, permit, fitness and PUC, each with a number, an expiry date and a note;
   - `GET /fleet/expiring?days=30` gives an "expiring soon" list, and the dashboard warns about expired documents.
4. **Drivers:**
   - name, mobile, alternate contact, address, licence number (unique within the company), licence expiry, joining date;
   - status ACTIVE / ON_LEAVE / INACTIVE, soft delete;
   - licence expiry warnings and the plan's driver limit.
5. **Driver leave:**
   - from-date to to-date, whole days in the company's time zone, stored as `tstzrange`;
   - overlapping leave for the same driver is refused by a database exclusion constraint.
   - This needs the PostgreSQL extension `btree_gist`. It is free and marked trusted, and it ships with the local
     PostgreSQL 17.12 (`~/dev/taxi-dev/pgsql`) and the CI image `postgres:17`. The database owner `taxi_migrator` can
     create it in a migration. Phase 9 needs it as well, for preventing booking overlaps.
6. **Driver login (optional):**
   - `POST /drivers/{id}/invite-login` with the `driver` role (method: Q-P7-2);
   - deactivating a driver disables the login and ends all of their sessions at once.
7. **Driver area `/driver`** on the company host, mobile-first:
   - "My trips" (`GET /driver/trips`) stays empty until Phase 9 and is filtered by `driver_id = me`;
   - "My profile" (`GET /driver/me`).
8. **Dashboard and checklist:**
   - tiles for vehicles, drivers, documents expiring soon and expired documents;
   - the setup checklist steps "categories, vehicles, drivers" become real.
9. **Demo data:** Bareilly demo categories, vehicles with UP25 numbers, 3 drivers (one with a login) and some documents
   that are expiring soon or expired.

Security:
- `tenant_id`, composite foreign keys, FORCE RLS and `tenant_isolation` policies on the 5 new tables
  (`vehicle_categories`, `vehicles`, `vehicle_documents`, `drivers`, `driver_unavailability`).
- Isolation tests:
  - T1 for categories, vehicles, documents, drivers and leave: company A asking for B's record by id gets 404;
  - a cross-company foreign key is rejected by the database;
  - a driver gets 403 on staff endpoints;
  - T10 is partly covered here, and fully in Phase 9 once trips exist.
- Permissions: `fleet.read`, `fleet.manage`, `driver.read`, `driver.manage` (Owner and Manager manage, Booking staff
  view), and `driver_portal.access` for drivers.
- Personal data such as licence and address is not written into the audit log as values; only the changed field names
  are logged.

Commit order (tests after every commit, full `npm run check` at the end):
1. ADR-0016 (Phase 7 choices, with the owner's answers)
2. Database migration and shared types
3. Fleet API and tests
4. Drivers, leave, driver login and driver area API, with tests
5. Dashboard tiles and checklist
6. Web screens (`/manage/fleet/...`, `/manage/drivers/...`, `/driver`)
7. Demo data, docs, the full check and a smoke test

Later (not in Phase 7):
- document scans (FR-FLT-07) and automatic expiry reminder emails (FR-FLT-08);
- category images;
- driver earnings (FR-DRV-06);
- SMS-code login (paid SMS).
- The assignment checks (expired insurance, permit or licence warns, Owner/Manager override with a reason, FR-FLT-04)
  come in Phase 9.

### Open questions for Phase 7 (owner to answer; suggested defaults)
- 🟡 **Q-P7-1 What counts towards the limits:**
  - Vehicles: ACTIVE and MAINTENANCE count; INACTIVE and deleted do not, so a car back from the workshop never hits
    the limit.
  - Drivers: ACTIVE and ON_LEAVE count; INACTIVE and deleted do not.
  - Making something active again checks the limit.
- 🟡 **Q-P7-2 Driver login:**
  - Login is optional.
  - *Default:* an invitation email (free, the same flow as staff).
  - Alternative: the mobile number plus a first password set by the office, changed at first login. No email needed,
    about 1 extra day of work.
  - An SMS code needs paid SMS: Later.
- 🟡 **Q-P7-3 Example categories:**
  - *Default:* when the list is empty, a button adds 4 editable examples: Sedan 4, SUV 6, Innova 7, Tempo Traveller 12,
    all AC.
  - Alternative: every new company gets them automatically.
- 🟡 **Q-P7-4 Vehicle documents:**
  - RC, insurance, permit, fitness and PUC, one entry each per vehicle. A renewal changes the expiry date, and the old
    date stays in the audit log.
  - Warning 30 days before expiry. Alternative: each company chooses 7–90 days.
- 🟡 **Q-P7-5 Driver sees the customer's phone** (`09` Q8):
  - *Default:* shown from assignment until the trip is completed.
  - The company can switch to "hidden: the driver calls the office".
  - Saved in Phase 7, applied in Phase 9.
- Optional from the owner: real vehicle categories and models from the Bareilly client. Otherwise demo names are used.

## Last session summary (2026-12-15, Phase 6: Taxi Owner dashboard) — approved ("PHASE 6 APPROVED", 2026-12-16)
Plan accepted by the owner ("OK, Phase 6 shuru karo"):
- Q-P6-4 with additions: **Owner-only** payment details, every change in the audit log, and the Owner chooses
  "UPI only" or "UPI + bank".
- Q-P6-5 with an addition: show the number or **only a call button**, chosen per company.
- Q-P6-1..3 were left as the placeholder text, so the **defaults** were used; the owner confirmed them on 2026-12-16
  ("default theek hai").

Commits: `cb40316` (ADR-0015), `acc8670` (database + shared + settings), `ff88f17` (API: company, staff, roles,
customers), `d13ab12` (website), plus the docs commit.

**What we built** (ADR-0015)
1. **Database:**
   - `customers` (website registrations + phone customers; existing registered customers copied in);
   - `tenant_pages`;
   - `tenant_payment_details`;
   - new `tenant_settings` columns: GSTIN, logo, hero text, driver contact when/how, checklist confirmation;
   - new Owner-only permission `payment_details.manage`;
   - a company may rename only itself.

   All new tables are under RLS with CHECK rules (GSTIN, UPI ID, IFSC, account number, bank fields all-or-none).
2. **Company API** (`/tenant/...`):
   - profile: names and GSTIN, with a real GSTIN check;
   - **logo upload**: content checked, 2 MB, 4000 px, no SVG; stored outside the web root and served only for the
     company of the host (**T16 ✅**);
   - **payment details**: Owner only, not even in a Super Admin support session; audited with the account number
     masked; every Owner gets an email;
   - **policy pages**: original templates, "reviewed by a lawyer" mark;
   - driver-contact settings, setup checklist, dashboard tiles by permission.
3. **Staff & roles:**
   - invite within the plan's staff limit (`PLAN_LIMIT_REACHED`, checked under a lock);
   - role change, deactivate (logged out at once), reactivate, resend invite, force logout;
   - nobody acts on themselves, an Owner or someone with more rights;
   - the Owner switches permissions of Manager / Booking staff / Accountant, never Owner-only ones and never beyond
     the plan.
4. **Customers:**
   - list, search and pages; phone customers with a duplicate-mobile warning;
   - edit (a registered customer's login email stays);
   - Owner-only anonymise.
5. **Website on the company address:**
   - `/login`, `/forgot-password`, `/reset-password`;
   - `/manage` with 12 screens (dashboard + checklist, profile, logo, website & payments, pages, booking settings,
     staff, roles, customers, plan & support access, audit log, my devices);
   - "Not in your plan" for modules outside the plan.
6. **Tests:** new suites owner-company, staff, customers, image parser; the RLS matrix covers the new tables.
7. **Docs:** ADR-0015, BUSINESS_QUESTIONS (Phase 6), LOCAL_SETUP_WINDOWS (Phase 6 update + "Trying the company
   dashboard"), README, 04, 06 §11.5, 07 §8/§18, INTEGRATIONS (call masking, file storage), PHASE4_ISOLATION_PROOF (T16 ✅).

**Verification (2026-12-15):**
- `npm run check` → format ✅, lint ✅, typecheck ✅, build ✅ (29 pages), tests **639/639** ✅ (25 suites; 61 new).
- Real run through the Next.js website proxy (separate ports 4100/3100, **test** database):
  - login, `/auth/me` with modules, and dashboard worked;
  - logo upload through the proxy → 201, served as image/png with the same bytes;
  - the same logo URL on demo2 → 404; SVG → 415;
  - remove → old URL 404;
  - logout → 401.
- Smoke servers and files were removed afterwards.
- One RLS test ("parallel jobs") once failed with a database pool timeout while the PC was busy. It passed on
  re-run: a load effect, not a code error.

**Done on the owner's PC:** `npm run db:migrate` and `npm run db:seed` (dev database: new tables + demo phone customers).
The `npm run dev` that is running still has the **old API code** (new routes answer 404): **restart it** (Ctrl + C,
then `npm run dev`).

## Next step
1. Done by the owner: dashboard tried, 9 commits pushed (`origin/main` = `4863238`), "PHASE 6 APPROVED" (2026-12-16).
2. Owner: answer Q-P7-1..5 (or "default") and write "OK, Phase 7 shuru karo". The plan is in the section above.
3. Owner: `git push origin main` for the local commits made after `4863238` (not pushed by Claude).
4. Owner, if available: the Bareilly client's real name, logo and GST status (09 Q2), and real vehicle categories.
5. After the OK: Claude starts Phase 7 with ADR-0016 (commit order above).

## Open questions
- **Phase 7: Q-P7-1..5** (details and defaults in the Phase 7 section above and in `docs/BUSINESS_QUESTIONS.md`).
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
Open: http://localhost:3000 (website) · **http://admin.localhost:3000 (Super Admin panel)** · http://localhost:4000/api/v1/health · http://localhost:4000/api/docs (Swagger) · http://localhost:8025 (Mailpit inbox).
Two demo companies (Phase 4): http://bareilly.localhost:4000/api/v1/tenant/public-profile · http://demo2.localhost:4000/api/v1/tenant/public-profile

Demo data: `npm run db:seed` (fake data; prints the logins; every demo password is `DevOnly-Taxi-2026!`; also unlocks demo accounts).
Try login, password reset and Super Admin 2-step in Swagger: `docs/LOCAL_SETUP_WINDOWS.md` §8.
Tests: `npm test` (services must be running). Before calling any change done: `npm run check`.
First-time setup on a new PC: `README.md` and `docs/LOCAL_SETUP_WINDOWS.md` (includes `db:setup` / `db:migrate` / `db:seed`).