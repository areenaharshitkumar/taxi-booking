# Pricing worked examples (Phase 8, Step 0)

**Status:** ✅ **provisionally approved** by the owner (2026-12-16: "OK, ye examples provisional approve hain").
Every example and variant below is an automated test of the pricing engine, with exactly these numbers
(`apps/api/src/pricing/engine/examples.spec.ts`). **Provisional:** the rates are demo values. When the real rate card
arrives from the Bareilly client, these examples and their tests are verified again.

> ⚠️ **Demo numbers only.** The rates, distances, tolls and parking amounts below are **placeholders, not real
> prices or real road data**. The real rate card will come from the Bareilly client (Q-P8-1). Every rate is editable
> per company in the pricing screen. When the real rate card arrives, the company enters it, and these examples are
> recalculated with it.
>
> ⚠️ **GST must be checked by a CA.** The platform has no GST rate built in. Whether a company charges GST, the rate,
> CGST + SGST or IGST, and which lines are taxed are all typed in by the company. The 5% rate in variant 5b is **only a
> number to show the maths, not tax advice**. A qualified CA must verify the GST setup before any company goes live.

## 1. Demo rate card (Q-P8-1)
Editable per company. The extra-km rate is the same as the per-km rate.

| Category | Per km | Driver allowance / day | Night charge / night | Extra hour | Local package 8 h / 80 km |
|---|---|---|---|---|---|
| Sedan | ₹12 | ₹300 | ₹250 | ₹120 | ₹2,200 |
| SUV | ₹16 | ₹300 | ₹250 | ₹160 | ₹2,800 |
| Innova | ₹18 | ₹350 | ₹300 | ₹180 | ₹3,200 |
| Tempo Traveller | ₹24 | ₹400 | ₹350 | ₹250 | ₹4,800 |

## 2. Demo routes (Q-P8-3)
Approximate, for the demo only. Toll is stored **for one direction**, parking **once per trip**.

| Route (both directions) | Distance | Typical driving time | Toll estimate (one direction) | Parking estimate (per trip) |
|---|---|---|---|---|
| Bareilly ↔ Delhi | 250 km | 6 h | ₹450 | ₹100 |
| Bareilly ↔ Nainital | 145 km | 4 h | ₹100 | ₹200 |
| Bareilly ↔ Lucknow | 255 km | 5 h | ₹288 | ₹150 |

## 3. Company settings used
Unless a variant says otherwise:
- empty return for one-way trips: company default **FULL** (Q-P8-2), no route override;
- night window 22:00–06:00 (company time zone, Asia/Kolkata);
- minimum km per day: **off** (0);
- advance 20%; quote validity 48 h;
- rounding: nearest ₹1, half-up;
- GST: **off** (the default for a new company).

## 4. Rules used (the calculation order, SRS §H)
1. **Chargeable km.**
   - One-way: the distance, plus the empty return.
     - The empty-return rule comes from the company setting (Q-P8-2): none, fixed km, % of the distance, or full
       return. Default: full return.
     - A route may override the company setting.
   - Round trip: the distance × 2.
   - Then the minimum km per day, if the company set one: chargeable km = max(chargeable km, minimum × trip days).
2. **Distance fare** = km × per-km rate. A local trip uses the package price instead.
3. **Driver allowance** = trip days × allowance per day.
   - Trip days = calendar days, inclusive, from the pickup date to the date the customer's last drive ends.
     - One-way: the arrival date.
     - Round trip: the date the car is back.
   - Local packages and airport/railway transfers have no driver allowance.
4. **Night charge**: once for each night (22:00 to 06:00) in which the car drives **with the customer**.
   - Arriving exactly at 22:00, or starting exactly at 06:00, does not count.
   - A night stay without driving does not count.
   - The empty drive back of a one-way trip does not count (Q-P8-7).
   - Estimated nights are worked out from the pickup time (and the return start time) plus the route's driving time.
     Staff can correct the number.
5. **Airport / railway charge** (flat), only for those trip types.
6. **Toll and parking estimates** from the route.
   - Toll is charged once for a one-way trip and twice for a round trip.
   - Parking is charged once per trip.
   - Both are marked "estimate, final amount on actual receipts".
   - Staff can change an estimate for one quote, e.g. a Tempo Traveller pays more at toll plazas than a car.
7. **GST**, only if the company switched it on (Q-P8-5).
   - It is calculated on the total of the taxable lines.
   - CGST and SGST (each half the rate), or IGST, each rounded to paise.
   - Default taxable lines: distance fare, empty return, package, driver allowance, night charge, extra km, extra hours
     and airport/railway.
   - Not taxable by default: toll, parking and state tax.
   - The company chooses both the rate and the taxable lines. A CA must verify them.
8. **Round-off**: every line is in paise. The total is rounded to the nearest ₹1 (half-up). The difference is shown
   as a "Round-off" line, only when it is not zero. **The lines always add up exactly to the total.**
9. **Advance** = 20% of the estimated total, rounded to the nearest ₹1 (half-up).
10. **Final fare after the trip** (Phase 9 uses it; the engine is built now):
    - It uses the booking's frozen fare snapshot, never today's prices.
    - Actual km, actual time, and actual toll and parking receipts.
    - Extra km at the extra-km rate (exact km).
    - Extra time **rounded up to the next 30 minutes** at the extra-hour rate (Q-P8-9).

Every money amount is a decimal value (never a floating-point number). A confirmed booking keeps its fare snapshot
for ever; later changes to rates or routes apply to new quotes only.

How lines are marked:
- In an estimate every line is **ESTIMATED**; in a final fare every line is **ACTUAL**.
- **Included** lines are added to the total. **Excluded** lines are only shown for information (e.g. "Extra km: ₹12
  per km, charged on actuals").
- As built, an estimate also lists these excluded information lines (they never change a total):
  - extra km beyond the quoted km (when the company has an extra-km rate);
  - toll and parking "paid on actual receipts" when there is no estimate;
  - state tax / permit "if any" for one-way and round trips.
  The tables below show only the ones that matter for each example.

---

## Example 1: One-way, Bareilly → Delhi, Sedan
Pickup 15 Jan 2027, 08:00. Arrival about 14:00 the same day.

| # | Line | Calculation | Amount (₹) |
|---|---|---|---|
| 1 | Distance fare | 250 km × 12.00 | 3,000.00 |
| 2 | Empty return (full return) | 250 km × 12.00 | 3,000.00 |
| 3 | Driver allowance | 1 day × 300.00 | 300.00 |
| 4 | Toll (estimate, final on receipts) | 1 direction | 450.00 |
| 5 | Parking (estimate, final on receipts) | | 100.00 |
| – | State tax (if any) | excluded: paid on actual receipts | – |
| | **Estimated total** | | **6,850.00** |
| | Advance 20% | 6,850 × 20% | **1,370.00** |
| | Balance at the end of the trip (estimated) | | 5,480.00 |

- No night charge: the car drives from 08:00 to 14:00.
- Quote valid for 48 hours.

### Variant 1b: the same trip, but the route says "no empty return"
The company keeps "full return" as its default, but sets **none** on the Bareilly ↔ Delhi route (for example
because it often gets a return customer from Delhi).

| # | Line | Calculation | Amount (₹) |
|---|---|---|---|
| 1 | Distance fare | 250 km × 12.00 | 3,000.00 |
| 2 | Driver allowance | 1 day × 300.00 | 300.00 |
| 3 | Toll (estimate) | 1 direction | 450.00 |
| 4 | Parking (estimate) | | 100.00 |
| | **Estimated total** | | **3,850.00** |
| | Advance 20% | | **770.00** |

## Example 2: Round trip, Bareilly → Nainital → Bareilly, SUV, 2 days
Pickup 16 Jan 2027, 07:00, arrival about 11:00. Return start 17 Jan, 15:00, back about 19:00.
Trip days = 16 and 17 Jan = **2**. Nights with driving = **0**.

| # | Line | Calculation | Amount (₹) |
|---|---|---|---|
| 1 | Distance fare | 145 km × 2 = 290 km × 16.00 | 4,640.00 |
| 2 | Driver allowance | 2 days × 300.00 | 600.00 |
| 3 | Toll (estimate) | 2 directions × 100.00 | 200.00 |
| 4 | Parking (estimate) | | 200.00 |
| | **Estimated total** | | **5,640.00** |
| | Advance 20% | | **1,128.00** |

- The night in Nainital has no driving, so there is no night charge.
- Hill-station charges are a "Later" feature, so there are none here.

## Example 3: One-way at night, Bareilly → Delhi, Innova
Pickup 20 Jan 2027, **21:00**. Arrival about **03:00 on 21 Jan**.
- Trip days = 20 and 21 Jan = **2** (the calendar day changes at midnight; see Q-P8-6).
- Nights with driving = **1**: the drive from 22:00 to 03:00 falls in one night. The night is counted once, not per
  hour.

| # | Line | Calculation | Amount (₹) |
|---|---|---|---|
| 1 | Distance fare | 250 km × 18.00 | 4,500.00 |
| 2 | Empty return (full return) | 250 km × 18.00 | 4,500.00 |
| 3 | Driver allowance | 2 days × 350.00 | 700.00 |
| 4 | Night charge | 1 night × 300.00 | 300.00 |
| 5 | Toll (estimate) | 1 direction | 450.00 |
| 6 | Parking (estimate) | | 100.00 |
| | **Estimated total** | | **10,550.00** |
| | Advance 20% | | **2,110.00** |

The driver's empty drive back from Delhi in the early morning does not add a night charge (Q-P8-7).

## Example 4: Multi-day round trip, Bareilly → Lucknow → Bareilly, Tempo Traveller, 3 days
Pickup 25 Jan 2027, 07:00, arrival about 12:00. Return start 27 Jan, 14:00, back about 19:00.
Trip days = 25, 26 and 27 Jan = **3**. Nights with driving = **0**. Minimum km per day: off.

| # | Line | Calculation | Amount (₹) |
|---|---|---|---|
| 1 | Distance fare | 255 km × 2 = 510 km × 24.00 | 12,240.00 |
| 2 | Driver allowance | 3 days × 400.00 | 1,200.00 |
| 3 | Toll (estimate) | 2 directions × 288.00 | 576.00 |
| 4 | Parking (estimate) | | 150.00 |
| | **Estimated total** | | **14,166.00** |
| | Advance 20% | 14,166 × 20% = 2,833.20, rounded | **2,833.00** |

The route's toll estimate is one number (car rate). Staff can raise it for a bigger vehicle on this quote; the final
fare uses the actual receipts anyway.

### Variant 4b: the same trip, with a minimum of 250 km per day
The company sets "minimum 250 km per day" for the Tempo Traveller.
Chargeable km = max(510, 250 × 3 days = 750) = **750 km**.

| # | Line | Calculation | Amount (₹) |
|---|---|---|---|
| 1 | Distance fare (minimum 250 km/day × 3 days applies) | 750 km × 24.00 | 18,000.00 |
| 2 | Driver allowance | 3 days × 400.00 | 1,200.00 |
| 3 | Toll (estimate) | 2 directions × 288.00 | 576.00 |
| 4 | Parking (estimate) | | 150.00 |
| | **Estimated total** | | **19,926.00** |
| | Advance 20% | 19,926 × 20% = 3,985.20, rounded | **3,985.00** |

## Example 5: Local package with extra km and extra time, Sedan, Bareilly city
Package 8 h / 80 km. Pickup 1 Feb 2027, 10:00.

**Estimate (at booking):**

| # | Line | Calculation | Amount (₹) |
|---|---|---|---|
| 1 | Local package 8 h / 80 km | | 2,200.00 |
| – | Extra km | excluded: ₹12 per km, on actuals | – |
| – | Extra time | excluded: ₹120 per hour, on actuals | – |
| – | Parking | excluded: on actual receipts | – |
| | **Estimated total** | | **2,200.00** |
| | Advance 20% | | **440.00** |

**What actually happened:** odometer 45,210 → 45,314 = **104 km**; time 10:00 → 19:20 = **9 h 20 min**; parking
receipt ₹60.
- Extra km = 104 − 80 = **24 km**.
- Extra time = 9 h 20 min − 8 h = 1 h 20 min, rounded up to the next 30 minutes = **1.5 h** (Q-P8-9).

**Final fare (after the trip), estimate and actual side by side:**

| # | Line | Estimate (₹) | Actual: calculation | Actual (₹) |
|---|---|---|---|---|
| 1 | Local package 8 h / 80 km | 2,200.00 | | 2,200.00 |
| 2 | Extra km | – | 24 km × 12.00 | 288.00 |
| 3 | Extra time | – | 1.5 h × 120.00 | 180.00 |
| 4 | Parking | – | receipt | 60.00 |
| | **Total** | **2,200.00** | | **2,728.00** |
| | Advance (if paid) | 440.00 | | − 440.00 |
| | **Balance to collect** | | | **2,288.00** |

No night charge: the car drove between 10:00 and 19:20.

### Variant 5b: the same trip, with GST switched on (example rate 5%, CGST + SGST)
⚠️ 5% is **only an example number to show the maths**. The company types its own rate after its CA confirms it.
Taxable lines: package, extra km, extra time. Parking is not taxed.

**Estimate:** 2,200.00 + CGST 2.5% 55.00 + SGST 2.5% 55.00 = **2,310.00**. Advance 20% = **462.00**.

**Final fare:**

| # | Line | Calculation | Amount (₹) |
|---|---|---|---|
| 1 | Local package 8 h / 80 km | | 2,200.00 |
| 2 | Extra km | 24 km × 12.00 | 288.00 |
| 3 | Extra time | 1.5 h × 120.00 | 180.00 |
| 4 | Parking (not taxed) | receipt | 60.00 |
| 5 | CGST 2.5% | on 2,668.00 (lines 1–3) | 66.70 |
| 6 | SGST 2.5% | on 2,668.00 (lines 1–3) | 66.70 |
| 7 | Round-off | 2,861.40 → 2,861 | − 0.40 |
| | **Total** | | **2,861.00** |
| | Advance paid | | − 462.00 |
| | **Balance to collect** | | **2,399.00** |

Check: 2,200.00 + 288.00 + 180.00 + 60.00 + 66.70 + 66.70 − 0.40 = 2,861.00. The lines add up exactly to the total.

---

## 5. All totals at a glance

| Example | Trip | Vehicle | Estimated total | Advance | Final (after trip) |
|---|---|---|---|---|---|
| 1 | One-way Bareilly → Delhi | Sedan | ₹6,850 | ₹1,370 | – |
| 1b | Same, route set to "no empty return" | Sedan | ₹3,850 | ₹770 | – |
| 2 | Round trip Nainital, 2 days | SUV | ₹5,640 | ₹1,128 | – |
| 3 | One-way Delhi, overnight | Innova | ₹10,550 | ₹2,110 | – |
| 4 | Round trip Lucknow, 3 days | Tempo Traveller | ₹14,166 | ₹2,833 | – |
| 4b | Same, minimum 250 km/day | Tempo Traveller | ₹19,926 | ₹3,985 | – |
| 5 | Local 8 h / 80 km + 24 km and 1 h 20 min extra | Sedan | ₹2,200 | ₹440 | ₹2,728 |
| 5b | Same, GST on (example 5%) | Sedan | ₹2,310 | ₹462 | ₹2,861 |

## 6. Questions these examples raised (answered 2026-12-16)
Owner's answer: all four defaults, and Q-P8-7 and Q-P8-8 are **configurable per company** (company pricing settings,
ADR-0017 §3). Q-P8-9 is a company setting too, with 30 minutes as the default. See `docs/BUSINESS_QUESTIONS.md`,
"Phase 8".
- **Q-P8-6 One-way overnight trip, driver allowance** (Example 3):
  - *Default:* calendar days, as already decided in Phase 1. A trip that starts at 21:00 and arrives at 03:00 counts
    **2 days** of allowance.
  - Alternative: a one-way trip counts 1 day unless it takes more than 24 hours.
- **Q-P8-7 Night charge for the empty drive back** of a one-way trip:
  - *Default:* no. The night charge counts only driving with the customer.
  - Alternative: the empty drive back also counts.
- **Q-P8-8 Toll for a one-way trip:**
  - *Default:* the customer pays toll for one direction only (their own journey). A round trip pays both directions.
  - Alternative: with "full return", the customer also pays the toll for the empty drive back.
- **Q-P8-9 Extra time:**
  - *Default:* rounded up to the next 30 minutes (1 h 20 min → 1.5 h). Extra km are charged exactly.
  - Alternatives: exact minutes (1 h 20 min → 1.33 h), or full hours (1 h 20 min → 2 h).
