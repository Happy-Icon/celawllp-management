import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, History, ShieldAlert, X } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LoadingState } from "@/components/app/states";
import { buildCorrectionDiff } from "@/lib/correction-diff";
import { formatDateTime } from "@/lib/format";
import {
  decideCorrectionRequest,
  listCorrectionRequests,
  listRecordVersions,
} from "@/server/modules/corrections.functions";

const ENTITY_LABELS: Record<string, string> = {
  matter_record: "Matter Record",
  stage_entry: "Case Stage Entry",
  financial_posting: "Financial Transaction",
  financial_agreement: "Agreed Fee Item",
  court_event: "Court Diary Event",
  court_attendance: "Court Attendance Record",
};

export function CorrectionsQueuePanel({
  isAdmin,
  currentUserId,
  onInspectMatter,
}: {
  isAdmin: boolean;
  currentUserId: string;
  onInspectMatter: (matterId: string) => void;
}) {
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState<"all" | "pending" | "approved" | "rejected">(
    "pending",
  );
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [historyMatterId, setHistoryMatterId] = useState<string | null>(null);

  const requestsQuery = useQuery({
    queryKey: ["workspace-correction-requests", statusFilter],
    queryFn: () =>
      listCorrectionRequests({
        data: { status: statusFilter === "all" ? null : statusFilter },
      }),
  });

  const versionsQuery = useQuery({
    queryKey: ["workspace-record-versions", historyMatterId],
    queryFn: () => listRecordVersions({ data: { matterId: historyMatterId! } }),
    enabled: Boolean(historyMatterId),
  });

  const decideMutation = useMutation({
    mutationFn: decideCorrectionRequest,
    onSuccess: async (res) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["workspace-correction-requests"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-record-versions"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-dashboard"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-matters"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-financial-statement"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-court-diary"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-email-reminders"] }),
      ]);
      toast.success(`Correction request ${res.decision}. Original record preserved in version history.`);
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Could not decide correction request.");
    },
  });

  const items = requestsQuery.data ?? [];

  return (
    <section className="no-print space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold">
            {isAdmin ? "File & Ledger Correction Approval Queue" : "My Correction Requests"}
          </h3>
          <p className="text-xs text-muted-foreground">
            {isAdmin
              ? "Review original vs proposed changes. Approving financial corrections appends a reversal and replacement posting without mutating original entries."
              : "Track correction requests you submitted for administrator verification."}
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {(["pending", "approved", "rejected", "all"] as const).map((status) => (
            <Button
              key={status}
              type="button"
              size="sm"
              variant={statusFilter === status ? "default" : "outline"}
              onClick={() => setStatusFilter(status)}
              className="capitalize"
            >
              {status}
            </Button>
          ))}
        </div>
      </div>

      {requestsQuery.isLoading ? (
        <LoadingState label="Loading correction requests…" compact />
      ) : items.length === 0 ? (
        <div className="rounded-lg border bg-card p-5 text-center text-xs text-muted-foreground">
          No {statusFilter === "all" ? "" : `${statusFilter} `}correction requests found.
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((req) => {
            const diffs = buildCorrectionDiff(req.original_snapshot, req.proposed_changes);
            const isSelf = req.requested_by === currentUserId;
            const noteValue = reviewNotes[req.id] ?? "";
            return (
              <article key={req.id} className="space-y-3 rounded-lg border bg-card p-4 text-xs">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold">{req.matter_number}</span>
                      <Badge variant="outline">
                        {ENTITY_LABELS[req.entity_type] ?? req.entity_type}
                      </Badge>
                      <Badge
                        variant={
                          req.status === "approved"
                            ? "default"
                            : req.status === "rejected"
                              ? "destructive"
                              : "secondary"
                        }
                        className="uppercase"
                      >
                        {req.status}
                      </Badge>
                    </div>
                    <p className="text-muted-foreground">
                      Matter: {req.matter_title} · Requested by{" "}
                      {req.requested_by_name ?? "Staff member"} on {formatDateTime(req.requested_at)}
                    </p>
                    <p>
                      <strong>Reason:</strong> {req.reason}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => onInspectMatter(req.matter_id)}
                    >
                      Open File
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        setHistoryMatterId(historyMatterId === req.matter_id ? null : req.matter_id)
                      }
                    >
                      <History className="h-3.5 w-3.5" /> Version History
                    </Button>
                  </div>
                </div>

                <div className="overflow-x-auto rounded border">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-muted/50 text-muted-foreground">
                      <tr>
                        <th className="p-2">Field</th>
                        <th className="p-2">Original Value (Preserved)</th>
                        <th className="p-2">Proposed Value</th>
                      </tr>
                    </thead>
                    <tbody>
                      {diffs
                        .filter((d) => d.changed)
                        .map((d) => (
                          <tr key={d.field} className="border-t">
                            <td className="p-2 font-medium">{d.label}</td>
                            <td className="p-2 text-muted-foreground line-through">{d.oldValue}</td>
                            <td className="p-2 font-medium text-primary">{d.newValue}</td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>

                {req.review_notes && (
                  <p className="rounded bg-muted/40 p-2 text-muted-foreground">
                    <strong>Administrator Review ({req.reviewed_by_name ?? "Admin"}):</strong>{" "}
                    {req.review_notes}
                    {req.reviewed_at ? ` · ${formatDateTime(req.reviewed_at)}` : ""}
                  </p>
                )}

                {isAdmin && req.status === "pending" && (
                  <div className="flex flex-wrap items-center gap-2 border-t pt-3">
                    {isSelf ? (
                      <div className="flex items-center gap-1.5 text-amber-700">
                        <ShieldAlert className="h-4 w-4" />
                        <span>Self-approval is forbidden. Another administrator must review this request.</span>
                      </div>
                    ) : (
                      <>
                        <Input
                          className="h-8 max-w-sm text-xs"
                          value={noteValue}
                          onChange={(e) =>
                            setReviewNotes((prev) => ({ ...prev, [req.id]: e.target.value }))
                          }
                          placeholder="Administrator review notes (required)"
                        />
                        <Button
                          type="button"
                          size="sm"
                          disabled={decideMutation.isPending || noteValue.trim().length < 2}
                          onClick={() =>
                            decideMutation.mutate({
                              data: {
                                correctionId: req.id,
                                decision: "approved",
                                reviewNotes: noteValue.trim(),
                              },
                            })
                          }
                        >
                          <Check className="h-3.5 w-3.5" /> Approve &amp; Preserve Original
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={decideMutation.isPending || noteValue.trim().length < 2}
                          onClick={() =>
                            decideMutation.mutate({
                              data: {
                                correctionId: req.id,
                                decision: "rejected",
                                reviewNotes: noteValue.trim(),
                              },
                            })
                          }
                        >
                          <X className="h-3.5 w-3.5" /> Reject
                        </Button>
                      </>
                    )}
                  </div>
                )}

                {historyMatterId === req.matter_id && (
                  <div className="space-y-2 border-t pt-3">
                    <p className="font-semibold">Preserved Record Versions for {req.matter_number}</p>
                    {versionsQuery.isLoading ? (
                      <LoadingState label="Loading version snapshots…" compact />
                    ) : (versionsQuery.data ?? []).length === 0 ? (
                      <p className="text-muted-foreground">No prior version snapshots recorded yet.</p>
                    ) : (
                      (versionsQuery.data ?? []).map((ver) => (
                        <div key={ver.id} className="rounded border bg-muted/20 p-2.5">
                          <div className="flex flex-wrap justify-between gap-2 font-medium">
                            <span>
                              v{ver.version_number} · {ENTITY_LABELS[ver.entity_type] ?? ver.entity_type} (
                              {ver.change_source === "admin_direct_amendment"
                                ? "Admin Direct Amendment"
                                : "Correction Approved"}
                              )
                            </span>
                            <span className="text-muted-foreground">
                              {ver.approved_by_name ?? "Admin"} · {formatDateTime(ver.approved_at)}
                            </span>
                          </div>
                          <p className="mt-1 text-muted-foreground">{ver.reason}</p>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
