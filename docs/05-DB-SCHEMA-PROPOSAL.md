# 05 — Initial Database Schema Proposal

| Field | Value |
|---|---|
| Version | 0.1 (Phase 1) |
| Date | 2026-12-12 |
| Status | Reviewed by owner 2026-12-12. Customer mobile is not unique (warning only). The audit-log retention period waits for the owner's CA. ✅ Approved ("PHASE 1 APPROVED", 2026-12-12). |
| Based on | `04-ER-DIAGRAM.md` v0.2, `02-SRS.md` v0.2 |
| ADRs | 0002 (RLS), 0005 (money, pricing versions, snapshots), 0007 (state machine, payments) |

This is a **proposal** in plain SQL terms. The real schema is written as Prisma models and migrations in Phase 3 and later. Each phase may add columns through new migrations. Anything Prisma cannot express is written as raw SQL inside migrations, marked **[raw SQL]** below.

---

## 1. Conventions
| Topic | Rule |
|---|---|
| Names | Tables and columns in `snake_case` (Prisma models in PascalCase, mapped with `@@map`/`@map`). Tables are plural. |
| Primary keys | `id uuid DEFAULT gen_random_uuid()` (built into PostgreSQL 13+, no extension needed). UUIDs cannot be guessed. |
| Tenant column | `tenant_id uuid NOT NULL` on every tenant-owned table, as the **first column of every index and unique constraint**. |
| Tenant-safe foreign keys | Every tenant table also has `UNIQUE (tenant_id, id)`. Child tables reference the parent with a **composite FK** `(tenant_id, parent_id) → parent(tenant_id, id)`. The database itself then makes it impossible for a tenant-A booking to point to a tenant-B customer or vehicle. Prisma supports such compound relations. |
| Timestamps | `created_at timestamptz NOT NULL DEFAULT now()`, `updated_at timestamptz NOT NULL` (set by Prisma). Always UTC. |
| Actors | `created_by` / `updated_by uuid NULL` where useful (user ids). |
| Money | `numeric(12,2)` (up to ₹9,999,999,999.99). Rates `numeric(10,2)`. Percent `numeric(5,2)`. Never `float`/`real`/`double`. |
| Distances | km `numeric(8,1)`, odometer `numeric(9,1)`. Durations as `integer` minutes. |
| Text | `text` with length checks in DTOs (and `CHECK` for important ones). Emails stored lowercase (`CHECK (email = lower(email))`). Mobile numbers stored in E.164 (`+91…`). |
| Enums | PostgreSQL enums via Prisma for closed lists (statuses, types). Adding a value later = a migration. |
| Soft delete | `deleted_at timestamptz NULL` only where records must stay referenced by history: vehicles, drivers, vehicle categories, users, customers (anonymised instead), route distances. Unique constraints for these are **partial** (`WHERE deleted_at IS NULL`). Money and history tables are never deleted. |
| Immutable tables | `pricing_rule_versions`, `local_packages`, `tax_config_versions`, `cancellation_policy_versions`, `fare_quote_items`, `booking_status_history`, `audit_logs`, `invoice_items`. The app DB role gets **only SELECT and INSERT** on them, so the database blocks updates and deletes **[raw SQL grants]**. |
| JSON | `jsonb` only for snapshots, settings blobs and flexible plan limits. It is never used for data that is queried or joined often. |

## 2. Enums
| Enum | Values |
|---|---|
| `tenant_status` | ACTIVE, SUSPENDED |
| `domain_type` | SUBDOMAIN, CUSTOM |
| `subscription_status` | TRIAL, ACTIVE, PAST_DUE, CANCELLED, EXPIRED |
| `billing_cycle` | MONTHLY, YEARLY |
| `user_status` | INVITED, ACTIVE, DISABLED |
| `auth_token_purpose` | INVITE, RESET_PASSWORD, VERIFY_EMAIL, GUEST_BOOKING |
| `vehicle_status` | ACTIVE, MAINTENANCE, INACTIVE |
| `vehicle_doc_type` | RC, INSURANCE, PERMIT, FITNESS, PUC, OTHER |
| `driver_status` | ACTIVE, ON_LEAVE, INACTIVE |
| `trip_type` | ONE_WAY, ROUND_TRIP, LOCAL, AIRPORT_TRANSFER, RAILWAY_TRANSFER |
| `empty_return_mode` | NONE, FIXED_KM, PERCENT, FULL |
| `booking_channel` | WEBSITE, PHONE, WALK_IN |
| `booking_status` | NEW_INQUIRY, FARE_QUOTED, BOOKING_REQUESTED, CONFIRMED, DRIVER_VEHICLE_ASSIGNED, TRIP_STARTED, TRIP_COMPLETED, PAYMENT_COMPLETED, CANCELLED, REJECTED |
| `booking_payment_status` | UNPAID, PARTIALLY_PAID, ADVANCE_PAID, PAID, PARTIALLY_REFUNDED, REFUNDED |
| `cancelled_by` | CUSTOMER, TENANT |
| `quote_kind` | ESTIMATE, FINAL |
| `quote_status` | ACTIVE, SUPERSEDED, ACCEPTED |
| `distance_source` | ROUTE_TABLE, MANUAL, ACTUAL |
| `line_basis` | ESTIMATED, ACTUAL |
| `assignment_status` | ACTIVE, RELEASED |
| `expense_type` | TOLL, PARKING, STATE_TAX, OTHER |
| `payment_kind` | ADVANCE, PART, FINAL, REFUND |
| `payment_method` | CASH, UPI, BANK_TRANSFER, ONLINE |
| `payment_record_status` | PENDING_VERIFICATION, VERIFIED, REJECTED |
| `notification_channel` | EMAIL, SMS, WHATSAPP, PUSH |
| `notification_status` | QUEUED, SENT, FAILED, NOT_ENABLED |
| `actor_type` | USER, PLATFORM_ADMIN, CUSTOMER, SYSTEM |

## 3. Tables

### 3.1 Platform & tenants
**`tenants`** (platform table, no RLS)
| Column | Type | Null | Default / Notes |
|---|---|---|---|
| id | uuid | no | PK |
| slug | text | no | UNIQUE. `CHECK (slug ~ '^[a-z0-9](?:[a-z0-9-]{1,28}[a-z0-9])$')`, not in the reserved list (app check). |
| display_name, legal_name | text | no / yes | |
| status | tenant_status | no | ACTIVE |
| suspension_reason | text | yes | Required when SUSPENDED (`CHECK`) |
| created_at, updated_at | timestamptz | no | |

**`tenant_domains`**: `id`, `tenant_id`, `host text UNIQUE` (lowercase), `type domain_type`, `is_primary bool`, `verified_at`.
- Partial unique `(tenant_id) WHERE is_primary`.

**`tenant_settings`** (1:1 with tenant; PK = `tenant_id`). Typed columns with defaults:

| Setting | Type | Default |
|---|---|---|
| `advance_percent` | numeric(5,2) | 20.00, `CHECK 0–100` |
| `pay_later_enabled` | bool | false |
| `quote_validity_hours` | int | 48, `CHECK 1–720` |
| `min_lead_time_minutes` | int | 120 |
| `assignment_buffer_minutes` | int | 60 |
| `rounding_mode` | text | `'NEAREST_1_HALF_UP'` (allowed: NONE, NEAREST_1_HALF_UP, NEAREST_10_HALF_UP) |
| `driver_contact_visibility` | text | `'ASSIGNED_UNTIL_COMPLETE'` |
| `verifier_must_differ` | bool | false |
| `grace_period_days` | int | null = platform default 7 |
| `expiring_soon_days` | int | 30 |
| `pending_verification_alert_hours` | int | 24 |
| `branding` | jsonb | logo file, colour tokens, font pair key |
| `website` | jsonb | hero text, contact, UPI ID / bank details for payment instructions |
| `timezone` | text | `'Asia/Kolkata'` |
| `locale` | text | `'en-IN'` |

**`tenant_pages`**: `id`, `tenant_id`, `slug` (terms | privacy | cancellation | about), `title`, `body` (sanitised rich text/Markdown), `is_template bool`, `reviewed_at`.
- UNIQUE `(tenant_id, slug)`.

**`modules`** (catalogue): `key text PK`, `name`, `description`.

**`subscription_plans`**: `id`, `name UNIQUE`, `price_monthly numeric(12,2)`, `price_yearly numeric(12,2)`, `trial_days int DEFAULT 30`, `limits jsonb` (`{"vehicles":15,"drivers":20,"staff":5}`), `is_active`.

**`plan_modules`**: PK `(plan_id, module_key)`.

**`tenant_feature_overrides`**: `id`, `tenant_id`, `key`, `enabled bool NULL`, `limit_value int NULL`, `reason`.
- UNIQUE `(tenant_id, key)`.

**`tenant_subscriptions`**: `id`, `tenant_id`, `plan_id`, `billing_cycle`, `status`, `period_start date`, `period_end date`, `trial_ends_on date`, `grace_ends_on date`, `cancelled_at`.
- Partial unique `(tenant_id) WHERE status IN ('TRIAL','ACTIVE','PAST_DUE')`, so only one current subscription per tenant.

**`subscription_payments`**: `id`, `tenant_id`, `tenant_subscription_id`, `amount numeric(12,2) CHECK > 0`, `method payment_method`, `reference`, `paid_on date`, `recorded_by_admin_id`, `note`.

**`platform_settings`**: `key text PK`, `value jsonb`, `updated_by_admin_id`. Keys include: `platform_name` ("TaxiPlatform"), `support_email`, `reminder_days` ([7,1]), `default_grace_days` (7), `reserved_subdomains`.

### 3.2 Identity & access
**`platform_admins`** (no RLS): `id`, `email UNIQUE`, `password_hash`, `name`, `status`, `failed_login_count`, `locked_until`, `last_login_at`, `totp_secret_encrypted text NULL` (AES-GCM with a key from env), `totp_enabled_at timestamptz NULL`, `totp_last_used_step bigint NULL` (blocks reuse of the same code).

**`platform_admin_recovery_codes`** (no RLS): `id`, `platform_admin_id`, `code_hash` (argon2id), `batch_id` (regenerating replaces the whole batch), `used_at NULL`, `created_at`.

**`users`**
| Column | Type | Null | Notes |
|---|---|---|---|
| id, tenant_id | uuid | no | `UNIQUE (tenant_id, id)` |
| email | text | no | lowercase. Partial UNIQUE `(tenant_id, email) WHERE deleted_at IS NULL` |
| mobile | text | yes | E.164 |
| name | text | no | |
| password_hash | text | yes | argon2id hash. Null while INVITED. |
| email_verified_at | timestamptz | yes | |
| status | user_status | no | INVITED |
| failed_login_count | int | no | 0 |
| locked_until, last_login_at, deleted_at | timestamptz | yes | |

**`roles`**: `id`, `tenant_id`, `key`, `name`, `is_system bool`.
- UNIQUE `(tenant_id, key)`.

**`permissions`** (catalogue, no RLS): `key text PK` (e.g. `payment.verify`), `module_key FK`, `description`.

**`role_permissions`**: PK `(role_id, permission_key)`, plus `tenant_id`; composite FK to `roles(tenant_id, id)`.

**`user_roles`**: PK `(user_id, role_id)`, plus `tenant_id`; composite FKs to users and roles.

**`auth_sessions`**: `id`, `tenant_id NULL`, `user_id NULL`, `platform_admin_id NULL`, `ip inet`, `user_agent`, `created_at`, `last_seen_at`, `revoked_at`, `revoke_reason`.
- `CHECK` that exactly one of `user_id` / `platform_admin_id` is set, and `tenant_id` is set exactly when `user_id` is set.

**`refresh_tokens`**: `id`, `session_id`, `token_hash text UNIQUE` (SHA-256 of a random 256-bit token), `expires_at`, `used_at`, `replaced_by_id`.

**`auth_tokens`**: `id`, `tenant_id`, `user_id NULL`, `booking_id NULL`, `purpose`, `token_hash UNIQUE`, `expires_at`, `used_at`.
- `CHECK (purpose = 'GUEST_BOOKING') = (booking_id IS NOT NULL)`.

### 3.3 Fleet, drivers, customers
**`vehicle_categories`**: `id`, `tenant_id`, `name`, `seats int CHECK 1–60`, `is_ac`, `description`, `sort_order`, `is_active`, `deleted_at`.
- Partial UNIQUE `(tenant_id, lower(name)) WHERE deleted_at IS NULL` **[raw SQL, expression index]**.

**`vehicles`**: `id`, `tenant_id`, `vehicle_category_id` (composite FK), `registration_no` (uppercase, no spaces: `CHECK (registration_no ~ '^[A-Z0-9]{4,12}$')`), `make_model`, `seating_capacity`, `is_ac`, `fuel_type`, `colour`, `status`, `deleted_at`.
- Partial UNIQUE `(tenant_id, registration_no) WHERE deleted_at IS NULL`.

**`vehicle_documents`**: `id`, `tenant_id`, `vehicle_id`, `doc_type`, `doc_number`, `expiry_date date`, `notes`, `file_id NULL` (Later).
- Index `(tenant_id, expiry_date)` for the "expiring soon" list.

**`drivers`**: `id`, `tenant_id`, `user_id NULL` (composite FK, UNIQUE when set), `name`, `mobile`, `alt_contact`, `address`, `licence_no`, `licence_expiry date`, `joining_date`, `status`, `deleted_at`.
- Partial UNIQUE `(tenant_id, licence_no) WHERE deleted_at IS NULL`.
- Index `(tenant_id, licence_expiry)`.

**`driver_unavailability`**: `id`, `tenant_id`, `driver_id`, `period tstzrange NOT NULL`, `reason`.
- GiST index `(tenant_id, driver_id, period)`.

**`customers`**: `id`, `tenant_id`, `user_id NULL` (UNIQUE when set), `name`, `mobile`, `email NULL`, `notes`, `anonymised_at`.
- Index `(tenant_id, mobile)` (duplicate warning; not unique, because families share numbers).
- Index `(tenant_id, email)`.

### 3.4 Pricing, distance, policies
**`pricing_rules`**: `id`, `tenant_id`, `vehicle_category_id`, `trip_type`, `current_version_id NULL`, `is_active`.
- UNIQUE `(tenant_id, vehicle_category_id, trip_type)`.

**`pricing_rule_versions`** (immutable)
| Column | Type | Notes |
|---|---|---|
| id, tenant_id, pricing_rule_id | uuid | UNIQUE `(pricing_rule_id, version_no)` |
| version_no | int | 1, 2, 3… |
| effective_from | timestamptz | |
| per_km_rate | numeric(10,2) | `CHECK >= 0` |
| min_km_per_day | int | 0 = off |
| driver_allowance_per_day | numeric(10,2) | |
| night_charge_amount | numeric(10,2) | 0 = off |
| night_start, night_end | time | 22:00 / 06:00 |
| extra_km_rate, extra_hour_rate | numeric(10,2) | |
| empty_return_mode | empty_return_mode | NONE |
| empty_return_value | numeric(8,2) | km or % depending on mode |
| airport_charge, railway_charge | numeric(10,2) | 0 = none |
| created_by | uuid | |

**`local_packages`** (immutable, belongs to one rule version): `id`, `tenant_id`, `pricing_rule_version_id`, `name`, `included_hours int`, `included_km int`, `price numeric(12,2)`, `sort_order`.

**`tax_config_versions`** (immutable): `id`, `tenant_id`, `version_no`, `effective_from`, `gst_enabled bool DEFAULT false`, `gst_rate_percent numeric(5,2) NULL`, `split_mode` (CGST_SGST | IGST | NONE), `gstin`, `sac_code`, `taxable_line_types jsonb`.
- `CHECK (NOT gst_enabled OR gst_rate_percent IS NOT NULL)`.

**`cancellation_policy_versions`** (immutable): `id`, `tenant_id`, `version_no`, `effective_from`, `advance_refundable_on_customer_cancel bool DEFAULT false`, `free_cancel_window_hours int NULL`, `refund_on_tenant_cancel_percent numeric(5,2) DEFAULT 100`, `reviewed_at`.

**`route_distances`**: `id`, `tenant_id`, `from_city`, `to_city` (stored normalised: trimmed, title-case; search on lowercase), `distance_km numeric(8,1) CHECK > 0`, `duration_minutes int CHECK > 0`, `bidirectional bool DEFAULT true`, `notes`, `deleted_at`.
- Partial UNIQUE `(tenant_id, lower(from_city), lower(to_city)) WHERE deleted_at IS NULL` **[raw SQL]**.

### 3.5 Quotes & fare snapshots
**`fare_quotes`**
| Column | Type | Notes |
|---|---|---|
| id, tenant_id | uuid | |
| booking_id | uuid NULL | Null while still a bare quote (staff "save quote") |
| kind | quote_kind | ESTIMATE or FINAL |
| version_no | int | Per booking and kind |
| status | quote_status | |
| pricing_rule_version_id, tax_config_version_id | uuid | What was used |
| local_package_id | uuid NULL | |
| distance_source | distance_source | |
| distance_km | numeric(8,1) | |
| duration_minutes | int | |
| trip_days | int | Calendar days, inclusive |
| nights | int | Nights with driving in the window |
| inputs | jsonb | Full engine input (see §6) |
| rounding_rule | jsonb | `{"mode":"HALF_UP","unit":"1.00"}` frozen |
| subtotal, tax_total, round_off, total | numeric(12,2) | `CHECK (total = subtotal + tax_total + round_off)` |
| advance_percent, advance_amount | numeric | Frozen |
| valid_until | timestamptz NULL | ESTIMATE only |
| override_reason | text NULL | Required if manually overridden |
| engine_version | text | Code version of the pricing engine |
| created_by | uuid | |

- Index `(tenant_id, booking_id, kind, version_no)`.
- Partial UNIQUE `(booking_id, kind) WHERE status = 'ACCEPTED'`: only one accepted estimate and one final fare per booking.

**`fare_quote_items`** (immutable): `id`, `tenant_id`, `fare_quote_id`, `sort_order`, `line_type` (BASE_KM, PACKAGE, EXTRA_KM, EXTRA_HOUR, DRIVER_ALLOWANCE, NIGHT_CHARGE, EMPTY_RETURN, AIRPORT, RAILWAY, TOLL, PARKING, STATE_TAX, OTHER, DISCOUNT, TAX_CGST, TAX_SGST, TAX_IGST, ROUND_OFF), `label_key`, `quantity numeric(10,2)`, `unit_rate numeric(10,2)`, `amount numeric(12,2)`, `basis line_basis`, `included bool`, `taxable bool`.

**Lines = total rule** (FR-PRC-05c):
- The engine guarantees it.
- The service re-checks it before insert. A constraint trigger **[raw SQL]** checks at commit that `SUM(items.amount) = fare_quotes.total`. If not, the transaction fails.

### 3.6 Bookings & trips
**`bookings`**
| Column | Type | Notes |
|---|---|---|
| id, tenant_id | uuid | |
| booking_no | text | UNIQUE `(tenant_id, booking_no)` |
| customer_id | uuid | composite FK |
| channel, trip_type | enums | |
| status | booking_status | Changed **only** by the state-machine service |
| payment_status | booking_payment_status | Recomputed in the same transaction as every payment change |
| vehicle_category_id | uuid | composite FK |
| pickup_at | timestamptz | |
| return_at | timestamptz NULL | `CHECK (trip_type <> 'ROUND_TRIP' OR return_at > pickup_at)` |
| passengers | int | `CHECK > 0`; ≤ seats checked in the service |
| pickup_address, pickup_city, drop_address, drop_city | text | |
| accepted_quote_id | uuid NULL | Required from BOOKING_REQUESTED onwards (service check) |
| cancellation_policy_version_id | uuid NULL | Set at confirmation (frozen) |
| cancelled_by | cancelled_by NULL | `CHECK ((status = 'CANCELLED') = (cancelled_by IS NOT NULL))` |
| status_reason | text NULL | Last cancel/reject reason |
| notes, internal_notes | text | Internal notes are never shown to customers |
| created_by | uuid NULL | Null for website bookings |

Indexes:
- `(tenant_id, status, pickup_at)`
- `(tenant_id, pickup_at)`
- `(tenant_id, customer_id)`
- `(tenant_id, payment_status)`

**`booking_stops`**: `id`, `tenant_id`, `booking_id`, `seq int`, `address`, `city`.
- UNIQUE `(booking_id, seq)`.

**`booking_status_history`** (immutable): `id`, `tenant_id`, `booking_id`, `from_status NULL`, `to_status`, `actor_type`, `actor_id`, `reason`, `created_at`.
- Index `(tenant_id, booking_id, created_at)`.

**`trips`**: `id`, `tenant_id`, `booking_id UNIQUE`, `start_km`, `end_km` (`CHECK (end_km IS NULL OR end_km >= start_km)`), `started_at`, `completed_at`, `final_quote_id NULL`, `actuals_locked_at` (set when the invoice is issued).

**`trip_assignments`**: `id`, `tenant_id`, `trip_id`, `driver_id`, `vehicle_id`, `blocked_period tstzrange NOT NULL`, `status assignment_status`, `release_reason`, `assigned_by`, `released_at`.

**Overlap prevention [raw SQL]** (FR-TRP-02):
```sql
CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE trip_assignments
  ADD CONSTRAINT no_vehicle_overlap
  EXCLUDE USING gist (tenant_id WITH =, vehicle_id WITH =, blocked_period WITH &&)
  WHERE (status = 'ACTIVE');

ALTER TABLE trip_assignments
  ADD CONSTRAINT no_driver_overlap
  EXCLUDE USING gist (tenant_id WITH =, driver_id WITH =, blocked_period WITH &&)
  WHERE (status = 'ACTIVE');

-- only one active assignment per trip
CREATE UNIQUE INDEX one_active_assignment_per_trip
  ON trip_assignments (trip_id) WHERE status = 'ACTIVE';
```
- Two staff clicking "assign" at the same moment: PostgreSQL lets exactly one insert succeed. The other gets an exclusion error, which the API turns into `ASSIGNMENT_CONFLICT` and shows the blocking booking.
- `blocked_period` is calculated by the service from SRS §8 (one-way includes empty return, plus the tenant buffer).
- Driver leave (`driver_unavailability`) is checked in the same transaction.

**`trip_expenses`**: `id`, `tenant_id`, `trip_id`, `type`, `amount numeric(12,2) CHECK >= 0`, `note`, `recorded_by`, `created_at`.

### 3.7 Payments & invoices
**`payments`**
| Column | Type | Notes |
|---|---|---|
| id, tenant_id, booking_id | uuid | |
| kind | payment_kind | |
| method | payment_method | ONLINE unused until Razorpay is enabled |
| amount | numeric(12,2) | `CHECK > 0` (refunds are positive amounts with kind REFUND) |
| reference_utr | text NULL | `CHECK (method NOT IN ('UPI','BANK_TRANSFER') OR reference_utr IS NOT NULL)`. Stored trimmed and uppercase. |
| status | payment_record_status | |
| recorded_by | uuid NULL | Staff user |
| submitted_by_customer | bool | Customer-entered UTR |
| collected_by_driver_id | uuid NULL | Driver cash (stays PENDING until handover verified) |
| verified_by, verified_at | uuid, timestamptz NULL | `CHECK ((status = 'VERIFIED') = (verified_at IS NOT NULL))` |
| verification_attested | bool | Must be true for UPI/BANK_TRANSFER when VERIFIED (`CHECK`) |
| rejection_reason | text NULL | Required when REJECTED |
| paid_at | timestamptz | When the money moved, per staff/customer |
| idempotency_key | text NULL | Double-submit protection |
| note | text | |

**UTR uniqueness [raw SQL]** (FR-PAY-04):
```sql
CREATE UNIQUE INDEX payments_unique_utr
  ON payments (tenant_id, reference_utr)
  WHERE reference_utr IS NOT NULL
    AND kind <> 'REFUND'
    AND status <> 'REJECTED';
```
- A rejected record frees the UTR, so it can be re-entered correctly later. A second live use of the same UTR in the tenant is always refused.

Other rules:
- "Verifier must differ" (tenant setting) and the attestation tick are checked in the service, and the CHECK constraints above back them up.
- Index `(tenant_id, status, created_at)` for the reconciliation list and the 24 h alert.

**`invoices`**: `id`, `tenant_id`, `booking_id`, `invoice_no`, `financial_year` (e.g. `2026-27`), `seller_snapshot jsonb`, `buyer_snapshot jsonb`, `tax_summary jsonb`, `subtotal`, `tax_total`, `round_off`, `total`, `paid`, `balance`, `pdf_file_id NULL`, `issued_at`, `issued_by`.
- UNIQUE `(tenant_id, invoice_no)`.
- Immutable except `pdf_file_id`: the app role has a column-level UPDATE grant on that one column only **[raw SQL]**.

**`invoice_items`** (immutable): copied from the FINAL quote's lines, so the invoice never changes even if something else does.

### 3.8 Notifications, audit, support
**`notification_settings`**: UNIQUE `(tenant_id, event_key, channel)`, `enabled`.

**`notifications`**: `id`, `tenant_id`, `event_key`, `channel`, `recipient_masked`, `recipient_hash` (to find duplicates without storing the address twice), `status`, `attempts`, `last_error`, `entity_type`, `entity_id`, `dedupe_key UNIQUE` (job idempotency), `queued_at`, `sent_at`.

**`audit_logs`** (immutable, append-only): `id`, `tenant_id NULL`, `actor_type`, `actor_id`, `action`, `entity_type`, `entity_id`, `changes jsonb` (field names + old/new for business fields; never passwords, tokens or full payment details), `ip inet`, `user_agent`, `request_id`, `created_at`.
- Index `(tenant_id, created_at DESC)` and `(tenant_id, entity_type, entity_id)`.

**`tenant_sequences`**: PK `(tenant_id, scope)`, `next_value bigint`.
- Numbers are taken with `UPDATE … SET next_value = next_value + 1 RETURNING …` inside the same transaction. This gives no gaps on success and no duplicates under concurrency.
- Scopes: `BOOKING_<year>`, `INVOICE_<FY>`.

**`idempotency_keys`**: PK `(tenant_id, key)`, `request_hash`, `response jsonb`, `expires_at` (24 h). Cleaned daily.

## 4. Row Level Security — how it is set up
**[raw SQL]** in the Phase 4 migrations, applied to every tenant table:

```sql
-- Roles (created once, passwords from env/secret store, never in code)
--   taxi_migrator : owns all tables, runs migrations
--   taxi_app      : used by the API/worker; NO superuser, NO BYPASSRLS, NO DDL

ALTER TABLE bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE bookings FORCE ROW LEVEL SECURITY;  -- applies even to the table owner

CREATE POLICY tenant_isolation ON bookings
  USING      (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
```

- **How the tenant is set per request:** the API opens a transaction and runs `SELECT set_config('app.tenant_id', $1, true)` (`true` = only for this transaction) before any query. The value comes from the server-resolved tenant (ADR-0003), never from the request body.
- **No tenant set → zero rows.** `current_setting(..., true)` returns NULL, and `tenant_id = NULL` is never true. A forgotten context fails safe: nothing is shown, nothing is leaked.
- **Platform tables** (`tenants`, `subscription_plans`, …) are reached only by Super Admin code paths using a separate platform DB role. **Decided in Phase 4 (ADR-0013):** the role `taxi_platform` (no BYPASSRLS, no access to tenant data) is used, and there are **no** `SECURITY DEFINER` functions. The tenant resolver reads `tenant_domains` and `tenants` through this role.
  - The Super Admin "read tenant data" feature sets `app.tenant_id` to the tenant being viewed, plus `app.platform_admin_id` for auditing. It does not bypass RLS.
- **Tenant read-only rows** (`tenant_subscriptions` etc.): `taxi_app` has SELECT only, scoped by policy. Inserts and updates go through the platform role.
- **Tests (Phase 4):** for every tenant table, automated tests assert that with tenant A's context, tenant B's rows cannot be selected, inserted, updated or deleted, and that no context returns zero rows.

## 5. Booking status & payment status in the database
- `bookings.status` changes go through one service method, `transition(booking, to, actor, reason)`. In one transaction it:
  1. locks the booking row (`SELECT … FOR UPDATE`),
  2. validates the transition table (SRS §5) and its preconditions,
  3. updates the status,
  4. inserts `booking_status_history`,
  5. writes an audit log,
  6. emits a domain event (after commit).
- A database trigger **[raw SQL]** also refuses status updates that are not in the allowed list. This is a second safety net (ADR-0007).
- `bookings.payment_status` is recomputed from **VERIFIED** payments and refunds in the same transaction as any payment insert or status change. It is never set from user input.

## 6. Fare snapshot (`fare_quotes.inputs` + columns + items) — example
```json
{
  "engineVersion": "1.0.0",
  "tripType": "ONE_WAY",
  "vehicleCategory": { "id": "…", "name": "Sedan" },
  "pickupAt": "2027-01-15T00:30:00Z",
  "returnAt": null,
  "route": { "from": "Bareilly", "to": "Delhi", "source": "ROUTE_TABLE", "distanceKm": "250.0", "durationMinutes": 360 },
  "stops": [],
  "pricingRuleVersion": { "id": "…", "versionNo": 3, "perKmRate": "12.00", "minKmPerDay": 0, "driverAllowancePerDay": "300.00",
                          "nightChargeAmount": "250.00", "nightWindow": ["22:00", "06:00"], "emptyReturn": { "mode": "FULL", "value": null } },
  "tax": { "versionNo": 1, "gstEnabled": false },
  "rounding": { "mode": "HALF_UP", "unit": "1.00" },
  "advancePercent": "20.00",
  "estimates": { "toll": "450.00", "parking": "100.00" },
  "computed": { "tripDays": 1, "nights": 0, "chargeableKm": "500.0" }
}
```
All numbers are stored as **strings**, so JSON never turns money into floating-point numbers. The engine reads them back as decimals. The rates above are made-up examples for illustration; real Bareilly rates come from the owner in Phase 8.

## 7. Personal data & retention
| Data | Rule |
|---|---|
| Passwords | argon2id hash only. Raw passwords are never stored or logged. |
| Tokens (refresh, reset, invite, guest link) | Only SHA-256 hashes are stored. |
| Card data | Never stored (no field exists for it). |
| Customer deletion request | `customers` / `users` name, email and mobile are replaced with anonymised values, and `anonymised_at` is set. Bookings, payments and invoices remain for accounting (legal retention to be confirmed by the owner's CA). |
| Notification log | Masked recipient only. |
| Audit logs | Kept at least 3 years (🔶, confirm with CA/lawyer). Personal data in `changes` is kept to a minimum. |
| Backups | Encrypted, daily (Phase 14). Restore tested. |

## 8. Seed data (development only)
- **Catalogues** (needed in every environment, inserted by migration): `modules`, `permissions`, role templates.
- **Dev seed only** (never in production):
  - a Super Admin with a local-only password from `.env`
  - demo tenant `bareilly` (placeholder company "Demo Taxi Co.")
  - a second demo tenant `demo2`, so tenant-isolation tests always have two tenants
  - categories, a few vehicles and drivers, sample routes (Bareilly–Delhi, Bareilly–Lucknow, Bareilly–Nainital), sample pricing
  - No real personal data.

## 9. Migration strategy
- **Prisma Migrate only.** Each migration is reviewed. Raw SQL parts (RLS, exclusion constraints, triggers, grants) live in the same migration files.
- Migrations run with the `taxi_migrator` role. The app always runs as `taxi_app`.
- The production schema is never edited by hand. Destructive migrations (drop/rename) need owner approval and a backup first.
- CI runs all migrations on an empty database, then runs the tests (including the RLS tests) on every push.

## 10. Indexing & performance notes
- Every index on tenant tables begins with `tenant_id`, matching the RLS filter.
- Lists use keyset or offset pagination with a stable sort (`created_at, id`).
- Expected MVP volume is small: about 10 vehicles and tens of bookings per day per tenant. The indexes above are enough. Report queries get indexes in Phase 12 after measuring.

## 11. Open points for later phases
- Credit notes for invoice corrections (Later).
- `files` table for uploads (Later; with type/size/virus-scan policy in `07`).
- Coupons, seasonal and weekend pricing tables (Later; the engine has extension points).
- Custom-domain verification fields (Later).
