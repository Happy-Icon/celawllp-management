import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireManagementStagingAuth } from "@/integrations/supabase/auth-middleware";
import { verifiedActor } from "@/server/modules/workspace-actor";

const listRemindersSchema = z
  .object({
    matterId: z.string().uuid().optional().nullable(),
    status: z
      .enum(["pending", "processing", "sent", "retrying", "failed", "cancelled"])
      .optional()
      .nullable(),
    lawyerId: z.string().uuid().optional().nullable(),
    limit: z.number().int().min(1).max(250).optional(),
  })
  .strict()
  .optional();

const reminderIdSchema = z.object({ reminderId: z.string().uuid() }).strict();

const updateReminderScheduleSchema = z
  .object({
    leadDays: z.array(z.number().int().min(1).max(180)).min(1).max(8),
    sendTimeEat: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    fallbackUrgentEnabled: z.boolean(),
    resyncUpcoming: z.boolean(),
  })
  .strict();

async function safely<T>(operation: () => Promise<T>, label: string): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    console.error(
      `[${label}] request denied:`,
      error instanceof Error ? error.name : "UnknownError",
    );
    throw new Error("The requested reminder operation is unavailable.");
  }
}

export const listEmailReminders = createServerFn({ method: "GET" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => listRemindersSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () =>
        (await import("@/server/management-db.server")).listEmailReminders(actor, data ?? {}),
      "listEmailReminders",
    );
  });

export const retryEmailReminder = createServerFn({ method: "POST" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => reminderIdSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () =>
        (await import("@/server/management-db.server")).retryEmailReminder(actor, data.reminderId),
      "retryEmailReminder",
    );
  });

export const markAllWorkspaceNotificationsRead = createServerFn({ method: "POST" })
  .middleware([requireManagementStagingAuth])
  .handler(async ({ context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () =>
        (await import("@/server/management-db.server")).markAllWorkspaceNotificationsRead(actor),
      "markAllWorkspaceNotificationsRead",
    );
  });

export const triggerReminderDispatchNow = createServerFn({ method: "POST" })
  .middleware([requireManagementStagingAuth])
  .handler(async ({ context }) => {
    const actor = verifiedActor(context);
    return safely(async () => {
      const db = await import("@/server/management-db.server");
      const dashboard = await db.readWorkspaceDashboard(actor);
      if (dashboard.role !== "admin") {
        throw new Error("Only administrators can manually trigger reminder dispatch.");
      }

      const supabaseUrl = process.env["SUPABASE_URL"] || process.env["VITE_SUPABASE_URL"];
      const cronSecret = process.env["INTERNAL_CRON_SECRET"];
      if (!supabaseUrl || !cronSecret) {
        throw new Error("Reminder dispatch endpoint is not configured on this server.");
      }

      const response = await fetch(`${supabaseUrl.replace(/\/+$/, "")}/functions/v1/send-reminders`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-cron-secret": cronSecret,
        },
        body: JSON.stringify({}),
      });
      if (!response.ok) {
        throw new Error(`Reminder edge function returned ${response.status}.`);
      }
      const json = (await response.json()) as {
        ok?: boolean;
        workspaceRemindersSent?: number;
        workspaceRemindersFailed?: number;
        consultations?: number;
        diaryReminders?: number;
        errors?: number;
      };
      return {
        ok: Boolean(json.ok ?? true),
        workspaceRemindersSent: Number(json.workspaceRemindersSent ?? 0),
        workspaceRemindersFailed: Number(json.workspaceRemindersFailed ?? 0),
        consultations: Number(json.consultations ?? 0),
        diaryReminders: Number(json.diaryReminders ?? 0),
        errors: Number(json.errors ?? 0),
      };
    }, "triggerReminderDispatchNow");
  });

export const readReminderScheduleSettings = createServerFn({ method: "GET" })
  .middleware([requireManagementStagingAuth])
  .handler(async ({ context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () =>
        (await import("@/server/management-db.server")).readReminderScheduleSettings(actor),
      "readReminderScheduleSettings",
    );
  });

export const updateReminderScheduleSettings = createServerFn({ method: "POST" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => updateReminderScheduleSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () =>
        (await import("@/server/management-db.server")).updateReminderScheduleSettings(actor, data),
      "updateReminderScheduleSettings",
    );
  });
