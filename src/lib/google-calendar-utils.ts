import { matterTypeLabel } from "@/lib/charge-categories";

export const NAIROBI_TIMEZONE = "Africa/Nairobi";
const NAIROBI_OFFSET_MS = 3 * 60 * 60 * 1000;

export const GOOGLE_CALENDAR_COLORS = {
  court: "11", // Tomato (Red)
  consultation: "9", // Blueberry (Blue)
  reminder: "5", // Banana (Amber)
} as const;

export interface GoogleEventPayload {
  summary: string;
  location?: string;
  description: string;
  colorId: string;
  start: { dateTime: string; timeZone: string };
  end: { dateTime: string; timeZone: string };
  attendees?: Array<{ email: string; displayName?: string }>;
  conferenceData?: {
    createRequest: {
      requestId: string;
      conferenceSolutionKey: { type: "hangoutsMeet" };
    };
  };
  reminders: {
    useDefault: false;
    overrides: Array<{ method: "popup" | "email"; minutes: number }>;
  };
}

/**
 * Parses a Nairobi local date (YYYY-MM-DD) and time ("10:00 AM", "02:30 PM", or "14:30")
 * into a UTC Date object.
 */
export function parseNairobiDateTime(dateStr: string, timeStr: string): Date | null {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!dateMatch) return null;
  const [, y, m, d] = dateMatch;

  const cleanTime = timeStr.trim().toUpperCase();
  const timeMatch = /^(\d{1,2}):(\d{2})(?:\s*(AM|PM))?$/.exec(cleanTime);
  if (!timeMatch) return null;

  let hours = Number(timeMatch[1]);
  const minutes = Number(timeMatch[2]);
  const meridiem = timeMatch[3];

  if (meridiem === "PM" && hours < 12) hours += 12;
  if (meridiem === "AM" && hours === 12) hours = 0;
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;

  const utcMs = Date.UTC(Number(y), Number(m) - 1, Number(d), hours, minutes, 0) - NAIROBI_OFFSET_MS;
  const dt = new Date(utcMs);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

export function addMinutesIso(startIso: string, minutes: number): string {
  const start = new Date(startIso);
  if (Number.isNaN(start.getTime())) throw new Error("Invalid start timestamp.");
  return new Date(start.getTime() + minutes * 60 * 1000).toISOString();
}

function capitalize(value: string): string {
  const t = value.trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : t;
}

function cleanOrigin(appOrigin?: string): string {
  return (appOrigin || "https://app.celawllp.com").replace(/\/+$/, "");
}

function uniquePopupMinutes(values: number[]): Array<{ method: "popup"; minutes: number }> {
  const set = new Set<number>();
  for (const v of values) {
    const clamped = Math.max(0, Math.min(40320, Math.round(v)));
    set.add(clamped);
  }
  return Array.from(set)
    .sort((a, b) => b - a)
    .slice(0, 5)
    .map((minutes) => ({ method: "popup" as const, minutes }));
}

export interface CourtAttendanceEventInput {
  id: string;
  matterId: string;
  matterNumber: string | null;
  matterTitle: string;
  clientName: string | null;
  scheduledAt: string;
  court: string | null;
  venue: string | null;
  purpose: string;
  status: string;
  reminderLeadHours: number;
  outcome: string | null;
  notes: string | null;
  appOrigin?: string;
}

export function buildCourtAttendanceEvent(input: CourtAttendanceEventInput): GoogleEventPayload {
  const isDone = input.status === "attended";
  const prefix = isDone ? "✓ " : input.status === "adjourned" ? "[Adjourned] " : "";
  const purpose = capitalize(input.purpose || "Court");
  const refPart = [input.matterNumber, input.matterTitle].filter(Boolean).join(" · ");
  const summary = `${prefix}[Court] ${purpose}${refPart ? ` — ${refPart}` : ""}`;

  const durationMinutes = input.purpose.toLowerCase() === "hearing" ? 120 : 60;
  const startIso = new Date(input.scheduledAt).toISOString();
  const endIso = addMinutesIso(startIso, durationMinutes);
  const location = [input.court, input.venue].filter(Boolean).join(" — ") || undefined;

  const lines = [
    `Practice Portal — Court Attendance`,
    input.matterNumber ? `Matter No: ${input.matterNumber}` : null,
    `Matter: ${input.matterTitle}`,
    input.clientName ? `Client: ${input.clientName}` : null,
    `Purpose: ${purpose}`,
    `Status: ${capitalize(input.status)}`,
    input.court ? `Court: ${input.court}` : null,
    input.venue ? `Venue: ${input.venue}` : null,
    input.outcome ? `Outcome: ${input.outcome}` : null,
    input.notes ? `Notes: ${input.notes}` : null,
    "",
    `Open in C & E Law Portal: ${cleanOrigin(input.appOrigin)}/workspace?tab=files&matterId=${input.matterId}`,
  ].filter((l): l is string => l !== null);

  const leadMinutes = Math.max(15, (input.reminderLeadHours || 24) * 60);

  return {
    summary,
    location,
    description: lines.join("\n"),
    colorId: GOOGLE_CALENDAR_COLORS.court,
    start: { dateTime: startIso, timeZone: NAIROBI_TIMEZONE },
    end: { dateTime: endIso, timeZone: NAIROBI_TIMEZONE },
    reminders: {
      useDefault: false,
      overrides: uniquePopupMinutes([leadMinutes, 60]),
    },
  };
}

export interface ConsultationEventInput {
  id: string;
  clientName: string;
  clientEmail: string;
  clientPhone: string;
  practiceArea: string;
  preferredDate: string;
  preferredTime: string;
  status: string;
  notes: string | null;
  includeClientInvite: boolean;
  appOrigin?: string;
}

export function buildConsultationEvent(input: ConsultationEventInput): GoogleEventPayload | null {
  const startDate = parseNairobiDateTime(input.preferredDate, input.preferredTime);
  if (!startDate) return null;

  const isDone = input.status === "completed";
  const prefix = isDone ? "✓ " : "";
  const areaLabel = matterTypeLabel(input.practiceArea);
  const summary = `${prefix}[Consultation] ${areaLabel} — ${input.clientName}`;

  const startIso = startDate.toISOString();
  const endIso = addMinutesIso(startIso, 60);

  const lines = [
    `C & E Law LLP — Client Consultation`,
    `Client: ${input.clientName}`,
    `Phone: ${input.clientPhone}`,
    `Email: ${input.clientEmail}`,
    `Practice Area: ${areaLabel}`,
    `Status: ${capitalize(input.status)}`,
    input.notes ? `Notes: ${input.notes}` : null,
    "",
    `Manage in C & E Law Portal: ${cleanOrigin(input.appOrigin)}/consultations`,
  ].filter((l): l is string => l !== null);

  const payload: GoogleEventPayload = {
    summary,
    location: input.includeClientInvite ? "Google Meet / C & E Law LLP" : "C & E Law LLP, Diani Beach, Kenya",
    description: lines.join("\n"),
    colorId: GOOGLE_CALENDAR_COLORS.consultation,
    start: { dateTime: startIso, timeZone: NAIROBI_TIMEZONE },
    end: { dateTime: endIso, timeZone: NAIROBI_TIMEZONE },
    reminders: {
      useDefault: false,
      overrides: uniquePopupMinutes([60, 15]),
    },
  };

  if (input.includeClientInvite) {
    payload.attendees = [{ email: input.clientEmail, displayName: input.clientName }];
    payload.conferenceData = {
      createRequest: {
        requestId: `celaw-cons-${input.id}`,
        conferenceSolutionKey: { type: "hangoutsMeet" },
      },
    };
  }

  return payload;
}

export interface ReminderEventInput {
  id: string;
  title: string;
  details: string | null;
  dueAt: string;
  recurrence: string;
  status: string;
  matterId: string | null;
  matterNumber: string | null;
  matterTitle: string | null;
  clientName: string | null;
  appOrigin?: string;
}

export function buildReminderEvent(input: ReminderEventInput): GoogleEventPayload {
  const isDone = input.status === "done";
  const prefix = isDone ? "✓ " : "";
  const suffix = input.matterNumber ? ` — ${input.matterNumber}` : "";
  const summary = `${prefix}[Reminder] ${input.title}${suffix}`;

  const startIso = new Date(input.dueAt).toISOString();
  const endIso = addMinutesIso(startIso, 30);

  const lines = [
    `Practice Portal — Lawyer Reminder`,
    `Task: ${input.title}`,
    input.details ? `Details: ${input.details}` : null,
    input.matterNumber || input.matterTitle
      ? `Matter: ${[input.matterNumber, input.matterTitle].filter(Boolean).join(" · ")}`
      : null,
    input.clientName ? `Client: ${input.clientName}` : null,
    input.recurrence && input.recurrence !== "none" ? `Recurrence: ${capitalize(input.recurrence)}` : null,
    `Status: ${capitalize(input.status)}`,
    "",
    input.matterId
      ? `Open Matter: ${cleanOrigin(input.appOrigin)}/workspace?tab=files&matterId=${input.matterId}`
      : `Open Reminders: ${cleanOrigin(input.appOrigin)}/workspace?tab=reminders`,
  ].filter((l): l is string => l !== null);

  return {
    summary,
    description: lines.join("\n"),
    colorId: GOOGLE_CALENDAR_COLORS.reminder,
    start: { dateTime: startIso, timeZone: NAIROBI_TIMEZONE },
    end: { dateTime: endIso, timeZone: NAIROBI_TIMEZONE },
    reminders: {
      useDefault: false,
      overrides: uniquePopupMinutes([30, 0]),
    },
  };
}
