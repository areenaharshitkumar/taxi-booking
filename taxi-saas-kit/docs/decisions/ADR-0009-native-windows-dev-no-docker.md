# ADR-0009: Native Windows development, no Docker locally

- **Status:** Accepted ("PHASE 1 APPROVED", 2026-12-12)
- **Date:** 2026-12-12

## Context
The owner's Windows PC has hardware virtualization disabled, so Docker cannot run. The owner is a beginner and must be able to run and test everything locally at zero cost.

## Decision
- Local development runs natively on Windows:
  - Node.js LTS
  - PostgreSQL 16+ (native installer)
  - a Redis-compatible server (Memurai Developer edition, or Redis/Valkey if available)
  - Mailpit (single `.exe`) as a fake email inbox
  - a local disk folder for files
- All services bind to **localhost** only.
- All connection settings live in `.env`, with `.env.example` committed. The code uses only standard PostgreSQL 16+ / Redis 6.2+ features, so a later switch to Docker needs no code changes.
- `docs/LOCAL_SETUP_WINDOWS.md` (Phase 2) gives exact beginner steps and verification commands. npm scripts start everything.
- Docker is used later only in CI (GitHub Actions) and production (Phase 14). Dockerfiles are not written before Phase 14 unless the owner asks; if they are, they are marked "untested locally".
- Nothing is installed on the owner's machine without first explaining what and why, and getting an OK.

## Alternatives considered
- **Enable virtualization (BIOS) and use Docker Desktop:** possible later, but not under our control and risky for a beginner.
- **Cloud dev environment:** costs money or needs accounts. Rejected for now.

## Consequences
- Small differences between local (Windows) and production (Linux containers) are caught by CI on Linux.
- Memurai Developer edition has usage terms for development only. This is acceptable for local dev and is never used in production.
