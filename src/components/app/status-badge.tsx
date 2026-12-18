import { cn } from "@/lib/utils";

const successTone = "bg-success/12 text-success border-success/25";
const warningTone = "bg-warning/20 text-warning-foreground border-warning/40";
const infoTone = "bg-info/12 text-info border-info/25";
const destructiveTone = "bg-destructive/10 text-destructive border-destructive/25";
const neutralTone = "bg-muted text-muted-foreground border-border";

const styles: Record<string, string> = {
  // Financial & Billing
  paid: successTone,
  cleared: successTone,
  collected: successTone,
  verified: successTone,
  approved: successTone,
  partially_paid: infoTone,
  pending_verification: warningTone,
  unpaid: warningTone,
  paused: warningTone,

  // Legal Files, Tasks & Stages
  active: successTone,
  completed: successTone,
  issued: successTone,
  done: successTone,
  in_progress: infoTone,
  lodged: infoTone,
  registered: infoTone,
  awaiting_court: warningTone,
  pending: warningTone,
  open: warningTone,
  adjourned: warningTone,
  overdue: destructiveTone,
  rejected: destructiveTone,
  closed: neutralTone,
  archived: neutralTone,

  // Consultations, Court & Appointments
  confirmed: successTone,
  attended: successTone,
  scheduled: infoTone,
  rescheduled: infoTone,
  requested: warningTone,
  cancelled: neutralTone,
  no_show: neutralTone,

  // Users, CMS & Publishing
  published: successTone,
  enabled: successTone,
  draft: warningTone,
  hidden: neutralTone,
  inactive: neutralTone,
  suspended: destructiveTone,
  disabled: destructiveTone,

  // Reminders & Audit Logs
  sent: successTone,
  read: successTone,
  unread: infoTone,
  queued: infoTone,
  failed: destructiveTone,
  skipped: neutralTone,
  audit: infoTone,
  login: infoTone,
  update: infoTone,
  create: successTone,
  delete: destructiveTone,
};

export function StatusBadge({ status, className }: { status: string; className?: string }) {
  const normalized = status.trim().toLowerCase().replace(/[\s-]+/g, "_");
  const label = normalized.replace(/_/g, " ");
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium capitalize whitespace-nowrap",
        styles[normalized] ?? neutralTone,
        className,
      )}
    >
      {label}
    </span>
  );
}
