# CLAUDE.md — Project Memory (read this at the start of EVERY session)

## Project
Multi-Tenant Taxi Booking SaaS platform. First customer: a taxi business in Bareilly, Uttar Pradesh, India (~10 vehicles). Must scale to hundreds/thousands of independent taxi companies (tenants). Full requirements: `docs/PROJECT_MASTER_INSTRUCTION.md` (the source of truth — read it fully when starting a phase).

## About the person you are working with
- The owner is NON-TECHNICAL and a beginner. Treat every step as new to them.
- Explain in simple Hinglish (Hindi written in English letters) unless they ask for English. Keep code, file names, commands and docs in English.
- Before every phase: explain in 5-8 simple lines what you are about to do and why.
- After every phase: give a plain-language summary, tell them exactly what to check/test, and what they must decide or provide (accounts, keys, answers).
- Never assume business rules. If a business rule is unclear, add it to `docs/BUSINESS_QUESTIONS.md` and ASK. Ask at most 5 questions at a time, with a suggested default for each.


## OWNER SCOPE DECISIONS (override anything else that conflicts)
Decided by the owner: paid/external services are NOT enabled now. They are enabled only when the owner says "ENABLE <service>" after the product is ready.

| Capability | Now | Later |
|---|---|---|
| Email notifications | REAL, built now. Provider-agnostic (SMTP/API via config). Local dev uses Mailpit (Docker). Production email provider chosen/paid only with owner approval. | — |
| SMS / OTP | "Coming soon" (disabled provider adapter) | Enable after approval |
| WhatsApp | "Coming soon" | Later |
| Push notifications (FCM) | "Coming soon" | With mobile apps / later |
| Online payment (Razorpay) | "Coming soon" in UI. Build the payment domain model + manual payment recording (cash / UPI / bank transfer entered by staff) + pay-later. Razorpay adapter code may be written behind the interface but stays DISABLED, with no keys. | Enable test mode first, then live, after approval |
| Google Maps (distance/duration) | "Coming soon". Until then: manual distance entry by staff + tenant-defined route table (city-to-city distances) via a `DistanceProvider` interface. | Enable Google Maps provider after approval |
| Deployment (DigitalOcean) | Local development only. No cloud resources. | Phase 14 with approval |

How to implement "coming soon" properly:
- Use a provider/adapter pattern (e.g. `SmsProvider`, `PaymentProvider`, `DistanceProvider`, `PushProvider`) and per-tenant + platform feature flags.
- A disabled provider must return an explicit `NOT_ENABLED` result. It must NEVER pretend to send an SMS, take a payment, or compute a distance. (This is not a "fake integration"; it is an honest disabled state.)
- UI shows a clear "Coming soon" badge / disabled option with a short explanation. Booking flows must work end-to-end without the disabled services.
- No API keys, no billing accounts, no paid cloud resources needed to develop and test the whole product.
- Keep a list of "disabled integrations" and their enabling steps in `docs/INTEGRATIONS.md`.


## OWNER BUSINESS DECISIONS (see docs/BUSINESS_QUESTIONS.md for the full list)
- Platform name undecided: use configurable working name "TaxiPlatform"; never hardcode brand in UI strings.
- Tenant #1 = Bareilly client (name unknown): use placeholder data.
- Subscription plans: flexible, module-based, customisable per tenant; monthly + yearly; 30-day free trial; subscription payment recorded manually for now.
- Trips: anywhere in North India. Fare = base fare + toll + parking + other charges (itemised). Night charge default 10 PM–6 AM (configurable). Driver allowance/min-km per day configurable per tenant.
- Advance = 20% default (configurable). Paid advance is non-refundable by default (configurable per tenant; policy needs legal review).
- GST fully configurable per tenant (platform has no GST now). Invoice = standard itemised format with optional GSTIN/SAC.
- Bookings: website + staff phone entry. Auth: email+password and guest booking (email + mobile collected). Mobile OTP later.
- Language: English now, i18n-ready for Hindi later.
- Free "Share on WhatsApp" (wa.me click-to-chat) links are allowed; automated SMS/WhatsApp are Coming soon.
- Launch goal is fast (~2 weeks mentioned). Do NOT cut security/tenant isolation to save time; instead propose an MVP scope in Phase 1.

## DESIGN & ORIGINALITY RULES
Everything must be original, attractive and unique. Never copy any existing site's design, text, images, icons or code. Use only properly licensed assets and record them in docs/ASSET_LICENSES.md. Follow docs/DESIGN_PRINCIPLES.md.


## DEV ENVIRONMENT (owner's machine: Windows, NO Docker available — hardware virtualization is disabled)
- Do NOT require Docker for local development. Docker may be used later in CI (GitHub Actions) and production only.
- Local dev runs natively on Windows: PostgreSQL (native installer), Redis-compatible server for BullMQ (Memurai Developer edition, or Redis/Valkey if available), Mailpit (single .exe) as local fake email inbox. File storage in dev = local disk folder (not MinIO).
- Provide a beginner-friendly `docs/LOCAL_SETUP_WINDOWS.md` with exact steps and verification commands, plus npm scripts to start everything. All services must bind to localhost only.
- Keep all connection settings in `.env` (with `.env.example`). Make the app work with any standard Postgres 16+ and Redis 6.2+ so we can switch to Docker later without code changes.
- Do not write Dockerfiles/compose until Phase 14 unless the owner asks (they cannot test them locally); if written earlier, mark them "untested locally".
- Before installing anything on the owner's machine, tell them exactly what and why, and wait for OK.

## Tech stack (do not change without approval)
Frontend: Next.js, React, TypeScript (strict), Tailwind CSS
Backend: Node.js, NestJS, REST `/api/v1/`, TypeScript (strict)
DB: PostgreSQL + Prisma (migrations only). Cache/queue: Redis + BullMQ
Infra: Docker, Nginx, DigitalOcean, GitHub Actions
Integrations (see OWNER SCOPE DECISIONS for what is enabled now): Email (now), Google Maps, Razorpay, SMS/OTP, Firebase Cloud Messaging (later, behind adapters), S3-compatible storage (use local disk/MinIO in dev)
Mobile: Flutter (Phase 15 only)
Architecture: MODULAR MONOLITH. No microservices without explicit approval.

## Non-negotiable rules
1. Work phase by phase in the order in `docs/PROJECT_MASTER_INSTRUCTION.md` section 12. Never skip a phase. Never build everything at once.
2. Phase 1 = documents only. NO code until the owner explicitly writes "APPROVED" for the architecture.
3. Tenant isolation is sacred: every tenant-owned table has `tenant_id`; tenant context is resolved server-side and validated against the authenticated user; never trust a client-sent tenant_id; use PostgreSQL RLS; never weaken isolation to make a feature work. Cross-tenant access tests are mandatory.
4. Authorization is enforced in the backend (guards/permissions), never only in the frontend.
5. Money = PostgreSQL NUMERIC + safe decimal arithmetic (e.g. Prisma Decimal / decimal.js). Never JS floats.
6. Pricing rules are versioned; confirmed bookings keep an immutable fare snapshot. Estimated vs actual charges are clearly separate. GST rates are configuration, never hardcoded (needs a tax professional's review).
7. Booking status transitions are explicitly validated. Payment status is separate from booking status.
8. Prisma migrations only. Never edit a production schema manually.
9. Secrets only via environment variables. Never commit `.env` or credentials. Provide `.env.example`.
10. No fake integrations in production code (mocks only in tests/dev adapters, clearly marked).
11. Do not claim a feature is complete without tests. Before declaring a module done run: lint, typecheck, build, tests — and show the results.
12. Never silently ignore errors.
13. Do NOT deploy, purchase paid services, create paid cloud resources, or run destructive commands (rm -rf, DB drops, force push, resets) without explicit owner approval in chat.
14. Never store raw card details. Never log secrets or personal data unnecessarily.
15. Avoid unnecessary dependencies. Explain every new major dependency in one line.

## Working style
- Use plan mode / present a plan first for big tasks; wait for approval.
- Small, reviewable steps. Commit after each logical step with a clear message (ask owner before first `git push`).
- Record every important architectural decision in `docs/decisions/ADR-XXXX-title.md` (context, decision, alternatives, consequences).
- Keep `docs/PROGRESS.md` updated at the end of every session: what is done, what is next, open questions, how to run the project.
- Keep docs in sync with code (README, API docs/Swagger, ER diagram).

## Definition of Done (per module)
Code + DTO validation + permission checks + tenant isolation + tests (unit, integration, API, authorization, tenant isolation as relevant) + lint/typecheck/build passing + docs updated + PROGRESS.md updated + owner summary in simple Hinglish.

## Repo layout (set up in Phase 2, see ADR-0011; repository root = this folder, branch `main`)
```
/apps/api         NestJS backend (CommonJS TS app, Jest tests)
/apps/web         Next.js (customer site + dashboards)
/packages/shared  shared types/constants (built on npm install)
/prisma           schema + migrations (Phase 3)
/scripts          dev, doctor, services, setup-env helpers (plain Node, no deps)
/docs             all documents, ADRs, PROGRESS.md, LOCAL_SETUP_WINDOWS.md
/.github          CI workflow + Dependabot
/infra            docker, nginx (Phase 14)
```
Local services (Plan B, no admin) live in `C:\Users\<user>\dev\taxi-dev\`; start with `npm run services:start`, check with `npm run doctor`. Run `npm run check` before declaring anything done.
