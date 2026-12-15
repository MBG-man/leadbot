import pg from "pg";
import { AsyncLocalStorage } from "node:async_hooks";
import { env } from "./env.js";

const { Pool } = pg;

const localPool = new Pool({
  connectionString: env.DATABASE_URL,
  // Require TLS and validate the server certificate. Keep sslmode=require in
  // DATABASE_URL; do not disable certificate verification.
  ssl: { rejectUnauthorized: true },
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
  allowExitOnIdle: false
});

const requestDb = new AsyncLocalStorage();

// Routes retain their existing pool.query()/pool.connect() API. In Workers,
// runWithDb supplies a request-scoped Hyperdrive client without sharing it
// between concurrent requests.
export function runWithDb(client, callback) {
  return requestDb.run(client, callback);
}

export const pool = {
  query(...args) { return (requestDb.getStore() ?? localPool).query(...args); },
  connect() { return (requestDb.getStore() ?? localPool).connect(); },
  end(...args) { return localPool.end(...args); }
};

localPool.on("error", (error) => {
  // Do not log connection strings, query parameters, or customer data.
  console.error("Unexpected idle PostgreSQL client error:", { code: error?.code });
});
