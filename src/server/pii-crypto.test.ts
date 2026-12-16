import { describe, expect, it } from "vitest";
import {
  decryptPii,
  encryptPii,
  hashAuditIdentifier,
  maskIdNumber,
  maskKraPin,
} from "./pii-crypto.server";

describe("Phase 6C PII encryption & masking", () => {
  const testKey = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

  it("encrypts and decrypts National ID and KRA PIN with AES-256-GCM", () => {
    const encryptedId = encryptPii("29481022", testKey);
    expect(encryptedId.startsWith("v1:")).toBe(true);
    expect(encryptedId).not.toContain("29481022");
    expect(decryptPii(encryptedId, testKey)).toBe("29481022");

    const encryptedPin = encryptPii("A001234567Z", testKey);
    expect(decryptPii(encryptedPin, testKey)).toBe("A001234567Z");
  });

  it("rejects tampered ciphertext payloads", () => {
    const encrypted = encryptPii("12345678", testKey);
    const parts = encrypted.split(":");
    parts[3] = Buffer.from("tampered-data").toString("base64");
    expect(() => decryptPii(parts.join(":"), testKey)).toThrow();
  });

  it("masks ID numbers and KRA PINs without exposing full identifiers", () => {
    expect(maskIdNumber("29481022")).toBe("****1022");
    expect(maskKraPin("a001234567z")).toBe("A********7Z");
  });

  it("produces deterministic lowercase SHA-256 hashes for audit identifiers", () => {
    const h1 = hashAuditIdentifier("Advocate@CElawLLP.com");
    const h2 = hashAuditIdentifier("  advocate@celawllp.com ");
    expect(h1).toHaveLength(64);
    expect(h1).toBe(h2);
  });
});
