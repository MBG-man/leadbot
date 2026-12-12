import test, { after, afterEach, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import app from "../src/app.js";
import { pool } from "../src/config/db.js";

const companyId = "11111111-1111-4111-8111-111111111111";
const otherCompanyId = "22222222-2222-4222-8222-222222222222";
const customerId = "33333333-3333-4333-8333-333333333333";
const leadId = "44444444-4444-4444-8444-444444444444";
const followUpId = "55555555-5555-4555-8555-555555555555";
const apiKey = `hvac_live_${"a".repeat(64)}`;
const apiKeyHash = createHash("sha256").update(apiKey).digest("hex");
let server;
let baseUrl;

beforeEach(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

afterEach(async () => {
  mock.restoreAll();
  if (server?.listening) {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

after(async () => pool.end());

async function request(path, options = {}) {
  return fetch(`${baseUrl}${path}`, options);
}

function authHeaders() {
  return { authorization: `Bearer ${apiKey}` };
}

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
