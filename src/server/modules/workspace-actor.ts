import { z } from "zod";
import type { WorkspaceActorContext } from "@/server/management-db.server";

export function verifiedActor(context: {
  userId: unknown;
  claims: { aal?: unknown; iat?: unknown };
}): WorkspaceActorContext {
  const actorId = z.string().uuid().safeParse(context.userId);
  const issuedAt =
    typeof context.claims.iat === "number"
      ? context.claims.iat
      : typeof context.claims.iat === "string" && /^\d+$/.test(context.claims.iat)
        ? Number(context.claims.iat)
        : Number.NaN;
  if (!actorId.success || !Number.isSafeInteger(issuedAt)) {
    throw new Error("Verified workspace identity is required.");
  }
  return {
    actorId: actorId.data,
    assuranceLevel:
      context.claims.aal === "aal1" || context.claims.aal === "aal2" ? context.claims.aal : null,
    issuedAt,
  };
}
