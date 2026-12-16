import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireManagementStagingAuth } from "@/integrations/supabase/auth-middleware";
import { verifiedActor } from "@/server/modules/workspace-actor";

const nullableText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((value) => value || null);

const diarySearchSchema = z
  .object({
    search: z.string().trim().max(120).optional().nullable(),
    responsibleAdvocate: z.string().uuid().optional().nullable(),
  })
  .strict();

const matterIdSchema = z.object({ matterId: z.string().uuid() }).strict();
const attendanceIdSchema = z.object({ attendanceId: z.string().uuid() }).strict();
const notificationIdSchema = z.object({ notificationId: z.string().uuid() }).strict();

const createDiaryEventSchema = z
  .object({
    matterId: z.string().uuid(),
    scheduledAt: z.string().datetime({ offset: true }),
    court: nullableText(160),
    venue: nullableText(160),
    purpose: z.string().trim().min(1).max(200),
    expectedStage: nullableText(80),
    expectedAction: z.string().trim().min(1).max(1000),
    externalCaseNumber: nullableText(120),
    requestId: z.string().uuid(),
  })
  .strict();

const recordAttendanceSchema = z
  .object({
    attendanceId: z.string().uuid(),
    outcome: z.enum(["proceeded", "adjourned", "mentioned"]),
    directions: nullableText(2000),
    nextAction: nullableText(1000),
    nextScheduledAt: z.string().datetime({ offset: true }).nullable(),
    note: z.string().trim().min(1).max(2000),
    requestId: z.string().uuid(),
  })
  .strict();

const inviteSecretarySchema = z
  .object({
    matterId: z.string().uuid(),
    secretaryId: z.string().uuid(),
    requestId: z.string().uuid(),
  })
  .strict();

const decideInviteSchema = z
  .object({
    accessId: z.string().uuid(),
    approve: z.boolean(),
    requestId: z.string().uuid(),
  })
  .strict();

const requestRevocationSchema = z
  .object({
    accessId: z.string().uuid(),
    reason: z.string().trim().min(1).max(1000),
    requestId: z.string().uuid(),
  })
  .strict();

const decideRevocationSchema = z
  .object({
    accessRequestId: z.string().uuid(),
    approve: z.boolean(),
    requestId: z.string().uuid(),
  })
  .strict();

const rescheduleDiaryEventSchema = z
  .object({
    attendanceId: z.string().uuid(),
    newScheduledAt: z.string().datetime({ offset: true }),
    court: nullableText(160),
    venue: nullableText(160),
    purpose: z.string().trim().min(1).max(200),
    expectedStage: nullableText(80),
    expectedAction: z.string().trim().min(1).max(1000),
    reason: z.string().trim().min(3).max(500),
    requestId: z.string().uuid(),
  })
  .strict();

const cancelDiaryEventSchema = z
  .object({
    attendanceId: z.string().uuid(),
    reason: z.string().trim().min(3).max(500),
    requestId: z.string().uuid(),
  })
  .strict();

const feeTaskFilterSchema = z
  .object({
    responsibleAdvocate: z.string().uuid().optional().nullable(),
  })
  .strict()
  .optional();

async function safely<T>(operation: () => Promise<T>, label: string): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    console.error(
      `[${label}] request denied:`,
      error instanceof Error ? error.name : "UnknownError",
    );
    throw new Error("The requested court diary operation is unavailable.");
  }
}

export const listCourtDiary = createServerFn({ method: "GET" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => diarySearchSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () =>
        (await import("@/server/management-db.server")).listCourtDiary(
          actor,
          data.search ?? null,
          data.responsibleAdvocate ?? null,
        ),
      "listCourtDiary",
    );
  });

export const createCourtDiaryEvent = createServerFn({ method: "POST" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => createDiaryEventSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    const created = await safely(
      async () =>
        (await import("@/server/management-db.server")).createCourtDiaryEvent(actor, data),
      "createCourtDiaryEvent",
    );
    try {
      const { syncCourtAttendanceToGoogle } = await import("@/lib/google-calendar.server");
      await syncCourtAttendanceToGoogle(created.attendance_id, process.env["MANAGEMENT_APP_URL"]);
    } catch {
      // Fault-tolerant Google Calendar bridge: local court diary save already succeeded.
    }
    return created;
  });

export const recordCourtAttendance = createServerFn({ method: "POST" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => recordAttendanceSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    const recorded = await safely(
      async () =>
        (await import("@/server/management-db.server")).recordCourtAttendance(actor, data),
      "recordCourtAttendance",
    );
    try {
      const { syncCourtAttendanceToGoogle } = await import("@/lib/google-calendar.server");
      const appOrigin = process.env["MANAGEMENT_APP_URL"];
      await syncCourtAttendanceToGoogle(data.attendanceId, appOrigin);
      if (recorded.follow_up_attendance_id) {
        await syncCourtAttendanceToGoogle(recorded.follow_up_attendance_id, appOrigin);
      }
    } catch {
      // Fault-tolerant Google Calendar bridge: local attendance history already saved.
    }
    return recorded;
  });

export const listCourtAttendanceHistory = createServerFn({ method: "GET" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => attendanceIdSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () =>
        (await import("@/server/management-db.server")).listCourtAttendanceHistory(
          actor,
          data.attendanceId,
        ),
      "listCourtAttendanceHistory",
    );
  });

export const listActiveSecretaries = createServerFn({ method: "GET" })
  .middleware([requireManagementStagingAuth])
  .handler(async ({ context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () => (await import("@/server/management-db.server")).listActiveSecretaries(actor),
      "listActiveSecretaries",
    );
  });

export const listFileSecretaryAccess = createServerFn({ method: "GET" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => matterIdSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () =>
        (await import("@/server/management-db.server")).listFileSecretaryAccess(
          actor,
          data.matterId,
        ),
      "listFileSecretaryAccess",
    );
  });

export const inviteSecretaryToFile = createServerFn({ method: "POST" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => inviteSecretarySchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () =>
        (await import("@/server/management-db.server")).inviteSecretaryToFile(actor, data),
      "inviteSecretaryToFile",
    );
  });

export const decideSecretaryFileInvite = createServerFn({ method: "POST" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => decideInviteSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () =>
        (await import("@/server/management-db.server")).decideSecretaryFileInvite(actor, data),
      "decideSecretaryFileInvite",
    );
  });

export const requestSecretaryAccessRevocation = createServerFn({ method: "POST" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => requestRevocationSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () =>
        (await import("@/server/management-db.server")).requestSecretaryAccessRevocation(
          actor,
          data,
        ),
      "requestSecretaryAccessRevocation",
    );
  });

export const decideSecretaryAccessRevocation = createServerFn({ method: "POST" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => decideRevocationSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () =>
        (await import("@/server/management-db.server")).decideSecretaryAccessRevocation(
          actor,
          data,
        ),
      "decideSecretaryAccessRevocation",
    );
  });

export const listWorkspaceNotifications = createServerFn({ method: "GET" })
  .middleware([requireManagementStagingAuth])
  .handler(async ({ context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () => (await import("@/server/management-db.server")).listWorkspaceNotifications(actor),
      "listWorkspaceNotifications",
    );
  });

export const markWorkspaceNotificationRead = createServerFn({ method: "POST" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => notificationIdSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () =>
        (await import("@/server/management-db.server")).markWorkspaceNotificationRead(
          actor,
          data.notificationId,
        ),
      "markWorkspaceNotificationRead",
    );
  });

export const listAttendanceFeeTasks = createServerFn({ method: "GET" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => feeTaskFilterSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () =>
        (await import("@/server/management-db.server")).listAttendanceFeeTasks(
          actor,
          data?.responsibleAdvocate ?? null,
        ),
      "listAttendanceFeeTasks",
    );
  });

export const rescheduleCourtDiaryEvent = createServerFn({ method: "POST" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => rescheduleDiaryEventSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    const updated = await safely(
      async () =>
        (await import("@/server/management-db.server")).rescheduleCourtDiaryEvent(actor, data),
      "rescheduleCourtDiaryEvent",
    );
    try {
      const { syncCourtAttendanceToGoogle } = await import("@/lib/google-calendar.server");
      await syncCourtAttendanceToGoogle(updated.attendance_id, process.env["MANAGEMENT_APP_URL"]);
    } catch {
      // Fault-tolerant Google Calendar bridge: local court diary reschedule already succeeded.
    }
    return updated;
  });

export const cancelCourtDiaryEvent = createServerFn({ method: "POST" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => cancelDiaryEventSchema.parse(input))
  .handler(async ({ data, context }) => {
    const actor = verifiedActor(context);
    const cancelled = await safely(
      async () =>
        (await import("@/server/management-db.server")).cancelCourtDiaryEvent(actor, data),
      "cancelCourtDiaryEvent",
    );
    try {
      const { syncCourtAttendanceToGoogle } = await import("@/lib/google-calendar.server");
      await syncCourtAttendanceToGoogle(cancelled.attendance_id, process.env["MANAGEMENT_APP_URL"]);
    } catch {
      // Fault-tolerant Google Calendar bridge: local cancellation already succeeded.
    }
    return cancelled;
  });

export const listPendingSecretaryAccess = createServerFn({ method: "GET" })
  .middleware([requireManagementStagingAuth])
  .handler(async ({ context }) => {
    const actor = verifiedActor(context);
    return safely(
      async () => (await import("@/server/management-db.server")).listPendingSecretaryAccess(actor),
      "listPendingSecretaryAccess",
    );
  });
