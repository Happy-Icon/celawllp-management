import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Printer } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader, LoadingState, EmptyState, ErrorState } from "@/components/app/states";
import { selectClass } from "@/components/app/form-dialog";
import { Button } from "@/components/ui/button";
import { fetchClients } from "@/lib/queries";
import { formatDate, formatKsh } from "@/lib/format";
import { buildStatement } from "@/lib/statement";
import { matterTypeLabel } from "@/lib/charge-categories";

export const Route = createFileRoute("/_authenticated/statements")({
  validateSearch: (s: Record<string, unknown>): { client?: string } => ({
    client: typeof s.client === "string" ? s.client : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Statements & Reports — C & E Law LLP" },
      { name: "description", content: "Generate consolidated or per-matter printable client statements." },
    ],
  }),
  component: StatementsPage,
});

function StatementsPage() {
  const search = Route.useSearch();
  const clients = useQuery({ queryKey: ["clients"], queryFn: fetchClients });
  const [clientId, setClientId] = useState(search.client ?? "");
  const [matterId, setMatterId] = useState("");

  useEffect(() => {
    if (search.client) {
      setClientId(search.client);
      setMatterId("");
    }
  }, [search.client]);

  const st = useQuery({
    queryKey: ["statement", clientId],
    enabled: !!clientId,
    queryFn: async () => {
      const [c, p, m] = await Promise.all([
        supabase
          .from("charges")
          .select("id, charge_date, description, amount, status, category, matter_id, vat_applicable, vat_amount")
          .eq("client_id", clientId),
        supabase
          .from("payments")
          .select("id, paid_on, receipt_number, reference, amount, verification_status")
          .eq("client_id", clientId),
        supabase.from("matters").select("id, matter_number, title, matter_type").eq("client_id", clientId).order("matter_number"),
      ]);
      if (c.error) throw c.error;
      if (p.error) throw p.error;
      if (m.error) throw m.error;
      const payIds = (p.data ?? []).map((x) => x.id);
      const allocs = payIds.length
        ? await supabase.from("payment_allocations").select("payment_id, charge_id, amount").in("payment_id", payIds)
        : { data: [], error: null };
      if (allocs.error) throw allocs.error;
      return buildStatement(c.data ?? [], p.data ?? [], allocs.data ?? [], m.data ?? []);
    },
  });

  const client = clients.data?.find((c) => c.id === clientId);
  const groups = (st.data ?? []).filter((g) => !matterId || g.key === matterId);
  const totals = groups.reduce((a, g) => ({ d: a.d + g.debit, c: a.c + g.credit }), { d: 0, c: 0 });
  const mattersInStatement = (st.data ?? []).filter((g) => g.matter);

  return (
    <div>
      <div className="no-print">
        <PageHeader
          title="Statements & Reports"
          description="Printable statement of account (rejected payments & cancelled charges automatically excluded)."
          actions={
            client && st.data ? (
              <Button onClick={() => window.print()}>
                <Printer className="h-4 w-4" /> Print / Save PDF
              </Button>
            ) : undefined
          }
        />
        <div className="mb-6 flex max-w-2xl flex-wrap gap-3">
          <select
            aria-label="Client"
            className={`${selectClass} max-w-md flex-1 bg-card`}
            value={clientId}
            onChange={(e) => {
              setClientId(e.target.value);
              setMatterId("");
            }}
          >
            <option value="">Select client…</option>
            {clients.data?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.full_name} ({c.client_number})
              </option>
            ))}
          </select>
          <select
            aria-label="Matter"
            className={`${selectClass} max-w-xs flex-1 bg-card`}
            value={matterId}
            onChange={(e) => setMatterId(e.target.value)}
            disabled={!clientId}
          >
            <option value="">All matters (consolidated)</option>
            {mattersInStatement.map((g) =>
              g.matter ? (
                <option key={g.key} value={g.key}>
                  {g.matter.matter_number} — {g.matter.title}
                </option>
              ) : null,
            )}
          </select>
        </div>
      </div>

      {!clientId ? (
        <EmptyState
          title="Choose a client"
          description="Their charges and verified/pending payments appear as a running statement, grouped by matter."
        />
      ) : st.isLoading ? (
        <LoadingState />
      ) : st.error ? (
        <ErrorState error={st.error} onRetry={() => st.refetch()} />
      ) : (
        <div className="rounded-lg border bg-card p-6 shadow-card sm:p-10">
          <div className="flex flex-wrap justify-between gap-4 border-b pb-6">
            <div>
              <h2 className="text-2xl font-semibold">C &amp; E Law LLP Advocates</h2>
              <p className="text-xs text-muted-foreground">5597-80401, Diani Beach, Kenya · info@celawllp.com</p>
              <p className="mt-1 text-sm text-muted-foreground">
                {matterId ? "Matter statement of account" : "Consolidated statement of account"}
              </p>
            </div>
            <div className="text-sm sm:text-right">
              <p className="font-medium">{client?.full_name}</p>
              <p className="text-muted-foreground">
                {client?.client_number}
                {client?.postal_address ? ` · ${client.postal_address}` : ""}
              </p>
              <p className="text-muted-foreground">Printed {formatDate(new Date())}</p>
            </div>
          </div>

          {groups.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">No transactions.</p>}
          {groups.map((g) => (
            <div key={g.key} className="mt-6">
              <div className="flex flex-wrap items-baseline justify-between gap-2 border-b pb-1">
                <h3 className="font-semibold">
                  {g.matter ? (
                    <>
                      {g.matter.matter_number} — {g.matter.title}{" "}
                      <span className="text-sm font-normal text-muted-foreground">({matterTypeLabel(g.matter.matter_type)})</span>
                    </>
                  ) : (
                    "Account-level (unallocated)"
                  )}
                </h3>
                <p className="text-sm text-muted-foreground">
                  Balance: <span className="font-medium text-foreground">{formatKsh(g.balance)}</span>
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="mt-2 w-full text-sm">
                  <thead className="text-left text-xs uppercase text-muted-foreground">
                    <tr>
                      <th className="py-2">Date</th>
                      <th>Details</th>
                      <th className="text-right">Charges</th>
                      <th className="text-right">Payments</th>
                      <th className="text-right">Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {g.lines.map((l) => (
                      <tr key={l.id}>
                        <td className="whitespace-nowrap py-2">{formatDate(l.date)}</td>
                        <td>{l.desc}</td>
                        <td className="text-right">{l.debit ? formatKsh(l.debit) : ""}</td>
                        <td className="text-right">{l.credit ? formatKsh(l.credit) : ""}</td>
                        <td className="text-right">{formatKsh(l.balance)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="border-t font-medium">
                    <tr>
                      <td className="py-2" colSpan={2}>
                        Matter totals
                      </td>
                      <td className="text-right">{formatKsh(g.debit)}</td>
                      <td className="text-right">{formatKsh(g.credit)}</td>
                      <td className="text-right">{formatKsh(g.balance)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          ))}

          {groups.length > 0 && (
            <div className="mt-8 border-t-2 pt-3">
              <table className="w-full text-sm font-semibold">
                <tbody>
                  <tr>
                    <td className="py-1">Account totals</td>
                    <td className="text-right">Charged {formatKsh(totals.d)}</td>
                    <td className="text-right">Paid {formatKsh(totals.c)}</td>
                    <td className="text-right">Outstanding {formatKsh(totals.d - totals.c)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
