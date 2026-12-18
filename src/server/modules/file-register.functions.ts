import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireManagementStagingAuth } from "@/integrations/supabase/auth-middleware";
import {
  detectAllowedDocumentFile,
  DOCUMENT_MAX_BYTES,
  FINANCIAL_EVIDENCE_MAX_BYTES,
} from "@/lib/file-signature";
import type {
  MatterFileInput,
  MatterFileV2Input,
  WorkspaceClientInput,
} from "@/server/management-db.server";
import { verifiedActor } from "@/server/modules/workspace-actor";

const nullableText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((value) => value || null);

const searchSchema = z
  .object({
    search: z.string().trim().max(120).optional().nullable(),
    responsibleAdvocate: z.string().uuid().optional().nullable(),
  })
  .strict();

const dashboardInputSchema = z
  .object({
    inspectLawyerId: z.string().uuid().optional().nullable(),
  })
  .strict()
  .optional();

const updateLegalStatusSchema = z
  .object({
    matterId: z.string().uuid(),
    newStatus: z.enum(["active", "awaiting_court_action", "concluded", "archived"]),
    notes: nullableText(1000),
  })
  .strict();

const requestClosureSchema = z
  .object({
    matterId: z.string().uuid(),
    notes: nullableText(1000),
    overrideReason: nullableText(1000),
  })
  .strict();

const optionalMatterIdSchema = z
  .object({
    matterId: z.string().uuid().optional().nullable(),
  })
  .strict()
  .optional();

const decideClosureSchema = z
  .object({
    requestId: z.string().uuid(),
    decision: z.enum(["approved", "rejected"]),
    decisionNotes: z.string().trim().min(2).max(1000),
  })
  .strict();
const matterSearchSchema = z
  .object({
    search: z.string().trim().max(120).optional().nullable(),
    responsibleAdvocate: z.string().uuid().optional().nullable(),
  })
  .strict();
const matterIdSchema = z.object({ matterId: z.string().uuid() }).strict();
const documentIdSchema = z.object({ documentId: z.string().uuid() }).strict();
const matterTypeSchema = z
  .object({
    matterType: z.enum(["land", "litigation", "family", "immigration", "compliance", "advisory"]),
  })
  .strict();
const clientSchema = z
  .object({
    fullName: z.string().trim().min(2).max(200),
    clientType: z.enum(["individual", "company"]),
    idNumber: nullableText(50),
    kraPin: nullableText(50),
    phone: nullableText(40),
    email: z
      .string()
      .trim()
      .email()
      .max(255)
      .nullable()
      .transform((value) => value || null),
    postalAddress: nullableText(200),
    physicalAddress: nullableText(300),
    notes: nullableText(2000),
  })
  .strict();

const matterV2Schema = z
  .object({
    clientId: z.string().uuid(),
    categoryCode: z
      .string()
      .trim()
      .regex(/^[a-z][a-z0-9_]{1,48}$/),
    title: z.string().trim().min(2).max(240),
    responsibleAdvocate: z.string().uuid(),
    opposingParty: nullableText(200),
    courtOrRegistry: nullableText(200),
    briefDescription: nullableText(4000),
    externalCaseNumber: nullableText(120),
  })
  .strict();

const categoryCodeSchema = z
  .object({
    categoryCode: z
      .string()
      .trim()
      .regex(/^[a-z][a-z0-9_]{1,48}$/),
  })
  .strict();

const upsertCategorySchema = z
  .object({
    code: z
      .string()
      .trim()
      .regex(/^[a-z][a-z0-9_]{1,48}$/),
    label: z.string().trim().min(2).max(120),
    filePrefix: z
      .string()
      .trim()
      .regex(/^[A-Z0-9]{2,8}$/),
    baseMatterType: z.enum([
      "land",
      "litigation",
      "family",
      "immigration",
      "compliance",
      "advisory",
    ]),
    isCourtGoing: z.boolean(),
    isEnabled: z.boolean(),
    displayOrder: z.number().int().min(1).max(1000),
  })
  .strict();

const upsertStageSchema = z
  .object({
    categoryCode: z
      .string()
      .trim()
      .regex(/^[a-z][a-z0-9_]{1,48}$/),
    stageCode: z
      .string()
      .trim()
      .regex(/^[a-z0-9_]{2,80}$/),
    displayOrder: z.number().int().min(1).max(1000),
    label: z.string().trim().min(2).max(140),
    isEnabled: z.boolean(),
  })
  .strict();

const auditLimitSchema = z
  .object({
    limit: z.number().int().min(1).max(200).optional(),
  })
  .strict();

const matterSchema = z
  .object({
    clientId: z.string().uuid(),
    matterType: z.enum(["land", "litigation", "family", "immigration", "compliance", "advisory"]),
    title: z.string().trim().min(2).max(240),
    responsibleAdvocate: z.string().uuid(),
    notes: nullableText(4000),
    externalCaseNumber: nullableText(120),
  })
  .strict();

const stageAdvanceSchema = z
  .object({
    matterId: z.string().uuid(),
    expectedStage: z.string().trim().max(80).nullable(),
    newStage: z.string().trim().min(1).max(80),
    description: z.string().trim().min(1).max(2000),
    documentId: z.string().uuid().nullable(),
    requestId: z.string().uuid(),
  })
  .strict();

const uploadCategorySchema = z.enum([
  "pleading",
  "correspondence",
  "evidence",
  "contract",
  "financial_evidence",
  "general",
]);

async function safely<T>(operation: () => Promise<T>, label: string): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    console.error(
      `[${label}] request denied:`,
      error instanceof Error ? error.name : "UnknownError",
    );
    throw new Error("The requested file-register operation is unavailable.");
  }
}

export const listWorkspaceClients = createServerFn({ method: "GET" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => searchSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () =>
        (await import("@/server/management-db.server")).listWorkspaceClients(
          actor,
          data.search ?? null,
          data.responsibleAdvocate ?? null,
        ),
      "listWorkspaceClients",
    );
  });

export const registerWorkspaceClient = createServerFn({ method: "POST" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => clientSchema.parse(input) as WorkspaceClientInput)
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () =>
        (await import("@/server/management-db.server")).registerWorkspaceClient(actor, data),
      "registerWorkspaceClient",
    );
  });

export const listMatterRegister = createServerFn({ method: "GET" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => matterSearchSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () =>
        (await import("@/server/management-db.server")).listMatterRegister(
          actor,
          data.search ?? null,
          data.responsibleAdvocate ?? null,
        ),
      "listMatterRegister",
    );
  });

export const listActiveLawyers = createServerFn({ method: "GET" })
  .middleware([requireManagementStagingAuth])
  .handler(async ({ context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () => (await import("@/server/management-db.server")).listActiveLawyers(actor),
      "listActiveLawyers",
    );
  });

export const openWorkspaceMatter = createServerFn({ method: "POST" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => matterSchema.parse(input) as MatterFileInput)
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () => (await import("@/server/management-db.server")).openWorkspaceMatter(actor, data),
      "openWorkspaceMatter",
    );
  });

export const listMatterStages = createServerFn({ method: "GET" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => matterTypeSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () =>
        (await import("@/server/management-db.server")).listMatterStages(actor, data.matterType),
      "listMatterStages",
    );
  });

export const listMatterStageHistory = createServerFn({ method: "GET" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => matterIdSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () =>
        (await import("@/server/management-db.server")).listMatterStageHistory(
          actor,
          data.matterId,
        ),
      "listMatterStageHistory",
    );
  });

export const advanceMatterStage = createServerFn({ method: "POST" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => stageAdvanceSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () => (await import("@/server/management-db.server")).advanceMatterStage(actor, data),
      "advanceMatterStage",
    );
  });

export const listMatterDocuments = createServerFn({ method: "GET" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => matterIdSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () =>
        (await import("@/server/management-db.server")).listMatterDocuments(actor, data.matterId),
      "listMatterDocuments",
    );
  });

export const uploadMatterDocument = createServerFn({ method: "POST" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => {
    if (!(input instanceof FormData)) {
      throw new Error("Multipart document payload is required.");
    }
    return input;
  })
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    const matterId = z.string().uuid().parse(data.get("matterId"));
    const category = uploadCategorySchema.parse(data.get("category"));
    const fileEntry = data.get("file");
    if (!(fileEntry instanceof File)) {
      throw new Error("A file attachment is required.");
    }

    const maxBytes =
      category === "financial_evidence" ? FINANCIAL_EVIDENCE_MAX_BYTES : DOCUMENT_MAX_BYTES;
    if (fileEntry.size < 1 || fileEntry.size > maxBytes) {
      throw new Error(
        `File must be between 1 byte and ${Math.round(maxBytes / (1024 * 1024))} MB.`,
      );
    }

    const cleanName = fileEntry.name
      .trim()
      .replace(/[\r\n]+/g, " ")
      .slice(0, 255);

    return safely(async () => {
      const db = await import("@/server/management-db.server");
      await db.authorizeMatterDocumentUpload(actor, matterId, category);

      const bytes = new Uint8Array(await fileEntry.arrayBuffer());
      const detected = detectAllowedDocumentFile(bytes, fileEntry.name, maxBytes);
      if (!detected) {
        throw new Error(
          "File type or size is not allowed. Upload a valid PDF, PNG, JPG, WebP, or DOCX file.",
        );
      }

      const documentId = crypto.randomUUID();
      const prefix = category === "financial_evidence" ? "payments" : "matters";
      const storagePath = `${prefix}/${matterId}/${documentId}.${detected.extension}`;

      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const uploadRes = await supabaseAdmin.storage
        .from("documents")
        .upload(storagePath, bytes, { contentType: detected.mimeType, upsert: false });
      if (uploadRes.error) {
        throw new Error("Private storage upload failed.");
      }

      try {
        return await db.recordMatterDocument(actor, {
          documentId,
          matterId,
          name: cleanName,
          storagePath,
          category,
          mimeType: detected.mimeType,
          sizeBytes: bytes.byteLength,
        });
      } catch (dbErr) {
        await supabaseAdmin.storage
          .from("documents")
          .remove([storagePath])
          .catch(() => undefined);
        throw dbErr;
      }
    }, "uploadMatterDocument");
  });

export const downloadMatterDocument = createServerFn({ method: "POST" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => documentIdSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    return safely(async () => {
      const db = await import("@/server/management-db.server");
      const authorized = await db.authorizeMatterDocumentRead(actor, data.documentId);
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const signedRes = await supabaseAdmin.storage
        .from("documents")
        .createSignedUrl(authorized.storage_path, 60, { download: authorized.name });
      if (signedRes.error || !signedRes.data?.signedUrl) {
        throw new Error("Private file download failed.");
      }

      return {
        id: authorized.id,
        matterId: authorized.matter_id,
        fileName: authorized.name,
        mimeType: authorized.mime_type || "application/octet-stream",
        sizeBytes: authorized.size_bytes ?? 0,
        signedUrl: signedRes.data.signedUrl,
      };
    }, "downloadMatterDocument");
  });

export const readWorkspaceDashboard = createServerFn({ method: "GET" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => dashboardInputSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () =>
        (await import("@/server/management-db.server")).readWorkspaceDashboard(
          actor,
          data?.inspectLawyerId ?? null,
        ),
      "readWorkspaceDashboard",
    );
  });

export const evaluateMatterClosureChecklist = createServerFn({ method: "GET" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => matterIdSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () =>
        (await import("@/server/management-db.server")).evaluateMatterClosureChecklist(
          actor,
          data.matterId,
        ),
      "evaluateMatterClosureChecklist",
    );
  });

export const updateMatterLegalStatus = createServerFn({ method: "POST" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => updateLegalStatusSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () =>
        (await import("@/server/management-db.server")).updateMatterLegalStatus(actor, data),
      "updateMatterLegalStatus",
    );
  });

export const requestMatterClosure = createServerFn({ method: "POST" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => requestClosureSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () =>
        (await import("@/server/management-db.server")).requestMatterClosure(actor, data),
      "requestMatterClosure",
    );
  });

export const listMatterClosureRequests = createServerFn({ method: "GET" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => optionalMatterIdSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () =>
        (await import("@/server/management-db.server")).listMatterClosureRequests(
          actor,
          data?.matterId ?? null,
        ),
      "listMatterClosureRequests",
    );
  });

export const decideMatterClosure = createServerFn({ method: "POST" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => decideClosureSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () =>
        (await import("@/server/management-db.server")).decideMatterClosure(actor, data),
      "decideMatterClosure",
    );
  });

export const listMatterCategories = createServerFn({ method: "GET" })
  .middleware([requireManagementStagingAuth])
  .handler(async ({ context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () => (await import("@/server/management-db.server")).listMatterCategories(actor),
      "listMatterCategories",
    );
  });

export const upsertMatterCategory = createServerFn({ method: "POST" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => upsertCategorySchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () => (await import("@/server/management-db.server")).upsertMatterCategory(actor, data),
      "upsertMatterCategory",
    );
  });

export const listCategoryStages = createServerFn({ method: "GET" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => categoryCodeSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () =>
        (await import("@/server/management-db.server")).listCategoryStages(
          actor,
          data.categoryCode,
        ),
      "listCategoryStages",
    );
  });

export const upsertCategoryStage = createServerFn({ method: "POST" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => upsertStageSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () => (await import("@/server/management-db.server")).upsertCategoryStage(actor, data),
      "upsertCategoryStage",
    );
  });

export const openWorkspaceMatterV2 = createServerFn({ method: "POST" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => matterV2Schema.parse(input) as MatterFileV2Input)
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () =>
        (await import("@/server/management-db.server")).openWorkspaceMatterV2(actor, data),
      "openWorkspaceMatterV2",
    );
  });

export const listWorkspaceAuditEvents = createServerFn({ method: "GET" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => auditLimitSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () =>
        (await import("@/server/management-db.server")).listWorkspaceAuditEvents(
          actor,
          data.limit ?? 100,
        ),
      "listWorkspaceAuditEvents",
    );
  });
