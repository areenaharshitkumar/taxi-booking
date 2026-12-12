# ADR-0005: Money handling, versioned pricing and immutable fare snapshots

- **Status:** Accepted ("PHASE 1 APPROVED", 2026-12-12)
- **Date:** 2026-12-12

## Context
- Fares must be exact and explainable.
- Owners will change their pricing over time, but confirmed bookings must keep their agreed price.
- Estimated and actual charges must be shown separately.
- The owner requires that the itemised lines always add up exactly to the final total, and that the rounding rule is recorded.

## Decision
1. **Money:** `NUMERIC(12,2)` in PostgreSQL, Prisma `Decimal` (decimal.js) in code. JavaScript numbers or floats are never used for money. Money in JSON is a string.
2. **Rounding:**
   - Each line is rounded to paise (half-up) when it is calculated.
   - The total is then rounded by the tenant's rule (default nearest ₹1, half-up), and the difference becomes a visible `ROUND_OFF` line.
   - The rule is frozen into the snapshot.
   - Invariant: Σ lines = total. It is enforced by the engine, by the service, and by a commit-time database check.
3. **Versioned pricing:** each save creates a new immutable row in `pricing_rule_versions` (and the same for local packages, tax config and cancellation policy). The app DB role cannot update or delete these rows.
4. **Snapshots:** every quote stores the version ids, the full engine input (`inputs` jsonb), the frozen rounding rule and each line item. The final fare is a separate `FINAL` quote, calculated from actuals using the **booking's snapshot**, not current pricing. Invoices copy the final lines.
5. **Pure engine:** the pricing calculation is a deterministic, side-effect-free module with its own version string, tested with owner-verified worked examples.

## Alternatives considered
- **Store only the total on the booking:** loses explainability and breaks "estimated vs actual".
- **Recalculate old bookings from current rules:** violates the master rule that history never changes.
- **Integer paise everywhere:** also exact, but less readable and needs conversions everywhere. Decimal matches the database type directly.

## Consequences
- More rows (one version per pricing edit), which is negligible at this scale.
- Pricing UI must explain "your change applies to new quotes only".
- Engine changes after launch must keep old snapshots readable (`engine_version`).
