import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Download, Eye } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader, LoadingState, ErrorState } from "@/components/app/states";
import { DataTable } from "@/components/app/data-table";
import { StatusBadge } from "@/components/app/status-badge";
import { selectClass } from "@/components/app/form-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useCurrentUser } from "@/hooks/use-current-user";
import { formatDateTime } from "@/lib/format";
import type { AuditEventV2Row } from "@/server/management-db.server";
import { listWorkspaceAuditEventsV2 } from "@/server/modules/auth-audit.functions";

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

type AuditChannel = "all" | "workspace" | "file_access" | "auth" | "corrections" | "table";

const CHANNELS: Array<{ id: AuditChannel; label: string }> = [
  { id: "all", label: "All Activity" },
  { id: "workspace", label: "Workspace Ops" },
  { id: "file_access", label: "File Access Trail" },
  { id: "auth", label: "Auth & Failed Logins" },
  { id: "corrections", label: "Corrections & Amendments" },
  { id: "table", label: "Direct Table Audit" },
];

function csvEscape(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function AuditLogsPage() {
  const { data: me, isLoading: meLoading } = useCurrentUser();
  const mediatedWorkspace = import.meta.env.VITE_MANAGEMENT_MEDIATED_WORKSPACE === "true";

  // Unified v2 audit filters
  const [channel, setChannel] = useState<AuditChannel>("all");
  const [searchFilter, setSearchFilter] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [v2Page, setV2Page] = useState(0);
  const [selectedEvent, setSelectedEvent] = useState<AuditEventV2Row | null>(null);

  // Legacy client-query state (only when mediatedWorkspace === false)
  const [page, setPage] = useState(0);
  const [tableFilter, setTableFilter] = useState("");
  const [actionFilter, setActionFilter] = useState("");

  const v2Query = useQuery({
    queryKey: ["workspace-audit-events-v2", channel, searchFilter, fromDate, toDate, v2Page],
    enabled: Boolean(me?.isAdmin) && mediatedWorkspace,
    queryFn: () =>
      listWorkspaceAuditEventsV2({
        data: {
          channel,
          action: searchFilter.trim() || null,
          fromTs: fromDate ? `${fromDate}T00:00:00+03:00` : null,
          toTs: toDate ? `${toDate}T23:59:59+03:00` : null,
          limit: PAGE_SIZE,
          offset: v2Page * PAGE_SIZE,
        },
      }),
  });

  const q = useQuery({
    queryKey: ["audit-logs", page, tableFilter, actionFilter],
    enabled: Boolean(me?.isAdmin) && !mediatedWorkspace,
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

  function exportCsv() {
    const items = v2Query.data?.rows ?? [];
    const header = ["Timestamp", "Channel", "Action", "Entity", "Entity ID", "Actor", "Metadata"];
    const lines = [
      header.join(","),
      ...items.map((r) =>
        [
          r.occurred_at,
          r.source,
          r.action,
          r.entity_type,
          r.entity_id,
          r.actor_name ?? r.actor_id ?? "system",
          JSON.stringify(r.metadata ?? {}),
        ]
          .map((cell) => csvEscape(String(cell)))
          .join(","),
      ),
    ];
    const blob = new Blob([lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `celaw-audit-logs-${channel}-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  if (mediatedWorkspace) {
    const v2Rows = v2Query.data?.rows ?? [];
    const v2Total = v2Query.data?.total ?? 0;

    return (
      <div className="space-y-4">
        <PageHeader
          title="Unified Audit & Security Logs"
          description="Append-only immutable trail covering workspace actions, file access views, failed authentication attempts, corrections, and database table mutations."
          actions={
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={v2Rows.length === 0}
              onClick={exportCsv}
            >
              <Download className="h-4 w-4" /> Export CSV
            </Button>
          }
        />

        <div className="flex flex-wrap gap-2">
          {CHANNELS.map((c) => (
            <Button
              key={c.id}
              type="button"
              size="sm"
              variant={channel === c.id ? "default" : "outline"}
              onClick={() => {
                setChannel(c.id);
                setV2Page(0);
              }}
            >
              {c.label}
            </Button>
          ))}
        </div>

        <div className="grid gap-3 rounded-lg border bg-card p-3 md:grid-cols-3">
          <Input
            aria-label="Filter audit action or actor"
            placeholder="Search action, entity, or actor name…"
            value={searchFilter}
            onChange={(e) => {
              setSearchFilter(e.target.value);
              setV2Page(0);
            }}
          />
          <div className="flex items-center gap-2">
            <label htmlFor="audit-from" className="text-xs text-muted-foreground">
              From
            </label>
            <Input
              id="audit-from"
              type="date"
              value={fromDate}
              onChange={(e) => {
                setFromDate(e.target.value);
                setV2Page(0);
              }}
            />
          </div>
          <div className="flex items-center gap-2">
            <label htmlFor="audit-to" className="text-xs text-muted-foreground">
              To
            </label>
            <Input
              id="audit-to"
              type="date"
              value={toDate}
              onChange={(e) => {
                setToDate(e.target.value);
                setV2Page(0);
              }}
            />
          </div>
        </div>

        {v2Query.isLoading ? (
          <LoadingState />
        ) : v2Query.error ? (
          <ErrorState error={v2Query.error} onRetry={() => v2Query.refetch()} />
        ) : (
          <>
            <DataTable
              rows={v2Rows}
              getId={(r) => r.id}
              hideSearch
              searchText={(r) =>
                [r.source, r.action, r.entity_type, r.entity_id, r.actor_name ?? ""].join(" ")
              }
              emptyTitle="No matching audit events"
              columns={[
                {
                  key: "at",
                  header: "Timestamp (EAT)",
                  cell: (r) => <span className="tabular-nums">{formatDateTime(r.occurred_at)}</span>,
                },
                {
                  key: "src",
                  header: "Channel",
                  cell: (r) => (
                    <Badge variant="outline" className="font-mono text-[10px] uppercase">
                      {r.source}
                    </Badge>
                  ),
                },
                {
                  key: "act",
                  header: "Event / Action",
                  cell: (r) => <StatusBadge status={r.action.toLowerCase()} />,
                },
                {
                  key: "ent",
                  header: "Entity",
                  cell: (r) => (
                    <span className="font-mono text-xs">
                      {r.entity_type} ({r.entity_id.slice(0, 12)})
                    </span>
                  ),
                },
                {
                  key: "actor",
                  header: "Actor",
                  cell: (r) => r.actor_name ?? (r.actor_id ? r.actor_id.slice(0, 8) : "Anonymous"),
                },
                {
                  key: "details",
                  header: "Details",
                  cell: (r) => (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        setSelectedEvent(selectedEvent?.id === r.id ? null : r)
                      }
                    >
                      <Eye className="h-3.5 w-3.5" /> Inspect
                    </Button>
                  ),
                },
              ]}
            />

            <Sheet
              open={Boolean(selectedEvent)}
              onOpenChange={(open) => !open && setSelectedEvent(null)}
            >
              <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-lg">
                {selectedEvent && (
                  <>
                    <SheetHeader className="border-b px-6 py-4">
                      <SheetTitle>Event Metadata — {selectedEvent.action}</SheetTitle>
                      <SheetDescription className="font-mono text-xs">
                        {selectedEvent.entity_type} · {selectedEvent.id}
                      </SheetDescription>
                    </SheetHeader>
                    <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5 text-xs">
                      <dl className="grid gap-3 sm:grid-cols-2">
                        <div>
                          <dt className="text-muted-foreground">Timestamp (EAT)</dt>
                          <dd className="mt-0.5 font-medium tabular-nums">
                            {formatDateTime(selectedEvent.occurred_at)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-muted-foreground">Actor</dt>
                          <dd className="mt-0.5 font-medium">
                            {selectedEvent.actor_name ?? selectedEvent.actor_id ?? "System"}
                          </dd>
                        </div>
                      </dl>
                      <div className="space-y-1.5">
                        <p className="font-medium text-muted-foreground">Payload Snapshot</p>
                        <pre className="overflow-auto rounded-md border bg-muted/20 p-3 font-mono text-xs">
                          {JSON.stringify(selectedEvent.metadata ?? {}, null, 2)}
                        </pre>
                      </div>
                    </div>
                  </>
                )}
              </SheetContent>
            </Sheet>

            {v2Total > PAGE_SIZE && (
              <div className="flex items-center justify-between text-xs text-muted-foreground tabular-nums">
                <span>
                  Showing {v2Page * PAGE_SIZE + 1}–{Math.min((v2Page + 1) * PAGE_SIZE, v2Total)} of{" "}
                  {v2Total}
                </span>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={v2Page === 0}
                    onClick={() => setV2Page((p) => p - 1)}
                  >
                    Previous
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={(v2Page + 1) * PAGE_SIZE >= v2Total}
                    onClick={() => setV2Page((p) => p + 1)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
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
    </div>
  );
}
