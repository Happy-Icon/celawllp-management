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
      const identity = resolveWorkspaceIdentity(actorId.data, row, {
        aal: context.claims.aal,
        iat: context.claims.iat,
      });

      if (!identity) throw new Error("The management workspace is unavailable.");
      return identity;
    } catch (error) {
      const errorCode =
        typeof (error as { code?: unknown } | null)?.code === "string"
          ? (error as { code: string }).code
          : "NONE";
      console.error(
        "[getManagementWorkspaceIdentity] request denied:",
        error instanceof Error ? error.name : "UnknownError",
        errorCode,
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
