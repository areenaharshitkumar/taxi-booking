# ADR-0017: Phase 8 implementation choices (Pricing engine)

- **Status:** Accepted (plan OK and worked examples provisionally approved: "OK, ye examples provisional approve hain.
  Phase 8 shuru karo", 2026-12-16)
- **Date:** 2026-12-16
- **Builds on:** ADR-0005 (money, versions, snapshots), ADR-0008 (distance), ADR-0013 (tenant isolation), ADR-0014
  (plans and modules), ADR-0016 (vehicle categories)
- **Requirements:** SRS FR-PRC-01…09 with the calculation order in §H, FR-QTE-01…04; `05` §3.4 and §6; `06` "Pricing &
  routes" and "Quotes"; `07` §17 (T1, T4); `08` Phase 8; `docs/PRICING_EXAMPLES.md`

## Context
Phase 8 lets each company set its own prices and lets staff calculate an itemised fare. Saving quotes, bookings and
the final fare after a trip come in Phase 9; the public website quote comes in Phase 10.

The owner's answers (2026-12-16):
| Question | Answer |
|---|---|
| Q-P8-1 Rate card | The rates are demo placeholders. The real card comes from the Bareilly client. **Every rate is editable per company.** |
| Q-P8-2 Empty return | Default "full return", as a **company-level setting** that can be **changed for any route**. |
| Q-P8-3 Toll/parking per route | Default (yes, optional per route). |
| Q-P8-4 Airport/railway | Default (by km like one-way, plus a flat charge, no driver allowance). |
| Q-P8-5 GST | Default, and **both the rate and the taxed lines are configurable**. A CA must verify. |
| Q-P8-6 One-way overnight | Default: calendar days (21:00 → 03:00 = 2 days of allowance). |
| Q-P8-7 Night charge on the empty drive back | Default **no**, but **configurable per company**. |
| Q-P8-8 Toll for the empty drive back | Default **no** (one direction only), but **configurable per company**. |
| Q-P8-9 Extra time | Default: rounded up to the next 30 minutes. |

The worked examples (`docs/PRICING_EXAMPLES.md`) are **provisionally** approved: the rates are demo values. When the
real rate card arrives, the examples and their tests are checked again.

The owner also asked that **rates and these rules are easy to change**, and that **a confirmed booking's fare snapshot
never changes**.

## Decisions

### 1. Data model (migration `*_pricing`)
Six new company tables. Each has `tenant_id`, `UNIQUE (tenant_id, id)`, composite foreign keys, ENABLE + FORCE ROW
LEVEL SECURITY with a `tenant_isolation` policy, and explicit grants (as ADR-0016 §1).

| Table | Purpose and rules |
|---|---|
| `pricing_settings_versions` | **Company-wide pricing rules**, one immutable row per save (§3). |
| `pricing_rules` | One row per vehicle category and trip type: `UNIQUE (tenant_id, vehicle_category_id, trip_type)`, `is_active`. |
| `pricing_rule_versions` | The rates of a rule, one immutable row per save (§4). |
| `local_packages` | Packages (hours + km + price) of one LOCAL rule version, immutable. |
| `tax_config_versions` | GST settings, one immutable row per save (§6). |
| `route_distances` | The route table (§5), editable, soft delete. |

- **Immutable tables:** `taxi_app` gets only SELECT and INSERT on the four version tables, so the database itself
  blocks any change or deletion of a saved version (ADR-0005 §3). `pricing_rules` and `route_distances` get SELECT,
  INSERT, UPDATE (no DELETE: routes use `deleted_at`, rules are switched off).
- **The current version** is the one with the highest `version_no`. There is no "current version" pointer to keep
  in step. `UNIQUE (tenant_id, …, version_no)` and a per-rule advisory lock make two saves at the same moment get
  1, 2, … without gaps or doubles.
- **Money** is `numeric(10,2)` (rates) or `numeric(12,2)` (package prices), never a float, and `CHECK >= 0`.
- **No version yet** (a new company): the built-in defaults apply: settings as in §3, GST off. The quote snapshot
  then records `versionNo: 0`.

### 2. Trip types
`ONE_WAY`, `ROUND_TRIP`, `LOCAL`, `AIRPORT_TRANSFER`, `RAILWAY_TRANSFER`. Each category can have one rule per trip
type. Which rate fields a trip type uses:

| Field | ONE_WAY | ROUND_TRIP | LOCAL | AIRPORT / RAILWAY |
|---|---|---|---|---|
| Per km | ✔ | ✔ | – | ✔ |
| Minimum km per day (0 = off) | ✔ | ✔ | – | – |
| Driver allowance per day | ✔ | ✔ | – | – (Q-P8-4) |
| Night charge per night | ✔ | ✔ | ✔ | ✔ |
| Extra km rate | ✔ | ✔ | ✔ | ✔ |
| Extra hour rate | – | – | ✔ | – |
| Airport / railway charge (flat) | – | – | – | ✔ |
| Local packages | – | – | ✔ (at least one) | – |

The screen shows only the fields of the trip type; the others are stored as 0. **A "copy from" button** fills the
form from another category or trip type, so entering a full rate card is quick.

### 3. Company pricing settings (`pricing_settings_versions`)
Company-wide, versioned, edited with `pricing.manage`:

| Setting | Default | Owner decision |
|---|---|---|
| Empty return of one-way and transfer trips: `NONE`, `FIXED_KM` (value = km), `PERCENT` (value = % of the distance) or `FULL` | `FULL` | Q-P8-2 |
| Night charge also for the empty drive back | off | Q-P8-7 |
| Toll also for the empty drive back | off | Q-P8-8 |
| Night window | 22:00–06:00 (stored as minutes of the day) | B 10 |
| Extra time is charged in blocks of N minutes, rounded up (1 = exact minutes, up to 60) | 30 | Q-P8-9 |

Advance %, quote validity and the rounding rule already live in the booking settings (`tenant_settings`, Phase 4).

### 4. Pricing rules and versions (`pricing_rules`, `pricing_rule_versions`, `local_packages`)
- `POST /pricing-rules` creates a rule with its first version. `POST /pricing-rules/{id}/versions` saves new rates as
  the next version. The body carries `basedOnVersionNo`. When someone saved in between, the answer is
  **`409 STALE_UPDATE`**.
- A version may carry a short note ("rates from the client's card, Jan 2027").
- `PATCH /pricing-rules/{id} { isActive }` switches a rule off (no quotes for that category and trip type) or on.
- The screen says **"changes apply to new quotes only"**. Old versions are listed in a history and never change.
- A LOCAL rule needs 1–10 packages (name, 1–24 hours, 1–1000 km, price). Package names are unique inside a version.
- The category must belong to the company and not be deleted (else `400`, field `vehicleCategoryId`; another
  company's category is refused by the API and by the composite foreign key, T4).

### 5. Route table (`route_distances`) and distance (ADR-0008)
- Fields: from city, to city, km (0.1–5000), typical driving time (1–6000 minutes), both directions (default yes),
  optional **toll estimate for one direction** and **parking estimate per trip** (Q-P8-3), optional **empty-return
  override** (Q-P8-2), notes.
- City names are trimmed with single spaces, kept as typed, and compared ignoring upper/lower case. A route is
  unique per company among routes that are not deleted (partial unique index on `lower(from), lower(to)`).
  From and to must differ.
- **Lookup:** the exact direction first, then the reverse direction of a route that works both ways. Adding a route
  whose reverse already exists as a both-ways route (or the other way round) answers `409 ALREADY_EXISTS`.
- Edits carry `version` (`updatedAt`): `409 STALE_UPDATE` on a stale save. Delete = `deleted_at`.
- **`DistanceProvider`** with three providers:
  - `ROUTE_TABLE`: the route above, or "not found";
  - `MANUAL`: the km and minutes typed by staff;
  - `GOOGLE_MAPS`: always answers **`NOT_ENABLED`** ("Coming soon"). It contains no network code and needs no key.
- A route that is not in the table gives **"quote on request"**, never an error.

### 6. GST settings (`tax_config_versions`, Q-P8-5)
- Only the Owner may change them (`tax.manage`). Everyone with `pricing.read` may view them.
- Fields:
  - on/off (default **off**);
  - the **rate in %, typed by the company** (0.01–99.99). There is no rate in the code;
  - `CGST_SGST` (each half of the rate) or `IGST`;
  - SAC code (optional, 4–8 digits);
  - **which line types are taxed.** Default: distance fare, empty return, package, extra km, extra hours, driver
    allowance, night charge, airport and railway. Not by default: toll, parking, state tax, other;
  - "a CA has checked these settings" tick box.
- Switching GST on needs the company's **GSTIN in the company profile** (Phase 6): a company without a GST
  registration must not charge GST.
- The screen and the docs say clearly: **"Get a qualified CA to verify these settings before charging GST."** Until
  the box is ticked, the screen shows that warning in red.

### 7. The pricing engine (pure)
`apps/api/src/pricing/engine/`: no database, no network, no clock. The same input always gives the same output.
It has its own version string (`ENGINE_VERSION = "1.0.0"`), stored in every snapshot.

- **Money:** a decimal.js type (Prisma's `Decimal`, precision 40, half-up). Money in JSON is a string ("6850.00").
  JavaScript numbers are used only for counts (days, nights, minutes).
- **Calculation order** (SRS §H, the rules of `PRICING_EXAMPLES.md` §4):
  1. chargeable km: the customer's km (one-way: the distance; round trip: twice the distance), the empty return
     (the route's override, else the company setting), and the minimum km per day if set. The distance line shows
     max(customer km, minimum × days − empty-return km);
  2. distance fare, or the package price for LOCAL;
  3. driver allowance × trip days;
  4. night charge × nights;
  5. airport or railway charge;
  6. toll, parking, state tax and other (estimates);
  7. GST on the taxed lines;
  8. round-off;
  9. advance.
- **Trip days:** calendar days in the company's time zone, from the pickup date to the date the customer's last
  drive ends (Q-P8-6).
- **Nights:** a night is the window (default 22:00–06:00) that starts on a calendar day. A night counts once if any
  driving with the customer overlaps it (touching the edges does not count). The empty drive back of a one-way trip
  counts only when the company switched that on (Q-P8-7). Staff may correct the number for one quote.
- **Toll:** one direction for one-way and transfers; two for round trips; plus the empty drive back when the
  company switched that on (Q-P8-8). Parking is once per trip. Staff may replace any estimate for one quote.
- **Lines:** each has a type, an English label, quantity, unit, unit rate, amount, `basis` (ESTIMATED or ACTUAL),
  `included` and `taxable`. Excluded lines (amount 0) say what is charged later ("Extra km: ₹12/km, on actuals").
- **Rounding:** every line to paise (half-up); GST per half (CGST and SGST) to paise; the total by the company's
  rounding rule (none, nearest ₹1, nearest ₹10; half-up), with a visible round-off line when it is not zero.
  **Invariant:** the lines add up exactly to the total, or the engine refuses (throws) instead of answering.
- **Advance:** advance % of the total, rounded with the same rule, never more than the total.
- **Final fare** (`calculateFinal`, used from Phase 9): from the quote's frozen input plus the actuals. Extra km
  beyond the quoted km at the extra-km rate; LOCAL extra time in blocks (Q-P8-9) at the extra-hour rate; toll,
  parking, state tax and other from receipts. For outstation trips the proposal is: driver allowance for the actual
  calendar days but never fewer than quoted, and the quoted nights unless staff correct them (the trip's start and
  end times do not show when the car was driving). LOCAL trips count nights from the actual times. **These
  outstation rules are confirmed with worked examples at the start of Phase 9**, before bookings use them.

### 8. Snapshots: a confirmed fare never changes
- The calculator returns a **snapshot**: the complete engine input (every rate, setting, distance, time and
  estimate used, as strings), the version ids and numbers, the rounding rule, the advance %, the validity, the engine
  version and the result.
- Running the engine again on a snapshot's input gives exactly the same lines and totals, whatever has changed in
  the company's prices since. Phase 9 stores this snapshot with the quote and the booking and computes the final
  fare from it, never from current prices.
- The version rows a snapshot points to can never be changed or deleted (§1).

### 9. Fare calculator for staff
- `POST /quotes/calculate`: a **preview that saves nothing**. It needs `quote.create` **and** `pricing.read`, so the
  plan must include the `bookings` and `pricing` modules.
- Input: trip type, vehicle category, package (LOCAL), from/to with `ROUTE_TABLE` or km and minutes with `MANUAL`
  (`GOOGLE_MAPS` → `501 NOT_ENABLED`), pickup time, return start time (round trip), optional estimates and nights.
- Output: either `{ outcome: "QUOTED", quote, snapshot }` or `{ outcome: "QUOTE_ON_REQUEST", reason }` with reason
  `ROUTE_NOT_FOUND`, `PRICING_NOT_SET` (no active rule with a version) or `CATEGORY_INACTIVE`. A package id that is
  not in the current version (the prices changed after the screen loaded) answers `400` on `packageId`.
- A round trip's return start must not be before the outbound arrival. A trip may last at most 60 calendar days.
- The quote shows: the lines, included and excluded items, the estimated total, the advance, and **valid until** (now
  + the company's quote validity).

### 10. Endpoints
| Endpoint | Permission |
|---|---|
| `GET /pricing-settings` · `POST /pricing-settings/versions` | `pricing.read` · `pricing.manage` |
| `GET /pricing-rules` (all categories × trip types, current versions) · `GET /pricing-rules/{id}` (with history) | `pricing.read` |
| `POST /pricing-rules` · `POST /pricing-rules/{id}/versions` · `PATCH /pricing-rules/{id}` | `pricing.manage` |
| `GET /tax-config` (current + history) · `POST /tax-config/versions` | `pricing.read` · `tax.manage` |
| `GET /routes` (`?q=`) · `GET /routes/{id}` | `route.read` |
| `POST /routes` · `PATCH /routes/{id}` · `DELETE /routes/{id}` | `route.manage` |
| `POST /quotes/calculate` | `quote.create` + `pricing.read` |

- **No new permissions:** all of them are in the catalogue since Phase 3. Default bundles: Owner and Manager manage
  pricing and routes; Booking staff view and calculate; Accountant views; `tax.manage` is Owner-only (Q-P3-1).
- The plan module `pricing` is checked through the permissions (`MODULE_NOT_IN_PLAN`).
- Lists are not paged (at most 1 000 routes are returned; paging comes when a company needs more).

### 11. Security, audit and isolation
- Isolation tests: T1 (A cannot read or change B's rule, version, route by id → 404; B's rows unchanged), T4 (a rule
  with B's category → 400 by the API, and refused by the composite foreign key), the RLS matrix covers the six new
  tables automatically, and the immutable tables refuse UPDATE and DELETE for `taxi_app`.
- Audit log: every new pricing-settings version, rule, rule version (old and new rates), rule on/off, GST version
  (old and new values) and route change (old and new values).

### 12. Setup checklist and screens
- Checklist steps **"Prices"** (at least one active rule with a version for an active category) and **"Route
  table"** (at least one route) become real; required when the plan includes the `pricing` module.
- Screens (all text in `messages/en.ts`): `/manage/pricing` (company pricing rules + the rate grid),
  `/manage/pricing/edit` (one rule: form, copy from, history), `/manage/routes`, `/manage/tax` and
  `/manage/fare-calculator`.

### 13. Demo data
`bareilly` gets the demo rate card of `PRICING_EXAMPLES.md` for its 4 categories (one-way, round trip and local
8 h / 80 km) and the 3 demo routes (Delhi, Nainital, Lucknow), marked "Demo distance" in the notes. `demo2` gets a
small rate card and one route. GST stays off. Created once; changes made in the dashboard are kept.

## Alternatives considered
- **Empty-return rule per category** (the original Q-P8-2 alternative): replaced by the owner's answer (company
  setting + route override).
- **A "current version" pointer column:** needs UPDATE rights on rules for every save and can drift from the
  versions. The highest `version_no` is enough.
- **Night window per rule** (as `05` §3.4 proposed): the owner decided the window per company (B 10).
- **Time columns (`time`) for the night window:** Prisma returns them as dates on 1970-01-01, which invites time-zone
  mistakes. Minutes of the day are plain integers.
- **The engine in `packages/shared`:** would put a decimal library and the pricing code into the website bundle.
  The website asks the API instead.
- **Errors for an unknown route or a missing price:** the website (Phase 10) shows "quote on request" in both cases,
  so the calculator returns an outcome instead of an error.

## Consequences
- The owner runs `npm run db:migrate` once (six new, empty tables), then `npm run db:seed` for the demo prices.
- When the real rate card arrives: the company types it in `/manage/pricing`; the worked examples are recalculated
  and their tests updated.
- Phase 9 stores the snapshot with quotes and bookings, adds quote overrides with a reason, the commit-time "lines =
  total" database check, the cancellation policy, and the final fare from actuals.
