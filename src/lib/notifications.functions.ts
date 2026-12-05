import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const notifySchema = z.object({
  template: z.enum(["consultation-confirmed", "consultation-rescheduled", "consultation-cancelled"]),
  to: z.string().email(),
  clientName: z.string().min(1).max(120),
  practiceArea: z.string().min(1).max(80),
  preferredDate: z.string().min(4).max(40),
  preferredTime: z.string().min(2).max(40),
  advocateName: z.string().max(120).optional(),
  note: z.string().max(500).optional(),
});

/** Server-only bridge invoking the internal `send-email` Supabase Edge Function. */
export const notifyConsultationUpdate = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => notifySchema.parse(input))
  .handler(async ({ data, context }) => {
    const { data: isMember } = await context.supabase.rpc("is_firm_member", { _user_id: context.userId });
    if (!isMember) throw new Error("Unauthorized");

    const supabaseUrl = process.env["SUPABASE_URL"] || process.env["VITE_SUPABASE_URL"];
    const secret = process.env["INTERNAL_EMAIL_SECRET"] || process.env["SUPABASE_SERVICE_ROLE_KEY"];
    if (!supabaseUrl || !secret) {
      return { sent: false, skipped: true };
    }

    const res = await fetch(`${supabaseUrl.replace(/\/+$/, "")}/functions/v1/send-email`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-internal-email-secret": secret,
      },
      body: JSON.stringify(data),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      console.error("[notifyConsultationUpdate] send-email failed:", res.status, body);
      return { sent: false };
    }

    return { sent: true };
  });
