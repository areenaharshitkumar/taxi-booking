# PROGRESS TRACKER
(Claude: update this at the end of every session.)

| Phase | Name | Status | Approved by owner |
|---|---|---|---|
| 1 | Requirements & Architecture (docs only) | ✅ DONE (9 documents + 10 ADRs) | ✅ "PHASE 1 APPROVED" — 2026-12-12 |
| 2 | Repository & Dev Setup | ✅ DONE | ✅ "PHASE 2 APPROVED" — 2026-12-12 |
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

## Last session summary (2026-12-12, Phase 3: Database & Authentication) — ✅ APPROVED
Plan approved by the owner ("ok", full roadmap scope: CSRF, lockout, email verification, Super Admin TOTP).
Commits: `c1c5a1a` (database), `c183405` (auth), `b52605b` (tests + CI), `6308adf` (docs),
`6d21c09` (Indian mobile rule), `9781a9e` (approval recorded), plus this progress update.

**What we built**
1. **Database** (`prisma/`, ADR-0012):
   - Prisma 7.10.1 schema + first migration: tenants, tenant_domains, modules, permissions, platform_admins,
     recovery codes, users, roles, role_permissions, user_roles, auth_sessions, refresh_tokens, auth_tokens, audit_logs.
   - Composite tenant-safe foreign keys, partial unique indexes, CHECK constraints, catalogue (11 modules, 49 permissions).
   - Two DB roles via `npm run db:setup`: `taxi_migrator` (owns tables) and `taxi_app` (the API: audit log append-only,
     catalogue read-only, no DDL, no migration history). Databases `taxi_dev`, `taxi_test`, `taxi_shadow`.
   - Dev seed (`npm run db:seed`): 2 fake companies (`bareilly`, `demo2`), one user per role, one Super Admin.
     All demo passwords are the fake `DevOnly-Taxi-2026!`.
2. **Authentication** (`apps/api/src/auth`):
   - Tenant users: login, lockout (5 wrong → 15 min), refresh-token rotation with reuse detection, logout / logout-all,
     own sessions list/revoke, register + email verification, resend, forgot/reset password, accept invite, `GET /auth/me`.
     Mobile OTP → `501 NOT_ENABLED` (coming soon).
   - Super Admin: password + mandatory authenticator code (QR setup, 10 recovery codes, replay protection, 8 h hard
     session end), regenerate codes, move to new phone, break-glass command (`docs/RUNBOOK_BREAK_GLASS.md`).
   - Security: argon2id, offline common-password list, httpOnly cookies, CSRF, Redis rate limits, deny-by-default
     `AccessGuard` with permissions, token/tenant match (404), request ids, documented error format, audit log for
     every auth event, `GET /health/ready`.
   - Validation: Indian mobile = 10 digits starting 6, 7, 8 or 9 (also with +91), else rejected; foreign numbers need `+`.
3. **Tests:** 428 (unit, database-as-app-role, API, authorization matrix 6 roles × 49 permissions, Super Admin 2-step,
   mobile rule). They use `taxi_test` and Redis DB 1 only, never the demo data.
4. **CI:** PostgreSQL 17 + Redis 7 containers, per-run random passwords, `db:setup`, migration drift check.
5. **Docs:** ADR-0012 (accepted), `ASSET_LICENSES.md`, `RUNBOOK_BREAK_GLASS.md`, `LOCAL_SETUP_WINDOWS.md` §6 (database)
   and §8 (trying the login), README, INTEGRATIONS, BUSINESS_QUESTIONS D3. `npm run doctor` now logs in to PostgreSQL.

**Verification (2026-12-12):** `npm run check` → format ✅, lint ✅, typecheck ✅, build ✅, tests **428/428** ✅.
`npm audit --omit=dev` → 0 vulnerabilities (`effect` pinned to ^3.22.6 inside the Prisma CLI).

**Owner decisions this session**
- Phase 3 scope = full roadmap scope.
- OK to install the npm packages and to create the local databases/roles.
- Q-P3-1 (default role bundles), Q-P3-2 (unverified customers may log in and book), Q-P3-3 (mobile format): approved.
- New rule: Indian mobile must be 10 digits starting 6–9.
- **"PHASE 3 APPROVED"** (2026-12-12).

**GitHub:** commits up to `6d21c09` were pushed by the owner. The approval commit and this progress update are not
pushed yet (Claude's push is blocked by a permission check, so the owner pushes). CI result of the pushed commits:
not yet confirmed (the `gh` tool is not installed here); the owner checks it on GitHub → Actions.

## Next step
1. Owner: `git push origin main`, then confirm all 3 CI jobs are green (checks, dependency audit, secret scan).
   The secret scan is the first run with the common-password list (allow-listed in `.gitleaks.toml`).
2. **Phase 4: Multi-Tenant Foundation.** Claude presents the plan first and waits for the owner's OK:
   RLS policies on all tenant tables, per-request tenant context in Prisma, strict host resolution with `*.localhost`,
   tenant settings and feature flags, isolation test matrix T1–T20 (`07` §17).

## Open questions
- None blocking Phase 4.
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

Demo data: `npm run db:seed` (fake data; prints the logins; every demo password is `DevOnly-Taxi-2026!`; also unlocks demo accounts).
Try login, password reset and Super Admin 2-step in Swagger: `docs/LOCAL_SETUP_WINDOWS.md` §8.
Tests: `npm test` (services must be running). Before calling any change done: `npm run check`.
First-time setup on a new PC: `README.md` and `docs/LOCAL_SETUP_WINDOWS.md` (includes `db:setup` / `db:migrate` / `db:seed`).