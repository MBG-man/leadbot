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

## Configuration and security

`DATABASE_URL` is required and must use PostgreSQL. `PORT` defaults to 3000. `NODE_ENV` accepts `development`, `test`, or `production`. `CORS_ORIGINS` is a comma-separated exact origin allowlist. Requests without an Origin header (for example, server-to-server clients) are allowed. Helmet, JSON size limits, per-process rate limits, Zod validation, request IDs, centralized safe errors, and graceful pool shutdown are enabled.

The company registration route is public and rate-limited. Before public production signup, add an onboarding approval or abuse control. The API key is a machine credential for a company, not an end-user identity system; protect it as a secret and use a separate authenticated frontend backend.
