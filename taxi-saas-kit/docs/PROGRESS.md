# PROGRESS TRACKER
(Claude: update this at the end of every session.)

| Phase | Name | Status | Approved by owner |
|---|---|---|---|
| 1 | Requirements & Architecture (docs only) | ✅ DONE (9 documents + 10 ADRs) | ✅ "PHASE 1 APPROVED" — 2026-12-12 |
| 2 | Repository & Dev Setup | NOT STARTED | — |
| 3 | Database & Authentication | NOT STARTED | — |
| 4 | Multi-Tenant Foundation | NOT STARTED | — |
| 5 | Super Admin | NOT STARTED | — |
| 6 | Taxi Owner Dashboard | NOT STARTED | — |
| 7 | Fleet & Driver Management | NOT STARTED | — |
| 8 | Pricing Engine | NOT STARTED | — |
| 9 | Booking System | NOT STARTED | — |
| 10 | Customer Website | NOT STARTED | — |
| 11 | Payments & Notifications | NOT STARTED | — |
| 12 | Reports & Analytics | NOT STARTED | — |
| 13 | Testing & Security Audit | NOT STARTED | — |
| 14 | Production Deployment | NOT STARTED | — |
| 15 | Flutter Mobile Apps | NOT STARTED | — |

## Last session summary (2026-12-12)
Phase 1 documents written one by one, each reviewed by the owner (no application code written):
- `docs/01-PRD.md`: vision, roles, Lean MVP vs Later scope, user journeys, business rules.
- `docs/02-SRS.md`: numbered requirements, booking state machine, payment verification, cancellation, pricing order, NFRs.
- `docs/03-ARCHITECTURE.md`: modular monolith, host-based tenants, request flow, adapters, environments.
- `docs/04-ER-DIAGRAM.md`: Mermaid diagrams of all tables.
- `docs/05-DB-SCHEMA-PROPOSAL.md`: columns, constraints, RLS, overlap constraint, UTR uniqueness, snapshots.
- `docs/06-API-ARCHITECTURE.md`: surfaces, auth flow, error codes, permissions, endpoint map.
- `docs/07-SECURITY-TENANT-ISOLATION.md`: threat model, 7 isolation layers, test matrix T1–T20.
- `docs/08-ROADMAP.md`: phase plan with estimates (MVP ready locally ≈ 5–7 weeks, live ≈ 7–9 weeks).
- `docs/09-RISKS-ASSUMPTIONS.md`: risks, assumptions, open questions Q1–Q12.
- ADRs 0001–0010 in `docs/decisions/`.
- `docs/BUSINESS_QUESTIONS.md` updated with all owner decisions.

Owner decisions taken this session:
- **Cancellation & payments:** Balanced cancellation policy; UPI/bank advances verified in the bank/UPI app before confirming (never from a screenshot).
- **Distance:** route table + manual entry + "quote on request".
- **Scope & naming:** Lean MVP; working name "TaxiPlatform".
- **Pricing & quotes:** calendar-day counting; night charge once per night; one-way blocks empty return + 1 h; local packages; quote validity (48 h) and website lead time (2 h) configurable per tenant; rounding recorded in the snapshot, with lines always adding up to the total.
- **Subscriptions:** reminders to the Super Admin and the owner, configurable grace period (default 7 days), no auto-suspend.
- **Security:** mandatory Super Admin TOTP with recovery codes; logo uploads PNG/JPG/WebP ≤ 2 MB, no SVG; production backups kept 30 days.

Owner wrote **"PHASE 1 APPROVED"** on 2026-12-12. All documents are marked Approved, and all ADRs Accepted.

## Next step
**Phase 2 (repository & dev setup).** It starts with a plan, and nothing is installed without the owner's OK. The plan includes:
- the proposal to make `taxi-saas-kit/` the repository root
- fixing the Docker step in `README_START_HERE.md`
- the install list for the owner's PC: Node.js LTS, Git, PostgreSQL 16+, Memurai Developer, Mailpit

## Open questions
- `docs/09-RISKS-ASSUMPTIONS.md` §3 (Q1–Q12). None blocks Phase 2.
- `docs/BUSINESS_QUESTIONS.md`: audit-log retention pending CA.

## Notes
- Phase 1 work is committed as the repository's first commit, on branch `master` and **not pushed**. Pushing to GitHub happens in Phase 2 after the owner creates a private repo and approves.
- The git repository root is currently the parent folder `taxi-booking-SaaS/`; all project files sit in `taxi-saas-kit/`. Phase 2 proposes moving them to the root (owner OK needed).
- The default branch name (`master` now vs `main`) will be settled in Phase 2 together with the GitHub repo.

## How to run the project
There is **no application to run yet**: Phase 1 produced documents only. Code starts in Phase 2.

How to read the documents now:
1. Open the folder `taxi-saas-kit` in VS Code.
2. Open any file in `docs/` and press `Ctrl+Shift+V` (Markdown preview).
3. To see the diagrams (Mermaid) inside VS Code, a Mermaid preview extension is needed. Ask Claude before installing anything. Alternatively, the diagrams display automatically on GitHub after the first push (Phase 2).

Suggested reading order: `01-PRD` → `08-ROADMAP` → `09-RISKS-ASSUMPTIONS` (§3 open questions) → others as needed.
