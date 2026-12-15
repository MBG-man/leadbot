import { z } from "zod";

if (typeof process !== "undefined" && process.versions?.node && !globalThis.__CF_WORKER__) {
  const dotenv = await import("dotenv");
  dotenv.config();
}

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),
  DATABASE_URL: z.string().url().optional().refine((value) => {
    if (!value) return true;
    const protocol = new URL(value).protocol;
    return protocol === "postgres:" || protocol === "postgresql:";
  }, "DATABASE_URL must use PostgreSQL"),
  CORS_ORIGINS: z.string()
    .default("http://localhost:5173,http://localhost:3000")
    .superRefine((value, context) => {
      for (const origin of value.split(",").map((part) => part.trim()).filter(Boolean)) {
        try {
          const parsed = new URL(origin);
          if (!["http:", "https:"].includes(parsed.protocol) || parsed.origin !== origin) throw new Error();
        } catch {
          context.addIssue({ code: "custom", message: "CORS_ORIGINS must contain exact HTTP(S) origins" });
          return;
        }
      }
  }),
  N8N_WEBHOOK_URL: z.string().url().optional(),
  N8N_WEBHOOK_SECRET: z.string().min(1).optional(),
  OUTBOX_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(100).default(8),
  OUTBOX_POLL_INTERVAL_MS: z.coerce.number().int().min(100).max(300000).default(5000),
  OUTBOX_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(100).max(120000).default(10000),
  OUTBOX_LEASE_MS: z.coerce.number().int().min(1000).max(600000).default(30000),
  OUTBOX_SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(15000)
});

export function parseEnv(source = typeof process !== "undefined" ? process.env : {}) {
  if (!source.HYPERDRIVE && !source.DATABASE_URL) {
    throw new Error("DATABASE_URL is required outside Cloudflare Hyperdrive");
  }
  const parsed = envSchema.safeParse(source);

  if (!parsed.success) {
    throw new Error(`Invalid environment configuration: ${JSON.stringify(parsed.error.flatten().fieldErrors)}`);
  }
  return parsed.data;
}

export const env = parseEnv(globalThis.__CF_WORKER_BINDINGS__ ?? undefined);

export const allowedOrigins = env.CORS_ORIGINS
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);
