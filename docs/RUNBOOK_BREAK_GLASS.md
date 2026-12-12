# Runbook: emergency reset of a Super Admin's 2-step login ("break-glass")

Use this **only** when a Super Admin has lost their phone **and** all their recovery codes (SRS FR-AUTH-14b).
There is deliberately no web page for this: it can only be done by someone with access to the server.

## Before you start
1. Confirm the person's identity outside the system (phone call / in person). This command gives back access.
2. Note the date, who asked and who confirmed. The command writes an audit entry; your notes explain it.

## Steps
On the server (or locally for development), in the project folder:

```powershell
npm run build -w @taxi/api           # only needed if the API was not built yet
npm run admin:break-glass -- --email superadmin@example.com --confirm
```

The command:
- turns off that admin's 2-step login and deletes their recovery codes,
- ends all their sessions,
- writes `platform.totp.break_glass_reset` to the audit log (actor `SYSTEM`),
- emails **every** active Super Admin about it.

## After
- The admin logs in with email + password and sets up 2-step login again (new QR code, new recovery codes).
- If nobody expected the email, treat it as a security incident (07 §15).
