import { describe, it, expect } from "vitest";
import { methodFields, validateEvidence, validateReference } from "./payment-rules";

const file = (type: string, size = 1000) => ({ type, size }) as File;

describe("payment method rules", () => {
  it("M-Pesa requires an image and no reference", () => {
    expect(methodFields("mpesa").evidenceRequired).toBe(true);
    expect(methodFields("mpesa").showReference).toBe(false);
    expect(validateReference("", "mpesa")).toBeNull();
    expect(validateEvidence(null, "mpesa")).not.toBeNull();
    expect(validateEvidence(file("image/png"), "mpesa")).toBeNull();
    expect(validateEvidence(file("application/pdf"), "mpesa")).not.toBeNull();
  });
  it("cheque and RTGS require a reference; evidence optional", () => {
    for (const m of ["cheque", "bank"]) {
      expect(validateReference("", m)).not.toBeNull();
      expect(validateReference("CHQ 001234", m)).toBeNull();
      expect(validateEvidence(null, m)).toBeNull();
    }
  });
  it("rejects files over 5 MB", () => {
    expect(validateEvidence(file("image/jpeg", 6 * 1024 * 1024), "mpesa")).not.toBeNull();
  });
});
