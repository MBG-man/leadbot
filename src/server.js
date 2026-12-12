import { env } from "./config/env.js";
import app from "./app.js";
import { pool } from "./config/db.js";

const server = app.listen(env.PORT, () => {
  console.log(`HVAC API listening on port ${env.PORT}`);
  console.log(`Environment: ${env.NODE_ENV}`);
});

async function shutdown(signal) {
  console.log(`${signal} received. Shutting down...`);

  server.close(async () => {
    try {
      await pool.end();
      process.exit(0);
    } catch (error) {
      console.error("Error closing database pool:", error.message);
      process.exit(1);
    }
  });

  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
