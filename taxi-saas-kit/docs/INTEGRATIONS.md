# INTEGRATIONS STATUS
(Claude: keep this updated. Each integration sits behind an interface + feature flag.)

| Integration | Interface | Status | Needs (when enabling) |
|---|---|---|---|
| Email | EmailProvider | ENABLED (Mailpit locally; production provider TBD) | Provider choice + approval |
| SMS / OTP | SmsProvider | COMING SOON (disabled, NOT_ENABLED) | Provider, DLT registration, budget |
| WhatsApp | MessagingProvider | COMING SOON | Business API account |
| Push (FCM) | PushProvider | COMING SOON | Firebase project |
| Online payments (Razorpay) | PaymentProvider | COMING SOON (manual payments only) | Razorpay account/KYC, test then live |
| Distance (Google Maps) | DistanceProvider | COMING SOON (manual + route table) | Google Cloud billing, API key, budget alerts |
| Hosting (DigitalOcean) | — | NOT STARTED (local only) | Phase 14 approval |
