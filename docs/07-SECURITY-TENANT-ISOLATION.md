# 07 — Security & Multi-Tenant Isolation Plan

| Field | Value |
|---|---|
| Version | 0.2 (Phase 1) |
| Date | 2026-12-12 |
| Status | Reviewed by owner 2026-12-12. v0.2: mandatory Super Admin TOTP with recovery codes; upload rules and 30-day backups approved. ✅ Approved ("PHASE 1 APPROVED", 2026-12-12). |
| Based on | `02-SRS.md`, `03-ARCHITECTURE.md`, `05-DB-SCHEMA-PROPOSAL.md`, `06-API-ARCHITECTURE.md` |
| ADRs | 0002 (RLS), 0003 (tenant resolution), 0006 (auth & sessions) |

**Goal:** no tenant can ever see or change another tenant's data, and no user can do more than their role allows. Money and personal data are handled carefully. Where a security measure depends on the owner (legal review, production accounts), it is stated clearly.

---

## 1. What we protect
| Asset | Why it matters |
|---|---|
| Tenant business data (bookings, fares, customers, drivers) | Competitors' data must never mix; it is the core promise of the SaaS |
| Customer personal data (name, mobile, email, trip locations) | Privacy law (India DPDP Act 2023) and trust |
| Money records (payments, refunds, UTRs, invoices) | Fraud, disputes, accounting |
| Accounts & sessions | Account takeover leads to everything else |
| Super Admin powers | The highest-impact account in the system |
| Secrets (DB passwords, signing keys, future API keys) | Full system compromise if leaked |

## 2. Who might attack, and how (threat model)
| Threat | Example | Main mitigations |
|---|---|---|
| Curious or malicious **tenant user** | Staff of company A changes an id in the URL to see company B's booking | Server-side tenant resolution, membership check, RLS, composite FKs, 404 on foreign ids (§3) |
| **Staff exceeding role** | Booking staff tries to verify their own UPI entry or give a refund | Backend permission guards, "verifier must differ" option, audit log (§5) |
| **Driver** | Opens another driver's trip by guessing the id | Driver endpoints filter by `driver_id = me`, plus UUIDs and tests |
| **Customer** | Views other customers' bookings, or fakes a payment screenshot | Own-data scoping, UTR + manual bank verification rule, unique UTR |
| **Anonymous internet** | Password guessing, booking spam, scraping, XSS, SQL injection | Rate limits, lockout, validation, output encoding, CSP, parameterised queries (§6–§8) |
| **Stolen session / CSRF** | A malicious site makes the browser submit a payment | httpOnly cookies, SameSite, CSRF token, refresh rotation with reuse detection (§4) |
| **Host or header spoofing** | Request to tenant B's host with tenant A's cookie, or a fake `X-Tenant` | Host allow-list, token-tenant must equal resolved tenant (§3) |
| **Leaky caches/jobs/files** | Server-rendered page of tenant A cached and served to B; email job with wrong tenant | Cache keys include tenant, jobs carry and re-set tenant, files are served through the API (§3.3) |
| **Insider / admin misuse** | Super Admin edits tenant data silently | Read-only by default, reasoned "support session", audit (§11) |
| **Supply chain** | Vulnerable npm package | Few dependencies, lockfile, audit in CI, Dependabot (§13) |
| **Infrastructure** (Phase 14) | Open database port, leaked backup | Private network, firewall, encrypted backups, least privilege (§12) |

## 3. Tenant isolation — defence in depth
Each layer would stop a cross-tenant leak **even if the layer before it failed**.

| # | Layer | What it does | Where |
|---|---|---|---|
| L1 | **Edge host allow-list** | Nginx accepts only `*.<platform-domain>`, `admin.<platform-domain>` and verified custom domains. Other hosts are dropped. | Phase 14 (locally: app-level check) |
| L2 | **Tenant resolver** | Host → tenant via `tenant_domains`. Unknown or suspended tenant → stop. The resolved tenant is stored in request context; client-sent ids in body or query are ignored. | Phase 4 |
| L3 | **Token ↔ tenant match** | The access token carries `tenantId`. It must equal the resolved tenant, otherwise **404** and a security log entry. For `X-Tenant` (mobile, later), the header must match the token. | Phase 3–4 |
| L4 | **Permission + ownership guards** | Every route declares its permission. Drivers and customers are further limited to their own records. | Phase 3+ |
| L5 | **Tenant-scoped repositories** | Every repository method takes the tenant from context, never from parameters supplied by controllers. | All phases |
| L6 | **PostgreSQL RLS** | `tenant_id = current_setting('app.tenant_id')` on every tenant table with `FORCE ROW LEVEL SECURITY`. The app role has no BYPASSRLS. No context → zero rows. | Phase 4 |
| L7 | **Composite foreign keys** | `(tenant_id, x_id)` references `(tenant_id, id)`, so a row can never point to another tenant's row. | Phase 3–4 |

### 3.1 Rules every developer change must follow
- Never read `tenantId` from the request body, query or a client cookie. Only from request context.
- Never use the platform DB role or `SECURITY DEFINER` functions in tenant code paths.
- Raw SQL is allowed only via Prisma's parameterised tagged templates, and only inside a tenant transaction.
- New tenant table = `tenant_id NOT NULL` + `UNIQUE (tenant_id, id)` + RLS policy + composite FKs + isolation tests, in the **same** migration and pull request. A CI check fails if any table with a `tenant_id` column lacks an RLS policy.
- A foreign id from another tenant always returns **404**, never 403, so it is impossible to learn that the id exists.

### 3.2 Background jobs
- Every job payload contains `tenantId`. The worker sets `app.tenant_id` for the job's transaction exactly like the API does.
- Platform-wide jobs (e.g. subscription reminders) first list tenants via the platform role, then process **each tenant separately** in its own tenant context.

### 3.3 Caches, files, emails, search
| Channel | Rule |
|---|---|
| Next.js / HTTP caches | Cache keys always include the host/tenant. Logged-in or personal pages are `Cache-Control: private, no-store`. Only public tenant branding is cached, keyed by tenant. |
| Redis keys | Prefix `t:<tenantId>:` for tenant data, and `p:` for platform data. |
| Files (logos now, documents later) | Stored under `tenants/<tenantId>/…` with random names. Served via API endpoints that check tenant + permission, or via short-lived signed URLs. A file is never served from a guessable public path. |
| Emails | Built inside the tenant context from that tenant's own template and branding. The sender name is the tenant's name. Tests check that tenant B's data never appears in tenant A's email. |
| Search & lists | Always run through the tenant repository (RLS applies). No cross-tenant search exists, except the Super Admin's tenant list. |
| Logs | Contain `tenantId`, and are never shown to tenants. The tenant audit-log viewer is RLS-scoped. |

## 4. Authentication & sessions (ADR-0006)
| Topic | Decision |
|---|---|
| Password hashing | **argon2id**, starting parameters memory 64 MiB, iterations 3, parallelism 1. Tuned in Phase 3 to about 250–500 ms per hash on the production server size (OWASP minimum is 19 MiB / 2 iterations). |
| Password rules | Minimum 8 characters (no forced symbols), up to 128 characters. Rejects passwords on a local common/breached list (offline file, no external call). No forced periodic change (NIST 800-63B). |
| Login errors | Always "Email or password is incorrect". Same response time whether or not the email exists. |
| Lockout | 5 failures → 15 min lock per account, plus IP rate limits. The owner can unlock staff. |
| Access token | JWT (HS256, 256-bit secret from env), **15 min** life. Contains user id, tenant id, session id, and token version. Sent in an httpOnly, Secure, SameSite=Lax cookie. |
| Refresh token | Random 256-bit opaque value; **only its SHA-256 hash is stored**. 30-day life, rotated on every use. Reuse of an old token = theft signal → the whole session is revoked and the user is told. |
| Revocation | On each request the API checks that the session is not revoked (Redis-cached). Logout, logout-all, password change, deactivation and role change take effect immediately, not after 15 min. |
| Password reset | Single-use link, **30 min**. On success, all sessions are revoked and a "your password was changed" email is sent. |
| Invites | Single-use, **72 h**. |
| Guest booking access | Emailed token → exchanged once for a guest cookie limited to that one booking (`06` §11.1). The token is hashed in the DB and expires when the trip completes plus 🔶 30 days. |
| Super Admin | Separate host `admin.<domain>`, separate cookies, separate `platform_admins` table. Shorter session (🔶 8 h absolute). |
| 2-step verification | **Mandatory TOTP for Super Admin in the MVP** (owner decision 2026-12-12; FR-AUTH-14). Details:<br>• TOTP secret encrypted at rest with a key from env (`TOTP_ENCRYPTION_KEY`).<br>• Codes valid for one 30-second step, with ±1 step tolerance; a used code cannot be used again.<br>• Code attempts rate-limited (5/min) and count toward lockout.<br>• 10 single-use **recovery codes**, shown once and stored hashed. Use triggers an alert email.<br>• Break-glass reset only by a server-side command, audit-logged.<br>Optional TOTP for tenant Owners/Managers: Later. |
| Mobile OTP | "Coming soon" (`NOT_ENABLED`). |

## 5. Authorization
- **Deny by default:** a global guard rejects any route without an explicit `@Permission(...)` or `@Public()` marker. A test walks all routes and fails if one has neither.
- **Permissions are checked in the backend for every request.** The frontend only hides buttons.
- **Ownership rules:**
  - Driver endpoints add `driver_id = currentDriver`.
  - Customer endpoints add `customer_id = currentCustomer`.
  - Guest cookie → that single booking only.
- **Plan modules:** a module not in the tenant's plan returns `403 MODULE_NOT_IN_PLAN`. Plan limits (vehicles, staff) are checked on create.
- **Privilege boundaries:**
  - The Owner role cannot be removed from the last owner.
  - Managers cannot grant permissions they don't have, cannot edit the Owner, and cannot touch subscription/billing.
  - No tenant permission ever grants platform access.
- **Money controls:**
  - `payment.verify` requires the explicit attestation tick (bank/UPI app checked).
  - Optional "verifier must differ from recorder".
  - Refunds can never exceed the verified amount paid.
  - Overrides need a reason.
  - All of these are audit-logged.

## 6. Input, output & web security
| Risk | Control |
|---|---|
| Invalid / malicious input | DTO validation (types, lengths, ranges, enums, formats). Unknown fields rejected. Body size limits. |
| SQL injection | Prisma parameterised queries only. Raw SQL only through tagged templates. A lint rule bans `$queryRawUnsafe`/`$executeRawUnsafe`. |
| XSS | React escapes output by default. Policy pages are rich text: Markdown is rendered with an allow-list sanitiser, raw HTML is never stored, and `dangerouslySetInnerHTML` is banned except in the one sanitised renderer. |
| Content-Security-Policy | Strict CSP: `default-src 'self'`, no inline scripts (nonces), `img-src 'self' data:`, `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`. Tenant logos are served from our own origin. |
| Other headers | HSTS (production), `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` (camera/mic/geolocation off), `X-Frame-Options: DENY`. Via helmet (NestJS) and Next.js headers config. |
| CSRF | SameSite cookies **plus** double-submit CSRF token on every state-changing request. |
| CORS | The website calls the API same-origin, so CORS is **off** by default. Only the admin panel and future mobile apps get an explicit allow-list. Never `*` with credentials. |
| Open redirects | Post-login redirects are only allowed to relative paths on the same host. |
| Clickjacking | `frame-ancestors 'none'`. |
| Email header injection | Name and subject fields are stripped of line breaks, and the email library builds the headers. |
| wa.me links | The message text is URL-encoded and built server-side from booking data. Users cannot inject arbitrary URLs. |

## 7. Abuse & rate limiting
- Rate limits per `06` §9 (Redis-backed, so they work across several processes).
- Login lockout. Forgot-password and registration responses are identical whether or not the email exists.
- Public booking spam: rate limits + a honeypot field + email verification for registered accounts. Guest bookings land as `BOOKING_REQUESTED` and do nothing until staff act.
- A free CAPTCHA option (needs an account) is listed as **Later**, only if spam appears.
- Quote endpoint: rate-limited. It returns only the tenant's own published prices, which are public anyway.

## 8. File uploads (MVP: tenant logo and hero image only; logo built in Phase 6, ADR-0015 §6)
| Control | Value |
|---|---|
| Allowed types | PNG, JPEG, WebP, checked by **file content (magic bytes)**, not by name or claimed type. **SVG not allowed**, because it can carry scripts. |
| Size | Max 2 MB (owner-approved), max 4000 × 4000 px |
| Storage | Outside the web root. Random file name. Path `tenants/<tenantId>/branding/`. |
| Serving | Through the API with the correct `Content-Type`, `X-Content-Type-Options: nosniff`, and `Content-Disposition` where suitable |
| Later (documents) | PDF/image allow-list, page/size limits, antivirus scan (e.g. ClamAV, free) before a file becomes available, access only with `fleet.read` in the same tenant |

## 9. Secrets & configuration
- Secrets come only from environment variables. `.env` is git-ignored. `.env.example` has placeholders only.
- The app validates all required config at startup and **refuses to start** with missing, weak or placeholder secrets (e.g. a JWT secret shorter than 32 bytes, or the default from the example).
- Separate secrets per environment (dev / CI / production). Production secrets are never on the owner's PC.
- CI runs a **secret scanner** on every push, so an accidentally committed key fails the build. It runs only in GitHub Actions, with nothing installed locally.
- Rotation: JWT secret and DB passwords can be rotated. Rotating the JWT secret logs everyone out, which is acceptable.
- Future API keys (Razorpay, Maps, SMS) are entered only in production `.env` or a secret store, never in chat, code or GitHub.

## 10. Personal data & privacy
| Item | Plan |
|---|---|
| Collect only what is needed | Customer: name, mobile, email, trip details. Driver: licence details. No Aadhaar or ID numbers in the MVP. |
| Purpose & notice | Privacy policy page (template, lawyer review required) linked on the booking form. |
| Access | Only the tenant's staff with permission. Drivers see customer contact only per the tenant setting, for their own trips. |
| Logs | No passwords, tokens, full mobile numbers or emails in application logs (masked: `98******21`). Request bodies of auth and payment routes are never logged. |
| Deletion | Customer request → anonymisation (`05` §7). Accounting records kept as legally required (to be confirmed by CA). |
| Encryption in transit | HTTPS everywhere in production (TLS 1.2+). Database connections over TLS or a private network. |
| Encryption at rest | Production disk/managed-DB encryption and encrypted backups (Phase 14). |
| Breach handling | See §15. DPDP obligations to notify are confirmed with a lawyer before launch. |

## 11. Super Admin safeguards
- A separate host, login, cookies and table. The admin host should later be IP-restricted if practical.
- **Read-only** view of tenant data by default.
- Editing tenant data requires a **support session** with a written reason. It is time-limited (🔶 60 min), every action in it is audit-logged, and the tenant owner can see these entries in their audit log.
- Suspension and reactivation are always manual, with a reason (owner decision).
- 2-step verification (TOTP) is **mandatory**, with recovery codes and break-glass reset (§4).
- **Built in Phase 5 (ADR-0014 §4):** reading a company's data runs *as that company* (TenantDb + RLS, one company at
  a time); the platform role still has no access to tenant business tables. Changes need the admin's own open support
  session (reason 10–500 characters, 60 minutes, one per admin and company); without it `403 SUPPORT_SESSION_REQUIRED`
  (test T20). Start, end and every change are written to the company's own audit log with the session id, and every
  company (every plan) sees its support sessions at `GET /tenant/support-access`.

## 12. Database & infrastructure security
| Item | Local dev (now) | Production (Phase 14) |
|---|---|---|
| Network | All services bind to `127.0.0.1` | DB and Redis on a private network only; firewall allows 80/443 (and SSH with keys only, from restricted IPs) |
| DB roles | `taxi_migrator` (owner) and `taxi_app` (no BYPASSRLS, no DDL) from day one | Same, plus a read-only role for reports if needed |
| Redis | Password set, localhost only | Password + private network, not exposed |
| Backups | Not needed for dev data | Daily encrypted backups, kept **30 days** (owner-approved), **restore tested** before launch and quarterly |
| OS / patches | Owner's PC as is | Automatic security updates, minimal packages, containers run as non-root |
| TLS | Not needed on localhost | Wildcard certificate for `*.<platform-domain>` (free via Let's Encrypt, DNS validation) |

## 13. Dependencies & supply chain
- Few dependencies; each new major dependency is explained in one line and needs a reason (`CLAUDE.md` rule 15).
- Lockfile committed. CI uses `npm ci`, so exact versions are installed.
- `npm audit` (high/critical fail the build) and GitHub Dependabot alerts (free) are enabled in Phase 2.
- No install scripts from unknown packages. Popular, maintained packages are preferred.

## 14. Audit logging (what is recorded)
| Area | Events |
|---|---|
| Auth | Login success/failure, lockout, logout-all, password reset/change, invite accepted, session revoked, refresh-token reuse detected |
| Access control | Role or permission change, staff deactivation, force logout, cross-tenant access attempt (security log) |
| Tenant & platform | Tenant created/suspended/reactivated, plan/module changes, subscription payment, support session start/end, platform settings change |
| Pricing | New pricing/tax/cancellation-policy version, quote override (with reason) |
| Bookings | Every status change (also in history), assignment/unassignment, trip actuals correction |
| Money | Payment recorded, verified (with attestation), rejected, refund, invoice issued |
| Privacy | Customer anonymised, data export (Later) |

Audit rows are append-only (the app role has no UPDATE/DELETE). Retention: 🔶 3 years, pending the CA's answer.

## 15. Incident response (basic, for a small team)
1. **Contain:** suspend the affected tenant or user, revoke sessions, rotate the affected secrets.
2. **Investigate:** audit logs + application logs by `requestId` and `tenantId`.
3. **Fix & test:** patch, add a regression test, and deploy through CI.
4. **Inform:** affected tenants (and authorities if required by law; lawyer to confirm the DPDP process).
5. **Record:** a short incident note in `docs/incidents/` with cause and prevention.

## 16. Security decisions
| # | Question | Status |
|---|---|---|
| 1 | TOTP 2-step verification for Super Admin | ✅ **Mandatory in MVP, with recovery codes** (owner 2026-12-12) |
| 2 | Logo upload rules (PNG/JPG/WebP, 2 MB, no SVG) | ✅ Approved (owner 2026-12-12) |
| 3 | Production backup retention | ✅ 30 days of daily backups (owner 2026-12-12) |
| 4 | Audit-log retention period | ⏳ 3 years proposed, pending CA advice |
| 5 | Optional TOTP for tenant Owners/Managers | Later (after MVP) |

## 17. Tenant-isolation test matrix (mandatory, Phase 4 onwards)
Every row runs in CI with **two seeded tenants (A and B)**. A test passes only if access is denied as described.

| # | Attack | Expected result |
|---|---|---|
| T1 | A's staff `GET` a B resource by id (booking, customer, vehicle, driver, payment, invoice, quote, route, pricing rule, user) | 404 |
| T2 | A's staff list endpoints with B's ids as filters (e.g. `?customerId=<B>`) | Empty list |
| T3 | A's staff `PATCH`/`DELETE` a B resource | 404; B's row unchanged (verified directly in DB) |
| T4 | A's staff create a record that **references** a B id (booking with B's customer, assignment with B's vehicle, payment on B's booking) | 404 / 400; nothing inserted |
| T5 | A's staff call action endpoints on a B booking (confirm, assign, cancel, verify payment, issue invoice) | 404; no state change, no email sent |
| T6 | A's cookie sent to **B's host** | 404/401; security log entry |
| T7 | Body or query contains `tenantId=<B>` | Ignored; operates on A only |
| T8 | Mobile-style `X-Tenant: B` with A's token | 404; logged |
| T9 | Random UUID / sequential booking-number guessing | 404, with no timing or message difference between "exists elsewhere" and "doesn't exist" |
| T10 | Driver of A opens another A driver's trip, and B's trip | 404 both |
| T11 | Customer of A opens another customer's booking; guest cookie used for another booking | 404 |
| T12 | **DB-level:** with `app.tenant_id = A`, raw SELECT/INSERT/UPDATE/DELETE on B's rows in every tenant table | 0 rows / policy violation |
| T13 | **DB-level:** no tenant context set | 0 rows from every tenant table |
| T14 | Worker job for A cannot load B's data; reminder job iterates tenants separately | Verified |
| T15 | Server-rendered public page / cached branding for A never shows B's content (request both hosts alternately) | Verified |
| T16 | File URL of B's logo/document requested from A's host or session | 404 |
| T17 | A's email (template + data) never contains B's data | Verified |
| T18 | Suspended tenant: staff login and API calls fail; public site shows a neutral page | Verified |
| T19 | Unique constraints are per tenant (same vehicle reg. no. or UTR in A and B both allowed) | Verified |
| T20 | Super Admin read-only view cannot write without a support session | 403 |

**Authorization test matrix** (Phase 3 onwards): for every endpoint, each role without the permission → 403, and with the permission → success. This is generated from the route/permission metadata, so a new endpoint cannot be forgotten.

## 18. Security work per phase
| Phase | Security deliverables |
|---|---|
| 2 | `.env` validation, gitignore, CI with lint/typecheck/tests, `npm audit`, secret scan, Dependabot, security headers skeleton |
| 3 | argon2id, sessions, refresh rotation, lockout, rate limits, CSRF, deny-by-default guard, auth audit events, authorization test matrix, **Super Admin TOTP + recovery codes + break-glass command** |
| 4 | RLS + DB roles, composite FKs, tenant resolver, isolation test matrix T1–T20. **Built 2026-12-13** (ADR-0013); results and the rows that wait for later modules: `docs/PHASE4_ISOLATION_PROOF.md` |
| 5 | Super Admin area: platform role may create/edit companies (never delete) and owns plans/subscriptions; new tenant tables under RLS (company reads its own rows only; plans private per company); support sessions + T20; `MODULE_NOT_IN_PLAN` in AccessGuard; platform switches cannot be turned on before "ENABLE <service>". **Built 2026-12-13** (ADR-0014). |
| 6 | Company back office: logo upload by content (magic bytes) with size/pixel limits, stored outside the web root under random names, served only for the company of the host (**T16 ✅**); payment details Owner-only (not delegable, not changeable in a support session), audited with the account number masked, Owners emailed on every change; Owner-only permissions can never be given to another role; no one can give a role with more rights than they have or act on themselves / an Owner; staff limit checked under a per-company lock; deactivation and force logout end sessions at once; customers, pages and payment details under RLS; a company may rename only itself. **Built 2026-12-15** (ADR-0015). |
| 7 | Fleet and drivers: five new tables under FORCE RLS with composite FKs (a vehicle cannot use another company's category, a document another company's vehicle); registration and licence numbers unique per company (T19); vehicle and driver limits checked under per-company locks; overlapping leave refused by an exclusion constraint; driver logins by the staff invitation flow, disabled and logged out at once when the driver is deactivated or deleted; the driver area answers only with the driver linked to the login (T10 part); driver audit entries name changed fields only, never personal values; leave reasons never logged. Document scans: Later (no uploads in Phase 7). **Built 2026-12-16** (ADR-0016). |
| 8 | Pricing and routes: six new tables under FORCE RLS with composite FKs (a rule cannot use another company's category, a version another company's rule); the four version tables are SELECT/INSERT only for the app role, so a saved version (and every quote snapshot that points to it) can never be changed or deleted; money in `numeric` with CHECKs (never negative) and decimal arithmetic in a pure engine that refuses a result whose lines do not add up to the total; GST settings Owner-only (`tax.manage`), never a built-in rate, on only with a GSTIN; Google Maps distance is a disabled provider (`NOT_ENABLED`) with no network code or key; every version, rule switch and route change audited with old and new values. **Built 2026-12-16** (ADR-0017). |
| 9–12 | Each module adds its rows to both matrices. Money controls (Phase 11). Document upload controls (Later). |
| 13 | Full audit: OWASP Top 10 review, dependency audit, re-run of all matrices, header/CSP check, backup/restore plan, report `13-SECURITY-AUDIT-REPORT.md` |
| 14 | Network/firewall, TLS, backups, monitoring, production secrets, restore test |
