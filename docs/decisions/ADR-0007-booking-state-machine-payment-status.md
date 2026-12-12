# ADR-0007: Explicit booking state machine; payment status separate and derived

- **Status:** Accepted ("PHASE 1 APPROVED", 2026-12-12)
- **Date:** 2026-12-12

## Context
- The master instruction lists 10 booking statuses and requires explicit transition validation, with payment status kept separate from booking status.
- The owner added that UPI/bank advances count only after staff verify them in the bank/UPI app, never from a screenshot alone.

## Decision
1. **One transition table** (SRS §5) in code. It is the only way to change `bookings.status`: one service method locks the row, checks the transition and its preconditions, and writes the history and audit log in one transaction.
2. **Database safety net:** a trigger rejects any status change not in the allowed list, even if some future code bypasses the service.
3. **Payment records** carry their own status: `PENDING_VERIFICATION → VERIFIED | REJECTED`.
   - UPI/bank transfers need a UTR, which is unique per tenant among live records.
   - Verification requires `payment.verify` plus an explicit "checked in bank/UPI app" attestation, and records who and when.
   - Driver-collected cash stays pending until the handover is verified.
4. **Booking `payment_status`** is **derived** from verified payments and refunds in the same transaction. It is never set by hand.
5. **Confirmation** requires a verified advance (or 0% advance, or pay-later allowed). Reaching `PAYMENT_COMPLETED` is automatic when the derived status becomes PAID after trip completion.

## Alternatives considered
- **Free-form status updates with UI-only checks:** rejected. Backend enforcement is mandatory.
- **One combined status** (e.g. "CONFIRMED_PAID"): rejected. It mixes two independent lifecycles and explodes the number of states.
- **Trusting customer screenshots:** rejected by owner decision. Screenshots are easy to fake.

## Consequences
- Every new status or transition needs a code change plus a migration (enum and trigger), which is intentional.
- Staff need a simple "Pending verification" queue in the dashboard (FR-PAY-11), so verification does not slow bookings down.
