# ADR-0016: Phase 7 implementation choices (Fleet & drivers)

- **Status:** Accepted ("PHASE 7 APPROVED", 2026-12-16; plan OK: "OK, Phase 7 shuru karo", 2026-12-16)
- **Date:** 2026-12-16
- **Builds on:** ADR-0005 (money, versions), ADR-0013 (tenant isolation), ADR-0014 (plans and limits), ADR-0015 (owner dashboard, staff limit)
- **Requirements:** SRS FR-FLT-01…06, FR-DRV-01…05; `04` §5; `05` §3.3; `06` §8, §11.4, §11.5 ("Fleet", "Drivers"); `07` §17 (T1, T4, T10, T19); `08` Phase 7

## Context
Phase 7 gives each company its fleet and its drivers:
- vehicle categories;
- vehicles with their document expiry dates and an "expiring soon" list;
- drivers with licence expiry and leave;
- an optional driver login and a small driver area.

Bookings, assignment and trips come in Phase 9. This phase stores what Phase 9 needs to refuse an assignment: vehicle
status, driver status and leave.

The owner's answers (2026-12-16):
| Question | Answer |
|---|---|
| Q-P7-1 | Default |
| Q-P7-2 | Default |
| Q-P7-3 | Default |
| Q-P7-4 | Default |
| Q-P7-5 | Default |

The owner's message was "OK, Phase 7 shuru karo" with no separate answers. As in Phase 6 (ADR-0015), the plan defined
that as accepting the suggested defaults. The owner confirms or changes them when reviewing the phase.

## Decisions

### 1. Data model (migration `*_fleet_drivers`)
Five new company tables. Each has:
- `tenant_id`;
- `UNIQUE (tenant_id, id)`;
- composite foreign keys, so a row can never point into another company;
- ENABLE + FORCE ROW LEVEL SECURITY with a `tenant_isolation` policy;
- explicit grants.

| Table | Columns and rules |
|---|---|
| `vehicle_categories` | `name` (1–40), `seats` (1–60), `is_ac` (default true), `description` (≤ 300), `sort_order` (0–999), `is_active`, `deleted_at`. The name is unique within the company, ignoring upper/lower case, among categories that are not deleted. |
| `vehicles` | `vehicle_category_id` (composite FK), `registration_no`, `make_model` (1–100), `seating_capacity` (1–60), `is_ac`, `fuel_type` (optional: PETROL, DIESEL, CNG, LPG, ELECTRIC, HYBRID), `colour` (≤ 30), `status` (ACTIVE, MAINTENANCE, INACTIVE), `deleted_at`. The registration number is unique within the company among vehicles that are not deleted. |
| `vehicle_documents` | `vehicle_id` (composite FK), `doc_type` (RC, INSURANCE, PERMIT, FITNESS, PUC), `doc_number` (≤ 50), `expiry_date` (date), `notes` (≤ 500). **One row per type per vehicle** (Q-P7-4). Index on `(tenant_id, expiry_date)` for the expiry list. |
| `drivers` | `user_id` (optional login; composite FK to `users`; unique when set), `name`, `mobile` (E.164), `alt_mobile`, `address` (≤ 300), `licence_no`, `licence_expiry` (date), `joining_date`, `status` (ACTIVE, ON_LEAVE, INACTIVE), `deleted_at`. The licence number is unique within the company among drivers that are not deleted. |
| `driver_unavailability` | `driver_id` (composite FK), `starts_on` and `ends_on` (whole days, both included), `period` (`tstzrange`), `reason` (≤ 200), `created_by_user_id`. |

**Normalised numbers:**
- Registration numbers are stored in upper case, without spaces, dashes or dots: "up 25 ab-1234" becomes
  "UP25AB1234". The database accepts only 4–12 letters and digits.
- Licence numbers follow the same rule, with 6–20 characters.
- The same registration number may exist in two different companies (T19).

**Leave periods (FR-DRV-03):**
- People enter whole days. A BEFORE INSERT/UPDATE trigger computes `period` from `starts_on` and `ends_on` in the
  **company's time zone** (`tenant_settings.timezone`, default Asia/Kolkata): from 00:00 on the first day to 00:00
  after the last day.
- So the app never computes time zones itself, and the dates and the period can never disagree.
- An **exclusion constraint** `EXCLUDE USING gist (tenant_id WITH =, driver_id WITH =, period WITH &&)` refuses two
  overlapping leaves of the same driver, even if two people save at the same moment. This needs the PostgreSQL
  extension `btree_gist` (free, marked trusted, included in PostgreSQL 17). The database owner `taxi_migrator` creates
  it in the migration. Phase 9 uses the same extension to stop double bookings.
- A leave is at most 366 days long. Leave in the past may be recorded.
- The `period` column is nullable in the table definition. A separate CHECK makes it required. That keeps the column
  usable through Prisma (which cannot write a `tstzrange`), while the database still never stores a leave without a
  period.

**Soft delete:** categories, vehicles and drivers are never deleted from the database. `deleted_at` hides them, and
their registration or licence number can be used again. Later phases keep bookings pointing at them. Documents and
leave entries are real deletes; the audit log keeps the record.

### 2. What counts towards the plan limits (Q-P7-1)
| Limit | Counted | Not counted |
|---|---|---|
| Vehicles (`max_vehicles`) | status ACTIVE or MAINTENANCE, not deleted | INACTIVE and deleted vehicles |
| Drivers (`max_drivers`) | status ACTIVE or ON_LEAVE, not deleted | INACTIVE and deleted drivers |

- **When the limit is checked:** when a counted vehicle or driver is added, and when one moves from INACTIVE to a
  counted status. Moving ACTIVE to MAINTENANCE (and back) never hits the limit.
- **How:** exactly like the staff limit (ADR-0015 §4), inside the transaction under a per-company advisory lock, so
  two people adding at the same moment cannot pass the limit.
- **When the limit is reached:** `403 PLAN_LIMIT_REACHED` with `{ limit: "VEHICLES" | "DRIVERS", max, used }`.
- A company that is already over its limit keeps everything; it just cannot add more.

### 3. Vehicle categories (FR-FLT-01, Q-P7-3)
- **Example categories:** when the company has no categories, `POST /vehicle-categories/examples` adds four editable
  examples: Sedan (4 seats), SUV (6), Innova (7) and Tempo Traveller (12), all AC. With any category present it
  answers `409 CONFLICT`. New companies start empty.
- **Inactive category:** hidden from the customer website (Phase 10); its vehicles stay as they are.
- **Delete:** refused (`409 CONFLICT`) while a vehicle that is not deleted uses the category.
- Category images: Later.

### 4. Vehicles (FR-FLT-02, FR-FLT-05, FR-FLT-06)
- New vehicles take seats and AC from the category on the screen, but the vehicle keeps its own values.
- The category must belong to the company and not be deleted (else `400`, field `categoryId`).
- Status MAINTENANCE or INACTIVE means "cannot be assigned"; Phase 9 enforces it.

### 5. Vehicle documents and expiry (FR-FLT-03, FR-FLT-04, FR-DRV-02, Q-P7-4)
- **Types:** RC, insurance, permit, fitness and PUC, one of each per vehicle. Adding a second document of the same
  type answers `409 ALREADY_EXISTS`.
- **Renewal:** edit the document and change the expiry date. The old and new dates are in the audit log.
- **Expiry states,** with "today" in the company's time zone:
  - **expired:** the expiry date is before today (the expiry date itself is the last valid day);
  - **expiring soon:** today up to **30 days** ahead (`EXPIRY_WARNING_DAYS`, the same for every company);
  - **OK:** later than that.
- **`GET /fleet/expiring?days=30`** (1–90, default 30): expired and soon-expiring documents, oldest first.
  **Driver licences** are in the same list for users who also have `driver.read`. Deleted and INACTIVE vehicles and
  drivers are left out: they are not on the road.
- **Dashboard:** counts of expired and soon-expiring documents and licences.
- **At assignment (Phase 9):** an expired insurance, permit or licence gives a warning, and the Owner or Manager can
  continue with a reason.
- Later: document scans (FR-FLT-07) and reminder emails (FR-FLT-08).

### 6. Drivers and leave (FR-DRV-01…03)
- Mobile numbers use the same rules as customers (Indian 10-digit or `+` country code), stored as E.164.
- **ON_LEAVE** is a status for longer absences. **Leave entries** are date ranges. Both make a driver unavailable in
  Phase 9.
- **Overlapping leave** of the same driver answers `409 CONFLICT` ("overlaps an existing leave"); the database
  constraint decides.

### 7. Driver login (Q-P7-2) and the driver area (FR-DRV-04/05, `06` §11.4)
**The login is optional.** The office can run everything without drivers logging in.

- **`POST /drivers/{id}/invite-login { email }`** (`driver.manage`):
  - creates a login with the role `driver` and sends the **invitation email** used for staff (free, a single-use
    link valid 72 hours);
  - if the invitation is still pending, it sends it again (the old link stops working);
  - refused when the driver already has an active login, when the driver is INACTIVE, or when the email belongs to
    another account of the company (`409`);
  - needs the plan module **"Driver and customer areas"** (`portals`), else `403 MODULE_NOT_IN_PLAN`.
- **`POST /drivers/{id}/remove-login`:** ends the login (to fix a wrong email, or when the driver should no longer
  log in):
  - the account is disabled and released (its email can be used again);
  - all sessions end at once;
  - open links stop working.
- **Deactivating a driver** (status INACTIVE, or delete) disables the login and ends all sessions at once.
  **Reactivating** makes the login active again if the driver had set a password. A pending invitation needs
  "send again".
- **Driver logins do not count** towards the staff limit (ADR-0015 §4). They are part of the driver limit through
  the driver record.
- **The driver area `/driver`** (mobile-first, on the company address; permission `driver_portal.access`):
  - `GET /driver/me`: own profile (name, mobile, licence expiry, status) and the company name;
  - `GET /driver/trips?scope=upcoming|history`: an **empty list until Phase 9**, with `availableFromPhase: 9`.
    Phase 9 fills it with trips filtered by `driver_id` = the driver of the login (T10).
  - A driver login without a driver record (for example after "remove login") gets `404`.
- After logging in, a driver goes to `/driver`, and staff go to `/manage`.

### 8. Driver sees the customer's phone (Q-P7-5, `09` Q8)
- New `tenant_settings.customer_contact_for_driver`:
  - `ASSIGNED_UNTIL_COMPLETE` (default): shown from assignment until the trip is completed;
  - `HIDDEN`: the driver calls the office.
- It is edited with the other booking settings (`PATCH /tenant/settings`, `settings.update`) and **applied to trips
  in Phase 9**.

### 9. Endpoints
| Endpoint | Permission |
|---|---|
| `GET /vehicle-categories` · `POST /vehicle-categories` · `PATCH/DELETE /vehicle-categories/{id}` | `fleet.read` · `fleet.manage` |
| `POST /vehicle-categories/examples` | `fleet.manage` |
| `GET /vehicles` (`?status=&categoryId=&q=`) · `GET /vehicles/{id}` | `fleet.read` |
| `POST /vehicles` · `PATCH/DELETE /vehicles/{id}` | `fleet.manage` |
| `GET /vehicles/{id}/documents` · `POST /vehicles/{id}/documents` · `PATCH/DELETE /vehicle-documents/{id}` | `fleet.read` · `fleet.manage` |
| `GET /fleet/expiring?days=30` | `fleet.read` (licences only with `driver.read` too) |
| `GET /drivers` (`?status=&q=`) · `GET /drivers/{id}` | `driver.read` |
| `POST /drivers` · `PATCH/DELETE /drivers/{id}` | `driver.manage` |
| `POST /drivers/{id}/invite-login` · `POST /drivers/{id}/remove-login` | `driver.manage` |
| `GET /drivers/{id}/unavailability` · `POST /drivers/{id}/unavailability` · `DELETE /driver-unavailability/{id}` | `driver.read` · `driver.manage` |
| `GET /driver/me` · `GET /driver/trips` | `driver_portal.access` |

- **No new permissions:** the five used here are in the catalogue since Phase 3.
- **Default bundles:** Owner and Manager manage; Booking staff can view vehicles and drivers; Accountant has none.
- **Lists are not paged:** the plan limits keep them small. At most 1 000 rows are returned.
- **Concurrent edits (`06` §8):**
  - `PATCH /vehicles/{id}` and `PATCH /drivers/{id}` accept an optional `version` (the `updatedAt` the screen
    loaded).
  - If someone else saved in between, the answer is **`409 STALE_UPDATE`** instead of overwriting their change.
  - The website always sends it.

### 10. Security and privacy
- **Isolation tests:**
  - T1/T3: A asks for or changes B's category, vehicle, document, driver or leave by id → 404, and B's row is
    unchanged.
  - T4: a vehicle with B's category, or a document for B's vehicle, is refused by the API (404/400) and by the
    database (composite FK).
  - T19: the same registration number in A and B is allowed.
  - T10 (part): a driver gets 403 on staff endpoints, and sees only their own profile. Driver trips follow in
    Phase 9.
  - T12/T13: the RLS matrix covers the 5 new tables automatically.
- **Audit log:**
  - Vehicles, categories and documents: changes with old and new values (registration number, status, category,
    expiry dates). Document numbers only by field name.
  - **Drivers:** only the **names of changed fields**, never values (licence number, address, mobile: 07 §14).
    Status changes are logged with old and new status.
  - **Leave:** the dates are logged, never the reason (it may be medical).
- **T16** (document files) stays "Later" with FR-FLT-07: no files are uploaded in Phase 7.

### 11. Dashboard and setup checklist
- **New tiles:**
  - vehicles: used / limit, and how many are in maintenance;
  - drivers: used / limit, and how many are on leave today;
  - documents: expired, and expiring within 30 days.

  Each tile is shown only with the matching permission and plan module.
- **Checklist:** the steps "vehicle categories", "vehicles" and "drivers" are now real. Each is done when at least
  one active category, vehicle or driver exists. They are required steps when the plan includes the fleet module, and
  are not shown otherwise. "Prices" and "route table" stay "coming in Phase 8".

### 12. Website
- **Company dashboard** (permission and plan aware, like Phase 6):
  - `/manage/vehicles` (list, add, filters, the vehicle limit);
  - `/manage/vehicles/{id}` (edit, status, documents);
  - `/manage/categories`;
  - `/manage/expiring` (expired and expiring soon);
  - `/manage/drivers` (list, add, the driver limit);
  - `/manage/drivers/{id}` (edit, status, leave, login).
- **Driver area:** `/driver` (my trips, which stay empty until Phase 9, and my profile), mobile-first.
- **Booking settings:** the new choice from §8.
- All text is in `messages/en.ts`. The plain styling of Phase 6 is kept; the visual direction comes in Phase 10.

### 13. New error code
`STALE_UPDATE` (409), defined in `06` §5 and §8 and used for the first time here.

## Alternatives considered
- **Leave stored only as two dates, with the overlap check in code:** simpler, but two people saving at once could
  create an overlap, and Phase 9 needs ranges for its own exclusion constraints anyway. Rejected.
- **Computing the leave period in the app:** time-zone arithmetic in two places (app and database). Rejected for the
  trigger.
- **A `vehicle_documents` history table:** keeps every old expiry date as a row. The audit log already keeps them, and
  scans (FR-FLT-07) will need their own design. Deferred.
- **Per-company warning window (7–90 days):** the alternative in Q-P7-4. The default (30 days for everyone) was kept;
  it can become a setting later without changing the data.
- **Example categories for every new company automatically:** the alternative in Q-P7-3; not chosen.
- **Driver login by mobile number + first password (Q-P7-2 alternative):** about 1 extra day; not chosen.

## Consequences
- The owner runs `npm run db:migrate` once (new tables, extension and setting), then `npm run db:seed` for the demo
  fleet.
- **Demo data:**
  - `bareilly`: 4 categories, 5 vehicles with UP25 numbers, 3 drivers (the existing "Demo Driver" login is linked to
    one of them), documents that are expired or expiring soon, and one leave entry;
  - `demo2`: a small fleet within its "Lite" limits (2 vehicles, 3 drivers). Lite has no driver area, so its driver
    login shows "Not in your plan".
- Phase 9 builds assignment on this: vehicle status, driver status, leave (`period`), document expiry and the setting
  in §8.
