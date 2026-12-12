# 01 — Product Requirements Document (PRD)

| Field | Value |
|---|---|
| Product | Multi-Tenant Taxi Booking SaaS (working name **"TaxiPlatform"**, configurable) |
| Version | 0.2 (Phase 1) |
| Date | 2026-12-12 |
| Status | Reviewed by owner. 5 review points approved; payment-verification rule added in v0.2. ✅ Approved ("PHASE 1 APPROVED", 2026-12-12). |
| Related | `PROJECT_MASTER_INSTRUCTION.md`, `BUSINESS_QUESTIONS.md`, `INTEGRATIONS.md`, `DESIGN_PRINCIPLES.md`, ADR-0010 |

---

## 1. Vision
A software platform that any small or medium taxi business in India can subscribe to. Each business gets its own branded booking website and a back-office to run vehicles, drivers, bookings, pricing and payments. The platform owner runs one central system and sells monthly/yearly subscriptions to many taxi businesses.

**One sentence:** *"Shopify for taxi operators" — but every word, design and line of code is our own.*

## 2. Background & problem
Small taxi operators (like the first customer in Bareilly with ~10 vehicles) usually run on phone calls, WhatsApp messages, paper diaries and spreadsheets. This causes:
- Double-booking of a vehicle or driver for the same time.
- Inconsistent fares (each staff member calculates differently; tolls/night charges forgotten).
- No online presence where customers can see a fare and book themselves.
- No clear record of advances paid, balances due, and refunds.
- No history or reports to understand the business.

Existing big ride-hailing apps do not solve this: the operator wants **their own brand, their own customers, their own pricing.**

## 3. Goals
| # | Goal | How we will know |
|---|---|---|
| G1 | A taxi business can take bookings (phone + website) without double-booking | Overlap of driver/vehicle is blocked by the system (tested) |
| G2 | Fares are consistent, itemised and explainable | Fare engine output matches owner-verified worked examples 100% |
| G3 | Each tenant's data is completely private from every other tenant | Automated cross-tenant tests all pass; zero leaks |
| G4 | The platform owner can onboard a new taxi business in minutes | New tenant (subdomain + plan + owner login) created in < 10 min |
| G5 | Development and testing need no paid services | Whole MVP runs on the owner's Windows PC with free local tools |

## 4. Non-goals (for now)
- No ride-hailing / live "nearest car" dispatch like app-based cab aggregators. This product is **pre-booked** trips (outstation, local, airport/railway).
- No live GPS tracking of vehicles (possible future idea).
- No automated SMS/WhatsApp, online payments or live maps until the owner enables them (see §9).
- No microservices; no cloud deployment until Phase 14.

## 5. Users & personas
| Role | Who they are | What they mainly need |
|---|---|---|
| **Super Admin** | Platform owner (our owner) | Create/suspend tenants, plans & subscriptions, turn modules on/off, see platform health, audit logs |
| **Taxi Owner** | Owner of a taxi business (tenant) | Full control of their own business: branding, fleet, drivers, staff, pricing, bookings, payments |
| **Manager** | Senior staff of the tenant | Day-to-day operations; most owner powers except billing/subscription and critical settings (exact permissions configurable) |
| **Booking Staff** | Phone/desk staff | Create quotes and bookings from phone calls, assign driver/vehicle, update status |
| **Accountant** | Finance person | Record payments/refunds, invoices, payment status, balances |
| **Driver** | Taxi driver | See only *their own* assigned trips with all trip details; start/complete trip, enter actual km and expenses |
| **Customer** | Traveller | Get a fare estimate, book (logged in or as guest), see booking status and history |

Permissions are granular (e.g. `booking.create`, `payment.record`). The roles above are default bundles; the Taxi Owner can adjust staff permissions within what their plan allows.

## 6. How multi-tenancy looks to users
- Each taxi business = one **tenant**, with its own subdomain, e.g. `bareilly.<platform-domain>`. Custom domains (e.g. `www.mytaxi.in`) come later.
- Customers of one tenant never see another tenant's existence.
- A person can be a customer of two different taxi businesses; each tenant sees only their own relationship with that person.
- Super Admin sees all tenants (and every Super Admin action is audit-logged).

## 7. Scope — Lean MVP vs Later (owner approved "Lean MVP", 2026-12-12)
Legend: **MVP** = in first launch · **Later** = after MVP · **Soon** = "Coming soon" badge (built as disabled adapter, owner enables later)

| Module | MVP | Later / Soon |
|---|---|---|
| **A. Auth** | Email + password login, customer registration, guest booking (email + mobile), password reset by email, refresh tokens, session list & logout, RBAC with permissions, secure hashing, rate limits, **mandatory 2-step verification (authenticator app + recovery codes) for Super Admin** | Mobile OTP login (**Soon**), optional 2-step verification for tenant Owners |
| **B. Super Admin** | Tenant create/edit, activate/suspend, subdomain, module-based plans (monthly/yearly, limits), tenant subscription + 30-day trial, **manual** subscription payment recording, feature flags per tenant, audit log viewer, platform settings (name, support email), basic counts dashboard | Custom domains, rich platform analytics, online subscription billing (**Soon**) |
| **C. Taxi Owner** | Company profile, branding (logo, colours from tokens), website settings (hero text, contact, policy pages from editable templates), staff management, customer list | Advanced website builder, multiple branches |
| **D. Fleet** | Vehicle categories (tenant-defined), vehicles (reg. no., model, seats, AC/Non-AC, status), availability, document **expiry dates** with "expiring soon" list | Document file uploads, automatic expiry reminder emails |
| **E. Drivers** | Driver profile, contact, licence no. + expiry, availability, driver login to see own trips (mobile-friendly web), trip history | Driver earnings/settlements, driver app (Flutter) |
| **F. Customers** | Profile, contact, booking history, payment history | Customer segments, loyalty |
| **G. Booking** | One-way, round trip, pickup/drop, optional stops, dates, passengers, vehicle category, customer info, quote → booking, confirmation, assign driver+vehicle, cancel (per policy), trip completion; channels: website + staff phone entry; status machine (§10) | Multi-city itineraries, recurring bookings |
| **H. Pricing** | Per-km rate per category, min km/day (default off), driver allowance/day, night charge (default 10 PM–6 AM), extra km, extra hour, empty-return km (one-way), airport/railway flat charge, toll/parking/other as itemised **estimated** then **actual** lines, GST config per tenant, **versioned** rules + immutable fare snapshot | Hill station, seasonal, weekend pricing, coupons/discounts, special fixed-route fares |
| **I. Fare quote** | Distance/duration from tenant **route table** or **manual entry**; "Quote on request" when route unknown; itemised quote with included/excluded charges; quote validity | Live map distance via Google Maps (**Soon**) |
| **J. Trips** | Overlap prevention for driver and vehicle (database-enforced), start trip, complete trip, actual km, trip expenses, final fare (estimated vs actual) | — |
| **K. Payments** | Payment model: advance (default 20%), full payment, pay-later (per tenant, default off); **manual** recording (cash / UPI / bank transfer + reference); payment status separate from booking status; refund recorded manually; basic reconciliation list; simple itemised invoice (PDF) | Razorpay online payments (**Soon**), automated reconciliation |
| **L. Notifications** | **Real email** for booking confirmation, cancellation, payment recorded, driver assignment, trip updates (Mailpit locally); free "Share on WhatsApp" (wa.me) buttons for staff | SMS, automated WhatsApp, push notifications (**Soon**) |
| **M. Reports** | Simple dashboard tiles (today's trips, upcoming, unpaid balances) | Full booking/revenue/vehicle/driver/payment/expense reports + CSV export (Phase 12) |
| **Customer website** | Tenant-branded, mobile-first site on subdomain: trip search, fare estimate, booking, guest booking, login, booking status & history, policy pages (templates) | Hindi language (i18n-ready from day 1), live map |
| **Mobile apps** | — | Flutter customer + driver apps (Phase 15) |

**Not cut in the MVP (non-negotiable):** tenant isolation incl. PostgreSQL RLS and cross-tenant tests, backend authorization, decimal money, fare snapshots, audit logs, tests for every module.

**Honest time estimate:** ~5–7 weeks for the Lean MVP, depending mainly on how quickly each phase is reviewed and approved. The full 15-phase product is roughly 3–4 months. See `08-ROADMAP.md`.

## 8. Key user journeys

### J1 — Staff takes a phone booking (most common day-1 flow)
1. Customer calls: "Bareilly to Delhi, Sedan, 15 Jan, 6 AM, one-way, 3 people."
2. Staff opens **New Booking**, searches or creates the customer (name, mobile, email).
3. Picks route from the route table (or types km manually), date/time, category.
4. System shows an itemised **estimated** fare (base + allowance + night charge if any + toll/parking estimates + GST if enabled) and the advance amount (20%).
5. Staff saves → booking `FARE_QUOTED` / `BOOKING_REQUESTED`. Customer gets an email; staff can also tap **Share on WhatsApp**.
6. Advance received → staff record the payment. Cash is recorded as received. A **UPI/bank transfer** is first recorded as *pending verification* with its UTR/reference number. An authorised person must then check it in the tenant's **bank or UPI app** and mark it verified. A screenshot from the customer is not enough. Only after the advance is verified can the booking become `CONFIRMED`.
7. Staff assigns driver + vehicle. If either is busy at that time, the system refuses and says why.

### J2 — Customer books on the tenant website
1. Opens `bareilly.<platform-domain>` → enters from/to, date, trip type, passengers.
2. Sees vehicle categories with itemised estimated fares (if route is known) — or "Quote on request" (if not).
3. Books as guest (email + mobile) or logs in → booking `BOOKING_REQUESTED`.
4. Sees "Online payment: coming soon — please pay the advance by UPI/cash as instructed by the company" with the tenant's payment instructions. The customer may enter their UPI reference (UTR) number. The booking stays `BOOKING_REQUESTED` until staff verify the money in the bank/UPI app.
5. Gets email updates as staff confirm, assign driver, and complete.

### J3 — Driver runs the trip
1. Driver logs in on phone browser → sees **only their** upcoming trips with pickup, stops, time, customer name/contact (per tenant visibility setting), collect amount.
2. Taps **Start trip** (enters starting km), later **Complete trip** (ending km, tolls/parking actually paid).
3. System calculates **actual** fare vs estimate; office sees balance due.

### J4 — Super Admin onboards a new taxi business
1. Creates tenant (name, subdomain, owner's email), picks plan (modules + limits), trial 30 days starts.
2. Taxi Owner gets an email to set password → logs in → follows a setup checklist: company profile, branding, vehicle categories, pricing, route table, vehicles, drivers, staff.
3. Super Admin records subscription payment manually when paid.

## 9. "Coming soon" capabilities (honest disabled state)
These appear in the UI with a "Coming soon" badge and return an explicit `NOT_ENABLED` result in the backend — they never pretend to work. Each is enabled only when the owner writes `ENABLE <service>`. Full list: `INTEGRATIONS.md`.
- SMS & Mobile OTP login · Automated WhatsApp · Push notifications · Razorpay online payment · Google Maps live distance · Cloud hosting (until Phase 14)

## 10. Key business rules (decided — details in SRS)
- **Booking statuses:** NEW_INQUIRY → FARE_QUOTED → BOOKING_REQUESTED → CONFIRMED → DRIVER_VEHICLE_ASSIGNED → TRIP_STARTED → TRIP_COMPLETED → PAYMENT_COMPLETED; plus CANCELLED and REJECTED. Only allowed transitions are accepted.
- **Payment status is separate** from booking status (e.g. UNPAID / ADVANCE_PAID / PARTIALLY_PAID / PAID / REFUNDED).
- **Advance:** 20% of estimated fare by default (configurable). Pay-later off by default.
- **Payment verification (owner rule, 2026-12-12):**
  - A UPI or bank-transfer payment counts only after an authorised person checks it in the tenant's bank/UPI app and marks it *verified*.
  - A customer's screenshot is never accepted as proof on its own.
  - The system records the UTR/reference number, who verified it and when, and refuses a UTR already used in that tenant.
  - A booking needing an advance cannot be confirmed until the advance is verified.
- **Cancellation (default "Balanced", configurable):** free before advance; advance non-refundable if customer cancels after paying; full refund if the taxi company cancels; Owner/Manager override with reason (audit-logged). *Legal/CA review required before live use.*
- **Fare = base + driver allowance + night charge + extras + toll + parking + other (+ GST if enabled)**, every item listed separately and marked *estimated* or *actual*.
- **Night charge window:** 10 PM–6 AM default, configurable.
- **Pricing changes never alter old confirmed bookings** (snapshot is stored).
- **GST:** fully configurable per tenant, no hardcoded rate; platform's own subscription invoices have GST off until the owner registers. *CA review required.*
- **Language:** English now; all UI text through i18n so Hindi can be added later.
- **Brand:** platform name comes from configuration ("TaxiPlatform" for now).

## 11. Success metrics (first 3 months after launch)
| Metric | Target |
|---|---|
| Phone booking entry time by trained staff | < 2 minutes |
| Customer website booking steps | ≤ 6 screens/steps from landing to booking submitted |
| Double-booking incidents | 0 |
| Cross-tenant data leaks | 0 (tests + audit) |
| Fare disputes caused by wrong calculation | 0 |
| Customer site Lighthouse (mobile) | Performance / Accessibility / SEO ≥ 90 |
| Tenant onboarding time | < 10 minutes (Super Admin side) |

## 12. MVP release criteria
The MVP may be shown to real customers only when:
1. All MVP rows of §7 are built **with tests**, and lint/typecheck/build/tests pass in CI.
2. Cross-tenant isolation test suite passes (read/write/update/delete/ID-guessing).
3. Owner has verified the fare worked examples (Phase 8) and a full phone-booking + website-booking run (J1, J2, J3).
4. Phase 13 security audit is done for the MVP scope, with findings fixed or accepted by the owner.
5. Policy/terms pages are reviewed by a lawyer, and GST settings by a CA (owner responsibility).
6. Deployment is approved by the owner (Phase 14).

## 13. Constraints
- Tech stack fixed (see `CLAUDE.md`); modular monolith.
- Local development on Windows without Docker.
- No paid services, accounts or keys until the owner approves.
- Original design and copy only (`DESIGN_PRINCIPLES.md`).

## 14. Open questions
Business questions are tracked in `BUSINESS_QUESTIONS.md`. Questions that are still open after Phase 1 are listed at the end of `09-RISKS-ASSUMPTIONS.md`.
