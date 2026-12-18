import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  AlertTriangle,
  ArrowRight,
  BellRing,
  CheckCircle2,
  ClipboardCheck,
  FolderOpen,
  Scale,
  Users,
} from "lucide-react";
import { formatDateTime, formatKsh } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ErrorState, LoadingState } from "@/components/app/states";
import type { WorkspaceCategoryFilter } from "@/lib/workspace-navigation";
import { readWorkspaceDashboard } from "@/server/modules/file-register.functions";

export function DashboardOverview({
  selectedLawyerId,
  onInspectLawyer,
  onOpenApprovals,
  onOpenFiles,
  onOpenDiary,
  onOpenReminders,
  onOpenFinance,
}: {
  selectedLawyerId: string;
  onInspectLawyer: (lawyerId: string) => void;
  onOpenApprovals: () => void;
  onOpenFiles?: (category?: WorkspaceCategoryFilter) => void;
  onOpenDiary?: () => void;
  onOpenReminders?: () => void;
  onOpenFinance?: () => void;
}) {
  const dashboardQuery = useQuery({
    queryKey: ["workspace-dashboard", selectedLawyerId || null],
    queryFn: () =>
      readWorkspaceDashboard({
        data: selectedLawyerId ? { inspectLawyerId: selectedLawyerId } : undefined,
      }),
  });

  if (dashboardQuery.isLoading) {
    return (
      <div className="no-print rounded-lg border bg-card shadow-card">
        <LoadingState label="Loading operational summary…" />
      </div>
    );
  }

  if (dashboardQuery.isError || !dashboardQuery.data) {
    return (
      <div className="no-print">
        <ErrorState
          error={dashboardQuery.error ?? new Error("Could not load operational dashboard summary.")}
          onRetry={() => void dashboardQuery.refetch()}
        />
      </div>
    );
  }

  const data = dashboardQuery.data;

  if (data.role === "admin") {
    const ind = data.indicators;
    const totalPendingActions =
      ind.pending_secretary_approvals +
      ind.pending_lawyer_approvals +
      (ind.pending_closure_requests ?? 0) +
      (ind.pending_correction_requests ?? 0) +
      ind.matters_requiring_attention +
      (ind.failed_reminders ?? 0);

    const actionItems = [
      {
        key: "secretary",
        label: "Pending secretary approvals",
        count: ind.pending_secretary_approvals,
        tone: "warning" as const,
        onClick: onOpenApprovals,
      },
      {
        key: "lawyer",
        label: "Pending lawyer applications",
        count: ind.pending_lawyer_approvals,
        tone: "warning" as const,
        to: "/users" as const,
      },
      {
        key: "closure",
        label: "File closure requests awaiting approval",
        count: ind.pending_closure_requests ?? 0,
        tone: "info" as const,
        onClick: onOpenApprovals,
      },
      {
        key: "correction",
        label: "Financial correction requests",
        count: ind.pending_correction_requests ?? 0,
        tone: "warning" as const,
        onClick: onOpenApprovals,
      },
      {
        key: "attention",
        label: "Legal files needing attention",
        count: ind.matters_requiring_attention,
        tone: "info" as const,
        onClick: onOpenFiles ? () => onOpenFiles("all") : undefined,
      },
      {
        key: "reminders",
        label: "Failed email reminder deliveries",
        count: ind.failed_reminders ?? 0,
        tone: "destructive" as const,
        onClick: onOpenReminders,
      },
    ].filter((item) => item.count > 0);

    const categoryRows: Array<{
      label: string;
      count: number;
      filter: WorkspaceCategoryFilter;
    }> = [
      { label: "Civil Litigation", count: ind.civil_cases, filter: "civil_litigation" },
      { label: "Criminal Litigation", count: ind.criminal_cases, filter: "criminal_litigation" },
      { label: "Conveyancing", count: ind.conveyancing_files, filter: "conveyancing" },
      { label: "Other Practice Areas", count: ind.other_matters, filter: "other" },
    ];

    return (
      <section className="no-print space-y-6">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            label="Active Files"
            value={String(ind.active_matters)}
            hint={`${ind.total_lawyers} active lawyers · ${ind.closed_files} closed`}
            onClick={onOpenFiles ? () => onOpenFiles("all") : undefined}
          />
          <StatCard
            label="Upcoming Court Dates"
            value={String(ind.upcoming_court_appearances)}
            hint="Scheduled attendances & mentions"
            onClick={onOpenDiary}
          />
          <StatCard
            label="Pending Actions"
            value={String(totalPendingActions)}
            hint="Approvals, file flags & delivery"
            valueClassName={totalPendingActions > 0 ? "text-warning-foreground" : undefined}
            onClick={onOpenApprovals}
          />
          <StatCard
            label="Outstanding Balances"
            value={formatKsh(ind.outstanding_balances)}
            hint={`Collected ${formatKsh(ind.total_payments_received)}`}
            valueClassName="text-accent-foreground"
            onClick={onOpenFinance}
          />
        </div>

        <div className="grid gap-4 lg:grid-cols-12">
          <div className="flex flex-col rounded-lg border bg-card shadow-card lg:col-span-5">
            <div className="flex items-center justify-between border-b px-4 py-3">
              <div className="flex items-center gap-2">
                <ClipboardCheck className="h-4 w-4 text-primary" />
                <h2 className="text-sm font-semibold">Action Required</h2>
              </div>
              <span className="text-xs text-muted-foreground tabular-nums">
                {actionItems.length} {actionItems.length === 1 ? "queue" : "queues"}
              </span>
            </div>
            <div className="flex-1 divide-y">
              {actionItems.length === 0 ? (
                <div className="flex flex-col items-center justify-center px-4 py-8 text-center">
                  <CheckCircle2 className="h-6 w-6 text-success" />
                  <p className="mt-2 text-sm font-medium text-foreground">All queues cleared</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    No pending approvals, overdue reminders, or flagged files.
                  </p>
                </div>
              ) : (
                actionItems.map((item) => {
                  const rowInner = (
                    <div className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-sm transition-colors hover:bg-muted/40">
                      <span className="flex items-center gap-2.5 text-foreground">
                        {item.tone === "destructive" ? (
                          <AlertTriangle className="h-4 w-4 shrink-0 text-destructive" />
                        ) : (
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${
                              item.tone === "warning" ? "bg-warning" : "bg-info"
                            }`}
                          />
                        )}
                        <span>{item.label}</span>
                      </span>
                      <span className="flex items-center gap-2">
                        <Badge
                          variant={item.tone === "destructive" ? "destructive" : "secondary"}
                          className="tabular-nums"
                        >
                          {item.count}
                        </Badge>
                        <ArrowRight className="h-3.5 w-3.5 text-muted-foreground" />
                      </span>
                    </div>
                  );
                  if (item.to) {
                    return (
                      <Link key={item.key} to={item.to} className="block">
                        {rowInner}
                      </Link>
                    );
                  }
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={item.onClick}
                      className="block w-full"
                    >
                      {rowInner}
                    </button>
                  );
                })
              )}
            </div>
          </div>

          <div className="flex flex-col rounded-lg border bg-card shadow-card lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
              <div className="flex items-center gap-2">
                <Scale className="h-4 w-4 text-primary" />
                <h2 className="text-sm font-semibold">Practice &amp; Financial Snapshot</h2>
              </div>
              {onOpenFiles && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs"
                  onClick={() => onOpenFiles("all")}
                >
                  Open Legal Files <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              )}
            </div>
            <div className="grid gap-4 p-4 sm:grid-cols-2">
              <div className="space-y-1">
                <p className="mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                  Files by Practice Area
                </p>
                {categoryRows.map((cat) => (
                  <button
                    key={cat.filter}
                    type="button"
                    onClick={onOpenFiles ? () => onOpenFiles(cat.filter) : undefined}
                    className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-sm transition-colors hover:bg-muted/50"
                  >
                    <span className="flex items-center gap-2 text-foreground">
                      <FolderOpen className="h-3.5 w-3.5 text-muted-foreground" />
                      {cat.label}
                    </span>
                    <span className="font-semibold tabular-nums">{cat.count}</span>
                  </button>
                ))}
                <div className="flex items-center justify-between border-t px-2.5 pt-2 text-xs text-muted-foreground">
                  <span>Concluded / Closed</span>
                  <span className="font-medium tabular-nums">{ind.closed_files}</span>
                </div>
              </div>

              <div className="flex flex-col justify-between rounded-lg border bg-muted/20 p-3.5">
                <div className="space-y-2.5">
                  <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                    Firm Fee Summary
                  </p>
                  <div className="flex items-baseline justify-between gap-2 text-sm">
                    <span className="text-muted-foreground">Total Billed</span>
                    <span className="font-semibold tabular-nums">
                      {formatKsh(ind.total_billed_fees)}
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between gap-2 text-sm">
                    <span className="text-muted-foreground">Collected</span>
                    <span className="font-semibold text-success tabular-nums">
                      {formatKsh(ind.total_payments_received)}
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between gap-2 border-t pt-2 text-sm">
                    <span className="font-medium text-foreground">Outstanding</span>
                    <span className="font-semibold text-accent-foreground tabular-nums">
                      {formatKsh(ind.outstanding_balances)}
                    </span>
                  </div>
                </div>
                {onOpenFinance && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="mt-3 w-full"
                    onClick={onOpenFinance}
                  >
                    View Finance Directory
                  </Button>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="overflow-x-auto rounded-lg border bg-card shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-primary" />
              <div>
                <h2 className="text-sm font-semibold">Lawyer-by-Lawyer Operational Overview</h2>
                <p className="text-xs text-muted-foreground">
                  Inspect any lawyer&apos;s individual workspace without leaving your administrator
                  session.
                </p>
              </div>
            </div>
            {selectedLawyerId && (
              <Button type="button" size="sm" variant="outline" onClick={() => onInspectLawyer("")}>
                Return to All Firm Files
              </Button>
            )}
          </div>
          <table className="w-full text-left text-xs">
            <thead className="bg-muted/50 text-muted-foreground">
              <tr>
                <th className="p-3 font-medium">Lawyer</th>
                <th className="p-3 font-medium">Active Files</th>
                <th className="p-3 font-medium">Upcoming Court</th>
                <th className="p-3 font-medium">Concluded / Closed</th>
                <th className="p-3 font-medium">Outstanding Payments</th>
                <th className="p-3 font-medium">Recent Activity</th>
                <th className="p-3 font-medium">Portal</th>
              </tr>
            </thead>
            <tbody>
              {data.lawyers.map((lawyer) => {
                const isSelected = selectedLawyerId === lawyer.lawyer_id;
                return (
                  <tr
                    key={lawyer.lawyer_id}
                    className={`border-t transition-colors hover:bg-muted/40 ${
                      isSelected ? "bg-accent/35" : ""
                    }`}
                  >
                    <td className="p-3 font-medium">{lawyer.lawyer_name}</td>
                    <td className="p-3 tabular-nums">{lawyer.total_active_files}</td>
                    <td className="p-3 tabular-nums">{lawyer.upcoming_court_appearances}</td>
                    <td className="p-3 tabular-nums">{lawyer.cases_concluded}</td>
                    <td className="p-3 font-medium tabular-nums">
                      {formatKsh(lawyer.outstanding_payments)}
                    </td>
                    <td className="p-3 text-muted-foreground tabular-nums">
                      {lawyer.recent_activity_at
                        ? formatDateTime(lawyer.recent_activity_at)
                        : "No recorded activity"}
                    </td>
                    <td className="p-3">
                      <Button
                        type="button"
                        size="sm"
                        variant={isSelected ? "default" : "outline"}
                        onClick={() => onInspectLawyer(isSelected ? "" : lawyer.lawyer_id)}
                      >
                        {isSelected ? "Inspecting" : "Inspect Portal"}
                      </Button>
                    </td>
                  </tr>
                );
              })}
              {data.lawyers.length === 0 && (
                <tr>
                  <td colSpan={7} className="p-6 text-center text-muted-foreground">
                    No active lawyers registered yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    );
  }

  if (data.role === "advocate") {
    const ind = data.indicators;
    return (
      <section className="no-print space-y-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            label={data.inspected_lawyer_id ? "Lawyer Active Files" : "My Active Files"}
            value={String(ind.active_files)}
            onClick={onOpenFiles ? () => onOpenFiles("all") : undefined}
          />
          <StatCard
            label="Upcoming Court Dates"
            value={String(ind.upcoming_court_appearances)}
            onClick={onOpenDiary}
          />
          <StatCard
            label="Total Billed / Agreed"
            value={formatKsh(ind.total_billed_fees)}
            onClick={onOpenFinance}
          />
          <StatCard
            label="Outstanding Balance"
            value={formatKsh(ind.outstanding_balances)}
            valueClassName="text-accent-foreground"
            onClick={onOpenFinance}
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <StatCard
            label="Payments Received"
            value={formatKsh(ind.total_payments_received)}
            valueClassName="text-success"
            onClick={onOpenFinance}
          />
          <StatCard
            label="Unread Notices"
            value={String(ind.unread_notifications)}
            hint="Court & reminder updates"
            onClick={onOpenReminders ?? onOpenDiary}
          />
          <div className="flex items-center justify-between gap-3 rounded-lg border bg-card p-3.5 text-sm shadow-card">
            <div>
              <p className="text-xs text-muted-foreground">Pending Invitations</p>
              <p className="mt-1 text-xl font-semibold tabular-nums">{ind.pending_invitations}</p>
            </div>
            {ind.pending_invitations > 0 && (
              <Button type="button" size="sm" variant="outline" onClick={onOpenApprovals}>
                View Status
              </Button>
            )}
          </div>
        </div>
      </section>
    );
  }

  // Secretary restricted operational overview (zero financial fields)
  const ind = data.indicators;
  return (
    <section className="no-print space-y-3">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Assigned Files"
          value={String(ind.assigned_files)}
          onClick={onOpenFiles ? () => onOpenFiles("all") : undefined}
        />
        <StatCard
          label="Upcoming Court Dates"
          value={String(ind.upcoming_court_appearances)}
          onClick={onOpenDiary}
        />
        <StatCard
          label="Pending Attendance Updates"
          value={String(ind.pending_attendance_updates)}
          onClick={onOpenDiary}
        />
        <div className="flex items-center justify-between gap-3 rounded-lg border bg-card p-3.5 text-sm shadow-card">
          <div>
            <p className="text-xs text-muted-foreground">Pending Invitations</p>
            <p className="mt-1 text-xl font-semibold tabular-nums">{ind.pending_invitations}</p>
          </div>
          {ind.pending_invitations > 0 && (
            <Button type="button" size="sm" variant="outline" onClick={onOpenApprovals}>
              View Invites
            </Button>
          )}
        </div>
      </div>

      <button
        type="button"
        onClick={onOpenReminders ?? onOpenDiary}
        className="flex w-full flex-wrap items-center justify-between gap-3 rounded-lg border bg-card px-4 py-3 text-left text-sm shadow-card transition-colors hover:border-primary/40 hover:bg-muted/30"
      >
        <div className="flex items-center gap-3">
          <span className="flex h-8 w-8 items-center justify-center rounded-md bg-muted text-primary">
            <BellRing className="h-4 w-4" />
          </span>
          <div>
            <p className="font-medium text-foreground">
              Operational Notices{" "}
              <span className="ml-1 font-semibold tabular-nums">({ind.unread_notifications} unread)</span>
            </p>
            <p className="text-xs text-muted-foreground">
              Click to open operational reminders and assigned file notices.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="text-[11px]">
            Non-financial scope
          </Badge>
          <ArrowRight className="h-4 w-4 text-muted-foreground" />
        </div>
      </button>
    </section>
  );
}

function StatCard({
  label,
  value,
  hint,
  valueClassName,
  onClick,
}: {
  label: string;
  value: string;
  hint?: string;
  valueClassName?: string;
  onClick?: () => void;
}) {
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="rounded-lg border bg-card p-3.5 text-left text-sm shadow-card transition-colors hover:border-primary/45 hover:bg-muted/35"
      >
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className={`mt-1 text-xl font-semibold tabular-nums ${valueClassName ?? ""}`}>{value}</p>
        {hint && <p className="mt-1 text-[11px] text-muted-foreground">{hint}</p>}
      </button>
    );
  }
  return (
    <div className="rounded-lg border bg-card p-3.5 text-sm shadow-card">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`mt-1 text-xl font-semibold tabular-nums ${valueClassName ?? ""}`}>{value}</p>
      {hint && <p className="mt-1 text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}
