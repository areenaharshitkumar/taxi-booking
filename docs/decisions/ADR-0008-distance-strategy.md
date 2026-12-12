# ADR-0008: Distance strategy without Google Maps

- **Status:** Accepted ("PHASE 1 APPROVED", 2026-12-12)
- **Date:** 2026-12-12

## Context
Fares depend on distance and duration. Google Maps needs a billing account, so it stays "Coming soon". Trips can go anywhere in North India. The owner wants no paid accounts now.

## Decision
A `DistanceProvider` interface with these providers:
1. **RouteTable** (MVP): each tenant maintains city-to-city routes (km, typical duration). Routes work in both directions unless marked otherwise. Website fares are instant when a route exists.
2. **Manual** (MVP): staff enter km and duration when quoting phone bookings or answering inquiries.
3. **Quote on request** (MVP): an unknown route on the website creates a `NEW_INQUIRY`, and staff send the quote.
4. **GoogleMaps** (Soon): disabled adapter returning `NOT_ENABLED` until the owner enables it.
5. **Self-hosted OSRM** on OpenStreetMap data: to be evaluated in Phase 14. It is free software, but needs server RAM and ODbL attribution. Public demo servers are not allowed for production use.

## Alternatives considered
- **OpenRouteService free tier:** needs an account and API key, has daily limits, and creates a dependency on a third party's terms. Not chosen now.
- **Manual only:** simplest, but no instant fares on the website.

## Consequences
- Tenants must fill their route table for good website conversion. The setup checklist will prompt for it.
- Distances are typical values. **Actual** km from the odometer drives the final fare, so estimates may differ from actuals, and the UI says so clearly.
