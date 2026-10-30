import { cn } from "@/lib/utils";

const styles: Record<string, string> = {
  paid: "bg-success/12 text-success border-success/25",
  completed: "bg-success/12 text-success border-success/25",
  issued: "bg-success/12 text-success border-success/25",
  collected: "bg-success/12 text-success border-success/25",
  attended: "bg-success/12 text-success border-success/25",
  done: "bg-success/12 text-success border-success/25",
  verified: "bg-success/12 text-success border-success/25",
  rejected: "bg-destructive/10 text-destructive border-destructive/25",
  pending_verification: "bg-warning/20 text-warning-foreground border-warning/40",
  partially_paid: "bg-info/12 text-info border-info/25",
  in_progress: "bg-info/12 text-info border-info/25",
  lodged: "bg-info/12 text-info border-info/25",
  registered: "bg-info/12 text-info border-info/25",
  scheduled: "bg-info/12 text-info border-info/25",
  pending: "bg-warning/20 text-warning-foreground border-warning/40",
  open: "bg-warning/20 text-warning-foreground border-warning/40",
  adjourned: "bg-warning/20 text-warning-foreground border-warning/40",
  overdue: "bg-destructive/10 text-destructive border-destructive/25",
  cancelled: "bg-muted text-muted-foreground border-border",
};

export function StatusBadge({ status, className }: { status: string; className?: string }) {
  const label = status.replace(/_/g, " ");
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium capitalize whitespace-nowrap",
        styles[status] ?? "bg-muted text-muted-foreground border-border",
        className,
      )}
    >
      {label}
    </span>
  );
}
