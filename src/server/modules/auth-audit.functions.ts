import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireManagementStagingAuth } from "@/integrations/supabase/auth-middleware";
import type { JsonObject } from "@/lib/correction-diff";
import {
  listWorkspaceAuditEventsV2 as dbListWorkspaceAuditEventsV2,
  recordAuthAuditEvent,
  recordFileAccess,
  type AuditEventsV2Response,
} from "@/server/management-db.server";
import { verifiedActor } from "@/server/modules/workspace-actor";
import { hashAuditIdentifier } from "@/server/pii-crypto.server";

const failedAuthSchema = z
  .object({
    stage: z.enum(["otp_request", "otp_verify"]),
    email: z.string().trim().max(255),
    reason: z.string().trim().max(300),
  })
  .strict();

const fileAccessSchema = z
  .object({
    matterId: z.string().uuid(),
    accessType: z.enum(["matter_viewed", "statement_viewed", "document_downloaded"]),
  })
  .strict();

const auditV2QuerySchema = z
  .object({
    channel: z.enum(["all", "workspace", "file_access", "corrections", "auth", "table"]).optional(),
    action: z.string().trim().max(120).optional().nullable(),
    actorFilter: z.string().uuid().optional().nullable(),
    matterId: z.string().uuid().optional().nullable(),
    fromTs: z.string().datetime({ offset: true }).optional().nullable(),
    toTs: z.string().datetime({ offset: true }).optional().nullable(),
    limit: z.number().int().min(1).max(200).optional(),
    offset: z.number().int().min(0).max(10000).optional(),
  })
  .strict()
  .optional();

function extractRequestMeta(): { ipHash: string | null; userAgent: string | null } {
  try {
    const req = getRequest();
    const forwarded = req.headers.get("x-forwarded-for") ?? req.headers.get("cf-connecting-ip");
    const ip = forwarded?.split(",")[0]?.trim() || null;
    const ua = req.headers.get("user-agent")?.slice(0, 300) || null;
    return {
      ipHash: ip ? hashAuditIdentifier(ip) : null,
      userAgent: ua,
    };
  } catch {
    return { ipHash: null, userAgent: null };
  }
}

export const logFailedAuthAttempt = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => failedAuthSchema.parse(input))
  .handler(async ({ data }): Promise<{ logged: boolean }> => {
    try {
      const { ipHash, userAgent } = extractRequestMeta();
      const targetEmailHash = data.email ? hashAuditIdentifier(data.email) : null;
      const details: JsonObject = {
        stage: data.stage,
        reason: data.reason.slice(0, 200),
      };
      await recordAuthAuditEvent({
        eventType: data.stage === "otp_request" ? "login_failed" : "otp_failed",
        targetEmailHash,
        ipHash,
        userAgent,
        details,
      });
      return { logged: true };
    } catch {
      // Never block or leak internal DB state during authentication failures
      return { logged: false };
    }
  });

export const logIdleSessionExpiry = createServerFn({ method: "POST" })
  .middleware([requireManagementStagingAuth])
  .handler(async ({ context }): Promise<{ logged: boolean }> => {
    try {
      const actor = verifiedActor(context);
      const { ipHash, userAgent } = extractRequestMeta();
      await recordAuthAuditEvent({
        eventType: "session_idle_expired",
        userId: actor.actorId,
        actorId: actor.actorId,
        ipHash,
        userAgent,
        details: { idle_minutes: 30 },
      });
      return { logged: true };
    } catch {
      return { logged: false };
    }
  });

export const logWorkspaceFileAccess = createServerFn({ method: "POST" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => fileAccessSchema.parse(input))
  .handler(async ({ data, context }): Promise<{ logged: boolean }> => {
    try {
      const actor = verifiedActor(context);
      const { ipHash, userAgent } = extractRequestMeta();
      const metadata: JsonObject = {};
      if (ipHash) metadata["ip_hash"] = ipHash;
      if (userAgent) metadata["user_agent"] = userAgent;
      const logged = await recordFileAccess(actor, {
        matterId: data.matterId,
        accessType: data.accessType,
        metadata,
      });
      return { logged };
    } catch {
      return { logged: false };
    }
  });

export const listWorkspaceAuditEventsV2 = createServerFn({ method: "POST" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => auditV2QuerySchema.parse(input))
  .handler(async ({ data, context }): Promise<AuditEventsV2Response> => {
    const actor = verifiedActor(context);
    return dbListWorkspaceAuditEventsV2(actor, {
      channel: data?.channel ?? null,
      action: data?.action ?? null,
      actorFilter: data?.actorFilter ?? null,
      matterId: data?.matterId ?? null,
      fromTs: data?.fromTs ?? null,
      toTs: data?.toTs ?? null,
      limit: data?.limit ?? 50,
      offset: data?.offset ?? 0,
    });
  });
