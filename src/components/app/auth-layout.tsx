import type { ReactNode } from "react";
import { ArrowLeft, CalendarCheck2, Receipt, ShieldCheck } from "lucide-react";

const PUBLIC_SITE_URL = import.meta.env["VITE_PUBLIC_SITE_URL"] || "https://celawllp.com";

const PORTAL_PILLARS = [
  {
    icon: CalendarCheck2,
    title: "Matters & Court Diary",
    detail: "Synced attendances & file registers",
  },
  {
    icon: Receipt,
    title: "Client Ledger & VAT",
    detail: "Real-time Kenyan Shilling accounting",
  },
  {
    icon: ShieldCheck,
    title: "Role-Scoped Security",
    detail: "8-digit passwordless OTP & Turnstile",
  },
];

export function AuthLayout({
  title,
  subtitle,
  eyebrow,
  children,
}: {
  title: string;
  subtitle?: string;
  eyebrow?: string;
  children: ReactNode;
}) {
  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="relative hidden flex-col justify-between overflow-hidden bg-[#0f1b2d] p-12 text-white lg:flex">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-28 -right-28 h-80 w-80 rounded-full bg-[#c8a45c]/10 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-24 -left-24 h-72 w-72 rounded-full bg-[#c8a45c]/10 blur-3xl"
        />

        <div className="relative flex items-center justify-between">
          <div className="flex items-center gap-3">
            <span className="font-display text-3xl font-semibold tracking-wider">
              C <span className="text-[#c8a45c]">&amp;</span> E
            </span>
            <span aria-hidden="true" className="h-5 w-px bg-[#c8a45c]/40" />
            <span className="text-[11px] font-medium uppercase tracking-[0.22em] text-[#c8a45c]">
              Law LLP Advocates
            </span>
          </div>
          <a
            href={PUBLIC_SITE_URL}
            className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-xs text-white/80 transition-colors hover:border-[#c8a45c]/60 hover:text-[#c8a45c]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            celawllp.com
          </a>
        </div>

        <div className="relative space-y-7">
          <div>
            <div className="mb-3 flex items-center gap-2.5">
              <span aria-hidden="true" className="h-px w-8 bg-[#c8a45c]" />
              <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#c8a45c]">
                Internal Practice Portal
              </p>
            </div>
            <h2 className="font-display text-4xl font-semibold leading-tight text-white">
              Every matter, every shilling,
              <br />
              every court date — in one place.
            </h2>
            <p className="mt-4 max-w-md text-sm leading-relaxed text-white/75">
              Secure practice workspace for C &amp; E Law LLP Advocates: client intake,
              conveyancing, civil &amp; criminal litigation, billing, and court calendar tracking.
            </p>
          </div>

          <div className="grid max-w-lg grid-cols-3 gap-3">
            {PORTAL_PILLARS.map((pillar) => (
              <div
                key={pillar.title}
                className="rounded-xl border border-white/10 bg-white/[0.03] p-3.5"
              >
                <pillar.icon className="h-4 w-4 text-[#c8a45c]" />
                <p className="mt-2 text-xs font-semibold text-white">{pillar.title}</p>
                <p className="mt-1 text-[11px] leading-snug text-white/60">{pillar.detail}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="relative flex items-center gap-2.5 border-t border-white/10 pt-5 text-xs text-white/65">
          <ShieldCheck className="h-4 w-4 shrink-0 text-[#c8a45c]" />
          <span>Protected by Cloudflare Turnstile · Restricted to authorised firm accounts.</span>
        </div>
      </div>

      <div className="flex flex-col items-center justify-center bg-background px-5 py-8 sm:px-8">
        <div className="w-full max-w-[440px]">
          <div className="mb-6 flex items-center justify-between lg:hidden">
            <div className="flex items-center gap-2">
              <span className="font-display text-2xl font-semibold tracking-wider text-foreground">
                C <span className="text-[#c8a45c]">&amp;</span> E
              </span>
              <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                Staff Portal
              </span>
            </div>
            <a
              href={PUBLIC_SITE_URL}
              className="inline-flex items-center gap-1 rounded-full border bg-card px-3 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
            >
              <ArrowLeft className="h-3 w-3" /> Website
            </a>
          </div>

          <div className="overflow-hidden rounded-2xl border border-border/80 bg-card shadow-card">
            <div className="h-[2px] w-full bg-gradient-to-r from-transparent via-[#c8a45c] to-transparent" />
            <div className="p-7 sm:p-9">
              {eyebrow && (
                <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-[#c8a45c]">
                  {eyebrow}
                </p>
              )}
              <h1 className="font-display text-2xl font-semibold tracking-tight text-foreground sm:text-[26px]">
                {title}
              </h1>
              {subtitle && (
                <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{subtitle}</p>
              )}
              <div className="mt-6">{children}</div>
            </div>
          </div>

          <p className="mt-5 text-center text-xs text-muted-foreground">
            C &amp; E Law LLP Advocates · Diani Beach, Kenya
          </p>
        </div>
      </div>
    </div>
  );
}
