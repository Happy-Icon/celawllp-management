import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";

const PRACTICE_AREA_MAP: Record<string, { base: string; label: string }> = {
  land: { base: "land", label: "Conveyancing & Land" },
  conveyancing: { base: "land", label: "Conveyancing" },
  "conveyancing & land": { base: "land", label: "Conveyancing & Land" },
  litigation: { base: "litigation", label: "Litigation" },
  civil_litigation: { base: "litigation", label: "Civil Litigation" },
  "civil litigation": { base: "litigation", label: "Civil Litigation" },
  criminal_litigation: { base: "litigation", label: "Criminal Litigation" },
  "criminal litigation": { base: "litigation", label: "Criminal Litigation" },
  employment_labour: { base: "litigation", label: "Employment & Labour Matters" },
  "employment & labour matters": { base: "litigation", label: "Employment & Labour Matters" },
  family: { base: "family", label: "Family Law" },
  family_law: { base: "family", label: "Family Law" },
  "family law": { base: "family", label: "Family Law" },
  succession_probate: { base: "family", label: "Succession & Probate" },
  "succession & probate": { base: "family", label: "Succession & Probate" },
  immigration: { base: "immigration", label: "Immigration" },
  compliance: { base: "compliance", label: "Government Regulatory Compliance" },
  "government regulatory compliance": {
    base: "compliance",
    label: "Government Regulatory Compliance",
  },
  advisory: { base: "advisory", label: "Legal Advisory" },
  commercial_law: { base: "advisory", label: "Commercial Law" },
  "commercial law": { base: "advisory", label: "Commercial Law" },
  other_legal_matters: { base: "advisory", label: "Other Legal Matters" },
  "other legal matters": { base: "advisory", label: "Other Legal Matters" },
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatBookingReference(id: string): string {
  const hex = id.replace(/[^a-fA-F0-9]/g, "").slice(0, 8).toUpperCase();
  return `CONS-${hex || "BOOKING"}`;
}

function formatEatDate(dateStr: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr;
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y!, (m ?? 1) - 1, d ?? 1, 12, 0, 0));
  return new Intl.DateTimeFormat("en-KE", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "Africa/Nairobi",
  }).format(dt);
}

function renderSummaryRows(rows: Array<{ label: string; valueHtml: string }>): string {
  return rows
    .map(
      (row, idx) => `
      <tr>
        <td style="padding:10px 14px;border-bottom:${idx === rows.length - 1 ? "0" : "1px solid #e2e8f0"};font-size:13px;color:#64748b;width:38%;vertical-align:top;font-weight:600;">
          ${escapeHtml(row.label)}
        </td>
        <td style="padding:10px 14px;border-bottom:${idx === rows.length - 1 ? "0" : "1px solid #e2e8f0"};font-size:13px;color:#0f172a;vertical-align:top;font-weight:500;">
          ${row.valueHtml}
        </td>
      </tr>`,
    )
    .join("");
}

function wrapBrandedEmail(opts: {
  badgeText: string;
  heading: string;
  subtitle: string;
  bodyHtml: string;
}): string {
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1.0" /></head>
<body style="margin:0;padding:24px 12px;background-color:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
    <tr>
      <td align="center">
        <table role="presentation" width="620" cellpadding="0" cellspacing="0" border="0" style="max-width:620px;width:100%;background-color:#ffffff;border-radius:10px;overflow:hidden;border:1px solid #e2e8f0;box-shadow:0 4px 16px rgba(15,27,45,0.06);">
          <tr>
            <td style="background-color:#0f1b2d;padding:24px 28px;border-bottom:4px solid #c8a45c;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td>
                    <p style="margin:0;font-size:22px;font-weight:700;color:#ffffff;letter-spacing:0.05em;font-family:Georgia,'Times New Roman',serif;">
                      C <span style="color:#c8a45c;">&amp;</span> E Law LLP Advocates
                    </p>
                    <p style="margin:5px 0 0;font-size:12px;color:#cbd5e1;">
                      Commissioners for Oaths &amp; Notaries Public · Diani Beach, Kenya
                    </p>
                  </td>
                  <td align="right" style="vertical-align:top;">
                    <span style="display:inline-block;padding:5px 10px;border-radius:999px;background-color:#c8a45c;color:#0f1b2d;font-size:11px;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;">
                      ${escapeHtml(opts.badgeText)}
                    </span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:28px;">
              <h1 style="margin:0 0 8px;font-size:20px;line-height:1.3;color:#0f1b2d;font-family:Georgia,'Times New Roman',serif;">
                ${escapeHtml(opts.heading)}
              </h1>
              <p style="margin:0 0 20px;font-size:13px;color:#64748b;">${escapeHtml(opts.subtitle)}</p>
              <div style="font-size:14px;line-height:1.65;color:#334155;">${opts.bodyHtml}</div>
            </td>
          </tr>
          <tr>
            <td style="padding:18px 28px;background-color:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;line-height:1.6;color:#64748b;">
              <p style="margin:0 0 6px;color:#0f1b2d;font-weight:600;">C &amp; E Law LLP Advocates</p>
              <p style="margin:0;">
                5597-80401, Diani Beach, Kenya · Mon–Fri, 8:00 AM – 5:00 PM EAT<br />
                Office: <a href="tel:+254757199141" style="color:#0f1b2d;text-decoration:none;">+254 757 199 141</a> ·
                Email: <a href="mailto:info@celawllp.com" style="color:#0f1b2d;text-decoration:none;">info@celawllp.com</a> ·
                Web: <a href="https://celawllp.com" style="color:#0f1b2d;text-decoration:none;">celawllp.com</a>
              </p>
              <p style="margin:10px 0 0;font-size:11px;color:#94a3b8;">
                Confidentiality Notice: Submitting a consultation request does not by itself establish an advocate-client retainer until confirmed by C &amp; E Law LLP Advocates.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

async function sendResendEmail(opts: {
  to: string[];
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
  idempotencyKey?: string;
}): Promise<{ ok: boolean; id?: string; skipped?: boolean }> {
  const apiKey = Deno.env.get("RESEND_API_KEY");
  const from = Deno.env.get("EMAIL_FROM") || "C & E Law LLP <notifications@celawllp.com>";

  if (!apiKey) {
    console.warn("[submit-consultation] RESEND_API_KEY not configured — skipping email to", opts.to);
    return { ok: true, skipped: true };
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
  };
  if (opts.idempotencyKey) headers["Idempotency-Key"] = opts.idempotencyKey;

  const payload: Record<string, unknown> = {
    from,
    to: opts.to,
    subject: opts.subject,
    html: opts.html,
    text: opts.text,
  };
  if (opts.replyTo) payload.reply_to = opts.replyTo;

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Resend API error (${res.status}): ${errText}`);
  }

  const data = await res.json();
  return { ok: true, id: data.id };
}

function getCorsHeaders(origin: string | null): Record<string, string> {
  const allowedRaw =
    Deno.env.get("ALLOWED_PUBLIC_ORIGINS") || "https://celawllp.com,https://www.celawllp.com";
  const allowed = allowedRaw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const allowOrigin =
    origin && allowed.includes(origin) ? origin : allowed[0] || "https://celawllp.com";
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Headers": "content-type, apikey, authorization",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    Vary: "Origin",
  };
}

const NAIROBI_OFFSET_MS = 3 * 60 * 60 * 1000;

function normalizeAndValidateConsultationSlot(
  dateStr: string,
  timeStr: string,
): { normalizedTime: string; error?: string } {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!dateMatch) {
    return { normalizedTime: timeStr, error: "Please choose a valid consultation date." };
  }
  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const dateProbe = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  if (
    dateProbe.getUTCFullYear() !== year ||
    dateProbe.getUTCMonth() !== month - 1 ||
    dateProbe.getUTCDate() !== day
  ) {
    return { normalizedTime: timeStr, error: "Please choose a valid consultation date." };
  }
  const weekday = dateProbe.getUTCDay();
  if (weekday === 0 || weekday === 6) {
    return {
      normalizedTime: timeStr,
      error: "Consultations are available Monday to Friday (excluding weekends).",
    };
  }

  const timeMatch = /^(\d{1,2}):(\d{2})(?:\s*(AM|PM))?$/i.exec(timeStr.trim());
  if (!timeMatch) {
    return {
      normalizedTime: timeStr,
      error: "Please enter a valid consultation time (e.g., 10:00 or 10:00 AM).",
    };
  }
  let hours = Number(timeMatch[1]);
  const minutes = Number(timeMatch[2]);
  const meridiem = timeMatch[3]?.toUpperCase();
  if (meridiem) {
    if (hours < 1 || hours > 12) {
      return { normalizedTime: timeStr, error: "Please enter a valid consultation time." };
    }
    if (meridiem === "PM" && hours < 12) hours += 12;
    if (meridiem === "AM" && hours === 12) hours = 0;
  }
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    return { normalizedTime: timeStr, error: "Please enter a valid consultation time." };
  }
  const totalMinutes = hours * 60 + minutes;
  if (totalMinutes < 8 * 60 || totalMinutes > 17 * 60) {
    return {
      normalizedTime: timeStr,
      error: "Consultations are available between 8:00 AM and 5:00 PM EAT.",
    };
  }

  const slotUtcMs = Date.UTC(year, month - 1, day, hours, minutes, 0) - NAIROBI_OFFSET_MS;
  if (slotUtcMs <= Date.now()) {
    return {
      normalizedTime: timeStr,
      error: "Preferred consultation date and time must be in the future.",
    };
  }

  const normalizedTime = `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
  return { normalizedTime };
}

const EXPECTED_TURNSTILE_ACTION = "consultation-booking";

async function verifyTurnstile(token: unknown, ip: string | null): Promise<boolean> {
  const secret = (Deno.env.get("TURNSTILE_SECRET_KEY") ?? Deno.env.get("TURNSTILE_SECRET") ?? "").trim();
  const expectedHostnames = new Set(
    (Deno.env.get("TURNSTILE_HOSTNAMES") ?? "")
      .split(",")
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean),
  );

  if (
    !secret ||
    expectedHostnames.size === 0 ||
    typeof token !== "string" ||
    token.length === 0 ||
    token.length > 2048
  ) {
    return false;
  }

  const form = new URLSearchParams({ secret, response: token });
  if (ip) form.set("remoteip", ip);

  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      signal: AbortSignal.timeout(10_000),
      body: form,
    });
    if (!res.ok) return false;
    const result = (await res.json()) as {
      success?: boolean;
      action?: string;
      hostname?: string;
    };
    return (
      result.success === true &&
      result.action === EXPECTED_TURNSTILE_ACTION &&
      typeof result.hostname === "string" &&
      expectedHostnames.has(result.hostname.toLowerCase())
    );
  } catch {
    return false;
  }
}

Deno.serve(async (req) => {
  const origin = req.headers.get("origin");
  const cors = getCorsHeaders(origin);

  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: cors });
  }
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { ...cors, "Content-Type": "application/json" },
    });
  }

  try {
    const body = await req.json();

    if (typeof body.website === "string" && body.website.trim().length > 0) {
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { ...cors, "Content-Type": "application/json" },
      });
    }

    const clientIp =
      req.headers.get("cf-connecting-ip") ||
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      null;
    const turnstileToken = body["cf-turnstile-response"] ?? body.turnstileToken;
    const turnstileOk = await verifyTurnstile(turnstileToken, clientIp);
    if (!turnstileOk) {
      return new Response(
        JSON.stringify({
          error: "Security verification failed. Please complete the check and try again.",
        }),
        { status: 403, headers: { ...cors, "Content-Type": "application/json" } },
      );
    }

    const client_name = String(body.client_name ?? "").trim();
    const client_email = String(body.client_email ?? "").trim().toLowerCase();
    const client_phone = String(body.client_phone ?? "").trim();
    const rawArea = String(body.practice_area ?? "advisory").trim().toLowerCase();
    const requestedLabel = String(body.practice_area_label ?? "")
      .replace(/[\r\n]+/g, " ")
      .trim()
      .slice(0, 100);
    const preferred_date = String(body.preferred_date ?? "").trim();
    const rawPreferredTime = String(body.preferred_time ?? "").trim();
    const notes = typeof body.notes === "string" ? body.notes.trim().slice(0, 4000) : null;

    const mappedArea =
      PRACTICE_AREA_MAP[requestedLabel.toLowerCase()] ?? PRACTICE_AREA_MAP[rawArea];

    if (client_name.length < 2 || client_name.length > 120) {
      return new Response(JSON.stringify({ error: "Please enter your full name." }), {
        status: 400,
        headers: { ...cors, "Content-Type": "application/json" },
      });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(client_email)) {
      return new Response(JSON.stringify({ error: "Please enter a valid email address." }), {
        status: 400,
        headers: { ...cors, "Content-Type": "application/json" },
      });
    }
    if (client_phone.length < 7 || client_phone.length > 30) {
      return new Response(JSON.stringify({ error: "Please enter a valid phone number." }), {
        status: 400,
        headers: { ...cors, "Content-Type": "application/json" },
      });
    }
    if (!mappedArea) {
      return new Response(JSON.stringify({ error: "Please choose a valid practice area." }), {
        status: 400,
        headers: { ...cors, "Content-Type": "application/json" },
      });
    }
    const slotCheck = normalizeAndValidateConsultationSlot(preferred_date, rawPreferredTime);
    if (slotCheck.error) {
      return new Response(JSON.stringify({ error: slotCheck.error }), {
        status: 400,
        headers: { ...cors, "Content-Type": "application/json" },
      });
    }
    const preferred_time = slotCheck.normalizedTime;

    const practice_area = mappedArea.base;
    const practice_area_label = (requestedLabel || mappedArea.label).slice(0, 100);

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, serviceRoleKey);

    const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const { data: existingDuplicate } = await supabase
      .from("consultations")
      .select("id")
      .eq("client_email", client_email)
      .eq("preferred_date", preferred_date)
      .eq("preferred_time", preferred_time)
      .eq("status", "pending")
      .gte("created_at", tenMinutesAgo)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existingDuplicate) {
      return new Response(
        JSON.stringify({
          ok: true,
          id: existingDuplicate.id,
          bookingReference: formatBookingReference(existingDuplicate.id),
          practiceAreaLabel: practice_area_label,
          deduplicated: true,
        }),
        { status: 200, headers: { ...cors, "Content-Type": "application/json" } },
      );
    }

    const { data: inserted, error } = await supabase
      .from("consultations")
      .insert({
        client_name,
        client_email,
        client_phone,
        practice_area,
        practice_area_label,
        preferred_date,
        preferred_time,
        notes: notes || null,
        status: "pending",
      })
      .select("id")
      .single();

    if (error) {
      console.error("[submit-consultation] insert failed:", error.message);
      return new Response(
        JSON.stringify({
          error: "Could not submit your consultation request. Please check your details and try again.",
        }),
        {
          status: 400,
          headers: { ...cors, "Content-Type": "application/json" },
        },
      );
    }

    const ref = formatBookingReference(inserted.id);
    const formattedDate = formatEatDate(preferred_date);
    const firmInbox = Deno.env.get("FIRM_NOTIFICATION_EMAIL") || "info@celawllp.com";
    const extraFirmRecipients = (Deno.env.get("FIRM_EXTRA_NOTIFICATION_EMAILS") || "")
      .split(",")
      .map((s) => s.trim())
      .filter((s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s));
    const firmRecipients = Array.from(new Set([firmInbox, ...extraFirmRecipients]));
    const portalBase = (Deno.env.get("MANAGEMENT_APP_URL") || "https://app.celawllp.com").replace(
      /\/+$/,
      "",
    );
    const portalUrl = `${portalBase}/consultations`;
    const receivedAtLabel = `${new Intl.DateTimeFormat("en-KE", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Africa/Nairobi",
    }).format(new Date())} EAT`;

    const clientRows = renderSummaryRows([
      { label: "Booking Reference", valueHtml: `<strong>${escapeHtml(ref)}</strong>` },
      { label: "Client Name", valueHtml: escapeHtml(client_name) },
      { label: "Email Address", valueHtml: escapeHtml(client_email) },
      { label: "Phone Number", valueHtml: escapeHtml(client_phone) },
      { label: "Practice Area", valueHtml: escapeHtml(practice_area_label) },
      {
        label: "Preferred Date & Time",
        valueHtml: `<strong>${escapeHtml(formattedDate)}</strong> at <strong>${escapeHtml(preferred_time)}</strong> (EAT)`,
      },
      { label: "Current Status", valueHtml: "Pending Advocate Confirmation" },
    ]);

    const clientNotesBlock = notes
      ? `<div style="margin:20px 0;padding:14px 16px;background-color:#faf8f4;border-left:4px solid #c8a45c;border-radius:4px;">
          <p style="margin:0 0 6px;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:#0f1b2d;">
            Your Submitted Legal Matter Summary
          </p>
          <p style="margin:0;font-size:13px;color:#334155;white-space:pre-line;">${escapeHtml(notes)}</p>
        </div>`
      : "";

    const clientHtml = wrapBrandedEmail({
      badgeText: "Pending Confirmation",
      heading: "We Have Received Your Consultation Request",
      subtitle: `Reference ${ref} · Submitted for ${formattedDate} at ${preferred_time} (EAT)`,
      bodyHtml: `
        <p style="margin:0 0 14px;">Dear <strong>${escapeHtml(client_name)}</strong>,</p>
        <p style="margin:0 0 18px;">
          Thank you for contacting <strong>C &amp; E Law LLP Advocates</strong>. We have safely received your consultation request and logged it under reference <strong>${escapeHtml(ref)}</strong>.
        </p>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;margin:16px 0;">
          <tr><td colspan="2" style="background-color:#0f1b2d;color:#ffffff;padding:10px 14px;font-size:12px;font-weight:700;letter-spacing:0.05em;text-transform:uppercase;">Consultation Request Summary</td></tr>
          ${clientRows}
        </table>
        ${clientNotesBlock}
        <div style="margin:20px 0;padding:16px;background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;">
          <p style="margin:0 0 8px;font-size:13px;font-weight:700;color:#0f1b2d;">What Happens Next</p>
          <ol style="margin:0;padding-left:18px;font-size:13px;color:#334155;">
            <li style="margin-bottom:4px;">Our chambers team reviews your inquiry and assigns the relevant advocate.</li>
            <li style="margin-bottom:4px;">You will receive a confirmation email (with a Google Meet link if virtual, or Diani office directions if in-person).</li>
            <li>Need urgent assistance? Call <a href="tel:+254757199141" style="color:#0f1b2d;font-weight:600;">+254 757 199 141</a> or email Partners Cynthia Wambua (<a href="mailto:wambua@celawllp.com" style="color:#0f1b2d;">wambua@celawllp.com</a>) or Ezra Nyariki (<a href="mailto:nyariki@celawllp.com" style="color:#0f1b2d;">nyariki@celawllp.com</a>).</li>
          </ol>
        </div>`,
    });

    const clientText = [
      `C & E Law LLP Advocates — Consultation Request Received (${ref})`,
      "",
      `Dear ${client_name},`,
      `Reference: ${ref}`,
      `Practice Area: ${practice_area_label}`,
      `Preferred Slot: ${formattedDate} at ${preferred_time} (EAT)`,
      `Phone: ${client_phone}`,
      notes ? `\nMatter Summary:\n${notes}` : "",
      "\nOffice: 5597-80401, Diani Beach, Kenya | Tel: +254 757 199 141",
    ]
      .filter(Boolean)
      .join("\n");

    const firmRows = renderSummaryRows([
      { label: "Booking Reference", valueHtml: `<strong>${escapeHtml(ref)}</strong>` },
      { label: "Client Full Name", valueHtml: `<strong>${escapeHtml(client_name)}</strong>` },
      {
        label: "Client Email",
        valueHtml: `<a href="mailto:${escapeHtml(client_email)}" style="color:#0f1b2d;font-weight:600;">${escapeHtml(client_email)}</a>`,
      },
      {
        label: "Client Phone",
        valueHtml: `<a href="tel:${escapeHtml(client_phone.replace(/\s+/g, ""))}" style="color:#0f1b2d;font-weight:600;">${escapeHtml(client_phone)}</a>`,
      },
      { label: "Practice Area", valueHtml: escapeHtml(practice_area_label) },
      {
        label: "Requested Slot (EAT)",
        valueHtml: `<strong>${escapeHtml(formattedDate)}</strong> at <strong>${escapeHtml(preferred_time)}</strong>`,
      },
      { label: "Received", valueHtml: escapeHtml(receivedAtLabel) },
    ]);

    const firmNotesBlock = notes
      ? `<div style="margin:20px 0;padding:16px;background-color:#faf8f4;border:1px solid #e6d5ad;border-left:4px solid #c8a45c;border-radius:6px;">
          <p style="margin:0 0 6px;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:#0f1b2d;">
            Client Matter Description
          </p>
          <p style="margin:0;font-size:13px;color:#1e293b;white-space:pre-line;">${escapeHtml(notes)}</p>
        </div>`
      : "";

    const firmHtml = wrapBrandedEmail({
      badgeText: "New Booking",
      heading: "New Public Consultation Booking",
      subtitle: `Reference ${ref} · Requested ${formattedDate} at ${preferred_time} (EAT)`,
      bodyHtml: `
        <p style="margin:0 0 16px;">
          A prospective client has submitted a new consultation request on <strong>celawllp.com</strong>. Reply directly to this email to message the client, or open the Practice Portal to assign an advocate and confirm the slot.
        </p>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;margin:16px 0;">
          <tr><td colspan="2" style="background-color:#0f1b2d;color:#ffffff;padding:10px 14px;font-size:12px;font-weight:700;letter-spacing:0.05em;text-transform:uppercase;">Prospective Client &amp; Booking Details</td></tr>
          ${firmRows}
        </table>
        ${firmNotesBlock}
        <p style="margin:24px 0 8px;">
          <a href="${escapeHtml(portalUrl)}" style="display:inline-block;padding:12px 22px;background-color:#0f1b2d;color:#ffffff;font-size:14px;font-weight:600;text-decoration:none;border-radius:6px;border-bottom:3px solid #c8a45c;">
            Review &amp; Assign Advocate in Practice Portal
          </a>
        </p>`,
    });

    const firmText = [
      `NEW CONSULTATION BOOKING [${ref}] — ${client_name} (${practice_area_label})`,
      `Email: ${client_email} | Phone: ${client_phone}`,
      `Requested Slot: ${formattedDate} at ${preferred_time} (EAT)`,
      notes ? `\nMatter Description:\n${notes}` : "",
      `\nReview in Practice Portal: ${portalUrl}`,
    ]
      .filter(Boolean)
      .join("\n");

    const [clientMail, firmMail] = await Promise.allSettled([
      sendResendEmail({
        to: [client_email],
        replyTo: firmInbox,
        idempotencyKey: `consultation-received-${inserted.id}`,
        subject: `Consultation Request Received [${ref}] — C & E Law LLP Advocates`,
        html: clientHtml,
        text: clientText,
      }),
      sendResendEmail({
        to: firmRecipients,
        replyTo: client_email,
        idempotencyKey: `consultation-alert-${inserted.id}`,
        subject: `New Consultation [${ref}]: ${client_name} — ${practice_area_label}`,
        html: firmHtml,
        text: firmText,
      }),
    ]);

    const clientEmailSent =
      clientMail.status === "fulfilled" && clientMail.value.ok && !clientMail.value.skipped;
    const firmEmailSent =
      firmMail.status === "fulfilled" && firmMail.value.ok && !firmMail.value.skipped;

    if (clientEmailSent) {
      await supabase
        .from("consultations")
        .update({ confirmation_sent_at: new Date().toISOString() })
        .eq("id", inserted.id);
    }

    return new Response(
      JSON.stringify({
        ok: true,
        id: inserted.id,
        bookingReference: ref,
        practiceAreaLabel: practice_area_label,
        clientEmailSent,
        firmEmailSent,
      }),
      { status: 201, headers: { ...cors, "Content-Type": "application/json" } },
    );
  } catch (err) {
    console.error("[submit-consultation] error:", err);
    return new Response(
      JSON.stringify({
        error:
          "Unable to process your request right now. Please try again or call +254 757 199 141.",
      }),
      { status: 500, headers: { ...cors, "Content-Type": "application/json" } },
    );
  }
});
