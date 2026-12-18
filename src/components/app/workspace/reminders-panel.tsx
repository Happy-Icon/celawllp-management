import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, Send } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { selectClass } from "@/components/app/form-dialog";
import { ErrorState, LoadingState, PageHeader } from "@/components/app/states";
import { StatusBadge } from "@/components/app/status-badge";
import { ReminderScheduleSettingsCard } from "@/components/app/workspace/reminder-schedule-settings-card";
import { formatDateTime } from "@/lib/format";
import { formatReminderKindLabel } from "@/lib/reminder-templates";
import {
  listEmailReminders,
  readReminderScheduleSettings,
  retryEmailReminder,
  triggerReminderDispatchNow,
} from "@/server/modules/reminders.functions";

export function RemindersPanel({
  isAdmin,
  isSecretary,
  lawyerFilter,
  onInspectMatter,
}: {
  isAdmin: boolean;
  isSecretary: boolean;
  lawyerFilter: string;
  onInspectMatter: (matterId: string) => void;
}) {
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState<string>("");

  const remindersQuery = useQuery({
    queryKey: ["workspace-email-reminders", lawyerFilter],
    queryFn: () =>
      listEmailReminders({
        data: {
          status: null,
          lawyerId: isAdmin && lawyerFilter ? lawyerFilter : null,
          limit: 200,
        },
      }),
  });

  const scheduleSettingsQuery = useQuery({
    queryKey: ["workspace-reminder-schedule-settings"],
    queryFn: () => readReminderScheduleSettings(),
  });

  const retryMutation = useMutation({
    mutationFn: retryEmailReminder,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["workspace-email-reminders"] });
      toast.success("Reminder queued for immediate retry.");
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Could not retry reminder.");
    },
  });

  const dispatchMutation = useMutation({
    mutationFn: () => triggerReminderDispatchNow(),
    onSuccess: async (res) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["workspace-email-reminders"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-notifications"] }),
      ]);
      toast.success(
        `Reminder run finished (${res.workspaceRemindersSent} sent, ${res.workspaceRemindersFailed} failed).`,
      );
    },
    onError: (err) => {
      toast.error(
        err instanceof Error ? err.message : "Reminder dispatch endpoint unavailable.",
      );
    },
  });

  const allRows = useMemo(() => remindersQuery.data ?? [], [remindersQuery.data]);
  const counts = useMemo(() => {
    const c = { pending: 0, sent: 0, retrying: 0, failed: 0, cancelled: 0 };
    for (const r of allRows) {
      if (r.status in c) c[r.status as keyof typeof c] += 1;
    }
    return c;
  }, [allRows]);

  const rows = useMemo(
    () => (statusFilter ? allRows.filter((r) => r.status === statusFilter) : allRows),
    [allRows, statusFilter],
  );

  const activeCadenceText = useMemo(() => {
    const cfg = scheduleSettingsQuery.data;
    if (!cfg) return "15d / 7d / 3d @ 08:00 EAT";
    return `${cfg.lead_days.map((d) => `${d}d`).join(" · ")} @ ${cfg.send_time_eat} EAT`;
  }, [scheduleSettingsQuery.data]);

  return (
    <section className="no-print space-y-5">
      <PageHeader
        title={
          isAdmin
            ? "Automated Email Reminders & Delivery"
            : isSecretary
              ? "Assigned Operational Notices"
              : `My Court Reminders (${activeCadenceText})`
        }
        description={
          isAdmin
            ? "Monitor reminder delivery queues, retry failed sends, and tune the firm cadence."
            : isSecretary
              ? "Operational notices for files explicitly assigned to you."
              : `Automatic reminders generated per firm policy (${activeCadenceText}) for scheduled court appearances.`
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by delivery status"
              className={`${selectClass} w-40 bg-card`}
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="">All statuses</option>
              <option value="pending">Pending</option>
              <option value="sent">Sent</option>
              <option value="retrying">Retrying</option>
              <option value="failed">Failed</option>
              <option value="cancelled">Cancelled</option>
            </select>
            {isAdmin && (
              <Button
                type="button"
                size="sm"
                loading={dispatchMutation.isPending}
                onClick={() => dispatchMutation.mutate()}
              >
                <Send className="h-3.5 w-3.5" /> Run Due Reminders Now
              </Button>
            )}
          </div>
        }
      />

      {isAdmin && (
        <ReminderScheduleSettingsCard
          settings={scheduleSettingsQuery.data}
          isLoading={scheduleSettingsQuery.isLoading}
        />
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <SummaryBox
          label="Pending"
          value={counts.pending}
          active={statusFilter === "pending"}
          onClick={() => setStatusFilter((cur) => (cur === "pending" ? "" : "pending"))}
        />
        <SummaryBox
          label="Sent"
          value={counts.sent}
          active={statusFilter === "sent"}
          onClick={() => setStatusFilter((cur) => (cur === "sent" ? "" : "sent"))}
        />
        <SummaryBox
          label="Retrying"
          value={counts.retrying}
          active={statusFilter === "retrying"}
          onClick={() => setStatusFilter((cur) => (cur === "retrying" ? "" : "retrying"))}
        />
        <SummaryBox
          label="Failed"
          value={counts.failed}
          highlight={counts.failed > 0}
          active={statusFilter === "failed"}
          onClick={() => setStatusFilter((cur) => (cur === "failed" ? "" : "failed"))}
        />
        <SummaryBox
          label="Cancelled"
          value={counts.cancelled}
          active={statusFilter === "cancelled"}
          onClick={() => setStatusFilter((cur) => (cur === "cancelled" ? "" : "cancelled"))}
        />
      </div>

      {remindersQuery.isLoading ? (
        <LoadingState label="Loading reminder schedules…" />
      ) : remindersQuery.isError ? (
        <ErrorState
          error={remindersQuery.error ?? new Error("Reminder schedules could not be loaded.")}
          onRetry={() => void remindersQuery.refetch()}
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card shadow-card">
          <table className="w-full text-left text-xs">
            <thead className="bg-muted/50 text-muted-foreground">
              <tr>
                <th className="p-3 font-medium">File &amp; Matter</th>
                <th className="p-3 font-medium">Reminder</th>
                <th className="p-3 font-medium">Recipient</th>
                <th className="p-3 font-medium">Court Date</th>
                <th className="p-3 font-medium">Scheduled Send</th>
                <th className="p-3 font-medium">Delivery Status</th>
                <th className="p-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-t align-top transition-colors hover:bg-muted/40">
                  <td className="p-3">
                    <div className="font-medium tabular-nums">{row.matter_number}</div>
                    <div className="text-muted-foreground">{row.matter_title}</div>
                  </td>
                  <td className="p-3">
                    <div className="font-medium">
                      {formatReminderKindLabel(row.reminder_kind, row.milestone_days)}
                    </div>
                    {typeof row.payload_snapshot["court_station"] === "string" && (
                      <div className="text-muted-foreground">
                        {row.payload_snapshot["court_station"]}
                      </div>
                    )}
                  </td>
                  <td className="p-3">
                    <div>{row.recipient_name ?? row.recipient_role}</div>
                    <div className="text-muted-foreground">{row.recipient_email}</div>
                  </td>
                  <td className="p-3 whitespace-nowrap tabular-nums">
                    {row.court_scheduled_at ? formatDateTime(row.court_scheduled_at) : "—"}
                  </td>
                  <td className="p-3 whitespace-nowrap tabular-nums">
                    <div>{formatDateTime(row.scheduled_send_at)}</div>
                    {row.sent_at && (
                      <div className="text-success">Sent: {formatDateTime(row.sent_at)}</div>
                    )}
                    {row.cancelled_at && (
                      <div className="text-muted-foreground">
                        Cancelled ({row.cancel_reason ?? "updated"})
                      </div>
                    )}
                  </td>
                  <td className="p-3">
                    <StatusBadge status={row.status} />
                    {row.attempt_count > 0 && (
                      <div className="mt-1 text-muted-foreground tabular-nums">
                        Attempts: {row.attempt_count}/{row.max_attempts}
                      </div>
                    )}
                    {row.last_error && (
                      <div className="mt-1 max-w-xs text-destructive">{row.last_error}</div>
                    )}
                  </td>
                  <td className="p-3 text-right">
                    <div className="flex flex-wrap justify-end gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => onInspectMatter(row.matter_id)}
                      >
                        Open File
                      </Button>
                      {isAdmin && (row.status === "failed" || row.status === "retrying") && (
                        <Button
                          type="button"
                          size="sm"
                          disabled={retryMutation.isPending}
                          onClick={() =>
                            retryMutation.mutate({ data: { reminderId: row.id } })
                          }
                        >
                          <RefreshCw className="h-3.5 w-3.5" /> Retry
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={7} className="p-6 text-center text-muted-foreground">
                    No reminder schedules matched the selected filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function SummaryBox({
  label,
  value,
  highlight = false,
  active = false,
  onClick,
}: {
  label: string;
  value: number;
  highlight?: boolean;
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-lg border p-3.5 text-left text-sm shadow-card transition-colors ${
        active
          ? "border-primary bg-accent/40"
          : "bg-card hover:border-primary/40 hover:bg-muted/35"
      }`}
    >
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`mt-1 text-xl font-semibold tabular-nums ${highlight ? "text-destructive" : ""}`}>
        {value}
      </p>
    </button>
  );
}
