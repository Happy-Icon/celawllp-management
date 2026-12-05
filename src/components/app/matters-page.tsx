import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Plus, Trash2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader, LoadingState, ErrorState } from "@/components/app/states";
import { DataTable } from "@/components/app/data-table";
import { StatusBadge } from "@/components/app/status-badge";
import { FormDialog, Field, selectClass } from "@/components/app/form-dialog";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fetchClients, fetchProfiles, errMsg } from "@/lib/queries";
import { formatDate, formatKsh } from "@/lib/format";
import { matterTypeLabel, type MatterType } from "@/lib/charge-categories";
import { useCurrentUser } from "@/hooks/use-current-user";

const STATUSES = ["pending", "in_progress", "completed", "cancelled"] as const;
const TITLE_STATUSES = ["pending", "lodged", "registered", "issued", "collected"] as const;
const PAGE_SIZE = 50;

export function MattersPage({ kind, filter, embedded = false }: { kind: MatterType; filter?: string; embedded?: boolean }) {
  const qc = useQueryClient();
  const { data: me } = useCurrentUser();
  const [page, setPage] = useState(0);

  const q = useQuery({
    queryKey: ["matters", kind, filter ?? "all", page],
    queryFn: async () => {
      let query = supabase
        .from("matters")
        .select(
          "*, clients(full_name), advocate:profiles!matters_responsible_advocate_fkey(full_name), land_transactions(*), litigation_matters(*), matter_details(*)",
          { count: "exact" },
        )
        .eq("matter_type", kind)
        .order("created_at", { ascending: false })
        .range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1);

      if (filter === "active") query = query.in("status", ["pending", "in_progress"]);

      const { data, error, count } = await query;
      if (error) throw error;
      return { rows: data ?? [], total: count ?? 0 };
    },
  });

  const clients = useQuery({ queryKey: ["clients"], queryFn: fetchClients });
  const profiles = useQuery({ queryKey: ["profiles"], queryFn: fetchProfiles });

  const [open, setOpen] = useState(false);
  const [f, setF] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const set = (k: string) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  const create = useMutation({
    mutationFn: async () => {
      const details =
        kind === "land"
          ? {
              transaction_type: f.transaction_type || "sale",
              parcel_number: f.parcel_number || null,
              county: f.county || null,
              location: f.location || null,
              consideration: f.consideration || null,
              counterparty: f.counterparty || null,
              title_status: f.title_status || "pending",
            }
          : kind === "litigation"
            ? {
                case_number: f.case_number || null,
                court: f.court || null,
                court_station: f.court_station || null,
                opposing_party: f.opposing_party || null,
                client_role: f.client_role || null,
              }
            : {
                sub_category: f.sub_category || null,
                reference_number: f.reference_number || null,
                authority_or_forum: f.authority_or_forum || null,
                counterparty: f.counterparty || null,
                target_completion_date: f.target_completion_date || null,
              };

      const isScopedAdvocate = Boolean(me && !me.isAdmin && me.roles.includes("advocate") && !me.roles.includes("staff"));
      const { error: rpcErr } = await supabase.rpc("create_matter_with_details", {
        _client_id: f.client_id ?? "",
        _matter_type: kind,
        _title: (f.title ?? "").trim(),
        _status: "pending",
        _responsible_advocate: f.advocate || (isScopedAdvocate ? me?.user.id : null) || null,
        _notes: f.notes || null,
        _details: details,
      });
      if (rpcErr) throw rpcErr;
    },
    onSuccess: () => {
      toast.success("Matter opened");
      qc.invalidateQueries({ queryKey: ["matters"] });
      qc.invalidateQueries({ queryKey: ["dashboard-stats"] });
      setOpen(false);
      setF({});
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const updateStatus = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: (typeof STATUSES)[number] }) => {
      const { error: updErr } = await supabase.from("matters").update({ status }).eq("id", id);
      if (updErr) throw updErr;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["matters"] });
      qc.invalidateQueries({ queryKey: ["dashboard-stats"] });
      toast.success("Status updated");
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const updateTitleStatus = useMutation({
    mutationFn: async ({ matterId, title_status }: { matterId: string; title_status: (typeof TITLE_STATUSES)[number] }) => {
      const { error: updErr } = await supabase.from("land_transactions").update({ title_status }).eq("matter_id", matterId);
      if (updErr) throw updErr;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["matters"] });
      qc.invalidateQueries({ queryKey: ["dashboard-stats"] });
      toast.success("Title status updated");
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const removeMatter = useMutation({
    mutationFn: async (id: string) => {
      const { error: delErr } = await supabase.from("matters").delete().eq("id", id);
      if (delErr) throw delErr;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["matters"] });
      qc.invalidateQueries({ queryKey: ["dashboard-stats"] });
      toast.success("Matter deleted");
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  function submit() {
    setError(null);
    if (!f.client_id) return setError("Select a client.");
    if (!f.title?.trim()) return setError("Enter a matter title.");
    if (f.title.length > 300) return setError("Title is too long.");
    if (f.consideration && !/^\d+(\.\d{1,2})?$/.test(f.consideration)) {
      return setError("Consideration must be an amount like 1500000.00");
    }
    create.mutate();
  }

  let rows = q.data?.rows ?? [];
  if (filter === "titles_pending") {
    rows = rows.filter(
      (r) => r.status !== "cancelled" && r.land_transactions && !["issued", "collected"].includes(r.land_transactions.title_status),
    );
  }
  const total = q.data?.total ?? 0;
  const label = matterTypeLabel(kind);

  const actionButton = (
    <FormDialog
      open={open}
      onOpenChange={setOpen}
      title={`New ${label.toLowerCase()} matter`}
      onSubmit={submit}
      busy={create.isPending}
      trigger={
        <Button>
          <Plus className="h-4 w-4" /> New matter
        </Button>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Client *" className="sm:col-span-2">
          <select className={selectClass} value={f.client_id ?? ""} onChange={set("client_id")}>
            <option value="">Select client…</option>
            {clients.data?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.full_name} ({c.client_number})
              </option>
            ))}
          </select>
        </Field>
        <Field label="Matter title *" className="sm:col-span-2">
          <Input value={f.title ?? ""} onChange={set("title")} />
        </Field>
        <Field label="Responsible advocate" className="sm:col-span-2">
          <select className={selectClass} value={f.advocate ?? ""} onChange={set("advocate")}>
            <option value="">Unassigned</option>
            {profiles.data
              ?.filter((p) => p.is_active)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.full_name || p.email}
                </option>
              ))}
          </select>
        </Field>

        {kind === "land" ? (
          <>
            <Field label="Transaction type">
              <select className={selectClass} value={f.transaction_type ?? "sale"} onChange={set("transaction_type")}>
                {["sale", "purchase", "transfer", "charge", "discharge", "lease", "subdivision", "succession", "other"].map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Title status">
              <select className={selectClass} value={f.title_status ?? "pending"} onChange={set("title_status")}>
                {TITLE_STATUSES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Parcel / title number">
              <Input value={f.parcel_number ?? ""} onChange={set("parcel_number")} />
            </Field>
            <Field label="County">
              <Input value={f.county ?? ""} onChange={set("county")} placeholder="e.g. Kwale" />
            </Field>
            <Field label="Consideration (KSh)">
              <Input inputMode="decimal" value={f.consideration ?? ""} onChange={set("consideration")} />
            </Field>
            <Field label="Other party">
              <Input value={f.counterparty ?? ""} onChange={set("counterparty")} />
            </Field>
          </>
        ) : kind === "litigation" ? (
          <>
            <Field label="Case number">
              <Input value={f.case_number ?? ""} onChange={set("case_number")} placeholder="e.g. ELC 123 of 2026" />
            </Field>
            <Field label="Court">
              <Input value={f.court ?? ""} onChange={set("court")} />
            </Field>
            <Field label="Client role">
              <select className={selectClass} value={f.client_role ?? ""} onChange={set("client_role")}>
                <option value="">—</option>
                {["plaintiff", "defendant", "petitioner", "respondent", "appellant", "applicant", "other"].map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Opposing party">
              <Input value={f.opposing_party ?? ""} onChange={set("opposing_party")} />
            </Field>
          </>
        ) : (
          <>
            <Field label="Sub-category">
              <Input
                value={f.sub_category ?? ""}
                onChange={set("sub_category")}
                placeholder={
                  kind === "family"
                    ? "e.g. Succession, Divorce, Custody"
                    : kind === "immigration"
                      ? "e.g. Class G Permit, Residency"
                      : kind === "compliance"
                        ? "e.g. NEMA, County Licensing, KRA"
                        : "e.g. Contract Review, Corporate Advisory"
                }
              />
            </Field>
            <Field label="Authority / Forum">
              <Input value={f.authority_or_forum ?? ""} onChange={set("authority_or_forum")} />
            </Field>
            <Field label="External Reference No.">
              <Input value={f.reference_number ?? ""} onChange={set("reference_number")} />
            </Field>
            <Field label="Counterparty (if any)">
              <Input value={f.counterparty ?? ""} onChange={set("counterparty")} />
            </Field>
            <Field label="Target completion date" className="sm:col-span-2">
              <Input type="date" value={f.target_completion_date ?? ""} onChange={set("target_completion_date")} />
            </Field>
          </>
        )}
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </FormDialog>
  );

  return (
    <div>
      {embedded ? (
        <div className="mb-4 flex items-center justify-between">
          <p className="text-sm text-muted-foreground">{label} matters</p>
          {actionButton}
        </div>
      ) : (
        <PageHeader
          title={label}
          description={filter ? `Filtered: ${filter.replace(/_/g, " ")}` : `${label} matters and instructions.`}
          actions={actionButton}
        />
      )}

      {q.isLoading ? (
        <LoadingState />
      ) : q.error ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <>
          <DataTable
            rows={rows}
            getId={(r) => r.id}
            searchText={(r) =>
              [
                r.matter_number,
                r.title,
                r.clients?.full_name,
                r.land_transactions?.parcel_number,
                r.litigation_matters?.case_number,
                r.matter_details?.sub_category,
                r.matter_details?.reference_number,
              ].join(" ")
            }
            placeholder="Search matter, client, parcel, case or reference no…"
            emptyTitle="No matters here yet"
            emptyDescription="Open a new matter to get started."
            columns={[
              { key: "no", header: "No.", cell: (r) => <span className="font-mono text-xs">{r.matter_number}</span> },
              {
                key: "title",
                header: "Matter",
                cell: (r) => (
                  <Link to="/matters/$matterId" params={{ matterId: r.id }} className="font-medium text-primary hover:underline">
                    {r.title}
                  </Link>
                ),
              },
              { key: "client", header: "Client", cell: (r) => r.clients?.full_name ?? "—" },
              kind === "land"
                ? {
                    key: "x",
                    header: "Parcel · Title",
                    cell: (r) => (
                      <div className="flex items-center gap-2">
                        <span>{r.land_transactions?.parcel_number ?? "—"}</span>
                        {r.land_transactions && (
                          <select
                            aria-label="Title status"
                            className="rounded border bg-transparent px-1.5 py-0.5 text-xs capitalize"
                            value={r.land_transactions.title_status}
                            onChange={(e) =>
                              updateTitleStatus.mutate({
                                matterId: r.id,
                                title_status: e.target.value as (typeof TITLE_STATUSES)[number],
                              })
                            }
                          >
                            {TITLE_STATUSES.map((s) => (
                              <option key={s} value={s}>
                                {s}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    ),
                  }
                : kind === "litigation"
                  ? {
                      key: "x",
                      header: "Case · Court",
                      cell: (r) =>
                        `${r.litigation_matters?.case_number ?? "—"}${r.litigation_matters?.court ? ` · ${r.litigation_matters.court}` : ""}`,
                    }
                  : {
                      key: "x",
                      header: "Category · Authority",
                      cell: (r) =>
                        `${r.matter_details?.sub_category ?? "—"}${r.matter_details?.authority_or_forum ? ` · ${r.matter_details.authority_or_forum}` : ""}`,
                    },
              ...(kind === "land"
                ? [
                    {
                      key: "c",
                      header: "Consideration",
                      hideOnMobile: true,
                      cell: (r: (typeof rows)[number]) =>
                        r.land_transactions?.consideration ? formatKsh(r.land_transactions.consideration) : "—",
                    },
                  ]
                : []),
              { key: "adv", header: "Advocate", cell: (r) => r.advocate?.full_name || "—", hideOnMobile: true },
              { key: "opened", header: "Opened", cell: (r) => formatDate(r.opened_on), hideOnMobile: true },
              {
                key: "status",
                header: "Status",
                cell: (r) => (
                  <div className="flex items-center gap-1">
                    <select
                      aria-label="Change status"
                      className="rounded-md border bg-transparent px-2 py-1 text-xs capitalize"
                      value={r.status}
                      onChange={(e) => updateStatus.mutate({ id: r.id, status: e.target.value as (typeof STATUSES)[number] })}
                    >
                      {STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {s.replace("_", " ")}
                        </option>
                      ))}
                    </select>
                    {me?.isAdmin && (
                      <ConfirmDialog
                        title={`Delete ${r.matter_number}?`}
                        description="Matters with linked payments or filings cannot be deleted until settled/removed. This action is audited."
                        confirmLabel="Delete"
                        onConfirm={() => removeMatter.mutate(r.id)}
                        trigger={
                          <Button size="icon" variant="ghost" aria-label="Delete matter">
                            <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                          </Button>
                        }
                      />
                    )}
                  </div>
                ),
              },
            ]}
          />
          {total > PAGE_SIZE && (
            <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground">
              <span>
                Showing {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, total)} of {total}
              </span>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
                  Previous
                </Button>
                <Button size="sm" variant="outline" disabled={(page + 1) * PAGE_SIZE >= total} onClick={() => setPage((p) => p + 1)}>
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
