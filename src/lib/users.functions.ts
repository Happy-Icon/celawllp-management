import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  requireAuthenticatedUser,
  requireSupabaseAuth,
} from "@/integrations/supabase/auth-middleware";
import { companyEmailSchema } from "@/lib/auth-rules";

const inviteSchema = z.object({
  email: companyEmailSchema,
  full_name: z.string().trim().min(2, "Enter full name").max(120),
  title: z.string().trim().max(120).optional(),
  role: z.enum(["admin", "advocate", "secretary"]),
});

const resendSchema = z.object({ email: companyEmailSchema });

const applicationSchema = z.object({
  fullName: z.string().trim().min(2, "Enter your full name.").max(120),
  phone: z.string().trim().max(40).optional(),
  applicationStatement: z
    .string()
    .trim()
    .min(20, "Please provide at least 20 characters.")
    .max(4000),
});

const reviewApplicationSchema = z.object({
  applicationId: z.string().uuid(),
  decision: z.enum(["approved", "rejected"]),
});

function managementAuthCallbackUrl(): string {
  const configuredUrl = process.env["MANAGEMENT_APP_URL"];
  if (!configuredUrl)
    throw new Error("MANAGEMENT_APP_URL is required for secure invitation links.");
  const managementUrl = new URL(configuredUrl);
  const isLocal = managementUrl.hostname === "localhost" || managementUrl.hostname === "127.0.0.1";
  if (managementUrl.protocol !== "https:" && !isLocal) {
    throw new Error("MANAGEMENT_APP_URL must use HTTPS outside local development.");
  }
  return new URL("/auth-callback", managementUrl.origin).toString();
}

async function sendInternalEmail(payload: Record<string, unknown>): Promise<boolean> {
  const supabaseUrl = process.env["SUPABASE_URL"] || process.env["VITE_SUPABASE_URL"];
  const secret = process.env["INTERNAL_EMAIL_SECRET"];
  if (!supabaseUrl || !secret) return false;

  try {
    const response = await fetch(`${supabaseUrl.replace(/\/+$/, "")}/functions/v1/send-email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-internal-email-secret": secret },
      body: JSON.stringify(payload),
    });
    if (!response.ok)
      console.error("[users.functions] Internal email delivery failed:", response.status);
    return response.ok;
  } catch (error) {
    console.error(
      "[users.functions] Internal email request failed:",
      error instanceof Error ? error.name : "UnknownError",
    );
    return false;
  }
}

/** A verified, unassigned account may submit a lawyer application. */
export const submitLawyerApplication = createServerFn({ method: "POST" })
  .middleware([requireAuthenticatedUser])
  .inputValidator((input: unknown) => applicationSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { data: applicationId, error } = await context.supabase.rpc("submit_lawyer_application", {
      _full_name: data.fullName,
      _phone: data.phone || null,
      _application_statement: data.applicationStatement,
    });
    if (error || !applicationId)
      throw new Error("Could not submit the application. Check the fields and try again.");

    const email = typeof context.claims.email === "string" ? context.claims.email : "";
    const notified = await sendInternalEmail({
      template: "lawyer-application-submitted",
      to: process.env["FIRM_NOTIFICATION_EMAIL"] || "info@celawllp.com",
      applicationName: data.fullName,
      applicationEmail: email,
    });
    return { applicationId, notified };
  });

/** Admin-only: returns the minimum fields needed to review pending applications. */
export const listPendingLawyerApplications = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data: isAdmin } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    if (!isAdmin) throw new Error("Only administrators can review lawyer applications.");

    const { data, error } = await context.supabase
      .from("lawyer_applications")
      .select("id, email, full_name, phone, application_statement, submitted_at")
      .eq("status", "pending")
      .order("submitted_at", { ascending: true });
    if (error) throw new Error("Could not load pending lawyer applications.");
    return data ?? [];
  });

/** Admin-only: atomically approves or rejects an application and sends a one-time activation link on approval. */
export const reviewLawyerApplication = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => reviewApplicationSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { data: isAdmin } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    if (!isAdmin) throw new Error("Only administrators can review lawyer applications.");

    const { data: reviewed, error } = await context.supabase.rpc("review_lawyer_application", {
      _application_id: data.applicationId,
      _decision: data.decision,
    });
    if (error || !reviewed || typeof reviewed !== "object" || Array.isArray(reviewed)) {
      throw new Error("Could not complete the application review.");
    }

    const application = reviewed as { email?: unknown; fullName?: unknown; status?: unknown };
    if (data.decision !== "approved" || typeof application.email !== "string") {
      return { status: data.decision, activationSent: false };
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: linkData, error: linkError } = await supabaseAdmin.auth.admin.generateLink({
      type: "magiclink",
      email: application.email,
      options: { redirectTo: managementAuthCallbackUrl() },
    });
    if (linkError || !linkData.properties.action_link) {
      console.error(
        "[users.functions] Could not create lawyer activation link:",
        linkError?.name ?? "UnknownError",
      );
      return { status: "approved", activationSent: false };
    }

    const activationSent = await sendInternalEmail({
      template: "lawyer-application-approved",
      to: application.email,
      applicationName:
        typeof application.fullName === "string" ? application.fullName : "Applicant",
      applicationEmail: application.email,
      actionLink: linkData.properties.action_link,
    });
    return { status: "approved", activationSent };
  });

/** Admin-only: invites a @celawllp.com firm user, sends invite email, and assigns their role. */
export const inviteFirmUser = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => inviteSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { data: isAdmin } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    if (!isAdmin) throw new Error("Only administrators can invite firm users.");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: capSetting } = await supabaseAdmin
      .from("app_settings")
      .select("value")
      .eq("key", "max_active_users")
      .maybeSingle();

    const maxActiveUsers =
      typeof capSetting?.value === "number" && capSetting.value > 0
        ? capSetting.value
        : Number(capSetting?.value) || 15;

    const { count, error: countErr } = await supabaseAdmin
      .from("profiles")
      .select("id", { count: "exact", head: true })
      .eq("is_active", true)
      .eq("account_status", "active");
    if (countErr) throw new Error(countErr.message);

    if ((count ?? 0) >= maxActiveUsers) {
      throw new Error(
        `Active seat limit (${maxActiveUsers}) reached. Deactivate an unused account or raise the limit in Settings.`,
      );
    }

    const { data: res, error } = await supabaseAdmin.auth.admin.inviteUserByEmail(data.email, {
      data: {
        full_name: data.full_name,
        title: data.title ?? null,
      },
      redirectTo: managementAuthCallbackUrl(),
    });
    if (error) throw new Error(error.message);

    const id = res.user.id;
    const { error: roleErr } = await context.supabase.rpc("set_user_role", {
      _target_user_id: id,
      _new_role: data.role,
    });
    if (roleErr) throw new Error("Could not assign the invited user's role.");

    const { error: statusErr } = await context.supabase.rpc("set_user_account_status", {
      _target_user_id: id,
      _account_status: "active",
    });
    if (statusErr) throw new Error("Could not activate the invited user's account.");

    return { id };
  });

/** Admin-only: re-sends the invitation email for an invited user who hasn't signed in yet. */
export const resendFirmInvite = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => resendSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { data: isAdmin } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    if (!isAdmin) throw new Error("Only administrators can resend invitations.");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.auth.admin.inviteUserByEmail(data.email, {
      redirectTo: managementAuthCallbackUrl(),
    });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Admin-only: returns invite acceptance / last sign-in timestamps for firm users. */
export const listFirmUserStatuses = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data: isAdmin } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    if (!isAdmin) throw new Error("Only administrators can view user statuses.");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({ perPage: 200 });
    if (error) throw new Error(error.message);

    const map: Record<string, { lastSignInAt: string | null; emailConfirmedAt: string | null }> =
      {};
    for (const u of data.users) {
      map[u.id] = {
        lastSignInAt: u.last_sign_in_at ?? null,
        emailConfirmedAt: u.email_confirmed_at ?? null,
      };
    }
    return map;
  });
