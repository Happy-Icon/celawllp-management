import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";

const NAIROBI_OFFSET_MS = 3 * 60 * 60 * 1000;

function parseNairobiDateTime(dateStr: string, timeStr: string): Date | null {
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
  return new Date(utcMs);
}

function isWithinLeadWindow(eventTime: Date, now: Date, leadHours: number): boolean {
  const diffMs = eventTime.getTime() - now.getTime();
  return diffMs > 0 && diffMs <= leadHours * 60 * 60 * 1000;
}

function formatNairobiDisplay(iso: string): string {
  return new Intl.DateTimeFormat("en-KE", {
    timeZone: "Africa/Nairobi",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(iso));
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function emailLayout(heading: string, bodyHtml: string): string {
  return `<!doctype html>
<html lang="en">
<body style="margin:0;padding:24px;background:#f5f6f8;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#111827;">
  <div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:8px;overflow:hidden;border:1px solid #e5e7eb;">
    <div style="background:#0f1b2d;padding:20px 24px;border-bottom:3px solid #c8a45c;">
      <p style="margin:0;font-size:20px;font-weight:600;color:#ffffff;letter-spacing:0.06em;">
        C <span style="color:#c8a45c;">&amp;</span> E Law LLP Advocates
      </p>
      <p style="margin:4px 0 0;font-size:12px;color:#cbd5e1;">5597-80401, Diani Beach, Kenya · +254 757 199 141</p>
    </div>
    <div style="padding:24px;">
      <h1 style="margin:0 0 16px;font-size:18px;color:#0f1b2d;">${escapeHtml(heading)}</h1>
      <div style="font-size:14px;line-height:1.6;color:#334155;">${bodyHtml}</div>
    </div>
    <div style="padding:16px 24px;background:#f8fafc;border-top:1px solid #e5e7eb;font-size:12px;color:#64748b;">
      C &amp; E Law LLP Advocates · <a href="https://celawllp.com" style="color:#0f1b2d;">celawllp.com</a> · info@celawllp.com
    </div>
  </div>
</body>
</html>`;
}

async function sendResendEmail(opts: {
  to: string;
  subject: string;
  html: string;
  idempotencyKey?: string;
}): Promise<void> {
  const apiKey = Deno.env.get("RESEND_API_KEY");
  const from = Deno.env.get("EMAIL_FROM") || "C & E Law LLP <notifications@celawllp.com>";
  if (!apiKey) {
    console.warn("[send-reminders] RESEND_API_KEY not configured — skipping email to", opts.to);
    return;
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
  };
  if (opts.idempotencyKey) headers["Idempotency-Key"] = opts.idempotencyKey;

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers,
    body: JSON.stringify({ from, to: [opts.to], subject: opts.subject, html: opts.html }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Resend API error (${res.status}): ${errText}`);
  }
}

function constantTimeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) diff |= ab[i] ^ bb[i];
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405 });
  }

  const expected = Deno.env.get("INTERNAL_CRON_SECRET") || "";
  const provided =
    req.headers.get("x-cron-secret") ||
    (req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "");

  if (!expected || !provided || !constantTimeEqual(provided, expected)) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    return new Response(JSON.stringify({ error: "Reminder service is not configured" }), { status: 503 });
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey);

  const now = new Date();
  const summary = { consultations: 0, courtAttendances: 0, diaryReminders: 0, errors: 0 };

  // 1. Consultation reminders (both 'confirmed' AND 'rescheduled' within 24h Nairobi window)
  const minDate = new Date(now.getTime() - 24 * 3600 * 1000).toISOString().slice(0, 10);
  const maxDate = new Date(now.getTime() + 48 * 3600 * 1000).toISOString().slice(0, 10);

  const { data: consultations } = await supabase
    .from("consultations")
    .select("id, client_name, client_email, practice_area, preferred_date, preferred_time, status")
    .in("status", ["confirmed", "rescheduled"])
    .is("reminder_sent_at", null)
    .gte("preferred_date", minDate)
    .lte("preferred_date", maxDate);

  for (const c of consultations ?? []) {
    const dt = parseNairobiDateTime(c.preferred_date, c.preferred_time);
    if (!dt || !isWithinLeadWindow(dt, now, 24)) continue;
    try {
      await sendResendEmail({
        to: c.client_email,
        idempotencyKey: `consultation-reminder-${c.id}-${c.preferred_date}-${c.preferred_time}`,
        subject: `Reminder: Consultation tomorrow (${c.preferred_date}) — C & E Law LLP`,
        html: emailLayout(
          "Upcoming Consultation Reminder",
          `<p>Dear ${escapeHtml(c.client_name)},</p>
           <p>This is a friendly reminder of your upcoming consultation for <strong>${escapeHtml(c.practice_area)}</strong> on <strong>${escapeHtml(c.preferred_date)}</strong> at <strong>${escapeHtml(c.preferred_time)}</strong> (EAT).</p>
           <p>We look forward to assisting you at our Diani Beach office.</p>`,
        ),
      });
      await supabase.from("consultations").update({ reminder_sent_at: now.toISOString() }).eq("id", c.id);
      summary.consultations++;
    } catch (e) {
      console.error("[send-reminders] consultation failed:", c.id, e);
      summary.errors++;
    }
  }

  // 2. Court attendance reminders (supports up to 336h lead time, includes venue & court)
  const maxCourtIso = new Date(now.getTime() + 336 * 3600 * 1000).toISOString();
  const { data: attendances } = await supabase
    .from("court_attendances")
    .select(
      "id, scheduled_at, court, venue, purpose, reminder_lead_hours, matters(matter_number, title), advocate:profiles!court_attendances_attending_advocate_fkey(email, full_name)",
    )
    .eq("status", "scheduled")
    .is("reminder_sent_at", null)
    .gte("scheduled_at", now.toISOString())
    .lte("scheduled_at", maxCourtIso);

  for (const a of attendances ?? []) {
    const dt = new Date(a.scheduled_at);
    const lead = Number(a.reminder_lead_hours) || 24;
    if (!isWithinLeadWindow(dt, now, lead)) continue;
    const adv = Array.isArray(a.advocate) ? a.advocate[0] : a.advocate;
    const matter = Array.isArray(a.matters) ? a.matters[0] : a.matters;
    const recipient = adv?.email || Deno.env.get("FIRM_NOTIFICATION_EMAIL") || "info@celawllp.com";
    try {
      await sendResendEmail({
        to: recipient,
        idempotencyKey: `court-reminder-${a.id}-${a.scheduled_at}`,
        subject: `Court Date Reminder: ${matter?.matter_number ?? ""} ${matter?.title ?? ""}`.trim(),
        html: emailLayout(
          "Upcoming Court Attendance Reminder",
          `<p>Hello ${escapeHtml(adv?.full_name ?? "Advocate")},</p>
           <p>You have an upcoming court attendance scheduled:</p>
           <ul>
             <li><strong>Matter:</strong> ${escapeHtml(matter?.matter_number ?? "")} — ${escapeHtml(matter?.title ?? "Litigation Matter")}</li>
             <li><strong>Purpose:</strong> ${escapeHtml(a.purpose)}</li>
             <li><strong>Date &amp; Time (EAT):</strong> ${escapeHtml(formatNairobiDisplay(a.scheduled_at))}</li>
             <li><strong>Court:</strong> ${escapeHtml(a.court ?? "To be confirmed")}</li>
             <li><strong>Venue:</strong> ${escapeHtml(a.venue ?? "To be confirmed")}</li>
           </ul>
           <p><a href="https://app.celawllp.com/litigation" style="display:inline-block;padding:10px 16px;background:#0f1b2d;color:#ffffff;text-decoration:none;border-radius:4px;">Open Court Calendar</a></p>`,
        ),
      });
      await supabase.from("court_attendances").update({ reminder_sent_at: now.toISOString() }).eq("id", a.id);
      summary.courtAttendances++;
    } catch (e) {
      console.error("[send-reminders] court attendance failed:", a.id, e);
      summary.errors++;
    }
  }

  // 3. Lawyer diary reminders due within 24h
  const maxDiaryIso = new Date(now.getTime() + 24 * 3600 * 1000).toISOString();
  const { data: reminders } = await supabase
    .from("reminder_schedules")
    .select("id, title, details, due_at, assignee:profiles!reminder_schedules_assigned_to_fkey(email, full_name)")
    .eq("status", "pending")
    .is("reminder_sent_at", null)
    .gte("due_at", now.toISOString())
    .lte("due_at", maxDiaryIso);

  for (const r of reminders ?? []) {
    const assignee = Array.isArray(r.assignee) ? r.assignee[0] : r.assignee;
    const recipient = assignee?.email || Deno.env.get("FIRM_NOTIFICATION_EMAIL") || "info@celawllp.com";
    try {
      await sendResendEmail({
        to: recipient,
        idempotencyKey: `diary-reminder-${r.id}-${r.due_at}`,
        subject: `Reminder Due: ${r.title}`,
        html: emailLayout(
          "Lawyer Diary Reminder",
          `<p>Hello ${escapeHtml(assignee?.full_name ?? "Team Member")},</p>
           <p><strong>${escapeHtml(r.title)}</strong> is due on <strong>${escapeHtml(formatNairobiDisplay(r.due_at))}</strong> (EAT).</p>
           ${r.details ? `<p>${escapeHtml(r.details)}</p>` : ""}
           <p><a href="https://app.celawllp.com/reminders" style="display:inline-block;padding:10px 16px;background:#0f1b2d;color:#ffffff;text-decoration:none;border-radius:4px;">View Reminders</a></p>`,
        ),
      });
      await supabase.from("reminder_schedules").update({ reminder_sent_at: now.toISOString() }).eq("id", r.id);
      summary.diaryReminders++;
    } catch (e) {
      console.error("[send-reminders] diary failed:", r.id, e);
      summary.errors++;
    }
  }

  return new Response(JSON.stringify({ ok: true, ...summary }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
});
