import pg from "pg";
import { httpServerHandler } from "cloudflare:node";

const { Client } = pg;
const WORKER_PORT = 8787;
let runtime;

async function initialize(bindings) {
  if (!runtime) {
    globalThis.__CF_WORKER__ = true;
    globalThis.__CF_WORKER_BINDINGS__ = bindings;
    const [{ default: app }, { runWithDb }, { dispatchOutboxBatch }] = await Promise.all([
      import("./app.js"), import("./config/db.js"), import("./services/outbox-dispatcher.js")
    ]);
    const server = app.listen(WORKER_PORT);
    runtime = { handler: httpServerHandler(server), runWithDb, dispatchOutboxBatch };
  }
  return runtime;
}

function createClient(bindings) {
  if (!bindings.HYPERDRIVE?.connectionString) throw new Error("HYPERDRIVE binding is required");
  return new Client({ connectionString: bindings.HYPERDRIVE.connectionString });
}

export default {
  async fetch(request, bindings, context) {
    const { handler, runWithDb } = await initialize(bindings);
    const client = createClient(bindings);
    await client.connect();
    try {
      return await runWithDb(client, () => handler.fetch(request, bindings, context));
    } finally {
      await client.end();
    }
  },

  async scheduled(_event, bindings, context) {
    context.waitUntil((async () => {
      await initialize(bindings);
      const client = createClient(bindings);
      await client.connect();
      try {
        const limit = Math.max(1, Math.min(100, Number(bindings.OUTBOX_BATCH_SIZE ?? 10)));
        for (let count = 0; count < limit; count += 1) {
          const claimed = await runtime.dispatchOutboxBatch({ database: client });
          if (!claimed) break;
        }
      } finally {
        await client.end();
      }
    })());
  }
};
