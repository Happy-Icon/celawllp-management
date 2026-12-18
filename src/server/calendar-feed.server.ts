import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { buildIcsCalendar, type IcsEventInput } from "@/lib/ics-calendar";
import { addMinutesIso, NAIROBI_TIMEZONE, parseNairobiDateTime } from "@/lib/google-calendar-utils";
import { decryptPii, encryptPii } from "@/server/pii-crypto.server";

interface FeedTokenRow {
  user_id: string;
  token_hash: string;
  token_encrypted: string;
  created_at: string;
  rotated_at: string;
  last_accessed_at: string | null;
}

export interface CalendarFeedStatus {
  enabled: boolean;
  feedToken: string | null;
  needsRotation?: boolean;
  createdAt: string | null;
  rotatedAt: string | null;
  lastAccessedAt: string | null;
}

function getFeedEncryptionSecret(): string {
  const secret =
    process.env["CALENDAR_FEED_ENCRYPTION_KEY"]?.trim() ||
    process.env["PII_ENCRYPTION_KEY"]?.trim() ||
    process.env["GOOGLE_TOKEN_ENCRYPTION_KEY"]?.trim();
  if (!secret) {
    throw new Error("Calendar feed encryption key is not configured on this server.");
  }
  return secret;
}

function hashFeedToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken.trim(), "utf8").digest("hex");
}

function untypedAdmin(): SupabaseClient {
  return supabaseAdmin as unknown as SupabaseClient;
}

export async function getCalendarFeedStatusForUser(userId: string): Promise<CalendarFeedStatus> {
  const { data, error } = await untypedAdmin()
    .from("calendar_feed_tokens")
    .select("user_id, token_encrypted, created_at, rotated_at, last_accessed_at")
    .eq("user_id", userId)
    .maybeSingle();

  if (error || !data) {
    return {
      enabled: false,
      feedToken: null,
      createdAt: null,
      rotatedAt: null,
      lastAccessedAt: null,
    };
  }

  const row = data as unknown as FeedTokenRow;
  let decryptedToken: string | null = null;
  try {
    decryptedToken = decryptPii(row.token_encrypted, getFeedEncryptionSecret());
  } catch {
    decryptedToken = null;
  }

  return {
    enabled: true,
    feedToken: decryptedToken,
    needsRotation: !decryptedToken,
    createdAt: row.created_at,
    rotatedAt: row.rotated_at,
    lastAccessedAt: row.last_accessed_at,
  };
}

export async function rotateCalendarFeedTokenForUser(userId: string): Promise<CalendarFeedStatus> {
  const rawToken = crypto.randomBytes(32).toString("base64url");
  const tokenHash = hashFeedToken(rawToken);
  const tokenEncrypted = encryptPii(rawToken, getFeedEncryptionSecret());
  const nowIso = new Date().toISOString();

  const { data: existing } = await untypedAdmin()
    .from("calendar_feed_tokens")
    .select("created_at")
    .eq("user_id", userId)
    .maybeSingle();

  const createdAt = (existing as { created_at?: string } | null)?.created_at ?? nowIso;

  const { error } = await untypedAdmin()
    .from("calendar_feed_tokens")
    .upsert(
      {
        user_id: userId,
        token_hash: tokenHash,
        token_encrypted: tokenEncrypted,
        created_at: createdAt,
        rotated_at: nowIso,
      },
      { onConflict: "user_id" },
    );

  if (error) {
    throw new Error(`Could not save calendar feed token: ${error.message}`);
  }

  return {
    enabled: true,
    feedToken: rawToken,
    createdAt,
    rotatedAt: nowIso,
    lastAccessedAt: null,
  };
}

export async function disableCalendarFeedForUser(userId: string): Promise<void> {
  const { error } = await untypedAdmin()
    .from("calendar_feed_tokens")
    .delete()
    .eq("user_id", userId);
  if (error) {
    throw new Error(`Could not disable calendar feed: ${error.message}`);
  }
}

export async function buildCalendarFeedIcsForUser(
  userId: string,
  appOrigin = "https://app.celawllp.com",
): Promise<string> {
  const cleanOrigin = appOrigin.replace(/\/+$/, "");
  const since30d = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const todayNairobi = new Intl.DateTimeFormat("en-CA", {
    timeZone: NAIROBI_TIMEZONE,
  }).format(new Date(Date.now() - 30 * 24 * 60 * 60 * 1000));

  const rolesRes = await supabaseAdmin.from("user_roles").select("role").eq("user_id", userId);
  const userRoles = (rolesRes.data ?? []).map((r) => String(r.role));
  const isAdmin = userRoles.includes("admin");

  let attQuery = supabaseAdmin
    .from("court_attendances")
    .select(
      "id, matter_id, scheduled_at, court, venue, purpose, status, outcome, notes, attending_advocate, reminder_lead_hours, matters(id, matter_number, title, responsible_advocate, clients(full_name))",
    )
    .gte("scheduled_at", since30d)
    .neq("status", "cancelled")
    .order("scheduled_at", { ascending: true });

  let consQuery = supabaseAdmin
    .from("consultations")
    .select(
      "id, client_name, client_phone, practice_area, preferred_date, preferred_time, status, notes, google_meet_url, assigned_advocate",
    )
    .gte("preferred_date", todayNairobi)
    .in("status", ["confirmed", "rescheduled", "completed"])
    .order("preferred_date", { ascending: true });

  if (!isAdmin) {
    const { data: ownedMatters } = await supabaseAdmin
      .from("matters")
      .select("id")
      .eq("responsible_advocate", userId);
    const ownedMatterIds = (ownedMatters ?? []).map((m) => m.id).filter(Boolean);
    attQuery =
      ownedMatterIds.length > 0
        ? attQuery.or(`attending_advocate.eq.${userId},matter_id.in.(${ownedMatterIds.join(",")})`)
        : attQuery.eq("attending_advocate", userId);
    consQuery = consQuery.eq("assigned_advocate", userId);
  }

  const [attRes, consRes] = await Promise.all([attQuery.limit(250), consQuery.limit(150)]);

  const events: IcsEventInput[] = [];

  for (const rawAtt of attRes.data ?? []) {
    const matter = rawAtt.matters as unknown as {
      id: string;
      matter_number: string | null;
      title: string;
      responsible_advocate: string | null;
      clients: { full_name: string } | null;
    } | null;

    if (
      !isAdmin &&
      rawAtt.attending_advocate !== userId &&
      matter?.responsible_advocate !== userId
    ) {
      continue;
    }

    const durationMins = rawAtt.purpose.toLowerCase() === "hearing" ? 120 : 60;
    const startIso = new Date(rawAtt.scheduled_at).toISOString();
    const endIso = addMinutesIso(startIso, durationMins);
    const refPart = [matter?.matter_number, matter?.title].filter(Boolean).join(" · ");
    const location = [rawAtt.court, rawAtt.venue].filter(Boolean).join(" — ") || null;
    const descLines = [
      "C & E Law LLP — Court Appearance",
      matter?.matter_number ? `File: ${matter.matter_number}` : null,
      matter?.title ? `Matter: ${matter.title}` : null,
      matter?.clients?.full_name ? `Client: ${matter.clients.full_name}` : null,
      `Purpose: ${rawAtt.purpose}`,
      `Status: ${rawAtt.status}`,
      rawAtt.outcome ? `Outcome: ${rawAtt.outcome}` : null,
      rawAtt.notes ? `Notes: ${rawAtt.notes}` : null,
      `Portal: ${cleanOrigin}/workspace?tab=files&matterId=${rawAtt.matter_id}`,
    ].filter((line): line is string => Boolean(line));

    events.push({
      uid: `court-${rawAtt.id}@celawllp.com`,
      summary: `[Court] ${rawAtt.purpose}${refPart ? ` — ${refPart}` : ""}`,
      description: descLines.join("\n"),
      location,
      startIso,
      endIso,
      url: `${cleanOrigin}/workspace?tab=files&matterId=${rawAtt.matter_id}`,
      status: "CONFIRMED",
      categories: ["Court Appearance"],
      alarmMinutesBefore: [Math.max(60, (rawAtt.reminder_lead_hours || 24) * 60), 60],
    });
  }

  for (const cons of consRes.data ?? []) {
    if (!isAdmin && cons.assigned_advocate !== userId) {
      continue;
    }
    const startDate = parseNairobiDateTime(cons.preferred_date, cons.preferred_time);
    if (!startDate) continue;
    const startIso = startDate.toISOString();
    const endIso = addMinutesIso(startIso, 60);

    const descLines = [
      "C & E Law LLP — Client Consultation",
      `Client: ${cons.client_name}`,
      `Phone: ${cons.client_phone}`,
      `Practice Area: ${cons.practice_area}`,
      cons.google_meet_url ? `Meeting Link: ${cons.google_meet_url}` : null,
      cons.notes ? `Notes: ${cons.notes}` : null,
      `Portal: ${cleanOrigin}/consultations`,
    ].filter((line): line is string => Boolean(line));

    events.push({
      uid: `consultation-${cons.id}@celawllp.com`,
      summary: `[Consultation] ${cons.client_name} (${cons.practice_area})`,
      description: descLines.join("\n"),
      location: cons.google_meet_url || "C & E Law LLP, Diani Beach, Kenya",
      startIso,
      endIso,
      url: `${cleanOrigin}/consultations`,
      status: "CONFIRMED",
      categories: ["Consultation"],
      alarmMinutesBefore: [60, 15],
    });
  }

  return buildIcsCalendar({
    calendarName: "C & E Law Diary",
    events,
  });
}

export async function renderCalendarFeedByToken(
  rawToken: string,
  appOrigin: string,
): Promise<string | null> {
  const cleanToken = rawToken.trim();
  if (cleanToken.length < 16 || cleanToken.length > 256) {
    return null;
  }

  const tokenHash = hashFeedToken(cleanToken);
  const { data: tokenRow, error } = await untypedAdmin()
    .from("calendar_feed_tokens")
    .select("user_id")
    .eq("token_hash", tokenHash)
    .maybeSingle();

  if (error || !tokenRow) {
    return null;
  }

  const userId = (tokenRow as { user_id: string }).user_id;

  const { data: profile } = await supabaseAdmin
    .from("profiles")
    .select("id, is_active, account_status")
    .eq("id", userId)
    .maybeSingle();

  if (!profile || !profile.is_active || profile.account_status !== "active") {
    return null;
  }

  await untypedAdmin()
    .from("calendar_feed_tokens")
    .update({ last_accessed_at: new Date().toISOString() })
    .eq("user_id", userId);

  return buildCalendarFeedIcsForUser(userId, appOrigin);
}
