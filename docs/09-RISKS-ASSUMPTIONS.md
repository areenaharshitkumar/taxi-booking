# 09 — Risks & Assumptions Register

| Field | Value |
|---|---|
| Version | 0.1 (Draft, Phase 1) |
| Date | 2026-12-12 |
| Status | ✅ Approved ("PHASE 1 APPROVED", 2026-12-12). |
| Review | Updated at the end of every phase (in `PROGRESS.md` sessions) |

Scales:
- **Likelihood:** Low / Medium / High.
- **Impact:** Low / Medium / High / Critical.
- **"Who"** is the person who must act: Owner = you, Claude = development work, Client = the Bareilly taxi business.

---

## 1. Risks

### 1.1 Security & data
| ID | Risk | L | I | Mitigation | Who |
|---|---|---|---|---|---|
| R1 | **Cross-tenant data leak** (one company sees another's data) | Low | Critical | 7 isolation layers incl. RLS and composite FKs (`07` §3); test matrix T1–T20 in CI; Phase 13 re-check | Claude |
| R2 | **Super Admin account compromise** | Low | Critical | Mandatory TOTP + recovery codes, separate host/cookies, lockout, audit, read-only by default | Claude / Owner (keep phone & codes safe) |
| R3 | Super Admin loses phone **and** recovery codes | Low | High | Break-glass server command (audit-logged); keep recovery codes printed in a safe place; have 2 Super Admin accounts in production | Owner |
| R4 | **Payment fraud or mistakes** in manual UPI verification (fake screenshots, wrong amounts, reused UTR) | Medium | High | Owner rule: verify only in bank/UPI app; attestation tick; unique UTR; "verifier must differ" option; pending-verification alerts; audit log; reconciliation list | Client staff / Claude |
| R5 | Customer personal data mishandled (logs, exports, staff access) | Low | High | Data minimisation, masked logs, permissions, anonymisation; DPDP review by lawyer | Claude / Owner |
| R6 | Data loss in production | Low | Critical | Daily encrypted backups kept 30 days; restore test before launch and quarterly | Claude (Phase 14) / Owner approves |
| R7 | Vulnerable dependency | Medium | Medium | Few dependencies, lockfile, `npm audit` + Dependabot in CI, Phase 13 audit | Claude |

### 1.2 Delivery & expectations
| ID | Risk | L | I | Mitigation | Who |
|---|---|---|---|---|---|
| R8 | **Timeline expectation gap:** ~2 weeks mentioned vs realistic 7–9 weeks to go live | High | Medium | Lean MVP agreed; honest estimates (`08` §2); tell the client early; progress shown every phase | Owner |
| R9 | **Scope creep:** new ideas added mid-phase | High | Medium | New ideas go to the backlog (`08` §4) unless the owner explicitly re-prioritises | Owner / Claude |
| R10 | Slow reviews or approvals between phases | Medium | Medium | Short, focused phase summaries with exact "what to check" lists | Owner |
| R11 | Owner is a beginner, so approving technical items is hard | Medium | Medium | Hinglish explanations with examples; demos on the owner's PC; "explain again" is always OK | Claude |
| R12 | All knowledge sits in one AI-assisted workflow | Medium | Medium | Everything written down: docs, ADRs, tests, `PROGRESS.md`, README; standard, popular tech stack any developer can pick up | Claude |

### 1.3 Business rules & legal
| ID | Risk | L | I | Mitigation | Who |
|---|---|---|---|---|---|
| R13 | **Pricing rules differ from how the Bareilly client really charges** | Medium | High | Phase 8 starts with 5 worked examples confirmed by the owner/client before coding; real rate card requested | Owner / Client |
| R14 | GST, invoicing or record-keeping rules applied wrongly | Medium | High | Everything is configuration (no hardcoded rates); GST off by default; **CA review before live** | Owner (CA) |
| R15 | Cancellation/refund policy or privacy/terms not legally sound | Medium | High | Editable templates clearly marked "get lawyer review"; tenant must tick "reviewed"; **lawyer review before live** | Owner (lawyer) |
| R16 | Customers expect online payment, OTP or live maps, but these are "Coming soon" | Medium | Medium | Clear "Coming soon" notes and payment instructions; each can be enabled later without redesign (ADR-0004) | Owner |

### 1.4 Product & operations
| ID | Risk | L | I | Mitigation | Who |
|---|---|---|---|---|---|
| R17 | Distance estimates without maps are inaccurate, or the route table stays empty, so few instant website quotes | Medium | Medium | Setup checklist pushes route entry; "quote on request" fallback; final fare uses actual odometer km; Google Maps/OSRM later | Client / Claude |
| R18 | Vehicle "busy window" too short or too long (typical durations) | Medium | Low | Owner-approved rule (empty return + 1 h buffer); buffer per tenant; staff can extend the window | Client |
| R19 | Email lands in spam in production | Medium | Medium | Proper provider with SPF/DKIM/DMARC set up in Phase 14; WhatsApp share link as a manual backup | Claude / Owner |
| R20 | Booking spam on public website | Low | Low | Rate limits, honeypot; bookings need staff action; CAPTCHA later if needed | Claude |
| R21 | Drivers find the web view hard to use on cheap phones or slow networks | Medium | Medium | Very light mobile pages; test on a low-end Android; Flutter app later | Claude / Client |

### 1.5 Technical
| ID | Risk | L | I | Mitigation | Who |
|---|---|---|---|---|---|
| R22 | Tool installs blocked on the owner's Windows PC (no virtualization, admin rights, antivirus) | Medium | Medium | Native installs only (ADR-0009); step-by-step guide with checks; alternatives listed for each tool | Owner / Claude |
| R23 | Prisma + RLS (one transaction per request) adds complexity or slows things down | Medium | Medium | Prototype and measure in Phase 4 before building on it; fallback patterns documented in an ADR if needed | Claude |
| R24 | Windows dev vs Linux production differences | Low | Medium | CI runs on Linux for every push | Claude |
| R25 | Memurai Developer edition limits (dev-only licence) | Low | Low | Used only locally; production uses Redis/Valkey on Linux | Claude |
| R26 | Wildcard DNS/TLS setup complexity at go-live | Medium | Low | Planned in Phase 14 with free Let's Encrypt DNS validation; step-by-step with owner | Claude / Owner |

## 2. Assumptions
If any of these is wrong, please tell Claude. Some may change the design.

| ID | Assumption |
|---|---|
| A1 | Each tenant works in **INR** and **IST** only, and all trips are within India. |
| A2 | The first client has ~10 vehicles, and 2–3 tenants are expected in the first 6–12 months. |
| A3 | One tenant = one company with one office (no branches in the MVP). |
| A4 | Trips are **pre-booked** (outstation, local packages, airport/railway). No instant ride-hailing and no live GPS tracking. |
| A5 | Staff use a laptop or desktop; drivers and customers use smartphones with a normal browser and internet. |
| A6 | Website bookings need an email address (for confirmations). Phone bookings can be saved with mobile only. |
| A7 | The client accepts **manual** advance collection (UPI/bank/cash) with in-app verification until online payment is enabled. |
| A8 | English is enough for launch. Hindi comes later (the code is i18n-ready). |
| A9 | Production hosting will be DigitalOcean (as per the stack), approved and paid by the owner in Phase 14. |
| A10 | Free tools used locally have acceptable licences: PostgreSQL (PostgreSQL licence), Mailpit (MIT), Memurai Developer (free for development). |
| A11 | Policy and terms templates provided by Claude are **not legal advice**. GST settings are **not tax advice**. |
| A12 | The owner can create a GitHub account/repo and later buy a domain. Production accounts are opened by the owner, not by Claude. |
| A13 | Tenant users belong to one company each. A person working for two companies uses two accounts. |

## 3. Unresolved business questions
Everything else in `BUSINESS_QUESTIONS.md` is answered ✅. The items below are **open**. None of them blocks Phase 2; each is listed with the phase where it is needed.

| # | Question | Needed by | Suggested default |
|---|---|---|---|
| Q1 | **Final platform name & domain** (ideas in `BUSINESS_QUESTIONS.md`) | Phase 14 | Keep "TaxiPlatform" until then |
| Q2 | Bareilly client's **company name, address, logo, contact**, and whether they are GST-registered | Phase 6 (placeholders until then) | Placeholder "Demo Taxi Co." |
| Q3 | **Subscription plan names, prices and limits** | Phase 5 | Placeholder plans "Starter / Growth" with editable prices |
| Q4 | **Real rate card**: per-km rates per category, driver allowance, night charge amount, extra km/hour, empty-return rule, airport/railway charges, local packages | Phase 8 | Demo placeholder rates for now (Q-P8-1, 2026-12-16); the real card comes from the Bareilly client. Worked examples: `docs/PRICING_EXAMPLES.md` |
| Q5 | Should the **route table also store typical toll/parking estimates** per route, so quotes include them automatically? | Phase 8 | ✅ Yes, optional per route (owner accepted Q-P8-3, 2026-12-16) |
| Q6 | Who at the client will **verify payments**, and should "verifier must differ from recorder" be on? | Phase 11 | Off (small team); Owner/Accountant verify |
| Q7 | **Free-cancellation window** before pickup (currently none) | Phase 9 | None (Balanced policy as approved) |
| Q8 | **Driver sees customer phone** from assignment until completion — OK for the client? | Phase 7/9 | ✅ Yes: Q-P7-5 default, approved with Phase 7 (2026-12-16) |
| Q9 | **Audit-log and accounting-record retention** period | Phase 13 | 3 years for audit logs, pending CA advice |
| Q10 | **Invoice format** check (fields, GSTIN/SAC, numbering `INV/2026-27/0001`) | Phase 11 | Format as in SRS FR-PAY-12; CA to check |
| Q11 | **Lawyer review** of terms, privacy and cancellation policy | Before go-live | Templates provided |
| Q12 | **Production email provider** and **hosting budget** | Phase 14 | Claude presents 2–3 options with monthly costs |

## 4. Review log
| Date | Change |
|---|---|
| 2026-12-12 | First version (Phase 1). |
