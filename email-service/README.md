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

## Provider and CoWatch Email Structure

Configure all ZeptoMail credentials and sender identities in this service's deployment environment, never in the CoWatch server environment.

**ZeptoMail is the sole supported email provider.** No `EMAIL_PROVIDER` or `EMAIL_BINDING_*_PROVIDER` variables are needed; if explicitly set to anything other than `zeptomail`, startup fails.

### Infrastructure Summary (`cowatch.grkone.in`)

- **4 Zoho Mailboxes**: `accounts@`, `support@`, `security@` (inbound-only; blocked from outbound ZeptoMail dispatch), and `rooms@` (both inbound Zoho mailbox and ZeptoMail sender for room-related messages)
- **2 Zoho Aliases** (inbound-only; blocked from outbound ZeptoMail dispatch): `feedback@` (alias of `support@`), `report@` (alias of `security@`)
- **2 ZeptoMail Automated Sender Identities** (no Zoho mailbox or alias; `Reply-To: support@cowatch.grkone.in` by default): `noreply@`, `system@`

### Email Roles & Responsibilities

| Address | Type | Role & Behaviour |
| --- | --- | --- |
| `accounts@cowatch.grkone.in` | Zoho mailbox | Business administration and account-related communication, vendor and partner enquiries, billing and administrative matters, and business correspondence. |
| `support@cowatch.grkone.in` | Zoho mailbox | Customer support and assistance, login and account-access issues, booking-related enquiries, payment and refund assistance, and customer complaints and resolutions. Default `Reply-To` target for automated senders. |
| `security@cowatch.grkone.in` | Zoho mailbox | Security incident reporting, vulnerability disclosures, account compromise reports, suspicious activities, fraud and abuse investigations, and security-related communication. |
| `rooms@cowatch.grkone.in` | Zoho mailbox + ZeptoMail sender | Room and property enquiries, room availability communication, property listing management, host and property-partner coordination, room information corrections and updates, and outbound room notifications (`ROOM_INVITATION`, `ROOM_STARTED`). |
| `feedback@cowatch.grkone.in` | Zoho alias → `support@` | Product suggestions, feature requests, user experience feedback, and general platform feedback. Delivered to the Support mailbox. |
| `report@cowatch.grkone.in` | Zoho alias → `security@` | Suspicious or fraudulent listings, fake accounts, abusive behaviour, platform misuse, and safety and trust-related reports. Delivered to the Security mailbox. |
| `noreply@cowatch.grkone.in` | ZeptoMail sender (no mailbox) | OTP delivery, account verification, password reset notifications, booking confirmations and updates, payment notifications, and automated transactional notifications (including room invitations and security alerts). |
| `system@cowatch.grkone.in` | ZeptoMail sender (no mailbox) | Automated acknowledgements, non-interactive notifications, informational system messages, and automated messages that do not require a response (including `SYSTEM_ANNOUNCEMENT`). |

### Delivery Profile & Application Workflow Mapping

| Delivery Profile | Application Triggers / Templates | ZeptoMail Sender | Binding Env Var | Sender Env Var | ZeptoMail Token Env Var |
| --- | --- | --- | --- | --- | --- |
| `transactional_default` | Default transactional emails | `noreply@cowatch.grkone.in` | `EMAIL_PROFILE_NOREPLY_BINDING` (`noreply`) | `EMAIL_PROFILE_NOREPLY_SENDER` | `ZEPTOMAIL_API_KEY_NOREPLY` |
| `transactional_invitation` | `ROOM_INVITATION`, `ROOM_STARTED` | `rooms@cowatch.grkone.in` | `EMAIL_PROFILE_ROOMS_BINDING` (`rooms`) | `EMAIL_PROFILE_ROOMS_SENDER` | `ZEPTOMAIL_API_KEY_ROOMS` |
| `transactional_security` | Duplicate-signup alert (`/internal/send/duplicate-signup-alert`), moderation actions | `noreply@cowatch.grkone.in` | `EMAIL_PROFILE_NOREPLY_BINDING` (`noreply`) | `EMAIL_PROFILE_NOREPLY_SENDER` | `ZEPTOMAIL_API_KEY_NOREPLY` |
| `transactional_system` | `SYSTEM_ANNOUNCEMENT` (informational, non-interactive) | `system@cowatch.grkone.in` | `EMAIL_PROFILE_SYSTEM_BINDING` (`system`) | `EMAIL_PROFILE_SYSTEM_SENDER` | `ZEPTOMAIL_API_KEY_SYSTEM` |

- Note: Supabase Auth currently handles signup confirmation and password-reset emails directly; configure Supabase custom SMTP with ZeptoMail if you want those to send from `noreply@cowatch.grkone.in` as well.
- Set `ZEPTOMAIL_API_URL` to your regional ZeptoMail endpoint (defaults to `https://api.zeptomail.in/v1.1/email`; also supports `.com` and `.eu`). Override per binding with `ZEPTOMAIL_API_URL_<BINDING_UPPER>` if needed.
- Optionally set `ZEPTOMAIL_BOUNCE_ADDRESS` (or per-binding `ZEPTOMAIL_BOUNCE_ADDRESS_<BINDING_UPPER>`) to match the bounce address configured in your ZeptoMail Mail Agent.
- Send Mail Tokens may be supplied with or without the `Zoho-enczapikey ` prefix.
- Keep all configured sender addresses distinct (`EMAIL_PROFILE_SENDERS_MUST_BE_UNIQUE`).
- **Strict per-sender isolation:** Each outbound ZeptoMail sender (`noreply@`, `system@`, `rooms@`) must have its own distinct binding (`EMAIL_PROFILE_BINDINGS_MUST_BE_UNIQUE`) and its own unique Send Mail Token (`ZEPTOMAIL_API_KEYS_MUST_BE_UNIQUE`). Conflicting token env vars for the same binding are also rejected at startup.
- **Strict mailbox/alias isolation:** `accounts@`, `support@`, `security@`, `feedback@`, and `report@` have `outboundCapable: false` and cannot be used for outbound ZeptoMail dispatch (`INBOUND_ONLY_IDENTITY`). `rooms@` is both an inbound Zoho mailbox and the outbound ZeptoMail sender for room-related notifications.
- **Reply-To handling:** Automated outbound-only senders (`noreply@`, `system@`) automatically set `Reply-To` to `support@cowatch.grkone.in` (overridable via `EMAIL_REPLY_TO_ADDRESS`). Room emails from `rooms@` omit the override so replies return directly to the `rooms@` mailbox.

### Verification Requirement

Startup validation confirms configuration shape, uniqueness, and token presence only. It does **not** prove that ZeptoMail has verified `cowatch.grkone.in`, authorized `noreply@cowatch.grkone.in`, `system@cowatch.grkone.in`, or `rooms@cowatch.grkone.in`, or accepted your Send Mail Tokens. Confirm domain/sender verification in ZeptoMail, confirm the 4 mailboxes and 2 aliases in Zoho Mail, and run a live controlled delivery test (verifying `From`, `Reply-To`, authentication, and failure handling) before production traffic.

## Provider Webhooks (on CoWatch Server)

Delivery webhooks are handled by the CoWatch API server (`server/notifications/webhooks/`), which updates `email_outbox` delivery state and auto-suppresses bounced/complained recipients:

### ZeptoMail (`POST /internal/webhooks/email/zeptomail`)
- **Auth:** `producer-signature` HMAC-SHA256 verification over the raw request body (`ts=...;s=...;s-algorithm=HmacSHA256` with 300s replay tolerance), or Bearer/`x-zeptomail-webhook-token`/`x-webhook-token` header or `?token=` query parameter when `producer-signature` is absent.
- **Secrets (server env):** Single/comma-separated `ZEPTOMAIL_WEBHOOK_SECRET`, or per-identity `ZEPTOMAIL_WEBHOOK_SECRET_DEFAULT`, `ZEPTOMAIL_WEBHOOK_SECRET_SECURITY`, `ZEPTOMAIL_WEBHOOK_SECRET_SUPPORT`, `ZEPTOMAIL_WEBHOOK_SECRET_ROOMS`, `ZEPTOMAIL_WEBHOOK_SECRET_SYSTEM`, `ZEPTOMAIL_WEBHOOK_SECRET_NOREPLY`, `ZEPTOMAIL_WEBHOOK_SECRET_FEEDBACK`, `ZEPTOMAIL_WEBHOOK_SECRET_REPORT`.
- **Events:** `hardbounce` / `hard_bounce` / `bounce` / `email_bounce` → `BOUNCED` (auto-suppresses recipient hash), `softbounce` / `soft_bounce` → `DELIVERY_DELAYED`, `feedback_loop` / `complaint` / `spam` → `COMPLAINED` (auto-suppresses recipient hash), `delivered` → `DELIVERED`.

## Deployment

Deploy this folder as the service root on a separate machine or hosting service. Install its dependencies from this folder and run `npm start`. Configure the environment variables in the deployment platform; do not commit `.env`. The `templates.ts` registry and the fixed-template security endpoint are project-specific extension points; adapt them for another host application while keeping the delivery engine and ZeptoMail provider policy isolated.

The CoWatch server must deploy the matching internal API before the remote worker is enabled. The worker leaves pending jobs in CoWatch's outbox whenever the API is unavailable.
