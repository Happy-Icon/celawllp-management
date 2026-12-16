import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { formatDateTime, formatKsh } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { LoadingState } from "@/components/app/states";
import type { WorkspaceCategoryFilter } from "@/lib/workspace-navigation";
import { readWorkspaceDashboard } from "@/server/modules/file-register.functions";

export function DashboardOverview({
  selectedLawyerId,
  onInspectLawyer,
  onOpenApprovals,
  onOpenFiles,
  onOpenDiary,
  onOpenFinance,
}: {
  selectedLawyerId: string;
  onInspectLawyer: (lawyerId: string) => void;
  onOpenApprovals: () => void;
  onOpenFiles?: (category?: WorkspaceCategoryFilter) => void;
  onOpenDiary?: () => void;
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
      <div className="no-print rounded-lg border bg-card">
        <LoadingState label="Loading operational summary…" />
      </div>
    );
  }

  if (dashboardQuery.isError || !dashboardQuery.data) {
    return null;
  }

  const data = dashboardQuery.data;

  if (data.role === "admin") {
    const ind = data.indicators;
    return (
      <section className="no-print space-y-4">
        <div className="space-y-4">
          <div>
            <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Practice
            </p>
            <div className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label="Active Lawyers" value={String(ind.total_lawyers)} />
              <StatCard
                label="Active Matters"
                value={String(ind.active_matters)}
                onClick={onOpenFiles ? () => onOpenFiles("all") : undefined}
              />
              <StatCard
                label="Civil Cases"
                value={String(ind.civil_cases)}
                onClick={onOpenFiles ? () => onOpenFiles("civil_litigation") : undefined}
              />
              <StatCard
                label="Criminal Cases"
                value={String(ind.criminal_cases)}
                onClick={onOpenFiles ? () => onOpenFiles("criminal_litigation") : undefined}
              />
              <StatCard
                label="Conveyancing Files"
                value={String(ind.conveyancing_files)}
                onClick={onOpenFiles ? () => onOpenFiles("conveyancing") : undefined}
              />
              <StatCard
                label="Other Practice Files"
                value={String(ind.other_matters)}
                onClick={onOpenFiles ? () => onOpenFiles("other") : undefined}
              />
              <StatCard
                label="Closed / Concluded"
                value={String(ind.closed_files)}
                onClick={onOpenFiles ? () => onOpenFiles("all") : undefined}
              />
            </div>
          </div>

          <div>
            <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Court &amp; Approvals
            </p>
            <div className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard
                label="Upcoming Court Dates"
                value={String(ind.upcoming_court_appearances)}
                onClick={onOpenDiary}
              />
              <StatCard
                label="Files Needing Attention"
                value={String(ind.matters_requiring_attention)}
                onClick={onOpenFiles ? () => onOpenFiles("all") : undefined}
              />
              <div className="flex flex-col justify-between rounded-lg border bg-card p-3.5 text-sm">
                <div>
                  <p className="text-xs text-muted-foreground">Pending Secretary Approvals</p>
                  <p className="mt-1 text-xl font-semibold tabular-nums">
                    {ind.pending_secretary_approvals}
                  </p>
                </div>
                {ind.pending_secretary_approvals > 0 && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="mt-2 h-7 text-xs"
                    onClick={onOpenApprovals}
                  >
                    Review Queue
                  </Button>
                )}
              </div>
              <div className="flex flex-col justify-between rounded-lg border bg-card p-3.5 text-sm">
                <div>
                  <p className="text-xs text-muted-foreground">Pending Lawyer Approvals</p>
                  <p className="mt-1 text-xl font-semibold tabular-nums">
                    {ind.pending_lawyer_approvals}
                  </p>
                </div>
                {ind.pending_lawyer_approvals > 0 && (
                  <Button asChild variant="outline" size="sm" className="mt-2 h-7 text-xs">
                    <Link to="/users">Review Users</Link>
                  </Button>
                )}
              </div>
              <StatCard
                label="Pending Closure Requests"
                value={String(ind.pending_closure_requests ?? 0)}
                onClick={onOpenApprovals}
              />
              <StatCard
                label="Pending Corrections"
                value={String(ind.pending_correction_requests ?? 0)}
                onClick={onOpenApprovals}
              />
              <StatCard
                label="Failed Email Reminders"
                value={String(ind.failed_reminders ?? 0)}
                valueClassName={(ind.failed_reminders ?? 0) > 0 ? "text-destructive" : undefined}
              />
            </div>
          </div>

          <div>
            <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Finance
            </p>
            <div className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <StatCard
                label="Total Billed Fees"
                value={formatKsh(ind.total_billed_fees)}
                onClick={onOpenFinance}
              />
              <StatCard
                label="Payments Received"
                value={formatKsh(ind.total_payments_received)}
                onClick={onOpenFinance}
              />
              <StatCard
                label="Outstanding Balances"
                value={formatKsh(ind.outstanding_balances)}
                valueClassName="text-[#9A7B2D]"
                onClick={onOpenFinance}
              />
            </div>
          </div>
        </div>

        <div className="overflow-x-auto rounded-lg border bg-card">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
            <div>
              <h2 className="text-sm font-semibold">Lawyer-by-Lawyer Operational Overview</h2>
              <p className="text-xs text-muted-foreground">
                Inspect any lawyer&apos;s individual workspace without leaving your administrator
                session.
              </p>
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
                <th className="p-3">Lawyer</th>
                <th className="p-3">Active Files</th>
                <th className="p-3">Upcoming Court</th>
                <th className="p-3">Concluded / Closed</th>
                <th className="p-3">Outstanding Payments</th>
                <th className="p-3">Recent Activity</th>
                <th className="p-3">Portal</th>
              </tr>
            </thead>
            <tbody>
              {data.lawyers.map((lawyer) => {
                const isSelected = selectedLawyerId === lawyer.lawyer_id;
                return (
                  <tr
                    key={lawyer.lawyer_id}
                    className="border-t transition-colors hover:bg-muted/40"
                  >
                    <td className="p-3 font-medium">{lawyer.lawyer_name}</td>
                    <td className="p-3 tabular-nums">{lawyer.total_active_files}</td>
                    <td className="p-3 tabular-nums">{lawyer.upcoming_court_appearances}</td>
                    <td className="p-3 tabular-nums">{lawyer.cases_concluded}</td>
                    <td className="p-3 font-medium tabular-nums">
                      {formatKsh(lawyer.outstanding_payments)}
                    </td>
                    <td className="p-3 text-muted-foreground">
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
                  <td colSpan={7} className="p-4 text-center text-muted-foreground">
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
      <section className="no-print space-y-3">
        {data.inspected_lawyer_id && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/30 bg-primary/5 px-4 py-2.5 text-sm">
            <span>
              Inspecting individual portal for{" "}
              <strong>{data.inspected_lawyer_name ?? "Selected Lawyer"}</strong>
            </span>
            <Button type="button" size="sm" variant="outline" onClick={() => onInspectLawyer("")}>
              Return to Firm Overview
            </Button>
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-7">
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
            label="Payments Received"
            value={formatKsh(ind.total_payments_received)}
            onClick={onOpenFinance}
          />
          <StatCard
            label="Outstanding Balance"
            value={formatKsh(ind.outstanding_balances)}
            valueClassName="text-[#9A7B2D]"
            onClick={onOpenFinance}
          />
          <StatCard
            label="Unread Notices"
            value={String(ind.unread_notifications)}
            onClick={onOpenDiary}
          />
          <div className="flex flex-col justify-between rounded-lg border bg-card p-3.5 text-sm">
            <div>
              <p className="text-xs text-muted-foreground">Pending Invitations</p>
              <p className="mt-1 text-xl font-semibold">{ind.pending_invitations}</p>
            </div>
            {ind.pending_invitations > 0 && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="mt-2 h-7 text-xs"
                onClick={onOpenApprovals}
              >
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
    <section className="no-print grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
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
      <div className="flex flex-col justify-between rounded-lg border bg-card p-3.5 text-sm">
        <div>
          <p className="text-xs text-muted-foreground">Pending Invitations</p>
          <p className="mt-1 text-xl font-semibold">{ind.pending_invitations}</p>
        </div>
        {ind.pending_invitations > 0 && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="mt-2 h-7 text-xs"
            onClick={onOpenApprovals}
          >
            View Invites
          </Button>
        )}
      </div>
      <div className="rounded-lg border bg-card p-3.5 text-sm">
        <p className="text-xs text-muted-foreground">Unread Notices</p>
        <div className="mt-1 flex items-center gap-2">
          <span className="text-xl font-semibold">{ind.unread_notifications}</span>
          <Badge variant="outline" className="text-[10px]">
            Non-financial scope
          </Badge>
        </div>
      </div>
    </section>
  );
}

function StatCard({
  label,
  value,
  valueClassName,
  onClick,
}: {
  label: string;
  value: string;
  valueClassName?: string;
  onClick?: () => void;
}) {
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="rounded-lg border bg-card p-3.5 text-left text-sm transition-colors hover:border-primary/50 hover:bg-muted/40"
      >
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className={`mt-1 text-xl font-semibold tabular-nums ${valueClassName ?? ""}`}>{value}</p>
      </button>
    );
  }
  return (
    <div className="rounded-lg border bg-card p-3.5 text-sm">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`mt-1 text-xl font-semibold tabular-nums ${valueClassName ?? ""}`}>{value}</p>
    </div>
  );
}
