# INTEGRATIONS STATUS
(Claude: keep this updated. Each integration sits behind an interface + feature flag.)

| Integration | Interface | Status | Needs (when enabling) |
|---|---|---|---|
| Email | `MailSender` (`apps/api/src/mail`) | ENABLED since Phase 3: auth emails (verify, reset, invite, password changed, Super Admin alerts) via SMTP → Mailpit locally; production provider TBD | Provider choice + approval; SMTP user/password settings |
| SMS / OTP | SmsProvider | COMING SOON. `POST /api/v1/auth/otp/request` answers `501 NOT_ENABLED` (Phase 3); no SMS code exists | Provider, DLT registration, budget |
| WhatsApp | MessagingProvider | COMING SOON | Business API account |
| Push (FCM) | PushProvider | COMING SOON | Firebase project |
| Online payments (Razorpay) | PaymentProvider | COMING SOON (manual payments only) | Razorpay account/KYC, test then live |
| Distance (Google Maps) | DistanceProvider | COMING SOON (manual + route table) | Google Cloud billing, API key, budget alerts |
| Hosting (DigitalOcean) | — | NOT STARTED (local only) | Phase 14 approval |

Super Admin 2-step login uses a free authenticator app (TOTP, RFC 6238): no SMS, no external service, no cost.

## Feature switches (since Phase 4, ADR-0013)
Every "Coming soon" capability has a **platform switch** in the table `platform_feature_flags` (all **OFF**):
`sms`, `whatsapp`, `push`, `online_payment`, `google_maps`, `mobile_otp`. A capability works for a company only if the
platform switch is ON **and** that company has not been switched off in `tenant_feature_overrides`. A company can never
turn on something the platform has not enabled. The current switches are visible to the website in
`GET /api/v1/tenant/public-profile` (`features`) and to staff in `GET /api/v1/tenant/settings`.

**Enabling a service later** (only after the owner writes "ENABLE <service>"): add its provider code and keys, test it,
then turn its platform switch on (Super Admin screen in Phase 5; until then a reviewed migration). Turning a switch on
without a working provider would still give `NOT_ENABLED` from the disabled adapter, never a fake success.
