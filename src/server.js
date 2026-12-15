import { env } from "./config/env.js";
import app from "./app.js";
import { pool } from "./config/db.js";
import { startOutboxDispatcher } from "./services/outbox-dispatcher.js";

const server = app.listen(env.PORT, () => {
  console.log(`HVAC API listening on port ${env.PORT}`);
  console.log(`Environment: ${env.NODE_ENV}`);
});
const stopDispatcher = startOutboxDispatcher();

let shutdownPromise;
async function shutdown(signal) {
  if (shutdownPromise) return shutdownPromise;
  console.log(`${signal} received. Shutting down...`);
  shutdownPromise = (async () => {
    let deadlineTimer;
    try {
      await Promise.race([
        (async () => {
          await Promise.all([
            new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
            stopDispatcher()
          ]);
          await pool.end();
        })(),
        new Promise((_, reject) => { deadlineTimer = setTimeout(() => reject(new Error("Shutdown timed out")), env.OUTBOX_SHUTDOWN_TIMEOUT_MS); })
      ]);
      process.exit(0);
    } catch (error) {
      console.error("Error during shutdown:", error.message);
      process.exit(1);
    } finally { if (deadlineTimer) clearTimeout(deadlineTimer); }
  })();
  return shutdownPromise;
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
