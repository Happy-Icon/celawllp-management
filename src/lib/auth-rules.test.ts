import { describe, expect, it } from "vitest";
import {
  companyEmailSchema,
  emailAddressSchema,
  isCompanyEmail,
  otpRequestSchema,
  otpVerifySchema,
} from "./auth-rules";

describe("company email and passwordless OTP auth rules", () => {
  it("accepts @celawllp.com addresses regardless of casing or whitespace", () => {
    expect(isCompanyEmail("Ezra@celawllp.com")).toBe(true);
    expect(isCompanyEmail("  cynthia@CELAWLLP.COM  ")).toBe(true);
    expect(companyEmailSchema.safeParse("info@celawllp.com").success).toBe(true);
  });

  it("rejects personal or lookalike domains", () => {
    expect(isCompanyEmail("advocate@gmail.com")).toBe(false);
    expect(isCompanyEmail("user@evil-celawllp.com")).toBe(false);
    expect(isCompanyEmail("user@celawllp.com.evil.org")).toBe(false);
    expect(isCompanyEmail("@celawllp.com")).toBe(false);
    expect(otpRequestSchema.safeParse({ email: "outsider@gmail.com" }).success).toBe(true);
    expect(emailAddressSchema.safeParse("not-an-email").success).toBe(false);
  });

  it("validates 6-to-8-digit numeric email OTP codes", () => {
    expect(otpVerifySchema.safeParse({ email: "ezra@celawllp.com", code: "482910" }).success).toBe(
      true,
    );
    expect(
      otpVerifySchema.safeParse({ email: "ezra@celawllp.com", code: "48291034" }).success,
    ).toBe(true);
    expect(otpVerifySchema.safeParse({ email: "ezra@celawllp.com", code: "12345" }).success).toBe(
      false,
    );
    expect(otpVerifySchema.safeParse({ email: "ezra@celawllp.com", code: "abcdef" }).success).toBe(
      false,
    );
    expect(otpVerifySchema.safeParse({ email: "outsider@gmail.com", code: "482910" }).success).toBe(
      true,
    );
  });
});
