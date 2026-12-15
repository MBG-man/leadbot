import "dotenv/config";
import pg from "pg";
import { generatePublicIntakeToken } from "../src/utils/public-intake-token.js";

const { Pool } = pg;
const companyId = process.argv[2];
const originsArgument = process.argv[3];

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is missing. Check your .env file.");
  process.exit(1);
}

if (!companyId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(companyId)) {
  console.error("Usage: npm run issue-intake-token -- COMPANY_UUID https://www.example.com[,https://example.com]");
  process.exit(1);
}

let origins;
try {
  origins = [...new Set(originsArgument.split(",").map((value) => {
    const origin = value.trim();
    const parsed = new URL(origin);
    if (!/^https?:$/.test(parsed.protocol) || parsed.origin !== origin) throw new Error();
    return origin;
  }))];
  if (!origins.length || origins.length > 20) throw new Error();
} catch {
  console.error("Provide 1 to 20 exact website origins, separated by commas.");
  process.exit(1);
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: true },
  connectionTimeoutMillis: 10_000
});

try {
  const { token, hash } = generatePublicIntakeToken();
  const result = await pool.query(
    `UPDATE companies
     SET public_intake_token_hash = $1, public_intake_origins = $2
     WHERE id = $3
     RETURNING id`,
    [hash, origins, companyId]
  );

  if (result.rowCount === 0) {
    console.error("Company not found. No intake token was created.");
    process.exitCode = 1;
  } else {
    console.log("Public intake token created. Store it in the website form configuration:");
    console.log(token);
    console.log("Allowed origins:", origins.join(", "));
    console.log("Running this command again replaces the previous token.");
  }
} catch {
  console.error("Could not issue public intake token. Check database connectivity and schema.");
  process.exitCode = 1;
} finally {
  await pool.end();
}
