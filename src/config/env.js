import "dotenv/config";
import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.string().url().refine((value) => {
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
    })
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error("Invalid environment configuration:", parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;

export const allowedOrigins = env.CORS_ORIGINS
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);
