# ADR-0003: Tenant resolution from host, header for API clients

- **Status:** Accepted ("PHASE 1 APPROVED", 2026-12-12)
- **Date:** 2026-12-12

## Context
Each tenant has its own subdomain (e.g. `bareilly.<platform-domain>`), and custom domains will come later. Future mobile apps will call the same API. A tenant id sent by a client must never be trusted on its own.

## Decision
- **Web:** the tenant is resolved from the request's `Host`:
  - Lookup goes through `tenant_domains`, so the same mechanism later serves custom domains.
  - The API is served under the same host (`<tenant>.<domain>/api/v1`) via Nginx. Cookies are first-party per tenant, and no CORS is needed for the website.
- **API/mobile clients:** send an `X-Tenant` header (tenant slug). The server accepts it only if it matches one of the authenticated user's tenant memberships.
- The access token contains the user's tenant membership. The server always checks that the resolved tenant equals the token's tenant. A mismatch returns 404 and is logged.
- `admin.<domain>` is reserved for the Super Admin panel and resolves to the platform context, not a tenant.
- Nginx (production) accepts only hosts under the platform domain or verified custom domains. Unknown hosts are rejected.
- **Locally**, `*.localhost` subdomains are used (e.g. `bareilly.localhost:3000`).

## Alternatives considered
- **Path-based tenants** (`/t/bareilly/...`): simpler DNS, but weaker branding and cookie separation, and it doesn't fit custom domains.
- **Separate API domain** (`api.<domain>`) for all tenants: needs CORS and cross-site cookies, and gives more room for CSRF/config mistakes.

## Consequences
- Production needs wildcard DNS and a wildcard TLS certificate (Phase 14).
- Host-header handling must be strict (allow-list) to prevent spoofing.
- One tenant lookup per request, cached in memory/Redis with short expiry, and cleared when the tenant is suspended.
