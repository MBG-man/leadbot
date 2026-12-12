import { createHash, randomBytes } from "node:crypto";

export function generateApiKey() {
  const secret = randomBytes(32).toString("hex");
  const key = `hvac_live_${secret}`;

  return {
    key,
    hash: hashApiKey(key),
    prefix: key.slice(0, 26)
  };
}

export function hashApiKey(key) {
  return createHash("sha256").update(key, "utf8").digest("hex");
}

export function isApiKeyFormatValid(key) {
  return typeof key === "string" && /^hvac_live_[a-f0-9]{64}$/.test(key);
}
