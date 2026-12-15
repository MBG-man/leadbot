import { createHash, randomBytes } from "node:crypto";

export function generatePublicIntakeToken() {
  const token = `hvac_intake_${randomBytes(32).toString("hex")}`;
  return { token, hash: hashPublicIntakeToken(token) };
}

export function hashPublicIntakeToken(token) {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function isPublicIntakeTokenFormatValid(token) {
  return typeof token === "string" && /^hvac_intake_[a-f0-9]{64}$/.test(token);
}
