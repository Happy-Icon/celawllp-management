import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";

const VALID_AREAS = new Set(["land", "litigation", "family", "immigration", "compliance", "advisory"]);

const AREA_LABELS: Record<string, string> = {
  land: "Conveyancing & Land",
  litigation: "Litigation",
  family: "Family Law",
  immigration: "Immigration",
  compliance: "Government Regulatory Compliance",
  advisory: "Legal Advisory",
};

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

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers,
    body: JSON.stringify({ from, to: [opts.to], subject: opts.subject, html: opts.html }),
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
    Deno.env.get("ALLOWED_PUBLIC_ORIGINS") ||
    "https://celawllp.com,https://www.celawllp.com,http://localhost:3000,http://localhost:5173";
  const allowed = allowedRaw.split(",").map((s) => s.trim()).filter(Boolean);
  const allowOrigin = origin && allowed.includes(origin) ? origin : allowed[0] || "https://celawllp.com";
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Headers": "content-type, apikey, authorization",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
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
      return new Response(JSON.stringify({ error: "Security verification failed. Please complete the check and try again." }), {
        status: 403,
        headers: { ...cors, "Content-Type": "application/json" },
      });
    }

    const client_name = String(body.client_name ?? "").trim();
    const client_email = String(body.client_email ?? "").trim().toLowerCase();
    const client_phone = String(body.client_phone ?? "").trim();
    const practice_area = String(body.practice_area ?? "advisory").trim().toLowerCase();
    const preferred_date = String(body.preferred_date ?? "").trim();
    const preferred_time = String(body.preferred_time ?? "").trim();
    const notes = typeof body.notes === "string" ? body.notes.trim().slice(0, 2000) : null;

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
    if (!VALID_AREAS.has(practice_area)) {
      return new Response(JSON.stringify({ error: "Please choose a valid practice area." }), {
        status: 400,
        headers: { ...cors, "Content-Type": "application/json" },
      });
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(preferred_date) || preferred_time.length < 3) {
      return new Response(JSON.stringify({ error: "Please choose a preferred consultation date and time." }), {
        status: 400,
        headers: { ...cors, "Content-Type": "application/json" },
      });
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, serviceRoleKey);

    const { data: inserted, error } = await supabase
      .from("consultations")
      .insert({
        client_name,
        client_email,
        client_phone,
        practice_area,
        preferred_date,
        preferred_time,
        notes: notes || null,
        status: "pending",
      })
      .select("id")
      .single();

    if (error) {
      return new Response(JSON.stringify({ error: error.message }), {
        status: 400,
        headers: { ...cors, "Content-Type": "application/json" },
      });
    }

    const areaLabel = AREA_LABELS[practice_area] ?? practice_area;
    const firmInbox = Deno.env.get("FIRM_NOTIFICATION_EMAIL") || "info@celawllp.com";

    const [clientMail] = await Promise.allSettled([
      sendResendEmail({
        to: client_email,
        idempotencyKey: `consultation-received-${inserted.id}`,
        subject: "We received your consultation request — C & E Law LLP",
        html: emailLayout(
          "Consultation Request Received",
          `<p>Dear ${escapeHtml(client_name)},</p>
           <p>Thank you for contacting <strong>C &amp; E Law LLP Advocates</strong>. We have received your consultation request for <strong>${escapeHtml(areaLabel)}</strong> on <strong>${escapeHtml(preferred_date)}</strong> at <strong>${escapeHtml(preferred_time)}</strong> (East Africa Time).</p>
           <p>One of our advocates will review your request and confirm your appointment shortly.</p>`,
        ),
      }),
      sendResendEmail({
        to: firmInbox,
        idempotencyKey: `consultation-alert-${inserted.id}`,
        subject: `New consultation booking: ${client_name} (${areaLabel})`,
        html: emailLayout(
          "New Public Consultation Request",
          `<p>A new consultation request was submitted via <strong>celawllp.com</strong>:</p>
           <ul>
             <li><strong>Client:</strong> ${escapeHtml(client_name)}</li>
             <li><strong>Email:</strong> ${escapeHtml(client_email)}</li>
             <li><strong>Phone:</strong> ${escapeHtml(client_phone)}</li>
             <li><strong>Practice Area:</strong> ${escapeHtml(areaLabel)}</li>
             <li><strong>Preferred Slot:</strong> ${escapeHtml(preferred_date)} at ${escapeHtml(preferred_time)}</li>
           </ul>
           ${notes ? `<p><strong>Notes:</strong> ${escapeHtml(notes)}</p>` : ""}
           <p><a href="https://app.celawllp.com/consultations" style="display:inline-block;padding:10px 16px;background:#0f1b2d;color:#ffffff;text-decoration:none;border-radius:4px;">Review in Practice Portal</a></p>`,
        ),
      }),
    ]);

    if (clientMail.status === "fulfilled" && clientMail.value.ok && !clientMail.value.skipped) {
      await supabase
        .from("consultations")
        .update({ confirmation_sent_at: new Date().toISOString() })
        .eq("id", inserted.id);
    }

    return new Response(JSON.stringify({ ok: true, id: inserted.id }), {
      status: 201,
      headers: { ...cors, "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("[submit-consultation] error:", err);
    return new Response(
      JSON.stringify({ error: "Unable to process your request right now. Please try again or call +254 757 199 141." }),
      {
        status: 500,
        headers: { ...cors, "Content-Type": "application/json" },
      },
    );
  }
});
