# ADR-0012: Phase 3 implementation choices (database & authentication)

- **Status:** Proposed (Phase 3, 2026-12-12), awaiting "PHASE 3 APPROVED"
- **Date:** 2026-12-12
- **Builds on:** ADR-0002 (RLS), ADR-0003 (tenant resolution), ADR-0006 (auth & sessions), ADR-0011 (tooling)

## Context
Phase 3 turns `05-DB-SCHEMA-PROPOSAL.md` and ADR-0006 into code. Several small choices were needed that the
Phase 1 documents did not fix. They are recorded here so later phases build on them knowingly.

## Decisions

### Database & Prisma
- **Prisma 7.10.1** (latest stable; Prisma 8 is still a release candidate) with the `prisma-client` generator
  and the official node-postgres driver adapter (`@prisma/adapter-pg`). The generated client lives in
  `apps/api/src/generated/prisma` (git-ignored, rebuilt by `npm install` / `npm run db:generate`).
- **Partial unique indexes** (soft delete) use Prisma's `partialIndexes` preview feature, so the schema and the
  migrations never drift. A CI step (`prisma migrate diff --exit-code`) fails if they do.
- **Raw SQL in migrations** for what Prisma cannot express: CHECK constraints, catalogue rows, grants.
- **Roles:** `scripts/db-setup.mjs` creates `taxi_migrator` (owns tables, runs migrations, no superuser, cannot
  create databases) and `taxi_app` (the API; no superuser, no BYPASSRLS, owns nothing). Passwords come from `.env`.
  Databases: `taxi_dev`, `taxi_test` (wiped by tests), `taxi_shadow` (Prisma's scratch DB).
- **Grants:** `taxi_app` gets SELECT/INSERT/UPDATE/DELETE on ordinary tables, **read-only** on `modules` and
  `permissions`, **append-only** on `audit_logs`, and no access to `_prisma_migrations`. New tables get CRUD by
  default (`ALTER DEFAULT PRIVILEGES`); immutable tables revoke UPDATE/DELETE in their own migration.
- **Interim:** `taxi_app` can still write platform tables (`tenants`, `platform_admins`). Phase 4/5 moves these to a
  separate platform path as planned in `05` §4. RLS policies arrive in Phase 4 (ADR-0002); until then every
  tenant query filters by the server-resolved `tenant_id` in code.
- **Schema additions vs `05`:** `auth_sessions.absolute_expires_at` (hard 8-hour end of Super Admin sessions).
  `auth_tokens.booking_id` and the GUEST_BOOKING rule are deferred to Phase 9, when `bookings` exists.
  Tables used only by later phases (`tenant_settings`, subscriptions, etc.) are created in those phases.

### Authentication
- **Tokens in cookies only.** No tokens in response bodies; no `Authorization: Bearer` support until the mobile apps
  (Phase 15) need it. Less surface now.
- **Cookie scope:** access `taxi_at` (Path `/api`, SameSite=Lax, 15 min), refresh `taxi_rt` (Path `/api/v1/auth`,
  SameSite=Strict, 30 days). `06` suggested `/api/v1/auth/refresh` for the refresh cookie; `/api/v1/auth` is used so
  that **logout** can also find and revoke the session after the access token expired. Super Admin uses separate
  cookies `taxi_pat` / `taxi_prt` under `/api/v1/platform`.
- **CSRF:** double-submit token (`GET /auth/csrf` → `taxi_csrf` cookie + `X-CSRF-Token` header) on every
  POST/PUT/PATCH/DELETE, including login.
- **Session check:** every request verifies the JWT, then checks the session is active (Redis cache 5 min, deleted
  on revoke, so revocation is immediate). Permissions are read from the database on each request, so role
  changes apply at once.
- **Deny by default:** a single global `AccessGuard`. Routes must declare `@Public()`, `@Authenticated()`,
  `@RequirePermissions(...)` or `@PlatformAdminOnly()`. A route without one is refused (403), and a test fails
  if any route forgets it.
- **Tenant match:** a token issued for tenant A used on tenant B answers **404** (and is logged), never 403.
- **Lockout:** 5 wrong passwords (or wrong 2-step codes for Super Admins) → 15 minutes. Answers stay generic.
- **Unverified customers may log in and book**; the profile shows `emailVerified: false`. Verification is required only
  to see past guest bookings (FR-AUTH-03; owner decision Q-P3-2).
- **Password hashing:** argon2id, m=64 MiB, t=3, p=1 (tune to 250–500 ms on the production server in Phase 14).
  Tests use cheap settings. Policy: 8–128 characters, not in the offline common-password list (46k entries, NCSC via
  SecLists, MIT), must not contain the email name.
- **Super Admin TOTP:** RFC 6238 implemented in ~80 lines with the RFC test vectors as tests (no `otplib`);
  secret encrypted with AES-256-GCM (`TOTP_ENCRYPTION_KEY`); replay blocked by storing the last used time step;
  recovery codes hashed with argon2id. Challenge state between password and code lives 5 minutes in Redis, max
  5 attempts. QR code via the `qrcode` package.
- **Rate limits:** own Redis fixed-window guard (Lua INCR+PEXPIRE, works on Redis 6.2+), instead of
  `@nestjs/throttler` + a Redis storage adapter. Default 300/min per IP for every route; auth routes stricter (06 §9).
- **Validation:** zod (already used for config) with strict objects instead of class-validator/class-transformer
  (`06` §8 mentioned class-validator). Same behaviour: unknown fields rejected, per-field errors. Swagger schemas are
  generated from the zod schemas.
- **Email:** `MailSender` interface; SMTP implementation (Mailpit locally). Sent within the request for now; a
  queue with retries arrives in Phase 11. Failures that must not change the answer (forgot-password, register) are
  logged as errors, never hidden.
- **Tenant resolution (interim):** host → `tenant_domains`, else `X-Tenant` slug. Phase 4 adds caching, strict host
  allow-listing and RLS.
- **Mobile numbers:** stored in E.164. Indian mobiles must be 10 digits starting 6–9 (with or without `+91`);
  foreign numbers need `+` and the country code (owner decision Q-P3-3). One shared zod rule (`mobileField`).
- **Role templates** live in `packages/shared/src/permissions.ts` (`DEFAULT_ROLE_PERMISSIONS`) and are created per
  tenant by `ensureSystemRoles()`. The permission catalogue in the database is checked against this file by a test.

## Alternatives considered
- `@nestjs/throttler`, `otplib`, `class-validator`: fine libraries, but each adds dependencies for something small
  that we test directly.
- bcrypt instead of argon2: argon2 installed cleanly on Windows from prebuilt binaries, so ADR-0006's first
  choice stands.

## Consequences
- New npm dependencies (all free, MIT/Apache): `@prisma/client`, `@prisma/adapter-pg`, `pg`, `prisma` (dev),
  `argon2`, `@nestjs/jwt`, `ioredis`, `cookie-parser`, `nodemailer`, `qrcode`. `effect` (inside the Prisma CLI) is
  pinned to a patched 3.x through `overrides` to clear a high-severity advisory.
- Tests need PostgreSQL and Redis running (`npm run services:start`); they use `taxi_test` and Redis DB 1 only.
- CI starts PostgreSQL 17 and Redis 7 containers with per-run random passwords.
