export interface BookingEmailDetails {
  id: string;
  clientName: string;
  clientEmail: string;
  clientPhone: string;
  practiceAreaLabel: string;
  preferredDate: string;
  preferredTime: string;
  notes?: string | null;
  advocateName?: string | null;
  meetUrl?: string | null;
  portalUrl?: string | null;
  receivedAtLabel?: string | null;
}

export function formatBookingReference(id: string): string {
  const hex = id
    .replace(/[^a-fA-F0-9]/g, "")
    .slice(0, 8)
    .toUpperCase();
  return `CONS-${hex || "BOOKING"}`;
}

export function formatEatDate(dateStr: string): string {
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

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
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

export function wrapBrandedEmail(opts: {
  badgeText: string;
  badgeColorBg: string;
  badgeColorText: string;
  heading: string;
  subtitle?: string;
  bodyHtml: string;
}): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0" />
  <title>${escapeHtml(opts.heading)}</title>
</head>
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
                    <span style="display:inline-block;padding:5px 10px;border-radius:999px;background-color:${opts.badgeColorBg};color:${opts.badgeColorText};font-size:11px;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;">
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
              <div style="font-size:14px;line-height:1.65;color:#334155;">
                ${opts.bodyHtml}
              </div>
            </td>
          </tr>
          <tr>
            <td style="padding:18px 28px;background-color:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;line-height:1.6;color:#64748b;">
              <p style="margin:0 0 6px;color:#0f1b2d;font-weight:600;">
                C &amp; E Law LLP Advocates
              </p>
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

export function renderClientBookingReceivedEmail(details: BookingEmailDetails): {
  subject: string;
  html: string;
  text: string;
} {
  const ref = formatBookingReference(details.id);
  const formattedDate = formatEatDate(details.preferredDate);
  const summaryRows = renderSummaryRows([
    { label: "Booking Reference", valueHtml: `<strong>${escapeHtml(ref)}</strong>` },
    { label: "Client Name", valueHtml: escapeHtml(details.clientName) },
    { label: "Email Address", valueHtml: escapeHtml(details.clientEmail) },
    { label: "Phone Number", valueHtml: escapeHtml(details.clientPhone) },
    { label: "Practice Area", valueHtml: escapeHtml(details.practiceAreaLabel) },
    {
      label: "Preferred Date & Time",
      valueHtml: `<strong>${escapeHtml(formattedDate)}</strong> at <strong>${escapeHtml(details.preferredTime)}</strong> (EAT)`,
    },
    { label: "Current Status", valueHtml: "Pending Advocate Confirmation" },
  ]);

  const notesBlock = details.notes
    ? `<div style="margin:20px 0;padding:14px 16px;background-color:#faf8f4;border-left:4px solid #c8a45c;border-radius:4px;">
        <p style="margin:0 0 6px;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:#0f1b2d;">
          Your Submitted Legal Matter Summary
        </p>
        <p style="margin:0;font-size:13px;color:#334155;white-space:pre-line;">${escapeHtml(details.notes)}</p>
      </div>`
    : "";

  const bodyHtml = `
    <p style="margin:0 0 14px;">Dear <strong>${escapeHtml(details.clientName)}</strong>,</p>
    <p style="margin:0 0 18px;">
      Thank you for contacting <strong>C &amp; E Law LLP Advocates</strong>. We have safely received your consultation request and logged it under reference <strong>${escapeHtml(ref)}</strong>.
    </p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;margin:16px 0;">
      <tr>
        <td colspan="2" style="background-color:#0f1b2d;color:#ffffff;padding:10px 14px;font-size:12px;font-weight:700;letter-spacing:0.05em;text-transform:uppercase;">
          Consultation Request Summary
        </td>
      </tr>
      ${summaryRows}
    </table>
    ${notesBlock}
    <div style="margin:20px 0;padding:16px;background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;">
      <p style="margin:0 0 8px;font-size:13px;font-weight:700;color:#0f1b2d;">What Happens Next</p>
      <ol style="margin:0;padding-left:18px;font-size:13px;color:#334155;">
        <li style="margin-bottom:4px;">Our chambers team reviews your inquiry and assigns the relevant advocate.</li>
        <li style="margin-bottom:4px;">You will receive a confirmation email (with a Google Meet link if virtual, or Diani office directions if in-person).</li>
        <li>Need urgent assistance? Call <a href="tel:+254757199141" style="color:#0f1b2d;font-weight:600;">+254 757 199 141</a> or email Partners Cynthia Wambua (<a href="mailto:wambua@celawllp.com" style="color:#0f1b2d;">wambua@celawllp.com</a>) or Ezra Nyariki (<a href="mailto:nyariki@celawllp.com" style="color:#0f1b2d;">nyariki@celawllp.com</a>).</li>
      </ol>
    </div>
  `;

  const text = [
    `C & E Law LLP Advocates — Consultation Request Received (${ref})`,
    "",
    `Dear ${details.clientName},`,
    "",
    `Thank you for contacting C & E Law LLP Advocates. We have received your consultation request.`,
    "",
    `Booking Reference: ${ref}`,
    `Client Name: ${details.clientName}`,
    `Email: ${details.clientEmail}`,
    `Phone: ${details.clientPhone}`,
    `Practice Area: ${details.practiceAreaLabel}`,
    `Preferred Slot: ${formattedDate} at ${details.preferredTime} (EAT)`,
    `Status: Pending Advocate Confirmation`,
    details.notes ? `\nMatter Summary:\n${details.notes}` : "",
    "",
    "Office: 5597-80401, Diani Beach, Kenya | Mon-Fri 8:00 AM - 5:00 PM EAT | Tel: +254 757 199 141",
  ]
    .filter(Boolean)
    .join("\n");

  return {
    subject: `Consultation Request Received [${ref}] — C & E Law LLP Advocates`,
    html: wrapBrandedEmail({
      badgeText: "Pending Confirmation",
      badgeColorBg: "#c8a45c",
      badgeColorText: "#0f1b2d",
      heading: "We Have Received Your Consultation Request",
      subtitle: `Reference ${ref} · Submitted for ${formattedDate} at ${details.preferredTime} (EAT)`,
      bodyHtml,
    }),
    text,
  };
}

export function renderFirmBookingAlertEmail(details: BookingEmailDetails): {
  subject: string;
  html: string;
  text: string;
} {
  const ref = formatBookingReference(details.id);
  const formattedDate = formatEatDate(details.preferredDate);
  const portalUrl = details.portalUrl || "https://app.celawllp.com/consultations";

  const summaryRows = renderSummaryRows([
    { label: "Booking Reference", valueHtml: `<strong>${escapeHtml(ref)}</strong>` },
    { label: "Client Full Name", valueHtml: `<strong>${escapeHtml(details.clientName)}</strong>` },
    {
      label: "Client Email",
      valueHtml: `<a href="mailto:${escapeHtml(details.clientEmail)}" style="color:#0f1b2d;font-weight:600;">${escapeHtml(details.clientEmail)}</a>`,
    },
    {
      label: "Client Phone",
      valueHtml: `<a href="tel:${escapeHtml(details.clientPhone.replace(/\s+/g, ""))}" style="color:#0f1b2d;font-weight:600;">${escapeHtml(details.clientPhone)}</a>`,
    },
    { label: "Practice Area", valueHtml: escapeHtml(details.practiceAreaLabel) },
    {
      label: "Requested Slot (EAT)",
      valueHtml: `<strong>${escapeHtml(formattedDate)}</strong> at <strong>${escapeHtml(details.preferredTime)}</strong>`,
    },
    {
      label: "Received",
      valueHtml: escapeHtml(details.receivedAtLabel || "Just now via celawllp.com"),
    },
  ]);

  const notesBlock = details.notes
    ? `<div style="margin:20px 0;padding:16px;background-color:#faf8f4;border:1px solid #e6d5ad;border-left:4px solid #c8a45c;border-radius:6px;">
        <p style="margin:0 0 6px;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:#0f1b2d;">
          Client Matter Description
        </p>
        <p style="margin:0;font-size:13px;color:#1e293b;white-space:pre-line;">${escapeHtml(details.notes)}</p>
      </div>`
    : "";

  const bodyHtml = `
    <p style="margin:0 0 16px;">
      A prospective client has submitted a new consultation request on <strong>celawllp.com</strong>. Reply directly to this email to message the client, or open the Practice Portal to assign an advocate and confirm the slot.
    </p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;margin:16px 0;">
      <tr>
        <td colspan="2" style="background-color:#0f1b2d;color:#ffffff;padding:10px 14px;font-size:12px;font-weight:700;letter-spacing:0.05em;text-transform:uppercase;">
          Prospective Client &amp; Booking Details
        </td>
      </tr>
      ${summaryRows}
    </table>
    ${notesBlock}
    <p style="margin:24px 0 8px;">
      <a href="${escapeHtml(portalUrl)}" style="display:inline-block;padding:12px 22px;background-color:#0f1b2d;color:#ffffff;font-size:14px;font-weight:600;text-decoration:none;border-radius:6px;border-bottom:3px solid #c8a45c;">
        Review &amp; Assign Advocate in Practice Portal
      </a>
    </p>
  `;

  const text = [
    `NEW CONSULTATION BOOKING [${ref}] — ${details.clientName} (${details.practiceAreaLabel})`,
    "",
    `Client Name: ${details.clientName}`,
    `Email: ${details.clientEmail}`,
    `Phone: ${details.clientPhone}`,
    `Practice Area: ${details.practiceAreaLabel}`,
    `Requested Slot: ${formattedDate} at ${details.preferredTime} (EAT)`,
    details.notes ? `\nMatter Description:\n${details.notes}` : "",
    "",
    `Review in Practice Portal: ${portalUrl}`,
  ]
    .filter(Boolean)
    .join("\n");

  return {
    subject: `New Consultation [${ref}]: ${details.clientName} — ${details.practiceAreaLabel}`,
    html: wrapBrandedEmail({
      badgeText: "New Booking",
      badgeColorBg: "#c8a45c",
      badgeColorText: "#0f1b2d",
      heading: "New Public Consultation Booking",
      subtitle: `Reference ${ref} · Requested ${formattedDate} at ${details.preferredTime} (EAT)`,
      bodyHtml,
    }),
    text,
  };
}

export function renderConsultationStatusEmail(
  template: "consultation-confirmed" | "consultation-rescheduled" | "consultation-cancelled",
  recipientRole: "client" | "advocate",
  details: BookingEmailDetails,
): { subject: string; html: string; text: string } {
  const ref = formatBookingReference(details.id);
  const formattedDate = formatEatDate(details.preferredDate);
  const portalUrl = details.portalUrl || "https://app.celawllp.com/consultations";

  const metaByTemplate = {
    "consultation-confirmed": {
      badge: "Confirmed",
      badgeBg: "#166534",
      badgeText: "#ffffff",
      clientHeading: "Your Consultation Is Confirmed",
      advocateHeading: `Assigned Consultation Confirmed [${ref}]`,
      subject: `Consultation Confirmed [${ref}] (${formattedDate}) — C & E Law LLP`,
      introClient: `Your consultation with <strong>C &amp; E Law LLP Advocates</strong> is confirmed.`,
      introAdvocate: `You have been assigned to the confirmed consultation below.`,
    },
    "consultation-rescheduled": {
      badge: "Rescheduled",
      badgeBg: "#c8a45c",
      badgeText: "#0f1b2d",
      clientHeading: "Your Consultation Has Been Rescheduled",
      advocateHeading: `Assigned Consultation Rescheduled [${ref}]`,
      subject: `Consultation Rescheduled [${ref}] (${formattedDate}) — C & E Law LLP`,
      introClient: `Your consultation schedule has been updated to the new date and time below.`,
      introAdvocate: `The consultation schedule has been updated for your calendar.`,
    },
    "consultation-cancelled": {
      badge: "Cancelled",
      badgeBg: "#991b1b",
      badgeText: "#ffffff",
      clientHeading: "Your Consultation Was Cancelled",
      advocateHeading: `Consultation Cancelled [${ref}]`,
      subject: `Consultation Cancelled [${ref}] — C & E Law LLP`,
      introClient: `Your scheduled consultation below has been cancelled.`,
      introAdvocate: `The consultation record below has been marked cancelled.`,
    },
  }[template];

  const rows: Array<{ label: string; valueHtml: string }> = [
    { label: "Booking Reference", valueHtml: `<strong>${escapeHtml(ref)}</strong>` },
    { label: "Client Name", valueHtml: escapeHtml(details.clientName) },
  ];

  if (recipientRole === "advocate") {
    rows.push(
      {
        label: "Client Email",
        valueHtml: `<a href="mailto:${escapeHtml(details.clientEmail)}" style="color:#0f1b2d;">${escapeHtml(details.clientEmail)}</a>`,
      },
      { label: "Client Phone", valueHtml: escapeHtml(details.clientPhone) },
    );
  }

  rows.push(
    { label: "Practice Area", valueHtml: escapeHtml(details.practiceAreaLabel) },
    {
      label: "Date & Time (EAT)",
      valueHtml: `<strong>${escapeHtml(formattedDate)}</strong> at <strong>${escapeHtml(details.preferredTime)}</strong>`,
    },
  );

  if (details.advocateName) {
    rows.push({ label: "Assigned Advocate", valueHtml: escapeHtml(details.advocateName) });
  }

  const meetBlock =
    details.meetUrl && template !== "consultation-cancelled"
      ? `<div style="margin:20px 0;padding:16px;background-color:#eff6ff;border:1px solid #bfdbfe;border-radius:8px;">
          <p style="margin:0 0 8px;font-size:13px;font-weight:700;color:#1e3a8a;">
            Video Consultation (Google Meet)
          </p>
          <a href="${escapeHtml(details.meetUrl)}" style="display:inline-block;padding:10px 18px;background-color:#0f1b2d;color:#ffffff;font-size:13px;font-weight:600;text-decoration:none;border-radius:6px;">
            Join Google Meet
          </a>
        </div>`
      : "";

  const notesBlock =
    recipientRole === "advocate" && details.notes
      ? `<div style="margin:18px 0;padding:14px 16px;background-color:#faf8f4;border-left:4px solid #c8a45c;border-radius:4px;">
          <p style="margin:0 0 4px;font-size:12px;font-weight:700;text-transform:uppercase;color:#0f1b2d;">
            Client Matter Notes
          </p>
          <p style="margin:0;font-size:13px;color:#334155;white-space:pre-line;">${escapeHtml(details.notes)}</p>
        </div>`
      : "";

  const ctaBlock =
    recipientRole === "advocate"
      ? `<p style="margin:20px 0 0;">
          <a href="${escapeHtml(portalUrl)}" style="display:inline-block;padding:10px 18px;background-color:#0f1b2d;color:#ffffff;font-size:13px;font-weight:600;text-decoration:none;border-radius:6px;border-bottom:2px solid #c8a45c;">
            Open Consultation in Practice Portal
          </a>
        </p>`
      : `<p style="margin:16px 0 0;font-size:13px;color:#475569;">
          ${template === "consultation-cancelled" ? `To book another appointment, visit <a href="https://celawllp.com/contact" style="color:#0f1b2d;font-weight:600;">celawllp.com/contact</a> or call +254 757 199 141.` : `In-person consultations take place at our Diani Beach chambers (5597-80401, Kenya). Call +254 757 199 141 if you need any adjustment.`}
        </p>`;

  const bodyHtml = `
    <p style="margin:0 0 14px;">
      ${recipientRole === "client" ? `Dear <strong>${escapeHtml(details.clientName)}</strong>,` : `Hello <strong>${escapeHtml(details.advocateName || "Advocate")}</strong>,`}
    </p>
    <p style="margin:0 0 16px;">
      ${recipientRole === "client" ? metaByTemplate.introClient : metaByTemplate.introAdvocate}
    </p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;margin:16px 0;">
      <tr>
        <td colspan="2" style="background-color:#0f1b2d;color:#ffffff;padding:10px 14px;font-size:12px;font-weight:700;letter-spacing:0.05em;text-transform:uppercase;">
          Appointment Details
        </td>
      </tr>
      ${renderSummaryRows(rows)}
    </table>
    ${meetBlock}
    ${notesBlock}
    ${ctaBlock}
  `;

  const text = [
    `${metaByTemplate.subject}`,
    "",
    `Reference: ${ref}`,
    `Client: ${details.clientName} (${details.clientEmail}, ${details.clientPhone})`,
    `Practice Area: ${details.practiceAreaLabel}`,
    `Slot: ${formattedDate} at ${details.preferredTime} (EAT)`,
    details.advocateName ? `Assigned Advocate: ${details.advocateName}` : "",
    details.meetUrl && template !== "consultation-cancelled"
      ? `Google Meet: ${details.meetUrl}`
      : "",
    recipientRole === "advocate" && details.notes ? `Notes: ${details.notes}` : "",
    recipientRole === "advocate" ? `Portal: ${portalUrl}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  return {
    subject:
      recipientRole === "advocate"
        ? `[Staff Copy] ${metaByTemplate.subject}`
        : metaByTemplate.subject,
    html: wrapBrandedEmail({
      badgeText: metaByTemplate.badge,
      badgeColorBg: metaByTemplate.badgeBg,
      badgeColorText: metaByTemplate.badgeText,
      heading:
        recipientRole === "client" ? metaByTemplate.clientHeading : metaByTemplate.advocateHeading,
      subtitle: `Reference ${ref} · ${details.practiceAreaLabel}`,
      bodyHtml,
    }),
    text,
  };
}
