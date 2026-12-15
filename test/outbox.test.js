import test, { after, afterEach, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { env } from "../src/config/env.js";
import { pool } from "../src/config/db.js";
import { dispatchOutboxBatch, retryDelay, startOutboxDispatcher } from "../src/services/outbox-dispatcher.js";

const eventId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const payload = {
  event_id: eventId,
  event_type: "lead.created",
  occurred_at: "2026-12-15T10:00:00.000Z",
  company: { id: "11111111-1111-4111-8111-111111111111", name: "Example HVAC", notification_email: "owner@example.com" },
  lead: { id: "44444444-4444-4444-8444-444444444444", customer_name: "Jane Doe", customer_email: "jane@example.com", customer_phone: "+123", service_type: "AC Repair", description: "Warm air", urgency: "standard", source: "website" }
};
const original = {
  url: env.N8N_WEBHOOK_URL,
  secret: env.N8N_WEBHOOK_SECRET,
  attempts: env.OUTBOX_MAX_ATTEMPTS,
  poll: env.OUTBOX_POLL_INTERVAL_MS,
  timeout: env.OUTBOX_REQUEST_TIMEOUT_MS
};

beforeEach(() => {
  env.N8N_WEBHOOK_URL = "https://n8n.example.test/webhook/hvac-lead-created";
  env.N8N_WEBHOOK_SECRET = "test-secret";
  env.OUTBOX_MAX_ATTEMPTS = 3;
  env.OUTBOX_POLL_INTERVAL_MS = 10;
  env.OUTBOX_REQUEST_TIMEOUT_MS = 20;
});

afterEach(() => {
  mock.restoreAll();
  Object.assign(env, {
    N8N_WEBHOOK_URL: original.url,
    N8N_WEBHOOK_SECRET: original.secret,
    OUTBOX_MAX_ATTEMPTS: original.attempts,
    OUTBOX_POLL_INTERVAL_MS: original.poll,
    OUTBOX_REQUEST_TIMEOUT_MS: original.timeout
  });
});

after(async () => pool.end());

function mockClaim({ attemptCount = 0, eventPayload = payload } = {}) {
  const queries = [];
  const client = {
    async query(sql, values) {
      queries.push({ sql, values });
      if (sql.includes("SELECT event_id")) return { rowCount: 1, rows: [{ event_id: eventId, payload: eventPayload, attempt_count: attemptCount }] };
      return { rowCount: 1, rows: [] };
    },
    release() {}
  };
  mock.method(pool, "connect", async () => client);
  const updates = [];
  mock.method(pool, "query", async (sql, values) => { updates.push({ sql, values }); return { rowCount: 1, rows: [] }; });
  return { queries, updates };
}

test("dispatcher claims a pending event, sends exact payload and marks it delivered", async () => {
  const { queries, updates } = mockClaim();
  let request;
  mock.method(globalThis, "fetch", async (url, options) => { request = { url, options }; return { ok: true, status: 200 }; });

  assert.equal(await dispatchOutboxBatch(), true);
  assert.match(queries.find((q) => q.sql.includes("FOR UPDATE SKIP LOCKED")).sql, /FOR UPDATE SKIP LOCKED/);
  assert.equal(request.url, env.N8N_WEBHOOK_URL);
  assert.equal(request.options.headers["X-HVAC-Webhook-Secret"], env.N8N_WEBHOOK_SECRET);
  assert.deepEqual(JSON.parse(request.options.body), payload);
  assert.match(updates.at(-1).sql, /status = 'delivered'/);
  assert.equal(updates.at(-1).values[0], eventId);
});

test("retry delay uses exponential backoff and caps at one hour", () => {
  assert.deepEqual([retryDelay(1), retryDelay(2), retryDelay(3), retryDelay(20)], [1000, 2000, 4000, 3600000]);
});

test("HTTP and network failures increment attempts and schedule retries", async () => {
  const { updates } = mockClaim({ attemptCount: 0 });
  mock.method(globalThis, "fetch", async () => ({ ok: false, status: 503 }));
  await dispatchOutboxBatch();
  assert.match(updates.at(-1).sql, /status = \$2/);
  assert.equal(updates.at(-1).values[1], "pending");
  assert.equal(updates.at(-1).values[2], 1000);
  assert.match(updates.at(-1).values[3], /HTTP 503/);

  mock.restoreAll();
  const second = mockClaim({ attemptCount: 8 });
  mock.method(globalThis, "fetch", async () => { throw new Error("network down"); });
  await dispatchOutboxBatch();
  assert.equal(second.updates.at(-1).values[1], "failed");
  assert.match(second.updates.at(-1).values[3], /Webhook request failed/);
});

test("timeouts are recorded as retryable failures", async () => {
  const { updates } = mockClaim();
  mock.method(globalThis, "fetch", async () => { const error = new Error(); error.name = "AbortError"; throw error; });
  await dispatchOutboxBatch();
  assert.match(updates.at(-1).values[3], /timed out/);
});

test("processing rows are recoverable and workers use row locking", async () => {
  const { queries } = mockClaim({ attemptCount: 1 });
  mock.method(globalThis, "fetch", async () => ({ ok: true, status: 200 }));
  await dispatchOutboxBatch();
  assert.match(queries.find((q) => q.sql.includes("SELECT event_id")).sql, /status = 'pending'.*status = 'processing'/s);
  assert.match(queries.find((q) => q.sql.includes("SELECT event_id")).sql, /SKIP LOCKED/);
});

test("missing n8n configuration disables dispatcher without throwing", () => {
  env.N8N_WEBHOOK_URL = undefined;
  env.N8N_WEBHOOK_SECRET = undefined;
  assert.doesNotThrow(() => startOutboxDispatcher()());
});
