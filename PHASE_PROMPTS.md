# PHASE PROMPTS — Copy-paste karke Claude Code mein daalo (ek time par sirf ek phase)

## Har session ki shuruaat (hamesha pehle ye paste karo)
```
Read CLAUDE.md, docs/PROJECT_MASTER_INSTRUCTION.md and docs/PROGRESS.md. Tell me in simple Hinglish: which phase we are on, what is done, and what is next. Do not write any code yet.
```

## Har session ka end (hamesha ye paste karo)
```
Update docs/PROGRESS.md with what we did, what is next, open questions, and how to run the project. Commit all work with a clear message. Then give me a simple Hinglish summary and tell me exactly what I should check.
```

## Phase pura hone par (approval ke liye)
Khud check karo, samajh na aaye to Claude se poocho: "Explain this in very simple Hinglish with an example". Phir hi likho: `PHASE X APPROVED`.

---

## PHASE 1 — Requirements & Architecture (sirf documents, NO code)
```
We are starting Phase 1. DO NOT write any application code.
1. First read docs/BUSINESS_QUESTIONS.md, docs/DESIGN_PRINCIPLES.md and the OWNER decisions in CLAUDE.md. Most questions are already answered: do NOT re-ask them. Only ask the items marked follow-up (cancellation policy default, distance strategy, MVP scope for a fast launch, platform name ideas), max 5 at a time in simple Hinglish with your recommended default. Propose an MVP cut that keeps tenant security intact, with an honest time estimate. Record my answers in that file.
2. Then create these documents inside /docs, one at a time, and wait for my feedback after each: 
   01-PRD.md, 02-SRS.md, 03-ARCHITECTURE.md, 04-ER-DIAGRAM.md (Mermaid), 05-DB-SCHEMA-PROPOSAL.md, 06-API-ARCHITECTURE.md, 07-SECURITY-TENANT-ISOLATION.md, 08-ROADMAP.md, 09-RISKS-ASSUMPTIONS.md
3. Explain each major architectural decision as an ADR in docs/decisions/.
4. Clearly list all unresolved business questions at the end.
Finish with a simple Hinglish explanation of the whole architecture (as if I know nothing).
```
**Aapka kaam:** documents padho, sawal poocho, answers do. Jab satisfied ho: `PHASE 1 APPROVED`.

## PHASE 2 — Repository & Development Setup
```
Phase 1 is approved. Start Phase 2: repository and development setup. Plan first, wait for my OK, then implement:
- Monorepo structure (apps/api NestJS, apps/web Next.js), strict TypeScript, ESLint, Prettier, Husky/commit checks (only if justified)
- NO Docker (my PC cannot run it). Local setup natively on Windows: PostgreSQL, Redis-compatible server (for BullMQ), Mailpit (local fake email inbox). Write docs/LOCAL_SETUP_WINDOWS.md with exact beginner steps and verify each service with me one by one. Everything on localhost only. No cloud accounts, no API keys, no paid services.
- .env.example, .gitignore (ensure no secrets), README with step-by-step setup for a beginner
- GitHub Actions CI: lint, typecheck, build, test
- Health-check endpoint, Swagger skeleton, one sample test passing
Show me the exact commands to run the project on my computer and verify it works together with me.
```
**Aapka kaam:** README ke commands chalao, app khulti hai ya nahi dekho. Phir `PHASE 2 APPROVED`.

## PHASE 3 — Database & Authentication
```
Start Phase 3. Plan first. Implement: Prisma schema for core tables (per approved docs), first migration, seed data (dev only), authentication (register, login, refresh tokens, logout, password reset, secure hashing with argon2 or bcrypt, session management), roles & permissions tables and guards, rate limiting on auth endpoints, audit log for auth events. Write unit, integration and API tests including authentication and authorization tests. Run lint, typecheck, build, tests and show results.
```

## PHASE 4 — Multi-Tenant Foundation
```
Start Phase 4. This is the most security-critical phase. Plan first. Implement: tenant resolution (subdomain + header for API/mobile), tenant context propagation, tenant-aware Prisma access, PostgreSQL Row Level Security policies with a least-privilege DB role, tenant_domains, tenant branding/settings/feature flags. Write automated cross-tenant tests (read, write, update, delete, ID guessing) that must all be denied. Show me proof the tests pass. Never trust client-sent tenant_id.
```

## PHASE 5 — Super Admin
```
Start Phase 5: Super Admin module — tenant CRUD, activation/suspension, subscription plans, tenant subscriptions, module/feature management, domain management, audit logs viewer, platform settings, basic platform analytics. Backend APIs + admin UI in Next.js. Tests for permissions (only Super Admin). Plan first.
```

## PHASE 6 — Taxi Owner Dashboard
```
Start Phase 6: Taxi Owner dashboard — company profile, branding, website settings, staff management with roles/permissions (Manager, Booking Staff, Accountant), customer management. Backend + UI + tests (including that staff cannot exceed permissions and tenants cannot see each other). Plan first.
```

## PHASE 7 — Fleet & Driver Management
```
Start Phase 7: vehicle categories, vehicles, documents with expiry dates (secure file upload validation, S3-compatible storage), drivers (profile, licence, expiry, availability), expiry reminders via BullMQ jobs. Backend + UI + tests. Plan first.
```

## PHASE 8 — Pricing Engine
```
Start Phase 8: tenant-configurable pricing engine as an isolated, pure, heavily tested module. All money in Decimal. Versioned pricing_rule_versions, immutable fare snapshots, itemized quote, estimated vs actual, quote validity, GST as configuration (no hardcoded rates).
Google Maps is NOT enabled now. Implement a DistanceProvider interface with: (a) ManualDistanceProvider (staff/customer-side entered km), (b) RouteTableProvider (tenant-defined city-to-city distance and duration table, e.g. Bareilly-Delhi), and (c) a disabled GoogleMapsProvider that returns NOT_ENABLED and shows "Coming soon".
Before coding, give me 5 worked examples of Bareilly trips (one-way, round trip, night, multi-day, with extra km) and ask me to confirm the expected totals. Then implement with extensive unit tests using those examples.
```

## PHASE 9 — Booking System
```
Start Phase 9: booking lifecycle with an explicit state machine (invalid transitions rejected), booking stops, fare quote -> booking, driver & vehicle assignment with overlap prevention (use DB-level protection, e.g. exclusion constraints or transactions, plus tests for race conditions), cancellation rules, trip start/complete, actual km, trip expenses, final fare. Payment status separate. Tests: booking workflow, vehicle availability, tenant isolation. Plan first.
```

## PHASE 10 — Customer Website
```
Start Phase 10: mobile-first, accessible, SEO-friendly tenant-branded customer website: search, pickup/drop, one-way/round trip, dates, passengers, vehicle categories, fare estimate, booking submission, booking status, booking history, OTP login. Hindi/English support if approved. Since Google Maps is not enabled, destination selection uses the tenant route table / city list; show a "Live map distance: coming soon" note. Phone-OTP login shows "Coming soon" — use email + password (and guest booking if I approve) for now. Performance and accessibility checks. Tenant branding resolved from subdomain. Follow docs/DESIGN_PRINCIPLES.md: first propose 3 ORIGINAL visual directions (palette, fonts, style, text wireframes) and let me choose before building. Nothing may be copied from any existing website.
```

## PHASE 11 — Payments & Notifications (reduced scope for now)
```
Start Phase 11 with the owner scope decisions in CLAUDE.md:
- Notifications: build the notification system (BullMQ queue, templates, retry, delivery log, per-tenant settings). EMAIL works for real (booking confirmation, cancellation, payment recorded, driver assignment, trip updates) using a configurable provider; locally verify via Mailpit. SMS, WhatsApp and Push are provider adapters that are DISABLED and show "Coming soon" (return NOT_ENABLED, never pretend to send).
- Payments: payment domain model (advance, full, pay later, payment status separate from booking status), MANUAL payment recording by staff (cash/UPI/bank transfer with reference number), refund workflow (recorded manually), reconciliation view, invoice generation (PDF). Online payment option (Razorpay) shows "Coming soon". If you prepare the Razorpay adapter and webhook handler (signature verification + idempotency) behind the PaymentProvider interface, keep it disabled, with no keys, and test it with signed sample payloads.
- Tests for all of the above. Never store card data.
```

## PHASE 12 — Reports & Analytics
```
Start Phase 12: booking, revenue, vehicle, driver, payment, expense reports with filters, pagination and CSV export, tenant-scoped and permission-protected, plus dashboard charts. Check query performance and indexes. Tests. Plan first.
```

## PHASE 13 — Testing & Security Audit
```
Start Phase 13: full audit. Run all tests, measure coverage, add missing tests, run dependency vulnerability audit, review OWASP Top 10 against our code, re-verify tenant isolation end-to-end, check secure headers/CORS/CSRF/rate limits/file upload, secrets scan, backup & restore test plan. Produce docs/13-SECURITY-AUDIT-REPORT.md with findings and fixes. Be honest about gaps.
```

## PHASE 14 — Production Deployment
```
Start Phase 14 (only after I say all earlier phases are ready): production deployment PLAN first (DigitalOcean, Docker, Nginx, SSL, backups, monitoring, CI/CD, staging environment, rollback). Tell me the monthly cost estimate and every paid service needed. DO NOT create or pay for anything until I explicitly approve each item. Then implement step by step with me.
```

## PHASE 15 — Flutter Mobile Apps
```
Start Phase 15: Flutter apps (customer app and driver app) using the existing /api/v1 APIs. Plan first: screens, auth, push notifications, offline handling, app store requirements. Do not change backend behaviour without telling me.
```

---
## BAAD MEIN — Jab "Coming soon" services ON karni ho (sab ready hone ke baad)
Har service alag, ek-ek karke. Pehle Claude se cost aur account steps poochho.

**Google Maps ON karna**
```
ENABLE Google Maps. First tell me in simple Hinglish how to create the account/API key, the approximate cost, and how to set a billing budget alert and API key restrictions. Then implement GoogleMapsProvider behind DistanceProvider (key only in .env), keep manual/route-table as fallback, add tests with mocked responses, and update docs/INTEGRATIONS.md.
```
**Razorpay ON karna** (pehle TEST mode, phir LIVE)
```
ENABLE Razorpay in TEST mode only. Guide me through account setup and test keys, enable the PaymentProvider adapter and webhook, show me a test payment end-to-end, and add tests. Do NOT go live until I say "GO LIVE".
```
**SMS / OTP ON karna**
```
ENABLE SMS. Explain India DLT registration and provider options with costs in simple Hinglish, let me choose, then implement the provider adapter, templates, OTP login with rate limits, and tests.
```
**Push notifications / WhatsApp** — isi tarah alag prompt se.
**Deployment** — Phase 14 ka prompt.

---
## Agar kuch galat ho jaye
- Error aaye: poora error copy karke paste karo: `I got this error. Explain in simple Hinglish and fix it safely.`
- Claude bhatak jaye: `Stop. Re-read CLAUDE.md and tell me what the rules are, then continue.`
- Dar lage ki kuch bigad jayega: `Before changing anything, create a git commit/branch so I can go back.`
