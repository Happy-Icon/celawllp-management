import { createFileRoute } from "@tanstack/react-router";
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
import { fetchClients, filterSearch, errMsg } from "@/lib/queries";
import { formatDate, formatKsh, todayNairobi } from "@/lib/format";

export const Route = createFileRoute("/_authenticated/billing")({
  validateSearch: filterSearch,
  head: () => ({ meta: [{ title: "Billing & Payments — C&E" }, { name: "description", content: "Charges, payments and balances." }] }),
  component: BillingPage,
});

const AMOUNT = /^\d{1,12}(\.\d{1,2})?$/;

function BillingPage() {
  const { filter } = Route.useSearch();
  const qc = useQueryClient();
  const charges = useQuery({
    queryKey: ["charges"],
    queryFn: async () => {
      const { data, error } = await supabase.from("charge_balances").select("*").order("charge_date", { ascending: false });
      if (error) throw error;
      return data;
    },
  });
  const payments = useQuery({
    queryKey: ["payments"],
    queryFn: async () => {
      const { data, error } = await supabase.from("payments").select("*, clients(full_name)").order("paid_on", { ascending: false });
      if (error) throw error;
      return data;
    },
  });
  const clients = useQuery({ queryKey: ["clients"], queryFn: fetchClients });
  const clientName = (id: string | null) => clients.data?.find((c) => c.id === id)?.full_name ?? "—";
  const refresh = () => ["charges", "payments", "dashboard-stats"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));

  // New charge
  const [cOpen, setCOpen] = useState(false);
  const [cf, setCf] = useState({ client_id: "", description: "", amount: "", due_date: "" });
  const [cErr, setCErr] = useState<string | null>(null);
  const addCharge = useMutation({
    mutationFn: async () => {
      const { data: { user } } = await supabase.auth.getUser();
      const { error } = await supabase.from("charges").insert({ client_id: cf.client_id, description: cf.description.trim(), amount: cf.amount as unknown as number, due_date: cf.due_date || null, created_by: user?.id });
      if (error) throw error;
    },
    onSuccess: () => { toast.success("Charge added"); refresh(); setCOpen(false); setCf({ client_id: "", description: "", amount: "", due_date: "" }); },
    onError: (e) => toast.error(errMsg(e)),
  });

  const me = useCurrentUser();
  const canVerify = !!me.data?.roles.some((r) => r === "admin" || r === "advocate");
  const openEvidence = async (path: string) => {
    const { data, error } = await supabase.storage.from("documents").createSignedUrl(path, 120);
    if (error || !data) return toast.error(errMsg(error));
    window.open(data.signedUrl, "_blank", "noopener");
  };
  const verify = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: "verified" | "rejected" }) => {
      const { error } = await supabase.from("payments").update({ verification_status: status }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => { toast.success("Verification updated"); refresh(); },
    onError: (e) => toast.error(errMsg(e)),
  });

  let rows = charges.data ?? [];
  if (filter === "outstanding") rows = rows.filter((r) => r.status === "pending" || r.status === "partially_paid");
  if (filter === "overdue") rows = rows.filter((r) => r.is_overdue);

  const clientSelect = (value: string, onChange: (v: string) => void) => (
    <select className={selectClass} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Select client…</option>
      {clients.data?.map((c) => <option key={c.id} value={c.id}>{c.full_name} ({c.client_number})</option>)}
    </select>
  );

  return (
    <div className="space-y-10">
      <div>
        <PageHeader title="Billing & Payments" description={filter ? `Filtered: ${filter}` : "Billing register and payment history."}
          actions={<>
            <FormDialog open={cOpen} onOpenChange={setCOpen} title="New charge" busy={addCharge.isPending}
              onSubmit={() => { setCErr(null); if (!cf.client_id) return setCErr("Select a client."); if (!cf.description.trim()) return setCErr("Enter a description."); if (!AMOUNT.test(cf.amount) || Number(cf.amount) <= 0) return setCErr("Enter a valid amount, e.g. 25000.00"); addCharge.mutate(); }}
              trigger={<Button variant="outline"><Plus className="h-4 w-4" /> New charge</Button>}>
              <Field label="Client *">{clientSelect(cf.client_id, (v) => setCf({ ...cf, client_id: v }))}</Field>
              <Field label="Description *"><Input value={cf.description} onChange={(e) => setCf({ ...cf, description: e.target.value })} placeholder="Legal fees — sale agreement" /></Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Amount (KSh) *"><Input inputMode="decimal" value={cf.amount} onChange={(e) => setCf({ ...cf, amount: e.target.value })} /></Field>
                <Field label="Due date"><Input type="date" value={cf.due_date} onChange={(e) => setCf({ ...cf, due_date: e.target.value })} /></Field>
              </div>
              {cErr && <p className="text-sm text-destructive">{cErr}</p>}
            </FormDialog>
            <FormDialog open={pOpen} onOpenChange={setPOpen} title="Record payment" busy={addPayment.isPending} submitLabel="Record payment"
              onSubmit={() => { setPErr(null); if (!pf.client_id) return setPErr("Select a client."); if (!AMOUNT.test(pf.amount) || Number(pf.amount) <= 0) return setPErr("Enter a valid amount."); addPayment.mutate(); }}
              trigger={<Button><Plus className="h-4 w-4" /> Record payment</Button>}>
              <Field label="Client *">{clientSelect(pf.client_id, (v) => setPf({ ...pf, client_id: v }))}</Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Amount (KSh) *"><Input inputMode="decimal" value={pf.amount} onChange={(e) => setPf({ ...pf, amount: e.target.value })} /></Field>
                <Field label="Date paid"><Input type="date" value={pf.paid_on} onChange={(e) => setPf({ ...pf, paid_on: e.target.value })} /></Field>
                <Field label="Method"><select className={selectClass} value={pf.method} onChange={(e) => setPf({ ...pf, method: e.target.value })}>
                  {["mpesa", "bank", "cash", "cheque", "card", "other"].map((m) => <option key={m} value={m}>{m === "mpesa" ? "M-Pesa" : m}</option>)}
                </select></Field>
                <Field label="Reference"><Input value={pf.reference} onChange={(e) => setPf({ ...pf, reference: e.target.value })} placeholder="M-Pesa code" /></Field>
              </div>
              <p className="text-xs text-muted-foreground">The payment is applied to this client's oldest unpaid charges first.</p>
              {pErr && <p className="text-sm text-destructive">{pErr}</p>}
            </FormDialog>
          </>} />
        {charges.isLoading ? <LoadingState /> : charges.error ? <ErrorState error={charges.error} onRetry={() => charges.refetch()} /> : (
          <DataTable rows={rows} getId={(r) => r.id!} searchText={(r) => [r.description, clientName(r.client_id)].join(" ")}
            emptyTitle="No charges" emptyDescription="Add fees and disbursements to bill clients."
            columns={[
              { key: "date", header: "Date", cell: (r) => formatDate(r.charge_date) },
              { key: "client", header: "Client", cell: (r) => clientName(r.client_id) },
              { key: "desc", header: "Description", cell: (r) => r.description, hideOnMobile: true },
              { key: "amt", header: "Amount", className: "text-right", cell: (r) => formatKsh(r.amount) },
              { key: "bal", header: "Balance", className: "text-right", cell: (r) => <span className="font-medium">{formatKsh(r.balance)}</span> },
              { key: "due", header: "Due", cell: (r) => formatDate(r.due_date), hideOnMobile: true },
              { key: "st", header: "Status", cell: (r) => <StatusBadge status={r.is_overdue ? "overdue" : r.status!} /> },
            ]} />
        )}
      </div>
      <section>
        <h2 className="mb-4 text-xl font-semibold">Payment history</h2>
        {payments.isLoading ? <LoadingState /> : payments.error ? <ErrorState error={payments.error} /> : (
          <DataTable rows={payments.data ?? []} getId={(r) => r.id} searchText={(r) => [r.receipt_number, r.clients?.full_name, r.reference].join(" ")}
            emptyTitle="No payments recorded"
            columns={[
              { key: "rc", header: "Receipt", cell: (r) => <span className="font-mono text-xs">{r.receipt_number}</span> },
              { key: "date", header: "Date", cell: (r) => formatDate(r.paid_on) },
              { key: "client", header: "Client", cell: (r) => r.clients?.full_name ?? "—" },
              { key: "m", header: "Method", cell: (r) => r.method === "mpesa" ? "M-Pesa" : r.method, hideOnMobile: true },
              { key: "ref", header: "Reference", cell: (r) => r.reference ?? "—", hideOnMobile: true },
              { key: "amt", header: "Amount", className: "text-right", cell: (r) => formatKsh(r.amount) },
            ]} />
        )}
      </section>
    </div>
  );
}
