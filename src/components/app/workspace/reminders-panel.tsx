import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, RefreshCw, Send } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { LoadingState } from "@/components/app/states";
import { ReminderScheduleSettingsCard } from "@/components/app/workspace/reminder-schedule-settings-card";
import { formatDateTime } from "@/lib/format";
import { formatReminderKindLabel } from "@/lib/reminder-templates";
import {
  listEmailReminders,
  readReminderScheduleSettings,
  retryEmailReminder,
  triggerReminderDispatchNow,
} from "@/server/modules/reminders.functions";

const STATUS_VARIANTS: Record<
  string,
  "default" | "secondary" | "outline" | "destructive"
> = {
  sent: "default",
  pending: "secondary",
  retrying: "outline",
  processing: "outline",
  failed: "destructive",
  cancelled: "outline",
};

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
    queryKey: ["workspace-email-reminders", statusFilter, lawyerFilter],
    queryFn: () =>
      listEmailReminders({
        data: {
          status:
            (statusFilter as
              | "pending"
              | "processing"
              | "sent"
              | "retrying"
              | "failed"
              | "cancelled"
              | "") || null,
          lawyerId: isAdmin && lawyerFilter ? lawyerFilter : null,
          limit: 150,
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

  const rows = useMemo(() => remindersQuery.data ?? [], [remindersQuery.data]);
  const counts = useMemo(() => {
    const c = { pending: 0, sent: 0, retrying: 0, failed: 0, cancelled: 0 };
    for (const r of rows) {
      if (r.status in c) c[r.status as keyof typeof c] += 1;
    }
    return c;
  }, [rows]);

  const activeCadenceText = useMemo(() => {
    const cfg = scheduleSettingsQuery.data;
    if (!cfg) return "15d / 7d / 3d @ 08:00 EAT";
    return `${cfg.lead_days.map((d) => `${d}d`).join(" · ")} @ ${cfg.send_time_eat} EAT`;
  }, [scheduleSettingsQuery.data]);

  return (
    <section className="no-print space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <BellRing className="h-5 w-5 text-primary" />
            <h2 className="text-lg font-semibold">
              {isAdmin
                ? "Automated Email Reminders & Delivery Console"
                : isSecretary
                  ? "Assigned Operational Email Notices"
                  : `My Automated Court Reminders (${activeCadenceText})`}
            </h2>
          </div>
          <p className="text-xs text-muted-foreground">
            {isAdmin
              ? "Configure firm reminder lead days and dispatch time, inspect delivery statuses, and retry failed dispatches."
              : isSecretary
                ? "Operational notices for files explicitly assigned to you."
                : `Automatic reminders generated per firm policy (${activeCadenceText}) for your scheduled court appearances.`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter by delivery status"
            className="h-9 rounded-md border bg-background px-3 text-xs"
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
      </div>

      {isAdmin && (
        <ReminderScheduleSettingsCard
          settings={scheduleSettingsQuery.data}
          isLoading={scheduleSettingsQuery.isLoading}
        />
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <SummaryBox label="Pending" value={counts.pending} />
        <SummaryBox label="Sent" value={counts.sent} />
        <SummaryBox label="Retrying" value={counts.retrying} />
        <SummaryBox label="Failed" value={counts.failed} highlight={counts.failed > 0} />
        <SummaryBox label="Cancelled (Rescheduled)" value={counts.cancelled} />
      </div>

      {remindersQuery.isLoading ? (
        <LoadingState label="Loading reminder schedules…" />
      ) : remindersQuery.isError ? (
        <div role="alert" className="rounded-md border border-destructive/40 p-4 text-sm">
          Reminder schedules could not be loaded.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full text-left text-xs">
            <thead className="bg-muted/50 text-muted-foreground">
              <tr>
                <th className="p-3">File &amp; Matter</th>
                <th className="p-3">Reminder</th>
                <th className="p-3">Recipient</th>
                <th className="p-3">Court Date</th>
                <th className="p-3">Scheduled Send</th>
                <th className="p-3">Delivery Status</th>
                <th className="p-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-t align-top transition-colors hover:bg-muted/40">
                  <td className="p-3">
                    <div className="font-medium">{row.matter_number}</div>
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
                  <td className="p-3 whitespace-nowrap">
                    {row.court_scheduled_at ? formatDateTime(row.court_scheduled_at) : "—"}
                  </td>
                  <td className="p-3 whitespace-nowrap">
                    <div>{formatDateTime(row.scheduled_send_at)}</div>
                    {row.sent_at && (
                      <div className="text-emerald-700">Sent: {formatDateTime(row.sent_at)}</div>
                    )}
                    {row.cancelled_at && (
                      <div className="text-muted-foreground">
                        Cancelled ({row.cancel_reason ?? "updated"})
                      </div>
                    )}
                  </td>
                  <td className="p-3">
                    <Badge
                      variant={STATUS_VARIANTS[row.status] ?? "outline"}
                      className="uppercase"
                    >
                      {row.status}
                    </Badge>
                    {row.attempt_count > 0 && (
                      <div className="mt-1 text-muted-foreground">
                        Attempts: {row.attempt_count}/{row.max_attempts}
                      </div>
                    )}
                    {row.last_error && (
                      <div className="mt-1 max-w-xs text-destructive">{row.last_error}</div>
                    )}
                  </td>
                  <td className="p-3">
                    <div className="flex flex-wrap gap-1.5">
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
}: {
  label: string;
  value: number;
  highlight?: boolean;
}) {
  return (
    <div className="rounded-lg border bg-card p-3.5 text-sm">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`mt-1 text-xl font-semibold tabular-nums ${highlight ? "text-destructive" : ""}`}>
        {value}
      </p>
    </div>
  );
}
