# 08 — Development Roadmap

| Field | Value |
|---|---|
| Version | 0.1 (Phase 1) |
| Date | 2026-12-12 |
| Status | Reviewed by owner 2026-12-12. ✅ Approved ("PHASE 1 APPROVED", 2026-12-12). |
| Based on | `01-PRD.md` §7 (Lean MVP), `PROJECT_MASTER_INSTRUCTION.md` §12, ADR-0010 |

---

## 1. How we work in every phase
1. **Before the phase:** Claude explains in 5–8 simple lines what will be built and why, presents a plan, and waits for your OK.
2. **During the phase:** small steps, one commit per logical step. Nothing is installed on your PC without asking first. Nothing paid is ever created.
3. **Done means done:**
   - code + tests
   - lint, typecheck, build and tests all green, with the results shown to you
   - docs updated and `PROGRESS.md` updated
4. **After the phase:** a simple Hinglish summary, plus exactly what you should click or test yourself.
5. **Gate:** the next phase starts only after you write **`PHASE X APPROVED`**.

Phases always run in order (2 → 14). For the Lean MVP, some phases are built only partly; the rest is marked **Later** and picked up after launch.

## 2. Timeline at a glance (honest estimate)
Durations are **calendar days of active work, including your review time**. The biggest variable is how quickly each phase gets reviewed and approved. Installing tools on your PC (Phase 2) can also take longer if something on the machine blocks it.

| Phase | Name | Lean MVP scope | Estimate |
|---|---|---|---|
| 1 | Requirements & architecture | Full (these documents) | in progress |
| 2 | Repository & dev setup | Full | 2–4 days |
| 3 | Database & authentication | Full, incl. Super Admin TOTP | 4–6 days |
| 4 | Multi-tenant foundation | Full (most critical) | 3–5 days |
| 5 | Super Admin | MVP parts | 3–4 days |
| 6 | Taxi Owner dashboard | MVP parts | 3–4 days |
| 7 | Fleet & drivers | MVP parts (no uploads) | 2–3 days |
| 8 | Pricing engine | MVP parts | 3–5 days |
| 9 | Booking system | MVP parts | 5–7 days |
| 10 | Customer website | MVP parts | 4–6 days |
| 11 | Payments & notifications | Reduced scope (manual payments, email) | 4–6 days |
| | **MVP feature-complete, tested on your PC** | | **≈ 5–7 weeks** |
| 12 | Reports & analytics | Dashboard tiles only (built in 6/9); full reports Later | — |
| 13 | Testing & security audit | Full audit of the MVP scope | 4–6 days |
| 14 | Production deployment | Full (needs your accounts & approvals) | 4–7 days |
| | **Live for the Bareilly client** | | **≈ 7–9 weeks** |
| 15 | Flutter mobile apps | After launch | 4–8 weeks (separate plan) |

**Note:** the "5–7 weeks" agreed for the Lean MVP covers building and testing everything on your PC (Phases 2–11). Going live safely needs the security audit (Phase 13) and deployment (Phase 14) on top, so the realistic **go-live is about 7–9 weeks** from the start of Phase 2. Showing the product to real customers before Phase 13 is not recommended (`README_START_HERE.md`).

```mermaid
flowchart LR
    P1[1 Docs] --> P2[2 Setup] --> P3[3 DB + Auth] --> P4[4 Multi-tenant]
    P4 --> P5[5 Super Admin] --> P6[6 Owner dashboard] --> P7[7 Fleet & drivers]
    P7 --> P8[8 Pricing] --> P9[9 Bookings] --> P10[10 Website] --> P11[11 Payments & email]
    P11 --> M((MVP ready<br/>locally))
    M --> P13[13 Security audit] --> P14[14 Go live] --> L((Live))
    L --> P12[12 Full reports] & LATER[Later items] & P15[15 Flutter]
```

## 3. Phase details

### Phase 2 — Repository & development setup
**Build:**
- Monorepo: `apps/api` (NestJS), `apps/web` (Next.js), `packages/shared`, `prisma/`, npm workspaces, strict TypeScript, ESLint, Prettier.
- `.env.example`, `.gitignore` (no secrets), startup config validation.
- `docs/LOCAL_SETUP_WINDOWS.md`: install and verify each tool one by one with you.
- Health endpoint, Swagger skeleton, one passing test.
- GitHub Actions CI: lint, typecheck, build, test, `npm audit`, secret scan. Dependabot.
- Fix the outdated "install Docker Desktop" step in `README_START_HERE.md` (it conflicts with the no-Docker decision).
- **Decide the repository root:** the git repository is currently the parent folder `taxi-booking-SaaS/`, and all files sit inside `taxi-saas-kit/`. Proposal: make the kit's contents the repository root. Your OK is needed before anything is moved.

**You do:**
- Approve each install: Node.js LTS, Git, PostgreSQL 16+, Memurai Developer (Redis-compatible), Mailpit.
- Create an empty **private** GitHub repository.
- Approve the first `git push`.

**Exit:** the app starts on your PC with one command, the health check is green, CI is green on GitHub, and you have run it yourself.

### Phase 3 — Database & authentication
**Build:**
- Prisma schema for identity and platform tables (per `05`), first migrations, the two DB roles (`taxi_migrator`, `taxi_app`), dev seed with two demo tenants.
- Login, refresh rotation, logout / logout-all, sessions, customer registration with email verification, invites, password reset, lockout, rate limits, CSRF.
- Roles and permissions with a deny-by-default guard. Auth audit events.
- **Super Admin TOTP + recovery codes + break-glass command.**
- Emails go through Mailpit.

**Tests:** unit, integration, API, authentication, and the authorization matrix.

**You do:** log in as a demo Super Admin, set up an authenticator app, and see the recovery codes. Reset a password and see the email in Mailpit.

**Exit:** all auth tests green; you have tried login, 2-step and reset.

### Phase 4 — Multi-tenant foundation (most security-critical)
**Build:**
- Tenant resolver (host, and `X-Tenant` for later), tenant context, Prisma tenant extension, RLS policies on all tenant tables, composite FKs.
- `tenant_domains`, tenant settings and feature flags, plan-module checks.
- `*.localhost` subdomains working on your PC.

**Tests:** the full isolation matrix **T1–T20** (`07` §17), run in CI.

**You do:** open `bareilly.localhost` and `demo2.localhost` side by side, and read the test proof summary.

**Exit:** every isolation test passes, and the proof is shown to you.

### Phase 5 — Super Admin
- **MVP:**
  - tenant create (with owner invite), edit, suspend/reactivate
  - plans and modules, per-tenant overrides
  - subscriptions with 30-day trial, manual subscription payments
  - expiry reminders to Super Admin + owner, grace period (no auto-suspend)
  - platform settings, audit log viewer, basic counts dashboard, support session
- **Later:** custom domains, rich analytics.
- **You do:** suggest real plan names and prices (placeholders are fine for now).

### Phase 6 — Taxi Owner dashboard
- **MVP:**
  - company profile and branding (logo upload: PNG/JPG/WebP ≤ 2 MB)
  - website settings and payment instructions (UPI ID / bank details)
  - policy pages from templates, booking settings
  - staff invite and roles, customer management, setup checklist, dashboard tiles
- **Later:** branches.
- **You do:** check the setup checklist feels simple for a non-technical taxi owner.

### Phase 7 — Fleet & drivers
- **MVP:**
  - vehicle categories and vehicles, document expiry dates with an "expiring soon" list
  - drivers with licence expiry and leave, driver login (invite)
  - driver trip view (empty until Phase 9)
- **Later:** document file uploads, automatic expiry reminder emails.
- **You do:** optionally give a few real vehicle categories and models from the Bareilly client.

### Phase 8 — Pricing engine
- **MVP:**
  - pure pricing engine with versioned rules: per-km, min km/day, driver allowance, night charge, extra km/hour, empty return, airport/railway, local packages
  - toll/parking/other estimates, GST config, rounding with the lines = total invariant
  - route table and manual distance (`DistanceProvider`), Google Maps adapter disabled
- **First step:** Claude writes **5 worked Bareilly examples** (one-way, round trip, night, multi-day, extra km). **You confirm the expected totals** before any code; they become tests.
- **Later:** seasonal, weekend and hill pricing, coupons, special route fares.
- **You do:** give the real rates (or the client's rate card) and check the 5 examples.

### Phase 9 — Booking system
- **MVP:**
  - booking state machine (with DB trigger safety net), quotes → bookings, stops, phone and website channels
  - assignment with database-enforced overlap prevention (incl. a two-staff-at-once race test)
  - cancellation with the Balanced policy, trip start/complete, actual km, expenses, final fare (estimate vs actual)
  - status history, WhatsApp share link
- **Later:** multi-city itineraries.
- **You do:** run a full phone booking from start to finish (journeys J1 and J3).

### Phase 10 — Customer website
- **First step:** Claude proposes **3 original visual directions**; you choose one (`DESIGN_PRINCIPLES.md`).
- **MVP:**
  - branded, mobile-first site per tenant: search, quote or "quote on request", guest and registered booking
  - booking status page, UTR submission, customer area, policy pages
  - "Coming soon" notes (online payment, live map, OTP), SEO basics, Lighthouse ≥ 90 on mobile
- **Later:** Hindi.
- **You do:** pick the design and book a trip on your phone (journey J2).

### Phase 11 — Payments & notifications (reduced scope)
- **MVP:**
  - payment records with **verification** (attestation tick, UTR uniqueness, driver cash handover)
  - derived payment status, refunds, reconciliation list with pending-verification alerts
  - invoices with PDF
  - real emails via queue with retries and a delivery log, per-tenant email toggles
  - SMS, WhatsApp, push and Razorpay as disabled adapters ("Coming soon")
- **Later:** credit notes, Razorpay (after `ENABLE Razorpay`).
- **You do:** check the invoice format with your CA, and test the verification flow.

### Phase 12 — Reports & analytics
- MVP: nothing new; the dashboard tiles were built in Phases 6 and 9.
- **After launch:** booking, revenue, vehicle, driver, payment and expense reports with CSV export, plus charts.

### Phase 13 — Testing & security audit (MVP scope)
- Coverage report, missing tests added, `npm audit`, OWASP Top 10 review, all isolation and authorization matrices re-run, header/CSP/CSRF/rate-limit checks, upload checks, secret scan, backup/restore plan.
- Produces `docs/13-SECURITY-AUDIT-REPORT.md`, honest about any gaps.
- **You do:** read the report summary and decide on any accepted risks.

### Phase 14 — Production deployment (only with your approval at each step)
- **Plan first:** DigitalOcean setup, Docker, Nginx, wildcard TLS, backups (daily, 30 days), monitoring, CI/CD, staging, rollback. Includes a **monthly cost estimate and every paid item**.
- **You do (all need your decision):**
  - buy the domain and choose the final platform name
  - create a DigitalOcean account
  - choose and pay for a production email provider
  - get the policy pages reviewed by a lawyer and GST settings by a CA
  - approve each paid resource
- **Exit:** a restore test passes, the Bareilly tenant is live on its subdomain, and the first real booking works.

### Phase 15 — Flutter apps (after launch)
- Customer and driver apps on the same `/api/v1`, with a separate plan and estimate. Push notifications become relevant here.

## 4. After the MVP (backlog, in suggested order)
1. Full reports (Phase 12)
2. Document uploads + expiry reminder emails
3. Seasonal / weekend / hill pricing, coupons
4. Hindi language
5. Optional TOTP for tenant owners
6. Custom domains
7. Multi-city itineraries, credit notes
8. Enabling paid integrations one by one, each only after `ENABLE <service>`: Razorpay (test → live), Google Maps, SMS/OTP, WhatsApp
9. Flutter apps (Phase 15)

## 5. What can make the timeline slip (see `09-RISKS-ASSUMPTIONS.md`)
- Installs blocked on your PC (antivirus, admin rights, old Windows components).
- Slow review or approval between phases.
- Pricing rules that turn out to differ from what the Bareilly client actually does (found in Phase 8).
- New requirements added in the middle of a phase. These go to the backlog unless you decide otherwise.
- Phase 14 waiting on domain, DNS, accounts or legal reviews.
