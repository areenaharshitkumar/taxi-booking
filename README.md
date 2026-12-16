# TaxiPlatform

Multi-tenant taxi booking SaaS (working name). First customer: a taxi business in Bareilly, Uttar Pradesh.
Requirements and architecture: see [`docs/`](docs/) (start with `docs/01-PRD.md` and `docs/08-ROADMAP.md`).
Progress: [`docs/PROGRESS.md`](docs/PROGRESS.md).

> Status: **Phase 8 - pricing engine** (prices per category and trip type, route table, GST settings, staff fare
> calculator). Phases 1–7 are approved. Bookings come in Phase 9.
> The demo prices are **placeholders, not real prices**.

---

## Quick start (step by step, for beginners)

You need Windows, the VS Code editor, and about 30 minutes the first time.

1. **Open the project.** In VS Code: File → Open Folder → choose the `taxi-saas-kit` folder.
   Then Terminal → New Terminal.
2. **Install the local tools** (database, job queue, fake email inbox) by following
   [`docs/LOCAL_SETUP_WINDOWS.md`](docs/LOCAL_SETUP_WINDOWS.md). No Docker, no cloud, no paid services.
3. **Install the project libraries** (into this folder only, no admin needed):
   ```powershell
   npm install
   ```
4. **Create your local settings file** `.env` (passwords are generated for you and never shown):
   ```powershell
   npm run setup:env
   ```
5. **Create the database and fake demo data** (see `docs/LOCAL_SETUP_WINDOWS.md` §6):
   ```powershell
   npm run db:setup
   npm run db:migrate
   npm run db:seed
   ```
   Every demo account uses the fake password `DevOnly-Taxi-2026!`.
6. **Check that everything is ready:**
   ```powershell
   npm run doctor
   ```
   Every line should say `OK`.
7. **Start the app:**
   ```powershell
   npm run dev
   ```
   Wait until you see `API running`, `Worker running` and `Ready`. Stop with `Ctrl + C`.
8. **Open in your browser:**
   - Website: http://localhost:3000, which should show **API status: Online**
   - API health check: http://localhost:4000/api/v1/health
   - API documentation (Swagger): http://localhost:4000/api/docs
   - The two demo companies' public data (Phase 4): http://bareilly.localhost:4000/api/v1/tenant/public-profile
     and http://demo2.localhost:4000/api/v1/tenant/public-profile
   - **Super Admin panel (Phase 5): http://admin.localhost:3000** (`superadmin@taxiplatform.test`, 2-step login)
   - **Company dashboard (Phase 6): http://bareilly.localhost:3000/login** (`owner@demo-bareilly.test`; every demo
     password is `DevOnly-Taxi-2026!`). Phase 7 adds vehicles, drivers and expiring documents there; Phase 8 adds
     Prices, Route table, GST settings and the Fare calculator.
   - **Driver area (Phase 7):** the same login page with `driver@demo-bareilly.test` opens `/driver`

**Already set up before Phase 4?** Run once: `npm run setup:env`, `npm run db:setup`, `npm run db:migrate`,
`npm run db:seed` (details: `docs/LOCAL_SETUP_WINDOWS.md` §7).
**Already set up before Phase 5?** Run once: `npm install`, `npm run db:migrate`, `npm run db:seed`.
**Already set up before Phase 6?** Run once: `npm run db:migrate`, `npm run db:seed`.
**Already set up before Phase 7?** Run once: `npm run db:migrate`, `npm run db:seed`.
**Already set up before Phase 8?** Run once: `npm run db:migrate`, `npm run db:seed` (details:
`docs/LOCAL_SETUP_WINDOWS.md`, "Updating an existing setup to Phase 8").

---

## Useful commands

| Command | What it does |
|---|---|
| `npm run dev` | Start API (port 4000), background worker and website (port 3000) together |
| `npm run dev:api` / `npm run dev:worker` / `npm run dev:web` | Start only one of them |
| `npm run doctor` | Check Node, `.env`, PostgreSQL, Redis/Memurai and Mailpit |
| `npm run services:start` / `services:stop` / `services:status` | Start/stop services installed from zip files (Plan B) |
| `npm run db:setup` | Create the database users and databases (local, safe to repeat) |
| `npm run db:migrate` | Apply database migrations to `taxi_dev` |
| `npm run db:seed` | Fill `taxi_dev` with FAKE demo data (2 companies, every role) |
| `npm run db:status` | Show which migrations are applied |
| `npm run db:migrate:new -- --name <what>` | Create a new migration from schema changes (developers) |
| `npm run admin:break-glass -- --email <x> --confirm` | Emergency reset of a Super Admin's 2-step login (`docs/RUNBOOK_BREAK_GLASS.md`) |
| `npm run check` | Everything CI runs: format check, lint, typecheck, build, tests |
| `npm run lint` | Code-quality rules (ESLint) |
| `npm run typecheck` | TypeScript type checks |
| `npm run build` | Production build of all parts |
| `npm test` | Automated tests (needs PostgreSQL + Redis running; uses `taxi_test`) |
| `npm run format` | Auto-format the code (Prettier) |

---

## Project structure

```
apps/
  api/          NestJS backend (REST API under /api/v1, Swagger at /api/docs) + background worker (src/worker.ts)
  web/          Next.js website: Super Admin panel (admin.localhost), company dashboard (<company>.localhost/manage),
                driver area (<company>.localhost/driver), customer website (Phase 10)
packages/
  shared/       Types and constants shared by API and website (error codes, permissions, roles)
prisma/         Database schema and migrations (Prisma)
scripts/        Helper scripts: dev, doctor, services, setup-env, db-setup
docs/           Requirements, architecture, decisions (ADRs), setup guide, progress
.github/        CI (GitHub Actions) and Dependabot
```

## Rules that always apply

- **Never commit `.env`** or any password/key. Only `.env.example` (placeholders) is committed.
- Paid/external services (SMS, WhatsApp, payments, maps, cloud) stay **disabled** until the owner enables them.
  See `docs/INTEGRATIONS.md`.
- Every change must pass `npm run check` before it is considered done.
