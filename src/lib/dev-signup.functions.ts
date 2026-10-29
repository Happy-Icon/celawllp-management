import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const schema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(6).max(128),
  full_name: z.string().trim().min(1).max(120),
});

/**
 * TEMPORARY (build phase): open account creation so the firm can inspect progress.
 * Creates a confirmed user; the first account becomes admin via the handle_new_user trigger.
 * Remove before go-live (see roadmap.md "Security layer").
 */
export const devCreateAccount = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => schema.parse(input))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { count } = await supabaseAdmin.from("profiles").select("id", { count: "exact", head: true });
    if ((count ?? 0) >= 4) throw new Error("The firm plan supports up to 4 users.");
    const { error } = await supabaseAdmin.auth.admin.createUser({
      email: data.email,
      password: data.password,
      email_confirm: true,
      user_metadata: { full_name: data.full_name },
    });
    if (error) throw new Error(error.message);
    return { ok: true };
  });
