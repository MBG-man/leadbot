import test, { after, afterEach, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { generatePublicIntakeToken, hashPublicIntakeToken } from "../src/utils/public-intake-token.js";
import app from "../src/app.js";
import { pool } from "../src/config/db.js";

const companyId = "11111111-1111-4111-8111-111111111111";
const otherCompanyId = "22222222-2222-4222-8222-222222222222";
const customerId = "33333333-3333-4333-8333-333333333333";
const leadId = "44444444-4444-4444-8444-444444444444";
const followUpId = "55555555-5555-4555-8555-555555555555";
const apiKey = `hvac_live_${"a".repeat(64)}`;
const apiKeyHash = createHash("sha256").update(apiKey).digest("hex");
const intakeToken = `hvac_intake_${"b".repeat(64)}`;
const intakeTokenHash = hashPublicIntakeToken(intakeToken);
const websiteOrigin = "https://www.example.com";
let server;
let baseUrl;
let testClientIp;
let trustProxySetting;
let clientIpCounter = 20;

beforeEach(async () => {
  trustProxySetting = app.get("trust proxy");
  app.set("trust proxy", 1);
  testClientIp = `198.51.100.${clientIpCounter++}`;
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

afterEach(async () => {
  mock.restoreAll();
  if (server?.listening) {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
  app.set("trust proxy", trustProxySetting);
});

after(async () => pool.end());

async function request(path, options = {}) {
  return fetch(`${baseUrl}${path}`, options);
}

function authHeaders() {
  return { authorization: `Bearer ${apiKey}` };
}

function publicLead(payload = {}) {
  return request("/api/public/leads", {
    method: "POST",
    headers: { "content-type": "application/json", origin: websiteOrigin, "x-forwarded-for": testClientIp },
    body: JSON.stringify({
      intake_token: intakeToken,
      customer_name: "Jane Doe",
      customer_email: "Jane@example.com",
      customer_phone: "+1 (415) 555-0100",
      service_type: "AC repair",
      description: "The unit is blowing warm air",
      urgency: "urgent",
      ...payload
    })
  });
}

function mockIntakeClient({ matchedCustomerId = null, companyRows = [{ id: companyId, name: "Example HVAC", email: "owner@example.com" }] } = {}) {
  const calls = [];
  const client = {
    async query(sql, values) {
      calls.push({ sql, values });
      if (sql.includes("FROM companies")) return { rowCount: companyRows.length, rows: companyRows };
      if (sql.includes("FROM customers")) return { rowCount: matchedCustomerId ? 1 : 0, rows: matchedCustomerId ? [{ id: matchedCustomerId }] : [] };
      if (sql.includes("INSERT INTO customers")) return { rowCount: 1, rows: [{ id: customerId }] };
      if (sql.includes("INSERT INTO leads")) return { rowCount: 1, rows: [{ id: leadId, created_at: "2026-12-13T10:00:00Z" }] };
      return { rowCount: null, rows: [] };
    },
    release() {}
  };
  mock.method(pool, "connect", async () => client);
  return calls;
}

test("public intake tokens have high entropy and hashing never returns the raw token", () => {
  const first = generatePublicIntakeToken();
  const second = generatePublicIntakeToken();
  assert.match(first.token, /^hvac_intake_[a-f0-9]{64}$/);
  assert.match(first.hash, /^[a-f0-9]{64}$/);
  assert.equal(first.hash, hashPublicIntakeToken(first.token));
  assert.notEqual(first.token, first.hash);
  assert.notEqual(first.token, second.token);
});

test("health endpoints do not require authentication and check the database", async () => {
  const query = mock.method(pool, "query", async () => ({ rowCount: 1, rows: [{ "?column?": 1 }] }));
  const health = await request("/api/health");
  assert.equal(health.status, 200);
  assert.equal((await health.json()).status, "healthy");
  assert.ok(health.headers.get("x-request-id"));
  assert.ok(health.headers.get("content-security-policy"));

  const dbHealth = await request("/api/health/db");
  assert.equal(dbHealth.status, 200);
  assert.equal(query.mock.callCount(), 1);
});

test("database health failure is handled without leaking driver messages", async () => {
  mock.method(pool, "query", async () => { throw Object.assign(new Error("secret-host-password"), { code: "XX000" }); });
  const response = await request("/api/health/db");
  assert.equal(response.status, 500);
  assert.doesNotMatch(await response.text(), /secret-host-password/);
});

test("company registration validates input and stores only a hashed key", async () => {
  let inserted;
  mock.method(pool, "query", async (sql, values) => {
    inserted = { sql, values };
    return { rowCount: 1, rows: [{ id: companyId, name: values[0], email: values[1], phone: values[2], created_at: new Date(), api_key_prefix: values[4] }] };
  });
  const response = await request("/api/companies", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Example Co", email: "owner@example.com" })
  });
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.match(body.api_key, /^hvac_live_[a-f0-9]{64}$/);
  assert.equal(inserted.values[3], createHash("sha256").update(body.api_key).digest("hex"));
  assert.match(inserted.sql, /\$1, \$2, \$3, \$4, \$5/);
  assert.equal(inserted.values.includes(body.api_key), false);
});

test("invalid keys are rejected before querying and valid keys establish tenant identity", async () => {
  const query = mock.method(pool, "query", async (_sql, values) => ({ rowCount: values[0] === apiKeyHash ? 1 : 0, rows: [{ id: companyId }] }));
  const invalid = await request("/api/leads", { headers: { authorization: "Bearer invalid" } });
  assert.equal(invalid.status, 401);
  assert.equal(query.mock.callCount(), 0);

  const valid = await request("/api/leads", { headers: authHeaders() });
  assert.equal(valid.status, 200);
  assert.equal(query.mock.calls[0].arguments[1][0], apiKeyHash);
  assert.match(query.mock.calls[1].arguments[0], /WHERE l\.company_id = \$1/);
  assert.equal(query.mock.calls[1].arguments[1][0], companyId);
});

test("client supplied tenant IDs cannot override the authenticated company", async () => {
  mock.method(pool, "query", async () => ({ rowCount: 1, rows: [{ id: companyId }] }));
  const response = await request("/api/customers", {
    method: "POST", headers: { ...authHeaders(), "content-type": "application/json" },
    body: JSON.stringify({ company_id: otherCompanyId, name: "Person", email: "p@example.com" })
  });
  assert.equal(response.status, 403);
});

test("customer creation uses authenticated tenant ID and validates body", async () => {
  const query = mock.method(pool, "query", async (sql, values) => {
    if (sql.includes("FROM companies")) return { rowCount: 1, rows: [{ id: companyId }] };
    return { rowCount: 1, rows: [{ id: customerId, company_id: values[0], name: values[1] }] };
  });
  const bad = await request("/api/customers", { method: "POST", headers: { ...authHeaders(), "content-type": "application/json" }, body: JSON.stringify({ name: "" }) });
  assert.equal(bad.status, 400);
  const good = await request("/api/customers", { method: "POST", headers: { ...authHeaders(), "content-type": "application/json" }, body: JSON.stringify({ name: "Person", phone: "123" }) });
  assert.equal(good.status, 201);
  assert.equal(query.mock.calls.at(-1).arguments[1][0], companyId);
});

test("lead creation, retrieval, listing and status updates stay tenant scoped", async () => {
  const query = mock.method(pool, "query", async (sql, values) => {
    if (sql.includes("FROM companies")) return { rowCount: 1, rows: [{ id: companyId }] };
    if (sql.includes("INSERT INTO leads")) return { rowCount: 1, rows: [{ id: leadId, company_id: values[0], customer_id: values[1] }] };
    if (sql.includes("UPDATE leads")) return { rowCount: 1, rows: [{ id: leadId, company_id: values[2], status: values[0] }] };
    if (sql.includes("WHERE l.id = $1")) return { rowCount: values[1] === companyId ? 1 : 0, rows: [{ id: leadId, company_id: companyId }] };
    return { rowCount: 1, rows: [{ id: leadId, company_id: values[0] }] };
  });
  mock.method(pool, "connect", async () => ({
    async query(sql, values) {
      if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") return { rowCount: null, rows: [] };
      if (sql.includes("FROM companies")) return { rowCount: 1, rows: [{ id: companyId, name: "Example HVAC", email: "owner@example.com" }] };
      if (sql.includes("FROM customers")) return { rowCount: 1, rows: [{ id: customerId, name: "Person", email: "p@example.com", phone: null }] };
      if (sql.includes("INSERT INTO leads")) return { rowCount: 1, rows: [{ id: leadId, company_id: companyId, customer_id: customerId, source: "website", urgency: "unknown", created_at: new Date().toISOString() }] };
      return { rowCount: 1, rows: [] };
    },
    release() {}
  }));
  const headers = { ...authHeaders(), "content-type": "application/json" };
  const created = await request("/api/leads", { method: "POST", headers, body: JSON.stringify({ customer_id: customerId }) });
  assert.equal(created.status, 201);
  assert.equal((await request("/api/leads")).status, 401);
  assert.equal((await request(`/api/leads/${leadId}`, { headers: authHeaders() })).status, 200);
  const status = await request(`/api/leads/${leadId}/status`, { method: "PATCH", headers, body: JSON.stringify({ status: "contacted" }) });
  assert.equal(status.status, 200);
  assert.equal(query.mock.calls.filter((call) => call.arguments[0].includes("UPDATE leads"))[0].arguments[1][2], companyId);
});

test("follow-up creation, listing, status updates and validation", async () => {
  const query = mock.method(pool, "query", async (sql, values) => {
    if (sql.includes("FROM companies")) return { rowCount: 1, rows: [{ id: companyId }] };
    if (sql.includes("INSERT INTO follow_ups")) return { rowCount: 1, rows: [{ id: followUpId, company_id: values[0], lead_id: values[1] }] };
    if (sql.includes("UPDATE follow_ups")) return { rowCount: 1, rows: [{ id: followUpId, company_id: values[2], status: values[0] }] };
    return { rowCount: 1, rows: [{ id: followUpId, company_id: companyId }] };
  });
  const headers = { ...authHeaders(), "content-type": "application/json" };
  const invalid = await request("/api/follow-ups", { method: "POST", headers, body: JSON.stringify({ lead_id: "bad", due_at: "soon" }) });
  assert.equal(invalid.status, 400);
  const created = await request("/api/follow-ups", { method: "POST", headers, body: JSON.stringify({ lead_id: leadId, due_at: "2027-01-01T10:00:00Z" }) });
  assert.equal(created.status, 201);
  assert.equal((await request("/api/follow-ups?status=pending", { headers: authHeaders() })).status, 200);
  const status = await request(`/api/follow-ups/${followUpId}/status`, { method: "PATCH", headers, body: JSON.stringify({ status: "completed" }) });
  assert.equal(status.status, 200);
  assert.equal(query.mock.calls.filter((call) => call.arguments[0].includes("UPDATE follow_ups"))[0].arguments[1][2], companyId);
});

test("malformed JSON and unknown routes return safe client errors", async () => {
  const malformed = await request("/api/companies", { method: "POST", headers: { "content-type": "application/json" }, body: "{" });
  assert.equal(malformed.status, 400);
  const missing = await request("/not-a-route");
  assert.equal(missing.status, 404);
  assert.ok((await missing.json()).request_id);
});

test("public website intake creates a tenant customer and lead using only the intake token", async () => {
  const calls = mockIntakeClient();
  const response = await publicLead({ source: "website-form", metadata: { page: "/services/ac-repair", campaign: "summer" } });
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.success, true);
  assert.equal(body.lead.id, leadId);
  assert.doesNotMatch(JSON.stringify(body), /hvac_(?:live|intake)_/);

  const companyLookup = calls.find((call) => call.sql.includes("FROM companies"));
  assert.deepEqual(companyLookup.values, [intakeTokenHash, websiteOrigin]);
  assert.equal(companyLookup.values.includes(intakeToken), false);
  assert.match(companyLookup.sql, /public_intake_token_hash = \$1/);
  assert.match(companyLookup.sql, /\$2 = ANY\(public_intake_origins\)/);
  assert.equal(calls.some((call) => call.sql.includes("INSERT INTO customers")), true);
  const leadInsert = calls.find((call) => call.sql.includes("INSERT INTO leads"));
  assert.equal(leadInsert.values[0], companyId);
  assert.equal(leadInsert.values[1], customerId);
  assert.equal(leadInsert.values[2], "website-form");
  assert.deepEqual(JSON.parse(leadInsert.values[6]), { page: "/services/ac-repair", campaign: "summer" });
  const outboxInsert = calls.find((call) => call.sql.includes("INSERT INTO webhook_event_outbox"));
  assert.ok(outboxInsert);
  const event = JSON.parse(outboxInsert.values[3]);
  assert.equal(event.event_type, "lead.created");
  assert.equal(event.lead.id, leadId);
  assert.equal(event.company.notification_email, "owner@example.com");
  assert.equal(calls.some((call) => call.sql.includes("company_id = $1") && call.sql.includes("FROM customers")), true);
  const contactLocks = calls.filter((call) => call.sql.includes("pg_advisory_xact_lock"));
  assert.ok(contactLocks.some((call) => call.values[0] === `${companyId}:+14155550100`));
});

test("public intake reuses a matching customer within the resolved tenant", async () => {
  const calls = mockIntakeClient({ matchedCustomerId: customerId });
  const response = await publicLead();
  assert.equal(response.status, 201);
  assert.equal(calls.some((call) => call.sql.includes("INSERT INTO customers")), false);
  const leadInsert = calls.find((call) => call.sql.includes("INSERT INTO leads"));
  assert.equal(leadInsert.values[1], customerId);
  assert.equal(leadInsert.values[0], companyId);
});

test("concurrent matching phone submissions serialize before creating a customer", async () => {
  const customers = [];
  const lockTails = new Map();
  let customerSequence = 0;
  let leadSequence = 0;
  let customerInserts = 0;
  const acquiredKeys = [];

  mock.method(pool, "connect", async () => {
    const releaseLocks = [];
    return {
      async query(sql, values) {
        if (sql === "BEGIN") return { rowCount: null, rows: [] };
        if (sql === "COMMIT" || sql === "ROLLBACK") {
          for (const release of releaseLocks.splice(0)) release();
          return { rowCount: null, rows: [] };
        }
        if (sql.includes("FROM companies")) return { rowCount: 1, rows: [{ id: companyId }] };
        if (sql.includes("pg_advisory_xact_lock")) {
          const key = values[0];
          acquiredKeys.push(key);
          const previous = lockTails.get(key) ?? Promise.resolve();
          let unlock;
          const gate = new Promise((resolve) => { unlock = resolve; });
          lockTails.set(key, previous.then(() => gate));
          await previous;
          releaseLocks.push(unlock);
          return { rowCount: null, rows: [] };
        }
        if (sql.includes("FROM customers")) {
          const [tenantId, email, phone] = values;
          const matching = customers.find((customer) => customer.companyId === tenantId && (
            (email && customer.email?.toLowerCase() === email) ||
            (phone && customer.phone.replace(/[^0-9+]/g, "") === phone)
          ));
          return { rowCount: matching ? 1 : 0, rows: matching ? [{ id: matching.id }] : [] };
        }
        if (sql.includes("INSERT INTO customers")) {
          customerInserts += 1;
          const id = `mock-customer-${++customerSequence}`;
          customers.push({ id, companyId: values[0], email: values[2], phone: values[3] });
          return { rowCount: 1, rows: [{ id }] };
        }
        if (sql.includes("INSERT INTO leads")) {
          return { rowCount: 1, rows: [{ id: `mock-lead-${++leadSequence}`, created_at: new Date().toISOString() }] };
        }
        return { rowCount: null, rows: [] };
      },
      release() {}
    };
  });

  const [first, second] = await Promise.all([
    publicLead({ customer_email: "one@example.com", customer_phone: "415/555-0100" }),
    publicLead({ customer_email: "two@example.com", customer_phone: "4155550100" })
  ]);
  assert.equal(first.status, 201);
  assert.equal(second.status, 201);
  assert.equal(customerInserts, 1);
  assert.equal(leadSequence, 2);
  assert.equal(acquiredKeys.filter((key) => key === `${companyId}:4155550100`).length, 2);
});

test("public intake rejects invalid fields and caller-selected company IDs", async () => {
  const connect = mock.method(pool, "connect", async () => { throw new Error("must not connect"); });
  assert.equal((await publicLead({ customer_name: "" })).status, 400);
  assert.equal((await publicLead({ customer_email: "", customer_phone: "" })).status, 400);
  assert.equal((await publicLead({ customer_email: "", customer_phone: "---" })).status, 400);
  assert.equal((await publicLead({ company_id: otherCompanyId })).status, 400);
  assert.equal(connect.mock.callCount(), 0);
});

test("public intake rejects missing, invalid, or other-origin business identification", async () => {
  const connect = mock.method(pool, "connect", async () => { throw new Error("must not connect"); });
  const payload = { intake_token: intakeToken, customer_name: "Jane Doe", customer_phone: "123" };
  const missingOrigin = await request("/api/public/leads", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
  assert.equal(missingOrigin.status, 404);
  assert.equal((await publicLead({ intake_token: "invalid" })).status, 404);
  assert.equal(connect.mock.callCount(), 0);

  for (const origin of ["null", "not an origin", "https://www.example.com/path"]) {
    const rejected = await request("/api/public/leads", {
      method: "POST",
      headers: { "content-type": "application/json", origin, "x-forwarded-for": testClientIp },
      body: JSON.stringify(payload)
    });
    assert.equal(rejected.status, 404);
  }
  assert.equal(connect.mock.callCount(), 0);
  connect.mock.restore();

  mockIntakeClient({ companyRows: [] });
  const rejected = await request("/api/public/leads", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://attacker.example", "x-forwarded-for": testClientIp },
    body: JSON.stringify(payload)
  });
  assert.equal(rejected.status, 404);
});

test("public intake rolls back customer creation when lead insertion fails", async () => {
  const calls = [];
  const client = {
    async query(sql, values) {
      calls.push({ sql, values });
      if (sql.includes("FROM companies")) return { rowCount: 1, rows: [{ id: companyId }] };
      if (sql.includes("FROM customers")) return { rowCount: 0, rows: [] };
      if (sql.includes("INSERT INTO customers")) return { rowCount: 1, rows: [{ id: customerId }] };
      if (sql.includes("INSERT INTO leads")) throw Object.assign(new Error("private db error"), { code: "XX000" });
      return { rowCount: null, rows: [] };
    },
    release() { calls.push({ sql: "RELEASE" }); }
  };
  mock.method(pool, "connect", async () => client);
  const response = await publicLead();
  assert.equal(response.status, 500);
  assert.doesNotMatch(await response.text(), /private db error/);
  assert.equal(calls.some((call) => call.sql === "ROLLBACK"), true);
  assert.equal(calls.some((call) => call.sql === "COMMIT"), false);
  assert.equal(calls.at(-1).sql, "RELEASE");
});

test("public intake rolls back lead when outbox insertion fails", async () => {
  const calls = [];
  const client = {
    async query(sql, values) {
      calls.push({ sql, values });
      if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") return { rowCount: null, rows: [] };
      if (sql.includes("FROM companies")) return { rowCount: 1, rows: [{ id: companyId, name: "Example HVAC", email: "owner@example.com" }] };
      if (sql.includes("FROM customers")) return { rowCount: 0, rows: [] };
      if (sql.includes("INSERT INTO customers")) return { rowCount: 1, rows: [{ id: customerId }] };
      if (sql.includes("INSERT INTO leads")) return { rowCount: 1, rows: [{ id: leadId, source: "website", urgency: "unknown", created_at: new Date().toISOString() }] };
      if (sql.includes("INSERT INTO webhook_event_outbox")) throw Object.assign(new Error("outbox failed"), { code: "XX000" });
      return { rowCount: 1, rows: [] };
    },
    release() {}
  };
  mock.method(pool, "connect", async () => client);
  const response = await publicLead();
  assert.equal(response.status, 500);
  assert.equal(calls.some((call) => call.sql === "ROLLBACK"), true);
  assert.equal(calls.some((call) => call.sql === "COMMIT"), false);
});

test("public intake database failures return a safe error", async () => {
  mock.method(pool, "connect", async () => { throw Object.assign(new Error("private database detail"), { code: "XX000" }); });
  const response = await publicLead();
  assert.equal(response.status, 500);
  assert.doesNotMatch(await response.text(), /private database detail/);
});

test("public intake honeypot suppresses obvious bot submissions", async () => {
  const connect = mock.method(pool, "connect", async () => { throw new Error("honeypot must stop before database"); });
  const response = await publicLead({ website: "https://spam.example" });
  assert.equal(response.status, 202);
  assert.equal(connect.mock.callCount(), 0);
});

test("public intake is rate limited", async () => {
  mock.method(pool, "connect", async () => { throw new Error("not reached after invalid token format"); });
  const oldTrustProxy = app.get("trust proxy");
  app.set("trust proxy", 1);
  try {
    let limitedResponse;
    for (let attempt = 0; attempt < 11; attempt += 1) {
      limitedResponse = await request("/api/public/leads", {
        method: "POST",
        headers: { "content-type": "application/json", origin: websiteOrigin, "x-forwarded-for": "198.51.100.10" },
        body: JSON.stringify({ intake_token: "bad-token", customer_name: "Jane Doe", customer_phone: "123" })
      });
    }
    assert.equal(limitedResponse.status, 429);
    const otherClient = await request("/api/public/leads", {
      method: "POST",
      headers: { "content-type": "application/json", origin: websiteOrigin, "x-forwarded-for": "198.51.100.11" },
      body: JSON.stringify({ intake_token: "bad-token", customer_name: "Jane Doe", customer_phone: "123" })
    });
    assert.equal(otherClient.status, 404);
  } finally {
    app.set("trust proxy", oldTrustProxy);
  }
});
