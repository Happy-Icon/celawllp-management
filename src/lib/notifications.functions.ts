import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { matterTypeLabel } from "@/lib/charge-categories";
import { formatBookingReference } from "@/lib/consultation-email";

function sanitizeMeetUrl(url?: string | null): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol === "https:" && parsed.hostname === "meet.google.com") {
      return parsed.toString();
    }
    return undefined;
  } catch {
    return undefined;
  }
}

const notifySchema = z.object({
  consultationId: z.string().uuid(),
  template: z.enum([
    "consultation-confirmed",
    "consultation-rescheduled",
    "consultation-cancelled",
  ]),
  meetUrl: z.string().url().nullable().optional(),
});

/** Server-only bridge invoking the internal `send-email` Supabase Edge Function for both client and assigned advocate. */
export const notifyConsultationUpdate = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => notifySchema.parse(input))
  .handler(async ({ data, context }) => {
    const { data: consultation, error: consultationErr } = await context.supabase
      .from("consultations")
      .select(
        "id, client_name, client_email, client_phone, practice_area, practice_area_label, preferred_date, preferred_time, notes, google_meet_url, assigned_advocate, status",
      )
      .eq("id", data.consultationId)
      .maybeSingle();
    if (consultationErr || !consultation)
      throw new Error("Consultation not found or access denied.");

    const { data: isAdmin } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    if (!isAdmin && consultation.assigned_advocate !== context.userId) {
      throw new Error("Only the assigned lawyer or an administrator can notify this client.");
    }

    const expectedStatus = {
      "consultation-confirmed": "confirmed",
      "consultation-rescheduled": "rescheduled",
      "consultation-cancelled": "cancelled",
    }[data.template];
    if (consultation.status !== expectedStatus) {
      throw new Error("The consultation status does not match the requested notification.");
    }

    let advocateName: string | undefined;
    let advocateEmail: string | undefined;
    if (consultation.assigned_advocate) {
      const { data: advocate } = await context.supabase
        .from("profiles")
        .select("full_name")
        .eq("id", consultation.assigned_advocate)
        .maybeSingle();
      advocateName = advocate?.full_name || undefined;

      try {
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { data: authUser } = await supabaseAdmin.auth.admin.getUserById(
          consultation.assigned_advocate,
        );
        advocateEmail = authUser.user?.email || undefined;
      } catch {
        advocateEmail = undefined;
      }
    }

    const supabaseUrl = process.env["SUPABASE_URL"] || process.env["VITE_SUPABASE_URL"];
    const secret = process.env["INTERNAL_EMAIL_SECRET"];
    if (!supabaseUrl || !secret) {
      return { sent: false, skipped: true };
    }

    const endpoint = `${supabaseUrl.replace(/\/+$/, "")}/functions/v1/send-email`;
    const bookingReference = formatBookingReference(consultation.id);
    const practiceAreaDisplay =
      consultation.practice_area_label || matterTypeLabel(consultation.practice_area);
    const effectiveMeetUrl =
      sanitizeMeetUrl(consultation.google_meet_url) ?? sanitizeMeetUrl(data.meetUrl);
    const firmReplyTo = process.env["FIRM_NOTIFICATION_EMAIL"] || "info@celawllp.com";
    const portalBase = (process.env["MANAGEMENT_APP_URL"] || "https://app.celawllp.com").replace(
      /\/+$/,
      "",
    );
    const portalUrl = `${portalBase}/consultations`;

    const dispatch = (body: Record<string, unknown>) =>
      fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-internal-email-secret": secret,
        },
        body: JSON.stringify(body),
      });

    const requests: Array<Promise<Response>> = [
      dispatch({
        template: data.template,
        to: consultation.client_email,
        replyTo: advocateEmail || firmReplyTo,
        recipientRole: "client",
        bookingReference,
        clientName: consultation.client_name,
        clientEmail: consultation.client_email,
        clientPhone: consultation.client_phone,
        practiceArea: practiceAreaDisplay,
        preferredDate: consultation.preferred_date,
        preferredTime: consultation.preferred_time,
        advocateName,
        meetUrl: effectiveMeetUrl,
      }),
    ];

    if (advocateEmail) {
      requests.push(
        dispatch({
          template: data.template,
          to: advocateEmail,
          replyTo: consultation.client_email,
          recipientRole: "advocate",
          bookingReference,
          clientName: consultation.client_name,
          clientEmail: consultation.client_email,
          clientPhone: consultation.client_phone,
          practiceArea: practiceAreaDisplay,
          preferredDate: consultation.preferred_date,
          preferredTime: consultation.preferred_time,
          advocateName,
          notes: consultation.notes ?? undefined,
          meetUrl: effectiveMeetUrl,
          portalUrl,
        }),
      );
    }

    const results = await Promise.allSettled(requests);
    const clientRes = results[0];
    if (clientRes?.status !== "fulfilled" || !clientRes.value.ok) {
      console.error(
        "[notifyConsultationUpdate] send-email failed:",
        clientRes?.status === "fulfilled" ? clientRes.value.status : "network_error",
      );
      return { sent: false };
    }

    return { sent: true };
  });
