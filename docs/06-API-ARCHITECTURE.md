# 06 — API Architecture

| Field | Value |
|---|---|
| Version | 0.1 (Phase 1) |
| Date | 2026-12-12 |
| Status | Reviewed by owner 2026-12-12. ✅ Approved ("PHASE 1 APPROVED", 2026-12-12). |
| Based on | `02-SRS.md` v0.2, `03-ARCHITECTURE.md`, `05-DB-SCHEMA-PROPOSAL.md` |

This document defines **how** the API looks and behaves, and lists the planned endpoints per module. Exact request/response fields are generated as Swagger/OpenAPI from the code in each phase.

---

## 1. Principles
- **REST + JSON**, versioned under **`/api/v1/`**. A breaking change means `/api/v2/`, with `v1` kept running until clients move.
- Resource paths are plural nouns in `kebab-case` (`/vehicle-categories`). JSON fields use `camelCase`.
- **Actions that change a booking's status are explicit action endpoints** (`POST /bookings/{id}/confirm`), never `PATCH { status }`. This keeps the state machine in one place (ADR-0007).
- The tenant is **never** part of the URL or body. It comes from the host or `X-Tenant` header and is validated server-side (ADR-0003).
- Every endpoint is **deny by default**: it needs authentication and a named permission unless it is explicitly marked public.
- Money is sent and received as **strings** with 2 decimals (`"1250.00"`), never as numbers. Dates and times use ISO 8601 with offset (`2027-01-15T06:00:00+05:30`). Stored values are UTC.

## 2. API surfaces

| Surface | Base | Who | Auth |
|---|---|---|---|
| Public (customer website) | `<tenant host>/api/v1/public/...` | Anyone on a tenant site | None (rate-limited). Guest-session cookie for guest booking pages. |
| Auth | `<tenant host>/api/v1/auth/...` | All tenant users | Cookie session |
| Customer self-service | `<tenant host>/api/v1/me/...` | Logged-in customers | Cookie session, own data only |
| Driver | `<tenant host>/api/v1/driver/...` | Drivers | Cookie session, own trips only |
| Tenant back-office | `<tenant host>/api/v1/...` | Owner, Manager, Booking Staff, Accountant | Cookie session + permissions |
| Platform (Super Admin) | `admin.<domain>/api/v1/platform/...` | Super Admins | Separate admin session |
| Webhooks | `/api/v1/webhooks/...` | External providers (later) | Signature verification |
| Health | `/api/v1/health`, `/api/v1/health/ready` | Monitoring | None; no details leaked |
| Docs | `/api/docs` | Developers | Dev only, or protected in production |

Future mobile apps use the same tenant endpoints with `Authorization: Bearer <access token>` and `X-Tenant: <slug>` instead of cookies.

## 3. Authentication flow (web)
1. `GET /auth/csrf` sets a CSRF cookie and returns the token.
2. `POST /auth/login { email, password }` with header `X-CSRF-Token`.
   - Success: sets an `access` cookie (httpOnly, Secure, SameSite=Lax, 15 min) and a `refresh` cookie (httpOnly, Secure, SameSite=Strict, Path=`/api/v1/auth/refresh`, 30 days).
   - Returns `{ data: { user, roles, permissions } }`.
3. When the API answers `401 TOKEN_EXPIRED`, the web app calls `POST /auth/refresh`. The refresh token rotates. If an old one is reused, the whole session is revoked.
4. `POST /auth/logout` revokes this session. `POST /auth/logout-all` revokes every session of the user.
5. All state-changing requests (POST/PUT/PATCH/DELETE) from the browser must carry `X-CSRF-Token` matching the cookie (double-submit). Bearer-token clients don't need it.

Details and threat analysis: `07-SECURITY-TENANT-ISOLATION.md` and ADR-0006.

## 4. Request pipeline (order of checks)
`rate limit → request id → tenant resolution → authentication → tenant/membership match → plan-module check → permission guard → DTO validation → handler → service rules → DB (RLS) → audit → response`

## 5. Response format

**Success**
```json
{ "data": { "id": "…", "bookingNo": "BK-2026-000123", "status": "CONFIRMED" } }
```
**List**
```json
{
  "data": [ { "...": "..." } ],
  "meta": { "page": 1, "pageSize": 20, "total": 134, "totalPages": 7 }
}
```
**Error**
```json
{
  "error": {
    "code": "ASSIGNMENT_CONFLICT",
    "message": "This vehicle is already assigned to booking BK-2026-000118 from 15 Jan 06:00 to 15 Jan 19:00.",
    "details": { "conflictingBookingId": "…", "resource": "vehicle" },
    "requestId": "req_7f3a…"
  }
}
```
- `message` is safe to show to users, and it is translatable: the server returns a message key, and the web app shows the localised text.
- Stack traces and SQL details are never returned. They go to the server log with the same `requestId`.
- Validation errors list each field: `details: { fields: [{ field: "passengers", code: "MAX", message: "…" }] }`.

## 6. HTTP status & error codes
| HTTP | Code(s) | When |
|---|---|---|
| 400 | `VALIDATION_FAILED`, `PASSENGERS_EXCEED_SEATS`, `LEAD_TIME_TOO_SHORT`, `ATTESTATION_REQUIRED`, `UTR_REQUIRED` | Bad input |
| 401 | `UNAUTHENTICATED`, `TOKEN_EXPIRED`, `INVALID_CREDENTIALS` | Not logged in or bad login (generic message) |
| 403 | `FORBIDDEN`, `MODULE_NOT_IN_PLAN`, `PLAN_LIMIT_REACHED`, `TENANT_SUSPENDED`, `VERIFIER_MUST_DIFFER`, `CSRF_INVALID` | Logged in but not allowed |
| 404 | `NOT_FOUND` | Missing **or belongs to another tenant** (never reveals which) |
| 409 | `INVALID_STATUS_TRANSITION`, `ASSIGNMENT_CONFLICT`, `DRIVER_UNAVAILABLE`, `VEHICLE_NOT_AVAILABLE`, `DUPLICATE_UTR`, `ADVANCE_NOT_VERIFIED`, `QUOTE_EXPIRED`, `REFUND_EXCEEDS_PAID`, `ACTUALS_LOCKED`, `ALREADY_EXISTS`, `STALE_UPDATE` | Conflicts with current state |
| 422 | `IDEMPOTENCY_KEY_REUSED` | Same key, different request body |
| 429 | `RATE_LIMITED` | Too many requests (`Retry-After` header) |
| 501 | `NOT_ENABLED` | A "Coming soon" integration was called |
| 500 | `INTERNAL_ERROR` | Unexpected error (logged with requestId) |

The full list of codes lives in `packages/shared`, so the frontend and backend use the same names.

## 7. Lists: pagination, filtering, sorting
- `?page=1&pageSize=20` (default 20, **max 100**). Large exports use dedicated endpoints (Later).
- Filters are plain query params: `?status=CONFIRMED&status=DRIVER_VEHICLE_ASSIGNED&pickupFrom=2027-01-01&pickupTo=2027-01-31&driverId=…`. Only filters documented in Swagger are allowed; unknown ones give a 400.
- Search: `?q=` (booking number, customer name or mobile; min 3 characters).
- Sort: `?sort=-pickupAt,bookingNo` (`-` = descending). Only whitelisted fields can be sorted. The default sort is stable (`createdAt desc, id`).

## 8. Validation, idempotency & concurrency
- **Validation:** DTO classes with class-validator. `whitelist` and `forbidNonWhitelisted` are on, so unknown fields are rejected. Body size limit is 🔶 100 KB, except uploads (Later).
- **Idempotency:** `Idempotency-Key: <uuid>` header is **required** on:
  - `POST /public/bookings`
  - `POST /bookings`
  - `POST …/payments`
  - `POST …/refunds`
  - `POST …/invoice`

  A repeated key with the same body returns the original response; with a different body it returns `422`. Keys are kept for 24 h.
- **Concurrency:**
  - Status actions lock the booking row.
  - Assignments rely on the database exclusion constraint.
  - Editable resources (settings, vehicles, customers) send `version` (their `updatedAt`). A stale update returns `409 STALE_UPDATE` instead of silently overwriting someone else's change.

## 9. Rate limits (🔶 starting values, tuned in Phase 13)
| Endpoint group | Limit |
|---|---|
| `POST /auth/login` | 5 / min per IP + account lockout (5 failures → 15 min) |
| Forgot password / register / resend verification | 3 / 15 min per IP and per email |
| `POST /public/quotes` | 30 / min per IP |
| `POST /public/bookings`, guest UTR submit | 5 / 10 min per IP |
| Authenticated back-office | 300 / min per user |
| Everything else public | 120 / min per IP |

Counters are kept in Redis, so limits hold across several API processes.

## 10. Permission catalogue
Each endpoint below names one permission. Default role bundles follow SRS §4.N; the Owner can adjust Manager/Staff/Accountant bundles.

| Area | Permissions |
|---|---|
| Company | `company.read`, `company.update`, `branding.update`, `website.update`, `settings.read`, `settings.update`, `pages.manage`, `subscription.read` |
| Staff & roles | `staff.read`, `staff.manage`, `roles.manage`, `sessions.force_logout` |
| Customers | `customer.read`, `customer.manage`, `customer.anonymise` |
| Fleet & drivers | `fleet.read`, `fleet.manage`, `driver.read`, `driver.manage` |
| Pricing | `pricing.read`, `pricing.manage`, `tax.manage`, `cancellation_policy.manage`, `route.read`, `route.manage` |
| Quotes & bookings | `quote.create`, `quote.override`, `booking.read`, `booking.create`, `booking.update`, `booking.confirm`, `booking.reject`, `booking.cancel`, `booking.assign`, `trip.operate`, `trip.correct` |
| Payments & invoices | `payment.read`, `payment.record`, `payment.verify`, `payment.refund`, `refund.override`, `invoice.read`, `invoice.issue` |
| Other | `notification.settings`, `notification.read`, `audit.read`, `dashboard.read` |
| Driver (scoped to own trips) | `driver_portal.access` |
| Customer (scoped to own data) | `customer_portal.access` |

Super Admin endpoints check `platform_admin` identity plus a platform permission (e.g. `platform.tenants.manage`). Tenant permissions never grant platform access.

## 11. Endpoint map
Legend: **MVP** unless marked *(Later)* or *(Soon)*. "Perm" = required permission.

### 11.1 Public (customer website, tenant from host)
| Method & path | Purpose |
|---|---|
| `GET /public/site` | Tenant branding, contact, categories, enabled features, "coming soon" flags |
| `GET /public/pages/{slug}` | Terms / privacy / cancellation / about |
| `GET /public/cities?q=` | City suggestions from the tenant's route table |
| `POST /public/quotes` | Estimate fares for all categories. Returns quotes, or `quoteOnRequest: true` when the route is unknown. |
| `POST /public/bookings` | Create a booking (guest or logged-in). Idempotency-Key required. |
| `POST /public/guest-access` | Exchange the emailed guest token for a short-lived guest cookie bound to that one booking. This keeps the token out of URLs and server logs after first use. |
| `GET /public/guest-booking` | View the guest's booking (status, quote, payment instructions) |
| `POST /public/guest-booking/payments` | Submit a UPI/bank UTR (creates PENDING_VERIFICATION) |
| `POST /public/guest-booking/cancel` | Cancel per policy (shows the refund outcome first via `?preview=true`) |

### 11.2 Auth
| Method & path | Purpose |
|---|---|
| `GET /auth/csrf` | CSRF token |
| `POST /auth/login`, `/auth/refresh`, `/auth/logout`, `/auth/logout-all` | Session lifecycle |
| `POST /auth/register` | Customer self-registration |
| `POST /auth/verify-email` | Confirm email |
| `POST /auth/forgot-password`, `/auth/reset-password` | Reset flow (always "if the email exists, we sent a link") |
| `POST /auth/accept-invite` | Staff/driver/owner set password from invite |
| `GET /auth/me` | Current user, roles, permissions, tenant |
| `GET /auth/sessions`, `DELETE /auth/sessions/{id}` | Manage own sessions |
| `POST /auth/otp/request` *(Soon)* | Returns `501 NOT_ENABLED` |

### 11.3 Customer self-service (`customer_portal.access`, own data only)
`GET/PATCH /me/profile` · `GET /me/bookings` · `GET /me/bookings/{id}` · `POST /me/bookings/{id}/payments` (UTR) · `POST /me/bookings/{id}/cancel` · `GET /me/invoices/{id}/pdf` · `POST /me/deletion-request`

### 11.4 Driver portal (`driver_portal.access`, own trips only)
| Method & path | Purpose |
|---|---|
| `GET /driver/trips?scope=upcoming\|history` | My trips |
| `GET /driver/trips/{id}` | Trip details (customer contact per tenant visibility setting) |
| `POST /driver/trips/{id}/start` | `{ startKm }` |
| `POST /driver/trips/{id}/complete` | `{ endKm, expenses[] }` |
| `POST /driver/trips/{id}/cash-collected` | `{ amount }` → PENDING_VERIFICATION payment |

### 11.5 Tenant back-office
| Method & path | Perm |
|---|---|
| **Company & settings** | |
| `GET /company` · `PATCH /company` | `company.read` · `company.update` |
| `PATCH /company/branding` · `PATCH /company/website` | `branding.update` · `website.update` |
| `GET /settings/booking` · `PATCH /settings/booking` | `settings.read` · `settings.update` |
| `GET /pages` · `PUT /pages/{slug}` | `pages.manage` |
| `GET /subscription` | `subscription.read` |
| `GET /integrations/status` | `settings.read` (shows enabled / coming soon) |
| **Staff & roles** | |
| `GET /staff` · `POST /staff` (invite) · `PATCH /staff/{id}` · `POST /staff/{id}/deactivate` | `staff.read` · `staff.manage` |
| `POST /staff/{id}/force-logout` | `sessions.force_logout` |
| `GET /roles` · `PUT /roles/{id}/permissions` | `staff.read` · `roles.manage` |
| **Customers** | |
| `GET /customers` · `POST /customers` · `GET /customers/{id}` · `PATCH /customers/{id}` | `customer.read` / `customer.manage` |
| `GET /customers/lookup?mobile=` | `customer.read` (duplicate warning) |
| `POST /customers/{id}/anonymise` | `customer.anonymise` |

**As built in Phase 6 (ADR-0015).** Company endpoints kept the `/tenant/...` prefix used since Phase 4:
`GET/PATCH /tenant/profile` (`company.read`/`company.update`: names, GSTIN) ·
`PATCH /tenant/website` (+ hero text) · `POST/DELETE /tenant/logo` (`branding.update`, multipart, 2 MB) ·
`GET /tenant/payment-details` (`company.read`) · `PUT/DELETE /tenant/payment-details` (**`payment_details.manage`,
Owner only**) · `GET /tenant/pages` · `PUT /tenant/pages/{slug}` · `POST /tenant/pages/{slug}/reset` ·
`POST /tenant/pages/{slug}/reviewed` (`pages.manage`) · `POST /tenant/settings/confirm` (`settings.update`) ·
`GET /tenant/setup-checklist` (`company.read`) · `GET /tenant/dashboard` (`dashboard.read`).
Staff, roles and customers use the paths above, plus `POST /staff/{id}/reactivate` and
`POST /staff/{id}/resend-invite` (`staff.manage`). Public: `GET /public/logo/{file}` (current logo of the company
of the host only, else 404) and `GET /public/pages/{slug}`. New error codes: `PLAN_LIMIT_REACHED` (staff limit),
`FILE_TOO_LARGE` (413), `FILE_TYPE_NOT_ALLOWED` (415). `GET /auth/me` also lists the company's enabled modules.
| **Fleet** | |
| `GET/POST /vehicle-categories` · `PATCH/DELETE /vehicle-categories/{id}` | `fleet.read` / `fleet.manage` |
| `GET/POST /vehicles` · `GET/PATCH/DELETE /vehicles/{id}` | `fleet.read` / `fleet.manage` |
| `GET/POST /vehicles/{id}/documents` · `PATCH/DELETE /vehicle-documents/{id}` | `fleet.read` / `fleet.manage` |
| `GET /fleet/expiring?days=30` | `fleet.read` |
| **Drivers** | |
| `GET/POST /drivers` · `GET/PATCH/DELETE /drivers/{id}` | `driver.read` / `driver.manage` |
| `POST /drivers/{id}/invite-login` | `driver.manage` |
| `GET/POST /drivers/{id}/unavailability` · `DELETE /driver-unavailability/{id}` | `driver.read` / `driver.manage` |

**As built in Phase 7 (ADR-0016).** All paths above, plus `POST /vehicle-categories/examples` (`fleet.manage`, only
while a company has no categories) and `POST /drivers/{id}/remove-login` (`driver.manage`). `invite-login` takes
`{ email }` (or nothing, to send a pending invitation again) and needs the plan module `portals`.
`GET /fleet/expiring?days=1..90` lists driver licences too when the user has `driver.read`. Lists are not paged (plan
limits keep them small; at most 1 000 rows). `PATCH /vehicles/{id}` and `PATCH /drivers/{id}` accept an optional
`version` (the `updatedAt` the screen loaded) and answer **`409 STALE_UPDATE`** when someone saved in between (§8).
Plan limits answer `403 PLAN_LIMIT_REACHED` with `{ limit: "VEHICLES" | "DRIVERS", max, used }`. Overlapping leave
answers `409 CONFLICT`. Driver area (§11.4): `GET /driver/me` and `GET /driver/trips?scope=upcoming|history` (empty,
`availableFromPhase: 9`); the trip actions follow in Phase 9. Booking settings gain `customerContactForDriver`.
| **Pricing & routes** | |
| `GET /pricing-rules` · `POST /pricing-rules` | `pricing.read` / `pricing.manage` |
| `GET /pricing-rules/{id}/versions` · `POST /pricing-rules/{id}/versions` (save = new version) | `pricing.read` / `pricing.manage` |
| `GET /tax-config` · `POST /tax-config/versions` | `pricing.read` / `tax.manage` |
| `GET /cancellation-policy` · `POST /cancellation-policy/versions` | `pricing.read` / `cancellation_policy.manage` |
| `GET/POST /routes` · `PATCH/DELETE /routes/{id}` | `route.read` / `route.manage` |
| `POST /routes/import` (CSV) *(Later)* | `route.manage` |
| **Quotes** | |
| `POST /quotes/calculate` (preview only, nothing saved) | `quote.create` |
| `POST /quotes` (save) · `GET /quotes/{id}` | `quote.create` / `booking.read` |
| `POST /quotes/{id}/override` `{ lines/total, reason }` | `quote.override` |
| **Bookings** | |
| `GET /bookings` · `GET /bookings/{id}` · `GET /bookings/{id}/history` | `booking.read` |
| `POST /bookings` (phone/walk-in) | `booking.create` |
| `PATCH /bookings/{id}` (details; may require re-quote) | `booking.update` |
| `POST /bookings/{id}/quote` (attach a new quote version) | `quote.create` |
| `POST /bookings/{id}/request` | `booking.update` |
| `POST /bookings/{id}/confirm` | `booking.confirm` |
| `POST /bookings/{id}/reject` `{ reason }` | `booking.reject` |
| `POST /bookings/{id}/cancel` `{ reason, cancelledBy, refundOverride? }` (`?preview=true` shows outcome) | `booking.cancel` (+ `refund.override` if overriding) |
| `GET /availability?from=&to=&categoryId=` | `booking.assign` (free vehicles and drivers for a window) |
| `POST /bookings/{id}/assign` `{ driverId, vehicleId, blockedUntil? }` · `POST /bookings/{id}/unassign` `{ reason }` | `booking.assign` |
| `POST /bookings/{id}/start` · `POST /bookings/{id}/complete` | `trip.operate` |
| `PATCH /bookings/{id}/trip` (correct actuals until invoiced) · `POST /bookings/{id}/expenses` | `trip.correct` / `trip.operate` |
| `GET /bookings/{id}/whatsapp-link` | `booking.read` (returns a wa.me URL; nothing is sent) |
| **Payments & invoices** | |
| `GET /payments` (reconciliation list, filters) | `payment.read` |
| `POST /bookings/{id}/payments` | `payment.record` |
| `POST /payments/{id}/verify` `{ attested: true }` | `payment.verify` |
| `POST /payments/{id}/reject` `{ reason }` | `payment.verify` |
| `POST /bookings/{id}/refunds` | `payment.refund` |
| `POST /bookings/{id}/invoice` (issue) | `invoice.issue` |
| `GET /invoices` · `GET /invoices/{id}` · `GET /invoices/{id}/pdf` | `invoice.read` |
| `POST /bookings/{id}/online-payment` *(Soon)* | → `501 NOT_ENABLED` |
| **Notifications, audit, dashboard** | |
| `GET /notification-settings` · `PATCH /notification-settings` | `notification.settings` |
| `GET /notifications` (delivery log) | `notification.read` |
| `GET /audit-logs` | `audit.read` |
| `GET /dashboard/summary` | `dashboard.read` |
| `GET /reports/...` *(Later, Phase 12)* | `report.*` |

**As built in Phase 8 (ADR-0017).**
- `GET /pricing-settings` (`pricing.read`) · `POST /pricing-settings/versions` (`pricing.manage`): company-wide
  empty-return rule, empty-return night charge and toll, night window, extra-time block.
- `GET /pricing-rules` returns every category and every rule with its current version; `GET /pricing-rules/{id}`
  adds the full history.
- `POST /pricing-rules` creates version 1. `POST /pricing-rules/{id}/versions` saves the next one.
  - Only the fields of the trip type are accepted (the others must be left out or 0).
  - LOCAL rules carry 1–10 `packages`.
  - Version saves (pricing rules, settings, GST) carry `basedOnVersionNo` and answer **`409 STALE_UPDATE`** with
    `{ currentVersionNo }` when outdated.
- `PATCH /pricing-rules/{id} { isActive }` switches a rule off or on. Rules are never deleted, and there is no
  `GET /pricing-rules/{id}/versions` (the history is in the detail).
- `GET /tax-config` returns the current version, the history and `companyGstin`. `POST /tax-config/versions` is
  Owner-only and answers `409 CONFLICT` when GST is switched on without a GSTIN.
- `GET /routes?q=` · `GET /routes/{id}` · `POST /routes` · `PATCH /routes/{id}` (with `version`) ·
  `DELETE /routes/{id}`. A route whose reverse exists as a both-ways route answers `409 ALREADY_EXISTS`.
- `POST /quotes/calculate` (`quote.create` **and** `pricing.read`) answers `200` with
  `{ outcome: "QUOTED", quote, snapshot }` or `{ outcome: "QUOTE_ON_REQUEST", reason }` (`ROUTE_NOT_FOUND`,
  `PRICING_NOT_SET`, `CATEGORY_INACTIVE`).
  - `distance.source: "GOOGLE_MAPS"` → `501 NOT_ENABLED`.
  - Estimates left out use the route's values; `null` means "paid on receipts".
- `POST /quotes` (save), overrides and `GET /quotes/{id}` follow in Phase 9. `GET /cancellation-policy` follows with
  the cancellation policy (Phase 9).

### 11.6 Platform (Super Admin, `admin.<domain>`)
| Method & path | Purpose |
|---|---|
| `POST /platform/auth/login` · `/refresh` · `/logout` | Separate admin session (separate cookies). Login returns `TOTP_REQUIRED` with a short-lived challenge; no session yet. |
| `POST /platform/auth/totp/verify` `{ challengeId, code \| recoveryCode }` | Second step. Creates the session. |
| `POST /platform/auth/totp/setup` · `/totp/confirm` | First-time setup: QR code → confirm with a code → recovery codes shown once |
| `POST /platform/auth/recovery-codes/regenerate` · `POST /platform/auth/totp/reset` | Needs password + current code. Old codes and secret stop working. |
| `GET/POST /platform/tenants` · `GET/PATCH /platform/tenants/{id}` | Companies (create = subdomain + trial + Owner invite; `?q=&status=&subscriptionStatus=`) |
| `POST /platform/tenants/{id}/suspend` `{ reason }` · `/reactivate` · `/finish-setup` `{ ownerName, ownerEmail }` | Status (manual only, takes effect at once); repeat an incomplete setup |
| `GET /platform/tenants/{id}/users` · `/settings` · `/audit-logs` | **Read-only** views of the company's data (read as that company, RLS) |
| `GET /platform/tenants/{id}/subscription` · `PATCH …/subscription` `{ planId?, billingCycle?, graceDays?, trialEndsOn? }` | Subscription; the GET also returns the suggested next period |
| `POST /platform/tenants/{id}/subscription/payments` `{ amount, paidOn, method, reference?, note?, newPeriodEnd? }` · `…/subscription/cancel` `{ reason }` | Manual payment (renews when `newPeriodEnd` is given); cancel never suspends |
| `GET /platform/tenants/{id}/access` · `PUT/DELETE …/modules/{module}` · `…/limits/{VEHICLES\|DRIVERS\|STAFF}` · `…/features/{key}` | Effective modules/limits/services and per-company overrides (reason required; core modules stay on) |
| `GET/POST /platform/tenants/{id}/support-sessions` `{ reason }` · `POST …/support-sessions/{sid}/end` | Support sessions (60 min, logged in the company's own log) |
| `PATCH /platform/tenants/{id}/support/settings` · `/support/branding` · `/support/website` · `POST /support/resend-owner-invite` | **Only inside an open support session** of this admin, else `403 SUPPORT_SESSION_REQUIRED` |
| `GET/POST /platform/plans` · `GET/PATCH /platform/plans/{id}` · `GET /platform/modules` | Plans & modules (never deleted: deactivate) |
| `GET /platform/subscriptions?status=PAST_DUE,EXPIRED` | Due / grace / expired list |
| `GET /platform/feature-flags` · `PATCH /platform/feature-flags/{key}` `{ enabled }` | Platform switches; ON refused (`409 NOT_ENABLED`) until the owner enables the service |
| `GET/PATCH /platform/settings` | Platform name, support email, footer, reminder time/days, default grace (reserved subdomains read-only) |
| `GET /platform/audit-logs?scope=platform\|tenant&tenantId=` · `GET /platform/dashboard` | Audit (one scope at a time) & counts |

The company itself (Phase 5): `GET /tenant/subscription` (`subscription.read`: own plan, modules, limits, payments),
`GET /tenant/audit-logs` (`audit.read`, plan module "Audit"), `GET /tenant/support-access` (`company.read`, every plan).
Any route whose permission belongs to a module that is not in the company's plan answers `403 MODULE_NOT_IN_PLAN`
(ADR-0014 §5).

### 11.7 Webhooks (Soon)
`POST /webhooks/payments/razorpay` returns `501 NOT_ENABLED` until Razorpay is enabled. Then it verifies the signature, is idempotent by event id, and never trusts the payload amount without checking it with the provider.

## 12. Example: phone booking, end to end
```http
POST /api/v1/quotes/calculate
{ "tripType": "ONE_WAY", "vehicleCategoryId": "…", "from": "Bareilly", "to": "Delhi",
  "pickupAt": "2027-01-15T06:00:00+05:30", "passengers": 3, "distance": { "source": "ROUTE_TABLE" } }
→ 200 { "data": { "lines": [ { "type": "BASE_KM", "amount": "6000.00", "basis": "ESTIMATED" }, … ],
                  "total": "6853.00", "advanceAmount": "1371.00", "validUntil": "…" } }

POST /api/v1/bookings            (Idempotency-Key: …)
{ "customer": { "name": "…", "mobile": "+91…" }, "channel": "PHONE", "quote": { … }, "submitAs": "BOOKING_REQUESTED" }
→ 201 { "data": { "id": "…", "bookingNo": "BK-2027-000001", "status": "BOOKING_REQUESTED", "paymentStatus": "UNPAID" } }

POST /api/v1/bookings/{id}/payments     (Idempotency-Key: …)
{ "kind": "ADVANCE", "method": "UPI", "amount": "1371.00", "referenceUtr": "412345678901", "paidAt": "…" }
→ 201 { "data": { "id": "…", "status": "PENDING_VERIFICATION" } }

POST /api/v1/bookings/{id}/confirm
→ 409 { "error": { "code": "ADVANCE_NOT_VERIFIED", … } }

POST /api/v1/payments/{paymentId}/verify     (user with payment.verify)
{ "attested": true }
→ 200 { "data": { "status": "VERIFIED", "verifiedBy": "…", "verifiedAt": "…" } }

POST /api/v1/bookings/{id}/confirm
→ 200 { "data": { "status": "CONFIRMED", "paymentStatus": "ADVANCE_PAID" } }
```
(Amounts are illustrative only.)

## 13. Documentation & contract
- Swagger/OpenAPI is generated from controllers and DTOs, with every error code and permission listed per endpoint.
- Shared types (enums, error codes, permission keys) live in `packages/shared`, so the web app stays in sync.
- API tests in each phase check: response shape, permission denial (403), cross-tenant denial (404), validation (400) and the main success paths.
