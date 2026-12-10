import { z } from "zod";

export const COMPANY_EMAIL_DOMAIN = "celawllp.com";

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isCompanyEmail(email: string, domain = COMPANY_EMAIL_DOMAIN): boolean {
  const normalized = normalizeEmail(email);
  const suffix = `@${domain.toLowerCase()}`;
  const atIndex = normalized.indexOf("@");
  return atIndex > 0 && normalized.endsWith(suffix) && normalized.indexOf("@", atIndex + 1) === -1;
}

export const companyEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email("Enter a valid email address")
  .max(255)
  .refine((val) => isCompanyEmail(val), {
    message: `Only @${COMPANY_EMAIL_DOMAIN} firm email addresses are permitted.`,
  });

export const emailAddressSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email("Enter a valid email address")
  .max(255);

export const otpRequestSchema = z.object({
  email: emailAddressSchema,
});

export const otpVerifySchema = z.object({
  email: emailAddressSchema,
  code: z
    .string()
    .trim()
    .regex(/^\d{6,8}$/, "Enter the verification code sent to your email address."),
});
