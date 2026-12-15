import { env } from "./env.js";

export function assertN8nConfigured() {
  if (!env.N8N_WEBHOOK_URL || !env.N8N_WEBHOOK_SECRET) {
    throw new Error("N8N_WEBHOOK_URL and N8N_WEBHOOK_SECRET are required for outbox delivery");
  }
}
