import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireManagementStagingAuth } from "@/integrations/supabase/auth-middleware";
import type { JsonObject, JsonValue } from "@/lib/correction-diff";
import { verifiedActor } from "@/server/modules/workspace-actor";

const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(jsonValueSchema), z.record(jsonValueSchema)]),
);

const entityTypeSchema = z.enum([
  "matter_record",
  "stage_entry",
  "financial_posting",
  "financial_agreement",
  "court_event",
  "court_attendance",
]);

const submitCorrectionSchema = z
  .object({
    matterId: z.string().uuid(),
    entityType: entityTypeSchema,
    entityId: z.string().uuid(),
    reason: z.string().trim().min(5).max(1000),
    proposedChanges: z.record(jsonValueSchema),
    requestId: z.string().uuid(),
  })
  .strict();

const listCorrectionsSchema = z
  .object({
    matterId: z.string().uuid().optional().nullable(),
    status: z.enum(["pending", "approved", "rejected"]).optional().nullable(),
  })
  .strict()
  .optional();

const decideCorrectionSchema = z
  .object({
    correctionId: z.string().uuid(),
    decision: z.enum(["approved", "rejected"]),
    reviewNotes: z.string().trim().min(2).max(1000),
  })
  .strict();

const listVersionsSchema = z
  .object({
    matterId: z.string().uuid(),
    entityType: entityTypeSchema.optional().nullable(),
    entityId: z.string().uuid().optional().nullable(),
  })
  .strict();

async function safely<T>(operation: () => Promise<T>, label: string): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    console.error(
      `[${label}] request denied:`,
      error instanceof Error ? error.name : "UnknownError",
    );
    throw new Error(
      error instanceof Error && error.message.includes("Dual-control")
        ? error.message
        : "The requested correction operation is unavailable.",
    );
  }
}

export const getActiveAdminCount = createServerFn({ method: "GET" })
  .middleware([requireManagementStagingAuth])
  .handler(async ({ context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () => (await import("@/server/management-db.server")).getActiveAdminCount(actor),
      "getActiveAdminCount",
    );
  });

export const submitCorrectionRequest = createServerFn({ method: "POST" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => submitCorrectionSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () =>
        (await import("@/server/management-db.server")).submitCorrectionRequest(actor, {
          ...data,
          proposedChanges: data.proposedChanges as JsonObject,
        }),
      "submitCorrectionRequest",
    );
  });

export const listCorrectionRequests = createServerFn({ method: "GET" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => listCorrectionsSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () =>
        (await import("@/server/management-db.server")).listCorrectionRequests(actor, data ?? {}),
      "listCorrectionRequests",
    );
  });

export const decideCorrectionRequest = createServerFn({ method: "POST" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => decideCorrectionSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () =>
        (await import("@/server/management-db.server")).decideCorrectionRequest(actor, data),
      "decideCorrectionRequest",
    );
  });

export const applyAdminDirectAmendment = createServerFn({ method: "POST" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => submitCorrectionSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () =>
        (await import("@/server/management-db.server")).adminDirectAmendment(actor, {
          ...data,
          proposedChanges: data.proposedChanges as JsonObject,
        }),
      "applyAdminDirectAmendment",
    );
  });

export const listRecordVersions = createServerFn({ method: "GET" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => listVersionsSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () =>
        (await import("@/server/management-db.server")).listRecordVersions(actor, data),
      "listRecordVersions",
    );
  });
