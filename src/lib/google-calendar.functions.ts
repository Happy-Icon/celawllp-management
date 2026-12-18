import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { addMinutesIso, parseNairobiDateTime } from "@/lib/google-calendar-utils";
import { GOOGLE_CALENDAR_SYNC_ENABLED } from "@/lib/google-calendar-config";

function resolveTrustedAppOrigin(): string {
  const raw = process.env["MANAGEMENT_APP_URL"]?.trim() || "https://app.celawllp.com";
  return new URL(raw).origin;
}

function assertAllowedRedirectUri(redirectUri: string): void {
  const parsed = new URL(redirectUri);
  const trustedOrigin = resolveTrustedAppOrigin();
  const isLocalDev =
    process.env["NODE_ENV"] !== "production" &&
    (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");
  if ((parsed.origin !== trustedOrigin && !isLocalDev) || parsed.pathname !== "/google-calendar-callback") {
    throw new Error("Invalid Google Calendar redirect URI.");
  }
}

function sanitizeReturnTo(returnTo?: string): string {
  if (!returnTo) return "/settings";
  if (!returnTo.startsWith("/") || returnTo.startsWith("//") || returnTo.includes("://")) {
    throw new Error("Invalid return path.");
  }
  return returnTo;
}

const startAuthSchema = z.object({
  redirectUri: z.string().url().max(500),
  returnTo: z.string().startsWith("/").max(200).optional(),
});

const completeAuthSchema = z.object({
  code: z.string().min(4).max(2048),
  state: z.string().min(8).max(256),
  appOrigin: z.string().url().max(300).optional(),
});

const syncEntitySchema = z.object({
  entityType: z.enum(["court_attendance", "consultation", "reminder"]),
  entityId: z.string().uuid(),
  includeClientInvite: z.boolean().optional(),
  appOrigin: z.string().url().max(300).optional(),
});

const conflictCheckSchema = z.object({
  advocateId: z.string().uuid(),
  startIso: z.string().min(10).max(64).optional(),
  dateStr: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  timeStr: z.string().min(3).max(40).optional(),
  durationMinutes: z.number().int().min(15).max(480).default(60),
});

const syncNowSchema = z.object({
  appOrigin: z.string().url().max(300).optional(),
});

/** Returns current user's Google Calendar connection status (never exposes OAuth tokens). */
export const getGoogleCalendarStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    if (!GOOGLE_CALENDAR_SYNC_ENABLED) {
      return {
        configured: false,
        missingEnv: [],
        connected: false,
        googleEmail: null,
        calendarSummary: null,
        syncEnabled: false,
        lastSyncedAt: null,
        lastError: null,
        needsReconnect: false,
        syncedEventsCount: 0,
      };
    }
    const { data: isMember } = await context.supabase.rpc("is_firm_member", {
      _user_id: context.userId,
    });
    if (!isMember) throw new Error("Unauthorized");

    const { getGoogleCalendarConfigStatus } = await import("@/lib/google-calendar.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const config = getGoogleCalendarConfigStatus();

    const [{ data: conn }, { count: syncedCount }] = await Promise.all([
      supabaseAdmin
        .from("google_calendar_connections")
        .select(
          "google_email, calendar_summary, sync_enabled, last_synced_at, last_error, created_at",
        )
        .eq("user_id", context.userId)
        .maybeSingle(),
      supabaseAdmin
        .from("google_calendar_events")
        .select("id", { count: "exact", head: true })
        .eq("user_id", context.userId),
    ]);

    return {
      configured: config.configured,
      missingEnv: config.missing,
      connected: Boolean(conn),
      googleEmail: conn?.google_email ?? null,
      calendarSummary: conn?.calendar_summary ?? null,
      syncEnabled: conn?.sync_enabled ?? false,
      lastSyncedAt: conn?.last_synced_at ?? null,
      lastError: conn?.last_error ?? null,
      needsReconnect: Boolean(
        conn?.last_error && /invalid_grant|expired|revoked|reconnect/i.test(conn.last_error),
      ),
      syncedEventsCount: syncedCount ?? 0,
    };
  });

/** Initiates Google Workspace OAuth flow and stores a short-lived state nonce server-side. */
export const startGoogleCalendarAuth = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => startAuthSchema.parse(input))
  .handler(async ({ data, context }) => {
    if (!GOOGLE_CALENDAR_SYNC_ENABLED)
      throw new Error("Google Calendar sync is disabled pending firm approval.");
    assertAllowedRedirectUri(data.redirectUri);
    const safeReturnTo = sanitizeReturnTo(data.returnTo);

    const { buildGoogleAuthUrl, generateOAuthState } = await import("@/lib/google-calendar.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const state = generateOAuthState();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

    // Clean up expired states for this user, then insert fresh nonce
    await supabaseAdmin
      .from("google_oauth_states")
      .delete()
      .or(`user_id.eq.${context.userId},expires_at.lt.${new Date().toISOString()}`);

    const { error } = await supabaseAdmin.from("google_oauth_states").insert({
      state,
      user_id: context.userId,
      redirect_uri: data.redirectUri,
      return_to: safeReturnTo,
      expires_at: expiresAt,
    });
    if (error) throw new Error("Could not initialize Google Calendar authorization.");

    const authUrl = buildGoogleAuthUrl({
      state,
      redirectUri: data.redirectUri,
    });

    return { authUrl };
  });

/** Exchanges Google OAuth code for tokens, creates "C & E Law Diary" calendar, and backfills upcoming events. */
export const completeGoogleCalendarAuth = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => completeAuthSchema.parse(input))
  .handler(async ({ data, context }) => {
    if (!GOOGLE_CALENDAR_SYNC_ENABLED)
      throw new Error("Google Calendar sync is disabled pending firm approval.");

    const {
      backfillUpcomingEventsForUser,
      encryptToken,
      ensureDiaryCalendar,
      exchangeCodeForTokens,
      fetchGoogleUserEmail,
    } = await import("@/lib/google-calendar.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: stateRow, error: stateErr } = await supabaseAdmin
      .from("google_oauth_states")
      .delete()
      .eq("state", data.state)
      .eq("user_id", context.userId)
      .select("*")
      .maybeSingle();

    if (stateErr || !stateRow) {
      throw new Error(
        "OAuth session expired or invalid. Please click Connect Google Calendar again.",
      );
    }

    if (new Date(stateRow.expires_at).getTime() < Date.now()) {
      throw new Error("OAuth authorization timed out. Please try connecting again.");
    }

    const tokens = await exchangeCodeForTokens({
      code: data.code,
      redirectUri: stateRow.redirect_uri,
    });

    const { data: existingConn } = await supabaseAdmin
      .from("google_calendar_connections")
      .select("refresh_token_enc, calendar_id")
      .eq("user_id", context.userId)
      .maybeSingle();

    const refreshTokenEnc = tokens.refresh_token
      ? encryptToken(tokens.refresh_token)
      : existingConn?.refresh_token_enc;

    if (!refreshTokenEnc) {
      throw new Error(
        "Google did not return a refresh token. Remove this app from your Google Account permissions and reconnect.",
      );
    }

    const googleEmail = await fetchGoogleUserEmail(tokens.access_token);
    const diary = await ensureDiaryCalendar(tokens.access_token, existingConn?.calendar_id);
    const expiresAt = new Date(
      Date.now() + Math.max(60, (tokens.expires_in ?? 3600) - 60) * 1000,
    ).toISOString();

    const { error: upsertErr } = await supabaseAdmin.from("google_calendar_connections").upsert(
      {
        user_id: context.userId,
        google_email: googleEmail,
        calendar_id: diary.id,
        calendar_summary: diary.summary,
        access_token_enc: encryptToken(tokens.access_token),
        refresh_token_enc: refreshTokenEnc,
        token_expires_at: expiresAt,
        scope: tokens.scope ?? "",
        sync_enabled: true,
        last_error: null,
      },
      { onConflict: "user_id" },
    );
    if (upsertErr) throw new Error("Could not save Google Calendar connection.");

    const appOrigin = resolveTrustedAppOrigin();
    const synced = await backfillUpcomingEventsForUser(context.userId, appOrigin);

    return {
      googleEmail,
      calendarSummary: diary.summary,
      returnTo: stateRow.return_to || "/settings",
      synced,
    };
  });

/** Disconnects the current user's Google Calendar and revokes the stored OAuth token. */
export const disconnectGoogleCalendar = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    if (!GOOGLE_CALENDAR_SYNC_ENABLED)
      throw new Error("Google Calendar sync is disabled pending firm approval.");
    const { data: isMember } = await context.supabase.rpc("is_firm_member", {
      _user_id: context.userId,
    });
    if (!isMember) throw new Error("Unauthorized");

    const { decryptToken, revokeGoogleToken } = await import("@/lib/google-calendar.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: conn } = await supabaseAdmin
      .from("google_calendar_connections")
      .select("refresh_token_enc")
      .eq("user_id", context.userId)
      .maybeSingle();

    if (conn?.refresh_token_enc) {
      try {
        await revokeGoogleToken(decryptToken(conn.refresh_token_enc));
      } catch {
        // Ignore decrypt/revoke issues on disconnect
      }
    }

    await supabaseAdmin.from("google_calendar_events").delete().eq("user_id", context.userId);
    await supabaseAdmin.from("google_calendar_connections").delete().eq("user_id", context.userId);

    return { disconnected: true };
  });

/** Re-syncs all upcoming court dates, consultations, and reminders for the current user. */
export const syncMyGoogleCalendar = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => syncNowSchema.parse(input ?? {}))
  .handler(async ({ context }) => {
    if (!GOOGLE_CALENDAR_SYNC_ENABLED) {
      return { synced: { courtAttendances: 0, consultations: 0, reminders: 0 }, disabled: true };
    }

    const { backfillUpcomingEventsForUser, getActiveConnectionForUser } =
      await import("@/lib/google-calendar.server");
    const conn = await getActiveConnectionForUser(context.userId);
    if (!conn) throw new Error("Google Calendar is not connected.");

    const synced = await backfillUpcomingEventsForUser(context.userId, resolveTrustedAppOrigin());
    return { synced };
  });

/**
 * Syncs a single portal entity (court attendance, consultation, or reminder) to its assigned advocate's
 * Google Calendar. Designed to be fault-tolerant so portal saves still succeed if Google is offline.
 */
export const syncCalendarEntity = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => syncEntitySchema.parse(input))
  .handler(async ({ data, context }) => {
    if (!GOOGLE_CALENDAR_SYNC_ENABLED) {
      return { synced: false, meetUrl: null, skippedReason: "calendar_sync_disabled" };
    }

    const { data: isAdmin } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });

    if (!isAdmin) {
      const table =
        data.entityType === "court_attendance"
          ? "court_attendances"
          : data.entityType === "consultation"
            ? "consultations"
            : "reminder_schedules";
      const { data: accessible, error: accessErr } = await context.supabase
        .from(table)
        .select("id")
        .eq("id", data.entityId)
        .maybeSingle();
      if (accessErr || !accessible) {
        throw new Error("Unauthorized");
      }
    }

    const appOrigin = resolveTrustedAppOrigin();
    const { syncConsultationToGoogle, syncCourtAttendanceToGoogle, syncReminderToGoogle } =
      await import("@/lib/google-calendar.server");

    try {
      if (data.entityType === "court_attendance") {
        return await syncCourtAttendanceToGoogle(data.entityId, appOrigin);
      }
      if (data.entityType === "consultation") {
        return await syncConsultationToGoogle(data.entityId, {
          includeClientInvite: data.includeClientInvite,
          appOrigin,
        });
      }
      return await syncReminderToGoogle(data.entityId, appOrigin);
    } catch (err) {
      console.error("[syncCalendarEntity] failed:", data.entityType, data.entityId, err);
      return {
        synced: false,
        meetUrl: null,
        skippedReason: "sync_failed",
      };
    }
  });

/**
 * Queries Google FreeBusy across an advocate's Primary and "C & E Law Diary" calendars
 * to surface soft conflict warnings before confirming a consultation or court date.
 */
export const checkAdvocateCalendarConflict = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => conflictCheckSchema.parse(input))
  .handler(async ({ data, context }) => {
    if (!GOOGLE_CALENDAR_SYNC_ENABLED)
      return { connected: false, hasConflict: false, conflicts: [] };

    const isSelf = data.advocateId === context.userId;
    if (!isSelf) {
      const { data: isAdmin } = await context.supabase.rpc("has_role", {
        _user_id: context.userId,
        _role: "admin",
      });
      if (!isAdmin) throw new Error("Unauthorized");
    }

    let startIso = data.startIso;
    if (!startIso && data.dateStr && data.timeStr) {
      const dt = parseNairobiDateTime(data.dateStr, data.timeStr);
      if (!dt) return { connected: false, hasConflict: false, conflicts: [] };
      startIso = dt.toISOString();
    }
    if (!startIso) return { connected: false, hasConflict: false, conflicts: [] };

    const endIso = addMinutesIso(startIso, data.durationMinutes);
    const { queryAdvocateFreeBusy } = await import("@/lib/google-calendar.server");

    try {
      return await queryAdvocateFreeBusy({
        advocateId: data.advocateId,
        startIso,
        endIso,
        includePrimary: isSelf,
      });
    } catch (err) {
      console.error("[checkAdvocateCalendarConflict] failed:", err);
      return { connected: false, hasConflict: false, conflicts: [] };
    }
  });
