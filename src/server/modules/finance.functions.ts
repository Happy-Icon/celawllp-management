import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireManagementStagingAuth } from "@/integrations/supabase/auth-middleware";
import type {
  FinancialAgreementInput,
  FinancialPostingInput,
  FinancialPostingV2Input,
} from "@/server/management-db.server";
import { verifiedActor } from "@/server/modules/workspace-actor";

const decimalAmount = z.string().regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/);
const methodDetailsSchema = z.discriminatedUnion("method", [
  z.object({
    method: z.literal("mpesa"),
    transactionCode: z.string().trim().min(1).max(80),
    payerName: z.string().trim().min(1).max(200),
  }),
  z.object({
    method: z.literal("bank_transfer"),
    bankName: z.string().trim().min(1).max(120),
    payerName: z.string().trim().min(1).max(200),
  }),
  z.object({
    method: z.literal("cheque"),
    chequeNumber: z.string().trim().min(1).max(80),
    bankName: z.string().trim().min(1).max(120),
  }),
  z.object({
    method: z.literal("other"),
    description: z.string().trim().min(1).max(200),
  }),
]);

const postingSchema = z
  .object({
    matterId: z.string().uuid(),
    entryKind: z.enum(["receipt", "expense", "refund"]),
    purpose: z.string().trim().min(1).max(200),
    fundClass: z.enum(["legal_fee", "client_funds", "third_party_disbursement"]),
    amount: decimalAmount,
    methodDetails: methodDetailsSchema,
    reference: z.string().trim().max(120).nullable(),
    evidenceDocumentId: z.string().uuid().nullable(),
    requestId: z.string().uuid(),
  })
  .strict();

const togglePostingSchema = z
  .object({
    enabled: z.boolean(),
    reason: z.string().trim().min(3).max(400),
  })
  .strict();

const postingV2Schema = postingSchema
  .extend({
    transactionDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable(),
  })
  .strict();

const agreementSchema = z
  .object({
    matterId: z.string().uuid(),
    categoryLabel: z.string().trim().min(1).max(120),
    description: z.string().trim().min(1).max(300),
    fundClass: z.enum(["legal_fee", "client_funds", "third_party_disbursement"]),
    amount: decimalAmount,
    attendanceId: z.string().uuid().nullable(),
    requestId: z.string().uuid(),
  })
  .strict();

const purposeSearchSchema = z
  .object({
    practiceGroup: z
      .enum(["civil_litigation", "criminal_litigation", "conveyancing", "general"])
      .nullable()
      .optional(),
  })
  .strict();

const upsertPurposeSchema = z
  .object({
    practiceGroup: z.enum(["civil_litigation", "criminal_litigation", "conveyancing", "general"]),
    label: z.string().trim().min(2).max(120),
    isEnabled: z.boolean(),
    displayOrder: z.number().int().min(1).max(1000),
  })
  .strict();

const verifyPostingSchema = z
  .object({
    postingId: z.string().uuid(),
    outcome: z.enum(["cleared", "rejected"]),
    reason: z.string().trim().min(1).max(1000),
    requestId: z.string().uuid(),
  })
  .strict();

const statementSchema = z.object({ matterId: z.string().uuid() }).strict();

function databaseMethodDetails(input: z.infer<typeof methodDetailsSchema>): Record<string, string> {
  switch (input.method) {
    case "mpesa":
      return { transaction_code: input.transactionCode, payer_name: input.payerName };
    case "bank_transfer":
      return { bank_name: input.bankName, payer_name: input.payerName };
    case "cheque":
      return { cheque_number: input.chequeNumber, bank_name: input.bankName };
    case "other":
      return { description: input.description };
  }
}

async function safely<T>(operation: () => Promise<T>, label: string): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    console.error(
      `[${label}] request denied:`,
      error instanceof Error ? error.name : "UnknownError",
    );
    throw new Error("The requested financial operation is unavailable.");
  }
}

export const postFinancialTransaction = createServerFn({ method: "POST" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => postingSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    const input: FinancialPostingInput = {
      matterId: data.matterId,
      entryKind: data.entryKind,
      purpose: data.purpose,
      fundClass: data.fundClass,
      amount: data.amount,
      method: data.methodDetails.method,
      methodDetails: databaseMethodDetails(data.methodDetails),
      reference: data.reference,
      evidenceDocumentId: data.evidenceDocumentId,
      requestId: data.requestId,
    };
    return safely(
      async () =>
        (await import("@/server/management-db.server")).postFinancialTransaction(actor, input),
      "postFinancialTransaction",
    );
  });

export const verifyFinancialPosting = createServerFn({ method: "POST" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => verifyPostingSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () =>
        (await import("@/server/management-db.server")).verifyFinancialPosting(actor, data),
      "verifyFinancialPosting",
    );
  });

export const readFinancialStatement = createServerFn({ method: "GET" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => statementSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () =>
        (await import("@/server/management-db.server")).readFinancialStatement(
          actor,
          data.matterId,
        ),
      "readFinancialStatement",
    );
  });

export const listPaymentPurposeCategories = createServerFn({ method: "GET" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => purposeSearchSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () =>
        (await import("@/server/management-db.server")).listPaymentPurposeCategories(
          actor,
          data.practiceGroup ?? null,
        ),
      "listPaymentPurposeCategories",
    );
  });

export const upsertPaymentPurposeCategory = createServerFn({ method: "POST" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => upsertPurposeSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () =>
        (await import("@/server/management-db.server")).upsertPaymentPurposeCategory(actor, data),
      "upsertPaymentPurposeCategory",
    );
  });

export const recordFinancialAgreement = createServerFn({ method: "POST" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => agreementSchema.parse(input) as FinancialAgreementInput)
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () =>
        (await import("@/server/management-db.server")).recordFinancialAgreement(actor, data),
      "recordFinancialAgreement",
    );
  });

export const postFinancialTransactionV2 = createServerFn({ method: "POST" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => postingV2Schema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    const input: FinancialPostingV2Input = {
      matterId: data.matterId,
      entryKind: data.entryKind,
      purpose: data.purpose,
      fundClass: data.fundClass,
      amount: data.amount,
      method: data.methodDetails.method,
      methodDetails: databaseMethodDetails(data.methodDetails),
      reference: data.reference,
      evidenceDocumentId: data.evidenceDocumentId,
      transactionDate: data.transactionDate,
      requestId: data.requestId,
    };
    return safely(
      async () =>
        (await import("@/server/management-db.server")).postFinancialTransactionV2(actor, input),
      "postFinancialTransactionV2",
    );
  });

export const setFinancialPostingEnabled = createServerFn({ method: "POST" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => togglePostingSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () =>
        (await import("@/server/management-db.server")).setFinancialPostingEnabled(
          actor,
          data.enabled,
          data.reason,
        ),
      "setFinancialPostingEnabled",
    );
  });
