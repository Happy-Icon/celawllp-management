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
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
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

interface ClaimedReminder {
  id: string;
  matter_id: string;
  attendance_id: string | null;
  recipient_user_id: string;
  recipient_email: string;
  recipient_role: string;
  reminder_kind: string;
  milestone_days: number | null;
  court_scheduled_at: string | null;
  scheduled_send_at: string;
  attempt_count: number;
  idempotency_key: string;
  payload_snapshot: Record<string, unknown>;
}

function buildWorkspaceReminderEmail(rem: ClaimedReminder, appUrl: string): {
  subject: string;
  heading: string;
  bodyHtml: string;
} {
  const p = rem.payload_snapshot || {};
  const str = (key: string, fallback = "") =>
    typeof p[key] === "string" ? (p[key] as string) : fallback;
  const diaryUrl = `${appUrl.replace(/\/+$/, "")}/workspace?tab=diary`;
  const fileNo = str("internal_file_number", "File");

  const milestoneMatch = /^court_(\d+)d$/.exec(rem.reminder_kind.trim());
  const parsedDays =
    typeof rem.milestone_days === "number" && Number.isFinite(rem.milestone_days) && rem.milestone_days > 0
      ? rem.milestone_days
      : milestoneMatch
        ? Number(milestoneMatch[1])
        : null;

  if (parsedDays !== null) {
    const days = parsedDays;
    const dayWordCaps = days === 1 ? "DAY" : "DAYS";
    const subject = `COURT REMINDER \u2013 File ${fileNo} \u2013 ${days} ${dayWordCaps} TO APPEAR`;
    const station = str("court_station", "To be confirmed");
    const courtroom = str("courtroom", "");
    const bodyHtml = `
      <p>Dear ${escapeHtml(str("lawyer_name", "Counsel"))},</p>
      <p>This is an automated <strong>${days}-day court appearance reminder</strong> for your scheduled matter:</p>
      <table style="width:100%;border-collapse:collapse;margin:16px 0;font-size:13px;">
        <tbody>
          <tr><td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;font-weight:600;width:38%;">Lawyer's Name</td><td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;">${escapeHtml(str("lawyer_name", "Assigned Lawyer"))}</td></tr>
          <tr><td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;font-weight:600;">Client Name</td><td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;">${escapeHtml(str("client_name", "Client"))}</td></tr>
          <tr><td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;font-weight:600;">Internal File Number</td><td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;">${escapeHtml(fileNo)}</td></tr>
          <tr><td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;font-weight:600;">Court Case Number</td><td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;">${escapeHtml(str("court_case_number", "Pending"))}</td></tr>
          <tr><td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;font-weight:600;">Court Station</td><td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;">${escapeHtml(station)}${courtroom && courtroom !== "To be confirmed" ? ` (${escapeHtml(courtroom)})` : ""}</td></tr>
          <tr><td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;font-weight:600;">Court Date</td><td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;">${escapeHtml(str("court_date"))}</td></tr>
          <tr><td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;font-weight:600;">Court Time</td><td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;">${escapeHtml(str("court_time"))}</td></tr>
          <tr><td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;font-weight:600;">Current Matter Stage</td><td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;">${escapeHtml(str("current_matter_stage", "Initial"))}</td></tr>
          <tr><td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;font-weight:600;">Purpose of Appearance</td><td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;">${escapeHtml(str("purpose_of_appearance"))}</td></tr>
          <tr><td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;font-weight:600;">Required Action</td><td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;">${escapeHtml(str("required_action"))}</td></tr>
        </tbody>
      </table>
      <p><a href="${escapeHtml(diaryUrl)}" style="display:inline-block;padding:10px 16px;background:#0f1b2d;color:#ffffff;text-decoration:none;border-radius:4px;">Open Court Diary</a></p>
    `;
    return {
      subject,
      heading: `Court Reminder — ${days} ${days === 1 ? "Day" : "Days"} to Appear`,
      bodyHtml,
    };
  }

  if (rem.reminder_kind === "secretary_access_decided") {
    const decision = str("decision", "updated");
    const decisionLabel = decision === "active" ? "Approved" : "Updated";
    return {
      subject: `File Assignment ${decisionLabel} \u2013 ${fileNo}`,
      heading: `Secretary File Assignment ${decisionLabel}`,
      bodyHtml: `
        <p>Hello ${escapeHtml(str("recipient_name", "Secretary"))},</p>
        <p>Your file assignment for <strong>${escapeHtml(fileNo)}</strong> (${escapeHtml(str("matter_title", "Legal File"))}) is now: <strong>${escapeHtml(decision)}</strong>.</p>
        <p><a href="${escapeHtml(`${appUrl.replace(/\/+$/, "")}/workspace?tab=files`)}" style="display:inline-block;padding:10px 16px;background:#0f1b2d;color:#ffffff;text-decoration:none;border-radius:4px;">Open Assigned Files</a></p>
      `,
    };
  }

  const eventVerb =
    rem.reminder_kind === "secretary_court_rescheduled"
      ? "Rescheduled"
      : rem.reminder_kind === "secretary_court_cancelled"
        ? "Cancelled"
        : "Scheduled";

  return {
    subject: `Court Diary ${eventVerb} \u2013 File ${fileNo}`,
    heading: `Operational Notice: Court Appearance ${eventVerb}`,
    bodyHtml: `
      <p>Hello ${escapeHtml(str("recipient_name", "Secretary"))},</p>
      <p>A court appearance on your assigned file <strong>${escapeHtml(fileNo)}</strong> (${escapeHtml(str("client_name", "Client"))}) has been <strong>${eventVerb.toLowerCase()}</strong>.</p>
      <ul>
        <li><strong>Court Date:</strong> ${escapeHtml(str("court_date"))} at ${escapeHtml(str("court_time"))}</li>
        <li><strong>Court Station:</strong> ${escapeHtml(str("court_station", "To be confirmed"))}</li>
        <li><strong>Appearance:</strong> ${escapeHtml(str("purpose_of_appearance"))}</li>
        <li><strong>Required Action:</strong> ${escapeHtml(str("required_action"))}</li>
      </ul>
      <p><a href="${escapeHtml(diaryUrl)}" style="display:inline-block;padding:10px 16px;background:#0f1b2d;color:#ffffff;text-decoration:none;border-radius:4px;">Open Court Diary</a></p>
    `,
  };
}

async function sendResendEmail(opts: {
  to: string;
  subject: string;
  html: string;
  idempotencyKey?: string;
  throwIfMissingKey?: boolean;
}): Promise<{ id: string | null; skipped?: boolean }> {
  const apiKey = Deno.env.get("RESEND_API_KEY");
  const from = Deno.env.get("EMAIL_FROM") || "C & E Law LLP <notifications@celawllp.com>";
  if (!apiKey) {
    if (opts.throwIfMissingKey) {
      throw new Error("RESEND_API_KEY is not configured");
    }
    console.warn("[send-reminders] RESEND_API_KEY not configured — skipping legacy email to", opts.to);
    return { id: null, skipped: true };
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
  const data = (await res.json().catch(() => ({}))) as { id?: string };
  return { id: data.id ?? null };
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
  const appUrl = Deno.env.get("MANAGEMENT_APP_URL") || "https://app.celawllp.com";
  if (!supabaseUrl || !serviceRoleKey) {
    return new Response(JSON.stringify({ error: "Reminder service is not configured" }), { status: 503 });
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey);
  const now = new Date();
  const summary = {
    workspaceRemindersSent: 0,
    workspaceRemindersFailed: 0,
    consultations: 0,
    diaryReminders: 0,
    errors: 0,
  };

  // 1. Mediated Workspace Email Reminders (15d, 7d, 3d court milestones + secretary operational notices)
  const { data: claimed, error: claimErr } = await supabase.rpc("claim_due_email_reminders", {
    _batch_size: 50,
  });

  if (claimErr) {
    console.error("[send-reminders] claim_due_email_reminders failed:", claimErr.message);
    summary.errors++;
  } else {
    for (const rem of (claimed as ClaimedReminder[] | null) ?? []) {
      try {
        const rendered = buildWorkspaceReminderEmail(rem, appUrl);
        const sent = await sendResendEmail({
          to: rem.recipient_email,
          idempotencyKey: rem.idempotency_key,
          subject: rendered.subject,
          html: emailLayout(rendered.heading, rendered.bodyHtml),
          throwIfMissingKey: true,
        });
        const { error: recordErr } = await supabase.rpc("record_email_reminder_result", {
          _reminder_id: rem.id,
          _success: true,
          _provider_message_id: sent.id,
          _error_message: null,
        });
        if (recordErr) {
          console.error("[send-reminders] record_email_reminder_result failed:", rem.id, recordErr.message);
        }
        summary.workspaceRemindersSent++;
      } catch (err) {
        const message = err instanceof Error ? err.message : "Unknown delivery error";
        console.error("[send-reminders] workspace reminder failed:", rem.id, message);
        const { error: recordErr } = await supabase.rpc("record_email_reminder_result", {
          _reminder_id: rem.id,
          _success: false,
          _provider_message_id: null,
          _error_message: message,
        });
        if (recordErr) {
          console.error("[send-reminders] record_email_reminder_result failed:", rem.id, recordErr.message);
        }
        summary.workspaceRemindersFailed++;
        summary.errors++;
      }
    }
  }

  // 2. Public Consultation reminders (confirmed & rescheduled within 24h Nairobi window)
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
      const res = await sendResendEmail({
        to: c.client_email,
        idempotencyKey: `consultation-reminder-${c.id}-${c.preferred_date}-${c.preferred_time}`,
        subject: `Reminder: Consultation tomorrow (${c.preferred_date}) — C & E Law LLP`,
        html: emailLayout(
          "Upcoming Consultation Reminder",
          `<p>Dear ${escapeHtml(c.client_name)},</p>
           <p>This is a friendly reminder of your upcoming consultation for <strong>${escapeHtml(c.practice_area)}</strong> on <strong>${escapeHtml(c.preferred_date)}</strong> at <strong>${escapeHtml(c.preferred_time)}</strong> (EAT).</p>
           <p>We look forward to assisting you at our Diani Beach office.</p>`,
        ),
        throwIfMissingKey: true,
      });
      if (!res.skipped) {
        await supabase.from("consultations").update({ reminder_sent_at: now.toISOString() }).eq("id", c.id);
        summary.consultations++;
      }
    } catch (e) {
      console.error("[send-reminders] consultation failed:", c.id, e);
      summary.errors++;
    }
  }

  // 3. Legacy lawyer diary reminders due within 24h
  const maxDiaryIso = new Date(now.getTime() + 24 * 3600 * 1000).toISOString();
  const { data: reminders } = await supabase
    .from("reminder_schedules")
    .select(
      "id, title, details, due_at, assignee:profiles!reminder_schedules_assigned_to_fkey(email, full_name, is_active, account_status)",
    )
    .eq("status", "pending")
    .is("reminder_sent_at", null)
    .gte("due_at", now.toISOString())
    .lte("due_at", maxDiaryIso);

  for (const r of reminders ?? []) {
    const assignee = Array.isArray(r.assignee) ? r.assignee[0] : r.assignee;
    if (assignee && (!assignee.is_active || assignee.account_status !== "active")) {
      continue;
    }
    const recipient = assignee?.email || Deno.env.get("FIRM_NOTIFICATION_EMAIL") || "info@celawllp.com";
    try {
      const res = await sendResendEmail({
        to: recipient,
        idempotencyKey: `diary-reminder-${r.id}-${r.due_at}`,
        subject: `Reminder Due: ${r.title}`,
        html: emailLayout(
          "Lawyer Diary Reminder",
          `<p>Hello ${escapeHtml(assignee?.full_name ?? "Team Member")},</p>
           <p><strong>${escapeHtml(r.title)}</strong> is due on <strong>${escapeHtml(formatNairobiDisplay(r.due_at))}</strong> (EAT).</p>
           ${r.details ? `<p>${escapeHtml(r.details)}</p>` : ""}
           <p><a href="${escapeHtml(appUrl.replace(/\/+$/, ""))}/workspace?tab=reminders" style="display:inline-block;padding:10px 16px;background:#0f1b2d;color:#ffffff;text-decoration:none;border-radius:4px;">View Reminders</a></p>`,
        ),
        throwIfMissingKey: true,
      });
      if (!res.skipped) {
        await supabase.from("reminder_schedules").update({ reminder_sent_at: now.toISOString() }).eq("id", r.id);
        summary.diaryReminders++;
      }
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
