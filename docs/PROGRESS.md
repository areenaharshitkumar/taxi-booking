# PROGRESS TRACKER
(Claude: update this at the end of every session.)

| Phase | Name | Status | Approved by owner |
|---|---|---|---|
| 1 | Requirements & Architecture (docs only) | ✅ DONE (9 documents + 10 ADRs) | ✅ "PHASE 1 APPROVED" — 2026-12-12 |
| 2 | Repository & Dev Setup | ✅ DONE (GitHub push pending) | ✅ "PHASE 2 APPROVED" — 2026-12-12 |
| 3 | Database & Authentication | ✅ DONE (428 tests) | ✅ "PHASE 3 APPROVED" — 2026-12-12 |
| 4 | Multi-Tenant Foundation | NOT STARTED | — |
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

## Last session summary (2026-12-12, Phase 3: Database & Authentication)
Plan approved by the owner ("ok", including the full roadmap scope: CSRF, lockout, email verification, Super Admin TOTP).
Built step by step (commits `c1c5a1a`, `c183405`, `b52605b`, plus docs):

1. **Database** (`prisma/`, ADR-0012):
   - Prisma 7.10.1 schema + first migration: tenants, tenant_domains, modules, permissions, platform_admins,
     recovery codes, users, roles, role_permissions, user_roles, auth_sessions, refresh_tokens, auth_tokens, audit_logs.
   - Composite tenant-safe foreign keys, partial unique indexes, CHECK constraints, catalogue rows (11 modules, 49 permissions).
   - Two DB roles via `npm run db:setup`: `taxi_migrator` (owns tables) and `taxi_app` (the API; audit log append-only,
     catalogue read-only, no DDL, no migration history). Databases `taxi_dev`, `taxi_test`, `taxi_shadow`.
   - Dev seed (`npm run db:seed`): 2 fake companies (`bareilly`, `demo2`), one user per role, a Super Admin.
     All demo passwords are the fake `DevOnly-Taxi-2026!`.
2. **Authentication** (`apps/api/src/auth`):
   - Tenant users: login, lockout (5 → 15 min), refresh rotation with reuse detection, logout / logout-all,
     own sessions list/revoke, register + email verification, resend, forgot/reset password, accept invite,
     `GET /auth/me`. OTP login → `501 NOT_ENABLED` (coming soon).
   - Super Admin: password + mandatory TOTP (QR setup, 10 recovery codes, replay protection, 8 h hard session end),
     regenerate codes, reset to new phone, break-glass command (`docs/RUNBOOK_BREAK_GLASS.md`).
   - Security: argon2id, offline common-password list, httpOnly cookies, CSRF double-submit, Redis rate limits,
     deny-by-default `AccessGuard` with permissions, tenant/token match (404), request ids, documented error format,
     audit log for every auth event, `GET /health/ready`.
3. **Tests:** 407 tests (unit, database-as-app-role, API, authorization matrix 6 roles × 49 permissions,
   Super Admin 2-step). They use `taxi_test` and Redis DB 1 only.
4. **CI:** PostgreSQL 17 + Redis 7 containers, per-run random passwords, `db:setup`, migration drift check.
5. **Docs:** ADR-0012, `ASSET_LICENSES.md` (new), `RUNBOOK_BREAK_GLASS.md` (new), `LOCAL_SETUP_WINDOWS.md` §6
   (database) + "trying the login", README, INTEGRATIONS, BUSINESS_QUESTIONS (Q-P3-1..3). `npm run doctor` now logs
   in to PostgreSQL as `taxi_app`.

Verification (2026-12-12): `npm run check` → format ✅, lint ✅, typecheck ✅, build ✅, tests **407/407** ✅.
`npm audit --omit=dev` → 0 vulnerabilities (after pinning `effect` ^3.22.6 inside the Prisma CLI).

Owner decisions this session:
- Phase 3 scope = full roadmap scope (incl. CSRF, lockout, email verification, Super Admin TOTP).
- Q-P3-1/2/3 defaults approved. Added rule: Indian mobile = 10 digits starting 6, 7, 8 or 9, otherwise rejected
  (also with +91). Built and tested (`mobileField`, BUSINESS_QUESTIONS D3).
- Owner wrote **"PHASE 3 APPROVED"** (2026-12-12).
- OK to install the npm packages and to create the local databases/roles.

## Next step
1. Owner pushes to GitHub (`git push origin main`; the push from Claude was blocked by a permission check), checks CI,
   and tests Phase 3 (`LOCAL_SETUP_WINDOWS.md` §8).
2. **Phase 4** (starts with a plan, waiting for the owner's OK) (Multi-Tenant Foundation): RLS policies, Prisma tenant context, strict host
   resolution with `*.localhost`, tenant settings/feature flags, isolation test matrix T1–T20.

## Open questions
- `docs/09-RISKS-ASSUMPTIONS.md` §3 (Q1–Q12). None blocks Phase 4.
- Audit-log retention pending CA.
## Notes / known items
- **Git identity (owner rule, 2026-12-12):** new commits use the repo-local identity `Harshit Kumar <37984363+areenaharshitkumar@users.noreply.github.com>` (GitHub noreply; set with `git config --local`, global config untouched). Commits pushed up to `7af55ef` carry `areenaharshitkumar@gmail.com` and must **not** be rewritten. **If the repo is ever to be made public, first present a plan to rewrite that history email to the noreply address, and wait for the owner's OK.**
- `npm audit` shows moderate issues only in **development tools** (Jest's `glob`/`minimatch`); production dependencies: 0 vulnerabilities.
- ESLint stays on 9.x until the Next.js lint plugins support ESLint 10 (Dependabot holds that major back).
- Nest CLI prints an engine warning on Node 24.14 (wants 24.15+). Harmless; update Node to the latest 24.x when convenient (Node installer needs admin; otherwise ignore).
- Next.js `AGENTS.md` auto-generation is turned off in `apps/web/next.config.ts`.
- Plan B services do **not** start with Windows: run `npm run services:start` after every PC restart.
- Claude Code should now be started from the `taxi-saas-kit` folder (so `CLAUDE.md` loads automatically).
- `npm test` needs PostgreSQL and Redis running (`npm run services:start`). Tests only use `taxi_test` and Redis DB 1.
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

Before calling any change done: `npm run check`.
First-time setup on a new PC: `README.md` and `docs/LOCAL_SETUP_WINDOWS.md` (includes `db:setup` / `db:migrate` / `db:seed`).
Demo logins: `npm run db:seed` prints them; every demo password is the fake `DevOnly-Taxi-2026!`.
