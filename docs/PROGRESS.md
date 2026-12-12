# PROGRESS TRACKER
(Claude: update this at the end of every session.)

| Phase | Name | Status | Approved by owner |
|---|---|---|---|
| 1 | Requirements & Architecture (docs only) | ✅ DONE (9 documents + 10 ADRs) | ✅ "PHASE 1 APPROVED" — 2026-12-12 |
| 2 | Repository & Dev Setup | ✅ DONE (GitHub push pending) | ✅ "PHASE 2 APPROVED" — 2026-12-12 |
| 3 | Database & Authentication | NOT STARTED | — |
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

## Last session summary (2026-12-12, Phase 2)
Plan approved by the owner ("ok"), then built step by step, one commit per step:

1. **Repository root fixed:** `.git` moved from `taxi-booking-SaaS/` into `taxi-saas-kit/` (history kept, verified with `git fsck`); branch renamed `master` → `main`; `.gitattributes` (LF line endings). `README_START_HERE.md`: Docker step replaced with native services, outdated `git init` step removed.
2. **Monorepo skeleton** (npm workspaces): `apps/api` (NestJS 12), `apps/web` (Next.js 16 + Tailwind 4), `packages/shared`. Strict TypeScript 6.0, ESLint 9, Prettier.
   - API: startup config validation (zod; refuses to start on bad config, never prints secrets), helmet, CORS allowlist, `GET /api/v1/health`, Swagger at `/api/docs` (dev only, refused in production), binds to 127.0.0.1.
   - Website: placeholder page showing live "API status"; UI text in `src/messages/en.ts` (i18n-ready); design tokens as CSS variables.
   - 11 automated tests (config validation + health/Swagger API tests).
3. **CI** (`.github/workflows/ci.yml`): format, lint, typecheck, build, test; `npm audit` (blocks high/critical in production deps); gitleaks secret scan; Dependabot. **Not run yet** (needs the GitHub push).
4. **Docs & scripts:** `docs/LOCAL_SETUP_WINDOWS.md` (Plan A installer / Plan B no-admin for every service), `README.md`, `ADR-0011` (tooling decisions + dependency list). Scripts: `doctor`, `dev`, `setup:env`, `services:init/start/stop/status`.
5. **Local services installed with the owner's OK — Plan B (no admin), in `C:\Users\harshit.kumar\dev\taxi-dev\`:**
   - Mailpit 1.35.0 (checksum verified) — test email received in the inbox.
   - Redis 8.12.2 community Windows build (checksum verified), password required, `noeviction`.
   - PostgreSQL 17.12 EDB binaries (valid EnterpriseDB signature), `scram-sha-256`, superuser password generated into `.env`.
   - All four ports (5432, 6379, 1025, 8025) verified listening on **127.0.0.1 only**; wrong/no password rejected.

Verification results (2026-12-12): `npm run check` → format ✅, lint ✅, typecheck ✅, build ✅, tests 11/11 ✅. `npm run doctor` → all 5 OK. `npm run dev` → API 200, website 200, CORS OK.

Owner decisions this session:
- Plan B (no admin, zip installs) for all services.
- Postgres superuser password: randomly generated, stored only in the local `.env`.

Later the same day: `suppressHydrationWarning` added on `<html>` in the root layout (browser extensions such as Scribe add attributes there). Owner then wrote **"PHASE 2 APPROVED"** (2026-12-12).

**GitHub (2026-12-12):** private repo `https://github.com/areenaharshitkumar/taxi-booking` (remote `origin`). Before the first push, with the owner's OK: repo-local git identity set to `Harshit Kumar <areenaharshitkumar@gmail.com>` (global config untouched); the 8 unpushed commits had their author/committer rewritten from the office email (backup branch `backup/before-email-rewrite` kept locally; trees and dates verified identical). Pre-push checks: no `.env`, no real local password, no key/token pattern anywhere in history. `main` pushed; **first CI run on `main`: all 3 jobs passed** (checks, dependency audit, gitleaks).

Dependabot opened 2 PRs right away: `typescript` 7.0.2 (CI fails: TS 7 not supported by the toolchain yet, see ADR-0011) and `@types/node` 26 (we target Node 24). Owner decision: both PRs closed, Dependabot now ignores major updates of `typescript` and `@types/node` (minor/patch and security updates still come). Local backup branch and filter-branch backup refs deleted after the green CI run.

## Next step
1. **Phase 3 (Database & Authentication)** starts with a plan in a new session: Prisma, the two DB roles (`taxi_migrator`, `taxi_app`), first migrations, auth.

## Open questions
- `docs/09-RISKS-ASSUMPTIONS.md` §3 (Q1–Q12). None blocks Phase 3.
- `docs/BUSINESS_QUESTIONS.md`: audit-log retention pending CA.

## Notes / known items
- **Git identity (owner rule, 2026-12-12):** new commits use the repo-local identity `Harshit Kumar <37984363+areenaharshitkumar@users.noreply.github.com>` (GitHub noreply; set with `git config --local`, global config untouched). Commits pushed up to `7af55ef` carry `areenaharshitkumar@gmail.com` and must **not** be rewritten. **If the repo is ever to be made public, first present a plan to rewrite that history email to the noreply address, and wait for the owner's OK.**
- `npm audit` shows moderate issues only in **development tools** (Jest's `glob`/`minimatch`); production dependencies: 0 vulnerabilities.
- ESLint stays on 9.x until the Next.js lint plugins support ESLint 10 (Dependabot holds that major back).
- Nest CLI prints an engine warning on Node 24.14 (wants 24.15+). Harmless; update Node to the latest 24.x when convenient (Node installer needs admin; otherwise ignore).
- Next.js `AGENTS.md` auto-generation is turned off in `apps/web/next.config.ts`.
- Plan B services do **not** start with Windows: run `npm run services:start` after every PC restart.
- Claude Code should now be started from the `taxi-saas-kit` folder (so `CLAUDE.md` loads automatically).

## How to run the project
Open the `taxi-saas-kit` folder in VS Code → Terminal → New Terminal, then:
```powershell
npm run services:start   # start PostgreSQL, Redis, Mailpit (needed after every PC restart)
npm run doctor           # every line must say OK
npm run dev              # API + website; stop with Ctrl + C
```
Open: http://localhost:3000 (website) · http://localhost:4000/api/v1/health · http://localhost:4000/api/docs (Swagger) · http://localhost:8025 (Mailpit inbox).

Before calling any change done: `npm run check`.
First-time setup on a new PC: `README.md` and `docs/LOCAL_SETUP_WINDOWS.md`.
