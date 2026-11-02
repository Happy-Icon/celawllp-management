import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader, LoadingState, ErrorState } from "@/components/app/states";
import { DataTable } from "@/components/app/data-table";
import { StatusBadge } from "@/components/app/status-badge";
import { FormDialog, Field, selectClass } from "@/components/app/form-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fetchClients, fetchProfiles, errMsg } from "@/lib/queries";
import { formatDate, formatKsh } from "@/lib/format";

type Kind = "land" | "litigation";
const STATUSES = ["pending", "in_progress", "completed", "cancelled"] as const;

export function MattersPage({ kind, filter }: { kind: Kind; filter?: string }) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["matters", kind],
    queryFn: async () => {
      const { data, error } = await supabase.from("matters")
        .select("*, clients(full_name), advocate:profiles!matters_responsible_advocate_fkey(full_name), land_transactions(*), litigation_matters(*)")
        .eq("matter_type", kind).order("created_at", { ascending: false });
      if (error) throw error;
      return data;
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
      const { data: { user } } = await supabase.auth.getUser();
      const { data: m, error } = await supabase.from("matters").insert({
        client_id: f.client_id ?? "", matter_type: kind, title: (f.title ?? "").trim(),
        responsible_advocate: f.advocate || null, created_by: user?.id,
      }).select("id").single();
      if (error) throw error;
      const detail = kind === "land"
        ? await supabase.from("land_transactions").insert({
            matter_id: m.id, transaction_type: f.transaction_type || "sale", parcel_number: f.parcel_number || null,
            county: f.county || null, consideration: f.consideration ? (f.consideration as unknown as number) : null, counterparty: f.counterparty || null,
          })
        : await supabase.from("litigation_matters").insert({
            matter_id: m.id, case_number: f.case_number || null, court: f.court || null,
            opposing_party: f.opposing_party || null, client_role: (f.client_role || null) as never,
          });
      if (detail.error) throw detail.error;
    },
    onSuccess: () => {
      toast.success("Matter opened");
      qc.invalidateQueries({ queryKey: ["matters", kind] });
      qc.invalidateQueries({ queryKey: ["dashboard-stats"] });
      setOpen(false); setF({});
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const updateStatus = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: (typeof STATUSES)[number] }) => {
      const { error } = await supabase.from("matters").update({ status }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["matters", kind] }); qc.invalidateQueries({ queryKey: ["dashboard-stats"] }); toast.success("Status updated"); },
    onError: (e) => toast.error(errMsg(e)),
  });

  function submit() {
    setError(null);
    if (!f.client_id) return setError("Select a client.");
    if (!f.title?.trim()) return setError("Enter a matter title.");
    if (f.title.length > 300) return setError("Title is too long.");
    if (f.consideration && !/^\d+(\.\d{1,2})?$/.test(f.consideration)) return setError("Consideration must be an amount like 1500000.00");
    create.mutate();
  }

  let rows = q.data ?? [];
  if (filter === "active") rows = rows.filter((r) => r.status === "pending" || r.status === "in_progress");
  if (filter === "titles_pending") rows = rows.filter((r) => r.status !== "cancelled" && r.land_transactions && !["issued", "collected"].includes(r.land_transactions.title_status));

  const label = kind === "land" ? "Land Transactions" : "Litigation";
  return (
    <div>
      <PageHeader title={label} description={filter ? `Filtered: ${filter.replace(/_/g, " ")}` : kind === "land" ? "Conveyancing and land matters." : "Court cases and disputes."}
        actions={
          <FormDialog open={open} onOpenChange={setOpen} title={kind === "land" ? "New land transaction" : "New litigation matter"} onSubmit={submit} busy={create.isPending}
            trigger={<Button><Plus className="h-4 w-4" /> New matter</Button>}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Client *" className="sm:col-span-2">
                <select className={selectClass} value={f.client_id ?? ""} onChange={set("client_id")}>
                  <option value="">Select client…</option>
                  {clients.data?.map((c) => <option key={c.id} value={c.id}>{c.full_name} ({c.client_number})</option>)}
                </select>
              </Field>
              <Field label="Matter title *" className="sm:col-span-2"><Input value={f.title ?? ""} onChange={set("title")} /></Field>
              <Field label="Responsible advocate" className="sm:col-span-2">
                <select className={selectClass} value={f.advocate ?? ""} onChange={set("advocate")}>
                  <option value="">Unassigned</option>
                  {profiles.data?.filter((p) => p.is_active).map((p) => <option key={p.id} value={p.id}>{p.full_name || p.email}</option>)}
                </select>
              </Field>
              {kind === "land" ? (
                <>
                  <Field label="Transaction type">
                    <select className={selectClass} value={f.transaction_type ?? "sale"} onChange={set("transaction_type")}>
                      {["sale", "purchase", "transfer", "charge", "discharge", "lease", "subdivision", "succession", "other"].map((t) => <option key={t} value={t}>{t}</option>)}
                    </select>
                  </Field>
                  <Field label="Parcel / title number"><Input value={f.parcel_number ?? ""} onChange={set("parcel_number")} /></Field>
                  <Field label="County"><Input value={f.county ?? ""} onChange={set("county")} /></Field>
                  <Field label="Consideration (KSh)"><Input inputMode="decimal" value={f.consideration ?? ""} onChange={set("consideration")} /></Field>
                  <Field label="Other party" className="sm:col-span-2"><Input value={f.counterparty ?? ""} onChange={set("counterparty")} /></Field>
                </>
              ) : (
                <>
                  <Field label="Case number"><Input value={f.case_number ?? ""} onChange={set("case_number")} placeholder="e.g. ELC 123 of 2026" /></Field>
                  <Field label="Court"><Input value={f.court ?? ""} onChange={set("court")} /></Field>
                  <Field label="Client role">
                    <select className={selectClass} value={f.client_role ?? ""} onChange={set("client_role")}>
                      <option value="">—</option>
                      {["plaintiff", "defendant", "petitioner", "respondent", "appellant", "applicant", "other"].map((t) => <option key={t} value={t}>{t}</option>)}
                    </select>
                  </Field>
                  <Field label="Opposing party"><Input value={f.opposing_party ?? ""} onChange={set("opposing_party")} /></Field>
                </>
              )}
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
          </FormDialog>
        } />
      {q.isLoading ? <LoadingState /> : q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : (
        <DataTable rows={rows} getId={(r) => r.id}
          searchText={(r) => [r.matter_number, r.title, r.clients?.full_name, r.land_transactions?.parcel_number, r.litigation_matters?.case_number].join(" ")}
          placeholder="Search matter, client, parcel or case no…"
          emptyTitle="No matters here yet" emptyDescription="Open a new matter to get started."
          columns={[
            { key: "no", header: "No.", cell: (r) => <span className="font-mono text-xs">{r.matter_number}</span> },
            { key: "title", header: "Matter", cell: (r) => <Link to="/matters/$matterId" params={{ matterId: r.id }} className="font-medium text-primary hover:underline">{r.title}</Link> },
            { key: "client", header: "Client", cell: (r) => r.clients?.full_name ?? "—" },
            kind === "land"
              ? { key: "x", header: "Parcel · Title", cell: (r) => <span className="inline-flex items-center gap-2">{r.land_transactions?.parcel_number ?? "—"} {r.land_transactions && <StatusBadge status={r.land_transactions.title_status} />}</span> }
              : { key: "x", header: "Case · Court", cell: (r) => `${r.litigation_matters?.case_number ?? "—"}${r.litigation_matters?.court ? ` · ${r.litigation_matters.court}` : ""}` },
            ...(kind === "land" ? [{ key: "c", header: "Consideration", hideOnMobile: true, cell: (r: (typeof rows)[number]) => r.land_transactions?.consideration ? formatKsh(r.land_transactions.consideration) : "—" }] : []),
            { key: "adv", header: "Advocate", cell: (r) => r.advocate?.full_name || "—", hideOnMobile: true },
            { key: "opened", header: "Opened", cell: (r) => formatDate(r.opened_on), hideOnMobile: true },
            { key: "status", header: "Status", cell: (r) => (
              <select aria-label="Change status" className="rounded-md border bg-transparent px-2 py-1 text-xs capitalize" value={r.status}
                onChange={(e) => updateStatus.mutate({ id: r.id, status: e.target.value as (typeof STATUSES)[number] })}>
                {STATUSES.map((s) => <option key={s} value={s}>{s.replace("_", " ")}</option>)}
              </select>
            ) },
          ]} />
      )}
    </div>
  );
}
