import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Printer } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader, LoadingState, EmptyState } from "@/components/app/states";
import { selectClass } from "@/components/app/form-dialog";
import { Button } from "@/components/ui/button";
import { fetchClients } from "@/lib/queries";
import { categoryLabel } from "@/lib/charge-categories";
import { formatDate, formatKsh } from "@/lib/format";

export const Route = createFileRoute("/_authenticated/statements")({
  head: () => ({ meta: [{ title: "Statements & Reports — C&E" }, { name: "description", content: "Client statements of account." }] }),
  component: StatementsPage,
});

function StatementsPage() {
  const clients = useQuery({ queryKey: ["clients"], queryFn: fetchClients });
  const [clientId, setClientId] = useState("");
  const st = useQuery({
    queryKey: ["statement", clientId],
    enabled: !!clientId,
    queryFn: async () => {
      const [c, p] = await Promise.all([
        supabase.from("charges").select("id, charge_date, description, amount, status, category, matters(matter_number)").eq("client_id", clientId).neq("status", "cancelled"),
        supabase.from("payments").select("id, paid_on, receipt_number, method, reference, amount").eq("client_id", clientId),
      ]);
      if (c.error) throw c.error;
      if (p.error) throw p.error;
      const lines = [
        ...c.data.map((x) => ({ id: x.id, date: x.charge_date, desc: `${categoryLabel(x.category)}${x.matters?.matter_number ? ` (${x.matters.matter_number})` : ""}: ${x.description}`, debit: Number(x.amount), credit: 0 })),
        ...p.data.map((x) => ({ id: x.id, date: x.paid_on, desc: `Payment ${x.receipt_number}${x.reference ? ` (${x.reference})` : ""}`, debit: 0, credit: Number(x.amount) })),
      ].sort((a, b) => a.date.localeCompare(b.date));
      let bal = 0;
      return lines.map((l) => ({ ...l, balance: (bal = Math.round((bal + l.debit - l.credit) * 100) / 100) }));
    },
  });
  const client = clients.data?.find((c) => c.id === clientId);
  const totals = (st.data ?? []).reduce((a, l) => ({ d: a.d + l.debit, c: a.c + l.credit }), { d: 0, c: 0 });

  return (
    <div>
      <div className="no-print">
        <PageHeader title="Statements & Reports" description="Generate a printable statement of account."
          actions={client && st.data ? <Button onClick={() => window.print()}><Printer className="h-4 w-4" /> Print</Button> : undefined} />
        <select className={`${selectClass} mb-6 max-w-md bg-card`} value={clientId} onChange={(e) => setClientId(e.target.value)}>
          <option value="">Select client…</option>
          {clients.data?.map((c) => <option key={c.id} value={c.id}>{c.full_name} ({c.client_number})</option>)}
        </select>
      </div>
      {!clientId ? <EmptyState title="Choose a client" description="Their charges and payments appear as a running statement." /> :
        st.isLoading ? <LoadingState /> : (
        <div className="rounded-lg border bg-card p-6 shadow-card sm:p-10">
          <div className="flex flex-wrap justify-between gap-4 border-b pb-6">
            <div><h2 className="text-2xl font-semibold">C&amp;E Advocates</h2><p className="text-sm text-muted-foreground">Statement of account</p></div>
            <div className="text-sm sm:text-right">
              <p className="font-medium">{client?.full_name}</p>
              <p className="text-muted-foreground">{client?.client_number}{client?.postal_address ? ` · ${client.postal_address}` : ""}</p>
              <p className="text-muted-foreground">Printed {formatDate(new Date())}</p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="mt-4 w-full text-sm">
              <thead className="text-left text-xs uppercase text-muted-foreground"><tr><th className="py-2">Date</th><th>Details</th><th className="text-right">Charges</th><th className="text-right">Payments</th><th className="text-right">Balance</th></tr></thead>
              <tbody className="divide-y">
                {st.data?.map((l) => (
                  <tr key={l.id}><td className="py-2 whitespace-nowrap">{formatDate(l.date)}</td><td>{l.desc}</td>
                    <td className="text-right">{l.debit ? formatKsh(l.debit) : ""}</td><td className="text-right">{l.credit ? formatKsh(l.credit) : ""}</td><td className="text-right">{formatKsh(l.balance)}</td></tr>
                ))}
                {st.data?.length === 0 && <tr><td colSpan={5} className="py-6 text-center text-muted-foreground">No transactions.</td></tr>}
              </tbody>
              <tfoot className="border-t-2 font-medium"><tr><td className="py-3" colSpan={2}>Totals</td><td className="text-right">{formatKsh(totals.d)}</td><td className="text-right">{formatKsh(totals.c)}</td><td className="text-right">{formatKsh(totals.d - totals.c)}</td></tr></tfoot>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
