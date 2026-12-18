import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { detectAllowedDocumentFile } from "@/lib/file-signature";
import { EVIDENCE_MAX_BYTES, EVIDENCE_TYPES, PAYMENT_METHODS } from "@/lib/payment-rules";

const methodSchema = z.enum(PAYMENT_METHODS.map((m) => m.value) as [string, ...string[]]);
const evidencePathSchema = z
  .string()
  .regex(
    /^payments\/(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/evidence\.(jpg|png|webp|pdf)$/,
  );

/**
 * Uploads payment evidence (e.g. an M-Pesa screenshot) to the private
 * `documents` bucket via the service-role client.
 *
 * Direct browser uploads are restricted to AAL2 administrators by storage
 * policy, which left advocates unable to record M-Pesa payments at all
 * (evidence is mandatory for that method). Routing the upload through the
 * server lets any active firm member (admin or advocate — enforced by
 * `requireSupabaseAuth`) attach evidence, while *reading* evidence stays
 * administrator-only. The file's real type is verified from its signature,
 * not the client-supplied MIME type.
 */
export const uploadPaymentEvidence = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => {
    if (!(input instanceof FormData)) {
      throw new Error("Multipart payment evidence payload is required.");
    }
    return input;
  })
  .handler(async ({ data, context }) => {
    const method = methodSchema.parse(data.get("method"));
    const fileEntry = data.get("file");
    if (!(fileEntry instanceof File)) {
      throw new Error("A payment evidence file is required.");
    }
    if (fileEntry.size < 1 || fileEntry.size > EVIDENCE_MAX_BYTES) {
      throw new Error("Use a JPG, PNG or WebP image, or a PDF, of 5 MB or smaller.");
    }

    const bytes = new Uint8Array(await fileEntry.arrayBuffer());
    const detected = detectAllowedDocumentFile(bytes, fileEntry.name, EVIDENCE_MAX_BYTES);
    if (!detected || !EVIDENCE_TYPES.includes(detected.mimeType)) {
      throw new Error("Use a JPG, PNG or WebP image, or a PDF, of 5 MB or smaller.");
    }
    if (method === "mpesa" && !detected.mimeType.startsWith("image/")) {
      throw new Error("M-Pesa evidence must be an image (JPG, PNG or WebP).");
    }

    const storagePath = `payments/${context.userId}/${crypto.randomUUID()}/evidence.${detected.extension}`;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.storage
      .from("documents")
      .upload(storagePath, bytes, { contentType: detected.mimeType, upsert: false });
    if (error) throw new Error("Payment evidence upload failed. Please try again.");

    return { path: storagePath, mimeType: detected.mimeType };
  });

/**
 * Best-effort cleanup of an uploaded evidence file whose payment insert
 * subsequently failed, so orphaned screenshots don't accumulate. Refuses to
 * remove a file that is already referenced by a recorded payment or owned by
 * another user.
 */
export const removePaymentEvidence = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ path: evidencePathSchema }).strict().parse(input))
  .handler(async ({ data, context }) => {
    const parts = data.path.split("/");
    const uploaderId = parts.length === 4 ? parts[1] : null;
    if (uploaderId !== context.userId) {
      const { data: isAdmin } = await context.supabase.rpc("has_role", {
        _user_id: context.userId,
        _role: "admin",
      });
      if (!isAdmin) return { removed: false };
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: referenced, error: lookupError } = await supabaseAdmin
      .from("payments")
      .select("id")
      .eq("evidence_path", data.path)
      .maybeSingle();
    if (lookupError || referenced) return { removed: false };

    const { error } = await supabaseAdmin.storage.from("documents").remove([data.path]);
    return { removed: !error };
  });
