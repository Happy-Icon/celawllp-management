type EmailTemplateName =
  | "consultation-confirmed"
  | "consultation-rescheduled"
  | "consultation-cancelled"
  | "lawyer-application-submitted"
  | "lawyer-application-approved";

interface EmailPayload {
  template: EmailTemplateName;
  to: string;
  replyTo?: string;
  recipientRole?: "client" | "advocate";
  idempotencyKey?: string;
  bookingReference?: string;
  clientName?: string;
  clientEmail?: string;
  clientPhone?: string;
  practiceArea?: string;
  preferredDate?: string;
  preferredTime?: string;
  advocateName?: string;
  notes?: string;
  meetUrl?: string;
  portalUrl?: string;
  applicationName?: string;
  applicationEmail?: string;
  actionLink?: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeHttpsUrl(raw?: string | null, allowedHosts?: string[]): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw.trim());
    const isLocalDev = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
    if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLocalDev && !allowedHosts)) {
      return null;
    }
    if (allowedHosts && !allowedHosts.includes(parsed.hostname.toLowerCase())) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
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

function emailLayout(opts: {
  badgeText: string;
  badgeBg?: string;
  badgeColor?: string;
  heading: string;
  subtitle?: string;
  bodyHtml: string;
}): string {
  const badgeBg = opts.badgeBg || "#c8a45c";
  const badgeColor = opts.badgeColor || "#0f1b2d";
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
                    <span style="display:inline-block;padding:5px 10px;border-radius:999px;background-color:${badgeBg};color:${badgeColor};font-size:11px;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;">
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
              ${opts.subtitle ? `<p style="margin:0 0 20px;font-size:13px;color:#64748b;">${escapeHtml(opts.subtitle)}</p>` : `<div style="height:12px;"></div>`}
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
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function renderEmail(p: EmailPayload): { subject: string; html: string; text: string } {
  const name = p.clientName ?? "Client";
  const area = p.practiceArea ?? "Legal Consultation";
  const rawDate = p.preferredDate ?? "";
  const formattedDate = formatEatDate(rawDate);
  const time = p.preferredTime ?? "";
  const ref = p.bookingReference ?? "CONSULTATION";
  const role = p.recipientRole === "advocate" ? "advocate" : "client";
  const portalUrl =
    safeHttpsUrl(p.portalUrl) ?? "https://app.celawllp.com/consultations";
  const safeMeetUrl = safeHttpsUrl(p.meetUrl, ["meet.google.com"]);

  if (
    p.template === "consultation-confirmed" ||
    p.template === "consultation-rescheduled" ||
    p.template === "consultation-cancelled"
  ) {
    const meta = {
      "consultation-confirmed": {
        badge: "Confirmed",
        badgeBg: "#166534",
        badgeColor: "#ffffff",
        clientHeading: "Your Consultation Is Confirmed",
        advocateHeading: `Assigned Consultation Confirmed [${ref}]`,
        subject: `Consultation Confirmed [${ref}] (${formattedDate}) — C & E Law LLP`,
        introClient: "Your consultation with <strong>C &amp; E Law LLP Advocates</strong> is confirmed.",
        introAdvocate: "You have been assigned to the confirmed consultation below.",
      },
      "consultation-rescheduled": {
        badge: "Rescheduled",
        badgeBg: "#c8a45c",
        badgeColor: "#0f1b2d",
        clientHeading: "Your Consultation Has Been Rescheduled",
        advocateHeading: `Assigned Consultation Rescheduled [${ref}]`,
        subject: `Consultation Rescheduled [${ref}] (${formattedDate}) — C & E Law LLP`,
        introClient: "Your consultation schedule has been updated to the new date and time below.",
        introAdvocate: "The consultation schedule has been updated for your calendar.",
      },
      "consultation-cancelled": {
        badge: "Cancelled",
        badgeBg: "#991b1b",
        badgeColor: "#ffffff",
        clientHeading: "Your Consultation Was Cancelled",
        advocateHeading: `Consultation Cancelled [${ref}]`,
        subject: `Consultation Cancelled [${ref}] — C & E Law LLP`,
        introClient: "Your scheduled consultation below has been cancelled.",
        introAdvocate: "The consultation record below has been marked cancelled.",
      },
    }[p.template];

    const rows: Array<{ label: string; valueHtml: string }> = [
      { label: "Booking Reference", valueHtml: `<strong>${escapeHtml(ref)}</strong>` },
      { label: "Client Name", valueHtml: escapeHtml(name) },
    ];
    if (role === "advocate") {
      if (p.clientEmail) {
        rows.push({
          label: "Client Email",
          valueHtml: `<a href="mailto:${escapeHtml(p.clientEmail)}" style="color:#0f1b2d;">${escapeHtml(p.clientEmail)}</a>`,
        });
      }
      if (p.clientPhone) {
        rows.push({ label: "Client Phone", valueHtml: escapeHtml(p.clientPhone) });
      }
    }
    rows.push(
      { label: "Practice Area", valueHtml: escapeHtml(area) },
      {
        label: "Date & Time (EAT)",
        valueHtml: `<strong>${escapeHtml(formattedDate)}</strong> at <strong>${escapeHtml(time)}</strong>`,
      },
    );
    if (p.advocateName) {
      rows.push({ label: "Assigned Advocate", valueHtml: escapeHtml(p.advocateName) });
    }

    const meetBlock =
      safeMeetUrl && p.template !== "consultation-cancelled"
        ? `<div style="margin:20px 0;padding:16px;background-color:#eff6ff;border:1px solid #bfdbfe;border-radius:8px;">
            <p style="margin:0 0 8px;font-size:13px;font-weight:700;color:#1e3a8a;">Video Consultation (Google Meet)</p>
            <a href="${escapeHtml(safeMeetUrl)}" style="display:inline-block;padding:10px 18px;background-color:#0f1b2d;color:#ffffff;font-size:13px;font-weight:600;text-decoration:none;border-radius:6px;">Join Google Meet</a>
          </div>`
        : "";

    const notesBlock =
      role === "advocate" && p.notes
        ? `<div style="margin:18px 0;padding:14px 16px;background-color:#faf8f4;border-left:4px solid #c8a45c;border-radius:4px;">
            <p style="margin:0 0 4px;font-size:12px;font-weight:700;text-transform:uppercase;color:#0f1b2d;">Client Matter Notes</p>
            <p style="margin:0;font-size:13px;color:#334155;white-space:pre-line;">${escapeHtml(p.notes)}</p>
          </div>`
        : "";

    const footerAction =
      role === "advocate"
        ? `<p style="margin:20px 0 0;"><a href="${escapeHtml(portalUrl)}" style="display:inline-block;padding:10px 18px;background-color:#0f1b2d;color:#ffffff;font-size:13px;font-weight:600;text-decoration:none;border-radius:6px;border-bottom:2px solid #c8a45c;">Open Consultation in Practice Portal</a></p>`
        : `<p style="margin:16px 0 0;font-size:13px;color:#475569;">${
            p.template === "consultation-cancelled"
              ? `If you wish to book a new slot, visit <a href="https://celawllp.com/contact" style="color:#0f1b2d;font-weight:600;">celawllp.com/contact</a> or call +254 757 199 141.`
              : `In-person consultations take place at our Diani Beach chambers (5597-80401, Kenya). Reply to this email or call +254 757 199 141 if you need any adjustment.`
          }</p>`;

    return {
      subject: role === "advocate" ? `[Staff Copy] ${meta.subject}` : meta.subject,
      html: emailLayout({
        badgeText: meta.badge,
        badgeBg: meta.badgeBg,
        badgeColor: meta.badgeColor,
        heading: role === "client" ? meta.clientHeading : meta.advocateHeading,
        subtitle: `Reference ${ref} · ${area}`,
        bodyHtml: `
          <p style="margin:0 0 14px;">${role === "client" ? `Dear <strong>${escapeHtml(name)}</strong>,` : `Hello <strong>${escapeHtml(p.advocateName || "Advocate")}</strong>,`}</p>
          <p style="margin:0 0 16px;">${role === "client" ? meta.introClient : meta.introAdvocate}</p>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;margin:16px 0;">
            <tr><td colspan="2" style="background-color:#0f1b2d;color:#ffffff;padding:10px 14px;font-size:12px;font-weight:700;letter-spacing:0.05em;text-transform:uppercase;">Appointment Details</td></tr>
            ${renderSummaryRows(rows)}
          </table>
          ${meetBlock}
          ${notesBlock}
          ${footerAction}`,
      }),
      text: [
        meta.subject,
        `Reference: ${ref}`,
        `Client: ${name}`,
        `Practice Area: ${area}`,
        `Date & Time: ${formattedDate} at ${time} (EAT)`,
        p.advocateName ? `Assigned Advocate: ${p.advocateName}` : "",
        safeMeetUrl && p.template !== "consultation-cancelled" ? `Google Meet: ${safeMeetUrl}` : "",
        role === "advocate" && p.notes ? `Notes: ${p.notes}` : "",
      ]
        .filter(Boolean)
        .join("\n"),
    };
  }

  if (p.template === "lawyer-application-submitted") {
    return {
      subject: "Lawyer Application Received — C & E Law LLP",
      html: emailLayout({
        badgeText: "Application",
        heading: "Lawyer Application Received",
        subtitle: "Administrator review required",
        bodyHtml: `<p>A verified lawyer application is awaiting review.</p>
          <p><strong>Applicant:</strong> ${escapeHtml(p.applicationName ?? "Applicant")}</p>
          <p><strong>Email:</strong> ${escapeHtml(p.applicationEmail ?? "")}</p>
          <p>Review pending applications in the management portal.</p>`,
      }),
      text: `Lawyer Application Received from ${p.applicationName ?? "Applicant"} (${p.applicationEmail ?? ""}).`,
    };
  }

  const safeActionLink = safeHttpsUrl(p.actionLink);
  if (!safeActionLink) {
    throw new Error("Invalid activation link URL.");
  }

  return {
    subject: "Lawyer Application Approved — C & E Law LLP",
    html: emailLayout({
      badgeText: "Approved",
      badgeBg: "#166534",
      badgeColor: "#ffffff",
      heading: "Your Lawyer Application Is Approved",
      subtitle: "Activate your firm portal account",
      bodyHtml: `<p>Dear ${escapeHtml(p.applicationName ?? "Applicant")},</p>
        <p>Your application has been approved. Use the secure activation link below to open your firm account.</p>
        <p><a href="${escapeHtml(safeActionLink)}" style="display:inline-block;padding:10px 18px;background:#0f1b2d;color:#ffffff;text-decoration:none;border-radius:6px;border-bottom:2px solid #c8a45c;">Activate Account</a></p>
        <p>If you did not request access, contact the firm directly.</p>`,
    }),
    text: `Your lawyer application has been approved. Activate your account: ${safeActionLink}`,
  };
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

  const expected = Deno.env.get("INTERNAL_EMAIL_SECRET") || "";
  const provided =
    req.headers.get("x-internal-email-secret") ||
    (req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "");

  if (!expected || !provided || !constantTimeEqual(provided, expected)) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 });
  }

  try {
    const payload = (await req.json()) as EmailPayload;
    if (
      !payload?.template ||
      ![
        "consultation-confirmed",
        "consultation-rescheduled",
        "consultation-cancelled",
        "lawyer-application-submitted",
        "lawyer-application-approved",
      ].includes(payload.template) ||
      typeof payload.to !== "string" ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.to)
    ) {
      return new Response(JSON.stringify({ error: "Missing template or recipient" }), {
        status: 400,
      });
    }

    if (
      payload.template.startsWith("lawyer-application-") &&
      (!payload.applicationName ||
        !payload.applicationEmail ||
        (payload.template === "lawyer-application-approved" && !payload.actionLink))
    ) {
      return new Response(JSON.stringify({ error: "Missing application email details" }), {
        status: 400,
      });
    }

    const apiKey = Deno.env.get("RESEND_API_KEY");
    const from = Deno.env.get("EMAIL_FROM") || "C & E Law LLP <notifications@celawllp.com>";

    if (!apiKey) {
      return new Response(JSON.stringify({ ok: true, skipped: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    const { subject, html, text } = renderEmail(payload);
    const headers: Record<string, string> = {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    };
    if (payload.idempotencyKey) headers["Idempotency-Key"] = payload.idempotencyKey;

    const body: Record<string, unknown> = { from, to: [payload.to], subject, html, text };
    if (payload.replyTo) body.reply_to = payload.replyTo;

    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      throw new Error(`Email delivery failed (${res.status}).`);
    }

    const data = await res.json();
    return new Response(JSON.stringify({ ok: true, id: data.id }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("[send-email] request failed:", err instanceof Error ? err.name : "UnknownError");
    return new Response(JSON.stringify({ error: "Email dispatch failed" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
});
