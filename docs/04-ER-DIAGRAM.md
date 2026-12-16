# 04 — Database ER Diagram

| Field | Value |
|---|---|
| Version | 0.2 (Phase 1) |
| Date | 2026-12-12 |
| Status | Reviewed by owner 2026-12-12. v0.2: `auth_tokens.booking_id` added for guest booking links. ✅ Approved ("PHASE 1 APPROVED", 2026-12-12). |
| Based on | `02-SRS.md` v0.2, `03-ARCHITECTURE.md` |
| Next | Full columns, types, constraints and indexes are in `05-DB-SCHEMA-PROPOSAL.md` |

**How to read these diagrams:** each box is a table. A line between boxes shows how records relate. `||--o{` means "one … to many". Only the most important columns are shown here. GitHub and VS Code (with a Mermaid preview extension) draw these diagrams.

---

## 1. Key design choices shown in the diagrams
1. **Every tenant-owned table has `tenant_id`**, and RLS protects it (ADR-0002). Tables without `tenant_id` are platform tables, reachable only by Super Admin code (§8).
2. **Users belong to exactly one tenant.**
   - A person who is a customer of two taxi companies has **two separate accounts**, one per tenant. Neither company can see the other relationship (FR-TEN-10). This also keeps RLS simple.
   - Super Admins are stored in a separate `platform_admins` table, never mixed with tenant users.
3. **Roles are per tenant.** Default roles (Owner, Manager, Booking Staff, Accountant, Driver, Customer) are copied from templates when a tenant is created. The Owner can then adjust them (FR-AUTH-11). Permissions are one global catalogue.
4. **Pricing is versioned.** `pricing_rules` is the "folder", and each save creates a new row in `pricing_rule_versions`, which is never edited. Local packages and tax settings are versioned in the same way.
5. **Quotes hold the snapshot.** `fare_quotes` stores the full calculation, and `fare_quote_items` the lines. The same tables hold the **final (actual) fare** after the trip (`kind = FINAL`). This keeps "estimated vs actual" side by side.
6. **Assignments are their own table** (`trip_assignments`) with a time range. This lets the database refuse overlapping assignments for the same driver or vehicle (FR-TRP-02), while keeping a history of reassignments.
7. **Payments are records, not a single field.** Booking `payment_status` is derived from verified payment records (FR-PAY-09).
8. **History is never lost:**
   - Booking status changes go to `booking_status_history`.
   - Important actions go to `audit_logs` (append-only).
   - Invoices are immutable.

## 2. Overview (all tables, no columns)

```mermaid
erDiagram
    TENANTS ||--o{ TENANT_DOMAINS : has
    TENANTS ||--|| TENANT_SETTINGS : has
    TENANTS ||--o{ TENANT_PAGES : has
    TENANTS ||--o{ TENANT_SUBSCRIPTIONS : has
    SUBSCRIPTION_PLANS ||--o{ TENANT_SUBSCRIPTIONS : "chosen in"
    SUBSCRIPTION_PLANS ||--o{ PLAN_MODULES : includes
    MODULES ||--o{ PLAN_MODULES : "part of"
    TENANT_SUBSCRIPTIONS ||--o{ SUBSCRIPTION_PAYMENTS : "paid by"
    TENANTS ||--o{ TENANT_FEATURE_OVERRIDES : has

    TENANTS ||--o{ USERS : has
    USERS ||--o{ USER_ROLES : has
    ROLES ||--o{ USER_ROLES : "given to"
    ROLES ||--o{ ROLE_PERMISSIONS : has
    PERMISSIONS ||--o{ ROLE_PERMISSIONS : "granted in"
    USERS ||--o{ AUTH_SESSIONS : has
    PLATFORM_ADMINS ||--o{ AUTH_SESSIONS : has
    AUTH_SESSIONS ||--o{ REFRESH_TOKENS : has
    USERS ||--o{ AUTH_TOKENS : "reset/invite/verify"

    TENANTS ||--o{ VEHICLE_CATEGORIES : defines
    VEHICLE_CATEGORIES ||--o{ VEHICLES : groups
    VEHICLES ||--o{ VEHICLE_DOCUMENTS : has
    TENANTS ||--o{ DRIVERS : employs
    USERS |o--o| DRIVERS : "login of"
    DRIVERS ||--o{ DRIVER_UNAVAILABILITY : has
    TENANTS ||--o{ CUSTOMERS : serves
    USERS |o--o| CUSTOMERS : "login of"

    VEHICLE_CATEGORIES ||--o{ PRICING_RULES : "priced by"
    PRICING_RULES ||--o{ PRICING_RULE_VERSIONS : "versions"
    PRICING_RULE_VERSIONS ||--o{ LOCAL_PACKAGES : includes
    TENANTS ||--o{ TAX_CONFIG_VERSIONS : has
    TENANTS ||--o{ CANCELLATION_POLICY_VERSIONS : has
    TENANTS ||--o{ ROUTE_DISTANCES : has

    CUSTOMERS ||--o{ BOOKINGS : makes
    BOOKINGS ||--o{ BOOKING_STOPS : has
    BOOKINGS ||--o{ BOOKING_STATUS_HISTORY : logs
    BOOKINGS ||--o{ FARE_QUOTES : "quoted by"
    FARE_QUOTES ||--o{ FARE_QUOTE_ITEMS : lines
    PRICING_RULE_VERSIONS ||--o{ FARE_QUOTES : "used by"
    BOOKINGS ||--o| TRIPS : "runs as"
    TRIPS ||--o{ TRIP_ASSIGNMENTS : has
    DRIVERS ||--o{ TRIP_ASSIGNMENTS : "assigned to"
    VEHICLES ||--o{ TRIP_ASSIGNMENTS : "assigned to"
    TRIPS ||--o{ TRIP_EXPENSES : has
    BOOKINGS ||--o{ PAYMENTS : has
    BOOKINGS ||--o{ INVOICES : billed
    INVOICES ||--o{ INVOICE_ITEMS : lines

    TENANTS ||--o{ NOTIFICATION_SETTINGS : has
    TENANTS ||--o{ NOTIFICATIONS : sends
    TENANTS ||--o{ AUDIT_LOGS : records
    TENANTS ||--o{ TENANT_SEQUENCES : numbers
    TENANTS ||--o{ IDEMPOTENCY_KEYS : has
```

## 3. Platform, tenants & subscriptions

```mermaid
erDiagram
    TENANTS {
        uuid id PK
        text slug UK "subdomain, e.g. bareilly"
        text display_name
        text legal_name
        text status "ACTIVE | SUSPENDED"
        text suspension_reason
        timestamptz created_at
    }
    TENANT_DOMAINS {
        uuid id PK
        uuid tenant_id FK
        text host UK "bareilly.<domain> or custom"
        text type "SUBDOMAIN | CUSTOM"
        bool is_primary
        timestamptz verified_at
    }
    TENANT_SETTINGS {
        uuid tenant_id PK, FK
        jsonb branding "logo, colours, fonts"
        jsonb website "hero, contact, payment instructions"
        numeric advance_percent "default 20"
        bool pay_later_enabled "default false"
        int quote_validity_hours "default 48"
        int min_lead_time_minutes "default 120"
        int assignment_buffer_minutes "default 60"
        text rounding_mode "default NEAREST_1_HALF_UP"
        text driver_contact_visibility
        bool verifier_must_differ "default false"
        int grace_period_days "null = platform default"
    }
    TENANT_PAGES {
        uuid id PK
        uuid tenant_id FK
        text slug "terms | privacy | cancellation"
        text body
        bool is_template
        timestamptz reviewed_at
    }
    MODULES {
        text key PK "bookings, pricing, reports..."
        text name
    }
    SUBSCRIPTION_PLANS {
        uuid id PK
        text name
        numeric price_monthly
        numeric price_yearly
        int trial_days "default 30"
        jsonb limits "max vehicles/drivers/staff"
        bool is_active
    }
    PLAN_MODULES {
        uuid plan_id PK, FK
        text module_key PK, FK
    }
    TENANT_FEATURE_OVERRIDES {
        uuid id PK
        uuid tenant_id FK
        text key "module or flag key"
        bool enabled
        int limit_value
    }
    TENANT_SUBSCRIPTIONS {
        uuid id PK
        uuid tenant_id FK
        uuid plan_id FK
        text billing_cycle "MONTHLY | YEARLY"
        text status "TRIAL | ACTIVE | PAST_DUE | CANCELLED | EXPIRED"
        date period_start
        date period_end
        date trial_ends_on
        date grace_ends_on
    }
    SUBSCRIPTION_PAYMENTS {
        uuid id PK
        uuid tenant_subscription_id FK
        uuid tenant_id FK
        numeric amount
        text method
        text reference
        date paid_on
        uuid recorded_by_admin_id FK
    }
    PLATFORM_SETTINGS {
        text key PK
        jsonb value "platform name, reminder days, default grace..."
    }

    TENANTS ||--o{ TENANT_DOMAINS : has
    TENANTS ||--|| TENANT_SETTINGS : has
    TENANTS ||--o{ TENANT_PAGES : has
    TENANTS ||--o{ TENANT_FEATURE_OVERRIDES : has
    TENANTS ||--o{ TENANT_SUBSCRIPTIONS : has
    SUBSCRIPTION_PLANS ||--o{ TENANT_SUBSCRIPTIONS : "chosen in"
    SUBSCRIPTION_PLANS ||--o{ PLAN_MODULES : includes
    MODULES ||--o{ PLAN_MODULES : "part of"
    TENANT_SUBSCRIPTIONS ||--o{ SUBSCRIPTION_PAYMENTS : "paid by"
```

## 4. Identity, roles & sessions

```mermaid
erDiagram
    PLATFORM_ADMINS {
        uuid id PK
        text email UK
        text password_hash
        text name
        text status
        text totp_secret_encrypted
        timestamptz totp_enabled_at
    }
    PLATFORM_ADMIN_RECOVERY_CODES {
        uuid id PK
        uuid platform_admin_id FK
        text code_hash "single-use, hashed"
        uuid batch_id
        timestamptz used_at
    }
    USERS {
        uuid id PK
        uuid tenant_id FK
        text email "unique per tenant"
        text mobile
        text name
        text password_hash "null for guests / not yet set"
        timestamptz email_verified_at
        text status "INVITED | ACTIVE | DISABLED"
        int failed_login_count
        timestamptz locked_until
    }
    ROLES {
        uuid id PK
        uuid tenant_id FK
        text key "OWNER, MANAGER, BOOKING_STAFF, ACCOUNTANT, DRIVER, CUSTOMER"
        text name
        bool is_system "cannot be deleted"
    }
    PERMISSIONS {
        text key PK "e.g. payment.verify"
        text module_key FK
        text description
    }
    ROLE_PERMISSIONS {
        uuid role_id PK, FK
        text permission_key PK, FK
        uuid tenant_id FK
    }
    USER_ROLES {
        uuid user_id PK, FK
        uuid role_id PK, FK
        uuid tenant_id FK
    }
    AUTH_SESSIONS {
        uuid id PK
        uuid tenant_id FK "null for platform admin"
        uuid user_id FK
        uuid platform_admin_id FK
        text ip
        text user_agent
        timestamptz last_seen_at
        timestamptz revoked_at
    }
    REFRESH_TOKENS {
        uuid id PK
        uuid session_id FK
        text token_hash UK "never the raw token"
        timestamptz expires_at
        timestamptz used_at "reuse = revoke session"
    }
    AUTH_TOKENS {
        uuid id PK
        uuid tenant_id FK
        uuid user_id FK "null for GUEST_BOOKING"
        uuid booking_id FK "only for GUEST_BOOKING"
        text purpose "INVITE | RESET | VERIFY_EMAIL | GUEST_BOOKING"
        text token_hash UK
        timestamptz expires_at
        timestamptz used_at
    }

    USERS ||--o{ USER_ROLES : has
    ROLES ||--o{ USER_ROLES : "given to"
    ROLES ||--o{ ROLE_PERMISSIONS : has
    PERMISSIONS ||--o{ ROLE_PERMISSIONS : "granted in"
    USERS ||--o{ AUTH_SESSIONS : has
    PLATFORM_ADMINS ||--o{ AUTH_SESSIONS : has
    PLATFORM_ADMINS ||--o{ PLATFORM_ADMIN_RECOVERY_CODES : has
    AUTH_SESSIONS ||--o{ REFRESH_TOKENS : has
    USERS ||--o{ AUTH_TOKENS : has
```

## 5. Fleet, drivers & customers

```mermaid
erDiagram
    VEHICLE_CATEGORIES {
        uuid id PK
        uuid tenant_id FK
        text name "Sedan, SUV, Innova..."
        int seats
        bool is_ac
        int sort_order
        bool is_active
    }
    VEHICLES {
        uuid id PK
        uuid tenant_id FK
        uuid vehicle_category_id FK
        text registration_no "normalised, unique per tenant"
        text make_model
        int seating_capacity
        bool is_ac
        text fuel_type
        text status "ACTIVE | MAINTENANCE | INACTIVE"
        timestamptz deleted_at
    }
    VEHICLE_DOCUMENTS {
        uuid id PK
        uuid tenant_id FK
        uuid vehicle_id FK
        text doc_type "RC | INSURANCE | PERMIT | FITNESS | PUC"
        text doc_number
        date expiry_date
        uuid file_id "Later"
    }
    DRIVERS {
        uuid id PK
        uuid tenant_id FK
        uuid user_id FK "optional login"
        text name
        text mobile
        text licence_no
        date licence_expiry
        text status "ACTIVE | ON_LEAVE | INACTIVE"
        timestamptz deleted_at
    }
    DRIVER_UNAVAILABILITY {
        uuid id PK
        uuid tenant_id FK
        uuid driver_id FK
        date starts_on "first day"
        date ends_on "last day"
        tstzrange period "set by trigger, no overlap"
        text reason
    }
    CUSTOMERS {
        uuid id PK
        uuid tenant_id FK
        uuid user_id FK "null for guest / phone customers"
        text name
        text mobile "unique-ish per tenant (duplicate warning)"
        text email
        text notes
        timestamptz anonymised_at
    }

    VEHICLE_CATEGORIES ||--o{ VEHICLES : groups
    VEHICLES ||--o{ VEHICLE_DOCUMENTS : has
    DRIVERS ||--o{ DRIVER_UNAVAILABILITY : has
```

## 6. Pricing, distance & quotes

```mermaid
erDiagram
    PRICING_RULES {
        uuid id PK
        uuid tenant_id FK
        uuid vehicle_category_id FK
        text trip_type "ONE_WAY | ROUND_TRIP | LOCAL | AIRPORT_TRANSFER | RAILWAY_TRANSFER"
        uuid current_version_id FK
        bool is_active
    }
    PRICING_RULE_VERSIONS {
        uuid id PK
        uuid tenant_id FK
        uuid pricing_rule_id FK
        int version_no
        timestamptz effective_from
        numeric per_km_rate
        int min_km_per_day "0 = off"
        numeric driver_allowance_per_day
        numeric night_charge_amount
        time night_start "22:00"
        time night_end "06:00"
        numeric extra_km_rate
        numeric extra_hour_rate
        text empty_return_mode "NONE | FIXED_KM | PERCENT | FULL"
        numeric empty_return_value
        numeric airport_charge
        numeric railway_charge
        uuid created_by FK
    }
    LOCAL_PACKAGES {
        uuid id PK
        uuid tenant_id FK
        uuid pricing_rule_version_id FK
        text name "8 hr / 80 km"
        int included_hours
        int included_km
        numeric price
    }
    TAX_CONFIG_VERSIONS {
        uuid id PK
        uuid tenant_id FK
        int version_no
        bool gst_enabled "default false"
        numeric gst_rate_percent
        text gstin
        text sac_code
        jsonb taxable_line_types
        timestamptz effective_from
    }
    CANCELLATION_POLICY_VERSIONS {
        uuid id PK
        uuid tenant_id FK
        int version_no
        bool advance_refundable_on_customer_cancel "default false"
        int free_cancel_window_hours "null = none"
        timestamptz reviewed_at "legal review ticked"
        timestamptz effective_from
    }
    ROUTE_DISTANCES {
        uuid id PK
        uuid tenant_id FK
        text from_city
        text to_city
        numeric distance_km
        int duration_minutes
        bool bidirectional "default true"
    }
    FARE_QUOTES {
        uuid id PK
        uuid tenant_id FK
        uuid booking_id FK
        text kind "ESTIMATE | FINAL"
        int version_no
        text status "ACTIVE | SUPERSEDED | ACCEPTED"
        uuid pricing_rule_version_id FK
        uuid tax_config_version_id FK
        text distance_source "ROUTE_TABLE | MANUAL | ACTUAL"
        numeric distance_km
        int trip_days
        jsonb inputs "everything the engine received"
        jsonb rounding_rule "mode + unit, frozen"
        numeric subtotal
        numeric tax_total
        numeric round_off
        numeric total
        numeric advance_amount
        timestamptz valid_until
        text override_reason
        uuid created_by FK
    }
    FARE_QUOTE_ITEMS {
        uuid id PK
        uuid tenant_id FK
        uuid fare_quote_id FK
        int sort_order
        text line_type "BASE_KM | ALLOWANCE | NIGHT | TOLL | TAX | ROUND_OFF..."
        text label_key "i18n key"
        numeric quantity
        numeric unit_rate
        numeric amount
        text basis "ESTIMATED | ACTUAL"
        bool included "included vs extra"
        bool taxable
    }

    PRICING_RULES ||--o{ PRICING_RULE_VERSIONS : versions
    PRICING_RULE_VERSIONS ||--o{ LOCAL_PACKAGES : includes
    PRICING_RULE_VERSIONS ||--o{ FARE_QUOTES : "used by"
    TAX_CONFIG_VERSIONS ||--o{ FARE_QUOTES : "used by"
    FARE_QUOTES ||--o{ FARE_QUOTE_ITEMS : lines
```

Rule from SRS FR-PRC-05c: for every `FARE_QUOTES` row, the sum of `FARE_QUOTE_ITEMS.amount` = `total`. The engine guarantees this, and tests verify it.

## 7. Bookings, trips, payments & invoices

```mermaid
erDiagram
    BOOKINGS {
        uuid id PK
        uuid tenant_id FK
        text booking_no "BK-2026-000123, unique per tenant"
        uuid customer_id FK
        text channel "WEBSITE | PHONE | WALK_IN"
        text trip_type
        text status "booking state machine"
        text payment_status "derived from payments"
        uuid vehicle_category_id FK
        timestamptz pickup_at
        timestamptz return_at
        int passengers
        text pickup_address
        text pickup_city
        text drop_address
        text drop_city
        uuid accepted_quote_id FK
        uuid cancellation_policy_version_id FK
        text cancelled_by "CUSTOMER | TENANT"
        text notes
    }
    BOOKING_STOPS {
        uuid id PK
        uuid tenant_id FK
        uuid booking_id FK
        int seq
        text address
        text city
    }
    BOOKING_STATUS_HISTORY {
        uuid id PK
        uuid tenant_id FK
        uuid booking_id FK
        text from_status
        text to_status
        text actor_type "USER | CUSTOMER | SYSTEM"
        uuid actor_id
        text reason
        timestamptz created_at
    }
    TRIPS {
        uuid id PK
        uuid tenant_id FK
        uuid booking_id FK "one trip per booking"
        numeric start_km
        numeric end_km
        timestamptz started_at
        timestamptz completed_at
        uuid final_quote_id FK "kind = FINAL"
    }
    TRIP_ASSIGNMENTS {
        uuid id PK
        uuid tenant_id FK
        uuid trip_id FK
        uuid driver_id FK
        uuid vehicle_id FK
        tstzrange blocked_period "no overlap per driver / per vehicle"
        text status "ACTIVE | RELEASED"
        text release_reason
        uuid assigned_by FK
    }
    TRIP_EXPENSES {
        uuid id PK
        uuid tenant_id FK
        uuid trip_id FK
        text type "TOLL | PARKING | STATE_TAX | OTHER"
        numeric amount
        text note
        uuid recorded_by FK
    }
    PAYMENTS {
        uuid id PK
        uuid tenant_id FK
        uuid booking_id FK
        text kind "ADVANCE | PART | FINAL | REFUND"
        text method "CASH | UPI | BANK_TRANSFER | ONLINE"
        numeric amount
        text reference_utr "required for UPI/bank; unique per tenant"
        text status "PENDING_VERIFICATION | VERIFIED | REJECTED"
        uuid recorded_by FK
        uuid collected_by_driver_id FK
        uuid verified_by FK
        timestamptz verified_at
        bool verification_attested "ticked: checked in bank/UPI app"
        text rejection_reason
        timestamptz paid_at
    }
    INVOICES {
        uuid id PK
        uuid tenant_id FK
        uuid booking_id FK
        text invoice_no "INV/2026-27/0001, unique per tenant"
        text financial_year
        jsonb seller_snapshot "company name, address, GSTIN at issue time"
        jsonb buyer_snapshot
        numeric total
        numeric paid
        numeric balance
        uuid pdf_file_id
        timestamptz issued_at
    }
    INVOICE_ITEMS {
        uuid id PK
        uuid tenant_id FK
        uuid invoice_id FK
        int sort_order
        text description
        numeric quantity
        numeric unit_rate
        numeric amount
        text sac_code
    }

    BOOKINGS ||--o{ BOOKING_STOPS : has
    BOOKINGS ||--o{ BOOKING_STATUS_HISTORY : logs
    BOOKINGS ||--o| TRIPS : "runs as"
    TRIPS ||--o{ TRIP_ASSIGNMENTS : has
    TRIPS ||--o{ TRIP_EXPENSES : has
    BOOKINGS ||--o{ PAYMENTS : has
    BOOKINGS ||--o{ INVOICES : billed
    INVOICES ||--o{ INVOICE_ITEMS : lines
```

## 8. Notifications, audit & supporting tables

```mermaid
erDiagram
    NOTIFICATION_SETTINGS {
        uuid id PK
        uuid tenant_id FK
        text event_key "booking.confirmed..."
        text channel "EMAIL | SMS | WHATSAPP | PUSH"
        bool enabled
    }
    NOTIFICATIONS {
        uuid id PK
        uuid tenant_id FK
        text event_key
        text channel
        text recipient_masked "r***@gmail.com"
        text status "QUEUED | SENT | FAILED | NOT_ENABLED"
        int attempts
        text last_error
        text entity_type
        uuid entity_id
        timestamptz sent_at
    }
    AUDIT_LOGS {
        uuid id PK
        uuid tenant_id FK "null = platform action"
        text actor_type "USER | PLATFORM_ADMIN | SYSTEM"
        uuid actor_id
        text action "payment.verified, booking.cancelled..."
        text entity_type
        uuid entity_id
        jsonb changes "before/after summary, no secrets"
        text ip
        text request_id
        timestamptz created_at
    }
    TENANT_SEQUENCES {
        uuid tenant_id PK, FK
        text scope PK "BOOKING_2026 | INVOICE_2026-27"
        bigint next_value
    }
    IDEMPOTENCY_KEYS {
        uuid tenant_id PK, FK
        text key PK
        text request_hash
        jsonb response
        timestamptz expires_at
    }
```

## 9. Which tables are tenant-owned (RLS)

> **Implemented in Phase 4** (migration `20261213072834_tenant_isolation`, ADR-0013). The tests in
> `apps/api/test/rls.e2e-spec.ts` read this list from the database itself and fail if a table with `tenant_id` lacks RLS.

| Group | Tables | `tenant_id` + RLS? |
|---|---|---|
| Platform | `modules`, `permissions`, `platform_settings`, `platform_job_runs`, `platform_feature_flags`, `platform_admins`, `platform_admin_recovery_codes` | **No**: platform tables. `modules`, `permissions` and `platform_feature_flags` are read-only for the app; the others are reachable only by the platform role. |
| Plans (Phase 5) | `subscription_plans`, `plan_modules` | No `tenant_id`, but **RLS**: a company sees only the plan it is on (custom plans stay private); the platform role manages them. |
| Tenants | `tenants` | RLS on `id`: the app role reads **only its own** row; the platform role reads all. |
| Platform about a tenant | `tenant_domains`, `tenant_feature_overrides`, `tenant_subscriptions`, `subscription_payments`, `tenant_module_overrides`, `tenant_limit_overrides`, `support_sessions`, `subscription_notices` | Yes. Tenants may only **read** their own rows; only the Super Admin (platform role) writes them. |
| Tenant | all other tables (`tenant_settings`, users, roles, `role_permissions`, `user_roles`, `auth_tokens`; Phase 6: `customers`, `tenant_pages`, `tenant_payment_details`; Phase 7: `vehicle_categories`, `vehicles`, `vehicle_documents`, `drivers`, `driver_unavailability`; Phase 8: `pricing_settings_versions`, `pricing_rules`, `pricing_rule_versions`, `local_packages`, `tax_config_versions`, `route_distances`; later quotes, bookings, trips, payments, invoices, notifications, sequences, idempotency keys) | **Yes** |
| Mixed | `audit_logs`, `auth_sessions`, `refresh_tokens` | Yes. Tenant rows for the app role (current tenant only); rows with a null `tenant_id` (platform actions, Super Admin sessions) only for the platform role. `refresh_tokens.tenant_id` is copied from its session by a trigger. |

Tenant lookup by host (`tenant_domains`) happens **before** a tenant is known. It uses the separate, read-only
**platform database role** `taxi_platform` (ADR-0013), which can read tenants and domains but no tenant data.

**Phase 8 table changes (ADR-0017):** pricing and the route table, with these differences from `05` §3.4:
- **`pricing_settings_versions`** (new, immutable): the company-wide empty-return rule (`empty_return_mode`,
  `empty_return_value`; Q-P8-2), `empty_return_night_charge` and `empty_return_toll` (Q-P8-7, Q-P8-8), the night
  window as minutes of the day (`night_start_minute`, `night_end_minute`) and `extra_time_block_minutes` (Q-P8-9).
  These were per rule version in `05`; the owner decided them per company;
- `pricing_rules`: no `current_version_id`; the current version is the highest `version_no`;
- `pricing_rule_versions` (immutable): `night_charge`, `transfer_charge` (one airport/railway charge per rule, as rules
  are per trip type) and a `note`; no empty-return or night-window columns (company settings above);
- `local_packages` (immutable, per version): package names unique inside a version, ignoring case;
- `tax_config_versions` (immutable): no `gstin` (the company profile has it; GST can be switched on only with one),
  `split_mode` CGST_SGST / IGST, `taxable_line_types text[]` limited by a CHECK, `ca_confirmed`, `note`;
- `route_distances`: + `toll_estimate` (one direction), `parking_estimate` (per trip), `empty_return_mode` /
  `empty_return_value` (route override). City names are kept as typed and compared ignoring case (expression index).

The four version tables are **SELECT and INSERT only** for the app role: the database itself refuses to change or
delete a saved version. Rules are switched off (`is_active`), routes hidden (`deleted_at`).

**Phase 7 table changes (ADR-0016):** the five fleet tables as in `05` §3.3, with:
- `vehicle_categories`: no image yet (Later); name unique per company ignoring case (expression index, deleted rows
  excluded);
- `vehicles`: `fuel_type` enum (PETROL, DIESEL, CNG, LPG, ELECTRIC, HYBRID); registration number upper case
  letters/digits, unique per company among rows that are not deleted;
- `vehicle_documents`: `doc_type` RC / INSURANCE / PERMIT / FITNESS / PUC, **one row per type per vehicle**; no
  `file_id` yet (scans: Later);
- `drivers`: `alt_mobile` (E.164); licence number unique per company among rows that are not deleted; `user_id`
  unique when set (one driver per login);
- `driver_unavailability`: `starts_on` / `ends_on` (whole days) and `period`, which a trigger computes in the
  company's time zone; an **exclusion constraint** (`btree_gist`) refuses overlapping leave of one driver;
- `tenant_settings` + `customer_contact_for_driver` (ASSIGNED_UNTIL_COMPLETE / HIDDEN, Q-P7-5).

Categories, vehicles and drivers are never deleted by the app (`deleted_at`); documents and leave entries are.

**Phase 6 table changes (ADR-0015):** `customers` (as in `05` §3.3; `user_id` set for website registrations,
`(tenant_id, user_id)` unique; mobile/email not unique); `tenant_pages` (slug enum TERMS / PRIVACY / CANCELLATION /
ABOUT, `is_template`, `reviewed_at`; a page without a row is shown from the template); `tenant_payment_details`
(1:1 with `tenants`: UPI ID, all-or-none bank fields, `display_mode` UPI_ONLY / UPI_AND_BANK; Owner-only);
`tenant_settings` + `gstin`, `logo_file`, `hero_heading`, `hero_subtext`, `driver_contact_visibility`,
`driver_contact_mode`, `booking_settings_confirmed_at`. The app role may update only `display_name` and `legal_name`
of its **own** `tenants` row (column grant + RLS).

**Phase 5 table changes (ADR-0014):** plans with typed limits (`max_vehicles`, `max_drivers`, `max_staff`; NULL = no
limit) instead of `limits jsonb`; **one** `tenant_subscriptions` row per tenant (updated in place, history in the audit
log); `tenant_module_overrides` and `tenant_limit_overrides` instead of using `tenant_feature_overrides` for modules and
limits; `support_sessions`; `subscription_notices` (emails already sent); `platform_settings` as one typed row;
`platform_job_runs`; `tenants.setup_completed_at`.

**Phase 4 table changes:** `tenant_settings` (1:1 with `tenants`; booking settings, brand colours, tagline and website
contact as typed columns instead of the `branding`/`website` jsonb of `05` §3.1), `platform_feature_flags`
(key, enabled, description), `tenant_feature_overrides` (as in `05`), `refresh_tokens.tenant_id`.

## 10. Master-list coverage check
All 24 tables from `PROJECT_MASTER_INSTRUCTION.md` §7 are present:
- tenants ✔
- subscription_plans ✔
- tenant_subscriptions ✔
- users ✔
- roles ✔
- permissions ✔
- user_roles ✔
- vehicles ✔
- vehicle_categories ✔
- drivers ✔
- customers ✔
- bookings ✔
- booking_stops ✔
- pricing_rules ✔
- pricing_rule_versions ✔
- fare_quotes ✔
- fare_quote_items ✔
- trips ✔
- trip_expenses ✔
- payments ✔
- invoices ✔
- notifications ✔
- tenant_domains ✔
- audit_logs ✔

Extra tables needed by the SRS:

| Area | Extra tables |
|---|---|
| Platform, plans & settings | `tenant_settings`, `tenant_pages`, `modules`, `plan_modules`, `tenant_feature_overrides`, `subscription_payments`, `platform_settings` |
| Identity & sessions | `platform_admins`, `platform_admin_recovery_codes`, `role_permissions`, `auth_sessions`, `refresh_tokens`, `auth_tokens` |
| Fleet & drivers | `vehicle_documents`, `driver_unavailability` |
| Pricing, quotes & distance | `local_packages`, `tax_config_versions`, `cancellation_policy_versions`, `route_distances` |
| Bookings & invoices | `booking_status_history`, `trip_assignments`, `invoice_items` |
| Notifications & supporting | `notification_settings`, `tenant_sequences`, `idempotency_keys` |

Deferred to Later phases: `files` (document uploads), `coupons`, `seasonal_pricing`, `credit_notes`, custom-domain verification fields.
