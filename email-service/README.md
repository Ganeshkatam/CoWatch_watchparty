# CoWatch Email Service

A standalone Node.js 24 service deployed independently from CoWatch. It owns ZeptoMail credentials, template rendering, sender routing, and email dispatch.

## Architecture

- The service does not connect to PostgreSQL and does not create a database.
- CoWatch remains the durable source of truth through its existing transactional `email_outbox`.
- The service claims jobs from CoWatch over authenticated HTTPS, sends them through the ZeptoMail REST API (`v1.1/email`), and acknowledges the result over HTTPS.
- CoWatch retains notification policy, recipient resolution, outbox state, suppression records, and ZeptoMail webhook state.
- The CoWatch deployment includes one authenticated fixed-template endpoint for duplicate-signup security notices. It does not accept arbitrary HTML.

## Run

Use Node.js 24.

```sh
cp .env.example .env
npm ci
npm run typecheck
npm test
npm start
```

Configure both sides with separate high-entropy secrets:

- `HOST_API_SECRET` on this service must equal CoWatch's `EMAIL_SERVICE_WORKER_SECRET`.
- `EMAIL_SERVICE_API_SECRET` on this service must equal CoWatch's `EMAIL_SERVICE_API_SECRET`.

Set CoWatch's `EMAIL_SERVICE_URL` to this service's HTTPS URL. Do not expose the service to browsers. Restrict inbound access to the CoWatch server where possible.

## Provider and CoWatch Email Roles (`cowatch.grkone.in`)

Configure all ZeptoMail credentials and sender identities in this service's deployment environment, never in the CoWatch server environment.

**ZeptoMail is the sole supported email provider.** No `EMAIL_PROVIDER` or `EMAIL_BINDING_*_PROVIDER` variables are needed; if explicitly set to anything other than `zeptomail`, startup fails.

Every configured email identity has its own **unique binding** (`EMAIL_PROFILE_BINDINGS_MUST_BE_UNIQUE`) and its own **dedicated, unique ZeptoMail Send Mail Token** (`ZEPTOMAIL_API_KEYS_MUST_BE_UNIQUE`).

| # | Address | Binding | Token Env Var | Role & Responsibilities |
| --- | --- | --- | --- | --- |
| 1 | `accounts@cowatch.grkone.in` | `accounts` | `ZEPTOMAIL_API_KEY_ACCOUNTS` | Business administration and account management, vendor and partner communication, billing and financial correspondence, business-related enquiries, administrative notifications. |
| 2 | `support@cowatch.grkone.in` | `support` | `ZEPTOMAIL_API_KEY_SUPPORT` | Customer support and assistance, login and account-access issues, room access enquiries, complaints and resolutions. Default `Reply-To` for `system@` and `noreply@`. |
| 3 | `security@cowatch.grkone.in` | `security` | `ZEPTOMAIL_API_KEY_SECURITY` | Security incident management, vulnerability disclosures, account compromise reports, suspicious activities, fraud and abuse investigations, security-related notifications (`transactional_security`). |
| 4 | `rooms@cowatch.grkone.in` | `rooms` | `ZEPTOMAIL_API_KEY_ROOMS` | Watch-party room invitations, room-started alerts, and host/room lifecycle coordination (`transactional_invitation`). |
| 5 | `feedback@cowatch.grkone.in` | `feedback` | `ZEPTOMAIL_API_KEY_FEEDBACK` | Product suggestions, feature requests, user experience feedback, general platform feedback, customer improvement suggestions. |
| 6 | `report@cowatch.grkone.in` | `report` | `ZEPTOMAIL_API_KEY_REPORT` | Suspicious or abusive accounts, harassment, platform misuse, and trust & safety reports. |
| 7 | `system@cowatch.grkone.in` | `system` | `ZEPTOMAIL_API_KEY_SYSTEM` | Internal platform operations only (no customer, guest, host, or external business communication): internal system health alerts, backend service status notifications, database/infrastructure alerts, deployment/release notifications, scheduled maintenance coordination, background job execution alerts, API error/failure notifications, monitoring/performance alerts, internal service configuration notifications, and platform administration alerts. |
| 8 | `noreply@cowatch.grkone.in` | `noreply` | `ZEPTOMAIL_API_KEY_NOREPLY` | Authentication & automated notifications: account registration confirmation, email verification, OTP delivery, password reset and change confirmations, login/new-device/session/account security notifications, account activation/deactivation notices, automated authentication acknowledgements, and other non-interactive account notifications (`transactional_system`). |

### Delivery Profile & Application Workflow Mapping

| Delivery Profile | Application Triggers / Templates | ZeptoMail Sender | Binding Env Var | Sender Env Var | ZeptoMail Token Env Var |
| --- | --- | --- | --- | --- | --- |
| `transactional_default` | Default automated account notifications | `noreply@cowatch.grkone.in` | `EMAIL_PROFILE_NOREPLY_BINDING` (`noreply`) | `EMAIL_PROFILE_NOREPLY_SENDER` | `ZEPTOMAIL_API_KEY_NOREPLY` |
| `transactional_security` | Duplicate-signup alert (`/internal/send/duplicate-signup-alert`), moderation actions | `security@cowatch.grkone.in` | `EMAIL_PROFILE_SECURITY_BINDING` (`security`) | `EMAIL_PROFILE_SECURITY_SENDER` | `ZEPTOMAIL_API_KEY_SECURITY` |
| `transactional_invitation` | `ROOM_INVITATION`, `ROOM_STARTED` | `rooms@cowatch.grkone.in` | `EMAIL_PROFILE_ROOMS_BINDING` (`rooms`) | `EMAIL_PROFILE_ROOMS_SENDER` | `ZEPTOMAIL_API_KEY_ROOMS` |
| `transactional_system` | `SYSTEM_ANNOUNCEMENT` (non-interactive notices) | `noreply@cowatch.grkone.in` | `EMAIL_PROFILE_NOREPLY_BINDING` (`noreply`) | `EMAIL_PROFILE_NOREPLY_SENDER` | `ZEPTOMAIL_API_KEY_NOREPLY` |

- Note: Under the default `AUTH_ENGINE=custom`, CoWatch queues `AUTH_VERIFY_EMAIL`, `AUTH_RESET_PASSWORD`, and `AUTH_SECURITY_ALERT` jobs directly into `public.email_outbox` under `transactional_security`. When operating under `AUTH_ENGINE=supabase` rollback, configure Supabase custom SMTP with ZeptoMail if you want Supabase Auth emails sent from `noreply@cowatch.grkone.in`.
- Set `ZEPTOMAIL_API_URL` to your regional ZeptoMail endpoint (defaults to `https://api.zeptomail.in/v1.1/email`; also supports `.com` and `.eu`). Override per binding with `ZEPTOMAIL_API_URL_<BINDING_UPPER>` if needed.
- Optionally set `ZEPTOMAIL_BOUNCE_ADDRESS` (or per-binding `ZEPTOMAIL_BOUNCE_ADDRESS_<BINDING_UPPER>`) to match the bounce address configured in your ZeptoMail Mail Agent.
- Send Mail Tokens may be supplied with or without the `Zoho-enczapikey ` prefix.
- Keep all configured sender addresses distinct (`EMAIL_PROFILE_SENDERS_MUST_BE_UNIQUE`).
- **Reply-To handling:** `system@` and `noreply@` automatically set `Reply-To` to `support@cowatch.grkone.in` (overridable via `EMAIL_REPLY_TO_ADDRESS`). All other identities omit the override so replies return directly to the sender address.

### Verification Requirement

Startup validation confirms configuration shape, uniqueness, and token presence only. It does **not** prove that ZeptoMail has verified `cowatch.grkone.in`, authorized each sender identity, or accepted your Send Mail Tokens. Confirm domain/sender verification in ZeptoMail and run a controlled live delivery test before production traffic.

## Provider Webhooks (on CoWatch Server)

Delivery webhooks are handled by the CoWatch API server (`server/notifications/webhooks/`), which updates `email_outbox` delivery state and auto-suppresses bounced/complained recipients:

### ZeptoMail (`POST /internal/webhooks/email/zeptomail`)
- **Auth:** `producer-signature` HMAC-SHA256 verification over the raw request body (`ts=...;s=...;s-algorithm=HmacSHA256` with 300s replay tolerance), or Bearer/`x-zeptomail-webhook-token`/`x-webhook-token` header or `?token=` query parameter when `producer-signature` is absent.
- **Secrets (server env):** Single/comma-separated `ZEPTOMAIL_WEBHOOK_SECRET`, or per-identity `ZEPTOMAIL_WEBHOOK_SECRET_DEFAULT`, `ZEPTOMAIL_WEBHOOK_SECRET_SECURITY`, `ZEPTOMAIL_WEBHOOK_SECRET_SUPPORT`, `ZEPTOMAIL_WEBHOOK_SECRET_ROOMS`, `ZEPTOMAIL_WEBHOOK_SECRET_SYSTEM`, `ZEPTOMAIL_WEBHOOK_SECRET_NOREPLY`, `ZEPTOMAIL_WEBHOOK_SECRET_FEEDBACK`, `ZEPTOMAIL_WEBHOOK_SECRET_REPORT`.
- **Events:** `hardbounce` / `hard_bounce` / `bounce` / `email_bounce` → `BOUNCED` (auto-suppresses recipient hash), `softbounce` / `soft_bounce` → `DELIVERY_DELAYED`, `feedback_loop` / `complaint` / `spam` → `COMPLAINED` (auto-suppresses recipient hash), `delivered` → `DELIVERED`.

## Deployment

Deploy this folder as the service root on a separate machine or hosting service. Install its dependencies from this folder and run `npm start`. Configure the environment variables in the deployment platform; do not commit `.env`. The `templates.ts` registry and the fixed-template security endpoint are project-specific extension points; adapt them for another host application while keeping the delivery engine and ZeptoMail provider policy isolated.

The CoWatch server must deploy the matching internal API before the remote worker is enabled. The worker leaves pending jobs in CoWatch's outbox whenever the API is unavailable.
