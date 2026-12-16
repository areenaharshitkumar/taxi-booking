# ADR-0015: Phase 6 implementation choices (Taxi Owner dashboard)

- **Status:** Accepted ("PHASE 6 APPROVED", 2026-12-16; plan OK: "OK, Phase 6 shuru karo", 2026-12-15)
- **Date:** 2026-12-15
- **Builds on:** ADR-0006 (auth), ADR-0010 (Lean MVP), ADR-0013 (tenant isolation), ADR-0014 (plans, support sessions)
- **Requirements:** SRS FR-OWN-01…07, FR-AUTH-08, FR-AUTH-11; `06` §11.5; `07` §8 (uploads), §17 T16

## Context
Phase 6 gives each taxi company its own back office at `<company>.<domain>/manage`:
- company profile;
- logo and colours;
- website text and payment instructions;
- policy pages;
- booking settings;
- staff and role permissions within the plan;
- customers;
- a setup checklist and dashboard tiles.

The owner's answers (2026-12-15) are listed below.
| Question | Answer |
|---|---|
| Q-P6-1 | Default |
| Q-P6-2 | Default |
| Q-P6-3 | Default |
| Q-P6-4 | Default, plus three conditions: **only the Owner** may change payment details; **every change is in the audit log**; the Owner chooses what customers see (**UPI only** or **UPI + bank details**). |
| Q-P6-5 | Default, plus a per-company choice: **show the number** or **only a call button**. |

The answers for Q-P6-1, Q-P6-2 and Q-P6-3 were left as the template placeholder. The message said "OK, Phase 6 shuru karo", which the plan defined as accepting the defaults. The owner confirmed all three defaults on 2026-12-16 ("Q-P6-1, Q-P6-2, Q-P6-3: default theek hai").

## Decisions

### 1. Data model (migration `*_owner_dashboard`)
| Change | Notes |
|---|---|
| `tenant_settings` + columns | `gstin` (optional). `logo_file` (random file name, see §6). `hero_heading` (≤ 80) and `hero_subtext` (≤ 200). `driver_contact_visibility` (`ASSIGNED_UNTIL_COMPLETE` default, `NEVER`). `driver_contact_mode` (`SHOW_NUMBER` default, `CALL_BUTTON`). `booking_settings_confirmed_at` (setup checklist). |
| `tenant_payment_details` (new, 1:1) | `upi_id` (required); bank fields all-or-none: `account_holder_name`, `account_number`, `ifsc`, `bank_name`. `display_mode` is `UPI_ONLY` (default) or `UPI_AND_BANK` (needs the bank fields). Also `updated_by_user_id`. A separate table keeps these fields out of every settings answer. |
| `tenant_pages` (new) | `slug` is `TERMS`, `PRIVACY`, `CANCELLATION` or `ABOUT`; one row per slug per company. Other columns: `title`, `body` (plain text), `is_template`, `reviewed_at`, `reviewed_by_user_id`, `updated_by_user_id`. |
| `customers` (new) | `user_id` (NULL, unique when set; composite FK to `users`), `name`, `mobile` (E.164), `email`, `notes` (internal), `anonymised_at`, `created_by_user_id`. Indexes on `(tenant_id, mobile)` and `(tenant_id, email)`. Not unique, because families share numbers (05 §3.3). |
| `tenants` | The company role may now **update only `display_name` and `legal_name` of its own row** (column-level grant + RLS policy). Every other column, and every other company, stays read-only. |
| permission `payment_details.manage` | New, module Company, **Owner only** (§3). |

All database rules are in the migration:
- CHECKs for GSTIN, UPI ID, IFSC, account number, lengths and the all-or-none bank fields;
- FORCE RLS on every new table;
- explicit grants.

Existing registered customers are copied into `customers` (backfill).

### 2. Endpoints
Company endpoints stay under `/tenant/...`, as in Phase 4. Staff, roles and customers use the paths of `06` §11.5.

| Endpoint | Permission |
|---|---|
| `GET/PATCH /tenant/profile` (names, GSTIN) | `company.read` / `company.update` |
| `PATCH /tenant/website` (+ hero text) | `website.update` |
| `POST/DELETE /tenant/logo` | `branding.update` |
| `GET /public/logo/{file}` | public (own company's current logo only) |
| `GET/PUT /tenant/payment-details` | `company.read` / **`payment_details.manage`** |
| `GET /tenant/pages` · `PUT /tenant/pages/{slug}` · `POST …/reset` · `POST …/reviewed` | `pages.manage` |
| `GET /public/pages/{slug}` | public |
| `PATCH /tenant/settings` (+ driver contact) · `POST /tenant/settings/confirm` | `settings.update` |
| `GET /tenant/setup-checklist` | `company.read` |
| `GET /tenant/dashboard` | `dashboard.read` (each tile only if the user may see it) |
| `GET /staff` · `POST /staff` · `PATCH /staff/{id}` | `staff.read` · `staff.manage` |
| `POST /staff/{id}/deactivate` · `…/reactivate` · `…/resend-invite` | `staff.manage` |
| `POST /staff/{id}/force-logout` | `sessions.force_logout` |
| `GET /roles` · `PUT /roles/{id}/permissions` | `staff.read` · `roles.manage` |
| `GET/POST /customers` · `GET /customers/lookup?mobile=` · `GET/PATCH /customers/{id}` | `customer.read` / `customer.manage` |
| `POST /customers/{id}/anonymise` | `customer.anonymise` |

`GET /auth/me` now also returns the company's enabled modules, so the dashboard can show "Not in your plan" instead of failing.

### 3. Owner-only permissions (cannot be given to other roles)
These permissions stay with the Owner and can never be turned on for another role:
- `roles.manage`
- `payment_details.manage` (Q-P6-4)
- `tax.manage` and `cancellation_policy.manage` (Q-P3-1: "Owner-only")
- `customer.anonymise`

Portal permissions belong to drivers and customers and are not offered for staff roles.
The Super Admin **cannot change payment details** either, not even in a support session. There is no support action for them.

### 4. Staff and the plan's staff limit (Q-P6-1, FR-OWN-04)
- **Counted:** users who are not deleted, have the status `INVITED` or `ACTIVE`, and hold the role Manager, Booking staff or Accountant.
- **Not counted:** Owners, drivers (Phase 7 has their own limit), customers, and deactivated users.
- The limit is the plan's `max_staff`, unless the company has a limit override.
- The check runs when someone is **invited** and when someone is **reactivated**. It runs inside the transaction, under a per-company advisory lock, so two invites sent at the same moment cannot pass the limit.
- When the limit is reached, the answer is `403 PLAN_LIMIT_REACHED` with `{ limit, max, used }`.
- A company that is already over its limit (for example after moving to a smaller plan) keeps its people; it just cannot add more.
- **Deactivate** (FR-OWN-04, never delete) does three things:
  - sets the status to `DISABLED`;
  - ends every session at once (the next request answers 401);
  - cancels pending invitation and reset links.
- **Reactivate:** a user who has a password becomes `ACTIVE`; an invited user gets a new invitation.
- **No one can raise their own power** (FR-AUTH-11):
  - Nobody can edit, deactivate or force-logout **themselves** or an **Owner** through the staff endpoints.
  - A user may give someone a role, or act on someone, only if **every permission of that person's role is one the user has too**. A booking staff member who was given `staff.manage` still cannot create a Manager.

### 5. Role permissions (Q-P6-2, FR-AUTH-11)
- **Who and which roles:** only the Owner (`roles.manage`) changes the bundles of the three staff roles: Manager, Booking staff and Accountant. There are no custom roles yet; they come later.
- **What can be switched on:**
  - Owner-only permissions (§3) are refused.
  - A permission whose module is not in the company's plan cannot be switched **on**.
  - One that was already on may stay; AccessGuard still answers `MODULE_NOT_IN_PLAN` for it.
- **When it takes effect:** at once. Permissions are read from the database on every request.
- **Audit:** every change is logged with the added and removed permissions.

### 6. Logo upload (07 §8, test T16)
- `multipart/form-data`, one file, with **2 MB** checked while it uploads. This uses multer, which `@nestjs/platform-express` already contains: **no new dependency**.
- **The type comes from the file's content (magic bytes):** PNG, JPEG or WebP. SVG and anything else is refused (`415 FILE_TYPE_NOT_ALLOWED`); too big is refused with `413 FILE_TOO_LARGE`.
- Width and height are read from the image header by our own small parser. The maximum is **4000 × 4000 px**, and an unreadable header is refused.
- **Stored outside the web root** at `<FILE_STORAGE_DIR>/tenants/<tenantId>/branding/logo-<32 random hex>.<ext>`.
  - The default folder is `storage/` in the repository, which git ignores.
  - The file is written under a temporary name and then renamed. The old logo is deleted after the new one is saved.
  - Storage sits behind a `FileStorage` interface (local disk now; S3-compatible storage in Phase 14).
- **Served by the API**, through `GET /api/v1/public/logo/<file>`. The API compares the name with the **current logo of the company of the host**, so another company's file name, or an old logo, answers **404** (T16).
- The answer carries:
  - the exact `Content-Type`;
  - `X-Content-Type-Options: nosniff`;
  - `Content-Disposition: inline`;
  - a sandboxing CSP;
  - a long cache time (each upload has a new name).
- Images are not re-encoded. That would need a native image library, and can be added in Phase 13 if the security review wants it.

### 7. Payment details (Q-P6-4)
- **UPI ID:** `name@bank` form.
- **IFSC:** `AAAA0XXXXXX` form.
- **Account number:** 9–18 digits.
- **Display mode:** "UPI only" or "UPI + bank details". Customers will see the chosen ones at booking time, from Phase 9 and 10. The UPI QR code comes with the customer website in Phase 10, generated by the free `qrcode` package that is already installed.
- **Only the Owner may change them** (§3).
- **Audit:** every change writes `tenant.payment_details.updated` with the old and new values. The **account number is masked** to its last 4 digits (07 §14: no full payment details in logs).
- **Email:** every Owner gets a "payment details were changed" email. This is protection in case someone else gets into an Owner's login.
- **Who can read them:** the Owner and the Manager (`company.read`). Booking staff see them in the booking screens from Phase 9.

### 8. Policy pages (Q-P6-3, FR-OWN-03)
- The four pages start as **original, plain-English templates** written for this product. Company name, contact details and advance % are filled in from the company's data.
- A page that was never saved is created from the template each time it is read.
- **Saving** stores the text: plain text with simple formatting (`## heading`, `- item`), at most 20 000 characters. HTML is never interpreted; the website will escape it in Phase 10.
- "Template — get lawyer review before going live" stays visible until the Owner marks the page as **reviewed by a lawyer**. Changing the text later removes that mark again.
- `GET /public/pages/{slug}` returns the page and its `template`/`reviewed` flags for the customer website (Phase 10).

### 9. Customers (FR-OWN-05)
- **Created:** by staff (phone customers), or automatically when someone registers on the website (same transaction).
- **Search:** name, email or mobile digits. Pages of 20, at most 100.
- **Mobile duplicates:** a warning (`GET /customers/lookup?mobile=`), never a block.
- **Registered customers:**
  - The email is their login, so staff cannot change it.
  - A change of name or mobile is copied to the account.
- **Anonymise** (Owner only; reason required; cannot be undone):
  - Name, mobile, email and notes are replaced.
  - A linked account is disabled, its email is replaced and its sessions end.
  - Bookings stay for accounting (Phase 9+; 05 §10).
- Bookings and payments per customer appear when those modules exist (Phases 9 and 11).

### 10. Driver contact (Q-P6-5)
- **When:** `ASSIGNED_UNTIL_COMPLETE` (default: from driver assignment until the trip is complete) or `NEVER` (customers see the company number).
- **How:** `SHOW_NUMBER` (default) or `CALL_BUTTON`, which shows only a "Call driver" button.
- **Honest limit:** a call button still opens the phone's dialer with the number in it. Real number masking needs a paid call-masking service, so it is "Coming soon" behind an adapter, like SMS.
- The settings are stored and editable now. They are applied when trips exist (Phase 9).

### 11. Setup checklist and dashboard (FR-OWN-07)
- **The checklist** is computed from the data (no extra table). Its steps:
  1. company profile (address and phone);
  2. logo;
  3. payment details;
  4. policy pages saved;
  5. booking settings checked ("Looks right" button);
  6. team invited (optional).

  The later steps (vehicle categories, pricing, routes, vehicles, drivers) are listed as "coming in Phase 7–8", and are not counted yet.
- **Dashboard tiles:**
  - staff (used / limit);
  - customers (total, new this month);
  - plan and trial days left;
  - an open support session, if any;
  - booking tiles as "available in Phase 9".

### 12. Website (`apps/web`)
- **Pages on company hosts:** `/login`, `/forgot-password`, `/reset-password`, and `/manage/*`:
  - dashboard;
  - profile;
  - branding;
  - website and payments;
  - pages;
  - booking settings;
  - staff;
  - roles;
  - customers;
  - plan and support access;
  - audit log;
  - my devices.
- **Navigation:** items follow the user's permissions and the plan ("Not in your plan").
- **Access:** the API is what protects the data; the page logic is only for navigation. `proxy.ts` keeps `/admin` hidden as before.
- **Sessions:** the API client refreshes a company session once on 401, as it already did for the Super Admin. The 15-minute access token is never visible to page JavaScript.
- **Style:** plain styling with the existing tokens; the final visual direction comes in Phase 10. All text is in `messages/en.ts`.

### 13. New error codes
- `PLAN_LIMIT_REACHED`
- `FILE_TOO_LARGE`
- `FILE_TYPE_NOT_ALLOWED`

## Alternatives considered
- **Payment details as columns of `tenant_settings`:** simpler, but every settings answer and every support-session change would be close to them. Rejected.
- **Policy pages with `{{placeholders}}` replaced at display time:** the text stays current, but it is confusing to edit for a non-technical owner. Rejected.
- **Re-encoding logos with `sharp`:** strongest against crafted images, but a large native dependency. Deferred to the Phase 13 review.
- **Staff limit counted outside a lock:** two parallel invites could pass the limit. Rejected.
- **Letting the Super Admin edit payment details in a support session:** conflicts with Q-P6-4. Rejected.

## Consequences
- The owner runs `npm run db:migrate` once (new tables, columns and permission), then `npm run db:seed` for the demo data.
- Uploaded logos live in `storage/` (git-ignored). A production backup must include it (Phase 14).
- `demo2` is on the "Lite" plan, which allows 1 staff member, and already has 3 seeded staff. It shows `PLAN_LIMIT_REACHED` on invite, which is useful for testing.
- Every later module gets the role toggles automatically: its permissions appear in the roles screen.
