import "dotenv/config";
import pg from "pg";
import { generateApiKey } from "../src/utils/api-key.js";

const { Pool } = pg;
const companyId = process.argv[2];

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is missing. Check your .env file.");
  process.exit(1);
}

if (!companyId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(companyId)) {
  console.error("Usage: npm run issue-key -- COMPANY_UUID");
  process.exit(1);
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: true },
  connectionTimeoutMillis: 10_000
});

try {
  const { key, hash, prefix } = generateApiKey();

  const result = await pool.query(
    `UPDATE companies
     SET api_key_hash = $1, api_key_prefix = $2
     WHERE id = $3
     RETURNING id, name`,
    [hash, prefix, companyId]
  );

  if (result.rowCount === 0) {
    console.error("Company not found. No key was created.");
    process.exitCode = 1;
  } else {
    console.log("\nCompany API key created.");
    console.log("Company:", result.rows[0].name);
    console.log("\nCOPY THIS KEY NOW. IT WILL NOT BE DISPLAYED AGAIN:\n");
    console.log(key);
    console.log("\nStore it in a password manager or secure server secret.");
  }
} catch (error) {
  // Driver errors can contain connection details. Never print them here.
  console.error("Could not issue API key. Check database connectivity and schema.");
  process.exitCode = 1;
} finally {
  await pool.end();
}
