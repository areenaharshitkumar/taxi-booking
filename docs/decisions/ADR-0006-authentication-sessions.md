# ADR-0006: Authentication and session design

- **Status:** Accepted ("PHASE 1 APPROVED", 2026-12-12)
- **Date:** 2026-12-12

## Context
Users log in with email + password; customers can also book as guests, and mobile OTP is "Coming soon". The web app and the API share one host per tenant (ADR-0003). Future Flutter apps will use the same API. The design must allow instant logout and revocation, and must resist token theft and CSRF.

## Decision
- **Hashing:** argon2id, with parameters tuned to about 250–500 ms per hash on the production server. Password rules follow NIST 800-63B: at least 8 characters, breached/common passwords blocked using an offline list, and no forced rotation.
- **Tokens:**
  - **Access token:** short-lived JWT (15 min, HS256, secret from env). It carries the user, tenant and session ids.
  - **Refresh token:** opaque random value, stored only as a hash. It is rotated on each use and lives 30 days. If an old refresh token is reused, the whole session is revoked.
- **Transport (web):** both tokens are sent in httpOnly + Secure cookies, never readable by JavaScript. The access cookie is `SameSite=Lax`; the refresh cookie is `SameSite=Strict` and limited to the refresh path. A double-submit CSRF token is required on every state-changing request.
- **Transport (mobile, later):** the same tokens are sent in the `Authorization` header with `X-Tenant`. The app stores them in the platform's secure storage.
- **Revocation:** the server checks on every request that the session is active (Redis cache). Logout-all, password change, deactivation and role change take effect immediately.
- **Super Admin:** separate table, host and cookies, with a shorter session.
  - **Mandatory TOTP 2-step verification** (owner decision 2026-12-12). The secret is encrypted at rest.
  - 10 hashed single-use recovery codes are issued.
  - A break-glass reset is possible only via an audit-logged server-side command.
- **Guest access:** an emailed single-use token is exchanged for a cookie limited to one booking. Only the token's hash is stored.

## Alternatives considered
- **Long-lived JWT only:** cannot be revoked quickly. Rejected.
- **Server-side sessions only (opaque session cookie):** also valid and simple for the web, but it gives mobile apps no consistent token model. The chosen hybrid gives both.
- **Tokens in localStorage:** readable by any XSS. Rejected.
- **bcrypt:** acceptable, but argon2id is the current OWASP first choice and resists GPU attacks better.

## Consequences
- One Redis lookup per request for the session check. This is cheap, and it also gives instant revocation.
- CSRF token handling is needed in the web client (built once in Phase 3).
- Rotating the JWT secret logs everyone out, which is acceptable for an emergency.
