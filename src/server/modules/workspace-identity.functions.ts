import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireManagementStagingAuth } from "@/integrations/supabase/auth-middleware";
import { resolveWorkspaceIdentity } from "@/lib/workspace-identity";
import { verifiedActor } from "@/server/modules/workspace-actor";

export const getManagementWorkspaceIdentity = createServerFn({ method: "GET" })
  .middleware([requireManagementStagingAuth])
  .handler(async ({ context }) => {
    const actorId = z.string().uuid().safeParse(context.userId);
    if (!actorId.success) throw new Error("The management workspace is unavailable.");

    try {
      const { readWorkspaceIdentity } = await import("@/server/management-db.server");
      const row = await readWorkspaceIdentity(actorId.data);
      if (!row) {
        const emptyError = new Error("The management workspace is unavailable.") as Error & {
          code?: string;
        };
        emptyError.code = "IDENTITY_ROW_EMPTY";
        throw emptyError;
      }

      const identity = resolveWorkspaceIdentity(actorId.data, row, {
        aal: context.claims.aal,
        iat: context.claims.iat,
      });

      if (!identity) {
        const rejectedError = new Error("The management workspace is unavailable.") as Error & {
          code?: string;
        };
        rejectedError.code = "IDENTITY_RESOLVE_REJECTED";
        throw rejectedError;
      }
      return identity;
    } catch (error) {
      const errObj = error as { code?: unknown; diagnostic?: unknown } | null;
      const errorCode = typeof errObj?.code === "string" ? errObj.code : "NONE";
      const diagnostic =
        errObj?.diagnostic && typeof errObj.diagnostic === "object"
          ? JSON.stringify(errObj.diagnostic)
          : "";
      console.error(
        "[getManagementWorkspaceIdentity] request denied:",
        error instanceof Error ? error.name : "UnknownError",
        errorCode,
        diagnostic,
      );
      throw new Error("The management workspace is unavailable.");
    }
  });

const myMfaSchema = z.object({ enabled: z.boolean() }).strict();
const firmMfaSchema = z.object({ required: z.boolean() }).strict();

export const setMyMfaEnabled = createServerFn({ method: "POST" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => myMfaSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    try {
      const db = await import("@/server/management-db.server");
      return await db.setMyMfaEnabled(actor, data.enabled);
    } catch (error) {
      console.error(
        "[setMyMfaEnabled] request denied:",
        error instanceof Error ? error.name : "UnknownError",
      );
      throw new Error("Could not update your MFA setting.");
    }
  });

export const setFirmMfaRequired = createServerFn({ method: "POST" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => firmMfaSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    try {
      const db = await import("@/server/management-db.server");
      return await db.setFirmMfaRequired(actor, data.required);
    } catch (error) {
      console.error(
        "[setFirmMfaRequired] request denied:",
        error instanceof Error ? error.name : "UnknownError",
      );
      throw new Error("Could not update the firm-wide MFA policy.");
    }
  });
