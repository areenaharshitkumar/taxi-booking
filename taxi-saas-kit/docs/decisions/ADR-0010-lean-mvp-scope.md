# ADR-0010: Lean MVP scope for first launch

- **Status:** Accepted ("PHASE 1 APPROVED", 2026-12-12)
- **Date:** 2026-12-12

## Context
The owner mentioned a launch target of about 2 weeks. The full product (15 phases) cannot be built safely in that time. The first customer (Bareilly, ~10 vehicles) mainly needs: phone bookings without double-booking, consistent fares, a branded booking site, and tracking of advances and balances. `CLAUDE.md` says security and tenant isolation must never be cut to save time.

## Decision
Build a **Lean MVP**, defined in `01-PRD.md` §7:
- **Included:** auth, full multi-tenant foundation (RLS + cross-tenant tests), Super Admin basics, owner/staff basics, fleet and drivers, core pricing with versioning, route-table/manual distance, website and phone bookings, assignment with overlap prevention, manual payments, real email notifications, simple invoice.
- **Deferred:** full reports, coupons, seasonal/weekend/hill pricing, multi-city trips, document uploads and expiry reminder jobs, custom domains, Flutter apps, and all "Coming soon" integrations.

Honest estimate: about 5–7 weeks, depending on how fast each phase is reviewed.

## Alternatives considered
- **Ultra-lean (staff dashboard only, no customer website):** 3–5 weeks, but no online presence at launch.
- **Full scope before launch:** 3–4 months; too long before the first customer gets value.
- **2-week launch with shortcuts in isolation or tests:** rejected. It breaks non-negotiable rules and risks data leaks between tenants.

## Consequences
- Phases still run in order (2→14). Inside phases 5–12, "Later" items are skipped for the MVP and revisited after launch.
- The database schema is designed for the full scope now (e.g. columns and tables for coupons can be added later via migrations without redesign).
- The owner must accept that the launch date is several weeks away, not 2 weeks.
