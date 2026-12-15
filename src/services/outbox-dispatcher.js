import { randomUUID } from "node:crypto";
import { pool } from "../config/db.js";
import { env } from "../config/env.js";

const MAX_ATTEMPTS = env.OUTBOX_MAX_ATTEMPTS;
const POLL_INTERVAL_MS = env.OUTBOX_POLL_INTERVAL_MS;
const REQUEST_TIMEOUT_MS = env.OUTBOX_REQUEST_TIMEOUT_MS;
const LEASE_MS = Math.max(env.OUTBOX_LEASE_MS, REQUEST_TIMEOUT_MS + 5000);
const SHUTDOWN_TIMEOUT_MS = env.OUTBOX_SHUTDOWN_TIMEOUT_MS;

export function retryDelay(attempt) { return Math.min(60 * 60 * 1000, 1000 * 2 ** Math.max(0, attempt - 1)); }

export async function dispatchOutboxBatch({ fetchImpl = fetch, workerId = randomUUID(), signal, database = pool } = {}) {
  const client = await database.connect();
  let event;
  try {
    await client.query("BEGIN");
    const result = await client.query(`WITH exhausted AS (
      UPDATE webhook_event_outbox
      SET status = 'failed', locked_by = NULL, locked_until = NULL,
          next_attempt_at = NOW(),
          last_error = COALESCE(last_error, 'Processing lease expired after maximum attempts')
      WHERE status = 'processing' AND locked_until <= NOW()
        AND attempt_count >= $3
      RETURNING event_id
    ), candidate AS (
      SELECT event_id FROM webhook_event_outbox
      WHERE next_attempt_at <= NOW()
        AND attempt_count < $3
        AND (status = 'pending' OR (status = 'processing' AND locked_until <= NOW()))
      ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1
    )
    UPDATE webhook_event_outbox AS e
    SET status = 'processing', locked_by = $1,
        locked_until = NOW() + ($2 * INTERVAL '1 millisecond'),
        next_attempt_at = NOW() + ($2 * INTERVAL '1 millisecond'),
        attempt_count = e.attempt_count + 1
    FROM candidate WHERE e.event_id = candidate.event_id
    RETURNING e.event_id, e.payload, e.attempt_count`, [workerId, LEASE_MS, MAX_ATTEMPTS]);
    if (!result.rowCount) { await client.query("COMMIT"); return false; }
    event = result.rows[0];
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK").catch(() => {}); throw error; }
  finally { client.release(); }

  let errorMessage;
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal) { if (signal.aborted) controller.abort(); else signal.addEventListener("abort", abort, { once: true }); }
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetchImpl(env.N8N_WEBHOOK_URL, {
      method: "POST",
      headers: { "content-type": "application/json", "X-HVAC-Webhook-Secret": env.N8N_WEBHOOK_SECRET },
      body: JSON.stringify(event.payload), signal: controller.signal
    });
    if (!response.ok) errorMessage = `Webhook returned HTTP ${response.status}`;
  } catch (error) { errorMessage = error.name === "AbortError" ? "Webhook request timed out or was aborted" : "Webhook request failed"; }
  finally { clearTimeout(timeout); signal?.removeEventListener("abort", abort); }

  if (!errorMessage) {
    await database.query(`UPDATE webhook_event_outbox
      SET status = 'delivered', delivered_at = NOW(), last_error = NULL,
          locked_by = NULL, locked_until = NULL, next_attempt_at = NOW()
      WHERE event_id = $1 AND locked_by = $2 AND status = 'processing'`, [event.event_id, workerId]);
  } else {
    const status = event.attempt_count >= MAX_ATTEMPTS ? "failed" : "pending";
    await database.query(`UPDATE webhook_event_outbox
      SET status = $2,
          next_attempt_at = CASE WHEN $2 = 'pending' THEN NOW() + ($3 * INTERVAL '1 millisecond') ELSE NOW() END,
          last_error = $4, locked_by = NULL, locked_until = NULL
      WHERE event_id = $1 AND locked_by = $5 AND status = 'processing'`,
      [event.event_id, status, retryDelay(event.attempt_count), errorMessage, workerId]);
  }
  return true;
}

export function startOutboxDispatcher() {
  if (!env.N8N_WEBHOOK_URL || !env.N8N_WEBHOOK_SECRET) {
    console.warn("Outbox dispatcher disabled: N8N_WEBHOOK_URL and N8N_WEBHOOK_SECRET are not configured");
    return async () => {};
  }
  const workerId = randomUUID();
  const shutdownController = new AbortController();
  let stopped = false;
  let active = null;
  let sleepTimer = null;
  let resolveSleep = null;
  let resolveStopped;
  const stoppedPromise = new Promise((resolve) => { resolveStopped = resolve; });
  const run = async () => {
    while (!stopped) {
      active = dispatchOutboxBatch({ workerId, signal: shutdownController.signal });
      try { if (!(await active) && !stopped) await new Promise((resolve) => {
        resolveSleep = resolve;
        sleepTimer = setTimeout(() => { sleepTimer = null; resolveSleep = null; resolve(); }, POLL_INTERVAL_MS);
      }); }
      catch (error) { if (!stopped) { console.error("Outbox dispatcher error:", error.code || error.message); await new Promise((resolve) => {
        resolveSleep = resolve;
        sleepTimer = setTimeout(() => { sleepTimer = null; resolveSleep = null; resolve(); }, POLL_INTERVAL_MS);
      }); } }
      finally { active = null; }
    }
    resolveStopped();
  };
  run();
  let shutdownPromise;
  return async () => {
    if (shutdownPromise) return shutdownPromise;
    stopped = true;
    if (sleepTimer) { clearTimeout(sleepTimer); sleepTimer = null; resolveSleep?.(); resolveSleep = null; }
    shutdownPromise = (async () => {
      let deadlineTimer;
      const deadline = Symbol("shutdown deadline");
      try {
        const result = await Promise.race([
          stoppedPromise,
          new Promise((resolve) => { deadlineTimer = setTimeout(() => { shutdownController.abort(); resolve(deadline); }, SHUTDOWN_TIMEOUT_MS); })
        ]);
        if (result === deadline) await stoppedPromise;
      } finally { if (deadlineTimer) clearTimeout(deadlineTimer); }
    })();
    return shutdownPromise;
  };
}
