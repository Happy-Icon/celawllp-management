import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { companyEmailSchema } from "@/lib/auth-rules";

const inviteSchema = z.object({
  email: companyEmailSchema,
  full_name: z.string().trim().min(2, "Enter full name").max(120),
  title: z.string().trim().max(120).optional(),
  role: z.enum(["admin", "advocate", "staff"]),
  redirectTo: z.string().url().max(500),
});

const resendSchema = z.object({
  email: companyEmailSchema,
  redirectTo: z.string().url().max(500),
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
      .eq("is_active", true);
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
      redirectTo: data.redirectTo,
    });
    if (error) throw new Error(error.message);

    const id = res.user.id;
    const { error: delErr } = await supabaseAdmin.from("user_roles").delete().eq("user_id", id);
    if (delErr) throw new Error(delErr.message);
    const { error: insErr } = await supabaseAdmin.from("user_roles").insert({ user_id: id, role: data.role });
    if (insErr) throw new Error(insErr.message);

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
      redirectTo: data.redirectTo,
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

    const map: Record<string, { lastSignInAt: string | null; emailConfirmedAt: string | null }> = {};
    for (const u of data.users) {
      map[u.id] = {
        lastSignInAt: u.last_sign_in_at ?? null,
        emailConfirmedAt: u.email_confirmed_at ?? null,
      };
    }
    return map;
  });
