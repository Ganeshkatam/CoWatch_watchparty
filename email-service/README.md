# CoWatch Email Service

A standalone Node.js 24 service deployed independently from CoWatch. It owns provider credentials, template rendering, provider routing, and email dispatch.

## Architecture

- The service does not connect to PostgreSQL and does not create a database.
- CoWatch remains the durable source of truth through its existing transactional `email_outbox`.
- The service claims jobs from CoWatch over authenticated HTTPS, sends them through the configured provider, and acknowledges the result over HTTPS.
- CoWatch retains notification policy, recipient resolution, outbox state, suppression records, and provider webhook state.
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

Configure all provider credentials and sender identities in this service's deployment environment, never in the CoWatch server environment.

The service supports four transactional delivery profiles (`transactional_default`, `transactional_invitation`, `transactional_security`, `transactional_system`). Customer support (`support@cowatch.grkone.in`) is kept as a separate support channel, not a transactional profile. Each transactional profile has its own sender address, binding name, provider selection (`brevo`, `resend`, or `smtp`), and provider credentials.

| Delivery Profile | Category & Purpose | Binding Env Var | Sender Env Var | Brevo Key Env Var | Resend Key Env Var |
| --- | --- | --- | --- | --- | --- |
| `transactional_default` | Account & Identity (verification, signup, email change) | `EMAIL_PROFILE_DEFAULT_BINDING` (`default`) | `EMAIL_FROM_ADDRESS` | `BREVO_API_KEY` | `RESEND_API_KEY` |
| `transactional_invitation` | Room & Collaboration (invites, access/ownership notices) | `EMAIL_PROFILE_ROOMS_BINDING` (`rooms`) | `EMAIL_PROFILE_ROOMS_SENDER` | `BREVO_API_KEY_ROOMS` | `RESEND_API_KEY_ROOMS` |
| `transactional_security` | Security & Access (password reset, alerts, credential changes) | `EMAIL_PROFILE_SECURITY_BINDING` (`security`) | `EMAIL_PROFILE_SECURITY_SENDER` | `BREVO_API_KEY_SECURITY` | `RESEND_API_KEY_SECURITY` |
| `transactional_system` | Platform Operations (outages, maintenance, restoration) | `EMAIL_PROFILE_SYSTEM_BINDING` (`system`) | `EMAIL_PROFILE_SYSTEM_SENDER` | `BREVO_API_KEY_SYSTEM` | `RESEND_API_KEY_SYSTEM` |

- Set `EMAIL_BINDING_<BINDING_UPPER>_PROVIDER` to `brevo`, `resend`, or `smtp` for each profile (falls back to `EMAIL_PROVIDER`).
- Keep all configured sender addresses distinct (`EMAIL_PROFILE_SENDERS_MUST_BE_UNIQUE`).
- **Shared bindings:** Multiple identities may share the same binding name when they intentionally reuse the same verified provider account/credential; conflicting keys on the same binding are rejected at startup.
- For **Brevo** profiles: each distinct Brevo binding must have a present and unique `BREVO_API_KEY*`; the service fails startup on a missing key or a key reused across different bindings.
- For **Resend** profiles: each `RESEND_API_KEY_*` must be present for any profile routed to `resend` (`POST https://api.resend.com/emails` with `Idempotency-Key`).
- For **SMTP** profiles: **SMTP is a single global pooled transport** (`EMAIL_SMTP_*`) shared across all bindings configured for `smtp` (unlike Brevo and Resend, SMTP does not provide per-binding credential isolation).
- **Identity boundaries:** CoWatch defines eight functional email identities on `cowatch.grkone.in` (using aliases/routing where appropriate rather than separate mailboxes for every address):
  - **Outbound transactional profiles (4):** `accounts@cowatch.grkone.in` (`transactional_default`), `rooms@cowatch.grkone.in` (`transactional_invitation`), `security@cowatch.grkone.in` (`transactional_security`), and `system@cowatch.grkone.in` (`transactional_system`).
  - **Reserved outbound automated identity (1):** `noreply@cowatch.grkone.in` (`outboundCapable: true`, `inboundCapable: false`) is pre-configured and provider-validated as infrastructure for future automated workflows; no active outbox job currently routes to it.
  - **Inbound-only identities (3):** `support@cowatch.grkone.in`, `feedback@cowatch.grkone.in`, and `report@cowatch.grkone.in` (`outboundCapable: false`, `inboundCapable: true`)—these do not require outbound provider credentials.

The service validates credential presence and profile isolation at startup. It does not prove that a key is valid with the provider or that a sender is verified; confirm those in each provider account and send a controlled delivery test before production traffic.

## Provider Webhooks (on CoWatch Server)

Provider delivery webhooks are handled by the CoWatch API server (`server/notifications/webhooks/`), which updates `email_outbox` delivery state and auto-suppresses bounced/complained recipients:

### Brevo (`POST /internal/webhooks/email/brevo`)
- **Auth:** `Token` (Bearer `Authorization` header), `x-brevo-webhook-token`, `x-webhook-token`, or `?token=` query parameter.
- **Secrets (server env):** Single/comma-separated `BREVO_WEBHOOK_SECRET`, or per-profile `BREVO_WEBHOOK_SECRET_DEFAULT`, `BREVO_WEBHOOK_SECRET_SECURITY`, `BREVO_WEBHOOK_SECRET_SUPPORT`, `BREVO_WEBHOOK_SECRET_ROOMS`, `BREVO_WEBHOOK_SECRET_SYSTEM`.
- **Events (Transactional email):** `delivered`, `deferred`, `hard_bounce`, `soft_bounce`, `blocked`, `invalid_email`, `spam` (`complaint`).

### Resend (`POST /internal/webhooks/email/resend`)
- **Auth:** Svix signature verification (`svix-id`, `svix-timestamp`, `svix-signature` with 300s replay tolerance).
- **Secrets (server env):** Single/comma-separated `RESEND_WEBHOOK_SECRET`, or per-profile `RESEND_WEBHOOK_SECRET_DEFAULT`, `RESEND_WEBHOOK_SECRET_SECURITY`, `RESEND_WEBHOOK_SECRET_SUPPORT`, `RESEND_WEBHOOK_SECRET_ROOMS`, `RESEND_WEBHOOK_SECRET_SYSTEM` (each Resend account generates its own `whsec_...` signing secret).
- **Events:** `email.delivered`, `email.delivery_delayed`, `email.bounced`, `email.complained`.

## Deployment

Deploy this folder as the service root on a separate machine or hosting service. Install its dependencies from this folder and run `npm start`. Configure the environment variables in the deployment platform; do not commit `.env`. The `templates.ts` registry and the fixed-template security endpoint are project-specific extension points; adapt them for another host application while keeping the delivery engine and provider policy isolated.

The CoWatch server must deploy the matching internal API before the remote worker is enabled. The worker leaves pending jobs in CoWatch's outbox whenever the API is unavailable.
