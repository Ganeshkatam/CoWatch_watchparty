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

## Provider and sender configuration

Configure all ZeptoMail credentials and sender identities in this service's deployment environment, never in the CoWatch server environment.

**ZeptoMail is the sole supported email provider.** No `EMAIL_PROVIDER` or `EMAIL_BINDING_*_PROVIDER` variables are needed; if explicitly set to anything other than `zeptomail`, startup fails.

The service supports four transactional delivery profiles (`transactional_default`, `transactional_invitation`, `transactional_security`, `transactional_system`). Customer support (`support@cowatch.grkone.in`) is kept as a separate support channel, not a transactional profile.

| Delivery Profile | Category & Purpose | Binding Env Var | Sender Env Var | ZeptoMail Token Env Var |
| --- | --- | --- | --- | --- |
| `transactional_default` | Account & Identity (verification, signup, email change) | `EMAIL_PROFILE_DEFAULT_BINDING` (`default`) | `EMAIL_FROM_ADDRESS` | `ZEPTOMAIL_API_KEY` |
| `transactional_invitation` | Room & Collaboration (invites, access/ownership notices) | `EMAIL_PROFILE_ROOMS_BINDING` (`rooms`) | `EMAIL_PROFILE_ROOMS_SENDER` | `ZEPTOMAIL_API_KEY_ROOMS` |
| `transactional_security` | Security & Access (password reset, alerts, credential changes) | `EMAIL_PROFILE_SECURITY_BINDING` (`security`) | `EMAIL_PROFILE_SECURITY_SENDER` | `ZEPTOMAIL_API_KEY_SECURITY` |
| `transactional_system` | Platform Operations (outages, maintenance, restoration) | `EMAIL_PROFILE_SYSTEM_BINDING` (`system`) | `EMAIL_PROFILE_SYSTEM_SENDER` | `ZEPTOMAIL_API_KEY_SYSTEM` |

- Set `ZEPTOMAIL_API_URL` to your regional ZeptoMail endpoint (defaults to `https://api.zeptomail.in/v1.1/email`; also supports `.com` and `.eu`). Override per binding with `ZEPTOMAIL_API_URL_<BINDING_UPPER>` if needed.
- Optionally set `ZEPTOMAIL_BOUNCE_ADDRESS` (or per-binding `ZEPTOMAIL_BOUNCE_ADDRESS_<BINDING_UPPER>`) to match the bounce address configured in your ZeptoMail Mail Agent.
- Send Mail Tokens may be supplied with or without the `Zoho-enczapikey ` prefix.
- Keep all configured sender addresses distinct (`EMAIL_PROFILE_SENDERS_MUST_BE_UNIQUE`).
- **Shared bindings:** Multiple identities may share the same binding name when they intentionally reuse the same ZeptoMail Mail Agent token; conflicting keys on the same binding are rejected at startup. Distinct bindings may also share a single ZeptoMail Mail Agent token when all `cowatch.grkone.in` senders belong to the same agent.
- **Identity boundaries:** CoWatch defines eight functional email identities on `cowatch.grkone.in` (using aliases/routing where appropriate rather than separate mailboxes for every address):
  - **Outbound transactional profiles (4):** `accounts@cowatch.grkone.in` (`transactional_default`), `rooms@cowatch.grkone.in` (`transactional_invitation`), `security@cowatch.grkone.in` (`transactional_security`), and `system@cowatch.grkone.in` (`transactional_system`). These are outbound-only and do not require mailboxes/inboxes; all outbound-only profiles automatically set `Reply-To` to `support@cowatch.grkone.in` (overridable via `EMAIL_REPLY_TO_ADDRESS`, or `EMAIL_PROFILE_SUPPORT_SENDER`).
  - **Reserved outbound automated identity (1):** `noreply@cowatch.grkone.in` (`outboundCapable: true`, `inboundCapable: false`) is pre-configured and token-validated as infrastructure for future automated workflows; no active outbox job currently routes to it.
  - **Inbound-only identities (3):** `support@cowatch.grkone.in`, `feedback@cowatch.grkone.in`, and `report@cowatch.grkone.in` (`outboundCapable: false`, `inboundCapable: true`)—these do not require outbound provider credentials.

The service validates credential presence and profile isolation at startup. It does not prove that a token is valid with ZeptoMail or that a sender domain is verified; confirm those in your ZeptoMail Mail Agent and send a controlled delivery test before production traffic.

## Provider Webhooks (on CoWatch Server)

Delivery webhooks are handled by the CoWatch API server (`server/notifications/webhooks/`), which updates `email_outbox` delivery state and auto-suppresses bounced/complained recipients:

### ZeptoMail (`POST /internal/webhooks/email/zeptomail`)
- **Auth:** `producer-signature` HMAC-SHA256 verification over the raw request body (`ts=...;s=...;s-algorithm=HmacSHA256` with 300s replay tolerance), or Bearer/`x-zeptomail-webhook-token`/`x-webhook-token` header or `?token=` query parameter when `producer-signature` is absent.
- **Secrets (server env):** Single/comma-separated `ZEPTOMAIL_WEBHOOK_SECRET`, or per-identity `ZEPTOMAIL_WEBHOOK_SECRET_DEFAULT`, `ZEPTOMAIL_WEBHOOK_SECRET_SECURITY`, `ZEPTOMAIL_WEBHOOK_SECRET_SUPPORT`, `ZEPTOMAIL_WEBHOOK_SECRET_ROOMS`, `ZEPTOMAIL_WEBHOOK_SECRET_SYSTEM`, `ZEPTOMAIL_WEBHOOK_SECRET_NOREPLY`, `ZEPTOMAIL_WEBHOOK_SECRET_FEEDBACK`, `ZEPTOMAIL_WEBHOOK_SECRET_REPORT`.
- **Events:** `hardbounce` / `hard_bounce` / `bounce` / `email_bounce` → `BOUNCED` (auto-suppresses recipient hash), `softbounce` / `soft_bounce` → `DELIVERY_DELAYED`, `feedback_loop` / `complaint` / `spam` → `COMPLAINED` (auto-suppresses recipient hash), `delivered` → `DELIVERED`.

## Deployment

Deploy this folder as the service root on a separate machine or hosting service. Install its dependencies from this folder and run `npm start`. Configure the environment variables in the deployment platform; do not commit `.env`. The `templates.ts` registry and the fixed-template security endpoint are project-specific extension points; adapt them for another host application while keeping the delivery engine and ZeptoMail provider policy isolated.

The CoWatch server must deploy the matching internal API before the remote worker is enabled. The worker leaves pending jobs in CoWatch's outbox whenever the API is unavailable.
