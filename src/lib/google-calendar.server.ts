// Server-only Google Calendar OAuth, AES-256-GCM token encryption, and Calendar API sync engine.
// Import dynamically inside server function handlers only.
import crypto from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  NAIROBI_TIMEZONE,
  buildConsultationEvent,
  buildCourtAttendanceEvent,
  buildReminderEvent,
  type GoogleEventPayload,
} from "@/lib/google-calendar-utils";

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const GOOGLE_USERINFO_URL = "https://www.googleapis.com/oauth2/v2/userinfo";
const GOOGLE_CALENDAR_API = "https://www.googleapis.com/calendar/v3";

export const GOOGLE_CALENDAR_SCOPES = [
  "https://www.googleapis.com/auth/calendar",
  "https://www.googleapis.com/auth/userinfo.email",
];

export const DIARY_CALENDAR_SUMMARY = "C & E Law Diary";

export function getGoogleCalendarConfigStatus(): { configured: boolean; missing: string[] } {
  const missing: string[] = [];
  if (!process.env["GOOGLE_CLIENT_ID"]?.trim()) missing.push("GOOGLE_CLIENT_ID");
  if (!process.env["GOOGLE_CLIENT_SECRET"]?.trim()) missing.push("GOOGLE_CLIENT_SECRET");
  if (!process.env["GOOGLE_TOKEN_ENCRYPTION_KEY"]?.trim()) missing.push("GOOGLE_TOKEN_ENCRYPTION_KEY");
  return { configured: missing.length === 0, missing };
}

function requireGoogleConfig() {
  const { configured, missing } = getGoogleCalendarConfigStatus();
  if (!configured) {
    throw new Error(`Google Calendar is not configured yet. Missing environment variable(s): ${missing.join(", ")}.`);
  }
  return {
    clientId: process.env["GOOGLE_CLIENT_ID"]!.trim(),
    clientSecret: process.env["GOOGLE_CLIENT_SECRET"]!.trim(),
    encryptionKey: process.env["GOOGLE_TOKEN_ENCRYPTION_KEY"]!.trim(),
  };
}

function deriveAesKey(rawKey: string): Buffer {
  if (/^[0-9a-fA-F]{64}$/.test(rawKey)) {
    return Buffer.from(rawKey, "hex");
  }
  return crypto.createHash("sha256").update(rawKey, "utf8").digest();
}

export function encryptToken(plaintext: string, rawKey?: string): string {
  const secret = rawKey ?? requireGoogleConfig().encryptionKey;
  const key = deriveAesKey(secret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`;
}

export function decryptToken(payload: string, rawKey?: string): string {
  const secret = rawKey ?? requireGoogleConfig().encryptionKey;
  const [ver, ivB64, tagB64, dataB64, extra] = payload.split(":");
  if (ver !== "v1" || !ivB64 || !tagB64 || !dataB64 || extra !== undefined) {
    throw new Error("Unsupported encrypted token format.");
  }
  const key = deriveAesKey(secret);
  const iv = Buffer.from(ivB64, "base64");
  const tag = Buffer.from(tagB64, "base64");
  const data = Buffer.from(dataB64, "base64");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

export function generateOAuthState(): string {
  return crypto.randomBytes(24).toString("base64url");
}

export function buildGoogleAuthUrl(opts: {
  state: string;
  redirectUri: string;
}): string {
  const { clientId } = requireGoogleConfig();
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: opts.redirectUri,
    response_type: "code",
    scope: GOOGLE_CALENDAR_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent select_account",
    include_granted_scopes: "true",
    state: opts.state,
  });
  return `${GOOGLE_AUTH_URL}?${params.toString()}`;
}

interface GoogleTokenResponse {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  scope?: string;
  token_type?: string;
}

export async function exchangeCodeForTokens(opts: {
  code: string;
  redirectUri: string;
}): Promise<GoogleTokenResponse> {
  const { clientId, clientSecret } = requireGoogleConfig();
  const body = new URLSearchParams({
    code: opts.code,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: opts.redirectUri,
    grant_type: "authorization_code",
  });

  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Google token exchange failed (${res.status}): ${errText}`);
  }

  return (await res.json()) as GoogleTokenResponse;
}

async function refreshAccessToken(refreshToken: string): Promise<{ accessToken: string; expiresAt: string }> {
  const { clientId, clientSecret } = requireGoogleConfig();
  const body = new URLSearchParams({
    refresh_token: refreshToken,
    client_id: clientId,
    client_secret: clientSecret,
    grant_type: "refresh_token",
  });

  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    if (/invalid_grant|expired|revoked/i.test(errText)) {
      throw new Error(
        "Google authorization expired or was revoked (common if Google Cloud OAuth is still in Testing mode). Click Reconnect Google Calendar in Settings.",
      );
    }
    throw new Error(`Google token refresh failed (${res.status}): ${errText}`);
  }

  const data = (await res.json()) as GoogleTokenResponse;
  const expiresAt = new Date(Date.now() + Math.max(60, (data.expires_in ?? 3600) - 60) * 1000).toISOString();
  return { accessToken: data.access_token, expiresAt };
}

export async function revokeGoogleToken(token: string): Promise<void> {
  try {
    await fetch(`${GOOGLE_REVOKE_URL}?token=${encodeURIComponent(token)}`, { method: "POST" });
  } catch {
    // Best-effort revocation
  }
}

export async function fetchGoogleUserEmail(accessToken: string): Promise<string> {
  const res = await fetch(GOOGLE_USERINFO_URL, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw new Error(`Could not read Google account email (${res.status}).`);
  }
  const data = (await res.json()) as { email?: string };
  if (!data.email) throw new Error("Google account did not return an email address.");
  return data.email.trim().toLowerCase();
}

export async function ensureDiaryCalendar(
  accessToken: string,
  preferredCalendarId?: string | null,
): Promise<{ id: string; summary: string }> {
  const headers = {
    Authorization: `Bearer ${accessToken}`,
    "Content-Type": "application/json",
  };

  if (preferredCalendarId) {
    const check = await fetch(`${GOOGLE_CALENDAR_API}/calendars/${encodeURIComponent(preferredCalendarId)}`, {
      headers,
    });
    if (check.ok) {
      const cal = (await check.json()) as { id: string; summary?: string };
      return { id: cal.id, summary: cal.summary || DIARY_CALENDAR_SUMMARY };
    }
  }

  // Reuse an existing "C & E Law Diary" calendar if the advocate previously connected
  const listRes = await fetch(`${GOOGLE_CALENDAR_API}/users/me/calendarList?minAccessRole=owner`, { headers });
  if (listRes.ok) {
    const list = (await listRes.json()) as { items?: Array<{ id: string; summary?: string; primary?: boolean }> };
    const existing = (list.items ?? []).find(
      (c) => !c.primary && (c.summary ?? "").trim().toLowerCase() === DIARY_CALENDAR_SUMMARY.toLowerCase(),
    );
    if (existing) {
      return { id: existing.id, summary: existing.summary || DIARY_CALENDAR_SUMMARY };
    }
  }

  const createRes = await fetch(`${GOOGLE_CALENDAR_API}/calendars`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      summary: DIARY_CALENDAR_SUMMARY,
      description: "Court dates, confirmed consultations, and diary reminders synced from C & E Law LLP Portal.",
      timeZone: NAIROBI_TIMEZONE,
    }),
  });

  if (!createRes.ok) {
    const errText = await createRes.text().catch(() => "");
    throw new Error(`Could not create '${DIARY_CALENDAR_SUMMARY}' calendar (${createRes.status}): ${errText}`);
  }

  const created = (await createRes.json()) as { id: string; summary?: string };
  return { id: created.id, summary: created.summary || DIARY_CALENDAR_SUMMARY };
}

interface ActiveConnection {
  userId: string;
  googleEmail: string;
  calendarId: string;
  calendarSummary: string;
  accessToken: string;
  refreshToken: string;
}

export async function getActiveConnectionForUser(userId: string): Promise<ActiveConnection | null> {
  if (!getGoogleCalendarConfigStatus().configured) return null;

  const { data: profile, error: profileErr } = await supabaseAdmin
    .from("profiles")
    .select("is_active, account_status")
    .eq("id", userId)
    .maybeSingle();

  if (profileErr || !profile || !profile.is_active || profile.account_status !== "active") {
    return null;
  }

  const { data: conn, error } = await supabaseAdmin
    .from("google_calendar_connections")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();

  if (error || !conn || !conn.sync_enabled) return null;

  const refreshToken = decryptToken(conn.refresh_token_enc);
  let accessToken = decryptToken(conn.access_token_enc);
  const expiresMs = new Date(conn.token_expires_at).getTime();

  if (Number.isNaN(expiresMs) || expiresMs <= Date.now() + 2 * 60 * 1000) {
    try {
      const refreshed = await refreshAccessToken(refreshToken);
      accessToken = refreshed.accessToken;
      await supabaseAdmin
        .from("google_calendar_connections")
        .update({
          access_token_enc: encryptToken(accessToken),
          token_expires_at: refreshed.expiresAt,
          last_error: null,
        })
        .eq("user_id", userId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to refresh Google access token";
      const permanentRevocation = /invalid_grant|revoked/i.test(msg);
      await supabaseAdmin
        .from("google_calendar_connections")
        .update(
          permanentRevocation ? { last_error: msg, sync_enabled: false } : { last_error: msg },
        )
        .eq("user_id", userId);
      throw err;
    }
  }

  return {
    userId: conn.user_id,
    googleEmail: conn.google_email,
    calendarId: conn.calendar_id,
    calendarSummary: conn.calendar_summary,
    accessToken,
    refreshToken,
  };
}

function extractMeetUrl(googleEvent: Record<string, unknown>): string | null {
  if (typeof googleEvent["hangoutLink"] === "string" && googleEvent["hangoutLink"]) {
    return googleEvent["hangoutLink"];
  }
  const conf = googleEvent["conferenceData"] as
    | { entryPoints?: Array<{ entryPointType?: string; uri?: string }> }
    | undefined;
  const video = conf?.entryPoints?.find((e) => e.entryPointType === "video" && e.uri);
  return video?.uri ?? null;
}

async function upsertGoogleEvent(opts: {
  accessToken: string;
  calendarId: string;
  existingEventId?: string | null;
  body: GoogleEventPayload;
  withMeet?: boolean;
  sendUpdates?: "all" | "none";
}): Promise<{ eventId: string; meetUrl: string | null }> {
  const params = new URLSearchParams();
  if (opts.withMeet) params.set("conferenceDataVersion", "1");
  params.set("sendUpdates", opts.sendUpdates ?? "none");
  const qs = params.toString();

  const headers = {
    Authorization: `Bearer ${opts.accessToken}`,
    "Content-Type": "application/json",
  };

  if (opts.existingEventId) {
    const patchRes = await fetch(
      `${GOOGLE_CALENDAR_API}/calendars/${encodeURIComponent(opts.calendarId)}/events/${encodeURIComponent(opts.existingEventId)}?${qs}`,
      {
        method: "PATCH",
        headers,
        body: JSON.stringify(opts.body),
      },
    );
    if (patchRes.ok) {
      const json = (await patchRes.json()) as Record<string, unknown>;
      return { eventId: String(json["id"]), meetUrl: extractMeetUrl(json) };
    }
    if (patchRes.status !== 404 && patchRes.status !== 410) {
      const errText = await patchRes.text().catch(() => "");
      throw new Error(`Google Calendar update failed (${patchRes.status}): ${errText}`);
    }
  }

  const createRes = await fetch(
    `${GOOGLE_CALENDAR_API}/calendars/${encodeURIComponent(opts.calendarId)}/events?${qs}`,
    {
      method: "POST",
      headers,
      body: JSON.stringify(opts.body),
    },
  );

  if (!createRes.ok) {
    const errText = await createRes.text().catch(() => "");
    // Personal/non-Workspace Google accounts can sometimes reject conferenceData requests; retry cleanly without Meet data.
    if (opts.withMeet && createRes.status === 400 && /conference/i.test(errText)) {
      const { conferenceData: _ignored, ...bodyWithoutMeet } = opts.body;
      const fallbackQs = new URLSearchParams({
        sendUpdates: opts.sendUpdates ?? "none",
      }).toString();
      const retryRes = await fetch(
        `${GOOGLE_CALENDAR_API}/calendars/${encodeURIComponent(opts.calendarId)}/events?${fallbackQs}`,
        {
          method: "POST",
          headers,
          body: JSON.stringify(bodyWithoutMeet),
        },
      );
      if (retryRes.ok) {
        const json = (await retryRes.json()) as Record<string, unknown>;
        return { eventId: String(json["id"]), meetUrl: null };
      }
    }
    throw new Error(`Google Calendar create failed (${createRes.status}): ${errText}`);
  }

  const json = (await createRes.json()) as Record<string, unknown>;
  return { eventId: String(json["id"]), meetUrl: extractMeetUrl(json) };
}

async function deleteGoogleEvent(opts: {
  accessToken: string;
  calendarId: string;
  eventId: string;
  sendUpdates?: "all" | "none";
}): Promise<void> {
  const qs = new URLSearchParams({ sendUpdates: opts.sendUpdates ?? "none" }).toString();
  const res = await fetch(
    `${GOOGLE_CALENDAR_API}/calendars/${encodeURIComponent(opts.calendarId)}/events/${encodeURIComponent(opts.eventId)}?${qs}`,
    {
      method: "DELETE",
      headers: { Authorization: `Bearer ${opts.accessToken}` },
    },
  );
  if (!res.ok && res.status !== 404 && res.status !== 410) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Google Calendar delete failed (${res.status}): ${errText}`);
  }
}

async function removeMappedEvent(entityType: "court_attendance" | "consultation" | "reminder", entityId: string) {
  const { data: mapping } = await supabaseAdmin
    .from("google_calendar_events")
    .select("*")
    .eq("entity_type", entityType)
    .eq("entity_id", entityId)
    .maybeSingle();

  if (!mapping) return;

  try {
    const conn = await getActiveConnectionForUser(mapping.user_id);
    if (conn) {
      await deleteGoogleEvent({
        accessToken: conn.accessToken,
        calendarId: mapping.google_calendar_id,
        eventId: mapping.google_event_id,
        sendUpdates: "none",
      });
    }
  } catch (err) {
    console.error("[google-calendar] Failed to delete remote event:", err);
  }

  await supabaseAdmin.from("google_calendar_events").delete().eq("id", mapping.id);
}

async function markConnectionSyncSuccess(userId: string) {
  await supabaseAdmin
    .from("google_calendar_connections")
    .update({ last_synced_at: new Date().toISOString(), last_error: null })
    .eq("user_id", userId);
}

async function markConnectionSyncError(userId: string, err: unknown) {
  const msg = err instanceof Error ? err.message : "Calendar sync failed";
  await supabaseAdmin
    .from("google_calendar_connections")
    .update({ last_error: msg.slice(0, 500) })
    .eq("user_id", userId);
}

export interface SyncEntityResult {
  synced: boolean;
  meetUrl: string | null;
  skippedReason?: string;
}

export async function syncCourtAttendanceToGoogle(
  attendanceId: string,
  appOrigin?: string,
): Promise<SyncEntityResult> {
  if (!getGoogleCalendarConfigStatus().configured) {
    return { synced: false, meetUrl: null, skippedReason: "not_configured" };
  }

  const { data: att } = await supabaseAdmin
    .from("court_attendances")
    .select("*, matters(id, matter_number, title, clients(full_name))")
    .eq("id", attendanceId)
    .maybeSingle();

  const { data: existing } = await supabaseAdmin
    .from("google_calendar_events")
    .select("*")
    .eq("entity_type", "court_attendance")
    .eq("entity_id", attendanceId)
    .maybeSingle();

  if (!att || att.status === "cancelled" || !att.attending_advocate) {
    if (existing) await removeMappedEvent("court_attendance", attendanceId);
    return { synced: false, meetUrl: null, skippedReason: !att ? "deleted" : att.status === "cancelled" ? "cancelled" : "unassigned" };
  }

  if (existing && existing.user_id !== att.attending_advocate) {
    await removeMappedEvent("court_attendance", attendanceId);
  }

  const conn = await getActiveConnectionForUser(att.attending_advocate);
  if (!conn) {
    return { synced: false, meetUrl: null, skippedReason: "advocate_not_connected" };
  }

  const matter = att.matters as { id: string; matter_number: string; title: string; clients: { full_name: string } | null } | null;
  const payload = buildCourtAttendanceEvent({
    id: att.id,
    matterId: att.matter_id,
    matterNumber: matter?.matter_number ?? null,
    matterTitle: matter?.title ?? "Court Matter",
    clientName: matter?.clients?.full_name ?? null,
    scheduledAt: att.scheduled_at,
    court: att.court,
    venue: att.venue,
    purpose: att.purpose,
    status: att.status,
    reminderLeadHours: att.reminder_lead_hours,
    outcome: att.outcome,
    notes: att.notes,
    appOrigin,
  });

  try {
    const reuseId = existing && existing.user_id === conn.userId ? existing.google_event_id : null;
    const { eventId } = await upsertGoogleEvent({
      accessToken: conn.accessToken,
      calendarId: conn.calendarId,
      existingEventId: reuseId,
      body: payload,
    });

    await supabaseAdmin.from("google_calendar_events").upsert(
      {
        entity_type: "court_attendance",
        entity_id: att.id,
        user_id: conn.userId,
        google_calendar_id: conn.calendarId,
        google_event_id: eventId,
        last_synced_at: new Date().toISOString(),
      },
      { onConflict: "entity_type,entity_id" },
    );

    await markConnectionSyncSuccess(conn.userId);
    return { synced: true, meetUrl: null };
  } catch (err) {
    await markConnectionSyncError(conn.userId, err);
    throw err;
  }
}

export async function syncConsultationToGoogle(
  consultationId: string,
  opts?: { includeClientInvite?: boolean; appOrigin?: string },
): Promise<SyncEntityResult> {
  if (!getGoogleCalendarConfigStatus().configured) {
    return { synced: false, meetUrl: null, skippedReason: "not_configured" };
  }

  const { data: cons } = await supabaseAdmin
    .from("consultations")
    .select("*")
    .eq("id", consultationId)
    .maybeSingle();

  const { data: existing } = await supabaseAdmin
    .from("google_calendar_events")
    .select("*")
    .eq("entity_type", "consultation")
    .eq("entity_id", consultationId)
    .maybeSingle();

  const syncableStatus = cons && (cons.status === "confirmed" || cons.status === "rescheduled" || cons.status === "completed");
  if (!cons || !syncableStatus || !cons.assigned_advocate) {
    if (existing) await removeMappedEvent("consultation", consultationId);
    if (cons?.status === "cancelled" && cons.google_meet_url) {
      await supabaseAdmin.from("consultations").update({ google_meet_url: null }).eq("id", cons.id);
    }
    return { synced: false, meetUrl: null, skippedReason: !cons ? "deleted" : !syncableStatus ? "status_not_syncable" : "unassigned" };
  }

  if (existing && existing.user_id !== cons.assigned_advocate) {
    await removeMappedEvent("consultation", consultationId);
  }

  const conn = await getActiveConnectionForUser(cons.assigned_advocate);
  if (!conn) {
    return { synced: false, meetUrl: null, skippedReason: "advocate_not_connected" };
  }

  const includeClientInvite = opts?.includeClientInvite ?? existing?.include_client_invite ?? false;
  const payload = buildConsultationEvent({
    id: cons.id,
    clientName: cons.client_name,
    clientEmail: cons.client_email,
    clientPhone: cons.client_phone,
    practiceArea: cons.practice_area,
    preferredDate: cons.preferred_date,
    preferredTime: cons.preferred_time,
    status: cons.status,
    notes: cons.notes,
    includeClientInvite,
    appOrigin: opts?.appOrigin,
  });

  if (!payload) {
    return { synced: false, meetUrl: null, skippedReason: "unparseable_slot" };
  }

  try {
    const reuseId = existing && existing.user_id === conn.userId ? existing.google_event_id : null;
    const { eventId, meetUrl } = await upsertGoogleEvent({
      accessToken: conn.accessToken,
      calendarId: conn.calendarId,
      existingEventId: reuseId,
      body: payload,
      withMeet: includeClientInvite,
      // Keep sendUpdates = "none" so clients never receive calendar emails from a lawyer's personal Gmail;
      // C & E Law LLP's official @celawllp.com Resend emails handle client confirmation & Meet links.
      sendUpdates: "none",
    });

    const finalMeetUrl = meetUrl ?? (includeClientInvite ? cons.google_meet_url : null);

    await supabaseAdmin.from("google_calendar_events").upsert(
      {
        entity_type: "consultation",
        entity_id: cons.id,
        user_id: conn.userId,
        google_calendar_id: conn.calendarId,
        google_event_id: eventId,
        google_meet_url: finalMeetUrl,
        include_client_invite: includeClientInvite,
        last_synced_at: new Date().toISOString(),
      },
      { onConflict: "entity_type,entity_id" },
    );

    if (finalMeetUrl !== cons.google_meet_url) {
      await supabaseAdmin.from("consultations").update({ google_meet_url: finalMeetUrl }).eq("id", cons.id);
    }

    await markConnectionSyncSuccess(conn.userId);
    return { synced: true, meetUrl: finalMeetUrl };
  } catch (err) {
    await markConnectionSyncError(conn.userId, err);
    throw err;
  }
}

export async function syncReminderToGoogle(reminderId: string, appOrigin?: string): Promise<SyncEntityResult> {
  if (!getGoogleCalendarConfigStatus().configured) {
    return { synced: false, meetUrl: null, skippedReason: "not_configured" };
  }

  const { data: rem } = await supabaseAdmin
    .from("reminder_schedules")
    .select("*, matters(matter_number, title), clients(full_name)")
    .eq("id", reminderId)
    .maybeSingle();

  const { data: existing } = await supabaseAdmin
    .from("google_calendar_events")
    .select("*")
    .eq("entity_type", "reminder")
    .eq("entity_id", reminderId)
    .maybeSingle();

  if (!rem || rem.status === "cancelled" || !rem.assigned_to) {
    if (existing) await removeMappedEvent("reminder", reminderId);
    return { synced: false, meetUrl: null, skippedReason: !rem ? "deleted" : rem.status === "cancelled" ? "cancelled" : "unassigned" };
  }

  if (existing && existing.user_id !== rem.assigned_to) {
    await removeMappedEvent("reminder", reminderId);
  }

  const conn = await getActiveConnectionForUser(rem.assigned_to);
  if (!conn) {
    return { synced: false, meetUrl: null, skippedReason: "advocate_not_connected" };
  }

  const matter = rem.matters as { matter_number: string; title: string } | null;
  const client = rem.clients as { full_name: string } | null;

  const payload = buildReminderEvent({
    id: rem.id,
    title: rem.title,
    details: rem.details,
    dueAt: rem.due_at,
    recurrence: rem.recurrence,
    status: rem.status,
    matterId: rem.matter_id,
    matterNumber: matter?.matter_number ?? null,
    matterTitle: matter?.title ?? null,
    clientName: client?.full_name ?? null,
    appOrigin,
  });

  try {
    const reuseId = existing && existing.user_id === conn.userId ? existing.google_event_id : null;
    const { eventId } = await upsertGoogleEvent({
      accessToken: conn.accessToken,
      calendarId: conn.calendarId,
      existingEventId: reuseId,
      body: payload,
    });

    await supabaseAdmin.from("google_calendar_events").upsert(
      {
        entity_type: "reminder",
        entity_id: rem.id,
        user_id: conn.userId,
        google_calendar_id: conn.calendarId,
        google_event_id: eventId,
        last_synced_at: new Date().toISOString(),
      },
      { onConflict: "entity_type,entity_id" },
    );

    await markConnectionSyncSuccess(conn.userId);
    return { synced: true, meetUrl: null };
  } catch (err) {
    await markConnectionSyncError(conn.userId, err);
    throw err;
  }
}

export async function backfillUpcomingEventsForUser(
  userId: string,
  appOrigin?: string,
): Promise<{ courtAttendances: number; consultations: number; reminders: number; failed: number }> {
  const nowIso = new Date().toISOString();
  const yesterdayIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const todayNairobi = new Intl.DateTimeFormat("en-CA", { timeZone: NAIROBI_TIMEZONE }).format(new Date());

  const [attsRes, consRes, remsRes] = await Promise.all([
    supabaseAdmin
      .from("court_attendances")
      .select("id")
      .eq("attending_advocate", userId)
      .eq("status", "scheduled")
      .gte("scheduled_at", nowIso)
      .order("scheduled_at")
      .limit(100),
    supabaseAdmin
      .from("consultations")
      .select("id")
      .eq("assigned_advocate", userId)
      .in("status", ["confirmed", "rescheduled"])
      .gte("preferred_date", todayNairobi)
      .order("preferred_date")
      .limit(100),
    supabaseAdmin
      .from("reminder_schedules")
      .select("id")
      .eq("assigned_to", userId)
      .eq("status", "pending")
      .gte("due_at", yesterdayIso)
      .order("due_at")
      .limit(100),
  ]);

  const counts = { courtAttendances: 0, consultations: 0, reminders: 0, failed: 0 };

  for (const a of attsRes.data ?? []) {
    try {
      const r = await syncCourtAttendanceToGoogle(a.id, appOrigin);
      if (r.synced) counts.courtAttendances++;
    } catch {
      counts.failed++;
    }
  }

  for (const c of consRes.data ?? []) {
    try {
      const r = await syncConsultationToGoogle(c.id, { appOrigin });
      if (r.synced) counts.consultations++;
    } catch {
      counts.failed++;
    }
  }

  for (const rem of remsRes.data ?? []) {
    try {
      const r = await syncReminderToGoogle(rem.id, appOrigin);
      if (r.synced) counts.reminders++;
    } catch {
      counts.failed++;
    }
  }

  await markConnectionSyncSuccess(userId);
  return counts;
}

export interface FreeBusyConflict {
  start: string;
  end: string;
  calendar: "primary" | "diary";
}

export async function queryAdvocateFreeBusy(opts: {
  advocateId: string;
  startIso: string;
  endIso: string;
  includePrimary?: boolean;
}): Promise<{ connected: boolean; hasConflict: boolean; conflicts: FreeBusyConflict[] }> {
  const conn = await getActiveConnectionForUser(opts.advocateId);
  if (!conn) {
    return { connected: false, hasConflict: false, conflicts: [] };
  }

  const includePrimary = opts.includePrimary !== false;
  const items: Array<{ id: string }> = [];
  if (includePrimary) {
    items.push({ id: "primary" });
  }
  if (conn.calendarId && conn.calendarId !== "primary") {
    items.push({ id: conn.calendarId });
  }
  if (items.length === 0) {
    return { connected: true, hasConflict: false, conflicts: [] };
  }

  const res = await fetch(`${GOOGLE_CALENDAR_API}/freeBusy`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${conn.accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      timeMin: opts.startIso,
      timeMax: opts.endIso,
      timeZone: NAIROBI_TIMEZONE,
      items,
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Google FreeBusy query failed (${res.status}): ${errText}`);
  }

  const json = (await res.json()) as {
    calendars?: Record<string, { busy?: Array<{ start: string; end: string }> }>;
  };

  const conflicts: FreeBusyConflict[] = [];
  for (const [calId, info] of Object.entries(json.calendars ?? {})) {
    const label: "primary" | "diary" = calId === "primary" ? "primary" : "diary";
    for (const slot of info.busy ?? []) {
      if (slot.start && slot.end) {
        conflicts.push({ start: slot.start, end: slot.end, calendar: label });
      }
    }
  }

  conflicts.sort((a, b) => a.start.localeCompare(b.start));
  return {
    connected: true,
    hasConflict: conflicts.length > 0,
    conflicts,
  };
}
