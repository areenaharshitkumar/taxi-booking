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
