import type { ReactNode } from "react";
import { ArrowLeft, ShieldCheck } from "lucide-react";

const PUBLIC_SITE_URL = import.meta.env["VITE_PUBLIC_SITE_URL"] || "https://celawllp.com";

export function AuthLayout({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="relative hidden flex-col justify-between bg-[#0f1b2d] p-12 text-white lg:flex">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <span className="font-display text-2xl font-semibold tracking-wider">
              C <span className="text-[#c8a45c]">&amp;</span> E
            </span>
            <span className="text-xs uppercase tracking-[0.2em] text-[#c8a45c]">Law LLP Advocates</span>
          </div>
          <a
            href={PUBLIC_SITE_URL}
            className="inline-flex items-center gap-1.5 text-xs text-white/70 transition-colors hover:text-[#c8a45c]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            celawllp.com
          </a>
        </div>

        <div>
          <p className="mb-3 text-xs font-semibold uppercase tracking-[0.2em] text-[#c8a45c]">
            Staff Practice Portal
          </p>
          <h2 className="font-display text-4xl font-semibold leading-tight">
            Every matter, every shilling,
            <br />
            every court date — in one place.
          </h2>
          <p className="mt-4 max-w-md text-sm leading-relaxed text-white/70">
            Internal practice management for C &amp; E Law LLP Advocates: client intake, conveyancing, litigation,
            family, immigration, compliance, billing, and firm publishing.
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs text-white/60">
          <ShieldCheck className="h-4 w-4 text-[#c8a45c]" />
          <span>Protected by Cloudflare Turnstile · Restricted to authorised @celawllp.com accounts.</span>
        </div>
      </div>

      <div className="flex items-center justify-center bg-background p-6">
        <div className="w-full max-w-sm">
          <div className="mb-8 flex items-center justify-between lg:hidden">
            <span className="font-display text-xl font-semibold tracking-wider">
              C <span className="text-[#c8a45c]">&amp;</span> E <span className="text-xs font-normal text-muted-foreground">Staff Portal</span>
            </span>
            <a href={PUBLIC_SITE_URL} className="text-xs text-muted-foreground hover:text-foreground">
              &larr; Website
            </a>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
          <div className="mt-6">{children}</div>
        </div>
      </div>
    </div>
  );
}
