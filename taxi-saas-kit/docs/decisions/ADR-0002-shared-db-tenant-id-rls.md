# ADR-0002: Shared database with tenant_id and PostgreSQL Row Level Security

- **Status:** Accepted ("PHASE 1 APPROVED", 2026-12-12)
- **Date:** 2026-12-12

## Context
Tenant isolation is the most critical non-negotiable rule. The platform must support many small tenants cheaply, and a single coding mistake must not leak data between tenants.

## Decision
- All tenants share one PostgreSQL database and schema. Every tenant-owned table has a non-null `tenant_id`.
- Isolation is enforced in **layers**:
  1. The tenant is resolved server-side from the host or header and validated against the user's membership.
  2. Permission guards.
  3. Repositories always scope by tenant.
  4. **PostgreSQL RLS policies** compare `tenant_id` with a transaction-local setting `app.tenant_id`.
- The application connects as a least-privilege role without `BYPASSRLS`. Migrations run as a separate owner role.
- Platform tables (tenants, plans, settings) are reachable only through a separate, explicitly flagged platform context used by Super Admin endpoints.
- Cross-tenant automated tests (read, write, update, delete, ID guessing) are mandatory and run in CI.

## Alternatives considered
- **Database per tenant:** strongest separation, but costly and operationally heavy for thousands of small tenants (migrations × N, connections × N).
- **Schema per tenant:** a middle ground, but migration and connection complexity still grows with tenant count, and Prisma support is awkward.
- **`tenant_id` without RLS:** relies entirely on the application never forgetting a filter. Rejected as a single point of failure.

## Consequences
- Every query must run inside a transaction with the tenant setting. This adds small overhead, measured in Phase 4.
- Prisma needs a client extension plus raw-SQL migrations for policies.
- Indexes and unique constraints include `tenant_id`.
- A very large tenant could later be moved to its own database, as a planned migration.
