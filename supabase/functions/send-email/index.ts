type EmailTemplateName =
  | "consultation-confirmed"
  | "consultation-rescheduled"
  | "consultation-cancelled";

interface EmailPayload {
  template: EmailTemplateName;
  to: string;
  idempotencyKey?: string;
  clientName?: string;
  practiceArea?: string;
  preferredDate?: string;
  preferredTime?: string;
  advocateName?: string;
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

function renderEmail(p: EmailPayload): { subject: string; html: string } {
  const name = escapeHtml(p.clientName ?? "Client");
  const area = escapeHtml(p.practiceArea ?? "Legal Consultation");
  const date = escapeHtml(p.preferredDate ?? "");
  const time = escapeHtml(p.preferredTime ?? "");

  switch (p.template) {
    case "consultation-confirmed":
      return {
        subject: `Consultation Confirmed (${p.preferredDate ?? ""}) — C & E Law LLP`,
        html: emailLayout(
          "Your Consultation Is Confirmed",
          `<p>Dear ${name},</p>
           <p>Your consultation regarding <strong>${area}</strong> is confirmed for <strong>${date}</strong> at <strong>${time}</strong> (EAT).</p>
           ${p.advocateName ? `<p><strong>Assigned Advocate:</strong> ${escapeHtml(p.advocateName)}</p>` : ""}
           <p>Office location: 5597-80401, Diani Beach, Kenya. If you need to adjust your appointment, reply to this email or call +254 757 199 141.</p>`,
        ),
      };

    case "consultation-rescheduled":
      return {
        subject: `Consultation Rescheduled (${p.preferredDate ?? ""}) — C & E Law LLP`,
        html: emailLayout(
          "Consultation Rescheduled",
          `<p>Dear ${name},</p>
           <p>Your consultation regarding <strong>${area}</strong> has been rescheduled to <strong>${date}</strong> at <strong>${time}</strong> (EAT).</p>
           <p>Please let us know if this updated time does not work for you by calling +254 757 199 141.</p>`,
        ),
      };

    case "consultation-cancelled":
      return {
        subject: "Consultation Cancelled — C & E Law LLP",
        html: emailLayout(
          "Consultation Cancelled",
          `<p>Dear ${name},</p>
           <p>Your consultation scheduled for <strong>${date}</strong> at <strong>${time}</strong> has been cancelled.</p>
           <p>If you wish to book a new slot, visit <a href="https://celawllp.com/contact">celawllp.com/contact</a> or call +254 757 199 141.</p>`,
        ),
      };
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

  const expected = Deno.env.get("INTERNAL_EMAIL_SECRET") || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const provided =
    req.headers.get("x-internal-email-secret") ||
    (req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "");

  if (!expected || !provided || !constantTimeEqual(provided, expected)) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 });
  }

  try {
    const payload = (await req.json()) as EmailPayload;
    if (!payload?.template || !payload?.to) {
      return new Response(JSON.stringify({ error: "Missing template or recipient" }), { status: 400 });
    }

    const apiKey = Deno.env.get("RESEND_API_KEY");
    const from = Deno.env.get("EMAIL_FROM") || "C & E Law LLP <notifications@celawllp.com>";

    if (!apiKey) {
      return new Response(JSON.stringify({ ok: true, skipped: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    const { subject, html } = renderEmail(payload);
    const headers: Record<string, string> = {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    };
    if (payload.idempotencyKey) headers["Idempotency-Key"] = payload.idempotencyKey;

    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers,
      body: JSON.stringify({ from, to: [payload.to], subject, html }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`Resend API error (${res.status}): ${errText}`);
    }

    const data = await res.json();
    return new Response(JSON.stringify({ ok: true, id: data.id }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("[send-email] error:", err);
    return new Response(JSON.stringify({ error: err instanceof Error ? err.message : "Email dispatch failed" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
});
