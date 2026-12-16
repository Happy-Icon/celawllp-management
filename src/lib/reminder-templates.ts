export interface CourtReminderPayload {
  lawyer_name: string;
  client_name: string;
  internal_file_number: string;
  court_case_number: string;
  court_station: string;
  courtroom?: string;
  court_date: string;
  court_time: string;
  current_matter_stage: string;
  purpose_of_appearance: string;
  required_action: string;
  matter_title?: string;
  recipient_name?: string;
  decision?: string;
}

export function escapeEmailHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function parseCourtMilestoneDays(
  reminderKind: string,
  milestoneDays: number | null,
): number | null {
  if (typeof milestoneDays === "number" && Number.isFinite(milestoneDays) && milestoneDays > 0) {
    return milestoneDays;
  }
  const match = /^court_(\d+)d$/.exec(reminderKind.trim());
  if (!match) return null;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function normalizeLeadDays(days: number[]): number[] {
  const unique = new Set<number>();
  for (const val of days) {
    const rounded = Math.trunc(val);
    if (Number.isFinite(rounded) && rounded >= 1 && rounded <= 180) {
      unique.add(rounded);
    }
  }
  return Array.from(unique).sort((a, b) => b - a);
}

export interface PreviewReminderNode {
  daysBefore: number;
  label: string;
  sendAtLabel: string;
}

export function previewReminderDates(
  leadDays: number[],
  sendTimeEat: string,
  sampleCourtDate: Date = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
): PreviewReminderNode[] {
  const cleanDays = normalizeLeadDays(leadDays);
  const timeValid = /^([01]\d|2[0-3]):[0-5]\d$/.test(sendTimeEat.trim())
    ? sendTimeEat.trim()
    : "08:00";

  const nairobiCourtYmd = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Nairobi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(sampleCourtDate);

  const [y, m, d] = nairobiCourtYmd.split("-").map(Number);
  const baseUtcMidday = Date.UTC(y ?? 2026, (m ?? 1) - 1, d ?? 1, 12, 0, 0);

  return cleanDays.map((daysBefore) => {
    const targetDate = new Date(baseUtcMidday - daysBefore * 24 * 60 * 60 * 1000);
    const datePart = new Intl.DateTimeFormat("en-KE", {
      timeZone: "Africa/Nairobi",
      day: "2-digit",
      month: "short",
    }).format(targetDate);
    return {
      daysBefore,
      label: daysBefore === 1 ? "1 day before" : `${daysBefore} days before`,
      sendAtLabel: `${datePart} · ${timeValid} EAT`,
    };
  });
}

export function formatReminderKindLabel(
  reminderKind: string,
  milestoneDays: number | null = null,
): string {
  const days = parseCourtMilestoneDays(reminderKind, milestoneDays);
  if (days !== null) {
    return days === 1 ? "1-Day Court Reminder" : `${days}-Day Court Reminder`;
  }
  switch (reminderKind) {
    case "secretary_court_scheduled":
      return "Secretary Notice: Scheduled";
    case "secretary_court_rescheduled":
      return "Secretary Notice: Rescheduled";
    case "secretary_court_cancelled":
      return "Secretary Notice: Cancelled";
    case "secretary_access_decided":
      return "Secretary Notice: Access Decision";
    case "lawyer_attendance_updated":
      return "Attendance Update";
    default:
      return reminderKind;
  }
}

export function buildCourtReminderEmail(opts: {
  reminderKind: string;
  milestoneDays: number | null;
  matterId: string;
  payload: CourtReminderPayload;
  appUrl?: string;
}): { subject: string; heading: string; bodyHtml: string } {
  const p = opts.payload;
  const baseUrl = (opts.appUrl || "https://app.celawllp.com").replace(/\/+$/, "");
  const diaryUrl = `${baseUrl}/workspace?tab=diary`;
  const fileNo = p.internal_file_number || "File";
  const parsedDays = parseCourtMilestoneDays(opts.reminderKind, opts.milestoneDays);

  if (parsedDays !== null) {
    const dayUnitCaps = parsedDays === 1 ? "DAY" : "DAYS";
    const subject = `COURT REMINDER \u2013 File ${fileNo} \u2013 ${parsedDays} ${dayUnitCaps} TO APPEAR`;
    const bodyHtml = `
      <p>Dear ${escapeEmailHtml(p.lawyer_name || "Counsel")},</p>
      <p>This is an automated <strong>${parsedDays}-day court appearance reminder</strong> for your scheduled matter:</p>
      <table style="width:100%;border-collapse:collapse;margin:16px 0;font-size:13px;">
        <tbody>
          <tr><td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;font-weight:600;width:38%;">Lawyer's Name</td><td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;">${escapeEmailHtml(p.lawyer_name)}</td></tr>
          <tr><td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;font-weight:600;">Client Name</td><td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;">${escapeEmailHtml(p.client_name)}</td></tr>
          <tr><td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;font-weight:600;">Internal File Number</td><td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;">${escapeEmailHtml(fileNo)}</td></tr>
          <tr><td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;font-weight:600;">Court Case Number</td><td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;">${escapeEmailHtml(p.court_case_number || "Pending")}</td></tr>
          <tr><td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;font-weight:600;">Court Station</td><td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;">${escapeEmailHtml(p.court_station || "To be confirmed")}${p.courtroom ? ` (${escapeEmailHtml(p.courtroom)})` : ""}</td></tr>
          <tr><td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;font-weight:600;">Court Date</td><td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;">${escapeEmailHtml(p.court_date)}</td></tr>
          <tr><td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;font-weight:600;">Court Time</td><td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;">${escapeEmailHtml(p.court_time)}</td></tr>
          <tr><td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;font-weight:600;">Current Matter Stage</td><td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;">${escapeEmailHtml(p.current_matter_stage)}</td></tr>
          <tr><td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;font-weight:600;">Purpose of Appearance</td><td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;">${escapeEmailHtml(p.purpose_of_appearance)}</td></tr>
          <tr><td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;font-weight:600;">Required Action</td><td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;">${escapeEmailHtml(p.required_action)}</td></tr>
        </tbody>
      </table>
      <p><a href="${escapeEmailHtml(diaryUrl)}" style="display:inline-block;padding:10px 16px;background:#0f1b2d;color:#ffffff;text-decoration:none;border-radius:4px;">Open Court Diary</a></p>
    `;
    return {
      subject,
      heading: `Court Reminder — ${parsedDays} ${parsedDays === 1 ? "Day" : "Days"} to Appear`,
      bodyHtml,
    };
  }

  if (opts.reminderKind === "secretary_access_decided") {
    const decisionLabel = p.decision === "active" ? "Approved" : "Updated";
    return {
      subject: `File Assignment ${decisionLabel} \u2013 ${fileNo}`,
      heading: `Secretary File Assignment ${decisionLabel}`,
      bodyHtml: `
        <p>Hello ${escapeEmailHtml(p.recipient_name || "Secretary")},</p>
        <p>Your file access assignment for <strong>${escapeEmailHtml(fileNo)}</strong>${p.matter_title ? ` (${escapeEmailHtml(p.matter_title)})` : ""} has been updated to: <strong>${escapeEmailHtml(p.decision || decisionLabel)}</strong>.</p>
        <p><a href="${escapeEmailHtml(`${baseUrl}/workspace?tab=files`)}" style="display:inline-block;padding:10px 16px;background:#0f1b2d;color:#ffffff;text-decoration:none;border-radius:4px;">Open Assigned Files</a></p>
      `,
    };
  }

  const eventVerb =
    opts.reminderKind === "secretary_court_rescheduled"
      ? "Rescheduled"
      : opts.reminderKind === "secretary_court_cancelled"
        ? "Cancelled"
        : "Scheduled";

  return {
    subject: `Court Diary ${eventVerb} \u2013 File ${fileNo}`,
    heading: `Operational Notice: Court Appearance ${eventVerb}`,
    bodyHtml: `
      <p>Hello ${escapeEmailHtml(p.recipient_name || "Secretary")},</p>
      <p>A court appearance on your assigned file <strong>${escapeEmailHtml(fileNo)}</strong> (${escapeEmailHtml(p.client_name)}) has been <strong>${eventVerb.toLowerCase()}</strong>.</p>
      <ul>
        <li><strong>Court Date:</strong> ${escapeEmailHtml(p.court_date)} at ${escapeEmailHtml(p.court_time)}</li>
        <li><strong>Court Station:</strong> ${escapeEmailHtml(p.court_station || "To be confirmed")}</li>
        <li><strong>Appearance:</strong> ${escapeEmailHtml(p.purpose_of_appearance)}</li>
        <li><strong>Required Action:</strong> ${escapeEmailHtml(p.required_action)}</li>
      </ul>
      <p><a href="${escapeEmailHtml(diaryUrl)}" style="display:inline-block;padding:10px 16px;background:#0f1b2d;color:#ffffff;text-decoration:none;border-radius:4px;">Open Court Diary</a></p>
    `,
  };
}
