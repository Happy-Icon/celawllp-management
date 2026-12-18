import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const downloadIcsSchema = z
  .object({
    appOrigin: z.string().url().max(300).optional(),
  })
  .strict()
  .optional();

export const getCalendarFeedStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data: isMember } = await context.supabase.rpc("is_firm_member", {
      _user_id: context.userId,
    });
    if (!isMember) throw new Error("Unauthorized");

    const { getCalendarFeedStatusForUser } = await import("@/server/calendar-feed.server");
    return getCalendarFeedStatusForUser(context.userId);
  });

export const enableOrRotateCalendarFeed = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data: isMember } = await context.supabase.rpc("is_firm_member", {
      _user_id: context.userId,
    });
    if (!isMember) throw new Error("Unauthorized");

    const { rotateCalendarFeedTokenForUser } = await import("@/server/calendar-feed.server");
    return rotateCalendarFeedTokenForUser(context.userId);
  });

export const disableCalendarFeed = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data: isMember } = await context.supabase.rpc("is_firm_member", {
      _user_id: context.userId,
    });
    if (!isMember) throw new Error("Unauthorized");

    const { disableCalendarFeedForUser } = await import("@/server/calendar-feed.server");
    await disableCalendarFeedForUser(context.userId);
    return { disabled: true };
  });

export const downloadMyCalendarIcs = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => downloadIcsSchema.parse(input))
  .handler(async ({ context }) => {
    const { data: isMember } = await context.supabase.rpc("is_firm_member", {
      _user_id: context.userId,
    });
    if (!isMember) throw new Error("Unauthorized");

    const trustedOrigin = new URL(
      process.env["MANAGEMENT_APP_URL"]?.trim() || "https://app.celawllp.com",
    ).origin;
    const { buildCalendarFeedIcsForUser } = await import("@/server/calendar-feed.server");
    const content = await buildCalendarFeedIcsForUser(context.userId, trustedOrigin);
    return {
      filename: `ce-law-diary-${new Date().toISOString().slice(0, 10)}.ics`,
      content,
    };
  });
