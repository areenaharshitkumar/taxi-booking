# PROGRESS TRACKER
(Claude: update this at the end of every session.)

| Phase | Name | Status | Approved by owner |
|---|---|---|---|
| 1 | Requirements & Architecture (docs only) | ✅ DONE (9 documents + 10 ADRs) | ✅ "PHASE 1 APPROVED" — 2026-12-12 |
| 2 | Repository & Dev Setup | ✅ DONE | ✅ "PHASE 2 APPROVED" — 2026-12-12 |
| 3 | Database & Authentication | ✅ DONE (428 tests) | ✅ "PHASE 3 APPROVED" — 2026-12-12 |
| 4 | Multi-Tenant Foundation | ✅ DONE (509 tests, isolation proof) | ✅ "PHASE 4 APPROVED" — 2026-12-13 |
| 5 | Super Admin | ✅ DONE (578 tests, admin panel) | ✅ "PHASE 5 APPROVED" — 2026-12-14 |
| 6 | Taxi Owner Dashboard | ✅ DONE (639 tests; waiting for owner review) | — |
| 7 | Fleet & Driver Management | NOT STARTED | — |
| 8 | Pricing Engine | NOT STARTED | — |
| 9 | Booking System | NOT STARTED | — |
| 10 | Customer Website | NOT STARTED | — |
| 11 | Payments & Notifications | NOT STARTED | — |
| 12 | Reports & Analytics | NOT STARTED | — |
| 13 | Testing & Security Audit | NOT STARTED | — |
| 14 | Production Deployment | NOT STARTED | — |
| 15 | Flutter Mobile Apps | NOT STARTED | — |

## Last session summary (2026-12-15, Phase 6: Taxi Owner dashboard) — waiting for owner review
Plan accepted by the owner ("OK, Phase 6 shuru karo"):
- Q-P6-4 with additions: **Owner-only** payment details, every change in the audit log, and the Owner chooses
  "UPI only" or "UPI + bank".
- Q-P6-5 with an addition: show the number or **only a call button**, chosen per company.
- Q-P6-1..3 were left as the placeholder text, so the **defaults** were used and are marked 🟡 in BUSINESS_QUESTIONS
  (please confirm).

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
1. Owner: restart `npm run dev`, then try the company dashboard: `docs/LOCAL_SETUP_WINDOWS.md` §8 "Trying the company
   dashboard" (http://bareilly.localhost:3000/login).
2. Owner: confirm Q-P6-1..3 (defaults used) and, if available, the Bareilly client's real name, logo and GST status
   (09 Q2).
3. Owner: `git push origin main`, then check the 3 CI jobs on GitHub → Actions.
4. After "PHASE 6 APPROVED": **Phase 7: Fleet & drivers** (plan first).

## Open questions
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