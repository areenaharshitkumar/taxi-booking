# Phase 4 — Tenant isolation: test proof

| Field | Value |
|---|---|
| Date | 2026-12-13 |
| Commit tested | `455d6cf` (tests) on top of `b6f2f01` (implementation) |
| Machine | Owner's Windows PC, PostgreSQL 17 + Redis 8 (native, localhost) |
| Design | ADR-0013, `07-SECURITY-TENANT-ISOLATION.md` §3 and §17 |

Two demo companies are used everywhere: **A = `bareilly`** ("Demo Taxi Co.") and **B = `demo2`** ("Second Demo Cabs").
Every attack below is made **by A against B**. A test passes only if the attack is **denied**. Where data could have
changed, B's rows are then checked **directly in the database** as the table owner.

## 1. Overall result

```
npm run check   (format → lint → typecheck → build → all tests)
  All matched files use Prettier code style!
  ✓ Compiled successfully
  Test Suites: 15 passed, 15 total
  Tests:       509 passed, 509 total
```
428 tests existed after Phase 3; Phase 4 adds 81. The isolation and settings suites alone: **78 / 78 passed**.

## 2. Isolation matrix (07 §17) — what was tested and the result

| # | Attack | Result | Test (file › name) |
|---|---|---|---|
| T1 | A reads a B record by id | ✅ 404 (own record: 200). Phase 7: categories, vehicles, documents, drivers, leave. Phase 8: pricing rules (and their versions), routes; A changing them by id → 404, B's rows unchanged | tenant-isolation › T1; fleet / drivers › T1; pricing › T1/T3/T4 |
| T2 | A uses B ids as list filters (`?tenantId=`, `?userId=`) | ✅ only A's rows | tenant-isolation › T2 |
| T3 | A revokes (deletes) a B session | ✅ 404; B's row unchanged in DB; B still logged in | tenant-isolation › T3/T5 |
| T4 | A creates a row that points at a B row | ✅ refused by the database (composite FK; trigger cannot see B's session). Phase 7: vehicle with B's category, document for B's vehicle, leave for B's driver, driver linked to B's login. Phase 8: a rule with B's category, a version for B's rule, a package for B's version (database); a rule or a quote with B's category → 400 (API) | rls › T4; fleet-database › T4; fleet › T4; pricing-database › T4; pricing › T1/T3/T4 |
| T5 | A acts on B (revoke, logout with B's refresh cookie) | ✅ no effect; B's session keeps working | tenant-isolation › T3/T5, T5 |
| T6 | A's login cookie on B's site (read + write) | ✅ 404; B unchanged; "Tenant mismatch" logged | tenant-isolation › T6 |
| T7 | `tenantId` of B in the body / query | ✅ body → 400 (rejected), query → ignored; only A affected | tenant-isolation › T7 |
| T8 | `X-Tenant: demo2` with A's login (API host); `X-Tenant` of another tenant on a tenant site; `X-Tenant` on the admin host | ✅ 404 + logged; 404 + logged; ignored | tenant-isolation › T8 (×3) |
| T9 | Guessing ids | ✅ a random UUID and B's real id give **identical** answers (status, code, message) | tenant-isolation › T9 |
| T10 | Driver opens another driver's / B's trip | 🟡 Phase 7: a driver gets 403 on every staff endpoint, the driver area answers only with the driver of the login, and A's driver login on B's site → 404. Trips themselves: Phase 9 | drivers › driver area, T1/T3/T4 |
| T11 | Customer opens another customer's booking / guest cookie | ⏳ Phase 9–10 (bookings do not exist yet) | — |
| T12 | DB: with A's context, SELECT / UPDATE / DELETE / INSERT B rows, move an A row to B — **every tenant table** | ✅ 0 rows or refused; B row counts unchanged | rls › T12 (×5) |
| T13 | DB: no tenant context, or an empty one | ✅ 0 rows from **every** tenant table; setting never leaks on pooled connections (20 alternating runs) | rls › T13 (×4) |
| T14 | Job for A loads B data; parallel jobs for A and B; job without a tenant | ✅ nothing found; never mixed (20 parallel); refuses to run | rls › T14 (×2), tenant-db unit |
| T15 | Public profile of A and B requested alternately (host and `X-Tenant`) | ✅ never mixed; `Vary: Host, X-Tenant` | tenant-isolation › T15 |
| T16 | B's logo/document URL from A | ✅ (Phase 6) A's logo URL on B's host or with `X-Tenant: demo2` → 404; an old logo after replacement → 404. Document scans: Later (FR-FLT-07; Phase 7 stores no files) | owner-company › T16 |
| T17 | Emails of A contain B data | ✅ A's email has only A's name and A's address (and vice versa) | tenant-isolation › T17 |
| T18 | Suspended tenant | ✅ site 403 `TENANT_SUSPENDED`, login 403, existing session 403; A unaffected | tenant-isolation › T18 |
| T19 | Same email in A and B | ✅ two separate accounts allowed. Phase 7: the same registration and licence numbers in A and B | tenant-isolation › T19, database › same email; fleet-database, fleet › T19 |
| T20 | Super Admin writes tenant data without a support session | ✅ **Phase 5:** 403 `SUPPORT_SESSION_REQUIRED`; with a session only for that company, logged in its own audit log | platform-admin › support sessions (T20) |

⏳ = the feature the attack needs does not exist yet. The tests are written with that module (`07` §18). Because the
database checks read the table list from PostgreSQL itself, **every new tenant table is covered by T12/T13 automatically**.

## 3. Rules that protect future work (catalogue checks)
| Check | Result |
|---|---|
| Every table with a `tenant_id` column (11 today) + `tenants` has `ENABLE` **and** `FORCE ROW LEVEL SECURITY` and a `taxi_app` policy | ✅ |
| Every `taxi_app` policy compares with `current_tenant_id()` (the transaction setting) | ✅ |
| `taxi_app` can reach **no** table without RLS except `modules`, `permissions`, `platform_feature_flags` | ✅ |
| `taxi_platform` can reach no table without RLS except those three + the two Super Admin tables | ✅ |
| `taxi_app` and `taxi_platform`: not superuser, **no BYPASSRLS**, cannot create roles | ✅ |
| No `SECURITY DEFINER` functions exist | ✅ |
| `taxi_app` has no access to Super Admin tables and cannot change tenants, feature switches or overrides | ✅ |
| `taxi_platform` cannot read users, roles, tokens, settings; sees only rows without a tenant in shared tables | ✅ |
| Host allow-list: unknown, reserved (`www`, `api`), nested and unknown-company hosts → 404 on every route; custom domain only after verification | ✅ |

## 4. "Do the tests really catch a leak?" (negative check)
On the **test database only**, the RLS policy of `tenant_settings` was replaced by one that allows every tenant
(`USING (true)`), and `rls.e2e-spec.ts` was run:

```
BROKEN: tenant_settings policy now allows every tenant (taxi_test only)
Tests:       7 failed, 16 passed, 23 total
RESTORED: original tenant_settings policy
```
The broken policy was caught by 7 tests. The original policy was put back and the full run in §1 passed afterwards.

## 5. Cost of the database lock
Measured on localhost (500 runs each): a plain query 0.30 ms; a tenant transaction
(`BEGIN` + `set_config` + query + `COMMIT`) 0.75 ms, so about **0.45 ms extra per transaction**. A typical API request
uses 2–4 transactions (session check, permissions, the work), about 1–2 ms in total. That is acceptable for this product.
It will be measured again on the production server size in Phase 14.

## 6. How to repeat this proof
```powershell
npm run services:start
npm run check                     # everything (about 3 minutes)
npm test -w @taxi/api -- test/rls.e2e-spec.ts test/tenant-isolation.e2e-spec.ts test/tenant-settings.e2e-spec.ts src/tenancy
```
CI (GitHub Actions) runs the same tests on every push with fresh PostgreSQL 17 and Redis 7.
