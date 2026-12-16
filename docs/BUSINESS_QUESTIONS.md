# BUSINESS QUESTIONS & OWNER ANSWERS
Status: ✅ answered | 🟡 answered but needs follow-up | ⏸ on hold (decided later)
(Claude: treat these answers as owner decisions. Do not re-ask answered questions; only the follow-ups marked 🟡.)

## A. Business model
1. Platform name / domain — ✅ (Phase 1, 2026-12-12) Keep working name "TaxiPlatform" for now (configurable via env/config, never hardcoded in UI strings). Owner will pick a final name later from the ideas list at the end of this file (or their own).
2. First customer (Bareilly) — ✅ Belongs to someone else (a client). Company name not known yet. → Treat as Tenant #1 with placeholder data.
3. Subscription plans — ✅ Plans must be flexible: Super Admin can create any plan, and customise per tenant based on the service/modules the customer needs (module-based plans; limits like vehicles/staff configurable). Monthly + yearly billing.
4. Free trial — ✅ 1 month (30 days), configurable per plan/tenant.
5. Subscription payment collection — ⏸ On hold. Manual recording for now (Super Admin marks subscription paid). Razorpay later.
   - ✅ (2026-12-12) Before expiry, reminder emails go to the Super Admin and the tenant owner.
   - ✅ A configurable grace period follows expiry; the tenant keeps working during grace.
   - ✅ No automatic suspension — only the Super Admin suspends.

## B2. Quote & booking settings (decided 2026-12-12)
- ✅ Quote validity: tenant setting, default 48 h.
- ✅ Website booking minimum lead time: tenant setting, default 2 h.
- ✅ Rounding: tenant setting, default nearest ₹1.
  - The rounding rule is recorded in the fare snapshot.
  - Itemised lines (incl. tax and round-off) must always add up exactly to the final total.

## B. Taxi service rules
6. Trip coverage — ✅ Anywhere in North India (outstation + local/airport/railway transfers allowed).
   ✅ Follow-up resolved: see "Distance strategy" below (route table + manual + quote on request).
7. Minimum km per day — ✅ "Not matter" → make it configurable per tenant/vehicle category; default: disabled (0) unless tenant sets it.
8. Vehicle categories — ✅ Multiple types, tenant-defined (Sedan, SUV, Innova, Tempo Traveller etc. as seed examples).
9. Toll, parking, state tax — ✅ Shown as separate items on top of base fare ("fare + toll + parking + other"). Marked as estimated vs actual.
10. Night charges — ✅ Default 10 PM–6 AM; configurable per tenant; amount set during tenant setup.
11. Driver allowance — ✅ Default value set on tenant setup; configurable per tenant; per day.
11a. ✅ (2026-12-12) Trip days are counted as **calendar days** (pickup date to return date, inclusive). Used for driver allowance and min km/day.
11b. ✅ (2026-12-12) Night charge applies **once per night** in which any driving happens inside the night window.
11c. ✅ (2026-12-12) One-way trip blocks the vehicle and driver for outbound + **empty return time + 1 h buffer** (buffer configurable per tenant).
11d. ✅ (2026-12-12) Local trips are priced by **packages** (e.g. 8 h / 80 km), defined per category by the tenant. Extra km and hours beyond the package are charged separately.
12. Cancellation policy — ✅ (Phase 1, 2026-12-12) Default "Balanced" policy, configurable per tenant:
    - Before any advance is paid: customer may cancel free of charge.
    - After advance is paid, customer cancels: advance is NOT refunded.
    - Tenant (taxi company) cancels: full advance is refunded.
    - Owner/Manager may override and grant a refund, with a mandatory written reason; recorded in audit log.
    - Needs legal/CA review before live use.
13. Advance — ✅ 20% of estimated fare (configurable per tenant). Pay-later: configurable per tenant (default off).
    - ✅ (2026-12-12) UPI/bank advances must be verified by staff in the bank/UPI app before the booking is confirmed — a screenshot alone is never enough.

## C. GST / Tax / Legal
14. GST — ✅ Platform owner has no GST registration now. Tenants may or may not be GST registered → GST fully configurable per tenant (rate, on/off, GSTIN, SAC); no rate hardcoded. Platform's own subscription invoices: GST off by default until owner registers. CA review before live.
15. Invoice format — ✅ Claude decides a suitable standard format: company name/address, GSTIN (optional), invoice no., date, customer, itemised fare, taxes if enabled, paid/balance, terms. (SAC code field optional.)
16. Privacy policy / Terms — ✅ Not available now. Claude to provide EDITABLE TEMPLATE pages (per tenant) clearly marked "template — get lawyer review before going live". Not a blocker for development.

## D. Users & operations
17. Booking channels — ✅ Both: customer website and staff-entered phone bookings.
18. Driver view — ✅ All information required for the trip (pickup/drop/stops, time, customer name & contact, passengers, vehicle, fare/collect-amount if applicable, notes). Contact visibility rules configurable per tenant.
19. Customer login — ✅ Email + password AND guest booking. Mobile + email collected at booking. Mobile OTP on hold (⏸).
20. Language — ✅ English first. Build with i18n structure so Hindi can be added later (no hardcoded strings).
21. SMS/WhatsApp — ✅ (confirmed in CLAUDE.md owner decisions) Owner prefers free options. Reality: reliable bulk SMS in India is not free (DLT rules). Free option available now: "Share/Open on WhatsApp" click-to-chat links (wa.me) so staff can send booking details manually — no API cost. Automated SMS/WhatsApp = "Coming soon". Email = real now.

## D2. Security decisions (2026-12-12)
- ✅ Super Admin 2-step verification (TOTP authenticator app) is mandatory in the MVP.
  - It comes with single-use recovery codes, so access can be regained if the phone is lost.
- ✅ Logo/hero uploads: PNG/JPG/WebP only, max 2 MB, no SVG.
- ✅ Production backups: daily, kept 30 days.
- ⏳ Audit-log retention: 3 years proposed — owner to confirm with CA.

## D3. Phase 3 decisions — ✅ approved by owner (2026-12-12)
- ✅ **Q-P3-1 Default role permissions:** approved as built (`packages/shared/src/permissions.ts`, based on SRS §4.N):
  - Manager can manage pricing and routes, but **GST settings and the cancellation policy are Owner-only**.
  - Manager can manage staff, but **only the Owner can change role permissions**.
  - Booking Staff and Manager can view/manage customers; Accountant can view customers; only the Owner can anonymise one.
  - Booking Staff can confirm/reject/cancel/assign bookings and correct trip actuals.
  - The Owner can adjust Manager / Staff / Accountant bundles later (Phase 6).
- ✅ **Q-P3-2 Unverified customer email:** a customer who has not clicked the email link **can log in and book**
  (shown as "email not verified"). Verification is required only to see past guest bookings (FR-AUTH-03).
- ✅ **Q-P3-3 Mobile numbers** (owner rule added 2026-12-12):
  - **Indian mobile = exactly 10 digits, first digit 6, 7, 8 or 9.** Anything else is rejected with a clear message.
  - Accepted forms: `98765 43210`, `98765-43210`, `+91 98765 43210` (spaces/dashes ignored). Stored as `+919876543210`.
  - `+91` followed by a number that breaks the rule (e.g. `+91 51234 56789`) is rejected too.
  - Foreign numbers must start with `+` and the country code (e.g. `+44 7700 900123`).
  - Code: `apps/api/src/common/zod.ts` (`mobileField`); tests: `zod.spec.ts`, `auth.e2e-spec.ts`.
## E. Technical accounts
22. Google Maps — ⏸ Later (shown as "Coming soon").
23. Razorpay — ⏸ Later ("Coming soon").
24. SMS provider — ⏸ Later; email used for now.
25. DigitalOcean — ⏸ Only when going live; local dev/testing for now.
26. GitHub — ✅ Owner has an account.

## F. Launch
27. Timeline/budget — ✅ (Phase 1, 2026-12-12) Owner chose the "Lean MVP" (details in docs/01-PRD.md §7 and ADR-0010). Honest estimate: ~5–7 weeks, depending on owner review speed. Multi-tenant security (Phases 2–4) is not cut. Budget not given (no paid services until owner approves).
28. Expected tenants — ✅ 2–3 tenants in next 6–12 months (design for thousands, but no over-engineering of infra now).

## Distance strategy — ✅ decided (Phase 1, 2026-12-12)
Owner chose "Route table + manual":
- (a) Each tenant maintains a route table of common city-to-city routes (distance km + typical duration). Website shows an instant fare when the route exists.
- (b) Staff enter distance manually when quoting phone bookings.
- (c) Route not in the table → customer sees "Quote on request"; staff confirm km and send the quote.
- (d) Free/open-source routing: self-hosted OSRM on OpenStreetMap data (ODbL licence, attribution required, needs server RAM) to be evaluated in Phase 14. Public demo servers are not for production use. No external accounts now.
- Google Maps remains a future provider behind `DistanceProvider` (Coming soon).
See ADR-0008.

## Phase 4 (multi-tenant foundation) — 2026-12-13
Decided by the owner ("OK, defaults theek hain"):
- ✅ Separate database role for platform data (`taxi_platform`).
- ✅ Reserved subdomains, never a company: admin, www, api, app, mail, support, help, static, assets, cdn, status, billing.
- ✅ Branding now = colours + tagline + contact details. **Logo upload in Phase 6.**
- ✅ Plan-module checks ("not in your plan") are enforced in Phase 5, together with subscription plans.

Defaults accepted with "PHASE 4 APPROVED" (2026-12-13); either can still be changed later with one migration:
- ✅ **Q-P4-1 Limits for two settings.** Website minimum lead time: allowed 0 minutes – 7 days (default 2 hours). Buffer time
  between trips: allowed 0 – 24 hours (default 60 minutes). These upper limits are technical safety limits chosen by Claude.
  *Suggested default: keep them.*
- ✅ **Q-P4-2 Feature switches.** When the platform turns a service on (e.g. online payment), every company gets it unless the
  Super Admin switches it off for that company. Alternative: companies stay off until switched on one by one.
  *Suggested default: on for all, off per company when needed.*

## Phase 5 (Super Admin) — 2026-12-13
Decided by the owner ("OK, Phase 5 shuru karo", see ADR-0014):
- ✅ **Q-P5-1** Admin panel screens are built now (not only Swagger).
- ✅ **Q-P5-2** Placeholder plans: **Basic** ₹999/month, ₹9,990/year (5 vehicles, 8 drivers, 3 staff) and **Pro**
  ₹1,999/month, ₹19,990/year (25 / 40 / 15), all modules, 30-day trial. Plus a test plan **Lite** without some modules,
  to see `MODULE_NOT_IN_PLAN`. Custom plans and per-company module/limit overrides can be made in the panel.
  Real names and prices: owner decides later (change them in the panel).
- ✅ **Q-P5-3** Recording a payment: the panel suggests the next period (+1 month / +1 year); the Super Admin confirms. No automatic renewal.
- ✅ **Q-P5-4** Support session: 60 minutes, reason required. In Phase 5 it allows booking settings, branding,
  website contact and re-sending the Owner invitation; later modules add more.
- ✅ **Q-P5-5** Reminders daily at 09:00 India time, 7 and 1 days before, grace 7 days. **All three can be changed in
  the platform settings.**

- ✅ **Q-P5-6** (owner: "default theek hai", 2026-12-14) The full audit log is a **plan module**, not part of every
  plan (the "Lite" test plan does not have it). Core modules that every plan always has: Company, Staff, Dashboard.
  Every company on every plan still sees when the platform's support team accessed its data (support-access list).

## Phase 6 (Taxi Owner dashboard) — 2026-12-15
Decided by the owner ("OK, Phase 6 shuru karo", see ADR-0015):
- ✅ **Q-P6-1 Who counts towards the staff limit:** Manager, Booking staff and Accountant, invited or active. Owner,
  drivers (own limit in Phase 7), customers and deactivated staff do not count. *Default, confirmed by the owner
  ("default theek hai", 2026-12-16).*
- ✅ **Q-P6-2 Permissions:** the Owner switches permissions on/off for the three staff roles (Manager, Booking staff,
  Accountant), never beyond the plan. Brand-new custom roles: Later. *Default, confirmed (2026-12-16).*
- ✅ **Q-P6-3 Policy pages:** original plain-English templates (Terms, Privacy, Cancellation, About), marked
  "Template — get lawyer review before going live" until the Owner marks them reviewed. Hindi later. Not legal advice.
  *Default, confirmed (2026-12-16).*
- ✅ **Q-P6-4 Payment details:** text now — UPI ID, account holder name, account number, IFSC, bank name. Owner
  additions (2026-12-15):
  - **only the Owner** can change them (not Manager/staff, not the Super Admin support session);
  - **every change goes to the audit log** (account number masked to its last 4 digits), and every Owner gets an email;
  - the Owner chooses what customers see: **UPI only** or **UPI + bank details**.
  - UPI QR code is generated automatically with the customer website (Phase 10, free, no paid service).
- ✅ **Q-P6-5 Driver phone for the customer:** default from driver assignment until the trip ends (Owner can change it
  to "never — customers call the office"). Owner addition: per company, **show the number** or **only a "Call driver"
  button**. Note: a call button still opens the phone dialer with the number; real number masking needs a paid
  call-masking service ("Coming soon").
- Owner-only permissions that cannot be given to other roles: role permissions, payment details, GST settings,
  cancellation policy, anonymising a customer (from Q-P3-1 and Q-P6-4).

## Phase 7 (Fleet & drivers) — 2026-12-16
Plan presented to the owner after "PHASE 6 APPROVED". The owner wrote "OK, Phase 7 shuru karo" (2026-12-16) without
separate answers, which the plan defined as accepting the defaults below (see ADR-0016), as in Phase 6. The owner
confirms or changes them at the Phase 7 review. **Outcome:** "PHASE 7 APPROVED" (2026-12-16) with no changes, so the
defaults below stand as built:
- ✅ **Q-P7-1 What counts towards the vehicle and driver limits:**
  - Vehicles: ACTIVE and MAINTENANCE count. INACTIVE and deleted ones do not. A car back from the workshop never hits
    the limit.
  - Drivers: ACTIVE and ON_LEAVE count. INACTIVE and deleted ones do not.
  - Making something active again checks the limit.
- ✅ **Q-P7-2 Driver login:**
  - Login is optional: the office can run everything without drivers logging in.
  - *Default:* an invitation email (free, the same safe link as staff).
  - Alternative: login with the mobile number and a first password set by the office, changed at first login. No
    email needed, about 1 extra day of work.
  - Login with an SMS code needs a paid SMS service: Later.
- ✅ **Q-P7-3 Example vehicle categories:**
  - *Default:* when the list is empty, one button adds 4 examples that can be edited: Sedan (4 seats), SUV (6),
    Innova (7), Tempo Traveller (12), all AC.
  - Alternative: every new company gets them automatically.
- ✅ **Q-P7-4 Vehicle documents:**
  - Covered: RC, insurance, permit, fitness and PUC, one entry of each per vehicle. A renewal changes the expiry date;
    the old date stays in the audit log.
  - Warning 30 days before expiry. Alternative: the company chooses 7–90 days.
  - An expired insurance, permit or driving licence gives a warning when assigning a trip (Phase 9). Owner or
    Manager can continue with a reason.
- ✅ **Q-P7-5 Driver sees the customer's phone** (`09` Q8):
  - *Default:* shown from assignment until the trip is completed.
  - The company can switch to "hidden: the driver calls the office".
  - The setting is saved in Phase 7 and used for trips in Phase 9.

## Phase 8 (Pricing) — 2026-12-16
Plan presented to the owner after "PHASE 7 APPROVED" (plan: `docs/PROGRESS.md`, "Phase 8 plan").

**Owner answers (2026-12-16, with "OK, Phase 8 shuru karo"):**
- ✅ **Q-P8-1** The rates below are demo placeholders only, not real. The real rate card comes from the Bareilly client.
  **Every rate (per km, local package, driver allowance, night charge, and the rest) is editable per company.**
- ✅ **Q-P8-2** Default "full return" is fine, but it must be a **company-level setting**, and it can be **changed for
  any single route** (a route override wins over the company setting).
- ✅ **Q-P8-3** Default accepted (toll and parking estimates per route).
- ✅ **Q-P8-4** Default accepted (airport/railway priced by km like one-way, plus a flat charge, no driver allowance).
- ✅ **Q-P8-5** Default accepted, and **both the GST rate and which lines are taxed are configurable** by the company.
  The docs and the GST screen must say clearly that a CA has to verify the setup.
- ✅ Owner rules repeated: all money in Decimal; a confirmed booking's fare snapshot never changes.
- Gate: the 5 worked examples (`docs/PRICING_EXAMPLES.md`) are shown to the owner first; engine code only after
  "examples theek hain".

**Questions raised by the worked examples** (`docs/PRICING_EXAMPLES.md` §6). Owner's answer (2026-12-16): "Q-P8-6
se Q-P8-9: default, lekin Q-P8-7 aur Q-P8-8 company ke liye configurable rakho":
- ✅ **Q-P8-6 One-way overnight trip, driver allowance:** default. Calendar days (21:00 → 03:00 = 2 days), as in
  B 11a.
- ✅ **Q-P8-7 Night charge for the empty drive back** of a one-way trip: default **no**, and **configurable per
  company** (company pricing setting).
- ✅ **Q-P8-8 Toll for the empty drive back** of a one-way trip: default **no** (the customer pays one direction; a
  round trip pays both), and **configurable per company** (company pricing setting).
- ✅ **Q-P8-9 Extra time:** default. Rounded up to the next 30 minutes; extra km charged exactly. (Built as a company
  setting with 30 minutes as the default, so it is easy to change.)

**Worked examples: ✅ provisionally approved** (2026-12-16, "OK, ye examples provisional approve hain"). The rates are
demo values. When the real rate card arrives from the client, the examples and their tests are verified again. The
owner asked that rates and these rules stay easy to change, and that a confirmed booking's fare snapshot never
changes (ADR-0017 §3, §8).

Original questions as asked (kept for the record):
- ✅ **Q-P8-1 Rate card** (`09` Q4):
  - Does the Bareilly client have a rate card?
  - *Default:* placeholder demo rates. Each company changes them in its pricing screen.
  - ⚠️ **These rates are demo placeholders only, not real prices.** The real rate card will come from the Bareilly
    client. Until then the demo data and the worked examples (`docs/PRICING_EXAMPLES.md`) use these numbers. When
    the real card arrives, the company enters it in the pricing screen, and the examples are recalculated with it.

    | Category | Per km | Driver allowance/day | Night/night | Extra hour | Local 8 h / 80 km |
    |---|---|---|---|---|---|
    | Sedan | ₹12 | ₹300 | ₹250 | ₹120 | ₹2,200 |
    | SUV | ₹16 | ₹300 | ₹250 | ₹160 | ₹2,800 |
    | Innova | ₹18 | ₹350 | ₹300 | ₹180 | ₹3,200 |
    | Tempo Traveller | ₹24 | ₹400 | ₹350 | ₹250 | ₹4,800 |

  - The extra km rate is the same as the per-km rate.
- ✅ **Q-P8-2 One-way trip, empty return:**
  - *Default:* "full return" (the empty drive back is charged at the same km).
  - Alternatives per category: none, fixed km, or a % of the distance. (Owner's answer: company-level setting plus a
    per-route override, see above.)
- ✅ **Q-P8-3 Toll and parking per route** (`09` Q5):
  - *Default:* yes. Each route may store a typical toll and parking amount. Quotes add them automatically as
    "estimated, paid on actuals".
- ✅ **Q-P8-4 Airport and railway transfers:**
  - *Default:* priced by km like a one-way trip (with their own rates per category), plus a flat airport or railway
    charge. No driver allowance.
  - Alternative: one fixed price per transfer. That is the "special route fares" feature (Later).
- ✅ **Q-P8-5 GST, when a company switches it on:**
  - *Default:* fare lines are taxed (km, package, allowance, night, extra km/hour, airport/railway). Toll, parking and
    state tax are not taxed (passed on at cost).
  - Split: CGST + SGST; IGST can be chosen. No rate is built in.
  - A CA must check this before going live.

## Platform name ideas (for owner to choose later)
Working name stays "TaxiPlatform". Ideas below are original suggestions only — owner must check trademark (ipindia.gov.in) and domain availability before choosing:
SawariDesk · FleetSetu · RahiCloud · GaadiGrid · SafarSetu · CabKhata · PahiyaHQ · ManzilOS · Raahdari

## DESIGN & ORIGINALITY (owner requirement)
Everything must be original. Do not copy any other website's design, text, images, icons or code. Taking inspiration from general UX patterns is OK. UI must be attractive, unique and modern. See docs/DESIGN_PRINCIPLES.md.
