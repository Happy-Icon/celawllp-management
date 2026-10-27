import type { ReactNode } from "react";
import { Scale } from "lucide-react";

export function AuthLayout({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="relative hidden flex-col justify-between bg-brand p-12 text-primary-foreground lg:flex">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-md bg-sidebar-primary text-sidebar-primary-foreground"><Scale className="h-5 w-5" /></div>
          <span className="font-display text-xl">C&amp;E Advocates</span>
        </div>
        <div>
          <h2 className="text-4xl font-semibold leading-tight">Every matter, every shilling,<br />every court date — in one place.</h2>
          <p className="mt-4 max-w-md text-primary-foreground/75">Law Firm Management System for conveyancing, litigation and billing.</p>
        </div>
        <p className="text-xs text-primary-foreground/60">Authorised firm users only.</p>
      </div>
      <div className="flex items-center justify-center p-6">
        <div className="w-full max-w-sm">
          <div className="mb-8 flex items-center gap-2 lg:hidden">
            <Scale className="h-5 w-5 text-primary" /><span className="font-display text-lg">C&amp;E</span>
          </div>
          <h1 className="text-2xl font-semibold">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
          <div className="mt-6">{children}</div>
        </div>
      </div>
    </div>
  );
}
