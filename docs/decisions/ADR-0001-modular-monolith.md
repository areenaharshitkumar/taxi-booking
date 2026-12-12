# ADR-0001: Modular monolith

- **Status:** Accepted ("PHASE 1 APPROVED", 2026-12-12)
- **Date:** 2026-12-12

## Context
- The first customer has ~10 vehicles, and 2–3 tenants are expected in 6–12 months. The design must still allow thousands of tenants.
- There is one developer (Claude) plus a non-technical owner, and local development happens on a Windows PC without Docker.
- The master instruction asks for a modular monolith unless microservices are approved.

## Decision
- Build one NestJS application (plus a worker process from the same code) and one Next.js application.
- Inside the API, the code is split into modules with clear ownership: each module owns its tables and exposes a service; side effects go through in-process domain events.

## Alternatives considered
- **Microservices:** independent scaling and deploys, but much more infrastructure (service discovery, distributed transactions, many deploy units) and much harder local setup. Not justified at this size.
- **Unstructured single app:** faster at first, but becomes tangled and makes a later split very hard.

## Consequences
- Simple to run, test, debug and deploy. Atomic database transactions across modules are possible (e.g. assign + status change).
- Module boundaries must be kept by discipline and code review. Phase 2 adds lint rules for import boundaries if practical.
- Extracting a service later stays possible, and needs a new ADR and owner approval.
