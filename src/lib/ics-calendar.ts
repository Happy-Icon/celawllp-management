export interface IcsEventInput {
  uid: string;
  summary: string;
  description?: string | null;
  location?: string | null;
  startIso: string;
  endIso: string;
  url?: string | null;
  status?: "CONFIRMED" | "CANCELLED" | "TENTATIVE";
  categories?: string[];
  alarmMinutesBefore?: number[];
}

export function formatIcsUtcTimestamp(isoOrDate: string | Date): string {
  const date = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid ICS timestamp: ${String(isoOrDate)}`);
  }
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${date.getUTCFullYear()}` +
    `${pad(date.getUTCMonth() + 1)}` +
    `${pad(date.getUTCDate())}T` +
    `${pad(date.getUTCHours())}` +
    `${pad(date.getUTCMinutes())}` +
    `${pad(date.getUTCSeconds())}Z`
  );
}

export function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r\n/g, "\\n")
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

/** Folds RFC 5545 lines at 75 characters using CRLF + single leading space. */
export function foldIcsLine(line: string): string {
  const maxLen = 74;
  if (line.length <= maxLen) return line;
  const parts: string[] = [];
  let remaining = line;
  while (remaining.length > maxLen) {
    parts.push(remaining.slice(0, maxLen));
    remaining = ` ${remaining.slice(maxLen)}`;
  }
  if (remaining.length > 0) parts.push(remaining);
  return parts.join("\r\n");
}

export function buildIcsCalendar(opts: {
  calendarName: string;
  events: IcsEventInput[];
  generatedAt?: Date;
}): string {
  const dtStamp = formatIcsUtcTimestamp(opts.generatedAt ?? new Date());
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//C & E Law LLP//LFMS Calendar//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeIcsText(opts.calendarName)}`,
    "X-WR-TIMEZONE:Africa/Nairobi",
    "REFRESH-INTERVAL;VALUE=DURATION:PT15M",
    "X-PUBLISHED-TTL:PT15M",
  ];

  for (const ev of opts.events) {
    lines.push("BEGIN:VEVENT");
    lines.push(`UID:${escapeIcsText(ev.uid)}`);
    lines.push(`DTSTAMP:${dtStamp}`);
    lines.push(`DTSTART:${formatIcsUtcTimestamp(ev.startIso)}`);
    lines.push(`DTEND:${formatIcsUtcTimestamp(ev.endIso)}`);
    lines.push(`SUMMARY:${escapeIcsText(ev.summary)}`);
    lines.push(`STATUS:${ev.status ?? "CONFIRMED"}`);
    if (ev.location) {
      lines.push(`LOCATION:${escapeIcsText(ev.location)}`);
    }
    if (ev.description) {
      lines.push(`DESCRIPTION:${escapeIcsText(ev.description)}`);
    }
    if (ev.url) {
      lines.push(`URL:${ev.url}`);
    }
    if (ev.categories && ev.categories.length > 0) {
      lines.push(`CATEGORIES:${ev.categories.map(escapeIcsText).join(",")}`);
    }
    for (const mins of ev.alarmMinutesBefore ?? [1440, 60]) {
      if (mins > 0) {
        lines.push("BEGIN:VALARM");
        lines.push("ACTION:DISPLAY");
        lines.push(`DESCRIPTION:${escapeIcsText(ev.summary)}`);
        lines.push(`TRIGGER:-PT${Math.trunc(mins)}M`);
        lines.push("END:VALARM");
      }
    }
    lines.push("END:VEVENT");
  }

  lines.push("END:VCALENDAR");
  return `${lines.map(foldIcsLine).join("\r\n")}\r\n`;
}
