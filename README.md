# Leadbot API

Multi-tenant Express API for HVAC company registration, customers, leads, and follow-ups. PostgreSQL access uses a bounded `pg` pool and parameterized queries. Tenant identity comes only from a company API key; every tenant data query is scoped to that identity.

## Local setup

Requirements: Node.js 20 or newer and an existing PostgreSQL database. Copy `.env.example` to `.env` only if `.env` does not already exist, then set `DATABASE_URL` locally. Never commit or share `.env`.

```sh
npm install
npm run check
npm test
npm run dev
```

The backend tests use Node's test runner and mock every database query. They do not connect to or mutate Neon. `GET /api/health` is a process health check; `GET /api/health/db` runs a read-only `SELECT 1`.

## Database migrations

`database/migrations/001_initial_schema.sql` documents the original schema. Do not rerun it against an existing database. `002_company_api_keys.sql` is additive: it adds nullable API-key hash and prefix columns and a partial unique index. It does not alter customer, company, lead, or follow-up records.

The API requires migration 002 before company-key authentication can work against a database created from the original schema. Review and back up the database first. Apply the SQL manually in the Neon SQL Editor only after explicitly approving that real database change. This repository does not automatically run migrations at startup, and no migration has been run as part of local development or tests.

`003_public_lead_intake.sql` adds a separate hashed public intake token and website-origin allowlist to companies, plus optional JSON metadata on leads. It is additive and preserves existing records. Review and explicitly approve it before applying to Neon; the API and token issuance command require it.

## API key issuance and rotation

New company registration (`POST /api/companies`) returns a 256-bit random key once. The database stores only its SHA-256 hash and a display prefix. Store the returned key in a server-side secret manager; never put it in browser code or logs.

After migration 002, issue or rotate a key for an existing company with:

```sh
npm run issue-key -- COMPANY_UUID
```

The command replaces the current hash, immediately revoking the old key, and prints the new key once. Verify the company UUID before running it; it writes to the configured database. Revocation without replacement can be performed by setting `api_key_hash` and `api_key_prefix` to `NULL` for that company in an explicitly approved database operation. There is currently one active key slot per company, so rotation has a brief cutover and does not support overlapping keys.

## API

All successful responses are JSON. Protected endpoints require `Authorization: Bearer <company-api-key>`. A supplied `company_id` is never used to choose a tenant; a mismatched value is rejected. Errors include a request ID, and internal database details are not returned.

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| GET | `/` | No | Service identity |
| GET | `/api/health` | No | Process health |
| GET | `/api/health/db` | No | Read-only database connectivity check |
| POST | `/api/companies` | No | Register company; returns key once |
| POST | `/api/public/leads` | Public intake token + allowed website Origin | Accept a website enquiry |
| POST | `/api/customers` | Company key | Create a customer (`name`, plus `email` or `phone`) |
| GET | `/api/leads` | Company key | List up to 500 tenant leads |
| GET | `/api/leads/:id` | Company key | Read a tenant lead |
| POST | `/api/leads` | Company key | Create lead (`customer_id`; optional source, service_type, description, urgency) |
| PATCH | `/api/leads/:id/status` | Company key | Set lead status |
| GET | `/api/follow-ups?status=pending` | Company key | List up to 500 follow-ups; status filter optional |
| POST | `/api/follow-ups` | Company key | Create follow-up (`lead_id`, ISO `due_at`, optional notes) |
| PATCH | `/api/follow-ups/:id/status` | Company key | Set follow-up status |

Company payload: `{ "name": "Example HVAC", "email": "owner@example.com", "phone": "+15551234567" }` (email and phone are optional).

Customer payload: `{ "name": "Jane Doe", "email": "jane@example.com", "phone": "+15551234567" }` (at least one contact method is required).

Lead statuses: `new`, `contacted`, `qualified`, `booked`, `closed_won`, `closed_lost`. Urgency: `unknown`, `standard`, `urgent`.

Follow-up statuses: `pending`, `completed`, `cancelled`. The lead and customer foreign keys are company scoped in the original schema.

### Public website lead intake

Public intake uses a separate high-entropy token. It is not a company API key and grants no read or management access. The token is stored as a SHA-256 hash and is accepted only with an `Origin` that exactly matches that company's configured website origins. The endpoint also has a per-IP rate limit, strict Zod validation, a hidden honeypot field, a 20 KB request limit, and safe error responses. Use HTTPS in production.

After migration 003 is approved and applied, issue a token for a company and its website origins:

```sh
npm run issue-intake-token -- COMPANY_UUID https://www.example.com,https://example.com
```

This updates that company's intake token and origin list and prints the token once. Running it again replaces the old token. Treat the token as public configuration: a visitor can inspect it in browser code, so it only identifies the intake destination and must never be a company API key. To rotate or disable intake, issue a new token or clear the token hash and origins through an explicitly approved database operation.

Example request from a website form (replace the token placeholder with the issued public intake token):

```http
POST /api/public/leads HTTP/1.1
Host: api.example.com
Origin: https://www.example.com
Content-Type: application/json

{
  "intake_token": "<PUBLIC_INTAKE_TOKEN>",
  "customer_name": "Jane Doe",
  "customer_email": "jane@example.com",
  "customer_phone": "+1 415 555 0100",
  "service_type": "AC repair",
  "description": "The unit is blowing warm air",
  "urgency": "urgent",
  "source": "website-form",
  "metadata": { "page": "/services/ac-repair" },
  "website": ""
}
```

Successful response (`201`):

```json
{
  "success": true,
  "message": "Enquiry received",
  "lead": { "id": "<LEAD_UUID>", "created_at": "<TIMESTAMP>" }
}
```

Add the token to the website form's public configuration and submit the fields above to the API. Include an empty, visually hidden `website` input as the honeypot; if a bot fills it, the API returns an accepted response without saving a record. The private company API key must remain only on the business's trusted server. The token's allowed Origin is a browser restriction, not strong authentication against scripts that can forge headers. Anyone who can inspect the public website can recover its token and submit requests directly, so use an upstream WAF/CAPTCHA or equivalent challenge for production abuse control. Rate limiting uses Express's resolved client IP; configure `TRUST_PROXY_HOPS` as described below. The limiter uses in-memory per-process storage, so multi-instance deployments also need a shared rate-limit store or an upstream distributed limiter.

## Configuration and security

`DATABASE_URL` is required and must use PostgreSQL. `PORT` defaults to 3000. `NODE_ENV` accepts `development`, `test`, or `production`. `CORS_ORIGINS` is a comma-separated exact origin allowlist. `TRUST_PROXY_HOPS` defaults to `0`; set it to the exact trusted proxy hop count only when direct access to the app is blocked and those proxies overwrite forwarded headers. Requests without an Origin header (for example, server-to-server clients) are allowed on other routes. Helmet, JSON size limits, per-process rate limits, Zod validation, request IDs, centralized safe errors, and graceful pool shutdown are enabled.

### n8n transactional outbox

Apply `database/migrations/004_webhook_event_outbox.sql` manually in Neon after review. Configure `N8N_WEBHOOK_URL` and `N8N_WEBHOOK_SECRET` in the server environment; never commit either value. Lead creation inserts the exact n8n event and its outbox row in the same PostgreSQL transaction, so a failed outbox insert rolls back the lead. The background dispatcher claims rows with `FOR UPDATE SKIP LOCKED`, releases the transaction before making the HTTP request, and retries failures with exponential backoff up to `OUTBOX_MAX_ATTEMPTS` (default 8). Delivery is at-least-once; `event_id` is stable across retries and should be used for downstream duplicate protection. Failed rows can be inspected with `SELECT * FROM webhook_event_outbox WHERE status = 'failed' ORDER BY created_at DESC;`.

The company registration route is public and rate-limited. Before public production signup, add an onboarding approval or abuse control. The API key is a machine credential for a company, not an end-user identity system; protect it as a secret and use a separate authenticated frontend backend.
