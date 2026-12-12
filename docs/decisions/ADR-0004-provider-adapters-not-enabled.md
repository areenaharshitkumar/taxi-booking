# ADR-0004: Provider adapters with honest NOT_ENABLED state

- **Status:** Accepted ("PHASE 1 APPROVED", 2026-12-12)
- **Date:** 2026-12-12

## Context
The owner decided that paid or external services (SMS, WhatsApp, push, Razorpay, Google Maps, cloud) stay off until they explicitly say `ENABLE <service>`. Email is real now. Booking flows must work end-to-end without the disabled services, and nothing may pretend to work.

## Decision
- Each external capability is a TypeScript interface: `EmailProvider`, `SmsProvider`, `MessagingProvider`, `PushProvider`, `PaymentProvider`, `DistanceProvider`, `StorageProvider`.
- Adapters are chosen at startup from configuration, and per call from platform + tenant feature flags.
- A disabled adapter returns a typed result `{ ok: false, reason: 'NOT_ENABLED' }`. Callers must handle it, and the UI shows "Coming soon".
- Working free alternatives are first-class adapters, not stubs:
  - manual payment recording
  - route table / manual distance
  - SMTP email (Mailpit locally)
  - local disk storage
  - wa.me click-to-chat links
- Test doubles (mocks) live only in test code or clearly marked dev adapters. They are never selectable in production.
- `INTEGRATIONS.md` lists each integration's status and enabling steps.

## Alternatives considered
- **Build only when needed:** less code now, but scattered changes later and no consistent "Coming soon" behaviour.
- **Fake/simulated sends:** rejected. Fake integrations are forbidden, and they would mislead staff and customers.

## Consequences
- Enabling a service later = implement or enable its adapter, add keys to `.env`, flip the flag, and run its tests. Business code stays unchanged.
- A small amount of upfront interface code per integration.
