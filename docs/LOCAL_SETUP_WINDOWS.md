# Local Setup on Windows (no Docker)

This guide sets up everything needed to run TaxiPlatform **on your own Windows PC**.
Docker is not used (it cannot run on this PC, see `docs/decisions/ADR-0009-native-windows-dev-no-docker.md`).

- Everything runs on **localhost (127.0.0.1) only**. Nothing is reachable from the internet.
- **No cloud accounts, no API keys, no paid services.**
- Every service has a **Plan A** (normal installer, needs administrator rights) and a
  **Plan B** (zip file in your user folder, **no administrator rights needed**).
- After each step there is a **check** command. Do not continue until the check says `OK`.

> Tip: run all commands in the **VS Code terminal** (Terminal → New Terminal), opened in the
> `taxi-saas-kit` folder. The terminal is PowerShell.

---

## 0. What you will have at the end

| Tool | What it is for | Port (localhost only) |
|---|---|---|
| Node.js 24 LTS | Runs the API and the website | - |
| Git | Saves versions of the code | - |
| PostgreSQL 17 | The database (used from Phase 3) | 5432 |
| Memurai Developer **or** Redis | Background job queue for BullMQ (used in later phases) | 6379 |
| Mailpit | A fake email inbox: the app "sends" emails here, nothing really goes out | 1025 (SMTP), 8025 (inbox page) |
| API (NestJS) | The backend | 4000 |
| Website (Next.js) | The frontend | 3000 |

Plan B services all live in one folder: **`C:\Users\<you>\dev\taxi-dev`** (called "services folder" below).

---

## 1. Node.js and Git

Both are already installed on this PC (Node.js 24.14, Git 2.37).

**Check:**
```powershell
node -v      # must show v24.x
npm -v       # must show 11.x
git --version
```

*Optional later:* update Node.js to the newest 24.x (some tools ask for 24.15+; this only shows a warning today).

---

## 2. Project dependencies and the `.env` file

```powershell
npm install          # downloads the libraries into the project folder (node_modules). No admin needed.
npm run setup:env    # creates .env from .env.example with random local passwords (not shown)
```

`.env` holds your local settings and passwords. It is **git-ignored**: never paste it in chat,
never upload it anywhere.

**Check:**
```powershell
npm run doctor -- node env
```

---

## 3. Mailpit (fake email inbox)

Mailpit is a single program. There is no installer, so **Plan B is the only plan** (no admin needed).

1. Download **`mailpit-windows-amd64.zip`** from the official releases page:
   https://github.com/axllent/mailpit/releases/latest
2. Create the folder `C:\Users\<you>\dev\taxi-dev\mailpit` and extract `mailpit.exe` into it.
3. Start it:
   ```powershell
   npm run services:start -- mailpit
   ```
4. If Windows Firewall asks for network access, click **Cancel** (it only needs localhost).

**Check:**
```powershell
npm run doctor -- mailpit
```
Then open http://localhost:8025 in your browser: you should see an empty inbox.

---

## 4. PostgreSQL 17 (database)

### Plan A: installer (needs administrator)

1. Download the Windows x86-64 installer for **PostgreSQL 17** from the official PostgreSQL download page
   (https://www.postgresql.org/download/windows/ → "Download the installer", made by EDB).
2. Run it. When asked:
   - Components: **PostgreSQL Server** and **Command Line Tools** (pgAdmin optional, **Stack Builder: untick**).
   - Password for the `postgres` superuser: choose a strong one and save it in a password manager.
     Do **not** put it in chat.
   - Port: **5432**. Locale: default.
3. **Make it localhost-only** (the installer listens on all network cards by default):
   - Open Notepad **as administrator**, open `C:\Program Files\PostgreSQL\17\data\postgresql.conf`.
   - Find the line `listen_addresses = '*'` and change it to `listen_addresses = 'localhost'`. Save.
   - Press `Win + R`, type `services.msc`, find **postgresql-x64-17**, right-click → **Restart**.

PostgreSQL now starts automatically with Windows.

**Check:**
```powershell
npm run doctor -- postgres
& "C:\Program Files\PostgreSQL\17\bin\psql.exe" -h 127.0.0.1 -U postgres -c "select version();"
```
(The second command asks for the `postgres` password.)

### Plan B: zip, no administrator

1. Download the **binaries zip** for PostgreSQL 17 (Windows x86-64) from EDB:
   https://www.enterprisedb.com/download-postgresql-binaries (about 370 MB).
2. Extract it into the services folder, so that this file exists:
   `C:\Users\<you>\dev\taxi-dev\pgsql\bin\pg_ctl.exe`
3. Create the database folder (one time only). The `postgres` superuser gets the random password
   from `POSTGRES_SUPERUSER_PASSWORD` in your `.env` (you never need to type it):
   ```powershell
   npm run setup:env                      # adds POSTGRES_SUPERUSER_PASSWORD to an older .env, if missing
   npm run services:init -- postgres
   ```
4. Start it (localhost only is enforced by the script):
   ```powershell
   npm run services:start -- postgres
   ```

Plan B PostgreSQL does **not** start automatically with Windows: run `npm run services:start` after each restart.

**Check:**
```powershell
npm run doctor -- postgres
& "$env:USERPROFILE\dev\taxi-dev\pgsql\bin\psql.exe" -h 127.0.0.1 -U postgres -c "select version();"
```

> The application's own database users (`taxi_app`, `taxi_migrator`) and the `taxi_dev` database are
> created in **Phase 3**, with your OK.

---

## 5. Redis-compatible server (for BullMQ background jobs)

BullMQ needs Redis 6.2 or newer. Either option works; the app does not care which one runs.

### Plan A: Memurai Developer (installer, needs administrator)

Memurai is a Redis-compatible server made for Windows. The **Developer** edition is free for
development and testing only (never used in production, see ADR-0009).

1. Download **Memurai Developer** from https://www.memurai.com/ (Download → Developer edition).
2. Run the installer with the default options (port **6379**). It installs a Windows service.
3. Set the password from your `.env`:
   - Open `.env` in VS Code and copy the password part of `REDIS_URL` (the text between `redis://:` and `@`).
   - Open Notepad **as administrator**, open `C:\Program Files\Memurai\memurai.conf`.
   - Make sure these lines exist (add them at the end if needed):
     ```
     bind 127.0.0.1
     requirepass <the password you copied>
     maxmemory-policy noeviction
     ```
   - `services.msc` → **Memurai** → right-click → **Restart**.

### Plan B: Redis for Windows (zip, no administrator)

Redis itself does not publish Windows builds. This uses the open-source community build
from https://github.com/redis-windows/redis-windows (local development only).

1. Download **`Redis-<version>-Windows-x64-msys2.zip`** (the one **without** "with-Service") from
   https://github.com/redis-windows/redis-windows/releases/latest
2. Extract it into `C:\Users\<you>\dev\taxi-dev\redis`, so that `redis-server.exe` is inside that folder
   (or one folder deeper).
3. Start it. The script writes a localhost-only config with the password from `.env`:
   ```powershell
   npm run services:start -- redis
   ```

**Check (both plans):**
```powershell
npm run doctor -- redis
```
It must say `OK` and show a Redis version of 6.2 or higher.

---

## 6. Database: roles, tables and demo data (once)

PostgreSQL must be running. These three commands only touch the databases on your own PC.

```powershell
npm run db:setup     # creates the users taxi_migrator, taxi_app, taxi_platform and the databases taxi_dev, taxi_test, taxi_shadow
npm run db:migrate   # creates/updates the tables in taxi_dev
npm run db:seed      # FAKE demo data: 2 taxi companies, one user per role, a Super Admin
```

- `db:setup` uses the passwords already in `.env` (never printed). Running it again is safe.
- The three database users (ADR-0013): `taxi_migrator` owns the tables (migrations, demo seed), `taxi_app` is what the
  API uses for company data (Row Level Security: it only ever sees ONE company at a time), `taxi_platform` is what the
  API uses to find a company from the web address and for the Super Admin login. The names are fixed.
- `db:seed` prints the demo logins. **Every demo account uses the fake password `DevOnly-Taxi-2026!`.**
  Running it again resets the demo passwords and unlocks the demo accounts.
- The automated tests use `taxi_test` and Redis database 1, so they never touch your demo data.

---

## 7. Final check

```powershell
npm run doctor
```
All lines must say `OK`. The `postgres` line logs in as `taxi_app` **and** `taxi_platform` and checks that all
migrations were applied.

### Updating an existing setup to Phase 4 (once)
If your PC was set up before Phase 4 (2026-12-13), run these once, in this order:
```powershell
npm run setup:env    # adds PLATFORM_DATABASE_URL and API_HOSTS to .env (existing values are not changed)
npm run db:setup     # creates the new database user taxi_platform
npm run db:migrate   # adds Row Level Security, tenant settings and feature switches
npm run db:seed      # refreshes the demo data (demo taglines and colours)
npm run doctor       # every line must say OK
```

### Updating an existing setup to Phase 5 (once)
Phase 5 (2026-12-13) adds one package (BullMQ, for background jobs) and new tables. Run once, in this order:
```powershell
npm install          # installs BullMQ (free, MIT licence)
npm run db:migrate   # plans, subscriptions, payments, support sessions, platform settings
npm run db:seed      # placeholder plans Basic / Pro / Lite; bareilly on Pro, demo2 on Lite (30-day trials)
npm run doctor       # every line must say OK
```
If `npm run dev` was already running, stop it (`Ctrl + C`) and start it again: it now starts three parts.

### Updating an existing setup to Phase 6 (once)
Phase 6 (2026-12-15) adds new tables (customers, policy pages, payment details) and settings. No new package.
```powershell
npm run db:migrate   # customers, policy pages, payment details, logo and driver-contact settings
npm run db:seed      # refreshes the demo data (adds two demo phone customers per company)
npm run doctor       # every line must say OK
```
Restart `npm run dev` afterwards. Uploaded logos are saved in the `storage` folder inside the project (git ignores it;
`FILE_STORAGE_DIR` in `.env` can point elsewhere).

### Updating an existing setup to Phase 7 (once)
Phase 7 (2026-12-16) adds vehicles, drivers and leave. No new package and nothing to install: the database feature it
needs (`btree_gist`) is part of PostgreSQL and is switched on by the migration.
```powershell
npm run db:migrate   # vehicle categories, vehicles, documents, drivers, leave; the driver-phone setting
npm run db:seed      # adds a demo fleet to each demo company (only if it has no vehicle categories and no drivers yet)
npm run doctor       # every line must say OK
```
Restart `npm run dev` afterwards (Ctrl + C, then `npm run dev`).
- `db:migrate` (`prisma migrate deploy`) only adds the missing migration. Your existing data stays as it is.
- Do **not** use `npx prisma migrate dev` or `migrate reset` on the dev database: they can delete it.
- `db:seed` deletes nothing. It does set the demo logins' password back to `DevOnly-Taxi-2026!`, and the demo
  companies' tagline and brand colour back to the demo values.
- "Something went wrong" on the login page, with `column … does not exist` in the API window, means the migration
  has not been applied yet.

### Updating an existing setup to Phase 8 (once)
Phase 8 (2026-12-16) adds prices, the route table and GST settings. No new package and nothing to install.
```powershell
npm run services:start      # PostgreSQL must be running
npx prisma migrate status   # read-only: lists the migrations not yet applied
npm run db:migrate          # adds 6 new, empty tables; nothing existing is changed or deleted
npx prisma migrate status   # must now say "Database schema is up to date!"
npm run db:seed             # demo fleet (if still missing) and demo prices + 3 demo routes (only if none exist yet)
npm run doctor              # every line must say OK
```
Restart `npm run dev` afterwards (Ctrl + C, then `npm run dev`).
- The demo prices are **placeholders, not real prices** (`docs/PRICING_EXAMPLES.md`). Each company changes them in
  *Prices*. The demo routes are approximate.
- `db:seed` deletes nothing, and adds demo prices only to a demo company that has no prices and no routes yet.
- Do **not** use `npx prisma migrate dev` or `migrate reset` on the dev database: they can delete it.

---

## 8. Daily use

```powershell
npm run services:start   # Plan B services only (Plan A services start with Windows)
npm run dev              # starts the API, the background worker and the website together; stop with Ctrl + C
npm run services:stop    # optional, at the end of the day
```

Open:
- Website: http://localhost:3000 (should show **API status: Online**)
- API health: http://localhost:4000/api/v1/health
- API documentation (Swagger): http://localhost:4000/api/docs
- Email inbox (Mailpit): http://localhost:8025
- **Super Admin panel (Phase 5): http://admin.localhost:3000**
- **Company dashboard (Phase 6): http://bareilly.localhost:3000/login** (and http://demo2.localhost:3000/login)
- **Driver area (Phase 7): http://bareilly.localhost:3000/login** as `driver@demo-bareilly.test` → opens `/driver`
- **Prices and fare calculator (Phase 8):** in the company dashboard, menu *Prices*, *Route table*, *GST settings*,
  *Fare calculator*

The terminal shows three coloured parts: `[api]`, `[worker]` (background jobs; it checks subscriptions once a day at
the reminder time, 09:00 India time by default) and `[web]`.

### Seeing the two demo companies side by side (Phase 4)
Chrome, Edge and Firefox open `*.localhost` addresses on your own PC without any extra setting. With `npm run dev`
running, open these two in separate tabs:
- http://bareilly.localhost:4000/api/v1/tenant/public-profile → "Demo Taxi Co.", blue colour, its own tagline
- http://demo2.localhost:4000/api/v1/tenant/public-profile → "Second Demo Cabs", a different colour and tagline

Each address shows only its own company. Try also:
- http://www.localhost:4000/api/v1/tenant/public-profile → **404** (reserved name, never a company)
- http://nosuchcompany.localhost:4000/api/v1/tenant/public-profile → **404** (unknown company)

The website pages for each company come in Phase 10; this is the data they will use.

### Trying the Super Admin panel (Phase 5)
1. Open http://admin.localhost:3000 and log in with `superadmin@taxiplatform.test` / `DevOnly-Taxi-2026!`.
2. **First time only:** scan the QR code with an authenticator app (Google/Microsoft Authenticator, Aegis…), type the
   6-digit code, and **save the 10 recovery codes** shown once. Later logins ask only for the 6-digit code.
   (If 2-step login was already set up in Phase 3 testing, use the same app.)
3. **Dashboard:** counts of companies and subscriptions.
4. **Companies → New company:** e.g. name "Sharma Travels", web address `sharma`, Owner name and email, plan Basic.
   Open Mailpit (http://localhost:8025): the invitation email is there. Its link opens
   `http://sharma.localhost:3000/accept-invite#token=…` where the Owner sets a password.
5. **A company's page** has five tabs:
   - *Overview*: details, change the name, **suspend** (reason) / reactivate, staff list (read-only), settings (read-only).
   - *Subscription*: change plan/cycle/grace days, extend the trial, cancel, **record a payment** (the next period is
     suggested; untick "renew" to record money only), payment list.
   - *Modules & limits*: add or remove a module **for this company only**, set a different vehicle/driver/staff limit,
     switch a service off for this company. Type a reason first (it goes to the audit log).
   - *Support*: start a support session (reason, 60 minutes). Only then can you change the company's branding, website
     contact or booking settings, or re-send the Owner invitation.
   - *Audit log*: the company's own log (support actions show your name).
6. **Plans:** placeholder plans Basic, Pro and the test plan Lite; create your own plans.
7. **Payments due**, **Services** (all "Coming soon"), **Audit log** (platform or one company), **Settings** (reminder
   time, reminder days, grace days).

**See `MODULE_NOT_IN_PLAN` yourself:** demo company `demo2` is on the test plan Lite, which has no Audit module.
In Swagger (http://localhost:4000/api/docs), log in as `owner@demo-two.test` with tenant `demo2` (steps below) and run
**GET /api/v1/tenant/audit-logs** → `403 MODULE_NOT_IN_PLAN`. With `bareilly` (Pro) the same call answers 200. Then, in
the panel, open *Second Demo Cabs → Modules & limits* and add **audit** for this company: the same call now answers 200.

### Trying the company dashboard (Phase 6)
1. Open http://bareilly.localhost:3000/login and log in as `owner@demo-bareilly.test` / `DevOnly-Taxi-2026!`.
2. **Dashboard:** tiles (plan, staff used of the limit, customers) and the **setup checklist**. Each "Open" link leads
   to the screen where that step is done.
3. **Company profile:** names and GSTIN (try a wrong GSTIN: it is refused), phone and address.
4. **Logo & colours:** upload a PNG/JPG/WebP (≤ 2 MB). Try an SVG or a renamed text file: refused.
5. **Website & payments:** UPI ID, optional bank details, and **what customers see** (UPI only / UPI + bank). Open
   Mailpit: every change emails the Owner. Log in as `manager@demo-bareilly.test`: the details are visible but cannot
   be changed (Owner only).
6. **Policy pages:** four templates with your details; edit, mark "reviewed by a lawyer", or go back to the template.
7. **Booking settings:** includes the driver's phone (when / how) and the button "These settings look right".
8. **Staff:** invite (Mailpit shows the invitation), change the role, deactivate (that person is logged out at once),
   reactivate, log out everywhere. **Role permissions:** switch permissions for Manager / Booking staff / Accountant.
9. **Customers:** search, add a phone customer (the same mobile shows a warning), open one, edit; Owner only:
   anonymise on request.
10. **Staff limit:** log in at http://demo2.localhost:3000/login as `owner@demo-two.test`. Its test plan Lite allows
    1 staff member and it already has 3: inviting someone answers **"Your plan allows 1 staff member…"**
    (`PLAN_LIMIT_REACHED`). Raise the limit in the Super Admin panel (*Modules & limits*) and try again.
11. **Isolation:** after uploading the Bareilly logo, copy its address (right-click → copy image address), change
    `bareilly` to `demo2` in it and open it: **404**. Customers of Bareilly never appear on demo2.

### Trying fleet and drivers (Phase 7)
Log in at http://bareilly.localhost:3000/login as `owner@demo-bareilly.test` / `DevOnly-Taxi-2026!`. The demo seed has
added 4 categories, 5 vehicles and 3 drivers (all fake).
1. **Dashboard:** new tiles *Vehicles* (5 of 25 counted, 1 in maintenance), *Drivers* and *Documents* (one insurance
   is expired, some documents and one licence expire soon). The checklist steps *Vehicle categories*, *Vehicles* and
   *Drivers* are now real and already done.
2. **Vehicle categories:** edit a category, try to delete one that has vehicles (refused). A brand-new company sees the
   button **"Add 4 example categories"** (try it on a company created in the Super Admin panel).
3. **Vehicles:** search `scorpio` or `UP 25 DM 1001`; add a vehicle as `up 25 xy-1234` (it is saved as `UP25XY1234`);
   open it, add documents with expiry dates, change one date (a renewal). Set a vehicle to *In maintenance* or
   *Inactive*.
4. **Expiring documents:** expired first, then the ones within 30 days (switch to 60/90 days). Inactive vehicles and
   drivers are left out.
5. **Drivers:** add a driver; open one, add leave (whole days). Try an overlapping leave: refused with the clashing
   dates.
6. **Driver login:** open *Demo Driver Two* → *Driver login* → enter an email → Mailpit shows the invitation. Open its
   link, set a password, and log in at http://bareilly.localhost:3000/login with that email: you land in the **driver
   area** (`/driver`): my trips (empty until Phase 9), my details, my leave. As the Owner, set the driver to
   *Inactive*: the driver is logged out at once.
7. **Booking settings:** new choice *Customer's phone for the driver* (from assignment until the trip ends, or hidden).
8. **Plan limits:** log in at http://demo2.localhost:3000/login as `owner@demo-two.test` (test plan Lite: 2 vehicles,
   3 drivers). Add vehicles until **"Your plan allows 2 vehicles…"** appears (`PLAN_LIMIT_REACHED`). An *Inactive*
   vehicle can still be added, but not made active. Lite has no driver area, so *Driver login* shows "not part of your
   plan".
9. **Isolation:** both companies have a vehicle `UP25DM1001` (numbers are unique per company only). Copy the address
   of a Bareilly vehicle page, change `bareilly` to `demo2`: "Not found".

### Trying prices and the fare calculator (Phase 8)
Log in at http://bareilly.localhost:3000/login as `owner@demo-bareilly.test` / `DevOnly-Taxi-2026!`. The demo seed has
added the **demo rate card** (placeholders) for the 4 categories (one-way, round trip, local 8 h / 80 km) and 3 demo
routes (Delhi, Nainital, Lucknow).
1. **Dashboard:** the checklist steps *Prices* and *Route table* are real now (and done).
2. **Fare calculator:** Sedan, One-way, *From the route table*, Bareilly → Delhi, pickup 15 Jan 2027 08:00 →
   **₹6,850**, advance **₹1,370** (worked example 1). Try Delhi → Bareilly (the route works both ways), then Bareilly →
   Agra (not in the table: *Quote on request*), then *Type the km*. Try Innova at 21:00 (example 3: **₹10,550**, 2 days,
   1 night) and a round trip to Lucknow with the Tempo Traveller (example 4: **₹14,166**).
3. **Prices:** open Sedan · One-way, change the per-km rate and save: version 2 appears in the history, version 1 stays
   unchanged. Calculate again: the new rate is used. Try *Copy from* to fill another category.
4. **Company pricing rules:** e.g. switch the empty return to *Not charged* or switch on *the empty drive back also
   counts for the night charge*; every save is a new version.
5. **Route table:** add a route, give one route its own empty-return rule (worked example 1b: **₹3,850**).
6. **GST settings:** off. Switching it on needs your GSTIN in *Company profile*; the red warning stays until you tick
   "A CA has checked these settings". Only the Owner can change them (log in as `manager@demo-bareilly.test`: read
   only).
7. **Permissions:** as `staff@demo-bareilly.test` you can calculate fares and see prices, but not change them. As
   `accountant@demo-bareilly.test` you can see prices but not use the calculator.

### Trying the login (Phase 3, before the login pages exist)
1. Open Swagger: http://localhost:4000/api/docs
2. Run **GET /api/v1/auth/csrf** and copy `csrfToken`.
3. Click **Authorize**: put the token in **csrf** (X-CSRF-Token) and `bareilly` in **tenant** (X-Tenant).
4. Run **POST /api/v1/auth/login** with `owner@demo-bareilly.test` / `DevOnly-Taxi-2026!`, then **GET /api/v1/auth/me**.
   Phase 4: also try **GET /api/v1/tenant/settings** and **PATCH /api/v1/tenant/branding** (e.g. `{"tagline": "My test"}`).
   Now change the tenant in **Authorize** to `demo2` and repeat GET /api/v1/tenant/settings: the answer is **404**,
   because the login belongs to `bareilly` (tenant isolation).
5. **Forgot password:** POST /api/v1/auth/forgot-password, open Mailpit, copy the part after `#token=` into POST /api/v1/auth/reset-password.
6. **Super Admin:** POST /api/v1/platform/auth/login (`superadmin@taxiplatform.test`) → POST /platform/auth/totp/setup with the `challengeId` → paste the `qrCodeDataUrl` into a new browser tab and scan it with an authenticator app (Google/Microsoft Authenticator, Aegis…) → POST /platform/auth/totp/confirm with the 6-digit code. The 10 recovery codes are shown **once**.

---

## 9. Troubleshooting

| Problem | What to do |
|---|---|
| `doctor` says **connection refused** | The service is not running. Plan A: `services.msc` → start it. Plan B: `npm run services:start`. |
| `doctor` says **Redis needs a password** / **rejected the password** | The password in `REDIS_URL` (`.env`) and in the Redis/Memurai config are different. Plan B: just restart with `npm run services:stop` then `npm run services:start`. |
| **Port already in use** | Something else uses the port. Find it: `netstat -ano | findstr :5432` (change the number), then ask Claude. |
| Installer says **administrator required** or is blocked | Use **Plan B** for that service. |
| PowerShell says **running scripts is disabled** | Run once: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` (only affects your user), or use `npm.cmd` instead of `npm`. |
| A service started with Plan B does not start | Read its log in `C:\Users\<you>\dev\taxi-dev\logs\`. |
| `npm run services:status` | Shows which services are running. |
| `doctor` says **cannot log in as taxi_app** | Run `npm run db:setup` (creates the database users from `.env`). |
| `doctor` says **tables are missing** | Run `npm run db:migrate`. |
| Tests fail with **Could not prepare the test database** | Start the services (`npm run services:start`) and run `npm run db:setup` once. |
| Login answers **Too many attempts** | Wait one minute (5 login tries per minute per computer). |
| Demo login says **Email or password is wrong** after many tries | The account is locked for 15 minutes; `npm run db:seed` unlocks the demo accounts. |
| http://admin.localhost:3000 does not open | Use Chrome, Edge or Firefox (they send `*.localhost` to your PC). Check that `npm run dev` shows `[web] ✓ Ready`. |
| Admin panel says **The server cannot be reached** | The API is not running: look for errors under `[api]` in the `npm run dev` window. |
| Lost the phone with the authenticator app | Log in with one of the recovery codes; if they are lost too: `docs/RUNBOOK_BREAK_GLASS.md`. |
| `[worker]` keeps printing "Waiting for the API build..." | The API part failed to compile: read the `[api]` lines above. Without `npm run dev`, run `npm run build -w @taxi/api` first. |
| A new company shows **Setup incomplete** | Open it and use **Finish setup** (enter the Owner again); it is safe to repeat. |
