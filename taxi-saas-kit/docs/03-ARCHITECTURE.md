# 03 — High-Level Architecture

| Field | Value |
|---|---|
| Version | 0.1 (Draft, Phase 1) |
| Date | 2026-12-12 |
| Status | Reviewed by owner 2026-12-12: address pattern (`/manage`, `/driver`, `admin.`) and the library approach (confirm in Phase 2) are OK. ✅ Approved ("PHASE 1 APPROVED", 2026-12-12). |
| Based on | `01-PRD.md` v0.2, `02-SRS.md` v0.2, `CLAUDE.md` |
| ADRs | 0001 modular monolith · 0002 tenant isolation · 0003 tenant resolution · 0004 provider adapters · 0008 distance · 0009 Windows dev |

---

## 1. Architecture principles
1. **One codebase, clear modules** (modular monolith). This is simple to run and test now, and it can be split later only if truly needed, and only with approval. (ADR-0001)
2. **Tenant isolation in depth.** It is enforced in several independent layers, the last one being the database itself (Row Level Security). (ADR-0002)
3. **The backend is the only authority.** The frontend hides buttons only for convenience. Every rule (permission, status change, price) is checked in the API.
4. **Honest integrations.** Every external service sits behind an interface. Disabled ones answer `NOT_ENABLED`. (ADR-0004)
5. **Money and history are sacred.** Decimal math only. Fare snapshots are immutable. Audit logs are append-only.
6. **Runs on the owner's Windows PC with free tools.** No Docker locally, and no cloud until Phase 14. (ADR-0009)
7. **Boring, well-known technology** over clever new things. There are few dependencies, and each is justified.

## 2. System context

```mermaid
flowchart LR
    subgraph Users
        C[Customer<br/>phone browser]
        S[Tenant staff<br/>Owner / Manager / Staff / Accountant]
        D[Driver<br/>phone browser]
        SA[Super Admin]
    end

    subgraph Platform["TaxiPlatform (our system)"]
        NGX[Nginx<br/>reverse proxy + TLS<br/><i>production only</i>]
        WEB[Web app<br/>Next.js]
        API[API<br/>NestJS /api/v1]
        WRK[Worker<br/>BullMQ jobs]
        PG[(PostgreSQL<br/>+ RLS)]
        RD[(Redis-compatible<br/>queue + rate limits)]
        FS[(File storage<br/>local disk → S3 later)]
    end

    MAIL[Email provider<br/>Mailpit locally]
    OFF["Coming soon:<br/>SMS · WhatsApp · Push · Razorpay · Google Maps"]

    C & S & D & SA --> NGX
    NGX --> WEB
    NGX --> API
    WEB -->|server-side calls| API
    API --> PG
    API --> RD
    API --> FS
    WRK --> PG
    WRK --> RD
    WRK --> MAIL
    API -.->|NOT_ENABLED| OFF
```

**In words:** people open a website. Nginx sends page requests to the Web app and data requests (`/api/...`) to the API. The API is the only part that talks to the database. Slow work, such as sending emails, is put in a queue (Redis) and done by a separate Worker process. Disabled services are called through adapters that honestly answer "not enabled".

## 3. Websites and addresses (one Web app, three faces)

| Address (production example) | Who | What they see |
|---|---|---|
| `admin.<platform-domain>` | Super Admin | Platform admin panel |
| `<tenant>.<platform-domain>/` | Customers | Tenant's branded booking website |
| `<tenant>.<platform-domain>/manage` | Owner, Manager, Staff, Accountant | Tenant dashboard |
| `<tenant>.<platform-domain>/driver` | Drivers | Mobile-friendly "my trips" view |
| `<tenant>.<platform-domain>/api/v1/...` | Web app, later the Flutter apps | REST API (routed by Nginx to the API) |
| `www.<platform-domain>` | Public | Platform marketing page (simple, Later) |

- **Locally** the same pattern works with `bareilly.localhost:3000`, `admin.localhost:3000` and so on. Modern browsers send `*.localhost` to your own PC, so no extra setup is usually needed. A Windows `hosts` file fallback is documented in Phase 2.
- **Why the API sits under the same host:** cookies stay first-party per tenant, CORS is not needed for the website, and the tenant is known from the address. This removes a whole class of security mistakes. (ADR-0003)
- **Custom domains** (e.g. `www.mytaxi.in`) come Later. A `tenant_domains` table maps any host to a tenant, so this is only an addition, not a redesign.

## 4. Repository layout (proposed; finalised in Phase 2)
```
/apps/api            NestJS API + Worker entry point (same code, two start commands)
/apps/web            Next.js (App Router): customer site, tenant dashboard, driver view, admin panel
/packages/shared     Shared TypeScript types, error codes, permission names, enums (no runtime heavy deps)
/prisma              schema.prisma + migrations (incl. raw SQL for RLS & exclusion constraints) + dev seed
/docs                all documents, ADRs, PROGRESS.md
/infra               CI config now; nginx/docker files only in Phase 14
```
Workspace tool: **npm workspaces**. It is built into Node.js, so there is no extra tool for the owner to install.

## 5. Backend (API) — module map

```mermaid
flowchart TB
    subgraph Core["Core (used by all modules)"]
        CFG[config<br/>env validation]
        LOG[logging + request id]
        ERR[errors + response format]
        DB[database<br/>Prisma + tenant context]
        TEN[tenancy<br/>resolve + validate tenant]
        AUTH[auth<br/>login, tokens, sessions]
        AUTHZ[authz<br/>roles & permission guards]
        AUD[audit log]
        FLG[feature flags + plan modules]
        Q[queue<br/>BullMQ]
        INT[integrations<br/>provider adapters]
    end

    subgraph Platform["Platform modules (Super Admin)"]
        TNT[tenants]
        PLN[plans & subscriptions]
        PST[platform settings]
    end

    subgraph Tenant["Tenant business modules"]
        CMP[company<br/>profile, branding, website, settings]
        USR[staff & users]
        FLT[fleet<br/>categories, vehicles]
        DRV[drivers]
        CUS[customers]
        PRC[pricing<br/>rules + versions]
        ENG[[pricing engine<br/>pure functions]]
        DIS[distance<br/>route table + manual]
        QTE[quotes]
        BKG[bookings<br/>state machine]
        TRP[trips & assignments]
        PAY[payments<br/>record + verify + refund]
        INV[invoices]
        NOT[notifications]
        RPT[dashboard / reports]
    end

    QTE --> ENG
    QTE --> DIS
    QTE --> PRC
    BKG --> QTE
    BKG --> TRP
    TRP --> FLT
    TRP --> DRV
    BKG --> PAY
    INV --> PAY
    INV --> BKG
    BKG -. domain events .-> NOT
    PAY -. domain events .-> NOT
    Tenant --> Core
    Platform --> Core
```

**Module rules:**
- Each module owns its tables. Other modules read or change them only through that module's public service, never by querying its tables directly.
- Side effects such as "send email when a booking is confirmed" use **in-process domain events**. Then the booking module does not need to know about email.
- The **pricing engine** is pure code: it gets inputs and returns lines and totals, with no database, clock or network access. This makes it easy to test with hundreds of examples (FR-PRC-09).
- The **booking state machine** is one table of allowed transitions in one place (SRS §5). No other code changes the status directly.
- Rough folder pattern per module: `controller` (HTTP + DTO validation) → `service` (business rules) → `repository` (Prisma). Tests sit next to each module.

## 6. Life of a request (how tenant isolation works step by step)

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser (bareilly.<domain>)
    participant N as Nginx
    participant A as API (NestJS)
    participant P as PostgreSQL (RLS)

    B->>N: POST /api/v1/bookings (cookie)
    N->>A: forwards with original Host header
    A->>A: request id + rate limit
    A->>A: Tenant resolver: Host "bareilly" → tenant T (active?)
    A->>A: Auth guard: verify access token → user U
    A->>A: Membership check: U belongs to T? (else 404)
    A->>A: Permission guard: U has booking.create in T?
    A->>A: DTO validation (types, ranges, lengths)
    A->>P: BEGIN; set app.tenant_id = T (transaction-local)
    A->>P: INSERT booking (tenant_id = T)
    P-->>P: RLS policy checks tenant_id = app.tenant_id
    A->>P: COMMIT (+ audit log row)
    A-->>B: 201 { data: {...} }
```

The tenant id in the database session comes from **step 4 (server-resolved)**. It never comes from the request body. Even if a coding mistake forgot a `where tenant_id = ...`, RLS (step 9) would still block other tenants' rows. Full details are in `07-SECURITY-TENANT-ISOLATION.md`.

**API/mobile clients (later):** they send `Authorization: Bearer <token>` plus an `X-Tenant` header. The server checks that the header matches a tenant in the token's memberships, so the same rules apply.

## 7. Data architecture
- **One PostgreSQL database, shared tables, `tenant_id` column + Row Level Security.** This is cheaper and simpler than one database per tenant, and it works well for thousands of small tenants. (ADR-0002)
- **Two database users:**
  - *migrator*: owns the tables and runs migrations only.
  - *app*: used by the running API. It has no rights to bypass RLS and cannot change the schema.
- **Prisma** is used for queries and migrations. Things Prisma cannot express are added as raw SQL inside migrations: RLS policies, the overlap-prevention exclusion constraint (`btree_gist`), and some check constraints.
- **Tenant context with Prisma:** a small Prisma client extension runs each request's queries inside a transaction that first sets `app.tenant_id`. This will be prototyped and load-tested in Phase 4.
- **Platform-level tables** (tenants, plans, platform settings) are not tenant-owned. Only Super Admin endpoints reach them, through a separate, explicitly flagged "platform context".
- **Money:** `NUMERIC(12,2)` in the database, and Prisma `Decimal` in code. Floats are never used.
- **Time:** stored in UTC (`timestamptz`) and shown in IST.
- **IDs:** UUIDs, which cannot be guessed. Human-friendly numbers (BK-…, INV/…) are separate per-tenant sequences.
- Full table design: `04-ER-DIAGRAM.md` and `05-DB-SCHEMA-PROPOSAL.md`.

## 8. Background jobs (Worker)
Queues run on BullMQ, with Redis-compatible storage:

| Queue | Jobs | MVP? |
|---|---|---|
| `email` | Send each email, with retries (backoff), and write the delivery log | MVP |
| `scheduled` | Daily: subscription reminders and grace/expiry changes, "pending verification" ageing, document expiry list refresh | MVP |
| `documents` | Expiry reminder emails, file processing | Later |

- Every job carries its `tenant_id`, and the worker sets the same tenant context before touching data. Jobs are idempotent, so running one twice never sends two emails or double-changes a status.
- The worker is a **separate process from the same code**. Locally it starts with one extra npm command; Phase 2 gives a single "start everything" script.

## 9. Integrations (provider adapters)

```mermaid
flowchart LR
    APP[Business modules] --> IF{{Interfaces}}
    IF --> E[EmailProvider]
    IF --> SM[SmsProvider]
    IF --> MS[MessagingProvider]
    IF --> PU[PushProvider]
    IF --> PA[PaymentProvider]
    IF --> DI[DistanceProvider]
    IF --> ST[StorageProvider]

    E --> E1[SMTP adapter ✅<br/>Mailpit locally]
    SM --> S0[Disabled ⛔ NOT_ENABLED]
    MS --> M0[Disabled ⛔ + free wa.me links ✅]
    PU --> P0[Disabled ⛔]
    PA --> PA1[Manual recording ✅]
    PA --> PA0[Razorpay ⛔ disabled, no keys]
    DI --> D1[RouteTable ✅]
    DI --> D2[Manual ✅]
    DI --> D0[GoogleMaps ⛔]
    ST --> ST1[Local disk ✅ dev]
    ST --> ST2[S3-compatible — Phase 14]
```

- Which adapter is used is decided by **configuration and feature flags** (platform plus tenant). Turning a service on later = add keys in `.env`, flip the flag, and run its tests. No business code changes.
- Disabled adapters return a typed `NOT_ENABLED` result. The UI shows a "Coming soon" badge. Nothing is ever faked. (ADR-0004)
- Status of each integration and how to enable it: `INTEGRATIONS.md`. Distance strategy: ADR-0008.

## 10. Frontend (Web app)
- **Next.js App Router with TypeScript and Tailwind.** Customer pages are server-rendered for speed and SEO. Dashboards are interactive client pages.
- **Tenant theming:** the tenant's branding is loaded per request (cached) and applied as CSS variables (design tokens). Branding is data, not code (`DESIGN_PRINCIPLES.md`).
- **i18n:** all text comes from translation files (English now, Hindi later). The library is chosen in Phase 2.
- **Auth in the browser:**
  - Tokens live in httpOnly, Secure, SameSite cookies, so page JavaScript can never read them.
  - State-changing requests also carry a CSRF token.
- **Design:** an own component library. The 3 visual directions are proposed in Phase 10 before building the customer site.
- **Accessibility and performance:** WCAG 2.1 AA, and Lighthouse ≥ 90 on mobile (NFR-PERF-02).

## 11. Cross-cutting concerns
| Concern | Approach |
|---|---|
| Configuration | All settings come from environment variables. They are validated at startup, and the app refuses to start if any is wrong or missing. `.env.example` is committed; `.env` never is. |
| Errors | One global error handler. Each error has a stable code (e.g. `INVALID_STATUS_TRANSITION`) and a safe message. Internal details are logged, never shown. |
| Response format | `{ data, meta }` for success, and `{ error: { code, message, details, requestId } }` for failure. Defined in `06-API-ARCHITECTURE.md`. |
| Logging | Structured (JSON) logs with request id, tenant id and user id. No passwords, tokens or full personal data. |
| Validation | Every input is validated with DTO classes (NestJS standard). Unknown fields are rejected. |
| Security | Rate limits, secure headers, CORS only for known origins, CSRF, file checks. See `07-SECURITY-TENANT-ISOLATION.md`. |
| Audit | One audit service is used by every module for security- and money-relevant actions. Audit records are append-only. |
| API docs | Swagger/OpenAPI is generated from code, at `/api/docs` (disabled or protected in production). |
| Testing | Unit (engine, state machine), integration (with a real local PostgreSQL), API (HTTP), authorization and tenant-isolation suites. CI runs on GitHub Actions. |

## 12. Environments

| | Local development (now) | Production (Phase 14, needs approval) |
|---|---|---|
| Machine | Owner's Windows PC | DigitalOcean (size and cost proposed in Phase 14) |
| How it runs | Native Windows: Node.js, PostgreSQL 16+, Memurai/Redis, Mailpit `.exe` | Docker containers behind Nginx with TLS |
| Database | Local PostgreSQL, localhost only | PostgreSQL (managed or self-hosted, decided in Phase 14), private network only, daily backups |
| Email | Mailpit (fake inbox at localhost) | Real provider chosen with owner approval |
| Files | Local folder outside the web root | S3-compatible storage |
| Cost | ₹0 | Shown and approved before anything is created |

All local services listen on **localhost only**. Database and Redis ports are never open to the internet in any environment. Dockerfiles are not written before Phase 14 (they could not be tested on the owner's PC).

## 13. Growth path (only when needed)
1. **Now:** one API process, one worker, one database. This is plenty for 2–3 tenants and ~10 vehicles each.
2. **More tenants:** run more API and worker copies (they hold no state). Shared rate-limit counters live in Redis.
3. **Heavy reports:** add a read replica for reports.
4. **Very large scale:** split hot tables by tenant, or move one module out into a service. Only with an ADR and owner approval (ADR-0001).

Every index starts with `tenant_id`, and no code depends on "there is only one tenant". This keeps all these steps open.

## 14. Library choices
These are proposed here and confirmed in Phase 2, with a one-line reason for each:

| Need | Proposal | Why |
|---|---|---|
| Password hashing | argon2 (argon2id) | Current best-practice slow hash (ADR-0006, written with the security document) |
| Queue | BullMQ | Required by the stack; reliable retries |
| Decimal math | Prisma `Decimal` (decimal.js) | Exact money arithmetic; already part of Prisma |
| Validation | class-validator / class-transformer | NestJS standard DTO validation |
| API docs | @nestjs/swagger | Generates OpenAPI from the code |
| Email | Nodemailer (SMTP) | Works with Mailpit locally and almost any provider later |
| Tests | Jest + Supertest (API) | NestJS default; no extra learning |
| i18n, PDF, logging | Chosen in the phase that needs them | Fewer dependencies up front |

## 15. ADR index
| ADR | Title | Status |
|---|---|---|
| 0001 | Modular monolith | Accepted |
| 0002 | Shared database + tenant_id + PostgreSQL RLS | Accepted |
| 0003 | Tenant resolution from host (+ header for API clients) | Accepted |
| 0004 | Provider adapters with honest `NOT_ENABLED` | Accepted |
| 0005 | Money, versioned pricing and fare snapshots | Accepted |
| 0006 | Authentication & sessions | Accepted |
| 0007 | Booking state machine; payment status separate | Accepted |
| 0008 | Distance strategy without Google Maps | Accepted |
| 0009 | Native Windows development, no Docker locally | Accepted |
| 0010 | Lean MVP scope | Accepted |
