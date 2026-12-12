# 02 — Software Requirements Specification (SRS)

| Field | Value |
|---|---|
| Product | Multi-Tenant Taxi Booking SaaS ("TaxiPlatform", working name) |
| Version | 0.3 (Phase 1) |
| Date | 2026-12-12 |
| Status | Reviewed by owner. v0.2 adds owner tweaks: configurable quote validity and lead time, expiry reminders + grace period, rounding invariant. v0.3 adds mandatory Super Admin TOTP with recovery codes (FR-AUTH-14/a/b). ✅ Approved ("PHASE 1 APPROVED", 2026-12-12). |
| Based on | `01-PRD.md` v0.2, `BUSINESS_QUESTIONS.md`, `CLAUDE.md` owner decisions |

---

## 1. Introduction

### 1.1 Purpose
This document turns the PRD into exact, testable requirements. Developers build from it, and tests check against it. If something here conflicts with `CLAUDE.md` owner decisions, `CLAUDE.md` wins.

### 1.2 Conventions
- Each requirement has an ID: `FR-<MODULE>-<nn>` (functional) or `NFR-<AREA>-<nn>` (non-functional).
- **Priority tags:** `[MVP]` first launch · `[Later]` after MVP · `[Soon]` built as a disabled "Coming soon" adapter.
- **"Must"** = mandatory. **"Should"** = strongly wanted, can slip with owner OK.
- 🔶 **Proposed default**: a value Claude proposes. It is listed in §11 for owner confirmation and is not final until confirmed.

### 1.3 Definitions
| Term | Meaning |
|---|---|
| Tenant | One taxi business using the platform (e.g. the Bareilly client) |
| Platform | The central system run by the Super Admin |
| Route table | Tenant-maintained list of city-to-city distances and durations |
| Quote | An itemised fare estimate with a validity period |
| Fare snapshot | Frozen copy of the quote's pricing rules, inputs and results, stored with a booking |
| UTR | Unique Transaction Reference of a UPI/bank (IMPS/NEFT) payment |
| Verified payment | A payment an authorised user has confirmed by checking the tenant's bank/UPI app (or cash physically received) |
| `NOT_ENABLED` | The explicit answer a disabled ("Coming soon") integration returns |

### 1.4 References
`PROJECT_MASTER_INSTRUCTION.md` · `01-PRD.md` · `BUSINESS_QUESTIONS.md` · `INTEGRATIONS.md` · `DESIGN_PRINCIPLES.md` · ADRs in `docs/decisions/`

---

## 2. Overall description

### 2.1 Actors
Super Admin, Taxi Owner, Manager, Booking Staff, Accountant, Driver, Customer (registered or guest), plus **System** (background jobs, e.g. emails, quote expiry).

### 2.2 Operating environment
- **Browsers:** last 2 versions of Chrome, Edge, Firefox, Safari. Android Chrome and iOS Safari are the main mobile targets.
- **Server:** Node.js LTS, PostgreSQL 16+, Redis-compatible server 6.2+.
- **Local development:** Windows without Docker (see ADR-0009).
- **Time zone:** all timestamps stored in UTC and shown in **Asia/Kolkata (IST)**. Times are tenant-configurable later.
- **Currency:** INR (₹), 2 decimal places stored.

### 2.3 Constraints
Fixed tech stack, modular monolith, no paid services without approval, and original design only (see `CLAUDE.md`).

### 2.4 Assumptions
- Each tenant operates in one currency (INR) and one time zone (IST) in the MVP.
- Staff work on a desktop or laptop. Drivers and customers mostly use phones.
- Internet connectivity is available. There is no offline mode in the MVP.

---

## 3. Functional requirements — Tenancy & platform foundation (TEN)

| ID | Requirement | Priority |
|---|---|---|
| FR-TEN-01 | Every tenant-owned record must carry a `tenant_id`. | MVP |
| FR-TEN-02 | The tenant is resolved **server-side**: from the request host's subdomain (website) or from a tenant header (API/mobile). It is then validated against the authenticated user's memberships. A client-sent tenant id is never trusted alone. | MVP |
| FR-TEN-03 | Database access for tenant data must go through PostgreSQL Row Level Security with the current tenant set per request/transaction. | MVP |
| FR-TEN-04 | Any attempt to read, create, update or delete another tenant's data must fail. It returns "not found" (never revealing existence) and is logged. | MVP |
| FR-TEN-05 | A suspended tenant's website shows a neutral "temporarily unavailable" page. Its staff cannot log in. Super Admin access continues. | MVP |
| FR-TEN-06 | Each tenant has settings (company info, branding tokens, booking rules, payment instructions, policy texts) and feature flags (modules from its plan). | MVP |
| FR-TEN-07 | A module that the tenant's plan doesn't include is hidden in the UI and refused by the API (`MODULE_NOT_IN_PLAN`). | MVP |
| FR-TEN-08 | Subdomains are unique, lowercase, 3–30 characters (a–z, 0–9, hyphen), and not on a reserved list (www, api, admin, app, mail, …). | MVP |
| FR-TEN-09 | Custom domains per tenant, with ownership verification. | Later |
| FR-TEN-10 | One person (email) may have accounts in several tenants. Each tenant's account and data stay separate. | MVP |

## 4. Functional requirements — by module

### A. Authentication & authorization (AUTH)
| ID | Requirement | Priority |
|---|---|---|
| FR-AUTH-01 | Users log in with email and password, within a tenant (or on the platform admin site for Super Admin). | MVP |
| FR-AUTH-02 | Customers can self-register on a tenant website: name, email, mobile, password. Email verification link is sent. | MVP |
| FR-AUTH-03 | Guest booking: customer books with name, email and mobile, without a password. They receive a secure link to view that booking. They can later register with the same email to see past guest bookings, after email verification. | MVP |
| FR-AUTH-04 | Staff, drivers and owners are created by invitation email (set-password link, expires in 🔶 72 h). No public sign-up for them. | MVP |
| FR-AUTH-05 | Password reset by emailed one-time link (🔶 valid 30 min, single use). The response never reveals whether the email exists. | MVP |
| FR-AUTH-06 | Passwords are hashed with a modern slow algorithm (argon2id). Minimum 8 characters, and common or breached passwords are rejected (local list). | MVP |
| FR-AUTH-07 | Short-lived access token (🔶 15 min) plus a rotating refresh token (🔶 30 days) stored in an httpOnly secure cookie. Reuse of an old refresh token revokes that session family. | MVP |
| FR-AUTH-08 | Users can see their active sessions and log out one or all. Owners can force-logout staff. | MVP |
| FR-AUTH-09 | Login, registration, reset and OTP endpoints are rate-limited per IP and per account. After repeated failures, a temporary lockout applies (🔶 5 failures → 15 min). | MVP |
| FR-AUTH-10 | Role-based access control: permissions are checked in the backend on every protected endpoint. Roles are bundles of permissions (see §4.N). | MVP |
| FR-AUTH-11 | The Taxi Owner can change staff role assignments and toggle individual permissions for Manager / Booking Staff / Accountant, but never beyond what the plan allows. They cannot grant Super Admin powers. | MVP |
| FR-AUTH-12 | Auth events (login success/fail, reset, role change, logout-all) are written to the audit log. | MVP |
| FR-AUTH-13 | Mobile OTP login: UI shows "Coming soon", and `SmsProvider` returns `NOT_ENABLED`. | Soon |
| FR-AUTH-14 | **Super Admin 2-step verification is mandatory (owner decision 2026-12-12).** Login needs the password **and** a 6-digit TOTP code from an authenticator app (free, no SMS). It is set up on first login; a Super Admin cannot use the panel until it is enabled. | MVP |
| FR-AUTH-14a | **Recovery codes:** when TOTP is set up, 10 single-use recovery codes are shown **once** (download/print) and stored only as hashes. Each code can replace the TOTP code once. Using one sends an alert email and shows how many codes are left. The admin can regenerate codes (old ones stop working) and reset TOTP to a new phone after re-entering password + a current code. | MVP |
| FR-AUTH-14b | **Break-glass:** if the phone **and** all recovery codes are lost, a documented server-side command (run only by someone with production server access) resets that admin's TOTP. It is audit-logged and emails all Super Admins. There is no web-based bypass. | MVP |
| FR-AUTH-14c | Optional TOTP 2-step verification for tenant Owners and Managers. | Later |

### B. Super Admin (SA)
| ID | Requirement | Priority |
|---|---|---|
| FR-SA-01 | Create a tenant with name, subdomain, owner name and email, plan, and trial. The owner gets an invitation email. | MVP |
| FR-SA-02 | Edit, activate, suspend (with a reason) and reactivate tenants. Every change is audit-logged. | MVP |
| FR-SA-03 | Subscription plans: name, modules included, limits (max vehicles, drivers, staff), monthly price, yearly price, trial days (default 30), active/inactive. | MVP |
| FR-SA-04 | Per-tenant customisation: override modules or limits for one tenant without changing the plan. | MVP |
| FR-SA-05 | Tenant subscriptions have a period (start/end), billing cycle (monthly/yearly), status (TRIAL, ACTIVE, PAST_DUE, CANCELLED, EXPIRED) and **manual payment recording** (amount, date, method, reference, note). | MVP |
| FR-SA-06 | **Expiry reminders (owner decision 2026-12-12):** before a trial or subscription ends, reminder emails go to **both the Super Admin and the tenant owner**. The reminder days are a platform setting (🔶 default 7 days and 1 day before). | MVP |
| FR-SA-06a | **Grace period:** configurable as a platform default, overridable per tenant (🔶 default 7 days). During grace, the subscription status is `PAST_DUE`, the tenant keeps working normally, and the Super Admin dashboard highlights it. When grace ends, the status becomes `EXPIRED` and the Super Admin gets another email. | MVP |
| FR-SA-06b | The system **never suspends a tenant automatically**, whether during grace or after it ends. Only the Super Admin suspends (FR-SA-02). | MVP |
| FR-SA-07 | Feature flags: platform-wide flags (e.g. integration enabled) plus per-tenant flags. | MVP |
| FR-SA-08 | Audit log viewer with filters: tenant, user, action, date range. | MVP |
| FR-SA-09 | Platform settings: platform name, support email, legal footer, reserved subdomains. | MVP |
| FR-SA-10 | Basic dashboard: number of tenants by status, active trials, bookings this month (counts only). | MVP |
| FR-SA-11 | Super Admin access to tenant data is read-only by default. Editing requires an explicit "act as support" action with a reason, which is audit-logged. | MVP |
| FR-SA-12 | Domain management for custom domains. | Later |
| FR-SA-13 | Rich platform analytics (revenue trends, churn). | Later |

### C. Taxi Owner / tenant administration (OWN)
| ID | Requirement | Priority |
|---|---|---|
| FR-OWN-01 | Company profile: legal name, display name, address, phone, email, GSTIN (optional), logo. | MVP |
| FR-OWN-02 | Branding: logo, primary/secondary colour, font pairing from a curated list. Branding is stored as design tokens; no code change needed. | MVP |
| FR-OWN-03 | Website settings: hero heading/sub-text, contact block, payment instructions (UPI ID/bank details shown to customers), and editable policy pages (Terms, Privacy, Cancellation). Policy pages are prefilled from templates and marked "Template — get lawyer review before going live". | MVP |
| FR-OWN-04 | Staff management: invite, edit, deactivate (not delete) Manager / Booking Staff / Accountant users, within the plan's staff limit. | MVP |
| FR-OWN-05 | Customer management: list, search (name/mobile/email), view, edit contact details, see bookings and payments. | MVP |
| FR-OWN-06 | Booking settings: advance %, pay-later on/off, quote validity (default 48 h), website minimum lead time (default 2 h), buffer time between trips (default 60 min), driver contact visibility, rounding rule, cancellation policy (see §7). | MVP |
| FR-OWN-07 | Setup checklist after first login (profile → branding → categories → pricing → routes → vehicles → drivers → staff). | MVP |
| FR-OWN-08 | Multiple branches per tenant. | Later |

### D. Fleet (FLT)
| ID | Requirement | Priority |
|---|---|---|
| FR-FLT-01 | Vehicle categories, tenant-defined: name, seats, AC/Non-AC, description, image (optional), sort order, active. Seed examples: Sedan, SUV, Innova, Tempo Traveller. | MVP |
| FR-FLT-02 | Vehicles: registration number (unique within the tenant, normalised uppercase without spaces), category, make/model, seating capacity, AC/Non-AC, fuel type, colour, status (ACTIVE, MAINTENANCE, INACTIVE). | MVP |
| FR-FLT-03 | Vehicle document expiry dates: RC, insurance, permit, fitness, PUC (with optional notes). | MVP |
| FR-FLT-04 | "Expiring soon" list (🔶 within 30 days) and expired warnings on the dashboard. A vehicle with an expired **insurance or permit** shows a warning at assignment; the Owner/Manager can override with a reason. | MVP |
| FR-FLT-05 | A vehicle in MAINTENANCE or INACTIVE status cannot be assigned to new trips. | MVP |
| FR-FLT-06 | Plan limit on the number of active vehicles is enforced. | MVP |
| FR-FLT-07 | Document file uploads (scans), with type and size validation and storage. | Later |
| FR-FLT-08 | Automatic expiry reminder emails (background job). | Later |

### E. Drivers (DRV)
| ID | Requirement | Priority |
|---|---|---|
| FR-DRV-01 | Driver profile: name, mobile, alternate contact, address, licence number, licence expiry, joining date, status (ACTIVE, ON_LEAVE, INACTIVE), optional login account. | MVP |
| FR-DRV-02 | Licence expiry warnings, handled like FR-FLT-04. | MVP |
| FR-DRV-03 | Availability: mark unavailable date ranges (leave). An unavailable driver cannot be assigned to trips in that range. | MVP |
| FR-DRV-04 | A driver with a login sees only **their own** assigned trips (upcoming and history). The API refuses any other trip. | MVP |
| FR-DRV-05 | Driver trip view shows pickup, drop, stops, date/time, passengers, vehicle, notes, amount to collect, and customer name. Customer phone is shown or hidden according to the tenant setting (🔶 default: shown from assignment until trip completion). | MVP |
| FR-DRV-06 | Driver earnings and settlements. | Later |

### F. Customers (CUS)
| ID | Requirement | Priority |
|---|---|---|
| FR-CUS-01 | A customer record per tenant: name, mobile (required), email (required for website bookings, optional for phone bookings), notes. | MVP |
| FR-CUS-02 | Duplicate detection: entering a mobile number that already exists in the tenant suggests the existing customer. | MVP |
| FR-CUS-03 | A customer (logged in) sees their own profile, bookings and payments only. | MVP |
| FR-CUS-04 | Customer can request account deletion. The account is anonymised; booking and invoice records needed for accounting are kept. | MVP |

### G. Booking (BKG)
| ID | Requirement | Priority |
|---|---|---|
| FR-BKG-01 | Trip types: ONE_WAY, ROUND_TRIP, LOCAL (hour/km package), AIRPORT_TRANSFER, RAILWAY_TRANSFER. | MVP |
| FR-BKG-02 | A booking contains: customer, trip type, pickup location (text + city), drop location, optional ordered stops, pickup date/time, return date/time (round trip), passengers, vehicle category, notes, channel (WEBSITE / PHONE / WALK_IN). | MVP |
| FR-BKG-03 | Passengers must not exceed the chosen category's seats. Pickup time must be in the future. Website bookings need a **minimum lead time**, which is a tenant setting (default **2 h**, owner-confirmed). Staff bookings are not limited by it. | MVP |
| FR-BKG-04 | Each booking gets a human-friendly number unique within the tenant (e.g. `BK-2026-000123`). | MVP |
| FR-BKG-05 | The booking status follows the state machine in §5. Invalid transitions are rejected with `INVALID_STATUS_TRANSITION`. | MVP |
| FR-BKG-06 | Every status change records who, when, from → to, and a reason (required for cancel/reject). | MVP |
| FR-BKG-07 | Staff can create bookings for phone customers. They can also create a quote and save it as `FARE_QUOTED` to send later. | MVP |
| FR-BKG-08 | A website booking with a known route (route table) creates the quote and the booking as `BOOKING_REQUESTED`. With an unknown route, it creates `NEW_INQUIRY` and the customer is told "We will send your quote shortly". | MVP |
| FR-BKG-09 | Confirming requires that the required advance is **verified** (§6), or the advance % is 0, or pay-later is allowed for this booking. | MVP |
| FR-BKG-10 | Editing trip details after confirmation creates a new quote version. If the price changes, the customer is notified, and the old snapshot is kept in history. | MVP |
| FR-BKG-11 | Cancellation follows the tenant's cancellation policy (§7) and records who cancelled (CUSTOMER / TENANT). | MVP |
| FR-BKG-12 | Customers can cancel their own booking online only before `TRIP_STARTED`. The refund outcome is shown before they confirm. | MVP |
| FR-BKG-13 | Booking list with filters (status, date range, channel, driver, vehicle, payment status), search (number, customer mobile), pagination and sorting. | MVP |
| FR-BKG-14 | "Share on WhatsApp" button opens a wa.me click-to-chat link with booking details pre-filled. No API is used and nothing is sent automatically. | MVP |
| FR-BKG-15 | Multi-city itineraries (several days, several cities). | Later |

### H. Pricing engine (PRC)
| ID | Requirement | Priority |
|---|---|---|
| FR-PRC-01 | Pricing rules are defined per tenant **per vehicle category and trip type**. | MVP |
| FR-PRC-02 | Supported components: per-km rate · minimum km per day (🔶 default 0 = off) · driver allowance per day · night charge (window default 22:00–06:00) · extra km rate · extra hour rate · empty-return km rule for one-way · airport/railway flat charge · local packages (included hours + km + package price) · toll, parking and other as itemised lines · GST settings. | MVP |
| FR-PRC-03 | Every save of pricing creates a new **immutable version**, with an effective-from time. Old versions are kept forever. | MVP |
| FR-PRC-04 | Every quote stores a **snapshot**: version ids, all inputs (km, days, times), each line item and the totals. A booking's confirmed snapshot never changes when pricing is edited later. | MVP |
| FR-PRC-05 | All money uses decimal arithmetic (no floating point), stored as NUMERIC(12,2). | MVP |
| FR-PRC-05a | **Rounding (owner decision 2026-12-12):** the rounding rule is a tenant setting (default: total rounded **half-up to the nearest ₹1**). | MVP |
| FR-PRC-05b | Calculation steps: each line amount is rounded to paise (2 decimals, half-up) when it is calculated. Tax lines are rounded to paise. Then the total is rounded, and the difference is shown as a separate **"Round-off"** line (can be + or −). | MVP |
| FR-PRC-05c | **Invariant:** the sum of all itemised lines, including tax and round-off lines, must **exactly equal** the final total, for both estimated and actual totals and on the invoice. The engine refuses to produce a quote that breaks this, and tests check it for every pricing test case. | MVP |
| FR-PRC-05d | The rounding rule used (mode, unit, setting version) is **recorded in the fare snapshot**. Recalculating the actual fare later uses the snapshot's rounding rule, not the current setting. | MVP |
| FR-PRC-06 | Every line is marked **ESTIMATED** or **ACTUAL**, and **INCLUDED** or **EXCLUDED** (e.g. "Toll — estimated, paid on actuals"). | MVP |
| FR-PRC-07 | GST per tenant: on/off, rate(s), GSTIN, SAC code, and whether each line type is taxable. No rate is hardcoded. The default for a new tenant is **off**. A CA review note is shown in settings. | MVP |
| FR-PRC-08 | Advance amount = advance % × estimated total, rounded as in FR-PRC-05. | MVP |
| FR-PRC-09 | The pricing engine is a pure module: same inputs → same output, and no database or network calls inside the calculation. | MVP |
| FR-PRC-10 | Hill-station, seasonal, weekend pricing, coupons/discounts and special fixed-route fares. | Later |

**Calculation order** (🔶 the order itself will be confirmed with 5 worked examples in Phase 8):
- ✅ Owner-confirmed inputs: trip days = calendar days, inclusive.
- ✅ Night charge = once per night with any driving in the window.
- ✅ Local trips use packages.
1. Work out the **chargeable km**:
   - One-way: distance plus the empty-return rule (none / fixed km / % of distance / full return).
   - Round trip: total distance.
   - Then apply the minimum-km-per-day rule: chargeable km = max(chargeable km, min km × trip days).
2. Base fare = chargeable km × per-km rate. For LOCAL, use the package price instead.
3. Add driver allowance × trip days.
4. Add a night charge for each night the trip runs in the night window.
5. Add airport/railway flat charge if applicable.
6. Add estimated toll, parking and other lines (estimates).
7. Work out GST on taxable lines (if enabled).
8. Round the total and show the round-off.
9. Work out the advance.
10. On completion, recompute with **actual** km, hours, tolls and parking. Extra km/hour beyond what was quoted uses the extra rates. Show estimated vs actual side by side.

### I. Fare quote & distance (QTE)
| ID | Requirement | Priority |
|---|---|---|
| FR-QTE-01 | Distance and duration come from a `DistanceProvider`. MVP providers are **RouteTable** (tenant's city-to-city table) and **Manual** (staff enter km/hours). **GoogleMaps** returns `NOT_ENABLED` ("Coming soon"). | MVP |
| FR-QTE-02 | Route table: from city, to city, distance km, typical duration, optional notes. A route works in both directions unless marked one-direction. Unique per tenant. | MVP |
| FR-QTE-03 | When no route is found on the website: "Quote on request" (creates `NEW_INQUIRY`). | MVP |
| FR-QTE-04 | A quote shows each line, included and excluded items, the estimated total, the advance amount, and a validity end time. Validity is a tenant setting (default **48 h**, owner-confirmed), and the value used is stored on the quote. | MVP |
| FR-QTE-05 | An expired quote cannot be booked. Re-quoting uses the pricing active at that moment. | MVP |
| FR-QTE-06 | A quote created by staff can be overridden manually (e.g. a negotiated discount). This requires a reason and permission `quote.override`, and is audit-logged. | MVP |
| FR-QTE-07 | Live map distance via Google Maps, behind the same interface. | Soon |

### J. Trips (TRP)
| ID | Requirement | Priority |
|---|---|---|
| FR-TRP-01 | Assigning a driver and vehicle to a booking reserves both for the trip's **blocked time window** (§8). | MVP |
| FR-TRP-02 | The **database** must prevent overlapping windows for the same vehicle or the same driver (not just an application check), including when two staff assign at the same moment. | MVP |
| FR-TRP-03 | On a conflict, the system shows which booking holds the vehicle/driver and when. | MVP |
| FR-TRP-04 | Reassignment releases the old reservation and creates a new one atomically. | MVP |
| FR-TRP-05 | Start trip: driver or staff enters start odometer km and start time. | MVP |
| FR-TRP-06 | Complete trip: end odometer km, end time, and actual expenses (toll, parking, state tax, other) with amounts and optional notes. | MVP |
| FR-TRP-07 | Actual km = end − start (must be ≥ 0, sanity warning if > 2× estimated). The final fare is computed from actuals using the booking's snapshot pricing, not current pricing. | MVP |
| FR-TRP-08 | Staff can correct trip actuals until the final invoice is issued. Corrections are audit-logged. | MVP |

### K. Payments & invoices (PAY)
| ID | Requirement | Priority |
|---|---|---|
| FR-PAY-01 | A booking has many payment records: type (ADVANCE, PART, FINAL, REFUND), method (CASH, UPI, BANK_TRANSFER, ONLINE), amount, reference/UTR, date, note, recorded-by. | MVP |
| FR-PAY-02 | **Verification rule (owner decision):** UPI and BANK_TRANSFER records start as `PENDING_VERIFICATION`. A user with `payment.verify` must check the money in the tenant's bank/UPI app and then mark it `VERIFIED`. The UI makes them tick "I have checked this amount and UTR in our bank/UPI app". The system records who and when. | MVP |
| FR-PAY-03 | A customer screenshot is **never** accepted as verification. Attaching one for reference is allowed later (FR-FLT-07 storage) but does not change the status. | MVP |
| FR-PAY-04 | UTR/reference is **required** for UPI and bank transfers, and must be **unique within the tenant**. A duplicate is refused with a message showing the earlier booking. | MVP |
| FR-PAY-05 | CASH recorded by office staff who physically received it is `VERIFIED` at entry. Cash recorded by a **driver** is `PENDING_VERIFICATION` until a `payment.verify` user confirms the driver handed it over. | MVP |
| FR-PAY-06 | A record can be marked `REJECTED` (money not found) with a reason. The customer is told by email. | MVP |
| FR-PAY-07 | Only VERIFIED records count toward the booking's paid amount. | MVP |
| FR-PAY-08 | Tenant setting "verifier must be different from recorder" (🔶 default off, because teams are small). | MVP |
| FR-PAY-09 | Booking **payment status** is derived from verified records, never edited by hand: `UNPAID`, `PARTIALLY_PAID` (below the required advance), `ADVANCE_PAID`, `PAID`, `PARTIALLY_REFUNDED`, `REFUNDED`. | MVP |
| FR-PAY-10 | Refunds are recorded manually (method, amount, reference, reason) and must not exceed the verified amount paid. They need permission `payment.refund`. | MVP |
| FR-PAY-11 | Reconciliation list: all payments with filters (date, method, status). It highlights PENDING_VERIFICATION items older than 🔶 24 h. | MVP |
| FR-PAY-12 | Invoices are generated after trip completion. Each has a number sequential per tenant and per financial year (e.g. `INV/2026-27/0001`), and contains the company details, GSTIN/SAC (if set), customer, itemised actual fare, taxes (if enabled), paid, balance and terms. Available as a PDF. | MVP |
| FR-PAY-13 | An issued invoice is never edited. Corrections are made with a credit note. | Later |
| FR-PAY-14 | Online payment option shows "Coming soon". `PaymentProvider` (Razorpay) returns `NOT_ENABLED`. | Soon |
| FR-PAY-15 | Raw card details are never stored or handled by our servers. | MVP |

### L. Notifications (NOT)
| ID | Requirement | Priority |
|---|---|---|
| FR-NOT-01 | Emails are sent through a queue (BullMQ) with retries, and each email has a delivery log (queued, sent, failed + error). | MVP |
| FR-NOT-02 | Email events: booking received, quote sent, booking confirmed, payment verified, payment rejected, driver assigned (to customer and driver), booking cancelled, trip completed/invoice, password and invitation emails. | MVP |
| FR-NOT-03 | Email templates are per tenant (tenant name, logo, colours) with i18n keys. They use the tenant's display name as the sender name. | MVP |
| FR-NOT-04 | Tenant can switch each event's email on or off. | MVP |
| FR-NOT-05 | SMS, WhatsApp and push channels exist as disabled adapters returning `NOT_ENABLED`. The UI shows "Coming soon". | Soon |
| FR-NOT-06 | Notifications never include passwords or full payment details. | MVP |

### M. Reports & dashboard (RPT)
| ID | Requirement | Priority |
|---|---|---|
| FR-RPT-01 | Tenant dashboard tiles: today's trips, next 7 days, pending verification payments, unpaid balances, expiring documents. | MVP |
| FR-RPT-02 | Full reports (booking, revenue, vehicle, driver, payment, expense) with filters and CSV export. | Later |

### W. Customer website (WEB)
| ID | Requirement | Priority |
|---|---|---|
| FR-WEB-01 | The site is served per tenant from its subdomain, using that tenant's branding and content. | MVP |
| FR-WEB-02 | Booking flow: from/to (city list from the route table, or free text → inquiry) → date/time → trip type → passengers → category cards with estimated fare → details → submit. | MVP |
| FR-WEB-03 | Booking status page via login or the secure guest link. It shows status, payment status, quote and payment instructions. | MVP |
| FR-WEB-04 | Customer area: profile, bookings, payments, cancel booking (FR-BKG-12). | MVP |
| FR-WEB-05 | Policy pages and contact page. The footer links to the tenant's policies. | MVP |
| FR-WEB-06 | "Online payment — Coming soon" and "Live map distance — Coming soon" notes. | MVP |
| FR-WEB-07 | SEO: server-rendered pages, per-tenant meta tags, sitemap, structured data for the local business. | MVP |
| FR-WEB-08 | Hindi language. | Later |

### N. Default roles & permissions (summary)
Full permission catalogue will be in `06-API-ARCHITECTURE.md`. Default bundles:

| Permission area | Owner | Manager | Booking Staff | Accountant | Driver | Customer |
|---|---|---|---|---|---|---|
| Company/branding/website settings | ✔ | view | — | — | — | — |
| Subscription & billing view | ✔ | — | — | — | — | — |
| Staff management | ✔ | ✔ (not Owner) | — | — | — | — |
| Pricing & route table | ✔ | ✔ | view | view | — | — |
| Fleet & drivers | ✔ | ✔ | view | — | — | — |
| Bookings create/edit/assign | ✔ | ✔ | ✔ | view | — | own only |
| Quote override | ✔ | ✔ | — | — | — | — |
| Cancel / reject booking | ✔ | ✔ | ✔ | — | — | own (policy) |
| Record payment | ✔ | ✔ | ✔ | ✔ | collect cash (🔶) | submit UTR |
| **Verify payment** | ✔ | ✔ | — | ✔ | — | — |
| Refund / override refund | ✔ | ✔ (with reason) | — | ✔ | — | — |
| Invoices | ✔ | ✔ | view | ✔ | — | own |
| Trip start/complete, actuals | ✔ | ✔ | ✔ | — | own trips | — |
| Audit log (tenant) | ✔ | view | — | — | — | — |

---

## 5. Booking state machine

```mermaid
stateDiagram-v2
    [*] --> NEW_INQUIRY
    [*] --> FARE_QUOTED
    [*] --> BOOKING_REQUESTED
    NEW_INQUIRY --> FARE_QUOTED
    FARE_QUOTED --> FARE_QUOTED: re-quote
    FARE_QUOTED --> BOOKING_REQUESTED
    BOOKING_REQUESTED --> CONFIRMED
    CONFIRMED --> DRIVER_VEHICLE_ASSIGNED
    DRIVER_VEHICLE_ASSIGNED --> CONFIRMED: unassign
    DRIVER_VEHICLE_ASSIGNED --> TRIP_STARTED
    TRIP_STARTED --> TRIP_COMPLETED
    TRIP_COMPLETED --> PAYMENT_COMPLETED
    NEW_INQUIRY --> REJECTED
    FARE_QUOTED --> REJECTED
    BOOKING_REQUESTED --> REJECTED
    NEW_INQUIRY --> CANCELLED
    FARE_QUOTED --> CANCELLED
    BOOKING_REQUESTED --> CANCELLED
    CONFIRMED --> CANCELLED
    DRIVER_VEHICLE_ASSIGNED --> CANCELLED
    PAYMENT_COMPLETED --> [*]
    CANCELLED --> [*]
    REJECTED --> [*]
```

| From | To | Who | Preconditions |
|---|---|---|---|
| (new) | NEW_INQUIRY | Customer (web), Staff | Route unknown, or staff saving an inquiry |
| (new) | FARE_QUOTED | Staff | Valid quote exists |
| (new) | BOOKING_REQUESTED | Customer (web), Staff | Valid, unexpired quote |
| NEW_INQUIRY | FARE_QUOTED | Staff | Quote created (km entered) |
| FARE_QUOTED | FARE_QUOTED | Staff | New quote version (old kept) |
| FARE_QUOTED | BOOKING_REQUESTED | Customer, Staff | Quote not expired |
| BOOKING_REQUESTED | CONFIRMED | Staff (`booking.confirm`) | FR-BKG-09: advance VERIFIED, or 0% advance, or pay-later allowed |
| CONFIRMED | DRIVER_VEHICLE_ASSIGNED | Staff | Both free in the blocked window; vehicle ACTIVE; driver ACTIVE and available |
| DRIVER_VEHICLE_ASSIGNED | CONFIRMED | Staff | Unassign (reason); reservations released |
| DRIVER_VEHICLE_ASSIGNED | TRIP_STARTED | Assigned driver, Staff | Start km entered; not earlier than 🔶 12 h before pickup |
| TRIP_STARTED | TRIP_COMPLETED | Assigned driver, Staff | End km ≥ start km; actual expenses entered (can be zero) |
| TRIP_COMPLETED | PAYMENT_COMPLETED | **System** | Payment status becomes PAID against the final fare |
| any open state before TRIP_STARTED | CANCELLED | Customer (own), Staff | Reason; cancellation policy applied (§7) |
| NEW_INQUIRY / FARE_QUOTED / BOOKING_REQUESTED | REJECTED | Staff | Reason (e.g. no vehicle available) |

Rules:
- CANCELLED, REJECTED and PAYMENT_COMPLETED are final. They can only be "reopened" by creating a new booking (copy).
- A trip that has started cannot be cancelled. If it is stopped midway, staff complete it with actuals.
- Quote expiry does not change status automatically. A booking from an expired quote needs a re-quote first.

## 6. Payment model
- **Payment record status:** `PENDING_VERIFICATION` → `VERIFIED` or `REJECTED`. Office cash is VERIFIED at entry. Driver-collected cash waits for handover verification (FR-PAY-05).
- **Booking payment status** is derived (FR-PAY-09):
  - Required advance = advance % × estimated total, from the confirmed snapshot.
  - Amount due = the final actual total after completion, otherwise the estimated total.
  - PAID when verified payments minus refunds ≥ amount due.
- Overpayment is shown as "excess paid — refund due" and needs staff action.
- Customers can submit their UTR on the booking status page. This creates a PENDING_VERIFICATION record; it never confirms anything by itself.

## 7. Cancellation rules (owner-approved "Balanced" default, configurable)
| Situation | Default outcome |
|---|---|
| Customer cancels, no verified advance | Free. Nothing to refund. |
| Customer cancels after a verified advance | Advance **not refunded**. Any amount above the advance is refunded. |
| Tenant cancels (any reason) | **Full refund** of everything paid |
| Owner/Manager override | Any refund up to the amount paid, with a mandatory reason, audit-logged |

Tenant settings: refundable yes/no for customer cancellation after advance, and an optional free-cancellation window before pickup (🔶 default: none). The page shows "Policy needs legal review before live use" until the tenant ticks that it was reviewed.

## 8. Vehicle/driver blocked time window (for overlap prevention)
✅ Owner confirmed 2026-12-12 (buffer is a tenant setting):
- **One-way outstation:** pickup time → pickup + estimated duration × 2 (driving out + empty return) + buffer.
- **Round trip:** pickup time → return date/time + estimated duration back + buffer.
- **Local / transfers:** pickup time → pickup + package hours (or estimated duration) + buffer.
- **Buffer:** tenant setting (🔶 default 60 min).
- Staff can extend the window manually.

## 9. Non-functional requirements
| ID | Area | Requirement |
|---|---|---|
| NFR-SEC-01 | Security | OWASP Top 10 addressed. Details in `07-SECURITY-TENANT-ISOLATION.md`. |
| NFR-SEC-02 | Security | Secure headers, strict CORS, CSRF protection for cookie-based requests, input validation on every endpoint, file-upload validation. |
| NFR-SEC-03 | Security | Secrets only in environment variables. No secrets or personal data in logs. |
| NFR-PRV-01 | Privacy | Personal data is handled with India's DPDP Act 2023 in mind: collect only what is needed, purpose shown, deletion/anonymisation on request (FR-CUS-04). Legal review is the owner's responsibility. |
| NFR-AUD-01 | Audit | Security-relevant and money-relevant actions are audit-logged (who, tenant, action, entity, before/after summary, IP, time). Audit logs are append-only. |
| NFR-PERF-01 | Performance | API p95 < 300 ms for normal reads and < 800 ms for quote calculation, at MVP scale (≤ 10 tenants, ≤ 50 concurrent users). |
| NFR-PERF-02 | Performance | Customer site Lighthouse mobile ≥ 90 for Performance, Accessibility and SEO. |
| NFR-SCL-01 | Scalability | Design supports thousands of tenants: indexes start with `tenant_id`, and nothing is hardcoded per tenant. |
| NFR-AVL-01 | Availability | Production target 99.5% monthly, set in Phase 14. Daily DB backups with tested restore. |
| NFR-A11Y-01 | Accessibility | WCAG 2.1 AA: contrast, keyboard use, focus states, labels, error messages. |
| NFR-I18N-01 | i18n | No hardcoded UI strings. English now; Hindi can be added by adding translation files. Dates, times and currency are formatted for en-IN. |
| NFR-UX-01 | Usability | Mobile-first customer site and driver view. Staff dashboard is usable on tablet and larger. |
| NFR-REL-01 | Reliability | Errors are never silently ignored: logged with a correlation id and shown to the user as a clear message. |
| NFR-REL-02 | Reliability | Money and status operations are atomic (DB transactions). Payment recording uses idempotency keys against double-submit. |
| NFR-MNT-01 | Maintainability | Strict TypeScript, linting, modular boundaries per module, ADRs for decisions. |
| NFR-TST-01 | Testing | Each module has unit, integration and API tests, plus authorization and tenant-isolation tests. Pricing engine ≥ 95% line coverage. Overall target ≥ 80%. CI runs lint, typecheck, build and tests. |
| NFR-OBS-01 | Observability | Structured logs, health endpoint, and queue failure visibility (email log). |
| NFR-COST-01 | Cost | Development and tests need no paid service or account. |

## 10. Key acceptance criteria (examples; full test cases written per phase)
1. A user of tenant A calling any tenant-B record id (booking, vehicle, payment, customer) gets 404. A DB query without tenant context returns zero rows.
2. Two staff assign the same vehicle to overlapping bookings at the same moment: exactly one succeeds.
3. A UPI advance recorded with UTR `X` stays PENDING_VERIFICATION, and the booking cannot be confirmed. After a `payment.verify` user verifies it, the booking can be confirmed. Recording UTR `X` again in the same tenant is refused.
4. Changing the per-km rate after a booking is confirmed does not change that booking's quote, advance or final fare.
5. The transition BOOKING_REQUESTED → TRIP_STARTED is rejected with `INVALID_STATUS_TRANSITION`.
6. For every quote, actual fare and invoice: Σ itemised lines (incl. tax and round-off) = final total exactly, and the snapshot contains the rounding rule used.
7. With GST disabled, no tax line appears. With GST enabled at rate *r* on taxable lines only, tax = Σ taxable × r, using decimal math.
8. A disabled integration (e.g. SMS) returns `NOT_ENABLED` and the UI shows "Coming soon". No message is ever reported as sent.

## 11. Items awaiting owner confirmation (🔶)
These are proposed defaults. Each is a **tenant setting**, so the default only matters for new tenants.

| # | Item | Default | Status |
|---|---|---|---|
| 1 | How trip **days** are counted (allowance, min km) | Calendar days from pickup date to return/end date, inclusive | ✅ Owner confirmed 2026-12-12 |
| 2 | When the **night charge** applies | Once per night if any driving happens inside 22:00–06:00 | ✅ Owner confirmed 2026-12-12 |
| 3 | Vehicle **blocked window** for one-way trips (§8) | Includes empty return time + 60 min buffer | ✅ Owner confirmed 2026-12-12 |
| 4 | **Quote validity** and **rounding** | Validity: tenant setting, default 48 h. Rounding: tenant setting, default nearest ₹1, stored in the snapshot, and lines must sum to the total (FR-PRC-05a–d) | ✅ Owner confirmed 2026-12-12 |
| 5 | **Local packages** (e.g. 8 h / 80 km) as the basis for extra-hour charges | Tenant defines packages per category; extra km/hours beyond the package charged separately | ✅ Owner confirmed 2026-12-12 |
| 6 | Security timings (invite 72 h, reset 30 min, lockout 5 tries / 15 min, sessions 30 days) | As listed | ✅ Owner confirmed 2026-12-12 |
| 7 | Driver can record cash collected from customer | Yes, pending until Owner/Manager/Accountant verify the handover | ✅ Owner confirmed 2026-12-12 |
| 8 | Website booking minimum lead time | Tenant setting, default 2 h | ✅ Owner confirmed 2026-12-12 |
| 9 | Subscription expiry handling | Reminders to Super Admin and tenant owner; configurable grace period; never auto-suspend (FR-SA-06/06a/06b) | ✅ Owner confirmed 2026-12-12 |

✅ Owner confirmed 2026-12-12: reminder days (7 and 1 day before expiry), grace period default (7 days).
Still proposed (🔶, can be changed in settings any time): free-cancellation window (none), "expiring soon" document window (30 days), pending-verification alert age (24 h).
