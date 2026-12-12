

# Secure backend rebuild

This version preserves the existing Neon tables and records. It does not drop or recreate your database.

## What changes

- Keeps the existing companies, customers, leads, and follow_ups tables.
- Adds company API-key columns using an additive migration.
- Protects customer, lead, and follow-up routes with a company API key.
- Derives the company/tenant ID from the verified key, not from a caller-controlled ID.
- Keeps the existing route paths and core request/response structure.
- Adds validation, security headers, CORS allowlisting, rate limiting, request IDs, and centralized error handling.
- Adds follow-up listing and status updates.

## 1. Back up first

In Neon, create a database branch or backup before applying a migration. Do not run the original `001_initial_schema.sql` again on the existing database.

## 2. Replace the backend files

Copy the contents of this rebuild into your existing `leadbot` project, replacing files with matching paths and adding the new files. Do not delete `.env`.

If you use the ZIP, extract it and copy its contents into the existing project folder. Confirm your existing `.env` remains in the project root.

## 3. Install packages

From Git Bash, in the project root:

```bash
npm install
```

## 4. Check environment

Your existing `.env` must contain `DATABASE_URL` with the current Neon connection string. Do not paste it into chat or commit it to GitHub.

Use Neon Dashboard > Connect to confirm the hostname is current. Prefer a Neon connection string with `sslmode=require`.

Copy `.env.example` to `.env` only if you do not already have a working `.env`:

```bash
cp .env.example .env
```

Then edit `.env` locally and enter the real connection string.

## 5. Apply the additive migration

Open Neon SQL Editor and run the complete contents of:

`database/migrations/002_company_api_keys.sql`

This only adds two columns and an index. It does not delete or modify existing lead/customer records.

## 6. Issue a key for the existing CoolAir company

After the migration succeeds, run:

```bash
npm run issue-key -- 0b54a949-1aa0-4e33-a5f4-156bb20e8991
```

Copy the printed API key into a safe place. It is displayed only once. Do not put it in GitHub, a frontend bundle, or a public website.

This operation replaces any previous API key for that company. Existing database records remain untouched.

## 7. Start the server

```bash
npm run check
npm run dev
```

In a second Git Bash terminal, test:

```bash
curl http://localhost:3000/api/health
```

Then:

```bash
curl http://localhost:3000/api/health/db
```

## 8. Test existing lead retrieval

Replace `PASTE_COMPANY_API_KEY` with the key from step 6:

```bash
curl "http://localhost:3000/api/leads/3b959f63-18b4-4106-9194-1b9ec360c29d" 
  -H "Authorization: Bearer PASTE_COMPANY_API_KEY"

```

The company ID is no longer required in the URL. The API determines it from the verified key.

## 9. Test lead status update

```bash
curl -X PATCH http://localhost:3000/api/leads/3b959f63-18b4-4106-9194-1b9ec360c29d/status \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer PASTE_COMPANY_API_KEY" \
  -d '{"status":"contacted"}'
```

## 10. Test creating a customer

```bash
curl -X POST http://localhost:3000/api/customers \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer PASTE_COMPANY_API_KEY" \
  -d '{"name":"Jane Doe","email":"jane@example.com","phone":"+15551234567"}'
```

The authenticated company ID is added by the server. You no longer need to send `company_id`.

## 11. Test creating a lead

Use the customer ID returned by the previous customer request:

```bash
curl -X POST http://localhost:3000/api/leads \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer PASTE_COMPANY_API_KEY" \
  -d '{"customer_id":"PASTE_CUSTOMER_UUID","source":"website","service_type":"AC Repair","description":"My AC is blowing warm air.","urgency":"standard"}'
```

## Important security notes

- Never expose a company API key in browser JavaScript. A future frontend must call a backend that authenticates users, or use short-lived user tokens.
- The company registration endpoint is public and rate-limited, but before public launch it should also have email verification, abuse protection, and an onboarding/approval process.
- This is a safer development baseline, not a completed production security review. Before launch, add user accounts, role-based access, key rotation/revocation UI, audit logging, backups, monitoring, and automated security tests.
- Do not share `.env`, API keys, database passwords, or customer data in chat.
