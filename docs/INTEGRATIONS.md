# INTEGRATIONS STATUS
(Claude: keep this updated. Each integration sits behind an interface + feature flag.)

| Integration | Interface | Status | Needs (when enabling) |
|---|---|---|---|
| Email | `MailSender` (`apps/api/src/mail`) | ENABLED since Phase 3: auth emails (verify, reset, invite, password changed, Super Admin alerts) via SMTP → Mailpit locally; production provider TBD | Provider choice + approval; SMTP user/password settings |
| SMS / OTP | SmsProvider | COMING SOON. `POST /api/v1/auth/otp/request` answers `501 NOT_ENABLED` (Phase 3); no SMS code exists | Provider, DLT registration, budget |
| WhatsApp | MessagingProvider | COMING SOON | Business API account |
| Push (FCM) | PushProvider | COMING SOON | Firebase project |
| Online payments (Razorpay) | PaymentProvider | COMING SOON (manual payments only) | Razorpay account/KYC, test then live |
| Distance (Google Maps) | `DistanceProvider` (`apps/api/src/pricing/distance.ts`) | COMING SOON. Since Phase 8 the route table and typed km work; the Google Maps provider answers `NOT_ENABLED` (`POST /quotes/calculate` → `501`) and contains no network code or key | Google Cloud billing, API key, budget alerts; provider code; "ENABLE google_maps" |
| Call masking (hide the driver's number) | CallMaskingProvider (later) | COMING SOON. Phase 6 stores the owner's choice "show the number" / "only a Call driver button" (Q-P6-5); a call button still opens the dialer with the number | Paid call-masking provider, approval |
| File storage (S3-compatible) | `FileStorage` (`apps/api/src/company/file-storage.ts`) | Local disk now (`storage/`, Phase 6 logos) | Phase 14: bucket + keys, backups |
| Hosting (DigitalOcean) | — | NOT STARTED (local only) | Phase 14 approval |

Super Admin 2-step login uses a free authenticator app (TOTP, RFC 6238): no SMS, no external service, no cost.

## Feature switches (since Phase 4, ADR-0013)
Every "Coming soon" capability has a **platform switch** in the table `platform_feature_flags` (all **OFF**):
`sms`, `whatsapp`, `push`, `online_payment`, `google_maps`, `mobile_otp`. A capability works for a company only if the
platform switch is ON **and** that company has not been switched off in `tenant_feature_overrides`. A company can never
turn on something the platform has not enabled. The current switches are visible to the website in
`GET /api/v1/tenant/public-profile` (`features`) and to staff in `GET /api/v1/tenant/settings`.

**Enabling a service later** (only after the owner writes "ENABLE <service>"): add its provider code and keys, test it,
mark the provider as ready (`PROVIDERS_READY` in `apps/api/src/platform/platform-admin.controller.ts`), then turn its
platform switch on in the Super Admin panel (**Services**). **Since Phase 5 (ADR-0014 §6)** the API refuses to switch a
service on (`409 NOT_ENABLED`) while its provider is not ready, so a switch can never be turned on by mistake.
Switching a service **off for one company** works now (company page → Modules & limits → Services).
