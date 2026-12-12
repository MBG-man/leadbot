import pg from "pg";
import { env } from "./env.js";

const { Pool } = pg;

export const pool = new Pool({
  connectionString: env.DATABASE_URL,
  // Require TLS and validate the server certificate. Keep sslmode=require in
  // DATABASE_URL; do not disable certificate verification.
  ssl: { rejectUnauthorized: true },
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
  allowExitOnIdle: false
});

pool.on("error", (error) => {
  // Do not log connection strings, query parameters, or customer data.
  console.error("Unexpected idle PostgreSQL client error:", { code: error?.code });
});
