# ADR-0013: Phase 4 implementation choices (multi-tenant foundation)

- **Status:** Proposed (Phase 4 plan accepted by the owner, "OK, defaults theek hain", 2026-12-13). Becomes Accepted with "PHASE 4 APPROVED".
- **Date:** 2026-12-13
- **Builds on:** ADR-0002 (shared DB + RLS), ADR-0003 (tenant resolution), ADR-0012 (Phase 3 database & auth)

## Context
Phase 4 turns the isolation design of `07` §3 and `05` §4 into code: tenant resolution, tenant context, a
tenant-aware database layer, PostgreSQL Row Level Security (RLS), least-privilege database roles, tenant settings,
branding and feature flags, and the isolation test matrix (`07` §17). `05` §4 left two options for the platform
path (a separate platform role, or `SECURITY DEFINER` functions); this ADR fixes that and the other small choices.

## Decisions

### Database roles (three login roles, none of them superuser)
| Role | Used by | Rights |
|---|---|---|
| `taxi_migrator` | `prisma migrate`, the dev seed, tests that prepare or inspect data | Owns every table. **BYPASSRLS** (see below). No superuser, cannot create databases or roles. |
| `taxi_app` | All tenant code paths of the API | NOBYPASSRLS. CRUD only on tenant tables, always filtered by RLS. Read-only: catalogues, `platform_feature_flags`, its **own** `tenants` row and its own `tenant_domains`, `tenant_feature_overrides`. **No access** to `platform_admins` or recovery codes. Append-only audit log. |
| `taxi_platform` (new) | Tenant resolver (host → tenant), Super Admin login, the break-glass command, later Super Admin modules and platform jobs | NOBYPASSRLS. Platform tables (`platform_admins`, recovery codes, read on `tenants`/`tenant_domains`/catalogues/flags). On shared tables it sees **only platform rows** (`tenant_id IS NULL`: Super Admin sessions, refresh tokens, platform audit entries). **No access** to users, roles or any tenant business table. |

- **Why `taxi_migrator` gets BYPASSRLS:** it owns the tables, so it could always `ALTER TABLE … DISABLE ROW LEVEL
  SECURITY` anyway. BYPASSRLS gives it no extra power, and it lets the seed and the tests prepare data and verify
  "B's row is unchanged" directly. The running API **never** uses this role. In production its password is not on the app server (Phase 14).
- **Why a platform role instead of `SECURITY DEFINER` functions:** functions that run with the owner's rights are easy
  to widen by mistake and hard to test. A separate role with explicit grants is visible in one place, and a test
  asserts what it can and cannot do.
- Grants are explicit per table. The Phase 3 rule "new tables get CRUD for `taxi_app` by default"
  (`ALTER DEFAULT PRIVILEGES`) is **removed**: every new table must grant its rights in its own migration.

### Row Level Security
- Every table with a `tenant_id` column (and `tenants` itself, keyed by `id`) has `ENABLE` + `FORCE ROW LEVEL SECURITY`.
- Policies are **per role** (`TO taxi_app`, `TO taxi_platform`). A role without a policy sees nothing.
- `taxi_app` policy: `tenant_id = current_tenant_id()`. The function reads the transaction-local setting
  `app.tenant_id` and returns NULL when it is missing **or empty** (a pooled connection that has run a tenant
  transaction before shows `''`, not NULL). No context → zero rows, never an error, never another tenant's rows.
- `current_tenant_id()` is a plain `STABLE` SQL function, **not** `SECURITY DEFINER`.
- `refresh_tokens` gets a `tenant_id` column (NULL for Super Admin sessions). A trigger copies it from the session on
  insert, so the value can never be chosen by the application; inserting a token for a session the role cannot see fails.
- A test fails if any table with a `tenant_id` column lacks forced RLS or a `taxi_app` policy, or if the app or
  platform role can reach a table without RLS that is not on a short allow-list. Future migrations cannot forget it.

### Tenant resolution (ADR-0003, made strict)
- **Host allow-list** (app level now, Nginx in Phase 14): `PLATFORM_ADMIN_HOST`, the API hosts (`API_HOSTS`, default
  `localhost,127.0.0.1`), `*.<TENANT_BASE_DOMAIN>` and hosts in `tenant_domains`. Any other host → 404 for every route.
- **Tenant host** (`bareilly.localhost`): tenant from `tenant_domains` (custom domains only once verified).
  An `X-Tenant` header that names a different tenant → 404 + security log.
- **API host** (`localhost`, later `api.<domain>`): the tenant comes from `X-Tenant` (slug). After login the token's
  tenant must equal it (404 + log otherwise).
- **Admin host:** platform context only. `X-Tenant` is ignored there (Super Admin access to tenant data is a
  Phase 5 "support session").
- **Reserved subdomains** (`admin, www, api, app, mail, support, help, static, assets, cdn, status, billing`)
  can never be a tenant slug: a database CHECK constraint, and the resolver never maps them to a tenant.
- Lookups are cached in memory for 30 seconds per host or slug. Suspending a tenant clears that tenant's entries at
  once (Phase 5 calls `invalidate`). With more than one API process (Phase 14) a suspension can take up to 30 s to reach
  the others; Redis pub/sub can remove that delay later if needed.

### Tenant context and database access
- A middleware resolves the tenant once per request and stores it with Node's built-in `AsyncLocalStorage`
  (no new dependency). Nothing reads a tenant id from the body, query or cookies.
- `TenantDb` is the only way tenant code reaches the database. `TenantDb.transaction(fn)` opens a transaction, runs
  `SELECT set_config('app.tenant_id', <context tenant>, true)` and then `fn`. `true` = transaction-local, so the
  value cannot leak to the next request on the same pooled connection. Without a tenant context it throws
  (`TENANT_CONTEXT_MISSING`, 500): fail closed.
- The tenant id used is always the one in the request context. A service cannot pass a different tenant id to it.
- `PlatformDb` (role `taxi_platform`) is a separate Prisma client used only by the platform paths above.
- Services keep their explicit `tenantId` filters as a second check (defence in depth, `07` §3 L5).
- Session cache keys move to `t:<tenantId>:sess:<id>` (tenant) and `p:sess:<id>` (platform), as in `07` §3.3.

### Settings, branding and feature flags
- `tenant_settings` (1:1 with `tenants`, PK `tenant_id`) with the typed columns of `05` §3.1; `advance_percent` is
  `numeric(5,2)` and is sent as a string in the API (never a JS float). Branding (colours, tagline) and website
  contact details are typed columns instead of the `jsonb` proposed in `05`, so the database validates them.
- Logo upload is **Phase 6** (owner decision, 2026-12-13).
- `platform_feature_flags` (platform switch per capability; all OFF: sms, whatsapp, push, online_payment,
  google_maps, mobile_otp) and `tenant_feature_overrides` (`05` §3.1). A feature works only if the platform switch
  is ON **and** the tenant has not switched it off. Overrides are written by the Super Admin (Phase 5); tenants can only read them.
- **Plan-module checks** (`403 MODULE_NOT_IN_PLAN`) come in Phase 5 with subscription plans. Every permission already
  belongs to a module, so the guard will derive the module from the route's permission.

## Alternatives considered
- **One app role, with RLS policies that allow a "platform mode" setting:** fewer connections, but one wrong setting
  would open every tenant's data. Rejected.
- **Prisma client extension that wraps every single query in its own `set_config` transaction:** invisible to
  developers, but two extra round-trips per query and confusing with nested transactions. Rejected in favour of explicit
  `TenantDb.transaction` blocks.
- **Third-party "CLS" package for the request context:** Node's `AsyncLocalStorage` is enough.
- **Session-level `SET app.tenant_id`:** leaks between requests through the connection pool. Rejected.

## Consequences
- Every tenant query runs inside a transaction (one extra statement per transaction). Measured on localhost: about 0.45 ms
  extra per transaction, roughly 1–2 ms per API request (`docs/PHASE4_ISOLATION_PROOF.md` §5).
- Owner must re-run `npm run setup:env` and `npm run db:setup` once (new `PLATFORM_DATABASE_URL`, new role),
  then `npm run db:migrate`.
- Migrations now name three roles (`taxi_app`, `taxi_platform`, `taxi_migrator`); `db:setup` must run before `db:migrate` on a new machine.
- Each new tenant table must, in the same migration: add `tenant_id`, `UNIQUE (tenant_id, id)`, composite FKs, enable and
  force RLS, add the `taxi_app` policy, and grant its rights explicitly. The catalogue test enforces the RLS part.
