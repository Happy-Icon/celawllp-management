import crypto from "node:crypto";

function getPiiKeyFromEnv(): string | null {
  const value = process.env["PII_ENCRYPTION_KEY"]?.trim();
  return value ? value : null;
}

export function isPiiEncryptionConfigured(): boolean {
  return getPiiKeyFromEnv() !== null;
}

function deriveAesKey(rawKey: string): Buffer {
  if (/^[0-9a-fA-F]{64}$/.test(rawKey)) {
    return Buffer.from(rawKey, "hex");
  }
  return crypto.createHash("sha256").update(rawKey, "utf8").digest();
}

export function encryptPii(plaintext: string, rawKey?: string): string {
  const secret = rawKey ?? getPiiKeyFromEnv();
  if (!secret) {
    throw new Error("PII_ENCRYPTION_KEY is not configured.");
  }
  const key = deriveAesKey(secret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`;
}

export function decryptPii(payload: string, rawKey?: string): string {
  const secret = rawKey ?? getPiiKeyFromEnv();
  if (!secret) {
    throw new Error("PII_ENCRYPTION_KEY is not configured.");
  }
  const [ver, ivB64, tagB64, dataB64, extra] = payload.split(":");
  if (ver !== "v1" || !ivB64 || !tagB64 || !dataB64 || extra !== undefined) {
    throw new Error("Unsupported encrypted PII payload format.");
  }
  const key = deriveAesKey(secret);
  const iv = Buffer.from(ivB64, "base64");
  const tag = Buffer.from(tagB64, "base64");
  const data = Buffer.from(dataB64, "base64");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

export function maskIdNumber(value: string): string {
  const clean = value.trim();
  if (clean.length <= 4) return "*".repeat(clean.length);
  return `${"*".repeat(clean.length - 4)}${clean.slice(-4)}`;
}

export function maskKraPin(value: string): string {
  const clean = value.trim().toUpperCase();
  if (clean.length <= 4) return "*".repeat(clean.length);
  return `${clean[0]}${"*".repeat(clean.length - 3)}${clean.slice(-2)}`;
}

/**
 * Produces an irreversible SHA-256 digest for security audit logs so
 * raw emails/IPs from failed login attempts are never stored in plaintext.
 */
export function hashAuditIdentifier(value: string): string {
  return crypto
    .createHash("sha256")
    .update(value.trim().toLowerCase(), "utf8")
    .digest("hex");
}
