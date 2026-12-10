import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader, LoadingState, ErrorState } from "@/components/app/states";
import { DataTable } from "@/components/app/data-table";
import { StatusBadge } from "@/components/app/status-badge";
import { selectClass } from "@/components/app/form-dialog";
import { Button } from "@/components/ui/button";
import { useCurrentUser } from "@/hooks/use-current-user";
import { formatDateTime } from "@/lib/format";
import { listWorkspaceAuditEvents } from "@/server/modules/file-register.functions";

export const Route = createFileRoute("/_authenticated/audit-logs")({
  head: () => ({
    meta: [
      { title: "Audit Logs — C & E Law LLP" },
      { name: "description", content: "Immutable firm activity and security audit trail." },
    ],
  }),
  component: AuditLogsPage,
});

const PAGE_SIZE = 50;

function AuditLogsPage() {
  const { data: me, isLoading: meLoading } = useCurrentUser();
  const mediatedWorkspace = import.meta.env.VITE_MANAGEMENT_MEDIATED_WORKSPACE === "true";
  const [sourceTab, setSourceTab] = useState<"mediated" | "legacy">(
    mediatedWorkspace ? "mediated" : "legacy",
  );
  const [page, setPage] = useState(0);
  const [tableFilter, setTableFilter] = useState("");
  const [actionFilter, setActionFilter] = useState("");

  const mediatedQuery = useQuery({
    queryKey: ["workspace-audit-events"],
    enabled: Boolean(me?.isAdmin) && mediatedWorkspace && sourceTab === "mediated",
    queryFn: () => listWorkspaceAuditEvents({ data: { limit: 150 } }),
  });

  const q = useQuery({
    queryKey: ["audit-logs", page, tableFilter, actionFilter],
    enabled: Boolean(me?.isAdmin) && sourceTab === "legacy",
    queryFn: async () => {
      let query = supabase
        .from("audit_logs")
        .select("*", { count: "exact" })
        .order("created_at", { ascending: false })
        .range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1);

      if (tableFilter) query = query.eq("table_name", tableFilter);
      if (actionFilter) query = query.eq("action", actionFilter);

      const { data, error, count } = await query;
      if (error) throw error;
      return { rows: data ?? [], total: count ?? 0 };
    },
  });

  if (meLoading) return <LoadingState />;
  if (!me?.isAdmin) {
    return (
      <div>
        <PageHeader title="Audit Logs" />
        <p className="text-sm text-muted-foreground">
          Only administrators can view the firm audit trail.
        </p>
      </div>
    );
  }

  const rows = q.data?.rows ?? [];
  const total = q.data?.total ?? 0;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Audit Logs"
        description="Immutable database-level record of workspace operations, auth activity, and table mutations."
      />

      {mediatedWorkspace && (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant={sourceTab === "mediated" ? "default" : "outline"}
            onClick={() => setSourceTab("mediated")}
          >
            Workspace &amp; Auth Activity
          </Button>
          <Button
            type="button"
            size="sm"
            variant={sourceTab === "legacy" ? "default" : "outline"}
            onClick={() => setSourceTab("legacy")}
          >
            Direct Table Audit Trail
          </Button>
        </div>
      )}

      {sourceTab === "mediated" ? (
        mediatedQuery.isLoading ? (
          <LoadingState />
        ) : mediatedQuery.error ? (
          <ErrorState error={mediatedQuery.error} onRetry={() => mediatedQuery.refetch()} />
        ) : (
          <DataTable
            rows={mediatedQuery.data ?? []}
            getId={(r) => `${r.source}-${r.occurred_at}-${r.entity_id}-${r.action}`}
            searchText={(r) =>
              [r.source, r.action, r.entity_type, r.entity_id, r.actor_name ?? ""].join(" ")
            }
            emptyTitle="No workspace audit events"
            columns={[
              { key: "at", header: "Timestamp", cell: (r) => formatDateTime(r.occurred_at) },
              {
                key: "src",
                header: "Channel",
                cell: (r) => <span className="font-mono text-xs uppercase">{r.source}</span>,
              },
              {
                key: "act",
                header: "Event / Action",
                cell: (r) => <StatusBadge status={r.action.toLowerCase()} />,
              },
              {
                key: "ent",
                header: "Entity",
                cell: (r) => <span className="font-mono text-xs">{r.entity_type}</span>,
              },
              {
                key: "actor",
                header: "Actor",
                cell: (r) => r.actor_name ?? r.actor_id.slice(0, 8),
              },
            ]}
          />
        )
      ) : (
        <>
          <div className="flex flex-wrap gap-3">
            <select
              aria-label="Filter by table"
              className={`${selectClass} w-52 bg-card`}
              value={tableFilter}
              onChange={(e) => {
                setTableFilter(e.target.value);
                setPage(0);
              }}
            >
              <option value="">All tables</option>
              {[
                "clients",
                "matters",
                "charges",
                "payments",
                "payment_allocations",
                "consultations",
                "court_attendances",
                "court_filings",
                "documents",
                "profiles",
                "user_roles",
                "cms_attorneys",
                "cms_posts",
              ].map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by action"
              className={`${selectClass} w-40 bg-card`}
              value={actionFilter}
              onChange={(e) => {
                setActionFilter(e.target.value);
                setPage(0);
              }}
            >
              <option value="">All actions</option>
              <option value="INSERT">INSERT</option>
              <option value="UPDATE">UPDATE</option>
              <option value="DELETE">DELETE</option>
            </select>
          </div>

          {q.isLoading ? (
            <LoadingState />
          ) : q.error ? (
            <ErrorState error={q.error} onRetry={() => q.refetch()} />
          ) : (
            <>
              <DataTable
                rows={rows}
                getId={(r) => String(r.id)}
                searchText={(r) => [r.table_name, r.action, r.record_id, r.actor ?? ""].join(" ")}
                emptyTitle="No audit events"
                columns={[
                  { key: "at", header: "Timestamp", cell: (r) => formatDateTime(r.created_at) },
                  {
                    key: "tbl",
                    header: "Entity",
                    cell: (r) => <span className="font-mono text-xs">{r.table_name}</span>,
                  },
                  {
                    key: "act",
                    header: "Action",
                    cell: (r) => <StatusBadge status={r.action.toLowerCase()} />,
                  },
                  {
                    key: "rec",
                    header: "Record ID",
                    hideOnMobile: true,
                    cell: (r) => (
                      <span className="font-mono text-xs">{r.record_id.slice(0, 12)}</span>
                    ),
                  },
                  {
                    key: "actor",
                    header: "Actor",
                    hideOnMobile: true,
                    cell: (r) => (
                      <span className="font-mono text-xs">
                        {r.actor ? r.actor.slice(0, 8) : "system"}
                      </span>
                    ),
                  },
                ]}
              />
              {total > PAGE_SIZE && (
                <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground">
                  <span>
                    Showing {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, total)} of{" "}
                    {total}
                  </span>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={page === 0}
                      onClick={() => setPage((p) => p - 1)}
                    >
                      Previous
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={(page + 1) * PAGE_SIZE >= total}
                      onClick={() => setPage((p) => p + 1)}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
